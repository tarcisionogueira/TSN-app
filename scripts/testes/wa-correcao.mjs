// 29/12 (Juçara): correção aprovada sai uma vez, na frente da próxima resposta. Sem rede.
import assert from 'node:assert/strict';
import { enviarComCorrecao, pegarCorrecao } from '../../api/_wa-correcao.js';
const mundo = (inicial) => { const m = { valor: inicial, env: [] }; m.sb = async (met, p, b) => {
  if (met === 'GET') return m.valor ? [{ correcao_pendente: m.valor }] : [];
  if (p.includes('not.is.null')) { if (!m.valor) return []; m.valor = null; return [{ telefone: '1' }]; }
  if (m.valor == null) m.valor = b.correcao_pendente; return null; };
  m.enviar = async (t) => { m.env.push(t); return 'w'; }; return m; };
let m = mundo('Uma correção.');
let r = await enviarComCorrecao({ sb: m.sb, tel: '1', texto: 'Oi!', enviar: m.enviar });
assert.deepEqual(m.env, ['Uma correção.\n\nOi!']); assert.equal(r.texto, m.env[0], 'o painel registra o que saiu'); assert.equal(m.valor, null);
await enviarComCorrecao({ sb: m.sb, tel: '1', texto: 'E agora?', enviar: m.enviar }); assert.equal(m.env[1], 'E agora?', 'não repete');
m = mundo('C'); const dois = await Promise.all([pegarCorrecao(m.sb, '1'), pegarCorrecao(m.sb, '1')]); assert.deepEqual(dois.sort(), ['', 'C'], 'duas rodadas juntas: só uma leva');
const erro = console.error; console.error = () => {};
m = mundo('C'); await assert.rejects(enviarComCorrecao({ sb: m.sb, tel: '1', texto: 'x', enviar: async () => { throw new Error('Meta 500 (#131000)'); } })); assert.equal(m.valor, 'C', 'a Meta recusou: volta à fila');
m = mundo('C'); await assert.rejects(enviarComCorrecao({ sb: m.sb, tel: '1', texto: 'x', enviar: async () => { throw new Error('timeout'); } })); assert.equal(m.valor, null, 'incerto: não repete');
r = await enviarComCorrecao({ sb: async () => { throw new Error('banco'); }, tel: '1', texto: 'Oi', enviar: async () => 'w' }); assert.equal(r.texto, 'Oi', 'banco fora não segura a resposta');
console.error = erro;
console.log('✓ correção pendente sai uma vez só');
