-- DIRETRIZES DA IA (22/12, dono): "armazenar esse aprendizado da IA para ele melhorar sempre na argumentação,
-- aprender de acordo com as instruções que eu passo e com a evolução da conversa".
--
-- Até aqui o aprendizado morava em dois lugares que não se falavam:
--  (a) instrução do dono → texto fixo no código do prompt (centenas de "(dono, dd/mm)" espalhados), invisível
--      no Admin e sem medida de se a IA cumpre;
--  (b) lição do supervisor → rodada inteira em aprendizado_sugestoes, e o respondedor injetava só as 3 ÚLTIMAS
--      rodadas aprovadas: a 4ª aprovação apagaria do prompt, calada, tudo o que foi aprovado em 12/12.
-- E o próprio supervisor trazia regra do dono vencida no prompt dele ("a IA não oferece reunião"), contrária à
-- campanha da Assessoria de hoje.
--
-- Agora: UMA linha por regra. `ativa` entra no prompt da IA e no do supervisor; `proposta` espera o dono;
-- `arquivada` sai. O supervisor propõe (nunca ativa sozinho: conversa é texto de terceiros) e AUDITA cada regra
-- ativa nas conversas da semana (`ultima_auditoria`), que é o que diz se a regra pegou.

create table if not exists public.ia_diretrizes (
  id               bigserial primary key,
  canal            text not null default 'whatsapp' check (canal in ('whatsapp', 'todos')),
  tema             text not null default 'conversa' check (tema in ('qualificacao', 'pagamento', 'oferta', 'preco', 'imoveis', 'evento', 'tom', 'conversa')),
  regra            text not null check (length(regra) between 10 and 500),
  porque           text check (porque is null or length(porque) <= 600),
  origem           text not null check (origem in ('dono', 'supervisor')),
  status           text not null default 'proposta' check (status in ('ativa', 'proposta', 'arquivada')),
  prioridade       smallint not null default 2 check (prioridade between 1 and 3),  -- 1 = do dono, vale acima das outras
  substitui_id     bigint references public.ia_diretrizes(id),
  sugestao_id      uuid references public.aprendizado_sugestoes(id) on delete set null,
  criado_em        timestamptz not null default now(),
  decidido_em      timestamptz,
  ultima_auditoria jsonb   -- {em, conversas, violadas, exemplo}: última vez que o supervisor conferiu a regra nas conversas
);
alter table public.ia_diretrizes enable row level security;  -- sem política: só o servidor; o Admin usa as RPCs abaixo
create index if not exists ia_diretrizes_status_idx on public.ia_diretrizes (status, canal);

-- ── RPCs do Admin (mesmo padrão de admin_aprendizado_sugestoes: SECURITY DEFINER + checagem de role) ──
create or replace function public.admin_ia_diretrizes()
 returns setof public.ia_diretrizes
 language sql stable security definer set search_path to 'public'
as $function$
  select * from public.ia_diretrizes
   where exists (select 1 from public.perfis p where p.id = auth.uid() and p.role = 'admin')
     and (status <> 'arquivada' or decidido_em > now() - interval '30 days')
   order by case status when 'proposta' then 0 when 'ativa' then 1 else 2 end, prioridade, criado_em desc
$function$;

-- Ativar / arquivar. Ativar uma que SUBSTITUI outra arquiva a antiga junto (não ficam duas regras brigando no prompt).
-- Devolve a linha mudada: sem admin, sem linha — e a tela sabe que não mudou (forma nº 3).
create or replace function public.admin_ia_diretriz_decidir(p_id bigint, p_status text)
 returns setof public.ia_diretrizes
 language plpgsql security definer set search_path to 'public'
as $function$
declare v public.ia_diretrizes;
begin
  if not exists (select 1 from public.perfis p where p.id = auth.uid() and p.role = 'admin') then return; end if;
  if p_status not in ('ativa', 'arquivada', 'proposta') then raise exception 'status inválido: %', p_status; end if;
  update public.ia_diretrizes set status = p_status, decidido_em = now() where id = p_id returning * into v;
  if v.id is null then return; end if;
  if p_status = 'ativa' and v.substitui_id is not null then
    update public.ia_diretrizes set status = 'arquivada', decidido_em = now() where id = v.substitui_id and status = 'ativa';
  end if;
  return next v;
end
$function$;

-- Regra escrita pelo dono na tela: nasce ATIVA (quem escreveu é quem aprova) e com prioridade 1.
create or replace function public.admin_ia_diretriz_criar(p_regra text, p_tema text default 'conversa', p_porque text default null)
 returns setof public.ia_diretrizes
 language sql security definer set search_path to 'public'
as $function$
  insert into public.ia_diretrizes (regra, tema, porque, origem, status, prioridade, decidido_em)
  select btrim(p_regra), coalesce(nullif(p_tema, ''), 'conversa'), nullif(btrim(coalesce(p_porque, '')), ''), 'dono', 'ativa', 1, now()
   where exists (select 1 from public.perfis p where p.id = auth.uid() and p.role = 'admin')
  returning *
$function$;

revoke execute on function public.admin_ia_diretrizes() from public, anon;
revoke execute on function public.admin_ia_diretriz_decidir(bigint, text) from public, anon;
revoke execute on function public.admin_ia_diretriz_criar(text, text, text) from public, anon;
grant  execute on function public.admin_ia_diretrizes() to authenticated;
grant  execute on function public.admin_ia_diretriz_decidir(bigint, text) to authenticated;
grant  execute on function public.admin_ia_diretriz_criar(text, text, text) to authenticated;

-- ── Carga inicial ──
-- 1) Instruções do dono que estavam só no código ou na memória das sessões.
insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select * from (values
  ('pagamento', 'Pergunte QUANTO a pessoa tem de reserva para a operação. Não pergunte se ela prefere à vista, financiado ou parcelado, não ofereça imóvel pelo parcelamento e não diga que uma forma dá mais lucro: depende do uso do imóvel e da reserva, e quem orienta é o assessor. Se ela contar como quer pagar, registre e não pergunte de novo.',
   'Dono, 22/12: muita gente prefere comprar à vista. Em Vitória/ES a IA perguntou a forma de pagamento 3 vezes, mesmo com a pessoa dizendo "o que for melhor".', 'dono', 'ativa', 1::smallint, now()),
  ('preco', 'Na Assessoria, quando perguntarem o preço, diga o valor do catálogo (parcelado e à vista) e o êxito por faixa, e na MESMA mensagem convide para a conversa com o especialista. Contrato e prazo ficam para a reunião.',
   'Dono, 22/12: leads ouviam respostas diferentes ("na reunião" × o preço).', 'dono', 'ativa', 1::smallint, now()),
  ('tom', 'Chame o plano de "Investidor Pro". Nunca escreva "top 2" ou "top2" para a pessoa.',
   'Dono, 15/12: top2 é só a chave interna do sistema.', 'dono', 'ativa', 1::smallint, now()),
  ('evento', 'Sobre a palestra retransmitida, diga só "palestra" ou "transmissão": nem "ao vivo", nem "gravação". O link de acesso sai individual pelo WhatsApp, 10 minutos antes.',
   'Dono, 16/12, depois de um participante reclamar que era aula gravada.', 'dono', 'ativa', 1::smallint, now())
) v(tema, regra, porque, origem, status, prioridade, decidido_em)
where not exists (select 1 from public.ia_diretrizes where origem = 'dono');

-- 2) As 20 lições do supervisor já aprovadas (12, 16 e 17/12), uma por linha, para não sumirem na próxima aprovação.
insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, sugestao_id, decidido_em)
select 'conversa', left(coalesce(e->>'titulo', '') || ': ' || coalesce(e->>'acao', ''), 500), left(e->>'porque', 600),
       'supervisor', 'ativa', 2, s.id, now()
  from public.aprendizado_sugestoes s, jsonb_array_elements(s.detalhe->'sugestoes') e
 where s.escopo = 'whatsapp_sdr' and s.aplicado and length(coalesce(e->>'acao', '')) >= 10
   and not exists (select 1 from public.ia_diretrizes d where d.sugestao_id = s.id);
