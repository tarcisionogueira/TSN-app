// 27/12 (dono): reunião só para quem tem o perfil da Assessoria. Conversas e pessoas inventadas; banco e IA simulados.
import assert from 'node:assert/strict';
import { decidirReuniao, dadosDoDossie, decidirPeloDossie, ehProfissional, interpretarLeitura, valorDaFala, textoSemReuniao, qualificarParaReuniao, decidirPeloFormulario, PERGUNTAS_REUNIAO, comUltimoCaso, arremateComProblema } from '../../api/_wa-qualificacao.js';
import { perguntaDoProduto } from '../../api/_wa-venda.js';
const cheia = { cidade: 'Santos/SP', objetivo: 'morar', momento: 'comprar', capital: 100000 };

// A régua: as quatro, sem exceção.
assert.ok(decidirReuniao(cheia).apta); assert.match(decidirReuniao(cheia).resumo, /Cidade: Santos\/SP · Objetivo: morar · Momento: quer que a equipe faça por ela · Reserva disponível: R\$ 100\.000 ou mais/);
for (const [k, nome] of [['cidade', 'cidade'], ['objetivo', 'objetivo'], ['momento', 'momento'], ['capital', 'reserva']]) { const q = decidirReuniao({ ...cheia, [k]: null }); assert.equal(q.apta, false); assert.deepEqual(q.falta, [nome]); }
for (const [x, fora] of [[{ capital: 99999 }, 'reserva'], [{ capital: 0 }, 'reserva'], [{ momento: 'aprender' }, 'aprender'], [{ profissional: true }, 'profissional'], [{ capital: null, dependeDeVenda: true }, 'venda'], [{ capital: 40000, dependeDeVenda: true }, 'venda']]) { const q = decidirReuniao({ ...cheia, ...x }); assert.equal(q.apta, false); assert.equal(q.fora, fora); }
assert.ok(decidirReuniao({ ...cheia, capital: 150000, dependeDeVenda: true }).apta, 'já tem a reserva; a venda é a mais');
assert.equal(decidirReuniao().apta, false);

// Ficha: faixa que não prova R$ 100 mil não conta.
const ficha = { cidades_interesse: [{ cidade: 'Santos', uf: 'SP' }], perfil_investidor: ['uso_proprio'], perfil_ia: { caminho: 'arrematar' }, faixa_capital: '150_400k' };
assert.ok(decidirPeloDossie(ficha).apta); assert.deepEqual(decidirPeloDossie({ ...ficha, faixa_capital: '50_150k' }).falta, ['reserva']); assert.equal(decidirPeloDossie({ ...ficha, faixa_capital: 'ate_50k' }).fora, 'reserva');
assert.equal(decidirPeloDossie(ficha, ['Sou corretor de imóveis']).fora, 'profissional'); assert.deepEqual(dadosDoDossie(null), { cidade: null, objetivo: null, momento: null, capital: null });
assert.ok(!ehProfissional(['sou corretor e quero uma casa para morar'])); assert.ok(!ehProfissional(['meu corretor falou']));

// Texto: pergunta o que falta, no máximo duas vezes; fora do perfil desce a escada, sem repetir oferta.
const falta = decidirReuniao({ ...cheia, capital: null });
const p1 = textoSemReuniao(falta, []); assert.ok(p1.texto.endsWith(PERGUNTAS_REUNIAO.reserva[0])); assert.equal(p1.oferta, null);
const p2 = textoSemReuniao(falta, [p1.texto]); assert.ok(p2.texto.endsWith(PERGUNTAS_REUNIAO.reserva[1]));
const p3 = textoSemReuniao(falta, [p1.texto, p2.texto]); assert.match(p3.texto, /não consigo marcar/); assert.equal(p3.oferta, 'curso');
const pobre = decidirReuniao({ ...cheia, capital: 30000 });
const o1 = textoSemReuniao(pobre, []); assert.equal(o1.oferta, 'curso'); assert.ok(o1.texto.endsWith(perguntaDoProduto('curso')));
const o2 = textoSemReuniao(pobre, [o1.texto]); assert.equal(o2.oferta, 'investidor_pro'); assert.doesNotMatch(o2.texto, /A reunião é para/, 'não repete o motivo');
const o3 = textoSemReuniao(pobre, [o1.texto, o2.texto]); assert.equal(o3.oferta, null); assert.doesNotMatch(o3.texto, /\?/);
assert.equal(textoSemReuniao(decidirReuniao({ ...cheia, profissional: true }), []).oferta, 'investidor_pro');
for (const t of [p1, p2, p3, o1, o2, o3]) { assert.ok((t.texto.match(/\?/g) || []).length <= 1, t.texto); assert.doesNotMatch(t.texto, /https?:|—/); }

// 28/12 (dono): último caso. Ouviu o curso e o Pro, não fechou e ELA pediu o especialista; precisa do resto do perfil.
const aprende = decidirReuniao({ ...cheia, momento: 'aprender' });
const N = (texto) => ({ nossa: true, texto }), E = (texto) => ({ nossa: false, texto });
const ofertas = [N(perguntaDoProduto('curso')), E('achei caro'), N(perguntaDoProduto('investidor_pro')), E('vou pensar')];
const pede = E('Prefiro falar com um especialista antes');
const uc = comUltimoCaso(aprende, [...ofertas, pede]); assert.ok(uc.apta && uc.ultimoCaso); assert.equal(uc.fora, null); assert.match(uc.resumo, /não fechou e pediu/);
for (const h of [ofertas, [pede, ...ofertas], [ofertas[0], pede], [...ofertas, E('não quero falar com especialista')], [...ofertas, N('Quer falar com um especialista?')]]) assert.equal(comUltimoCaso(aprende, h).apta, false);
for (const x of [{ capital: 60000 }, { capital: null }, { cidade: null }, { profissional: true }]) assert.equal(comUltimoCaso(decidirReuniao({ ...cheia, momento: 'aprender', ...x }), [...ofertas, pede]).apta, false, JSON.stringify(x));

// 29/12 (dono): já arrematou e está com problema = pode agendar, sem reserva; quem só pergunta, já resolveu ou ainda vai comprar, não.
for (const f of [['Eu arrematei uma casa,tem mais de 1 ano não consegui desocupar'], ['arrematei uma casa', 'a pessoa está me ameaçando'], ['Meu pai arrematou um apartamento e o morador não sai'], ['Comprei num leilão da Caixa e está ocupado']]) {
  assert.ok(arremateComProblema(f), f[0]); const d = decidirPeloDossie({ faixa_capital: 'ate_50k' }, f); assert.ok(d.apta && !d.fora); assert.match(d.resumo, /JÁ ARREMATOU/);
}
for (const f of [['Quero arrematar uma casa mas tenho medo de imóvel ocupado'], ['Arrematei uma casa ano passado e quero outra'], ['Arrematei uma casa ocupada, já desocupou, quero outra'], ['Se eu arrematar e não conseguir desocupar?'], []]) assert.ok(!arremateComProblema(f), f[0]);

// Leitura da IA: reserva sem a fala que a prova não vale; lixo lança.
const J = (x) => JSON.stringify({ cidade: 'Santos', objetivo: 'morar', momento: 'comprar', reserva: null, reserva_fala: null, depende_de_venda: false, profissional: false, resumo: 'Quer casa.', ...x });
assert.equal(interpretarLeitura(J({ reserva: 200000, reserva_fala: 'tenho 200 mil' }), ['Tenho 200 mil guardados']).capital, 200000);
assert.equal(interpretarLeitura(J({ reserva: 200000, reserva_fala: 'tenho 200 mil' }), ['oi']).capital, null);
assert.equal(interpretarLeitura(J({ reserva: '200000' }), []).capital, null); assert.throws(() => interpretarLeitura('não sei', []));

// 28/12 (Carmen): "100 mil disponíveis" foi lido abaixo de R$ 100 mil e a reunião foi negada. O número que a pessoa escreveu vence.
for (const n of [100, 99999, 0, 10000]) assert.equal(interpretarLeitura(J({ reserva: n, reserva_fala: '100 mil disponíveis' }), ['100 mil disponíveis']).capital, 100000);
for (const [f, v] of [['tenho R$ 150.000,00 guardados', 150000], ['1,5 milhão', 1500000], ['60 mil', 60000], ['tenho 100 mil ou mais', 100000], ['não tenho 100 mil', null], ['quase 100 mil', null], ['meu apartamento de 350 mil', null], ['50 mil hoje e 80 mil depois', null], ['100', null], ['sim', null]]) assert.equal(valorDaFala(f), v, f);
assert.equal(interpretarLeitura(J({ reserva: 99999, reserva_fala: 'não tenho 100 mil' }), ['não tenho 100 mil']).capital, 99999);
assert.equal(interpretarLeitura(J({ reserva: 100000, reserva_fala: 'sim' }), ['sim']).capital, 100000);
const semUn = interpretarLeitura(J({ reserva: 100, reserva_fala: '100' }), ['100']); assert.equal(semUn.capital, null); assert.ok(semUn.reservaSemProva, 'sem unidade: pergunta de novo');

// Ponta a ponta com banco e IA simulados.
const banco = (msgs, perfil) => async (_m, p) => (p.startsWith('wa_mensagens') ? [...msgs].reverse().map(([autor, texto]) => ({ autor, texto })) : perfil ? [perfil] : []);
const ler = (msgs, ia, x = {}) => qualificarParaReuniao({ sb: banco(msgs, x.perfil), tel: '5500900000001', conv: { user_id: x.perfil ? 'u' : null, dossie: x.dossie }, falas: x.falas || [], ia: async (a) => { ler.prompt = a.prompt; if (ia instanceof Error) throw ia; return ia && { texto: ia }; } });
const conversa = [['ia', 'Quanto você tem?'], ['pessoa', 'tenho 200 mil']];
const ok = await ler(conversa, J({ reserva: 200000, reserva_fala: 'tenho 200 mil' })); assert.ok(ok.apta, 'ficha vazia, mas a conversa tem tudo'); assert.match(ok.resumo, /200\.000\nQuer casa\./); assert.deepEqual(ok.nossas, ['Quanto você tem?']);
assert.match(ler.prompt, /NÓS: Quanto você tem\?\nPESSOA: tenho 200 mil/);
const fichaRica = { ...ficha, faixa_capital: null, capital_disponivel: 350000 };
const vende = [['pessoa', 'vou vender meu apartamento de 350 mil para comprar']];
assert.equal((await ler(vende, J({ depende_de_venda: true }), { perfil: fichaRica })).fora, 'venda', 'a ficha diz 350 mil, mas é o imóvel não vendido');
assert.deepEqual((await ler(vende, J({ reserva: 350000, reserva_fala: 'inventada' }), { perfil: fichaRica })).falta, ['reserva'], 'número sem prova pergunta de novo');
assert.equal((await ler([['pessoa', 'não tenho 100 mil']], J({ reserva: 99999, reserva_fala: 'não tenho 100 mil' }), { perfil: fichaRica })).fora, 'reserva', 'a conversa vence a ficha');
const mudo = console.error; console.error = () => {};
assert.ok((await ler([['pessoa', 'oi']], new Error('fora'), { perfil: fichaRica })).apta, 'IA fora: vale a ficha');
assert.deepEqual((await ler(vende, null, { perfil: fichaRica })).falta, ['reserva'], 'IA fora e venda na conversa: pergunta');
assert.equal((await ler([['pessoa', 'oi']], null)).apta, false, 'IA fora e ficha vazia: nunca marca');
console.error = mudo;
assert.ok((await ler([], new Error('nem chama'), { perfil: { role: 'assessorado' } })).apta, 'cliente da Assessoria');
await assert.rejects(qualificarParaReuniao({ sb: async () => { throw new Error('banco fora'); }, tel: '1' })); await assert.rejects(qualificarParaReuniao({ sb: async () => null, tel: '1' }));

// Formulário do site: a mesma régua, no servidor.
const F = { cidade: 'Santos', objetivo: 'morar', momento: 'comprar', reserva: '100_200', resumo: 'casa' };
assert.ok(decidirPeloFormulario(F).apta); assert.match(decidirPeloFormulario(F).resumo, /de R\$ 100 mil a R\$ 200 mil\ncasa$/);
for (const x of [{ cidade: '' }, { objetivo: 'x' }, { momento: '' }, { reserva: undefined }, { reserva: 'toString' }]) assert.ok(decidirPeloFormulario({ ...F, ...x }).erro);
assert.ok(decidirPeloFormulario({}).erro, 'chamada antiga, sem os campos, não reserva');
for (const [x, s] of [[{ reserva: 'menos_100' }, 'curso'], [{ momento: 'aprender' }, 'curso'], [{ objetivo: 'clientes' }, 'investidor_pro']]) { const q = decidirPeloFormulario({ ...F, ...x }); assert.equal(q.apta, false); assert.equal(q.sugestao, s); assert.ok(q.motivo); }
console.log('✓ reunião só para quem tem o perfil da Assessoria');
const siteArr = decidirPeloFormulario({ cidade: 'Salvador', objetivo: 'morar', momento: 'comprar', reserva: 'menos_100', resumo: 'Arrematei uma casa e não consigo a posse' }); assert.ok(siteArr.apta); assert.match(siteArr.resumo, /JÁ ARREMATOU/);
