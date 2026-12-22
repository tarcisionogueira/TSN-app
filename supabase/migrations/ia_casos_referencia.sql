-- CASOS DE REFERÊNCIA (22/12, dono): "cada pessoa efetivada, com pagamento, se torna uma referência para aprimorar a
-- conversa, pois precisa entender os desejos, as emoções das pessoas e as intenções dela para oferecer o produto certo.
-- A oferta certa, na hora errada, é uma oferta errada, e acaba queimando um lead que poderia ser um pagador."
--
-- Uma linha por pagamento de quem conversou com a IA no WhatsApp. O whatsapp-sdr-aprendizado-cron lê a conversa ATÉ o
-- pagamento e grava o que a pessoa queria (desejo), o que sentia (emoção), para que (intenção), o que travou (objeções),
-- o que destravou (gatilho) e QUANDO a oferta entrou (momento). Os números do momento (falas até a oferta, dias até
-- pagar) são medidos no banco, não deduzidos pela IA. O supervisor usa os casos para propor diretrizes; o prompt da IA
-- que conversa NÃO recebe caso de cliente (não cita cliente específico) — só as diretrizes que o dono ativar.

create table if not exists public.ia_casos_referencia (
  id                bigserial primary key,
  user_id           uuid not null,
  telefone          text not null,
  produto           text not null,          -- produto_tipo da compra ou plano_key do plano
  valor             numeric,
  pago_em           timestamptz not null,
  desejo            text,
  emocao            text,
  intencao          text,
  objecoes          text,
  gatilho           text,
  momento_oferta    text,
  licao             text,
  falas_ate_oferta  int,                    -- falas da pessoa antes da 1ª oferta (wa_conversas.oferta_em); null = sem oferta registrada
  falas_ate_pagar   int,
  dias_ate_pagar    numeric(6,1),           -- da 1ª mensagem dela até o pagamento
  criado_em         timestamptz not null default now(),
  unique (user_id, produto, pago_em)
);
alter table public.ia_casos_referencia enable row level security;  -- sem política: só o servidor

create or replace function public.admin_ia_casos_referencia()
 returns setof public.ia_casos_referencia
 language sql stable security definer set search_path to 'public'
as $function$
  select * from public.ia_casos_referencia
   where exists (select 1 from public.perfis p where p.id = auth.uid() and p.role = 'admin')
   order by pago_em desc limit 100
$function$;
revoke execute on function public.admin_ia_casos_referencia() from public, anon;
grant  execute on function public.admin_ia_casos_referencia() to authenticated;
