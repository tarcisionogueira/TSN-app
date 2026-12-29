-- E-mail de oportunidades (29/12, dono): frequência pela abertura, aviso antes da pausa, pergunta da cidade, botão do
-- WhatsApp e teste de assunto × horário.

-- Qual versão a pessoa recebeu ('imovel|cedo' = assunto com o melhor imóvel, envio das 8h).
alter table public.emails_log add column if not exists variante text;
-- Escreveu no WhatsApp pelo botão do e-mail. Fica fora de `origem`, que significa ANÚNCIO em wa_veio_de_campanha e nos relatórios.
alter table public.wa_conversas add column if not exists email_origem_em timestamptz;

-- Sinais da régua. A janela (quantos envios seguidos contam) vem da configuração, não do corpo da função.
create or replace function public.alertas_sinais_oportunidades(p_user_ids uuid[], p_janela integer default 4)
returns table(user_id uuid, ultima_atividade timestamptz, ultimo_clique timestamptz, imediatos_7d integer,
              enviados_ult integer, abertos_ult integer, ultima_abertura timestamptz, ultimo_aberto boolean,
              perguntou_continuar_em timestamptz, perguntou_cidade_em timestamptz)
language sql stable security definer set search_path to 'public'
as $function$
  select ids.uid,
    (select max(e.criado_em) from public.eventos_atividade e
      where e.user_id = ids.uid and e.criado_em > now() - interval '90 days' and e.rota is not null),
    l.clique, coalesce(l.imed, 0), coalesce(u.env, 0), coalesce(u.abr, 0), l.abertura, coalesce(u.ult, false), l.continuar, l.cidade
  from (select unnest(p_user_ids) as uid) ids
  left join lateral (
    select max(x.clicado_em) clique,
           max(x.aberto_em) filter (where x.tipo = 'oportunidades') abertura,
           (count(*) filter (where x.tipo = 'oportunidade_imediata' and x.enviado_em > now() - interval '7 days'))::int imed,
           max(x.enviado_em) filter (where x.tipo = 'oportunidades_continuar') continuar,
           max(x.enviado_em) filter (where x.tipo = 'oportunidades_cidade') cidade
      from public.emails_log x where x.user_id = ids.uid
  ) l on true
  left join lateral (
    select count(*)::int env, count(y.aberto_em)::int abr, bool_or(y.aberto_em is not null) filter (where y.rn = 1) ult from (
      select z.aberto_em, row_number() over (order by z.enviado_em desc) rn from public.emails_log z
       where z.user_id = ids.uid and z.tipo = 'oportunidades' order by z.enviado_em desc limit greatest(p_janela, 1)) y
  ) u on true;
$function$;
revoke all on function public.alertas_sinais_oportunidades(uuid[], integer) from public, anon, authenticated;
grant execute on function public.alertas_sinais_oportunidades(uuid[], integer) to service_role;

-- Cidades com imóvel que entraria no e-mail (desconto de 40% ou mais): alimenta os botões da pergunta.
create or replace function public.cidades_com_oportunidade()
returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('cidade', c, 'uf', e, 'n', n) order by n desc), '[]'::jsonb) from (
    -- Grafia com acento primeiro: a mesma cidade chega como "Nova Iguacu" e "Nova Iguaçu", conforme o leiloeiro.
    select coalesce(mode() within group (order by cidade) filter (where cidade ~ '[À-ÖØ-öø-ÿ]' and cidade !~ '\u00a0'),
                    mode() within group (order by cidade)) c,
           estado e, count(*)::int n
      from public.imoveis_leilao
     where ativo and desconto_percentual >= 40 and coalesce(cidade_norm, '') <> '' and estado ~ '^[A-Z]{2}$'
     group by cidade_norm, estado having count(*) >= 3) t;
$function$;
revoke all on function public.cidades_com_oportunidade() from public, anon, authenticated;
grant execute on function public.cidades_com_oportunidade() to service_role;

-- Resultado do teste: `select * from email_oportunidades_teste();`
create or replace function public.email_oportunidades_teste(p_desde timestamptz default '2026-12-29')
returns table(assunto text, horario text, enviados bigint, abertos bigint, pct_aberto numeric, clicados bigint, pct_clicado numeric)
language sql stable security definer set search_path to 'public'
as $function$
  select split_part(variante, '|', 1), split_part(variante, '|', 2), count(*), count(aberto_em),
         round(100.0 * count(aberto_em) / count(*), 1), count(clicado_em), round(100.0 * count(clicado_em) / count(*), 1)
    from public.emails_log
   where tipo = 'oportunidades' and variante is not null and enviado_em >= p_desde and enviado_em < now() - interval '24 hours'
   group by grouping sets ((split_part(variante, '|', 1), split_part(variante, '|', 2)), (split_part(variante, '|', 1)), (split_part(variante, '|', 2)))
   order by 1 nulls last, 2 nulls last;
$function$;
revoke all on function public.email_oportunidades_teste(timestamptz) from public, anon, authenticated;
grant execute on function public.email_oportunidades_teste(timestamptz) to service_role;

-- As duas perguntas também contam no limite semanal de e-mails por pessoa.
do $$
declare d text := pg_get_functiondef('public.email_campanha_permitida'::regproc);
begin
  if position('oportunidades_cidade' in d) = 0 then
    d := replace(d, $x$('oportunidades', 'oportunidade_imediata')$x$, $x$('oportunidades', 'oportunidade_imediata', 'oportunidades_cidade', 'oportunidades_continuar')$x$);
    if position('oportunidades_cidade' in d) = 0 then raise exception 'email_campanha_permitida mudou: ajustar a mão'; end if;
    execute d;
  end if;
end $$;

-- Funil do WhatsApp ganha a linha do e-mail.
do $$
declare d text := pg_get_functiondef('public.wa_funil'::regproc);
begin
  if position('email_origem_em' in d) = 0 then
    d := replace(d, $x$from c
  union all select 'respondidas pela IA'$x$, $x$from c
  union all select 'vindas do e-mail', (select count(*) from wa_conversas where email_origem_em > now() - make_interval(days => p_dias)), 'escreveram pelo botão do e-mail de oportunidades'
  union all select 'respondidas pela IA'$x$);
    if position('email_origem_em' in d) = 0 then raise exception 'wa_funil mudou: ajustar a mão'; end if;
    execute d;
  end if;
end $$;

-- Quatro envios sem abertura (eram sete) antes da pausa; metade da dose diária em cada horário.
insert into public.app_config (key, value)
select 'cadencia_email', '{"pausa_apos_sem_abrir": 4}'
on conflict (key) do update set value = (app_config.value::jsonb || '{"pausa_apos_sem_abrir": 4}'::jsonb)::text;

-- Instrução do dono para a IA do WhatsApp.
insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select 'qualificacao', 'Quem chega pelo botão do e-mail de oportunidades já tem conta e recebe nossos imóveis por e-mail: não pergunte como nos conheceu nem peça cadastro. Reconheça em meia frase que veio pelo e-mail, descubra o que falta (objetivo, cidade, reserva e se quer aprender ou que a equipe faça) e conduza para UMA solução: Assessoria, curso ou Investidor Pro mensal.',
  'Dono, 29/12: botão do WhatsApp no e-mail de oportunidades para vender a assessoria, o curso ou a mensalidade.', 'dono', 'ativa', 1, now()
where not exists (select 1 from public.ia_diretrizes where regra like 'Quem chega pelo botão do e-mail de oportunidades%');
