import React, { useEffect, useRef } from 'react';
import { Play } from 'lucide-react';
import { videoEmbed } from '../utils/videoEmbed';
import { criarAcompanhamento } from '../utils/acompanhamentoAula';

/**
 * PLAYER DA AULA — iframe (YouTube/Vimeo/Bunny/Panda) ou <video> nativo, com DETECÇÃO REAL
 * do fim do vídeo. Chama `onFim()` uma vez quando o vídeo termina.
 *
 * ─── POR QUE AGORA DÁ, E ANTES EU DISSE QUE NÃO ────────────────────────────────
 * Em 11/08 removi uma "simulação de progresso" que marcava a aula como concluída aos 80% de
 * um cronômetro — e escrevi que detectar o fim de verdade exigiria a IFrame API, "abrindo mão
 * do nocookie e carregando script de terceiro". Estava errado em dois pontos, e o dono pediu
 * exatamente esta função:
 *   • O domínio nocookie NÃO é incompatível com a API — `enablejsapi=1` funciona nele igual.
 *   • E nem precisa da API: o player do YouTube fala por `postMessage`. Basta mandar
 *     `{"event":"listening"}` para o iframe e ele passa a avisar cada mudança de estado.
 *     Zero script de terceiro, nenhuma mudança de CSP, privacidade intacta.
 *
 * A diferença que importa continua de pé: aqui o fim é MEDIDO (o player avisa), não deduzido
 * de tempo decorrido. Cronômetro marcaria como assistido o vídeo de quem deixou a aba aberta
 * e foi almoçar; isto só dispara quando o vídeo realmente acabou.
 *
 * O BOTÃO MANUAL CONTINUA. Detecção pode falhar — provedor sem protocolo (Bunny/Panda), rede
 * ruim, pessoa que assiste em tela cheia no app nativo. Sem o botão, quem não for detectado
 * ficaria preso sem conseguir concluir a aula. Automático é conveniência, não a única porta.
 */

const ORIGENS_YT = ['https://www.youtube-nocookie.com', 'https://www.youtube.com'];
const ORIGEM_BUNNY = 'https://iframe.mediadelivery.net';
const EVENTOS_BUNNY = ['timeupdate', 'play', 'pause', 'ended'];

/**
 * `aulaId` + vídeo da Bunny = ACOMPANHAMENTO REAL (08/12): o player conta os trechos assistidos e o
 * servidor decide a conclusão pelos 90% (regra `curso.assistir_corretamente`). Nesse caso `onFim` NÃO
 * é chamado — chegar ao fim arrastando a barra não é ter assistido. Quem avisa a tela é
 * `onAcompanhamento(r)`, com a resposta do servidor ({ pct, situacao, concluida }).
 * Sem `aulaId` (ex.: pop-up de boas-vindas), nada muda.
 */
export default function PlayerVideo({ url, titulo, onFim, style, aulaId, onAcompanhamento }) {
  const iframeRef = useRef(null);
  const jaAvisouRef = useRef(false);   // `onFim` uma única vez por vídeo
  // O chamador passa uma arrow inline (`onFim={() => …}`), que é uma função NOVA a cada
  // render. Se ela entrasse nas dependências, o efeito se desmontaria e remontaria a cada
  // render — derrubando o handshake com o player no meio. Guardada em ref, o efeito depende
  // só do vídeo e ainda assim chama sempre a versão mais recente do callback.
  const onFimRef = useRef(onFim);
  useEffect(() => { onFimRef.current = onFim; }, [onFim]);
  const onAcompRef = useRef(onAcompanhamento);
  useEffect(() => { onAcompRef.current = onAcompanhamento; }, [onAcompanhamento]);
  const emb = videoEmbed(url);
  const src = emb?.src || '';

  // Reseta o "já avisou" quando troca de vídeo — senão a 2ª aula nunca marcaria sozinha.
  useEffect(() => { jaAvisouRef.current = false; }, [src]);

  useEffect(() => {
    if (emb?.tipo !== 'iframe' || !ORIGENS_YT.some((o) => src.startsWith(o))) return;

    // Handshake: o player só começa a emitir eventos depois de receber "listening".
    // Ele pode não estar pronto no primeiro aviso, então repetimos algumas vezes.
    let tentativas = 0;
    const avisar = () => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      try {
        win.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
      } catch { /* iframe ainda não montado */ }
    };
    const timer = setInterval(() => { avisar(); if (++tentativas >= 10) clearInterval(timer); }, 600);
    avisar();

    const aoReceber = (ev) => {
      // Origem conferida: qualquer página pode postar mensagem: sem este filtro, um anúncio
      // dentro de outro iframe conseguiria marcar a aula do aluno como assistida.
      if (!ORIGENS_YT.includes(ev.origin)) return;
      let dados;
      try { dados = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data; } catch { return; }
      const info = dados?.info;

      // TRÊS SINAIS, todos MEDIDOS pelo player — nenhum é cronômetro. Apostar num só era
      // frágil: o player anuncia o mesmo fato por caminhos diferentes conforme a versão do
      // embed, e a mensagem `onStateChange` pode simplesmente não chegar (aba em segundo
      // plano na hora exata do fim, por exemplo). Basta UM dos três para marcar.
      //   1. onStateChange com info 0  → ENDED explícito
      //   2. infoDelivery com playerState 0 → o mesmo estado, por outro canal
      //   3. currentTime encostando na duração → o vídeo chegou ao fim, medido pelo player
      const estado = typeof info === 'number' ? info : info?.playerState;
      const ended = estado === 0
        && (dados?.event === 'onStateChange' || dados?.event === 'infoDelivery');

      const t = Number(info?.currentTime);
      const d = Number(info?.duration);
      const chegouAoFim = Number.isFinite(t) && Number.isFinite(d) && d > 0 && t >= d - 1.5;

      if (!(ended || chegouAoFim) || jaAvisouRef.current) return;
      jaAvisouRef.current = true;
      clearInterval(timer);
      onFimRef.current?.();
    };
    window.addEventListener('message', aoReceber);
    return () => { clearInterval(timer); window.removeEventListener('message', aoReceber); };
  }, [src, emb?.tipo]);

  // BUNNY via protocolo Player.js (o mesmo da biblioteca player.js), falado por postMessage direto:
  // sem carregar script de terceiro e sem mexer na CSP — o mesmo caminho já usado com o YouTube.
  // O player anuncia `ready`; a partir daí pedimos os eventos. Como o `ready` pode chegar antes de
  // este efeito montar, o pedido também é repetido algumas vezes (pedido repetido só duplica aviso de
  // tempo, que o coletor ignora: avanço zero não é trecho).
  useEffect(() => {
    if (emb?.tipo !== 'iframe' || !src.startsWith(ORIGEM_BUNNY) || !aulaId) return undefined;
    const acomp = criarAcompanhamento(aulaId, (r) => onAcompRef.current?.(r));
    const pedir = () => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      for (const ev of EVENTOS_BUNNY) {
        try {
          win.postMessage(JSON.stringify({ context: 'player.js', version: '0.0.11', method: 'addEventListener', value: ev, listener: `bidpro-${ev}` }), ORIGEM_BUNNY);
        } catch { /* iframe ainda não montado: a próxima tentativa cobre */ }
      }
    };
    let ouvindo = false;
    let tentativas = 0;
    const timer = setInterval(() => { if (ouvindo || ++tentativas > 10) { clearInterval(timer); return; } pedir(); }, 800);

    const aoReceber = (msg) => {
      // Origem conferida: sem isto, qualquer iframe da página poderia inventar progresso.
      if (msg.origin !== ORIGEM_BUNNY) return;
      let d;
      try { d = typeof msg.data === 'string' ? JSON.parse(msg.data) : msg.data; } catch { return; }
      if (d?.context !== 'player.js') return;
      if (d.event === 'ready') { pedir(); return; }
      ouvindo = true;
      if (d.event === 'timeupdate') acomp.tempo(Number(d.value?.seconds), Number(d.value?.duration));
      else if (d.event === 'pause') acomp.pausou();
      else if (d.event === 'ended') acomp.terminou();
    };
    window.addEventListener('message', aoReceber);
    return () => { clearInterval(timer); window.removeEventListener('message', aoReceber); acomp.encerrar(); };
  }, [src, emb?.tipo, aulaId]);

  if (!emb) return null;

  if (emb.tipo === 'iframe') {
    return (
      <div style={{ position: 'relative', width: '100%', aspectRatio: '16/9', background: '#000', ...style }}>
        <iframe
          ref={iframeRef}
          src={src}
          title={titulo || 'Vídeo da aula'}
          allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowFullScreen
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 'none' }}
        />
      </div>
    );
  }

  if (emb.tipo === 'video') {
    return (
      // <video> é elemento SUBSTITUÍDO como o <img>: `aspect-ratio` nele, com altura
      // automática, também cede para a proporção natural do arquivo no Safari. Um MP4 em
      // retrato quebraria o enquadramento do mesmo jeito. Proporção no container.
      <div style={{ position: 'relative', width: '100%', aspectRatio: '16/9', background: '#000', ...style }}>
        <video
          src={emb.src}
          controls
          controlsList="nodownload"
          playsInline
          onEnded={() => { if (!jaAvisouRef.current) { jaAvisouRef.current = true; onFimRef.current?.(); } }}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
        />
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', width: '100%', aspectRatio: '16/9', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#94a3b8', fontSize: 13, ...style }}>
      <Play size={18} style={{ marginRight: 8 }} /> Vídeo indisponível
    </div>
  );
}
