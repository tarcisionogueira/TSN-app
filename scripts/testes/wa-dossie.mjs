// Testes puros do dossiê do investidor pela conversa do WhatsApp (api/_wa-dossie.js).
import assert from 'node:assert/strict';
import { lerDossie, mesclarNoPerfil, resumoParaIa, valorEmReais, cidadesDoTexto, conferirCapital, perfilComReserva, perfilSemRecusado, produtosRecusados, reservaConhecida } from '../../api/_wa-dossie.js';

// 28/12: interesse não pode continuar no produto que a pessoa recusou pelo nome.
{
  const c = (conteudo) => ({ autor_tipo: 'cliente', conteudo }); const ia = (conteudo) => ({ autor_tipo: 'ia', conteudo });
  const p = 'busca=imovel; interesse=curso; temperatura=morno';
  const sem = 'busca=imovel; interesse=indefinido; temperatura=morno';
  assert.equal(perfilSemRecusado(p, [ia('Quer o curso?'), c('Não quero fazer curso')]), sem);
  assert.equal(perfilSemRecusado(p, [c('Não quero, obrigada.Quero comprar uma casa, não fazer curso')]), sem);
  assert.equal(perfilSemRecusado(p, [c('nao quero curso'), c('pensei melhor, quero o curso')]), p, 'voltou a querer');
  assert.equal(perfilSemRecusado(p, [ia('Você não quer o curso?'), c('quero sim')]), p, 'fala nossa não é recusa');
  assert.equal(perfilSemRecusado(p, [c('Quero o curso, não tenho interesse em carro')]), p);
  assert.equal(perfilSemRecusado(p, [c('Não tenho dinheiro para o curso agora')]), p, 'falta de dinheiro não é recusa do produto');
  assert.deepEqual([...produtosRecusados([c('não quero curso, quero a assessoria')])], ['curso']);
  assert.equal(perfilSemRecusado('interesse=assessoria', [c('não quero curso')]), 'interesse=assessoria');
  assert.equal(perfilSemRecusado(null, [c('não quero curso')]), null);
}

assert.equal(valorEmReais('R$ 300 mil'), 300000);
assert.equal(valorEmReais('1,5 mi'), 1500000);
assert.equal(valorEmReais('2.500,00'), 2500);
assert.equal(valorEmReais('300.000'), 300000);
assert.equal(valorEmReais('3000'), 3000);
assert.equal(valorEmReais('muito'), null);
assert.deepEqual(cidadesDoTexto('Feira de Santana/BA, Salvador-BA, Lugar/XX'), [
  { cidade: 'Feira de Santana', uf: 'BA', raio_km: 50 }, { cidade: 'Salvador', uf: 'BA', raio_km: 50 }]);

const d = lerDossie('Ótimo!\n[[DOSSIE: objetivo=locacao; tipos=apartamento,casa,mansao; cidades=Feira de Santana/BA; capital_valor=R$ 300 mil; parcela_mensal=3 mil; compra_para=si; capital=?; experiencia=nunca; tipo_cidade=interior]]');
assert.deepEqual(d, { objetivo: 'locacao', tipos: ['apartamento', 'casa'], cidades: [{ cidade: 'Feira de Santana', uf: 'BA', raio_km: 50 }],
  capital_valor: 300000, parcela_mensal: 3000, compra_para: 'si', tipo_cidade: 'interior' }, 'valor fora do vocabulário (mansao, nunca, ?) é descartado');
assert.equal(lerDossie('sem marcador'), null);
assert.equal(lerDossie('[[DOSSIE: objetivo=?; capital=muito]]'), null);

// Triagem prevalece: objetivo já marcado não é sobrescrito, vira divergência.
const atual = { perfil_investidor: 'revenda', tipos_imovel: ['terreno'], cidades_interesse: [{ cidade: 'Feira de Santana', uf: 'BA', raio_km: 50 }], perfil_ia: null };
const { patch, mudou } = mesclarNoPerfil(atual, d, 'T');
assert.ok(mudou);
assert.equal(patch.perfil_investidor, undefined);
assert.deepEqual(patch.tipos_imovel, ['terreno', 'apartamento', 'casa']);
assert.equal(patch.cidades_interesse, undefined, 'cidade repetida não regrava');
assert.equal(patch.capital_disponivel, 300000);
assert.equal(patch.capacidade_mensal, 3000);
assert.deepEqual(patch.perfil_ia, { compra_para: 'si', tipo_cidade: 'interior', divergencias: { perfil_investidor: 'locacao' }, fonte: 'whatsapp', atualizado_em: 'T' });

// 23/12: a reserva é a que a pessoa disse, não o teto da faixa nem o "até 150 mil" que a própria IA escreveu.
{
  const I = (conteudo) => ({ autor_tipo: 'ia', conteudo }); const C = (conteudo) => ({ autor_tipo: 'cliente', conteudo });
  const Q = I('Quanto você tem separado de reserva para investir nessa casa?');
  const sessenta = { capital: '50_150k', capital_valor: 60000 };
  assert.deepEqual(conferirCapital({ capital: '50_150k' }, [Q, C('60 mil')]), sessenta, 'a faixa sozinha vira o valor dito');
  assert.deepEqual(conferirCapital(null, [Q, C('60 mil')]), sessenta, 'entra mesmo se a IA esquecer');
  assert.deepEqual(conferirCapital({ capital_valor: 150000, objetivo: 'uso_proprio' }, [Q, C('60 mil'), I('Temos 50 casas até 150 mil.'), C('Quero')]), { objetivo: 'uso_proprio' }, 'número da IA não vira reserva');
  assert.equal(conferirCapital({ capital_valor: 300000 }, [Q, C('100 a 300....')]).capital_valor, 300000, 'número sem "mil" vale');
  assert.equal(conferirCapital(null, [Q, C('100 a 300....')]), null, 'dois valores: o código não escolhe');
  assert.equal(conferirCapital(null, [Q, C('Dar uns 100.000 ou mais')]).capital_valor, 100000);
  assert.equal(conferirCapital({ capital_valor: 1000000 }, [C('É só para investimento. Tem 1 milhão.')]).capital, '400k_1mi');
  assert.equal(conferirCapital({ capital_valor: 200000 }, [Q, C('uns duzentos mil')]).capital_valor, 200000, 'por extenso fica com a IA');
  assert.equal(conferirCapital(null, [Q, C('minha renda é 4 mil')]), null, 'renda não é reserva');
  assert.equal(conferirCapital(null, [I('Qual cidade?'), C('Rua 1500')]), null);
  assert.equal(conferirCapital(null, []), null);

  // 28/12: "Sim" à pergunta dos R$ 100 mil é reserva comprovada (três pessoas ficaram com "capital = ?").
  const Q100 = I('Boa, então você quer comprar logo. Você já tem R$ 100 mil ou mais disponíveis hoje para essa compra?');
  const Q100B = I('Antes de seguir: você tem uns R$ 100 mil ou mais guardados para essa operação?');
  const cem = { capital: '50_150k', capital_valor: 100000 };
  for (const f of ['Sim', 'Sim tenho', 'Tenho sim', 'Sim. Mais quero imóvel de leilão. Pouca entrada e financiamento']) assert.deepEqual(conferirCapital(null, [Q100, C(f)]), cem, f);
  assert.deepEqual(conferirCapital({ capital_valor: 100000 }, [Q100B, C('Tenho sim')]), cem, 'o valor certo da IA não é descartado');
  assert.deepEqual(conferirCapital({ capital: 'acima_1mi' }, [Q100, C('Sim')]), cem, 'o palpite "acima de 1 milhão" cai');
  assert.deepEqual(conferirCapital(null, [I('Você já tem R$ 100 mil ou mais disponíveis? Imóvel que ainda vai vender não entra nessa conta.'), C('Sim')]), cem);
  for (const f of ['Não', 'Ok', 'Sim, mas vou vender a casa', 'Sim, quase', 'Tenho uma parte', 'Tenho um imóvel que vou vender e tenho fundo de garantia', 'Tenho carta de crédito', 'Tenho 50., mas vou fazer empréstimo', 'Juntando'])
    assert.equal(conferirCapital(null, [Q100, C(f)]), null, f);
  assert.equal(conferirCapital(null, [I('Com R$ 100 mil ou mais dá para marcar a reunião. Quer falar com um especialista?'), C('Sim')]), null, 'o sim é da outra pergunta');
  assert.equal(conferirCapital(null, [I('Sua reserva hoje fica mais perto de R$ 50 mil ou de R$ 100 mil e pouco?'), C('Sim')]), null);
  assert.equal(conferirCapital({ capital: 'acima_1mi' }, [Q100, C('Sim')], 270000), null, 'não diminui o que a ficha já tem');
  assert.equal(conferirCapital({ capital: '150_400k' }, [I('Qual cidade?'), C('Chapecó')]), null, 'faixa alta sem número dela não entra');
  assert.equal(conferirCapital({ capital: 'ate_50k' }, [Q100, C('Não')]).capital, 'ate_50k', 'faixa baixa fica: ela não abre a agenda');
  assert.equal(reservaConhecida({ faixa_capital: 'acima_1mi' }), 0); assert.equal(reservaConhecida({ faixa_capital: 'acima_1mi' }, true), 100000); assert.equal(reservaConhecida({ capital_disponivel: 60000 }, true), 60000);
  const P = 'busca=imovel; regiao=Curitiba/PR; capital=?; prazo=?; temperatura=morno';
  assert.equal(perfilComReserva(P, 100000), P.replace('capital=?', 'capital=R$ 100.000 ou mais')); assert.equal(perfilComReserva(P, null, 270000), P.replace('capital=?', 'capital=R$ 270.000'));
  assert.equal(perfilComReserva(P.replace('=?', '=400k'), null, 100000), P.replace('=?', '=400k'), 'o que a IA leu agora não é trocado pelo valor antigo');
  assert.equal(perfilComReserva(P), P); assert.equal(perfilComReserva(null, 100000), null);
}

// Nada novo → nada a gravar (não reescreve a cada mensagem).
const depois = { ...atual, ...patch };
assert.equal(mesclarNoPerfil(depois, d, 'T2').mudou, false);

const r = resumoParaIa(depois);
assert.ok(r.sabe.some((s) => s.startsWith('objetivo=revenda')));
assert.ok(r.sabe.includes('compra para=si'));
assert.ok(!r.falta.includes('objetivo') && !r.falta.includes('capital (faixa)'), 'com capital em R$ a faixa não é lacuna');
assert.ok(r.falta[0].startsWith('se já tentou arrematar')); // 16/12: a trajetória separa os avatares
assert.equal(r.falta[1], 'quer aprender primeiro ou já arrematar'); // 10/12: o caminho decide curso × assessoria
assert.equal(r.falta[2], 'pagamento');
{
  const t = lerDossie('[[DOSSIE: trajetoria=tentou_sem_arrematar]]');
  const { patch: pt } = mesclarNoPerfil({}, t, 'T3');
  assert.equal(pt.perfil_ia?.trajetoria, 'tentou_sem_arrematar');
  assert.ok(resumoParaIa(pt).sabe.some((x) => x.includes('nunca arrematou')));
  assert.equal(lerDossie('[[DOSSIE: trajetoria=talvez]]')?.trajetoria, undefined, 'fora do vocabulário não grava');
}
console.log('ok — dossiê: leitura, vocabulário fechado, triagem prevalece, listas somam, lacunas');

// 15/12 (dono): bairros de interesse — somam, exigem cidade conhecida e nunca viram filtro.
{
  const b = lerDossie("[[DOSSIE: bairros=Calhau@São Luís/MA,Olho d'Água]]");
  assert.deepEqual(b, { bairros: [{ bairro: 'Calhau', cidade: 'São Luís', uf: 'MA' }, { bairro: "Olho d'Água" }] });
  const uma = { cidades_interesse: [{ cidade: 'São Luís', uf: 'MA', raio_km: 50 }] };
  const m1 = mesclarNoPerfil(uma, b, 'T').patch;
  assert.deepEqual(m1.perfil_ia.bairros, [{ bairro: 'Calhau', cidade: 'São Luís', uf: 'MA' }, { bairro: "Olho d'Água", cidade: 'São Luís', uf: 'MA' }], 'uma cidade só: completa');
  assert.equal(mesclarNoPerfil({ ...uma, ...m1 }, lerDossie('[[DOSSIE: bairros=calhau@Sao Luis/MA]]'), 'T2').mudou, false, 'repetido (sem acento) não regrava');
  const duas = { cidades_interesse: [{ cidade: 'São Luís', uf: 'MA' }, { cidade: 'Salvador', uf: 'BA' }] };
  assert.equal(mesclarNoPerfil(duas, { bairros: [{ bairro: 'Centro' }] }, 'T').mudou, false, 'duas cidades e bairro solto: não adivinha');
  assert.equal(mesclarNoPerfil(uma, lerDossie('[[DOSSIE: bairros=tanto_faz]]'), 'T').patch.perfil_ia.bairros_tanto_faz, 'sim');
  assert.ok(resumoParaIa({ ...uma, ...m1 }).sabe.some((x) => x.includes('Calhau (São Luís/MA)')));
  console.log('ok — dossiê: bairros de interesse');
}
