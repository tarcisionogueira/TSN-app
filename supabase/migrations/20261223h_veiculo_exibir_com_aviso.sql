-- 23/12 (dono: "Mostrar com aviso"): veículo dos sites ligados em 23/12 cujo anúncio não diz onde o carro está aparece com o
-- aviso "Localização não confirmada". Só nas fontes desta tabela (as demais seguem escondidas) e nunca quando o texto diz que
-- o bem está com o devedor/depositário. O status_patio continua 'indefinido': triagem, e-mail e curadoria não mudam.
-- Corrige junto a vitrine do cliente: em 06/12 o dono liberou 'nao_confirmado', a tela mudou e a view ficou só com 'confirmado'.
create table if not exists public.veiculo_fonte_com_aviso (
  fonte text primary key,
  motivo text not null,
  criado_em timestamptz not null default now()
);
alter table public.veiculo_fonte_com_aviso enable row level security;
comment on table public.veiculo_fonte_com_aviso is 'Fontes em que o veículo de localização indefinida aparece com aviso (dono, 23/12). Só servidor.';

insert into public.veiculo_fonte_com_aviso (fonte, motivo)
select f, 'dono, 23/12: mostrar com aviso' from unnest(array['GRUPOLANCE','TURANI','BENEDETTO','PAULOBOTELHO','MARCUSVINICIUS','ELEILOES','BASTON',
  'HATORYLEIL','UBERLANDIALEILOES','FLAVIOCOSTA','CENTRALSUL','SANTOSMORAES','NASARLEILOES','DFLEILOES','BRASILIALEIL','RICARDOGOMESLEIL',
  'DEPAULALEILOES','RYMERLEILOES','FABIANOAYUPP','LEILOESARAUJO','CASAFORTELEIL','RAPIDAOVENDE']) f
on conflict (fonte) do nothing;

alter table public.veiculos_leilao add column if not exists exibir_com_aviso boolean not null default false;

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
  if coalesce(new.status_patio, 'indefinido') = 'indefinido'
     and public.veiculo_entrega_voluntaria(new.origem_venda, new.raw, new.titulo) then
    new.status_patio := 'confirmado';
    new.status_patio_motivo := case when new.origem_venda = 'patio'
      then 'origem pátio (detran/removido/apreendido) — bem já recolhido'
      else 'entrega voluntária: comitente ' || replace(new.origem_venda, '_', ' ') || ' (sem execução)' end;
  elsif coalesce(new.status_patio, 'indefinido') = 'indefinido'
     and new.origem_venda = 'nao_identificado'
     and not public.veiculo_sinal_retomada(coalesce(new.titulo, '') || ' ' || coalesce(new.descricao, '')) then
    new.status_patio := 'nao_confirmado';
    new.status_patio_motivo := 'origem não identificada e sem sinal de retomada pendente — pátio não confirmado';
  elsif new.status_patio = 'nao_confirmado'
     and new.origem_venda = 'judicial'
     and public.veiculo_posse_com_pessoa(coalesce(new.titulo, '') || ' ' || coalesce(new.descricao, '')) then
    new.status_patio := 'indefinido';
    new.status_patio_motivo := 'judicial com o bem em poder de depositário/executado — precisa de retomada';
  end if;
  new.exibir_com_aviso := coalesce(new.status_patio, 'indefinido') = 'indefinido'
    and coalesce(new.status_patio_motivo, '') not like '%precisa de retomada%'
    and not public.veiculo_posse_com_pessoa(coalesce(new.titulo, '') || ' ' || coalesce(new.descricao, ''))
    and exists (select 1 from public.veiculo_fonte_com_aviso f where f.fonte = new.fonte);
  return new;
end $function$;

-- O gatilho dispara em status_patio: regravar o mesmo valor calcula a coluna nova (~350 linhas).
update public.veiculos_leilao set status_patio = status_patio
 where ativo and status_patio = 'indefinido' and fonte in (select fonte from public.veiculo_fonte_com_aviso);

create or replace view public.veiculos_vitrine with (security_invoker = false) as
 select id, titulo, marca, marca_busca, modelo, ano_fabricacao, ano_modelo, km, valor_minimo, valor_avaliacao, valor_fipe,
    fipe_status, fipe_mes_referencia, desconto_percentual, desconto_fipe_percentual, modalidade, origem_venda, forma_pagamento,
    cidade, estado,
    ( select coalesce(jsonb_agg(to_jsonb((('/api/img-proxy?veiculo='::text || v.id) || '&i='::text) || (o.n - 1)) order by o.n), '[]'::jsonb)
        from jsonb_array_elements_text(case when jsonb_typeof(v.fotos) = 'array' then v.fotos else '[]'::jsonb end) with ordinality o(u, n)
       where o.u ~ '^https?://' and o.u !~* 'no-image|nao-?disp|sem-?foto|placeholder') as fotos,
    data_leilao, sinistro, is_sucata, financiavel, combustivel, cambio, cor, opcionais, motor_alerta, motor_status, ipva_situacao,
    tipo_veiculo, resultado_leilao, valor_lance_vencedor, teve_lance, status_patio, ativo, criado_em, atualizado_em, fipe_codigo,
    fipe_atualizado_em, fipe_faixa_min, fipe_faixa_max, valor_minimo_2, data_leilao_2, valor_piso_proposta,
    exibir_com_aviso
   from public.veiculos_leilao v
  where status_patio in ('confirmado', 'nao_confirmado') or exibir_com_aviso;

-- Os índices parciais de 13/12 têm o predicado antigo (só 'confirmado') e não servem à view nova: sem estes, volta o timeout de 3 s.
create index if not exists veiculos_vitrine2_lista_idx on public.veiculos_leilao (atualizado_em desc nulls last) include (data_leilao)
  where ativo and (status_patio in ('confirmado', 'nao_confirmado') or exibir_com_aviso) and (is_sucata is null or not is_sucata);
create index if not exists veiculos_vitrine2_cidades_idx on public.veiculos_leilao (estado, cidade)
  where ativo and (status_patio in ('confirmado', 'nao_confirmado') or exibir_com_aviso) and cidade is not null and estado is not null;
