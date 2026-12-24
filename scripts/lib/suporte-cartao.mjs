// Data do CARTÃO da listagem ("Leilão 21/01/2027"), usada só quando a página do lote não traz a praça (24/12, TriLeilões:
// 3 de 40). Data que já passou não entra: seria o fim de uma rodada anterior.
export function dataDoCartaoSuporte(texto, hoje = new Date().toISOString().slice(0, 10)) {
  const m = String(texto || '').match(/Leil[ãa]o\s+(\d{2})\/(\d{2})\/(20\d{2})/i);
  const d = m ? `${m[3]}-${m[2]}-${m[1]}` : null;
  return d && d >= hoje ? d : null;
}
