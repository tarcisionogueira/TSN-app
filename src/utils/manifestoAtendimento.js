import { useEffect } from 'react';

// Troca o manifesto do PWA enquanto a tela /atendimento está aberta (10/12). Assim "Instalar app"
// (Chrome/Edge) ou "Adicionar à Tela de Início" (iPhone) feito NESTA tela cria o app "BidPro
// Atendimento", que abre direto na fila — separado do app do cliente (manifest `id` diferente).
// Ao sair da tela, devolve o manifesto original.
const MANIFESTO = '/atendimento.webmanifest';

export function ehAppInstalado() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
}

export function useManifestoAtendimento() {
  useEffect(() => {
    const link = document.querySelector('link[rel="manifest"]');
    const titulo = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    const tema = document.querySelector('meta[name="theme-color"]');
    const antes = { href: link?.getAttribute('href'), titulo: titulo?.getAttribute('content'), tema: tema?.getAttribute('content') };
    link?.setAttribute('href', MANIFESTO);
    titulo?.setAttribute('content', 'Atendimento');
    tema?.setAttribute('content', '#075e54');
    return () => {
      if (link && antes.href) link.setAttribute('href', antes.href);
      if (titulo && antes.titulo) titulo.setAttribute('content', antes.titulo);
      if (tema && antes.tema) tema.setAttribute('content', antes.tema);
    };
  }, []);
}
