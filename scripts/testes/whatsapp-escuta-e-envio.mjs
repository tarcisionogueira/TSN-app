// WhatsApp oficial: (1) a leitura do webhook separa mensagem da pessoa, echo da equipe (pausa a
// IA) e status de entrega; (2) a assinatura HMAC recusa corpo adulterado; (3) o envio só conta
// como enviado com o id da Meta no corpo — 200 sem id é falha (forma nº 1 do CLAUDE.md).
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
const { lerEntregaWa, assinaturaWaConfere, textoDaMensagem } = await import('../../api/whatsapp-webhook.js');
const { variantesTelefone, enviarTextoWa } = await import('../../api/whatsapp-responder.js');

const corpo = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: {
  contacts: [{ wa_id: '5575999998888', profile: { name: 'Maria' } }],
  messages: [
    { from: '5575999998888', id: 'wamid.A', timestamp: '1790000000', type: 'text', text: { body: 'Quero saber da assessoria' } },
    { from: '5575999998888', id: 'wamid.B', timestamp: '1790000001', type: 'image', image: { caption: 'print' } },
    { from: '5575999998888', id: 'wamid.R', timestamp: '1790000002', type: 'reaction', reaction: { emoji: '👍' } },
  ],
  statuses: [{ id: 'wamid.X', status: 'read' }],
  message_echoes: [{ from: '5575911112222', to: '5575977776666', id: 'wamid.E', timestamp: '1790000003', type: 'text', text: { body: 'Oi, aqui é o Tarcisio' } }],
} }] }] };
const { conversas, mensagens, statuses } = lerEntregaWa(corpo);
assert.equal(mensagens.filter((m) => m.autor === 'pessoa' && m.resposta_status === 'pendente').length, 2, 'reação não é mensagem a responder');
assert.equal(mensagens.find((m) => m.wamid === 'wamid.R').texto, 'Reagiu com 👍', 'mas aparece na conversa (24/12)');
{
  const r = lerEntregaWa({ entry: [{ changes: [{ field: 'messages', value: { messages: [
    { from: '5575999998888', id: 'f1', timestamp: '1790000000', type: 'sticker', sticker: { id: '77', mime_type: 'image/webp' } },
    { from: '5575999998888', id: 'f2', timestamp: '1790000001', type: 'reaction', reaction: { message_id: 'x' } },
  ] } }] }] });
  assert.equal(r.mensagens.length, 1, 'tirou a reação: nada a mostrar');
  assert.equal(r.mensagens[0].texto, '[figurinha]'); assert.equal(r.mensagens[0].midia.id, '77');
}
assert.equal(mensagens.find((m) => m.wamid === 'wamid.B').texto, '[imagem: print]');
assert.equal(mensagens.find((m) => m.wamid === 'wamid.A').resposta_status, 'pendente');
const echo = mensagens.find((m) => m.wamid === 'wamid.E');
assert.equal(echo.autor, 'equipe'); assert.equal(echo.telefone, '5575977776666', 'echo: a pessoa é o DESTINATÁRIO');
assert.ok(conversas.find((c) => c.telefone === '5575977776666').ia_pausada_ate, 'humano respondeu → IA pausa');
assert.equal(conversas.find((c) => c.telefone === '5575999998888').nome, 'Maria');
assert.deepEqual(statuses, [{ wamid: 'wamid.X', status: 'read', erro: null, erro_codigo: null, preco_categoria: null }]);

// 10/12 — freios do número: field de conta vira evento (crítico quando custa ou rebaixa); falha traz código e categoria.
{
  const r = lerEntregaWa({ entry: [{ changes: [
    { field: 'template_category_update', value: { message_template_name: 'conta_criada', previous_category: 'UTILITY', new_category: 'MARKETING' } },
    { field: 'phone_number_quality_update', value: { display_phone_number: '550000000000', event: 'DOWNGRADE', current_limit: 'TIER_250' } },
    { field: 'message_template_status_update', value: { event: 'APPROVED', message_template_name: 'abre_x', reason: 'NONE' } },
    { field: 'messages', value: { statuses: [{ id: 'w1', status: 'failed', errors: [{ code: 131049, title: 'limite' }], pricing: { category: 'marketing' } }] } },
  ] }] });
  assert.deepEqual(r.eventos.map((e) => [e.campo, e.evento, e.critico]), [
    ['template_category_update', 'UTILITY -> MARKETING', true],
    ['phone_number_quality_update', 'DOWNGRADE (TIER_250)', true],
    ['message_template_status_update', 'APPROVED', false],
  ]);
  assert.deepEqual(r.statuses, [{ wamid: 'w1', status: 'failed', erro: 'limite', erro_codigo: 131049, preco_categoria: 'marketing' }]);
  assert.equal(r.mensagens.length, 0, 'evento de conta não vira mensagem');
}
assert.equal(textoDaMensagem({ type: 'reaction' }), null);

const bytes = new TextEncoder().encode(JSON.stringify(corpo));
const sig = 'sha256=' + createHmac('sha256', 'segredo').update(bytes).digest('hex');
assert.equal(await assinaturaWaConfere(bytes, sig, ['segredo']), true);
assert.equal(await assinaturaWaConfere(new TextEncoder().encode('{}'), sig, ['segredo']), false);
assert.equal(await assinaturaWaConfere(bytes, sig, ['outro']), false);

const vs = variantesTelefone('5575999998888');
assert.ok(vs.includes('75999998888') && vs.includes('7599998888') && vs.includes('(75) 99999-8888'), vs.join(' | '));

const fake = (status, corpoResp) => async () => new Response(JSON.stringify(corpoResp), { status });
assert.equal(await enviarTextoWa('5575999998888', 'oi', { token: 't', phoneId: '1', fetchImpl: fake(200, { messages: [{ id: 'wamid.OK' }] }) }), 'wamid.OK');
await assert.rejects(enviarTextoWa('5575999998888', 'oi', { token: 't', phoneId: '1', fetchImpl: fake(200, {}) }), /sem id/);
await assert.rejects(enviarTextoWa('5575999998888', 'oi', { token: 't', phoneId: '1', fetchImpl: fake(400, { error: { message: 'Re-engagement message' } }) }), /Re-engagement/);
// Dois números (13/12): entrega para OUTRO phone_number_id é ignorada; a do nosso e a sem metadata seguem.
{
  const msg = (id, pid) => ({ field: 'messages', value: { ...(pid ? { metadata: { phone_number_id: pid } } : {}), messages: [{ id, from: '5511999990000', timestamp: '1700000000', type: 'text', text: { body: 'oi' } }] } });
  const corpo2 = { entry: [{ changes: [msg('w.nosso', '111'), msg('w.outro', '222'), msg('w.semmeta', null)] }] };
  const r = lerEntregaWa(corpo2, '111');
  assert.deepEqual(r.mensagens.map((m) => m.wamid), ['w.nosso', 'w.semmeta']);
  assert.equal(r.ignoradas, 1);
  assert.equal(lerEntregaWa(corpo2).mensagens.length, 3, 'sem WA_PHONE_NUMBER_ID não filtra (comportamento antigo)');
}
console.log('✓ whatsapp: escuta, assinatura, telefone e envio conferidos');

// 01/10 — anúncio Clique-para-WhatsApp: o `referral` da 1ª mensagem vira wa_conversas.origem.
{
  const { lerEntregaWa: ler } = await import('../../api/whatsapp-webhook.js');
  const r = ler({ entry: [{ changes: [{ value: {
    contacts: [{ wa_id: '5575999990000', profile: { name: 'Lead' } }],
    messages: [{ from: '5575999990000', id: 'wamid.ref1', timestamp: '1790800000', type: 'text', text: { body: 'Vi o anúncio' },
      referral: { source_type: 'ad', source_id: '120000', headline: 'Imóveis de leilão com relatório', ctwa_clid: 'abc' } }],
  } }] }] });
  const c = r.conversas[0];
  if (c.origem?.source_id !== '120000' || c.origem?.ctwa_clid !== 'abc' || !c.origem_em) { console.error('FALHOU: referral não gravado', c); process.exit(1); }
  const sem = ler({ entry: [{ changes: [{ value: { messages: [{ from: '5575999990000', id: 'wamid.x', timestamp: '1790800001', type: 'text', text: { body: 'oi' } }] } }] }] });
  if ('origem' in sem.conversas[0]) { console.error('FALHOU: mensagem sem referral apagaria a origem'); process.exit(1); }
  console.log('ok — referral do anúncio vira origem; mensagem sem referral não apaga');
}

// Mídia na conversa (24/12): tipo desconhecido nunca abre no navegador, e o arquivo recusado pela triagem não é guardado.
const { mimeSeguro, caminhoDaMidia, podeGuardar } = await import('../../api/_wa-midia.js');
assert.equal(mimeSeguro('image/webp'), 'image/webp'); assert.equal(mimeSeguro('audio/ogg; codecs=opus'), 'audio/ogg');
for (const x of ['text/html', 'image/svg+xml', '', null]) assert.equal(mimeSeguro(x), 'application/octet-stream', String(x));
assert.equal(caminhoDaMidia(12, 'image/jpeg'), 'whatsapp-midia/12.jpg');
assert.equal(podeGuardar({ midia_proposta: { estado: 'recusado' } }), false); assert.equal(podeGuardar({ midia_proposta: null }), true);
console.log('✓ mídia na conversa');
