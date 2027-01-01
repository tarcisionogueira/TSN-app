/**
 * A IA do WhatsApp CONSULTA O ACERVO e sabe dos EVENTOS (10/12, dono).
 *
 * Acervo: quando a pessoa pergunta "quantos imóveis tem em X", a IA devolve só a linha
 * [[ACERVO: uf=BA; cidade=Feira de Santana; tipos=apartamento,casa; valor_max=400 mil; condominio=sim]].
 * O respondedor roda `wa_acervo_resumo` (agregados + 3 exemplos sem endereço) e chama a IA de novo com o
 * resultado. Uma consulta por mensagem, no máximo — a segunda volta da IA não pode pedir outra.
 *
 * Eventos: aula ao vivo ativa (eventos_live) e lançamentos cadastrados em app_config `wa_lancamentos`
 * ([{ titulo, quando, oferta, fecha_em, link }]). É a ÚNICA fonte de urgência que a IA pode usar —
 * escassez inventada é proibida no prompt.
 */
import { valorEmReais } from './_wa-dossie.js';
import { quandoPerto } from './_wa-nome.js';

const SITE = 'https://www.bidprobrasil.com.br';
const UTM = 'utm_source=whatsapp&utm_medium=ia&utm_campaign=atendimento';
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));
const TIPOS = new Set(['apartamento', 'casa', 'terreno', 'comercial', 'rural']);
const PAGTO = { a_vista: 'a_vista', financiado: 'financiado', parcelado: 'hipotecado', hipotecado: 'hipotecado' };

/** Igual a imoveis_leilao.cidade_norm (e ao `norm` de api/publico.js). */
export const normCidade = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

/** Lê o pedido de consulta. Sem UF válida não consulta (o país inteiro não responde a pergunta de ninguém). */
export function lerPedidoAcervo(texto) {
  const m = /\[\[ACERVO:([^\]]*)\]\]/.exec(String(texto || ''));
  if (!m) return null;
  const kv = {};
  for (const par of m[1].split(';')) {
    const i = par.indexOf('=');
    if (i > 0) kv[par.slice(0, i).trim().toLowerCase()] = par.slice(i + 1).trim();
  }
  // A sigla às vezes vem grudada na cidade ("Santos/SP") e a uf, vazia: sem isto o pedido era descartado e a resposta saía vazia.
  const uf = [kv.uf, ...String(kv.cidade || '').split(/[,|/()-]/)].map((x) => String(x || '').trim().toUpperCase()).find((x) => UFS.has(x)) || '';
  if (!UFS.has(uf)) return null;
  const p = { uf };
  // 15/12: "cidade=Salvador,Feira de Santana" virava uma cidade só, colada, e a busca não achava nada. Vale a primeira; as outras
  // ficam anotadas para a IA oferecer na sequência.
  const [cidade = '', ...outras] = String(kv.cidade || '').replace(/[[\]{}<>\r\n]/g, '').split(/[,|/]/).map((c) => c.trim().slice(0, 60)).filter(Boolean);
  const demais = outras.filter((c) => !UFS.has(c.toUpperCase())).slice(0, 3);
  if (demais.length) p.outras_cidades = demais;
  if (cidade && cidade !== '?') { p.cidade = cidade; p.cidade_norm = normCidade(cidade); }
  const tipos = String(kv.tipos || '').toLowerCase().split(/[,|/]/).map((t) => t.trim()).filter((t) => TIPOS.has(t));
  if (tipos.length) p.tipos = [...new Set(tipos)];
  if (/^(sim|s|true|1)$/i.test(String(kv.vaga || '').trim())) p.vaga = true; // só quem pediu vaga/box de garagem (17/12)
  const vmin = valorEmReais(kv.valor_min); if (vmin) p.valor_min = vmin;
  const vmax = valorEmReais(kv.valor_max); if (vmax) p.valor_max = vmax;
  // 14/12 (dono): "parcelado OU financiado" = as duas formas juntas — `pagamento=financiado,parcelado`.
  let pgs = [...new Set(String(kv.pagamento || '').toLowerCase().split(/[,|/]/).map((x) => PAGTO[x.trim()]).filter(Boolean))];
  // 14/12 (dono): quem pede A PRAZO quer as duas origens — financiamento (extrajudicial, banco) E hipotecário
  // parcelado judicial (art. 895). Pedir um traz os dois, sempre; só "à vista" fica sozinho.
  if (pgs.includes('financiado') || pgs.includes('hipotecado')) pgs = [...new Set([...pgs, 'financiado', 'hipotecado'])];
  if (pgs.length === 1) p.pagamento = pgs[0];
  else if (pgs.length > 1) p.pagamentos = pgs;
  // Bairro (14/12): a pessoa pediu "no bairro Nova Esperança" e a consulta ignorava — vinha a cidade inteira.
  const bairro = String(kv.bairro || '').replace(/[[\]{}<>\r\n*%(),.]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50);
  if (bairro && bairro !== '?' && p.cidade) p.bairro = bairro;
  if (/^(sim|true)$/i.test(kv.condominio || '')) p.condominio = true;
  return p;
}

/** Link da Busca já filtrada (a Busca lê estes parâmetros na chegada; sem login, passa pelo cadastro). */
export function linkBusca(p) {
  const q = new URLSearchParams({ estado: p.uf });
  if (p.cidade) q.set('cidades', p.cidade);
  if (p.tipos?.length === 1) q.set('tipo', p.tipos[0]);
  if (p.valor_min) q.set('valorMin', String(p.valor_min));
  if (p.valor_max) q.set('valorMax', String(p.valor_max));
  if (p.pagamento) q.set('pagamento', p.pagamento);
  else if (p.pagamentos?.length) q.set('pagamento', p.pagamentos.join(','));
  return `${SITE}/#/buscar?${q.toString()}&${UTM}&utm_content=acervo`;
}

const brl = (v) => (Number.isFinite(Number(v)) ? `R$ ${Math.round(Number(v)).toLocaleString('pt-BR')}` : '?');
const ROT_PAGTO = { a_vista: 'à vista', financiado: 'aceita financiamento', hipotecado: 'parcelado judicial (sinal + parcelas, com hipoteca ao juízo)' };

/** Resultado da consulta em texto curto para a IA (ela reescreve com as próprias palavras). */
/**
 * FAIXA DE VALOR ANTES DOS IMÓVEIS (15/12, dono). A Bela pediu "imóvel na praia" e o primeiro da lista custava R$ 1,6 mi:
 * ninguém tinha perguntado quanto ela quer investir. Puro, testável. Devolve:
 *  - {}                  a pessoa já deu valor neste pedido, ou já perguntamos uma vez e ela não disse (mostra assim mesmo);
 *  - { teto }            usa o capital do dossiê (só fora de compra a prazo: ali o capital é entrada, não preço);
 *  - { perguntar: true } não se sabe: traz os números do acervo, mas segura os imóveis e pergunta.
 */
const TETO_FAIXA = { ate_50k: 50000, '50_150k': 150000, '150_400k': 400000, '400k_1mi': 1000000 };
export const PERGUNTA_FAIXA = 'Para eu separar os que fazem sentido para você: até que valor de imóvel você quer ver? Por exemplo, até 150 mil, até 300 mil ou acima disso.';
const RE_PERGUNTOU_FAIXA = /(at[eé] que valor|at[eé] quanto|faixa de (valor|pre[cç]o)|quanto (voc[eê] )?(quer|pretende|pensa|tem|pode|gostaria)[^?]{0,40}(investir|gastar|pagar|separar|capital)|valor (voc[eê] )?(quer|pretende|pensa|tem em mente)|or[cç]amento)[^?]*\?/i;
/** A última fala nossa perguntou o valor e a pessoa respondeu com um: a vez é de MOSTRAR imóveis (15/12: "150mil a 500 mil"
 * recebeu conversa e convite, sem nenhum imóvel). */
export function respondeuFaixa(mensagens = []) {
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  if (i < 0 || !RE_PERGUNTOU_FAIXA.test(String(mensagens[i].conteudo || ''))) return false;
  return mensagens.slice(i + 1).some((m) => /\d|\bmil\b|milh[aãoõ]/i.test(String(m.conteudo || '').replace(/\S+@\S+/g, '')));
}
export function faixaDaBusca(p, { dossie = {}, mensagens = [] } = {}) {
  if (!p || p.valor_min || p.valor_max) return {};
  const aPrazo = !!p.pagamentos?.length || (p.pagamento && p.pagamento !== 'a_vista');
  if (!aPrazo) {
    if (dossie.faixa_capital === 'acima_1mi') return {};
    const teto = Number(dossie.capital_disponivel) >= 20000 ? Number(dossie.capital_disponivel) : TETO_FAIXA[dossie.faixa_capital];
    if (teto) return { teto };
  }
  if (mensagens.some((m) => m.autor_tipo !== 'cliente' && RE_PERGUNTOU_FAIXA.test(String(m.conteudo || '')))) return {};
  return { perguntar: true };
}

export function textoAcervoParaIa(p, r) {
  const onde = `${p.bairro ? `bairro ${p.bairro}, ` : ''}${p.cidade || 'todo o estado'}/${p.uf}`;
  const filtro = [p.tipos?.join(' ou '), p.condominio ? 'em condomínio' : null, p.valor_max ? `até ${brl(p.valor_max)}` : null,
    p.valor_min ? `a partir de ${brl(p.valor_min)}` : null, p.pagamento ? ROT_PAGTO[p.pagamento] : null,
    p.pagamentos?.length ? p.pagamentos.map((x) => ROT_PAGTO[x]).join(' OU ') : null].filter(Boolean).join(', ');
  if (!r || typeof r !== 'object') return `Consulta ao acervo (${onde}) FALHOU — não cite totais nem faixas de preço. Se vierem imóveis colados abaixo da sua resposta (aviso logo adiante), apresente-os e NÃO mande link da Busca; se não vierem, diga que na Busca ela vê tudo filtrado (pede um cadastro rápido antes): ${linkBusca(p)}`;
  const linhas = [`Consulta ao acervo ATIVO agora — ${onde}${filtro ? ` · ${filtro}` : ''}: ${r.total} imóvel(is).`];
  if (!r.total) {
    linhas.push(`Nenhum no filtro exato${p.bairro ? ' NESTE BAIRRO — diga isso com todas as letras, não ofereça imóvel de outro bairro como se fosse dele' : ''}: sugira afrouxar (outro tipo, valor maior, cidades vizinhas) e ofereça o alerta da Busca, que avisa quando entrar um novo.`);
  } else {
    const tipos = Object.entries(r.por_tipo || {}).map(([t, n]) => `${t} ${n}`).join(', ');
    if (tipos) linhas.push(`Por tipo: ${tipos}.`);
    if (r.valor_minimo?.menor) linhas.push(`Lance mínimo: de ${brl(r.valor_minimo.menor)} a ${brl(r.valor_minimo.maior)} (metade abaixo de ${brl(r.valor_minimo.mediana)}).`);
    if (r.desconto_mediano) linhas.push(`Desconto típico sobre a avaliação: ${Math.round(r.desconto_mediano)}%; ${r.com_desconto_40_mais} com 40% ou mais.`);
    linhas.push(`Aceitam financiamento: ${r.aceita_financiamento}. Hipotecário parcelado judicial: ${r.parcelado_judicial ?? '?'}. Em condomínio: ${r.em_condominio}. Judiciais: ${r.judicial}.`);
    if (r.com_data_conhecida) linhas.push(`Encerram nos próximos 30 dias: ${r.encerram_em_30_dias} (de ${r.com_data_conhecida} com data conhecida — não afirme que "não há" leilão no mês).`);
    if (r.bairros?.length) linhas.push(`Bairros com mais oferta: ${r.bairros.map((b) => `${b.bairro} (${b.n})`).join(', ')}.`);
    if (r.cidades?.length) linhas.push(`Cidades com mais oferta: ${r.cidades.map((c) => `${c.cidade} (${c.n})`).join(', ')}.`);
    for (const e of (r.exemplos || []).slice(0, 3)) {
      linhas.push(`Exemplo: ${e.tipo} no ${e.bairro || 'bairro não informado'}, avaliado em ${brl(e.valor_avaliacao)}, lance mínimo ${brl(e.lance_minimo)} (${e.desconto_pct}% abaixo), ${e.modalidade || ''}${e.forma_pagamento ? `, ${ROT_PAGTO[e.forma_pagamento] || e.forma_pagamento}` : ''}.`);
    }
  }
  // 14/12 (dono): o link da Busca pede CADASTRO antes de mostrar qualquer coisa. Os imóveis vão com o link
  // DE CADA UM (página aberta, com "Criar conta" e "Entrar" ali mesmo — e o login volta para o imóvel).
  linhas.push(`Link da Busca (EXIGE CADASTRO antes de mostrar — use só como "ver todos", nunca como o único link): ${linkBusca(p)}`);
  return linhas.join('\n');
}

export async function consultarAcervo(sb, p, tentativa = 1) {
  try {
    // v2 (14/12): bairro e várias formas de pagamento ("parcelado ou financiado").
    const pags = p.pagamentos?.length ? p.pagamentos : (p.pagamento ? [p.pagamento] : null);
    const r = await sb('POST', 'rpc/wa_acervo_resumo_v2', {
      p_uf: p.uf, p_cidade_norm: p.cidade_norm || null, p_tipos: p.tipos || null, p_valor_min: p.valor_min || null,
      p_valor_max: p.valor_max || null, p_pagamentos: pags, p_condominio: p.condominio ?? null, p_bairro: p.bairro || null,
    });
    return r && typeof r === 'object' && 'total' in r ? r : null;
  } catch (e) {
    console.warn(`[wa-acervo] consulta falhou (tentativa ${tentativa}):`, e?.message || e);
    // 14/12: um estouro de tempo isolado (57014) mandou o dono para o link da Busca. Uma segunda tentativa.
    if (tentativa < 2) return consultarAcervo(sb, p, tentativa + 1);
    return null;
  }
}

/** Próxima ocorrência de evento semanal (dia 0-6, hora em Brasília = UTC-3). */
export function proximaSemanal(dia, hora, agora = new Date()) {
  const alvo = new Date(agora);
  alvo.setUTCHours(Number(hora) + 3, 0, 0, 0);
  const delta = (Number(dia) - ((alvo.getUTCDay() + 7) % 7) + 7) % 7;
  alvo.setUTCDate(alvo.getUTCDate() + delta);
  if (alvo <= agora) alvo.setUTCDate(alvo.getUTCDate() + 7);
  return alvo;
}

const quandoBr = (d) => new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Texto dos eventos vigentes para a IA, ou '' quando não há nenhum (e aí ela não fala de evento). */
/** Lançamento que a IA ainda pode citar: ativo, com título, condição não vencida e (sem condição) que não passou. */
export function lancamentoVigente(l, agora = new Date()) {
  if (!l?.titulo || l.ativo === false) return false;
  const fecha = l.fecha_em ? new Date(l.fecha_em) : null;
  const data = l.data ? new Date(l.data) : null;
  if (fecha && fecha <= agora) return false;
  if (!fecha && data && data <= agora) return false;
  return true;
}

// GRUPO DO LANÇAMENTO (11/12, dono): link de convite do WhatsApp cadastrado no lançamento. Só o formato de convite
// (chat.whatsapp.com/<código>) — o link é colado pelo CÓDIGO embaixo da resposta, nunca escrito pela IA.
export const RE_LINK_GRUPO = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{10,40}$/;
// CADA LANÇAMENTO TEM O SEU GRUPO (11/12, dono): "quando encerrar essa campanha o convite deve parar de indicar esse grupo,
// no próximo lançamento será outro". O grupo vale até o FIM DA CAMPANHA, que não é o dia do evento: depois da palestra a
// campanha segue (gravação, condição) e o grupo é onde ela acontece. Prazo = `grupo_ate`; sem ele, o fim da condição
// (`fecha_em`); sem os dois, o próprio evento (`data`). Sem prazo nenhum o grupo NÃO vale: grupo esquecido no ar levaria
// gente nova para a campanha errada. Com dois grupos no ar ao mesmo tempo, vale o da campanha que termina primeiro.
export function fimDoGrupo(l) {
  for (const v of [l?.grupo_ate, l?.fecha_em, l?.data]) {
    const t = v ? Date.parse(v) : NaN;
    if (Number.isFinite(t)) return new Date(t);
  }
  return null;
}
/** AULA TODA TERÇA NO MESMO GRUPO (01/01/2027, dono): data da aula anterior com o grupo de `l`. Convite feito antes dela era para ela, não para esta. Puro. */
export function aulaAnterior(lancamentos = [], l = null) {
  const t = Date.parse(l?.data || ''); if (!l?.grupo || !Number.isFinite(t)) return null;
  const antes = (lancamentos || []).filter((x) => x?.ativo !== false && String(x?.grupo || '').trim() === String(l.grupo).trim()).map((x) => Date.parse(x.data || '')).filter((d) => d < t);
  return antes.length ? new Date(Math.max(...antes)).toISOString() : null;
}
export function grupoDosLancamentos(lancamentos = [], agora = new Date()) {
  const vivos = lancamentos
    .filter((x) => x?.titulo && x.ativo !== false && RE_LINK_GRUPO.test(String(x.grupo || '').trim()))
    .map((x) => ({ l: x, fim: fimDoGrupo(x) }))
    .filter((x) => x.fim && x.fim > agora)
    .sort((a, b) => a.fim - b.fim);
  if (!vivos.length) return null;
  const { l, fim } = vivos[0];
  const data = l.data && Number.isFinite(Date.parse(l.data)) ? l.data : null;
  return { titulo: String(l.titulo).slice(0, 140), link: String(l.grupo).trim(), data, ate: fim.toISOString(), desde: aulaAnterior(lancamentos, l) };
}

/** No dia e na véspera a IA só vê "HOJE, às 20h" / "AMANHÃ": com o dia da semana no texto ela dizia "terça-feira agora" na própria terça. */
const dataDita = (d, agora) => quandoPerto(d, agora.getTime())?.replace(/^\S+(?=,)/, (x) => x.toUpperCase()) || quandoBr(d);
export function textoEventosParaIa({ eventos = [], lancamentos = [] } = {}, agora = new Date()) {
  const linhas = [];
  for (const e of eventos) {
    const quando = e.recorrencia === 'semanal' && e.recorrencia_dia != null ? proximaSemanal(e.recorrencia_dia, e.recorrencia_hora ?? 19, agora)
      : e.data_hora ? new Date(e.data_hora) : null;
    if (!quando || quando <= agora) continue;
    const fecha = e.oferta_fecha_em && new Date(e.oferta_fecha_em) > agora ? ` Condição especial para quem estiver ao vivo, válida até ${quandoBr(e.oferta_fecha_em)}.` : '';
    linhas.push(`- AULA AO VIVO E GRATUITA "${String(e.titulo || '').slice(0, 140)}" — ${dataDita(quando, agora)} (horário de Brasília), com ${e.apresentador || 'o Tarcísio'}.${fecha} Inscrição: ${SITE}/aula/${e.slug}?${UTM}&utm_content=evento`);
  }
  // Série de aulas (mesmo título): a IA lê só a próxima por inteiro; as outras entram como datas, para quem não puder nessa.
  const aulas = lancamentos.filter((l) => l?.grupo && l.data && Date.parse(l.data) > agora.getTime() && lancamentoVigente(l, agora)).sort((a, b) => Date.parse(a.data) - Date.parse(b.data));
  const depois = new Set(aulas.filter((l, i) => aulas.findIndex((x) => x.titulo === l.titulo) < i));
  for (const l of lancamentos) {
    if (depois.has(l)) continue;
    // Cadastrados na tela Admin › Lançamentos (10/12): `data` = quando acontece (ISO), `quando` = texto livre
    // opcional, `ativo: false` = rascunho (a IA não vê). Sai da lista quando a condição vence ou, sem
    // condição, quando o lançamento já passou.
    if (!lancamentoVigente(l, agora)) continue;
    const fecha = l.fecha_em ? new Date(l.fecha_em) : null;
    const data = l.data ? new Date(l.data) : null;
    const quando = data && !Number.isNaN(data.getTime()) ? `${dataDita(data, agora)} (horário de Brasília)` : l.quando ? String(l.quando).slice(0, 80) : '';
    // 11/12: a LP das palestras (lucreantesdearrematar.com.br) é nossa e é o destino do lançamento.
    const link = /^https:\/\/(www\.)?(bidprobrasil|lucreantesdearrematar)\.com\.br\//.test(l.link || '') ? ` Link: ${l.link}` : '';
    linhas.push(`- LANÇAMENTO "${String(l.titulo).slice(0, 140)}"${quando ? ` — ${quando}` : ''}.${l.oferta ? ` ${String(l.oferta).slice(0, 2000)}.` : ''}${fecha ? ` Condição válida até ${quandoBr(fecha)}.` : ''}${link}`);
  }
  if (depois.size) linhas.push(`- PRÓXIMAS AULAS (mesmo conteúdo, mesmo grupo; só cite se ela não puder na data do bloco acima): ${[...depois].slice(0, 4).map((l) => quandoBr(l.data)).join('; ')}.`);
  return linhas.join('\n');
}

let _ev = null;
export async function eventosVigentes(sb) {
  if (_ev && Date.now() - _ev.em < 10 * 60000) return _ev.texto;
  try {
    const [eventos, cfg] = await Promise.all([
      sb('GET', 'eventos_live?ativo=eq.true&select=slug,titulo,data_hora,recorrencia,recorrencia_dia,recorrencia_hora,apresentador,oferta_fecha_em'),
      sb('GET', 'app_config?key=eq.wa_lancamentos&select=value'),
    ]);
    let lancamentos = [];
    try { const v = cfg?.[0]?.value; lancamentos = Array.isArray(v) ? v : v ? JSON.parse(v) : []; } catch (e) { console.warn('[wa-acervo] wa_lancamentos não é JSON válido:', e?.message || e); }
    const lista = Array.isArray(lancamentos) ? lancamentos : [];
    _ev = { em: Date.now(), texto: textoEventosParaIa({ eventos: eventos || [], lancamentos: lista }), lancamentos: lista };
    return _ev.texto;
  } catch (e) {
    console.warn('[wa-acervo] eventos ilegíveis (IA segue sem falar de evento):', e?.message || e);
    return '';
  }
}

/** Lançamentos cadastrados, pelo mesmo cache dos eventos. */
export async function lancamentosLidos(sb) { await eventosVigentes(sb); return _ev?.lancamentos || []; }

/** Grupo do lançamento vigente ({ titulo, link, data }) ou null. Mesmo cache de 10 min dos eventos. */
export async function grupoVigente(sb) {
  await eventosVigentes(sb);
  // Calculado na hora (não no cache de 10 min): no minuto em que a campanha encerra, o grupo sai.
  return _ev?.lancamentos ? grupoDosLancamentos(_ev.lancamentos) : null;
}

/**
 * BUSCA PELA CONVERSA (12/12, fase 3 do assessor pelo WhatsApp): para quem JÁ É cliente (perfil ligado ao telefone), além
 * do resumo, os 3 lotes com maior desconto que cabem no pedido, com o link de cada um. Os links saem do código, não da
 * IA (ela escreve a introdução; o bloco é colado embaixo), então nunca vai um imóvel inventado. Lote com praça já
 * encerrada e o que o cliente marcou "sem interesse" ficam de fora. Falha de leitura = sem bloco (a resposta da IA segue).
 */
/** "Nova Esperança" → `*nov_*_sp_r_n__*`: vogal e c viram `_` (casa com e sem acento), espaço vira `*`. */
export function padraoBairro(b) {
  const w = String(b || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  return `*${w.replace(/[aeiouc]/g, '_').replace(/ /g, '*')}*`;
}

/** Ids de imóvel já mandados a este telefone (links /#/imovel/<uuid> nas nossas mensagens dos últimos 14 dias). */
export function idsNosTextos(textos) {
  const ids = new Set();
  for (const t of textos || []) for (const m of String(t || '').matchAll(/#\/imovel\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi)) ids.add(m[1].toLowerCase());
  return ids;
}
export async function idsJaEnviados(sb, tel) {
  if (!tel) return new Set();
  try {
    const desde = new Date(Date.now() - 14 * 864e5).toISOString();
    const r = await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&direcao=eq.enviada&criado_em=gte.${encodeURIComponent(desde)}&texto=like.${encodeURIComponent('*#/imovel/*')}&select=texto&order=criado_em.desc&limit=40`);
    return idsNosTextos((r || []).map((m) => m.texto));
  } catch (e) {
    console.warn('[wa-acervo] imóveis já enviados não lidos (pode repetir):', e?.message || e);
    return new Set();
  }
}

/**
 * 14/12 (dono): "me traga mais de um, os mais descontados, e se eu for recusando vai mandando outros". Devolve os
 * `quantos` de MAIOR desconto que ainda NÃO foram mandados a este telefone (`excluir`), e quantos ainda restam depois.
 * O retorno é um array (compatível) com `.restantes` e `.jaEnviados` pendurados.
 */
/**
 * 15/12 (dono): BAIRROS DE INTERESSE do dossiê na cidade pedida. Só ordenam (vêm na frente), nunca excluem o resto da
 * cidade. Pedido que já traz bairro não usa a preferência: ali a pessoa disse onde quer.
 */
export function bairrosPreferidos(p, dossie = {}) {
  if (!p?.cidade_norm || p.bairro) return [];
  const lista = Array.isArray(dossie?.perfil_ia?.bairros) ? dossie.perfil_ia.bairros : [];
  return lista.filter((b) => b?.bairro && normCidade(b.cidade) === p.cidade_norm && String(b.uf || '').toUpperCase() === p.uf).map((b) => b.bairro);
}

export async function lotesParaCliente(sb, p, userId, { encerrado, excluir, quantos = 3, preferidos = [] } = {}) {
  const q = [`ativo=eq.true`, `estado=ilike.${encodeURIComponent(p.uf)}`,
    p.cidade_norm ? `cidade_norm=eq.${encodeURIComponent(p.cidade_norm)}` : null,
    p.tipos?.length ? `tipo=in.(${p.tipos.join(',')})` : null,
    p.valor_min ? `valor_minimo=gte.${p.valor_min}` : null,
    p.valor_max ? `valor_minimo=lte.${p.valor_max}` : null,
    p.pagamento ? `forma_pagamento=eq.${p.pagamento}` : null,
    p.pagamentos?.length ? `forma_pagamento=in.(${p.pagamentos.join(',')})` : null,
    p.bairro ? `bairro=ilike.${encodeURIComponent(padraoBairro(p.bairro))}` : null,
    p.condominio ? 'nomecondominio=not.is.null' : null,
    'desconto_percentual=gte.1', 'desconto_percentual=lte.95',
    'select=id,titulo,cidade,estado,tipo,modalidade,devedor_pode_quitar_ate,bairro,valor_minimo,valor_minimo_ref,valor_avaliacao,desconto_percentual,data_leilao,data_leilao_2,data_fim,praca1_fim,praca2_fim',
    'order=desconto_percentual.desc', 'limit=80'].filter(Boolean).join('&');
  try {
    const orPref = preferidos.length ? `&or=(${preferidos.map((b) => `bairro.ilike.${encodeURIComponent(padraoBairro(b))}`).join(',')})` : '';
    const [geral, nosPreferidos, fora] = await Promise.all([
      sb('GET', `imoveis_leilao?${q}`),
      // Consulta própria: em cidade grande, o bairro preferido pode não estar entre os 80 de maior desconto.
      orPref ? sb('GET', `imoveis_leilao?${q}${orPref}`).catch((e) => { console.warn('[wa-acervo] bairros preferidos não lidos (segue só por desconto):', e?.message || e); return []; }) : [],
      userId ? sb('GET', `feedback_imovel?user_id=eq.${userId}&sinal=eq.sem_interesse&select=imovel_id&limit=500`) : [],
    ]);
    const alvos = preferidos.map(semAcentos);
    const ehPreferido = (l) => { const b = semAcentos(l.bairro); return !!b && alvos.some((a) => b.includes(a)); };
    const lotes = [...new Map([...(geral || []), ...(nosPreferidos || [])].map((l) => [String(l.id), l])).values()]
      .sort((a, b) => Number(b.desconto_percentual) - Number(a.desconto_percentual));
    const sem = new Set((fora || []).map((f) => String(f.imovel_id)));
    // 17/12 (Edson): quem pediu apartamento até R$ 100 mil recebeu "Vaga de Garagem 5 (apto 501)". O acervo grava vaga e
    // box como `apartamento` (48 ativos), e o desconto alto as põe no topo. Vaga/box só sai para quem pediu vaga.
    const validos = lotes.filter((l) => !sem.has(String(l.id)) && !(encerrado && encerrado(l)) && (p.vaga || !ehVagaOuBox(l)));
    const novos = validos.filter((l) => !excluir?.has(String(l.id).toLowerCase()));
    // Preferidos na frente, mas sempre com pelo menos um de outro bairro quando houver (interesse a mais, não exclusão).
    const pref = alvos.length ? novos.filter(ehPreferido).map((l) => ({ ...l, preferido: true })) : [];
    const outros = alvos.length ? novos.filter((l) => !ehPreferido(l)) : novos;
    const frente = pref.slice(0, outros.length ? Math.max(1, quantos - 1) : quantos);
    const escolhidos = [...frente, ...outros.slice(0, quantos - frente.length)];
    return Object.assign(escolhidos, { restantes: Math.max(0, novos.length - escolhidos.length), jaEnviados: validos.length - novos.length });
  } catch (e) {
    console.warn('[wa-acervo] lotes para o cliente não lidos:', e?.message || e);
    return [];
  }
}

/** Vaga de garagem, box ou estacionamento vendido sozinho (não o apartamento "com vaga"). */
export function ehVagaOuBox(l) {
  const t = String(l?.titulo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Só pelo COMEÇO do título: "Apartamento e vaga de garagem" é apartamento (conferido no acervo em 17/12).
  return /^\W*(\d+\s*)?(vagas?|box(es)?|garagem|estacionamento)\b/.test(t);
}
const semAcentos = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const quandoCurto = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
/** Bloco numerado colado embaixo da resposta da IA. A fase 2 (relatório) entende "o 2" / "o segundo" depois disto. */
export function blocoLotes(lotes, { cliente = true } = {}) {
  if (!lotes?.length) return '';
  const linhas = lotes.map((l, i) => {
    const lance = Number(l.valor_minimo_ref ?? l.valor_minimo) || null;
    const nome = String(l.titulo || `${l.tipo || 'Imóvel'} em ${l.cidade}`).replace(/\s+/g, ' ').trim().slice(0, 70);
    const data = l.data_leilao_2 || l.data_leilao;
    return `${i + 1}) ${nome}${l.bairro ? ` (${String(l.bairro).trim()}${l.preferido ? ', bairro do seu interesse' : ''})` : ''}\n   Lance ${brl(lance)}${l.desconto_percentual ? `, ${Math.round(l.desconto_percentual)}% abaixo da avaliação` : ''}${data ? (l.modalidade === 'venda_direta' ? (String(data) < '2031' ? `, venda direta (proposta até ${quandoCurto(data)})` : ', venda direta')
      + (l.devedor_pode_quitar_ate >= new Date().toISOString().slice(0, 10) ? `; o devedor ainda pode quitar a dívida até ${quandoCurto(l.devedor_pode_quitar_ate + 'T12:00:00')}` : '') : `, leilão ${quandoCurto(data)}`) : ''}\n   ${SITE}/#/imovel/${l.id}`;
  });
  // Quem ainda não tem conta não pede relatório por aqui (o fluxo exige o perfil) — o convite muda.
  return `${linhas.join('\n\n')}\n\n${cliente
    ? 'Quer o relatório de algum? Responda, por exemplo, "relatório do 2".'
    : 'O link abre o imóvel; para ver documentos e análise, é só criar a conta ou entrar ali mesmo, que você volta direto para ele.'}`;
}
