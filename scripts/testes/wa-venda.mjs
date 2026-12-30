// 24/12 (dono): abaixo de R$ 100 mil, curso ou Investidor Pro; o link só sai depois que a pessoa diz sim ao benefício.
import assert from 'node:assert/strict';
import { entregarLinkVenda, aceitouProduto, segurarLinkVenda, RE_LINK_VENDA, textoVendaComPergunta } from '../../api/_wa-venda.js';
import { decidirReuniao } from '../../api/_wa-qualificacao.js';
import { proximoDaReuniao } from '../../api/_wa-reuniao.js';
const P = (conteudo) => ({ autor_tipo: 'cliente', conteudo }); const I = (conteudo) => ({ autor_tipo: 'ia', conteudo });
const PRO = 'https://www.bidprobrasil.com.br/?utm_source=whatsapp#/planos', CURSO = 'https://www.bidprobrasil.com.br/p/curso/abc?utm_source=whatsapp';
const of = I('Com o Investidor Pro você vê a viabilidade de cada imóvel. Faz sentido para você?');

for (const t of ['Sim', 'faz sim', 'Faz sentido', 'quero', 'ok', 'Sim, quanto custa?']) assert.ok(aceitouProduto([of, P(t)]), t);
for (const t of ['Quanto custa?', 'não', 'agora não', 'sim, mas não agora', 'vou pensar', 'como funciona?']) assert.ok(!aceitouProduto([of, P(t)]), t);
for (const t of ['Quero comprar', 'me manda o link', 'quero fazer o curso', 'como faço para assinar?']) assert.ok(aceitouProduto([I('Oi!'), P(t)]), t);
for (const t of ['Quero comprar uma casa', 'manda o link dos imóveis', 'quero o link da palestra', 'não quero comprar o curso']) assert.ok(!aceitouProduto([I('Oi!'), P(t)]), t);
assert.ok(!aceitouProduto([I('Você quer morar ou revender?'), P('Sim')]), 'sim a outra pergunta não libera o link');

// 30/12 (dono): o curso vai com o link aberto, uma vez, com pergunta e sem comprovante; recusa, golpe ou link repetido seguram.
const RECO = `Com 40 mil o melhor é aprender antes, no treinamento. É só acessar por aqui:\n\n${CURSO}`;
const aberto = segurarLinkVenda(RECO, [I('Quanto você tem?'), P('40 mil')]);
assert.ok(aberto.includes(CURSO)); assert.match(aberto, /Faz sentido para você\?$/); assert.doesNotMatch(aberto, /comprovante/);
for (const h of [[I('Oi'), P('não quero curso')], [I('Oi'), P('isso é golpe?')], [I(`Veja: ${CURSO}`), P('40 mil')]]) assert.doesNotMatch(segurarLinkVenda(RECO, h), /https?:/, h[1].conteudo);
const direto = segurarLinkVenda(`Com 40 mil o melhor é aprender antes. É só acessar por aqui:\n\n${CURSO}`, [I('Quanto você tem?'), P('40 mil')]);
assert.doesNotMatch(direto, /https?:/); assert.match(direto, /Com 40 mil/); assert.match(direto, /treinamento/); assert.match(direto, /Faz sentido para você\?$/);
assert.match(textoVendaComPergunta(), /LINK ABERTO/); assert.match(textoVendaComPergunta(), /Sem palestra no bloco EVENTOS, não fale de oferta especial/);
const pro = segurarLinkVenda(`O Investidor Pro mostra os imóveis e a viabilidade de cada um. Faz sentido para você?\n${PRO}`, [P('oi')]);
assert.doesNotMatch(pro, /https?:/); assert.equal((pro.match(/\?/g) || []).length, 1);
assert.ok(RE_LINK_VENDA.test(segurarLinkVenda(`É só assinar aqui:\n${PRO}`, [of, P('Sim')])), 'com o sim, o link vai');
for (const t of ['Oi, tudo bem?', 'Agende: https://www.bidprobrasil.com.br/#/agendar', 'https://chat.whatsapp.com/x']) assert.equal(segurarLinkVenda(t, [P('oi')]), t);

// 24/12: quem disse sim e ficou sem link recebe o link; na dúvida sobre qual produto, ou com pergunta junto, nada muda.
const CAT = `- PLANO Investidor Pro. Link: https://x.com/?utm_content=plano_pro#/planos\n- CURSO "Pronto". Link: ${CURSO}`;
const ofC = I('O treinamento ensina a ler o edital. Faz sentido para você?');
const deu = segurarLinkVenda('Boa escolha. Posso te mandar o link do curso?', [ofC, P('Faz sim')], CAT);
assert.ok(deu.includes(CURSO)); assert.doesNotMatch(deu, /Posso te mandar/); assert.match(deu, /^Boa escolha\./);
assert.match(entregarLinkVenda('Legal!', [of, P('Sim')], CAT), /plano_pro#\/planos/);
for (const [n, d] of [[ofC, 'Sim, quanto custa?'], [ofC, 'vou pensar'], [I('Você já fez algum curso de leilão?'), 'Sim'], [I('Prefere o treinamento ou o Investidor Pro, faz sentido?'), 'Sim']]) assert.equal(entregarLinkVenda('Certo.', [n, P(d)], CAT), 'Certo.', d);
for (const r of ['Escolha o horário: https://www.bidprobrasil.com.br/#/agendar', 'No lançamento sai mais em conta.', `Aqui: ${CURSO}`]) assert.equal(entregarLinkVenda(r, [ofC, P('Sim')], CAT), r);
assert.equal(entregarLinkVenda('Certo.', [ofC, P('Sim')], ''), 'Certo.', 'sem catálogo não inventa link');
assert.equal(segurarLinkVenda('Acesse o link do catálogo.', [P('oi')]), 'Acesse o link.');

const pobre = proximoDaReuniao([P('quero uma pessoa')], { link: 'x', qualif: decidirReuniao({ capital: 40000 }) });
assert.match(pobre, /treinamento/); assert.doesNotMatch(pobre, /https?:|especialista/);
assert.doesNotMatch(textoVendaComPergunta(), /COMPRAR_OU_EQUIPE/); assert.match(textoVendaComPergunta(), /Não ofereça reunião para salvar a venda/);
assert.match(textoVendaComPergunta(), /MENOS DE R\$ 100 MIL/);

// 24/12 (dono): com o link vai o pedido do print, uma vez; o print é só registro.
const { PEDE_COMPROVANTE } = await import('../../api/_wa-venda.js');
for (const t of ['Acho que sim', 'Faz sentido', 'Faz muito sentido', 'Tá bom', 'certo']) assert.ok(aceitouProduto([ofC, P(t)]), t);
assert.ok(!aceitouProduto([ofC, P('acho que não')]));
const comLink = segurarLinkVenda(`Aqui está:\n${CURSO}\n\nO que achou de dar esse passo?`, [ofC, P('Sim')], CAT);
assert.ok(comLink.endsWith(PEDE_COMPROVANTE)); assert.ok(comLink.includes(CURSO)); assert.doesNotMatch(comLink, /\?$|O que achou/m);
assert.ok(deu.endsWith(PEDE_COMPROVANTE));
assert.doesNotMatch(segurarLinkVenda(`De novo: ${CURSO}`, [I(PEDE_COMPROVANTE), P('manda o link do curso')], CAT), /comprovante/);
const dela2 = segurarLinkVenda(`Aqui: ${CURSO}\nMe manda o print do comprovante, combinado?`, [ofC, P('Sim')], CAT);
assert.match(dela2, /combinado\?\n\nO acesso é liberado/); assert.equal((dela2.match(/comprovante/g) || []).length, 1);
assert.match(PEDE_COMPROVANTE, /compensado/); assert.doesNotMatch(direto, /comprovante/);
// 26/12: a trava tirou o link e deixou "vamos nele, depois de pagar me manda o print".
// Perguntou o preço e o link foi junto: termina com UMA pergunta (30/12, dono). Sem pergunta de preço, não.
{
  const r = `Sai por R$ 997 à vista ou 12x no cartão.\n\nPara garantir: ${CURSO}`;
  const f = segurarLinkVenda(r, [ofC, P('Faz sim. Quanto custa e o que vem junto?')], CAT);
  assert.ok(/parcelado no cartão\?$/.test(f) && f.match(/\?(?=\s|$)/g).length === 1, f);
  assert.doesNotMatch(segurarLinkVenda(r, [ofC, P('Sim')], CAT), /\?(?:\s|$)/);
  assert.doesNotMatch(segurarLinkVenda(r, [ofC, P('Faz sim, quanto custa parcelado?')], CAT), /\?(?:\s|$)/);
}
const orfa = segurarLinkVenda(`Então vamos nele. Aqui está o link: ${CURSO}\nDepois de pagar, me manda o print do comprovante. O acesso é liberado assim que o pagamento for compensado.`, [I('Prefere aprender ou já arrematar?'), P('Sim')], CAT);
assert.doesNotMatch(orfa, /comprovante|vamos nele|pagamento|https?:/); assert.match(orfa, /Faz sentido para você\?$/);
// 30/12 (dono): com palestra marcada, a recomendação do curso avisa da oferta especial; a pergunta fica por último.
{
  const { avisarOfertaDaPalestra } = await import('../../api/_wa-venda.js');
  const g = { data: '2027-01-05T23:00:00.000Z' }, ja = Date.parse('2026-12-30T21:00:00Z'), h = [I('Oi'), P('quero aprender')];
  const r = avisarOfertaDaPalestra(aberto, h, g, ja);
  assert.match(r, /terça, 05\/01, às 20h\. Nela será feita uma oferta especial/); assert.match(r, /Quer que eu te mande o convite\?$/); assert.ok(!/https?:/.test(r), 'antes da palestra, a recomendação não leva o link do preço normal');
  const pediu = avisarOfertaDaPalestra(aberto, [I('Oi'), P('quanto custa o curso?')], g, ja); assert.ok(pediu.includes(CURSO) && /oferta especial/.test(pediu), 'perguntou o preço: link e aviso');
  assert.equal(avisarOfertaDaPalestra(aberto, h, g, Date.parse('2027-01-06T00:00:00Z')), aberto, 'palestra que passou');
  assert.equal(avisarOfertaDaPalestra(aberto, h, null, ja), aberto, 'sem palestra');
  assert.equal(avisarOfertaDaPalestra(aberto, [I('Temos uma palestra terça'), P('não posso')], g, ja), aberto, 'já ouviu falar');
  const pagar = avisarOfertaDaPalestra(comLink, [ofC, P('Sim')], g, ja); assert.ok(pagar.includes(CURSO) && /oferta especial/.test(pagar), 'quem vai pagar o preço normal fica sabendo da palestra');
  const { dissePresente } = await import('../../api/_wa-venda.js');
  assert.ok(dissePresente(['Participei e gostei muito'])); assert.ok(!dissePresente(['Não participei', 'quero participar da palestra', 'Assisti em dezembro']));
}
console.log('✓ link de venda só depois do sim');

// 29/12 (dono): quem tem menos de R$ 100 mil também é convidado para a aula gratuita, antes da oferta.
{
  const { textoVendaComPergunta } = await import('../../api/_wa-venda.js');
  const t = textoVendaComPergunta();
  assert.ok(/PALESTRA ANTES DA OFERTA/.test(t) && !/não troque a oferta pela palestra/.test(t), 'o convite vem antes da oferta');
  assert.ok(/Não vale para quem veio pela campanha da Assessoria nem para quem já pediu preço/.test(t), 'exceções do convite');
}
