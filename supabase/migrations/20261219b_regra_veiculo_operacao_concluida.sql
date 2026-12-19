-- 19/12 (dono): "assim como para um imóvel é a matrícula e a posse, para um veículo é a retirada e a transferência,
-- para dar como concluída a operação". Veículo retirado e aguardando o documento de transferência (dentro do prazo
-- do edital) segue EM ANDAMENTO. Concluído = etapa 'documentado' (documento em nome) ou 'concluido'.
-- A tela de Assessorados e o painel de totais (api/admin-assessorados.js, api/_agenda-leiloes.js: VEICULO_CONCLUIDO)
-- espelham esta lista; mudou aqui, mude lá no mesmo commit.
insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('veiculo.operacao_concluida',
        '{"etapas": ["documentado", "concluido"]}'::jsonb,
        'Operação de veículo só é concluída com retirada E transferência (documento em nome), paralelo de posse + registro do imóvel.',
        array['veiculo_operacao_concluida'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

create or replace function public.veiculo_operacao_concluida(p_etapa text)
returns boolean language sql stable set search_path = public as $$
  select coalesce(p_etapa = any (select jsonb_array_elements_text(valor->'etapas')
                                   from public.regra_negocio where chave = 'veiculo.operacao_concluida' and ativo), false)
$$;
