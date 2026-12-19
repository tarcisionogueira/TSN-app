/**
 * Agenda de leilões dos assessorados (26/11, pedido do dono) — fonte ÚNICA para a tela
 * (/assessorados → calendário) e para o lembrete por e-mail (api/leiloes-agenda-cron.js).
 * As duas leem daqui para não poderem divergir: o que aparece no calendário é exatamente o que
 * gera aviso na véspera e no dia.
 *
 * O que entra na agenda:
 *   - oportunidade SELECIONADA pela equipe e APROVADA pelo cliente (oportunidades_selecionadas,
 *     status 'aprovada'). Só depois do "aprovo" do cliente — a seleção pendente não é compromisso.
 *   - caso CONTRATADO ainda sem arremate (casos sem arrematado_em/posse_em, fora de 'concluido').
 * Cada praça com data vira um evento. Lote com resultado definido (vendido, arrematado…) sai.
 *
 * Leitura que falha LANÇA (não vira "agenda vazia"): calendário vazio tem de significar "não há
 * leilão", nunca "não consegui ler" — é a forma nº 2 do CLAUDE.md.
 */
export const TZ = 'America/Sao_Paulo';

// `data_leilao` é TEXTO com fuso ("2026-11-24T14:30:00-03:00") e `data_leilao_2` é timestamptz.
// Data sem hora chega como meia-noite UTC ("2026-10-20 00:00:00+00"): no fuso de Brasília isso
// cairia no DIA ANTERIOR às 21h. Meia-noite UTC exata = "só a data", e o dia sai da parte UTC.
export function lerDataPraca(v) {
  if (!v) return null;
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { iso: `${s}T12:00:00-03:00`, dia: s, horaConhecida: false };
  // O PostgREST devolve timestamptz como "2026-10-20 00:00:00+00": o "+00" sem minutos o JS não
  // lê (Date.parse → NaN) e a 2ª praça sumia da agenda calada. Normaliza para "+00:00".
  const ms = Date.parse(s.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'));
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) {
    const dia = d.toISOString().slice(0, 10);
    return { iso: `${dia}T12:00:00-03:00`, dia, horaConhecida: false };
  }
  return { iso: d.toISOString(), dia: diaNoFuso(d), horaConhecida: true };
}

export function diaNoFuso(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

// Diferença em DIAS DE CALENDÁRIO (no fuso de Brasília) entre hoje e o dia do leilão.
export function diasAte(agoraMs, dia) {
  const a = Date.parse(`${diaNoFuso(new Date(agoraMs))}T00:00:00Z`);
  const b = Date.parse(`${dia}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * @param ler   (path) => Promise<array> — leitor do PostgREST que LANÇA em não-2xx.
 * @param clienteIds  restringe aos clientes (null = todos os que têm caso/aprovação).
 * @param desdeDias   quantos dias para trás manter (o calendário mostra o mês corrente inteiro).
 */
export async function montarAgenda(ler, { clienteIds = null, desdeDias = 31, agora = Date.now() } = {}) {
  if (Array.isArray(clienteIds) && !clienteIds.length) return [];
  const filtroCli = Array.isArray(clienteIds) ? `cliente_id=in.(${clienteIds.join(',')})&` : '';

  const [aprovadas, casos] = await Promise.all([
    ler(`oportunidades_selecionadas?${filtroCli}status=eq.aprovada&select=id,cliente_id,imovel_id,decidida_em`),
    ler(`casos?${filtroCli}arrematado_em=is.null&posse_em=is.null&status_etapa=neq.concluido&imovel_id=not.is.null&select=id,cliente_id,cliente_avulso_nome,imovel_id,imovel_endereco,imovel_valor`),
  ]);

  // Um imóvel por cliente: se o mesmo lote está como caso E como aprovada, vale o caso (é o
  // registro operacional), mas a origem 'aprovada' fica marcada.
  const itens = new Map();
  for (const a of aprovadas) {
    if (!UUID.test(String(a.imovel_id))) continue;
    itens.set(`${a.cliente_id}|${a.imovel_id}`, { cliente_id: a.cliente_id, imovel_id: String(a.imovel_id), origem: 'aprovada', caso_id: null });
  }
  for (const c of casos) {
    if (!UUID.test(String(c.imovel_id))) continue;
    // Caso AVULSO (17/12): sem conta → cliente_id NULL. A chave usa o caso para não fundir dois avulsos.
    const k = c.cliente_id ? `${c.cliente_id}|${c.imovel_id}` : `avulso:${c.id}|${c.imovel_id}`;
    const ja = itens.get(k);
    itens.set(k, { cliente_id: c.cliente_id || null, avulso_nome: c.cliente_avulso_nome || null, imovel_id: String(c.imovel_id), origem: ja ? 'aprovada' : 'caso', caso_id: c.id, endereco: c.imovel_endereco, valor_caso: c.imovel_valor });
  }
  if (!itens.size) return [];

  const imovelIds = [...new Set([...itens.values()].map((i) => i.imovel_id))];
  // NULL de caso avulso não entra no in.(): `in.(null,…)` é 400 no PostgREST e derrubava a agenda inteira.
  const cliIds = [...new Set([...itens.values()].map((i) => i.cliente_id).filter(Boolean))];
  const [imoveis, perfis] = await Promise.all([
    ler(`imoveis_leilao?id=in.(${imovelIds.join(',')})&select=id,titulo,cidade,estado,endereco,data_leilao,data_leilao_2,valor_avaliacao,valor_minimo,valor_minimo_2,url_lote,resultado_leilao,ativo`),
    cliIds.length ? ler(`perfis?id=in.(${cliIds.join(',')})&select=id,nome`) : [],
  ]);
  const imv = new Map(imoveis.map((i) => [String(i.id), i]));
  const nome = new Map(perfis.map((p) => [p.id, p.nome]));
  // Resultado que ENCERRA o lote. 'sem_lance' NÃO encerra (1ª praça deserta → a 2ª ainda vem) e
  // 'indeterminado' é "o apurador não soube" — os dois continuam na agenda.
  const encerrado = (r) => ['vendido', 'cancelado'].includes(String(r || ''));

  const limite = agora - desdeDias * 86400000;
  const eventos = [];
  for (const it of itens.values()) {
    const im = imv.get(it.imovel_id);
    if (!im || encerrado(im.resultado_leilao)) continue;
    const pracas = [
      { praca: 1, data: lerDataPraca(im.data_leilao), lance: im.valor_minimo },
      { praca: 2, data: lerDataPraca(im.data_leilao_2), lance: im.valor_minimo_2 ?? im.valor_minimo },
    ].filter((p) => p.data);
    const temDuas = pracas.length > 1;
    for (const p of pracas) {
      if (Date.parse(`${p.data.dia}T23:59:59-03:00`) < limite) continue;
      eventos.push({
        chave: `${it.cliente_id || `avulso:${it.caso_id}`}|${it.imovel_id}|${p.praca}|${p.data.dia}`,
        cliente_id: it.cliente_id,
        avulso: !it.cliente_id,
        cliente_nome: nome.get(it.cliente_id) || it.avulso_nome || 'Cliente',
        imovel_id: it.imovel_id,
        caso_id: it.caso_id,
        origem: it.origem,
        titulo: im.titulo || it.endereco || 'Imóvel',
        cidade: im.cidade || null,
        uf: im.estado || null,
        praca: temDuas ? p.praca : null,
        quando: p.data.iso,
        dia: p.data.dia,
        hora_conhecida: p.data.horaConhecida,
        lance_minimo: Number(p.lance) || Number(it.valor_caso) || null,
        avaliacao: Number(im.valor_avaliacao) > 0 ? Number(im.valor_avaliacao) : null,
        url_lote: im.url_lote || null,
        lote_ativo: im.ativo !== false,
      });
    }
  }
  eventos.sort((a, b) => Date.parse(a.quando) - Date.parse(b.quando));
  return eventos;
}

/**
 * Totais das operações REALIZADAS — o painel global da tela de Assessorados.
 * Devolve { imoveis, veiculos }, cada um com a mesma forma (ver `vazio`).
 *
 * IMÓVEIS
 *   - caso de assessoria com `arrematado_em` (em andamento ou concluído);
 *   - (só no escopo do admin) as operações PRÓPRIAS dos administradores em "Meus arrematados"
 *     (26/11, dono: "inclua as minhas operações… estão em meus arrematados no meu usuário, pois
 *     são minhas mesmo"). Portfólio que já é um caso não conta duas vezes.
 *   aquisição: valor do arremate (arrematados.valor_arrematacao) → lance vencedor → valor do caso.
 *   avaliação: imoveis_leilao.valor_avaliacao → avaliação do portfólio → VALOR DE VENDA
 *              (revenda_valor). As operações antigas do dono não têm avaliação de edital, têm a
 *              venda; usar a venda é mais fiel que deixar de fora, e a tela diz quantas usaram.
 * VEÍCULOS
 *   - veiculo_casos fora de 'cancelado' com valor de arremate.
 *   aquisição: total pago ao leiloeiro → valor do arremate.
 *   avaliação: FIPE do caso (veiculo_casos.valor_fipe) → FIPE do lote no acervo.
 *   concluído = etapa 'concluido'.
 * lucro bruto projetado = avaliação − aquisição, SÓ sobre quem tem as duas pontas. Sem avaliação
 * NÃO vira zero (inventaria prejuízo): conta em `sem_avaliacao` e a tela diz quantos.
 */
export async function totaisRealizadas(ler, { clienteIds = null } = {}) {
  const [imoveis, veiculos] = await Promise.all([
    totaisImoveis(ler, clienteIds),
    totaisVeiculos(ler, clienteIds),
  ]);
  return { imoveis, veiculos };
}

const num = (v) => (Number(v) > 0 ? Number(v) : null);
// LUCRO SOBRE O VALOR DE MERCADO (09/12, dono): "inclua o valor de mercado calculado tanto para o imóvel e
// veículo e o lucro calcule com relação ao valor de mercado". Mercado = o que o RELATÓRIO calculou
// (mercadológico do imóvel: result.valorMercado; análise do veículo: result.revendaMercado.valor). Operação
// sem relatório usa a avaliação/FIPE como base do lucro e entra na nota `lucro_pela_avaliacao` — o card
// diz quantas, em vez de somar zero calado ou deixar a operação fora da conta.
function somar(t, { aquisicao, avaliacao, mercado = null, concluida, viaVenda = false, propria = false }) {
  t.qtd++;
  if (propria) t.proprias++;
  if (concluida) t.concluidas++; else t.em_andamento++;
  if (aquisicao) t.valor_aquisicao += aquisicao; else t.sem_aquisicao++;
  if (avaliacao) { t.valor_avaliacao += avaliacao; if (viaVenda) t.avaliacao_por_venda++; } else t.sem_avaliacao++;
  if (mercado) { t.valor_mercado += mercado; t.mercado_qtd++; }
  const base = mercado || avaliacao;
  if (aquisicao && base) {
    t.lucro_bruto += base - aquisicao;
    t.base_lucro_aquisicao += aquisicao;
    t.base_lucro_qtd++;
    if (!mercado) t.lucro_pela_avaliacao++;
  }
}

// Último relatório concluído por item: o do PRÓPRIO cliente primeiro, senão o mais recente de qualquer um
// (o valor de mercado é do imóvel/veículo, não de quem pediu). Linhas chegam ordenadas por updated_at desc.
function mapaMercado(linhas, chave) {
  const doDono = new Map(), qualquer = new Map();
  for (const l of linhas) {
    const v = num(l.valor);
    if (!v) continue;
    const k = String(l[chave]);
    if (!qualquer.has(k)) qualquer.set(k, v);
    const kd = `${l.user_id}|${k}`;
    if (!doDono.has(kd)) doDono.set(kd, v);
  }
  return (userId, id) => doDono.get(`${userId}|${id}`) ?? qualquer.get(String(id)) ?? null;
}

async function totaisImoveis(ler, clienteIds) {
  const t = vazio();
  if (Array.isArray(clienteIds) && !clienteIds.length) return t;
  const escopoAdmin = !Array.isArray(clienteIds);
  const filtroCli = escopoAdmin ? '' : `cliente_id=in.(${clienteIds.join(',')})&`;
  const [casos, admins] = await Promise.all([
    ler(`casos?${filtroCli}arrematado_em=not.is.null&select=id,cliente_id,imovel_id,imovel_valor,posse_em,registro_em`),
    escopoAdmin ? ler('perfis?role=eq.admin&select=id') : [],
  ]);
  const adminIds = admins.map((a) => a.id);
  const donosPortfolio = [...new Set([...casos.map((c) => c.cliente_id), ...adminIds])].filter(Boolean);
  const portfolio = donosPortfolio.length
    ? await ler(`arrematados?user_id=in.(${donosPortfolio.join(',')})&select=user_id,imovel_id,valor_arrematacao,revenda_valor,revenda_data,aval:imovel->>valor_avaliacao`)
    : [];
  const imovelIds = [...new Set([...casos.map((c) => c.imovel_id), ...portfolio.map((p) => p.imovel_id)].map((x) => String(x || '')).filter((x) => UUID.test(x)))];
  const [imoveis, mercadologicos] = imovelIds.length ? await Promise.all([
    ler(`imoveis_leilao?id=in.(${imovelIds.join(',')})&select=id,valor_avaliacao,valor_lance_vencedor`),
    ler(`analises_mercado?imovel_id=in.(${imovelIds.join(',')})&status=eq.concluida&select=user_id,imovel_id,valor:result->>valorMercado&order=updated_at.desc`),
  ]) : [[], []];
  const imv = new Map(imoveis.map((i) => [String(i.id), i]));
  const mercadoDe = mapaMercado(mercadologicos, 'imovel_id');
  const port = new Map(portfolio.filter((a) => a.imovel_id).map((a) => [`${a.user_id}|${a.imovel_id}`, a]));
  const deCaso = new Set(casos.map((c) => `${c.cliente_id}|${c.imovel_id}`));
  // Mesmo imóvel com outro cadastro no portfólio (Y17, 19/12): mesmo lance de um caso do mesmo dono = já contado.
  const lanceDeCaso = new Set(casos.filter((c) => num(c.imovel_valor)).map((c) => `${c.cliente_id}|${num(c.imovel_valor).toFixed(2)}`));

  for (const c of casos) {
    const im = imv.get(String(c.imovel_id));
    const pf = port.get(`${c.cliente_id}|${c.imovel_id}`);
    const av = num(im?.valor_avaliacao) ?? num(pf?.aval);
    somar(t, {
      aquisicao: num(pf?.valor_arrematacao) ?? num(im?.valor_lance_vencedor) ?? num(c.imovel_valor),
      avaliacao: av ?? num(pf?.revenda_valor),
      mercado: mercadoDe(c.cliente_id, c.imovel_id),
      viaVenda: !av && !!num(pf?.revenda_valor),
      concluida: !!(c.posse_em && c.registro_em),
    });
  }
  // Operações próprias dos administradores (só no escopo do admin), sem repetir o que já é caso.
  const adminSet = new Set(adminIds);
  for (const a of portfolio) {
    if (!adminSet.has(a.user_id) || (a.imovel_id && deCaso.has(`${a.user_id}|${a.imovel_id}`))
      || (num(a.valor_arrematacao) && lanceDeCaso.has(`${a.user_id}|${num(a.valor_arrematacao).toFixed(2)}`))) continue;
    const im = imv.get(String(a.imovel_id));
    const av = num(im?.valor_avaliacao) ?? num(a.aval);
    somar(t, {
      aquisicao: num(a.valor_arrematacao) ?? num(im?.valor_lance_vencedor),
      avaliacao: av ?? num(a.revenda_valor),
      mercado: a.imovel_id ? mercadoDe(a.user_id, a.imovel_id) : null,
      viaVenda: !av && !!num(a.revenda_valor),
      // Operação própria registrada com venda (ou de antes do sistema) já foi concluída.
      concluida: true,
      propria: true,
    });
  }
  return t;
}

// Veículo concluído = retirado E transferido (documento em nome). Regra do dono, 19/12 (regra_negocio
// 'veiculo_operacao_concluida'): é o paralelo de imissão na posse + registro do imóvel.
export const VEICULO_CONCLUIDO = ['documentado', 'concluido'];

async function totaisVeiculos(ler, clienteIds) {
  const t = vazio();
  if (Array.isArray(clienteIds) && !clienteIds.length) return t;
  const filtroCli = Array.isArray(clienteIds) ? `cliente_id=in.(${clienteIds.join(',')})&` : '';
  const casos = await ler(`veiculo_casos?${filtroCli}etapa=neq.cancelado&select=id,cliente_id,veiculo_id,valor_arremate,valor_total_pago,valor_fipe,etapa`);
  const ids = [...new Set(casos.map((c) => String(c.veiculo_id || '')).filter((x) => UUID.test(x)))];
  const [lotes, analises] = ids.length ? await Promise.all([
    ler(`veiculos_leilao?id=in.(${ids.join(',')})&select=id,valor_fipe`),
    ler(`analises_veiculo?veiculo_id=in.(${ids.join(',')})&status=eq.concluida&select=user_id,veiculo_id,valor:result->revendaMercado->>valor&order=updated_at.desc`),
  ]) : [[], []];
  const fipe = new Map(lotes.map((l) => [String(l.id), num(l.valor_fipe)]));
  const mercadoDe = mapaMercado(analises, 'veiculo_id');
  for (const c of casos) {
    const aquisicao = num(c.valor_total_pago) ?? num(c.valor_arremate);
    if (!aquisicao) continue; // caso aberto sem arremate ainda não é operação realizada
    somar(t, {
      aquisicao,
      avaliacao: num(c.valor_fipe) ?? fipe.get(String(c.veiculo_id)) ?? null,
      mercado: c.veiculo_id ? mercadoDe(c.cliente_id, c.veiculo_id) : null,
      concluida: VEICULO_CONCLUIDO.includes(c.etapa),
    });
  }
  return t;
}

function vazio() {
  return { qtd: 0, proprias: 0, em_andamento: 0, concluidas: 0, valor_avaliacao: 0, valor_aquisicao: 0, lucro_bruto: 0,
    base_lucro_aquisicao: 0, base_lucro_qtd: 0, sem_avaliacao: 0, sem_aquisicao: 0, avaliacao_por_venda: 0,
    valor_mercado: 0, mercado_qtd: 0, lucro_pela_avaliacao: 0 };
}
