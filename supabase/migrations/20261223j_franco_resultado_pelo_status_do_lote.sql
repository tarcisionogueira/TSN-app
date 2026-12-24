-- 23/12: Franco Leilões — 22 de 32 "vendidos" sem valor eram lotes sem lance ou suspensos.
-- O leitor do tempo real (api/_resultado-leilaoeletronico.js) somava o status do LEILÃO ("Arrematado",
-- porque um lote do evento vendeu) ao do lote. Conferido lote a lote no GetRealTime da francoleiloes.com.br:
-- 19 "Encerrado" sem lance e sem vencedor, 3 "Suspenso" sem vencedor. Os 10 arrematados (e o 10176,
-- suspenso com vencedor de R$ 490.000) ficam como estão.
do $$
begin
  update public.imoveis_leilao
     set resultado_leilao = 'sem_lance', valor_lance_vencedor = null, resultado_apurado_em = now()
   where fonte = 'FRANCOLEILOES' and resultado_leilao = 'vendido'
     and coalesce(url_lote, link_edital) ~ '/(10354|9734|10352|9475|10357|10174|10173|10359|10178|10190|9725|10358|10353|10175|10177|10361|10179|9728|10355)/?$';

  update public.imoveis_leilao
     set resultado_leilao = 'cancelado', valor_lance_vencedor = null, resultado_apurado_em = now(),
         ativo = false, suprimido_motivo = coalesce(suprimido_motivo, 'leilao_cancelado')
   where fonte = 'FRANCOLEILOES' and resultado_leilao = 'vendido'
     and coalesce(url_lote, link_edital) ~ '/(10172|10232|10171)/?$';

  perform public.mercado_resultado_registrar('2026-09-01');
end $$;
