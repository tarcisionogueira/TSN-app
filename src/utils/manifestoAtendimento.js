// App PWA da equipe (10/12): vive em /atendimento/ (atendimento.html, manifesto com escopo próprio).
// A 1ª versão trocava o manifesto via JS na mesma página do app do cliente — não funcionava para quem
// já tinha o app BidPro instalado: o escopo "/" dele captura o site inteiro e o Chrome só oferecia
// "Abrir no app". Com caminho próprio, são dois apps de verdade.
// 10/12 (noite): nem o caminho próprio bastou — o Chrome ainda via o app BidPro (escopo "/") cobrindo
// /atendimento/ e não oferecia instalar. Agora o app da equipe mora num SUBDOMÍNIO: para o navegador é
// outro site, logo outro app (DNS no Registro.br: CNAME atendimento -> Vercel). Em localhost/preview
// segue valendo o caminho, para dar para testar.
export const CAMINHO_APP_ATENDIMENTO = '/atendimento/#/atendimento';
export const HOST_APP_ATENDIMENTO = 'atendimento.bidprobrasil.com.br';
const ehProducao = (h) => /(^|\.)bidprobrasil\.com\.br$/.test(h);

export function noEnderecoDoApp() {
  if (typeof window === 'undefined') return false;
  const { hostname, pathname } = window.location;
  if (!pathname.startsWith('/atendimento')) return false;
  return !ehProducao(hostname) || hostname === HOST_APP_ATENDIMENTO;
}

function enderecoDoApp() {
  return ehProducao(window.location.hostname) ? `https://${HOST_APP_ATENDIMENTO}${CAMINHO_APP_ATENDIMENTO}` : CAMINHO_APP_ATENDIMENTO;
}

/** Já está DENTRO do app Atendimento instalado (janela própria). */
export function ehAppInstalado() {
  if (typeof window === 'undefined') return false;
  const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
  return standalone && noEnderecoDoApp();
}

/** Botão "Instalar app": fora do endereço do app, vai até ele; lá, abre a instalação. */
export function instalarAppAtendimento() {
  if (!noEnderecoDoApp()) { window.location.assign(enderecoDoApp()); return; }
  window.dispatchEvent(new CustomEvent('tsn:pwa-install', { detail: { app: 'BidPro Atendimento' } }));
}
