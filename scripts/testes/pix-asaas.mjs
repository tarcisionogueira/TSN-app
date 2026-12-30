// PIX PELA CHAVE FIXA DO ASAAS (30/12). Trava: só confere com checkout aberto (10 min), casa pelo QR e nunca pelo valor,
// dá baixa uma vez, e dinheiro que não se aplica vai para a conferência. Sem banco e sem gateway.
import assert from 'node:assert/strict';
import { gerar, conferir, baixar, pedidoDoQr } from '../../api/_pix-asaas.js';

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b';
const T0 = Date.parse('2026-12-30T14:00:00Z');
function mundo({ cob = {}, pagamentos = [], semChave = false } = {}) {
  const m = { t: T0, cobs: [A, B].map((id) => ({ id, valor: 1200, valor_pago_pix: 0, status: 'aberta', meio: null, termo_texto: 't', termo_aceito_em: 'x', gateway_payment_id: null, dados_nf: {}, ...(id === A ? cob : {}) })), peds: [], conf: [], consultas: 0, qrs: 0, pagamentos, ignoraFiltro: false };
  const filtra = (linhas, q) => {
    for (const [k, v] of new URLSearchParams(q)) {
      if (['select', 'limit', 'order'].includes(k)) continue;
      const [, op, arg] = v.match(/^(\w+)\.(.*)$/s);
      linhas = linhas.filter((l) => op === 'is' ? l[k] == null : op === 'gt' ? l[k] > arg : String(l[k]) === arg);
    }
    return linhas;
  };
  m.d = {
    agora: () => m.t,
    conferencia: async (x) => { m.conf.push(x); },
    sb: async (path, { method = 'GET', body } = {}) => {
      const [tab, q = ''] = path.split('?');
      if (tab === 'app_config') return semChave ? [] : [{ value: '{"chaves":{"asaas":{"chave":"CHAVE-TESTE"}}}' }];
      const linhas = tab === 'cobrancas_avulsas' ? m.cobs : m.peds;
      if (method === 'POST') { const n = { id: `p${m.peds.length + 1}`, consultas: 0, consultado_em: null, pago_em: null, ...body }; m.peds.unshift(n); return [{ ...n }]; }
      const achadas = filtra(linhas, q);
      if (method === 'PATCH') achadas.forEach((l) => Object.assign(l, body));
      return achadas.map((l) => ({ ...l }));
    },
    asaas: async (path, { method = 'GET', body } = {}) => {
      if (method === 'POST') { m.qrs++; m.ultimo = body; return { id: `QR${m.qrs}`, payload: `000201BR${m.qrs}` }; }
      m.consultas++;
      const id = new URLSearchParams(path.split('?')[1]).get('pixQrCodeId');
      return { data: m.pagamentos.filter((p) => m.ignoraFiltro || p.pixQrCodeId === id) };
    },
  };
  return m;
}
const nf = { nfCompleta: () => true };
const pago = (id, qr, value = 1200) => ({ id, pixQrCodeId: qr, value, status: 'RECEIVED' });

{ // travas de emissão
  for (const [cob, http] of [[{ status: 'paga' }, 409], [{ termo_aceito_em: null }, 409], [{ meio: 'boleto' }, 409]]) {
    const m = mundo({ cob }); assert.equal((await gerar(A, { ...nf, d: m.d })).http, http); assert.equal(m.qrs, 0);
  }
  const m = mundo(); assert.equal((await gerar(A, { nfCompleta: () => false, d: m.d })).http, 409);
  const s = mundo({ semChave: true }); assert.equal((await gerar(A, { ...nf, d: s.d })).indisponivel, true);
}
{ // valor é o saldo; recarregar a tela reaproveita o Pix e renova a janela
  const m = mundo({ cob: { valor_pago_pix: 200 } });
  const a = await gerar(A, { ...nf, d: m.d }); assert.equal(m.ultimo.value, 1000); assert.equal(m.ultimo.addressKey, 'CHAVE-TESTE');
  m.t += 5 * 60_000; const b = await gerar(A, { ...nf, d: m.d });
  assert.equal(m.qrs, 1); assert.ok(b.pix.conferir_ate > a.pix.conferir_ate);
}
{ // sem checkout não consulta; dentro da janela consulta; fora dela para; "Já paguei" ainda confere
  const m = mundo(); assert.equal((await conferir(A, { d: m.d })).http, 404); assert.equal(m.consultas, 0);
  await gerar(A, { ...nf, d: m.d });
  for (let i = 0; i < 20; i++) { m.t += 30_000; await conferir(A, { d: m.d }); }
  assert.equal(m.consultas, 20, '10 min de 30 em 30 s');
  m.t += 30_000; assert.equal((await conferir(A, { d: m.d })).pix.encerrada, true); assert.equal(m.consultas, 20);
  m.pagamentos.push(pago('pay_1', 'QR1'));
  assert.equal((await conferir(A, { manual: true, d: m.d })).pix.pago, true);
}
{ // duas telas abertas não dobram as consultas
  const m = mundo(); await gerar(A, { ...nf, d: m.d }); m.t += 30_000;
  await conferir(A, { d: m.d }); m.t += 1000; await conferir(A, { d: m.d }); assert.equal(m.consultas, 1);
}
{ // dois clientes com o MESMO valor: só a cobrança do QR pago recebe baixa, mesmo se a API ignorar o filtro
  const m = mundo({ pagamentos: [pago('pay_b', 'QR2')] }); m.ignoraFiltro = true;
  await gerar(A, { ...nf, d: m.d }); await gerar(B, { ...nf, d: m.d }); m.t += 30_000;
  assert.equal((await conferir(A, { d: m.d })).pix.pago, false); assert.equal(m.cobs[0].status, 'aberta');
  assert.equal((await conferir(B, { d: m.d })).pix.pago, true); assert.equal(m.cobs[1].gateway_payment_id, 'pay_b');
  assert.equal((await pedidoDoQr('QR2', m.d)).gateway_payment_id, 'pay_b', 'fica o registro no pedido');
}
{ // pendente não é pago
  const m = mundo({ pagamentos: [{ ...pago('x', 'QR1'), status: 'PENDING' }] }); await gerar(A, { ...nf, d: m.d }); m.t += 30_000;
  assert.equal((await conferir(A, { d: m.d })).pix.pago, false);
}
{ // idempotente; segundo pagamento e valor divergente vão para a conferência
  const m = mundo(); await gerar(A, { ...nf, d: m.d }); const p = m.peds[0];
  assert.equal((await baixar(p, pago('pay_1', 'QR1'), m.d)).quitada, true);
  await baixar(p, pago('pay_1', 'QR1'), m.d); assert.equal(m.conf.length, 0); assert.equal(m.cobs[0].valor_pago_pix, 1200);
  await baixar(p, pago('pay_2', 'QR1'), m.d); assert.equal(m.conf[0].motivo, 'ja_quitado');
  for (const [v, motivo] of [[1, undefined], [1300, 'valor_acima_do_saldo']]) {
    const n = mundo(); await gerar(A, { ...nf, d: n.d }); await baixar(n.peds[0], pago('pay_3', 'QR1', v), n.d);
    assert.equal(n.conf[0]?.motivo, motivo); assert.equal(n.cobs[0].status, 'aberta');
  }
}
{ // erro do Asaas não vira "não pago"
  const m = mundo(); await gerar(A, { ...nf, d: m.d }); m.t += 30_000; m.d.asaas = async () => ({ erro: 1 });
  await assert.rejects(conferir(A, { d: m.d }));
}
console.log('pix-asaas: todos os casos passaram');
