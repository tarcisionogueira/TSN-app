// Página de VENDA dos cursos (09/12, pedido do dono: "essa página precisa melhorar e muito").
// O cadastro do curso (cursos_admin) guarda título, preço, descrição curta e aulas; o texto de
// venda mais longo mora aqui, por id do curso. Curso sem entrada aqui continua com a página simples.
//
// Regra de conteúdo: só fato conhecido. Nada de depoimento, número de aluno, garantia ou resultado
// que não tenha fonte — promessa inventada numa página de venda vira problema com o cliente.

export const LP_CURSOS = {
  // PPA7D — Pronto para Arrematar em 7 Dias
  '76a935f1-6a1c-4d87-bc20-33b1699db330': {
    capa: '/capa-curso-ppa7d.jpg',
    selo: 'Treinamento + sistema',
    promessa: 'Aprenda a encontrar, analisar e definir o lance máximo de um imóvel de leilão em 7 dias, com a IA do BidPro ao seu lado.',
    apoio: 'Aulas curtas, uma por dia, com o método que eu uso nas minhas operações. E 90 dias do BidPro Investidor Pro para aplicar enquanto aprende.',
    aprende: [
      { t: 'O que importa antes de arrematar', d: 'As informações e decisões que fazem parte de uma preparação bem feita, antes do primeiro lance.' },
      { t: 'Separar oportunidade de armadilha', d: 'As três análises que eu faço em todo imóvel (mercadológica, técnica e jurídica) para descartar rápido o que não serve.' },
      { t: 'Definir o seu lance máximo', d: 'Como somar os custos da operação e chegar ao valor até onde vale ir sem comprometer o lucro.' },
      { t: 'Analisar mais em menos tempo com IA', d: 'Como usar o BidPro para buscar, comparar e analisar imóveis de leilão em minutos.' },
    ],
    inclui: [
      { t: 'Treinamento Pronto para Arrematar em 7 Dias', d: 'Aulas gravadas na área de membros do BidPro, para assistir no seu ritmo.' },
      { t: '90 dias do BidPro Investidor Pro', d: 'Relatórios mercadológico e jurídico de cada imóvel e buscas salvas que avisam quando aparece lote no seu perfil.' },
      { t: 'Dossiê de Arrematação', d: 'Um roteiro para organizar cada operação, do edital ao pós-arrematação.', soComDossie: true },
    ],
    paraQuem: [
      'Empresário ou profissional liberal que quer investir com margem na entrada, sem largar a profissão.',
      'Quem tem capital disponível e quer comprar imóvel abaixo do mercado com critério.',
      'Quem já olhou editais e ficou inseguro com débitos, ocupação e documentação.',
    ],
    naoE: 'Não é para quem procura dinheiro fácil ou quer especular sem analisar. Leilão dá lucro na compra, e isso exige análise antes do lance.',
    autor: {
      nome: 'Tarcísio Nogueira',
      cargo: 'Engenheiro civil · fundador do BidPro Brasil',
      texto: 'Atuo em leilões de imóveis desde 2018. Já participei de mais de 300 operações originadas em leilão, que somam mais de R$ 75 milhões. Combino três análises (mercadológica, técnica e jurídica) para avaliar cada imóvel antes do lance, e criei o BidPro para fazer esse trabalho com mais velocidade usando inteligência artificial.',
      numeros: [['+8 anos', 'em leilões'], ['+300', 'operações'], ['+R$ 75 mi', 'em leilões']],
    },
    faq: [
      ['Preciso ser advogado ou ter experiência com leilão?', 'Não. O treinamento parte do começo e mostra o que analisar e em que ordem. Os relatórios do BidPro ajudam a ler a parte jurídica do edital e da matrícula.'],
      ['Como recebo o acesso?', 'As aulas ficam na área de membros do BidPro. No cartão, o acesso é liberado na hora; no boleto, assim que o banco compensar (1 a 3 dias úteis).'],
      ['Posso parcelar?', 'Sim, no cartão de crédito. As opções e o valor de cada parcela aparecem na caixa de compra, antes de você pagar.'],
      ['Já tenho conta no BidPro. Preciso criar outra?', 'Não. Entre com a sua conta e compre por ela; o curso aparece na sua área de membros.'],
    ],
  },
};

export function lpDoCurso(id) {
  return LP_CURSOS[id] || null;
}
