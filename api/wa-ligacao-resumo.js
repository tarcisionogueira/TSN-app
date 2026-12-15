/**
 * /api/wa-ligacao-resumo — transcreve e resume ligações gravadas (15/12). Separada de wa-ligacao.js porque leva minutos.
 * POST { id }        quem ligou, logo depois de o áudio subir
 * GET  (cron)        as que ficaram para trás (acionada pelo whatsapp-responder; não há vaga para outro cron na Vercel)
 * GET  ?acao=medir[&formato=iphone]   (cron) passa uma ligação SINTÉTICA pela mesma transcrição e devolve consumo e tempo
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { getUser, isCronAuthorized } from './_auth.js';
import { processarGravacao, gravacoesDevidas, transcreverLigacao, resumirLigacao, caminhoGravacao, enderecoDeEnvio, baixarGravacao, apagarGravacao } from './_wa-ligacao-resumo.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AMOSTRA = 'https://www.bidprobrasil.com.br/testes/ligacao-sintetica';

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method, headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

// `iphone`: a mesma conversa em mp4/AAC fragmentado, o formato que o iPhone grava.
async function medir(iphone) {
  const mime = iphone ? 'audio/mp4' : 'audio/webm';
  const a = await fetch(`${AMOSTRA}.${iphone ? 'm4a' : 'webm'}`, { signal: AbortSignal.timeout(20000) });
  if (!a.ok) throw new Error(`amostra HTTP ${a.status}`);
  const amostra = Buffer.from(await a.arrayBuffer());
  // O mesmo caminho da ligação de verdade: envia, baixa, apaga e confirma que sumiu.
  // Nome novo a cada vez: repetido, o download poderia vir de cópia em cache de uma medição anterior.
  const path = caminhoGravacao(`teste-${Date.now()}`, mime);
  const up = await fetch(await enderecoDeEnvio(path), { method: 'PUT', headers: { 'Content-Type': mime, 'Cache-Control': 'no-store' }, body: amostra, signal: AbortSignal.timeout(20000) });
  if (!up.ok) throw new Error(`envio da amostra HTTP ${up.status} ${(await up.text().catch(() => '')).slice(0, 120)}`);
  const bytes = await baixarGravacao(path);
  await apagarGravacao(path);
  // A exclusão é imediata no armazenamento, mas a rede do Storage ainda entrega a cópia por um tempo: mede quanto.
  const t = Date.now();
  let apagado = null;
  while (!apagado && Date.now() - t < 120000) {
    apagado = await baixarGravacao(path).then(() => null, (e) => (e.naoExiste ? `sim, sumiu em ${Math.round((Date.now() - t) / 1000)} s` : `incerto: ${e.message}`));
    if (!apagado) await new Promise((r) => setTimeout(r, 10000));
  }
  apagado ||= 'NÃO: ainda baixa depois de 120 s';
  const uso = {};
  const t0 = Date.now();
  const transcricao = await transcreverLigacao(bytes, mime, uso);
  const t1 = Date.now();
  const resumo = await resumirLigacao(transcricao);
  return { mime, bytes: bytes.length, igual: bytes.equals(amostra), apagado, uso, ms_transcricao: t1 - t0, ms_resumo: Date.now() - t1, transcricao, resumo };
}

export default async function handler(req, res) {
  if (!SB || !SVC) { res.status(500).json({ error: 'Supabase não configurado' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  const cron = isCronAuthorized(req);
  try {
    if (cron) {
      if (req.query?.acao === 'medir') { res.status(200).json(await medir(req.query?.formato === 'iphone')); return; }
      const fim = Date.now() + 20000; // cada uma pode levar ~4 min: começa outra só se a anterior foi rápida
      const feitas = [];
      for (const l of await gravacoesDevidas(sb)) {
        if (Date.now() > fim) break;
        feitas.push(await processarGravacao(sb, l.id));
      }
      res.status(200).json({ ok: true, feitas });
      return;
    }
    if (req.method !== 'POST') { res.status(405).json({ error: 'Método não permitido' }); return; }
    const user = await getUser(req);
    if (!user) { res.status(401).json({ error: 'Não autenticado' }); return; }
    const id = String(req.body?.id || '');
    if (!UUID.test(id)) { res.status(400).json({ error: 'id inválido' }); return; }
    const pronta = await sb('PATCH', `wa_ligacoes?id=eq.${id}&iniciada_por=eq.${user.id}&gravacao_status=eq.enviando&select=id`,
      { gravacao_status: 'pendente', gravacao_em: new Date().toISOString() }, 'return=representation');
    if (!pronta?.length) { res.status(404).json({ error: 'Gravação não encontrada' }); return; }
    res.status(200).json({ ok: true, status: await processarGravacao(sb, id) });
  } catch (e) {
    console.error('[wa-ligacao-resumo]', e?.message || e);
    res.status(502).json({ error: cron ? String(e?.message || e).slice(0, 250) : 'A transcrição falhou agora. O sistema tenta de novo sozinho.' });
  }
}
