-- 30/11 (dono): "faça a distribuição dos anexos dos emails para os assessorados. Essa distribuição deveria ser
-- automática, verifique porque não distribuiu."
--
-- POR QUE NÃO DISTRIBUÍA: o caso-documentos-cron lê cada anexo dos e-mails do caso e grava em `caso_documentos`
-- — tabela SÓ DA EQUIPE (policy pode_caixa_email, api/caso-documentos.js recusa cliente). O cliente, na tela do
-- caso (Caso.jsx → AnaliseAutomatica), lê `imovel_anexos` do imóvel do caso. Nenhum passo ligava as duas: a carta
-- de arrematação, as guias, o protocolo da imissão de posse etc. ficavam organizados na pasta interna e invisíveis
-- para o assessorado.
--
-- O QUE FAZ: para cada documento do grupo `arrematacao` de um caso cujo cliente é o ARREMATANTE do imóvel
-- (arrematados.user_id ou arrematacoes.arrematante_id — as duas condições que a RLS de imovel_anexos usa para
-- mostrar ao cliente), cria uma linha em `imovel_anexos` apontando para o MESMO arquivo (sem cópia):
--   * tipo 'documento_caso' — de propósito NÃO usa matricula/edital/carta_arrematacao: matrícula/edital são
--     visíveis a qualquer logado (seria vazar o documento do cliente), carta_arrematacao/matricula_registrada
--     encerram a assessoria (regra assessoria.encerramento) e guia/comprovante de parcela disparam o processador
--     de parcelas (o loop de cópias da #527). Classificação de IA não pode acionar nada disso sozinha.
--   * origem_url 'caso_documento:<id>' — idempotência (rodar de novo não duplica).
-- Fora: grupo `pessoal` (são os documentos do próprio cliente) e `outro` (assinatura de e-mail, logo).
-- Caso ainda sem arremate (análise) fica de fora: a RLS não mostraria ao cliente — distribuir seria número
-- plausível medindo outra coisa (forma nº 10).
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

comment on function public.caso_documentos_distribuir(int) is
  'Leva os documentos de arrematação da pasta interna do caso (caso_documentos) para a área do cliente arrematante (imovel_anexos, tipo documento_caso). Idempotente. Chamada pelo caso-documentos-cron.';
