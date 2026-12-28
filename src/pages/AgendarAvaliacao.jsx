import React, { useEffect, useMemo, useState } from 'react';
import { NAVY, LATAO, AZUL } from '../utils/marca';
import { validarNomeCadastro } from '../lib/nome';
import { validarTelefone, limparTelefone, formatarTelefone } from '../lib/telefone';

/**
 * /agendar — avaliação individual de Assessoria (16/12). Pública, sem login, no visual das páginas de campanha
 * (navy + latão, fonte Sora). Lista os horários livres de /api/agenda-avaliacao, a pessoa escolhe e preenche três
 * campos. A confirmação acontece nesta tela, com o link da sala, e chega também por e-mail.
 */
const FONTE = "'Sora', system-ui, -apple-system, sans-serif";
const fmt = (iso, o) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', ...o }).format(new Date(iso));
const hora = (iso) => fmt(iso, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).replace(/^0/, '').replace(':00', 'h').replace(':', 'h');
const maiuscula = (t) => String(t || '').replace(/^./, (c) => c.toUpperCase());
const diaChave = (iso) => fmt(iso, { year: 'numeric', month: '2-digit', day: '2-digit' });

const LINK_CURSO = '/p/curso/76a935f1-6a1c-4d87-bc20-33b1699db330';
const PERGUNTAS = [
  ['objetivo', 'Para que é o imóvel?', [['morar', 'Para eu morar'], ['investir', 'Para investir (alugar ou revender)'], ['clientes', 'Para clientes: sou profissional do ramo']]],
  ['momento', 'O que você quer agora?', [['comprar', 'Que a equipe faça por mim'], ['aprender', 'Aprender a fazer']]],
  ['reserva', 'Quanto você tem disponível hoje?', [['menos_100', 'Menos de R$ 100 mil'], ['100_200', 'De R$ 100 mil a R$ 200 mil'], ['200_400', 'De R$ 200 mil a R$ 400 mil'], ['mais_400', 'Mais de R$ 400 mil']]],
];

export default function AgendarAvaliacao() {
  const [horarios, setHorarios] = useState(null);
  const [erroLista, setErroLista] = useState('');
  const [dia, setDia] = useState(null);
  const [slot, setSlot] = useState(null);
  const [form, setForm] = useState({ nome: '', telefone: '', email: '', cidade: '', objetivo: '', momento: '', reserva: '', resumo: '' });
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [feito, setFeito] = useState(null);
  const [fora, setFora] = useState(null);

  async function carregar() {
    setErroLista('');
    try {
      const r = await fetch('/api/agenda-avaliacao');
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setHorarios(j.horarios || []);
    } catch (e) {
      // "não consegui ler" não pode virar "não há horários": mostra o erro e deixa tentar de novo.
      setErroLista('Não foi possível carregar os horários agora.');
      console.error('[agendar] horários:', e?.message || e);
    }
  }
  useEffect(() => { carregar(); }, []);

  const dias = useMemo(() => {
    const m = new Map();
    for (const h of horarios || []) { const k = diaChave(h.inicio); if (!m.has(k)) m.set(k, []); m.get(k).push(h); }
    return [...m.entries()].map(([k, hs]) => ({ k, hs, iso: hs[0].inicio }));
  }, [horarios]);
  const diaAtual = dias.find((d) => d.k === dia) || dias[0];

  async function enviar(e) {
    e.preventDefault();
    setErro('');
    const n = validarNomeCadastro(form.nome); if (!n.ok) return setErro(n.erro);
    if (!limparTelefone(form.telefone)) return setErro('Informe seu WhatsApp com DDD.');
    const t = validarTelefone(form.telefone); if (!t.ok) return setErro(t.erro);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) return setErro('Digite um e-mail válido.');
    if (form.cidade.trim().length < 2) return setErro('Diga em qual cidade ou região você quer comprar.');
    if (!form.objetivo || !form.momento || !form.reserva) return setErro('Responda as três perguntas sobre a sua compra.');
    setEnviando(true);
    try {
      const origem = new URLSearchParams(window.location.search).get('origem') || '';
      const r = await fetch('/api/agenda-avaliacao', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: slot.id, ...form, origem }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErro(j.error || 'Não foi possível concluir agora.');
        if (r.status === 409) { setSlot(null); carregar(); }
        return;
      }
      if (j.foraDoPerfil) return setFora(j);
      setFeito(j);
    } catch (e2) {
      setErro('Sem conexão. Confira a internet e tente de novo.');
      console.error('[agendar] reserva:', e2?.message || e2);
    } finally { setEnviando(false); }
  }

  const campo = { width: '100%', boxSizing: 'border-box', padding: '13px 14px', border: '1.5px solid #cbd5e1', borderRadius: 10, fontSize: 15, fontFamily: 'inherit', marginBottom: 10, color: '#0f172a', background: '#fff' };

  return (
    <div style={{ minHeight: '100vh', background: NAVY, color: '#EAF0F8', fontFamily: FONTE }}>
      <div style={{ maxWidth: 720, margin: '0 auto', padding: '40px 18px 60px' }}>
        <div style={{ textAlign: 'center', marginBottom: 26 }}>
          <div style={{ fontWeight: 800, letterSpacing: 0.5, fontSize: 18, marginBottom: 18 }}>BidPro <span style={{ color: LATAO }}>Brasil</span></div>
          <div style={{ display: 'inline-block', background: `${LATAO}1F`, border: `1px solid ${LATAO}55`, color: LATAO, fontSize: 11.5, fontWeight: 700, letterSpacing: 1.5, textTransform: 'uppercase', padding: '7px 15px', borderRadius: 30, marginBottom: 16 }}>
            Assessoria · avaliação individual
          </div>
          <h1 style={{ fontSize: 'clamp(26px, 5vw, 36px)', lineHeight: 1.15, margin: '0 0 12px', fontWeight: 800 }}>Vamos olhar o <span style={{ color: LATAO }}>seu caso</span>, juntos</h1>
          <p style={{ fontSize: 15.5, lineHeight: 1.6, color: '#B7C4D6', margin: '0 auto', maxWidth: 540 }}>
            Uma conversa de até 1 hora, online, com o Tarcísio. Você conta o que procura e quanto pretende investir, e a gente mostra como a Assessoria acompanha a sua compra, do edital à posse.
          </p>
        </div>

        <div style={{ background: '#fff', color: '#0f172a', borderRadius: 18, padding: '26px 22px', boxShadow: '0 14px 50px rgba(0,0,0,0.35)' }}>
          {feito ? (
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 40, marginBottom: 6 }}>✅</div>
              <h2 style={{ margin: '0 0 8px', fontSize: 21 }}>Horário confirmado</h2>
              <p style={{ fontSize: 15.5, margin: '0 0 16px' }}><strong>{maiuscula(feito.quando)}</strong></p>
              <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.6, margin: '0 0 16px' }}>
                {!feito.meet ? 'O link para entrar, pelo Google Meet, chega antes da reunião.' : <>{feito.emailEnviado ? 'Mandamos a confirmação e o link da sala para o seu e-mail.' : 'Guarde o link abaixo: é por ele que você entra na conversa.'} No horário, é só entrar pelo Google Meet:</>}
              </p>
              {feito.meet && <a href={feito.meet} target="_blank" rel="noreferrer" style={{ display: 'inline-block', background: AZUL, color: '#fff', textDecoration: 'none', padding: '14px 24px', borderRadius: 12, fontWeight: 800, fontSize: 15 }}>Abrir a sala do Meet</a>}
              {feito.prazo && <p style={{ fontSize: 14, color: '#92400e', lineHeight: 1.6, margin: '16px 0 0' }}>{feito.prazo}</p>}
              <p style={{ fontSize: 13, color: '#64748b', marginTop: 16 }}>Se não puder comparecer, responda o e-mail de confirmação que remarcamos.</p>
            </div>
          ) : fora ? (
            <div style={{ textAlign: 'center' }}>
              <h2 style={{ margin: '0 0 10px', fontSize: 21 }}>Temos um caminho melhor para você agora</h2>
              <p style={{ fontSize: 15, color: '#475569', lineHeight: 1.6, margin: '0 0 16px' }}>{fora.motivo}</p>
              <a href={fora.sugestao === 'investidor_pro' ? '#/planos' : LINK_CURSO} style={{ display: 'inline-block', background: AZUL, color: '#fff', textDecoration: 'none', padding: '14px 24px', borderRadius: 12, fontWeight: 800, fontSize: 15 }}>
                {fora.sugestao === 'investidor_pro' ? 'Conhecer o Investidor Pro' : 'Conhecer o Pronto para Arrematar em 7 Dias'}
              </a>
              {fora.sugestao !== 'investidor_pro' && <p style={{ fontSize: 13.5, margin: '14px 0 0' }}><a href="#/planos" style={{ color: AZUL }}>Ou veja o Investidor Pro, por mensalidade</a></p>}
              <p style={{ fontSize: 13, color: '#64748b', margin: '14px 0 0' }}>Nenhum horário foi reservado. <button type="button" onClick={() => setFora(null)} style={{ background: 'none', border: 'none', padding: 0, color: AZUL, textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>Corrigir as respostas</button></p>
            </div>
          ) : !horarios && !erroLista ? (
            <p style={{ textAlign: 'center', color: '#64748b', margin: '20px 0' }}>Carregando horários…</p>
          ) : erroLista ? (
            <div style={{ textAlign: 'center' }}>
              <p style={{ color: '#991b1b' }}>{erroLista}</p>
              <button type="button" onClick={carregar} style={{ padding: '11px 20px', background: AZUL, color: '#fff', border: 'none', borderRadius: 10, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Tentar de novo</button>
            </div>
          ) : !dias.length ? (
            <p style={{ textAlign: 'center', color: '#475569', lineHeight: 1.6, margin: '12px 0' }}>Todos os horários desta semana já foram reservados. Fale com a gente pelo WhatsApp que encontramos um horário para você.</p>
          ) : (
            <>
              <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 12 }}>1. Escolha o dia</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(118px, 1fr))', gap: 8, marginBottom: 20 }}>
                {dias.map((d) => {
                  const ativo = d.k === diaAtual.k;
                  return (
                    <button key={d.k} type="button" onClick={() => { setDia(d.k); setSlot(null); }}
                      style={{ padding: '11px 8px', borderRadius: 12, cursor: 'pointer', fontFamily: 'inherit', border: `2px solid ${ativo ? NAVY : '#e2e8f0'}`, background: ativo ? NAVY : '#f8fafc', color: ativo ? '#fff' : '#0f172a' }}>
                      <div style={{ fontSize: 12, textTransform: 'capitalize', opacity: 0.8 }}>{fmt(d.iso, { weekday: 'long' }).replace('-feira', '')}</div>
                      <div style={{ fontSize: 19, fontWeight: 800 }}>{fmt(d.iso, { day: '2-digit', month: '2-digit' })}</div>
                      <div style={{ fontSize: 11.5, color: ativo ? LATAO : '#64748b', fontWeight: 700 }}>{d.hs.length} {d.hs.length === 1 ? 'horário' : 'horários'}</div>
                    </button>
                  );
                })}
              </div>

              <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 12 }}>2. Escolha o horário <span style={{ fontWeight: 500, color: '#64748b', fontSize: 13 }}>(horário de Brasília)</span></div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(92px, 1fr))', gap: 8, marginBottom: 20 }}>
                {diaAtual.hs.map((h) => {
                  const ativo = slot?.id === h.id;
                  return (
                    <button key={h.id} type="button" onClick={() => setSlot(h)}
                      style={{ padding: '12px 6px', borderRadius: 10, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 800, fontSize: 16, border: `2px solid ${ativo ? AZUL : '#cbd5e1'}`, background: ativo ? AZUL : '#fff', color: ativo ? '#fff' : '#0f172a' }}>
                      {hora(h.inicio)}
                    </button>
                  );
                })}
              </div>

              {slot && (
                <form onSubmit={enviar}>
                  <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>3. Seus dados</div>
                  <div style={{ fontSize: 13, color: '#475569', marginBottom: 12 }}>{maiuscula(fmt(slot.inicio, { weekday: 'long', day: '2-digit', month: '2-digit' }))}, às {hora(slot.inicio)}</div>
                  <input style={campo} placeholder="Nome e sobrenome" autoComplete="name" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} />
                  <input style={campo} placeholder="WhatsApp com DDD" inputMode="tel" autoComplete="tel" value={form.telefone} onChange={(e) => setForm({ ...form, telefone: formatarTelefone(e.target.value) })} />
                  <input style={campo} placeholder="E-mail" type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                  <div style={{ fontWeight: 800, fontSize: 15, margin: '8px 0 10px' }}>4. Sobre a sua compra</div>
                  <input style={campo} placeholder="Cidade ou região onde quer comprar" value={form.cidade} onChange={(e) => setForm({ ...form, cidade: e.target.value })} />
                  {PERGUNTAS.map(([nome, titulo, opcoes]) => (
                    <select key={nome} aria-label={titulo} style={campo} value={form[nome]} onChange={(e) => setForm({ ...form, [nome]: e.target.value })}>
                      <option value="">{titulo}</option>
                      {opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                    </select>
                  ))}
                  <p style={{ fontSize: 12.5, color: '#64748b', margin: '-2px 0 10px' }}>Conte só o dinheiro que você já tem hoje, sem imóvel ou outro bem que ainda vai vender.</p>
                  <textarea style={{ ...campo, minHeight: 86, resize: 'vertical' }} placeholder="Conte em poucas palavras o que você procura (opcional)" value={form.resumo} onChange={(e) => setForm({ ...form, resumo: e.target.value })} />
                  {erro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: 9, padding: '10px 12px', fontSize: 13, marginBottom: 10 }}>{erro}</div>}
                  <button type="submit" disabled={enviando}
                    style={{ width: '100%', padding: '16px', background: enviando ? '#94a3b8' : AZUL, color: '#fff', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 16.5, cursor: enviando ? 'default' : 'pointer', fontFamily: 'inherit' }}>
                    {enviando ? 'Confirmando…' : 'Confirmar meu horário'}
                  </button>
                  <p style={{ fontSize: 12, color: '#64748b', textAlign: 'center', margin: '10px 0 0' }}>Gratuito e sem compromisso. O link da sala chega no seu e-mail.</p>
                </form>
              )}
            </>
          )}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, marginTop: 22 }}>
          {[['🔎', 'O que você procura', 'Cidade, tipo de imóvel e objetivo: morar, alugar ou revender.'], ['📄', 'Os riscos do lote', 'Edital, matrícula, dívidas e ocupação: o que olhamos antes do lance.'], ['🤝', 'Como acompanhamos', 'Da busca à posse, com o nosso time ao seu lado.']].map(([i, t, d]) => (
            <div key={t} style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.09)', borderRadius: 14, padding: '18px 16px' }}>
              <div style={{ fontSize: 22, marginBottom: 6 }}>{i}</div>
              <div style={{ fontWeight: 800, fontSize: 14.5, marginBottom: 4 }}>{t}</div>
              <div style={{ fontSize: 13, color: '#B7C4D6', lineHeight: 1.55 }}>{d}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
