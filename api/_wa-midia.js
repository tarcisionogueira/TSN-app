/**
 * MÍDIA NA CONVERSA (24/12, dono: "permitir visualizar a figurinha, fotos também, e dar play no áudio além de transcrever").
 * A mídia da Meta vence em poucos dias; aqui ela vai para o bucket privado `documentos` e a equipe vê por /api/wa-midia.
 * Arquivo que a triagem de documentos RECUSOU não é guardado (regra de 14/12, api/_wa-docs.js): aparece só enquanto a Meta o tiver.
 */
import { baixarMidia } from './_wa-audio.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const H = () => ({ apikey: SVC, Authorization: `Bearer ${SVC}` });

const ESPECIE = {
  image: 'imagem', imageMessage: 'imagem', sticker: 'figurinha', stickerMessage: 'figurinha', video: 'video', videoMessage: 'video',
  document: 'documento', documentMessage: 'documento', audio: 'audio', audioMessage: 'audio',
};
/** imagem · figurinha · video · documento · audio · null (não é mídia que a conversa mostra). */
export const especieDaMidia = (tipo) => ESPECIE[tipo] || null;

const EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/3gpp': '3gp',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'application/pdf': 'pdf',
};
/** Só estes tipos abrem no navegador; o resto (html, svg, desconhecido) desce como arquivo, sem executar nada. */
export function mimeSeguro(mime) {
  const m = String(mime || '').split(';')[0].trim().toLowerCase();
  return EXT[m] ? m : 'application/octet-stream';
}
export const caminhoDaMidia = (id, mime) => `whatsapp-midia/${String(id).replace(/[^\w-]+/g, '_')}.${EXT[mimeSeguro(mime)] || 'bin'}`;
export const podeGuardar = (m) => m?.midia_proposta?.estado !== 'recusado';

async function guardar(m, bytes, mime) {
  const arquivo = caminhoDaMidia(m.id, mime);
  const up = await fetch(`${SB}/storage/v1/object/documentos/${arquivo}`, {
    method: 'POST', headers: { ...H(), 'Content-Type': mimeSeguro(mime), 'x-upsert': 'true' }, body: bytes, signal: AbortSignal.timeout(20000),
  });
  if (!up.ok) throw new Error(`storage HTTP ${up.status} ${(await up.text().catch(() => '')).slice(0, 120)}`);
  const midia = { ...m.midia, mime: m.midia.mime || mime, arquivo };
  const r = await fetch(`${SB}/rest/v1/wa_mensagens?id=eq.${m.id}`, {
    method: 'PATCH', headers: { ...H(), 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify({ midia }), signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`caminho não gravado (HTTP ${r.status})`);
  m.midia = midia;
}

/** Bytes da mídia: do bucket, ou da origem (e aí guarda). Lança com o motivo; nunca devolve vazio como se fosse o arquivo. */
export async function abrirMidia(m) {
  if (m.midia.arquivo) {
    const r = await fetch(`${SB}/storage/v1/object/documentos/${m.midia.arquivo}`, { headers: H(), signal: AbortSignal.timeout(20000) });
    if (r.ok) return { bytes: Buffer.from(await r.arrayBuffer()), mime: mimeSeguro(m.midia.mime || r.headers.get('content-type')) };
    console.warn(`[wa-midia] ${m.id}: arquivo guardado ilegível (HTTP ${r.status}), tento a origem`);
  }
  const b = await baixarMidia(m.midia);
  if (!b.bytes?.length) throw new Error('o arquivo veio vazio');
  const mime = m.midia.mime || b.mime;
  if (podeGuardar(m)) await guardar(m, b.bytes, mime).catch((e) => console.warn(`[wa-midia] ${m.id} não guardada:`, e?.message || e));
  return { bytes: b.bytes, mime: mimeSeguro(mime) };
}

/** Link temporário do bucket, para arquivo grande demais para a resposta da função (vídeo). */
export async function linkTemporario(arquivo) {
  const r = await fetch(`${SB}/storage/v1/object/sign/documentos/${arquivo}`, {
    method: 'POST', headers: { ...H(), 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 3600 }), signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`link HTTP ${r.status}`);
  return `${SB}/storage/v1${(await r.json()).signedURL}`;
}

/**
 * Guarda, a cada rodada do responder, figurinha, foto e vídeo antes que vençam na origem. Espera 1 h para a triagem de documentos
 * decidir (a recusada não é guardada) e tenta por 5 dias. A que falha é tentada de novo; `limite` pequeno para não atrasar respostas.
 */
export async function guardarMidiasRecentes(sb, { limite = 3, agora = Date.now() } = {}) {
  const de = new Date(agora - 5 * 86400000).toISOString(), ate = new Date(agora - 3600000).toISOString();
  const lista = await sb('GET', 'wa_mensagens?direcao=eq.recebida&tipo=in.(image,imageMessage,sticker,stickerMessage,video,videoMessage)&midia=not.is.null&midia->>arquivo=is.null'
    + `&or=(midia_proposta.is.null,midia_proposta->>estado.neq.recusado)&criado_em=gt.${encodeURIComponent(de)}&criado_em=lt.${encodeURIComponent(ate)}&select=id,midia,midia_proposta&order=criado_em.desc&limit=${limite}`);
  const r = await Promise.allSettled((lista || []).map(async (m) => {
    const b = await baixarMidia(m.midia);
    if (!b.bytes?.length) throw new Error('arquivo vazio');
    await guardar(m, b.bytes, m.midia.mime || b.mime);
  }));
  r.forEach((x, i) => { if (x.status === 'rejected') console.warn(`[wa-midia] ${lista[i].id} não guardada:`, x.reason?.message || x.reason); });
  return { guardadas: r.filter((x) => x.status === 'fulfilled').length, falhas: r.filter((x) => x.status === 'rejected').length };
}
