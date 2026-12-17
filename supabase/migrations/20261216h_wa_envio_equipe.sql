-- 16/12 (dono): FILA DE MENSAGENS DA EQUIPE PELO WHATSAPP.
-- A tela de Atendimento envia com a sessão de quem está logado. Para a equipe (ou a sessão do Claude, a pedido do
-- dono) mandar mensagem sem abrir a tela, o pedido entra aqui e o relatorio-fila-cron (5 em 5 min) entrega pela MESMA
-- porta da tela (api/_wa-envio-equipe.js): sem duplicar, respeitando a janela de 24 h e o opt-out, pausando a IA.
-- Só o servidor lê/escreve: RLS ligada e sem política; as funções são SECURITY DEFINER e fechadas para anon/authenticated.

create table if not exists public.wa_envio_equipe (
  id bigserial primary key,
  chamado_id uuid not null references public.chamados(id),
  mensagem_id uuid not null references public.chamados_mensagens(id),
  pedir_ligacao boolean not null default false,
  pedido_por uuid references public.perfis(id),
  status text not null default 'pendente' check (status in ('pendente', 'enviando', 'enviado', 'falhou')),
  tentativas int not null default 0,
  wamid text,
  ligacao text,
  erro text,
  criado_em timestamptz not null default now(),
  pego_em timestamptz,
  enviado_em timestamptz
);
create unique index if not exists wa_envio_equipe_mensagem_uk on public.wa_envio_equipe (mensagem_id);
create index if not exists wa_envio_equipe_pendente_ix on public.wa_envio_equipe (criado_em) where status in ('pendente', 'enviando');
alter table public.wa_envio_equipe enable row level security;

-- Pedir: grava a mensagem no chamado como 'atendente' (aparece na tela como fala da equipe) e o item na fila, juntos.
create or replace function public.wa_envio_equipe_pedir(p_chamado uuid, p_texto text, p_autor uuid, p_pedir_ligacao boolean default false)
returns bigint
language plpgsql security definer set search_path = public as $$
declare v_msg uuid; v_id bigint; v_nome text;
begin
  if coalesce(btrim(p_texto), '') = '' then raise exception 'texto vazio'; end if;
  if not exists (select 1 from wa_conversas where chamado_id = p_chamado) then raise exception 'chamado sem conversa de WhatsApp'; end if;
  select nome into v_nome from perfis where id = p_autor and role in ('admin', 'analista', 'advogado', 'consultor');
  if v_nome is null then raise exception 'autor precisa ser da equipe'; end if;
  insert into chamados_mensagens (chamado_id, autor_id, autor_nome, autor_tipo, conteudo, canal, anexos)
    values (p_chamado, p_autor, v_nome, 'atendente', btrim(p_texto), 'whatsapp', '[]'::jsonb) returning id into v_msg;
  insert into wa_envio_equipe (chamado_id, mensagem_id, pedir_ligacao, pedido_por)
    values (p_chamado, v_msg, coalesce(p_pedir_ligacao, false), p_autor) returning id into v_id;
  return v_id;
end $$;

-- Pegar: reivindica até p_limite itens (pendentes, ou 'enviando' esquecidos há 10 min), sem dois crons pegarem o mesmo.
create or replace function public.wa_envio_equipe_pegar(p_limite int default 5)
returns setof public.wa_envio_equipe
language sql security definer set search_path = public as $$
  update wa_envio_equipe w set status = 'enviando', pego_em = now(), tentativas = w.tentativas + 1
   where w.id in (select id from wa_envio_equipe
                   where (status = 'pendente' or (status = 'enviando' and pego_em < now() - interval '10 minutes'))
                     and tentativas < 4
                   order by criado_em limit greatest(1, least(p_limite, 20)) for update skip locked)
  returning w.*;
$$;

revoke all on function public.wa_envio_equipe_pedir(uuid, text, uuid, boolean) from public, anon, authenticated;
revoke all on function public.wa_envio_equipe_pegar(int) from public, anon, authenticated;
grant execute on function public.wa_envio_equipe_pedir(uuid, text, uuid, boolean) to service_role;
grant execute on function public.wa_envio_equipe_pegar(int) to service_role;
