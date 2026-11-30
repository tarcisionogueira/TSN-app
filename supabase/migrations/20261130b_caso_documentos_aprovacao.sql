-- 30/11 (dono, logo após a distribuição automática): "os documentos devem ser aprovados para ficar disponível ao
-- cliente". A equipe aprova cada documento na tela do caso (DocumentosCaso.jsx → api/caso-documentos.js); só então
-- caso_documentos_distribuir() o leva à área do cliente arrematante.
alter table public.caso_documentos add column if not exists aprovado_em timestamptz;
alter table public.caso_documentos add column if not exists aprovado_por uuid;
comment on column public.caso_documentos.aprovado_em is 'Equipe aprovou o documento para o cliente ver. Sem isto caso_documentos_distribuir() não leva o documento à área do cliente.';

-- Os 65 distribuídos mais cedo sem aprovação saem da área do cliente (só as linhas criadas pela distribuição; o
-- arquivo e a classificação em caso_documentos ficam).
delete from public.imovel_anexos where tipo = 'documento_caso' and origem_url like 'caso_documento:%' and role_criador = 'sistema';

create or replace function public.caso_documentos_distribuir(p_limite int default 300)
returns table (caso_id uuid, distribuidos int)
language sql
security definer
set search_path = public
as $$
  with cand as (
    select d.id, d.caso_id, d.nome, d.titulo, d.resumo, d.storage_path, d.tipo as tipo_ia, c.imovel_id::uuid as imovel_id
      from public.caso_documentos d
      join public.casos c on c.id = d.caso_id
     where d.grupo = 'arrematacao'
       and d.aprovado_em is not null
       and c.imovel_id is not null
       and (exists (select 1 from public.arrematados a
                     where a.imovel_id = c.imovel_id::text and a.user_id::text = c.cliente_id::text)
         or exists (select 1 from public.arrematacoes a
                     where a.arrematante_id::text = c.cliente_id::text and a.imovel_id::text = c.imovel_id::text))
       and not exists (select 1 from public.imovel_anexos x
                        where x.imovel_id::text = c.imovel_id::text
                          and (x.origem_url = 'caso_documento:' || d.id or x.storage_path = d.storage_path))
     order by d.criado_em
     limit greatest(1, least(coalesce(p_limite, 300), 1000))
  ), ins as (
    insert into public.imovel_anexos (imovel_id, tipo, nome, storage_path, descricao, origem_url, role_criador, arrematado)
    select imovel_id, 'documento_caso', left(coalesce(nullif(titulo, ''), nome), 300), storage_path,
           nullif(concat_ws(' · ', tipo_ia, resumo), ''), 'caso_documento:' || id, 'sistema', true
      from cand
    returning origem_url
  )
  select c.caso_id, count(*)::int
    from ins join cand c on ins.origem_url = 'caso_documento:' || c.id
   group by c.caso_id;
$$;
revoke all on function public.caso_documentos_distribuir(int) from public, anon, authenticated;
grant execute on function public.caso_documentos_distribuir(int) to service_role;
