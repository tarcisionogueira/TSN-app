// Pendência #668: só fica "repassado" o split que o Asaas confirma na cobrança; o resto cai no saldo do parceiro.
import assert from 'node:assert/strict';
import { splitsQueNaoSaem } from '../../api/_split-conferir.js';

const compra = { split_wallet_id: 'W-IND', split_coprod_valor: 30, split_rede: [{ user_id: 'u-rede-1', wallet_id: 'w-rede', valor: 5 }] };
const tudoOk = [{ walletId: 'w-ind', status: 'PENDING' }, { walletId: 'w-cop', status: 'AWAITING_CREDIT' }, { walletId: 'w-rede', status: 'DONE' }];

// tudo saindo: nada muda (maiúscula/minúscula da carteira não importa)
assert.equal(splitsQueNaoSaem(compra, tudoOk).patch, null);

// split do indicante cancelado: sai da compra (comissão vai para o saldo); coprod e rede seguem
let r = splitsQueNaoSaem(compra, [{ walletId: 'w-ind', status: 'CANCELLED' }, tudoOk[1], tudoOk[2]]);
assert.deepEqual(r.patch, { split_wallet_id: null });
assert.match(r.motivos[0], /indicação: CANCELLED/);

// carteira da rede ausente do split do Asaas: tira só essa parte
r = splitsQueNaoSaem(compra, [tudoOk[0], tudoOk[1]]);
assert.deepEqual(r.patch, { split_rede: [] });

// coprodução recusada (a carteira dela é a que sobra no split)
r = splitsQueNaoSaem(compra, [tudoOk[0], { walletId: 'w-cop', status: 'REFUSED' }, tudoOk[2]]);
assert.deepEqual(r.patch, { split_coprod_valor: 0 });

// coprodução sem nenhuma carteira sobrando no split
r = splitsQueNaoSaem(compra, [tudoOk[0], tudoOk[2]]);
assert.deepEqual(r.patch, { split_coprod_valor: 0 });

// não conseguiu ler o split do Asaas: NÃO mexe (tirar pagaria o parceiro duas vezes)
assert.equal(splitsQueNaoSaem(compra, null).patch, null);

// compra sem split: nada
assert.equal(splitsQueNaoSaem({ split_wallet_id: null, split_coprod_valor: null, split_rede: [] }, []).patch, null);

console.log('ok split-conferir');
