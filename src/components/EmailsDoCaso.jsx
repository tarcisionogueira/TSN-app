import { useEffect, useState } from 'react';
import { Mail, ChevronDown, ChevronUp, Paperclip, Loader2, ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { supabase } from '../utils/supabase';

/**
 * "E-mails do imóvel" na tela do caso (17/12, dono: rastreabilidade de toda a comunicação do imóvel da assessoria).
 * RPC emails_do_caso: e-mails ligados ao caso + envios do mesmo imóvel feitos antes de o caso existir, e as respostas.
 * Só equipe. Anexo abre por URL assinada do bucket `documentos`, como na Caixa de e-mail.
 */
const fmt = (d) => new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

export default function EmailsDoCaso({ casoId, cardStyle }) {
  const [itens, setItens] = useState(null);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState(null);
  const [mostrarTodos, setMostrarTodos] = useState(false);
  const [abrindo, setAbrindo] = useState(null);

  useEffect(() => {
    if (!casoId) return;
    let vivo = true;
    supabase.rpc('emails_do_caso', { p_caso: casoId }).then(({ data, error }) => {
      if (!vivo) return;
      if (error) { setErro(error.message); setItens([]); return; }
      setItens(Array.isArray(data) ? data : []);
    });
    return () => { vivo = false; };
  }, [casoId]);

  async function abrir(arquivo) {
    setAbrindo(arquivo);
    const { data, error } = await supabase.storage.from('documentos').createSignedUrl(arquivo, 3600);
    setAbrindo(null);
    if (error || !data?.signedUrl) { setErro(`Não consegui abrir o anexo: ${error?.message || 'sem link'}`); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  }

  if (itens === null) return null;
  const lista = mostrarTodos ? itens : itens.slice(0, 8);

  return (
    <div style={cardStyle}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <Mail size={18} color="#0D63DB" />
        <div style={{ fontSize: 15, fontWeight: 800, color: '#0f172a' }}>E-mails do imóvel</div>
        <span style={{ fontSize: 11, color: '#64748b' }}>{itens.length} no histórico · visível só para a equipe</span>
      </div>
      {erro && <div style={{ fontSize: 12, color: '#b91c1c', marginBottom: 8 }}>Não consegui ler os e-mails: {erro}</div>}
      {!erro && itens.length === 0 && <div style={{ fontSize: 12, color: '#64748b' }}>Nenhum e-mail registrado para este imóvel ainda.</div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {lista.map((e) => {
          const entrada = e.direcao === 'entrada';
          const anexos = (Array.isArray(e.anexos) ? e.anexos : []).filter((a) => a?.arquivo);
          const quem = entrada ? (e.de_nome || e.de_email) : `para ${(e.para || []).join(', ')}${e.cc?.length ? ` · cc ${e.cc.join(', ')}` : ''}`;
          return (
            <div key={e.id} style={{ border: '1px solid #e2e8f0', borderRadius: 9, padding: '8px 10px', background: entrada ? '#f8fafc' : 'white' }}>
              <button onClick={() => setAberto(aberto === e.id ? null : e.id)} style={{ all: 'unset', cursor: 'pointer', display: 'flex', gap: 8, alignItems: 'flex-start', width: '100%' }}>
                {entrada ? <ArrowDownLeft size={14} color="#16a34a" style={{ marginTop: 2, flex: '0 0 auto' }} /> : <ArrowUpRight size={14} color="#0D63DB" style={{ marginTop: 2, flex: '0 0 auto' }} />}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a', overflowWrap: 'anywhere' }}>{e.assunto || '(sem assunto)'}</div>
                  <div style={{ fontSize: 11, color: '#64748b', overflowWrap: 'anywhere' }}>
                    {fmt(e.criado_em)} · {entrada ? 'recebido de ' : 'enviado '}{quem}{anexos.length ? ` · ${anexos.length} anexo(s)` : ''}
                  </div>
                </div>
                {aberto === e.id ? <ChevronUp size={14} color="#94a3b8" /> : <ChevronDown size={14} color="#94a3b8" />}
              </button>
              {aberto === e.id && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ fontSize: 12, color: '#334155', whiteSpace: 'pre-wrap', lineHeight: 1.5, maxHeight: 340, overflowY: 'auto', overflowWrap: 'anywhere' }}>{e.texto || '(sem texto)'}</div>
                  {anexos.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {anexos.map((a) => (
                        <button key={a.arquivo} onClick={() => abrir(a.arquivo)} disabled={abrindo === a.arquivo}
                          style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '5px 9px', border: '1px solid #cbd5e1', background: 'white', color: '#0f172a', borderRadius: 8, fontSize: 11.5, cursor: 'pointer', maxWidth: '100%' }}>
                          {abrindo === a.arquivo ? <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} /> : <Paperclip size={12} />}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.nome || 'anexo'}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {itens.length > 8 && (
        <button onClick={() => setMostrarTodos(!mostrarTodos)} style={{ marginTop: 8, background: 'none', border: 'none', color: '#0D63DB', fontSize: 12, fontWeight: 700, cursor: 'pointer', padding: 0 }}>
          {mostrarTodos ? 'Mostrar menos' : `Ver todos os ${itens.length}`}
        </button>
      )}
    </div>
  );
}
