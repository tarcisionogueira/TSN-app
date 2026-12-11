-- CADA LANÇAMENTO TEM O SEU GRUPO (11/12, dono): "quando encerrar essa campanha o convite pela automação do WhatsApp deve
-- parar de indicar esse grupo, pois no próximo lançamento será outro grupo".
-- 1) O convite passa a ser registrado POR GRUPO (link), não por pessoa: no próximo lançamento, quem já foi convidado
--    para o grupo da PPA7D é convidado para o grupo novo.
-- 2) A PPA7D ganha prazo do grupo = fim da campanha (código PALESTRA-PPA7D vale até 22/12 23h59 de Brasília).
--    Depois disso a IA para de convidar; o lançamento seguinte usa o grupo dele.

alter table public.wa_conversas add column if not exists grupo_convidado_link text;
comment on column public.wa_conversas.grupo_convidado_link is 'Link do grupo para o qual a pessoa foi convidada (11/12). Convite novo quando o grupo do lançamento muda.';

-- Os 5 convidados à mão em 11/12 foram para o grupo da PPA7D.
update public.wa_conversas set grupo_convidado_link = 'https://chat.whatsapp.com/Iw9YqqwrWVS1cPdEmBF7IZ'
 where grupo_convidado_em is not null and grupo_convidado_link is null;

do $$
declare d text := pg_get_functiondef('public.dossie_do_chamado(uuid)'::regprocedure);
begin
  if position('grupo_convidado_link' in d) > 0 then return; end if;
  if position('w.optout_em, w.grupo_convidado_em' in d) = 0 or position('''grupo_convidado_em'', v_wa.grupo_convidado_em))' in d) = 0 then
    raise exception 'dossie_do_chamado mudou: âncoras não encontradas';
  end if;
  d := replace(d, 'w.optout_em, w.grupo_convidado_em', 'w.optout_em, w.grupo_convidado_em, w.grupo_convidado_link');
  d := replace(d, '''grupo_convidado_em'', v_wa.grupo_convidado_em))', '''grupo_convidado_em'', v_wa.grupo_convidado_em,' || chr(10) || '      ''grupo_convidado_link'', v_wa.grupo_convidado_link))');
  execute d;
end $$;

update public.app_config
   set value = (select jsonb_agg(case when e->>'grupo' = 'https://chat.whatsapp.com/Iw9YqqwrWVS1cPdEmBF7IZ'
                                      then e || jsonb_build_object('grupo_ate', '2026-12-23T02:59:00.000Z') else e end)
                  from jsonb_array_elements(value::jsonb) e)::text
 where key = 'wa_lancamentos';
