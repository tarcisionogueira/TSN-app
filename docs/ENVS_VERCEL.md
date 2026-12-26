# Variáveis de ambiente na Vercel — o que JÁ ESTÁ configurado

> **Para a próxima sessão: esta etapa está vencida. Não pergunte de novo, não peça print do
> painel, não conclua "está dormente" sem checar aqui primeiro.** Perguntar de novo é
> retrabalho que já custou tempo do dono mais de uma vez — inclusive em 28/08, quando eu
> tratei o Pixel/CAPI do Meta como possivelmente desligados e eles estavam no ar desde 29/07.
>
> O mesmo erro já tinha acontecido ANTES, e está registrado em `api/system-status.js`: o
> painel checava `META_PIXEL_ID` e `META_ACCESS_TOKEN`, nomes que **nunca existiram**, e por
> isso mostrava "Pendente" para uma integração funcionando. O comentário lá diz o que vale
> como regra: *"painel que mente sobre o que está pronto é pior que painel nenhum — faz
> perder tempo reconfigurando o que já funciona"*.

## 🔴 Nunca escreva o VALOR de nenhuma destas aqui

O repositório é **público**. Este arquivo lista **NOMES**, e só. Valor commitado continua
visível no histórico do git mesmo depois de removido — a única correção real é rotacionar o
segredo (achado de 03/08, com o `RESEND_WEBHOOK_SECRET` em texto puro no HANDOFF).

## A fonte VIVA (use esta antes de confiar numa lista escrita)

`GET /api/system-status` (admin) responde quais integrações estão ligadas, lendo
`process.env` de verdade. Uma lista em markdown envelhece calada; o endpoint não.
Este documento existe para responder "já foi configurado?" sem custo, não para substituí-lo.

## Confirmadas no painel da Vercel em 28/08 (print do dono)

| Nome | Para quê |
|---|---|
| `VITE_META_PIXEL_ID` | Pixel do Meta no navegador (`src/utils/marketing.js`) |
| `VITE_OPENAI_PIXEL_ID` | Pixel do OpenAI Ads / ChatGPT Ads (`src/utils/marketing.js`). Fonte de dados **"BidPro Brasil — site"**, criada em 28/08. O código é dormente sem a env: criar e redeployar liga o canal |
| `META_CAPI_TOKEN` | Meta Conversions API server-side (`api/_meta-capi.js`) |
| `META_CAPI_TOKEN_LANCAMENTO` | Configurado em 13/12 (testado no "Eventos de teste": Purchase e InitiateCheckout processados). Token da API de Conversões do conjunto de dados de lançamentos "Lucre Antes de Arrematar" (1861189981704142). Usado por `api/_meta-produto.js` para mandar InitiateCheckout/Purchase do produto com `meta_dataset_id` (PPA7D). Sem ele o envio fica registrado como `sem_token_dataset` em `compras_produtos.meta_capi` |
| `META_ADS_TOKEN` | Ingestão do gasto diário do Meta Ads (`api/meta-insights-cron.js`) |
| `META_AD_ACCOUNT_ID` | idem |

**`META_PIXEL_ID` (sem o prefixo `VITE_`) NÃO existe — e não precisa existir.**
`api/_meta-capi.js:17` faz `META_PIXEL_ID || VITE_META_PIXEL_ID`, e a Vercel expõe **todas**
as envs do projeto ao runtime Node; o prefixo `VITE_` só governa o que entra no bundle do
navegador. Ou seja: Pixel **e** CAPI estão ativos. Não crie a variável duplicada.

## Configuradas — provadas pelo comportamento em produção

Não estão no print acima, mas o sistema não funcionaria sem elas (relatórios saem, e-mails
chegam, crons rodam, cobrança processa). Tratar como configuradas:

- **Núcleo:** `VITE_SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `APP_BASE_URL`, `CRON_SECRET`
- **Receita:** `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `ASAAS_API_KEY`
- **Holding Nogueira (05/10):** `HOLDING_API_TOKEN` — criada pelo dono no painel (Sensitive). Deixa o sistema
  pessoal do dono (projeto `holding-nogueira`, onde a mesma chave é `BIDPRO_API_TOKEN`) LER `/api/financeiro-extrato` e, desde 22/12, `/api/livro-vendas?competencia=AAAA-MM` e, desde 25/12, `/api/consumo-midia?competencia=AAAA-MM` (gasto da Meta por dia)
  e nada mais (porta única em `api/_holding-token.js`). Ausente ou com menos de 32 caracteres = acesso fechado. Revogar = apagar a variável.
- **Comunicação:** `RESEND_API_KEY`, `APP_FROM_EMAIL`, `RESEND_WEBHOOK_SECRET`
- **IA:** `CLAUDE_KEY`, `GEMINI_API_KEY` (só áudio do WhatsApp e reserva) · opcional `MERCADO_MOTOR` (`claude` por padrão; `gemini` volta ao anterior)
- **Operação:** `BRIGHTDATA_API_TOKEN`, `BRIGHTDATA_ZONE`, `BRIGHTDATA_MAX_REQ_SEMANA`, `DAILY_API_KEY`
- **Proxy ISP (18/09):** `BRIGHTDATA_ISP_HOST`, `BRIGHTDATA_ISP_USER`, `BRIGHTDATA_ISP_PASS` —
  produto SEPARADO do Web Unlocker acima (`scripts/lib/motor/proxy-isp.mjs`), custo fixo por IP
  + tráfego (não por requisição), para fontes que bloqueiam por reputação de IP de datacenter
  (HASTA e companhia). Configuradas na Vercel (Production/Preview/Development) **e** como
  secrets do GitHub Actions (workflows que usam `usarProxyIsp` leem de lá, não da Vercel).

## ✅ `LOCATIONIQ_USD_POR_1000` — resolvido, e NÃO precisa existir

Era listado aqui como pendência. **Não é.** O dono confirmou em 28/08 que o LocationIQ está
no **plano gratuito**: não há cobrança por chamada, então custo zero é o valor *real*, e não
ausência de medição. Foi declarado em `integracao_preco` (`provedor='locationiq'`,
`usd_por_1000=0`), e é a declaração que fecha o invariante `geocode_sem_preco`.

**Não crie a env.** Numa integração gratuita ela não teria o que carregar, e setá-la como `0`
seria indistinguível de não tê-la — que era exatamente o defeito consertado.

Se um dia o plano virar pago: atualize a linha em `integracao_preco` **e** crie
`LOCATIONIQ_USD_POR_1000` na Vercel com o mesmo número.

## Opcionais que podem estar ou não (confirme em `/api/system-status`, não no chute)

`GOOGLE_ADS_*` (conversão offline do PIX), `ONR_EMAIL`/`ONR_SENHA`, `GOOGLE_OAUTH_*`, `GOOGLE_MEET_CLIENT_ID`/`GOOGLE_MEET_CLIENT_SECRET` (cliente "BidPro Brasil - Web" do projeto da reimob, só para o Meet com transcrição — 16/12)
(agenda), `META_CAPI_TEST_CODE` (só para a aba "Testar eventos").

## Como conferir o Meta sem inscrição real

`/api/meta-capi-test?evento=lead&test_event_code=TESTxxxx` (admin) dispara um `Lead` de
diagnóstico. E o rastro de todo Lead real fica em:

```sql
select detalhe, criado_em from eventos_atividade where tipo='meta_lead' order by criado_em desc limit 5;
```

## ✅ CRIADAS — Instagram / ManyChat próprio (confirmado por print do painel, 08/09)

`IG_APP_SECRET`, `IG_APP_SECRET_INSTAGRAM` e `IG_VERIFY_TOKEN` **existem em Production**
(print do dono, 08/09) — o registro de 01/09 abaixo estava desatualizado, ninguém tinha
voltado aqui pra corrigir depois de criá-las. `api/instagram-webhook.js` deveria estar
`configurado: true` agora (checar com `GET /api/instagram-webhook`).

⚠️ **O print mostrava só escopo "Production"**, não "All Environments" — se algum dia for
testar o webhook a partir de uma Preview deployment, confirmar se as 3 têm Preview/Development
marcados também. Pra produção (que é a única URL que a Meta chama de verdade) não importa.

⚠️ **Env var configurada ≠ tráfego real chegando.** Mesmo com as 3 no ar, `ig_webhook_recebido`
não tem NENHUMA entrega real (só 2 pings do botão "Testar" da Meta, ambos de 02/09) — o que
aponta pro próximo gargalo, que é de painel da Meta, não de código: **Acesso de
Desenvolvimento só entrega webhook de contas de TESTE/admin do app; tráfego de gente de fora
só chega depois do App Review aprovar Acesso Avançado** (§2 de `docs/INSTAGRAM_AUTOMACAO.md`).
Verificar o status da Verificação de Negócio e do App Review antes de supor outra causa.

| Nome | Para quê |
|---|---|
| `IG_APP_SECRET` / `IG_APP_SECRET_INSTAGRAM` | Valida `X-Hub-Signature-256` de cada entrega da Meta — o webhook aceita qualquer uma das duas e loga qual fechou (ver comentário em `api/instagram-webhook.js`) |
| `IG_VERIFY_TOKEN` | Responde o `hub.challenge` na verificação do webhook — o mesmo valor digitado no painel da Meta ao cadastrar a URL |

## ✅ CRIADAS — `IG_PAGE_TOKEN` / `IG_USER_ID`, para ENVIAR (09/09)

| Nome | Para quê |
|---|---|
| `IG_PAGE_TOKEN` | Token de longa duração (~60 dias) para a Send API (`api/_instagram-envio.js`) |
| `IG_USER_ID` | **`28367331459563737`** — ver correção abaixo, não é mais o valor antigo |
| `IG_BOT_ATIVO` | `1`/`0` — mata a resposta automática sem deploy. **Não governa a escuta**, de propósito. Ainda não criada — segue prevista |

⚠️ **`IG_USER_ID` mudou de valor — o `17841400563334157` registrado em 01/09 media a conta pelo
caminho ERRADO.** A Meta tem dois IDs para a MESMA conta: um pelo vínculo com Página do
Facebook (`1784...`, o antigo) e outro pelo Instagram Login direto (`2836...`). Como o app
"BidPro - Atendimento-IG" (`911295054971510` — é um app PRÓPRIO, distinto de "BidPro -
Atendimento", `1533306125147104`; não aparece em todo seletor de app, mas existe) usa Instagram
Login, é o ID `2836...` que a Send API espera — confirmado batendo `/me` e o Depurador de Token
da própria Meta contra o token gerado. Usar o ID antigo teria dado erro silencioso ou recusa da
API mesmo com token e secret corretos.

⚠️ **O botão "Gerar token" do painel atual da Meta (v26.0) já entrega token de LONGA DURAÇÃO
direto — não um de 1h.** Achado só depois de gastar várias rodadas tentando `GET
graph.instagram.com/access_token?grant_type=ig_exchange_token` sobre um token que já não
precisava de troca: a Meta devolvia `"Session key invalid"` (código 452) toda vez, com QUALQUER
secret, porque a operação em si não fazia sentido para esse token. O Depurador
(`developers.facebook.com/tools/debug/accesstoken/`) resolveu de vez: `Válido: Verdadeiro`,
expira em ~2 meses. **Antes de gerar um token novo, sempre passar pelo Depurador primeiro** —
ele mostra em segundos se já é de longa duração, evitando repetir esta novela.

⚠️ **Ele expira (~60 dias da geração) e precisa ser renovado antes disso**, via
`GET graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=<TOKEN_ATUAL>`
(token precisa ter pelo menos 24h). Nenhuma automação faz isso ainda — é manual, e sem aviso
programado. Achado a registrar como pendência, não resolvido nesta sessão.

## ✅ `VITE_SENTRY_DSN` / `SENTRY_DSN` — CRIADAS (conferido pelo dono no painel em 24/09)

> 24/09: as duas aparecem em Settings → Environment Variables. `VITE_SENTRY_DSN` entra no
> bundle no BUILD — vale a partir dos deploys feitos depois de criada. Histórico abaixo.

### (histórico) PENDENTE — Sentry, conectado + instrumentado em 15/09

Conector Sentry autorizado pelo dono e projeto `tsn-app` criado na org `bidpro-brasil`
(`https://bidpro-brasil.sentry.io`). Código já plugado e dormente até as envs existirem:

- **Front** (`src/utils/sentry.js`, chamado de dentro de `reportarErroCliente` em
  `src/utils/reportarErro.js`): usa `VITE_SENTRY_DSN`. Herda de graça o filtro de
  ruído/terceiro/produção que `reportarErroCliente` já tinha — não duplica nada, só manda o
  MESMO evento também pro Sentry, com stack trace completo.
- **Back** (`api/_sentry.js`, chamado de dentro de `alertarErro` em `api/_error-alert.js`):
  usa `SENTRY_DSN` (sem `VITE_`, só roda no servidor). Cobertura: só os 9 arquivos que já
  chamam `alertarErro()` hoje — núcleo de pagamento (`_webhook-core.js`, chargeback/reembolso/
  comissão) e alguns crons (contrato, preço agendado, garantia, financiamento). Os demais
  ~180 endpoints seguem só com o log próprio (`erros_cliente`/console) — ampliar não foi feito
  aqui, é decisão de escopo à parte.

**As duas envs precisam ser criadas na Vercel** (valor do DSN, pego ao criar o projeto —
mesmo texto nas duas, front e back podem usar o MESMO DSN):
```
VITE_SENTRY_DSN=<DSN do projeto tsn-app>
SENTRY_DSN=<mesmo DSN>
```
Sem elas os dois lados ficam mudos (não quebra nada — só não manda nada pro Sentry).

**Como conferir se a escuta está configurada, sem segredo nenhum:**
`GET /api/instagram-webhook` devolve `{ configurado: true|false }`.

## ✅ `VITE_TURNSTILE_SITE_KEY` — configurada em 16/09

Widget criado no Cloudflare (`BidPro Brasil - Cadastro`, domínio `bidprobrasil.com.br`, modo
Managed). As duas pontas foram configuradas pelo dono no mesmo dia:
1. `VITE_TURNSTILE_SITE_KEY` criada na Vercel. ⚠️ Conferido em 17/12: está **só em Production**, não em Preview.
   Por isso a versão de teste (`*.vercel.app`) não carrega o captcha e o login por e-mail e senha é recusado
   ("no captcha_token found"). O login com Google funciona lá. Para liberar a senha nas versões de teste: marcar Preview
   na variável e incluir o endereço de teste nos hostnames do widget na Cloudflare.
2. Secret Key colada em Supabase → Authentication → **Attack Protection** (não é
   "Bot and Abuse Protection" nesta versão do painel — o nome mudou) → Enable Captcha
   protection → Turnstile by Cloudflare.

**Como conferir se está ligado**: cadastro mostra o widget do Turnstile logo acima do botão
"Criar conta grátis". Se não aparecer, o deploy que segue este commit ainda não terminou —
env var nova só entra a partir do PRÓXIMO deploy, não retroage no que já estava no ar.

## Homio (lançamento de 26/11) — `HOMIO_WEBHOOK_SECRET` no ar desde 11/11 (26 leads com e-mail de ativação); `HOMIO_WEBHOOK_URL` cadastrada em 17/11

| Nome | Para quê |
|---|---|
| `HOMIO_WEBHOOK_SECRET` | **obrigatória**: a Homio manda no cabeçalho `x-homio-secret` ao chamar `/api/homio-lead`; também deriva o token do link de ativação. Sem ela a rota responde 503 |
| `HOMIO_WEBHOOK_URL` | URL do endpoint do desenvolvedor da Homio (`homio-vercel-backend-v2`, rota `/api/bidpro-ativacao`), que recebe `conta_criada` / `ja_tinha_conta` / `conta_ativada` com `x-webhook-secret` |
| `HOMIO_API_TOKEN` | (05/12, **pendente de cadastro pelo dono**) token da Integração Privada da Homio (Configurações → Integrações Privadas; escopo de leitura de contatos). Liga a sincronia Homio → BidPro em `api/_homio-sync.js` (via `homio-reenvio-cron`): contato que nunca chegou aqui ganha conta, até 30/dia por causa do teto de e-mail. Sem ela a sincronia responde `pulado` |
| `HOMIO_LOCATION_ID` | (opcional) subconta da Homio; padrão `NwuSaveGm8TjAV7Ij4in` (Nogueira Empreendimentos) |

Passo a passo em `docs/INTEGRACAO_HOMIO.md` (pendência #471).

## ⏳ WhatsApp pela Evolution (QR code) — código pronto em 22/11, envs AINDA NÃO criadas

Canal provisório até a portabilidade/Verificação da Meta. Passo a passo e riscos em `docs/WHATSAPP_EVOLUTION.md`.
Nomes: `EVOLUTION_URL`, `EVOLUTION_APIKEY`, `EVOLUTION_INSTANCIA`, `WA_EVOLUTION_WEBHOOK_TOKEN`, `WA_CANAL=evolution`,
`WA_BOT_ATIVO=1`, `VITE_WHATSAPP_NUMERO` (widget do site), `WA_DISPAROS_ATIVO=1` (fila ativa; padrão desligada),
opcionais `WA_DISPARO_INTERVALO_S` (120) e `WA_DISPARO_TETO_DIA` (150).
Conferir: `GET /api/whatsapp-evolution-webhook` devolve `{ escuta, responde, falta: [...] }`.

## ⏳ WhatsApp oficial (Cloud API) — código pronto em 24/09, envs AINDA NÃO criadas

Todas marcadas em Production + Preview + Development. Nomes (valores só no painel):
- `WA_VERIFY_TOKEN` — texto qualquer que você inventa; o mesmo vai no campo "Verify token" do
  webhook no painel da Meta (URL: `https://www.bidprobrasil.com.br/api/whatsapp-webhook` — **com www**: o
  domínio sem www responde 308 e a Meta não segue redirecionamento, a verificação falha; campos
  `messages` e, se usar o mesmo número no app, `smb_message_echoes`).
- `WA_APP_SECRET` — Chave secreta do app (Meta → Configurações → Básico). Se o app for o MESMO
  do Instagram, pode pular: `IG_APP_SECRET` já vale.
- `WA_TOKEN` — token PERMANENTE de um usuário do sistema (Business Manager → Usuários do sistema),
  com `whatsapp_business_messaging`. Token temporário do painel expira em 24 h.
- `WA_PHONE_NUMBER_ID` — o id do número (WhatsApp → Configuração da API), não o telefone.
- `WA_BOT_ATIVO=1` — liga a RESPOSTA da IA. Sem ele, o webhook escuta e grava, mas ninguém responde.

**Como conferir, sem segredo nenhum:** `GET /api/whatsapp-webhook` devolve `{ escuta, responde, falta: [...] }`.
30/09 (noite): `escuta:false, responde:false`, faltam `WA_VERIFY_TOKEN`, `WA_TOKEN`, `WA_PHONE_NUMBER_ID`
(o segredo do app já vem do `IG_APP_SECRET`); `wa_conversas`/`wa_mensagens` existem e estão vazias; cron do
respondedor (5 min) já agendado.

## FIPE (opcional, 25/09) — ainda NÃO configurado
- `FIPE_TOKEN` — token grátis do fipe.parallelum.com.br (header `X-Subscription-Token`). Sem ele a
  API funciona com a cota sem token.
- `FIPE_COTA_DIARIA` — a cota diária do plano do token (padrão 500). Os tetos internos saem daqui
  (sob demanda = cota − 50; cron = cota − 80).
Os dois também como **secret do GitHub** (o `enriquecer-fipe.yml` lê de lá).

## As três que a pendência 60 cobrava (conferido em 05/10)
- `GITHUB_ACTIONS_TOKEN` (Vercel) — **configurado**: `api/trigger-puppeteer.js` e `api/coleta-oportunista.js`
  dispararam "Documentos — captura genérica" de 30/09 a 02/10, o que só acontece com o token válido.
  ⚠️ **VENCE.** O anterior expirou por volta de 02/10/2026 e ninguém viu por 3 semanas: `dispararCaptura` engolia o
  401. Trocado em 23/10/2026 por um fine-grained (`bidpro-vercel-actions`, só o repo TSN-app, Actions: Read and
  write) que **vence em 23/10/2027**; lembrete na `pendencias_projeto` para 23/09/2027. Ao trocar o valor na Vercel,
  é preciso fazer **Redeploy**: variável nova só vale em deploy novo.
- `CONTABILIDADE_EMAIL` (Vercel) — **aceita vários, separados por vírgula** (30/10). `api/conciliacao.js` usa `body.email` primeiro; a env é o destino padrão quando a
  tela não manda um. **Desde 30/10 é também o destino do envio MENSAL automático** (`contabilidade-mensal-cron.js`,
  dia 3): ausente = o pacote vai só ao dono, com alerta dizendo que o contador não recebeu.
- `AUDITORIA_EMAIL_DESTINO` — **não é da Vercel**, é **secret do GitHub** (`auditoria-claude.yml`). Conferir em
  GitHub › Settings › Secrets and variables › Actions.


## ⏳ A CRIAR — ONR Web Service oficial (convênio, 22/11)

Convênio da NOGUEIRA EMPREENDIMENTOS ativado no chamado CS0819152 (21/10). O ID e a chave chegaram
por e-mail da ONR — **o valor da chave nunca entra no repositório** (repo público). Cliente:
`api/_onr-ws.js`; teste no painel de `/registro-imovel` ("Testar conexão").

| Env | Valor |
|---|---|
| `ONR_WS_ID` | o "ID" do e-mail da ONR (IDParceiro) |
| `ONR_WS_CHAVE` | a "Chave" do e-mail da ONR (64 caracteres) |
| `ONR_WS_EMAIL` | e-mail do usuário administrador do convênio no RI Digital |
| `ONR_WS_CPF` | CPF do mesmo usuário (só números) |
| `ONR_WS_URL` | **PRODUÇÃO desde 16/12/2026: `https://ws.onr.org.br`** (definido no painel). ID e chave de produção gerados pelo dono no ri digital (Acesso Conveniado → Olá → Gestão de Usuários → Chave de Acesso); teste OK: login + 3.447 cartórios, hash em maiúsculas. Sem a variável, cai em homologação (`https://hml3-ws.onr.org.br`) |
| `ONR_WS_HASH_CASE` | opcional — `upper` (padrão) ou `lower`; o "Testar conexão" diz qual a ONR aceita |

⚠️ O acesso à Homologação3 foi liberado por 30 dias, até 21/11/2026 — pedir prorrogação no mesmo chamado.

## Notas fiscais (22/12)
- `BASE_API_KEY`: chave do Base by Asaas (cadastrada em 22/12). Emite a nota de livro e revista; o token do webhook do Base deriva dela.
