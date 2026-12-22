// LINKS DE VENDA DO PARCEIRO (22/12, dono): todo produto tem DOIS links com o código dele.
//   pagina   → página de venda (apresenta o produto inteiro e leva ao pagamento)
// Sem `#`: `/p/...` passa pelo og-share, que mostra nome e capa no WhatsApp e redireciona levando a query.
//   checkout → direto na tela de pagamento (`?checkout=1`, lido em ProdutoPublico.jsx)
import { supabase } from './supabase';

export function linkVenda(tipo, id, codigo, destino = 'pagina', origem = window.location.origin) {
  const q = [codigo && `ref=${encodeURIComponent(codigo)}`, destino === 'checkout' && 'checkout=1'].filter(Boolean).join('&');
  return `${origem}/p/${tipo}/${id}${q ? `?${q}` : ''}`;
}

// Lê (ou gera) o código. LANÇA quando não há código: link sem `ref` venderia sem comissão e sem ninguém saber.
// Suporte: usa o código do usuário VISTO e nunca gera (seria escrita como admin).
export async function obterCodigoIndicacao(userId, alvoId = userId) {
  const ler = async () => {
    const { data, error } = await supabase.from('perfis').select('codigo_indicacao').eq('id', alvoId).maybeSingle();
    if (error) throw new Error(error.message);
    return data?.codigo_indicacao || '';
  };
  let codigo = await ler();
  if (!codigo && alvoId === userId) {
    const { error } = await supabase.rpc('gerar_codigo_indicacao', { p_id: userId });
    if (error) throw new Error(error.message);
    codigo = await ler();
  }
  if (!codigo) throw new Error('sem codigo de indicacao');
  return codigo;
}

export async function copiarTexto(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch { /* área de transferência bloqueada: mostra o link */ }
  window.prompt('Copie o link:', texto);
  return false;
}
