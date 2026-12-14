-- 14/12 — "documento trocado (edital=matrícula)" no TURANI (17 lotes): o gatilho segurava como EDITAL o PDF que a
-- coleta passou a declarar como MATRÍCULA.
-- Até 11/12 o parser do Turani gravava o campo `documentos` do lote em link_edital. Em 11/12 ficou provado que esse
-- PDF é a matrícula do cartório (8 de 8) e o parser passou a gravá-lo em link_matricula, com o edital caindo para a
-- página do lote. Este gatilho existe para não deixar uma coleta pior apagar um edital em PDF — e por isso manteve o
-- PDF antigo em link_edital: o mesmo arquivo nos dois campos, e o botão "Edital" abrindo a matrícula.
-- Regra nova: o PDF antigo NÃO é preservado quando a própria linha nova diz que ele é a matrícula.
create or replace function public.preservar_link_edital()
 returns trigger
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
begin
  if public.eh_edital_pdf(old.link_edital) and not public.eh_edital_pdf(new.link_edital)
     and old.link_edital is distinct from new.link_matricula then
    new.link_edital := old.link_edital;
    if new.numero_edital is null then
      new.numero_edital := old.numero_edital;
    end if;
  end if;

  if new.numero_edital is null and old.numero_edital is not null then
    new.numero_edital := old.numero_edital;
  end if;

  return new;
end;
$function$;

-- As linhas já presas nesse estado: o edital volta a ser a página do lote (o que o parser grava quando o lote não
-- publica edital). A próxima coleta grava o mesmo; isto só não espera por ela.
update public.imoveis_leilao
   set link_edital = url_lote
 where fonte = 'TURANI'
   and link_edital is not null
   and link_edital = link_matricula;
