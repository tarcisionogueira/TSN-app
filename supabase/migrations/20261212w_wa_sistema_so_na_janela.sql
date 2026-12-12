-- Regra do dono (12/12): o WhatsApp é RECEPTIVO. O SISTEMA só envia modelo por iniciativa própria com a janela
-- gratuita aberta (o cliente escreveu nas últimas N horas). Comunicação ativa (lançamento, avisos) vai por e-mail.
-- Modelos mandados pela EQUIPE (lotes e envio individual no Atendimento) não passam por aqui: são decisão humana.
insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('wa.sistema_so_na_janela', '{"horas": 24}'::jsonb,
  'WhatsApp receptivo: o sistema só inicia mensagem (modelo) com a janela gratuita aberta; fora dela, e-mail. Equipe (lotes/Atendimento) é exceção humana. Dono, 12/12.',
  array['wa_janela_aberta'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

create or replace function public.wa_janela_aberta(p_tel text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select w.ultima_msg_deles_em > now() - make_interval(hours => coalesce((
             select (r.valor->>'horas')::int from regra_negocio r where r.chave = 'wa.sistema_so_na_janela' and r.ativo), 24))
      from wa_conversas w where w.telefone = p_tel limit 1), false);
$$;
revoke all on function public.wa_janela_aberta(text) from public, anon, authenticated;
grant execute on function public.wa_janela_aberta(text) to service_role;
