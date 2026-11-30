/**
 * PREÇO DO M² PONDERADO POR PROXIMIDADE — cálculo DETERMINÍSTICO.
 *
 * ─── POR QUE ESTE ARQUIVO EXISTE (13/08, pedido do dono) ──────────────────────────────────
 * O relatório mercadológico não CALCULAVA o preço do m²: ele PEDIA o número à IA.
 * `consolidado.valorEstimadoImovel` era um campo do JSON que o modelo preenchia seguindo uma
 * instrução em texto, e a única menção a peso no prompt inteiro era um "dê peso menor" para
 * amostras além de 1 km. A regra que o dono descreve — quanto mais perto, maior a influência
 * sobre o preço — não existia em lugar nenhum.
 *
 * O que isso produziu, medido no acervo de Guarulhos em 13/08: a MESMA microrregião precificada
 * entre R$ 4.209 e R$ 7.248/m² dependendo de qual análise se abrisse (72% de amplitude), com o
 * nível 1 (mais perto) saindo MAIS BARATO que o nível 2 em 4 de 8 análises — assinatura de
 * ruído, não de sinal.
 *
 * Agora a IA faz o que ela faz bem (achar e descrever os anúncios) e a CONTA é código: mesma
 * entrada, mesmo número, com a fórmula impressa no `baseCalculo` para o cliente auditar.
 *
 * ─── OS TRÊS DEFEITOS QUE ESTE MÓDULO FECHA ──────────────────────────────────────────────
 * 1. O PRÓPRIO LOTE ENTRAVA COMO COMPARÁVEL DE MERCADO. Caso `bc8a88cf` (Av. José Brumatti,
 *    2856, Guarulhos): a amostra nº 1 do nível 1 era `fonte: "Imóveis de Leilão Caixa"`,
 *    endereço idêntico ao do lote, `valor: 94.815,14` — exatamente o `valor_minimo` do leilão —
 *    a R$ 2.280/m², metade dos anúncios reais em volta. O lance mínimo ancorava para baixo a
 *    avaliação que existe justamente para julgar se esse lance é bom. 6 das 54 análises do
 *    acervo (11%) tinham essa contaminação.
 * 2. AMOSTRA SEM PREÇO CONTAVA COMO AMOSTRA. Um anúncio com `valor: null` e `valorM2: null`
 *    entrava no `totalAmostras`: o cliente lia "nível 1: 2 amostras" quando havia UMA com
 *    preço, e a "média" era um anúncio só.
 * 3. O TETO DE DISTÂNCIA NÃO ERA VERIFICADO. 16% das amostras de nível 1 com distância
 *    preenchida estavam além dos 250 m declarados, e 52 amostras de nível 2 passavam de 1 km,
 *    apesar de o prompt chamar isso de "REGRA DURA — não negocie". Prompt não é trava.
 *
 * ─── A DISTÂNCIA FALTA NA MAIORIA DAS AMOSTRAS ───────────────────────────────────────────
 * 74% das amostras de nível 1 e 68% das de nível 2 vêm SEM `distanciaKm` (a IA não estima
 * sempre). Descartá-las jogaria fora quase todo o acervo; tratá-las como distância 0 daria a
 * elas o peso MÁXIMO, que é o erro oposto e o mais perigoso. A saída é o teto do próprio
 * nível: sem distância, a amostra recebe a distância NOMINAL da sua faixa (nível 1 → 250 m,
 * nível 2 → 1 km). É o pior caso admissível dentro da faixa em que ela foi classificada, então
 * a estimativa erra para o conservador, nunca para o otimista.
 */

import { ehOutraCidade } from '../src/lib/origem-amostras.js';

// Peso por proximidade: 1/(1 + d/250m). Contínuo, sem degrau — um anúncio a 249 m não pode
// valer 3× um a 251 m só porque caiu do outro lado de uma linha.
//   0 m → 1,00 · 250 m → 0,50 · 500 m → 0,33 · 1 km → 0,20 · 2 km → 0,11
export const ESCALA_KM = 0.25;
export function pesoProximidade(distKm) {
  const d = Number(distKm);
  if (!Number.isFinite(d) || d < 0) return null;
  return 1 / (1 + d / ESCALA_KM);
}

// Peso por recência, no MESMO formato que o Índice já usa (`indice_regiao_ponderado`):
// 1/(1 + idade_em_anos). Hoje ≈ 1,00 · 1 ano ≈ 0,50 · 2 anos ≈ 0,33. Nunca zero: uma amostra
// antiga pesa pouco, mas não é descartada — descartar reduziria a base já escassa.
// "recente" e data ausente valem 6 meses (0,67), não zero anos: presumir que um anúncio sem
// data é de hoje seria dar a ele o peso de um dado que não temos.
export function pesoRecencia(data) {
  const s = String(data || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})$/);
  if (!m) return 1 / (1 + 0.5);
  const anos = (Date.now() - Date.UTC(Number(m[1]), Number(m[2]) - 1, 15)) / (365.25 * 86400000);
  return 1 / (1 + Math.max(0, anos));
}

// Anúncio de leilão não é comparável: aqui se projeta por quanto o imóvel será VENDIDO no mercado (dono, 08/11).
// A fonte usa a régua larga. Na descrição, ela erraria: "financiamento Caixa Econômica" e "venda direta com o
// proprietário" são anúncios normais, por isso o texto usa só termos que não aparecem nesses casos.
export const FONTE_LEILAO = /leil[ãa]o|leiloeir|arremat|hasta.?p[uú]bl|pra[cç]a p[uú]blica|preg[aã]o|\bcef\b|caixa\s*econ|aliena[çc]|extrajud|retomad|venda\s*direta|megaleil|zukerman|foreclos/i;
const TEXTO_LEILAO = /leil[aã]o|leiloeir|leil[oõ]es|hasta\s*p[uú]bl|pra[cç]a\s*p[uú]blica|arremata|venda\s*online|desconsiderad|avaliad[oa]\s+em\s+r\$|im[oó]vel\s+retomado/i;
const TEXTO_NAO_E_LEILAO = /n[aã]o\s+(é|e)\s+(de\s+)?leil/i;
// 15/11: agregadores e leiloeiros cujo DOMÍNIO não diz "leilão" (o BidHero trouxe o próprio lote em leilão como
// comparável em Capão da Canoa). Lista pelo host, para não pegar "sold" ou "frazao" no meio de outra palavra.
// 15/11: leeilon (LeeilON — site de leilão; o "leil" do regex não casa com "leeil"; achado por indice_suspeitas()).
const URL_LEILAO = /leil[aã]o|leiloes|leiloeir|caixa\.gov|hasta-publica|arremat|venda-?direta|\/\/(?:www\.)?(?:bidhero|portalzuk|superbid|sold\.superbid|megaleiloes|biasileiloes|frazaoleiloes|pestanaleiloes|sodresantoro|leiloesjudiciais|lancenoleilao|grupolance|resale|imoveiscaixa|vipleiloes|lancejudicial|zukerman|hastavip|d1lance|e-?leiloes|leeilon)\./i;

/** A amostra se declara leilão em algum campo? Aceita a amostra inteira ou só o nome da fonte. */
export function ehAmostraDeLeilao(amostra) {
  if (!amostra) return false;
  const a = typeof amostra === 'string' ? { fonte: amostra } : amostra;
  if (a.ehLeilao === true) return true;
  if (FONTE_LEILAO.test(String(a.fonte || ''))) return true;
  if (URL_LEILAO.test(String(a.url || ''))) return true;
  const texto = `${a.descricao || ''} ${a.titulo || ''}`;
  return TEXTO_LEILAO.test(texto) && !TEXTO_NAO_E_LEILAO.test(texto);
}

const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const numerosDe = (s) => (semAcento(s).match(/\d+/g) || []).map(Number).sort((x, y) => x - y).join(',');
const TEM_UNIDADE = /\b(apto?|apartamento|unidade|bloco|bl|casa|sala|conj|lote)\b\.?\s*\d/;
const nomeDaRua = (s) => semAcento(s).split(/\d/)[0].split(/\s+/).filter((p) => p.length > 3 && !['rua', 'avenida', 'alameda', 'travessa', 'estrada'].includes(p));

// Mesma rua, mesmo número e mesma unidade: é o próprio lote republicado por um portal.
function ehMesmaUnidade(amostra, lote) {
  const a = amostra?.endereco, l = lote?.endereco;
  if (!a || !l || !TEM_UNIDADE.test(semAcento(a)) || !TEM_UNIDADE.test(semAcento(l))) return false;
  if (numerosDe(a) !== numerosDe(l)) return false;
  const ruaLote = new Set(nomeDaRua(l));
  return nomeDaRua(a).some((p) => ruaLote.has(p));
}

// Preço com centavos, na metragem exata do lote e bem abaixo da avaliação: é preço de leilão repassado a portal.
// Anúncio de mercado não pede R$ 96.592,92. Medido em 08/11: 3 casos em 1.076 amostras.
function ehPrecoDeLeilaoRepassado(amostra, lote) {
  const v = Number(amostra?.valor), m2 = Number(amostra?.m2 ?? amostra?.area);
  const areaLote = Number(lote?.area), aval = Number(lote?.valorAvaliacao);
  if (!(v > 0 && m2 > 0 && areaLote > 0 && aval > 0)) return false;
  return Math.abs(v - Math.round(v)) > 0.004 && Math.abs(m2 - areaLote) / areaLote < 0.01 && v < aval * 0.8;
}

/**
 * A amostra é leilão, ou o PRÓPRIO lote disfarçado de anúncio de mercado? Qualquer assinatura basta:
 *   (a) ela se declara leilão na fonte, na URL ou na descrição;
 *   (b) o VALOR bate, ao centavo, com o lance mínimo ou a avaliação do próprio lote;
 *   (c) o endereço traz a mesma unidade do lote (rua, número e apartamento);
 *   (d) preço com centavos, na metragem exata do lote, abaixo de 80% da avaliação.
 *
 * Endereço igual SEM unidade não descarta: outro anúncio no mesmo prédio é o melhor comparável
 * que existe. Caso de 08/11 (ac777832): portais repetiam o apartamento da Caixa, a mesma amostra
 * escapava de (a) e (b), entrava com o maior peso e derrubava o valor do relatório.
 */
export function ehAutoReferencia(amostra, lote) {
  if (!amostra) return false;
  if (ehAmostraDeLeilao(amostra)) return true;
  if (ehMesmaUnidade(amostra, lote) || ehPrecoDeLeilaoRepassado(amostra, lote)) return true;
  const v = Number(amostra.valor);
  if (!Number.isFinite(v) || v <= 0) return false;
  const vmin = Number(lote?.valorMinimo), vaval = Number(lote?.valorAvaliacao);
  return (Number.isFinite(vmin) && vmin > 0 && Math.abs(v - vmin) < 1)
      || (Number.isFinite(vaval) && vaval > 0 && Math.abs(v - vaval) < 1);
}

// O comentário vem da IA e foi escrito ANTES do descarte: dizer ao cliente que há anúncio de leilão
// "contaminando a média" descreve uma conta que não existe. Sai só a frase que fala disso.
const FRASE_DE_LEILAO_NA_AMOSTRA = /(leil[aã]o|venda online|contamin)/i;
export function limparComentarioDeLeilao(comentario) {
  const txt = String(comentario || '');
  if (!/amostra|an[uú]ncio|m[eé]dia|contamin/i.test(txt) || !FRASE_DE_LEILAO_NA_AMOSTRA.test(txt)) return comentario;
  return txt.split(/(?<=[.!?])\s+/).filter((f) => !FRASE_DE_LEILAO_NA_AMOSTRA.test(f)).join(' ').trim();
}

// `3: 2.0` (10/09) — nível 3 é o balde 1km-2km que o prompt já entrega direto (regra do dono,
// 09/09; ver src/lib/niveis-mercado.js). Sem esta entrada, uma amostra de nível 3 SEM
// `distanciaKm` (nominal ausente) cairia no fallback `TETO_KM[2] = 1.0` — mais perto do que o
// pior caso real do seu próprio balde (2km), dando peso MAIOR do que o prompt manda ("PESO
// MENOR na média"). O nível 3 é sempre visto pelo pior caso do SEU raio, igual aos outros dois.
export const TETO_KM = { 1: 0.25, 2: 1.0, 3: 2.0, ampliado: 2.0 };

/**
 * Prepara as amostras de um nível: descarta o que não é comparável e resolve a distância.
 * Devolve `{ usadas, descartadas }` — `descartadas` traz o MOTIVO, porque um descarte
 * silencioso é a mesma família de defeito que este módulo veio corrigir.
 */
// Piso absoluto de R$/m² para VENDA. Nenhuma venda no Brasil sai a R$ 300/m²; um número
// abaixo disso é quase sempre um ALUGUEL classificado como venda. Achado real (13/08, análise
// `ea0f6aa9`): `valor: 3.200` em 40 m² = R$ 80/m² — o aluguel mensal entrou na lista de vendas
// e puxou a média. Teto de R$ 60.000/m² fecha o outro lado (nenhum m² residencial brasileiro
// chega lá; acima disso é erro de leitura, não imóvel de luxo).
const M2_PISO = 300, M2_TETO = 60000;

export function prepararAmostras(vendas, { nivel, lote, tetoKm } = {}) {
  const teto = Number(tetoKm) || TETO_KM[nivel] || TETO_KM[2];
  const nominal = TETO_KM[nivel] || TETO_KM[2];
  const usadas = [], descartadas = [];
  for (const a of (Array.isArray(vendas) ? vendas : [])) {
    if (!a || typeof a !== 'object') continue;
    const valor = Number(a.valor), m2 = Number(a.m2);
    let valorM2 = Number(a.valorM2);
    if (!Number.isFinite(valorM2) || valorM2 <= 0) {
      valorM2 = (Number.isFinite(valor) && valor > 0 && Number.isFinite(m2) && m2 > 0) ? valor / m2 : NaN;
    }
    // (2) Sem preço não é amostra. Sai da conta E da contagem exibida.
    if (!Number.isFinite(valorM2) || valorM2 <= 0) { descartadas.push({ ...a, _motivo: 'sem_preco' }); continue; }
    // (4) Fora de qualquer faixa plausível de VENDA → é aluguel ou erro de leitura.
    if (valorM2 < M2_PISO || valorM2 > M2_TETO) { descartadas.push({ ...a, _motivo: 'nao_e_venda', _valorM2: valorM2 }); continue; }
    // (1) O próprio lote / o próprio leilão.
    if (ehAutoReferencia(a, lote)) { descartadas.push({ ...a, _motivo: 'auto_referencia' }); continue; }
    // (5) Outra CIDADE comprovada no endereço (03/11, caso Peruíbe: anúncios de São Paulo e Bauru com
    // `distanciaKm: 0`). Raio é distância DENTRO da praça; anúncio de outra cidade não é comparável.
    if (lote?.cidade && ehOutraCidade(a, lote.cidade)) { descartadas.push({ ...a, _motivo: 'outra_cidade' }); continue; }
    // Distância: a declarada, ou o teto NOMINAL do nível (ver cabeçalho).
    const dDecl = Number(a.distanciaKm);
    const temDist = Number.isFinite(dDecl) && dDecl >= 0;
    const dist = temDist ? dDecl : nominal;
    // (3) Teto de distância — agora verificado, não só pedido no prompt.
    if (dist > teto + 1e-9) { descartadas.push({ ...a, _motivo: 'fora_do_raio', _distUsada: dist }); continue; }
    usadas.push({ ...a, _valorM2: valorM2, _dist: dist, _distEstimada: !temDist });
  }
  return { usadas, descartadas };
}

/**
 * OUTLIER RELATIVO — descarta o que está fora de [mediana/2,5 ; mediana×2,5].
 *
 * O teto de distância já barra a maior parte da contaminação de outra praça, mas não toda:
 * um bairro nobre pode estar a 900 m e ainda ser outro mercado. Na análise `ea0f6aa9` o nível
 * 2 trazia R$ 13.816/m² e R$ 13.750/m² (Picanço e Jd. Flor da Montanha) ao lado de anúncios a
 * R$ 4.500/m² — e a média saiu em R$ 7.248/m², acima de QUALQUER amostra representativa.
 *
 * A mediana é a âncora certa aqui justamente porque ela não se move com o outlier que estamos
 * tentando achar (a média, sim — seria circular). Só roda com 4+ amostras: com 3 ou menos, a
 * mediana não é confiável e o filtro poderia jogar fora o dado bom.
 */
export function descartarOutliers(usadas, { fator = 2.5, minParaFiltrar = 4, ancora = null, minAncora = 3 } = {}) {
  const xs = (usadas || []).filter(a => Number.isFinite(a?._valorM2));
  if (xs.length < minParaFiltrar) return { usadas: xs, descartadas: [] };
  // ÂNCORA NO PRÓPRIO CONDOMÍNIO (30/11, assessoria Tamboré 2). A mediana de TODAS as amostras é dominada pelo que
  // é mais numeroso — e num imóvel de alto padrão o mais numeroso é a casa comum do entorno. Casa de 710 m² no
  // Fazenda Tamboré Residencial 2: ~25 anúncios de Alphaville a R$ 10–13 mil/m² puxaram a mediana para R$ 12 mil e as
  // QUATRO casas do próprio condomínio (R$ 44–54 mil/m², a 0–100 m) saíram como "discrepantes"; o valor caiu para
  // R$ 9,8 mi (o imóvel foi comprado por R$ 20,5 mi em 2024). Com 3+ amostras no nível 1 (≤ 250 m), o mercado de
  // referência é ELE: a mediana vem dali e o resto da região é julgado contra ela.
  const xsAncora = (ancora || []).filter(a => Number.isFinite(a?._valorM2));
  const ancorado = xsAncora.length >= minAncora;
  const base = ancorado ? xsAncora : xs;
  // Ancorado, o próprio nível 1 não é julgado: ele DEFINE o mercado (a casa menor do condomínio, a R$ 16,7 mil/m²,
  // saía contra a mediana de R$ 44,8 mil e puxava o valor para cima — o mesmo defeito, no sentido contrário).
  const imunes = ancorado ? new Set(xsAncora) : new Set();
  const vals = base.map(a => a._valorM2).sort((x, y) => x - y);
  const mid = Math.floor(vals.length / 2);
  const mediana = vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2;
  if (!(mediana > 0)) return { usadas: xs, descartadas: [] };
  const piso = mediana / fator, tetoV = mediana * fator;
  const ok = [], fora = [];
  for (const a of xs) {
    if (imunes.has(a) || (a._valorM2 >= piso && a._valorM2 <= tetoV)) ok.push(a);
    else fora.push({ ...a, _motivo: 'outlier', _mediana: Math.round(mediana) });
  }
  return { usadas: ok, descartadas: fora };
}

/**
 * Média PONDERADA do R$/m² sobre amostras já preparadas.
 * Peso final = proximidade × recência. Devolve também min/max e a soma dos pesos, que é o que
 * permite fundir os dois níveis depois sem recontar nada.
 */
export function precoM2Ponderado(usadas) {
  const xs = (usadas || []).filter(a => Number.isFinite(a?._valorM2) && a._valorM2 > 0);
  if (!xs.length) return { precoMedioM2: 0, precoMinM2: 0, precoMaxM2: 0, n: 0, somaPesos: 0 };
  let sp = 0, svp = 0;
  for (const a of xs) {
    const p = (pesoProximidade(a._dist) ?? 0) * pesoRecencia(a.data);
    sp += p; svp += p * a._valorM2;
  }
  const vals = xs.map(a => a._valorM2).sort((x, y) => x - y);
  return {
    precoMedioM2: sp > 0 ? Math.round((svp / sp) * 100) / 100 : 0,
    precoMinM2: Math.round(vals[0] * 100) / 100,
    precoMaxM2: Math.round(vals[vals.length - 1] * 100) / 100,
    n: xs.length, somaPesos: sp,
  };
}

/**
 * O número da capa: R$/m² da REGIÃO, fundindo os dois níveis pelos pesos já calculados.
 * Não é a média das duas médias — é a média ponderada de TODAS as amostras, que é o que faz
 * um nível 1 com 2 amostras não empatar com um nível 2 com 20.
 *
 * `minAmostras` (padrão 10, decisão do dono em 13/08 — era 5) é o gatilho de ampliação para
 * 2 km: abaixo disso a base é fina demais e o chamador deve alargar o raio. Devolvemos
 * `precisaAmpliar` em vez de decidir aqui, porque quem tem como buscar mais é o chamador.
 */
export function consolidarM2({ nivel1 = [], nivel2 = [], nivel3 = [], lote = null, ampliado = false, minAmostras = 10 } = {}) {
  const teto1 = ampliado ? TETO_KM.ampliado : TETO_KM[1];
  const teto2 = ampliado ? TETO_KM.ampliado : TETO_KM[2];
  const p1 = prepararAmostras(nivel1, { nivel: 1, lote, tetoKm: teto1 });
  const p2 = prepararAmostras(nivel2, { nivel: 2, lote, tetoKm: teto2 });
  // Nível 3 (10/09) SEMPRE no teto de 2km, dentro ou fora da passada "ampliada" — ele já É o
  // raio ampliado, entregue direto pelo prompt (não precisa da 2ª passada para existir). Achado
  // investigando por que o relatório mostrava "nível 1, nível 2: zero amostras" ao lado de um
  // valor de m² plausível: `avaliarMercado` nunca recebia `nivel3` (a assinatura da função não
  // o declarava, então o argumento já chegava aqui e era descartado em silêncio pelo
  // destructuring) — a régua ficava cega justo no caso em que nível 3 é a ÚNICA fonte real de
  // amostra (nível 1+2 vazios é exatamente a condição que abre nível 3 no prompt).
  const p3 = prepararAmostras(nivel3, { nivel: 3, lote, tetoKm: TETO_KM.ampliado });
  // O outlier é avaliado sobre o CONJUNTO, não por nível: um nível com 2 amostras não tem
  // mediana confiável, e é justamente o nível pequeno que mais sofre com um comparável de
  // outra praça. Depois de filtrado, cada amostra volta para o seu nível de origem.
  const marcados = [
    ...p1.usadas.map(a => ({ ...a, _nivel: 1 })),
    ...p2.usadas.map(a => ({ ...a, _nivel: 2 })),
    ...p3.usadas.map(a => ({ ...a, _nivel: 3 })),
  ];
  const semOutlier = descartarOutliers(marcados, { ancora: marcados.filter(a => a._nivel === 1) });
  const u1 = semOutlier.usadas.filter(a => a._nivel === 1);
  const u2 = semOutlier.usadas.filter(a => a._nivel === 2);
  const u3 = semOutlier.usadas.filter(a => a._nivel === 3);
  const a1 = precoM2Ponderado(u1);
  const a2 = precoM2Ponderado(u2);
  const a3 = precoM2Ponderado(u3);
  const geral = precoM2Ponderado(semOutlier.usadas);
  const descartadas = [...p1.descartadas, ...p2.descartadas, ...p3.descartadas, ...semOutlier.descartadas];
  return {
    nivel1: { ...a1, usadas: u1, descartadas: p1.descartadas },
    nivel2: { ...a2, usadas: u2, descartadas: p2.descartadas },
    nivel3: { ...a3, usadas: u3, descartadas: p3.descartadas },
    consolidado: geral,
    precisaAmpliar: geral.n < minAmostras && !ampliado,
    descartadas,
  };
}

/**
 * PONTO DE ENTRADA — duas passadas, exatamente a regra do dono (13/08):
 *   1ª: níveis estritos (nível 1 ≤ 250 m, nível 2 ≤ 1 km).
 *   2ª: se sobrarem MENOS de 10 amostras válidas, amplia o teto para 2 km e reaproveita as
 *       que tinham sido descartadas por distância — SEM nova busca (custo zero de IA: os
 *       anúncios já vieram na mesma resposta, só estavam fora do corte).
 *
 * Acima de 2 km nada volta, em nenhuma hipótese: é outra praça, e foi assim que uma análise
 * de Guarulhos acabou com comparáveis de bairros a 6 e 7 km, a R$ 13.800/m², inflando a média
 * para R$ 7.248/m² — acima de QUALQUER amostra representativa da vizinhança real.
 *
 * `ampliado` volta no retorno para o relatório poder DIZER que ampliou, que é o que a regra
 * escrita já exigia ("escreva no comentário, com todas as letras").
 */
export function avaliarMercado({ nivel1 = [], nivel2 = [], nivel3 = [], lote = null, minAmostras = 10 } = {}) {
  const estrito = consolidarM2({ nivel1, nivel2, nivel3, lote, ampliado: false, minAmostras });
  if (!estrito.precisaAmpliar) return { ...estrito, ampliado: false, minAmostras };
  const amplo = consolidarM2({ nivel1, nivel2, nivel3, lote, ampliado: true, minAmostras });
  // Só aceita a ampliação se ela REALMENTE trouxe amostra; senão devolve o estrito, para não
  // rotular como "raio ampliado" uma análise que continuou com a mesma base.
  if (amplo.consolidado.n > estrito.consolidado.n) {
    return { ...amplo, ampliado: true, minAmostras, baseFina: amplo.consolidado.n < minAmostras };
  }
  return { ...estrito, ampliado: false, minAmostras, baseFina: true };
}

/** Texto da conta, para o `baseCalculo` — o cliente tem que conseguir refazer no papel. */
export function explicarCalculo({ precoM2, area, unidade = 'm² privativo', n, descartadas = [] }) {
  const brl = (x) => Number(x || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const porMotivo = descartadas.reduce((acc, d) => { acc[d._motivo] = (acc[d._motivo] || 0) + 1; return acc; }, {});
  const notas = [];
  if (porMotivo.auto_referencia) notas.push(`${porMotivo.auto_referencia} por ser o próprio lote/leilão`);
  if (porMotivo.sem_preco) notas.push(`${porMotivo.sem_preco} sem preço publicado`);
  if (porMotivo.fora_do_raio) notas.push(`${porMotivo.fora_do_raio} fora do raio`);
  if (porMotivo.nao_e_venda) notas.push(`${porMotivo.nao_e_venda} fora da faixa de venda (provável aluguel)`);
  if (porMotivo.outlier) notas.push(`${porMotivo.outlier} discrepante da mediana da região`);
  if (porMotivo.outra_cidade) notas.push(`${porMotivo.outra_cidade} de outra cidade`);
  return `R$ ${brl(precoM2)}/${unidade} × ${brl(area)} ${unidade.startsWith('m²') ? 'm²' : ''}`
    + ` = R$ ${brl(precoM2 * area)}. Média de ${n} anúncio(s), ponderada por proximidade`
    + ` (peso 1/(1+d/250m): 0m=1,00 · 250m=0,50 · 1km=0,20) e por recência.`
    + (notas.length ? ` Excluídas: ${notas.join('; ')}.` : '');
}


/**
 * ANÚNCIO INVENTADO — ids em sequência no mesmo portal (30/11, assessoria Tamboré 2).
 *
 * A pesquisa de mercado (IA com busca) devolveu 18 anúncios do Viva Real/Best Ville/Imovelweb/MGF com ids
 * 2666687890, …891, …892, …893 … …912 — vendas E locações. Conferido no navegador: o de 770 m²/R$ 10 mi "não está mais
 * disponível". Portal real não entrega anúncios consecutivos numa busca por bairro; id em escadinha é a assinatura de
 * URL fabricada. O filtro de link morto não pegava: o portal bloqueia o servidor (Cloudflare 403 = "incerto", fica).
 *
 * Regra: id numérico longo (≥ 7 dígitos) extraído da URL; 3+ amostras cujos ids, ordenados, avançam de no máximo
 * `passo` entre vizinhos formam uma escadinha — TODAS saem. Agrupa por id, não por host: a fabricação espalhou a mesma
 * sequência por portais diferentes. Devolve o Set de URLs suspeitas.
 */
export function urlsEmSequencia(amostras, { passo = 30, minimo = 3 } = {}) {
  const ids = [];
  for (const a of amostras || []) {
    const url = String(a?.url || '');
    const m = url.match(/(?:id-|[-_/=])(\d{7,})(?=[/?#._-]|$)/i);
    if (m) ids.push({ id: Number(m[1]), url });
  }
  ids.sort((x, y) => x.id - y.id);
  const suspeitas = new Set();
  let grupo = [];
  const fechar = () => { if (grupo.length >= minimo) grupo.forEach(g => suspeitas.add(g.url)); };
  for (const x of ids) {
    if (grupo.length && x.id - grupo[grupo.length - 1].id > passo) { fechar(); grupo = []; }
    if (!grupo.length || x.id !== grupo[grupo.length - 1].id || x.url !== grupo[grupo.length - 1].url) grupo.push(x);
  }
  fechar();
  return suspeitas;
}
