import React from 'react';
import { Check, Copy, Link2, Loader2, MessageCircle, X } from 'lucide-react';
import { supabase } from '../utils/supabase';

// Link para o assessorado enviar os próprios documentos (dono, 15/12). A equipe gera, copia e manda ao cliente.
// 17/12: com `pedidos`, a mensagem já diz o que falta — o cliente não manda de novo o que temos.
const textoDoLink = (d, nomes = []) => nomes.length
  ? `Olá${d.nome ? `, ${d.nome}` : ''}! Para seguirmos com o registro do seu imóvel, falta${nomes.length > 1 ? 'm' : ''}: ${nomes.join(', ')}.${d.observacao ? ` ${d.observacao}` : ''} Envie por este link (foto ou arquivo):\n${d.url}`
  : `Olá${d.nome ? `, ${d.nome}` : ''}! Para enviar seus documentos à BidPro Brasil, abra este link, escolha o tipo e tire uma foto ou selecione o arquivo:\n${d.url}`;

async function chamar(acao, user_id, extra = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  const r = await fetch(`/api/link-documentos?acao=${acao}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` }, body: JSON.stringify({ user_id, ...extra }),
  });
  const d = await r.json().catch(() => ({})); // padrao-ok: corpo ilegível cai no erro por status logo abaixo
  if (!r.ok) throw new Error(d.error || 'Não consegui concluir agora. Tente de novo.');
  return d;
}

// `pedidos` = [[tipo, nome], ...] do que falta (vem da conferência do registro); vazio = link genérico.
export default function LinkDocumentos({ uid, onClose, pedidos = [], observacao = '' }) {
  const [link, setLink] = React.useState(null);
  const [erro, setErro] = React.useState('');
  const [copiado, setCopiado] = React.useState(false);
  const [cancelado, setCancelado] = React.useState(false);

  const gerar = React.useCallback(async () => {
    setErro(''); setLink(null); setCancelado(false); setCopiado(false);
    try { setLink(await chamar('criar', uid, pedidos.length ? { pedidos: pedidos.map(([t]) => t), observacao } : {})); } catch (e) { setErro(e.message); }
  }, [uid]); // gera uma vez por abertura, com o pedido daquele momento
  const jaGerou = React.useRef(false);
  React.useEffect(() => { if (!jaGerou.current) { jaGerou.current = true; gerar(); } }, [gerar]);

  const copiar = async () => {
    try { await navigator.clipboard.writeText(link.url); setCopiado(true); setTimeout(() => setCopiado(false), 2500); }
    catch (e) { console.warn('[link-documentos] copiar:', e?.message || e); setErro('O navegador não deixou copiar. Selecione o link e copie manualmente.'); }
  };
  const cancelar = async () => {
    if (!confirm('Cancelar todos os links de envio deste cliente? Os documentos já recebidos continuam guardados.')) return;
    try { await chamar('cancelar', uid); setCancelado(true); setLink(null); } catch (e) { setErro(e.message); }
  };
  const botao = (bg, cor, borda) => ({ flex: 1, minWidth: 150, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '12px 16px', background: bg, color: cor, border: borda, borderRadius: 11, fontWeight: 800, fontSize: 14, cursor: 'pointer', textDecoration: 'none', fontFamily: 'inherit', boxSizing: 'border-box' });

  return (
    <div onClick={(e) => e.target === e.currentTarget && onClose()} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 10000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '10vh 16px', overflowY: 'auto' }}>
      <div role="dialog" aria-label="Link para enviar documentos" style={{ background: 'white', borderRadius: 16, width: '100%', maxWidth: 480, padding: 22 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontWeight: 900, fontSize: 18, color: '#111', display: 'flex', alignItems: 'center', gap: 8 }}><Link2 size={18} color="#0D63DB" /> Link para enviar documentos</h3>
          <button onClick={onClose} aria-label="Fechar" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}><X size={20} /></button>
        </div>
        <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.6, margin: '0 0 14px' }}>Mande ao cliente. Ele abre sem login, escolhe o tipo do documento e tira uma foto ou seleciona o arquivo. Tudo aparece em Doc. pessoais.</p>
        {pedidos.length > 0 && <div style={{ fontSize: 12.5, color: '#1e3a8a', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '8px 10px', marginBottom: 12, lineHeight: 1.5 }}>O link pede só: <strong>{pedidos.map(([, n]) => n).join(', ')}</strong>{observacao ? `. ${observacao}` : ''}</div>}
        {!link && !erro && !cancelado && <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#64748b', fontSize: 13.5 }}><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Gerando o link…</div>}
        {link && (
          <>
            <input readOnly value={link.url} aria-label="Link" onFocus={(e) => e.target.select()} style={{ width: '100%', padding: '11px 12px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 13, boxSizing: 'border-box', background: '#f8fafc', color: '#111', marginBottom: 12 }} />
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button onClick={copiar} style={botao('#0D63DB', '#fff', 'none')}>{copiado ? <><Check size={16} /> Copiado</> : <><Copy size={16} /> Copiar link</>}</button>
              <a href={`https://wa.me/?text=${encodeURIComponent(textoDoLink(link, pedidos.map(([, n]) => n)))}`} target="_blank" rel="noopener noreferrer" style={botao('#fff', '#15803d', '1.5px solid #86efac')}><MessageCircle size={16} /> Enviar no WhatsApp</a>
            </div>
            <div style={{ fontSize: 12, color: '#64748b', marginTop: 12, lineHeight: 1.6 }}>
              Vale por {link.validade_dias} dias e só serve para este cliente enviar; ninguém vê documentos por ele.{' '}
              <button onClick={cancelar} style={{ background: 'none', border: 'none', padding: 0, color: '#b91c1c', fontWeight: 700, fontSize: 12, cursor: 'pointer', textDecoration: 'underline' }}>Cancelar links</button>
            </div>
          </>
        )}
        {cancelado && <div style={{ fontSize: 13.5, color: '#166534', fontWeight: 700 }}>Links cancelados. <button onClick={gerar} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 800, fontSize: 13.5, cursor: 'pointer' }}>Gerar um novo</button></div>}
        {erro && <div role="alert" style={{ marginTop: 10, background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', fontSize: 13, color: '#b91c1c' }}>{erro} {!link && <button onClick={gerar} style={{ background: 'none', border: 'none', color: '#b91c1c', fontWeight: 800, textDecoration: 'underline', cursor: 'pointer' }}>Tentar de novo</button>}</div>}
        <style>{'@keyframes spin { to { transform: rotate(360deg); } }'}</style>
      </div>
    </div>
  );
}
