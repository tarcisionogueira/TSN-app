-- CONSULTOR GANHA COMO PARCEIRO (11/12, dono): "pode ajustar o Romualdo para parceiro e quando ele fizer
-- o acesso cobra dele os termos pertinentes para ele estar habilitado a sacar".
-- O papel 'consultor' (atendente, devolvido pelo dono em 10/12) não ganhava comissão nenhuma: as
-- assinaturas dos indicados dele pagavam só quem estava acima. Ele CONTINUA consultor (mantém o
-- acesso de atendimento) e passa a ganhar exatamente como um parceiro gratuito: indicação direta,
-- rede só até onde o papel não pagante alcança (comissao.profundidade_por_papel).
-- Em troca, o saque dele deixa de ter a isenção de equipe: exige termos vigentes, identidade
-- validada e, acima do teto mensal, plano pago — como qualquer parceiro. A nota fiscal em todo
-- saque já valia para todos (saque.exige_nf_sempre).

insert into public.regra_negocio (chave, valor, descricao, ativo, aplicada_por)
values ('comissao.consultor_como_parceiro', '{"ativo": true, "papel": "consultor"}'::jsonb,
  'Consultor (atendente) ganha comissão como parceiro gratuito e, por isso, saca como parceiro: termos vigentes, identidade validada e plano pago acima do teto, sem a isenção de equipe. Decisão do dono, 11/12 (Romualdo).',
  true, array['pode_ganhar_comissao','saque_avaliar','solicitar_saque_pj_pendente'])
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  ativo = excluded.ativo, aplicada_por = excluded.aplicada_por;

create or replace function public.pode_ganhar_comissao(p_role text)
 returns boolean language sql stable security definer set search_path to 'public'
as $function$
  select public.eh_pagante(p_role)
      or (coalesce((public.regra('comissao.gratis_ganha')->>'ativo')::boolean, false)
          and p_role = 'explorador')
      or (coalesce((public.regra('comissao.consultor_como_parceiro')->>'ativo')::boolean, false)
          and p_role = 'consultor')
$function$;

-- Isenção de equipe no saque: o consultor sai dela enquanto a regra acima estiver ativa.
do $$
declare
  v_def text; v_novo text;
  v_de  text := $x$array['admin','analista','advogado','consultor','afiliado','leiloeiro']$x$;
  v_por text := $x$array['admin','analista','advogado','afiliado','leiloeiro']
                  || case when coalesce((public.regra('comissao.consultor_como_parceiro')->>'ativo')::boolean, false)
                          then array[]::text[] else array['consultor'] end$x$;
  f text;
begin
  foreach f in array array['saque_avaliar', 'solicitar_saque_pj_pendente'] loop
    select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = f;
    if strpos(v_def, v_de) = 0 then
      if strpos(v_def, 'consultor_como_parceiro') > 0 then continue; end if;
      raise exception '% : lista de equipe não encontrada', f;
    end if;
    v_novo := replace(v_def, v_de, '(' || v_por || ')');
    execute v_novo;
  end loop;
end $$;
