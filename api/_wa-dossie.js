/**
 * DOSSIÊ DO INVESTIDOR pela conversa (10/12, dono): a IA do WhatsApp lê o perfil que já existe e, aos
 * poucos e sem virar questionário, completa o que falta. Cada fato novo sai numa linha interna
 * [[DOSSIE: chave=valor; ...]] que este módulo valida e converte em gravação.
 *
 * Regras de gravação (puras, testadas em scripts/testes/wa-dossie.mjs):
 *  - só VOCABULÁRIO FECHADO vai para as colunas de `perfis` (as mesmas da triagem e do Meu Dossiê);
 *  - campo escalar só é preenchido se estiver VAZIO — o que a pessoa marcou na triagem prevalece;
 *    divergência vai para `perfil_ia.divergencias` para a equipe ver, nunca sobrescreve;
 *  - listas (tipos de imóvel, cidades, formas de pagamento...) SOMAM, não substituem;
 *  - o resto (para quem compra, tipo de cidade, observação) vai para `perfis.perfil_ia` (jsonb).
 */

const ENUMS = {
  objetivo: { col: 'perfil_investidor', vals: ['revenda', 'locacao', 'uso_proprio', 'incorporacao'] },
  capital: { col: 'faixa_capital', vals: ['ate_50k', '50_150k', '150_400k', '400k_1mi', 'acima_1mi'] },
  prazo: { col: 'primeiro_lance_prazo', vals: ['30d', '3m', '6m', 'estudando', 'ja_opero'] },
  pagamento: { col: 'forma_pagamento', vals: ['a_vista', 'financiado', 'avaliando'] },
  experiencia: { col: 'experiencia_leilao', vals: ['primeira', '1_2', 'recorrente'] },
  veiculos: { col: 'interesse_veiculos', vals: ['sim', 'nao'] },
  consorcio: { col: 'consorcio_interesse', vals: ['tem', 'quero', 'nao'] },
  fipe: { col: 'veiculo_faixa_fipe', vals: ['ate_50k', 'ate_100k', 'ate_150k', 'acima_150k'] },
};
const LISTAS = {
  tipos: { col: 'tipos_imovel', vals: ['apartamento', 'casa', 'terreno', 'comercial', 'rural'] },
  formas: { col: 'formas_pagamento', vals: ['a_vista', 'financiado', 'parcelado_judicial'] },
  veiculo_tipos: { col: 'veiculo_tipos', vals: ['carro', 'moto', 'caminhao', 'van_utilitario', 'onibus', 'maquina'] },
  preocupacoes: { col: 'preocupacoes', vals: ['dividas_documentacao', 'ocupado', 'perder_dinheiro', 'calcular_lucro', 'tempo', 'nenhuma'] },
};
const NUMEROS = { capital_valor: 'capital_disponivel', parcela_mensal: 'capacidade_mensal' };
const EXTRAS = {
  compra_para: ['si', 'terceiros', 'ambos', 'socios'],
  tipo_cidade: null, // texto curto: capital, interior, litoral, região metropolitana...
  caminho: ['aprender', 'arrematar'], // 10/12: quer aprender primeiro ou já arrematar (decide curso × assessoria)
  motivacao: null,                    // o que a trouxe ao leilão, em poucas palavras
  observacao: null,
};
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

export const COLUNAS_PERFIL = [...new Set([...Object.values(ENUMS).map((e) => e.col), ...Object.values(LISTAS).map((e) => e.col),
  ...Object.values(NUMEROS), 'cidades_interesse', 'perfil_ia'])];

const limpo = (s, n = 80) => String(s ?? '').replace(/[\r\n[\]{}<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const desconhecido = (v) => !v || v === '?' || /^(nao_sei|indefinido|desconhecido|-)$/i.test(v);

/** "R$ 300 mil", "300k", "1,5 mi", "2500" → número em reais (ou null). */
export function valorEmReais(txt) {
  const s = String(txt || '').toLowerCase().replace(/r\$|\s/g, '');
  const m = /^(\d+(?:[.,]\d+)*)(mil|k|mi|milh(?:ao|ão|oes|ões))?$/.exec(s);
  if (!m) return null;
  let num = m[1];
  if (m[2]) num = num.replace(/\./g, '').replace(',', '.'); // "1,5 mi"
  else num = num.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.'); // "300.000" / "2.500,00"
  let v = Number(num);
  if (!Number.isFinite(v) || v < 0) return null;
  if (m[2] === 'mil' || m[2] === 'k') v *= 1e3;
  else if (m[2]) v *= 1e6;
  return v > 1e10 ? null : Math.round(v);
}

/** "Feira de Santana/BA, Salvador-BA" → [{cidade, uf, raio_km}] (o formato que a triagem grava). */
export function cidadesDoTexto(txt) {
  return String(txt || '').split(/[,|]/).map((p) => {
    const m = /^\s*(.{2,60}?)\s*[/-]\s*([A-Za-z]{2})\s*$/.exec(p);
    if (!m || !UFS.has(m[2].toUpperCase())) return null;
    return { cidade: limpo(m[1], 60), uf: m[2].toUpperCase(), raio_km: 50 };
  }).filter(Boolean).slice(0, 5);
}

/** Lê a linha [[DOSSIE: ...]] e devolve só o que é válido. Nada válido → null. */
export function lerDossie(texto) {
  const m = /\[\[DOSSIE:([^\]]*)\]\]/.exec(String(texto || ''));
  if (!m) return null;
  const out = {};
  for (const par of m[1].split(';')) {
    const i = par.indexOf('=');
    if (i < 0) continue;
    const k = par.slice(0, i).trim().toLowerCase();
    const v = par.slice(i + 1).trim();
    if (desconhecido(v)) continue;
    if (ENUMS[k]) { const x = v.toLowerCase(); if (ENUMS[k].vals.includes(x)) out[k] = x; }
    else if (LISTAS[k]) {
      const xs = v.toLowerCase().split(/[,|/]/).map((s) => s.trim()).filter((s) => LISTAS[k].vals.includes(s));
      if (xs.length) out[k] = [...new Set(xs)];
    } else if (NUMEROS[k]) { const n = valorEmReais(v); if (n !== null) out[k] = n; }
    else if (k === 'cidades') { const cs = cidadesDoTexto(v); if (cs.length) out.cidades = cs; }
    else if (k in EXTRAS) {
      const x = EXTRAS[k] ? v.toLowerCase() : limpo(v, k === 'observacao' ? 200 : 60);
      if (!EXTRAS[k] || EXTRAS[k].includes(x)) out[k] = x;
    }
  }
  return Object.keys(out).length ? out : null;
}

const vazio = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
const chaveCidade = (c) => `${String(c?.cidade || '').toLowerCase()}/${String(c?.uf || '').toUpperCase()}`;

/**
 * Junta o dossiê novo ao perfil atual. Devolve `{ patch, mudou }`: patch só com colunas que mudam.
 * `agora` entra como argumento para o teste ser determinístico.
 */
export function mesclarNoPerfil(atual = {}, dossie = {}, agora = new Date().toISOString()) {
  const patch = {};
  const ia = { ...(atual.perfil_ia && typeof atual.perfil_ia === 'object' ? atual.perfil_ia : {}) };
  const div = { ...(ia.divergencias || {}) };
  let iaMudou = false;
  for (const [k, { col }] of Object.entries(ENUMS)) {
    if (!(k in dossie)) continue;
    if (vazio(atual[col])) patch[col] = dossie[k];
    else if (atual[col] !== dossie[k] && div[col] !== dossie[k]) { div[col] = dossie[k]; iaMudou = true; }
  }
  for (const [k, col] of Object.entries(NUMEROS)) {
    if (!(k in dossie)) continue;
    if (vazio(atual[col]) || Number(atual[col]) === 0) patch[col] = dossie[k];
    else if (Number(atual[col]) !== dossie[k] && div[col] !== dossie[k]) { div[col] = dossie[k]; iaMudou = true; }
  }
  for (const [k, { col }] of Object.entries(LISTAS)) {
    if (!(k in dossie)) continue;
    const antes = Array.isArray(atual[col]) ? atual[col] : [];
    const depois = [...new Set([...antes, ...dossie[k]])];
    if (depois.length !== antes.length) patch[col] = depois;
  }
  if (dossie.cidades) {
    const antes = Array.isArray(atual.cidades_interesse) ? atual.cidades_interesse : [];
    const vistas = new Set(antes.map(chaveCidade));
    const novas = dossie.cidades.filter((c) => !vistas.has(chaveCidade(c)));
    if (novas.length) patch.cidades_interesse = [...antes, ...novas].slice(0, 10);
  }
  for (const k of Object.keys(EXTRAS)) {
    if (k in dossie && ia[k] !== dossie[k]) { ia[k] = dossie[k]; iaMudou = true; }
  }
  if (Object.keys(div).length) ia.divergencias = div;
  if (iaMudou || Object.keys(patch).length) {
    patch.perfil_ia = { ...ia, fonte: 'whatsapp', atualizado_em: agora };
  }
  return { patch, mudou: Object.keys(patch).length > 0 };
}

const ROTULO = {
  perfil_investidor: 'objetivo', faixa_capital: 'capital (faixa)', capital_disponivel: 'capital (R$)',
  capacidade_mensal: 'parcela mensal que suporta (R$)', primeiro_lance_prazo: 'prazo do 1º lance',
  forma_pagamento: 'pagamento', formas_pagamento: 'formas de pagamento', experiencia_leilao: 'experiência',
  tipos_imovel: 'tipo de imóvel', cidades_interesse: 'cidades', interesse_veiculos: 'quer veículos',
  veiculo_tipos: 'tipos de veículo', veiculo_faixa_fipe: 'FIPE do veículo', consorcio_interesse: 'consórcio',
  preocupacoes: 'preocupações',
};
// Ordem de prioridade das LACUNAS: o que mais muda a recomendação vem primeiro.
const PRIORIDADE = ['perfil_investidor', 'caminho', 'tipos_imovel', 'cidades_interesse', 'faixa_capital', 'forma_pagamento',
  'capacidade_mensal', 'compra_para', 'primeiro_lance_prazo', 'experiencia_leilao', 'interesse_veiculos', 'tipo_cidade'];

/** Texto para a IA: o que já se sabe (não pergunte de novo) e o que falta (em ordem de valor). */
export function resumoParaIa(perfil = {}) {
  const ia = perfil.perfil_ia || {};
  const sabe = [];
  for (const [col, rot] of Object.entries(ROTULO)) {
    const v = perfil[col];
    if (vazio(v)) continue;
    const txt = col === 'cidades_interesse' ? v.map((c) => `${c.cidade}/${c.uf}`).join(', ') : Array.isArray(v) ? v.join(', ') : String(v);
    sabe.push(`${rot}=${limpo(txt, 120)}`);
  }
  if (ia.compra_para) sabe.push(`compra para=${ia.compra_para}`);
  if (ia.tipo_cidade) sabe.push(`tipo de cidade=${ia.tipo_cidade}`);
  if (ia.caminho) sabe.push(`caminho=${ia.caminho === 'aprender' ? 'quer aprender primeiro' : 'quer já arrematar'}`);
  if (ia.motivacao) sabe.push(`o que a trouxe=${ia.motivacao}`);
  if (ia.observacao) sabe.push(`obs=${ia.observacao}`);
  const falta = PRIORIDADE.filter((c) => (c in ROTULO ? vazio(perfil[c]) : !ia[c]))
    .filter((c) => !(c === 'faixa_capital' && !vazio(perfil.capital_disponivel)))
    .map((c) => ROTULO[c] || (c === 'compra_para' ? 'compra para si ou para terceiros' : c === 'caminho' ? 'quer aprender primeiro ou já arrematar' : 'tipo de cidade (capital, interior, litoral)'));
  return { sabe, falta };
}
