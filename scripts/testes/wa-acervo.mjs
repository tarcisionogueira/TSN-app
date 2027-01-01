// Testes puros: consulta ao acervo e eventos da IA do WhatsApp (api/_wa-acervo.js).
import assert from 'node:assert/strict';
import { lerPedidoAcervo, linkBusca, textoAcervoParaIa, proximaSemanal, textoEventosParaIa, normCidade, padraoBairro, blocoLotes, idsNosTextos, lotesParaCliente, faixaDaBusca, PERGUNTA_FAIXA, bairrosPreferidos } from '../../api/_wa-acervo.js';

assert.equal(normCidade('Feira de Santana'), 'feiradesantana');
assert.equal(normCidade('São José dos Campos'), 'saojosedoscampos');
const p = lerPedidoAcervo('[[ACERVO: uf=ba; cidade=Feira de Santana; tipos=apartamento,casa,mansao; valor_max=400 mil; pagamento=parcelado; condominio=sim]]');
assert.deepEqual(p, { uf: 'BA', cidade: 'Feira de Santana', cidade_norm: 'feiradesantana', tipos: ['apartamento', 'casa'], valor_max: 400000, pagamentos: ['hipotecado', 'financiado'], condominio: true });
assert.equal(lerPedidoAcervo('[[ACERVO: cidade=Feira]]'), null, 'sem UF não consulta');
assert.equal(lerPedidoAcervo('nada'), null);
const link = linkBusca(p);
assert.ok(link.startsWith('https://www.bidprobrasil.com.br/#/buscar?estado=BA&cidades=Feira+de+Santana'));
assert.ok(link.includes('valorMax=400000') && link.includes('utm_medium=ia'));

const r = { total: 36, por_tipo: { apartamento: 20, casa: 16 }, valor_minimo: { menor: 76319, mediana: 138319, maior: 197000 }, desconto_mediano: 23,
  com_desconto_40_mais: 2, aceita_financiamento: 0, em_condominio: 36, judicial: 26, encerram_em_30_dias: 6, com_data_conhecida: 36,
  bairros: [{ bairro: 'Papagaio', n: 7 }], cidades: [], exemplos: [{ tipo: 'casa', bairro: 'Papagaio', valor_avaliacao: 127199, lance_minimo: 76319, desconto_pct: 40, modalidade: 'judicial', forma_pagamento: 'hipotecado' }] };
const t = textoAcervoParaIa(p, r);
assert.ok(t.includes('36 imóvel(is)') && t.includes('Papagaio (7)') && t.includes('parcelado judicial') && t.includes('#/buscar?'));
assert.ok(textoAcervoParaIa(p, null).includes('FALHOU'), 'falha da consulta não vira "zero imóveis"');
assert.ok(textoAcervoParaIa(p, { ...r, total: 0 }).includes('afrouxar'));

// Quarta (3) às 19h de Brasília = 22h UTC. Agora: quinta 10/12/2026 23h UTC (já passou) → quarta seguinte.
assert.equal(proximaSemanal(3, 19, new Date('2026-12-10T23:00:00Z')).toISOString(), '2026-12-16T22:00:00.000Z');
assert.equal(proximaSemanal(3, 19, new Date('2026-12-09T12:00:00Z')).toISOString(), '2026-12-09T22:00:00.000Z');
const agora = new Date('2026-12-10T12:00:00Z');
assert.equal(textoEventosParaIa({ eventos: [{ slug: 'x', titulo: 'Velho', data_hora: '2026-10-15T22:00:00Z' }] }, agora), '', 'evento passado não entra');
{ // Aula toda terça, no mesmo grupo (01/01/2027).
  const { grupoDosLancamentos } = await import('../../api/_wa-acervo.js'); const { jaConvidadoPara } = await import('../../api/whatsapp-responder.js');
  const g = 'https://chat.whatsapp.com/ABCDEFGHIJKLMNOP'; const s = ['05', '12', '19'].map((d) => ({ titulo: 'Aula', oferta: `OFERTA ${d}`, data: `2027-01-${d}T23:00:00Z`, grupo: g, grupo_ate: `2027-01-${Number(d) + 1 < 10 ? '0' : ''}${Number(d) + 1}T02:00:00Z`, ativo: true }));
  const t = textoEventosParaIa({ lancamentos: [...s].reverse() }, new Date('2027-01-02T12:00:00Z'));
  assert.match(t, /OFERTA 05/); assert.doesNotMatch(t, /OFERTA 12|OFERTA 19/); assert.match(t, /PRÓXIMAS AULAS.*12\/01.*19\/01/);
  assert.match(textoEventosParaIa({ lancamentos: s }, new Date('2027-01-06T12:00:00Z')), /OFERTA 12/);
  const g5 = grupoDosLancamentos(s, new Date('2027-01-02T12:00:00Z')); const g12 = grupoDosLancamentos(s, new Date('2027-01-06T12:00:00Z'));
  const c = { grupo_convidado_link: g, grupo_convidado_em: '2027-01-02T12:00:00Z' };
  assert.equal(jaConvidadoPara(c, g5), true); assert.equal(jaConvidadoPara(c, g12), false); assert.equal(jaConvidadoPara({ ...c, grupo_convidado_em: '2027-01-07T12:00:00Z' }, g12), true);
}
const ev = textoEventosParaIa({ eventos: [{ slug: 'leilao-ao-vivo', titulo: 'Aula', recorrencia: 'semanal', recorrencia_dia: 3, recorrencia_hora: 19 }],
  lancamentos: [{ titulo: 'Curso X', quando: 'abre 15/12', oferta: 'bônus de abertura', fecha_em: '2026-12-20T03:00:00Z', link: 'https://evil.com/x' }, { titulo: 'Fechado', fecha_em: '2026-12-01T00:00:00Z' }] }, agora);
assert.ok(ev.includes('/aula/leilao-ao-vivo?') && ev.includes('Curso X') && ev.includes('bônus de abertura'));
assert.ok(!ev.includes('evil.com') && !ev.includes('Fechado'), 'link de fora e lançamento vencido não entram');
const lv = textoEventosParaIa({ lancamentos: [
  { titulo: 'Rascunho', ativo: false, data: '2026-12-20T23:00:00Z' },
  { titulo: 'Passou', data: '2026-12-01T23:00:00Z' },
  { titulo: 'Lançamento Jan', data: '2026-12-15T23:00:00Z', oferta: '30% no anual', fecha_em: '2026-12-18T03:00:00Z', link: 'https://bidprobrasil.com.br/#/planos' },
] }, agora);
assert.ok(!lv.includes('Rascunho') && !lv.includes('Passou'), 'rascunho e lançamento passado sem condição não entram');
assert.ok(lv.includes('Lançamento Jan') && lv.includes('horário de Brasília') && lv.includes('30% no anual') && lv.includes('bidprobrasil.com.br/#/planos'));
// 14/12 (dono): "casas no Nova Esperança, parceladas ou financiadas" — bairro e as DUAS formas.
const pb = lerPedidoAcervo('[[ACERVO: uf=BA; cidade=Feira de Santana; bairro=Nova Esperança; tipos=casa; pagamento=financiado,parcelado]]');
assert.equal(pb.bairro, 'Nova Esperança');
assert.deepEqual(pb.pagamentos, ['financiado', 'hipotecado']);
// Pedir só um dos dois a prazo traz os dois (dono, 14/12); à vista fica sozinho.
assert.deepEqual(lerPedidoAcervo('[[ACERVO: uf=BA; pagamento=financiado]]').pagamentos, ['financiado', 'hipotecado']);
assert.equal(lerPedidoAcervo('[[ACERVO: uf=BA; pagamento=a_vista]]').pagamento, 'a_vista');
assert.equal(pb.pagamento, undefined);
assert.equal(padraoBairro('Nova Esperança'), '*n_v_*_sp_r_n__*');
assert.ok(textoAcervoParaIa(pb, { total: 0 }).includes('NESTE BAIRRO'));
const bl = blocoLotes([{ id: 'abc', titulo: 'Casa', cidade: 'Feira', bairro: 'Nova Esperança', valor_minimo: 100000 }], { cliente: false });
assert.ok(bl.includes('/#/imovel/abc') && bl.includes('criar a conta') && !bl.includes('relatório do 2'));
// 14/12 (dono): "se eu for recusando, vai mandando outros" — os já enviados não voltam; vêm os próximos em desconto.
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const enviados = idsNosTextos([`1) Casa\n   https://www.bidprobrasil.com.br/#/imovel/${U(1)}\n2) x https://www.bidprobrasil.com.br/#/imovel/${U(2)}`]);
assert.deepEqual([...enviados], [U(1), U(2)]);
const fakeSb = async (m, path) => (path.startsWith('imoveis_leilao') ? [1, 2, 3, 4, 5, 6].map((i) => ({ id: U(i), desconto_percentual: 60 - i })) : []);
const prox = await lotesParaCliente(fakeSb, { uf: 'BA' }, null, { excluir: enviados });
assert.deepEqual(prox.map((l) => l.id), [U(3), U(4), U(5)], 'vêm os PRÓXIMOS mais descontados, sem repetir');
assert.equal(prox.restantes, 1);
assert.equal(prox.jaEnviados, 2);
const fim = await lotesParaCliente(fakeSb, { uf: 'BA' }, null, { excluir: new Set([1, 2, 3, 4, 5, 6].map(U)) });
assert.equal(fim.length, 0); assert.equal(fim.jaEnviados, 6);
console.log('ok — acervo: pedido, link filtrado, texto para a IA, falha ≠ zero; eventos: recorrência, vencidos, link só nosso');

// 15/12 (dono): faixa de valor antes de mostrar imóveis (Bela recebeu um de R$ 1,6 mi sem ninguém perguntar).
{
  const sl = lerPedidoAcervo('[[ACERVO: uf=MA; cidade=São Luís; tipos=apartamento,casa]]');
  const prazo = lerPedidoAcervo('[[ACERVO: uf=MA; cidade=São Luís; pagamento=parcelado]]');
  const ia = (conteudo) => [{ autor_tipo: 'ia', conteudo }];
  assert.deepEqual(faixaDaBusca(sl), { perguntar: true }, 'sem valor e sem dossiê: pergunta');
  assert.deepEqual(faixaDaBusca({ ...sl, valor_max: 300000 }), {}, 'já disse o valor: mostra');
  assert.deepEqual(faixaDaBusca(sl, { dossie: { faixa_capital: '150_400k' } }), { teto: 400000 }, 'usa a faixa do dossiê');
  assert.deepEqual(faixaDaBusca(sl, { dossie: { capital_disponivel: 120000, faixa_capital: '50_150k' } }), { teto: 120000 });
  assert.deepEqual(faixaDaBusca(sl, { dossie: { faixa_capital: 'acima_1mi' } }), {}, 'acima de 1 mi: sem teto');
  assert.deepEqual(faixaDaBusca(prazo, { dossie: { faixa_capital: '50_150k' } }), { perguntar: true }, 'a prazo o capital é entrada, não preço');
  assert.deepEqual(faixaDaBusca(sl, { mensagens: ia(`São Luís tem 27. ${PERGUNTA_FAIXA}`) }), {}, 'perguntou uma vez: não trava');
  assert.deepEqual(faixaDaBusca(sl, { mensagens: ia('Quanto você pretende investir nesse primeiro imóvel?') }), {});
  assert.deepEqual(faixaDaBusca(sl, { mensagens: ia('Você pensa em morar, revender ou alugar?') }), { perguntar: true });
  assert.deepEqual(faixaDaBusca(sl, { mensagens: [{ autor_tipo: 'cliente', conteudo: 'até quanto posso financiar?' }] }), { perguntar: true }, 'pergunta da pessoa não conta');
  console.log('ok — faixa de valor antes dos imóveis');
}

// 15/12 (dono): bairros de interesse vêm na frente, sem excluir os demais.
{
  const sl = lerPedidoAcervo('[[ACERVO: uf=MA; cidade=São Luís]]');
  const dossie = { perfil_ia: { bairros: [{ bairro: 'Calhau', cidade: 'São Luís', uf: 'MA' }, { bairro: 'Barra', cidade: 'Salvador', uf: 'BA' }] } };
  assert.deepEqual(bairrosPreferidos(sl, dossie), ['Calhau'], 'só os da cidade pedida');
  assert.deepEqual(bairrosPreferidos({ ...sl, bairro: 'Centro' }, dossie), [], 'pediu um bairro: vale o pedido');
  const L = (i, bairro, d) => ({ id: U(i), bairro, desconto_percentual: d });
  const geral = [L(1, 'Centro', 60), L(2, 'Turu', 50), L(3, null, 45)];
  const pref = [L(7, 'CALHAU', 30), L(8, 'Calhau', 20), L(9, 'Calhau', 10)];
  const caminhos = [];
  const falso = (falha) => async (m, path) => { caminhos.push(path); if (!path.startsWith('imoveis_leilao')) return []; if (!path.includes('&or=(bairro.ilike.')) return geral; if (falha) throw new Error('x'); return pref; };
  const v = await lotesParaCliente(falso(), sl, null, { preferidos: ['Calhau'] });
  assert.deepEqual(v.map((l) => l.id), [U(7), U(8), U(1)], 'dois do bairro preferido e um de outro');
  assert.equal(v.restantes, 3);
  assert.ok(blocoLotes(v).includes('(CALHAU, bairro do seu interesse)') && blocoLotes(v).includes('(Centro)'));
  const aviso = console.warn; console.warn = () => {};
  assert.deepEqual((await lotesParaCliente(falso(true), sl, null, { preferidos: ['Calhau'] })).map((l) => l.id), [U(1), U(2), U(3)], 'leitura do bairro falhou: segue por desconto');
  console.warn = aviso;
  caminhos.length = 0;
  await lotesParaCliente(falso(), sl, null, {});
  assert.equal(caminhos.length, 1, 'sem preferência, nenhuma consulta a mais');
  console.log('ok — bairros de interesse na frente');
}
