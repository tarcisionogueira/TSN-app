/**
 * POST /api/atendimento-whatsapp — a EQUIPE responde, na tela de Atendimento, um chamado que veio
 * do WhatsApp; a mensagem sai pelo WhatsApp (Evolution ou Cloud API, o canal ativo).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * Corpo: { chamado_id, mensagem_id } — a mensagem JÁ foi gravada em `chamados_mensagens` pela
 * tela (mesmo fluxo das outras respostas). Aqui só se ENTREGA e se registra a prova:
 *  - envia o texto pelo canal ativo;
 *  - grava em `wa_mensagens` como 'equipe' COM `chamado_msg_id` (o gatilho de espelho pula essa
 *    linha — a mensagem já está no chamado, espelhar duplicaria);
 *  - pausa a IA nessa conversa por 12 h (humano assumiu) — mas se a pessoa escrever e ninguém responder em 30 min,
 *    o whatsapp-responder.js devolve a conversa à IA (ESPERA_HUMANO_MS).
 *  - fora da janela de 24 h (API oficial): 409 `fora_janela`, sem tentar.
 *  - { chamado_id, acao: 'devolver_ia' } (23/12): devolve a conversa à IA, que continua a triagem na hora.
 * Falhou o envio → 502 com o motivo do provedor; a tela avisa que a mensagem ficou só no chamado.
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { getUser } from './_auth.js';
import { entregarMensagemEquipe } from './_wa-envio-equipe.js';
import { devolverParaIa } from './whatsapp-responder.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const ROLES_STAFF = ['admin', 'analista', 'advogado', 'consultor'];

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'Método não permitido' }); return; }
  if (!SB || !SVC) { res.status(500).json({ error: 'Supabase não configurado' }); return; }

  const user = await getUser(req);
  if (!user) { res.status(401).json({ error: 'Não autenticado' }); return; }
  try {
    const [perfil] = (await sb('GET', `perfis?id=eq.${user.id}&select=role`)) || [];
    if (!perfil || !ROLES_STAFF.includes(perfil.role)) { res.status(403).json({ error: 'Apenas equipe' }); return; }

    const { chamado_id: chamadoId, mensagem_id: mensagemId, acao } = req.body || {};
    if (acao === 'devolver_ia') {
      if (!/^[0-9a-f-]{36}$/i.test(String(chamadoId || ''))) { res.status(400).json({ error: 'chamado_id obrigatório' }); return; }
      // Quem pode devolver é quem enxerga o chamado: a regra (`atendente_ve_chamado`) roda no banco com a sessão da pessoa.
      const v = await fetch(`${SB}/rest/v1/rpc/wa_situacao_do_chamado`, {
        method: 'POST', headers: { apikey: SVC, Authorization: req.headers.authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_chamado: chamadoId }), signal: AbortSignal.timeout(8000),
      });
      if (!v.ok) throw new Error(`permissão do chamado não conferida (${v.status})`);
      if (!(await v.json())) { res.status(403).json({ error: 'Sem permissão sobre este chamado' }); return; }
      const d = await devolverParaIa(chamadoId);
      if (!d.ok) { res.status(d.http || 502).json({ error: d.erro }); return; }
      res.status(200).json(d); return;
    }
    if (!chamadoId || !mensagemId) { res.status(400).json({ error: 'chamado_id e mensagem_id obrigatórios' }); return; }
    // A entrega mora em _wa-envio-equipe.js (16/12): a fila da equipe usa a MESMA porta, com as mesmas garantias.
    const r = await entregarMensagemEquipe({ chamadoId, mensagemId });
    if (!r.ok) { res.status(r.http || 502).json({ error: r.erro, ...(r.codigo === 'fora_janela' ? { codigo: 'fora_janela' } : {}) }); return; }
    res.status(200).json({ ok: true, wamid: r.wamid, ...(r.repetido ? { repetido: true } : {}) });
  } catch (e) {
    console.error('[atend-wa]', e?.message || e);
    res.status(502).json({ error: String(e?.message || e).slice(0, 200) });
  }
}
