import assert from 'node:assert/strict';
import { pagoSemAcesso, avisarPagoSemAcesso } from '../../api/_wa-pago-sem-acesso.js';
for (const f of ['Paguei o curso ontem e não consigo acessar, já tentei recuperar a senha três vezes e nada', 'comprei e até agora não recebi nada', 'Fiz o pix e o acesso não foi liberado', 'pagamento aprovado mas não liberou', 'Assinei o plano e estou sem acesso']) assert.equal(pagoSemAcesso([f]), 'novo', f);
for (const f of ['não consigo acessar o site', 'Ainda não paguei, não consigo abrir o link', 'Paguei 200 mil no apartamento', 'quero comprar', 'nunca comprei em leilão e não consigo entender o edital']) assert.equal(pagoSemAcesso([f]), null, f);
assert.equal(pagoSemAcesso(['paguei ontem', 'não consigo entrar']), 'novo', 'relato em duas mensagens');
assert.equal(pagoSemAcesso(['paguei ontem', 'não consigo entrar'], { novas: 2 }), 'novo');
assert.equal(pagoSemAcesso(['paguei e não consigo entrar', 'ainda não consigo entrar']), 'repetido');
assert.equal(pagoSemAcesso(['paguei e não consigo entrar', 'obrigado']), null, 'fala sem relação não avisa de novo');
assert.equal(pagoSemAcesso(['não consigo entrar'], { pagante: true }), 'novo', 'cliente pagante não precisa dizer que pagou');
const rodar = async (situacao, enviados, extra = {}) => {
  const r = { push: [], mail: [] };
  const ok = await avisarPagoSemAcesso({ situacao, sb: async (_m, q) => (q.startsWith('perfis') ? [{ id: 'adm' }] : [{ atendente_id: 'at' }]), avisarNoCelular: async (ids, p) => { r.push.push([ids, p]); return { enviados }; },
    enviarEmail: async (m) => { r.mail.push(m); return { ok: true }; }, atendentePadrao: async () => null, conv: { chamado_id: 'c', nome: '<b>Lia</b>' }, tel: '5500', fala: 'x', site: 's', ...extra });
  return { ok, ...r };
};
let r = await rodar('novo', 1); assert.deepEqual(r.push[0][0], ['at', 'adm']); assert.equal(r.mail.length, 1); assert.doesNotMatch(r.mail[0].html, /<b>Lia<\/b><\/b>/);
assert.equal((await rodar('repetido', 1)).mail.length, 0); assert.equal((await rodar('repetido', 0)).mail.length, 1);
assert.equal((await rodar(null, 1)).push.length, 0);
r = await rodar('novo', 0, { sb: async () => { throw new Error('banco'); } }); assert.equal(r.ok, true, 'banco fora: o e-mail sai');
console.log('✓ pagou e não acessa: a equipe é avisada sempre, sem pausar a IA');
