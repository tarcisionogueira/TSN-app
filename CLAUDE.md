# TSN App — Guia para Claude Code

## 🩺 Ritual de início de sessão (diagnóstico — fazer ANTES dos próximos passos)
Ao começar uma sessão nova e ler o HANDOFF (`docs/HANDOFF.md`), produza um diagnóstico
curto (5–8 linhas) antes de seguir:

> **0. HEARTBEAT (primeira query da sessão, antes do diagnóstico):**
> `select public.registrar_heartbeat('sessao_claude', 'ritual de abertura');`
> **Por que importa:** a auditoria completa do código (`auditoria-claude.yml`) roda
> SEMANAL mas só se ninguém abriu sessão há 7+ dias — ela custa ~R$ 43-59 por execução
> (API cobrada por token), enquanto o ritual aqui roda na assinatura. Este carimbo é o
> que faz o workflow PULAR e não pagar por cima do que já foi checado. Esquecer disso
> não quebra nada (a data do último commit é a rede de segurança), mas numa sessão só
> de diagnóstico, sem commit, é o ÚNICO sinal — e aí a auditoria gasta à toa.

0b. **PENDÊNCIAS ABERTAS — a lista do que está aberto mora no BANCO (03/10):**
   `select * from public.pendencias_abertas();` → P0 primeiro, vencidas no topo de cada prioridade.
   **Pendência nova vai para `pendencias_projeto`, não para o texto do HANDOFF** (o HANDOFF é o histórico do
   PORQUÊ; em 03/10 tinha 35.700 linhas e "pendente" 345 vezes enterrado na narrativa). Fechar exige prova:
   `select * from public.pendencia_fechar(<id>, '<como foi verificado>');` (ou `'descartada'` no 3º argumento).
   ⚠️ O conector MCP do Supabase **trava** em `UPDATE`/`DROP`/`REVOKE` soltos no `execute_sql` — até a PALAVRA no
   texto do SQL basta. Motivo (08/10): o conector **pede confirmação do dono** em comando destrutivo, e a sessão remota
   não exibe o pedido — a chamada espera e cai em 60 s. `apply_migration` NÃO é saída garantida: em 07/10 um `drop
   constraint` passou, em 08/10 um `drop table` travou. `create or replace` passa sempre.
   **Backfill/varredura com estado entre chamadas (pg_net etc.): use o schema fixo `bastidor` (tabela `bastidor.req`,
   filtre por `tarefa`).** NUNCA crie schema/tabela temporária nova: apagá-la exige DROP, que trava e vira tarefa do
   dono (08/10: tmp_galeria, tmp_desc e public._tmp_req_galeria). Função de uma chamada só → `pg_temp`. E não contorne
   a trava em DROP: é a confirmação do dono para o irreversível — peça a ele, com o comando pronto.
   **Backfill pesado COMPETE com o app (08/10):** regex sobre centenas de páginas de 300–700 KB do pg_net + UPDATE em
   massa (que dispara autovacuum) derrubou o painel admin por 20 min ("statement timeout" — `authenticated` tem 8 s).
   Regra: no máx. ~100 páginas por chamada de aplicação, pausa entre lotes, e confira `postgres_logs` por
   "statement timeout" durante o backfill; se aparecer, PARE.
   Prioridade: P0 dinheiro/cliente agora · P1 risco · P2 melhoria · P3 ideia. Responsável: `dono` ou `claude`.

1. **Saúde** (MCP Supabase/Vercel): imóveis ativos e atualizados nas últimas 24h, fila de
   geocode, últimos deploys (`state=READY`?), crons com timeout recente.

   > **1b. O QUE ESTÁ QUEBRADO AGORA — rode SEMPRE, é uma query só e custa zero** (decisão do
   > dono, 08/08). O que custa é a auditoria do Claude; ler o estado do banco não custa nada, e
   > foi assim que apareceram, num dia só: 3 telas com consulta quebrada falhando em silêncio, o
   > KYC que nunca validou ninguém e um selo verde jurídico dado sem consulta. **Nenhum deles
   > tinha aparecido em varredura de código** — só no rastro que deixaram no banco.
   > ```sql
   > -- erros de runtime que o CLIENTE tomou (tabela/coluna inexistente, 400, Failed to fetch)
   > select rota, ocorrencias, left(msg,120) as erro, ultima_em from erros_cliente
   >  where not resolvido and ultima_em > now() - interval '14 days' order by ultima_em desc limit 20;
   > -- incoerências que chegam ao relatório do cliente
   > select tipo, count(*), max(atualizado_em) from relatorio_anomalias where not resolvido group by 1;
   > -- CLIENTE TRAVADO: tentou usar o produto e não saiu nada. É a checagem mais próxima do
   > -- dinheiro que existe aqui, e nasceu em 10/09 de QUATRO defeitos com a mesma assinatura no
   > -- mesmo dia: a tela parecia funcional e estava vazia por dentro, e quem descobria era o
   > -- cliente, clicando. A Neuma (pagante) clicou em "Gerar" 14 vezes em 8 minutos, todas
   > -- recusadas, num lote com endereço/cidade/coordenadas no banco. NENHUM apareceu em
   > -- varredura de código. Verde = vazio. A linha `(sem cobertura)` não é caso: é a função
   > -- avisando que a janela pedida começa antes de o rastro existir (29/08).
   > select * from public.cliente_travou(7);
   > -- chamado DO CLIENTE sem resposta (proativo da IA sem retorno NÃO conta — não é dívida nossa)
   > select c.id, c.titulo, c.criado_em from chamados c where c.status='aberto'
   >   and c.criado_em < now() - interval '3 days'
   >   and exists (select 1 from chamados_mensagens m where m.chamado_id=c.id and m.autor_tipo='cliente');
   > -- KYC: documento que o SERVIDOR não consegue abrir (trava saque). O critério espelha
   > -- `pathDoNossoBucket` em api/validar-selfie.js: path cru é FORMATO VÁLIDO desde 08/08
   > -- (quem assina é o servidor, com a service key) — só é problema o que não casa com
   > -- nenhuma das duas formas. Verde = 0. (O antigo `url not like 'http%'` acusava 8 sadios.)
   > -- `pessoais/<uuid>/...` = documento pessoal anexado pela EQUIPE via api/doc-pessoal.js
   > -- (fluxo de 21-22/09, path cru por desenho). Sem ele, 3 docs sadios acusavam em 23/09.
   > select count(*) from usuario_docs
   >  where url !~ '^https?://' and url !~ '^(pj|pessoais)/[0-9a-f-]{36}/[A-Za-z0-9._-]+$';
   > -- E-MAIL COM ANEXO sem destino (02/12, api/rotear-anexos-cron.js): `triagem`/`erro` = a equipe decide na
   > -- pasta Triagem da caixa; `(sem roteamento)` velho de >1 h = o cron parou. Verde = só gravado/ja_roteado/ruido.
   > select * from public.email_roteamento_resumo();
   > -- CHAMADOS DE DOCUMENTOS (04/12, arena): máquina de estados `chamados_doc_reavaliar` (inbound + 1x/dia no
   > -- avisar-documentos-cron). Verde = as 4 primeiras linhas `ok`; `precisa_dono` = 🔔 no Atendimento, é decisão sua.
   > select * from public.chamados_documentos_saude();
   > -- WHATSAPP OFICIAL (10/12, arena): qualidade do número, reclassificação/rejeição de modelo, falha de envio por
   > -- código, categoria cobrada e PESSOA ESPERANDO HUMANO > 30 min. Verde = qualidade sem rebaixamento, 0 nas
   > -- três contagens de problema e 0 esperando. Vem do webhook (`wa_eventos_conta`); os críticos já dão push ao dono.
   > select * from public.wa_saude();
   > -- fontes no PONTO CEGO do monitor: têm lote ativo e nenhum registro em fonte_saude
   > select fonte, count(*) from imoveis_leilao i where ativo
   >   and not exists (select 1 from fonte_saude s where s.fonte=i.fonte) group by 1 order by 2 desc;
   > -- BRIGHT DATA: o que a cota PAGA comprou nesta semana. As duas colunas NÃO são a mesma coisa
   > -- e essa diferença é o ponto: `requests` = permissão concedida (reserva atômica, ANTES do
   > -- fetch); `sucessos` = chamada que chegou ao fornecedor — é ISSO que o painel cobra. Foi a
   > -- confusão entre as duas que abriu a distância entre o nosso ledger (~2.549 desde 29/06) e os
   > -- ~780 créditos que o painel mostrava. Verde = `sucessos + falhas_rede ≈ requests` e ninguém
   > -- sozinho comendo o total. Duas ressalvas ANTES de gritar: (a) `sucessos` só existe desde
   > -- 11/08 — request anterior à migração aparece sem desfecho, e a semana de 10/08 é a única
   > -- meio-a-meio; (b) `scripts/recon-*.mjs` e `scripts/scraper_vlance.py` chamam a Web Unlocker
   > -- DIRETO, fora deste ledger: rodou recon na semana, o painel cobra mais do que aparece aqui.
   > select p.proposito, p.requests, p.sucessos, p.falhas_rede, r.reserva, r.teto,
   >        (select requests from brightdata_uso u where u.semana = p.semana) as total_semana
   >   from brightdata_uso_proposito p left join brightdata_reserva r on r.proposito = p.proposito
   >  where p.semana = date_trunc('week', now())::date order by p.requests desc;
   > -- E O QUE O FREIO RESPONDERIA AGORA, sem gastar nada (funcao `stable`, criada em 18/08
   > -- justamente porque a unica forma de saber era gastar por ela). Use ESTA para conferir:
   > select proposito, public.brightdata_decisao(450, proposito) as resposta
   >   from brightdata_reserva order by proposito;
   > -- inventário de documentos por leiloeiro (0% = documental sem o que ler). Usa os SELOS
   > -- (tem_edital_doc/tem_matricula_doc = arquivo de verdade, PDF ou Word). Até 05/10 contava só
   > -- link_matricula/anexos e ignorava o edital em link_edital: LUTHERO saía 0% com PDF em 33/36 e
   > -- o LEILAOBRASIL 0% com edital Word em 151/158 (forma nº 10 — a régua media outra coisa).
   > select fonte, count(*) ativos,
   >   round(100.0*count(*) filter (where tem_edital_doc or tem_matricula_doc)/count(*),0) as pct_com_doc,
   >   round(100.0*count(*) filter (where tem_matricula_doc)/count(*),0) as pct_matricula
   >   from imoveis_leilao where ativo and fonte not in ('CEF','caixa') group by 1 having count(*)>=20 order by 3, 2 desc;
   > ```
   > **1b-bis. ERROS DE RUNTIME DO SERVIDOR (Vercel) — custo zero, uma chamada (13/10):**
   > `mcp__Vercel__get_runtime_errors` (projectId `prj_E0tUYhPJN9IteuNI8spS0CEgZuxo`, teamId
   > `team_NX93pzFY6eXbk8CWxjjilEle`, `since: "24h"`). Agrupa o que as funções LOGARAM com erro. Foi
   > assim que apareceu, em 13/10, que **toda leitura de texto de PDF falhava em produção desde
   > 22/09** (worker do pdf.js fora do pacote): o banco não acusava nada porque os outros pontos
   > engoliam o erro e caíam na leitura por IA. Leia o motivo de cada grupo; ruído conhecido
   > (`DEP0169 url.parse`, `sem cota Bright Data`) não é achado. E o Sentry só cobre o NAVEGADOR —
   > o filtro "browser-extensions" foi desligado em 13/10 (#201, conferido em 22/10 por `find_dropped_events`). Erro do
   > navegador entra por UM caminho só: `utils/reportarErro.js` filtra extensão/terceiro e chama `capturarNoSentry`
   > (os ouvintes globais do próprio SDK ficam desligados em `utils/sentry.js`).
   > **Duas checagens automáticas convivem, e elas NÃO são a mesma coisa:**
   > `/api/health-check` (2×/dia, **custo zero** — não usa IA; só manda e-mail quando há
   > problema) **continua ligado e deve continuar**. A auditoria do Claude
   > (`auditoria-claude.yml`, ~R$ 43-59) é a que só roda com 7+ dias sem sessão.

   > **1c. CLIENTE 360 · MARKETING · SAÚDE · PROCESSO · DIAGNÓSTICO — as telas do negócio**
   > (pedido do dono, 14/08; ampliado em 15/08 e 31/08). Custo zero, mesma regra do 1b: ler o
   > banco não custa nada. Todas respondem perguntas que nenhuma varredura de código responde —
   > *o cliente está sendo servido? o dinheiro do anúncio está virando gente? o que roda sozinho
   > ainda roda? onde o processo para? o diagnóstico ainda separa um imóvel do outro?*
   >
   > **(a) CLIENTE 360 — o cliente está recebendo o que pagou?**
   > ```sql
   > -- painel agregado (é o que a tela /cliente-360 consome): planos, relatórios, falhas, funil
   > select public.admin_360_estatisticas();
   > ```
   > Verde = `clientes_com_erro: 0` **e** `relatorios_falha_24h: 0`. `relatorios_falha_7d` alto
   > com `falhas_recentes` repetindo o MESMO motivo é sintoma de fonte/gate quebrado, não de
   > azar. Olhe também `por_plano` × `relatorios`: **pagante que não gerou nada é churn em
   > formação** — mais barato ver aqui do que na fatura. E `sem_perfil` (triagem não respondida)
   > é o que faz o e-mail de oportunidade sair genérico.
   > ```sql
   > -- pagante sem entrega: assinou e não gerou UM relatório em 14 dias. CONTAS DE TESTE ficam de fora
   > -- (`app_config.contas_teste`): o Fred (assessorado, 32273ff4) é a conta que a IA usa para simular
   > -- o acesso de cliente — sem pagamento/aceite/caso de propósito (dono, 23/10). Não é pagante nem churn.
   > select p.id, p.role, p.created_at::date assinou
   >   from perfis p
   >  where p.role in ('top2','assessorado','clube') and p.ativo
   >    and p.id::text not in (select e->>'id' from app_config, jsonb_array_elements(value::jsonb) e where key = 'contas_teste')
   >    and not exists (select 1 from analises_mercado a where a.user_id=p.id and a.created_at > now()-interval '14 days')
   >    -- 28/11: atendido por CASO (assessoria) ou que entrou no app também está sendo servido (a Onx, ativa, saía como churn)
   >    and not exists (select 1 from casos c where c.cliente_id=p.id and c.updated_at > now()-interval '14 days')
   >    and not exists (select 1 from auth.users u where u.id=p.id and u.last_sign_in_at > now()-interval '14 days')
   >  order by 3;
   > ```
   >
   > **(b) MARKETING — o que a verba comprou, e quanto disso chegou aqui**
   > ```sql
   > -- gasto × cliques × conversões (a ingestão roda ~10h50 UTC e traz o dia ANTERIOR:
   > -- antes disso, "último dia = anteontem" é normal, não atraso)
   > select data, canal, gasto, cliques, conversoes from marketing_metricas_dia
   >  where data > current_date - 14 order by data desc;
   > -- A Meta só devolve dia COM veiculação: último dia parado = campanha encerrada OU ingestão parada.
   > -- Quem separa os dois é o carimbo do cron (23/10 — confundi os dois na abertura desse dia):
   > select ultimo_em, detalhe from sistema_heartbeat where chave = 'meta_insights';
   > -- O CRUZAMENTO QUE IMPORTA: clique PAGO (painel do Google) × visita que o nosso
   > -- rastreador registrou. Em 14/08: 214 cliques em 14 dias × 19 visitas com gclid.
   > -- Um número sozinho parece saudável; é a razão entre os dois que denuncia perda.
   > select (select sum(cliques) from marketing_metricas_dia where data > current_date-14) as cliques_pagos,
   >        count(*) filter (where gclid is not null or gbraid is not null or wbraid is not null) as visitas_com_gclid,
   >        count(*) filter (where utm_term is not null) as com_utm_term,  -- 0 = pendência A do dono
   >        count(*) as visitas_14d
   >   from visita_origem where primeira_em > now() - interval '14 days';
   > -- fecha o funil: o cadastro sabe de onde veio? (perfis.mkt_* é gravado no cadastro)
   > select coalesce(mkt_utm_source, case when mkt_gclid is not null then '(gclid sem utm)' else '(sem origem)' end) origem,
   >        count(*) cadastros from perfis where created_at > now() - interval '30 days' group by 1 order by 2 desc;
   > ```
   > **Não confunda as três contagens**: `marketing_metricas_dia` é o que o Google COBRA;
   > `visita_origem` é primeiro-toque por dispositivo (não conta revisita); `perfis.mkt_*` é
   > cadastro atribuído. Elas caem naturalmente nessa ordem — o que se vigia é o TAMANHO da
   > queda, não o fato de haver queda.
   >
   > **(c) SAÚDE DO SISTEMA — o que roda sozinho ainda roda?**
   > ```sql
   > -- o health-check já rodou por nós 2×/dia; leia o veredito em vez de refazer o trabalho
   > select executado_em, resumo, jsonb_agg(i) filter (where i->>'status' <> 'ok') as nao_ok
   >   from health_check_logs, lateral jsonb_array_elements(itens) i
   >  where executado_em > now() - interval '36 hours' group by 1,2 order by 1 desc limit 2;
   > -- invariantes de dado (alerta = acima do limite) + backup off-region
   > select * from public.qa_invariantes() where status <> 'ok';
   > select executado_em, ok, arquivos_total, arquivos_novos, arquivos_iguais, falhas
   >   from backup_execucoes order by executado_em desc limit 5;
   > ```
   > **Como ler o backup — a armadilha é `arquivos_iguais = 0`.** O job copia até 1.000 arquivos
   > por rodada. Enquanto ele TERMINA a varredura, `arquivos_iguais` vem alto (achou o que já
   > estava lá). Quando bate no teto de 1.000 com `iguais = 0`, ele nem chegou aos antigos:
   > está **atrás do crescimento diário**, e a distância aumenta todo dia. `ok: false` com
   > `falhas: 0` é exatamente isso — nada falhou, só não coube. Foi o estado encontrado em
   > 14/08 (3 dias seguidos no teto), e o backup off-region é a única defesa contra perda
   > definitiva de arquivo de cliente.
   >
   > **(d) O PROCESSO ESTÁ ÁGIL? — `select * from public.tempo_processo();`** (pedido do dono,
   > 15/08). Custo zero. Separa **dois relógios que aqui são opostos**: o da MÁQUINA (geração
   > de relatório: mediana 0,3 h) e o HUMANO (é onde tudo para). Somar os dois produz a média
   > que não descreve ninguém.
   >
   > ⚠️ **A armadilha que essa função existe para evitar, e que quase virou relatório:** medir
   > "primeira resposta em chamado" como *qualquer mensagem que não seja do cliente* deu
   > **0,0 h de mediana, 22 de 22 respondidos** — agilidade excelente e falsa. Das 34 mensagens
   > de chamado no sistema, **33 são `autor_tipo='ia'`** (saudação proativa, disparada no mesmo
   > segundo) e 1 é do cliente: **nunca houve uma resposta humana**. E `status='finalizado'`
   > **não pode filtrar** a conta — o único chamado em que um cliente escreveu foi encerrado 9
   > dias depois sem ninguém responder; filtrar por status apaga justamente o caso pior.
   > **Fechar não é responder, e bot não é SLA.**
   >
   > **(e) O DIAGNÓSTICO AINDA DISCRIMINA? — `select * from public.documental_distribuicao();`**
   > (31/08). Custo zero. Cruza os dois eixos do documental: **risco** (o que a documentação
   > prova) × **confiança** (quanto do necessário foi lido). Verde = `OK: esta discriminando`.
   >
   > **Por que existe:** os dois eixos nasceram separados porque **19 de 19 relatórios saíam
   > "amarelo"** — duas travas no código fechavam as duas saídas (vermelho exigia bloqueante, e
   > havia 0 em 177 riscos; verde era rebaixado por risco não confirmado, e 55% dos riscos vinham
   > `constaNaDoc: false`). Consertar a régua **não prova que ela voltou a medir**: se os próximos
   > saírem todos `amarelo · confiança alta`, a discriminação continua travada, só que num ponto
   > diferente — e aí o suspeito passa a ser o teto de confiança do servidor, não mais as travas
   > de risco. Sem esta consulta, isso é invisível: cada relatório, sozinho, parece plausível.
   >
   > **Duas leituras que enganam se você não souber:**
   > - **`AMOSTRA INSUFICIENTE (min. 5)` não é defeito, é a função dizendo que não sabe.** Ela
   >   se recusa a dar veredito abaixo de 5 porque a primeira versão, com n=1, imprimiu
   >   `TRAVADO: uma saída só — não classifica`: plausível e errado, já que **um relatório só
   >   pode ocupar uma célula**. O número media "quantos relatórios existem" e reportava com o
   >   nome de "quanto a régua discrimina" — a **forma #10** cometida dentro do próprio
   >   instrumento de verificação.
   > - **Só a régua VIGENTE entra no veredito (02/10).** A régua de 01/10 (risco pelo servidor +
   >   trava de liberação) grava `reguaVersao: 2`. Relatório de 31/08–01/10 aparece como `REGUA 1`
   >   e liberação bloqueada como `TRAVA`, ambos fora da conta. Antes disso a função contava a régua
   >   de 31/08 como amostra da atual e imprimiu `SATURANDO` sobre ZERO relatórios da régua nova —
   >   a forma nº 10 de novo. Ao trocar a régua outra vez: suba o `reguaVersao` e o filtro junto.
   > - **A linha `LEGADO` fica fora da conta de propósito.** Relatório anterior a 31/08 tem
   >   `confianca` nula; contá-lo inventaria uma distribuição que nunca existiu — e como os
   >   legados são todos "amarelo", enviesaria o veredito **na direção exata do defeito que se
   >   está medindo**.
   >
   > No `detalhe` de cada célula: `riscos` alto com `confirmados` baixo é sintoma de **acervo
   > documental fraco** (a confiança deveria estar caindo), não de imóvel arriscado.
2. **Captura — bug bounty dos leiloeiros (AUTO-APRENDIDO)**: o monitor APRENDE o "normal" de
   cada leiloeiro do próprio histórico (`fonte_baseline_aprendida()` = mín. dos runs saudáveis
   × 0,65) e alerta quando o último scrape cai abaixo — **auto-calibra os ATUAIS e ONBOARDA os
   FUTUROS, sem hardcode** (NÃO recalibre pisos de acervo na mão; deixe o histórico aprender).
   O `monitor-fontes-cron` faz isso todo dia (Seção C3) + grava o snapshot em `fonte_metricas_hist`.
   Cheque rápido no início:
   ```sql
   select * from public.fonte_regressao_pendente();
   ```
   > **`fonte_regressao_pendente()` (02/10) = a suspeita MENOS o que já tem diagnóstico.** Fonte
   > com explicação gravada em `fonte_regressao_explicada` sai da lista e vira UMA linha
   > `(explicadas)` com o porquê — só para o MESMO motivo e por no máx. 30 dias; mudou o motivo ou
   > venceu, volta sozinha. Investigou e é conhecido? **Grave a explicação em vez de reinvestigar na
   > próxima sessão**: `insert into fonte_regressao_explicada (fonte, motivo, explicacao, explicado_ate)
   > values (...) on conflict (fonte) do update set motivo=excluded.motivo, explicacao=excluded.explicacao,
   > explicado_em=now(), explicado_ate=excluded.explicado_ate;`. A verdade crua continua em
   > `fonte_regressao_suspeita()`.

   > **Explicação AUTOMÁTICA (17/11):** o `monitor-fontes-cron` roda `fonte_explicar_automatico()` todo dia: fonte com
   > as 3 últimas medições falhando por ACESSO (403/5xx, desafio, timeout, certificado, firecrawl-5xx) ou vazias com o
   > scraper AFIRMANDO "site sem imóvel/veículo em aberto" ganha explicação `[auto]` de 7 dias (renovada enquanto a prova
   > durar). Nunca sobrescreve explicação manual vigente. "Respondeu 200 e enumerou 0" NÃO entra (pode ser parser).
   > O e-mail diário de fontes vem em 3 baldes (`api/_baldes-fontes.js`): **agir** · **fora do ar** · **sem lote**
   > (informativo, não dispara e-mail sozinho).

   > **Mesmo desenho para os INVARIANTES de lote (04/10):** caso investigado e aceito de propósito (ex.: lote
   > sem cidade porque inventar seria pior) vai para `qa_invariante_explicada (chave, imovel_id, explicacao,
   > explicado_ate)` e sai da conta por 30 dias. Hoje só `estado_fora_do_padrao` lê a tabela; ao estender a
   > outro invariante, ponha o mesmo `not exists` no corpo dele. Sem isso, piso fixo de casos aceitos esconde o novo.

   → só a linha `(explicadas)`, ou vazio = íntegro. **Cada linha diz o `motivo` por extenso** — e os três pedem ações
   diferentes, então leia o motivo antes de agir:
   - **`zerou`** — a fonte parou de trazer lote. Zero não é oscilação: é o achado mais duro
     da lista, mesmo em leiloeiro pequeno.
   - **`regressao`** — volume abaixo do piso aprendido. Só aqui `faltando` tem sentido (é o
     tamanho do buraco depois de descontar expiração legítima); nos outros vem **nulo de
     propósito**, porque ali o número sairia plausível e mediria outra coisa (forma nº 10).
   - **`medicao_velha`** — não houve medição real recente (> `horas_sem_medir`, teto 108 h =
     o `MAX_IDADE_H` do `monitor-fontes-cron.js`). **Não é "está tudo bem", é "não consigo
     verificar"** — e vale ainda mais quando o teto do Bright Data está saturado, porque aí
     a última medição real recua um dia a cada dia sem nada mudar na tela.

   > ⚠️ **Reescrita em 29/08 porque ela enxergava 22 de 32 fontes e chamava isso de íntegro.**
   > Dois pontos cegos, os dois devolvendo silêncio: (a) o gate `mediana >= 20` do
   > `tem_baseline` excluía **10 fontes PARA SEMPRE** — leiloeiro pequeno era invisível por
   > ser pequeno, não por estar são (escondia VEGAS com 2 lotes contra mediana 15, e as duas
   > fontes PAGAS RJLEILOES e VENDASGOV); (b) **não havia checagem de idade** — EMILIOMATOS
   > respondia "sem regressão" a partir de leitura de 9 dias antes. O porte agora é critério
   > por ramo, não porteira de entrada, e "não consegui verificar" virou uma LINHA em vez de
   > um vazio — o mesmo princípio que o `verificar:schema` já aplica ao reprovar quando não
   > consegue checar.

   > ⚠️ **Era uma CONSULTA solta aqui até 27/08, e ela errava nos DOIS sentidos.** Trocada por
   > função porque consulta em documento não é testada e envelhece calada.
   > **Falso positivo:** acusou o LEILOFY com 12 lotes contra piso 37 — mas os 51 que saíram
   > em 25/08 tinham todos `data_leilao = 25/08`. O leilão ACONTECEU, a limpeza horária fez o
   > trabalho dela, e o acervo esvaziou como devia. Parser intacto; "consertar" parser são é o
   > pior desfecho possível de um alarme.
   > **Falso negativo, no mesmo instante:** o CALIL (9 lotes contra piso 18) estava invisível,
   > porque a última LINHA dele era `sem_cota` e a consulta olhava a última linha — uma fonte
   > podia se esconder atrás do freio de orçamento indefinidamente.
   > A função corrige os dois: desconta expiração legítima recente e avalia a última
   > **medição** (`status <> 'sem_cota'`), não a última linha. É a **terceira vez** que o
   > instrumento é o errado nesta base (17/08, 18/08 e agora) e a assinatura é sempre a
   > mesma: algo que NÃO é medição da fonte comparado contra o piso da fonte.
   > ⚠️ **O filtro de `sem_cota` é o conserto de 18/08, e a versão sem ele acusa fonte sadia.**
   > Quando o teto semanal do Bright Data recusa, a coleta NÃO É TENTADA e a linha entra com
   > `total = 0` e `status = 'sem_cota'` — o motivo diz por extenso *"decisão de orçamento, não
   > regressão da fonte"*. Comparar esse zero contra o piso aprendido é entregar o **freio de
   > custo como se fosse medição da fonte** (a forma #5 da lista lá em cima), e manda consertar
   > parser que está intacto: em 18/08 acusou CALIL, VEGAS e GESTAOLEILOES com os três acervos
   > íntegros (95 · 21 · 130 lotes). `monitor-fontes-cron.js` sempre soube distinguir — trata
   > `sem_cota` como categoria própria e não empilha o alerta de baseline; era **esta consulta**
   > que não sabia. Zero com `status = 'falhou'` continua sendo alarme de verdade.
   
   Rode a **OFENSIVA de
   captura** (recon da estrutura VIVA do site × premissas do scraper — como o recon que achou a
   regressão do BIASI: dedup global + `?pagina` desconhecido) quando: uma fonte regredir, um
   leiloeiro NOVO for integrado, ou houver suspeita de mudança estrutural. Depois, atualize
   `leiloeiro_conhecimento` + `docs/BASELINE_CAPTURA_LEILOEIROS.md`. A Rotina mensal
   **"Bug bounty dos leiloeiros"** já faz essa ofensiva sozinha e notifica o dono.
2b. **REGRAS DE NEGÓCIO — a regra que o planejamento cita é a que o código aplica?**
   `select public.auditoria_regras_negocio();` → `0 crítico` = íntegro. **Por que existe
   (08/08):** a regra do dono "Explorador indica, mas só saca sendo pagante" estava escrita
   no comentário de `api/saque.js`, tinha até uma função (`podeReceber`) — e não bloqueava
   NINGUÉM: a tela decidia por um caminho e o banco por outro. Planejamento inteiro em cima
   de uma regra que não existia. Agora as regras vivem em `regra_negocio` (dado, não
   comentário) e esta auditoria acusa (a) regra ativa que nenhuma função aplica e (b) função
   de dinheiro que parou de delegar ao avaliador único. **Ao criar regra nova de negócio:
   grave em `regra_negocio` com `aplicada_por` preenchido — senão a auditoria acusa, que é
   exatamente o ponto.** Para ver as regras vigentes (é a fonte para planejar):
   `select chave, valor, descricao from regra_negocio where ativo order by chave;`
3. **Segurança — postura**: rode `select public.auditoria_seguranca();` (ou leia a última
   linha de `seguranca_auditoria`). `0 crítico / 0 atenção` = íntegro; qualquer achado =
   investigar e corrigir ANTES de seguir. Este auditor cobre AUTOMATICAMENTE qualquer
   objeto novo de banco (tabela com PII sem RLS, função SECURITY DEFINER exposta a anon,
   bucket sensível público, política ampla no bucket `documentos`, trigger anti-escalação
   sumindo) — **não precisa lembrar de incluir nada**.
4. **Segurança — ofensiva** (quando houve mudança substancial): se desde a última auditoria
   entraram rotas novas OU mudanças em pagamento/webhook/RLS/upload/tokens, rode os 3 agentes
   ofensivos (verificação+lacunas · auth/tokens/contratos/KYC/convites · injeção/SSRF/XSS) e
   só considere "seguro" depois. Lógica de NEGÓCIO nova NÃO é coberta pelo item 3 — exige isto.
5. **Escala (rumo a 10 mil usuários)**: relembre os gaps pendentes do HANDOFF (índices,
   chunking de crons, quotas) e sinalize o que precisa antes de crescer.
6. **Bug bounty do CÓDIGO (multi-agente) — cada botão e função, do pré-login ao backend**:
   ao ler o HANDOFF, rode uma varredura com vários agentes em paralelo procurando bugs de
   COMPORTAMENTO/lógica (não só segurança), por camada: (a) pré-login (cadastro, login,
   recuperação de senha, e-mails de verificação); (b) cada tela/botão logado (gera relatório,
   sinaliza arremate/revenda, uploads, Índice, planos/checkout); (c) cada endpoint `api/`
   (auth, RLS, tratamento de erro, cotas, webhooks, idempotência). PADRÕES-ALVO já conhecidos:
   **erro de API silenciado** (`fetch/anthropicFetch` → `.json()` SEM checar `.ok` → resultado
   falso-vazio — causa-raiz do "relatório vazio"; corrigido em gerar-analise/documental/laudo,
   varrer novos); **botão/ação sem gate** (ex.: "Arrematei" aparecia sem os 3 relatórios
   prontos); **cron/e-mail sem dedup ou sem excluir contas internas** (retenção nudava o admin);
   **cobrança de cota em fluxo que falhou**. Cada achado: confirmar (repro/queries), corrigir na
   raiz, e registrar no HANDOFF. A intenção do dono: essa varredura é ROTINA de abertura, não
   pontual.

## 🚨 A PERGUNTA DE REVISÃO (10/08) — "este vazio é resposta, ou é falha que não sabe que falhou?"

> A varredura de 10/08 achou 28 bugs e **seis eram o mesmo defeito com roupas diferentes**:
> *resposta de erro entregue como conteúdo válido*. Extrato carimbando `completo: true` sobre um
> 403 · proximidades gravando "nenhum ponto de interesse" para 51% do acervo · lixeira dizendo
> que apagou o que a RLS não deixou · assinante rebaixado a explorador por um 500 transitório.
> **Nenhum apareceu em varredura de código anterior** — todos são código que PARECE certo.
> Ao revisar ou escrever qualquer leitura externa, faça a pergunta do título.

**As quatro formas que já morderam esta base — decore:**
1. **`.ok` checado não basta.** O Overpass devolve erro de runtime em **HTTP 200 com `remark`**
   no corpo. API que erra dentro de um 200 existe; procure o campo de erro do fornecedor.
2. **`{data, error}` do postgrest-js.** Ele **não lança** em não-2xx. `const { data } = await …`
   funde "não achou" com "não consegui ler".
3. **RLS que filtra linhas NÃO é erro.** `delete`/`update` que não alcança nada devolve
   `error: null`. Só `.select()` prova o que mudou.
4. **`null` como "acabou".** Helper que devolve `null` em falha, dentro de um laço de paginação,
   vira "fim das páginas" — e o total sai completo e errado.
5. **O FREIO DE CUSTO entregue como conteúdo (11/08).** Quando o teto de gasto recusa a chamada,
   o helper devolve a MESMA coisa que devolveria num erro de rede — e o chamador entende "a fonte
   não tem nada". O teto do Bright Data ficou **saturado 4 semanas seguidas** e o scraper do RJ
   saía com **exit 0 em 0,6 segundos**, check verde, acervo congelado há 12 dias. Se a sua função
   pode dizer "não" por decisão de ORÇAMENTO, ela tem que dizer **qual** não (`e.semCota`), e um
   coletor jamais pode carimbar sucesso sem ter gravado (`coleta_cliente_concluir` exige prova).

**Corolário do dia:** quando a operação for paralela e competitiva (`Promise.any` entre
espelhos), a corrida **premia o mais rápido — e quem desiste na hora é o mais rápido de todos**.
Falha tem que LANÇAR dentro do competidor, senão a otimização de latência passa a preferir o erro.

**6. A COLUNA DE DATA NÃO É A MESMA EM TODAS AS TABELAS (11/08).** `chamados`, `sdr_leads`,
`atividade_log` e a maioria das antigas usam `criado_em`; `casos`, `comissoes`, `solicitacoes`,
`perfis`, `relatorios` e as nascidas depois usam `created_at`. Filtrar/ordenar pela errada dá
**400 do PostgREST**, e o `{ data }` sem `error` transforma isso em lista vazia: a fila da equipe
apareceu SEM NENHUMA solicitação, e o painel de produtividade contou zero comissão para todo
mundo. Escrever as consultas juntas num `Promise.all` faz a inconsistência sumir da vista — foi
exatamente assim que passou. **Ao escrever consulta nova, confira a coluna no schema**, e para
varrer o acervo compare código × `information_schema` (ache todos os `from('tabela')` e valide as
colunas de data usadas). Achados de 11/08 por esse método: `Admin.jsx` (2 telas) e `Caso.jsx` —
esta última era a consulta de RESGATE do `/caso`, ou seja, o conserto tinha o defeito que veio
consertar.

**7. A MIGRAÇÃO ESCRITA NÃO É A MIGRAÇÃO APLICADA (12/08).** Três defeitos do mesmo dia tinham
essa causa única: **código correto cujo banco nunca recebeu o objeto**. `solicitacoes.reuniao_em`
(nunca criada) fazia o `update` do Admin dar 400 sem ninguém checar `error` — e o sistema seguia,
criava a sala no Daily.co e mandava ao **cliente** um e-mail dizendo que a reunião estava marcada,
com o banco sem registro nenhum. `onr_protocolos` tinha o `.sql` no repo desde 10/08 e nunca foi
aplicado: `/registro-imovel` abria vazia, com cara de funcionando. `proxy_uso` nunca existiu, e o
limitador de custo que dependia dela respondia "pode gastar" para sempre. **Nenhum aparece em
revisão de código, lint ou teste de front — o código está certo; o que falta está no banco.**

**7b. E A DIREÇÃO CONTRÁRIA (12/08, tarde).** `admin_metricas_negocio()` em produção tinha a chave
`pct_dom_venda`; **nenhuma migração do repositório tinha** — foi aplicada direto no banco e nunca
voltou. Recriar o banco a partir de `supabase/migrations/` faria a chave sumir e o card imprimir
**"0% venda"** com cara de resposta. `verificar:schema` NÃO pega isto (a função existe nos dois
lados; só o corpo divergiu) e não há trava barata que pegue. Regra manual, então: **mudou função no
banco, escreva a migração no mesmo commit.**

**8. CONTAR NÃO-NULOS NÃO É VALIDAR (12/08).** A ingestão do IBGE gravou `ok=true`, 5.570 linhas e
`rotulos_ignorados: []` durante 9 dias trazendo **1 de 4 colunas** — *o que não é PEDIDO nunca
chega para ser ignorado*, então a lista de descartados sai vazia justamente quando mais falta
coisa. As outras três causas do mesmo dia deram número **plausível e errado**: separador decimal
(São Paulo com 1.521.202 km²), rótulo ambíguo (São Paulo com 265 domicílios) e **dois rótulos
distintos gravando na MESMA coluna** (`nascimentos = 100` no Brasil inteiro, porque o percentual
sobrescrevia a contagem — e o detector de ambiguidade não pegou, ele compara colunas, não
rótulos). **Ao ingerir fonte externa, valide contra o número que a fonte PUBLICA**, num caso que
você conhece de cabeça. Contagem de preenchidos teria passado nos quatro.

**9. TRUNCAR CADA TABELA POR CONTA PRÓPRIA E DEPOIS CRUZAR (12/08).** `AnalisesContext` lia
`analises_mercado`, `analises_documental` e `analises_laudo` com `.limit(12)` **cada uma,
ordenada pelo seu próprio `updated_at`**. Os cortes caem em datas diferentes: imóvel com
documental recente e mercadológico antigo aparecia na lista do cliente **sem o relatório de
mercado, que estava no banco o tempo todo** — e abrir a análise dizia "não gerado", com um
clique em Gerar reprocessando IA à toa. Regra: **janela de cache não é janela de dados.** Se
várias leituras vão ser CRUZADAS por uma chave, ou elas vêm de uma consulta só (RPC no
servidor), ou nenhuma delas pode ter `.limit`. A trava `mesma-janela-em-tabelas-diferentes`
pega o sintoma escrito — o MESMO literal de `.limit()` repetido sobre tabelas diferentes.

**9b. E A RETENÇÃO PRECISA APAGAR PELA MESMA UNIDADE QUE O CLIENTE ENXERGA.** No mesmo dia,
`limpar_analises_orfas` expirava POR TABELA, cada linha com a sua `data_leilao` — e como a data
vem preenchida na mercadológica e nula na documental, **o mercadológico vencia sozinho**: meia
análise, com cara de relatório que sumiu. Pior, o branch por leilão exigia `data_leilao` na
PRÓPRIA linha, então quem não tinha data nunca expirava mesmo com o acervo sabendo da praça.
Três invariantes novos em `qa_invariantes()` vigiam isso no rastro do banco:
`analise_sem_mercadologico`, `laudo_sem_base` e `analise_vencida_nao_limpa` (este último é o
que grita se a retenção parar de funcionar — um DELETE que não apaga não dá erro).

**10. O INSTRUMENTO MEDE UMA COISA E REPORTA COM O NOME DE OUTRA (29/08).** As nove formas
acima descrevem *ausência entregue como resposta*. Esta é a irmã que engana quem está
investigando: o número existe, é plausível, e descreve outra coisa. **Quatro instâncias numa
sessão só**, todas encontradas por MEDIR o resultado em vez de ler o código:

- a triagem de leiloeiros gravava em `status_http` o status do **último caminho que eu chutei**
  (`/lotes/imovel`) e não o da home — 34 sites apareceram como "404" com a home respondendo 200;
- o cruzamento do acervo com a lista da JUCEMG comparou **nomes de fonte**, e escondeu 7
  leiloeiros que já coletavam como *tenants* de fontes multi-tenant (ao cruzar com lista externa,
  **compare os tenants**, não a chave da fonte);
- o validador imprimiu **"23 de 23 requisições evitadas"** com **zero** documentos lidos;
- `catch { continue; }` transformou "chamei a classe `PDFParse` sem `new`" em "PDF escaneado",
  e a medição saiu **23 de 23 sem camada de texto** — perfeitamente plausível, completamente
  errada.

Já havia três ocorrências anteriores sem nome (17/08, 18/08 e 27/08 — todas comparando algo que
NÃO era medição da fonte contra o piso da fonte). **A pergunta que pega:** *este número mede
exatamente o que o nome dele diz, ou mede o que foi mais fácil de coletar?* E o antídoto que
funcionou nas quatro: **rodar em seco sobre dado real antes de gravar** — nenhuma delas apareceria
em revisão de código.

## 📱 Trabalhar sem o PC ligado (30/11)

Duas filas no banco, ambas só do servidor (RLS sem política). Qualquer sessão com o conector Supabase — inclusive na
nuvem — pede por SQL:
- **Relatório sem clique:** `insert into relatorio_pedidos (imovel_id, tipo, para_user_id) values ('<uuid do lote>', 'mercado'|'documental'|'ambos', '<perfil>');`
  → `/api/relatorio-fila-cron` (5 em 5 min) gera pelos mesmos geradores da tela e só conclui com o relatório gravado.
  **Não consome cota de ninguém** (os geradores pulam a cota quando chamados pelo cron — conferido em 04/12; o texto antigo dizia "a cota é de quem recebe"). Acompanhe em `select * from relatorio_pedidos order by id desc;`.
- **Leitura única dos documentos (23/12):** o mercadológico dispara `/api/ler-documentos`, que lê matrícula, edital, regras e anexos na íntegra e
  guarda em `documento_leituras` (por conteúdo do arquivo); o documental reaproveita e faz só o jurídico. Só leitura COMPLETA substitui o PDF, e em matrícula, edital e regras só a do Sonnet (25/12: o mercadológico lê edital e anexos no Haiku).
  Sem clique: `insert into leitura_pedidos (imovel_id) values ('<uuid>');`. Teto de US$ 10/dia (`LEITURA_DOCS_TETO_USD_DIA`). Mudou o
  formato ou a régua? Suba `VERSAO_LEITURA` em `api/_apontamentos.js`. Mínimo do documental: edital + matrícula, ou edital + regras de venda.
- **Tarefa no celular (Termux, 5 em 5 min):** `insert into celular_tarefas (comando, args) values ('status', '{}');`
  Comandos aceitos = LISTA fechada em `scripts/celular-tarefas.mjs` (status · atualizar · processos · log-busca {padrao} · parar-runner · cef-datas {limite} · runner {so} · teste {nome} ·
  coleta-seco {fonte, max} · backfill-local {limite, aplicar} · deps-python · reapurar-tenants {aplicar}). O celular tem Chromium (TUR) e coleta
  GESTAO, RJ, PECINI, SUBLIME, HASTA, LEILOESRN, SOLEON (+veículos), ARNALDO, GLOBO, LEJE, BAYIT, DEGRAU, VLANCE e a Leiloar (lista em `scripts/runner-celular.sh`); PW, VENDASGOV, SUPERBID e o radar seguem no PC. Pulso: heartbeat `celular_vivo`. Comando novo: edite a LISTA, commit, peça `atualizar`. Resultado em `saida`.
- Depois de reiniciar, o celular só volta a rodar quando o Termux for ABERTO uma vez (sem Termux:Boot — versão Play).

## 🧠 Instrução do dono sobre como a IA conversa = linha em `ia_diretrizes` (dono, 22/12)

O aprendizado da IA do WhatsApp mora em `ia_diretrizes` (uma regra por linha; `api/_ia-diretrizes.js`). As `ativa`
entram em toda resposta da IA e no prompt do supervisor (`whatsapp-sdr-aprendizado-cron`), que a cada rodada **propõe**
lições novas (`proposta`, o dono ativa no Admin → Qualidade) e **audita** cada ativa nas conversas (`ultima_auditoria`:
descumprida em N de M). Quando o dono der uma instrução sobre argumentação/atendimento da IA numa sessão, **grave a
regra** (além de qualquer ajuste de código):
`insert into ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em) values ('<tema>', '<regra em 1-3 frases>', 'Dono, dd/mm: <caso>', 'dono', 'ativa', 1, now());`
Temas: qualificacao · pagamento · oferta · preco · imoveis · evento · tom · conversa.
**Onde mora cada coisa (22/12):** regra fixa de abordagem (entender desejo/emoção/intenção antes de oferecer, escada de
oferta, avatares, objeções) = `api/chat-suporte.js`; instrução do dono e lição aprovada = `ia_diretrizes`; **quem PAGOU
depois de conversar = `ia_casos_referencia`** (o supervisor grava até 3 por dia com desejo, emoção, intenção, objeções,
gatilho e momento da oferta, e compara as conversas da semana com eles; a IA que conversa não vê os casos, só as diretrizes). Regra que muda outra: arquive a
antiga (`status='arquivada'`). Para ver se as regras pegaram:
`select id, origem, left(regra,80), ultima_auditoria from ia_diretrizes where status='ativa' order by (ultima_auditoria->>'violadas')::int desc nulls last;`

## 💳 Ferramentas com franquia grátis — NÃO gerar custo novo (dono, 22/10)

**Regra:** nada de custo novo de uso. Toda ferramenta com franquia tem freio que lê o consumo REAL e,
quando não consegue ler, **não gasta** (falha fechada). O que parar por franquia volta sozinho quando
ela renova — ninguém precisa religar.

| Ferramenta | Franquia | Freio | Onde ver |
|---|---|---|---|
| Firecrawl | **plano pago desde 24/10: 5.000 créditos/mês por US$ 20** (dono; o grátis de 1.000 esgotou em 24/10) | `fetch-firecrawl.mjs` lê `GET /v2/team/credit-usage` e usa só a fatia da semana; reserva 100 (veículos MGL: 400, último da fila) | `uso_integracoes` provedor `firecrawl` / painel Custos & Uso |
| Google Geocoding | 10.000/mês | `_geo.js` para em 9.900; contador ilegível = não chama (até 22/10 lia como 0 e liberava) | `uso_integracoes` `google_geocode` |
| Bright Data | teto semanal pago (`BRIGHTDATA_MAX_REQ_SEMANA`) | ledger `brightdata_uso` + `brightdata_decisao()` | item 1b |
| Gemini / Resend / LocationIQ | grátis por dia/mês | painel Custos & Uso | `uso_integracoes` |

**Na SESSÃO do Claude:** o conector Firecrawl sai do MESMO saldo do coletor (scrape = 1 crédito,
formato `query` = 5, a busca do Firecrawl também cobra). Ordem obrigatória: `pagina_pedir`/`json_pedir`
(pg_net, grátis — inclusive com `?apikey=` em PostgREST de terceiros) → WebFetch → só então Firecrawl,
e só para a fila abaixo. Antes de gastar, confira o saldo:
`select dia, requests, unidades from uso_integracoes where provedor='firecrawl' order by dia desc limit 8;`

**Fila do que vale crédito Firecrawl (usar quando sobrar no período, nesta ordem):**
1. Fonte que REGREDIU atrás de Cloudflare e que o pg_net não abre (ofensiva de captura, item 2).
2. Validar ao vivo `PESTANA_VEICULOS` (publicado sem validação em 21/10 — o conector caiu na API v2).
3. Emílio Matos: conferir se os ~86 veículos já vêm pelo portal SUPERBID antes de coletar (#282).
4. Recon das fontes pequenas restantes de veículo (Sublime, Uberlândia, Hasta, Leilotech/Topo).

## 🏛️ Conciliação e contabilidade são da HOLDING (dono, 22/12)

Desde a competência **2026-11**, conciliação bancária, DRE, fechamento do mês e todo contato com a contabilidade
(Maxximus) são feitos pela **holding**, não por este app. Aqui ficam **vendas e notas fiscais de venda** (aba
Financeiro › Notas fiscais). Regra em `regra_negocio` (`financeiro.conciliacao_e_contabilidade_na_holding`) e trava em
`contabilidade_envio_permitido(competencia)`, que o `contabilidade-mensal-cron` e o botão Enviar de `api/conciliacao.js`
consultam. **Não religue** a sub-aba de conciliação, o Monitor, o selo "a classificar" nem o envio ao contador, e não
classifique lançamento em 9.9: isso é trabalho da holding. As tabelas `conciliacao_*` ficam congeladas como histórico
(apagá-las é decisão do dono). O `conciliacao-sync-cron` continua vivo **só** porque dá a baixa do honorário pago por Pix
(`honorario_pix_conciliar`): desde 22/12 ele importa SÓ o extrato do Inter e faz essa baixa (carimbo `inter_extrato`, cobrado no health-check). Não o desligue.

## ✉️ E-mail enviado à mão pela sessão (Resend MCP) = formato de CARTA (dono, 26/10)

**Canal (dono, 07/12):** todo e-mail sobre leilão, arrematação ou caso de cliente (inclusive ao jurídico) sai pelo
**BidPro** (Resend, `tarcisio@bidprobrasil.com.br`), nunca pelo Gmail Reimob, mesmo que a conversa antiga esteja lá.
O Gmail serve só para LER o histórico; para continuar uma conversa dele, mande pelo BidPro com o mesmo assunto
("Re: …") e os mesmos destinatários e cópias.

Saudação numa linha · parágrafos curtos separados por linha em branco · fecho ("Obrigado!" / "Atenciosamente,")
· assinatura em linhas próprias (`Tarcísio Nogueira` / `BidPro Brasil`). No `html`, um `<p>` por parágrafo (ou
`white-space:pre-wrap`, como o `casos-acompanhamento-cron.js`); no `text`, `\n\n` entre parágrafos — é o `texto`
que a caixa do app mostra. Em 26/10 o follow-up de Brotas saiu num bloco só, e o dono pediu "similar a uma carta".
Os e-mails do cron já seguem esse formato: use-os de modelo.

## 🔒 As duas travas automáticas (custo zero, sem IA)

| Trava | Onde roda | O que pega |
|---|---|---|
| `npm run verificar:padroes` | `prebuild` (todo `npm run build` e o deploy da Vercel) + CI `verificar-padroes.yml` | As formas 1–6 acima **e**, desde 12/08: `mutacao-sem-binding` (update/insert cujo resultado é descartado — a forma que mandou o e-mail de reunião fantasma), `notify-sem-cancelled` (passo de alerta com `if: failure()` sem `cancelled()`, que deixou 3 dias de coleta truncada sem aviso) e `mesma-janela-em-tabelas-diferentes` (o MESMO `.limit()` em tabelas diferentes no mesmo `Promise.all` — ver a forma 9) |
| `npm run verificar:schema` | CI `verificar-schema.yml` — push, PR e **diário 11h UTC** | A forma 7: toda tabela em `.from('x')` e toda coluna de data em filtro/ordenação, conferidas contra o schema REAL (RPC `schema_inventario()`) |
| `brightdata-fora-do-ledger` (dentro de `verificar:padroes`) | idem | Chamada CRUA à Web Unlocker fora de `api/_brightdata.js`. Em 29/08 eram **22 arquivos por fora contra 18 por dentro** — o teto semanal vigiava menos da metade do gasto, e era essa a causa da distância entre o ledger (~2.549) e os ~780 créditos do painel. Porta única em JS: `_brightdata.js`; em Python: `scripts/scraper_vlance.py`; recon: `scripts/lib/bd-ledger.mjs` |
| `catch-que-engole-o-motivo` (idem) | idem | `catch` em volta de I/O (`await`/`fetch`) que não deixa NENHUM rastro do motivo — sem comentário, sem `console`, sem `throw`, sem campo de erro no retorno. Só vale para I/O: `try { new URL(x) } catch { return false }` é idioma correto, a falha É a resposta |
| `npm run verificar:sintaxe` | `prebuild` (bloqueia o deploy) | **ERRO de parse em `api/`, `scripts/` e `src/`.** O `vite build` só compila `src/` — `api/` vai para a Vercel sem ninguém olhar, e um arquivo quebrado ali é 500 em produção. Só ERROS reprovam; avisos históricos seguem tolerados |
| `no-use-before-define` (dentro de `verificar:sintaxe`, só `src/`) | idem | Variável usada no MESMO escopo antes do `const` — em componente React é tela inteira quebrada ("Cannot access 'X' before initialization"). Nasceu em 24/09: `/buscar` ficou fora ~5 h. `variables: false` ignora uso dentro de callback (que roda depois e é seguro) |

Ambas são **linha de base por arquivo**: só reprovam ocorrência NOVA, o acervo histórico fica como
está. Exceções deliberadas: `// padrao-ok: <motivo>` e `// schema-ok: <motivo>` — motivo obrigatório.

Duas decisões de projeto que valem entender antes de mexer:
- **O verificador de schema NÃO está no `prebuild`.** Ele precisa falar com o banco, e pôr isso no
  caminho do build faria o deploy da Vercel depender da disponibilidade do Supabase — trocaria uma
  classe de falha por outra. Fica no CI, e roda **também por agendamento**, porque a deriva
  nasce dos dois lados (renomear uma coluna quebra código que ninguém tocou).
- **Ele reprova quando NÃO CONSEGUE verificar** (saída 2, sem credencial ou banco fora). Tratar
  "não consegui checar" como "está tudo bem" seria cometer, dentro da própria trava, o defeito que
  ela existe para pegar.

**Ao criar leitura externa nova, é mais barato acertar do que explicar depois.**

## 🖥️ Playwright NÃO roda no notebook do dono (dono, 26/12)

Os testes com navegador (Playwright/Chromium, inclusive scripts temporários de medição ou foto) usam 100% do processador e
travam a máquina. **Rode-os na nuvem, no GitHub Actions.** Só rode no notebook com autorização do dono pedida ANTES, para
aquela vez, e então: um teste por vez, em prioridade baixa, com tempo limite. No final, confirme que nenhum
`chrome-headless-shell` ficou aberto (`Get-Process chrome-headless-shell`) e diga isso ao dono.

## Stack
- **Frontend:** React + Vite → Vercel (Pro)
- **Backend:** Vercel Serverless Functions (Edge + Node.js)
- **Banco:** Supabase (PostgreSQL + Auth + Storage)
- **Pagamentos:** **Mercado Pago = gateway PRINCIPAL** · **Asaas = BACKUP** (o checkout tenta o MP
  primeiro e só cai no Asaas quando o MP falha ou recusa — `src/pages/Checkout.jsx`; o admin pode
  desligar o MP em `config_financeira`). ⚠️ Ao conferir o financeiro, **sempre verifique o fluxo**:
  extrato só com Mercado Pago é o NORMAL, não um buraco — Asaas vazio significa que o principal
  não falhou. (Corrigido em 08/08: esta linha dizia só "Asaas" e me levou a diagnosticar como
  falha o que era o funcionamento correto.)
- **Email:** Resend
- **Vídeo:** Daily.co

## Regras de Deploy

### Fluxo correto
1. Faça todas as edições necessárias
2. Rode `npm run build` para validar (deve concluir sem erros)
3. Commit descritivo em português
4. Push direto para `main` (plano Pro — sem limite de builds)
5. Se precisar disparar deploy manualmente: abrir no navegador:
   `https://api.vercel.com/v1/integrations/deploy/prj_E0tUYhPJN9IteuNI8spS0CEgZuxo/saLCcQwzMK`

## Branches
- `main` → Production (deploy automático via webhook Vercel)
- `claude/friendly-meitner-hj4683` → Preview (branch de desenvolvimento)

## Variáveis de ambiente (Vercel)
Todas configuradas no painel Vercel. Para adicionar nova variável:
Settings → Environment Variables → Add New → marcar Production + Preview + Development

> 📋 **ANTES de perguntar se uma variável de ambiente existe, leia `docs/ENVS_VERCEL.md`.**
> O que já está configurado na Vercel está listado lá (nomes, nunca valores), e a checagem
> viva é `/api/system-status`. Pedir print do painel para algo já vencido é retrabalho — e já
> aconteceu mais de uma vez, inclusive tratando o Pixel/CAPI do Meta como desligados quando
> estavam no ar desde 29/07.

> 🔴 **O repositório `tarcisionogueira/TSN-app` é PÚBLICO** (confirmado em 03/08 via API do
> GitHub: `visibility: public`). **NUNCA escreva o VALOR de um segredo em arquivo do repo** —
> nem em `docs/*.md`, nem em comentário de código. Cite sempre o NOME da variável
> (`RESEND_WEBHOOK_SECRET`) e diga "definido no painel". Um valor commitado continua visível
> no HISTÓRICO do git mesmo depois de removido do arquivo: a única correção real é **rotacionar
> o segredo**. Achado de 03/08: `RESEND_WEBHOOK_SECRET` estava em texto puro no HANDOFF.

## Banco de dados
- Migrações SQL: `supabase/migrations/`
- **Quem aplica é a sessão, não o dono (06/11, decisão do dono):** escreva o `.sql` em `supabase/migrations/` e aplique com o `apply_migration` do conector Supabase, no mesmo trabalho. O dono delegou essa rotina por uma regra de `autoMode.allow` em `~/.claude/settings.json` (fora do repo, de propósito). Não mande o dono ao SQL Editor por padrão.
- **Fica com o dono:** o que apaga dado ou tira proteção (`DROP`, `TRUNCATE`, `DELETE`, `REVOKE`). Entregue o comando pronto e diga o que ele faz. Se o `apply_migration` for bloqueado, não contorne: peça que ele autorize no chat citando a migração, ou que rode no SQL Editor.
- **PowerShell, cmd e WSL rodam da própria sessão** (conferido em 06/11, inclusive `crontab`). Só peça ao dono o que exige `sudo` (pede senha), login em painel ou MFA.
- Tabelas críticas: `perfis`, `imoveis`, `planos_config`, `verificar_cpf_rate`

## APIs — Segurança
- Edge Runtime: usar `getAuthUser(req)` de `api/_auth.js`
- Node.js Runtime: usar `getUser(req)` de `api/_auth.js`
- Webhooks externos (Asaas): verificar HMAC via `api/_webhook-core.js`
- Cron jobs: verificar `CRON_SECRET` no header `x-cron-secret`

## Antes de fazer push — checklist
- [ ] `npm run build` passou sem erros
- [ ] Mudanças testadas localmente (se possível)
- [ ] Commit message em português descrevendo O QUÊ e POR QUÊ
