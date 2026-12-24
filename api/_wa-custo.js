/**
 * CUSTO REAL do WhatsApp oficial (23/12, dono: "veja para se atualizar a cada cobrança"). A Meta informa o que cobrou por
 * categoria em `pricing_analytics` (aproximado, na moeda da conta; a fatura pode ter centavos de diferença). O preço por
 * mensagem é o do ÚLTIMO dia com cobrança naquela categoria: quando a tabela da Meta muda, a tela acompanha.
 * Guardado no heartbeat 'wa_custo_meta' (nada fixo no código além da estimativa que a tela usa sem cobrança ainda).
 */
const DIA = 86400;
const VALIDADE_MS = 30 * 60e3;

/** Resposta da Meta → { UTILITY: { preco, dia, volume, custo }, … }; só mensagem cobrada (REGULAR). Puro. */
export function precosDaMeta(resposta) {
  const pontos = (resposta?.pricing_analytics?.data || []).flatMap((d) => d?.data_points || []);
  const dias = new Map(); const out = {};
  for (const p of pontos) {
    const volume = Number(p.volume) || 0; const custo = Number(p.cost);
    if (p.pricing_type !== 'REGULAR' || !p.pricing_category || !volume || !Number.isFinite(custo) || custo <= 0) continue;
    const k = `${p.pricing_category}|${p.start}`;
    const d = dias.get(k) || { cat: p.pricing_category, start: Number(p.start), volume: 0, custo: 0 };
    d.volume += volume; d.custo += custo; dias.set(k, d);
  }
  for (const d of [...dias.values()].sort((a, b) => a.start - b.start)) {
    const o = out[d.cat] || { volume: 0, custo: 0 };
    out[d.cat] = { volume: o.volume + d.volume, custo: +(o.custo + d.custo).toFixed(4), preco: +(d.custo / d.volume).toFixed(4), dia: new Date(d.start * 1000).toISOString().slice(0, 10) };
  }
  return out;
}

/** Lê do guardado (até 30 min) ou da Meta. `graph(caminho)` e `sb(m, path, body)` vêm de quem chama. Lança se a Meta falhar. */
export async function custoDaMeta({ graph, sb, waba, forcar = false }, agora = Date.now()) {
  if (!forcar) {
    const [h] = (await sb('GET', 'sistema_heartbeat?chave=eq.wa_custo_meta&select=detalhe')) || [];
    let g = null;
    try { g = JSON.parse(h?.detalhe || 'null'); } catch { g = null; } // padrao-ok: guardado ilegível = ler de novo na Meta
    if (g?.em && agora - Date.parse(g.em) < VALIDADE_MS) return g;
  }
  const fim = Math.floor(agora / 1000);
  const r = await graph(`${waba}?fields=currency,pricing_analytics.start(${fim - 90 * DIA}).end(${fim}).granularity(DAILY).dimensions(PRICING_CATEGORY,PRICING_TYPE)`);
  const c = { em: new Date(agora).toISOString(), moeda: r?.currency || null, precos: precosDaMeta(r) };
  await sb('POST', 'rpc/registrar_heartbeat', { p_chave: 'wa_custo_meta', p_detalhe: JSON.stringify(c) });
  return c;
}
