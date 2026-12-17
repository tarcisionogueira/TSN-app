# Auditoria das juntas comerciais — 16/12/2026

Pedido do dono: "revise as juntas comerciais todas, havia leiloeiros no RS a que não estávamos conectados".
Custo: zero Bright Data. Firecrawl: 1 crédito (a planilha XLSX da JUCISRS, que o pg_net trunca no 1º byte nulo).
Todo o resto foi lido pelo banco (pg_net, `bastidor.req` tarefas `juntas_1612_*`).
Contatos (telefone/e-mail) das listas oficiais **não** entram neste repositório (é público).

## 1. O que estava errado no RS

A tabela `leiloeiro_junta` do RS vinha da **FENALEI** (198 linhas), e a FENALEI lista só a junta "de origem"
de cada leiloeiro. A lista **oficial** da JUCISRS (XLSX publicado em 03/12/2026) tem **391 matrículas, 249 ativas**.

- **63 ativos da JUCISRS não estavam na tabela.** Inseridos (`20261216_juntas_jucisrs_lista_oficial.sql`).
  A maioria são players nacionais com matrícula em várias juntas e já coletados (Zuk, Mega, Web, Destak, LEJE,
  Fernando, Hasta Pública, Alfa, RJ, DH, Topo, Zalli, Simon, SF, Machado, TM, Shop, Best, Sfrazão, Wendel, Baston…).
  O site veio do domínio do e-mail profissional (`site_origem='email'`) ou, em 8 casos, de busca pelo nome.
- **6 situações corrigidas** pela lista oficial: 518 suspenso→ativo; 277 (destituição), 244 e 383 (a pedido)
  → cancelado; 17 e 32 → suspenso.
- 3 domínios corrigidos (nogari, dgleiloes→danielgarcialeiloes, vargasepinto .com→.com.br).

Depois do insert, `leiloeiro_junta_recruzar(true)` (que o `monitor-fontes-cron` já roda todo dia) regravou 318
linhas. Dos 63 novos: 38 já coletados, 5 por código sem lote hoje, 3 agregador, 9 sem site e **8 não conectados**.

## 2. Números por UF (leiloeiros ATIVOS, depois do recruzamento)

`com site` = tem domínio · `coletado` = há lote ativo do domínio no acervo · `código` = domínio no código, sem lote
hoje · `agreg.` = só via DJEN/LJUD · `não conect.` = site próprio e nada nosso lê.

| UF | ativos | com site | coletado | código | agreg. | não conect. |
|---|---|---|---|---|---|---|
| AC | 6 | 5 | 2 | 0 | 1 | 2 |
| AL | 12 | 8 | 4 | 1 | 0 | 3 |
| AM | 6 | 4 | 2 | 0 | 0 | 2 |
| AP | 6 | 2 | 0 | 1 | 0 | 1 |
| BA | 90 | 68 | 40 | 11 | 9 | 8 |
| CE | 27 | 18 | 9 | 4 | 1 | 4 |
| DF | 47 | 35 | 8 | 13 | 4 | 10 |
| ES | 42 | 33 | 10 | 7 | 9 | 7 |
| GO | 126 | 93 | 62 | 9 | 12 | 10 |
| MA | 18 | 7 | 2 | 2 | 1 | 2 |
| MG | 219 | 164 | 70 | 42 | 16 | 36 |
| MS | 18 | 15 | 7 | 4 | 1 | 3 |
| MT | 105 | 85 | 49 | 16 | 15 | 5 |
| PA | 27 | 3 | 1 | 0 | 0 | 2 |
| PB | 20 | 8 | 4 | 2 | 1 | 1 |
| PE | 48 | 33 | 19 | 2 | 7 | 5 |
| PI | 10 | 8 | 5 | 1 | 1 | 1 |
| PR | 158 | 139 | 84 | 22 | 20 | 13 |
| RJ | 167 | 127 | 57 | 45 | 5 | 20 |
| RN | 8 | 3 | 2 | 0 | 0 | 1 |
| RO | 23 | 14 | 6 | 3 | 1 | 4 |
| RR | 4 | 3 | 0 | 1 | 0 | 2 |
| **RS** | **249** | **220** | **137** | **34** | **11** | **38** |
| SC | 207 | 180 | 119 | 25 | 14 | 22 |
| SE | 18 | 13 | 7 | 4 | 1 | 1 |
| SP | 529 | 268 | 142 | 53 | 14 | 59 |
| TO | 20 | 10 | 4 | 3 | 2 | 1 |
| **Total** | **2.210** | **1.566** | **852** | **305** | **146** | **263** |

**Os 263 "não conectados" não são 263 leiloeiros a integrar.** Cruzando com `leiloeiro_triagem`
(240 domínios distintos): 46 DNS morto, 18 "não é leilão?", 8 sem resposta, 7 sem site de verdade, 7 Superbid
white-label (lotes vêm pelo portal), 10 BomValor (decisão do dono de não integrar), ~10 domínios que não são do
leiloeiro (escritório de advocacia, `linktr.ee`, `maersk.com`, órgão público). O que sobra para trabalho real:
**~67 plataformas desconhecidas + ~35 sites próprios (WordPress, Wix, Next, SPA)**, quase todos de 1 site só.

## 3. Outras juntas — listas oficiais lidas

A FENALEI hoje tem os mesmos totais de outubro (RS 201 × 198): **atualizar pela FENALEI não acrescenta nada**.
Só as listas oficiais acrescentam. Lidas pelo banco:

| Junta | Lida? | Resultado |
|---|---|---|
| JUCISRS (RS) | sim (XLSX) | 63 ativos inseridos (seção 1) |
| JUCIS-DF | sim (HTML) | 121 matrículas, 73 regulares; 80 fora da nossa tabela, quase todas de leiloeiros já cadastrados em outra UF |
| JUCEMG (MG) | sim | 150 domínios, 9 novos |
| JUCER (RO) | sim | 32 domínios, 9 novos |
| JUCESE (SE) | sim | 36 domínios, 8 novos |
| JUCEC (CE) | **não consegui ler** (erro de SSL no servidor da junta) | — |
| JUCESP (SP) | **não consegui ler** (consulta em JavaScript, sem lista estática) | — |
| JUCERN (RN) | **não consegui ler** (página da Redesim em JS) | — |
| JUCEMS (MS) | página sem a lista | — |

As linhas oficiais de DF/MG/RO/SE **não foram inseridas** em `leiloeiro_junta`: só os domínios foram cruzados
com o acervo e triados. Parte deles já é coletada (chbarbosaleiloes, goldenlance, leiloesbrasil, nogari,
thaisteixeira, vargasepinto).

## 4. Integrado por configuração nesta auditoria

- **Casa Verde Leilões** (`casaverdeleiloes.com.br`, JUCISRS mat. 543, matrícula de 11/2026, fora da FENALEI).
  Família LeilãoPro: `/leilao/lotes/imoveis` mostra "IMÓVEIS 5 itens" e 5 links `lote_id`. Tenant `CASAVERDE`
  em `scripts/lib/leilaopro-parse.mjs`. Os lotes chegam na próxima rodada do motor.
- **Souza Silva** (RS mat. 485): o domínio é o mesmo site do tenant `SILVALEILOES` (Degrau), que já é coletado.
  Não precisou de mudança.

## 5. Para decisão do dono (por ordem de custo)

**A. Plataforma conhecida, mas não é só configuração (conferir antes de ligar):**
- `dfleiloes.com.br` (DF): plataforma Leiloar, 2 imóveis abertos (lotes 822 e 828), mas a página do lote não tem os
  marcadores dos dois templates que o `leiloar-parse` conhece. Precisa de um teste em seco com fixture.
- `salgueiroleiloes.com.br` (RS): Leiloar, mas `/externo/` dá 404 e a raiz é uma casca vazia, como em 24/10.
  Segue fora.
- `marcotulioleiloes.com.br` (SE), `pelesleiloes.com.br` (MG): Suporte Leilões. Marco Tulio hoje só chega pelo DJEN.
- `eixoleiloes.com.br`, `marthahelenaleiloeira.com.br` (DF): Externo (Sanches).
- `shiokawaleiloes.com.br` (RO): Ares.
- `alvaroleiloes.com.br` (DF): white-label da LJUD. Conferir se os lotes já chegam pela LJUD.
- `parquedosleiloes.com.br` / `braggio.com.br` (DF): **já existe parser** (`PARQUEDOSLEILOES`, `_JUD`), mas com
  **0 ativos** hoje. Vale olhar no monitor de fontes se zerou por expiração ou por parser.

**B. Famílias novas (parser novo):**
- `leiloeiropublico.com.br` (RS e SC, 2 matrículas): plataforma própria, 11 menções a imóvel.
- `tokleiloes.com.br` (lista oficial): 24 menções a imóvel.
- `leiloes.com.br` (3 matrículas no RS), `palaciodosleiloes.com.br` (8 matrículas em BA/MG/RJ/SP),
  `leiloesfreire.com.br` (AL/PE/SE, ZaiFusion), `claudiokussleiloes.com.br` (MG/PR): são as de maior alcance entre
  as desconhecidas.
- `NOVASERRANA` (4 sites em MG/ES) é família com 2 ou mais sites: um parser cobre os 4.

**C. Só com custo pago:**
- `lucianoborba.com.br`: desafio Cloudflare (403). Só abre com Bright Data.

**D. Não consegui ler (não quer dizer "sem lote"):** `ubiallileiloes.com.br`, `viamaquinas.com.br`,
`jessicataveira.lel.br`, `psnleiloes`, `portalleilomaster` (SSL/timeout). As listas da JUCEC, JUCESP e JUCERN
também ficaram sem leitura.

## Ressalva de método

- `codigo_sem_lote` (305) é auto-referente: o domínio aparece no código ou numa linha marcada como coletada por
  código. 31 desses domínios não estão no repositório pelo radical; a triagem explica todos (white-label LJUD,
  redirecionamento, white-label Superbid). Isso **não prova** que os lotes chegam hoje.
- `coletado` = há pelo menos 1 lote ativo cujo host bate com o domínio. Não mede se a cobertura do site é completa.
