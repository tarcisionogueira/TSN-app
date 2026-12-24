import React, { useState, useEffect, useRef } from 'react';
import { MessageCircle, CheckCircle2, Send, Paperclip, Bot, Loader2, ChevronLeft } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { useAuth } from '../contexts/AuthContext';
import { apiCall } from '../utils/apiCall';
import { ACEITA_DOCUMENTO } from '../utils/arquivo';
import { semMarkdown } from '../utils/semMarkdown';
import RespostasRapidas from '../components/RespostasRapidas';

const STATUS = {
  aberto: { label: 'Aberto', cor: '#10b981', bg: '#d1fae5' },
  em_atendimento: { label: 'Em atendimento', cor: '#0D63DB', bg: '#dbeafe' },
  aguardando_atendente: { label: 'Com a equipe', cor: '#b45309', bg: '#fef3c7' },
  finalizado: { label: 'Finalizado', cor: '#64748b', bg: '#f1f5f9' },
};

export default function MeusChamados() {
  const { user, impersonate, effectiveUserId, nome: nomePerfil } = useAuth();
  const [aba, setAba] = useState('abertos');
  const [chamados, setChamados] = useState([]);
  const [chamadoAtivo, setChamadoAtivo] = useState(null);
  const [mensagens, setMensagens] = useState([]);
  const [texto, setTexto] = useState('');
  const [anexos, setAnexos] = useState([]);
  const [enviando, setEnviando] = useState(false);
  const [loadingIA, setLoadingIA] = useState(false);
  const [loading, setLoading] = useState(true);
  const fileRef = useRef();
  const msgEndRef = useRef();

  const nomeUsuario = impersonate?.nome || nomePerfil || user?.user_metadata?.nome || user?.email?.split('@')[0] || 'Cliente';

  useEffect(() => { if (user) carregarChamados(); }, [user?.id, aba]);
  useEffect(() => { msgEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [mensagens]);

  useEffect(() => {
    if (!chamadoAtivo) return;
    const ch = supabase.channel(`mc-${chamadoAtivo.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chamados_mensagens', filter: `chamado_id=eq.${chamadoAtivo.id}` },
        p => setMensagens(prev => prev.find(m => m.id === p.new.id) ? prev : [...prev, p.new]))
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [chamadoAtivo?.id]);

  async function carregarChamados() {
    setLoading(true);
    // 'saudacao' entra AQUI de propósito: para o atendimento ela não é fila, mas para o
    // cliente é uma conversa que existe e espera resposta dele — sumir da lista dele
    // esconderia a mensagem que a IA mandou.
    // 07/11: `aguardando_atendente` (enviado à equipe) não estava em nenhuma aba — a conversa sumia
    // justamente quando o cliente vinha acompanhar a resposta da equipe.
    const statusFiltro = aba === 'abertos' ? ['saudacao', 'aberto', 'em_atendimento', 'aguardando_atendente'] : ['finalizado'];
    // Sob suporte a lista é a do CLIENTE visto — user.id cru mostrava os chamados do admin.
    const { data } = await supabase.from('chamados').select('*').eq('user_id', effectiveUserId || user.id).neq('canal', 'whatsapp') // WhatsApp continua no WhatsApp
      .in('status', statusFiltro).order('atualizado_em', { ascending: false });
    setChamados(data || []);
    setLoading(false);
  }

  async function abrirChamado(c) {
    setChamadoAtivo(c);
    const { data } = await supabase.from('chamados_mensagens').select('*')
      .eq('chamado_id', c.id).order('criado_em', { ascending: true });
    setMensagens(data || []);
  }

  // `opcao` = clique num botão de resposta rápida (Sim/Não, 23/11): envia o texto do botão sem mexer no rascunho.
  async function enviarMensagem(opcao) {
    const rapida = typeof opcao === 'string' ? opcao : null;
    if ((!rapida && !texto.trim() && !anexos.length) || !chamadoAtivo) return;
    // MODO SUPORTE (22/08): esta tela lista os chamados do CLIENTE visto (effectiveUserId), mas
    // a escrita gravava `autor_id: user.id` (admin), `autor_nome` = nome do cliente e
    // `autor_tipo:'cliente'` — ou seja, o admin postava uma mensagem FORJADA como se fosse o
    // cliente, corrompendo o histórico e o SLA (tempo_processo mede min(criado_em) where
    // autor_tipo='cliente'). O admin responde pelo /atendimento, não por aqui. Bloqueado.
    if (impersonate) { alert('Modo suporte: você está vendo os chamados do cliente. Para responder, use a tela de Atendimento.'); return; }
    setEnviando(true);
    const { data: msg, error: errMsg } = await supabase.from('chamados_mensagens').insert({
      chamado_id: chamadoAtivo.id, autor_id: user.id, autor_nome: nomeUsuario,
      autor_tipo: 'cliente', conteudo: rapida || texto || '[anexo]', anexos: rapida ? [] : anexos,
    }).select().single();
    if (errMsg) {
      alert('Erro ao enviar mensagem. Tente novamente.');
      setEnviando(false);
      return;
    }
    const novaLista = msg ? [...mensagens, msg] : mensagens;
    setMensagens(novaLista);
    if (!rapida) { setTexto(''); setAnexos([]); }
    await supabase.from('chamados').update({ atualizado_em: new Date().toISOString() }).eq('id', chamadoAtivo.id);
    // Com pessoa na conversa a IA não entra (o widget já fazia isso; esta tela respondia por cima).
    if (['em_atendimento', 'aguardando_atendente'].includes(chamadoAtivo.status)) {
      if (chamadoAtivo.tipo === 'juridico_cliente' && msg) {
        const rc = await apiCall('/api/atendimento-canal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ acao: 'encaminhar', chamado_id: chamadoAtivo.id, mensagem_id: msg.id }) }).catch(() => null);
        if (!rc?.ok) alert('A mensagem ficou registrada, mas o e-mail ao advogado não saiu. Peça ajuda à equipe.');
      }
      setEnviando(false);
      return;
    }
    // Aciona IA
    setLoadingIA(true);
    try {
      const res = await apiCall('/api/chat-suporte', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chamado_id: chamadoAtivo.id, mensagens: novaLista }),
      });
      if (!res.ok) throw new Error(`chat-suporte HTTP ${res.status}`);
      const j = await res.json();
      // 07/11: o servidor grava a resposta e escala sozinho quando recebe o chamado (ver api/chat-suporte.js).
      if (j.gravado || j.chamado) {
        if (j.chamado) setChamadoAtivo(j.chamado);
        await abrirChamado(j.chamado || chamadoAtivo);
        setLoadingIA(false); setEnviando(false);
        return;
      }
      const { resposta, escalar, bug } = j;
      if (!resposta) throw new Error('IA sem resposta');
      const { error: eIa } = await supabase.from('chamados_mensagens').insert({
        chamado_id: chamadoAtivo.id, autor_tipo: 'ia',
        autor_nome: 'Fred · Assistente BidPro', conteudo: resposta, anexos: [], ...(j.opcoes ? { opcoes: j.opcoes } : {}),
      });
      if (eIa) console.error('[meus-chamados] resposta da IA não gravada', eIa.message);
      if (escalar) await passarParaEquipe(bug);
    } catch (e) {
      // 07/11: o `catch` era vazio — IA fora do ar = cliente sem resposta e sem aviso. Agora vai para a equipe.
      console.error('[meus-chamados] IA falhou', e?.message);
      const { error: eAviso } = await supabase.from('chamados_mensagens').insert({
        chamado_id: chamadoAtivo.id, autor_tipo: 'ia', autor_nome: 'Fred · Assistente BidPro',
        conteudo: 'Não consegui processar sua mensagem no momento. Passei a sua conversa para a nossa equipe.', anexos: [],
      });
      if (eAviso) console.error('[meus-chamados] aviso de falha não gravado', eAviso.message);
      await passarParaEquipe(false);
    }
    setLoadingIA(false);
    setEnviando(false);
  }

  // Mesma passagem do widget (ChatSuporte): status `aguardando_atendente` + e-mail à equipe, no servidor.
  async function passarParaEquipe(bug) {
    try {
      if (bug) {
        const { error: eB } = await supabase.from('chamados').update({ tipo: 'bug' }).eq('id', chamadoAtivo.id);
        if (eB) console.error('[meus-chamados] marca de bug não gravada', eB.message);
      }
      const r = await apiCall('/api/atendimento-canal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'transferir', chamado_id: chamadoAtivo.id, destino: 'equipe' }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (j.chamado) setChamadoAtivo(j.chamado);
    } catch (e) {
      console.error('[meus-chamados] passagem à equipe falhou', e?.message);
      alert('Não consegui chamar a equipe automaticamente. Abra o Atendimento e toque em "Equipe de atendimento".');
    }
  }

  function handlePaste(e) {
    for (const item of e.clipboardData?.items || []) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = ev => setAnexos(p => [...p, { tipo: 'imagem', url: ev.target.result, nome: 'screenshot.png' }]);
        reader.readAsDataURL(item.getAsFile());
      }
    }
  }

  function handleFile(e) {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => setAnexos(p => [...p, { tipo: file.type.startsWith('image/') ? 'imagem' : 'arquivo', url: ev.target.result, nome: file.name }]);
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  const fmtData = d => new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
  const fmtHora = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  // Vista de conversa aberta
  if (chamadoAtivo) {
    const s = STATUS[chamadoAtivo.status] || STATUS.aberto;
    return (
      <div style={{ maxWidth: 760, margin: '0 auto', padding: '24px 20px' }}>
        <button onClick={() => { setChamadoAtivo(null); carregarChamados(); }}
          style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, fontSize: 13, cursor: 'pointer', marginBottom: 16, padding: 0 }}>
          <ChevronLeft size={16} /> Voltar aos chamados
        </button>

        <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', overflow: 'hidden' }}>
          {/* Cabeçalho do chamado */}
          <div style={{ padding: '16px 20px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#111111', lineHeight: 1.3 }}>{chamadoAtivo.titulo}</h2>
              <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 3 }}>Aberto em {fmtData(chamadoAtivo.criado_em)}</div>
            </div>
            <span style={{ fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 20, background: s.bg, color: s.cor, whiteSpace: 'nowrap', marginLeft: 12 }}>{s.label}</span>
          </div>

          {/* Mensagens */}
          <div style={{ padding: '20px', maxHeight: 460, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            {mensagens.map(m => (
              <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: m.autor_tipo === 'cliente' ? 'flex-end' : 'flex-start' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                  {m.autor_tipo !== 'cliente' && (
                    <div style={{ width: 20, height: 20, borderRadius: '50%', background: m.autor_tipo === 'ia' ? '#0D63DB' : '#059669', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Bot size={11} color="white" />
                    </div>
                  )}
                  <span style={{ fontSize: 11, color: '#94a3b8' }}>
                    {m.autor_tipo === 'ia' ? 'Fred · Assistente BidPro' : m.autor_tipo === 'atendente' ? (m.autor_nome || 'Equipe BidPro Brasil') : 'Você'} · {fmtHora(m.criado_em)}
                  </span>
                </div>
                <div style={{
                  maxWidth: '78%', padding: '11px 15px',
                  borderRadius: m.autor_tipo === 'cliente' ? '16px 16px 4px 16px' : '4px 16px 16px 16px',
                  background: m.autor_tipo === 'cliente' ? '#0D63DB' : m.autor_tipo === 'ia' ? '#f0f9ff' : '#f0fdf4',
                  color: m.autor_tipo === 'cliente' ? 'white' : '#111111',
                  fontSize: 14, lineHeight: 1.6,
                  border: m.autor_tipo !== 'cliente' ? `1px solid ${m.autor_tipo === 'ia' ? '#bae6fd' : '#86efac'}` : 'none',
                  whiteSpace: 'pre-wrap', overflowWrap: 'break-word',
                }}>
                  {m.autor_tipo === 'ia' ? semMarkdown(m.conteudo) : m.conteudo}
                  {(m.anexos || []).filter((a) => !/_wa$/.test(a.tipo || '')).map((a, i) => a.tipo === 'imagem'
                    ? <img key={i} src={a.url} alt={a.nome} style={{ maxWidth: 220, display: 'block', marginTop: 8, borderRadius: 8 }} />
                    : <a key={i} href={a.url} download={a.nome} style={{ display: 'block', marginTop: 6, fontSize: 12, color: m.autor_tipo === 'cliente' ? 'rgba(255,255,255,0.9)' : '#0D63DB', textDecoration: 'underline' }}>{a.nome}</a>
                  )}
                </div>
              </div>
            ))}
            {!impersonate && <RespostasRapidas mensagens={mensagens} bloqueado={chamadoAtivo.status === 'finalizado' || loadingIA || enviando} onEscolher={enviarMensagem} />}
            {loadingIA && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#64748b', fontSize: 12 }}>
                <div style={{ width: 20, height: 20, borderRadius: '50%', background: '#0D63DB', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Bot size={11} color="white" />
                </div>
                <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> Respondendo…
              </div>
            )}
            <div ref={msgEndRef} />
          </div>

          {/* Input, só para chamados abertos */}
          {chamadoAtivo.status !== 'finalizado' ? (
            <div style={{ padding: '12px 16px', borderTop: '1px solid #f1f5f9' }}>
              {anexos.length > 0 && (
                <div style={{ display: 'flex', gap: 5, marginBottom: 8, flexWrap: 'wrap' }}>
                  {anexos.map((a, i) => (
                    <div key={i} style={{ position: 'relative' }}>
                      {a.tipo === 'imagem'
                        ? <img src={a.url} alt={a.nome} style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6, border: '2px solid #e2e8f0' }} />
                        : <div style={{ padding: '4px 8px', background: '#f1f5f9', borderRadius: 6, fontSize: 10, color: '#64748b', fontWeight: 600 }}>{a.nome.slice(0, 14)}</div>}
                      <button onClick={() => setAnexos(p => p.filter((_, j) => j !== i))}
                        style={{ position: 'absolute', top: -4, right: -4, background: '#ef4444', color: 'white', border: 'none', borderRadius: '50%', width: 15, height: 15, fontSize: 9, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>×</button>
                    </div>
                  ))}
                </div>
              )}
              {impersonate ? (
                <div style={{ padding: '10px 12px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, fontSize: 12.5, color: '#9a3412' }}>
                  Modo suporte — você está vendo os chamados de <strong>{impersonate?.nome || 'cliente'}</strong>. Responda pela tela de <strong>Atendimento</strong> (aqui a resposta gravaria como se fosse o cliente).
                </div>
              ) : (
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <button onClick={() => fileRef.current?.click()}
                  style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 8, borderRadius: 8 }}>
                  <Paperclip size={16} />
                </button>
                <textarea
                  value={texto} onChange={e => setTexto(e.target.value)} onPaste={handlePaste}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviarMensagem(); } }}
                  placeholder="Digite sua resposta… (Ctrl+V para colar print · Enter para enviar)"
                  rows={2}
                  style={{ flex: 1, padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 10, fontSize: 13, resize: 'none', outline: 'none', fontFamily: 'inherit' }}
                />
                <button onClick={enviarMensagem} disabled={(!texto.trim() && !anexos.length) || enviando}
                  style={{ background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, padding: 10, cursor: 'pointer', display: 'flex', opacity: ((!texto.trim() && !anexos.length) || enviando) ? 0.5 : 1 }}>
                  {enviando ? <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> : <Send size={15} />}
                </button>
                <input ref={fileRef} type="file" accept={ACEITA_DOCUMENTO} style={{ display: 'none' }} onChange={handleFile} />
              </div>
              )}
            </div>
          ) : (
            <div style={{ padding: '12px 20px', background: '#f8fafc', borderTop: '1px solid #f1f5f9', fontSize: 13, color: '#64748b', textAlign: 'center' }}>
              <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 6, color: '#10b981' }} />
              Chamado finalizado, abra um novo chamado se precisar de mais ajuda
            </div>
          )}
        </div>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      </div>
    );
  }

  // Lista de chamados
  return (
    <div style={{ maxWidth: 760, margin: '0 auto', padding: '24px 20px' }}>
      <h1 style={{ margin: '0 0 20px', fontSize: 22, fontWeight: 900, color: '#111111' }}>Meus Chamados</h1>

      {/* Abas */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
        {[['abertos', 'Em aberto'], ['finalizados', 'Finalizados']].map(([k, l]) => (
          <button key={k} onClick={() => setAba(k)}
            style={{ padding: '8px 22px', borderRadius: 10, border: aba !== k ? '1px solid #e2e8f0' : 'none', fontWeight: 700, fontSize: 13, cursor: 'pointer', background: aba === k ? '#0D63DB' : 'white', color: aba === k ? 'white' : '#64748b', transition: 'all 0.15s' }}>
            {l}
          </button>
        ))}
      </div>

      {loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
          <Loader2 size={26} color="#0D63DB" style={{ animation: 'spin 1s linear infinite' }} />
        </div>
      ) : chamados.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '64px 20px', background: 'white', borderRadius: 16, border: '1px solid #e2e8f0' }}>
          <MessageCircle size={44} color="#cbd5e1" style={{ margin: '0 auto 16px' }} />
          <h3 style={{ color: '#475569', fontWeight: 700, margin: '0 0 8px' }}>
            {aba === 'abertos' ? 'Nenhum chamado aberto' : 'Nenhum chamado finalizado'}
          </h3>
          {aba === 'abertos' && (
            <p style={{ color: '#94a3b8', fontSize: 13, margin: 0 }}>
              Clique no botão de chat no canto inferior direito para abrir um chamado.
            </p>
          )}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {chamados.map(c => {
            const s = STATUS[c.status] || STATUS.aberto;
            return (
              <button key={c.id} onClick={() => abrirChamado(c)}
                style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 14, padding: '15px 18px', textAlign: 'left', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', transition: 'box-shadow 0.15s, border-color 0.15s' }}
                onMouseEnter={e => { e.currentTarget.style.boxShadow = '0 4px 14px rgba(0,0,0,0.08)'; e.currentTarget.style.borderColor = '#bfdbfe'; }}
                onMouseLeave={e => { e.currentTarget.style.boxShadow = 'none'; e.currentTarget.style.borderColor = '#e2e8f0'; }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#111111', marginBottom: 5 }}>{c.titulo}</div>
                  <div style={{ fontSize: 12, color: '#94a3b8' }}>
                    Aberto em {fmtData(c.criado_em)}
                    {c.atendente_nome && !['Auto-resolvido','Sistema (inatividade)'].includes(c.atendente_nome) && (
                      <> · Atendido por: <strong style={{ color: '#64748b' }}>{c.atendente_nome}</strong></>
                    )}
                  </div>
                </div>
                <span style={{ fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 20, background: s.bg, color: s.cor, whiteSpace: 'nowrap', marginLeft: 14 }}>{s.label}</span>
              </button>
            );
          })}
        </div>
      )}
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}
