// GATEWAY PRINCIPAL (11/12, dono). A chave mora em `config_financeira` (Admin → Financeiro →
// gateway). Linha 'mp' com ativo=false = ASAAS PRIMEIRO e Mercado Pago de RESERVA: o MP não é
// desligado (há cobranças e fluxo vivos lá), só passa a ser tentado depois. Planos (Checkout.jsx)
// e produtos (ProdutoPublico.jsx) leem esta chave.
//
// Lida pela RPC gateway_principal() (bug bounty 11/12): `config_financeira` só abre para admin, e a
// leitura direta da tabela vinha VAZIA SEM ERRO para todo cliente — o "Asaas primeiro" valia só para o
// dono. Não conseguir ler = ordem de antes (MP primeiro, Asaas de reserva): a venda nunca para.
import { supabase } from './supabase';

let cache = null;

/** true = Asaas é o principal (o nome antigo da chave diz "MP desligado"). */
export async function mpDesligado() {
  if (cache) return cache;
  const { data, error } = await supabase.rpc('gateway_principal');
  if (error || (data !== 'asaas' && data !== 'mp')) {
    console.warn('[gatewayPrincipal] chave ilegível, mantendo MP primeiro:', error?.message || data);
    return false;
  }
  cache = data === 'asaas';
  return cache;
}
