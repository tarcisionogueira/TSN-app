// Consumo de mídia do mês, para a holding (25/12). Parte pura de /api/consumo-midia: sem banco e sem rede, com teste.
//
// A Meta só devolve dia COM veiculação. Então "nenhuma linha" tem dois sentidos: não houve gasto, ou a coleta parou.
// Quem separa os dois é o carimbo da última execução do meta-insights-cron (`sistema_heartbeat`, chave meta_insights):
// `apurado_ate` = véspera dessa execução (o próprio dia ainda está correndo), limitado ao fim do mês pedido.

const ultimoDia = (competencia) => {
  const [a, m] = competencia.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
};
const diaSp = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const vespera = (dia) => new Date(Date.parse(`${dia}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);

/** AAAA-MM → { de, ate } em datas de calendário (a coluna `data` é o dia da conta de anúncio, sem fuso). */
export function diasDoMes(competencia) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(competencia || ''))) return null;
  return { de: `${competencia}-01`, ate: ultimoDia(competencia) };
}

/** Soma por dia só até `apurado_ate`. Valor que não é número lança: gasto ilegível não vira zero. */
export function montarConsumo({ competencia, canal, linhas, coletadoEm }) {
  const per = diasDoMes(competencia);
  if (!per) throw new Error('competência inválida');
  if (!coletadoEm || Number.isNaN(Date.parse(coletadoEm))) throw new Error('sem registro da última coleta: não dá para dizer até que dia o consumo está completo');
  const fechado = vespera(diaSp(coletadoEm));
  const apuradoAte = fechado < per.de ? null : (fechado < per.ate ? fechado : per.ate);
  const porDia = new Map();
  for (const l of linhas) {
    const valor = l.gasto === null || l.gasto === '' ? NaN : Number(l.gasto);
    if (!Number.isFinite(valor)) throw new Error(`gasto ilegível em ${l.data}`);
    if (l.data < per.de || !apuradoAte || l.data > apuradoAte) continue;
    porDia.set(l.data, (porDia.get(l.data) || 0) + Math.round(valor * 100));
  }
  const dias = [...porDia].sort(([a], [b]) => a.localeCompare(b)).map(([data, c]) => ({ data, valor: c / 100 }));
  const total = [...porDia.values()].reduce((s, c) => s + c, 0) / 100;
  return {
    competencia, canal, moeda: 'BRL', apurado_ate: apuradoAte, mes_completo: apuradoAte === per.ate,
    coletado_em: new Date(coletadoEm).toISOString(), dias, resumo: { dias: dias.length, total },
  };
}
