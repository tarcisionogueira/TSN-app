/**
 * /api/conciliacao-sync-cron — importa o extrato do Banco Inter e dá baixa no honorário pago por Pix estático.
 *
 * O QUE MUDOU (22/12, dono + arena): conciliação, classificação de lançamentos, DRE e envio ao contador passaram para
 * a HOLDING (regra_negocio `financeiro.conciliacao_e_contabilidade_na_holding`). Este cron deixou de importar Mercado
 * Pago e Asaas, de classificar (9.9), de reler o histórico do MP e de lançar mídia e taxa de gateway — tudo isso era
 * matéria-prima da DRE. Ficou SÓ o que é do app:
 *   1. o extrato do Banco Inter (janela de 45 dias, idempotente por banco+chave_origem), porque
 *   2. `honorario_pix_conciliar()` procura nele o crédito Pix de cada pedido de honorário e dá a baixa + recibo.
 * Sem isto, quem pagou honorário por Pix estático continuaria aparecendo como devedor, sem erro nenhum.
 *
 * Carimbo `inter_extrato` em sistema_heartbeat SÓ quando a leitura do Inter veio completa; o health-check cobra > 36 h.
 * O path continua o mesmo (vercel.json, 08h25 UTC): não gasta vaga nova no teto de 100 crons.
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import { isCronAuthorized } from './_auth.js';
import { linhasDeRastro } from './_pix-rastro.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
const DIAS = Number(process.env.CONCILIACAO_SYNC_DIAS || 45);
const INTER = 'Banco Inter';

const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...opts,
  headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
});

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) { res.status(401).json({ error: 'não autorizado' }); return; }
  if (!SUPABASE_URL || !SERVICE_KEY) { res.status(500).json({ error: 'Supabase não configurado' }); return; }

  // Primeira rodada da rastreabilidade do Pix (23/12): lê 190 dias; depois, a janela normal. A conciliação segue só nos DIAS.
  const jaTem = await sb('pix_rastro?fonte=eq.inter_extrato&select=chave&limit=1').then((x) => (x.ok ? x.json() : null))
    .catch((e) => { console.error('[conciliacao-sync] pix_rastro', e?.message); return null; });
  const janela = jaTem && !jaTem.length ? Math.max(DIAS, 190) : DIAS;
  const corte = new Date(Date.now() - DIAS * 86400000).toISOString().slice(0, 10);

  // O extrato é lido pela rota interna (a mesma das telas de dinheiro), que aceita o CRON_SECRET.
  const r = await fetch(`${BASE}/api/financeiro-extrato?dias=${janela}&lista=completa`, {
    headers: { 'x-cron-secret': process.env.CRON_SECRET || '' },
  });
  if (!r.ok) {
    const det = await r.text().catch(() => '');
    console.error('[conciliacao-sync] extrato', r.status, det.slice(0, 200));
    res.status(502).json({ error: 'Falha ao ler o extrato das contas', status: r.status });
    return;
  }
  const ext = await r.json();
  // O Inter só conta como lido se a rota o leu (credencial presente) e não o marcou como incompleto.
  const interLido = (ext.contas || []).some((c) => c.banco === INTER) && !(ext.bancos_incompletos || []).includes(INTER);
  const linhas = (ext.lancamentos || [])
    .filter((l) => l.banco === INTER && l.data && l.id && l.data >= corte)
    .map((l) => ({
      banco: l.banco, chave_origem: l.id, data: l.data, descricao: l.descricao || '',
      direcao: l.direcao, valor_bruto: l.bruto, valor_liquido: l.liquido, taxa: l.taxa,
      metodo: l.metodo, classificado_por: 'pendente', bruto_json: l.extra || null,
    }));

  if (linhas.length) {
    const up = await sb('conciliacao_lancamento?on_conflict=banco,chave_origem', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(linhas),
    });
    if (!up.ok) {
      const det = await up.text().catch(() => '');
      console.error('[conciliacao-sync] upsert', up.status, det.slice(0, 300));
      res.status(502).json({ error: 'Falha ao gravar o extrato do Inter' });
      return;
    }
  }

  if (interLido) {
    const hb = await sb('sistema_heartbeat?on_conflict=chave', {
      method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ chave: 'inter_extrato', ultimo_em: new Date().toISOString(), detalhe: `${linhas.length} lançamento(s) lidos em ${DIAS} dias` }),
    });
    if (!hb.ok) console.error('[conciliacao-sync] carimbo do Inter', hb.status);
  } else {
    console.error('[conciliacao-sync] Inter não lido por inteiro', JSON.stringify({ incompletos: ext.bancos_incompletos, avisos: ext.avisos }));
  }

  // RASTREABILIDADE (23/12, dono): pagador, recebedor e E2E de cada Pix do Inter. Falha aqui não segura a baixa do honorário.
  let pixRastro = null;
  try {
    const rastro = linhasDeRastro((ext.lancamentos || []).filter((l) => l.banco === INTER));
    if (rastro.length) {
      const g = await sb('pix_rastro?on_conflict=chave', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rastro),
      });
      if (!g.ok) throw new Error(`HTTP ${g.status}: ${(await g.text().catch(() => '')).slice(0, 200)}`);
    }
    pixRastro = { gravados: rastro.length, sem_e2e: rastro.filter((x) => !x.e2e).length, sem_nome: rastro.filter((x) => !x.pagador_nome || !x.recebedor_nome).length };
  } catch (e) { console.error('[conciliacao-sync] pix_rastro', e?.message); pixRastro = { erro: String(e?.message || e).slice(0, 200) }; }

  // HONORÁRIO POR PIX ESTÁTICO (11/12, dono): com o extrato do Inter recém-importado, baixa o pedido que tem UM
  // crédito Pix com o valor exato. Falha aqui fica no log e no retorno.
  let pixHonorario = null;
  try {
    const ph = await sb('rpc/honorario_pix_conciliar', { method: 'POST', body: '{}' });
    if (!ph.ok) console.error('[conciliacao-sync] honorario_pix', ph.status, (await ph.text().catch(() => '')).slice(0, 200));
    else {
      pixHonorario = await ph.json();
      // Pedido que a baixa automática não resolve (ambíguo ou erro) precisa de gente: avisa o dono (bug bounty 11/12).
      if ((pixHonorario?.para_conferir || []).length) {
        try {
          const { alertarErro } = await import('./_error-alert.js');
          await alertarErro({ rota: 'conciliacao/honorario-pix', erro: `Pix estático de honorário para conferir à mão: ${pixHonorario.para_conferir.map((x) => `${x.arrematacao_id} R$ ${x.valor} — ${x.observacao}`).join(' | ')}`, extra: { para_conferir: pixHonorario.para_conferir } });
        } catch (e) { console.error('[conciliacao-sync] alerta do Pix de honorário', e?.message); }
      }
      for (const b of pixHonorario?.baixados || []) {
        try {
          const pr = await sb(`arrematacoes?id=eq.${b.arrematacao_id}&select=honorarios_status`);
          const [pos] = pr.ok ? await pr.json() : [];
          if (pos?.honorarios_status === 'pago') {
            const { enviarReciboHonorario } = await import('./_honorario-recibo.js');
            await enviarReciboHonorario(b.arrematacao_id);
          }
        } catch (e) { console.error('[conciliacao-sync] recibo do honorário', b.arrematacao_id, e?.message); }
      }
    }
  } catch (e) { console.error('[conciliacao-sync] honorario_pix erro', e?.message); }

  const saida = { ok: true, inter_lido: interLido, inter_lancamentos: linhas.length, pixRastro, pixHonorario, avisos: ext.avisos };
  console.log('[conciliacao-sync]', JSON.stringify(saida));
  res.status(200).json(saida);
}
