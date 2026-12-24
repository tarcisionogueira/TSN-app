/**
 * npm run testar:mensagem-grupo — as mensagens do grupo de WhatsApp da aula ao vivo (07/09,
 * api/_mensagens-grupo.js) nunca inventam número, fato jurídico ou prazo — só reorganizam o
 * que já foi dado como verdadeiro (pelo admin, ou pelo próprio `eventos_live.depoimentos`).
 *
 * Por que este teste existe: é a mesma classe de risco que `montarMensagem`
 * (admin-whatsapp-fila.js) já testa para o convite individual, agora pro grupo — e aqui o
 * pior caso possível (educação jurídica errada, postada pra 180 pessoas de uma vez) é mais
 * caro que o da mensagem individual.
 */
import {
  montarConvite, montarCase, montarEducacao, montarEnquete, montarUrgencia, montarFollowup,
  montarOportunidade, montarCurso, montarAssessoria, montarAssinatura, montarMensagemGrupo,
} from '../../api/_mensagens-grupo.js';
import { honorarioExito, FAIXAS_VIGENTES } from '../../src/utils/honorarioFaixas.js';

let ok = 0, falhas = 0;
const checa = (nome, cond, extra) => {
  if (cond) { ok++; console.log(`  ✓ ${nome}`); }
  else { falhas++; console.error(`  ✗ ${nome}${extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`); }
};

console.log('\nCASE DE SUCESSO — usa SÓ o depoimento dado, nunca recalcula ou completa número');
{
  const dep = { tag: 'Em fase de venda', nome: 'Rafael S.', local: null, texto: 'Foi disputado até o fim.', resultado: 'Lance vencedor de R$ 112.949,63, após disputa direta (4 lances registrados).' };
  const r = montarCase({ depoimento: dep, link: 'https://x/aula/y' });
  checa('resultado real aparece literal, sem edição', r?.includes(dep.resultado), r);
  checa('local ausente (null) não vira "(null)" no texto', !r?.includes('null'), r);
  checa('nome do depoimento aparece', r?.includes('Rafael S.'), r);
}
checa('sem "resultado" no depoimento → null (não inventa case)',
  montarCase({ depoimento: { nome: 'Alguém' }, link: 'https://x' }) === null);
checa('sem depoimento nenhum → null',
  montarCase({ depoimento: null, link: 'https://x' }) === null);
{
  // 11/09, pedido do dono: link opcional pra uma oportunidade real do acervo em vez do
  // convite da aula ("uma operação similar que foi citada") — só muda a FRASE de chamada,
  // nunca o fato (depoimento continua vindo literal, como no caso `aula` acima).
  const dep = { nome: 'Rafael S.', resultado: 'Lance vencedor de R$ 112.949,63.' };
  const r = montarCase({ depoimento: dep, link: 'https://x/i/abc', linkTipo: 'oportunidade' });
  checa('linkTipo oportunidade troca a chamada (não fala de "aprender")', r?.includes('oportunidade parecida') && !r.includes('aprender a fazer o mesmo'), r);
  checa('linkTipo oportunidade ainda cita o link real', r?.includes('https://x/i/abc'), r);
  const semLinkTipo = montarCase({ depoimento: dep, link: 'https://x/aula/y' });
  checa('sem linkTipo (default) continua com a chamada da aula, como antes', semLinkTipo?.includes('Quer aprender a fazer o mesmo?'), semLinkTipo);
}

console.log('\nEDUCAÇÃO (mito ou verdade) — zero fato além do que o admin escreveu');
{
  const mito = 'Imóvel de leilão fica marcado pra sempre no documento';
  const verdade = 'Depois de 30 dias da arrematação, o registro sai normal.';
  const r = montarEducacao({ mito, verdade });
  checa('mito e verdade aparecem literais', r?.includes(mito) && r?.includes(verdade), r);
}
checa('sem "verdade" → null (não completa sozinho)',
  montarEducacao({ mito: 'algo', verdade: '' }) === null);
checa('sem "mito" → null',
  montarEducacao({ mito: '', verdade: 'algo' }) === null);

console.log('\nURGÊNCIA PRÉ-LIVE — vagas só aparecem quando o evento tem teto de VERDADE cadastrado');
{
  const base = { titulo: 'Aula de Leilão', quando: 'hoje, às 19h', link: 'https://x/aula/y' };
  const semVaga = montarUrgencia({ ...base, estagio: 't-2h' });
  checa('sem vagasMax → sem a palavra "Vagas" no texto (não inventa teto)', !semVaga?.includes('Vagas'), semVaga);
  const comVaga = montarUrgencia({ ...base, estagio: 't-2h', vagasMax: 40 });
  checa('com vagasMax=40 real → mostra o número real', comVaga?.includes('40'), comVaga);
  checa('estágio desconhecido → null (não inventa um estágio genérico)',
    montarUrgencia({ ...base, estagio: 't-3dias' }) === null);
  checa('sem link → null', montarUrgencia({ ...base, estagio: 't-2h', link: '' }) === null);
  // 08/09: quem lê já confirmou vaga (só entra no grupo confirmando) — pedir de novo é ruído.
  checa('nunca pede "garanta sua vaga" pra quem já tá dentro', !comVaga?.toLowerCase().includes('garanta sua vaga'), comVaga);
  checa('CTA vira indicação, não registro', comVaga?.includes('chama quem ainda não confirmou'), comVaga);
}

console.log('\nCONVITE — omite a linha de destaque quando nenhum é passado, nunca "undefined"');
{
  const base = { titulo: 'Aula X', quando: 'na quarta, às 19h', link: 'https://x/aula/y' };
  const semDestaque = montarConvite(base);
  checa('sem destaque → sem "undefined" em lugar nenhum', !semDestaque?.includes('undefined'), semDestaque);
  const comDestaque = montarConvite({ ...base, destaque: 'Mais de R$ 70 milhões em operações conduzidas.' });
  checa('com destaque → aparece literal', comDestaque?.includes('R$ 70 milhões'), comDestaque);
  // 08/09, achado do dono: mensagem de grupo não pode convidar quem já está dentro do grupo.
  checa('nunca pede "garanta sua vaga" pra quem já tá dentro', !semDestaque?.toLowerCase().includes('garanta sua vaga'), semDestaque);
  checa('CTA vira indicação, não registro', semDestaque?.includes('chama quem você conhece'), semDestaque);
}

console.log('\nOPORTUNIDADE — imóvel real do acervo, nunca calcula ou completa número sozinho');
{
  // valores assimétricos DE PROPÓSITO (lance ≠ diferença) — se o teste usasse 50% exato, lance
  // e (avaliação−lance) dariam o MESMO número por coincidência e não provariam nada sozinhos.
  const imovel = {
    titulo: 'Apartamento em leilão', tipo: 'apartamento', modalidade: 'extrajudicial',
    cidade: 'Goiânia', estado: 'GO', bairro: null,
    valor_minimo: 300000, valor_avaliacao: 497766.10, desconto_percentual: 40,
    data_leilao: '2026-09-14T15:00:00-03:00',
  };
  const r = montarOportunidade({ imovel, link: 'https://x/i/abc123' });
  checa('tipo + cidade/UF reais aparecem no cabeçalho (tipo capitalizado)', r?.includes('Apartamento em Goiânia/GO'), r);
  checa('modalidade real vira rubrica (LEILÃO EXTRAJUDICIAL)', r?.includes('LEILÃO EXTRAJUDICIAL'), r);
  checa('avaliação real aparece formatada', r?.includes('497.766'), r);
  checa('lance real aparece formatado (não recalculado)', r?.includes('300.000'), r);
  checa('desconto real aparece (vem pronto do acervo, não recalculado)', r?.includes('40%'), r);
  checa('diferença em R$ é avaliação − lance (197.766), não repete o lance',
    r?.includes(`R$ ${Math.round(497766.10 - 300000).toLocaleString('pt-BR')}`) && !r.includes('R$ 300.000 de diferença'), r);
  checa('data da praça formatada dd/mm/aaaa', r?.includes('14/09/2026'), r);
  checa('link do imóvel aparece', r?.includes('https://x/i/abc123'), r);
  // 08/09 (3ª rodada): deixa sobre o Investidor Pro no FINAL, nunca como header gritando.
  checa('deixa do Investidor Pro aparece, mas depois do link (no final)',
    r?.includes('Investidor Pro') && r.indexOf('Investidor Pro') > r.indexOf('https://x/i/abc123'), r);
  checa('nunca vira header chamativo tipo "ASSINE AGORA" ou "DESTRAVE"',
    !/assine agora|destrave/i.test(r || ''), r);
}
checa('modalidade desconhecida/ausente → cabeçalho genérico, não inventa rubrica',
  (() => {
    const r = montarOportunidade({ imovel: { titulo: 'Casa', cidade: 'X' }, link: 'https://x' });
    return r?.includes('OPORTUNIDADE REAL NO ACERVO') && !r.includes('LEILÃO');
  })());
checa('sem tipo → cabeçalho cai pra "Imóvel", nunca fica em branco',
  montarOportunidade({ imovel: { titulo: 'Casa', cidade: 'X' }, link: 'https://x' })?.includes('Imóvel em X'));
checa('sem título → null (não inventa nome de imóvel)',
  montarOportunidade({ imovel: { cidade: 'X' }, link: 'https://x' }) === null);
checa('sem link → null', montarOportunidade({ imovel: { titulo: 'Casa' }, link: '' }) === null);
checa('sem imóvel nenhum → null', montarOportunidade({ imovel: null, link: 'https://x' }) === null);

console.log('\nCURSO PAGO — vem de cursos_admin (cadastro real), nunca do array estático');
{
  // fixture no formato de uma linha REAL de cursos_admin (não o array estático CURSOS)
  const curso = {
    titulo: 'Radiografia do Edital', subtitulo: 'Leia edital e matrícula como um advogado',
    descricao: 'Curso cadastrado pelo admin em cursos_admin.', emoji: '📋', nivel: 'Intermediário',
    preco: 147,
  };
  const r = montarCurso({ curso, link: 'https://x/p/curso/abc' });
  checa('título real do curso aparece', r?.includes('Radiografia do Edital'), r);
  checa('preço real formatado aparece (formatarPreco, mesma função da tela de Planos)', r?.includes('R$ 147,00'), r);
  checa('nível aparece', r?.includes('Intermediário'), r);
  checa('link aparece', r?.includes('https://x/p/curso/abc'), r);
}
checa('preço 0 (curso "pago" sem preço real cadastrado) → null, não anuncia',
  montarCurso({ curso: { titulo: 'X', preco: 0 }, link: 'https://x' }) === null);
checa('sem preço nenhum → null', montarCurso({ curso: { titulo: 'X' }, link: 'https://x' }) === null);
checa('sem título → null', montarCurso({ curso: { preco: 100 }, link: 'https://x' }) === null);
checa('sem link → null', montarCurso({ curso: { titulo: 'X', preco: 100 }, link: '' }) === null);

console.log('\nASSESSORIA — dado real de PLANOS.assessorado (mesma fonte da tela de Planos)');
{
  const r = montarAssessoria({ link: 'https://x/checkout?plano=assessorado' });
  checa('preço real (R$ 6.000,00) aparece', r?.includes('R$ 6.000,00'), r);
  checa('preço à vista real (R$ 4.800,00) aparece', r?.includes('R$ 4.800,00'), r);
  // Honorário por FAIXA (dono, 21/12): cada exemplo impresso é conferido contra a mesma conta que cobra.
  const num = (t) => Number(t.replace(/\./g, ''));
  const reais = (n, mi) => num(n) * (mi === 'milhões' ? 1e6 : mi === 'mil' ? 1e3 : 1);
  const exemplos = [...String(r).matchAll(/de R\$ ([\d.]+)( mil(?:hões)?)? → R\$ ([\d.]+)/g)];
  checa('traz os 3 exemplos de honorário', exemplos.length === 3, r);
  for (const [trecho, n, mi, h] of exemplos) {
    const real = honorarioExito(reais(n, mi?.trim()), { faixas: FAIXAS_VIGENTES, honorario_minimo: 7000 }).honorario;
    checa(`exemplo confere com a conta real (${trecho})`, num(h) === real, real);
  }
  const ultima = FAIXAS_VIGENTES.at(-1).pct, penultima = FAIXAS_VIGENTES.at(-2).ate / 1e6;
  checa('percentuais e limites são os da tabela vigente',
    r?.includes(`${FAIXAS_VIGENTES[0].pct}% até R$ ${FAIXAS_VIGENTES[0].ate / 1e6} milhões, caindo até ${ultima}% acima de R$ ${penultima} milhões`), r);
  checa('link aparece', r?.includes('https://x/checkout?plano=assessorado'), r);
  checa('nunca vira header chamativo tipo "CONTRATE AGORA"', !/contrate agora|assine agora/i.test(r || ''), r);
}
checa('sem link → null', montarAssessoria({ link: '' }) === null);

console.log('\nASSINATURA (Investidor Pro) — dado real de PLANOS.top2');
{
  const r = montarAssinatura({ link: 'https://x/checkout?plano=top2' });
  checa('nome real do plano aparece', r?.includes('INVESTIDOR PRO'), r);
  // 28/10: planos_config.top2 = R$ 89,90/mês e R$ 899/ano (R$ 74,92/mês) desde 01/10; o teste ainda esperava os de antes.
  checa('preço mensal real (R$ 89,90) aparece', r?.includes('R$ 89,90'), r);
  checa('preço anual real (R$ 74,92/mês) aparece', r?.includes('R$ 74,92'), r);
  checa('link aparece', r?.includes('https://x/checkout?plano=top2'), r);
  checa('nunca vira header chamativo tipo "DESTRAVE"/"ASSINE AGORA"', !/destrave|assine agora/i.test(r || ''), r);
}
checa('sem link → null', montarAssinatura({ link: '' }) === null);

console.log('\nENQUETE — precisa de pergunta + pelo menos 2 opções pra ser enquete de verdade');
checa('1 opção só → null', montarEnquete({ pergunta: 'Qual?', opcoes: ['Só uma'] }) === null);
checa('sem pergunta → null', montarEnquete({ pergunta: '', opcoes: ['A', 'B'] }) === null);
{
  const r = montarEnquete({ pergunta: 'Qual imóvel te interessa?', opcoes: ['Apartamento', 'Casa', 'Terreno'] });
  checa('3 opções → numeradas 1️⃣2️⃣3️⃣, nenhuma perdida', ['1️⃣', '2️⃣', '3️⃣'].every((n) => r?.includes(n)) && r?.includes('Apartamento') && r?.includes('Terreno'), r);
}

console.log('\nFOLLOW-UP — sem prazo de replay inventado, só título e link reais');
checa('sem título → null', montarFollowup({ titulo: '', link: 'https://x' }) === null);
checa('com título e link → não promete prazo nenhum (sem a palavra "até")',
  (() => { const r = montarFollowup({ titulo: 'Aula X', link: 'https://x' }); return r && !r.includes(' até '); })());

console.log('\nDISPATCHER — tipo desconhecido não quebra, devolve null');
checa('tipo inexistente → null', montarMensagemGrupo('tipo-que-nao-existe', {}) === null);
checa('dispatcher chega no formatador certo (convite)',
  montarMensagemGrupo('convite', { titulo: 'X', quando: 'hoje, às 19h', link: 'https://x' })?.includes('X'));
checa('dispatcher chega no formatador certo (oportunidade)',
  montarMensagemGrupo('oportunidade', { imovel: { titulo: 'Casa' }, link: 'https://x' })?.includes('https://x'));
checa('dispatcher chega no formatador certo (curso)',
  montarMensagemGrupo('curso', { curso: { titulo: 'X', preco: 100 }, link: 'https://x' })?.includes('https://x'));
checa('dispatcher chega no formatador certo (assessoria)',
  montarMensagemGrupo('assessoria', { link: 'https://x' })?.includes('https://x'));
checa('dispatcher chega no formatador certo (assinatura)',
  montarMensagemGrupo('assinatura', { link: 'https://x' })?.includes('https://x'));

console.log('\nPREÇO × DESCONTO — o percentual sempre se refere ao valor impresso ao lado dele');
{
  // O caso real que abriu o achado (09/09): 3.461 lotes ativos com desconto contra a 2ª praça
  // e a 1ª acima da avaliação. Antes a mensagem saía com as três linhas se contradizendo.
  const im = { titulo: 'Apartamento', cidade: 'Serra', estado: 'ES', valor_minimo: 330000, valor_minimo_2: 184800, valor_avaliacao: 308000, desconto_percentual: 40, data_leilao: '2026-10-08', data_leilao_2: '2026-10-29' };
  const r = montarOportunidade({ imovel: im, link: 'https://x' });
  checa('mostra o valor da 2ª praça, que é o que o desconto mede', r?.includes('184.800'), r);
  checa('não anuncia a 1ª praça como se fosse o preço com desconto', !r?.includes('330.000'), r);
  checa('rotula a praça em vez de chamar de "Lance inicial"', r?.includes('2ª praça'), r);
  checa('desconto sai coerente com os dois valores impressos', r?.includes('40% abaixo da avaliação'), r);
  checa('a data é a da praça cujo valor está na mensagem', r?.includes('29/10') && !r?.includes('08/10'), r);
}
{
  const im = { titulo: 'Casa', valor_minimo: 200000, valor_avaliacao: 200000, desconto_percentual: 12 };
  const r = montarOportunidade({ imovel: im, link: 'https://x' });
  checa('avaliação igual ao lance é eco, não avaliação → não sai', !r?.includes('Avaliação'), r);
  checa('e sem avaliação utilizável o gancho de desconto também não sai', !r?.includes('abaixo da avaliação'), r);
}
{
  const im = { titulo: 'Terreno', valor_minimo: 90000, valor_avaliacao: 150000, desconto_percentual: 40 };
  const r = montarOportunidade({ imovel: im, link: 'https://x' });
  checa('lote sem 2ª praça segue como "Lance inicial", sem rótulo inventado',
    r?.includes('Lance inicial') && !r?.includes('2ª praça'), r);
  checa('desconto recalculado dos números reais (40%)', r?.includes('40% abaixo da avaliação'), r);
}

console.log(`\n${falhas === 0 ? '✓' : '✗'} ${ok}/${ok + falhas} asserções`);
if (ok + falhas < 65) {
  console.error('TESTE INVÁLIDO: rodou menos asserções do que este arquivo declara.');
  process.exit(2);
}
process.exit(falhas === 0 ? 0 : 1);
