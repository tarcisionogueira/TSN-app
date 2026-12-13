-- DE QUEM É O CLIENTE, PELA ORIGEM (13/12, dono): "se um cliente veio pela Homio, aí fica vinculado a ele pela
-- parceria. Caso eu venha a encerrar com o Romualdo, todos esses clientes permanecem vinculados a ele e caso
-- contratem, ele recebe." E: as campanhas feitas pelo dono (material replicado, API oficial do WhatsApp) são do dono.
--
-- 1) comercial.origem_cliente — a divisão por origem e o procedimento de encerramento, como dado (fonte para planejar).
-- 2) comissao.vinculo_exclusivo — cliente com origem 'lancador_homio' é do lançador em TODA compra de produto: o
--    vínculo vence o último clique (link de outro parceiro), vence o canal próprio (Google Shopping) e não cai se a
--    conta do lançador for desativada no encerramento. O split continua exigindo carteira ativa e parceiro apto.

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values
 ('comercial.origem_cliente',
  jsonb_build_object(
    'homio', jsonb_build_object('de_quem', 'lancador (comercial.lancador_homio)', 'recebe', 'split em toda compra de produto', 'permanente', true,
                                'entrada', 'página/formulário da Homio'),
    'dono', jsonb_build_object('de_quem', 'dono', 'recebe_lancador', 'só a coprodução do PPA7D, se comprar o curso',
                               'entrada', 'IA do WhatsApp oficial, anúncio que abre o WhatsApp (ctwa), fila, Google Shopping, página do BidPro',
                               'marca', 'utm_medium ia/ctwa/fila ou canal próprio'),
    'parceiro', jsonb_build_object('de_quem', 'parceiro do link', 'recebe_lancador', 'só a coprodução do PPA7D, se comprar o curso'),
    'campanha_do_dono_nunca_aponta_para_homio', true,
    'encerramento', jsonb_build_array(
      'desligar comercial.lancador_homio (ativo=false): novos leads da Homio deixam de ir ao lançador',
      'manter os clientes atuais vinculados (não mexer em perfis.indicado_por)',
      'manter a carteira em parceiro_split ativa e comissao.split_sem_requisitos, ou ele passa a precisar de CNPJ e KYC',
      'o papel pode virar explorador: continua ganhando (comissao.gratis_ganha); sem plano pago vale o teto saque.teto_sem_nf',
      'tirar comissao.coproducao do produto e wa_atendente_padrao se a coprodução também acabar')),
  'Divisão dos clientes pela ORIGEM: Homio = do lançador, permanente, split em toda compra; campanhas do dono (WhatsApp oficial, IA, ctwa, fila, Shopping) = do dono, lançador só ganha a coprodução do curso. Inclui o procedimento de encerramento da parceria.',
  array['comprar_produto_iniciar'],
  true),
 ('comissao.vinculo_exclusivo',
  jsonb_build_object('origens', jsonb_build_array('lancador_homio'),
                     'vence_last_touch', true, 'vence_canal_proprio', true, 'sobrevive_conta_inativa', true),
  'Cliente com estas origens de vínculo é do upline em toda compra de produto: vence o link de outro parceiro e o canal próprio, e não cai se a conta do upline for desativada.',
  array['comprar_produto_iniciar'],
  true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

do $mig$
declare
  d text := pg_get_functiondef('public.comprar_produto_iniciar(uuid,text,uuid,text,jsonb)'::regprocedure);
  trocas text[][] := array[
    array['produto.oferta_campanha, comissao.canal_proprio',
          'produto.oferta_campanha, comissao.canal_proprio, comissao.vinculo_exclusivo, comercial.origem_cliente'],
    array[E'  -- comissao.canal_proprio: venda de canal próprio do BidPro não tem parceiro (nem pelo vínculo gravado).\n',
          E'  -- comissao.vinculo_exclusivo: cliente da Homio é do lançador em toda compra (vence link de outro parceiro,\n'
          || E'  -- canal próprio e conta do lançador desativada). comercial.origem_cliente descreve a divisão.\n'
          || E'  select up.codigo_indicacao into v_ref_cod\n'
          || E'    from perfis c join perfis up on up.id = c.indicado_por\n'
          || E'   where c.id = p_user_id and up.id <> p_user_id and coalesce(up.codigo_indicacao, '''') <> ''''\n'
          || E'     and c.indicacao_origem in (select jsonb_array_elements_text(r.valor->''origens'')\n'
          || E'                                  from regra_negocio r where r.chave = ''comissao.vinculo_exclusivo'' and r.ativo)\n'
          || E'   limit 1;\n'
          || E'  -- comissao.canal_proprio: venda de canal próprio do BidPro não tem parceiro (nem pelo vínculo gravado).\n'],
    array[E'  if not v_canal_proprio and coalesce(p_ref,'''') <> '''' then',
          E'  if v_ref_cod is null and not v_canal_proprio and coalesce(p_ref,'''') <> '''' then']
  ];
  i int;
begin
  if position('comissao.vinculo_exclusivo' in d) > 0 then
    raise notice 'comprar_produto_iniciar já tem o vínculo exclusivo; nada a fazer';
    return;
  end if;
  for i in 1 .. array_length(trocas, 1) loop
    if (length(d) - length(replace(d, trocas[i][1], ''))) / length(trocas[i][1]) <> 1 then
      raise exception 'trecho % não aparece exatamente uma vez: %', i, trocas[i][1];
    end if;
    d := replace(d, trocas[i][1], trocas[i][2]);
  end loop;
  execute d;
end
$mig$;
