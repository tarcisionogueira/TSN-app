/**
 * /api/apurar-resultado-leilao-cron — a cada 3 horas (era 1x/dia às 18h Brasília até 23/09: apurava
 *   50–90 lotes/dia contra ~350/dia entrando na janela de 3 dias — a maioria vencia sem ser olhada), apura o
 * RESULTADO REAL de cada leilão que encerrou hoje: teve lance (vendido, com valor quando a
 * página publica) ou não (sem lance/deserto). Pedido do dono (20/09): aprender quais praças são
 * mais disputadas e, sobretudo, identificar os lotes SEM lance para propor compra direta ao
 * leiloeiro — "no próprio site do leiloeiro que já faz a busca ele consta os lances... ao final
 * do dia ele acessar e puxar o lance dado e se consta o status de vendido ou sem licitantes".
 *
 * Diferente da coleta em massa (que só lê a LISTAGEM), este cron revisita a PÁGINA DE CADA LOTE
 * individualmente — mesma infraestrutura de fetch+Bright Data de `enriquecer-lote.js` — porque
 * o resultado do leilão só aparece ali, não na busca geral.
 *
 * JANELA: dos ÚLTIMOS 10 DIAS desde 24/09 (era 3; não só hoje) — cobre o lote de hoje E dá 2 dias de reforço para
 * quem falhou (fonte fora do ar, sem cota do Bright Data naquele dia). Teto de tentativas evita
 * martelar para sempre uma página que nunca resolve.
 *
 * NUNCA INFERE: só grava `resultado_leilao` quando a própria página afirma (ver
 * `_resultado-leilao.js`). Sem sinal confiável, grava `indeterminado` — distinto de NULL (ainda
 * não apurado) e distinto de `sem_lance` (a página disse que não teve lance).
 *
 * IMÓVEIS + VEÍCULOS no MESMO run (21/09, pedido do dono: "tanto para veículos como para
 * imóveis"): o filtro de veículo era só INFERÊNCIA por data ("leilão negativo" em
 * BuscaVeiculos.jsx e o gate de api/propor-veiculo-leiloeiro.js) — mesma limitação que os
 * imóveis tinham antes de 20/09. `apurarResultadoDoTexto`/`fetchLote` são genéricos (texto e
 * URL, sem nada imóvel-específico), então uma segunda passada aqui — orçamento de tempo
 * COMPARTILHADO, sem cron novo — cobre os dois acervos com o mesmo código de apuração.
 */
export const config = { runtime: 'nodejs', maxDuration: 280 };

import { isCronAuthorized } from './_auth.js';
import { fetchLote } from './enriquecer-lote.js';
import { apurarResultadoDoTexto, patchDaApuracao } from './_resultado-leilao.js';
import { idLoteLeilaoEletronico, buscarRealTimeLeilaoEletronico, achadoDoRealTimeLeilaoEletronico, alvoTenantRealTime, buscarRealTimeTenant } from './_resultado-leilaoeletronico.js';
import { fontesCobertasPeloResidencial, FONTES_APURACAO_RESIDENCIAL, HB_APURACAO } from './_residencial.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const MAX_TENTATIVAS = 3;
const LOTE_TAMANHO = 250;
const ORCAMENTO_MS = 250000; // corta antes do maxDuration de 280s, sobra pra responder

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

const ehVendaDireta = (m) => /venda[_\s-]?(direta|online)/i.test(String(m || ''));

// FONTES QUE ESTE MÉTODO (fetch de texto + regex) NUNCA VAI CONSEGUIR APURAR — duas causas
// raiz diferentes, achadas ao vivo, mas o mesmo efeito: melhor NÃO tentar do que gerar ruído.
//   • PESTANA / EDITAL_DJEN (21/09): `url_lote`/`link_edital` NÃO é a página do lote — é a
//     AGENDA do leilão inteiro (PESTANA: até 1.070 lotes compartilhando a mesma URL) ou a
//     HOMEPAGE do leiloeiro (EDITAL_DJEN). A cláusula padrão de "condições de venda"/"despesas
//     do arrematante", presente em QUALQUER edital, casava com o sinal de venda e marcava
//     'vendido' falso (10 lotes PESTANA no primeiro dia — reset em
//     supabase/migrations/reset_resultado_leilao_falso_positivo.sql).
//   • SODRE (21/09, achado do dono com print — "HONDA CG 160 CARGO" mostrando VENDIDO/R$9.000
//     na página, apurado como indeterminado por nós): confirmado ao vivo que a página é um
//     Nuxt SSR cujo HTML estático não contém a palavra "vendido" em lugar NENHUM — nem no texto
//     visível nem em atributo/JSON de topo. O resultado do lote só existe depois de hidratação
//     JS (ou numa chamada de API separada que só o navegador faz) — sem headless browser aqui,
//     não tem como ler. Todas as 44 tentativas SODRE (1 imóvel + 43 veículos) deram
//     'indeterminado', nunca um falso 'vendido' — mas por isso mesmo SODRE nunca teria "sem
//     lance" real: ficaria pra sempre empurrando ruído pro filtro "Sem lance" (que agora
//     também mostra indeterminado — pedido do dono, mesma sessão). Fica de fora até termos
//     como ler a página renderizada (ex.: reaproveitar Puppeteer do scraper principal).
//   • CEF/Caixa (21/09): confirmado ao vivo (fetchLote direto no lote real) que o fetch direto
//     falha — IP do servidor bloqueado, mesma causa já documentada em enriquecer-lote.js.
//     PRIMEIRA hipótese (mesmo dia): seria só orçamento — sub-cota `geral` do Bright Data
//     estava travada em 40/semana desde 03/09 (quando só tinha 2 consumidores) e este cron
//     virou o 3º sem rebalancear; subida pra 150/semana (dentro dos 210 créditos já pagos e
//     ociosos do teto global de 720). TESTADO DE NOVO com a cota disponível: `via:"fail"`,
//     `html_len:0` — o Bright Data CHEGOU à Caixa e voltou vazio mesmo assim. Não é mais
//     orçamento: `venda-imoveis.caixa.gov.br` é um site ASP clássico, provavelmente dependente
//     de sessão (cookie de navegação prévia pela busca) — abrir o link do lote direto, mesmo
//     via proxy residencial, não basta. Diferente de PESTANA/EDITAL_DJEN, a URL do lote é 1:1
//     (não é o problema); o bloqueio é de acesso mesmo. Sub-cota `geral` maior continua valendo
//     — beneficia os outros 2 consumidores que a compartilham (enriquecer-datas-cron.js,
//     enriquecer-backfill-cron.js), só não resolveu CEF.
//   · CEF É APURADA EM OUTRO LUGAR desde 23/09 — sem acessar a Caixa: o gatilho
//     `trg_cef_sem_lance_por_relistagem` lê o CSV diário (leilão/licitação que volta como venda
//     online/direta = SEM LANCE). Continua fora daqui porque a página de detalhe segue fechada.
// SUPERBID/SOLD (23/09): a página lida por regex deu 10 'vendido' FALSOS em 21-22/09 — o valor
// gravado era o lance mínimo e a API mostrou totalBids=0 (3 conferidos, um deles retirado).
// Apurados agora pela offer-query do IP residencial (scripts/apurar-superbid-residencial.mjs),
// que tem nº de lances, vencedor e reserva. Tirar daqui também para de gastar o proxy ISP.
// KRONLEILOES (24/09): Superbid white-label — página montada no navegador (fetch e Bright Data só
// trazem a casca); apurada pela offer-query no runner residencial, como SUPERBID/SOLD.
// + lojas da rede Superbid (06/10): página montada no navegador; apuração pela offer-query no
// runner residencial (scripts/apurar-superbid-residencial.mjs). Aqui só gastavam cota em 'indeterminado'.
const FONTES_APURACAO_NAO_CONFIAVEL = new Set(['PESTANA', 'EDITAL_DJEN', 'SODRE', 'CEF', 'SUPERBID', 'SOLD', 'KRONLEILOES', 'JMFLEILOES', 'TOTALLEILOES', 'DILSONMOREIRA', 'CREPALDI', 'SBID9', 'SBID21']);

// Mesma lista acima, mas pronta pro operador `not.in` do PostgREST — aplicada DENTRO da
// consulta SQL (não só depois em JS). Achado 21/09: aplicar só em JS deixava o `LIMIT 250`
// ser consumido pelas 587 linhas candidatas de PESTANA + 587 de CEF ANTES do filtro rodar,
// varrendo o lote inteiro e sobrando zero vaga pro dia inteiro para fontes menores (SATO,
// CALIL, KRONLEILOES, LEILOTECH, FRAZAO, TORRES3, VIP, SUPERBID, APICE, GRUPOLANCE,
// HASTAPUBLICA, LANCEJA, LEFFA, AGOSTINHO, CERULI, RIGOLONLEILOES, ROCHALEILOES,
// SIMONLEILOES, FRANCOLEILOES — todas com 100% "não apurado", zero tentativas). Excluir na
// própria query devolve essas vagas pra quem tem URL de lote real e pode ser lido.
// FILA JUSTA (24/09): nunca tentado primeiro; entre iguais, o que foi olhado há mais tempo.
const ORDEM_FILA = 'resultado_apuracao_tentativas.asc,resultado_apurado_em.asc.nullsfirst';

const FONTES_EXCLUIDAS_SQL = `fonte=not.in.(${[...FONTES_APURACAO_NAO_CONFIAVEL].join(',')})`;

// Apura um LOTE de candidatos (imóvel ou veículo — mesma forma mínima: id, url do lote,
// tentativas já feitas) contra a MESMA tabela de origem. `T0`/`orcamentoRestante` são
// compartilhados entre as duas passadas (imóveis primeiro, veículos com o que sobrar).
// `tentarProxyIsp` (22/09, pedido do dono): só os VEÍCULOS passam true — 831 candidatos
// SUPERBID no backlog, a sub-cota diária do Web Unlocker (25/dia, compartilhada com outros 2
// crons) nunca daria conta. Imóveis já ficaram saudáveis com o fix de ordenação/filtro de
// ativo (21/09) e continuam só nas cotas normais — sem motivo pra gastar o proxy ISP ali.
// 24/09: 4 páginas ao mesmo tempo (era 1 por vez, até 9 s cada) — mesma fila, mesmo orçamento.
const PARALELO = 4;

async function apurarLote(tabela, candidatos, T0, orcamentoRestante, tentarProxyIsp = false) {
  let vendidos = 0, semLance = 0, indeterminados = 0, semUrl = 0, semConteudo = 0, semCota = 0, abertos = 0, cancelados = 0, removidos = 0, cortado = false;
  // LEILÃO ELETRÔNICO lê pela API do site, numa chamada só para o lote inteiro (30/10 — ver
  // _resultado-leilaoeletronico.js: o HTML é modelo e o genérico lia "Sem lance" em lote arrematado).
  // Falhou a leitura → esses lotes NÃO caem no genérico: ficam como "sem conteúdo" (rodízio).
  let realTimeLE = new Map(), erroLE = null;
  const idsLE = candidatos.map(c => idLoteLeilaoEletronico(c.alvo)).filter(Boolean);
  if (idsLE.length) {
    try { realTimeLE = await buscarRealTimeLeilaoEletronico(idsLE, { proposito: 'geral' }); }
    catch (e) { erroLE = e; console.error('[apurar-resultado-leilao] leilaoeletronico API:', String(e?.message || e).slice(0, 200)); }
  }
  // Outros tenants da mesma plataforma (#391): uma chamada por domínio, só direta. Domínio que falhar fica fora do
  // mapa e os lotes dele seguem pelo leitor genérico (que desde 30/10 já não lê o "Sem lance" do modelo).
  const realTimeTen = new Map();
  const porHost = new Map();
  for (const c of candidatos) { const a = alvoTenantRealTime(c.alvo); if (a) porHost.set(a.host, [...(porHost.get(a.host) || []), a.id]); }
  for (const [host, ids] of porHost) {
    try { realTimeTen.set(host, await buscarRealTimeTenant(host, ids)); }
    catch (e) { console.warn('[apurar-resultado-leilao] tenant', host, String(e?.message || e).slice(0, 160)); }
  }
  const fila = [...candidatos];
  const trabalhador = async () => { while (fila.length) {
    const c = fila.shift();
    if (Date.now() - T0 > orcamentoRestante) { cortado = true; break; }
    const tentativas = (Number(c.resultado_apuracao_tentativas) || 0) + 1;
    if (!c.alvo || !/^https?:\/\//.test(c.alvo)) {
      semUrl++;
      await sb(`${tabela}?id=eq.${encodeURIComponent(c.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ resultado_leilao: 'indeterminado', resultado_apurado_em: new Date().toISOString(), resultado_apuracao_tentativas: tentativas }) }).catch(() => {});
      continue;
    }
    const tenant = alvoTenantRealTime(c.alvo);
    const gTen = tenant ? realTimeTen.get(tenant.host)?.get(tenant.id) : null;
    if (gTen) {
      const achadoT = achadoDoRealTimeLeilaoEletronico(gTen);
      const patchT = patchDaApuracao(achadoT, { tabela, tentativasAntes: c.resultado_apuracao_tentativas, religarSeNaoVendido: !!c.religarSeNaoVendido });
      if (achadoT?.aberto) abertos++;
      else if (achadoT?.resultado === 'cancelado') cancelados++;
      else if (achadoT?.resultado === 'vendido') vendidos++;
      else if (achadoT?.resultado) semLance++;
      else indeterminados++;
      await sb(`${tabela}?id=eq.${encodeURIComponent(c.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patchT) }).catch(() => {}); // padrao-ok: mesmo padrão do ramo do Leilão Eletrônico; falhar só repete o lote na próxima rodada
      continue;
    }
    const idLE = idLoteLeilaoEletronico(c.alvo);
    if (idLE) {
      const g = realTimeLE.get(idLE);
      if (!g) {
        if (erroLE?.semCota) semCota++; else semConteudo++;
        await sb(`${tabela}?id=eq.${encodeURIComponent(c.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ resultado_apurado_em: new Date().toISOString() }) }).catch(() => {}); // padrao-ok: carimbo de rodízio, igual ao ramo sem conteúdo abaixo
        continue;
      }
      const achadoLE = achadoDoRealTimeLeilaoEletronico(g);
      const patchLE = patchDaApuracao(achadoLE, { tabela, tentativasAntes: c.resultado_apuracao_tentativas, religarSeNaoVendido: !!c.religarSeNaoVendido });
      if (achadoLE?.aberto) abertos++;
      else if (achadoLE?.resultado === 'cancelado') cancelados++;
      else if (achadoLE?.resultado === 'vendido') vendidos++;
      else if (achadoLE?.resultado) semLance++;
      else indeterminados++;
      await sb(`${tabela}?id=eq.${encodeURIComponent(c.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patchLE) }).catch(() => {}); // padrao-ok: mesmo padrão do PATCH final do laço; falhar só repete o lote na próxima rodada
      continue;
    }
    let html = '';
    // fetchLote() já resolve/loga suas próprias falhas (direto→BrightData→proxy ISP→'fail');
    // este catch só protege contra um throw inesperado fora desse contrato — html='' cai no
    // ramo de "sem conteúdo" logo abaixo, honesto (não conta tentativa, não afirma resultado).
    let via = '';
    try { ({ html, via } = await fetchLote(c.alvo, { proposito: 'geral', tentarProxyIsp })); } catch { html = ''; } // padrao-ok: fetchLote já loga a falha real; ver comentário acima
    if (!html && via === 'gone') {
      // Página APAGADA pela fonte (HTTP 410): o resultado nunca será lido. Indeterminado e fora da
      // fila de vez (tentativas no teto) — antes ficava em "sem conteúdo", voltando a cada 3 h para
      // sempre e pedindo Bright Data (7 veículos LJUD de 29-30/09 presos assim em 06/10).
      removidos++;
      await sb(`${tabela}?id=eq.${encodeURIComponent(c.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ resultado_leilao: 'indeterminado', resultado_apurado_em: new Date().toISOString(), resultado_apuracao_tentativas: MAX_TENTATIVAS }) }).catch(() => {}); // padrao-ok: mesmo padrão do ramo semUrl; falhar só repete o lote na próxima rodada
      continue;
    }
    if (!html) {
      // Sem conteúdo (fonte fora do ar, bloqueio, sem cota do dia): NÃO conta como tentativa,
      // mas CARIMBA a hora (24/09). Sem isso o lote voltava ao topo da fila em toda rodada e,
      // somado aos indeterminados retentados, os mesmos ~250 ocupavam o lote inteiro: medido
      // em 24/09, 517 imóveis na janela com ZERO tentativas e 620 que saíram dela sem nenhuma.
      // A fila agora ordena por tentativas e por esta hora — rodízio, ninguém fica para trás.
      // 24/09: "sem conteúdo" misturava a página que não abriu com o FREIO de orçamento (cota
      // diária 'geral' do Bright Data esgotada — forma #5 do CLAUDE.md). Contados à parte.
      if (via === 'sem_cota') semCota++; else semConteudo++;
      await sb(`${tabela}?id=eq.${encodeURIComponent(c.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ resultado_apurado_em: new Date().toISOString() }) }).catch(() => {}); // padrao-ok: carimbo de rodízio; falhar só repete o lote na próxima rodada
      continue;
    }
    const achado = apurarResultadoDoTexto(html, c.alvo);
    // Lote que a limpeza HORÁRIA já desligou por praça vencida, antes de este cron diário
    // chegar nele (23/09 — ver a consulta de candidatos): se não vendeu, volta ao ar e entra
    // na retenção de 15 dias de `desativar_leiloes_encerrados()`. Vendido/cancelado ficam desligados.
    const patch = patchDaApuracao(achado, { tabela, tentativasAntes: c.resultado_apuracao_tentativas, religarSeNaoVendido: !!c.religarSeNaoVendido });
    if (achado?.aberto) abertos++;
    else if (achado?.resultado === 'cancelado') cancelados++;
    else if (achado?.resultado === 'vendido') vendidos++;
    else if (achado?.resultado) semLance++;
    else indeterminados++;
    await sb(`${tabela}?id=eq.${encodeURIComponent(c.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) }).catch(() => {});
  } };
  await Promise.all(Array.from({ length: PARALELO }, trabalhador));
  return { candidatos: candidatos.length, vendidos, semLance, indeterminados, semUrl, semConteudo, semCota, abertos, cancelados, removidos, cortado };
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) { res.status(401).json({ error: 'não autorizado' }); return; }
  if (!SUPABASE_URL || !SERVICE_KEY) { res.status(500).json({ error: 'Supabase não configurado' }); return; }

  const hojeBRT = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  // JANELA 10 dias (24/09; era 3): a retenção mostra o lote vencido por 15 dias, e com 3 o que
  // não coube na rodada saía da fila sem nunca ser olhado.
  const JANELA_DIAS = 10;
  // SÓ DEPOIS DO DIA DO LEILÃO (24/09). Era `data_fim <= hoje`: o cron de 3 em 3 horas abria a
  // página no PRÓPRIO dia, antes do pregão, lia "indeterminado" e as 3 tentativas acabavam no
  // mesmo dia — resultado nunca mais lido. Medido: FRAZAO 49 de 51 indeterminados apurados no dia
  // do leilão (os 4 sem_lance certos, todos no dia seguinte); ZUK 107 de 131. `data_fim` é data
  // sem hora, então "encerrou" = dia anterior. Veículo tem hora: 3 h de folga após o leilão.
  const desde = new Date(Date.now() - JANELA_DIAS * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const T0 = Date.now();

  // Interruptor no banco (`app_config.brightdata_isp_proxy_ativo`), sem redeploy — pedido do
  // dono (22/09) depois do incidente de build causado pelo `undici` do proxy ISP: se ele der
  // problema em produção (custo, timeout, comportamento inesperado), desligar vira um UPDATE
  // de uma linha, não um commit+deploy. Diferente do padrão de `ativacao-nudge-cron.js` (que
  // é DESLIGADO por padrão e falha fechado), aqui o proxy ISP já está em produção desde 22/09
  // — falha de leitura ou chave ausente mantém o comportamento ATUAL (ligado), pra este
  // interruptor não desligar sozinho uma coisa que já funciona só porque o app_config
  // momentaneamente não respondeu.
  let proxyIspLigado = true;
  try {
    const rFlag = await sb('app_config?key=eq.brightdata_isp_proxy_ativo&select=value');
    const linhas = await rFlag.json().catch(() => []); // padrao-ok: leitura best-effort dentro de try/catch — `proxyIspLigado` já começa com o valor seguro (ligado, comportamento atual) e só muda se a leitura vier completa
    const v = linhas?.[0]?.value;
    if (v !== undefined) proxyIspLigado = String(v).toLowerCase() !== 'false';
  } catch { /* mantém ligado — ver comentário acima */ }

  // ── Imóveis (data_fim é `date`) ──────────────────────────────────────────────────────────
  // Achado ao vivo do dono (21/09): "não está puxando imóveis sem lance" — confirmado, ZERO
  // imóvel ativo tinha `resultado_leilao` preenchido, apesar do cron rodar todo dia. Causa:
  // esta query não filtrava `ativo` (diferente da de veículos, logo abaixo, que sempre filtrou)
  // e ordenava por `data_fim ASC` (mais antigo primeiro) dentro da janela de 3 dias — o site do
  // leiloeiro tira o lote do ar quase assim que o leilão encerra, então os mais ANTIGOS da
  // janela já estão `ativo=false` bem antes dos de HOJE. Resultado medido: dos 250 processados
  // por rodada, 144 eram inativos (0 relevância pro filtro "Sem lance", que só mostra `ativo`)
  // e ZERO eram os 229 ativos-e-vencidos que existiam na mesma janela — o orçamento de tempo
  // (Bright Data é lento) sempre se esgotava no lixo antigo antes de chegar no que importa.
  // Corrigido: filtra `ativo=true` (só o que o cliente pode ver, igual veículos) e ordena
  // DESC (o que venceu HOJE primeiro — é literalmente o pedido: "puxar os leilões que
  // venceram no dia"), com os 2 dias de reforço vindo depois se sobrar orçamento.
  //
  // 22/09 (pedido do dono: "ao buscar vai tirar essa dúvida de indeterminado ou sem lance"):
  // até aqui só reprocessava `resultado_leilao is null` — uma vez marcado 'indeterminado', o
  // cron diário NUNCA mais tentava de novo; só resolvia se um CLIENTE abrisse a tela do imóvel
  // (reapuração on-demand em ImovelDetalhe.jsx). Agora a busca diária também tenta de novo os
  // 'indeterminado' (dentro do mesmo teto de `resultado_apuracao_tentativas` — não vira loop
  // infinito nas fontes que nunca respondem, ex. SODRE, já filtradas à parte).
  // 23/09 (dono: "Sem lance" na BA vazio). CORRIDA ENTRE DOIS ROBÔS: `desativar_leiloes_
  // encerrados()` roda de HORA em hora e desliga o lote assim que a praça vence; este cron roda
  // 1x/dia (21h UTC) e só olhava `ativo=true`. Leilão que acabou de manhã já estava desligado à
  // noite — nunca era apurado, nunca virava "sem lance". Medido na BA, 30 dias: 518 leilões
  // realizados, 50 ativos, 0 apurados. A retenção de 15 dias de 22/09 protegia só o que JÁ
  // tinha sido apurado. Agora entram também os desligados POR PRAÇA VENCIDA (não os
  // "sumiu_da_fonte": esses a fonte tirou do ar) — e o não-vendido é religado (apurarLote).
  // Fontes que o RUNNER RESIDENCIAL cobre (24/09): puladas aqui enquanto o carimbo dele tem < 7
  // dias — a cota do Bright Data sobra para o resto; sem carimbo, voltam para cá (reserva).
  // FREIO DA ROTA PAGA (06/10, pedido do dono: "se usar caminho pago, reduza a frequência"): o mesmo
  // lote só volta à fila 20 h depois da última tentativa (era a cada rodada de 3 h). O "sem cota" já
  // carimba a hora, então o rodízio continua justo — só deixa de martelar a cota `geral` (esgotada
  // em todas as rodadas de 05-06/10, ~190 lotes por rodada) com os mesmos lotes oito vezes por dia.
  const freioPago = new Date(Date.now() - 20 * 3600000).toISOString();
  const doResidencial = await fontesCobertasPeloResidencial(sb, HB_APURACAO, FONTES_APURACAO_RESIDENCIAL);
  const excluidasIm = doResidencial.length ? `fonte=not.in.(${[...FONTES_APURACAO_NAO_CONFIAVEL, ...doResidencial].join(',')})` : FONTES_EXCLUIDAS_SQL;
  const rIm = await sb(`imoveis_leilao?and=(or(ativo.eq.true,suprimido_motivo.eq.praca_vencida),or(modalidade.is.null,modalidade.neq.venda_direta),or(resultado_leilao.is.null,resultado_leilao.eq.indeterminado),or(resultado_apurado_em.is.null,resultado_apurado_em.lt.${freioPago}))&data_fim=gte.${desde}&data_fim=lt.${hojeBRT}&resultado_apuracao_tentativas=lt.${MAX_TENTATIVAS}&${excluidasIm}&select=id,fonte,modalidade,url_lote,link_edital,resultado_apuracao_tentativas,ativo&order=${ORDEM_FILA},data_fim.desc&limit=${LOTE_TAMANHO}`);
  if (!rIm.ok) {
    const detalhe = await rIm.text().catch(() => '');
    console.error('[apurar-resultado-leilao] imoveis', rIm.status, detalhe.slice(0, 300));
    res.status(500).json({ error: 'Falha ao selecionar imóveis', detalhe: detalhe.slice(0, 300) });
    return;
  }
  // VENDA DIRETA sai NA CONSULTA (17/12), não só aqui: filtrada só em JS, ela vinha no TOPO da fila
  // (0 tentativas, nunca carimbada — a apuração não se aplica a proposta) e comia 35 das 250 vagas de
  // TODA rodada, o mesmo defeito do LIMIT que o comentário de 21/09 descreve. O filtro em JS fica como
  // rede para grafias fora do padrão (`venda online`, `venda-direta`).
  const candidatosImoveis = (await rIm.json().catch(() => []))
    .filter(im => !ehVendaDireta(im.modalidade))
    .map(im => ({ id: im.id, alvo: im.url_lote || im.link_edital, resultado_apuracao_tentativas: im.resultado_apuracao_tentativas, religarSeNaoVendido: im.ativo === false }));
  const resumoImoveis = await apurarLote('imoveis_leilao', candidatosImoveis, T0, ORCAMENTO_MS * 0.6);

  // ── Veículos (data_leilao é `timestamptz`, sem praça2/data_fim — usa a própria coluna) ────
  // Veículos das fontes que o runner residencial cobre também saem daqui (06/10): o script de casa/
  // reserva do GitHub passou a apurar veículos, de graça; aqui só gastariam a cota `geral`.
  const desdeISO = new Date(Date.now() - JANELA_DIAS * 86400000).toISOString();
  const agoraISO = new Date(Date.now() - 3 * 3600000).toISOString();
  // Mesma correção de ordem do bloco de imóveis acima: DESC prioriza o que venceu HOJE
  // (o pedido do dono) sobre o backlog dos 2 dias de reforço, evitando que este último
  // esgote o orçamento antes de chegar no lote de hoje. Mesma reabertura de 'indeterminado'
  // do bloco de imóveis acima (22/09).
  const rVe = await sb(`veiculos_leilao?ativo=eq.true&data_leilao=gte.${desdeISO}&data_leilao=lte.${agoraISO}&and=(or(resultado_leilao.is.null,resultado_leilao.eq.indeterminado),or(resultado_apurado_em.is.null,resultado_apurado_em.lt.${freioPago}))&resultado_apuracao_tentativas=lt.${MAX_TENTATIVAS}&${excluidasIm}&select=id,fonte,link_lote,resultado_apuracao_tentativas&order=${ORDEM_FILA},data_leilao.desc&limit=${LOTE_TAMANHO}`);
  let resumoVeiculos = { candidatos: 0, vendidos: 0, semLance: 0, indeterminados: 0, semUrl: 0, semConteudo: 0, cortado: false, erro: null };
  if (!rVe.ok) {
    const detalhe = await rVe.text().catch(() => '');
    console.error('[apurar-resultado-leilao] veiculos', rVe.status, detalhe.slice(0, 300));
    resumoVeiculos.erro = `HTTP ${rVe.status}`;
  } else {
    const candidatosVeiculos = (await rVe.json().catch(() => []))
      .map(v => ({ id: v.id, alvo: v.link_lote, resultado_apuracao_tentativas: v.resultado_apuracao_tentativas }));
    resumoVeiculos = { ...(await apurarLote('veiculos_leilao', candidatosVeiculos, T0, ORCAMENTO_MS, proxyIspLigado)), erro: null };
  }

  // Log incondicional (mesmo princípio já usado em outras rotinas desta base): sem isto, "não
  // havia candidato hoje" e "a rotina parou de rodar" são indistinguíveis de fora.
  // REGISTRO DIÁRIO DOS RESULTADOS (23/12, pedido do dono): recalcula os últimos 35 dias de
  // `mercado_resultado_dia` a partir do que esta e as outras apurações (runner residencial, scripts)
  // gravaram. É o que alimenta o contador do painel admin (% arrematados e índice de disputa).
  // Falha aqui não desfaz a apuração: fica no resumo com o motivo e a próxima rodada recalcula.
  let registro = null;
  try {
    const rReg = await sb('rpc/mercado_resultado_registrar', { method: 'POST', body: '{}' });
    registro = rReg.ok ? { ok: true, linhas: await rReg.json().catch(() => null) } : { ok: false, erro: `HTTP ${rReg.status} ${(await rReg.text().catch(() => '')).slice(0, 200)}` };
  } catch (e) {
    registro = { ok: false, erro: String(e?.message || e).slice(0, 200) };
  }
  if (!registro.ok) console.error('[apurar-resultado-leilao] registro diario', registro.erro);

  const resumo = { imoveis: resumoImoveis, veiculos: resumoVeiculos, proxyIspLigado, registro };
  console.log('[apurar-resultado-leilao]', JSON.stringify(resumo));
  res.status(200).json({ ok: true, ...resumo });
}
