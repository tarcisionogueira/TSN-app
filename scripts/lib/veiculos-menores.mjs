/**
 * VEÍCULOS DOS SITES MENORES (23/12, pendência 798, pedido do dono: "Ligar agora"). O leitor de cada site já existia para
 * imóvel; aqui fica só o que muda quando o lote é veículo: que links pegar e o título (o de imóvel é o endereço ou o nome
 * do leilão). Puro, sem rede: scripts/testes/veiculos-menores.mjs.
 */
import { tituloDeVeiculo } from './mercadobomvalor-parse.mjs';
import { decodificarEntidades } from '../../api/_texto-imovel.js';
import { RE_MARCA } from './nordeste-veiculo.mjs';
import * as turani from './turani-parse.mjs';
import * as marcus from './marcusvinicius-parse.mjs';
import * as oferta from './suporte-oferta-parse.mjs';

const ANO = '(?:19[5-9]|20[0-4])\\d';
const RE_FICHA = new RegExp(`[\\s,;(–-]+(?:(?:placas?|pl\\.?|plac|renavam|chassis?|fab|fabrica[çc][ãa]o|ano|anos|cor|combust[íi]vel|gasolina|diesel|[áa]lcool|[úu]ltimo|modelo\\s+${ANO}|${ANO}|\\d+\\s+(?:portas|lugares|eixos))(?![a-zà-ú])|modelo\\s*/|(?<=,\\s*)flex\\b)`, 'i');
const RE_PAR = new RegExp(`(${ANO})\\s*[/-]\\s*(${ANO})`);

/** "GM/CORSA WIND, RENAVAM 123, Fab/Mod 1997/1997, cor preta" → "GM/CORSA WIND 1997/1997". */
export function limparNome(texto) {
  let t = String(texto || '').trim().replace(/^lote\s*\d+\s*[-–:]\s*/i, '').replace(/\s*[-–]?\s*lote\s*\d+\s*$/i, '');
  // Quem arremata "direitos" não leva a propriedade do carro (há financiamento): isso tem de continuar no título.
  const direitos = t.match(/^direitos(?:\s+e\s+a[çc][õo]es)?\s+(?:sobre|d[oae]s?)\s+(?:[oa]\s+)?/i);
  if (direitos) t = t.slice(direitos[0].length);
  t = t.replace(/^(?:[0O]?1\s*)?\(?\s*(?:um|uma|01)\s*\)?\s+/i, '').replace(/\bmarca\/modelo\s*:?\s*/i, '').replace(/^(?:ve[íi]culo|autom[óo]vel|automotor)\s*:?\s+/i, '').replace(/^I\s*\/\s*/i, '').replace(/\bIMP\s*\/\s*/i, '')
    .replace(/^CHEV\s*\//i, 'CHEVROLET/').replace(/\bmercede[sz]-?\s?benz\b/i, 'Mercedes-Benz').replace(/^(caminh[ãa]o)\s*,\s*/i, '$1 ').replace(/,\s*mod(?:elo|\.)\s*:?\s+(?=[A-Z][A-Z\d/-]*[\s,])/i, ' ');
  t = tituloDeVeiculo(t);
  // Ano: "1997/1998", "2007 - 2008", "fabricação 2007, modelo 2008", "ano 2011", ou sozinho no fim.
  const um = (re) => (t.match(re) || [])[1];
  const par = t.match(RE_PAR);
  const fab = um(new RegExp(`(?:ano|fab)[^\\d]{0,20}(${ANO})(?![\\d/])`, 'i')), mod = um(new RegExp(`modelo[^\\d]{0,8}(${ANO})(?![\\d/])`, 'i'));
  const so = fab || mod || um(new RegExp(`[\\s,](${ANO})[\\s.;]*$`));
  const anos = par ? [par[1], par[2]] : so ? [fab || so, mod || so] : [];
  // O nome vai até o primeiro dado de ficha (placa, renavam, ano, cor, combustível, portas).
  let nome = t.split(RE_FICHA)[0].replace(/[\s,;:./)–-]+$/, (x, i, tudo) => (x.includes(')') && tudo.includes('(') ? ')' : ''));
  // O tipo sai do título, e estes nomes não dizem o que são.
  if (/^(?:vw|volks\w*)\s*\/\s*\d{1,2}\.\d{3}|^scania\b/i.test(nome)) nome = `Caminhão ${nome}`;
  if (/^honda\s*\/?\s*c\s?100\b/i.test(nome)) nome = `Motocicleta ${nome}`;
  if (/^patrol\b/i.test(nome) || /motor\s+grader/i.test(t)) nome = `Motoniveladora ${nome}`;
  if (!nome) return '';
  return `${direitos ? 'Direitos sobre ' : ''}${nome}${anos.length ? ` ${anos.sort().join('/')}` : ''}`.slice(0, 180);
}
/** O leitor de imóvel cola " - Cidade/UF" no fim; no veículo a cidade já tem campo próprio. */
export function limparTitulo(det) {
  const fim = det?.cidade ? ` - ${det.cidade}/${det.estado}` : null;
  const t = String(det?.titulo || '').trim();
  return limparNome(fim && t.endsWith(fim) ? t.slice(0, -fim.length) : t);
}
// Sem cidade publicada, a UF sai do tribunal do processo — só TJRS e TJSC, a mesma regra (e a mesma medição) do Turani.
const ufDoProcesso = (d) => ({ 21: 'RS', 24: 'SC' }[(String(d || '').match(/\d{7}-\d{2}\.\d{4}\.8\.(\d{2})\.\d{4}/) || [])[1]] || null);
/** Leitor de imóvel → leitor de veículo: o mesmo lote com o título limpo. */
export const comTituloLimpo = (parseDetalhe) => (html, url, opts) => {
  const det = parseDetalhe(html, url, opts?.agora ? opts : undefined);
  return det ? { ...det, estado: det.estado || ufDoProcesso(det.descricao), titulo: limparTitulo(det) } : null;
};

// ── Paulo Botelho: o cabeçalho corta o nome em 30 letras; o nome inteiro abre a descrição ──
export const botelhoDetalhe = (parseDetalhe) => (html, url, opts) => {
  const det = parseDetalhe(html, url, opts?.agora ? opts : undefined);
  if (!det) return null;
  const inicio = String(det.descricao || '').replace(/^\s*\d{1,2}\)\s*/, '').split(/\.\s*(?:[ÚU]ltimo|Avaliad)|Avaliad[oa]/i)[0].slice(0, 260)
    .replace(/ano\s*(?:de\s*)?fabrica[çc][ãa]o:?\s*(\d{4}),?\s*ano\s*(?:do\s*)?modelo:?\s*(\d{4})/i, 'ano $1/$2');
  return { ...det, titulo: limparNome(inicio) || limparTitulo(det) };
};

// ── Turani: /veiculos?page=N, mesmos cartões dos imóveis com outro caminho ──
export const turaniUrls = (html) => turani.extrairUrlsDeLote(String(html || '').replace(/\/imoveis\/(?=\d)/g, '/_/').replace(/\/veiculos\/(?=\d)/g, '/imoveis/'));

// ── Marcus Vinícius: a home lista leilões; entra o que diz veículo (o de imóvel fica no coletor de imóveis) ──
export function marcusEventos(html) {
  const out = new Map();
  for (const m of String(html || '').matchAll(/<a href="(?:https?:\/\/(?:www\.)?marcusviniciusleiloes\.com\.br\/)?leilao\/(\d+)\/([a-z0-9-]*)"[^>]*class="lc"[^>]*data-busca="([^"]*)"/gi)) {
    if (/ve[íi]culo|autom[óo]ve|motocicl|caminh|[ôo]nibus/i.test(`${decodificarEntidades(m[3])} ${m[2].replace(/-/g, ' ')}`)) out.set(m[1], `${marcus.TENANTS.marcusvinicius.base}/leilao/${m[1]}/${m[2]}`);
  }
  return out;
}
export function marcusDetalhe(html, url, opts) {
  const det = marcus.parseDetalhe(html, url, opts?.agora ? opts : undefined);
  if (!det) return null;
  const linha = String(det.descricao || '').split('\n')[0];
  // Frota vendida pela própria prefeitura: a mesma prova que o LeilãoPro já usa para o pátio. O nome dela está no título
  // do leilão ("PREFEITURA MUNICIPAL DE UBAI - MG (veículos e máquinas)").
  const orgao = (String(det.titulo || '').match(/^\s*((?:prefeitura|munic[íi]pio|c[âa]mara)[^(\n]*)/i) || [])[1];
  const fotos = [...new Set([...String(html).matchAll(/data-full="(upload\/img\/[^"]+)"/gi)].map((m) => `${marcus.TENANTS.marcusvinicius.base}/${m[1]}`))];
  return { ...det, titulo: limparNome(linha) || det.titulo, ...(fotos.length ? { fotos, link_foto: fotos[0] } : {}),
    descricao: orgao && det.modalidade !== 'judicial' ? `${det.descricao}\nComitente: órgão público (${orgao.trim()}) — bem do próprio comitente` : det.descricao };
}

// ── Suporte, front "oferta" (Araújo, Fabiano Ayupp, Rymer, DH…): /busca?tipo=Veiculos ──
export function ofertaUrls(html, base) {
  const out = new Map();
  for (const m of String(html || '').matchAll(/href=["']([^"'#]*\/ofertas?\/leilao\/veiculos\/[a-z0-9-]+\/\d+\/(?:id-)?(\d+)\/[^"'#\s]+)["'#]/gi)) {
    try { out.set(m[2], new URL(m[1], base).href); } catch { /* href malformado: ignora o link */ }
  }
  return out;
}
export function ofertaDetalhe(html, url) {
  const det = oferta.parseDetalhe(html, url);
  if (!det) return null;
  // As fotos do lote dividem a pasta /bens/<id>/ da capa; as de outros lotes sugeridos ficam em outra pasta.
  const pasta = (String(det.link_foto || '').match(/^(.*\/bens\/\d+\/)/) || [])[1];
  const todas = pasta ? [...new Set(String(html).match(/https:\/\/static\.suporteleiloes\.com\.br\/[^"'\s]+\/bens\/\d+\/arquivos\/[^"'\s]+\.(?:jpe?g|png|webp)/gi) || [])].filter((u) => u.startsWith(pasta)) : [];
  return { ...det, titulo: limparTitulo(det), ...(todas.length ? { fotos: todas } : {}) };
}

// ── Leiloar: o leitor de imóvel dá "Bem - Cidade/UF" ao que não é imóvel; o nome está na descrição, depois da frase do leilão
//    ("LEILÃO DE BENS EMPRESA TAL. CAMINHÃO …, PLACA …") ──
export const leiloarDetalhe = (parseDetalhe) => (html, url, opts) => {
  const det = parseDetalhe(html, url, opts);
  if (!det) return null;
  const descricao = String(det.descricao || '').split(/\s*var loteEl\b/)[0].trim();
  const bem = descricao.replace(/^LEIL[ÃA]O.*?\.\s+(?=\S)/s, '');
  let titulo = limparNome(bem.split(/;|\.\s/)[0].slice(0, 260));
  // Outros leiloeiros da plataforma abrem a descrição com a vara ou o processo: aí o nome é o do endereço da página.
  const comeco = titulo.replace(/^Direitos sobre /, '').split(/[\s/,-]+/).slice(0, 3);
  if (!comeco.some((p) => RE_MARCA.test(p) || /^(?:moto|carro|caminh|camin|camion|[ôo]nibus|micro|van$|furg|reboque|semi|carreta|motor|p[áa]$|escavadeira|trator|tanque|prancha)/i.test(p))) {
    const slug = (String(url).replace(/[?#].*$/, '').split('/').filter(Boolean).pop() || '').replace(/-em-[a-z0-9-]+$/i, '').replace(/-/g, ' ')
      .replace(/^(?:bem\s+)?(?:\d{1,2}\s+)?(?:uma?\s+)?(?:veiculo\s+)?(?:especie\s+\w+\s+)?(?:marca\s+)?(?:i\s+)?/i, '').trim();
    const par = descricao.match(RE_PAR);
    titulo = slug ? limparNome(`${slug.toUpperCase()}${par && !RE_PAR.test(slug) ? ` ${par[1]}/${par[2]}` : ''}`) : titulo;
  }
  return { ...det, descricao, titulo: titulo || limparTitulo(det) };
};
