/**
 * GET  /api/admin-assessorados   — lista clientes do plano "assessorado" com seus casos/arremates.
 *   admin: vê TODOS. analista/advogado/consultor: vê só quem foi DESIGNADO a eles
 *   (assessorado_designacao). Qualquer outro role: 403.
 * POST /api/admin-assessorados   — admin apenas. Body: { cliente_id, membro_id, acao }
 *   acao: 'designar' | 'remover'. Gerencia quem da equipe acompanha qual cliente.
 *
 * Pedido do dono (22/09): menu dedicado pra ver a lista de assessorados e ir direto pros
 * arremates deles (cada caso já linka pra /caso/:id, que tem upload de anexo e monitoramento).
 */
export const config = { runtime: 'edge' };
import { getUser, getUserRoleById, unauthorized, forbidden } from './_auth.js';
import { montarAgenda, totaisRealizadas, VEICULO_CONCLUIDO } from './_agenda-leiloes.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const ROLES_EQUIPE = ['analista', 'advogado', 'consultor'];

function json(o, s = 200) { return new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } }); }
function sb(path, { method = 'GET', body, prefer } = {}) {
  const headers = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
}
// Leitor que LANÇA em não-2xx — para o painel global e a agenda, onde "não consegui ler" tem de
// aparecer como erro na tela, não como zero/vazio.
async function lerEstrito(path) {
  const r = await sb(path);
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${path.split('?')[0]}`);
  return r.json();
}
async function sbJson(path, opts) {
  const r = await sb(path, opts);
  if (!r.ok) { console.error('[admin-assessorados] consulta falhou', path, r.status); return []; }
  return r.json();
}

async function sbOuNull(path) {
  const r = await sb(path);
  if (!r.ok) { console.error('[admin-assessorados] consulta falhou', path, r.status); return null; }
  return r.json();
}

// CONCLUÍDA = posse E registro (dono, 15/12). Só um dos dois ainda é "em andamento".
const concluida = (c) => !!(c.posse_em && c.registro_em);
const semArremate = (c) => !c.arrematado_em && !c.posse_em && !c.registro_em;

export default async function handler(req) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const role = await getUserRoleById(user.id);
  if (role !== 'admin' && !ROLES_EQUIPE.includes(role)) return forbidden('Sem permissão');

  if (req.method === 'GET') {
    let clienteIds;
    let equipe = undefined;
    let avisoCfg = null;
    if (role === 'admin') {
      const [assessorados, membros, rPosse] = await Promise.all([
        sbJson(`perfis?role=eq.assessorado&select=id&order=nome.asc`),
        sbJson(`perfis?role=in.(${ROLES_EQUIPE.join(',')})&select=id,nome,role&order=nome.asc`),
        sb('casos?or=(posse_em.not.is.null,registro_em.not.is.null)&cliente_id=not.is.null&select=cliente_id'),
      ]);
      // 15/12 (dono, caso Matheus): concluir o último imóvel devolve o cliente ao plano base
      // (api/marcar-posse.js), então filtrar só por role=assessorado fazia toda operação CONCLUÍDA sumir
      // desta tela no instante em que concluía. Quem tem posse ou registro entra pelo caso, não pelo plano.
      let comPosse = [];
      if (rPosse.ok) comPosse = (await rPosse.json()).map((c) => c.cliente_id);
      else {
        console.error('[admin-assessorados] casos com posse falhou', rPosse.status);
        avisoCfg = 'Não consegui ler as operações concluídas: a contagem de "concluídas" pode estar menor que a real.';
      }
      // 19/12 (dono): "o contador não conta os carros arrematados e o meu nome não aparece com as minhas
      // arrematações". Entram também quem tem VEÍCULO arrematado (veiculo_casos) e o administrador com operação
      // própria (tabela arrematados) — os mesmos que o painel de totais já somava.
      const [rVeic, rProp] = await Promise.all([
        sb('veiculo_casos?etapa=neq.cancelado&cliente_id=not.is.null&select=cliente_id'),
        sb('perfis?role=eq.admin&select=id'),
      ]);
      let comVeiculo = [], comPropria = [];
      if (rVeic.ok) comVeiculo = (await rVeic.json()).map((c) => c.cliente_id);
      else {
        console.error('[admin-assessorados] veiculo_casos falhou', rVeic.status);
        avisoCfg = (avisoCfg ? `${avisoCfg} ` : '') + 'Não consegui ler os veículos arrematados: eles podem faltar na lista.';
      }
      const rAdm = rProp.ok ? (await rProp.json()).map((a) => a.id) : null;
      const rArr = rAdm?.length ? await sb(`arrematados?user_id=in.(${rAdm.join(',')})&select=user_id`) : null;
      if (rAdm && (!rArr || rArr.ok)) comPropria = rArr ? [...new Set((await rArr.json()).map((a) => a.user_id))] : [];
      else {
        console.error('[admin-assessorados] operações próprias falhou', rProp.status);
        avisoCfg = (avisoCfg ? `${avisoCfg} ` : '') + 'Não consegui ler as operações próprias do administrador.';
      }
      clienteIds = [...new Set([...assessorados.map((p) => p.id), ...comPosse, ...comVeiculo, ...comPropria])];
      equipe = membros;
    } else {
      const designados = await sbJson(`assessorado_designacao?membro_id=eq.${user.id}&select=cliente_id`);
      clienteIds = [...new Set(designados.map((d) => d.cliente_id))];
    }
    // 09/12 (dono): conta de TESTE (`app_config.contas_teste`, ex. Fred) não é cliente e sai da lista; contrato
    // de assessoria ISENTO (`app_config.assessoria_contratos_isentos`, ex. Airton) não tem cobrança paga nem
    // caso, então entra aqui na contagem de "contratadas". Falha na leitura vai para `aviso`, não some calada.
    let isentos = {};
    const rcfg = await sb(`app_config?key=in.(contas_teste,assessoria_contratos_isentos)&select=key,value`);
    if (rcfg.ok) {
      for (const { key, value } of await rcfg.json()) {
        let lista = [];
        try { lista = JSON.parse(value || '[]'); } catch (e) { console.error('[admin-assessorados] app_config inválido', key, e.message); }
        if (key === 'contas_teste') {
          const teste = new Set(lista.map((x) => x.id));
          clienteIds = clienteIds.filter((id) => !teste.has(id));
        } else {
          isentos = Object.fromEntries(lista.map((x) => [x.id, Number(x.imoveis) || 1]));
        }
      }
    } else {
      console.error('[admin-assessorados] app_config falhou', rcfg.status);
      avisoCfg = (avisoCfg ? `${avisoCfg} ` : '') + 'Não consegui ler as contas de teste e contratos isentos: a lista pode incluir teste e omitir contrato isento.';
    }
    if (!clienteIds.length) return json({ pode_designar: role === 'admin', clientes: [], equipe, aviso: avisoCfg });

    const [perfis, casos, designacoes, veicCasos, proprias] = await Promise.all([
      sbJson(`perfis?id=in.(${clienteIds.join(',')})&select=id,nome,telefone,role&order=nome.asc`),
      sbJson(`casos?cliente_id=in.(${clienteIds.join(',')})&select=id,cliente_id,imovel_id,imovel_endereco,imovel_valor,status_etapa,arrematado_em,posse_em,registro_em,juridico_status,created_at&order=created_at.desc`),
      role === 'admin' ? sbJson(`assessorado_designacao?cliente_id=in.(${clienteIds.join(',')})&select=cliente_id,membro_id`) : Promise.resolve([]),
      sbOuNull(`veiculo_casos?cliente_id=in.(${clienteIds.join(',')})&etapa=neq.cancelado&select=id,cliente_id,etapa,valor_arremate,valor_total_pago`),
      role === 'admin' ? sbOuNull(`arrematados?user_id=in.(${clienteIds.join(',')})&select=user_id,imovel_id,valor_arrematacao`) : Promise.resolve([]),
    ]);
    // Leitura que falhou não vira "zero veículo" calado: avisa na tela e segue com o resto.
    if (!veicCasos || !proprias) avisoCfg = (avisoCfg ? `${avisoCfg} ` : '') + 'Não consegui ler veículos ou operações próprias: a contagem pode estar menor que a real.';
    const adminIds = new Set(perfis.filter((p) => p.role === 'admin').map((p) => p.id));

    // Assessoria AVULSA (17/12, dono): contratante SEM conta (casos.cliente_id NULL, nome em
    // cliente_avulso_nome). Entra na lista do admin como um "cliente" próprio, identificado pelo caso,
    // para a equipe operar daqui — sem designação (que exige conta) e sem nenhum envio ao cliente.
    if (role === 'admin') {
      const rAv = await sb('casos?cliente_id=is.null&cliente_avulso_nome=not.is.null&descartado_em=is.null&select=id,cliente_avulso_nome,imovel_id,imovel_endereco,status_etapa,arrematado_em,posse_em,registro_em,juridico_status,created_at&order=created_at.desc');
      if (rAv.ok) {
        for (const c of await rAv.json()) {
          const pid = `avulso:${c.id}`;
          perfis.push({ id: pid, nome: c.cliente_avulso_nome, telefone: null, role: 'avulso', caso_id: c.id });
          casos.push({ ...c, cliente_id: pid });
        }
        perfis.sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
      } else {
        console.error('[admin-assessorados] casos avulsos falhou', rAv.status);
        avisoCfg = (avisoCfg ? `${avisoCfg} ` : '') + 'Não consegui ler as assessorias avulsas (sem conta): elas podem não aparecer na lista.';
      }
    }

    // Imóveis CONTRATADOS por cobrança avulsa paga (09/11, dono): a Onx pagou "Assessoria para 2 imóveis"
    // e aparecia como "Nenhuma arrematação registrada" — o contrato por link não abre caso (o imóvel ainda
    // não foi escolhido). Leitura que falha NÃO vira zero calado: vai para `aviso` e a tela mostra.
    let contratadosPorCliente = {};
    let aviso = avisoCfg;
    const rc =await sb('rpc/assessoria_imoveis_contratados', { method: 'POST', body: { p_ids: clienteIds } });
    if (rc.ok) {
      contratadosPorCliente = Object.fromEntries((await rc.json()).map((x) => [x.cliente_id, x.imoveis || 0]));
    } else {
      console.error('[admin-assessorados] contratados por cobrança falhou', rc.status, await rc.text().catch(() => ''));
      aviso = (aviso ? `${aviso} ` : '') + 'Não consegui ler os contratos pagos por link: a contagem de "contratadas" pode estar menor que a real.';
    }
    for (const [id, n] of Object.entries(isentos)) contratadosPorCliente[id] = (contratadosPorCliente[id] || 0) + n;

    // Resultado do leilão de cada imóvel dos casos ainda sem arremate (23/09, dono): caso
    // aberto cujo imóvel foi VENDIDO a outro não é "contratada" — o cliente não arrematou e não
    // há mais o que arrematar (ex.: Rafael, CEF de 05/08 vendida, caso aberto em 07/08). Falha
    // nesta leitura devolve [] e o caso volta a contar como contratada: erra para o lado de
    // mostrar, nunca de esconder.
    const idsSemArremate = [...new Set(casos.filter((c) => semArremate(c) && c.imovel_id).map((c) => c.imovel_id))];
    const vendidos = new Set(idsSemArremate.length
      ? (await sbJson(`imoveis_leilao?id=in.(${idsSemArremate.join(',')})&resultado_leilao=eq.vendido&select=id`)).map((i) => String(i.id))
      : []);

    let nomeMembro = {};
    if (role === 'admin' && designacoes.length) {
      const membroIds = [...new Set(designacoes.map((d) => d.membro_id))];
      const membros = await sbJson(`perfis?id=in.(${membroIds.join(',')})&select=id,nome`);
      nomeMembro = Object.fromEntries(membros.map((m) => [m.id, m.nome]));
    }

    const clientes = perfis.map((p) => {
      const casosCliente = casos.filter((c) => c.cliente_id === p.id);
      // "Em andamento" = MESMA régua de podeContratarAssessoria (_assessoria.js): arrematou mas
      // ainda falta a posse ou o registro — é o intervalo em que o cliente está de fato sendo assessorado
      // neste imóvel. Pedido do dono (22/09): sinalizar na lista, e destacar quando houver MAIS
      // DE UMA (mais de um imóvel assessorado ao mesmo tempo pede atenção redobrada da equipe).
      const emAndamento = casosCliente.filter((c) => !semArremate(c) && !concluida(c)).length;
      // 23/09 (dono): separar as TRÊS fases da arrematação assessorada. Não há tabela que ligue
      // contrato/honorário a um imóvel (os 4 assessorados de hoje nem têm contratos_link — o
      // contrato foi por fora), então a fase sai do próprio CASO, que é o registro por imóvel:
      //   contratada   = caso aberto ainda sem arremate (análise solicitada/pronta)
      //   em_andamento = arrematou, falta a imissão de posse ou o registro
      //   concluida    = imissão de posse E registro (15/12)
      //   (fora das três) caso sem arremate cujo imóvel foi vendido a terceiro — não conta.
      //   (fora das três) caso sem arremate ENCERRADO pela equipe ("✓ Concluir caso" no Pipeline
      //   = status 'concluido'): o cliente não arrematou, ex. Rafael/ZUK de 31/08 (dono, 23/09).
      const perdida = (c) => semArremate(c)
        && (vendidos.has(String(c.imovel_id)) || c.status_etapa === 'concluido');
      const casosContratados = casosCliente.filter((c) => semArremate(c) && !perdida(c)).length;
      const concluidas = casosCliente.filter(concluida).length;
      // Saldo do contrato pago: imóveis contratados menos os já arrematados. Caso aberto sem arremate ocupa
      // uma vaga do mesmo contrato, por isso é o MAIOR dos dois, não a soma.
      const saldoContrato = Math.max(0, (contratadosPorCliente[p.id] || 0) - emAndamento - concluidas);
      const contratadas = Math.max(casosContratados, saldoContrato);
      // Veículos (19/12): arrematado e não concluído = em andamento; 'concluido' = concluída. Caso aberto sem
      // valor de arremate ainda não é operação (mesma régua de totaisVeiculos em _agenda-leiloes.js).
      const veicCli = (veicCasos || []).filter((v) => v.cliente_id === p.id && (Number(v.valor_total_pago) > 0 || Number(v.valor_arremate) > 0));
      // Regra do dono (19/12, regra_negocio 'veiculo_operacao_concluida'): veículo só está CONCLUÍDO com retirada
      // E transferência — o paralelo de posse + registro do imóvel. Retirado aguardando o documento segue em andamento.
      const veicConcluidos = veicCli.filter((v) => VEICULO_CONCLUIDO.includes(v.etapa)).length;
      const veicAndamento = veicCli.length - veicConcluidos;
      // Operação própria do ADMIN que não é caso (mesma régua do painel: conta como concluída).
      const deCaso = new Set(casosCliente.map((c) => String(c.imovel_id)));
      // O mesmo imóvel pode estar no portfólio com OUTRO cadastro (ex.: Y17: 'arrematado_manual' no portfólio e
      // 'atribuido_manual' no caso, mesmo lance de R$ 72.500). Mesmo valor de arremate de um caso do cliente = mesmo imóvel.
      const valoresCaso = new Set(casosCliente.filter((c) => !semArremate(c) && Number(c.imovel_valor) > 0).map((c) => Number(c.imovel_valor).toFixed(2)));
      const propCli = adminIds.has(p.id) ? (proprias || []).filter((a) => a.user_id === p.id
        && !(a.imovel_id && deCaso.has(String(a.imovel_id)))
        && !(Number(a.valor_arrematacao) > 0 && valoresCaso.has(Number(a.valor_arrematacao).toFixed(2)))) : [];
      const valorArrematado = casosCliente.filter((c) => !semArremate(c)).reduce((t, c) => t + (Number(c.imovel_valor) || 0), 0)
        + propCli.reduce((t, a) => t + (Number(a.valor_arrematacao) || 0), 0)
        + veicCli.reduce((t, v) => t + (Number(v.valor_total_pago) || Number(v.valor_arremate) || 0), 0);
      return {
        id: p.id, nome: p.nome, telefone: p.telefone,
        // Designar equipe só vale para o plano vigente (o POST recusa os demais): a tela esconde o ⚙.
        pode_designar: p.role === 'assessorado',
        avulso: p.role === 'avulso' || undefined,
        caso_id: p.caso_id || undefined,
        em_andamento: emAndamento + veicAndamento, contratadas, concluidas: concluidas + veicConcluidos + propCli.length,
        veiculos: veicCli.length, proprias: propCli.length, valor_arrematado: valorArrematado || null,
        // O ⚠ da tela é para MAIS DE UM IMÓVEL assessorado ao mesmo tempo (22/09); carro e operação própria não contam.
        imoveis_em_andamento: adminIds.has(p.id) ? 0 : emAndamento,
        proprio: adminIds.has(p.id) || undefined,
        imoveis_contratados: contratadosPorCliente[p.id] || 0,
        casos: casosCliente.map((c) => ({
          id: c.id, imovel_endereco: c.imovel_endereco, status_etapa: c.status_etapa,
          arrematado_em: c.arrematado_em, posse_em: c.posse_em, registro_em: c.registro_em, juridico_status: c.juridico_status,
          nao_arrematado: perdida(c),
        })),
        equipe_designada: role === 'admin'
          ? designacoes.filter((d) => d.cliente_id === p.id).map((d) => ({ membro_id: d.membro_id, nome: nomeMembro[d.membro_id] || d.membro_id }))
          : undefined,
      };
    });

    // Painel global + calendário (26/11, dono). Admin vê o SISTEMA inteiro (inclusive casos de
    // quem já saiu do plano assessorado — a operação aconteceu); equipe vê só os designados.
    // Leitura que falha vira `null` + motivo, NUNCA zero: R$ 0 no painel é resposta, falha não é.
    const escopo = role === 'admin' ? null : clienteIds;
    const [totais, agenda] = await Promise.all([
      totaisRealizadas(lerEstrito, { clienteIds: escopo }).catch((e) => { console.error('[admin-assessorados] totais', e.message); return null; }),
      montarAgenda(lerEstrito, { clienteIds: escopo }).catch((e) => { console.error('[admin-assessorados] agenda', e.message); return null; }),
    ]);

    return json({ pode_designar: role === 'admin', clientes, equipe, aviso, totais, agenda });
  }

  if (req.method === 'POST') {
    if (role !== 'admin') return forbidden('Apenas administradores designam equipe');
    let b; try { b = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); }
    const { cliente_id, membro_id, acao } = b || {};
    const isUUID = (v) => /^[0-9a-f-]{36}$/i.test(String(v || ''));
    if (!isUUID(cliente_id) || !isUUID(membro_id)) return json({ error: 'cliente_id e membro_id devem ser UUID' }, 400);
    if (!['designar', 'remover'].includes(acao)) return json({ error: 'acao deve ser designar ou remover' }, 400);

    const [cliente, membro] = await Promise.all([
      sbJson(`perfis?id=eq.${cliente_id}&select=role`),
      sbJson(`perfis?id=eq.${membro_id}&select=role`),
    ]);
    if (cliente[0]?.role !== 'assessorado') return json({ error: 'cliente_id não é um assessorado' }, 400);
    if (!ROLES_EQUIPE.includes(membro[0]?.role)) return json({ error: 'membro_id precisa ser analista, advogado ou consultor' }, 400);

    if (acao === 'designar') {
      const r = await sb('assessorado_designacao?on_conflict=cliente_id,membro_id', {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: { cliente_id, membro_id, designado_por: user.id },
      });
      if (!r.ok) return json({ error: 'Falha ao designar' }, 500);
    } else {
      const r = await sb(`assessorado_designacao?cliente_id=eq.${cliente_id}&membro_id=eq.${membro_id}`, { method: 'DELETE' });
      if (!r.ok) return json({ error: 'Falha ao remover designação' }, 500);
    }
    return json({ ok: true });
  }

  return new Response('Method not allowed', { status: 405 });
}
