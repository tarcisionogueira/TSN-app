// CENTRAL DE ALERTAS (10/12) — o lugar único dos alertas internos (erro de rota, falha de scraper, fontes,
// avisos de parcela). Antes cada um era um e-mail; agora vira uma linha aqui (repetição soma ocorrências)
// e sai no resumo do health-check, 2x/dia. Só o crítico (dinheiro) ainda manda e-mail na hora.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';

const COR = { critico: '#991b1b', agir: '#dc2626', saber: '#d97706' };
const ROTULO = { critico: 'Crítico', agir: 'Agir', saber: 'Para saber' };
const ORIGEM = { erro_rota: 'Erro de rota', scraper: 'Scraper', fontes: 'Fontes', parcela: 'Parcela', health: 'Saúde do sistema',
  onr: 'ONR', seguranca: 'Segurança', instagram: 'Instagram', whatsapp: 'WhatsApp', honorarios: 'Honorários' };
const dt = (v) => (v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

export default function AlertasCentral() {
  const [ver, setVer] = useState('abertos');
  const [lista, setLista] = useState([]);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [aberto, setAberto] = useState(null);

  const carregar = useCallback(async () => {
    setCarregando(true); setErro('');
    let q = supabase.from('alertas_central').select('*').order('ultima_em', { ascending: false }).limit(200);
    q = ver === 'abertos' ? q.is('resolvido_em', null) : q.not('resolvido_em', 'is', null);
    const { data, error } = await q;
    if (error) { setErro(`Não consegui ler os alertas: ${error.message}`); setLista([]); }
    else setLista(data || []);
    setCarregando(false);
  }, [ver]);
  useEffect(() => { carregar(); }, [carregar]);

  const resolver = async (a, resolvido) => {
    const { data, error } = await supabase.rpc('alerta_resolver', { p_id: a.id, p_resolvido: resolvido });
    if (error || !data) { alert(`Não foi possível ${resolvido ? 'resolver' : 'reabrir'}: ${error?.message || 'nenhuma linha alterada'}`); return; }
    carregar();
  };

  const cont = (n) => lista.filter((a) => a.nivel === n).length;
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, fontSize: 18 }}>🔔 Central de alertas</h3>
        {['abertos', 'resolvidos'].map((v) => (
          <button key={v} onClick={() => setVer(v)} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #cbd5e1', cursor: 'pointer',
            background: ver === v ? '#0D63DB' : '#fff', color: ver === v ? '#fff' : '#334155', fontWeight: 600 }}>
            {v === 'abertos' ? 'Abertos' : 'Resolvidos'}
          </button>
        ))}
        <button onClick={carregar} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer' }}>↻ Atualizar</button>
        {ver === 'abertos' && !carregando && !erro && (
          <span style={{ fontSize: 13, color: '#64748b' }}>
            {cont('critico')} crítico · {cont('agir')} agir · {cont('saber')} para saber
          </span>
        )}
      </div>
      <p style={{ margin: 0, fontSize: 13, color: '#64748b' }}>
        Os alertas internos chegam aqui em vez de virar um e-mail cada. O resumo vai por e-mail 2x/dia (health-check);
        só erro em pagamento, webhook ou saque manda e-mail na hora.
      </p>
      {erro && <div style={{ color: '#b91c1c', fontSize: 14 }}>{erro}</div>}
      {carregando ? <div style={{ color: '#64748b' }}>Carregando…</div> : !erro && !lista.length ? (
        <div style={{ color: '#15803d', fontSize: 14 }}>{ver === 'abertos' ? '✅ Nenhum alerta aberto.' : 'Nenhum alerta resolvido ainda.'}</div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {lista.map((a) => (
            <div key={a.id} style={{ border: '1px solid #e2e8f0', borderLeft: `4px solid ${COR[a.nivel] || '#64748b'}`, borderRadius: 8, padding: '10px 12px', background: '#fff' }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: COR[a.nivel] }}>{ROTULO[a.nivel] || a.nivel}</span>
                <span style={{ fontSize: 11, color: '#64748b' }}>{ORIGEM[a.origem] || a.origem}</span>
                <b style={{ fontSize: 14, cursor: 'pointer', flex: 1, minWidth: 200 }} onClick={() => setAberto(aberto === a.id ? null : a.id)}>{a.titulo}</b>
                {a.ocorrencias > 1 && <span style={{ fontSize: 12, color: '#64748b' }}>{a.ocorrencias}×</span>}
                <span style={{ fontSize: 12, color: '#64748b' }}>{dt(a.ultima_em)}</span>
                {a.link && <a href={a.link} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>abrir</a>}
                <button onClick={() => resolver(a, ver === 'abertos')} style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #cbd5e1', background: '#fff', cursor: 'pointer', fontSize: 12 }}>
                  {ver === 'abertos' ? '✓ Resolver' : 'Reabrir'}
                </button>
              </div>
              {aberto === a.id && (
                <div style={{ marginTop: 8, fontSize: 13, color: '#334155', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                  {a.detalhe || 'Sem detalhe.'}
                  <div style={{ marginTop: 6, fontSize: 12, color: '#64748b' }}>
                    Primeira vez: {dt(a.primeira_em)} · última: {dt(a.ultima_em)}{a.resumido_em ? ` · no resumo de ${dt(a.resumido_em)}` : ' · ainda não foi ao resumo'}
                    {a.resolvido_em ? ` · resolvido em ${dt(a.resolvido_em)}${a.resolvido_por ? '' : ` (automático${a.resolucao ? `: ${a.resolucao}` : ''})`}` : ''}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
