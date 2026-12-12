/**
 * Utilidades compartilhadas dos parsers `dom` (Passo 2 do motor fetch × parse) —
 * alfa / hasta / nordeste. Fonte SPA renderizada: og tags vêm vazias (shell), então o
 * TÍTULO e cidade/UF saem do SLUG da URL ("leilao-de-fazenda-em-manhumirim-mg",
 * "128-001-imovel-rural-com-46-hectares-amargosa-bahia") e os VALORES saem do texto
 * renderizado por RÓTULO ("Valor da Avaliação", "Lance Mínimo") — nunca max/min cego
 * (lição emiliomatos), porque a página renderizada também carrega o carrossel de
 * OUTROS lotes com os próprios "LANCE MÍNIMO".
 */

import { anexoEhMatricula } from '../../api/_matricula-nome.js';

export const num = s => parseFloat(String(s || '').replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
// VALOR QUE VEIO DE PAYLOAD JSON (30/09): número JS ou string em formato de máquina ("41194.8").
// `num` é para texto pt-BR ("41.194,80") e trata o ponto como milhar — no payload da NORDESTE o lance
// de R$ 41.194,80 virou R$ 411.948 (e a avaliação de um lote, R$ 15.920,00 → R$ 1,59 mi). Só cai no
// `num` quando o texto tem cara de pt-BR (vírgula decimal ou ponto de milhar seguido de 3 dígitos).
export const numPayload = v => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const t = String(v ?? '').trim();
  if (/^-?\d+(\.\d+)?$/.test(t) && !/^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t);
  return num(t);
};
export const plaus = v => (v >= 1000 && v <= 500_000_000) ? v : 0;
export const titleCase = s => String(s || '').toLowerCase().replace(/(^|\s|'|-)([a-zà-ú])/g, (_, a, b) => a + b.toUpperCase())
  .replace(/\b(De|Do|Da|Dos|Das|E|Em|No|Na)\b/g, m => m.toLowerCase()).replace(/^\w/, c => c.toUpperCase());

// HTML renderizado → texto corrido (sem script/style), para os matches por rótulo.
export const textoDe = html => String(html || '')
  .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ');

// Igual a `textoDe`, mas preserva QUEBRA DE LINHA por elemento de bloco — aproxima o
// `document.body.innerText` do navegador (o `dumpDetalhe` do recon usa innerText de verdade;
// o motor `dom` só entrega `page.content()`, HTML cru). Necessário quando o layout é
// TABELA ou linhas rotulo/valor empilhadas: `textoDe` colapsa tudo num espaço só e destrói a
// vizinhança entre rótulo e valor (ex.: JELEILOES/RIGOLON — o rótulo de uma coluna/linha some
// dentro do texto corrido de outra).
export function textoComLinhas(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/td|\/th)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ')
    .replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n')
    .split('\n').map(l => l.trim()).filter(Boolean).join('\n');
}

// 1º R$ logo após um rótulo ("Valor da Avaliação", "Lance Mínimo", "Avaliação"…).
// A PRIMEIRA ocorrência é a do lote aberto; as seguintes são carrossel/relacionados.
export function valorPorRotulo(txt, rotuloRe) {
  const re = new RegExp(rotuloRe.source + String.raw`[^R]{0,40}R\$\s*([\d.]+,\d{2})`, rotuloRe.flags.includes('i') ? 'i' : '');
  return plaus(num((txt.match(re) || [])[1]));
}

// Título legível a partir do slug: "leilao-de-fazenda-em-manhumirim-mg" →
// "Leilão de Fazenda em Manhumirim/MG" (melhor que shell sem og).
// 21/09 (achado ao vivo do dono): ALBERTOMACEDOLEILOES tem pelo menos 1 lote cujo "slug" da
// URL é o UUID cru do lote (ex.: "df8b5dbe-9ba7-4572-9393-687f783292e0"), não um slug
// descritivo. Sem essa guarda, o resto da função trata o UUID como texto normal e produz
// "Df8b5dbe 9ba7 4572 9393 687f783292e0" como título — plausível o bastante pra passar
// despercebido, mas não descreve o imóvel. Retorna null (mesmo contrato de "não consegui",
// já tratado pelos chamadores) em vez de inventar um título a partir de um identificador.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function tituloDeSlug(slug) {
  if (UUID_RE.test(String(slug || '').trim())) return null;
  const limpo = String(slug || '').replace(/^[\d-]+/, '').replace(/[-_]+/g, ' ').trim();
  if (!limpo) return null;
  let t = titleCase(limpo).replace(/\bLeilao\b/gi, 'Leilão').replace(/\bImovel\b/gi, 'Imóvel');
  // UF no fim do slug: " … Manhumirim Mg" → " … Manhumirim/MG".
  t = t.replace(/\s([A-Za-z]{2})$/, (m, uf) => UFS.has(uf.toUpperCase()) ? `/${uf.toUpperCase()}` : m);
  return t.slice(0, 180);
}

// Cidade/UF do fim do slug: "…-em-manhumirim-mg", "…-campo-grande-ms". Palavras compostas
// entram na cidade até um conector; melhor esforço — quem tem rótulo no DOM sobrescreve.
export function cidadeUFDeSlug(slug) {
  // Descarta um TIPO genérico no início ("imovel-são-josé-...-pr", KLEILOES 16/09): sem
  // conector em/no/na/de/do/da antes da cidade, o 3º fallback (sem âncora no início) captura
  // TUDO antes do UF — inclusive a palavra de tipo, que não é cidade ("Imovel Sao Jose Dos
  // Pinhais" em vez de "Sao Jose Dos Pinhais"). Nas fontes com conector isso já não acontecia
  // (o conector isola a cidade); aqui é rede de segurança pro caso sem conector nenhum.
  const s = String(slug || '').replace(/^(?:imovel|imoveis|casa|apartamento|apto|terreno|sala|loja|galpao|predio|chacara|sitio|fazenda|barracao)-/i, '');
  // `.*` GULOSO antes do conector: pega o ÚLTIMO "em/no/na…" — senão "leilao-de-fazenda-
  // em-manhumirim-mg" capturava "fazenda-em-manhumirim" como cidade (teste de mesa 21/08).
  // "de/do/da" tentam DEPOIS, separado: nome de cidade composto em português frequentemente
  // TEM "da/do/de" dentro ("Nova América da Colina") — tentar esse grupo primeiro cortava a
  // cidade no ÚLTIMO conector interno e devolvia só o pedaço final ("Colina", JELEILOES
  // 07/09: "imovel-c-10-alq-em-nova-america-da-colina-pr" saía cidade "Colina"). "em/no/na"
  // quase nunca aparece DENTRO de um nome de cidade brasileiro — por isso vem primeiro.
  const m = s.match(/^.*-(?:em|no|na)-([a-z0-9-]+?)-([a-z]{2})\/?$/i)
    || s.match(/^.*-(?:de|do|da)-([a-z0-9-]+?)-([a-z]{2})\/?$/i)
    || s.match(/([a-z-]+?)-([a-z]{2})\/?$/i);
  if (!m) return { cidade: null, estado: null };
  const uf = m[2].toUpperCase();
  if (!UFS.has(uf)) return { cidade: null, estado: null };
  return { cidade: titleCase(m[1].replace(/-/g, ' ')).slice(0, 60) || null, estado: uf };
}

export const UFS = new Set(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']);

// Estado por extenso no slug (nordeste: "…-amargosa-bahia") → sigla.
export const UF_POR_NOME = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE',
  'distrito-federal': 'DF', 'espirito-santo': 'ES', goias: 'GO', maranhao: 'MA',
  'mato-grosso': 'MT', 'mato-grosso-do-sul': 'MS', 'minas-gerais': 'MG', para: 'PA',
  paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI', 'rio-de-janeiro': 'RJ',
  'rio-grande-do-norte': 'RN', 'rio-grande-do-sul': 'RS', rondonia: 'RO', roraima: 'RR',
  'santa-catarina': 'SC', 'sao-paulo': 'SP', sergipe: 'SE', tocantins: 'TO',
};

// DESCRIÇÃO SINTÉTICA (10/09, mesma revisão geral do fix de foto acima). 7 dos 8 parsers desta
// família cravavam `descricao: null` sem NUNCA tentar extrair (nordeste/albertomacedo/simon/
// leje/rocha/alfa e, na prática, leilaoindex — só casa no formato de 1 linha que o próprio
// código já documentava como raro). Só HASTA extrai de verdade (rótulo "Descrição:" próprio).
//
// O fallback NÃO varre o texto bruto: cidade/título já foram contaminados por banner de
// cookies/menu nesta mesma família antes (HANDOFF 07/09, RIGOLON/GIORDANO) — repetir a
// varredura só para descrição arriscaria o mesmo. Em vez disso monta uma linha a partir de
// área/cidade/UF/avaliação — campos que o PRÓPRIO parser já validou.
//
// DELIBERADAMENTE SEM `tipo`: a 1ª versão incluía o rótulo do tipo inferido, e o teste (ver
// scripts/testes/foto-e-descricao-nao-ficam-nulas-na-familia-dom.mjs) pegou o problema antes
// do push — `inferirTipo` cai para "terreno" sempre que titulo+url contém a palavra "lote", e
// TODA URL desta família é `.../lote/<id>`. Sem nenhum campo real preenchido, isso rotulava
// "Terreno" um imóvel sobre o qual não se sabe NADA — plausível e errado (a mesma forma nº10
// do CLAUDE.md). Menos rico sem o tipo, mas nunca inventa uma classificação sem lastro.
export function sintetizarDescricao(det) {
  const partes = [];
  if (det.area_m2 > 0) partes.push(`${Math.round(det.area_m2).toLocaleString('pt-BR')} m²`);
  if (det.cidade && det.estado) partes.push(`${det.cidade}/${det.estado}`);
  if (!partes.length) return null;
  const local = partes.join(' — ');
  return det.valor_avaliacao > 0
    ? `${local} · avaliação R$ ${det.valor_avaliacao.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
    : local;
}

// Linha de imoveis_leilao — mesma forma do montarRow do leilaopro-parse (o runner upserta
// por fonte_id). `id` já vem extraído pelo idDaUrl da fonte.
export function montarRowDom(url, det, tenant, id, inferirTipo) {
  const va = det.valor_avaliacao || 0, vm = det.valor_minimo || 0;
  const tipo = inferirTipo(det.titulo || '', url);
  return {
    fonte: tenant.fonte, fonte_id: `${tenant.fonte.toLowerCase()}_${id}`,
    titulo: det.titulo || `Imóvel ${tenant.leiloeiro} ${id}`,
    tipo,
    modalidade: det.modalidade,
    cidade: det.cidade || null, estado: det.estado || null,
    valor_avaliacao: va, valor_minimo: vm, area_m2: det.area_m2 || 0,
    descricao: det.descricao || sintetizarDescricao(det),
    link_edital: det.link_edital || url, url_lote: url, link_foto: det.link_foto || null,
    numero_matricula: det.numero_matricula || null, link_matricula: det.link_matricula || null,
    anexos: det.anexos || [],
    leiloeiro: tenant.leiloeiro, data_leilao: det.data_leilao || null, data_leilao_2: det.data_leilao_2 || null,
    // 30/11 (#543): o parser que LÊ a forma de pagamento na página manda `det.forma_pagamento`; sem leitura, segue à vista.
    forma_pagamento: det.forma_pagamento || 'a_vista',
    ativo: true,
    viavel: va > 0 ? (1 - vm / va) >= 0.3 : null,
    score_viabilidade: va > 0 ? Math.min(100, Math.round((1 - vm / va) * 150)) : 30,
    desconto_percentual: va > 0 ? Math.round((1 - vm / va) * 100) : null,
    atualizado_em: new Date().toISOString(),
  };
}

// Palavras de TIPO que aparecem capitalizadas ANTES da cidade em títulos de card
// ("Imóvel Rural Matos Costa/SC") — sem excluí-las, o "Cidade/UF" bare abaixo devolve o
// tipo colado na cidade (achado 07/09, SIMONLEILOES: "Imóvel Rural Matos Costa" em vez de
// "Matos Costa"). Léxico pequeno de propósito: só o que já apareceu grudado numa cidade.
// Preposições entram na lista porque, em texto TODO MAIÚSCULO ("...EM RIO DE JANEIRO/RJ"),
// a heurística de "palavra Capitalizada = início de nome próprio" não distingue "EM" de
// "RIO" — as duas têm 1ª letra maiúscula igual. Achado 07/09 (LEJE): sem isto, a cidade saía
// "Em Rio De Janeiro".
// "Fechar"/"Home": achado 07/09 (RIGOLONLEILOES/GIORDANOLEILOES, dump real) — um botão
// "FECHAR" + link "Home" de um menu/modal aparecem coladinhos, no texto linearizado, bem
// antes do título de verdade do item ("FECHAR Home Jales/SP - Imóveis..." → cidade real é
// só "Jales", o resto é chrome do site, não descrição do lote).
// "Regi[ãa]o": mesmo achado — mas aqui a contaminação vem do PRÓPRIO título do leilão em
// CAIXA ALTA ("...DA 15ª REGIÃO EM RIBEIRÃO PRETO/SP..."), não de chrome — sem isto, a
// mesma armadilha de maiúscula do "Em" acima faz "REGIÃO" sobreviver ao strip porque só
// "EM" (já na lista) vinha depois dela, nunca antes.
// "V[íi]deo"/"Outros": achado 07/09 (LEJE, dump real) — aba "Vídeo" + link "Outros Lotes"
// coladinhos antes do nome da cidade ("Vídeo Outros Lotes Resende/RJ" → cidade real é só
// "Resende"). "Lote" virou "Lotes?" pra cobrir o plural desse mesmo achado.
const RE_TIPO_NAO_CIDADE = /^(Im[óo]vel|Direitos?|Rural|Urbano|Apartamento|Casa|Sobrado|Terreno|Comercial|Loja|Galp[ãa]o|Sala|Pr[ée]dio|Lotes?|Fechar|Home|Regi[ãa]o|V[íi]deo|Outros|Em|Na|No|Nas|Nos|De|Do|Da|Dos|Das)$/i;

// "Cidade/UF" solta no corpo, SEM o prefixo "cidade de"/"município de" que `cidadeUF`
// (leilaopro-parse) exige — para sites cujo texto só escreve "Matos Costa/SC" puro. Cidade
// pode ter conector interno minúsculo ("Rio de Janeiro/RJ" — mesma lição da
// `cidadeUFDeSlug`: se o regex não aceitar "de/do/da" DENTRO do nome, corta a cidade no
// meio). `desde` permite pular um preâmbulo (menu, breadcrumb) antes de procurar.
const RE_CIDADE_UF_BARE = /\b([A-ZÀ-Ÿ][A-Za-zÀ-ÿ]+(?:\s(?:d[aeo]s?|e|[A-ZÀ-Ÿ][A-Za-zÀ-ÿ]+)){0,3})\/([A-Z]{2})\b/;
// PREFIXO ANTES DA CIDADE (22/10, #292): em "Casa em Campo Grande/MS", "Registro de Imóveis de São Paulo/SP" ou
// "Lote de terreno de 450m² em Maracaju/MS" o trecho antes de "/UF" traz tipo e preposição. Tira palavras do
// INÍCIO enquanto forem minúsculas, número ou do léxico abaixo — "São José do Rio Preto" fica inteira (cortar no
// último " de " daria "Rio Preto").
const PREFIXO_NAO_CIDADE = /^(?:casas?|apartamentos?|terrenos?|lotes?|im[óo]ve(?:l|is)|fazendas?|s[ií]tios?|ch[áa]caras?|salas?|galp[ãa]o|[áa]reas?|pr[ée]dios?|glebas?|registro|oficial|cart[óo]rio|comarca|munic[íi]pio|cidade|bairro|rua|avenida|situad[oa]|localizad[oa]|conjunto|comercial|residencial|rural|urbano|direitos?|fra[çc][ãa]o|ideal|n[º°o]?|em|no|na|de|da|do|dos|das)$/i;
export function semPrefixoCidade(s) {
  const p = String(s || '').trim().split(/\s+/);
  while (p.length > 1 && (/^[a-zà-ÿ\d(]/.test(p[0]) || PREFIXO_NAO_CIDADE.test(p[0]))) p.shift();
  return p.join(' ');
}

// "NESTA CIDADE" + CARTÓRIO (24/10, #310). Matrícula transcrita diz "um terreno situado NESTA CIDADE, no bairro…"
// e só nomeia a cidade no fim: "…matriculado sob o nº 41.686 do 2º Cartório de Registro de Imóveis de Uberlândia
// (MG)". O "nesta cidade" é a cidade do próprio registro — é PROVA, não palpite. Só vale com as duas metades: sem
// o "nesta cidade/neste município" a comarca do cartório pode cobrir vários municípios (o NAKAKOGUE recusa juízo
// como cidade pelo mesmo motivo). O texto vem em CAIXA ALTA com acento fora do lugar ("REGÍSTRO") — tolerado.
const RE_NESTA_CIDADE = /\b(?:nest[ae]|dest[ae])\s+(?:cidade|munic[íi]pio|comarca)\b/i;
const RE_CARTORIO_DE = /reg[íi]stro\s+(?:geral\s+)?de\s+im[óo]veis\s+(?:da\s+comarca\s+)?de\s+([A-Za-zÀ-ÿ']+(?:\s+(?:de|do|da|dos|das)?\s*[A-Za-zÀ-ÿ']+){0,3}?)\s*(?:[/(–-]\s*([A-Za-z]{2})\b|[,.;)]|$)/i;
export function cidadeNestaCidade(txt) {
  const t = String(txt || '');
  if (!RE_NESTA_CIDADE.test(t)) return { cidade: null, estado: null };
  const m = t.match(RE_CARTORIO_DE);
  if (!m) return { cidade: null, estado: null };
  return { cidade: titleCase(m[1].trim()), estado: m[2] ? m[2].toUpperCase() : null };
}

export function cidadeUFBare(txt, desde = 0) {
  const texto = String(txt || '');
  // Janela curta primeiro (rápido, evita casar algo errado num texto grande) — mas alguns
  // sites (RIGOLONLEILOES etc.) abrem com um banner de cookies ("Centro de preferências de
  // privacidade... Cookies essenciais... Cookies de publicidade...") que sozinho passa de
  // 1800 chars, empurrando a Cidade/UF real pra fora da janela inteira (achado 07/09, dump
  // real: 0 de 9 lotes de 3 tenants achavam cidade — o texto todo era banner). Sem fallback
  // pro texto inteiro, o preâmbulo "vence" e a função nunca alcança o conteúdo de verdade.
  const m = texto.slice(desde, desde + 1800).match(RE_CIDADE_UF_BARE) || texto.slice(desde).match(RE_CIDADE_UF_BARE);
  if (!m) return { cidade: null, estado: null };
  const palavras = m[1].split(/\s+/);
  while (palavras.length > 1 && RE_TIPO_NAO_CIDADE.test(palavras[0])) palavras.shift();
  return { cidade: titleCase(palavras.join(' ')), estado: m[2] };
}

// Lê uma <table> HTML de verdade (via <tr>/<td|th>) e devolve as linhas como arrays de
// células já limpas de tag — útil quando o valor mora numa COLUNA cujo rótulo é o cabeçalho
// da tabela, não um rótulo imediatamente antes do valor (o que `valorPorRotulo` espera).
// Ex.: ALBERTOMACEDOLEILOES (tabela PRAÇA/ABERTURA/ENCERRAMENTO/INICIAL) e JELEILOES.
export function linhasDeTabela(html) {
  return [...String(html || '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((tr) =>
    [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((td) =>
      td[1].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim()));
}

// PDFs no HTML renderizado → anexos {tipo, nome, url} (mesma taxonomia do leilaopro-parse).
export function anexosDeHtml(html, urlBase) {
  const anexos = [];
  let link_edital = null, link_matricula = null;
  // 20/09 (pedido do dono: "os documentos que precisamos, independente do formato"): era só
  // `.pdf` — LEILAOBRASIL/LUTHERO (mesma infra Suporte Leilões) publicam edital em `.doc`/
  // `.docx`, e ficavam invisíveis aqui. Mesmo conjunto de extensões de RE_DOC_EXT (api/_doc-
  // scan.js), o extrator genérico que já reconhece qualquer formato de documento real.
  for (const m of String(html || '').matchAll(/href=["']([^"']+\.(?:pdf|docx?|xlsx?|odt|rtf)[^"']*)["']/gi)) {
    let abs; try { abs = new URL(m[1], urlBase).href; } catch { continue; }
    const low = abs.toLowerCase();
    // 11/12: o nome do arquivo vem CODIFICADO ("1._Matr%C3%ADcula_x.pdf", ALFA) e /matr[íi]cula/ sobre a URL crua
    // nunca casava — 56 lotes da ALFA com a "Certidão de Matrícula" na página e o selo apagado.
    const ehMatr = anexoEhMatricula('', abs);
    const tipo = /edital/.test(low) && !ehMatr ? 'edital' : (ehMatr || /laudo/.test(low)) ? 'matricula' : 'outro';
    if (anexos.some(a => a.url === abs)) continue;
    anexos.push({ tipo, nome: tipo === 'edital' ? 'Edital' : ehMatr ? 'Matrícula' : tipo === 'matricula' ? 'Matrícula / Laudo do bem' : 'Documento', url: abs });
    if (tipo === 'edital' && !link_edital) link_edital = abs;
    if (tipo === 'matricula' && !link_matricula) link_matricula = abs;
  }
  return { anexos, link_edital, link_matricula, link_foto: fotoDeHtml(html, urlBase) };
}

// FOTO DE CAPA (10/09, achado da revisão geral pedida pelo dono: "garantir que temos os
// documentos, anexos, fotos e informações"). Nenhum dos 8 parsers desta família (leilaoindex/
// nordeste/albertomacedo/hasta/simon/leje/rocha/alfa — 10 fontes) jamais tentava capturar
// foto: o campo saía de `det.link_foto` em `montarRowDom`, mas nenhum `parseDetalhe` o
// preenchia — medido em produção como 0% em toda a família (ex.: GIORDANOLEILOES). Diferente
// de `extrairGenerico` (scraper-core.mjs), estas fontes são SPA/shell renderizados — og:tags
// vêm vazias (ver cabeçalho do arquivo) — então a única saída real é varrer os <img> do HTML
// JÁ RENDERIZADO (motor `dom`, Puppeteer) e descartar o que for chrome do site.
//
// Adicionada AQUI (não em cada parser) porque todo chamador já espalha o retorno desta função
// (`...docs`) na sua `parseDetalhe` — herda o fix sem tocar nenhum dos 8 arquivos.
//
// Sem HTML real para validar neste sandbox (rede bloqueada até para os sites-fonte — só
// leiloeiro pago/whitelisted responde daqui), o filtro é DELIBERADAMENTE conservador: uma
// foto errada (logo, ícone, banner) é pior que nenhuma foto, então a lista de descarte cobre
// os padrões de chrome mais comuns e exige extensão de imagem de verdade. Validação real
// acontece no dry-run automático do `scraper-dom.yml` (push nesta branch, Chromium de
// verdade, zero Bright Data) — ver HANDOFF.
// `loading(?!=)` — NÃO `loading` solto (achado 11/09, validado em produção real): a palavra
// batia no ATRIBUTO padrão `loading="lazy"`, que o Next.js (e boa parte da web moderna) grava
// em QUALQUER <img>, foto de lote incluída — a regra pensada pra pegar "spinner de loading"
// descartava a foto certa 100% das vezes em qualquer site com lazy-load nativo. Confirmado:
// dispatch real do scraper-dom.yml em produção manteve NORDESTE em 0% foto mesmo depois do
// fix do proxy /_next/image (abaixo), porque TODO <img> de lá tem `loading="lazy"`; SIMONLEILOES
// só escapou porque a 1ª foto da galeria por acaso não carregava esse atributo. O negativo de
// lookahead deixa passar `loading="lazy"` mas continua pegando `class="loading-spinner"` etc.
// LISTA DESALINHADA COM O TRIGGER DO BANCO (14/09, achado ao investigar por que o log do run
// dizia "GIORDANOLEILOES foto 100%" e o banco continuava com a mesma fatia sem foto). Existe
// `public.foto_placeholder()`/`trg_foto_placeholder_nula` justamente para pegar a imagem
// GENÉRICA de "sem imagem" que o PRÓPRIO site do leiloeiro serve pra lote sem foto — e ela
// nula o `link_foto` DEPOIS de gravar. O problema: a extração aqui só continha `sem-imagem` e
// `no-image` (com hífen); o SQL cobre `sem_imagem`, `sem-foto`, `nao-disponivel`,
// `indisponivel`, `lote-default`/`default-lote` e `img-padrao` também — 14 dos 37 lotes
// relidos do GIORDANOLEILOES nesta rodada bateram nesses padrões que só o SQL conhecia. Cada
// um: `fotoDeHtml` aceitava a URL do placeholder como se fosse foto real (contava "100%" no
// log), o trigger corrigia o dado no banco, e a fila (`planejarAlvo`) só enxergava "sem foto"
// de novo no próximo ciclo — o log mentia sobre o que a extração realmente achou. Trazer o
// MESMO léxico pra cá deixa o log honesto E dá a `fotoDeHtml` uma chance real de achar outra
// imagem da galeria quando a página tem um placeholder ANTES da foto de verdade.
/**
 * FOTO PELO META DA PÁGINA DO LOTE (22/10, #289): og:image / twitter:image / JSON-LD image, já com o filtro
 * anti-logo. Só o meta — o fallback "primeira <img>" (fotoDeHtml) pegaria logo de comitente. Medido em 22/10:
 * ALFA, HASTA, RJLEILOES e WEBLEILOES publicam a foto do lote no og:image e gravavam link_foto nulo.
 */
export function fotoDoMeta(html, base) {
  const h = String(html || '');
  const meta = (k) => (h.match(new RegExp(`<meta[^>]+(?:property|name)=["']${k}["'][^>]+content=["']([^"']+)["']`, 'i'))
    || h.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${k}["']`, 'i')) || [])[1];
  let ld = null;
  const m = h.match(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i);
  if (m) { try { const j = JSON.parse(m[1].trim()); ld = j?.image?.url || (Array.isArray(j?.image) ? j.image[0] : j?.image) || null; } catch { /* JSON-LD inválido: fica o og */ } }
  for (const c of [meta('og:image'), meta('og:image:secure_url'), meta('twitter:image'), ld]) {
    if (!c || typeof c !== 'string') continue;
    let u; try { u = new URL(c.replace(/&amp;/g, '&'), base).href; } catch { continue; }
    if (/^https?:/.test(u) && !RE_IMG_DESCARTA.test(u)) return u;
  }
  return null;
}

export const RE_IMG_DESCARTA = /logo|favico|sprite|avatar|placeholder|spinner|loading(?!=)|blank\.(?:gif|png)|pixel|[íi]cone?|banner-?topo|header|footer|whatsapp|selo|badge|social|sem[-_]?imagem|sem[-_]?foto|no[-_]?image|no[-_]?picture|cadastre[-_]?se\d*\.|\/banner[-_]?\d*\.|\/banners\/|banner[-_]?modal|modal[-_]?cadastro|n[ãa]o[-_]?dispon[íi]vel|indispon[íi]vel|lote[-_]?default|default[-_]?lote|img[-_]?padrao|(?:\/|_|-)tj[a-z]{2}[-_](?:com[-_])?sigla|bras[aã]o[-_.]|logo[-_]?tj|justi[cç]a[-_](?:do[-_]trabalho|federal|estadual)/i;
export function fotoDeHtml(html, urlBase) {
  for (const m of String(html || '').matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    // 20/09: era UMA alternação só (`(?:data-src|...|src)`), e regex casa na posição MAIS À
    // ESQUERDA da tag, não na ordem da alternação — se `src` (placeholder) vier ANTES de
    // `data-src` (foto real) na marcação, o que é o padrão-padrão de toda lib de lazy-load
    // (jQuery Lazy/lazysizes/lozad), o placeholder vencia e a foto real nunca era vista (o
    // `continue` de `data:`/extensão abaixo descarta a tag INTEIRA, sem olhar `data-src`).
    // Tentativas em ORDEM DE PRIORIDADE explícita corrige: o atributo de lazy-load sempre
    // vence quando presente, não importa a posição no HTML.
    let src = (tag.match(/\bdata-src=["']([^"']+)["']/i) || [])[1]
      || (tag.match(/\bdata-lazy-src=["']([^"']+)["']/i) || [])[1]
      || (tag.match(/\bdata-original=["']([^"']+)["']/i) || [])[1]
      || (tag.match(/\bsrc=["']([^"']+)["']/i) || [])[1];
    // srcset="url1 1x, url2 2x…" — 1º candidato antes da vírgula/descritor de densidade.
    // Medido 10/09: NORDESTE (Next.js/next-image) e SIMONLEILOES ficaram em 0% foto mesmo
    // com o fix acima — plataformas que usam `srcset` sem `src` puro (lazy-load responsivo)
    // não tinham NENHUM candidato pra esta função examinar.
    if (!src) {
      const srcset = (tag.match(/\bsrcset=["']([^"']+)["']/i) || [])[1];
      if (srcset) src = srcset.split(',')[0].trim().split(/\s+/)[0];
    }
    if (!src || /^data:/i.test(src)) continue;
    if (RE_IMG_DESCARTA.test(tag)) continue;

    // Proxy de otimização do Next.js (`/_next/image?url=<encoded>&w=..&q=..`): o `src` NUNCA
    // termina em extensão de imagem (termina em "&q=NN") — é a foto real embutida no parâmetro
    // `url=` que decide. Confirmado em dado real (recon 11/09, HANDOFF pendência 6): NORDESTE e
    // SIMONLEILOES (ambos Next.js) passam TODA imagem por este proxy, inclusive as fotos reais
    // do lote — por isso ficavam 0% mesmo com o fallback de srcset acima (o candidato existia,
    // só nunca passava no teste de extensão).
    let alvo = src;
    const mProxy = src.match(/\/_next\/image\?url=([^&]+)/i);
    if (mProxy) {
      try { alvo = decodeURIComponent(mProxy[1]); } catch { continue; }
      // Asset ESTÁTICO do build (`_next/static/...`) é gráfico genérico do site (placeholder/
      // fundo), nunca a foto de um lote específico — era o candidato errado do NORDESTE antes
      // de existir a foto real. "comitentes/" é o logo do CLIENTE do leilão (banco/seguradora/
      // vara), não do imóvel — mesmo recon, era o 1º candidato incorreto sem este descarte.
      if (/\/_next\/static\/|\/comitentes\//i.test(alvo)) continue;
    }
    if (!/\.(jpe?g|png|webp)(?:[?#]|$)/i.test(alvo.split(/[?#]/)[0])) continue;
    const w = Number((tag.match(/\bwidth=["']?(\d+)/i) || [])[1] || 0);
    const h = Number((tag.match(/\bheight=["']?(\d+)/i) || [])[1] || 0);
    if ((w && w < 80) || (h && h < 80)) continue;   // ícone com dimensão pequena explícita
    try { return new URL(alvo, urlBase).href; } catch { continue; }
  }
  return null;
}

/**
 * NÃO É IMÓVEL? (25/09, achado do dono: moto "Honda/C100 Biz" da Rigolon aparecendo como terreno).
 * Leiloeiros de catálogo misto (Rigolon/Giordano pela HOME, Leilão Brasil, Luthero) publicam
 * veículo, trator, carreta e máquina na mesma listagem dos imóveis, e o motor gravava tudo em
 * `imoveis_leilao` — 30 lotes assim no acervo em 25/09. Exige sinal FORTE de bem móvel (RENAVAM,
 * placa, "Marca/Modelo", motocicleta, trator…) E nenhuma palavra de imóvel: lote misto ("Lote de
 * terreno e FIAT/UNO") continua entrando, porque tem um terreno.
 */
// Limites de palavra por LETRA Unicode, não `\b`: em JS `\b` não vê "Á"/"Ô" como letra, e
// "Áreas"/"Ônibus" no início de palavra nunca casavam (1º teste: o complexo industrial da Rontan
// — "Áreas - Máquinas" — saía como não-imóvel).
const P = (alt) => new RegExp(`(?<!\\p{L})(?:${alt})(?!\\p{L})`, 'iu');
const RE_BEM_MOVEL_PALAVRA = P('ve[ií]culos?|motos?|sucatas?|renavam|chassi|motocicletas?|motoneta|ciclomotor|autom[oó]vel|caminh[aã]o|caminhonete|semirreboque|reboque|trator(?:es)?|carretas?|empilhadeira|retroescavadeira|colheitadeira|[oô]nibus|embarca[çc][aã]o|jet ?ski|semoventes?|bovinos?|m[aá]quinas?|equipamentos?|dobradeiras?|tornos? mec[aâ]nicos?|prensas?|guilhotinas?|ferramentas?|compressor(?:es)?|geradores?|mobili[aá]rios?|eletrodom[eé]sticos?|eletr[oô]nicos?|geladeiras?|refrigeradores?|fog[oõ]es|fog[aã]o|frigobar|lavadoras?|televisor(?:es)?|smart ?tv|notebooks?|celulares?|sucata de|ca[çc]ambas?|cont[aê]ineres?|containers?|fardos?|esteiras?|distribuidor(?:es)? de calc[aá]rio|pneus?|rodas? aro|lumin[aá]rias?|grade aradora|lote contendo');
// 29/11 (#371): caçamba, contêiner, fardos, esteira, distribuidor de calcário — lotes da Prefeitura de Arapuá/MG na PW
// ("LOTE CONTENDO CAÇAMBA BASCULANTE…") gravados como terreno.
// 06/11: geladeira/fogão/TV entraram na lista — a Bolsa de Leilões (eletrodomésticos da logística reversa) pôs 64
// "terrenos" de R$ 1–8 mil no acervo e o LEILAOBRASIL um "Televisor AOC… e frigobar".
// Marca SEM barra, com modelo e ANO ("Renault Megane 1.6 B - 99/00", "I/PEUGEOT 206 SOLEIL - 2000")
// — o 1º seco real (25/09) deixou passar esses dois; a barra não é regra, o ano é.
// 29/11 (#371): + M.BENZ/MBENZ, MARCOPOLO/MPOLO, BUSSCAR, VOLARE, AGRALE — 20 ônibus da Flex ("M.benz/mpolo Torino -
// 2013/2014") entraram como "terreno": o título não casava marca nenhuma e a descrição cita a GARAGEM onde estão.
const RE_MARCA_ANO = /\b(honda|yamaha|suzuki|fiat|volkswagen|chevrolet|ford|renault|toyota|hyundai|scania|iveco|mercedes|m\.?\s?benz|marcopolo|mpolo|busscar|volare|agrale|citroen|peugeot|nissan|mitsubishi|kia|jeep|bmw|audi|volvo)\b[^\n]{0,60}?(\b(19|20)\d{2}\b|\b\d{2}\s*\/\s*\d{2}\b)/i;
const RE_MARCA_MODELO = /\b(honda|yamaha|suzuki|fiat|vw|volkswagen|chevrolet|gm|ford|renault|toyota|hyundai|scania|iveco|mercedes|m\.?\s?benz|marcopolo|mpolo|agrale|reb|citroen|peugeot|nissan|mitsubishi)\s*\/\s*[a-z0-9]|\bplacas?[:\s]+[a-z]{3}[-\s]?\d/i;
const RE_IMOVEL = P('im[oó]veis|im[oó]vel|terrenos?|casas?|apartamentos?|galp[aã]o|barrac[aã]o|sala comercial|pr[eé]dio|fazenda|s[ií]tio|ch[aá]cara|gleba|[aá]reas?|lotes? urbanos?|edifica[çc][aã]o|edif[ií]cio|garagem|vagas?|box|complexo industrial|m²|m2');
// "MOTOR CASA" (15/11, HASTA 12301 "RENAULT/MARIMAR MCA06.CH (MOTOR CASA)"): motorhome. O "CASA" casava no RE_IMOVEL e o
// veículo entrava ativo como tipo casa. Veículo-habitação é bem MÓVEL e a palavra "casa" dele não conta como imóvel.
const RE_VEICULO_HABITACAO = /motor[\s-]?casa|motor[\s-]?home|casa[\s-]rodante|trailer/gi;
const semVeiculoHabitacao = (t) => String(t || '').replace(RE_VEICULO_HABITACAO, ' ');
const movel = (t) => RE_BEM_MOVEL_PALAVRA.test(t) || RE_MARCA_MODELO.test(t) || RE_MARCA_ANO.test(t) || /motor[\s-]?casa|motor[\s-]?home|casa[\s-]rodante/i.test(t);
// `titulo` (opcional) decide sozinho quando é bem móvel SEM palavra de imóvel: a descrição de máquina cita
// o "galpão"/"área" onde ela está (Flex 2940/1, "01 Dobradeira Manual", 22/10) e o texto todo passava.
export function naoEhImovel(texto, titulo) {
  const t = String(texto || '');
  if (titulo && movel(String(titulo)) && !RE_IMOVEL.test(semVeiculoHabitacao(titulo))) return true;
  return movel(t) && !RE_IMOVEL.test(semVeiculoHabitacao(t));
}

// Puro (testável): a MESMA foto em 3+ lotes DIFERENTES da mesma rodada não é foto do lote — é
// imagem genérica do evento/leiloeiro servida com nome em hash, que nenhuma regex de nome pega.
// 30/09: NORDESTE gravou o mesmo PNG num sítio na BA e em dois terrenos em Tietê/SP (invariante
// `foto_repetida_como_lote`). Anula link_foto e tira a URL de `fotos`; devolve quantos mexeu.
export function anularFotoRepetida(rows, minimo = 3) {
  const uso = new Map();
  for (const r of rows) {
    if (!r?.link_foto) continue;
    const s = uso.get(r.link_foto) || new Set();
    s.add(String(r.titulo || r.fonte_id || ''));
    uso.set(r.link_foto, s);
  }
  const genericas = new Set([...uso].filter(([, t]) => t.size >= minimo).map(([u]) => u));
  let n = 0;
  for (const r of rows) {
    if (Array.isArray(r?.fotos)) {
      const f = r.fotos.filter((u) => !genericas.has(u));
      if (f.length !== r.fotos.length) r.fotos = f; // [] explícito: nulo seria desfeito por trg_imovel_fotos_nao_encolhem
    }
    if (r?.link_foto && genericas.has(r.link_foto)) { r.link_foto = (Array.isArray(r.fotos) && r.fotos[0]) || null; n++; }
  }
  return n;
}
