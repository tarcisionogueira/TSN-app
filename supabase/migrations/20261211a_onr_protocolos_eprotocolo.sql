-- 11/12: e-Protocolo pela ONR a partir da aba Registro do arremate (/api/onr-protocolo).
-- A tabela nasceu para o assistente manual (/registro-imovel, número digitado). O envio pelo
-- web service precisa guardar o PEDIDO da ONR (IDPedido) para acompanhar status, exigências e
-- custas, o CNS do cartório, o ambiente (homologação × produção) e o arremate de origem.
alter table onr_protocolos add column if not exists arrematado_id uuid references arrematados(id) on delete set null;
alter table onr_protocolos add column if not exists id_pedido bigint;
alter table onr_protocolos add column if not exists cns text;
alter table onr_protocolos add column if not exists ambiente text;
alter table onr_protocolos add column if not exists id_tipo_servico int;
alter table onr_protocolos add column if not exists data_titulo date;
alter table onr_protocolos add column if not exists retorno jsonb;
alter table onr_protocolos add column if not exists enviado_por uuid references auth.users(id);
create index if not exists idx_onr_protocolos_arrematado on onr_protocolos(arrematado_id);
