-- 11/12 (dono): "toda conversa é armazenada e nunca apaga, para termos registro de tudo".
--
-- ANTES desta migração isso era verdade só na prática: nenhum código/cron apagava, mas
--  (a) `chamados` e `chamados_mensagens` tinham política DELETE para o próprio cliente e para
--      admin/consultor/analista — a cópia que o Atendimento mostra podia sumir por um clique futuro;
--  (b) `wa_mensagens` cai em CASCATA se a `wa_conversas` for apagada.
-- Agora a trava é do BANCO: qualquer DELETE (inclusive service role e cascata) nessas quatro
-- tabelas é recusado, e TRUNCATE também.
--
-- Fora da trava, de propósito: o acervo cru do Instagram (`ig_mensagens`/`ig_conversas`) mantém a
-- retenção LGPD de 180 dias de `ig_limpar_antigas` (decisão anterior do dono). A conversa do
-- Instagram que virou chamado continua guardada para sempre em `chamados_mensagens`.
--
-- Saída de emergência (pedido LGPD de eliminação, limpeza de teste) — SÓ o dono, no SQL Editor,
-- dentro de uma transação:
--   begin; set local bidpro.permitir_apagar_conversa = 'sim'; delete from ...; commit;
-- O `set local` vale só para aquela transação; nada fica destravado depois.

create or replace function public.conversa_nunca_apaga()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(current_setting('bidpro.permitir_apagar_conversa', true), '') = 'sim' then
    return case when tg_level = 'ROW' then old else null end;
  end if;
  raise exception 'Conversas são registro permanente: % não pode ser apagada (decisão do dono, 11/12). Ver 20261212h_conversas_nunca_apagam.sql.', tg_table_name
    using errcode = 'P0001';
end;
$$;

comment on function public.conversa_nunca_apaga() is
  'Trava de registro permanente das conversas (WhatsApp + Atendimento). Recusa DELETE/TRUNCATE salvo '
  'set local bidpro.permitir_apagar_conversa = ''sim'' na mesma transação (só o dono).';

do $$
declare t text;
begin
  foreach t in array array['wa_conversas','wa_mensagens','chamados','chamados_mensagens'] loop
    execute format('create or replace trigger %I before delete on public.%I for each row execute function public.conversa_nunca_apaga()',
                   t || '_nunca_apaga', t);
    execute format('create or replace trigger %I before truncate on public.%I for each statement execute function public.conversa_nunca_apaga()',
                   t || '_nunca_trunca', t);
  end loop;
end $$;
