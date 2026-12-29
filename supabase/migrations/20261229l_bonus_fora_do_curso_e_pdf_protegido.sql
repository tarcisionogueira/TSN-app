-- 29/12 (dono): 1) os bônus saem de dentro do PPA7D e abrem direto na Área de Membros; 2) PDF pago só com direito conferido.

-- 1) As três aulas de bônus já existem como cursos próprios, entregues a quem tem direito (20261229j). As linhas antigas ficam
-- guardadas sem curso (ninguém tinha progresso nelas). O guia sai da Aula 7: ele é o e-book entregue junto.
update public.aulas_admin a set curso_id = null
 from public.cursos_admin p where p.slug = 'ppa7d' and a.curso_id = p.id and a.modulo = 'Bônus'
  and (select count(*) from public.cursos_admin where slug in ('imoveis-financiados','posse-de-imoveis','parceria-e-assessoria')) = 3;
update public.aulas_admin a set materiais = (select coalesce(jsonb_agg(m), '[]'::jsonb) from jsonb_array_elements(a.materiais) m where not coalesce((m->>'so_bonus')::boolean, false)),
  descricao = replace(a.descricao, 'Se ganhar, abra o guia das primeiras 48 horas no mesmo dia.', 'Se você recebeu o guia das primeiras 48 horas (bônus da turma), ele está na sua Área de Membros: se ganhar, abra no mesmo dia.')
 where a.materiais::text like '%so_bonus%' and exists (select 1 from public.ebooks_admin where id = 'b7a1f0c1-5d2e-4c3a-9f10-000000000197');
update public.produto_oferta_campanha set ficha_ia = replace(ficha_ia, 'guia (PDF na Aula 7)', 'guia em PDF, cada um aberto direto na Área de Membros') where codigo = 'TURMA-PPA7D';

-- 2) O cadastro guarda só o caminho do arquivo; o link curto é gerado por api/arquivo-produto.js.
create or replace function public.arquivo_produto_caminho(p text) returns text language sql immutable set search_path to 'public' as $f$
  select coalesce('storage:' || substring(p from '/storage/v1/object/(?:sign|authenticated)/documentos/((?:ebooks|materiais)/[A-Za-z0-9][A-Za-z0-9._-]*)'), p)
$f$;
create or replace function public.trg_arquivo_produto_caminho() returns trigger language plpgsql set search_path to 'public' as $f$
begin
  if tg_table_name = 'ebooks_admin' then
    new.arquivo_url := public.arquivo_produto_caminho(new.arquivo_url);
  elsif jsonb_typeof(new.materiais) = 'array' then
    new.materiais := (select coalesce(jsonb_agg(case when m ? 'url' then m || jsonb_build_object('url', public.arquivo_produto_caminho(m->>'url')) else m end order by o), '[]'::jsonb)
                        from jsonb_array_elements(new.materiais) with ordinality t(m, o));
  end if;
  return new;
end $f$;
create or replace trigger ebooks_admin_arquivo_caminho before insert or update of arquivo_url on public.ebooks_admin for each row execute function public.trg_arquivo_produto_caminho();
create or replace trigger aulas_admin_arquivo_caminho before insert or update of materiais on public.aulas_admin for each row execute function public.trg_arquivo_produto_caminho();
update public.ebooks_admin set arquivo_url = arquivo_url where arquivo_url like '%/object/sign/documentos/%';
update public.aulas_admin set materiais = materiais where materiais::text like '%/object/sign/documentos/%';

-- O guia é bônus da turma, não do plano: sem isto o Investidor Pro o recebia de graça.
update public.ebooks_admin set colecao = 'avulso' where id = 'b7a1f0c1-5d2e-4c3a-9f10-000000000197';
do $do$
declare d text; n text;
begin
  select pg_get_functiondef(oid) into d from pg_proc where proname = 'ebook_tem_acesso' and pronamespace = 'public'::regnamespace;
  if d like '%avulso%' then return; end if;
  n := replace(d, '  -- Livros e revista inclusos', '  if v_role in (''top2'',''top2_anual'') and exists (select 1 from ebooks_admin where id = p_id and colecao = ''avulso'') then return v_role = any(v_gratis); end if;
  -- Livros e revista inclusos');
  if n = d then raise exception 'trecho nao encontrado em ebook_tem_acesso'; end if;
  execute n;
end $do$;
