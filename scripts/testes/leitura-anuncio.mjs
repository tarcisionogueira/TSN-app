// npm run testar:leitura-anuncio — fotos, descrição e anexos entram no relatório, e área só vale com o trecho que a prova (23/12).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { areaComProva, separarFontes, tecnicoDoAnuncio, textoAnuncioParaParecer } from '../../api/_leitura-anuncio.js';
import { montarAnaliseTecnica } from '../../src/lib/analise-tecnica.js';

// ── Área com prova ──
assert.equal(areaComProva(98.5, 'casa com 98,50 m² de área construída'), 98.5);
assert.equal(areaComProva(1234.56, 'área construída de 1.234,56 m²'), 1234.56);
assert.equal(areaComProva(120, 'casa de padrão popular'), 0, 'número que não está no trecho é suposição');
assert.equal(areaComProva(180, 'terreno de 180 m²'), 0, 'área de terreno não vira construída');
assert.equal(areaComProva(0, 'área construída'), 0);

// ── O que cada leitor abre (lote de Rio Claro: laudo, cálculo, edital e matrícula) ──
const lote = {
  link_foto: 'https://x.com/a.webp', fotos: ['https://x.com/a.webp', 'https://x.com/b.webp'], link_matricula: 'https://x.com/m.pdf', link_edital: 'https://x.com/e.pdf',
  descricao: 'Casa, terreno, frente para a Rua 9-A, esquina com a Avenida 46-A.',
  anexos: [{ url: 'https://x.com/l.pdf', tipo: 'laudo' }, { url: 'https://x.com/calc.pdf', tipo: 'anexo' }, { url: 'https://x.com/e.pdf', tipo: 'anexo' }, { url: 'https://x.com/m.pdf', tipo: 'anexo' }],
};
const f = separarFontes(lote);
assert.deepEqual(f.fotos, ['https://x.com/a.webp', 'https://x.com/b.webp'], 'fotos sem repetir');
assert.deepEqual(f.anexos, ['https://x.com/calc.pdf'], 'só o anexo que ninguém lia');
assert.deepEqual(separarFontes({ ...lote, anexos: lote.anexos.slice(1) }).anexos, [], 'sem laudo, a sobra única já é lida pelo leitor do laudo');
assert.deepEqual(separarFontes({}), { fotos: [], anexos: [], descricao: '' });

// ── Foto não substitui vistoria nem passa por cima do laudo ──
const lido = { fotosLidas: 1, conservacao: 'fachada em bom estado', problemas: [], padrao: 'medio', resumoFotos: 'Fachada com portão.', pontosDescricao: ['só direitos aquisitivos'] };
const comLaudo = montarAnaliseTecnica({ tipo: 'casa', tecnico: { laudo: { conservacao: 'regular' }, anuncio: tecnicoDoAnuncio(lido) } });
assert.equal(comLaudo.conservacao.valor, 'regular', 'laudo manda');
const soFoto = montarAnaliseTecnica({ tipo: 'casa', tecnico: { anuncio: tecnicoDoAnuncio(lido) } });
assert.equal(soFoto.conservacao.fonte, 'anúncio (fotos)');
assert.ok(soFoto.nivel >= 2 && soFoto.nivelAssumido, 'fachada boa não rebaixa a reforma: o interior não foi visto');
assert.equal(tecnicoDoAnuncio({ fotosLidas: 0, conservacao: 'x' }), null);
assert.match(textoAnuncioParaParecer(lido), /só direitos aquisitivos/);
assert.equal(textoAnuncioParaParecer(null), '');

// ── Os dois relatórios recebem o material ──
const ler = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
assert.match(ler('api/gerar-analise.js'), /_anuncio: \[textoAnuncioParaParecer\(anuncioLido\), textoParaViabilidade\(/); // anúncio + leitura única
const doc = ler('api/gerar-documental.js');
assert.match(doc, /fotos,link_foto,descricao&limit=1/);
assert.match(doc, /DESCRIÇÃO DO LOTE NO ANÚNCIO/);
console.log('✓ leitura do anúncio: todos os casos passaram');
