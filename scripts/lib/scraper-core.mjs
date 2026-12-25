/**
 * Núcleo de scraping — EXTRATORES compartilhados pelos coletores.
 * ────────────────────────────────────────────────────────────────────────────
 * Componentes:
 *  1. extrairGenerico()  — extrator heurístico (schema.org, og:tags, padrões)
 *  2. extrairComIA()     — fallback Claude quando a heurística falha
 *  3. checarQualidade()  — valida campos-base (matrícula/foto/valor/descrição)
 *  4. chaveDedup()       — chave de deduplicação entre fontes
 *
 * A camada de PROXY saiu daqui em 12/08 (ver a nota logo abaixo): quem controla
 * acesso pago e custo é `api/_brightdata.js`.
 */

// Descrição/metragem do imóvel: definidas em `api/_texto-imovel.js` porque o enriquecedor
// sob demanda (api/) também as usa. A direção scripts → api é a convenção do repo.
import { extrairDescricaoDoCorpo, extrairAreaM2, decodificarEntidades } from '../../api/_texto-imovel.js';
import { nomeiaUmDocumento } from '../../api/_doc-scan.js';
import { iaTexto } from '../../api/_claude.js';
import { fotoDeHtml, RE_IMG_DESCARTA } from './dom-parse-util.mjs';

// ── Configuração via variáveis de ambiente ──────────────────────────────────
const CLAUDE_KEY       = process.env.CLAUDE_KEY || '';

// ── 1. CAMADA DE PROXY: NÃO MORA MAIS AQUI ──────────────────────────────────
// Havia aqui um `fetchViaProxy()` com limitador de cota mensal, contador persistido
// em `proxy_uso` e alerta de custo em 80%/100%. Removido em 12/08 por ser uma REDE DE
// PROTEÇÃO QUE NÃO PROTEGIA — e esse é o ponto, não a limpeza:
//
//   · a tabela `proxy_uso` NUNCA existiu no banco. `carregarUso` fazia
//     `const { data } = await supabase.from('proxy_uso')…` sem checar `error`, então lia
//     zero a cada execução; `dentroDoLimite()` respondia "pode gastar" sempre; e o
//     `flushUso` gravava no vazio. Os alertas de 80% e 100% nunca poderiam disparar.
//   · nenhum scraper importava essas funções (os cinco importam só os extratores),
//     então o teto não segurava nada de verdade — mas quem lesse o arquivo concluiria
//     que o gasto de proxy estava limitado e monitorado.
//
// O controle de custo REAL vive em `api/_brightdata.js`: reserva atômica no banco antes
// do fetch (`registrar_uso_brightdata`), sub-cota por propósito, e `ErroBrightData` com
// `semCota` para o chamador distinguir "o orçamento disse não" de "a fonte não tem nada".
// É esse que o ritual de abertura do CLAUDE.md audita toda sessão.

// ── 2. EXTRATOR HEURÍSTICO ──────────────────────────────────────────────────
const _abs = (href, base) => {
  if (!href) return null;
  try { return new URL(href, base).href; } catch { return href; }
};

/** Normaliza data para 'YYYY-MM-DD'. Aceita ISO ou 'DD/MM/YYYY'. */
export function normalizarData(s) {
  if (!s) return null;
  const dmy = String(s).match(/(\d{2})\/(\d{2})\/(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const iso = String(s).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return null;
}

/** Procura a data do leilão priorizando proximidade de palavras-âncora. */
export function extrairData(html) {
  if (!html) return null;
  // DECODIFICA ANTES DE PROCURAR A ÂNCORA (18/08). Sem isto, um site que publica
  // `Leil&atilde;o` ou `pra&ccedil;a` — forma comum em página salva em ISO — não casa com
  // NENHUMA das palavras-âncora, e a função cai no fallback "primeira data futura do texto",
  // que num portal de leilão costuma ser data de cadastro ou de outro lote. O resultado é uma
  // data ERRADA gravada com cara de certa, sem erro em lugar nenhum. É a mesma forma que
  // escondeu o lance da PECINI (`1&ordm; Leil&atilde;o`), aqui na biblioteca que serve
  // RJ, GESTAO, PECINI, SOLEON, SATO e o coletor canônico.
  const texto = decodificarEntidades(html.replace(/<[^>]+>/g, ' '));
  // Prioriza datas próximas de "leilão", "praça", "data" — evita pegar data de cadastro
  const ancora = texto.match(/(?:leil[ãa]o|pra[çc]a|encerr|data\s+do\s+leil)[^\d]{0,40}(\d{2}\/\d{2}\/\d{4})/i);
  if (ancora) return normalizarData(ancora[1]);
  // Fallback: primeira data futura plausível no texto — MENOS as datas de DOCUMENTO (11/11, Cravo
  // 12732): a página dizia "matrícula do imóvel expedida em 14/10/2027" (ano errado do leiloeiro) e
  // essa virou a data do leilão, contra "Leilão: 21/01/2027" publicado no resumo. Data que o texto
  // ancora como emissão, apuração, assinatura, vencimento de débito ou prazo NUNCA é data de pregão.
  const RE_DATA_DE_DOCUMENTO = /(expedid|emitid|apurad|assinad|gerad|publicad|registrad|averbad|vencid|vencimento|atualizad|calculad|consulta|certid|protocol|at[ée]\s*$|desde\s*$|em\s+aberto)[^\d]{0,30}$/i;
  for (const m of texto.matchAll(/(\d{2}\/\d{2}\/\d{4})/g)) {
    const antes = texto.slice(Math.max(0, m.index - 45), m.index);
    if (RE_DATA_DE_DOCUMENTO.test(antes)) continue;
    const iso = normalizarData(m[1]);
    if (iso && iso >= new Date().toISOString().slice(0, 10)) return iso;
  }
  return null;
}

/** Extrai campos de uma página de detalhe usando padrões comuns. */
export function extrairGenerico(html, urlBase) {
  if (!html) return null;
  const out = { titulo: null, valor_minimo: 0, valor_avaliacao: 0, link_foto: null,
                link_edital: null, link_matricula: null, descricao: null, numero_matricula: null,
                data_leilao: null };

  // schema.org / Open Graph (mais confiável)
  // 29/11 (#371): a aspa que FECHA tem de ser a mesma que abriu. `content="SANTA BARBARA D'OESTE/SP …"` parava no
  // apóstrofo e o título dos lotes CAIXA da PW ficava "SANTA BARBARA D" / "ALVORADA D" (e o lote sem cidade/UF).
  const og = (p) => { const m = html.match(new RegExp(`<meta[^>]+property=["']og:${p}["'][^>]+content=(["'])([\\s\\S]*?)\\1`, 'i')); return m && m[2] ? decodificarEntidades(m[2]) : undefined; };
  const jsonLd = (() => {
    const m = html.match(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i);
    if (!m) return null;
    try { return JSON.parse(m[1].trim()); } catch { return null; }
  })();

  out.titulo = (jsonLd?.name) || og('title') ||
    (() => { const h = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1];
              return h ? decodificarEntidades(h.replace(/<[^>]+>/g, '')).trim() : null; })() || null;

  // FALLBACK <img> (10/09, revisão geral de fotos/anexos): schema.org/og:image cobre bem os
  // sites que os publicam — mas quando faltam (medido: RJLEILOES 4% foto, mesmo com 100% doc/
  // descrição — o resto da ficha vem de rótulo no corpo, só a foto dependia só disto), a
  // página fica sem foto mesmo tendo imagem real no HTML. `fotoDeHtml` (dom-parse-util.mjs,
  // mesmo filtro anti-chrome do fix da família `dom`) só entra quando os dois métodos
  // primários não acharam nada — nunca substitui um og:image/JSON-LD que já funcionava.
  // GUARD (17/09): o og:image também pode ser a LOGO do site, não a foto do lote — achado no
  // LEFFA (LeilãoPro), onde a página sem foto própria cai no og:image padrão do template
  // (`.../logo_face.png`), igual pra TODO lote sem foto (11 de 15 lotes ativos com a MESMA
  // url). Como o og:image nunca passava pelo filtro anti-chrome (só `fotoDeHtml` passava),
  // a logo entrava disfarçada de foto real. Mesmo léxico (`RE_IMG_DESCARTA`) agora filtra
  // o og:image/JSON-LD também, e cai pro fallback `fotoDeHtml` quando bate.
  const fotoMeta = _abs((jsonLd?.image?.url || jsonLd?.image || og('image')), urlBase);
  out.link_foto = (fotoMeta && !RE_IMG_DESCARTA.test(fotoMeta)) ? fotoMeta : fotoDeHtml(html, urlBase);

  // valores: "R$ 123.456,78"
  const valores = [...html.matchAll(/R\$\s*([\d.]+,\d{2})/g)].map(m => parseFloat(m[1].replace(/\./g, '').replace(',', '.')));
  if (valores.length) {
    out.valor_minimo = Math.min(...valores.filter(v => v > 0)) || 0;
    out.valor_avaliacao = Math.max(...valores) || 0;
  }

  // links de documentos por contexto (texto âncora ou href)
  for (const m of html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1];
    const txt = decodificarEntidades((m[2] || '').replace(/<[^>]+>/g, '')).toLowerCase();
    const low = href.toLowerCase();
    const abs = _abs(href, urlBase);
    // O LINK PRECISA NOMEAR UM DOCUMENTO (18/08). Uma âncora rotulada "Matrícula" cujo href é
    // a ROTA que serve os arquivos (`/preview/`, sem o nome do arquivo) virava `link_matricula`
    // NOT NULL: a ficha anunciava "matrícula disponível" e entregava uma pasta vazia. Consertado
    // ontem em `api/_doc-scan.js` e no scraper da PECINI; esta cópia na biblioteca compartilhada
    // tinha ficado para trás, e é a que atende RJ, GESTAO, SOLEON, SATO e o coletor canônico.
    if (!abs || !nomeiaUmDocumento(abs)) continue;
    if (!out.link_edital && (txt.includes('edital') || low.includes('edital'))) out.link_edital = abs;
    if (!out.link_matricula && (txt.includes('matr') || low.includes('matricula'))) out.link_matricula = abs;
  }

  // número da matrícula no corpo: "Matrícula nº 12.345"
  // DECODIFICA ANTES DE CASAR (17/09): esta linha ainda buscava em `html` cru — a mesma
  // entidade não decodificada que já mordeu rótulo de anexo e valor de lance (comentários
  // acima, 17/08) também escondia a matrícula: um site que escreve "Matr&iacute;cula" nunca
  // batia com /matr[ií]cula/, e "Matrícula Imobiliária nº X" saía com numero_matricula nulo
  // mesmo o número estando na página (achado no PECINI, lote 10645: matrícula 4.948 visível
  // na ficha, campo gravado como null).
  const mat = decodificarEntidades(html).match(/matr[ií]cula[^\d]{0,30}(\d[\d.\-\/]{2,})/i);
  if (mat) out.numero_matricula = mat[1];

  // data do leilão/praça: "leilão ... 12/07/2026" ou "1ª praça: 12/07/2026"
  out.data_leilao = jsonLd?.startDate ? normalizarData(jsonLd.startDate) : extrairData(html);

  // ─── DESCRIÇÃO: O CORPO ANTES DA META TAG (17/08) ────────────────────────────────────────
  // Até hoje esta linha lia SOMENTE meta tags (og:description → JSON-LD → meta name). Meta
  // description é, por definição, o texto de SEO do SITE — normalmente o mesmo em todas as
  // páginas. Resultado medido no acervo: fora da CEF, a `descricao` do lote é o título e nada
  // mais (SUPERBID 1.492/1.494 · PESTANA 1.029/1.029 · LJUD 981/981 · BIASI 472/472 · ZUK
  // 420/420), e na PECINI vinha literalmente "Pecini Leilões, especialistas em leilões
  // judiciais e extrajudiciais" — a assinatura de marketing, no lugar do imóvel.
  //
  // O custo disso não é estético: a METRAGEM mora no corpo. São 2.227 lotes ativos sem área,
  // 495 sem nem matrícula de onde tirá-la. O dono lê "200 m² construídos" no site do leiloeiro
  // e o nosso relatório imprime "ÁREA NÃO INFORMADA".
  //
  // A correção é CONSERVADORA de propósito, porque esta função é compartilhada por PECINI,
  // GESTAOLEILOES, RJ, SOLEON (CALIL/VEGAS/TORRES3) e SATO: o corpo só substitui a meta tag
  // quando é COMPROVADAMENTE melhor — tem vocabulário de imóvel e é mais informativo. Sem
  // candidato bom, o comportamento antigo vale integralmente. Trocar às cegas arriscaria
  // regredir cinco coletores de uma vez para consertar um.
  const metaDesc = og('description') || jsonLd?.description ||
    (html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) || [])[1] || null;
  const corpoDesc = extrairDescricaoDoCorpo(html);
  out.descricao = corpoDesc || metaDesc || null;

  return out;
}

// Reexporta para os coletores que já importam daqui — a definição é uma só.
export { extrairDescricaoDoCorpo, extrairAreaM2 };

/** Extrai URLs de páginas de detalhe a partir de uma página de listagem. */
export function extrairLinksListagem(html, urlBase) {
  if (!html) return [];
  const padrao = /\/(lote|imovel|im[oó]vel|leilao|leil[ãa]o|produto|item|lot)[\/-]?[\w\-]*\d/i;
  const urls = new Set();
  for (const m of html.matchAll(/<a[^>]+href=["']([^"']+)["']/gi)) {
    const href = m[1];
    if (!padrao.test(href)) continue;
    const abs = _abs(href, urlBase);
    if (abs) urls.add(abs.split('#')[0]);
  }
  return [...urls];
}

// ── 3. FALLBACK COM IA (Claude) ─────────────────────────────────────────────
/** Usa Claude para extrair campos quando a heurística falha. Custa ~US$ 0,005-0,012/página. */
export async function extrairComIA(html, url) {
  if (!html || !(CLAUDE_KEY || process.env.GEMINI_API_KEY)) return null;
  // Reduz o HTML para baixar custo de tokens (remove script/style/svg)
  const limpo = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 18000);

  const prompt = `Extraia os dados deste imóvel de leilão do HTML abaixo. Responda APENAS com JSON válido, sem texto extra, no formato:
{"titulo":string|null,"valor_minimo":number,"valor_avaliacao":number,"link_foto":string|null,"link_edital":string|null,"link_matricula":string|null,"numero_matricula":string|null,"descricao":string|null,"data_leilao":"YYYY-MM-DD"|null}
A data do leilão é o campo mais importante: procure por "leilão", "praça", "data" e converta para YYYY-MM-DD.
URL base para resolver links relativos: ${url}
HTML:\n${limpo}`;

  try {
    // Claude primeiro, Gemini de reserva (iaTexto) — a extração não para se uma IA cair.
    const ia = await iaTexto({ prompt, maxTokens: 600, timeoutMs: 60000, primario: 'claude' });
    const txt = ia?.texto || '';
    const jm = txt.match(/\{[\s\S]*\}/);
    if (!jm) return null;
    const parsed = JSON.parse(jm[0]);
    if (parsed.link_foto)      parsed.link_foto = _abs(parsed.link_foto, url);
    if (parsed.link_edital)    parsed.link_edital = _abs(parsed.link_edital, url);
    if (parsed.link_matricula) parsed.link_matricula = _abs(parsed.link_matricula, url);
    if (parsed.data_leilao)    parsed.data_leilao = normalizarData(parsed.data_leilao);
    return parsed;
  } catch (e) { console.error("[scraper-core] extração por IA:", e?.message || e); return null; }
}

// ── 4. CHECAGEM DE QUALIDADE ────────────────────────────────────────────────
/**
 * Valida os campos obrigatórios. Sem DATA o imóvel é DESCARTADO (descartar=true) —
 * sem data não há análise nem agendamento de refresh.
 * Modo estrito (padrão): exige data + valor + foto + edital + matrícula.
 * Retorna { ok, faltando:[], descartar }.
 */
// Só as praças datadas clássicas (1ª/2ª) exigem data. Qualquer outra modalidade
// — venda direta, venda online, licitação, praça única, nome desconhecido —
// aparece sem exigir data (não descartamos por causa do nome da praça).
export function modalidadeExigeData(modalidade) {
  return modalidade === 'primeiro_leilao' || modalidade === 'segundo_leilao';
}

// ─── FRAÇÃO IDEAL NÃO ENTRA NO ACERVO (decisão do dono, 17/08) ──────────────
// "Frações ideais não são interessantes. Pode excluir."
//
// POR QUE VIVE AQUI E NÃO EM CADA COLETOR. A regra JÁ EXISTIA — `scraper-sato.mjs`
// exclui `parte ideal` no seu `RE_EXCLUIR` e o comentário lá a chama de "padrão do
// repo". Só que ela morava dentro de UM scraper: os outros nunca souberam dela, e
// **120 lotes ativos** de parte/fração ideal entraram por eles. Cem estavam
// classificados como imóvel INTEIRO e 57 com área preenchida, então o R$/m² da
// análise rodava sobre o bem todo enquanto o cliente compraria uma fração.
// Regra que vive em comentário de um arquivo não é regra — é intenção. Movida para o
// portão por onde TODOS os coletores passam, e registrada em `regra_negocio`
// (migration fracao_ideal_fora_do_acervo.sql) para a auditoria vigiar.
//
// Comprar 50% indiviso é outro negócio: vira-se condômino de um desconhecido, sem
// ocupar nem vender livremente, dependendo de ação de extinção de condomínio. Um
// relatório que projeta a revenda do bem inteiro sobre isso não está otimista, está
// errado — e o parecer sai dizendo "operação viável, vale avançar".
//
// `nua-propriedade` e `direito creditório` entram pela mesma porta e pela mesma razão
// (não se compra o imóvel, compra-se um direito sobre ele), espelhando o Sato.
export const RE_FRACAO_IDEAL = /\b(parte\s+ideal|fra[çc][ãa]o\s+ideal|fra[çc][õo]es\s+ideais|direito[s]?\s+credit[óo]rio|nua[\s-]propriedade)\b/i;

// A CLÁUSULA QUE DESCREVE UM APARTAMENTO NÃO É A FATIA QUE SE VENDE (28/08). Toda matrícula
// de unidade em condomínio traz, por forma cartorial, "e a fração ideal de 1,79088% no
// terreno e demais coisas comuns do condomínio" — o apartamento é vendido INTEIRO e essa
// fração é só como o registro descreve a cota de terreno que acompanha a unidade. Existe em
// todo apartamento do país.
//
// O efeito era PERVERSO: quanto melhor a ficha (enriquecida com o texto da matrícula), maior
// a chance de o lote ser barrado — sumia justamente o acervo mais bem documentado, e em
// silêncio, porque o lote só fica `ativo=false` por trigger, sem erro em lugar nenhum.
// Achado no apartamento de Vila Galvão/Guarulhos cujo relatório o dono gerou em 28/08.
//
// A ÂNCORA É O CONTEXTO DE CONDOMÍNIO, NÃO A PREPOSIÇÃO. A primeira tentativa exigia "no/do
// terreno" e deixava barrados dois apartamentos inteiros que escrevem "fração ideal de
// 0,05015% SOBRE o terreno e áreas comuns" — a mesma cláusula com outra preposição. Isso só
// apareceu porque a regra foi testada contra 25 textos REAIS do acervo, e não contra
// exemplos imaginados. O que de fato separa os dois casos é o entorno: a cláusula cartorial
// de unidade autônoma sempre vem cercada de condomínio / área privativa / área útil / áreas
// comuns; a venda de uma fatia de terreno nu não traz nada disso.
//
// MEDIDO: dos 399 lotes barrados, 367 seguem barrados e 32 foram liberados (25 apartamentos,
// 4 casas, 2 comerciais, 1 imóvel). ZERO lote com termo de fatia — no título ou no texto — escapou.
// A cláusula cartorial escreve o número dos DOIS lados da âncora — as duas ordens
// apareceram ao testar contra 120 textos reais:
//   "fração ideal de 1,79088% no terreno"          (número ANTES)
//   "fração ideal no terreno de 0,31413500%"       (número DEPOIS)
//   "fração ideal de 561/100.000 sobre o terreno"  (fração com barra)
const RE_CLAUSULA_NUM_ANTES = /fra[çc][ãa]o\s+ideal\s+de\s+[0-9][0-9./,]*\s*%?\s*(no|do|na|da|nas|das|em|sobre)\s+(o\s+|a\s+|os\s+|as\s+)?([áa]rea|terreno|solo)/i;
const RE_CLAUSULA_NUM_DEPOIS = /fra[çc][ãa]o\s+ideal\s+(de\s+|do\s+|no\s+|na\s+|em\s+|sobre\s+)?(o\s+|a\s+)?(terreno|solo|[áa]rea\s+comum)\s*(condominial\s*)?(e\s+[^,;.]{0,40})?\s*(de\s+|em\s+)?[0-9]/i;
// 3ª ORDEM (27/09, Sublime): "correspondendo NO TERRENO uma fração ideal de 0,004130 ou 0,4130%"
// — o terreno vem ANTES da âncora. Apartamento inteiro (lote 3427, área privativa 86,41 m²) saía
// barrado. Medido antes de aplicar: dos 521 lotes barrados no acervo, 0 são liberados por esta
// ordem (só os do Sublime, que nem chegavam ao banco). Espelhado em fracao_ideal_barrada().
const RE_CLAUSULA_TERRENO_ANTES = /(no|do|ao)\s+(terreno|solo)\s+(uma\s+|a\s+)?fra[çc][ãa]o\s+ideal\s+de\s+[0-9]/i;
const RE_CONTEXTO_CONDOMINIO = /(condom[íi]nio|[áa]rea\s+privativa|[áa]rea\s+[úu]til|[áa]rea\s+real|unidade\s+aut[ôo]noma|coisas\s+comuns|[áa]reas\s+comuns|coisas\s+de\s+uso\s+comum)/i;
// Termos que NUNCA são cláusula descritiva. Se qualquer um aparecer, a exceção não vale.
const RE_FATIA_INEQUIVOCA = /\b(parte\s+ideal|fra[çc][õo]es\s+ideais|direito[s]?\s+credit[óo]rio|nua[\s-]propriedade)\b/i;

// ESPELHA `public.fracao_ideal_barrada(text,text)` no banco (migration
// fracao_ideal_clausula_condominio_v3.sql). Mudou a régua aqui, mude lá.
// FRAÇÃO NUMÉRICA NO TÍTULO (03/10, achado real): "(2/9 do imóvel) Galpão…" (SOLD) e "1/6 do Prédio
// Coml…" (LJUD) entravam porque a régua só conhecia as PALAVRAS "parte/fração ideal". Só no TÍTULO:
// na descrição "1/20 do terreno" é a cota cartorial de um apartamento inteiro — por isso `terreno`
// fica fora da lista. Espelhado em fracao_ideal_barrada() (migration 20261003_fracao_numerica_titulo.sql).
// 05/10: "1/9 de Um Imóvel Urbano" (DBS/Astavero) passava — o conector só aceitava do/da/sobre. Espelho:
// 20261005_fracao_de_um_imovel.sql.
// PORCENTAGEM DO BEM NO TÍTULO (24/10, decisão do dono: "descarte fração parcial de imóvel"): "20% do imóvel
// com 300 m²", "50% de Um Apartamento", "COTA PARTE DE 5% DA CASA", "DIREITOS de 37,499% do TERRENO". A
// régua só conhecia "2/9 do imóvel" e "parte ideal". 1–2 dígitos: "100% do imóvel" não é fatia. Só no
// TÍTULO (o que está à venda): na descrição "meação de 50% do imóvel" é reserva do cônjuge na venda do todo.
// Medido no acervo ativo em 24/10: 15 lotes, todos fatia (0 imóvel inteiro). Espelho em fracao_ideal_barrada.
export const RE_PCT_DO_BEM_TITULO = /(?:^|[^\d,.])\d{1,2}(?:[.,]\d+)?\s*%\s*(?:\([^)]{0,20}\)\s*)?(?:d[oa]s?|de(?:\s+uma?)?|sobre\s+[oa])\s+(?:im[oó]ve(?:l|is)|bem|pr[eé]dio|casa|apartamento|lote|terreno|gleba|fazenda|s[íi]tio|ch[áa]cara|sala|loja|galp)/i;

export const RE_FRACAO_NUMERICA_TITULO = /(?:^|[^\d/])\d{1,3}\s*\/\s*\d{1,3}\s*(?:\([^)]{0,20}\)\s*)?(?:avos\s+)?(?:d[oa]s?|de(?:\s+uma?)?|sobre\s+[oa])\s+(?:im[oó]vel|bem|pr[eé]dio|casa|apartamento|lote)(?![a-zà-ú])/i;

// PORCENTAGEM DO BEM — AS FORMAS QUE ESCAPAVAM (05/12, pedido do dono). RE_PCT_DO_BEM_TITULO só aceitava
// "N% do/de/sobre o <bem>". Passavam 31 fatias ATIVAS: "50% sobre Chácara" (sem artigo), "66% - Fazenda" e
// "João Monlevade/MG - 2,2727% - Imóveis" (hífen), "(50%) Imóvel Rural" (parêntese), "25% de uma unidade
// autônoma", "50% dos Direitos", "FRAÇÃO DE 5% pertencente ao executado", "Fazenda (penhora de 50%)",
// "REPRESENTA 11,53% DO TODO", "PARTE DE UMA GLEBA", "Direitos do bem de 7.14%". Medido no acervo ativo antes de
// aplicar: 31 barrados, todos fatia, 0 imóvel inteiro ("Sinal de 30% e saldo em 240x" segue passando). Só no
// TÍTULO, pela mesma razão do RE_PCT_DO_BEM_TITULO. Espelho em fracao_ideal_barrada (20261205_fracao_pct_formas.sql).
const BEM_FATIA = String.raw`(?:im[oó]ve(?:l|is)|bem|pr[eé]dio|casa|apartamento|lote|terreno|terras?|gleba|fazenda|s[íi]tio|ch[áa]cara|sala|loja|galp|barrac|[áa]rea|propriedade|unidade|quinh|vaga|garagem|sorte|direitos)`;
const PCT_FATIA = String.raw`\d{1,2}(?:[.,]\d+)?\s*%`;
export const RE_FATIA_TITULO = [
  new RegExp(String.raw`(?:^|[^\d,.])${PCT_FATIA}\s*(?:\([^)]{0,20}\)\s*)?(?:(?:d[oa]s?|de(?:\s+(?:uma?|m))?|sobre(?:\s+(?:uma?|[oa]))?)\s+|[-–:]\s*)${BEM_FATIA}`, 'i'),
  new RegExp(String.raw`\(\s*${PCT_FATIA}\s*\)\s*${BEM_FATIA}`, 'i'),
  new RegExp(String.raw`(?:fra[çc][ãa]o|penhora)\s+de\s+${PCT_FATIA}`, 'i'),
  new RegExp(String.raw`${PCT_FATIA}\s+(?:do\s+todo|pert[a-zà-ú]+)`, 'i'),
  new RegExp(String.raw`(?<![a-zà-ú])parte\s+de\s+uma?\s+${BEM_FATIA}`, 'i'),
  /direitos\s+do\s+bem\s+de\s+\d/i,
];

// "30% da Totalidade do Imóvel Rural constante da Matrícula…" (25/12, INNOVALEILOES 113981, Palmeirópolis/TO): a fatia
// só aparece na DESCRIÇÃO, e o título diz "Imóvel Rural". Só quando a FRASE COMEÇA pela porcentagem: no meio dela é reserva
// legal ("relativos a 20% da totalidade do imóvel", VIP) ou porção individualizada (Mauá). Medido no acervo: 1 ativo, fatia.
// Espelho em fracao_ideal_barrada (20261225_fracao_da_totalidade.sql).
const RE_PCT_DA_TOTALIDADE = /(?:^|[.;:\n])\s*\d{1,2}(?:[.,]\d+)?\s*%\s*(?:\([^)]{0,40}\)\s*)?da\s+totalidade\s+do\s+im[oó]vel/i;

// v4 (08/10, espelho de 20261008_fracao_ideal_clausulas_v4.sql). Com a DESCRIÇÃO COMPLETA da ZUK/MEGA,
// o gatilho derrubou 82 unidades inteiras: a matrícula de todo apartamento cita "fração ideal do terreno"
// e a régua só conhecia 3 formas. Medido no acervo: 76 liberados (revisados 1 a 1), 0 ativo passa a barrar.
// (1) o NOME DO VENDEDOR ("…Fundo de Investimento em Direitos Creditórios") não é o objeto à venda;
// (2) formas cartoriais novas (abaixo), sempre com contexto de unidade; (3) fatia com número continua
// barrada: "Fração ideal de 33,33% SOBRE imóvel rural", "83,48% DA fração ideal".
const RE_FIDC = /fundos?\s+de\s+investimentos?\s+em\s+direitos\s+credit[óo]rios(\s+n[ãa]o[\s-]padronizados?)?/gi;
const RE_RESPECTIVA = /(respectiv[ao]s?|correspondentes?)\s+fra[çc](ão|ao|ões|oes)\s+idea(l|is)/gi;
// v5 (28/10, ALLIANCE 470 — apartamento inteiro em São Vicente barrado): "correspondendo-lhe uma PARTE IDEAL de 23,525m²,
// nas áreas de uso comum … e no terreno" é a mesma cláusula cartorial com outra palavra. Só em METRAGEM (m²) e seguida
// de áreas comuns/terreno/solo — fatia vendida vem em % ou fração ("Parte ideal de 50% do lote", "3,33% sobre terreno",
// "3,19 ha"): medido no acervo, os 80 lotes barrados com "parte ideal de <número>" seguem todos barrados. Espelho em
// fracao_ideal_barrada() (migration 20261028_fracao_parte_ideal_m2.sql).
const RE_PARTE_IDEAL_M2 = /parte\s+ideal\s+de\s+[0-9][0-9.,]*\s*m[²2]\s*,?\s*(n[oa]s?|sobre\s+[oa]s?)\s+([áa]reas?\s+(de\s+uso\s+)?comu(m|ns)|terreno|solo|coisas\s+comuns)/gi;
const RE_FATIA_SOBRE = /fra[çc][ãa]o\s+ideal\s+(de\s+)?[0-9][0-9.,/]*\s*%?\s*(sobre|d[oa])[\])]?\s+(o\s+|a\s+|um\s+|uma\s+)?(im[óo]ve(l|is)|casa|bem|bens|sorte|gleba|fazenda|s[íi]tio|ch[áa]cara|pr[ée]dio|terra|[áa]rea\s+rural)/i;
const RE_PCT_DA_FRACAO = /[0-9][0-9.,]*\s*%\s+d[ao]s?\s+(cota|fra[çc][ãa]o)\s+ideal/i;
const RE_CLAUSULAS_V4 = [
  /fra[çc][ãa]o\s+ideal[^.;]{0,60}?(?<![a-zà-ú])(terreno|solo|[áa]rea\s+comum|dom[íi]nio\s+[úu]til)/i,
  /fra[çc][ãa]o\s+ideal\s*(\([^)]{0,20}\))?\s*:?\s*(de\s+|equivalente\s+a\s+)?[0-9]/i,   // 01/11 (#398): "fração ideal equivalente a 2,55% do todo" (VIP 22321, SODRE 2779089) é a mesma cláusula de condomínio
  /[0-9][0-9.,]*\s*%\s+de\s+fra[çc][ãa]o\s+ideal/i,
  /(terreno|privativa)\s*\/?\s*\(?\s*fra[çc][ãa]o\s+ideal/i,
  /terreno\s*:?\s*[0-9][0-9.,]*\s*m[²2]\s*\(\s*fra[çc][ãa]o\s+ideal\s*\)/i,
];
// 30/10: + "sala … do edifício" (PAULOBOTELHO 15930: "Sala 201 do edifício situado na Av. Presidente Vargas, 590 e sua
// correspondente fração ideal de 36/15.460 do respectivo terreno") — a sala comercial inteira saía como fatia.
const RE_CONTEXTO_UNIDADE = /(condom[íi]nio|[áa]rea\s+privativa|[áa]rea\s+[úu]til|[áa]rea\s+real|unidade\s+aut[ôo]noma|coisas\s+comuns|[áa]reas\s+comuns|coisas\s+de\s+uso\s+comum|apartamento|(?<![a-zà-ú])casa(?![a-zà-ú])|sobrado|(?<![a-zà-ú])loja(?![a-zà-ú])|(?<![a-zà-ú])salas?\s+(?:comercia(?:l|is)\s+)?(?:n[º°o.]*\s*)?\d+[^.;]{0,40}?\bedif[íi]cio|[áa]rea\s+(total\s+)?constru[íi]da|[áa]rea\s+edificada|vagas?\s+(de\s+|na\s+)?garagem)/i;

export function ehFracaoIdeal(imovel) {
  const titulo = imovel?.titulo || '';
  // Menção no TÍTULO nunca é descritiva: é o que está à venda. Barra sempre.
  if (RE_FRACAO_IDEAL.test(titulo) || RE_FRACAO_NUMERICA_TITULO.test(titulo) || RE_PCT_DO_BEM_TITULO.test(titulo)
      || RE_FATIA_TITULO.some((re) => re.test(titulo)) || RE_PCT_DA_TOTALIDADE.test(imovel?.descricao || '')) return true;
  const txt = `${titulo} ${imovel?.descricao || ''}`.replace(RE_PARTE_IDEAL_M2, ' fração ideal do terreno ').replace(RE_FIDC, ' ').replace(RE_RESPECTIVA, ' fração ideal do terreno ')
    .replace(/fra[çc](ões|oes)\s+ideais\s+(de\s+)?([0-9])/gi, 'fração ideal de $3'); // "com as frações ideais de 44,39m², 1,53m² … do terreno" (apto + vagas)
  // Os dois erros não custam o mesmo: deixar entrar uma fatia gera um relatório que projeta
  // a revenda do bem INTEIRO e conclui "viável"; barrar um apartamento apenas o esconde.
  if (RE_FATIA_INEQUIVOCA.test(txt) || RE_FATIA_SOBRE.test(txt) || RE_PCT_DA_FRACAO.test(txt)) return true;
  if (!RE_FRACAO_IDEAL.test(txt)) return false;
  const clausulaDescritiva = (RE_CLAUSULA_NUM_ANTES.test(txt) || RE_CLAUSULA_NUM_DEPOIS.test(txt) || RE_CLAUSULA_TERRENO_ANTES.test(txt)
      || RE_CLAUSULAS_V4.some((re) => re.test(txt)))
    && (RE_CONTEXTO_CONDOMINIO.test(txt) || RE_CONTEXTO_UNIDADE.test(txt));
  return !clausulaDescritiva;
}

// ACERVO É SÓ IMÓVEL E VEÍCULO (20/09, achado real: "Fresas topo OSG 4c 18mm" — uma fresa de
// usinagem — gravada como `tipo:'terreno'`, fonte LEILAOBRASIL). Leiloeiro judicial multi-bem
// vende o imóvel da empresa falida JUNTO com maquinário, ferramentas, gado, eletrônicos, cotas
// sociais — tudo na mesma vitrine — e um parser sem filtro grava tudo, porque o classificador
// de TIPO sempre devolve alguma coisa (nunca "recusa"). LISTA PERMITIDA, não proibida — mesma
// lição já aprendida em nordeste-parse.mjs (`ehImovel`): "uma lista de palavras PROIBIDAS vira
// caça ao gambá, sempre falta a próxima categoria" (2x seguidas naquele parser). A categoria
// seguinte seria "cadeira odontológica" hoje e "título da dívida agrária" amanhã — impossível
// enumerar tudo que NÃO é. Só passa quem tem sinal de imóvel OU veículo de verdade no texto.
// SEM `\b` de fechamento nos radicais (achado testando contra dado real, ANTES de aplicar no
// banco): "apartament" com `\b` nas duas pontas não bate "Apartamento" nem "Apartamentos" — o
// 'o'/'os' final é caractere de palavra, então não há fronteira ali, e o filtro reprovaria
// exatamente os apartamentos que deveria manter. `\b` só na ABERTURA (ancora o início da
// palavra) deixa o final livre pra singular/plural/variação, sem abrir mão de não casar no
// meio de outra palavra.
// "lote" DE PROPÓSITO fora da lista: em leilão multi-bem toda descrição começa com "Lote N)
// <o que quer que seja>" — é numeração de item de leilão, não terreno. Incluir "lote" batia
// em "Lote 2) 280 Fresas topo OSG 4c 18mm" (achado testando contra dado real, ANTES de aplicar
// no banco) e deixava passar exatamente o item que o filtro existe pra barrar. "terreno" e
// "loteamento" já cobrem o sinal real de lote-de-terreno sem essa ambiguidade.
// "apto"/"aptos" ficou fora numa 1ª rodada por causa do lixo de CSS colado do Word que o
// LEILAOBRASIL carrega em `descricao` ("font-family:\"Aptos\"", a fonte padrão do Office desde
// 2023) — casava em TODA linha da fonte, item de imóvel ou não. Mas validando contra SUPERBID
// (achado real: "APTO 1603, DO BLOCO 02...", "APTO Nº 604...") a abreviação é de uso corrente
// e comum demais pra deixar fora — a colisão é bem mais estreita do que a palavra inteira: só
// acontece quando "Aptos" vem colado a uma aspa (é sempre `"Aptos"` dentro do CSS, nunca solto
// no texto). Negative lookahead resolve sem reabrir a colisão: barra só "apto(s)" seguido de
// aspa, deixa passar todo o resto (incluindo o "apartament\w*" que já cobria a forma completa).
// `galp[õo][ãe]s?` (1ª versão) NUNCA batia "Galpão" singular — achado testando contra BIASI/
// ZUK/WEBLEILOES (galpões reais derrubados, ANTES de ampliar o escopo pra outras fontes): a
// vogal do singular ("galpÃo") e do plural ("galpÕes") trocam de posição, não é só acento —
// character class não cobre isso, precisa de ramo próprio pra cada forma.
// `\bm[²2]\b` (1ª versão) nunca batia "1.575,00M²" colado sem espaço, mesmo depois de tirar a
// fronteira de ABERTURA (achado seguinte, mesmo caso): a fronteira de FECHAMENTO também falhava
// — '²' não é caractere de palavra pro motor de regex, então não há transição palavra↔não-
// palavra entre '²' e o que vem depois (vírgula, traço, fim da string). "m²" não precisa de
// fronteira nenhuma (símbolo já é específico o bastante); só o fallback ASCII "m2" mantém a de
// fechamento, pra não casar dentro de um código tipo "m2050".
//
// 20/09 (2ª rodada, validando contra SUPERBID/LJUD ANTES de ampliar o escopo do invariante):
// mesmos 207 "positivos" nessas 2 fontes, quase todos falso-positivo de estilo de título mais
// terso, não contaminação — 33 sobraram depois dos fixes de galpão/m² acima, revisados um a um:
//   - "lote" (excluído de propósito por causa de "Lote N)" no LEILAOBRASIL) tem uso DIFERENTE
//     aqui: "Lote - Vale dos Cristais", "Lote nº 06 - 450m²" — é terreno de verdade. MAS
//     reintroduzir "lote" solto quebrou "lote de gado" (achado no MESMO teste, antes de
//     aplicar) — "lote de <coisa>" é o uso genérico "partida/porção de X", não terreno,
//     mesma ambiguidade de sempre. Dupla negativa: barra "lote N)" (numeração de item) E
//     "lote de <palavra>" QUANDO a palavra não é terra/terreno — deixa passar "lote de
//     terreno"/"lote de terra" (uso real) sem reabrir a porta pro genérico.
//   - "box" (Box 1611, Box nº 13) é vaga/depósito real nestas fontes — adicionado com contexto
//     (número ou "de garagem") pra não virar sinal solto demais.
//   - "sala" sozinha ("Sala 225", "Sala nº 404") — adicionado com contexto (número/"comercial")
//     pelo mesmo motivo; "salas comerciais" (plural) não batia no "sala comercial" singular.
//   - termos que simplesmente faltavam por não terem aparecido nas 4 fontes já cobertas:
//     "edificação" (stem diferente de "edifício"), "hotel", "barracão", "propriedade rural",
//     "multipropriedade", "imobiliário", "posto de combustível/gasolina", "hectares"/"ha".
// Casos vistos e DEIXADOS de fora de propósito (achado real, não adicionados por serem
// ambíguos, não por esquecimento): "Jazigo" (túmulo — é imóvel juridicamente, mas não serve ao
// propósito de investimento da plataforma) e "Outros - <endereço>" (sem nenhum sinal de tipo,
// só endereço — pode ser imóvel real com categoria não informada pela fonte, mas também pode
// não ser; sem dado suficiente pra decidir automaticamente).
//
// 20/09 (3ª rodada, achado comparando o resultado deste regex contra o espelho SQL rodado sobre
// TODO o acervo ativo de SUPERBID/LJUD, não só os 33 já revisados — 4 divergências, todas
// SUPERBID): "Área Rural - Colonia Murici SJP", "Área de terra Próximo aos Lençóis
// Maranhenses" etc. davam falso positivo (fora_do_acervo=true) quando "Área rural"/"Área de
// terra" era o ÚNICO sinal do título, sem nenhuma outra palavra da lista antes. Causa: `\b` do
// JS considera `\w` só ASCII (`[A-Za-z0-9_]`) — SEMPRE, com ou sem a flag `/u` (não é bug de
// unicode, testado isoladamente) — então a fronteira de ABERTURA do grupo grande nunca bate
// quando o trecho casado começaria bem em cima do "Á" acentuado (início de string/depois de
// espaço): "Á" não é "\w", e o que vem antes (início ou espaço) também não é — sem transição,
// sem fronteira. Mesma classe de bug já visto (fronteira que finge existir e não existe), desta
// vez na abertura em vez do fechamento. Corrigido puxando esta alternativa pra FORA do grupo
// com `\b` compartilhado (mesmo padrão já usado pra m²/ha), com fronteira própria só no
// fechamento — lá "rural"/"terra" terminam em letra ASCII, então funciona.
//
// 22/09 (validando VIP/LEILAOBRASIL/LEILOTECH/ROCHALEILOES antes de ligar o filtro nelas):
// "vaga de garagem" só casava no SINGULAR — um título real da FRAZAO ("Unidade... com 04
// vagas de garagem") dava falso positivo de fora_do_acervo por causa só disso. Mesma classe
// de bug do "sala"/"salas comerciais" (18/09): regex testado contra o singular, nunca contra
// o plural que aparece quando o lote lista MAIS de uma vaga.
const RE_SINAL_IMOVEL =/\b(im[óo]ve(l|is)|imobili[áa]ri[ao]s?|casas?|sobrados?|apartament\w*|apto(?:s(?!["']))?(?![a-z])|flats?|kitnets?|studios?|coberturas?|terr+enos?|fra[çc](?:[ãa]o|[õo]es)\s+de\s+terras?|lotes?(?!\s*\d+\)|\s+de\s+(?!terrenos?\b|terras?\b))|loteament\w*|glebas?|ch[áa]caras?|s[íi]tios?|fazendas?|propriedade\s+rural|multipropriedade|galp(?:[ãa]o|[õo]es)s?|barrac(?:[ãa]o|[õo]es)s?|pr[ée]dios?|edif[íi]cios?|edifica[çc](?:[ãa]o|[õo]es)s?|hot(?:el|[ée]is)|posto\s+de\s+(combust[íi]vel|gasolina)|salas?\s*(?:comerciai?s?|n[ºo°.]|\d)|lojas?|com[eé]rcial|industrial|condom[íi]nios?|matr[íi]culas?|escrit[óo]rios?|boxe?s?\s*(?:de\s+garagem|n[ºo°.]?\s*\d|\d)|vagas?\s+de\s+garagem|metros?\s+quadrados|hectares?|alqueires?|alquires?|sucursal\s+banc[áa]ria|ag[êe]ncia\s+banc[áa]ria)|m²|m2\b|\d\s*ha\b|[áa]rea\s+(rural|de\s+terra)\b/i;
const RE_SINAL_VEICULO = /\b(ve[íi]culos?|autom[óo]ve(l|is)|caminh[õo]es|caminh[ãa]o|caminhonetes?|carretas?|reboques?|semirreboques?|[ôo]nibus|motocicletas?|motonetas?|tratores?|trator|colheitadeiras?|retroescavadeiras?|empilhadeiras?|chassi|chevrolet|volkswagen|\bvw\b|fiat|ford|renault|toyota|honda|hyundai|nissan|peugeot|citro[ëe]n|scania|iveco|volvo|mercedes|kia|mitsubishi|suzuki|yamaha|kawasaki|jeep)\b|\b(19|20)\d{2}\/(19|20)\d{2}\b/i;

// 24/10 (dono: "corrija a fração de terras do RS"): no RS o leiloeiro chama a GLEBA INTEIRA de "FRAÇÃO DE
// TERRAS" (área rural sem lote registrado) e o título não trazia nenhum outro sinal — saía como "nem imóvel nem
// veículo" (bartmann_778, feliperotta_6, kirinus_559, dld_570). "terr+enos?" pega o "TERRRENO" digitado errado
// (ferronato_170). Fração IDEAL continua barrada antes, em ehFracaoIdeal. Alqueires/agência bancária vieram do
// espelho SQL, que já os tinha. Espelho: fora_do_acervo_imovel_veiculo() (20261024_fracao_de_terras_rs.sql).
// 28/10: "APROX. 45 EQUIPAMENTOS RETORNADOS DAS LOJAS DE DIVERSAS MARCAS" (FRAZAO, 61 lotes) passava como imóvel pelo
// "lojas" — a loja ali é de onde a MERCADORIA voltou, não o bem. Essa expressão sai do texto antes do teste.
const RE_LOJA_DE_ORIGEM = /\b(retornad|devolvid|oriund|provenient|recolhid)\w*\s+d[ae]s?\s+lojas?\b/gi;
export function ehForaDoAcervo(imovel) {
  const txt = `${imovel?.titulo || ''} ${imovel?.descricao || ''}`.replace(RE_LOJA_DE_ORIGEM, ' ');
  return !RE_SINAL_IMOVEL.test(txt) && !RE_SINAL_VEICULO.test(txt);
}

// ─── VAGA/BOX DE GARAGEM NÃO ENTRA NO ACERVO (dono, 05/10) ─────────────────────────────────────
// Só sai o lote que É a vaga; apartamento/sala/cobertura COM vaga continua. Espelho EXATO de
// vaga_garagem_barrada() (supabase/migrations/20261005_vaga_garagem_barrada.sql), que o trigger
// trg_imovel_vaga_garagem aplica a qualquer coletor — aqui é só para não gastar escrita. Mudou lá, mude aqui.
// 24/10 (dono reforçou: "descarte vagas de garagem"): + `estacionamento` ("Estacionamento nº49 c/ 13,21m²", LJUD)
// e guarda de área 45 → 70 m² — vaga com área TOTAL (privativa + comum) passa de 45 ("Vaga de Garagem, 52,90m²",
// GRUPOLANCE); apto "2 Vagas | 166m²" segue protegido. Medido no acervo ativo: só esses 2 mudam.
const RE_VAGA_INICIO = /^((uma?|01|02|03|04|duas|tr[eê]s|\d{1,2})\s*(\([^)]*\)\s*)?)?(vagas?|box(es)?|garage(m|ns)|estacionamentos?)(?![a-zà-ú])/;
const VAGA_AREA_MAX = 70;
// 01/11 (#322): + "(CANOAS/RS) " e "DIREITOS E AÇÕES SOBRE O " antes do box (RAUPP 6597 escapava).
// "Direito real de uso da vaga de garagem do imóvel de matrícula…" (24/12, PB Castro) também é vaga.
const RE_VAGA_PREFIXO = /^\s*(direito\s+real\s+de\s+uso\s+(sobre\s+)?(d?[oa]\s+)?|\(?\s*lote\s*\d+\s*\)?\s*[-:]?\s*|oportunidade\s*:\s*|im[oó]vel\s*:\s*|\(\s*[a-zà-ú' .-]{2,40}\s*\/\s*[a-z]{2}\s*\)\s*|(os\s+)?direitos(\s+e\s+a[çc][õo]es)?\s+(aquisitivos\s+)?(sobre|do|da|de)\s+(o|a)?\s*|[-–:.\s]+|\d+\s*[-–.)]\s+)*/;
// Título que não diz nada ("Imóvel", "Lote 3", "Mat. 2.636"): o que está à venda está no começo da descrição (ALEMAO 14685: "BOX 02 do edifício…").
const RE_VAGA_TITULO_GENERICO = /^\s*(im[oó]vel|lote\s*\d*|mat(r[ií]cula)?\.?\s*(n[º°o.]*\s*)?[\d.]+)\s*$/i;
const RE_VAGA_UNIDADE_TITULO = /(apartament|(?<![a-zà-ú])apto(?![a-zà-ú])|(?<![a-zà-ú])casa(?![a-zà-ú])|sobrado|(?<![a-zà-ú])sala(?![a-zà-ú])|(?<![a-zà-ú])loja(?![a-zà-ú])|terreno|pr[eé]dio|galp[aã]o|cobertura|kitnet|(?<![a-zà-ú])studio(?![a-zà-ú])|(?<![a-zà-ú])flat(?![a-zà-ú])|conjunto\s+comercial)/i;
const RE_VAGA_DESC_PREFIXO = /^\s*(matr[ií]cula\s*:?\s*|bem\s*:?\s*|im[oó]vel\s*:?\s*|descri[cç][aã]o\s*:?\s*|(os\s+)?direitos\s+(aquisitivos\s+)?(sobre|do|da|de)\s+(o|a)?\s*|\d+[.)]\s*|\(?\d+\)?\s*(um|uma)?\s*\)?\s*)*/;
const RE_VAGA_DESC_UNIDADE = /^(o\s+|a\s+|um\s+|uma\s+)?(apartament|casa(?![a-zà-ú])|sobrado|sala(?![a-zà-ú])|loja(?![a-zà-ú])|terreno|pr[eé]dio|galp[aã]o|cobertura|unidade\s+aut[oô]noma\s+residencial)/;

export function ehVagaGaragem(imovel) {
  const tit = String(imovel?.titulo || '');
  const t = tit.toLowerCase().replace(RE_VAGA_PREFIXO, '');
  const seg = /^[A-Z]{2}\s+-\s/.test(tit) && tit.includes('|') ? tit.split('|')[1].trim().toLowerCase() : '';
  if (RE_VAGA_TITULO_GENERICO.test(tit)) {
    const dg = String(imovel?.descricao || '').slice(0, 260).toLowerCase().replace(RE_VAGA_DESC_PREFIXO, '');
    return RE_VAGA_INICIO.test(dg) && !RE_VAGA_UNIDADE_TITULO.test(dg.slice(0, 120));
  }
  if (!(RE_VAGA_INICIO.test(t) || RE_VAGA_INICIO.test(seg))) return false;
  if (RE_VAGA_UNIDADE_TITULO.test(tit)) return false;
  for (const m of tit.matchAll(/(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)\s*m(?:²|2)/gi)) {
    if (Number(m[1].replace(/\./g, '').replace(',', '.')) >= VAGA_AREA_MAX) return false;   // vaga não tem 70 m² (SUBLIME: apto "2 Vagas | 166m²")
  }
  const d = String(imovel?.descricao || '').slice(0, 260).toLowerCase().replace(RE_VAGA_DESC_PREFIXO, '');
  return !RE_VAGA_DESC_UNIDADE.test(d);
}

export function checarQualidade(imovel, { estrito = true } = {}) {
  const faltando = [];
  // Antes de qualquer checagem de completude: isto sequer deve virar lote. Um registro
  // de fração ideal COMPLETO (com data, valor, foto e matrícula) passaria por todo o
  // resto — a qualidade dos campos nada diz sobre o bem ser vendável.
  if (ehFracaoIdeal(imovel)) {
    return { ok: false, faltando: ['fracao_ideal'], descartar: true, motivo: 'parte/fração ideal — fora do acervo por decisão de negócio' };
  }
  if (ehVagaGaragem(imovel)) {
    return { ok: false, faltando: ['vaga_garagem'], descartar: true, motivo: 'vaga/box de garagem — fora do acervo por decisão de negócio' };
  }
  if (ehForaDoAcervo(imovel)) {
    return { ok: false, faltando: ['fora_do_acervo'], descartar: true, motivo: 'nem imóvel nem veículo — acervo é só dessas duas categorias' };
  }
  const exigeData = modalidadeExigeData(imovel?.modalidade);
  const semData = exigeData && !imovel?.data_leilao;
  if (semData)                                      faltando.push('data');
  if (!imovel?.valor_minimo || imovel.valor_minimo <= 0) faltando.push('valor');
  if (!imovel?.link_foto)                           faltando.push('foto');
  if (estrito) {
    if (!imovel?.link_edital && !imovel?.link_regras_venda) faltando.push('edital');
    if (!imovel?.link_matricula) faltando.push('matricula');
  } else if (!imovel?.link_edital && !imovel?.link_matricula && !imovel?.link_regras_venda) {
    faltando.push('documentos');
  }
  // Descarta apenas o que inviabiliza o fluxo: sem valor sempre; sem data só
  // quando a modalidade é praça datada (1ª/2ª) e a data não veio.
  const descartar = semData || !imovel?.valor_minimo;
  return { ok: faltando.length === 0, faltando, descartar };
}

// ── 4b. DEDUPLICAÇÃO ────────────────────────────────────────────────────────
const _norm = (s) => (s || '').toString().toLowerCase().normalize('NFD')
  .replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

/**
 * Chave de deduplicação determinística. Prioridade:
 *  1) matrícula (identifica o imóvel de forma única no cartório)
 *  2) CEP + valor mínimo
 *  3) endereço normalizado + cidade
 * Imóveis com a mesma chave são o mesmo bem em fontes diferentes.
 */
export function chaveDedup(imovel) {
  const mat = _norm(imovel?.numero_matricula);
  if (mat && mat.length >= 3) return `mat:${mat}`;
  const cep = _norm(imovel?.cep);
  if (cep && cep.length === 8 && imovel?.valor_minimo) return `cep:${cep}:${Math.round(imovel.valor_minimo)}`;
  const end = _norm(imovel?.endereco), cid = _norm(imovel?.cidade);
  if (end && cid) return `end:${cid}:${end}`.slice(0, 80);
  return null; // sem chave confiável → não deduplica (evita falso positivo)
}

/**
 * Orquestra a extração: heurística → se reprovar na qualidade, tenta IA.
 * Retorna { imovel, fonte_extracao: 'heuristica'|'ia'|'incompleto', qualidade }.
 */
export async function extrairImovel(html, url, { permitirIA = true } = {}) {
  let imovel = extrairGenerico(html, url) || {};
  let q = checarQualidade(imovel);
  let fonte = 'heuristica';

  if (!q.ok && permitirIA && CLAUDE_KEY) {
    const viaIA = await extrairComIA(html, url);
    if (viaIA) {
      // Mescla: heurística como base, IA preenche o que faltou
      imovel = { ...imovel, ...Object.fromEntries(Object.entries(viaIA).filter(([, v]) => v != null && v !== '')) };
      q = checarQualidade(imovel);
      fonte = q.ok ? 'ia' : 'incompleto';
    } else {
      fonte = 'incompleto';
    }
  } else if (!q.ok) {
    fonte = 'incompleto';
  }

  // Sem data (ou sem valor) não entra no fluxo — análise e refresh dependem disso.
  if (q.descartar) fonte = 'descartado';
  return { imovel, fonte_extracao: fonte, qualidade: q, descartar: q.descartar };
}
