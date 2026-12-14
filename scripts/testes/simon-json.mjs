// 14/12: o detalhe do SIMONLEILOES traz o lote em JSON (payload Next.js, aspas escapadas). Formato real dos lotes
// 13254 (judicial, suspenso, 2 praças vencidas, sem foto) e 13304 (extrajudicial, com foto, 2ª praça acima da avaliação).
import assert from 'node:assert/strict';
import { parseDetalhe, montarRow, TENANTS } from '../lib/simon-parse.mjs';

const esc = o => JSON.stringify(o).replace(/"/g, '\\"');
const pagina = (slug, lote) => `<html><head><meta property="og:image" content="https://www.simonleiloes.com.br/images/backgrounds/lote-sem-imagem.png"></head>
<body><p>Leilão extrajudicial — veja também</p><script>self.__next_f.push([1,"${esc({ id: 1, slug, ...lote, previous: null })}"])</script>
<script>self.__next_f.push([1,"${esc({ slug: 'outro-lote-99999', genero: 'Extrajudicial', imagens: [{ url: 'https://x.test/outro.jpg' }], vendedor: {} })}"])</script></body></html>`;

const s1 = 'imovel-urbano-prudentopolis-pr-ronda-vara-civel-de-prudentopolis-pr-13254';
const d1 = parseDetalhe(pagina(s1, {
  leiloes: [
    { data: '2026-11-30T09:00:00.000-03:00', finalizado: true, atual: false, lance: 124469.98, valor_avaliacao: 124469.98, instancia: 1 },
    { data: '2026-12-09T09:00:00.000-03:00', finalizado: true, atual: false, lance: 62235, valor_avaliacao: 124469.98, instancia: 2 },
  ],
  vendido: false, finalizado: true, suspenso: true, genero: 'Judicial',
  imagens: null, vendedor: { imagem: { url: 'https://br-se1.magaluobjects.com/prod-simonleiloes-assets/tjpr_com_sigla.png' } },
}), `https://simonleiloes.com.br/lotes/${s1}`);
assert.equal(d1.encerrado, true, 'suspenso no JSON = encerrado');
assert.equal(d1.suspenso, true, 'e diz que é suspensão, não sem lance');
assert.equal(d1.modalidade, 'judicial', 'gênero do JSON, não /extrajudicial/ solto no texto');
assert.equal(d1.data_leilao, '2026-11-30');
assert.equal(d1.data_leilao_2, '2026-12-09T09:00:00.000-03:00');
assert.equal(d1.link_foto, null, 'imagens null = sem foto (nem o logo do tribunal, nem a foto de outro lote)');

const s2 = 'imovel-rural-nova-laranjeiras-pr-sicredi-n1-13304';
const d2 = parseDetalhe(pagina(s2, {
  leiloes: [
    { data: '2026-12-17T10:30:00.000-03:00', finalizado: false, atual: true, lance: 1953000, valor_avaliacao: 1953000, instancia: 1 },
    { data: '2026-12-18T10:30:00.000-03:00', finalizado: false, atual: false, lance: 2341362.25, valor_avaliacao: 1953000, instancia: 2 },
  ],
  vendido: false, finalizado: false, suspenso: false, genero: 'Extrajudicial',
  imagens: [{ id: 1, url: 'https://br-se1.magaluobjects.com/prod-simonleiloes-assets/foto_5.JPG' }, { id: 2, url: 'https://br-se1.magaluobjects.com/prod-simonleiloes-assets/foto_12.JPG' }],
  vendedor: { nome: 'Sicredi' },
}), `https://simonleiloes.com.br/lotes/${s2}`);
assert.equal(d2.encerrado, false);
assert.equal(d2.suspenso, false);
assert.equal(d2.modalidade, 'extrajudicial');
assert.equal(d2.data_leilao, '2026-12-17');
assert.equal(d2.valor_minimo, 1953000);
assert.equal(d2.valor_minimo_2, undefined, '2ª praça acima da avaliação não vira desconto');
assert.equal(d2.link_foto, 'https://br-se1.magaluobjects.com/prod-simonleiloes-assets/foto_5.JPG');

// Praça vigente = 2ª: o lance mínimo é o dela.
const s3 = 'casa-teste-pr-13400';
const d3 = parseDetalhe(pagina(s3, {
  leiloes: [
    { data: '2026-12-01T10:00:00.000-03:00', finalizado: true, atual: false, lance: 200000, valor_avaliacao: 200000, instancia: 1 },
    { data: '2026-12-20T10:00:00.000-03:00', finalizado: false, atual: true, lance: 100000, valor_avaliacao: 200000, instancia: 2 },
  ],
  vendido: false, finalizado: false, suspenso: false, genero: 'Judicial', imagens: null, vendedor: {},
}), `https://simonleiloes.com.br/lotes/${s3}`);
assert.equal(d3.encerrado, false);
assert.equal(d3.valor_minimo, 100000);
assert.equal(montarRow(`https://simonleiloes.com.br/lotes/${s3}`, d3, TENANTS.simon).desconto_percentual, 50);

// Página sem o JSON do lote: fica a leitura do texto, como antes.
const d4 = parseDetalhe('<html><body>Sendo o lote avaliado em R$ 450.000,00. Lance inicial R$ 300.000,00</body></html>', 'https://simonleiloes.com.br/lotes/lote-x-1');
assert.equal(d4.valor_avaliacao, 450000);

console.log('simon-json: ok');
