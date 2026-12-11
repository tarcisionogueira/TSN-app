-- GATEWAY PRINCIPAL = ASAAS (11/12, dono: "coloque toda a cobrança pelo Asaas").
-- Mesma gravação do botão Admin → Financeiro → gateway (Admin.jsx salvarGateway). Planos
-- (Checkout.jsx) e produtos (ProdutoPublico.jsx, desde 11/12) passam a ir direto ao Asaas.
-- Voltar ao Mercado Pago = o mesmo botão no Admin.
insert into public.config_financeira (gateway, ativo) values ('mp', false), ('asaas', true)
on conflict (gateway) do update set ativo = excluded.ativo, atualizado_em = now();
