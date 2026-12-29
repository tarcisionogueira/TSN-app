/** Botão do WhatsApp nos e-mails de oportunidades (29/12). Arquivo pequeno de propósito: o webhook também o lê. */
/** Texto que abre a conversa. O webhook reconhece a origem por ele (RE_VEIO_DO_EMAIL): mudou um, mude o outro. */
export const WHATSAPP_TEXTO = 'Oi! Vim pelo e-mail de oportunidades do BidPro e quero conversar sobre os leilões de imóveis.';
export const WHATSAPP_URL = `https://wa.me/551151044959?text=${encodeURIComponent(WHATSAPP_TEXTO)}`;
export const RE_VEIO_DO_EMAIL = /\be-?mail de oportunidades\b/i;
