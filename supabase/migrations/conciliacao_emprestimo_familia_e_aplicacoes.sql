-- 19/12 (dono): empréstimo de familiares e aplicações financeiras na conciliação.
--
-- 1) Transferência RECEBIDA de familiar (Neuma, Tiago, T de S, Reimob) = empréstimo recebido (9.4);
--    transferência ENVIADA a um deles = devolução (9.5). Ninguém vende nada a ninguém aí: entra
--    para registrar o MONTANTE devido, não como receita nem como "valores de terceiros".
-- 2) Aplicação (9.6) e resgate (9.7) de aplicação são movimento de caixa, não receita; o
--    rendimento continua em 7.3.
-- 3) REGRA FORTE (prioridade >= 1000) vence o credor. Sem isso a chave de credor genérica
--    ("account" = 44 lançamentos "account_money" de origens diferentes, conta_padrao 3.9)
--    continuaria decidindo por cima de qualquer regra.
-- 4) A chave de credor deixa de nascer de rótulo do Mercado Pago (account/money/pago/bank/...).

insert into public.plano_contas (codigo, nome, natureza, grupo_dre, pai, ativo, ordem, observacao) values
  ('9.4', 'Empréstimo de familiares — recebido',      'nao_operacional', 'Não operacional', '9', true, 84, 'Neuma, Tiago, T de S, Reimob: transferência recebida = empréstimo (dono, 19/12)'),
  ('9.5', 'Devolução de empréstimo a familiares',     'nao_operacional', 'Não operacional', '9', true, 85, 'Transferência enviada aos mesmos familiares = devolução (dono, 19/12)'),
  ('9.6', 'Aplicação financeira (aporte)',            'nao_operacional', 'Não operacional', '9', true, 86, 'Dinheiro que sai do caixa para aplicação/investimento'),
  ('9.7', 'Resgate de aplicação financeira',          'nao_operacional', 'Não operacional', '9', true, 87, 'Principal que volta da aplicação; o rendimento vai para 7.3')
on conflict (codigo) do update set nome = excluded.nome, observacao = excluded.observacao, ativo = true;

-- Regras fortes. `padrao` é regex case-insensitive contra a descrição.
insert into public.conciliacao_regra (padrao, direcao, banco, conta, prioridade, origem, ativo)
select v.padrao, v.direcao, null, v.conta, v.prioridade, 'manual', true
  from (values
    ('\m(neuma|tiago|thiago|reimob)\M|tarc(i|í)sio de souza|\mt\.?\s+de\s+s\M', 'entrada', '9.4', 1100),
    ('\m(neuma|tiago|thiago|reimob)\M|tarc(i|í)sio de souza|\mt\.?\s+de\s+s\M', 'saida',   '9.5', 1100),
    ('resgate', 'entrada', '9.7', 1050),
    ('aplica(ç|c)(ã|a)o|\mcdb\M|\mlc(i|a)\M|tesouro direto|cofrinho|caixinha|\(investment\)', 'saida', '9.6', 1050),
    ('rendimento|remunera(ç|c)(ã|a)o d[ae] conta|juros (recebidos|sobre)', 'entrada', '7.3', 1040)
  ) as v(padrao, direcao, conta, prioridade)
 where not exists (select 1 from public.conciliacao_regra r
                    where r.padrao = v.padrao and r.direcao = v.direcao and r.conta = v.conta);

-- Conta da regra forte para uma descrição (null = nenhuma).
create or replace function public.conciliacao_regra_forte(p_desc text, p_direcao text, p_banco text)
returns text language sql stable set search_path to 'public' as $$
  select r.conta from public.conciliacao_regra r
   where r.ativo and r.prioridade >= 1000
     and (r.direcao is null or r.direcao = p_direcao)
     and (r.banco   is null or r.banco   = p_banco)
     and coalesce(p_desc, '') ~* r.padrao
   order by r.prioridade desc, r.criado_em asc
   limit 1
$$;

create or replace function public.conciliacao_classificar(p_competencia text default null)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_n integer;
begin
  perform public.fornecedores_sincronizar();

  with alvo as (
    select l.id, l.descricao, l.direcao, l.banco, l.fornecedor
      from public.conciliacao_lancamento l
     where l.classificado_por <> 'manual'
       and (p_competencia is null or l.competencia = p_competencia)
  ), escolha as (
    select a.id,
           public.conciliacao_regra_forte(a.descricao, a.direcao, a.banco) as forte,
           (select f.conta_padrao from public.financeiro_fornecedor f
             where f.chave = a.fornecedor and f.conta_padrao is not null) as credor,
           (select r.conta from public.conciliacao_regra r
             where r.ativo
               and (r.direcao is null or r.direcao = a.direcao)
               and (r.banco   is null or r.banco   = a.banco)
               and a.descricao ~* r.padrao
             order by r.prioridade desc, r.criado_em asc
             limit 1) as regra
      from alvo a
  )
  update public.conciliacao_lancamento l
     set conta = coalesce(e.forte, e.credor, e.regra, '9.9'),
         classificado_por = case when e.forte is not null then 'regra'
                                 when e.credor is not null then 'credor'
                                 when e.regra is not null then 'regra' else 'pendente' end
    from escolha e
   where l.id = e.id
     and (l.conta is distinct from coalesce(e.forte, e.credor, e.regra, '9.9')
          or l.classificado_por is distinct from case when e.forte is not null then 'regra'
                                 when e.credor is not null then 'credor'
                                 when e.regra is not null then 'regra' else 'pendente' end);
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

-- Rótulo do gateway não identifica credor.
create or replace function public.fornecedor_normalizar(p_desc text)
returns text language plpgsql immutable set search_path to 'public', 'extensions', 'pg_temp' as $function$
declare
  v text;
  palavras text[];
  p1 text; p2 text;
  guarda_chuva text[] := array['google','meta','banco','grupo','cia','amazon','microsoft','apple','mercado','open','via','casa','loja','centro','instituto'];
begin
  v := lower(coalesce(p_desc, ''));
  v := translate(v, 'áàâãäéèêëíìîïóòôõöúùûüçñ_', 'aaaaaeeeeiiiiooooouuuucn ');
  v := regexp_replace(v, '\m(pagamento|compra|cobranca|assinatura|mensalidade|pix|ted|doc|debito|credito|parcela|fatura|boleto|recebimento|transferencia|enviado|recebido|enviada|recebida|deposito|resgate|aplicacao|financeira|ref|referente|pgto|pag)\M', ' ', 'g');
  -- 19/12: rótulos do Mercado Pago ("account_money", "Pago Bank Transfer Pix", "money_transfer").
  v := regexp_replace(v, '\m(account|money|pago|bank|transfer|movimentacao|operation|regular|payment|na|conta)\M', ' ', 'g');
  v := regexp_replace(v, '\m(ltda|sa|s\.a|me|epp|eireli|inc|corp|pbc|llc|co|com|br)\M', ' ', 'g');
  v := regexp_replace(v, '[^a-z ]', ' ', 'g');
  v := regexp_replace(v, '\s+', ' ', 'g');
  v := trim(v);
  if v = '' then return null; end if;
  palavras := array(select w from unnest(string_to_array(v, ' ')) w where length(w) >= 3);
  if array_length(palavras, 1) is null then return null; end if;
  p1 := palavras[1];
  p2 := case when array_length(palavras, 1) >= 2 then palavras[2] else null end;
  if p1 = any(guarda_chuva) and p2 is not null then
    return p1 || ' ' || p2;
  end if;
  return p1;
end;
$function$;

-- Recebe do sync a descrição do MP com o nome do pagador (ver api/_mp-descricao.js). Atualiza
-- descrição + bruto_json e devolve à classificação SÓ o que agora casa com regra forte (família,
-- aplicação): o resto mantém a conta que já tinha, para não jogar dezenas de lançamentos em 9.9.
create or replace function public.conciliacao_mp_enriquecer(p_itens jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  it jsonb; v_atual int := 0; v_reclass int := 0; v_erros int := 0; v_n int;
begin
  for it in select * from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb)) loop
    begin
      update public.conciliacao_lancamento l
         set descricao = coalesce(nullif(it->>'descricao', ''), l.descricao),
             bruto_json = coalesce(it->'extra', '{}'::jsonb),
             classificado_por = case
               when public.conciliacao_regra_forte(coalesce(nullif(it->>'descricao', ''), l.descricao), l.direcao, l.banco) is not null
                and public.conciliacao_regra_forte(coalesce(nullif(it->>'descricao', ''), l.descricao), l.direcao, l.banco) is distinct from l.conta
               then 'pendente' else l.classificado_por end
       where l.banco = 'Mercado Pago' and l.chave_origem = it->>'chave'
         and (l.bruto_json is null or l.descricao is distinct from coalesce(nullif(it->>'descricao', ''), l.descricao));
      get diagnostics v_n = row_count;
      v_atual := v_atual + v_n;
    exception when others then
      v_erros := v_erros + 1;
      raise warning 'conciliacao_mp_enriquecer %: %', it->>'chave', sqlerrm;
    end;
  end loop;
  select count(*) into v_reclass from public.conciliacao_lancamento where banco = 'Mercado Pago' and classificado_por = 'pendente';
  return jsonb_build_object('atualizados', v_atual, 'pendentes_mp', v_reclass, 'erros', v_erros);
end;
$function$;
revoke execute on function public.conciliacao_mp_enriquecer(jsonb) from public, anon, authenticated;

-- Saldo do empréstimo por familiar: quanto entrou, quanto voltou, quanto ainda é devido.
create or replace function public.emprestimos_familia_resumo()
returns table (pessoa text, recebido numeric, devolvido numeric, saldo_devedor numeric, lancamentos bigint, ultimo date)
language sql stable security invoker set search_path to 'public' as $$
  select coalesce(l.fornecedor, '(sem nome)'),
         round(sum(l.valor_bruto) filter (where l.conta = '9.4'), 2),
         round(sum(l.valor_bruto) filter (where l.conta = '9.5'), 2),
         round(coalesce(sum(l.valor_bruto) filter (where l.conta = '9.4'), 0)
             - coalesce(sum(l.valor_bruto) filter (where l.conta = '9.5'), 0), 2),
         count(*), max(l.data)
    from public.conciliacao_lancamento l
   where l.conta in ('9.4', '9.5')
   group by 1 order by 4 desc
$$;

-- Credor genérico não pode mais carregar conta padrão.
update public.financeiro_fornecedor set conta_padrao = null where chave in ('account', 'pago');

-- Reclassifica o que JÁ está no banco e casa com regra forte (inclusive manual: pedido do dono).
update public.conciliacao_lancamento l
   set classificado_por = 'pendente'
 where public.conciliacao_regra_forte(l.descricao, l.direcao, l.banco) is not null
   and public.conciliacao_regra_forte(l.descricao, l.direcao, l.banco) is distinct from l.conta;

select public.conciliacao_classificar(null);
