-- FILA DO ATENDIMENTO COMO O WHATSAPP (14/12, dono: "organização de quem está conversando com mensagem recente para
-- subir… da forma como está fica desorganizado e difícil de localizar com quem estou conversando e quem não está
-- respondendo"). A fila ordenava por status e data de ABERTURA. Esta função dá, por chamado, a última mensagem (quando,
-- quem e um trecho) para a tela ordenar pela conversa mais recente e mostrar quem espera resposta.
-- SECURITY INVOKER: a RLS de chamados_mensagens decide o que cada um vê (mesma regra da tela).
create index if not exists idx_chamados_mensagens_chamado_criado on public.chamados_mensagens (chamado_id, criado_em desc);

create or replace function public.chamados_ultima_mensagem(p_ids uuid[])
returns table (chamado_id uuid, ultima_em timestamptz, autor_tipo text, trecho text)
language sql stable security invoker set search_path = public as $$
  select distinct on (m.chamado_id) m.chamado_id, m.criado_em, m.autor_tipo,
         left(regexp_replace(coalesce(m.conteudo, ''), '\s+', ' ', 'g'), 90)
    from public.chamados_mensagens m
   where m.chamado_id = any(p_ids)
   order by m.chamado_id, m.criado_em desc;
$$;
grant execute on function public.chamados_ultima_mensagem(uuid[]) to authenticated;
