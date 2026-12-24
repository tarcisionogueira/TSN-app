// 24/12 (dono): abaixo de R$ 100 mil, curso ou Investidor Pro; o link só sai depois que a pessoa diz sim ao benefício.
import assert from 'node:assert/strict';
import { aceitouProduto, segurarLinkVenda, RE_LINK_VENDA, textoVendaComPergunta } from '../../api/_wa-venda.js';
import { proximoDaReuniao } from '../../api/_wa-reuniao.js';
const P = (conteudo) => ({ autor_tipo: 'cliente', conteudo }); const I = (conteudo) => ({ autor_tipo: 'ia', conteudo });
const PRO = 'https://www.bidprobrasil.com.br/?utm_source=whatsapp#/planos', CURSO = 'https://www.bidprobrasil.com.br/p/curso/abc?utm_source=whatsapp';
const of = I('Com o Investidor Pro você vê a viabilidade de cada imóvel. Faz sentido para você?');

for (const t of ['Sim', 'faz sim', 'Faz sentido', 'quero', 'ok', 'Sim, quanto custa?']) assert.ok(aceitouProduto([of, P(t)]), t);
for (const t of ['Quanto custa?', 'não', 'agora não', 'sim, mas não agora', 'vou pensar', 'como funciona?']) assert.ok(!aceitouProduto([of, P(t)]), t);
for (const t of ['Quero comprar', 'me manda o link', 'quero fazer o curso', 'como faço para assinar?']) assert.ok(aceitouProduto([I('Oi!'), P(t)]), t);
for (const t of ['Quero comprar uma casa', 'manda o link dos imóveis', 'quero o link da palestra', 'não quero comprar o curso']) assert.ok(!aceitouProduto([I('Oi!'), P(t)]), t);
assert.ok(!aceitouProduto([I('Você quer morar ou revender?'), P('Sim')]), 'sim a outra pergunta não libera o link');

const direto = segurarLinkVenda(`Com 40 mil o melhor é aprender antes. É só acessar por aqui:\n\n${CURSO}`, [I('Quanto você tem?'), P('40 mil')]);
assert.doesNotMatch(direto, /https?:/); assert.match(direto, /Com 40 mil/); assert.match(direto, /treinamento/); assert.match(direto, /Faz sentido para você\?$/);
const pro = segurarLinkVenda(`O Investidor Pro mostra os imóveis e a viabilidade de cada um. Faz sentido para você?\n${PRO}`, [P('oi')]);
assert.doesNotMatch(pro, /https?:/); assert.equal((pro.match(/\?/g) || []).length, 1);
assert.ok(RE_LINK_VENDA.test(segurarLinkVenda(`É só assinar aqui:\n${PRO}`, [of, P('Sim')])), 'com o sim, o link vai');
for (const t of ['Oi, tudo bem?', 'Agende: https://www.bidprobrasil.com.br/#/agendar', 'https://chat.whatsapp.com/x']) assert.equal(segurarLinkVenda(t, [P('oi')]), t);

const pobre = proximoDaReuniao([P('quero uma pessoa')], { link: 'x', capital: 40000 });
assert.match(pobre, /treinamento/); assert.doesNotMatch(pobre, /https?:|especialista/);
assert.match(textoVendaComPergunta(), /MENOS DE R\$ 100 MIL/);
console.log('✓ link de venda só depois do sim');
