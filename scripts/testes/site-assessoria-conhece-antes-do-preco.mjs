// 29/12 (dono): no chat do site, "Vcs prestam assistência em arrematação?" recebia a tabela de preços e "quanto você tem separado?".
// Confere que o roteiro de triagem CHEGA à IA no canal do site, junto do catálogo. Fetch simulado, sem custo.
import assert from 'node:assert/strict';
process.env.CLAUDE_KEY = 'teste';
for (const k of ['SUPABASE_SERVICE_KEY', 'SUPABASE_URL', 'VITE_SUPABASE_URL']) delete process.env[k];
let corpo;
globalThis.fetch = async (url, o = {}) => { corpo = JSON.parse(o.body); return new Response(JSON.stringify({ content: [{ type: 'text', text: 'Sim! Você pensa em morar, alugar ou revender?' }] }), { headers: { 'content-type': 'application/json' } }); };
const { responderSuporte } = await import('../../api/chat-suporte.js');
const pedir = async (canal) => { await responderSuporte({ mensagens: [{ autor_tipo: 'cliente', conteudo: 'Vcs prestam assistência em arrematação?' }], canal, catalogo: 'xCATx', apiKey: 'x' }); return corpo.system.map((b) => b.text).join('\n'); };

const site = await pedir('site');
const bloco = site.split('## INTERESSE NA ASSESSORIA pelo chat')[1];
assert.ok(bloco, 'o roteiro da Assessoria não chegou ao chat do site');
assert.match(bloco, /não vai preço, honorário nem pergunta sobre dinheiro/);
assert.ok(bloco.indexOf('o objetivo:') < bloco.indexOf('a cidade ou região') && bloco.indexOf('a cidade ou região') < bloco.indexOf('só então a reserva'));
assert.match(bloco, /#\/agendar/); assert.match(site, /xCATx/);
const wa = await pedir('whatsapp');
assert.ok(!wa.includes('## INTERESSE NA ASSESSORIA pelo chat'), 'o WhatsApp tem roteiro próprio');
for (const t of [site, wa]) { assert.match(t, /NUNCA abre a conversa/); assert.doesNotMatch(t, /separado para essa operação/); }
console.log('OK: no site, conhecer a pessoa vem antes do preço da Assessoria');
