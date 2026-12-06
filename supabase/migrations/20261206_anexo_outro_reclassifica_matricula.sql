-- 06/12 (dono: "reclassifique no banco os anexos 'outro' com nome de matrícula e edital").
-- Medido antes: 11.855 'outro' com nome de edital, TODOS em lote que já tem a linha 'edital' (o índice
-- único uniq_imovel_anexos_imovel_tipo_doc só admite um edital/matrícula por lote) → nada a mudar.
-- Matrícula: 4.558 'outro'; 4.001 em lote que já tem matrícula, 78 são a 2ª do mesmo lote (ex.: a da vaga)
-- e ficam 'outro' por causa do índice. Promove a PRIMEIRA (mais antiga) de cada lote sem matrícula.
-- Classifica pelo NOME (não pela URL) e deixa de fora nome que cita edital junto, "decisão" (decisão
-- judicial que cita a matrícula) e "planta" (texto de página colado no nome). A tela já deduz o resto pelo
-- nome (src/lib/tipo-anexo.js); o servidor lê o conteúdo.
-- Efeitos dos gatilhos: recalcula o selo tem_matricula_doc do lote e marca documentos_aguardando como pronto
-- quando o lote fica completo (medido: 0 aguardando entre os afetados).
with t as (
  select a.id, a.imovel_id, a.criado_em,
         lower(translate(coalesce(a.nome, ''), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
                                                'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')) s
    from public.imovel_anexos a
   where a.tipo = 'outro'
     and not exists (select 1 from public.imovel_anexos b where b.imovel_id = a.imovel_id and b.tipo = 'matricula')
), cand as (
  select id, row_number() over (partition by imovel_id order by criado_em, id) rn
    from t
   where s ~ '\mmatr([i_]cula|\.)|\mrgi\M|inteiro\s*teor|onus\s*reais'
     and s !~ 'edital|regras?\s*(da\s*)?venda|condicoes\s*de\s*venda|decis|planta'
)
update public.imovel_anexos a set tipo = 'matricula'
  from cand where cand.id = a.id and cand.rn = 1;
