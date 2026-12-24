-- Insere páginas prontas numa edição da revista, depois da página `p_depois_de`, renumera as seguintes e acerta
-- `ebooks_admin.paginas` (a publicação automática só libera a edição com todas as páginas). Nasceu com a seção
-- "Arremate de destaque" (24/12): duas páginas por edição. O TEXTO não entra no repositório (público): vai no parâmetro.
-- SECURITY INVOKER: quem não é admin esbarra na RLS de ebook_capitulos.
create or replace function public.revista_inserir_paginas(p_edicao int, p_depois_de int, p_paginas jsonb)
returns int language plpgsql set search_path = public as $$
declare v_id uuid; v_n int := jsonb_array_length(p_paginas); v_total int; v_max int;
begin
  select id into strict v_id from ebooks_admin where colecao = 'revista' and edicao = p_edicao for update;
  select count(*) into v_total from ebook_capitulos where ebook_id = v_id;
  if v_n < 1 or p_depois_de < 1 or p_depois_de >= v_total then raise exception 'posição ou páginas inválidas'; end if;
  select coalesce((valor->>'paginas_max')::int, 20) into v_max from regra_negocio where chave = 'revista.mensal';
  if v_total + v_n > coalesce(v_max, 20) then raise exception 'a edição passaria de % páginas', coalesce(v_max, 20); end if;
  if exists (select 1 from ebook_capitulos c, jsonb_array_elements(p_paginas) x
              where c.ebook_id = v_id and c.titulo = x->>'titulo') then raise exception 'página já está na edição'; end if;
  -- Dois passos por causa do unique (ebook_id, ordem).
  update ebook_capitulos set ordem = ordem + 1000 where ebook_id = v_id and ordem > p_depois_de;
  update ebook_capitulos set ordem = ordem - 1000 + v_n where ebook_id = v_id and ordem > 1000;
  insert into ebook_capitulos (ebook_id, ordem, titulo, conteudo_texto)
    select v_id, p_depois_de + o::int, x->>'titulo', x::text from jsonb_array_elements(p_paginas) with ordinality t(x, o);
  update ebooks_admin set paginas = v_total + v_n where id = v_id;
  return v_total + v_n;
end $$;
