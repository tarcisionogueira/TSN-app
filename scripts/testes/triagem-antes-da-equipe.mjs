// Triar antes de passar para a equipe (13/12, dono — casos Felipe e Júnior: "precisa triar, saber o perfil de quem
// está entrando, para direcionar"). Júnior pediu ligação com o dossiê vazio e foi escalado na primeira frase.
import assert from 'node:assert/strict';
import { textoTriagemEquipe } from '../../api/whatsapp-responder.js';

// Lead sem perfil e dossiê vazio: segura a escalada e manda perguntar a primeira lacuna.
const vazio = textoTriagemEquipe({ perfil: null, dossie: {} });
assert.match(vazio, /ANTES DE PASSAR PARA A EQUIPE/);
assert.match(vazio, /NÃO use \[\[ESCALAR\]\] ainda/);
assert.match(vazio, /o objetivo/, 'lista a lacuna mais valiosa primeiro');
// 14/12 (dono): sem lançamento, PERGUNTA se quer falar com a equipe e só escala com o sim; no lançamento, quem estuda vai ao grupo.
assert.match(vazio, /PERGUNTE \(uma vez\)/, 'sem lançamento, pergunta antes de escalar');
assert.match(textoTriagemEquipe({ dossie: {}, lancamentoVigente: true }), /não ofereça atendente a essa pessoa/, 'no lançamento, quem estuda vai ao grupo');

// Explorador (conta grátis) é lead: mesma regra.
assert.match(textoTriagemEquipe({ perfil: { role: 'explorador' }, dossie: {} }), /ANTES DE PASSAR/);

// Dossiê mínimo completo: pode escalar na hora.
const completo = { perfil_investidor: ['revenda'], perfil_ia: { caminho: 'aprender' }, cidades_interesse: [{ cidade: 'Maceió', uf: 'AL' }], faixa_capital: '150_400k' };
const ok = textoTriagemEquipe({ perfil: null, dossie: completo });
assert.match(ok, /PASSAR PARA A EQUIPE: o perfil mínimo já está levantado/);
assert.doesNotMatch(ok, /NÃO use \[\[ESCALAR\]\]/);

// Caso Felipe: tudo menos caminho e capital → ainda tria, e cita as duas lacunas.
const felipe = textoTriagemEquipe({ perfil: null, dossie: { perfil_investidor: ['revenda'], cidades_interesse: [{ cidade: 'Maceió', uf: 'AL' }] } });
assert.match(felipe, /aprender primeiro ou já arrematar/);
assert.match(felipe, /quanto tem para investir/);
assert.doesNotMatch(felipe, /o objetivo/);

// Cliente pagante: sem bloco (segue a regra de sempre).
assert.equal(textoTriagemEquipe({ perfil: { role: 'top2' }, dossie: {} }), '');
console.log('✓ triagem antes da equipe: lead tria, perfil completo escala, pagante segue a regra de sempre');
