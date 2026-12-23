/**
 * GET /api/meet-transcricoes-cron — coleta as transcrições das reuniões do Google Meet (16/12).
 *
 * Disparado a cada 15 min pelo relatorio-fila-cron (carona: a Vercel está no teto de 100 crons).
 * Lê `meet_salas` que já passaram do horário, busca a transcrição na Meet API e grava em
 * `transcricoes_reuniao`. Reunião com o analista também alimenta as lições dos agentes de relatório; a avaliação
 * individual da Assessoria alimenta a IA do WhatsApp (23/12, _reuniao-aprendizado.js), inclusive se o Google falhar na rodada.
 * Heartbeat `meet_transcricoes` (sistema_heartbeat) mostra que a coleta está rodando.
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import { createClient } from '@supabase/supabase-js';
import { isCronAuthorized } from './_auth.js';
import { coletarTranscricoes, completarCoanfitrioes } from './_meet.js';
import { extrairLicoes } from './_licoes-reuniao.js';
import { analisarReunioesPendentes } from './_reuniao-aprendizado.js';
import { gravarDossieDaLigacao, gravarDossieNoPerfil } from './_wa-ligacao-resumo.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method, headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: 'não autorizado' });
  if (!SB || !SVC) return res.status(500).json({ error: 'env ausente' });
  const supabase = createClient(SB, SVC);
  try {
    let erroColeta = null;
    const coleta = await coletarTranscricoes({
      aoTranscrever: async (sala, texto) => {
        if (sala.origem === 'analista' || sala.origem === 'solicitacao') await extrairLicoes(supabase, texto);
      },
    }).catch((e) => { erroColeta = e; return {}; });
    // A análise anda mesmo com o Google fora: transcrição já guardada não espera a próxima coleta dar certo.
    const analise = await analisarReunioesPendentes(sb, { gravarDossie: gravarDossieDaLigacao, gravarNoPerfil: gravarDossieNoPerfil });
    const equipe = await completarCoanfitrioes().catch((e) => { erroColeta ||= e; return {}; });
    if (erroColeta) throw erroColeta;
    const placar = { ...coleta, ...analise, ...equipe };
    const { error } = await supabase.rpc('registrar_heartbeat', { p_chave: 'meet_transcricoes', p_detalhe: JSON.stringify(placar).slice(0, 200) });
    if (error) console.warn('[meet-transcricoes] heartbeat:', error.message);
    return res.status(200).json({ ok: true, ...placar });
  } catch (e) {
    console.error('[meet-transcricoes]', e?.message || e);
    return res.status(500).json({ error: String(e?.message || e).slice(0, 300) });
  }
}
