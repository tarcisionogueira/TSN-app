-- 09/12 — anexos_expirados: MESMA regra, outro caminho (13–28 s → ~2 s por chamada).
--
-- A limpeza noturna (api/limpar-documentos-cron.js) chama esta RPC em laço, até 500 por vez.
-- A versão anterior avaliava a regra com 5 subconsultas por anexo, montava um hash de TODO o
-- documento_espelho cruzado com imoveis_leilao (seq scan de 270 MB) e checava os caminhos
-- compartilhados linha a linha — caminho com 87 cópias no espelho custava 87 consultas, para
-- cada um dos anexos que o repetem. Medido em 09/12: 6 chamadas de 13–28 s por noite.
--
-- Agora, em três estágios:
--   c         — 1 junção com imoveis_leilao (pela PK) e a regra em camadas num CASE só;
--   p         — os caminhos DISTINTOS que sobraram (874 para 4.445 anexos, em 09/12);
--   uso_ativo — quem ainda usa cada caminho num lote ATIVO (anexo ou espelho), uma vez por caminho.
-- Depende do índice idx_doc_espelho_storage_path (migração 20261209_documento_espelho_idx_storage_path).
--
-- EQUIVALÊNCIA conferida antes de trocar (09/12): (a) conjunto completo devolvido = 248 × 248,
-- nada só de um lado (o conjunto inteiro cabia no limite de 500); (b) o CASE novo contra o antigo,
-- linha a linha, nos 54.027 anexos com arquivo: 0 divergências nos ramos vd (566), sem_lance
-- (12.163) e demais (41.298). O ramo "anexo sem lote" não tinha caso; é a mesma expressão.
-- A regra de negócio NÃO mudou: venda direta só sai quando o lote sai do acervo; sem lance /
-- indeterminado, 15 dias depois do leilão; demais, no dia seguinte ou quando sai do acervo;
-- arrematado nunca; imóvel com os 3 relatórios nunca; arquivo usado por lote ativo nunca.
create or replace function public.anexos_expirados(p_limite integer default 100)
returns table(id uuid, storage_path text)
language sql
stable security definer
set search_path to 'public'
set statement_timeout to '60s'
as $function$
  -- aplica a regra de negocio: acervo.leilao_encerrado (praca mais futura, nao a 1a)
  with c as materialized (
    select a.id, a.storage_path, a.imovel_id
      from public.imovel_anexos a
      left join public.imoveis_leilao i on i.id = a.imovel_id
     where a.storage_path is not null
       and a.storage_path not like 'email/%'
       and a.arrematado = false
       and case
             when i.id is null then a.criado_em::date <= (current_date - 5)
             when i.modalidade = 'venda_direta' then coalesce(i.ativo, true) = false
             when i.resultado_leilao in ('sem_lance','indeterminado')
               then public.leilao_encerrado(i.modalidade, i.data_leilao, i.data_leilao_2, current_date - 15)
             else (public.leilao_encerrado(i.modalidade, i.data_leilao, i.data_leilao_2, current_date - 1)
                   or coalesce(i.ativo, true) = false)
           end
       and not (
             exists (select 1 from public.analises_mercado    m where m.imovel_id::text = a.imovel_id::text)
         and exists (select 1 from public.analises_documental d where d.imovel_id::text = a.imovel_id::text)
         and exists (select 1 from public.analises_laudo      l where l.imovel_id::text = a.imovel_id::text)
       )
  ),
  p as materialized (select distinct c.storage_path from c),
  uso_ativo as materialized (
    select b.storage_path, b.id as anexo_id, null::uuid as imovel_id
      from p
      join public.imovel_anexos b on b.storage_path = p.storage_path
      join public.imoveis_leilao ib on ib.id = b.imovel_id and coalesce(ib.ativo, false)
    union all
    select e.storage_path, null::uuid, e.imovel_id
      from p
      join public.documento_espelho e on e.storage_path = p.storage_path and e.status = 'copiado'
      join public.imoveis_leilao ie on ie.id = e.imovel_id and coalesce(ie.ativo, false)
  )
  select c.id, c.storage_path
    from c
   where not exists (select 1 from uso_ativo u
                      where u.storage_path = c.storage_path and u.anexo_id is not null and u.anexo_id <> c.id)
     and not exists (select 1 from uso_ativo u
                      where u.storage_path = c.storage_path and u.imovel_id is not null and u.imovel_id <> c.imovel_id)
   limit greatest(1, least(coalesce(p_limite, 100), 500))
$function$;
