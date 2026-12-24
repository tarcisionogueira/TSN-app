// "TERRENO" COM CASA EM CIMA (24/12, dono: Conceição, Feira de Santana/BA). A Caixa rotula "Terreno" e, no mesmo texto,
// publica 27,15 m² de área total, 111,84 m² de terreno, 1 quarto, sala e cozinha; a matrícula tem a casa averbada. O
// mercadológico guardava só a METRAGEM dos documentos: comparou com lotes e multiplicou R$/m² de terreno pela área da casa
// (R$ 16.984 para um imóvel avaliado em R$ 76.000).
// Conferido nas fotos de 20 lotes "Terreno" da Caixa com área total diferente da do terreno: 18 tinham construção; as
// exceções eram um pasto e um laticínio, ambos em terreno acima de 800 m².
const n = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };
const parecidas = (a, b, tol) => a > 0 && b > 0 && Math.abs(a - b) / b <= tol;

/** Áreas no formato da Caixa ("27.15 de área total, 0.00 de área privativa, 111.84 de área do terreno"), ou null. */
export function areasCaixa(descricao) {
  const t = String(descricao || '');
  const le = (rotulo) => t.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*de [áa]rea ${rotulo}`, 'i'))?.[1];
  const total = le('total'), privativa = le('privativa'), terreno = le('do terreno');
  if (total === undefined || terreno === undefined) return null;
  return { total: n(total), privativa: n(privativa), terreno: n(terreno) };
}

/** O próprio anúncio da Caixa prova que há casa no terreno? { construida, terreno, prova } ou null. `construida` 0 = não declarada. */
export function edificacaoNoAnuncio(descricao) {
  const a = areasCaixa(descricao);
  if (!a) return null;
  const area = a.privativa || a.total;
  const difere = area > 0 && a.terreno > 0 && !parecidas(area, a.terreno, 0.1);
  const construida = difere && area >= 15 ? area : 0;
  if (/[1-9]\d*\s*qto\(s\)/i.test(descricao)) return { construida, terreno: a.terreno, prova: 'cômodos descritos no anúncio' };
  if (construida >= 20 && construida <= 500 && a.terreno <= 800) return { construida, terreno: a.terreno, prova: 'área construída separada da área do terreno no anúncio' };
  return null;
}

/**
 * A matrícula prova que há construção NESTE lote? Há matrícula de outro imóvel gravada em lote de terreno (24/12: a mesma
 * em 13 lotes), então só vale com o número da ficha do lote igual ou com a área do terreno batendo com a do anúncio.
 */
export function edificacaoNaMatricula({ matricula, numeroDoLote, terrenoAnuncio, descricao }) {
  const construida = n(matricula?.areaPrivativaM2), terreno = n(matricula?.areaTerrenoM2);
  if (construida < 15 || construida > 100000) return null;
  if (parecidas(construida, terreno, 0.03) || parecidas(construida, n(terrenoAnuncio), 0.03)) return null; // a área do lote lida como "privativa"
  if (/sem\s+(?:quaisquer\s+)?(?:benfeitorias?|edifica[çc]|constru[çc])/i.test(String(descricao || ''))) return null;
  const so = (v) => String(v || '').replace(/\D/g, '').replace(/^0+/, '');
  const lida = so(matricula?.numeroMatricula), esperada = so(numeroDoLote);
  if (lida && esperada && lida !== esperada) return null;
  const mesma = (lida && lida === esperada) || parecidas(terreno, n(terrenoAnuncio), 0.3);
  return mesma ? { construida, terreno: terreno || n(terrenoAnuncio), prova: 'construção averbada na matrícula' } : null;
}
