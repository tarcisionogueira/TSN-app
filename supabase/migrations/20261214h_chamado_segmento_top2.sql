-- top2 é o plano Investidor Pro, cujo segmento no atendimento é 'investidor' (wa_segmento_do_usuario,
-- ChatSuporte.segmentoDoRole e api/atendimento-canal.js já mapeiam assim). Um chamado de 28/11 ficou com o NOME DO
-- PLANO no segmento ('top2'), e por isso nenhuma regra de escopo o alcançava: só o admin o via (14/12, dono aprovou
-- que o analista veja os clientes Investidor Pro). Corrige o dado e impede a repetição.
update public.chamados set segmento = 'investidor' where segmento = 'top2';
alter table public.chamados add constraint chamados_segmento_valido
  check (segmento is null or segmento in ('interno','clube','assessorado','investidor','explorador','curioso','outro')) not valid;
alter table public.chamados validate constraint chamados_segmento_valido;
