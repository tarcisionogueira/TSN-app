export const config = { runtime: 'nodejs', maxDuration: 300 };
/**
 * /api/relatorio-fila-cron — RELATÓRIO SEM CLIQUE (30/11, pedido do dono: "trabalhar sem o PC ligado").
 *
 * Consome `relatorio_pedidos` (um por execução, a cada 5 min): mercadológico, documental ou os dois, para um lote do
 * acervo, gravado em nome de `para_user_id`. NÃO consome cota de ninguém: gerar-analise e gerar-documental pulam a
 * cota quando autenticados pelo CRON_SECRET (conferido em 04/12, #558 — este comentário dizia o contrário).
 * Chama os MESMOS geradores da tela (/api/gerar-analise e /api/gerar-documental) com o CRON_SECRET, que nunca sai do
 * servidor: quem pede (uma sessão do Claude na nuvem, o celular) só escreve uma linha na fila.
 *
 * O formulário enviado ao gerador é o mesmo que a tela montaria ao abrir o lote (src/lib/viabilidade-vazio.js —
 * `sementeDoLote` espelha o `sementeDoImovel` da Analise.jsx; métricas e teto pelas mesmas funções de cálculo).
 *
 * Só carimba 'concluido' com PROVA: a linha do relatório tem de existir com status 'concluida' depois da chamada.
 * Resposta 200 sem relatório gravado é falha (forma nº 1 do CLAUDE.md), não sucesso.
 */
import { isCronAuthorized } from './_auth.js';
import { entregarRelatorioWa } from './_relatorio-wa.js';
import { entregarFilaEquipe } from './_wa-envio-equipe.js';
import { sementeDoLote } from '../src/lib/viabilidade-vazio.js';
import { relatorioSemMudanca } from './_nada-mudou.js';
import { calcularMetricasCenario, calcularTetoLance } from '../src/utils/calculos.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const CRON_SECRET = process.env.CRON_SECRET;
const BASE = (process.env.APP_BASE_URL || 'https://bidprobrasil.com.br').replace('://bidprobrasil.com.br', '://www.bidprobrasil.com.br');

const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...opts, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
});

async function lerLinha(path) {
  const r = await sb(path);
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}`);
  return (await r.json())[0] || null;
}

// O relatório existe e está concluído, gerado DEPOIS do início deste pedido?
async function provar(tabela, imovelId, userId, desde) {
  const row = await lerLinha(`${tabela}?imovel_id=eq.${imovelId}&user_id=eq.${userId}&select=status,updated_at&limit=1`);
  return !!row && row.status === 'concluida' && Date.parse(row.updated_at) >= Date.parse(desde) - 5000;
}

async function chamar(endpoint, corpo) {
  const r = await fetch(`${BASE}/api/${endpoint}`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET }, body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(285000) });
  const j = await r.json().catch(() => null);
  return { http: r.status, erro: j?.error || null };
}

function entradaMercado(row) {
  const d = sementeDoLote(row);
  const aVista = !!d.somenteAVista;
  const META = d.objetivoCompra === 'uso_proprio' ? 0 : 30;   // mesma régua da tela (Analise.jsx)
  return {
    mercadoInputs: { endereco: d.endereco || d.cidade, tipoImovel: d.tipo, areaM2: d.areaM2, areaTerrenoM2: d.areaTerrenoM2 || 0,
      cidade: d.cidade, estado: d.estado, nomeCondominio: row.nomecondominio || '' },
    parecerInputs: { d, metricas: calcularMetricasCenario(d, d.valorArrematacao || 0, aVista),
      teto: calcularTetoLance(d, aVista, META, d.valorMercado || 0), cenario: aVista ? 'À Vista' : 'Alavancado', cenarioEscolhido: null },
  };
}

// #653 (14/12): o pedido que estoura o tempo na ÚLTIMA tentativa vira `falha` dentro da RPC relatorio_pedido_pegar, sem
// passar pelo catch do handler — e quem pediu pelo WhatsApp ficava sem a cota de volta e sem resposta. Aqui o desfecho
// é dado: reivindica a linha (entrega_erro nulo → marcado) ANTES de estornar, para não devolver a cota duas vezes.
async function entregarFalhasPorTempo() {
  const r = await sb('relatorio_pedidos?status=eq.falha&wa_telefone=not.is.null&entregue_em=is.null&entrega_erro=is.null&select=id&order=id.asc&limit=5');
  if (!r.ok) { console.error('[relatorio-fila] falhas por tempo ilegíveis HTTP', r.status); return null; }
  let n = 0;
  for (const { id } of await r.json().catch(() => [])) {
    const c = await sb(`relatorio_pedidos?id=eq.${id}&entrega_erro=is.null`, { method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ entrega_erro: 'falha por tempo: devolvendo a cota' }) });
    const [p] = c.ok ? await c.json().catch(() => []) : [];
    if (!p) continue;   // outra rodada pegou
    await entregarRelatorioWa(p, 'falha');
    n++;
  }
  return n || null;
}

/**
 * Carona (16/12): a Vercel está no teto de 100 crons. A cada 15 min esta rotina dispara o coletor de transcrições
 * do Google Meet (api/meet-transcricoes-cron). Só espera o aceite; a coleta segue do lado de lá.
 */
async function dispararTranscricoesMeet() {
  if (new Date().getUTCMinutes() % 15 >= 5) return;
  try {
    const r = await fetch(`${BASE}/api/meet-transcricoes-cron`, { headers: { 'x-cron-secret': CRON_SECRET }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) console.error('[relatorio-fila] coletor do Meet respondeu', r.status);
  } catch (e) {
    console.warn('[relatorio-fila] coletor do Meet disparado sem resposta em 4 s:', e?.message || e);
  }
}

/**
 * LEITURA DOS DOCUMENTOS sem clique (23/12): até 3 pedidos de `leitura_pedidos` por rodada. Só espera o aceite; quem lê
 * e grava o desfecho é /api/ler-documentos.
 */
async function dispararLeituras() {
  const r = await sb('leitura_pedidos?status=eq.pendente&select=id,imovel_id,modelo&order=id.asc&limit=3');
  if (!r.ok) { console.error('[relatorio-fila] fila de leitura ilegível HTTP', r.status); return; }
  const pendentes = await r.json();
  await Promise.all(pendentes.map(async (p) => {
    const c = await sb(`leitura_pedidos?id=eq.${p.id}&status=eq.pendente`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ status: 'processando' }) });
    if (!c.ok || !(await c.json()).length) return;
    await fetch(`${BASE}/api/ler-documentos`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
      body: JSON.stringify({ imovelId: p.imovel_id, modelo: p.modelo, pedidoId: p.id }), signal: AbortSignal.timeout(5000) })
      .catch((e) => { if (e?.name !== 'TimeoutError') console.error('[relatorio-fila] leitura não disparou', p.id, e?.message || e); });
  }));
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) { res.status(401).json({ error: 'não autorizado' }); return; }
  if (!SUPABASE_URL || !SERVICE_KEY || !CRON_SECRET) { res.status(500).json({ error: 'env ausente' }); return; }
  await dispararTranscricoesMeet();
  // 16/12: fila de mensagens da EQUIPE pelo WhatsApp (wa_envio_equipe). Vai na carona deste cron (limite de 100 crons
  // da Vercel). Falha aqui não pode travar a fila de relatórios: loga o motivo e segue.
  try { const env = await entregarFilaEquipe(); if (env.length) console.log('[relatorio-fila] envios da equipe:', JSON.stringify(env)); }
  catch (e) { console.error('[relatorio-fila] fila de envio da equipe ilegível:', e?.message || e); }
  try { await dispararLeituras(); } catch (e) { console.error('[relatorio-fila] fila de leitura:', e?.message || e); }
  const rp = await sb('rpc/relatorio_pedido_pegar', { method: 'POST', body: '{}' });
  if (!rp.ok) { res.status(500).json({ error: `fila ilegível HTTP ${rp.status}` }); return; }
  const [pedido] = await rp.json();
  const timeouts = await entregarFalhasPorTempo();
  if (!pedido) { res.status(200).json({ ok: true, fila: 'vazia', ...(timeouts ? { timeouts } : {}) }); return; }

  const desfecho = async (status, campos) => {
    const r = await sb(`relatorio_pedidos?id=eq.${pedido.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ status, concluido_em: new Date().toISOString(), ...campos }) });
    if (!r.ok || !(await r.json().catch(() => [])).length) console.error('[relatorio-fila] desfecho não gravou', pedido.id, r.status);
  };

  const resultado = {};
  try {
    const row = await lerLinha(`imoveis_leilao?id=eq.${pedido.imovel_id}&select=id,titulo,tipo,endereco,cidade,estado,area_m2,valor_minimo,valor_minimo_2,valor_avaliacao,data_leilao,data_leilao_2,modalidade,leiloeiro,ocupacao,forma_pagamento,doc_fatos,nomecondominio,fonte&limit=1`);
    if (!row) throw new Error('lote não está no acervo');
    const meta = { imovelId: row.id, paraUserId: pedido.para_user_id, titulo: row.titulo || 'Imóvel', cidade: row.cidade, estado: row.estado,
      imovel: { id: row.id, titulo: row.titulo, cidade: row.cidade, estado: row.estado, tipo: row.tipo, fonte: row.fonte,
        valorMinimo: Number(row.valor_minimo) || 0, valorAvaliacao: Number(row.valor_avaliacao) || 0, dataLeilao: row.data_leilao,
        modalidade: row.modalidade, leiloeiro: row.leiloeiro } };
    const inicio = new Date().toISOString();
    // 04/12 (#558): parte JÁ PROVADA desde a criação do pedido não é refeita. No 'ambos' as duas gerações em
    // sequência podem passar do maxDuration; a função morre no meio, a RPC devolve o pedido 15 min depois e,
    // sem isto, cada tentativa refazia o mercadológico (IA paga) e morria de novo no mesmo ponto.
    const jaFeito = async (tabela) => provar(tabela, row.id, pedido.para_user_id, pedido.criado_em).catch(() => false);
    if ((pedido.tipo === 'mercado' || pedido.tipo === 'ambos') && await jaFeito('analises_mercado')) {
      resultado.mercado = { gravado: true, reaproveitado: true };
    } else if (pedido.tipo === 'mercado' || pedido.tipo === 'ambos') {
      // Já pesquisado sem resultado e sem nada novo (26/12): devolve o que existe, sem pagar a IA de novo.
      const entrada = entradaMercado(row);
      const pronto = await relatorioSemMudanca(sb, { tabela: 'analises_mercado', ownerId: pedido.para_user_id, imovelId: row.id, ...entrada });
      const repetido = pronto?.result?.mercadoVazio === true;
      const r = repetido ? { reaproveitado: true, semNovidadeDesde: pronto.em } : await chamar('gerar-analise', { ...meta, ...entrada });
      resultado.mercado = { ...r, gravado: repetido || await provar('analises_mercado', row.id, pedido.para_user_id, inicio) };
      if (!resultado.mercado.gravado) throw new Error(`mercadológico não gravou (HTTP ${r.http}${r.erro ? `: ${r.erro}` : ''})`);
    }
    if ((pedido.tipo === 'documental' || pedido.tipo === 'ambos') && await jaFeito('analises_documental')) {
      resultado.documental = { gravado: true, reaproveitado: true };
    } else if (pedido.tipo === 'documental' || pedido.tipo === 'ambos') {
      const r = await chamar('gerar-documental', meta);
      resultado.documental = { ...r, gravado: await provar('analises_documental', row.id, pedido.para_user_id, inicio) };
      if (!resultado.documental.gravado) throw new Error(`documental não gravou (HTTP ${r.http}${r.erro ? `: ${r.erro}` : ''})`);
    }
    await desfecho('concluido', { resultado, erro: null });
    // Pedido do WhatsApp (12/12): o resultado volta para a conversa.
    const entrega = await entregarRelatorioWa(pedido, 'concluido');
    res.status(200).json({ ok: true, pedido: pedido.id, resultado, ...(entrega ? { entrega } : {}) });
  } catch (e) {
    const msg = String(e?.message || e).slice(0, 500);
    console.error('[relatorio-fila]', pedido.id, msg);
    // Até 3 tentativas (a RPC não devolve o pedido depois disso): volta a 'pendente' enquanto houver tentativa.
    await desfecho(pedido.tentativas >= 3 ? 'falha' : 'pendente', { resultado, erro: msg, ...(pedido.tentativas >= 3 ? {} : { concluido_em: null }) });
    // Mesma porta da falha por tempo (reivindica antes de estornar): uma cota nunca volta duas vezes.
    if (pedido.tentativas >= 3) await entregarFalhasPorTempo();
    res.status(200).json({ ok: false, pedido: pedido.id, erro: msg });
  }
}
