// Node com 120 s (02/10): no Edge a função tem de responder em 25 s — a rodada das 22:00 de 01/10
// passou disso (504) e NÃO gravou veredito nenhum: o monitor que avisa de falha falhou calado.
// Formato GET/POST com Request/Response (como reconciliar-assinaturas-cron): no Node, `export
// default` vira assinatura Express e o Response retornado seria ignorado.
export const config = { runtime: 'nodejs', maxDuration: 120 };
import { vereditoFila } from './_cadencia.js';
import { nomePlano } from '../src/utils/nomePlano.js';
import { getUser, getUserRoleById, unauthorized, forbidden } from './_auth.js';
import { prazoRespostaEquipe } from './_prazo-atendimento.js';
import { alertasParaResumo, marcarResumidos, htmlAlertasCentral, registrarAlerta, resolverAlerta, autoresolverAlertas, avisarPendentes } from './_alertas.js';
import { GRUPOS } from './_grupos-cron.js';
import { NOME_CHECK_CREDITO, semCreditoGemini } from './_credito-gemini.js';
import { NOME_CHECK_CLAUDE, MODELO_LEVE, SEM_RACIOCINIO } from './_claude.js';
import { avaliarRelatoriosClaude } from './_avaliacao-claude.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const DAILY_KEY = process.env.DAILY_API_KEY;
const APP_URL = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const FROM_EMAIL = process.env.APP_FROM_EMAIL || 'noreply@bidprobrasil.com.br';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'tarcisioaraujo@reimob.com.br';

// E-mail em dois blocos (08/11): antes, tudo vinha na mesma tabela, com "ERRO" em 21 de 60 rodadas, e o urgente se perdia.
// "Agir hoje" é erro sem explicação válida; o resto é "Para saber".
export function blocosDoAlerta(itens) {
  const linha = (i) => `<tr><td style="padding:8px;border-bottom:1px solid #f1f5f9;font-weight:600">${i.nome}</td><td style="padding:8px;border-bottom:1px solid #f1f5f9;color:#64748b">${i.detalhe}</td></tr>`;
  const bloco = (titulo, cor, lista) => (lista.length
    ? `<h3 style="margin:0 0 8px;color:${cor}">${titulo} (${lista.length})</h3><table style="width:100%;border-collapse:collapse;margin-bottom:20px"><tbody>${lista.map(linha).join('')}</tbody></table>`
    : '');
  const agir = itens.filter((i) => i.status === 'erro');
  const saber = itens.filter((i) => i.status === 'aviso');
  return { agir: agir.length, saber: saber.length, html: bloco('Agir hoje', '#dc2626', agir) + bloco('Para saber', '#d97706', saber) };
}

// Problema conhecido sai de "agir hoje" enquanto a explicação valer; vencido o prazo, volta sozinho a ser erro.
// Sem conseguir ler a tabela, nada é rebaixado: "não consegui ler" não pode esconder um erro.
export function aplicarExplicacoes(itens, explicacoes) {
  for (const i of itens) {
    const ex = explicacoes.find((e) => e.nome === i.nome);
    if (!ex || i.status === 'ok') continue;
    const ate = new Date(ex.explicado_ate).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    i.detalhe = `Ciente até ${ate}: ${ex.explicacao} Situação agora: ${i.detalhe}`;
    i.status = 'aviso';
  }
  return itens;
}

// Resumo ÚNICO por e-mail (10/12): junta o veredito do health-check com a CENTRAL DE ALERTAS (erros de rota,
// falha de scraper, fontes, avisos de parcela) — antes cada um mandava o próprio e-mail. Devolve true só com HTTP ok.
async function enviarAlertaEmail(statusGeral, resumo, itens, alertas = [], incluirHealth = true, normalizados = []) {
  if (!RESEND_API_KEY) return false;
  const blocos = incluirHealth && statusGeral !== 'ok' ? blocosDoAlerta(itens) : { agir: 0, saber: 0, html: '' };
  const centralUrgente = alertas.filter((a) => a.nivel !== 'saber').length;
  const agir = blocos.agir + centralUrgente;
  const total = agir + blocos.saber + (alertas.length - centralUrgente);
  if (!total) return false;
  const cor = agir ? '#dc2626' : '#d97706';
  const emoji = agir ? '🔴' : '⚠️';
  const titulo = agir ? `Agir hoje: ${agir}` : `Para saber: ${total}`;
  const html = `<div style="font-family:sans-serif;max-width:600px;margin:0 auto">
    <div style="background:${cor};color:white;padding:20px;border-radius:8px 8px 0 0">
      <h2 style="margin:0">${emoji} ${titulo}</h2>
      <p style="margin:8px 0 0;opacity:.9">${incluirHealth ? resumo : 'Resumo dos alertas do sistema'}</p>
    </div>
    <div style="background:#fff;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;padding:20px">
      ${blocos.html}
      ${htmlAlertasCentral(alertas, APP_URL)}
      ${normalizados.length ? `<p style="margin:0 0 16px;font-size:13px;color:#15803d">✅ Normalizou: ${normalizados.join(' · ')}</p>` : ''}
      <div style="margin-top:16px;padding-top:16px;border-top:1px solid #f1f5f9">
        <a href="${APP_URL}/atendimento/#/atendimento?modo=alertas" style="display:inline-block;background:#0D63DB;color:white;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:700">Ver alertas no Atendimento →</a>
      </div>
    </div>
  </div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM_EMAIL, to: ADMIN_EMAIL, subject: `${emoji} BidPro — ${titulo}`, html }),
  });
  if (!r.ok) console.error('[health-check] Resend HTTP', r.status, String(await r.text().catch(() => '')).slice(0, 200));
  return r.ok;
}

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
}

// ── Dedup de e-mail: só notifica quando o CONJUNTO de problemas MUDA (ou ERRO
//    persistente, re-enviado a cada REENVIO_ERRO_DIAS). Estado em public.alerta_estado.
//    Assim uma condição conhecida que se repete todo dia (anomalia já vista, chamado
//    preso) para de gerar e-mail diário — mas um problema NOVO ou um ERRO real avisam na
//    hora. O painel Admin e o health_check_logs seguem com o estado completo diariamente.
const REENVIO_ERRO_DIAS = 3;
async function lerEstadoAlerta(chave) {
  try {
    const r = await sb(`alerta_estado?chave=eq.${chave}&select=assinatura,enviado_em`);
    if (!r.ok) return null;
    const rows = await r.json();
    return Array.isArray(rows) ? (rows[0] || null) : null;
  } catch { return null; }
}
async function gravarEstadoAlerta(chave, assinatura, enviadoEm) {
  const body = { chave, assinatura, atualizado_em: new Date().toISOString() };
  if (enviadoEm) body.enviado_em = enviadoEm;
  await sb('alerta_estado', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
  });
}

async function check(nome, fn) {
  const t0 = Date.now();
  try {
    const resultado = await fn();
    return { nome, status: resultado.status || 'ok', detalhe: resultado.detalhe || '', ms: Date.now() - t0, corrigido: resultado.corrigido || false };
  } catch (e) {
    return { nome, status: 'erro', detalhe: String(e?.message || e), ms: Date.now() - t0, corrigido: false };
  }
}

export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (req.method !== 'GET' && req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  // Cron Vercel usa Authorization: Bearer <CRON_SECRET>; chamada manual exige autenticação admin
  const { isCronAuthorized } = await import('./_auth.js');
  const isCron = isCronAuthorized(req);

  if (!isCron) {
    const user = await getUser(req);
    if (!user) return unauthorized();
    const role = await getUserRoleById(user.id);
    if (role !== 'admin') return forbidden();
  }

  if (!SUPABASE_SERVICE_KEY) return new Response(JSON.stringify({ error: 'SUPABASE_SERVICE_KEY não configurada' }), { status: 500 });

  const inicio = Date.now();
  const itens = [];

  // ── 1. Supabase: conexão básica ──
  itens.push(await check('Supabase — conexão', async () => {
    const r = await sb('perfis?select=count&limit=1', { headers: { Prefer: 'count=exact' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { status: 'ok', detalhe: 'Query perfis OK' };
  }));

  // ── 2. Supabase: tabelas críticas ──
  for (const tabela of ['sdr_leads', 'sdr_produtos', 'chamados', 'solicitacoes', 'health_check_logs']) {
    itens.push(await check(`Supabase — tabela ${tabela}`, async () => {
      const r = await sb(`${tabela}?select=count&limit=1`, { headers: { Prefer: 'count=exact' } });
      if (r.status === 404) throw new Error('Tabela não encontrada');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return { status: 'ok', detalhe: `${tabela} acessível` };
    }));
  }

  // ── 3. Supabase: chamados de suporte sem resposta há mais de 7 dias ──
  // NÃO fecha automaticamente. Um chamado aberto é uma reclamação REAL do cliente
  // (ex.: "deu erro no meu relatório"). Fechar sozinho ESCONDE o problema e prejudica
  // o atendimento (era, inclusive, uma ação quebrada: gravava obs_interna, coluna que
  // não existe). Aqui só SINALIZA para um humano revisar na aba Suporte.
  itens.push(await check('Supabase — chamados presos', async () => {
    // O QUE CONTA COMO "PRESO" (corrigido em 08/08): chamado em que o CLIENTE falou e ninguém
    // respondeu. Antes contava qualquer chamado aberto há +7 dias — e os 6 que vinham sendo
    // reportados eram TODOS abordagens PROATIVAS da nossa própria IA ("Como está sendo sua
    // experiência?") que o cliente nunca respondeu. Um deles era o próprio dono. Isso é o
    // inverso de dívida de atendimento: é abordagem nossa sem retorno, e cobrar resposta do
    // suporte por isso treina a equipe a ignorar o alerta — que é como um alerta morre.
    const limite = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
    const r = await sb(`chamados?select=id,titulo,criado_em,origem&status=eq.aberto&criado_em=lt.${limite}&order=criado_em.asc&limit=100`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const abertos = await r.json();
    if (!abertos.length) return { status: 'ok', detalhe: 'Nenhum chamado sem resposta' };

    // Um chamado só é dívida nossa se existe mensagem do CLIENTE nele.
    const ids = abertos.map(c => c.id).filter(Boolean);
    const rm = await sb(`chamados_mensagens?chamado_id=in.(${ids.join(',')})&autor_tipo=eq.cliente&select=chamado_id`);
    const comCliente = new Set(rm.ok ? (await rm.json()).map(m => m.chamado_id) : ids); // falha na leitura → conservador
    const presos = abertos.filter(c => comCliente.has(c.id));
    const proativosSemResposta = abertos.length - presos.length;

    if (!presos.length) {
      return { status: 'ok', detalhe: `Nenhum chamado do cliente sem resposta${proativosSemResposta ? ` (${proativosSemResposta} abordagem(ns) proativa(s) da IA sem retorno — não exigem resposta).` : '.'}` };
    }
    const antigo = presos[0]?.criado_em ? new Date(presos[0].criado_em).toLocaleDateString('pt-BR') : '';
    return { status: 'aviso', detalhe: `${presos.length} chamado(s) DO CLIENTE sem resposta há +7 dias — REVISAR na aba Suporte (não fecho sozinho; mais antigo: ${antigo}).${proativosSemResposta ? ` Além deles, ${proativosSemResposta} abordagem(ns) proativa(s) sem retorno (ignoradas).` : ''}` };
  }));

  // ── 3a1b. PEDIDO DE REUNIÃO PARADO ──────────────────────────────────────────────────────
  // POR QUE ESTE ITEM EXISTE (17/08). O dono: *"já tínhamos alinhado que os chamados e
  // agendamentos deveriam ser direcionados para mim até ter equipe. Não apareceu nada."* Ele
  // estava certo nas duas metades, e elas não se contradizem: o direcionamento FUNCIONA — o
  // trigger `trg_solicitacao_cai_para_admin` gravou o admin como responsável nos 3 pedidos —,
  // só que ele acontece INTEIRAMENTE dentro do banco. As solicitações são inseridas direto do
  // navegador (`src/pages/Analise.jsx`), sem passar por endpoint nenhum, e `emails_log` não
  // tem UM registro de aviso de solicitação em toda a história do sistema.
  //
  // Dar dono a uma fila não é o mesmo que contar a alguém que a fila existe. Os 3 pedidos
  // estavam parados há mediana de 46 dias, atribuídos corretamente, e nenhum sinal saiu daqui
  // para lugar nenhum — nem e-mail, nem alerta. "Atribuído" virou o carimbo que fazia o
  // problema parecer resolvido, que é a forma nº 1 do CLAUDE.md aplicada a atendimento.
  //
  // Vai no health-check em vez de virar cron novo de propósito: ele já roda 2×/dia, já é
  // gratuito (não usa IA), já manda e-mail SÓ quando há problema e já vai para o ADMIN_EMAIL.
  itens.push(await check('Atendimento — pedido de reunião parado', async () => {
    const limite = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    // `created_at` (não `criado_em`): `solicitacoes` é das tabelas novas — ver a forma nº 6 do
    // CLAUDE.md. A coluna errada aqui daria 400, e o 400 sairia como "nenhum pedido parado".
    const r = await sb(`solicitacoes?select=id,tipo,created_at,user_id&status=eq.solicitado&reuniao_em=is.null&created_at=lt.${limite}&order=created_at.asc&limit=100`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    let parados = await r.json();
    // 19/08: EXCLUI contas internas (admin/analista/juridico) — o invariante
    // `reuniao_solicitada_parada` já excluía e este check não: 3 testes do próprio dono
    // (de 01-05/07, invisíveis na fila da plataforma) saíram como "pedido do CLIENTE
    // parado há 48 dias" em todo relatório. As duas réguas agora medem a mesma população.
    if (parados.length) {
      const ids = [...new Set(parados.map(s => s.user_id).filter(Boolean))];
      const rp = await sb(`perfis?select=id,role&id=in.(${ids.join(',')})`);
      if (!rp.ok) throw new Error(`HTTP ${rp.status} (perfis)`);
      const roles = new Map((await rp.json()).map(p => [p.id, p.role]));
      parados = parados.filter(s => !['admin', 'analista', 'juridico'].includes(roles.get(s.user_id) || ''));
    }
    if (!parados.length) return { status: 'ok', detalhe: 'Nenhum pedido de reunião parado' };
    const dias = Math.floor((Date.now() - new Date(parados[0].created_at).getTime()) / 86400000);
    const tipos = [...new Set(parados.map(s => s.tipo).filter(Boolean))].join(', ');
    return { status: 'aviso', detalhe: `${parados.length} pedido(s) de reunião do cliente sem data marcada (${tipos}) — o mais antigo há ${dias} dias. Marcar em Admin → Atendimento.` };
  }));

  // Promessa do termo de assessoria (cláusula de comunicação): resposta do advogado em até 3 dias úteis
  // e, sem ela, a equipe assume. Sem este aviso o prazo seria só um texto.
  itens.push(await check('Atendimento — cliente sem resposta do advogado', async () => {
    const rc = await sb('chamados?tipo=eq.juridico_cliente&status=eq.em_atendimento&select=id,titulo&limit=200');
    if (!rc.ok) throw new Error(`HTTP ${rc.status}`);
    const chamados = await rc.json();
    if (!chamados.length) return { status: 'ok', detalhe: 'Nenhuma conversa com advogado em aberto' };
    const rm = await sb(`chamados_mensagens?chamado_id=in.(${chamados.map(c => c.id).join(',')})&autor_tipo=in.(cliente,atendente)&select=chamado_id,autor_tipo,criado_em&order=criado_em.desc`);
    if (!rm.ok) throw new Error(`HTTP ${rm.status} (mensagens)`);
    const ultima = new Map();
    for (const m of await rm.json()) if (!ultima.has(m.chamado_id)) ultima.set(m.chamado_id, m);
    const limite = Date.now() - 3 * 24 * 3600 * 1000;
    const parados = chamados.filter(c => { const m = ultima.get(c.id); return m?.autor_tipo === 'cliente' && new Date(m.criado_em).getTime() < limite; });
    if (!parados.length) return { status: 'ok', detalhe: `${chamados.length} conversa(s) com advogado dentro do prazo` };
    return { status: 'aviso', detalhe: `${parados.length} cliente(s) sem resposta do advogado há mais de 3 dias. Assumir pela tela de Atendimento: ${parados.slice(0, 5).map(c => c.titulo).join(' · ')}` };
  }));

  // Termo, 8.4: primeira resposta humana em até 3 dias úteis. O chamado que espera a equipe ficava fora dos dois alertas
  // (o do advogado e o de chamado aberto há 7 dias, que olha status='aberto').
  // 07/11: o prazo comercial é 24 h quando o pedido chega em dia útil e 48 h em fim de semana/feriado (dono).
  // A conta é a MESMA que o cliente vê no chat (api/_prazo-atendimento.js).
  itens.push(await check('Atendimento — cliente aguardando a equipe', async () => {
    const limite = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const r = await sb(`chamados?status=eq.aguardando_atendente&atualizado_em=lt.${limite}&select=id,titulo,user_nome,atualizado_em&order=atualizado_em.asc&limit=50`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const candidatos = await r.json();
    const parados = [];
    for (const c of candidatos) {
      // Horas pela regra do banco (atendimento_prazo_horas); sem resposta, a conta local é a mesma régua.
      const rh = await sb('rpc/atendimento_prazo_horas', { method: 'POST', body: JSON.stringify({ p_desde: c.atualizado_em }) }).catch(() => null);
      const h = rh?.ok ? Number(await rh.json().catch(() => 0)) || null : null;
      if (prazoRespostaEquipe(c.atualizado_em, h).getTime() < Date.now()) parados.push(c);
    }
    if (!parados.length) return { status: 'ok', detalhe: 'Nenhum cliente esperando a equipe além do prazo (24 h úteis / 48 h fim de semana)' };
    return { status: 'aviso', detalhe: `${parados.length} cliente(s) esperando a equipe além do prazo: ${parados.slice(0, 5).map(c => c.user_nome || c.titulo).join(' · ')}` };
  }));

  // Oportunidade selecionada: a lista nominal do que parou (aprovada sem reunião, aviso que não saiu, sem resposta).
  itens.push(await check('Assessoria — oportunidade selecionada parada', async () => {
    const r = await sb('rpc/oportunidades_paradas', { method: 'POST', body: '{}' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const parados = await r.json();
    if (!Array.isArray(parados)) throw new Error('resposta inesperada');
    if (!parados.length) return { status: 'ok', detalhe: 'Nenhuma oportunidade parada' };
    return { status: 'aviso', detalhe: `${parados.length} parada(s): ${parados.slice(0, 5).map(p => `${p.tipo} (${p.detalhe})`).join(' · ')}` };
  }));

  // ── 3a2. Índice PRÓPRIO de mercado (cidade_indicadores) — base dos filtros revenda/locação ──
  // Coloca sob a saúde o índice criado nesta frente: precisa estar POPULADO e SEM valores
  // absurdos (R$/m² fora de 200–50.000 = contaminação de área total×privativa). Não escala p/
  // erro se estiver só desatualizado (ele se compõe pelos relatórios; não depende de cron).
  itens.push(await check('Índice de mercado — cobertura por cidade', async () => {
    const rc = await sb('cidade_indicadores?select=count&nivel=eq.cidade', { headers: { Prefer: 'count=exact' } });
    if (!rc.ok) throw new Error(`HTTP ${rc.status}`);
    const cnt = (await rc.json())?.[0]?.count ?? 0;
    if (cnt === 0) return { status: 'aviso', detalhe: 'Índice de mercado vazio — nenhuma cidade indexada ainda.' };
    // Piso por TIPO (21/08): TERRENO/RURAL abaixo de R$200/m² é mercado real (Cananéia/SP:
    // terrenos de 500m² arrematados a ~R$37/m², índice em R$181/m² com 7 amostras — o aviso
    // era falso). Para eles vale só o piso do absurdo (R$20/m²); construído mantém 200–50k.
    const ro = await sb('cidade_indicadores?select=cidade_norm,uf,tipo,venda_m2&or=(venda_m2.gt.50000,venda_m2.lt.20,and(venda_m2.lt.200,tipo.not.in.(terreno,rural)))&limit=20');
    // 22/08: a árvore lógica `or(and(not.in))` é frágil — se o PostgREST recusar (400), o
    // `ro.ok ? ... : []` transformava a recusa em "0 fora da régua" = status 'ok' PARA SEMPRE,
    // e este é o único vigia contra contaminação de área total×privativa. Erro de leitura NÃO é
    // "nada fora da régua": lança, como a linha 202 já faz, para o check acusar em vez de mentir.
    if (!ro.ok) throw new Error(`HTTP ${ro.status} (filtro de outliers)`);
    const out = await ro.json();
    if (Array.isArray(out) && out.length) {
      return { status: 'aviso', detalhe: `${cnt} cidades indexadas; ${out.length} com R$/m² fora da régua (construído 200–50k; terreno/rural ≥20) — contaminação de área, revisar/calibrar.` };
    }
    return { status: 'ok', detalhe: `${cnt} cidades no índice de venda, R$/m² dentro do esperado.` };
  }));

  // ── 3b. Anomalias detectadas ao gerar RELATÓRIOS (o agente que aprende sinaliza) ──
  // ── LANDING — retrato do acervo e da vitrine (25/10, arena pré-login, passo 12) ──
  // A página inicial esconde a faixa do acervo e a vitrine quando o retrato de landing_numeros passa de 48 h
  // ou vem vazio — de propósito, para não mostrar número velho com cara de "agora". Esconder é o certo para o
  // visitante e o PIOR para nós: sumir em silêncio é exatamente "o vazio que não sabe que falhou". Este item é
  // o par que grita: retrato com mais de 36 h (o cron é diário; 36 h = uma passada perdida) ou vitrine com
  // menos de 4 lotes acusa. Lê app_config direto (custo zero, sem RPC nova).
  itens.push(await check('Landing — cache do acervo e vitrine (landing_cache)', async () => {
    const r = await sb(`app_config?key=eq.landing_numeros&select=value,updated_at&limit=1`);
    if (!r.ok) throw new Error(`leitura de app_config HTTP ${r.status}`);
    const [linha] = await r.json();
    if (!linha) return { status: 'erro', detalhe: 'app_config.landing_numeros não existe — landing_numeros_atualizar nunca rodou (monitor-fontes-cron).' };
    let v;
    try { v = typeof linha.value === 'string' ? JSON.parse(linha.value) : linha.value; } catch (e) { throw new Error(`landing_numeros ilegível: ${e.message}`, { cause: e }); }
    const idadeH = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? (Date.now() - t) / 3600000 : null; };
    const hNum = idadeH(v?.em), hVit = idadeH(v?.vitrine_em);
    const nVit = Array.isArray(v?.vitrine) ? v.vitrine.length : 0;
    const problemas = [];
    if (hNum == null || hNum > 36) problemas.push(`números com ${hNum == null ? 'carimbo ilegível' : `${Math.round(hNum)} h`} (faixa do acervo some aos 48 h)`);
    if (hVit == null || hVit > 36) problemas.push(`vitrine com ${hVit == null ? 'carimbo ausente' : `${Math.round(hVit)} h`}`);
    // 08/11: cada parte tem o próprio carimbo, e a busca pública responde com o cache de cidades mesmo velho.
    const hLei = idadeH(v?.leiloeiros_em);
    if (hLei == null || hLei > 36) problemas.push(`leiloeiros com ${hLei == null ? 'carimbo ausente' : `${Math.round(hLei)} h`}`);
    const rCid = await sb(`app_config?key=eq.acervo_cidades&select=updated_at&limit=1`);
    if (!rCid.ok) throw new Error(`leitura de acervo_cidades HTTP ${rCid.status}`);
    const hCid = idadeH((await rCid.json())[0]?.updated_at);
    if (hCid == null || hCid > 36) problemas.push(`cidades da busca com ${hCid == null ? 'carimbo ausente' : `${Math.round(hCid)} h`}`);
    if (nVit < 4) problemas.push(`vitrine com ${nVit} lote(s) (mínimo 4)`);
    if (v?.vitrine_erro) problemas.push(`última seleção falhou: ${String(v.vitrine_erro).slice(0, 120)}`);
    if (!(Number(v?.imoveis) > 0) || !(Number(v?.veiculos) > 0)) problemas.push(`acervo sem contagem (imóveis ${v?.imoveis ?? '—'}, veículos ${v?.veiculos ?? '—'})`);
    if (problemas.length) return { status: 'aviso', detalhe: `Landing: ${problemas.join(' · ')}. Conferir as 4 RPCs da página inicial no monitor-fontes-cron.` };
    return { status: 'ok', detalhe: `Retrato de ${Math.round(hNum)} h · vitrine com ${nVit} lotes` };
  }));

  // Ex.: avaliação ausente no leiloeiro (desconto sai zerado), CNJ sem retorno no
  // documental. Só SINALIZA para revisão — não gera relatório (custo zero).
  itens.push(await check('Relatórios — anomalias detectadas', async () => {
    // Só os últimos 7 dias (08/11): contando a fila inteira, o aviso ficou amarelo em 60 de 60 rodadas e não dizia nada de novo.
    const seteDias = new Date(Date.now() - 7 * 864e5).toISOString();
    const r = await sb(`relatorio_anomalias?select=tipo,fonte&resolvido=eq.false&atualizado_em=gte.${encodeURIComponent(seteDias)}&limit=200`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const an = await r.json();
    if (!Array.isArray(an) || an.length === 0) return { status: 'ok', detalhe: 'Nenhuma anomalia nova em relatórios nos últimos 7 dias' };
    const porTipo = {};
    for (const a of an) porTipo[a.tipo] = (porTipo[a.tipo] || 0) + 1;
    const resumo = Object.entries(porTipo).sort((x, y) => y[1] - x[1]).map(([t, n]) => `${t}: ${n}`).join(' · ');
    // Valor sentinela (ex.: R$999.999.999) é FALHA CRÍTICA de confiabilidade — escala p/ erro.
    const critico = !!porTipo['valor_sentinela'];
    return {
      status: critico ? 'erro' : 'aviso',
      detalhe: `${an.length} anomalia(s) — ${resumo}.${critico ? ' CRÍTICO: valor sentinela — confirmar o valor no edital antes de exibir.' : ' Revisar (sinalizado automaticamente pelo gerador).'}`,
    };
  }));

  // PAGAMENTO × SISTEMA (08/11): o boleto do Marcos passou 32 dias aprovado com a cobrança aberta, e o espelho diário via.
  itens.push(await check('Pagamentos — aprovado sem baixa', async () => {
    const r = await sb('rpc/pagamentos_sem_baixa', { method: 'POST', body: '{}' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const casos = await r.json();
    if (!Array.isArray(casos)) throw new Error('resposta inesperada');
    if (!casos.length) return { status: 'ok', detalhe: 'Nenhum pagamento aprovado sem baixa ou sem ativação' };
    const ROTULO = { aviso_nao_processado: 'aviso do gateway não processado', cobranca_aberta: 'cobrança aberta com pagamento aprovado', pagou_falta_ativar: 'pagou, falta ativar', efeitos_pendentes: 'pago, sem ativar ou sem encerrar as pendências' };
    const lista = casos.slice(0, 6).map((c) => `${ROTULO[c.tipo] || c.tipo}: R$ ${Number(c.valor || 0).toLocaleString('pt-BR')} · ${c.detalhe || c.referencia}`).join(' | ');
    return { status: 'erro', detalhe: `${casos.length} caso(s) — ${lista}` };
  }));

  // ── Data do leilão × data publicada pelo leiloeiro (11/11, Cravo 12733, "não pode se repetir") ──
  // O lote mostrava "Data do leilão 09/03/27" com "Leilão: 21/01/2027" na descrição da mesma tela, e
  // passou por dois relatórios. Divergência gravada = erro (o cliente vê a data errada); data vazia
  // com o leiloeiro publicando uma = aviso (a coleta deixou de ler o campo).
  itens.push(await check('Captura — data do leilão diverge da publicada pelo leiloeiro', async () => {
    const r = await sb('rpc/lote_data_diverge_resumo', { method: 'POST', body: '{}' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const casos = await r.json();
    if (!Array.isArray(casos)) throw new Error('resposta inesperada');
    const diverge = casos.filter((c) => c.data_gravada !== '(vazia)');
    const vazias = casos.length - diverge.length;
    if (!casos.length) return { status: 'ok', detalhe: 'Nenhuma divergência' };
    const ex = diverge.slice(0, 5).map((c) => `${c.fonte_id}: gravada ${c.data_gravada}, leiloeiro ${c.data_resumo}`).join(' | ');
    if (diverge.length) return { status: 'erro', detalhe: `${diverge.length} lote(s) com data DIVERGENTE${vazias ? ` e ${vazias} sem data` : ''} — ${ex}` };
    return { status: 'aviso', detalhe: `${vazias} lote(s) sem data gravada, com data publicada pelo leiloeiro` };
  }));

  // ── Homio (11/11): inscrito do lançamento que ficou sem conta, sem e-mail de ativação ou sem aviso de volta ──
  // Cada inscrição da página da Homio vira uma conta aqui (api/homio-lead.js). Se uma etapa para,
  // a pessoa se inscreveu e nunca consegue entrar — e nada na Homio nem aqui avisaria sozinho.
  itens.push(await check('Lançamento — inscritos da Homio', async () => {
    const r = await sb('rpc/homio_leads_resumo', { method: 'POST', body: JSON.stringify({ p_horas: 72 }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const s = await r.json();
    if (!s || typeof s !== 'object') throw new Error('resposta inesperada');
    if (!s.recebidos) return { status: 'ok', detalhe: 'Nenhuma inscrição nas últimas 72 h' };
    // Por campanha (09/12): o total misturava inscrito do lançamento com contato antigo repassado
    // (`retroativo-2026`, que ativa muito menos) e "92 inscrições · 0 ativadas" foi lido como lançamento
    // quebrado. Cada campanha sai com o próprio número; os problemas dizem de qual campanha são.
    const NOMES = { lancamento: 'lançamento', 'retroativo-2026': 'contatos antigos' };
    const nome = (c) => NOMES[c] || c;
    const porCampanha = Object.entries(s.por_campanha && typeof s.por_campanha === 'object' ? s.por_campanha : {})
      .sort((a, b) => (a[0] === 'lancamento' ? -1 : b[0] === 'lancamento' ? 1 : a[0].localeCompare(b[0])));
    const base = porCampanha.length
      ? `72 h — ${porCampanha.map(([c, x]) => `${nome(c)}: ${x.recebidos} recebido(s), ${x.contas_criadas} conta(s) nova(s), ${x.ja_tinham_conta} já cliente(s), ${x.ativadas} ativada(s)`).join(' | ')}`
      : `${s.recebidos} inscrição(ões) em 72 h: ${s.contas_criadas} conta(s) nova(s), ${s.ja_tinham_conta} já cliente(s), ${s.ativadas} ativada(s)`;
    const onde = (campo) => {
      const partes = porCampanha.filter(([, x]) => x[campo]).map(([c, x]) => `${x[campo]} ${nome(c)}`);
      return partes.length ? ` (${partes.join(', ')})` : '';
    };
    const problemas = [];
    if (s.erros) problemas.push(`${s.erros} com erro${onde('erros')} (último: ${s.ultimo_erro || '—'})`);
    if (s.sem_email_ativacao_1h) problemas.push(`${s.sem_email_ativacao_1h} sem e-mail de ativação há mais de 1 h${onde('sem_email_ativacao_1h')}`);
    if (s.aviso_homio_pendente) problemas.push(`${s.aviso_homio_pendente} aviso(s) à Homio pendente(s)`);
    if (!problemas.length) return { status: 'ok', detalhe: base };
    return { status: s.erros || s.sem_email_ativacao_1h ? 'erro' : 'aviso', detalhe: `${base} — ${problemas.join(' · ')}` };
  }));

  // ── 3b-bis. CLIENTE TRAVADO — quem tentou usar o produto e não saiu nada (10/09) ──
  // A checagem mais próxima do dinheiro que existe aqui. Num dia só, QUATRO defeitos tinham a
  // mesma assinatura: a tela parecia funcional e estava vazia por dentro, e o único que
  // descobria era o cliente, clicando. A Neuma (pagante) clicou em "Gerar" QUATORZE vezes em
  // oito minutos e as quatorze foram recusadas — num lote que tinha endereço, cidade e
  // coordenadas no banco. Nenhuma varredura de código pegaria: só o rastro pega.
  //
  // Isto é ALARME, não relatório: chega por e-mail 2×/dia sem depender de ninguém abrir sessão.
  // Antes, um cliente travado só aparecia se ele mesmo reclamasse — e a maioria não reclama,
  // vai embora. Custo zero (uma função `stable` no banco, sem IA).
  itens.push(await check('Cliente — tentou e não saiu nada', async () => {
    const r = await sb(`rpc/cliente_travou`, { method: 'POST', body: JSON.stringify({ p_dias: 3 }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const casos = await r.json();
    if (!Array.isArray(casos)) throw new Error('retorno inesperado');
    // `(sem cobertura)` NÃO é um cliente travado: é a função avisando que a janela pedida
    // começa antes do instrumento existir. Ignorar aqui, e nunca contar como caso.
    const reais = casos.filter((c) => c.motivo !== '(sem cobertura)');
    if (!reais.length) return { status: 'ok', detalhe: 'Nenhum cliente travado nos últimos 3 dias' };
    const criticos = reais.filter((c) => c.gravidade === 'critico');
    const linha = (c) => `${c.nome} (${nomePlano(c.role)}) — ${c.motivo}, ${c.tentativas}× — ${String(c.detalhe || '').slice(0, 60)}`;
    return {
      status: criticos.length ? 'erro' : 'aviso',
      detalhe: `${reais.length} caso(s): ${reais.slice(0, 4).map(linha).join(' | ')}${reais.length > 4 ? ` … +${reais.length - 4}` : ''}`,
    };
  }));

  // ── 3b-bis. Captura — LOTE FANTASMA (24/10, dono: "faça o alerta") ──
  // Lote ativo de data futura que a coleta da fonte NÃO tocou há 4+ dias, com a fonte coletada com sucesso
  // nas últimas 48 h: saiu do site e segue no nosso ar com link morto. Nasceu de 5.145 veículos SUPERBID
  // assim, achados pelo dono abrindo dois lotes. Regra e calibragem em public.acervo_lotes_fantasma().
  // DUAS causas, mesmo sintoma (medido no dia): JELEILOES tinha o lote ABERTO no site — a coleta trouxe 39 de
  // ~153. O aviso diz as duas; quem decide é abrir um lote (morto → limpeza; vivo → coleta truncada).
  itens.push(await check('Captura — lotes que a última coleta não viu', async () => {
    const r = await sb('rpc/acervo_lotes_fantasma', { method: 'POST', body: '{}' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const linhas = await r.json();
    if (!Array.isArray(linhas)) throw new Error('retorno inesperado');
    if (!linhas.length) return { status: 'ok', detalhe: 'Nenhuma fonte com lote fantasma acima de 20 lotes e 20% do acervo' };
    const linha = (l) => `${l.fonte} (${l.tipo}): ${l.fantasmas} de ${l.ativos} (${l.pct}%)`;
    return { status: 'aviso', detalhe: `${linhas.length} fonte(s) — saíram do site (link morto) OU a coleta trouxe menos do que o site tem; conferir um lote de cada: ${linhas.slice(0, 5).map(linha).join(' | ')}${linhas.length > 5 ? ` … +${linhas.length - 5}` : ''}` };
  }));

  // COFRE DO LEILOEIRO (26/10): o leiloeiro (nome, link, edital, matrícula) é do plano pago — no BANCO, não só na
  // tela. public.leiloeiro_vaza_para_anon() lê o catálogo (grant de anon/authenticated na tabela e nas colunas que a
  // view mascara), a view imoveis_leilao_mascarado no papel anon e os relatórios de quem não paga. É o que transforma
  // "REVOKE escrito e não aplicado" em alarme. Também entra em qa_invariantes() como `leiloeiro_vaza_para_anon`.
  itens.push(await check('Segurança — leiloeiro só para plano pago', async () => {
    const r = await sb('rpc/leiloeiro_vaza_para_anon', { method: 'POST', body: '{}' });
    if (!r.ok) throw new Error(`HTTP ${r.status} — ${(await r.text().catch(() => '')).slice(0, 160)}`);
    const linhas = await r.json();
    if (!Array.isArray(linhas) || !linhas.length) throw new Error('retorno inesperado (sem itens) — não deu para verificar');
    const abertos = linhas.filter((l) => Number(l.valor) > 0);
    if (!abertos.length) return { status: 'ok', detalhe: `${linhas.length} portas conferidas, todas fechadas` };
    return { status: 'erro', detalhe: `Leiloeiro saindo para visitante/Explorador: ${abertos.map((l) => `${l.item}=${l.valor}`).join(', ')}. Ver supabase/migrations/20261026_cofre_leiloeiro.sql (itens 7 e 8).` };
  }));

  // Cache dos painéis do Admin (12/12): "precisa de você" e cobertura do Índice leem cache_resumo; quem recalcula é
  // o servidor (45 s de limite), não a tela (8 s) — recalcular na tela estourava e desfazia o próprio cache.
  itens.push(await check('Admin — cache dos painéis', async () => {
    const r = await sb('rpc/cache_resumo_aquecer', { method: 'POST', body: '{}' });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
    const d = await r.json();
    // 13/12 (#603): o mesmo aquecedor grava o retrato de cidades por UF das páginas /leiloes/:uf. Falha dele é
    // isolada no banco (os caches do Admin seguem gravados) e chega aqui em `acervo_erro` — sem isto, o retrato
    // envelheceria calado e a página voltaria a ler a imoveis_leilao a frio.
    if (d?.acervo_erro) return { status: 'aviso', detalhe: `Admin ok; retrato de cidades por UF falhou: ${String(d.acervo_erro).slice(0, 160)}` };
    return { status: 'ok', detalhe: `recalculado (índice ${d?.indice_ms} ms, fontes zeradas ${d?.zeradas_ms} ms, cidades por UF ${d?.acervo_ms} ms)` };
  }));

  // ── 3c. Uso — gaps de RLS que quebram a AÇÃO do usuário (proativo) ──
  // Detecta a classe do bug "new row violates row-level security policy": tabela de
  // dados do usuário (com coluna de dono) com RLS ligada mas SEM política de escrita
  // para ele — só admin ou nenhuma. Pega a regressão ANTES de o usuário topar com o
  // erro. Cobre AUTOMATICAMENTE qualquer tabela nova (RPC auditoria_uso no banco).
  itens.push(await check('Uso — RLS de escrita do usuário', async () => {
    const r = await sb('rpc/auditoria_uso', { method: 'POST', body: '{}' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    const total = d?.total || 0;
    if (total === 0) return { status: 'ok', detalhe: 'Nenhuma tabela de usuário sem política de escrita' };
    const lista = (d.gaps || []).map(g => `${g.tabela}(${g.coluna_dono})`).join(', ');
    return { status: 'aviso', detalhe: `${total} tabela(s) com RLS mas SEM escrita do usuário — pode quebrar o uso: ${lista}. Adicionar política de INSERT/UPDATE do dono (ou incluir na allowlist se for só-servidor).` };
  }));

  // ── 3d. Uso — erros de runtime do cliente (proativo, além de RLS) ──
  // ErrorBoundary + handlers globais persistem em erros_cliente (dedup por
  // fingerprint). Aqui a saúde enxerga QUALQUER quebra que atingiu o usuário nas
  // últimas 24h — não só a classe RLS. Auto-limpa quando o erro para de ocorrer
  // (sai da janela de 24h). Escala p/ ERRO se for amplo ou atingir usuário logado.
  itens.push(await check('Uso — erros de runtime do cliente', async () => {
    const limite = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const r = await sb(`erros_cliente?select=msg,rota,ocorrencias,user_id&resolvido=eq.false&ultima_em=gte.${limite}&order=ocorrencias.desc&limit=50`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const brutos = await r.json();
    // Ignora CHUNK VELHO pós-deploy: é auto-recuperável (o app recarrega sozinho) e não é bug
    // acionável — não deve escalar a saúde para ERRO a cada deploy. O cliente já quase não loga
    // isso (só quando fica preso); este filtro é a 2ª camada de defesa.
    const EH_CHUNK = /preloadError|chunk stale|importing a module|dynamically imported module|module script|reading 'default'/i;
    const erros = (Array.isArray(brutos) ? brutos : []).filter(e => !EH_CHUNK.test(String(e.msg || '')));
    if (erros.length === 0) return { status: 'ok', detalhe: 'Nenhum erro de runtime do cliente (fora chunk pós-deploy, auto-recuperável) nas últimas 24h' };
    const totalOcorr = erros.reduce((s, e) => s + (e.ocorrencias || 1), 0);
    const afetaLogado = erros.some(e => e.user_id);
    const pior = erros[0];
    // Amplo (muitas ocorrências do mesmo erro) OU atingindo usuário logado = crítico.
    const critico = (pior?.ocorrencias || 0) >= 25 || (afetaLogado && totalOcorr >= 10);
    const top = erros.slice(0, 3).map(e => `"${String(e.msg || '').slice(0, 60)}"${e.rota ? ` @${e.rota}` : ''} ×${e.ocorrencias}`).join(' · ');
    return {
      status: critico ? 'erro' : 'aviso',
      detalhe: `${erros.length} erro(s) distinto(s) / ${totalOcorr} ocorrência(s) em 24h${afetaLogado ? ' (afeta usuário logado)' : ''} — ${top}. Investigar em erros_cliente.`,
    };
  }));

  // ── 3e. Relatórios — FALHAS DE GERAÇÃO (status='erro') ──
  // Quando um gerador lança exceção, a análise fica com status='erro' (ex.: o
  // ReferenceError "mercado is not defined"). Isso NÃO aparecia na saúde — só o
  // cliente via "Erro ao gerar". Agora a saúde conta as falhas recentes de cada
  // gerador; uma MESMA mensagem repetida = regressão sistêmica → escala p/ ERRO
  // (teria pego este bug no mesmo dia). Timeout pontual fica como aviso leve.
  // ── Pesquisa de mercado — o MOTOR DE BUSCA ainda entrega? (28/09) ──
  // O Índice ficou 17 dias sem gravar UMA amostra (11/09 → 28/09) e nenhum item daqui acusou:
  // o Gemini caiu (403, depois 402 sem crédito), a busca foi para o Claude Haiku, e no Índice
  // o Haiku respondia sem pesquisar. Cada tentativa virava uma linha `ok=false` em
  // `geracao_custos` — o rastro existia, só ninguém lia. Este item lê: N falhas SEGUIDAS da
  // mesma função (sem um sucesso no meio) é motor parado, não azar; e Índice sem amostra nova
  // há dias, mesmo com tentativas "ok", é o vazio que se disfarça de resposta.
  itens.push(await check('Pesquisa de mercado — motor de busca (índice e mercadológico)', async () => {
    const desde = new Date(Date.now() - 7 * 864e5).toISOString();
    const r = await sb(`geracao_custos?select=funcao,ok,criado_em,meta&funcao=in.(indice,mercadologico)&criado_em=gte.${desde}&order=criado_em.desc&limit=300`);
    if (!r.ok) throw new Error(`HTTP ${r.status} em geracao_custos`);
    const rows = await r.json();
    const problemas = [], avisos = [];
    for (const f of ['indice', 'mercadologico']) {
      const doF = rows.filter((x) => x.funcao === f);
      let seguidas = 0;
      for (const x of doF) { if (x.ok) break; seguidas++; }
      if (seguidas >= 3) {
        const motivo = String(doF[0]?.meta?.motivo || 'sem motivo gravado').slice(0, 140);
        problemas.push(`${f}: ${seguidas} falhas seguidas (última ${doF[0].criado_em.slice(0, 16)}) — "${motivo}"`);
      }
    }
    const ra = await sb('indice_amostra?select=criado_em&order=criado_em.desc&limit=1');
    if (!ra.ok) throw new Error(`HTTP ${ra.status} em indice_amostra`);
    const ultima = (await ra.json())[0]?.criado_em;
    const diasSemAmostra = ultima ? (Date.now() - Date.parse(ultima)) / 864e5 : Infinity;
    const tentativasIndice = rows.filter((x) => x.funcao === 'indice').length;
    if (diasSemAmostra > 7 && tentativasIndice > 0) avisos.push(`índice sem amostra nova há ${Math.floor(diasSemAmostra)} dias com ${tentativasIndice} tentativa(s) na semana`);
    if (problemas.length) return { status: 'erro', detalhe: `Pesquisa de mercado PARADA — ${problemas.join(' · ')}${avisos.length ? ` · ${avisos.join(' · ')}` : ''}. Conferir o crédito do Claude e o motivo gravado em geracao_custos.meta.` };
    if (avisos.length) return { status: 'aviso', detalhe: avisos.join(' · ') };
    return { status: 'ok', detalhe: 'Índice e mercadológico sem falhas seguidas na semana' };
  }));

  // ── GEMINI — CRÉDITO ── Usado no áudio do WhatsApp e na pesquisa de mercado. Sem crédito o Claude assume a pesquisa e o
  // áudio fica em pausa (dono, 26/12): sai `ok` com o estado no detalhe. Pergunta de uma palavra (fração de centavo; sem crédito, de graça).
  itens.push(await check(NOME_CHECK_CREDITO, async () => {
    const key = (process.env.GEMINI_API_KEY || '').trim();
    if (!key) return { status: 'ok', detalhe: 'Transcrição de áudio desligada: a IA pede por escrito.' };
    const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, signal: AbortSignal.timeout(12000),
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Responda OK.' }] }], generationConfig: { maxOutputTokens: 5, thinkingConfig: { thinkingBudget: 0 } } }),
    });
    if (r.ok) return { status: 'ok', detalhe: 'Com crédito: transcreve áudio, faz a pesquisa de mercado e serve de reserva do Claude.' };
    const det = await r.text().catch(() => '');
    if (semCreditoGemini(r.status, det)) return { status: 'ok', detalhe: 'Sem crédito: o Claude faz a pesquisa, o áudio está em pausa e o Claude fica SEM reserva. Volta sozinho com a recarga.' };
    return { status: 'aviso', detalhe: `Gemini HTTP ${r.status}: ${det.slice(0, 160)}` };
  }));

  itens.push(await check('Relatórios — falhas de geração', async () => {
    const desde = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const tabelas = { mercado: 'analises_mercado', documental: 'analises_documental', laudo: 'analises_laudo' };
    const contas = await Promise.all(Object.entries(tabelas).map(async ([nome, tab]) => {
      const r = await sb(`${tab}?select=erro&status=eq.erro&updated_at=gte.${desde}&limit=200`);
      if (!r.ok) throw new Error(`HTTP ${r.status} em ${tab}`);
      const rows = await r.json();
      const porMsg = {};
      for (const x of rows) { const m = String(x.erro || '?').slice(0, 80); porMsg[m] = (porMsg[m] || 0) + 1; }
      return { nome, total: rows.length, porMsg };
    }));
    const total = contas.reduce((s, c) => s + c.total, 0);
    if (total === 0) return { status: 'ok', detalhe: 'Nenhuma falha de geração de relatório nas últimas 24h' };
    // Mesma mensagem repetida em 3+ relatórios = bug sistêmico de geração (não timeout pontual).
    const piorRepeticao = Math.max(0, ...contas.flatMap(c => Object.values(c.porMsg)));
    const resumo = contas.filter(c => c.total).map(c => {
      const top = Object.entries(c.porMsg).sort((a, b) => b[1] - a[1])[0];
      return `${c.nome}: ${c.total}${top ? ` ("${top[0]}" ×${top[1]})` : ''}`;
    }).join(' · ');
    return {
      status: piorRepeticao >= 3 ? 'erro' : 'aviso',
      detalhe: `${total} falha(s) de geração em 24h — ${resumo}.${piorRepeticao >= 3 ? ' Mesma mensagem repetida = provável bug de geração, investigar AGORA.' : ' Revisar (pode ser timeout pontual).'}`,
    };
  }));

  // ── 3f. Relatórios — QUALIDADE da emissão (concluídos, mas defeituosos) ──
  // A seção 3e só vê status='erro' (exceção). Mas um relatório sem avaliação, sem
  // parecer ou com mercado vazio CONCLUI (status='concluida') e ia embora silencioso —
  // era exatamente "o relatório com falha que o health-check não apontava". Cada emissão
  // grava seus sinais de qualidade (poison-resistente, sem IA) em agente_aprendizado;
  // aqui a saúde os enxerga nas últimas 24h. (Depende do fix do sinal em gerar-analise.js:
  // antes lia a chave errada — camelCase × snake_case — e marcava tudo como defeituoso.)
  itens.push(await check('Relatórios — qualidade da emissão (24h)', async () => {
    const desde = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const r = await sb(`agente_aprendizado?select=imovel_id,agente,qualidade,criado_em&criado_em=gte.${desde}&order=criado_em.desc&limit=500`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const rows = await r.json();
    if (!Array.isArray(rows) || rows.length === 0) return { status: 'ok', detalhe: 'Nenhuma emissão de relatório nas últimas 24h' };
    const flag = (q, k) => !!(q && q[k]);
    const semParecer = new Set(), mercadoVazio = new Set(), semAval = new Set(), semMin = new Set(), incoerente = new Set();
    for (const x of rows) {
      const q = x.qualidade || {}; const id = String(x.imovel_id || x.agente);
      if (flag(q, 'sem_parecer')) semParecer.add(id);
      if (flag(q, 'mercado_vazio')) mercadoVazio.add(id);
      if (flag(q, 'avaliacao_ausente')) semAval.add(id);
      if (flag(q, 'minimo_ausente')) semMin.add(id);
      // Dados que se CONTRADIZEM (28/09 — Embu/Araraquara saíram com tudo `false` e preço errado).
      if (flag(q, 'lance_acima_avaliacao') || flag(q, 'mercado_incoerente_avaliacao') || flag(q, 'tipo_contradiz_titulo')) incoerente.add(id);
    }
    const total = rows.length;
    // "Defeituoso" de verdade = sem parecer OU mercado vazio (o relatório saiu FRACO).
    // Avaliação/mínimo ausentes são GAP (muitos judiciais legítimos) → contam como nota, não erro.
    const defeituosos = new Set([...semParecer, ...mercadoVazio]).size;
    if (defeituosos === 0 && semAval.size === 0 && incoerente.size === 0) return { status: 'ok', detalhe: `${total} emissão(ões) em 24h, todas com avaliação, mercado e parecer` };
    const partes = [];
    if (mercadoVazio.size) partes.push(`mercado vazio: ${mercadoVazio.size}`);
    if (semParecer.size) partes.push(`sem parecer: ${semParecer.size}`);
    if (semAval.size) partes.push(`sem avaliação: ${semAval.size}`);
    if (semMin.size) partes.push(`sem lance mínimo: ${semMin.size}`);
    if (incoerente.size) partes.push(`dados contraditórios (tipo/área/avaliação — ver relatorio_anomalias 'aprendizado_*'): ${incoerente.size}`);
    // Escala p/ erro se metade+ das emissões saiu defeituosa (bug sistêmico, não caso isolado).
    const critico = total >= 4 && defeituosos >= Math.ceil(total / 2);
    return {
      status: critico ? 'erro' : 'aviso',
      detalhe: `${total} relatório(s) emitido(s) em 24h — ${partes.join(' · ')}. ${critico ? 'Fração alta de emissões defeituosas — investigar o gerador AGORA.' : 'Revisar os sinalizados (concluídos mas incompletos).'}`,
    };
  }));

  // ── 4. Supabase: clientes/leads sem consultor há >3 dias ──
  itens.push(await check('Comercial — clientes sem consultor', async () => {
    const limite = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
    const r = await sb(`sdr_leads?select=count&consultor_id=is.null&status=eq.novo&criado_em=lt.${limite}`, { headers: { Prefer: 'count=exact' } });
    const count = parseInt(r.headers?.get?.('content-range')?.split('/')?.[1] || '0');
    if (count === 0) return { status: 'ok', detalhe: 'Todos os leads têm consultor ou são recentes' };
    return { status: 'aviso', detalhe: `${count} lead(s) sem consultor há mais de 3 dias — atribuição manual necessária` };
  }));

  // ── Config do servidor que trava fluxo de DINHEIRO ──
  // Existe porque `EMPRESA_CNPJ` é invisível: sem ela, `api/saque-nf.js` não confere o
  // TOMADOR da nota e TODA nota fiscal de saque cai em revisão manual — sem erro, sem
  // alerta, só fila crescendo na equipe. Variável de ambiente não se lê de fora do
  // servidor, então a única forma de saber se está lá é o próprio servidor dizer.
  // Confere também o dígito verificador: CNPJ com um dígito trocado é pior que ausente —
  // a comparação roda, nunca casa, e toda nota vira "o tomador não é o BidPro".
  itens.push(await check('Financeiro — CNPJ da empresa (conferência de NF)', async () => {
    const bruto = String(process.env.EMPRESA_CNPJ || '').replace(/\D/g, '');
    if (!bruto) {
      return { status: 'erro', detalhe: 'EMPRESA_CNPJ não configurada — toda NF de saque cai em revisão manual' };
    }
    if (bruto.length !== 14) {
      return { status: 'erro', detalhe: `EMPRESA_CNPJ tem ${bruto.length} dígitos (esperado 14)` };
    }
    // Peso do dígito i (da esquerda): conta-se da DIREITA para a esquerda com 2,3,…,9 e
    // recomeça em 2. Daí o `% 8` sobre a distância até o fim da base.
    const dv = (base) => {
      let soma = 0;
      for (let i = 0; i < base.length; i++) {
        soma += Number(base[i]) * (((base.length - 1 - i) % 8) + 2);
      }
      const r = soma % 11;
      return String(r < 2 ? 0 : 11 - r);
    };
    const d1 = dv(bruto.slice(0, 12));
    const d2 = dv(bruto.slice(0, 12) + d1);
    if (d1 + d2 !== bruto.slice(12)) {
      return { status: 'erro', detalhe: 'EMPRESA_CNPJ com dígito verificador inválido — a conferência de NF nunca vai casar' };
    }
    // Só os 4 primeiros dígitos no detalhe: o suficiente para conferir que é a empresa
    // certa, sem espalhar o documento inteiro por log e e-mail de health-check.
    return { status: 'ok', detalhe: `configurado e válido (${bruto.slice(0, 2)}.${bruto.slice(2, 5)}.***)` };
  }));

  // ── 4b. Gateways de pagamento — a CHAVE ainda é aceita? (13/10) ──
  // Chave revogada/expirada não dá erro em lugar nenhum até o dia em que é preciso: o Asaas é
  // o BACKUP do checkout e só é chamado quando o MP falha — exatamente o pior momento para
  // descobrir que a chave morreu (o Asaas expira chave parada há 6 meses). Leitura de saldo
  // é a consulta mais barata que exige a chave válida. 401/403 = chave recusada = erro.
  const ASAAS_KEY = (process.env.ASAAS_API_KEY || '').trim();
  itens.push(await check('Pagamentos — chave do Asaas (backup)', async () => {
    if (!ASAAS_KEY) return { status: 'erro', detalhe: 'ASAAS_API_KEY não configurada — o checkout fica sem backup' };
    const base = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
    const r = await fetch(`${base}/finance/balance`, { headers: { access_token: ASAAS_KEY }, signal: AbortSignal.timeout(15000) });
    if (r.status === 401 || r.status === 403) return { status: 'erro', detalhe: `Asaas recusou a chave (HTTP ${r.status}) — checkout sem backup; gere nova chave e atualize ASAAS_API_KEY` };
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { status: 'ok', detalhe: 'chave aceita' };
  }));
  const MP_TOKEN = (process.env.MP_ACCESS_TOKEN || '').trim();
  itens.push(await check('Pagamentos — token do Mercado Pago (principal)', async () => {
    if (!MP_TOKEN) return { status: 'erro', detalhe: 'MP_ACCESS_TOKEN não configurado — checkout principal fora' };
    const r = await fetch('https://api.mercadopago.com/users/me', { headers: { Authorization: `Bearer ${MP_TOKEN}` }, signal: AbortSignal.timeout(15000) });
    if (r.status === 401 || r.status === 403) return { status: 'erro', detalhe: `Mercado Pago recusou o token (HTTP ${r.status}) — checkout principal fora` };
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { status: 'ok', detalhe: 'token aceito' };
  }));

  // ── 5. Daily.co — API ──
  if (DAILY_KEY) {
    itens.push(await check('Daily.co — API', async () => {
      const r = await fetch('https://api.daily.co/v1/', { headers: { Authorization: `Bearer ${DAILY_KEY}` } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return { status: 'ok', detalhe: 'Daily.co API respondendo' };
    }));
  } else {
    itens.push({ nome: 'Daily.co — API', status: 'aviso', detalhe: 'DAILY_API_KEY não configurada', ms: 0, corrigido: false });
  }

  // ── 6. Anthropic/Claude — API ──
  const claudeKey = process.env.CLAUDE_KEY;
  if (claudeKey) {
    // Pergunta mínima (fração de centavo): listar os modelos não gera resposta e não prova que há saldo (26/12).
    itens.push(await check(NOME_CHECK_CLAUDE, async () => {
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', headers: { 'x-api-key': claudeKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ model: MODELO_LEVE, ...SEM_RACIOCINIO, max_tokens: 5, messages: [{ role: 'user', content: 'Responda OK.' }] }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
      return { status: 'ok', detalhe: 'Claude gerando resposta, com crédito.' };
    }));
  } else {
    itens.push({ nome: 'Claude — API', status: 'aviso', detalhe: 'CLAUDE_KEY não configurada', ms: 0, corrigido: false });
  }

  // ── 7. APIs internas ──
  for (const path of ['/api/system-status']) {
    itens.push(await check(`API interna — ${path}`, async () => {
      const r = await fetch(`${APP_URL}${path}`);
      // 401/403 = servidor respondendo corretamente (rota protegida sem token)
      if (!r.ok && r.status !== 405 && r.status !== 401 && r.status !== 403) throw new Error(`HTTP ${r.status}`);
      return { status: 'ok', detalhe: `${path} respondendo` };
    }));
  }

  // ── 8. Infra — armazenamento (Storage + banco) vs teto do plano ──
  // Vigia o uso ANTES de bater o limite do plano Supabase (o que gerava o e-mail
  // "urgente" com pausa em 3 dias). O Storage costuma estourar primeiro (PDFs de
  // edital/matrícula no bucket `documentos` + fotos). Teto por env STORAGE_LIMITE_GB
  // (ajuste ao plano: free ~1, Pro ~8). Aponta o bucket dominante para a limpeza.
  itens.push(await check('Infra — armazenamento (Storage + DB)', async () => {
    const r = await sb('rpc/infra_uso_storage', { method: 'POST', body: '{}' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    const gb = (b) => Number(b || 0) / 1073741824;
    const stG = gb(d.storage_bytes), dbG = gb(d.db_bytes);
    const buckets = d.por_bucket || {};
    const maior = Object.entries(buckets).sort((a, b) => (b[1] || 0) - (a[1] || 0))[0];
    const maiorTxt = maior ? ` — maior bucket: ${maior[0]} ${gb(maior[1]).toFixed(1)}GB` : '';
    // O plano tem DOIS tetos DIFERENTES: o disco do BANCO (Postgres) e o FILE STORAGE.
    // No Pro: DB disk ~8GB, file storage ~100GB incluídos (egress ~250GB é outra coisa).
    // BUG anterior: comparava o FILE STORAGE contra 8GB (o teto do BANCO) → falso "ACIMA
    // do teto" quando o bucket `documentos` passava de 8GB, mesmo com <12% do storage real.
    // Agora cada recurso é medido contra o SEU próprio teto.
    const stLimite = Number(process.env.STORAGE_LIMITE_GB || 100); // file storage (Pro: 100GB)
    const dbLimite = Number(process.env.DB_LIMITE_GB || 8);        // disco do Postgres (Pro: 8GB)
    const stPct = stLimite > 0 ? Math.round((stG / stLimite) * 100) : 0;
    const dbPct = dbLimite > 0 ? Math.round((dbG / dbLimite) * 100) : 0;
    const base = `Storage ${stG.toFixed(1)}GB/${stLimite}GB (${stPct}%) · DB ${dbG.toFixed(2)}GB/${dbLimite}GB (${dbPct}%)${maiorTxt}.`;
    const estourou = (stLimite > 0 && stG >= stLimite) || (dbLimite > 0 && dbG >= dbLimite);
    if (estourou) return { status: 'erro', detalhe: `${base} ACIMA do teto do plano — risco de bloqueio/pausa. Upgrade do plano OU limpeza do maior bucket.` };
    if (stPct >= 80 || dbPct >= 80) return { status: 'aviso', detalhe: `${base} Perto do teto — planejar upgrade/limpeza.` };
    return { status: 'ok', detalhe: base };
  }));

  // ── E-mail de oportunidades — a VARREDURA chegou ao fim? ─────────────────
  // O `enviar-alertas-cron` ganhou orçamento de tempo e rastro em 10/08, mas rastro que ninguém
  // LÊ não é rastro: era o follow-up anotado na própria correção. Aqui a saúde cobra as duas
  // coisas que importam — o cron rodou recentemente, e a varredura NÃO ficou pela metade.
  // Uma cadeia cortada significa gente que não recebeu o e-mail daquele ciclo, e o padrão da
  // inanição era sempre a MESMA cauda da tabela: silencioso e repetido.
  itens.push(await check('E-mail de oportunidades — varredura completa', async () => {
    const r = await sb(`alerta_estado?chave=in.(enviar_alertas_cron,enviar_alertas_cron_tarde)&select=chave,assinatura,atualizado_em`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const linhas = await r.json();
    // Dois horários desde 29/12 (8h e 11h30): vale o pior dos dois.
    const partes = [['enviar_alertas_cron', '8h'], ['enviar_alertas_cron_tarde', '11h30']].map(([chave, hora]) => {
      const x = vereditoRodada(linhas.find((l) => l.chave === chave));
      return { status: x.status, detalhe: `${hora}: ${x.detalhe}` };
    });
    const pior = ['erro', 'aviso', 'ok'].find((s) => partes.some((x) => x.status === s));
    return { status: pior, detalhe: partes.map((x) => x.detalhe).join(' ') };
  }));
  function vereditoRodada(linha) {
    if (!linha) return { status: 'aviso', detalhe: 'nenhuma execução registrada ainda.' };
    const horas = (Date.now() - new Date(linha.atualizado_em).getTime()) / 3600000;
    let d = {}; try { d = JSON.parse(linha.assinatura || '{}'); } catch { /* padrao-ok: assinatura ilegível cai no ramo de aviso abaixo */ }
    if (horas > 50) return { status: 'erro', detalhe: `Sem execução há ${horas.toFixed(0)}h — o cron é diário; investigar.` };
    // 29/12: antes só olhava o corte por tempo e dava "ok" com 349 cadastros nunca alcançados.
    const v = vereditoFila(d);
    return { status: v.status, detalhe: `Última rodada há ${horas.toFixed(0)}h · ${v.detalhe}` };
  }

  // ── Infra — BACKUP OFF-REGION (o "segundo servidor") ──────────────────────
  // Prevenção de catástrofe só existe se alguém CONFERE. O backup-r2-cron agora deixa rastro
  // em backup_execucoes; aqui a saúde cobra: rodou? está dormente? falhou? está em outra região?
  itens.push(await check('Infra — backup off-region (2º servidor)', async () => {
    const r = await sb('backup_execucoes?select=executado_em,destino,regiao_destino,dormante,ok,arquivos_total,arquivos_novos,falhas,tabelas_ok&order=executado_em.desc&limit=1');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const [ultimo] = await r.json();
    if (!ultimo) {
      return { status: 'erro', detalhe: 'NENHUMA execução registrada de backup off-region. O banco tem backup nativo do Supabase (7 dias, MESMA região) e o Storage não tem nenhum. Configure o R2 (R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY/R2_BUCKET + R2_LOCATION).' };
    }
    const horas = (Date.now() - new Date(ultimo.executado_em).getTime()) / 3600000;
    if (ultimo.dormante) {
      return { status: 'erro', detalhe: `Backup off-region DORMENTE (última checagem há ${horas.toFixed(0)}h): o cron roda mas não copia nada — faltam as env do R2. Hoje NÃO existe cópia dos arquivos do Storage fora da região do banco.` };
    }
    // Região: a cópia tem que estar longe do banco (Supabase em sa-east-1).
    const reg = String(ultimo.regiao_destino || '').toLowerCase();
    const mesmaRegiao = !reg || reg.includes('sam') || reg.includes('sa-east') || reg.includes('sul');
    const base = `Último: há ${horas.toFixed(0)}h · ${ultimo.arquivos_novos}/${ultimo.arquivos_total} arquivo(s) novos · ${ultimo.tabelas_ok} tabela(s) · destino ${ultimo.destino || '—'}${reg ? ` (${reg})` : ''}.`;
    if (horas > 48) return { status: 'erro', detalhe: `${base} SEM BACKUP HÁ MAIS DE 48H — o cron é diário; investigar.` };
    if (!ultimo.ok || ultimo.falhas > 0) return { status: 'erro', detalhe: `${base} ${ultimo.falhas} falha(s) na cópia — backup INCOMPLETO.` };
    if (mesmaRegiao) return { status: 'aviso', detalhe: `${base} Região do destino não declarada ou na América do Sul — para DR a cópia deve ficar FORA de sa-east-1 (defina R2_LOCATION, ex.: enam/weur).` };
    if (horas > 26) return { status: 'aviso', detalhe: `${base} Atrasado (esperado 1x/dia).` };
    return { status: 'ok', detalhe: base };
  }));

  // ── Dados socioeconômicos (IBGE) — a base que o parecer cita como fato ──────
  // O relatório afirma ao cliente "população X, domicílios vagos Y%". Se a ingestão parar,
  // isso vira número velho apresentado como atual — pior que número nenhum. Aqui a saúde
  // cobra a fonte mais atrasada e a última execução com erro.
  itens.push(await check('Dados socioeconômicos (IBGE)', async () => {
    const r = await sb('socio_fontes?ativa=eq.true&select=chave,ultimo_em,ultimo_ok,ultimo_linhas,ultimo_erro&order=ultimo_em.asc.nullsfirst');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const fontes = await r.json();
    if (!fontes.length) return { status: 'aviso', detalhe: 'Nenhuma fonte socioeconômica ativa — o parecer sai sem o bloco de demografia.' };
    const nunca = fontes.filter(f => !f.ultimo_em);
    const comErro = fontes.filter(f => f.ultimo_em && f.ultimo_ok === false);
    const dias = (f) => (Date.now() - new Date(f.ultimo_em).getTime()) / 864e5;
    const velhas = fontes.filter(f => f.ultimo_em && dias(f) > 60);
    const base = `${fontes.length} fonte(s) ativa(s); ${fontes.filter(f => f.ultimo_ok).length} com última carga OK.`;
    if (comErro.length) return { status: 'erro', detalhe: `${base} FALHANDO: ${comErro.map(f => `${f.chave} (${String(f.ultimo_erro || '').slice(0, 90)})`).join(' · ')}` };
    if (velhas.length) return { status: 'erro', detalhe: `${base} Sem atualizar há mais de 60 dias: ${velhas.map(f => `${f.chave} (${dias(f).toFixed(0)}d)`).join(', ')} — o relatório pode estar citando dado vencido.` };
    if (nunca.length) return { status: 'aviso', detalhe: `${base} Ainda nunca carregada(s): ${nunca.map(f => f.chave).join(', ')} — o cron diário pega uma por dia.` };
    return { status: 'ok', detalhe: `${base} Mais atrasada: ${fontes[0].chave} há ${dias(fontes[0]).toFixed(0)}d.` };
  }));

  // ── RUNNER RESIDENCIAL (CASA) PARADO (29/11) ────────────────────────────────────────────
  // O dono viajou, o PC ficou 2 dias desligado e as fontes que só abrem de IP residencial
  // pararam SEM AVISO — a reserva paga só entra depois de RESERVA_DIAS (api/_residencial.js).
  // O sinal é `runner_residencial_completa` (o runner grava ao TERMINAR a rodada inteira; a
  // `_rodada` é o início e não prova nada). > 30 h = aviso (uma rodada diária perdida + folga);
  // > 72 h = erro. Viagem planejada? Explique em `health_check_explicado` e o alerta cala.
  itens.push(await check('Runner residencial (casa) — última rodada completa', async () => {
    const r = await sb('sistema_heartbeat?chave=eq.runner_residencial_completa&select=ultimo_em,detalhe');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const [hb] = await r.json();
    if (!hb?.ultimo_em) return { status: 'aviso', detalhe: 'Sem carimbo de rodada completa do runner de casa — não consigo verificar.' };
    const horas = (Date.now() - Date.parse(hb.ultimo_em)) / 3600000;
    const quando = new Date(hb.ultimo_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const host = /host=(\S+)/.exec(String(hb.detalhe || ''))?.[1] || '?';
    if (horas <= 30) return { status: 'ok', detalhe: `Última rodada completa há ${Math.round(horas)} h (${quando}, máquina ${host}).` };
    return {
      status: horas > 72 ? 'erro' : 'aviso',
      detalhe: `O runner de casa não completa uma rodada há ${Math.round(horas)} h (última: ${quando}, máquina ${host}). Ligue o computador de casa — PW, Vendas Gov, SuperBid e o radar só rodam nele; o celular (rodada parcial, não carimba "completa") cobre só Gestão/RJ/PECINI/Sublime/Hasta. A reserva paga cobre depois de 2 dias.`,
    };
  }));

  // ── CELULAR (TERMUX) PARADO (30/11) ──────────────────────────────────────────────────────
  // O executor da fila (scripts/celular-tarefas.mjs) roda a cada 5 min e carimba `celular_vivo` a CADA execução,
  // com ou sem tarefa — é o pulso do aparelho. Parado = Termux fechado por "exit", celular reiniciado sem abrir o
  // Termux, sem rede ou sem bateria: as rodadas das 9h/15h/21h e a fila param juntas. > 6 h = aviso; > 24 h = erro.
  itens.push(await check('Celular (Termux) — sinal de vida', async () => {
    const r = await sb('sistema_heartbeat?chave=eq.celular_vivo&select=ultimo_em,detalhe');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const [hb] = await r.json();
    if (!hb?.ultimo_em) return { status: 'aviso', detalhe: 'O celular nunca carimbou sinal de vida — o executor da fila não está rodando nele.' };
    const horas = (Date.now() - Date.parse(hb.ultimo_em)) / 3600000;
    const quando = new Date(hb.ultimo_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    if (horas <= 6) return { status: 'ok', detalhe: `Último sinal há ${Math.round(horas * 60)} min (${quando}).` };
    return {
      status: horas > 24 ? 'erro' : 'aviso',
      detalhe: `O celular não dá sinal há ${Math.round(horas)} h (último: ${quando}). Confira se o Termux está aberto (notificação fixa na barra), com internet e carregando. Depois de reiniciar o celular, abra o Termux uma vez.`,
    };
  }));

  // ── VIGIA DAS ROTINAS DO GITHUB (01/01/2027) ─────────────────────────────────────────────
  // O e-mail do GitHub por execução foi desligado; quem leva a falha à central é o vigia-falhas-ci.yml (2x/dia).
  // Parado = rotina quebrada sem aviso nenhum. > 30 h = aviso.
  itens.push(await check('Vigia das rotinas do GitHub', async () => {
    const r = await sb('sistema_heartbeat?chave=eq.vigia_falhas_ci&select=ultimo_em');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const [hb] = await r.json();
    if (!hb?.ultimo_em) return { status: 'aviso', detalhe: 'O vigia ainda não carimbou — confira o workflow vigia-falhas-ci.yml no GitHub.' };
    const horas = (Date.now() - Date.parse(hb.ultimo_em)) / 3600000;
    if (horas <= 30) return { status: 'ok', detalhe: `Rodou há ${Math.round(horas)} h.` };
    return { status: 'aviso', detalhe: `O vigia não completa há ${Math.round(horas)} h: falha de rotina do GitHub não está chegando à central. Ver vigia-falhas-ci.yml.` };
  }));

  // ── EXTRATO DO INTER (22/12) ─────────────────────────────────────────────────────────────
  // A baixa do honorário pago por Pix estático (honorario_pix_conciliar) só acha o crédito se o extrato do Inter entrou.
  // O conciliacao-sync-cron (1x/dia) carimba `inter_extrato` só quando leu o Inter por inteiro. Parado = o cliente que
  // pagou por Pix continua aparecendo como devedor, sem erro em lugar nenhum. > 36 h = erro.
  itens.push(await check('Banco Inter — extrato para a baixa do Pix', async () => {
    const r = await sb('sistema_heartbeat?chave=eq.inter_extrato&select=ultimo_em,detalhe');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const [hb] = await r.json();
    if (!hb?.ultimo_em) return { status: 'aviso', detalhe: 'O extrato do Inter ainda não foi carimbado — confira a próxima rodada do conciliacao-sync-cron (08h25 UTC).' };
    const horas = (Date.now() - Date.parse(hb.ultimo_em)) / 3600000;
    if (horas <= 36) return { status: 'ok', detalhe: `Lido há ${Math.round(horas)} h · ${hb.detalhe || ''}` };
    return { status: 'erro', detalhe: `O extrato do Inter não entra há ${Math.round(horas)} h: honorário pago por Pix estático não está tendo baixa. Ver logs do conciliacao-sync-cron e as credenciais INTER_*.` };
  }));

  // ── FOTOGRAFIA MENSAL DOS INDICADORES (23/12) ────────────────────────────────────────────
  // api/_indicadores-mensais.js, de carona no socio-ingestao-cron (23h50 de Brasília, todo dia). Parado na virada do mês = o histórico daquele mês não se refaz.
  itens.push(await check('Indicadores — fotografia mensal', async () => {
    const r = await sb('sistema_heartbeat?chave=eq.indicadores_mensais&select=ultimo_em,detalhe');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const [hb] = await r.json();
    if (!hb?.ultimo_em) return { status: 'aviso', detalhe: 'A fotografia mensal ainda não rodou — confira a próxima rodada do socio-ingestao-cron (23h50 de Brasília).' };
    const horas = (Date.now() - Date.parse(hb.ultimo_em)) / 3600000;
    if (horas <= 36) return { status: 'ok', detalhe: `Medida há ${Math.round(horas)} h · ${hb.detalhe || ''}` };
    return { status: 'erro', detalhe: `Os indicadores do mês não são fotografados há ${Math.round(horas)} h. Se o mês virar assim, o histórico fica com a última medição. Ver logs do socio-ingestao-cron.` };
  }));

  // ── GRUPOS DE ROTINAS (23/12) ─────────────────────────────────────────────────────────────
  // api/grupo-cron.js carimba `grupo_cron_<nome>` todo dia. Parado = várias rotinas pararam juntas.
  itens.push(await check('Rotinas agrupadas', async () => {
    const r = await sb('sistema_heartbeat?chave=like.grupo_cron_*&select=chave,ultimo_em,detalhe');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const lidos = new Map((await r.json()).map((h) => [h.chave, h]));
    const nunca = [], paradas = [], comFalha = [];
    for (const g of Object.keys(GRUPOS)) {
      const h = lidos.get(`grupo_cron_${g}`);
      if (!h?.ultimo_em) { nunca.push(g); continue; }
      const horas = Math.round((Date.now() - Date.parse(h.ultimo_em)) / 3600000);
      if (horas > 36) paradas.push(`${g} (${horas} h)`);
      else if (/falhou/.test(h.detalhe || '')) comFalha.push(`${g}: ${h.detalhe}`);
    }
    if (paradas.length || comFalha.length) return { status: 'erro', detalhe: [paradas.length && `Grupo sem rodar: ${paradas.join(', ')}`, ...comFalha].filter(Boolean).join(' · ') };
    if (nunca.length) return { status: 'aviso', detalhe: `Ainda não rodou: ${nunca.join(', ')} — confira a próxima rodada do grupo-cron.` };
    return { status: 'ok', detalhe: `${Object.keys(GRUPOS).length} grupos rodaram nas últimas 36 h, sem falha.` };
  }));

  try {
    const agoraIso = new Date().toISOString();
    const rEx = await sb(`health_check_explicado?explicado_ate=gt.${encodeURIComponent(agoraIso)}&select=nome,explicacao,explicado_ate`);
    if (!rEx.ok) throw new Error(`HTTP ${rEx.status}`);
    aplicarExplicacoes(itens, await rEx.json());
  } catch (e) { console.error('[health-check] explicações não lidas; nenhum erro foi rebaixado:', e?.message || e); }

  // ── Compila resultado ──
  const temErro  = itens.some(i => i.status === 'erro');
  const temAviso = itens.some(i => i.status === 'aviso');
  const statusGeral = temErro ? 'erro' : temAviso ? 'aviso' : 'ok';
  const corrigidos = itens.filter(i => i.corrigido).length;
  const erros = itens.filter(i => i.status === 'erro').length;
  const avisos = itens.filter(i => i.status === 'aviso').length;

  const resumo = statusGeral === 'ok'
    ? `Tudo OK — ${itens.length} verificações passaram em ${Date.now()-inicio}ms`
    : `${erros} erro(s), ${avisos} aviso(s) — ${corrigidos} corrigido(s) automaticamente`;

  // ── Salva no banco ──
  await sb('health_check_logs', {
    method: 'POST',
    body: JSON.stringify({ status: statusGeral, resumo, itens, duracao_ms: Date.now() - inicio }),
    headers: { Prefer: 'return=minimal' },
  });

  // ── Central de alertas (11/12, dono): verificação em ERRO = parada/falha → alerta crítico (push no celular do
  //    dono pelo app de Atendimento, uma vez por ocorrência; à noite só o urgente, o resto sai aqui às 7h). Voltou a
  //    passar → o mesmo alerta fecha sozinho, sem push: entra só no e-mail de resumo. E o que parou de acontecer há tempo (erro de rota 24 h, resto 72 h) fecha também.
  const normalizados = [];
  for (const i of itens) {
    const chave = `health:${i.nome}`;
    try {
      if (i.status === 'erro') await registrarAlerta({ chave, origem: 'health', nivel: 'critico', titulo: `Falha: ${i.nome}`, detalhe: String(i.detalhe || '').slice(0, 600) });
      else if (i.status === 'ok') {
        const f = await resolverAlerta(chave, 'a verificação do health-check voltou a passar');
        if (f?.resolvido) normalizados.push(i.nome);
      }
    } catch (e) { console.warn('[health-check] central (item', i.nome, '):', e?.message || e); }
  }
  try { await autoresolverAlertas(); } catch (e) { console.warn('[health-check] autoresolver:', e?.message || e); }

  await avisarPendentes(); // o que ficou calado de madrugada
  await avaliarRelatoriosClaude(sb).catch((e) => console.error('[health] avaliação dos relatórios no Claude:', e?.message || e));

  // ── Envia alerta por e-mail — SÓ quando o conjunto de problemas MUDA (ou ERRO
  //    persistente a cada REENVIO_ERRO_DIAS). Evita o e-mail diário repetindo a mesma
  //    condição já conhecida. A assinatura ignora contadores voláteis (usa nome+status
  //    do item), então "4 anomalias" vs "5 anomalias" não conta como mudança — mas uma
  //    verificação NOVA ficando amarela/vermelha, ou escalar aviso→erro, avisa na hora.
  // Alertas da central que mudaram desde o último resumo. Sem conseguir ler, segue só com o health-check
  // (e os alertas ficam para a próxima rodada — `resumido_em` não é marcado).
  let alertas = [];
  try { alertas = await alertasParaResumo(40); }
  catch (e) { console.error('[health-check] central de alertas não lida:', e?.message || e); }
  try {
    let incluirHealth = false, assinatura = '';
    if (statusGeral === 'ok') {
      const st = await lerEstadoAlerta('health_check');
      if (!st || st.assinatura !== '') await gravarEstadoAlerta('health_check', '', null);
    } else {
      assinatura = statusGeral + '::' + itens
        .filter(i => i.status !== 'ok')
        .map(i => `${i.nome}=${i.status}`)
        .sort()
        .join('|');
      const st = await lerEstadoAlerta('health_check');
      const mudou = !st || st.assinatura !== assinatura;
      const heartbeat = statusGeral === 'erro' && st?.enviado_em &&
        (Date.now() - new Date(st.enviado_em).getTime()) > REENVIO_ERRO_DIAS * 86400000;
      incluirHealth = mudou || heartbeat;
    }
    if (incluirHealth || alertas.length) {
      const ok = await enviarAlertaEmail(statusGeral, resumo, itens, alertas, incluirHealth, normalizados);
      if (ok && incluirHealth) await gravarEstadoAlerta('health_check', assinatura, new Date().toISOString());
      if (ok && alertas.length) await marcarResumidos(alertas.map((a) => a.id));
    }
  } catch (e) { console.error('[health-check] resumo por e-mail falhou (dedup nunca derruba o health-check):', e?.message || e); }

  return new Response(JSON.stringify({ status: statusGeral, resumo, itens, duracao_ms: Date.now() - inicio }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });
}
