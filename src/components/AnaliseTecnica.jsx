// ANÁLISE TÉCNICA (17/12, Aula 4 do PPA7D): seção do relatório e resumo da ficha. Regras e textos em src/lib/analise-tecnica.js.
import React, { useEffect, useState } from 'react';
import { AlertTriangle, Hammer } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { analiseTecnicaDoLote, linhasAnaliseTecnica, explicacaoTeto } from '../lib/analise-tecnica';

const COR_NIVEL = { 1: ['#047857', '#ecfdf5', '#a7f3d0'], 2: ['#b45309', '#fffbeb', '#fde68a'], 3: ['#b91c1c', '#fef2f2', '#fecaca'] };
// Na ficha, só o que ajuda a decidir se vale abrir o relatório.
const LINHAS_RESUMO = ['Idade', 'Ano de construção','Estado de conservação', 'Data da avaliação', 'Tipo de vistoria', 'Data das fotos', 'Teto de reforma', 'Prazo da obra'];

/**
 * Análise do lote para este usuário: a do relatório dele quando existe (usa o padrão e a metragem do relatório), senão a
 * calculada com os fatos já lidos. Falha ao ler o relatório não some: vai ao console e a tela usa a calculada.
 */
export async function lerAnaliseTecnica(uid, row) {
  if (uid && row?.id) {
    const { data, error } = await supabase.from('analises_mercado').select('tecnica:result->mercado->analiseTecnica')
      .eq('user_id', uid).eq('imovel_id', String(row.id)).eq('status', 'concluida').order('updated_at', { ascending: false }).limit(1);
    if (error) console.error('[analise-tecnica] relatório não lido:', error.message);
    const doRelatorio = data?.[0]?.tecnica;
    if (doRelatorio) return { analise: doRelatorio, origem: 'relatorio' };
  }
  return { analise: analiseTecnicaDoLote(row), origem: 'lote' };
}

export default function AnaliseTecnica({ analise: a, teto = a?.teto, resumo = false, rodape = null }) {
  if (!a) return null;
  const [cor, fundo, borda] = COR_NIVEL[a.nivel] || COR_NIVEL[2];
  const linhas = linhasAnaliseTecnica(a, teto).filter(([k]) => (resumo ? LINHAS_RESUMO.includes(k) : k !== 'Nível de intervenção'));
  return (
    <div style={{ borderRadius: resumo ? 16 : 12, border: '1px solid #e2e8f0', background: 'white', padding: resumo ? 24 : '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <Hammer size={resumo ? 18 : 14} color={cor} />
        <span style={{ fontSize: resumo ? 16 : 12, fontWeight: 800, color: '#111' }}>Análise técnica</span>
        <span style={{ fontSize: 11, fontWeight: 800, padding: '2px 10px', borderRadius: 999, background: fundo, border: `1px solid ${borda}`, color: cor }}>
          Nível {a.nivel}: {a.nivelNome}{a.nivelAssumido ? ' (assumido)' : ''}
        </span>
      </div>
      <div style={{ fontSize: 11.5, color: '#64748b', marginBottom: 8 }}>Obra prevista: {a.nivelEscopo}.</div>

      {a.profissional.chamar && (
        <div role="alert" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', marginBottom: 10, fontSize: 12.5, color: '#991b1b', lineHeight: 1.5 }}>
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <div><strong>Chame um profissional antes do lance:</strong> {a.profissional.motivos.join(' e ')}. Leve um engenheiro ou arquiteto à visita.</div>
        </div>
      )}

      {linhas.map(([k, v]) => (
        <div key={k} style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px', padding: '5px 0', borderTop: '1px solid #f1f5f9', fontSize: 12.5, lineHeight: 1.5 }}>
          <span style={{ color: '#64748b', flex: '0 0 170px' }}>{k}</span>
          <span style={{ color: '#0f172a', fontWeight: 600, flex: '1 1 220px', minWidth: 0, overflowWrap: 'anywhere' }}>{v}</span>
        </div>
      ))}

      {teto && <div style={{ fontSize: 11.5, color: teto.cabe && teto.reformaNaConta <= teto.valor ? '#475569' : '#b91c1c', marginTop: 8, lineHeight: 1.55 }}>{explicacaoTeto(teto)}</div>}
      {!resumo && a.evidencias.length > 0 && (
        <div style={{ fontSize: 11.5, color: '#334155', marginTop: 8, lineHeight: 1.55 }}>
          <strong>Por que este nível:</strong> {a.evidencias.join('. ')}.
        </div>
      )}
      {a.avisos.length > 0 && (
        <ul style={{ margin: '10px 0 0', padding: '8px 12px 8px 26px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, fontSize: 11.5, color: '#92400e', lineHeight: 1.6 }}>
          {a.avisos.map((t) => <li key={t}>{t}</li>)}
        </ul>
      )}
      {rodape && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 8 }}>{rodape}</div>}
    </div>
  );
}

/** Resumo na ficha do imóvel. `row` no formato do banco (snake_case). */
export function AnaliseTecnicaDoLote({ uid, row }) {
  const [estado, setEstado] = useState(null);
  const chave = `${uid || ''}|${row?.id || ''}|${row?.area_m2 || ''}|${row?.doc_fatos?.em || ''}`;
  useEffect(() => {
    let vigente = true;
    setEstado(null);
    lerAnaliseTecnica(uid, row).then((r) => { if (vigente) setEstado(r); });
    return () => { vigente = false; };
  }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!estado?.analise) return null;
  return <AnaliseTecnica analise={estado.analise} resumo rodape={estado.origem === 'relatorio'
    ? 'Dados do seu relatório mercadológico.'
    : 'Estimativa com os dados já lidos deste lote. O relatório mercadológico lê o laudo e calcula até quanto dá para investir em reforma.'} />;
}
