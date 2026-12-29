// CHECKLIST DO PARCEIRO (29/12, dono): a parceria com repasse direto só vale com a conta Asaas da empresa e o
// certificado digital dentro dela. Os quatro primeiros itens vêm do cadastro; o último o servidor confere no Asaas.
import React, { useState } from 'react';
import { apiCall } from '../utils/apiCall';

const PASSOS = [
  ['termo', 'Termo de parceria e Termos de Uso atuais aceitos'],
  ['identidade', 'Identidade validada (selfie e documento)'],
  ['empresa', 'Empresa validada (CNPJ do qual você é sócio)'],
  ['carteira', 'Conta Asaas da empresa cadastrada e liberada aqui'],
  ['fiscal', 'Certificado digital e inscrição municipal na conta Asaas'],
];
const dia = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

export default function ChecklistParceiroAsaas({ info, aoConferir }) {
  const [aberto, setAberto] = useState(false);
  const [chave, setChave] = useState('');
  const [ate, setAte] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState(null);
  const p = info.passos;
  if (!p) return null;
  const pronto = PASSOS.every(([k]) => p[k]);
  const campo = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 14, marginTop: 3 };

  async function conferir(e) {
    e.preventDefault(); setEnviando(true); setMsg(null);
    try {
      const r = await apiCall('/api/asaas', { method: 'POST', body: JSON.stringify({ action: 'parceiro_fiscal', chave, certificado_ate: ate }) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) throw new Error(j?.error || 'Não foi possível conferir agora. Tente de novo em instantes.');
      setMsg(j.ok ? { ok: true, t: 'Tudo certo: sua conta está pronta para emitir nota.' } : { ok: false, t: `Ainda falta: ${j.faltando.join('; ')}.` });
      if (j.ok) setAberto(false);
      await aoConferir();
    } catch (x) { setMsg({ ok: false, t: x.message }); }
    finally { setChave(''); setEnviando(false); }
  }

  return (
    <div style={{ marginTop: 10, padding: '12px 14px', borderRadius: 10, border: '1px solid #e2e8f0', background: '#fff', fontSize: 13, lineHeight: 1.5, color: '#334155' }}>
      <b>{pronto ? 'Parceria pronta para o repasse direto' : 'O que falta para o repasse direto'}</b>
      <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0' }}>
        {PASSOS.map(([k, t]) => (
          <li key={k} style={{ display: 'flex', gap: 8, padding: '3px 0' }}>
            <span aria-hidden="true" style={{ color: p[k] ? '#15803d' : '#b45309', fontWeight: 800 }}>{p[k] ? '✓' : '○'}</span>
            <span>{t}<span style={{ color: p[k] ? '#15803d' : '#b45309' }}>{p[k] ? ' · feito' : ' · falta'}</span></span>
          </li>
        ))}
      </ul>
      {p.fiscal && info.fiscal && <div style={{ fontSize: 12, color: '#64748b' }}>Certificado válido até {dia(info.fiscal.certificado_ate)}. Conferido em {dia(info.fiscal.conferido_em)}.</div>}
      {!p.fiscal && !aberto && !msg && info.fiscal?.faltando?.length > 0 && <div style={{ color: '#b45309' }}>Na última conferência faltava: {info.fiscal.faltando.join('; ')}.</div>}
      {!pronto && info.exige_certificado && <div style={{ fontSize: 12, color: '#64748b' }}>Enquanto faltar algum item, suas comissões ficam guardadas no saldo.</div>}
      {!p.fiscal && info.prazo_ate && <div style={{ fontWeight: 700, color: '#b45309' }}>Regularize até {dia(info.prazo_ate)}. Depois dessa data a parceria é encerrada.</div>}
      {!p.fiscal && !aberto && (
        <button type="button" onClick={() => { setAberto(true); setMsg(null); }} style={{ marginTop: 8, padding: '8px 12px', borderRadius: 8, border: '1px solid #0D63DB', background: '#fff', color: '#0D63DB', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Conferir minha conta Asaas</button>
      )}
      {aberto && (
        <form onSubmit={conferir} style={{ marginTop: 8, display: 'grid', gap: 10 }}>
          <div>No site do Asaas, envie o certificado digital da empresa (e-CNPJ A1) e a inscrição municipal nas configurações de nota fiscal. Depois, crie uma chave de API em Integrações e cole aqui. Usamos a chave só para esta conferência e não a guardamos: apague-a no Asaas em seguida.</div>
          <label>Chave de API do Asaas
            <input style={campo} type="password" autoComplete="off" required value={chave} onChange={(e) => setChave(e.target.value)} />
          </label>
          <label>Validade do certificado digital
            <input style={campo} type="date" required value={ate} onChange={(e) => setAte(e.target.value)} />
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" disabled={enviando} style={{ padding: '8px 14px', borderRadius: 8, border: 'none', background: '#0D63DB', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>{enviando ? 'Conferindo…' : 'Conferir agora'}</button>
            <button type="button" disabled={enviando} onClick={() => setAberto(false)} style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Voltar</button>
          </div>
        </form>
      )}
      {msg && <div role="status" style={{ marginTop: 8, fontWeight: 600, color: msg.ok ? '#15803d' : '#b91c1c' }}>{msg.t}</div>}
    </div>
  );
}
