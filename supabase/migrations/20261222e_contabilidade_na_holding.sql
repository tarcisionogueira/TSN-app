-- 22/12 (dono + arena): conciliação bancária, DRE e a comunicação com a contabilidade (Maxximus) passaram para a
-- HOLDING. Neste app ficam só as vendas e a emissão fiscal. A holding já entregou novembro e dezembro de 2026 à
-- Maxximus (dono, 22/12): daqui o contador não recebe mais nada, nem pelo cron mensal nem pelo botão "Enviar".
--
-- Só create/insert: nada é apagado. As tabelas conciliacao_* ficam congeladas como histórico; apagá-las é decisão do dono.

-- 1) A regra, como DADO (auditoria_regras_negocio cobra o aplicada_por).
insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values (
  'financeiro.conciliacao_e_contabilidade_na_holding',
  '{"corte": "2026-11"}'::jsonb,
  'Conciliação, DRE e envio à contabilidade são da HOLDING desde a competência 2026-11. O app não envia pacote ao contador de competência >= corte (cron mensal e botão Enviar). No app ficam vendas e notas fiscais.',
  array['contabilidade_envio_permitido'],
  true
)
on conflict (chave) do nothing;

-- 2) A trava. Regra ativa e competência >= corte → false. Sem regra ativa → true (comportamento antigo).
create or replace function public.contabilidade_envio_permitido(p_competencia text)
returns boolean
language sql
stable
set search_path to 'public'
as $$
  -- SEM security definer de propósito: quem chama é o servidor com a service key; um anônimo só veria o que a RLS
  -- de regra_negocio já deixa ver.
  select not exists (
    select 1 from regra_negocio
     where chave = 'financeiro.conciliacao_e_contabilidade_na_holding' and ativo
       and p_competencia >= coalesce(valor->>'corte', '0000-00')
  );
$$;

-- 3) Carimbos: novembro e dezembro foram entregues PELA HOLDING (não pelo app). Segunda trava, para o dedup antigo.
insert into public.sistema_heartbeat (chave, ultimo_em, detalhe)
values ('contabilidade_envio_2026-11', now(), 'entregue pela holding (dono, 22/12) — o app não envia'),
       ('contabilidade_envio_2026-12', now(), 'entregue pela holding (dono, 22/12) — o app não envia')
on conflict (chave) do nothing;

-- 4) O selo "a classificar" sai do "precisa de você": classificar lançamento agora é trabalho da holding.
create or replace function public.admin_precisa_de_voce()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_cb int; v_travados int; v_chamados int; v_zeradas int;
begin
  if not public.is_admin() then
    raise exception 'acesso restrito a administradores' using errcode = '42501';
  end if;
  begin
    select count(*) into v_cb from chargebacks where status = 'aberto';
  exception when others then v_cb := null; end;
  begin
    select count(*) into v_travados from cliente_travou(7);
  exception when others then v_travados := null; end;
  begin
    select count(*) into v_chamados from chamados c
     where c.status = 'aberto' and c.criado_em < now() - interval '3 days'
       and exists (select 1 from chamados_mensagens m where m.chamado_id = c.id and m.autor_tipo = 'cliente');
  exception when others then v_chamados := null; end;
  select (valor #>> '{}')::int into v_zeradas from cache_resumo
   where chave = 'fontes_zeradas' and calculado_em > now() - interval '36 hours';
  return jsonb_build_object(
    'Financeiro',  jsonb_build_object('chargebacks', v_cb),
    'Início',      jsonb_build_object('clientes_travados', v_travados, 'chamados_sem_resposta', v_chamados),
    'Operacional', jsonb_build_object('fontes_zeradas', v_zeradas),
    'lido_em', now()
  );
end $function$;
