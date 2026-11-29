/**
 * CONDIÇÕES DO EVENTO DA SUPERBID — o "edital" de veículos E imóveis (29/11, dono).
 *
 * O botão "Habilite-se | Veja as condições" da página da oferta abre um PDF por EVENTO: comissão do leiloeiro,
 * Buyer's Premium, "Encargos de Administração e Fee Plataforma" por faixa de lance, prazos e pagamento.
 * Caminho (medido no navegador em 29/11):
 *   oferta → `offer-query.superbid.net/offers/?filter=id:<oferta>` → `auction.id`  (o lote nem sempre guarda o evento)
 *   evento → `event-enabling-api.superbid.net/event-steps/event/<evento>` → `[0].metadata` (string JSON)
 *          → `auctionConditionUrl` = `https://s.superbid.net/conditions/<evento>/<uuid>.pdf`
 * As duas APIs barram o Node/Vercel com 403 às vezes; respondem pela rede do banco (`paginaViaBanco`, json).
 * O link NÃO está no HTML da oferta, no __NEXT_DATA__ nem no painel api.s4bdigital.net (procurado em 29/11).
 * Tudo aqui é ADICIONAL às fontes que cada relatório já tinha — nunca substitui. Nunca lança: null = não veio.
 */
import { fetchExternoSeguro } from './_allowed-hosts.js';
import { paginaViaBanco } from './_contato-lote.js';

const CAB = { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json', Origin: 'https://www.superbid.net', Referer: 'https://www.superbid.net/' };
// PDF (evento de veículo 798444) OU página HTML (evento de imóvel 804135, medido em 29/11) — mesmo campo.
const RE_PDF = /https:\/\/s\.superbid\.net\/conditions\/\d+\/[A-Za-z0-9-]+\.(?:pdf|html?)/;

async function jsonOuBanco(url, deadline, rotulo) {
  try {
    const r = await fetchExternoSeguro(url, { headers: CAB, signal: AbortSignal.timeout(Math.max(3000, Math.min(8000, deadline - Date.now()))) });
    if (r.ok) return await r.text();
    console.warn(`[superbid-condicoes] ${rotulo}: HTTP ${r.status} — tenta pelo banco`);
  } catch (e) { console.warn(`[superbid-condicoes] ${rotulo}:`, String(e?.message || e).slice(0, 60), '— tenta pelo banco'); }
  const b = await paginaViaBanco(url, deadline, { json: true });
  if (!b?.html) { console.warn(`[superbid-condicoes] ${rotulo}: banco`, b?.motivo); return null; }
  return b.html;
}

export const ofertaDaUrl = (u) => (String(u || '').match(/superbid\.net\/oferta\/(\d+)/i) || [])[1] || null;

/** Número do EVENTO (auction.id) de uma oferta. `eventoConhecido` (ex.: raw.auction.id do veículo) evita a consulta. */
export async function eventoDaOferta(urlOferta, deadline, eventoConhecido = null) {
  if (/^\d{3,9}$/.test(String(eventoConhecido || ''))) return String(eventoConhecido);
  const oferta = ofertaDaUrl(urlOferta);
  if (!oferta) return null;
  const txt = await jsonOuBanco(`https://offer-query.superbid.net/offers/?portalId=[2,15]&locale=pt_BR&timeZoneId=America/Sao_Paulo&pageNumber=1&pageSize=1&filter=id:${oferta}`, deadline, `oferta ${oferta}`);
  if (!txt) return null;
  try {
    const j = JSON.parse(txt);
    const of = (j?.offers || []).find((o) => String(o?.id) === oferta) || j?.offers?.[0];
    const ev = of?.auction?.id;
    return /^\d{3,9}$/.test(String(ev || '')) ? String(ev) : null;
  } catch { console.warn('[superbid-condicoes] oferta', oferta, 'JSON ilegível'); return null; }
}

/** Link do PDF de condições do evento, ou null. */
export async function urlCondicoesEvento(evento, deadline) {
  if (!/^\d{3,9}$/.test(String(evento || ''))) return null;
  const txt = await jsonOuBanco(`https://event-enabling-api.superbid.net/event-steps/event/${evento}`, deadline, `evento ${evento}`);
  const url = (String(txt || '').split('\\/').join('/').match(RE_PDF) || [])[0] || null;
  if (txt && !url) console.warn('[superbid-condicoes] evento', evento, 'sem auctionConditionUrl');
  return url;
}

/** Atalho: da URL da oferta ao link do PDF de condições. */
export async function condicoesDaOferta(urlOferta, deadline, eventoConhecido = null) {
  const evento = await eventoDaOferta(urlOferta, deadline, eventoConhecido);
  return evento ? urlCondicoesEvento(evento, deadline) : null;
}
