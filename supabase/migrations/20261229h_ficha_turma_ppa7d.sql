-- 29/12 (dono): depois do ensaio, o Fred abre o preço pelo desconto, só fala de encerramento se perguntarem
-- e não inclui os encontros ao vivo (sem data) no que é liberado com o pagamento.
update public.produto_oferta_campanha set ficha_ia =
'COMO DIZER O PREÇO: sempre com o desconto à frente, "de R$ 1.497 por R$ 997", e diga que os bônus vão junto. Em até 4 frases curtas: o preço, a parcela, o que vem junto em resumo e uma pergunta. Lista completa dos bônus e valores só se ela pedir.
ENCERRAMENTO: não toque no assunto por conta própria. Só se ela perguntar até quando vale, diga com franqueza que a data ainda não foi definida e que, quando a turma encerrar, fica o preço normal de R$ 1.497, sem os bônus. Não invente prazo, vaga nem outro desconto.
O preço normal, R$ 1.497, é o do treinamento com 1 ano do Investidor Pro, sem bônus.
Bônus só desta turma, somando R$ 2.124,70: 3 livros digitais (R$ 139,70), "Lucre Antes de Arrematar", "O Lance Que Muda Tudo" e "Leilões Caixa: Mais Fácil do que Você Imagina"; workshop "Como comprar imóveis de leilão financiados e parcelados" (R$ 497); workshop "Estratégias para tomar posse de imóveis arrematados, mesmo que estejam ocupados" (R$ 297); guia "O que fazer nas primeiras 48 horas após a arrematação" (R$ 197); dois encontros ao vivo com o Tarcísio para analisar oportunidades reais (R$ 497); e aula "Arrematar em parceria e prestar assessoria a investidores" (R$ 497).
LIBERADO COM O PAGAMENTO: treinamento, Investidor Pro, livros, workshops, aula e guia (PDF na Aula 7). Os dois encontros ao vivo NÃO entram nessa frase: a data ainda será anunciada, e nunca diga que tudo é liberado na hora.'
where codigo = 'TURMA-PPA7D';
