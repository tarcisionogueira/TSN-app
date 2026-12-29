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
  // 16/12 (mentoria de lançamento): o que separa os dois avatares é a TRAJETÓRIA, não a curiosidade. Quem já tentou e
  // não arrematou (ou arrematou e se deu mal) é o avatar do curso Pronto para Arrematar; quem quer construir patrimônio
  // com segurança, mesmo do zero, é o da Assessoria. Fica gravado para medir a proporção de cada um no público.
  trajetoria: ['nunca_tentou', 'tentou_sem_arrematar', 'arrematou_ruim', 'ja_arrematou'],
  motivacao: null,                    // o que a trouxe ao leilão, em poucas palavras
  chamar: null,                       // 21/12: como ela PEDIU para ser chamada (vai também para wa_conversas.nome_tratamento)
  observacao: null,
};
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

/** As chaves e valores do [[DOSSIE]] como a IA os recebe (conversa e resumo de ligação). */
export const VOCABULARIO_DOSSIE = 'objetivo=revenda|locacao|uso_proprio|incorporacao; tipos=apartamento,casa,terreno,comercial,rural; cidades=Cidade/UF,Cidade/UF; bairros=Bairro@Cidade/UF,Bairro@Cidade/UF (só os que ela citou ou confirmou; tanto_faz se não tem preferência); tipo_cidade=texto curto; capital_valor=valor em reais (ex.: 300 mil); capital=ate_50k|50_150k|150_400k|400k_1mi|acima_1mi; parcela_mensal=valor por mês que aguenta (0 se não aguenta parcela); pagamento=a_vista|financiado|avaliando; formas=a_vista,financiado,parcelado_judicial; compra_para=si|terceiros|ambos|socios; prazo=30d|3m|6m|estudando|ja_opero; experiencia=primeira|1_2|recorrente; veiculos=sim|nao; veiculo_tipos=carro,moto,caminhao,van_utilitario,onibus,maquina; consorcio=tem|quero|nao; caminho=aprender|arrematar; trajetoria=nunca_tentou|tentou_sem_arrematar|arrematou_ruim|ja_arrematou (nunca_tentou = só curiosidade, nunca se cadastrou nem fez curso; tentou_sem_arrematar = fez curso, se cadastrou em sites ou deu lance e nunca arrematou; arrematou_ruim = arrematou e teve problema: pagou caro, não conseguiu a posse, dívida; ja_arrematou = arrematou e deu certo); motivacao=texto curto (o que a trouxe ao leilão); observacao=texto curto; chamar=como ela pediu para ser chamada (só se ela disse)';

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
  // "80000mil" (28/12) é 80 mil, não 80 milhões: a pessoa já escreveu os zeros. "1.500 mil" continua 1,5 milhão.
  if (m[2] === 'mil' || m[2] === 'k') v *= v >= 1e4 ? 1 : 1e3;
  else if (m[2]) v *= 1e6;
  return v > 1e10 ? null : Math.round(v);
}

const RE_VALOR = /(?<![\d.,/])(\d{1,3}(?:\.\d{3})+|\d+(?:,\d+)?)\s*(mil|k|milh(?:ao|ão|oes|ões)|mi)?(?![\d/%a-zà-ú])/gi;
const RE_EXTENSO = /\b(cem|cento|duzent|trezent|quatrocent|quinhent|seiscent|setecent|oitocent|novecent|dez|vinte|trinta|quarenta|cinquenta|cinqüenta|sessenta|setenta|oitenta|noventa|meio|um|dois|tr[eê]s|quatro|cinco)\w*\b[^.?!]{0,20}\b(mil|milh)/i;
const RE_PERGUNTOU_RESERVA = /(?:quanto|qual valor aproximado)[^?]{0,60}(reserva|separad|separar|dispon[ií]vel|investir|pensa em usar|para operar)[^?]*\?/i;
// "Você já tem R$ 100 mil ou mais disponíveis?" + "Sim" (28/12): o código descartava o valor por não haver número na fala dela, e quem
// confirmou a reserva ficava com "capital = ?". Só vale a ÚLTIMA pergunta da mensagem e um sim sem ressalva nem outro número.
const RE_TEM_100 = /\b(?:tem|chega)\b[^?]*\b100(?: mil|\.000)\b[^?]*\?$/i;
const RE_SIM = /^(?:sim|s|tenho|ja tenho|claro|com certeza|positivo)\b/;
const RE_RESSALVA = /\b(?:nao|mas|so|vend\w*|menos|quase|ate|consorcio|carta|fgts|emprest\w*|parte|junt\w*|falta\w*|depende|acho)\b/;
const FAIXAS_ALTAS = ['150_400k', '400k_1mi', 'acima_1mi'];
/** Reserva que a ficha já tem. A faixa só conta quando veio da triagem do cadastro (`doCadastro`); a da conversa pode ser palpite da IA. Puro. */
export const reservaConhecida = (ficha, doCadastro = false) => Number(ficha?.capital_disponivel) || (doCadastro && FAIXAS_ALTAS.includes(ficha?.faixa_capital) ? 100000 : 0);
/** Linha [[PERFIL]] com a reserva comprovada: a dita agora sempre vale; a de antes só preenche o que a IA deixou em branco. Puro. */
export function perfilComReserva(perfil, dita, anterior) {
  if (!perfil) return perfil;
  const m = /capital\s*=\s*([^;]*)/i.exec(perfil);
  const v = Number(dita) || (!m || desconhecido(m[1].trim()) ? Number(anterior) : 0);
  if (!(v > 0)) return perfil;
  const campo = `capital=R$ ${v.toLocaleString('pt-BR')}${v === 100000 ? ' ou mais' : ''}`;
  return m ? perfil.replace(m[0], () => campo) : `${campo}; ${perfil}`;
}
// INTERESSE DEPOIS DA RECUSA (28/12): "Não quero fazer curso" e a ficha seguia interesse=curso, porque a IA repetia o valor antigo.
const PRODUTOS_RECUSAVEIS = [['curso', /\b(curso|treinamento)\b/i], ['assessoria', /\bassessoria\b/i], ['investidor_pro', /\binvestidor pro\b/i]];
const RE_RECUSA = /\bn[ãa]o\s+(?:eu\s+)?(?:quero|queria|preciso|tenho interesse|estou interessad\w+|me interess\w+|vou (?:querer|fazer|comprar|contratar|assinar)|fazer|gostaria)\b|\bsem interesse\b|\bdispenso\b/i;
const RE_VOLTOU_A_QUERER = /\b(quero|queria|gostaria|tenho interesse|me interess\w+|vou (?:querer|fazer|comprar|contratar|assinar))\b/i;
/** Produtos que a pessoa recusou pelo nome e não voltou a pedir. `mensagens` em ordem cronológica ({ autor_tipo, conteudo }). Puro. */
export function produtosRecusados(mensagens = []) {
  const fora = new Set();
  for (const m of mensagens) {
    if (m?.autor_tipo !== 'cliente') continue;
    // Por frase: "não quero curso, quero a assessoria" recusa um e pede o outro.
    for (const f of String(m.conteudo || '').split(/[.!?;,\n]+|\bmas\b/i)) {
      const recusa = RE_RECUSA.test(f);
      for (const [p, re] of PRODUTOS_RECUSAVEIS) {
        if (!re.test(f)) continue;
        if (recusa) fora.add(p); else if (RE_VOLTOU_A_QUERER.test(f)) fora.delete(p);
      }
    }
  }
  return fora;
}
/** Linha [[PERFIL]] sem o produto recusado: vira `indefinido` até ela mostrar outro interesse. Puro. */
export function perfilSemRecusado(perfil, mensagens = []) {
  const m = /interesse\s*=\s*([a-z_]+)/i.exec(String(perfil || ''));
  if (!m || !produtosRecusados(mensagens).has(m[1].toLowerCase())) return perfil;
  return perfil.replace(m[0], 'interesse=indefinido');
}
/**
 * A RESERVA É A QUE A PESSOA DISSE (23/12): ela respondeu "60 mil", a IA gravou só a faixa (50 a 150 mil), buscou até o teto da
 * faixa e depois leu o próprio "até 150 mil" como se fosse a reserva. Aqui o código confere: valor que não está nas falas dela
 * não entra na ficha, e a resposta clara à nossa pergunta da reserva entra mesmo que a IA esqueça. `mensagens` em ordem
 * cronológica ({ autor_tipo, conteudo }); `jaTem` = reserva que a ficha já tem (um "sim" a R$ 100 mil não a diminui). Puro; não altera o que recebe.
 */
export function conferirCapital(dossie, mensagens = [], jaTem = 0) {
  const d = { ...(dossie || {}) };
  const dela = mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => String(m.conteudo || ''));
  if (d.capital_valor !== undefined && !dela.some((t) => RE_EXTENSO.test(t))) {
    const ditos = dela.flatMap((t) => [...t.matchAll(RE_VALOR)].flatMap((m) => { const n = valorEmReais(m[1]); return m[2] ? [valorEmReais(m[1] + m[2])] : [n, n * 1e3, n * 1e6]; }));
    if (!ditos.includes(d.capital_valor)) delete d.capital_valor;
  }
  // Faixa alta sem nenhum número dela é palpite (28/12: "sim" a R$ 100 mil virou "acima de 1 milhão").
  if (FAIXAS_ALTAS.includes(d.capital) && !dela.some((t) => /\d/.test(t) || RE_EXTENSO.test(t))) delete d.capital;
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  const resposta = i < 0 ? '' : mensagens.slice(i + 1).map((m) => String(m.conteudo || '')).join('\n');
  if (resposta && RE_PERGUNTOU_RESERVA.test(String(mensagens[i].conteudo || '')) && !/parcela|por m[eê]s|mensa|renda|sal[aá]rio/i.test(resposta)) {
    const vs = [...resposta.matchAll(RE_VALOR)].map((m) => valorEmReais(m[1] + (m[2] || '')));
    if (vs.length === 1 && vs[0] >= 1000) d.capital_valor = vs[0];
  }
  const nossa = i < 0 ? '' : String(mensagens[i].conteudo || '');
  const pergunta = nossa.slice(0, nossa.lastIndexOf('?') + 1).split(/[!?\n](?=.)|\.\s/).pop();
  const sim = resposta.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (resposta && RE_TEM_100.test(pergunta) && sim.split('\n').some((l) => RE_SIM.test(l.trim())) && !RE_RESSALVA.test(sim) && !/\d/.test(sim)) {
    if (jaTem < 100000) d.capital_valor = 100000;
    else { delete d.capital_valor; delete d.capital; } // a ficha já diz isso ou mais
  }
  const v = d.capital_valor;
  if (v > 0) d.capital = v <= 50000 ? 'ate_50k' : v <= 150000 ? '50_150k' : v <= 400000 ? '150_400k' : v <= 1000000 ? '400k_1mi' : 'acima_1mi';
  return Object.keys(d).length ? d : null;
}

/** "Feira de Santana/BA, Salvador-BA" → [{cidade, uf, raio_km}] (o formato que a triagem grava). */
export function cidadesDoTexto(txt) {
  return String(txt || '').split(/[,|]/).map((p) => {
    const m = /^\s*(.{2,60}?)\s*[/-]\s*([A-Za-z]{2})\s*$/.exec(p);
    if (!m || !UFS.has(m[2].toUpperCase())) return null;
    return { cidade: limpo(m[1], 60), uf: m[2].toUpperCase(), raio_km: 50 };
  }).filter(Boolean).slice(0, 5);
}

/**
 * BAIRROS DE INTERESSE (15/12, dono: "principais, não para excluir os demais, mas que naqueles bairros há um interesse a
 * mais"): "Calhau@São Luís/MA, Olho d'Água@São Luís/MA" → [{bairro, cidade, uf}]. Sem cidade, fica só o bairro e quem
 * junta ao perfil completa (se a pessoa só tem UMA cidade). Moram em perfil_ia.bairros e só mudam a ORDEM da busca.
 */
export function bairrosDoTexto(txt) {
  return String(txt || '').split(/[,|]/).map((p) => {
    const [b, c] = p.split('@');
    const bairro = limpo(b, 50).replace(/[*%()"\\]/g, '').trim();
    if (bairro.length < 3 || desconhecido(bairro)) return null;
    const cid = c ? cidadesDoTexto(c)[0] : null;
    return cid ? { bairro, cidade: cid.cidade, uf: cid.uf } : { bairro };
  }).filter(Boolean).slice(0, 8);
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
    else if (k === 'bairros') {
      if (/^(tanto[_ ]faz|sem[_ ]prefer[eê]ncia)$/i.test(v)) out.bairros_tanto_faz = 'sim';
      else { const bs = bairrosDoTexto(v); if (bs.length) out.bairros = bs; }
    } else if (k in EXTRAS) {
      const x = EXTRAS[k] ? v.toLowerCase() : limpo(v, k === 'observacao' ? 200 : 60);
      if (!EXTRAS[k] || EXTRAS[k].includes(x)) out[k] = x;
    }
  }
  return Object.keys(out).length ? out : null;
}

const vazio = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const chaveBairro = (b) => `${semAcento(b?.bairro)}|${semAcento(b?.cidade)}|${String(b?.uf || '').toUpperCase()}`;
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
  if (Array.isArray(dossie.bairros)) {
    const cidades = [...new Map([...(patch.cidades_interesse || atual.cidades_interesse || [])].map((c) => [chaveCidade(c), c])).values()];
    const antes = Array.isArray(ia.bairros) ? ia.bairros : [];
    const vistos = new Set(antes.map(chaveBairro));
    const novos = [];
    for (const b of dossie.bairros) {
      const x = b.cidade ? b : (cidades.length === 1 ? { bairro: b.bairro, cidade: cidades[0].cidade, uf: cidades[0].uf } : null);
      if (!x || vistos.has(chaveBairro(x))) continue; // sem saber a cidade não grava: nome de bairro se repete entre cidades
      vistos.add(chaveBairro(x)); novos.push(x);
    }
    if (novos.length) { ia.bairros = [...antes, ...novos].slice(0, 12); delete ia.bairros_tanto_faz; iaMudou = true; }
  }
  if (dossie.bairros_tanto_faz && !ia.bairros?.length && !ia.bairros_tanto_faz) { ia.bairros_tanto_faz = 'sim'; iaMudou = true; }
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
const PRIORIDADE = ['perfil_investidor', 'trajetoria', 'caminho', 'tipos_imovel', 'cidades_interesse', 'faixa_capital', 'forma_pagamento',
  'capacidade_mensal', 'compra_para', 'primeiro_lance_prazo', 'experiencia_leilao', 'interesse_veiculos', 'tipo_cidade'];

const TRAJETORIA = {
  nunca_tentou: 'nunca tentou (avatar da Assessoria se quer patrimônio com segurança)',
  tentou_sem_arrematar: 'já tentou e nunca arrematou (avatar do Pronto para Arrematar)',
  arrematou_ruim: 'arrematou e teve problema (avatar do Pronto para Arrematar; Assessoria se não quer passar por isso de novo)',
  ja_arrematou: 'já arrematou e deu certo',
};

/** Texto para a IA: o que já se sabe (não pergunte de novo) e o que falta (em ordem de valor). */
export function resumoParaIa(perfil = {}) {
  const ia = perfil.perfil_ia || {};
  const sabe = [];
  for (const [col, rot] of Object.entries(ROTULO)) {
    const v = perfil[col];
    if (vazio(v)) continue;
    const txt = col === 'cidades_interesse' ? v.map((c) => `${c.cidade}/${c.uf}`).join(', ') : Array.isArray(v) ? v.join(', ') : String(v);
    // O que ela disse DEPOIS na conversa vale mais que o cadastro (29/12: o dono disse 350 mil e a IA seguia com 120 mil).
    const dito = ia.divergencias?.[col];
    sabe.push(vazio(dito) ? `${rot}=${limpo(txt, 120)}` : `${rot}=${limpo(txt, 60)} no cadastro, mas na conversa ela disse ${limpo(String(dito), 120)} (vale o que ela disse)`);
  }
  if (ia.compra_para) sabe.push(`compra para=${ia.compra_para}`);
  if (ia.tipo_cidade) sabe.push(`tipo de cidade=${ia.tipo_cidade}`);
  if (ia.bairros?.length) sabe.push(`bairros de maior interesse=${limpo(ia.bairros.map((b) => `${b.bairro} (${b.cidade}/${b.uf})`).join(', '), 240)}`);
  if (ia.bairros_tanto_faz) sabe.push('bairro=tanto faz');
  if (ia.caminho) sabe.push(`caminho=${ia.caminho === 'aprender' ? 'quer aprender primeiro' : 'quer já arrematar'}`);
  if (ia.trajetoria) sabe.push(`trajetória no leilão=${TRAJETORIA[ia.trajetoria] || ia.trajetoria}`);
  if (ia.motivacao) sabe.push(`o que a trouxe=${ia.motivacao}`);
  if (ia.observacao) sabe.push(`obs=${ia.observacao}`);
  const falta = PRIORIDADE.filter((c) => (c in ROTULO ? vazio(perfil[c]) : !ia[c]))
    .filter((c) => !(c === 'faixa_capital' && !vazio(perfil.capital_disponivel)))
    .map((c) => ROTULO[c] || (c === 'compra_para' ? 'compra para si ou para terceiros' : c === 'caminho' ? 'quer aprender primeiro ou já arrematar' : c === 'trajetoria' ? 'se já tentou arrematar (nunca tentou, tentou e não arrematou, arrematou e teve problema)' : 'tipo de cidade (capital, interior, litoral)'));
  return { sabe, falta };
}
