// Resposta dupla (22/12): a rodada antiga não envia quando outra rodada cuida de mensagem mais nova da pessoa.
import assert from 'node:assert/strict';
import { cobertaPelaSeguinte, TETO_ADIAR_MS } from '../../api/whatsapp-responder.js';

const t0 = Date.parse('2026-12-22T12:33:31Z');
const iso = (ms) => new Date(t0 + ms).toISOString();
const minha = [{ id: 1, criado_em: iso(0) }];   // "O nossa seria no Paraná"
const p = (id, ms, st, tipo = 'text') => ({ id, autor: 'pessoa', tipo, resposta_status: st, criado_em: iso(ms) });
const ia = (id, ms, tipo = 'text') => ({ id, autor: 'ia', tipo, criado_em: iso(ms) });

// Caso de Cascavel: "Cidade de cascavel" chegou 5 s depois e outra rodada está com ela → esta desiste.
assert.equal(cobertaPelaSeguinte(minha, [p(2, 5000, 'processando')], t0 + 12000), true);
assert.equal(cobertaPelaSeguinte(minha, [p(2, 5000, 'pendente')], t0 + 12000), true);
// A outra já respondeu (com o histórico inteiro) → esta também não envia por cima.
assert.equal(cobertaPelaSeguinte(minha, [p(2, 5000, 'respondida'), ia(3, 15000)], t0 + 20000), true);
// Nada mais novo, ou só figurinha → envia.
assert.equal(cobertaPelaSeguinte(minha, [], t0 + 12000), false);
assert.equal(cobertaPelaSeguinte(minha, [p(2, 5000, 'pendente', 'sticker')], t0 + 12000), false);
// Mais nova respondida sem resposta da IA depois (ex.: botão tratado à parte) → esta envia.
assert.equal(cobertaPelaSeguinte(minha, [p(2, 5000, 'respondida'), ia(3, 6000, 'pedido_ligacao')], t0 + 12000), false);
// Quem escreve sem parar: passado o teto, responde assim mesmo.
assert.equal(cobertaPelaSeguinte(minha, [p(2, 5000, 'pendente')], t0 + TETO_ADIAR_MS + 1), false);
// Sem hora nas mensagens (rodada da retomada) → não arrisca calar.
assert.equal(cobertaPelaSeguinte([{ id: 1 }], [p(2, 5000, 'pendente')], t0 + 12000), false);
console.log('resposta-dupla: ok');
