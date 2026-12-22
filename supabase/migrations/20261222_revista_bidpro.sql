-- REVISTA BIDPRO (22/12, dono): revista digital mensal, imóveis + veículos, 12 páginas. Cada edição é uma linha de
-- `ebooks_admin` (reusa página de venda, checkout, posse e link do parceiro); as páginas são JSON em `ebook_capitulos`.
-- O CONTEÚDO NÃO ESTÁ AQUI de propósito: o repositório é público e a edição é vendida.
alter table public.ebooks_admin
  add column if not exists colecao text,
  add column if not exists edicao integer,
  add column if not exists publica_em date,
  add column if not exists publicada_em timestamptz,
  add column if not exists paginas integer;
create unique index if not exists ebooks_admin_colecao_edicao_uk on public.ebooks_admin (colecao, edicao) where colecao is not null;

-- Acesso: igual ao anterior, mais (a) o admin lê o rascunho para revisar antes da data e (b) os papéis anuais.
create or replace function public.ebook_tem_acesso(p_id uuid)
 returns boolean language plpgsql security definer set search_path to 'public'
as $function$
declare
  v_preco numeric; v_ativo boolean; v_gratis text[]; v_role text;
begin
  select preco, ativo, coalesce(planos_gratis, '{}')
    into v_preco, v_ativo, v_gratis
    from ebooks_admin where id = p_id;
  if not found then return false; end if;
  if auth.uid() is not null then
    select coalesce(role, 'explorador') into v_role from perfis where id = auth.uid();
  end if;
  if v_ativo is distinct from true then return coalesce(v_role = 'admin', false); end if;  -- rascunho: só o admin
  if coalesce(v_preco, 0) = 0 then return true; end if;            -- gratuito p/ todos
  if auth.uid() is null then return false; end if;                  -- pago exige login
  if exists (select 1 from compras_produtos
             where user_id = auth.uid() and produto_tipo = 'ebook'
               and produto_id = p_id and status = 'ativo') then return true; end if;
  -- Livros e revista inclusos no valor do plano (regra_negocio['revista.mensal'])
  if v_role in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual','consultor','analista','advogado','admin') then return true; end if;
  if v_role = any(v_gratis) then return true; end if;
  return false;
end;
$function$;

-- Números do mês (páginas "raio-x"), tirados do acervo na hora da publicação. SECURITY INVOKER + só servidor.
create or replace function public.revista_numeros()
 returns jsonb language plpgsql stable set search_path to 'public'
as $function$
declare v jsonb;
begin
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  with i as (select valor_avaliacao a, valor_minimo m, upper(estado) uf, cidade, tipo, modalidade from imoveis_leilao where ativo),
       c as (select valor_fipe f, valor_minimo m, upper(estado) uf, tipo_veiculo t, marca_busca b from veiculos_leilao where ativo)
  select jsonb_build_object(
    'em', (now() at time zone 'America/Sao_Paulo')::date,
    'imoveis', jsonb_build_object(
      'total', (select count(*) from i),
      'metade', (select count(*) from i where a > 0 and m > 0 and m <= a * 0.5),
      'ate100', (select count(*) from i where m > 0 and m <= 100000),
      'ate200', (select count(*) from i where m > 0 and m <= 200000),
      'mediana', (select round(percentile_cont(0.5) within group (order by m)) from i where m > 0),
      'ufs', (select jsonb_agg(jsonb_build_array(uf, n, med) order by n desc) from (select uf, count(*) n, round(percentile_cont(0.5) within group (order by m) filter (where m > 0)) med from i where uf ~ '^[A-Z]{2}$' group by uf order by 2 desc limit 8) x),
      'tipos', (select jsonb_agg(jsonb_build_array(tipo, n) order by n desc) from (select tipo, count(*) n from i where coalesce(tipo, '') <> '' group by tipo order by 2 desc limit 5) x)),
    'veiculos', jsonb_build_object(
      'total', (select count(*) from c),
      'com_fipe', (select count(*) from c where f > 0 and m > 0),
      'abaixo', (select count(*) from c where f > 0 and m > 0 and m < f),
      'metade', (select count(*) from c where f > 0 and m > 0 and m <= f * 0.5),
      'ufs', (select jsonb_agg(jsonb_build_array(uf, n) order by n desc) from (select uf, count(*) n from c where uf ~ '^[A-Z]{2}$' group by uf order by 2 desc limit 6) x),
      'tipos', (select jsonb_agg(jsonb_build_array(t, n) order by n desc) from (select t, count(*) n from c where coalesce(t, '') <> '' group by t order by 2 desc limit 5) x),
      'marcas', (select jsonb_agg(jsonb_build_array(b, n) order by n desc) from (select b, count(*) n from c where coalesce(b, '') <> '' group by b order by 2 desc limit 6) x)))
    into v;
  return v;
end $function$;

-- Libera as edições cuja data chegou (cron diário) e carimba os números do dia. `publicada_em` garante uma vez só:
-- edição que o admin tirar do ar depois não volta sozinha. Só publica edição completa (12 páginas).
create or replace function public.revista_publicar_vencidas()
 returns jsonb language plpgsql set search_path to 'public'
as $function$
declare e record; n jsonb; feitas jsonb := '[]'::jsonb; faltam jsonb := '[]'::jsonb; q integer;
begin
  -- Uma edição por mês, na data (regra_negocio['revista.mensal'])
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  for e in select id, titulo, coalesce(paginas, 12) pgs from ebooks_admin
            where colecao = 'revista' and publicada_em is null
              and publica_em <= (now() at time zone 'America/Sao_Paulo')::date
            order by edicao
  loop
    select count(*) into q from ebook_capitulos where ebook_id = e.id and conteudo_texto <> '';
    if q < e.pgs then
      faltam := faltam || jsonb_build_object('titulo', e.titulo, 'paginas', q);
      continue;
    end if;
    if n is null then n := revista_numeros(); end if;
    update ebook_capitulos
       set conteudo_texto = jsonb_set(conteudo_texto::jsonb, '{dados}',
             (n -> case when conteudo_texto::jsonb ->> 'tipo' = 'raiox_imoveis' then 'imoveis' else 'veiculos' end)
             || jsonb_build_object('em', n -> 'em'))::text,
           atualizado_em = now()
     where ebook_id = e.id and conteudo_texto like '{%' and conteudo_texto::jsonb ->> 'tipo' in ('raiox_imoveis', 'raiox_veiculos');
    update ebooks_admin set ativo = true, publicada_em = now() where id = e.id;
    feitas := feitas || jsonb_build_object('id', e.id, 'titulo', e.titulo);
  end loop;
  return jsonb_build_object('publicadas', feitas, 'incompletas', faltam);
end $function$;

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('revista.mensal',
  '{"preco_edicao": 29.90, "paginas": 12, "edicoes_por_ano": 12, "fatia_mensalidade": "1/3"}'::jsonb,
  'Decisão do dono (22/12): Revista BidPro digital, mensal, imóveis e veículos, R$ 29,90 a edição avulsa. Inclusa no valor do Investidor Pro (compõe 1/3 da mensalidade) e, por ele, no ano de plataforma do curso PPA7D (12 x 29,90 = 358,80). A edição do mês é liberada sozinha na data publica_em. Tratamento fiscal a validar com o contador.',
  array['ebook_tem_acesso','revista_publicar_vencidas'], true)
on conflict (chave) do nothing;
