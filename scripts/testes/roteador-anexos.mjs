// Teste do roteador de e-mail com anexo (api/_roteador-anexos.js). Casos SINTÉTICOS espelhando os medidos em 02/12
// (repo público: nada de endereço real de terceiro aqui). Rode: node scripts/testes/roteador-anexos.mjs
import assert from 'node:assert/strict';
import { rotearEmailComAnexo as r, anexoEhEnfeite, imovelDoAssunto } from '../../api/_roteador-anexos.js';

const ok = { spf: 'pass', dkim: 'pass', dmarc: 'pass' };
let n = 0; const t = (nome, fn) => { fn(); n++; console.log('✓', nome); };

t('resposta de leiloeiro já gravada no lote não é retrabalhada', () => {
  assert.equal(r({ de_email: 'contato@leiloeiro.example', autenticacao: ok }, { jaNoLote: true }).status, 'ja_roteado');
});
t('escritório responde no fio do Apoio jurídico com o mesmo imóvel → lote', () => {
  const d = r({ de_email: 'adv@escritorio.example', assunto: 'Re: Apoio jurídico — APTO EM PORTO ALEGRE', autenticacao: ok },
    { fio: { assunto: 'Apoio jurídico — APTO EM PORTO ALEGRE', imovel_id: 'L1', caso_id: null } });
  assert.deepEqual([d.status, d.destino], ['destinado', { tipo: 'lote', id: 'L1' }]);
});
t('fio com caso aberto vai para o caso, não para o lote', () => {
  const d = r({ de_email: 'x@escritorio.example', assunto: 'RES: Apoio jurídico — Apartamento Nº 106 Com Estacionamento', autenticacao: ok },
    { fio: { assunto: 'Apoio jurídico — Apartamento Nº 106 Com Estacionamento', imovel_id: 'L2', caso_id: 'C2' } });
  assert.deepEqual(d.destino, { tipo: 'caso', id: 'C2' });
});
t('mesmo fio com assunto trocado (financiamento) → triagem com candidato', () => {
  const d = r({ de_email: 'p@webmail.example', assunto: 'LINHA DE FINANCE DE R$ 15.800.000,00', autenticacao: ok },
    { fio: { assunto: 'Apoio jurídico — Santana de Parnaíba/SP - Fazenda', imovel_id: 'L3' } });
  assert.equal(d.status, 'triagem'); assert.deepEqual(d.candidato, { tipo: 'lote', id: 'L3' });
});
t('webmail sem fio nosso nunca casa por domínio', () => {
  const d = r({ de_email: 'alguem@gmail.com', assunto: 'extrato junho', autenticacao: ok }, {});
  assert.equal(d.status, 'triagem'); assert.match(d.motivo, /webmail/);
});
t('remetente interno encaminhando anexo → triagem, não chamado', () => {
  assert.equal(r({ de_email: 'dono@empresa.example', interno: true }, { fio: { assunto: 'Apoio jurídico — X Y Z W', imovel_id: 'L' } }).status, 'triagem');
});
t('selo DKIM+SPF reprovado derruba até o token', () => {
  assert.equal(r({ de_email: 'adv@escritorio.example', autenticacao: { spf: 'fail', dkim: 'fail' } }, { tokenCaso: { caso_id: 'C' } }).status, 'triagem');
});
t('token de caso nosso → caso', () => {
  assert.deepEqual(r({ de_email: 'd@despachante.example', autenticacao: ok }, { tokenCaso: { caso_id: 'C9' } }).destino, { tipo: 'caso', id: 'C9' });
});
t('lista de ruído → ruido (visível)', () => {
  assert.equal(r({ de_email: 'parceiro@leiloeiro.example' }, { ruido: true }).status, 'ruido');
});
t('imóvel do assunto ignora prefixo de resposta e acento', () => {
  assert.equal(imovelDoAssunto('Re: Apoio jurídico — APTO EM CAPÃO DA CANOA'), 'apto em capao da canoa');
});
t('logotipo pequeno não é documento; foto de matrícula é', () => {
  assert.equal(anexoEhEnfeite({ nome: 'af6fa558cf2c.png', content_type: 'image/png', tamanho_bytes: 16 * 1024 }), true);
  assert.equal(anexoEhEnfeite({ nome: 'image001.png', content_type: 'image/png', tamanho_bytes: 500 * 1024 }), true);
  assert.equal(anexoEhEnfeite({ nome: 'matricula.jpg', content_type: 'image/jpeg', tamanho_bytes: 900 * 1024 }), false);
  assert.equal(anexoEhEnfeite({ nome: 'edital.pdf', content_type: 'application/pdf', tamanho_bytes: 10 * 1024 }), false);
});
console.log(`\n${n} casos ok`);
