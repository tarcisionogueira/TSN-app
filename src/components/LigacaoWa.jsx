// LIGAÇÃO ATIVA PELO WHATSAPP (15/12, dono): pedir autorização e ligar pelo navegador. O áudio vai direto entre o
// navegador e a Meta (WebRTC); /api/wa-ligacao só faz a sinalização e segura o limite mensal. Fica montado na raiz do
// Atendimento: trocar de conversa não derruba a ligação. Ir para outra aba do Atendimento ou fechar a página derruba (e o cron encerra o que sobrar).
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Mic, MicOff, Phone, PhoneOff, X } from 'lucide-react';
import { apiCall } from '../utils/apiCall';
import { abrirSom, fecharSom, gravarLigacao, entregarGravacao } from '../utils/gravarLigacao';

const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const relogio = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const FIM = { recusada: 'A pessoa recusou a ligação.', nao_atendida: 'A pessoa não atendeu.', falhou: 'A ligação não completou.', encerrada: 'Ligação encerrada.' };
const botao = (cor, desligado) => ({ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, width: '100%', minHeight: 44, padding: '10px 14px', borderRadius: 10, border: 'none',
  background: desligado ? '#cbd5e1' : cor, color: 'white', fontWeight: 800, fontSize: 14, cursor: desligado ? 'default' : 'pointer' });

async function lerJson(r) {
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.error) throw new Error(j?.error || `HTTP ${r.status}`);
  return j;
}

/** Espera o navegador juntar os endereços de rede da oferta (no máx. 2 s: a Meta aceita os que chegarem depois). */
function esperarRede(pc) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((ok) => {
    const t = setTimeout(ok, 2000);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
  });
}

async function abrirMicrofone() {
  if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') throw new Error('Este navegador não faz ligação. Abra o Atendimento no Chrome, Safari, Edge ou Firefox atualizado (não por dentro do Instagram ou Facebook).');
  try { return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) {
    console.warn('[ligacao] microfone:', e?.name, e?.message);
    throw new Error(e?.name === 'NotFoundError' ? 'Nenhum microfone encontrado neste aparelho.'
      : e?.name === 'NotReadableError' ? 'O microfone está em uso por outro aplicativo ou ligação. Feche e tente de novo.'
      : 'O microfone está bloqueado. Libere o microfone para o BidPro nas permissões do navegador ou nos ajustes do celular e tente de novo.', { cause: e });
  }
}

export default function LigacaoWa({ chamadoId, nome, aoFechar }) {
  const [estado, setEstado] = useState(null);      // autorização + gasto
  const [erro, setErro] = useState('');
  const [fase, setFase] = useState('parado');      // parado | pedindo | conectando | chamando | falando | fim
  const [aviso, setAviso] = useState('');
  const [seg, setSeg] = useState(0);
  const [mudo, setMudo] = useState(false);
  const [gravacao, setGravacao] = useState(''); // '' | gravando | apagada | erro
  const [avisoGravacao, setAvisoGravacao] = useState('');
  const [somPreso, setSomPreso] = useState(false); // o navegador exige um toque para tocar a voz da pessoa
  const [avisoMic, setAvisoMic] = useState('');
  const audioRef = useRef(null);
  const lig = useRef({ id: null, pc: null, mic: null, max: 0, inicio: 0, viva: false });
  const emLigacao = ['conectando', 'chamando', 'falando'].includes(fase);

  const carregar = useCallback(async () => {
    setErro('');
    try { setEstado(await lerJson(await apiCall(`/api/wa-ligacao?chamado_id=${encodeURIComponent(chamadoId)}`))); }
    catch (e) { setEstado(null); setErro(e.message); }
  }, [chamadoId]);
  useEffect(() => { carregar(); }, [carregar]);

  // Esperando a pessoa tocar no pedido: confere sozinho, para o botão Ligar aparecer sem precisar clicar em "Conferir de novo".
  const esperando = estado?.permissao?.status === 'no_permission' && !estado.permissao.pode_pedir && fase === 'parado';
  useEffect(() => {
    if (!esperando) return undefined;
    const t = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const e = await lerJson(await apiCall(`/api/wa-ligacao?chamado_id=${encodeURIComponent(chamadoId)}`));
        setEstado(e);
        if (e.permissao.status !== 'no_permission') setAviso('');
      } catch (e) { console.warn('[ligacao] conferir autorização:', e?.message || e); }
    }, 20000);
    return () => clearInterval(t);
  }, [esperando, chamadoId]);

  const soltarAudio = useCallback(() => {
    const l = lig.current;
    l.viva = false;
    // A gravação fecha ANTES de soltar o microfone, e segue para a transcrição mesmo se a janela for fechada.
    const { gravador, gravId } = l;
    l.gravador = null;
    if (gravador) {
      setGravacao('');
      gravador.parar().then((blob) => (blob.size < 5000 ? null : entregarGravacao(gravId, blob, setAvisoGravacao)))
        .catch((e) => { console.error('[ligacao] gravação:', e?.message || e); setAvisoGravacao(`A ligação não foi transcrita agora: ${e?.message || e}`); });
    }
    l.mic?.getTracks().forEach((t) => { t.onended = null; t.onmute = null; t.onunmute = null; t.stop(); });
    l.pc?.close();
    fecharSom(l.som);
    l.tela?.release?.().catch((e) => console.warn('[ligacao] soltar tela:', e?.message || e));
    l.mic = null; l.pc = null; l.som = null; l.tela = null;
    setSomPreso(false); setAvisoMic('');
  }, []);

  const tocarVoz = useCallback(() => {
    const a = audioRef.current;
    if (!a?.srcObject) return;
    a.play().then(() => setSomPreso(false), (e) => {
      if (!lig.current.viva || e?.name === 'AbortError') return;
      console.warn('[ligacao] som preso:', e?.name, e?.message); setSomPreso(true);
    });
  }, []);

  // Celular apaga a tela sozinho, e tela apagada corta o microfone. Onde não há esse recurso, o aviso na tela orienta.
  const manterTelaAcesa = useCallback(async () => {
    const l = lig.current;
    if (!navigator.wakeLock || document.visibilityState !== 'visible' || (l.tela && !l.tela.released)) return;
    try {
      const t = await navigator.wakeLock.request('screen');
      if (l.viva) l.tela = t; else await t.release();
    } catch (e) { console.warn('[ligacao] tela acesa:', e?.message || e); }
  }, []);

  // Fone conectado ou ligação comum no meio: o sistema encerra ou silencia o microfone. Reabre e troca sem derrubar a ligação.
  const vigiarMic = useCallback((mic) => {
    const faixa = mic.getAudioTracks()[0];
    if (!faixa) return;
    faixa.onmute = () => setAvisoMic('O aparelho silenciou o seu microfone. Volte para esta tela; se não voltar sozinho, desligue e ligue de novo.');
    faixa.onunmute = () => setAvisoMic('');
    faixa.onended = async () => {
      const l = lig.current;
      if (!l.viva || l.mic !== mic) return;
      try {
        const novo = await abrirMicrofone();
        if (!l.viva || l.mic !== mic) { novo.getTracks().forEach((t) => t.stop()); return; }
        const nova = novo.getAudioTracks()[0];
        nova.enabled = !l.mudo;
        await l.pc.getSenders()[0].replaceTrack(nova);
        l.mic = novo; l.gravador?.trocarMic(novo);
        setAvisoMic(''); vigiarMic(novo);
      } catch (e) { console.error('[ligacao] microfone caiu:', e?.message || e); setAvisoMic(`Seu microfone parou: ${e?.message || e}`); }
    };
  }, []);

  // Voltou para a tela (celular): retoma som, gravação e tela acesa.
  useEffect(() => {
    if (!emLigacao) return undefined;
    const voltou = () => { if (document.visibilityState !== 'visible') return; tocarVoz(); lig.current.gravador?.retomar(); manterTelaAcesa(); };
    document.addEventListener('visibilitychange', voltou);
    return () => document.removeEventListener('visibilitychange', voltou);
  }, [emLigacao, tocarVoz, manterTelaAcesa]);

  const pedirFim = useCallback(async () => {
    const { id } = lig.current;
    if (!id) return;
    lig.current.id = null;
    await lerJson(await apiCall('/api/wa-ligacao', { method: 'POST', keepalive: true, body: JSON.stringify({ acao: 'encerrar', id }) }));
  }, []);

  const terminar = useCallback(async (texto) => {
    soltarAudio();
    setFase('fim'); setAviso(texto);
    try { await pedirFim(); }
    catch (e) { console.warn('[ligacao] encerrar:', e.message); setAviso(`${texto} Não consegui confirmar o encerramento (${e.message}); o sistema encerra sozinho em poucos minutos.`); }
    setTimeout(carregar, 2500);
  }, [soltarAudio, pedirFim, carregar]);

  // Sair da tela no meio da ligação: avisa antes e desliga.
  useEffect(() => {
    if (!emLigacao) return undefined;
    const antes = (e) => { e.preventDefault(); e.returnValue = ''; };
    const saiu = () => { pedirFim().catch((e) => console.warn('[ligacao] encerrar ao sair:', e?.message || e)); };
    window.addEventListener('beforeunload', antes);
    window.addEventListener('pagehide', saiu);
    return () => { window.removeEventListener('beforeunload', antes); window.removeEventListener('pagehide', saiu); };
  }, [emLigacao, pedirFim]);
  useEffect(() => () => { soltarAudio(); pedirFim().catch((e) => console.warn('[ligacao] encerrar ao desmontar:', e?.message || e)); }, [soltarAudio, pedirFim]);

  useEffect(() => {
    if (fase !== 'falando') return undefined;
    const t = setInterval(() => {
      const s = Math.floor((Date.now() - lig.current.inicio) / 1000);
      setSeg(s);
      if (s >= lig.current.max) terminar('Tempo máximo desta ligação atingido (limite do mês).');
    }, 1000);
    return () => clearInterval(t);
  }, [fase, terminar]);

  async function pedir() {
    setFase('pedindo'); setErro('');
    try {
      await lerJson(await apiCall('/api/wa-ligacao', { method: 'POST', body: JSON.stringify({ acao: 'pedir', chamado_id: chamadoId }) }));
      setAviso('Pedido enviado. Quando a pessoa autorizar, aparece na conversa e o botão Ligar é liberado.');
      await carregar();
    } catch (e) { setErro(e.message); }
    setFase('parado');
  }

  async function acompanhar(id) {
    let falhas = 0;
    while (lig.current.viva && lig.current.id === id) {
      let espera = 1000;
      try {
        const l = await lerJson(await apiCall(`/api/wa-ligacao?id=${id}`));
        falhas = 0;
        if (!lig.current.viva || lig.current.id !== id) return;
        const { pc } = lig.current;
        if (l.sdp_resposta && pc && !pc.remoteDescription) await pc.setRemoteDescription({ type: 'answer', sdp: l.sdp_resposta });
        if (l.encerrada_em) {
          lig.current.id = null;
          soltarAudio(); setFase('fim');
          setAviso(`${FIM[l.status] || 'Ligação encerrada.'}${l.duracao_s ? ` Duração ${relogio(l.duracao_s)}, custo ${brl(l.custo)}.` : ''}`);
          carregar();
          return;
        }
        if (l.status === 'tocando') setAviso('Tocando no WhatsApp da pessoa…');
        if (l.atendida_em && !lig.current.inicio) { lig.current.inicio = Date.now(); setSeg(0); setAviso(''); setFase('falando'); comecarGravacao(id); }
        if (lig.current.inicio) espera = 4000;
      } catch (e) {
        falhas += 1;
        console.warn('[ligacao] acompanhamento:', e?.message || e);
        if (falhas >= 8) { terminar('Perdi o contato com o servidor e encerrei a ligação.'); return; }
      }
      await new Promise((r) => setTimeout(r, espera));
    }
  }

  async function comecarGravacao(id) {
    const l = lig.current;
    try {
      if (!l.mic || !l.remoto) throw new Error('áudio da pessoa ainda não chegou');
      const gravador = await gravarLigacao(l.mic, l.remoto, l.som);
      if (!l.viva || l.id !== id) { await gravador.descartar(); return; }
      l.gravador = gravador; l.gravId = id;
      setGravacao('gravando');
    } catch (e) { console.error('[ligacao] gravação não começou:', e?.message || e); setGravacao('erro'); }
  }
  async function apagarGravacao() {
    const { gravador } = lig.current;
    lig.current.gravador = null;
    setGravacao('apagada');
    await gravador?.descartar();
  }

  async function ligar() {
    if (emLigacao) return;
    setErro(''); setAviso('Preparando o microfone…'); setFase('conectando'); setMudo(false); setSeg(0); setGravacao(''); setAvisoGravacao('');
    const l = lig.current;
    // Antes de qualquer espera: no iPhone o som só é liberado dentro do próprio toque.
    Object.assign(l, { id: null, inicio: 0, viva: true, mudo: false, gravador: null, remoto: null, som: abrirSom() });
    manterTelaAcesa();
    try {
      const mic = await abrirMicrofone();
      if (!l.viva) { mic.getTracks().forEach((t) => t.stop()); return; }
      l.mic = mic; vigiarMic(mic);
      const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
      l.pc = pc;
      mic.getAudioTracks().forEach((t) => pc.addTrack(t, mic));
      pc.ontrack = (ev) => {
        l.remoto = ev.streams[0] || new MediaStream([ev.track]);
        if (audioRef.current) { audioRef.current.srcObject = l.remoto; tocarVoz(); }
      };
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' && l.pc === pc) terminar('A conexão de áudio caiu.'); };
      await pc.setLocalDescription(await pc.createOffer());
      await esperarRede(pc);
      if (!l.viva) return;
      setAviso('Chamando…'); setFase('chamando');
      const r = await lerJson(await apiCall('/api/wa-ligacao', { method: 'POST', body: JSON.stringify({ acao: 'ligar', chamado_id: chamadoId, sdp: pc.localDescription.sdp }) }));
      l.id = r.id; l.max = r.max_segundos;
      // Desligou enquanto o pedido estava a caminho: encerra assim que souber o número da ligação.
      if (!l.viva) { await pedirFim(); return; }
      acompanhar(r.id);
    } catch (e) { soltarAudio(); setAviso(''); setErro(e.message); setFase('parado'); carregar(); }
  }

  function alternarMudo() {
    const novo = !mudo;
    lig.current.mic?.getAudioTracks().forEach((t) => { t.enabled = !novo; });
    lig.current.mudo = novo; setMudo(novo);
  }

  const p = estado?.permissao;
  const g = estado?.gasto;
  const podePedir = p && p.status === 'no_permission' && p.pode_pedir && estado.janela_aberta && !estado.optout;
  const porqueNaoPede = !p || p.status !== 'no_permission' || podePedir ? '' : estado.optout ? 'A pessoa pediu para não receber mensagens ativas.'
    : !estado.janela_aberta ? 'A pessoa não escreve há mais de 24 h. Espere ela responder para pedir a autorização.'
    : 'O pedido de autorização já foi enviado; falta a pessoa aceitar no WhatsApp. Você pode enviar outro pedido amanhã (no máximo 2 em 7 dias). Esse limite é só do pedido: depois de aceito, dá para ligar várias vezes durante 7 dias.';

  return createPortal(
    <div role="dialog" aria-label={`Ligação para ${nome}`} style={{ position: 'fixed', right: 12, bottom: 'calc(12px + env(safe-area-inset-bottom, 0px))', zIndex: 4000, width: 'min(340px, calc(100vw - 24px))', boxSizing: 'border-box',
      background: 'white', border: '1px solid #cbd5e1', borderRadius: 14, boxShadow: '0 12px 40px rgba(15,23,42,.25)', padding: 14, fontSize: 13.5, color: '#0f172a', lineHeight: 1.45 }}>
      <audio ref={audioRef} autoPlay playsInline />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <strong style={{ overflowWrap: 'anywhere' }}>📞 {nome}</strong>
        {!emLigacao && <button type="button" onClick={aoFechar} aria-label="Fechar" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', padding: 6 }}><X size={18} /></button>}
      </div>
      {fase === 'falando' && <div style={{ fontSize: 26, fontWeight: 800, textAlign: 'center', fontVariantNumeric: 'tabular-nums', margin: '4px 0 10px' }}>{relogio(seg)}</div>}
      {emLigacao && <div style={{ marginBottom: 8, fontSize: 12, color: '#64748b' }}>Fique nesta tela: sair dela pode cortar a ligação. No celular, não bloqueie a tela.</div>}
      {emLigacao && somPreso && <button type="button" onClick={tocarVoz} style={{ ...botao('#0D63DB'), marginBottom: 10 }}>🔊 Toque para ouvir a pessoa</button>}
      {emLigacao && avisoMic && <div role="alert" style={{ marginBottom: 10, color: '#b45309' }}>{avisoMic}</div>}
      {aviso && <div role="status" style={{ marginBottom: 10, color: '#334155' }}>{aviso}</div>}
      {erro && <div role="alert" style={{ marginBottom: 10, color: '#b91c1c' }}>{erro} {!emLigacao && !estado && <button type="button" onClick={carregar} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', padding: 0 }}>Tentar de novo</button>}</div>}

      {fase === 'falando' && gravacao === 'gravando' && (
        <div style={{ marginBottom: 10, padding: '8px 10px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca' }}>
          <div><strong style={{ color: '#b91c1c' }}>● Gravando.</strong> Avise: “Esta ligação é gravada e transcrita para registro do atendimento. Tudo bem?”</div>
          <button type="button" onClick={apagarGravacao} style={{ background: 'none', border: 'none', color: '#b91c1c', fontWeight: 700, cursor: 'pointer', padding: '6px 0 0', textAlign: 'left' }}>A pessoa não quer: parar e apagar a gravação</button>
        </div>
      )}
      {fase === 'falando' && gravacao === 'apagada' && <div style={{ marginBottom: 10, color: '#475569' }}>Gravação parada e apagada. A ligação continua.</div>}
      {fase === 'falando' && gravacao === 'erro' && <div style={{ marginBottom: 10, color: '#b45309' }}>Esta ligação não está sendo gravada. Anote o que for importante.</div>}
      {avisoGravacao && !emLigacao && <div role="status" style={{ marginBottom: 10, color: '#334155' }}>{avisoGravacao}</div>}

      {emLigacao ? (
        <div style={{ display: 'flex', gap: 8 }}>
          {fase === 'falando' && <button type="button" onClick={alternarMudo} aria-pressed={mudo} style={botao(mudo ? '#b45309' : '#475569')}>{mudo ? <MicOff size={16} /> : <Mic size={16} />} {mudo ? 'Mudo' : 'Microfone'}</button>}
          <button type="button" onClick={() => terminar('Ligação encerrada.')} style={botao('#dc2626')}><PhoneOff size={16} /> Desligar</button>
        </div>
      ) : !estado ? (!erro && <div style={{ color: '#64748b' }}><Loader2 size={14} style={{ verticalAlign: 'middle' }} /> Conferindo a autorização…</div>)
        : p.status === 'no_permission' ? (<>
          <div style={{ marginBottom: 10 }}>Para ligar, a pessoa precisa autorizar no WhatsApp. A autorização vale 7 dias (ou sempre, se ela escolher).</div>
          {estado.por_escrito && <div role="status" style={{ marginBottom: 10, padding: '8px 10px', borderRadius: 10, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e' }}>
            <strong>Respondeu por escrito, mas não tocou no botão.</strong> Às {new Date(estado.por_escrito.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} escreveu “{estado.por_escrito.texto}”, e o WhatsApp só libera pelo botão do pedido. {estado.por_escrito.orientada ? 'A orientação para tocar no botão já foi enviada.' : 'Oriente a pessoa a tocar no botão do pedido e escolher permitir.'}
          </div>}
          {podePedir
            ? <button type="button" onClick={pedir} disabled={fase === 'pedindo'} style={botao('#0D63DB', fase === 'pedindo')}><Phone size={16} /> {fase === 'pedindo' ? 'Enviando…' : 'Pedir para ligar'}</button>
            : <div style={{ color: '#b45309' }}>{porqueNaoPede}</div>}
          <button type="button" onClick={carregar} style={{ marginTop: 8, background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', padding: '6px 0' }}>Conferir de novo</button>
        </>) : (<>
          <div style={{ marginBottom: 10, color: '#166534' }}>✅ Ligação autorizada{p.status === 'temporary' && p.expira_em ? ` até ${new Date(p.expira_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}.</div>
          <button type="button" onClick={ligar} disabled={!p.pode_ligar} style={botao('#16a34a', !p.pode_ligar)}><Phone size={16} /> {fase === 'fim' ? 'Ligar de novo' : 'Ligar'}</button>
          {!p.pode_ligar && <div style={{ color: '#b45309', marginTop: 6 }}>A Meta não permite ligar agora (limite de ligações do dia).</div>}
        </>)}
      {g && !emLigacao && <div style={{ marginTop: 10, fontSize: 12, color: '#64748b' }}>Ligações no mês: {brl(g.gasto)} de {brl(g.teto)}</div>}
    </div>, document.body);
}
