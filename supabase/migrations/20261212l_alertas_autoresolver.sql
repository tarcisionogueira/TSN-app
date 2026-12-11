-- CENTRAL DE ALERTAS: RESOLVE SOZINHA (11/12, dono): "casos críticos como parada total ou falha devem vir para mim pelo
-- aplicativo de comunicação interna sem usar o WhatsApp… as comunicações de falhas também podem ser centralizadas por
-- lá e, ao resolver, dar como resolvido/finalizado automaticamente."
--
-- Dois caminhos de "resolvido" sem clique:
--   1) quem DETECTA confirma que passou: `alerta_resolver_chave(chave, motivo)` — a checagem que acusou o problema, ao
--      rodar de novo e ver tudo ok, fecha a mesma chave (ex.: item do health-check, fonte do monitor);
--   2) silêncio prolongado: `alertas_autoresolver()` fecha o que parou de acontecer — erro de rota sem repetir há 24 h
--      e qualquer outro alerta sem nova ocorrência há 72 h. Roda no health-check (2x/dia).
-- `resolucao` diz COMO fechou (texto), `resolvido_por` nulo = automático. Se o problema voltar, `alerta_registrar`
-- já reabre a mesma linha (zera resolvido_em) — nada se perde.

alter table public.alertas_central add column if not exists resolucao text;

create or replace function public.alerta_resolver_chave(p_chave text, p_motivo text default 'a checagem voltou a passar')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare r alertas_central;
begin
  update alertas_central
     set resolvido_em = now(), resolvido_por = null, resolucao = left(coalesce(p_motivo, 'automático'), 300)
   where chave = left(p_chave, 200) and resolvido_em is null
  returning * into r;
  if r.id is null then return jsonb_build_object('resolvido', false); end if;
  return jsonb_build_object('resolvido', true, 'id', r.id, 'nivel', r.nivel, 'titulo', r.titulo);
end $$;

create or replace function public.alertas_autoresolver()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v jsonb;
begin
  with fechados as (
    update alertas_central
       set resolvido_em = now(), resolvido_por = null,
           resolucao = case when origem = 'erro_rota' then 'sem repetir há 24 h' else 'sem nova ocorrência há 72 h' end
     where resolvido_em is null
       and ((origem = 'erro_rota' and ultima_em < now() - interval '24 hours')
         or (origem <> 'erro_rota' and ultima_em < now() - interval '72 hours'))
    returning id, nivel, titulo
  )
  select jsonb_build_object('fechados', count(*), 'criticos', coalesce(jsonb_agg(titulo) filter (where nivel = 'critico'), '[]'::jsonb))
    into v from fechados;
  return v;
end $$;

-- A central de abertos/resolvidos lida pela tela já é a mesma; quem resolve à mão continua sendo só o dono.
revoke all on function public.alerta_resolver_chave(text, text) from public, anon, authenticated;
revoke all on function public.alertas_autoresolver() from public, anon, authenticated;
