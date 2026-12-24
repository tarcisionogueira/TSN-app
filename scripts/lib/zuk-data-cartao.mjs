/**
 * DATA DO LEILÃO no cartão da listagem da ZUK (24/12). Os veículos gravavam `data_leilao: null` fixo, embora o cartão traga
 * "1º leilão R$ 31.991,81 07/12/2026 às 15:20 2º leilão R$ 19.237,31 40 21/01/2027 às 15:20" ou "Valor R$ 3.822,19 50 27/01/2027
 * às 11:43". O "40" é o desconto e às vezes vem COLADO nos dois lados ("19.237,314021/01/2027"): por isso a data é lida pelo
 * formato completo com hora, sem exigir separador antes. Veículo guarda a ÚLTIMA praça (a limpeza só olha `data_leilao`).
 */
export function dataCartaoZuk(texto) {
  const ts = [...String(texto || '').matchAll(/(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])\/(20\d{2})\s*às\s*([01]\d|2[0-3])[:h]([0-5]\d)/gi)]
    .map(([, d, m, a, hh, mm]) => Date.parse(`${a}-${m}-${d}T${hh}:${mm}:00-03:00`)).filter(Number.isFinite);
  return ts.length ? new Date(Math.max(...ts)).toISOString() : null;
}
