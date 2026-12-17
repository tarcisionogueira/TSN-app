-- 17/12 — PARECER DO JURÍDICO como 3º relatório na tela de análise (dono: "caso tenha sido enviado ao jurídico, registre
-- também o parecer do jurídico como um terceiro relatório… nem todo relatório que eu solicito ao jurídico está vinculado a
-- uma assessoria"). Junta as duas origens que já existem, por lote:
--   · pré-leilão (Apoio jurídico, sem caso): parecer_pre_leilao_lido + o e-mail do escritório (texto e anexos arquivados);
--   · do caso (assessoria): caso_documentos tipo 'parecer_juridico'.
-- Só a equipe lê (o parecer é interno: o cliente da tela pode não ser quem pediu). Arquivo = caminho no bucket `documentos`
-- (a tela assina, como a Caixa de e-mail já faz).
create or replace function public.pareceres_do_imovel(p_imovel uuid)
returns table(origem text, recebido_em timestamptz, titulo text, veredito text, resumo text, concordancia smallint,
              licoes int, texto text, arquivos jsonb)
language sql
stable
security definer
set search_path to 'public'
as $$
  select 'pre_leilao', e.criado_em, e.assunto, p.veredito_advogado, p.resumo_advogado, p.concordancia, p.licoes,
         left(e.texto, 3000),
         coalesce((select jsonb_agg(jsonb_build_object('nome', a->>'nome', 'arquivo', a->>'arquivo'))
                     from jsonb_array_elements(coalesce(e.anexos, '[]'::jsonb)) a where a->>'arquivo' is not null), '[]'::jsonb)
    from public.parecer_pre_leilao_lido p
    join public.email_caixa e on e.id = p.email_id
   where p.imovel_id = p_imovel::text
     and coalesce(p.veredito_advogado, '') <> 'nao_parecer'
     and p.motivo in ('ok', 'sem_licao')
     and (public.is_admin() or public.is_equipe())
  union all
  select 'caso', d.criado_em, d.titulo, null, d.resumo, null, null, null,
         jsonb_build_array(jsonb_build_object('nome', coalesce(d.nome, d.titulo), 'arquivo', d.storage_path))
    from public.caso_documentos d
    join public.casos c on c.id = d.caso_id
   where c.imovel_id = p_imovel::text
     and d.tipo = 'parecer_juridico' and d.storage_path is not null
     and (public.is_admin() or public.is_equipe())
  order by 2 desc;
$$;

revoke execute on function public.pareceres_do_imovel(uuid) from public, anon;
grant execute on function public.pareceres_do_imovel(uuid) to authenticated;

-- O parecer da Alameda Picasso (08/10, pedido sem caso e fora do fio do app) ficou fora da janela de 60 dias do
-- parecer-pre-leilao-cron sem nunca ter sido lido. 'reler' o devolve à fila (o cron agora lê sem lote e sem relatório).
insert into public.parecer_pre_leilao_lido (email_id, motivo, tentativas, lido_em)
values ('91985785-c9b6-4fd5-87ac-af9b086eac21', 'reler', 0, now())
on conflict (email_id) do nothing;
