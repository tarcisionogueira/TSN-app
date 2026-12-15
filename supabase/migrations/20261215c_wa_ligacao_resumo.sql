-- A IA APRENDE COM A LIGAÇÃO (15/12, dono): gravação avisada → transcrição → resumo e dossiê; o áudio é apagado em seguida.
-- O resumo NÃO vai para chamados_mensagens: o cliente com conta lê as mensagens do próprio chamado.
alter table public.wa_ligacoes
  add column if not exists gravacao_status text check (gravacao_status in ('enviando','pendente','processando','pronta','sem_fala','falhou')),
  add column if not exists gravacao_path text,
  add column if not exists gravacao_em timestamptz,
  add column if not exists gravacao_tentativas integer not null default 0,
  add column if not exists gravacao_erro text,
  add column if not exists transcricao text,
  add column if not exists resumo jsonb;
create index if not exists wa_ligacoes_gravacao_idx on public.wa_ligacoes (gravacao_em) where gravacao_path is not null or gravacao_status in ('enviando','pendente','processando');

-- Dossiê (só equipe, trava já existente na função): acrescenta as últimas ligações. Troca pontual sobre o corpo vigente;
-- se o ponto de encaixe não existir exatamente uma vez, falha em vez de gravar função errada.
do $mig$
declare f text := pg_get_functiondef('public.dossie_do_chamado(uuid)'::regprocedure); alvo text := '    ''inscricoes'', coalesce((';
begin
  if position('''ligacoes''' in f) > 0 then return; end if;
  if (length(f) - length(replace(f, alvo, ''))) <> length(alvo) then raise exception 'ponto de encaixe do dossiê não encontrado'; end if;
  execute replace(f, alvo, $novo$    'ligacoes', case when v_wa.telefone is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('em', l.criado_em, 'por', l.iniciada_por_nome, 'duracao_s', l.duracao_s,
               'gravacao', l.gravacao_status, 'resumo', l.resumo, 'transcricao', l.transcricao) order by l.criado_em desc)
        from (select * from wa_ligacoes x where x.telefone = v_wa.telefone and x.duracao_s > 0 order by x.criado_em desc limit 5) l), '[]'::jsonb) end,
$novo$ || alvo);
end $mig$;
