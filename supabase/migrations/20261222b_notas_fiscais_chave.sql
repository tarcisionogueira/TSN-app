-- 22/12: cada produto pode ter o próprio código de serviço (curso 8.02, assinatura, assessoria). A nota guarda de qual
-- produto ela é, para usar o código certo em `app_config.nf_emissao` → composicoes[chave].fiscal.
alter table public.notas_fiscais add column if not exists chave text;
