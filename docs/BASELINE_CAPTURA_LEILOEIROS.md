# 📏 Linha de base da captura por leiloeiro (referência de monitoramento)

> **Para que serve:** dar ao **agente responsável pelo monitoramento** (`api/monitor-fontes-cron.js`)
> uma **linha de base** — quantos imóveis e quais informações/documentos cada leiloeiro
> costuma entregar — para ele **ver o que está funcionando e o que não está**. Sem esta
> referência, o monitor só percebe scraper *parado/zerado*; com ela, percebe também
> **regressão silenciosa** (o scraper roda, mas passa a trazer menos imóveis ou perde um
> campo que antes vinha 100%). Foi o tipo de degradação que atingiu assinantes (relatórios
> com avaliação/área/data faltando).
>
> **Fonte da verdade em código:** a cópia legível por máquina desta tabela vive em
> `api/monitor-fontes-cron.js` na constante **`BASELINE_FONTES`**. Ao mudar aqui, mude lá
> (e vice-versa). Cada fonte também carrega a meta no seu `leiloeiro_conhecimento.observacao`.
>
> **Última medição da linha de base:** 2026-07-18 (acervo ativo).

---

## 1. Campos essenciais — o que NÃO pode faltar

### 🔴 Críticos (sem eles o lote é inútil — nunca gravar sem)
| Campo | Coluna | Por quê |
|---|---|---|
| Título | `titulo` | identifica o lote |
| Origem + link | `fonte` + `fonte_id` + `url_lote` | rastreabilidade e "ir ao leiloeiro" |
| Cidade + UF | `cidade` + `estado` | é a **praça** — filtro/monitoramento por região |
| Lance mínimo | `valor_minimo` | é o número sobre o qual o usuário decide |
| Foto | `link_foto` | ≥ 1 imagem; lote sem foto quase não converte |
| Tipo | `tipo` | apartamento/casa/terreno/comercial |
| Modalidade | `modalidade` | 1º/2º leilão, venda direta |

### 🟡 Esperados (devem vir na grande maioria; ausência **em massa** = falha do parser)
| Campo | Coluna | Observação |
|---|---|---|
| Área útil | `area_m2` | **sempre a área ÚTIL/privativa, nunca a total** — a total superestima o valor de mercado do relatório |
| Data do leilão | `data_leilao` | data da praça |
| Edital | `link_edital` | ⚠️ ver caveat abaixo — hoje aponta para a **página do lote** na maioria das fontes, não para o PDF |
| Matrícula | `link_matricula` | onde a fonte publica a matrícula (ver por-fonte) |

### ⚪ Condicionais por fonte (ausência é **NORMAL**, não é bug — não alertar)
| Campo | Coluna | Quem entrega |
|---|---|---|
| Avaliação | `valor_avaliacao` | **A maioria dos leiloeiros NÃO divulga.** 100%: CEF, MEGA, ZUK, PECINI, RJLEILOES, (LEILOTECH ~95). 0%: LJUD, GrupoLance, Pestana, Biasi, Frazão, VIP, Sodré. Quando falta, o relatório **ancora no valor de mercado** (correto). |
| Regras de venda on-line | `link_regras_venda` | Poucas fontes expõem em link separado (WEBLEILOES ~56, CEF ~63, BIASI ~25); nas demais a regra está no edital. |

---

## 2. ⚠️ Caveats conhecidos (ler antes de "consertar" um número)

1. **`link_edital` = ~100% na maioria é ENGANOSO.** Para quase todas as fontes esse campo
   guarda a **URL da página do lote** (que contém o edital embutido), **não o PDF do edital**.
   Foi por isso que "o edital não abriu" para um lote ZUK mesmo com `edital=100%`. **CEF é a
   exceção** (`edital≈37%` é o **PDF real** separado). ➡️ O **recon ZUK** (workflow grátis
   `recon-zuk-edital`) existe para achar o padrão do link do PDF na página e então plugar a
   captura do edital de verdade.
2. **`area_m2` = 0% em BIASI / FRAZAO / PECINI / VENDASGOV** — o parser ainda não extrai a
   área nessas fontes. Gap conhecido (não é regressão). Quando entrar, **usar a útil**.
3. **`data_leilao` baixa em GRUPOLANCE (1%) / WEBLEILOES (0%) / VIP (0%) / BIASI (0%)** —
   parser não extrai a data. Gap conhecido. CEF ~35% é normal (só parte publica data).
4. **`link_matricula` = 0–5% em SUPERBID / SOLD / SBID9 / PECINI / VENDASGOV** — essas fontes
   **não publicam matrícula** no lote (normal na rede Superbid/SOLD). ZUK ~31% é captura em
   andamento. **Não alertar** matrícula onde o baseline já é baixo.
   > **Resolução generalizada da matrícula (24/07):** `enfileirar_docs_faltantes()` roteia por
   > fonte — **grátis** (página pública) → fila proativa (`documentos_fila`, drenada 30/30min);
   > **login-gated** (ZUK, GRUPOLANCE) → pipeline próprio 4×/dia; **pago** (PECINI, RJLEILOES,
   > GESTAOLEILOES) → **próxima coleta** + on-demand no laudo (não gasta Bright Data proativo);
   > **não-publicadoras** (`docs_status='esperado'`) → matrícula vem do edital/da análise (lacuna
   > esperada). Lote checado sem matrícula ganha `matricula_checada_em` (negative-cache, cooldown
   > 30d). Auditoria por leiloeiro: `select * from matricula_cobertura();`.
5. **`link_foto` < 100% em LJUD (62%)** — parte do acervo LJUD não tem `og:image`; há backfill
   por foto de capa. Abaixo de 62% seria regressão.
6. **`link_foto` ~40–60% em SIMONLEILOES é o site (14/12).** Lote sem foto vem com `imagens: null` no JSON
   da página e o og:image é `lote-sem-imagem.png` — não há foto para pegar. O parser lê o lote pelo JSON
   (Next.js): praças, `genero` (judicial/extrajudicial), `suspenso` e `imagens[]`. Lote **suspenso** sai na
   hora como `leilao_suspenso` (não entra na janela de 15 dias do sem lance). Commits c3a5f69b, 82664919.

---

## 3. Linha de base por leiloeiro (quantidade + cobertura esperada)

> **Como ler:** `Ativos` = ordem de grandeza esperada do acervo. `Piso` = abaixo disso o
> monitor **alerta** (scrape encolheu). As colunas de campo mostram a **cobertura de referência
> (%)**; o monitor alerta se um campo **que deveria vir** cair muito abaixo do baseline
> (folga de ~15 pontos). Células `—` = campo **não esperado** nessa fonte (não alerta).

| Fonte | Ativos | Piso | Foto | Valor | Área | Data | Matríc. | Edital* | Aval. | Atualiza |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|
| CEF (Caixa) | 28.012 | 20.000 | 99 | 100 | 100 | 35 | 100 | 37(PDF) | 100 | 2×/sem (seg/qui) |
| SUPERBID | 1.404 | 900 | 99 | 100 | 67 | 100 | — | 100 | — | 2×/sem |
| LJUD | 990 | 600 | 62 | 100 | 75 | 100 | 93 | 100 | — | 2×/sem |
| ZUK | 862 | 550 | 100 | 100 | 71 | 86 | 31 | 100 | 100 | 2×/sem |
| MEGA | 607 | 400 | 100 | 100 | 89 | 100 | 100 | 100 | 100 | 2×/sem |
| GRUPOLANCE | 403 | 250 | 100 | 100 | 87 | — | 92 | 100 | — | 2×/sem |
| PESTANA | 201 | 120 | 93 | 100 | 87 | 100 | 89 | 100 | — | 2×/sem |
| BIASI | 173 | 150 | 100 | 100 | — | — | 98 | 100 | — | 2×/sem (meta ~370)** |
| FRAZAO | 142 | 90 | 100 | 100 | — | 100 | 100 | 100 | — | 2×/sem |
| WEBLEILOES | 94 | 60 | 100 | 100 | 93 | — | 93 | 100 | 52 | 2×/sem |
| LEILOTECH | 94 | 60 | 87 | 100 | — | 100 | 84 | 100 | 95 | 2×/sem |
| SOLD | 88 | 55 | 100 | 100 | 85 | 100 | — | 100 | — | 2×/sem |
| VIP | 68 | 40 | 100 | 100 | 74 | — | 91 | 100 | — | 2×/sem |
| SBID9 | 40 | 20 | 100 | 100 | — | 100 | — | 100 | 73 | 2×/sem |
| LEILOFY | 28 | 15 | 100 | 100 | — | 100 | 100 | 100 | 79 | 2×/sem |
| SODRE | 25 | 15 | 100 | 100 | 96 | 100 | 96 | 100 | — | 2×/sem |
| PECINI 💲 | 23 | 15 | 100 | 100 | — | — | — | 100 | 100 | 1×/sem (seg) — pago |
| RJLEILOES 💲 | 12 | 8 | 100 | 100 | — | 100 | 92 | 100 | 100 | 1×/sem (ter) — pago |
| VENDASGOV | 4 | 2 | 100 | 100 | — | 75 | — | 100 | — | 2×/sem |
| SBID21 | 2 | 1 | 100 | 100 | 100 | 100 | — | 100 | 100 | 2×/sem |
| KLEILOES (11/11)*** | 51 | — | 96 | 100 | 73 | 100 | 98 | 100(PDF) | 85 | diário (scraper-dom) |
| WRLEILOES (11/11)*** | 12 | — | 100 | 100 | 83 | 100 | 83 | 100(PDF do leilão) | 100 | diário (scraper-dom) |

`*` **Edital**: percentuais são de `link_edital` preenchido (na maioria = URL do lote, não PDF — ver caveat 1). CEF é o único com PDF real.
`(14/12)` **Pisos fixos revistos contra 30 dias de `fonte_metricas_hist`** (o monitor alertava em dia normal): LJUD edital 70→30 (32–46%: o LJUD só anexa o edital em parte dos processos) · MEGA edital 85→72 (80–90%) · GRUPOLANCE acervo 250→140 (158–251, cai a cada leilão encerrado) e matrícula 78→50 (58–75%, lote sem arquivo no site) · WEBLEILOES foto 90→65 (74–85%, lote sem imagem no site) e matrícula 78→15 (o site só publica o edital; a matrícula é um número no texto) · LEILOTECH matrícula 68→50 (56–67%). Os números da tabela acima são de julho e ficam como histórico.
BIASI: a foto caiu de 100% para 5% em meados de 11/2026 porque o card trocou `background:url()` por `<img src>`; o parser lê os dois desde 14/12. RJLEILOES: matrícula 0% e área 0% desde 30/10 (link da Caixa só no texto, área escrita "M2"); corrigido em 14/12, 95% e 97% no acervo.
`**` **BIASI**: em investigação — correção de paginação pode elevar para ~370. Piso 150 até validar; se ficar ~173, é o acervo real do site.
`***` **KLEILOES e WRLEILOES (11/11, pendências 468/469)**: os dois sites trocaram de plataforma em 09/11 e zeraram.
Medidas no seco sobre o site vivo, antes de gravar. **KLEILOES** (Klöckner, kleiloes.com.br): front Next.js sobre o
backend da Suporte; 67 imóveis no catálogo, 51 na régua (10 frações ideais, 5 vagas de garagem e 1 sem foto saem pela
regra geral); avaliação falta nos extrajudiciais (o site só mostra as praças). **WRLEILOES**: app React renderizado no
navegador (motor `dom` com `carregarMais`); 12 imóveis dos 25 lotes do TRT11, o resto é veículo/móvel; a data gravada é
o DIA do encerramento (a hora do site diverge do edital). O piso é aprendido do histórico (`fonte_baseline_aprendida`).
`💲` fonte **paga** (Bright Data): coleta parada = pagar sem coletar → o monitor cobre por **frescor** (`FONTES_SEM_SAUDE`).

`SUPORTE` (11) é fonte **interna** (não é leiloeiro) — nunca alertar.

---

## 4. Como o agente responsável usa esta linha de base

- **`api/monitor-fontes-cron.js`** (diário) compara o acervo vivo com `BASELINE_FONTES`:
  1. **Piso de quantidade** — `ativos < Piso` ⇒ alerta "acervo abaixo da linha de base".
  2. **Regressão de campo** — um campo esperado (baseline alto) que cai abaixo de
     `baseline − 15pts` ⇒ alerta "campo X regrediu".
  3. Continua cobrindo scraper **parado / zerado / degradado** e o **frescor** das pagas.
  Só envia e-mail se houver problema (idempotente).
- **`leiloeiro_conhecimento.observacao`** guarda a meta por fonte para o **agente scraper**
  saber o alvo (quantidade + campos esperados + gaps conhecidos).
- **Ao evoluir** (novo leiloeiro, parser que passa a extrair área/data, recon do edital
  concluído): **re-medir** e atualizar esta tabela + `BASELINE_FONTES` + o `leiloeiro_conhecimento`.

## 5. Gaps abertos que a linha de base torna visíveis (backlog priorizado)
1. **Edital = PDF de verdade** (não a URL do lote) — começar por ZUK após o recon; replicar padrão.
2. **Área útil** em BIASI, FRAZAO, PECINI, VENDASGOV (0%).
3. **Data do leilão** em GRUPOLANCE, WEBLEILOES, VIP, BIASI (0–1%).
4. **Matrícula** onde é pública mas não capturada: ZUK (31% → subir).
5. **BIASI** confirmar acervo real (~173 vs meta ~370) após a correção de paginação.

## 6. Auditoria de completude ampla (20/09) — três gaps estruturais, mesma causa-raiz

Revisão pedida pelo dono (fotos/edital/regras/matrícula/descrição/geolocalização/forma de
pagamento em TODAS as ~56 fontes ativas). Achado central: **os três piores números não são
bugs isolados por fonte — são o MESMO padrão** ("scraper lê só o card da listagem, nunca visita
a página de detalhe do lote") repetido em dezenas de scrapers de `scripts/scraper-puppeteer.mjs`.
Detalhe completo, com evidência SQL e leitura de código, em `docs/HANDOFF.md` (sessão 20/09).

- **`endereco`**: vazio (`''` hardcoded) ou quase vazio em PESTANA (0/1007), LEILAOBRASIL
  (0/209), FERREIRALEIL (0/179), HASTAPUBLICA (0/130), LJUD (14/979), BIASI (17/441),
  GRUPOLANCE (2/361) — confirmado no CÓDIGO, não é ausência no site em todos os casos.
  **Consequência direta: `geo_bom_pct` baixo é efeito, não causa** — o geocodificador
  (`api/_geo.js`, cascata Nominatim → viaCEP → BrasilAPI) já é sofisticado; sem `endereco`/`cep`
  de entrada ele não tem o que geocodificar além do nível cidade. **Não mexer no geocodificador
  antes de resolver a captura de endereço na origem.**
- **`link_regras_venda`**: 0% em ~50 das 56 fontes (só CEF 79%, SODRE 81%, WEBLEILOES 50% têm
  cobertura real). Não wired em `scripts/lib/scraper-core.mjs` (extrairGenerico, usado por
  SOLEON/RJ — 12+ tenants) nem na maioria dos parsers dedicados.
- **`numero_matricula`**: 0% em fontes SUPERBID.net (SUPERBID, TOTALLEILOES, KRONLEILOES)
  **apesar de `anexos` ter documento em 76-96%** — o PDF chega, ninguém lê o número de dentro
  dele. Não é ausência no site; é falta de extração de texto do PDF (mesma classe de trabalho
  já feita para CEF em `scripts/captura-matricula-cef.mjs`).
- **`forma_pagamento`**: **não é boilerplate fake** como a hipótese inicial suspeitava — existe
  um trigger real (`default_forma_pagamento_judicial()`, `trg_default_forma_pagamento_judicial`)
  que reclassifica `judicial` + `a_vista` para `hipotecado` (regra de negócio: hipoteca judicial
  quase sempre é parcelável, art. 895 CPC — ver `scripts/testes/hipotecado-e-parcelavel-nao-a-vista.mjs`).
  A variação real que falta é dentro do universo "extrajudicial": só CEF (`formaPagamentoCEF`) e
  BB (`normalizarPagamento`) fazem detecção por-lote de financiamento/parcelamento a partir do
  texto do site; as outras ~50 fontes gravam sempre `'a_vista'` sem checar o site.
