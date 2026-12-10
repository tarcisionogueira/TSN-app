import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ehRotaDeCampanha } from '../utils/rotaCampanha';

// Banner de instalação do PWA (Etapa 1). Aparece só quando faz sentido:
//  • Android/Chrome/Edge: captura o evento `beforeinstallprompt` e mostra "Instalar app"
//    (o clique dispara o prompt nativo de instalação).
//  • iOS/Safari: não há prompt programático → mostra a instrução manual "Compartilhar →
//    Adicionar à Tela de Início" (é o que destrava, inclusive, o push no iPhone).
//  • Se já está instalado (display-mode: standalone) ou o usuário dispensou, não aparece.
//  • AUTO-OFERTA no máximo UMA VEZ (flag `ofertado`): depois disso o usuário instala pelo
//    item FIXO do menu ("Instalar app"). Evita o popup reaparecer toda visita (inclusive no
//    iOS, onde não dá para detectar de forma confiável que já foi instalado pelo Safari).
const DISPENSADO = 'bidpro_pwa_dispensado';
const OFERTADO = 'bidpro_pwa_ofertado';

function ehStandalone() {
  return window.matchMedia?.('(display-mode: standalone)')?.matches
    || window.navigator.standalone === true;
}
// iPhone/iPad em QUALQUER navegador (Chrome iOS, Instagram, Facebook): lá só o Safari instala o app.
function ehAparelhoApple() {
  const ua = window.navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document);
}
function ehIOS() {
  const ua = window.navigator.userAgent || '';
  const iOS = /iphone|ipad|ipod/i.test(ua)
    || (/Macintosh/.test(ua) && 'ontouchend' in document); // iPad iPadOS se passa por Mac
  const safari = /safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
  return iOS && safari;
}

export default function PwaInstall() {
  const loc = useLocation();
  const [prompt, setPrompt] = useState(null); // evento beforeinstallprompt (Android/desktop)
  const [iosAberto, setIosAberto] = useState(false);
  const [visivel, setVisivel] = useState(false);
  const [forcado, setForcado] = useState(false); // aberto manualmente (menu / landing)
  // O listener abaixo fecha sobre o 1º render: o evento do prompt fica num ref para o gatilho manual.
  const promptRef = useRef(null);
  const [pulso, setPulso] = useState(0); // re-anima o banner a cada clique manual
  // 10/12: a tela Atendimento pede o app DELA (manifesto próprio); o texto diz qual app vai ser instalado.
  const [appNome, setAppNome] = useState('');
  // 23/10 — na página inicial de venda o banner só aparece DEPOIS que a pessoa rola (antes cobria a
  // faixa de prova logo no topo, na primeira tela, que é onde a maioria decide).
  const [rolou, setRolou] = useState(false);
  // A Landing avisa quando monta/desmonta (ela é lazy: checar o DOM na hora do render chegava antes dela).
  const [naLanding, setNaLanding] = useState(() => typeof window !== 'undefined' && !!window.__tsnLanding);
  useEffect(() => {
    const f = () => setNaLanding(!!window.__tsnLanding);
    window.addEventListener('tsn:landing', f);
    return () => window.removeEventListener('tsn:landing', f);
  }, []);
  useEffect(() => {
    if (rolou) return undefined;
    const f = () => { if (window.scrollY > 900) setRolou(true); };
    window.addEventListener('scroll', f, { passive: true });
    return () => window.removeEventListener('scroll', f);
  }, [rolou]);

  useEffect(() => {
    const dispensadoAntes = () => localStorage.getItem(DISPENSADO) === '1';
    const jaOfertado = () => localStorage.getItem(OFERTADO) === '1';
    const marcarOfertado = () => { try { localStorage.setItem(OFERTADO, '1'); } catch { /* ok */ } };
    // Auto-oferta UMA vez só: instalado OU dispensado OU já ofertado → não aparece sozinho.
    const podeAutoOfertar = () => !ehStandalone() && !dispensadoAntes() && !jaOfertado();

    // beforeinstallprompt: GUARDA sempre o evento (o gatilho do menu precisa dele),
    // mas só auto-abre o banner UMA vez (depois, via item fixo do menu).
    const onPrompt = (e) => {
      e.preventDefault();
      promptRef.current = e;
      setPrompt(e);
      if (podeAutoOfertar()) { setVisivel(true); marcarOfertado(); }
    };
    window.addEventListener('beforeinstallprompt', onPrompt);

    const onInstalled = () => { setVisivel(false); setPrompt(null); setForcado(false);
      try { localStorage.setItem(DISPENSADO, '1'); localStorage.setItem(OFERTADO, '1'); } catch { /* ok */ } };
    window.addEventListener('appinstalled', onInstalled);

    // Gatilho manual pelo menu interno / landing ("Instalar app"): abre SEMPRE
    // (ignora o "dispensado"), a menos que o app já esteja instalado.
    // 24/10: o 1º clique só abria uma barra pequena no rodapé (quase invisível em 1920px) que pedia
    // um 2º clique, e os seguintes não mudavam nada (PostHog: $dead_click em série). Agora, com o prompt
    // nativo em mãos, abre-o direto (ainda dentro do gesto do clique); sem ele, vai ao passo a passo.
    const onManual = (e) => {
      setAppNome(e?.detail?.app || '');
      if (ehStandalone()) return;
      const ev = promptRef.current;
      if (ev) {
        promptRef.current = null;
        try { ev.prompt(); Promise.resolve(ev.userChoice).catch(() => {}).finally(() => setPrompt(null)); return; }
        catch { /* prompt já consumido — cai no passo a passo */ }
      }
      setForcado(true); setIosAberto(true); setVisivel(true); setPulso((n) => n + 1);
    };
    window.addEventListener('tsn:pwa-install', onManual);

    // iOS Safari não dispara beforeinstallprompt — auto-oferta a instrução manual UMA vez.
    if (ehIOS() && podeAutoOfertar()) { setVisivel(true); marcarOfertado(); }

    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      window.removeEventListener('tsn:pwa-install', onManual);
    };
  }, []);

  // 01/09 — NÃO NA LANDING DE CAMPANHA. O banner é `position:fixed` com z-index 9999 e um
  // botão AZUL: numa página cujo único trabalho é converter, ele vira o elemento mais
  // destacado da tela, disputando com o CTA de inscrição. Medido: aparece no iOS Safari e
  // NÃO nos navegadores internos do Facebook e do Instagram — atinge uma fatia do tráfego
  // pago, não todo ele. Mesmo assim não há motivo para oferecer instalar app a quem ainda
  // não se inscreveu. O `useEffect` acima continua rodando de propósito: o evento
  // `beforeinstallprompt` precisa ser capturado mesmo aqui, senão ele se perde para o
  // resto da sessão e o item "Instalar app" do menu deixaria de funcionar depois.
  if (ehRotaDeCampanha(loc.pathname)) return null;
  if (!visivel) return null;
  if (!forcado && !rolou && naLanding) return null;

  const dispensar = () => {
    setVisivel(false);
    // Só grava "dispensado" quando o banner apareceu sozinho. Aberto pelo menu,
    // fechar apenas oculta (sem silenciar a oferta automática de futuras visitas).
    if (!forcado) { try { localStorage.setItem(DISPENSADO, '1'); } catch { /* ok */ } }
    setForcado(false);
  };

  const instalar = async () => {
    if (prompt) {
      promptRef.current = null;
      prompt.prompt();
      try { await prompt.userChoice; } catch { /* ok */ }
      setPrompt(null); setVisivel(false); setForcado(false);
    } else {
      setIosAberto(true); // sem prompt nativo (iOS / desktop) → mostra o passo a passo
    }
  };

  return (
    <div key={pulso} className={pulso ? 'tsn-pwa-pulso' : undefined} style={{ position: 'fixed', left: 12, right: 12, bottom: 'calc(12px + env(safe-area-inset-bottom))',
      zIndex: 9999, maxWidth: 440, margin: '0 auto', background: '#111111', color: '#fff',
      borderRadius: 14, boxShadow: '0 10px 30px rgba(0,0,0,0.28)', padding: '14px 16px',
      fontFamily: "'Inter', sans-serif" }}>
      {pulso ? <style>{'@keyframes tsnPwaPulso{0%{opacity:0;transform:translateY(28px)}70%{transform:translateY(-4px)}100%{opacity:1;transform:none}}.tsn-pwa-pulso{animation:tsnPwaPulso .45s ease-out;outline:3px solid #0D63DB;outline-offset:2px}'}</style> : null}
      {!iosAberto ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <img src="/favicon-192.png" alt="BidPro" width={40} height={40} style={{ borderRadius: 9, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 15, lineHeight: 1.2 }}>Instalar o app BidPro</div>
            <div style={{ fontSize: 12.5, opacity: 0.8, lineHeight: 1.35 }}>Acesso rápido na tela inicial e notificações de novos imóveis.</div>
          </div>
          <button onClick={instalar} style={{ background: '#0D63DB', color: '#fff', border: 'none',
            borderRadius: 9, padding: '9px 14px', fontWeight: 700, fontSize: 14, cursor: 'pointer', flexShrink: 0 }}>
            Instalar
          </button>
          <button onClick={dispensar} aria-label="Dispensar" style={{ background: 'transparent', color: '#fff',
            border: 'none', fontSize: 20, lineHeight: 1, cursor: 'pointer', opacity: 0.6, padding: 4, flexShrink: 0 }}>
            ×
          </button>
        </div>
      ) : (
        <div style={{ fontSize: 13.5, lineHeight: 1.5 }}>
          <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 6 }}>{appNome ? `Instalar o ${appNome}` : 'Adicionar à Tela de Início'}</div>
          <div style={{ opacity: 0.9 }}>
            {ehIOS() ? (
              <>
                1. Toque no botão <b>Compartilhar</b> (o quadrado com a seta para cima), na barra do Safari.<br />
                2. Escolha <b>Adicionar à Tela de Início</b>.<br />
                3. Confirme em <b>Adicionar</b>. Pronto — o BidPro abre como app e libera as notificações.
              </>
            ) : ehAparelhoApple() ? (
              <>
                No iPhone, só o <b>Safari</b> instala o app.<br />
                1. Abra <b>bidprobrasil.com.br</b> no Safari (no Instagram/Facebook: menu <b>⋯</b> → <b>Abrir no navegador</b>).<br />
                2. Toque em <b>Compartilhar</b> e escolha <b>Adicionar à Tela de Início</b>.
              </>
            ) : (
              <>
                1. Na barra de endereço, à direita, clique no ícone <b>Instalar</b> (um monitor com uma seta).<br />
                &nbsp;&nbsp;&nbsp;Sem o ícone: menu <b>⋮</b> → <b>Transmitir, salvar e compartilhar</b> → <b>Instalar página como app</b> (no Edge: <b>⋯</b> → <b>Aplicativos</b> → <b>Instalar este site como aplicativo</b>).<br />
                2. Confirme em <b>Instalar</b>. {appNome ? `O ${appNome} ganha ícone próprio e abre direto nesta tela.` : 'Pronto — o BidPro abre como app, com acesso rápido e notificações.'}<br />
                &nbsp;&nbsp;&nbsp;No celular Android: menu <b>⋮</b> → <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.
              </>
            )}
          </div>
          <div style={{ textAlign: 'right', marginTop: 10 }}>
            <button onClick={dispensar} style={{ background: '#0D63DB', color: '#fff', border: 'none',
              borderRadius: 9, padding: '8px 16px', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              Entendi
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
