// No lugar de src/utils/apiCall.js durante o teste: faz o papel do servidor e da Meta, sem rede e sem login.
import vozUrl from './voz.mp3?url';

const ok = (j) => new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } });
export const T = { pc: null, resposta: null, atendida: null, encerrada: null, blob: null, inicio: 0 };
window.T = T;

// A "pessoa" do outro lado: fica 4 s calada (só o microfone de teste deve aparecer na gravação) e depois fala.
async function atender(sdp) {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  ctx.resume().catch((e) => { T.erroPessoa = `contexto: ${e.message}`; });
  const voz = await ctx.decodeAudioData(await (await fetch(vozUrl)).arrayBuffer());
  const saida = ctx.createMediaStreamDestination();
  const pc = new RTCPeerConnection();
  T.pc = pc;
  saida.stream.getTracks().forEach((t) => pc.addTrack(t, saida.stream));
  await pc.setRemoteDescription({ type: 'offer', sdp });
  await pc.setLocalDescription(await pc.createAnswer());
  await new Promise((r) => { const t = setTimeout(r, 2000); pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); r(); } }; });
  T.resposta = pc.localDescription.sdp;
  setTimeout(() => {
    T.atendida = new Date().toISOString(); T.inicio = Date.now();
    const f = ctx.createBufferSource(); f.buffer = voz; f.connect(saida); f.start(ctx.currentTime + 4);
  }, 2000);
}

export async function apiCall(path, opcoes = {}) {
  const b = opcoes.body ? JSON.parse(opcoes.body) : {};
  if (path.includes('wa-ligacao-resumo')) return ok({ status: 'pronta' });
  if (b.acao === 'ligar') { atender(b.sdp).catch((e) => { T.erroPessoa = e.message; }); return ok({ id: 'teste', max_segundos: 600 }); }
  if (b.acao === 'encerrar') { T.encerrada = new Date().toISOString(); return ok({ ok: true }); }
  if (b.acao === 'gravacao') return ok({ url: '/envio-de-teste' });
  if (path.includes('id=teste')) return ok({ status: T.atendida ? 'atendida' : 'chamando', sdp_resposta: T.resposta, atendida_em: T.atendida, encerrada_em: T.encerrada });
  return ok({ permissao: { status: 'temporary', pode_ligar: true, pode_pedir: false }, gasto: { gasto: 0, teto: 50 }, janela_aberta: true, optout: false });
}
const fetchReal = window.fetch.bind(window);
window.fetch = (u, o) => {
  if (u !== '/envio-de-teste') return fetchReal(u, o);
  T.blob = o.body;
  const fr = new FileReader(); fr.onload = () => { T.b64 = String(fr.result).split(',')[1]; }; fr.readAsDataURL(o.body);
  return Promise.resolve(new Response('{}', { status: 200 }));
};
