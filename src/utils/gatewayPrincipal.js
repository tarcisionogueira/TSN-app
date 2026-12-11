// GATEWAY PRINCIPAL (11/12, dono: "coloque toda a cobrança pelo Asaas"). A chave mora em
// `config_financeira` (Admin → Financeiro → gateway): linha 'mp' com ativo=false = Mercado Pago
// desligado, e a tela vai direto ao Asaas. Até 11/12 só o checkout de PLANOS lia a chave.
// Não conseguir ler = comportamento de antes (MP primeiro, Asaas de reserva): a venda nunca para.
import { supabase } from './supabase';

export async function mpDesligado() {
  const { data, error } = await supabase.from('config_financeira').select('gateway,ativo');
  if (error) { console.warn('[gatewayPrincipal] chave ilegível, mantendo MP primeiro:', error.message); return false; }
  return data?.find(r => r.gateway === 'mp')?.ativo === false;
}
