// Anúncios no ar agora (29/12). `--ao-vivo` lê o portal de verdade a partir desta máquina.
import assert from 'node:assert/strict';
import { alvosVivos, anunciosVivos, linkAindaAbre } from '../../api/_indice-anuncio-vivo.js';

const alvos = alvosVivos({ cidade: 'São Paulo', uf: 'SP', bairro: 'Tatuapé', tipo: 'apartamento' });
assert.deepEqual(alvos.map((a) => a.url), ['https://www.chavesnamao.com.br/apartamentos-a-venda/sp-sao-paulo/tatuape/', 'https://www.chavesnamao.com.br/apartamentos-para-alugar/sp-sao-paulo/tatuape/']);
assert.equal(alvosVivos({ cidade: 'Betim', uf: 'MG', tipo: 'terreno' }).length, 1, 'terreno não se aluga');
assert.equal(alvosVivos({ cidade: 'Betim', uf: 'MG', tipo: 'todos' }).length, 0);

const oferta = (id, bairro, preco, regiao = 'São Paulo, SP', area = '50m²', nome = 'Apartamento') => ({ '@type': 'Offer', name: nome, url: `https://www.chavesnamao.com.br/imovel/apto-${id}/id-${id}/`, price: String(preco),
  itemOffered: { floorSize: area ? { unitText: area } : undefined, address: { addressLocality: bairro, addressRegion: regiao } } });
const bloco = JSON.stringify({ '@type': 'RealEstateListing', offers: { itemListElement: [oferta(11111, 'Belém', 300000), oferta(22222, 'Tatuapé', 400000, undefined, null), oferta(33333, 'Tatuapé', 500000),
  oferta(33333, 'Tatuapé', 500000), oferta(44444, 'Tatuapé', 0), oferta(55555, 'Centro', 200000, 'Santos, SP')] } });
const r = anunciosVivos(alvos[0], [bloco]);
assert.deepEqual(r.map((a) => a.url.match(/id-(\d+)/)[1]), ['33333', '22222', '11111'], 'bairro pedido primeiro; repetido, sem preço e outra cidade fora');
assert.equal(r[1].area_m2, null, 'sem área continua visível');

const agora = Date.parse('2026-12-29T12:00:00Z'), A = (url, prova_em, prova = 'conferido') => linkAindaAbre({ url, prova_em, prova }, agora);
assert.equal(A('https://x.com/imovel/12345', '2026-12-28T00:00:00Z'), true);
assert.equal(A('https://x.com/imovel/12345', '2026-12-10T00:00:00Z'), false, 'conferência velha não ganha botão');
assert.equal(A('https://x.com/imovel/casa-ipanema', '2026-12-28T00:00:00Z'), false, 'página sem número não é anúncio');
assert.equal(A('https://x.com/imovel/12345', '2026-12-28T00:00:00Z', 'nao_conferivel'), false);

if (process.argv.includes('--ao-vivo')) {
  await Promise.all([['São Paulo', 'SP', 'Tatuapé', 'apartamento'], ['Betim', 'MG', null, 'casa'], ['Capão da Canoa', 'RS', null, 'terreno'], ['Santana de Parnaíba', 'SP', 'Tamboré', 'casa'], ['Goiânia', 'GO', null, 'comercial']].map(async ([cidade, uf, bairro, tipo]) => {
    for (const a of alvosVivos({ cidade, uf, bairro, tipo })) {
      const h = await (await fetch(a.url, { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/125.0.0.0', 'Accept-Language': 'pt-BR' }, signal: AbortSignal.timeout(25000) })).text();
      const l = anunciosVivos(a, [...h.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]));
      const p = l[0] ? await fetch(l[0].url, { headers: { 'User-Agent': 'Mozilla/5.0 Chrome/125.0.0.0' }, signal: AbortSignal.timeout(25000) }) : null;
      console.log(cidade, bairro || '', tipo, a.especie, '→', l.length, '| 1º abre:', p?.status, '|', l[0]?.titulo, l[0]?.valor_total, l[0]?.area_m2);
    }
  }));
}
console.log('ok: indice-anuncio-vivo');
