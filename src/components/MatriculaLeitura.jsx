import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, ExternalLink, RefreshCw, FileSearch } from 'lucide-react';
import { apiCall } from '../utils/apiCall';

/**
 * MATRÍCULA DE LEITURA (10/12, pedido do dono) — só equipe.
 *  · Mostra a matrícula que temos do imóvel, a DATA DE EMISSÃO e se passou do prazo
 *    (app_config.matricula_prazo_dias). Sem data, diz "data não informada" — não presume em dia.
 *  · Admin pede a matrícula atualizada pela ONR (matrícula online, gasta créditos do convênio).
 *    A ONR devolve um link de visualização (24 h); a equipe salva o PDF e anexa como Matrícula.
 * Endpoint: /api/onr-matricula.
 */
const inp = { padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' };
const btn = (bg, cor = 'white') => ({ padding: '7px 12px', border: bg === 'white' ? '1px solid #cbd5e1' : 'none', borderRadius: 8, background: bg, color: cor, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 });
const dt = (v) => (v ? new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString('pt-BR') : '');
const fmt = (v) => (v == null ? '' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export default function MatriculaLeitura({ imovelId, arrematadoId = null, onMudou }) {
  const [st, setSt] = useState(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [dataEmissao, setDataEmissao] = useState('');
  const [pedido, setPedido] = useState(null); // { matricula, uf, cidade, cartorios, idCartorio }
  const [resultado, setResultado] = useState(null);

  const carregar = useCallback(async () => {
    setErro('');
    try {
      const q = imovelId ? `imovel_id=${imovelId}${arrematadoId ? `&arrematado_id=${arrematadoId}` : ''}` : `arrematado_id=${arrematadoId}`;
      const r = await apiCall(`/api/onr-matricula?${q}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      setSt(j);
      setDataEmissao(j.matricula_anexo?.data_documento || '');
    } catch (e) { setErro(e.message || 'Não foi possível ler a matrícula deste imóvel.'); }
  }, [imovelId, arrematadoId]);
  useEffect(() => { if (imovelId || arrematadoId) carregar(); }, [imovelId, arrematadoId, carregar]);

  const post = async (chave, body) => {
    setOcupado(chave); setErro('');
    try {
      const r = await apiCall('/api/onr-matricula', { method: 'POST', body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      if (j.ok === false) throw new Error(j.erro || 'A ONR recusou o pedido.');
      return j;
    } catch (e) { setErro(e.message); return null; } finally { setOcupado(''); }
  };

  if (!imovelId && !arrematadoId) return null;
  if (!st && !erro) return <div style={{ fontSize: 12, color: '#64748b' }}><Loader2 size={13} style={{ animation: 'spin 1s linear infinite', verticalAlign: -2 }} /> Lendo a matrícula do imóvel…</div>;

  const a = st?.matricula_anexo;
  const prazo = st?.prazo_dias || 90;
  const selo = !a
    ? { t: 'Nenhuma matrícula anexada', c: '#92400e', b: '#fef3c7' }
    : a.idade_dias == null
      ? { t: 'Data de emissão não informada', c: '#92400e', b: '#fef3c7' }
      : st.desatualizada
        ? { t: `Desatualizada: emitida há ${a.idade_dias} dias (prazo ${prazo})`, c: '#9a3412', b: '#ffedd5' }
        : { t: `Em dia: emitida há ${a.idade_dias} dias`, c: '#166534', b: '#dcfce7' };

  const abrirPedido = () => {
    setResultado(null);
    setPedido({ matricula: st?.imovel?.numero_matricula || '', uf: st?.imovel?.uf || '', cidade: st?.imovel?.cidade || '', cartorios: null, idCartorio: '' });
  };
  const buscarCartorios = async () => {
    const j = await post('cart', { acao: 'cartorios', uf: pedido.uf, cidade: pedido.cidade });
    if (j) setPedido((p) => ({ ...p, cartorios: j.cartorios || [], daCidade: j.da_cidade, idCartorio: j.cartorios?.length === 1 ? String(j.cartorios[0].id) : '' }));
  };
  const pedir = async () => {
    const c = (pedido.cartorios || []).find((x) => String(x.id) === String(pedido.idCartorio));
    if (!c) { setErro('Escolha o cartório.'); return; }
    if (!pedido.matricula.trim()) { setErro('Informe o número da matrícula.'); return; }
    if (!window.confirm(`Pedir a matrícula ${pedido.matricula} ao ${c.nome}?\n\nGasta créditos do convênio da ONR (o valor aparece depois do pedido).`)) return;
    const j = await post('pedir', { acao: 'pedir', imovel_id: imovelId || undefined, arrematado_id: arrematadoId || undefined, id_cartorio: c.id, cartorio_nome: c.nome, cidade: c.cidade, uf: c.uf, matricula: pedido.matricula.trim() });
    if (j) { setResultado(j); setPedido(null); await carregar(); onMudou?.(); }
  };

  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, background: '#fff', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <FileSearch size={15} color="#7c3aed" />
        <strong style={{ fontSize: 13, color: '#111' }}>Matrícula atualizada</strong>
        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: selo.b, color: selo.c }}>{selo.t}</span>
        {st?.ambiente === 'homologacao' && <span style={{ fontSize: 10.5, color: '#64748b' }}>· ONR em homologação (teste)</span>}
      </div>

      {erro && <div style={{ fontSize: 12, color: '#991b1b', background: '#fee2e2', borderRadius: 8, padding: '7px 10px' }}>{erro}</div>}

      {a && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: '#334155' }}>
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.nome}</span>
          <span style={{ color: '#64748b' }}>· emitida em</span>
          <input type="date" value={dataEmissao} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDataEmissao(e.target.value)} style={{ ...inp, padding: '4px 8px', fontSize: 12 }} />
          {dataEmissao !== (a.data_documento || '') && (
            <button style={btn('#0D63DB')} disabled={ocupado === 'data'}
              onClick={async () => { const j = await post('data', { acao: 'data_documento', anexo_id: a.id, data: dataEmissao || null }); if (j) { await carregar(); onMudou?.(); } }}>
              {ocupado === 'data' ? 'Salvando…' : 'Salvar data'}
            </button>
          )}
        </div>
      )}
      {!a && <div style={{ fontSize: 12, color: '#64748b' }}>Sem matrícula nos documentos do imóvel. Peça a atualizada pela ONR ou anexe uma como "Matrícula".</div>}

      {st?.pode_pedir && !pedido && (
        <div><button style={btn('#7c3aed')} onClick={abrirPedido}>Pedir matrícula atualizada (ONR)</button></div>
      )}
      {!st?.pode_pedir && <div style={{ fontSize: 11, color: '#94a3b8' }}>Pedir matrícula pela ONR: só o administrador, por enquanto.</div>}

      {pedido && (
        <div style={{ border: '1px solid #ddd6fe', background: '#faf5ff', borderRadius: 10, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 70px minmax(0, 1.4fr) auto', gap: 6 }}>
            <input placeholder="Nº da matrícula" value={pedido.matricula} onChange={(e) => setPedido({ ...pedido, matricula: e.target.value })} style={inp} />
            <input placeholder="UF" maxLength={2} value={pedido.uf} onChange={(e) => setPedido({ ...pedido, uf: e.target.value.toUpperCase(), cartorios: null })} style={inp} />
            <input placeholder="Cidade" value={pedido.cidade} onChange={(e) => setPedido({ ...pedido, cidade: e.target.value, cartorios: null })} style={inp} />
            <button style={btn('white', '#7c3aed')} disabled={ocupado === 'cart'} onClick={buscarCartorios}>{ocupado === 'cart' ? 'Buscando…' : 'Cartórios'}</button>
          </div>
          {st?.imovel?.cartorio && <div style={{ fontSize: 11.5, color: '#475569' }}>Cartório no arremate: <strong>{st.imovel.cartorio}</strong></div>}
          {pedido.cartorios && (pedido.cartorios.length ? (
            <>
              {!pedido.daCidade && pedido.cidade && <div style={{ fontSize: 11.5, color: '#92400e' }}>Nenhum cartório com matrícula online em {pedido.cidade}; abaixo, os da UF inteira (a comarca pode ser outra).</div>}
              <select value={pedido.idCartorio} onChange={(e) => setPedido({ ...pedido, idCartorio: e.target.value })} style={inp}>
                <option value="">Escolha o cartório…</option>
                {pedido.cartorios.map((c) => <option key={c.id} value={c.id}>{c.nome} — {c.cidade}/{c.uf}</option>)}
              </select>
            </>
          ) : <div style={{ fontSize: 11.5, color: '#92400e' }}>Nenhum cartório com matrícula online nesta UF.</div>)}
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button style={btn('white', '#475569')} onClick={() => setPedido(null)}>Cancelar</button>
            <button style={btn('#7c3aed')} disabled={ocupado === 'pedir' || !pedido.idCartorio} onClick={pedir}>{ocupado === 'pedir' ? 'Pedindo…' : 'Pedir (gasta créditos)'}</button>
          </div>
        </div>
      )}

      {resultado && (
        <div style={{ fontSize: 12, color: '#166534', background: '#f0fdf4', borderRadius: 8, padding: '8px 10px' }}>
          Pedido feito{resultado.valor_total != null ? ` (${fmt(resultado.valor_total)})` : ''}.{' '}
          {resultado.url
            ? <a href={resultado.url} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>Abrir a matrícula</a>
            : 'A ONR não devolveu o link: use "Reabrir" no histórico.'}
          <div style={{ color: '#475569', marginTop: 3 }}>O link vale 24 h depois de aberto. Salve o PDF e anexe nos documentos como "Matrícula", com a data de hoje.</div>
        </div>
      )}

      {(st?.historico || []).length > 0 && (
        <details>
          <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#475569' }}>Pedidos à ONR ({st.historico.length})</summary>
          {st.historico.map((h) => {
            const vencido = h.validade_ate && new Date(h.validade_ate) < new Date();
            return (
              <div key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#475569', marginTop: 4, flexWrap: 'wrap' }}>
                <span style={{ flex: 1, minWidth: 0 }}>{dt(h.criado_em)} · matrícula {h.matricula} · {h.cartorio_nome || `cartório ${h.id_cartorio}`}{h.valor_total != null ? ` · ${fmt(h.valor_total)}` : ''}{h.protocolo ? ` · ${h.protocolo}` : ''}</span>
                {h.url && !vencido && <a href={h.url} target="_blank" rel="noopener noreferrer" style={{ ...btn('white', '#0D63DB'), textDecoration: 'none' }}><ExternalLink size={11} /> Abrir</a>}
                <button style={btn('white', '#0D63DB')} disabled={ocupado === `r${h.id}`}
                  onClick={async () => { const j = await post(`r${h.id}`, { acao: 'reabrir', id: h.id }); if (j) { await carregar(); if (j.url) window.open(j.url, '_blank', 'noopener'); } }}>
                  <RefreshCw size={11} /> {ocupado === `r${h.id}` ? '…' : 'Reabrir'}
                </button>
              </div>
            );
          })}
        </details>
      )}
    </div>
  );
}
