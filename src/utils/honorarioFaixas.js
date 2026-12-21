/**
 * HONORÁRIO DE ÊXITO POR FAIXAS (21/12, decisão do dono, a partir da sugestão do Dr. Roberto Cajado):
 * operação maior paga percentual menor, para não onerar quem arremata alto. Percentuais CHEIOS de
 * propósito (dono: "número quebrado dá espaço para barganha"):
 *
 *   até R$ 2 mi → 10% · até R$ 4 mi → 9% · até R$ 6 mi → 8% · até R$ 10 mi → 7% · acima → 6%
 *
 * O percentual da faixa incide sobre o valor TOTAL. Para que arrematar um pouco mais nunca custe menos
 * (R$ 2,1 mi a 9% = 189 mil < 200 mil de R$ 2 mi a 10%), o honorário nunca fica abaixo do máximo da
 * faixa anterior (200 mil · 360 mil · 480 mil · 700 mil). E vale o HONORÁRIO MÍNIMO da configuração
 * (R$ 7.000) para arremates pequenos.
 *
 * FONTE DA VERDADE do cálculo = `config_honorarios.faixas` no banco (a função SQL
 * `honorario_exito_valor` faz a MESMA conta, e é ela que a trava de `arrematacoes` usa). Esta função
 * recebe a configuração lida; sem `faixas` na config, cai na regra antiga (percentual único), que é o
 * comportamento de antes desta mudança e não um número inventado.
 *
 * `FAIXAS_VIGENTES` é CÓPIA para os TEXTOS estáticos (termos e contrato), como o item 6 do
 * TermoJuridico já faz com config_honorarios. Mudou a tabela no banco? Mude aqui e suba a versão
 * dos termos — contrato com percentual diferente do cobrado é pior que nenhum.
 */
export const FAIXAS_VIGENTES = [
  { ate: 2_000_000, pct: 10 },
  { ate: 4_000_000, pct: 9 },
  { ate: 6_000_000, pct: 8 },
  { ate: 10_000_000, pct: 7 },
  { ate: null, pct: 6 },
];

const r2 = (n) => Math.round(n * 100) / 100;

export function lerFaixas(cfg) {
  const f = Array.isArray(cfg?.faixas) ? cfg.faixas : null;
  if (!f || !f.length) return null;
  const ok = f.every((x, i) => Number(x?.pct) > 0 && (i === f.length - 1 ? x.ate == null : Number(x.ate) > 0));
  return ok ? f.map((x) => ({ ate: x.ate == null ? null : Number(x.ate), pct: Number(x.pct) })) : null;
}

/** { honorario, pct, faixa, piso, aplicou: null | 'faixa_anterior' | 'minimo' } */
export function honorarioExito(valor, cfg) {
  const v = Math.max(0, Number(valor) || 0);
  const minimo = Number(cfg?.honorario_minimo) || 0;
  const faixas = lerFaixas(cfg);
  if (!faixas) {
    const pct = Number(cfg?.total_pct) || 10;
    const base = v * pct / 100;
    return { honorario: r2(Math.max(base, minimo)), pct, faixa: null, piso: 0, aplicou: minimo > base ? 'minimo' : null };
  }
  let piso = 0; let pct = faixas[faixas.length - 1].pct; let faixa = faixas.length - 1;
  for (let i = 0; i < faixas.length; i++) {
    const f = faixas[i];
    if (f.ate == null || v <= f.ate) { pct = f.pct; faixa = i; break; }
    piso = f.ate * f.pct / 100; // máximo desta faixa = piso da próxima
  }
  const base = v * pct / 100;
  const honorario = Math.max(base, piso, minimo);
  const aplicou = honorario === base ? null : (piso >= minimo ? 'faixa_anterior' : 'minimo');
  return { honorario: r2(honorario), pct, faixa, piso: r2(piso), aplicou };
}

const brl = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const EXTENSO = { 5: 'cinco', 6: 'seis', 7: 'sete', 8: 'oito', 9: 'nove', 10: 'dez', 11: 'onze', 12: 'doze' };
const pctTxt = (p) => `${p}% (${EXTENSO[p] || p} por cento)`;

/** Texto contratual da tabela: "(a) até R$ 2.000.000,00 — 10% (dez por cento); (b) ..." + regra do piso. */
export function textoFaixas(faixas = FAIXAS_VIGENTES) {
  const letras = 'abcdefghij';
  const itens = faixas.map((f, i) => {
    const de = i === 0 ? null : faixas[i - 1].ate;
    const faixaTxt = f.ate == null ? `acima de ${brl(de)}` : de == null ? `até ${brl(f.ate)}` : `acima de ${brl(de)} até ${brl(f.ate)}`;
    return `(${letras[i]}) ${faixaTxt} — ${pctTxt(f.pct)}`;
  });
  const pisos = faixas.slice(1).map((_, i) => `${brl(faixas[i].ate * faixas[i].pct / 100)} na faixa (${letras[i + 1]})`);
  return `${itens.join('; ')}. O percentual da faixa incide sobre o valor total da arrematação, e o honorário nunca será inferior ao valor máximo da faixa imediatamente anterior: ${pisos.join('; ')}`;
}

/** Frase curta para telas e atendimento: "10% até R$ 2 milhões, caindo até 6% acima de R$ 10 milhões". */
export function resumoFaixas(faixas = FAIXAS_VIGENTES) {
  const ult = faixas[faixas.length - 1]; const pen = faixas[faixas.length - 2];
  const mi = (n) => `R$ ${(n / 1_000_000).toLocaleString('pt-BR')} milhões`;
  return `${faixas[0].pct}% até ${mi(faixas[0].ate)}, decrescendo por faixa até ${ult.pct}% acima de ${mi(pen.ate)}`;
}
