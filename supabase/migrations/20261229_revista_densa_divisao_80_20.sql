-- REVISTA DENSA E DIVISÃO 80/20 (29/12, dono: "pode fazer a revista mais densa, vamos nos 80/20, pode colocar no ar").
-- Edição avulsa a R$ 54,90, de 40 a 60 páginas. Livros + 12 edições = 139,70 + 658,80 = 798,50.
-- A emissão de notas continua desligada (nf_emissao.ativo não é tocado aqui). O texto das páginas mora só no banco.
update public.regra_negocio
   set valor = valor || jsonb_build_object('paginas_min', 40, 'paginas_max', 60, 'preco_edicao', 54.90, 'fatia_mensalidade', '54,90 de 89,90'),
       descricao = 'Decisão do dono (29/12): Revista BidPro digital, mensal, imóveis e veículos, R$ 54,90 a edição avulsa, com 40 a 60 páginas. '
                || 'Edição com menos de 40 páginas não é publicada. Inclusa no Investidor Pro (R$ 54,90 da mensalidade), no ano de plataforma do '
                || 'curso PPA7D e na Assessoria (12 x 54,90 = 658,80). Divisão na nota do curso: 80% livros e revista (798,50), 20% serviço (198,50). '
                || 'Tratamento fiscal a validar por escrito com o contador.'
 where chave = 'revista.mensal';

update public.ebooks_admin set preco = 54.90 where colecao = 'revista';

update public.app_config
   set value = jsonb_set(value::jsonb, '{composicoes}', (value::jsonb -> 'composicoes') || jsonb_build_object(
         'plano:top2', (value::jsonb #> '{composicoes,plano:top2}') || '{"revista":54.9,"servico":35}'::jsonb,
         'plano:top2_anual', (value::jsonb #> '{composicoes,plano:top2_anual}') || '{"revista":658.8,"servico":240.2}'::jsonb,
         'curso:76a935f1-6a1c-4d87-bc20-33b1699db330',
           (value::jsonb #> '{composicoes,curso:76a935f1-6a1c-4d87-bc20-33b1699db330}') || '{"livro":139.7,"revista":658.8,"servico":198.5}'::jsonb,
         'plano:assessorado', '{"livro":139.7,"revista":658.8,"servico":5201.5,"descricao":"Assessoria em leilão de imóveis, com acesso ao sistema BidPro","por_valor":{"5000":{"livro":139.7,"revista":658.8,"servico":4201.5}}}'::jsonb))::text
 where key = 'nf_emissao';

create or replace function public.revista_publicar_vencidas()
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
declare e record; n jsonb; d jsonb; feitas jsonb := '[]'::jsonb; faltam jsonb := '[]'::jsonb; q integer; minimo integer;
begin
  -- Uma edição por mês, na data (regra_negocio['revista.mensal']); abaixo de `paginas_min` ela espera e vira alerta.
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  select coalesce((valor ->> 'paginas_min')::integer, 12) into minimo from regra_negocio where chave = 'revista.mensal';
  for e in select id, titulo, greatest(coalesce(paginas, 12), coalesce(minimo, 12)) pgs from ebooks_admin
            where colecao = 'revista' and publicada_em is null
              and publica_em <= (now() at time zone 'America/Sao_Paulo')::date
            order by edicao
  loop
    select count(*) into q from ebook_capitulos where ebook_id = e.id and conteudo_texto <> '';
    if q < e.pgs then
      faltam := faltam || jsonb_build_object('titulo', e.titulo, 'paginas', q);
      continue;
    end if;
    if n is null then n := revista_numeros(); d := revista_destaques(30); end if;
    update ebook_capitulos
       set conteudo_texto = jsonb_set(conteudo_texto::jsonb, '{dados}',
             case conteudo_texto::jsonb ->> 'tipo'
               when 'raiox_imoveis' then (n -> 'imoveis') || jsonb_build_object('em', n -> 'em')
               when 'raiox_veiculos' then (n -> 'veiculos') || jsonb_build_object('em', n -> 'em')
               when 'destaques_imoveis' then (d -> 'imoveis') || jsonb_build_object('em', d -> 'em', 'dias', d -> 'dias')
               else (d -> 'veiculos') || jsonb_build_object('em', d -> 'em', 'dias', d -> 'dias') end)::text,
           atualizado_em = now()
     where ebook_id = e.id and conteudo_texto like '{%'
       and conteudo_texto::jsonb ->> 'tipo' in ('raiox_imoveis', 'raiox_veiculos', 'destaques_imoveis', 'destaques_veiculos');
    update ebooks_admin set ativo = true, publicada_em = now() where id = e.id;
    feitas := feitas || jsonb_build_object('id', e.id, 'titulo', e.titulo);
  end loop;
  return jsonb_build_object('publicadas', feitas, 'incompletas', faltam);
end $function$;
