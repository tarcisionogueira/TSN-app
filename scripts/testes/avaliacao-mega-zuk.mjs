// 23/12: MEGA e ZUK gravavam o lance inicial como avaliação quando o card tinha uma praça só.
// Números REAIS das páginas lidas em 23/12 (Mega x132314 Araraquara, j132716 Andaraí, j132672 Vila Gumercindo).
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL ||= 'https://x.supabase.co';
process.env.SUPABASE_SERVICE_KEY ||= 'x';
const { mapearMega, avaliacaoEraOMinimo, extrairAvaliacaoHtml } = await import('../scraper-puppeteer.mjs');

const card = (valores, pracas = []) => ({
  id: '132314', href: 'https://www.megaleiloes.com.br/imoveis/casas/sp/araraquara/casa-221-m2-x132314',
  titulo: 'Casa 221 m² - Vila Santana - Araraquara - SP', localidade: 'Araraquara, SP',
  instTitle: 'Leilão Extrajudicial', valores, pracas, dataLeilao: null,
});

// Praça única: o card só mostra o lance inicial — não há avaliação nele.
const unica = mapearMega(card([72500]));
assert.equal(unica.valor_minimo, 72500);
assert.equal(unica.valor_avaliacao, 0, 'praça única: avaliação fica para a página do lote');

// Duas praças: a 1ª segue como referência, como antes.
const duas = mapearMega(card([635181, 317590.5]));
assert.equal(duas.valor_avaliacao, 635181);
assert.equal(duas.valor_minimo, 317590.5);

// A página do lote tem o rótulo, e a leitura acha o valor certo.
assert.equal(extrairAvaliacaoHtml('<div>Leiloeiro oficial Valor de Avaliação R$ 582.000,00 ( Quinhentos e oitenta e dois mil reais)</div>'), 582000);
assert.equal(extrairAvaliacaoHtml('Réu A. B. Valor de Avaliação R$ 867.740,11 ( Oitocentos'), 867740.11);

// O valor antigo (avaliação = mínimo) não é preservado nem trazido do banco, só para MEGA/ZUK.
assert.equal(avaliacaoEraOMinimo({ fonte: 'MEGA', valor_minimo: 433870.05 }, 433870.05), true);
assert.equal(avaliacaoEraOMinimo({ fonte: 'ZUK', valor_minimo: 94050 }, 94050), true);
assert.equal(avaliacaoEraOMinimo({ fonte: 'MEGA', valor_minimo: 72500 }, 582000), false, 'avaliação diferente fica');
assert.equal(avaliacaoEraOMinimo({ fonte: 'CEF', valor_minimo: 100000 }, 100000), false, 'outras fontes não mudam');

console.log('ok — avaliação Mega/ZUK');
