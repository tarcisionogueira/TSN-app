/** 28/12 (dono): quem tem o dinheiro diz se quer aprender ou que façam por ele; quem não tem aprende e junta a reserva. E os vícios de conversa. */
import assert from 'node:assert/strict';
import { decidirReuniao, textoSemReuniao, PERGUNTAS_REUNIAO } from '../../api/_wa-qualificacao.js';
import { ensinaLeilao, notaDaDuvida, temMedoDeGolpe, revisarConsorcio } from '../../api/_conhecimento-leilao.js';
import { motivoRecusa, assuntoDaPergunta } from '../../api/_wa-retomada.js';

const base = { cidade: 'Santos', objetivo: 'morar' };
assert.deepEqual(decidirReuniao(base).falta, ['reserva', 'momento']); // a reserva vem antes do caminho
const comDinheiro = decidirReuniao({ ...base, capital: 150000 });
assert.match(textoSemReuniao(comDinheiro).texto, /aprender a arrematar por conta própria ou prefere que a nossa equipe faça isso por você\?/);
assert.ok(decidirReuniao({ ...base, capital: 150000, momento: 'comprar' }).apta);
assert.equal(decidirReuniao({ ...base, capital: 150000, momento: 'aprender' }).fora, 'aprender');
// Sem a reserva: não ouve "a equipe faz por você", ouve o próximo passo, sem tom de recusa.
const pouco = textoSemReuniao(decidirReuniao({ ...base, capital: 60000 }));
assert.equal(pouco.oferta, 'curso'); assert.match(pouco.texto, /aprender enquanto você junta a sua reserva/); assert.doesNotMatch(pouco.texto, /dinheiro é pouco|não é para|não encaixa|equipe faça/);
for (const p of PERGUNTAS_REUNIAO.reserva) { assert.doesNotMatch(p, /100/); assert.equal(assuntoDaPergunta(p), 'a reserva'); }
assert.match(pouco.texto, /ao menos R\$ 100 mil\. Dá para entrar com menos/); assert.deepEqual(ensinaLeilao(pouco.texto), []);
assert.equal(ensinaLeilao('Dá para entrar com menos no parcelamento judicial, com 25% de entrada, em casos específicos.').length, 1); // a regra técnica segue barrada
for (const p of PERGUNTAS_REUNIAO.momento) assert.doesNotMatch(p, /logo/);

const { valorEmReais } = await import('../../api/_wa-dossie.js');
const { valorDaFala } = await import('../../api/_wa-qualificacao.js');
for (const [t, v] of [['80000mil', 80000], ['80.000 mil', 80000], ['80 mil', 80000], ['150k', 150000], ['1.500 mil', 1500000], ['1,5 mi', 1500000], ['300.000', 300000]]) { assert.equal(valorEmReais(t), v, t); assert.equal(valorDaFala(t), v, t); }
assert.equal(decidirReuniao({ ...base, capital: valorDaFala('80000mil'), momento: 'comprar' }).fora, 'reserva');
const { conferirCapital } = await import('../../api/_wa-dossie.js');
for (const p of PERGUNTAS_REUNIAO.reserva) assert.equal(conferirCapital(null, [{ autor_tipo: 'ia', conteudo: p }, { autor_tipo: 'cliente', conteudo: '80 mil' }]).capital_valor, 80000, p);

for (const f of ['Isso é golpe?', 'tenho medo de cair em golpe', 'Vocês são confiáveis?', 'essa empresa é séria?', 'Não confio nessas coisas']) {
  assert.ok(temMedoDeGolpe(f), f); assert.match(notaDaDuvida(f), /CNPJ[^]*NÃO pergunte de dinheiro/);
}
for (const f of ['Quero comprar uma casa em Santos', 'Tenho medo de perder a vaga', 'Quanto custa?', 'Falo sério, tenho 200 mil']) assert.ok(!temMedoDeGolpe(f), f);

// O assunto já perguntado não volta com outras palavras (Rodrigo e Juçara, 28/12).
assert.equal(assuntoDaPergunta('O imóvel seria para você morar ou para ganhar dinheiro com ele?'), 'morar ou investir');
assert.equal(assuntoDaPergunta('Quanto você tem guardado hoje para investir?'), 'a reserva');
assert.match(motivoRecusa('A nossa equipe confere os documentos antes do lance. Sua ideia é investir ou ter um lugar para morar?', ['É para investir ou para morar?']), /já perguntamos sobre morar ou investir/);
assert.equal(motivoRecusa('A nossa equipe confere os documentos antes do lance. Em qual cidade você procura?', ['É para investir ou para morar?']), null);

const { limparTextoAgenda } = await import('../../api/_wa-agenda.js');
assert.equal(limparTextoAgenda('Certo!\n\n1. Segunda, 04/01: 9h\n2. Segunda, 04/01: 14h\n\nQuando quiser marcar, é só me dizer.').texto.replace(/\s+/g, ' '), 'Certo! Quando quiser marcar, é só me dizer.');

const C = (conteudo) => ({ autor_tipo: 'cliente', conteudo });
const cons = (t) => { const ms = [C(t)]; return revisarConsorcio('Certo.', notaDaDuvida(t, ms), ms); };
assert.match(cons('Consórcio vale a pena? Tenho 200 mil guardados'), /equipe faça isso por você/);
assert.doesNotMatch(cons('Consórcio vale a pena? Tenho 80 mil guardados'), /equipe faça/);
console.log('✓ jeito de conversar: caminho só com reserva, golpe sem dinheiro nem link, assunto não se repete');
assert.equal(conferirCapital({ capital_valor: 80000000 }, [{ autor_tipo: 'ia', conteudo: 'quanto você tem separado para essa operação?' }, { autor_tipo: 'cliente', conteudo: '80000mil' }]).capital_valor, 80000);
