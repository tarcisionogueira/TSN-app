/**
 * SPLIT CONFERIDO NO ASAAS ANTES DE LANÇAR "REPASSADO" (14/12, pendência #668).
 *
 * `confirmar_compra_produto` lança como `repassado_split` tudo o que a compra MARCOU ao criar a cobrança
 * (split_wallet_id = indicante, split_coprod_valor = coprodutor, split_rede = rede). Ninguém conferia se o Asaas
 * de fato fez o split: carteira inativa ou trocada depois da cobrança (13/12), split cancelado ou bloqueado por
 * divergência — o livro dizia "pago na conta Asaas" e o parceiro não recebia nada. Aqui, o que o Asaas diz que NÃO
 * vai sair é tirado da compra ANTES de confirmar, e então a comissão cai no SALDO do parceiro (o banco já faz isso
 * quando a compra não tem split marcado).
 *
 * Não conseguir LER o split do Asaas não muda nada (a cobrança foi criada com ele; tirar daria duas vezes ao
 * parceiro: split + saldo) — só registra para conferência.
 */
export const SPLIT_FALHO = new Set(['CANCELLED', 'REFUSED', 'BLOCKED_BY_VALUE_DIVERGENCE']);

const w = (x) => String(x || '').trim().toLowerCase();

/**
 * Puro. `compra` = { split_wallet_id, split_coprod_valor, split_rede }; `splits` = payment.split do Asaas
 * ([{ walletId, status }]) ou null quando não deu para ler. Devolve { patch, motivos } (patch null = nada a mudar).
 */
export function splitsQueNaoSaem(compra, splits) {
  const motivos = [];
  if (!compra || !Array.isArray(splits)) return { patch: null, motivos };
  const presentes = new Map();
  for (const s of splits) if (s?.walletId) presentes.set(w(s.walletId), String(s.status || '').toUpperCase());
  const ok = (wallet) => presentes.has(w(wallet)) && !SPLIT_FALHO.has(presentes.get(w(wallet)));
  const patch = {};

  const ind = w(compra.split_wallet_id);
  if (ind && !ok(ind)) { patch.split_wallet_id = null; motivos.push(`indicação: ${presentes.get(ind) || 'ausente no Asaas'}`); }

  const rede = Array.isArray(compra.split_rede) ? compra.split_rede : [];
  const redeOk = rede.filter((r) => ok(r?.wallet_id));
  if (redeOk.length !== rede.length) {
    patch.split_rede = redeOk;
    for (const r of rede) if (!ok(r?.wallet_id)) motivos.push(`rede ${String(r?.user_id || '').slice(0, 8)}: ${presentes.get(w(r?.wallet_id)) || 'ausente no Asaas'}`);
  }

  // A carteira da coprodução não fica gravada na compra: é a que sobra no split depois de indicação e rede.
  if (Number(compra.split_coprod_valor) > 0) {
    const conhecidas = new Set([ind, ...rede.map((r) => w(r?.wallet_id))].filter(Boolean));
    const doCoprod = [...presentes.keys()].filter((k) => !conhecidas.has(k));
    if (!doCoprod.some(ok)) {
      patch.split_coprod_valor = 0;
      motivos.push(`coprodução: ${doCoprod.length ? doCoprod.map((k) => presentes.get(k)).join('/') : 'ausente no Asaas'}`);
    }
  }
  return { patch: Object.keys(patch).length ? patch : null, motivos };
}
