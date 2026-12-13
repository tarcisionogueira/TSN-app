-- QUEM NÃO VEIO DA HOMIO NÃO É DO LANÇADOR (13/12, dono): "é para fazer o split dos clientes que comprarem o curso ou
-- que vierem da Homio. O cliente que não é Homio não deve ser direcionado à Homio para não gerar um repasse indevido.
-- Se ele não veio da Homio, mas comprou o curso, ele ganha sobre o curso somente."
--
-- 1) Desliga comissao.cliente_do_produto (20261213h): comprar o PPA7D NÃO torna o cliente do coprodutor. Ele ganha
--    só a coprodução daquela venda. A função produto_vincular_cliente lê `ativo` e passa a não fazer nada; o gatilho
--    fica inerte (removê-lo é DROP, que fica com o dono: `drop trigger compras_produtos_vincular_cliente on
--    public.compras_produtos;`). Nenhuma conta chegou a ser vinculada por ela (conferido: 0 com origem
--    'cliente_do_produto').
-- 2) Devolve ao padrão do dono as contas que entraram pela IA do WhatsApp, pelo anúncio que abre o WhatsApp ou pela
--    fila (utm_medium ia/ctwa/fila) e foram carimbadas como 'lancador_homio' só porque a inscrição passa pelo
--    /api/homio-lead. Fica com o Romualdo quem TAMBÉM se inscreveu pela página da Homio. Conferido antes: 4 contas,
--    0 compras, 0 comissões.

update public.regra_negocio
   set ativo = false,
       descricao = descricao || ' DESLIGADA em 13/12 pelo dono: comprar o curso não torna o cliente do coprodutor; ele ganha só a coprodução daquela venda.',
       atualizado_em = now()
 where chave = 'comissao.cliente_do_produto';

update public.perfis p
   set indicado_por = '92c713f3-1f1a-4758-bab2-32e6c83da433', indicacao_origem = 'padrao_dono'
 where p.indicado_por = '60aaf3fc-a4a1-4e42-9b73-10ae79833f18'
   and p.indicacao_origem = 'lancador_homio'
   and exists (select 1 from public.homio_leads h where h.user_id = p.id and h.utm->>'utm_medium' in ('ia', 'ctwa', 'fila'))
   and not exists (select 1 from public.homio_leads h where h.user_id = p.id and coalesce(h.utm->>'utm_medium', '') not in ('ia', 'ctwa', 'fila'));
