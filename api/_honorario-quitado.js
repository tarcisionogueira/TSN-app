/**
 * Honorário QUITADO → cancela as cobranças do Asaas que ainda estão em aberto para ele (bug bounty 11/12).
 *
 * Sem isto, um boleto ou link de cartão do Asaas gerado antes seguia pagável depois de o honorário fechar por outro
 * meio (Mercado Pago, Pix, cheque, outro clique): o cliente pagava em dobro, o 2º ia para a conferência e alguém
 * precisava devolver à mão. A referência carrega a tarifa (`honorario|<id>|taxa:x`) e a tarifa depende do saldo do
 * momento, então reconstrói o saldo de antes de cada recebimento e tenta todas as referências possíveis.
 *
 * Chamado em best-effort por enviarReciboHonorario (todo caminho que fecha um honorário passa por ele).
 */
import { honorarioComTaxa, cartaoAsaasComTaxa } from '../src/utils/taxaHonorario.js';

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
const ASAAS_URL = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
const ASAAS_KEY = (process.env.ASAAS_API_KEY || '').trim();

export function referenciasHonorario(arrId, total, recebidos) {
  const saldos = [Number(total) || 0];
  let acum = 0;
  for (const v of recebidos) { acum += Number(v) || 0; saldos.push(Math.round(((Number(total) || 0) - acum) * 100) / 100); }
  const refs = new Set();
  for (const s of saldos.filter((x) => x > 0)) {
    for (const t of [honorarioComTaxa(s, 'boleto_asaas').taxa, honorarioComTaxa(s, 'cartao_asaas').taxa,
      cartaoAsaasComTaxa(s, 2, 1).taxa, cartaoAsaasComTaxa(s, 7, 1).taxa]) refs.add(`honorario|${arrId}|taxa:${Number(t).toFixed(2)}`);
  }
  return [...refs];
}

export async function cancelarCobrancasHonorarioQuitado(arrId) {
  if (!ASAAS_KEY || !SB_URL || !SB_KEY) return { ok: false, motivo: 'sem_configuracao' };
  const h = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` };
  const [aR, rR] = await Promise.all([
    fetch(`${SB_URL}/rest/v1/arrematacoes?id=eq.${arrId}&select=honorarios_valor,honorarios_status`, { headers: h, signal: AbortSignal.timeout(10000) }),
    fetch(`${SB_URL}/rest/v1/honorarios_recebimentos?arrematacao_id=eq.${arrId}&select=valor,status,gateway_payment_id&order=criado_em.asc`, { headers: h, signal: AbortSignal.timeout(10000) }),
  ]);
  if (!aR.ok || !rR.ok) throw new Error(`leitura falhou ${aR.status}/${rR.status}`);
  const [arr] = await aR.json();
  if (!arr || !['pago', 'distribuido'].includes(arr.honorarios_status)) return { ok: false, motivo: 'nao_quitado' };
  const recs = await rR.json();
  const usados = new Set(recs.map((r) => String(r.gateway_payment_id || '')));
  const refs = referenciasHonorario(arrId, arr.honorarios_valor, recs.filter((r) => r.status === 'confirmado').map((r) => r.valor));
  const canceladas = [];
  const parcelamentos = new Set();
  for (const ref of refs) {
    for (const status of ['PENDING', 'OVERDUE']) {
      const r = await fetch(`${ASAAS_URL}/payments?externalReference=${encodeURIComponent(ref)}&status=${status}&limit=50`, { headers: { access_token: ASAAS_KEY }, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`Asaas ${status} HTTP ${r.status}`);
      const { data = [] } = await r.json();
      for (const p of data) {
        if (usados.has(p.id) || canceladas.includes(p.id)) continue;
        if (p.installment) {
          if (usados.has(`inst:${p.installment}`) || parcelamentos.has(p.installment)) continue;
          parcelamentos.add(p.installment);
          const d = await fetch(`${ASAAS_URL}/installments/${p.installment}`, { method: 'DELETE', headers: { access_token: ASAAS_KEY }, signal: AbortSignal.timeout(10000) });
          if (!d.ok) throw new Error(`Asaas cancelar parcelamento ${p.installment} HTTP ${d.status}`);
          canceladas.push(`inst:${p.installment}`);
          continue;
        }
        const d = await fetch(`${ASAAS_URL}/payments/${p.id}`, { method: 'DELETE', headers: { access_token: ASAAS_KEY }, signal: AbortSignal.timeout(10000) });
        if (!d.ok) throw new Error(`Asaas cancelar ${p.id} HTTP ${d.status}`);
        canceladas.push(p.id);
      }
    }
  }
  if (canceladas.length) console.log('[honorario-quitado] cobranças Asaas canceladas', arrId, canceladas);
  return { ok: true, canceladas };
}
