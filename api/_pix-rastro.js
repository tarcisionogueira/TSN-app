/**
 * Extrato do Inter → linhas de `pix_rastro` (23/12). Função pura.
 * A documentação aberta do Inter não lista os campos do bloco `detalhes` do Pix: lemos os nomes prováveis e guardamos o
 * bloco inteiro em `bruto`. O que não vier fica nulo (aparece como "não identificado"), nunca é inventado.
 */
const EMPRESA = 'Nogueira Empreendimentos';

const primeiro = (o, nomes) => {
  for (const n of nomes) { const v = o?.[n]; if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim(); }
  return null;
};

export function linhasDeRastro(lancamentos) {
  return (lancamentos || []).filter((l) => l.id && l.data && l.detalhes_banco && /pix/i.test(`${l.metodo || ''} ${l.descricao || ''}`)).map((l) => {
    const d = l.detalhes_banco;
    const entrada = l.direcao === 'entrada';
    // "Pix recebido — Fulano" / "Pix enviado — Fulano": o nome da contraparte já vem na descrição do extrato.
    const contraparte = String(l.descricao || '').split('—').slice(1).join('—').trim() || null;
    const pagador = primeiro(d, ['nomePagador', 'nomeEmpresaPagador']);
    const recebedor = primeiro(d, ['nomeRecebedor', 'nomeEmpresaRecebedor', 'nomeFavorecido']);
    return {
      chave: `inter:${l.id}`,
      e2e: primeiro(d, ['endToEndId', 'endToEnd', 'e2eId']),
      em: `${l.data}T12:00:00-03:00`,
      valor: l.bruto,
      pagador_nome: pagador || (entrada ? contraparte : EMPRESA),
      pagador_doc: primeiro(d, ['cpfCnpjPagador', 'documentoPagador']),
      pagador_banco: entrada ? primeiro(d, ['instituicaoPagador', 'bancoPagador', 'nomeInstituicaoPagador']) : 'Banco Inter',
      recebedor_nome: recebedor || (entrada ? EMPRESA : contraparte),
      recebedor_doc: primeiro(d, ['cpfCnpjRecebedor', 'documentoRecebedor']),
      recebedor_banco: entrada ? 'Banco Inter' : primeiro(d, ['instituicaoRecebedor', 'bancoRecebedor', 'nomeInstituicaoRecebedor']),
      fonte: 'inter_extrato', prova: `inter:${l.id}`, bruto: d,
    };
  });
}
