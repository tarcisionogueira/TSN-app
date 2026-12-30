// POSSE DE CURSO — a mesma régua para a tela do curso e para a Área de Membros (19/12, arena).
// Antes cada tela tinha a sua: a Área de Membros achava que só assessorado/clube/admin assistiam,
// e a tela do curso liberava também analista/consultor/advogado e o `planos_gratis` do cadastro.
//
// Investidor Pro (top2) NÃO entra em PLANOS_PAGOS: curso pago tem desconto (não gratuidade
// automática) para ele — pedido do dono, 13/09. Pode ganhar um curso específico pelo
// `planos_gratis` do cadastro, ou comprando avulso.
export const PLANOS_PAGOS = ['assessorado', 'clube', 'analista', 'consultor', 'advogado', 'admin'];

// Liberado sem compra: curso gratuito, plano pago/equipe ou "grátis para esta classe" no cadastro.
export function cursoLiberadoPorPlano(curso, plano) {
  if (curso?.gratuito || !(Number(curso?.preco) > 0)) return true;
  if (PLANOS_PAGOS.includes(plano)) return true;
  const pg = Array.isArray(curso?.planos_gratis) ? curso.planos_gratis : [];
  return pg.includes(plano) || (plano === 'top2' && pg.includes('top2_anual'));
}

// eBook: a mesma régua da EbookPage — aqui o Investidor Pro (top2) lê o acervo, menos o material vendido só avulso
// (colecao 'avulso', 29/12: o guia das 48 horas é bônus da turma, não do plano). Espelha `ebook_tem_acesso` do banco.
// 'bonus' (30/12): e-book que só acompanha um workshop. Não é vendido sozinho, então sai de toda vitrine (`soBonus`).
export const FORA_DO_PRO = ['avulso', 'bonus'];
export const soBonus = (p) => p?.colecao === 'bonus';
export function ebookLiberadoPorPlano(ebook, plano) {
  if (!(Number(ebook?.preco) > 0)) return true;
  if ((plano === 'top2' && !FORA_DO_PRO.includes(ebook?.colecao)) || PLANOS_PAGOS.includes(plano)) return true;
  return Array.isArray(ebook?.planos_gratis) && ebook.planos_gratis.includes(plano);
}
