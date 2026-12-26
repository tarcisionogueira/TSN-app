/**
 * POST /api/wa-audio?id=<wa_mensagens.id> — TRANSCREVE DE NOVO (12/12, dono: "prefiro a transcrição"): baixa o
 * original e pede a transcrição outra vez; com fala, grava `[áudio] <texto>` (o gatilho espelha no chamado).
 * GET /api/wa-audio?id=<wa_mensagens.id> — a EQUIPE ouve, no painel de Atendimento, o áudio que a pessoa mandou
 * pelo WhatsApp (12/12, dono: "continua igual sem poder ler a transcrição ou ouvir").
 * ════════════════════════════════════════════════════════════════════════════════════
 * Só equipe (mesmos papéis de /api/atendimento-whatsapp). Lê o arquivo guardado no bucket privado; áudio anterior a
 * 12/12 (ou que não foi guardado) é baixado da Meta/Evolution na hora e guardado, para não depender da mídia da Meta,
 * que expira. Falha diz o motivo (nunca devolve áudio vazio como se fosse o áudio).
 *
 * POST com o CRON_SECRET (26/12): a sessão retranscreve pelo cron-manual.yml o áudio que falhou sem crédito e já saiu das 24 h do
 * responder. O registro do GitHub é PÚBLICO: por esse caminho a resposta nunca traz a fala nem o motivo detalhado.
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { getUser, isCronAuthorized } from './_auth.js';
import { motivoLegivel } from './_credito-gemini.js';
import { baixarMidia, guardarAudio, ehAudio, transcreverBytes, textoDoAudio, AUDIO_SEM_FALA } from './_wa-audio.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const ROLES_STAFF = ['admin', 'analista', 'advogado', 'consultor'];
const H = () => ({ apikey: SVC, Authorization: `Bearer ${SVC}` });

async function ler(path) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: H(), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
  return r.json();
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') { res.status(405).json({ error: 'Método não permitido' }); return; }
  if (!SB || !SVC) { res.status(500).json({ error: 'Supabase não configurado' }); return; }
  const viaCron = req.method === 'POST' && isCronAuthorized(req);
  const user = viaCron ? null : await getUser(req);
  if (!viaCron && !user) { res.status(401).json({ error: 'Não autenticado' }); return; }
  const id = String(req.query?.id || '').trim();
  if (!/^\d{1,18}$/.test(id)) { res.status(400).json({ error: 'id inválido' }); return; }
  try {
    if (!viaCron) {
      const [perfil] = await ler(`perfis?id=eq.${user.id}&select=role`);
      if (!perfil || !ROLES_STAFF.includes(perfil.role)) { res.status(403).json({ error: 'Apenas equipe' }); return; }
    }
    const [m] = await ler(`wa_mensagens?id=eq.${id}&select=id,tipo,direcao,midia,midia_destino`);
    if (!m || !ehAudio(m.tipo) || !m.midia?.id) { res.status(404).json({ error: 'Áudio não encontrado' }); return; }

    // GET ?motivo=1 (24/12): por que este áudio está sem transcrição, em português. O painel dizia "não encontrou fala" até
    // quando a transcrição nem tinha rodado. Sem falha gravada, `motivo` vem null (ainda na fila).
    if (req.method === 'GET' && String(req.query?.motivo || '') === '1') {
      res.setHeader('Cache-Control', 'no-store');
      const d = String(m.midia_destino || '');
      res.status(200).json({ falhou: /^transcrição falhou/i.test(d), motivo: motivoLegivel(d) || null });
      return;
    }

    let bytes = null, mime = m.midia.mime || 'audio/ogg';
    if (m.midia.arquivo) {
      const r = await fetch(`${SB}/storage/v1/object/documentos/${m.midia.arquivo}`, { headers: H(), signal: AbortSignal.timeout(20000) });
      if (r.ok) bytes = Buffer.from(await r.arrayBuffer());
      else console.warn(`[wa-audio] ${id}: arquivo guardado ilegível (HTTP ${r.status}), tento a Meta`);
    }
    if (!bytes) {
      const b = await baixarMidia(m.midia);
      bytes = b.bytes; mime = m.midia.mime || b.mime;
      const arquivo = await guardarAudio(m.id, bytes, mime)
        .catch((e) => { console.warn(`[wa-audio] ${id}: não guardei o áudio:`, e?.message || e); return null; });
      if (arquivo) {
        const up = await fetch(`${SB}/rest/v1/wa_mensagens?id=eq.${id}`, {
          method: 'PATCH', headers: { ...H(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({ midia: { ...m.midia, arquivo } }), signal: AbortSignal.timeout(8000),
        });
        if (!up.ok) console.warn(`[wa-audio] ${id}: caminho do áudio não gravado (HTTP ${up.status})`);
      }
    }
    if (!bytes?.length) { res.status(502).json({ error: 'Áudio veio vazio' }); return; }
    if (req.method === 'POST') {
      const texto = textoDoAudio(await transcreverBytes(bytes, mime));
      const campos = texto
        ? { texto, midia_destino: 'transcrito' }
        : { texto: AUDIO_SEM_FALA, midia_destino: 'áudio sem fala compreensível' };
      const up = await fetch(`${SB}/rest/v1/wa_mensagens?id=eq.${id}`, {
        method: 'PATCH', headers: { ...H(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(campos), signal: AbortSignal.timeout(8000),
      });
      if (!up.ok) throw new Error(`transcrição não gravada (HTTP ${up.status})`);
      if (viaCron) { res.status(200).json({ ok: true, com_fala: !!texto }); return; }
      res.status(200).json({ ok: true, texto: texto || null, segundos_aprox: Math.round(bytes.length / 4000), kb: Math.ceil(bytes.length / 1024) });
      return;
    }
    res.setHeader('Content-Type', String(mime).split(';')[0] || 'audio/ogg');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.status(200).send(bytes);
  } catch (e) {
    const motivo = String(e?.message || e).slice(0, 200);
    console.error(`[wa-audio] ${id}:`, motivo);
    if (viaCron) { res.status(502).json({ error: 'falhou; motivo no log da Vercel' }); return; }
    res.status(502).json({ error: /gemini/i.test(motivo) ? `Não consegui transcrever: ${motivoLegivel(motivo)}` : `Não consegui buscar o áudio: ${motivo}` });
  }
}
