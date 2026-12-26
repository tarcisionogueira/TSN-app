/**
 * CRÉDITO DO GEMINI (24/12, revisto em 26/12). Sem crédito, a pesquisa de mercado passa ao Claude e a transcrição de áudio fica
 * em pausa por decisão do dono (a IA pede por escrito); não há aviso no celular. As duas voltam sozinhas depois da recarga.
 * Aqui: reconhece a falta de crédito e traduz o erro do Google para a equipe. Roda no Edge e no Node.
 */

/** Nome da verificação no health-check. */
export const NOME_CHECK_CREDITO = 'Gemini — crédito';

/** A recusa é por falta de crédito? 429 é limite de uso, não saldo. Puro. */
export function semCreditoGemini(status, corpo = '') {
  return Number(status) === 402 || /prepayment credits|credits are depleted/i.test(String(corpo));
}

/** Motivo da falha de transcrição em português, para o painel da equipe. Puro. */
export function motivoLegivel(bruto) {
  const t = String(bruto || '').replace(/^transcrição falhou:\s*/i, '').trim();
  if (!t) return '';
  const status = Number(/Gemini HTTP (\d{3})/.exec(t)?.[1] || 0);
  if (semCreditoGemini(status, t)) return 'a transcrição está em pausa (sem crédito do Gemini). Ouça o áudio aqui ou peça por escrito.';
  if (status === 429) return 'o limite de uso do Gemini foi atingido. Tente de novo em alguns minutos.';
  if (status >= 500) return 'o Gemini está fora do ar. Tente de novo em alguns minutos.';
  if (/timeout|aborted/i.test(t)) return 'o serviço demorou demais para responder. Tente de novo.';
  return t.slice(0, 200);
}
