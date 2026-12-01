// AS DUAS PRAÇAS DO FEED (01/12, #279). Até aqui `valor_minimo` era o MENOR valor entre as praças (o da 2ª) e
// `data_leilao` a abertura da 1ª: o lote 796 aparecia por R$ 69.502 em 25/01 quando em 25/01 o lance mínimo é
// R$ 115.837 (a 2ª praça, por R$ 69.502, só abre em 28/01) — e a 2ª praça não existia para a busca nem para a
// limpeza. 52 dos 71 lotes do feed têm duas praças. Agora, como no resto do acervo: `valor_minimo`/`data_leilao`
// = a praça VIGENTE (a 1ª que ainda não fechou), `valor_minimo_2`/`data_leilao_2` = a seguinte; o fim de cada
// praça vem do `end_date` do próprio feed (a página do lote só preenche "Fechamento" por JavaScript).
//
// O feed tem ANO DIGITADO ERRADO em alguns lotes (01/12): 2ª praça "começando" em 2024 depois de uma 1ª de 2027
// (762), 2ª praça terminando em 2026 depois de começar em 2027 (641, 690), praça única que termina antes de começar
// (773). A ORDEM do feed está sempre certa — por isso ela é a referência, e não a ordenação por data: início antes do
// fim da praça anterior vira o fim da anterior; fim antes do próprio início vira desconhecido (não inventa data).
export function pracasDoFeed(pracas, valorAval, agora = Date.now()) {
  const iso = (d) => (d ? `${String(d).slice(0, 19)}-03:00` : null);   // o feed escreve hora de Brasília sem fuso
  const ms = (d) => (d ? Date.parse(iso(d)) : NaN);
  const p = [];
  for (const x of (pracas || []).filter((y) => y.startDate)) {
    let ini = x.startDate, fimP = x.endDate || null;
    const ant = p[p.length - 1];
    if (ant?.fim && ms(ini) < ms(ant.fim)) ini = ant.fim;
    if (fimP && ms(fimP) < ms(ini)) fimP = null;
    p.push({ ini, fim: fimP, rate: x.rate });
  }
  if (!p.length) {
    const rates = (pracas || []).map((x) => x.rate).filter((v) => v > 0);
    return { valorMinimo: rates.length ? Math.min(...rates) : valorAval, valorMinimo2: null, dataLeilao: null, dataLeilao2: null, praca1Fim: null, praca2Fim: null };
  }
  // Vigente = a 1ª que não fechou. Fim desconhecido: fecha quando a seguinte abre; a última, nunca (a limpeza decide).
  const fechou = (x, i) => { const f = x.fim ? ms(x.fim) : (p[i + 1] ? ms(p[i + 1].ini) : Infinity); return f < agora; };
  let v = p.findIndex((x, i) => !fechou(x, i));
  if (v < 0) v = p.length - 1;
  const prox = p[v + 1] || null;
  return {
    valorMinimo: p[v].rate > 0 ? p[v].rate : valorAval,
    valorMinimo2: prox && prox.rate > 0 && prox.rate !== p[v].rate ? prox.rate : null,
    dataLeilao: String(p[v].ini).slice(0, 10),
    dataLeilao2: prox ? iso(prox.ini) : null,
    praca1Fim: iso(p[0].fim),
    praca2Fim: p.length > 1 ? iso(p[p.length - 1].fim) : null,
  };
}
