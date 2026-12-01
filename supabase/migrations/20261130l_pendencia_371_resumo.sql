-- O detalhe da #371 bateu no teto de 4.000 caracteres e cortava as notas novas ("159 → "). Resumo do estado atual.
update public.pendencias_projeto set detalhe =
'Lotes ativos sem UF somem de /leiloes. 204 (28/10) → 79 (30/11 noite). Histórico completo no git (8d66025, 7e3e7df, 20261117e, 5df3f7b4, f3cd1cd9, b2731f39, ec95a391).
O que já existe: gatilho trg_zx_local_do_texto (local_do_texto → local_do_evento → local_pela_uf_da_fonte → bairro_carioca), só município do IBGE; inferirUF/cidadeDoSlugLote nos coletores; naoEhImovel tira ônibus/caçamba/bens móveis.
30/11 (ec95a391): slug do LEILÃO na fallback por UF da fonte; "Santana do Livramento" → Sant''Ana; "comarca de <cidade de UF única>" dá UF do foro (Kleiber/Cuiabá → MT; 18/18 onde a UF gravada estava certa); coletor SUPORTE não lê mais rua/bairro como cidade (2 lotes "Santa Tereza/RS" eram Poconé/MT pelo CRI). ATENÇÃO: trg_preservar_endereco devolve a cidade/UF antiga quando a nova vem vazia — corrigir valor errado exige gravar o certo, não zerar.
RESTA 79, quase todos SEM lugar na página: TURANI 12 (só bairro/loteamento), SUPORTE ~10, ALBERTOMACEDO 10 ("Vila Rica do Abais", cidade no edital), LEILOTECH 5 (vmleiloes; inclui JEEP Renegade = não-imóvel), SCHULMANN 4 (título "Prédio", fonte só RJ), cauda de 1–2 por fonte. A meta < 10 exige ler o EDITAL (PDF) desses lotes — decidir custo.'
where id = 371;
