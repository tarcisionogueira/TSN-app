-- #371 (30/11): os 2 lotes do Kleiber (comarca de Cuiabá, leilão 176/2026) gravados como Santa Tereza/RS — o coletor
-- leu "Bairro Santa Tereza" como cidade (corrigido em scripts/lib/cidade-slug-lote.mjs). A página do lote diz
-- "Matrícula 8.486 do CRI de Poconé/MT" (lote 2178) e "Matrícula 8.863 do CRI de Poconé/MT" (lote 2176): o imóvel está
-- em Poconé. Não dá para só zerar: trg_preservar_endereco devolve a cidade antiga quando a nova vem vazia.
update public.imoveis_leilao set cidade = 'Poconé', estado = 'MT'
 where estado = 'RS' and cidade = 'Santa Tereza'
   and url_lote ~ '^https://kleiberleiloes\.com\.br/eventos/leilao/tribunal-de-justica-comarca-de-cuiaba/lote/(2176|2178)/';
