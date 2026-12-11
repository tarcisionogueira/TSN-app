// GATEWAY PRINCIPAL (11/12, dono). A chave mora em `config_financeira` (Admin → Financeiro →
// gateway). Linha 'mp' com ativo=false = ASAAS PRIMEIRO e Mercado Pago de RESERVA: o MP não é
// desligado (há cobranças e fluxo vivos lá), só passa a ser tentado depois. Planos (Checkout.jsx)
// e produtos (ProdutoPublico.jsx) leem esta chave.
// Não conseguir ler = ordem de antes (MP primeiro, Asaas de reserva): a venda nunca para.
import { supabase } from './supabase';

/** true = Asaas é o principal (o nome antigo da chave diz "MP desligado"). */
export async function mpDesligado() {
  const { data, error } = await supabase.from('config_financeira').select('gateway,ativo');
  if (error) { console.warn('[gatewayPrincipal] chave ilegível, mantendo MP primeiro:', error.message); return false; }
  return data?.find(r => r.gateway === 'mp')?.ativo === false;
}
