// 25/12: o Fred responde pelo Haiku 5.5 (Gemini de reserva) e, sem nenhuma IA, segue o roteiro fixo. Fetch simulado, sem custo.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.GEMINI_API_KEY = 'teste'; process.env.CLAUDE_KEY = 'teste';
for (const k of ['SUPABASE_SERVICE_KEY', 'SUPABASE_URL', 'VITE_SUPABASE_URL']) delete process.env[k];
let claude; const ch = [];
globalThis.fetch = async (url, o = {}) => {
  const b = JSON.parse(o.body || '{}');
  if (String(url).includes('anthropic.com')) { ch.push({ ia: 'claude', b }); return new Response(JSON.stringify(claude.corpo), { status: claude.status, headers: { 'content-type': 'application/json' } }); }
  ch.push({ ia: 'gemini', b });
  return claude.gemini ? new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Oi do Gemini. Qual cidade?' }] } }] })) : new Response('{}', { status: 402 });
};
const { responderSuporte } = await import('../../api/chat-suporte.js');
const { reservaBarata } = await import('../../api/_claude.js');
const { roteiroSemIa, FIM_SEM_IA } = await import('../../api/_sem-ia.js');
const P = (conteudo) => ({ autor_tipo: 'cliente', conteudo }); const I = (conteudo) => ({ autor_tipo: 'ia', conteudo });
const rodar = (c) => { claude = c; ch.length = 0; return responderSuporte({ mensagens: [P('Oi! Quero a assessoria')], memoria: 'xMEMx', catalogo: 'xCATx', canal: 'whatsapp', apiKey: 'x' }); };

// 1) Haiku 5.5 primeiro; o bloco de raciocínio não vira resposta; texto fixo e catálogo em cache, memória fora dele.
let r = await rodar({ status: 200, corpo: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Oi! Qual cidade?' }] } });
assert.equal(r.resposta, 'Oi! Qual cidade?'); assert.equal(ch.length, 1); assert.equal(ch[0].b.model, 'claude-haiku-5-5');
assert.deepEqual(ch[0].b.system.map((s) => !!s.cache_control), [true, true, false]);
assert.match(ch[0].b.system[2].text, /xMEMx/); assert.ok(!ch[0].b.system[0].text.includes('xMEMx') && !ch[0].b.system[0].text.includes('xCATx'));
// 2) Claude sem saldo → Gemini responde, com as mesmas regras; as duas fora → falhaIa.
const semSaldo = { status: 400, corpo: { error: { message: 'Your credit balance is too low' } } };
r = await rodar({ ...semSaldo, gemini: true });
assert.match(r.resposta, /Gemini/); assert.match(ch[1].b.systemInstruction.parts[0].text, /Fred[\s\S]*xCATx[\s\S]*xMEMx/);
r = await rodar(semSaldo); assert.equal(r.falhaIa, true);
// 3) recusa sem texto não vira resposta vazia
assert.equal((await rodar({ status: 200, corpo: { content: [], stop_reason: 'refusal' } })).falhaIa, true);

// 4) reserva das funções leves: 4.5 → 5.5 sem raciocínio nem temperature; Sonnet passa intacto.
const op = (b) => ({ body: JSON.stringify(b) });
const b = JSON.parse(reservaBarata(op({ model: 'claude-haiku-4-5-20251001', max_tokens: 500, temperature: 0, messages: [{ role: 'user', content: 'x' }] })).body);
assert.deepEqual([b.model, b.thinking.type, b.temperature, b.max_tokens], ['claude-haiku-5-5', 'disabled', undefined, 700]);
const s = op({ model: 'claude-sonnet-4-6', messages: [] }); assert.equal(reservaBarata(s), s);

// 5) roteiro: cidade → valor → objetivo → fim → equipe; não repete o que já foi perguntado; áudio pede texto uma vez.
const conv = [P('Oi! Quero a assessoria para arrematar meu imóvel.')];
for (const re of [/^Oi![\s\S]*cidade/, /guardado/, /morar, alugar/, /continuo com você/]) { const t = roteiroSemIa(conv); assert.match(t, re); conv.push(I(t), P('resposta')); }
assert.equal(roteiroSemIa(conv), null); assert.ok(!/equipe|especialista/.test(FIM_SEM_IA));
assert.match(roteiroSemIa([P('oi'), I('Em qual cidade ou região você procura?'), P('Recife. Tem casa?')]), /^Já volto à sua pergunta[\s\S]*guardado/);
assert.match(roteiroSemIa([P('oi'), I('Oi!'), P('[áudio]')]), /por escrito/);

// 6) o respondedor usa o roteiro só para quem não é caso da equipe, e avisa o dono.
const wa = readFileSync(new URL('../../api/whatsapp-responder.js', import.meta.url), 'utf8');
assert.match(wa, /falhaIa && !escaladaCabe\(\{ out: \{\}[\s\S]{0,120}roteiroSemIa\(mensagens\)/); assert.match(wa, /ia:atendimento-fora/);
console.log('OK: Fred no Haiku 5.5, Gemini de reserva e roteiro sem IA');
