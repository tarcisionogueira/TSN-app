// CUSTAS INICIAIS DA AÇÃO DE IMISSÃO DE POSSE POR TRIBUNAL (28/11, pedido do dono: "a taxa para abertura de processo
// segue uma tabela do tribunal — busque esses valores para trazer projeções assertivas").
//
// Fora do leilão judicial, o comprador de imóvel ocupado precisa ajuizar ação de imissão de posse; o valor da causa é o
// valor da aquisição (devolutiva do advogado parceiro, caso real no TJBA). O custo de ENTRADA (taxa judiciária + custas
// de distribuição + verbas obrigatórias da inicial) segue a lei de custas de cada estado — cada UF tem a sua tabela.
//
// Cada UF só entra aqui com FONTE OFICIAL (lei estadual / tabela do tribunal) e vigência. UF sem tabela confirmada cai
// na estimativa de 1% do valor da causa (média informada pelo advogado), marcada como `estimado` para a tela e o
// parecer dizerem isso — número estimado não pode sair com cara de valor do tribunal.
//
// Formato de cada regra:
//   { regime: 'percentual', percentual, piso, teto, fixos }      → max(piso, min(teto, causa × %)) + fixos
//   { regime: 'faixas', faixas: [{ ate, valor?, percentual? }], fixos } → valor da 1ª faixa com causa ≤ ate (ate null = última)
//   fonte: URL oficial · vigencia: ano/ato · confianca: 'alta' | 'media'
export const CUSTAS_ESTIMADA_PCT = 1;

export const CUSTAS_INICIAIS_UF = {
  // preenchido com as tabelas oficiais pesquisadas (ver commit) — UF ausente = estimativa de 1%
};

const r2 = (v) => Math.round(v * 100) / 100;

function aplicarRegra(regra, causa) {
  const fixos = Number(regra.fixos) || 0;
  if (regra.regime === 'percentual') {
    let v = causa * (Number(regra.percentual) || 0) / 100;
    if (Number(regra.piso) > 0) v = Math.max(v, Number(regra.piso));
    if (Number(regra.teto) > 0) v = Math.min(v, Number(regra.teto));
    return v + fixos;
  }
  if (regra.regime === 'faixas' && Array.isArray(regra.faixas) && regra.faixas.length) {
    const f = regra.faixas.find((x) => x.ate == null || causa <= Number(x.ate)) || regra.faixas[regra.faixas.length - 1];
    const v = f.valor != null ? Number(f.valor) : causa * (Number(f.percentual) || 0) / 100;
    return v + fixos;
  }
  return null;
}

/**
 * Custas iniciais da ação de imissão de posse para uma causa de `valorCausa` reais no tribunal da `uf`.
 * Devolve { valor, origem: 'tabela' | 'estimado', uf, fonte, vigencia }.
 */
export function custasIniciaisImissao(uf, valorCausa) {
  const causa = Number(valorCausa) || 0;
  const sigla = String(uf || '').trim().toUpperCase();
  if (causa <= 0) return { valor: 0, origem: 'estimado', uf: sigla || null, fonte: null, vigencia: null };
  const regra = CUSTAS_INICIAIS_UF[sigla];
  const v = regra ? aplicarRegra(regra, causa) : null;
  if (v != null && v > 0) return { valor: r2(v), origem: 'tabela', uf: sigla, fonte: regra.fonte || null, vigencia: regra.vigencia || null };
  return { valor: r2(causa * CUSTAS_ESTIMADA_PCT / 100), origem: 'estimado', uf: sigla || null, fonte: null, vigencia: null };
}
