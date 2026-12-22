import { useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';

/**
 * "Para quem é esta operação?" (22/12, dono) — SÓ cliente cadastrado. `valor` = null (estudo seu, sem cliente) |
 * { id, nome }. `onChange(valor)`. A busca checa o `error` do postgrest: falha de leitura aparece, não vira "ninguém".
 */
const inp = { padding: '7px 9px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12.5, fontFamily: 'inherit', boxSizing: 'border-box' };

export default function ClienteCadastroPicker({ valor, onChange, rotulo = 'Para quem é esta operação' }) {
  const [q, setQ] = useState('');
  const [lista, setLista] = useState([]);
  const [erro, setErro] = useState('');

  useEffect(() => {
    const termo = q.trim();
    if (termo.length < 2) { setLista([]); setErro(''); return undefined; }
    let vivo = true;
    const t = setTimeout(async () => {
      const { data, error } = await supabase.from('perfis').select('id,nome,role').eq('ativo', true).ilike('nome', `%${termo}%`).order('nome').limit(8);
      if (!vivo) return;
      if (error) { setErro(`Não consegui buscar no cadastro: ${error.message}`); setLista([]); return; }
      setErro(''); setLista(data || []);
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [q]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11.5, color: '#475569' }}>
      <span style={{ fontWeight: 700, color: '#334155' }}>{rotulo}</span>
      {valor ? (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <strong style={{ color: '#111' }}>{valor.nome || 'Cliente'}</strong>
          <button type="button" onClick={() => { onChange(null); setQ(''); }} style={{ background: 'none', border: 'none', color: '#0D63DB', cursor: 'pointer', fontSize: 11.5, padding: 0, fontWeight: 700 }}>trocar</button>
        </div>
      ) : (
        <>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente cadastrado pelo nome (vazio = estudo seu)" style={{ ...inp, width: '100%' }} />
          {lista.length > 0 && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, background: '#fff', maxHeight: 180, overflowY: 'auto' }}>
              {lista.map((p) => (
                <button key={p.id} type="button" onClick={() => { onChange({ id: p.id, nome: p.nome }); setLista([]); }}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 9px', border: 'none', borderBottom: '1px solid #f1f5f9', background: 'none', cursor: 'pointer', fontSize: 12 }}>
                  {p.nome} <span style={{ color: '#94a3b8' }}>· {p.role}</span>
                </button>
              ))}
            </div>
          )}
          {q.trim().length >= 2 && !lista.length && !erro && <span style={{ color: '#94a3b8' }}>Ninguém com esse nome no cadastro. Cadastre a pessoa antes de vincular.</span>}
          {!q.trim() && <span style={{ color: '#94a3b8' }}>Sem cliente: fica como estudo seu e o boleto vem para você.</span>}
        </>
      )}
      {erro && <span style={{ color: '#b91c1c' }}>{erro}</span>}
    </div>
  );
}
