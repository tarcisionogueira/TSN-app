/**
 * Google Meet com transcrição (16/12, dono: "armazenando a transcrição, a gente consegue entender, aprender e
 * melhorar a nossa operação").
 *
 * - `criarSalaMeet` abre UMA sala por reunião pela Meet REST API (spaces.create) já com a transcrição
 *   automática ligada, e registra em `meet_salas`. Sem credencial Google com escopo do Meet devolve
 *   `{ sala: null, motivo }` e o chamador segue com a sala de antes (Daily / link fixo).
 * - `coletarTranscricoes` (chamado pelo meet-transcricoes-cron) busca, depois da reunião, a transcrição de
 *   cada sala e grava em `transcricoes_reuniao`.
 *
 * Roda no Edge e no Node (só fetch). Toda resposta do Google é conferida: "sem transcrição" só é gravado
 * quando o Google DISSE que não há, nunca porque a leitura falhou.
 */
import { tokenGoogle, temEscopoMeet, registrarErroGoogle } from './_google.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const MEET = 'https://meet.googleapis.com/v2';

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    const e = new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
    e.status = r.status;
    throw e;
  }
  return r.status === 204 ? null : r.json().catch(() => null);
}

async function meet(token, method, path, body) {
  const r = await fetch(`${MEET}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const e = new Error(`Meet ${method} ${path.split('?')[0]}: ${j?.error?.message || r.status}`);
    e.status = r.status;
    throw e;
  }
  return j || {};
}

/**
 * Cria a sala. Devolve { sala: { uri, space, codigo, transcricaoAuto } } ou { sala: null, motivo }.
 * Nunca lança: reunião marcada não pode cair porque o Google falhou — cai na sala de reserva.
 */
export async function criarSalaMeet({ titulo, inicioISO, origem, refId }) {
  let t;
  try { t = await tokenGoogle(); } catch (e) { console.error('[meet] token:', e?.message || e); return { sala: null, motivo: String(e?.message || e) }; }
  if (!t) return { sala: null, motivo: 'Google não conectado' };
  if (!temEscopoMeet(t)) return { sala: null, motivo: 'credencial Google sem permissão do Meet: reconecte em Admin → Conectar Google' };

  const base = { accessType: 'OPEN' }; // quem tem o link entra sem bater na porta (cliente usa Gmail próprio)
  let space; let transcricaoAuto = true;
  try {
    space = await meet(t.token, 'POST', 'spaces', {
      config: { ...base, artifactConfig: { transcriptionConfig: { autoTranscriptionGeneration: 'ON' } } },
    });
  } catch (e) {
    // A transcrição automática depende do plano e da política do Workspace. Se o Google recusar SÓ ela,
    // a sala sai sem — e isso fica registrado (transcricao_auto=false), não escondido.
    console.error('[meet] sala com transcrição automática recusada:', e?.message || e);
    if (e.status === 401 || e.status === 403) await registrarErroGoogle(e.message);
    transcricaoAuto = false;
    try { space = await meet(t.token, 'POST', 'spaces', { config: base }); }
    catch (e2) { console.error('[meet] sala recusada:', e2?.message || e2); return { sala: null, motivo: String(e2?.message || e2) }; }
  }
  if (!space?.name || !space?.meetingUri) return { sala: null, motivo: 'Google respondeu sem a sala' };
  if (transcricaoAuto && space?.config?.artifactConfig?.transcriptionConfig?.autoTranscriptionGeneration !== 'ON') {
    console.warn('[meet] Google criou a sala sem confirmar a transcrição automática', space.name);
    transcricaoAuto = false;
  }
  try {
    await sb('POST', 'meet_salas', {
      space_name: space.name, meeting_uri: space.meetingUri, meeting_code: space.meetingCode || null,
      origem, ref_id: refId ? String(refId) : null, titulo: titulo || null, inicio: inicioISO, transcricao_auto: transcricaoAuto,
    }, 'return=minimal');
  } catch (e) {
    // A sala existe e serve; só a coleta da transcrição fica sem saber dela. Grita no log.
    console.error('[meet] sala criada mas NÃO registrada (transcrição não será coletada):', space.name, e?.message || e);
  }
  return { sala: { uri: space.meetingUri, space: space.name, codigo: space.meetingCode || null, transcricaoAuto } };
}

async function todasAsPaginas(token, path, chave) {
  const out = [];
  let pageToken = '';
  for (let i = 0; i < 50; i++) {
    const sep = path.includes('?') ? '&' : '?';
    const j = await meet(token, 'GET', `${path}${sep}pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
    out.push(...(j[chave] || []));
    if (!j.nextPageToken) return out;
    pageToken = j.nextPageToken;
  }
  throw new Error(`paginação sem fim em ${path.split('?')[0]}`);
}

const nomeDe = (p) => p?.signedinUser?.displayName || p?.anonymousUser?.displayName || p?.phoneUser?.displayName || 'Participante';

/** Lê a transcrição de uma sala. Devolve { estado: 'pronta'|'aguardar'|'nenhuma', texto?, duracaoSeg? }. Lança em falha de leitura. */
export async function lerTranscricao(token, spaceName, agora = Date.now(), inicio = agora) {
  const filtro = encodeURIComponent(`space.name="${spaceName}"`);
  const registros = await todasAsPaginas(token, `conferenceRecords?filter=${filtro}`, 'conferenceRecords');
  if (!registros.length) return { estado: agora - inicio > 24 * 3600e3 ? 'nenhuma' : 'aguardar', motivo: 'ninguém entrou na sala' };

  const partes = []; let duracaoSeg = 0; let aguardar = false;
  for (const rec of registros.sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)))) {
    if (!rec.endTime) { aguardar = true; continue; } // reunião ainda aberta
    duracaoSeg += Math.max(0, Math.round((Date.parse(rec.endTime) - Date.parse(rec.startTime)) / 1000));
    const transcricoes = await todasAsPaginas(token, `${rec.name}/transcripts`, 'transcripts');
    for (const tr of transcricoes) {
      if (tr.state !== 'FILE_GENERATED') { aguardar = true; continue; }
      const entradas = await todasAsPaginas(token, `${tr.name}/entries`, 'transcriptEntries');
      const nomes = new Map();
      for (const en of entradas) {
        if (en.participant && !nomes.has(en.participant)) {
          try { nomes.set(en.participant, nomeDe(await meet(token, 'GET', en.participant))); }
          catch (e) { console.warn('[meet] nome do participante:', e?.message || e); nomes.set(en.participant, 'Participante'); }
        }
        if (en.text) partes.push(`${nomes.get(en.participant) || 'Participante'}: ${en.text}`);
      }
    }
  }
  if (partes.length) return { estado: aguardar ? 'aguardar' : 'pronta', texto: partes.join('\n'), duracaoSeg };
  if (aguardar) return { estado: 'aguardar' };
  // Reunião encerrada e o Google não tem transcrição: a transcrição não foi ligada (ou ninguém falou).
  return { estado: agora - inicio > 6 * 3600e3 ? 'nenhuma' : 'aguardar', motivo: 'reunião sem transcrição no Google' };
}

/**
 * Rodada do coletor: salas que já passaram do horário e ainda aguardam. `aoTranscrever(linha, texto)` é chamado
 * para cada transcrição NOVA (as lições da IA). Devolve o placar.
 */
export async function coletarTranscricoes({ limite = 8, aoTranscrever } = {}) {
  const agora = Date.now();
  const desde = new Date(agora - 7 * 86400e3).toISOString();
  const ate = new Date(agora - 60 * 60e3).toISOString(); // começa a olhar 1 h depois do início
  const salas = await sb('GET', `meet_salas?status=eq.aguardando&inicio=gte.${desde}&inicio=lte.${ate}&order=verificado_em.asc.nullsfirst&limit=${limite}&select=*`);
  const placar = { salas: salas?.length || 0, transcritas: 0, sem_transcricao: 0, aguardando: 0, erros: 0 };
  if (!salas?.length) return placar;
  const t = await tokenGoogle();
  if (!t) throw new Error('Google não conectado: há salas esperando transcrição');

  for (const s of salas) {
    const marca = { verificado_em: new Date().toISOString(), tentativas: (s.tentativas || 0) + 1 };
    try {
      const r = await lerTranscricao(t.token, s.space_name, agora, Date.parse(s.inicio));
      if (r.estado === 'pronta') {
        try {
          await sb('POST', 'transcricoes_reuniao', {
            meet_space: s.space_name, origem: s.origem, ref_id: s.ref_id, transcricao: r.texto, duracao_seg: r.duracaoSeg || null,
            solicitacao_id: s.origem === 'solicitacao' ? s.ref_id : null,
          }, 'return=minimal');
          if (aoTranscrever) await aoTranscrever(s, r.texto).catch((e) => console.warn('[meet] lições:', e?.message || e));
        } catch (e) {
          if (e.status !== 409) throw e; // 409 = já gravada numa rodada anterior: segue para marcar
        }
        await sb('PATCH', `meet_salas?id=eq.${s.id}`, { ...marca, status: 'transcrita', ultimo_erro: null }, 'return=minimal');
        placar.transcritas++;
      } else if (r.estado === 'nenhuma') {
        await sb('PATCH', `meet_salas?id=eq.${s.id}`, { ...marca, status: 'sem_transcricao', ultimo_erro: r.motivo || null }, 'return=minimal');
        placar.sem_transcricao++;
      } else {
        await sb('PATCH', `meet_salas?id=eq.${s.id}`, marca, 'return=minimal');
        placar.aguardando++;
      }
    } catch (e) {
      placar.erros++;
      console.error('[meet] transcrição de', s.space_name, ':', e?.message || e);
      await sb('PATCH', `meet_salas?id=eq.${s.id}`, { ...marca, ultimo_erro: String(e?.message || e).slice(0, 300) }, 'return=minimal')
        .catch((e2) => console.error('[meet] não registrei o erro:', e2?.message || e2));
    }
  }
  return placar;
}
