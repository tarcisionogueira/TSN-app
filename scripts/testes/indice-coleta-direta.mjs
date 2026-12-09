// Coleta direta do Índice (09/12) — trechos REAIS das listagens lidas pelo pg_net em Feira de Santana/BA.
import assert from 'node:assert/strict';
import { alvosDaCidade, alvoVivaRealBairro, itensLdJson, itensTokko, amostrasDaPagina, fatiaDaHora } from '../../api/_indice-coleta-direta.js';
import { alvosDaVolta } from '../../api/indice-prova-cron.js';
import { referenciaPonderada, adotarPonderacao } from '../../api/_indice-ponderacao.js';

// ZAP (bairro Tomba): ItemList de Product — URL, preço, área e o bairro no nome.
const zap = JSON.stringify({ '@type': 'ItemList', itemListElement: [
  { item: { '@id': '2922272549', '@type': 'Product', url: 'https://www.zapimoveis.com.br/imovel/venda-casa-2-quartos-tomba-feira-de-santana-ba-80m2-id-2922272549/',
    name: 'Casa para comprar com 80 m², 2 quartos, 1 banheiro em  Tomba, Feira de Santana',
    offers: { '@type': 'Offer', price: 99000, priceCurrency: 'BRL' },
    address: { streetAddress: 'Rua do México', addressLocality: 'Feira de Santana' }, floorSize: { value: 80, unitCode: 'M2' } } },
  { item: { '@id': '2919924952', '@type': 'Product', url: 'https://www.zapimoveis.com.br/imovel/venda-casa-2-quartos-tomba-feira-de-santana-ba-86m2-id-2919924952/',
    name: 'Casa para comprar com 86 m², 2 quartos, 2 banheiros, 2 vagas em  Tomba, Feira de Santana',
    offers: { price: 260000 }, address: { streetAddress: 'Rua do Telégrafo' }, floorSize: { value: 86 } } },
  // Anúncio de OUTRA cidade no título: o bairro não é aceito como desta cidade.
  { item: { '@type': 'Product', url: 'https://www.zapimoveis.com.br/imovel/x-id-1/', name: 'Casa para comprar com 90 m² em  Centro, Salvador',
    offers: { price: 300000 }, floorSize: { value: 90 } } },
] });
const itZ = itensLdJson([zap, '{quebrado', '<html>'], { cidade: 'Feira de Santana' });
assert.equal(itZ.length, 3, 'bloco quebrado é ignorado sem derrubar os outros');
assert.deepEqual([itZ[0].preco, itZ[0].area, itZ[0].bairro, itZ[0].endereco], [99000, 80, 'Tomba', 'Rua do México']);
assert.equal(itZ[2].bairro, null, 'título de Salvador não vira bairro de Feira'); assert.equal(itZ[2].outraCidade, true);

const alvoZap = { url: 'https://www.zapimoveis.com.br/venda/casas/ba+feira-de-santana++tomba/', fonte: 'ZAP Imóveis', origem: 'portal', parser: 'ldjson',
  tipo: 'casa', especie: 'venda', cidade: 'Feira de Santana', uf: 'BA', bairro: 'Tomba' };
const rz = amostrasDaPagina(alvoZap, { blocos: [zap] });
assert.equal(rz.amostras.length, 2); assert.equal(rz.descartadas.outra_cidade, 1, 'anúncio de Salvador na página do Tomba não entra');
const a0 = rz.amostras[0];
assert.deepEqual([a0.cidade_norm, a0.uf, a0.bairro_norm, a0.tipo, a0.especie, a0.valor_total, a0.area_m2, a0.valor_m2, a0.origem],
  ['feiradesantana', 'BA', 'tomba', 'casa', 'venda', 99000, 80, 1238, 'portal']);
assert.equal(a0.fonte, 'ZAP Imóveis (coleta direta)');
// Sem bairro no título nem rua: sem âncora, não entra (o bairro da PÁGINA só vale quando o anúncio não diz outro).
const semAncora = amostrasDaPagina({ ...alvoZap, bairro: null }, { blocos: [JSON.stringify({ '@type': 'ItemList', itemListElement: [
  { item: { '@type': 'Product', url: 'https://www.zapimoveis.com.br/imovel/y-id-2/', name: 'Casa à venda', offers: { price: 200000 }, floorSize: { value: 100 } } }] })] });
assert.equal(semAncora.amostras.length, 0); assert.equal(semAncora.descartadas.sem_ancora, 1);

// Chaves na Mão: RealEstateListing → offers.itemListElement; área em unitText; sem área = descartado (não inventa).
const chaves = JSON.stringify({ '@type': 'RealEstateListing', offers: { '@type': 'ItemList', itemListElement: [
  { url: 'https://www.chavesnamao.com.br/imovel/casa-a-venda-3-quartos-com-garagem-ba-feira-de-santana-tomba-180m2-RS200000/id-32711152/', price: '200000',
    itemOffered: { address: { addressRegion: 'Feira de Santana, BA', streetAddress: 'Caminho, 01', addressLocality: 'Tomba' }, floorSize: { unitText: '180m²' } } },
  { url: 'https://www.chavesnamao.com.br/imovel/casa-a-venda-3-quartos-com-garagem-ba-feira-de-santana-tomba-200m2-RS210000/id-26775259/', price: '210000',
    itemOffered: { address: { addressRegion: 'Feira de Santana, BA', streetAddress: 'não disponível', addressLocality: 'Tomba' }, floorSize: { unitText: '200m²' } } },
  { url: 'https://www.chavesnamao.com.br/imovel/casa-a-venda-5-quartos-com-garagem-ba-feira-de-santana-tomba-RS280000/id-48969482/', price: '280000',
    itemOffered: { address: { addressRegion: 'Feira de Santana, BA', streetAddress: 'Rua Alésso Pereira, 68', addressLocality: 'Tomba' } } },
  { url: 'https://www.chavesnamao.com.br/imovel/casa-a-venda-leilao-caixa-id-9/', name: 'Casa em leilão da Caixa', price: '90000',
    itemOffered: { address: { addressRegion: 'Feira de Santana, BA', addressLocality: 'Tomba' }, floorSize: { unitText: '100m²' } } },
] } });
const rc = amostrasDaPagina({ ...alvoZap, fonte: 'Chaves na Mão', url: 'https://www.chavesnamao.com.br/casas-a-venda/ba-feira-de-santana/tomba/' }, { blocos: [chaves] });
assert.equal(rc.amostras.length, 2, JSON.stringify(rc.descartadas));
assert.equal(rc.descartadas.sem_area, 1, 'sem área não vira R$/m²');
assert.equal(rc.descartadas.leilao, 1, 'leilão não é mercado');
assert.equal(rc.amostras[0].valor_m2, 1111); assert.equal(rc.amostras[0].endereco, 'Caminho, 01');
assert.equal(rc.amostras[1].endereco, null, '"não disponível" não é endereço');

// Locação: R$/m²·mês com centavos.
const rl = amostrasDaPagina({ ...alvoZap, especie: 'locacao' }, { blocos: [JSON.stringify({ '@type': 'ItemList', itemListElement: [
  { item: { '@type': 'Product', url: 'https://www.zapimoveis.com.br/imovel/aluguel-casa-3-quartos-sim-feira-de-santana-ba-130m2-id-2925625804/',
    name: 'Casa para alugar com 130 m², 3 quartos em  SIM, Feira de Santana', offers: { price: 2400 }, floorSize: { value: 130 } } }] })] });
assert.equal(rl.amostras[0].valor_m2, 18.46); assert.equal(rl.amostras[0].bairro_norm, 'sim');

// Imobiliária local (Kadosh, modelo Tokko): cartão de LOCAÇÃO com "R$ 3.500,00" e área útil.
const cartao = `<alugar></alugar><a target="_blank" href="/alugar/ba/feira-de-santana/registro/casa/14340203"><div class="dados"><h3 class="tipo">CASA PARA LOCAÇÃO | CONDOMÍNIO MANGATA</h3><h4 class="localizacao"><i class="icon map marker alternate"></i><span>Registro - Feira de Santana/BA</span></h4><div class="detalhe"><i class="icon expand"></i><span>200</span><span> m² total </span><i class="icon expand"></i><span>180</span><span> m² útil</span></div><div class="alinha_valores"><div class="valor"><small>Locação</small><h5>R$ 3.500,00</h5></div></div></div></a>`;
const cartaoVenda = `<a target="_blank" href="/comprar/ba/feira-de-santana/tomba/casa/11734106"><h3 class="tipo">Casa 2/4 no Tomba</h3><h4 class="localizacao"><i></i><span>Tomba - Feira de Santana/BA</span></h4><span>90</span><span> m² total </span><div class="valor"><small>Venda</small><h5>R$ 185.000,00</h5></div></a>`;
const cartaoConsulte = `<a href="/comprar/ba/feira-de-santana/sim/casa/1"><span>90</span><span> m² total </span><small>Venda</small><h5>Consulte</h5></a>`;
const itT = itensTokko([cartao, cartaoVenda, cartaoConsulte], { base: 'https://kadoshimob.com.br', cidade: 'Feira de Santana' });
assert.equal(itT.length, 2, 'preço "Consulte" não vira amostra');
assert.deepEqual([itT[0].especie, itT[0].preco, itT[0].area, itT[0].bairro, itT[0].tipo, itT[0].url],
  ['locacao', 3500, 180, 'Registro', 'casa', 'https://kadoshimob.com.br/alugar/ba/feira-de-santana/registro/casa/14340203']);
const rk = amostrasDaPagina({ url: 'https://kadoshimob.com.br/imoveis/pagina-2/', fonte: 'Kadosh Imobiliária', origem: 'imobiliaria', parser: 'tokko', cidade: 'Feira de Santana', uf: 'BA' },
  { cartoes: [cartao, cartaoVenda] });
assert.equal(rk.amostras.length, 2);
assert.deepEqual(rk.amostras.map((a) => [a.origem, a.especie, a.bairro_norm, a.valor_m2]), [['imobiliaria', 'locacao', 'registro', 19.44], ['imobiliaria', 'venda', 'tomba', 2056]]);

// Endereços: locais PRIMEIRO, depois portais; terreno não se aluga; bairro só nos portais.
const alvos = alvosDaCidade({ cidade: 'Feira de Santana', uf: 'ba', tipos: ['casa', 'terreno'], paginas: 2,
  locais: [{ plataforma: 'tokko', base: 'https://kadoshimob.com.br/', nome: 'Kadosh', paginas: 2 }] });
assert.deepEqual(alvos.slice(0, 2).map((a) => a.url), ['https://kadoshimob.com.br/imoveis', 'https://kadoshimob.com.br/imoveis/pagina-2/']);
assert.ok(alvos.slice(2).every((a) => a.origem === 'portal'));
assert.ok(alvos.some((a) => a.url === 'https://www.zapimoveis.com.br/venda/casas/ba+feira-de-santana/'));
assert.ok(alvos.some((a) => a.url === 'https://www.zapimoveis.com.br/aluguel/casas/ba+feira-de-santana/?pagina=2'));
assert.ok(alvos.some((a) => a.url === 'https://www.chavesnamao.com.br/casas-para-alugar/ba-feira-de-santana/?pg=2'));
assert.ok(!alvos.some((a) => a.tipo === 'terreno' && a.especie === 'locacao'), 'terreno não se aluga');
const doBairro = alvosDaCidade({ cidade: 'Feira de Santana', uf: 'BA', bairro: 'Tomba', tipos: ['casa'], locais: [{ plataforma: 'tokko', base: 'https://k.com.br' }] });
assert.ok(!doBairro.some((a) => a.origem === 'imobiliaria'), 'listagem da imobiliária não filtra bairro: não repete por bairro');
assert.ok(doBairro.some((a) => a.url === 'https://www.zapimoveis.com.br/venda/casas/ba+feira-de-santana++tomba/'));
assert.ok(doBairro.some((a) => a.url === 'https://www.chavesnamao.com.br/casas-a-venda/ba-feira-de-santana/tomba/'));
assert.equal(alvoVivaRealBairro({ cidade: 'Feira de Santana', uf: 'BA', bairro: 'Tomba' }).url,
  'https://www.vivareal.com.br/venda/bahia/feira-de-santana/bairros/tomba/casa_residencial/');
assert.deepEqual(alvosDaCidade({ cidade: '', uf: 'BA' }), []);
assert.deepEqual(alvosDaCidade({ cidade: 'X', uf: 'Bahia' }), [], 'UF inválida não monta URL');

// A volta do cron: cidade + bairros + VivaReal do bairro; a fatia anda com a hora e cobre a lista inteira.
const volta = alvosDaVolta([{ cidade: 'Feira de Santana', uf: 'BA', tipos: ['casa'], paginas: 3, bairros: ['Tomba'], locais: [{ plataforma: 'tokko', base: 'https://kadoshimob.com.br', paginas: 3 }] }]);
assert.equal(volta[0].origem, 'imobiliaria', 'a volta começa pela imobiliária local');
assert.ok(volta.some((a) => a.fonte === 'VivaReal'));
const vistos = new Set();
for (let h = 0; h < 50; h++) for (const a of fatiaDaHora(volta, 7, h * 3600000)) vistos.add(a.url);
assert.equal(vistos.size, new Set(volta.map((a) => a.url)).size, 'todas as páginas são pedidas numa volta');
assert.deepEqual(fatiaDaHora([], 5), []); assert.equal(fatiaDaHora([1, 2], 5).length, 2);

// O NÚMERO DO BAIRRO NÃO PODE SER O TICKET DA CIDADE (09/12, Tomba). Pool da cidade: 18 casas do Tomba sem posição
// geocodificada (~R$ 1.550) + 161 de outros bairros (~R$ 2.958). Credibilidade local ≈ 0 → valor ≈ ticket da cidade.
const pool = [...Array(18)].map((_, i) => ({ valor_m2: 1400 + i * 20, lat: null, lng: null, peso: 0.5 }))
  .concat([...Array(161)].map((_, i) => ({ valor_m2: 2400 + i * 8, lat: null, lng: null, peso: 0.5 })));
const pond = referenciaPonderada(pool, { lat: -12.285, lng: -38.96 });
assert.ok(pond.credibilidade < 0.05 && pond.valor > 2500, `a ponderação sem posição vira o ticket da cidade (${pond.valor})`);
const noBairro = adotarPonderacao(pond, { base: 1550, nivel: 'rua' });
assert.equal(noBairro.adotar, false, 'no recorte do bairro, fica a base do bairro');
assert.match(noBairro.motivo, /credibilidade/);
assert.equal(adotarPonderacao(pond, { base: 2700, nivel: 'cidade' }).adotar, true, 'no nível cidade a ponderação segue valendo');
assert.equal(adotarPonderacao({ ...pond, credibilidade: 0.7 }, { base: 1550, nivel: 'rua' }).adotar, true, 'com evidência local real, a ponderação manda');
assert.equal(adotarPonderacao({ ...pond, valor: 9000, credibilidade: 0.9 }, { base: 1550, nivel: 'rua' }).adotar, false, 'guarda de 2,2× continua');
assert.equal(adotarPonderacao(null, { base: 1, nivel: 'rua' }).adotar, false);
console.log('indice-coleta-direta: ok');
