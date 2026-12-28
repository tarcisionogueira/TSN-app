// 28/12: duas pessoas receberam um link e a sala da agenda virou outra. A troca só acontece se der para avisar a pessoa.
import assert from 'node:assert/strict';
import { montarHorario, planoDaTroca, textoLinkNovo } from '../../api/agenda-reunioes.js';

const agora = Date.parse('2026-12-28T12:00:00Z');
const conv = (horas, extra = {}) => ({ telefone: '5511900000000', canal: 'oficial', optout_em: null, ultima_msg_deles_em: new Date(agora - horas * 3600e3).toISOString(), ...extra });
assert.equal(planoDaTroca({ recebeu: false, conv: null }, agora), 'livre');
assert.equal(planoDaTroca({ recebeu: true, conv: conv(9) }, agora), 'avisar');
assert.equal(planoDaTroca({ recebeu: true, conv: conv(62) }, agora), 'travar', 'janela de 24 h fechada');
assert.equal(planoDaTroca({ recebeu: true, conv: conv(23.99) }, agora), 'travar', 'janela fechando durante a troca');
assert.equal(planoDaTroca({ recebeu: true, conv: conv(1, { optout_em: '2026-12-27' }) }, agora), 'travar');
assert.equal(planoDaTroca({ recebeu: true, conv: conv(1, { canal: 'evolution' }) }, agora), 'travar');
assert.equal(planoDaTroca({ recebeu: true, conv: null }, agora), 'travar');
assert.match(textoLinkNovo('https://meet.google.com/abc'), /mudou.*https:\/\/meet\.google\.com\/abc/s);

const r = { id: 1, inicio: '2026-12-28T12:00:00Z', reservado_em: 'x', estado: 'confirmada', nome: 'Fulana' };
assert.equal(montarHorario(r).situacao, 'confirmada');
assert.equal(montarHorario({ ...r, falta_em: 'y' }).situacao, 'faltou');
assert.equal(montarHorario({ ...r, falta_em: 'y' }, { oculta: true }).situacao, 'ocupado', 'o consultor não vê a falta de quem não é dele');
console.log('agenda-troca-de-sala: ok');
