// Quem é quem no processo (15/12): partes, advogado do lado certo e juiz. Nomes fictícios, formatos reais do DJEN.
import assert from 'node:assert/strict';
const { extrairPartesProcesso, juntarPartesDocumento, juizesDoTexto, vinculosDoTexto } = await import('../../api/_partes-processo.js');

const adv = (nome, n, uf) => ({ advogado: { nome, numero_oab: n, uf_oab: uf } });
const pub = (data, dest, advs, texto = '', classe = 'EXECUçãO DE TíTULO EXTRAJUDICIAL') => ({ data_disponibilizacao: data, siglaTribunal: 'TJXX', nomeOrgao: '1ª Vara Cível', nomeClasse: classe, texto,
  destinatarios: dest.map(([nome, polo]) => ({ nome, polo })), destinatarioadvogados: advs });
const nomes = (l) => l.advogados.map((a) => a.nome);

// Texto do eproc liga parte e advogado, inclusive com o rótulo colado no nome e OAB "RS077669".
let r = extrairPartesProcesso([pub('2026-11-26', [['CONDOMINIO AZUL', 'A'], ['BANCO ALFA', 'D']], [adv('ELIAS PRADO', 'RS077669', 'RS'), adv('AMANDIO REIS', '107414', 'SP')],
  '<p>CUMPRIMENTO DE SENTEN&Ccedil;A EXEQUENTE : CONDOMINIO AZULADVOGADO(A) : ELIAS PRADO (OAB RS077669) EXECUTADO : MARCOS LIMA DESPACHO</p>')]);
assert.equal(r.ativo.papel, 'Exequente');
assert.deepEqual([r.ativo.partes, nomes(r.ativo), r.ativo.advogados[0].oab], [['CONDOMINIO AZUL'], ['ELIAS PRADO'], '77669/RS']);
assert.deepEqual(r.sem_lado.map((a) => a.nome), ['AMANDIO REIS'], 'sem ligação no texto não ganha lado');

// Todo mundo em todas as publicações (PJe trabalhista): ninguém ganha lado.
const todos = [adv('ANA SOL', '1111', 'BA'), adv('BETO MAR', '2222', 'BA')];
r = extrairPartesProcesso(['2026-01-01', '2026-02-01', '2026-03-01'].map((d) => pub(d, [['JOSE TRABALHADOR', 'A'], ['EMPRESA LTDA', 'P']], todos, '', 'AçãO TRABALHISTA - RITO ORDINáRIO')));
assert.deepEqual([r.ativo.advogados, r.passivo.advogados, r.sem_lado.length], [[], [], 2]);
assert.equal(r.passivo.papel, 'Reclamado (executado)');

// Intimações separadas por lado: cada advogado no seu. Um lado só, sem contraste: não afirma.
const sep = [];
for (let i = 1; i <= 6; i++) sep.push(pub(`2026-0${i}-01`, [['CREDOR SA', 'A']], [adv('PAULA CREDORA', '10', 'GO')]), pub(`2026-0${i}-02`, [['DEVEDOR', 'P']], [adv('DINO DEFESA', '20', 'GO')]));
r = extrairPartesProcesso(sep);
assert.deepEqual([nomes(r.ativo), nomes(r.passivo)], [['PAULA CREDORA'], ['DINO DEFESA']]);
r = extrairPartesProcesso(sep.filter((p) => p.destinatarios[0].polo === 'A'));
assert.deepEqual([nomes(r.ativo), r.sem_lado.length], [[], 1]);

// Recurso inverte os polos: só a ação de origem conta; só recurso = não sabemos.
const agravo = pub('2026-12-01', [['DEVEDOR', 'A'], ['CREDOR SA', 'P']], [], 'RELATOR', 'AGRAVO DE INSTRUMENTO');
r = extrairPartesProcesso([agravo, ...sep]);
assert.deepEqual([r.ativo.partes, r.passivo.partes], [['CREDOR SA'], ['DEVEDOR']]);
assert.equal(extrairPartesProcesso([agravo]), null);
assert.equal(extrairPartesProcesso([]), null);

// OAB principal + suplementar = uma pessoa; marcador do tribunal não é parte.
r = extrairPartesProcesso([pub('2026-01-01', [['X SA', 'A'], ['SIGILO', 'P']], [adv('LIA COSTA', '5', 'SP'), adv('LIA COSTA', '9', 'MT')])]);
assert.deepEqual([r.sem_lado.length, r.passivo.partes], [1, []]);

// Juiz: assinatura, rótulo e o que NÃO é juiz da causa.
const j = (t) => juizesDoTexto(t).map((x) => x.nome);
assert.deepEqual(juizesDoTexto('SALVADOR/BA, 14 de setembro de 2026. CARLA FERNANDES DA CUNHA Juíza do Trabalho Titular Intimado(s)').map((x) => [x.nome, x.cargo]), [['CARLA FERNANDES DA CUNHA', 'Juíza do Trabalho titular']]);
assert.deepEqual(j('2026. Wilson Leite Corrêa, Juiz de Direito (assinado por certificado digital).'), ['Wilson Leite Corrêa']);
assert.deepEqual(j('SERVIDOR(A):&nbsp;ROBERTA KLEINJUIZ(A):&nbsp;CRISTINA NOSARI GARCIA'), ['CRISTINA NOSARI GARCIA']);
assert.deepEqual(j('O Doutor ANDRE PINTO - Juiz de Direito da Vara acima, FAZ SABER'), ['ANDRE PINTO']);
assert.deepEqual(j('Juiz(a) de Direito: Dr(a). Juízo Titular I - 19º Vara Cível'), []);
assert.deepEqual(j('O(A) MM. Juiz(a) de Direito do(a) Vara de Feitos. Helder Luís Taguchi Juiz Substituto de 2º Grau'), []);
assert.deepEqual(j('RELATOR: DENIVAL SILVA Juiz Substituto em 2&ordm; Grau'), []);
r = extrairPartesProcesso([pub('2026-05-01', [['X SA', 'A']], [], 'X. MARIANA FONSECA Juíza de Direito'), pub('2026-10-01', [['X SA', 'A']], [], 'X. PAULO BUENO Juiz de Direito')]);
assert.deepEqual([r.juiz.nome, r.juiz.data, r.outros_juizes[0].nome], ['PAULO BUENO', '2026-10-01', 'MARIANA FONSECA'], 'vale a assinatura mais recente');

// Documento completa, não contradiz: escritório, lado e juiz que o diário não trouxe.
const base = extrairPartesProcesso([pub('2026-01-01', [['CREDOR SA', 'A'], ['DEVEDOR DA SILVA', 'P']], todos)]);
r = juntarPartesDocumento(base, { juiz: 'Dra. Lívia Vaz', partes: [{ papel: 'exequente', nome: 'Credor S.A', advogados: [{ nome: 'Ana Sol', oab: '1.111/BA', escritorio: 'Sol Advogados Associados' }] }] });
assert.deepEqual([r.ativo.advogados[0].nome, r.ativo.advogados[0].escritorio, r.sem_lado.length, r.juiz.nome, r.juiz.base, r.fonte], ['ANA SOL', 'Sol Advogados Associados', 1, 'Lívia Vaz', 'documento', 'djen+documentos']);
assert.equal(r.ativo.partes.length, 1, 'mesma parte escrita diferente não duplica');
assert.equal(base.sem_lado.length, 2, 'não altera o original');
assert.equal(juntarPartesDocumento(null, { partes: [], juiz: '' }), null);
r = juntarPartesDocumento(null, { partes: [{ papel: 'executado', nome: 'JOÃO', advogados: 'x' }, null] });
assert.deepEqual([r.passivo.partes, r.fonte], [['JOÃO'], 'documentos']);
assert.equal(vinculosDoTexto('EXEQUENTE: A ADVOGADO: B').length, 0, 'sem OAB não vincula');
r = extrairPartesProcesso([pub('2026-01-01', [['ALFA IMOBILIáRIOS LTDA', 'P']], [])]);
assert.deepEqual(r.passivo.partes, ['ALFA IMOBILIÁRIOS LTDA']);
console.log('partes-processo: ok');
