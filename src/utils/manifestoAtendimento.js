// App PWA da equipe (10/12): vive em /atendimento/ (atendimento.html, manifesto com escopo próprio).
// A 1ª versão trocava o manifesto via JS na mesma página do app do cliente — não funcionava para quem
// já tinha o app BidPro instalado: o escopo "/" dele captura o site inteiro e o Chrome só oferecia
// "Abrir no app". Com caminho próprio, são dois apps de verdade.
export const CAMINHO_APP_ATENDIMENTO = '/atendimento/#/atendimento';

export function noEnderecoDoApp() {
  return typeof window !== 'undefined' && window.location.pathname.startsWith('/atendimento');
}

/** Já está DENTRO do app Atendimento instalado (janela própria). */
export function ehAppInstalado() {
  if (typeof window === 'undefined') return false;
  const standalone = window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
  return standalone && noEnderecoDoApp();
}

/** Botão "Instalar app": fora do endereço do app, vai até ele; lá, abre a instalação. */
export function instalarAppAtendimento() {
  if (!noEnderecoDoApp()) { window.location.assign(CAMINHO_APP_ATENDIMENTO); return; }
  window.dispatchEvent(new CustomEvent('tsn:pwa-install', { detail: { app: 'BidPro Atendimento' } }));
}
