-- 22/12 (dono): emissão das notas de venda. Uma venda pode gerar DUAS notas: serviço (NFS-e, Asaas) e produto
-- (NF-e de livro/revista, Base by Asaas). A fila é separada do pagamento: nota com problema nunca trava venda.
-- Quem escreve é só o servidor (api/_notas-fiscais.js). Nasce DESLIGADA (app_config.nf_emissao → ativo=false).
create table if not exists public.notas_fiscais (
  id uuid primary key default gen_random_uuid(),
  origem text not null check (origem in ('compra','mp','asaas')),
  origem_id text not null,
  user_id uuid references auth.users(id) on delete set null,
  tipo text not null check (tipo in ('servico','produto')),
  descricao text,
  valor numeric(12,2) not null check (valor > 0),
  itens jsonb not null default '[]'::jsonb,
  status text not null default 'pendente'
    check (status in ('aguardando_dados','pendente','enviando','processando','emitida','erro','cancelar','cancelada')),
  externo_id text,
  numero text,
  pdf_url text,
  xml_url text,
  erro text,
  tentativas int not null default 0,
  ambiente text,
  emitida_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (origem, origem_id, tipo)
);
create index if not exists notas_fiscais_status_idx on public.notas_fiscais (status, updated_at);
create index if not exists notas_fiscais_user_idx on public.notas_fiscais (user_id);
create index if not exists notas_fiscais_externo_idx on public.notas_fiscais (externo_id) where externo_id is not null;

alter table public.notas_fiscais enable row level security;
revoke insert, update, delete, truncate on public.notas_fiscais from anon, authenticated;
revoke select on public.notas_fiscais from anon;
create policy notas_fiscais_leitura on public.notas_fiscais for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Botão "Tentar de novo" do Admin: só devolve à fila o que parou com erro. tentativas = -1 marca venda SEM divisão
-- definida (o valor inteiro sairia como serviço): essa não pode ser reenviada daqui.
create or replace function public.nf_reprocessar(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'somente admin'; end if;
  update public.notas_fiscais set status = 'pendente', tentativas = 0, erro = null, updated_at = now()
   where id = p_id and status = 'erro' and tentativas >= 0;
  return found;
end $$;
revoke all on function public.nf_reprocessar(uuid) from public, anon;
grant execute on function public.nf_reprocessar(uuid) to authenticated;

-- Composição já anunciada: curso R$ 997 = 498,50 em publicações + 498,50 em curso e serviços; mensalidade = 1/3 revista;
-- anual de R$ 899 = 12 revistas (R$ 358,80) + serviço, como está na pauta do contador.
-- Os campos nulos são os códigos que o contador informa. `inicio`: só vendas pagas a partir dessa data.
insert into public.app_config (key, value) values ('nf_emissao', $j${
  "ativo": false, "ambiente": "producao", "inicio": null,
  "servico": {"municipalServiceId": null, "municipalServiceCode": null, "municipalServiceName": null, "taxes": null},
  "publicacoes": {
    "livro":   {"nome": "Livro digital", "base_produto_id": null, "ncm": null, "cClassTrib": null},
    "revista": {"nome": "Revista digital BidPro", "base_produto_id": null, "ncm": null, "cClassTrib": null}
  },
  "composicoes": {
    "curso:76a935f1-6a1c-4d87-bc20-33b1699db330": {"servico": 498.50, "livro": 139.70, "revista": 358.80, "descricao": "Curso Pronto para Arrematar em 7 Dias, com acompanhamento e acesso ao sistema BidPro"},
    "plano:top2": {"servico": 60.00, "revista": 29.90, "descricao": "Assinatura Investidor Pro, acesso ao sistema BidPro"},
    "plano:top2_anual": {"servico": 540.20, "revista": 358.80, "descricao": "Assinatura anual Investidor Pro, acesso ao sistema BidPro"},
    "ebook:*": {"livro": 1}
  }
}$j$) on conflict (key) do nothing;
