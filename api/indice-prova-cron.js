// CONFERÊNCIA AO VIVO DOS LINKS DO ÍNDICE (15/11, arena #484). A cada hora: lê as respostas do lote pedido na rodada
// anterior (indice_prova_ler: conferido / morto / não conferível → indice_link_prova) e pede o próximo lote de até 50
// (indice_prova_pedir → pg_net, grátis). Toda a lógica mora no banco; este cron só dispara e deixa rastro.
// Ordem LER → PEDIR: o pg_net só busca depois do commit, então o lote pedido agora é lido na próxima hora.
//
// COLETA DIRETA (09/12): na mesma hora e no mesmo molde (LER → GRAVAR → PEDIR), lê as listagens de imobiliária local e
// de portal que o banco buscou pelo pg_net e grava as amostras com URL, preço e área de verdade
// (api/_indice-coleta-direta.js). Cidades em app_config 'indice_coleta_cidades'. Mora aqui, e não num cron novo, porque
// o vercel.json já está no teto de agendamentos — e as duas tarefas são a mesma: dar prova ao número do Índice.
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { isCronAuthorized } from './_auth.js';
import { alvosDaCidade, alvoVivaRealBairro, amostrasDaPagina, fatiaDaHora } from './_indice-coleta-direta.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const PAGINAS_POR_HORA = 12;   // ~1 MB cada; o CLAUDE.md pede no máx. ~15 páginas por chamada para não competir com o app

async function rpc(nome, body = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nome}`, {
    method: 'POST',
    signal: AbortSignal.timeout(40000),
    headers: { apikey: SUPABASE_SERVICE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const texto = await r.text();
  if (!r.ok) throw new Error(`${nome}: HTTP ${r.status} ${texto.slice(0, 200)}`);
  return texto ? JSON.parse(texto) : null;
}

async function cidadesDaColeta() {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/app_config?key=eq.indice_coleta_cidades&select=value`, {
    signal: AbortSignal.timeout(10000),
    headers: { apikey: SUPABASE_SERVICE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` },
  });
  if (!r.ok) throw new Error(`app_config: HTTP ${r.status}`);
  const linhas = await r.json();
  const bruto = Array.isArray(linhas) && linhas[0] ? linhas[0].value : '[]';
  const lista = typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
  return Array.isArray(lista) ? lista : [];
}

/** Todos os endereços da volta: por cidade, locais → portais da cidade → páginas do bairro (VivaReal só no bairro). */
export function alvosDaVolta(cidades) {
  const out = [];
  for (const c of cidades || []) {
    const tipos = Array.isArray(c.tipos) && c.tipos.length ? c.tipos : ['casa', 'apartamento', 'terreno'];
    out.push(...alvosDaCidade({ cidade: c.cidade, uf: c.uf, tipos, paginas: Number(c.paginas) || 5, locais: c.locais || [] }));
    for (const b of c.bairros || []) {
      out.push(...alvosDaCidade({ cidade: c.cidade, uf: c.uf, bairro: b, tipos, paginas: 2 }));
      for (const t of tipos) for (const e of ['venda', 'locacao']) {
        const vr = alvoVivaRealBairro({ cidade: c.cidade, uf: c.uf, bairro: b, tipo: t, especie: e });
        if (vr) out.push(vr);
      }
    }
  }
  return out;
}

async function coletaDireta() {
  // 1) LER o que a rodada anterior pediu e GRAVAR.
  const lido = await rpc('indice_coleta_ler', { p_max: 15 });
  const paginas = Array.isArray(lido?.paginas) ? lido.paginas : [];
  const porStatus = {}; const descartadas = {}; let lidos = 0; let semItens = 0;
  const amostras = [];
  for (const p of paginas) {
    const st = p.status == null ? `rede: ${String(p.erro || '?').slice(0, 40)}` : String(p.status);
    porStatus[st] = (porStatus[st] || 0) + 1;
    if (p.status !== 200) continue;   // 404 = passou da última página; 403/429 = portal barrou. Nenhum dos dois é "zero anúncios".
    const r = amostrasDaPagina(p.alvo, { blocos: p.blocos, cartoes: p.cartoes });
    lidos += r.lidos;
    if (!r.lidos) semItens++;
    for (const [k, v] of Object.entries(r.descartadas)) descartadas[k] = (descartadas[k] || 0) + v;
    amostras.push(...r.amostras);
  }
  // Gravar falhar não pode parar a fila: a próxima fatia ainda é pedida, e o erro vai no rastro com o nome dele
  // (1ª rodada em produção, 09/12: um 23505 no gravar abortava a coleta inteira antes do PEDIR).
  let gravado = { validas: 0, novas: 0, renovadas: 0 };
  if (amostras.length) {
    try { gravado = await rpc('indice_coleta_gravar', { p_amostras: amostras }); }
    catch (e) { console.error('[indice-coleta] gravar falhou:', e.message); gravado = { erro: String(e.message).slice(0, 300), amostras_perdidas: amostras.length }; }
  }
  // 2) PEDIR a próxima fatia da volta.
  const alvos = alvosDaVolta(await cidadesDaColeta());
  const fatia = fatiaDaHora(alvos, PAGINAS_POR_HORA);
  const pedidos = fatia.length ? await rpc('indice_coleta_pedir', { p_alvos: fatia }) : 0;
  // Página 200 sem nenhum anúncio legível é o sinal de que o portal mudou o HTML (o parser não acha mais a lista) —
  // vai para o rastro com nome próprio, para não ler como "a cidade não tem oferta".
  return { paginas: paginas.length, perdidos: lido?.perdidos || 0, por_status: porStatus, paginas_200_sem_itens: semItens,
    anuncios_lidos: lidos, amostras: amostras.length, descartadas, gravado, pedidos, volta: alvos.length };
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) { res.status(401).json({ error: 'Não autorizado' }); return; }
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) { res.status(500).json({ error: 'Config ausente' }); return; }
  try {
    const lidas = await rpc('indice_prova_ler');
    const pedidos = await rpc('indice_prova_pedir', { p_lim: Math.min(100, Math.max(1, Number(req.query?.lote) || 50)) });
    // Carimbo para o health-check saber que a conferência roda (falhar aqui não derruba a rodada, mas fica no log).
    await rpc('registrar_heartbeat', { p_chave: 'indice_prova', p_detalhe: JSON.stringify({ lidas, pedidos }) })
      .catch((e) => console.error('[indice-prova] heartbeat não gravado:', e.message));
    console.log('[indice-prova]', JSON.stringify({ lidas, pedidos }));
    // A coleta tem rastro e carimbo próprios: falhar nela não esconde a conferência (que já rodou) nem vice-versa.
    let coleta;
    try {
      coleta = await coletaDireta();
      await rpc('registrar_heartbeat', { p_chave: 'indice_coleta', p_detalhe: JSON.stringify(coleta) })
        .catch((e) => console.error('[indice-coleta] heartbeat não gravado:', e.message));
      console.log('[indice-coleta]', JSON.stringify(coleta));
    } catch (e) {
      console.error('[indice-coleta] falhou:', e.message);
      coleta = { ok: false, erro: e.message };
    }
    res.status(200).json({ ok: true, lidas, pedidos, coleta });
  } catch (e) {
    console.error('[indice-prova] falhou:', e.message);
    res.status(500).json({ ok: false, error: e.message });
  }
}
