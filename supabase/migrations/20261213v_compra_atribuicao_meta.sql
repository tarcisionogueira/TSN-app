-- Rastreamento Meta das vendas de produto pelo checkout da BidPro (pedido do Romualdo, 13/12).
-- atribuicao: a origem DESTA compra (UTMs, fbclid/fbc, fbp, gclid, IP, navegador, página), gravada quando o
--             checkout começa. perfis.mkt_* é o primeiro toque do cadastro; aqui é o toque que levou à compra.
-- meta_capi:  o desfecho de cada envio à API de Conversões (InitiateCheckout/Purchase) — sem isso, um envio
--             dormente (sem token) parece igual a um que funcionou.
-- meta_dataset_id (produto): o conjunto de dados de CAMPANHA do produto. O PPA7D usa o de lançamentos
--             (1861189981704142), que é onde as campanhas do Romualdo otimizam; o pixel do site (683…) segue igual.

alter table public.compras_produtos add column if not exists atribuicao jsonb;
alter table public.compras_produtos add column if not exists meta_capi jsonb;
alter table public.cursos_admin add column if not exists meta_dataset_id text;
alter table public.ebooks_admin add column if not exists meta_dataset_id text;

update public.cursos_admin set meta_dataset_id = '1861189981704142'
 where id = '76a935f1-6a1c-4d87-bc20-33b1699db330' and meta_dataset_id is distinct from '1861189981704142';
