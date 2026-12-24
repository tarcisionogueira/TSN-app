// Diretrizes da IA (22/12): o que entra no prompt, o que o supervisor pode propor e o que a auditoria grava.
import assert from 'node:assert/strict';
import { textoDiretrizes, propostasDoSupervisor, auditoriasValidas } from '../../api/_ia-diretrizes.js';

const ativas = [
  { id: 1, origem: 'dono', prioridade: 1, tema: 'pagamento', regra: 'Pergunte a reserva, não a forma de pagamento.', criado_em: '2026-12-22' },
  { id: 2, origem: 'supervisor', prioridade: 2, tema: 'conversa', regra: 'Uma pergunta por vez: no máximo 1 pergunta por mensagem.', criado_em: '2026-12-17' },
];

// Prompt: dono primeiro, e corte por tamanho é DITO.
const t = textoDiretrizes(ativas);
assert.ok(t.indexOf('Do dono') < t.indexOf('Das conversas'));
assert.match(textoDiretrizes(ativas, { teto: 60 }), /1 diretriz\(es\) de prioridade menor ficaram fora/);
assert.equal(textoDiretrizes([]), '');
console.log('✓ prompt: dono primeiro e corte declarado');

// Propostas: repetição literal e troca de regra do DONO não passam; troca de lição passa.
const p = propostasDoSupervisor([
  { titulo: 'Uma pergunta por vez', acao: 'no máximo 1 pergunta por mensagem.' },
  { titulo: 'Reserva', acao: 'Pergunte a forma de pagamento antes da reserva.', substitui_id: 1 },
  { titulo: 'Pergunta única', acao: 'Uma pergunta por mensagem e nunca duas.', substitui_id: 2, tema: 'inexistente' },
  { titulo: 'x' },
], ativas, 'uuid-rodada');
assert.equal(p.length, 2);
assert.equal(p[0].substitui_id, null, 'regra do dono não pode ser substituída pelo supervisor');
assert.equal(p[1].substitui_id, 2);
assert.equal(p[1].tema, 'conversa');
assert.ok(p.every((x) => x.status === 'proposta' && x.origem === 'supervisor' && x.sugestao_id === 'uuid-rodada'));
console.log('✓ propostas: nascem propostas, sem repetir e sem mexer na regra do dono');

// Auditoria: só grava o que foi avaliado; número ilegível NÃO vira zero.
const a = auditoriasValidas([{ id: 1, violadas: 3, exemplo: 'conversa 4: perguntou à vista ou parcelado' }, { id: 2, violadas: 'muitas' }, { id: 99, violadas: 0 }, { id: 1, violadas: 50 }], ativas, 20, '2026-12-22T10:00:00Z');
assert.deepEqual(a.map((x) => x.id), [1]);
assert.equal(a[0].ultima_auditoria.violadas, 20, 'limitado ao total de conversas lidas');
assert.deepEqual(auditoriasValidas([{ id: 1, violadas: 0 }], ativas, 0), [], 'sem conversa lida não há auditoria');
console.log('✓ auditoria: só o que foi avaliado, sem zero falso');

// Base de leilão (24/12): SÓ assinante pago recebe; quem não paga é direcionado, sem a resposta técnica no prompt.
const { textoLeilao, planoCompleto } = await import('../../api/_conhecimento-leilao.js');
for (const role of ['top2', 'top2_anual', 'assessorado', 'clube', 'combo', 'veiculos', 'admin']) assert.ok(planoCompleto(role), role);
for (const role of ['explorador', null, undefined, '']) assert.ok(!planoCompleto(role), String(role));
for (const re of [/carta não paga lance/, /metade da avaliação/, /25% ou mais de entrada/, /Nunca prometa contemplação/, /nunca Pix para pessoa física/]) assert.match(textoLeilao(true), re);
for (const v of [false, undefined, 'true']) { assert.match(textoLeilao(v), /NÃO tire dúvida de leilão/); assert.doesNotMatch(textoLeilao(v), /metade da avaliação|30 meses|preço vil/); }
const { readFileSync } = await import('node:fs');
const chat = readFileSync(new URL('../../api/chat-suporte.js', import.meta.url), 'utf8');
assert.match(chat, /textoLeilao\(completo\)/); assert.doesNotMatch(chat, /preço vil|Súmula 478/);
const wa = readFileSync(new URL('../../api/whatsapp-responder.js', import.meta.url), 'utf8');
assert.equal((wa.match(/await responderSuporte\(\{/g) || []).length, (wa.match(/responderSuporte\(\{ completo: completoNa\(/g) || []).length, 'toda chamada da IA diz o plano');
console.log('✓ leilão: base completa só para plano pago, nos dois canais');
