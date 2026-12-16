// Testes puros do dossiê do investidor pela conversa do WhatsApp (api/_wa-dossie.js).
import assert from 'node:assert/strict';
import { lerDossie, mesclarNoPerfil, resumoParaIa, valorEmReais, cidadesDoTexto } from '../../api/_wa-dossie.js';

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
