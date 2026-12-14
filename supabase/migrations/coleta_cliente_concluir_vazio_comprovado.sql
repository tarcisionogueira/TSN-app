-- COLETA GRÁTIS: "vazio comprovado" também fecha a janela (13/12).
--
-- O carimbo de `coleta_cliente_concluir` exige PROVA no acervo (linha gravada desde a tentativa) — é o que impede um
-- coletor de dizer "terminei" com o freio de custo engolindo a coleta (RJ, 12 dias congelado). Só que a regra não tinha
-- saída para o zero VERDADEIRO: o HASTA (site declara "nenhum lote encontrado") e a VENDASGOV (os 3 imóveis do portal
-- estão VENDIDOS) rodavam todo dia, gravavam a saúde como `vazio` e o monitor acusava "coleta grátis parada" há semanas
-- (HASTA desde 17/11, VENDASGOV desde 07/11).
--
-- A prova alternativa é a própria saúde: uma linha `fonte_saude` com status 'vazio' para a fonte desde a tentativa.
-- 'vazio' só é gravado por coletor que CONFERIU a causa (o site declara não ter lote; o portal lista só vendidos) —
-- 'falhou', 'degradado' e 'sem_cota' continuam sem carimbo.
create or replace function public.coleta_cliente_concluir(p_fonte text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v            public.coleta_cliente%rowtype;
  v_desde      timestamptz;
  v_acervos    text[];
  v_gravadas   int;
  v_vazio      text;
begin
  select * into v from public.coleta_cliente where fonte = p_fonte for update;
  if not found then
    return jsonb_build_object('carimbado', false, 'motivo', 'fonte_desconhecida', 'fonte', p_fonte);
  end if;

  v_desde   := coalesce(v.tentativa_em, now() - interval '2 hours');
  v_acervos := coalesce(nullif(v.fontes_acervo, '{}'), array[p_fonte]);

  select (select count(*) from public.imoveis_leilao i where i.fonte = any (v_acervos) and i.atualizado_em >= v_desde)
       + (select count(*) from public.veiculos_leilao x where x.fonte = any (v_acervos) and x.atualizado_em >= v_desde)
    into v_gravadas;

  if v_gravadas = 0 then
    select s.motivo into v_vazio
      from public.fonte_saude s
     where s.fonte = any (v_acervos) and s.status = 'vazio' and s.executado_em >= v_desde
     order by s.executado_em desc limit 1;
    if found then
      update public.coleta_cliente set ultima_em = now(), tentativa_em = null where fonte = p_fonte;
      return jsonb_build_object('carimbado', true, 'motivo', 'vazio_comprovado',
        'fonte', p_fonte, 'linhas', 0, 'desde', v_desde, 'prova', v_vazio);
    end if;
    update public.coleta_cliente set tentativa_em = null where fonte = p_fonte;
    return jsonb_build_object('carimbado', false, 'motivo', 'sem_gravacao',
      'fonte', p_fonte, 'acervos', to_jsonb(v_acervos), 'desde', v_desde);
  end if;

  update public.coleta_cliente set ultima_em = now(), tentativa_em = null where fonte = p_fonte;
  return jsonb_build_object('carimbado', true, 'motivo', 'ok',
    'fonte', p_fonte, 'linhas', v_gravadas, 'desde', v_desde);
end
$function$;

-- CRLEILOES saiu do runner residencial em 27/09 (Cloudflare também no IP de casa — ver scripts/runner-residencial.sh)
-- e coleta pelo GitHub (scraper-crleiloes.yml). A vaga no portão grátis ficou ativa e o monitor acusava "coleta grátis
-- nunca concluiu" sobre uma rota que ninguém roda. Desligada; religar se ela voltar ao runner.
update public.coleta_cliente set ativo = false where fonte = 'CRLEILOES' and ativo;
