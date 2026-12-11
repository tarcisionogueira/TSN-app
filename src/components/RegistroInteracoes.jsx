// REGISTRO DE INTERAÇÕES (12/12, dono): "registro de conversas por dia e por pessoa, que eu possa extrair para
// auditoria e até encaminhar" + "o Cliente 360 registrar toda interação do sistema". Duas peças:
//  - LinhaDoTempoCliente: tudo de UM cliente (sistema, WhatsApp, chat, e-mail, lotes enviados/vistos, indicações,
//    teto, lance, relatórios, cartório, registro, caso), por dia, com filtro de canal e período.
//  - ConversasDoDia: as conversas de WhatsApp de um dia, uma por pessoa (clientes E leads).
// As duas baixam em .txt e encaminham por e-mail (api/admin-usuario-360.js, acao=encaminhar).
import { useState, useEffect } from 'react';
import { apiCall } from '../utils/apiCall';

const CANAIS = {
  whatsapp: 'WhatsApp', chat: 'Chat do site', email: 'E-mail', sistema: 'Sistema', lote_enviado: 'Lote enviado', lote_visto: 'Lote visto',
  oportunidade: 'Indicação', lance: 'Autorização de lance', relatorio: 'Relatório', cartorio: 'Cartório', registro: 'Registro (ONR)', caso: 'Caso',
};
const card = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: '14px 16px' };
const btn = { padding: '5px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' };
const hojeBR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const diaBR = (iso) => new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString().slice(0, 10);
const horaBR = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const dataBR = (d) => d.split('-').reverse().join('/');

function baixar(nome, texto) {
  const url = URL.createObjectURL(new Blob([texto], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = `${nome.replace(/[^\w.-]+/g, '_')}.txt`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function encaminhar({ titulo, texto, userId }, setMsg) {
  const para = window.prompt(`Encaminhar "${titulo}" para qual e-mail?`);
  if (!para) return;
  setMsg('Enviando…');
  try {
    const r = await apiCall('/api/admin-usuario-360', { method: 'POST', body: JSON.stringify({ acao: 'encaminhar', para, titulo, texto, user_id: userId || null }) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok && j.ok ? `Encaminhado para ${para}.` : (j.error || `Erro ${r.status}`));
  } catch (e) { setMsg(String(e?.message || e)); }
}

const cabecalho = (titulo) => `${titulo}\nExportado da plataforma BidPro Brasil em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (horário de Brasília).\nContém dados pessoais protegidos pela LGPD: uso restrito.\n\n`;

export function LinhaDoTempoCliente({ userId, nome }) {
  const [de, setDe] = useState(''); const [ate, setAte] = useState('');
  const [canais, setCanais] = useState([]);
  const [itens, setItens] = useState(null); const [erro, setErro] = useState(null); const [msg, setMsg] = useState('');
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    if (!aberto || !userId) return;
    let vivo = true; setItens(null); setErro(null);
    const q = new URLSearchParams({ linha_do_tempo: userId, ...(de ? { de } : {}), ...(ate ? { ate } : {}) });
    apiCall(`/api/admin-usuario-360?${q}`).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!vivo) return;
      if (!r.ok || !Array.isArray(j.itens)) setErro(j.error || `Erro ${r.status}`); else setItens(j.itens);
    }).catch((e) => vivo && setErro(String(e?.message || e)));
    return () => { vivo = false; };
  }, [aberto, userId, de, ate]);

  const visiveis = (itens || []).filter((i) => !canais.length || canais.includes(i.canal));
  const porDia = visiveis.reduce((m, i) => { const d = diaBR(i.em); (m[d] = m[d] || []).push(i); return m; }, {});
  const dias = Object.keys(porDia).sort().reverse();
  const textoDe = (lista) => [...lista].sort((a, b) => a.em.localeCompare(b.em)).map((i) => `${dataBR(diaBR(i.em))} ${horaBR(i.em)} · ${CANAIS[i.canal] || i.canal} · ${i.tipo || ''}: ${i.resumo || ''}`).join('\n');
  const titulo = (sufixo) => `Interações de ${nome || 'cliente'}${sufixo}`;
  const periodo = de || ate ? ` (${de ? dataBR(de) : 'início'} a ${ate ? dataBR(ate) : 'hoje'})` : '';

  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a', minWidth: 0 }}>Linha do tempo completa — todas as interações</div>
        <button style={btn} onClick={() => setAberto((v) => !v)}>{aberto ? 'Fechar' : 'Abrir'}</button>
      </div>
      {aberto && (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10, fontSize: 12 }}>
            De <input type="date" value={de} onChange={(e) => setDe(e.target.value)} /> até <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
            {itens && <span style={{ color: '#64748b' }}>{visiveis.length} de {itens.length} registros</span>}
            <button style={btn} disabled={!visiveis.length} onClick={() => baixar(titulo(periodo), cabecalho(titulo(periodo)) + textoDe(visiveis))}>Baixar tudo (.txt)</button>
            <button style={btn} disabled={!visiveis.length} onClick={() => encaminhar({ titulo: titulo(periodo), texto: cabecalho(titulo(periodo)) + textoDe(visiveis), userId }, setMsg)}>Encaminhar tudo</button>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {Object.entries(CANAIS).map(([k, v]) => (
              <button key={k} onClick={() => setCanais((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))}
                style={{ ...btn, padding: '3px 10px', fontSize: 11.5, background: canais.includes(k) ? '#0D63DB' : '#fff', color: canais.includes(k) ? '#fff' : '#475569' }}>
                {v} {itens ? `(${itens.filter((i) => i.canal === k).length})` : ''}
              </button>
            ))}
          </div>
          {msg && <div role="status" style={{ fontSize: 12, color: '#0f766e', marginTop: 6 }}>{msg}</div>}
          {erro && <div role="alert" style={{ fontSize: 12, color: '#b91c1c', marginTop: 8 }}>Não consegui ler a linha do tempo: {erro}</div>}
          {!itens && !erro && <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 8 }}>Carregando…</div>}
          {itens && !dias.length && <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 8 }}>Nenhuma interação no filtro.</div>}
          <div style={{ maxHeight: 520, overflowY: 'auto', marginTop: 8 }}>
            {dias.map((d) => (
              <div key={d} style={{ borderTop: '1px solid #f1f5f9', padding: '8px 0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <b style={{ fontSize: 12.5, minWidth: 0 }}>{dataBR(d)} · {porDia[d].length}</b>
                  <span style={{ display: 'flex', gap: 6 }}>
                    <button style={{ ...btn, padding: '2px 8px', fontSize: 11 }} onClick={() => baixar(titulo(` em ${dataBR(d)}`), cabecalho(titulo(` em ${dataBR(d)}`)) + textoDe(porDia[d]))}>Baixar</button>
                    <button style={{ ...btn, padding: '2px 8px', fontSize: 11 }} onClick={() => encaminhar({ titulo: titulo(` em ${dataBR(d)}`), texto: cabecalho(titulo(` em ${dataBR(d)}`)) + textoDe(porDia[d]), userId }, setMsg)}>Encaminhar</button>
                  </span>
                </div>
                {[...porDia[d]].sort((a, b) => a.em.localeCompare(b.em)).map((i, k) => (
                  <div key={k} style={{ fontSize: 12, color: '#334155', padding: '2px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    <span style={{ color: '#94a3b8' }}>{horaBR(i.em)}</span> <b style={{ color: i.canal === 'whatsapp' ? '#15803d' : '#1d4ed8' }}>{CANAIS[i.canal] || i.canal}</b>
                    {i.tipo ? <span style={{ color: '#64748b' }}> · {i.tipo}</span> : null}: {String(i.resumo || '').slice(0, 600)}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function ConversasDoDia({ onAbrirCliente }) {
  const [dia, setDia] = useState(hojeBR());
  const [pessoas, setPessoas] = useState(null); const [erro, setErro] = useState(null);
  const [aberta, setAberta] = useState(null); const [msgs, setMsgs] = useState(null); const [msg, setMsg] = useState('');
  const [mostrar, setMostrar] = useState(false);

  useEffect(() => {
    if (!mostrar) return;
    let vivo = true; setPessoas(null); setErro(null); setAberta(null);
    apiCall(`/api/admin-usuario-360?conversas_dia=${dia}`).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!vivo) return;
      if (!r.ok || !Array.isArray(j.itens)) setErro(j.error || `Erro ${r.status}`); else setPessoas(j.itens);
    }).catch((e) => vivo && setErro(String(e?.message || e)));
    return () => { vivo = false; };
  }, [dia, mostrar]);

  useEffect(() => {
    if (!aberta) return;
    let vivo = true; setMsgs(null);
    apiCall(`/api/admin-usuario-360?conversa=${aberta.telefone}&de=${dia}&ate=${dia}`).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (vivo) setMsgs(r.ok && Array.isArray(j.itens) ? j.itens : { erro: j.error || `Erro ${r.status}` });
    }).catch((e) => vivo && setMsgs({ erro: String(e?.message || e) }));
    return () => { vivo = false; };
  }, [aberta, dia]);

  const quem = (p) => p.nome || `+${p.telefone}`;
  const autor = (m, p) => (m.direcao === 'recebida' ? quem(p) : m.autor === 'ia' ? 'BidPro (IA)' : m.autor === 'equipe' ? 'BidPro (equipe)' : 'BidPro');
  const texto = (p, lista) => lista.map((m) => `${horaBR(m.criado_em)} ${autor(m, p)}: ${m.texto || `[${m.tipo || 'mídia'}]`}`).join('\n');
  const titulo = (p) => `Conversa WhatsApp com ${quem(p)} em ${dataBR(dia)}`;

  return (
    <div style={card}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a', minWidth: 0 }}>Conversas do WhatsApp por dia (clientes e leads)</div>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {mostrar && <input type="date" value={dia} max={hojeBR()} onChange={(e) => e.target.value && setDia(e.target.value)} />}
          <button style={btn} onClick={() => setMostrar((v) => !v)}>{mostrar ? 'Fechar' : 'Abrir'}</button>
        </span>
      </div>
      {mostrar && (
        <>
          {msg && <div role="status" style={{ fontSize: 12, color: '#0f766e', marginTop: 6 }}>{msg}</div>}
          {erro && <div role="alert" style={{ fontSize: 12, color: '#b91c1c', marginTop: 8 }}>Não consegui ler as conversas: {erro}</div>}
          {!pessoas && !erro && <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 8 }}>Carregando…</div>}
          {pessoas && !pessoas.length && <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 8 }}>Nenhuma conversa em {dataBR(dia)}.</div>}
          {(pessoas || []).map((p) => (
            <div key={p.telefone} style={{ borderTop: '1px solid #f1f5f9', padding: '7px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5 }}>
                <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b>{quem(p)}</b>{p.user_id ? ' · cliente' : ' · lead'} · {p.recebidas} recebida(s), {p.enviadas} enviada(s) · {horaBR(p.primeira)}–{horaBR(p.ultima)}</span>
                <span style={{ display: 'flex', gap: 6 }}>
                  {p.user_id && onAbrirCliente && <button style={{ ...btn, padding: '2px 8px', fontSize: 11 }} onClick={() => onAbrirCliente(p.user_id)}>Cliente 360</button>}
                  <button style={{ ...btn, padding: '2px 8px', fontSize: 11 }} onClick={() => setAberta(aberta?.telefone === p.telefone ? null : p)}>{aberta?.telefone === p.telefone ? 'Fechar' : 'Ver conversa'}</button>
                </span>
              </div>
              {aberta?.telefone === p.telefone && (
                <div style={{ marginTop: 6, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px' }}>
                  {!msgs && <div style={{ fontSize: 12, color: '#94a3b8' }}>Carregando…</div>}
                  {msgs?.erro && <div role="alert" style={{ fontSize: 12, color: '#b91c1c' }}>Não consegui ler a conversa: {msgs.erro}</div>}
                  {Array.isArray(msgs) && (
                    <>
                      <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                        <button style={btn} onClick={() => baixar(titulo(p), cabecalho(titulo(p)) + texto(p, msgs))}>Baixar (.txt)</button>
                        <button style={btn} onClick={() => encaminhar({ titulo: titulo(p), texto: cabecalho(titulo(p)) + texto(p, msgs), userId: p.user_id }, setMsg)}>Encaminhar por e-mail</button>
                      </div>
                      <div style={{ maxHeight: 360, overflowY: 'auto' }}>
                        {msgs.map((m, k) => (
                          <div key={k} style={{ fontSize: 12, padding: '2px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: m.direcao === 'recebida' ? '#0f172a' : '#1d4ed8' }}>
                            <span style={{ color: '#94a3b8' }}>{horaBR(m.criado_em)}</span> <b>{autor(m, p)}:</b> {m.texto || `[${m.tipo || 'mídia'}]`}
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
