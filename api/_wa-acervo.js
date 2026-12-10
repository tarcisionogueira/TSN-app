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
  const uf = String(kv.uf || '').toUpperCase();
  if (!UFS.has(uf)) return null;
  const p = { uf };
  const cidade = String(kv.cidade || '').replace(/[[\]{}<>\r\n]/g, '').trim().slice(0, 60);
  if (cidade && cidade !== '?') { p.cidade = cidade; p.cidade_norm = normCidade(cidade); }
  const tipos = String(kv.tipos || '').toLowerCase().split(/[,|/]/).map((t) => t.trim()).filter((t) => TIPOS.has(t));
  if (tipos.length) p.tipos = [...new Set(tipos)];
  const vmin = valorEmReais(kv.valor_min); if (vmin) p.valor_min = vmin;
  const vmax = valorEmReais(kv.valor_max); if (vmax) p.valor_max = vmax;
  const pg = PAGTO[String(kv.pagamento || '').toLowerCase()]; if (pg) p.pagamento = pg;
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
  return `${SITE}/#/buscar?${q.toString()}&${UTM}&utm_content=acervo`;
}

const brl = (v) => (Number.isFinite(Number(v)) ? `R$ ${Math.round(Number(v)).toLocaleString('pt-BR')}` : '?');
const ROT_PAGTO = { a_vista: 'à vista', financiado: 'aceita financiamento', hipotecado: 'parcelado judicial (sinal + parcelas, com hipoteca ao juízo)' };

/** Resultado da consulta em texto curto para a IA (ela reescreve com as próprias palavras). */
export function textoAcervoParaIa(p, r) {
  const onde = `${p.cidade || 'todo o estado'}/${p.uf}`;
  const filtro = [p.tipos?.join(' ou '), p.condominio ? 'em condomínio' : null, p.valor_max ? `até ${brl(p.valor_max)}` : null,
    p.valor_min ? `a partir de ${brl(p.valor_min)}` : null, p.pagamento ? ROT_PAGTO[p.pagamento] : null].filter(Boolean).join(', ');
  if (!r || typeof r !== 'object') return `Consulta ao acervo (${onde}) FALHOU — não cite números; diga que na Busca ela vê tudo filtrado. Link: ${linkBusca(p)}`;
  const linhas = [`Consulta ao acervo ATIVO agora — ${onde}${filtro ? ` · ${filtro}` : ''}: ${r.total} imóvel(is).`];
  if (!r.total) {
    linhas.push('Nenhum no filtro exato: sugira afrouxar (outro tipo, valor maior, cidades vizinhas) e ofereça o alerta da Busca, que avisa quando entrar um novo.');
  } else {
    const tipos = Object.entries(r.por_tipo || {}).map(([t, n]) => `${t} ${n}`).join(', ');
    if (tipos) linhas.push(`Por tipo: ${tipos}.`);
    if (r.valor_minimo?.menor) linhas.push(`Lance mínimo: de ${brl(r.valor_minimo.menor)} a ${brl(r.valor_minimo.maior)} (metade abaixo de ${brl(r.valor_minimo.mediana)}).`);
    if (r.desconto_mediano) linhas.push(`Desconto típico sobre a avaliação: ${Math.round(r.desconto_mediano)}%; ${r.com_desconto_40_mais} com 40% ou mais.`);
    linhas.push(`Aceitam financiamento: ${r.aceita_financiamento}. Em condomínio: ${r.em_condominio}. Judiciais: ${r.judicial}.`);
    if (r.com_data_conhecida) linhas.push(`Encerram nos próximos 30 dias: ${r.encerram_em_30_dias} (de ${r.com_data_conhecida} com data conhecida — não afirme que "não há" leilão no mês).`);
    if (r.bairros?.length) linhas.push(`Bairros com mais oferta: ${r.bairros.map((b) => `${b.bairro} (${b.n})`).join(', ')}.`);
    if (r.cidades?.length) linhas.push(`Cidades com mais oferta: ${r.cidades.map((c) => `${c.cidade} (${c.n})`).join(', ')}.`);
    for (const e of (r.exemplos || []).slice(0, 3)) {
      linhas.push(`Exemplo: ${e.tipo} no ${e.bairro || 'bairro não informado'}, avaliado em ${brl(e.valor_avaliacao)}, lance mínimo ${brl(e.lance_minimo)} (${e.desconto_pct}% abaixo), ${e.modalidade || ''}${e.forma_pagamento ? `, ${ROT_PAGTO[e.forma_pagamento] || e.forma_pagamento}` : ''}.`);
    }
  }
  linhas.push(`Link da Busca já filtrada: ${linkBusca(p)}`);
  return linhas.join('\n');
}

export async function consultarAcervo(sb, p) {
  try {
    const r = await sb('POST', 'rpc/wa_acervo_resumo', {
      p_uf: p.uf, p_cidade_norm: p.cidade_norm || null, p_tipos: p.tipos || null, p_valor_min: p.valor_min || null,
      p_valor_max: p.valor_max || null, p_pagamento: p.pagamento || null, p_condominio: p.condominio ?? null,
    });
    return r && typeof r === 'object' && 'total' in r ? r : null;
  } catch (e) {
    console.warn('[wa-acervo] consulta falhou:', e?.message || e);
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
export function textoEventosParaIa({ eventos = [], lancamentos = [] } = {}, agora = new Date()) {
  const linhas = [];
  for (const e of eventos) {
    const quando = e.recorrencia === 'semanal' && e.recorrencia_dia != null ? proximaSemanal(e.recorrencia_dia, e.recorrencia_hora ?? 19, agora)
      : e.data_hora ? new Date(e.data_hora) : null;
    if (!quando || quando <= agora) continue;
    const fecha = e.oferta_fecha_em && new Date(e.oferta_fecha_em) > agora ? ` Condição especial para quem estiver ao vivo, válida até ${quandoBr(e.oferta_fecha_em)}.` : '';
    linhas.push(`- AULA AO VIVO E GRATUITA "${String(e.titulo || '').slice(0, 140)}" — ${quandoBr(quando)} (horário de Brasília), com ${e.apresentador || 'o Tarcísio'}.${fecha} Inscrição: ${SITE}/aula/${e.slug}?${UTM}&utm_content=evento`);
  }
  for (const l of lancamentos) {
    // Cadastrados na tela Admin › Lançamentos (10/12): `data` = quando acontece (ISO), `quando` = texto livre
    // opcional, `ativo: false` = rascunho (a IA não vê). Sai da lista quando a condição vence ou, sem
    // condição, quando o lançamento já passou.
    if (!l?.titulo || l.ativo === false) continue;
    const fecha = l.fecha_em ? new Date(l.fecha_em) : null;
    const data = l.data ? new Date(l.data) : null;
    if (fecha && fecha <= agora) continue;
    if (!fecha && data && data <= agora) continue;
    const quando = data && !Number.isNaN(data.getTime()) ? `${quandoBr(data)} (horário de Brasília)` : l.quando ? String(l.quando).slice(0, 80) : '';
    const link = /^https:\/\/(www\.)?bidprobrasil\.com\.br\//.test(l.link || '') ? ` Link: ${l.link}` : '';
    linhas.push(`- LANÇAMENTO "${String(l.titulo).slice(0, 140)}"${quando ? ` — ${quando}` : ''}.${l.oferta ? ` ${String(l.oferta).slice(0, 200)}.` : ''}${fecha ? ` Condição válida até ${quandoBr(fecha)}.` : ''}${link}`);
  }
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
    _ev = { em: Date.now(), texto: textoEventosParaIa({ eventos: eventos || [], lancamentos: Array.isArray(lancamentos) ? lancamentos : [] }) };
    return _ev.texto;
  } catch (e) {
    console.warn('[wa-acervo] eventos ilegíveis (IA segue sem falar de evento):', e?.message || e);
    return '';
  }
}
