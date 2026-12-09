// Quem pode ASSISTIR um curso inteiro — regra única para a página de venda (/p/curso/:id) e para o
// player (/membros/curso/:id). As duas telas agora redirecionam uma para a outra (09/12, pedido do
// dono): quem já tem acesso vai direto assistir, quem não tem cai na página de venda. Se cada tela
// decidisse por uma lista diferente, uma mandaria para a outra e a outra devolveria (laço). Até
// 09/12 a de venda não conhecia `consultor`, `planos_gratis` nem `gratuito`, que o player já aceitava.
//
// Isto é só PORTA DE TELA. Quem entrega o vídeo é a RPC `aula_video`, que confere no servidor.

// Investidor Pro (top2) NÃO entra aqui: curso pago tem desconto para ele, não gratuidade (dono, 13/09).
export const PLANOS_ACESSO_TOTAL_CURSO = ['assessorado', 'clube', 'analista', 'consultor', 'advogado', 'admin'];

export function temAcessoAoCurso({ role, comprouAvulso = false, curso = null }) {
  if (curso?.gratuito) return true;
  if (comprouAvulso) return true;
  if (role && PLANOS_ACESSO_TOTAL_CURSO.includes(role)) return true;
  const gratis = Array.isArray(curso?.planos_gratis) ? curso.planos_gratis : [];
  if (role && (gratis.includes(role) || (role === 'top2' && gratis.includes('top2_anual')))) return true;
  return false;
}
