/**
 * Conferência do registro (17/12) — o caso real que originou: arremate judicial parcelado com só o AUTO, 4 comprovantes
 * de pagamento (1 JPEG), CNH de duas pessoas e nenhuma certidão. Roda: node scripts/testes/conferencia-registro.mjs
 */
import { conferirRegistro } from '../../src/utils/conferenciaRegistro.js';

let falhas = 0;
const ok = (c, m) => { if (c) console.log('ok', m); else { falhas++; console.error('FALHOU', m); } };

const docs = [
  { id: 'a1', tipo: 'auto_arrematacao', nome: 'Auto_de_arrematacao_processo.pdf' },
  { id: 'a2', tipo: 'comprovante_pagamento', nome: 'ComprovanteSantander.pdf' },
  { id: 'a3', tipo: 'comprovante_parcela', nome: 'WhatsApp_Image.jpeg' },
  { id: 'a4', tipo: 'comprovante_parcela', nome: 'comprovante_3-16.pdf' },
  { id: 'a5', tipo: 'matricula', nome: 'Matricula 18486.pdf' },
  { id: 'a6', tipo: 'outro', nome: 'AUTO_POSITIVO_-_processo.pdf' },
];
const pessoais = [
  { id: 'p1', tipo: 'pessoal_rg_cnh', nome: 'cnh_a.pdf' },
  { id: 'p2', tipo: 'pessoal_rg_cnh', nome: 'cnh_b.pdf' },
  { id: 'p3', tipo: 'pessoal_comprovante_residencia', nome: 'conta.pdf' },
];
const c = conferirRegistro({ docs, pessoais });
const linha = (k) => c.linhas.find((l) => l.k === k);

ok(!linha('titulo').ok && /CARTA/.test(linha('titulo').motivo), 'só o auto não conta como título registrável');
ok(c.faltam.map((l) => l.k).sort().join() === 'estado_civil,itbi,titulo', `faltam título, ITBI e certidão (${c.faltam.map((l) => l.k)})`);
ok(linha('estado_civil').rotulo === 'Certidão de casamento', 'duas identidades = pede a certidão de CASAMENTO');
ok(c.pedirCliente.length === 1 && c.pedirCliente[0][0] === 'pessoal_certidao', 'ao cliente só se pede a certidão (CNH e residência já temos)');
ok(/pacto antenupcial/.test(c.observacao), 'observação do link fala do pacto antenupcial');
ok(c.selecaoPadrao.p1 && c.selecaoPadrao.p2, 'as duas CNH vão ao cartório');
ok(!c.selecaoPadrao.a2 && !c.selecaoPadrao.a3 && !c.selecaoPadrao.a4, 'comprovantes de pagamento não vão por padrão');
ok(!c.selecaoPadrao.a5 && !c.selecaoPadrao.p3, 'matrícula e comprovante de residência não vão por padrão');
ok(c.selecaoPadrao.a1 === true, 'o auto vai marcado enquanto não há carta (a equipe decide)');
ok(linha('titulo').dicas.some((d) => d.id === 'a6'), 'arquivo "AUTO_POSITIVO" classificado como Outro vira dica no título');

// Com a carta: título ok, auto sai da seleção.
const c2 = conferirRegistro({ docs: [...docs, { id: 'a7', tipo: 'carta_arrematacao', nome: 'Carta.pdf' }], pessoais });
ok(c2.linhas.find((l) => l.k === 'titulo').ok, 'com a carta o título fica verde');
ok(c2.selecaoPadrao.a7 && !c2.selecaoPadrao.a1, 'com a carta, só ela vai (o auto não)');

// PDF repetido e imagem no título.
const c3 = conferirRegistro({ docs: [{ id: 'x1', tipo: 'itbi', nome: 'itbi.pdf' }, { id: 'x2', tipo: 'itbi', nome: 'ITBI.pdf' }, { id: 'x3', tipo: 'itbi', nome: 'guia.png' }], pessoais: [] });
ok(c3.selecaoPadrao.x1 && !c3.selecaoPadrao.x2 && !c3.selecaoPadrao.x3, 'arquivo repetido e não-PDF ficam fora');

// Uma pessoa só: certidão de casamento OU nascimento, sem observação de pacto.
const c4 = conferirRegistro({ docs: [], pessoais: [pessoais[0]] });
ok(/ou nascimento/.test(c4.linhas.find((l) => l.k === 'estado_civil').rotulo) && !c4.observacao, 'uma pessoa: casamento ou nascimento');

// Carta que veio da pasta do caso (e-mail do jurídico): tipo no começo da descrição, nome sem extensão.
const c5 = conferirRegistro({ docs: [...docs, { id: 'c9', tipo: 'documento_caso', nome: 'Carta de Arrematação - Lote 37', descricao: 'carta_arrematacao · TRT5 confere a propriedade', storage_path: 'email/x/1_Carta_de_Arrematacao.pdf' }], pessoais });
ok(c5.linhas.find((l) => l.k === 'titulo').ok, 'carta vinda do caso deixa o título verde');
ok(c5.selecaoPadrao.c9 && !c5.selecaoPadrao.a1, 'carta vinda do caso vai ao cartório (PDF pelo arquivo), o auto não');

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nconferência do registro: tudo certo');
