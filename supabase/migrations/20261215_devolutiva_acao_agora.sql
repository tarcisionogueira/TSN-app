-- 15/12/2026 (dono: "evitar comunicações desnecessárias"): o resumo das devolutivas do jurídico só vai por e-mail quando há
-- algo a fazer AGORA. `acao_agora` guarda essas ações (vazio = só andamento, sem e-mail) e evita avisar duas vezes a mesma.
alter table public.caso_acompanhamento_analise add column if not exists acao_agora text[] not null default '{}';
comment on column public.caso_acompanhamento_analise.acao_agora is 'Ações concretas e novas da empresa/cliente extraídas da devolutiva; vazio = nada a fazer (não gera e-mail ao dono).';
