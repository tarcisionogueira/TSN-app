/**
 * npm run testar:valor-sem-area — numa base por m², sem área o valor da IA é descartado (03/11).
 * Caso real: análise a3ce7044, sala comercial em BH sem metragem, IA disse R$ 451.000 com avaliação de R$ 100.000.
 */
import { readFileSync } from 'node:fs';
import { valorDaIaUtilizavel, limparContaSemArea, faltaAreaParaValor } from '../../src/lib/valor-sem-area.js';

let falhas = 0;
const ok = (cond, oque, extra) => {
  if (cond) console.log(`  ✓ ${oque}`);
  else { falhas++; console.log(`  ✗ ${oque}${extra !== undefined ? ` — ${JSON.stringify(extra)}` : ''}`); }
};

const sala = valorDaIaUtilizavel({ valorIa: 451000, areaM2: 0, baseTipo: 'comercial' });
ok(sala.valor === 0, 'sala comercial sem área: valor da IA (R$ 451 mil) não vira valor de mercado', sala);
ok(sala.descartado?.valorIa === 451000 && sala.descartado.motivo === 'area_desconhecida', 'o número recusado fica registrado com o motivo', sala.descartado);
ok(valorDaIaUtilizavel({ valorIa: 300000, areaM2: null, baseTipo: 'residencial' }).valor === 0, 'apartamento/casa sem área: idem');
ok(valorDaIaUtilizavel({ valorIa: 300000, areaM2: 60, baseTipo: 'residencial' }).valor === 300000, 'com área conhecida, o valor da IA segue valendo');
ok(valorDaIaUtilizavel({ valorIa: 800000, areaM2: 0, baseTipo: 'terreno' }).valor === 800000, 'terreno (régua própria) não é afetado');
ok(valorDaIaUtilizavel({ valorIa: 50000, areaM2: 0, baseTipo: 'unidade' }).valor === 50000, 'vaga/unidade (sem m²) não é afetada');
ok(valorDaIaUtilizavel({ valorIa: 0, areaM2: 0, baseTipo: 'comercial' }).descartado === null, 'sem número da IA, nada a descartar');

// 23/12, casa em Rio Claro/SP: a IA supôs "120 m² de área padrão" e a tela mostrava a conta sem o resultado.
const limpo = limparContaSemArea({ precoMedioM2: 3750.55, baseCalculo: 'R$ 3.750,55/m² × 120 m² de área padrão estimada', areaConsiderada: 120, yieldBruto: 6.67, yieldLiquido: 5.67 });
ok(!limpo.baseCalculo && !limpo.areaConsiderada && !limpo.yieldBruto && !limpo.yieldLiquido, 'a conta sobre a área suposta sai inteira', limpo);
ok(limpo.precoMedioM2 === 3750.55, 'o preço do m² da região, que é real, fica');
const rc = { precoMedioM2: 3750.55, valorIaDescartado: { motivo: 'area_desconhecida' } };
ok(faltaAreaParaValor({ mercado: rc, tipo: 'casa', areaM2: 0, valorMercado: 0 }), 'casa com preço do m² e sem área: a tela pede a metragem');
ok(!faltaAreaParaValor({ mercado: rc, tipo: 'casa', areaM2: 110, valorMercado: 0 }), 'com a metragem informada, não pede');
ok(!faltaAreaParaValor({ mercado: rc, tipo: 'casa', areaM2: 0, valorMercado: 400000 }), 'com valor de mercado, não pede');
ok(!faltaAreaParaValor({ mercado: rc, tipo: 'terreno', areaM2: 0, valorMercado: 0 }), 'terreno não pede área construída');
ok(!faltaAreaParaValor({ mercado: null, tipo: 'casa' }), 'sem relatório, não pede');
const ext = readFileSync(new URL('../../api/_edital-extrato.js', import.meta.url), 'utf8');
ok(/output_config: \{ format: FORMATO_MATRICULA \}/.test(ext) && /const FORMATO_MATRICULA = \{/.test(ext) && /pedir\(false\)/.test(ext), 'leitura da matrícula presa ao formato, com volta ao modo antigo se a API recusar');

{ // 23/12: valor zerado pela própria IA (ou pesquisa reaproveitada) não pode deixar a conta suposta passar
  const { contaSemArea } = await import('../../src/lib/valor-sem-area.js');
  const certo = contaSemArea({ areaM2: 0, baseTipo: 'residencial' }) && !contaSemArea({ areaM2: 98, baseTipo: 'residencial' }) && !contaSemArea({ areaM2: 0, baseTipo: 'terreno' });
  if (!certo) { console.error('✗ conta sobre área suposta'); process.exit(1); }
}
console.log(falhas ? `\n✗ ${falhas} falha(s)` : '\n✓ todos os casos passaram');
process.exit(falhas ? 1 : 0);
