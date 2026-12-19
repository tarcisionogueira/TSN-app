-- Pentest #513 (19/12): a política `upload_proprio` deixava QUALQUER conta logada gravar em qualquer
-- caminho do bucket `documentos` (ex.: `nf/<outra pessoa>/` ou `pj/<outra pessoa>/`, e as pastas de casos).
-- Agora: a equipe grava onde precisa (contratos, e-mail, ONR, materiais); cliente/parceiro só nas
-- pastas que o front usa para ele, e só na PRÓPRIA (`pj/<uid>/` KYC e dados PJ, `nf/<uid>/` nota de saque).
-- Medido antes: nos últimos 120 dias só o admin e exploradores (em `pj/`) gravaram por este caminho.
alter policy upload_proprio on storage.objects
  with check (
    bucket_id = 'documentos'
    and auth.role() = 'authenticated'
    and (
      exists (select 1 from public.perfis p
               where p.id = (select auth.uid())
                 and p.role in ('admin','analista','advogado','consultor'))
      or (split_part(name, '/', 1) in ('pj','nf')
          and split_part(name, '/', 2) = (select auth.uid())::text)
    )
  );
