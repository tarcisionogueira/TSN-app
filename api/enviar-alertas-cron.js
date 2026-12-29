/**
 * /api/enviar-alertas-cron — e-mail de oportunidades. Roda TODO DIA das 11h às 11h54 UTC, de 6 em 6 min
 * (= 8h de Brasília). Cada rodada monta a fila do dia (`montarFila`) e trata a frente dela: quem paga
 * primeiro, depois quem espera há mais tempo. Fila vazia = a rodada termina em segundos.
 * Cadência por usuário:
 *   • 1º e-mail (boas-vindas): 24h após criar a conta, em QUALQUER dia — quem se
 *     cadastra no meio da semana não fica sem oportunidade até a segunda seguinte.
 *   • Recorrente: toda SEGUNDA-feira, com trava anti-reenvio de 7 dias — 28 dias para
 *     quem não abriu NENHUM dos últimos 4 envios (RPC alertas_engajamento_lote; pedido
 *     do dono, 10/09: reduzir a cadência de quem não abre em vez de insistir toda semana).
 * Benefício de AMBOS os planos (Explorador e Investidor Pro): ATÉ 12 oportunidades.
 * Quem clicar em "cancelar" para de receber (opt-out via alertas_email.ativo=false).
 *
 * ASSERTIVIDADE (só oportunidades de interesse): quando o cliente tem filtro salvo
 * na busca (praça/tipo/valor/desconto/bairros), o e-mail respeita ESSE perfil e NÃO
 * cai no fallback amplo por estado — melhor não mandar do que mandar irrelevante.
 *
 * Seleção por usuário — CONTRATO PRIMEIRO, REGIÃO DEPOIS (regra do dono, 25/08).
 * Substituiu a divisão fixa de 6+6, que reservava metade do e-mail para sugestão mesmo
 * quando o filtro do cliente tinha material de sobra.
 *   1. CONTRATO — filtros salvos (filtros_salvos). É o que o cliente pediu
 *      explicitamente: entra primeiro e pode levar as 12 vagas, distribuídas ENTRE os
 *      filtros para que um prolífico não engula os outros. Exige TUDO o que ele marcou,
 *      inclusive forma de pagamento, mais o teto de capital da triagem.
 *      ESCADA DE RAIO (25/08): o filtro NÃO pode devolver vazio. Se a lista de cidades
 *      (ou o círculo que o cliente desenhou) não fechar as vagas, abre a geografia em
 *      anéis 25→50→100→200km em volta da cidade do filtro — ou da CIDADE DO CADASTRO,
 *      quando o filtro não tem cidade — mantendo todo o resto do critério e parando no
 *      primeiro anel que fecha. Continua sendo o que ele pediu, um pouco mais longe.
 *   2. REGIÃO — só as vagas que sobraram. Ancorada na CIDADE DO CADASTRO
 *      (perfis.endereco_cidade/uf), que vale SEMPRE: antes ela era substituída pela
 *      cidade do filtro salvo mais recente, e quem morava em Barueri com um filtro de
 *      São Paulo recebia "12 oportunidades em São Paulo" sem nada da própria região.
 *      Raio crescente 50→100→200km (MÁXIMO 200km — deslocamento viável). Respeita teto
 *      de capital e TIPO, mas NÃO exige forma de pagamento: medido em Barueri+25km sob
 *      o teto do cliente, são 100 imóveis no perfil dele e apenas 1 exigindo
 *      "financiado" — exigir pagamento aqui transformava sugestão em e-mail vazio.
 *      Acima do capital do cliente não entra nunca, em nenhum dos dois passos.
 *   ORDEM no e-mail: bloco do contrato primeiro, bloco da região depois, cada um por
 *   maior desconto, com cabeçalho separando os dois quando há os dois.
 *   3. Se tiver arrematação registrada → inclui similares (mesmo tipo/estado, ≤ teto).
 *   4. Sem nenhuma referência de região → melhores do país (≤ teto);
 *      se não fechar 12, manda os que houver, por maior desconto.
 *
 * TIPO PREFERIDO (10/09): dentro do passo 2 (região), quem já clicou em ≥2 imóveis de um
 * mesmo tipo num e-mail anterior (maioria ≥50%, ver tipoPreferidoMap) tem esse tipo
 * priorizado — nunca filtra, só reordena o que a região já ofereceria. O passo 1
 * (contrato) nunca é tocado por isto: filtro salvo é preferência explícita.
 *
 * Links do e-mail: card → /#/imovel/:id (tela do imóvel, RASTREADO via linkRastreado/
 * api/clique.js — alimenta feedback_imovel/sinal=interesse, ver TIPO PREFERIDO acima) ·
 * logo e botão → /#/buscar com os filtros do cliente (src/lib/link-busca.js), sem rastreio.
 * Remetente: noreply@bidprobrasil.com.br.
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { podeVerLeiloeiro, tituloSemLeiloeiro } from './_leiloeiro-acesso.js';
import { isCronAuthorized } from './_auth.js';
import { escapeHtml } from './_sanitize.js';
import MUNICIPIOS from './_municipios.js';
import { assinarUnsub } from './cancelar-alertas.js';
import { linkRastreado } from './_link-email.js';
import { fotoServivel, refererExigido } from './_foto-hotlink.js';
import { utmEmail } from './_utm.js';
import { ALLOWED_HOSTS } from './_allowed-hosts.js';
import { enviarWebPush } from './_webpush.js';
import { encerradoPorDatas, FILTRO_DISPUTAVEL_QS } from './_leilao-encerrado.js';
import { CIDADES_TEMPORADA } from './_temporada.js';
import { cabecalhoEmailHTML } from './_email-header.js';
import { ajustarFiltrosPorIntencao } from '../src/lib/intencao.js';
import { caminhoBusca, filtroDoEmail } from '../src/lib/link-busca.js';
import { segmentoCadencia, cabeNoOrcamento, ehPrioritario, modoDeEnvio, montarFila, grupoTeste, PADRAO as CADENCIA_PADRAO } from './_cadencia.js';
import { perguntaDaVez, sugerirCidades, assuntoDoMelhor, emailPergunta, blocoPerguntaNoTopo, blocoWhatsapp, linkWhatsappTopo } from './_oportunidades-perguntas.js';
import { perfilVeiculo, selecionarVeiculos, consultaPoolVeiculos } from './_curadoria-veiculos.js';
import { fraseIntroPerfil, tiposDoInvestidor, cidadesDeInteresse, TETO_FAIXA, pontuarCandidato, resumoComportamento, motivoCurto, curarComIA, distanciaKm } from './_curadoria.js';

// A régua da INTENÇÃO vem de `src/lib/intencao.js` — a MESMA função que a Busca chama, não
// um espelho das constantes dela. A distinção custou caro: até 28/08 este arquivo importava
// TIPOS_* e REVENDA_DESCONTO_MIN e reescrevia a interseção e o piso aqui dentro. Isso é a
// mesma cópia com outra roupa — o valor batia, a LÓGICA é que podia divergir, e divergiu no
// instante em que a locação ganhou piso de desconto: teria valido na tela e não no e-mail,
// exatamente como `valor_minimo_ref`, aplicado na Busca e não aqui até horas antes.
// Checkbox da Busca ('aVista') → valor canônico do banco ('a_vista'). O filtro salvo guarda a
// CHAVE do checkbox; mandar a chave crua para a RPC não casava com nada e o filtro de
// pagamento simplesmente não existia no e-mail.
const PAG_CANON = { aVista: 'a_vista', financiado: 'financiado', hipotecado: 'hipotecado' };
// TETO DE CAPITAL por faixa da triagem (folga ~30% cobre entrada+financiamento;
// 'acima_1mi' = 0 = sem teto). Estava declarado DENTRO do laco por usuario, depois do
// passo 1 — por isso o caminho dos filtros salvos nunca o enxergava. Ver `tetoEfetivo`.
// TIPOS_POR_PERFIL vive em ./_curadoria.js (24/09) — uma cópia só, usada também na pontuação.
// Camada de IA da curadoria (./_curadoria.js). Liga por QUALQUER um dos dois:
// `CURADORIA_IA=1` na Vercel, ou `app_config.curadoria_ia = 'true'` no banco (interruptor sem
// deploy, mesmo padrão de divulgacao-cron.js — OK do dono em 24/09; a integração não tem
// permissão de criar env na Vercel). A camada de pontuação roda sempre.
const CURADORIA_IA_ENV = process.env.CURADORIA_IA === '1';
const pagCanon = (l) => [...new Set((Array.isArray(l) ? l : [])
  .map(k => PAG_CANON[k] || (Object.values(PAG_CANON).includes(k) ? k : null)).filter(Boolean))];

// TIPO PREFERIDO por clique (pedido do dono, 10/09) — três regras PURAS, exportadas para
// serem testadas sem banco/HTTP (ver scripts/testes/), no mesmo molde de `dentroDaJanela`/
// `corpo` em aviso-cortesia-vencendo-cron.js: o teste importa ESTAS funções, nunca reproduz
// a fórmula por conta própria.
//
// Mínimo de 2 cliques e maioria simples (≥50%): um clique isolado é curiosidade, não
// preferência. Empate entre tipos não elege ninguém (nenhum é claramente o preferido).
export function tipoPreferidoDeCliques(porTipo) {
  const entradas = Object.entries(porTipo || {});
  if (!entradas.length) return null;
  const total = entradas.reduce((s, [, n]) => s + n, 0);
  const [tipoTop, nTop] = entradas.sort((a, b) => b[1] - a[1])[0];
  // Maioria ESTRITA (>0.5, não >=): um empate 50/50 não tem "o mais clicado" — usar >= aqui
  // elegeria um tipo arbitrariamente (o que caísse primeiro no sort instável de empate),
  // um sinal fabricado a partir de indiferença real.
  return (total >= 2 && nTop / total > 0.5) ? tipoTop : null;
}

// Reordena SEM FILTRAR: o que combina com tipoPreferido vem primeiro, preservando a ordem
// relativa (estável) dentro de cada grupo — a lista de entrada já chega ordenada por
// desconto. Sem tipoPreferido, devolve a lista intacta. Esta é a invariante que mais importa
// testar: um bug aqui transformaria "reordenar" em "filtrar" e encolheria o e-mail calado.
export function priorizarTipo(lista, tipoPreferido) {
  if (!tipoPreferido) return lista || [];
  const l = lista || [];
  return [...l.filter(im => im?.tipo === tipoPreferido), ...l.filter(im => im?.tipo !== tipoPreferido)];
}

// FREQUÊNCIA POR ENGAJAMENTO (pedido do dono, 10/09): quem não abriu NENHUM dos últimos 4
// envios vale o piso de 28 dias, não 7. Amostra mínima de 4 de propósito — com menos, ainda
// não houve chance real de abrir, e reduzir a cadência puniria a pessoa errada.
export function precisaPisoMensal(engajamento) {
  return !!engajamento && engajamento.enviados_recentes >= 4 && engajamento.abertos_recentes === 0;
}

const norm = (c) => (c || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
function centroide(cidade, uf) {
  if (!cidade || !uf) return null;
  const c = MUNICIPIOS[`${String(uf).toUpperCase()}|${norm(cidade)}`];
  return Array.isArray(c) ? { lat: c[0], lng: c[1] } : null;
}
// `valor_minimo_ref` (28/08) é o PREÇO do lote — o menor entre as praças, coluna gerada
// criada em 17/08 justamente para que exibição, filtro e ordenação leiam o mesmo número.
// Este arquivo nunca a adotou: filtrava e MOSTRAVA a 1ª praça. `praca1_fim`/`praca2_fim`
// entram porque `encerradoPorDatas` passou a lê-las — sem vir no SELECT, o e-mail decidiria
// o prazo pelo início da 2ª praça e descartaria lote ainda em pregão.
const SEL = 'id,titulo,endereco,bairro,cidade,estado,tipo,modalidade,valor_minimo,valor_minimo_ref,valor_avaliacao,desconto_percentual,data_leilao,data_leilao_2,data_fim,praca1_fim,praca2_fim,link_foto,fonte,fonte_id,latitude,longitude,score_financeiro,score_localizacao,ocupacao,forma_pagamento,tem_edital_doc,tem_matricula_doc,criado_em';

// Foto para o E-MAIL: url ÚNICA e confiável (o e-mail não tem fallback onError como o
// site). Motivo do "sem foto" em alguns cards: fontes como a Caixa BLOQUEIAM hotlink de
// clientes de e-mail (referer/IP) — a foto existe (aparece no site) mas o e-mail não
// carrega. Fix: se o host da foto está na whitelist, serve pelo NOSSO /api/img-proxy
// (que manda o Referer correto e busca do nosso IP). supabase/local vai direto; host
// fora da whitelist cai no hotlink direto (best-effort); CEF deriva a foto de fonte_id
// no padrão F<num>21.jpg (confirmado servindo 200/JPEG) e proxia. URL absoluta ou null.
// #265 (21/10): sem plano pago, nem o CDN da foto nem o título de reserva do scraper (ver _leiloeiro-acesso.js).
function fotoParaEmail(im, base, verLeiloeiro = true) {
  // Proxy SEMPRE por www: o apex bidprobrasil.com.br responde 308 e clientes de e-mail
  // (Gmail) não seguem redirect em <img>, então a foto some.
  const proxBase = String(base || '').replace(/:\/\/(www\.)?bidprobrasil\.com\.br/, '://www.bidprobrasil.com.br');
  const src = im?.link_foto || '';
  const isCefFonte = im?.fonte === 'CEF' || im?.fonte === 'caixa';
  // Sem plano pago: a foto sai pelo NOSSO proxy por id (nem o caminho da nossa cópia aparece — ele tem o nome da fonte).
  if (!verLeiloeiro && !isCefFonte) return src ? `${proxBase}/api/img-proxy?imovel=${im.id}&capa=1` : null;
  // 1) Foto já hospedada por NÓS (Storage do Supabase): é o caminho confiável no e-mail —
  //    a Caixa RECUSA o IP da Vercel (edge e node), então o img-proxy dá 404 no Gmail.
  //    O backfill (scripts/backfill-fotos-caixa.mjs) migra as fotos da Caixa p/ o Storage.
  if (src.includes('supabase.co')) return src;
  const isCef = im?.fonte === 'CEF' || im?.fonte === 'caixa';
  if (isCef && im?.fonte_id) {
    // Fallback enquanto a foto não foi migrada: img-proxy da Caixa. ATENÇÃO: no e-mail
    // (Gmail) isto tende a FALHAR, porque a Caixa não atende o IP da Vercel — a foto só
    // aparece de verdade depois do backfill p/ o Storage. Mantido p/ não piorar o site.
    const num = String(im.fonte_id).replace(/^(caixa_|cef_)/, '');
    const caixa = `https://venda-imoveis.caixa.gov.br/fotos/F${num}21.jpg`;
    return `${proxBase}/api/img-proxy?url=${encodeURIComponent(caixa)}`;
  }
  if (!src) return null;
  if (src.startsWith('/')) return `${proxBase}${src}`;
  if (!/^https?:\/\//.test(src)) return null;
  // CDN com hotlink protegido por Referer (28/09, HASTAPÚBLICA): o Gmail busca sem Referer → 403.
  if (refererExigido(src)) return fotoServivel(src, proxBase);
  // Demais leiloeiros carregam hotlink direto no e-mail (como no print) — não roteamos p/ não regredir.
  return src;
}

// IMPORTANTE: exportar por MÉTODO nomeado (GET/POST), não `export default`. No runtime
// Node da Vercel, `export default` é tratado como assinatura Express `(req, res)` e o
// `Response` retornado é IGNORADO — a função nunca sinaliza fim e trava até o maxDuration
// (504 "Task timed out after 300s") a cada execução. Com GET/POST o `req` é um Request
// Web e o `Response` é honrado (a função retorna assim que o trabalho termina).
export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (req.method !== 'GET' && req.method !== 'POST') return new Response('ok', { status: 200 });
  // Modo de teste: ?email=voce@x.com&secret=<CRON_SECRET> envia só para esse e-mail
  // (ignora a trava de 1x/semana e o opt-out) — prático para validar no navegador.
  const qs = new URL(req.url, 'http://localhost').searchParams;
  const testeEmail = (qs.get('email') || '').trim().toLowerCase();
  // Modo FORÇAR: ?forcar=1 (com header CRON_SECRET) ignora o gate de "só segunda"
  // para um disparo pontual em outro dia (ex.: a segunda não saiu). MANTÉM o opt-out
  // e a trava anti-reenvio de 7 dias — não re-spamma quem já recebeu na semana.
  const forcar = qs.get('forcar') === '1';
  // Teste de horário (29/12): 8h (padrão) ou 11h30 (?janela=tarde), metade da dose em cada.
  const janela = qs.get('janela') === 'tarde' ? 'tarde' : 'cedo';
  const chaveRodada = janela === 'tarde' ? 'enviar_alertas_cron_tarde' : 'enviar_alertas_cron';
  // Auth SOMENTE por header (isCronAuthorized) — sem ?secret= por query (vazaria em
  // logs e permitia bular opt-out/throttle). O ?email= só escolhe o destinatário de teste.
  if (!isCronAuthorized(req)) return new Response('unauthorized', { status: 401 });

  const URL_ = process.env.VITE_SUPABASE_URL;
  const KEY = process.env.SUPABASE_SERVICE_KEY;
  const RESEND_KEY = process.env.RESEND_API_KEY;
  // Remetente do e-mail do CLIENTE: desacoplado do APP_FROM_EMAIL (que é o
  // remetente global de alertas de sistema/admin). Garante noreply@ para o
  // cliente independentemente do env global. Override dedicado se precisar.
  const FROM = process.env.APP_ALERTS_FROM || 'BidPro Brasil <noreply@bidprobrasil.com.br>';
  const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
  if (!URL_ || !KEY) return new Response(JSON.stringify({ error: 'env not configured' }), { status: 500 });
  const T0 = Date.now(); // começa ANTES da montagem da fila: o tempo dela também conta
  const hdr = { apikey: KEY, Authorization: `Bearer ${KEY}` };
  // Push (opcional): mesmo conteúdo do e-mail vira notificação push para quem
  // autorizou. Best-effort — se as chaves VAPID não existirem, só o e-mail sai.
  const VAPID = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject: 'mailto:alertas@bidprobrasil.com.br' };
  const pushHabilitado = !!(VAPID.publicKey && VAPID.privateKey);
  async function enviarPushOportunidades(userId, titulo, corpo) {
    if (!pushHabilitado) return;
    try {
      const r = await fetch(`${URL_}/rest/v1/push_subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=endpoint,p256dh,auth`, {
        headers: hdr, signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) return;
      const subs = await r.json();
      if (!Array.isArray(subs) || !subs.length) return;
      const payload = { title: titulo, body: corpo, url: '/#/buscar', tag: 'oportunidades', icon: '/logo.svg' };
      await Promise.all(subs.map(async (s) => {
        const res = await enviarWebPush(s, payload, VAPID);
        // Limpa inscrição expirada (404/410) para não tentar de novo na próxima.
        if (res.status === 410 || res.status === 404) {
          await fetch(`${URL_}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: 'DELETE', headers: hdr }).catch(() => {});
        }
      }));
    } catch { /* push é best-effort; nunca derruba o envio de e-mail */ }
  }
  // Timeout em TODAS as chamadas de rede: sem AbortSignal, um upstream lento (PostgREST/
  // GoTrue) pendura a função até o maxDuration e corta o disparo no meio.
  // Falha de consulta NÃO pode ser silenciosa: uma query malformada (400) devolvia [] igual a
  // "não há imóveis", e a etapa inteira sumia do e-mail sem deixar rastro. Continua devolvendo
  // [] (o envio não pode cair por causa de uma etapa), mas agora aparece no log da invocação.
  // LEITURA OBRIGATÓRIA (04/10, varredura): opt-out e dedup NÃO podem cair em "lista vazia" —
  // `[]` em alertas_email apagava o "cancelei" e a cadência; em alertas_enviados reenviava
  // imóvel já mandado. Devolve null na falha, e o lote é abortado lá embaixo.
  const sbGetObrig = async (path) => { try { const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: hdr, signal: AbortSignal.timeout(15000) }); if (!r.ok) { console.error('[alertas] GET obrigatório', r.status, path.slice(0, 200), (await r.text().catch(() => '')).slice(0, 300)); return null; } return await r.json(); } catch (e) { console.error('[alertas] GET obrigatório erro', path.slice(0, 200), e?.message); return null; } };
  const sbGet = async (path) => { try { const r = await fetch(`${URL_}/rest/v1/${path}`, { headers: hdr, signal: AbortSignal.timeout(15000) }); if (!r.ok) { console.error('[alertas] GET', r.status, path.slice(0, 300), (await r.text().catch(() => '')).slice(0, 300)); return []; } return await r.json(); } catch (e) { console.error('[alertas] GET erro', path.slice(0, 200), e?.message); return []; } };
  const rpc = async (fn, body) => { try { const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: 'POST', headers: { ...hdr, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) }); if (!r.ok) { console.error('[alertas] RPC', fn, r.status, (await r.text().catch(() => '')).slice(0, 300)); return []; } return await r.json(); } catch (e) { console.error('[alertas] RPC erro', fn, e?.message); return []; } };

  // Inclui 'admin' (o dono acompanha os disparos) além dos planos.
  const ROLES = 'explorador,top2,top2_anual,assessorado,clube,admin';

  // E-mail NÃO fica em perfis (fica em auth.users) — o select anterior por
  // `perfis.email` FALHAVA no PostgREST e o cron nunca enviava nada. Buscamos os
  // e-mails em lote pela Admin API do GoTrue (service role) e mapeamos por id.
  // ── FILA DO DIA (29/12) ────────────────────────────────────────────────────────────
  // Antes: lotes por cursor de id, com a função chamando a si mesma. A corrente parava depois de 5 lotes
  // e, como sempre recomeçava do primeiro id, o fim da tabela nunca recebia. Agora cada rodada do
  // agendador lê a base inteira (só o necessário para decidir), monta a fila e trata os primeiros.
  const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
  const BATCH = testeEmail ? 1000 : Math.min(300, Math.max(20, Number(qs.get('batch')) || 120));
  const CAMPOS = 'id,nome,role,telefone,endereco_cidade,endereco_uf,created_at,faixa_capital,forma_pagamento,perfil_investidor,primeiro_lance_prazo,preocupacoes,interesse_veiculos,veiculo_tipos,veiculo_faixa_fipe,tipos_imovel,cidades_interesse,perfil_ia';
  // O PostgREST corta em 1.000 linhas sem avisar: leitura da base inteira é paginada. Página que falha = null.
  const sbGetTudo = async (path) => {
    const tudo = [];
    for (let off = 0; ; off += 1000) {
      const pag = await sbGetObrig(`${path}&limit=1000&offset=${off}`);
      if (pag === null) return null;
      tudo.push(...pag);
      if (pag.length < 1000) return tudo;
    }
  };
  const gravarEstado = async (chave, valor) => {
    try {
      const r = await fetch(`${URL_}/rest/v1/alerta_estado`, {
        method: 'POST',
        headers: { ...hdr, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ chave, assinatura: JSON.stringify(valor), atualizado_em: new Date().toISOString() }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) console.error('[alertas] estado não gravado', chave, r.status);
    } catch (e) { console.error('[alertas] estado não gravado (rede)', chave, e?.message); }
  };

  // Números da cadência (app_config.cadencia_email). Falha na leitura = padrão do código, e o
  // cron diz isso na resposta (`cadencia_cfg: 'padrao'`) em vez de fingir que leu.
  let cadCfg = CADENCIA_PADRAO, cadCfgOrigem = 'padrao';
  {
    const [row] = await sbGet('app_config?key=eq.cadencia_email&select=value');
    try { if (row?.value) { cadCfg = { ...CADENCIA_PADRAO, ...JSON.parse(row.value) }; cadCfgOrigem = 'app_config'; } }
    catch (e) { console.error('[alertas] cadencia_email inválida — usando o padrão', e?.message); }
  }

  const hoje = new Date().toISOString().slice(0, 10);
  const avaliados = new Set();
  let fila = [], gratuitosHoje = 0, enviadosAntes = 0;
  let perfisRaw = [];
  const falhaLeitura = async (motivo) => {
    await gravarEstado(chaveRodada, { dia: hoje, falha: motivo });
    return new Response(JSON.stringify({ ok: false, enviados: 0, motivo }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  };
  if (testeEmail) {
    perfisRaw = await sbGet(`perfis?select=${CAMPOS}&role=in.(${ROLES})&order=id.asc&limit=${BATCH}`) || [];
  } else {
    const [base, alertasBase, estado] = await Promise.all([
      sbGetTudo(`perfis?select=id,role,created_at&ativo=eq.true&role=in.(${ROLES})&order=id.asc`),
      sbGetTudo('alertas_email?select=user_id,ativo,ultimo_envio&order=user_id.asc'),
      sbGetObrig('alerta_estado?chave=eq.enviar_alertas_fila&select=assinatura'),
    ]);
    if (base === null || alertasBase === null || estado === null) return falhaLeitura('leitura_da_fila_falhou');
    let ant = {}; try { ant = JSON.parse(estado[0]?.assinatura || '{}'); } catch { /* padrao-ok: estado ilegível = começa o dia do zero; `ultimo_envio` impede reenvio */ }
    if (ant.dia === hoje) { for (const id of ant.avaliados || []) avaliados.add(id); enviadosAntes = ant.enviados || 0; }
    const aMap = {}; for (const a of alertasBase) aMap[a.user_id] = a;
    gratuitosHoje = base.filter((p) => !ehPrioritario(p) && grupoTeste(p.id).horario === janela && String(aMap[p.id]?.ultimo_envio || '').slice(0, 10) === hoje).length;
    const sMap = {};
    for (let i = 0; i < base.length; i += 500) {
      for (const x of await rpc('alertas_sinais_oportunidades', { p_user_ids: base.slice(i, i + 500).map((p) => p.id), p_janela: cadCfg.pausa_apos_sem_abrir }) || []) sMap[x.user_id] = x;
    }
    fila = montarFila(base, aMap, sMap, cadCfg, { avaliados, forcar, janela });
    const doLote = fila.slice(0, BATCH).map((f) => f.id);
    if (doLote.length) {
      const linhas = await sbGetObrig(`perfis?select=${CAMPOS}&id=in.(${doLote.join(',')})`);
      if (linhas === null) return falhaLeitura('leitura_dos_perfis_falhou');
      const porId = new Map(linhas.map((p) => [p.id, p]));
      perfisRaw = doLote.map((id) => porId.get(id)).filter(Boolean); // na ORDEM da fila
    }
  }
  // Rastro da rodada: o que o health-check lê para saber se a fila do dia chegou ao fim.
  let enviados = 0, cortadoPorTempo = false, cortadoPorOrcamentoEmail = false;
  const doseDia = Math.ceil((Number(cadCfg.dose_gratuito_dia) || CADENCIA_PADRAO.dose_gratuito_dia) / 2); // metade por horário
  const fecharRodada = async (extra = {}) => {
    const resta = fila.filter((f) => !avaliados.has(f.id));
    const prioritarios = resta.filter((f) => f.prioritario).length;
    const resumo = {
      dia: hoje, enviados, enviados_hoje: enviadosAntes + enviados, lote: perfisRaw.length, fila: fila.length,
      prioritarios_restantes: prioritarios, gratuitos_restantes: resta.length - prioritarios,
      dose: doseDia, dose_atingida: gratuitosHoje >= doseDia,
      maior_espera_dias: resta.length ? Math.round((Date.now() - Math.min(...resta.map((f) => f.desde))) / 86400000) : 0,
      cortado_por_tempo: cortadoPorTempo, cortado_por_orcamento_email: cortadoPorOrcamentoEmail, ...extra,
    };
    if (!testeEmail) {
      await gravarEstado('enviar_alertas_fila', { dia: hoje, enviados: enviadosAntes + enviados, avaliados: [...avaliados] });
      await gravarEstado(chaveRodada, resumo);
    }
    return resumo;
  };

  // E-mails SÓ do lote (auth.users via GoTrue admin, por id, com concorrência limitada).
  async function emailsDoLote(lista) {
    const map = new Map(); const CONC = 8;
    for (let i = 0; i < lista.length; i += CONC) {
      const res = await Promise.all(lista.slice(i, i + CONC).map(async (p) => {
        try {
          const r = await fetch(`${URL_}/auth/v1/admin/users/${p.id}`, { headers: hdr, signal: AbortSignal.timeout(10000) });
          if (!r.ok) return null;
          const u = await r.json();
          return u?.email ? [p.id, String(u.email).toLowerCase()] : null;
        } catch { return null; }
      }));
      for (const e of res) if (e) map.set(e[0], e[1]);
    }
    return map;
  }
  const emailMap = await emailsDoLote(perfisRaw);

  // ─── SUPRESSÃO (27/08) ───────────────────────────────────────────────────────────────
  // Este cron não passa pelo `enviarEmail` — fala com o Resend direto, logo abaixo — então
  // o gate do helper não o cobre. E é ELE o disparo que reincidiu: dois endereços que
  // bounçaram em 10/08 receberam `oportunidades` de novo em 24/08.
  //
  // Uma consulta por LOTE, não por usuário. E o motivo do "não" já está gravado em
  // `emails_supressao` com data e contador, então NÃO gravamos uma linha em `emails_log`
  // por dia por endereço morto: isso trocaria e-mail repetido por log repetido. O que sai
  // daqui é o CONTADOR no rastro da varredura, que é onde se olha.
  let suprimidosNoLote = new Set();
  let reservarOrcamentoEmail = null;
  let restanteHoje = 0; // e-mails que ainda cabem hoje (leitura; o gate duro é a reserva atômica)
  try {
    const mod = await import('./_email.js');
    const r = await mod.consultarSupressao([...emailMap.values()], 'oportunidades');
    // `verificado:false` é "não consegui checar", não "está limpo" (04/10, varredura): seguir
    // mandaria para endereço que deu bounce/reclamou. Lança → o catch abaixo zera o orçamento e o
    // lote não envia (fail-closed); quem ficou de fora volta no próximo cron.
    if (r.verificado === false) throw new Error('supressao_nao_verificada');
    suprimidosNoLote = r.suprimidos;
    // ─── ORÇAMENTO DIÁRIO DO RESEND (13/09, reserva atômica desde 14/09) ──────────────────
    // Este é o MAIOR volume de e-mail da casa — é ele quem mais rápido bate no teto de
    // 100/dia do plano Free. Corta o loop cedo em vez de deixar o Resend devolver erro pra
    // cada envio; quem ficar de fora não é marcado como enviado (nem `ultimo_envio` nem
    // `alertas_enviados`), então o cron do próximo dia útil (0 11 * * *) reconsidera essas pessoas
    // normalmente — dispensa fila própria pra este arquivo.
    // Era uma FOTO lida uma vez aqui e decrementada em memória (linha do loop, abaixo) — sem
    // saber de `enviarEmail`/`drenar-fila-emails-cron.js` reservando o MESMO orçamento ao
    // mesmo tempo. Cada chamador "tinha margem" isoladamente e, somados, estouravam o teto
    // real (4 falhas reais do Resend em 13/09). Agora cada envio deste loop reserva 1 slot
    // ATOMICAMENTE no banco (mesma RPC que `enviarEmail` usa) bem antes do fetch ao Resend.
    reservarOrcamentoEmail = mod.reservarOrcamentoEmail;
    restanteHoje = await mod.orcamentoRestanteHoje(); // falha de leitura = 0 (fail-closed, igual ao helper)
  } catch (e) { console.error('[alertas] lote sem envio (fail-closed):', e?.message || e); restanteHoje = 0; } // módulo não carregou ou supressão não verificada

  // ORÇAMENTO DE TEMPO (10/08): para antes dos 300 s. Quem não coube segue na frente da fila da próxima rodada.
  const ORCAMENTO_MS = 240000;

  let perfis = perfisRaw.filter(p => emailMap.has(p.id)); // só quem tem e-mail conhecido
  if (testeEmail) perfis = perfis.filter(p => emailMap.get(p.id) === testeEmail); // modo teste: só esse e-mail
  // Sem e-mail conhecido ainda conta como tratado hoje: senão a mesma pessoa ocupa a frente da fila em toda rodada.
  // Mapa VAZIO com gente no lote é falha da leitura, não falta de e-mail: aí ninguém é dado por tratado.
  if (emailMap.size) for (const p of perfisRaw) if (!emailMap.has(p.id)) avaliados.add(p.id);
  if (!perfis.length) {
    return new Response(JSON.stringify({ ok: true, ...(await fecharRodada()) }), { headers: { 'Content-Type': 'application/json' } });
  }
  // Só UUIDs válidos entram na lista in.(...) — defesa contra interpolação indevida.
  const ids = perfis.map(p => p.id).filter(isUuid);
  const inList = `(${ids.join(',')})`;

  // Dedup: o e-mail NUNCA repete um imóvel já enviado a este usuário (regra do dono:
  // sempre trazer NOVAS oportunidades). Janela de 180 dias cobre qualquer leilão ativo
  // (nenhum fica ativo tanto tempo) sem deixar a consulta crescer sem limite na escala.
  const janelaDedup = new Date(Date.now() - 180 * 24 * 3600 * 1000).toISOString();
  const janelaVeic = new Date(Date.now() - 120 * 24 * 3600 * 1000).toISOString();
  const [alertasArr, fsalvosArr, arremArr, enviadosArr, fbArr, veicSinaisArr] = await Promise.all([
    sbGetObrig(`alertas_email?user_id=in.${inList}&select=user_id,ativo,ultimo_envio,filtros,total_enviados`),
    sbGet(`filtros_salvos?user_id=in.${inList}&select=user_id,filtros,criado_em&order=criado_em.desc`),
    // `arrematacoes` NÃO tem coluna user_id — o dono do arremate é `arrematante_id`. Com a
    // coluna errada o PostgREST devolvia 400, o sbGet caía em [] e a etapa "similares ao que
    // você arrematou" NUNCA rodou. `user_id` é criado no map abaixo para o resto seguir igual.
    sbGet(`arrematacoes?arrematante_id=in.${inList}&select=arrematante_id,imovel_id`),
    sbGetTudo(`alertas_enviados?user_id=in.${inList}&enviado_em=gte.${janelaDedup}&select=user_id,imovel_id&order=user_id.asc,imovel_id.asc`),
    // Aprendizado, os DOIS sinais: 'sem_interesse' exclui (widget); 'interesse' agora também
    // vem do CLIQUE no e-mail (api/clique.js, 10/09) e prioriza tipo semelhante — ver passo 2.
    sbGet(`feedback_imovel?user_id=in.${inList}&sinal=in.(sem_interesse,interesse)&select=user_id,imovel_id,sinal`),
    // VEÍCULOS (23/10): o que foi enviado (dedup) e clicado (aprendizado) — ver _curadoria-veiculos.js.
    // Obrigatório: sem o histórico, quem não declarou seria tratado como "nunca recebeu" e levaria
    // 5 veículos repetidos. Falhou → o bloco de veículos sai deste lote (imóveis seguem).
    sbGetObrig(`veiculos_email_sinal?user_id=in.${inList}&criado_em=gte.${janelaVeic}&select=user_id,veiculo_id,sinal,criado_em,veiculo:veiculos_leilao(tipo_veiculo,valor_fipe,valor_minimo,marca)`),
  ]);
  const veicSinaisMap = {};
  for (const r of veicSinaisArr || []) (veicSinaisMap[r.user_id] = veicSinaisMap[r.user_id] || []).push(r);
  // Pool de candidatos NACIONAL por tipos×faixa (cache do lote). Sem estado de propósito: o veículo
  // está no pátio e o comprador paga só o frete — o que manda é a intenção, não a distância.
  const poolVeicCache = new Map();
  const poolVeiculos = async (pvP) => {
    const { chave, qs } = consultaPoolVeiculos(pvP);
    if (!poolVeicCache.has(chave)) {
      const rows = await sbGet(qs);
      poolVeicCache.set(chave, (rows || []).map(v => ({ ...v, fotos: v.capa ? [v.capa] : [] })));
    }
    return poolVeicCache.get(chave);
  };
  if (alertasArr === null || enviadosArr === null) {
    // Sem opt-out/dedup confiáveis não se envia NADA nesta rodada; a próxima tenta de novo.
    return falhaLeitura('leitura_optout_ou_dedup_falhou');
  }
  const alertaMap = {}; for (const a of alertasArr || []) alertaMap[a.user_id] = a;
  // TODOS os filtros salvos por usuário (mais recentes primeiro), até 6 — o e-mail
  // distribui 80% das vagas entre eles (assertividade por perfil/praça).
  const filtroListMap = {}; for (const f of fsalvosArr || []) { const l = (filtroListMap[f.user_id] = filtroListMap[f.user_id] || []); if (l.length < 6 && f.filtros) l.push(f.filtros); }
  const arremMap = {}; for (const a of arremArr || []) (arremMap[a.arrematante_id] = arremMap[a.arrematante_id] || []).push(a.imovel_id);
  const enviadosMap = {}; for (const e of enviadosArr || []) (enviadosMap[e.user_id] = enviadosMap[e.user_id] || new Set()).add(e.imovel_id);
  const semInteresseArr = (fbArr || []).filter(f => f.sinal === 'sem_interesse');
  const interesseArr = (fbArr || []).filter(f => f.sinal === 'interesse');
  // "Sem interesse" do widget entra na MESMA exclusão dos já-enviados: não reaparece no e-mail.
  for (const f of semInteresseArr) (enviadosMap[f.user_id] = enviadosMap[f.user_id] || new Set()).add(f.imovel_id);
  // CADÊNCIA POR SEGMENTO (24/09, ./_cadencia.js): sinais de atividade/abertura em lote.
  // Falha aqui = sem sinais → ninguém vira "ativo"; o gratuito antigo cai em "inativo" (28 d)
  // nesta rodada. Degrada para MENOS e-mail, nunca para mais — e o rpc() já loga o erro.
  const sinaisMap = {}; for (const x of await rpc('alertas_sinais_oportunidades', { p_user_ids: ids, p_janela: cadCfg.pausa_apos_sem_abrir }) || []) sinaisMap[x.user_id] = x;

  // CURADORIA (24/09) — o que cada cliente ABRIU no site nos últimos 60 dias (pageview de
  // /imovel/<id>). É o sinal de intenção mais honesto que temos. Lido EM LOTE (2 consultas por
  // rodada, não por cliente). Falha aqui só tira o sinal de comportamento da pontuação — o
  // e-mail sai com perfil + cidade + qualidade do lote; o motivo fica no log do sbGet.
  const vistosMap = {};
  {
    const desde60 = new Date(Date.now() - 60 * 24 * 3600 * 1000).toISOString();
    const evs = await sbGet(`eventos_atividade?user_id=in.${inList}&tipo=eq.pageview&rota=like./imovel/*&criado_em=gte.${desde60}&select=user_id,rota&limit=5000`);
    const porUser = {};
    for (const e of evs || []) {
      const id = String(e.rota || '').slice('/imovel/'.length, '/imovel/'.length + 36);
      if (!isUuid(id)) continue;
      (porUser[e.user_id] ||= new Set()).add(id);
    }
    const todos = [...new Set(Object.values(porUser).flatMap(st => [...st]))];
    const info = {};
    for (let i = 0; i < todos.length; i += 150) {
      const fatia = todos.slice(i, i + 150);
      for (const im of await sbGet(`imoveis_leilao?id=in.(${fatia.join(',')})&select=id,tipo,cidade,valor_minimo_ref,valor_minimo`) || []) info[im.id] = im;
    }
    for (const [uid, st] of Object.entries(porUser)) vistosMap[uid] = resumoComportamento([...st].map(id => info[id]).filter(Boolean));
  }

  // Tipos/estados dos imóveis já arrematados (para "similares")
  const arremImovelIds = [...new Set((arremArr || []).map(a => a.imovel_id).filter(Boolean))];
  const arremInfo = {};
  if (arremImovelIds.length) {
    const rows = await sbGet(`imoveis_leilao?id=in.(${arremImovelIds.join(',')})&select=id,tipo,estado`);
    for (const r of rows || []) arremInfo[r.id] = r;
  }

  // TIPO PREFERIDO por clique (pedido do dono, 10/09: "aprimorar para enviar imóveis
  // semelhantes"). Sinal FRACO de propósito — nunca filtra, só reordena dentro do passo 2
  // (região) para que, havendo mais candidatos que vagas, o tipo que a pessoa já clicou
  // apareça primeiro. O CONTRATO (passo 1, filtro salvo) nunca é tocado por isto: filtro
  // salvo é preferência EXPLÍCITA, mais forte que preferência inferida de clique.
  const interesseImovelIds = [...new Set(interesseArr.map(f => f.imovel_id).filter(Boolean))];
  const tipoDoImovel = {};
  if (interesseImovelIds.length) {
    const rows = await sbGet(`imoveis_leilao?id=in.(${interesseImovelIds.join(',')})&select=id,tipo`);
    for (const r of rows || []) tipoDoImovel[r.id] = r.tipo;
  }
  const cliquesPorUsuario = {};
  for (const f of interesseArr) {
    const tipo = tipoDoImovel[f.imovel_id]; if (!tipo) continue;
    const m = (cliquesPorUsuario[f.user_id] = cliquesPorUsuario[f.user_id] || {});
    m[tipo] = (m[tipo] || 0) + 1;
  }
  const tipoPreferidoMap = {};
  for (const [uid, porTipo] of Object.entries(cliquesPorUsuario)) {
    const tp = tipoPreferidoDeCliques(porTipo);
    if (tp) tipoPreferidoMap[uid] = tp;
  }

  const fmtBRL = v => v ? 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
  const fmtData = d => d ? new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : null;

  // Normalização = cidade_norm do banco (minúsc., sem acento, sem espaço/pontuação).
  const normCid = (c) => (c || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
  const numOnly = (v) => Number(String(v ?? '').replace(/\D/g, '')) || 0;
  // Desconto MÍNIMO para entrar no e-mail: só oportunidade ATRATIVA (regra do dono).
  // 1ª praça tem desconto ~0 (imóvel a 100% da avaliação) → naturalmente excluída.
  // Aplicado em TODOS os caminhos de seleção + rede de segurança na lista final.
  const DESC_MIN = Number(process.env.ALERTA_DESCONTO_MIN || 40);
  // Monta as condições PostgREST de UM filtro salvo (tipo/modalidade/valor/desconto/
  // bairros/cidades/pagamento/intenção) — fiel ao que o cliente salvou na Busca.
  //
  // REGRA (07/08, dono): "todos os filtros devem funcionar simultaneamente" — e isso vale
  // para o E-MAIL, não só para a tela. O filtro salvo é o CONTRATO do que o cliente quer
  // receber; qualquer chave que o cron não conheça vira um filtro SILENCIOSAMENTE ignorado,
  // e o e-mail passa a mandar imóvel que a tela não mostraria. Ao acrescentar um filtro novo
  // na Busca, inclua-o AQUI TAMBÉM (além de aplicarFiltrosImoveis + RPC + api/busca-raio.js).
  // TETO EFETIVO de um filtro salvo: o menor entre o valorMax que o cliente digitou NAQUELE
  // filtro e o teto da faixa de capital declarada na triagem. Zero = sem teto.
  //
  // 25/08: o cabecalho deste arquivo diz "mantem o teto — acima do capital do cliente NAO
  // ENTRA NUNCA", mas o `tetoPerfil` so era aplicado nos caminhos de cidade-do-cadastro
  // (raio crescente, similares, pais). O caminho dos FILTROS SALVOS aplicava apenas
  // `f.valorMax`, e quem deixou esse campo vazio ficava sem teto algum. Medido antes de
  // consertar: 36 envios acima do teto da propria faixa, em 12 clientes, o maior a
  // R$ 6.148.488 — e um cliente de faixa "ate 150k" recebeu lote de R$ 2.045.762.
  // Intencao declarada e codigo divergiam; agora os dois caminhos usam o mesmo teto.
  const tetoEfetivo = (f, tetoFaixa) => {
    const tf = numOnly(f?.valorMax);
    return (tf && tetoFaixa) ? Math.min(tf, tetoFaixa) : (tf || tetoFaixa || 0);
  };

  const condFiltro = (f, tetoFaixa = 0) => {
    const p = [];
    const tipos = Array.isArray(f.tipos) ? f.tipos.filter(Boolean) : [];
    // INTENÇÃO (revenda/locação/temporada) restringe os TIPOS por cima da escolha do
    // cliente — mesma semântica de aplicarFiltrosImoveis, onde os dois `.in('tipo', …)`
    // se combinam em AND (interseção). Interseção vazia = contradição → sentinela que
    // não casa nada, em vez de "todos" (que era o que o e-mail mandava antes).
    // A interseção é feita pela PRÓPRIA `ajustarFiltrosPorIntencao` — até 28/08 este arquivo
    // importava as constantes e reescrevia a lógica, que é a mesma cópia com outra roupa: ao
    // ganhar piso de desconto, a locação teria valido na tela e não no e-mail.
    const aj = ajustarFiltrosPorIntencao(f.intencao, tipos.length ? tipos : []   /* 01/11: sem o balde 'imovel' (ver Busca.jsx) */, 0);
    if (aj.tipos.length) p.push(`tipo=in.(${aj.tipos.map(encodeURIComponent).join(',')})`);
    const mods = Array.isArray(f.modalidades) ? f.modalidades.filter(Boolean) : [];
    if (mods.length) p.push(`modalidade=in.(${mods.map(encodeURIComponent).join(',')})`);
    // Piso e teto sobre `valor_minimo_ref`: comparar a praça CARA contra o teto não deixa
    // passar lote caro — ESCONDE lote barato. O cliente de 150-400k nunca recebia um imóvel
    // cuja 2ª praça sai por R$ 325 mil, porque a 1ª era R$ 542 mil. Perda silenciosa.
    if (f.valorMin) p.push(`valor_minimo_ref=gte.${numOnly(f.valorMin)}`);
    const tetoF = tetoEfetivo(f, tetoFaixa);
    if (tetoF) p.push(`valor_minimo_ref=lte.${tetoF}`);
    // Desconto: piso de DESC_MIN (o filtro do cliente pode exigir MAIS, nunca menos).
    // A intenção tem piso próprio (revenda 40%, locação 50%) — vem de `aj`, nunca reescrito.
    p.push(`desconto_percentual=gte.${Math.max(DESC_MIN, Number(f.descontoMin) || 0, aj.descontoMin)}`);
    const bairros = Array.isArray(f.bairros) ? f.bairros.filter(Boolean) : [];
    const cidades = Array.isArray(f.cidades) ? f.cidades.filter(Boolean) : [];
    // Bairro só filtra COM cidade selecionada (nomes de bairro se repetem entre cidades) —
    // mesma condição da tela.
    if (bairros.length && cidades.length) p.push(`bairro=in.(${bairros.map(b => encodeURIComponent(`"${b}"`)).join(',')})`);
    // Estado é aplicado SEMPRE (não em else) — cidades homônimas em UFs diferentes
    // (Palmas/TO vs Palmas/PR) exigem estado E cidade juntos. Antes, ter cidade no
    // filtro DROPAVA o estado e o e-mail trazia imóveis de outro estado.
    if (f.estado) p.push(`estado=eq.${encodeURIComponent(f.estado)}`);
    // TEMPORADA restringe a praças de veraneio/turismo. Com cidades escolhidas, é a
    // interseção; sem cidades, a lista curada inteira.
    const cidadesNorm = cidades.map(normCid);
    const cidadesFinal = f.intencao === 'temporada'
      ? (cidadesNorm.length
        ? (cidadesNorm.filter(c => CIDADES_TEMPORADA.has(c)).length ? cidadesNorm.filter(c => CIDADES_TEMPORADA.has(c)) : ['__sem_cidade__'])
        : [...CIDADES_TEMPORADA])
      : cidadesNorm;
    if (cidadesFinal.length) p.push(`cidade_norm=in.(${cidadesFinal.map(encodeURIComponent).join(',')})`);
    // PAGAMENTO: buckets por MODALIDADE, idênticos aos da tela e da RPC (hipotecado =
    // judicial; a_vista/financiado = não-judicial). Sem isto, o e-mail mandava imóvel
    // à vista para quem só quer parcelado.
    const canon = pagCanon(f.pagamento);
    if (canon.length) {
      const ors = [];
      if (canon.includes('a_vista'))    ors.push('and(forma_pagamento.eq.a_vista,or(modalidade.neq.judicial,modalidade.is.null))');
      if (canon.includes('financiado')) ors.push('and(forma_pagamento.eq.financiado,or(modalidade.neq.judicial,modalidade.is.null))');
      if (canon.includes('hipotecado')) ors.push('or(modalidade.eq.judicial,forma_pagamento.eq.hipotecado)');
      // Literais fixos (sem dado do cliente) → vão sem encode, que é como o PostgREST
      // documenta a árvore lógica; encodar a vírgula aqui só arrisca quebrar o parser.
      if (ors.length) p.push(`or=(${ors.join(',')})`);
    }
    return p.length ? '&' + p.join('&') : '';
  };

  // RAIO — o recorte geográfico do filtro salvo (chave `__raio`, gravada pela Busca desde
  // 07/08). Sem este caminho o cron caía no condFiltro puro: um filtro salvo COM raio e SEM
  // cidade virava uma busca NACIONAL, e o cliente recebia imóvel a 900 km do círculo que ele
  // desenhou no mapa. No modo raio a cidade é só o CENTRO (não filtra) e o bairro é ignorado
  // — exatamente como na tela.
  // Os critérios do filtro salvo traduzidos para a RPC de raio, SEM a geografia — assim o
  // mesmo filtro pode ser buscado em qualquer raio (ver a escada em `buscarPorFiltro`).
  const criteriosRpc = (f, lim, tetoFaixa) => {
    const tipos = Array.isArray(f.tipos) ? f.tipos.filter(Boolean) : [];
    // Aqui a interseção NÃO acrescenta 'imovel' — a própria RPC já aceita `tipo='imovel'`
    // como curinga; é a mesma tradução que a tela faz no caminho do raio.
    const aj = ajustarFiltrosPorIntencao(f.intencao, tipos, 0);
    const tiposRpc = aj.tipos;
    return {
      lim: Math.min(200, Math.max(lim * 4, 40)),
      tipos_filtro: tiposRpc,
      estado_filtro: f.estado || '',
      modalidades_filtro: Array.isArray(f.modalidades) ? f.modalidades.filter(Boolean) : [],
      pagamentos_filtro: pagCanon(f.pagamento),
      desconto_min: Math.max(DESC_MIN, Number(f.descontoMin) || 0, aj.descontoMin),
      ...(numOnly(f.valorMin) ? { valor_min: numOnly(f.valorMin) } : {}),
      ...(tetoEfetivo(f, tetoFaixa) ? { valor_max: tetoEfetivo(f, tetoFaixa) } : {}),
    };
  };

  const porDesconto = (a, b) => (Number(b.desconto_percentual) || 0) - (Number(a.desconto_percentual) || 0);

  const buscarNoRaio = async (f, lim, tetoFaixa, lat, lng, raioMetros) => {
    const linhas = await rpc('buscar_por_raio_v2', {
      lat, lng, raio_metros: raioMetros, ...criteriosRpc(f, lim, tetoFaixa),
    });
    // A RPC ordena por DISTÂNCIA; o e-mail leva sempre o maior desconto primeiro.
    return (linhas || []).sort(porDesconto);
  };

  const buscarPorRaio = async (f, lim, tetoFaixa = 0) => {
    const c = f.__raio?.centro; const km = Number(f.__raio?.km) || 0;
    if (!c || !km || !Number.isFinite(Number(c.lat)) || !Number.isFinite(Number(c.lng))) return null;
    return buscarNoRaio(f, lim, tetoFaixa, Number(c.lat), Number(c.lng), km * 1000);
  };

  // ESCADA DE RAIO DO CONTRATO (regra do dono, 25/08): "não pode mandar que não encontrou".
  //
  // O passo do contrato casava LISTA DE CIDADES exata e parava ali — não tinha raio nenhum.
  // Um filtro salvo cujas cidades não têm oferta na semana devolvia zero e ficava zero, e a
  // única saída era o e-mail vir curto. Medido no caso que originou a regra: as cidades
  // exatas do cliente (Barueri, Santana de Parnaíba) rendiam 0 sob o teto dele, enquanto o
  // MESMO filtro num raio de 25 km em volta de Barueri rende 15 — o alcance nunca foi o
  // problema, a ausência do raio era.
  //
  // A escada mantém TODO o resto do filtro (tipo, modalidade, pagamento, desconto, teto,
  // UF) e abre SÓ a geografia, do anel menor para o maior, parando assim que fecha as
  // vagas. Ou seja: continua sendo o que o cliente pediu, um pouco mais longe.
  //
  // Teto de 200 km preservado (regra do dono, 01/08: acima disso o deslocamento inviabiliza
  // a visita/arremate). Se nem a 200 km fechar, manda menos — nunca "não encontramos".
  const RAIOS_ESCADA = [25000, 50000, 100000, 200000];

  const buscarPorFiltro = async (f, lim, tetoFaixa = 0, cidadeCadastro = '', ufCadastro = '', alcance = null) => {
    const achados = new Map();
    const juntar = (lista) => { for (const im of (lista || [])) if (im?.id && !achados.has(im.id)) achados.set(im.id, im); };

    // 1) O recorte que o cliente desenhou: o círculo dele (__raio) ou a lista de cidades.
    const porRaio = await buscarPorRaio(f, lim, tetoFaixa);
    if (porRaio) juntar(porRaio);
    else juntar(await sbGet(`imoveis_leilao?select=${SEL}&ativo=eq.true${FILTRO_DISPUTAVEL_QS()}${condFiltro(f, tetoFaixa)}&order=desconto_percentual.desc&limit=${lim}`));
    if (achados.size >= lim) return [...achados.values()].sort(porDesconto);

    // 2) Não fechou — abre o raio. Centro: o círculo do cliente, senão a 1ª cidade do
    //    filtro, senão a cidade do CADASTRO (a âncora que vale sempre).
    const cCli = f.__raio?.centro;
    const centro = (cCli && Number.isFinite(Number(cCli.lat)) && Number.isFinite(Number(cCli.lng)))
      ? { lat: Number(cCli.lat), lng: Number(cCli.lng) }
      : centroide((Array.isArray(f.cidades) && f.cidades[0]) || cidadeCadastro, f.estado || ufCadastro);
    if (!centro) return [...achados.values()].sort(porDesconto);

    const jaCoberto = (Number(f.__raio?.km) || 0) * 1000;
    for (const raio of RAIOS_ESCADA) {
      if (achados.size >= lim) break;
      if (raio <= jaCoberto) continue;   // o círculo do cliente já varreu este anel
      juntar(await buscarNoRaio(f, lim, tetoFaixa, centro.lat, centro.lng, raio));
      // Registra o alcance: sem isto, o sinal no Cliente 360 diria "faltou" sem dizer
      // até onde procuramos — e a providência do dono depende exatamente disso.
      if (alcance) alcance.max = Math.max(alcance.max || 0, raio);
    }
    return [...achados.values()].sort(porDesconto);
  };

  let gravacoesFalhas = 0; // 13/12: cadência/dedup que não gravaram depois de um e-mail que saiu (ver o laço)
  let veiculosEnviados = 0; // veículos no fim do e-mail (23/10)
  let iaUsadas = 0, iaFalhas = 0; // curadoria por IA (./_curadoria.js) — vai na resposta do cron
  let CURADORIA_IA = CURADORIA_IA_ENV;
  if (!CURADORIA_IA) {
    // Falha ao ler o interruptor = IA desligada nesta rodada (vale a pontuação) — e fica no log.
    const [cfg] = await sbGet('app_config?key=eq.curadoria_ia&select=value');
    CURADORIA_IA = !!cfg && String(cfg.value).replace(/"/g, '') === 'true';
  }
  const porSegmento = {}; let imediatos = 0;
  let suprimidos = 0;
  let adiadosPorTeto = 0; // não couberam no teto de hoje — saem no próximo dia útil

  const perguntas = { cidade: 0, continuar: 0 };
  const contar = (perfil, seg) => {
    enviados++;
    if (!ehPrioritario(perfil)) gratuitosHoje++;
    porSegmento[seg.segmento] = (porSegmento[seg.segmento] || 0) + 1;
  };
  let acervoCidades; // lido uma vez por rodada; null = falhou (sobra a cidade do DDD)
  const cidadesDoAcervo = async () => (acervoCidades === undefined ? (acervoCidades = await rpc('cidades_com_oportunidade', {}) || null) : acervoCidades);

  /** Reserva a vaga do dia, envia e registra (ritmo e histórico). 'ok' | 'falhou' | 'sem_vaga'. */
  async function despachar(perfil, email, a, { tipo, assunto, html, variante = null }) {
    // RESERVA ATÔMICA (14/09), logo antes do envio: `enviarEmail` e `drenar-fila-emails-cron.js` usam o MESMO contador.
    // Em massa: para no TETO_EM_MASSA e deixa a vaga do transacional (ver _email.js).
    if (!testeEmail) {
      const reserva = reservarOrcamentoEmail ? await reservarOrcamentoEmail(tipo) : { permitido: true };
      if (!reserva.permitido) { cortadoPorOrcamentoEmail = true; return 'sem_vaga'; }
      restanteHoje--;
    }
    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: email, subject: assunto, html }),
      signal: AbortSignal.timeout(20000),
    });
    if (!emailRes.ok) { console.error('[alertas] Resend recusou', perfil.id, emailRes.status, (await emailRes.text().catch(() => '')).slice(0, 200)); return 'falhou'; }
    // O id do Resend é a CHAVE que o /api/resend-webhook usa para casar entrega e abertura com a linha do emails_log.
    const resendId = await emailRes.json().then((d) => d?.id || null).catch(() => null);
    // Daqui em diante o e-mail JÁ SAIU: falha de gravação é registrada e o envio continua contando.
    // O alerta imediato NÃO mexe no relógio da cadência: a semanal segue igual.
    if (tipo !== 'oportunidade_imediata') {
      try {
        const rCad = await fetch(`${URL_}/rest/v1/alertas_email?on_conflict=user_id`, {
          method: 'POST',
          headers: { ...hdr, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({ user_id: perfil.id, ultimo_envio: new Date().toISOString(), total_enviados: (a?.total_enviados || 0) + 1 }),
          signal: AbortSignal.timeout(15000),
        });
        if (!rCad.ok) { gravacoesFalhas++; console.error('[alertas] CADÊNCIA NÃO GRAVADA (pode reenviar fora do ritmo)', perfil.id, rCad.status, (await rCad.text().catch(() => '')).slice(0, 200)); }
      } catch (e) { gravacoesFalhas++; console.error('[alertas] CADÊNCIA NÃO GRAVADA (rede)', perfil.id, e?.message || e); }
    }
    // O histórico alimenta a régua (aberturas, pergunta já feita): falha aqui faz a pergunta se repetir, então aparece.
    try {
      const rLog = await fetch(`${URL_}/rest/v1/emails_log`, {
        method: 'POST',
        headers: { ...hdr, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ user_id: perfil.id, destinatario: String(email).toLowerCase(), assunto, tipo, status: 'enviado', resend_id: resendId, variante }),
        signal: AbortSignal.timeout(15000),
      });
      if (!rLog.ok) { gravacoesFalhas++; console.error('[alertas] HISTÓRICO NÃO GRAVADO', perfil.id, rLog.status, (await rLog.text().catch(() => '')).slice(0, 200)); }
    } catch (e) { gravacoesFalhas++; console.error('[alertas] HISTÓRICO NÃO GRAVADO (rede)', perfil.id, e?.message || e); }
    return 'ok';
  }

  for (const perfil of perfis) {
    // Corte por ORÇAMENTO DE TEMPO antes de começar mais um usuário (quem falta segue na fila).
    if (!testeEmail && Date.now() - T0 > ORCAMENTO_MS) { cortadoPorTempo = true; break; }
    // Dose diária do gratuito: a fila traz os pagantes antes, então aqui só resta gratuito.
    if (!testeEmail && !ehPrioritario(perfil) && gratuitosHoje >= doseDia) break;
    let adiado = false; // sem vaga no teto do Resend: NÃO conta como tratado
    // Corte por ORÇAMENTO DE E-MAIL: a reserva de verdade agora é ATÔMICA e acontece logo
    // antes do fetch ao Resend, dentro do try (ver `reservarOrcamentoEmail()` abaixo) — não
    // dá mais pra checar aqui em cima com uma foto em memória (era a fonte da corrida).
    try {
      const email = emailMap.get(perfil.id); if (!email || !RESEND_KEY) continue;
      // Endereço morto: não insiste. Fica ANTES de qualquer trabalho caro (RPC de raio,
      // montagem do HTML) — o motivo já está gravado em `emails_supressao`, e o contador
      // abaixo é o que aparece no rastro da varredura.
      if (suprimidosNoLote.has(email)) { suprimidos++; continue; }
      const a = alertaMap[perfil.id];
      const seg = segmentoCadencia(perfil, sinaisMap[perfil.id], cadCfg);
      let modo = 'recorrente'; // 'recorrente' | 'imediato' (alerta do pagante, ver abaixo)
      if (!testeEmail) {
        // A MESMA régua que montou a fila, conferida de novo com a leitura deste lote (opt-out, cadência).
        modo = modoDeEnvio(perfil, a, sinaisMap[perfil.id], cadCfg, { forcar });
        if (!modo) continue;
        // TETO DE 100/DIA (24/09): antes de qualquer trabalho caro. Quem não cabe hoje NÃO é
        // marcado como enviado e sai no próximo dia útil. O gratuito para antes, deixando a sobra
        // para pagante/assessorado que ainda estejam adiante neste lote ou nos encadeados.
        if (!cabeNoOrcamento(seg.segmento, restanteHoje, cadCfg)) { adiadosPorTeto++; adiado = true; continue; }
      }

      // ── Seleção assertiva ────────────────────────────────────────────────
      // Referência = CIDADE do usuário (filtro salvo ou cadastro), nunca o estado.
      const savedFilters = filtroListMap[perfil.id] || [];
      const temPerfil = savedFilters.length > 0;
      const filtroBase = savedFilters[0] || a?.filtros || {};
      // 25/08 (regra do dono): a CIDADE DO CADASTRO é a âncora geográfica e vale SEMPRE.
      // Antes ela só entrava quando NÃO havia filtro salvo com cidade — e como `filtroBase` é
      // o filtro mais RECENTE (order=criado_em.desc), um filtro salvo de outra cidade a
      // substituía por inteiro. Foi o que aconteceu com o cliente que perguntou por que não
      // recebia: mora em Barueri, salvou um filtro de São Paulo, e o e-mail virou
      // "12 oportunidades em São Paulo — SP", sem um único imóvel da região dele.
      // 08/12: as cidades de interesse do perfil (Dossiê do PPA7D, "onde quer comprar") entram logo
      // depois da cidade do cadastro, cada uma com a SUA UF (podem ser de outro estado).
      const interessePerfil = cidadesDeInteresse(perfil);
      const ufDaCidade = new Map(interessePerfil.filter((c) => c.uf).map((c) => [normCid(c.cidade), c.uf]));
      const cidadesRegiao = [perfil.endereco_cidade, ...interessePerfil.map((c) => c.cidade), ...(Array.isArray(filtroBase.cidades) ? filtroBase.cidades : [])]
        .map(c => String(c || '').trim()).filter(Boolean)
        .filter((c, i, arr) => arr.findIndex(x => normCid(x) === normCid(c)) === i);
      const cidadesRef = cidadesRegiao;
      const cidade = cidadesRef[0] || '';
      // UF do CADASTRO primeiro, pelo mesmo motivo.
      const uf = perfil.endereco_uf || filtroBase.estado || '';

      // CIDADE EM UM CLIQUE (29/12): sem nenhuma referência de cidade, a primeira vez é a pergunta, não a lista do
      // Brasil. Quem não responde volta a receber a lista, com a pergunta no topo. Quem paga nunca perde a lista.
      const semCidade = !cidadesRef.length && !temPerfil;
      const cidadesBotao = semCidade ? sugerirCidades(perfil.telefone, await cidadesDoAcervo()) : [];
      const pergunta = modo === 'recorrente' && !ehPrioritario(perfil)
        ? perguntaDaVez({ segmento: seg.segmento, semCidade, sinais: sinaisMap[perfil.id] }) : null;
      if (pergunta) {
        const saiu = await despachar(perfil, email, a, emailPergunta({
          qual: pergunta, userId: perfil.id, nome: perfil.nome ? perfil.nome.split(' ')[0] : '', cidades: cidadesBotao, semCidade,
          cabecalho: cabecalhoEmailHTML(), unsubUrl: `${BASE}/api/cancelar-alertas?token=${assinarUnsub(perfil.id)}`,
        }));
        if (saiu === 'sem_vaga') { adiado = true; break; }
        if (saiu === 'ok') { perguntas[pergunta]++; contar(perfil, seg); }
        continue;
      }

      const enviadosSet = enviadosMap[perfil.id] || new Set();
      const LIMITE = modo === 'imediato' ? 3 : seg.itens;
      // CURADORIA (24/09): junta ~30 candidatos e ESCOLHE 12 (./_curadoria.js), em vez de parar
      // nos 12 primeiros por desconto. As buscas abaixo enchem até CANDIDATOS.
      const CANDIDATOS = 30;
      const pool = new Map();
      const add = (im, isNovo, origem) => { if (im && im.id && !pool.has(im.id)) pool.set(im.id, { im, isNovo, origem }); };
      // O e-mail SÓ leva imóveis NOVOS (nunca enviados a este usuário) — sempre novas
      // oportunidades, sem repetir. Se não houver novidade suficiente, manda menos (não
      // recicla). Cada fonte já vem ordenada por maior desconto (>40% lideram).
      const despejar = (lista, limite, origem = 'regiao', tipoPreferido = null) => {
        // LEILÃO ENCERRADO nunca entra no e-mail (07/08). Mandar toda segunda um lote cujo prazo
        // já passou é pior que mandar menos: o cliente clica, se interessa e descobre que não dá
        // mais para dar lance. Ponto de estrangulamento único — TODAS as fontes de lote (filtro
        // salvo, raio, similares, país) passam por aqui.
        const frescos = (lista || []).filter(im => im && im.id && !enviadosSet.has(im.id)
          && !encerradoPorDatas(im).encerrado);
        // TIPO PREFERIDO (clique no e-mail, 10/09): reordena sem filtrar — ver priorizarTipo.
        const ordenados = priorizarTipo(frescos, tipoPreferido);
        let n = 0;
        for (const im of ordenados) {
          if (n >= limite || pool.size >= CANDIDATOS) break;
          if (!pool.has(im.id)) { add(im, true, origem); n++; }
        }
      };

      // Teto da faixa de capital: calculado AQUI, antes do passo 1, porque o caminho dos
      // filtros salvos precisa dele. Antes de 25/08 ele nascia mais abaixo e por isso o
      // passo 1 mandava imóvel acima do capital do cliente.
      const tetoFaixa = TETO_FAIXA[perfil.faixa_capital] || 0;
      // Até onde a busca precisou ir. Vira `raio_max_m` no registro do Cliente 360.
      const alcance = { max: 0 };

      // 1) O CONTRATO — os filtros salvos (regra do dono, 25/08).
      //    Era uma COTA de 6 de 12; virou PRIORIDADE: o que o cliente pediu explicitamente
      //    entra primeiro e pode levar as 12 vagas. Só o que sobrar é preenchido pelo
      //    passo 2 (região do cadastro). A divisão fixa em 6 reservava metade do e-mail
      //    para sugestão mesmo quando o filtro do cliente tinha material de sobra.
      //    As 12 continuam distribuídas ENTRE os filtros salvos, para que um filtro
      //    prolífico não engula os outros três.
      if (temPerfil) {
        const porFiltro = Math.max(1, Math.ceil(CANDIDATOS / savedFilters.length));
        for (const f of savedFilters) {
          if (pool.size >= CANDIDATOS) break;
          despejar(await buscarPorFiltro(f, porFiltro * 4, tetoFaixa, perfil.endereco_cidade, perfil.endereco_uf, alcance), porFiltro, 'filtro');
        }
      }

      // 2) Complemento (20% + o que faltar) via RAIO CRESCENTE da(s) cidade(s) de
      //    referência, RESPEITANDO O PERFIL DO INVESTIDOR (regra do dono): a triagem
      //    (faixa de capital, forma de pagamento) + os filtros do alerta (tipo/
      //    modalidade/pagamento/teto) moldam o que entra — não só o desconto.
      //    1º passe: anéis 50→200km com o perfil completo (tipo/modalidade/pagamento
      //    + teto). Se não fechar as 12, 2º passe relaxa as PREFERÊNCIAS mas MANTÉM
      //    o teto de capital: imóvel acima do que o cliente consegue pagar é
      //    irrelevante, não vaga a preencher.
      // Raio MÁXIMO 200km (regra do dono, 01/08): acima disso o deslocamento inviabiliza
      // a visita/arremate p/ a maioria dos investidores — melhor mandar menos que mandar
      // imóvel a 400km. (Já foi 400km; antes disso, quase-nacional colava RJ p/ cliente SP.)
      const RAIOS_M = [50000, 100000, 200000];
      // Teto usado nos caminhos de cidade-do-cadastro. `tetoFaixa` e `TETO_FAIXA` agora
      // vivem acima (o passo 1 também precisa deles). O valorMax do alerta, quando menor,
      // prevalece — é exatamente o que `tetoEfetivo` faz.
      const tetoPerfil = tetoEfetivo(filtroBase, tetoFaixa);
      // 24/09 — O PERFIL DECLARADO NA TRIAGEM passa a moldar o TIPO da sugestão de região.
      // Até aqui `perfil_investidor` era perguntado e ignorado: a Alessandra (uso próprio,
      // 150-400k) abria todo e-mail e nunca clicava — recebia TERRENO em Santana de Parnaíba.
      // Filtro salvo com tipos continua mandando (é pedido explícito); sem ele, o perfil decide.
      // E quando o tipo veio do PERFIL, o 2º passe relaxa só modalidade — nunca devolve terreno
      // a quem declarou que quer morar.
      const tiposDoFiltro = Array.isArray(filtroBase.tipos) ? filtroBase.tipos.filter(Boolean) : [];
      const tiposDoPerfil = tiposDoInvestidor(perfil); // tipos marcados no perfil; sem eles, os da intenção
      const tiposPref = tiposDoFiltro.length ? tiposDoFiltro : tiposDoPerfil;
      const tiposFixosDoPerfil = !tiposDoFiltro.length && tiposDoPerfil.length > 0;
      const modsPref = Array.isArray(filtroBase.modalidades) ? filtroBase.modalidades.filter(Boolean) : [];
      // Só no passo 2 (região) — ver tipoPreferidoMap acima. O passo 1 (contrato) é
      // preferência EXPLÍCITA do cliente e não deve ser reordenado por um sinal inferido.
      const tipoPreferido = tipoPreferidoMap[perfil.id] || null;
      // pagCanon: o filtro salvo guarda a CHAVE do checkbox ('aVista'); a RPC espera o valor
      // canônico ('a_vista'). Sem converter, a preferência de pagamento do cliente ia para a
      // RPC como string desconhecida e não casava nada.
      // 25/08 (regra do dono): o preenchimento por REGIÃO respeita teto de capital e TIPO,
      // mas NÃO exige a forma de pagamento. Motivo medido no caso que originou a mudança:
      // em Barueri + 25 km, sob o teto do cliente, há 100 imóveis no perfil dele — mas só
      // 1 quando se exige "financiado". Exigir pagamento aqui transformava a sugestão de
      // região em e-mail vazio. O CONTRATO (passo 1) continua exigindo tudo, inclusive
      // pagamento: lá é o que o cliente pediu, aqui é o que a região dele oferece.
      const temPref = tiposPref.length || modsPref.length;
      const passes = temPref
        ? [{ tipos: tiposPref, mods: modsPref, pags: [] }, { tipos: tiposFixosDoPerfil ? tiposPref : [], mods: [], pags: [] }]
        : [{ tipos: [], mods: [], pags: [] }];
      for (const pass of passes) {
        if (pool.size >= CANDIDATOS) break;
        for (const cid of cidadesRef.slice(0, 3)) {
          if (pool.size >= CANDIDATOS) break;
          const cen = centroide(cid, normCid(cid) === normCid(perfil.endereco_cidade) ? uf : (ufDaCidade.get(normCid(cid)) || uf));
          if (!cen) continue;
          for (const raio of RAIOS_M) {
            if (pool.size >= CANDIDATOS) break;
            despejar(await rpc('buscar_por_raio_v2', {
              lat: cen.lat, lng: cen.lng, raio_metros: raio, lim: 40, desconto_min: DESC_MIN,
              tipos_filtro: pass.tipos, modalidades_filtro: pass.mods, pagamentos_filtro: pass.pags,
              ...(tetoPerfil ? { valor_max: tetoPerfil } : {}),
            }), CANDIDATOS - pool.size, 'regiao', tipoPreferido);
            alcance.max = Math.max(alcance.max, raio);
          }
        }
      }
      // Fallback por NOME da cidade (sem coordenada no centróide offline): escopado
      // pela UF (homônimas: Palmas/TO vs Palmas/PR) + teto do perfil + desconto ≥ DESC_MIN.
      if (pool.size < CANDIDATOS) {
        for (const cid of cidadesRef.slice(0, 3)) {
          if (pool.size >= CANDIDATOS) break;
          const ufCid = normCid(cid) === normCid(perfil.endereco_cidade) ? uf : (ufDaCidade.get(normCid(cid)) || uf);
          despejar(await sbGet(`imoveis_leilao?select=${SEL}&ativo=eq.true${FILTRO_DISPUTAVEL_QS()}${ufCid ? `&estado=eq.${encodeURIComponent(ufCid)}` : ''}&cidade=ilike.*${encodeURIComponent(cid)}*&desconto_percentual=gte.${DESC_MIN}${tetoPerfil ? `&valor_minimo_ref=lte.${tetoPerfil}` : ''}${tiposFixosDoPerfil ? `&tipo=in.(${tiposPref.map(encodeURIComponent).join(',')})` : ''}&order=desconto_percentual.desc&limit=24`), CANDIDATOS - pool.size, 'regiao', tipoPreferido);
        }
      }

      // 2b) REMOVIDO em 25/08. Existia para devolver aos filtros salvos a sobra da cota de
      //     6; com o passo 1 varrendo TODOS os filtros já com as 12 vagas, este bloco
      //     repetia exatamente as mesmas consultas e não podia achar nada novo — só
      //     gastava chamada e embaralhava a ordem entre contrato e região.

      // 3) Similares às arrematações do usuário (mesmo tipo), se ainda faltar.
      if (pool.size < CANDIDATOS) {
        const meus = arremMap[perfil.id] || [];
        const tipos = [...new Set(meus.map(i => arremInfo[i]?.tipo).filter(Boolean))];
        for (const t of tipos.slice(0, 2)) {
          if (pool.size >= CANDIDATOS) break;
          despejar(await sbGet(`imoveis_leilao?select=${SEL}&ativo=eq.true${FILTRO_DISPUTAVEL_QS()}&tipo=eq.${encodeURIComponent(t)}${uf ? `&estado=eq.${uf}` : ''}&desconto_percentual=gte.${DESC_MIN}${tetoPerfil ? `&valor_minimo_ref=lte.${tetoPerfil}` : ''}&order=desconto_percentual.desc&limit=8`), CANDIDATOS - pool.size);
        }
      }

      // 4) Rede final: completa com as melhores do país (maior desconto, sem geografia)
      //    APENAS para quem NÃO tem nenhuma referência de região (sem cidade E sem filtro
      //    salvo). Para quem TEM região, NÃO caímos no acervo nacional — melhor mandar
      //    menos que mandar imóvel de outro estado (push/e-mail seguem cidade+filtros).
      const temRegiao = !!(uf || (cidadesRef && cidadesRef.length));
      if (pool.size < CANDIDATOS && !temRegiao) {
        despejar(await sbGet(`imoveis_leilao?select=${SEL}&ativo=eq.true${FILTRO_DISPUTAVEL_QS()}&desconto_percentual=gte.${DESC_MIN}${tetoPerfil ? `&valor_minimo_ref=lte.${tetoPerfil}` : ''}&order=desconto_percentual.desc&limit=40`), CANDIDATOS - pool.size);
      }

      // Rede de segurança: só oportunidade ATRATIVA (desconto ≥ DESC_MIN) entra no e-mail,
      // qualquer que tenha sido o caminho de seleção. Exclui 1ª praça / valor perto da
      // avaliação (ex.: extrajudicial da Caixa antes da 2ª praça, desconto ~0 ou negativo).
      // Ordena por MAIOR desconto e pega até 12.
      // 11/09: a mesma rede de segurança agora tambem repete o teto de capital
      // (`tetoPerfil`), não só o desconto. Achado do invariante `alerta_acima_do_capital`:
      // um imóvel de R$360mil (faixa "ate_150k", teto R$200mil) foi enviado a uma cliente em
      // 08/09 — TODOS os 4 caminhos de seleção (filtro salvo, raio, nome de cidade, similares)
      // já aplicam `tetoPerfil` corretamente hoje, e não achei o ponto exato por onde esse
      // item escapou (o histórico mostra o MESMO imóvel vazando pra outra faixa baixa em
      // 24/08, um dia antes do fix de 25/08 — pode ser resíduo de pool que sobreviveu a algum
      // caminho não coberto, ou dado que só existia sob condição não reproduzida aqui). Em vez
      // de deixar o ponto cego aberto até achar a causa exata, o filtro final — que por
      // desenho é "qualquer que tenha sido o caminho" — passa a barrar os dois invariantes no
      // mesmo lugar: nenhum item entra no e-mail sem desconto mínimo E sem respeitar o teto.
      // CURADORIA (24/09, ./_curadoria.js). A rede de segurança continua a mesma (desconto ≥
      // DESC_MIN E teto de capital, qualquer que tenha sido o caminho); o que muda é a ORDEM:
      // antes "filtro salvo primeiro, depois maior desconto"; agora uma pontuação que pesa perfil,
      // distância da cidade, faixa de preço ideal, o que o cliente abriu no site e a qualidade do
      // lote. Com CURADORIA_IA=1 o Haiku escolhe entre os 24 melhores e escreve o motivo; se
      // falhar, vale a ordem da pontuação (e o motivo da falha vai para o log e para a linha).
      const centroCli = centroide(cidade, uf);
      const ctxCur = {
        perfil_investidor: perfil.perfil_investidor, tipos: tiposDoPerfil, faixa_capital: perfil.faixa_capital,
        forma_pagamento: perfil.forma_pagamento, tetoPerfil, centro: centroCli,
        primeiro_lance_prazo: perfil.primeiro_lance_prazo, preocupacoes: perfil.preocupacoes,
        bairros: perfil.perfil_ia?.bairros, comportamento: vistosMap[perfil.id] || null, cidade: [cidade, uf].filter(Boolean).join('/'),
      };
      const pontuados = [...pool.values()]
        .filter(v => (Number(v.im.desconto_percentual) || 0) >= DESC_MIN)
        .filter(v => !tetoPerfil || (Number(v.im.valor_minimo_ref ?? v.im.valor_minimo) || 0) <= tetoPerfil)
        .map(v => {
          const r = pontuarCandidato(v.im, { ...ctxCur, origem: v.origem });
          const km = distanciaKm(centroCli, v.im.latitude != null ? { lat: Number(v.im.latitude), lng: Number(v.im.longitude) } : null);
          return { ...v, pontos: r.pontos, motivos: r.motivos, km };
        })
        .sort((x, y) => y.pontos - x.pontos);
      let selec = pontuados.slice(0, LIMITE).map(v => ({ ...v, motivo: motivoCurto(v.motivos) }));
      let curadoria = 'regra';
      if (CURADORIA_IA && modo !== 'imediato' && pontuados.length > 1) {
        const ia = await curarComIA(pontuados.slice(0, 24), ctxCur, { limite: LIMITE });
        if (ia.ok) {
          const porId = new Map(pontuados.map(v => [v.im.id, v]));
          const escolhidos = ia.escolhidos.map(e => ({ ...porId.get(e.id), motivo: e.motivo || motivoCurto(porId.get(e.id).motivos) }));
          // A IA pode escolher menos — completa pela pontuação para o e-mail não sair curto (e o
          // registro de "cobertura incompleta" do Cliente 360 não acusar falta que não existe).
          const ja = new Set(escolhidos.map(v => v.im.id));
          const resto = pontuados.filter(v => !ja.has(v.im.id)).slice(0, Math.max(0, LIMITE - escolhidos.length))
            .map(v => ({ ...v, motivo: motivoCurto(v.motivos) }));
          selec = [...escolhidos, ...resto];
          curadoria = 'ia'; iaUsadas++;
        } else {
          curadoria = 'regra:ia_falhou'; iaFalhas++;
          console.error('[alertas] curadoria IA falhou — ordem da pontuação mantida', perfil.id, ia.erro);
        }
      }
      if (modo === 'imediato') {
        // ALERTA IMEDIATO DO PAGANTE (24/09): só lote NOVO (criado nas últimas N horas) E
        // excepcional para ELE (nota ≥ piso da curadoria). Nada disso → não manda nada hoje:
        // alerta que chega sem ser excepcional ensina a ignorar o alerta.
        const desde = Date.now() - cadCfg.imediato_janela_horas * 3600 * 1000;
        selec = pontuados
          .filter(v => v.pontos >= cadCfg.imediato_piso_pontos && v.im.criado_em && new Date(v.im.criado_em).getTime() >= desde)
          .slice(0, LIMITE).map(v => ({ ...v, motivo: motivoCurto(v.motivos) }));
        curadoria = 'imediato';
      }
      const top = selec.map(v => v.im);
      if (!top.length) continue;
      const nContrato = selec.filter(v => v.origem === 'filtro').length;

      // VEÍCULOS (23/10, pedido do dono): até `itens_veiculos` (5) no fim do e-mail para quem respondeu
      // o questionário com interesse (ou já clicou em 2+ veículos) — ./_curadoria-veiculos.js. Nunca no
      // alerta imediato (é sobre UM imóvel excepcional) e nunca sem o histórico do lote (dedup).
      let veicSelec = [], pv = null;
      if (modo !== 'imediato' && veicSinaisArr !== null) {
        pv = perfilVeiculo(perfil, veicSinaisMap[perfil.id] || [], { limite: Number(cadCfg.itens_veiculos ?? 5) });
        if (pv.quantidade > 0) {
          const jaVeic = new Set((veicSinaisMap[perfil.id] || []).filter(r => r.sinal === 'enviado').map(r => r.veiculo_id));
          veicSelec = selecionarVeiculos(await poolVeiculos(pv), pv, jaVeic);
        }
      }

      // COBERTURA INCOMPLETA → registro no Cliente 360 (regra do dono, 25/08).
      // O teto de 200 km fica de pé (regra de 01/08: acima disso o deslocamento inviabiliza
      // visita e arremate). Mas quando nem os 200 km fecham as 12, o e-mail sai curto — e
      // isso NÃO pode acontecer em silêncio: grava aqui, aparece no Cliente 360, e o dono
      // decide a providência. Só grava quando FALTA; e-mail completo não deixa rastro.
      if (!testeEmail && modo !== 'imediato' && top.length < LIMITE) {
        try {
          const rCob = await fetch(`${URL_}/rest/v1/alerta_cobertura`, {
            method: 'POST',
            headers: { ...hdr, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
            body: JSON.stringify({
              user_id: perfil.id, vagas: LIMITE, encontrados: top.length,
              contrato: nContrato, regiao: top.length - nContrato,
              raio_max_m: alcance.max || null,
              cidade_ref: cidade || null, uf_ref: uf || null,
            }),
            signal: AbortSignal.timeout(15000),
          });
          // Checar .ok de propósito: se a gravação falhar em silêncio, o Cliente 360 mostra
          // "0 clientes com cobertura incompleta" — ausência de registro entregue como
          // ausência de problema, que é o defeito que este registro existe para evitar.
          if (!rCob.ok) console.error('[alertas] cobertura', rCob.status, (await rCob.text().catch(() => '')).slice(0, 200));
        } catch (e) { console.error('[alertas] cobertura erro', e?.message); }
      }

      const local = [cidade, uf].filter(Boolean).join(' — ') || 'Brasil';
      const unsubUrl = `${BASE}/api/cancelar-alertas?token=${assinarUnsub(perfil.id)}`; // one-click LGPD (sem login)

      // Cabeçalho de cada bloco. Sem isto o cliente não distingue o que ele pediu do que a
      // plataforma sugeriu — foi a confusão que gerou a pergunta ("fiz 4 filtros e recebo
      // imóvel de outra cidade"). Só aparece quando há os dois tipos no mesmo e-mail.
      const tituloBloco = (txt, sub) => `
        <div style="margin:4px 0 12px;">
          <div style="font-size:13px;font-weight:800;color:#0f172a;">${escapeHtml(txt)}</div>
          <div style="font-size:11px;color:#94a3b8;margin-top:2px;">${escapeHtml(sub)}</div>
        </div>`;
      const temOsDois = nContrato > 0 && nContrato < selec.length;

      const cards = selec.map(({ im, origem, motivo }, idx) => {
        let cabecalho = '';
        if (temOsDois && idx === 0) {
          cabecalho = tituloBloco('Do seu filtro salvo', 'Bate com os critérios que você montou na Busca');
        } else if (temOsDois && idx === nContrato) {
          cabecalho = tituloBloco(`Da sua região — ${cidade || 'seu cadastro'}`,
            'Dentro do seu perfil de investidor, para completar a semana');
        }
        // Rastreado (10/09): o clique aqui é o sinal de preferência de TIPO (ver
        // tipoPreferidoMap acima e `registrarInteresse` em api/clique.js) — por isso 'tipo'
        // tem que ser exatamente 'oportunidades', é o que api/clique.js casa. `origem` vai
        // como utm_content (convenção de _utm.js: posição do link dentro da peça), então dá
        // para medir se o que o cliente PEDIU converte mais que o que foi SUGERIDO.
        const url = linkRastreado(perfil.id, 'oportunidades', `/#/imovel/${im.id}?${utmEmail('oportunidades', origem)}`);
        const verLeiloeiro = podeVerLeiloeiro(perfil.role);
        const fotoUrl = fotoParaEmail(im, BASE, verLeiloeiro);
        const foto = fotoUrl ? `<a href="${url}"><img src="${fotoUrl}" alt="" style="width:100%;height:130px;object-fit:cover;display:block;border-radius:10px 10px 0 0;"></a>` : '';
        const desc = Number(im.desconto_percentual) || 0;
        const descTag = desc > 0 ? `<span style="display:inline-block;background:#f0fdf4;color:#059669;border:1px solid #bbf7d0;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:700;">${Math.round(desc)}% OFF</span>` : '';
        // Prazo real: o e-mail mostra a data que o cliente precisa respeitar (encerramento),
        // não o dia em que o leilão abriu.
        const dataLabel = fmtData(im.data_fim || im.data_leilao);
        const dataTag = dataLabel ? `<span style="display:inline-block;background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;padding:2px 8px;border-radius:20px;font-size:11px;font-weight:600;margin-left:4px;">📅 ${dataLabel}</span>` : '';
        return `${cabecalho}
        <div style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;margin-bottom:12px;background:#fff;">
          ${foto}
          <div style="padding:14px 16px;">
            <a href="${url}" style="text-decoration:none;color:#0f172a;"><div style="font-size:14px;font-weight:700;margin-bottom:4px;">${escapeHtml((verLeiloeiro ? im.titulo : tituloSemLeiloeiro(im)) || im.endereco || 'Imóvel em leilão')}</div></a>
            <div style="font-size:12px;color:#64748b;margin-bottom:8px;">📍 ${escapeHtml(im.cidade || '')}${im.estado ? ' — ' + escapeHtml(im.estado) : ''}</div>
            ${motivo ? `<div style="font-size:12px;color:#0f766e;background:#f0fdfa;border-radius:8px;padding:6px 8px;margin-bottom:8px;">💡 ${escapeHtml(motivo)}</div>` : ''}
            <div style="margin-bottom:10px;">${descTag}${dataTag}</div>
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div><div style="font-size:11px;color:#94a3b8;">Lance mínimo</div><div style="font-size:16px;font-weight:800;color:#0f172a;">${fmtBRL(im.valor_minimo_ref ?? im.valor_minimo)}</div></div>
              <a href="${url}" style="background:#0D63DB;color:#fff;text-decoration:none;padding:8px 16px;border-radius:8px;font-size:12px;font-weight:700;">Ver imóvel →</a>
            </div>
          </div>
        </div>`;
      }).join('');

      // Cards de veículo: foto SEMPRE pelo nosso proxy por id (a URL original identifica o leiloeiro,
      // que só o plano Veículos libera) e título montado de marca/modelo/ano, não o do leiloeiro.
      const proxBaseV = String(BASE).replace(/:\/\/(www\.)?bidprobrasil\.com\.br/, '://www.bidprobrasil.com.br');
      const cardsVeic = veicSelec.map(({ v, motivos }, idx) => {
        const url = linkRastreado(perfil.id, 'oportunidades', `/#/veiculo/${v.id}?${utmEmail('oportunidades', 'veiculo')}`);
        const nome = [v.marca, v.modelo, v.ano_modelo || v.ano_fabricacao].filter(Boolean).join(' ') || 'Veículo em leilão';
        const desc = Number(v.desconto_fipe_percentual) || 0;
        const motivoV = motivoCurto(motivos);
        return `${idx === 0 ? tituloBloco('🚗 Leilão de veículos', pv?.origem === 'declarado' ? 'Pelo tipo e faixa de FIPE do seu perfil — de qualquer estado, você paga só o frete' : 'Pelos veículos que você tem aberto — de qualquer estado') : ''}
        <div style="border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;margin-bottom:12px;background:#fff;">
          <a href="${url}"><img src="${proxBaseV}/api/img-proxy?veiculo=${v.id}&i=0" alt="" style="width:100%;height:130px;object-fit:cover;display:block;border-radius:10px 10px 0 0;"></a>
          <div style="padding:14px 16px;">
            <a href="${url}" style="text-decoration:none;color:#0f172a;"><div style="font-size:14px;font-weight:700;margin-bottom:4px;">${escapeHtml(nome)}</div></a>
            <div style="font-size:12px;color:#64748b;margin-bottom:8px;">📍 ${escapeHtml(v.cidade || '')}${v.estado ? ' — ' + escapeHtml(v.estado) : ''}${fmtData(v.data_leilao) ? ` · 📅 ${fmtData(v.data_leilao)}` : ''}</div>
            ${v.status_patio === 'nao_confirmado' ? `<div style="display:inline-block;font-size:10px;font-weight:800;color:#92400e;background:#fef3c7;border-radius:8px;padding:2px 7px;margin-bottom:6px;">Pátio não confirmado — confira o edital</div>` : ''}
            ${motivoV ? `<div style="font-size:12px;color:#0f766e;background:#f0fdfa;border-radius:8px;padding:6px 8px;margin-bottom:8px;">💡 ${escapeHtml(motivoV)}</div>` : ''}
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div><div style="font-size:11px;color:#94a3b8;">Lance mínimo${v.valor_fipe ? ` · FIPE ${fmtBRL(v.valor_fipe)}` : ''}</div><div style="font-size:16px;font-weight:800;color:#0f172a;">${fmtBRL(v.valor_minimo)}${desc > 0 ? ` <span style="font-size:11px;color:#059669;font-weight:700;">${Math.round(desc)}% abaixo da FIPE</span>` : ''}</div></div>
              <a href="${url}" style="background:#0f766e;color:#fff;text-decoration:none;padding:8px 16px;border-radius:8px;font-size:12px;font-weight:700;">Ver veículo →</a>
            </div>
          </div>
        </div>`;
      }).join('');
      // Sem declaração: convida a responder as 2 perguntas (o clique já ensina, mas a resposta é mais rápida).
      const convitePerfilVeic = veicSelec.length && pv?.origem !== 'declarado'
        ? `<div style="margin:4px 0 14px;padding:12px 14px;background:#f0fdfa;border:1px solid #99f6e4;border-radius:12px;font-size:12.5px;color:#115e59;line-height:1.5;">Quer receber só o tipo certo — carro, moto ou utilitário? <a href="${BASE}/#/perfil?responder=1" style="color:#0f766e;font-weight:700;">Responder perfil de investidor →</a></div>`
        : '';

      const filtroLink = filtroDoEmail(savedFilters, a?.filtros, cidade, normCid);
      const linkBusca = escapeHtml(`${BASE}${caminhoBusca(filtroLink)}`);

      const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<div style="max-width:600px;margin:0 auto;padding:24px 16px;">
  <a href="${linkBusca}" style="text-decoration:none;">${cabecalhoEmailHTML()}</a>
  <div style="background:#fff;padding:28px;border-radius:0 0 16px 16px;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
    <h2 style="margin:0 0 4px;font-size:18px;color:#0f172a;">Olá${perfil.nome ? ', ' + escapeHtml(perfil.nome.split(' ')[0]) : ''}!</h2>
    <p style="margin:0 0 20px;color:#475569;font-size:14px;line-height:1.6;">${modo === 'imediato'
      ? `⚡ Acabou de entrar ${top.length > 1 ? `<strong>${top.length} oportunidades</strong> que combinam` : '<strong>uma oportunidade</strong> que combina'} muito com o seu perfil em <strong>${local}</strong>:`
      : `Selecionamos <strong>${top.length} oportunidade${top.length > 1 ? 's' : ''}</strong> em <strong>${local}</strong> para você${veicSelec.length ? ` — e, no fim, <strong>${veicSelec.length} veículo${veicSelec.length > 1 ? 's' : ''} em leilão</strong>` : ''}:`}</p>
    ${(() => { const fr = fraseIntroPerfil({ primeiro_lance_prazo: perfil.primeiro_lance_prazo, preocupacoes: perfil.preocupacoes }); return fr ? `<p style="margin:-8px 0 18px;color:#0f766e;font-size:13px;line-height:1.5;">🎯 ${escapeHtml(fr)}</p>` : ''; })()}
    ${perfil.role === 'assessorado' ? '' : linkWhatsappTopo(perfil.id, modo === 'imediato' ? 'oportunidade_imediata' : 'oportunidades')}
    ${semCidade ? blocoPerguntaNoTopo(perfil.id, cidadesBotao) : ''}
    ${cards}
    ${cardsVeic ? `<div style="height:8px;"></div>${cardsVeic}${convitePerfilVeic}<div style="text-align:center;margin:6px 0 4px;"><a href="${BASE}/#/veiculos" style="color:#0f766e;font-weight:700;font-size:13px;text-decoration:none;">Ver todos os veículos em leilão →</a></div>` : ''}
    <div style="text-align:center;margin-top:20px;"><a href="${linkBusca}" style="display:inline-block;background:#059669;color:#fff;text-decoration:none;padding:13px 28px;border-radius:10px;font-weight:700;font-size:15px;">${filtroLink ? 'Ver imóveis com os seus filtros →' : 'Ver todos os imóveis →'}</a></div>
    ${perfil.role === 'assessorado' ? '' : blocoWhatsapp(perfil.id, modo === 'imediato' ? 'oportunidade_imediata' : 'oportunidades')}
    ${seg.segmento === 'ativo' ? `<div style="margin-top:18px;padding:14px 16px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;font-size:13px;color:#1e3a8a;line-height:1.5;">No <strong>Investidor Pro</strong> você recebe as oportunidades <strong>toda semana</strong> e, quando entra algo excepcional no seu perfil, <strong>na hora</strong>. <a href="${BASE}/#/planos" style="color:#1d4ed8;font-weight:700;">Conhecer o plano →</a></div>` : ''}
    <p style="font-size:11px;color:#94a3b8;text-align:center;margin-top:20px;">BidPro Brasil · ${modo === 'imediato' ? 'Alerta imediato do seu plano Investidor Pro' : `Você recebe estas oportunidades ${seg.rotuloFrequencia}`} · <a href="${unsubUrl}" style="color:#94a3b8;">Cancelar</a></p>
  </div>
</div></body></html>`;

      // TESTE DE ASSUNTO (29/12), só no gratuito: metade recebe o melhor imóvel no assunto. Resultado em
      // `select * from email_oportunidades_teste();`.
      const noTeste = modo === 'recorrente' && !ehPrioritario(perfil) && !testeEmail;
      const doMelhor = noTeste && grupoTeste(perfil.id).assunto === 'imovel' ? assuntoDoMelhor(top[0]) : null;
      const assunto = doMelhor || (modo === 'imediato'
        ? `⚡ Nova oportunidade no seu perfil em ${local}`
        : veicSelec.length ? `🏠 ${top.length} imóveis + 🚗 ${veicSelec.length} veículos em ${local}` : `🏠 ${top.length} oportunidades em ${local}`);
      const saiu = await despachar(perfil, email, a, {
        tipo: modo === 'imediato' ? 'oportunidade_imediata' : 'oportunidades', assunto, html,
        variante: noTeste ? `${doMelhor ? 'imovel' : 'padrao'}|${janela}` : null,
      });
      if (saiu === 'sem_vaga') { adiado = true; break; }
      if (saiu === 'ok') {
        // Registra os imóveis enviados (dedup dos próximos envios; ignora repetidos).
        if (!testeEmail) {
          // 13/12 (bug bounty): o dedup era "best-effort" com resultado descartado e catch mudo — falhou, os mesmos
          // imóveis voltavam no próximo e-mail sem rastro. Continua sem derrubar o envio (que já saiu), mas grita.
          try {
            const rDed = await fetch(`${URL_}/rest/v1/alertas_enviados`, {
              method: 'POST',
              headers: { ...hdr, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
              // `valor_ref_enviado` (24/09): o valor que a rede de segurança checou contra o teto — o
              // invariante `alerta_acima_do_capital` julga ESTE, não o valor de hoje do lote. `teto_enviado` (22/12): o teto
              // vigente NO ENVIO (0 = sem faixa declarada ainda) — a faixa preenchida depois não pode acusar o envio antigo.
              body: JSON.stringify(selec.map(({ im, pontos }) => ({ user_id: perfil.id, imovel_id: im.id, valor_ref_enviado: Number(im.valor_minimo_ref ?? im.valor_minimo) || null, teto_enviado: tetoPerfil || 0, curadoria, pontos: pontos ?? null }))),
              signal: AbortSignal.timeout(15000),
            });
            if (!rDed.ok) { gravacoesFalhas++; console.error('[alertas] DEDUP NÃO GRAVADO (os mesmos imóveis podem voltar)', perfil.id, rDed.status, (await rDed.text().catch(() => '')).slice(0, 200)); }
          } catch (e) { gravacoesFalhas++; console.error('[alertas] DEDUP NÃO GRAVADO (rede)', perfil.id, e?.message || e); }
          // Veículos enviados: dedup E a base do aprendizado (envio sem clique reduz os próximos).
          if (veicSelec.length) {
            try {
              const rV = await fetch(`${URL_}/rest/v1/veiculos_email_sinal?on_conflict=user_id,veiculo_id,sinal`, {
                method: 'POST',
                headers: { ...hdr, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
                body: JSON.stringify(veicSelec.map(({ v }) => ({ user_id: perfil.id, veiculo_id: v.id, sinal: 'enviado', contexto: pv?.origem || null }))),
                signal: AbortSignal.timeout(15000),
              });
              if (!rV.ok) console.error('[alertas] veiculos_email_sinal', rV.status, (await rV.text().catch(() => '')).slice(0, 200));
              else veiculosEnviados += veicSelec.length;
            } catch (e) { console.error('[alertas] veiculos_email_sinal erro', e?.message); }
          }
        }
        contar(perfil, seg);
        if (modo === 'imediato') imediatos++;
        // Push com o mesmo resumo do e-mail (best-effort, não bloqueia o loop).
        if (!testeEmail) {
          await enviarPushOportunidades(
            perfil.id,
            `🏠 ${top.length} oportunidade${top.length > 1 ? 's' : ''} em ${local}`,
            // 25/10 (cofre do leiloeiro): o push usava o título CRU — "Imóvel Hasta Leilões 12107" chegava ao
            // celular do Explorador com o nome do leiloeiro. Mesma regra do e-mail logo acima (#265).
            top[0] ? `${((podeVerLeiloeiro(perfil.role) ? top[0].titulo : tituloSemLeiloeiro(top[0])) || top[0].endereco || 'Imóvel em leilão').slice(0, 80)} — ${fmtBRL(top[0].valor_minimo_ref ?? top[0].valor_minimo)}` : 'Veja as oportunidades selecionadas para você.',
          );
        }
      }
    } catch (e) {
      console.error('[enviar-alertas-cron] erro user', perfil.id, e?.message);
    } finally {
      if (!adiado) avaliados.add(perfil.id); // tratado hoje, inclusive quando não havia lote ou deu erro
    }
  }

  const resumo = await fecharRodada({ janela, perguntas, gravacoes_falhas: gravacoesFalhas, suprimidos, adiados_por_teto: adiadosPorTeto });
  return new Response(JSON.stringify({ ok: true, ...resumo, veiculos_enviados: veiculosEnviados, curadoria_ia: { ligada: CURADORIA_IA, usadas: iaUsadas, falhas: iaFalhas }, cadencia: { cfg: cadCfgOrigem, por_segmento: porSegmento, imediatos, adiados_por_teto: adiadosPorTeto, restante_hoje: restanteHoje } }), { headers: { 'Content-Type': 'application/json' } });
}
