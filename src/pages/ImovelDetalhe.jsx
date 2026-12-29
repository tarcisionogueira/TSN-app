import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useNavigate, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, MapPin, Calendar, Tag, Building2, FileText, ExternalLink, BarChart2, AlertTriangle, CheckCircle, Clock, Home, Banknote, Paperclip, Upload, Trash2, ChevronDown, ChevronUp, UserCheck, ScrollText, ShieldCheck, Share2, Check, Lock } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../utils/supabase';
import { apiCall } from '../utils/apiCall';
import ScoreRisco from '../components/ScoreRisco';
import EnviarEmailCasoLote from '../components/EnviarEmailCasoLote';
import FavoritoBotao from '../components/FavoritoBotao';
import { fmtBRL, fmtArea, fmtData, explicacaoData, modalidadeLabelDetalhado, dataResidualDeVenda } from '../utils/format';
import { scoreBidPro, scoreLabel } from '../utils/score';
import { SITUACAO_SITE } from '../utils/situacaoSite';
import { leilaoEncerrado, pracaMaisDescontada, dataBR, liberaEquipePosLeilao } from '../utils/leilaoEncerrado';
import { caixaMatriculaUrl, caixaRegrasVendaUrl } from '../utils/caixa';
import { assinarAnexos } from '../utils/docUrl';
import { ehUrl, ehDocArquivo, ehMatriculaValida, ehRegrasDoc, ehUrlGenerica, hrefDoc } from '../utils/documento';
import { formatarDescricaoImovel } from '../utils/descricao';
import DescricaoOrganizada from '../components/DescricaoOrganizada';
import { fotoCandidatos, fotoReduzidaSePesada } from '../utils/foto';
import { trackImovelVisualizado } from '../utils/gtag';
import { lerCotaMercado } from '../utils/cotaAnalise';
import { registrarEvento } from '../utils/tracker';
import { CUSTO_AQUISICAO_PCT, ALUGUEL_ALVO_PCT_MES, PREMISSAS_TEXTO, aluguelAlvoMensal, investidoTotal } from '../lib/rentabilidade';
import { TIPOS_LIQUIDOS } from '../lib/intencao';
import { carregarLeaflet } from '../utils/leafletSeguro';
import { ACEITA_DOCUMENTO } from '../utils/arquivo';
import { podeVerLeiloeiro, CHECKOUT_LEILOEIRO } from '../utils/leiloeiroAcesso';

import { reportarErroCliente } from '../utils/reportarErro';
import { AnaliseTecnicaDoLote } from '../components/AnaliseTecnica';
// As regras de "o que é documento" moram em src/utils/documento.js — esta tela já
// aplicava a versão certa; a busca não tinha cópia nenhuma e prometia edital em 2.170
// lotes que não tinham arquivo. Definição única para as telas não divergirem de novo.

const TIPO_LABEL = { casa:'Casa', apartamento:'Apartamento', terreno:'Terreno/Lote', comercial:'Comercial', rural:'Rural', galpao:'Galpão', sala:'Sala Comercial', vaga:'Vaga de Garagem', imovel:'Imóvel' };

// Resultado real do leilão (21/09) — apurado revisitando a página do lote (ver
// api/apurar-resultado-leilao-cron.js e api/reapurar-resultado-leilao.js). 'indeterminado'
// aparece com o nome honesto: o filtro de busca já o trata como candidato a "sem lance", mas
// o rótulo individual nunca finge uma confirmação que ainda não existe.
const RESULTADO_LEILAO_BADGE = {
  vendido: { texto: 'Com lance', bg: '#dcfce7', fg: '#15803d' },
  sem_lance: { texto: 'Sem lance', bg: '#f3e8ff', fg: '#6d28d9' },
};

const TIPO_ANEXO_LABEL = {
  edital: 'Edital', auto_arrematacao: 'Auto de Arrematação', carta_arrematacao: 'Carta de Arrematação',
  matricula: 'Matrícula', contrato: 'Contrato', procuracao: 'Procuração', outro: 'Outro',
};
const TIPO_DOC_LABEL = {
  identidade: 'Identidade/CPF', comprovante_pagamento: 'Comprovante de Pagamento',
  procuracao: 'Procuração', cnd: 'CND/Certidão', outro: 'Outro',
};
const TIPO_DOC_IMOVEL = { matricula: 'Matrícula', edital: 'Edital', regras_venda: 'Regras de venda online' };
const STATUS_ARR = {
  em_processo: { label: 'Em Processo', bg: '#fef9c3', color: '#92400e' },
  finalizado:  { label: 'Finalizado',  bg: '#dcfce7', color: '#166534' },
  cancelado:   { label: 'Cancelado',   bg: '#fee2e2', color: '#991b1b' },
};

// Categorias de pontos próximos (legenda + cor dos pins). Chaves = as do cron.
const CATS_PROX = {
  praia:      { label: 'Praia',      emoji: '🏖️', cor: '#0891b2' },
  transporte: { label: 'Transporte', emoji: '🚌', cor: '#7c3aed' },
  mercado:    { label: 'Mercado',    emoji: '🛒', cor: '#16a34a' },
  farmacia:   { label: 'Farmácia',   emoji: '💊', cor: '#dc2626' },
  saude:      { label: 'Saúde',      emoji: '🏥', cor: '#ef4444' },
  escola:     { label: 'Escola',     emoji: '🏫', cor: '#f59e0b' },
  shopping:   { label: 'Shopping',   emoji: '🛍️', cor: '#db2777' },
};
const fmtDist = m => m >= 1000 ? `${(m / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km` : `${m} m`;

// Distância REAL do pino do imóvel ao ponto (haversine). Recalculada aqui no
// render para o número SEMPRE bater com o mapa — o dist_m salvo pode ter sido
// calculado de uma coordenada antiga (antes de o pino ser reposicionado).
function distHaversine(lat1, lon1, lat2, lon2) {
  if ([lat1, lon1, lat2, lon2].some(v => v == null || isNaN(Number(v)))) return null;
  const R = 6371000, toRad = d => Number(d) * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}
// Distância do ponto ao imóvel: usa o cálculo vivo (bate com o mapa) e cai no
// dist_m salvo só se faltar coordenada.
const distPonto = (imLat, imLng, p) => distHaversine(imLat, imLng, p?.lat, p?.lng) ?? p?.dist_m ?? 0;

// Mapa embutido (Leaflet/OpenStreetMap) com o imóvel + pontos de interesse próximos.
// `nivel` (geocod_nivel) define a PRECISÃO: endereco/rua = pino exato; bairro/cidade
// = círculo de área aproximada (o dado não permite apontar o lote exato, então não
// fingimos precisão — evita a "localização errada" que na verdade é imprecisão).
function MiniMapa({ lat, lng, pontos, nivel }) {
  const ref = useRef(null);
  const mapRef = useRef(null);
  const roRef = useRef(null);
  const aproximado = nivel === 'bairro' || nivel === 'cidade';
  const raioM = nivel === 'cidade' ? 6000 : nivel === 'bairro' ? 1200 : 0;
  const zoomBase = nivel === 'cidade' ? 11 : nivel === 'bairro' ? 14 : 16;
  // Enquadra o imóvel + pontos próximos — usado só na CARGA inicial.
  const enquadrar = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const grupo = [[lat, lng]];
    for (const [key, p] of Object.entries(pontos || {})) {
      if (!p?.lat || !p?.lng || !CATS_PROX[key]) continue;
      grupo.push([p.lat, p.lng]);
    }
    try {
      if (grupo.length > 1) map.fitBounds(grupo, { padding: [30, 30], maxZoom: aproximado ? zoomBase : 16 });
      else map.setView([lat, lng], zoomBase);
    } catch (_) { /* mapa ainda sem tamanho válido */ }
  }, [lat, lng, pontos, aproximado, zoomBase]);

  // Botão "centralizar": leva o imóvel ao centro MANTENDO o zoom atual do usuário
  // (ele deu zoom para ver as ruas; não queremos reiniciar o enquadramento).
  const centralizarNoImovel = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    try { map.setView([lat, lng], map.getZoom(), { animate: true }); } catch (_) { /* */ }
  }, [lat, lng]);

  useEffect(() => {
    let cancel = false;
    const timers = [];
    carregarLeaflet().then(({ default: L }) => {
      if (cancel || !ref.current || mapRef.current) return;
      // `zoomAnimation: false` — 4 NOVAS ocorrências deste bug em 5 dias (28/08 a 02/09,
      // confirmadas em erros_cliente) mostraram que o `map.stop()` da limpeza abaixo NÃO
      // basta: ele só cancela o `_panAnim` (arraste/`flyTo`). A animação de ZOOM do Leaflet
      // é outro mecanismo, com um `setTimeout(_onZoomTransitionEnd, 250)` disparado dentro do
      // PRÓPRIO leaflet-src.js (fallback pro Webkit não disparar 'transitionend' — ver
      // Leaflet#3689) que a lib NUNCA cancela nem no `stop()` nem no `remove()`. Se o
      // componente desmonta (troca de imóvel) DENTRO desses 250ms, o timer dispara depois:
      // `_onZoomTransitionEnd` só devolve cedo se `_animatingZoom` já estiver falso (não está
      // — nada limpa essa flag), então segue até `_move` → `_getNewPixelOrigin` →
      // `_getMapPanePos` → `getPosition(this._mapPane)`, e `this._mapPane` já foi apagado pelo
      // `remove()` → `undefined._leaflet_pos`, o estouro exato do erro em produção. Nenhuma
      // flag "cancelado" no NOSSO componente intercepta isso: quem chama o callback é um
      // timer do Leaflet, não uma Promise ou closure nossa. Desligar a animação de zoom nesta
      // mini-prévia (260px, já sem scrollWheelZoom) elimina o mecanismo inteiro — zoom passa a
      // trocar na hora, sem transição, e sem nada pendente para estourar depois do unmount.
      const map = L.map(ref.current, { scrollWheelZoom: false, attributionControl: false, zoomAnimation: false }).setView([lat, lng], zoomBase);
      // Basemap com FALLBACK automático: o tile.openstreetmap.org BLOQUEIA tráfego
      // de app em produção (mapa em branco) — por isso usamos CARTO e, se ele também
      // acumular erros de tile (bloqueio), o mapa cai sozinho para o Esri.
      // Esri PRIMÁRIO (token-free e confiável). O CARTO no-token passou a devolver
      // tile em branco com HTTP 200 (sem erro), então o mapa ficava vazio e o
      // fallback por 'tileerror' nunca disparava. CARTO fica só como reserva.
      const BASEMAPS = [
        // Esri Light Gray Canvas (base limpa + rótulos) — visual agradável tipo Positron.
        { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', labels: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', opts: { maxNativeZoom: 16, maxZoom: 19 } },
        { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', opts: { maxZoom: 19 } },
        { url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png', opts: { subdomains: 'abcd', maxZoom: 19 } },
      ];
      let baseIdx = 0, tileErros = 0, refLayer = null;
      // `vivo()`: o mapa ainda está montado E é este mapa? Todo retorno ASSÍNCRONO abaixo
      // precisa perguntar isso antes de tocar no Leaflet.
      //
      // FOI EXATAMENTE AQUI QUE QUEBROU (erro de cliente em 11/08, rota /imovel/:id:
      // "Cannot read properties of undefined (reading '_leaflet_pos')", 2 ocorrências).
      // `tileerror` chega da REDE, e a rede não sabe que a pessoa já saiu da página. Quem
      // navegava entre imóveis com tile falhando disparava o fallback DEPOIS do
      // `map.remove()` da limpeza: `layer.addTo(map)` num mapa removido faz o Leaflet
      // procurar o `_mapPane`, que não existe mais → estouro na cara do cliente.
      // `map.remove()` para as animações sozinho, mas não cancela handler nosso preso a
      // resposta de rede pendente — isso é conosco.
      const vivo = () => !cancel && mapRef.current === map;
      const montarBase = () => {
        const b = BASEMAPS[baseIdx];
        const layer = L.tileLayer(b.url, { ...b.opts, zIndex: 1 });
        tileErros = 0;
        layer.on('tileerror', () => {
          // Na PRIMEIRA montagem `mapRef.current` ainda é null (só recebe o mapa no fim do
          // efeito), então aqui basta "não foi desmontado" — o `vivo()` completo vale para
          // os callbacks que rodam depois, quando a referência já existe.
          if (cancel) return;
          tileErros += 1;
          if (tileErros >= 6 && baseIdx < BASEMAPS.length - 1) {
            baseIdx += 1;
            try { map.removeLayer(layer); } catch { /* */ }
            try { if (refLayer) { map.removeLayer(refLayer); refLayer = null; } } catch { /* */ }
            montarBase();
          }
        });
        try {
          layer.addTo(map);
          if (b.labels) { refLayer = L.tileLayer(b.labels, { maxNativeZoom: 16, maxZoom: 19, zIndex: 2 }); refLayer.addTo(map); }
        } catch { /* mapa saiu do ar entre o erro de tile e a troca de basemap */ }
      };
      montarBase();
      // Imóvel: pino exato (endereço/rua) OU círculo de área aproximada (bairro/cidade)
      if (aproximado && raioM) {
        L.circle([lat, lng], { radius: raioM, color: '#0D63DB', weight: 1, fillColor: '#0D63DB', fillOpacity: 0.12 })
          .addTo(map).bindTooltip(`Área aproximada (${nivel})`);
        L.circleMarker([lat, lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#0D63DB', fillOpacity: 0.6, dashArray: '2' })
          .addTo(map).bindTooltip('Centro aproximado');
      } else {
        L.circleMarker([lat, lng], { radius: 10, color: '#fff', weight: 3, fillColor: '#0D63DB', fillOpacity: 1 }).addTo(map).bindTooltip('Imóvel');
      }
      // Pontos próximos
      for (const [key, p] of Object.entries(pontos || {})) {
        if (!p?.lat || !p?.lng) continue;
        const c = CATS_PROX[key]; if (!c) continue;
        L.circleMarker([p.lat, p.lng], { radius: 7, color: '#fff', weight: 2, fillColor: c.cor, fillOpacity: 0.95 })
          .addTo(map).bindTooltip(`${c.emoji} ${c.label}${p.nome ? ' · ' + p.nome : ''} (${fmtDist(distPonto(lat, lng, p))})`);
      }
      mapRef.current = map;
      enquadrar();
      // Robustez contra "mapa em branco": o container pode ter 0px na 1ª pintura
      // (a foto acima ainda ajustando o layout, ou a remontagem ao carregar os
      // pontos próximos). Reinvalida o tamanho algumas vezes e também quando o
      // elemento ganha dimensão real — sem isso o Leaflet fica cinza/vazio.
      [120, 400, 800].forEach(t => timers.push(setTimeout(() => {
        if (!vivo()) return;
        try { map.invalidateSize(); enquadrar(); } catch { /* container já sem tamanho válido */ }
      }, t)));
      if (typeof ResizeObserver !== 'undefined' && ref.current) {
        const ro = new ResizeObserver(() => {
          if (!vivo()) return;
          try { map.invalidateSize(); } catch { /* */ }
        });
        ro.observe(ref.current);
        roRef.current = ro;
      }
    });
    return () => {
      cancel = true;
      // Timers cancelados de verdade, não só ignorados: o guarda protege contra tocar no
      // mapa, mas timer pendente segura a closure inteira (mapa, camadas, pontos) na
      // memória até disparar. Em quem navega entre imóveis, isso se acumula.
      timers.forEach(clearTimeout);
      if (roRef.current) { roRef.current.disconnect(); roRef.current = null; }
      // `stop()` ANTES de `remove()` (30/08). `remove()` desmonta o mapa, mas NÃO aborta uma
      // animação de pan/zoom já em curso — e é ela que estoura depois, num mapa que não existe
      // mais. Assinatura do erro de 30/08 em `/imovel/:id`: `panBy` → `_move` →
      // `Cannot read properties of undefined (reading 'classList')`, e a de 28/08 chegou
      // gravada na rota `/planos` porque o estouro acontece DEPOIS de a pessoa sair da página:
      // a rota registrada é o destino, não a origem. É a terceira ocorrência desta família
      // (11/08 foi `_leaflet_pos` por `tileerror` atrasado), e as duas anteriores fecharam
      // buracos de callback nosso — este é do próprio Leaflet, e `stop()` é a API para ele.
      //
      // 03/09 — ESTE `stop()` NÃO COBRIA A ANIMAÇÃO DE ZOOM, e o erro voltou (2 vezes em
      // 01/09, 1 vez em 02/09, mesma assinatura `_onZoomTransitionEnd`→`_move`→`_leaflet_pos`
      // de 11/08 — confirmado em erros_cliente, todas em `/imovel/:id`, DEPOIS deste fix de
      // 30/08 estar em produção). Causa: `stop()`/`remove()` só chamam `_stop()` internamente,
      // que cancela `_panAnim`/`_flyToFrame` — NUNCA a flag `_animatingZoom` nem o
      // `setTimeout(_onZoomTransitionEnd, 250)` que `_animateZoom` agenda (fallback do próprio
      // Leaflet pro Webkit não disparar `transitionend`, ver Leaflet#3689). Esse timer é
      // disparado pela lib 250ms depois, direto em `this`, sem passar por nenhum callback
      // nosso — nenhuma flag "cancelado" do componente o intercepta. Se ele cai DEPOIS do
      // `remove()` (que já apagou `this._mapPane`), `_onZoomTransitionEnd` segue até `_move` →
      // `_getMapPanePos` → `getPosition(undefined)` → o estouro. A correção de raiz foi
      // desligar a animação de zoom na criação do mapa (`zoomAnimation: false`, acima) — isso
      // impede o Leaflet de agendar o timer. Mantemos `_animatingZoom = false` aqui como
      // cinto-e-suspensório: se algum caminho ainda a deixar `true` (ex.: versão futura da
      // lib), o próprio guard do Leaflet (`if (!this._animatingZoom) return;`) já corta o
      // callback antes de tocar no mapa removido.
      if (mapRef.current) {
        try { mapRef.current._animatingZoom = false; } catch { /* propriedade interna do Leaflet, best-effort */ }
        try { mapRef.current.stop(); } catch { /* mapa sem animação em curso */ }
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [lat, lng]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ position: 'relative' }}>
      <div ref={ref} style={{ height: 260, borderRadius: 12, overflow: 'hidden', border: '1px solid #e2e8f0' }} />
      {/* Botão para reenquadrar no imóvel quando o usuário se perde ao dar zoom */}
      <button type="button" onClick={centralizarNoImovel} title="Centralizar no imóvel (mantém o zoom)"
        style={{ position: 'absolute', right: 10, bottom: 10, zIndex: 500, display: 'inline-flex', alignItems: 'center', gap: 6,
          background: 'white', border: '1px solid #e2e8f0', borderRadius: 9, boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
          padding: '7px 11px', fontSize: 12, fontWeight: 700, color: '#0D63DB', cursor: 'pointer' }}>
        <MapPin size={14} /> Centralizar no imóvel
      </button>
    </div>
  );
}

// Imóveis semelhantes e próximos (mesma cidade/tipo, prioriza o mesmo bairro).
function ImoveisSimilares({ imovel, nav }) {
  const [itens, setItens] = useState([]);
  useEffect(() => {
    if (!imovel?.cidade) return;
    (async () => {
      // 19/08: `valor_minimo` cru é a 1ª praça — a Busca exibe/filtra/ordena por
      // `valor_minimo_ref` (a praça mais descontada) e pelo `desconto_percentual` da coluna.
      // Este card mostrava o MESMO lote caro aqui e barato na lista (2 praças = 2 réguas).
      let q = supabase.from('imoveis_leilao_mascarado')
        .select('id,titulo,bairro,cidade,estado,valor_minimo,valor_minimo_ref,desconto_percentual,valor_avaliacao,link_foto,tipo,area_m2,fonte,fonte_id')
        .eq('ativo', true).eq('cidade', imovel.cidade).neq('id', imovel.id).limit(12);
      // SEMPRE junto do estado: há cidades homônimas em UFs diferentes (ex.: Palmas/TO
      // e Palmas/PR). Sem este filtro, os "semelhantes" misturavam imóveis de outro estado.
      if (imovel.estado) q = q.eq('estado', imovel.estado);
      if (imovel.tipo) q = q.eq('tipo', imovel.tipo);
      const { data, error } = await q;
      // 04/12 (#563): falha de leitura não é "não há semelhantes" — deixa rastro (forma nº 2).
      if (error) reportarErroCliente({ msg: `imovel-detalhe semelhantes: ${error.message}` });
      let lista = data || [];
      // mesmo bairro primeiro
      lista.sort((a, b) => (b.bairro === imovel.bairro) - (a.bairro === imovel.bairro));
      setItens(lista.slice(0, 6));
    })();
  }, [imovel?.id, imovel?.cidade]);

  if (!itens.length) return null;
  return (
    <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px', marginTop: 20 }}>
      <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <Home size={18} color="#0D63DB" /> Imóveis semelhantes e próximos
      </h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 14 }}>
        {itens.map(it => {
          const valorRef = it.valor_minimo_ref || it.valor_minimo;
          const desc = Number(it.desconto_percentual) > 0
            ? Math.round(Number(it.desconto_percentual))
            : (it.valor_avaliacao > 0 && valorRef ? Math.round((1 - valorRef / it.valor_avaliacao) * 100) : null);
          // Foto: mesma regra da Busca/detalhe (utils/foto.js). Tenta o link_foto
          // real primeiro e cai no padrão da Caixa/proxy — antes esta cópia ignorava
          // o link_foto do CEF e montava F<id>21.jpg (URL errada → "Sem foto").
          const cands = fotoCandidatos({ foto: it.link_foto, fonte: it.fonte, fonteId: it.fonte_id });
          return (
            <button key={it.id} onClick={() => { nav('/imovel/' + it.id); window.scrollTo(0, 0); }}
              style={{ textAlign: 'left', border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden', background: 'white', cursor: 'pointer', padding: 0 }}>
              <div style={{ height: 110, background: '#f1f5f9', position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Sem foto</span>
                {cands.length > 0 && (
                  <img referrerPolicy="no-referrer" src={cands[0]} data-idx="0" alt="" loading="lazy"
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
                    onError={e => {
                      const el = e.currentTarget;
                      const next = Number(el.dataset.idx) + 1;
                      if (next < cands.length) { el.dataset.idx = String(next); el.src = cands[next]; }
                      else el.style.display = 'none';
                    }} />
                )}
                {desc > 0 && <span style={{ position: 'absolute', top: 8, right: 8, background: '#16a34a', color: 'white', fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 8, zIndex: 1 }}>-{desc}%</span>}
              </div>
              <div style={{ padding: '10px 12px' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#111', lineHeight: 1.3, height: 32, overflow: 'hidden' }}>{it.bairro || it.titulo}</div>
                <div style={{ fontSize: 11, color: '#94a3b8', margin: '2px 0 6px' }}>{it.cidade}/{it.estado}{fmtArea(it.area_m2) ? ` · ${fmtArea(it.area_m2)}` : ''}</div>
                <div style={{ fontSize: 16, fontWeight: 900, color: '#0D63DB' }}>{fmtBRL(valorRef)}</div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SecaoArrematacao({ imovelId, imovelTitulo }) {
  const { user, role, effectiveUserId, impersonate } = useAuth();
  const nav = useNavigate();
  const [dados, setDados] = useState(null); // { arrematacao, anexos, docs }
  const [fluxoOk, setFluxoOk] = useState(false); // pipeline completo (até parecer jurídico)
  const [loading, setLoading] = useState(true);
  const [aberto, setAberto] = useState({ processo: true, pessoal: true });
  const [modalAberto, setModalAberto] = useState(false);
  const [form, setForm] = useState({ arrematante_email: '', valor_arrematado: '', data_leilao: '', leiloeiro: '', numero_processo: '', observacoes: '' });
  const [salvando, setSalvando] = useState(false);
  const [uploadando, setUploadando] = useState({});
  const inputProcessoRef = useRef();
  const inputPessoalRef = useRef();

  const ROLES_ESCRITA = ['admin', 'analista'];
  const ROLES_LEITURA = ['admin', 'analista', 'advogado', 'consultor'];
  const podeVer = ROLES_LEITURA.includes(role) || dados?.arrematacao?.arrematante_id === user?.id;
  const podeEscrever = ROLES_ESCRITA.includes(role);
  const podeAnexo = podeEscrever || role === 'advogado';

  const token = async () => (await supabase.auth.getSession()).data.session?.access_token;

  const carregar = async () => {
    setLoading(true);
    try {
      const t = await token();
      const r = await fetch(`/api/arrematacoes?imovel_id=${imovelId}`, { headers: { Authorization: `Bearer ${t}` } });
      if (r.ok) setDados(await r.json());
      // Só libera "Registrar Arrematação" após o fluxo: análise + relatórios +
      // reunião + devolutiva jurídica (status_etapa >= juridico_concluido).
      const ETAPAS_PRONTO = ['juridico_concluido', 'segunda_reuniao', 'arrematado', 'honorarios_pagos', 'procuracao_assinada', 'pos_arrematacao'];
      const { data: cs, error: eCs } = await supabase.from('casos').select('status_etapa').eq('imovel_id', imovelId);
      // Falha fecha o botão (seguro), mas não em silêncio: sem rastro parecia "fluxo incompleto" (#563).
      if (eCs) reportarErroCliente({ msg: `imovel-detalhe casos: ${eCs.message}` });
      setFluxoOk((cs || []).some(c => ETAPAS_PRONTO.includes(c.status_etapa)));
    } finally { setLoading(false); }
  };

  useEffect(() => { if (user && (ROLES_LEITURA.includes(role) || role === 'assessorado' || role === 'explorador')) carregar(); else setLoading(false); }, [user, role]); // eslint-disable-line

  const registrar = async () => {
    setSalvando(true);
    try {
      // O arrematante é resolvido pelo e-mail NO SERVIDOR (/api/arrematacoes): `perfis` não tem
      // coluna `email` — o filtro .ilike('email', …) daqui devolvia 400 e a tela dizia SEMPRE
      // "Usuário não encontrado com esse email", mesmo com o cliente cadastrado.
      const t = await token();
      const r = await fetch('/api/arrematacoes', {
        method: 'POST',
        headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ imovel_id: imovelId, arrematante_email: form.arrematante_email.trim(), valor_arrematado: parseFloat(form.valor_arrematado) || null, data_leilao: form.data_leilao || null, leiloeiro: form.leiloeiro, numero_processo: form.numero_processo, observacoes: form.observacoes }),
      });
      if (r.ok) { setModalAberto(false); carregar(); }
      else { const e = await r.json(); alert(e.error || 'Erro ao registrar'); }
    } finally { setSalvando(false); }
  };

  const atualizarStatus = async (status, extra = {}) => {
    const t = await token();
    const r = await fetch(`/api/arrematacoes?id=${dados.arrematacao.id}`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, ...extra }),
    });
    // Finalizar sem advogado vinculado (07/10): o servidor recusa até a confirmação explícita.
    if (r.status === 409) {
      const e = await r.json().catch(() => ({}));
      if (e.precisa_confirmar === 'sem_advogado') {
        if (window.confirm(`${e.error}\n\nFinalizar mesmo assim, SEM advogado?`)) return atualizarStatus(status, { sem_advogado: true });
        return;
      }
      alert(e.error || 'Não foi possível atualizar.');
    } else if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      alert(e.error || 'Não foi possível atualizar.');
    }
    carregar();
  };

  const uploadAnexo = async (file, tabela) => {
    if (!file) return;
    // MODO SUPORTE é só visualização: o insert em usuario_docs gravaria no nome do ADMIN
    // (RLS impede gravar como o cliente) — mesmo padrão do bloqueio em Analise/MinhasAnalises.
    if (impersonate) { alert('Modo suporte é somente visualização — o documento deve ser enviado pelo cliente.'); return; }
    const key = `${tabela}_${file.name}`;
    setUploadando(u => ({ ...u, [key]: true }));
    try {
      const t = await token();
      const arrId = dados?.arrematacao?.id || 'geral';
      const tipo = tabela === 'imovel' ? 'outro' : 'outro';
      const nomeArq = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;

      // Pega URL assinada
      const signR = await fetch(`/api/arrematacoes?signed_url=1&arrematacao_id=${arrId}&tipo=${tipo}&nome=${nomeArq}&tabela=${tabela}`, {
        headers: { Authorization: `Bearer ${t}` },
      });
      if (!signR.ok) { alert('Erro ao preparar upload'); return; }
      const { signedURL, publicUrl } = await signR.json();

      // Upload direto para Storage
      const upR = await fetch(signedURL, { method: 'PUT', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
      if (!upR.ok) { alert('Erro no upload'); return; }

      // Salva registro
      if (tabela === 'imovel') {
        const r = await fetch(`/api/arrematacoes?anexo=1`, {
          method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ arrematacao_id: arrId, imovel_id: imovelId, tipo, nome: file.name, url: publicUrl, tamanho_kb: Math.round(file.size / 1024) }),
        });
        if (!r.ok) alert('Erro ao registrar anexo');
      } else {
        await supabase.from('usuario_docs').insert({ user_id: user.id, arrematacao_id: arrId, tipo, nome: file.name, url: publicUrl, tamanho_kb: Math.round(file.size / 1024) }); // padrao-ok: bloqueado sob suporte no topo do uploadAnexo
      }
      carregar();
    } finally { setUploadando(u => ({ ...u, [key]: false })); }
  };

  const deletarAnexo = async (id, tabela) => {
    if (!confirm('Remover documento?')) return;
    const t = await token();
    await fetch(`/api/arrematacoes?id=${id}&tabela=${tabela}`, { method: 'DELETE', headers: { Authorization: `Bearer ${t}` } });
    carregar();
  };

  const deletarDocPessoal = async (id) => {
    if (impersonate) { alert('Modo suporte é somente visualização.'); return; }
    if (!confirm('Remover documento?')) return;
    await supabase.from('usuario_docs').delete().eq('id', id).eq('user_id', user.id); // padrao-ok: bloqueado sob suporte acima; doc pessoal do próprio logado
    carregar();
  };

  if (!user || loading) return null;
  if (!podeVer && !podeEscrever) return null;

  const arr = dados?.arrematacao;
  const statusInfo = arr ? (STATUS_ARR[arr.status] || STATUS_ARR.em_processo) : null;

  return (
    <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: 24, marginTop: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: arr ? 16 : 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <UserCheck size={18} color="#7c3aed" />
          <span style={{ fontWeight: 800, fontSize: 15, color: '#111' }}>Arrematação</span>
          {arr && <span style={{ fontSize: 12, fontWeight: 700, padding: '2px 10px', borderRadius: 999, background: statusInfo.bg, color: statusInfo.color }}>{statusInfo.label}</span>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {arr && (podeEscrever || role === 'advogado') && (
            <button
              onClick={() => nav('/contratos/novo', { state: { tipo: 'procuracao', contexto: `Procuração para arrematação do imóvel: ${imovelTitulo}. Processo nº ${arr.numero_processo || 'não informado'}. Arrematante: ${arr.arrematante_nome || arr.arrematante_id}.` } })}
              style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '5px 12px', borderRadius: 8, border: 'none', background: '#eff6ff', color: '#1d4ed8', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
              <ScrollText size={12} /> Gerar Procuração
            </button>
          )}
          {arr && podeEscrever && arr.status === 'em_processo' && (
            <button onClick={() => atualizarStatus('finalizado')} style={{ padding: '5px 12px', borderRadius: 8, border: 'none', background: '#dcfce7', color: '#166534', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>✓ Finalizar</button>
          )}
          {arr && podeEscrever && arr.status !== 'cancelado' && (
            <button onClick={() => atualizarStatus('cancelado')} style={{ padding: '5px 12px', borderRadius: 8, border: 'none', background: '#fee2e2', color: '#991b1b', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>✕ Cancelar</button>
          )}
          {!arr && podeEscrever && fluxoOk && (
            <button onClick={() => setModalAberto(true)} style={{ padding: '7px 14px', borderRadius: 8, border: 'none', background: '#7c3aed', color: 'white', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>+ Registrar Arrematação</button>
          )}
          {!arr && podeEscrever && !fluxoOk && (
            <span style={{ fontSize: 12, color: '#94a3b8', fontStyle: 'italic', maxWidth: 320, textAlign: 'right' }}>
              Disponível após concluir análise, relatórios, reunião e o parecer jurídico.
            </span>
          )}
        </div>
      </div>

      {arr && (
        <>
          {/* Info da arrematação */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10, marginBottom: 20, background: '#f8fafc', borderRadius: 10, padding: 14 }}>
            {arr.arrematante_nome && <div><div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>ARREMATANTE</div><div style={{ fontSize: 13, fontWeight: 700, color: '#111' }}>{arr.arrematante_nome}</div></div>}
            {arr.valor_arrematado && <div><div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>VALOR ARREMATADO</div><div style={{ fontSize: 13, fontWeight: 700, color: '#059669' }}>R$ {Number(arr.valor_arrematado).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div></div>}
            {arr.data_leilao && <div><div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>DATA DO LEILÃO</div><div style={{ fontSize: 13, fontWeight: 700, color: '#111' }}>{new Date(arr.data_leilao + 'T12:00:00').toLocaleDateString('pt-BR')}</div></div>}
            {arr.leiloeiro && <div><div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>LEILOEIRO</div><div style={{ fontSize: 13, fontWeight: 700, color: '#111' }}>{arr.leiloeiro}</div></div>}
            {arr.numero_processo && <div><div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>Nº PROCESSO</div><div style={{ fontSize: 13, fontWeight: 700, color: '#111' }}>{arr.numero_processo}</div></div>}
          </div>
          {arr.observacoes && <div style={{ fontSize: 13, color: '#475569', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '10px 14px', marginBottom: 16 }}>{arr.observacoes}</div>}

          {/* Documentos do processo */}
          <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, marginBottom: 12 }}>
            <button onClick={() => setAberto(a => ({ ...a, processo: !a.processo }))} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', background: 'none', border: 'none', cursor: 'pointer' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13, color: '#111' }}>
                <Paperclip size={14} color="#7c3aed" /> Documentos do Processo
                <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 400 }}>({(dados.anexos || []).length})</span>
              </div>
              {aberto.processo ? <ChevronUp size={15} color="#94a3b8" /> : <ChevronDown size={15} color="#94a3b8" />}
            </button>
            {aberto.processo && (
              <div style={{ padding: '0 16px 14px' }}>
                {(dados.anexos || []).length === 0 && <div style={{ fontSize: 13, color: '#94a3b8', marginBottom: 10 }}>Nenhum documento adicionado.</div>}
                {(dados.anexos || []).map(a => (
                  <div key={a.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid #f1f5f9' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <FileText size={14} color="#7c3aed" />
                      <a href={hrefDoc(a.url)} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: '#0D63DB', fontWeight: 600, textDecoration: 'none' }}>{a.nome}</a>
                      <span style={{ fontSize: 11, color: '#94a3b8' }}>{TIPO_ANEXO_LABEL[a.tipo] || a.tipo}</span>
                    </div>
                    {podeEscrever && <button onClick={() => deletarAnexo(a.id, 'imovel_anexos')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444' }}><Trash2 size={13} /></button>}
                  </div>
                ))}
                {podeAnexo && (
                  <div style={{ marginTop: 10 }}>
                    <input ref={inputProcessoRef} type="file" style={{ display: 'none' }} onChange={e => { uploadAnexo(e.target.files[0], 'imovel'); e.target.value = ''; }} />
                    <button onClick={() => inputProcessoRef.current?.click()} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 7, border: '1px dashed #c4b5fd', background: '#faf5ff', color: '#7c3aed', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
                      <Upload size={13} /> Adicionar documento
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Documentos pessoais (só o arrematante e admin/analista) */}
          {(arr.arrematante_id === user?.id || podeEscrever) && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 10 }}>
              <button onClick={() => setAberto(a => ({ ...a, pessoal: !a.pessoal }))} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', background: 'none', border: 'none', cursor: 'pointer' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 13, color: '#111' }}>
                  👤 Meus Documentos
                  <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 400 }}>({(dados.docs || []).length}) · privado</span>
                </div>
                {aberto.pessoal ? <ChevronUp size={15} color="#94a3b8" /> : <ChevronDown size={15} color="#94a3b8" />}
              </button>
              {aberto.pessoal && (
                <div style={{ padding: '0 16px 14px' }}>
                  {(dados.docs || []).length === 0 && <div style={{ fontSize: 13, color: '#94a3b8', marginBottom: 10 }}>Nenhum documento pessoal adicionado.</div>}
                  {(dados.docs || []).map(d => (
                    <div key={d.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 0', borderBottom: '1px solid #f1f5f9' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <FileText size={14} color="#0891b2" />
                        <a href={hrefDoc(d.url)} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: '#0D63DB', fontWeight: 600, textDecoration: 'none' }}>{d.nome}</a>
                        <span style={{ fontSize: 11, color: '#94a3b8' }}>{TIPO_DOC_LABEL[d.tipo] || d.tipo}</span>
                      </div>
                      <button onClick={() => deletarDocPessoal(d.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444' }}><Trash2 size={13} /></button>
                    </div>
                  ))}
                  <div style={{ marginTop: 10 }}>
                    <input ref={inputPessoalRef} type="file" style={{ display: 'none' }} onChange={async e => {
                      const file = e.target.files[0]; if (!file) return;
                      if (impersonate) { alert('Modo suporte é somente visualização — o documento deve ser enviado pelo cliente.'); return; }
                      const key = `pessoal_${file.name}`; setUploadando(u => ({ ...u, [key]: true }));
                      try {
                        const t = await token();
                        const arrId = dados?.arrematacao?.id || 'geral';
                        const nomeArq = `${Date.now()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
                        const signR = await fetch(`/api/arrematacoes?signed_url=1&arrematacao_id=${arrId}&tipo=outro&nome=${nomeArq}&tabela=usuario`, { headers: { Authorization: `Bearer ${t}` } });
                        if (!signR.ok) { alert('Erro ao preparar upload'); return; }
                        const { signedURL, publicUrl } = await signR.json();
                        const upR = await fetch(signedURL, { method: 'PUT', body: file, headers: { 'Content-Type': file.type || 'application/octet-stream' } });
                        if (!upR.ok) { alert('Erro no upload'); return; }
                        await supabase.from('usuario_docs').insert({ user_id: user.id, arrematacao_id: arrId, tipo: 'outro', nome: file.name, url: publicUrl, tamanho_kb: Math.round(file.size / 1024) }); // padrao-ok: bloqueado sob suporte no início do handler
                        carregar();
                      } finally { setUploadando(u => ({ ...u, [key]: false })); e.target.value = ''; }
                    }} />
                    <button onClick={() => inputPessoalRef.current?.click()} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 7, border: '1px dashed #bae6fd', background: '#f0f9ff', color: '#0891b2', fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>
                      <Upload size={13} /> Adicionar meu documento
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Modal registrar arrematação */}
      {modalAberto && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={e => { if (e.target === e.currentTarget) setModalAberto(false); }}>
          <div style={{ background: 'white', borderRadius: 14, padding: 28, width: '100%', maxWidth: 520, boxShadow: '0 20px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}>Registrar Arrematação</div>
            <div style={{ fontSize: 12, color: '#64748b', marginBottom: 20 }}>{imovelTitulo}</div>
            {[
              { label: 'E-mail do arrematante *', key: 'arrematante_email', type: 'email', placeholder: 'usuario@email.com' },
              { label: 'Valor arrematado (R$)', key: 'valor_arrematado', type: 'number', placeholder: '0,00' },
              { label: 'Data do leilão', key: 'data_leilao', type: 'date' },
              { label: 'Leiloeiro', key: 'leiloeiro', type: 'text', placeholder: 'Nome do leiloeiro' },
              { label: 'Nº do Processo', key: 'numero_processo', type: 'text', placeholder: '0000000-00.0000.0.00.0000' },
            ].map(({ label, key, type, placeholder }) => (
              <div key={key} style={{ marginBottom: 12 }}>
                <label style={{ fontSize: 12, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>{label}</label>
                <input type={type} value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} placeholder={placeholder}
                  style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box', outline: 'none' }} />
              </div>
            ))}
            <div style={{ marginBottom: 18 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Observações</label>
              <textarea value={form.observacoes} onChange={e => setForm(f => ({ ...f, observacoes: e.target.value }))} rows={3} placeholder="Informações adicionais..."
                style={{ width: '100%', padding: '9px 12px', border: '1.5px solid #e2e8f0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box', resize: 'vertical', outline: 'none' }} />
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setModalAberto(false)} style={{ flex: 1, padding: 10, borderRadius: 8, border: '1px solid #e2e8f0', background: 'white', fontWeight: 600, fontSize: 13, cursor: 'pointer', color: '#475569' }}>Cancelar</button>
              <button onClick={registrar} disabled={salvando || !form.arrematante_email} style={{ flex: 2, padding: 10, borderRadius: 8, border: 'none', background: salvando ? '#c4b5fd' : '#7c3aed', color: 'white', fontWeight: 700, fontSize: 13, cursor: salvando ? 'default' : 'pointer' }}>{salvando ? 'Salvando...' : 'Registrar Arrematação'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


// Ficha técnica da Caixa — campos extras da página de detalhe capturados no
// enriquecimento (ficha_cef). Complementa a tela com o que o CSV não traz:
// aceite de FGTS/consórcio/financiamento, áreas, matrícula, inscrição, comarca,
// ofício e responsabilidade das despesas. Só renderiza os campos presentes.
function FichaTecnicaCEF({ ficha }) {
  if (!ficha || typeof ficha !== 'object' || !Object.keys(ficha).length) return null;
  const m2 = (v) => (v == null || v === '' ? null : (fmtArea(v) || `${v} m²`));
  const areas = [
    ['Área privativa', m2(ficha.area_privativa)],
    ['Área total', m2(ficha.area_total)],
    ['Área construída', m2(ficha.area_construida)],
    ['Terreno', m2(ficha.area_terreno)],
  ].filter(([, v]) => v);
  const refs = [
    ['Matrícula', ficha.matricula],
    ['Cartório', ficha.cartorio],
    ['Inscrição imobiliária', ficha.inscricao_imobiliaria],
    ['Comarca', ficha.comarca],
    ['Ofício', ficha.oficio],
  ].filter(([, v]) => v);
  const aceites = [
    ['Financiamento', ficha.financiamento],
    ['FGTS', ficha.fgts],
    ['Consórcio', ficha.consorcio],
  ].filter(([, v]) => typeof v === 'boolean');
  if (!areas.length && !refs.length && !aceites.length && !ficha.ocupacao && !ficha.despesas_por_conta) return null;

  const Chip = ({ label, ok }) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, padding: '5px 12px', borderRadius: 999,
      background: ok ? '#f0fdf4' : '#fef2f2', color: ok ? '#15803d' : '#b91c1c', border: `1px solid ${ok ? '#bbf7d0' : '#fecaca'}` }}>
      {ok ? <CheckCircle size={13} /> : <AlertTriangle size={13} />} {label}: {ok ? 'Aceita' : 'Não aceita'}
    </span>
  );
  const Linha = ({ rot, val }) => (
    <div className="kv-linha" style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 13, flexWrap: 'wrap', minWidth: 0 }}>
      <span className="kv-rot" style={{ color: '#94a3b8', minWidth: 140 }}>{rot}:</span>
      <span style={{ fontWeight: 700, color: '#334155', minWidth: 0, overflowWrap: 'anywhere' }}>{val}</span>
    </div>
  );

  return (
    <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px' }}>
      <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <Building2 size={18} color="#0D63DB" /> Ficha técnica
      </h2>
      <p style={{ fontSize: 11.5, color: '#94a3b8', margin: '0 0 16px' }}>Dados da página oficial e da matrícula do imóvel.</p>

      {aceites.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: (areas.length || refs.length || ficha.ocupacao) ? 16 : 0 }}>
          {aceites.map(([label, ok]) => <Chip key={label} label={label} ok={ok} />)}
        </div>
      )}

      {areas.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: (refs.length || ficha.ocupacao || ficha.despesas_por_conta) ? 16 : 0 }}>
          {areas.map(([rot, val]) => (
            <div key={rot} style={{ background: '#f8fafc', borderRadius: 10, padding: '10px 14px' }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 0.6 }}>{rot}</div>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#111' }}>{val}</div>
            </div>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        {ficha.ocupacao && (
          <div className="kv-linha" style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 13, flexWrap: 'wrap', minWidth: 0 }}>
            <span className="kv-rot" style={{ color: '#94a3b8', minWidth: 140 }}>Situação:</span>
            <span style={{ fontWeight: 700, color: ficha.ocupacao === 'Desocupado' ? '#15803d' : '#b45309' }}>{ficha.ocupacao}</span>
            <span style={{ fontSize: 11, color: '#94a3b8', fontStyle: 'italic' }}>(confirmar em visita, o status da Caixa costuma divergir)</span>
          </div>
        )}
        {refs.map(([rot, val]) => <Linha key={rot} rot={rot} val={val} />)}
        {ficha.despesas_por_conta && (
          <Linha rot="Despesas (IPTU/condomínio)" val={`Por conta do ${ficha.despesas_por_conta.toLowerCase()}`} />
        )}
      </div>
    </div>
  );
}

// Raio-X jurídico (Fase 1) — selos e campos derivados do laudo documental,
// persistidos no imóvel (ficha_juridica). Só aparece após uma análise documental.
const OCUP_LABEL = {
  desocupado: 'Desocupado', proprietario: 'Ocupado pelo proprietário', locatario: 'Ocupado por locatário',
  posseiro: 'Ocupado por posseiro', comodato: 'Ocupado (comodato)', invasao: 'Ocupado (invasão)',
};
// MESMO IMÓVEL EM OUTROS LEILOEIROS (20/10, dono: "vários lotes iguais em leiloeiros diferentes").
// reconciliar_gemeos_entre_leiloeiros() deixa UM card na busca (o de leilão vivo mais próximo) e grava
// nele os outros anúncios. A cópia, se aberta por link antigo/favorito, aponta para o principal.
function AnunciadoEm({ imovel }) {
  const nav = useNavigate();
  const [principal, setPrincipal] = useState(null);
  const [republicado, setRepublicado] = useState(null);
  // REPUBLICADO COM OUTRO NÚMERO (15/12): na 2ª praça vários leiloeiros Soleon (Moraes, Müller, RJ...) tiram o item
  // do ar e publicam o mesmo bem em outro endereço. Quem tinha o anúncio antigo (favorito, relatório) via só um lote
  // que sumiu. A pasta `/bens/<id>/` da foto é do BEM e não muda; medido: 726 antigos com sucessor ativo, 726 na
  // mesma cidade. Também exige o mesmo domínio da foto, porque o id do bem é de cada leiloeiro.
  const pastaDoBem = imovel?.anuncioSaiuDoAr ? (String(imovel.foto || '').match(/^https?:\/\/[^/]+\/(?:[^%_]*\/)?bens\/\d{7,}\//) || [])[0] : null;
  useEffect(() => {
    setRepublicado(null);
    if (!pastaDoBem || !imovel?.id || !imovel?.cidadeNorm) return;
    let vigente = true;
    supabase.from('imoveis_leilao_mascarado').select('id,data_leilao,data_leilao_2').eq('ativo', true).eq('cidade_norm', imovel.cidadeNorm)
      .like('link_foto', `${pastaDoBem}%`).neq('id', imovel.id).order('criado_em', { ascending: false }).limit(1)
      .then(({ data, error }) => {
        if (error) console.warn('[imovel] anúncio novo do mesmo bem não consultado:', error.message);
        if (vigente && !error && data?.[0]) setRepublicado(data[0]);
      });
    return () => { vigente = false; };
  }, [imovel?.id, imovel?.cidadeNorm, pastaDoBem]);
  useEffect(() => {
    if (!imovel?.copiaDeOutroAnuncio || !imovel?.id) return;
    let vigente = true;
    supabase.from('imoveis_leilao_mascarado').select('id').contains('anunciado_em', [{ id: imovel.id }]).limit(1)
      .then(({ data, error }) => { if (vigente && !error && data?.[0]) setPrincipal(data[0].id); });
    return () => { vigente = false; };
  }, [imovel?.id, imovel?.copiaDeOutroAnuncio]);
  const outros = imovel?.anunciadoEm || [];
  if (republicado) {
    return (
      <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 16, padding: 16, fontSize: 13, color: '#1e3a8a' }}>
        O leiloeiro publicou este mesmo imóvel de novo, com outro número. Este anúncio é o antigo.{' '}
        <button onClick={() => nav('/imovel/' + republicado.id)} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', padding: 0 }}>Ver o anúncio atual →</button>
      </div>
    );
  }
  if (imovel?.copiaDeOutroAnuncio) {
    if (!principal) return null;
    return (
      <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 16, padding: 16, fontSize: 13, color: '#1e3a8a' }}>
        {imovel.vendaNoComprei ? 'A venda deste imóvel acontece no Comprei, a plataforma da PGFN; este leiloeiro só divulga.' : 'Este imóvel também é anunciado por outro leiloeiro, com leilão mais próximo.'}{' '}
        <button onClick={() => nav('/imovel/' + principal)} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', padding: 0 }}>Ver o anúncio principal →</button>
      </div>
    );
  }
  if (!outros.length) return null;
  return (
    <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: 20 }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: '#64748b', marginBottom: 10, textTransform: 'uppercase', letterSpacing: 1 }}>Também anunciado em</div>
      <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>{imovel?.fonte === 'COMPREI'
        ? `O mesmo imóvel é divulgado por ${outros.length} leiloeiro(s) credenciado(s). A venda acontece aqui, no Comprei da PGFN.`
        : `O mesmo imóvel aparece em mais ${outros.length} leiloeiro(s). Mostramos o de leilão mais próximo.`}</div>
      {outros.map(o => (
        <div key={o.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13 }}>
          <span style={{ color: '#334155', fontWeight: 600 }}>{o.leiloeiro || o.fonte}</span>
          <span style={{ color: '#94a3b8', whiteSpace: 'nowrap' }}>{o.data_leilao ? fmtData(o.data_leilao) : 'data a confirmar'}</span>
        </div>
      ))}
    </div>
  );
}

function AnaliseJuridicaCard({ fj }) {
  if (!fj || typeof fj !== 'object') return null;
  const temAlgo = fj.fraudeExecucao || fj.direitoPreferencia || fj.ocupacaoTipo || fj.debitosAssumidos ||
    fj.proprietariosNaCadeia > 0 || fj.primeiraPraca || fj.certidoesPendentes > 0;
  if (!temAlgo) return null;
  const brl = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
  const dataBR = (s) => { const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (s || ''); };
  const fraudeCor = fj.fraudeExecucao === 'alto' ? '#b91c1c' : '#b45309';

  const Selo = ({ bg, cor, br, children }) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 800, padding: '5px 12px', borderRadius: 999, background: bg, color: cor, border: `1px solid ${br}` }}>{children}</span>
  );
  const Linha = ({ rot, val, cor }) => (
    <div className="kv-linha" style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 13, flexWrap: 'wrap', minWidth: 0 }}>
      <span className="kv-rot" style={{ color: '#94a3b8', minWidth: 150 }}>{rot}:</span>
      <span style={{ fontWeight: 700, color: cor || '#334155', minWidth: 0, overflowWrap: 'anywhere' }}>{val}</span>
    </div>
  );

  const selos = [];
  if (fj.fraudeExecucao) selos.push(<Selo key="fr" bg="#fef2f2" cor={fraudeCor} br="#fecaca"><AlertTriangle size={13} /> Risco de fraude à execução: {fj.fraudeExecucao}</Selo>);
  if (fj.direitoPreferencia) selos.push(<Selo key="dp" bg="#fffbeb" cor="#b45309" br="#fde68a"><AlertTriangle size={13} /> Sujeito a direito de preferência</Selo>);
  if (fj.nivelRisco) {
    const c = fj.nivelRisco === 'vermelho' ? ['#fef2f2', '#b91c1c', '#fecaca'] : fj.nivelRisco === 'amarelo' ? ['#fffbeb', '#b45309', '#fde68a'] : ['#f0fdf4', '#15803d', '#bbf7d0'];
    selos.push(<Selo key="nr" bg={c[0]} cor={c[1]} br={c[2]}><ShieldCheck size={13} /> Risco jurídico {fj.nivelRisco}</Selo>);
  }

  const linhas = [];
  if (fj.ocupacaoTipo) {
    // Sem prazo/custo de desocupação (decisão do dono, 20/10): era palpite da IA, lido como
    // dado do edital, e a desocupação é serviço da assessoria. Fichas antigas ainda trazem os
    // campos `desocupacaoPrazoMeses/desocupacaoCusto` — ignorados de propósito.
    linhas.push(<Linha key="oc" rot="Ocupação" val={OCUP_LABEL[fj.ocupacaoTipo] || fj.ocupacaoTipo} cor={fj.ocupacaoTipo === 'desocupado' ? '#15803d' : '#b45309'} />);
  }
  if (fj.debitosAssumidos) linhas.push(<Linha key="db" rot="Débitos que você assume" val={`${brl(fj.debitosAssumidos)} (propter rem)`} cor="#b45309" />);
  else if (fj.debitosALevantar) linhas.push(<Linha key="db2" rot="Débitos propter rem" val="a levantar (IPTU/condomínio)" />);
  if (fj.proprietariosNaCadeia > 0) linhas.push(<Linha key="cd" rot="Cadeia dominial" val={`${fj.proprietariosNaCadeia} proprietário(s)/ato(s) na matrícula`} />);
  if (fj.primeiraPraca || fj.segundaPraca) {
    const p = [fj.primeiraPraca && `1ª praça ${dataBR(fj.primeiraPraca)}`, fj.segundaPraca && `2ª praça ${dataBR(fj.segundaPraca)}`].filter(Boolean).join(' · ');
    linhas.push(<Linha key="cr" rot="Cronograma do leilão" val={p} />);
  }
  if (fj.prazoPagamento) linhas.push(<Linha key="pp" rot="Prazo de pagamento" val={fj.prazoPagamento} />);
  if (fj.certidoesPendentes > 0) linhas.push(<Linha key="ce" rot="Certidões recomendadas" val={`${fj.certidoesPendentes} no laudo documental`} />);

  return (
    <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px' }}>
      <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <ScrollText size={18} color="#1e3a8a" /> Análise jurídica
      </h2>
      <p style={{ fontSize: 11.5, color: '#94a3b8', margin: '0 0 16px' }}>Resumo do laudo documental. Detalhes e diligências no relatório completo.</p>
      {selos.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: linhas.length ? 16 : 0 }}>{selos}</div>}
      {linhas.length > 0 && <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>{linhas}</div>}
    </div>
  );
}

// TEASER DOCUMENTAL (25/10, arena — passo 6). Para quem NÃO pode ver o leiloeiro, o bloco "Confirmado na
// documentação" e a Análise jurídica viravam a porta dos fundos: link do edital/matrícula (que identifica o
// leiloeiro) e o conteúdo inteiro de graça. Agora viram UMA frase com contagens — nada de detalhe, nada de URL.
// A ocupação e o débito de condomínio são NOMEADOS porque são o medo nº 1 de quem compra em leilão (pesquisa
// de mercado do dono). Três estados distintos, e "não lido" nunca vira "0 pontos" (forma nº 4/10 do CLAUDE.md):
//   • null           → a documentação ainda não foi lida;
//   • { lido, ... }  → lida; `pontos` = quantos pontos de atenção (0 é resposta de verdade só aqui).
// Aceita tanto a ficha_juridica completa quanto o resumo {lido, pontos, nivelRisco} que a view mascarada
// passará a devolver (plano do juiz, passo 4) — sem depender de qual chegou.
function resumoDocumental(fj, df, ocupacaoLote) {
  const fjOk = fj && typeof fj === 'object' && fj.lido !== false;
  const dfOk = df && typeof df === 'object' && Object.keys(df).length > 0;
  if (!fjOk && !dfOk) return null;
  const cst = (dfOk && df.custos) || {};
  const pos = (v) => Number(v) > 0;
  const ocupado = (fjOk && fj.ocupacaoTipo && fj.ocupacaoTipo !== 'desocupado')
    || /^ocupad/i.test(String(ocupacaoLote || ''));
  const debCondominio = pos(cst.condominioDebito);
  const debOutro = pos(cst.iptuDebito) || (fjOk && (pos(fj.debitosAssumidos) || !!fj.debitosALevantar));
  const outros = [
    fjOk && !!fj.fraudeExecucao,
    fjOk && !!fj.direitoPreferencia,
    fjOk && pos(fj.certidoesPendentes),
  ].filter(Boolean).length;
  const nomeados = [ocupado && 'imóvel ocupado', debCondominio && 'débito de condomínio em aberto',
    !debCondominio && debOutro && 'há débito em aberto'].filter(Boolean);
  const contados = nomeados.length + outros;
  const pontos = Math.max(contados, fjOk && Number.isFinite(Number(fj.pontos)) ? Number(fj.pontos) : 0);
  return { lido: true, nomeados, pontos, restantes: Math.max(0, pontos - nomeados.length) };
}

function textoTeaserDocumental(r) {
  if (!r) return 'A documentação deste lote ainda não foi lida. No Investidor Pro você abre o edital e a matrícula e gera a análise jurídica antes do lance.';
  const partes = [...r.nomeados];
  if (r.restantes > 0) {
    const n = r.restantes;
    partes.push(r.nomeados.length ? `${n} ${n === 1 ? 'outro ponto' : 'outros pontos'} de atenção` : `${n} ${n === 1 ? 'ponto' : 'pontos'} de atenção`);
  }
  return partes.length
    ? `Já lemos a documentação deste lote: ${partes.join(' · ')}. Veja os detalhes no Investidor Pro.`
    : 'Já lemos a documentação deste lote. Veja o que ela diz (custos, débitos e ocupação) no Investidor Pro.';
}

// Endereço que o leiloeiro publicou corrompido (caractere de substituição, sem três letras seguidas) não é mostrado:
// mesma régua de `sanearLocalizacao` (api/_geo.js), que já o descarta na geocodificação.
function enderecoLegivel(e) {
  const t = String(e || '').trim();
  if (!t || t.includes('\uFFFD') || t.length < 6 || !/[a-zà-ú]{3}/i.test(t)) return null;
  return t;
}

export default function ImovelDetalhe() {
  const nav = useNavigate();
  const loc = useLocation();
  const { id: paramId } = useParams();
  const { user, role, effectiveUserId, roleSimulado } = useAuth();
  // Voltar à busca (20/10, mesmo desenho do VeiculoDetalhe de 29/09): `nav(-1)` às cegas caía no
  // RELATÓRIO quando o caminho era busca → imóvel → /analise → "abrir a ficha" (push de um imóvel
  // novo na pilha). Só volta no histórico quando a entrada anterior É a busca (`state.deBusca`,
  // marcado por Busca.jsx); senão vai à busca pedindo a posição salva (`restaurarLista`).
  // Visitante sem login segue com o voltar do navegador (/buscar é rota privada).
  const voltarABusca = () => {
    if (loc.state?.deBusca && (window.history.state?.idx ?? 0) > 0) return nav(-1);
    if (user) return nav('/buscar', { state: { restaurarLista: true } });
    return (window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav('/');
  };
  const [imovelBruto, setImovel] = useState(loc.state?.imovel || null);
  // LEILOEIRO SÓ PARA PLANO PAGO (21/10, dono) — regra em utils/leiloeiroAcesso.js. A tela inteira lê `imovel`
  // já MASCARADO para quem não pode: sem nome do leiloeiro, link do lote, edital/matrícula/anexos hospedados no
  // site dele e "também anunciado em". `fonte` fica (decide foto e regras da Caixa), mas não é exibida.
  const verLeiloeiro = podeVerLeiloeiro(role);
  const imovel = React.useMemo(() => (!imovelBruto || verLeiloeiro ? imovelBruto : {
    ...imovelBruto, leiloeiro: null, urlLote: null, linkEdital: null, linkMatricula: null, linkRegrasVenda: null,
    anexos: [], anunciado_em: null, anunciadoEm: null,
  }), [imovelBruto, verLeiloeiro]);
  const [avisoVendido, setAvisoVendido] = useState(null); // null | 'enviando' | 'ok' | 'erro'
  const [cota, setCota] = useState(null); // quanto ainda dá para analisar — vira o texto do botão
  const [anexosDocsBrutos, setAnexosDocs] = useState([]);
  const anexosDocs = verLeiloeiro ? anexosDocsBrutos : []; // edital/matrícula capturados identificam o leiloeiro
  const [buscandoDocs, setBuscandoDocs] = useState('');
  const [filaDocs, setFilaDocs] = useState(null); // status da fila de captura CEF (persiste no F5)
  // Matrícula indisponível (pedido do dono, 21/08): o hotlink da Caixa pode dar 404 cru do
  // IIS quando o PDF não foi publicado. Verificamos ANTES de mandar o cliente para lá e, no
  // pior caso, orientamos a baixar no leiloeiro e ANEXAR — nunca a tela de erro sem saída.
  const [verifMatricula, setVerifMatricula] = useState(false);
  const [matModal, setMatModal] = useState(null);   // {verificado, busca, anexada?, erro?}
  const [matAviso, setMatAviso] = useState(false);  // hotlink aberto SEM conferência — saída de socorro
  const [enviandoMatricula, setEnviandoMatricula] = useState(false);
  // Achado do QA de 21/09: "Regras de venda online" (CEF) também é um hotlink MONTADO
  // (caixaRegrasVendaUrl), mesma classe de risco que a matrícula já tratou em 21/08 — só que
  // é um documento FIXO (mesmo PDF pra todo imóvel), sem fila/anexo por imóvel.
  const [verifRegras, setVerifRegras] = useState(false);
  const [regrasIndisponivel, setRegrasIndisponivel] = useState(false);
  const [loading, setLoading] = useState(!loc.state?.imovel);
  const [imgIdx, setImgIdx] = useState(0); // índice do candidato de foto atual (fallback em cascata)
  const [fotoAtivaIdx, setFotoAtivaIdx] = useState(0); // qual foto da GALERIA está selecionada (só relevante com imovel.fotos.length > 1)
  const [compartilhado, setCompartilhado] = useState(false); // feedback "link copiado"
  const [proxStatus, setProxStatus] = useState('idle'); // idle|loading|ok|empty|error — pontos próximos
  const [proxTry, setProxTry] = useState(0); // incrementa p/ "tentar novamente"

  const id = loc.state?.imovel?.id || paramId;

  // CADEADO QUE VENDE (25/10, arena — passo 6). Os dois botões de cadeado exigiam `imovelBruto?.urlLote`, que a
  // view mascarada devolve NULO para quem não paga: nunca apareciam, inclusive na barra fixa do celular. Agora a
  // condição é só `!verLeiloeiro`. No lote da Caixa o leiloeiro já é público (o vendedor é o banco), então o
  // cadeado vende o que de fato falta: edital, matrícula e jurídico. Cada rótulo grava um alvo próprio.
  const ehLoteCaixa = imovelBruto?.fonte === 'CEF' || /caixa/i.test(imovelBruto?.fonte || '');
  const rotuloCadeado = ehLoteCaixa ? 'Edital, matrícula e jurídico · Investidor Pro' : 'Leiloeiro, edital e matrícula · Investidor Pro';
  const rotuloCadeadoCurto = ehLoteCaixa ? 'Edital' : 'Leiloeiro';
  const irParaPro = (onde) => {
    const alvo = ehLoteCaixa ? 'imovel_bar_cef' : 'imovel_bar_leiloeiro';
    registrarEvento('lp_cta', { alvo, detalhe: `origem=${onde};imovel=${id || ''};logado=${user ? 1 : 0}` });
    if (!user) {
      nav(`/login?modo=cadastro&plano=top2&next=${encodeURIComponent(`/imovel/${id || ''}`)}`);
      return;
    }
    nav(`${CHECKOUT_LEILOEIRO}&volta=${encodeURIComponent(id || '')}&origem=${alvo}`);
  };

  // Compartilhar o imóvel: usa o menu nativo do celular (WhatsApp etc.) quando existe;
  // no desktop copia o link. Link SEM hash (/i/:id): o preview do WhatsApp mostra
  // título/cidade/lance/FOTO do imóvel (og-share) e redireciona quem clica para
  // /#/imovel/:id — sem conta cai no teaser (ImovelGate) e entra/cadastra para ver.
  const compartilhar = async () => {
    const url = id ? `${window.location.origin}/i/${id}` : window.location.href;
    const titulo = imovel?.titulo || 'Imóvel em leilão — BidPro Brasil';
    if (typeof navigator !== 'undefined' && navigator.share) {
      try { await navigator.share({ title: titulo, text: `Veja este imóvel em leilão: ${titulo}`, url }); }
      catch { /* usuário cancelou — sem ação */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCompartilhado(true);
      setTimeout(() => setCompartilhado(false), 2500);
    } catch { /* clipboard indisponível */ }
  };

  // Abre sempre no TOPO (foto primeiro) — não herda a rolagem da lista/busca.
  useEffect(() => { window.scrollTo(0, 0); }, [id]);

  // Fase B.1 — registra a VISUALIZAÇÃO do imóvel (upsert com contador) para o
  // monitoramento 360º. Só CLIENTES (não staff), uma vez por imóvel aberto.
  const vistoRef = useRef(null);
  useEffect(() => {
    const STAFF = ['admin', 'analista', 'consultor', 'advogado', 'leiloeiro'];
    if (!user || STAFF.includes(role) || !id || !imovel || imovel.id !== id) return;
    if (vistoRef.current === id) return;
    vistoRef.current = id;
    supabase.rpc('registrar_imovel_visto', {
      p_imovel_id: String(id),
      p_titulo: imovel.titulo || imovel.endereco || null,
      p_cidade: imovel.cidade || null,
      p_estado: imovel.estado || null,
      p_tipo: imovel.tipo || null,
      p_valor: imovel.valorMinimo ?? imovel.valorAvaliacao ?? null,
    }).then(() => {}).catch(() => {});
    // ViewContent (Meta Pixel + Google Ads) — sinal de INTERESSE por imóvel, usado para
    // retargeting e otimização. Aproveita o mesmo gate deduplicado (cliente, 1× por imóvel).
    try { trackImovelVisualizado(String(id), imovel.tipo || null, imovel.valorMinimo ?? imovel.valorAvaliacao ?? 0); } catch { /* nunca quebra a tela */ }
  }, [user, role, id, imovel]);

  // Cota do usuário, para o botão dizer o que ele já tem. `lerCotaMercado` nunca lança: se a
  // leitura falhar, `cota` fica null e o botão volta ao texto genérico — falha de rede não pode
  // virar "você não tem análise".
  useEffect(() => {
    const uid = effectiveUserId || user?.id;   // no modo suporte, a cota do cliente visto (não a do admin)
    if (!uid) { setCota(null); return; }
    let vivo = true;
    lerCotaMercado(supabase, uid, { roleSimulado }).then((c) => { if (vivo) setCota(c); });
    return () => { vivo = false; };
  }, [user, effectiveUserId, roleSimulado]);

  useEffect(() => {
    // A busca por raio passa o imóvel no state SEM edital/matrícula/descrição.
    // Se esses documentos faltam, busca o registro completo no banco (o state
    // serve só para o paint imediato, sem spinner).
    // Já temos ESTE imóvel COMPLETO (linha inteira do banco)? então não precisa buscar.
    // Antes o guard usava linkEdital/descrição — mas o objeto vindo da BUSCA tem esses
    // campos e NÃO tem `anexos` (a busca não seleciona), então o guard cortava o fetch e o
    // EDITAL-PDF dos anexos nunca carregava (ex.: GRUPOLANCE → botão virava "Acessar
    // leiloeiro" em vez de abrir o edital). `anexos` só existe (array OU null) depois do
    // .select('*') abaixo → é o sinal fiel de "linha completa carregada".
    const jaCarregado = imovel && imovel.id === id && imovel.anexos !== undefined;
    if (jaCarregado) return;
    if (!id) { nav('/buscar'); return; }
    // Navegou para outro imóvel (ex.: card de similares) → recarrega do zero.
    if (!imovel || imovel.id !== id) { setLoading(true); setImgIdx(0); setFotoAtivaIdx(0); setAnexosDocs([]); setMatAviso(false); setMatModal(null); }
    // O IMÓVEL ANTERIOR NÃO PODE FICAR NA TELA DO IMÓVEL NOVO (31/08). Dois furos aqui:
    //
    // (a) `{ data }` sem `error` — forma #2 do CLAUDE.md. O postgrest-js NÃO lança em não-2xx,
    //     então 400/RLS/timeout chegavam como `data: null` e o código só fazia `return`. Só que
    //     `imovel` é `useState(loc.state?.imovel)`, inicializado UMA vez no mount: navegando de
    //     /imovel/A para /imovel/B (card de similares) ele CONTINUA sendo A até o fetch de B dar
    //     certo. Falhou o fetch → a tela segue exibindo A sob a URL de B, com os botões de
    //     **Edital e Matrícula apontando para os documentos do imóvel errado**. Num produto de
    //     leilão, abrir o edital de outro lote é o pior desfecho possível.
    //
    // (b) Corrida: A → B em sequência rápida deixa a resposta de A chegar DEPOIS da de B e
    //     sobrescrever a tela. `vigente` descarta resposta de um id que já saiu — é o mesmo
    //     idioma (`vivo`) que o efeito da cota, logo acima, já usa neste arquivo.
    let vigente = true;
    supabase.from('imoveis_leilao_mascarado').select('*').eq('id', id).single()
      .then(({ data, error }) => {
        if (!vigente) return;   // resposta de um imóvel que já não está na tela
        if (error || !data) {
          // Mesmo imóvel já pintado pelo state da busca: manter é correto (é ELE, só sem anexos).
          if (imovel && imovel.id === id) return;
          console.error('[imovel] não carregou', id, error?.message || error || 'sem linha');
          setImovel(null);   // nunca deixar o ANTERIOR ocupando o lugar deste
          nav('/buscar');
          return;
        }
        setImovel({
          id: data.id, titulo: data.titulo, tipo: data.tipo, modalidade: data.modalidade,
          estado: data.estado, cidade: data.cidade, bairro: data.bairro, endereco: enderecoLegivel(data.endereco),
          valorAvaliacao: data.valor_avaliacao, valorMinimo: data.valor_minimo,
          descontoPercentual: data.desconto_percentual, areaM2: data.area_m2, descricao: data.descricao,
          urlLote: data.url_lote || data.link_edital || data.link_regras_venda, linkEdital: data.link_edital, linkMatricula: data.link_matricula, linkRegrasVenda: data.link_regras_venda,
          foto: data.link_foto,
          // Galeria (17/09): hoje só LJUD popula isto (fotos além da capa) — quando a fonte
          // não tiver `fotos`, a ficha se comporta exatamente como antes (1 foto só).
          fotos: Array.isArray(data.fotos) && data.fotos.length ? data.fotos : null,
          leiloeiro: data.leiloeiro, dataLeilao: data.data_leilao,
          valorMinimo2: data.valor_minimo_2 ?? null, dataLeilao2: data.data_leilao_2 ?? null,
          valorPisoProposta: data.valor_piso_proposta ?? null, // 31/10: Superbid "Tomada de preço"
          // O `select('*')` sempre trouxe estas colunas; faltava MAPEAR. Sem elas o
          // `leilaoEncerrado` da tela decidia pelo início da 2ª praça e dava por encerrado
          // um lote em pregão (Guarulhos, 28/08). Mapear é o conserto, não consultar mais.
          dataFim: data.data_fim ?? null,
          devedorAte: data.devedor_pode_quitar_ate ?? null, // 17/12: Comprei — devedor ainda pode quitar até esta data
          praca1Fim: data.praca1_fim ?? null, praca2Fim: data.praca2_fim ?? null,
          pagamento: [data.forma_pagamento], fonte: data.fonte, fonteId: data.fonte_id, atualizadoEm: data.atualizado_em ?? null,
          numeroEdital: data.numero_edital, numeroMatricula: data.numero_matricula,
          numeroProcesso: data.numero_processo, anexos: data.anexos || null, enriquecidoEm: data.enriquecido_em,
          latitude: data.latitude, longitude: data.longitude, pontosProximos: data.pontos_proximos, geocodNivel: data.geocod_nivel,
          scoreFinanceiro: data.score_financeiro ?? null,
          scoreJuridico: data.score_juridico ?? null,
          scoreLocalizacao: data.score_localizacao ?? null,
          valorMercado: data.valor_mercado ?? null,
          analiseViavel: data.analise_viavel ?? null,
          fichaCef: data.ficha_cef || null,
          fichaJuridica: data.ficha_juridica || null,
          ocupacao: data.ocupacao || null,
          // Fatos lidos no edital/matrícula (nome do condomínio, despesas mensais, custos da
          // arrematação, área da matrícula) — publicados por quem leu o documento.
          nomeCondominio: data.nomecondominio || null,
          docFatos: data.doc_fatos || null, docFatosEm: data.doc_fatos_em || null,
          criadoEm: data.criado_em || null, // captura do anúncio = data das fotos (análise técnica, 17/12)
          situacaoSite: data.situacao_site || null,
          resultadoLeilao: data.resultado_leilao || null, valorLanceVencedor: data.valor_lance_vencedor ?? null,
          // Gêmeos entre leiloeiros (20/10): o principal lista os outros anúncios; a cópia sabe que é cópia.
          anunciadoEm: Array.isArray(data.anunciado_em) ? data.anunciado_em : [],
          copiaDeOutroAnuncio: ['gemeo_entre_leiloeiros', 'gemeo_comprei'].includes(data.suprimido_motivo),
          anuncioSaiuDoAr: data.ativo === false, cidadeNorm: data.cidade_norm || null,
          vendaNoComprei: data.suprimido_motivo === 'gemeo_comprei',
          // 05/12: lote que vende VÁRIOS imóveis num lance só (gatilho trg_imovel_qtd_imoveis). Nulo = um.
          qtdImoveis: Number(data.qtd_imoveis) > 1 ? Number(data.qtd_imoveis) : null,
        });
      })
      .finally(() => { if (vigente) setLoading(false); });
    return () => { vigente = false; };
  }, [id]);

  // On-demand: ao abrir o imóvel, tenta MELHORAR a precisão da localização na
  // hora (cruzando IBGE + Correios + Nominatim), sem esperar o cron. Só dispara
  // se ainda não está no nível rua/endereço. Se melhorar, atualiza a coordenada
  // e zera as proximidades (o efeito abaixo recalcula no local certo).
  useEffect(() => {
    if (!imovel?.id) return;
    if (imovel.geocodNivel === 'endereco' || imovel.geocodNivel === 'rua') return;
    let cancel = false;
    apiCall(`/api/geocodificar-imovel?imovel_id=${imovel.id}`).then(r => r.json()).then(d => {
      if (cancel || !d?.alterado) return;
      setImovel(prev => prev ? { ...prev, latitude: d.lat, longitude: d.lng, geocodNivel: d.nivel, pontosProximos: null } : prev);
    }).catch(() => {});
    return () => { cancel = true; };
  }, [imovel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // On-demand: RESULTADO DO LEILÃO indeterminado → reconfere contra a página do leiloeiro ao
  // abrir a tela (pedido do dono, 21/09: "rode novamente para o leiloeiro e atualize o status
  // caso esteja divergente"). Só dispara quando já está 'indeterminado' (a apuração diária —
  // api/apurar-resultado-leilao-cron.js — cuida do resto); o servidor tem cooldown e teto de
  // tentativas próprios, então repetir a visita não gasta Bright Data à toa. Continua exibindo
  // "Indeterminado" até o servidor confirmar uma resposta — nunca troca sozinho no cliente.
  useEffect(() => {
    if (!imovel?.id || imovel.resultadoLeilao !== 'indeterminado') return;
    if (!leilaoEncerrado(imovel).encerrado) return;
    let cancel = false;
    apiCall('/api/reapurar-resultado-leilao', { method: 'POST', body: JSON.stringify({ imovelId: imovel.id }) })
      .then(r => r.json()).then(d => {
        if (cancel || !d?.atualizado) return;
        setImovel(prev => prev ? { ...prev, resultadoLeilao: d.resultado_leilao, valorLanceVencedor: d.valor_lance_vencedor } : prev);
      }).catch(() => {}); // padrao-ok: reconferência best-effort — falha aqui não pode travar a tela do lote
    return () => { cancel = true; };
  }, [imovel?.id, imovel?.resultadoLeilao]); // eslint-disable-line react-hooks/exhaustive-deps

  // MATRÍCULA DA CAIXA (23/12): quem abre o imóvel costuma gerar o relatório em seguida. Pede a captura já na abertura,
  // para a nossa cópia estar pronta (o celular busca a cada 5 min). Quando já temos o arquivo, o servidor só confirma.
  useEffect(() => {
    if (!user?.id || !imovel?.id || !/caixa|cef/i.test(imovel.fonte || '')) return;
    apiCall('/api/verificar-doc', { method: 'POST', body: JSON.stringify({ imovel_id: imovel.id }) })
      .catch((e) => console.warn('[matrícula] captura não pedida:', e?.message || e));
  }, [user?.id, imovel?.id, imovel?.fonte]);

  // On-demand: ao abrir um imóvel de LEILOEIRO (não-CEF) ainda não vasculhado,
  // varre a página do lote atrás de matrícula/edital/regras/anexos/foto e traz
  // pra cá. Cada leiloeiro guarda esses arquivos em lugar diferente — o servidor
  // vasculha o HTML inteiro (api/enriquecer-lote). Só dispara uma vez por imóvel.
  useEffect(() => {
    if (!imovel?.id) return;
    const isCef = imovel.fonte === 'CEF' || imovel.fonte === 'caixa';
    const isVendaDireta = /venda[_ ]?(direta|online)/i.test(imovel.modalidade || '');
    // Leiloeiro: busca DOCUMENTOS enquanto não tiver (não trava por enriquecidoEm —
    // uma tentativa que falhou não pode esconder os docs para sempre). CEF: busca a
    // DATA do leilão/licitação (fica na página do imóvel, não no CSV) quando ainda
    // não temos e não é venda direta. O backend tem throttle de 12h.
    const temDocs = imovel.linkMatricula || imovel.linkRegrasVenda || (imovel.anexos && imovel.anexos.length);
    // Falta data = sem o início OU sem o ENCERRAMENTO. Só olhar o início fazia o lote parecer
    // completo e nunca buscar o prazo real, que é o que o cliente precisa para dar lance.
    const faltaData = (!imovel.dataLeilao || !imovel.dataLeilao2) && !isVendaDireta;
    // FALTA TEXTO: metragem ausente OU descrição que é só um eco do título. Sem isto, o
    // enriquecimento nunca era PEDIDO para o lote que já tinha documento e data — e é
    // exatamente esse o estado da BIASI (472 lotes ativos, TODOS sem área) e da LJUD.
    // O servidor ganhou este mesmo teste em 17/08; corrigir só lá não adiantou nada, porque a
    // requisição não saía do navegador. Duas completudes, uma em cada ponta, decidindo a mesma
    // coisa por critérios diferentes — quando divergem, vence a mais restritiva e o conserto
    // do outro lado vira letra morta. As duas agora perguntam a mesma coisa.
    const descEcoDoTitulo = (() => {
      const d = String(imovel.descricao || '').trim();
      const t = String(imovel.titulo || '').trim();
      return !d || (t && d.replace(t, '').replace(/[\s—·|-]+/g, '').length < 40);
    })();
    const faltaTexto = !(Number(imovel.areaM2) > 0) || descEcoDoTitulo;
    const precisa = isCef ? faltaData : (!temDocs || faltaData || faltaTexto);
    if (!precisa) return;
    let cancel = false;
    apiCall(`/api/enriquecer-lote?imovel_id=${imovel.id}`).then(r => r.json()).then(d => {
      if (cancel || !d) return;
      setImovel(prev => prev ? {
        ...prev,
        enriquecidoEm: new Date().toISOString(),
        dataLeilao: prev.dataLeilao || d.data_leilao || null,
        dataLeilao2: prev.dataLeilao2 || d.data_leilao_2 || null,
        anexos: (d.anexos && d.anexos.length) ? d.anexos : prev.anexos,
        linkMatricula: prev.linkMatricula || d.matricula || null,
        linkEdital: prev.linkEdital || d.edital || null,
        linkRegrasVenda: prev.linkRegrasVenda || d.regras || null,
        foto: prev.foto || d.foto || null,
        // Texto completo do leiloeiro gravado AGORA pelo enriquecimento (07/10): sem isto a ficha
        // continuava no resumo "título — leiloeiro" mesmo com o banco já corrigido.
        descricao: d.descricao || prev.descricao,
        areaM2: Number(prev.areaM2) > 0 ? prev.areaM2 : (d.area_m2 || prev.areaM2),
      } : prev);
    }).catch(() => {});
    return () => { cancel = true; };
  }, [imovel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // On-demand: se o imóvel tem coordenada mas ainda não tem pontos próximos,
  // calcula na hora (não espera o cron) — útil para imóveis recém-abertos.
  useEffect(() => {
    const la = imovel?.latitude ?? imovel?.lat, lo = imovel?.longitude ?? imovel?.lng;
    const temC = la != null && lo != null && !(Number(la) === 0 && Number(lo) === 0);
    // Já veio com pontos (do banco) → nada a buscar.
    if (imovel?.pontosProximos && Object.keys(imovel.pontosProximos).length) { setProxStatus('ok'); return; }
    if (!imovel?.id || !temC) return;
    let cancel = false;
    setProxStatus('loading');
    // ANTES: fetch sem checar res.ok, .catch(()=>{}) engolia tudo, e o backend
    // devolvia 200 com pontos:null em falha → a UI ficava eternamente em branco
    // ("não carrega nem após 1 min"). Agora há timeout, checagem de status e estados
    // explícitos (loading/empty/error) com "tentar novamente".
    (async () => {
      try {
        const r = await apiCall(`/api/proximidades-imovel?imovel_id=${imovel.id}`, { signal: AbortSignal.timeout(35000) });
        if (!r.ok) throw new Error('http_' + r.status);
        const d = await r.json();
        const pontos = (d && d.pontos && typeof d.pontos === 'object') ? d.pontos : null;
        if (cancel) return;
        if (pontos && Object.keys(pontos).length) {
          setImovel(prev => prev ? { ...prev, pontosProximos: pontos } : prev);
          setProxStatus('ok');
        } else if (d?.nao_aplicavel) {
          // "NÃO DÁ PARA MEDIR" NÃO É "MEDI E NÃO HÁ NADA" (17/08). Coordenada de nível
          // `cidade` é o centroide do município, não o imóvel — 91 lotes do acervo dividem a
          // mesma. Cair no 'empty' aqui era o que fazia a tela AFIRMAR ausência de escola no
          // centro de São Paulo. Estado próprio, texto próprio.
          setProxStatus('na');
        } else {
          setProxStatus('empty'); // resposta válida e vazia (sem POIs mapeados por perto)
        }
      } catch {
        if (!cancel) setProxStatus('error'); // falha/timeout → botão "tentar novamente"
      }
    })();
    return () => { cancel = true; };
  }, [imovel?.id, imovel?.latitude, imovel?.longitude, imovel?.lat, imovel?.lng, proxTry]); // eslint-disable-line react-hooks/exhaustive-deps

  // Documentos do imóvel (matrícula/edital/regra) capturados/anexados — clientes
  // logados podem ver e baixar (RLS libera esses tipos).
  useEffect(() => {
    if (!imovel?.id) return;
    let cancel = false;
    // Inclui 'laudo' e 'outro': leiloeiros com URL OPACA (ex.: SUPERBID) têm o
    // edital/matrícula salvos como 'outro' — sem isso o PDF capturado ficava
    // invisível e o cliente só via o link do site. Mostramos TODO doc capturado.
    (async () => {
      const { data, error } = await supabase.from('imovel_anexos').select('id,tipo,nome,url').eq('imovel_id', imovel.id)
        .in('tipo', ['matricula', 'edital', 'regras_venda', 'laudo', 'outro']).not('storage_path', 'is', null);
      if (cancel) return;
      // 04/12 (#563): erro de leitura escondia os documentos do cliente como se o lote não tivesse nenhum.
      // Mantém o que já estava na tela e deixa rastro; só "lista vazia" de verdade limpa a seção.
      if (error) { reportarErroCliente({ msg: `imovel-detalhe anexos: ${error.message}` }); return; }
      const lista = Array.isArray(data) ? data : [];
      if (!lista.length) { setAnexosDocs([]); return; }
      // O `url` gravado é uma signed URL de 1h (gerar-documental) que EXPIRA →
      // depois disso o link abria 404 mesmo com o arquivo salvo no bucket. Re-assina
      // EM LOTE (uma chamada) pelo /api/doc-url; em falha mantém o url guardado.
      const frescos = await assinarAnexos(lista);
      if (!cancel) setAnexosDocs(frescos);
    })();
    return () => { cancel = true; };
  }, [imovel?.id]);


  if (loading) return (
    <div style={{ minHeight: '80vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ textAlign: 'center', color: '#64748b' }}>
        <div style={{ fontSize: 32, marginBottom: 12 }}>🔍</div>
        <div style={{ fontWeight: 600 }}>Carregando imóvel…</div>
      </div>
    </div>
  );

  if (!imovel) return null;

  const desc = imovel.descontoPercentual || 0;
  const descLabel = Number(desc).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const descColor = desc >= 40 ? '#15803d' : desc >= 20 ? '#92400e' : '#dc2626';
  const descBg    = desc >= 40 ? '#dcfce7' : desc >= 20 ? '#fef9c3' : '#fee2e2';

  // Foto da Caixa: hotlink DIRETO (navegador do usuário; o IP da Vercel é bloqueado
  // pela Caixa). Padrão F{numero}21.jpg. onError no <img> cai no placeholder.
  const caixaFotoUrl = () => {
    const id = (imovel.fonteId || '').replace(/^(caixa_|cef_)/, '');
    return id ? `https://venda-imoveis.caixa.gov.br/fotos/F${id}21.jpg` : null;
  };
  // Candidatos de foto, em ordem de preferência. O <img> tenta o primeiro e,
  // no onError, avança para o próximo (imgIdx). A LISTA de similares carrega a
  // foto por hotlink DIRETO e funciona — então no detalhe priorizamos o mesmo
  // hotlink direto e só caímos no proxy/padrão-Caixa se ele falhar.
  // Galeria: quando a fonte trouxe mais de 1 foto, a miniatura selecionada vira a foto
  // "principal" da vez — mas passa pela MESMA cascata de fallback (hotlink → proxy →
  // padrão Caixa) que já protegia a foto única, então uma miniatura quebrada não é
  // diferente de uma foto única quebrada.
  const galeria = Array.isArray(imovel.fotos) && imovel.fotos.length > 1 ? imovel.fotos : null;
  const getImgCandidates = () => {
    const foto = galeria ? (galeria[fotoAtivaIdx] || galeria[0]) : imovel.foto;
    const isCef = imovel.fonte === 'CEF' || imovel.fonte === 'caixa';
    // Já hospedado por nós (supabase) ou caminho local: usa direto.
    if (foto && (foto.includes('supabase.co') || foto.startsWith('/'))) return [foto];
    const cands = [];
    const reduzida = fotoReduzidaSePesada(foto, 800);
    if (reduzida) cands.push(reduzida);                                       // 0) host pesado (~0,5 MB): WebP 800 px
    if (foto && /^https?:\/\//.test(foto)) cands.push(foto);                 // 1) hotlink direto (igual à lista)
    if (isCef) { const c = caixaFotoUrl(); if (c) cands.push(c); }           // 2) padrão de foto da Caixa por id
    else if (foto && /^https?:\/\//.test(foto)) cands.push(`/api/img-proxy?url=${encodeURIComponent(foto)}`); // 3) proxy (fontes que bloqueiam hotlink por referer)
    return cands;
  };
  const imgCandidates = getImgCandidates();
  const imgDetalheSrc = imgCandidates[imgIdx] || null;
  // Quem pode SOLICITAR análise. Investidor Pro (top2/top2_anual) e Leilão Club
  // pagam por análises (a cota mensal — ex.: 15/mês — é aplicada no servidor).
  // Explorador e consultor TÊM análise mercadológica (limite_ia > 0): devem ver o
  // botão "Solicitar Análise" normal. O bloqueio por cota/plano acontece na tela de
  // análises (a documental é gated lá; a mercadológica cobra a cota e, esgotada,
  // direciona ao upgrade) — não mais como "Fazer upgrade para analisar" já no imóvel.
  const PLANOS_ANALISE = ['admin', 'analista', 'assessorado', 'clube', 'top2', 'top2_anual', 'explorador', 'consultor'];
  const podeFazerAnalise = PLANOS_ANALISE.includes(role);

  // O QUE O BOTÃO PROMETE (09/08). Ele se chamava só "Solicitar Análise" — que soa como pedido
  // a uma equipe, e possivelmente pago. Em 5 semanas foi clicado 3 vezes, por 3 pessoas, e as 3
  // geraram relatório: quem clica converte, o problema é ninguém clicar. O explorador tem 3
  // amostras GRÁTIS e não fazia ideia (90 disponíveis entre os 30 cadastrados, 3 usadas). Dizer
  // o que a pessoa já tem no bolso é o que muda o clique — e vale para o pagante também, que
  // precisa saber quantos relatórios do mês ainda lhe restam antes de gastar um.
  // AÇÃO E SALDO SÃO COISAS DIFERENTES (10/09, achado do dono: "a Neuma clicou no 15 de 15
  // relatórios disponíveis; não deve ser um campo clicável, e sim informativo").
  // O saldo estava DENTRO do botão — "Analisar (15 de 15 deste mês)" — então quem quisesse
  // conferir quantos relatórios ainda tinha só podia fazer isso clicando em gerar. O texto
  // convidava a uma leitura e o elemento executava uma ação: quem lê "15 de 15" e toca está
  // pedindo informação, não mandando gastar cota. Agora o botão diz só o que ele FAZ, e o saldo
  // fica ao lado, em texto que não clica. Esgotado continua NO botão: ali não é contagem, é
  // aviso de que a ação não vai funcionar, e esconder faria a pessoa clicar para descobrir.
  // 29/12 (dono): o Explorador não tem mais relatório grátis. Sem bônus nem crédito, o botão diz o que ele faz: assinar.
  const semRelatorioNoPlano = !!cota?.amostra && !cota.ilimitado && cota.restantes <= 0 && !(cota.credito_saldo > 0);
  const rotuloAnalise = (() => {
    if (semRelatorioNoPlano) return 'Assinar para gerar o relatório';
    if (!cota || cota.ilimitado) return 'Solicitar Análise';
    if (cota.restantes <= 0) {
      return cota.amostra ? 'Analisar com créditos' : 'Cota do mês esgotada';
    }
    return 'Analisar imóvel';
  })();
  // Texto informativo, fora de qualquer área clicável. `null` quando não há o que informar
  // (cota ilimitada, saldo ainda não lido, ou esgotado — que já está dito no botão).
  const saldoAnalise = (!cota || cota.ilimitado || cota.restantes <= 0)
    ? null
    : `${cota.restantes}${cota.amostra ? '' : ` de ${cota.limite}`} ${cota.restantes === 1 ? 'relatório disponível' : 'relatórios disponíveis'}${cota.amostra ? '' : ' este mês'}`;
  // A barra fixa do mobile divide a largura com "Acessar leiloeiro" — o rótulo longo estoura.
  //
  // O CONTADOR SAIU DAQUI (14/08, dono: "fica uma barra o tempo todo com 3 de 3 análises, isso
  // acaba ficando cansativo; mostre só na tela onde a pessoa pode selecionar"). Esta barra é
  // FIXA: acompanha a pessoa por toda a rolagem, então o saldo ficava piscando na frente dela o
  // tempo inteiro, mesmo enquanto ela só lia a descrição do lote. O saldo continua — e com o
  // "de N" completo — no botão do CORPO da página, que é onde se decide gerar.
  // O estado de ESGOTADO fica: ali não é contagem, é aviso de que a ação não vai funcionar, e
  // esconder isso faria a pessoa clicar para descobrir.
  //
  // "GRÁTIS" NÃO É CONTADOR (25/10). A decisão de 14/08 tirou daqui o SALDO ("3 de 3"), mas o
  // rótulo voltou junto para "Solicitar Análise" — exatamente o texto que o achado de 09/08
  // mostrou que ninguém clicava (soa como pedido a uma equipe, e pago). Medido em 25/10: das 23
  // contas novas em 30 dias, 14 abriram lote (74 visitas) e só 2 clicaram no botão de análise;
  // no celular a barra fixa é o único botão à vista, e dizia "Solicitar Análise". "Analisar
  // grátis" é mais curto que o antigo e não traz número nenhum — respeita as duas decisões.
  const rotuloAnaliseCurto = (() => {
    if (semRelatorioNoPlano) return 'Assinar para analisar';
    if (!cota || cota.ilimitado) return 'Solicitar Análise';
    if (cota.restantes <= 0) return cota.amostra ? 'Usar créditos' : 'Cota esgotada';
    return 'Analisar imóvel';
  })();
  // FUNIL CADASTRO → 1º RELATÓRIO (25/10). O clique genérico grava o rótulo do botão, que muda
  // com a cota e com a largura da tela ("Analisar grátis" / "Solicitar Análise" / "Leiloeiro"…),
  // então medir "quem ainda não gerou nada clicou para analisar?" exigia adivinhar rótulos.
  // `onboarding_cta` só sai para quem está na amostra grátis e AINDA NÃO usou nenhuma — é o
  // degrau entre abrir o lote e gerar o primeiro relatório. `detalhe` leva os dias desde o
  // cadastro e de qual botão veio (barra fixa do celular × corpo da página).
  // ⚠️ Precisa constar em TIPOS de api/track.js; fora da allowlist o evento é descartado.
  const irParaAnalise = (origem) => {
    if (cota?.amostra && Number(cota.usado || 0) === 0) {
      const criado = Date.parse(user?.created_at || '');
      const dias = Number.isFinite(criado) ? Math.floor((Date.now() - criado) / 86400000) : '?';
      registrarEvento('onboarding_cta', { alvo: 'analisar_gratis', detalhe: `origem=${origem};dias_cadastro=${dias};imovel=${imovel?.id || ''}` });
    }
    if (semRelatorioNoPlano) {
      registrarEvento('lp_cta', { alvo: 'lote_assinar_relatorio', detalhe: `origem=${origem};imovel=${imovel?.id || ''}` });
      nav(`/checkout?plano=top2${imovel?.id ? `&volta=${encodeURIComponent(imovel.id)}` : ''}&origem=lote_relatorio`);
      return;
    }
    nav(`/analise?imovel=${encodeURIComponent(imovel?.id || '')}`, { state: { imovel } });
  };
  // LEILÃO ENCERRADO (07/08): o servidor já recusava gerar relatório de lote vencido, mas a tela
  // seguia oferecendo o botão — o cliente só descobria depois de clicar, e para ele o relatório
  // "continuava disponível". Mesma regra dos dois lados (src/utils/leilaoEncerrado.js).
  const encerrado = leilaoEncerrado(imovel);
  // 14/10: equipe gera relatório de lote encerrado SEM lance, para compor a proposta de compra direta.
  const propostaPosLeilao = encerrado.encerrado && liberaEquipePosLeilao(imovel, role);
  const bloqueioEncerrado = encerrado.encerrado && !propostaPosLeilao;
  const economia = imovel.valorAvaliacao && imovel.valorMinimo ? imovel.valorAvaliacao - imovel.valorMinimo : null;
  const precoM2 = imovel.areaM2 > 0 && imovel.valorMinimo ? imovel.valorMinimo / imovel.areaM2 : null;

  // Documentos: links DIRETOS, montados na hora (sem captura/armazenamento/espera).
  // Matrícula CEF: PDF estático em /editais/matricula/<UF>/<num>.pdf (o matricula.asp
  // dá 404). Hotlink direto funciona no navegador do usuário.
  const matriculaUrl = caixaMatriculaUrl({ fonte: imovel.fonte, estado: imovel.estado, fonteId: imovel.fonteId })
    || (ehMatriculaValida(imovel.linkMatricula) ? imovel.linkMatricula : null);
  // Matrícula que JÁ está no nosso Storage (capturada pela fila ou anexada por alguém):
  // é a melhor cópia — o botão oficial abre ELA, sem depender do hotlink do leiloeiro.
  const matriculaAnexo = (Array.isArray(anexosDocs) ? anexosDocs : [])
    .find(a => a.tipo === 'matricula' && ehDocArquivo(a.url)) || null;
  const matriculaHref = matriculaAnexo?.url || matriculaUrl;

  // Clique na Matrícula SEM cópia nossa: confere no servidor antes de mandar o cliente ao
  // hotlink. Três desfechos: confirmada → abre; indisponível (404 real da Caixa ou fila de
  // captura esgotada) → modal com orientação + anexo; inconclusivo (a Caixa bloqueia IP de
  // datacenter, o servidor pode não conseguir checar) → abre como hoje, com saída de
  // socorro ao lado do botão. A aba é aberta SÍNCRONA (window.open antes do await) para o
  // bloqueador de pop-up não engolir o documento no caso bom.
  const verificarMatricula = async (e) => {
    if (matriculaAnexo || !user || !imovel?.id) return;   // cópia nossa (ou sem sessão): link normal
    e.preventDefault();
    const w = window.open('', '_blank');
    setVerifMatricula(true);
    try {
      const res = await apiCall('/api/verificar-doc', { method: 'POST', body: JSON.stringify({ imovel_id: imovel.id }) });
      const d = res.ok ? await res.json().catch(() => null) : null;
      if (d && d.disponivel === false) {
        try { w?.close(); } catch { /* ignora */ }
        setMatModal({ verificado: true, motivo: d.motivo || null, busca: d.busca || null });
        return;
      }
      const destino = (d && d.disponivel === true && d.url) ? d.url : matriculaUrl;
      if (w) w.location = destino; else window.open(destino, '_blank', 'noopener');
      if (!d || d.disponivel === null) setMatAviso(true);   // abriu sem conferência — deixa a saída à vista
    } catch {
      if (w) { try { w.location = matriculaUrl; } catch { /* ignora */ } }
      setMatAviso(true);
    } finally { setVerifMatricula(false); }
  };

  // Mesmo princípio de verificarMatricula, pro hotlink MONTADO de "Regras de venda online"
  // (achado do QA de 21/09) — só intercepta quando o link é de fato o PDF fixo da Caixa
  // (`caixaRegras`); qualquer outro caso (anexo já capturado, página do leiloeiro) segue
  // sendo um link normal, sem round-trip.
  const verificarRegras = async (e) => {
    if (!caixaRegras || regrasEditalUrl !== caixaRegras || !user || !imovel?.id) return;
    e.preventDefault();
    const w = window.open('', '_blank');
    setVerifRegras(true);
    try {
      const res = await apiCall('/api/verificar-doc', { method: 'POST', body: JSON.stringify({ imovel_id: imovel.id, tipo: 'regras' }) });
      const d = res.ok ? await res.json().catch(() => null) : null;
      if (d && d.disponivel === false) {
        try { w?.close(); } catch { /* ignora */ }
        setRegrasIndisponivel(true);
        return;
      }
      const destino = (d && d.url) ? d.url : caixaRegras;
      if (w) w.location = destino; else window.open(destino, '_blank', 'noopener');
    } catch {
      if (w) { try { w.location = caixaRegras; } catch { /* ignora */ } }
    } finally { setVerifRegras(false); }
  };

  // Anexo manual da matrícula (último caso): mesmo /api/upload-anexo da tela de análise —
  // valida assinatura real do arquivo no servidor e o documento vira cache do lote (a
  // análise documental passa a ler ele; anti-poisoning: doc da equipe não é sobrescrito).
  const anexarMatricula = async (file) => {
    if (!file || !imovel?.id) return;
    // Formato: o servidor decide pelos BYTES (foto, PDF, Word, texto — api/_tipo-arquivo.js, 02/10).
    if (file.size > 20 * 1024 * 1024) { setMatModal(m => ({ ...(m || {}), erro: 'Arquivo acima de 20 MB.' })); return; }
    setEnviandoMatricula(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('imovel_id', imovel.id);
      fd.append('tipo', 'matricula');
      if (imovel.dataLeilao) fd.append('data_leilao', String(imovel.dataLeilao).slice(0, 10));
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/upload-anexo', {
        method: 'POST',
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
        body: fd,
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Falha no envio');
      setAnexosDocs(prev => [{ id: d.anexo_id, tipo: 'matricula', nome: file.name, url: d.url_publica },
        ...(Array.isArray(prev) ? prev.filter(x => x.tipo !== 'matricula') : [])]);
      setMatModal(m => ({ ...(m || {}), anexada: true, erro: null }));
      setMatAviso(false);
    } catch (err) {
      setMatModal(m => ({ ...(m || {}), erro: err.message || 'Erro ao enviar o documento.' }));
    } finally { setEnviandoMatricula(false); }
  };
  // Página do imóvel no leiloeiro (passo 1 da orientação do modal).
  const paginaLeiloeiroUrl = (ehUrl(imovel.urlLote) ? imovel.urlLote : null)
    || (((imovel.fonte === 'CEF' || /caixa/i.test(imovel.fonte || '')) && String(imovel.fonteId || '').replace(/\D/g, ''))
      ? `https://venda-imoveis.caixa.gov.br/sistema/detalhe-imovel.asp?hdnimovel=${String(imovel.fonteId || '').replace(/\D/g, '')}` : null);
  // Venda direta/venda online → "Regras de venda online"; leilão → "Edital". As duas
  // modalidades usam o MESMO documento padrão da Caixa (caixaRegrasVendaUrl — o PDF
  // literalmente se chama "Regras da Venda Online" e vale para as duas); só o RÓTULO de
  // exibição do badge/modalidade diverge entre elas (ver MODAL_LABEL). MAS só rotulamos
  // como o documento quando o link é um ARQUIVO de verdade. Quando é apenas a
  // página do anúncio no portal (detalhe-imovel.asp = mesmo destino do url_lote),
  // o botão na prática abre o site do leiloeiro → rótulo honesto "Acessar leiloeiro".
  const isVendaDireta = /^venda_(direta|online)$/.test(imovel.modalidade || '');
  // Venda direta da Caixa: o ARQUIVO de regras é o PDF padrão da Caixa (o link
  // azul "?" do portal). Preferimos ele — é o documento de fato, não a página.
  const caixaRegras = isVendaDireta ? caixaRegrasVendaUrl({ fonte: imovel.fonte }) : null;
  const docRegrasRaw = isVendaDireta ? imovel.linkRegrasVenda : imovel.linkEdital;
  // Descarta o "edital" que na verdade é a MATRÍCULA (CEF grava link_edital = matrícula
  // em licitação/leilão) — senão o botão "Edital" abriria a matrícula.
  const ehMesmaMatricula = (v) => !!(v && matriculaUrl && v === matriculaUrl);
  const docRegras = ehMesmaMatricula(docRegrasRaw) ? null : docRegrasRaw;
  // Edital REAL a partir dos anexos, quando o link_edital não é um ARQUIVO (é a página do
  // lote — padrão da maioria dos leiloeiros: a auditoria mostrou link_edital = url_lote em
  // ~100% de SUPERBID/GRUPOLANCE/BIASI/SOLD/VIP…). Prioriza o PDF capturado no nosso Storage.
  const editalDeAnexo = (!isVendaDireta && !ehDocArquivo(docRegras)) ? (
    (Array.isArray(anexosDocs) ? anexosDocs : []).find(a => /edital/i.test(`${a.tipo || ''} ${a.nome || ''}`) && ehDocArquivo(a.url) && !ehMesmaMatricula(a.url))?.url
    || (Array.isArray(imovel.anexos) ? imovel.anexos : []).find(a => /edital/i.test(`${a.tipo || ''} ${a.nome || ''}`) && ehDocArquivo(a.url) && !ehMesmaMatricula(a.url))?.url
    || null
  ) : null;
  // Documento OFICIAL (arquivo): venda direta = regras da Caixa (ou página de regras online);
  // leilão = edital-PDF (do link_edital OU dos anexos). Só então rotula "Regras"/"Edital";
  // caso contrário o botão é honesto "Acessar leiloeiro" (abre a página, não finge ser doc).
  const docOficial = caixaRegras
    || (isVendaDireta
        ? (ehRegrasDoc(docRegras, imovel.urlLote) ? docRegras : null)
        : (ehDocArquivo(docRegras) ? docRegras : editalDeAnexo));
  const regrasEhDocReal = !!docOficial;
  const regrasEditalUrl = docOficial
    || ((ehUrl(docRegras) && !ehMesmaMatricula(docRegras)) ? docRegras
        : (ehUrl(imovel.urlLote) && imovel.urlLote !== matriculaUrl ? imovel.urlLote : null));
  // Link genérico (achado 22/09): o botão levava ao CATÁLOGO do leiloeiro, não ao lote —
  // rótulo tem que dizer isso, senão o cliente lê "Acessar leiloeiro" como se fosse a
  // página deste imóvel específico.
  const linkLeiloeiroGenerico = !regrasEhDocReal && ehUrlGenerica(regrasEditalUrl);
  const regrasEditalLabel = regrasEhDocReal
    ? (isVendaDireta ? 'Regras de venda online' : 'Edital')
    : (linkLeiloeiroGenerico ? 'Ver site do leiloeiro' : 'Acessar leiloeiro');
  const temNumerosRef = !!(imovel.numeroEdital || imovel.numeroMatricula || imovel.numeroProcesso);
  // SEM REPETIÇÃO (pedido do dono: "todos os anexos que o leiloeiro disponibiliza devem constar,
  // mas apenas 1x"). Mantém TODOS os anexos (inclusive proposta/parcelamento etc.), mas: (1) dedup
  // por NOME dentro de cada lista; (2) a lista do leiloeiro não repete o que já saiu como OFICIAL
  // (matrícula/edital) nem o que já está em "Documentos do lote" (capturado no nosso Storage).
  const chaveNome = (a) => String(a?.nome || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const dedupDocs = (arr) => { const seen = new Set(); const out = []; for (const a of arr) { const k = chaveNome(a) || a.url; if (seen.has(k)) continue; seen.add(k); out.push(a); } return out; };
  const urlsOficiais = new Set([matriculaUrl, matriculaAnexo?.url, regrasEditalUrl].filter(Boolean));
  // Documentos capturados no nosso Storage (PDF de alta qualidade) — a fonte mais confiável; vêm primeiro.
  const anexosCapturados = dedupDocs((Array.isArray(anexosDocs) ? anexosDocs : [])
    .filter(a => a && a.url && !urlsOficiais.has(a.url)));
  const chavesCap = new Set(anexosCapturados.flatMap(a => [chaveNome(a), a.url]).filter(Boolean));
  // Anexos vasculhados na página do leiloeiro: só o que NÃO é oficial e NÃO repete um documento
  // já capturado (por nome ou url) — assim cada anexo aparece 1× só. Achado do QA de 21/09:
  // faltava `ehDocArquivo()` aqui — a mesma checagem central que já distingue arquivo real de
  // página de listagem em todo o resto do arquivo. Sem ela, um scraper mais antigo podia
  // renderizar uma página do site do leiloeiro (não um documento) como se fosse anexo clicável.
  const anexosLeiloeiro = dedupDocs((Array.isArray(imovel.anexos) ? imovel.anexos : [])
    .filter(a => a && a.url && ehDocArquivo(a.url) && !urlsOficiais.has(a.url)
      && !(chaveNome(a) && chavesCap.has(chaveNome(a))) && !chavesCap.has(a.url)));
  const temCardDocumentos = !!matriculaHref || !!regrasEditalUrl || temNumerosRef || anexosLeiloeiro.length > 0 || anexosCapturados.length > 0;
  const TIPO_DOC_LABEL = { matricula: 'Matrícula', edital: 'Edital', regras: 'Regras de venda', regras_venda: 'Regras de venda', laudo: 'Laudo de avaliação', outro: 'Documento', anexo: 'Anexo' };

  // Localização no Google: Street View por coordenadas (quando geocodificado) ou
  // busca pelo endereço. Sem chave de API — usa as URLs públicas do Google Maps.
  const _lat = imovel.latitude ?? imovel.lat;
  const _lng = imovel.longitude ?? imovel.lng;
  const temCoord = _lat != null && _lng != null && !(Number(_lat) === 0 && Number(_lng) === 0);
  const enderecoCompleto = [imovel.endereco, imovel.bairro, imovel.cidade, imovel.estado, 'Brasil'].filter(Boolean).join(', ');
  const temLocal = temCoord || !!(imovel.endereco || imovel.cidade);
  // Endereço completo (rua + número) é mais preciso que a coordenada geocodificada
  // (que costuma cair no centro do bairro/cidade). Quando há endereço, priorizamos.
  const temEnderecoPreciso = !!(imovel.endereco && /\d/.test(imovel.endereco));
  const qEndereco = encodeURIComponent(enderecoCompleto);
  // PRECISÃO da localização: coordenada exata (endereço/rua) vs aproximada
  // (bairro/cidade = centro da região). 95% do acervo é aproximado — não podemos
  // apontar Street View no lote, então nesse caso caímos na BUSCA por endereço.
  const nivelGeo = imovel.geocodNivel || imovel.geocod_nivel;
  // 09/11: o selo e o Street View descrevem ONDE ESTÁ O PINO. Antes, endereço com qualquer dígito valia "exata" — o
  // lote da Teles & Lima em Feira de Santana tinha endereço "aL [��, 5" e pino no centro da cidade, e a tela dizia
  // "Localização exata (endereço)" e abria o Street View no centro. O endereço só decide quando não há nível gravado.
  const localPrecisa = nivelGeo === 'endereco' || nivelGeo === 'rua' || (!nivelGeo && temEnderecoPreciso);
  const nivelTxt = { endereco: 'endereço exato', rua: 'rua', bairro: 'bairro', cidade: 'cidade/município' }[nivelGeo];
  // STREET VIEW só faz sentido com coordenada PRECISA; no aproximado o pano cairia
  // numa rua qualquer do bairro → usamos a busca pelo endereço (mais honesto).
  // Usamos cbll (ancora no panorama MAIS PRÓXIMO da coordenada) + cbp com PITCH
  // NIVELADO no horizonte — o `map_action=pano&viewpoint=` deixava o Google
  // escolher uma orientação arbitrária (olhando pro céu/parede) e dava tela preta.
  const streetViewUrl = (temCoord && localPrecisa)
    ? `https://www.google.com/maps?q=&layer=c&cbll=${_lat},${_lng}&cbp=11,0,0,0,0`
    : `https://www.google.com/maps/search/?api=1&query=${qEndereco}`;
  // Google Maps: coordenada só quando precisa; caso contrário busca pelo texto do
  // endereço (o Google mostra a região sem fingir um pino exato no lugar errado).
  const mapaUrl = (temCoord && localPrecisa)
    ? `https://www.google.com/maps/search/?api=1&query=${_lat},${_lng}`
    : `https://www.google.com/maps/search/?api=1&query=${qEndereco}`;

  // ÁREA: o leiloeiro informa, o documento ajusta (20/10, pedido do dono). Depois que qualquer
  // relatório leu a matrícula, a área dela (doc_fatos, ou a ficha jurídica do documental) passa
  // a ser a exibida; antes disso, a do anúncio. O Resumo continua mostrando as duas quando
  // divergem mais de 10%.
  const areaDocumento = Number(imovel.docFatos?.matricula?.areaPrivativaM2) || Number(imovel.fichaJuridica?.areaPrivativaM2) || 0;
  const areaVigente = areaDocumento || (Number(imovel.areaM2) > 0 ? Number(imovel.areaM2) : 0);

  return (
    <div className="detalhe-page" style={{ background: '#f8fafc', minHeight: '100vh', paddingBottom: 80 }}>

      {/* Breadcrumb */}
      <div style={{ background: '#111111', padding: '12px 20px' }}>
        <div style={{ maxWidth: 1100, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* No celular esta barra tem três itens disputando ~350 px, e quem cedia era o
              "Voltar à busca": sem `nowrap` + `flexShrink: 0` ele quebrava em TRÊS linhas
              ("Voltar" / "à" / "busca") e empurrava a barra inteira para baixo. Quem tem de
              ceder é o título do imóvel, que já tem reticências para isso — por isso ele passa
              a `minWidth: 0` (sem isso um flex item não encolhe abaixo do conteúdo) e perde o
              `maxWidth` fixo de 300 px, que numa tela de 390 não sobrava mesmo. (14/08) */}
          <button onClick={voltarABusca} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', fontSize: 13, fontWeight: 600, padding: 0, whiteSpace: 'nowrap', flexShrink: 0 }}>
            <ArrowLeft size={15} /> Voltar à busca
          </button>
          <span style={{ color: '#334155', fontSize: 13, flexShrink: 0 }}>/</span>
          <span style={{ color: '#64748b', fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flexShrink: 1 }}>{imovel.titulo || 'Imóvel'}</span>
          <button onClick={compartilhar} title="Compartilhar este imóvel"
            style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, background: compartilhado ? '#16a34a' : 'rgba(255,255,255,0.10)', border: '1px solid rgba(255,255,255,0.18)', color: compartilhado ? '#fff' : '#e2e8f0', cursor: 'pointer', fontSize: 12.5, fontWeight: 700, padding: '6px 12px', borderRadius: 8, whiteSpace: 'nowrap', flexShrink: 0 }}>
            {compartilhado ? <><Check size={14} /> Link copiado</> : <><Share2 size={14} /> Compartilhar</>}
          </button>
        </div>
      </div>

      <div style={{ maxWidth: 1100, margin: '0 auto', padding: '28px 20px 0' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px', gap: 24, alignItems: 'start' }} className="detalhe-grid">

          {/* Coluna esquerda */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

            {/* Foto + badges */}
            <div style={{ borderRadius: 16, overflow: 'hidden', position: 'relative', background: '#111111', minHeight: 260 }}>
              {imgDetalheSrc ? (
                <img referrerPolicy="no-referrer" src={imgDetalheSrc} alt={imovel.titulo} onError={() => setImgIdx(i => i + 1)}
                  style={{ width: '100%', height: 320, objectFit: 'cover', display: 'block' }} />
              ) : (
                <div style={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 8, color: '#475569' }}>
                  <Home size={48} color="#334155" />
                  <span style={{ fontSize: 13 }}>Sem foto disponível</span>
                </div>
              )}
              <div style={{ position: 'absolute', top: 16, left: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {imovel.tipo && <span style={{ background: '#111111', color: 'white', fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 20 }}>{TIPO_LABEL[imovel.tipo] || imovel.tipo}</span>}
                {imovel.modalidade && <span style={{ background: '#084BA6', color: 'white', fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 20 }}>{modalidadeLabelDetalhado(imovel.modalidade, imovel.descricao)}</span>}
              </div>
              {desc > 0 && (
                <div style={{ position: 'absolute', top: 16, right: 16, background: descBg, color: descColor, fontWeight: 900, fontSize: 18, padding: '6px 12px', borderRadius: 10, lineHeight: 1 }}>
                  -{descLabel}%
                </div>
              )}
              {galeria && (
                <div style={{ position: 'absolute', bottom: 12, right: 12, background: 'rgba(17,17,17,0.75)', color: 'white', fontSize: 11.5, fontWeight: 700, padding: '4px 10px', borderRadius: 20 }}>
                  {fotoAtivaIdx + 1} / {galeria.length}
                </div>
              )}
            </div>

            {/* Galeria: miniaturas — só aparece quando a fonte trouxe mais de 1 foto (17/09,
                pedido do dono: "precisamos de todas as fotos fornecidas pelo leiloeiro").
                Hoje só o LJUD popula `imovel.fotos`; nas demais fontes este bloco não renderiza
                nada e a ficha fica idêntica a antes. */}
            {galeria && (
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                {galeria.map((url, i) => (
                  <button key={url + i} type="button" onClick={() => { setFotoAtivaIdx(i); setImgIdx(0); }}
                    style={{
                      flexShrink: 0, width: 72, height: 56, borderRadius: 8, overflow: 'hidden', padding: 0, cursor: 'pointer',
                      border: i === fotoAtivaIdx ? '2px solid #0D63DB' : '2px solid transparent',
                      opacity: i === fotoAtivaIdx ? 1 : 0.7, background: '#f1f5f9',
                    }}>
                    <img referrerPolicy="no-referrer" src={fotoReduzidaSePesada(url, 240) || url} alt={`Foto ${i + 1}`} loading="lazy"
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                      onError={e => {
                        // miniatura reduzida falhou → tenta o original antes de esconder
                        if (!e.currentTarget.dataset.orig && e.currentTarget.getAttribute('src') !== url) { e.currentTarget.dataset.orig = '1'; e.currentTarget.src = url; }
                        else e.currentTarget.style.visibility = 'hidden';
                      }} />
                  </button>
                ))}
              </div>
            )}

            {/* Título e localização */}
            <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px' }}>
              {/* 05/12: lote com vários imóveis. O Freitas 8177/5 (casa + escritório, R$ 4 mi) aparecia como
                  "Casa · 530 m²" — o lance do conjunto lido como preço da casa. O selo vem ANTES do título. */}
              {imovel.qtdImoveis > 1 && (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 12, padding: '10px 12px', borderRadius: 10,
                  background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: 13, lineHeight: 1.45 }}>
                  <strong style={{ whiteSpace: 'nowrap' }}>⚠ Lote com {imovel.qtdImoveis} imóveis</strong>
                  <span>O lance mínimo é pelo conjunto. Veja na descrição o que é cada imóvel, a área e a matrícula de cada um. O relatório automático avalia um imóvel por vez; para este lote, fale com a equipe.</span>
                </div>
              )}
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                <h1 style={{ fontSize: 'clamp(16px, 3vw, 22px)', fontWeight: 800, color: '#111111', margin: '0 0 12px', lineHeight: 1.3 }}>
                  {imovel.titulo || 'Imóvel em leilão'}
                </h1>
                <FavoritoBotao tipo="imovel" itemId={imovel.id} />
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, color: '#64748b', fontSize: 14 }}>
                {(imovel.endereco || imovel.cidade) && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <MapPin size={14} color="#0D63DB" />
                    {[imovel.endereco, imovel.bairro, imovel.cidade, imovel.estado].filter(Boolean).join(', ')}
                  </span>
                )}
                {/* Lote com vários imóveis: a área gravada é a de UM deles (o parser pega a primeira) — mostrá-la
                    ao lado do lance do conjunto é a leitura errada que o selo acima desfaz. */}
                {areaVigente > 0 && !(imovel.qtdImoveis > 1) && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Building2 size={14} color="#8b5cf6" /> {fmtArea(areaVigente)}
                  </span>
                )}
                {imovel.leiloeiro && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Tag size={14} color="#0891b2" /> {imovel.leiloeiro}
                  </span>
                )}
                {imovel.ocupacao && (() => {
                  const desocup = /desocupad/i.test(imovel.ocupacao);
                  return (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, padding: '2px 10px', borderRadius: 999,
                      background: desocup ? '#f0fdf4' : '#fffbeb', color: desocup ? '#15803d' : '#b45309', border: `1px solid ${desocup ? '#bbf7d0' : '#fde68a'}` }}>
                      {desocup ? '✓' : '⚠'} {imovel.ocupacao}
                    </span>
                  );
                })()}
              </div>
              {/* Localização: mapa embutido + botões para abrir no Google */}
              {temLocal && (
                <div style={{ marginTop: 16 }}>
                  {temCoord && <MiniMapa key={imovel.pontosProximos ? 'm-com-pontos' : 'm-so-imovel'} lat={Number(_lat)} lng={Number(_lng)} pontos={imovel.pontosProximos} nivel={nivelGeo} />}
                  {/* Selo de precisão, honesto sobre coordenada exata vs aproximada */}
                  {temCoord && (
                    <div style={{ marginTop: 8, display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 600, padding: '4px 10px', borderRadius: 8,
                      background: localPrecisa ? '#f0fdf4' : '#fffbeb', color: localPrecisa ? '#15803d' : '#b45309', border: `1px solid ${localPrecisa ? '#bbf7d0' : '#fde68a'}` }}>
                      <MapPin size={12} />
                      {localPrecisa
                        ? 'Localização exata (endereço)'
                        : `Localização aproximada${nivelTxt ? `, nível ${nivelTxt}` : ''}: o círculo mostra a região, não o lote exato`}
                    </div>
                  )}
                  {/* Legenda dos pontos próximos (atratividade) */}
                  {temCoord && imovel.pontosProximos && Object.keys(imovel.pontosProximos).length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                      {Object.entries(CATS_PROX).filter(([k]) => imovel.pontosProximos[k]).map(([k]) => {
                        const p = imovel.pontosProximos[k], c = CATS_PROX[k];
                        return (
                          <span key={k} title={p.nome || c.label}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: '#334155', background: '#f8fafc', border: `1px solid ${c.cor}33`, borderLeft: `3px solid ${c.cor}`, borderRadius: 8, padding: '4px 10px' }}>
                            {c.emoji} {c.label} <strong style={{ color: c.cor }}>{fmtDist(distPonto(imovel.latitude, imovel.longitude, p))}</strong>
                          </span>
                        );
                      })}
                    </div>
                  )}
                  {/* A DISTÂNCIA PRECISA PRECISA DIZER DE ONDE (17/08). Desde hoje lotes de nível
                      `bairro` também exibem proximidades (calculadas pelo extrato local do OSM,
                      que antes só atendia `endereco`). O chip mostra "Escola 420 m" — número
                      exato a partir de uma origem que NÃO é o lote. O selo logo acima já avisa
                      que a localização é aproximada; esta linha liga uma coisa à outra, para o
                      número não ser lido como medido da porta do imóvel. */}
                  {temCoord && !localPrecisa && imovel.pontosProximos && Object.keys(imovel.pontosProximos).length > 0 && (
                    <div style={{ marginTop: 6, fontSize: 11, color: '#94a3b8' }}>
                      Distâncias medidas a partir do centro da região indicada acima, não do lote.
                    </div>
                  )}
                  {/* Estados explícitos dos pontos próximos (nunca mais "gira p/ sempre") */}
                  {temCoord && proxStatus === 'loading' && (
                    <div style={{ marginTop: 10, fontSize: 12, color: '#64748b', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Clock size={13} /> Buscando pontos de interesse próximos…
                    </div>
                  )}
                  {temCoord && proxStatus === 'empty' && (
                    <div style={{ marginTop: 10, fontSize: 12, color: '#94a3b8' }}>
                      Nenhum ponto de interesse mapeado nas proximidades.
                    </div>
                  )}
                  {temCoord && proxStatus === 'na' && (
                    <div style={{ marginTop: 10, fontSize: 12, color: '#64748b' }}>
                      Localização aproximada (centro da cidade) — proximidades não calculadas para este lote.
                    </div>
                  )}
                  {temCoord && proxStatus === 'error' && (
                    <div style={{ marginTop: 10, fontSize: 12, color: '#b45309', display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      Não foi possível carregar os pontos próximos agora.
                      <button onClick={() => setProxTry(t => t + 1)}
                        style={{ background: '#fff7ed', border: '1px solid #fed7aa', color: '#c2410c', borderRadius: 8, padding: '3px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                        Tentar novamente
                      </button>
                    </div>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
                    <a href={streetViewUrl} target="_blank" rel="noopener noreferrer"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '9px 14px', background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 10, color: '#4338ca', fontWeight: 700, fontSize: 13, textDecoration: 'none' }}>
                      👁️ Street View
                    </a>
                    <a href={mapaUrl} target="_blank" rel="noopener noreferrer"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '9px 14px', background: '#ecfeff', border: '1px solid #a5f3fc', borderRadius: 10, color: '#0e7490', fontWeight: 700, fontSize: 13, textDecoration: 'none' }}>
                      <MapPin size={14} /> Abrir no Google Maps
                    </a>
                    {!temCoord && (
                      <span style={{ fontSize: 11, color: '#94a3b8', alignSelf: 'center' }}>
                        Localização aproximada pelo endereço
                      </span>
                    )}
                  </div>
                </div>
              )}
              {(imovel.scoreFinanceiro !== null || imovel.scoreJuridico !== null) && (
                <div style={{ marginTop: 16, paddingTop: 16, borderTop: '1px solid #f1f5f9' }}>
                  <ScoreRisco scoreFinanceiro={imovel.scoreFinanceiro} scoreJuridico={imovel.scoreJuridico} size="md" />
                </div>
              )}
            </div>

            {/* Valores */}
            <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px' }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Banknote size={18} color="#0D63DB" /> Valores
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 16 }}>
                {(() => {
                  // DUAS PRAÇAS: as fontes divergem em qual coluna guarda a 1ª/2ª (judicial x CEF).
                  // Ordenamos por VALOR — 1ª praça = maior; 2ª praça = menor (mais descontada) — e
                  // pareamos cada valor com a SUA data, para o rótulo ficar sempre correto.
                  const vMin = Number(imovel.valorMinimo) || 0;
                  const vMin2 = Number(imovel.valorMinimo2) || 0;
                  const temDuas = vMin > 0 && vMin2 > 0 && vMin !== vMin2;
                  if (!temDuas) {
                    return (
                      <div style={{ background: '#f8fafc', borderRadius: 12, padding: '16px' }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Lance mínimo</div>
                        <div style={{ fontSize: 22, fontWeight: 900, color: '#111111' }}>{fmtBRL(imovel.valorMinimo)}</div>
                        {imovel.dataLeilao && !dataResidualDeVenda(imovel.dataLeilao, imovel.modalidade) && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>a partir de {fmtData(imovel.dataLeilao, imovel.modalidade)}</div>}
                        {/* 31/10 (dono): Superbid "Tomada de preço" — piso que o vendedor informou à plataforma
                            e o site não mostra. Referência, não garantia: o vendedor analisa cada proposta. */}
                        {imovel.valorPisoProposta > 0 && imovel.valorPisoProposta < vMin && (
                          <div style={{ marginTop: 10, padding: '8px 10px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8 }}>
                            <div style={{ fontSize: 13, color: '#1e3a8a', fontWeight: 800 }}>
                              Aceita proposta · piso informado pelo vendedor à plataforma: {fmtBRL(imovel.valorPisoProposta)} (−{Math.round(100 * (1 - imovel.valorPisoProposta / vMin))}%)
                            </div>
                            <div style={{ fontSize: 11.5, color: '#475569', marginTop: 2 }}>
                              O site do leiloeiro mostra só o preço de venda. Propostas são analisadas pelo vendedor, sem garantia de aceite, e são vinculativas.
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  }
                  const pares = [
                    { valor: vMin, data: imovel.dataLeilao },
                    { valor: vMin2, data: imovel.dataLeilao2 },
                  ].sort((a, b) => b.valor - a.valor);
                  const p1 = pares[0], p2 = pares[1];
                  return (
                    <>
                      <div style={{ background: '#f8fafc', borderRadius: 12, padding: '16px' }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Lance mínimo (1ª praça)</div>
                        <div style={{ fontSize: 22, fontWeight: 900, color: '#111111' }}>{fmtBRL(p1.valor)}</div>
                        {p1.data && !dataResidualDeVenda(p1.data, imovel.modalidade) && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>a partir de {fmtData(p1.data, imovel.modalidade)}</div>}
                      </div>
                      <div style={{ background: '#dcfce7', borderRadius: 12, padding: '16px' }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#15803d', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Lance mínimo (2ª praça)</div>
                        <div style={{ fontSize: 22, fontWeight: 900, color: '#15803d' }}>{fmtBRL(p2.valor)}</div>
                        <div style={{ fontSize: 11, color: '#15803d', marginTop: 4 }}>
                          {imovel.valorAvaliacao > 0 && `${Math.round((1 - p2.valor / imovel.valorAvaliacao) * 100)}% abaixo da avaliação`}
                          {p2.data && ` · ${fmtData(p2.data, imovel.modalidade)}`}
                        </div>
                      </div>
                    </>
                  );
                })()}
                {/* `> 0`, não truthy: `valor_avaliacao` é `numeric` e o PostgREST serializa SEM
                    aspas, então chega o NÚMERO 0 — falsy para o `&&` e mesmo assim renderizável
                    pelo React, que imprime o dígito solto no meio do grid. São 4.456 lotes
                    ativos com avaliação 0, e quem vê é o cliente LOGADO (o visitante cai no
                    ImovelGate, que já usa o guard certo). A linha 7 acima já fazia `> 0`: era
                    omissão, não convenção. */}
                {imovel.valorAvaliacao > 0 && (
                  <div style={{ background: '#f8fafc', borderRadius: 12, padding: '16px' }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Avaliação</div>
                    <div style={{ fontSize: 22, fontWeight: 900, color: '#64748b' }}>{fmtBRL(imovel.valorAvaliacao)}</div>
                  </div>
                )}
                {/* `> 0` porque `economia` é `avaliacao - minimo`, e os dois outros desfechos
                    são piores que não mostrar nada: 0 (3.621 lotes) imprime o dígito solto, e
                    NEGATIVO (2.283 lotes) estampa "ECONOMIA POTENCIAL R$ -7.431.739,10" dentro
                    da caixa VERDE — o sinal visual de vantagem anunciando prejuízo. Lance acima
                    da avaliação existe e é informação legítima; só não é economia. */}
                {economia > 0 && (
                  <div style={{ background: '#dcfce7', borderRadius: 12, padding: '16px' }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#15803d', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Economia potencial</div>
                    <div style={{ fontSize: 22, fontWeight: 900, color: '#15803d' }}>{fmtBRL(economia)}</div>
                  </div>
                )}
                {precoM2 && (
                  <div style={{ background: '#f8fafc', borderRadius: 12, padding: '16px' }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 6 }}>Preço por m²</div>
                    <div style={{ fontSize: 22, fontWeight: 900, color: '#111111' }}>{fmtBRL(precoM2)}</div>
                  </div>
                )}
              </div>
              {imovel.pagamento?.filter(Boolean).length > 0 && (
                <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 12, color: '#64748b', fontWeight: 600 }}>Pagamento:</span>
                  {imovel.pagamento.filter(Boolean).map(p => (
                    <span key={p} style={{ fontSize: 12, background: '#f1f5f9', color: '#475569', padding: '3px 10px', borderRadius: 20, fontWeight: 600 }}>{p}</span>
                  ))}
                </div>
              )}
            </div>

            {/* Ficha técnica, CEF vem da página oficial; demais lotes (judicial/
                extrajudicial) vêm da matrícula lida no laudo documental. */}
            <FichaTecnicaCEF ficha={imovel.fichaCef} />

            {/* Análise jurídica (raio-X): aparece após o laudo documental. Sem plano pago, vira o teaser do card
                "Leiloeiro, edital e matrícula" logo abaixo (contagens, sem detalhe). */}
            {verLeiloeiro && <AnaliseJuridicaCard fj={imovel.fichaJuridica} />}

            {/* Simulação rápida, estimativa pela avaliação do leilão (NÃO é a mercadológica) */}
            {imovel.valorMinimo > 0 && imovel.valorAvaliacao > 0 && (() => {
              // A simulação sai sobre a praça MAIS DESCONTADA ainda disponível, não sobre a mais
              // próxima no tempo (regra do dono, 07/08 — foi o que ele viu errado na apresentação).
              // Num lote com 2ª praça futura mais barata, projetar pela 1ª mostrava margem negativa
              // onde havia negócio: no acervo, −6,1% de desconto médio pela 1ª contra +23,5% pela 2ª.
              const praca = pracaMaisDescontada(imovel);
              const lance = praca.valor || imovel.valorMinimo;
              // A régua de custo é UMA só e mora em src/lib/rentabilidade.js. Esta linha usava
              // 9,5% enquanto o relatório usava 10% (5% de comissão + 5% de ITBI/registro):
              // duas contas do mesmo custo na mesma jornada, e o relatório é a autoridade.
              const custosAquisicao = lance * (CUSTO_AQUISICAO_PCT / 100);
              const revendaRef = imovel.valorAvaliacao;
              const comissaoVenda = revendaRef * 0.05;
              const lucro = revendaRef - lance - custosAquisicao - comissaoVenda;
              const margem = (lance + custosAquisicao) > 0 ? (lucro / (lance + custosAquisicao)) * 100 : 0;
              const linha = (rot, val, cor) => (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, padding: '6px 0', fontSize: 13, borderBottom: '1px dashed #f1f5f9' }}>
                  <span style={{ color: '#64748b' }}>{rot}</span><span style={{ fontWeight: 700, color: cor || '#111', whiteSpace: 'nowrap' }}>{val}</span>
                </div>
              );
              return (
                <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px' }}>
                  <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <BarChart2 size={18} color="#0D63DB" /> Simulação rápida
                  </h2>
                  <p style={{ fontSize: 12, color: '#94a3b8', margin: '0 0 14px', lineHeight: 1.5 }}>
                    Estimativa com base no <strong>valor de avaliação do leilão</strong> e custos médios. A <strong>avaliação mercadológica real</strong> e a viabilidade financeira completa são feitas no <strong>relatório</strong>.
                  </p>
                  {linha(praca.qual === '2a_praca' ? 'Lance mínimo (2ª praça)' : 'Lance mínimo', fmtBRL(lance))}
                  {linha(`Custos de aquisição (est. ~${CUSTO_AQUISICAO_PCT}%)`, '− ' + fmtBRL(custosAquisicao), '#b45309')}
                  {linha('Revenda de referência (avaliação)', fmtBRL(revendaRef))}
                  {linha('Comissão de venda (5%)', '− ' + fmtBRL(comissaoVenda), '#b45309')}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, padding: '10px 0 0', fontSize: 15 }}>
                    <span style={{ fontWeight: 800, color: '#111' }}>Lucro estimado</span>
                    <span style={{ fontWeight: 900, color: lucro >= 0 ? '#15803d' : '#dc2626', whiteSpace: 'nowrap' }}>{fmtBRL(lucro)} <span style={{ fontSize: 12, fontWeight: 700 }}>({margem.toFixed(2)}%)</span></span>
                  </div>
                  <button onClick={() => nav('/calculadora', { state: { imovel } })}
                    style={{ marginTop: 14, display: 'inline-flex', alignItems: 'center', gap: 6, padding: '9px 16px', background: '#eff6ff', color: '#0D63DB', border: '1px solid #bfdbfe', borderRadius: 10, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                    <BarChart2 size={14} /> Simular na Calculadora
                  </button>
                </div>
              );
            })()}

            {/* ALUGUEL-ALVO (1% a.m.) — é ALVO, não previsão. Ver src/lib/rentabilidade.js. */}
            {(() => {
              const lance = pracaMaisDescontada(imovel).valor || imovel.valorMinimo;
              const alvo = aluguelAlvoMensal(lance);
              // Terreno e rural ficam de fora: a régua de 1% é de imóvel que se aluga pronto.
              if (!alvo || !TIPOS_LIQUIDOS.includes(String(imovel.tipo || '').toLowerCase())) return null;
              const investido = investidoTotal(lance);
              return (
                <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px' }}>
                  <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Banknote size={18} color="#0D63DB" /> Aluguel-alvo ({ALUGUEL_ALVO_PCT_MES}% a.m.)
                  </h2>
                  <p style={{ fontSize: 12, color: '#94a3b8', margin: '0 0 14px', lineHeight: 1.5 }}>
                    Quanto este lote <strong>precisaria</strong> render por mês para pagar {ALUGUEL_ALVO_PCT_MES}% sobre o valor investido.
                    Não é previsão de aluguel: o <strong>aluguel praticado na região</strong> sai no relatório mercadológico.
                  </p>
                  {/* A premissa vai em linha PRÓPRIA, não entre parênteses no rótulo: no
                      celular (e já em 560px) ela empurrava o valor e quebrava "R$ 198.593,92"
                      no meio. `nowrap` no número pelo mesmo motivo. */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, padding: '6px 0', fontSize: 13, borderBottom: '1px dashed #f1f5f9' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ color: '#64748b' }}>Investido</div>
                      <div style={{ color: '#94a3b8', fontSize: 11, lineHeight: 1.4 }}>{PREMISSAS_TEXTO}</div>
                    </div>
                    <span style={{ fontWeight: 700, color: '#111', whiteSpace: 'nowrap' }}>{fmtBRL(investido)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, padding: '10px 0 0', fontSize: 15 }}>
                    <span style={{ fontWeight: 800, color: '#111' }}>Aluguel-alvo</span>
                    <span style={{ fontWeight: 900, color: '#0D63DB', whiteSpace: 'nowrap' }}>{fmtBRL(alvo)}<span style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}> /mês</span></span>
                  </div>
                </div>
              );
            })()}

            {/* Data do leilão */}
            <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px' }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Calendar size={18} color="#0D63DB" /> Data do leilão
              </h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Clock size={16} color="#64748b" />
                <span style={{ fontSize: 15, fontWeight: 600, color: '#334155' }}>{fmtData(imovel.dataLeilao, imovel.modalidade)}{imovel.dataLeilao2 ? (imovel.valorMinimo2 ? ' (1ª praça)' : ' (início)') : ''}</span>
              </div>
              {/* A SEGUNDA data aparece SEMPRE que existir — antes exigia também um segundo
                  lance (`valorMinimo2 && dataLeilao2`), então numa janela de alienação, que tem
                  encerramento mas um preço só, o PRAZO ficava escondido. Era metade do problema
                  do lote gl_28450: a tela mostrava só 03/08 num leilão aberto até 03/11. */}
              {imovel.dataLeilao2 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                  <Clock size={16} color="#15803d" />
                  <span style={{ fontSize: 15, fontWeight: 600, color: '#15803d' }}>
                    {fmtData(imovel.dataLeilao2, imovel.modalidade)}
                    {imovel.valorMinimo2 ? ` (2ª praça · ${fmtBRL(imovel.valorMinimo2)})` : ' (encerramento — prazo para dar lance)'}
                  </span>
                </div>
              )}
              {imovel.devedorAte && imovel.devedorAte >= new Date().toISOString().slice(0, 10) && (
                <div style={{ fontSize: 12.5, color: '#92400e', marginTop: 10, lineHeight: 1.5, background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '8px 12px' }}>
                  ⚠️ Até {new Date(imovel.devedorAte + 'T12:00:00').toLocaleDateString('pt-BR')} o devedor ainda pode quitar a dívida, e aí o imóvel sai da venda. Uma proposta feita antes disso pode não seguir adiante.
                </div>
              )}
              {!imovel.dataLeilao && (
                <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 8, lineHeight: 1.5, background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 12px' }}>
                  ℹ️ {explicacaoData(imovel.modalidade)}
                </div>
              )}
            </div>

            {/* Descrição */}
            {imovel.descricao && (
              <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px' }}>
                <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FileText size={18} color="#0D63DB" /> Descrição
                </h2>
                <DescricaoOrganizada texto={imovel.descricao} formatar={formatarDescricaoImovel} tamanho={14} />
              </div>
            )}

            {/* Documentos — o edital e a matrícula do lote identificam o leiloeiro: só plano pago (21/10). */}
            {/* Teaser documental (25/10): o que a leitura achou, só em CONTAGEM — o detalhe e o link ficam no Pro. */}
            {!verLeiloeiro && (() => {
              const resumo = resumoDocumental(imovel.fichaJuridica, imovel.docFatos, imovel.ocupacao);
              return (
                <div style={{ background: 'white', borderRadius: 16, border: `1px solid ${resumo?.pontos ? '#fed7aa' : '#e2e8f0'}`, padding: '20px 24px', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                  <Lock size={20} color="#0D63DB" style={{ flexShrink: 0 }} />
                  <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                    <div style={{ fontSize: 15, fontWeight: 800, color: '#111111' }}>{ehLoteCaixa ? 'Edital, matrícula e jurídico' : 'Leiloeiro, edital e matrícula'}</div>
                    <div style={{ fontSize: 13, color: resumo?.pontos ? '#9a3412' : '#64748b', marginTop: 2, lineHeight: 1.5, fontWeight: resumo?.pontos ? 700 : 400 }}>{textoTeaserDocumental(resumo)}</div>
                    {!ehLoteCaixa && <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4, lineHeight: 1.5 }}>No Investidor Pro: quem é o leiloeiro, o link do lote, o edital, a matrícula e a análise jurídica.</div>}
                  </div>
                  <button onClick={() => irParaPro('card_documentos')} style={{ padding: '10px 16px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                    {resumo ? 'Ver os detalhes' : (ehLoteCaixa ? 'Desbloquear os documentos' : 'Desbloquear o leiloeiro')}
                  </button>
                </div>
              );
            })()}
            {verLeiloeiro && temCardDocumentos && (
              <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '24px' }}>
                <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 16px', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <FileText size={18} color="#0D63DB" /> Documentos
                </h2>

                {/* Números de referência */}
                {(imovel.numeroEdital || imovel.numeroMatricula || imovel.numeroProcesso) && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                    {imovel.numeroEdital && (
                      <div className="kv-linha" style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, flexWrap: 'wrap', minWidth: 0 }}>
                        <span className="kv-rot" style={{ color: '#94a3b8', minWidth: 110 }}>Nº Edital:</span>
                        <span style={{ fontWeight: 700, color: '#334155', background: '#eff6ff', padding: '2px 8px', borderRadius: 6 }}>{imovel.numeroEdital}</span>
                      </div>
                    )}
                    {imovel.numeroMatricula && (
                      <div className="kv-linha" style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, flexWrap: 'wrap', minWidth: 0 }}>
                        <span className="kv-rot" style={{ color: '#94a3b8', minWidth: 110 }}>Nº Matrícula:</span>
                        <span style={{ fontWeight: 700, color: '#334155', background: '#f0fdf4', padding: '2px 8px', borderRadius: 6 }}>{imovel.numeroMatricula}</span>
                      </div>
                    )}
                    {imovel.numeroProcesso && (
                      <div className="kv-linha" style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, flexWrap: 'wrap', minWidth: 0 }}>
                        <span className="kv-rot" style={{ color: '#94a3b8', minWidth: 110 }}>Nº Processo:</span>
                        <span style={{ fontWeight: 700, color: '#334155', background: '#faf5ff', padding: '2px 8px', borderRadius: 6 }}>{imovel.numeroProcesso}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Botões DIRETOS: Matrícula + Regras de venda online/Edital.
                    Montados na hora a partir dos dados, abrem direto o PDF/portal da
                    Caixa no navegador (sem captura/espera). */}
                {(matriculaHref || regrasEditalUrl) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    {matriculaHref && (
                      <a href={hrefDoc(matriculaHref)} target="_blank" rel="noopener noreferrer" onClick={verificarMatricula}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 16px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, color: '#15803d', fontWeight: 700, fontSize: 13, textDecoration: 'none', opacity: verifMatricula ? 0.7 : 1 }}>
                        <FileText size={15} /> {verifMatricula ? 'Verificando…' : 'Matrícula'}
                      </a>
                    )}
                    {regrasEditalUrl && (
                      <a href={hrefDoc(regrasEditalUrl)} target="_blank" rel="noopener noreferrer" onClick={verificarRegras}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '10px 16px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, color: '#c2410c', fontWeight: 700, fontSize: 13, textDecoration: 'none', opacity: verifRegras ? 0.7 : 1 }}>
                        {regrasEhDocReal ? <ScrollText size={15} /> : <ExternalLink size={15} />} {verifRegras ? 'Verificando…' : regrasEditalLabel}
                      </a>
                    )}
                    {linkLeiloeiroGenerico && (
                      <div style={{ flexBasis: '100%', fontSize: 11.5, color: '#94a3b8', lineHeight: 1.5 }}>
                        Este leiloeiro não publica um link direto para o lote — o botão abre o
                        catálogo geral do site, não a página específica deste imóvel.
                      </div>
                    )}
                    {regrasIndisponivel && (
                      <div onClick={() => setRegrasIndisponivel(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
                        <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 16, maxWidth: 420, width: '100%', padding: '22px 22px 18px', boxShadow: '0 24px 60px rgba(15,23,42,0.35)' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                            <ScrollText size={20} color="#c2410c" />
                            <div style={{ fontWeight: 800, fontSize: 16.5, color: '#1e293b' }}>Regras de venda indisponíveis</div>
                          </div>
                          <p style={{ fontSize: 13.5, color: '#334155', lineHeight: 1.6, margin: '0 0 16px' }}>
                            Verificamos agora e o documento padrão "Como comprar" da Caixa não está publicado no
                            endereço de sempre — <b>não é um problema do seu acesso</b>. Costuma voltar sozinho;
                            tente novamente em alguns minutos, ou consulte as regras diretamente no edital do imóvel.
                          </p>
                          <button onClick={() => setRegrasIndisponivel(false)} style={{ width: '100%', padding: '11px 0', background: '#c2410c', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>Entendi</button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Saída de socorro: o hotlink foi aberto SEM conferência (o servidor não
                    conseguiu checar na Caixa). Se o cliente caiu numa página de erro, a
                    explicação e o caminho do anexo já estão aqui — nunca só o erro. */}
                {matAviso && !matModal && (
                  <div style={{ marginTop: 10, padding: '10px 14px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, fontSize: 13, color: '#92400e', lineHeight: 1.55 }}>
                    A matrícula abriu em outra aba. <b>Apareceu uma página de erro em vez do documento?</b>{' '}
                    Então o leiloeiro ainda não publicou o arquivo — já acionamos nossa busca automática, e você
                    também pode{' '}
                    <button onClick={() => { setMatAviso(false); setMatModal({ verificado: false, busca: 'acionada' }); }}
                      style={{ background: 'none', border: 'none', padding: 0, color: '#b45309', fontWeight: 800, fontSize: 13, cursor: 'pointer', textDecoration: 'underline' }}>
                      baixar e anexar aqui
                    </button>.
                  </div>
                )}

                {/* Modal "matrícula indisponível": a mensagem diz O QUE houve (não é erro do
                    acesso), O QUE JÁ FIZEMOS (busca automática) e COMO RESOLVER AGORA
                    (baixar no leiloeiro e anexar) — pedido do dono em 21/08. */}
                {matModal && (
                  <div onClick={() => setMatModal(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
                    <div onClick={e => e.stopPropagation()} style={{ background: 'white', borderRadius: 16, maxWidth: 480, width: '100%', maxHeight: '90vh', overflowY: 'auto', padding: '22px 22px 18px', boxShadow: '0 24px 60px rgba(15,23,42,0.35)' }}>
                      {matModal.anexada ? (
                        <>
                          <div style={{ fontSize: 34, marginBottom: 8 }}>✅</div>
                          <div style={{ fontWeight: 800, fontSize: 17, color: '#166534', marginBottom: 8 }}>Matrícula anexada!</div>
                          <p style={{ fontSize: 13.5, color: '#334155', lineHeight: 1.6, margin: '0 0 16px' }}>
                            O documento já aparece nesta ficha e será usado nos seus relatórios de análise.
                            Obrigado — o arquivo também fica disponível para as suas próximas consultas a este imóvel.
                          </p>
                          <button onClick={() => setMatModal(null)} style={{ width: '100%', padding: '11px 0', background: '#15803d', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>Fechar</button>
                        </>
                      ) : (
                        <>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                            <FileText size={20} color="#b45309" />
                            <div style={{ fontWeight: 800, fontSize: 16.5, color: '#1e293b' }}>
                              {matModal.verificado ? 'Matrícula ainda não disponível' : 'Anexar a matrícula do imóvel'}
                            </div>
                          </div>
                          <p style={{ fontSize: 13.5, color: '#334155', lineHeight: 1.6, margin: '0 0 10px' }}>
                            {matModal.verificado
                              ? <>Verificamos agora e o leiloeiro ainda não publicou o arquivo da matrícula deste imóvel no endereço padrão — <b>não é um problema do seu acesso</b>. Isso é comum em imóveis recém-anunciados e em lotes de leilão judicial.</>
                              : <>Quando o leiloeiro ainda não publicou o arquivo no endereço padrão, o link abre uma página de erro — <b>não é um problema do seu acesso</b>. Você pode obter a matrícula direto na página do imóvel e anexá-la aqui.</>}
                          </p>
                          <p style={{ fontSize: 13, color: '#475569', lineHeight: 1.6, margin: '0 0 14px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '9px 12px' }}>
                            {/* Achado do QA de 21/09: a fila de 30min (`enfileirar`, verificar-doc.js) só existe
                                pra CEF — pra ~30 leiloeiros não-CEF `busca` vem null e esta mensagem prometia uma
                                busca que nunca foi acionada. Diferencia pelo mesmo `isCef` já usado no resto do arquivo. */}
                            {matModal.busca === 'esgotada'
                              ? <>Nossa busca automática já vasculhou a página do imóvel no site do leiloeiro e não localizou o arquivo — neste caso, só o próprio leiloeiro pode fornecê-lo.</>
                              : (imovel?.fonte === 'CEF' || imovel?.fonte === 'caixa')
                                ? <><b>O que já estamos fazendo:</b> acionamos a busca automática, que procura a matrícula dentro da própria página do imóvel. Se ela for localizada, o documento aparece nesta ficha em “Documentos do lote” (em geral, em até 30 minutos).</>
                                : <><b>O que já estamos fazendo:</b> este leiloeiro não tem busca automática de 30 minutos — nosso enriquecimento periódico revisita a página do lote e atualiza os documentos quando encontra algo novo, o que pode levar mais tempo. Enquanto isso, você pode anexar a matrícula manualmente abaixo.</>}
                          </p>
                          <div style={{ fontWeight: 800, fontSize: 13.5, color: '#1e293b', marginBottom: 8 }}>Como obter agora (leva ~2 minutos):</div>
                          <ol style={{ margin: '0 0 14px', paddingLeft: 20, fontSize: 13, color: '#334155', lineHeight: 1.7 }}>
                            <li>
                              {ehUrlGenerica(paginaLeiloeiroUrl)
                                ? <>Abra o site do leiloeiro e procure este lote pelo número do processo/edital{paginaLeiloeiroUrl && <> — <a href={paginaLeiloeiroUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>abrir site do leiloeiro</a></>} (este leiloeiro não publica link direto por lote).</>
                                : <>Abra a página do imóvel no site do leiloeiro{paginaLeiloeiroUrl && <> — <a href={paginaLeiloeiroUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>abrir página do imóvel</a></>}.</>}
                            </li>
                            <li>Procure a seção de documentos do lote — na Caixa, os links ficam próximos de “Baixar edital e anexos”.</li>
                            <li>Baixe o PDF da matrícula no seu computador ou celular.</li>
                            <li>Volte aqui e anexe o arquivo no botão abaixo — sua análise documental passa a usar o documento.</li>
                          </ol>
                          {matModal.erro && (
                            <div style={{ marginBottom: 10, padding: '8px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, color: '#b91c1c', fontSize: 13 }}>{matModal.erro}</div>
                          )}
                          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                            <label style={{ flex: 1, minWidth: 180, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '11px 16px', background: enviandoMatricula ? '#86efac' : '#15803d', color: 'white', borderRadius: 10, fontWeight: 800, fontSize: 13.5, cursor: enviandoMatricula ? 'default' : 'pointer' }}>
                              <Upload size={15} /> {enviandoMatricula ? 'Enviando…' : 'Anexar matrícula (PDF)'}
                              <input type="file" accept={ACEITA_DOCUMENTO} disabled={enviandoMatricula}
                                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; anexarMatricula(f); }} style={{ display: 'none' }} />
                            </label>
                            <button onClick={() => setMatModal(null)} style={{ padding: '11px 16px', background: '#f1f5f9', color: '#475569', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 13.5, cursor: 'pointer' }}>Agora não</button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Documentos CAPTURADOS por nós (edital/matrícula/laudo baixados do
                    leiloeiro e guardados no Storage — PDF assinado, alta qualidade).
                    Cobre leiloeiros de URL opaca (SUPERBID etc.), cujo edital/matrícula
                    entram como 'outro' — aqui abrem como arquivo, não como link do site. */}
                {anexosCapturados.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b', marginBottom: 8 }}>Documentos do lote</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {anexosCapturados.map((a, i) => (
                        <a key={`cap${i}`} href={hrefDoc(a.url)} target="_blank" rel="noopener noreferrer"
                          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, color: '#334155', fontSize: 13, textDecoration: 'none' }}>
                          <FileText size={14} color="#15803d" style={{ flexShrink: 0 }} />
                          <span style={{ flexShrink: 0, fontWeight: 700, fontSize: 11, color: '#15803d', background: '#dcfce7', padding: '1px 6px', borderRadius: 5 }}>{TIPO_DOC_LABEL[a.tipo] || 'Documento'}</span>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.nome || 'Documento'}</span>
                          <ExternalLink size={12} color="#94a3b8" style={{ marginLeft: 'auto', flexShrink: 0 }} />
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {/* Anexos do leiloeiro, documentos vasculhados na página do lote
                    (matrícula, edital, laudo, ônus, certidões…). Cada leiloeiro
                    guarda em lugar diferente; o servidor varre a página e lista aqui. */}
                {anexosLeiloeiro.length > 0 && (
                  <div style={{ marginTop: 14 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b', marginBottom: 8 }}>Documentos no leiloeiro</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {anexosLeiloeiro.map((a, i) => (
                        <a key={i} href={hrefDoc(a.url)} target="_blank" rel="noopener noreferrer"
                          style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, color: '#334155', fontSize: 13, textDecoration: 'none' }}>
                          <FileText size={14} color="#0D63DB" style={{ flexShrink: 0 }} />
                          <span style={{ flexShrink: 0, fontWeight: 700, fontSize: 11, color: '#0D63DB', background: '#eff6ff', padding: '1px 6px', borderRadius: 5 }}>{TIPO_DOC_LABEL[a.tipo] || 'Anexo'}</span>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.nome || 'Documento'}</span>
                          <ExternalLink size={12} color="#94a3b8" style={{ marginLeft: 'auto', flexShrink: 0 }} />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ── CONFIRMADO NA DOCUMENTAÇÃO ────────────────────────────────────────────
                Pedido do dono (06/08): "caso encontre nome de condomínio, despesas mensais,
                que também apareça na tela do imóvel — isso gera mais credibilidade ao
                visualizar a ficha". O que a leitura do edital/matrícula apurou fica aqui,
                fora do relatório: quem só está olhando o lote já vê que o documento foi
                lido, o que ele diz e de onde saiu. Só aparece com fato apurado — ficha sem
                leitura continua exatamente como era.
                Regra que não pode cair: DESPESA RECORRENTE (carrego) e DÉBITO EM ABERTO são
                blocos separados e rotulados. Misturar os dois faria a ficha prometer um
                custo mensal que na verdade é uma dívida a assumir. */}
            {verLeiloeiro && (() => {
              const df = imovel.docFatos;
              if (!df) return null;
              const idt = df.identidade || {}, cst = df.custos || {}, pag = df.pagamento || {}, mat = df.matricula || {};
              const n = (v) => (Number(v) > 0 ? Number(v) : 0);
              const pct = (v) => String(v).replace('.', ',');
              const identidade = [
                idt.nomeCondominio && ['Condomínio/empreendimento', idt.nomeCondominio],
                idt.logradouro && ['Endereço na documentação', [idt.logradouro, idt.bairro].filter(Boolean).join(', ')],
                n(mat.areaPrivativaM2) && ['Área privativa (matrícula)', fmtArea(mat.areaPrivativaM2)],
                n(mat.areaTerrenoM2) && ['Área do terreno (matrícula)', fmtArea(mat.areaTerrenoM2)],
                mat.numeroMatricula && ['Nº da matrícula', mat.numeroMatricula],
              ].filter(Boolean);
              const mensais = [
                n(cst.condominioMensal) && ['Condomínio', `${fmtBRL(cst.condominioMensal)}/mês`],
                n(cst.iptuMensal) ? ['IPTU', `${fmtBRL(cst.iptuMensal)}/mês`]
                  : (n(cst.iptuAnual) && ['IPTU', `${fmtBRL(cst.iptuAnual)}/ano`]),
              ].filter(Boolean);
              const arremate = [
                n(pag.comissaoPct) && ['Comissão do leiloeiro', `${pct(pag.comissaoPct)}%`],
                n(cst.taxaAdmPct) && ['Taxa administrativa', `${pct(cst.taxaAdmPct)}%`],
                n(cst.despesasAdm) && ['Despesas administrativas', fmtBRL(cst.despesasAdm)],
                n(pag.parcelas) && ['Parcelamento previsto', `até ${pag.parcelas}x`],
                n(pag.sinalPct) && ['Sinal/entrada', `${pct(pag.sinalPct)}%`],
                n(pag.prazoDias) && ['Prazo de pagamento', `${pag.prazoDias} dia${pag.prazoDias > 1 ? 's' : ''}`],
              ].filter(Boolean);
              // 28/11: débito MAIOR que o próprio imóvel quase sempre é número de outro lote do edital ou valor da causa
              // (ver custosSoGerais em api/_doc-extracao.js) — sai como "a conferir", não como fato.
              const valorRef = Math.max(Number(imovel.valorAvaliacao) || 0, Number(imovel.valorMinimo) || 0);
              const deb = (v) => (valorRef > 0 && n(v) > valorRef ? `${fmtBRL(v)} — a conferir no edital (maior que o valor do imóvel)` : fmtBRL(v));
              const debitos = [
                n(cst.condominioDebito) && ['Condomínio em aberto', deb(cst.condominioDebito)],
                n(cst.iptuDebito) && ['IPTU em aberto', deb(cst.iptuDebito)],
              ].filter(Boolean);
              if (!identidade.length && !mensais.length && !arremate.length && !debitos.length) return null;
              const fonte = df.fonteEdital || df.fonteMatricula || null;
              const Bloco = ({ titulo, itens, cor }) => (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 12, fontWeight: 800, color: '#64748b', marginBottom: 8 }}>{titulo}</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {itens.map(([r, v]) => (
                      <div key={r} style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 13, flexWrap: 'wrap' }}>
                        <span className="kv-rot" style={{ color: '#94a3b8', minWidth: 190 }}>{r}:</span>
                        <span style={{ fontWeight: 700, color: cor || '#334155' }}>{v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
              return (
                <div style={{ background: 'white', borderRadius: 16, border: '1px solid #bbf7d0', padding: '24px' }}>
                  <h2 style={{ fontSize: 16, fontWeight: 800, color: '#111111', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <ShieldCheck size={18} color="#15803d" /> Confirmado na documentação
                  </h2>
                  <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.6 }}>
                    Lido automaticamente do edital/matrícula deste lote. Confirme no documento antes de dar o lance.
                  </div>
                  {identidade.length > 0 && <Bloco titulo="O imóvel na documentação" itens={identidade} />}
                  {mensais.length > 0 && <Bloco titulo="Despesas mensais informadas" itens={mensais} />}
                  {arremate.length > 0 && <Bloco titulo="Custos e condições da arrematação" itens={arremate} />}
                  {debitos.length > 0 && (
                    <div style={{ marginTop: 14, background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '10px 12px' }}>
                      <div style={{ fontSize: 12, fontWeight: 800, color: '#9a3412', marginBottom: 6 }}>Débitos em aberto citados no documento</div>
                      {debitos.map(([r, v]) => (
                        <div key={r} style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 13, flexWrap: 'wrap' }}>
                          <span className="kv-rot" style={{ color: '#c2410c', minWidth: 190 }}>{r}:</span>
                          <span style={{ fontWeight: 800, color: '#9a3412' }}>{v}</span>
                        </div>
                      ))}
                      <div style={{ fontSize: 11.5, color: '#9a3412', marginTop: 6, lineHeight: 1.5 }}>
                        Não é despesa mensal: é dívida já existente. Quem a assume depois da arrematação depende de cláusula do edital, confirme antes do lance.
                      </div>
                    </div>
                  )}
                  <div style={{ fontSize: 10.5, color: '#94a3b8', marginTop: 14 }}>
                    Leitura automática do documento{imovel.docFatosEm ? ` em ${fmtData(imovel.docFatosEm)}` : ''}
                    {fonte && verLeiloeiro ? <> · <a href={hrefDoc(fonte)} target="_blank" rel="noreferrer" style={{ color: '#0D63DB' }}>abrir o documento</a></> : null}. Não substitui a conferência do edital e da matrícula.
                  </div>
                </div>
              );
            })()}

            {/* ANÁLISE TÉCNICA (17/12): quanto custa deixar o imóvel pronto. Lote com vários imóveis fica de fora. */}
            {imovel.criadoEm && !imovel.qtdImoveis && (
              <AnaliseTecnicaDoLote uid={effectiveUserId || user?.id} row={{ id: imovel.id, tipo: imovel.tipo, area_m2: imovel.areaM2, criado_em: imovel.criadoEm,
                link_foto: imovel.foto, fotos: imovel.fotos, doc_fatos: imovel.docFatos, ficha_juridica: imovel.fichaJuridica }} />
            )}

            {/* Aviso de risco */}
            <div style={{ background: '#fffbeb', borderRadius: 16, border: '1px solid #fbbf24', padding: '16px 20px', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <AlertTriangle size={18} color="#d97706" style={{ flexShrink: 0, marginTop: 2 }} />
              <p style={{ fontSize: 13, color: '#92400e', margin: 0, lineHeight: 1.6 }}>
                <strong>Atenção:</strong> Antes de arrematar, verifique o edital, a matrícula do imóvel e possíveis ônus ou ocupantes. Recomendamos solicitar uma análise completa com nossa equipe.
              </p>
            </div>

            {/* Imóveis semelhantes e próximos */}
            <ImoveisSimilares imovel={imovel} nav={nav} />

          </div>

          {/* Sidebar direita */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, position: 'sticky', top: 80 }} className="detalhe-sidebar">

            {/* Card de ação */}
            <div style={{ background: 'white', borderRadius: 16, border: '2px solid #e2e8f0', padding: '24px', boxShadow: '0 4px 20px rgba(0,0,0,0.08)' }}>
              <div style={{ fontSize: 13, color: '#64748b', marginBottom: 4 }}>Lance mínimo</div>
              <div style={{ fontSize: 28, fontWeight: 900, color: '#111111', marginBottom: 4 }}>{fmtBRL(imovel.valorMinimo)}</div>
              {desc > 0 && Number(imovel.valorAvaliacao) > 0 && (
                <div style={{ display: 'inline-block', background: descBg, color: descColor, fontWeight: 800, fontSize: 13, padding: '3px 10px', borderRadius: 8, marginBottom: 16 }}>
                  {descLabel}% abaixo da avaliação
                </div>
              )}
              {/* Score BidPro (0 a 10): potencial de oportunidade num relance */}
              {(() => {
                const sb = scoreBidPro({ desconto: imovel.descontoPercentual, modalidade: imovel.modalidade, tipo: imovel.tipo, scoreLocalizacao: imovel.scoreLocalizacao, scoreJuridico: imovel.scoreJuridico, scoreFinanceiro: imovel.scoreFinanceiro, valorMercado: imovel.valorMercado, valorMinimo: imovel.valorMinimo, analiseViavel: imovel.analiseViavel });
                if (!sb) return null;
                const corCamada = (n) => n >= 7 ? '#16a34a' : n >= 4 ? '#d97706' : '#dc2626';
                return (
                  <div style={{ padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, marginBottom: 16 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 42, height: 42, borderRadius: 10, background: sb.cor, color: 'white', fontWeight: 900, fontSize: 17, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{sb.nota.toFixed(1)}</div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 800, color: '#111' }}>BidScore</div>
                        <div style={{ fontSize: 11, color: '#64748b', lineHeight: 1.3 }}>{scoreLabel(sb.base)}</div>
                      </div>
                    </div>
                    {/* Sub-scores (camadas), transparência: cada camada e seu peso */}
                    <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {sb.camadas.map(c => (
                        <div key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div style={{ width: 78, fontSize: 11, fontWeight: 700, color: '#475569', flexShrink: 0 }}>{c.label}</div>
                          <div style={{ flex: 1, height: 7, background: '#e2e8f0', borderRadius: 20, overflow: 'hidden' }}>
                            <div style={{ width: `${c.nota * 10}%`, height: '100%', background: corCamada(c.nota), borderRadius: 20 }}/>
                          </div>
                          <div style={{ width: 58, textAlign: 'right', fontSize: 11, color: '#64748b', flexShrink: 0 }}>{c.nota.toFixed(1)} <span style={{ color: '#cbd5e1' }}>·{c.peso}%</span></div>
                        </div>
                      ))}
                    </div>
                    <details style={{ marginTop: 10 }}>
                      <summary style={{ cursor: 'pointer', fontSize: 11, fontWeight: 700, color: '#0D63DB' }}>Como funciona o Score?</summary>
                      <div style={{ marginTop: 8, fontSize: 11, color: '#475569', lineHeight: 1.6 }}>
                        Nota de <strong>0 a 10</strong> = média <strong>ponderada das camadas presentes</strong> (re-normalizada), então já na busca a nota pode chegar a 10 e <strong>refina</strong> quando a análise chega:
                        <ul style={{ margin: '6px 0 0', paddingLeft: 16 }}>
                          <li><strong>Margem (40%)</strong>, desconto do lance vs. avaliação.</li>
                          <li><strong>Localização (25%)</strong>, proximidades (OSM); só p/ imóvel com coordenada precisa.</li>
                          <li><strong>Perfil (15%)</strong>, modalidade + tipo (liquidez da operação).</li>
                          <li><strong>Jurídico (10%)</strong> e <strong>Financeiro (10%)</strong>, entram após a análise.</li>
                        </ul>
                        <div style={{ marginTop: 6 }}>Cores: <span style={{ color: '#16a34a', fontWeight: 700 }}>verde ≥ 7</span> · <span style={{ color: '#d97706', fontWeight: 700 }}>âmbar 4 a 6,9</span> · <span style={{ color: '#dc2626', fontWeight: 700 }}>vermelho &lt; 4</span>.</div>
                        <div style={{ marginTop: 6, color: '#94a3b8' }}>É um indicador de <strong>triagem</strong>, não substitui a análise completa nem o parecer do analista.</div>
                      </div>
                    </details>
                  </div>
                );
              })()}

              {/* Retirado/suspenso no site do leiloeiro, com data ainda por vir (24/12). */}
              {SITUACAO_SITE[imovel.situacaoSite] && !encerrado.encerrado && (
                <div role="status" style={{ marginBottom: 10, background: '#fee2e2', color: '#991b1b', padding: '10px 14px', borderRadius: 10, fontSize: 12.5, lineHeight: 1.45 }}>
                  <strong>{SITUACAO_SITE[imovel.situacaoSite].texto}.</strong> {SITUACAO_SITE[imovel.situacaoSite].aviso}
                </div>
              )}

              {/* Resultado real do leilão (21/09) — só depois de encerrado, e só quando já
                  apurado; enquanto está em pregão ou nunca foi tentado, não mostra nada
                  (ausência aqui é "ainda não sei", nunca "não vendeu"). */}
              {imovel.resultadoLeilao && encerrado.encerrado && RESULTADO_LEILAO_BADGE[imovel.resultadoLeilao] && (() => {
                const rb = RESULTADO_LEILAO_BADGE[imovel.resultadoLeilao];
                return (
                  <div style={{ marginBottom: 10, display: 'flex', alignItems: 'center', gap: 8, background: rb.bg, color: rb.fg, padding: '10px 14px', borderRadius: 10, fontSize: 12.5, fontWeight: 700 }}>
                    {rb.texto}{imovel.valorLanceVencedor > 0 ? ` — ${fmtBRL(imovel.valorLanceVencedor)}` : ''}
                  </div>
                );
              })()}

              {/* Ir ao leiloeiro — sem plano pago, o mesmo lugar vira o convite (21/10). */}
              {!verLeiloeiro && (
                <button onClick={() => irParaPro('sidebar')}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '13px', marginBottom: 10, background: '#111111', color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 13.5, cursor: 'pointer', textAlign: 'center', lineHeight: 1.35 }}>
                  <Lock size={15} style={{ flexShrink: 0 }} /> {rotuloCadeado}
                </button>
              )}
              {imovel.urlLote && (
                <div style={{ marginBottom: 10 }}>
                  <a href={imovel.urlLote} target="_blank" rel="noopener noreferrer"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '13px', background: '#111111', color: 'white', borderRadius: 12, fontWeight: 700, fontSize: 14, textDecoration: 'none', boxSizing: 'border-box' }}>
                    <ExternalLink size={15} /> {ehUrlGenerica(imovel.urlLote) ? 'Ver site do leiloeiro' : 'Acessar leiloeiro'}
                  </a>
                  {ehUrlGenerica(imovel.urlLote) && (
                    <div style={{ marginTop: 6, fontSize: 11.5, color: '#94a3b8', lineHeight: 1.5, textAlign: 'center' }}>
                      Leva ao catálogo geral do leiloeiro — este leiloeiro não publica link direto por lote.
                    </div>
                  )}
                  {/* CAIXA (14/10): venda direta/online vende a qualquer hora e a lista oficial sai 1×/dia; o
                      site da Caixa bloqueia conferência automática (403). Quem vê a página é o cliente —
                      um clique tira o lote da vitrine para todos (a lista do dia seguinte desfaz se for engano). */}
                  {imovel.fonte === 'CEF' && user && (
                    <div style={{ marginTop: 7, fontSize: 11.5, color: '#64748b', lineHeight: 1.5, textAlign: 'center' }}>
                      {avisoVendido === 'ok' ? (
                        <span style={{ color: '#059669', fontWeight: 700 }}>Obrigado! Retiramos este imóvel da vitrine.</span>
                      ) : (
                        <>
                          Imóvel da Caixa pode ser vendido a qualquer hora; nossa lista é atualizada 1× por dia
                          {imovel.atualizadoEm ? ` (última: ${new Date(imovel.atualizadoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})` : ''}.
                          {' '}A Caixa disse que não está mais disponível?{' '}
                          <button disabled={avisoVendido === 'enviando'} onClick={async () => {
                            setAvisoVendido('enviando');
                            try {
                              const r = await apiCall('/api/informar-vendido', { method: 'POST', body: JSON.stringify({ imovelId: imovel.id }) });
                              setAvisoVendido(r.ok ? 'ok' : 'erro');
                            } catch (e) { console.error('[informar-vendido]', e?.message || e); setAvisoVendido('erro'); }
                          }} style={{ background: 'none', border: 'none', padding: 0, color: '#0D63DB', fontWeight: 700, fontSize: 11.5, cursor: 'pointer', textDecoration: 'underline' }}>
                            {avisoVendido === 'enviando' ? 'Enviando…' : 'Avise aqui'}
                          </button>
                          {avisoVendido === 'erro' && <span style={{ color: '#dc2626' }}> — não consegui registrar, tente de novo.</span>}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Solicitar análise */}
              {user ? (
                bloqueioEncerrado ? (
                  <div style={{ padding: '13px 14px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 12, fontSize: 12.5, color: '#9a3412', lineHeight: 1.55 }}>
                    <strong>Leilão encerrado{encerrado.ultimaData ? ` em ${dataBR(encerrado.ultimaData)}` : ''}.</strong> Como não é mais possível dar lance, o relatório não é gerado para este lote.
                  </div>
                ) : podeFazerAnalise ? (
                  <>
                    <button onClick={() => irParaAnalise('corpo')}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '13px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
                      <BarChart2 size={15} /> {rotuloAnalise}
                    </button>
                    {semRelatorioNoPlano && (
                      <button onClick={() => { registrarEvento('lp_cta', { alvo: 'lote_exemplo' }); nav('/exemplo'); }}
                        style={{ display: 'block', width: '100%', marginTop: 6, padding: '8px 0', background: 'none', border: 'none', color: '#0D63DB', fontSize: 13, fontWeight: 800, textDecoration: 'underline', cursor: 'pointer' }}>
                        Ver um relatório de exemplo
                      </button>
                    )}
                    {saldoAnalise && (
                      <div style={{ marginTop: 7, textAlign: 'center', fontSize: 11.5, color: '#64748b', fontWeight: 600, cursor: 'default', userSelect: 'none' }}>
                        {saldoAnalise}
                      </div>
                    )}
                  </>
                ) : (
                  <button onClick={() => nav('/planos')}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '13px', background: '#f59e0b', color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
                    <BarChart2 size={15} /> Fazer upgrade para analisar
                  </button>
                )
              ) : (
                <button onClick={() => nav('/login')}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '13px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
                  <BarChart2 size={15} /> Entrar para analisar
                </button>
              )}

              <div style={{ marginTop: 16, padding: '12px', background: '#f8fafc', borderRadius: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#64748b', marginBottom: 4 }}>
                  <CheckCircle size={13} color="#22c55e" /> Análise gerada em minutos
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#64748b', marginBottom: 4 }}>
                  <CheckCircle size={13} color="#22c55e" /> Laudo mercadológico e jurídico
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#64748b' }}>
                  <CheckCircle size={13} color="#22c55e" /> Projeção de rentabilidade
                </div>
              </div>
            </div>

            {/* Enviar e-mail — só equipe (jurídico ou o leiloeiro deste lote), pedido do dono
                21/09: "deve aparecer na tela de análise do lote". Sem cliente/caso nesta tela
                (o mesmo lote pode ter vários casos, de clientes diferentes) — só os anexos
                do lote, sem documentos pessoais. Mesmo componente de Caso.jsx. */}
            {['admin', 'analista', 'advogado', 'consultor'].includes(role) && (
              <EnviarEmailCasoLote imovelId={imovel.id} imovel={imovel} cardStyle={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '20px' }} />
            )}

            {/* Info rápida */}
            <div style={{ background: 'white', borderRadius: 16, border: '1px solid #e2e8f0', padding: '20px' }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#64748b', marginBottom: 14, textTransform: 'uppercase', letterSpacing: 1 }}>Resumo</div>
              {[
                { label: 'Tipo', value: TIPO_LABEL[imovel.tipo] || imovel.tipo },
                { label: 'Modalidade', value: modalidadeLabelDetalhado(imovel.modalidade, imovel.descricao) },
                { label: 'Cidade/UF', value: imovel.cidade ? `${imovel.cidade}/${imovel.estado}` : imovel.estado },
                // A ÁREA DO ANÚNCIO E A DA MATRÍCULA NA MESMA TELA (15/08, pedido do dono).
                // O bloco de documentação logo acima já exibe "Área privativa (matrícula)"
                // quando a leitura apura — mas este resumo seguia mostrando SÓ a do
                // leiloeiro, então a mesma página trazia dois números diferentes de área sem
                // dizer que discordavam. Agora o resumo mostra a divergência onde ela é vista
                // primeiro, e o número do anúncio deixa de passar por medida confirmada.
                {
                  label: 'Área',
                  value: (() => {
                    const anuncio = Number(imovel.areaM2) > 0 ? Number(imovel.areaM2) : 0;
                    const mat = areaDocumento;
                    if (!anuncio && !mat) return null;
                    if (mat && anuncio && Math.abs(mat - anuncio) / anuncio > 0.10) {
                      return `${fmtArea(mat)} (matrícula) · anúncio: ${fmtArea(anuncio)}`;
                    }
                    if (mat) return `${fmtArea(mat)} (matrícula)`;
                    return `${fmtArea(anuncio)} (anúncio)`;
                  })(),
                },
                { label: 'Fonte', value: verLeiloeiro ? imovel.fonte : null },
                { label: 'Leiloeiro', value: imovel.leiloeiro },
              ].filter(({ value }) => value).map(({ label, value }) => (
                <div key={label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #f1f5f9', fontSize: 13 }}>
                  <span style={{ color: '#94a3b8' }}>{label}</span>
                  <span style={{ fontWeight: 600, color: '#334155', textAlign: 'right', maxWidth: 160 }}>{value}</span>
                </div>
              ))}
            </div>
            {verLeiloeiro && <AnunciadoEm imovel={imovel} />}
          </div>
        </div>
      </div>

      {/* Seção Arrematação removida desta tela, a arrematação é registrada no Caso. */}

      {/* Barra de ação FIXA no mobile — os CTAs principais ("Acessar leiloeiro" e
          "Solicitar Análise") ficam sempre à mão, sem o usuário precisar rolar até o
          fim. No desktop a sidebar sticky já resolve, então a barra fica oculta. */}
      <div className="acoes-mobile-bar">
        {/* 360 px: 28 de margem + 10 de vão + este botão (~118 px) deixam ~204 px para "Analisar grátis" (~150 px). */}
        {!verLeiloeiro && (
          <button onClick={() => irParaPro('barra_mobile')} aria-label={rotuloCadeado}
            style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '13px 14px', background: '#111111', color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 14, whiteSpace: 'nowrap', cursor: 'pointer' }}>
            <Lock size={16} /> {rotuloCadeadoCurto}
          </button>
        )}
        {imovel.urlLote && (
          <a href={imovel.urlLote} target="_blank" rel="noopener noreferrer"
            style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '13px 16px', background: '#111111', color: 'white', borderRadius: 12, fontWeight: 700, fontSize: 14, textDecoration: 'none', whiteSpace: 'nowrap' }}>
            <ExternalLink size={16} /> Leiloeiro
          </a>
        )}
        {user ? (
          bloqueioEncerrado ? (
            <div style={{ flex: 1, padding: '11px 13px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 12, fontSize: 12, color: '#9a3412', fontWeight: 700, textAlign: 'center' }}>
              Leilão encerrado{encerrado.ultimaData ? ` em ${dataBR(encerrado.ultimaData)}` : ''}
            </div>
          ) : podeFazerAnalise ? (
            <button onClick={() => irParaAnalise('barra_mobile')}
              style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '13px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              <BarChart2 size={16} /> {rotuloAnaliseCurto}
            </button>
          ) : (
            <button onClick={() => nav('/planos')}
              style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '13px', background: '#f59e0b', color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              <BarChart2 size={16} /> Fazer upgrade
            </button>
          )
        ) : (
          <button onClick={() => nav('/login')}
            style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '13px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
            <BarChart2 size={16} /> Entrar para analisar
          </button>
        )}
      </div>

      <style>{`
        .acoes-mobile-bar { display: none; }
        @media (max-width: 900px) {
          /* ROLAGEM HORIZONTAL NO CELULAR (13/08, relato do dono: "tive que dar um zoom out
             na tela de imóvel"). Os rótulos das linhas rótulo/valor tinham largura MÍNIMA fixa
             (110 a 190 px). Num telefone sobram ~330 px úteis: rótulo de 190 + um valor longo
             não cabem, e como a linha não quebrava, a PÁGINA inteira ganhava rolagem lateral —
             o app parecia largo demais e só dava para usar com zoom out. No celular o rótulo
             passa a ter largura natural e a linha quebra. */
          .kv-rot { min-width: 0 !important; }
          .kv-linha { flex-wrap: wrap !important; }
          .detalhe-page { overflow-x: hidden; }
          /* 1fr sozinho NÃO É zero (08/09, relato do dono com foto: título, chips de
             proximidade e cards "semelhantes" cortados juntos na mesma borda). Uma track de
             grid em 1fr mantém o mínimo automático igual ao min-content do que está dentro
             dela — então conteúdo que não quebra (ex.: imovel.titulo bruto do leiloeiro)
             força essa única coluna a ficar mais larga que a tela. Como .detalhe-page só tem
             overflow-x:hidden (linha acima), o resultado não é rolagem — é corte silencioso.
             minmax(0, 1fr) é o mesmo 1fr quando cabe, e só difere quando NÃO cabe — aí
             encolhe em vez de estourar. */
          .detalhe-grid { grid-template-columns: minmax(0, 1fr) !important; }
          .detalhe-sidebar { position: static !important; }
          .detalhe-page { padding-bottom: 96px !important; }
          /* Altura da barra fixa, publicada para o resto do app. O botão flutuante de voltar e
             o chat de suporte leem esta variável e SOBEM — antes ficavam por cima da barra,
             tapando "Leiloeiro" e "Solicitar Análise" (relato do dono, 14/08, com foto). */
          :root { --barra-acoes-altura: 74px; }
          .acoes-mobile-bar {
            display: flex; gap: 10px; align-items: stretch;
            position: fixed; left: 0; right: 0; bottom: 0; z-index: 900;
            padding: 10px 14px calc(10px + env(safe-area-inset-bottom, 0px));
            background: rgba(255,255,255,0.97); -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px);
            border-top: 1px solid #e2e8f0; box-shadow: 0 -4px 20px rgba(0,0,0,0.10);
          }
        }
      `}</style>
    </div>
  );
}
