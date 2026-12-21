-- 21/12 (dono): perfil do WhatsApp com "Deus", "família", pontuação... a IA chamava a pessoa assim.
-- Agora a IA pergunta no começo como ela prefere ser chamada e o nome que ELA pediu fica aqui; vence o do perfil
-- em toda mensagem (IA, lembrete da palestra, link da sala, convite do grupo, despedida).
alter table public.wa_conversas add column if not exists nome_tratamento text;
comment on column public.wa_conversas.nome_tratamento is 'Como a pessoa pediu para ser chamada na conversa (IA grava pelo [[DOSSIE: chamar=...]]). Vence wa_conversas.nome (nome do perfil do WhatsApp).';
