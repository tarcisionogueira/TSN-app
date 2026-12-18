-- 18/12 (dono): honorário da assessoria de veículo passa a "pago" SOZINHO quando a cobrança avulsa
-- vinculada (veiculo_casos.cobranca_id) é paga — antes dependia do botão "Marcar honorário pago", e o
-- painel de arrematações de veículo contava como "cobrado" o que já tinha entrado.
-- A cobrança agora carrega termo + procuração (api/_termo-assessoria-veiculo.js): o aceite vira evento
-- interno na linha do tempo, com a data, para a equipe saber que a procuração está assinada.
create or replace function public.veiculo_caso_cobranca_paga()
returns trigger language plpgsql set search_path to 'public' as $$
declare c record;
begin
  for c in select id, etapa from public.veiculo_casos where cobranca_id = new.id loop
    if new.termo_aceito_em is not null and old.termo_aceito_em is null then
      insert into public.veiculo_caso_eventos (caso_id, etapa, titulo, data_evento, observacao, visivel_cliente, origem)
      values (c.id, c.etapa, 'Termo de assessoria e procuração aceitos pelo cliente',
              (new.termo_aceito_em at time zone 'America/Sao_Paulo')::date,
              'Aceite eletrônico no ato do pagamento do honorário (cobrança ' || new.id || ').', false, 'manual');
    end if;
    if new.status = 'paga' and old.status is distinct from 'paga' then
      update public.veiculo_casos set honorario_status = 'pago'
       where id = c.id and honorario_status not in ('pago', 'isento');
      insert into public.veiculo_caso_eventos (caso_id, etapa, titulo, data_evento, observacao, visivel_cliente, origem)
      values (c.id, c.etapa, 'Honorário da assessoria pago',
              coalesce((new.pago_em at time zone 'America/Sao_Paulo')::date, current_date),
              'Valor: R$ ' || to_char(coalesce(new.valor_pago_pix, new.valor), 'FM999G999G990D00'), false, 'manual');
    end if;
  end loop;
  return new;
end $$;

-- security invoker: quem paga/aceita grava com a service key (webhook, cobranca-avulsa-termo).
create or replace trigger trg_veiculo_caso_cobranca_paga
  after update of status, termo_aceito_em on public.cobrancas_avulsas
  for each row execute function public.veiculo_caso_cobranca_paga();
