// Tópico do relatório documental: COMPARATIVO COM A MATRÍCULA ATUALIZADA (22/12, dono).
// Chegou à pasta do imóvel uma matrícula mais nova que o relatório (ONR, upload, registro): o botão pede ao servidor
// (api/documental-comparar-matricula.js) a leitura das duas e o tópico mostra o que mudou e se o parecer muda.
// O cartorio-servicos-cron já gera sozinho quando é ele que traz a matrícula; aqui fica o resultado e o botão.
import { useState } from 'react';
import { supabase } from '../utils/supabase';
import { GitCompare, Loader2 } from 'lucide-react';

const ehMatricula = (a) => ['matricula', 'matricula_registrada'].includes(a?.tipo)
  || /^(matricula_|certidao_inteiro_teor_matricula_)/i.test(String(a?.nome || ''));
const fmt = (v) => { const d = v ? new Date(String(v).length === 10 ? `${v}T12:00:00` : v) : null; return d && !isNaN(d) ? d.toLocaleDateString('pt-BR') : ''; };
const COR_IMPACTO = { alto: ['#fee2e2', '#b91c1c'], medio: ['#fef3c7', '#92400e'], baixo: ['#eff6ff', '#1d4ed8'], nenhum: ['#f1f5f9', '#475569'] };
const ROTULO_PARECER = { mantem: ['Parecer mantido', '#dcfce7', '#15803d'], melhora: ['Parecer melhora', '#dcfce7', '#15803d'], piora: ['Parecer piora', '#fee2e2', '#b91c1c'] };

/** Matrícula da pasta mais nova que o relatório e ainda não comparada (mesma regra do servidor). */
export function matriculaNovaPendente(docs, parecer) {
  const corte = new Date(parecer?.geradoEm || 0).getTime();
  const nova = (docs || []).filter(ehMatricula)
    .sort((a, b) => String(b.criado_em || '').localeCompare(String(a.criado_em || '')))
    .find((a) => new Date(a.criado_em).getTime() > corte);
  if (!nova || parecer?.comparativoMatricula?.nova?.id === nova.id) return null;
  return nova;
}

export default function ComparativoMatricula({ imovelId, parecer, docs, onAtualizado }) {
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState('');
  const cmp = parecer?.comparativoMatricula;
  const pendente = matriculaNovaPendente(docs, parecer);
  if (!cmp && !pendente) return null;

  const gerar = async () => {
    setGerando(true); setErro('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch('/api/documental-comparar-matricula', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}) },
        body: JSON.stringify({ imovel_id: imovelId, anexo_id: pendente?.id }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.comparativo) throw new Error(j.error || `HTTP ${r.status}`);
      onAtualizado?.(j.comparativo);
    } catch (e) {
      setErro(String(e?.message || e));
    } finally { setGerando(false); }
  };

  const [rot, bg, cor] = ROTULO_PARECER[cmp?.impactoParecer] || ROTULO_PARECER.mantem;
  return (
    <div style={{ background:'#f5f3ff', border:'1px solid #ddd6fe', borderRadius:12, padding:'14px 16px', display:'flex', flexDirection:'column', gap:10 }}>
      <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
        <GitCompare size={17} color="#6d28d9" />
        <div style={{ fontSize:14, fontWeight:900, color:'#4c1d95' }}>Comparativo com a matrícula atualizada</div>
        {cmp && <span style={{ marginLeft:'auto', fontSize:11, fontWeight:800, padding:'3px 10px', borderRadius:20, background: cmp.mudou ? bg : '#f1f5f9', color: cmp.mudou ? cor : '#475569' }}>{cmp.mudou ? rot : 'Sem mudança na matrícula'}</span>}
      </div>

      {cmp && (
        <>
          <div style={{ fontSize:11.5, color:'#6b7280' }}>
            Matrícula de {fmt(cmp.nova?.data) || '?'} comparada com {cmp.base?.origem === 'atos_do_relatorio' ? 'os atos que o relatório leu (a matrícula anterior não estava em arquivo)' : 'a matrícula que este relatório leu'}
            {cmp.ultimoAtoAnterior || cmp.ultimoAtoAtual ? ` · último ato: ${cmp.ultimoAtoAnterior || '?'} → ${cmp.ultimoAtoAtual || '?'}` : ''}
          </div>
          <div style={{ fontSize:13.5, color:'#1e293b', lineHeight:1.6 }}>{cmp.resumo}</div>
          {cmp.atosNovos?.length > 0 && (
            <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
              <div style={{ fontSize:12, fontWeight:800, color:'#4c1d95' }}>Atos novos na matrícula</div>
              {cmp.atosNovos.map((a, i) => { const [b2, c2] = COR_IMPACTO[a.impacto] || COR_IMPACTO.baixo; return (
                <div key={i} style={{ display:'flex', gap:8, alignItems:'flex-start', fontSize:12.5, color:'#334155', lineHeight:1.5 }}>
                  <span style={{ fontWeight:800, whiteSpace:'nowrap' }}>{a.ato || '—'}{a.data ? ` · ${fmt(a.data)}` : ''}</span>
                  <span style={{ flex:1 }}>{a.descricao}</span>
                  <span style={{ fontSize:10.5, fontWeight:800, padding:'1px 8px', borderRadius:20, background:b2, color:c2, whiteSpace:'nowrap' }}>impacto {a.impacto}</span>
                </div>
              ); })}
            </div>
          )}
          {cmp.alteracoes?.length > 0 && (
            <ul style={{ margin:0, paddingLeft:18, fontSize:12.5, color:'#334155', lineHeight:1.6 }}>{cmp.alteracoes.map((x, i) => <li key={i}>{x}</li>)}</ul>
          )}
          {cmp.parecerAtualizado && (
            <div style={{ background:'white', border:'1px solid #e9d5ff', borderRadius:10, padding:'10px 12px', fontSize:13, color:'#1e293b', lineHeight:1.6 }}>
              <strong>No parecer:</strong> {cmp.parecerAtualizado}
              {cmp.nivelRiscoSugerido && cmp.nivelRiscoSugerido !== parecer?.nivelRisco && <div style={{ marginTop:4, fontWeight:700, color:'#6d28d9' }}>Risco sugerido após a nova matrícula: {cmp.nivelRiscoSugerido}</div>}
            </div>
          )}
          {cmp.recomendacoes?.length > 0 && (
            <ul style={{ margin:0, paddingLeft:18, fontSize:12.5, color:'#334155', lineHeight:1.6 }}>{cmp.recomendacoes.map((x, i) => <li key={i}>{x}</li>)}</ul>
          )}
          {cmp.limitacoes && <div style={{ fontSize:11.5, color:'#92400e' }}>Limitação: {cmp.limitacoes}</div>}
        </>
      )}

      {pendente && (
        <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap' }}>
          <div style={{ fontSize:12.5, color:'#4c1d95', flex:1, minWidth:200 }}>
            {cmp ? 'Chegou outra matrícula à pasta do imóvel' : 'Chegou à pasta do imóvel uma matrícula mais nova que este relatório'} ({fmt(pendente.data_documento || pendente.criado_em)}).
            {!/\.pdf$/i.test(pendente.nome || '') && ' Ela está só como link da ONR: baixe o PDF e anexe para comparar.'}
          </div>
          <button onClick={gerar} disabled={gerando || !/\.pdf$/i.test(pendente.nome || '')}
            style={{ display:'flex', alignItems:'center', gap:6, padding:'8px 14px', background: gerando ? '#a78bfa' : '#6d28d9', color:'white', border:'none', borderRadius:8, fontWeight:800, fontSize:12.5, cursor: gerando ? 'wait' : 'pointer' }}>
            {gerando ? <Loader2 size={14} style={{ animation:'spin 1s linear infinite' }} /> : <GitCompare size={14} />}
            {gerando ? 'Comparando as matrículas (até 2 min)…' : 'Comparar com a matrícula atualizada'}
          </button>
        </div>
      )}
      {erro && <div style={{ fontSize:12, color:'#b91c1c', fontWeight:700 }}>{erro}</div>}
    </div>
  );
}
