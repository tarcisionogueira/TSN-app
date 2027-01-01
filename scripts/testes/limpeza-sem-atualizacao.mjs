// A limpeza de 90 dias não tira do ar lote com leilão marcado, e grava o motivo (01/01/2027, Mantena e Itanhandu).
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { desativarSemAtualizacao } from '../lib/limpeza-sem-atualizacao.mjs';

let pedido;
const fetchFalso = async (url, init) => { pedido = { url: new URL(url), init }; return new Response('[{"id":"x"}]', { status: 200, headers: { 'Content-Type': 'application/json' } }); };
const sb = createClient('http://localhost:1', 'chave-de-teste', { global: { fetch: fetchFalso } });

// 01h UTC de 02/01 ainda é 01/01 no Brasil: o leilão de hoje não pode sair.
const { data, error } = await desativarSemAtualizacao(sb, new Date('2027-01-02T01:00:00Z'));
assert.equal(error, null);
assert.equal(data.length, 1);
const q = pedido.url.searchParams;
assert.equal(pedido.init.method, 'PATCH');
assert.deepEqual(JSON.parse(pedido.init.body), { ativo: false, suprimido_motivo: 'sumiu_da_fonte' });
assert.equal(q.get('ativo'), 'eq.true');
assert.equal(q.get('atualizado_em'), 'lt.2026-10-04T01:00:00.000Z');
assert.deepEqual(q.getAll('or'), [
  '(data_fim.is.null,data_fim.lt.2027-01-01)',
  '(data_leilao.is.null,data_leilao.lt.2027-01-01)',
  '(data_leilao_2.is.null,data_leilao_2.lt.2027-01-01T00:00:00-03:00)',
], 'as três datas protegem o lote, e as três valem juntas');
console.log('✓ limpeza de 90 dias: poupa leilão futuro e grava o motivo');
