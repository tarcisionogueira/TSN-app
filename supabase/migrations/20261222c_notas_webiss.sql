-- 22/12 (dono): nota de serviço direto no WebISS (prefeitura), Asaas só com a cobrança. Continua DESLIGADA.
alter table public.notas_fiscais
  add column if not exists emissor text,
  add column if not exists rps_serie text,
  add column if not exists rps_numero bigint,
  add column if not exists codigo_verificacao text,
  add column if not exists xml text;
-- O número do RPS é a trava contra nota em dobro: a prefeitura recusa o mesmo número duas vezes.
create unique index if not exists notas_fiscais_rps_uk on public.notas_fiscais (ambiente, rps_serie, rps_numero) where rps_numero is not null;

-- Reserva (uma vez só por nota) o próximo RPS da série. p_inicio = próximo número informado pela contabilidade.
create or replace function public.nf_reservar_rps(p_id uuid, p_serie text, p_inicio bigint) returns bigint
language plpgsql security definer set search_path = public as $$
declare v bigint; amb text;
begin
  select ambiente into amb from public.notas_fiscais where id = p_id;
  if not found then raise exception 'nota inexistente'; end if;
  perform pg_advisory_xact_lock(hashtext('nf_rps:' || coalesce(amb,'') || ':' || p_serie));
  select rps_numero into v from public.notas_fiscais where id = p_id;
  if v is not null then return v; end if;
  select greatest(coalesce(max(rps_numero), 0) + 1, p_inicio) into v from public.notas_fiscais
   where rps_serie = p_serie and ambiente is not distinct from amb;
  update public.notas_fiscais set rps_serie = p_serie, rps_numero = v, emissor = 'webiss', updated_at = now() where id = p_id;
  return v;
end $$;
revoke all on function public.nf_reservar_rps(uuid, text, bigint) from public, anon, authenticated;
grant execute on function public.nf_reservar_rps(uuid, text, bigint) to service_role;

-- Certificado digital A1, cifrado pelo servidor (AES-GCM, chave só no ambiente da Vercel). Sem política: só o servidor lê.
create table if not exists public.nf_certificado (
  id smallint primary key default 1 check (id = 1),
  conteudo text not null,
  titular text,
  documento text,
  valido_ate timestamptz not null,
  enviado_por uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.nf_certificado enable row level security;
revoke all on public.nf_certificado from anon, authenticated;

-- Dados do WebISS na configuração (não mexe no que já existe).
update public.app_config
   set value = (jsonb_build_object('emissor_servico', 'webiss', 'webiss', jsonb_build_object(
         'ambiente', 'homologacao', 'cnpj', '02311492000161', 'inscricao_municipal', '120170', 'codigo_municipio', '2910800',
         'serie', null, 'proximo_rps', null, 'cancelar_devolucao', true)) || value::jsonb)::text
 where key = 'nf_emissao';
