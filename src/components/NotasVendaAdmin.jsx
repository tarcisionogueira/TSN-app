import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { AZUL } from '../utils/marca';
import { apiCall } from '../utils/apiCall';
import { faltaParaLigar } from '../../api/_nf-regras.js';

const ROTULO = {
  aguardando_dados: ['Falta dado do cliente', '#92400e', '#fef3c7'], pendente: ['Na fila', '#475569', '#f1f5f9'], enviando: ['Enviando', '#475569', '#f1f5f9'],
  processando: ['Em processamento', '#1d4ed8', '#eff6ff'], emitida: ['Emitida', '#047857', '#dcfce7'], erro: ['Com erro', '#b91c1c', '#fee2e2'],
  cancelar: ['Cancelar', '#b91c1c', '#fee2e2'], cancelada: ['Cancelada', '#64748b', '#f1f5f9'],
};
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Certificado digital: o arquivo vai direto ao servidor, que confere o CNPJ e guarda cifrado. A senha não é guardada. */
function CertificadoNF() {
  const [cert, setCert] = useState(undefined);
  const [arquivo, setArquivo] = useState(null);
  const [senha, setSenha] = useState('');
  const [msg, setMsg] = useState(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    (async () => {
      const r = await apiCall('/api/nf-certificado');
      const j = await r.json().catch(() => ({}));
      if (r.ok) setCert(j.certificado); else setMsg([j.error || 'Não consegui ler a situação do certificado.', true]);
    })().catch((e) => setMsg([`Não consegui ler o certificado: ${e.message}`, true]));
  }, []);

  const enviar = async (ev) => {
    ev.preventDefault();
    if (!arquivo || !senha) { setMsg(['Escolha o arquivo e digite a senha.', true]); return; }
    setEnviando(true); setMsg(null);
    try {
      const b64 = await new Promise((ok, falha) => { const l = new FileReader(); l.onload = () => ok(String(l.result).split(',')[1] || ''); l.onerror = () => falha(new Error('não consegui ler o arquivo')); l.readAsDataURL(arquivo); });
      const r = await apiCall('/api/nf-certificado', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ arquivo: b64, senha }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Não consegui guardar o certificado.');
      setCert(j.certificado); setArquivo(null); setSenha(''); setMsg(['Certificado guardado.', false]);
    } catch (e) { setMsg([e.message, true]); }
    setEnviando(false);
  };
  return (
    <form onSubmit={enviar} style={{ padding: '12px 14px', border: '1px solid #e2e8f0', borderRadius: 10, marginBottom: 16, fontSize: 14 }}>
      <strong>Certificado digital</strong>
      <p style={{ margin: '4px 0 10px', color: '#64748b' }}>{cert ? `${cert.titular}, válido até ${new Date(cert.valido_ate).toLocaleDateString('pt-BR')}.` : cert === null ? 'Nenhum certificado enviado.' : ''}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
        <label>Arquivo .pfx ou .p12<br /><input type="file" accept=".pfx,.p12" onChange={(e) => setArquivo(e.target.files?.[0] || null)} /></label>
        <label>Senha<br /><input type="password" autoComplete="off" value={senha} onChange={(e) => setSenha(e.target.value)} style={{ padding: '6px 9px', border: '1px solid #cbd5e1', borderRadius: 8 }} /></label>
        <button type="submit" disabled={enviando} style={{ padding: '8px 14px', borderRadius: 8, border: 0, background: AZUL, color: '#fff', fontWeight: 700, cursor: 'pointer' }}>{enviando ? 'Enviando' : cert ? 'Trocar certificado' : 'Enviar certificado'}</button>
      </div>
      {msg && <p role={msg[1] ? 'alert' : 'status'} style={{ margin: '10px 0 0', color: msg[1] ? '#b91c1c' : '#047857' }}>{msg[0]}</p>}
    </form>
  );
}

/** Notas das vendas (22/12): serviço (WebISS) e livros/revista (Base). Quem emite é api/_notas-fiscais.js, de hora em hora. */
export default function NotasVendaAdmin() {
  const [cfg, setCfg] = useState(null);
  const [notas, setNotas] = useState(null);
  const [erro, setErro] = useState('');
  const [ocupada, setOcupada] = useState('');

  const carregar = useCallback(async () => {
    setErro('');
    const [c, n] = await Promise.all([
      supabase.from('app_config').select('value').eq('key', 'nf_emissao').maybeSingle(),
      supabase.from('notas_fiscais').select('id,tipo,numero,codigo_verificacao,descricao,valor,status,erro,tentativas,pdf_url,created_at').order('created_at', { ascending: false }).limit(200),
    ]);
    if (c.error || n.error) { setErro(`Não consegui carregar as notas: ${(c.error || n.error).message}`); return; }
    try { setCfg(c.data?.value ? JSON.parse(c.data.value) : {}); } catch { setErro('A configuração das notas está ilegível.'); return; }
    setNotas(n.data);
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  const tentar = async (id) => {
    setOcupada(id);
    const { data, error } = await supabase.rpc('nf_reprocessar', { p_id: id });
    setOcupada('');
    if (error || !data) { setErro(error?.message || 'Esta nota não pode ser reenviada.'); return; }
    carregar();
  };

  if (erro) return <div role="alert" style={{ padding: 14, background: '#fee2e2', color: '#991b1b', borderRadius: 10 }}>{erro} <button onClick={carregar} style={{ marginLeft: 8 }}>Atualizar</button></div>;
  if (!notas) return <Loader2 size={20} className="spin" aria-label="Carregando" />;
  const falta = faltaParaLigar(cfg);

  return (
    <div>
      <div style={{ padding: '12px 14px', borderRadius: 10, marginBottom: 16, fontSize: 14, lineHeight: 1.5, background: cfg.ativo ? '#ecfdf5' : '#fffbeb', color: cfg.ativo ? '#065f46' : '#78350f' }}>
        <strong>{cfg.ativo ? 'Emissão ligada.' : 'Emissão desligada.'}</strong>{' '}
        {falta.length ? `Falta: ${falta.join(', ')}.` : cfg.ativo ? 'As notas saem de hora em hora.' : 'Os códigos estão preenchidos.'}
      </div>
      <CertificadoNF />
      {notas.length === 0 ? <p style={{ color: '#64748b', fontSize: 14 }}>Nenhuma nota ainda.</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5, minWidth: 640 }}>
            <thead><tr>{['Data', 'Nota', 'Valor', 'Situação', ''].map((h) => <th key={h} style={{ textAlign: 'left', padding: '8px 10px', color: '#64748b', borderBottom: '1px solid #e2e8f0' }}>{h}</th>)}</tr></thead>
            <tbody>{notas.map((n) => {
              const [txt, cor, bg] = ROTULO[n.status] || [n.status, '#475569', '#f1f5f9'];
              return (
                <tr key={n.id} style={{ borderBottom: '1px solid #f1f5f9', verticalAlign: 'top' }}>
                  <td style={{ padding: 10, whiteSpace: 'nowrap' }}>{new Date(n.created_at).toLocaleDateString('pt-BR')}</td>
                  <td style={{ padding: 10 }}><strong>{n.tipo === 'servico' ? 'Serviço' : 'Livros e revista'}</strong>{n.numero ? ` nº ${n.numero}` : ''}{n.codigo_verificacao ? ` (verificação ${n.codigo_verificacao})` : ''}<div style={{ color: '#64748b' }}>{n.descricao}</div></td>
                  <td style={{ padding: 10, whiteSpace: 'nowrap' }}>{brl(n.valor)}</td>
                  <td style={{ padding: 10 }}><span style={{ padding: '2px 9px', borderRadius: 12, background: bg, color: cor, fontWeight: 700 }}>{txt}</span>{n.erro && <div style={{ marginTop: 5, color: '#64748b' }}>{n.erro}</div>}</td>
                  <td style={{ padding: 10, whiteSpace: 'nowrap' }}>
                    {n.pdf_url && <a href={n.pdf_url} target="_blank" rel="noopener noreferrer" style={{ color: AZUL, fontWeight: 700 }}>Abrir nota</a>}
                    {n.status === 'erro' && n.tentativas >= 0 && <button disabled={ocupada === n.id} onClick={() => tentar(n.id)} style={{ padding: '6px 11px', borderRadius: 8, border: `1px solid ${AZUL}`, background: '#fff', color: AZUL, fontWeight: 700, cursor: 'pointer' }}>Tentar de novo</button>}
                  </td>
                </tr>);
            })}</tbody>
          </table>
        </div>)}
    </div>
  );
}
