-- Envio único do vídeo do anúncio de janeiro (workshop sem data) à pasta pública midia-redes, autorizado pelo dono em 30/12.
-- Mesmo método de 28/12: anon grava só ESTE nome. Já fechada (with check false); o DROP da política fica com o dono.
create policy midia_redes_envio_tmp_20261230 on storage.objects for insert to anon
  with check (bucket_id = 'midia-redes' and name = '20261230-workshop-sem-data.mp4');
alter policy midia_redes_envio_tmp_20261230 on storage.objects with check (false);
