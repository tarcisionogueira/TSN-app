-- 06/12 — ENTREGA VOLUNTÁRIA aparece na busca (regra do dono):
-- "carros de órgãos públicos e corporativos podem aparecer no sistema pois são entregas voluntárias. veículos que estão
--  com executados não tenho interesse em oferecer no momento."
--
-- O classificador de pátio (scripts/lib/patio-veiculo.mjs) só aceita prova TEXTUAL de pátio; frota de prefeitura ou de
-- empresa raramente diz "pátio", então ficava 'indefinido' e fora da busca. A origem da venda já é calculada aqui no banco
-- (classificar_origem_veiculo), que testa JUDICIAL antes de órgão/corporativo — então essas duas origens já excluem execução.
--
-- Corporativo só conta com PROVA explícita: o site informa a origem (lot_origin frota/lojista/empresa) ou o nome do
-- leilão/loja/título traz a pessoa jurídica. O último recurso do classificador (Superbid: "nome do leilão não parece de
-- leiloeiro") é palpite, não prova — em 06/12 era ele que marcava "Fiat/Strada (Direitos)" como corporativo.
-- "Direitos" sobre veículo (alienação fiduciária) nunca é entrega do bem.
-- Só promove 'indefinido'. 'nao_confirmado' já aparece (com selo) e 'confirmado' não muda.

create or replace function public.veiculo_entrega_voluntaria(p_origem text, p_raw jsonb, p_titulo text)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  select case
    when lower(coalesce(p_titulo, '')) ~ '\mdireitos?\M' then false
    when p_origem = 'orgao_publico' then true
    when p_origem = 'corporativo' then
         lower(coalesce(p_raw->>'lot_origin', '')) in ('frota', 'lojista', 'empresa')
      or (lower(coalesce(p_raw->'auction'->>'desc', '') || ' ' || coalesce(p_raw->>'auction_name', '') || ' '
               || coalesce(p_raw->'store'->>'name', '') || ' ' || coalesce(p_raw->>'client_name', '') || ' ' || coalesce(p_titulo, ''))
          ~ '\m(corporativo|frota|locadora|localiza|unidas|movida|ltda|s/a|eireli|cooperativa|transportes|transportadora|distribuidora|log[ií]stica|energia|petrobras|cpfl|coelba|comg[aá]s|neoenergia|heineken|jadlog|cargill|pepsico|fedex)\M')
    else false
  end
$$;

create or replace function public.trg_veiculo_origem_venda()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  new.origem_venda := public.classificar_origem_veiculo(new.fonte, new.raw, new.titulo, new.descricao, new.modalidade);
  if new.origem_venda = 'nao_identificado' and new.origem_edital is not null then
    new.origem_venda := new.origem_edital;
  end if;
  -- 06/12: entrega voluntária (órgão público / corporativo com prova) sai do 'indefinido'.
  if coalesce(new.status_patio, 'indefinido') = 'indefinido'
     and public.veiculo_entrega_voluntaria(new.origem_venda, new.raw, new.titulo) then
    new.status_patio := 'confirmado';
    new.status_patio_motivo := 'entrega voluntária: comitente ' || replace(new.origem_venda, '_', ' ') || ' (sem execução)';
  end if;
  return new;
end $function$;

-- O trigger também precisa disparar quando o coletor regrava só o pátio (senão o próximo upsert devolveria 'indefinido').
create or replace trigger veiculo_origem_venda before insert or update of raw, titulo, descricao, modalidade, fonte, origem_edital, status_patio
  on public.veiculos_leilao for each row execute function public.trg_veiculo_origem_venda();

-- Acervo já gravado (aplicado em 06/12 como migração separada: 7 prefeituras de ANDRALEIL/SUPORTE + 1 corporativo SODRE).
update public.veiculos_leilao set status_patio = status_patio
 where ativo and status_patio = 'indefinido' and origem_venda in ('orgao_publico','corporativo')
   and public.veiculo_entrega_voluntaria(origem_venda, raw, titulo);
