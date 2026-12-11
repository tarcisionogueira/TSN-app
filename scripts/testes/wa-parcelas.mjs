// Régua de parcela no WhatsApp (10/12): quem entra, quem envia, o pedido de guia e a mídia do webhook.
import assert from 'node:assert/strict';
import { comBidPro, podeEnviarPara, telefoneWa, imovelCurto, RE_PEDIU_GUIA, textoArremateParaIa, guiaAprovada } from '../../api/_wa-parcelas.js';
import { lerEntregaWa } from '../../api/whatsapp-webhook.js';

const arr = { id: 'a1', titulo: 'Apartamento 2 quartos em Feira de Santana/BA', valor_arrematacao: 300000, data_arrematacao: '2026-11-20',
  parcelamento: { forma: 'parcelado', entrada_pct: 25, parcelas: 30, pagas: [0] } };
const caso = { id: 'c1', posse_em: null, registro_em: null, concluido_em: null, tipo_leilao: 'judicial' };

// Quem entra: judicial + parcelado + caso aberto + sem (posse E registro).
assert.equal(comBidPro({ arr, caso, modalidade: 'judicial' }), true);
assert.equal(comBidPro({ arr, caso, modalidade: 'extrajudicial' }), false, 'extrajudicial não entra');
assert.equal(comBidPro({ arr: { ...arr, parcelamento: { forma: 'a_vista' } }, caso, modalidade: 'judicial' }), false, 'à vista não entra');
assert.equal(comBidPro({ arr, caso: null, modalidade: 'judicial' }), false, 'sem caso não é conosco');
assert.equal(comBidPro({ arr, caso: { ...caso, posse_em: '2026-12-01' }, modalidade: 'judicial' }), true, 'só posse: ainda conosco');
assert.equal(comBidPro({ arr, caso: { ...caso, posse_em: '2026-12-01', registro_em: '2026-12-05' }, modalidade: 'judicial' }), false, 'posse + registro: sai');
assert.equal(comBidPro({ arr, caso: { ...caso, concluido_em: '2026-12-05' }, modalidade: 'judicial' }), false, 'caso concluído sai');
assert.equal(comBidPro({ arr, caso }), true, 'sem modalidade do acervo usa o tipo do caso');

// Telefone e interruptor (mesmo da IA).
assert.equal(telefoneWa('(75) 99999-1234'), '5575999991234');
assert.equal(telefoneWa('+55 75 99999-1234'), '5575999991234');
assert.equal(telefoneWa('123'), null);
assert.equal(podeEnviarPara('5575999991234', { WA_BOT_ATIVO: '1' }), true);
assert.equal(podeEnviarPara('5575999991234', { WA_BOT_TESTE: '557599991234' }), true, 'teste sem o 9 casa');
assert.equal(podeEnviarPara('5575999991234', { WA_BOT_TESTE: '5571988887777' }), false);
assert.equal(podeEnviarPara('5575999991234', {}), false, 'desligado não envia');

assert.ok(imovelCurto({ titulo: 'x'.repeat(90) }).length <= 60);
assert.equal(imovelCurto({ cidade: 'Salvador', estado: 'BA' }), 'imóvel em Salvador/BA');

// Pedido de guia: botão e texto livre; não confunde com outra coisa.
for (const t of ['Receber a guia', 'me manda o boleto', 'cadê a guia da parcela?', 'preciso da guia']) assert.ok(RE_PEDIU_GUIA.test(t), t);
for (const t of ['Já paguei', 'quero saber da posse', 'qual o valor?']) assert.ok(!RE_PEDIU_GUIA.test(t), t);

// Guia só conta se o dono aprovou e enviou.
assert.equal(guiaAprovada({ parcelamento: { guias: { 2: { storage_path: 'x', aguardando_aprovacao: true } } } }, 2), null);
assert.ok(guiaAprovada({ parcelamento: { guias: { 2: { storage_path: 'x', enviada_em: '2026-12-01T00:00:00Z' } } } }, 2));

// Contexto da IA: não vende, recomenda 1 dia antes, pede comprovante e dá o link dos documentos.
const ctx = textoArremateParaIa([{ arr, processo: '0001' }], '2026-12-10');
assert.match(ctx, /NÃO ofereça produto/);
assert.match(ctx, /1 dia antes/);
assert.match(ctx, /COMPROVANTE/);
assert.match(ctx, /arrematados/);
assert.equal(textoArremateParaIa([]), '');

// Webhook guarda o id da mídia (foto/PDF) e não muda texto.
const corpo = { entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: '5575999991234', profile: { name: 'M' } }], messages: [
  { from: '5575999991234', id: 'wamid.1', timestamp: '1765400000', type: 'document', document: { id: 'MID1', mime_type: 'application/pdf', filename: 'comprovante.pdf' } },
  { from: '5575999991234', id: 'wamid.2', timestamp: '1765400001', type: 'text', text: { body: 'oi' } },
] } }] }] };
const { mensagens } = lerEntregaWa(corpo);
assert.deepEqual(mensagens[0].midia, { id: 'MID1', mime: 'application/pdf', nome: 'comprovante.pdf' });
assert.equal(mensagens[0].texto, '[documento]');
assert.equal(mensagens[1].midia, undefined);

console.log('✅ wa-parcelas: régua (judicial parcelado conosco), interruptor, pedido de guia, contexto da IA e mídia do webhook — ok');
