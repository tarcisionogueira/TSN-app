-- 13/12 (bug bounty dos crons) — lote do WhatsApp oficial: REIVINDICAR o item antes de enviar.
--
-- O DEFEITO: api/_wa-lotes.js lia os itens `pendente` e enviava o modelo (mensagem PAGA da Meta) sem marcar nada
-- antes. O cron roda a cada minuto com maxDuration de 60 s e até 20 envios em série; com a Meta lenta, a rodada
-- seguinte começava com a anterior ainda no laço, lia os MESMOS pendentes e a pessoa recebia o modelo duas vezes.
-- E se a Vercel matasse a função entre o envio e o PATCH 'enviado', o item seguia 'pendente' e saía de novo.
--
-- O CONSERTO (no código): o item é reivindicado carimbando `reivindicado_em` num PATCH filtrado por
-- `reivindicado_em is null` (atômico por linha; só quem mudou a linha envia). O status continua 'pendente' até o
-- desfecho — de propósito, para não trocar o check de status (exigiria DROP CONSTRAINT). Reivindicado há mais de
-- 10 min sem desfecho vira 'falhou' com motivo "INCERTO" e NÃO é reenviado.
alter table public.wa_lote_itens add column if not exists reivindicado_em timestamptz;
create index if not exists wa_lote_itens_reivindicados on public.wa_lote_itens (lote_id, reivindicado_em)
  where status = 'pendente' and reivindicado_em is not null;
