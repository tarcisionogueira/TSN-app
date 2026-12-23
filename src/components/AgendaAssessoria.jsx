import React from 'react';
import { apiCall } from '../utils/apiCall';

// Horários da reunião de Assessoria (23/12): os mesmos que a IA do WhatsApp e a página /agendar oferecem.
const COR = { livre: ['#ecfdf5', '#047857', 'Livre'], bloqueado: ['#f1f5f9', '#475569', 'Bloqueado'], provisoria: ['#fef9c3', '#854d0e', 'Esperando confirmação'],
  confirmada: ['#dbeafe', '#1d4ed8', 'Confirmada'], reservada: ['#dbeafe', '#1d4ed8', 'Reservada'], analista: ['#ede9fe', '#6d28d9', 'Reunião com analista'] };
const fmt = (iso, o) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', ...o });
const botao = { padding: '6px 10px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', fontSize: 12.5, fontWeight: 700, cursor: 'pointer' };

export default function AgendaAssessoria() {
  const [horarios, setHorarios] = React.useState(null);
  const [msg, setMsg] = React.useState('');
  const [ocupado, setOcupado] = React.useState(false);
  const [aprovar, setAprovar] = React.useState(null); // { id, nome, inicio, reservado_em, texto, bloquear }

  const chamar = React.useCallback(async (corpo) => {
    const r = await apiCall('/api/agenda-equipe', corpo ? { method: 'POST', body: JSON.stringify(corpo) } : {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
    return j;
  }, []);
  const carregar = React.useCallback(async () => {
    try { setHorarios((await chamar()).horarios); } catch (e) { setMsg(`Não consegui ler a agenda: ${e.message}`); }
  }, [chamar]);
  React.useEffect(() => { carregar(); }, [carregar]);

  async function agir(corpo, pronto) {
    setOcupado(true); setMsg('');
    try {
      const j = await chamar(corpo);
      if (j.aprovar) setAprovar({ id: corpo.id, bloquear: true, nome: j.nome, inicio: j.inicio, reservado_em: j.reservado_em, texto: j.texto });
      else {
        setAprovar(null);
        setMsg(corpo.acao === 'cancelar' ? (j.enviado ? 'Reunião cancelada e mensagem enviada.' : `Reunião cancelada. Mensagem não enviada: ${j.motivo}.`) : pronto);
      }
      await carregar();
    } catch (e) { setMsg(e.message); }
    setOcupado(false);
  }

  const dias = new Map();
  for (const h of horarios || []) { const d = fmt(h.inicio, { weekday: 'long', day: '2-digit', month: '2-digit' }); dias.set(d, [...(dias.get(d) || []), h]); }
  return (
    <section style={{ marginBottom: 28 }}>
      <h3 style={{ fontWeight: 800, fontSize: 15, marginBottom: 4 }}>Reuniões da Assessoria</h3>
      <p style={{ fontSize: 13, color: '#64748b', margin: '0 0 12px' }}>Próximos 21 dias, horário de Brasília. Horário bloqueado não é oferecido a ninguém.</p>
      {msg && <div role="status" style={{ fontSize: 13, marginBottom: 12, padding: '8px 12px', background: '#f1f5f9', borderRadius: 8 }}>{msg}</div>}
      {aprovar && (
        <div style={{ border: '1px solid #fde68a', background: '#fffbeb', borderRadius: 12, padding: 14, marginBottom: 16 }}>
          <strong style={{ fontSize: 14 }}>{aprovar.nome} tem reunião em {fmt(aprovar.inicio, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</strong>
          <label htmlFor="agenda-texto" style={{ display: 'block', fontSize: 13, margin: '8px 0 4px' }}>Mensagem que a pessoa recebe no WhatsApp (apague para não enviar):</label>
          <textarea id="agenda-texto" rows={4} value={aprovar.texto} onChange={(e) => setAprovar({ ...aprovar, texto: e.target.value })} style={{ width: '100%', boxSizing: 'border-box', padding: 10, borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 14 }} />
          <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center', margin: '8px 0' }}>
            <input type="checkbox" checked={aprovar.bloquear} onChange={(e) => setAprovar({ ...aprovar, bloquear: e.target.checked })} /> Bloquear o horário depois de cancelar
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button disabled={ocupado} style={{ ...botao, background: '#dc2626', color: '#fff', borderColor: '#dc2626' }}
              onClick={() => agir({ acao: 'cancelar', id: aprovar.id, reservado_em: aprovar.reservado_em, bloquear: aprovar.bloquear, texto: aprovar.texto })}>{aprovar.texto.trim() ? 'Cancelar a reunião e enviar' : 'Cancelar a reunião sem avisar'}</button>
            <button disabled={ocupado} style={botao} onClick={() => setAprovar(null)}>Manter a reunião</button>
          </div>
        </div>
      )}
      {!horarios ? <p style={{ fontSize: 13 }}>{msg ? '' : 'Carregando...'}</p> : [...dias].map(([dia, hs]) => (
        <div key={dia} style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>{dia}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8 }}>
            {hs.map((h) => {
              const [fundo, cor, rotulo] = COR[h.situacao];
              return (
                <div key={h.id} style={{ background: fundo, borderRadius: 10, padding: 10 }}>
                  <div style={{ fontWeight: 800, fontSize: 14 }}>{fmt(h.inicio, { hour: '2-digit', minute: '2-digit' })} <span style={{ color: cor, fontSize: 12 }}>{rotulo}</span></div>
                  {h.nome && <div style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{h.nome}</div>}
                  {h.expira_em && <div style={{ fontSize: 12, color: cor }}>Libera às {fmt(h.expira_em, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</div>}
                  <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                    {h.situacao === 'livre' && <button disabled={ocupado} style={botao} onClick={() => agir({ acao: 'bloquear', id: h.id }, 'Horário bloqueado.')}>Bloquear</button>}
                    {h.situacao === 'bloqueado' && <button disabled={ocupado} style={botao} onClick={() => agir({ acao: 'liberar', id: h.id }, 'Horário liberado.')}>Liberar</button>}
                    {['provisoria', 'reservada'].includes(h.situacao) && <button disabled={ocupado} style={botao} onClick={() => agir({ acao: 'confirmar', id: h.id }, 'Reunião confirmada.')}>Confirmar</button>}
                    {h.reservado_em && <button disabled={ocupado} style={botao} onClick={() => agir({ acao: 'bloquear', id: h.id })}>Cancelar ou trocar</button>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}
