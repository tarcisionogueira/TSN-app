-- #655 (14/12): oportunidades_proposta (/minha-rede, equipe) levava ~3,5 s e estourou os 8 s do authenticated em 11/12:
-- lia os ~41 mil lotes ativos para achar ~1.800 "sem lance". Índice parcial: 64 ms. Criado com CONCURRENTLY no banco
-- (rode fora de transação ao recriar).
create index concurrently if not exists imoveis_leilao_sem_lance_ativo_idx
  on public.imoveis_leilao (estado) where ativo and resultado_leilao = 'sem_lance';
