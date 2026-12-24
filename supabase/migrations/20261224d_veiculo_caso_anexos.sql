-- DOCUMENTOS DA ARREMATAÇÃO DE VEÍCULO (24/12, pedido do dono): o mesmo que os imóveis já têm em `imovel_anexos`.
-- Arquivo no bucket privado `documentos`, em veiculos/{caso_id}/{uuid}-{nome}. A equipe (admin/analista) lança;
-- o cliente só lê o que está `visivel_cliente` no próprio caso. Excluir é só do admin.
-- Quem registra é /api/veiculo-anexo (confere o arquivo pelos bytes e enfileira o e-mail ao cliente).

create table if not exists public.veiculo_caso_anexos (
  id uuid primary key default gen_random_uuid(),
  caso_id uuid not null references public.veiculo_casos(id) on delete cascade,
  cliente_id uuid references auth.users(id) on delete set null, -- copiado do caso (trigger)
  tipo text not null,
  nome text not null,
  storage_path text not null unique,
  descricao text,
  visivel_cliente boolean not null default true,
  enviado_por uuid default auth.uid(),
  criado_em timestamptz not null default now(),
  -- MANTER IGUAL a VEICULO_DOC_TIPOS (src/utils/veiculoDocs.js); testar:veiculo-docs compara as duas listas.
  constraint veiculo_caso_anexos_tipo_ck check (tipo in ('nota_arrematacao', 'comprovante_pagamento_lance',
    'comprovante_comissao', 'termo_responsabilidade', 'autorizacao_retirada', 'procuracao', 'laudo_vistoria',
    'crlv_atrv', 'comprovante_transferencia', 'documento_final', 'foto_veiculo', 'outro')),
  -- A leitura do arquivo pelo cliente passa por esta linha: ela não pode apontar para fora da pasta do caso.
  constraint veiculo_caso_anexos_path_ck check (storage_path like 'veiculos/' || caso_id::text || '/%')
);
comment on table public.veiculo_caso_anexos is
  'Documentos da arrematação de veículo (veiculo_casos). Arquivo em documentos/veiculos/{caso_id}/. Cliente lê só visivel_cliente do próprio caso.';
create index if not exists veiculo_caso_anexos_caso_idx on public.veiculo_caso_anexos (caso_id, criado_em desc);

-- O registro da linha do tempo sabe de qual anexo veio (para acompanhar a visibilidade e a exclusão).
alter table public.veiculo_caso_eventos
  add column if not exists anexo_id uuid references public.veiculo_caso_anexos(id) on delete set null;
create index if not exists veiculo_caso_eventos_anexo_idx on public.veiculo_caso_eventos (anexo_id) where anexo_id is not null;

-- cliente_id sempre vem do caso, nunca de quem envia.
create or replace function public.veiculo_anexo_antes()
returns trigger language plpgsql set search_path = public as $$
begin
  select c.cliente_id into new.cliente_id from public.veiculo_casos c where c.id = new.caso_id;
  return new;
end $$;
create trigger veiculo_anexo_antes before insert or update of caso_id, cliente_id on public.veiculo_caso_anexos
  for each row execute function public.veiculo_anexo_antes();

-- Caso que ganha (ou troca de) cliente depois: a cópia acompanha.
create or replace function public.veiculo_casos_cliente_nos_anexos()
returns trigger language plpgsql set search_path = public as $$
begin
  update public.veiculo_caso_anexos set cliente_id = new.cliente_id where caso_id = new.id;
  return new;
end $$;
create trigger veiculo_casos_cliente_nos_anexos after update of cliente_id on public.veiculo_casos
  for each row when (new.cliente_id is distinct from old.cliente_id)
  execute function public.veiculo_casos_cliente_nos_anexos();

create or replace function public.veiculo_anexo_rotulo(p_tipo text)
returns text language sql immutable set search_path = public as $$
  select case p_tipo
    when 'nota_arrematacao' then 'Nota de venda / arrematação'
    when 'comprovante_pagamento_lance' then 'Comprovante de pagamento do lance'
    when 'comprovante_comissao' then 'Comprovante da comissão do leiloeiro'
    when 'termo_responsabilidade' then 'Termo de responsabilidade'
    when 'autorizacao_retirada' then 'Autorização de retirada'
    when 'procuracao' then 'Procuração'
    when 'laudo_vistoria' then 'Laudo de vistoria'
    when 'crlv_atrv' then 'CRLV / ATPV-e / DUT'
    when 'comprovante_transferencia' then 'Comprovante de transferência'
    when 'documento_final' then 'Documento em nome do cliente'
    when 'foto_veiculo' then 'Foto do veículo'
    else 'Outro documento' end;
$$;

-- Anexou → entra sozinho na linha do tempo, com a MESMA visibilidade do documento (interno não vaza pelo evento).
create or replace function public.veiculo_anexo_registra_evento()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.veiculo_caso_eventos (caso_id, etapa, titulo, observacao, data_evento, origem, visivel_cliente, autor_id, anexo_id)
    select new.caso_id, c.etapa, 'Documento anexado: ' || public.veiculo_anexo_rotulo(new.tipo), new.descricao,
           (now() at time zone 'America/Sao_Paulo')::date, 'anexo', new.visivel_cliente, new.enviado_por, new.id
      from public.veiculo_casos c where c.id = new.caso_id;
  else
    update public.veiculo_caso_eventos set visivel_cliente = new.visivel_cliente where anexo_id = new.id;
  end if;
  return new;
end $$;
create trigger veiculo_anexo_registra_evento after insert or update of visivel_cliente on public.veiculo_caso_anexos
  for each row execute function public.veiculo_anexo_registra_evento();

-- Excluiu → o rastro fica para a equipe, mas o cliente deixa de ver um documento que não existe mais.
create or replace function public.veiculo_anexo_excluido()
returns trigger language plpgsql set search_path = public as $$
begin
  update public.veiculo_caso_eventos
     set visivel_cliente = false,
         observacao = concat_ws(E'\n', observacao, 'Documento excluído em ' || to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'))
   where anexo_id = old.id;
  return old;
end $$;
create trigger veiculo_anexo_excluido before delete on public.veiculo_caso_anexos
  for each row execute function public.veiculo_anexo_excluido();

-- ── E-mail ao cliente (fila) ──────────────────────────────────────────────────────────────
-- Agrupa: o aviso nasce com 10 min de espera e, enquanto não sai, os próximos anexos do MESMO caso entram nele.
-- A trava por caso impede dois envios simultâneos de criarem dois avisos. SECURITY INVOKER de propósito: só o
-- servidor (service_role) escreve em emails_fila. Devolve true se criou o e-mail, false se agrupou.
create or replace function public.veiculo_anexo_enfileirar_email(
  p_caso uuid, p_user uuid, p_destinatario text, p_assunto text, p_html text, p_texto text)
returns boolean language plpgsql set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('veiculo_anexo_email:' || p_caso::text));
  if exists (select 1 from public.emails_fila f where f.status = 'pendente' and f.tipo = 'veiculo_documento_anexado'
               and f.headers->>'X-Veiculo-Caso' = p_caso::text and f.destinatario = p_destinatario) then
    return false;
  end if;
  insert into public.emails_fila (destinatario, assunto, html, texto_plano, reply_to, tipo, user_id, agendado_para, headers)
  values (p_destinatario, p_assunto, p_html, p_texto, null, 'veiculo_documento_anexado', p_user,
          now() + interval '10 minutes', jsonb_build_object('X-Veiculo-Caso', p_caso::text));
  return true;
end $$;

-- Documento excluído ou escondido antes de o aviso sair: se não sobrou nenhum novo, o aviso é descartado.
create or replace function public.veiculo_anexo_descarta_aviso()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.emails_fila f set status = 'descartado', processado_em = now(),
         erro = 'documento excluído ou ocultado antes do envio'
   where f.status = 'pendente' and f.tipo = 'veiculo_documento_anexado'
     and f.headers->>'X-Veiculo-Caso' = old.caso_id::text
     and not exists (select 1 from public.veiculo_caso_anexos a where a.caso_id = old.caso_id
                       and a.visivel_cliente and a.criado_em >= f.criado_em - interval '2 minutes');
  return null;
end $$;
create trigger veiculo_anexo_descarta_aviso after delete or update of visivel_cliente on public.veiculo_caso_anexos
  for each row execute function public.veiculo_anexo_descarta_aviso();

-- ── RLS ────────────────────────────────────────────────────────────────────────────────────
alter table public.veiculo_caso_anexos enable row level security;

create policy veiculo_anexos_le on public.veiculo_caso_anexos for select to authenticated
  using (public.veiculo_assessoria_pode_lancar() or (visivel_cliente and exists (
    select 1 from public.veiculo_casos c where c.id = caso_id and c.cliente_id = (select auth.uid()))));
create policy veiculo_anexos_lanca on public.veiculo_caso_anexos for insert to authenticated
  with check (public.veiculo_assessoria_pode_lancar());
create policy veiculo_anexos_edita on public.veiculo_caso_anexos for update to authenticated
  using (public.veiculo_assessoria_pode_lancar()) with check (public.veiculo_assessoria_pode_lancar());
create policy veiculo_anexos_apaga on public.veiculo_caso_anexos for delete to authenticated
  using (public.eh_funcao('admin'));

-- ── Storage (bucket documentos, pasta veiculos/) ───────────────────────────────────────────
-- Cliente: só o arquivo que tem linha visível no próprio caso. Apagar arquivo é do servidor (service_role).
create policy documentos_veiculos_le on storage.objects for select to authenticated
  using (bucket_id = 'documentos' and split_part(name, '/', 1) = 'veiculos' and (
    public.veiculo_assessoria_pode_lancar() or exists (
      select 1 from public.veiculo_caso_anexos a join public.veiculo_casos c on c.id = a.caso_id
       where a.storage_path = objects.name and a.visivel_cliente and c.cliente_id = (select auth.uid()))));
create policy documentos_veiculos_envia on storage.objects for insert to authenticated
  with check (bucket_id = 'documentos' and split_part(name, '/', 1) = 'veiculos'
    and public.veiculo_assessoria_pode_lancar());
