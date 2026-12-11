import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, XCircle, Loader2, Send } from 'lucide-react';
import { apiCall } from '../utils/apiCall';

/**
 * DOCUMENTOS PARA O REGISTRO (10/12, pedido do dono) — só equipe, na aba Registro do arremate.
 * Cruza o que o cartório pede com o que JÁ temos: documentos do imóvel (imovel_anexos, os mesmos
 * da aba Documentos) e documentos pessoais do cliente (usuario_docs, via /api/doc-pessoal).
 * A seleção é o que vai no protocolo pela ONR (e-Protocolo). O envio fica desligado até a
 * homologação da ONR aceitar um protocolo de teste — a tela diz isso, não finge que envia.
 */
const ITENS = [
  { k: 'titulo', grupo: 'imovel', rotulo: 'Título de aquisição', desc: 'Carta/auto de arrematação (judicial), escritura ou contrato do banco', tipos: ['carta_arrematacao', 'auto_arrematacao', 'escritura', 'contrato_banco'], obrig: true },
  { k: 'itbi', grupo: 'imovel', rotulo: 'Guia do ITBI paga', desc: 'Guia e comprovante de pagamento', tipos: ['itbi'], obrig: true },
  { k: 'matricula', grupo: 'imovel', rotulo: 'Matrícula', desc: 'Para conferência; o cartório do registro é o mesmo da matrícula', tipos: ['matricula'], obrig: false },
  { k: 'pagamento', grupo: 'imovel', rotulo: 'Comprovante de pagamento da arrematação', desc: 'Quitação ou guias pagas', tipos: ['comprovante_pagamento', 'boleto_aquisicao', 'comprovante_parcela'], obrig: false },
  { k: 'identidade', grupo: 'pessoal', rotulo: 'Documento com foto e CPF', desc: 'RG ou CNH (e CPF, se não constar)', tipos: ['pessoal_rg_cnh', 'pessoal_cpf'], obrig: true },
  { k: 'estado_civil', grupo: 'pessoal', rotulo: 'Certidão de casamento ou nascimento', desc: 'Estado civil do adquirente', tipos: ['pessoal_certidao'], obrig: true },
  { k: 'residencia', grupo: 'pessoal', rotulo: 'Comprovante de residência', desc: '', tipos: ['pessoal_comprovante_residencia'], obrig: false },
  { k: 'procuracao', grupo: 'pessoal', rotulo: 'Procuração', desc: 'Se o adquirente for representado', tipos: ['pessoal_procuracao'], obrig: false },
];

export default function RegistroChecklist({ docs = [], uid, onAbrirDoc, onAbrirDocPessoal }) {
  const [pessoais, setPessoais] = useState(null);
  const [erroPessoais, setErroPessoais] = useState('');
  const [sel, setSel] = useState({}); // id do documento → true

  useEffect(() => {
    if (!uid) { setPessoais([]); return; }
    let vivo = true;
    (async () => {
      try {
        const r = await apiCall(`/api/doc-pessoal?user_id=${uid}`);
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
        if (vivo) setPessoais(Array.isArray(d.docs) ? d.docs : []);
      } catch (e) { if (vivo) { setErroPessoais(e.message || 'falha'); setPessoais([]); } }
    })();
    return () => { vivo = false; };
  }, [uid]);

  const linhas = useMemo(() => ITENS.map((it) => {
    const fonte = it.grupo === 'imovel' ? docs : (pessoais || []);
    return { ...it, achados: fonte.filter((d) => it.tipos.includes(d.tipo)) };
  }), [docs, pessoais]);

  // Pré-seleciona o que existe (uma vez por documento novo).
  useEffect(() => {
    setSel((s) => {
      const n = { ...s };
      linhas.forEach((l) => l.achados.forEach((d) => { if (!(d.id in n)) n[d.id] = true; }));
      return n;
    });
  }, [linhas]);

  const faltam = linhas.filter((l) => l.obrig && !l.achados.length);
  const selecionados = linhas.flatMap((l) => l.achados).filter((d) => sel[d.id]).length;

  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, background: '#fff', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 13, color: '#111' }}>Documentos para o registro</strong>
        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: faltam.length ? '#fee2e2' : '#dcfce7', color: faltam.length ? '#991b1b' : '#166534' }}>
          {faltam.length ? `Faltam ${faltam.length} obrigatório(s)` : 'Obrigatórios completos'}
        </span>
      </div>
      {pessoais === null && <div style={{ fontSize: 12, color: '#64748b' }}><Loader2 size={12} style={{ animation: 'spin 1s linear infinite', verticalAlign: -2 }} /> Lendo documentos pessoais…</div>}
      {erroPessoais && <div style={{ fontSize: 12, color: '#991b1b' }}>Não consegui ler os documentos pessoais ({erroPessoais}). A lista abaixo pode marcar como faltando o que existe.</div>}

      {['imovel', 'pessoal'].map((g) => (
        <div key={g}>
          <div style={{ fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4, margin: '4px 0' }}>{g === 'imovel' ? 'Do imóvel (aba Documentos)' : 'Pessoais do cliente'}</div>
          {linhas.filter((l) => l.grupo === g).map((l) => (
            <div key={l.k} style={{ display: 'flex', gap: 8, padding: '6px 0', borderTop: '1px solid #f1f5f9', alignItems: 'flex-start' }}>
              {l.achados.length ? <CheckCircle2 size={15} color="#16a34a" style={{ flexShrink: 0, marginTop: 1 }} /> : <XCircle size={15} color={l.obrig ? '#dc2626' : '#cbd5e1'} style={{ flexShrink: 0, marginTop: 1 }} />}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: '#111' }}>{l.rotulo}{!l.obrig && <span style={{ fontWeight: 400, color: '#94a3b8' }}> · se houver</span>}</div>
                {l.desc && <div style={{ fontSize: 11, color: '#64748b' }}>{l.desc}</div>}
                {l.achados.map((d) => (
                  <label key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#334155', marginTop: 2 }}>
                    <input type="checkbox" checked={!!sel[d.id]} onChange={(e) => setSel({ ...sel, [d.id]: e.target.checked })} />
                    <button type="button" onClick={() => (g === 'imovel' ? onAbrirDoc : onAbrirDocPessoal)?.(d)}
                      style={{ background: 'none', border: 'none', padding: 0, color: '#1e3a8a', cursor: 'pointer', fontSize: 12, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{d.nome}</button>
                  </label>
                ))}
                {!l.achados.length && <div style={{ fontSize: 11, color: l.obrig ? '#b91c1c' : '#94a3b8' }}>{g === 'imovel' ? 'Anexe na aba Documentos.' : 'Anexe em "Documentos pessoais" do cliente.'}</div>}
              </div>
            </div>
          ))}
        </div>
      ))}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', borderTop: '1px dashed #e2e8f0', paddingTop: 8 }}>
        <button disabled title="Liga quando a ONR aceitar o protocolo de teste na homologação"
          style={{ padding: '7px 12px', border: 'none', borderRadius: 8, background: '#94a3b8', color: 'white', fontWeight: 700, fontSize: 12, cursor: 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Send size={12} /> Protocolar na ONR ({selecionados})
        </button>
        <span style={{ fontSize: 11, color: '#64748b', flex: 1, minWidth: 160 }}>Envio pela ONR em homologação: por enquanto, protocole no portal e registre o número abaixo.</span>
      </div>
    </div>
  );
}
