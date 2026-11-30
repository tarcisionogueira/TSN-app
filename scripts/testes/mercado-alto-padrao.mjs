#!/usr/bin/env node
// #543 (30/11) — assessoria de compra direta, casa de 710 m² num condomínio de alto padrão.
// (1) a mediana da REGIÃO descartava como outlier as casas do PRÓPRIO condomínio; (2) a pesquisa trouxe 18 anúncios
// com ids em escadinha (inventados), que o filtro de link morto não pegava. Dados reais do relatório, anonimizados.
import { avaliarMercado, descartarOutliers, urlsEmSequencia } from '../../api/_valor-mercado.js';

let falhas = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? '✓' : '✗'} ${msg}`); if (!cond) falhas++; };
const lote = { cidade: 'Santana de Parnaíba', area: 710, valorMinimo: 14990000 };
const v = (valor, m2, distanciaKm, url) => ({ valor, m2, distanciaKm, data: '2026-11', ...(url ? { url } : {}) });

// Nível 1 (≤ 250 m): seis casas do condomínio, R$ 16,7 a 54 mil/m².
const condominio = [v(34000000, 1257, 0.14), v(9700000, 580, 0.14), v(45000000, 950, 0.1), v(70000000, 1299, 0.1), v(95000000, 2100, 0.1), v(80000000, 1800, 0)];
// Entorno (nível 2): casas comuns a R$ 10–13 mil/m², em maior número.
const entorno = Array.from({ length: 14 }, (_, i) => v(4000000 + i * 100000, 350 + i * 5, 0.7));

console.log('ÂNCORA NO CONDOMÍNIO');
{
  const a = avaliarMercado({ nivel1: condominio, nivel2: entorno, lote });
  const r1 = a.descartadas.filter((d) => d._motivo === 'outlier' && Number(d.distanciaKm) <= 0.25).length;
  ok(r1 === 0, `nenhuma casa do condomínio sai como outlier (saíram ${r1})`);
  ok(a.consolidado.precoMedioM2 > 25000, `R$/m² segue o condomínio (R$ ${Math.round(a.consolidado.precoMedioM2)})`);
}
{
  // Sem 3 amostras no nível 1, a régua volta a ser o conjunto (comportamento antigo).
  const xs = [...condominio.slice(0, 2), ...entorno].map((a, i) => ({ ...a, _valorM2: a.valor / a.m2, _nivel: i < 2 ? 1 : 2 }));
  const r = descartarOutliers(xs, { ancora: xs.filter((a) => a._nivel === 1) });
  ok(r.usadas.length + r.descartadas.length === xs.length, 'com 2 no nível 1 a âncora não é usada e nada se perde na conta');
}

console.log('ANÚNCIO INVENTADO (ids em escadinha)');
{
  const inventados = [890, 891, 892, 893, 896, 897, 901, 902, 905].map((n, i) =>
    v(3000000 + i, 300, 0.8, `https://www.portal-${i % 3}.com.br/imovel/casa-${i}-id-2666687${n}/`));
  const reais = [v(1, 1, 1, 'https://www.portal-0.com.br/imovel/casa-id-2601234567/'), v(1, 1, 1, 'https://www.portal-1.com.br/imovel/casa-2655001122'),
    v(1, 1, 1, 'https://www.casajardim.com.br/imovel/casa-tambore-02-ca1746-cba8'), v(1, 1, 1, null)];
  const s = urlsEmSequencia([...inventados, ...reais]);
  ok(s.size === inventados.length, `os ${inventados.length} da escadinha são marcados (marcou ${s.size})`);
  ok(reais.every((a) => !s.has(String(a.url || ''))), 'anúncio real (id espaçado, sem id ou sem url) fica');
  ok(urlsEmSequencia([inventados[0], inventados[1]]).size === 0, 'dois ids vizinhos sozinhos não bastam (mínimo 3)');
}

console.log('EDITAL DE BANCO COM FINANCIAMENTO EM TABELA (Banco Inter/Franco, 30/11)');
{
  const { extrairPagamentoTexto } = await import('../../api/_doc-extracao.js');
  const p = extrairPagamentoTexto(`7.1. O IMÓVEL está sendo ofertado para pagamento, a critério do ARREMATANTE, nas seguintes modalidades:
    (i) à vista; (ii) financiado pelo VENDEDOR; ou (iii) financiado por outra instituição financeira.
    b) Pagamento financiado pelo VENDEDOR: aplicável ao IMÓVEL vendido com status de ocupado ou desocupado:
    OPÇÃO DE FINANCIAMENTO COM ALIENAÇÃO FIDUCIÁRIA SINAL MÍNIMO Nº DE PARCELAS MENSAIS TAXA DE JUROS / CORREÇÃO MONETÁRIA
    30% 24 a 240 PARCELAS MENSAIS 10,47% a.a. + IPCA, sujeita à análise de crédito.
    7.2. A utilização de FGTS, carta de crédito ou consórcio para IMÓVEL com status de ocupado não é permitida.`);
  ok(p?.parcelas === 240, `24 a 240 parcelas em tabela → 240 (veio ${p?.parcelas})`);
  ok(p?.sinalPct === 30, `"SINAL MÍNIMO … 30%" → 30 (veio ${p?.sinalPct})`);
  ok(p?.financiavel === true, `"financiado pelo VENDEDOR" é financiável (veio ${p?.financiavel})`);
  ok(p?.fgts === false, `"FGTS … não é permitida" (negação no fim da frase) → false (veio ${p?.fgts})`);
  const q = extrairPagamentoTexto('Pagamento à vista ou com uso do FGTS, conforme regras da Caixa, sem restrição de uso para o arrematante.');
  ok(q?.fgts === true, 'FGTS afirmado continua true');
  ok(p?.jurosAa === 10.47 && p?.indexador === 'IPCA', `juros "10,47% a.a. + IPCA" lidos (veio ${p?.jurosAa} + ${p?.indexador})`);
  const r = extrairPagamentoTexto('Comissão do leiloeiro de 5% sobre o valor. Pagamento à vista.');
  ok(!r?.jurosAa, 'comissão não vira juros');
  const { aplicarCondicoesEdital } = await import('../../src/lib/condicoes-pagamento.js');
  const ap = aplicarCondicoesEdital({ sinalPercentual: 5, prazoMeses: 360 }, p, '');
  ok(ap?.origemCondicoesPagamento === 'edital' && ap?.cetAnual > 10.47, `com juros do edital a condição é confirmada (origem ${ap?.origemCondicoesPagamento}, CET ${ap?.cetAnual})`);
}

console.log('MATRÍCULA COM ÁREA DECOMPOSTA (piscina)');
{
  const { extrairMatriculaTexto } = await import('../../api/_doc-extracao.js');
  const m = extrairMatriculaTexto('Edificação: casa residencial sob o nº 217, com 776,43 metros quadrados de área construída (sendo 710,43 metros quadrados para a residência e 66,00 metros quadrados para a piscina), em terreno de 1.100,00 metros quadrados.');
  ok(m?.areaPrivativaM2 === 710.43, `usa a área da residência, não a soma com a piscina (veio ${m?.areaPrivativaM2})`);
  const n = extrairMatriculaTexto('Apartamento nº 52 com área privativa de 87,50 m², área comum de 40,10 m² e fração ideal de 0,0123 no terreno do edifício residencial.');
  ok(n?.areaPrivativaM2 === 87.5, 'área privativa comum continua igual');
}

if (falhas) { console.error(`\n✗ ${falhas} falha(s)`); process.exit(1); }
console.log('\n✓ todos os casos passaram');
