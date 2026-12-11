-- 12/12 (dono): a pasta ao jurídico só sai com os DOIS relatórios (mercadológico + documental) e, antes de enviar, a
-- equipe escolhe se pede matrícula atualizada. Pedindo, o envio fica AGENDADO: o cliente paga a matrícula (cobrança +
-- WhatsApp + comprovante, mesmo fluxo de 11/12) → a ONR entrega → o e-mail sai sozinho ao jurídico com a matrícula do
-- leiloeiro e a nova. Antes de um arremate não há `arrematados`: o serviço de cartório passa a aceitar caso/imóvel/cliente.

-- Preço por CLIENTE (o de 11/12 é por arremate). Sem cliente (estudo do próprio dono pela tela do lote) ou cliente
-- admin = isento, pela mesma regra 'cartorio.operacao_do_dono_isenta'.
create or replace function public.cartorio_preco_cliente(p_tipo text, p_cliente_id uuid)
-- SECURITY INVOKER: só lê preço (regras 'cartorio.honorarios', 'cartorio.custo_estimado', 'cartorio.operacao_do_dono_isenta').
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  v_hon jsonb; v_est jsonb; v_isenta boolean; v_dono boolean; v_honorario numeric; v_custo numeric;
begin
  if p_tipo not in ('visualizacao', 'inteiro_teor', 'averbacao', 'registro', 'exigencia_extra') then
    raise exception 'tipo de serviço de cartório inválido: %', p_tipo;
  end if;
  select valor into v_hon from regra_negocio where chave = 'cartorio.honorarios' and ativo;
  select valor into v_est from regra_negocio where chave = 'cartorio.custo_estimado' and ativo;
  select coalesce((valor->>'ativo')::boolean, false) into v_isenta from regra_negocio where chave = 'cartorio.operacao_do_dono_isenta' and ativo;
  if v_hon is null then raise exception 'regra cartorio.honorarios ausente ou inativa'; end if;
  if p_cliente_id is null then v_dono := true;
  else select coalesce(p.role = 'admin', false) into v_dono from perfis p where p.id = p_cliente_id;
  end if;
  v_dono := coalesce(v_dono, false) and coalesce(v_isenta, false);
  v_honorario := case when v_dono then 0 else coalesce((v_hon->>p_tipo)::numeric, 0) end;
  v_custo := case when p_tipo in ('visualizacao', 'inteiro_teor') then coalesce((v_est->>p_tipo)::numeric, 0) else 0 end;
  return jsonb_build_object('tipo', p_tipo, 'isento', v_dono, 'honorario', v_honorario, 'custo_estimado', v_custo,
    'total_agora', case when v_dono then 0 else v_honorario + v_custo end);
end $$;

update regra_negocio set aplicada_por = array['cartorio_preco', 'cartorio_preco_cliente'], atualizado_em = now()
 where chave in ('cartorio.honorarios', 'cartorio.custo_estimado', 'cartorio.operacao_do_dono_isenta');

alter table public.cartorio_servicos add column if not exists caso_id uuid references casos(id) on delete set null;
create index if not exists cartorio_servicos_caso_idx on public.cartorio_servicos (caso_id);
create index if not exists cartorio_servicos_imovel_idx on public.cartorio_servicos (imovel_id);

-- Envio ao jurídico esperando a matrícula. O corpo do envio (texto, destinatários, relatórios em PDF) mora no bucket
-- `documentos` em `corpo_path` — PDF em base64 não cabe bem numa linha. Quem envia é o mesmo /api/enviar-email-caso,
-- chamado pelo cron com o CRON_SECRET em nome de quem agendou.
create table if not exists public.juridico_envios_agendados (
  id uuid primary key default gen_random_uuid(),
  imovel_id uuid,
  caso_id uuid references casos(id) on delete set null,
  cartorio_servico_id bigint references cartorio_servicos(id) on delete set null,
  modalidade text not null check (modalidade in ('visualizacao', 'inteiro_teor')),
  status text not null default 'aguardando_matricula' check (status in ('aguardando_matricula', 'enviando', 'enviado', 'erro', 'cancelado')),
  corpo_path text not null,
  destinatarios text[] not null default '{}',
  tentativas int not null default 0,
  erro text,
  resultado jsonb,
  enviado_em timestamptz,
  criado_por uuid references auth.users(id) on delete set null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists juridico_envios_agendados_status_idx on public.juridico_envios_agendados (status) where status in ('aguardando_matricula', 'enviando');
create index if not exists juridico_envios_agendados_imovel_idx on public.juridico_envios_agendados (imovel_id);
alter table public.juridico_envios_agendados enable row level security; -- só o servidor
