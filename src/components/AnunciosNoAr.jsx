import React from 'react';
import { ExternalLink } from 'lucide-react';
import { apiCall } from '../utils/apiCall';

// ANÚNCIOS NO AR AGORA (29/12, dono: "o Índice continua abrindo vários anúncios expirados"). Lidos no portal na hora da
// consulta (api/indice-anuncios), então o link abre. São para comparar: não entram no cálculo do Índice.
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });

export default function AnunciosNoAr({ busca, cidade, onCarregar }) {
  const [estado, setEstado] = React.useState({ carregando: true });
  const [vez, setVez] = React.useState(0);
  // Congelada na montagem: o formulário muda enquanto a pessoa digita outra cidade; o bloco remonta a cada consulta.
  const [alvo] = React.useState(() => new URLSearchParams({ cidade: cidade || busca.cidade || '', uf: busca.uf || '', bairro: busca.bairro || '', tipo: busca.tipo || '' }).toString());
  const avisar = React.useRef(onCarregar);

  React.useEffect(() => {
    let vivo = true;
    (async () => {
      let d;
      try { const r = await apiCall(`/api/indice-anuncios?${alvo}`); d = await r.json(); if (!r.ok) d = { ok: false }; }
      catch (e) { console.warn('[anuncios-no-ar]', e?.message); d = { ok: false }; }
      if (!vivo) return;
      setEstado(d);
      if (d.ok) avisar.current?.(d);
    })();
    return () => { vivo = false; };
  }, [alvo, vez]);

  const caixa = { background: 'white', border: '1px solid #bbf7d0', borderRadius: 14, padding: '16px 18px' };
  const nota = { fontSize: 12, color: '#64748b', lineHeight: 1.5 };
  const lista = estado.anuncios || [];
  return (
    <div style={caixa}>
      <div style={{ fontSize: 13, fontWeight: 800, color: '#0f172a', marginBottom: 4 }}>Anúncios no ar agora</div>
      {estado.carregando && <div style={nota}>Buscando no portal os imóveis anunciados hoje. Leva alguns segundos.</div>}
      {!estado.carregando && !estado.ok && (
        <div style={nota}>Não conseguimos ler o portal agora.{' '}
          <button onClick={() => { setEstado({ carregando: true }); setVez((v) => v + 1); }} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, fontSize: 12, cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}>Tentar de novo</button>
        </div>
      )}
      {estado.ok && !lista.length && <div style={nota}>O portal não tem anúncio desse tipo nesta cidade hoje.</div>}
      {estado.ok && lista.length > 0 && (<>
        <div style={{ ...nota, fontSize: 11, marginBottom: 12 }}>
          {estado.nivel === 'cidade' && busca.bairro ? 'Sem anúncios no bairro; estes são da cidade. ' : ''}
          Lidos no Chaves na Mão{estado.lido_em ? ` em ${new Date(estado.lido_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}. Servem para comparar e não entram no cálculo do Índice.
        </div>
        {['venda', 'locacao'].map((esp) => {
          const itens = lista.filter((a) => a.especie === esp);
          if (!itens.length) return null;
          const cor = esp === 'venda' ? '#0D63DB' : '#7c3aed';
          return (
            <div key={esp} style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: cor, marginBottom: 6 }}>{esp === 'venda' ? 'VENDA' : 'LOCAÇÃO'}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {itens.map((a) => (
                  <a key={a.url} href={a.url} target="_blank" rel="noopener noreferrer nofollow"
                    style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 12px', background: '#f8fafc', borderRadius: 9, textDecoration: 'none', flexWrap: 'wrap' }}>
                    <span style={{ minWidth: 0, flex: '1 1 220px' }}>
                      <span style={{ display: 'block', fontSize: 12.5, color: '#0f172a', fontWeight: 600 }}>{a.titulo || a.endereco || a.bairro}</span>
                      <span style={{ display: 'block', fontSize: 11, color: '#64748b', marginTop: 2 }}>{[a.bairro, a.area_m2 && `${a.area_m2} m²`, a.area_m2 && `${brl(a.valor_total / a.area_m2)}/m²`].filter(Boolean).join(' · ')}</span>
                    </span>
                    <span style={{ textAlign: 'right' }}>
                      <span style={{ display: 'block', fontSize: 13, fontWeight: 800, color: cor }}>{brl(a.valor_total)}{esp === 'locacao' ? '/mês' : ''}</span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: '#0D63DB', fontWeight: 700 }}>abrir anúncio <ExternalLink size={11} /></span>
                    </span>
                  </a>
                ))}
              </div>
            </div>
          );
        })}
      </>)}
    </div>
  );
}
