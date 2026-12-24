import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';
import { apiCall } from '../utils/apiCall';

// CAMPANHAS DO WHATSAPP (10/12, dono: "uma aba do marketing para gerenciar essas campanhas" no app de
// Atendimento — o Romualdo opera). Campanha = modelo + público + quando (+ repetir a cada N dias). Cada
// rodada vira um lote que o servidor envia aos poucos (seg–sáb, 9h–20h). Números vêm do rastro real
// (wa_lote_itens + status de entrega da Meta + respostas em wa_mensagens). Se a leitura falha, a tela
// diz que falhou — não mostra zeros.
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '—');
const dataBr = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
const nomeModelo = (n) => String(n || '').replace(/_/g, ' ');
const STATUS_LOTE = { enviando: '📤 enviando', concluido: '✅ concluído', cancelado: '⛔ cancelado', pausado: '⏸ pausado' };

function csv(linhas) {
  const cols = ['lote', 'campanha', 'modelo', 'telefone', 'nome', 'origem', 'status', 'motivo', 'enviado_em', 'entrega', 'respondeu', 'pediu_sair'];
  const esc = (v) => {
    const t = v == null ? '' : typeof v === 'boolean' ? (v ? 'sim' : 'não') : String(v);
    return /[";\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  // ";" + BOM: abre direto no Excel em português com acentos certos.
  return '﻿' + [cols.join(';'), ...linhas.map((l) => cols.map((c) => esc(c === 'enviado_em' && l[c] ? dataBr(l[c]) : l[c])).join(';'))].join('\r\n');
}

function Cartao({ titulo, valor, sub, cor = '#111' }) {
  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: '9px 11px', background: 'white' }}>
      <div style={{ fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '.03em' }}>{titulo}</div>
      <div style={{ fontSize: 20, fontWeight: 900, color: cor, marginTop: 2 }}>{valor}</div>
      {sub && <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>{sub}</div>}
    </div>
  );
}

const NOTAS = [['muito_boa', 'Muito boa'], ['regular', 'Regular'], ['nao_gostei', 'Não gostei']];

// Notas e comentários do modelo de avaliação da palestra (23/12).
function AvaliacoesPalestra() {
  const [a, setA] = useState({ estado: 'carregando', sessoes: [] });
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await apiCall('/api/atendimento-modelos?avaliacoes=1');
        const j = await r.json().catch(() => null);
        if (!vivo) return;
        setA(r.ok && j ? { estado: 'ok', sessoes: j.sessoes || [] } : { estado: 'erro', sessoes: [], erro: j?.error || `HTTP ${r.status}` });
      } catch (e) { if (vivo) setA({ estado: 'erro', sessoes: [], erro: e?.message || 'falha de rede' }); }
    })();
    return () => { vivo = false; };
  }, []);
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontSize: 13, fontWeight: 800, margin: '4px 0 6px' }}>Avaliações da palestra</div>
      {a.estado === 'carregando' && <div style={{ fontSize: 12, color: '#64748b' }}>Carregando…</div>}
      {a.estado === 'erro' && <div style={{ fontSize: 12, color: '#b91c1c' }}>⚠️ Não consegui ler as avaliações: {a.erro}</div>}
      {a.estado === 'ok' && !a.sessoes.length && <div style={{ fontSize: 12, color: '#64748b' }}>Nenhuma avaliação recebida ainda.</div>}
      {a.sessoes.map((s) => (
        <div key={s.sessao} style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 10, padding: '8px 11px', marginBottom: 6, fontSize: 12 }}>
          <b>{/^\d{4}-/.test(s.sessao) ? s.sessao.split('-').reverse().join('/') : s.sessao}</b>
          {' · '}{NOTAS.map(([k, l]) => `${l}: ${s[k]}`).join(' · ')}
          {s.comentarios.map((c, i) => (
            <div key={i} style={{ marginTop: 5, color: '#334155', whiteSpace: 'pre-wrap' }}>“{c.texto}” <span style={{ color: '#64748b' }}>{[c.nome, NOTAS.find(([k]) => k === c.nota)?.[1]].filter(Boolean).join(' · ')}</span></div>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function CampanhasWa({ onFechar, onNova }) {
  const [dias, setDias] = useState(30);
  const [d, setD] = useState({ estado: 'carregando' });
  const [ocupado, setOcupado] = useState(null);
  const [aviso, setAviso] = useState(null);

  const carregar = useCallback(async () => {
    setD((x) => ({ ...x, estado: x.estado === 'ok' ? 'atualizando' : 'carregando' }));
    const { data, error } = await supabase.rpc('wa_campanhas_painel', { p_dias: dias });
    if (error) setD({ estado: 'erro', erro: error.message });
    else setD({ estado: 'ok', ...data });
  }, [dias]);
  useEffect(() => { carregar(); }, [carregar]);

  async function postar(corpo, chave) {
    setOcupado(chave); setAviso(null);
    try {
      const r = await apiCall('/api/atendimento-modelos', { method: 'POST', body: JSON.stringify(corpo) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.ok) { setAviso({ erro: true, t: j?.error || `Falhou (HTTP ${r.status})` }); return false; }
      await carregar();
      return true;
    } catch (e) {
      setAviso({ erro: true, t: e?.message || 'Falha de rede' });
      return false;
    } finally {
      setOcupado(null);
    }
  }

  async function alternar(c) {
    if (c.ativa) {
      if (!window.confirm(`Pausar a campanha "${c.nome}"? As próximas rodadas não saem até você retomar (a rodada que já está enviando segue — cancele o lote, se quiser).`)) return;
      await postar({ acao: 'campanha_ativa', id: c.id, ativa: false }, `c${c.id}`);
      return;
    }
    const padrao = c.proximo_em && new Date(c.proximo_em) > new Date() ? c.proximo_em : new Date(Date.now() + 3600_000).toISOString();
    const txt = window.prompt('Retomar a partir de quando? (dd/mm/aaaa hh:mm)', dataBr(padrao).replace(',', ''));
    if (!txt) return;
    const m = /^(\d{2})\/(\d{2})(?:\/(\d{4}))?\s+(\d{1,2}):(\d{2})$/.exec(txt.trim());
    if (!m) { setAviso({ erro: true, t: 'Data no formato dd/mm/aaaa hh:mm' }); return; }
    const quando = new Date(Number(m[3] || new Date().getFullYear()), Number(m[2]) - 1, Number(m[1]), Number(m[4]), Number(m[5]));
    await postar({ acao: 'campanha_ativa', id: c.id, ativa: true, proximo_em: quando.toISOString() }, `c${c.id}`);
  }

  async function cancelarLote(id) {
    if (!window.confirm(`Cancelar o lote #${id}? Quem ainda não recebeu não recebe mais.`)) return;
    await postar({ acao: 'cancelar_lote', id }, `l${id}`);
  }

  async function exportar(args, nomeArquivo) {
    setOcupado(nomeArquivo); setAviso(null);
    try {
      // Paginado: o PostgREST devolve no máx. 1000 por vez. Página com erro = exportação com erro (não um arquivo menor).
      const linhas = [];
      for (let de = 0; de < 50000; de += 1000) {
        const { data, error } = await supabase.rpc('wa_campanhas_exportar', args).range(de, de + 999);
        if (error) throw new Error(error.message);
        linhas.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      if (!linhas.length) { setAviso({ erro: false, t: 'Nada para exportar ainda.' }); return; }
      const url = URL.createObjectURL(new Blob([csv(linhas)], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = `${nomeArquivo}.csv`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      setAviso({ erro: true, t: `Exportação falhou: ${e?.message || e}` });
    } finally {
      setOcupado(null);
    }
  }

  const btn = { padding: '4px 9px', borderRadius: 7, border: '1px solid #e2e8f0', background: 'white', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', color: '#334155' };
  const th = { textAlign: 'left', padding: '6px 8px', fontSize: 10.5, color: '#64748b', textTransform: 'uppercase', fontWeight: 800, borderBottom: '1px solid #e2e8f0', whiteSpace: 'nowrap' };
  const td = { padding: '6px 8px', fontSize: 12, borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' };

  const lotes = d.lotes || [];
  const tot = lotes.reduce((a, l) => ({
    enviados: a.enviados + l.enviados, entregues: a.entregues + l.entregues, lidos: a.lidos + l.lidos,
    responderam: a.responderam + l.responderam, sairam: a.sairam + l.sairam, falhas: a.falhas + l.falhas, pendentes: a.pendentes + l.pendentes,
  }), { enviados: 0, entregues: 0, lidos: 0, responderam: 0, sairam: 0, falhas: 0, pendentes: 0 });

  return (
    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 14, padding: 14, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <strong style={{ fontSize: 15 }}>📣 Campanhas do WhatsApp</strong>
        <span style={{ fontSize: 11.5, color: '#64748b' }}>Cada rodada sai aos poucos, seg–sáb das 9h às 20h.</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          {[7, 30, 90].map((n) => (
            <button key={n} type="button" onClick={() => setDias(n)} style={{ ...btn, background: dias === n ? '#111' : 'white', color: dias === n ? 'white' : '#334155' }}>{n} dias</button>
          ))}
          <button type="button" onClick={onNova} style={{ ...btn, background: '#075e54', color: 'white', border: 'none' }}>+ Nova campanha</button>
          {onFechar && <button type="button" onClick={onFechar} style={{ ...btn, border: 'none', background: 'none', fontSize: 16 }} aria-label="Fechar">×</button>}
        </div>
      </div>

      {aviso && <div style={{ fontSize: 12, marginBottom: 8, padding: '6px 9px', borderRadius: 8, background: aviso.erro ? '#fee2e2' : '#ecfdf5', color: aviso.erro ? '#991b1b' : '#065f46' }}>{aviso.t}</div>}
      {d.estado === 'carregando' && <div style={{ fontSize: 12, color: '#64748b' }}>Carregando…</div>}
      {d.estado === 'erro' && <div style={{ fontSize: 12, color: '#b91c1c' }}>⚠️ Não consegui ler as campanhas: {d.erro} <button type="button" style={btn} onClick={carregar}>Tentar de novo</button></div>}

      {(d.estado === 'ok' || d.estado === 'atualizando') && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(130px, 100%), 1fr))', gap: 8, marginBottom: 12 }}>
            <Cartao titulo={`Enviados (${d.dias}d)`} valor={tot.enviados} sub={tot.pendentes ? `${tot.pendentes} na fila` : 'nenhum na fila'} />
            <Cartao titulo="Entregues" valor={pct(tot.entregues, tot.enviados)} sub={`${tot.entregues} pessoas`} />
            <Cartao titulo="Lidos" valor={pct(tot.lidos, tot.enviados)} sub={`${tot.lidos} pessoas`} />
            <Cartao titulo="Responderam (7d)" valor={pct(tot.responderam, tot.enviados)} sub={`${tot.responderam} pessoas`} cor="#065f46" />
            <Cartao titulo="Pediram para sair" valor={pct(tot.sairam, tot.enviados)} sub={`${tot.sairam} pessoas`} cor={tot.sairam ? '#b91c1c' : '#111'} />
            <Cartao titulo="Falhas" valor={tot.falhas} cor={tot.falhas ? '#b91c1c' : '#111'} />
          </div>

          <div style={{ fontSize: 13, fontWeight: 800, margin: '4px 0 6px' }}>Campanhas</div>
          {!(d.campanhas || []).length ? (
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>Nenhuma campanha ainda. Em “+ Nova campanha”, escolha o público e o modelo, e marque “Agendar” ou “Repetir a cada N dias”.</div>
          ) : (
            <div style={{ overflowX: 'auto', background: 'white', border: '1px solid #e2e8f0', borderRadius: 10, marginBottom: 12 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr>{['Campanha', 'Público', 'Periodicidade', 'Próxima', 'Rodadas', 'Enviados', 'Lidos', 'Responderam', 'Saíram', ''].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {d.campanhas.map((c) => (
                    <tr key={c.id} style={{ opacity: c.ativa ? 1 : 0.6 }}>
                      <td style={td}><b>{c.nome}</b><div style={{ fontSize: 11, color: '#64748b' }}>{nomeModelo(c.modelo)} · por {c.por || '—'}</div></td>
                      <td style={td}>{c.publico_desc || c.publico}</td>
                      <td style={td}>{c.repetir_dias ? `a cada ${c.repetir_dias} dia(s)` : 'uma vez'}</td>
                      <td style={td}>{c.ativa ? dataBr(c.proximo_em) : '⏸ pausada'}</td>
                      <td style={td}>{c.rodadas}</td>
                      <td style={td}>{c.enviados}</td>
                      <td style={td}>{pct(c.lidos, c.enviados)}</td>
                      <td style={td}>{c.responderam} <span style={{ color: '#64748b' }}>({pct(c.responderam, c.enviados)})</span></td>
                      <td style={td}>{c.sairam}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>
                        <button type="button" style={btn} disabled={ocupado === `c${c.id}`} onClick={() => alternar(c)}>{c.ativa ? 'Pausar' : 'Retomar'}</button>{' '}
                        <button type="button" style={btn} disabled={!c.rodadas || ocupado === `campanha-${c.id}`} onClick={() => exportar({ p_campanha: c.id }, `campanha-${c.id}`)}>⬇ CSV</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ fontSize: 13, fontWeight: 800, margin: '4px 0 6px' }}>Envios do período (rodadas e lotes avulsos)</div>
          {!lotes.length ? (
            <div style={{ fontSize: 12, color: '#64748b' }}>Nenhum envio para público nos últimos {d.dias} dias.</div>
          ) : (
            <div style={{ overflowX: 'auto', background: 'white', border: '1px solid #e2e8f0', borderRadius: 10 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr>{['#', 'Criado', 'Campanha / modelo', 'Público', 'Situação', 'Enviados', 'Entregues', 'Lidos', 'Responderam', 'Saíram', 'Falhas', ''].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {lotes.map((l) => (
                    <tr key={l.id}>
                      <td style={td}>{l.id}</td>
                      <td style={td}>{dataBr(l.criado_em)}<div style={{ fontSize: 11, color: '#64748b' }}>{l.por || ''}</div></td>
                      <td style={td}>{l.campanha ? <b>{l.campanha}</b> : <span style={{ color: '#64748b' }}>avulso</span>}<div style={{ fontSize: 11, color: '#64748b' }}>{nomeModelo(l.modelo)}</div></td>
                      <td style={td}>{l.publico}</td>
                      <td style={td}>{STATUS_LOTE[l.status] || l.status}{l.motivo_pausa && <div style={{ fontSize: 11, color: '#b91c1c' }}>{l.motivo_pausa}</div>}</td>
                      <td style={td}>{l.enviados}/{l.total}{l.pendentes ? <div style={{ fontSize: 11, color: '#64748b' }}>{l.pendentes} na fila</div> : null}</td>
                      <td style={td}>{pct(l.entregues, l.enviados)}</td>
                      <td style={td}>{pct(l.lidos, l.enviados)}</td>
                      <td style={td}>{l.responderam}</td>
                      <td style={td}>{l.sairam}</td>
                      <td style={td}>{l.falhas}</td>
                      <td style={{ ...td, whiteSpace: 'nowrap' }}>
                        {['enviando', 'pausado'].includes(l.status) && <><button type="button" style={btn} disabled={ocupado === `l${l.id}`} onClick={() => cancelarLote(l.id)}>Cancelar</button>{' '}</>}
                        <button type="button" style={btn} disabled={ocupado === `lote-${l.id}`} onClick={() => exportar({ p_lote: l.id }, `lote-${l.id}`)}>⬇ CSV</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 8 }}>“Responderam” = escreveu de volta em até 7 dias depois do envio. “Lidos” depende de a pessoa ter a confirmação de leitura ligada (fica abaixo do real).</div>
          <AvaliacoesPalestra />
        </>
      )}
    </div>
  );
}
