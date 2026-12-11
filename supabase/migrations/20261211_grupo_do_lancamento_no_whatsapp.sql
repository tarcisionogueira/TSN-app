-- GRUPO DO LANÇAMENTO NO WHATSAPP (11/12, dono): "convidar todo mundo que interagir pra participar desse grupo no
-- momento certo, mas também precisamos das informações do dossiê do lead".
-- O link fica no lançamento (app_config.wa_lancamentos, campo `grupo`, editável em Admin › Lançamentos). A IA convida
-- quando o dossiê mínimo está completo (api/whatsapp-responder.js, momentoDoGrupo) e o código cola o link.
-- Aqui: o carimbo do convite (uma vez por pessoa) e o carimbo no Dossiê do Atendimento.

alter table public.wa_conversas add column if not exists grupo_convidado_em timestamptz;
comment on column public.wa_conversas.grupo_convidado_em is 'Quando a IA mandou o link do grupo do lançamento (11/12). Evita convidar de novo.';

-- Dossiê do chamado passa a mostrar o convite. Troca de texto na definição viva, com âncora conferida.
do $$
declare d text := pg_get_functiondef('public.dossie_do_chamado(uuid)'::regprocedure);
begin
  if position('grupo_convidado_em' in d) > 0 then return; end if;
  if position('w.escalada_motivo, w.optout_em' in d) = 0 or position('''optout_em'', v_wa.optout_em))' in d) = 0 then
    raise exception 'dossie_do_chamado mudou: âncoras não encontradas';
  end if;
  d := replace(d, 'w.escalada_motivo, w.optout_em', 'w.escalada_motivo, w.optout_em, w.grupo_convidado_em');
  d := replace(d, '''optout_em'', v_wa.optout_em))', '''optout_em'', v_wa.optout_em,' || chr(10) || '      ''grupo_convidado_em'', v_wa.grupo_convidado_em))');
  execute d;
end $$;

-- Grupo do lançamento PPA7D (palestra de 15/12), informado pelo dono em 11/12.
insert into public.app_config (key, value)
values ('wa_lancamentos', '[{"titulo":"Palestra online e gratuita: Como ficar pronto para arrematar em 7 dias","data":"2026-12-15T23:00:00.000Z","oferta":"Gratuita e online, com o Tarcísio. ANTES de mandar o link, pergunte se a pessoa quer garantir a vaga; com o sim, mande o link para ela se inscrever","link":"https://lucreantesdearrematar.com.br/ppa7d?utm_source=whatsapp&utm_medium=ia&utm_campaign=ppa7d","grupo":"https://chat.whatsapp.com/Iw9YqqwrWVS1cPdEmBF7IZ","ativo":true}]')
on conflict (key) do update set value = excluded.value;
