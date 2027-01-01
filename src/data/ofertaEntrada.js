// Textos da promoção de R$ 1 usados na página da oferta (Promo.jsx) e na tela de pagamento (Checkout.jsx).
// Lista curta da página do R$ 1. Números arredondados para baixo, contados no acervo ativo em 01/01/2027 (32.582 imóveis, 9.810 veículos, 27 UFs).
export const DESTAQUES_ENTRADA = [
  ['Mais de 30 mil imóveis e 9 mil veículos', 'Leilões de todos os estados do Brasil, reunidos em uma só busca.'],
  ['Quanto o imóvel vale de verdade', '10 análises de mercado por mês, com custos, lucro estimado e até quanto dar de lance.'],
  ['Os riscos antes do lance', '10 análises de documentos por mês: dívidas, penhoras, ocupação e processos, no edital e na matrícula.'],
  ['O carro além da foto', '10 análises de veículos por mês, com condição, tabela FIPE e teto de lance.'],
  ['Acesso direto ao lote', 'Quem é o leiloeiro, o link do lote, o edital e os documentos.'],
  ['Para aprender no caminho', 'Revista nova todo mês, 3 livros digitais e a Calculadora de Arrematação.'],
];

/** "50 vagas neste lote, até 20/01 ou até acabarem." Último dia = a véspera de validade_ate, que é a meia-noite seguinte. Puro. */
export function vagasEPrazo({ validade_ate: fim, lote_vagas: vagas } = {}) {
  if (!fim) return '';
  const ate = new Date(new Date(fim).getTime() - 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  return vagas ? `${vagas} vagas neste lote, até ${ate} ou até acabarem.` : `Até ${ate}.`;
}
