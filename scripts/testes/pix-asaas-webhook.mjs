// WEBHOOK × PIX POR CHAVE (30/12). Roda o handler REAL com a rede simulada: QR de uma cobrança dá baixa nela; QR sem
// cobrança e Pix solto vão para a conferência e nunca tocam em `perfis`; banco fora do ar = 502 sem marcar idempotência.
import assert from 'node:assert/strict';
Object.assign(process.env, { VITE_SUPABASE_URL: 'http://banco.local', SUPABASE_URL: 'http://banco.local', SUPABASE_SERVICE_KEY: 'x', ASAAS_WEBHOOK_TOKEN: 'tok', ASAAS_API_KEY: 'k' });
const COB = '00000000-0000-4000-8000-00000000000a';
let est;
globalThis.fetch = async (u, o = {}) => {
  const url = typeof u === 'string' ? u : (u.url || String(u));
  const met = (o.method || u.method || 'GET').toUpperCase();
  const corpo = typeof o.body === 'string' && o.body ? JSON.parse(o.body) : null;
  const j = (b, s = 200) => new Response(b === null ? null : JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
  if (url.startsWith('https://api.asaas.com/v3/payments/')) return j(est.pag);
  if (!url.startsWith('http://banco.local/')) return j({}, 200);
  const tab = url.split('/rest/v1/')[1]?.split('?')[0] || '';
  est.log.push({ met, tab, corpo, url });
  if (tab === 'pix_asaas_pedidos') return est.bancoFora ? j({ m: 'x' }, 500) : j(met === 'GET' && !est.pedido ? [] : [{ id: 'p1', cobranca_avulsa_id: COB, qr_code_id: 'QR1' }]);
  if (tab === 'cobrancas_avulsas') { if (met === 'PATCH') { Object.assign(est.cob, corpo); } return j([est.cob]); }
  if (met === 'GET') return j([]);
  return j(null, 201);
};
const { default: handler } = await import('../../api/asaas-webhook.js');
async function roda(pag, extra = {}) {
  est = { pag: { id: 'pay_1', status: 'RECEIVED', billingType: 'PIX', value: 1200, netValue: 1200, customer: 'cus_1', ...pag }, cob: { id: COB, valor: 1200, valor_pago_pix: 0, status: 'aberta', gateway_payment_id: null }, log: [], pedido: true, ...extra };
  const r = { status: 0, corpo: null };
  const res = { status(s) { r.status = s; return res; }, json(b) { r.corpo = b; return res; }, end() { return res; }, setHeader() {} };
  await handler({ method: 'POST', headers: { 'asaas-access-token': 'tok' }, body: { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } } }, res);
  return r;
}
const conf = () => est.log.find((l) => l.tab === 'pagamentos_conferencia');
let r = await roda({ pixQrCodeId: 'QR1' });
assert.equal(r.status, 200); assert.equal(est.cob.status, 'paga'); assert.equal(est.cob.gateway_payment_id, 'pay_1'); assert.ok(!conf());
assert.ok(est.log.some((l) => l.tab === 'pix_asaas_pedidos' && l.met === 'PATCH'), 'registra o pagamento no pedido');
r = await roda({ pixQrCodeId: 'OUTRO', value: 5000 }, { pedido: false });
assert.equal(r.corpo.conferencia, 'pix_sem_cobranca'); assert.ok(conf()); assert.equal(est.cob.status, 'aberta'); assert.ok(!est.log.some((l) => l.tab === 'perfis'), 'QR fixo nunca vira plano');
r = await roda({ value: 1 });
assert.equal(r.corpo.conferencia, 'pix_sem_cobranca', 'Pix direto na chave deixa rastro'); assert.ok(conf());
r = await roda({ pixQrCodeId: 'QR1' }, { bancoFora: true });
assert.equal(r.status, 502); assert.ok(!est.log.some((l) => l.tab === 'webhook_eventos_processados'), 'falha de leitura não consome o evento');
r = await roda({ externalReference: `cobranca_avulsa|${COB}` });
assert.equal(est.cob.status, 'paga', 'caminho antigo intacto'); assert.ok(!est.log.some((l) => l.tab === 'pix_asaas_pedidos'));
console.log('pix-asaas-webhook: todos os casos passaram');
process.exit(0);
