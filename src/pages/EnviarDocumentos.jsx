import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, Camera, CheckCircle2, Loader2, Paperclip, ShieldCheck } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { ACEITA_DOCUMENTO } from '../utils/arquivo';
import CapturaCamera from '../components/CapturaCamera';

/**
 * /enviar-documentos?c=<código> — o assessorado envia os próprios documentos, sem login (dono, 15/12).
 * O código do link só ENTREGA arquivo: esta página mostra o primeiro nome e o que este link já recebeu, nada mais.
 * O arquivo vai direto ao Storage por URL assinada (ver api/link-documentos.js).
 */

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_LADO = 2400; // documento precisa continuar legível; foto de 12 MP cai de ~5 MB para ~1 MB

const chamar = async (acao, corpo) => {
  const r = await fetch(`/api/link-documentos?acao=${acao}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const d = await r.json().catch(() => ({})); // padrao-ok: corpo ilegível cai no erro por status logo abaixo
  if (!r.ok) throw Object.assign(new Error(d.error || 'Não consegui concluir agora. Tente de novo.'), { motivo: d.motivo });
  return d;
};

// Foto grande é reduzida no aparelho. O que o navegador não decodifica (HEIC, PDF) segue como está.
async function reduzirFoto(file) {
  if (!/^image\//.test(file.type) || file.size < 1_200_000) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = url; });
    if (!img?.width) return file;
    const escala = Math.min(1, MAX_LADO / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * escala); c.height = Math.round(img.height * escala);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.88));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'foto'}.jpg`, { type: 'image/jpeg' });
  } finally { URL.revokeObjectURL(url); }
}

const ehToque = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

export default function EnviarDocumentos() {
  const [params] = useSearchParams();
  const codigo = params.get('c') || '';
  const [estado, setEstado] = useState('carregando'); // carregando | pronto | invalido | falha
  const [info, setInfo] = useState(null);
  const [tipo, setTipo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [enviando, setEnviando] = useState('');
  const [erro, setErro] = useState('');
  const [enviados, setEnviados] = useState([]);
  const [camera, setCamera] = useState(false);
  const fotoRef = useRef(null);
  const arquivoRef = useRef(null);

  const abrir = useCallback(async () => {
    setEstado('carregando');
    try {
      const d = await chamar('abrir', { codigo });
      setInfo(d); setEnviados(d.recebidos || []); setEstado('pronto');
      // Link com pedido (17/12): já abre no primeiro documento que falta.
      const pend = (d.pedidos || []).find((t) => !(d.recebidos || []).includes(t));
      if (pend) setTipo(pend);
    } catch (e) { setErro(e.message); setEstado(e.motivo ? 'invalido' : 'falha'); }
  }, [codigo]);
  useEffect(() => { abrir(); }, [abrir]);

  async function enviar(files) {
    const lista = [...(files || [])];
    if (!lista.length || !tipo) return;
    setErro('');
    try {
      for (let i = 0; i < lista.length; i++) {
        setEnviando(lista.length > 1 ? `Enviando ${i + 1} de ${lista.length}…` : 'Enviando…');
        const f = await reduzirFoto(lista[i]);
        if (f.size > MAX_BYTES) throw new Error(`"${f.name}" passa de 20 MB. Envie um arquivo menor ou uma foto.`);
        const p = await chamar('preparar', { codigo, nome: f.name, tamanho: f.size });
        const { error } = await supabase.storage.from('documentos').uploadToSignedUrl(p.path, p.token, f, { contentType: f.type || 'application/octet-stream' });
        if (error) throw new Error('O envio foi interrompido. Verifique a internet e tente de novo.');
        await chamar('confirmar', { codigo, path: p.path, tipo, descricao });
        setEnviados((prev) => [...prev, tipo]);
      }
      // Com pedido: passa sozinho ao próximo que falta (o RG/CNH costuma ter frente e verso — a pessoa reescolhe se precisar).
      const ja = [...enviados, tipo];
      setTipo((info?.pedidos || []).find((t) => !ja.includes(t)) || ''); setDescricao('');
    } catch (e) {
      if (e.motivo) { setErro(e.message); setEstado('invalido'); }
      else setErro(e.name === 'TypeError' ? 'Sem conexão. Verifique a internet e tente de novo.' : e.message);
    }
    setEnviando('');
  }
  const escolheu = (e) => { const fs = [...e.target.files]; e.target.value = ''; enviar(fs); };

  const tela = { minHeight: '100dvh', background: '#f1f5f9', fontFamily: "'Inter', sans-serif", padding: '22px 16px 40px', boxSizing: 'border-box' };
  const caixa = { maxWidth: 480, margin: '0 auto' };
  const giro = <style>{'@keyframes spin { to { transform: rotate(360deg); } }'}</style>;

  if (estado === 'carregando') {
    return <div style={{ ...tela, textAlign: 'center', paddingTop: 100, color: '#64748b' }}><Loader2 size={24} style={{ animation: 'spin 1s linear infinite' }} /><div style={{ marginTop: 10, fontSize: 14 }}>Abrindo…</div>{giro}</div>;
  }
  if (estado !== 'pronto') {
    return (
      <div style={{ ...tela, textAlign: 'center', paddingTop: 90 }}>
        <AlertTriangle size={32} color="#f59e0b" />
        <div style={{ fontWeight: 800, fontSize: 17, color: '#111', marginTop: 12 }}>{estado === 'invalido' ? erro : 'Não consegui abrir agora'}</div>
        <p style={{ fontSize: 14, color: '#64748b', lineHeight: 1.6 }}>{estado === 'invalido' ? 'Peça um novo link a quem enviou este para você.' : erro}</p>
        {estado === 'falha' && <button onClick={abrir} style={{ padding: '12px 22px', border: 'none', borderRadius: 11, background: '#0D63DB', color: '#fff', fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>Tentar de novo</button>}
      </div>
    );
  }

  const nomeTipo = Object.fromEntries(info.tipos);
  const pedidos = info.pedidos || [];
  // Com pedido, os tipos pedidos vêm primeiro na lista; os outros continuam disponíveis (o cliente pode ter mais).
  const tiposOrdem = pedidos.length ? [...info.tipos.filter(([v]) => pedidos.includes(v)), ...info.tipos.filter(([v]) => !pedidos.includes(v))] : info.tipos;
  const contagem = enviados.reduce((m, t) => ({ ...m, [t]: (m[t] || 0) + 1 }), {});
  const travado = !tipo || !!enviando;
  const botao = (principal) => ({
    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9, padding: '15px 14px', borderRadius: 12, fontWeight: 800, fontSize: 15, fontFamily: 'inherit',
    border: principal ? 'none' : '1.5px solid #0D63DB', background: principal ? '#0D63DB' : '#fff', color: principal ? '#fff' : '#0D63DB', opacity: travado ? 0.45 : 1, cursor: travado ? 'default' : 'pointer',
  });
  const campo = { width: '100%', padding: '13px 12px', border: '1px solid #cbd5e1', borderRadius: 11, fontSize: 16, boxSizing: 'border-box', background: '#fff', color: '#111', fontFamily: 'inherit' };
  const rotulo = { display: 'block', fontSize: 13.5, fontWeight: 800, color: '#111', marginBottom: 6 };

  return (
    <div style={tela}>
      <div style={caixa}>
        <div style={{ fontSize: 12, fontWeight: 800, color: '#0D63DB', letterSpacing: 0.4 }}>BidPro Brasil</div>
        <h1 style={{ fontSize: 22, fontWeight: 900, color: '#111', margin: '4px 0 6px' }}>{info.nome ? `${info.nome}, envie seus documentos` : 'Envie seus documentos'}</h1>
        <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.6, margin: '0 0 18px' }}>{pedidos.length ? 'Só precisamos destes documentos. Tire uma foto ou selecione o arquivo de cada um.' : 'Escolha o tipo e tire uma foto ou selecione o arquivo. Repita para cada documento.'}</p>
        {pedidos.length > 0 && (
          <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 14, padding: '12px 14px', marginBottom: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#1e3a8a', marginBottom: 6 }}>O que falta</div>
            {pedidos.map((t) => {
              const ok = enviados.includes(t);
              return (
                <button key={t} type="button" onClick={() => !enviando && setTipo(t)}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'none', border: 'none', padding: '5px 0', fontSize: 14.5, color: ok ? '#166534' : '#111', fontWeight: tipo === t ? 800 : 600, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit' }}>
                  <span aria-hidden style={{ width: 20, flexShrink: 0 }}>{ok ? '✅' : '⬜'}</span>{nomeTipo[t] || t}{ok ? ' — recebido' : ''}
                </button>
              );
            })}
            {info.observacao && <div style={{ fontSize: 13, color: '#334155', marginTop: 6, lineHeight: 1.5 }}>{info.observacao}</div>}
          </div>
        )}

        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label htmlFor="tipo-doc" style={rotulo}>Qual documento?</label>
            <select id="tipo-doc" value={tipo} onChange={(e) => { setTipo(e.target.value); setErro(''); }} disabled={!!enviando} style={campo}>
              <option value="">Selecione…</option>
              {tiposOrdem.map(([v, l]) => <option key={v} value={v}>{l}{contagem[v] ? ' (já enviado)' : pedidos.includes(v) ? ' (falta)' : ''}</option>)}
            </select>
          </div>
          {tipo === 'pessoal_outro' && (
            <div>
              <label htmlFor="desc-doc" style={rotulo}>O que é este documento?</label>
              <input id="desc-doc" value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={200} placeholder="Ex.: contrato social" style={campo} />
            </div>
          )}
          {tipo === 'pessoal_rg_cnh' && <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.5 }}>Envie a frente e o verso. Na CNH digital, vale o PDF do aplicativo.</div>}

          <input ref={fotoRef} type="file" accept="image/*" capture="environment" onChange={escolheu} style={{ display: 'none' }} />
          <input ref={arquivoRef} type="file" accept={ACEITA_DOCUMENTO} multiple onChange={escolheu} style={{ display: 'none' }} />
          <button type="button" disabled={travado} onClick={() => (ehToque() ? fotoRef.current?.click() : setCamera(true))} style={botao(true)}>
            {enviando ? <><Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} /> {enviando}</> : <><Camera size={18} /> Tirar foto</>}
          </button>
          <button type="button" disabled={travado} onClick={() => arquivoRef.current?.click()} style={botao(false)}><Paperclip size={18} /> Escolher foto ou arquivo</button>
          {!tipo && !enviando && <div style={{ fontSize: 12.5, color: '#64748b', textAlign: 'center' }}>Selecione o tipo do documento para liberar os botões.</div>}
          {erro && <div role="alert" style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', fontSize: 13.5, color: '#b91c1c', lineHeight: 1.5 }}>{erro}</div>}
        </div>

        {enviados.length > 0 && (
          <div role="status" style={{ background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 16, padding: 16, marginTop: 14 }}>
            <div style={{ fontWeight: 800, fontSize: 14, color: '#166534', marginBottom: 8 }}>Recebemos</div>
            {Object.entries(contagem).map(([t, n]) => (
              <div key={t} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: '#14532d', padding: '4px 0' }}><CheckCircle2 size={16} color="#16a34a" /> {nomeTipo[t] || 'Documento'}{n > 1 ? ` (${n} arquivos)` : ''}</div>
            ))}
            <div style={{ fontSize: 13, color: '#166534', marginTop: 8, lineHeight: 1.5 }}>Se já enviou tudo, pode fechar esta página.</div>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 12, color: '#64748b', marginTop: 18, textAlign: 'center' }}><ShieldCheck size={14} /> Seus documentos ficam visíveis só para a nossa equipe.</div>
      </div>
      <CapturaCamera aberto={camera} modo="documento" titulo="Fotografar documento" onFechar={() => setCamera(false)} onCapturar={(f) => { setCamera(false); enviar([f]); }} />
      {giro}
    </div>
  );
}
