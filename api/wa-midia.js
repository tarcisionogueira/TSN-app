/**
 * GET /api/wa-midia?id=<wa_mensagens.id> — a EQUIPE vê, na conversa, a foto, a figurinha, o vídeo ou o documento que a pessoa mandou, e
 * ouve o áudio (24/12, dono). Só equipe, e quem não é admin só abre mídia de conversa que ele mesmo enxerga (a RLS de `chamados` decide,
 * com o token da pessoa). Devolve o arquivo; acima de 4 MB (limite de resposta da Vercel), { url } temporária. Falha diz o motivo.
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { getUser } from './_auth.js';
import { especieDaMidia, abrirMidia, linkTemporario } from './_wa-midia.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const ROLES_STAFF = ['admin', 'analista', 'advogado', 'consultor'];

async function ler(path, token = SVC) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: SVC, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}`);
  return r.json();
}

export default async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ error: 'Método não permitido' }); return; }
  if (!SB || !SVC) { res.status(500).json({ error: 'Supabase não configurado' }); return; }
  const user = await getUser(req);
  if (!user) { res.status(401).json({ error: 'Não autenticado' }); return; }
  const id = String(req.query?.id || '').trim();
  if (!/^\d{1,18}$/.test(id)) { res.status(400).json({ error: 'id inválido' }); return; }
  try {
    const [perfil] = await ler(`perfis?id=eq.${user.id}&select=role`);
    if (!perfil || !ROLES_STAFF.includes(perfil.role)) { res.status(403).json({ error: 'Apenas equipe' }); return; }
    const [m] = await ler(`wa_mensagens?id=eq.${id}&select=id,telefone,tipo,midia,midia_proposta`);
    if (!m || !especieDaMidia(m.tipo)) { res.status(404).json({ error: 'Mensagem sem arquivo' }); return; }
    if (perfil.role !== 'admin') {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const [c] = await ler(`wa_conversas?telefone=eq.${encodeURIComponent(m.telefone)}&select=chamado_id`);
      const ve = c?.chamado_id && token ? await ler(`chamados?id=eq.${c.chamado_id}&select=id`, token) : [];
      if (!ve.length) { res.status(403).json({ error: 'Esta conversa não está com você' }); return; }
    }
    if (!m.midia?.id && !m.midia?.arquivo) { res.status(404).json({ error: 'Este arquivo chegou antes de o sistema guardar as imagens' }); return; }
    const { bytes, mime } = await abrirMidia(m);
    if (bytes.length > 4 * 1024 * 1024) {
      if (!m.midia.arquivo) throw new Error('arquivo grande demais para abrir aqui');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ url: await linkTemporario(m.midia.arquivo) });
      return;
    }
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (mime === 'application/octet-stream') res.setHeader('Content-Disposition', 'attachment');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.status(200).send(bytes);
  } catch (e) {
    const motivo = String(e?.message || e).slice(0, 200);
    console.error(`[wa-midia] ${id}:`, motivo);
    res.status(502).json({ error: /graph|meta|mídia HTTP|HTTP 4\d\d/i.test(motivo) ? 'O WhatsApp não tem mais este arquivo' : `Não consegui abrir: ${motivo}` });
  }
}
