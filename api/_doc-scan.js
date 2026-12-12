/**
 * Vasculhador GENÉRICO de documentos do lote — funciona para qualquer leiloeiro.
 *
 * Cada leiloeiro guarda matrícula/edital/laudo/etc. em lugares diferentes (link
 * direto, botão "Veja o Edital", bloco "Documentação", JSON do __NEXT_DATA__…).
 * Em vez de um seletor por site, varremos TODO o HTML/JSON da página do lote
 * atrás de URLs de documento e classificamos por palavra-chave no caminho, no
 * nome do arquivo e no texto da âncora. Assim novos leiloeiros já saem cobertos.
 *
 * Entrada: html bruto + a URL base (para resolver caminhos relativos).
 * Saída: { matricula, edital, regras, laudo, foto, anexos:[{nome,url,tipo}] }.
 */
import { decodificarEntidades } from './_texto-imovel.js';

// Hosts de ruído (analytics, consentimento, fontes, mapas, chat, CDN de biblioteca) —
// nunca são documento. Ampliado em 03/08 pelo achado do dono (ver RE_ASSET_*): o pixel do
// Bing (`bat.bing.com/action/0?...&tl=…abaixo%20da%20avaliação`) entrava como "Documento"
// só porque a URL de rastreio carregava o TÍTULO do lote com a palavra "avaliação".
const HOST_RUIDO = /(google-analytics|googletagmanager|gstatic|googleapis|cookielaw|onetrust|facebook|fbcdn|doubleclick|twitter|x\.com|wa\.me|api\.whatsapp|t\.me|pinterest|addtoany|sharethis|hotjar|cloudflareinsights|recaptcha|youtube|ytimg|gravatar|fontawesome|bat\.bing|clarity\.ms|lpsnmedia|lpcdn|segment\.(?:io|com)|mixpanel|newrelic|sentry|criteo|taboola|outbrain|rdstation|tiktok|licdn|jsdelivr|unpkg|bootstrapcdn|jquery)\./i;
// ── RUÍDO QUE VIRAVA "DOCUMENTO" (achado do dono 03/08, lote `vegas_7588`) ────────────
// Ele clicou num anexo e recebeu CÓDIGO na tela: era `jquery.min.js`/`global.css` do bucket
// do leiloeiro. Causa: para URL SEM extensão de documento aceitávamos o sinal genérico de
// host (`amazonaws|storage|blob.core|/file`) — e o tema do site inteiro mora nesse bucket.
// Nada aqui filtra .pdf/.doc (esses passam antes, pela extensão): isto só decide o que
// fazer com URL SEM extensão de documento.
const RE_ASSET_EXT  = /\.(m?js|cjs|css|s[ac]ss|less|map|json|xml|txt|ico|woff2?|ttf|eot|otf|svgz?|mp4|webm|m3u8|wasm)(?:[?#]|$)/i;
const RE_ASSET_PATH = /\/(assets?|static|dist|build|vendor|node_modules|bundles?|themes?|templates?|plugins?|components?|libs?|_next|wp-includes|wp-content\/(?:themes|plugins))\//i;
const RE_ASSET_MIN  = /\.min\.[a-z0-9]{2,5}(?:[?#]|$)/i;              // storage.secure.min.html (chat da SODRE)
// Página de CONTA/institucional do portal: "ENVIAR PROPOSTA" levava ao /licitante/login e
// "Leia atentamente o edital" ao /glossario — âncoras que citam o documento mas abrem o site.
const RE_PAGINA_CONTA = /\/(login|signin|sign-in|entrar|logout|sair|cadastr\w*|registrar|licitante|habilita\w*|authorization|authorize|oauth|minha-conta|meus-dados|carrinho|checkout|gloss[áa]rio|glossario|faq|contato|fale-conosco|quem-somos)(?:[/?#]|$)/i;
// Link de MARKETING (campanha/rastreio) — documento nenhum carrega utm_source/gclid.
const RE_PARAM_MKT = /[?&](utm_[a-z]+|gclid|fbclid|msclkid|mc_eid)=/i;
// PÁGINA DE LISTAGEM/CATEGORIA (20/09, achado do dono numa ficha ZUK): "Imóveis Recebendo
// Proposta" entrou como anexo — o href era a página de CATEGORIA do site
// (.../todos-imoveis/recebendo-proposta?order=lancamento), não um documento do lote. A
// palavra-chave "proposta" (KW.proposta, pensada pro "Modelo de Proposta" de compra
// parcelada) bateu no slug da categoria, e `ehPaginaDoSite` só reconhece a home ou a MESMA
// página do lote — não outras páginas do site. Nenhum documento de verdade carrega parâmetro
// de ordenação/paginação: sinal genérico, não específico do ZUK.
const RE_PARAM_LISTAGEM = /[?&](order(?:by)?|sort|page|pagina)=/i;
// URL com PREÇO no caminho é rótulo de anúncio virado link, não arquivo
// (ex.: /item/7588/Chácara…%20-%20Lance%20Inicial:%20R$2.266.000,00).
const RE_URL_ANUNCIO = /R\$|lance\s*inicial/i;
// ── A DESCRIÇÃO DO LOTE VIRADA EM LINK (achado do dono, 10/09; reforçado 19/09) ───────
// Lote 97989/210252 da LJUD: um "anexo" cuja URL tem 1.728 caracteres e é a descrição
// INTEIRA do imóvel colada como caminho (".../lote/97989/Terreno c/ 6.335,59m² - Galpão em
// ruína -Feira de Santana/BA - Um galpão industrial…"). O `RE_URL_ANUNCIO` não pegou porque
// aquele texto não cita preço, e o portão final aceitou por PALAVRA-CHAVE: a descrição diz
// "matrícula nº 18.486", então `RE_MATRICULA` casou e o lixo entrou como se fosse a matrícula.
// A defesa aqui não depende de qual palavra o texto contém: nome de ARQUIVO não é PROSA.
//
// 19/09 — REFORÇADO. Chácara de Santana de Parnaíba/SP (SUPERBID): 3 dos 5 "anexos" eram o
// texto de compartilhamento da oferta (".../oferta/Confira a oferta: Chácara de alto padrão
// com 5 suítes… 43% abaixo da avaliação…") — o MESMO padrão que este filtro já existia para
// pegar (há teste para ele, `testar:anexo-lixo`). Dois problemas, um consertado por cada
// mudança abaixo:
//  (a) o "%" de "43%" no texto original NUNCA foi escapado para "%25" por quem gerou o link —
//      a URL carrega um "%" solto seguido de "%20" (vira "...43%%20abaixo..."). Isso quebra
//      `decodeURIComponent`, que joga URIError; o catch de `decodificar()` devolve a string
//      CRUA (ainda com "%20" como texto, não espaço) — e a contagem de espaços deste filtro
//      dava ZERO no que é, na verdade, o texto mais espaçado de todos. `decodificar()` agora
//      escapa "%" solto (não seguido de 2 hex) ANTES de decodificar, então nunca mais lança.
//  (b) mesmo decodificado direito, 2 das 3 URLs tinham 119–149 caracteres — abaixo do limiar
//      de 150 usado até aqui, calibrado para o caso de 1.728 caracteres da LJUD e nunca
//      testado contra prosa mais curta. Limiar agora tem duas pernas: caminho SEM extensão de
//      arquivo E com muitos espaços é prosa (URL de doc de verdade sempre termina em extensão
//      OU é um endpoint opaco sem espaço nenhum — nenhum caso do teste `testar:anexo-lixo`
//      tem as duas coisas juntas); OU o limiar antigo (150 chars + 8 espaços), para prosa
//      longa que por acaso termine parecendo uma extensão.
const RE_URL_PROSA = (u) => {
  const caminho = decodificar(String(u || '')).split(/[?#]/)[0].replace(/^https?:\/\/[^/]+/i, '');
  const espacos = (caminho.match(/ /g) || []).length;
  const semExtensao = !/\.[a-z0-9]{2,5}$/i.test(caminho);
  if (semExtensao && espacos >= 8) return true;
  return caminho.length > 150 && espacos >= 8;
};
// Extensões de documento que nos interessam.
const RE_DOC_EXT = /\.(pdf|docx?|xlsx?|odt|rtf)(?:[?#]|$)/i;
const RE_IMG_EXT = /\.(jpe?g|png|webp|gif|avif|svg)(?:[?#]|$)/i;
// Documentos INSTITUCIONAIS/corporativos do site do leiloeiro que NÃO são do lote e
// aparecem em TODA página (rodapé/config global) — ex.: o "Relatório de Transparência e
// Igualdade Salarial" (Lei 14.611/2023) do SUPERBID vazava como anexo em centenas de
// lotes e poluía o laudo documental ("já lemos …"). Cirúrgico: só rótulos claramente
// corporativos — não pega edital/matrícula/laudo/proposta/regras do lote.
// + privacidade/cookies/termos de uso/segurança da informação (achado do dono 01/08:
// MEGA anexava "Política de Privacidade" ×2 em TODO lote — 6.698 entradas em 2.340
// imóveis; o PDF de consentimento de cookies vem de host "adopt…/disclaimer/").
const RE_DOC_INSTITUCIONAL = /igualdade.?salarial|transpar[êe]ncia.?(e.?)?(igualdade|salarial)|(?:relat[óo]rio|diferencial|transpar[êe]ncia)[^/]{0,40}(?:salarial|igualdade)|(?:salarial|igualdade)[^/]{0,40}(?:relat[óo]rio|diferencial)|quem.?somos|trabalhe.?conosco|c[óo]digo.?de.?(conduta|[ée]tica)|governan[çc]a.?corporativa|rela[çc][õo]es.?com.?investidores|pol[ií]tica.?de.?privacidade|politica[_-]?de[_-]?privacidade|aviso.?de.?(privacidade|cookies?)|(?:^|[^a-z])cookies?(?:[^a-z]|$)|termos?.?de.?uso|seguran[çc]a.?da.?informa[çc][ãa]o|cartilha.?do.?arrematante|curr[ií]culo|maisativo.?relatorio|seguranca[_-]?da[_-]?informacao|\/disclaimer\//i;
// Template client-side NÃO resolvido (TrimPath e afins: ${var}, {if ...}{else}...{/if}) — o
// HTML CRU capturado antes do JS rodar traz o LITERAL do template como se fosse o link/rótulo
// do documento; um clique bateria em URL quebrada, 404 garantido. Achado no Portal Bayit
// (09/09) — o filtro nasceu local ao scraper (scripts/scraper-bayit.mjs) e por isso só
// protegia a coleta semanal: o enriquecimento SOB DEMANDA (api/enriquecer-lote.js, roda toda
// vez que um cliente abre a ficha do imóvel) chama este MESMO vasculharDocumentos() sem
// aplicar aquele filtro, então o simples ato de abrir o imóvel reintroduzia o lixo pela outra
// porta — e o PATCH daquele endpoint só grava `enriquecido_em`, nunca `atualizado_em`, então a
// corrupção ficava invisível ao timestamp que normalmente denuncia reescrita. Corrigido na
// RAIZ: aqui dentro de ehDocumento() é o único ponto que TODO chamador atravessa.
const RE_TEMPLATE_NAO_RESOLVIDO = /\{if\b|\{else\}?|\{\/if\}|\$\{|%7[Bb]/i;
// Palavras-chave de documento no caminho/nome/âncora. laudo (avaliação) e proposta
// viraram tipos PRÓPRIOS: o laudo de avaliação traz o valor oficial e impacta o
// mercadológico; o modelo de proposta é o documento de venda parcelada.
// matrícula resiliente: pega a forma correta ("matrícula"/"matricula"), a
// ACENTUADA-QUEBRADA por charset (mojibake do scraper: UTF-8 lido como Latin-1 →
// "matrãâ­cula", com soft-hyphen U+00AD no meio), a SEM acento colada ("matrcula")
// e a ABREVIADA ("matr-15964", "matr 129"). Sem isso, o SUPERBID gravava a
// matrícula como anexo genérico e o laudo documental pedia "matrícula faltando".
// 11/12: + "Certidão de Ônus", "Certidão do Imóvel", "Certidão Imobiliária" (SUPORTE, RAFAELARIBEIRO) e "RI n. 138.611"
// (BRITES) — publicados pelo leiloeiro e lidos como 'anexo'. Espelho em api/_matricula-nome.js.
const RE_MATRICULA = /matr[a-zà-ÿ­]{0,4}cula|\bmatr[\s._:­-]+\d{2,}|certid[ãa]o\s+(?:d[eo]\s+)?(?:im[óo]vel|imobili|[ôo]nus)|\bRI\s*n[º°o.]?\s*\.?\s*\d/i;
const KW = {
  matricula: RE_MATRICULA,
  edital: /edital/i,
  laudo: /laudo|avalia[çc][ãa]o/i,
  proposta: /proposta|modelo\s*de\s*proposta/i,
  regras: /regras|condi[cç][oõ]es|como\s*comprar|comocomprar/i,
  anexo: /[oô]nus|certid|processo|anexo|documento|memorial|contrato|escritura|d[eé]bito|iptu|condom[ií]nio|leil[aã]o|pe[cç]a/i,
};

// PDF do EVENTO da rede Superbid (s.superbid.net/event/<leilão>/attachment/<uuid>.pdf) é o edital
// do leilão ("Veja o Edital"); o nome é um UUID, então nenhuma palavra-chave casa e ele caía como
// "anexo" — 341 lotes SUPERBID sem o selo de edital em 08/10 (#103). O coletor por API já tratava
// isso (RE_PDF_DO_EVENTO em scraper-puppeteer.mjs); faltava este caminho, o da visita à página.
const RE_PDF_EVENTO_SUPERBID = /superbid\.net\/event\/\d+\/attachment\//i;

export function classificar(texto) {
  if (KW.matricula.test(texto)) return 'matricula';
  if (RE_PDF_EVENTO_SUPERBID.test(texto)) return 'edital';
  if (KW.edital.test(texto)) return 'edital';
  if (KW.laudo.test(texto)) return 'laudo';
  if (KW.proposta.test(texto)) return 'proposta';
  if (KW.regras.test(texto)) return 'regras';
  return 'anexo';
}

// ── CHAVE CANÔNICA DE DOCUMENTO ───────────────────────────────────────────────
// Vários leiloeiros servem o MESMO arquivo com querystring VOLÁTIL: cache-buster
// (?v=<hex> no CDN do Grupo Lance, regenerado a cada render) ou assinatura com
// validade (?Expires=…&Signature=… na ZUK, nova a cada visita). Comparar pela URL
// completa fazia cada scrape "ver" um documento novo → o mesmo edital acumulava
// 7-8 entradas em `anexos` (311 lotes GL, 192 ZUK em 30/07). A chave canônica
// identifica o ARQUIVO: para path com extensão de documento, host+path (querystring
// toda fora); senão, remove só os parâmetros voláteis conhecidos (query significativa
// tipo /download?id=123 é preservada). Uso: DEDUP/comparação — nunca para abrir o
// link (a URL original, com a assinatura mais recente, é a que abre).
const RE_PARAM_VOLATIL = /^(v|ver|version|cb|cache|_|expires|signature|policy|key-pair-id|token|awsaccesskeyid|x-amz-[a-z0-9-]+|x-goog-[a-z0-9-]+)$/i;
export function chaveDocCanonica(url) {
  const s = String(url || '').replace(/&amp;/gi, '&').trim(); // &amp; não-decodificado (ZUK) quebrava o dedup E o link
  if (!/^https?:\/\//i.test(s)) return null; // javascript:/mailto:/relativo não é documento
  try {
    const u = new URL(s);
    if (/\.(pdf|docx?|xlsx?|odt|rtf)$/i.test(u.pathname)) return (u.origin + u.pathname).toLowerCase();
    const params = [...u.searchParams.entries()].filter(([k]) => !RE_PARAM_VOLATIL.test(k));
    params.sort((a, b) => a[0].localeCompare(b[0]) || String(a[1]).localeCompare(String(b[1])));
    const q = params.map(([k, v]) => `${k}=${v}`).join('&');
    return (u.origin + u.pathname).toLowerCase() + (q ? `?${q}` : '');
  } catch { return null; }
}

function nomeDeUrl(u) {
  try {
    const p = new URL(u);
    const base = decodeURIComponent((p.pathname.split('/').pop() || '').trim());
    if (base && base.length > 1) return base.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
  } catch { /* */ }
  return null;
}

function absolutizar(href, baseUrl) {
  try { return new URL(href, baseUrl).href; } catch { return null; }
}

// Rótulo do BLOCO que envolve o link, quando a própria âncora não diz nada (achado no Bayit,
// 09/09): a página lista os documentos como <li> RÓTULO <a>Visualizar</a> <a>Baixar</a> </li>
// — "Edital do Leilão"/"Matrícula"/"Laudo de Avaliação" ficam no texto do <li>, não dentro da
// âncora, então "Visualizar"/"Baixar" (o texto que ancoraTexto.get() enxerga) nunca carregam a
// palavra-chave que classificar() procura, e os 3 documentos (todos DIFERENTES) caíam juntos
// no genérico "anexo" — parecendo duplicados na tela. Busca a posição literal do href no HTML
// bruto e lê pra trás até o início do bloco (<li>/<tr>/<div>) mais próximo; corta uma eventual
// palavra de ação que tenha vazado do link IRMÃO (2º de um par Visualizar/Baixar do MESMO
// item — o rótulo de verdade vem antes dela, não depois).
export function rotuloDoBloco(html, href, janela = 3000) {
  let i = html.indexOf(`href="${href}"`);
  if (i < 0) i = html.indexOf(`href='${href}'`);
  if (i < 0) i = html.indexOf(href);
  if (i < 0) return '';
  // RÓTULO DENTRO DO PRÓPRIO LINK (11/12, Renovar — layout "lv-tile"): os documentos vêm em ladrilhos lado a lado,
  //   <a href="/uploads/…/x.pdf" class="lv-tile doc-pdf"><i …></i><span>Matrícula Imóvel</span></a>
  // e o nome do documento fica DEPOIS do href, dentro do <a>. O bloco anterior juntava os ladrilhos vizinhos
  // ("Edital Regras Planilha") e a matrícula era gravada como edital: a Renovar caiu de 100% para 13% de lotes com
  // matrícula entre 26/11 e 11/12, e o cliente via "lote sem matrícula" com o PDF na página. O texto do próprio
  // link vale primeiro, mas só quando ele NOMEIA um tipo de documento — "Visualizar"/"Baixar" seguem pelo bloco.
  const doLink = textoDoLink(html, i);
  if (doLink && classificar(doLink) !== 'anexo') return doLink;
  const imediato = rotuloDoBlocoImediato(html, i, janela);
  return imediato || tituloDoItem(html, i, janela);
}

// TÍTULO DO ITEM UM NÍVEL ACIMA (24/11, BLM/DLD/Regional/GT/Leffa/Gabriel Rosa — plataforma "documento-item"):
//   <h5 class="documento-titulo">Edital</h5> <p>Arquivo PDF - 0.1 MB</p>
//   <div class="documento-acoes"> <a href="/media/download/522">Download</a> <a href="…/x.pdf">Visualizar</a> </div>
// O bloco mais próximo do link é a <div> dos BOTÕES, sem rótulo, e os quatro documentos (edital, matrícula, avaliação,
// mandado) caíam como "anexo" genérico. O coletor da plataforma ainda chutava o 1º como matrícula: o edital virou a
// "matrícula" do lote BLM 2a82e635. Pega o último cabeçalho/título antes do link — desde que entre ele e o link haja
// no máximo UM outro link (o par Download/Visualizar do mesmo item), senão o título é de outro item.
function tituloDoItem(html, i, janela) {
  const trecho = html.slice(Math.max(0, i - janela), i);
  const re = /<(h[1-6]|strong|b|span|p|div|label)\b[^>]*class=["'][^"']*(?:titulo|title|nome|name|label|descri)[^"']*["'][^>]*>([\s\S]{1,200}?)<\/\1>|<(h[1-6])\b[^>]*>([\s\S]{1,200}?)<\/\3>/gi;
  let ultimo = null, m;
  while ((m = re.exec(trecho))) {
    const txt = decodificarEntidades(String(m[2] ?? m[4] ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    // "Arquivo PDF - 0.1 MB" é descrição do arquivo, não rótulo.
    if (txt && !/^arquivo\s|^\d+([.,]\d+)?\s*(kb|mb)$/i.test(txt)) ultimo = { txt, fim: m.index + m[0].length };
  }
  if (!ultimo) return '';
  let entre = trecho.slice(ultimo.fim);
  // A fatia termina dentro da própria tag <a …href= deste link: ela não conta como "outro link".
  const abre = entre.lastIndexOf('<');
  if (abre >= 0 && entre.indexOf('>', abre) < 0) entre = entre.slice(0, abre);
  if ((entre.match(/<a\b/gi) || []).length > 1) return '';
  return ultimo.txt.slice(0, 120);
}

// Texto visível do <a> que contém a posição `i` (o href): do ">" que fecha a tag de abertura até o "</a>".
function textoDoLink(html, i) {
  const abre = html.indexOf('>', i);
  if (abre < 0) return '';
  const fecha = html.indexOf('</a>', abre);
  if (fecha < 0 || fecha - abre > 1500) return '';
  return decodificarEntidades(html.slice(abre + 1, fecha).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 120);
}

function rotuloDoBlocoImediato(html, i, janela) {
  // ACHADO AO VIVO (09/09): uma janela FIXA curta (400 chars) não bastava — o ícone SVG entre
  // os dois links do mesmo par (Visualizar/Baixar) tem o "d" do <path> mais longo que isso, e
  // pra o 2º link a janela cortava NO MEIO do dado do ícone, sem alcançar nem o </a> anterior
  // nem o <li> — o "d" (números e letras de comando SVG) vazava direto como nome do documento.
  // Busca o bloco (<li>/<tr>/<div>) mais próximo SEM depender de tamanho de janela — só limita
  // a distância (3000 chars) pra não agarrar um bloco distante e sem relação.
  const limite = Math.max(0, i - janela);
  const inicioBloco = Math.max(html.lastIndexOf('<li', i), html.lastIndexOf('<tr', i), html.lastIndexOf('<div', i));
  const inicio = inicioBloco >= limite ? inicioBloco : limite;
  let trecho = html.slice(inicio, i);
  // A fatia sempre termina NO MEIO da tag <a …href="AQUI" — a abertura entrou sem o ">" de
  // fechamento, e esse resto não casa com /<[^>]+>/g (que exige fechar). Descarta o fragmento
  // de tag aberta no fim antes de decodificar, senão ele vaza pro texto ("vazio.a class=…").
  const ultimoAbre = trecho.lastIndexOf('<');
  if (ultimoAbre >= 0 && trecho.indexOf('>', ultimoAbre) < 0) trecho = trecho.slice(0, ultimoAbre);
  const texto = decodificarEntidades(trecho.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  return texto.replace(/\b(visualizar|ver|abrir|baixar|download)\b\s*$/i, '').trim().slice(0, 120);
}

// decodeURIComponent explode com '%' solto (comum em URL de anúncio); aqui o pior caso
// é comparar a URL crua, nunca derrubar a varredura.
//
// 19/09 — o "pior caso" não era só cosmético: a URL de compartilhamento da SUPERBID carrega
// um "%" cru de "43%" (nunca escapado para "%25" por quem gerou o link) colado num "%20" —
// vira "...43%%20abaixo...". `decodeURIComponent` lança URIError nisso, o catch devolvia a
// string CRUA (com "%20" como TEXTO, não espaço), e RE_URL_PROSA (abaixo) contava zero
// espaço no que era, decodificado direito, o texto mais espaçado dos três anexos-lixo — o
// filtro deixava passar exatamente o que existe para pegar. Escapar "%" solto ANTES de
// decodificar faz o decode ter sucesso (em vez de cair pro fallback cru) sem mudar o
// resultado de nenhuma URL que já decodificava bem.
function decodificar(u) {
  const saneado = String(u).replace(/%(?![0-9A-Fa-f]{2})/g, '%25');
  try { return decodeURIComponent(saneado).replace(/\+/g, ' '); } catch { return String(u); }
}

// A própria página do lote (âncora "#tab-parcelamento") ou a HOME do leiloeiro — nunca
// são o documento, por mais que o texto da âncora diga "Proposta"/"Edital".
function ehPaginaDoSite(url, baseUrl) {
  try {
    const u = new URL(url);
    if (u.pathname === '/' || u.pathname === '') return true;
    if (baseUrl) {
      const b = new URL(baseUrl);
      if (u.origin === b.origin && u.pathname === b.pathname) return true;
    }
  } catch { /* URL inválida cai fora noutro filtro */ }
  return false;
}

/**
 * A URL NOMEIA um documento, ou só aponta para a rota que os serve?
 *
 * Achado em 17/08 (PECINI): a página do lote traz uma âncora rotulada "Matrícula" cujo href é
 * `https://www.pecinileiloes.com.br/preview/` — a rota, sem o arquivo (os editais da MESMA
 * página vêm como `/preview/<uuid>.pdf`). O rótulo casava com /matrícula/, o link virava anexo,
 * e `link_matricula` ficava NOT NULL: a ficha anunciava "matrícula disponível" e entregava ao
 * cliente uma pasta vazia. É a forma da casa — ausência entregue como presença — só que no
 * campo de link em vez de no de texto. Quatro lotes gravados assim antes de a regra existir.
 *
 * Regra: um documento é identificado por um SEGMENTO FINAL de caminho (arquivo/id) ou por uma
 * query string (`?id=`, `?doc=`). Caminho terminado em `/` sem query não identifica nada —
 * e `null` ali é a resposta honesta ("não localizei"), que a ficha já sabe exibir.
 */
export function nomeiaUmDocumento(url) {
  try {
    const u = new URL(url);
    if (u.search && u.search.length > 1) return true;   // ?id=123 identifica o arquivo
    const seg = u.pathname.split('/').filter(Boolean);
    if (!seg.length) return false;                       // origem nua
    return !/\/$/.test(u.pathname);                      // termina em '/' → é a rota, não o doc
  } catch { return false; }
}

// É um link que vale guardar como documento?
/**
 * O filtro de RUÍDO INSTITUCIONAL, exportado (28/08). Ele já existia aqui e havia uma SEGUNDA
 * cópia, mais pobre, em `scripts/captura-documentos.mjs` — sem a palavra "cookie". Resultado:
 * o "Aviso de Cookies" do site do leiloeiro foi baixado e guardado como DOCUMENTO DO LOTE em
 * 1.122 imóveis (1.100 deles ativos), aparecendo em verde na ficha do cliente. Duas cópias da
 * mesma regra é uma que um dia discorda da outra — aqui discordou por uma palavra.
 */
export function ehDocInstitucional(texto) {
  return RE_DOC_INSTITUCIONAL.test(String(texto || ''));
}

// EXPORTADA para teste (10/09): é o único portão por onde todo anexo passa, e a primeira
// versão do teste chamou `m.ehDocumento` — que não existia — e imprimiu 10 de 10 "recusado",
// um resultado plausível e vazio. Forma nº 10 do CLAUDE.md dentro do próprio verificador.
export function ehDocumento(url, label, baseUrl) {
  if (!url || HOST_RUIDO.test(url)) return false;
  if (!nomeiaUmDocumento(url)) return false;
  // Só http(s): âncora "Consulte o edital" com href javascript:_gt(... passava no
  // filtro por citar 'edital' e virava um anexo-lixo inabrível (visto na ZUK).
  if (!/^https?:\/\//i.test(url)) return false;
  if (RE_IMG_EXT.test(url)) return false;
  if (RE_DOC_INSTITUCIONAL.test(`${url} ${label || ''}`)) return false; // ruído corporativo do site, não do lote
  if (RE_TEMPLATE_NAO_RESOLVIDO.test(`${url} ${label || ''}`)) return false; // template client-side não resolvido (ver comentário acima)
  if (RE_URL_PROSA(url)) return false;                          // descrição do lote virada em link (ver comentário acima)
  if (RE_DOC_EXT.test(url)) return true;                       // arquivo .pdf/.doc… → sempre
  // Daqui para baixo a URL NÃO tem extensão de documento e só entra por PALAVRA-CHAVE —
  // é exatamente aí que o tema do site (js/css), o pixel de rastreio, a página de login e
  // a âncora da própria página se disfarçavam de anexo e abriam CÓDIGO para o cliente.
  if (RE_ASSET_EXT.test(url) || RE_ASSET_PATH.test(url) || RE_ASSET_MIN.test(url)) return false;
  if (RE_PAGINA_CONTA.test(url) || RE_PARAM_MKT.test(url) || RE_PARAM_LISTAGEM.test(url)) return false;
  if (RE_URL_ANUNCIO.test(decodificar(url))) return false;
  if (ehPaginaDoSite(url, baseUrl)) return false;
  const alvo = `${url} ${label || ''}`;
  // Sem extensão de arquivo: só aceita se a URL/âncora cita explicitamente um doc
  // E aponta para um recurso (evita capturar a própria página do anúncio).
  return RE_MATRICULA.test(alvo) || /edital|laudo|avalia|proposta|certid|\/docs?\/|\/documento|\/arquivo|\/anexo|\/download|blob\.core|amazonaws|storage|\/file/i.test(alvo);
}

/**
 * Varre o HTML do lote e devolve os documentos encontrados.
 * @param {string} html  conteúdo bruto da página do lote
 * @param {string} baseUrl  URL da página (para resolver relativos)
 * @param {string} fotoAtual  foto já conhecida (não sobrescreve se já houver)
 */
export function vasculharDocumentos(html, baseUrl, fotoAtual = null) {
  const out = { matricula: null, edital: null, regras: null, laudo: null, foto: fotoAtual || null, anexos: [] };
  if (!html) return out;

  // 1) Mapa href→texto-da-âncora (texto ajuda a classificar quando a URL é opaca).
  const ancoraTexto = new Map();
  const reA = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let a;
  while ((a = reA.exec(html)) !== null) {
    const href = a[1];
    // DECODIFICA ENTIDADES (17/08). O texto da âncora ia CRU para `classificar()`, então um
    // link rotulado "Matr&#xED;cula" nunca casava com RE_MATRICULA — depois de "Matr" vem
    // "&#xED;", não "í" — e o documento virava anexo genérico ou sumia. O cliente lia
    // "Matrícula: no site" com o arquivo publicado na página do leiloeiro.
    // Este classificador serve TODAS as fontes (via enriquecer-lote), não só a PECINI onde o
    // caso apareceu. Note que RE_MATRICULA já carregava um remendo para mojibake de charset
    // ("matrãâ­cula"): era o mesmo problema tratado no sintoma, alargando o regex em vez de
    // normalizar a entrada. Decodificar aqui ataca a causa dos dois.
    const texto = decodificarEntidades(a[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (href && !ancoraTexto.has(href)) ancoraTexto.set(href, texto);
  }

  // 2) Todas as URLs candidatas: atributos href/src + QUALQUER string entre aspas
  //    que pareça URL (pega o JSON do __NEXT_DATA__/estado embutido). Mais caminhos
  //    relativos de documento ("/editais/x.pdf").
  const urls = new Set();
  const push = (u) => { if (u) urls.add(String(u).replace(/&amp;/gi, '&')); }; // decodifica &amp; (URL assinada em atributo HTML)
  let m;
  const reAttr = /(?:href|data-href|src|data-src|data-url|content)\s*=\s*["']([^"']+)["']/gi;
  while ((m = reAttr.exec(html)) !== null) push(m[1]);
  const reQuoted = /["'](https?:\/\/[^"'\\\s]+|\/[A-Za-z0-9_\-./%]+\.(?:pdf|docx?|xlsx?))["']/gi;
  while ((m = reQuoted.exec(html)) !== null) push(m[1]);
  // URLs escapadas em JSON (\/ vira /, / etc.)
  const reEsc = /https?:(?:\\\/|\\u002[fF]|\/)[^"'\\\s]+\.(?:pdf|docx?|xlsx?)/gi;
  while ((m = reEsc.exec(html)) !== null) push(m[0].replace(/\\u002[fF]/g, '/').replace(/\\\//g, '/'));

  const vistos = new Set();
  for (const raw of urls) {
    const abs = absolutizar(raw, baseUrl);
    if (!abs) continue;
    const label = ancoraTexto.get(raw) || '';
    // Foto: guarda a primeira imagem "de verdade" se ainda não temos foto.
    // Achado 22/09 (qa_invariantes: foto_repetida_como_lote): 100% dos 117 lotes ativos da
    // HASTAPUBLICA gravavam a MESMA foto — o regex de atributos (linha ~325) casa `content=`
    // pra pegar imagem embutida em JSON, mas isso também casa o `content` da tag
    // `<meta property="og:image">` do <head> (imagem de compartilhamento social, uma só pra
    // o site inteiro), e "og.jpg" não batia em nenhuma palavra do filtro de ruído — a
    // primeira ocorrência (a do <head>, sempre antes do HTML do lote) vencia e o `!out.foto`
    // travava nela pro resto da página.
    if (!out.foto && RE_IMG_EXT.test(abs) && !HOST_RUIDO.test(abs)
        && !/sprite|logo|icon|avatar|placeholder|banner|^og[-_]?(image)?\.|opengraph|social[-_]?(share|image)|share[-_]?image|default[-_]?(image|thumb)/i.test(abs.split('/').pop() || '')) {
      // evita capturar ícones pequenos do tema; aceita só jpg/png/webp comuns
      if (/\.(jpe?g|png|webp)(?:[?#]|$)/i.test(abs)) out.foto = abs;
    }
    if (!ehDocumento(abs, label, baseUrl)) continue;
    // Dedup pelo ARQUIVO (chave canônica), não pela URL completa — a querystring
    // volátil (cache-buster/assinatura) fazia o mesmo PDF entrar N vezes.
    const chave = chaveDocCanonica(abs) || abs.split('#')[0];
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    let tipo = classificar(`${label} ${abs}`);
    // Só busca o rótulo do bloco-pai quando label+url não disseram NADA (fallback puro — zero
    // mudança de comportamento pra qualquer fonte cuja âncora já é descritiva, que é a maioria).
    const rotuloBloco = tipo === 'anexo' ? rotuloDoBloco(html, raw) : '';
    if (rotuloBloco) tipo = classificar(`${rotuloBloco} ${label} ${abs}`);
    const nome = (rotuloBloco && /^(visualizar|ver|abrir|baixar|download)$/i.test(label.trim()))
      ? rotuloBloco
      : (label && label.length > 2 ? label : nomeDeUrl(abs)) || 'Documento';
    out.anexos.push({ nome, url: abs, tipo });
    // Primeiro de cada tipo principal vira o link "oficial".
    if (tipo === 'matricula' && !out.matricula) out.matricula = abs;
    if (tipo === 'edital' && !out.edital) out.edital = abs;
    if (tipo === 'regras' && !out.regras) out.regras = abs;
    if (tipo === 'laudo' && !out.laudo) out.laudo = abs;
  }

  // Ordena: matrícula, edital, laudo, regras, proposta, demais — e limita.
  const ordem = { matricula: 0, edital: 1, laudo: 2, regras: 3, proposta: 4, anexo: 5 };
  out.anexos.sort((x, y) => (ordem[x.tipo] - ordem[y.tipo]));
  // Cap POR TIPO nomeado (3): cobre o caso legítimo (edital 1ª/2ª praça + retificação)
  // sem deixar uma página que lista editais de vários leilões explodir a lista.
  const porTipo = {};
  out.anexos = out.anexos.filter((a) => {
    if (a.tipo === 'anexo') return true; // genéricos (certidões/ônus/…) só pelo cap global
    porTipo[a.tipo] = (porTipo[a.tipo] || 0) + 1;
    return porTipo[a.tipo] <= 3;
  });
  out.anexos = out.anexos.slice(0, 25);
  return out;
}
