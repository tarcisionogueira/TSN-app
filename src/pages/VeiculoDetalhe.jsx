import React, { useEffect, useState } from 'react';
import { ORIGEM_VENDA } from '../utils/origemVeiculo';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { Car, ArrowLeft, ExternalLink, MapPin, Loader2, BarChart2, FileText, Mail, Share2, Lock, ChevronLeft, ChevronRight } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { fmtBRL } from '../utils/format';
import { useIsMobile } from '../utils/useIsMobile';
import { apiCall } from '../utils/apiCall';
import { useAuth } from '../contexts/AuthContext';
import { lerCotaVeiculo } from '../utils/cotaAnalise';
import EnviarEmailCasoLote from '../components/EnviarEmailCasoLote';
import FavoritoBotao from '../components/FavoritoBotao';
import PropostaVeiculoModal from '../components/PropostaVeiculoModal';
import { podeProporVeiculo } from '../utils/propostaVeiculo';
import { localDoPatio } from '../utils/patioVeiculo';
import DescricaoOrganizada from '../components/DescricaoOrganizada';
import { ehEquipeVeiculos, rotaBuscaVeiculos, dadosRestritosVeiculos, useAcessoVeiculos, CHECKOUT_VEICULOS } from '../utils/veiculosAcesso';
import { registrarEvento } from '../utils/tracker.js';
import { usePlanos } from '../contexts/PlanosContext';

// 20/10 (dono): a tela passou a atender CLIENTE também (rota /veiculo/:id, login obrigatório). A equipe
// segue lendo a tabela completa; o cliente lê a vitrine pública e recebe leiloeiro/link/documentos/pátio
// só com o Investidor Pro (ver utils/veiculosAcesso.js — a trava mora no banco). Sem o plano,
// cada ponto que levaria ao leiloeiro vira o convite de desbloqueio.
// EXCEÇÃO deliberada (05/10, dono): o LINK DE COMPARTILHAMENTO (/#/v/<token>, rota pública) abre
// esta MESMA tela em modo `compartilhado` — uma tela só, sem cópia. Nele o dado vem de
// api/veiculo-compartilhado.js já sem link do leiloeiro/anexos, e somem: voltar, favoritar,
// ir ao leiloeiro, propor compra, solicitar análise e e-mail. Nada de FIPE on-demand nem
// reapuração (visitante não gasta cota). Quem gera o link: admin/analista (botão Compartilhar).
const ROLES_STAFF = ['admin', 'analista', 'advogado', 'consultor'];

// Resultado real do leilão (21/09) — mesmo mapa de BuscaVeiculos.jsx (RESULTADO_BADGE) e de
// ImovelDetalhe.jsx. 'indeterminado' com nome honesto: a busca já o trata junto de "sem
// lance", mas aqui, no lote específico, nunca finge uma confirmação que ainda não existe.
// Só DUAS saídas para o cliente (dono, 24/09): "Com lance" ou "Sem lance". 'indeterminado' continua
// no banco (a reapuração usa), mas não aparece: sem sinal de lance, é tratado como sem lance.
const RESULTADO_LEILAO_BADGE = {
  vendido: { texto: 'Com lance', bg: '#dcfce7', fg: '#15803d' },
  sem_lance: { texto: 'Sem lance', bg: '#f3e8ff', fg: '#6d28d9' },
};
// 24/09 (tarde, Montana SUPERBID do dono): 'indeterminado' NÃO é sem lance — na SUPERBID quase
// sempre é lance abaixo da reserva (condicional). Sem confirmação não há selo nem filtro: fica
// como "ainda não apurado" até a apuração decidir. Continuam só duas saídas visíveis.

// Mesmo léxico/cores de BuscaVeiculos.jsx (sinal do PRÓPRIO leiloeiro — nunca inventado).
const SINISTRO_COR = {
  pequeno: { bg: '#fef3c7', fg: '#92400e' }, médio: { bg: '#fed7aa', fg: '#9a3412' },
  medio: { bg: '#fed7aa', fg: '#9a3412' }, grande: { bg: '#fecaca', fg: '#991b1b' },
  irrecuperável: { bg: '#fecaca', fg: '#7f1d1d' }, irrecuperavel: { bg: '#fecaca', fg: '#7f1d1d' },
};
const corSinistro = (s) => SINISTRO_COR[String(s || '').toLowerCase()] || { bg: '#f1f5f9', fg: '#475569' };

function fotosArray(v) {
  if (Array.isArray(v?.fotos) && v.fotos.length) return v.fotos.filter(Boolean);
  return [];
}

// 30/10 (dono: "as fotos sempre demoram"): a galeria pedia o ORIGINAL do leiloeiro — medido no Jetta
// da SUPERBID: 10 fotos de ~2,5 MB (4–8 s cada), e as miniaturas de 56 px baixavam as mesmas 10. O
// proxy já entrega WebP reduzido (`?w=`, larguras 240/480/800): a mesma foto em 800 px tem ~25 KB.
// URL crua do leiloeiro (quem lê `veiculos_leilao` direto) passa pelo proxy só para reduzir; se o
// proxy recusar o host, a tela cai no original (ver `fotoOriginal` / onError das miniaturas).
const fotoReduzida = (u, w) => {
  const s = String(u || '');
  if (s.startsWith('/api/img-proxy?')) return /[?&]w=/.test(s) ? s : `${s}&w=${w}`;
  if (/^https:\/\//i.test(s)) return `/api/img-proxy?url=${encodeURIComponent(s)}&w=${w}`;
  return s;
};

function fmtDataLeilao(d) {
  if (!d) return 'Data não informada';
  try { return new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  catch { return 'Data não informada'; }
}

// Cliente: o que a vitrine pública tem (sem placa/chassi/RENAVAM, link, leiloeiro, raw, anexos, descrição).
const COLUNAS_PUBLICAS = [
  'id', 'titulo', 'marca', 'modelo', 'ano_fabricacao', 'ano_modelo', 'km',
  'valor_minimo', 'valor_avaliacao', 'desconto_percentual', 'modalidade', 'origem_venda', 'cidade', 'estado',
  'fotos', 'data_leilao', 'sinistro', 'is_sucata', 'financiavel', 'combustivel', 'cambio', 'cor', 'motor_alerta',
  'ipva_situacao', 'tipo_veiculo', 'valor_fipe', 'fipe_codigo', 'fipe_mes_referencia', 'fipe_status', 'fipe_atualizado_em', 'fipe_faixa_min', 'fipe_faixa_max',
  'resultado_leilao', 'valor_lance_vencedor', 'teve_lance', 'forma_pagamento', 'opcionais', 'status_patio',
  'motor_status', // 25/10: "o que conferir" (motor declarado pelo leiloeiro)
  'valor_piso_proposta', // 31/10: piso do vendedor na Superbid "Tomada de preço" (api/_superbid-preco.js)
].join(',');

const COLUNAS = [
  'id', 'titulo', 'descricao', 'marca', 'modelo', 'ano_fabricacao', 'ano_modelo', 'placa', 'chassi', 'renavam', 'km',
  'valor_minimo', 'valor_avaliacao', 'desconto_percentual', 'modalidade', 'origem_venda', 'cidade', 'estado',
  'link_lote', 'fotos', 'data_leilao', 'leiloeiro', 'sinistro', 'is_sucata', 'financiavel',
  'combustivel', 'cambio', 'cor', 'motor_alerta', 'ipva_situacao', 'tipo_veiculo',
  'valor_fipe', 'fipe_codigo', 'fipe_mes_referencia', 'fipe_status', 'fipe_atualizado_em', 'fipe_faixa_min', 'fipe_faixa_max',
  // faltavam até 24/09: sem elas o selo de resultado e a reapuração ao abrir nunca rodavam aqui
  'resultado_leilao', 'valor_lance_vencedor', 'teve_lance',
  // página interna completa (24/09): local do pátio, documentos e condições do leiloeiro
  'raw', 'anexos', 'forma_pagamento', 'opcionais', 'status_patio',
  'motor_status', 'valor_piso_proposta',
].join(',');

// FIPE 'aproximado'/'sem_match'/'sem_dados' explicados na tela — nunca um número sem contexto
// (a régua de casamento é heurística; ver api/_fipe.js).
const FIPE_EXPLICACAO = {
  aproximado: 'Mais de uma versão do modelo bateu com o ano informado — valor aproximado, pode variar por versão/motorização.',
  sem_match: 'Não foi possível casar marca/modelo com a tabela FIPE automaticamente.',
  sem_dados: 'O leiloeiro não informou marca, modelo ou ano deste lote — sem eles não há como consultar a FIPE.',
  fora_tabela: 'A tabela FIPE só cobre veículos a partir de 1985 — não há referência oficial para este ano.',
  faixa_modelo: 'O leiloeiro não informou o ano: esta é a faixa FIPE do modelo, do ano mais antigo ao mais novo da tabela. Confirme o ano no documento ou na vistoria.',
  erro: 'A consulta à FIPE falhou — tente novamente mais tarde.',
  leiloeiro: 'Valor da tabela FIPE informado pelo próprio leiloeiro na ficha do lote — não foi conferido por nós.',
};

// Nome do veículo (15/10, dono: Renault aparecia só "RENAULT"). 3,9 mil lotes SUPERBID (e todos os LJUD)
// chegam sem `modelo`, mas o título traz ("RENAULT LOGAN ZEN10MT ANO: 2022/2023 PLACA FINAL 4 (PR)"): sem
// modelo, usa o título sem o rabo de ano/placa.
function nomeVeiculo(v) {
  if (v.modelo) return [v.marca, v.modelo].filter(Boolean).join(' ');
  const t = String(v.titulo || '').replace(/\s*[-–,]?\s*(ANO\s*:|ANO\s+\d{4}|PLACA\b|CHASSI\b).*$/i, '').trim();
  return t || v.marca || 'Veículo';
}

export default function VeiculoDetalhe() {
  const nav = useNavigate();
  const loc = useLocation();
  // Voltar = voltar no HISTÓRICO (24/09): empurrar a rota da busca remontava a lista do zero
  // (filtros e posição perdidos). MAS só quando a entrada anterior É a busca — marcada por ela
  // (`state.deBusca`). Voltar "uma página" às cegas era o loop do dono (29/09): com o relatório
  // no meio da pilha, "Voltar à busca" caía no relatório. Sem a marca, vai direto à busca.
  const { user, role, effectiveUserId } = useAuth();
  const voltarABusca = () => (loc.state?.deBusca && (window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav(rotaBuscaVeiculos(role)));
  const { id, token } = useParams();
  const compartilhado = !!token;
  const isMobile = useIsMobile();
  const equipe = ehEquipeVeiculos(role);
  const acesso = useAcessoVeiculos(user, role);
  // "ARREMATEI ESTE VEÍCULO" (18/12, dono): mesma porta do imóvel — só Assessoria/Club/equipe registra.
  // Nasce o caso em /admin/veiculos-arrematados; a assessoria de veículo segue NÃO pública (a equipe ativa).
  const podeSinalizarArremate = !compartilhado && ['assessorado', 'clube', 'admin', 'analista'].includes(role);
  const [arremate, setArremate] = useState({ estado: '', msg: '' });
  const sinalizarArremateVeiculo = async (veiculo) => {
    const txt = window.prompt('Por quanto você arrematou este veículo? (valor do lance vencedor, em R$)');
    if (txt === null) return;
    const valor = Number(String(txt).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    if (!Number.isFinite(valor) || valor <= 0) { setArremate({ estado: 'erro', msg: 'Valor inválido — informe o valor do arremate.' }); return; }
    setArremate({ estado: 'enviando', msg: '' });
    try {
      const r = await apiCall('/api/sinalizar-arremate-veiculo', { method: 'POST', body: JSON.stringify({ veiculo_id: veiculo.id, valor }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) { setArremate({ estado: 'erro', msg: d.error || `Não foi registrado (HTTP ${r.status}).` }); return; }
      setArremate({ estado: 'ok', msg: d.ja_existia ? 'Este arremate já estava registrado.' : 'Arremate registrado! A equipe BidPro vai acompanhar a retirada e a documentação com você.' });
    } catch (e) {
      setArremate({ estado: 'erro', msg: `Não foi registrado: ${e.message}` });
    }
  };
  // No link compartilhado o dado já vem sem leiloeiro: quem não assina vê o cadeado (não um campo vazio).
  const semPlano = !equipe && (compartilhado ? acesso !== true : acesso === false);
  // Visitante (25/10, ficha pública): o desbloqueio passa pelo cadastro com o plano e volta ao checkout.
  // Preço SÓ do planos_config (25/10, regra do dono "todo preço vem de usePlanos") — era "R$ 29,90" fixo.
  const planosCtx = usePlanos();
  const precoVeic = planosCtx?.top2?.doBanco && Number(planosCtx.top2.preco) > 0 ? Number(planosCtx.top2.preco) : null;
  const precoVeicLabel = precoVeic ? `R$ ${precoVeic.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/mês` : null;
  const desbloquear = () => {
    registrarEvento('lp_cta', { alvo: `veiculo_ficha_desbloquear${user ? '' : '_anon'}` });
    nav(user ? CHECKOUT_VEICULOS : `/login?modo=cadastro&plano=top2&next=${encodeURIComponent(CHECKOUT_VEICULOS)}`);
  };
  const [v, setV] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState(null);
  const [fotoAtiva, setFotoAtiva] = useState(0);
  const [fotoFalhou, setFotoFalhou] = useState(null);   // índice da foto que não carregou
  const [fotoOriginal, setFotoOriginal] = useState(null); // índice cuja versão reduzida falhou → tenta o original
  // Outro veículo na mesma rota (/veiculo/:id) reaproveita o componente: a foto escolhida não pode vazar de um para outro.
  useEffect(() => { setFotoAtiva(0); setFotoFalhou(null); setFotoOriginal(null); }, [id]);
  const [propondo, setPropondo] = useState(false);
  const [buscandoFipe, setBuscandoFipe] = useState(false);
  const [cotaEsgotada, setCotaEsgotada] = useState(false);
  const [cota, setCota] = useState(null);
  const [compartilhando, setCompartilhando] = useState(false);
  const [avisoLink, setAvisoLink] = useState(null);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      setCarregando(true); setErro(null);
      if (compartilhado) {
        try {
          const r = await fetch(`/api/veiculo-compartilhado?token=${encodeURIComponent(token)}`);
          const d = await r.json().catch(() => ({}));
          if (cancelado) return;
          if (!r.ok || !d?.veiculo) { setErro(d?.error || 'Link inválido.'); setCarregando(false); return; }
          setV(d.veiculo);
        } catch (e) {
          if (!cancelado) setErro(`Não foi possível abrir o link agora (${e?.message || 'rede'}). Tente de novo.`);
        }
        if (!cancelado) setCarregando(false);
        return;
      }
      const ehStaff = ehEquipeVeiculos(role);
      const { data, error } = await supabase.from(ehStaff ? 'veiculos_leilao' : 'veiculos_vitrine')
        .select(ehStaff ? COLUNAS : COLUNAS_PUBLICAS).eq('id', id).maybeSingle();
      if (cancelado) return;
      if (error) { setErro(`Não foi possível abrir o veículo agora (${error.message}). Tente de novo.`); setCarregando(false); return; }
      if (!data) { setErro('Veículo não encontrado.'); setCarregando(false); return; }
      let completo = data;
      // Assinante: leiloeiro, link, placa, documentos, descrição e local do pátio (vazio para quem não tem plano).
      if (!ehStaff) {
        try {
          const extra = (await dadosRestritosVeiculos([id], { comLocal: true })).get(id);
          if (extra) completo = { ...data, ...extra };
        } catch (e) { console.warn('[veiculo] dados do leiloeiro:', e?.message || e); }
      }
      if (cancelado) return;
      setV(completo);
      setCarregando(false);
    })();
    return () => { cancelado = true; };
  }, [id, token, compartilhado, role, acesso]);

  // Ao abrir a tela: se a FIPE ainda não tem valor fresco, busca on-demand (pedido do dono —
  // "ao abrir o veículo trazer a FIPE dele"). A trava de cota diária vive no servidor
  // (api/veiculo-fipe.js + registrar_uso_fipe) — aqui só reage ao resultado.
  useEffect(() => {
    if (!v?.id || compartilhado || !user) return; // visitante: FIPE on-demand exige login (api/veiculo-fipe)
    // Recarrega ao abrir quando o valor passou de 25 dias (24/09, dono: "a FIPE deve ser recarregada
    // ao abrir a página"): a tabela muda todo mês. 25 dias = a validade do fipe_cache no servidor,
    // então reabrir no mesmo mês não gasta consulta da cota gratuita.
    const velha = Date.now() - Date.parse(v.fipe_atualizado_em || 0) > 25 * 86400000;
    // 'leiloeiro' busca também (24/10, dono): é a FIPE da ficha, não conferida — o servidor (fipeEstaVelho) decide se já é hora.
    const precisaBuscar = !v.fipe_atualizado_em || velha || (v.fipe_status !== 'ok' && v.fipe_status !== 'aproximado' && v.fipe_status !== 'sem_dados' && v.fipe_status !== 'fora_tabela' && v.fipe_status !== 'faixa_modelo');
    if (!precisaBuscar) return;
    let cancelado = false;
    (async () => {
      setBuscandoFipe(true);
      try {
        const r = await apiCall(`/api/veiculo-fipe?id=${encodeURIComponent(v.id)}`);
        const dados = await r.json();
        if (cancelado) return;
        if (r.ok) {
          // ano/placa vêm quando o servidor os achou no edital ou na página do lote (26/09).
          setV(prev => prev && ({ ...prev, valor_fipe: dados.valor_fipe, fipe_codigo: dados.fipe_codigo, fipe_mes_referencia: dados.fipe_mes_referencia, fipe_status: dados.fipe_status, fipe_faixa_min: dados.fipe_faixa_min ?? null, fipe_faixa_max: dados.fipe_faixa_max ?? null,
            ...(dados.ano_fabricacao && !prev.ano_fabricacao ? { ano_fabricacao: dados.ano_fabricacao, ano_modelo: dados.ano_modelo } : {}),
            ...(dados.placa && !prev.placa ? { placa: dados.placa } : {}) }));
          setCotaEsgotada(!!dados.cota_esgotada);
        }
      } catch { /* padrao-ok: busca best-effort — a tela funciona normalmente sem FIPE */ }
      if (!cancelado) setBuscandoFipe(false);
    })();
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v?.id]);

  // On-demand: RESULTADO DO LEILÃO indeterminado → reconfere contra a página do leiloeiro ao
  // abrir a tela (pedido do dono, 21/09: "rode novamente para o leiloeiro e atualize o status
  // caso esteja divergente"). Mesmo endpoint/gate de ImovelDetalhe.jsx (cooldown/teto de
  // tentativas no servidor); só dispara quando já está 'indeterminado' e o leilão já encerrou.
  useEffect(() => {
    if (!v?.id || compartilhado || !user || v.resultado_leilao !== 'indeterminado') return;
    if (!v.data_leilao || new Date(v.data_leilao).getTime() >= Date.now()) return;
    let cancelado = false;
    apiCall('/api/reapurar-resultado-leilao', { method: 'POST', body: JSON.stringify({ veiculoId: v.id }) })
      .then(r => r.json()).then(d => {
        if (cancelado || !d?.atualizado) return;
        setV(prev => prev && ({ ...prev, resultado_leilao: d.resultado_leilao, valor_lance_vencedor: d.valor_lance_vencedor }));
      }).catch(() => {}); // padrao-ok: reconferência best-effort — falha não pode travar a tela do veículo
    return () => { cancelado = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v?.id, v?.resultado_leilao]);

  // Cota de análise de veículo, mesmo padrão de ImovelDetalhe.jsx (lerCotaMercado): nunca
  // lança — falha de rede não pode virar "você não tem análise".
  useEffect(() => {
    const uid = effectiveUserId || user?.id;
    if (!uid || compartilhado) { setCota(null); return; }
    let vivo = true;
    lerCotaVeiculo(supabase, uid).then((c) => { if (vivo) setCota(c); });
    return () => { vivo = false; };
  }, [user, effectiveUserId, compartilhado]);

  const compartilhar = async () => {
    setCompartilhando(true); setAvisoLink(null);
    try {
      const r = await apiCall('/api/veiculo-compartilhado', { method: 'POST', body: JSON.stringify({ veiculo_id: v.id }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d?.token) { setAvisoLink(d?.error || `Não consegui gerar o link (HTTP ${r.status}).`); return; }
      // `/v/<token>` SEM "#" (09/12): o robô do WhatsApp não lê nada depois do "#", e o cartão saía
      // genérico. A rota sem hash passa por api/og-share.js (foto, nome, lance) e leva a pessoa a /#/v/.
      const url = `${window.location.origin}/v/${d.token}`;
      const titulo = nomeVeiculo(v);
      if (navigator.share) {
        try { await navigator.share({ title: titulo, url }); setAvisoLink('Link compartilhado.'); return; }
        catch (e) { if (e?.name === 'AbortError') return; } // cancelou a folha de compartilhar; senão cai na cópia
      }
      await navigator.clipboard.writeText(url);
      setAvisoLink(`Link copiado — vale até ${new Date(d.expira_em).toLocaleDateString('pt-BR')}.`);
    } catch (e) {
      setAvisoLink(`Não consegui gerar o link: ${e?.message || 'erro de rede'}.`);
    } finally { setCompartilhando(false); }
  };

  if (carregando) {
    return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh', color: '#64748b' }}><Loader2 className="animate-spin" size={22} /></div>;
  }
  if (erro || !v) {
    return (
      <div style={{ padding: 24, textAlign: 'center', color: '#64748b' }}>
        <p>{erro || 'Veículo não encontrado.'}</p>
        {!compartilhado && <button onClick={voltarABusca} style={{ marginTop: 8, background: 'none', border: 'none', color: '#0D63DB', cursor: 'pointer', fontWeight: 700 }}>← Voltar à busca</button>}
      </div>
    );
  }

  const fotos = fotosArray(v);
  const patio = localDoPatio(v);
  const anexos = (Array.isArray(v.anexos) ? v.anexos : []).filter(a => a && /^https?:\/\//i.test(a.url || ''));
  const opcionais = Array.isArray(v.opcionais) ? v.opcionais.filter(Boolean).map(String) : [];
  const PAGAMENTO = { a_vista: 'À vista', parcelado: 'Parcelado', financiado: 'Financiável', a_vista_ou_parcelado: 'À vista ou parcelado' };
  const anoLabel = [v.ano_fabricacao, v.ano_modelo].filter(Boolean).join('/');
  const mostrarFipe = v.valor_fipe > 0 && ['ok', 'aproximado', 'leiloeiro'].includes(v.fipe_status);
  const mostrarFaixa = !mostrarFipe && v.fipe_status === 'faixa_modelo' && Number(v.fipe_faixa_max) > 0;
  const leilaoEncerrado = v.data_leilao && new Date(v.data_leilao).getTime() < Date.now();
  // DESCONTO NA FIPE + QUEM VENDE (25/10, pesquisa de mercado aprovada pelo dono): o que atrai o
  // comprador de carro é o desconto na FIPE; o que o assusta é dívida e sinistro/enchente. Os dois lado
  // a lado. Desconto só com FIPE exibível e lance abaixo dela; origem só a classificada no banco.
  const descFipe = mostrarFipe && Number(v.valor_minimo) > 0 && Number(v.valor_fipe) > Number(v.valor_minimo)
    ? Math.round((1 - Number(v.valor_minimo) / Number(v.valor_fipe)) * 100) : null;
  const origem = ORIGEM_VENDA[v.origem_venda] && v.origem_venda !== 'nao_identificado' ? ORIGEM_VENDA[v.origem_venda] : null;
  // "O QUE CONFERIR": só o que o dado TEM; o resto diz "não informado" (nunca "sem sinistro" por ausência).
  const MOTOR_TXT = { funciona: 'motor funcionando (declarado pelo leiloeiro, não é garantia)', nao_funciona: 'motor não funciona ou avariado (declarado)', nao_testado: 'motor não testado (declarado)', servivel: 'motor servível, como peça (não quer dizer que funciona)' };
  const conferir = [
    { item: 'IPVA', valor: v.ipva_situacao ? `${String(v.ipva_situacao).toLowerCase()} (informado pelo leiloeiro)` : 'não informado' },
    { item: 'Multas e outros débitos', valor: 'não informado: confira no edital e no Detran antes do lance' },
    { item: 'Sinistro', valor: v.sinistro ? `${v.sinistro} (informado pelo leiloeiro)` : v.is_sucata ? 'sucata: só certificado de baixa, sem ATPV-E' : 'não informado', alerta: (!!v.sinistro && !/sem sinistro/i.test(v.sinistro)) || !!v.is_sucata },
    { item: 'Laudo / estado mecânico', valor: MOTOR_TXT[v.motor_status] || (v.motor_alerta ? 'há menção de dano no motor na ficha' : 'laudo cautelar não informado'), alerta: v.motor_status === 'nao_funciona' || !!v.motor_alerta },
  ];
  const rotuloAnalise = (() => {
    if (!cota || cota.ilimitado) return 'Solicitar Análise';
    if (cota.restantes <= 0) return cota.amostra ? 'Análises grátis esgotadas' : 'Cota do mês esgotada';
    return cota.amostra ? 'Analisar grátis' : 'Analisar veículo';
  })();
  const saldoAnalise = (!cota || cota.ilimitado || cota.restantes <= 0)
    ? null
    : `${cota.restantes} de ${cota.limite} ${cota.restantes === 1 ? 'relatório disponível' : 'relatórios disponíveis'}${cota.amostra ? ' (amostra grátis)' : ' este mês'}`;

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', padding: isMobile ? 12 : 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
      {compartilhado ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 12, padding: '10px 14px', fontSize: 12.5, color: '#1e3a8a' }}>
          <span><strong>BidPro Brasil</strong> · veículo compartilhado com você pela nossa equipe</span>
          <span style={{ color: '#475569' }}>Dúvidas ou interesse? Fale com quem enviou o link.</span>
        </div>
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <button onClick={voltarABusca} style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>
            <ArrowLeft size={16} /> Voltar à busca
          </button>
          {['admin', 'analista'].includes(role) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {avisoLink && <span style={{ fontSize: 12, color: '#475569' }}>{avisoLink}</span>}
              <button onClick={compartilhar} disabled={compartilhando} title="Gera um link (30 dias) que abre esta tela sem login — sem análise e sem link do leiloeiro"
                style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'white', border: '1px solid #cbd5e1', borderRadius: 9, padding: '7px 12px', color: '#0D63DB', cursor: compartilhando ? 'wait' : 'pointer', fontSize: 12.5, fontWeight: 700 }}>
                {compartilhando ? <Loader2 size={14} className="animate-spin" /> : <Share2 size={14} />} Compartilhar
              </button>
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1.1fr) minmax(0, 0.9fr)', gap: 20 }}>
        {/* Galeria */}
        <div>
          <div style={{ position: 'relative', width: '100%', aspectRatio: '4/3', borderRadius: 14, overflow: 'hidden', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {/* 24/10 (dono: "clico para mudar a foto e não muda"): `key` pela URL recria o <img> a cada troca —
                sem isso o navegador segue exibindo a foto anterior enquanto a nova não decodifica (e para sempre
                se ela falhar). Falha vira aviso, não a foto velha parada. */}
            {fotos.length
              ? (fotoFalhou === fotoAtiva
                ? <span style={{ fontSize: 13, color: '#64748b', padding: 16, textAlign: 'center' }}>Não foi possível carregar a foto {fotoAtiva + 1}. Tente a próxima.</span>
                : (() => {
                    const src = fotoOriginal === fotoAtiva ? fotos[fotoAtiva] : fotoReduzida(fotos[fotoAtiva], 800);
                    return <img referrerPolicy="no-referrer" key={src} src={src} alt={`${v.titulo || 'Veículo'} — foto ${fotoAtiva + 1}`}
                      onError={() => (src !== fotos[fotoAtiva] ? setFotoOriginal(fotoAtiva) : setFotoFalhou(fotoAtiva))}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }} />;
                  })())
              : <Car size={48} color="#cbd5e1" />}
            {/* Pré-carrega a PRÓXIMA foto (já reduzida): a seta troca sem espera. */}
            {fotos.length > 1 && <img src={fotoReduzida(fotos[(fotoAtiva + 1) % fotos.length], 800)} alt="" aria-hidden="true" style={{ display: 'none' }} />}
            {fotos.length > 1 && (<>
              <button aria-label="Foto anterior" onClick={() => setFotoAtiva((fotoAtiva - 1 + fotos.length) % fotos.length)}
                style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', width: 36, height: 36, borderRadius: 18, border: 'none', background: 'rgba(15,23,42,0.55)', color: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <ChevronLeft size={20} />
              </button>
              <button aria-label="Próxima foto" onClick={() => setFotoAtiva((fotoAtiva + 1) % fotos.length)}
                style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', width: 36, height: 36, borderRadius: 18, border: 'none', background: 'rgba(15,23,42,0.55)', color: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <ChevronRight size={20} />
              </button>
              <span style={{ position: 'absolute', right: 10, bottom: 10, background: 'rgba(15,23,42,0.65)', color: 'white', fontSize: 12, fontWeight: 700, borderRadius: 10, padding: '3px 9px' }}>
                {fotoAtiva + 1}/{fotos.length}
              </span>
            </>)}
          </div>
          {fotos.length > 1 && (
            <div style={{ display: 'flex', gap: 6, marginTop: 8, overflowX: 'auto' }}>
              {fotos.map((f, i) => (
                <button key={i} onClick={() => setFotoAtiva(i)}
                  style={{ flexShrink: 0, width: 56, height: 56, borderRadius: 8, overflow: 'hidden', border: i === fotoAtiva ? '2px solid #0D63DB' : '1px solid #e2e8f0', padding: 0, cursor: 'pointer', background: 'none' }}>
                  <img referrerPolicy="no-referrer" src={fotoReduzida(f, 240)} alt="" loading="lazy"
                    onError={(e) => { if (e.currentTarget.src !== f && !e.currentTarget.dataset.orig) { e.currentTarget.dataset.orig = '1'; e.currentTarget.src = f; } }}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Informações principais */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
            <h1 style={{ fontSize: isMobile ? 20 : 22, fontWeight: 900, color: '#111111', margin: 0 }}>
              {nomeVeiculo(v)}
            </h1>
            {!compartilhado && user && <FavoritoBotao tipo="veiculo" itemId={v.id || id} />}
          </div>
          <div style={{ fontSize: 13, color: '#64748b', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {anoLabel && <span>{anoLabel}</span>}
            {v.km != null && <span>· {Number(v.km).toLocaleString('pt-BR')} km</span>}
            {v.placa && <span>· Placa {v.placa}</span>}
            {v.chassi && <span>· Chassi {v.chassi}</span>}
            {v.renavam && <span>· RENAVAM {v.renavam}</span>}
          </div>
          <div style={{ fontSize: 12.5, color: '#64748b', display: 'flex', alignItems: 'center', gap: 4 }}>
            <MapPin size={13} />{[v.cidade, v.estado].filter(Boolean).join(', ') || '—'}
            {v.leiloeiro && <span> · Leiloeiro: {v.leiloeiro}</span>}
            {!v.leiloeiro && semPlano && (
              <button onClick={desbloquear} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 6, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', borderRadius: 8, padding: '2px 8px', fontSize: 11.5, fontWeight: 800, cursor: 'pointer' }}>
                <Lock size={11} /> Ver quem é o leiloeiro
              </button>
            )}
          </div>

          {/* Resultado real do leilão (21/09) — só depois de encerrado e já apurado; ausência
              aqui é "ainda não sei", nunca "não vendeu". */}
          {v.resultado_leilao && leilaoEncerrado && RESULTADO_LEILAO_BADGE[v.teve_lance && v.resultado_leilao ? 'vendido' : v.resultado_leilao] && (() => {
            const rb = RESULTADO_LEILAO_BADGE[v.teve_lance && v.resultado_leilao ? 'vendido' : v.resultado_leilao];
            return (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: rb.bg, color: rb.fg, padding: '8px 12px', borderRadius: 10, fontSize: 12.5, fontWeight: 700 }}>
                {rb.texto}{v.valor_lance_vencedor > 0 ? ` — ${fmtBRL(v.valor_lance_vencedor)}` : ''}
              </div>
            );
          })()}

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {v.sinistro && (() => { const c = corSinistro(v.sinistro); return (
              <span style={{ fontSize: 11, fontWeight: 700, background: c.bg, color: c.fg, padding: '3px 9px', borderRadius: 8, textTransform: 'capitalize' }}>{v.sinistro}</span>
            ); })()}
            {v.is_sucata && <span title="Só certificado de baixa — sem ATPV-E" style={{ fontSize: 11, fontWeight: 800, background: '#fecaca', color: '#991b1b', padding: '3px 9px', borderRadius: 8 }}>⚠️ Sucata</span>}
            {v.motor_alerta && <span title="Menção de dano no motor na descrição do leiloeiro" style={{ fontSize: 11, fontWeight: 800, background: '#fecaca', color: '#991b1b', padding: '3px 9px', borderRadius: 8 }}>⚠️ Motor</span>}
            {v.financiavel === false && <span style={{ fontSize: 11, fontWeight: 700, background: '#f1f5f9', color: '#475569', padding: '3px 9px', borderRadius: 8 }}>À vista</span>}
            {v.financiavel === true && <span style={{ fontSize: 11, fontWeight: 700, background: '#dcfce7', color: '#15803d', padding: '3px 9px', borderRadius: 8 }}>💳 Financiável</span>}
            {v.ipva_situacao && <span style={{ fontSize: 11, color: '#94a3b8' }}>IPVA {v.ipva_situacao.toLowerCase()}</span>}
          </div>

          {(v.cambio || v.combustivel || v.cor) && (
            <div style={{ fontSize: 12.5, color: '#64748b' }}>
              {[v.cambio, v.combustivel, v.cor].filter(Boolean).map(s => s[0].toUpperCase() + s.slice(1)).join(' · ')}
            </div>
          )}

          {/* Valores */}
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 12, padding: 14, marginTop: 4 }}>
            <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4 }}>Lance Mínimo</div>
            <div style={{ fontWeight: 900, color: '#111111', fontSize: 24 }}>{fmtBRL(v.valor_minimo)}</div>
            {v.valor_avaliacao > 0 && <div style={{ fontSize: 12.5, color: '#64748b', marginTop: 2 }}>Avaliação do leiloeiro: {fmtBRL(v.valor_avaliacao)}</div>}
            {/* 31/10 (dono): Superbid "Tomada de preço" — piso que o vendedor informou à plataforma e o site
                não mostra. O vendedor analisa cada proposta: é referência, não garantia de aceite. */}
            {v.valor_piso_proposta > 0 && v.valor_piso_proposta < v.valor_minimo && (
              <div style={{ marginTop: 8, padding: '8px 10px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8 }}>
                <div style={{ fontSize: 12.5, color: '#1e3a8a', fontWeight: 700 }}>
                  Aceita proposta · piso informado pelo vendedor à plataforma: {fmtBRL(v.valor_piso_proposta)}
                </div>
                <div style={{ fontSize: 11.5, color: '#475569', marginTop: 2 }}>
                  O site do leiloeiro mostra só o preço de venda. Propostas são analisadas pelo vendedor, sem garantia de aceite, e são vinculativas.
                </div>
              </div>
            )}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
              {descFipe != null && descFipe > 0 && (
                <span title="Quanto o lance mínimo está abaixo do valor FIPE de referência" style={{ fontSize: 12, fontWeight: 900, background: descFipe >= 30 ? '#dcfce7' : '#fef3c7', color: descFipe >= 30 ? '#15803d' : '#92400e', padding: '3px 9px', borderRadius: 8 }}>
                  {v.fipe_status === 'aproximado' ? '≈ ' : ''}{descFipe}% abaixo da FIPE
                </span>
              )}
              {origem
                ? <span title={origem.dica} style={{ fontSize: 12, fontWeight: 700, background: origem.fundo, color: origem.cor, padding: '3px 9px', borderRadius: 8 }}>Quem vende: {origem.rotulo}</span>
                : <span style={{ fontSize: 12, color: '#94a3b8' }}>Quem vende: não informado</span>}
            </div>
            {origem && <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 4, lineHeight: 1.45 }}>{origem.dica}</div>}

            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed #e2e8f0' }}>
              <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4 }}>Valor FIPE de referência</div>
              {buscandoFipe ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#64748b', fontSize: 13, marginTop: 4 }}>
                  <Loader2 size={14} className="animate-spin" /> Consultando FIPE…
                </div>
              ) : mostrarFipe ? (
                <>
                  <div style={{ fontWeight: 900, color: '#0369a1', fontSize: 20 }}>
                    {v.fipe_status === 'aproximado' ? '≈ ' : ''}{fmtBRL(v.valor_fipe)}
                  </div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                    {v.fipe_codigo ? `Código FIPE ${v.fipe_codigo} · ` : ''}{v.fipe_mes_referencia || ''}
                  </div>
                  {v.fipe_status === 'aproximado' && Number(v.fipe_faixa_max) > Number(v.fipe_faixa_min) && <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>Versões: {fmtBRL(v.fipe_faixa_min)} a {fmtBRL(v.fipe_faixa_max)}</div>}
                  {(v.fipe_status === 'aproximado' || v.fipe_status === 'leiloeiro') && <div style={{ fontSize: 11.5, color: '#92400e', marginTop: 4 }}>{FIPE_EXPLICACAO[v.fipe_status]}</div>}
                </>
              ) : mostrarFaixa ? (
                <>
                  <div style={{ fontWeight: 900, color: '#0369a1', fontSize: 17 }}>{fmtBRL(v.fipe_faixa_min)} a {fmtBRL(v.fipe_faixa_max)}</div>
                  <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{v.fipe_mes_referencia || ''}</div>
                  <div style={{ fontSize: 11.5, color: '#92400e', marginTop: 4 }}>{FIPE_EXPLICACAO.faixa_modelo}</div>
                </>
              ) : (
                <div style={{ fontSize: 12.5, color: '#94a3b8', marginTop: 4 }}>
                  {cotaEsgotada
                    ? 'Cota diária da consulta FIPE esgotada — tente novamente mais tarde.'
                    : (FIPE_EXPLICACAO[v.fipe_status] || 'Valor FIPE ainda não disponível para este veículo.')}
                </div>
              )}
            </div>
          </div>

          <div style={{ fontSize: 12.5, color: '#64748b' }}>🗓 {fmtDataLeilao(v.data_leilao)}</div>

          <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 14px' }}>
            <div style={{ fontSize: 10, color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>O que conferir antes do lance</div>
            {conferir.map((c) => (
              <div key={c.item} style={{ fontSize: 12.5, color: '#334155', lineHeight: 1.5, padding: '3px 0', display: 'flex', gap: 6 }}>
                <span style={{ color: c.alerta ? '#b91c1c' : '#94a3b8', flexShrink: 0 }}>{c.alerta ? '⚠' : '•'}</span>
                <span><strong>{c.item}:</strong> <span style={{ color: c.valor.startsWith('não informado') || c.valor.startsWith('laudo cautelar não') ? '#94a3b8' : c.alerta ? '#b91c1c' : '#334155' }}>{c.valor}</span></span>
              </div>
            ))}
          </div>

          {/* Ações — nenhuma no link compartilhado (acervo não é público: sem leiloeiro, sem análise). */}
          {!compartilhado && (<>
          {semPlano ? (
            <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 12, padding: '13px 14px' }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#1e3a8a' }}>Gere o relatório e desbloqueie o leiloeiro</div>
              <div style={{ fontSize: 12.5, color: '#334155', marginTop: 4, lineHeight: 1.5 }}>
                Com o Investidor Pro você vê quem é o leiloeiro, abre o lote, os documentos e o endereço do pátio, e gera o relatório por IA deste carro (10 por mês). O mesmo plano vale para imóveis.
              </div>
              <button onClick={desbloquear} style={{ marginTop: 10, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '12px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>
                <Lock size={15} /> {precoVeicLabel ? `Desbloquear por ${precoVeicLabel}` : 'Desbloquear o leiloeiro'}
              </button>
              {/* EXEMPLO ESTÁTICO do relatório por IA (25/10, dono): mostra o que o plano entrega sem usar
                  dado real — nenhum lote, leiloeiro, placa ou valor daqui sai do acervo. */}
              <div style={{ marginTop: 12, background: 'white', border: '1px dashed #93c5fd', borderRadius: 10, padding: '11px 12px' }}>
                <div style={{ fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>Exemplo ilustrativo · veículo fictício</div>
                <div style={{ fontSize: 13, fontWeight: 900, color: '#15803d', marginTop: 5 }}>Recomendação: vale o lance até R$ 38.500</div>
                <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.55, marginTop: 4 }}>
                  FIPE de referência R$ 52.000 · comissão do leiloeiro e taxas de pátio somadas ao custo · débitos do edital listados (ex.: IPVA em aberto a cargo do arrematante) · reparos estimados pelas fotos · margem de revenda no teto do lance.
                </div>
                <div style={{ fontSize: 12, color: '#b45309', marginTop: 4 }}>⚠ Ponto de atenção do exemplo: sinistro de média monta, exige vistoria antes do lance.</div>
                <button onClick={desbloquear} style={{ marginTop: 8, background: 'none', border: 'none', padding: 0, color: '#0D63DB', fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}>
                  Gerar este relatório para este carro →
                </button>
              </div>
            </div>
          ) : (
          <a href={v.link_lote || undefined} target="_blank" rel="noopener noreferrer"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '11px 16px', background: v.link_lote ? '#0D63DB' : '#e2e8f0', color: v.link_lote ? 'white' : '#94a3b8', borderRadius: 10, fontSize: 13, fontWeight: 700, textDecoration: 'none', pointerEvents: v.link_lote ? 'auto' : 'none' }}>
            Ver no leiloeiro <ExternalLink size={14} />
          </a>
          )}

          {podeSinalizarArremate && (
            arremate.estado === 'ok'
              ? <div style={{ padding: '11px 14px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, fontSize: 12.5, color: '#166534', fontWeight: 600 }}>✓ {arremate.msg}</div>
              : <>
                  <button onClick={() => sinalizarArremateVeiculo(v)} disabled={arremate.estado === 'enviando'} title="Registrar que você arrematou este veículo"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '11px 16px', background: '#16a34a', color: 'white', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                    {arremate.estado === 'enviando' ? <Loader2 size={14} className="animate-spin" /> : '🏁'} Arrematei este veículo
                  </button>
                  {arremate.estado === 'erro' && <div style={{ fontSize: 12, color: '#dc2626' }}>{arremate.msg}</div>}
                </>
          )}

          {/* Proposta de compra direta (veio do card da busca, 30/09) — só lote SEM LANCE apurado. */}
          {podeProporVeiculo(v, role) && (
            <button onClick={() => setPropondo(true)} title="Propor compra direta ao leiloeiro — leilão já ocorreu sem comprador"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '11px 16px', background: '#6d28d9', color: 'white', border: 'none', borderRadius: 10, fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
              <Mail size={14} /> Propor compra ao leiloeiro
            </button>
          )}
          {propondo && <PropostaVeiculoModal veiculo={v} onFechar={() => setPropondo(false)} />}

          {/* Solicitar análise (21/09, pedido do dono: "assim como os imóveis") — condição do
              veículo + FIPE + veredito, num relatório só (ver api/gerar-analise-veiculo.js).
              Sem ramo de cliente/visitante aqui: a rota (App.jsx) já é exclusiva
              admin/analista — quem chegou nesta tela sempre pode gerar. */}
          {/* Encerrado SEM LANCE (proposta de compra direta) → equipe gera o relatório para negociar (30/09). */}
          {semPlano ? null : leilaoEncerrado && !podeProporVeiculo(v, role) ? (
            <div style={{ padding: '13px 14px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 12, fontSize: 12.5, color: '#9a3412', lineHeight: 1.55 }}>
              <strong>Leilão encerrado.</strong> Como não é mais possível dar lance, o relatório não é gerado para este veículo.
            </div>
          ) : (
            <>
              <button onClick={() => nav(`/analise-veiculo?veiculo=${encodeURIComponent(v.id)}`, { state: { veiculo: v, deBusca: !!loc.state?.deBusca } })}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '13px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
                <BarChart2 size={15} /> {rotuloAnalise}
              </button>
              {saldoAnalise && (
                <div style={{ marginTop: 7, textAlign: 'center', fontSize: 11.5, color: '#64748b', fontWeight: 600 }}>{saldoAnalise}</div>
              )}
            </>
          )}
          </>)}
        </div>
      </div>

      {/* ONDE ESTÁ O VEÍCULO (24/09, pedido do dono: "dar atenção a informar endereço do pátio") */}
      <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16 }}>
        <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>📍 Local do veículo (pátio)</div>
        {patio.endereco && <div style={{ fontSize: 14.5, fontWeight: 800, color: '#111111', textTransform: 'capitalize' }}>{patio.endereco}</div>}
        {patio.cidade && <div style={{ fontSize: 13, color: '#475569', marginTop: 2 }}>{patio.cidade}</div>}
        {patio.origem && <div style={{ fontSize: 11.5, color: '#94a3b8', marginTop: 4 }}>{patio.origem}{patio.mapaAproximado ? ' · mapa pela coordenada informada (aproximado)' : ''}</div>}
        {v.status_patio === 'confirmado' && <div style={{ fontSize: 12, color: '#15803d', fontWeight: 700, marginTop: 6 }}>✓ Bem já recolhido em pátio (não está com o executado)</div>}
        {v.status_patio === 'nao_confirmado' && (
          <div style={{ fontSize: 12, color: '#92400e', fontWeight: 700, marginTop: 6, background: '#fef3c7', padding: '6px 10px', borderRadius: 8, lineHeight: 1.45 }}>
            ⚠ Pátio não confirmado — não há sinal de que o bem esteja com o devedor ou precise ser retomado, mas o leiloeiro não confirma que já foi recolhido. Confira no edital antes do lance.
          </div>
        )}
        {v.status_patio === 'indefinido' && (
          <div style={{ fontSize: 12, color: '#9a3412', fontWeight: 700, marginTop: 6, background: '#ffedd5', padding: '6px 10px', borderRadius: 8, lineHeight: 1.45 }}>
            ⚠ Localização não confirmada: pergunte ao leiloeiro onde está o carro. Não achamos no anúncio se ele já foi recolhido; pode ainda estar com o devedor e precisar ser retomado.
          </div>
        )}
        {patio.mapaUrl && (
          <a href={patio.mapaUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 10, fontSize: 13, fontWeight: 700, color: '#0D63DB', textDecoration: 'none' }}>
            <MapPin size={14} /> Abrir no mapa
          </a>
        )}
        {semPlano && <div style={{ fontSize: 12, color: '#1d4ed8', marginTop: 8, fontWeight: 700 }}>🔒 O endereço do pátio e os documentos do lote são liberados no Investidor Pro.</div>}
        <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 10, lineHeight: 1.5 }}>Visitação e retirada são agendadas com o leiloeiro — confira dia e horário no edital ou na página do lote.</div>
      </div>

      {(v.forma_pagamento || opcionais.length > 0) && (
        <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16 }}>
          <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>Condições e itens informados pelo leiloeiro</div>
          {v.forma_pagamento && <div style={{ fontSize: 13.5, color: '#334155' }}>Pagamento: <strong>{PAGAMENTO[v.forma_pagamento] || v.forma_pagamento}</strong></div>}
          {opcionais.length > 0 && <div style={{ fontSize: 13, color: '#475569', marginTop: 6 }}>Opcionais: {opcionais.join(' · ')}</div>}
        </div>
      )}

      {!compartilhado && anexos.length > 0 && (
        <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16 }}>
          <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}>Documentos do lote ({anexos.length})</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {anexos.map((a, i) => (
              <a key={i} href={a.url} target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#0D63DB', textDecoration: 'none', fontWeight: 600 }}>
                <FileText size={14} /> {a.nome && a.nome !== 'Outro' ? a.nome : (a.tipo && a.tipo !== 'outro' ? a.tipo : `Documento ${i + 1}`)}
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Enviar e-mail — só equipe (jurídico ou o leiloeiro deste lote), mesmo componente de
          ImovelDetalhe.jsx/Caso.jsx. Sem cliente/caso nesta tela (mesmo lote pode interessar a
          vários clientes) — só os anexos do lote. */}
      {!compartilhado && ROLES_STAFF.includes(role) && (
        <EnviarEmailCasoLote veiculoId={v.id} cardStyle={{ background: 'white', borderRadius: 12, border: '1px solid #e2e8f0', padding: 16 }} />
      )}

      {v.descricao && (
        <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: 16 }}>
          <div style={{ fontSize: 11, color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>Descrição do leiloeiro</div>
          <DescricaoOrganizada texto={v.descricao} />
        </div>
      )}
    </div>
  );
}
