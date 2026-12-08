import React, { useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';

/**
 * PAINEL DA TURMA (08/12, PPA7D) — para a equipe: cada aluno com aula atual, % real e situação.
 * Lê a RPC `admin_turma_curso` (só equipe; o servidor recusa os demais). O % é o ASSISTIDO de
 * verdade (trechos que tocaram, sem pulos), média das aulas do curso.
 *
 * Erro de leitura aparece como erro, não como turma vazia: "nenhum aluno" e "não consegui ler" são
 * respostas diferentes e pedem ações diferentes.
 */
const SITUACAO = {
  nao_comecou: { txt: 'Não começou', cor: '#64748b', bg: '#f1f5f9' },
  comecou:     { txt: 'Começou',     cor: '#1d4ed8', bg: '#dbeafe' },
  metade:      { txt: 'Na metade',   cor: '#7c3aed', bg: '#ede9fe' },
  concluiu:    { txt: 'Concluiu',    cor: '#047857', bg: '#d1fae5' },
  pulou:       { txt: 'Pulou',       cor: '#b45309', bg: '#fef3c7' },
  parado:      { txt: 'Parado',      cor: '#b91c1c', bg: '#fee2e2' },
};

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

function Selo({ s }) {
  const c = SITUACAO[s] || { txt: s || '—', cor: '#334155', bg: '#f1f5f9' };
  return <span style={{ padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700, color: c.cor, background: c.bg, whiteSpace: 'nowrap' }}>{c.txt}</span>;
}

export default function AdminTurmaCurso({ curso, onClose }) {
  const [linhas, setLinhas] = useState(null);
  const [erro, setErro] = useState(null);
  const [aberto, setAberto] = useState(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const { data, error } = await supabase.rpc('admin_turma_curso', { p_curso: curso.id });
      if (!vivo) return;
      if (error) { setErro(error.message || 'falha ao ler a turma'); setLinhas([]); return; }
      setLinhas(Array.isArray(data) ? data : []);
    })();
    return () => { vivo = false; };
  }, [curso.id]);

  const contagem = (linhas || []).reduce((m, l) => ({ ...m, [l.situacao]: (m[l.situacao] || 0) + 1 }), {});

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '40px 16px', overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 14, width: '100%', maxWidth: 1100, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a' }}>Turma — {curso.titulo}</div>
            <div style={{ fontSize: 12, color: '#64748b' }}>% = assistido de verdade (sem pulos). Parado = 48 h sem assistir com o curso incompleto.</div>
          </div>
          <button onClick={onClose} style={{ border: '1px solid #e2e8f0', background: 'white', borderRadius: 8, padding: '6px 12px', cursor: 'pointer', fontWeight: 700 }}>Fechar</button>
        </div>

        {linhas === null && <div style={{ padding: 20, color: '#94a3b8' }}>Carregando…</div>}
        {erro && <div style={{ padding: 12, background: '#fee2e2', color: '#991b1b', borderRadius: 8, fontSize: 13 }}>Não consegui ler a turma: {erro}</div>}
        {linhas && !erro && linhas.length === 0 && <div style={{ padding: 20, color: '#64748b' }}>Nenhum aluno abriu ou comprou este curso ainda.</div>}

        {linhas && linhas.length > 0 && (
          <>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, fontSize: 12, color: '#334155' }}>
              <b>{linhas.length} aluno{linhas.length === 1 ? '' : 's'}:</b>
              {Object.keys(SITUACAO).filter((k) => contagem[k]).map((k) => <span key={k}><Selo s={k} /> {contagem[k]}</span>)}
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: '#475569', fontSize: 11, textTransform: 'uppercase' }}>
                    {['Aluno', 'Origem', 'Aula atual', 'Concluídas', '% do curso', 'Situação', 'Última atividade'].map((h) => <th key={h} style={{ padding: '8px 6px', borderBottom: '1px solid #e2e8f0' }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {linhas.map((l) => (
                    <React.Fragment key={l.user_id}>
                      <tr onClick={() => setAberto(aberto === l.user_id ? null : l.user_id)} style={{ cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '8px 6px' }}>
                          <div style={{ fontWeight: 700, color: '#0f172a' }}>{l.nome || '(sem nome)'}</div>
                          <div style={{ fontSize: 11, color: '#64748b' }}>{l.email || ''}{l.telefone ? ` · ${l.telefone}` : ''}</div>
                        </td>
                        <td style={{ padding: '8px 6px' }}>{l.origem === 'comprou' ? 'Comprou' : 'Plano'}</td>
                        <td style={{ padding: '8px 6px' }}>{l.aula_atual ? `${l.aula_atual}. ${l.aula_atual_titulo || ''}` : '—'}</td>
                        <td style={{ padding: '8px 6px' }}>{l.aulas_concluidas}/{l.total_aulas}</td>
                        <td style={{ padding: '8px 6px', minWidth: 110 }}>
                          <div style={{ height: 6, background: '#f1f5f9', borderRadius: 4, overflow: 'hidden' }}>
                            <div style={{ width: `${Math.min(100, Number(l.pct_curso) || 0)}%`, height: '100%', background: '#0D63DB' }} />
                          </div>
                          <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>{Math.floor(Number(l.pct_curso) || 0)}%</div>
                        </td>
                        <td style={{ padding: '8px 6px' }}><Selo s={l.situacao} /></td>
                        <td style={{ padding: '8px 6px', whiteSpace: 'nowrap' }}>{fmt(l.ultima_atividade)}{l.parado_desde ? <div style={{ fontSize: 11, color: '#b91c1c' }}>parado desde {fmt(l.parado_desde)}</div> : null}</td>
                      </tr>
                      {aberto === l.user_id && (
                        <tr>
                          <td colSpan={7} style={{ padding: '6px 6px 12px', background: '#f8fafc' }}>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                              {(l.aulas || []).map((a) => (
                                <div key={a.n} style={{ border: '1px solid #e2e8f0', background: 'white', borderRadius: 8, padding: '6px 10px', fontSize: 12 }}>
                                  <b>Aula {a.n}</b> · {Math.floor(Number(a.pct) || 0)}% <Selo s={a.situacao} />
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
