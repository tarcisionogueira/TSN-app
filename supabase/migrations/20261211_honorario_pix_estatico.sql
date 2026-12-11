-- HONORÁRIO ACIMA DO TETO DO BOLETO → PIX ESTÁTICO DA CONTA (11/12, dono):
-- "quando o valor dos honorários passar esse valor do boleto enviarei um Pix estático da conta e através da
-- conciliação bancária você compensa o pagamento".
--
-- Fluxo: a tela de pagamento (PagarHonorario) pede /api/honorario-pix, que grava um PEDIDO aqui com o valor exato
-- e devolve o QR/copia-e-cola da chave Pix da conta (app_config.pix_estatico_conta). O extrato do Banco Inter entra
-- todo dia em conciliacao_lancamento (/api/conciliacao-sync-cron), e `honorario_pix_conciliar()` dá a baixa quando
-- acha UM crédito Pix com o valor exato a partir da data do pedido. Dois ou mais candidatos = 'ambiguo': a baixa
-- automática não escolhe, a equipe confirma em Admin › Honorários (recebimento manual). Nada é baixado por aproximação.

create table if not exists public.honorario_pix_pedidos (
  id uuid primary key default gen_random_uuid(),
  arrematacao_id uuid not null references public.arrematacoes(id) on delete cascade,
  valor numeric(14,2) not null check (valor > 0),
  txid text not null,
  status text not null default 'aguardando' check (status in ('aguardando','conciliado','ambiguo','cancelado')),
  lancamento_id uuid references public.conciliacao_lancamento(id),
  recebimento_id uuid references public.honorarios_recebimentos(id),
  criado_em timestamptz not null default now(),
  conciliado_em timestamptz,
  observacao text
);
create index if not exists honorario_pix_pedidos_aberto on public.honorario_pix_pedidos (status) where status in ('aguardando','ambiguo');
alter table public.honorario_pix_pedidos enable row level security;  -- só o servidor (service key) lê e grava

create or replace function public.honorario_pix_conciliar()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p record;
  cand uuid[];
  lan record;
  rec_id uuid;
  baixados jsonb := '[]'::jsonb;
  ambiguos int := 0;
begin
  -- Só o servidor: chamada com chave anon/usuário é recusada (dá baixa em dinheiro).
  if coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres', 'service_role', 'supabase_admin') then
    raise exception 'honorario_pix_conciliar: somente o servidor';
  end if;
  -- Regra desligada = não dá baixa automática (a equipe registra à mão).
  if not exists (select 1 from regra_negocio where chave = 'honorario.pix_estatico_acima_teto_boleto' and ativo) then
    return jsonb_build_object('baixados', '[]'::jsonb, 'ambiguos', 0, 'regra', 'desligada');
  end if;

  for p in select * from honorario_pix_pedidos where status in ('aguardando','ambiguo') order by criado_em loop
    select array_agg(l.id) into cand
      from conciliacao_lancamento l
     where l.banco = 'Banco Inter' and l.direcao = 'entrada' and upper(coalesce(l.metodo,'')) = 'PIX'
       and l.descricao not ilike '%devolvid%'
       and round(l.valor_bruto, 2) = p.valor
       and l.data >= (p.criado_em at time zone 'America/Sao_Paulo')::date
       and not exists (select 1 from honorarios_recebimentos r where r.gateway_payment_id = 'inter:' || l.chave_origem)
       and not exists (select 1 from honorario_pix_pedidos o where o.lancamento_id = l.id);

    if coalesce(array_length(cand, 1), 0) = 1 then
      select * into lan from conciliacao_lancamento where id = cand[1];
      insert into honorarios_recebimentos (arrematacao_id, metodo, valor, status, justificativa, gateway_payment_id,
                                           valor_liquido, compensado_em, em_poder)
      values (p.arrematacao_id, 'pix_externo', p.valor, 'confirmado',
              left('Pix estático conciliado pelo extrato do Banco Inter em ' || to_char(lan.data, 'DD/MM/YYYY') || ' — ' || coalesce(lan.descricao, ''), 500),
              'inter:' || lan.chave_origem, p.valor, now(), 'plataforma')
      returning id into rec_id;
      update honorario_pix_pedidos
         set status = 'conciliado', lancamento_id = lan.id, recebimento_id = rec_id, conciliado_em = now(), observacao = null
       where id = p.id;
      baixados := baixados || jsonb_build_object('arrematacao_id', p.arrematacao_id, 'valor', p.valor, 'data', lan.data);
    elsif coalesce(array_length(cand, 1), 0) > 1 then
      update honorario_pix_pedidos
         set status = 'ambiguo', observacao = array_length(cand, 1) || ' créditos Pix com o mesmo valor — confirmar à mão'
       where id = p.id;
      ambiguos := ambiguos + 1;
    end if;
  end loop;

  return jsonb_build_object('baixados', baixados, 'ambiguos', ambiguos,
    'aguardando', (select count(*) from honorario_pix_pedidos where status = 'aguardando'));
end $$;

insert into public.regra_negocio (chave, valor, descricao, ativo, aplicada_por)
values ('honorario.pix_estatico_acima_teto_boleto',
        '{"teto_boleto": 500000, "conta": "Banco Inter", "baixa": "valor exato, 1 candidato"}'::jsonb,
        'Honorário acima do teto do boleto (R$ 500 mil, Asaas) é pago por Pix estático da conta; a baixa sai da conciliação do extrato do Banco Inter quando há UM crédito Pix com o valor exato.',
        true, array['honorario_pix_conciliar'])
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, ativo = true, aplicada_por = excluded.aplicada_por;

-- Só o servidor executa (o guarda interno já recusa, isto tira a função da API pública).
revoke execute on function public.honorario_pix_conciliar() from public, anon, authenticated;
