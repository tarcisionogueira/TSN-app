-- PLANO ÚNICO (22/12, decisão do dono): o Investidor Pro (R$ 89,90) passa a incluir o Leilão de Veículos.
-- Leilão de Veículos e Combo saem de venda (0 assinantes em 22/12). `acesso_veiculos_ate` segue valendo para
-- qualquer compra antiga, então nada do webhook precisou mudar.
create or replace function public.tem_acesso_veiculos(p_user_id uuid default auth.uid())
 returns boolean language sql stable security definer set search_path to 'public'
as $function$
  select exists (select 1 from public.perfis p
                  where p.id = p_user_id
                    -- Só a PRÓPRIA conta, salvo servidor (service_role) ou equipe (revisão 20/10): sem isto, qualquer
                    -- logado consultava se outra conta assina Veículos.
                    and (p_user_id = auth.uid() or (select auth.role()) = 'service_role' or public.eh_equipe())
                    and (p.role in ('admin','analista','consultor','advogado')
                         -- Plano único (22/12, regra_negocio['investidor_pro.inclui_veiculos'])
                         or p.role in ('top2','top2_anual','clube','clube_anual')
                         -- Assessoria inclui imóveis e veículos (23/10, regra_negocio['assessoria.inclui_combo'])
                         or p.role in ('assessorado','assessorado_anual')
                         or p.acesso_veiculos_ate > now() - interval '3 days'))
$function$;

create or replace function public.limite_ia_efetivo(p_user_id uuid, p_tipo text)
 returns integer language sql stable security definer set search_path to 'public'
as $function$
  select case
    when p.role = 'admin' then null::int
    when p_tipo = 'veiculo' and p.role in ('analista','advogado','consultor') then public.limite_ia(p.role, p_tipo)
    -- Assessoria (23/10, regra_negocio['assessoria.inclui_combo']) e plano único (22/12, regra_negocio['investidor_pro.inclui_veiculos']): 10 por mês.
    when p_tipo = 'veiculo' and p.role in ('assessorado','assessorado_anual','top2','top2_anual','clube','clube_anual') then 10
    when p_tipo = 'veiculo' then case when p.acesso_veiculos_ate > now() - interval '3 days' then 10 else 0 end
    when p.plano_legado
         and p.role in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual')
      then case p_tipo when 'indice' then 5 else 15 end
    else public.limite_ia(p.role, p_tipo)
  end
  from public.perfis p where p.id = p_user_id
$function$;

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('investidor_pro.inclui_veiculos',
  '{"preco_mensal": 89.90, "cota_veiculo_mes": 10, "planos_encerrados": ["veiculos","combo"]}'::jsonb,
  'Decisão do dono (22/12): plano único. O Investidor Pro (R$ 89,90/mês ou R$ 899/ano) inclui imóveis E veículos: leiloeiro, lote, documentos, pátio e 10 relatórios de veículo por mês. Leilão de Veículos e Combo deixaram de ser vendidos (planos_config.ativo = false; api/mp.js, api/asaas.js e api/mp-checkout.js recusam venda nova).',
  array['tem_acesso_veiculos','limite_ia_efetivo'], true)
on conflict (chave) do nothing;
