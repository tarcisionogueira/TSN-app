-- Termos de Uso v3.6 (30/12, dono): o assinante pode usar os relatórios para atender os próprios clientes (itens 7.1 a 7.3).
-- Sobe junto com VERSAO_FAMILIA.termos_uso = '3.6' (src/utils/termos.js). Aplicada DEPOIS do deploy do front.
update public.regra_negocio
   set valor = valor || '{"versao": "termos_uso-v3.6"}'::jsonb
 where chave = 'saque.exige_termos_vigentes';
