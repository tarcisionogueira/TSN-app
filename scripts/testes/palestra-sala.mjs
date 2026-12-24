// Link da sala na hora da palestra (15/12): texto por horário, uma vez por pessoa. Sem rede.
import assert from 'node:assert/strict';
import { linkIndividual, salaComCodigo } from '../../api/_sala-link.js';
import { RE_SEM_LINK, salaAberta, textoSala, enviarSalaWa } from '../../api/_palestra-sala-wa.js';
const cfg = { sala: 'https://cutt.ly/abc123', titulo: 'Tema', marca: 'x:sala', de: '2026-12-15T22:50:00Z', inicio: '2026-12-15T23:00:00Z', fim: '2026-12-16T00:00:00Z' };
const em = (hm) => Date.parse(`2026-12-15T${hm}:00-03:00`);
assert.equal(salaAberta(cfg, em('19:40')), null); assert.equal(salaAberta(cfg, em('21:00')), null); assert.equal(salaAberta(null), null);
const s = salaAberta(cfg, em('20:00'));
for (const [h, re] of [['19:55', /começa às 20h/], ['20:05', /acabou de começar/], ['20:20', /já está acontecendo e vai até as 21h/], ['20:40', /parte final/], ['20:55', /últimos minutos/]]) {
  const t = textoSala({ nome: 'Ana Souza' }, s, em(h)); assert.match(t, re); assert.match(t, /cutt\.ly\/abc123/); console.log(`[${h}] ${t}\n`);
}
assert.match(textoSala({}, s, em('20:20')), /^Olá! A palestra/);
const rp = { ...s, publico: 'replay' };
for (const h of ['19:55', '20:05', '20:55']) { const t = textoSala({ nome: 'Ana' }, rp, em(h)); assert.match(t, h < '20' ? /começa às 20h/ : /desde o início/); assert.ok(!/ao vivo|grava/i.test(t)); assert.match(t, /sem som/); assert.ok(!/últimos|parte final|acabou de/.test(t)); }
const base = [{ telefone: '1', nome: 'Ana' }, { telefone: '2', nome: 'Bia' }, { telefone: '3', nome: 'Leo' }, { telefone: '4', nome: 'Rui' }, { telefone: '5', nome: 'Eva', ultima_msg_deles_em: '2026-12-15T23:20:00Z' }, { telefone: '6', nome: 'Gil' }, { telefone: '7', nome: 'Loja' }];
const marca = {}; const foi = [];
const sb = async (m, p, b) => {
  if (p.startsWith('wa_mensagens?direcao=eq.recebida')) return [{ telefone: '6', texto: 'Agora não' }, { telefone: '7', texto: 'Agradecemos sua mensagem. Não estamos disponíveis no momento' }];
  if (p.startsWith('wa_mensagens')) return [{ telefone: '2', criado_em: '2026-12-15T22:34:00Z' }, { telefone: '5', criado_em: '2026-12-15T22:34:00Z' }];
  if (m === 'GET') return base.filter((c) => marca[c.telefone] !== s.marca);
  const t = p.match(/telefone=eq\.(\d)/)[1]; if (p.includes('or=(') && marca[t] === s.marca) return []; marca[t] = b.palestra_lembrete_wa; return [{ telefone: t }];
};
const enviar = async (t) => { if (t === '4') throw new Error('meta'); foi.push(t); };
const r = await enviarSalaWa({ sb, enviar, s, pular: (t) => t === '3' });
assert.deepEqual([r.enviados, r.falhas], [['1', '5'], 1], 'quem já recebeu da equipe e quem pediu para sair ficam de fora');
await enviarSalaWa({ sb, enviar, s, pular: (t) => t === '3' }); assert.deepEqual(foi, ['1', '5'], 'não repete; quem escreveu depois do link da equipe recebe');
for (const t of ['já entrei', 'estou assistindo', 'Obrigada!', 'não posso hoje', 'Agora não', 'Não', 'Já entrei']) assert.ok(RE_SEM_LINK.test(t), t);
for (const t of ['quero o link', 'sim', 'não consigo entrar', 'não recebi']) assert.ok(!RE_SEM_LINK.test(t), t);
// 23/12: despedida e ofensa valem a janela inteira; o filtro antigo só via a última hora (Helio, 63 min; Antônio, véspera).
{
  const velha = new Date(em('18:50')).toISOString();
  const falas = { 1: 'Então vamos deixa como está ok muito obrigado', 2: 'Bando de charlatão', 3: 'Obrigado!', 4: 'Quero terreno em Catanduva' };
  const saiu = []; let consulta = '';
  const sb2 = async (m, p) => {
    if (p.includes('direcao=eq.recebida')) { consulta = p; return Object.entries(falas).map(([telefone, texto]) => ({ telefone, texto, criado_em: velha })); }
    if (p.startsWith('wa_mensagens')) return [];
    return m === 'GET' ? Object.keys(falas).map((telefone) => ({ telefone })) : [{ telefone: 'x', codigo: 'ab12ab12ab' }];
  };
  await enviarSalaWa({ sb: sb2, enviar: async (t) => saiu.push(t), s, agoraMs: em('20:00') });
  assert.deepEqual(saiu, ['3', '4'], 'quem encerrou ou ofendeu não recebe; quem só agradeceu ou conversou antes, recebe');
  assert.match(decodeURIComponent(consulta), /criado_em=gt\.2026-12-14T23:02/, 'lê a janela de 24 h, não a última hora');
}
// 16/12: sem `de`, abre 10 min antes; link individual identifica pelo utm_content e cai no link geral se o banco falhar.
const { de, ...semDe } = cfg; assert.equal(salaAberta(semDe, em('19:49')), null); assert.ok(salaAberta(semDe, em('19:50')));
const url = new URL(salaComCodigo('https://x.com/a/?d=1&direct=1', 'ab12ab12ab')); assert.equal(url.searchParams.get('utm_content'), 'ab12ab12ab'); assert.equal(url.searchParams.get('direct'), '1');
const pes = { telefone: '9', marca: 'm', sala: 'https://x.com/a' };
assert.match(await linkIndividual({ ...pes, sb: async (m, p, b) => [{ codigo: b.codigo }] }), /\/palestra\/[0-9a-f]{10}$/);
assert.match(await linkIndividual({ ...pes, sb: async (m) => (m === 'POST' ? [] : [{ codigo: 'ab12ab12ab' }]) }), /ab12ab12ab$/);
assert.equal(await linkIndividual({ ...pes, sb: async () => { throw new Error('fora'); } }), pes.sala);
console.log('palestra-sala: ok');
// 16/12: mesma sala em duas sessões; cada uma com a sua marca, link sai 10 min antes.
{
  const { salaAberta: sa } = await import('../../api/_palestra-sala-wa.js');
  const c2 = { sala: 'https://x/y', marca: 'replay', publico: 'replay', sessoes: ['2026-12-16T23:00:00Z', '2026-12-17T23:00:00Z'] };
  assert.equal(sa(c2, Date.parse('2026-12-16T22:40Z')), null);
  assert.equal(sa(c2, Date.parse('2026-12-16T22:51Z'))?.marca, 'replay:2026-12-16');
  assert.equal(sa(c2, Date.parse('2026-12-17T00:01Z')), null);
  assert.equal(sa(c2, Date.parse('2026-12-17T23:30Z'))?.marca, 'replay:2026-12-17');
  console.log('palestra-sala sessoes: ok');
}
