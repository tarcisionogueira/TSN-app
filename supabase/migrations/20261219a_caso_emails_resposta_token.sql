-- #414 (19/12): resposta do leiloeiro ao e-mail "Contato" (enviar-email-caso, destino leiloeiro) não virava
-- documento do lote — o token do reply-to pessoal (tarcisio+<token>@) só existia em email_caixa, que não tem
-- imovel_id. Guardar o token na auditoria do envio liga a resposta ao lote.
alter table public.caso_emails_enviados add column if not exists resposta_token text;
create index if not exists caso_emails_enviados_resposta_token_idx
  on public.caso_emails_enviados (resposta_token) where resposta_token is not null;
