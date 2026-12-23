// ANÁLISE TÉCNICA (17/12, Aula 4 do PPA7D: "até quanto dá para gastar para deixar o imóvel pronto"). Regras puras, uma base só para o
// servidor (api/gerar-analise.js), o relatório, o PDF, a ficha do imóvel e o Dossiê. Teste: scripts/testes/analise-tecnica.mjs.
//
// Entrada: `doc_fatos.tecnico`, um objeto POR FONTE ({ laudo, documental, matricula, edital }), só com o que o documento
// afirma (api/_doc-extracao.js → extrairTecnicoTexto / normalizarTecnicoIA). O que não consta sai null e a tela escreve
// "não informado": nunca zero, nunca palpite. Nível e prazo são ESTIMATIVA e vêm sempre com a evidência e a premissa.
//
// CUSTO (decisão do dono, 17/12): não estimamos quanto a obra custa. Mostramos o TETO: o máximo que cabe em reforma antes de
// o lucro cair abaixo do piso de 30%. Passou disso, a obra não faz sentido. Sai da mesma conta de margem do relatório.
import { calcularMetricasCenario } from '../utils/calculos.js';

export const NAO_INFORMADO = 'não informado';
export const ORIGEM_REFORMA = 'bidpro';
export const ROTULO_ORIGEM_REFORMA = 'estimativa do BidPro';
export const AVISO_FOTO_ANTIGA = 'Foto antiga é pista, não é prova; confira o estado atual.';

// Prazo conservador da obra em meses, por nível; imóvel acima de `areaGrande` m² usa a segunda coluna. Premissa do BidPro.
export const PRAZO_REFORMA = { areaGrande: 200, 1: [1, 2], 2: [3, 4], 3: [6, 8] };
/** Piso de lucro líquido da casa. Uso próprio não persegue lucro: o piso é a economia frente ao mercado não zerar. */
export const pisoDeLucro = (usoProprio) => (usoProprio ? 0 : 30);

export const NIVEIS = {
  1: { nome: 'Reparos', escopo: 'pintura, limpeza, louças e metais' },
  2: { nome: 'Melhorias', escopo: 'piso, forro, bancadas e esquadrias' },
  3: { nome: 'Reforma pesada', escopo: 'infiltração, estrutura, elétrica, hidráulica, telhado ou obra inacabada' },
};

const FONTES = ['laudo', 'documental', 'edital', 'matricula', 'anuncio']; // `anuncio` (fotos, 23/12) por último: documento manda
const NOME_FONTE = { anuncio: 'anúncio (fotos)', laudo: 'laudo de avaliação', documental: 'relatório documental', edital: 'edital', matricula: 'matrícula' };
const ROTULO_PADRAO = { popular: 'popular', medio: 'médio', medio_alto: 'médio-alto', alto: 'alto' };

/** popular | medio | alto, ou null. O relatório usa rótulos variados ("medio_alto", "alto_luxo", "normal"). */
export function classePadrao(p) {
  const s = String(p || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (!s.trim()) return null;
  if (/medio.?alto/.test(s)) return 'medio_alto'; // o quadro do relatório diz "Médio-alto": a seção usa o mesmo rótulo
  if (/alto|luxo|superior|\bfino\b/.test(s)) return 'alto';
  if (/popular|economic|baixo|simples|proletario|rustico/.test(s)) return 'popular';
  if (/medio|normal/.test(s)) return 'medio';
  return null;
}

const dataDe = (v) => {
  const m = String(v || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3] || 1)));
  return Number.isFinite(d.getTime()) ? d : null;
};
const mesesEntre = (de, ate) => (ate.getUTCFullYear() - de.getUTCFullYear()) * 12 + (ate.getUTCMonth() - de.getUTCMonth())
  - (ate.getUTCDate() < de.getUTCDate() ? 1 : 0);
/** "2024-03-15" → "15/03/2024"; "2024-03" → "03/2024"; ausente → "não informado". */
export function dataOuNaoInformado(v) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
  return m ? `${m[3] ? `${m[3]}/` : ''}${m[2]}/${m[1]}` : NAO_INFORMADO;
}
const reais = (v) => `R$ ${Math.round(v).toLocaleString('pt-BR')}`;

// Régua do texto de conservação. "Regular" e "reparos simples" são estados C a E do critério Heidecke, que os peritos usam:
// há o que trocar, então nível 2. "Reparos importantes" em diante é nível 3.
const RE_N3 = /infiltra|rachadura|trincas?\b|problemas?\s+estrutura|danos?\s+estrutura|estrutura\s+(?:comprometid|abalad|prec[áa]ri)|inacabad|obra\s+(?:paralisad|n[ãa]o\s+conclu)|ru[íi]na|reparos?\s+importantes|prec[áa]ri|p[ée]ssim|\bru(?:im|ins)\b|\bmau\s+estado|insalubr|demoli[çc]|telhado\s+(?:danificad|comprometid|com\s+vazament)|vazament|(?:el[ée]tric|hidr[áa]ulic)[ao]s?\s+(?:comprometid|danificad|antig)/i;
const RE_N2 = /regular|reparos?\s+simples|razo[áa]vel|necessita|desgast|deteriorad|danificad|(?:piso|forro|bancada|esquadria|janela|porta)s?\s+(?:quebrad|solt|trincad|ressecad)/i;
const RE_N1 = /\bnov[oa]\b|[óo]tim|\bbo[am]\b|\bbom\b|excelente|reformad|conservad|pintura|limpeza/i;

/** Nível que um texto de conservação sustenta, ou null quando ele não diz nada útil. */
export function nivelDoTexto(txt) {
  const s = String(txt || '');
  if (!s.trim()) return null;
  // "sem infiltrações", "não há trincas": a negação não é evidência do problema.
  const afirmado = s.replace(/\b(?:sem|n[ãa]o\s+(?:h[áa]|foram?|apresenta|possui|existem?|se\s+verific\w+|constatad\w+)|aus[êe]ncia\s+de|inexist[êe]ncia\s+de)\s[^.;,]{0,70}/gi, ' ');
  if (RE_N3.test(afirmado)) return 3;
  if (RE_N2.test(afirmado)) return 2;
  return RE_N1.test(afirmado) ? 1 : null;
}

const primeiro = (tec, campo) => {
  for (const f of FONTES) {
    const v = tec?.[f]?.[campo];
    if (v !== null && v !== undefined && v !== '') return { valor: v, fonte: tec[f].nomeDoc || NOME_FONTE[f] };
  }
  return null;
};

function idadeDoImovel(tec, hoje) {
  const anoAtual = hoje.getUTCFullYear();
  const explicito = primeiro(tec, 'anoConstrucao');
  if (explicito) return { ano: explicito.valor, anos: Math.max(0, anoAtual - explicito.valor), aproximado: false, fonte: explicito.fonte, texto: `construído em ${explicito.valor}` };
  for (const f of FONTES) {
    const t = tec?.[f];
    if (!(Number(t?.idadeAnos) >= 0) || t?.idadeAnos === null || t?.idadeAnos === undefined) continue;
    const ref = dataDe(t.dataVistoria) || dataDe(t.dataAvaliacao);
    const anos = Number(t.idadeAnos) + (ref ? Math.max(0, Math.floor(mesesEntre(ref, hoje) / 12)) : 0);
    return { ano: ref ? ref.getUTCFullYear() - Number(t.idadeAnos) : null, anos, aproximado: true, fonte: t.nomeDoc || NOME_FONTE[f],
      texto: `idade aparente de ${t.idadeAnos} anos${ref ? ` em ${ref.getUTCFullYear()}` : ' na data do documento'}` };
  }
  // Averbação prova que a construção JÁ existia, não quando foi feita (Porto Velho: habite-se de 2022, idade aparente 15).
  const av = primeiro(tec, 'anoAverbacao');
  if (av) return { ano: null, anoAverbacao: av.valor, anos: Math.max(0, anoAtual - av.valor), aproximado: true, minimo: true, fonte: av.fonte, texto: `construção averbada em ${av.valor}; a obra pode ser mais antiga` };
  return null;
}

/**
 * Monta a análise técnica do lote.
 * @param tecnico   doc_fatos.tecnico
 * @param areaConfirmada true quando a área construída veio de documento/relatório; false = área do anúncio
 * @param laudo     { existe, lido }: distingue "não há laudo" de "há laudo e a leitura falhou"
 */
export function montarAnaliseTecnica({ tecnico = null, tipo = '', areaM2 = null, areaTerrenoM2 = null, areaConfirmada = false,
  padrao = null, fotosCapturaEm = null, temFoto = true, laudo = null, hoje = new Date() } = {}) {
  const tec = tecnico && typeof tecnico === 'object' ? tecnico : {};
  const t = String(tipo || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (/terreno|lote\b|gleba|rural|fazenda|sitio|chacara|vaga|garagem/.test(t)) return null; // não há edificação a avaliar
  const residencial = /casa|apart|sobrado|cobertura|flat|kitnet|studio|residenc/.test(t);

  const idade = idadeDoImovel(tec, hoje);
  const dataAvaliacao = primeiro(tec, 'dataAvaliacao');
  const dataVistoria = primeiro(tec, 'dataVistoria');
  const vistoria = primeiro(tec, 'vistoria'); // interna | parcial | externa
  const conservacao = primeiro(tec, 'conservacao');
  const problemas = [];
  for (const f of FONTES) for (const p of tec?.[f]?.problemas || []) {
    if (p && !problemas.some((x) => x.texto === p)) problemas.push({ texto: p, fonte: tec[f].nomeDoc || NOME_FONTE[f] });
  }

  const padraoRel = classePadrao(padrao);
  const padraoDoc = primeiro(tec, 'padrao');
  const classe = padraoRel || classePadrao(padraoDoc?.valor);
  const area = Number(areaM2) > 0 ? Number(areaM2) : null;
  const avisos = [];
  const evidencias = [];

  // ── Nível ───────────────────────────────────────────────────────────────────────────────────
  const nTexto = conservacao ? nivelDoTexto(conservacao.valor) : null;
  const nProb = problemas.length ? 3 : null;
  const nDoc = Math.max(nTexto || 0, nProb || 0) || null;
  if (conservacao) evidencias.push(`Estado de conservação segundo o ${conservacao.fonte}: "${conservacao.valor}"`.replace('o matrícula', 'a matrícula'));
  for (const p of problemas) evidencias.push(`Indício citado no ${p.fonte}: "${p.texto}"`.replace('no matrícula', 'na matrícula'));
  const viuPorDentro = vistoria?.valor === 'interna';
  let nivel = nDoc, assumido = false;
  if (!nDoc || (!viuPorDentro && nDoc < 3)) {
    const nIdade = !idade ? 2 : idade.anos > 30 ? 3 : idade.anos > 5 || idade.minimo ? 2 : 1;
    nivel = Math.max(nDoc || 0, nIdade);
    assumido = nivel !== nDoc;
    if (idade) evidencias.push(`Idade: ${idade.texto} (${idade.fonte})`);
    if (assumido) {
      const base = [idade ? `idade (${idade.minimo ? 'ao menos ' : idade.aproximado ? 'cerca de ' : ''}${idade.anos} anos)` : 'idade não informada',
        classe ? `padrão ${ROTULO_PADRAO[classe]}` : 'padrão não informado', area ? `${area.toLocaleString('pt-BR')} m²` : 'metragem não informada'].join(', ');
      avisos.push(`Ninguém confirmou o estado do interior nos documentos lidos. Assumimos o cenário mais pesado que faz sentido para este imóvel: ${base}.`);
    } else if (!viuPorDentro) {
      avisos.push(vistoria?.valor === 'parcial' ? 'O perito viu só parte do interior; o que ficou sem vistoria pode encarecer a obra.'
        : vistoria?.valor === 'externa' ? 'A vistoria foi só externa: o interior não foi visto.' : 'O documento não diz se o perito entrou no imóvel.');
    }
  }

  // ── Prazo ───────────────────────────────────────────────────────────────────────────────────
  // Casa com a área do anúncio igual à do terreno: não serve de área construída (nem para o teto por m²).
  const areaSuspeita = !!area && !/apart|cobertura|flat|kitnet|studio/.test(t) && !areaConfirmada
    && Number(areaTerrenoM2) > 0 && Math.abs(area - Number(areaTerrenoM2)) / area < 0.02;
  if (areaSuspeita) avisos.push('A metragem do anúncio parece ser a do terreno. Confirme a área construída.');
  else if (area && !areaConfirmada) avisos.push('A metragem é a do anúncio; confirme na matrícula antes de pedir orçamento.');
  const prazoMeses = residencial && area && !areaSuspeita ? PRAZO_REFORMA[nivel][area > PRAZO_REFORMA.areaGrande ? 1 : 0] : null;

  // ── Datas e avisos ──────────────────────────────────────────────────────────────────────────
  const fotoLaudo = tec.laudo?.temFotos ? (tec.laudo.dataAvaliacao || tec.laudo.dataVistoria || null) : null;
  const velha = (v) => { const d = dataDe(v); return !!d && mesesEntre(d, hoje) >= 12; };
  const captura = temFoto ? String(fotosCapturaEm || '').slice(0, 10) || null : null;
  const avaliacaoAntiga = velha(dataAvaliacao?.valor) || velha(dataVistoria?.valor);
  const fotosAntigas = velha(captura) || velha(fotoLaudo);
  if (avaliacaoAntiga) avisos.push('A avaliação ou a vistoria tem mais de 12 meses.');
  if (avaliacaoAntiga || fotosAntigas) avisos.push(AVISO_FOTO_ANTIGA);
  if (laudo?.existe && !laudo.lido) avisos.push('Há um laudo anexado que o sistema não conseguiu ler. Abra o documento: ele pode trazer idade, vistoria e estado de conservação.');

  const motivosProf = [];
  if (problemas.length) motivosProf.push('há indício de problema construtivo nos documentos');
  if (nivel === 3) motivosProf.push(assumido ? 'o cenário assumido é de reforma pesada' : 'o nível estimado é de reforma pesada');

  return {
    versao: 1,
    idade, areaM2: area, areaConfirmada: !!areaConfirmada,
    padrao: classe, padraoFonte: padraoRel ? 'relatório de mercado' : classe ? padraoDoc.fonte : null,
    dataAvaliacao, dataVistoria, vistoria, conservacao, problemas,
    fotos: { captura, laudo: fotoLaudo },
    nivel, nivelNome: NIVEIS[nivel].nome, nivelEscopo: NIVEIS[nivel].escopo, nivelAssumido: assumido, evidencias,
    areaSuspeita, prazoMeses,
    teto: null, // preenchido por quem tem a conta de margem (servidor, tela, PDF): ver tetoDeReforma
    profissional: { chamar: motivosProf.length > 0, motivos: motivosProf },
    avisos,
  };
}

// O ano diz COMO foi obtido: idade aparente é a do desgaste, não a da obra; averbação só prova que a obra já existia.
function anoDeConstrucao(i) {
  if (!i) return NAO_INFORMADO;
  if (i.ano && !i.aproximado) return `${i.ano} (${i.fonte})`;
  if (i.ano) return `por volta de ${i.ano}, estimado pela idade aparente; a obra pode ser de outro ano (${i.fonte})`;
  if (i.anoAverbacao) return `${i.anoAverbacao} ou antes, ano da averbação da construção (${i.fonte})`;
  return NAO_INFORMADO;
}

/** Pares [rótulo, valor] para tela, PDF e Dossiê: um texto só em todos os lugares. */
export function linhasAnaliseTecnica(a, teto = a?.teto) {
  if (!a) return [];
  const VIST = { interna: 'interna (o perito entrou no imóvel)', parcial: 'parcial (o perito viu só parte do interior)', externa: 'só externa' };
  const comFonte = (x, f = (v) => v) => (x ? `${f(x.valor)} (${x.fonte})` : NAO_INFORMADO);
  const fotos = [a.fotos?.captura && `anúncio capturado em ${dataOuNaoInformado(a.fotos.captura)}`, a.fotos?.laudo && `laudo de ${dataOuNaoInformado(a.fotos.laudo)}`].filter(Boolean);
  return [
    ['Idade', a.idade ? `${a.idade.minimo ? 'ao menos ' : a.idade.aproximado ? 'cerca de ' : ''}${a.idade.anos} anos: ${a.idade.texto} (${a.idade.fonte})` : NAO_INFORMADO],
    ['Ano de construção', anoDeConstrucao(a.idade)],
    ['Metragem construída', a.areaM2 ? `${a.areaM2.toLocaleString('pt-BR')} m²${a.areaConfirmada ? '' : ' (do anúncio)'}` : NAO_INFORMADO],
    ['Padrão', a.padrao ? `${ROTULO_PADRAO[a.padrao]} (${a.padraoFonte})` : NAO_INFORMADO],
    ['Data da avaliação', comFonte(a.dataAvaliacao, dataOuNaoInformado)],
    ['Data da vistoria', comFonte(a.dataVistoria, dataOuNaoInformado)],
    ['Tipo de vistoria', comFonte(a.vistoria, (v) => VIST[v] || v)],
    ['Estado de conservação', a.conservacao ? `"${a.conservacao.valor}" (${a.conservacao.fonte})` : NAO_INFORMADO],
    ['Data das fotos', fotos.length ? fotos.join('; ') : NAO_INFORMADO],
    ['Nível de intervenção', `${a.nivel}, ${a.nivelNome.toLowerCase()} (${a.nivelEscopo})${a.nivelAssumido ? ', assumido' : ''}`],
    ['Teto de reforma', textoTeto(teto, a.areaSuspeita ? null : a.areaM2)],
    ['Prazo da obra', a.prazoMeses ? `${a.prazoMeses} ${a.prazoMeses === 1 ? 'mês' : 'meses'}` : NAO_INFORMADO],
    ['Precisa de profissional', a.profissional.chamar ? `Sim: ${a.profissional.motivos.join(' e ')}` : 'Sem indício nos dados lidos; a visita decide'],
  ];
}

/**
 * Maior valor R para o qual `atinge(R)` ainda é verdadeiro (a margem só cai quando a reforma sobe), em centenas, para baixo:
 * o teto não pode passar do limite. null quando nem sem reforma a conta fecha.
 */
export function maiorReforma(atinge, limite) {
  if (!atinge(0)) return null;
  let lo = 0, hi = Number(limite) || 0;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (atinge(mid)) lo = mid; else hi = mid; }
  return Math.floor((lo + 0.01) / 100) * 100;
}

/**
 * TETO DE REFORMA: até quanto investir na obra sem o retorno cair abaixo do piso, no lance e na forma de pagamento da conta.
 * `d` = formulário da viabilidade. Sem valor de mercado ou sem lance não há conta: devolve null (a tela diz "não informado").
 */
export function tetoDeReforma(d, isAVista) {
  const lance = Number(d?.valorArrematacao) || 0, mercado = Number(d?.valorMercado) || 0;
  if (!(lance > 0) || !(mercado > 0)) return null;
  const usoProprio = d.objetivoCompra === 'uso_proprio', piso = pisoDeLucro(usoProprio);
  const roi = (r) => calcularMetricasCenario({ ...d, manutencaoEstimada: r }, lance, isAVista).roi;
  const valor = maiorReforma((r) => roi(r) >= piso, mercado);
  return { valor: valor || 0, cabe: valor !== null && valor > 0, piso, usoProprio, lance, mercado, retornoSemReforma: roi(0), reformaNaConta: Number(d.manutencaoEstimada) || 0 };
}

const pct = (v) => `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
function textoTeto(t, area) {
  if (!t) return `${NAO_INFORMADO}. Depende do valor de mercado e do lance: gere o relatório mercadológico`;
  if (!t.cabe) return t.usoProprio ? 'não cabe reforma: o custo total já alcança o valor de mercado'
    : `não cabe reforma: mesmo sem obra o retorno é de ${pct(t.retornoSemReforma)}, sem folga acima do piso de ${t.piso}%`;
  return `até ${reais(t.valor)}${area > 0 ? ` (${reais(t.valor / area)} por m²)` : ''}`;
}

/** O que o teto quer dizer e, quando há reforma na conta, se ela passou dele. */
export function explicacaoTeto(t) {
  if (!t) return '';
  const base = `Conta com lance de ${reais(t.lance)} e valor de mercado de ${reais(t.mercado)}`;
  if (!t.cabe) return `${base}. Só um lance menor abre espaço para obra.`;
  const limite = t.usoProprio ? 'a economia frente ao mercado acaba' : `o lucro líquido fica abaixo de ${t.piso}%`;
  const situacao = t.reformaNaConta > t.valor ? ` A reforma que está na conta (${reais(t.reformaNaConta)}) passa do teto: assim a obra não faz sentido.`
    : t.reformaNaConta > 0 ? ` A reforma que está na conta é de ${reais(t.reformaNaConta)}; ainda cabem ${reais(t.valor - t.reformaNaConta)}.`
      : ` A conta do relatório ainda não tem reforma (retorno de ${pct(t.retornoSemReforma)}): informe o orçamento para ver o retorno real.`;
  return `${base}. Acima do teto ${limite} e a obra não faz sentido. Lance maior diminui o teto. Não é o custo da obra: compare com o orçamento de um profissional.${situacao}`;
}

/** Prazo da obra no formulário. Devolve só o que muda, ou null. O que o cliente digitou nunca é trocado. */
export function preencherPrazoReforma(d, a) {
  if (!d || !a?.prazoMeses) return null;
  // 3 meses é o padrão do formulário (VAZIO), não escolha de ninguém.
  const livre = d.origemPrazoReforma === ORIGEM_REFORMA || (!d.origemPrazoReforma && [0, 3].includes(Number(d.prazoReformaMeses) || 0));
  if (!livre || (Number(d.prazoReformaMeses) === a.prazoMeses && d.origemPrazoReforma)) return null;
  return { prazoReformaMeses: a.prazoMeses, origemPrazoReforma: ORIGEM_REFORMA };
}

/** Análise a partir da LINHA do lote (ficha e Dossiê), sem relatório gerado. `row` em snake_case, como no banco. */
export function analiseTecnicaDoLote(row, hoje = new Date()) {
  if (!row) return null;
  const mat = row.doc_fatos?.matricula || {};
  const areaDoc = Number(mat.areaPrivativaM2) || Number(row.ficha_juridica?.areaPrivativaM2) || 0;
  return montarAnaliseTecnica({
    tecnico: row.doc_fatos?.tecnico, tipo: row.tipo, areaM2: areaDoc || row.area_m2, areaTerrenoM2: mat.areaTerrenoM2, areaConfirmada: areaDoc > 0,
    fotosCapturaEm: row.criado_em, temFoto: !!row.link_foto || (Array.isArray(row.fotos) && row.fotos.length > 0), hoje,
  });
}
