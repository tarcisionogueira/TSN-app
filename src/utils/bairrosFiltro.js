/**
 * BAIRROS SELECIONADOS NA BUSCA (28/12). Um efeito da tela descartava "bairro que não existe na
 * cidade" comparando com a lista AINDA NÃO CARREGADA (vazia): ao voltar do imóvel ou dar F5, todo
 * bairro escolhido sumia e a busca reabria na cidade inteira. Lista vazia não é "nenhum é válido".
 * Regra: só se descarta bairro quando uma cidade SAIU da seleção, e depois de a lista carregar.
 */

/** Alguma cidade da seleção anterior saiu (ou o estado mudou)? Só ACRESCENTAR cidade não invalida bairro. */
export function cidadeSaiu(anterior, atual) {
  if (!anterior?.estado || !anterior.cidades?.length) return false;
  if (anterior.estado !== atual.estado) return true;
  return anterior.cidades.some(c => !(atual.cidades || []).includes(c));
}

/** Mantém só os bairros presentes nos grupos carregados. Devolve o MESMO array se nada mudou. */
export function podarBairros(selecionados, grupos) {
  const sel = selecionados || [];
  const validos = new Set((grupos || []).flatMap(g => g.valores));
  const limpos = sel.filter(v => validos.has(v));
  return limpos.length === sel.length ? sel : limpos;
}

/** Selecionados fora da lista do banco (bairro digitado para monitorar) viram grupos próprios, sem repetir grafia. */
export function gruposForaDaLista(selecionados, grupos, normalizar) {
  const conhecidos = new Set((grupos || []).flatMap(g => g.valores));
  const mapa = new Map();
  for (const v of selecionados || []) {
    if (conhecidos.has(v)) continue;
    const chave = normalizar(v);
    if (!mapa.has(chave)) mapa.set(chave, { label: v, chave, valores: [], count: 0, custom: true });
    mapa.get(chave).valores.push(v);
  }
  return [...mapa.values()];
}
