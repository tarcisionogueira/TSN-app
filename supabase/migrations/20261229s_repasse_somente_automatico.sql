-- 29/12 (dono): fim do saque avulso e do pagamento manual ao parceiro. O repasse sai só pelo automático
-- (split na venda, status 'repassado_split', que esta trava NÃO alcança). Trava no ledger, e não em
-- `saque_avaliar`, porque o split usa aquele avaliador ("mesmas_do_saque") e pararia junto.
-- Recusar ('cancelado') continua possível. Para religar: regra 'repasse.somente_automatico' com ativo=false.
insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('repasse.somente_automatico', '{"ativo":true}',
  'Parceiro não pede saque e a equipe não paga saque à mão: o repasse é automático, na conta Asaas da empresa dele. O que não couber no split fica no saldo até existir a transferência automática (aguarda a contabilidade).',
  array['saque_manual_bloqueado'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

create or replace function public.saque_manual_bloqueado() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if new.tipo = 'saque' and new.status in ('solicitado', 'aguardando_pj', 'sacado')
     and (tg_op = 'INSERT' or new.status is distinct from old.status)
     and coalesce((public.regra('repasse.somente_automatico')->>'ativo')::boolean, false) then
    raise exception 'O saque por pedido foi encerrado: o repasse é automático, na conta Asaas da empresa.'
      using errcode = 'P0001';
  end if;
  return new;
end; $$;

create or replace trigger saque_manual_bloqueado
  before insert or update of status on public.saldo_lancamentos
  for each row execute function public.saque_manual_bloqueado();
