/**
 * Parser puro do CARD de imóvel do WEBLEILÕES — reescrito em 07/10, depois que o site
 * reestruturou as URLs e o coletor passou a trazer ZERO (pendência #148).
 *
 * O QUE MUDOU, medido na página viva (workflow _temp-recon-webleiloes, 07/10 22:21 e 22:25):
 *  · `/busca?categoria=imoveis` e `/leiloes` agora devolvem HTTP 404 — duas das três rotas
 *    do coletor morreram. Só `/imoveis` está de pé, com 49 lotes em 2 páginas.
 *  · o endereço do lote saiu de `/oferta/{leilao|venda-direta}/imoveis/…id-NNN` para
 *    `/imoveis/<categoria>/<uf>/<cidade>/<slug>-<uf>-<ID>`. Não há mais `/oferta/` nem
 *    `id-NN` em NENHUM dos 243 links da página — por isso o seletor antigo achava zero.
 *  · a MODALIDADE sumiu da URL e passou a viver no texto do card ("Extrajudicial Aberto …").
 *  · em compensação o card ganhou o que faltava: as DATAS e os VALORES de cada praça.
 *
 * A URL nova é a fonte boa de categoria, UF, cidade e id (são segmentos, não texto solto);
 * o card é a fonte de modalidade, valores e datas. Cada campo vem de onde é menos ambíguo.
 */
import { normalizarTipo } from '../../api/_tipo.js';

const BASE = 'https://www.webleiloes.com.br';

// /imoveis/<categoria>/<uf>/<cidade>/<slug>-<uf>-<ID>
const RE_LOTE = /^\/imoveis\/([a-z0-9-]+)\/([a-z]{2})\/([a-z0-9-]+)\/(.+?)-(\d+)$/i;

const titulo = (s) => String(s || '').toLowerCase().replace(/(?:^|\s|-)(\S)/g, (c) => c.toUpperCase());
const brl = (s) => (s ? parseFloat(String(s).replace(/R\$\s*/g, '').replace(/\./g, '').replace(',', '.').trim()) || 0 : 0);

/** Separa o caminho de um href absoluto ou relativo; devolve '' se não for do WebLeilões. */
export function caminhoDoHref(href) {
  const h = String(href || '').trim();
  if (!h) return '';
  if (/^https?:\/\//i.test(h)) {
    try {
      const u = new URL(h);
      return /(^|\.)webleiloes\.com\.br$/i.test(u.hostname) ? u.pathname : '';
    } catch { return ''; }   // padrao-ok: href malformado não é lote; a falha É a resposta
  }
  return h.split('?')[0].split('#')[0];
}

/** Dados que só a URL dá, de forma inequívoca. `null` quando o href não é de um lote. */
export function loteDaUrl(href) {
  const m = caminhoDoHref(href).match(RE_LOTE);
  if (!m) return null;
  const [, categoria, uf, cidadeSlug, slug, id] = m;
  return {
    id, categoria, uf: uf.toUpperCase(), cidade: titulo(cidadeSlug.replace(/-/g, ' ')),
    slug, url: `${BASE}/imoveis/${categoria}/${uf}/${cidadeSlug}/${slug}-${id}`,
  };
}

/**
 * Praças do card. Exemplo real (lote 25931, página 2 de 07/10):
 *   "… 25931 · Lote 1 R$ 89.988,01 1º Leilão 24/09/2026 14:00 28/09/2026 14:00 R$ 149.980,01
 *    2º Leilão 28/09/2026 14:00 21/10/2026 14:00 R$ 89.988,01"
 * Cada praça traz DUAS datas — abertura e ENCERRAMENTO — e o valor vem depois delas. A data
 * que interessa é a segunda: o contador do card ("2º leilão encerra em 13D") bate com ela
 * (21/10 é 13 dias depois de 07/10), e é ela que a limpeza horária usa para expirar o lote.
 */
export function pracasDoCard(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ');
  // "Leilão Único" (praça única, sem 1º/2º) é a forma de 12 dos 49 lotes no ensaio em seco de
  // 07/10 — sem ela, saíam todos sem data, e lote sem data nunca expira pela limpeza horária.
  const re = /(?:(\d)[ºo°]\s*Leil[ãa]o|Leil[ãa]o\s+[ÚU]nico)\s+(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})\s+(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2})\s*(?:R\$\s*([\d.]+,\d{2}))?/gi;
  const out = [];
  for (const m of t.matchAll(re)) {
    const [dia, mes, ano] = m[4].split('/');
    out.push({ n: m[1] ? Number(m[1]) : 1, fim: `${ano}-${mes}-${dia}T${m[5]}:00-03:00`, valor: brl(m[6]) });
  }
  return out;
}

/**
 * Monta a linha do acervo a partir do href + texto do card (+ foto, quando houver).
 * Devolve `null` quando o href não é de um lote — chamador descarta.
 */
export function mapaCardWebLeiloes({ href, texto = '', img = '' } = {}) {
  const u = loteDaUrl(href);
  if (!u) return null;
  const t = String(texto || '').replace(/\s+/g, ' ').trim();

  // Valor VIGENTE: o 1º "R$" do card, que vem logo depois de "<ID> · Lote N" e é o valor da
  // praça em andamento (conferido nos dois cards reais: 89.988,01 = o 2º leilão, que é o
  // vigente). Fora desse formato, cai no 1º R$ do texto, como fazia o mapeador antigo.
  const vigente = brl((t.match(/\b\d+\s*·\s*Lote\s*\d+\s*R\$\s*([\d.]+,\d{2})/i) || t.match(/R\$\s*([\d.]+,\d{2})/) || [])[1]);
  const pracas = pracasDoCard(t);
  // AVALIAÇÃO = o MAIOR valor entre as praças. A 1ª praça costuma sair pela avaliação e a 2ª
  // por um mínimo menor (lote 25931: 149.980,01 → 89.988,01, com o selo "40% abaixo no 2º
  // leilão" conferindo). Mas o acervo tem o contrário: no lote 25884 o card imprime 1ª praça
  // R$ 858.000,00 e 2ª R$ 1.811.647,93. Pegar sempre a 1ª ali gravaria "mínimo MAIOR que a
  // avaliação" e um desconto negativo na vitrine; o maior valor é a referência honesta nos
  // dois casos, e no normal dá exatamente a 1ª praça.
  const avaliacao = Math.max(0, ...pracas.map((p) => p.valor));
  // "Venda Direta" primeiro: é a única que liga a reconferência de preço na página do lote
  // (enriquecerDocumentosLote, `reconferirPreco`). O recon de 07/10 não achou nenhuma em
  // /imoveis, mas o acervo tinha 20 ativas na rota antiga — se voltarem, entram certas.
  const modalidade = /\bvenda\s+direta\b/i.test(t) ? 'venda_direta'
    : /\bjudicial\b/i.test(t) && !/\bextrajudicial\b/i.test(t) ? 'judicial' : 'extrajudicial';

  // Título: o trecho entre o contador e o "<ID> · Lote" já vem pronto e com acento
  // ("Casa em Condomínio 44m² Vila Belo Horizonte, Itapetininga/SP"). Sem ele, o slug — que
  // tem a mesma informação, só que sem acento.
  // O contador diz "Encerra em 13D 18:33:58" no lote aberto e "Inicia em 14D …" no que ainda
  // não abriu — o ensaio em seco achou 11 destes caindo no título do slug, sem acento.
  const mt = t.match(/(?:encerra|inicia)\s+em\s+(?:\d+\s*D\s+)?[\d:]+\s+(.*?)\s+\d+\s*·\s*Lote/i);
  const bruto = mt ? mt[1] : titulo(u.slug.replace(/-/g, ' '));
  // O trecho é "<título que termina em Cidade/UF> <Cidade, UF da linha de localização>". Corta
  // logo DEPOIS do primeiro "/UF" — o título fica no padrão do acervo ("…, Sorocaba/SP") e a
  // linha de localização, que repete a cidade, sai. Duas tentativas anteriores erravam por
  // REGEX DE NOME DE CIDADE: com vírgula obrigatória sobrava "Casa 100m² Americana/", e o padrão
  // guloso comia o "SP" do meio. A UF da URL é exata; não há nome de cidade para adivinhar.
  const fimUf = bruto.search(new RegExp(`\\/${u.uf}\\b`));
  const tituloLimpo = (fimUf > 0 ? bruto.slice(0, fimUf + 3) : bruto).trim() || bruto;

  // Área: "1437m²" no título, ou "44m2" no slug. Duas formas, e as DUAS mordem:
  //  · com separador de milhar, o padrão tem de exigir grupos de EXATAMENTE 3 dígitos, senão
  //    "22.677,54 m²" vira 677 m² — lote 33× menor (achado de 03/09, em outro coletor);
  //  · sem separador, exigir grupos de 3 faz "1437m²" virar 437 m² (visto aqui, no lote 25884:
  //    o `\d{1,3}` casa "143", falha no "7m²", e o motor recomeça em "437").
  // Por isso a alternância: ou a forma agrupada INTEIRA, ou uma corrida simples de dígitos.
  const RE_AREA = /(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s*m²/i;
  const am = bruto.match(RE_AREA) || u.slug.match(/(\d+)m2\b/i);
  // Hectare (ensaio de 07/10: "Sítio 14 hectares" saía com área 0). 1 ha = 10.000 m².
  const ha = !am && bruto.match(/(\d+(?:,\d+)?)\s*(?:ha|hectares?)\b/i);
  const area = am ? parseFloat(String(am[1]).replace(/\./g, '').replace(',', '.'))
    : ha ? Math.round(parseFloat(ha[1].replace(',', '.')) * 10000) : 0;

  const p1 = pracas.find((p) => p.n === 1) || pracas[0] || null;
  const p2 = pracas.find((p) => p.n === 2) || null;
  return {
    fonte: 'WEBLEILOES', fonte_id: `webleiloes_${u.id}`,
    titulo: tituloLimpo.slice(0, 180),
    // `tipo` canônico (api/_tipo.js), nunca a categoria crua da URL: a coluna é `tipo` — não
    // existe `categoria` em imoveis_leilao, e o upsert com ela daria 400 no lote inteiro — e a
    // Busca filtra por igualdade exata no conjunto canônico. A categoria da URL ("glebas",
    // "imoveis-rurais") entra junto com o título para desempatar.
    tipo: normalizarTipo(`${u.categoria.replace(/-/g, ' ')} ${tituloLimpo}`),
    modalidade, estado: u.uf, cidade: u.cidade, bairro: '', endereco: '',
    valor_avaliacao: avaliacao, valor_minimo: vigente || avaliacao, area_m2: area || 0,
    descricao: t.slice(0, 500),
    link_edital: u.url, url_lote: u.url,
    link_foto: /^https?:\/\//.test(String(img || '')) ? img : null,
    leiloeiro: 'WebLeilões', forma_pagamento: 'a_vista',
    data_leilao: p1 ? p1.fim : null,
    data_leilao_2: p2 ? p2.fim : null,
  };
}

/**
 * Roda DENTRO da página (page.evaluate) — por isso é autocontida, sem nada de fora do corpo.
 * Mora aqui, e não inline no coletor, para que o ensaio em seco (scripts/recon-webleiloes-seco.mjs)
 * meça exatamente o mesmo código que a coleta de verdade roda.
 * Devolve os cards (href + texto + foto) e o total que a própria página declara.
 */
// `secao` (21/10): a seção de VEÍCULOS usa o mesmo card e a mesma URL, trocando só o 1º segmento
// (/veiculos/<categoria>/<uf>/<cidade>/<slug>-<ID>). Corre no navegador via page.evaluate(fn, secao).
export function extrairCardsWebLeiloes(secao = 'imoveis') {
  const RE_LOTE = new RegExp(`\\/${secao}\\/[a-z0-9-]+\\/[a-z]{2}\\/[a-z0-9-]+\\/.+-(\\d+)(?:[?#]|$)`, 'i');
  const idDe = (h) => (String(h || '').match(RE_LOTE) || [])[1] || null;
  // FOTO (07/10): o ensaio em seco saiu com 0 de 49. O bloco onde o texto do card termina (a
  // parada antecipada abaixo) é IRMÃO do bloco da foto, então "a img dentro do card" não acha
  // nada. A foto é procurada primeiro nos links DO PRÓPRIO LOTE (o card de vitrine embrulha a
  // foto num link para o lote), depois no card. Lê a PROPRIEDADE `src` — já absoluta —, depois
  // `srcset`/`data-src` (lazy-load) e por fim `background-image`.
  const urlDaImg = (img) => {
    if (!img) return '';
    const set = (img.getAttribute('srcset') || img.getAttribute('data-srcset') || '').split(',')[0].trim().split(/\s+/)[0];
    const cand = [img.currentSrc, img.src, img.getAttribute('data-src'), img.getAttribute('data-lazy-src'), set];
    for (const c of cand) {
      if (!c || /^data:/i.test(c)) continue;
      try { return new URL(c, location.href).href; } catch { /* candidato malformado: tenta o próximo */ }
    }
    return '';
  };
  const urlDoFundo = (el) => {
    const m = (el && getComputedStyle(el).backgroundImage || '').match(/url\(["']?(.*?)["']?\)/);
    return m && !/^data:/i.test(m[1]) ? new URL(m[1], location.href).href : '';
  };
  const fotoDoLote = (id, card) => {
    for (const x of document.querySelectorAll('a[href]')) {
      if (idDe(x.getAttribute('href')) !== id) continue;
      const u = urlDaImg(x.querySelector('img')) || urlDoFundo(x) || [...x.querySelectorAll('*')].map(urlDoFundo).find(Boolean);
      if (u) return u;
    }
    return card ? urlDaImg(card.querySelector('img')) : '';
  };
  const vistos = new Set(); const out = [];
  for (const a of document.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') || '';
    const id = idDe(href);
    if (!id || vistos.has(id)) continue; vistos.add(id);
    // O CARD É O MAIOR ANCESTRAL QUE SÓ CONTÉM ESTE LOTE (07/10). A 1ª versão usava
    // `closest('[class*="card"]')` — o ancestral mais PRÓXIMO com "card" na classe — e no site
    // novo esse é o invólucro da FOTO: o ensaio em seco trouxe 49 de 49 cards com texto VAZIO,
    // logo sem valor e sem data. Sobe-se até o nível em que aparece o link de OUTRO lote (aí já
    // é a grade); o último nível antes disso é o card inteiro, sem depender de nome de classe.
    let card = a.parentElement;
    for (let el = a.parentElement, i = 0; el && el !== document.body && i < 15; el = el.parentElement, i++) {
      const outro = [...el.querySelectorAll('a[href]')].some((x) => { const o = idDe(x.getAttribute('href')); return o && o !== id; });
      if (outro) break;
      card = el;
      // Já tem tudo o que o mapeador lê (marca do lote, praças e modalidade)? Para aqui. Sem esta
      // parada, uma página com UM lote só subiria até o <body> e o texto do card seria o menu.
      const t = el.textContent || '';
      if (new RegExp(`\\b${id}\\s*·\\s*Lote`).test(t) && /\d[ºo°]\s*Leil[ãa]o|Leil[ãa]o\s+[ÚU]nico/i.test(t) && /judicial|venda\s+direta/i.test(t)) break;
    }
    out.push({
      href,
      texto: card ? (card.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 600) : '',
      img: fotoDoLote(id, card),
    });
  }
  // "Imóveis 1-32 de 49 itens" — o total que a própria página declara.
  const m = (document.body.innerText || '').match(/(\d+)\s*-\s*(\d+)\s+de\s+(\d+)\s+itens/i);
  return { lotes: out, itens: m ? Number(m[3]) : 0 };
}

/**
 * FOTO GENÉRICA (07/10). O site serve uma imagem "sem foto" DENTRO da pasta de cada lote
 * (`storage/batches/<xx>/<ID>/<hash>_thumb.png`) — a URL muda, o arquivo não. No ensaio em seco
 * de 07/10, o mesmo `4a47a0db…_thumb.png` estava em 17 dos 49 lotes, de Bauru a Maringá. Gravar
 * isso é mostrar ao cliente a mesma figura como se fosse o imóvel (o invariante
 * `foto_repetida_como_lote` existe por causa disso no HASTAPUBLICA, 22/09). Regra: o MESMO nome
 * de arquivo em 2+ lotes diferentes não é foto de lote — fica sem foto, que é a verdade.
 * Muta e devolve `rows`; informa quantas descartou.
 */
export function descartarFotoGenerica(rows) {
  const arquivo = (u) => String(u || '').split('?')[0].split('/').pop();
  const lotesPorArquivo = new Map();
  for (const r of rows || []) {
    if (!r?.link_foto) continue;
    const a = arquivo(r.link_foto);
    if (!lotesPorArquivo.has(a)) lotesPorArquivo.set(a, new Set());
    lotesPorArquivo.get(a).add(r.fonte_id);
  }
  let descartadas = 0;
  for (const r of rows || []) {
    if (r?.link_foto && lotesPorArquivo.get(arquivo(r.link_foto)).size >= 2) { r.link_foto = null; descartadas++; }
  }
  return { rows, descartadas };
}

// ═══ API PÚBLICA (22/12) ════════════════════════════════════════════════════════════════════
// O site virou um app Next.js entre 20 e 21/12: `/imoveis` passou a servir a casca da busca, sem
// nenhum card no HTML, e a coleta caiu para ZERO com HTTP 200 (WEBLEILOES 167 ativos congelados).
// Os lotes agora vêm de uma API JSON que o próprio site chama, sem login:
//   GET /api/core/publico/busca?categoria=imoveis|veiculos&pagina=N → { total, paginas, lotes[] }
//   GET /api/core/publico/lotes/<id>                                → detalhe (descrição, documentos)
// Medido por pg_net em 22/12: 191 imóveis em 8 páginas, 26 veículos em 2. O `codigo` do lote é o
// mesmo número que a URL antiga terminava (22 de 24 da 1ª página casam com o acervo), então o
// fonte_id NÃO muda e a troca não duplica nada. O endereço público do lote mudou para
// `/lote/<slug>-<id>/`, onde `id` é o número interno da API (não o `codigo`).
export const API_WL = `${BASE}/api/core/publico`;

// Mesmo corte de slug do site (bundle 9680, função do link do lote): até 80 caracteres, cortado
// no último hífen depois da posição 20, sem hífen sobrando no fim.
export function urlLoteApiWebLeiloes(l) {
  let s = String(l?.slug || '');
  if (s.length > 80) { s = s.slice(0, 80); const i = s.lastIndexOf('-'); if (i > 20) s = s.slice(0, i); }
  s = s.replace(/-+$/g, '');
  return `${BASE}/lote/${s ? `${s}-` : ''}${l.id}/`;
}

const absWL = (u) => (u ? (/^https?:\/\//i.test(u) ? u : `${BASE}${u}`) : null);
const tituloCidade = (s) => {
  const t = String(s || '').trim();
  // A API manda umas cidades em CAIXA ALTA ("SÃO PAULO") e outras certas ("Olímpia"): só mexe nas primeiras.
  return t && t === t.toUpperCase() ? t.toLowerCase().replace(/(^|\s)(\S)/g, (_, a, b) => a + b.toUpperCase()) : t;
};
const TIPO_DOC = (t) => (/matr[íi]cula/i.test(t) ? 'matricula' : /edital/i.test(t) ? 'edital' : 'outro');

/** Documentos do detalhe da API → anexos no formato do acervo ({url, nome, tipo}). */
export function anexosApiWebLeiloes(det) {
  return (Array.isArray(det?.documentos) ? det.documentos : [])
    .filter((d) => d && d.url)
    .map((d) => ({ url: absWL(d.url), nome: String(d.nome || d.tipo || 'Documento').slice(0, 120), tipo: TIPO_DOC(`${d.tipo} ${d.nome}`) }));
}

/** Praças da API em ordem: [{ n, fim (ISO), valor }]. */
export function pracasApiWebLeiloes(l) {
  return (Array.isArray(l?.pracas) ? l.pracas : [])
    .map((p) => ({ n: Number(p.numero) || 1, fim: p.termino || null, valor: Number(p.valor) || 0 }))
    .sort((a, b) => a.n - b.n);
}

/**
 * Lote de IMÓVEL da API (item da busca + detalhe opcional) → linha do acervo. `null` quando não
 * dá para identificar o lote (sem `codigo`). Valor vigente = `valorInicial` (é o da praça em
 * andamento: no lote 26303, 2ª praça, R$ 777.840,06 = o valor da 2ª praça).
 */
export function mapaApiWebLeiloes(l, det = null) {
  if (!l || !l.codigo) return null;
  const d = det || {};
  const pracas = pracasApiWebLeiloes(l);
  const p1 = pracas.find((p) => p.n === 1) || pracas[0] || null;
  const p2 = pracas.find((p) => p.n === 2) || null;
  // Avaliação: a da API, ou o maior valor entre as praças se este for maior (mesmo critério do card).
  // O site às vezes atualiza o valor da 1ª praça acima da avaliação declarada (lote 26079: R$ 121.356,65
  // × avaliação R$ 120.128,65): o maior dos dois evita desconto negativo na vitrine.
  const avaliacao = Math.max(Number(l.valorAvaliacao) || 0, ...pracas.map((p) => p.valor), 0);
  const vigente = Number(l.valorInicial) || (p1 ? p1.valor : 0);
  const modalidade = l.vendaDireta ? 'venda_direta' : l.judicial ? 'judicial' : 'extrajudicial';
  const area = Number(l.area) > 0 ? (/^ha$/i.test(String(l.areaUnidade || '')) ? Math.round(Number(l.area) * 10000) : Number(l.area)) : 0;
  const url = urlLoteApiWebLeiloes(l);
  const anexos = anexosApiWebLeiloes(d);
  const primeiro = (tipo) => (anexos.find((a) => a.tipo === tipo) || {}).url || null;
  const titulo = String(l.titulo || '').replace(/\s+/g, ' ').trim();
  return {
    fonte: 'WEBLEILOES', fonte_id: `webleiloes_${l.codigo}`,
    titulo: titulo.slice(0, 180),
    tipo: normalizarTipo(`${String(l.subcategoria || '').replace(/-/g, ' ')} ${l.tipo || ''} ${titulo}`),
    modalidade, estado: String(l.uf || '').toUpperCase(), cidade: tituloCidade(l.cidade),
    bairro: String(l.bairro || d.bairro || '').trim(), endereco: String(d.endereco || '').slice(0, 250),
    valor_avaliacao: avaliacao, valor_minimo: vigente || avaliacao, area_m2: area,
    descricao: String(d.descricao || titulo).replace(/\s+/g, ' ').trim().slice(0, 4000),
    link_edital: primeiro('edital') || url, url_lote: url,
    ...(primeiro('matricula') ? { link_matricula: primeiro('matricula') } : {}),
    ...(anexos.length ? { anexos } : {}),
    link_foto: absWL(l.imagem?.full || l.imagem?.min) || null,
    leiloeiro: 'WebLeilões', forma_pagamento: 'a_vista',
    data_leilao: p1 ? p1.fim : null,
    data_leilao_2: p2 ? p2.fim : null,
  };
}
