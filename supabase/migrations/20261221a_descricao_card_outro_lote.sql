-- 21/12: card de "imóvel semelhante" não é descrição completa.
-- O extrator genérico (api/_texto-imovel.js) gravou como descrição de 58 lotes ativos da GRUPOLANCE o card de OUTRO
-- lote ("Apartamento, 3 quartos, 2 vagas, 86m², Casa Amarela, Recife/PE R$ 337.500,00" num terreno de Dourados/MS).
-- Este trigger, que impede a descrição de voltar a ser eco do título, passou a PROTEGER o card errado: a correção
-- (descricao := titulo, para o enriquecimento reler o painel "Descrição do lote") era desfeita em silêncio.
-- Mesma assinatura do JS `ehCardDeOutroLote`: até 300 caracteres terminando em "Cidade/UF R$ valor".
create or replace function public.preservar_descricao_completa()
 returns trigger
 language plpgsql
as $function$
declare
  util_old int := length(regexp_replace(replace(coalesce(old.descricao, ''), coalesce(old.titulo, ''), ''), '[\s—·|-]+', '', 'g'));
  util_new int := length(regexp_replace(replace(coalesce(new.descricao, ''), coalesce(new.titulo, ''), ''), '[\s—·|-]+', '', 'g'));
  old_eh_card boolean := length(coalesce(old.descricao, '')) <= 300
    and coalesce(old.descricao, '') ~ '[A-Za-zÀ-ÿ]\s*/\s*[A-Z]{2}\s+R\$\s*[0-9.]+,[0-9]{2}\s*$';
begin
  if new.descricao is distinct from old.descricao
     and util_old >= 40
     and util_new < 40
     and not old_eh_card then
    new.descricao := old.descricao;
  end if;
  return new;
end;
$function$;
