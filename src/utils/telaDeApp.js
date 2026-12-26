// TELA DE APP (26/12, dono, print do iPhone): no Atendimento a página rolava por trás da conversa e o rodapé preto do
// site aparecia. O teclado do iPhone empurra a página para cima e, ao fechar, nem sempre a devolve: a conversa (position:
// fixed) ficava deslocada, sem cabeçalho, até a pessoa rolar a parte preta. Aqui a página NÃO rola (classe `tela-app` no
// html, ver index.css): só o miolo rola. E a área usável segue o visualViewport em duas variáveis:
//   --app-altura = altura livre acima do teclado   ·   --app-topo = quanto o iPhone deslocou a tela
import { useEffect } from 'react';

const ehCampo = (el) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

export function useTelaDeApp(ativa) {
  useEffect(() => {
    if (!ativa) return undefined;
    const html = document.documentElement;
    const vv = window.visualViewport;
    html.classList.add('tela-app');
    window.scrollTo(0, 0);
    const medir = () => {
      // Com zoom de pinça a medida é a da lupa, não a da tela: mantém o tamanho cheio.
      if (!vv || vv.scale > 1.05) { html.style.removeProperty('--app-altura'); html.style.removeProperty('--app-topo'); return; }
      // Sem campo em foco não há teclado: vale o 100dvh do CSS.
      if (ehCampo(document.activeElement)) html.style.setProperty('--app-altura', `${Math.round(vv.height)}px`);
      else html.style.removeProperty('--app-altura');
      html.style.setProperty('--app-topo', `${Math.max(0, Math.round(vv.offsetTop))}px`);
    };
    // Teclado fechou: devolve a página ao lugar. O iPhone termina a animação depois do blur, daí a 2ª e a 3ª vez.
    const prazos = new Set();
    const depois = (ms) => { const t = setTimeout(() => { prazos.delete(t); if (!ehCampo(document.activeElement)) window.scrollTo(0, 0); medir(); }, ms); prazos.add(t); };
    const aoSair = () => { depois(0); depois(120); depois(400); };
    const aoVoltar = () => { if (document.visibilityState === 'visible') aoSair(); };
    medir();
    vv?.addEventListener('resize', medir);
    vv?.addEventListener('scroll', medir);
    document.addEventListener('focusin', medir);
    document.addEventListener('focusout', aoSair);
    document.addEventListener('visibilitychange', aoVoltar);
    return () => {
      vv?.removeEventListener('resize', medir);
      vv?.removeEventListener('scroll', medir);
      document.removeEventListener('focusin', medir);
      document.removeEventListener('focusout', aoSair);
      document.removeEventListener('visibilitychange', aoVoltar);
      prazos.forEach(clearTimeout);
      html.classList.remove('tela-app');
      html.style.removeProperty('--app-altura');
      html.style.removeProperty('--app-topo');
    };
  }, [ativa]);
}

/** Leva ao topo a parte que rola: o miolo na tela de app, a página nas demais. */
export function irAoTopo(behavior = 'auto') {
  const miolo = document.querySelector('.tela-app .app-miolo');
  if (miolo) miolo.scrollTo({ top: 0, behavior });
  else window.scrollTo({ top: 0, behavior });
}
