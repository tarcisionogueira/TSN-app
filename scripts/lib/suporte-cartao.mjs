// Data do CARTÃO da listagem ("Leilão 21/01/2027"), usada só quando a página do lote não traz a praça (24/12, TriLeilões:
// 3 de 40). Data que já passou não entra: seria o fim de uma rodada anterior.
export function dataDoCartaoSuporte(texto, hoje = new Date().toISOString().slice(0, 10)) {
  const m = String(texto || '').match(/Leil[ãa]o\s+(\d{2})\/(\d{2})\/(20\d{2})/i);
  const d = m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  return d && d >= hoje ? d : null;
}

// DATA DO LEILÃO DO VEÍCULO (24/12). A página do lote não mostra a data em texto, mas traz `var lote = {…"leilao":{"id":…,
// "praca":1,"data1":{"date":"2027-01-22 19:00:00.000000",…},"data2":…,"dataProximoLeilao":…}}` em todos os sites do
// template. `dataProximoLeilao` é a praça da vez; sem ela, a data da praça corrente. O horário é o do fuso declarado.
const FUSO = { 'America/Manaus': '-04:00', 'America/Cuiaba': '-04:00', 'America/Campo_Grande': '-04:00', 'America/Porto_Velho': '-04:00', 'America/Boa_Vista': '-04:00', 'America/Rio_Branco': '-05:00' };
export function dataDoLeilaoSuporte(html) {
  const h = String(html || '');
  const v = h.search(/\bvar lote\s*=\s*\{/);
  if (v < 0) return null;
  const i = h.indexOf('"leilao":{"id"', v);
  if (i < 0) return null;
  const b = h.slice(i, i + 4000);
  const data = (campo) => {
    const m = b.match(new RegExp(`"${campo}":\\{"date":"(20\\d{2}-\\d{2}-\\d{2}) (\\d{2}:\\d{2}:\\d{2})[^"]*"[^}]*?"timezone":"([^"]+)"`));
    return m ? `${m[1]}T${m[2]}${FUSO[m[3].replace(/\\/g, '')] || '-03:00'}` : null;
  };
  const praca = b.match(/"praca":([123])\b/)?.[1] || '1';
  return data('dataProximoLeilao') || data(`data${praca}`) || data('data1');
}

// Lote não aberto nesta rodada (teto de páginas) herda a data do SEU leilão (`/eventos/leilao/<nome>/`), mas só quando
// todos os lotes lidos desse nome concordam: o mesmo nome se repete em leilões diferentes ("leilao-tokio-marine-seguradora").
export const nomeDoLeilaoSuporte = (href) => String(href || '').match(/\/eventos\/leilao\/([^/]+)\/lote\//)?.[1] || null;
export function dataPorLeilaoSuporte(pares) {
  const vistos = new Map();
  for (const { href, data } of pares) {
    const nome = nomeDoLeilaoSuporte(href);
    if (!nome) continue;
    if (!vistos.has(nome)) vistos.set(nome, new Set());
    vistos.get(nome).add(data || null);
  }
  return new Map([...vistos].filter(([, s]) => s.size === 1 && !s.has(null)).map(([n, s]) => [n, [...s][0]]));
}
