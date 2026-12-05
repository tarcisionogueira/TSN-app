// CARTEIRAS ASAAS DOS PARCEIROS (Admin → Financeiro → Carteiras Asaas). Nasceu em 05/12 com o split:
// parceiro com carteira cadastrada e ATIVA recebe a comissão na hora em que a cobrança compensa
// (api/asaas.js → split_para_compra); sem carteira, segue o caminho normal (saque no dia 10 + NF).
// Só a INDICAÇÃO DIRETA entra no split, e o teto mensal de R$ 2.500 continua contando (recebido_mes).
// Gravação só por RPC (admin_parceiro_split_salvar, valida is_admin e o formato UUID da carteira).
import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';

const fmt = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const ERROS = {
  parceiro_nao_encontrado: 'Parceiro não encontrado. Use o e-mail de cadastro ou o código de indicação.',
  carteira_invalida: 'Carteira inválida. O walletId do Asaas tem o formato 00000000-0000-0000-0000-000000000000.',
};
const inp = { padding: '9px 11px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 14, width: '100%', boxSizing: 'border-box' };

export default function CarteirasSplitAdmin() {
  const [lista, setLista] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erroLista, setErroLista] = useState('');
  const [form, setForm] = useState({ parceiro: '', wallet: '', ativo: true, observacao: '' });
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState(null);
  const [link, setLink] = useState('');
  const [msgLink, setMsgLink] = useState(null);

  const carregar = useCallback(async () => {
    setCarregando(true); setErroLista('');
    const { data, error } = await supabase.rpc('admin_parceiro_split_listar');
    if (error) { setErroLista(error.message || 'Falha ao carregar as carteiras.'); setLista([]); }
    else setLista(Array.isArray(data) ? data : []);
    setCarregando(false);
  }, []);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => {
    supabase.from('app_config').select('value').eq('key', 'asaas_link_afiliado').maybeSingle()
      .then(({ data, error }) => { if (error) setMsgLink({ ok: false, t: `Não consegui ler o link: ${error.message}` }); else setLink(data?.value || ''); });
  }, []);
  const salvarLink = async () => {
    setMsgLink(null);
    const v = link.trim();
    if (v && !/^https:\/\//i.test(v)) { setMsgLink({ ok: false, t: 'O link precisa começar com https://' }); return; }
    const { data, error } = await supabase.from('app_config')
      .upsert({ key: 'asaas_link_afiliado', value: v, updated_at: new Date().toISOString() }, { onConflict: 'key' }).select('key');
    if (error || !data?.length) { setMsgLink({ ok: false, t: `Não salvou: ${error?.message || 'sem permissão'}` }); return; }
    setMsgLink({ ok: true, t: v ? 'Link salvo — já aparece para os parceiros na tela de saque.' : 'Link removido.' });
  };

  const salvar = async (dados) => {
    setSalvando(true); setMsg(null);
    const { data, error } = await supabase.rpc('admin_parceiro_split_salvar', {
      p_parceiro: dados.parceiro, p_wallet: dados.wallet, p_ativo: dados.ativo, p_observacao: dados.observacao || null,
    });
    setSalvando(false);
    if (error) { setMsg({ ok: false, t: error.message || 'Falha ao salvar.' }); return false; }
    if (!data?.ok) { setMsg({ ok: false, t: ERROS[data?.erro] || `Não salvou (${data?.erro || 'sem resposta'}).` }); return false; }
    setMsg({ ok: true, t: `Carteira de ${data.nome || 'parceiro'} salva.` });
    await carregar();
    return true;
  };

  const enviar = async (e) => {
    e.preventDefault();
    if (await salvar(form)) setForm({ parceiro: '', wallet: '', ativo: true, observacao: '' });
  };

  const alternar = (r) => salvar({ parceiro: r.email || r.codigo, wallet: r.wallet_id, ativo: !r.ativo, observacao: r.observacao });
  const editar = (r) => { setForm({ parceiro: r.email || r.codigo || '', wallet: r.wallet_id, ativo: r.ativo, observacao: r.observacao || '' }); setMsg(null); };

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 12, padding: 14, fontSize: 13, color: '#1e3a8a', lineHeight: 1.5 }}>
        <b>Como funciona:</b> parceiro com carteira <b>ativa</b> recebe a comissão da indicação <b>direta</b> na hora
        em que a cobrança Asaas compensa (split). Sem carteira, segue o normal: saque no dia 10 com nota fiscal.
        O teto de R$ 2.500/mês continua valendo — acima dele a cobrança sai sem split.
        O walletId fica no app do parceiro no Asaas: <i>Minha conta → Integrações → Carteira</i>.
      </div>

      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, display: 'grid', gap: 8 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: '#334155' }}>Link de afiliado Asaas (bônus da empresa)</div>
        <div style={{ fontSize: 12, color: '#64748b' }}>Aparece para o parceiro sem carteira, na tela de saque, como "Abrir conta no Asaas".
          O bônus (desconto de tarifa) é da empresa: a comissão sempre desconta a tarifa <b>padrão</b> do Asaas.</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input style={{ ...inp, flex: 1, minWidth: 260 }} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.asaas.com/r/..." />
          <button type="button" onClick={salvarLink} style={{ padding: '9px 16px', borderRadius: 8, border: 'none', background: '#0D63DB', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>Salvar link</button>
        </div>
        {msgLink && <div style={{ fontSize: 13, fontWeight: 600, color: msgLink.ok ? '#15803d' : '#b91c1c' }}>{msgLink.t}</div>}
      </div>

      <form onSubmit={enviar} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16, display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Parceiro (e-mail ou código)
          <input style={inp} value={form.parceiro} required onChange={(e) => setForm({ ...form, parceiro: e.target.value })} placeholder="email@parceiro.com" />
        </label>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>walletId Asaas
          <input style={{ ...inp, fontFamily: 'monospace' }} value={form.wallet} required onChange={(e) => setForm({ ...form, wallet: e.target.value })} placeholder="00000000-0000-0000-0000-000000000000" />
        </label>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Observação
          <input style={inp} value={form.observacao} onChange={(e) => setForm({ ...form, observacao: e.target.value })} placeholder="opcional" />
        </label>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
          <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 10 }}>
            <input type="checkbox" checked={form.ativo} onChange={(e) => setForm({ ...form, ativo: e.target.checked })} /> Split ativo
          </label>
          <button type="submit" disabled={salvando} style={{ padding: '10px 18px', borderRadius: 8, border: 'none', background: '#0D63DB', color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: salvando ? 0.6 : 1 }}>
            {salvando ? 'Salvando…' : 'Salvar carteira'}
          </button>
        </div>
        {msg && <div style={{ gridColumn: '1 / -1', fontSize: 13, fontWeight: 600, color: msg.ok ? '#15803d' : '#b91c1c' }}>{msg.t}</div>}
      </form>

      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, overflowX: 'auto' }}>
        {carregando ? <div style={{ padding: 16, color: '#64748b' }}>Carregando…</div>
          : erroLista ? <div style={{ padding: 16, color: '#b91c1c' }}>Erro ao carregar: {erroLista} <button onClick={carregar}>Tentar de novo</button></div>
          : lista.length === 0 ? <div style={{ padding: 16, color: '#64748b' }}>Nenhuma carteira cadastrada ainda. Todos os parceiros recebem pelo saque do dia 10.</div>
          : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr style={{ background: '#f8fafc', textAlign: 'left', color: '#475569' }}>
                {['Parceiro', 'Carteira', 'Status', 'Recebido no mês', 'Atualizado', ''].map((h) => <th key={h} style={{ padding: '10px 12px' }}>{h}</th>)}
              </tr></thead>
              <tbody>
                {lista.map((r) => (
                  <tr key={r.user_id} style={{ borderTop: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '10px 12px' }}><b>{r.nome || '—'}</b><div style={{ color: '#64748b', fontSize: 12 }}>{r.email || r.codigo}{r.observacao ? ` · ${r.observacao}` : ''}</div></td>
                    <td style={{ padding: '10px 12px', fontFamily: 'monospace', fontSize: 12 }}>{r.wallet_id}</td>
                    <td style={{ padding: '10px 12px' }}>
                      <span style={{ padding: '3px 8px', borderRadius: 999, fontSize: 12, fontWeight: 700, background: r.ativo ? '#dcfce7' : '#f1f5f9', color: r.ativo ? '#15803d' : '#64748b' }}>{r.ativo ? 'Ativo' : 'Pausado'}</span>
                    </td>
                    <td style={{ padding: '10px 12px' }}>{fmt(r.recebido_mes)} <span style={{ color: '#94a3b8' }}>/ R$ 2.500</span></td>
                    <td style={{ padding: '10px 12px', color: '#64748b', fontSize: 12 }}>{r.atualizado_em ? new Date(r.atualizado_em).toLocaleDateString('pt-BR') : '—'}{r.validado_por ? ` · ${r.validado_por}` : ''}</td>
                    <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                      <button onClick={() => editar(r)} style={{ marginRight: 6, padding: '5px 10px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>Editar</button>
                      <button onClick={() => alternar(r)} disabled={salvando} style={{ padding: '5px 10px', borderRadius: 6, border: 'none', background: r.ativo ? '#fee2e2' : '#dcfce7', color: r.ativo ? '#b91c1c' : '#15803d', fontWeight: 700, cursor: 'pointer' }}>{r.ativo ? 'Pausar' : 'Ativar'}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
    </div>
  );
}
