-- 26/12 (dono): menos aviso no celular. Crítico avisa UMA vez por ocorrência (antes, a cada 12 h enquanto durasse); entre 22h e 7h
-- só o urgente (pagamento, cliente travado). O que ficou calado sai em alertas_pendentes_aviso(), chamada pelo health-check das 7h.
alter table public.alertas_central add column if not exists aberto_em timestamptz; -- início da ocorrência atual; nulo = primeira_em

create or replace function public.alerta_pode_avisar(a public.alertas_central)
returns boolean language sql stable set search_path to 'public' as $$
  select a.nivel = 'critico' and a.resolvido_em is null
     -- ainda não avisado NESTA ocorrência; se fechar e reabrir em seguida, espera 12 h do último aviso
     and (a.emailado_em is null
          or (a.emailado_em < coalesce(a.aberto_em, a.primeira_em) and a.emailado_em < now() - interval '12 hours'))
     and (extract(hour from now() at time zone 'America/Sao_Paulo') between 7 and 21
          or a.origem = 'erro_rota' -- crítico de rota só existe para dinheiro (ROTA_CRITICA em api/_alertas.js)
          or a.chave in ('ia:atendimento-fora', 'whatsapp:evolution')
          or a.chave ~ '^health:(Pagamentos|Cliente|Banco Inter) ');
$$;

create or replace function public.alerta_registrar(p_chave text, p_origem text, p_nivel text, p_titulo text, p_detalhe text default null, p_link text default null)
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
    resumido_em  = case when alertas_central.resolvido_em is not null then null else alertas_central.resumido_em end,
    aberto_em    = case when alertas_central.resolvido_em is not null then now() else alertas_central.aberto_em end,
    resolvido_em = null, resolvido_por = null
  returning * into r;
  if alerta_pode_avisar(r) then
    update alertas_central set emailado_em = now() where id = r.id;
    emailar := true;
  end if;
  return jsonb_build_object('id', r.id, 'ocorrencias', r.ocorrencias, 'emailar', emailar);
end $$;

-- Sem security definer: quem não é o servidor esbarra na RLS da tabela.
create or replace function public.alertas_pendentes_aviso()
returns setof public.alertas_central language sql set search_path to 'public' as $$
  update alertas_central a set emailado_em = now() where alerta_pode_avisar(a) returning a.*;
$$;
