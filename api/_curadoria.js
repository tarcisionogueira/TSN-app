/**
 * CURADORIA DAS OPORTUNIDADES — o "agente" que escolhe o que vai no e-mail semanal (24/09).
 *
 * Pedido do dono: a seleção tem de levar em conta o PERFIL do investidor e a CIDADE dele, com
 * assertividade e discernimento sobre a intenção. Até aqui o `enviar-alertas-cron` era regra
 * fixa (raio + teto + desconto ≥ 40%, ordenado SÓ por desconto): a Alessandra (uso próprio)
 * abria todo e-mail e nunca clicava — recebia terreno. Duas camadas:
 *
 *  1. PONTUAÇÃO (custo zero, sempre ligada): cada candidato recebe pontos por desconto, encaixe
 *     no perfil declarado, distância da cidade do cliente, faixa de preço ideal (não só o teto),
 *     o que ele de fato ABRIU no site, nota financeira/localização e atratividade do anúncio.
 *     Cada ponto vem com o MOTIVO por extenso — vira a linha "por que este imóvel" no e-mail.
 *  2. IA (Claude Haiku, ligada por `CURADORIA_IA=1`): recebe os ~24 melhores da camada 1 e
 *     escolhe até 12, escrevendo o motivo em linguagem de gente. Se a IA falhar, recusar ou
 *     devolver algo inválido, vale a ordem da camada 1 — e o motivo da falha fica no log e em
 *     `alertas_enviados.curadoria` (nunca "a IA não achou nada" no lugar de "a IA caiu").
 */
import { anthropicFetch, MODELO_LEVE, SEM_RACIOCINIO } from './_claude.js';

export const TIPOS_POR_PERFIL = {
  uso_proprio: ['apartamento', 'casa'],
  locacao: ['apartamento', 'casa', 'imovel'],
  revenda: ['apartamento', 'casa', 'comercial', 'imovel'],
  incorporacao: ['terreno'],
};
// TIPO DECLARADO (08/12, Dossiê do PPA7D): quem marcou os tipos de imóvel no perfil manda nos tipos;
// sem isso, vale o tipo inferido da intenção (TIPOS_POR_PERFIL). Os valores do Dossiê são os mesmos de
// `imoveis_leilao.tipo`; os dois antigos (galpao, area) são traduzidos para não sumir com quem já marcou.
const TIPO_ACERVO = { apartamento: 'apartamento', casa: 'casa', terreno: 'terreno', comercial: 'comercial', rural: 'rural', galpao: 'comercial', area: 'terreno' };
export function tiposDoInvestidor(p) {
  const declarados = [...new Set((Array.isArray(p?.tipos_imovel) ? p.tipos_imovel : []).map((t) => TIPO_ACERVO[t]).filter(Boolean))];
  return declarados.length ? declarados : (TIPOS_POR_PERFIL[p?.perfil_investidor] || []);
}
// CIDADES DE INTERESSE (Dossiê / perfil): [{cidade, uf}] limpas, sem repetição, até 3.
export function cidadesDeInteresse(p) {
  const vistas = new Set();
  return (Array.isArray(p?.cidades_interesse) ? p.cidades_interesse : [])
    .filter((c) => c && typeof c === 'object' && String(c.cidade || '').trim() && String(c.uf || '').trim())
    .map((c) => ({ cidade: String(c.cidade).trim(), uf: String(c.uf || '').trim().toUpperCase() }))
    .filter((c) => { const k = `${c.cidade.toLowerCase()}|${c.uf}`; if (vistas.has(k)) return false; vistas.add(k); return true; })
    .slice(0, 3);
}
// BAIRROS DE INTERESSE (15/12, conversa do WhatsApp): perfil_ia.bairros = [{bairro, cidade, uf}]. Somam pontos, nunca filtram.
const normTxt = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function noBairroDeInteresse(im, bairros) {
  const b = normTxt(im?.bairro);
  return !!b && (Array.isArray(bairros) ? bairros : []).some((x) => normTxt(x?.bairro).length >= 3 && b.includes(normTxt(x.bairro))
    && normTxt(x.cidade) === normTxt(im.cidade) && String(x.uf || '').toUpperCase() === String(im.estado || '').toUpperCase());
}
// TETO DE CAPITAL por faixa da triagem (folga ~30% cobre entrada+financiamento; 'acima_1mi' =
// 0 = sem teto). Mora aqui desde 02/10: o e-mail de oportunidades e a tela da equipe
// (api/oportunidades-cliente.js) leem o MESMO teto — duas cópias divergiriam calado.
// 05/12: ate_50k e 50_150k (faixa antiga ate_150k segue valendo para quem já respondeu). Mesma régua em qa_invariantes().
export const TETO_FAIXA = { ate_50k: 65000, '50_150k': 200000, ate_150k: 200000, '150_400k': 520000, '400k_1mi': 1300000, acima_1mi: 0 };
export const PERFIL_ROTULO = {
  uso_proprio: 'quer um imóvel para morar',
  locacao: 'compra para alugar',
  revenda: 'compra para revender com lucro',
  incorporacao: 'busca terreno para construir/incorporar',
};
export const FAIXA_ROTULO = { ate_50k: 'até R$ 50 mil', '50_150k': 'R$ 50–150 mil', ate_150k: 'até R$ 150 mil', '150_400k': 'R$ 150–400 mil', '400k_1mi': 'R$ 400 mil–1 mi', acima_1mi: 'acima de R$ 1 mi' };

// Triagem de 05/12: quando pretende dar o primeiro lance e o que mais preocupa. Mudam a ORDEM dos
// imóveis (pontuarCandidato), o motivo escrito pela IA e a frase de abertura do e-mail.
export const PRAZO_ROTULO = {
  '30d': 'pretende dar o primeiro lance nos próximos 30 dias', '3m': 'pretende dar o primeiro lance em até 3 meses',
  '6m': 'pretende dar o primeiro lance em até 6 meses', estudando: 'ainda está estudando, sem pressa para o primeiro lance',
  ja_opero: 'já dá lances com frequência (investidor experiente)',
};
export const PREOCUPACAO_ROTULO = {
  dividas_documentacao: 'dívidas e documentação do imóvel', ocupado: 'imóvel ocupado e desocupação',
  perder_dinheiro: 'perder dinheiro na operação', calcular_lucro: 'não saber calcular se vale a pena',
  tempo: 'falta de tempo para acompanhar',
};
const preocupa = (ctx, k) => Array.isArray(ctx?.preocupacoes) && ctx.preocupacoes.includes(k);
const diasAte = (data, agora) => { const t = Date.parse(data || ''); return Number.isFinite(t) ? (t - agora) / 86400000 : null; };

/**
 * Frase de abertura do e-mail conforme o momento e as preocupações declaradas (05/12). Vazia quando o
 * cliente não respondeu nada disso — o e-mail segue como antes. Só promete o que a ordenação de fato faz.
 */
export function fraseIntroPerfil(ctx) {
  const partes = [];
  if (ctx?.primeiro_lance_prazo === '30d') partes.push('leilões com data mais próxima, já que você pretende dar o primeiro lance em breve');
  if (preocupa(ctx, 'ocupado')) partes.push('imóveis desocupados');
  if (preocupa(ctx, 'dividas_documentacao')) partes.push('lotes com edital ou matrícula disponíveis para você conferir a documentação');
  if (preocupa(ctx, 'perder_dinheiro') || preocupa(ctx, 'calcular_lucro')) partes.push('as maiores margens de desconto');
  if (!partes.length) {
    if (ctx?.primeiro_lance_prazo === 'estudando') return 'Para quem ainda está estudando: abra a análise de cada imóvel e veja como o BidPro calcula o lucro antes de qualquer lance.';
    if (ctx?.primeiro_lance_prazo === 'ja_opero') return '';
    return '';
  }
  const lista = partes.length > 1 ? `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}` : partes[0];
  return `Seguindo o seu perfil, priorizamos ${lista}.`;
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const preco = (im) => num(im.valor_minimo_ref ?? im.valor_minimo) || 0;
const fmtMil = (v) => (v >= 1e6 ? `R$ ${(v / 1e6).toFixed(1).replace('.', ',')} mi` : `R$ ${Math.round(v / 1000)} mil`);

export function distanciaKm(a, b) {
  if (!a || !b || a.lat == null || b.lat == null) return null;
  const R = 6371, rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Resumo do que o cliente ABRIU no site (imóveis vistos nos últimos 60 dias). É o sinal mais
 * honesto de intenção que temos — mais que a triagem, que ele respondeu uma vez.
 * @param {Array<{tipo,cidade,valor_minimo_ref,valor_minimo}>} vistos
 */
export function resumoComportamento(vistos) {
  const v = (vistos || []).filter(Boolean);
  if (!v.length) return null;
  const tipos = {}, cidades = {};
  for (const im of v) {
    if (im.tipo) tipos[im.tipo] = (tipos[im.tipo] || 0) + 1;
    const c = String(im.cidade || '').toLowerCase().trim();
    if (c) cidades[c] = (cidades[c] || 0) + 1;
  }
  const precos = v.map(preco).filter(p => p > 0).sort((a, b) => a - b);
  return {
    n: v.length,
    tipos, cidades,
    precoMediano: precos.length ? precos[Math.floor(precos.length / 2)] : null,
  };
}

/**
 * Camada 1. Devolve { pontos, motivos[] } — motivos em ordem de força, para o e-mail.
 * ctx: { perfil_investidor, tipos (tiposDoInvestidor), faixa_capital, forma_pagamento, tetoPerfil, centro:{lat,lng},
 *        comportamento (resumoComportamento), origem ('filtro'|'regiao'|...) }
 */
export function pontuarCandidato(im, ctx) {
  let pts = 0;
  const motivos = [];
  const p = preco(im);
  const desc = num(im.desconto_percentual) || 0;

  // Desconto: continua importando, mas deixa de ser o ÚNICO critério.
  pts += Math.min(desc, 70) / 70 * 30;
  if (desc >= 40) motivos.push({ f: desc, t: `${Math.round(desc)}% abaixo da avaliação` });

  // Pedido explícito do cliente (filtro salvo) vem na frente.
  if (ctx.origem === 'filtro') { pts += 20; motivos.push({ f: 90, t: 'dentro do filtro que você salvou' }); }

  // Perfil declarado na triagem.
  const tiposOk = Array.isArray(ctx.tipos) && ctx.tipos.length ? ctx.tipos : TIPOS_POR_PERFIL[ctx.perfil_investidor];
  if (tiposOk) {
    if (tiposOk.includes(im.tipo)) pts += 12;
    else pts -= 15;
  }

  // Distância da cidade do cliente: nota contínua, não corte seco no raio.
  const d = distanciaKm(ctx.centro, im.latitude != null ? { lat: Number(im.latitude), lng: Number(im.longitude) } : null);
  if (d != null) {
    pts += Math.max(0, 1 - d / 120) * 18;
    if (d <= 15) motivos.push({ f: 80, t: d < 3 ? 'na sua cidade' : `a ${Math.round(d)} km de você` });
  }

  if (noBairroDeInteresse(im, ctx.bairros)) { pts += 16; motivos.push({ f: 88, t: `no ${String(im.bairro).trim()}, bairro do seu interesse` }); }

  // Faixa de preço IDEAL: abaixo do teto não basta — R$ 60 mil para quem tem R$ 400 mil não é o alvo.
  if (ctx.tetoPerfil && p > 0) {
    const r = p / ctx.tetoPerfil;
    if (r >= 0.3 && r <= 1) pts += 10;
    else if (r < 0.15) pts -= 8;
  }

  // Comportamento no site.
  const c = ctx.comportamento;
  if (c && c.n >= 2) {
    const tot = Object.values(c.tipos).reduce((a, b) => a + b, 0) || 1;
    const shareTipo = (c.tipos[im.tipo] || 0) / tot;
    pts += shareTipo * 14;
    if (shareTipo >= 0.5) motivos.push({ f: 70, t: `${im.tipo === 'apartamento' ? 'apartamento' : im.tipo}, o tipo que você mais tem olhado` });
    if (c.cidades[String(im.cidade || '').toLowerCase().trim()]) pts += 6;
    if (c.precoMediano && p > 0 && Math.abs(p - c.precoMediano) / c.precoMediano <= 0.4) {
      pts += 6;
      motivos.push({ f: 60, t: `na faixa de preço que você procura (${fmtMil(p)})` });
    }
  }

  // Qualidade do lote segundo o próprio acervo.
  const fin = num(im.score_financeiro);
  if (fin != null) pts += (fin / 100) * 8;
  const loc = num(im.score_localizacao);
  if (loc != null) {
    pts += (loc / 10) * 8;
    if (loc >= 7.5) motivos.push({ f: 50, t: 'boa localização (comércio e serviços por perto)' });
  }
  const ocup = String(im.ocupacao || '').toLowerCase();
  if (ocup === 'desocupado') { pts += ctx.perfil_investidor === 'uso_proprio' || ctx.perfil_investidor === 'locacao' ? 10 : 5; motivos.push({ f: 85, t: 'desocupado' }); }
  else if (ocup === 'ocupado' && ctx.perfil_investidor === 'uso_proprio') pts -= 8;
  // Preocupações e momento declarados na triagem (05/12).
  if (preocupa(ctx, 'ocupado')) {
    if (ocup === 'desocupado') pts += 6;
    else if (ocup === 'ocupado') pts -= 6;
  }
  if (preocupa(ctx, 'dividas_documentacao') && (im.tem_edital_doc || im.tem_matricula_doc)) {
    pts += 5; motivos.push({ f: 72, t: im.tem_matricula_doc ? 'matrícula disponível para conferir' : 'edital disponível para conferir' });
  }
  if (preocupa(ctx, 'perder_dinheiro') || preocupa(ctx, 'calcular_lucro')) {
    pts += Math.min(desc, 70) / 70 * 8;
    if (fin != null) pts += (fin / 100) * 4;
  }
  if (ctx.primeiro_lance_prazo === '30d') {
    const dias = diasAte(im.data_leilao, ctx.agora ?? Date.now());
    if (dias != null && dias >= 0 && dias <= 30) { pts += 8; motivos.push({ f: 78, t: dias < 1 ? 'leilão é hoje' : `leilão em ${Math.ceil(dias)} dias` }); }
  }
  if (ctx.forma_pagamento === 'financiado') {
    if (im.forma_pagamento === 'financiado') { pts += 8; motivos.push({ f: 75, t: 'aceita financiamento' }); }
    else if (im.forma_pagamento === 'a_vista') pts -= 4;
  }

  // Vaga de garagem/box chega com tipo 'terreno', 'imovel' ou 'comercial' conforme a fonte
  // (dry-run 24/09: 7 das 40 melhores por desconto para a Alessandra eram vagas). Não é a
  // "oportunidade" que ninguém de perfil algum espera receber num e-mail de imóveis.
  if (/vaga\s+de\s+garagem|\bbox\b(\s+de\s+garagem)?|\bgaragem\b/i.test(String(im.titulo || ''))) pts -= 25;

  // Atratividade do anúncio: lote sem foto/data espanta o clique.
  pts += im.link_foto ? 4 : -10;
  if (!im.data_leilao && !im.data_fim) pts -= 3;

  motivos.sort((a, b) => b.f - a.f);
  return { pontos: Math.round(pts * 10) / 10, motivos: motivos.map(m => m.t) };
}

/**
 * Frase da IA que se contradiz ou fala contra o lote não sai: devolve '' e o e-mail usa o motivo calculado (`motivoCurto`).
 * 29/12: um cliente recebeu "dentro do seu teto de R$ 150 mil? Não: está em R$ 185 mil. Ainda assim, vale ver."
 */
export function motivoLimpo(m) {
  const t = String(m || '').trim().slice(0, 140);
  return /\?|\bainda assim\b|(passa|acima|fora|além|estoura)\w* (um pouco )?d[oa] (seu|sua) (teto|orçamento|capital|faixa|limite)/i.test(t) ? '' : t;
}

/** Linha curta para o card do e-mail (até 3 motivos, os mais fortes). */
export function motivoCurto(motivos) {
  const m = (motivos || []).slice(0, 3);
  if (!m.length) return '';
  const s = m.join(' · ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const CURADORIA_MODELO = MODELO_LEVE;

/**
 * Camada 2 — IA escolhe até `limite` entre os candidatos já pontuados e escreve o motivo.
 * Devolve { ok:true, escolhidos:[{id, motivo}] } ou { ok:false, erro } — NUNCA uma lista vazia
 * no lugar de falha (quem chama cai na ordem da camada 1).
 */
export async function curarComIA(candidatos, ctx, { limite = 12 } = {}) {
  // Mesma chave do resto do backend (docs/ENVS_VERCEL.md: CLAUDE_KEY); ANTHROPIC_API_KEY é o nome alternativo aceito.
  const chave = process.env.CLAUDE_KEY || process.env.ANTHROPIC_API_KEY;
  if (!chave) return { ok: false, erro: 'CLAUDE_KEY ausente' };
  const lista = candidatos.map((c, i) => ({
    n: i + 1,
    id: c.im.id,
    tipo: c.im.tipo, cidade: c.im.cidade, uf: c.im.estado,
    preco: preco(c.im), desconto: Math.round(num(c.im.desconto_percentual) || 0),
    km: c.km != null ? Math.round(c.km) : null,
    ocupacao: c.im.ocupacao || null, pagamento: c.im.forma_pagamento || null,
    leilao: c.im.data_leilao || null, tem_documento: !!(c.im.tem_edital_doc || c.im.tem_matricula_doc),
    titulo: String(c.im.titulo || '').slice(0, 90),
    pontos: c.pontos, sinais: c.motivos.slice(0, 3),
    do_filtro_salvo: c.origem === 'filtro',
  }));
  const comp = ctx.comportamento;
  const cliente = {
    intencao: PERFIL_ROTULO[ctx.perfil_investidor] || 'não declarada',
    tipos_que_procura: Array.isArray(ctx.tipos) && ctx.tipos.length ? ctx.tipos : null,
    capital: FAIXA_ROTULO[ctx.faixa_capital] || 'não declarado',
    lance_maximo_aceito: ctx.tetoPerfil || null,
    pagamento: ctx.forma_pagamento || 'não declarado',
    momento: PRAZO_ROTULO[ctx.primeiro_lance_prazo] || 'não declarado',
    preocupacoes: Array.isArray(ctx.preocupacoes) ? ctx.preocupacoes.map(k => PREOCUPACAO_ROTULO[k]).filter(Boolean) : [],
    cidade: ctx.cidade || null,
    viu_no_site: comp ? { imoveis: comp.n, tipos: comp.tipos, preco_mediano: comp.precoMediano } : null,
  };
  const system = 'Você é o curador de oportunidades de uma plataforma brasileira de imóveis em leilão. '
    + 'Escolha, entre os candidatos, os que mais combinam com a intenção real do cliente — morar, alugar, revender ou construir —, '
    + 'com a cidade dele e com o que ele tem olhado no site. Prefira variedade útil a repetir quase o mesmo imóvel. '
    + 'Pode escolher menos que o limite se os demais não servirem para este cliente. '
    + 'Se o cliente declarou preocupações, use o motivo para responder a elas com um fato do candidato (ex.: "desocupado" para quem teme imóvel ocupado; '
    + '"edital/matrícula disponível" para quem teme dívidas e documentação; desconto e preço para quem teme perder dinheiro). '
    + 'Se o momento é primeiro lance em 30 dias, prefira leilões com data próxima; se ainda está estudando, prefira os de menor risco (desocupado, documento disponível). '
    + 'Para cada escolhido, escreva um motivo curto (até 110 caracteres), em português, falando com o cliente ("você"), '
    + 'usando só fatos presentes nos dados — nunca invente metragem, bairro, quartos ou estado de conservação. '
    + 'Todos os candidatos já respeitam o lance máximo: não comente se o preço cabe ou passa do capital. Escreva só o que favorece o lote, sem pergunta e sem se corrigir. '
    + 'Responda APENAS com JSON no formato {"escolhidos":[{"n":<número do candidato>,"motivo":"..."}]}, em ordem de prioridade.';
  const user = `Cliente: ${JSON.stringify(cliente)}\nLimite: ${limite}\nCandidatos: ${JSON.stringify(lista)}`;

  let res;
  try {
    res = await anthropicFetch({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': chave, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: CURADORIA_MODELO, ...SEM_RACIOCINIO, max_tokens: 2200, system, messages: [{ role: 'user', content: user }] }),
    }, { retries: 1, timeoutMs: 30000, noFallback: true });
  } catch (e) {
    return { ok: false, erro: `rede: ${String(e?.message || e).slice(0, 120)}` };
  }
  if (!res.ok) return { ok: false, erro: `HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 160)}` };
  const data = await res.json().catch(() => null);
  if (!data) return { ok: false, erro: 'corpo não-JSON' };
  if (data.stop_reason === 'refusal') return { ok: false, erro: 'recusa do modelo' };
  if (data.stop_reason === 'max_tokens') return { ok: false, erro: 'resposta cortada (max_tokens)' };
  const texto = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  const bruto = texto.slice(texto.indexOf('{'), texto.lastIndexOf('}') + 1);
  let parsed;
  try { parsed = JSON.parse(bruto); } catch { return { ok: false, erro: `JSON inválido: ${texto.slice(0, 120)}` }; }
  const vistos = new Set();
  const escolhidos = (Array.isArray(parsed?.escolhidos) ? parsed.escolhidos : [])
    .map(e => ({ c: lista[Number(e?.n) - 1], motivo: motivoLimpo(e?.motivo) }))
    .filter(e => e.c && !vistos.has(e.c.id) && vistos.add(e.c.id))
    .slice(0, limite)
    .map(e => ({ id: e.c.id, motivo: e.motivo }));
  if (!escolhidos.length) return { ok: false, erro: 'IA devolveu 0 escolhidos válidos' };
  return { ok: true, escolhidos, uso: data.usage || null };
}
