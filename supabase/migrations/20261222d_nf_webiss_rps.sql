-- 22/12 (portal WebISS, lido pela sessão): última NFS-e da empresa = 27/06/2024, RPS série 1 nº 25950
-- (item 17.06, código municipal 1706, emitida por integração). Próximo RPS = 25951. Emissão continua DESLIGADA.
update public.app_config
   set value = jsonb_set(jsonb_set(value::jsonb, '{webiss,serie}', '"1"'), '{webiss,proximo_rps}', '25951')::text
 where key = 'nf_emissao' and (value::jsonb)->>'ativo' = 'false';
