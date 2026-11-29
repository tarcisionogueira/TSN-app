-- #482 (29/11): coordenada "geocodificada" no nível CIDADE é o centro da cidade, não a posição da amostra.
-- 780 de 3.008 amostras geocodificadas (26%) estão assim; entravam na proximidade como se tivessem endereço — a
-- amostra de outro bairro caía "a 0 m" de imóvel do centro (ou longe, sem motivo) e inflava a credibilidade local.
-- O código (gerar-analise, indice-consulta) passou a exigir geo_nivel <> 'cidade'; aqui, as duas funções do banco
-- com a mesma regra. Edita a definição ATUAL de cada uma trocando só a condição — e falha se ela não estiver lá
-- (senão a migração passaria "verde" sem ter mudado nada).
do $$
declare
  f text; def text; novo text;
begin
  foreach f in array array['public.indice_composicao', 'public.indice_regiao_ponderado'] loop
    select pg_get_functiondef(p.oid) into def from pg_proc p where p.oid = f::regproc;
    novo := replace(def, 'coord_origem = ''geocodificada''', 'coord_origem = ''geocodificada'' and coalesce(geo_nivel, '''') <> ''cidade''');
    if novo = def then raise exception '% sem a condição coord_origem = ''geocodificada'' — nada a trocar', f; end if;
    execute novo;
  end loop;
end $$;
