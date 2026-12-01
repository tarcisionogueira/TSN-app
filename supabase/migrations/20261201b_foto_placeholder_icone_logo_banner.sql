-- #417 (01/12): a IA leu como "foto do imóvel" o ÍCONE DE BUSCA do site da TURANI (/img/icons/search.png). Medido no
-- acervo inteiro, o mesmo defeito tinha outras roupas, todas fora do léxico de foto_placeholder():
--   ZUK          ImgNaoDispCasa/Rural/Terreno… .webp  (a imagem "não disponível" do próprio portal)  11 ativos + 47 inativos
--   CARGNELUTTI  /site/images/41-anos-de-historia.png  (banner institucional, igual em 31 lotes)        11 ativos + 20 inativos
--   CRISTIANOESCOLA /auction-items/N/logo-3.webp       (logo; arquivos idênticos de 2.610 bytes)        4 ativos
--   EDITAL_DJEN  "--%3E%3C?%20//=%20LO_Tools::getAPPURL()…" (template PHP vazado virando URL)           4 ativos
--   TURANI search.png · EMILIOMATOS BANNER_DETALHE · WEBLEILOES logo.svg                                4 ativos
-- Seco em 01/12: o léxico novo pega 34 fotos ativas e 67 inativas — TODAS de interface; nenhuma foto real.
-- Foto de imóvel nunca é .svg; ícone de busca, logo numerado e banner de detalhe nunca são o bem.
create or replace function public.foto_placeholder(url text)
 returns boolean
 language sql
 immutable
as $function$
  select coalesce(url, '') ~* '(sem[-_]?imagem|sem[-_]?foto|no[-_]?image|nao[-_]?disponivel|indisponivel|lote[-_]?default|default[-_]?lote|placeholder|img[-_]?padrao|favicon?\.(png|ico|gif|jpe?g|svg|webp)|no[-_]?picture|/banner[-_]?\d*\.(png|jpe?g|webp|gif)|/banners/|banner[-_]?modal|modal[-_]?cadastro|cadastre[-_]?se\d*\.|(/|_|-)tj[a-z]{2}[-_](com[-_])?sigla|bras[aã]o[-_.]|logo[-_]?tj|justi[cç]a[-_](do[-_]trabalho|federal|estadual))'
      or coalesce(url, '') ~* '(img[-_]?nao[-_]?disp|/(search|lupa|busca|icon[-_]?search)[-_]?\w*\.(png|svg|gif|webp|jpe?g)|/logo[-_]?\d*\.(png|svg|webp|jpe?g|gif)|banner[-_]detalhe|anos[-_]de[-_]historia|%3c%3f|%3c!--|<\?|\.svg(\?|$))'
$function$;

-- O gatilho passa a limpar também a GALERIA (fotos), que tinha 4 dessas imagens. Antes ele saía cedo quando a foto
-- principal não mudava; agora filtra a galeria primeiro. Galeria que ficaria vazia vira '[]'.
create or replace function public.trg_foto_placeholder_nula()
returns trigger language plpgsql set search_path = public as $f$
begin
  if new.fotos is not null and jsonb_typeof(new.fotos) = 'array'
     and (tg_op = 'INSERT' or new.fotos is distinct from old.fotos) then
    -- '[]' e não null: com null, trg_imovel_fotos_nao_encolhem (roda depois) devolveria a galeria velha COM o lixo.
    new.fotos := coalesce((select jsonb_agg(f order by o) from jsonb_array_elements(new.fotos) with ordinality t(f, o)
                   where not (jsonb_typeof(f) = 'string' and public.foto_placeholder(f #>> '{}'))), '[]'::jsonb);
  end if;
  if tg_op = 'UPDATE' and new.link_foto is not distinct from old.link_foto then return new; end if;
  -- Placeholder gravado como foto é AUSÊNCIA ENTREGUE COMO CONTEÚDO (ver histórico desta função).
  if new.link_foto is not null and public.foto_placeholder(new.link_foto) then
    new.link_foto := null;
  end if;
  return new;
end $f$;

-- O acervo já gravado: o gatilho só age quando a foto MUDA, então os existentes são zerados aqui.
update public.imoveis_leilao set link_foto = null
 where link_foto is not null and public.foto_placeholder(link_foto);

-- Galeria: tira só as imagens de interface (galeria com outras fotos segue com elas).
update public.imoveis_leilao i
   set fotos = coalesce((select jsonb_agg(f order by o) from jsonb_array_elements(i.fotos) with ordinality t(f, o)
                          where not (jsonb_typeof(f) = 'string' and public.foto_placeholder(f #>> '{}'))), '[]'::jsonb)
 where jsonb_typeof(i.fotos) = 'array'
   and exists (select 1 from jsonb_array_elements(i.fotos) f where jsonb_typeof(f) = 'string' and public.foto_placeholder(f #>> '{}'));
