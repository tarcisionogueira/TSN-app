// Descrição legível de um pagamento do Mercado Pago para a conciliação (19/12, dono).
//
// POR QUE EXISTE: o extrato gravava `p.description || p.payment_method_id`. Pix e transferência
// entre contas MP não têm `description`, então chegavam como "account_money" ou "pix" — sem o
// NOME de quem pagou. A chave de credor (`fornecedor_normalizar`) virava "account" para 44
// lançamentos de origens diferentes (cliente, família, resgate) e uma única `conta_padrao` (3.9)
// classificava todos iguais. Com o nome e o tipo de operação na descrição, as regras (empréstimo
// de familiar, aplicação/resgate) conseguem separar.
//
// `extra` vai para `conciliacao_lancamento.bruto_json`: só o que a conciliação precisa (tipo de
// operação, nome da contraparte), nunca CPF/e-mail.

const GENERICA = /^(account_money|pix|bank_transfer|pago bank transfer pix|transfer(ê|e)ncia|movimenta(ç|c)(ã|a)o mercado pago)?$/i;

function nomeDe(...cands) {
  for (const c of cands) {
    const s = String(c || '').replace(/\s+/g, ' ').trim();
    if (s && !/^(null|undefined|test_user.*)$/i.test(s)) return s;
  }
  return null;
}

export function descricaoGenerica(desc) {
  return GENERICA.test(String(desc || '').trim());
}

export function descreverPagamentoMp(p, direcao) {
  const base = p?.description || '';
  const operacao = p?.operation_type || null;
  const bank = p?.point_of_interaction?.transaction_data?.bank_info || {};
  const pagador = nomeDe(
    bank?.payer?.long_name,
    [p?.payer?.first_name, p?.payer?.last_name].filter(Boolean).join(' '),
    [p?.additional_info?.payer?.first_name, p?.additional_info?.payer?.last_name].filter(Boolean).join(' '),
  );
  const recebedor = nomeDe(bank?.collector?.long_name);
  const contraparte = direcao === 'saida' ? recebedor : pagador;
  const extra = { operacao, metodo: p?.payment_method_id || null, contraparte };

  if (base && !descricaoGenerica(base)) return { descricao: base, extra };

  // Rótulo pelo TIPO de operação (o método sozinho não diz se é cliente, família ou resgate).
  let rotulo;
  if (/invest/i.test(operacao || '')) rotulo = direcao === 'saida' ? 'Aplicação financeira' : 'Resgate de aplicação';
  else if (operacao === 'account_fund') rotulo = 'Depósito na conta';
  else if (operacao === 'money_transfer' || p?.payment_method_id === 'account_money') rotulo = direcao === 'saida' ? 'Transferência enviada' : 'Transferência recebida';
  else if (/pix/i.test(p?.payment_method_id || '') || /pix/i.test(base)) rotulo = direcao === 'saida' ? 'Pix enviado' : 'Pix recebido';
  else rotulo = base || p?.payment_method_id || 'Movimentação Mercado Pago';

  const partes = [rotulo];
  if (contraparte) partes.push(contraparte);
  if (operacao && operacao !== 'regular_payment') partes.push(`(${operacao})`);
  return { descricao: partes.join(' — '), extra };
}
