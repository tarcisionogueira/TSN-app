// "Conectar Google" (16/12): agenda + salas do Google Meet com transcrição. Volta de api/google-oauth com
// ?google=ok ou ?google=erro&motivo=… no hash da rota.
import { useEffect, useState } from 'react';
import { apiCall } from '../utils/apiCall';

export default function ConectarGoogle() {
  const [st, setSt] = useState(null);
  const [msg, setMsg] = useState('');
  const [indo, setIndo] = useState(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.hash.split('?')[1] || '');
    if (q.get('google') === 'ok') setMsg('✅ Google conectado. As próximas reuniões já saem no Meet com transcrição.');
    else if (q.get('google') === 'erro') setMsg(`❌ Não conectou: ${q.get('motivo') || 'motivo desconhecido'}`);
    (async () => {
      try {
        const r = await apiCall('/api/google-oauth', { method: 'POST', body: JSON.stringify({ acao: 'status' }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
        setSt(j);
      } catch (e) { setSt({ erro: `Não consegui ler a conexão: ${e.message || e}` }); }
    })();
  }, []);

  async function conectar() {
    setIndo(true); setMsg('');
    try {
      const r = await apiCall('/api/google-oauth', { method: 'POST', body: JSON.stringify({}) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.url) throw new Error(j?.error || `HTTP ${r.status}`);
      window.location.href = j.url;
    } catch (e) { setMsg(`❌ ${e.message || e}`); setIndo(false); }
  }

  const ok = st?.meet && !st?.erro;
  return (
    <div style={{ border: `1px solid ${ok ? '#bbf7d0' : '#fde68a'}`, background: ok ? '#f0fdf4' : '#fffbeb', borderRadius: 10, padding: 14, marginBottom: 20 }}>
      <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 4 }}>Google Meet com transcrição</div>
      <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.6 }}>
        {st === null ? 'Conferindo a conexão…'
          : ok ? `Conectado${st.email ? ` como ${st.email}` : ''}. Cada reunião ganha uma sala própria, com transcrição, e o texto é guardado depois.`
          : st.conectado || st.origem === 'vercel'
            ? `A conta Google ${st.meet ? 'está conectada, mas respondeu com erro' : 'está conectada só para a agenda, sem permissão do Meet'}. Conecte de novo.${st.erro ? ` (${st.erro})` : ''}`
            : `Ainda não conectado. Enquanto isso, as reuniões usam a sala de antes, sem transcrição.${st.erro ? ` (${st.erro})` : ''}`}
      </div>
      {st?.client_id_inicio && <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>Cliente OAuth em uso: {st.client_id_inicio}…</div>}
      {msg && <div style={{ fontSize: 13, marginTop: 8 }}>{msg}</div>}
      <button onClick={conectar} disabled={indo}
        style={{ marginTop: 10, padding: '8px 14px', border: 'none', borderRadius: 8, background: '#0D63DB', color: 'white', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
        {indo ? 'Abrindo o Google…' : ok ? 'Reconectar Google' : 'Conectar Google'}
      </button>
    </div>
  );
}
