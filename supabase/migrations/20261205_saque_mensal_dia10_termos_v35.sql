-- Saque mensal no dia 10 (05/12, dono): antes era toda sexta. O calendário mora em api/saque.js
-- (DIA_PAGAMENTO); aqui sobe a versão dos Termos exigida no saque, junto com
-- VERSAO_FAMILIA.termos_uso = '3.5' (src/utils/termos.js, cláusula 8.4). Aplicada DEPOIS do deploy
-- do front estar no ar — senão quem aceitasse gravaria a 3.4 e teria de aceitar de novo.
-- Efeito: o parceiro aceita a versão nova (modal na tela de saque) antes do próximo saque.
update public.regra_negocio
   set valor = valor || '{"versao": "termos_uso-v3.5"}'::jsonb
 where chave = 'saque.exige_termos_vigentes';
