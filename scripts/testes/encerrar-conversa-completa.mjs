// Conversa que cumpriu tudo (perfil, link, grupo) termina avisando e fecha o chamado (12/12, dono).
import assert from 'node:assert/strict';
import { conversaCompleta } from '../../api/whatsapp-responder.js';

const perfil = { perfil_investidor: ['revenda'], perfil_ia: { caminho: 'arrematar' }, cidades_interesse: ['Barueri'], faixa_capital: '150k' };
const grupo = { link: 'https://chat.whatsapp.com/x' };
const conv = { grupo_convidado_em: '2026-12-11T23:00:00Z', grupo_convidado_link: grupo.link };
const hist = [{ autor: 'pessoa', texto: 'quero' }, { autor: 'ia', texto: 'Entra aqui: https://bidprobrasil.com.br/buscar' }];

assert.equal(conversaCompleta({ conv, perfil, grupo, hist }), true, 'tudo cumprido');
assert.equal(conversaCompleta({ conv, perfil: { ...perfil, cidades_interesse: [] }, grupo, hist }), false, 'falta a cidade');
assert.equal(conversaCompleta({ conv: {}, perfil, grupo, hist }), false, 'ainda não convidada ao grupo');
assert.equal(conversaCompleta({ conv: {}, perfil, grupo: null, hist }), true, 'sem grupo vigente, basta o resto');
assert.equal(conversaCompleta({ conv, perfil, grupo, hist: hist.slice(0, 1) }), false, 'nenhum link enviado');
assert.equal(conversaCompleta({ conv, perfil, grupo, hist: [{ autor: 'pessoa', texto: 'olha https://x.com' }] }), false, 'link da pessoa não conta');
console.log('encerrar-conversa-completa: ok');
