/**
 * COLETA DIRETA DO ÍNDICE (09/12, dono: "no Tomba, em Feira de Santana, há bem mais imóveis à venda do que o Índice
 * mostrou"). Módulo PURO (Edge e Node, sem fetch): monta os endereços das listagens e lê as amostras do que o banco
 * buscou por pg_net (grátis). Quem busca é o banco (indice_coleta_pedir/ler); quem grava é indice_coleta_gravar.
 *
 * Por que existe — medido em 09/12 (Feira de Santana/BA, casa):
 *  - a pesquisa por IA devolveu 2, 10 e 9 amostras nas três rodadas do dia (Gemini, 3–9 s), com links inventados
 *    (OLX "regiões de Porto Alegre" para uma casa de Feira, home de portal no lugar do anúncio);
 *  - as listagens dos portais ABREM pelo pg_net: ZAP 1.091 casas à venda na cidade, VivaReal 1.093, Chaves na Mão 730,
 *    todas com schema.org (ld+json) trazendo URL, preço e área de 30 anúncios por página — inclusive por BAIRRO;
 *  - imobiliária local também abre: Kadosh (633 imóveis, página com cartões em HTML).
 * O "challenge-platform" do Cloudflare aparece no HTML dos portais, mas é o script passivo: a página vem inteira (200).
 *
 * ORDEM (pedido do dono): imobiliária LOCAL primeiro, portal depois. A ordem vale no pedido (a fila de cada rodada começa
 * pelas locais) e no rótulo (`origem` = 'imobiliaria' | 'portal').
 */
import { ehAmostraDeLeilao } from './_valor-mercado.js';

export const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export const slug = (s) => norm(s).replace(/\s+/g, '-');

const UF_NOME = { AC: 'acre', AL: 'alagoas', AP: 'amapa', AM: 'amazonas', BA: 'bahia', CE: 'ceara', DF: 'distrito-federal',
  ES: 'espirito-santo', GO: 'goias', MA: 'maranhao', MT: 'mato-grosso', MS: 'mato-grosso-do-sul', MG: 'minas-gerais', PA: 'para',
  PB: 'paraiba', PR: 'parana', PE: 'pernambuco', PI: 'piaui', RJ: 'rio-de-janeiro', RN: 'rio-grande-do-norte',
  RS: 'rio-grande-do-sul', RO: 'rondonia', RR: 'roraima', SC: 'santa-catarina', SP: 'sao-paulo', SE: 'sergipe', TO: 'tocantins' };

// Segmento do Índice → caminho de cada portal (conferidos ao vivo em 09/12; "imoveis-comerciais" do ZAP deu 404 e
// comercial fica de fora até alguém conferir o caminho certo — melhor nenhuma página que uma página errada).
const ZAP_TIPO = { casa: 'casas', apartamento: 'apartamentos', terreno: 'terrenos-lotes-condominios' };
const CHAVES_TIPO = { casa: 'casas', apartamento: 'apartamentos', terreno: 'terrenos' };
const ESPECIES = ['venda', 'locacao'];

/**
 * Endereços de listagem de UMA cidade (e, se vier, de um bairro), na ordem: locais → portais.
 * `locais`: [{ plataforma: 'tokko', base: 'https://kadoshimob.com.br', nome: 'Kadosh', paginas: 27 }].
 * Devolve [{ url, fonte, origem, parser, tipo, especie, cidade, uf, bairro }]. Terreno não se aluga (regra do dono).
 */
export function alvosDaCidade({ cidade, uf, bairro = null, tipos = ['casa', 'apartamento', 'terreno'], paginas = 1, locais = [] }) {
  const UF = String(uf || '').toUpperCase();
  const c = slug(cidade);
  if (!c || !/^[A-Z]{2}$/.test(UF)) return [];
  const b = bairro ? slug(bairro) : null;
  const base = { cidade: String(cidade).trim(), uf: UF, bairro: bairro || null };
  const out = [];
  // Locais: a listagem da imobiliária é da cidade dela (não filtra por bairro); o tipo/espécie vêm de cada cartão.
  if (!b) {
    for (const l of locais || []) {
      if (l?.plataforma !== 'tokko' || !/^https:\/\//.test(String(l.base || ''))) continue;
      const raiz = String(l.base).replace(/\/+$/, '');
      for (let p = 1; p <= Math.max(1, Number(l.paginas) || 1); p++) {
        out.push({ ...base, url: p === 1 ? `${raiz}/imoveis` : `${raiz}/imoveis/pagina-${p}/`, fonte: l.nome || new URL(raiz).hostname,
          origem: 'imobiliaria', parser: 'tokko', tipo: null, especie: null });
      }
    }
  }
  for (let p = 1; p <= Math.max(1, paginas); p++) {
    for (const tipo of tipos) {
      for (const especie of ESPECIES) {
        if (tipo === 'terreno' && especie === 'locacao') continue;
        const zt = ZAP_TIPO[tipo], ct = CHAVES_TIPO[tipo];
        if (zt) {
          const loc = `${UF.toLowerCase()}+${c}${b ? `++${b}` : ''}`;
          out.push({ ...base, tipo, especie, origem: 'portal', parser: 'ldjson', fonte: 'ZAP Imóveis',
            url: `https://www.zapimoveis.com.br/${especie === 'venda' ? 'venda' : 'aluguel'}/${zt}/${loc}/${p > 1 ? `?pagina=${p}` : ''}` });
        }
        if (ct) {
          out.push({ ...base, tipo, especie, origem: 'portal', parser: 'ldjson', fonte: 'Chaves na Mão',
            url: `https://www.chavesnamao.com.br/${ct}-${especie === 'venda' ? 'a-venda' : 'para-alugar'}/${UF.toLowerCase()}-${c}/${b ? `${b}/` : ''}${p > 1 ? `?pg=${p}` : ''}` });
        }
      }
    }
  }
  return out;
}

/** VivaReal: mesma base do ZAP (mesmo grupo, mesmos IDs) — só para o bairro, onde vale a segunda leitura. */
export function alvoVivaRealBairro({ cidade, uf, bairro, tipo = 'casa', especie = 'venda' }) {
  const est = UF_NOME[String(uf || '').toUpperCase()];
  const vt = { casa: 'casa_residencial', apartamento: 'apartamento_residencial' }[tipo];
  if (!est || !vt || !bairro) return null;
  return { cidade, uf: String(uf).toUpperCase(), bairro, tipo, especie, origem: 'portal', parser: 'ldjson', fonte: 'VivaReal',
    url: `https://www.vivareal.com.br/${especie === 'venda' ? 'venda' : 'aluguel'}/${est}/${slug(cidade)}/bairros/${slug(bairro)}/${vt}/` };
}

const num = (v) => {
  if (v == null) return 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const s = String(v).replace(/[^\d.,]/g, '');
  // "1.234,56" (pt-BR) ou "1234.56"/"1234" (JSON): vírgula decimal só quando há vírgula.
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s.replace(/\.(?=\d{3}(\D|$))/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const areaDe = (fs) => {
  if (!fs) return 0;
  const v = num(fs.value);
  if (v > 0) return v;
  const m = String(fs.unitText || '').match(/([\d.,]+)\s*m/i);
  return m ? num(m[1]) : 0;
};
// "Casa para comprar com 80 m², 2 quartos, 1 banheiro em  Tomba, Feira de Santana" → "Tomba"
const localDoNome = (nome) => {
  const m = String(nome || '').match(/\bem\s+([^,]+),\s*([^,]+)$/i);
  return m ? { bairro: m[1].trim(), cidade: m[2].trim() } : null;
};
const enderecoValido = (s) => {
  const t = String(s || '').trim().replace(/,\s*$/, '');
  return t && !/n[ãa]o\s+dispon/i.test(t) && t.length >= 4 ? t.slice(0, 180) : null;
};
const tipoDoTexto = (s) => {
  const t = norm(s);
  if (/apartament|apto|cobertura|flat|kitnet|studio|loft/.test(t)) return 'apartamento';
  if (/\bcasa\b|sobrado|residencia/.test(t)) return 'casa';
  if (/terreno|\blote\b|\barea\b/.test(t)) return 'terreno';
  if (/sala|loja|galpao|predio|ponto|comercial/.test(t)) return 'comercial';
  return null;
};

function tentaJSON(t) { try { return JSON.parse(t); } catch (e) { return null; } }   // bloco ld+json quebrado: só ignora esse bloco

/** Itens {url, preco, area, bairro, endereco, nome} dos blocos ld+json de uma listagem (ZAP/VivaReal e Chaves na Mão). */
export function itensLdJson(blocos, { cidade } = {}) {
  const out = [];
  for (const bruto of blocos || []) {
    const j = typeof bruto === 'string' ? tentaJSON(bruto) : bruto;
    if (!j || typeof j !== 'object') continue;
    // ZAP / VivaReal: ItemList de Product
    if (j['@type'] === 'ItemList' && Array.isArray(j.itemListElement)) {
      for (const e of j.itemListElement) {
        const it = e?.item;
        if (!it || it['@type'] !== 'Product') continue;
        const loc = localDoNome(it.name);
        // Título que nomeia OUTRA cidade (anúncio patrocinado/"veja também"): não é oferta desta cidade.
        const outraCidade = !!(cidade && loc && norm(loc.cidade) !== norm(cidade));
        out.push({ url: it.url || it.offers?.url, preco: num(it.offers?.price ?? it.offers?.priceSpecification?.price), area: areaDe(it.floorSize),
          bairro: outraCidade ? null : (loc?.bairro || null), endereco: enderecoValido(it.address?.streetAddress), nome: it.name || '', outraCidade });
      }
    }
    // Chaves na Mão: RealEstateListing com offers.itemListElement de Offer
    if (j['@type'] === 'RealEstateListing' && Array.isArray(j.offers?.itemListElement)) {
      for (const o of j.offers.itemListElement) {
        const io = o?.itemOffered || {};
        const regiao = String(io.address?.addressRegion || '');
        const outraCidade = !!(cidade && regiao && norm(regiao.split(',')[0]) !== norm(cidade));
        out.push({ outraCidade, url: o.url || io['@id'], preco: num(o.price), area: areaDe(io.floorSize), bairro: String(io.address?.addressLocality || '').trim() || null,
          endereco: enderecoValido(io.address?.streetAddress), nome: o.name || '' });
      }
    }
  }
  return out;
}

/** Cartões do modelo Tokko/"Union" (Kadosh): href, título, local, m², valor de venda e/ou de locação. */
export function itensTokko(cartoes, { base, cidade } = {}) {
  const out = [];
  for (const h of cartoes || []) {
    const href = String(h).match(/href="(\/(comprar|alugar|comprar-ou-alugar)\/[a-z]{2}\/([^/"]+)\/([^/"]+)\/([^/"]+)\/(\d+))"/i);
    if (!href) continue;
    const [, caminho, , cid, brr, tipoSlug] = href;
    if (cidade && norm(cid.replace(/-/g, ' ')) !== norm(cidade)) continue;
    const titulo = (String(h).match(/<h3[^>]*>([^<]+)<\/h3>/i) || [])[1] || '';
    const local = (String(h).match(/class="localizacao"[\s\S]*?<span>([^<]+)<\/span>/i) || [])[1] || '';
    const bairro = (local.split(' - ')[0] || brr.replace(/-/g, ' ')).trim();
    const util = num((String(h).match(/<span>([\d.,]+)<\/span><span>\s*m²\s*útil/i) || [])[1]);
    const total = num((String(h).match(/<span>([\d.,]+)<\/span><span>\s*m²\s*total/i) || [])[1]);
    const tipo = tipoDoTexto(tipoSlug.replace(/-/g, ' ')) || tipoDoTexto(titulo);
    const area = tipo === 'terreno' ? (total || util) : (util || total);
    const url = `${String(base || '').replace(/\/+$/, '')}${caminho}`;
    for (const [rotulo, especie] of [['Venda', 'venda'], ['Loca', 'locacao']]) {
      const v = String(h).match(new RegExp(`<small>${rotulo}[^<]*</small>\\s*<h5>\\s*R\\$\\s*([\\d.,]+)`, 'i'));
      if (v) out.push({ url, preco: num(v[1]), area, bairro, endereco: null, nome: titulo, tipo, especie });
    }
  }
  return out;
}

// Faixas de sanidade NA ESCRITA (a leitura aplica de novo a faixa por tipo). Fora delas é área ou preço errado no
// anúncio (ex.: "1 m²", aluguel cadastrado como venda), não mercado.
const FAIXA = { venda: [100, 200000], locacao: [1, 500] };

/**
 * Converte o que a página trouxe em linhas para `indice_coleta_gravar`. `alvo` = o que foi pedido (tipo/espécie da
 * página, fonte, origem). Descarta: sem área, sem preço, leilão, outra cidade, terreno para alugar, R$/m² absurdo.
 * Devolve { amostras, descartadas: { motivo: n } } — o motivo do descarte fica contado, não some.
 */
export function amostrasDaPagina(alvo, { blocos = [], cartoes = [] } = {}) {
  const descartadas = {};
  const conta = (m) => { descartadas[m] = (descartadas[m] || 0) + 1; };
  const itens = alvo?.parser === 'tokko'
    ? itensTokko(cartoes, { base: (() => { try { return new URL(alvo.url).origin; } catch (e) { return ''; } })(), cidade: alvo.cidade })
    : itensLdJson(blocos, { cidade: alvo?.cidade });
  const amostras = [];
  const vistos = new Set();
  for (const it of itens) {
    const tipo = it.tipo || alvo.tipo;
    const especie = it.especie || alvo.especie;
    if (!/^https:\/\//i.test(String(it.url || ''))) { conta('sem_url'); continue; }
    if (it.outraCidade) { conta('outra_cidade'); continue; }
    if (!tipo || !especie) { conta('tipo_desconhecido'); continue; }
    if (tipo === 'terreno' && especie === 'locacao') { conta('terreno_locacao'); continue; }
    if (!(it.preco > 0)) { conta('sem_preco'); continue; }
    if (!(it.area >= 10)) { conta('sem_area'); continue; }
    if (ehAmostraDeLeilao({ url: it.url, titulo: it.nome, fonte: alvo.fonte })) { conta('leilao'); continue; }
    const vm2 = especie === 'venda' ? Math.round(it.preco / it.area) : Math.round((it.preco / it.area) * 100) / 100;
    const [lo, hi] = FAIXA[especie];
    if (vm2 < lo || vm2 > hi) { conta('fora_da_faixa'); continue; }
    const bairro = it.bairro || alvo.bairro;
    if (!bairro && !it.endereco) { conta('sem_ancora'); continue; }
    const chave = `${it.url}|${especie}`;
    if (vistos.has(chave)) { conta('repetida_na_pagina'); continue; }
    vistos.add(chave);
    amostras.push({ cidade_norm: norm(alvo.cidade).replace(/\s+/g, ''), uf: alvo.uf, bairro_norm: norm(bairro) || null, tipo, especie,
      valor_total: Math.round(it.preco), area_m2: Math.round(it.area * 100) / 100, valor_m2: vm2, url: it.url.slice(0, 500),
      endereco: it.endereco, fonte: `${alvo.fonte} (coleta direta)`, origem: alvo.origem === 'imobiliaria' ? 'imobiliaria' : 'portal' });
  }
  return { amostras, descartadas, lidos: itens.length };
}

/**
 * Janela desta rodada numa lista longa de alvos: `fatia` endereços a partir de um ponto que anda com a HORA. Sem
 * estado guardado — a fila inteira é percorrida em ceil(n / fatia) horas e recomeça. Locais vêm primeiro na lista, então
 * cada volta começa por elas.
 */
export function fatiaDaHora(alvos, fatia, agoraMs = Date.now()) {
  const n = (alvos || []).length;
  if (!n || !(fatia > 0)) return [];
  if (fatia >= n) return alvos.slice();
  const voltas = Math.ceil(n / fatia);
  const hora = Math.floor(agoraMs / 3600000);
  const ini = (hora % voltas) * fatia;
  return alvos.slice(ini, ini + fatia);
}
