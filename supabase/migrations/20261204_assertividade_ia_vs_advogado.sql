-- 04/12 — ÍNDICE DE ASSERTIVIDADE: o diagnóstico documental da IA × o parecer real do advogado
-- (pedido do dono, 03/12: "um percentual de 0 a 100 no painel ADM").
--
-- Cada parecer de escritório lido pelo parecer-pre-leilao-cron passa a gravar, além das lições:
--   · veredito_advogado: favoravel | com_ressalvas | desfavoravel | nao_informado (o que o escritório concluiu);
--   · semaforo_ia: verde | amarelo | vermelho (o nivelRisco do relatório que ele avaliou);
--   · concordancia: 0-100 (quanto do diagnóstico da IA o advogado confirmou: 100 = nada a corrigir);
--   · divergencias: quantas correções relevantes o advogado fez.
--
-- O ÍNDICE (assertividade_ia_juridico) = média, por parecer válido, de
--   50% CONCLUSÃO (o semáforo bate com o veredito: igual 100 · vizinho 50 · oposto 0)
-- + 50% CONTEÚDO (concordancia).
-- Só entra parecer com veredito informado E relatório comparado. Abaixo de 5 pareceres a função
-- devolve o número mas marca `amostra_suficiente = false` — mesmo princípio do documental_distribuicao:
-- um número de amostra pequena não pode se vestir de índice (forma nº 10).
alter table public.parecer_pre_leilao_lido
  add column if not exists veredito_advogado text,
  add column if not exists semaforo_ia text,
  add column if not exists concordancia smallint,
  add column if not exists divergencias smallint,
  add column if not exists resumo_advogado text,
  add column if not exists relatorio_pos_envio boolean;

create or replace function public.assertividade_ia_juridico()
returns jsonb
language plpgsql
stable security definer
set search_path to 'public'
as $function$
declare r jsonb;
begin
  -- Painel do ADM: só admin (ou o service role) lê — o resumo do advogado não é para cliente.
  if coalesce(auth.role(), '') <> 'service_role' and not coalesce(public.is_admin(), false) then
    raise exception 'acesso restrito ao administrador' using errcode = '42501';
  end if;
  with base as (
    select p.email_id, p.imovel_id, p.analise_id, p.lido_em, p.veredito_advogado, p.semaforo_ia,
           p.concordancia, p.divergencias, p.resumo_advogado, p.relatorio_pos_envio,
           case p.semaforo_ia when 'verde' then 0 when 'amarelo' then 1 when 'vermelho' then 2 end as s_ia,
           case p.veredito_advogado when 'favoravel' then 0 when 'com_ressalvas' then 1 when 'desfavoravel' then 2 end as s_adv
      from public.parecer_pre_leilao_lido p
     where p.analise_id is not null and p.concordancia is not null
  ), validos as (
    select b.*,
           case abs(s_ia - s_adv) when 0 then 100 when 1 then 50 else 0 end as nota_conclusao,
           round(0.5 * case abs(s_ia - s_adv) when 0 then 100 when 1 then 50 else 0 end + 0.5 * concordancia)::int as nota
      from base b
     where s_ia is not null and s_adv is not null
  )
  select jsonb_build_object(
    'indice',              (select round(avg(nota))::int from validos),
    'indice_conclusao',    (select round(avg(nota_conclusao))::int from validos),
    'indice_conteudo',     (select round(avg(concordancia))::int from validos),
    'pareceres',           (select count(*) from validos),
    'amostra_suficiente',  (select count(*) >= 5 from validos),
    'conclusao_igual',     (select count(*) filter (where s_ia = s_adv) from validos),
    'ia_mais_otimista',    (select count(*) filter (where s_ia < s_adv) from validos),
    'ia_mais_pessimista',  (select count(*) filter (where s_ia > s_adv) from validos),
    'divergencias_media',  (select round(avg(divergencias), 1) from validos),
    'sem_veredito',        (select count(*) from base where s_adv is null),
    'pendentes_avaliacao', (select count(*) from public.parecer_pre_leilao_lido p
                             where p.motivo in ('ok','sem_licao','sem_relatorio') and p.veredito_advogado is null),
    'ultimos', coalesce((select jsonb_agg(x order by x.lido_em desc) from (
        select v.lido_em, v.imovel_id, i.cidade, i.estado, v.semaforo_ia, v.veredito_advogado,
               v.concordancia, v.divergencias, v.nota, v.resumo_advogado, v.relatorio_pos_envio
          from validos v left join public.imoveis_leilao i on i.id::text = v.imovel_id
         order by v.lido_em desc limit 10) x), '[]'::jsonb)
  ) into r;
  return r;
end;
$function$;

-- Execução aberta por padrão; a função barra quem não é admin (acima).
-- (tirar a execução de anon fica com o dono: o conector trava nesse comando.)
grant execute on function public.assertividade_ia_juridico() to authenticated, service_role;
