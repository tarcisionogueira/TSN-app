// Grava os DOIS lados da ligação do WhatsApp num arquivo só (15/12) e entrega ao servidor, que transcreve e apaga o áudio.
import { apiCall } from './apiCall';

// Chrome, Edge, Samsung, Android e Firefox gravam webm/ogg; iPhone e Safari mais antigos só mp4 (AAC, que precisa de mais taxa).
const TIPOS = [['audio/webm;codecs=opus', 16000], ['audio/mp4', 24000], ['audio/ogg;codecs=opus', 16000], ['', 24000]];

/** Contexto de áudio. Chame DENTRO do toque no botão: o iPhone só libera som que nasce de um toque. */
export function abrirSom() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  const ctx = new Ctx();
  ctx.resume().catch((e) => console.warn('[gravacao] contexto de áudio:', e?.message || e));
  return ctx;
}
export function fecharSom(ctx) {
  if (ctx && ctx.state !== 'closed') ctx.close().catch((e) => console.warn('[gravacao] fechar contexto:', e?.message || e));
}
async function ligado(ctx) {
  if (!ctx || ctx.state === 'closed') return false;
  await Promise.race([ctx.resume().catch((e) => console.warn('[gravacao] retomar contexto:', e?.message || e)), new Promise((r) => setTimeout(r, 1000))]);
  return ctx.state === 'running';
}

function abrirGravador(stream) {
  let motivo = null;
  for (const [mimeType, audioBitsPerSecond] of TIPOS) {
    if (mimeType && !window.MediaRecorder?.isTypeSupported?.(mimeType)) continue;
    try { return new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond }); }
    catch (e) { motivo = e; console.warn('[gravacao] formato recusado:', mimeType, e?.message || e); }
  }
  throw new Error('este navegador não grava áudio', { cause: motivo });
}

/**
 * Começa a gravar. Lança se o navegador não der conta (a ligação segue sem gravação).
 * O contexto novo vem primeiro: o do toque nasce antes do microfone e, no iPhone, pode ficar em outra taxa. Ele é a reserva.
 */
export async function gravarLigacao(mic, remoto, reserva = null) {
  let ctx = abrirSom();
  if (!(await ligado(ctx))) {
    fecharSom(ctx);
    ctx = reserva;
    if (!(await ligado(ctx))) throw new Error('o navegador não liberou o áudio para gravar');
  }
  const saida = ctx.createMediaStreamDestination();
  let fonteMic = ctx.createMediaStreamSource(mic);
  fonteMic.connect(saida);
  ctx.createMediaStreamSource(remoto).connect(saida);
  // Ligação comum chegando ou tela apagada suspendem o contexto; sem retomar, o resto sairia mudo.
  const retomar = () => { if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch((e) => console.warn('[gravacao] retomar contexto:', e?.message || e)); };
  ctx.onstatechange = retomar;
  const rec = abrirGravador(saida.stream);
  let pedacos = [];
  rec.ondataavailable = (e) => { if (e.data?.size) pedacos.push(e.data); };
  rec.start(5000);
  const parar = () => new Promise((ok) => {
    const fim = () => {
      ctx.onstatechange = null;
      fecharSom(ctx);
      ok(new Blob(pedacos, { type: (rec.mimeType || pedacos[0]?.type || 'audio/mp4').split(';')[0].replace('video/', 'audio/') }));
    };
    if (rec.state === 'inactive') fim(); else { rec.onstop = fim; rec.stop(); }
  });
  const trocarMic = (novo) => { fonteMic.disconnect(); fonteMic = ctx.createMediaStreamSource(novo); fonteMic.connect(saida); };
  return { parar, retomar, trocarMic, descartar: async () => { await parar(); pedacos = []; } };
}

async function lerJson(r) {
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.error) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

const DESFECHO = {
  pronta: '✅ Resumo da ligação pronto no Dossiê. O áudio foi apagado.',
  sem_fala: 'A gravação não tinha fala compreensível.',
  falhou: 'Não foi possível transcrever a ligação.',
};

/** Sobe o áudio direto para o armazenamento e pede a transcrição. Segura a página enquanto o áudio sobe. */
export async function entregarGravacao(id, blob, aoMudar = () => {}) {
  const antes = (e) => { e.preventDefault(); e.returnValue = ''; };
  window.addEventListener('beforeunload', antes);
  try {
    aoMudar('Enviando a gravação… não feche a página.');
    const { url } = await lerJson(await apiCall('/api/wa-ligacao', { method: 'POST', body: JSON.stringify({ acao: 'gravacao', id, mime: blob.type }) }));
    // no-store: o navegador não guarda cópia. A rede do Storage ainda entrega a dela por ~1 min depois da exclusão (medido em 15/12).
    const up = await fetch(url, { method: 'PUT', headers: { 'Content-Type': blob.type, 'Cache-Control': 'no-store' }, body: blob });
    if (!up.ok) throw new Error(`envio do áudio HTTP ${up.status}`);
  } finally { window.removeEventListener('beforeunload', antes); }
  // Daqui em diante o áudio já está no servidor: fechar a página não perde nada (o cron conclui).
  aoMudar('Transcrevendo a ligação… pode continuar trabalhando.');
  const { status } = await lerJson(await apiCall('/api/wa-ligacao-resumo', { method: 'POST', body: JSON.stringify({ id }) }));
  aoMudar(DESFECHO[status] || 'A transcrição ainda não saiu. O sistema tenta de novo sozinho.');
}
