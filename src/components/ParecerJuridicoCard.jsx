import React, { useEffect, useState } from 'react';
import { Gavel, FileText, Loader2, ChevronDown, ChevronUp } from 'lucide-react';
import { supabase } from '../utils/supabase';

// 3º RELATÓRIO DA ANÁLISE: o parecer do jurídico (17/12, dono). Vem de duas origens, juntadas por
// `pareceres_do_imovel`: o Apoio jurídico sem caso (parecer_pre_leilao_lido + e-mail do escritório) e o parecer
// anexado a um caso de assessoria. Só a equipe vê (o parecer é interno). O mesmo parecer já é lido pelo
// parecer-pre-leilao-cron e vira lição em juridico_aprendizado, que o gerador do documental usa.
const VEREDITO = {
  favoravel:     { t: 'Favorável',       cor: '#15803d', bg: '#dcfce7' },
  com_ressalvas: { t: 'Com ressalvas',   cor: '#b45309', bg: '#fef3c7' },
  desfavoravel:  { t: 'Desfavorável',    cor: '#b91c1c', bg: '#fee2e2' },
  nao_informado: { t: 'Sem conclusão',   cor: '#64748b', bg: '#f1f5f9' },
};

// Só o que o escritório escreveu: corta o nosso pedido citado embaixo.
const semCitacao = (t) => {
  const out = [];
  for (const l of String(t || '').split(/\r?\n/)) {
    if (/^\s*(Em .{5,120}escreveu:|On .{5,120}wrote:|De:\s|From:\s|-{2,}\s*Original)/i.test(l) || /(escreveu|wrote):\s*$/i.test(l)) break;
    if (!/^\s*>/.test(l)) out.push(l);
  }
  return out.join('\n').trim();
};

export default function ParecerJuridicoCard({ imovelId }) {
  const [itens, setItens] = useState(null);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState(null);
  const [abrindo, setAbrindo] = useState('');

  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/i.test(String(imovelId || ''))) { setItens([]); return; }
    let vivo = true;
    supabase.rpc('pareceres_do_imovel', { p_imovel: imovelId }).then(({ data, error }) => {
      if (!vivo) return;
      if (error) { setErro(error.message || 'erro desconhecido'); setItens([]); console.warn('[parecer-juridico] não li os pareceres:', error.message); return; }
      setItens(data || []);
    });
    return () => { vivo = false; };
  }, [imovelId]);

  const abrir = async (arquivo) => {
    setAbrindo(arquivo);
    const { data, error } = await supabase.storage.from('documentos').createSignedUrl(arquivo, 3600);
    setAbrindo('');
    if (error || !data?.signedUrl) { setErro(`Não consegui abrir o arquivo: ${error?.message || 'sem link'}`); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  };

  if (itens === null) return null;
  if (!itens.length && !erro) return null; // sem parecer: o cartão não aparece (nada a registrar ainda)

  return (
    <div style={{ marginTop: 14, border: '1px solid #7c3aed', borderRadius: 14, padding: 18, background: '#faf5ff', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ width: 40, height: 40, borderRadius: 10, background: '#ede9fe', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Gavel size={20} color="#7c3aed" /></div>
        <div>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#111' }}><span style={{ color: '#7c3aed' }}>3.</span> Parecer do Jurídico</div>
          <div style={{ fontSize: 11, color: '#64748b' }}>Visível só para a equipe. Cada parecer também ensina o gerador do relatório documental.</div>
        </div>
      </div>
      {erro && <div style={{ fontSize: 12, color: '#b91c1c' }}>Não consegui ler os pareceres: {erro}</div>}
      {itens.map((p, i) => {
        const v = VEREDITO[p.veredito];
        const texto = semCitacao(p.texto);
        const arquivos = Array.isArray(p.arquivos) ? p.arquivos.filter((a) => a?.arquivo || /^https:\/\//.test(a?.url || '')) : [];
        return (
          <div key={i} style={{ background: 'white', border: '1px solid #e9d5ff', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 11, color: '#64748b' }}>{new Date(p.recebido_em).toLocaleDateString('pt-BR')} · {p.origem === 'caso' ? 'Caso de assessoria' : p.origem === 'gmail' ? 'Pedido por e-mail (Gmail)' : 'Apoio jurídico'}</span>
              {v && <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 8px', borderRadius: 8, background: v.bg, color: v.cor }}>{v.t}</span>}
              {p.concordancia != null && <span title="Quanto do relatório documental da IA o escritório confirmou" style={{ fontSize: 10, fontWeight: 800, padding: '1px 8px', borderRadius: 8, background: '#eef2ff', color: '#1e3a8a' }}>IA confirmada em {p.concordancia}%</span>}
              {p.licoes > 0 && <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 8px', borderRadius: 8, background: '#f0fdfa', color: '#0f766e' }}>{p.licoes} lições aprendidas</span>}
            </div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#111', overflowWrap: 'anywhere' }}>{p.titulo}</div>
            {p.resumo && <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.5 }}>{p.resumo}</div>}
            {texto && (
              <>
                <button onClick={() => setAberto(aberto === i ? null : i)} style={{ alignSelf: 'flex-start', background: 'none', border: 'none', padding: 0, color: '#7c3aed', fontSize: 12, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                  {aberto === i ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Texto do escritório
                </button>
                {aberto === i && <div style={{ fontSize: 12, color: '#334155', whiteSpace: 'pre-wrap', lineHeight: 1.5, maxHeight: 320, overflowY: 'auto', overflowWrap: 'anywhere' }}>{texto}</div>}
              </>
            )}
            {arquivos.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {arquivos.map((a) => a.url ? (
                  <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer"
                    style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '6px 10px', border: '1px solid #7c3aed', background: 'white', color: '#7c3aed', borderRadius: 8, fontSize: 12, fontWeight: 700, textDecoration: 'none', maxWidth: '100%' }}>
                    <FileText size={13} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.nome || 'Abrir'}</span>
                  </a>
                ) : (
                  <button key={a.arquivo} onClick={() => abrir(a.arquivo)} disabled={abrindo === a.arquivo}
                    style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '6px 10px', border: '1px solid #7c3aed', background: 'white', color: '#7c3aed', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', maxWidth: '100%' }}>
                    {abrindo === a.arquivo ? <Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> : <FileText size={13} />}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.nome || 'Parecer'}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
