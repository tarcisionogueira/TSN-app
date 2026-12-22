// Casos de referência (22/12): quem pagou vira caso; os números do momento são medidos, nunca inventados.
import assert from 'node:assert/strict';
import { lerCaso, medirMomento, pagamentosSemCaso, textoCasosParaSupervisor } from '../../api/_wa-referencias.js';

const msgs = [
  { autor: 'pessoa', criado_em: '2026-12-01T10:00:00Z' },
  { autor: 'ia', criado_em: '2026-12-01T10:01:00Z' },
  { autor: 'pessoa', criado_em: '2026-12-01T10:05:00Z' },
  { autor: 'pessoa', criado_em: '2026-12-02T09:00:00Z' },
  { autor: 'pessoa', criado_em: '2026-12-05T09:00:00Z' },   // depois do pagamento: não conta
];
// A 1ª oferta vem da lista (oferta_em é a ÚLTIMA e mediria outra coisa).
const m = medirMomento(msgs, { ofertas: [{ produto: 'ebook', em: '2026-12-01T10:06:00Z' }, { produto: 'curso', em: '2026-12-02T09:10:00Z' }], pagoEm: '2026-12-03T12:00:00Z' });
assert.deepEqual(m, { falas_ate_oferta: 2, falas_ate_pagar: 3, dias_ate_pagar: 2.1 });
// Sem oferta registrada antes do pagamento: nulo, não zero.
assert.equal(medirMomento(msgs, { ofertas: [{ produto: 'x', em: '2026-12-09T00:00:00Z' }], pagoEm: '2026-12-03T12:00:00Z' }).falas_ate_oferta, null);

// Já gravado (mesmo instante em outro formato) e conta de teste ficam de fora.
const c = pagamentosSemCaso({
  produtos: [{ user_id: 'a', produto_tipo: 'curso', valor: 397, pago_em: '2026-12-03T12:00:00+00:00' }, { user_id: 't', produto_tipo: 'ebook', pago_em: '2026-12-04T00:00:00Z' }],
  planos: [{ user_id: 'b', plano_key: 'top2', valor: 89.9, criado_em: '2026-12-05T00:00:00Z' }],
  feitos: [{ user_id: 'a', produto: 'curso', pago_em: '2026-12-03T12:00:00Z' }],
  internos: new Set(['t']),
});
assert.deepEqual(c.map((x) => `${x.user_id}:${x.produto}`), ['b:top2']);

// Resposta sem o essencial não vira caso "analisado".
assert.throws(() => lerCaso('{"emocao":"medo"}'));
assert.throws(() => lerCaso('não é json'));
const caso = lerCaso('```json\n{"desejo":"sair do aluguel","emocao":"medo de golpe","gatilho":"viu os relatórios","licao":"mostrar a prova antes do preço","telefone":"x"}\n```');
assert.equal(caso.desejo, 'sair do aluguel'); assert.equal(caso.objecoes, null); assert.equal('telefone' in caso, false);
assert.match(textoCasosParaSupervisor([{ produto: 'curso', valor: 397, dias_ate_pagar: 2.1, falas_ate_oferta: 2, ...caso }]), /Caso 1 — comprou curso \(R\$ 397\), 2.1 dia\(s\).*oferta depois de 2 fala\(s\).*desejo=sair do aluguel/);
console.log('ia-casos-referencia: ok');
