-- 10/12 (dono): a IA do WhatsApp completa o PERFIL DO INVESTIDOR pela conversa.
-- perfis.perfil_ia  = o que a conversa trouxe e não tem coluna própria (para quem compra, tipo de cidade,
--                     observação) + `divergencias` (a pessoa disse algo diferente do que marcou na triagem:
--                     a triagem prevalece, a equipe vê a diferença).
-- wa_conversas.dossie = o mesmo dossiê enquanto o contato NÃO está ligado a um perfil; ao ligar, o
--                     respondedor aplica no perfil (só preenche vazio).
alter table public.perfis add column if not exists perfil_ia jsonb;
alter table public.wa_conversas add column if not exists dossie jsonb;
comment on column public.perfis.perfil_ia is 'Dossiê do investidor levantado pela IA na conversa (api/_wa-dossie.js). Triagem prevalece; diferenças em divergencias.';
comment on column public.wa_conversas.dossie is 'Fatos do investidor ditos no WhatsApp antes de o contato ser ligado a um perfil (api/_wa-dossie.js).';
