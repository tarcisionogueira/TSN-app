-- Atalhos da tela de Atendimento (links de venda): quanto cada um é usado pela equipe (10/12, dono).
-- "Quanto mais usado, mais sobe na lista." A equipe lê a contagem (RLS por papel) e soma pela
-- função, que confere o papel de quem chama — ninguém de fora da equipe mexe no ranking.
create table if not exists public.atendimento_atalhos_uso (
  chave      text primary key,          -- ex.: link:plano:top2, link:curso:<id>, link:ebook:<id>
  usos       integer not null default 0,
  ultimo_em  timestamptz
);
alter table public.atendimento_atalhos_uso enable row level security;
comment on table public.atendimento_atalhos_uso is 'Uso dos atalhos (links de venda) na tela de Atendimento; ordena a lista pelos mais usados.';

create policy atendimento_atalhos_uso_equipe_le on public.atendimento_atalhos_uso
  for select to authenticated using (public.app_role() in ('admin', 'analista', 'consultor', 'advogado'));

create or replace function public.atendimento_atalho_usado(p_chave text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if public.app_role() not in ('admin', 'analista', 'consultor', 'advogado') then
    raise exception 'apenas equipe';
  end if;
  if p_chave is null or length(p_chave) > 120 or p_chave !~ '^link:[a-z]+(:[A-Za-z0-9_-]+)?$' then
    raise exception 'chave inválida';
  end if;
  insert into public.atendimento_atalhos_uso (chave, usos, ultimo_em) values (p_chave, 1, now())
  on conflict (chave) do update set usos = atendimento_atalhos_uso.usos + 1, ultimo_em = now()
  returning usos into n;
  return n;
end $$;
revoke all on function public.atendimento_atalho_usado(text) from public, anon;
grant execute on function public.atendimento_atalho_usado(text) to authenticated;
