// AVISO NA TELA DE SAQUE (05/12, dono): parceiro com conta Asaas cadastrada recebe a comissão da
// indicação direta NA COMPENSAÇÃO do pagamento (split), sem esperar o dia 10. Quem ainda não tem
// conta vê o link de afiliado da empresa (configurado em Admin → Financeiro → Carteiras Asaas).
// Leitura falhou = não mostra nada (aviso é informativo; nunca inventa estado).
import React, { useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';

export default function AvisoSplitAsaas({ compacto = false }) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    let vivo = true;
    supabase.rpc('asaas_split_info').then(({ data, error }) => {
      if (error) { console.warn('[AvisoSplitAsaas]', error.message); return; }
      if (vivo) setInfo(data || null);
    });
    return () => { vivo = false; };
  }, []);
  if (!info) return null;

  const caixa = { marginTop: 10, padding: compacto ? '8px 10px' : '10px 12px', borderRadius: 10, fontSize: 12, lineHeight: 1.55 };
  if (info.split_ativo) {
    return (
      <div style={{ ...caixa, background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534' }}>
        ⚡ <b>Sua conta Asaas está cadastrada.</b> Comissões de indicação direta pagas via Asaas caem na sua
        conta assim que o pagamento compensa — sem pedir saque. As demais seguem o saque do dia 10.
      </div>
    );
  }
  return (
    <div style={{ ...caixa, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a' }}>
      ⚡ <b>Receba na hora:</b> se você tem conta no Asaas, a comissão da indicação direta cai na sua conta
      assim que o pagamento compensa, sem esperar o dia 10. Envie o seu <i>walletId</i> (Asaas → Minha conta →
      Integrações) pelo suporte para cadastrarmos.
      {info.link_afiliado && (
        <> Ainda não tem conta?{' '}
          <a href={info.link_afiliado} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>Abrir conta no Asaas</a>.
        </>
      )}
    </div>
  );
}
