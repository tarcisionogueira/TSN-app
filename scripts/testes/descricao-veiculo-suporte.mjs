// #291 (19/12): a descrição do veículo SUPORTE vem da página do lote, entre o rótulo "Descrição" e o 1º bloco de
// condições. Amostras reais (texto plano) de leiloespb, buaiz, goldenlance e peterlongo.
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL ||= 'https://x.supabase.co';
process.env.SUPABASE_SERVICE_KEY ||= 'x';
const { descricaoVeiculoSuporte: d } = await import('../scraper-puppeteer.mjs');

assert.equal(d('Lote 33 Descrição MAPFRE | LOTE: 33 HB20 Sinistro: FENÔMENO DA NATUREZA Monta: MEDIA MONTA Possui Chave: SIM Formas de pagamento À vista'),
  'MAPFRE | LOTE: 33 HB20 Sinistro: FENÔMENO DA NATUREZA Monta: MEDIA MONTA Possui Chave: SIM');
assert.equal(d('Descrição COR: BRANCA, PLACA: PPV3C77 / MÉDIA MONTA Formas de pagamento À vista Histórico de Lances'), 'COR: BRANCA, PLACA: PPV3C77 / MÉDIA MONTA');
assert.equal(d('Descrição do bem 1 UN- GUINDASTE NÃO OPERACIONAL, SEM BATERIA. Data do leilão 20 de dezembro Taxas e total a pagar'), '1 UN- GUINDASTE NÃO OPERACIONAL, SEM BATERIA.');
// acento decomposto (e + ^) no rótulo de corte: sem normalizar, o corte passava direto
assert.equal(d('Descrição 01 VEÍCULO FORD/CORRIER, RENAVAM 465924921. Direito de Prefere\u0302ncia Caso exista interesse'), '01 VEÍCULO FORD/CORRIER, RENAVAM 465924921.');
assert.equal(d('sem rótulo nenhum aqui'), null);
assert.equal(d('Descrição curto Formas de pagamento'), null);
// 24/12 (TriLeilões): sem bloco visível, o JSON do lote não vira descrição (e "sucata":false não vira sucata)
const json = '"numeroString":null,"descricao":"RENAULT\\/SANDERO S EDITION 2022\\/2023","observacao":null,"status":1,"sucata":false,"valorInicial":33000';
assert.equal(d(`Lote 2 ${json}`), null);
assert.equal(d(`${json} Descrição COR: BRANCA, PLACA final 7, motor funcionando Formas de pagamento À vista`), 'COR: BRANCA, PLACA final 7, motor funcionando');
const { descricaoEhJsonDoLote } = await import('../scraper-puppeteer.mjs');
assert.equal(descricaoEhJsonDoLote('":"NISSAN","observacao":null,"sucata":false'), true);
assert.equal(descricaoEhJsonDoLote('Veículo vendido como sucata, sem direito a documento'), false);
console.log('ok descricao-veiculo-suporte');

// MEGA (mesmo #291): aba "Descrição" até o contrato padrão do site.
const { descricaoVeiculoMega: m } = await import('../scraper-puppeteer.mjs');
assert.equal(m('Lote 1 Descrição Contrato de compra e venda Lances Parcelamento e Proposta LOTE Nº 01: Ford Fiesta, débitos R$ 10.524,22; Renajud. Pelo presente e na melhor forma admitida em direito, vem'),
  'LOTE Nº 01: Ford Fiesta, débitos R$ 10.524,22; Renajud.');
assert.equal(m('Descrição Contrato de compra e venda Lances Parcelamento e Proposta LOTE 06 sem o fim conhecido do contrato'), null);
assert.equal(m('página sem abas'), null);
console.log('ok descricao-veiculo-mega');
