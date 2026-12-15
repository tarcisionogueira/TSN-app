// NOME QUE AS PESSOAS LEEM (15/12, dono: "a nomenclatura top 2 não deve ser utilizada").
// `top2` é só a CHAVE interna gravada no banco (perfis.role, planos_config, referência dos gateways). Em tela, e-mail,
// aviso ou texto para a IA, passe SEMPRE por aqui. Usado também por api/ (arquivo sem dependências, de propósito).
const NOMES = {
  explorador: 'Explorador', top2: 'Investidor Pro', investidor: 'Investidor Pro', assessorado: 'Assessoria',
  clube: 'Leilão Club', veiculos: 'Leilão de Veículos', combo: 'Combo Imóveis + Veículos',
  admin: 'Admin', analista: 'Analista', consultor: 'Consultor', advogado: 'Advogado', leiloeiro: 'Leiloeiro', afiliado: 'Afiliado',
};

export function nomePlano(chave) {
  const bruto = String(chave ?? '').trim();
  const m = bruto.toLowerCase().match(/^(.+?)(?:_(anual|mensal|vista))?$/);
  const nome = m && NOMES[m[1]];
  if (!nome) return bruto;
  return m[2] ? `${nome} (${m[2] === 'vista' ? 'à vista' : m[2]})` : nome;
}

/** Texto já gravado com a chave dentro (ex.: "explorador → top2" no histórico): troca só o código top2. */
export function semCodigoDePlano(texto) {
  return typeof texto === 'string' ? texto.replace(/\btop2(_anual|_mensal|_vista)?\b/gi, (c) => nomePlano(c)) : texto;
}
