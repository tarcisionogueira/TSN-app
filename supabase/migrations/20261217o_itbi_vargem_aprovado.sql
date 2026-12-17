-- 17/12 — Guia de ITBI do caso de Vargem Grande Paulista (caso 41b7c517), parada na pasta do caso sem aprovação.
-- Há 3 cópias do MESMO arquivo (reencaminhado em 15/10 e 29/11): aprova só a primeira, para não repetir no lote.
-- Aprovação pedida pelo dono no chat; distribui agora (a mesma chamada do caso-documentos-cron).
update public.caso_documentos
   set aprovado_em = now()
 where id = 'f16299cc-6a13-43ef-a949-1232928ad4fc'
   and tipo = 'itbi'
   and aprovado_em is null;

select * from public.caso_documentos_distribuir(300);
