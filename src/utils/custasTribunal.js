// CUSTAS INICIAIS DA AÇÃO DE IMISSÃO DE POSSE POR TRIBUNAL (28/11, pedido do dono: "a taxa para abertura de processo
// segue uma tabela do tribunal — busque esses valores para trazer projeções assertivas").
//
// Fora do leilão judicial, o comprador de imóvel ocupado precisa ajuizar ação de imissão de posse; o valor da causa é o
// valor da aquisição (devolutiva do advogado parceiro). O custo de ENTRADA (taxa judiciária + custas de distribuição/
// escrivão + verbas obrigatórias da inicial) segue a lei de custas de cada estado — cada UF tem a sua tabela.
//
// REGRAS DO DADO (não afrouxe):
//  - Cada UF só entra com FONTE OFICIAL lida (lei estadual / tabela do tribunal), o TRECHO que sustenta a regra e o ANO.
//  - UF sem tabela confirmada NÃO recebe estimativa (o dono, 28/11: "o 1% é outra coisa" — 1% é a taxa de ocupação
//    mensal cobrada do ocupante, não custa). Sai `origem: 'sem_tabela'` e valor 0, e a tela/parecer dizem por extenso
//    que o custo existe e não foi incluído. Número inventado com cara de tribunal é pior que lacuna declarada.
//  - As tabelas são reajustadas TODO ANO. `ano` < ano corrente = "reajuste a conferir" (a tela avisa; a tarefa
//    agendada de janeiro relê as fontes). Validação real: guia DAJE do TJBA de 27/11/2026, causa R$ 63.714,85 →
//    R$ 4.393,16 (a regra abaixo reproduz centavo por centavo — scripts/testes/custas-imissao-posse.mjs).
//
// Uma regra = soma de COMPONENTES (cada um com piso/teto próprios, como na lei):
//   { tipo: 'percentual', percentual, piso?, teto? }              → clamp(causa × %)
//   { tipo: 'faixas', faixas: [{ ate, valor? | percentual? }] }   → valor (ou % da causa INTEIRA) da 1ª faixa com causa ≤ ate
//   { tipo: 'progressiva', faixas: [{ ate, valor? | percentual? }], piso?, teto? } → marginal: cada % só sobre o que excede
//   { tipo: 'fixo', valor }
//   faixa com `fracao: { acima, passo, valor }` = + valor por fração INTEIRA de `passo` acima de `acima` (MS)
//   `diferida: 0.5` = metade é recolhida só depois da audiência de conciliação sem acordo (RO, AC). Entra no total —
//   o ocupante de imóvel retomado raramente faz acordo — e a parte diferida sai separada no retorno.

export const CUSTAS_INICIAIS_UF = {
  AC: {
    ano: 2026, confianca: 'media',
    fonte: 'https://webdev.tjac.jus.br/wp-content/uploads/2026/01/Tabela-de-Custas-Judiciais-2026.pdf',
    trecho: 'Lei 1.422 art. 9º I (red. Lei 3.517/2019): 1,5% na distribuição + 1,5% até 5 dias após a 1ª audiência sem acordo; Tabela L: mínimo R$ 206,20, máximo R$ 54.989,60',
    componentes: [{ tipo: 'percentual', percentual: 3, piso: 206.20, teto: 54989.60, diferida: 0.5 }],
  },
  AL: {
    ano: 2025, confianca: 'media',
    fonte: 'https://diario.imprensaoficial.al.gov.br/apinova/api/editions/viewPdf/50793',
    trecho: 'Lei 9.567/2025, Anexo Único I (custas por faixa) + art. 393 da Lei 4.418/1982: taxa de 2% do valor da causa, limitada a R$ 34.415,73. Valores nominais da lei; a correção anual do TJAL (INPC) de 2026 não foi localizada',
    componentes: [
      { tipo: 'faixas', faixas: [{ ate: 1500, valor: 343.16 }, { ate: 3000, valor: 353.87 }, { ate: 6000, valor: 686.32 }, { ate: 10000, valor: 1029.46 }, { ate: 20000, valor: 1372.62 }, { ate: 30000, valor: 1715.79 }, { ate: 40000, valor: 2230.52 }, { ate: 50000, valor: 2745.25 }, { ate: 100000, valor: 3431.57 }, { ate: 150000, valor: 5147.36 }, { ate: 200000, valor: 6863.15 }, { ate: 300000, valor: 8578.93 }, { ate: 400000, valor: 10294.72 }, { ate: 500000, valor: 12010.50 }, { ate: 600000, valor: 13726.29 }, { ate: 700000, valor: 15442.08 }, { ate: 800000, valor: 17157.86 }, { ate: 900000, valor: 18873.65 }, { ate: 1000000, valor: 20589.44 }, { ate: 1500000, valor: 24021.01 }, { ate: 2000000, valor: 27452.58 }, { ate: null, valor: 34315.73 }] },
      { tipo: 'percentual', percentual: 2, teto: 34415.73 },
    ],
  },
  AM: {
    ano: 2025, confianca: 'media',
    fonte: 'https://diario.imprensaoficial.am.gov.br/portal/edicoes/download/17804',
    trecho: 'Lei AM 7.492/2025 (DOE 15/05/2025), Tabela I (cartório + contadoria, por faixa) + Nota 1: taxa judiciária 0,8% do valor da causa (Tabela II: mín. 54,08, máx. 265.639,60). Valores nominais da lei (INPC até dez/2022); a tabela corrigida de 2026 da Contadoria não foi localizada',
    componentes: [
      { tipo: 'faixas', faixas: [{ ate: 1042.48, valor: 216.32 }, { ate: 4358.04, valor: 647.01 }, { ate: 8716.09, valor: 1077.73 }, { ate: 26148.51, valor: 2357.37 }, { ate: 43580.68, valor: 2763.42 }, { ate: 55642.78, valor: 3046.16 }, { ate: 83464.17, valor: 3984.58 }, { ate: 111285.56, valor: 4781.50 }, { ate: 200314.01, valor: 6640.98 }, { ate: 311599.57, valor: 10625.58 }, { ate: 445142.24, valor: 14610.18 }, { ate: 556427.80, valor: 15938.37 }, { ate: 778998.92, valor: 18590.44 }, { ate: 890284.48, valor: 21251.16 }, { ate: 1001570.04, valor: 23907.23 }, { ate: null, valor: 26563.96 }] },
      { tipo: 'percentual', percentual: 0.8, piso: 54.08, teto: 265639.60 },
    ],
  },
  AP: {
    ano: 2025, confianca: 'media',
    fonte: 'https://www.tjap.jus.br/portal/images/stories/legislacao/leis/LEI_N_3.285.2025___Lei_de_taxa_judiciaria_e_custas_judiciais.pdf',
    trecho: 'Lei AP 3.285/2025 art. 5º I: taxa judiciária 2,75% do valor da causa (Tabela I: mín. R$ 77,98, máx. R$ 30.752,11) + Tabela II custas iniciais por faixa; Nota 1: ambas no ajuizamento. Valores nominais da lei — a correção de janeiro/2026 (INPC, art. 11) não foi lida',
    componentes: [
      { tipo: 'percentual', percentual: 2.75, piso: 77.98, teto: 30752.11 },
      { tipo: 'faixas', faixas: [{ ate: 1518, valor: 47.82 }, { ate: 7590, valor: 220.49 }, { ate: 15180, valor: 398.48 }, { ate: 30360, valor: 765.07 }, { ate: 60720, valor: 1445.14 }, { ate: 91080, valor: 2008.32 }, { ate: 121440, valor: 3096.72 }, { ate: 151800, valor: 3827.36 }, { ate: 227700, valor: 5128.95 }, { ate: 303600, valor: 6451.50 }, { ate: 455400, valor: 8903.07 }, { ate: 607200, valor: 12402.06 }, { ate: 759000, valor: 14421.00 }, { ate: 1062600, valor: 19179.93 }, { ate: 1366200, valor: 23362.02 }, { ate: 1669800, valor: 26967.27 }, { ate: 1973400, valor: 29995.68 }, { ate: 2277000, valor: 32447.25 }, { ate: 2580600, valor: 34321.98 }, { ate: 3036000, valor: 36052.50 }, { ate: null, valor: 51300.00 }] },
    ],
  },
  BA: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/TABELA-DE-CUSTAS-TJBA-2026-C-DECRETO.pdf',
    trecho: 'Tabela I, item I (causas em geral), Decreto Judiciário 1075/2025 — conferido com guia DAJE real (ato 32136): causa 63.714,85 → 4.393,16',
    componentes: [{ tipo: 'faixas', faixas: [{ ate: 1500, valor: 211.02 }, { ate: 2500, valor: 363.98 }, { ate: 4000, valor: 567.78 }, { ate: 6000, valor: 844.40 }, { ate: 8000, valor: 1091.94 }, { ate: 11000, valor: 1310.32 }, { ate: 15000, valor: 1601.54 }, { ate: 19000, valor: 1892.70 }, { ate: 23000, valor: 2183.88 }, { ate: 28000, valor: 2475.06 }, { ate: 35000, valor: 2728.22 }, { ate: 45000, valor: 3288.56 }, { ate: 60000, valor: 3737.94 }, { ate: 70000, valor: 4393.16 }, { ate: 90000, valor: 5583.30 }, { ate: 120000, valor: 6784.46 }, { ate: 160000, valor: 8296.52 }, { ate: 210000, valor: 9227.06 }, { ate: 260000, valor: 10555.62 }, { ate: 350000, valor: 13558.50 }, { ate: 450000, valor: 16378.34 }, { ate: 550000, valor: 17361.06 }, { ate: 650000, valor: 18402.72 }, { ate: null, valor: 19506.88 }] }],
  },
  CE: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://portal.tjce.jus.br/uploads/2025/12/TABELA-DE-CUSTAS-2025-Receitas-Judiciais-original-7.pdf',
    trecho: 'Tabela I (feitos cíveis, por valor da causa), coluna TOTAL GERAL, vigência 02/01/2026',
    componentes: [{ tipo: 'faixas', faixas: [{ ate: 50, valor: 64.65 }, { ate: 100, valor: 129.16 }, { ate: 400, valor: 290.79 }, { ate: 800, valor: 452.42 }, { ate: 1600, valor: 648.70 }, { ate: 3200, valor: 930.19 }, { ate: 6400, valor: 1333.95 }, { ate: 12800, valor: 1912.72 }, { ate: 25600, valor: 2450.85 }, { ate: 51200, valor: 3933.04 }, { ate: 102400, valor: 5639.76 }, { ate: 409600, valor: 8087.23 }, { ate: 1000000, valor: 10135.45 }, { ate: null, valor: 12640.31 }] }],
  },
  DF: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://www.tjdft.jus.br/servicos/custas-judiciais/saiba-sobre/tabelas-de-custas/tabela-g-dos-escrivaes-secao-1a-do-civel',
    trecho: 'Tabela G Seção 1ª item I (ações ordinárias, vigência 2026): 2% do valor da causa, mín. R$ 48,34, máx. R$ 727,73 + Tabela D distribuição R$ 5,88 (duas pessoas). Não há taxa judiciária no DF',
    componentes: [{ tipo: 'percentual', percentual: 2, piso: 48.34, teto: 727.73 }, { tipo: 'fixo', valor: 5.88 }],
  },
  ES: {
    ano: 2026, confianca: 'media',
    fonte: 'https://www.tjes.jus.br/corregedoria/wp-content/uploads/2026/07/Lei-9974-atualizada.pdf',
    trecho: 'Lei 9.974/2013 atualizada, art. 6º (red. Lei 12.695/2025): custas de 2,5% do valor da causa a partir de 01/01/2026 e 3% a partir de 01/01/2027; § 1º (red. Lei 12.861, de 12/06/2026): mínimo 135 VRTE e máximo 20.000 VRTE (o teto de 100.000 VRTE da Lei 12.695 foi substituído). VRTE 2026 = R$ 4,9383 (Decreto 6265-R). Ofício Circular CGJES 3125940/2026: 2,5% para distribuições a partir de 18/03/2026',
    componentes: [{ tipo: 'percentual', percentual: 2.5, piso: 666.67, teto: 98766.00 }],
  },
  GO: {
    ano: 2026, confianca: 'media',
    fonte: 'https://docs.tjgo.jus.br/consultas/taxasindicadores/2026/Taxa_Judiciaria_Judicial_2026.pdf',
    trecho: 'Taxa judiciária 0,5% até R$ 119.085,00, 1% sobre o que exceder, 1,75% sobre o que exceder R$ 595.227,15 (mín. 100,87, máx. 146.383,54) + Provimento Conjunto 179/2025 Tabela II item 5 (escrivão, por faixa) + distribuidor 49,36, contador 123,41, porteiro 35,27 e postagem de citação 29,68',
    componentes: [
      { tipo: 'progressiva', faixas: [{ ate: 119085, percentual: 0.5 }, { ate: 595227.15, percentual: 1 }, { ate: null, percentual: 1.75 }], piso: 100.87, teto: 146383.54 },
      { tipo: 'faixas', faixas: [{ ate: 2000, valor: 493.62 }, { ate: 4000, valor: 720.01 }, { ate: 8000, valor: 983.52 }, { ate: 12000, valor: 1137.54 }, { ate: 16000, valor: 1326.81 }, { ate: 20000, valor: 1440.02 }, { ate: 30000, valor: 1621.88 }, { ate: 40000, valor: 1703.53 }, { ate: 80000, valor: 3028.49 }, { ate: 150000, valor: 5680.28 }, { ate: 300000, valor: 8712.50 }, { ate: 500000, valor: 11703.88 }, { ate: 800000, valor: 14697.13 }, { ate: null, valor: 19546.05 }] },
      { tipo: 'fixo', valor: 237.72 },
    ],
  },
  MA: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://novogerenciador.tjma.jus.br/storage/arquivos/ferj/resol_gp_1442025_tabela_de_custas_2026_18_12_2025_13_46_39.pdf',
    trecho: 'Res-GP 144/2025, Tabela I (1º grau cível): 3% do valor da causa, mín. R$ 187,14, máx. R$ 16.254,41 + distribuição R$ 6,42 + diligência de citação R$ 74,86',
    componentes: [{ tipo: 'percentual', percentual: 3, piso: 187.14, teto: 16254.41 }, { tipo: 'fixo', valor: 81.28 }],
  },
  MG: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://tjmg.jus.br/portal-tjmg/processos/custas-emolumentos/tabela-de-custas-e-taxa-judiciaria-1-instancia-2026.htm',
    trecho: 'Grupo 1 (Vara Cível), coluna TOTAL A RECOLHER (custas Tabela A + taxa judiciária), validade 2026',
    componentes: [{ tipo: 'faixas', faixas: [{ ate: 46356.26, valor: 631.10 }, { ate: 60724.47, valor: 770.06 }, { ate: 81122.29, valor: 1100.08 }, { ate: 139068.82, valor: 1655.91 }, { ate: 242909.46, valor: 1980.15 }, { ate: 463562.84, valor: 3149.71 }, { ate: 566472.24, valor: 3612.90 }, { ate: 927125.69, valor: 6090.97 }, { ate: 1213609.36, valor: 6785.76 }, { ate: 2317814.22, valor: 10468.14 }, { ate: 2427676.12, valor: 11394.52 }, { ate: 4045976.33, valor: 16026.44 }, { ate: null, valor: 20640.99 }] }],
  },
  MS: {
    ano: 2026, confianca: 'media',
    fonte: 'https://www.tjms.jus.br/legislacao/storage/public/pdf-legislacoes/1lei_n._3.779-a.pdf',
    trecho: 'Lei 3.779/2009 consolidada (cita Lei 6.566/2026), Tabela A em UFERMS: até 5 mil 15; até 10 mil 26; até 20 mil 35; até 30 mil 55; até 50 mil 75; até 100 mil 100; acima, 100 + 5 UFERMS por fração adicional de R$ 100.000,00, até 1.000 UFERMS. Convertido com UFERMS nov/2026 = R$ 56,33 (Res. SEFAZ 3.529/2026, lida em fonte secundária)',
    componentes: [{ tipo: 'faixas', faixas: [{ ate: 5000, valor: 844.95 }, { ate: 10000, valor: 1464.58 }, { ate: 20000, valor: 1971.55 }, { ate: 30000, valor: 3098.15 }, { ate: 50000, valor: 4224.75 }, { ate: 100000, valor: 5633 }, { ate: null, valor: 5633, fracao: { acima: 100000, passo: 100000, valor: 281.65 } }], teto: 56330 }],
  },
  MT: {
    ano: 2026, confianca: 'media',
    fonte: 'https://cms.tjmt.jus.br/Download.aspx?arquivo=/INTRANET.ARQ/downloads/Corregedoria/Custas do Judiciário/Provimento_n_58-2025-CGJ.pdf',
    trecho: 'Provimento 58/2025-CGJ Tabela B item 01 (ações em geral): R$ 515,61 até R$ 51.563,95; acima, 2% até R$ 109.624,36 + taxa judiciária (LC 261/2006, UPF nov/2026 R$ 265,28): 1 UPF até R$ 26.528, 1% até R$ 350 mil, 0,5% sobre o excedente, máx. R$ 20.000',
    componentes: [
      { tipo: 'faixas', faixas: [{ ate: 51563.95, valor: 515.61 }, { ate: null, percentual: 2 }], teto: 109624.36 },
      { tipo: 'progressiva', faixas: [{ ate: 350000, percentual: 1 }, { ate: null, percentual: 0.5 }], piso: 265.28, teto: 20000 },
    ],
  },
  PA: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://www.tjpa.jus.br/CMSPortal/VisualizarArquivo?idArquivo=2260679',
    trecho: 'Tabela de Taxas Judiciárias, Custas Judiciais e Despesas Processuais 2026 (resumida, idArquivo 2260679; completa 2260678), Tabela I: taxa judiciária 1% do valor da causa, mín. R$ 169,88, máx. R$ 4.282,95 + distribuidor R$ 82,55 + contador R$ 141,59 + publicações no DJE R$ 15,62 + expedição de mandado R$ 122,53 (citação pelo oficial, Nota 2) + atos das secretarias judiciais por faixa (17 faixas, de R$ 61,49 a R$ 9.026,86) — é o "TOTAL com mandado"; ex. faixa 8 (57.327,19 a 88.104,69): 1% + R$ 2.054,42. A diligência do oficial se soma à parte (ATOS_OFICIAL_UF.PA)',
    componentes: [
      { tipo: 'percentual', percentual: 1, piso: 169.88, teto: 4282.95 },
      { tipo: 'fixo', valor: 362.29 },
      { tipo: 'faixas', faixas: [{ ate: 1644.46, valor: 61.49 }, { ate: 6577.80, valor: 126.12 }, { ate: 11511.16, valor: 190.93 }, { ate: 16444.50, valor: 322.48 }, { ate: 23127.53, valor: 536.92 }, { ate: 36807.71, valor: 821.56 }, { ate: 57327.18, valor: 1157.02 }, { ate: 88104.69, valor: 1692.13 }, { ate: 134269.34, valor: 2240.40 }, { ate: 203515.45, valor: 2891.94 }, { ate: 307383.85, valor: 3525.37 }, { ate: 463185.60, valor: 4211.25 }, { ate: 696888.22, valor: 4864.46 }, { ate: 1047440.53, valor: 5780.25 }, { ate: 1463560.31, valor: 6686.81 }, { ate: 1704746.85, valor: 7959.14 }, { ate: null, valor: 9026.86 }] },
    ],
  },
  PB: {
    ano: 2026, confianca: 'media',
    fonte: 'https://sapl.al.pb.leg.br/media/sapl/public/normajuridica/2006/8228/8228_texto_integral.pdf',
    trecho: 'Lei 5.672/92 Tabela B item I (red. Lei 8.071/2006), faixas em UFR, máx. 900 UFR + taxa judiciária 1,5% do valor da causa (Lei 6.682/98 art. 2º; mín. 1, máx. 900 UFR). Convertido com UFR-PB nov/2026 = R$ 74,50 (SEFAZ-PB; a UFR muda todo mês). Lei 14.739/2026 não alcança ação cível comum',
    componentes: [
      { tipo: 'faixas', faixas: [{ ate: 2980, valor: 149 }, { ate: 5215, valor: 223.50 }, { ate: 7450, valor: 372.50 }, { ate: 14900, valor: 745 }, { ate: 29800, valor: 1490 }, { ate: 44700, valor: 2235 }, { ate: 59600, valor: 2980 }, { ate: 74500, valor: 3725 }, { ate: 93125, valor: 4656.25 }, { ate: 111750, valor: 5587.50 }, { ate: 130375, valor: 6518.75 }, { ate: 149000, valor: 7450 }, { ate: 186250, valor: 9312.50 }, { ate: 223500, valor: 11175 }, { ate: 260750, valor: 13037.50 }, { ate: 298000, valor: 14900 }, { ate: 335250, valor: 16762.50 }, { ate: 372500, valor: 18625 }, { ate: 484250, valor: 24212.50 }, { ate: null, percentual: 6.5 }], teto: 67050 },
      { tipo: 'percentual', percentual: 1.5, piso: 74.50, teto: 67050 },
    ],
  },
  PE: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://portal.tjpe.jus.br/documents/d/portal/ato-1555-tx-judiciais-dj390-2025-pdf',
    trecho: 'Lei 17.116/2020 (Ato TJPE 1555/2025): taxa judiciária 1% (mín. 44,54, máx. 44.266,44) + custas processuais 1% (mín. 214,06, máx. 44.266,44), ambas antes da distribuição',
    componentes: [{ tipo: 'percentual', percentual: 1, piso: 44.54, teto: 44266.44 }, { tipo: 'percentual', percentual: 1, piso: 214.06, teto: 44266.44 }],
  },
  PI: {
    ano: 2026, confianca: 'media',
    fonte: 'https://www.tjpi.jus.br/cobjud/modules/cobjud/TabelasDeCobrancas.fpg',
    trecho: 'COBJUD/TJPI, Tabela I, código 01 "Causas em geral" (valor único com Cartório/FERMOJUPI/MP/FEAD), lida em 28/11/2026 — arquivo listado tabela_2026-01',
    componentes: [{ tipo: 'faixas', faixas: [{ ate: 1492.11, valor: 298.27 }, { ate: 2238.15, valor: 417.67 }, { ate: 2984.19, valor: 537.01 }, { ate: 4476.31, valor: 656.37 }, { ate: 7460.53, valor: 820.49 }, { ate: 8952.60, valor: 984.65 }, { ate: 10444.72, valor: 1148.77 }, { ate: 11936.82, valor: 1312.91 }, { ate: 13428.92, valor: 1477.03 }, { ate: 14921.02, valor: 1641.17 }, { ate: 19397.34, valor: 1805.29 }, { ate: 23873.67, valor: 2073.88 }, { ate: 29842.08, valor: 2342.45 }, { ate: 37302.60, valor: 2611.06 }, { ate: 44763.12, valor: 2879.62 }, { ate: 59684.17, valor: 3416.77 }, { ate: 74605.19, valor: 4491.07 }, { ate: 89526.26, valor: 5565.40 }, { ate: 104447.29, valor: 6639.69 }, { ate: 149210.43, valor: 7714.03 }, { ate: 186513.03, valor: 9429.97 }, { ate: 373026.04, valor: 11145.86 }, { ate: 746052.14, valor: 12861.81 }, { ate: 1492104.26, valor: 14726.91 }, { ate: null, valor: 16398.06 }] }],
  },
  PR: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://www.tjpr.jus.br/documents/d/fundos-especiais/cartilha-custas-do-primeiro-grau-versao-02',
    trecho: 'Lei 22.956/2025: distribuição R$ 130,00 (Tab. VIII) + custas 1,9% (mín. 497,00, máx. 2.961,00, Tab. II) + taxa judiciária (Decreto Judiciário 657/2025): R$ 46,33 até 5 mil e, sobre o excedente, 0,2% até 50 mil, 0,1% até 100 mil, 0,05% até 200 mil, 0,02% acima; teto 2.318,36',
    componentes: [
      { tipo: 'fixo', valor: 130 },
      { tipo: 'percentual', percentual: 1.9, piso: 497, teto: 2961 },
      { tipo: 'progressiva', faixas: [{ ate: 5000, valor: 46.33 }, { ate: 50000, percentual: 0.2 }, { ate: 100000, percentual: 0.1 }, { ate: 200000, percentual: 0.05 }, { ate: null, percentual: 0.02 }], teto: 2318.36 },
    ],
  },
  RJ: {
    ano: 2026, confianca: 'media',
    fonte: 'https://www.tjrj.jus.br/documents/d/cgj/portaria_cgj_n_517-2026',
    trecho: 'Portaria CGJ 517/2026: taxa judiciária 3% do pedido (mín. 446,43, máx. 84.326,80; 2% só com tentativa prévia de acordo comprovada) + escrivão 600,07 + citação postal 41,22 + distribuidor 188,94 + FETJ 37,78 + fundos 215,85',
    componentes: [{ tipo: 'percentual', percentual: 3, piso: 446.43, teto: 84326.80 }, { tipo: 'fixo', valor: 1083.86 }],
  },
  RN: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://atos.tjrn.jus.br/atos/detalhar/2722',
    trecho: 'Portaria TJRN 1984/2022, Anexo I, Tabela I (depósito prévio para causas em geral na 1ª instância, Lei 11.038/2021): ex. 1100113 de R$ 60.000,01 a R$ 65.000,00 = R$ 738,18. A página oficial do TJRN informa em 2026 que esses valores seguem vigentes desde 30/12/2022; não há taxa judiciária à parte',
    componentes: [{ tipo: 'faixas', faixas: [{ ate: 5000, valor: 126.25 }, { ate: 10000, valor: 177.25 }, { ate: 15000, valor: 228.24 }, { ate: 20000, valor: 279.24 }, { ate: 25000, valor: 330.23 }, { ate: 30000, valor: 381.23 }, { ate: 35000, valor: 432.21 }, { ate: 40000, valor: 483.21 }, { ate: 45000, valor: 534.2 }, { ate: 50000, valor: 585.2 }, { ate: 55000, valor: 636.19 }, { ate: 60000, valor: 687.19 }, { ate: 65000, valor: 738.18 }, { ate: 70000, valor: 789.18 }, { ate: 75000, valor: 840.18 }, { ate: 80000, valor: 891.17 }, { ate: 85000, valor: 942.16 }, { ate: 90000, valor: 993.15 }, { ate: 95000, valor: 1044.15 }, { ate: 100000, valor: 1095.14 }, { ate: 120000, valor: 1248.13 }, { ate: 140000, valor: 1401.11 }, { ate: 160000, valor: 1554.09 }, { ate: 180000, valor: 1707.07 }, { ate: 200000, valor: 1860.06 }, { ate: 220000, valor: 2013.05 }, { ate: 240000, valor: 2166.02 }, { ate: 260000, valor: 2319.01 }, { ate: 280000, valor: 2471.99 }, { ate: 300000, valor: 2624.97 }, { ate: 320000, valor: 2777.95 }, { ate: 340000, valor: 2930.94 }, { ate: 360000, valor: 3083.93 }, { ate: 380000, valor: 3236.9 }, { ate: 400000, valor: 3389.89 }, { ate: 420000, valor: 3542.87 }, { ate: 440000, valor: 3695.85 }, { ate: 460000, valor: 3848.83 }, { ate: 480000, valor: 4001.82 }, { ate: 500000, valor: 4154.81 }, { ate: 520000, valor: 4307.78 }, { ate: 540000, valor: 4460.77 }, { ate: 560000, valor: 4613.75 }, { ate: 580000, valor: 4766.73 }, { ate: 600000, valor: 4919.71 }, { ate: 620000, valor: 5072.7 }, { ate: 640000, valor: 5225.69 }, { ate: 660000, valor: 5378.66 }, { ate: 680000, valor: 5531.65 }, { ate: 700000, valor: 5684.63 }, { ate: 720000, valor: 5837.61 }, { ate: 740000, valor: 5990.59 }, { ate: 760000, valor: 6143.58 }, { ate: 780000, valor: 6296.57 }, { ate: 800000, valor: 6449.54 }, { ate: 820000, valor: 6602.53 }, { ate: 840000, valor: 6755.51 }, { ate: 860000, valor: 6908.49 }, { ate: 880000, valor: 7061.47 }, { ate: 900000, valor: 7214.46 }, { ate: 920000, valor: 7367.45 }, { ate: 940000, valor: 7520.42 }, { ate: 960000, valor: 7673.41 }, { ate: 980000, valor: 7826.39 }, { ate: 1000000, valor: 7979.37 }, { ate: 1020000, valor: 8132.35 }, { ate: 1040000, valor: 8285.34 }, { ate: 1060000, valor: 8438.33 }, { ate: 1080000, valor: 8591.3 }, { ate: 1100000, valor: 8744.29 }, { ate: 1120000, valor: 8897.27 }, { ate: 1140000, valor: 9050.25 }, { ate: 1160000, valor: 9203.23 }, { ate: 1180000, valor: 9356.22 }, { ate: 1200000, valor: 9509.21 }, { ate: 1220000, valor: 9662.18 }, { ate: 1240000, valor: 9815.17 }, { ate: 1260000, valor: 9968.15 }, { ate: 1280000, valor: 10121.13 }, { ate: 1300000, valor: 10274.11 }, { ate: 1320000, valor: 10427.1 }, { ate: 1340000, valor: 10580.09 }, { ate: 1360000, valor: 10733.06 }, { ate: 1380000, valor: 10886.05 }, { ate: 1400000, valor: 11039.03 }, { ate: 1420000, valor: 11192.02 }, { ate: 1440000, valor: 11344.99 }, { ate: 1460000, valor: 11497.98 }, { ate: 1480000, valor: 11650.97 }, { ate: 1500000, valor: 11803.94 }, { ate: 1520000, valor: 11956.93 }, { ate: 1540000, valor: 12109.91 }, { ate: 1560000, valor: 12262.9 }, { ate: 1580000, valor: 12415.87 }, { ate: 1600000, valor: 12568.86 }, { ate: 1620000, valor: 12721.85 }, { ate: 1640000, valor: 12874.82 }, { ate: 1660000, valor: 13027.81 }, { ate: 1680000, valor: 13180.79 }, { ate: 1700000, valor: 13333.78 }, { ate: 1720000, valor: 13486.75 }, { ate: 1740000, valor: 13639.74 }, { ate: 1760000, valor: 13792.73 }, { ate: 1780000, valor: 13945.7 }, { ate: 1800000, valor: 14098.69 }, { ate: 1820000, valor: 14251.67 }, { ate: 1840000, valor: 14404.66 }, { ate: 1860000, valor: 14557.63 }, { ate: 1880000, valor: 14710.62 }, { ate: 1900000, valor: 14863.61 }, { ate: 1920000, valor: 15016.58 }, { ate: 1940000, valor: 15169.57 }, { ate: 1960000, valor: 15322.55 }, { ate: 1980000, valor: 15475.54 }, { ate: 2000000, valor: 15628.51 }, { ate: null, valor: 15781.5 }] }],
  },
  RO: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://atos.tjro.jus.br/files/original081656202512186943f0b868f9a.pdf',
    trecho: 'Provimento CGJ-RO 40/2025, código 1001: 2% do valor da causa, 1% adiado para até 5 dias após a audiência de conciliação sem acordo; mín. 76,55 + 76,55, máx. 38.278,44 + 38.278,44',
    componentes: [{ tipo: 'percentual', percentual: 2, piso: 153.10, teto: 76556.88, diferida: 0.5 }],
  },
  RR: {
    ano: 2026, confianca: 'media',
    fonte: 'https://www.legisweb.com.br/legislacao/?id=453718',
    trecho: 'Lei RR 1.900/2023, Anexo Único: ações cíveis de conhecimento 2%, mín. 5 URP, máx. 500 URP (pessoa física), paga na propositura. URP 2026 ≈ R$ 51,60 (não confirmada no TJRR)',
    componentes: [{ tipo: 'percentual', percentual: 2, piso: 258, teto: 25800 }],
  },
  RS: {
    ano: 2026, confianca: 'media',
    fonte: 'https://atendimento.receita.rs.gov.br/quais-as-aliquotas-da-taxa-judiciaria',
    trecho: 'Lei 14.634/2014 art. 10 I: Taxa Única de Serviços Judiciais 2,5% sobre o valor da ação, mín. 5 URC e máx. 1.000 URC. URC Novembro/2026 = R$ 59,70 (TJRS/CGJ-SEDOC, https://www.tjrs.jus.br/static/2026/11/URC_-Novembro_2026.pdf) → mín. R$ 298,50, máx. R$ 59.700,00. A URC muda todo mês',
    componentes: [{ tipo: 'percentual', percentual: 2.5, piso: 298.50, teto: 59700 }],
  },
  SC: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://www.tjsc.jus.br/documents/3061010/13196899/CARTILHADECUSTAS-ADVOGADOS.pdf',
    trecho: 'Cartilha de custas TJSC (atualizada 18/08/2026, Lei 17.654/2018): TSJ 2,8% do valor da causa em ações cíveis em geral, mínimo R$ 318,63 e máximo R$ 7.080,89 para 2026',
    componentes: [{ tipo: 'percentual', percentual: 2.8, piso: 318.63, teto: 7080.89 }],
  },
  SE: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://www.tjse.jus.br/tjnet/publicacoes/visualizar_publicacao.wsp?tmp.idPublicacao=91652',
    trecho: 'Resolução TJSE 5/2026: distribuição R$ 29,17 + custas processuais por faixa (Anexo I item II) + taxa judiciária 1,5% do valor da causa (máx. R$ 19.446,62)',
    componentes: [
      { tipo: 'fixo', valor: 29.17 },
      { tipo: 'faixas', faixas: [{ ate: 1500, valor: 252.64 }, { ate: 3000, valor: 330.59 }, { ate: 6000, valor: 398.66 }, { ate: 10000, valor: 476.44 }, { ate: 15000, valor: 544.50 }, { ate: 20000, valor: 632.02 }, { ate: 25000, valor: 690.35 }, { ate: 30000, valor: 777.86 }, { ate: 35000, valor: 845.93 }, { ate: 40000, valor: 923.71 }, { ate: 45000, valor: 1020.94 }, { ate: 50000, valor: 1089.01 }, { ate: 60000, valor: 1487.66 }, { ate: 70000, valor: 1730.75 }, { ate: 80000, valor: 1973.83 }, { ate: 90000, valor: 2226.64 }, { ate: 100000, valor: 2469.72 }, { ate: 200000, valor: 2722.53 }, { ate: 300000, valor: 3208.70 }, { ate: 550000, valor: 3362.92 }, { ate: 750000, valor: 3967.33 }, { ate: 1000000, valor: 4681.37 }, { ate: null, valor: 5524.01 }] },
      { tipo: 'percentual', percentual: 1.5, teto: 19446.62 },
    ],
  },
  SP: {
    ano: 2026, confianca: 'alta',
    fonte: 'https://www.tjsp.jus.br/IndicesTaxasJudiciarias/DespesasProcessuais/TaxaJudiciaria',
    trecho: 'Lei 11.608/2003: 1,5% sobre o valor da causa na distribuição, mín. 5 e máx. 3.000 UFESP (UFESP 2026 = R$ 38,42) + carta de citação com AR digital R$ 35,75',
    componentes: [{ tipo: 'percentual', percentual: 1.5, piso: 192.10, teto: 115260 }, { tipo: 'fixo', valor: 35.75 }],
  },
  TO: {
    ano: 2026, confianca: 'media',
    fonte: 'https://www.al.to.leg.br/arquivos/lei_4240-2023_68054.PDF',
    trecho: 'Lei 4.240/2023 Tab. II item 19 (procedimento comum): custas 1% (mín. 65, máx. 10.861 — valores de 2023) + Taxa Judiciária (Lei 1.287/2001 art. 89): 1% até 23 mil, 1,5% até 117 mil, 2,5% acima, sobre o valor inteiro, mín. 50, máx. 50.000',
    componentes: [
      { tipo: 'percentual', percentual: 1, piso: 65, teto: 10861 },
      { tipo: 'faixas', faixas: [{ ate: 23000, percentual: 1 }, { ate: 117000, percentual: 1.5 }, { ate: null, percentual: 2.5 }], piso: 50, teto: 50000 },
    ],
  },
};

const r2 = (v) => Math.round((v + 1e-9) * 100) / 100; // 1e-9: 2404,575 em ponto flutuante vira 2404,5749…
const limitar = (v, c) => {
  let x = v;
  if (Number(c.piso) > 0) x = Math.max(x, Number(c.piso));
  if (Number(c.teto) > 0) x = Math.min(x, Number(c.teto));
  return x;
};

function valorComponente(c, causa) {
  if (c.tipo === 'fixo') return Number(c.valor) || 0;
  if (c.tipo === 'percentual') return limitar(causa * (Number(c.percentual) || 0) / 100, c);
  if (c.tipo === 'faixas') {
    const f = c.faixas.find((x) => x.ate == null || causa <= Number(x.ate)) || c.faixas[c.faixas.length - 1];
    let v = f.valor != null ? Number(f.valor) : causa * (Number(f.percentual) || 0) / 100;
    // MS: "100 UFERMS + 5 UFERMS para cada fração adicional de R$ 100.000,00" (frações inteiras acima do limite)
    if (f.fracao) v += Math.floor(Math.max(0, causa - Number(f.fracao.acima)) / Number(f.fracao.passo)) * Number(f.fracao.valor);
    return limitar(v, c);
  }
  if (c.tipo === 'progressiva') {
    let total = 0; let ini = 0;
    for (const f of c.faixas) {
      const fim = f.ate == null ? causa : Math.min(causa, Number(f.ate));
      if (fim > ini) total += f.valor != null ? Number(f.valor) : (fim - ini) * (Number(f.percentual) || 0) / 100;
      if (f.ate == null || causa <= Number(f.ate)) break;
      ini = Number(f.ate);
    }
    return limitar(total, c);
  }
  return 0;
}

// ATOS DO OFICIAL DE JUSTIÇA DURANTE A AÇÃO (28/11, dono: "sim" a incluir) — citação do ocupante por oficial e
// cumprimento do mandado de imissão na posse (imóvel urbano). Pagos DEPOIS da inicial, mas são custo certo da ação.
// Mesma regra do dado: só valor lido na tabela oficial, com trecho. Citação que a ENTRADA já cobre (ex.: MA, SP, RJ,
// GO, AC) não entra de novo aqui. Percentual incide sobre o valor da causa (= valor de aquisição).
export const ATOS_OFICIAL_UF = {
  // `parcial: true` = parte dos atos não foi localizada na fonte (a tela avisa).
  AC: { ano: 2026, confianca: 'alta', fonte: 'https://webdev.tjac.jus.br/wp-content/uploads/2026/01/Tabela-de-Custas-Judiciais-2026.pdf',
    trecho: 'Tabela K II: imissão na posse, por mandado, R$ 168,40 (citação já coberta pela taxa judiciária, comunicação postal)',
    componentes: [{ tipo: 'fixo', valor: 168.4 }] },
  AP: { ano: 2025, confianca: 'media', parcial: true, fonte: 'https://www.tjap.jus.br/portal/images/stories/legislacao/leis/LEI_N_3.285.2025___Lei_de_taxa_judiciaria_e_custas_judiciais.pdf',
    trecho: 'Lei 3.285/2025 Tabela IV-C: imissão na posse de imóvel 1% do valor venal ou estimado, mín. R$ 500, máx. R$ 2.000 (citação pelo oficial não localizada)',
    componentes: [{ tipo: 'percentual', percentual: 1, piso: 500, teto: 2000 }] },
  BA: { ano: 2026, confianca: 'alta', fonte: 'https://www.tjba.jus.br/portal/wp-content/uploads/2025/12/TABELA-DE-CUSTAS-TJBA-2026-C-DECRETO.pdf',
    trecho: 'Atos dos oficiais: VII citação por ato R$ 158,06 (a guia inicial só cobre comunicação eletrônica) + VIII imissão na posse por mandado R$ 238,38',
    componentes: [{ tipo: 'fixo', valor: 158.06 }, { tipo: 'fixo', valor: 238.38 }] },
  CE: { ano: 2026, confianca: 'alta', fonte: 'https://portal.tjce.jus.br/uploads/2025/12/TABELA-DE-CUSTAS-2025-Receitas-Judiciais-original-7.pdf',
    trecho: 'Tabela III IX: diligência de oficial em Fortaleza ou sede de comarca R$ 66,14 por diligência (citação + imissão = 2)',
    componentes: [{ tipo: 'fixo', valor: 66.14 }, { tipo: 'fixo', valor: 66.14 }] },
  DF: { ano: 2026, confianca: 'alta', fonte: 'https://www.tjdft.jus.br/servicos/custas-judiciais/saiba-sobre/tabelas-de-custas/tabela-h-dos-oficiais-de-justica',
    trecho: 'Tabela H 2026: I citação por pessoa R$ 24,30 (Plano Piloto; fora R$ 29,01) + II imissão de posse 1% do valor da causa, mín. R$ 24,30, máx. R$ 110,19',
    componentes: [{ tipo: 'fixo', valor: 24.3 }, { tipo: 'percentual', percentual: 1, piso: 24.3, teto: 110.19 }] },
  MA: { ano: 2026, confianca: 'alta', fonte: 'https://novogerenciador.tjma.jus.br/storage/arquivos/ferj/resol_gp_1442025_tabela_de_custas_2026_18_12_2025_13_46_39.pdf',
    trecho: 'Res-GP 144/2025 3.15: imissão de posse 1% do valor da causa (mín. 64,16, máx. 1.240,47) "além da diligência" (3.14, R$ 74,86); a citação já está na entrada',
    componentes: [{ tipo: 'percentual', percentual: 1, piso: 64.16, teto: 1240.47 }, { tipo: 'fixo', valor: 74.86 }] },
  MG: { ano: 2026, confianca: 'alta', fonte: 'https://www.tjmg.jus.br/portal-tjmg/processos/custas-emolumentos/tabela-de-custas-e-taxa-judiciaria-1-instancia-2026.htm',
    trecho: 'Tabela D 2026 (por endereço): mandado em área urbana R$ 37,06 (citação) + imissão de posse R$ 148,34',
    componentes: [{ tipo: 'fixo', valor: 37.06 }, { tipo: 'fixo', valor: 148.34 }] },
  PA: { ano: 2026, confianca: 'alta', fonte: 'https://www.tjpa.jus.br/CMSPortal/VisualizarArquivo?idArquivo=2260679',
    trecho: 'Tabela I 3.6.1 Diligências 2026 (Lei 8.907/2019): I citação R$ 80,03 + III imissão de posse em área urbana R$ 533,50 (a expedição do mandado de citação já está na entrada; Nota 16: cada ato é pago antecipadamente)',
    componentes: [{ tipo: 'fixo', valor: 80.03 }, { tipo: 'fixo', valor: 533.5 }] },
  PE: { ano: 2026, confianca: 'media', fonte: 'https://portal.tjpe.jus.br/servicos/emissao-de-darj/sicajud-perguntas-frequentes',
    trecho: 'FAQ SICAJUD/TJPE: "A legislação pernambucana não prevê custas para Oficial de Justiça" (Ato 1555/2025 sem item de diligência)',
    componentes: [{ tipo: 'fixo', valor: 0 }] },
  PI: { ano: 2026, confianca: 'media', fonte: 'https://www.tjpi.jus.br/cobjud/modules/cobjud/TabelasDeCobrancas.fpg',
    trecho: 'COBJUD código 18: oficial de justiça por diligência R$ 41,43 (citação + imissão = 2; não há item próprio de imissão)',
    componentes: [{ tipo: 'fixo', valor: 41.43 }, { tipo: 'fixo', valor: 41.43 }] },
  PR: { ano: 2026, confianca: 'alta', fonte: 'https://www.tjpr.jus.br/documents/d/fundos-especiais/anexo380670_79605',
    trecho: 'Lei 22.956/2025 Tabela XI (condução incluída): 1 citação R$ 108,63 + 4 verificação de imissão de posse R$ 217,26',
    componentes: [{ tipo: 'fixo', valor: 108.63 }, { tipo: 'fixo', valor: 217.26 }] },
  RJ: { ano: 2026, confianca: 'alta', fonte: 'https://www.tjrj.jus.br/documents/d/cgj/portaria_cgj_n_517-2026',
    trecho: 'Portaria CGJ 517/2026 Tabela 03 I.2: diligência de imissão de posse por endereço R$ 126,29 (citação postal já na entrada)',
    componentes: [{ tipo: 'fixo', valor: 126.29 }] },
  RS: { ano: 2026, confianca: 'alta', fonte: 'https://www.tjrs.jus.br/static/2026/11/Consolidacao-Normativa-Judicial-TEXTO-COMPILADO-Ate-o-Provimento-no-54-2026-CGJ-25-11-2026.pdf',
    trecho: 'Consolidação Normativa Judicial CGJ/RS (até o Prov. 54/2026), art. 490 §§ 1º e 3º (Prov. 23/2026): uma unidade de condução por destinatário do mandado = 3,0 URC (NÃO 1 URC). Citação + imissão = 2 × 3 URC × R$ 59,70 (URC nov/2026) = 2 × R$ 179,10. Na Capital, mandado num raio de 1 km do Foro Central não paga condução (art. 501-A § 2º)',
    componentes: [{ tipo: 'fixo', valor: 179.1 }, { tipo: 'fixo', valor: 179.1 }] },
  SE: { ano: 2026, confianca: 'alta', fonte: 'https://www.tjse.jus.br/tjnet/publicacoes/visualizar_publicacao.wsp?tmp.idPublicacao=91652',
    trecho: 'Res. TJSE 5/2026 XIII: a) citação pela Central de Mandados R$ 38,90 + d) imissão de posse R$ 116,68',
    componentes: [{ tipo: 'fixo', valor: 38.9 }, { tipo: 'fixo', valor: 116.68 }] },
  SP: { ano: 2026, confianca: 'alta', fonte: 'https://www.tjsp.jus.br/IndicesTaxasJudiciarias/DespesasProcessuais/DiligenciaOficiaisJustica',
    trecho: 'Diligência de oficial com deslocamento: 3 UFESP = R$ 115,26 por diligência (imissão; a citação postal já está na entrada)',
    componentes: [{ tipo: 'fixo', valor: 115.26 }] },
  TO: { ano: 2023, confianca: 'media', parcial: true, fonte: 'https://www.al.to.leg.br/arquivo/68054',
    trecho: 'Lei 4.240/2023 Tabela VIII: 66 citação pessoal R$ 50,00 + 74 imissão de posse (causas a partir de R$ 20 mil) R$ 325,00 — nominais de 2023, sem a locomoção do oficial (provimento não localizado)',
    componentes: [{ tipo: 'fixo', valor: 50 }, { tipo: 'fixo', valor: 325 }] },
};

function somar(componentes, causa) {
  let valor = 0; let diferido = 0;
  for (const c of componentes || []) {
    const v = r2(valorComponente(c, causa)); // cada guia/parcela é arredondada ao centavo
    valor += v;
    if (Number(c.diferida) > 0) diferido += v * Number(c.diferida);
  }
  return { valor: r2(valor), diferido: r2(diferido) };
}

/**
 * Custas da ação de imissão de posse para uma causa de `valorCausa` reais no tribunal da `uf`.
 * Devolve { valor, entrada, atos, diferido, origem: 'tabela' | 'sem_tabela', atosOrigem, uf, fonte, ano, desatualizada, confianca }.
 * `valor` = entrada (custas iniciais) + atos do oficial (citação + mandado de imissão), quando cadastrados.
 * `diferido` = parte da entrada recolhida só após a audiência sem acordo (já somada).
 */
export function custasIniciaisImissao(uf, valorCausa, anoReferencia = new Date().getFullYear()) {
  const causa = Number(valorCausa) || 0;
  const sigla = String(uf || '').trim().toUpperCase() || null;
  const regra = sigla ? CUSTAS_INICIAIS_UF[sigla] : null;
  const atosRegra = sigla ? ATOS_OFICIAL_UF[sigla] : null;
  const vazio = { valor: 0, entrada: 0, atos: 0, diferido: 0, origem: regra ? 'tabela' : 'sem_tabela', atosOrigem: atosRegra ? 'tabela' : 'sem_tabela', uf: sigla, fonte: regra?.fonte || null, ano: regra?.ano || null, desatualizada: false, confianca: regra?.confianca || null };
  if (!regra || causa <= 0) return vazio;
  const ent = somar(regra.componentes, causa);
  const atos = atosRegra ? somar(atosRegra.componentes, causa).valor : 0;
  return {
    valor: r2(ent.valor + atos), entrada: ent.valor, atos, diferido: ent.diferido, origem: 'tabela',
    atosOrigem: atosRegra ? 'tabela' : 'sem_tabela', atosFonte: atosRegra?.fonte || null, atosParcial: !!atosRegra?.parcial,
    uf: sigla, fonte: regra.fonte, ano: regra.ano,
    desatualizada: regra.ano < anoReferencia || (atosRegra ? atosRegra.ano < anoReferencia : false), confianca: regra.confianca,
  };
}

export const UFS_COM_TABELA = Object.keys(CUSTAS_INICIAIS_UF);
