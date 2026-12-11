-- CENTRAL DE ALERTAS (10/12, dono: "muitos e-mails de alerta… poderiam ser concentrados em um campo específico do
-- sistema ou compilados em um único e-mail para não desperdiçar cota"). Todo alerta interno (erro de rota, falha
-- de scraper, fontes, aviso de parcela…) vira UMA linha aqui, deduplicada pela `chave`: o mesmo problema repetido
-- soma `ocorrencias` em vez de mandar outro e-mail. O e-mail passa a ser o RESUMO do health-check (no máx. 2/dia)
-- e só `critico` (dinheiro/pagamento) sai na hora — e no máx. 1x a cada 12 h por chave.
create table if not exists public.alertas_central (
  id            bigserial primary key,
  chave         text not null unique,
  origem        text not null,                       -- erro_rota · scraper · fontes · parcela · …
  nivel         text not null check (nivel in ('critico', 'agir', 'saber')),
  titulo        text not null,
  detalhe       text,
  link          text,
  ocorrencias   int not null default 1,
  primeira_em   timestamptz not null default now(),
  ultima_em     timestamptz not null default now(),
  resolvido_em  timestamptz,
  resolvido_por uuid,
  emailado_em   timestamptz,                         -- último e-mail imediato (só crítico)
  resumido_em   timestamptz                          -- entrou no resumo por e-mail
);
create index if not exists alertas_central_abertos on public.alertas_central (ultima_em desc) where resolvido_em is null;
alter table public.alertas_central enable row level security;
create policy alertas_central_dono_le on public.alertas_central for select to authenticated using (public.eh_funcao('admin'));

-- Registra (ou soma) um alerta. Reabre se estava resolvido. Devolve se o chamador deve mandar e-mail AGORA.
create or replace function public.alerta_registrar(p_chave text, p_origem text, p_nivel text, p_titulo text,
                                                   p_detalhe text default null, p_link text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare r alertas_central; emailar boolean := false;
begin
  insert into alertas_central (chave, origem, nivel, titulo, detalhe, link)
  values (left(p_chave, 200), left(p_origem, 40), p_nivel, left(p_titulo, 200), left(p_detalhe, 4000), left(p_link, 500))
  on conflict (chave) do update set
    ocorrencias  = alertas_central.ocorrencias + 1,
    ultima_em    = now(),
    nivel        = excluded.nivel,
    titulo       = excluded.titulo,
    detalhe      = coalesce(excluded.detalhe, alertas_central.detalhe),
    link         = coalesce(excluded.link, alertas_central.link),
    -- reabriu: volta a entrar no próximo resumo
    resumido_em  = case when alertas_central.resolvido_em is not null then null else alertas_central.resumido_em end,
    resolvido_em = null, resolvido_por = null
  returning * into r;
  if r.nivel = 'critico' and (r.emailado_em is null or r.emailado_em < now() - interval '12 hours') then
    update alertas_central set emailado_em = now() where id = r.id;
    emailar := true;
  end if;
  return jsonb_build_object('id', r.id, 'ocorrencias', r.ocorrencias, 'emailar', emailar);
end $$;
revoke execute on function public.alerta_registrar(text, text, text, text, text, text) from public, anon, authenticated;

-- Para o resumo: abertos que mudaram desde o último resumo (novos, reabertos ou repetidos).
create or replace function public.alertas_para_resumo(p_limite int default 40)
returns setof public.alertas_central language sql stable security definer set search_path to 'public' as $$
  select * from alertas_central
   where resolvido_em is null and (resumido_em is null or ultima_em > resumido_em)
   order by case nivel when 'critico' then 0 when 'agir' then 1 else 2 end, ultima_em desc
   limit greatest(1, least(p_limite, 200));
$$;
revoke execute on function public.alertas_para_resumo(int) from public, anon, authenticated;

create or replace function public.alertas_marcar_resumidos(p_ids bigint[])
returns int language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  update alertas_central set resumido_em = now() where id = any(p_ids);
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.alertas_marcar_resumidos(bigint[]) from public, anon, authenticated;

-- Tela (dono): resolver / reabrir.
create or replace function public.alerta_resolver(p_id bigint, p_resolvido boolean default true)
returns int language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  if not public.eh_funcao('admin') then raise exception 'Apenas o dono do sistema'; end if;
  update alertas_central set resolvido_em = case when p_resolvido then now() end,
                             resolvido_por = case when p_resolvido then auth.uid() end
   where id = p_id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.alerta_resolver(bigint, boolean) from public, anon;
grant execute on function public.alerta_resolver(bigint, boolean) to authenticated;
