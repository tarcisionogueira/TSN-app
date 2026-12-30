import React, { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { registrarEvento } from '../utils/tracker';

// WhatsApp OFICIAL na página pública (11/12, dono): quem não clica em "Criar conta" pode falar com a gente.
// A conversa cai na IA do WhatsApp, que monta o perfil e oferece criar a conta Explorador sem custo
// (o marcador [[CONTA]] em chat-suporte.js). A mensagem pronta diz de onde a pessoa veio.
export const WA_OFICIAL = '551151044959';
// Caminho escolhido no topo da tela de planos (29/12): a conversa já começa pelo assunto da pessoa.
const TEXTO_CAMINHO = {
  pro: 'quero analisar leilões por conta própria.',
  aprender: 'quero aprender sobre leilão antes de comprar.',
  equipe: 'quero saber como a equipe acompanha a compra.',
};
export function linkWhatsappSite(origem = 'site', caminho = '') {
  const texto = origem === 'planos'
    ? `Olá! Vim pela página de planos do BidPro e ${TEXTO_CAMINHO[caminho] || 'quero tirar uma dúvida.'}`
    : 'Olá! Vim pelo site do BidPro e quero saber mais.';
  return `https://wa.me/${WA_OFICIAL}?text=${encodeURIComponent(texto)}`;
}

/** Botão flutuante (canto inferior direito). Recolhe para só o ícone no celular depois de rolar; `soIcone` = recolhido desde o início. */
export default function BotaoWhatsappLp({ origem = 'site', mobile = false, caminho = '', soIcone = false }) {
  const [rolou, setRolou] = useState(false);
  useEffect(() => {
    const f = () => setRolou(window.scrollY > 400);
    f();
    window.addEventListener('scroll', f, { passive: true });
    return () => window.removeEventListener('scroll', f);
  }, []);
  const compacto = mobile && (rolou || soIcone);
  return (
    <a href={linkWhatsappSite(origem, caminho)} target="_blank" rel="noopener noreferrer"
      onClick={() => registrarEvento('lp_cta', { alvo: `wa_flutuante_${origem}` })}
      aria-label="Fale com a gente no WhatsApp"
      style={{
        position: 'fixed', right: 18, bottom: 'calc(18px + env(safe-area-inset-bottom))', zIndex: 900,
        display: 'inline-flex', alignItems: 'center', gap: 9, textDecoration: 'none',
        background: '#16a34a', color: '#fff', fontWeight: 800, fontSize: 14.5,
        padding: compacto ? 14 : '12px 18px 12px 14px', borderRadius: 999,
        boxShadow: '0 10px 28px rgba(22,163,74,0.38), 0 2px 6px rgba(0,0,0,0.18)',
      }}>
      <MessageCircle size={22} />
      {!compacto && <span>Fale com a gente</span>}
    </a>
  );
}
