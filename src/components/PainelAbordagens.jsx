import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';
import { apiCall } from '../utils/apiCall';

// PAINEL DE ABORDAGENS DO WHATSAPP (10/12, dono) — só o dono do sistema (a RPC recusa outro papel).
// Tudo vem do rastro real: o que entrou e saiu pelo número (wa_mensagens), quem da equipe escreveu
// (chamados_mensagens), os lotes (wa_lote_itens) e quem se cadastrou pelo link da IA.
// Zero aqui é zero medido; se a leitura falhar, a tela diz que falhou (não mostra zeros).
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '—');
const minutos = (m) => (m == null ? '—' : m < 60 ? `${m} min` : `${(m / 60).toFixed(1).replace('.', ',')} h`);

function Cartao({ titulo, valor, sub, cor = '#111' }) {
  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: '9px 11px', background: 'white' }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '.03em' }}>{titulo}</div>
      <div style={{ fontSize: 20, fontWeight: 900, color: cor, marginTop: 2 }}>{valor}</div>
      {sub && <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>{sub}</div>}
    </div>
  );
}

export default function PainelAbordagens({ onFechar }) {
  const [dias, setDias] = useState(30);
  const [d, setD] = useState({ estado: 'carregando' });
  const [cancelando, setCancelando] = useState(null);

  const carregar = useCallback(async () => {
    setD({ estado: 'carregando' });
    const { data, error } = await supabase.rpc('wa_painel_abordagens', { p_dias: dias });
    if (error) setD({ estado: 'erro', erro: error.message });
    else setD({ estado: 'ok', ...data });
  }, [dias]);
  useEffect(() => { carregar(); }, [carregar]);

  async function cancelarLote(id) {
    if (!window.confirm(`Cancelar o lote #${id}? Quem ainda não recebeu não recebe mais.`)) return;
    setCancelando(id);
    try {
      const r = await apiCall('/api/atendimento-modelos', { method: 'POST', body: JSON.stringify({ acao: 'cancelar_lote', id }) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.ok) window.alert(j?.error || `Não cancelou (HTTP ${r.status})`);
      await carregar();
    } catch (e) { window.alert(e?.message || 'Falha de rede — nada mudou.'); }
    finally { setCancelando(null); }
  }

  const t = d.totais || {};
  const maxDia = Math.max(1, ...(d.por_dia || []).map((x) => Math.max(x.recebidas, x.enviadas)));
  return (
    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 14 }}>📊 Abordagens no WhatsApp</strong>
        <div style={{ display: 'flex', gap: 4 }}>
          {[7, 30, 90].map((n) => (
            <button key={n} type="button" onClick={() => setDias(n)}
              style={{ padding: '3px 9px', borderRadius: 999, border: '1px solid #e2e8f0', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', background: dias === n ? '#111' : 'white', color: dias === n ? 'white' : '#334155' }}>{n} dias</button>
          ))}
        </div>
        {onFechar && <button type="button" onClick={onFechar} aria-label="Fechar" style={{ marginLeft: 'auto', background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: '#64748b' }}>×</button>}
      </div>

      {d.estado === 'carregando' && <div style={{ fontSize: 12, color: '#64748b' }}>Carregando…</div>}
      {d.estado === 'erro' && <div style={{ fontSize: 12, color: '#b91c1c' }}>⚠️ Não consegui ler o painel: {d.erro}</div>}
      {d.estado === 'ok' && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8, marginBottom: 12 }}>
            <Cartao titulo="Pessoas que escreveram" valor={t.pessoas_que_escreveram} sub={`${t.mensagens_recebidas} mensagens · ${t.conversas_novas} conversas novas`} />
            <Cartao titulo="Vindas de anúncio" valor={t.vindas_de_anuncio} sub="Clique-para-WhatsApp" />
            <Cartao titulo="Respostas da IA" valor={t.respostas_ia} sub={`${t.escaladas_humano} passadas para humano`} />
            <Cartao titulo="Mensagens da equipe" valor={t.mensagens_equipe} />
            <Cartao titulo="Abordados por modelo" valor={t.pessoas_abordadas_por_modelo} sub={`${t.modelos_enviados} modelos enviados`} />
            <Cartao titulo="Responderam ao modelo" valor={pct(t.responderam_modelo_72h, t.pessoas_abordadas_por_modelo)} sub={`${t.responderam_modelo_72h} em até 72 h`} cor="#065f46" />
            <Cartao titulo="Cadastros pelo link da IA" valor={t.cadastros_link_ia} cor="#1e40af" />
            <Cartao titulo="Pediram para sair" valor={t.pediram_para_sair} cor={t.pediram_para_sair ? '#b91c1c' : '#111'} sub={t.falhas_envio ? `${t.falhas_envio} falhas de entrega` : null} />
          </div>

          <div style={{ fontSize: 12, fontWeight: 800, color: '#334155', marginBottom: 6 }}>Por atendente</div>
          {!(d.por_atendente || []).length ? (
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>Ninguém da equipe escreveu no WhatsApp no período.{d.conversas_sem_resposta_humana ? ` ${d.conversas_sem_resposta_humana} conversa(s) de cliente sem resposta humana.` : ''}</div>
          ) : (
            <div style={{ overflowX: 'auto', marginBottom: 12 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, background: 'white' }}>
                <thead><tr style={{ color: '#64748b', textAlign: 'left' }}>
                  {['Atendente', 'Conversas', 'Mensagens', 'Modelos', '1ª resposta (mediana)', 'Sem resposta'].map((h) => <th key={h} style={{ padding: '6px 8px', borderBottom: '1px solid #e2e8f0', fontWeight: 700 }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {d.por_atendente.map((a) => (
                    <tr key={a.nome}>
                      <td style={{ padding: '6px 8px', fontWeight: 700 }}>{a.nome}</td>
                      <td style={{ padding: '6px 8px' }}>{a.conversas}</td>
                      <td style={{ padding: '6px 8px' }}>{a.mensagens}</td>
                      <td style={{ padding: '6px 8px' }}>{a.modelos}</td>
                      <td style={{ padding: '6px 8px' }}>{minutos(a.primeira_resposta_mediana_min)}</td>
                      <td style={{ padding: '6px 8px', color: a.sem_resposta ? '#b91c1c' : '#111' }}>{a.sem_resposta}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ fontSize: 12, fontWeight: 800, color: '#334155', marginBottom: 6 }}>Envios para um público (lotes)</div>
          {!(d.lotes || []).length ? <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>Nenhum lote no período.</div> : (
            <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
              {d.lotes.map((l) => (
                <div key={l.id} style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 9, padding: '7px 10px', fontSize: 12 }}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <b>#{l.id} · {l.modelo}</b>
                    <span style={{ color: '#64748b' }}>{l.publico} · por {l.por} · {new Date(l.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                    <span style={{ marginLeft: 'auto', fontWeight: 800, color: l.status === 'pausado' ? '#b45309' : l.status === 'cancelado' ? '#64748b' : l.status === 'concluido' ? '#065f46' : '#1e40af' }}>{l.status}</span>
                    {['enviando', 'pausado'].includes(l.status) && (
                      <button type="button" disabled={cancelando === l.id} onClick={() => cancelarLote(l.id)}
                        style={{ border: '1px solid #fecaca', background: '#fef2f2', color: '#991b1b', borderRadius: 7, fontSize: 11, fontWeight: 700, padding: '2px 8px', cursor: 'pointer' }}>Cancelar</button>
                    )}
                  </div>
                  <div style={{ color: '#334155', marginTop: 3 }}>
                    {l.enviados} de {l.total} enviados · {l.pendentes} na fila · {l.falhas} falhas · <b style={{ color: '#065f46' }}>{l.responderam} responderam ({pct(l.responderam, l.enviados)})</b>
                  </div>
                </div>
              ))}
            </div>
          )}

          {(d.por_dia || []).length > 0 && (
            <>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#334155', marginBottom: 6 }}>Por dia <span style={{ fontWeight: 500, color: '#64748b' }}>· <span style={{ color: '#0D63DB' }}>■</span> recebidas <span style={{ color: '#075e54' }}>■</span> enviadas</span></div>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 70, background: 'white', border: '1px solid #e2e8f0', borderRadius: 9, padding: '6px 8px' }}>
                {d.por_dia.map((x) => (
                  <div key={x.dia} title={`${new Date(`${x.dia}T12:00:00`).toLocaleDateString('pt-BR')}: ${x.recebidas} recebidas · ${x.enviadas} enviadas`} style={{ flex: 1, display: 'flex', gap: 1, alignItems: 'flex-end', height: '100%' }}>
                    <div style={{ flex: 1, background: '#0D63DB', height: `${(100 * x.recebidas) / maxDia}%`, minHeight: x.recebidas ? 2 : 0, borderRadius: 2 }} />
                    <div style={{ flex: 1, background: '#075e54', height: `${(100 * x.enviadas) / maxDia}%`, minHeight: x.enviadas ? 2 : 0, borderRadius: 2 }} />
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
