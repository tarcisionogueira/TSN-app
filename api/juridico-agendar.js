/**
 * /api/juridico-agendar — pasta ao jurídico ESPERANDO a matrícula atualizada (12/12, pedido do dono).
 *
 * "Ideal perguntar se quer uma matrícula atualizada antes de enviar. Se quiser, o e-mail deve ser agendado para após o
 * cliente pagar a matrícula (WhatsApp manda a cobrança e cobra o comprovante) e, assim que liberar a matrícula, enviar
 * automaticamente ao jurídico com a matrícula disponibilizada pelo leiloeiro e a nova."
 *
 *  GET  ?imovel_id | ?caso_id  → { precos{visualizacao,inteiro_teor}, isento, cliente, lido{cartorio,matricula,...}, agendados[] }
 *  POST { acao:'agendar', caso_id? | imovel_id, modalidade, finalidade?, cartorio:{id,nome,cidade,uf}, matricula,
 *         corpo:{ texto, emails[], relatorios[] } }     (toda a equipe desde 17/12)
 *       → abre o serviço de cartório (cliente do caso paga; sem cliente/conta do dono = isento e o pedido sai já),
 *         guarda o corpo no bucket e cria o agendamento. O cron do cartório pede a matrícula e, entregue, dispara o envio.
 *  POST { acao:'cancelar', id } → cancela o agendamento (e o serviço, se a cobrança ainda não foi paga).
 *  22/12 (dono, matrícula SOB DEMANDA):
 *   · `cliente_id` (GET e POST) = para quem é a operação — SÓ cliente cadastrado; sem ele, estudo do dono (isento).
 *     Isentos de honorário: regra `cartorio.isentos_honorario`. As custas vão no boleto da ONR, por e-mail à pessoa.
 *   · POST { acao:'matricula', imovel_id, cliente_id?, modalidade, finalidade?, cartorio, matricula } → só a matrícula,
 *     sem envio ao jurídico (acompanhar o imóvel).
 *   · POST { acao:'reenviar_boleto', servico_id } → manda de novo o e-mail com o boleto da ONR.
 *   · GET devolve também `servicos`: as matrículas abertas do lote (boleto, e-mail, comprovantes).
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { getUser } from './_auth.js';
import { sb, preco, abrirServico, cobrancaPaga, atualizar, linkCobranca, enviarBoletoCredito, TIPOS, ABERTOS } from './_cartorio-servicos.js';
import { dadosDoImovel } from './_onr-matricula-auto.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EQUIPE = ['admin', 'analista', 'advogado', 'consultor'];
const RE_EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]{2,}$/;

/** Cliente escolhido na tela (22/12): só conta cadastrada e ativa. */
async function clienteEscolhido(id) {
  if (id == null || id === '') return undefined;
  if (!UUID.test(String(id))) throw Object.assign(new Error('cliente_id inválido'), { status: 400 });
  const [p] = (await sb('GET', `perfis?id=eq.${id}&ativo=is.true&select=id,nome`)) || [];
  if (!p) throw Object.assign(new Error('Cliente não encontrado no cadastro (ou inativo)'), { status: 400 });
  return p.id;
}

/** Caso → { imovelId, clienteId }; só imóvel → cliente do ÚNICO caso aberto do lote (dois clientes: nenhum, isento).
 *  `clienteId` explícito (escolhido na tela) vence o do caso; `null` explícito = estudo do dono. */
async function alvo({ casoId, imovelId, clienteId }) {
  const base = await alvoDoCaso({ casoId, imovelId });
  return clienteId === undefined ? base : { ...base, clienteId };
}
async function alvoDoCaso({ casoId, imovelId }) {
  if (UUID.test(String(casoId || ''))) {
    const [c] = (await sb('GET', `casos?id=eq.${casoId}&select=id,cliente_id,imovel_id`)) || [];
    if (!c) throw Object.assign(new Error('Caso não encontrado'), { status: 404 });
    return { casoId: c.id, imovelId: c.imovel_id, clienteId: c.cliente_id || null };
  }
  if (!UUID.test(String(imovelId || ''))) throw Object.assign(new Error('caso_id ou imovel_id obrigatório'), { status: 400 });
  const cs = (await sb('GET', `casos?imovel_id=eq.${imovelId}&status_etapa=not.in.(concluido,cancelado)&select=id,cliente_id&limit=2`)) || [];
  return cs.length === 1 ? { casoId: cs[0].id, imovelId, clienteId: cs[0].cliente_id || null } : { casoId: null, imovelId, clienteId: null };
}

export default async function handler(req, res) {
  if (!SB || !SVC) return res.status(500).json({ error: 'Supabase não configurado' });
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autenticado' });
  try {
    const [perfil] = (await sb('GET', `perfis?id=eq.${user.id}&select=role`)) || [];
    if (!EQUIPE.includes(perfil?.role)) return res.status(403).json({ error: 'Apenas equipe' });

    if (req.method === 'GET') {
      const escolhido = req.query?.cliente_id === 'nenhum' ? null : await clienteEscolhido(req.query?.cliente_id);
      const a = await alvo({ casoId: req.query?.caso_id, imovelId: req.query?.imovel_id, clienteId: escolhido });
      const [pv, pi, lido, ags, cli, abertos] = await Promise.all([
        preco('visualizacao', null, { clienteId: a.clienteId }),
        preco('inteiro_teor', null, { clienteId: a.clienteId }),
        dadosDoImovel(a.imovelId).catch((e) => { console.warn('[juridico-agendar] documental:', e?.message || e); return {}; }),
        sb('GET', `juridico_envios_agendados?imovel_id=eq.${a.imovelId}&order=criado_em.desc&limit=5&select=id,status,modalidade,erro,enviado_em,criado_em,cartorio_servico_id`),
        a.clienteId ? sb('GET', `perfis?id=eq.${a.clienteId}&select=nome`) : [],
        sb('GET', `cartorio_servicos?imovel_id=eq.${a.imovelId}&tipo=in.(visualizacao,inteiro_teor)&order=criado_em.desc&limit=10&select=id,tipo,status,isento,honorario,custo_estimado,cobranca_id,cliente_id,erro,parametros,comprovantes,criado_em`),
      ]);
      const nomes = {};
      const cliIds = [...new Set((abertos || []).map((x) => x.cliente_id).filter(Boolean))];
      if (cliIds.length) for (const p of (await sb('GET', `perfis?id=in.(${cliIds.join(',')})&select=id,nome`)) || []) nomes[p.id] = p.nome;
      const servIds = (ags || []).map((x) => x.cartorio_servico_id).filter(Boolean);
      const servs = servIds.length ? (await sb('GET', `cartorio_servicos?id=in.(${servIds.join(',')})&select=id,status,cobranca_id,erro,parametros`)) || [] : [];
      const porId = Object.fromEntries(servs.map((x) => [x.id, x]));
      return res.status(200).json({
        ok: true, pode_agendar: true /* 17/12 (dono): vale para toda a equipe */, isento: !!pv.isento, caso_id: a.casoId,
        cliente: a.clienteId ? { id: a.clienteId, nome: cli?.[0]?.nome || null } : null,
        precos: { visualizacao: pv, inteiro_teor: pi }, lido,
        servicos: (abertos || []).filter((x) => ABERTOS.includes(x.status) || x.status === 'concluido').map((x) => ({
          id: x.id, tipo: x.tipo, rotulo: TIPOS[x.tipo]?.rotulo, status: x.status, isento: x.isento, honorario: x.honorario, custo_estimado: x.custo_estimado,
          erro: x.erro, criado_em: x.criado_em, matricula: x.parametros?.matricula || null, cartorio_nome: x.parametros?.cartorio_nome || null,
          origem: x.parametros?.origem || null, cliente: x.cliente_id ? { id: x.cliente_id, nome: nomes[x.cliente_id] || null } : null,
          link_honorario: x.status === 'aguardando_pagamento' ? linkCobranca(x.cobranca_id) : null,
          credito_boleto: x.parametros?.credito_boleto || null, credito_boleto_erro: x.parametros?.credito_boleto_erro || null,
          liberacao_email: x.parametros?.liberacao_email || null, comprovantes: (x.comprovantes || []).length,
        })),
        agendados: (ags || []).map((x) => {
          const s = porId[x.cartorio_servico_id];
          // 22/12: o boleto de CRÉDITO da ONR (saldo zerado) só ia por push e não aparecia em tela nenhuma — vai junto.
          return { ...x, servico: s ? { status: s.status, erro: s.erro, link: linkCobranca(s.cobranca_id), credito_boleto: s.parametros?.credito_boleto || null } : null };
        }),
      });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não suportado' });
    const b = req.body || {};

    if (b.acao === 'cancelar') {
      // 17/12: a equipe agenda, então a equipe também cancela.
      const [ag] = (await sb('GET', `juridico_envios_agendados?id=eq.${String(b.id || '').replace(/[^0-9a-f-]/gi, '')}&select=id,status,cartorio_servico_id`)) || [];
      if (!ag) return res.status(404).json({ error: 'Agendamento não encontrado' });
      if (ag.status !== 'aguardando_matricula') return res.status(409).json({ error: `Agendamento já está "${ag.status}"` });
      const up = await sb('PATCH', `juridico_envios_agendados?id=eq.${ag.id}&status=eq.aguardando_matricula`, { status: 'cancelado', atualizado_em: new Date().toISOString() }, 'return=representation');
      if (!up?.length) return res.status(409).json({ error: 'O agendamento mudou enquanto cancelava. Recarregue.' });
      let servico = 'mantido';
      if (ag.cartorio_servico_id) {
        const [s] = (await sb('GET', `cartorio_servicos?id=eq.${ag.cartorio_servico_id}&select=id,status,cobranca_id`)) || [];
        const c = s?.cobranca_id ? await cobrancaPaga(s.cobranca_id) : null;
        if (s?.status === 'aguardando_pagamento' && !c?.paga) { await atualizar(s.id, { status: 'cancelado', erro: 'envio ao jurídico cancelado antes do pagamento' }); servico = 'cancelado'; }
      }
      return res.status(200).json({ ok: true, servico });
    }

    if (b.acao === 'reenviar_boleto') {
      const [s] = (await sb('GET', `cartorio_servicos?id=eq.${Number(b.servico_id) || 0}&select=*`)) || [];
      if (!s) return res.status(404).json({ error: 'Serviço não encontrado' });
      if (!['aguardando_pagamento', 'pago', 'aguardando_credito'].includes(s.status)) return res.status(409).json({ error: `Serviço já está "${s.status}": o boleto não é mais necessário` });
      const email = await enviarBoletoCredito(s, { reenvio: true });
      return res.status(email.ok ? 200 : 502).json(email.ok ? { ok: true, email } : { error: `E-mail não saiu: ${email.erro}` });
    }

    if (b.acao !== 'agendar' && b.acao !== 'matricula') return res.status(400).json({ error: 'acao desconhecida' });
    const soMatricula = b.acao === 'matricula';
    // 17/12 (dono): liberado para a equipe. Sem crédito na ONR o pedido espera (aguardando_credito) e o dono é avisado.
    const modalidade = b.modalidade === 'inteiro_teor' ? 'inteiro_teor' : b.modalidade === 'visualizacao' ? 'visualizacao' : null;
    if (!modalidade) return res.status(400).json({ error: 'modalidade: visualizacao ou inteiro_teor' });
    const cart = b.cartorio || {};
    if (!Number(cart.id)) return res.status(400).json({ error: 'Escolha o cartório' });
    const matricula = String(b.matricula || '').trim();
    if (!matricula) return res.status(400).json({ error: 'Informe o número da matrícula' });
    const escolhido = b.cliente_id === null || b.cliente_id === 'nenhum' ? null : await clienteEscolhido(b.cliente_id);
    const a = await alvo({ casoId: b.caso_id, imovelId: b.imovel_id, clienteId: escolhido });
    const parametrosServico = { id_cartorio: Number(cart.id), cartorio_nome: cart.nome || null, cidade: cart.cidade || null, uf: cart.uf || null, matricula, finalidade: Number(b.finalidade) || 2 };

    if (soMatricula) {
      // Uma matrícula viva por lote e número: dois pedidos iguais gerariam dois boletos para a mesma pessoa.
      const dup = (await sb('GET', `cartorio_servicos?imovel_id=eq.${a.imovelId}&tipo=eq.${modalidade}&status=in.(aguardando_pagamento,pago,aguardando_credito)&select=id,parametros`)) || [];
      const igual = dup.find((x) => String(x.parametros?.matricula || '') === matricula);
      if (igual) return res.status(409).json({ error: `Já há um pedido aberto desta matrícula (serviço #${igual.id}). Reenvie o boleto por ele.` });
      const ab = await abrirServico({ casoId: a.casoId, imovelId: a.imovelId, clienteId: a.clienteId, tipo: modalidade, criadoPor: user.id, parametros: { ...parametrosServico, origem: 'matricula_avulsa' } });
      return res.status(200).json({ ok: true, isento: !!ab.servico?.isento, servico_id: ab.servico?.id, cobranca: ab.cobranca, whatsapp: ab.whatsapp, credito: ab.credito, rotulo: TIPOS[modalidade].rotulo });
    }

    const corpo = b.corpo || {};
    const emails = [...new Set((Array.isArray(corpo.emails) ? corpo.emails : []).map((e) => String(e || '').trim().toLowerCase()).filter((e) => RE_EMAIL.test(e)))].slice(0, 10);
    if (!emails.length) return res.status(400).json({ error: 'Informe ao menos um e-mail do jurídico' });

    // Um agendamento vivo por lote: dois acabariam mandando duas pastas iguais ao escritório.
    const vivos = (await sb('GET', `juridico_envios_agendados?imovel_id=eq.${a.imovelId}&status=in.(aguardando_matricula,enviando)&select=id`)) || [];
    if (vivos.length) return res.status(409).json({ error: 'Já há um envio ao jurídico esperando matrícula para este lote. Cancele-o antes de agendar outro.' });

    // O corpo vai para o bucket ANTES de qualquer cobrança: se não gravar, ninguém é cobrado por um envio que não sairia.
    const corpoPath = `juridico-agendado/${a.imovelId}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.json`;
    const up = await fetch(`${SB}/storage/v1/object/documentos/${corpoPath}`, {
      method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ texto: String(corpo.texto || '').slice(0, 4000), relatorios: Array.isArray(corpo.relatorios) ? corpo.relatorios.slice(0, 2) : [] }),
    });
    if (!up.ok) return res.status(502).json({ error: `Não consegui guardar o envio (storage ${up.status}). Nada foi cobrado.` });

    const ab = await abrirServico({
      casoId: a.casoId, imovelId: a.imovelId, clienteId: a.clienteId, tipo: modalidade, criadoPor: user.id,
      parametros: { ...parametrosServico, origem: 'envio_juridico' },
    });
    const [ag] = (await sb('POST', 'juridico_envios_agendados', {
      imovel_id: a.imovelId, caso_id: a.casoId, cartorio_servico_id: ab.servico?.id || null, modalidade,
      corpo_path: corpoPath, destinatarios: emails, criado_por: user.id,
    }, 'return=representation')) || [];
    if (!ag?.id) throw new Error(`serviço #${ab.servico?.id} aberto, mas o agendamento não foi gravado: cancele o serviço na tela`);
    return res.status(200).json({
      ok: true, agendado: ag, isento: !!ab.servico?.isento, servico_id: ab.servico?.id,
      cobranca: ab.cobranca, whatsapp: ab.whatsapp, credito: ab.credito, rotulo: TIPOS[modalidade].rotulo,
    });
  } catch (e) {
    console.error('[juridico-agendar]', e?.message || e);
    return res.status(e.status || 500).json({ error: String(e?.message || e).slice(0, 300) });
  }
}
