/**
 * LOTE DO PRIMEIRO MÊS POR R$ 1 (01/01/2027, dono): aviso no celular quando o lote está acabando (90%) e quando acaba. O banco conta e fecha
 * (`oferta_entrada_lote`); abrir o próximo é decisão do dono. Chamado a cada rodada do respondedor. Cada aviso sai uma vez por lote.
 */
import { avisarNoCelular } from './_push-equipe.js';

export function textoDoLote({ avisar, lote, vagas, vendidas } = {}) {
  if (avisar === 'acabou') return { title: `🎉 ${lote}º lote do R$ 1 esgotado`, body: `As ${vagas} vagas foram vendidas e a promoção fechou. Para abrir outro lote, peça ao Claude.`, url: '/', tag: `lote-r1-${lote}-acabou` };
  if (avisar === 'perto') return { title: `🔥 ${lote}º lote do R$ 1 quase no fim`, body: `${vendidas} de ${vagas} vagas vendidas. Decida se quer abrir outro lote.`, url: '/', tag: `lote-r1-${lote}-perto` };
  return null;
}
export async function avisarLoteR1(sb, push = avisarNoCelular) {
  const s = await sb('POST', 'rpc/oferta_entrada_lote', {});
  const aviso = textoDoLote(s || {});
  if (!aviso) return null;
  const donos = await sb('GET', 'perfis?role=eq.admin&select=id') || [];
  const r = await push(donos.map((a) => a.id), aviso);
  // Falha passageira tenta de novo na próxima rodada; sem aparelho nenhum, tentar para sempre não resolve.
  if (!r.enviados && r.aparelhos) { console.error('[lote-r1] aviso não entregue, tenta de novo:', r.motivo || 'push recusado'); return null; }
  if (!r.enviados) console.error('[lote-r1] aviso sem aparelho para receber:', r.motivo || '');
  await sb('POST', 'rpc/oferta_entrada_lote', { p_avisado: s.avisar });
  return s.avisar;
}
