// Investidor Pro por R$ 1 no 1º mês (30/12, dono): sobe para o valor normal após o 1º pagamento, avisa 3 dias antes, e o Fred nunca fala do R$ 1 sozinho.
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL ||= 'http://localhost'; process.env.SUPABASE_URL ||= 'http://localhost'; process.env.SUPABASE_SERVICE_KEY ||= 'teste';
const { passoDaEntrada, valorDoMandato, corpoAvisoEntrada } = await import('../../api/_promo-reajuste.js');
const { montarCatalogoWa } = await import('../../api/whatsapp-responder.js');
const { RE_LINK_VENDA } = await import('../../api/_wa-venda.js');
const d = (s) => Date.parse(s);
assert.equal(valorDoMandato({ valor_contratado: null, dados_mp: { auto_recurring: { transaction_amount: 1 } } }), 1);
assert.deepEqual(passoDaEntrada({ pagoEm: null }), { subir: false, avisar: false, fim: null });
let p = passoDaEntrada({ pagoEm: '2027-01-10T12:00:00Z', agora: d('2027-01-11T09:00:00Z') });
assert.ok(p.subir && !p.avisar && p.fim.toISOString().startsWith('2027-02-10'));
p = passoDaEntrada({ pagoEm: '2027-01-10T12:00:00Z', reajustado: true, agora: d('2027-02-08T09:00:00Z') });
assert.ok(!p.subir && p.avisar);
assert.ok(!passoDaEntrada({ pagoEm: '2027-01-10T12:00:00Z', reajustado: true, avisado: true, agora: d('2027-02-08T09:00:00Z') }).avisar);
assert.ok(passoDaEntrada({ pagoEm: '2027-01-31T12:00:00Z', agora: d('2027-02-01T00:00:00Z') }).fim.toISOString().startsWith('2027-02-28'));
assert.match(corpoAvisoEntrada({ nome: 'Ana Teste', plano: 'Investidor Pro', cheio: 89.9, data: '10/02/2027' }), /89,90/);
const planos = [{ plano_key: 'top2', nome: 'Investidor Pro', preco: 89.9, ativo: true }];
assert.doesNotMatch(montarCatalogoWa({ planos }), /PRIMEIRO MÊS/);
const c = montarCatalogoWa({ planos, entrada: { codigo: 'PRO1-TESTE', recorrente_preco: 1, limite_relatorios: 10, validade_ate: '2027-01-15T03:00:00Z' } });
assert.match(c, /R\$ 1,00 hoje e R\$ 89,90 por mês/); assert.match(c, /até 14\/01, às 23:59/); assert.match(c, /#\/promo\/PRO1-TESTE/);
assert.ok(RE_LINK_VENDA.test('https://www.bidprobrasil.com.br/?utm_source=whatsapp#/promo/PRO1-TESTE'));
// 01/01/2027: e-mail da campanha (R$ 1 sempre com os R$ 89,90 e o prazo certo) e o botão "Agora não".
const { montarEmailR1, ultimoDia } = await import('../../api/campanha-r1-enfileirar.js');
const { respostaDoBotao } = await import('../../api/_wa-fluxo.js');
const of = { codigo: 'PRO1-TESTE', recorrente_preco: 1, limite_relatorios: 10, validade_ate: '2027-01-21T03:00:00Z' };
assert.equal(ultimoDia(of.validade_ate), '20/01');
const em = montarEmailR1({ nome: 'ANA <b>', unsubUrl: 'https://x/u', oferta: of, cheio: 89.9 });
assert.equal(em.assunto, 'Ana, conheça o Investidor Pro por R$ 1 no primeiro mês');
for (const s of [em.html, em.texto]) { assert.match(s, /R\$ 1\. A partir do segundo, são R\$ 89,90 por mês/); assert.match(s, /até 20\/01/); assert.match(s, /9 anos que comecei nos leilões/); assert.match(s, /não fazem parte da sua conta gratuita/); assert.match(s, /#\/promo\/PRO1-TESTE/); assert.match(s, /https:\/\/x\/u/); }
assert.match(em.texto, /até 10 de mercado e 10 de documentos já no primeiro mês/); assert.doesNotMatch(em.texto, /vagas/);
assert.match(montarEmailR1({ nome: 'Ana', unsubUrl: 'u', oferta: { ...of, lote_vagas: 50 }, cheio: 89.9 }).texto, /São 50 vagas neste lote, até 20\/01 ou até acabarem, só para quem nunca assinou/);
assert.match(montarEmailR1({ nome: '', unsubUrl: 'u', oferta: of, cheio: 89.9 }).assunto, /^Conheça/);
const msg = [{ autor: 'equipe', texto: 'Até 20/01, dá para usar o Investidor Pro por R$ 1 no primeiro mês.\n\n[Quero conhecer · Agora não]' }];
assert.equal(respostaDoBotao({ falas: ['Agora não'], nossas: msg, nome: 'Ana' })?.acao, 'agora_nao_r1');
assert.equal(respostaDoBotao({ falas: ['Quero conhecer'], nossas: msg }), null);
assert.equal(respostaDoBotao({ falas: ['Agora não', 'quanto custa?'], nossas: msg }), null);
// 01/01/2027: pediu o link → vai o do R$ 1, nunca o do preço cheio; ex-assinante e anual ficam com o normal.
const { segurarLinkVenda } = await import('../../api/_wa-venda.js');
const cat = montarCatalogoWa({ planos, entrada: { codigo: 'PRO1-TESTE', recorrente_preco: 1, limite_relatorios: 10, validade_ate: '2027-01-15T03:00:00Z' } });
const N = (conteudo) => ({ autor_tipo: 'ia', conteudo }); const C = (conteudo) => ({ autor_tipo: 'cliente', conteudo });
const ofe = N('O Investidor Pro é R$ 1 no primeiro mês e R$ 89,90 por mês a partir do segundo. Quer morar, alugar ou revender?');
const r = segurarLinkVenda('Show, Rui! É isso que você procura?', [ofe, C('Revender. Pode mandar o link')], cat);
assert.match(r, /R\$ 1 no primeiro mês e R\$ 89,90 por mês a partir do segundo:\nhttps:\S+#\/promo\/PRO1-TESTE/); assert.doesNotMatch(r, /plano_pro\b|procura\?/);
const simples = N('O Investidor Pro é R$ 1 no primeiro mês e R$ 89,90 por mês depois. Faz sentido para você?');
assert.match(segurarLinkVenda('Que bom!', [simples, C('Sim')], cat), /#\/promo\/PRO1-TESTE/);
const cheioLink = cat.match(/https:\S+plano_pro\S+/)[0];
assert.match(segurarLinkVenda(`Aqui: ${cheioLink}`, [simples, C('Sim')], cat), /#\/promo\//);
assert.match(segurarLinkVenda(`Aqui: ${cheioLink}`, [simples, C('Já fui assinante'), N('O Investidor Pro normal é R$ 89,90 por mês. Faz sentido?'), C('Sim')], cat), /plano_pro/);
assert.match(segurarLinkVenda('Que bom!', [N('O Investidor Pro é R$ 89,90 por mês. Faz sentido para você?'), C('Sim')], cat), /plano_pro/);
assert.doesNotMatch(segurarLinkVenda('Tudo bem.', [ofe, C('Não manda o link')], cat), /https/);
// 01/01/2027: nas redes a oferta se chama "promoção de aniversário"; a primeira resposta é texto fixo.
const { respostaDoAniversario } = await import('../../api/_wa-fluxo.js');
const ani = (x) => respostaDoAniversario({ falas: ['Oi, Fred! Quero saber da promoção de aniversário'], nome: 'ANA', entrada: { ...of, validade_ate: '2027-01-16T03:00:00Z' }, cheio: 89.9, ...x });
assert.match(ani().texto, /^Oi, Ana!/); assert.match(ani().texto, /Até 15\/01, .*R\$ 1 no primeiro mês/); assert.match(ani().texto, /segundo mês são R\$ 89,90 por mês/);
assert.equal(ani({ entrada: null }).acao, 'aniversario_fechada'); assert.doesNotMatch(ani({ entrada: null }).texto, /R\$/);
assert.equal(ani({ jaAssinou: true }), null); assert.equal(ani({ cheio: null }), null);
assert.equal(ani({ falas: ['Hoje é aniversário da minha filha'] }), null);
assert.equal(ani({ falas: ['Promoção de aniversário? Já fui assinante, vale?'] }), null);
assert.equal(ani({ nossas: [{ autor: 'ia', texto: ani().texto }] }), null);
assert.match(cat, /PROMOÇÃO DE ANIVERSÁRIO/); assert.match(cat, /9 anos do Tarcísio/); assert.match(ani().texto, /9 anos do Tarcísio nos leilões/);
assert.match(segurarLinkVenda('Boa!', [C('promoção de aniversário'), N(ani().texto), C('Alugar. Me manda o link')], cat), /#\/promo\/PRO1-TESTE/);
// "E se eu esquecer de cancelar?": resposta fixa, só na oferta do R$ 1 e quando é a única pergunta.
const { respostaEsqueceuCancelar } = await import('../../api/_wa-venda.js');
const FIXA = 'Se você esquecer, a partir do segundo mês são cobrados R$ 89,90 no mesmo cartão. Para isso não te pegar de surpresa, um e-mail avisa 3 dias antes, e você cancela quando quiser, sem multa.';
for (const f of ['E se eu esquecer de cancelar?', 'Oi! E se eu me esquecer de cancelar', 'e se eu não cancelar?', 'Se eu esquecer vão me cobrar?']) assert.equal(respostaEsqueceuCancelar('IA', [ofe, C(f)], cat), FIXA, f);
for (const f of ['E se eu esquecer de cancelar? E aceita Pix?', 'Esqueci a senha', 'Como cancelo?', 'Quero sim']) assert.equal(respostaEsqueceuCancelar('IA', [ofe, C(f)], cat), 'IA', f);
assert.equal(respostaEsqueceuCancelar('IA', [N('O Investidor Pro é R$ 89,90 por mês. Faz sentido?'), C('E se eu esquecer de cancelar?')], cat), 'IA');
assert.equal(respostaEsqueceuCancelar('IA', [ofe, C('E se eu esquecer de cancelar?')], montarCatalogoWa({ planos })), 'IA');
// Envio do link do R$ 1: texto fixo com os dois valores, sem pergunta depois (ensaio de 01/01/2027).
const linkR1 = cat.match(/https:\S+#\/promo\/\S+/)[0];
const iaR1 = `Boa! Ativa o primeiro mês por R$ 1:\n\n${linkR1}\n\nFaz sentido para você começar por esse caminho?`;
const envio = segurarLinkVenda(iaR1, [C('promoção de aniversário'), N(ani().texto), C('Alugar. Me manda o link')], cat);
assert.match(envio, /^É só abrir este link e cadastrar o cartão\. São R\$ 1 no primeiro mês e R\$ 89,90 por mês a partir do segundo:\nhttps/);
assert.doesNotMatch(envio, /\?\s*$|Faz sentido/); assert.match(envio, /comprovante/);
const comDuvida = segurarLinkVenda(iaR1, [N(ani().texto), C('Me manda o link. Serve para veículo?')], cat);
if (RE_LINK_VENDA.test(comDuvida)) assert.match(comDuvida, /89,90/);
// Lotes de vagas (01/01/2027, dono).
const L = { ...of, validade_ate: '2027-02-01T03:00:00Z', lote_vagas: 50, lote_numero: 1 };
assert.match(ani({ entrada: L }).texto, /Até 31\/01,[\s\S]*São 50 vagas neste 1º lote\./); assert.doesNotMatch(ani().texto, /vagas/);
const cheia = ani({ entrada: { ...L, lote_esgotado_em: '2027-01-20T12:00:00Z' } });
assert.equal(cheia.acao, 'aniversario_fechada'); assert.match(cheia.texto, /As vagas do 1º lote da promoção de aniversário já acabaram/);
assert.match(montarCatalogoWa({ planos, entrada: L }), /vagas do 1º lote/); assert.doesNotMatch(montarCatalogoWa({ planos, entrada: { ...L, lote_esgotado_em: 'x' } }), /PRIMEIRO MÊS/);
assert.match(montarEmailR1({ nome: '', unsubUrl: 'u', oferta: L, cheio: 89.9 }).texto, /São 50 vagas neste lote, até 31\/01 ou até acabarem/);
const { avisarLoteR1 } = await import('../../api/_lote-entrada.js');
const roda = async (estado, push) => { const marc = []; const r = await avisarLoteR1(async (m, p, b) => { if (p.startsWith('perfis')) return [{ id: 'd' }]; if (b?.p_avisado) marc.push(b.p_avisado); return estado; }, async () => push); return [r, marc]; };
assert.deepEqual(await roda({ avisar: null }, { enviados: 1 }), [null, []]);
assert.deepEqual(await roda({ avisar: 'perto', lote: 1, vagas: 50, vendidas: 45 }, { enviados: 1, aparelhos: 1 }), ['perto', ['perto']]);
assert.deepEqual(await roda({ avisar: 'acabou', lote: 1, vagas: 50 }, { enviados: 0, aparelhos: 1 }), [null, []]);
// Promoção só para quem pergunta, e aula sem rótulo de "ao vivo" (01/01/2027, dono).
const { semPromoNaoPedida } = await import('../../api/_wa-venda.js'); const { semRotuloAoVivo } = await import('../../api/whatsapp-responder.js');
for (const f of ['Quanto custa o plano?', 'Tenho R$ 100 mil', 'Oi, vim pelo Instagram', 'Tem desconto?', 'Tenho R$ 1.500']) assert.doesNotMatch(semPromoNaoPedida(cat, [C(f)]), /PRIMEIRO MÊS/, f);
for (const f of ['Quero saber da promoção de aniversário', 'Vi a promoção no Instagram', 'É 1 real mesmo?', 'Quero conhecer o Investidor Pro por R$ 1 no primeiro mês.']) assert.match(semPromoNaoPedida(cat, [C(f)]), /PRIMEIRO MÊS/, f);
assert.match(semPromoNaoPedida(cat, [ofe, C('Quero conhecer')]), /PRIMEIRO MÊS/); assert.match(semPromoNaoPedida(cat, [C('oi')]), /PLANO Investidor Pro/);
assert.equal(semRotuloAoVivo('A aula online e ao vivo é terça, às 20h. Quer ir?'), 'A aula online é terça, às 20h. Quer ir?');
assert.equal(semRotuloAoVivo('A palestra não é ao vivo.'), 'A palestra não é ao vivo.');
console.log('oferta-entrada-r1: ok');
