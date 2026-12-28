-- TEMPERATURA DO CHAMADO FINALIZADO (28/12): a varredura de 5 em 5 min pulava os finalizados, e a etiqueta parava no dia do
-- encerramento. Conferência em seco de 28/12: 135 finalizados marcados "quente"; pela regra vigente seriam 32.
-- A regra não muda, só o alcance: finalizado que ainda não está frio também é recalculado. Marcação manual segue valendo 7 dias.
-- Só create or replace: nada é apagado. Não envia mensagem.

create or replace function public.chamado_temperatura_atualizar(p_chamado uuid default null)
returns table (chamado_id uuid, antes text, depois text, motivo text)
language plpgsql
set search_path = public
as $$
begin
  if not exists (select 1 from regra_negocio where chave = 'atendimento.temperatura_lead' and ativo) then
    return;
  end if;
  return query
  with alvo as (
    select ch.id, ch.temperatura as antes, r.temperatura as depois, r.motivo
      from chamados ch
      cross join lateral public.chamado_temperatura_calcular(ch.id) r
     -- regra_negocio: atendimento.temperatura_lead. Finalizado também esfria (28/12); já frio sai da varredura.
     where (p_chamado is null and (ch.status <> 'finalizado' or ch.temperatura is distinct from 'frio') or ch.id = p_chamado)
       -- Só conversa de LEAD (WhatsApp/Instagram). No seco de 11/12, sem este filtro, ~190 chamados do app (o
       -- "Como está sendo sua experiência?" automático, análises) ganhariam ❄️ — ruído, não lead.
       and (ch.canal = 'whatsapp' or exists (select 1 from chamados_mensagens mm
                                              where mm.chamado_id = ch.id and mm.canal in ('whatsapp', 'instagram')))
       -- coalesce: com origem/data nulas, o `not (...)` dava NULL e o chamado nunca classificado ficava de fora (seco de 11/12)
       and not (coalesce(ch.temperatura_origem, '') = 'operador'
                and coalesce(ch.temperatura_em, '-infinity'::timestamptz) > now() - interval '7 days')
  ), gravado as (
    update chamados ch
       set temperatura = a.depois, temperatura_motivo = a.motivo, temperatura_origem = 'ia',
           -- primeira passada: guarda a leitura antiga da IA como sinal antes de a etiqueta ser trocada
           temperatura_ia = coalesce(ch.temperatura_ia, case when ch.temperatura_motivo is null and coalesce(ch.temperatura_origem, 'ia') = 'ia'
                                                             then ch.temperatura end),
           temperatura_em = case when ch.temperatura is distinct from a.depois then now() else ch.temperatura_em end
      from alvo a
     where ch.id = a.id
       and (ch.temperatura is distinct from a.depois or ch.temperatura_motivo is distinct from a.motivo
            or ch.temperatura_origem is distinct from 'ia')
    returning ch.id
  )
  select a.id, a.antes, a.depois, a.motivo from alvo a join gravado g on g.id = a.id;
end;
$$;
