-- 23/12 (dono): a reunião individual da Assessoria é transcrita "para aprendizado da IA que conversa no WhatsApp".
-- Até aqui a transcrição da avaliação individual era guardada e nada a lia (só a reunião com o analista gerava lição, e
-- para os relatórios). Agora cada transcrição ganha uma ANÁLISE: quem é a pessoa, o que quer comprar, objeções e lição.
-- Quem preenche: api/_reuniao-aprendizado.js, no meet-transcricoes-cron. Só acrescenta; nada existente muda de sentido.
alter table public.transcricoes_reuniao
  add column if not exists telefone text,
  add column if not exists analise jsonb,
  add column if not exists analise_status text not null default 'pendente'
    check (analise_status in ('pendente', 'pronta', 'curta', 'falhou')),
  add column if not exists analise_tentativas int not null default 0,
  add column if not exists analise_erro text,
  add column if not exists analisada_em timestamptz;
comment on column public.transcricoes_reuniao.analise_status is
  'Só vale para origem = avaliacao. pendente | pronta | curta (sem conversa suficiente para aprender) | falhou (5 tentativas)';
create index if not exists transcricoes_reuniao_analise_idx on public.transcricoes_reuniao (created_at)
  where origem = 'avaliacao' and analise_status = 'pendente';

-- Leads quentes para a Assessoria (mesma régua do filtro "Potencial: Assessoria" do Atendimento), que falaram nos últimos
-- 30 dias, sem reunião futura. Fora: equipe e quem pediu para sair. Só o servidor chama (rota /api/agenda-reunioes).
create or replace function public.reunioes_leads_quentes()
returns table (telefone text, nome text, chamado_id uuid, temperatura text, interesse text, ultima_msg_em timestamptz)
language plpgsql stable security invoker set search_path = public as $$
begin
  perform public.agenda_exige_servidor();
  return query
    select w.telefone, coalesce(nullif(p.nome, ''), w.nome), w.chamado_id, c.temperatura::text, w.interesse, w.ultima_msg_deles_em
      from public.wa_conversas w
      left join public.perfis p on p.id = w.user_id
      left join public.chamados c on c.id = w.chamado_id
     where w.optout_em is null and w.ultima_msg_deles_em > now() - interval '30 days'
       and (w.interesse = 'assessoria' or w.dossie->>'caminho' = 'arrematar' or p.perfil_ia->>'caminho' = 'arrematar')
       and coalesce(p.role, '') not in ('admin', 'analista', 'consultor', 'advogado', 'assessorado')
       and not exists (select 1 from public.agenda_avaliacao a
                        where a.reservado_em is not null and a.inicio > now()
                          and public.agenda_chave_telefone(a.telefone) = public.agenda_chave_telefone(w.telefone))
     order by (c.temperatura = 'quente') desc nulls last, w.ultima_msg_deles_em desc
     limit 60;
end $$;
