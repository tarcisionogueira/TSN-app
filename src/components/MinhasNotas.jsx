import React, { useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';
import { apiCall } from '../utils/apiCall';
import DadosNotaFiscal from './DadosNotaFiscal';

const rotulo = (n) => `${n.tipo === 'servico' ? 'Nota de serviço' : 'Nota de livros e revista'}${n.numero ? ` nº ${n.numero}` : ''}`;

/**
 * Notas do cliente na Área de Membros (22/12). A compra rápida só pede CPF; a nota de livro exige endereço. Em vez de
 * alongar o checkout, o endereço é pedido aqui, e só a quem tem nota esperando por ele. Sem nota, não aparece nada.
 */
export default function MinhasNotas({ userId }) {
  const [notas, setNotas] = useState([]);
  const [nf, setNf] = useState(null);
  const [salvo, setSalvo] = useState(false);

  useEffect(() => {
    if (!userId) return undefined;
    let vivo = true;
    (async () => {
      const { data, error } = await supabase.from('notas_fiscais').select('id,tipo,numero,codigo_verificacao,pdf_url,status,emitida_em')
        .eq('user_id', userId).in('status', ['aguardando_dados', 'emitida']).order('created_at', { ascending: false }).limit(24);
      if (error) { console.error('[MinhasNotas]', error.message); return; }
      if (!vivo) return;
      setNotas(data);
      if (!data.some((n) => n.status === 'aguardando_dados')) return;
      const r = await apiCall('/api/dados-nota-fiscal?perfil=1');
      const j = r.ok ? await r.json().catch(() => null) : null;
      if (!j?.nf) { console.error('[MinhasNotas] dados do perfil', r.status); return; }
      if (vivo) setNf(j.nf);
    })().catch((e) => console.error('[MinhasNotas]', e?.message || e));
    return () => { vivo = false; };
  }, [userId]);

  const prontas = notas.filter((n) => n.status === 'emitida' && (n.pdf_url || n.numero));
  const falta = nf && !nf.completo;
  if (!falta && !salvo && !prontas.length) return null;
  return (
    <section style={{ background: '#fff', color: '#0f172a', borderRadius: 14, padding: '18px 20px', margin: '0 0 6px' }}>
      <h2 style={{ margin: '0 0 6px', fontSize: 18, fontWeight: 800 }}>Notas fiscais</h2>
      {salvo && <p role="status" style={{ margin: '0 0 10px', fontSize: 14, color: '#047857' }}>Dados salvos. Sua nota fiscal será emitida em breve.</p>}
      {falta && !salvo && (
        <>
          <p style={{ margin: '0 0 12px', fontSize: 14, color: '#475569' }}>Complete seu endereço para emitirmos a nota da sua compra.</p>
          <DadosNotaFiscal alvo={{ perfil: true }} nf={nf} soCpf textoBotao="Salvar endereço" onSalvo={() => setSalvo(true)} />
        </>)}
      {prontas.length > 0 && (
        <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {prontas.map((n) => (
            <li key={n.id} style={{ padding: '7px 0', fontSize: 14 }}>
              {n.pdf_url
                ? <a href={n.pdf_url} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>{rotulo(n)}</a>
                : <><strong>{rotulo(n)}</strong>{n.codigo_verificacao ? `, código de verificação ${n.codigo_verificacao}` : ''}</>}{n.emitida_em ? `, ${new Date(n.emitida_em).toLocaleDateString('pt-BR')}` : ''}
            </li>))}
        </ul>)}
    </section>
  );
}
