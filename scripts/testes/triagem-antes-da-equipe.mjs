// 15/12 (dono): "evitar direcionar ao atendente e focar nas soluções da plataforma… assim evita essa expectativa".
// Substitui a triagem de 13–14/12: a IA não oferece atendente; escala só com insistência ou no que só a equipe faz.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { textoTriagemEquipe, AVISO_RETOMADA } from '../../api/whatsapp-responder.js';

const completo = { perfil_investidor: ['revenda'], perfil_ia: { caminho: 'aprender' }, cidades_interesse: [{ cidade: 'Maceió', uf: 'AL' }], faixa_capital: '150_400k' };
for (const a of [{ dossie: {} }, { dossie: completo }, { perfil: { role: 'explorador' }, dossie: {} }, { dossie: {}, lancamentoVigente: true }]) {
  const t = textoTriagemEquipe(a);
  assert.match(t, /NÃO ofereça atendente/);
  assert.match(t, /Busca de imóveis/);
  assert.match(t, /INSISTIR/, 'quem insiste ainda chega à equipe');
  assert.match(t, /não prometa ligação/);
  assert.doesNotMatch(t, /PERGUNTE se quer falar|vai falar com ela|assim que puder/);
}
assert.match(textoTriagemEquipe({ dossie: {}, lancamentoVigente: true }), /GRUPO/);
assert.doesNotMatch(textoTriagemEquipe({ dossie: {} }), /GRUPO/);

// Dossiê: cita só as lacunas (caso Felipe) e some quando completo.
const felipe = textoTriagemEquipe({ dossie: { perfil_investidor: ['revenda'], cidades_interesse: [{ cidade: 'Maceió', uf: 'AL' }] } });
assert.match(felipe, /aprender primeiro ou já arrematar/);
assert.match(felipe, /quanto tem para investir/);
assert.doesNotMatch(felipe, /o objetivo/);
assert.doesNotMatch(textoTriagemEquipe({ dossie: completo }), /Ainda falta saber/);

// Cliente pagante: sem bloco (pediu pessoa, a equipe é avisada).
assert.equal(textoTriagemEquipe({ perfil: { role: 'top2' }, dossie: {} }), '');

// Nenhuma outra instrução do WhatsApp manda oferecer atendente; a retomada não promete gente.
assert.match(AVISO_RETOMADA, /^Desculpe a demora!/, 'prefixo usado para não repetir o aviso em 24 h');
assert.doesNotMatch(AVISO_RETOMADA, /equipe|pessoa/);
const fonte = readFileSync(new URL('../../api/chat-suporte.js', import.meta.url), 'utf8') + readFileSync(new URL('../../api/whatsapp-responder.js', import.meta.url), 'utf8');
assert.doesNotMatch(fonte, /PERGUNT(E|AR) se (ela )?quer (falar|conversar) com alguém da equipe|ANTES DE PASSAR PARA A EQUIPE/);
console.log('✓ equipe: a IA resolve pela plataforma, não oferece atendente e só escala com insistência ou problema de conta');
