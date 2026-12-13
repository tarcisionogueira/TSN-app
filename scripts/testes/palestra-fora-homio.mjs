// 13/12: inscrito na palestra pelo WhatsApp (fora da Homio) recebe confirmação e lembrete; contato vai à Homio.
import assert from 'node:assert/strict';
import { emailDevido, textoEmailPalestra } from '../../api/_palestra-fora-homio.js';
import { corpoContatoHomio, telefoneE164 } from '../../api/_homio-io.js';

const data = Date.parse('2026-12-15T23:00:00Z');
const H = 3600e3;
const lead = { email: 'a@b.com', nome: 'Maria Silva', telefone: '11987654321', campanha: 'lancamento', utm: { utm_source: 'whatsapp_anuncio' } };

assert.equal(emailDevido(lead, data, data - 48 * H), 'confirmacao');
assert.equal(emailDevido({ ...lead, palestra_confirmacao_em: 'x' }, data, data - 48 * H), null);
assert.equal(emailDevido({ ...lead, palestra_confirmacao_em: 'x' }, data, data - 6 * H), 'lembrete');
assert.equal(emailDevido(lead, data, data - 6 * H), 'lembrete', 'no dia, o lembrete cobre a confirmação');
assert.equal(emailDevido({ ...lead, palestra_lembrete_em: 'x' }, data, data - 6 * H), null);
assert.equal(emailDevido(lead, data, data + H), null, 'depois da palestra, nada');
assert.equal(emailDevido({ ...lead, email: null }, data, data - 48 * H), null);

const ev = { titulo: 'Como ficar pronto para arrematar em 7 dias', hora: '20h', curto: 'terça-feira, 15/12, às 20h', extenso: 'terça-feira, 15 de dezembro, às 20h', grupo: 'https://chat.whatsapp.com/X' };
const c = textoEmailPalestra('confirmacao', lead, ev);
assert.match(c.assunto, /confirmada: terça-feira, 15\/12, às 20h/);
assert.match(c.text, /^Olá, Maria!/);
assert.match(c.html, /chat\.whatsapp\.com\/X/);
assert.match(c.html, /wa\.me\/551151044959/);
assert.doesNotMatch(c.text, /R\$/, 'e-mail de inscrição não fala de preço');
const l = textoEmailPalestra('lembrete', lead, ev);
assert.match(l.assunto, /^Hoje às 20h/);
assert.doesNotMatch(textoEmailPalestra('confirmacao', lead, { ...ev, grupo: null }).html, /chat\.whatsapp/);

assert.equal(telefoneE164('11987654321'), '+5511987654321');
assert.equal(telefoneE164('5511987654321'), '+5511987654321');
assert.equal(telefoneE164('123'), '');
const corpo = corpoContatoHomio(lead, 'LOC');
assert.deepEqual(corpo.tags, ['bidpro-whatsapp', 'palestra-lancamento']);
assert.equal(corpo.firstName, 'Maria'); assert.equal(corpo.lastName, 'Silva'); assert.equal(corpo.phone, '+5511987654321');
assert.equal(corpoContatoHomio({ ...lead, utm: { utm_medium: 'fila' } }, 'LOC').tags[0], 'bidpro-inscricao');
console.log('ok: palestra-fora-homio');
