// Comprovante da compra pelo WhatsApp (24/12): só registro; quem libera é a compensação. Sem rede.
import assert from 'node:assert/strict';
import { tratarComprovanteDeCompra, linkDeVendaEm, TEXTO_REGISTRADO, TEXTO_CONFIRMADO } from '../../api/_wa-comprovante.js';
const LINK = 'Aqui: https://www.bidprobrasil.com.br/p/curso/abc'; const h = (n) => new Date(Date.now() - n * 3600e3).toISOString();
assert.ok(linkDeVendaEm([{ texto: LINK, criado_em: h(1) }])); assert.equal(linkDeVendaEm([{ texto: LINK, criado_em: h(200) }]), null); assert.equal(linkDeVendaEm([{ texto: 'oi', criado_em: h(1) }]), null);
async function caso({ enviado = LINK, tipo = 'comprovante_pagamento', compras = [], role = 'explorador', userId = 'u1', op = false, pega = [{ id: 1 }], valor = 997, avisoFalha = false } = {}) {
  const r = { enviados: [], avisos: [], destino: null, lidos: 0 };
  r.ok = await tratarComprovanteDeCompra({
    m: { id: 1, telefone: '55', criado_em: h(0) }, userId, temOperacao: async () => op,
    ler: async (q) => (q.startsWith('wa_mensagens') ? [{ texto: enviado, criado_em: h(1) }] : q.startsWith('compras') ? compras : q.includes('role=eq.admin') ? [{ id: 'adm' }] : q.startsWith('perfis') ? [{ role }] : q.startsWith('wa_conversas') ? [{ nome: 'Ana', chamado_id: 'c' }] : [{ atendente_id: 'at' }]),
    gravar: async (_m, _q, b) => { r.destino = b.midia_destino; return pega; }, lerArquivo: async () => { r.lidos++; return { tipo, valor }; },
    enviar: async (_t, x) => r.enviados.push(x), avisar: async (ids, p) => { if (avisoFalha) throw new Error('x'); r.avisos.push([ids, p]); return { enviados: 1 }; } });
  return r;
}
let c = await caso(); assert.ok(c.ok); assert.deepEqual(c.enviados, [TEXTO_REGISTRADO]); assert.match(c.destino, /997.*aguardando/); assert.deepEqual(c.avisos[0][0], ['at', 'adm']); assert.match(c.avisos[0][1].body, /ainda não consta/);
assert.deepEqual((await caso({ compras: [{ id: 9 }] })).enviados, [TEXTO_CONFIRMADO]); assert.deepEqual((await caso({ role: 'top2' })).enviados, [TEXTO_CONFIRMADO]);
assert.deepEqual((await caso({ userId: null })).enviados, [TEXTO_REGISTRADO], 'sem conta também registra');
for (const k of [{ enviado: 'oi' }, { op: true }]) { c = await caso(k); assert.equal(c.ok, false); assert.equal(c.lidos, 0, 'não gasta leitura'); }
c = await caso({ tipo: 'nao_documento' }); assert.equal(c.ok, false); assert.equal(c.enviados.length, 0);
for (const valor of [null, 0, 'ilegível']) { c = await caso({ valor }); assert.equal(c.ok, false, 'sem valor não é comprovante'); assert.equal(c.enviados.length + c.avisos.length, 0); assert.equal(c.destino, null); }
c = await caso({ pega: [] }); assert.ok(c.ok); assert.equal(c.enviados.length, 0, 'outra rodada já respondeu');
assert.ok((await caso({ avisoFalha: true })).ok);
assert.doesNotMatch(TEXTO_REGISTRADO, /liberado agora|confirmad/);
// 29/12 (Juçara): sem compra no banco o texto não afirma comprovante nem pagamento; com compra, confirma.
assert.doesNotMatch(TEXTO_REGISTRADO, /recebi o seu comprovante|obrigad|registrad/i); assert.match(TEXTO_REGISTRADO, /ainda não aparece/);
c = await caso({ compras: [{ id: 1 }] }); assert.deepEqual(c.enviados, [TEXTO_CONFIRMADO]);
console.log('✓ comprovante de compra: só registro');
