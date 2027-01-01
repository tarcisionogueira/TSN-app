-- 01/01/2027 (dono): "assinando com a promoção de 1 real ela será Investidor Pro, então terá 10 análises". O limite de 3 sai.
update public.links_promo set limite_relatorios = 10, descricao_condicoes = replace(descricao_condicoes, 'até 3 análises', 'até 10 análises') where so_primeira_vez;
update public.regra_negocio set valor = valor || '{"limite_por_tipo": 10}'::jsonb,
       descricao = replace(descricao, 'até 3 análises de cada tipo no primeiro mês', 'até 10 análises de cada tipo no primeiro mês, como no plano (dono, 01/01/2027)')
 where chave = 'plano.oferta_entrada';

-- O texto das condições lê o limite em vez de repetir o número. O resto é igual ao que estava no ar.
create or replace function public.oferta_entrada_abrir(p_dias integer default 7) returns text
language sql security invoker set search_path to 'public' as $function$
  -- Regra de negócio aplicada aqui: plano.oferta_entrada
  update links_promo set ativo = true, validade_ate = (((now() at time zone 'America/Sao_Paulo')::date + p_dias + 1)::timestamp at time zone 'America/Sao_Paulo'),
    lote_vagas = null, lote_inicio = null, lote_esgotado_em = null, lote_aviso = null,
    descricao_condicoes = format('Primeiro mês por R$ 1, com até %s análises de cada tipo. Depois, o valor normal do plano por mês, no mesmo cartão. Cancele quando quiser, sem multa. Só para quem nunca assinou, uma vez por CPF.', limite_relatorios)
   where so_primeira_vez and p_dias between 1 and 60
     and not (ativo and lote_vagas is not null and validade_ate > now() and lote_esgotado_em is null) returning codigo;
$function$;

-- O início da campanha abre o lote de 50 vagas (decisão do dono, 01/01/2027). Se a oferta já estiver aberta, usa o prazo dela.
create or replace function public.campanha_r1_iniciar(p_dias integer default 7) returns jsonb
language plpgsql security invoker set search_path to 'public' as $function$
declare v links_promo%rowtype; v_nome text; v_lote jsonb;
begin
  if exists (select 1 from wa_lotes where modelo = 'pro_primeiro_mes' and status <> 'cancelado' and criado_em > now() - interval '30 days') then
    raise exception 'a campanha do primeiro mês já começou há menos de 30 dias';
  end if;
  select * into v from links_promo where so_primeira_vez;
  if not found then raise exception 'a oferta do primeiro mês não existe'; end if;
  if not (v.ativo and v.validade_ate > now() and v.lote_esgotado_em is null) then
    perform public.oferta_entrada_abrir_lote((now() at time zone 'America/Sao_Paulo')::date + p_dias);
    select * into v from links_promo where id = v.id;
  end if;
  select nome into v_nome from perfis where id = v.criado_por;
  v_lote := public.wa_lote_criar(v.criado_por, v_nome, 'pro_primeiro_mes',
    jsonb_build_array('Investidor', to_char((v.validade_ate - interval '1 second') at time zone 'America/Sao_Paulo', 'DD/MM')),
    null, 'entrada_r1', null, 'Contas gratuitas que falaram no WhatsApp nos últimos 30 dias · Investidor Pro por R$ 1');
  return jsonb_build_object('codigo', v.codigo, 'vagas', v.lote_vagas, 'lote', v_lote);
end $function$;
