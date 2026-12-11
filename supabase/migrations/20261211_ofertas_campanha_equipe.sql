-- Link com desconto à mão da equipe comercial (dono, 11/12): "o Romualdo também tem que ter, assim como eu, acesso a
-- esse link para encaminhar para pessoas, numa abordagem comercial mais direta". A tabela produto_oferta_campanha não
-- tem política (o cliente nunca lista os códigos); esta função devolve os códigos VIGENTES só para quem pode fazer
-- campanha (admin, consultor, analista — pode_campanhas_wa). Os demais recebem lista vazia.
-- Regra de negócio aplicada aqui: produto.oferta_campanha
create or replace function public.ofertas_campanha_equipe()
returns table (codigo text, produto_tipo text, produto_id uuid, preco numeric, fecha_em timestamptz, descricao text)
language sql
stable
security definer
set search_path = public
as $$
  select o.codigo, o.produto_tipo, o.produto_id, o.preco, o.fecha_em, o.descricao
    from produto_oferta_campanha o
   where public.pode_campanhas_wa() and o.ativo
     and (o.abre_em is null or now() >= o.abre_em) and (o.fecha_em is null or now() < o.fecha_em)
   order by o.fecha_em nulls last
$$;
grant execute on function public.ofertas_campanha_equipe() to authenticated;

-- anon herda EXECUTE por padrão (PUBLIC) e recebe lista vazia (pode_campanhas_wa = false). Entra na allowlist da
-- auditoria pelo mesmo motivo de pode_campanhas_wa; tirar o EXECUTE de PUBLIC é REVOKE, que fica com o dono.
do $mig$
declare v_def text; v_novo text;
begin
  v_def := pg_get_functiondef('public.auditoria_seguranca'::regproc);
  if position('''ofertas_campanha_equipe''' in v_def) > 0 then return; end if;
  v_novo := replace(v_def, '''pode_campanhas_wa'',', '''pode_campanhas_wa'',''ofertas_campanha_equipe'',');
  if v_novo = v_def then raise exception 'auditoria_seguranca: ancora pode_campanhas_wa nao encontrada'; end if;
  execute v_novo;
end $mig$;
