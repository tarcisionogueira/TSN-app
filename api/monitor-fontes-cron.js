/**
 * /api/monitor-fontes-cron — monitor de regressão das fontes de leiloeiros.
 *
 * Lê a tabela fonte_saude (1 linha por fonte por execução do scraper) e alerta
 * por e-mail quando uma conexão que já funcionava quebra ou piora:
 *   - fonte esperada sem coleta recente (> MAX_IDADE_H) → scraper parou / seletor mudou
 *   - status 'falhou' (0 imóveis) ou 'degradado' (validação de qualidade reprovou)
 *   - status 'sem_cota' (nem tentou) ou 'parcial_cota' (tentou e o teto cortou no meio) —
 *     os dois pedem a MESMA ação, liberar orçamento, e nenhum é regressão do leiloeiro
 *   - queda de volume registrada pelo próprio scraper
 * Só envia e-mail se houver problema. Idempotente. Autorizado por CRON_SECRET.
 *
 * Roda 1x/dia às 15h UTC (vercel.json) — DEPOIS dos scrapers (grátis ~12:30-13:05 UTC;
 * pagos ~11:37) e da 1ª leva de captura de documentos, para não flagrar estado
 * TRANSITÓRIO de meio-de-coleta (ex.: matrícula ainda enriquecendo → % baixo momentâneo).
 * Os scrapers grátis rodam 2x/semana (seg/qui); MAX_IDADE_H tolera o gap; ver nota abaixo.
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { isCronAuthorized } from './_auth.js';
import { createClient } from '@supabase/supabase-js';
import MUNICIPIOS from './_municipios.js';
import { repetirSeTimeout } from './_nova-tentativa.js';
import { separarEmBaldes } from './_baldes-fontes.js';

const RESEND_KEY  = process.env.RESEND_API_KEY;
const FROM_EMAIL  = process.env.APP_FROM_EMAIL || 'noreply@bidprobrasil.com.br';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'tarcisioaraujo@reimob.com.br';
const APP_URL     = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';

// Fontes internas (não são leiloeiros) — nunca alertar.
const FONTES_INTERNAS = ['SUPORTE', 'atribuido_manual'];
// Fontes CRÍTICAS que DEVEM reportar saúde sempre — se sumirem do fonte_saude, alerta.
const FONTES_CRITICAS = ['CEF', 'MEGA', 'SUPERBID', 'SOLD', 'ZUK', 'SODRE', 'FRAZAO', 'LJUD'];
// Scrapers PRÓPRIOS que NÃO escrevem fonte_saude (ponto-cego histórico): checados pelo
// FRESCOR do acervo (imoveis_leilao.atualizado_em). PECINI/RJLEILOES são PAGOS (Bright
// Data) — coleta parada = pagar sem coletar. Valor = dias de tolerância de frescor.
// AMBOS rodam 1x/SEMANA (PECINI seg 09h UTC, RJ ter 11h UTC — ver .github/workflows).
// A tolerância PRECISA cobrir a cadência semanal (7d) + atraso do GitHub Actions/Bright
// Data: o run de segunda pode só GRAVAR ~11:37 UTC (depois deste monitor), então 5d/7d
// disparava um falso "coleta parada" toda semana — o monitor lia o acervo da semana
// anterior ANTES de o run novo terminar. 9d dá folga sobre 1 ciclo semanal e ainda pega
// um run inteiro PULADO (frescor > 9d = scraper realmente parou).
// Inclui as fontes GRÁTIS servidas por scrapers próprios (Bright Data via GitHub Actions) que
// NÃO escreviam fonte_saude e eram ponto-cego: GESTAOLEILOES (qui), CALIL/VEGAS/TORRES3 (plataforma
// SOLEON, seg). Frescor pelo acervo (imoveis_leilao.atualizado_em). 9d cobre a cadência semanal.
// SATO (02/08): era ponto cego TOTAL — não escreve fonte_saude, não estava aqui nem em
// BASELINE_FONTES e `scraper-sato.yml` não tem cron (só dispatch manual). Resultado: coleta
// única em 30/07 com url_lote inventado (/leilao/{id}, "palpite" do próprio scraper) que dá
// 404 — 30 lotes com "Acessar leiloeiro" morto e ninguém para avisar. Entra aqui para que a
// ausência de coleta seja VISÍVEL; quando ganhar cron, a tolerância acompanha a cadência.
// FREIO RESIDENCIAL × CRON SEMANAL (10/08): as fontes PAGAS servidas por
// `.github/workflows/scraper-{rj,pecini,gestao,soleon}.yml` passam por `coleta-recente.mjs
// <FONTE> 7` — se o runner residencial (grátis) coletou nos últimos 7 dias, o run agendado
// PULA para não pagar à toa. Com cron SEMANAL, esse freio consome o ciclo inteiro: coleta
// residencial no dia 0 → o cron do dia ~7 pula (5-6 dias < 7) → a próxima coleta real só no
// dia ~14. Ou seja, **acervo com 12-14 dias é o funcionamento CORRETO**, e a tolerância de 9
// acusava "coleta parada (silenciosa)" toda vez que o freio pegava. Foi o caso do RJLEILOES
// hoje: o run agendado de 04/08 terminou `success` com o passo "Rodar scraper RJ" = `skipped`
// pelo freio — nada quebrou, e mesmo assim o monitor alertou. Alarme que chora lobo treina o
// dono a ignorar o e-mail, que é o pior efeito possível (mesma lição do CREPALDI).
// 16d = 2 ciclos semanais + folga: absolve o freio e AINDA pega o scraper que morreu de vez
// (dois ciclos seguidos sem coletar não tem explicação legítima).
// VLANCE e SATO seguem em 9: não têm freio, então não têm por que gastar dois ciclos.
// REVISADO EM 11/08 — 16 era tolerância demais, e a razão importa. Ontem eu subi 9→16 aceitando
// que o freio residencial podia consumir um ciclo semanal inteiro. Hoje ficou provado que o
// problema não era esse: o freio olhava um CARIMBO que o runner grava mesmo sem coletar, então
// ele não atrasava a coleta em um ciclo — bloqueava PARA SEMPRE (RJ: 10,3 dias de defasagem
// entre carimbo e acervo). Corrigida a causa (o freio agora olha o ACERVO, ver
// scripts/coleta-recente.mjs), o cenário que justificava 16 deixou de existir: se o acervo
// envelhece, o cron pago RODA. 12 = um ciclo semanal + folga de atraso do Actions, sem mascarar.
// Lição registrada: eu tinha silenciado um alarme VERDADEIRO por confirmar o mecanismo ("o freio
// pegou") sem confirmar o resultado ("mas o residencial coletou?").
// EDITAL_DJEN (10/09): lotes nascidos do Radar de Editais (radar-editais-cron, a cada 4h) não
// escreviam fonte_saude — ponto cego achado por fonte_cega_no_monitor (197 ativos invisíveis).
// Frescor pelo acervo, igual aos outros scrapers próprios desta seção.
const FONTES_SEM_SAUDE = { PECINI: 12, RJLEILOES: 12, GESTAOLEILOES: 12, CALIL: 12, VEGAS: 12, TORRES3: 12, VLANCE: 9, SATO: 9, EDITAL_DJEN: 1 };
// Fontes PARADAS por decisão nossa (acervo zerado de propósito, aguardando conserto). Não
// alerta "sem acervo ativo" — já está registrado e a repetição só vira ruído; a checagem de
// FRESCOR continua valendo, então quando a fonte voltar e parar de novo o monitor avisa.
// SATO (02/08): url_lote inventado dá 404 — recon pendente.
// CREPALDI (07/08): NÃO é bug — o leiloeiro está com o acervo VAZIO. Provado por recon
// (.github/workflows/recon-crepaldi.yml): o PRÓPRIO site chama a API do Superbid com
// `stores.id:16139` — exatamente o id que o scraper usa — e recebe HTTP 200 com
// `{"total":0}`. Ou seja: id certo, plataforma certa, scraper certo, zero lote publicado.
// Ficava alertando todo dia como "falhou (0 imóveis)" por 9 dias seguidos, treinando o dono
// a ignorar o e-mail do monitor — que é o pior efeito possível num alarme.
const FONTES_PARADAS = new Set(['SATO', 'CREPALDI']);
// Fontes TIRADAS do coletor de propósito (site desativado): param de reportar, e sem isto viravam "coleta parada"
// no balde "agir" por até 15 dias (a janela de `ultima`). GABRIELLEILOEIRO: site da MSIS desativado (17/11);
// MONIZDEARAGAO: idem (13/12).
const FONTES_REMOVIDAS = new Set(['GABRIELLEILOEIRO', 'MONIZDEARAGAO']);
// Frescor máximo tolerado (h) para as fontes grátis que reportam saúde (Seção A).
// Elas rodam 2x/semana — seg e qui (cron '1,4' em scraper.yml e leiloeiros-puppeteer.yml).
// O MAIOR gap NORMAL é quinta→segunda = 96h; com este monitor às 11h UTC e o scrape às
// 9-10h UTC, o pior frescor legítimo num check ≈ 96h + eventual atraso do Actions. 108h
// (4,5 dias) limpa esse gap com folga e AINDA alerta quando uma execução agendada é pulada
// (fica > 108h). NÃO baixar para ~48h: dispara falso-positivo todo sáb/dom/seg (o "coleta
// parada" fantasma). A regressão de VOLUME (scraper rodou mas coletou pouco) é pega à parte
// pela linha de base (Seção C), independente do frescor — este teto cobre só "não rodou".
const MAX_IDADE_H = 108;
// Fontes de cadência SEMANAL (scraper-firecrawl-semanal.yml, segunda 09:41 UTC — 13/12): com o teto de 108 h elas
// viravam "coleta parada" de sexta a domingo em TODA semana, sem nada parado. 180 h = 7 dias + atraso do Actions;
// uma segunda pulada ainda alerta na terça à noite.
const FONTES_SEMANAIS = new Set(['EMILIOMATOS', 'FERNANDOLEILOEIRO', 'FERNANDOLEILOEIRO_VEICULOS', 'JONASLEILOEIRO',
  'LUCASLEILOEIRO', 'LUCASLEILOEIRO_VEICULOS']);
const MAX_IDADE_SEMANAL_H = 180;

// LINHA DE BASE por leiloeiro (ver docs/BASELINE_CAPTURA_LEILOEIROS.md — mantenha os dois
// em sincronia). `min` = piso de acervo ativo (abaixo disso o scrape encolheu). `campos` =
// cobertura mínima aceitável (%) dos campos que ESSA fonte entrega de forma confiável
// (folga de ~15pts sobre o baseline medido); campo fora do mapa NÃO é esperado (não alerta).
// Chaves de campo = colunas de public.fonte_cobertura(): foto/valor/area/data/matricula/edital/avaliacao.
// Pisos RECALIBRADOS contra a métrica REAL de edital/matrícula (fonte_cobertura agora mede
// o DOCUMENTO de verdade, não "coluna não nula"). Threshold ~15pts abaixo da cobertura real
// (0 falso-positivo). `edital` foi REMOVIDO das fontes com lacuna genuína de origem/WIP —
// SUPERBID (captura em validação), SOLD/SBID9/VENDASGOV (source/login-gated), PECINI (Bright
// Data) — para não naguear sobre gap conhecido. Re-adicionar quando a captura estabilizar.
const BASELINE_FONTES = {
  CEF:        { min: 20000, campos: { foto: 85, valor: 95, area: 90, matricula: 55, avaliacao: 90 } },
  SUPERBID:   { min: 900,   campos: { foto: 85, valor: 95, data: 90 } },
  // 14/12: edital 32–46% há 30 dias — o LJUD só anexa o edital em parte dos processos (a matrícula vem em 88–96%).
  LJUD:       { min: 600,   campos: { valor: 95, data: 90, matricula: 78, edital: 30 } },
  ZUK:        { min: 420,   campos: { foto: 90, valor: 95, data: 70, edital: 85, avaliacao: 90 } },
  // 14/12: edital oscila 80–90% conforme o leilão da semana; piso 85 alertava em dia normal.
  MEGA:       { min: 400,   campos: { foto: 90, valor: 95, area: 80, data: 90, matricula: 85, edital: 72, avaliacao: 90 } },
  // 14/12: acervo 158–251 em 30 dias (cai a cada leilão encerrado; o piso aprendido vigia a regressão) e matrícula
  // 58–75% — os lotes sem selo não publicam o arquivo. Pisos fixos no que a fonte entrega de fato.
  GRUPOLANCE: { min: 140,   campos: { foto: 90, valor: 95, area: 75, matricula: 50, edital: 85 } },
  PESTANA:    { min: 120,   campos: { foto: 80, valor: 95, area: 75, data: 90, matricula: 78, edital: 85 } },
  // Piso 120: acervo REAL medido pela captura robusta nova (listagem agregada ?pagina) =
  // 144 em 21/07 (o site oscila; era ~370 em meados de 07). Abaixo de 120 = regressão real.
  BIASI:      { min: 120,   campos: { foto: 90, valor: 95, matricula: 83, edital: 85 } },
  FRAZAO:     { min: 90,    campos: { foto: 90, valor: 95, data: 90, matricula: 85, edital: 85 } },
  // 14/12: o site publica só o edital (FlexAuction_edital_<id>.pdf); a matrícula aparece como número no texto em
  // ~25% dos lotes (21–25% há 30 dias). Foto 74–85%: lote cadastrado sem imagem no próprio site.
  WEBLEILOES: { min: 60,    campos: { foto: 65, valor: 95, area: 80, matricula: 15, edital: 78 } },
  // 14/12: matrícula 56–67% há 30 dias (piso 68 alertava todo dia).
  LEILOTECH:  { min: 60,    campos: { valor: 95, data: 90, matricula: 50, edital: 60, avaliacao: 80 } },
  SOLD:       { min: 55,    campos: { foto: 90, valor: 95, area: 75, data: 90 } },
  VIP:        { min: 40,    campos: { foto: 90, valor: 95, matricula: 75, edital: 85 } },
  SBID9:      { min: 20,    campos: { foto: 90, valor: 95, data: 90 } },
  LEILOFY:    { min: 15,    campos: { foto: 90, valor: 95, data: 90, matricula: 85, edital: 85 } },
  SODRE:      { min: 15,    campos: { foto: 90, valor: 95, area: 85, data: 90, matricula: 82, edital: 85 } },
  PECINI:     { min: 15,    campos: { foto: 90, valor: 95, avaliacao: 90 } },
  RJLEILOES:  { min: 8,     campos: { foto: 90, valor: 95, data: 90, matricula: 78, edital: 78 } },
  VENDASGOV:  { min: 2,     campos: { foto: 90, valor: 95 } },
  SBID21:     { min: 1,     campos: {} },
};

// Dedup de e-mail: só envia quando o CONJUNTO de fontes-problema (fonte:tipo) muda, ou
// quando um OUTAGE sério persiste além de REENVIO_DIAS. Mata o e-mail diário repetindo a
// mesma condição já conhecida/aceita (ex.: "BIASI degradado 173<369" — 173 é o acervo
// real do site, decisão do dono). Estado em public.alerta_estado (chave 'monitor_fontes').
const REENVIO_DIAS = 3;
// % máximo de lotes no balde genérico 'imovel' por fonte (padrão 25). Ver C2.
const TETO_TIPOLOGIA = { EDITAL_DJEN: 72 };
async function lerEstadoAlerta(supabase, chave) {
  try {
    const { data } = await supabase.from('alerta_estado').select('assinatura,enviado_em').eq('chave', chave).maybeSingle();
    return data || null;
  } catch { return null; }
}
async function gravarEstadoAlerta(supabase, chave, assinatura, enviadoEm) {
  const row = { chave, assinatura, atualizado_em: new Date().toISOString() };
  if (enviadoEm) row.enviado_em = enviadoEm;
  try { await supabase.from('alerta_estado').upsert(row, { onConflict: 'chave' }); } catch { /* aditivo — nunca derruba o monitor */ }
}

// IMPORTANTE: exportar por MÉTODO nomeado (GET/POST), não `export default`. No runtime
// Node da Vercel, `export default` é tratado como assinatura Express `(req, res)` e o
// `Response` retornado é IGNORADO — a função nunca sinaliza fim e trava até o maxDuration
// (504) a cada execução. Com GET/POST o `req` é um Request Web e o `Response` é honrado.
export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (!isCronAuthorized(req)) return new Response('unauthorized', { status: 401 });
  if (!process.env.VITE_SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    return new Response(JSON.stringify({ error: 'Supabase não configurado' }), { status: 500 });
  }
  const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

  // GÊMEOS HASTA×CEF (opção (a) do dono, 21/08): o mesmo leilão da Caixa aparecia 2×
  // (portal CEF + leiloeiro HASTA) com valores divergentes. A reconciliação suprime o
  // gêmeo CEF enquanto o leilão HASTA está vivo e o REATIVA quando a praça passa — e
  // precisa rodar TODO DIA porque o importador CEF upserta ativo:true (um trigger
  // segura a ressurreição até esta rodada). `error` conferido: falha aqui não derruba
  // o monitor, mas aparece no relatório (silêncio esconderia a dedup parada).
  // 08/11 (#305): estas RPCs varrem o acervo em sequência e estouravam os 8 s com o cache frio (3 em 18:10 de 08/11).
  // São idempotentes e o timeout desfaz a transação, então podem repetir.
  const rpcComNovaTentativa = (nome, args) => repetirSeTimeout(() => supabase.rpc(nome, args), (r) => r.error?.code === '57014');
  let gemeos = null;
  {
    const { data, error: eGem } = await rpcComNovaTentativa('reconciliar_gemeos_hasta_cef');
    gemeos = eGem ? { erro: eGem.message } : data;
  }
  // GÊMEOS CAIXA × LEILOEIRO (24/09, "lotes repetidos"): mesmo imóvel pelo portal CEF e pela
  // leiloeira da Caixa (3 Torres, K Leilões). Mesma regra acima: fica o do leiloeiro.
  let gemeosLeiloeiro = null;
  {
    const { data, error: eGl } = await rpcComNovaTentativa('reconciliar_gemeos_leiloeiro_cef');
    gemeosLeiloeiro = eGl ? { erro: eGl.message } : data;
  }
  // GÊMEOS VLANCE × LJUD (27/09): mesmo backend, mesmo lote_id — 48 de 84 VLANCE eram cópia
  // de lote LJUD ativo. Fica o LJUD. Ver supabase/migrations/gemeos_vlance_ljud.sql.
  let gemeosVlance = null;
  {
    const { data, error: eGv } = await rpcComNovaTentativa('reconciliar_gemeos_vlance_ljud');
    gemeosVlance = eGv ? { erro: eGv.message } : data;
  }
  // GÊMEOS NA MESMA FONTE (10/10, dono: "vários imóveis iguais"): a mesma matrícula 2-5× na mesma
  // fonte — 1ª/2ª praça como itens separados (CERULI/ISAIAS), republicação em leilão novo (JE, FREITAS,
  // K Leilões), URL dupla (Alberto Macedo slug × uuid). Fica 1; a 2ª praça vira valor_minimo_2.
  // Ver supabase/migrations/20261010_gemeos_mesma_fonte.sql.
  let gemeosMesmaFonte = null;
  {
    const { data, error: eGm } = await rpcComNovaTentativa('reconciliar_gemeos_mesma_fonte');
    gemeosMesmaFonte = eGm ? { erro: eGm.message } : data;
  }
  // GÊMEOS ENTRE LEILOEIROS (20/10, dono: "vários lotes iguais em leiloeiros diferentes"): o mesmo lote
  // judicial divulgado por 2-10 portais. Fica o de leilão vivo mais próximo; os outros vão para a lista
  // `anunciado_em` dele. Ver supabase/migrations/20261020_gemeos_entre_leiloeiros.sql.
  let gemeosEntreLeiloeiros = null;
  {
    const { data, error: eGe } = await rpcComNovaTentativa('reconciliar_gemeos_entre_leiloeiros');
    gemeosEntreLeiloeiros = eGe ? { erro: eGe.message } : data;
  }
  // GÊMEOS POR MATRÍCULA (22/10): mesmo nº de matrícula na mesma cidade em leiloeiros diferentes — o
  // agrupamento por preço/área acima descarta o grupo quando há lotes vizinhos iguais (CALIL × LEILOFY).
  // Ver supabase/migrations/20261022_gemeos_imoveis_furos.sql.
  let gemeosMatricula = null;
  {
    const { data, error: eGmat } = await rpcComNovaTentativa('reconciliar_gemeos_matricula');
    gemeosMatricula = eGmat ? { erro: eGmat.message } : data;
  }
  // CO-ANÚNCIO (22/10, dono: o mesmo prédio de Salvador 5× na busca): no LJUD cada leiloeiro do pool publica o
  // MESMO lote no próprio leilão, sem matrícula. Mesma fonte + título + descrição + preço + cidade + data, cada
  // cópia de um leiloeiro diferente → fica 1. Ver supabase/migrations/20261022_gemeos_coanuncio.sql.
  // NÚMEROS DA PÁGINA INICIAL (23/10): imóveis/veículos/leiloeiros do acervo, 1x/dia — contar na hora da
  // visita custa ~9 s. A página lê o resultado guardado (landing_numeros). Falha só deixa o valor anterior.
  // 08/11 (#305): uma chamada por parte, cada uma com os seus 8 s. Numa só, qualquer estouro desfazia tudo: os números
  // ficaram parados de 04/11 a 08/11, e o cache de cidades junto, o que derrubou a busca pública.
  for (const nome of ['acervo_cidades_atualizar', 'landing_contagens_atualizar', 'landing_leiloeiros_atualizar', 'landing_vitrine_atualizar']) {
    const { error: eLn } = await rpcComNovaTentativa(nome);
    if (eLn) console.error(`[monitor-fontes] ${nome}:`, eLn.message);
  }
  // COBERTURA DAS JUNTAS (26/10, dono): leiloeiro_junta re-cruzada com o acervo 1x/dia — sem isto o status
  // "coletado/falta" envelhecia a cada integração (a tabela dizia 151 coletados com 392 de fato). Sem lista
  // de domínios do código, a função usa o que já sabia (coletado_via 'codigo' + leiloeiro_triagem).
  {
    const { error: eJr } = await supabase.rpc('leiloeiro_junta_recruzar', { p_aplicar: true });
    if (eJr) console.error('[monitor-fontes] leiloeiro_junta_recruzar:', eJr.message);
  }
  let gemeosCoanuncio = null;
  {
    const { data, error: eGco } = await rpcComNovaTentativa('reconciliar_gemeos_coanuncio');
    gemeosCoanuncio = eGco ? { erro: eGco.message } : data;
  }
  // GÊMEOS DE VEÍCULO (22/10, dono: "os carros parecem repetidos"): mesma placa/chassi em 2+ lotes — 1ª e 2ª
  // praça como itens separados, republicação, edital DJEN × lote. Fica 1; a 2ª praça vira valor_minimo_2.
  // Ver supabase/migrations/20261022_veiculos_gemeos.sql.
  // GÊMEOS COMPREI (14/12, dono: o mesmo prédio de Feira de Santana no Comprei e no Grupo Lance): a PGFN vende no
  // Comprei e o leiloeiro credenciado divulga. Fica o Comprei; os leiloeiros vão para `anunciado_em` dele.
  // Roda DEPOIS das regras por matrícula/entre leiloeiros (que podiam ter escondido o Comprei atrás da cópia).
  // Ver supabase/migrations/20261214_gemeos_comprei.sql.
  let gemeosComprei = null;
  {
    const { data, error: eGcp } = await rpcComNovaTentativa('reconciliar_gemeos_comprei');
    gemeosComprei = eGcp ? { erro: eGcp.message } : data;
  }
  let gemeosVeiculos = null;
  {
    const { data, error: eGv2 } = await rpcComNovaTentativa('reconciliar_gemeos_veiculos');
    gemeosVeiculos = eGv2 ? { erro: eGv2.message } : data;
  }

  // 15 dias: cobre TODAS as fontes que reportam saúde (não só uma allowlist de 8 —
  // BIASI/PESTANA/etc. degradavam e passavam batido). Última linha por fonte = estado.
  const desde = new Date(Date.now() - 15 * 24 * 3600 * 1000).toISOString();
  // PAGINADO (18/10, bug bounty): 15 dias já passam de 1.000 linhas (1.196 medidas) e o PostgREST corta
  // em 1.000 sem erro — as linhas que caíam fora eram as MAIS ANTIGAS, ou seja, a fonte mais parada sumia
  // do mapa `ultima` e o alarme de "coleta parada" nunca disparava justamente para ela.
  const linhas = [];
  for (let de = 0; ; de += 1000) {
    const { data: pag, error } = await supabase
      .from('fonte_saude')
      .select('fonte,total,status,motivo,estrategia,uf_pct,valor_pct,link_pct,foto_pct,executado_em')
      .gte('executado_em', desde)
      .order('executado_em', { ascending: false })
      .range(de, de + 999);
    if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500 });
    linhas.push(...(pag || []));
    if (!pag || pag.length < 1000 || de >= 20000) break;
  }

  const ultima = {};
  const penultima = {}; // 2ª leitura mais recente por fonte — p/ a trava de PERSISTÊNCIA (anti-ruído)
  for (const l of linhas || []) {
    if (!ultima[l.fonte]) ultima[l.fonte] = l;
    else if (!penultima[l.fonte]) penultima[l.fonte] = l;
  }

  const agoraMs = Date.now();
  const problemas = [];

  // A4 (22/08): a falha da reconciliação de gêmeos precisa VIRAR problema — antes só saía no
  // corpo HTTP (que ninguém lê), então se a RPC sumisse/perdesse permissão a dedup ficava parada
  // e 539 duplicados voltavam SEM UM ÚNICO alarme. Agora entra na lista → dispara e-mail/assinatura.
  if (gemeosMatricula?.erro) {
    problemas.push({ fonte: 'GÊMEOS POR MATRÍCULA', tipo: 'reconciliação falhou', detalhe: `dedup parada — ${gemeosMatricula.erro}` });
  }
  if (gemeosCoanuncio?.erro) {
    problemas.push({ fonte: 'GÊMEOS DE CO-ANÚNCIO', tipo: 'reconciliação falhou', detalhe: `dedup parada — ${gemeosCoanuncio.erro}` });
  }
  // SAÚDE POR TENANT (22/10, #278): os clusters (VLANCE, GESTÃO, SUPORTE, LEILOTECH) gravam UMA saúde para vários
  // domínios — a soma esconde o domínio que zerou. tenant_parado() lê o rastro no acervo: tenant com lote nos
  // últimos 60 dias e parado há 72 h+ enquanto o cluster roda. Explicado em fonte_regressao_explicada
  // ('<CLUSTER>:<leiloeiro>') fica de fora até a validade. Ver supabase/migrations/20261022_tenant_parado.sql.
  {
    const { data: tp, error: eTp } = await supabase.rpc('tenant_parado', { p_horas: 72 });
    if (eTp) problemas.push({ fonte: 'SAÚDE POR TENANT', tipo: 'checagem falhou', detalhe: `tenant_parado: ${eTp.message}` });
    else for (const t of (tp || []).filter((x) => !x.explicacao)) {
      problemas.push({ fonte: `${t.fonte} · ${t.tenant}`, tipo: 'tenant parado', detalhe: `${t.lotes_60d} lote(s) em 60 dias, nenhum tocado há ${t.horas_parado} h enquanto o resto do ${t.fonte} roda — site mudou ou ficou sem imóvel?` });
    }
  }
  if (gemeosComprei?.erro) {
    problemas.push({ fonte: 'GÊMEOS DO COMPREI', tipo: 'reconciliação falhou', detalhe: `dedup parada — ${gemeosComprei.erro}` });
  }
  if (gemeosVeiculos?.erro) {
    problemas.push({ fonte: 'GÊMEOS DE VEÍCULO', tipo: 'reconciliação falhou', detalhe: `dedup parada — ${gemeosVeiculos.erro}` });
  }
  if (gemeosEntreLeiloeiros?.erro) {
    problemas.push({ fonte: 'GÊMEOS ENTRE LEILOEIROS', tipo: 'reconciliação falhou', detalhe: `dedup parada — ${gemeosEntreLeiloeiros.erro}` });
  }
  if (gemeosMesmaFonte?.erro) {
    problemas.push({ fonte: 'GÊMEOS MESMA FONTE', tipo: 'reconciliação falhou', detalhe: `dedup parada — ${gemeosMesmaFonte.erro}` });
  }
  if (gemeosVlance?.erro) {
    problemas.push({ fonte: 'GÊMEOS VLANCE×LJUD', tipo: 'reconciliação falhou', detalhe: `dedup parada — ${gemeosVlance.erro}` });
  }
  if (gemeosLeiloeiro?.erro) {
    problemas.push({ fonte: 'GÊMEOS LEILOEIRO×CEF', tipo: 'reconciliação falhou', detalhe: `dedup parada — ${gemeosLeiloeiro.erro}` });
  }
  if (gemeos?.erro) {
    problemas.push({ fonte: 'GÊMEOS HASTA×CEF', tipo: 'reconciliação falhou', detalhe: `dedup parada — ${gemeos.erro}` });
  }

  // A) TODAS as fontes que reportam saúde: coleta parada / falhou / degradado.
  for (const [fonte, u] of Object.entries(ultima)) {
    if (FONTES_INTERNAS.includes(fonte) || FONTES_REMOVIDAS.has(fonte)) continue;
    const idadeH = (agoraMs - new Date(u.executado_em).getTime()) / 3600000;
    if (idadeH > (FONTES_SEMANAIS.has(fonte) ? MAX_IDADE_SEMANAL_H : MAX_IDADE_H)) {
      problemas.push({ fonte, tipo: 'coleta parada', detalhe: `última coleta há ${idadeH.toFixed(0)}h (${u.total} imóveis)` });
    } else if (u.status === 'sem_cota' || u.status === 'parcial_cota') {
      // COTA ESGOTADA NÃO É FONTE QUEBRADA (16/08). A coleta nem foi tentada — o teto
      // semanal do fornecedor pago recusou. Vira alerta próprio porque a ação é OUTRA:
      // liberar orçamento, não consertar parser. Misturar com 'falhou' fez 4 fontes
      // sadias passarem 3 dias contadas como paradas e enterrou a CREPALDI, essa sim
      // quebrada de verdade — que é como um alerta ruidoso vira alerta ignorado.
      // `parcial_cota` (27/08) entra AQUI e não numa vala própria: a ação que resolve é a
      // mesma — liberar orçamento. A diferença é que este tentou e foi cortado no meio, então
      // o acervo ficou incompleto sem ninguém ver. Sem esta linha ele não cairia em NENHUM
      // ramo do encadeamento e sumiria do alerta, que é como o CALIL passou despercebido.
      problemas.push({
        fonte,
        tipo: u.status === 'parcial_cota' ? 'coleta cortada por orçamento' : 'sem cota do fornecedor',
        detalhe: u.motivo || 'teto de orçamento atingido — coleta não tentada',
      });
    } else if (u.status === 'falhou') {
      // Fonte declarada PARADA não vira alerta de 'falhou': o zero é conhecido e esperado
      // (leiloeiro sem acervo publicado). A checagem de FRESCOR acima continua valendo, então
      // se o scraper realmente parar de rodar o monitor avisa do mesmo jeito — e no dia em que
      // a fonte voltar a publicar e depois regredir, a linha de base aprendida assume.
      if (!FONTES_PARADAS.has(fonte)) {
        problemas.push({ fonte, tipo: 'falhou (0 imóveis)', detalhe: u.motivo || 'coleta zerada' });
      }
    } else if (u.status === 'degradado') {
      // PERSISTÊNCIA (anti-ruído): um "degradado" isolado quase sempre é dip TRANSITÓRIO da
      // janela de scrape (a fonte no meio da coleta) que recupera no próximo run → e-mail
      // desnecessário. Só alerta se a leitura ANTERIOR também foi degradado/falhou (o problema
      // persiste), OU se não há leitura anterior (1ª vez que a fonte reporta — trata como real).
      const ant = penultima[fonte];
      if (!ant || ant.status === 'degradado' || ant.status === 'falhou') {
        problemas.push({ fonte, tipo: 'degradado', detalhe: `${u.total} imóveis — ${u.motivo || 'qualidade abaixo do critério'}` });
      }
    }
  }

  // A2) Fontes CRÍTICAS que sumiram do fonte_saude (nem apareceram em 15 dias).
  for (const fonte of FONTES_CRITICAS) {
    if (!ultima[fonte] && !problemas.some(p => p.fonte === fonte)) {
      problemas.push({ fonte, tipo: 'sem coleta', detalhe: 'nenhuma execução nos últimos 15 dias' });
    }
  }

  // B) Scrapers PRÓPRIOS que não escrevem fonte_saude (ponto-cego): FRESCOR do acervo.
  //    Cobre a falha SILENCIOSA (o scraper parou e nem reporta) — caso PECINI (pago).
  for (const [fonte, diasTol] of Object.entries(FONTES_SEM_SAUDE)) {
    const { data: mx } = await supabase
      .from('imoveis_leilao')
      .select('atualizado_em')
      .eq('fonte', fonte).eq('ativo', true)
      .order('atualizado_em', { ascending: false }).limit(1);
    const ultimoAt = mx?.[0]?.atualizado_em;
    if (!ultimoAt) {
      if (!FONTES_PARADAS.has(fonte)) {
        problemas.push({ fonte, tipo: 'sem acervo ativo', detalhe: 'scraper próprio (pago?) sem imóvel ativo' });
      }
      continue;
    }
    const idadeD = (agoraMs - new Date(ultimoAt).getTime()) / 86400000;
    if (idadeD > diasTol) {
      problemas.push({ fonte, tipo: 'coleta parada (silenciosa)', detalhe: `acervo sem atualização há ${idadeD.toFixed(0)}d — scraper próprio não reporta saúde` });
    }
  }

  // B2) GATE da coleta GRÁTIS/residencial (coleta_cliente): fonte ATIVA que nunca coletou
  //     (ultima_em nulo) ou parou além do intervalo previsto. Era ponto-cego total (o monitor lia
  //     só fonte_saude/acervo). Hoje cobre o VLANCE (client-side puro, que não grava fonte_saude
  //     nem tem workflow) — assim a falha silenciosa da via residencial fica VISÍVEL/alertada.
  try {
    const { data: gate } = await supabase
      .from('coleta_cliente').select('fonte,ultima_em,intervalo_horas,ativo').eq('ativo', true);
    for (const g of gate || []) {
      if (!g.ultima_em) {
        problemas.push({ fonte: g.fonte, tipo: 'coleta grátis nunca concluiu', detalhe: 'via residencial/client-side sem nenhuma coleta bem-sucedida (ultima_em nulo)' });
      } else {
        const idadeH = (agoraMs - new Date(g.ultima_em).getTime()) / 3600000;
        const tol = (Number(g.intervalo_horas) || 84) * 1.5; // 1,5× o intervalo previsto = folga
        if (idadeH > tol) problemas.push({ fonte: g.fonte, tipo: 'coleta grátis parada', detalhe: `via residencial sem coleta há ${idadeH.toFixed(0)}h (intervalo ${g.intervalo_horas}h)` });
      }
    }
  } catch { /* aditivo: nunca derruba o monitor */ }

  // C) LINHA DE BASE (docs/BASELINE_CAPTURA_LEILOEIROS.md): o scraper roda mas REGREDIU —
  //    acervo encolheu abaixo do piso, ou um campo que vinha alto sumiu. Pega a degradação
  //    SILENCIOSA que atingia assinantes (relatório sem área/data/avaliação). Aditivo: se a
  //    RPC falhar, nunca derruba o monitor (as seções A/B seguem valendo).
  try {
    const { data: cobertura } = await supabase.rpc('fonte_cobertura');
    for (const row of cobertura || []) {
      const base = BASELINE_FONTES[row.fonte];
      if (!base) continue;
      if (typeof row.ativos === 'number' && row.ativos < base.min) {
        // Anti-ruído: se a ÚLTIMA coleta (fonte_saude) JÁ voltou acima do piso, o snapshot de
        // cobertura está atrasado (o dip da janela de scrape já recuperou) → não alerta.
        const uSaude = ultima[row.fonte];
        const recuperou = uSaude && Number(uSaude.total) >= base.min;
        if (!recuperou) {
          problemas.push({ fonte: row.fonte, tipo: 'acervo abaixo da linha de base', detalhe: `${row.ativos} ativos (piso ${base.min})` });
        }
      }
      for (const [campo, minPct] of Object.entries(base.campos || {})) {
        const atual = row[campo];
        if (typeof atual === 'number' && atual < minPct) {
          problemas.push({ fonte: row.fonte, tipo: `campo "${campo}" regrediu`, detalhe: `${atual}% (linha de base ≥ ${minPct}%)` });
        }
      }
    }
  } catch { /* baseline é aditivo — não bloqueia o restante do monitor */ }

  // C2) QUALIDADE / CORREÇÃO (pedido do dono): a Seção C mede campo VAZIO (cobertura); esta
  //     mede campo TROCADO ou FRACO, que a cobertura escondia (uma matrícula que é a página,
  //     ou o edital==matrícula, CONTAM como "tem" e até inflam). Via RPC fonte_qualidade():
  //       • tipologia fraca  = % alto do balde genérico 'imovel' (captura de tipo regrediu).
  //       • documento trocado = link_edital == link_matricula (o bug "Edital abre Matrícula").
  //       • matrícula = lote  = link_matricula == url_lote (aponta p/ a página, não é doc).
  //     Calibrado p/ 0 falso-positivo no acervo atual: gate de VOLUME (≥50 ativos) + limite
  //     RELATIVO (≥3% e ≥5 lotes) — pega a REGRESSÃO em massa, ignora ruído de fonte pequena.
  //     Aditivo: se a RPC falhar, nunca derruba o monitor.
  try {
    const { data: qualidade } = await supabase.rpc('fonte_qualidade');
    for (const row of qualidade || []) {
      const n = Number(row.ativos) || 0;
      // Teto próprio (14/12, #680): o EDITAL_DJEN é edital/decisão de tribunal, e ~64% deles não descrevem o bem
      // (215 sem matrícula, área nem endereço). `edital_tipo_bem()` lê o tipo onde há; se ela parar, a fonte volta
      // aos 92–100% de antes e o alerta dispara.
      const tetoTipologia = TETO_TIPOLOGIA[row.fonte] ?? 25;
      if (n >= 50 && Number(row.imovel_pct) > tetoTipologia) {
        problemas.push({ fonte: row.fonte, tipo: 'tipologia fraca', detalhe: `${row.imovel_pct}% dos lotes sem tipo (balde genérico 'imovel') — captura de tipologia regrediu` });
      }
      const edm = Number(row.ed_eq_matr) || 0;
      if (edm >= 5 && (edm * 100) / n >= 3) {
        problemas.push({ fonte: row.fonte, tipo: 'documento trocado (edital=matrícula)', detalhe: `${edm} lote(s) com o Edital apontando para a mesma URL da Matrícula` });
      }
      const mel = Number(row.matr_eq_lote) || 0;
      if (mel >= 5 && (mel * 100) / n >= 3) {
        problemas.push({ fonte: row.fonte, tipo: 'matrícula não é documento', detalhe: `${mel} lote(s) com a Matrícula apontando para a página do lote (não é arquivo)` });
      }
    }
  } catch { /* qualidade é aditiva — nunca derruba o monitor */ }

  // C3) BUG BOUNTY dos leiloeiros — piso de acervo AUTO-APRENDIDO (pedido do dono). O piso
  //     hardcoded de BASELINE_FONTES fica obsoleto (foi preciso recalibrar o BIASI 150->120
  //     na mão). Aqui o piso é APRENDIDO do próprio histórico de cada fonte
  //     (fonte_baseline_aprendida = min dos runs SAUDÁVEIS * 0.65): auto-calibra os leiloeiros
  //     atuais e ONBOARDA os futuros — sem hardcode. Compara com o TOTAL do último scrape
  //     (fonte_saude), a MESMA métrica que aprendeu, então é imune à desativação de
  //     estrangeiros da Seção D (que reduz `ativos`, não o total do scrape). Pega a regressão
  //     GROSSA e SILENCIOSA (ex.: 369->26) que um piso fixo obsoleto deixaria passar. Também
  //     grava o snapshot diário de métricas (a matéria-prima do aprendizado). 100% aditivo.
  // Snapshot (matéria-prima do aprendizado) em try/catch PRÓPRIO: se fonte_cobertura/
  // fonte_qualidade mudarem de assinatura, o INSERT lança — logamos e seguimos, sem
  // mascarar a comparação de baseline (que nem depende do snapshot).
  try {
    const { error: eSnap } = await supabase.rpc('snapshot_metricas_fontes');
    if (eSnap) console.error('snapshot_metricas_fontes:', eSnap.message);
  } catch (e) { console.error('snapshot_metricas_fontes:', e?.message); }
  // MATRÍCULA QUE SUMIU (11/12, dono: "não pode ficar acontecendo essa de mesmo leiloeiro disponibilizando a gente
  // não ter o documento"). Depois do snapshot (que grava o % do SELO do dia): fonte com 10+ lotes cujo selo caiu 10+
  // pontos contra o melhor dos 7 dias anteriores = o site mudou o jeito de publicar ou o leitor quebrou. Não leu →
  // vira problema também: "não consegui checar" não pode sair como silêncio.
  try {
    const { data: quedas, error: eQ } = await supabase.rpc('matricula_selo_queda', { p_pontos: 10 });
    if (eQ) problemas.push({ fonte: 'QA', tipo: 'vigia de matrícula NÃO avaliado', detalhe: `matricula_selo_queda: ${eQ.message}` });
    for (const q of quedas || []) {
      problemas.push({ fonte: q.fonte, tipo: 'matrícula caiu',
        detalhe: `${q.pct_hoje}% dos ${q.ativos} lotes com matrícula (era ${q.pct_melhor_7d}% em ${q.dia_melhor}). Abra 2 lotes sem o selo e veja se a página mostra o documento.` });
    }
  } catch (e) {
    problemas.push({ fonte: 'QA', tipo: 'vigia de matrícula NÃO avaliado', detalhe: String(e?.message || e) });
  }
  // Foto diária do acervo ativo (imóvel E veículo) para o gráfico "Mercado" do admin (26/10). Dia sem foto
  // vira buraco na média do mês, não zero — por isso só loga.
  try {
    const { error: eEst } = await supabase.rpc('snapshot_acervo_estoque');
    if (eEst) console.error('snapshot_acervo_estoque:', eEst.message);
  } catch (e) { console.error('snapshot_acervo_estoque:', e?.message); }
  // Comparação com o piso APRENDIDO (mediana*0.5; tem_baseline já exige volume >= 20 p/ não
  // falsar em fonte minúscula). Compara o TOTAL do último scrape (imune à Seção D).
  // Auditoria 17/11, item 6: site fora do ar / leiloeiro sem lote com prova nas 3 últimas medições
  // vira explicação '[auto]' (7 dias) — sai da lista de suspeitas sem investigação manual.
  try {
    const { data: auto, error: eAuto } = await supabase.rpc('fonte_explicar_automatico');
    if (eAuto) console.error('fonte_explicar_automatico:', eAuto.message);
    else if (auto?.length) console.log('[monitor-fontes] explicadas automaticamente:', auto.map(a => `${a.fonte}:${a.tipo}`).join(', '));
  } catch (e) { console.error('fonte_explicar_automatico:', e?.message); }
  // Painel "precisa de você" lê as fontes zeradas do cache (12/12): recalcula logo depois das explicações automáticas.
  {
    const { error: eCache } = await supabase.rpc('cache_resumo_aquecer');
    if (eCache) console.error('cache_resumo_aquecer:', eCache.message);
  }
  // Lista da função que DESCONTA expiração legítima: o que ela não acusa vai para o balde
  // informativo. Não leu → null, e tudo fica em "agir" (falha fechada, não silêncio).
  let pendentes = null;
  try {
    const { data: pend, error: ePend } = await supabase.rpc('fonte_regressao_pendente');
    if (ePend) console.error('fonte_regressao_pendente:', ePend.message);
    else pendentes = new Set((pend || []).map(r => r.fonte));
  } catch (e) { console.error('fonte_regressao_pendente:', e?.message); }
  try {
    const { data: aprend } = await supabase.rpc('fonte_baseline_aprendida');
    for (const b of aprend || []) {
      if (!b.tem_baseline) continue;
      if (problemas.some(p => p.fonte === b.fonte)) continue;  // já sinalizado (A/B/C) — não empilha
      const u = ultima[b.fonte];
      if (!u || typeof u.total !== 'number') continue;
      if (u.total < b.ativos_piso) {
        problemas.push({ fonte: b.fonte, tipo: 'acervo abaixo do normal aprendido',
          detalhe: `último scrape ${u.total} < piso aprendido ${b.ativos_piso} (normal ~${b.ativos_mediana}, mín ${b.ativos_min} em ${b.n_amostras} runs)` });
      }
    }
  } catch { /* aprendizado é aditivo — nunca derruba o monitor */ }

  // C3b) ESTRUTURA DO CATÁLOGO (#501, 01/12): o /api/catalogo-impressao-cron (17h40 UTC) grava a impressão da home
  // de cada site; aqui entra o que mudou e se CONFIRMOU em 2 dias (layout trocado / links de lote sumiram) — o
  // aviso chega ANTES do scraper zerar. Falha ao ler vira problema: "não consegui checar" não é "íntegro".
  {
    const { data: mud, error: eMud } = await supabase.rpc('catalogo_mudanca_pendente');
    if (eMud) problemas.push({ fonte: 'ESTRUTURA DO CATÁLOGO', tipo: 'checagem falhou', detalhe: `catalogo_mudanca_pendente: ${eMud.message}` });
    for (const m of mud || []) {
      problemas.push({ fonte: m.tipo === 'sem_medicao' ? 'ESTRUTURA DO CATÁLOGO' : `${m.fontes} · ${m.host}`,
        tipo: m.tipo === 'layout_trocou' ? 'layout do catálogo mudou' : m.tipo === 'links_sumiram' ? 'links de lote sumiram da home' : 'impressão do catálogo sem medição',
        detalhe: m.detalhe });
    }
  }

  // C4) INVARIANTES DE FUNCIONALIDADE (QA — "bug bounty" de features). Asserções por
  //     botão/feature (RPC qa_invariantes) com LIMITE calibrado p/ 0 falso-positivo hoje;
  //     alerta quando um invariante REGRIDE: documento trocado, avaliação mis-read, valor
  //     sentinela, perfil sem role, ou uma lacuna de captura que CRESCEU além do teto.
  //     Complementa a Seção C (acervo/quantidade) com CORRETUDE por funcionalidade. Aditivo.
  //     25/08: este bloco lia `const { data: inv }` SEM checar `error`, e o `catch` vazio
  //     engolia o resto. Quando `qa_invariantes()` passou de 11,7s e cruzou o teto de 8s do
  //     PostgREST (service_role tem rolconfig nulo e herda o authenticator), `inv` vinha
  //     NULO, o laco nao iterava, e o monitor concluia que NENHUM dos 48 invariantes tinha
  //     alerta: a trava de corretude do produto desarmada em silencio. Agora falha ao ler e
  //     PROBLEMA relatado, nunca "nada a reportar" — e cronometramos, porque nao havia
  //     numero nenhum sobre o custo desta chamada ate ela quebrar na cara do cliente.
  // MEDICAO CARA, FORA DO CAMINHO DO CLIQUE. `pino_generico_como_rua` custa ~2,8s: rodar
  // isso a cada abertura do /admin comeria metade do teto de 8s que o conserto de hoje
  // recuperou. Medimos AQUI, uma vez por dia, e o invariante le o numero gravado. Tem que
  // vir ANTES do rpc abaixo — senao o painel mostra a medicao de ontem.
  try {
    const { data: pinos, error: ePin } = await supabase.rpc('qa_pinos_genericos');
    if (ePin) {
      problemas.push({ fonte: 'QA', tipo: 'medicao de pinos genericos falhou',
        detalhe: `${ePin.message}. O invariante pino_generico_como_rua vai acusar 9999 ate voltar a ser medido — de proposito.` });
    } else {
      const { error: eGrava } = await supabase
        .from('qa_medida_externa')
        .upsert({ chave: 'pino_generico_como_rua', valor: pinos, medido_em: new Date().toISOString() },
                { onConflict: 'chave' });
      if (eGrava) console.error('[qa] nao gravou a medicao de pinos genericos:', eGrava.message);
    }
  } catch (e) {
    problemas.push({ fonte: 'QA', tipo: 'medicao de pinos genericos falhou', detalhe: String(e?.message || e) });
  }

  let msInv = null, msServidor = null, invOk = false, invResultado = null;
  try {
    const t0 = Date.now();
    // `qa_invariantes_medido` devolve os MESMOS invariantes mais o custo do painel
    // cronometrado DENTRO do banco. Os dois numeros existem porque eles respondem
    // perguntas diferentes, e ate 31/08 so havia um: a rodada gravou 7.109 ms e o
    // painel, medido no servidor, custava 3.1 s — ~4 s eram o PERCURSO (handshake,
    // pooler, PostgREST, volta). O invariante chamava os 7,1 s de "painel lento", e
    // quem fosse agir otimizaria invariante deixando intacta a metade maior.
    const { data: inv, error: eInv } = await supabase.rpc('qa_invariantes_medido');
    msInv = Date.now() - t0;
    // Vem repetido em todas as linhas (e o mesmo valor); ler a primeira basta.
    const bruto = inv?.[0]?.ms_servidor;
    msServidor = Number.isFinite(Number(bruto)) ? Number(bruto) : null;
    if (eInv) {
      problemas.push({ fonte: 'QA', tipo: 'invariantes NAO avaliados',
        detalhe: `falha ao ler qa_invariantes_medido apos ${msInv}ms: ${eInv.message}. As assercoes de corretude nao rodaram nesta rodada — silencio aqui NAO significa acervo sao.` });
    } else {
      invOk = true;
      // A aba Qualidade do /admin abre por ESTE resultado (28/09) — recalcular na hora do clique
      // custava 5-10 s e estourava o teto de 8 s do `authenticated`.
      invResultado = (inv || []).map(({ ms_servidor, ...resto }) => resto);
      for (const i of inv || []) {
        if (i.status !== 'alerta') continue;
        problemas.push({ fonte: 'QA', tipo: `invariante ${i.chave}`,
          detalhe: `${i.titulo}: ${i.valor} (limite ${i.limite}; ${i.gravidade})` });
      }
    }
  } catch (e) {
    problemas.push({ fonte: 'QA', tipo: 'invariantes NAO avaliados',
      detalhe: `excecao ao ler qa_invariantes: ${String(e?.message || e)}` });
  }
  // A medicao alimenta o invariante `qa_invariantes_lenta`, que acusa a aproximacao ANTES de
  // virar 500 na tela. Sem medicao ha 3+ dias ele devolve 9999 e acusa tambem — "nao consegui
  // checar" reprova, nao aprova.
  //
  // DOIS numeros, de proposito (31/08):
  //   `ms`          ponta a ponta — e o que arrisca estourar o teto de 8s do PostgREST.
  //   `ms_servidor` custo do painel em si — e o que se otimiza mexendo em invariante.
  // O invariante julga `coalesce(ms_servidor, ms)`, entao com a medicao nova ele fala do
  // PAINEL; sem ela (linhas anteriores a 31/08) cai no comportamento antigo em vez de cegar.
  // `ms_servidor` nulo aqui NAO e detalhe: significa que a RPC nova nao respondeu como o
  // esperado, e ai o invariante volta a medir painel+rede junto — por isso deixa rastro.
  if (msInv !== null) {
    if (invOk && msServidor === null) {
      console.error('[qa] qa_invariantes_medido nao devolveu ms_servidor — o invariante volta a medir painel+rede junto');
    }
    const { error: eMedida } = await supabase
      .from('qa_invariantes_execucao')
      .insert({ ms: msInv, ok: invOk, ms_servidor: msServidor, resultado: invResultado });
    if (eMedida) console.error('[qa] nao gravou a duracao dos invariantes:', eMedida.message);
  }

  // D) VARREDURA "só Brasil" pós-geocode (rede Superbid). O guard do scraper
  //    (ehEstrangeiroPelaCidade) reconhece estrangeiro pela CIDADE, mas só se ela já vier
  //    preenchida na coleta; lotes internacionais que chegam com cidade VAZIA passam o
  //    guard e a cidade é preenchida DEPOIS (geocode) — furo confirmado em 18/07 (6 lotes
  //    do Paraguai). Aqui, com a cidade já resolvida, aplicamos a MESMA lógica e
  //    DESATIVAMOS quem não é município BR. Olha TODOS os lotes destas fontes, com UF vazia
  //    OU preenchida — achado em 17/09 (SBID21 gravou Lima/Peru como se fosse do Paraná)
  //    provou que o sufixo extraído da localização estrangeira pode coincidir com uma UF
  //    brasileira real e furar o guard de UF no save. Teto de 50 evita que um erro de
  //    dataset zere o acervo.
  try {
    const FONTES_INTL = ['SUPERBID', 'SBID9', 'SBID21', 'SOLD'];
    const normCidadeBR = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const CIDADES_BR = new Set(Object.keys(MUNICIPIOS).map(k => normCidadeBR(k.split('|')[1])));
    const { data: candidatos } = await supabase
      .from('imoveis_leilao')
      .select('id, fonte, cidade, estado')
      .eq('ativo', true)
      .in('fonte', FONTES_INTL)
      .not('cidade', 'is', null)
      .neq('cidade', '');
    const estrangeiros = (candidatos || []).filter(im => {
      const c = normCidadeBR(im.cidade);
      return c.length >= 3 && !CIDADES_BR.has(c);
    });
    if (estrangeiros.length && estrangeiros.length <= 50) {
      const { error: eDesat } = await supabase
        .from('imoveis_leilao')
        .update({ ativo: false })
        .in('id', estrangeiros.map(im => im.id));
      if (!eDesat) {
        const porFonte = {};
        for (const im of estrangeiros) porFonte[im.fonte] = (porFonte[im.fonte] || 0) + 1;
        for (const [fonte, n] of Object.entries(porFonte)) {
          problemas.push({ fonte, tipo: 'lote estrangeiro desativado', detalhe: `${n} lote(s) fora do Brasil (cidade não é município BR) desativado(s) automaticamente` });
        }
      }
    } else if (estrangeiros.length > 50) {
      // Muitos de uma vez = provável erro de dataset/normalização. NÃO desativa; só alerta.
      problemas.push({ fonte: 'rede Superbid', tipo: 'varredura estrangeiros suspensa', detalhe: `${estrangeiros.length} lotes marcados como não-BR (acima do teto de 50) — verificar dataset antes de desativar` });
    }
  } catch { /* varredura é aditiva — nunca derruba o monitor */ }

  const baldes = separarEmBaldes(problemas, pendentes);
  const relevantes = [...baldes.agir, ...baldes.fora];
  if (!relevantes.length) {
    // condição limpa (o balde informativo "sem lote" sozinho não dispara e-mail): zera o estado p/ que uma recorrência futura volte a avisar.
    const st = await lerEstadoAlerta(supabase, 'monitor_fontes');
    if (!st || st.assinatura !== '') await gravarEstadoAlerta(supabase, 'monitor_fontes', '', null);
    return new Response(JSON.stringify({ ok: true, problemas: 0, sem_lote: baldes.sem_lote.length, fontes: Object.keys(ultima).length, gemeos, gemeosLeiloeiro, gemeosVlance, gemeosMesmaFonte, gemeosEntreLeiloeiros, gemeosMatricula, gemeosCoanuncio, gemeosComprei, gemeosVeiculos }), {
      headers: { 'Content-Type': 'application/json' },
    });
  }

  // Dedup: assinatura = conjunto ordenado de (fonte:tipo). Ignora o texto volátil do
  // detalhe (contadores de horas/imóveis) p/ não parecer "mudança" a cada dia.
  // Só os baldes que pedem atenção entram: leiloeiro que esvaziou não reabre o e-mail.
  const assinatura = relevantes.map(p => `${p.fonte}:${p.tipo}`).sort().join('|');
  const estado = await lerEstadoAlerta(supabase, 'monitor_fontes');
  const mudou = !estado || estado.assinatura !== assinatura;
  // `invariantes NAO avaliados` entra aqui de proposito: sem o heartbeat, o dedup por
  // assinatura mandaria UM e-mail no dia em que a trava de corretude caiu e depois ficaria
  // quieto enquanto ela seguisse caida — silencio de novo, so que mais educado.
  const outageSerio = baldes.agir.some(p => /coleta parada|falhou|sem coleta|sem acervo|invariantes NAO avaliados/i.test(p.tipo));
  const heartbeat = outageSerio && estado?.enviado_em &&
    (Date.now() - new Date(estado.enviado_em).getTime()) > REENVIO_DIAS * 86400000;
  const enviar = mudou || heartbeat;
  let emailEnviado = false; // vira true só com HTTP ok do Resend — é o que libera gravar o estado

  const agora = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  // Central de alertas (10/12): em vez do e-mail próprio, o retrato vira UMA linha no Admin → 🔔 Alertas e sai no
  // resumo do health-check. O e-mail antigo abaixo só roda se a central não respondeu (falha aberta).
  let viaEmail = enviar;
  if (enviar) {
    const { registrarAlerta } = await import('./_alertas.js');
    const lista = (t, l) => l.length ? `${t}: ${l.map((p) => `${p.fonte} (${p.tipo})`).join(', ')}` : '';
    const reg = await registrarAlerta({
      chave: 'fontes:monitor', origem: 'fontes', nivel: baldes.agir.length ? 'agir' : 'saber',
      titulo: `Fontes de leilão: ${baldes.agir.length} para agir · ${baldes.fora.length} fora do ar`,
      detalhe: [lista('Agir', baldes.agir), lista('Fora do ar', baldes.fora)].filter(Boolean).join(' — '),
      link: `${APP_URL}/#/admin`,
    });
    if (reg.registrado) { emailEnviado = true; viaEmail = false; }
  }
  if (viaEmail && RESEND_KEY) {
    const linha = (p, cor) => `
      <tr>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;font-weight:700">${p.fonte}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee;color:${cor}">${p.tipo}</td>
        <td style="padding:8px 12px;border-bottom:1px solid #eee">${p.detalhe}</td>
      </tr>`;
    const secao = (titulo, nota, lista, cor) => !lista.length ? '' : `
          <h3 style="margin:20px 0 4px;color:${cor}">${titulo} (${lista.length})</h3>
          <p style="margin:0 0 8px;color:#64748b;font-size:13px">${nota}</p>
          <table style="width:100%;border-collapse:collapse;font-size:14px"><tbody>${lista.map(p => linha(p, cor)).join('')}</tbody></table>`;
    const html = `
      <div style="font-family:sans-serif;max-width:640px;margin:0 auto">
        <div style="background:${baldes.agir.length ? '#dc2626' : '#d97706'};color:white;padding:20px;border-radius:8px 8px 0 0">
          <h2 style="margin:0">Fontes de leilão: ${baldes.agir.length} para agir · ${baldes.fora.length} fora do ar</h2>
          <p style="margin:8px 0 0;opacity:.9">${agora} (BRT)</p>
        </div>
        <div style="background:#fff;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;padding:20px">
          ${secao('🔴 Agir — quebrou do nosso lado', 'Parser, API ou coleta parada: é aqui que se conserta.', baldes.agir, '#dc2626')}
          ${secao('🟠 Site fora do ar ou bloqueando o robô', 'Não há parser a consertar. Se persistir, é caso de pedir feed ao leiloeiro.', baldes.fora, '#d97706')}
          ${secao('⚪ Sem lote — leilão aconteceu ou já explicado', 'Informativo: acervo abaixo do normal que a checagem com expiração não acusa. Não dispara e-mail sozinho.', baldes.sem_lote, '#64748b')}
          <p style="margin-top:16px;color:#64748b;font-size:13px">O acervo dessas fontes continua no ar (o scraper não apaga em coleta ruim).</p>
          <a href="${APP_URL}/#/admin" style="display:inline-block;margin-top:8px;background:#0D63DB;color:white;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:700">Abrir Admin →</a>
        </div>
      </div>`;
    try {
      const rEmail = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: FROM_EMAIL, to: ADMIN_EMAIL, subject: `${baldes.agir.length ? '🔴' : '🟠'} BidPro — fontes: ${baldes.agir.length} para agir · ${baldes.fora.length} fora do ar`, html }),
      });
      emailEnviado = rEmail.ok;
      if (!rEmail.ok) console.error('[monitor-fontes] Resend HTTP', rEmail.status, String(await rEmail.text().catch(() => '')).slice(0, 200));
    } catch (e) { console.error('[monitor-fontes] Resend exceção:', String(e?.message || e).slice(0, 200)); }
  }

  // SÓ marca como "avisado" quando o e-mail REALMENTE saiu (07/08). Antes o estado era gravado
  // incondicionalmente: um soluço do Resend (ou RESEND_KEY ausente) enterrava o alerta para
  // sempre, porque a assinatura já constava como enviada e a próxima rodada via "nada novo".
  // Uma fonte degradada perdia a única boca que tinha. Sem envio, não grava → re-tenta amanhã.
  if (enviar && emailEnviado) await gravarEstadoAlerta(supabase, 'monitor_fontes', assinatura, new Date().toISOString());

  return new Response(JSON.stringify({ ok: true, problemas: problemas.length, agir: baldes.agir.length, fora: baldes.fora.length, sem_lote: baldes.sem_lote.length, enviado: emailEnviado, alerta_pendente: enviar && !emailEnviado, detalhes: problemas, gemeos, gemeosLeiloeiro, gemeosVlance, gemeosMesmaFonte, gemeosEntreLeiloeiros, gemeosMatricula, gemeosCoanuncio, gemeosComprei, gemeosVeiculos }), {
    headers: { 'Content-Type': 'application/json' },
  });
}
