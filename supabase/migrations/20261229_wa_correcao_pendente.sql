-- Correção de uma mensagem errada do Fred quando a janela de 24 h já fechou (29/12, dono): o texto aprovado sai UMA vez, no começo da
-- próxima resposta à pessoa, e a coluna volta a nulo. Lida e limpa por api/_wa-correcao.js.
alter table public.wa_conversas add column if not exists correcao_pendente text;
comment on column public.wa_conversas.correcao_pendente is 'Texto aprovado pelo dono, enviado uma única vez no começo da próxima resposta à pessoa. Nulo = nada a corrigir.';
