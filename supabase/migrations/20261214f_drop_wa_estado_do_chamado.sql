-- 14/12: wa_estado_do_chamado (20261214d) foi substituída por wa_situacao_do_chamado (20261214e) no mesmo dia e
-- ficou sem uso. O dono rodou este DROP no SQL Editor em 14/12; o arquivo existe para o repositório refletir o banco.
drop function if exists public.wa_estado_do_chamado(uuid);
