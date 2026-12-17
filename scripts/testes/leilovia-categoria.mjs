// Leilovia — a CATEGORIA do lote manda no tipo (17/12, Via Leilões). HTML real lido pelo banco (pg_net) em 17/12,
// sem scripts, campos ocultos e tabela de lances. Fixtures: scripts/testes/fixtures/leilovia-via-*.
//  - F-350 (lote 1129): categoria "VEÍCULOS » UTILITÁRIOS", mas a descrição traz colada a ficha de um terreno de outro
//    site ("Tipo Terreno · Jardim América · 336 m²"). Antes saía "Terreno"; agora não é imóvel.
//  - Apartamento 2671 ("IMOVEL RESIDENCIAL » APARTAMENTO", sem descrição): antes 'Bem' (fora); agora Apartamento.
//  - Casa térrea 34023 ("» CASA TÉRREA", texto "na parte do lote de terreno"): antes Terreno; agora Casa.
//  - Indústria 36005 ("IMÓVEL COMERCIAL » INDÚSTRIA/FABRICA", texto "parte ideal de imóvel"): fração ideal — o
//    título segue o texto (como no HC 1400) e a regra de negócio a descarta.
import fs from 'fs';
import { parseDetalhe, montarRow, categoriaDoLote, tipoDaCategoria, TENANTS } from '../lib/leilovia-parse.mjs';

const F = (n) => fs.readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), 'utf8');
const AGORA = new Date('2026-12-17T12:00:00-03:00');
const T = { fonte: 'VIALEILOES', leiloeiro: 'Via Leilões', base: 'https://www.vialeiloes.com.br' };
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

eq('categoria lida do cabeçalho', categoriaDoLote(F('leilovia-via-lote-f350')), 'VEÍCULOS » UTILITÁRIOS');
eq('subcategoria → tipo', ['IMOVEL RESIDENCIAL » APARTAMENTO', 'IMOVEL RESIDENCIAL » CASA TÉRREA', 'IMÓVEL COMERCIAL » INDÚSTRIA/FABRICA', 'IMÓVEL RURAL » FAZENDA', 'IMÓVEL RURAL » SÍTIO']
  .map(tipoDaCategoria), ['Apartamento', 'Casa', 'Galpão', 'Imóvel Rural', 'Imóvel Rural']);

const uF = 'https://www.vialeiloes.com.br/lote/lote-001/ford-f350-tropicampo-prata-com-direito-a-documentacao/1129';
eq('F-350: não é imóvel, mesmo com "Tipo Terreno" colado na descrição', parseDetalhe(F('leilovia-via-lote-f350'), uF, { agora: AGORA }).naoImovel, true);

const uA = 'https://www.vialeiloes.com.br/lote/lote-065/imovel-residencial/2671';
const a = montarRow(uA, parseDetalhe(F('leilovia-via-lote-apartamento'), uA, { agora: AGORA }), T);
eq('apartamento: tipo pela categoria, valor do lance inicial, UF do campo Local', [a.tipo, a.valor_minimo, a.estado], ['apartamento', 20000, 'MS']);
eq('apartamento: sem cidade no site, sem cidade aqui (não inventa)', a.cidade || null, null);

const uC = 'https://www.vialeiloes.com.br/lote/lote-1/01-uma-casa-residencial-na-parte-do-lote-n-06-q-n-11-na-rua-antonio-leandro-de-menezes-situad/34023';
const c = parseDetalhe(F('leilovia-via-lote-casa-terrea'), uC, { agora: AGORA });
eq('casa térrea: Casa, não Terreno', [c.naoImovel, c.titulo.split(' - ')[0]], [false, 'Casa']);

const uI = 'https://www.vialeiloes.com.br/lote/lote-001/parte-ideal-de-imovel-com-13-750-metros-faz-santa-helena-distrito-industrial-tres-lagoas-ms/36005';
const i = parseDetalhe(F('leilovia-via-lote-industria'), uI, { agora: AGORA });
eq('indústria: fração ideal mantém o título do texto e não vira "Bem"', [i.naoImovel, /^Fração ideal/.test(i.titulo)], [false, true]);

eq('tenant VIALEILOES cadastrado', TENANTS.vialeiloes?.fonte, 'VIALEILOES');
console.log(falhas ? `${falhas} falha(s), ${ok} ok` : `✓ leilovia categoria: ${ok}/${ok} asserções`);
process.exit(falhas ? 1 : 0);
