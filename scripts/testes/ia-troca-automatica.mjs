// Uma IA cai, a outra assume, nos dois sentidos (26/12, dono): pesquisa no Gemini com crédito, no Claude sem; Claude sem saldo avisa o dono.
import assert from 'node:assert/strict';
process.env.GEMINI_API_KEY = 'teste'; process.env.CLAUDE_KEY = 'teste'; process.env.SUPABASE_URL = 'https://sb.teste'; process.env.SUPABASE_SERVICE_KEY = 'teste';
delete process.env.MERCADO_MOTOR;
const { mercadoNoGemini, groundingGemini } = await import('../../api/_grounding.js');
const { anthropicFetch } = await import('../../api/_claude.js');
const { resumoAvaliacao, avaliarRelatoriosClaude, CHAVE } = await import('../../api/_avaliacao-claude.js');

let gemini = 402, claude = 200; const alertas = [];
globalThis.fetch = async (url, op) => {
  const u = String(url);
  if (u.includes('generativelanguage')) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'do gemini' }] }, finishReason: 'STOP' }] }), { status: gemini });
  if (u.includes('api.anthropic.com')) return new Response(JSON.stringify(claude === 200 ? { content: [{ type: 'text', text: 'do claude' }] } : { error: { message: 'Your credit balance is too low' } }), { status: claude });
  if (u.includes('alerta_registrar')) { alertas.push(JSON.parse(op.body)); return new Response(JSON.stringify({ id: 1, ocorrencias: 1, emailar: false })); }
  return new Response('[]');
};

// Pesquisa: sem crédito o Gemini recusa (o chamador segue no Claude); com a recarga volta sozinha, sem mexer em nada.
const pesquisa = () => groundingGemini({ prompt: 'x', sistema: 'y' });
assert.equal(mercadoNoGemini(), true);
assert.equal((await pesquisa()).__falhou, true);
gemini = 200;
assert.equal((await pesquisa()).texto, 'do gemini');
process.env.MERCADO_MOTOR = 'claude'; assert.equal(mercadoNoGemini(), false); delete process.env.MERCADO_MOTOR;

// Claude sem saldo: o Gemini responde e o dono é avisado uma vez.
const op = { body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'oi' }] }) };
const texto = async () => { const r = await anthropicFetch(op); assert.ok(r.ok); return (await r.json()).content[0].text; };
assert.equal(await texto(), 'do claude'); assert.equal(alertas.length, 0);
claude = 400;
assert.equal(await texto(), 'do gemini'); assert.equal(await texto(), 'do gemini');
assert.equal(alertas.length, 1); assert.equal(alertas[0].p_chave, 'health:Claude — API'); assert.equal(alertas[0].p_nivel, 'critico');
gemini = 402;
assert.equal((await anthropicFetch(op)).status, 400, 'as duas sem crédito: erro de verdade, nunca resposta vazia');

// Avaliação: com 10 entregues somando os dois motores, e uma vez só. Falha e relatório reaproveitado não contam.
const L = (n, motor, usd, ok = true, extra = {}) => Array.from({ length: n }, () => ({ ok, custo_micro: usd * 1e6, meta: { motor, ...extra } }));
assert.equal(resumoAvaliacao([...L(4, 'claude-haiku-4-5', 0.3), ...L(5, 'gemini', 0.08), ...L(3, 'gemini', 0.08, false), ...L(3, 'gemini', 0, true, { reaproveitado: true }), ...L(3, 'base', 0)]), null);
assert.match(resumoAvaliacao([...L(4, 'claude-haiku-4-5', 0.3), ...L(2, 'claude-haiku-4-5', 0.1, false), ...L(6, 'gemini', 0.08)]), /^10 relatórios.*Gemini: 6, média de US\$ 0,08 cada, 0 sem resultado.*Claude: 4, média de US\$ 0,30 cada, 2 sem resultado/);
assert.match(resumoAvaliacao(L(10, 'gemini', 0.08)), /Claude: nenhum/);
let existe = [];
const sb = async (p) => new Response(JSON.stringify(p.startsWith('alertas_central') ? existe : L(10, 'claude-haiku-4-5', 0.3)));
assert.equal(await avaliarRelatoriosClaude(sb), true); assert.equal(alertas.at(-1).p_chave, CHAVE);
existe = [{ id: 9 }]; assert.equal(await avaliarRelatoriosClaude(sb), false);
await assert.rejects(avaliarRelatoriosClaude(async () => new Response('x', { status: 500 })), /HTTP 500/);
console.log('ia-troca-automatica: ok');
