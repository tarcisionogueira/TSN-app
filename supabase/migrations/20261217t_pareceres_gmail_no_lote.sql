-- 17/12 — Pareceres do escritório que chegaram só pelo Gmail (antes do Apoio jurídico do app) passam a aparecer no
-- card "3. Parecer do Jurídico" do lote, quando o lote está no acervo. Cruzamento por endereço/unidade/data do leilão
-- feito na sessão: dos 11 pareceres, só os 2 de Guarulhos (leilão de 01/09/2026) têm lote no acervo; os outros são de
-- 2025 a 06/2026, antes de o acervo guardar lote vencido, e seguem só como lições gerais (20261217s).
create table if not exists public.parecer_externo (
  id bigserial primary key,
  ref text unique not null,          -- identificador estável da origem (evita duplicar ao reaplicar)
  imovel_id text not null,
  recebido_em timestamptz not null,
  titulo text, veredito text, resumo text, texto text,
  arquivos jsonb not null default '[]'::jsonb,  -- [{nome, arquivo}] no bucket documentos ou [{nome, url}]
  criado_em timestamptz not null default now()
);
alter table public.parecer_externo enable row level security;  -- sem política: só a função abaixo lê
create index if not exists parecer_externo_imovel on public.parecer_externo (imovel_id);

-- As linhas (2 pareceres de Guarulhos) foram gravadas direto no banco em 17/12: o texto do parecer é documento do
-- cliente e o repositório é público, então o conteúdo NÃO fica versionado aqui.

create or replace function public.pareceres_do_imovel(p_imovel uuid)
returns table(origem text, recebido_em timestamptz, titulo text, veredito text, resumo text, concordancia smallint,
              licoes int, texto text, arquivos jsonb)
language sql
stable
security definer
set search_path to 'public'
as $$
  select 'pre_leilao', e.criado_em, e.assunto, p.veredito_advogado, p.resumo_advogado, p.concordancia, p.licoes,
         left(e.texto, 3000),
         coalesce((select jsonb_agg(jsonb_build_object('nome', a->>'nome', 'arquivo', a->>'arquivo'))
                     from jsonb_array_elements(coalesce(e.anexos, '[]'::jsonb)) a where a->>'arquivo' is not null), '[]'::jsonb)
    from public.parecer_pre_leilao_lido p
    join public.email_caixa e on e.id = p.email_id
   where p.imovel_id = p_imovel::text
     and coalesce(p.veredito_advogado, '') <> 'nao_parecer'
     and p.motivo in ('ok', 'sem_licao')
     and (public.is_admin() or public.is_equipe())
  union all
  select 'caso', d.criado_em, d.titulo, null, d.resumo, null, null, null,
         jsonb_build_array(jsonb_build_object('nome', coalesce(d.nome, d.titulo), 'arquivo', d.storage_path))
    from public.caso_documentos d
    join public.casos c on c.id = d.caso_id
   where c.imovel_id = p_imovel::text
     and d.tipo = 'parecer_juridico' and d.storage_path is not null
     and (public.is_admin() or public.is_equipe())
  union all
  select 'gmail', x.recebido_em, x.titulo, x.veredito, x.resumo, null, null, x.texto, x.arquivos
    from public.parecer_externo x
   where x.imovel_id = p_imovel::text
     and (public.is_admin() or public.is_equipe())
  order by 2 desc;
$$;

