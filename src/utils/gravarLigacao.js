// Grava os DOIS lados da ligação do WhatsApp num arquivo só (15/12) e entrega ao servidor, que transcreve e apaga o áudio.
import { apiCall } from './apiCall';

const TIPOS = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];

/** Começa a gravar. Lança se o navegador não der conta (a ligação segue sem gravação). */
export function gravarLigacao(mic, remoto) {
  const tipo = TIPOS.find((t) => window.MediaRecorder?.isTypeSupported?.(t));
  if (!tipo) throw new Error('este navegador não grava áudio');
  const ctx = new AudioContext();
  const saida = ctx.createMediaStreamDestination();
  ctx.createMediaStreamSource(mic).connect(saida);
  ctx.createMediaStreamSource(remoto).connect(saida);
  ctx.resume().catch((e) => console.warn('[gravacao] contexto de áudio:', e?.message || e));
  const rec = new MediaRecorder(saida.stream, { mimeType: tipo, audioBitsPerSecond: 16000 });
  let pedacos = [];
  rec.ondataavailable = (e) => { if (e.data?.size) pedacos.push(e.data); };
  rec.start(5000);
  const parar = () => new Promise((ok) => {
    const fim = () => {
      ctx.close().catch((e) => console.warn('[gravacao] fechar contexto:', e?.message || e));
      ok(new Blob(pedacos, { type: tipo.split(';')[0] }));
    };
    if (rec.state === 'inactive') fim(); else { rec.onstop = fim; rec.stop(); }
  });
  return { parar, descartar: async () => { await parar(); pedacos = []; } };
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
