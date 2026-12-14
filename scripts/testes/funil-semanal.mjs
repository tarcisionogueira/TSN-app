// #583: o e-mail do funil semanal sai com os números certos e não quebra com semana vazia.
import assert from 'node:assert/strict';
import { montarEmailFunil, ehSegundaBrasilia } from '../../api/_funil-semanal.js';

const dados = {
  inicio: '2026-12-07', fim: '2026-12-13',
  totais: { gasto: 1709.84, leads: 118, conversas_wa: 37, ativacoes: 7, vendas: 2, receita: 794, cliques: 1043 },
  campanhas: [
    { camp: '[Leads][PPA7D]', canal: 'Meta Ads', gasto: 1344.48, leads: 107, conversas_wa: 0, ativacoes: 5, vendas: 2, receita: 794 },
    { camp: '[WhatsApp][PPA7D]', canal: 'Meta Ads', gasto: 328.17, leads: 5, conversas_wa: 37, ativacoes: 1, vendas: 0, receita: 0 },
    { camp: '(vazia)', gasto: 0, leads: 0, conversas_wa: 0, ativacoes: 0, vendas: 0, receita: 0 },
  ],
  criativos: [{ criativo: '[LL][1%][IG]', leads: 87, ativacoes: 6, vendas: 2 }],
};
const e = montarEmailFunil(dados, { totais: { gasto: 1000, leads: 59 } });
assert.match(e.subject, /07\/12 a 13\/12/);
assert.match(e.subject, /155 contatos/);                       // 118 leads + 37 conversas
assert.match(e.text, /\+71% sobre a semana anterior/);          // gasto 1709,84 vs 1000
assert.match(e.text, /\+100% sobre a semana anterior/);         // leads 118 vs 59
assert.match(e.text, /custo por venda R\$\s?854,92/);
assert.ok(!e.text.includes('(vazia)'), 'linha sem nada não aparece');
assert.match(e.html, /\[LL\]\[1%\]\[IG\]/);
assert.ok(!/<script/i.test(montarEmailFunil({ ...dados, campanhas: [{ camp: '<script>x</script>', gasto: 1 }] }).html), 'escapa HTML');

const vazio = montarEmailFunil({ inicio: '2026-12-14', fim: '2026-12-20', totais: {}, campanhas: [], criativos: [] });
assert.match(vazio.text, /Nenhuma campanha/);
assert.match(vazio.text, /custo por venda —/);

assert.equal(ehSegundaBrasilia(Date.parse('2026-12-14T08:10:00Z')), true);   // segunda 05:10 BRT
assert.equal(ehSegundaBrasilia(Date.parse('2026-12-15T08:10:00Z')), true);   // terça (reserva)
assert.equal(ehSegundaBrasilia(Date.parse('2026-12-14T02:00:00Z')), false);  // ainda domingo 23h BRT
assert.equal(ehSegundaBrasilia(Date.parse('2026-12-16T08:10:00Z')), false);
console.log('funil-semanal: ok');
