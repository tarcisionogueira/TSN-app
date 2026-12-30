// AGENDA DAS REUNIÕES DA ASSESSORIA NO ATENDIMENTO (23/12, dono): a grade de 6 horários por dia útil (9h, 10h, 11h, 14h, 15h
// e 16h de Brasília), quem marcou, o link da sala e os leads quentes ainda sem reunião. A equipe marca daqui; a mensagem com
// o link NÃO sai sozinha: a tela entrega o texto pronto e a pessoa envia pela conversa. Depois da reunião, mostra se a
// transcrição chegou e o que a IA aprendeu. Dados e reserva: /api/agenda-reunioes.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Copy, ExternalLink, Loader2, MessageCircle, RefreshCw, Video } from 'lucide-react';
import { apiCall } from '../utils/apiCall';

const TZ = 'America/Sao_Paulo';
const fmt = (iso, o) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, ...o }).format(new Date(iso));
const diaDe = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso));
const hora = (iso) => fmt(iso, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':00', 'h').replace(/^0/, '');
const diaCurto = (iso) => fmt(iso, { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
const quando = (iso) => `${fmt(iso, { weekday: 'long' })}, ${fmt(iso, { day: '2-digit', month: '2-digit' })}, às ${hora(iso)}`;
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const telBonito = (t) => { const d = String(t || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : t || ''; };

const SITUACAO = {
  livre: ['Livre', '#f0fdf4', '#166534', '#bbf7d0'],
  bloqueado: ['Bloqueado', '#f1f5f9', '#64748b', '#e2e8f0'],
  ocupado: ['Ocupado', '#f1f5f9', '#64748b', '#e2e8f0'],
  analista: ['Analista', '#f1f5f9', '#64748b', '#e2e8f0'],
  provisoria: ['A confirmar', '#fffbeb', '#92400e', '#fde68a'],
  confirmada: ['Marcada', '#eff6ff', '#1d4ed8', '#bfdbfe'],
  reservada: ['Reservada', '#eff6ff', '#1d4ed8', '#bfdbfe'],
  faltou: ['Não compareceu', '#fef2f2', '#b91c1c', '#fecaca'],
};
const TRANSCRICAO = {
  pronta: 'Transcrita: a IA do WhatsApp já aprendeu com ela',
  pendente: 'Transcrita: análise da IA em andamento',
  curta: 'Transcrita, mas sem conversa suficiente para aprender',
  falhou: 'Transcrita, mas a análise falhou 5 vezes',
  aguardando: 'Esperando a transcrição do Google',
  sem_transcricao: 'O Google não gerou transcrição',
  sem_sala: 'Sem transcrição: a reunião usou o link fixo',
};
const cartao = { background: 'white', border: '1px solid #e2e8f0', borderRadius: 14, padding: 16, minWidth: 0 };
const titulo = { margin: '0 0 12px', fontSize: 15, fontWeight: 800, color: '#111111' };
const botao = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 40, padding: '0 12px', borderRadius: 9, border: '1px solid #cbd5e1', background: 'white', color: '#334155', fontSize: 13, fontWeight: 700, cursor: 'pointer', textDecoration: 'none', boxSizing: 'border-box' };
const primario = { ...botao, background: '#0D63DB', borderColor: '#0D63DB', color: 'white' };
const campo = { width: '100%', boxSizing: 'border-box', minHeight: 42, padding: '9px 11px', borderRadius: 9, border: '1px solid #cbd5e1', fontSize: 16, color: '#111111', fontFamily: 'inherit' };
const rotulo = { display: 'grid', gap: 4, fontSize: 12.5, fontWeight: 700, color: '#475569', minWidth: 0 };

const textoConvite = (nome, inicio, link) => `${primeiroNome(nome)}, sua reunião ficou para ${quando(inicio)} (horário de Brasília). O link para entrar na hora é este: ${link}\n\n${Date.parse(inicio) - Date.now() > 24 * 3600e3 ? 'Um dia antes eu te mando um lembrete para confirmar a presença. Sem a confirmação até as 20h da véspera, a reunião é cancelada.\n\n' : ''}A conversa é transcrita para registro do seu caso. Se precisar mudar o horário, é só me avisar por aqui.`;

async function chamar(opts) {
  const r = await apiCall('/api/agenda-reunioes', opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
const postar = (body) => chamar({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function Copiar({ texto, children, estilo = botao }) {
  const [estado, setEstado] = useState('');
  return (
    <button type="button" style={estilo} onClick={async () => {
      try { await navigator.clipboard.writeText(texto); setEstado('Copiado'); } catch (e) { console.warn('[agenda] copiar:', e?.message || e); setEstado('Não copiou: selecione o texto'); }
      setTimeout(() => setEstado(''), 2500);
    }}><Copy size={14} /> {estado || children}</button>
  );
}

// Resposta da pessoa ao pedido de confirmação que sai 24 h antes (28/12, dono).
const PRESENCA = {
  confirmou: ['Confirmou', '#dcfce7', '#166534'],
  respondeu: ['Respondeu, veja a conversa', '#fef3c7', '#92400e'],
  sem_resposta: ['Sem resposta', '#fee2e2', '#991b1b'],
};

function Reuniao({ h, agora, aoAbrirConversa, aoMudar }) {
  const [ocupado, setOcupado] = useState(false);
  const [msg, setMsg] = useState('');
  const s = SITUACAO[h.situacao] || SITUACAO.reservada;
  async function criarSala() {
    if (!window.confirm(`Criar uma sala própria, com transcrição, para ${h.nome || 'esta reunião'}?\n\nO link muda. Se a pessoa já recebeu o link antigo pelo WhatsApp, o novo é enviado a ela na hora. Se não der para avisar, a sala não é trocada.`)) return;
    setOcupado(true); setMsg('');
    try { const r = await postar({ acao: 'criar_sala', id: h.id }); setMsg(r.aviso || 'Sala criada. A pessoa ainda não tinha recebido o link.'); await aoMudar(); }
    catch (e) { setMsg(e.message); }
    setOcupado(false);
  }
  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, display: 'grid', gap: 8, alignContent: 'start', minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 14, color: '#111111' }}>{quando(h.inicio)}</strong>
        <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 9px', borderRadius: 20, background: s[1], color: s[2] }}>{s[0]}</span>
        {h.situacao !== 'faltou' && PRESENCA[h.presenca] && <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 9px', borderRadius: 20, background: PRESENCA[h.presenca][1], color: PRESENCA[h.presenca][2] }}>{PRESENCA[h.presenca][0]}</span>}
      </div>
      <div style={{ fontSize: 14, color: '#111111', overflowWrap: 'anywhere' }}><b>{h.nome || 'Sem nome'}</b> <span style={{ color: '#64748b' }}>{telBonito(h.telefone)}</span></div>
      {h.resumo && <div style={{ fontSize: 13, color: '#475569', lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{h.resumo}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {h.meet_url && !h.sala_pendente && <a href={h.meet_url} target="_blank" rel="noopener noreferrer" style={primario}><Video size={15} /> Entrar na reunião</a>}
        {h.meet_url && !h.sala_pendente && <Copiar texto={h.meet_url}>Copiar link</Copiar>}
        {h.meet_url && !h.sala_pendente && <Copiar texto={textoConvite(h.nome, h.inicio, h.meet_url)}>Copiar mensagem</Copiar>}
        {h.chamado_id && <button type="button" style={botao} onClick={() => aoAbrirConversa(h.chamado_id)}><MessageCircle size={14} /> Conversa</button>}
        {Date.parse(h.inicio) <= agora && <BotoesResultado h={h} aoMudar={aoMudar} />}
      </div>
      {!h.sala_propria && h.situacao !== 'faltou' && (
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 9, padding: '9px 11px', fontSize: 12.5, color: '#78350f', lineHeight: 1.5 }}>
          Esta reserva usa o link fixo do horário: a conversa não será transcrita e a IA não aprende com ela.
          <div style={{ marginTop: 8 }}><button type="button" style={botao} disabled={ocupado} onClick={criarSala}>{ocupado ? 'Criando…' : 'Criar sala com transcrição'}</button></div>
        </div>
      )}
      {msg && <div role="status" style={{ fontSize: 12.5, color: '#334155' }}>{msg}</div>}
    </div>
  );
}

/** Como foi a reunião: só depois do horário. Tocar de novo no marcado desfaz. Não manda mensagem à pessoa. */
const RESULTADOS = [['compareceu', 'Compareceu'], ['faltou', 'Faltou'], ['remarcar', 'Remarcar'], ['fechou', 'Fechou']];
function BotoesResultado({ h, aoMudar }) {
  const [ocupado, setOcupado] = useState('');
  const [erro, setErro] = useState('');
  async function marcar(valor) {
    setOcupado(valor); setErro('');
    try { await postar({ acao: 'resultado', id: h.id, resultado: h.resultado === valor ? null : valor }); await aoMudar(); } catch (e) { setErro(e.message); }
    setOcupado('');
  }
  return (
    <div role="group" aria-label="Como foi a reunião" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <span style={{ fontSize: 12.5, color: '#475569' }}>Como foi?</span>
      {RESULTADOS.map(([valor, nome]) => (
        <button key={valor} type="button" aria-pressed={h.resultado === valor} disabled={!!ocupado} onClick={() => marcar(valor)}
          style={h.resultado === valor ? { ...botao, background: '#1d4ed8', borderColor: '#1d4ed8', color: 'white' } : botao}>{ocupado === valor ? 'Gravando…' : nome}</button>
      ))}
      {erro && <span role="alert" style={{ fontSize: 12.5, color: '#b91c1c' }}>{erro}</span>}
    </div>
  );
}

function Marcar({ inicio, pessoa, aoFechar, aoMarcar, aoAbrirConversa }) {
  const [f, setF] = useState({ nome: pessoa?.nome || '', telefone: pessoa?.telefone ? telBonito(pessoa.telefone) : '', email: '', assunto: '' });
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [feito, setFeito] = useState(null);
  const muda = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function salvar(e) {
    e.preventDefault(); setSalvando(true); setErro('');
    try { setFeito(await postar({ acao: 'marcar', inicio, chamado_id: pessoa?.chamado_id || null, ...f })); aoMarcar(); }
    catch (err) { setErro(err.message); }
    setSalvando(false);
  }
  if (feito) {
    const texto = textoConvite(f.nome, inicio, feito.meet_url);
    return (
      <div style={{ ...cartao, borderColor: '#bbf7d0', background: '#f0fdf4', display: 'grid', gap: 10 }}>
        <strong style={{ fontSize: 14.5, color: '#166534' }}>Reunião marcada para {quando(inicio)}.</strong>
        {feito.aviso && <div style={{ fontSize: 13, color: '#92400e' }}>{feito.aviso}</div>}
        {feito.meet_url && <><div style={{ fontSize: 13, color: '#334155' }}>Nada foi enviado. Mande esta mensagem para {primeiroNome(f.nome)}:</div>
        <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 9, padding: 11, fontSize: 13.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: '#111111' }}>{texto}</div></>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {feito.meet_url && <Copiar texto={texto} estilo={primario}>Copiar mensagem</Copiar>}
          {pessoa?.chamado_id && <button type="button" style={botao} onClick={() => aoAbrirConversa(pessoa.chamado_id)}><MessageCircle size={14} /> Abrir a conversa</button>}
          <button type="button" style={botao} onClick={aoFechar}>Fechar</button>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={salvar} style={{ ...cartao, borderColor: '#93c5fd', display: 'grid', gap: 10 }}>
      <strong style={{ fontSize: 14.5, color: '#111111' }}>Marcar reunião: {quando(inicio)}</strong>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))', gap: 10 }}>
        <label style={rotulo}>Nome<input style={campo} value={f.nome} onChange={muda('nome')} required minLength={2} /></label>
        <label style={rotulo}>WhatsApp<input style={campo} value={f.telefone} onChange={muda('telefone')} required={!pessoa?.chamado_id} inputMode="tel" readOnly={!!pessoa?.chamado_id} placeholder={pessoa?.chamado_id ? 'O mesmo da conversa' : 'DDD e número'} /></label>
        <label style={rotulo}>E-mail (opcional)<input style={campo} type="email" value={f.email} onChange={muda('email')} /></label>
      </div>
      <label style={rotulo}>O que a pessoa procura (opcional)<textarea style={{ ...campo, minHeight: 64, resize: 'vertical' }} value={f.assunto} onChange={muda('assunto')} maxLength={1000} /></label>
      {erro && <div role="alert" style={{ fontSize: 13, color: '#b91c1c' }}>{erro}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="submit" style={primario} disabled={salvando}>{salvando ? 'Marcando…' : 'Marcar'}</button>
        <button type="button" style={botao} onClick={aoFechar}>Cancelar</button>
      </div>
    </form>
  );
}

function Feita({ h, aoMudar }) {
  const a = h.analise;
  return (
    <details style={{ borderTop: '1px solid #f1f5f9', padding: '10px 0' }}>
      <summary style={{ cursor: 'pointer', fontSize: 13.5, color: '#111111', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
        <b>{h.nome || 'Sem nome'}</b> · {quando(h.inicio)}{h.resultado && h.resultado !== 'faltou' ? ` · ${RESULTADOS.find(([v]) => v === h.resultado)?.[1]}` : ''}
        <div style={{ fontSize: 12.5, color: h.situacao === 'faltou' ? '#b91c1c' : h.transcricao === 'pronta' ? '#166534' : '#92400e' }}>{h.situacao === 'faltou' ? 'Não compareceu' : TRANSCRICAO[h.transcricao] || h.transcricao}</div>
      </summary>
      <div style={{ fontSize: 13, color: '#334155', lineHeight: 1.6, padding: '8px 0 0 14px', display: 'grid', gap: 5, overflowWrap: 'anywhere' }}>
        {a ? <>
          <div>{a.resumo}</div>
          {a.quer_comprar && <div><b>Quer comprar:</b> {a.quer_comprar}</div>}
          {a.objecoes?.length > 0 && <div><b>Objeções:</b> {a.objecoes.join(' · ')}</div>}
          {a.proximo_passo && <div><b>Combinado:</b> {a.proximo_passo}</div>}
          {a.licao && <div><b>Lição para a IA:</b> {a.licao}</div>}
        </> : h.situacao !== 'faltou' && <div>{h.motivo || 'Ainda sem análise.'}</div>}
        <div><BotoesResultado h={h} aoMudar={aoMudar} /></div>
      </div>
    </details>
  );
}

export default function AgendaReunioes({ pessoaInicial = null, aoAbrirConversa }) {
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [lendo, setLendo] = useState(true);
  const [pessoa, setPessoa] = useState(pessoaInicial);
  const [escolhido, setEscolhido] = useState(null);
  const [diasVisiveis, setDiasVisiveis] = useState(5);
  const [agora, setAgora] = useState(() => Date.now());

  const ler = useCallback(async () => {
    setLendo(true);
    try { setD(await chamar()); setErro(''); setAgora(Date.now()); } catch (e) { setErro(e.message); }
    setLendo(false);
  }, []);
  useEffect(() => { ler(); const t = setInterval(ler, 120000); return () => clearInterval(t); }, [ler]);

  const { proximas, feitas, dias } = useMemo(() => {
    const hs = d?.horarios || []; const fim = (h) => Date.parse(h.inicio) + (h.duracao_min || 60) * 60000;
    const grupos = new Map(); const hoje = diaDe(new Date(agora).toISOString());
    for (const h of hs) { const k = diaDe(h.inicio); if (k >= hoje) grupos.set(k, [...(grupos.get(k) || []), h]); }
    return { proximas: hs.filter((h) => 'nome' in h && fim(h) > agora), feitas: hs.filter((h) => 'nome' in h && fim(h) <= agora).reverse(), dias: [...grupos.values()] };
  }, [d, agora]);
  const livres = dias.flat().filter((h) => h.situacao === 'livre' && Date.parse(h.inicio) > agora).length;

  if (!d) {
    return <div style={{ ...cartao, textAlign: 'center', color: erro ? '#b91c1c' : '#64748b', fontSize: 14 }}>
      {erro ? <>Não consegui ler a agenda ({erro}). <button type="button" style={{ ...botao, marginTop: 10 }} onClick={ler}>Tentar de novo</button></> : <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite', verticalAlign: 'middle' }} /> Lendo a agenda…</>}
    </div>;
  }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#111111', display: 'flex', alignItems: 'center', gap: 8 }}><CalendarDays size={18} /> Reuniões da Assessoria</h2>
        <span style={{ fontSize: 13, color: '#64748b', flex: '1 1 200px' }}>{proximas.length} marcada(s) · {livres} horários livres · horário de Brasília</span>
        <button type="button" style={botao} onClick={ler} disabled={lendo}><RefreshCw size={14} /> {lendo ? 'Lendo…' : 'Atualizar'}</button>
      </div>
      {erro && <div role="alert" style={{ fontSize: 13, color: '#b91c1c' }}>A última atualização falhou ({erro}). O que está na tela pode estar desatualizado.</div>}

      <section style={cartao}>
        <h3 style={titulo}>Próximas reuniões</h3>
        {proximas.length ? <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))', gap: 12 }}>
          {proximas.map((h) => <Reuniao key={h.id} h={h} agora={agora} aoAbrirConversa={aoAbrirConversa} aoMudar={ler} />)}
        </div> : <div style={{ fontSize: 13.5, color: '#64748b' }}>Nenhuma reunião marcada.</div>}
      </section>

      <section id="agenda-horarios" style={{ ...cartao, scrollMarginTop: 90 }}>
        <h3 style={titulo}>Horários {pessoa ? `para ${pessoa.nome || telBonito(pessoa.telefone) || 'a pessoa escolhida'}` : ''}</h3>
        <div style={{ fontSize: 13, color: '#64748b', marginBottom: 12 }}>
          Toque num horário livre para marcar.{pessoa && <> <button type="button" onClick={() => { setPessoa(null); setEscolhido(null); }} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', padding: 4 }}>Marcar para outra pessoa</button></>}
        </div>
        <div style={{ display: 'grid', gap: 10 }}>
          {dias.slice(0, diasVisiveis).map((hs) => (
            <div key={hs[0].id} style={{ display: 'grid', gap: 8, borderTop: '1px solid #f1f5f9', paddingTop: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#334155', textTransform: 'capitalize' }}>{diaCurto(hs[0].inicio)}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: 8 }}>
                {hs.map((h) => {
                  const passou = Date.parse(h.inicio) <= agora; const pode = h.situacao === 'livre' && !passou;
                  const s = passou && !('nome' in h) ? ['Passou', '#f8fafc', '#94a3b8', '#e2e8f0'] : SITUACAO[h.situacao] || SITUACAO.reservada;
                  const sel = escolhido === h.inicio;
                  return (
                    <button key={h.id} type="button" disabled={!pode} aria-pressed={sel} onClick={() => setEscolhido(sel ? null : h.inicio)}
                      style={{ minHeight: 54, minWidth: 0, padding: '7px 8px', borderRadius: 10, border: `${sel ? 2 : 1}px solid ${sel ? '#0D63DB' : s[3]}`, background: s[1], color: s[2], cursor: pode ? 'pointer' : 'default', fontFamily: 'inherit', textAlign: 'center' }}>
                      <div style={{ fontSize: 14.5, fontWeight: 800 }}>{hora(h.inicio)}</div>
                      <div style={{ fontSize: 11.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{'nome' in h ? primeiroNome(h.nome) || s[0] : s[0]}</div>
                    </button>
                  );
                })}
              </div>
              {escolhido && hs.some((h) => h.inicio === escolhido) && (
                <Marcar key={`${escolhido}-${pessoa?.chamado_id || ''}`} inicio={escolhido} pessoa={pessoa} aoFechar={() => { setEscolhido(null); setPessoa(null); }} aoMarcar={ler} aoAbrirConversa={aoAbrirConversa} />
              )}
            </div>
          ))}
        </div>
        {dias.length > diasVisiveis && <button type="button" style={{ ...botao, marginTop: 12 }} onClick={() => setDiasVisiveis((n) => n + 5)}>Mostrar mais dias</button>}
      </section>

      <section style={cartao}>
        <h3 style={titulo}>Leads quentes sem reunião ({d.quentes.length})</h3>
        <div style={{ fontSize: 13, color: '#64748b', marginBottom: 6 }}>Pediram assessoria ou querem arrematar já, e falaram nos últimos 30 dias.</div>
        {d.quentes.map((q) => (
          <div key={q.telefone} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid #f1f5f9', padding: '9px 0' }}>
            <div style={{ flex: '1 1 180px', minWidth: 0, fontSize: 13.5, color: '#111111', overflowWrap: 'anywhere' }}>
              <b>{q.nome || telBonito(q.telefone)}</b>{q.temperatura === 'quente' ? ' 🔥' : ''}
              <div style={{ fontSize: 12, color: '#64748b' }}>Falou em {fmt(q.ultima_msg_em, { day: '2-digit', month: '2-digit' })} às {hora(q.ultima_msg_em)}</div>
            </div>
            {q.chamado_id && <button type="button" style={botao} onClick={() => aoAbrirConversa(q.chamado_id)}><ExternalLink size={14} /> Conversa</button>}
            <button type="button" style={pessoa?.telefone === q.telefone ? primario : botao} onClick={() => { setPessoa(q); setEscolhido(null); document.getElementById('agenda-horarios')?.scrollIntoView({ behavior: 'smooth' }); }}>Escolher horário</button>
          </div>
        ))}
      </section>

      <section style={cartao}>
        <h3 style={titulo}>Reuniões passadas (14 dias)</h3>
        {feitas.length ? feitas.map((h) => <Feita key={h.id} h={h} aoMudar={ler} />) : <div style={{ fontSize: 13.5, color: '#64748b' }}>Nenhuma reunião nos últimos 14 dias.</div>}
      </section>
    </div>
  );
}
