/**
 * Relação de imóveis do EDITAL da CAIXA (leilão SFI/consolidação) lida do texto do PDF — 23/12.
 *
 * A Nakakogue publica no site só "Lote 464 - SÃO PAULO - CIDADE: IBITINGA - Casa. Matrícula: 22814. Ofício: 1"; endereço,
 * áreas, cômodos e IPTU estão no anexo do edital, um item por lote com o MESMO número:
 *   464 RUA … N. 215, LT 28 QD I JARDIM … CASA, 30,89 M2 DE ÁREA TOTAL, … MATRÍCULA: 22814 OFÍCIO: 01. <nº do bem> <1º> <2º> <aval>
 * Os itens são sequenciais: o início do próximo é a linha "N+1 …" depois de já ter passado a MATRÍCULA do atual (um
 * "34 QD K" no meio do endereço não vira item). Quem usa confere a matrícula do lote com a do item antes de aplicar.
 */
const RE_CABECALHO = /^(?:-- \d+ of \d+ --|Edital de Leil[ãa]o P[úu]blico.*|(?:decorrentes da )?Aliena[çc][ãa]o$|Fiduci[áa]ria em garantia.*|Aliena[çc][ãa]o Fiduci[áa]ria em garantia.*|Al[ôo] CAIXA:.*|0800 104 0 104.*|Ouvidoria:.*|SAC:.*|\d+\.\d+ v\d+ micro.*|EMPREENDIMENTO.*|BEM|VALOR DE|VENDA|AVALIA[ÇC][ÃA]O|[12]º LEIL[ÃA]O|\(R\$\))$/i;
const RE_LOCAL = /^(?:ESTADO|CIDADE):/i;
const RE_VALORES = /\b\d{12,14}\s+[\d.]+,\d{2}(?:\s+[\d.]+,\d{2}){1,2}/g;
// Coluna estreita do PDF parte a palavra no meio ("MATRÍCUL⏎A: 54295", "APARTAM⏎ENTO,"). Cola só as palavras fixas do edital.
const PALAVRAS = ['MATRÍCULA', 'MATRICULA', 'OFÍCIO', 'OFICIO', 'APARTAMENTO', 'GARAGEM', 'PRIVATIVA', 'TERRENO', 'COZINHA', 'CONDOMÍNIO', 'RESIDENCIAL'];
const RE_PARTIDAS = PALAVRAS.map((p) => [new RegExp(`(?<![A-ZÀ-Ú])${p.split('').join(' ?')}(?![A-ZÀ-Ú])`, 'g'), p]);
const colar = (s) => RE_PARTIDAS.reduce((t, [re, p]) => t.replace(re, p), s);
const so = (s) => String(s || '').replace(/\D/g, '').replace(/^0+/, '');
const br = (s) => Number(String(s).replace(/\./g, '').replace(',', '.')) || 0;

/** Map nº do item → { texto, matricula, area_m2 }. Vazio quando o PDF não tem a relação da CAIXA. */
export function itensDoEditalCaixa(textoPdf) {
  const linhas = String(textoPdf || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !RE_CABECALHO.test(l));
  const out = new Map();
  const ini = linhas.findIndex((l, i) => /^CIDADE:/i.test(l) && /^1\s+\S/.test(linhas[i + 1] || ''));
  if (ini < 0) return out;
  let n = 0, buf = [];
  const fechar = () => {
    if (!n) return;
    // O item termina na matrícula/ofício; o que vier depois (rodapé, próximo capítulo) não é dele.
    const cru = colar(buf.join(' ').replace(RE_VALORES, ' ').replace(/\s+/g, ' ').trim()).replace(/ ([,.;])/g, '$1');
    const m = cru.match(/^([\s\S]*?MATR[ÍI]CULA:\s*([\d.\-/]+)[\s\S]*?OF[ÍI]CIO:\s*\d+)/i);
    if (m && m[1].length <= 1500) {
      const a = (re) => br((m[1].match(re) || [])[1]);
      out.set(n, {
        texto: m[1], matricula: so(m[2]),
        area_m2: a(/([\d.]+(?:,\d+)?)\s*M2\s+DE\s+[ÁA]REA\s+PRIVATIVA/i) || a(/([\d.]+(?:,\d+)?)\s*M2\s+DE\s+[ÁA]REA\s+TOTAL/i) || a(/([\d.]+(?:,\d+)?)\s*M2\s+DE\s+[ÁA]REA\s+DO\s+TERRENO/i),
      });
    }
  };
  for (const l of linhas.slice(ini + 1)) {
    if (RE_LOCAL.test(l)) continue;
    const m = l.match(/^(\d{1,4})\s+(\S.*)$/);
    if (m && Number(m[1]) === n + 1 && (!n || /MATR[ÍI]CULA:\s*\d/i.test(colar(buf.join(' '))))) { fechar(); n++; buf = [m[2]]; } else if (n) buf.push(l);
  }
  fechar();
  return out;
}

/** Item do lote, só com a prova: mesma matrícula nos dois lados. */
export function itemDoLote(itens, numeroLote, matricula) {
  const it = itens?.get(Number(numeroLote));
  return it && it.matricula && it.matricula === so(matricula) ? it : null;
}
