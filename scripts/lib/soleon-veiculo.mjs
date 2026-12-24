// Página de VEÍCULO da plataforma Soleon (24/12) — funções puras, usadas por scripts/scraper-soleon.mjs.
import { decodificarEntidades } from '../../api/_texto-imovel.js';

const texto = (html) => decodificarEntidades(String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');

// Nome das PARTES do processo não vai para o anúncio: o bloco cita exequente/executado e o antigo dono.
export const semNomeDeParte = (f) => String(f || '')
  .replace(/\b(?:Exequente|Executad[oa]|Requerente|Requerid[oa]|Autor|R[ée]u)\s*:\s*.*?(?=\s+(?:Exequente|Executad[oa]|Requerente|Requerid[oa]|Autor|R[ée]u|Vara|Comarca|Processo)\s*:|\s+Local de Exposi|$)/g, ' ')
  .replace(/,?\s*registrad[oa]\s+em\s+nome\s+de\s+[^,.;]{3,80}/gi, '')
  .replace(/\s+/g, ' ').trim();

export function fichaVeiculoSoleon(html) {
  const txt = texto(html);
  // Primeiro os fins de sempre; sem eles (Gutemberg, Lance Leilões, Carstens), a ficha vai até o rodapé "CONTATOS"
  // — sem esta saída o lote ficava com o título genérico "VEÍCULO CONSERVADO" e sem marca, ano nem cidade.
  const ficha = (txt.match(/Detalhes do Lote\s*(?:Compartilhar:\s*)?(.{20,2500}?)\s*(?:Consultar Documenta|J[áa] fez seu Cadastro)/i) || [])[1]
    || semNomeDeParte((txt.match(/Detalhes do Lote\s*(?:Compartilhar:\s*)?(.{20,2500}?)\s*CONTATOS\b/) || [])[1] || '') || null;
  const marcaModelo = ficha ? ((ficha.match(/Marca\/Modelo:\s*(.+?)\s+(?:Placa|Ano|Cor|Chassi|Renavam|Local|Combust)/i) || [])[1] || null) : null;
  const locs = ficha ? [...ficha.matchAll(/,\s*([A-ZÀ-Ý][A-Za-zÀ-ÿ' ]{2,40}?)\s*\/\s*([A-Z]{2})\b/g)] : [];
  // "Cidade: Joinville / SC" é o campo do site; vence o texto solto.
  const campo = ficha ? ficha.match(/\bCidade:\s*([A-ZÀ-Ý][A-Za-zÀ-ÿ' ]{2,40}?)\s*\/\s*([A-Z]{2})\b/) : null;
  // "DETRAN - SP (MUNICIPIOS DE PERUIBE)": pátio de UM município. Com dois ou mais, não se escolhe.
  const detran = txt.match(/DETRAN\s*-\s*([A-Z]{2})\s*\(\s*MUNIC[IÍ]PIOS?\s+DE\s+([^),]{3,40})\)/i);
  const loc = campo || locs[locs.length - 1] || (detran && !/\sE\s/i.test(detran[2]) ? [null, tituloCidade(detran[2]), detran[1].toUpperCase()] : null);
  const ano = ficha ? ficha.match(/\bano(?:\s*\/\s*modelo)?\s*:?\s*((?:19|20)\d{2})\s*\/\s*((?:19|20)\d{2})\b/i) : null;
  return { ficha, marcaModelo, cidade: loc ? loc[1].trim() : null, estado: loc ? loc[2] : null, ano: ano ? `${ano[1]}/${ano[2]}` : null };
}
const tituloCidade = (s) => s.trim().toLowerCase().replace(/(^|\s)(?!d[aeo]s?\s)(\S)/g, (m, a, b) => a + b.toUpperCase());

// VENDA DIRETA: o preço fica sozinho em `id="lance_inicial"`, sem o rótulo "Lance Inicial" — o leitor geral caía na
// avaliação (Carstens: R$ 10.000,00 no lugar de R$ 7.690,07).
export function precoVendaDiretaSoleon(html) {
  if (!/label_lote\s+venda_direta/.test(String(html || ''))) return null;
  const m = String(html).match(/id=["']lance_inicial["'][^>]*>\s*R\$\s*([\d.]+,\d{2})/);
  return m ? Number(m[1].replace(/\./g, '').replace(',', '.')) || null : null;
}

// Ids cujo CARTÃO na listagem começa com "SUCATA": seriam abertos um a um só para serem recusados
// (Lance Leilões: 273 de 294), tomando a vaga dos veículos inteiros na rodada.
export function idsDeSucataSoleon(html) {
  const ids = new Set();
  for (const m of String(html || '').matchAll(/\/item\/(\d+)\/detalhes[^"']*["'][^>]*>\s*<h5[^>]*>\s*SUCATA\b/gi)) ids.add(m[1]);
  return ids;
}
