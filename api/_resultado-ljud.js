/**
 * RESULTADO DO LOTE NO LEILÕES JUDICIAIS (24/12). Depois do leilão o site responde HTTP 410, mas a página vem INTEIRA:
 * status ("Vendido", "Não Vendido"), lance e número de lances. Tratávamos todo 410 como página apagada: em 30 dias,
 * nenhum lote LJUD saiu como vendido e 2.117 ficaram "indeterminado". O dado mora no `__NUXT_DATA__` (lista em que cada
 * campo guarda o ÍNDICE do valor). O lote conferido é o do link: lote republicado redireciona para outro leilão, e a
 * página de lá fala de outros lotes.
 */
export const ehLjud = (url) => /^https?:\/\/(?:www\.)?leiloesjudiciais\.com\.br\//i.test(String(url || ''));

function dadosNuxt(html) {
  const m = String(html || '').match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try { const a = JSON.parse(m[1]); return Array.isArray(a) ? a : null; } catch { return null; } // padrao-ok: JSON quebrado = sem leitura (não é I/O)
}

export function loteLjud(html, url) {
  const id = String(url || '').match(/\/lote\/\d+\/(\d+)/)?.[1];
  const a = id && dadosNuxt(html);
  if (!a) return null;
  const v = (o, k) => (Number.isInteger(o[k]) && o[k] >= 0 ? a[o[k]] : null);
  for (const o of a) {
    if (!o || typeof o !== 'object' || Array.isArray(o) || !('nm_statuslote' in o) || !('lote_id' in o)) continue;
    if (String(v(o, 'lote_id')) !== id) continue;
    return { status: String(v(o, 'nm_statuslote') || ''), statusId: v(o, 'statuslote_id'), venda: v(o, 'vl_venda'), lance: v(o, 'vl_lance'), lances: v(o, 'nu_qtdelances') };
  }
  return null;
}

/**
 * Página 410 do Leilões Judiciais que ainda traz o lote pedido. Sem o lote (redirecionada, "Não divulgado") → false, e
 * quem chama segue tratando como apagada.
 */
export const paginaEncerradaLjud = (html, url) => ehLjud(url) && loteLjud(html, url) !== null;

/** Mesmo contrato de apurarResultadoDoTexto; undefined = página sem o lote (o chamador decide). */
export function apurarLjud(html, url) {
  const l = loteLjud(html, url);
  if (!l) return undefined;
  const s = l.status.trim().toLowerCase();
  const lances = Number.isInteger(l.lances) ? l.lances : undefined;
  if (s === 'vendido') {
    const valor = Number(l.venda) || Number(l.lance) || 0;
    return { resultado: 'vendido', valor: valor > 0 ? valor : null, lances };
  }
  // "Não Vendido" COM lance (abaixo da reserva) não é "sem lance": fica indeterminado.
  if (/^n[ãa]o vendido$/.test(s)) return l.lances === 0 ? { resultado: 'sem_lance', valor: null, lances: 0 } : null;
  if (/^(retirado|exclu[ií]do|cancelado)$/.test(s)) return { resultado: 'cancelado', valor: null };
  if (/^aberto para lance/.test(s)) {
    // Segue aberto: devolve as datas FUTURAS da própria página (encerramento ou ciclo), para o imóvel não ficar vencido.
    // "Leilão - 18/02/2027 10:00" (unificado do TRT-2) só vale sem Encerramento nem Ciclo, como em datasLjud.
    const txt = String(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ');
    const ler = (rot) => [...txt.matchAll(new RegExp(`(?:${rot})\\s*-\\s*(\\d{2})\\/(\\d{2})\\/(\\d{4})(?:\\s+(\\d{2}):(\\d{2}))?`, 'gi'))];
    const achados = ler('Encerramento|Ciclo');
    const ts = (achados.length ? achados : ler('Leil[ãa]o'))
      .map(([, d, m, a, hh = '23', mm = '59']) => `${a}-${m}-${d}T${hh}:${mm}:00-03:00`).filter((x) => Date.parse(x) > Date.now()).sort();
    if (!ts.length) return { resultado: null, aberto: true };
    const novaData = { praca1_fim: ts[0] };
    if (ts.length > 1) novaData.praca2_fim = ts[ts.length - 1];
    return { resultado: null, aberto: true, novaData };
  }
  return null; // "Arrematado Não Pago" e o que surgir de novo
}
