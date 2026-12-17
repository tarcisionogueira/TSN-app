-- 16/12 (dono): leads do WhatsApp com perfil de Assessoria (capital a partir de ~150 mil, ou patrimônio/renda
-- para a família) marcados para o dono e o Romualdo assumirem. Identificados pelo chamado (sem dado pessoal no repo).
update public.wa_conversas set interesse = 'assessoria', atualizado_em = now()
 where chamado_id in ('9ecedea2-b856-4585-aabe-4ca1adb58e6c','218305b6-039c-4f34-b313-b064a3c78757',
                      'e054094b-2bb1-4680-8985-2be7bb8a3988','42fdd2a6-083c-424b-a80e-44941b3a5348',
                      '6edef40e-8367-415f-a4c6-9b2efe44c3d8','82b51bc4-7ee1-435a-a33a-14bcefdf46d7',
                      'fe87683f-e670-4bdc-985a-1bd9ce857c3c','c95361d1-70a6-4bf9-a189-343e097b7140',
                      '0d6dbaf5-6045-4463-9243-45f5685e8dd4','a507c254-d00a-4fa2-842a-20667eefacb5')
   and coalesce(interesse,'') <> 'assessoria';
