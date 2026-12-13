-- Assinatura de plano: mesma regra do #669 (dono, 13/12: "faça o mesmo para a assinatura de plano").
-- O chargeback continua suspendendo o plano e estornando as comissões na hora (o dinheiro saiu), mas agora
-- guarda o estado de antes, e a disputa GANHA (Asaas PAYMENT_AWAITING_CHARGEBACK_REVERSAL) devolve:
--   plano (role, vencimento, ciclo, inadimplência), prazo LGPD dos documentos e as comissões da rede.

alter table public.chargebacks add column if not exists perfil_antes jsonb;
alter table public.chargebacks add column if not exists docs_sem_expiracao uuid[];
alter table public.chargebacks add column if not exists revertido_em timestamptz;
alter table public.chargebacks add column if not exists reversao jsonb;

-- Chamado pelo webhook DEPOIS de gravar o dossiê e ANTES de suspender/estornar. Idempotente: a foto é a do
-- primeiro evento da disputa (REQUESTED → DISPUTE chegam como entregas separadas do mesmo pagamento).
CREATE OR REPLACE FUNCTION public.chargeback_guardar_estado(p_gateway text, p_gateway_payment_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cb record; v_p record; v_docs uuid[]; v_com int;
begin
  select * into v_cb from public.chargebacks where gateway = p_gateway and gateway_payment_id = p_gateway_payment_id for update;
  if not found then return jsonb_build_object('ok', false, 'erro', 'chargeback_nao_registrado'); end if;
  if v_cb.perfil_antes is null and v_cb.user_id is not null then
    select role, role_anterior, plano_vencimento, plano_ciclo, ciclo_agendado, inadimplente_desde
      into v_p from public.perfis where id = v_cb.user_id;
    select array_agg(id) into v_docs from public.usuario_docs where user_id = v_cb.user_id and expira_em is null;
    update public.chargebacks set
      perfil_antes = jsonb_build_object('role', v_p.role, 'role_anterior', v_p.role_anterior,
        'plano_vencimento', v_p.plano_vencimento, 'plano_ciclo', v_p.plano_ciclo,
        'ciclo_agendado', v_p.ciclo_agendado, 'inadimplente_desde', v_p.inadimplente_desde),
      docs_sem_expiracao = coalesce(v_docs, '{}')
     where id = v_cb.id;
  end if;
  update public.comissoes set status_antes_estorno = status
   where gateway_payment_id = p_gateway_payment_id and gateway = 'rede'
     and status <> 'cancelado' and status_antes_estorno is null;
  get diagnostics v_com = row_count;
  -- comissão ainda 'a_liberar' não ganha lançamento negativo: o trigger saldo_lancamento_segura_ate_receber
  -- CANCELA a original. Guardar o status dela é o que permite devolvê-la.
  update public.saldo_lancamentos set status_antes_estorno = status
   where tipo in ('comissao_rede','comissao_infinito','comissao_venda') and status <> 'cancelado' and status_antes_estorno is null
     and origem_id like replace(replace(replace(p_gateway_payment_id, '\', '\\'), '%', '\%'), '_', '\_') || '-%';
  return jsonb_build_object('ok', true, 'foto_perfil', v_cb.perfil_antes is null and v_cb.user_id is not null, 'comissoes', v_com);
end; $function$;

-- Disputa ganha. Só devolve o plano se o perfil ainda está na suspensão que a disputa causou
-- (explorador com role_anterior = o plano de antes); se mudou (assinou outro plano, foi ajustado à mão),
-- não sobrescreve e devolve 'perfil_mudou' para a equipe conferir. As comissões voltam em qualquer caso.
CREATE OR REPLACE FUNCTION public.reativar_plano_chargeback(p_gateway text, p_gateway_payment_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_cb record; v_p record; v_a jsonb; v_plano text := 'sem_foto'; v_docs int := 0; v_com int := 0; v_est int := 0; v_res jsonb;
begin
  select * into v_cb from public.chargebacks where gateway = p_gateway and gateway_payment_id = p_gateway_payment_id for update;
  if not found then return jsonb_build_object('ok', true, 'ignorado', 'sem_chargeback'); end if;
  if v_cb.revertido_em is not null then return jsonb_build_object('ok', true, 'ja_revertido', true, 'reversao', v_cb.reversao); end if;
  v_a := v_cb.perfil_antes;

  if v_a is not null and v_cb.user_id is not null then
    select role, role_anterior into v_p from public.perfis where id = v_cb.user_id for update;
    if v_a->>'role' not in ('top2','assessorado','clube','top2_anual','assessorado_anual','clube_anual') then
      v_plano := 'nao_era_pagante';
    elsif v_p.role = 'explorador' and v_p.role_anterior is not distinct from v_a->>'role' then
      update public.perfis set
        role = v_a->>'role',
        role_anterior = v_a->>'role_anterior',
        plano_vencimento = (v_a->>'plano_vencimento')::date,
        plano_ciclo = coalesce(v_a->>'plano_ciclo', plano_ciclo),
        ciclo_agendado = v_a->>'ciclo_agendado',
        inadimplente_desde = (v_a->>'inadimplente_desde')::date
       where id = v_cb.user_id;
      update public.usuario_docs set expira_em = null
       where id = any(coalesce(v_cb.docs_sem_expiracao, '{}')) and expira_em is not null;
      get diagnostics v_docs = row_count;
      v_plano := 'restaurado';
    else
      v_plano := 'perfil_mudou';
    end if;
  end if;

  -- comissões da rede: o lançamento de estorno é anulado (sai do saldo) e a comissão volta ao status de antes
  with e as (
    update public.saldo_lancamentos set status = 'cancelado'
     where tipo = 'estorno_comissao' and status <> 'cancelado'
       and origem_id like 'estorno-' || replace(replace(replace(p_gateway_payment_id, '\', '\\'), '%', '\%'), '_', '\_') || '-%'
    returning 1
  ) select count(*) into v_est from e;
  with o as (
    update public.saldo_lancamentos set status = status_antes_estorno, status_antes_estorno = null
     where tipo in ('comissao_rede','comissao_infinito','comissao_venda') and status = 'cancelado' and status_antes_estorno is not null
       and origem_id like replace(replace(replace(p_gateway_payment_id, '\', '\\'), '%', '\%'), '_', '\_') || '-%'
    returning 1
  ) select v_est + count(*) into v_est from o;
  with c as (
    update public.comissoes set status = status_antes_estorno, status_antes_estorno = null,
      referencia = 'Restaurada: disputa (chargeback) ganha pela BidPro'
     where gateway_payment_id = p_gateway_payment_id and gateway = 'rede'
       and status = 'cancelado' and status_antes_estorno is not null
    returning 1
  ) select count(*) into v_com from c;

  v_res := jsonb_build_object('plano', v_plano, 'documentos', v_docs, 'estornos_anulados', v_est, 'comissoes_restauradas', v_com);
  update public.chargebacks set status = 'ganho', revertido_em = now(), reversao = v_res, atualizado_em = now() where id = v_cb.id;
  return jsonb_build_object('ok', true) || v_res;
end; $function$;

revoke all on function public.chargeback_guardar_estado(text, text) from public, anon, authenticated;
revoke all on function public.reativar_plano_chargeback(text, text) from public, anon, authenticated;
