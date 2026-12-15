// Link da sala na hora da palestra (15/12): texto por horário, uma vez por pessoa. Sem rede.
import assert from 'node:assert/strict';
import { salaAberta, textoSala, enviarSalaWa } from '../../api/_palestra-sala-wa.js';
const cfg = { sala: 'https://cutt.ly/abc123', titulo: 'Tema', marca: 'x:sala', de: '2026-12-15T22:50:00Z', inicio: '2026-12-15T23:00:00Z', fim: '2026-12-16T00:00:00Z' };
const em = (hm) => Date.parse(`2026-12-15T${hm}:00-03:00`);
assert.equal(salaAberta(cfg, em('19:40')), null); assert.equal(salaAberta(cfg, em('21:00')), null); assert.equal(salaAberta(null), null);
const s = salaAberta(cfg, em('20:00'));
for (const [h, re] of [['19:55', /começa às 20h/], ['20:05', /acabou de começar/], ['20:20', /já está acontecendo e vai até as 21h/], ['20:40', /parte final/], ['20:55', /últimos minutos/]]) {
  const t = textoSala({ nome: 'Ana Souza' }, s, em(h)); assert.match(t, re); assert.match(t, /cutt\.ly\/abc123/); console.log(`[${h}] ${t}\n`);
}
assert.match(textoSala({}, s, em('20:20')), /^Olá! A palestra/);
const base = [{ telefone: '1', nome: 'Ana' }, { telefone: '2', nome: 'Bia' }, { telefone: '3', nome: 'Leo' }, { telefone: '4', nome: 'Rui' }];
const marca = {}; const foi = [];
const sb = async (m, p, b) => {
  if (p.startsWith('wa_mensagens')) return [{ telefone: '2' }];
  if (m === 'GET') return base.filter((c) => marca[c.telefone] !== s.marca);
  const t = p.match(/telefone=eq\.(\d)/)[1]; if (p.includes('or=(') && marca[t] === s.marca) return []; marca[t] = b.palestra_lembrete_wa; return [{ telefone: t }];
};
const enviar = async (t) => { if (t === '4') throw new Error('meta'); foi.push(t); };
const r = await enviarSalaWa({ sb, enviar, s, pular: (t) => t === '3' });
assert.deepEqual([r.enviados, r.falhas], [['1'], 1], 'quem já recebeu da equipe e quem pediu para sair ficam de fora');
await enviarSalaWa({ sb, enviar, s, pular: (t) => t === '3' }); assert.deepEqual(foi, ['1'], 'não repete');
console.log('palestra-sala: ok');
