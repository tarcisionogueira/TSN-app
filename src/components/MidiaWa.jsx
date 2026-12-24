// MÍDIA DO WHATSAPP NA CONVERSA (24/12, dono: ver a figurinha e a foto, e dar play no áudio além de ler a transcrição).
// Foto e figurinha abrem sozinhas quando aparecem na tela; áudio, vídeo e documento só baixam no toque. O arquivo vem de
// /api/wa-midia com o login da equipe (nunca por link público); falha diz o motivo e deixa tentar de novo.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Play, Loader2, FileText } from 'lucide-react';
import { supabase } from '../utils/supabase';

const ESPECIE = { image: 'imagem', imageMessage: 'imagem', sticker: 'figurinha', stickerMessage: 'figurinha', video: 'video', videoMessage: 'video', document: 'documento', documentMessage: 'documento', audio: 'audio', audioMessage: 'audio' };
export const especieDaMidia = (tipo) => ESPECIE[tipo] || null;
/** "[imagem: legenda]" → "legenda"; "[figurinha]" → "" (a própria imagem já aparece). Áudio fica como está: é a transcrição. */
export const textoSemMarcador = (t) => String(t || '').replace(/^\[(?:imagem|figurinha|sticker|v[íi]deo|documento)(?::\s*([\s\S]*))?\]$/, (_, l) => l || '');

const ROTULO = { audio: 'Ouvir áudio', video: 'Ver vídeo', documento: 'Abrir documento' };
const botao = { display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 13, fontWeight: 700, color: '#0D63DB', background: 'white', border: '1px solid #cbd5e1', borderRadius: 18, padding: '7px 14px', minHeight: 36, cursor: 'pointer' };

export default function MidiaWa({ msgId, especie }) {
  const sozinha = especie === 'imagem' || especie === 'figurinha';
  const [estado, setEstado] = useState({ fase: 'parado' });
  const [grande, setGrande] = useState(false);
  const [naoToca, setNaoToca] = useState(false);
  const alvo = useRef(null), blob = useRef(null), vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; if (blob.current) URL.revokeObjectURL(blob.current); blob.current = null; }; }, []);

  async function carregar() {
    setEstado({ fase: 'carregando' });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch(`/api/wa-midia?id=${encodeURIComponent(msgId)}`, { headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {} });
      const ehJson = /json/.test(r.headers.get('content-type') || '');
      if (!r.ok) throw new Error((ehJson && (await r.json()).error) || `Falha ${r.status}`);
      let url;
      if (ehJson) url = (await r.json()).url;
      else { const b = await r.blob(); if (!b.size) throw new Error('O arquivo veio vazio'); url = URL.createObjectURL(b); }
      if (!vivo.current) { if (url.startsWith('blob:')) URL.revokeObjectURL(url); return; }
      if (url.startsWith('blob:')) blob.current = url;
      setEstado({ fase: 'ok', url });
    } catch (e) { if (vivo.current) setEstado({ fase: 'erro', motivo: e?.message || 'falha de rede' }); }
  }

  useEffect(() => {
    if (!sozinha || !msgId || !alvo.current) return undefined;
    const o = new IntersectionObserver((v) => { if (v.some((x) => x.isIntersecting)) { o.disconnect(); carregar(); } }, { rootMargin: '300px' });
    o.observe(alvo.current);
    return () => o.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgId, sozinha]);

  if (estado.fase === 'ok') {
    const { url } = estado;
    if (especie === 'figurinha') return <img src={url} alt="Figurinha" style={{ width: 140, maxWidth: '100%', display: 'block' }} />;
    if (especie === 'imagem') {
      return (<>
        <button type="button" onClick={() => setGrande(true)} aria-label="Ampliar a foto" style={{ padding: 0, border: 'none', background: 'none', cursor: 'zoom-in', display: 'block', marginTop: 4 }}>
          <img src={url} alt="Foto enviada pelo WhatsApp" style={{ maxWidth: 'min(260px, 100%)', maxHeight: 320, display: 'block', borderRadius: 8 }} />
        </button>
        {grande && createPortal(
          <div role="dialog" aria-label="Foto ampliada" onClick={() => setGrande(false)} style={{ position: 'fixed', inset: 0, zIndex: 100000, background: 'rgba(0,0,0,.88)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
            <img src={url} alt="Foto ampliada" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            <button type="button" aria-label="Fechar" style={{ position: 'absolute', top: 'calc(12px + env(safe-area-inset-top))', right: 12, width: 44, height: 44, borderRadius: 22, border: 'none', background: 'white', fontSize: 20, cursor: 'pointer' }}>✕</button>
          </div>, document.body)}
      </>);
    }
    if (especie === 'audio' && !naoToca) return <audio src={url} controls autoPlay onError={() => setNaoToca(true)} style={{ display: 'block', width: 260, maxWidth: '100%', marginTop: 6 }} />;
    if (especie === 'video' && !naoToca) return <video src={url} controls playsInline onError={() => setNaoToca(true)} style={{ display: 'block', maxWidth: 'min(300px, 100%)', maxHeight: 360, marginTop: 6, borderRadius: 8 }} />;
    return (
      <div style={{ marginTop: 6, fontSize: 12, color: '#64748b' }}>
        {naoToca && 'Este aparelho não reproduz o formato. '}
        <a href={url} target="_blank" rel="noopener noreferrer" download={especie === 'documento' ? undefined : `whatsapp-${msgId}`} style={{ color: '#0D63DB', fontWeight: 700 }}>{especie === 'documento' ? 'Documento pronto: abrir' : 'Baixar o arquivo'}</a>
      </div>
    );
  }
  if (estado.fase === 'erro') {
    return <div style={{ marginTop: 4, fontSize: 12, color: '#64748b' }}>{estado.motivo}. <button type="button" onClick={carregar} style={{ fontSize: 12, color: '#0D63DB', background: 'none', border: 'none', textDecoration: 'underline', cursor: 'pointer', padding: 0 }}>Tentar de novo</button></div>;
  }
  if (sozinha) return <div ref={alvo} style={{ width: 120, height: 90, borderRadius: 8, background: '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748b', marginTop: 4 }}><Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} /></div>;
  const Icone = estado.fase === 'carregando' ? Loader2 : especie === 'documento' ? FileText : Play;
  return <button type="button" onClick={carregar} disabled={estado.fase === 'carregando'} style={botao}><Icone size={15} style={estado.fase === 'carregando' ? { animation: 'spin 1s linear infinite' } : undefined} /> {estado.fase === 'carregando' ? 'Carregando…' : ROTULO[especie] || 'Abrir'}</button>;
}
