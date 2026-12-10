import { useEffect, useMemo, useState } from 'react';
import { apiCall } from '../utils/apiCall';
import { casaBusca } from '../utils/buscaTexto';

// MODELOS DE MENSAGEM DO WHATSAPP na tela de Atendimento (10/12, dono).
// Fora da janela de 24 h a Meta só deixa INICIAR conversa por modelo aprovado. Aqui o operador
// escolhe o modelo, preenche os campos, vê a prévia e envia. A lista vem ordenada pelos mais usados
// (a rota soma +1 a cada envio): quanto mais usado, mais no alto.
// Dois usos: dentro de uma conversa (`chamadoId`) ou abrindo conversa nova (número + nome).
const CAT = {
  UTILITY: { label: 'Utilidade · ~R$ 0,04', cor: '#065f46', bg: '#d1fae5' },
  MARKETING: { label: 'Marketing · ~R$ 0,35', cor: '#9a3412', bg: '#ffedd5' },
};
const nomeBonito = (n) => n.replace(/^(abre|lanc|evt)_/, '').replace(/_/g, ' ');
const preencher = (t, v) => String(t || '').replace(/\{\{(\d+)\}\}/g, (_, n) => v[Number(n) - 1] || `[${n}]`);

export default function ModelosWhatsapp({ chamadoId, contatoNome, onEnviado, onFechar }) {
  const novo = !chamadoId;
  const [carga, setCarga] = useState({ estado: 'carregando', modelos: [], janela: null, erro: '' });
  const [busca, setBusca] = useState('');
  const [sel, setSel] = useState(null);
  const [vars, setVars] = useState([]);
  const [botaoUrl, setBotaoUrl] = useState('');
  const [telefone, setTelefone] = useState('');
  const [nome, setNome] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await apiCall(`/api/atendimento-modelos${chamadoId ? `?chamado_id=${encodeURIComponent(chamadoId)}` : ''}`);
        const j = await r.json().catch(() => null);
        if (!vivo) return;
        if (!r.ok || !j) setCarga({ estado: 'erro', modelos: [], janela: null, erro: j?.error || `HTTP ${r.status}` });
        else setCarga({ estado: 'ok', modelos: j.modelos || [], janela: j.janela || null, erro: '' });
      } catch (e) {
        if (vivo) setCarga({ estado: 'erro', modelos: [], janela: null, erro: e?.message || 'falha de rede' });
      }
    })();
    return () => { vivo = false; };
  }, [chamadoId]);

  const lista = useMemo(() => {
    // Busca pelo título, pelo texto inteiro, pelos campos e pelos botões do modelo.
    return carga.modelos.filter((m) => casaBusca(`${nomeBonito(m.nome)} ${m.nome} ${m.corpo} ${m.rotulos.join(' ')} ${m.botoes.join(' ')} ${(CAT[m.categoria] || CAT.MARKETING).label}`, busca));
  }, [carga.modelos, busca]);

  function escolher(m) {
    setSel(m); setMsg(null);
    const primeiro = String((novo ? nome : contatoNome) || '').trim().split(/\s+/)[0] || '';
    setVars(Array.from({ length: m.variaveis }, (_, i) => (i === 0 && /nome/i.test(m.rotulos[0] || '') ? primeiro : '')));
    setBotaoUrl(m.botao_url?.exemplo || '');
  }

  async function enviar() {
    if (!sel || enviando) return;
    if (vars.some((v) => !String(v).trim())) { setMsg({ erro: true, t: 'Preencha todos os campos.' }); return; }
    if (novo && String(telefone).replace(/\D/g, '').length < 10) { setMsg({ erro: true, t: 'Informe o número com DDD.' }); return; }
    setEnviando(true); setMsg(null);
    try {
      const r = await apiCall('/api/atendimento-modelos', {
        method: 'POST',
        body: JSON.stringify({ nome: sel.nome, variaveis: vars, botao_url: botaoUrl || undefined, ...(novo ? { telefone, contato_nome: nome } : { chamado_id: chamadoId }) }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.ok) { setMsg({ erro: true, t: j?.error || `Falhou (HTTP ${r.status})` }); return; }
      setMsg({ erro: false, t: 'Enviado pelo WhatsApp. ✅' });
      onEnviado?.(j);
    } catch (e) {
      setMsg({ erro: true, t: e?.message || 'Falha de rede — nada foi enviado.' });
    } finally {
      setEnviando(false);
    }
  }

  const caixa = { background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, marginBottom: 8, fontSize: 13 };
  const input = { width: '100%', padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' };
  const j = carga.janela;

  return (
    <div style={caixa}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <strong style={{ fontSize: 13 }}>📋 {novo ? 'Nova conversa por modelo' : 'Enviar modelo'}</strong>
        {onFechar && <button type="button" onClick={onFechar} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', fontSize: 16 }} aria-label="Fechar">×</button>}
      </div>

      {j && (
        <div style={{ fontSize: 11.5, marginBottom: 8, padding: '6px 9px', borderRadius: 8, background: j.optout ? '#fee2e2' : j.aberta ? '#ecfdf5' : '#fef3c7', color: j.optout ? '#991b1b' : j.aberta ? '#065f46' : '#92400e' }}>
          {j.optout ? '⛔ Esta pessoa pediu para não receber mensagens. Não envie.'
            : j.aberta ? `🟢 Janela aberta até ${new Date(j.ate).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}: responda em texto livre (grátis). Modelo não é necessário.`
              : '🟡 Janela de 24 h fechada: para falar com esta pessoa, envie um modelo. Quando ela responder, a conversa volta ao texto livre.'}
        </div>
      )}

      {novo && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
          <input style={{ ...input, flex: '1 1 140px' }} placeholder="WhatsApp com DDD (71 99999-9999)" value={telefone} onChange={(e) => setTelefone(e.target.value)} inputMode="tel" />
          <input style={{ ...input, flex: '1 1 140px' }} placeholder="Nome do contato" value={nome} onChange={(e) => setNome(e.target.value)} />
        </div>
      )}

      {carga.estado === 'carregando' && <div style={{ color: '#64748b', fontSize: 12 }}>Carregando modelos aprovados…</div>}
      {carga.estado === 'erro' && <div style={{ color: '#b91c1c', fontSize: 12 }}>⚠️ Não consegui carregar os modelos: {carga.erro}</div>}
      {carga.estado === 'ok' && !carga.modelos.length && (
        <div style={{ color: '#92400e', fontSize: 12 }}>Nenhum modelo aprovado pela Meta ainda. Os enviados para análise aparecem aqui quando forem aprovados.</div>
      )}

      {carga.estado === 'ok' && carga.modelos.length > 0 && !sel && (
        <>
          <input autoFocus style={{ ...input, marginBottom: 4, padding: '9px 12px', fontSize: 13.5 }} placeholder="🔍 Digite para buscar pelo título ou pelo texto do modelo…" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>
            {busca.trim() ? `${lista.length} de ${carga.modelos.length} modelos` : `${carga.modelos.length} modelos · os mais usados primeiro`}
          </div>
          {busca.trim() && !lista.length && <div style={{ fontSize: 12, color: '#92400e', marginBottom: 6 }}>Nenhum modelo com “{busca.trim()}”. Tente outra palavra do texto.</div>}
          <div style={{ maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {lista.map((m) => {
              const c = CAT[m.categoria] || CAT.MARKETING;
              return (
                <div key={m.nome} style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 9, background: '#f8fafc' }}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
                    <span style={{ fontWeight: 800, fontSize: 12.5, color: '#111', textTransform: 'capitalize' }}>{nomeBonito(m.nome)}</span>
                    <span style={{ fontSize: 9.5, fontWeight: 800, padding: '1px 6px', borderRadius: 8, background: c.bg, color: c.cor }}>{c.label}</span>
                    {m.usos > 0 && <span style={{ fontSize: 10, color: '#64748b' }}>usado {m.usos}×</span>}
                    <button type="button" onClick={() => escolher(m)}
                      style={{ marginLeft: 'auto', background: '#075e54', color: 'white', border: 'none', borderRadius: 7, padding: '4px 10px', fontSize: 11.5, fontWeight: 800, cursor: 'pointer' }}>Usar este</button>
                  </div>
                  {/* Texto INTEIRO, como chega no WhatsApp (dono, 10/12): o operador sabe o que está mandando. */}
                  <div style={{ background: '#e7ffdb', borderRadius: 8, padding: '7px 9px', whiteSpace: 'pre-wrap', fontSize: 12, color: '#111', lineHeight: 1.45 }}>
                    {m.corpo.replace(/\{\{(\d+)\}\}/g, (_, n) => `[${m.rotulos[Number(n) - 1] || n}]`)}
                    {m.botoes.length > 0 && <div style={{ marginTop: 6, display: 'flex', gap: 5, flexWrap: 'wrap' }}>{m.botoes.map((b) => <span key={b} style={{ fontSize: 11, background: 'white', borderRadius: 7, padding: '2px 8px', color: '#0a7cff' }}>{b}</span>)}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {sel && (
        <div>
          <button type="button" onClick={() => setSel(null)} style={{ background: 'none', border: 'none', color: '#0D63DB', cursor: 'pointer', fontSize: 12, padding: 0, marginBottom: 6 }}>← outros modelos</button>
          <div style={{ display: 'grid', gap: 6, marginBottom: 8 }}>
            {sel.rotulos.map((r, i) => (
              <input key={r + i} style={input} placeholder={r} value={vars[i] || ''} onChange={(e) => setVars((v) => v.map((x, k) => (k === i ? e.target.value : x)))} />
            ))}
            {sel.botao_url && (
              <input style={input} placeholder={`Final do link do botão (depois de ${sel.botao_url.base})`} value={botaoUrl} onChange={(e) => setBotaoUrl(e.target.value)} />
            )}
          </div>
          <div style={{ background: '#e7ffdb', borderRadius: 9, padding: '8px 10px', whiteSpace: 'pre-wrap', fontSize: 12.5, color: '#111', marginBottom: 8 }}>
            {preencher(sel.corpo, vars)}
            {sel.botoes.length > 0 && <div style={{ marginTop: 6, display: 'flex', gap: 5, flexWrap: 'wrap' }}>{sel.botoes.map((b) => <span key={b} style={{ fontSize: 11, background: 'white', borderRadius: 7, padding: '2px 8px', color: '#0a7cff' }}>{b}</span>)}</div>}
          </div>
          <button type="button" onClick={enviar} disabled={enviando || j?.optout}
            style={{ width: '100%', background: '#075e54', color: 'white', border: 'none', borderRadius: 9, padding: '9px 12px', fontWeight: 800, cursor: 'pointer', opacity: enviando || j?.optout ? 0.6 : 1 }}>
            {enviando ? 'Enviando…' : 'Enviar pelo WhatsApp'}
          </button>
        </div>
      )}
      {msg && <div style={{ marginTop: 8, fontSize: 12, color: msg.erro ? '#b91c1c' : '#065f46' }}>{msg.t}</div>}
    </div>
  );
}
