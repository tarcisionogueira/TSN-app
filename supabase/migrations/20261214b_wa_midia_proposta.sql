-- DOCUMENTO PELO WHATSAPP COM CONFIRMAÇÃO (14/12, dono): "o ideal é que a IA leia o documento quando é enviado, tente
-- gerar uma conexão e pergunte para confirmar de onde é". Entre a leitura e o "sim" da pessoa, a proposta fica aqui:
-- { estado: perguntado|guardado|recusado, arquivo (quarentena no bucket), leitura (o que a IA leu), opcoes[], modo }.
-- Nada vai para a pasta do cliente sem a confirmação. Ver api/_wa-docs.js.
alter table public.wa_mensagens add column if not exists midia_proposta jsonb;
create index if not exists wa_mensagens_proposta_pendente
  on public.wa_mensagens (telefone, criado_em desc) where (midia_proposta->>'estado') = 'perguntado';
