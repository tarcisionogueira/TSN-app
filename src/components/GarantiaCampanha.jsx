import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';

// GARANTIA DA OFERTA DE CAMPANHA (13/12, dono): a palestra do PPA7D promete 15 dias de garantia, e o reembolso só é
// efetivado pelo dono ou pelo Romualdo. Quem vê, a lista e o prazo vêm do servidor (api/garantia-produto-reembolsar);
// para qualquer outra pessoa o GET responde 403 e o painel não aparece.
const brl = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const data = (s) => (s ? new Date(s).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');

async function chamar(metodo, corpo) {
  const { data: { session } } = await supabase.auth.getSession();
  const r = await fetch('/api/garantia-produto-reembolsar', {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ok: r.ok, j };
}

export default function GarantiaCampanha({ style }) {
  const [estado, setEstado] = useState({ carregando: true, autorizado: false, compras: [], erro: null });
  const [aberto, setAberto] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const { status, ok, j } = await chamar('GET');
      if (status === 401 || status === 403) { setEstado({ carregando: false, autorizado: false, compras: [], erro: null }); return; }
      if (!ok) { setEstado({ carregando: false, autorizado: true, compras: [], erro: j.error || `HTTP ${status}` }); return; }
      setEstado({ carregando: false, autorizado: true, compras: j.compras || [], erro: null });
    } catch (e) {
      setEstado({ carregando: false, autorizado: true, compras: [], erro: e?.message || String(e) });
    }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  if (estado.carregando || !estado.autorizado) return null;

  async function reembolsar(c) {
    const motivo = window.prompt(`Reembolsar ${brl(c.valor)} de ${c.nome || 'cliente'} pela garantia? O acesso ao curso e o plano concedido saem quando o gateway (Asaas ou Mercado Pago) confirmar.\n\nMotivo (opcional):`, '');
    if (motivo === null) return;
    try {
      const { ok, status, j } = await chamar('POST', { compra_id: c.id, motivo });
      window.alert(ok && j.ok ? (j.aviso || 'Estorno solicitado ao gateway.') : (j.error || `Falhou (HTTP ${status}).`));
    } catch (e) {
      window.alert(`Não consegui falar com o servidor: ${e?.message || e}. Confira no painel do gateway antes de tentar de novo.`);
    }
    carregar();
  }

  const dentro = estado.compras.filter((c) => c.pode).length;
  return (
    <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '10px 16px', ...style }}>
      <button onClick={() => setAberto(!aberto)} style={{ all: 'unset', cursor: 'pointer', fontSize: 13, fontWeight: 700, color: '#0f172a' }}>
        🛡️ Garantia da oferta de campanha — {dentro} compra(s) dentro do prazo {aberto ? '▲' : '▼'}
      </button>
      {aberto && (
        <div style={{ marginTop: 10, fontSize: 12.5 }}>
          {estado.erro && <div style={{ color: '#b91c1c', marginBottom: 8 }}>Não consegui carregar: {estado.erro}</div>}
          {!estado.compras.length && !estado.erro && <div style={{ color: '#64748b' }}>Nenhuma compra com oferta de campanha.</div>}
          {estado.compras.map((c) => (
            <div key={c.id} style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', borderTop: '1px solid #f1f5f9' }}>
              <div style={{ minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>
                <b>{c.nome || c.user_id}</b> · {c.produto} · {brl(c.valor)} · pago em {data(c.pago_em)} · {c.oferta}
                <div style={{ color: '#64748b' }}>
                  {c.reembolsada_em ? `reembolsada em ${data(c.reembolsada_em)}` : c.pode ? `garantia até ${data(c.garantia_ate)}` : `sem reembolso: ${c.motivo}`}
                </div>
              </div>
              {c.pode && (
                <button onClick={() => reembolsar(c)} style={{ flexShrink: 0, padding: '6px 10px', borderRadius: 8, border: 'none', background: '#ef4444', color: '#fff', fontWeight: 600, cursor: 'pointer', fontSize: 12 }}>
                  Reembolsar
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
