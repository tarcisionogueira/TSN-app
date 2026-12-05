-- #410 (05/12): recusas "descartado: valor" do Freitas gravadas com 10 dias fixos caíam depois do leilão
-- (8225: abre lances 09/12, encerra 14/12, rever_apos 15/12). O runner passa a usar diasReleituraTemporaria
-- (scripts/lib/motor/runner.mjs); as já gravadas voltam à fila em até 3 dias.
update coleta_lote_recusado set rever_apos = least(rever_apos, now() + interval '3 days')
 where fonte = 'FREITAS' and motivo like 'descartado: valor%' and rever_apos > now() + interval '3 days';
