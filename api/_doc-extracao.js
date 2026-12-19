/**
 * CACHE DE EXTRAÇÃO POR DOCUMENTO + PRIOR DE PAGAMENTO POR LEILOEIRO.
 * "Leia 1 vez, use em todo lugar" (pedido do dono, 05/08): a leitura de edital/
 * matrícula — determinística (grátis) ou por IA (paga) — grava o resultado em
 * `doc_extracoes` chaveado pelo CONTEÚDO; mercadológico, documental e laudo
 * consultam o cache antes de qualquer download ou chamada paga. Regenerar um
 * relatório, ou gerar o 2º/3º do mesmo lote, custa zero.
 *
 * Cascata de custo (mesmo padrão do geocode): regex/pdf-parse primeiro (custo
 * zero), IA só quando o campo crítico não saiu no grátis, visão só onde o
 * documental já a usa. Cada camada grava por cima apenas com confiança >= a
 * existente no campo — o barato nunca apaga o preciso.
 *
 * O "agente que aprende" (leiloeiro_pagamento_prior): cada extração de forma de
 * pagamento VOTA no padrão do leiloeiro × modalidade; lote cujo edital não abre
 * (escaneado/judicial) herda o CONSENSO (moda com ≥2 amostras), sempre rotulado
 * `origem: 'padrao_leiloeiro'` — estimado com base declarada, nunca inventado.
 */
import { createHash } from 'node:crypto';
import { parcelaMinimaDoTexto } from '../src/lib/condicoes-pagamento.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

const sb = (path, init = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...init,
  headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  signal: init.signal || AbortSignal.timeout(10000),
});

export const chaveConteudo = (texto) => 'h:' + createHash('md5').update(String(texto || '')).digest('hex');
// URL canônica: sem querystring (signed URLs trocam o token a cada assinatura — o
// documento é o mesmo) e limitada — chave estável entre gerações de relatório.
export const chaveUrl = (url) => 'u:' + String(url || '').split(/[?#]/)[0].slice(0, 500);

/** Lê o cache. Chave 'h:' (conteúdo) vale para sempre; 'u:' expira em maxDias. */
export async function cacheLer(chave, { maxDias = 30 } = {}) {
  if (!SUPABASE_URL || !SERVICE_KEY || !chave) return null;
  try {
    const r = await sb(`doc_extracoes?chave=eq.${encodeURIComponent(chave)}&select=campos,extrator,atualizado_em,url&limit=1`);
    if (!r.ok) return null;
    const [row] = await r.json();
    if (!row) return null;
    if (chave.startsWith('u:') && Date.now() - new Date(row.atualizado_em).getTime() > maxDias * 864e5) return null;
    return row;
  } catch { return null; }
}

/**
 * Grava campos no cache com MERGE por confiança: um campo existente só é
 * sobrescrito se a confiança nova for >= à registrada para ele. Best-effort.
 */
export async function cacheGravar(chave, { url = null, imovelId = null, tipoDoc = null, campos = {}, via = 'regex', confianca = 60 } = {}) {
  if (!SUPABASE_URL || !SERVICE_KEY || !chave) return;
  const uteis = {};
  for (const [k, v] of Object.entries(campos || {})) {
    if (v === null || v === undefined || v === '' || (typeof v === 'number' && !Number.isFinite(v))) continue;
    uteis[k] = v;
  }
  if (!Object.keys(uteis).length) return;
  try {
    const atual = await cacheLer(chave, { maxDias: 36500 });
    const camposFinal = { ...(atual?.campos || {}) };
    const extratorFinal = { ...(atual?.extrator || {}) };
    for (const [k, v] of Object.entries(uteis)) {
      const confAtual = Number(extratorFinal?.[k]?.confianca) || 0;
      if (confianca >= confAtual) { camposFinal[k] = v; extratorFinal[k] = { via, confianca }; }
    }
    await sb('doc_extracoes?on_conflict=chave', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ chave, url, imovel_id: imovelId ? String(imovelId) : null, tipo_doc: tipoDoc, campos: camposFinal, extrator: extratorFinal, atualizado_em: new Date().toISOString() }),
    });
  } catch { /* cache é acelerador, nunca bloqueia */ }
}

const numBr = (s) => {
  const v = parseFloat(String(s || '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(v) ? v : 0;
};

/**
 * METRAGEM + Nº DA MATRÍCULA por regex (custo zero) — o dado que os casos
 * documentados de divergência pedem. Âncoras estritas: só aceita área COM a
 * qualificação (privativa/construída/total/terreno) para nunca confundir
 * fração ideal/área comum com a área que baliza o R$/m².
 */
export function extrairMatriculaTexto(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  if (t.length < 120) return null;
  const area = (re) => {
    let best = 0;
    for (const m of t.matchAll(re)) {
      const v = numBr(m[1]);
      if (v >= 5 && v <= 1000000 && v > best) best = v;
    }
    return best || null;
  };
  // NÚMERO + unidade, reusado nos padrões abaixo.
  // 15/12: 5 ou mais casas decimais ("86,74000m2", matrícula gaúcha) não fechavam com o teto de 4 e a leitura recomeçava
  // depois da vírgula: 74.000 m² na matrícula, que é a área que prevalece no relatório. Mesmo conserto de extrairAreaM2.
  const N = '(?<![\\d.])(?<!\\d,)(\\d{1,3}(?:\\.\\d{3})*,\\d{1,15}|\\d{1,7}(?:,\\d{1,15})?)';
  const UN = '(?:m²|m2|mts?2|metros?\\s+quadrados?)';
  // Qualificadores que designam a área EDIFICADA/PRIVATIVA — a que baliza o R$/m².
  // `comum` e `fração ideal` continuam de fora de propósito.
  const Q = '(?:privativ|[úu]til|constru[íi]d|edificad)';
  // 15/08: a redação da matrícula varia muito mais do que o padrão único cobria, e o
  // custo disso não era um número faltando — era o relatório seguir com a área do
  // ANÚNCIO (que costuma ser a do terreno) achando que não havia nada a ler. Medido no
  // acervo: 28.355 lotes ativos com matrícula disponível e 5 com a área lida.
  // Três formas que escapavam, todas comuns em matrícula de casa:
  //   • "área construída: 236,00 m²"  → o `\s+` era obrigatório ANTES do separador, e
  //     não há espaço entre a palavra e os dois-pontos;
  //   • "área EDIFICADA de 236,00 m²" → o qualificador não estava na lista;
  //   • "casa com 236,00 m² de área construída" → número ANTES do qualificador.
  // Também entram "área construída TOTAL de …" e "área TOTAL construída de …", que o
  // padrão antigo perdia porque exigia o número logo depois do qualificador.
  const privDireto = new RegExp(`[áa]rea\\s+(?:real\\s+)?(?:total\\s+)?${Q}[a-zíúà-ú]*\\s*(?:total\\s*)?(?:de\\s+|com\\s+|:\\s*|=\\s*)?${N}\\s*${UN}`, 'gi');
  const privInvertido = new RegExp(`${N}\\s*${UN}\\s+(?:de\\s+|em\\s+)?[áa]rea\\s+(?:real\\s+)?(?:total\\s+)?${Q}`, 'gi');
  // ÁREA DECOMPOSTA (30/11, casa no Tamboré 2): "776,43 m² de área construída (sendo 710,43 m² para a residência e
  // 66,00 m² para a piscina)". A conta do R$/m² é sobre a EDIFICAÇÃO; somar a piscina inflava o valor em ~9%.
  const decomposta = t.match(new RegExp(`sendo\\s+${N}\\s*${UN}\\s+(?:para\\s+)?(?:a\\s+)?(?:resid[êe]ncia|casa|edifica[çc][ãa]o|constru[çc][ãa]o)`, 'i'));
  const areaEdificacao = decomposta ? numBr(decomposta[1]) : 0;
  const out = {
    areaPrivativaM2: (areaEdificacao >= 5 ? areaEdificacao : null) || area(privDireto) || area(privInvertido),
    areaTotalM2: area(new RegExp(`[áa]rea\\s+total\\s*(?:de\\s+|com\\s+|:\\s*)?${N}\\s*${UN}`, 'gi')),
    areaTerrenoM2: area(new RegExp(`(?:[áa]rea\\s+d[oe]\\s+terreno|terreno\\s+(?:medindo|com\\s+[áa]rea))\\s*(?:de\\s+|:\\s*)?${N}\\s*${UN}`, 'gi')),
    numeroMatricula: (t.match(/matr[íi]cula\s*(?:n[.ºo°]{0,2}\s*)?[:.]?\s*(\d{1,3}(?:\.\d{3})+|\d{2,7})\b/i)?.[1] || '').replace(/\./g, '') || null,
  };
  return (out.areaPrivativaM2 || out.areaTotalM2 || out.areaTerrenoM2 || out.numeroMatricula) ? out : null;
}

/**
 * FORMA DE PAGAMENTO ESTRUTURADA (custo zero) — alimenta a projeção de fluxo de
 * caixa por modalidade. null em campo que o texto não afirma; nunca inventa.
 */
export function extrairPagamentoTexto(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  if (t.length < 40) return null;
  const pct = (re) => { const m = t.match(re); const v = m ? numBr(m[1]) : 0; return v > 0 && v <= 100 ? v : null; };
  // NEGAÇÃO É INFORMAÇÃO, NÃO SILÊNCIO (15/11, edital MEGA X131536 — Brooklin). "Não é permitida a utilização do FGTS"
  // virava `fgts: true` (bastava a palavra), e o relatório, vendo FGTS num lote à vista, REESCREVEU o lote para
  // 'financiado' e projetou 5% de sinal + 360 parcelas num leilão que exige o preço TODO em 24 h. Cada menção agora é
  // lida com o trecho anterior da MESMA frase: negada → false (proibido), afirmada → true, ausente → null (não sei).
  const NEG = /(?:\bn[ãa]o\b|\bnem\b|vedad[oa]s?|proibid[oa]s?|\bsem\b|inadmitid|n[ãa]o\s+se\s+admite)[^.;]{0,45}$/i;
  // Negação DEPOIS da palavra (30/11, edital Banco Inter/Franco): "A utilização de FGTS, carta de crédito ou consórcio
  // para IMÓVEL com status de ocupado não é permitida." — a frase só nega no fim, e virava `fgts: true`.
  const NEG_DEPOIS = /^[^.;]{0,110}?\bn[ãa]o\s+(?:[ée]\s+|s[ãa]o\s+|ser[áa]\s+)?(?:permitid|aceit|admitid)/i;
  const mencao = (re) => {
    let algum = false;
    for (const m of t.matchAll(re)) {
      const antes = t.slice(Math.max(0, m.index - 60), m.index);
      const depois = t.slice(m.index + m[0].length, m.index + m[0].length + 160);
      if (!NEG.test(antes) && !NEG_DEPOIS.test(depois)) return true;
      algum = true;
    }
    return algum ? false : null;
  };
  const out = {
    // À VISTA: além de "pagamento … à vista", a redação de edital fiduciário/bancário — "valor TOTAL da arrematação",
    // "TOTALIDADE do preço", "pagamento integral" (o X131536 diz as duas e escapava: "pagará … a importância
    // equivalente ao valor total da arrematação … à vista, através de transferência").
    aVista: (/(?:pagamento|arremata[çc][ãa]o|lance|import[âa]ncia|pre[çc]o|valor)[^.;]{0,160}[àa]\s*vista|[àa]\s*vista[^.;]{0,40}(?:pagamento|arremata)/i.test(t)
      || /totalidade\s+do\s+pre[çc]o|valor\s+total\s+da\s+arremata[çc][ãa]o|pagamento\s+integral|integralmente\s+(?:à|a)\s+vista/i.test(t)) || null,
    // Duas redações. A primeira é a do EDITAL ("em até 60 parcelas"). A segunda é a do
    // TÍTULO DO LOTE, e faltava: o leiloeiro anuncia "Entrada 30% + 240x" na própria
    // chamada da oferta. Medido em 15/08: 132 lotes ativos têm entrada/parcelamento no
    // título e estão gravados como `a_vista` no acervo — e é o `a_vista` que desabilita o
    // cenário financiado na tela, então o investidor via "sem parcela, à vista" num lote
    // anunciado em 240 vezes. O `+` ou o `em` antes do número é o que separa "240x" de
    // qualquer outro número seguido de x (área, medida, quantidade).
    parcelas: (() => {
      const m = t.match(/(?:em\s+at[ée]|parcelad[oa]\s+em|at[ée])\s+(\d{1,3})\s*(?:parcelas|vezes|x)\b/i)
             || t.match(/(?:\+|em)\s*(\d{1,3})\s*x\b/i)
             || t.match(/(?:\+|e|mais|em)\s+(\d{1,2})\s+parcelas\b/i)
             // "o restante parcelado em até 30 (trinta) meses" (art. 895, editais LJUD) — o número por extenso entre parênteses.
             || t.match(/parcelad[oa]\s+em\s+at[ée]\s+(\d{1,3})\s*(?:\([^)]{0,20}\)\s*)?(?:parcelas|meses|vezes|x)\b/i)
             // Faixa (15/11, SUPERBID/Banco Inter): "Saldo de 24 a 240 parcelas mensais" — vale o teto da faixa.
             || t.match(/\bde\s+\d{1,3}\s+a\s+(\d{1,3})\s+parcelas\b/i)
             // Mesma faixa em TABELA, sem o "de" (30/11, edital Banco Inter/Franco): "30% 24 a 240 PARCELAS MENSAIS".
             || t.match(/\b\d{1,3}\s+a\s+(\d{2,3})\s+parcelas\b/i)
             // 24/11 (TRT4, Provimento GP.GCR 05/2025 — apto 601 André Puente): "saldo em, no máximo, 30 (trinta) parcelas
             // mensais". Nenhuma redação acima casava; o relatório saiu "à vista, sem parcela" com o edital oferecendo 30x.
             || t.match(/(?:saldo|restante|remanescente)[^.;]{0,40}?(?:no\s+m[áa]ximo|at[ée])[,\s]+(\d{1,3})\s*(?:\([^)]{0,20}\)\s*)?(?:parcelas|presta[çc][õo]es|meses)\b/i)
             || t.match(/\b(\d{1,3})\s*\([a-zà-ú\s-]{3,30}\)\s*(?:parcelas|presta[çc][õo]es)\s+mensais\b/i);
      let n = m ? Number(m[1]) : 0;
      // Número POR EXTENSO (15/10, lote judicial TJSP em Santana de Parnaíba): "sinal de 50% + duas parcelas
      // de 25%" — o relatório saía à vista com o parcelamento escrito no documental.
      if (!n) {
        const ext = { duas: 2, dois: 2, tres: 3, 'três': 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, doze: 12 };
        const me = t.match(/\b(duas|dois|tr[êe]s|quatro|cinco|seis|sete|oito|nove|dez|doze)\s+parcelas\b/i);
        n = me ? ext[me[1].toLowerCase()] || 0 : 0;
      }
      return n >= 2 && n <= 420 ? n : null;
    })(),
    // Duas ordens: "sinal de 50%" e "50% de sinal" (16/10, documental do lote TJSP em Santana de Parnaíba).
    // "a partir de" (15/11, SUPERBID/Banco Inter): "Sinal a partir de 30% e Saldo Financiado em até 240x".
    // "entrada de, no mínimo, 25%" (24/11, TRT4): vírgulas e "no mínimo" entre a palavra e o número.
    sinalPct: pct(/(?:sinal|entrada)\s+(?:de\s+|m[íi]nim[oa]\s+de\s+|a\s+partir\s+de\s+)?(\d{1,2}(?:,\d{1,2})?)\s*%/i)
      ?? pct(/(?:sinal|entrada)\s+de,?\s+no\s+m[íi]nimo,?\s+(\d{1,2}(?:,\d{1,2})?)\s*%/i)
      ?? pct(/(\d{1,2}(?:,\d{1,2})?)\s*%\s+(?:de|a\s+t[íi]tulo\s+de)\s+(?:sinal|entrada)\b/i)
      // Cabeçalho de TABELA (30/11, edital Banco Inter/Franco): "SINAL MÍNIMO Nº DE PARCELAS MENSAIS TAXA … 30% 24 a 240".
      ?? pct(/(?:sinal|entrada)\s+m[íi]nim[oa][^%]{0,120}?(\d{1,2}(?:,\d{1,2})?)\s*%/i)
      // "deverá pagar 25% do valor do lance à vista e o restante parcelado" (art. 895) — a entrada do parcelamento.
      // 24/11 (JE Leilões, Maringá): "25% (vinte e cinco por cento) do valor do lance à vista" — o número por extenso
      // entre parênteses deixava a entrada nula num edital que a declara.
      ?? pct(/(\d{1,2}(?:,\d{1,2})?)\s*%\s*(?:\([^)]{0,40}\)\s*)?do\s+(?:valor\s+do\s+)?lance\s+[àa]\s+vista\s+e\s+o\s+restante/i),
    caucaoPct: pct(/cau[çc][ãa]o\s+(?:de\s+)?(\d{1,2}(?:,\d{1,2})?)\s*%/i),
    // "mínimo de R$ 5.000,00 por parcela" (03/11, Peruíbe): limita o número de parcelas da projeção.
    parcelaMinima: parcelaMinimaDoTexto(t),
    // Comissão: o vão entre a palavra e o percentual muda muito de edital para edital —
    // "comissão de 5%", "comissão do(a) leiloeiro(a) a título de 5%", "Arbitro a comissão
    // da Leiloeira em 6%" (os dois últimos são a forma padrão dos editais JUDICIAIS e não
    // casavam com o padrão fechado anterior). Teto de 20%: comissão real é 5–10%; sem o
    // teto, um "100% da avaliação" na mesma frase entraria como comissão.
    comissaoPct: (() => {
      const m = t.match(/comiss[ãa]o[^.;%]{0,70}?(\d{1,2}(?:,\d{1,2})?)\s*%/i);
      const v = m ? numBr(m[1]) : 0;
      return v >= 0.5 && v <= 20 ? v : null;
    })(),
    prazoDias: (() => { const m = t.match(/prazo\s+(?:de|para)\s+(?:pagamento|dep[óo]sito|quita[çc][ãa]o)[^.;]{0,30}?(\d{1,3})\s*(?:dias?|horas?)/i); if (!m) return null; const n = Number(m[1]); const horas = /horas?/i.test(m[0]); return n > 0 ? (horas ? Math.max(1, Math.round(n / 24)) : n) : null; })(),
    // 15/11: "poderão ser pagos à vista ou financiado diretamente com o vendedor", "com financiamento junto a qualquer
    // agente financeiro" (Banco Inter/SUPERBID) não eram reconhecidos.
    // Cada menção positiva passa pela guarda de negação próxima (40 caracteres antes): "não será aceito pagamento
    // parcelado ou financiado" não é financiável.
    financiavel: [...t.matchAll(/financiamento\s+(?:habitacional|banc[áa]rio|imobili[áa]rio)|aceita\s+financiamento|pode\s+ser\s+financiad|financiad[oa]\s+diretamente\s+com|com\s+financiamento\s+junto|ou\s+financiad[oa]\b|financiad[oa]\s+pel[oa]\s+(?:vendedor|comitente|credor|banco)|op[çc][ãa]o\s+de\s+financiamento/gi)]
      .some((m) => !/n[ãa]o|vedad|proibid|sem\s+direito/i.test(t.slice(Math.max(0, m.index - 40), m.index))) ? true
      : (/n[ãa]o\s+(?:temos|h[áa]|ha|aceita|aceitamos|ser[áa]\s+aceito|[ée]\s+permitido|[ée]\s+aceito)\s+(?:o\s+)?financiamento|sem\s+financiamento|vedad[oa]\s+o\s+financiamento/i.test(t) ? false : null),
    fgts: mencao(/\bfgts\b/gi),
    // PARCELAMENTO GENÉRICO (17/09) — sinal PRÓPRIO, separado de `parcelas` (que exige o
    // número explícito de vezes). O edital do lote ZUK dizia "é permitido o parcelamento
    // do valor..." sem citar quantas parcelas, e nem `parcelas` nem `financiavel` (que só
    // reconhece financiamento bancário) casavam — o campo estruturado saía inteiro `null`
    // com a palavra "parcelamento" presente no texto. Guarda contra negação próxima
    // ("não é permitido o parcelamento", "vedado o parcelamento") para não inverter o sinal.
    // Negação devolve FALSE (15/11): era `null` — "não é permitido o parcelamento" ficava igual a "o edital não diz",
    // e o veto (condicoesDoEdital → somenteAVista) nunca disparava.
    parcelamentoPermitido: (() => {
      let negado = false;
      // 15/11 (medição em seco nos relatórios reais): só "parcelament*" contava. "PAGAMENTO DE FORMA PARCELADA: o pagamento
      // poderá ser parcelado (art. 895)", "propostas de arrematação parcelada", "admitidas propostas em prestações" ficavam
      // de fora — e a regra "à vista sem prova = vedado" (abaixo) transformava o silêncio em VETO, travando o cenário
      // parcelado de lote judicial que o oferece.
      // "As propostas poderão ser feitas à vista ou a prazo" (24/11, TRT4) também é oferta de parcelamento.
      for (const m of t.matchAll(/parcelament\w*|parcelad[oa]s?\b|em\s+presta[çc][õo]es|art(?:igo|\.)?\s*895\b|(?:propostas?|pagamento|arremata[çc][ãa]o|lances?)[^.;]{0,40}?\ba\s+prazo\b/gi)) {
        const antes = t.slice(Math.max(0, m.index - 40), m.index);
        if (/n[ãa]o|vedad|proibid|sem\s+direito|indeferid/i.test(antes)) { negado = true; continue; }
        return true;
      }
      return negado ? false : null;
    })(),
    // JUROS DO FINANCIAMENTO DO VENDEDOR (30/11, edital Banco Inter/Franco): "10,47% a.a. + IPCA". Sem isto o sistema
    // marcava a condição como incompleta e projetava com a taxa padrão. Só aceita % ANUAL ancorado em "a.a."/"ao ano" e
    // em contexto de juros/financiamento/taxa — nunca comissão ou sinal. O indexador vai à parte (não é somado aqui).
    ...(() => {
      const m = t.match(/(?:juros|taxa|financiament\w*|corre[çc][ãa]o)[^.;]{0,120}?(\d{1,2}(?:,\d{1,2})?)\s*%\s*(?:a\.?\s*a\.?|ao\s+ano)(?:\s*\+\s*(IPCA|INCC|IGP-?M|TR|SELIC|CDI))?/i)
        || t.match(/(\d{1,2}(?:,\d{1,2})?)\s*%\s*(?:a\.?\s*a\.?|ao\s+ano)(?:\s*\+\s*(IPCA|INCC|IGP-?M|TR|SELIC|CDI))?[^.;]{0,60}?(?:juros|financiament|an[áa]lise\s+de\s+cr[ée]dito)/i);
      const v = m ? numBr(m[1]) : 0;
      return v > 0 && v <= 30 ? { jurosAa: v, indexador: m[2] ? m[2].toUpperCase().replace('IGPM', 'IGP-M') : null } : {};
    })(),
  };
  // À vista SEM nenhuma prova de parcelamento/financiamento = parcelamento vedado. É o que leva a projeção a NÃO
  // inventar sinal e parcelas. Qualquer indício positivo (parcelas, sinal, financiável, "é permitido o parcelamento")
  // mantém o caminho do parcelado — o edital que oferece as duas formas continua oferecendo as duas.
  if (out.aVista === true && out.parcelamentoPermitido == null && out.parcelas == null && out.sinalPct == null && out.financiavel !== true) {
    out.parcelamentoPermitido = false;
  }
  return Object.values(out).some((v) => v !== null) ? out : null;
}

/**
 * CASCATA DE FORÇA DA CONDIÇÃO DE PAGAMENTO (17/09→18/09) — extraída de
 * `api/gerar-analise.js` para ter UMA fonte só: o que a leitura do documento apurou >
 * o edital > a ficha oficial da Caixa > o que o leiloeiro anunciou no título. Antes
 * vivia duplicada (a auditoria final recalculava do zero), e a duplicação é exatamente
 * o tipo de coisa que diverge sem ninguém notar.
 */
export function resolverPagamentoDoc({ docFatos, fichaCef, titulo, regrasPagamentoEdital } = {}) {
  const fc = fichaCef || {};
  const fcFin = String(fc.financiamento ?? '') === 'true' || fc.financiamento === true;
  const fcFgts = String(fc.fgts ?? '') === 'true' || fc.fgts === true;
  const pagCef = (fcFin || fcFgts) ? { financiavel: fcFin || null, fgts: fcFgts || null, origem: 'ficha_cef' } : null;
  // CASCATA POR CAMPO, não por objeto (04/11): o primeiro objeto não-nulo vencia INTEIRO. Edital que só
  // dizia {aVista, fgts, comissão} apagava o "Entrada de 30% + 240x" do título — e a fonte mais forte
  // nem tinha falado de parcelas. Agora cada campo vem da fonte mais forte que o AFIRMA.
  const camadas = [docFatos, regrasPagamentoEdital, pagCef,
    titulo ? { ...(extrairPagamentoTexto(String(titulo)) || {}), origem: 'titulo' } : null].filter((c) => c && typeof c === 'object');
  if (!camadas.length) return null;
  const out = {};
  camadas.forEach((c, i) => { for (const [k, v] of Object.entries(c)) if (v !== null && v !== undefined && out[k] === undefined && (k !== 'origem' || i === 0)) out[k] = v; });
  return Object.keys(out).length ? out : null;
}

/**
 * CUSTOS DECLARADOS NO DOCUMENTO (custo zero) — o que faltava para a PROJEÇÃO usar
 * número do EDITAL em vez de premissa (pedido do dono, 06/08: "caso a comissão mude,
 * caso haja taxa administrativa, caso haja informe de IPTU/condomínio, tudo isso dá
 * pra incluir no relatório e auxiliar nas projeções"). A comissão do leiloeiro já sai
 * em extrairPagamentoTexto (comissaoPct); aqui vêm taxa administrativa (% e valor
 * fixo), IPTU e condomínio — separando CUSTO RECORRENTE (carrego mensal/anual) de
 * DÉBITO EM ABERTO (entra como débito assumido, não como carrego).
 *
 * Conservador por desenho: a janela entre a âncora e o valor não atravessa ponto nem
 * ponto-e-vírgula, para nunca colar num "R$" de outra frase. Campo que o texto não
 * afirma volta null — a projeção segue com a premissa da tela, nunca com invenção.
 */
/**
 * 28/11: CUSTOS SÓ DO QUE VALE PARA O EDITAL INTEIRO. Em edital de VÁRIOS lotes sem o bloco deste lote isolado, IPTU e
 * condomínio (débito ou carrego) são de algum lote — não necessariamente deste. Achado: 11 lotes com débito maior que o
 * próprio imóvel (GOLD: anúncio diz IPTU R$ 314,22, gravado R$ 27.095 + "condomínio" R$ 539.672 que o anúncio nem cita;
 * lote de CEMITÉRIO com R$ 175.838 de "condomínio"). Identidade e matrícula já eram recusadas nesse caso; os custos
 * passavam. Taxa administrativa e despesas fixas são cláusula geral e ficam.
 */
export function custosSoGerais(c) {
  if (!c) return null;
  const out = { ...c, iptuMensal: null, iptuAnual: null, iptuDebito: null, condominioMensal: null, condominioDebito: null };
  delete out.responsabilidadeDebitos; delete out.responsabilidadeTrecho;
  return Object.values(out).some((v) => v !== null && v !== undefined) ? out : null;
}

export function extrairCustosTexto(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  if (t.length < 120) return null;
  const faixa = (v, min, max) => (Number.isFinite(v) && v >= min && v <= max ? Math.round(v * 100) / 100 : null);
  const VAL = '(\\d{1,3}(?:\\.\\d{3})*,\\d{2}|\\d{1,9},\\d{2})';
  const ehDebito = (ctx) => /d[ée]bit|d[íi]vid|em\s+aberto|atrasad|inadimpl|pendent|exerc[íi]cios?\s+anterior|vencid/i.test(ctx);
  const out = {
    taxaAdmPct: null, despesasAdm: null,
    iptuMensal: null, iptuAnual: null, iptuDebito: null,
    condominioMensal: null, condominioDebito: null,
  };
  // Taxa administrativa do leilão (% sobre a arrematação — comum na Superbid — ou valor fixo).
  for (const m of t.matchAll(new RegExp(`taxa\\s+(?:administrativa|de\\s+administra[çc][ãa]o)[^.;]{0,80}?(?:(\\d{1,2}(?:,\\d{1,2})?)\\s*%|R\\$\\s*${VAL})`, 'gi'))) {
    if (m[1] && out.taxaAdmPct == null) out.taxaAdmPct = faixa(numBr(m[1]), 0.1, 20);
    if (m[2] && out.despesasAdm == null) out.despesasAdm = faixa(numBr(m[2]), 50, 500000);
  }
  // IPTU e condomínio: DÉBITO em aberto × CARREGO (mensal/anual). Sem a distinção, um
  // débito de R$ 30 mil viraria "IPTU mensal" e destruiria o fluxo de caixa do relatório.
  // O que qualifica o valor pode vir ANTES da âncora ("débito de IPTU no valor de R$ X")
  // ou DEPOIS ("IPTU em aberto: R$ X"), então as duas janelas são lidas. O corte da frase
  // ignora o ponto do separador de milhar (senão "R$ 23.000,00" era cortado em "R$ 23").
  const FIM_FRASE = /;|\.(?!\d)/;
  const janela = (m) => {
    const dep = t.slice(m.index + m[0].length, m.index + m[0].length + 140);
    const corte = dep.search(FIM_FRASE);
    // As DUAS janelas param na fronteira da frase. Sem cortar a de trás, a frase anterior
    // ("...exercícios anteriores.") contaminava a seguinte e o IPTU corrente virava débito.
    const ant = t.slice(Math.max(0, m.index - 70), m.index);
    const ini = [...ant.matchAll(/;|\.(?!\d)/g)].pop()?.index;
    return { antes: ini >= 0 ? ant.slice(ini + 1) : ant, depois: corte >= 0 ? dep.slice(0, corte) : dep };
  };
  // O TRECHO entre a âncora e o R$ diz de que valor se trata. Se ele fala de avaliação,
  // lance ou venda, o número é do IMÓVEL e não do encargo ("Casa no Condomínio Village,
  // avaliada em R$ 80.000,00" não é cota condominial de R$ 80 mil).
  const RUIDO = /avalia|arremat|lance|hasta|pra[çc]a|venda|aquisi|adjudica|pre[çc]o|financiament/i;
  const valorDoEncargo = (depois) => {
    const vm = depois.match(new RegExp(`R\\$\\s*${VAL}`));
    if (!vm) return null;
    return RUIDO.test(depois.slice(0, vm.index)) ? null : vm;
  };
  for (const m of t.matchAll(/\biptu\b/gi)) {
    const { antes, depois } = janela(m);
    const vm = valorDoEncargo(depois);
    if (!vm) continue;
    const ctx = `${antes} ${depois}`, v = numBr(vm[1]);
    // Teto de 50 MILHÕES (14/09, achado real): um leilão JUDICIAL costuma reunir vários
    // lotes/imóveis no MESMO PDF (mesmo processo de execução), e publicarFatosDoPdf() lê o
    // documento inteiro (até 120k caracteres) sem recortar por lote — um valor de OUTRO lote,
    // ou o valor da CAUSA do processo, perto de qualquer menção a "IPTU" no texto passava
    // pela janela e pelo filtro de RUÍDO. R$ 21.438.724,24 de "débito de IPTU" foi extraído
    // assim (imóvel avaliado em R$ 572 mil — dívida 37x o valor do imóvel), confirmado pelo
    // dono contra o site do leiloeiro: não existe. R$ 2.000.000 é generoso (cobre até imóvel
    // grande com anos de atraso) e não é a correção completa do recorte por lote — só para de
    // deixar passar o extremo implausível enquanto isso não é resolvido.
    if (ehDebito(ctx)) { if (out.iptuDebito == null) out.iptuDebito = faixa(v, 50, 2000000); }
    else if (/mensal|por\s+m[êe]s|ao\s+m[êe]s/i.test(ctx)) { if (out.iptuMensal == null) out.iptuMensal = faixa(v, 10, 50000); }
    else if (out.iptuAnual == null) out.iptuAnual = faixa(v, 50, 2000000);
  }
  // Fora do contexto de débito, cota condominial é mensal por convenção.
  for (const m of t.matchAll(/condom[íi]ni/gi)) { // condomínio · condominial · condominiais
    const { antes, depois } = janela(m);
    const vm = valorDoEncargo(depois);
    if (!vm) continue;
    const v = numBr(vm[1]);
    // Mesmo teto e mesmo motivo do iptuDebito acima (comentário lá) — condomínio tem a
    // mesma exposição a contaminação entre lotes do mesmo PDF de leilão judicial.
    if (ehDebito(`${antes} ${depois}`)) { if (out.condominioDebito == null) out.condominioDebito = faixa(v, 50, 2000000); }
    else if (out.condominioMensal == null) out.condominioMensal = faixa(v, 30, 100000);
  }
  // QUEM PAGA OS DÉBITOS (15/10, dono: "se o arrematante assume deve aparecer nas projeções; se sub-roga, deve
  // informar se o valor satisfaz"). O cartão só mostrava o valor e pedia ao cliente para ler o edital. A cláusula
  // está no mesmo texto: sub-rogação no preço (CTN 130 § único / CPC 908 § 1º, "sub-rogam-se no preço") ou
  // débitos "por conta / a cargo / de responsabilidade do arrematante". ITBI, registro e escritura também são
  // "por conta do arrematante" e NÃO são débito do imóvel — por isso a cláusula precisa citar débito/condomínio/IPTU.
  if (out.iptuDebito != null || out.condominioDebito != null) {
    const SUB = /sub-?roga\w*\s+(?:-se\s+)?(?:no|sobre\s+o)\s+(?:respectivo\s+)?pre[çc]o|art(?:igo)?\.?\s*130,?\s*(?:§|par[áa]grafo)\s*[úu]nico|art(?:igo)?\.?\s*908,?\s*§\s*1|ser[ãa]o\s+(?:pagos|quitados|satisfeitos)\s+com\s+o\s+(?:produto|pre[çc]o)/i;
    const ARR = /(?:d[ée]bitos?|condom[íi]ni\w*|iptu|tributos?\s+(?:atrasad|em\s+aberto|vencid)\w*)(?:[^.;]|\.(?=\d)){0,140}?(?:por\s+conta|[àa]\s+cargo|de\s+(?:inteira\s+|exclusiva\s+)?responsabilidade|ser[ãa]o\s+suportad\w+|ficar[ãa]o?\s+a\s+cargo)\s+(?:exclusiv\w+\s+)?d[oa]s?\s+arrematante|arrematante\s+(?:ser[áa]\s+respons[áa]vel|arcar[áa]|assumir[áa]|responder[áa])\s+(?:pel[oa]s?\s+)?[^.;]{0,60}?(?:d[ée]bitos?|condom[íi]ni|iptu)/i;
    const NAO_DEBITO = /transfer[êe]ncia|transmiss|itbi|registro|escritura|emolument|imiss[ãa]o|desocupa/i;
    const mSub = t.match(SUB);
    let mArr = null;
    for (const m of t.matchAll(new RegExp(ARR.source, 'gi'))) { if (!NAO_DEBITO.test(m[0])) { mArr = m; break; } }
    const trecho = (m) => t.slice(Math.max(0, m.index - 60), Math.min(t.length, m.index + m[0].length + 40)).trim();
    out.responsabilidadeDebitos = mSub && mArr ? 'ambigua' : mSub ? 'subrogacao' : mArr ? 'arrematante' : null;
    out.responsabilidadeTrecho = mArr && !mSub ? trecho(mArr) : mSub ? trecho(mSub) : null;
  }
  return Object.values(out).some((v) => v !== null) ? out : null;
}

/**
 * NÚMERO DO PROCESSO (padrão CNJ) NO TEXTO — custo zero, sem IA.
 *
 * POR QUE EXISTE (15/08). Todo edital de leilão JUDICIAL traz o número do processo; é ele que
 * abre a consulta de movimentação no DataJud do CNJ e responde "este processo anda rápido?".
 * Medido no acervo: **1.782 lotes judiciais ativos e apenas 3 com `numero_processo`** — 0,17%.
 * O número não estava faltando na fonte: estava sendo lido só pela IA, dentro do relatório
 * DOCUMENTAL, que só roda quando um cliente paga por ele. Como foram gerados 17 documentais
 * na história do sistema, o acervo inteiro ficou sem a chave. É o padrão da casa outra vez —
 * a informação já estava publicada, faltava lê-la.
 *
 * O DÍGITO VERIFICADOR NÃO É ENFEITE. Sem conferi-lo, qualquer sequência de 20 dígitos no
 * edital (e editais são cheios de números longos: CNPJ concatenado, protocolo, conta) viraria
 * "processo", e o monitor sairia consultando o CNJ com lixo — errando em silêncio, que é
 * exatamente o que não se quer aqui. A conferência é o MOD 97-10 da norma CNJ 65/2008:
 * remove-se o DV, concatena-se o resto na ordem NNNNNNN+AAAA+J+TR+OOOO, acrescenta-se '00',
 * e o DV correto é 98 menos o resto da divisão por 97.
 */
const mod97 = (digitos) => {
  let r = 0;
  for (const c of digitos) r = (r * 10 + (c.charCodeAt(0) - 48)) % 97;
  return r;
};
export function numeroProcessoValido(numero) {
  const d = String(numero || '').replace(/\D/g, '');
  if (d.length !== 20) return false;
  const dv = Number(d.slice(7, 9));
  const base = d.slice(0, 7) + d.slice(9) + '00';
  return 98 - mod97(base) === dv;
}
export function extrairNumeroProcessoTexto(texto) {
  const t = String(texto || '');
  if (t.length < 40) return null;
  const achados = new Map();
  // Formatado (NNNNNNN-DD.AAAA.J.TR.OOOO) e cru (20 dígitos seguidos). O cru só entra se
  // passar no DV — é ele que separa processo de protocolo.
  for (const re of [/\b(\d{7})-?(\d{2})\.?(\d{4})\.?(\d)\.?(\d{2})\.?(\d{4})\b/g, /\b(\d{20})\b/g]) {
    for (const m of t.matchAll(re)) {
      const cru = m.slice(1).join('').replace(/\D/g, '');
      if (cru.length !== 20 || !numeroProcessoValido(cru)) continue;
      const fmt = `${cru.slice(0, 7)}-${cru.slice(7, 9)}.${cru.slice(9, 13)}.${cru.slice(13, 14)}.${cru.slice(14, 16)}.${cru.slice(16)}`;
      // Peso pelo CONTEXTO: "processo nº X" vale mais que um número solto no rodapé.
      const ctx = t.slice(Math.max(0, m.index - 60), m.index).toLowerCase();
      const peso = /(processo|autos|execu[çc][ãa]o|a[çc][ãa]o)\D{0,20}$/.test(ctx) ? 2 : 1;
      achados.set(fmt, (achados.get(fmt) || 0) + peso);
    }
  }
  if (!achados.size) return null;
  const [numero] = [...achados.entries()].sort((a, b) => b[1] - a[1])[0];
  return { numeroProcesso: numero, candidatos: achados.size };
}

/**
 * IDENTIDADE DO IMÓVEL NO DOCUMENTO (custo zero): nome do CONDOMÍNIO/empreendimento,
 * logradouro e bairro. Serve à BUSCA (âncora Nível 1: comparáveis do MESMO
 * condomínio/rua valem mais que qualquer média de bairro) e à CLASSIFICAÇÃO de tipo e
 * padrão — pedido do dono 06/08: "permite pegar o nome do condomínio, ou do imóvel de
 * rua, e consultar o bairro para classificar o tipo e padrão".
 */
export function extrairIdentidadeTexto(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  if (t.length < 120) return null;
  // O que segue a âncora sem ser NOME. Duas listas, porque a régua é diferente:
  //  • PREFIXO casa o começo da palavra (cobre flexão: "edilício/edilícia", "localizado/a");
  //  • EXATA casa a palavra INTEIRA — se "do|da|de" fosse prefixo, "Dona Otília" seria
  //    descartada por começar com "Do" (defeito real, pego no teste do Alphaville).
  const NAO_NOME_PREFIXO = /^(edil[íi]ci|ordin|extraordin|localizad|situad|referid|mencionad|vencid|atrasad|pendent|respons|constitu[íi]d|integr|conven|assembl|administrador|s[íi]ndic|d[ée]bit|d[íi]vid|matr[íi]cul|apartament|im[óo]ve|unidade|artigo|judicia|extrajudicia|ap[óo]s|edita|eletr[ôo]nic|virtua|presencia)/i; // 05/10: "Praça JUDICIAL Edital…", "Praça APÓS A PUBLICAÇÃO" (ZUK) viravam logradouro
  const NAO_NOME_EXATA = /^(geral|em|no|na|do|da|de|com|sem|ser|ser[áa]|fica|dever|dever[áa]|est[áa]|s[ãa]o|que|cujo|acima|objeto|atual|deste|desta|desse|dessa|este|esta|os|as|o|a|n[ºo°]|bloco|torre|lote|quadra|forma|taxa|cota|conforme|nos|art|lei|leil[ãa]o|hasta|pra[çc]a)$/i;
  const naoNome = (s) => NAO_NOME_PREFIXO.test(s) || NAO_NOME_EXATA.test(s);
  const ehTokenNome = (s) => /^[A-ZÀ-Ý][A-Za-zÀ-ÿ0-9'’.-]*$/.test(s) || /^\d{1,4}[ºª°]?$/.test(s);
  const ehLigacao = (s) => /^(de|da|do|das|dos|e)$/i.test(s);
  /**
   * Colhe o NOME PRÓPRIO que vem logo depois de uma âncora. Um `[^.;,]{4,70}` solto
   * colhia lixo do próprio edital — "Edital de Praça no (https://comunica" virou
   * logradouro num edital judicial REAL. Aqui cada token tem de parecer nome; ligação
   * ("das", "de") entra no meio e é permitida também na 1ª posição quando um nome vem
   * atrás dela ("Rua das Acácias"), mas nunca sobra na ponta.
   */
  const nomeApos = (pos, maxToks, maxLen) => {
    const toks = t.slice(pos, pos + 90).trim().split(/\s+/);
    if (!toks.length || naoNome(toks[0].replace(/[,;:.].*$/, ''))) return null;
    const nome = [];
    for (const bruto of toks.slice(0, maxToks)) {
      const tok = bruto.replace(/[,;:)].*$/, '');
      if (!tok || /https?:|www\.|[(@]/i.test(tok)) break;
      if (/^(edital|judicial|extrajudicial|leil[ãa]o|hasta)$/i.test(tok)) break; // fim do nome: começou o texto do leilão
      if (ehTokenNome(tok)) nome.push(tok);
      else if (ehLigacao(tok)) nome.push(tok.toLowerCase());
      else break;
      if (/[,;:)]/.test(bruto)) break;
    }
    while (nome.length && ehLigacao(nome[nome.length - 1])) nome.pop();
    if (nome.length && ehLigacao(nome[0]) && nome.length < 2) return null;
    const cand = nome.join(' ').replace(/[.\s]+$/, '').slice(0, maxLen);
    return cand.length >= 3 && /[A-Za-zÀ-ÿ]{3}/.test(cand) ? cand : null;
  };
  // ESCOLHA POR CONTEXTO, não "o primeiro que aparece" (30/09, liberado pelo dono; achado de
  // 17/09). O 1º "Rua…"/"Condomínio…"/"Bairro…" de um edital costuma ser o ESCRITÓRIO DO
  // LEILOEIRO no cabeçalho/rodapé — e o nome do condomínio vira âncora da busca de comparáveis
  // (`condAlvo`), então a pesquisa saía procurando o lugar errado. Cada ocorrência ganha nota
  // pelo que está EM VOLTA dela: perto de leiloeiro/escritório/sede/telefone/e-mail/site/CNPJ/
  // junta comercial → descarta; perto de imóvel/localizado/situado/matrícula/apartamento/casa/
  // terreno → preferida. Empate fica com a primeira (o comportamento antigo, quando o texto não
  // dá pista). "Praça" como praça do LEILÃO ("1ª Praça", "Praça única") não é logradouro.
  const RE_CTX_LEILOEIRO = /leiloeir|escrit[óo]rio|\bsede\b|telefone|\bfones?\b|\btel\.|whatsapp|e-?mail|@|www\.|https?:|cnpj|jucesp|juce[a-z]{1,2}\b|junta comercial|atendimento|hor[áa]rio/i;
  const RE_CTX_IMOVEL = /im[óo]ve(?:l|is)|localizad|situad|\bsito\b|matr[íi]cula|apartamento|\bcasa\b|terreno|unidade aut[ôo]noma|pr[ée]dio|sala comercial|\bloja\b|\bgaragem\b|descri[çc][ãa]o do bem|\bbem:/i;
  // Vale a pista MAIS PRÓXIMA do endereço: "Fulano, Leiloeiro Oficial, … leva a leilão o imóvel
  // situado na Rua B" tem "leiloeiro" antes da Rua B, mas "imóvel situado" está mais perto.
  const ultimo = (re, txt) => { let p = -1; for (const m of txt.matchAll(new RegExp(re.source, 'gi'))) p = m.index; return p; };
  const nota = (ini, fim) => {
    const antes = t.slice(Math.max(0, ini - 160), ini), depois = t.slice(fim, fim + 100);
    const pL = ultimo(RE_CTX_LEILOEIRO, antes), pI = ultimo(RE_CTX_IMOVEL, antes);
    const dL = depois.search(RE_CTX_LEILOEIRO), dI = depois.search(RE_CTX_IMOVEL);
    const leiloeiroDepois = dL >= 0 && (dI < 0 || dL < dI);
    if (pI > pL) return leiloeiroDepois && dL < 25 ? -10 : 2;   // "imóvel situado na Rua X" (salvo "Rua X — Tel.")
    if (pL >= 0 && antes.length - pL <= 110) return -10;        // "escritório na Rua X", "Leiloeiro … Rua X"
    if (leiloeiroDepois) return -10;                            // "Rua X, 100 — fone/e-mail/www"
    return dI >= 0 && dI < 40 ? 2 : 0;
  };
  const melhorNome = (ancoras, maxToks, maxLen) => {
    let melhor = null;
    for (const [re, rotulo] of ancoras) {
      for (const m of t.matchAll(re)) {
        if (rotulo === 'Praça' && (/(?:\d\s*[ºª°o]|primeira|segunda|terceira|[úu]nica)\s*$/i.test(t.slice(Math.max(0, m.index - 14), m.index))
          || /^\s*(?:[úu]nica|p[úu]blica|do leil)/i.test(t.slice(m.index + m[0].length, m.index + m[0].length + 12)))) continue;
        const cand = nomeApos(m.index + m[0].length, maxToks, maxLen);
        if (!cand) continue;
        const n = nota(m.index, m.index + m[0].length + cand.length);
        if (n < 0) continue;
        if (!melhor || n > melhor.n || (n === melhor.n && m.index < melhor.pos)) melhor = { v: `${rotulo} ${cand}`, n, pos: m.index };
      }
    }
    return melhor ? melhor.v : null;
  };
  const nomeCondominio = melhorNome([
    [/condom[íi]nio/gi, 'Condomínio'], [/edif[íi]cio/gi, 'Edifício'],
    [/residencial/gi, 'Residencial'], [/empreendimento/gi, 'Empreendimento'],
  ], 5, 60);
  const logradouro = melhorNome([
    [/\brua\b/gi, 'Rua'], [/\bavenida\b|\bav\./gi, 'Avenida'], [/\btravessa\b/gi, 'Travessa'],
    [/\balameda\b/gi, 'Alameda'], [/\brodovia\b/gi, 'Rodovia'], [/\bestrada\b/gi, 'Estrada'], [/\bpra[çc]a\b/gi, 'Praça'],
  ], 6, 70);
  let bai = null;
  for (const m of t.matchAll(/bairro\s+(?:d[eoa]s?\s+)?([A-Za-zÀ-ÿ'’ -]{3,40}?)\s*(?:[,.;]|\bna\b|\bem\b|\bcidade\b|$)/gi)) {
    const n = nota(m.index, m.index + m[0].length);
    if (n >= 0 && (!bai || n > bai.n)) bai = { v: m[1], n };
  }
  const out = {
    nomeCondominio,
    logradouro,
    bairro: bai ? bai.v.trim().replace(/\s+/g, ' ').slice(0, 60) : null,
  };
  return Object.values(out).some((v) => v) ? out : null;
}

// ── PRIOR POR LEILOEIRO × MODALIDADE (o agente que aprende) ──────────────────

// Campos que `extrairPagamentoTexto` só marca quando o texto AFIRMA — nunca gravam
// um voto "false" explícito (ausência vira null e é descartada antes de votar, ver
// `pagamentoAprender`). Para estes, uma única confirmação já é sinal real: não há
// voto contrário possível para "diluir", então exigir 2 concordâncias (como faz
// sentido para número que varia edital a edital, ex. sinalPct) só descarta o campo
// à toa. Achado de 17/09: 11 de 24 imóveis financiado/hipotecado tinham o prior
// aprendido só para os campos numéricos e `parcelamentoPermitido` ausente — o mesmo
// leiloeiro com editais lidos e o campo que decide "trava o cenário à vista" sumindo.
// 15/11 (arena, classe Brooklin): `financiavel` sai daqui (passa a exigir 2 votos — a visão IA marcava "financiável"
// por ver a palavra FGTS) e `fgts` deixa de VOTAR e de SER LIDO: FGTS não é condição de parcelamento, e os votos
// gravados antes do conserto do extrator contavam "não é permitido o FGTS" como true.
const CAMPOS_SO_CONFIRMA = new Set(['aVista', 'parcelamentoPermitido']);
const CAMPOS_FORA_DO_PRIOR = new Set(['fgts']);

/** Consenso aprendido: moda por campo, exigindo ≥2 amostras (1 para campo só-confirma). null = sem consenso. */
export async function pagamentoPrior(fonte, modalidade) {
  if (!fonte) return null;
  try {
    const r = await sb(`leiloeiro_pagamento_prior?fonte=eq.${encodeURIComponent(fonte)}&modalidade=eq.${encodeURIComponent(modalidade || '')}&select=freq,amostras&limit=1`);
    if (!r.ok) return null;
    const [row] = await r.json();
    if (!row || Number(row.amostras) < 2) return null;
    const consenso = {};
    for (const [campo, votos] of Object.entries(row.freq || {})) {
      if (CAMPOS_FORA_DO_PRIOR.has(campo)) continue;
      let melhor = null, n = 0;
      for (const [valor, cont] of Object.entries(votos || {})) if (cont > n) { n = cont; melhor = valor; }
      const minimo = CAMPOS_SO_CONFIRMA.has(campo) ? 1 : 2;
      if (melhor === null || n < minimo) continue;
      consenso[campo] = melhor === 'true' ? true : melhor === 'false' ? false : (Number.isFinite(Number(melhor)) ? Number(melhor) : melhor);
    }
    return Object.keys(consenso).length ? { ...consenso, amostras: Number(row.amostras) } : null;
  } catch { return null; }
}

/** Vota o padrão observado (read-modify-write; volume baixo). Best-effort. */
export async function pagamentoAprender(fonte, modalidade, regras) {
  if (!fonte || !regras) return;
  const votos = Object.entries(regras).filter(([c, v]) => v !== null && v !== undefined && !CAMPOS_FORA_DO_PRIOR.has(c));
  if (!votos.length) return;
  try {
    const r = await sb(`leiloeiro_pagamento_prior?fonte=eq.${encodeURIComponent(fonte)}&modalidade=eq.${encodeURIComponent(modalidade || '')}&select=freq,amostras&limit=1`);
    const [atual] = r.ok ? await r.json() : [];
    const freq = { ...(atual?.freq || {}) };
    for (const [campo, valor] of votos) {
      const chaveV = String(typeof valor === 'number' ? Math.round(valor * 100) / 100 : valor);
      freq[campo] = { ...(freq[campo] || {}) };
      freq[campo][chaveV] = (Number(freq[campo][chaveV]) || 0) + 1;
    }
    await sb('leiloeiro_pagamento_prior?on_conflict=fonte,modalidade', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ fonte, modalidade: modalidade || '', freq, amostras: (Number(atual?.amostras) || 0) + 1, atualizado_em: new Date().toISOString() }),
    });
  } catch { /* aprendizado nunca bloqueia */ }
}

/**
 * FATOS TÉCNICOS DO IMÓVEL (17/12, Análise técnica) — idade, datas, vistoria, conservação e indícios de problema, por regex
 * (custo zero). Alimenta `doc_fatos.tecnico.<fonte>`; nível e custo são calculados depois, em src/lib/analise-tecnica.js.
 * Só devolve o que o texto AFIRMA. `fonte`: 'laudo' | 'edital' | 'matricula' (a régua muda: edital traz cláusula genérica
 * "no estado de conservação em que se encontra", e laudo traz a tabela de Heidecke, que cita trinca sem ser deste imóvel).
 */
const MESES_PT = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const MES_RE = '(janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)';
const DATA_RE = `(\\d{1,2})[/.](\\d{1,2})[/.]((?:19|20)\\d{2})|(\\d{1,2})[ºo°]?\\s+(?:de\\s+)?${MES_RE}\\s+(?:de\\s+)?((?:19|20)\\d{2})`;
const MES_ANO_RE = `${MES_RE}\\s*(?:de\\s+|/\\s*)((?:19|20)\\d{2})`;
const mesNum = (s) => MESES_PT[String(s || '').toLowerCase().replace('ç', 'c')] || 0;
const isoValida = (a, m, d) => {
  const [A, M, D] = [Number(a), Number(m), Number(d)];
  const dt = new Date(Date.UTC(A, M - 1, D));
  if (dt.getUTCMonth() !== M - 1 || dt.getUTCDate() !== D || A < 1950 || dt.getTime() > Date.now() + 864e5) return null;
  return `${A}-${String(M).padStart(2, '0')}-${String(D).padStart(2, '0')}`;
};
const isoDoMatch = (m, i = 1) => (m[i] ? isoValida(m[i + 2], m[i + 1], m[i]) : m[i + 3] ? isoValida(m[i + 5], mesNum(m[i + 4]), m[i + 3]) : null);
const anoValido = (a) => { const n = Number(a); return n >= 1850 && n <= new Date().getFullYear() ? n : null; };
// Trecho citado na tela: curto e sem nada que identifique o leiloeiro ou leve a um link.
const citar = (s, max = 220) => {
  const x = String(s || '').replace(/\s+/g, ' ').trim().replace(/^[:;,.\-–\s]+/, '');
  if (!x || /leiloeir|https?:|www\.|@/i.test(x)) return null;
  return x.length > max ? `${x.slice(0, max).replace(/\s+\S*$/, '')}…` : x.replace(/[;,\s]+$/, '');
};
const semVazio = (o) => {
  const r = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));
  return Object.keys(r).length ? r : null;
};

export function extrairTecnicoTexto(texto, fonte = 'laudo') {
  const t = String(texto || '').replace(/\s+/g, ' ').replace(/\brep\.\s*(simples|importantes)/gi, 'reparos $1');
  if (t.length < 120) return null;
  const out = {};

  const ano = t.match(/ano\s+(?:de|da)\s+(?:constru[çc][ãa]o|edifica[çc][ãa]o)\s*(?:aproximado\s*)?[:\-–]?\s*((?:18|19|20)\d{2})\b/i)
    || t.match(/(?:im[óo]vel|pr[ée]dio|casa|edif[íi]cio|constru[çc][ãa]o|apartamento|resid[êe]ncia)[^.;]{0,60}?\b(?:constru[íi]d[oa]|edificad[oa]|conclu[íi]d[oa])\s+(?:em|no\s+ano\s+de)\s+((?:18|19|20)\d{2})\b/i);
  out.anoConstrucao = ano ? anoValido(ano[1]) : null;
  if (fonte !== 'matricula') {
    const id = t.match(/idade\s+(?:aparente|real|estimada|aproximada|f[íi]sica)(?:\s+(?:da|do)\s+(?:constru[çc][ãa]o|im[óo]vel|pr[ée]dio|edifica[çc][ãa]o))?\s*(?:[ée]\s+)?(?:de\s+|:\s*|=\s*)(?:aproximadamente\s+|cerca\s+de\s+)?(\d{1,3})(?:,0+)?\b(?!\s*%|[.,]\d)/i);
    if (id && Number(id[1]) <= 150) out.idadeAnos = Number(id[1]);
  }
  if (fonte === 'matricula') {
    // Cada averbação é um trecho; a data dela é quando a construção foi AVERBADA, não feita.
    for (const seg of t.split(/(?=\bAV\s*[.\-–]?\s*\d{1,3}\b)/i).slice(1)) {
      const s = seg.slice(0, 1600);
      if (!/habite-se|auto\s+de\s+conclus[ãa]o|foi\s+(?:constru[íi]d|edificad)|averba[^.]{0,80}\bconstru[çc][ãa]o|\bEDIFICA[ÇC][ÃA]O\b|\bCONSTRU[ÇC][ÃA]O\s*[.:\-–]/i.test(s) || /\bdemoli/i.test(s)) continue;
      const m = s.match(new RegExp(DATA_RE, 'i'));
      const iso = m ? isoDoMatch(m) : null;
      if (iso) { out.anoAverbacao = Number(iso.slice(0, 4)); break; }
    }
    return semVazio(out); // matrícula não descreve conservação nem vistoria
  }

  if (fonte === 'laudo') {
    const v = t.match(new RegExp(`(?:data\\s+da\\s+vistoria\\s*:?\\s*|vistoria[^.;]{0,80}?\\b(?:em|dia)\\s+)(?:${DATA_RE})`, 'i'))
      || t.match(new RegExp(`\\bdia\\s+(?:${DATA_RE})[^.;]{0,60}?vistoria`, 'i'));
    out.dataVistoria = v ? isoDoMatch(v) : null;
    // Data do laudo = a data por extenso mais recente (o fecho assinado). Data numérica fica fora: carimbo de
    // protocolo e tabela de índice também usam esse formato.
    const datas = [...t.matchAll(new RegExp(`(\\d{1,2})[ºo°]?\\s+(?:de\\s+)?${MES_RE}\\s+(?:de\\s+)?((?:19|20)\\d{2})`, 'gi'))]
      .map((m) => isoValida(m[3], mesNum(m[2]), m[1])).filter(Boolean).sort();
    out.dataAvaliacao = datas.pop() || null;
    out.vistoria = /acesso\s+parcial|vistoriad[oa][^.;]{0,30}parcialmente|n[ãa]o\s+tiv\w+\s+acesso\s+a[o]?s?\s+(?:andar|pavimento|quarto|c[ôo]modo)/i.test(t) ? 'parcial'
      : /vistoria\s+(?:apenas\s+|somente\s+|exclusivamente\s+)?externa|(?:somente|apenas)\s+(?:a\s+|pela\s+)?(?:parte|[áa]rea|fachada)\s*externa|n[ãa]o\s+(?:foi\s+poss[íi]vel|houve|tiv\w+|obtiv\w+|foi\s+(?:autorizad|permitid)\w+)[^.;]{0,50}(?:acess|adentr|entrada|vistoria\s+interna|interior)/i.test(t) ? 'externa'
        : /vistoria\s+(?:externa\s+e\s+)?interna|vista\s+interna|interior\s+d[ao]\s+(?:unidade|im[óo]vel|apartamento|casa|resid[êe]ncia)|(?:adentr|ingress)(?:amos|ei|ou)/i.test(t) ? 'interna' : null;
    out.temFotos = /relat[óo]rio\s+fotogr[áa]fico|fotografias?\s+d[oa]|\bfotos?\s*(?:n[ºo°.]\s*)?0?1\b/i.test(t) ? true : null;
    out.padrao = t.match(/padr[ãa]o\s+(?:de\s+acabamento|construtivo|de\s+constru[çc][ãa]o)\s*(?:[ée]|:|-)?\s*(alto|m[ée]dio|normal|baixo|simples|popular|econ[ôo]mico|superior|luxo|fino)\b/i)?.[1]?.toLowerCase()
      || t.match(/im[óo]vel\s+[ée]\s+(?:de\s+)?padr[ãa]o\s+(alto|m[ée]dio|normal|baixo|simples|popular|econ[ôo]mico|superior|luxo|fino)\b/i)?.[1]?.toLowerCase() || null;
  } else {
    // Edital: "avaliado em R$ X, em outubro de 2026". Valor ATUALIZADO não é data de avaliação.
    const a = t.match(new RegExp(`avalia(?:[çc][ãa]o|d[oa])[^;]{0,20}?R\\$\\s*[\\d.,]+([^;]{0,110}?)(?:${DATA_RE}|${MES_ANO_RE})`, 'i'));
    if (a && !/atualiza|corrigid|leil[ãa]o|pra[çc]a|lance/i.test(a[1])) {
      out.dataAvaliacao = isoDoMatch(a, 2) || (a[8] && a[9] ? `${a[9]}-${String(mesNum(a[8])).padStart(2, '0')}` : null);
    }
  }

  const DESCRITOR = /nov[oa]|[óo]tim|\bbo[am]\b|\bbom\b|excelente|regular|reparos?|razo[áa]vel|\bmau\b|ruim|prec[áa]ri|p[ée]ssim|ru[íi]na|reforma|deteriorad|insalubr/i;
  for (const m of t.matchAll(/(?:estado\s+(?:geral\s+)?de\s+conserva[çc][ãa]o|estado\s+f[íi]sico)(?:\s+do\s+im[óo]vel)?([^.;]{3,260})/gi)) {
    if (/em\s+que\s+se\s+encontr|ad\s+corpus|\.{4}|responsab|vistoriar|interessad/i.test(m[0])) continue;
    // Formulário extraído fora de ordem: o próximo rótulo ("Valor Mínimo Admissível:") encerra o descritor.
    const trecho = m[1].replace(/\s+\d[\d.,\s]*[A-ZÀ-Ý][^:]{2,40}:.*$/, '');
    if (DESCRITOR.test(trecho.slice(0, 120))) { out.conservacao = citar(trecho.replace(/^[,\s]*(?:aspecto\s+e\s+apar[êe]ncia\s+)?(?:[ée]|s[ãa]o)?\s*(?:de\s+)?/i, '')); if (out.conservacao) break; }
  }

  const problemas = [];
  for (const m of t.matchAll(/infiltra[çc][õoãa]\w*|rachaduras?|trincas?\b|problemas?\s+estrutura\w+|danos?\s+estrutura\w+|estrutura\s+(?:comprometida|abalada)|obra\s+(?:inacabada|paralisada|n[ãa]o\s+conclu[íi]da)|constru[çc][ãa]o\s+inacabada|telhado\s+(?:danificado|comprometido)/gi)) {
    const antes = t.slice(Math.max(0, m.index - 500), m.index), perto = antes.slice(-70);
    if (/\b(?:sem|n[ãa]o|aus[êe]ncia|inexist|isent|nenhum)\b/i.test(perto)) continue;
    if (/heidecke|ross|crit[ée]rio|depreci|entre\s+reparos|tabela|refer[êe]ncia|eventua|caso\s+(?:haja|exist)|poss[íi]ve(?:l|is)/i.test(antes)) continue;
    const c = citar(t.slice(Math.max(0, t.lastIndexOf(' ', Math.max(0, m.index - 40))), m.index + m[0].length + 50), 120);
    if (c && problemas.length < 4) problemas.push(c);
  }
  out.problemas = problemas;
  return semVazio(out);
}

/** Os mesmos campos quando quem leu o PDF foi a IA (leitura que já existia). Valor fora da régua vira null, nunca palpite. */
export function normalizarTecnicoIA(x) {
  if (!x || typeof x !== 'object') return null;
  const data = (v) => { const m = String(v || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/); if (!m) return null; const iso = isoValida(m[1], m[2], m[3] || 1); return iso ? (m[3] ? iso : iso.slice(0, 7)) : null; };
  const idade = Number(x.idadeAnos);
  const vist = String(x.vistoria || '').toLowerCase();
  return semVazio({
    anoConstrucao: anoValido(x.anoConstrucao),
    idadeAnos: idade > 0 && idade <= 150 ? Math.round(idade) : null,
    dataAvaliacao: data(x.dataAvaliacao), dataVistoria: data(x.dataVistoria),
    vistoria: ['interna', 'parcial', 'externa'].includes(vist) ? vist : null,
    conservacao: citar(x.conservacao), padrao: citar(x.padrao, 30),
    temFotos: x.temFotos === true ? true : null,
    problemas: (Array.isArray(x.problemas) ? x.problemas : []).map((p) => citar(p, 120)).filter(Boolean).slice(0, 4),
  });
}