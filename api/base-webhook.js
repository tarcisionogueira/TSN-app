/**
 * POST /api/base-webhook — avisos de nota de produto (NF-e) do Base by Asaas (22/12).
 * Traz o que a consulta do pedido não traz: PDF, XML e o motivo da recusa. Se um aviso se perder, o cron ainda
 * fecha o status consultando o pedido. Autenticado pelo token derivado da chave (tokenWebhookBase) (header asaas-access-token).
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };
import { supabase } from './_webhook-core.js';
import { timingSafeEqualStr } from './_auth.js';
import { tokenWebhookBase } from './_notas-fiscais.js';
import { alertarErro } from './_error-alert.js';

// Só guarda link do próprio Base: o cliente vai clicar nele.
export function linkDoBase(u) {
  try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)baseerp\.com\.br$/.test(x.hostname) ? x.href : null; } catch { return null; }
}
export function camposDoEvento(ev, nf) {
  const comum = { ...(nf.number ? { numero: String(nf.number) } : {}) };
  if (ev === 'INVOICE_NFE_AUTHORIZED') return { ...comum, status: 'emitida', erro: null, pdf_url: linkDoBase(nf.pdfUrl), xml_url: linkDoBase(nf.xmlUrl), emitida_em: new Date().toISOString() };
  if (ev === 'INVOICE_NFE_ERROR') return { ...comum, status: 'erro', erro: String(nf.errorDetail || 'Nota recusada.').slice(0, 500) };
  if (ev === 'INVOICE_NFE_CANCELED') return { ...comum, status: 'cancelada' };
  if (ev === 'INVOICE_NFE_CANCELLATION_ERROR') return { ...comum, status: 'cancelar', erro: `Cancelamento recusado: ${String(nf.errorDetail || '').slice(0, 400)}` };
  return null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  const token = tokenWebhookBase();
  if (!token || !timingSafeEqualStr(String(req.headers['asaas-access-token'] || ''), token)) return res.status(401).json({ error: 'Não autorizado' });
  const ev = req.body?.event, nf = req.body?.invoiceNfe || {};
  const campos = camposDoEvento(ev, nf);
  if (!campos || !nf.salesOrderId) return res.status(200).json({ ok: true, ignorado: true });

  // Aviso atrasado não desfaz o que já foi resolvido: recusa só vale para nota que ainda não saiu.
  const de = ev === 'INVOICE_NFE_AUTHORIZED' ? ['enviando', 'processando', 'erro', 'emitida']
    : ev === 'INVOICE_NFE_ERROR' ? ['enviando', 'processando'] : ['emitida', 'cancelar', 'cancelada'];
  const { data, error } = await supabase.from('notas_fiscais').update({ ...campos, updated_at: new Date().toISOString() })
    .eq('tipo', 'produto').eq('externo_id', String(nf.salesOrderId)).in('status', de).select('id');
  if (error) { console.error('[base-webhook]', error.message); return res.status(500).json({ error: 'não gravado' }); }
  if (data.length && campos.status === 'erro') alertarErro({ rota: 'notas-fiscais', erro: 'Nota de produto recusada', extra: { nota: data[0].id } });
  return res.status(200).json({ ok: true, notas: data.length });
}
