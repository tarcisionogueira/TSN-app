import React, { useState, useEffect, useRef } from 'react';
import { MessageCircle, CheckCircle2, Send, Paperclip, Bot, Loader2, UserCheck, RefreshCw, AlertCircle, Clock, User, Mail, Megaphone, Phone, CalendarDays, BarChart3, ClipboardList, Bell, MoreVertical, Plus, Camera, FileText, ChevronLeft } from 'lucide-react';
import AlertasCentral from '../components/AlertasCentral';
import DossieCliente from '../components/DossieCliente';
import LigacaoWa from '../components/LigacaoWa';
import ArquivosWhatsapp from '../components/ArquivosWhatsapp';
import { supabase } from '../utils/supabase';
import { useAuth } from '../contexts/AuthContext';
import { apiCall } from '../utils/apiCall';
import ConviteParceiro from '../components/ConviteParceiro';
import EmailHtml from '../components/EmailHtml';
import MidiaWa, { especieDaMidia, textoSemMarcador } from '../components/MidiaWa';
import { autocorrigir } from '../utils/autocorrigir';
import { lerRascunho, salvarRascunho } from '../utils/rascunhos';
import RespostasProntas from '../components/RespostasProntas';
import CaixaEmail from '../components/CaixaEmail';
import { irAoTopo } from '../utils/telaDeApp';
import PainelAbordagens from '../components/PainelAbordagens';
import CampanhasWa from '../components/CampanhasWa';
import { useIsMobile } from '../utils/useIsMobile';
import { useLocation } from 'react-router-dom';
import { ACEITA_DOCUMENTO } from '../utils/arquivo';
import { recarregaAgrupada } from '../utils/recarregaAgrupada';
import { semMarkdown } from '../utils/semMarkdown';
import ModelosWhatsapp from '../components/ModelosWhatsapp';
import LinksVendaAtendimento, { linkAgenda, fraseDoLink, contarUsoAtalho } from '../components/LinksVendaAtendimento';
import AgendaReunioes from '../components/AgendaReunioes';
import GarantiaCampanha from '../components/GarantiaCampanha';
import { ehAppInstalado, instalarAppAtendimento, noEnderecoDoApp } from '../utils/manifestoAtendimento';

const STATUS_CFG = {
  // 18/08: NÓS começarmos a conversa não abre chamado. Dois criadores caem aqui — a saudação
  // proativa da IA (27 dos 27 "abertos" eram ela, com zero mensagem do cliente) e o canal do
  // /caso, criado ao ABRIR a página (era o "1 EM AT.": zero mensagens, nenhum atendente).
  // Seguem visíveis na aba "Todos" — é bom ver que o canal existe —, mas não são fila e não
  // têm SLA. O gatilho `promove_saudacao` transforma em 'aberto' quando o CLIENTE fala.
  saudacao:             { label: 'Sem interação',      cor: '#7c3aed', bg: '#f3e8ff' },
  aberto:               { label: 'Aberto',             cor: '#10b981', bg: '#d1fae5' },
  aguardando_atendente: { label: 'Aguarda atendente',  cor: '#f59e0b', bg: '#fef3c7' },
  em_atendimento:       { label: 'Em atendimento',     cor: '#0D63DB', bg: '#dbeafe' },
  finalizado:           { label: 'Finalizado',         cor: '#64748b', bg: '#f1f5f9' },
};

// Texto plano com quebras preservadas e URLs clicáveis. Era `{m.conteudo}` num <div>
// comum: o HTML colapsa \n em espaço e um e-mail de 4 linhas virava uma linha só.
// Linkificação por SPLIT (nunca innerHTML): o texto continua texto, só a URL vira <a>.
// ÁUDIO DO WHATSAPP (12/12, dono: "prefiro a transcrição"). A fala transcrita já vem no texto da mensagem; aqui só
// aparece quando NÃO há transcrição: diz isso e oferece transcrever de novo pelo original (/api/wa-audio, só equipe).
// O gatilho do banco atualiza a mensagem do chamado quando a transcrição chega.
function AudioWa({ msgId, conteudo }) {
  const [estado, setEstado] = useState({ fase: 'parado' });
  const [causa, setCausa] = useState(null); // por que não há transcrição (24/12: dizia "não encontrou fala" sem ter ouvido)
  const transcrito = String(conteudo || '').replace(/\s+/g, '').length > '[áudio]'.length;
  useEffect(() => {
    if (transcrito || !msgId) return undefined;
    let vivo = true;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const r = await fetch(`/api/wa-audio?id=${encodeURIComponent(msgId)}&motivo=1`, { headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {} });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (vivo) setCausa(j);
      } catch (e) { console.warn('[atendimento] motivo do áudio não lido:', e?.message || e); }
    })();
    return () => { vivo = false; };
  }, [msgId, transcrito]);
  if (transcrito) return null;
  async function transcrever() {
    setEstado({ fase: 'carregando' });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch(`/api/wa-audio?id=${encodeURIComponent(msgId)}`, { method: 'POST', headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {} });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setEstado({ fase: 'erro', motivo: j.error || `HTTP ${r.status}` }); return; }
      setEstado(j.texto ? { fase: 'ok', texto: j.texto } : { fase: 'vazio', kb: j.kb });
    } catch (e) {
      setEstado({ fase: 'erro', motivo: e?.message || 'falha de rede' });
    }
  }
  if (estado.fase === 'ok') return <div style={{ marginTop: 6, fontSize: 13 }}>{estado.texto}</div>;
  return (
    <div style={{ marginTop: 6, fontSize: 11, color: '#64748b' }}>
      {estado.fase === 'vazio'
        ? (estado.kb <= 4
          ? 'Áudio de menos de 2 segundos, sem fala (provável toque sem querer no microfone).'
          : `Transcrito de novo: o áudio não tem fala compreensível (cerca de ${Math.max(1, Math.round(estado.kb / 2))} s).`)
        : causa?.falhou ? `Transcrição não feita: ${causa.motivo}`
        : causa?.motivo ? `Sem transcrição: ${causa.motivo}`
        : 'Este áudio ainda não foi transcrito.'}
      {estado.fase !== 'vazio' && (
        <button onClick={transcrever} disabled={estado.fase === 'carregando'}
          style={{ marginLeft: 6, fontSize: 11, color: '#0D63DB', background: 'none', border: '1px solid #cbd5e1', borderRadius: 8, padding: '2px 8px', cursor: 'pointer' }}>
          {estado.fase === 'carregando' ? 'Transcrevendo…' : 'Transcrever de novo'}
        </button>
      )}
      {estado.fase === 'erro' && <div style={{ color: '#b91c1c', marginTop: 4 }}>{/^não consegui/i.test(estado.motivo) ? estado.motivo : `Não consegui: ${estado.motivo}`}</div>}
    </div>
  );
}

function TextoComLinks({ texto }) {
  const partes = String(texto || '').split(/(https?:\/\/[^\s<>"')\]]+)/g);
  return (
    <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'break-word' }}>
      {partes.map((p, i) => i % 2
        ? <a key={i} href={p} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB' }}>{p}</a>
        : p)}
    </span>
  );
}

// TEMPERATURA DO LEAD (10/12; critérios do dono em 11/12): sai da INTERAÇÃO na conversa, pela regra do banco
// `chamado_temperatura_atualizar` (recalcula a cada 5 min e a cada mensagem). A leitura da IA entra só como sinal de
// intenção de compra. O operador pode trocar à mão (temperatura_origem='operador'); a marcação dele vale 7 dias.
// `criterio` é o MESMO texto da regra `atendimento.temperatura_lead` — mudou lá, mude aqui.
const TEMPERATURAS = {
  quente: { label: 'Quente', emoji: '🔥', cor: '#b91c1c', bg: '#fee2e2', criterio: 'Está conversando: respondeu nas últimas 48 h e já mandou 2 ou mais mensagens. Ou pediu preço, link ou pagamento e respondeu nesta semana.' },
  morno:  { label: 'Morno',  emoji: '🌤️', cor: '#b45309', bg: '#fef3c7', criterio: 'Respondeu, mas só uma vez até agora, ou parou de responder há 2 a 7 dias.' },
  frio:   { label: 'Frio',   emoji: '❄️', cor: '#1d4ed8', bg: '#dbeafe', criterio: 'Nunca respondeu, está sem responder há mais de 7 dias ou pediu para não receber mensagens.' },
};

// Segmento do solicitante — para priorizar e organizar a fila.
// Ordem = prioridade de atendimento (do cliente mais valioso ao curioso).
const SEGMENTOS = {
  interno:     { label: 'Interno / Jurídico', curto: 'Interno', cor: '#0f766e', bg: '#ccfbf1' },
  clube:       { label: 'Leilão Club',   curto: 'Club',      cor: '#7c3aed', bg: '#f3e8ff' },
  assessorado: { label: 'Assessorado',   curto: 'Assessor.', cor: '#b45309', bg: '#fef3c7' },
  investidor:  { label: 'Investidor Pro', curto: 'Inv. Pro', cor: '#0D63DB', bg: '#dbeafe' },
  explorador:  { label: 'Explorador',    curto: 'Explorad.', cor: '#0891b2', bg: '#cffafe' },
  curioso:     { label: 'Curioso',       curto: 'Curioso',   cor: '#64748b', bg: '#f1f5f9' },
  outro:       { label: 'Outro',         curto: 'Outro',     cor: '#94a3b8', bg: '#f8fafc' },
};
const ORDEM_SEG = ['interno', 'clube', 'assessorado', 'investidor', 'explorador', 'curioso'];
// Resolve o segmento de um chamado (curioso = sem cadastro).
const segOf = c => c.segmento || (c.user_id ? 'outro' : 'curioso');

// POTENCIAL (17/12, regra escolhida pelo dono). Os sinais vêm de chamados_potencial (interesse lido pela IA na
// conversa + caminho aprender/arrematar); a regra fica aqui, à vista:
//   Assessoria = pediu assessoria OU quer arrematar já (caminho 'arrematar').
//   Compra     = interesse em curso, e-book ou plano E interesse VALIDADO (17/12, dono pediu ajuste): a IA mandou a
//                escolha "Quero comprar · Falar com atendente", a pessoa pediu atendente sobre o produto, ou está quente
//                (pediu preço, link ou pagamento). Morno sozinho não conta mais: inflava a fila com lead de palestra.
// Assessoria vence quando os dois valem (é o ticket maior). Sem sinal legível, o chamado fica em "Sem sinal".
const POTENCIAIS = {
  assessoria: { label: 'Assessoria', emoji: '🏛️', cor: '#7c2d12', bg: '#ffedd5', criterio: 'Pediu assessoria ou quer arrematar já (não só aprender).' },
  compra:     { label: 'Compra',     emoji: '🛒', cor: '#166534', bg: '#dcfce7', criterio: 'Interesse validado em curso, e-book ou plano: recebeu a escolha comprar × atendente, pediu atendente sobre o produto ou está quente.' },
  sem:        { label: 'Sem sinal',  emoji: '',   cor: '#64748b', bg: '#f1f5f9', criterio: 'A IA ainda não leu interesse, ou a pessoa não está respondendo.' },
};
const INTERESSE_COMPRA = ['curso', 'ebook', 'investidor_pro', 'veiculos', 'combo'];
const potencialDe = (c) => {
  if (c.interesse === 'assessoria' || c.caminho === 'arrematar') return 'assessoria';
  if (INTERESSE_COMPRA.includes(c.interesse) && (c.validado || c.temperatura === 'quente')) return 'compra';
  return 'sem';
};

// Escopo de atendimento por papel (espelha a RLS no banco).
// null = vê todos. [] = não atende clientes (canal interno).
const ESCOPO_PAPEL = {
  admin: null,
  consultor: ['curioso', 'explorador', 'outro'], // não-clientes (Comercial)
  analista: ['investidor', 'assessorado', 'clube', 'interno'], // clientes + jurídico interno
  advogado: [], // responde por e-mail; não acessa o painel de clientes
};

// Coluna da fila e painel da conversa no computador (13/12): presos abaixo do cabeçalho do site, com a altura da
// tela, cada um com a própria rolagem — clicar numa conversa ou rolar uma não mexe na outra nem na página.
// O topo é a altura REAL do cabeçalho (ele cresce com a faixa de modo suporte/simulação); sem cabeçalho, 12 px.
function useTopoFixo() {
  const [topo, setTopo] = useState(76);
  useEffect(() => {
    const h = document.querySelector('header');
    if (!h) { setTopo(12); return undefined; }
    const medir = () => setTopo(Math.round(h.getBoundingClientRect().height) + 12);
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(h);
    return () => ro.disconnect();
  }, []);
  return topo;
}
// 14/12 (dono, "como o WhatsApp"): no computador a tela de chamados tem a ALTURA DA JANELA e a página não rola.
// Antes as colunas eram `sticky`: só prendiam depois que a página rolava passando o menu e as faixas de cima, então
// a página inteira subia e descia junto. Agora a fila e a conversa (ou os links) rolam só por dentro, e
// `overscroll-behavior: contain` impede que o fim de uma lista empurre a página.
const PAINEL_FIXO = { height: '100%', minHeight: 0, overscrollBehavior: 'contain' };

export default function Atendimento() {
  const { user, role, roleSimulado, impersonate, nome: nomePerfil } = useAuth();
  // Papel de ATENDIMENTO: o papel REAL do atendente — ou o simulado, quando o admin escolhe ver
  // a fila como consultor/analista (isso é o propósito da simulação).
  // NÃO usar `effectiveRole`: ele também carrega a PERSONIFICAÇÃO de um cliente (iniciarSuporte,
  // usado ao abrir a ficha/360). Como 'explorador'/'assessorado' não existem em ESCOPO_PAPEL, o
  // `?? []` zerava o escopo e a fila inteira sumia — bastava o admin ter aberto a ficha de um
  // cliente e não ter encerrado o suporte para o painel dizer "Você não recebe chamados de
  // clientes por aqui" com 7 chamados abertos no banco. Personificar um cliente serve para VER o
  // app como ele; não pode tirar o atendente da própria fila.
  const papelAtendimento = (role === 'admin' && roleSimulado) ? roleSimulado : role;
  // PWA próprio da tela (10/12, dono: "entrar direto, como o WhatsApp"): enquanto esta tela está
  // aberta, o manifesto da página é o do app "BidPro Atendimento" (start_url = /#/atendimento).
  // `?? []` AQUI INVERTIA O ADMIN (17/08). Nesta tabela `null` é um VALOR com significado —
  // "vê todos" — e `[]` significa o oposto, "não atende clientes". Como `??` considera `null`
  // nulo, `ESCOPO_PAPEL.admin` (null) virava `[]`: o admin era convertido no contrário do que
  // a própria tabela declara, dez linhas acima. A fila sumia inteira e o painel dizia
  // "Seu acesso (admin) é interno. Você não recebe chamados de clientes por aqui." — com 30
  // chamados pendentes no banco. Ficou invisível porque a mensagem é plausível: parece uma
  // regra de negócio, não um bug.
  // O teste certo é PRESENÇA DA CHAVE, não veracidade do valor: quem não está na tabela não
  // atende; quem está com `null` atende tudo.
  // MODO PARCEIRO COMERCIAL (F4, 21/08): quem tem a CAPACIDADE vendedor_tipo='consultor'
  // (role do plano intacto — explorador, investidor pro…) atende os chamados dos SEUS
  // leads de consórcio/home equity. A cerca real é a RLS (posse do lead via
  // chamados.lead_id); aqui o modo só ajusta a tela: escopo de segmento vira "todos"
  // (a RLS já entrega só o permitido) e a fila esconde os chamados em que ele é o
  // CLIENTE (esses moram em /meus-chamados).
  // undefined = carregando (não decide nada ainda); null = sem capacidade.
  const [vendedorTipo, setVendedorTipo] = useState(undefined);
  const papelEquipe = Object.prototype.hasOwnProperty.call(ESCOPO_PAPEL, papelAtendimento);
  const [temEnderecoEquipe, setTemEnderecoEquipe] = useState(undefined);
  useEffect(() => {
    if (!user?.id || !papelEquipe) { setTemEnderecoEquipe(false); return; }
    let vivo = true;
    supabase.from('equipe_email').select('endereco').eq('user_id', user.id).maybeSingle() // padrao-ok: endereço do ATENDENTE logado; erro = aba escondida e motivo no console
      .then(({ data, error }) => {
        if (!vivo) return;
        if (error) console.warn('[atendimento] endereço da equipe:', error.message);
        setTemEnderecoEquipe(!error && !!data?.endereco);
      });
    return () => { vivo = false; };
  }, [user?.id, papelEquipe]);
  useEffect(() => {
    if (!user) { setVendedorTipo(null); return; }
    if (papelEquipe) { setVendedorTipo(null); return; }  // equipe não precisa da sonda
    let vivo = true;
    supabase.from('perfis').select('vendedor_tipo').eq('id', user.id).maybeSingle()
      .then(({ data, error }) => { if (vivo) setVendedorTipo(error ? null : (data?.vendedor_tipo || null)); })
      .catch(() => { if (vivo) setVendedorTipo(null); });
    return () => { vivo = false; };
  }, [user, papelEquipe]);
  const ehComercial = !papelEquipe && vendedorTipo === 'consultor';
  const [meusLeadIds, setMeusLeadIds] = useState(null); // Set de leads do parceiro (modo comercial)
  useEffect(() => {
    if (!ehComercial) { setMeusLeadIds(null); return; }
    let vivo = true;
    supabase.rpc('comercial_meus_leads')
      .then(({ data, error }) => { if (vivo && !error && Array.isArray(data)) setMeusLeadIds(new Set(data.map(l => l.id))); })
      .catch(() => {});
    return () => { vivo = false; };
  }, [ehComercial]);

  const escopo = papelEquipe ? ESCOPO_PAPEL[papelAtendimento]
    : ehComercial ? null            // RLS restringe as linhas; segmento não filtra por cima
    : []; // papéis fora da lista (e sem capacidade) não atendem
  const segsVisiveis = (escopo === null ? ORDEM_SEG : ORDEM_SEG.filter(s => escopo.includes(s)));
  const [chamados, setChamados] = useState([]);
  // FILA EM ABAS (14/12, arena do Atendimento, fatia 1): Esperando (padrão) · Abertas · Finalizadas. "Esperando" e
  // "Abertas" leem os mesmos chamados pendentes; "Finalizadas" lê os encerrados.
  const [aba, setAba] = useState('esperando');
  const filtro = aba === 'finalizadas' ? 'finalizado' : 'pendentes';
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  // A consulta da última mensagem falhou: não dá para saber quem espera (nunca mostrar 0 nesse caso).
  const [erroUlt, setErroUlt] = useState('');
  const esperandoConhecidoRef = useRef(null);   // última contagem confiável (as Finalizadas não trazem os pendentes)
  const primeiraCargaRef = useRef(true);
  const [segFiltro, setSegFiltro] = useState('todos');
  const [tempFiltro, setTempFiltro] = useState('todas');
  const [potFiltro, setPotFiltro] = useState('todos');
  const [erroPot, setErroPot] = useState('');
  const [atendFiltro, setAtendFiltro] = useState('todos');
  const [chamadoAtivo, setChamadoAtivo] = useState(null);
  // Celular (24/09): uma coluna só — ou a fila, ou a conversa. Lado a lado, a conversa
  // ficava cortada para fora da tela e o seletor de modo esticava com a altura da grade.
  const estreito = useIsMobile(900);
  const [mensagens, setMensagens] = useState([]);
  const [perfilWa, setPerfilWa] = useState(null);
  // 11/12 (dono): cada versão do perfil que a IA levantou (wa_perfil_historico, nunca apaga).
  const [perfilWaHist, setPerfilWaHist] = useState([]);
  const [dossieAberto, setDossieAberto] = useState(false);
  // 19/12 (dono): histórico da MESMA conversa anterior a este chamado (chamados antigos nasciam separados) e, no
  // celular, o cabeçalho compacto com detalhes recolhidos e a folha "+" de atalhos, no jeito do WhatsApp.
  const [histAnterior, setHistAnterior] = useState(null);   // null = não se aplica/carregando · { itens, erro }
  const [verHistAnt, setVerHistAnt] = useState(false);
  const [detalhesCel, setDetalhesCel] = useState(false);
  const [folhaMais, setFolhaMais] = useState(false);
  const cameraRef = useRef();
  // Ligação pelo WhatsApp (15/12): guarda PARA QUEM, separado da conversa aberta — trocar de conversa não derruba.
  const [ligarPara, setLigarPara] = useState(null);
  const [arquivosWaAberto, setArquivosWaAberto] = useState(false);
  const [texto, setTexto] = useState('');
  // Estado da conversa de WhatsApp (14/12, fatia 2 da arena): canal, última mensagem da pessoa e pausa da IA —
  // é o que diz QUEM conduz e se a janela de 24 h está aberta. `agoraTick` faz o aviso envelhecer sozinho.
  const [estadoWa, setEstadoWa] = useState(null);
  const [agoraTick, setAgoraTick] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setAgoraTick(Date.now()), 30000); return () => clearInterval(t); }, []);
  const [atalho, setAtalho] = useState(null);
  // Lido ao abrir e de novo a cada mensagem nova da conversa: a marca do responder ("aguardando humano" ×
  // "humano respondeu") muda quando a pessoa escreve. Ilegível fica `null`: a tela NÃO afirma "janela aberta"
  // nem "IA conduz" sem saber (o servidor ainda recusa fora da janela).
  const idWaAtivo = chamadoAtivo?.canal === 'whatsapp' ? chamadoAtivo.id : null;
  useEffect(() => {
    if (!idWaAtivo) return undefined;
    let vivo = true;
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('wa_situacao_do_chamado', { p_chamado: idWaAtivo });
      if (!vivo) return;
      if (error) console.error('[atendimento] situação do WhatsApp:', error.message);
      else setEstadoWa(data || null);
    }, mensagens.length ? 1500 : 0);   // 1,5 s: dá tempo de o responder marcar a mensagem que acabou de chegar
    return () => { vivo = false; clearTimeout(t); };
  }, [idWaAtivo, mensagens.length]); // aba de atalhos aberta na conversa: 'links' | 'modelos' | null
  const [verLinksVenda, setVerLinksVenda] = useState(false); // celular, sem conversa aberta: lista de links de venda
  const [novaConversa, setNovaConversa] = useState(false);
  const [destinoNova, setDestinoNova] = useState('pessoa');
  const [campanhasVer, setCampanhasVer] = useState(0);
  const [anexos, setAnexos] = useState([]);
  const [enviando, setEnviando] = useState(false);
  const [loading, setLoading] = useState(true);
  const [erroFila, setErroFila] = useState('');   // 13/12: leitura da fila falhou ≠ fila vazia
  const abrirSeqRef = useRef(0);                  // 13/12: descarta a resposta de um chamado que já não está aberto
  const [busca, setBusca] = useState('');
  // Caixa de e-mail da equipe (23/09): mesma régua de `pode_caixa_email()` no banco — equipe
  // de atendimento, menos advogado (a caixa mistura privacidade@ e devolutivas de outros casos).
  const loc = useLocation();
  // Endereço de e-mail clicado numa mensagem chega como `?escrever=` — abre direto na caixa.
  // 21/10: `?modo=email` abre a caixa SEM rascunho (link "Abrir a caixa" do e-mail de cobrança,
  // que apontava para `#/caixa`, rota inexistente que caía na home).
  const abreCaixa = (search) => { const q = new URLSearchParams(search); return !!q.get('escrever') || q.get('modo') === 'email'; };
  // 11/12 (dono): o menu é de TELAS — cada botão mostra só a sua tela ('chamados' | 'email' | 'campanhas' |
  // 'painel'). Antes Campanhas e Painel abriam EMPILHADOS sobre a fila, como filtros acumulados.
  // 11/12: o push de falha abre ?modo=alertas direto na central.
  const modoDaUrl = (search) => (abreCaixa(search) ? 'email' : new URLSearchParams(search).get('modo') === 'alertas' ? 'alertas' : new URLSearchParams(search).get('modo') === 'agenda' ? 'agenda' : null);
  const [modo, setModo] = useState(() => modoDaUrl(loc.search) || 'chamados');
  useEffect(() => { const m = modoDaUrl(loc.search); if (m) setModo(m); }, [loc.search]);
  const [agendaPara, setAgendaPara] = useState(null);   // 23/12: conversa de onde se pediu "Reunião"
  const fileRef = useRef();
  const msgEndRef = useRef();
  // Caixa que ROLA a conversa (13/12, dono: "clico numa conversa e a tela inteira sobe e desce, a lista da esquerda
  // junto"). `scrollIntoView` rolava TODOS os contêineres até a última mensagem, inclusive a página — e a fila ia
  // junto. Agora só esta caixa rola; a página e a fila ficam paradas, como no WhatsApp.
  const msgBoxRef = useRef();
  // Correção automática ao digitar (14/12, dono): o Backspace logo depois de uma correção devolve o que foi digitado.
  const desfazerRef = useRef(null);
  // RASCUNHO POR CONVERSA (14/12, arena): cada conversa guarda o que foi digitado e não enviado. Trocar de conversa salva
  // o rascunho da anterior e traz o da nova (antes o texto do Felipe aparecia na conversa seguinte e o Enter mandava
  // para a pessoa errada). Texto vai para o aparelho (sobrevive a recarregar); anexo fica só na memória da aba.
  const rascunhosRef = useRef(new Map());      // id -> { texto, anexos } da sessão
  const idRascunhoRef = useRef(null);          // conversa dona do texto que está no campo
  const campoAtualRef = useRef({ texto: '', anexos: [] });
  const campoRef = useRef(null);
  // Celular/toque: Enter quebra linha e só o botão envia (o Enter do teclado do celular mandava meia frase).
  const toque = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
  const enterEnvia = !(estreito || toque);
  campoAtualRef.current = { texto, anexos };
  useEffect(() => {
    const anterior = idRascunhoRef.current; const novo = chamadoAtivo?.id || null;
    if (anterior === novo) return;
    if (anterior) {
      const { texto: t, anexos: a } = campoAtualRef.current;
      rascunhosRef.current.set(anterior, { texto: t, anexos: a });
      salvarRascunho(anterior, t);
    }
    idRascunhoRef.current = novo;
    const daSessao = novo ? rascunhosRef.current.get(novo) : null;
    desfazerRef.current = null;
    setTexto(daSessao ? daSessao.texto : (novo ? lerRascunho(novo) : ''));
    setAnexos(daSessao ? daSessao.anexos : []);
  }, [chamadoAtivo?.id]);
  // Guarda o texto no aparelho enquanto digita (com folga de 400 ms), para não perder ao recarregar ou fechar o app.
  useEffect(() => {
    const id = idRascunhoRef.current; if (!id) return undefined;
    const t = setTimeout(() => salvarRascunho(id, texto), 400);
    return () => clearTimeout(t);
  }, [texto]);
  // O campo cresce com o texto, de 1 (celular) ou 2 linhas até 6, e depois rola por dentro.
  useEffect(() => {
    const el = campoRef.current; if (!el) return;
    el.style.height = 'auto';
    const linha = parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.style.height = `${Math.min(el.scrollHeight, Math.round(linha * 6 + 20))}px`;
  }, [texto, chamadoAtivo?.id]);
  const topoFixo = useTopoFixo();
  // CELULAR COMO O APP DO WHATSAPP (14/12, dono): tocar na conversa abre ela em TELA CHEIA, com "voltar" no topo.
  // A conversa ganha uma entrada no histórico: o voltar do navegador e o gesto de arrastar da borda no iPhone fecham a
  // conversa e devolvem à fila, em vez de sair da página. No app instalado (sem gesto do Safari) o arrasto da borda
  // esquerda é tratado aqui.
  const telaCheiaCel = estreito && !!chamadoAtivo;
  const arrastoRef = useRef(null);
  useEffect(() => {
    if (!telaCheiaCel) return undefined;
    window.history.pushState({ ...(window.history.state || {}), atdConversa: true }, '');
    const aoVoltar = () => setChamadoAtivo(null);
    window.addEventListener('popstate', aoVoltar);
    return () => window.removeEventListener('popstate', aoVoltar);
  }, [telaCheiaCel, chamadoAtivo?.id]);
  const fecharConversaCel = () => {
    if (window.history.state?.atdConversa) window.history.back();
    else setChamadoAtivo(null);
  };
  const arrastoInicio = (e) => { const t = e.touches[0]; arrastoRef.current = t.clientX < 32 ? { x: t.clientX, y: t.clientY } : null; };
  const arrastoFim = (e) => {
    const a = arrastoRef.current; arrastoRef.current = null;
    const t = e.changedTouches[0];
    if (a && t.clientX - a.x > 80 && Math.abs(t.clientY - a.y) < 70) fecharConversaCel();
  };

  const nomeAtendente = nomePerfil || user?.user_metadata?.nome || user?.email?.split('@')[0] || 'Atendente';

  useEffect(() => { carregarChamados(); }, [filtro]);
  useEffect(() => { const el = msgBoxRef.current; if (el) el.scrollTop = el.scrollHeight; }, [mensagens]);

  // Realtime: novos chamados e atualizações
  useEffect(() => {
    const recarregar = recarregaAgrupada(carregarChamados);
    const ch = supabase.channel('fila-suporte')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chamados' }, (p) => {
        recarregar();
        if (p.new?.id) setChamadoAtivo(prev => prev?.id === p.new.id ? { ...prev, ...p.new } : prev);
      })
      .subscribe();
    return () => { recarregar.cancelar(); supabase.removeChannel(ch); };
  }, [filtro]);

  // RESSINCRONIZAR (19/12, pendência #685): no celular o realtime cai calado com o app em segundo plano ou sem rede,
  // e o que chegou nesse meio-tempo nunca aparece. Ao voltar (aba visível, rede de volta ou canal reconectado), relê a
  // fila e a conversa aberta. Leitura que falha não apaga o que está na tela.
  const ativoRef = useRef(null);
  ativoRef.current = chamadoAtivo;
  const ressincRef = useRef(null);
  ressincRef.current = async () => {
    carregarChamados();
    const c = ativoRef.current; if (!c) return;
    const { data, error } = await supabase.from('chamados_mensagens').select('*').eq('chamado_id', c.id).order('criado_em', { ascending: true });
    if (error) { console.warn('[atendimento] ressincronizar conversa:', error.message); return; }
    if (ativoRef.current?.id === c.id) setMensagens(data || []);
    const { data: ch, error: eCh } = await supabase.from('chamados').select('*').eq('id', c.id).maybeSingle();
    if (eCh) console.warn('[atendimento] ressincronizar chamado:', eCh.message);
    else if (ch && ativoRef.current?.id === c.id) setChamadoAtivo((prev) => (prev?.id === ch.id ? { ...prev, ...ch } : prev));
  };
  useEffect(() => {
    let ultima = 0;
    const agora = () => { if (Date.now() - ultima < 3000) return; ultima = Date.now(); ressincRef.current?.(); };
    const vis = () => { if (document.visibilityState === 'visible') agora(); };
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', agora);
    window.addEventListener('focus', agora);
    return () => { document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', agora); window.removeEventListener('focus', agora); };
  }, []);

  // Realtime: mensagem nova em QUALQUER conversa sobe a conversa na fila (14/12, dono).
  useEffect(() => {
    let caiu = false;
    const ch = supabase.channel('fila-mensagens')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chamados_mensagens' }, (p) => {
        const m = p.new; if (!m?.chamado_id) return;
        setChamados((cs) => cs.map((c) => (c.id === m.chamado_id
          ? { ...c, ...(/^📞 Autorizou a ligação/.test(m.conteudo || '') ? { liga_ate: new Date(Date.now() + 7 * 86400000).toISOString() } : /^📞 Não autorizou a ligação/.test(m.conteudo || '') ? { liga_ate: null } : {}), ult_em: m.criado_em, ult_autor: m.autor_tipo, ult_trecho: String(m.conteudo || '').replace(/\s+/g, ' ').slice(0, 90) } : c)));
      })
      // Canal que caiu e voltou: o que chegou enquanto estava fora não vem pelo realtime — relê.
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') { if (!caiu) console.warn('[atendimento] realtime caiu:', status); caiu = true; }
        else if (status === 'SUBSCRIBED' && caiu) { caiu = false; ressincRef.current?.(); }
      });
    return () => supabase.removeChannel(ch);
  }, []);

  // Realtime: mensagens do chamado ativo
  useEffect(() => {
    if (!chamadoAtivo) return;
    const ch = supabase.channel(`atend-msg-${chamadoAtivo.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chamados_mensagens', filter: `chamado_id=eq.${chamadoAtivo.id}` },
        p => setMensagens(prev => prev.find(m => m.id === p.new.id) ? prev : [...prev, p.new]))
      .subscribe();
    return () => supabase.removeChannel(ch);
  }, [chamadoAtivo?.id]);

  async function carregarChamados() {
    setLoading(true);
    let q = supabase.from('chamados').select('*').order('criado_em', { ascending: true });
    if (filtro === 'pendentes') q = q.in('status', ['aberto', 'aguardando_atendente', 'em_atendimento']);
    else if (filtro !== 'todos') q = q.eq('status', filtro);
    const { data, error } = await q;
    setErroFila(error ? (error.message || 'erro desconhecido') : '');
    if (error) console.error('[atendimento] fila:', error.message);
    if (!error) {
      // 14/12 (dono): a fila é como a do WhatsApp — a conversa com mensagem mais recente no alto (ordem no render).
      // A última mensagem de cada chamado vem numa consulta só; se falhar, a fila segue pela data do chamado.
      // 14/12 (dono): chamado de documentos SAI da fila enquanto espera o leiloeiro por e-mail; volta com o 🔔
      // (sem resposta em 2 dias úteis, resposta sem anexo ou incompleta) — quem devolve é chamados_doc_reavaliar.
      if (!(data || []).length) setErroUlt('');
      let lista = (data || []).filter((c) => filtro !== 'pendentes' || c.tipo !== 'documentos_leiloeiro' || c.precisa_dono);
      if (lista.length) {
        const idsWa = lista.filter((c) => c.canal === 'whatsapp').map((c) => c.id);
        const [{ data: ult, error: eUlt }, { data: lib, error: eLib }, { data: pot, error: ePot }] = await Promise.all([
          supabase.rpc('chamados_ultima_mensagem', { p_ids: lista.map((c) => c.id) }),
          idsWa.length ? supabase.rpc('wa_ligacao_liberadas', { p_ids: idsWa }) : { data: [], error: null },
          supabase.rpc('chamados_potencial_venda', { p_ids: lista.map((c) => c.id) }),
        ]);
        // Potencial (17/12). Ilegível: os chips de potencial avisam "não consegui ler" em vez de mostrar 0.
        setErroPot(ePot ? (ePot.message || 'erro desconhecido') : '');
        if (ePot) console.warn('[atendimento] potencial da fila:', ePot.message);
        else {
          const sinais = new Map((pot || []).map((p) => [p.chamado_id, p]));
          lista = lista.map((c) => { const p = sinais.get(c.id); return p ? { ...c, interesse: p.interesse, caminho: p.caminho, validado: !!p.validado } : c; });
        }
        // Quem já autorizou ligação (15/12). Ilegível: a fila segue sem a etiqueta, e o motivo fica no console.
        if (eLib) console.warn('[atendimento] autorizações de ligação:', eLib.message);
        const liberados = new Map((lib || []).map((l) => [l.chamado_id, l.liberada_ate]));
        lista = lista.map((c) => ({ ...c, liga_ate: liberados.get(c.id) || null }));
        setErroUlt(eUlt ? (eUlt.message || 'erro desconhecido') : '');
        if (eUlt) console.warn('[atendimento] última mensagem da fila (ordena pela data do chamado):', eUlt.message);
        else {
          const porId = new Map((ult || []).map((u) => [u.chamado_id, u]));
          lista = lista.map((c) => { const u = porId.get(c.id); return u ? { ...c, ult_em: u.ultima_em, ult_autor: u.autor_tipo, ult_trecho: u.trecho } : c; });
        }
      }
      setChamados(lista);
    }
    setLoading(false);
  }

  // Link direto (23/12): a fila do Início abre a própria conversa. /atendimento?chamado=<uuid>
  const chamadoDaUrl = new URLSearchParams(loc.search).get('chamado');
  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/i.test(chamadoDaUrl || '')) return;
    setModo('chamados');
    supabase.from('chamados').select('*').eq('id', chamadoDaUrl).maybeSingle().then(({ data, error }) => {
      if (error || !data) alert(`Não consegui abrir esta conversa${error ? ` (${error.message})` : ': ela não existe mais'}.`);
      else abrirChamado(data);
    });
  }, [chamadoDaUrl]);

  async function abrirDaAgenda(id) {
    const { data, error } = await supabase.from('chamados').select('*').eq('id', id).maybeSingle();
    if (error || !data) { alert(`Não consegui abrir esta conversa${error ? ` (${error.message})` : ''}.`); return; }
    setModo('chamados');
    abrirChamado(data);
  }

  async function abrirChamado(c) {
    const seq = ++abrirSeqRef.current;
    setChamadoAtivo(c);
    setPerfilWa(null);
    setPerfilWaHist([]);
    setEstadoWa(null);
    setDossieAberto(false);
    setAtalho(null);
    setMensagens([]);
    setHistAnterior(null); setVerHistAnt(false); setDetalhesCel(false); setFolhaMais(false);
    const { data, error: eMsg } = await supabase.from('chamados_mensagens').select('*')
      .eq('chamado_id', c.id).order('criado_em', { ascending: true });
    if (seq !== abrirSeqRef.current) return;   // o operador já abriu outro chamado
    if (eMsg) {
      console.error('[atendimento] mensagens:', eMsg.message);
      alert(`Não consegui carregar o histórico desta conversa (${eMsg.message}). Feche e abra de novo antes de responder.`);
    }
    setMensagens(data || []);
    // Conversa de WhatsApp: o perfil que a IA levantou (objetivo, região, capital, interesse…).
    if (c.canal === 'whatsapp') {
      const { data: p, error } = await supabase.rpc('wa_perfil_do_chamado', { p_chamado: c.id });
      if (seq !== abrirSeqRef.current) return;
      if (error) console.error('[atendimento] perfil do WhatsApp:', error.message);
      else setPerfilWa(Array.isArray(p) ? p[0] || null : null);
      const { data: hist, error: eHist } = await supabase.rpc('wa_perfil_historico_do_chamado', { p_chamado: c.id });
      if (seq !== abrirSeqRef.current) return;
      if (eHist) console.error('[atendimento] histórico do perfil do WhatsApp:', eHist.message);
      else setPerfilWaHist(Array.isArray(hist) ? hist : []);
      // Falha de leitura vira AVISO na tela, nunca "não há conversa anterior".
      const { data: ant, error: eAnt } = await supabase.rpc('wa_historico_anterior', { p_chamado: c.id, p_limite: 200 });
      if (seq !== abrirSeqRef.current) return;
      if (eAnt) console.error('[atendimento] conversa anterior:', eAnt.message);
      setHistAnterior(eAnt ? { itens: [], erro: eAnt.message } : { itens: Array.isArray(ant) ? ant : [], erro: null });
    }
  }

  // Troca manual da temperatura: `.select()` prova que o banco gravou (RLS que não alcança a linha
  // devolve error null — forma #3). Depois disso a IA não mexe mais nesta etiqueta.
  const [salvandoTemp, setSalvandoTemp] = useState(false);
  async function definirTemperatura(temp) {
    if (!chamadoAtivo || salvandoTemp || chamadoAtivo.temperatura === temp && chamadoAtivo.temperatura_origem === 'operador') return;
    setSalvandoTemp(true);
    const patch = { temperatura: temp, temperatura_origem: 'operador', temperatura_em: new Date().toISOString() };
    const { data, error } = await supabase.from('chamados').update(patch).eq('id', chamadoAtivo.id).select('id, temperatura');
    setSalvandoTemp(false);
    if (error || !data?.length || data[0].temperatura !== temp) {
      alert(`Não consegui salvar a classificação${error?.message ? `: ${error.message}` : ' (o banco não aplicou a alteração).'}`);
      return;
    }
    setChamadoAtivo(p => ({ ...p, ...patch }));
    setChamados(cs => cs.map(c => (c.id === chamadoAtivo.id ? { ...c, ...patch } : c)));
  }

  async function assumirChamado() {
    if (!chamadoAtivo) return;
    // 13/12 (bug bounty): o resultado era descartado, como o de finalizarChamado antes de 11/12 — a tela dizia
    // "em atendimento" e a IA seguia respondendo. Só .select() prova que a linha mudou.
    const { data, error } = await supabase.from('chamados').update({
      status: 'em_atendimento', atendente_id: user.id,
      atendente_nome: nomeAtendente, atualizado_em: new Date().toISOString(),
    }).eq('id', chamadoAtivo.id).select('id,status');
    if (error || !data?.length) { alert(`Não consegui assumir o chamado${error ? `: ${error.message}` : ' (sem permissão sobre ele)'}.`); return; }
    setChamadoAtivo(p => ({ ...p, status: 'em_atendimento', atendente_id: user.id, atendente_nome: nomeAtendente }));
  }

  // 24/12 (dono): link da reunião com o especialista a um toque. Só preenche a resposta; quem envia é o operador.
  function inserirAgenda() {
    const it = linkAgenda(chamadoAtivo?.canal);
    const frase = fraseDoLink(it);
    contarUsoAtalho(it.chave);
    setTexto((t) => (t.trim() ? `${t.replace(/\s+$/, '')}\n${frase}` : frase));
    setAtalho(null);
  }

  // DEVOLVER À IA (23/12, dono): tira a pausa e a IA continua a triagem na hora, a partir do que já foi conversado.
  const [devolvendo, setDevolvendo] = useState(false);
  async function devolverParaIa() {
    if (!chamadoAtivo || devolvendo) return;
    if (!window.confirm(`Devolver a conversa com ${chamadoAtivo.user_nome || 'este contato'} para a IA?\n\nEla lê o que já foi conversado e manda a próxima mensagem agora.`)) return;
    const id = chamadoAtivo.id;
    setDevolvendo(true);
    try {
      const r = await apiCall('/api/atendimento-whatsapp', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chamado_id: id, acao: 'devolver_ia' }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { alert(`Não consegui devolver à IA: ${d.error || `erro ${r.status}`}`); return; }
      setChamadoAtivo((p) => (p?.id === id ? { ...p, status: 'aberto' } : p));
      if (idRascunhoRef.current === id) setEstadoWa((e) => (e ? { ...e, ia_pausada_ate: null } : e));
      carregarChamados();
      if (!d.enviada) alert(d.motivo || 'Devolvida à IA.');
    } catch (e) { alert(`Não consegui devolver à IA: ${e?.message || e}`); }
    finally { setDevolvendo(false); }
  }

  async function finalizarChamado() {
    if (!chamadoAtivo || !window.confirm(`Finalizar o chamado "${chamadoAtivo.titulo}"?`)) return;
    // 11/12: o resultado era descartado — no teste do dono o chamado seguiu "aguardando atendente" e a IA calada,
    // com a tela dizendo "finalizado". Só .select() prova que a linha mudou (RLS que não alcança não dá erro).
    const { data, error } = await supabase.from('chamados').update({ status: 'finalizado', atualizado_em: new Date().toISOString() })
      .eq('id', chamadoAtivo.id).select('id,status');
    if (error || !data?.length) { alert(`Não consegui finalizar o chamado${error ? `: ${error.message}` : ' (sem permissão sobre ele)'}.`); return; }
    setChamadoAtivo(p => ({ ...p, status: 'finalizado' }));
  }

  // QUEM CONDUZ e a JANELA (14/12, fatia 2). Regra real, conferida no servidor:
  //  - resposta da equipe pausa a IA por 12 h (api/atendimento-whatsapp.js), e chamado assumido também a cala;
  //  - MAS se a pessoa escreve e ninguém responde em 30 min, a IA retoma e avisa (whatsapp-responder.js, ESPERA_HUMANO_MS);
  //  - API oficial: texto livre só até 24 h depois da última mensagem da pessoa; depois, só Modelo da Meta.
  const situacaoWa = (() => {
    if (chamadoAtivo?.canal !== 'whatsapp' || !estadoWa) return null;
    const HORA = 3600000;
    const doCliente = mensagens.filter((m) => m.autor_tipo === 'cliente');
    const ultCli = doCliente.length ? Date.parse(doCliente[doCliente.length - 1].criado_em) : NaN;
    const ultDeles = Math.max(Date.parse(estadoWa.ultima_msg_deles_em || '') || 0, Number.isFinite(ultCli) ? ultCli : 0) || null;
    const oficial = estadoWa.canal !== 'evolution';
    const fimJanela = ultDeles ? ultDeles + 24 * HORA : null;
    const janelaFechada = oficial && (!fimJanela || agoraTick > fimJanela);
    const pausadaAte = estadoWa.ia_pausada_ate && Date.parse(estadoWa.ia_pausada_ate) > agoraTick ? Date.parse(estadoWa.ia_pausada_ate) : null;
    const humano = !!pausadaAte || ['em_atendimento', 'aguardando_atendente'].includes(chamadoAtivo.status);
    // Quem decide se a IA retoma é o responder, pela MARCA que ele põe na última mensagem recebida — não a tela
    // olhando quem falou por último (medido no Felipe: a tela prometia retomada e a marca era "humano respondeu").
    const ur = estadoWa.ultima_recebida;
    const ultima = mensagens[mensagens.length - 1];
    const pessoaEsperando = !!ultima && ultima.autor_tipo === 'cliente';
    const marcaEspera = ur && (ur.status === 'pendente' || (ur.status === 'ignorada' && /^aguardando humano/.test(ur.erro || '')));
    const iaRetomaEm = humano && pessoaEsperando && marcaEspera ? Date.parse(ur.criado_em) + 30 * 60000 : null;
    const semRetomada = humano && pessoaEsperando && !marcaEspera;
    return { oficial, fimJanela, janelaFechada, pausadaAte, humano, iaRetomaEm, semRetomada, optout: !!estadoWa.optout_em };
  })();
  const horaCurta = (ms) => new Date(ms).toLocaleString('pt-BR', new Date(ms).toDateString() === new Date(agoraTick).toDateString()
    ? { hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

  async function enviarMensagem() {
    // 19/08: o guard de `enviando` só existia no BOTÃO — o Enter chamava direto e dois
    // Enters rápidos inseriam a mensagem duas vezes no banco.
    if (enviando || (!texto.trim() && !anexos.length) || !chamadoAtivo) return;
    // Janela fechada (14/12): antes a mensagem era gravada no chamado e SÓ DEPOIS a Meta recusava — ficava no
    // histórico uma resposta que a pessoa nunca recebeu. Agora nem grava: abre os Modelos. (O servidor também recusa.)
    if (situacaoWa?.janelaFechada && texto.trim()) {
      alert('A janela de 24 h desta conversa está fechada: a pessoa não escreve há mais de 24 h e a Meta recusa texto livre. Use um Modelo da Meta (abri a lista). Seu texto continua no campo.');
      setAtalho('modelos');
      return;
    }
    setEnviando(true);
    // O campo é limpo SÓ na conversa de onde a mensagem saiu: se o operador trocou de conversa durante o envio,
    // o rascunho da outra fica intacto (antes o setTexto('') do fim apagava o que já estava escrito na nova).
    const idEnvio = chamadoAtivo.id; const textoEnviado = texto;
    const limparCampoDoEnvio = () => {
      rascunhosRef.current.delete(idEnvio); salvarRascunho(idEnvio, '');
      if (idRascunhoRef.current === idEnvio) {
        if (campoAtualRef.current.texto === textoEnviado) setTexto('');
        setAnexos([]);
      }
    };
    // 14/12 (dono): a apresentação automática na 1ª resposta humana ("Oi! Aqui é <nome>, da equipe BidPro.
    // Assumi sua conversa.") foi REMOVIDA. Ela expunha o nome real do perfil logado; o dono conversa como
    // "Fred" (assessor) e se apresenta com as próprias palavras. A mensagem sai exatamente como foi digitada.
    const textoFinal = texto;
    const { data: msg, error: msgErr } = await supabase.from('chamados_mensagens').insert({
      chamado_id: chamadoAtivo.id, autor_id: user.id, autor_nome: nomeAtendente,
      autor_tipo: 'atendente', conteudo: textoFinal || '[anexo]', anexos,
      // Marca por onde a resposta saiu — o histórico precisa deixar claro que esta
      // mensagem foi entregue por e-mail, e não só gravada numa tela que o cliente não tem.
      canal: ['email', 'whatsapp', 'instagram'].includes(chamadoAtivo.canal) ? chamadoAtivo.canal : null,
    }).select().single();
    if (msgErr) { alert('Erro ao enviar mensagem. Tente novamente.'); setEnviando(false); return; }
    // 19/08: dedup por id — quando o push do realtime chega ANTES da resposta deste
    // insert, a assinatura (que deduplica) já anexou a mensagem; anexar de novo aqui
    // era o que fazia a mesma mensagem aparecer DUAS vezes na tela (uma linha no banco).
    if (msg) setMensagens(prev => prev.find(m => m.id === msg.id) ? prev : [...prev, msg]);
    // Responder ASSUME a conversa (10/12, arena): sem isso a IA podia falar por cima de quem acabou
    // de responder, e a fila seguia dizendo "IA conduz". Quem já conduz (em_atendimento) continua.
    const assumir = msg && ['aberto', 'aguardando_atendente', 'saudacao'].includes(chamadoAtivo.status) && chamadoAtivo.canal !== 'email';
    const patchCh = { atualizado_em: new Date().toISOString(), ...(assumir ? { status: 'em_atendimento', atendente_id: user.id, atendente_nome: nomeAtendente } : {}) };
    const { data: chAtu, error: chErr } = await supabase.from('chamados').update(patchCh).eq('id', chamadoAtivo.id).select('id');
    if (assumir) {
      if (chErr || !chAtu?.length) console.warn('[atendimento] não assumi o chamado ao responder:', chErr?.message || 'RLS não alcançou');
      else {
        setChamadoAtivo(p => ({ ...p, ...patchCh }));
        setChamados(cs => cs.map(c => (c.id === chamadoAtivo.id ? { ...c, ...patchCh } : c)));
      }
    }
    // Chamado de WhatsApp (22/11): a resposta SAI pelo WhatsApp e a IA pausa nessa conversa. Sem
    // e-mail — a pessoa está no WhatsApp. Falha de envio aparece aqui, nunca some calada.
    if (chamadoAtivo.canal === 'whatsapp' || chamadoAtivo.canal === 'instagram') {
      // Instagram (22/11): mesmo caminho — a resposta sai pelo direct (só até 24 h depois da
      // última mensagem da pessoa; fora disso a Meta recusa e o alerta abaixo diz por quê).
      const rede = chamadoAtivo.canal === 'instagram' ? 'Instagram' : 'WhatsApp';
      if (msg && texto.trim()) {
        apiCall(chamadoAtivo.canal === 'instagram' ? '/api/atendimento-instagram' : '/api/atendimento-whatsapp', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chamado_id: chamadoAtivo.id, mensagem_id: msg.id }),
        }).then(async (res) => {
          const j = await res.json().catch(() => ({}));
          if (!res.ok || j.error) alert(`A mensagem ficou no chamado, mas NÃO saiu pelo ${rede}: ${j.error || `HTTP ${res.status}`}.`);
        }).catch((e) => alert(`A mensagem ficou no chamado, mas não consegui confirmar o envio pelo ${rede}: ${e.message}.`));
      } else if (anexos.length) {
        alert(`Anexo fica registrado no chamado, mas ainda não sai pelo ${rede} — mande o texto.`);
      }
      limparCampoDoEnvio();
      setEnviando(false);
      return;
    }
    // Notifica o cliente por e-mail (essencial para leads sem conta)
    // 23/09: a resposta do e-mail é CONFERIDA — antes era disparar e esquecer, e uma recusa do
    // provedor deixava a mensagem no chat com cara de entregue enquanto o cliente (que muitas
    // vezes só tem o e-mail) não recebia nada. Não trava o atendimento; avisa quem respondeu.
    if (texto.trim() && chamadoAtivo.user_email) {
      apiCall('/api/notificar-cliente', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chamado_id: chamadoAtivo.id, mensagem: texto }),
      }).then(async (res) => {
        const j = await res.json().catch(() => ({}));
        if (!res.ok || j.error) alert(`A mensagem ficou no chamado, mas o e-mail para ${chamadoAtivo.user_email} NÃO saiu: ${j.error || `HTTP ${res.status}`}. Tente reenviar ou fale com o cliente por outro canal.`);
      }).catch((e) => alert(`A mensagem ficou no chamado, mas não consegui confirmar o e-mail ao cliente: ${e.message}.`));
    }
    limparCampoDoEnvio();
    setEnviando(false);
  }

  function handlePaste(e) {
    for (const item of e.clipboardData?.items || []) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = ev => setAnexos(p => [...p, { tipo: 'imagem', url: ev.target.result, nome: 'screenshot.png' }]);
        reader.readAsDataURL(item.getAsFile());
      }
    }
  }

  function handleFile(e) {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => setAnexos(p => [...p, { tipo: file.type.startsWith('image/') ? 'imagem' : 'arquivo', url: ev.target.result, nome: file.name }]);
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  const fmtData = d => new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
  const fmtHora = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  // Separador de dia na conversa (19/12): "Hoje", "Ontem" ou a data, como no WhatsApp.
  const rotuloDia = (d) => {
    const x = new Date(d); const hoje = new Date();
    const ontem = new Date(hoje); ontem.setDate(hoje.getDate() - 1);
    if (x.toDateString() === hoje.toDateString()) return 'Hoje';
    if (x.toDateString() === ontem.toDateString()) return 'Ontem';
    return x.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: x.getFullYear() === hoje.getFullYear() ? undefined : 'numeric' });
  };
  // Contadores restritos ao escopo do papel: sem isso o resumo somava chamados que a
  // lista (abaixo) esconde por escopo — aparecia "1 Aberto" com a fila vazia (ex.: um
  // chamado de 'explorador' visto por um Analista, cujo escopo não inclui esse segmento).
  const noEscopo = c => escopo === null || escopo.includes(segOf(c)) || (c.atendente_id && c.atendente_id === user?.id);
  // O que esta pessoa pode ver na fila (escopo do papel + modo comercial). Contadores e lista usam a MESMA base,
  // para o número de quem espera nunca divergir da lista.
  const naFila = c => noEscopo(c) && (!ehComercial || (!!c.lead_id && !!meusLeadIds?.has(c.lead_id)));
  const chamadosNoEscopo = chamados.filter(naFila);
  const contSeg = seg => chamadosNoEscopo.filter(c => segOf(c) === seg).length;
  const buscaLower = busca.toLowerCase();
  // A pessoa falou por último e o chamado não está encerrado = alguém precisa responder (14/12, dono).
  // Chamado interno (gerado pelo sistema) não é pessoa esperando: fica fora da conta e da aba Esperando.
  const esperaResposta = (c) => ['cliente', 'advogado'].includes(c.ult_autor) && c.status !== 'finalizado' && segOf(c) !== 'interno';
  // Contagem ÚNICA de quem espera (aba, título da página). null = não sei (a consulta da última mensagem falhou):
  // a tela diz "não consegui saber", nunca 0. Na aba Finalizadas os pendentes não vêm, então vale a última contagem.
  let nEsperando = null;
  if (filtro === 'pendentes' && !loading && !erroFila && !erroUlt) {
    nEsperando = chamadosNoEscopo.filter(esperaResposta).length;
    esperandoConhecidoRef.current = nEsperando;
  } else if (filtro !== 'pendentes') nEsperando = esperandoConhecidoRef.current;
  // Primeira carga sem ninguém esperando: abre direto em Abertas (depois, a aba só muda quando o operador troca).
  useEffect(() => {
    if (!primeiraCargaRef.current || nEsperando === null) return;
    primeiraCargaRef.current = false;
    if (nEsperando === 0 && aba === 'esperando') setAba('abertas');
  }, [nEsperando]); // eslint-disable-line react-hooks/exhaustive-deps
  // O título da aba do navegador mostra quantos esperam: "(3) Atendimento".
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = nEsperando ? `(${nEsperando}) ${base}` : base;
    return () => { document.title = document.title.replace(/^\(\d+\)\s*/, ''); };
  }, [nEsperando]);
  const nAbertas = filtro === 'pendentes' && !loading && !erroFila ? chamadosNoEscopo.length : null;
  const nFiltrosAtivos = (segFiltro !== 'todos' ? 1 : 0) + (atendFiltro !== 'todos' ? 1 : 0) + (tempFiltro !== 'todas' ? 1 : 0) + (potFiltro !== 'todos' ? 1 : 0);
  const limparFiltros = () => { setSegFiltro('todos'); setAtendFiltro('todos'); setTempFiltro('todas'); setPotFiltro('todos'); setBusca(''); };
  const contPot = (k) => chamadosNoEscopo.filter((c) => potencialDe(c) === k).length;
  const chamadosFiltrados = chamados.filter(c => {
    if (aba === 'esperando' && !esperaResposta(c)) return false;
    // Modo comercial: fila = SÓ chamados dos leads dele (a RLS também entrega os chamados em que ele é o CLIENTE —
    // esses ficam no /meus-chamados, não aqui). Escopo do papel: o atendente DESIGNADO (10/12) vê o chamado dele.
    if (!naFila(c)) return false;
    if (atendFiltro === 'sem' && c.atendente_id) return false;
    if (atendFiltro !== 'todos' && atendFiltro !== 'sem' && c.atendente_id !== atendFiltro) return false;
    if (segFiltro !== 'todos' && segOf(c) !== segFiltro) return false;
    if (tempFiltro !== 'todas' && c.temperatura !== tempFiltro) return false;
    if (potFiltro !== 'todos' && (erroPot || potencialDe(c) !== potFiltro)) return false;
    if (!busca.trim()) return true;
    return (c.user_nome || '').toLowerCase().includes(buscaLower) ||
      (c.user_email || '').toLowerCase().includes(buscaLower) ||
      (c.atendente_nome || '').toLowerCase().includes(buscaLower) ||
      (c.titulo || '').toLowerCase().includes(buscaLower);
  }).sort((a, b) => {
    const ta = Date.parse(a.ult_em || a.atualizado_em || a.criado_em); const tb = Date.parse(b.ult_em || b.atualizado_em || b.criado_em);
    return aba === 'esperando' ? ta - tb : tb - ta;   // Esperando: quem espera há mais tempo primeiro
  });
  // Há quanto tempo a pessoa espera: "12 min", "3 h", "2 d".
  const tempoEspera = (d) => {
    const min = Math.max(0, Math.round((Date.now() - Date.parse(d)) / 60000));
    return min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
  };
  // Título sem o prefixo repetido "WhatsApp oficial ·" (o canal aparece na linha de baixo).
  const tituloFila = (c) => String(c.titulo || '').replace(/^WhatsApp oficial\s*·\s*/i, '').replace(/^Instagram\s*·\s*/i, '') || c.user_nome || 'Conversa';
  // "há 5 min", "14:32", "ontem", "12/dez" — o relógio da lista, como no WhatsApp.
  const quandoFila = (d) => {
    if (!d) return '';
    const t = new Date(d); const min = Math.round((Date.now() - t.getTime()) / 60000);
    if (min < 1) return 'agora';
    if (min < 60) return `há ${min} min`;
    const hoje = new Date(); const ontem = new Date(hoje.getTime() - 86400000);
    if (t.toDateString() === hoje.toDateString()) return fmtHora(t);
    if (t.toDateString() === ontem.toDateString()) return 'ontem';
    return fmtData(t);
  };

  // Advogado vê só a PRÓPRIA caixa pessoal (RLS) e envia só por ela — a de comunicação é da equipe.
  // 10/12 (dono): o ATENDENTE (role consultor) é só operador de conversa (WhatsApp/chat/Instagram) —
  // não opera a caixa de e-mail da empresa.
  // 10/12 (dono): a aba só aparece para quem TEM endereço da equipe (equipe_email). O dono (admin) sempre vê
  // — é quem audita as caixas de todos. undefined = ainda lendo (aba escondida até saber).
  const ehDonoSistema = papelAtendimento === 'admin';
  // Campanhas e envio para público (10/12, dono): o atendente (consultor) gerencia; o analista também.
  const podeCampanha = ['admin', 'consultor', 'analista'].includes(papelAtendimento);
  const podeCaixa = papelEquipe && papelAtendimento !== 'consultor' && (papelAtendimento === 'admin' || !!temEnderecoEquipe);
  // 11/12 (dono): o menu mostra SEMPRE todas as telas que o papel permite (antes, ao entrar no E-mail,
  // Campanhas e Painel sumiam porque só eram desenhados na tela de chamados).
  const telas = [
    ['chamados', 'Chamados', MessageCircle, true],
    // 23/12 (dono): a agenda das reuniões da Assessoria, com o link da sala, dentro do app de atendimento.
    ['agenda', 'Agenda', CalendarDays, podeCampanha],
    ['email', 'E-mail', Mail, podeCaixa],
    ['campanhas', 'Campanhas', Megaphone, podeCampanha],
    ['painel', 'Painel de abordagens', BarChart3, ehDonoSistema],
    // 11/12 (dono): falhas e paradas centralizadas no app interno, com push — sem WhatsApp (custo) nem e-mail avulso.
    ['alertas', 'Alertas', Bell, ehDonoSistema],
  ].filter((t) => t[3]);
  const telaAtual = telas.some((t) => t[0] === modo) ? modo : 'chamados';
  // A página não rola em nenhuma tela daqui (useTelaDeApp, no App.jsx). Trocar de tela começa do topo.
  useEffect(() => { irAoTopo(); }, [telaAtual]);
  // CELULAR (26/12, dono): barra de uma linha, presa abaixo do cabeçalho. Os seis botões ocupavam três linhas e empurravam
  // a fila para baixo. Margem negativa = encosta nas bordas (o respiro da tela é 16px 12px); order -2 = acima dos Links de venda.
  const menuTelas = telas.length > 1 && (estreito ? (
    <nav aria-label="Telas do Atendimento" style={{ position: 'sticky', top: 0, zIndex: 30, order: -2, alignSelf: 'start', margin: '-16px -12px 0', display: 'flex', background: 'white', borderBottom: '1px solid #e2e8f0' }}>
      {telas.map(([k, l, Icon]) => {
        const sel = telaAtual === k;
        return (
          <button key={k} type="button" onClick={() => { if (k === 'agenda') setAgendaPara(null); setModo(k); }} aria-pressed={sel} aria-label={l}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3, flex: '1 1 auto', minWidth: 0, height: 52, padding: '0 2px', border: 'none', borderBottom: `3px solid ${sel ? '#0D63DB' : 'transparent'}`, background: 'none', color: sel ? '#0D63DB' : '#475569', fontSize: 10.5, fontWeight: sel ? 800 : 600, cursor: 'pointer', touchAction: 'manipulation' }}>
            <Icon size={19} />
            <span style={{ maxWidth: '100%', lineHeight: 1.4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k === 'painel' ? 'Painel' : l}</span>
          </button>
        );
      })}
    </nav>
  ) : (
    // Tamanho fixo (24/09, pedido do dono): a grade da página não estica os botões.
    <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center', alignSelf: 'start', flexWrap: 'wrap' }}>
      {telas.map(([k, l, Icon]) => (
        <button key={k} type="button" onClick={() => { if (k === 'agenda') setAgendaPara(null); setModo(k); }} aria-pressed={telaAtual === k}
          style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, height: 40, minWidth: estreito ? 0 : 140, flex: estreito ? '1 1 auto' : '0 0 auto', boxSizing: 'border-box', padding: '0 14px', borderRadius: 10, border: '1px solid #e2e8f0', fontSize: 13, fontWeight: 800, cursor: 'pointer',
            background: telaAtual === k ? '#111111' : 'white', color: telaAtual === k ? 'white' : '#334155' }}>
          <Icon size={15} /> {l}
        </button>
      ))}
    </div>
  ));
  if (telaAtual !== 'chamados') {
    return (
      // 16/12 (dono, celular): sem coluna explícita a grade media a tabela de Campanhas (cabeçalhos sem quebra) e a página
      // inteira ficava mais larga que a tela — cartões, abas e textos cortados à direita. minmax(0, 1fr) prende na largura.
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: estreito ? '16px 12px' : '24px 20px', minHeight: 'calc(100vh - 140px)', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 16, alignContent: 'start', boxSizing: 'border-box' }}>
        {menuTelas}
        {telaAtual === 'email' && <CaixaEmail soPessoal={papelAtendimento === 'advogado'} ehDono={papelAtendimento === 'admin'} />}
        {telaAtual === 'campanhas' && (
          <CampanhasWa key={campanhasVer}
            onNova={() => { setModo('chamados'); setDestinoNova('publico'); setNovaConversa(false); setTimeout(() => setNovaConversa(true), 0); irAoTopo(); }} />
        )}
        {telaAtual === 'agenda' && <AgendaReunioes pessoaInicial={agendaPara} aoAbrirConversa={abrirDaAgenda} />}
        {telaAtual === 'painel' && <PainelAbordagens />}
        {telaAtual === 'alertas' && <AlertasCentral />}
      </div>
    );
  }

  // Peças do cabeçalho do chamado ativo (19/12): no computador ficam na faixa de cima; no celular, recolhidas em "⋮".
  const infoChamadoJsx = !chamadoAtivo ? null : (
            <div style={{ minWidth: 0, flex: estreito ? '1 1 220px' : '1 1 0' }}>
              <div style={{ fontWeight: 800, fontSize: 15, color: '#111111', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {chamadoAtivo.titulo}
                {(() => { const sg = SEGMENTOS[segOf(chamadoAtivo)] || SEGMENTOS.outro; return (
                  <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 10, background: sg.bg, color: sg.cor }}>{sg.label}</span>
                ); })()}
                {/* Quem responde precisa saber por onde a resposta SAI: neste chamado ela vai
                    por e-mail, não aparece em tela nenhuma para o cliente. */}
                {chamadoAtivo.canal === 'email' && (
                  <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 10, background: '#e0e7ff', color: '#3730a3' }}>✉ por e-mail</span>
                )}
                {chamadoAtivo.canal === 'whatsapp' && (
                  <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 10, background: '#d1fae5', color: '#065f46' }}>🟢 WhatsApp</span>
                )}
                {chamadoAtivo.canal === 'instagram' && (
                  <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 8px', borderRadius: 10, background: '#fce7f3', color: '#9d174d' }}>📸 Instagram</span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, color: '#64748b', fontWeight: 700 }}>Lead:</span>
                {Object.entries(TEMPERATURAS).map(([k, t]) => {
                  const sel = chamadoAtivo.temperatura === k;
                  return (
                    <button key={k} type="button" onClick={() => definirTemperatura(k)} disabled={salvandoTemp}
                      title={`${t.criterio}${sel ? '' : ` — clique para marcar como ${t.label.toLowerCase()} (vale 7 dias)`}`}
                      style={{ fontSize: 11, fontWeight: 800, padding: '2px 9px', borderRadius: 10, cursor: 'pointer', border: `1px solid ${sel ? t.cor : '#e2e8f0'}`, background: sel ? t.bg : 'white', color: sel ? t.cor : '#64748b' }}>
                      {t.emoji} {t.label}
                    </button>
                  );
                })}
                <details style={{ fontSize: 10.5, color: '#64748b' }}>
                  <summary style={{ cursor: 'pointer', color: '#0D63DB', fontWeight: 700 }}>critérios</summary>
                  <div style={{ marginTop: 4, display: 'grid', gap: 3, maxWidth: 420, lineHeight: 1.4 }}>
                    <div style={{ color: '#334155', fontWeight: 700 }}>
                      {!chamadoAtivo.temperatura ? 'Sem classificação ainda.'
                        : chamadoAtivo.temperatura_origem === 'operador' ? 'Marcado por você/equipe (vale 7 dias; depois a regra volta a classificar).'
                        : (chamadoAtivo.temperatura_motivo || TEMPERATURAS[chamadoAtivo.temperatura]?.criterio || '')}
                    </div>
                    {Object.values(TEMPERATURAS).map((t) => <div key={t.label}><strong style={{ color: t.cor }}>{t.emoji} {t.label}:</strong> {t.criterio}</div>)}
                    <div style={{ color: '#94a3b8' }}>Recalculado sozinho a cada 5 min. Se você marcar à mão, vale por 7 dias.</div>
                  </div>
                </details>
              </div>
              {/* O PORQUÊ da etiqueta (11/12): sem ele o atendente não sabe se o 🔥 é conversa viva ou um "oi" de semana passada. */}
              <div style={{ fontSize: 11.5, color: '#475569', marginTop: 3, display: 'none' }}>
                {!chamadoAtivo.temperatura ? 'Sem classificação ainda.'
                  : chamadoAtivo.temperatura_origem === 'operador' ? 'Marcado por você/equipe (vale 7 dias; depois a regra volta a classificar).'
                  : (chamadoAtivo.temperatura_motivo || TEMPERATURAS[chamadoAtivo.temperatura]?.criterio || '')}
              </div>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                <User size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {chamadoAtivo.user_nome || chamadoAtivo.user_email}
                {chamadoAtivo.atendente_nome && <> · Atend.: <strong>{chamadoAtivo.atendente_nome}</strong></>}
                {perfilWa?.telefone && !perfilWa.telefone.includes('@') && <> · +{perfilWa.telefone}</>}
              </div>
              {chamadoAtivo.canal === 'whatsapp' && perfilWa && (perfilWa.perfil_lead || perfilWa.interesse || perfilWa.anuncio || perfilWa.optout_em) && (
                <details style={{ marginTop: 4, fontSize: 11.5, color: '#334155', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '4px 10px', lineHeight: 1.5 }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Perfil do investidor (IA){perfilWa.interesse ? ` · interesse: ${perfilWa.interesse.replace('_', ' ')}` : ''}{perfilWa.optout_em ? ' · ⛔ não quer mensagens ativas' : ''}</summary>
                  {perfilWa.interesse && <span style={{ fontWeight: 800, color: '#0D63DB' }}>interesse: {perfilWa.interesse.replace('_', ' ')} · </span>}
                  {perfilWa.perfil_lead ? perfilWa.perfil_lead.replace(/interesse\s*=\s*[a-z_]+;?/i, '').replace(/[a-z_]+=\?;?\s*/gi, '').trim() : 'ainda sem dados'}
                  {perfilWa.anuncio && <div>Veio do anúncio: “{perfilWa.anuncio}”</div>}
                  {perfilWa.optout_em && <div style={{ color: '#b91c1c', fontWeight: 700 }}>Pediu para não receber mensagens ativas.</div>}
                  {perfilWaHist.length > 1 && (
                    <details style={{ marginTop: 4 }}>
                      <summary style={{ cursor: 'pointer', color: '#0D63DB', fontWeight: 700 }}>Como o perfil evoluiu ({perfilWaHist.length} versões)</summary>
                      {perfilWaHist.map((h, i) => (
                        <div key={i} style={{ borderTop: '1px dashed #e2e8f0', paddingTop: 3, marginTop: 3, minWidth: 0, overflowWrap: 'anywhere' }}>
                          <span style={{ color: '#64748b' }}>{new Date(h.registrado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>{' · '}
                          {Object.entries(h.campos || {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || h.perfil_lead || h.interesse || '—'}
                        </div>
                      ))}
                    </details>
                  )}
                </details>
              )}
            </div>
  );
  const acoesChamadoJsx = !chamadoAtivo ? null : (<>
            {/* Celular (11/12): sem quebra, Status + Dossiê + Assumir + Finalizar estouravam a largura da tela. */}
            {/* 16/12 (dono): com flexShrink 0 a linha tomava a largura de tudo junto e o Finalizar saía da tela; no celular ela
                ocupa a linha inteira e quebra. */}
            <div style={{ display: 'flex', gap: estreito ? 6 : 8, flexWrap: estreito ? 'wrap' : 'nowrap', alignItems: 'center', ...(estreito ? { flex: '1 1 100%', minWidth: 0 } : { flexShrink: 0 }) }}>
              {(() => {
                const s = STATUS_CFG[chamadoAtivo.status];
                return (
                  <span style={{ fontSize: 11, fontWeight: 700, padding: '4px 12px', borderRadius: 20, background: s?.bg, color: s?.cor }}>{s?.label}</span>
                );
              })()}
              <button type="button" onClick={() => setDossieAberto(true)} title="Tudo o que se sabe do cliente: perfil, WhatsApp, inscrições nas LPs e atividade"
                style={{ display: 'flex', alignItems: 'center', gap: 6, padding: estreito ? '7px 10px' : '8px 14px', background: 'white', color: '#0D63DB', border: '1px solid #0D63DB', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                <ClipboardList size={14} /> Dossiê
              </button>
              {podeCampanha && chamadoAtivo.canal === 'whatsapp' && (
                <button type="button" title="Marcar a reunião individual da Assessoria com esta pessoa"
                  onClick={() => { setAgendaPara({ chamado_id: chamadoAtivo.id, nome: chamadoAtivo.user_nome || '', telefone: '' }); setModo('agenda'); }}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, padding: estreito ? '7px 10px' : '8px 14px', background: 'white', color: '#0D63DB', border: '1px solid #0D63DB', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                  <CalendarDays size={14} /> Reunião
                </button>
              )}
              {!estreito && chamadoAtivo.canal === 'whatsapp' && situacaoWa?.oficial && chamadoAtivo.status !== 'finalizado' && (
                <button type="button" disabled={!!ligarPara && ligarPara.id !== chamadoAtivo.id} title={ligarPara && ligarPara.id !== chamadoAtivo.id ? 'Feche a ligação aberta antes de ligar para outra pessoa' : 'Ligar para a pessoa pelo WhatsApp'}
                  onClick={() => setLigarPara({ id: chamadoAtivo.id, nome: chamadoAtivo.user_nome || 'Contato' })}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, padding: estreito ? '7px 10px' : '8px 14px', background: 'white', color: '#15803d', border: '1px solid #15803d', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer', opacity: ligarPara && ligarPara.id !== chamadoAtivo.id ? 0.5 : 1 }}>
                  <Phone size={14} /> Ligar
                </button>
              )}
              {!estreito && ['aberto', 'aguardando_atendente'].includes(chamadoAtivo.status) && (
                <button onClick={assumirChamado}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, padding: estreito ? '7px 10px' : '8px 14px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                  <UserCheck size={14} /> Assumir
                </button>
              )}
              {chamadoAtivo.status !== 'finalizado' && (
                <button onClick={finalizarChamado}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, padding: estreito ? '7px 10px' : '8px 14px', background: '#f1f5f9', color: '#64748b', border: '1px solid #e2e8f0', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                  <CheckCircle2 size={14} /> Finalizar
                </button>
              )}
            </div>
  </>);

  return (
    <div style={estreito
      ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 14, maxWidth: 1200, margin: '0 auto', padding: '16px 12px', minHeight: 'calc(100vh - 140px)', alignItems: 'start', alignContent: 'start' }
      : { display: 'grid', gridTemplateColumns: '320px minmax(0, 1fr)', gridTemplateRows: `repeat(${(menuTelas ? 1 : 0) + (ehComercial ? 1 : 0)}, auto) minmax(0, 1fr)`,
          columnGap: 16, rowGap: 10, maxWidth: 1680, margin: '0 auto', padding: '12px 20px', boxSizing: 'border-box',
          height: `calc(100dvh - ${topoFixo}px)`, overflow: 'hidden' }}>

      {menuTelas}
      {ligarPara && <LigacaoWa key={ligarPara.id} chamadoId={ligarPara.id} nome={ligarPara.nome} aoFechar={() => setLigarPara(null)} />}

      {/* Convite de Parceiros e Garantia da oferta (14/12, arena): saíram de cima da fila, onde empurravam as conversas
          para baixo. Agora ficam no painel da direita quando nenhuma conversa está aberta (no celular, abaixo dos links). */}

      {/* Modo parceiro comercial: escopo explicado (a RLS já limita — isto é transparência) */}
      {ehComercial && (
        <div style={{ gridColumn: '1 / -1', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 12, padding: '10px 16px', fontSize: 12.5, color: '#084BA6', fontWeight: 600 }}>
          💼 Modo parceiro comercial — aqui você vê e responde <b>apenas os chamados dos seus clientes de consórcio e home equity</b>. Seus próprios chamados de suporte ficam em “Meus chamados”.
        </div>
      )}

      {/* ===== SIDEBAR — FILA ===== (no celular some quando há conversa aberta) */}
      <div style={estreito ? (chamadoAtivo ? { display: 'none' } : undefined) : PAINEL_FIXO}>
        <div style={{ background: 'white', borderRadius: 14, border: '1px solid #e2e8f0', overflow: 'hidden', ...(estreito ? {} : { height: '100%', display: 'flex', flexDirection: 'column' }) }}>

          {/* TOPO DA FILA (14/12, arena, fatia 1): só título, busca, filtros recolhidos e 3 abas — a lista vem logo abaixo.
              Antes eram 8 faixas (botões, contadores 31/5/0, status, segmento, atendente, temperatura, busca) e cabia
              1 conversa visível num notebook. Os contadores viraram os números das abas. */}
          <div style={{ flexShrink: 0, borderBottom: '1px solid #f1f5f9' }}>
            <div style={{ padding: '10px 12px 6px', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontWeight: 800, fontSize: 15, color: '#111111', marginRight: 'auto' }}>Fila</span>
              {!novaConversa && (
                <button type="button" onClick={() => { setDestinoNova('pessoa'); setNovaConversa(true); }} title="Começar uma conversa no WhatsApp com um modelo aprovado pela Meta"
                  style={{ background: '#075e54', color: 'white', border: 'none', borderRadius: 8, padding: '5px 9px', fontSize: 11.5, fontWeight: 800, cursor: 'pointer', minHeight: toque ? 36 : undefined }}>
                  ＋ Nova
                </button>
              )}
              {['admin', 'analista', 'consultor'].includes(role) && (
                <button onClick={() => setArquivosWaAberto(true)} title="Fotos e PDFs recebidos pelo WhatsApp: onde cada um foi guardado e o que falta destinar" aria-label="Arquivos recebidos"
                  style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', borderRadius: 8, padding: '4px 7px', fontSize: 11, fontWeight: 800, cursor: 'pointer', minHeight: toque ? 36 : undefined }}>
                  📎
                </button>
              )}
              {!ehAppInstalado() && (
                <button onClick={instalarAppAtendimento} title={noEnderecoDoApp() ? 'Instalar esta tela como aplicativo (abre direto na fila, como o WhatsApp)' : 'Abre o endereço do app Atendimento, onde ele pode ser instalado'} aria-label="Instalar app"
                  style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46', borderRadius: 8, padding: '4px 7px', fontSize: 11, fontWeight: 800, cursor: 'pointer', minHeight: toque ? 36 : undefined }}>
                  📲
                </button>
              )}
              {arquivosWaAberto && <ArquivosWhatsapp onClose={() => setArquivosWaAberto(false)} />}
              <button onClick={carregarChamados} aria-label="Atualizar a fila" style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 6, display: 'flex' }} title="Atualizar">
                <RefreshCw size={14} />
              </button>
            </div>

            {/* Nova conversa por modelo (WhatsApp oficial) — 10/12. Abre aqui mesmo, no lugar do botão. */}
            {novaConversa && (
              <div style={{ padding: '4px 12px 8px' }}>
                <ModelosWhatsapp ehDono={podeCampanha} destinoInicial={destinoNova} onFechar={() => { setNovaConversa(false); setDestinoNova('pessoa'); }}
                  onEnviado={async (r) => {
                    if (r?.campanha || r?.lote) { setCampanhasVer((v) => v + 1); setModo('campanhas'); }
                    setNovaConversa(false); setAba('abertas'); await carregarChamados();
                    if (r?.chamado_id) {
                      const { data, error } = await supabase.from('chamados').select('*').eq('id', r.chamado_id).maybeSingle();
                      if (error) console.error('[atendimento] chamado da conversa nova:', error.message);
                      else if (data) abrirChamado(data);
                    }
                  }} />
              </div>
            )}

            {/* Busca + Filtros (recolhidos; o botão diz quantos estão ligados) */}
            <div style={{ padding: '0 12px 8px', display: 'flex', gap: 6 }}>
              <input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar nome, e-mail ou atendente"
                aria-label="Buscar na fila"
                style={{ flex: 1, minWidth: 0, padding: '7px 10px', borderRadius: 8, border: '1px solid #e2e8f0', fontSize: (estreito || toque) ? 16 : 12.5, color: '#111111', outline: 'none', boxSizing: 'border-box' }} />
              <button type="button" onClick={() => setFiltrosAbertos((v) => !v)} aria-expanded={filtrosAbertos}
                style={{ flexShrink: 0, padding: '0 10px', borderRadius: 8, border: `1px solid ${nFiltrosAtivos ? '#0D63DB' : '#e2e8f0'}`, background: nFiltrosAtivos ? '#eff6ff' : 'white', color: nFiltrosAtivos ? '#0D63DB' : '#334155', fontSize: 12, fontWeight: 800, cursor: 'pointer', minHeight: toque ? 40 : 32 }}>
                Filtros{nFiltrosAtivos ? ` (${nFiltrosAtivos})` : ''} {filtrosAbertos ? '▴' : '▾'}
              </button>
            </div>

            {filtrosAbertos && (
              <div style={{ padding: '0 12px 8px', display: 'grid', gap: 8 }}>
                {/* Segmento do cliente (só os do escopo do papel) */}
                {segsVisiveis.length > 0 && (
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    <button onClick={() => setSegFiltro('todos')}
                      style={{ padding: '4px 10px', borderRadius: 20, border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer', background: segFiltro === 'todos' ? '#111111' : '#f1f5f9', color: segFiltro === 'todos' ? 'white' : '#64748b' }}>
                      Todos
                    </button>
                    {segsVisiveis.map(seg => {
                      const cfg = SEGMENTOS[seg]; const n = contSeg(seg); const sel = segFiltro === seg;
                      return (
                        <button key={seg} onClick={() => setSegFiltro(seg)} title={cfg.label}
                          style={{ padding: '4px 10px', borderRadius: 20, border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer', background: sel ? cfg.cor : cfg.bg, color: sel ? 'white' : cfg.cor }}>
                          {cfg.curto}{n > 0 ? ` ${n}` : ''}
                        </button>
                      );
                    })}
                  </div>
                )}
                {/* 10/12 (dono): quem está com cada conversa. Só para quem vê a fila inteira. */}
                {escopo === null && (() => {
                  const nomes = new Map();
                  for (const c of chamados) if (c.atendente_id) nomes.set(c.atendente_id, c.atendente_nome || nomes.get(c.atendente_id) || (c.atendente_id === user?.id ? nomeAtendente : 'Atendente'));
                  return (
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 11, color: '#64748b', fontWeight: 700 }}>
                      👤 Atendente
                      <select value={atendFiltro} onChange={e => setAtendFiltro(e.target.value)}
                        style={{ flex: 1, padding: '5px 8px', borderRadius: 8, border: '1px solid #e2e8f0', fontSize: (estreito || toque) ? 16 : 12, color: '#111' }}>
                        <option value="todos">Todos ({chamados.length})</option>
                        {[...nomes].map(([id, n]) => (
                          <option key={id} value={id}>{n.split(' ')[0]} ({chamados.filter(c => c.atendente_id === id).length})</option>
                        ))}
                        <option value="sem">Sem atendente ({chamados.filter(c => !c.atendente_id).length})</option>
                      </select>
                    </label>
                  );
                })()}
                {/* Temperatura do lead */}
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {[['todas', 'Todas', null], ...Object.entries(TEMPERATURAS).map(([k, t]) => [k, `${t.emoji} ${t.label}`, t])].map(([k, l, t]) => {
                    const sel = tempFiltro === k;
                    return (
                      <button key={k} onClick={() => setTempFiltro(k)}
                        style={{ padding: '4px 10px', borderRadius: 20, border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer',
                          background: sel ? (t ? t.cor : '#111111') : (t ? t.bg : '#f1f5f9'), color: sel ? 'white' : (t ? t.cor : '#64748b') }}>
                        {l}
                      </button>
                    );
                  })}
                </div>
                {/* Potencial (17/12): quem vale atenção para assessoria e para compra. */}
                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b' }}>Potencial:</span>
                  {[['todos', 'Todos', null], ...Object.entries(POTENCIAIS).map(([k, p]) => [k, `${p.emoji ? p.emoji + ' ' : ''}${p.label}`, p])].map(([k, l, p]) => {
                    const sel = potFiltro === k;
                    return (
                      <button key={k} onClick={() => setPotFiltro(k)} title={p?.criterio || 'Todos os chamados'}
                        style={{ padding: '4px 10px', borderRadius: 20, border: 'none', fontSize: 11, fontWeight: 700, cursor: 'pointer',
                          background: sel ? (p ? p.cor : '#111111') : (p ? p.bg : '#f1f5f9'), color: sel ? 'white' : (p ? p.cor : '#64748b') }}>
                        {l}{p && !erroPot ? ` ${contPot(k)}` : ''}
                      </button>
                    );
                  })}
                  {erroPot && <span style={{ fontSize: 11, color: '#991b1b' }}>Não consegui ler o potencial ({erroPot}).</span>}
                </div>
              </div>
            )}

            {/* Abas: o número de cada uma substitui os contadores antigos. */}
            <div role="tablist" style={{ display: 'flex', padding: '0 8px' }}>
              {[
                ['esperando', 'Esperando', nEsperando === null ? (erroUlt ? '?' : '') : String(nEsperando)],
                ['abertas', 'Abertas', nAbertas === null ? '' : String(nAbertas)],
                ['finalizadas', 'Finalizadas', ''],
              ].map(([k, l, n]) => {
                const sel = aba === k; const alerta = k === 'esperando' && (nEsperando > 0 || n === '?');
                return (
                  <button key={k} role="tab" aria-selected={sel} onClick={() => setAba(k)}
                    style={{ flex: 1, padding: toque ? '11px 4px' : '8px 4px', border: 'none', borderBottom: `2.5px solid ${sel ? '#111111' : 'transparent'}`, background: 'none', cursor: 'pointer',
                      fontSize: 12.5, fontWeight: sel ? 800 : 600, color: sel ? '#111111' : '#64748b', whiteSpace: 'nowrap' }}>
                    {l}
                    {n && <span style={{ marginLeft: 5, padding: '1px 7px', borderRadius: 10, fontSize: 11, fontWeight: 800, background: alerta ? (n === '?' ? '#fef3c7' : '#22c55e') : '#f1f5f9', color: alerta ? (n === '?' ? '#92400e' : 'white') : '#475569' }}>{n}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Filtro esquecido ligado escondia conversas sem aviso: a fila diz quanto está mostrando. */}
          {(nFiltrosAtivos > 0 || busca.trim()) && !loading && !erroFila && (
            <div style={{ flexShrink: 0, padding: '6px 12px', background: '#eff6ff', fontSize: 11.5, color: '#1e40af', display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ flex: 1 }}>Mostrando {chamadosFiltrados.length} de {chamadosNoEscopo.filter(c => aba !== 'esperando' || esperaResposta(c)).length}</span>
              <button type="button" onClick={limparFiltros} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 800, cursor: 'pointer', padding: 4 }}>limpar</button>
            </div>
          )}

          {/* Lista de chamados — a ÚNICA parte que rola */}
          <div style={estreito ? undefined : { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain' }}>
            {loading ? (
              <div style={{ padding: 24, textAlign: 'center' }}>
                <Loader2 size={20} color="#0D63DB" style={{ animation: 'spin 1s linear infinite' }} />
              </div>
            ) : erroFila ? (
              <div style={{ padding: '28px 16px', textAlign: 'center', color: '#b91c1c', fontSize: 13, lineHeight: 1.5 }}>
                Não consegui ler a fila de chamados ({erroFila}).{' '}
                <button type="button" onClick={carregarChamados} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>Tentar de novo</button>
              </div>
            ) : aba === 'esperando' && erroUlt ? (
              // Trava contra o zero falso: sem a última mensagem não dá para saber quem espera.
              <div style={{ padding: '24px 16px', textAlign: 'center', color: '#92400e', fontSize: 13, lineHeight: 1.5 }}>
                Não consegui saber quem está esperando resposta ({erroUlt}). Veja a aba <b>Abertas</b> enquanto isso.{' '}
                <button type="button" onClick={carregarChamados} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>Tentar de novo</button>
              </div>
            ) : chamadosFiltrados.length === 0 ? (
              <div style={{ padding: '28px 16px', textAlign: 'center', color: '#94a3b8', fontSize: 13, lineHeight: 1.5 }}>
                {escopo !== null && escopo.length === 0
                  ? `Seu acesso (${papelAtendimento}) é interno. Você não recebe chamados de clientes por aqui.`
                  : (nFiltrosAtivos > 0 || busca.trim())
                    ? <>Nada com esses filtros. <button type="button" onClick={limparFiltros} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>Limpar filtros</button></>
                    : aba === 'esperando'
                      ? <>✅ Ninguém esperando resposta.<br /><button type="button" onClick={() => setAba('abertas')} style={{ marginTop: 6, background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>Ver as conversas abertas</button></>
                      : 'Nenhum chamado'}
              </div>
            ) : chamadosFiltrados.map(c => {
              const ativo = chamadoAtivo?.id === c.id;
              // A pessoa falou por último e o chamado não está encerrado = alguém precisa responder.
              const esperando = esperaResposta(c);
              const quando = c.ult_em || c.atualizado_em || c.criado_em;
              // UMA etiqueta só (14/12, arena): interno > temperatura > segmento (Curioso, o caso comum, não ganha etiqueta).
              const seg = segOf(c); const t = TEMPERATURAS[c.temperatura];
              const etiqueta = seg === 'interno' ? { txt: SEGMENTOS.interno.curto, bg: SEGMENTOS.interno.bg, cor: SEGMENTOS.interno.cor, dica: SEGMENTOS.interno.label }
                : t ? { txt: `${t.emoji} ${t.label}`, bg: t.bg, cor: t.cor, dica: `Lead ${t.label.toLowerCase()} — ${c.temperatura_origem === 'operador' ? 'marcado pela equipe' : (c.temperatura_motivo || t.criterio)}` }
                : (seg !== 'curioso' && SEGMENTOS[seg]) ? { txt: SEGMENTOS[seg].curto, bg: SEGMENTOS[seg].bg, cor: SEGMENTOS[seg].cor, dica: SEGMENTOS[seg].label } : null;
              const canal = { whatsapp: 'WhatsApp', instagram: 'Instagram', email: 'E-mail' }[c.canal] || 'Chat';
              const quem = c.atendente_id
                ? `${(c.atendente_nome || (c.atendente_id === user?.id ? nomeAtendente : 'Atendente')).split(' ')[0]}${c.atendente_id === user?.id ? ' (você)' : ''} · ${c.status === 'em_atendimento' ? 'assumiu' : c.status === 'finalizado' ? 'atendeu' : c.canal === 'whatsapp' ? 'IA conduz' : 'designado'}`
                : c.canal === 'whatsapp' ? '🤖 só a IA' : 'sem atendente';
              return (
                <button key={c.id} onClick={() => abrirChamado(c)}
                  style={{ width: '100%', padding: toque ? '12px 14px' : '10px 14px', border: 'none', background: ativo ? '#eff6ff' : 'none', textAlign: 'left', cursor: 'pointer', borderBottom: '1px solid #f1f5f9', borderLeft: ativo ? '3px solid #0D63DB' : esperando ? '3px solid #22c55e' : '3px solid transparent', transition: 'background 0.1s' }}
                  onMouseEnter={e => { if (!ativo) e.currentTarget.style.background = '#f8fafc'; }}
                  onMouseLeave={e => { if (!ativo) e.currentTarget.style.background = 'none'; }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6, marginBottom: 2 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 800, color: '#111111', lineHeight: 1.3, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={c.titulo}>
                      {c.tipo === 'bug' && <span title="Possível falha sinalizada pela IA — verificar/corrigir" style={{ marginRight: 4 }}>🐞</span>}
                      {c.precisa_dono && c.status !== 'finalizado' && <span title={c.precisa_dono_detalhe || 'Precisa da sua decisão'} style={{ marginRight: 4 }}>🔔</span>}
                      {tituloFila(c)}
                    </span>
                    <span style={{ fontSize: 11, fontWeight: esperando ? 800 : 600, color: esperando ? '#047857' : '#94a3b8', whiteSpace: 'nowrap', flexShrink: 0 }}
                      title={new Date(quando).toLocaleString('pt-BR')}>
                      {esperando ? `espera há ${tempoEspera(quando)}` : quandoFila(quando)}
                    </span>
                  </div>
                  {c.ult_trecho && (
                    <div style={{ fontSize: 12, color: esperando ? '#111' : '#64748b', fontWeight: esperando ? 600 : 400, marginBottom: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {c.ult_autor === 'ia' ? '🤖 ' : ['atendente', 'sistema'].includes(c.ult_autor) ? 'Você/equipe: ' : ''}{c.ult_trecho}
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: '#64748b', display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    {etiqueta && <span title={etiqueta.dica} style={{ fontSize: 10, fontWeight: 800, padding: '1px 7px', borderRadius: 8, background: etiqueta.bg, color: etiqueta.cor, whiteSpace: 'nowrap', flexShrink: 0 }}>{etiqueta.txt}</span>}
                    {seg !== 'interno' && potencialDe(c) !== 'sem' && (() => { const p = POTENCIAIS[potencialDe(c)]; return (
                      <span title={p.criterio} style={{ fontSize: 10, fontWeight: 800, padding: '1px 7px', borderRadius: 8, background: p.bg, color: p.cor, whiteSpace: 'nowrap', flexShrink: 0 }}>{p.emoji} {p.label}</span>
                    ); })()}
                    {c.liga_ate && Date.parse(c.liga_ate) > agoraTick && (
                      <span title={c.liga_ate.startsWith('9999') ? 'A pessoa autorizou ligações pelo WhatsApp' : `Autorizou ligações até ${new Date(c.liga_ate).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`}
                        style={{ fontSize: 10, fontWeight: 800, padding: '1px 7px', borderRadius: 8, background: '#dcfce7', color: '#15803d', whiteSpace: 'nowrap', flexShrink: 0 }}>📞 Pode ligar</span>
                    )}
                    {/* Quem está com a conversa (10/12): "assumiu" = humano conduz; "IA conduz" = designado, a IA segue até ele assumir. */}
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: c.atendente_id ? '#475569' : '#b45309' }}>{canal} · {quem}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* ===== PAINEL PRINCIPAL — CONVERSA ===== */}
      {/* LINKS DE VENDA SEM CONVERSA ABERTA (13/12, dono): o link do preço cheio e o da condição de lançamento
          (?oferta=) à mão para o dono e o Romualdo copiarem e mandarem por onde quiserem. Mesma lista do atalho
          "Links" da conversa (LinksVendaAtendimento), aqui só com Copiar. No celular a fila ocupa a tela, então
          os links ficam num botão que abre e fecha. */}
      {estreito && !chamadoAtivo ? (
        <div style={{ order: -1 }}>
          <button type="button" onClick={() => setVerLinksVenda((v) => !v)}
            style={{ width: '100%', padding: '10px 14px', borderRadius: 10, border: '1px solid #e2e8f0', background: 'white', color: '#0D63DB', fontWeight: 800, fontSize: 13, cursor: 'pointer', textAlign: 'left' }}>
            🔗 Links de venda {verLinksVenda ? '▴' : '▾'}
          </button>
          {verLinksVenda && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 10, marginTop: 8, background: '#fafafa' }}>
              <LinksVendaAtendimento canal="equipe" />
            </div>
          )}
        </div>
      ) : null}
      {estreito && !chamadoAtivo ? (
        <div style={{ display: 'grid', gap: 10 }}>
          {/* Garantia da oferta de campanha (13/12): só aparece para o dono e o Romualdo — o servidor decide. */}
          <GarantiaCampanha />
          <ConviteParceiro maxWidth={1160} style={{ margin: 0 }} />
        </div>
      ) : !chamadoAtivo ? (
        <div style={{ background: 'white', borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', padding: 20, boxSizing: 'border-box', ...PAINEL_FIXO, overflowY: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, flexShrink: 0 }}>
            <MessageCircle size={22} color="#cbd5e1" />
            <p style={{ color: '#94a3b8', fontSize: 14, margin: 0 }}>Selecione um chamado na fila, ou copie um link de venda:</p>
          </div>
          <div style={{ display: 'grid', gap: 10, marginBottom: 12, flexShrink: 0 }}>
            <GarantiaCampanha />
            <ConviteParceiro maxWidth={1160} style={{ margin: 0 }} />
          </div>
          <LinksVendaAtendimento canal="equipe" />
        </div>
      ) : (
        <div className={estreito ? 'app-tela-cheia' : undefined} onTouchStart={estreito ? arrastoInicio : undefined} onTouchEnd={estreito ? arrastoFim : undefined}
          style={estreito
            ? { zIndex: 1300, background: 'white', display: 'flex', flexDirection: 'column', overflow: 'hidden' }
            : { background: 'white', borderRadius: 14, border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', overflow: 'hidden', ...PAINEL_FIXO }}>

          {/* Cabeçalho do chamado ativo — compacto (14/12, dono: "mal consigo ver a conversa"): o perfil e os
              critérios ficam recolhidos; a conversa ganha a altura. */}
          {estreito ? (<>
            {/* CELULAR (19/12, dono, prints do WhatsApp): barra fina com voltar, avatar, nome e ligar; o resto
                (etiqueta do lead, perfil, Dossiê, Finalizar) fica em "⋮", recolhido. A conversa ganha a tela. */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: 'calc(env(safe-area-inset-top) + 6px) 6px 6px 0', borderBottom: '1px solid #e2e8f0', background: 'white', flexShrink: 0 }}>
              <button type="button" onClick={fecharConversaCel} aria-label="Voltar à fila"
                style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', width: 40, height: 44, border: 'none', background: 'none', color: '#0D63DB', cursor: 'pointer', padding: 0 }}>
                <ChevronLeft size={26} />
              </button>
              {(() => { const sg = SEGMENTOS[segOf(chamadoAtivo)] || SEGMENTOS.outro; const nome = chamadoAtivo.user_nome || chamadoAtivo.titulo || 'Contato'; return (
                <div aria-hidden style={{ flex: '0 0 auto', width: 38, height: 38, borderRadius: '50%', background: sg.bg, color: sg.cor, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 16 }}>
                  {String(nome).replace(/^[^A-Za-zÀ-ÿ0-9]+/, '').charAt(0).toUpperCase() || '?'}
                </div>
              ); })()}
              <button type="button" onClick={() => setDetalhesCel(v => !v)} aria-expanded={detalhesCel}
                style={{ flex: '1 1 auto', minWidth: 0, textAlign: 'left', background: 'none', border: 'none', padding: '2px 6px', cursor: 'pointer' }}>
                <div style={{ fontWeight: 800, fontSize: 16, color: '#111b21', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {chamadoAtivo.user_nome || chamadoAtivo.titulo}
                </div>
                <div style={{ fontSize: 12, color: '#667781', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {STATUS_CFG[chamadoAtivo.status]?.label || chamadoAtivo.status}
                  {chamadoAtivo.temperatura && TEMPERATURAS[chamadoAtivo.temperatura] ? ` · ${TEMPERATURAS[chamadoAtivo.temperatura].emoji} ${TEMPERATURAS[chamadoAtivo.temperatura].label}` : ''}
                  {chamadoAtivo.atendente_nome ? ` · ${chamadoAtivo.atendente_nome}` : ''}
                </div>
              </button>
              {['aberto', 'aguardando_atendente'].includes(chamadoAtivo.status) && (
                <button type="button" onClick={assumirChamado}
                  style={{ flex: '0 0 auto', padding: '7px 11px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 18, fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}>
                  Assumir
                </button>
              )}
              {chamadoAtivo.canal === 'whatsapp' && situacaoWa?.oficial && chamadoAtivo.status !== 'finalizado' && (
                <button type="button" aria-label="Ligar pelo WhatsApp" disabled={!!ligarPara && ligarPara.id !== chamadoAtivo.id}
                  onClick={() => setLigarPara({ id: chamadoAtivo.id, nome: chamadoAtivo.user_nome || 'Contato' })}
                  style={{ flex: '0 0 auto', width: 42, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'none', color: '#15803d', cursor: 'pointer', opacity: ligarPara && ligarPara.id !== chamadoAtivo.id ? 0.4 : 1 }}>
                  <Phone size={21} />
                </button>
              )}
              <button type="button" onClick={() => setDetalhesCel(v => !v)} aria-label="Detalhes e ações" aria-expanded={detalhesCel}
                style={{ flex: '0 0 auto', width: 38, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: detalhesCel ? '#f1f5f9' : 'none', borderRadius: 8, color: '#334155', cursor: 'pointer' }}>
                <MoreVertical size={21} />
              </button>
            </div>
            {detalhesCel && (
              <div style={{ padding: '10px 12px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', maxHeight: '48dvh', overflowY: 'auto', flexShrink: 0, display: 'grid', gap: 10 }}>
                {infoChamadoJsx}
                {acoesChamadoJsx}
              </div>
            )}
          </>) : (
          <div style={{ padding: estreito ? 'calc(env(safe-area-inset-top) + 8px) 10px 8px' : '10px 16px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: estreito ? 'center' : 'flex-start', flexWrap: estreito ? 'wrap' : 'nowrap', gap: 8, flexShrink: 0 }}>
            {infoChamadoJsx}
            {acoesChamadoJsx}
          </div>
          )}
          {dossieAberto && <DossieCliente chamadoId={chamadoAtivo.id} onClose={() => setDossieAberto(false)} />}

          {/* Miolo: painéis do cliente + mensagens rolam juntos, entre o cabeçalho e a caixa de resposta (fixos).
              14/12 (dono, celular/app): no celular este embrulho era um bloco SEM altura limitada — a caixa de
              mensagens dentro dele tinha `flex: 1; minHeight: 0`, mas o pai não era flex, então ela crescia até o
              tamanho do conteúdo e a tela fixa (`overflow: hidden`) cortava o resto: a conversa não rolava. Agora o
              MESMO embrulho rola no celular e no computador. */}
          <div ref={msgBoxRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', WebkitOverflowScrolling: 'touch', display: 'flex', flexDirection: 'column', background: estreito ? '#efeae2' : undefined }}>

          {/* Saque PJ do cliente em atendimento (05/10, pendência 114): o parceiro costuma abrir
              chamado justamente sobre o saque travado em validação, e decidir exigia sair para o
              Admin. A regra continua toda em api/saque.js (PATCH aprovar_pj/reprovar_pj) — aqui é
              só outro botão para a MESMA chamada. Só admin/analista (o endpoint recusa os demais). */}
          {(role === 'admin' || role === 'analista') && chamadoAtivo.user_id && (
            <SaquesPJDoCliente key={chamadoAtivo.user_id} userId={chamadoAtivo.user_id} />
          )}

          {/* Documentos do leiloeiro (04/11): o lote, o contato e as ações para resolver sem sair
              do chamado — cadastrar contato, reenviar o pedido, anexar o que chegou por WhatsApp. */}
          {(role === 'admin' || role === 'analista') && chamadoAtivo.tipo === 'documentos_leiloeiro' && (
            <DocumentosLeiloeiroPainel key={chamadoAtivo.id} chamadoId={chamadoAtivo.id} encerrado={chamadoAtivo.status === 'finalizado'}
              aoMudar={(campos) => { setChamadoAtivo(p => ({ ...p, ...campos })); setChamados(l => l.map(x => x.id === chamadoAtivo.id ? { ...x, ...campos } : x)); }} />
          )}

          {/* Mensagens */}
          <div style={estreito
            ? { padding: '10px 8px', flex: '1 0 auto', display: 'flex', flexDirection: 'column', gap: 6, background: '#efeae2' }
            : { padding: '20px', flex: '1 0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* `[]` inicial diz "vazio confirmado" antes de o servidor responder: por um instante a
    tela afirma que não há nada e depois se corrige sozinha — o "pisca" que o dono relatou.
    Enquanto carrega, a resposta honesta é NÃO AFIRMAR. (13/08) */}
            {!loading && mensagens.length === 0 && (
              <div style={{ textAlign: 'center', color: '#94a3b8', fontSize: 13, padding: 20 }}>Sem mensagens ainda</div>
            )}
            {/* CONVERSA ANTERIOR (19/12, dono: "o operador deve ter acesso ao histórico"): mensagens do mesmo
                WhatsApp de antes deste chamado. Erro de leitura aparece; vazio confirmado não mostra nada. */}
            {chamadoAtivo.canal === 'whatsapp' && histAnterior && (histAnterior.erro || histAnterior.itens.length > 0) && (
              <div style={{ alignSelf: 'stretch', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                {histAnterior.erro ? (
                  <div style={{ fontSize: 12, color: '#b91c1c', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '6px 10px' }}>
                    Não consegui ler a conversa anterior ({histAnterior.erro}).
                  </div>
                ) : (<>
                  <button type="button" onClick={() => setVerHistAnt(v => !v)}
                    style={{ fontSize: 12, fontWeight: 800, color: '#0D63DB', background: 'white', border: '1px solid #cbd5e1', borderRadius: 16, padding: '6px 14px', cursor: 'pointer' }}>
                    {verHistAnt ? 'Ocultar' : 'Ver'} conversa anterior · {histAnterior.itens.length}{histAnterior.itens.length >= 200 ? '+' : ''} mensagens
                  </button>
                  {verHistAnt && (
                    <div style={{ alignSelf: 'stretch', display: 'flex', flexDirection: 'column', gap: 5, opacity: 0.88 }}>
                      {histAnterior.itens.map((h, i) => {
                        const dela = h.autor === 'pessoa';
                        const novoDia = i === 0 || new Date(histAnterior.itens[i - 1].criado_em).toDateString() !== new Date(h.criado_em).toDateString();
                        return (
                          <React.Fragment key={`ant-${h.id}`}>
                            {novoDia && <div style={{ alignSelf: 'center', fontSize: 11, fontWeight: 700, color: '#54656f', background: '#ffffffd9', padding: '3px 10px', borderRadius: 8 }}>{rotuloDia(h.criado_em)}</div>}
                            <div style={{ alignSelf: dela ? 'flex-start' : 'flex-end', maxWidth: '84%', background: dela ? 'white' : h.autor === 'ia' ? '#e7f0ff' : '#d9fdd3', border: '1px solid #e2e8f0', borderRadius: 10, padding: '5px 9px 3px', fontSize: 13, lineHeight: 1.4, color: '#111b21', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                              {!dela && <div style={{ fontSize: 11, fontWeight: 800, color: h.autor === 'ia' ? '#0D63DB' : '#047857' }}>{h.autor === 'ia' ? 'Fred · IA' : 'Equipe'}</div>}
                              {dela && especieDaMidia(h.tipo) ? <><span>{textoSemMarcador(h.texto)}</span><MidiaWa msgId={h.id} especie={especieDaMidia(h.tipo)} /></> : h.texto || `[${h.tipo || 'mensagem'}]`}
                              <div style={{ fontSize: 10, color: '#667781', textAlign: 'right' }}>{fmtHora(h.criado_em)}</div>
                            </div>
                          </React.Fragment>
                        );
                      })}
                      <div style={{ alignSelf: 'center', fontSize: 11, color: '#64748b', fontWeight: 700, padding: '4px 0' }}>— início deste atendimento —</div>
                    </div>
                  )}
                </>)}
              </div>
            )}
            {mensagens.map((m, i) => {
              const isSistema = m.autor_tipo === 'sistema';
              const incoming = m.autor_tipo === 'cliente' || m.autor_tipo === 'advogado';
              const bg = m.autor_tipo === 'cliente' ? '#f8fafc' : m.autor_tipo === 'ia' ? '#eff6ff'
                : m.autor_tipo === 'advogado' ? '#ccfbf1' : isSistema ? '#fef9c3' : '#ecfdf5';
              const bd = m.autor_tipo === 'cliente' ? '#e2e8f0' : m.autor_tipo === 'ia' ? '#bae6fd'
                : m.autor_tipo === 'advogado' ? '#5eead4' : isSistema ? '#fde68a' : '#86efac';
              const novoDia = i === 0 || new Date(mensagens[i - 1].criado_em).toDateString() !== new Date(m.criado_em).toDateString();
              const separador = novoDia && (
                <div style={{ alignSelf: 'center', fontSize: 11.5, fontWeight: 700, color: '#54656f', background: estreito ? '#ffffffe6' : '#f1f5f9', padding: '4px 12px', borderRadius: 8, boxShadow: estreito ? '0 1px 1px rgba(0,0,0,.08)' : 'none', margin: '4px 0' }}>
                  {rotuloDia(m.criado_em)}
                </div>
              );
              const corpo = (<>
                  {m.conteudo_html
                    ? <EmailHtml html={m.conteudo_html} />
                    : (() => {
                      // Espelho de modelo da Meta: a 1ª linha ("📋 Modelo "x":") é rótulo interno — o cliente recebe só o corpo.
                      const mm = /^📋 Modelo "([^"]+)"([^\n]*):\n/.exec(m.conteudo || '');
                      if (!mm) return <TextoComLinks texto={m.autor_tipo === 'ia' ? semMarkdown(m.conteudo) : (m.anexos || []).some((a) => a.tipo === 'midia_wa') ? textoSemMarcador(m.conteudo) : m.conteudo} />;
                      return (<>
                        <div style={{ fontSize: 10.5, fontWeight: 700, color: '#64748b', marginBottom: 5 }} title="Só a equipe vê este rótulo; o cliente recebe apenas o texto abaixo">
                          📋 Modelo da Meta · {mm[1]}{mm[2]} <span style={{ fontWeight: 500 }}>(rótulo interno, o cliente não vê)</span>
                        </div>
                        <TextoComLinks texto={m.conteudo.slice(mm[0].length)} />
                      </>);
                    })()}
                  {(m.anexos || []).map((a, j) => a.tipo === 'audio_wa'
                    ? <React.Fragment key={j}><MidiaWa msgId={a.wa_msg_id} especie="audio" /><AudioWa msgId={a.wa_msg_id} conteudo={m.conteudo} /></React.Fragment>
                    : a.tipo === 'midia_wa'
                    ? <MidiaWa key={j} msgId={a.wa_msg_id} especie={a.especie} />
                    : a.tipo === 'imagem'
                    ? <img key={j} src={a.url} alt={a.nome} style={{ maxWidth: 200, display: 'block', marginTop: 8, borderRadius: 8 }} />
                    : <a key={j} href={a.url} download={a.nome} style={{ display: 'block', marginTop: 6, fontSize: 12, color: '#0D63DB' }}>{a.nome}</a>
                  )}
              </>);
              // CELULAR (19/12, dono, prints do WhatsApp): balão com quem fala no alto e a hora dentro, fundo bege.
              if (estreito) {
                const fundo = isSistema ? '#fff5c4' : incoming ? 'white' : m.autor_tipo === 'ia' ? '#e7f0ff' : '#d9fdd3';
                return (
                  <React.Fragment key={m.id}>
                    {separador}
                    <div style={{ display: 'flex', justifyContent: isSistema ? 'center' : incoming ? 'flex-start' : 'flex-end' }}>
                      <div style={{ maxWidth: isSistema ? '92%' : m.conteudo_html ? '96%' : '84%', width: m.conteudo_html ? '96%' : undefined, minWidth: 0, background: fundo, borderRadius: 10, padding: isSistema ? '5px 10px' : '6px 9px 4px', boxShadow: '0 1px 1px rgba(0,0,0,.1)', fontSize: isSistema ? 12.5 : 14.5, lineHeight: 1.4, color: '#111b21', textAlign: isSistema ? 'center' : 'left', overflowWrap: 'anywhere', ...(isSistema ? {} : incoming ? { borderTopLeftRadius: 3 } : { borderTopRightRadius: 3 }) }}>
                        {!incoming && !isSistema && (
                          <div style={{ fontSize: 11.5, fontWeight: 800, color: m.autor_tipo === 'ia' ? '#0D63DB' : '#047857', marginBottom: 2 }}>
                            {m.autor_tipo === 'ia' ? 'Fred · IA' : (m.autor_nome || 'Atendente')}
                          </div>
                        )}
                        {m.autor_tipo === 'advogado' && <div style={{ fontSize: 11.5, fontWeight: 800, color: '#0f766e', marginBottom: 2 }}>⚖️ Advogado (por e-mail)</div>}
                        {corpo}
                        <div style={{ fontSize: 10.5, color: '#667781', textAlign: 'right', marginTop: 2, whiteSpace: 'nowrap' }}>{fmtHora(m.criado_em)}</div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              }
              return (
              <React.Fragment key={m.id}>
              {separador}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: isSistema ? 'center' : incoming ? 'flex-start' : 'flex-end' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 3 }}>
                  {m.autor_tipo === 'ia' ? (
                    <><Bot size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />Fred · Assistente BidPro · {fmtHora(m.criado_em)}</>
                  ) : m.autor_tipo === 'advogado' ? (
                    <>⚖️ Advogado (por e-mail) · {fmtHora(m.criado_em)}</>
                  ) : m.autor_tipo === 'atendente' ? (
                    <>{m.autor_nome || 'Atendente'} · {fmtHora(m.criado_em)}</>
                  ) : isSistema ? (
                    <>{m.autor_nome || 'Sistema'} · {fmtHora(m.criado_em)}</>
                  ) : (
                    <><User size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />{m.autor_nome || 'Cliente'} · {fmtHora(m.criado_em)}
                      {m.canal === 'email' && <span style={{ marginLeft: 5, color: '#4338ca', fontWeight: 700 }}>✉ por e-mail</span>}
                      {m.canal === 'whatsapp' && <span style={{ marginLeft: 5, color: '#047857', fontWeight: 700 }}>🟢 WhatsApp</span>}
                      {m.canal === 'instagram' && <span style={{ marginLeft: 5, color: '#9d174d', fontWeight: 700 }}>📸 Instagram</span>}</>
                  )}
                </div>
                <div style={{
                  maxWidth: isSistema ? '90%' : m.conteudo_html ? '92%' : estreito ? '88%' : '76%', width: m.conteudo_html ? '92%' : undefined, padding: '10px 14px', borderRadius: 12,
                  background: bg, color: '#111111', fontSize: 13, lineHeight: 1.6,
                  fontStyle: isSistema ? 'italic' : 'normal', textAlign: isSistema ? 'center' : 'left',
                  border: `1px solid ${bd}`,
                }}>
                  {m.autor_tipo === 'ia' && (
                    <div style={{ fontSize: 10, fontWeight: 700, color: '#0D63DB', marginBottom: 5 }}>Resposta automática</div>
                  )}
                  {corpo}
                </div>
              </div>
              </React.Fragment>
              );
            })}
            <div ref={msgEndRef} />
          </div>
          </div>

          {/* Input de resposta */}
          {chamadoAtivo.status !== 'finalizado' ? (
            <div style={{ padding: estreito ? '8px 10px calc(env(safe-area-inset-bottom) + 8px)' : '10px 16px', borderTop: '1px solid #f1f5f9', flexShrink: 0, background: 'white' }}>
              {anexos.length > 0 && (
                <div style={{ display: 'flex', gap: 5, marginBottom: 8, flexWrap: 'wrap' }}>
                  {anexos.map((a, i) => (
                    <div key={i} style={{ position: 'relative' }}>
                      {a.tipo === 'imagem'
                        ? <img src={a.url} alt={a.nome} style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 6, border: '2px solid #e2e8f0' }} />
                        : <div style={{ padding: '4px 8px', background: '#f1f5f9', borderRadius: 6, fontSize: 10, color: '#64748b', fontWeight: 600 }}>{a.nome.slice(0, 14)}</div>}
                      <button onClick={() => setAnexos(p => p.filter((_, j) => j !== i))}
                        style={{ position: 'absolute', top: -4, right: -4, background: '#ef4444', color: 'white', border: 'none', borderRadius: '50%', width: 15, height: 15, fontSize: 9, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>×</button>
                    </div>
                  ))}
                </div>
              )}
              {/* O cliente que escreveu por e-mail NÃO tem tela para acompanhar: ele só vê o que
                  chega na caixa dele. Dizer isso antes de escrever muda o tom da resposta —
                  nada de "veja no painel", e o anexo precisa ir descrito no texto. */}
              {chamadoAtivo.canal === 'email' && (
                <div style={{ background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 10, padding: '8px 12px', marginBottom: 8, fontSize: 12, color: '#3730a3', lineHeight: 1.5 }}>
                  ✉ <strong>Este atendimento chegou por e-mail.</strong> Sua resposta vai por e-mail para <strong>{chamadoAtivo.user_email}</strong> — ele não enxerga esta tela. Anexos daqui <strong>não</strong> seguem no e-mail.
                </div>
              )}
              {chamadoAtivo.canal === 'instagram' && (
                <div style={{ background: '#fdf2f8', border: '1px solid #fbcfe8', borderRadius: 10, padding: '8px 12px', marginBottom: 8, fontSize: 12, color: '#9d174d', lineHeight: 1.5 }}>
                  📸 <strong>Direct do Instagram.</strong> Sua resposta sai pelo direct. A Meta só deixa responder até <strong>24 h</strong> depois da última mensagem da pessoa — passou disso, responda pelo app do Instagram. Por enquanto só texto.
                </div>
              )}
              {/* ATALHOS (10/12, dono): links de venda e modelos do WhatsApp, em cartões com o texto inteiro,
                  os mais usados no alto. Uma aba aberta por vez para não empurrar a conversa para cima. */}
              <div style={{ display: 'flex', gap: 6, marginBottom: 6, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                {chamadoAtivo.canal === 'whatsapp' && (
                <details style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: estreito ? 8 : 10, padding: estreito ? '3px 10px' : '5px 12px', fontSize: estreito ? 11.5 : 12, flex: '1 1 260px', color: '#065f46', lineHeight: 1.5 }}>
                  <summary style={{ cursor: 'pointer' }}>
                    {!situacaoWa ? <>🟢 <strong>Resposta sai pelo WhatsApp</strong></>
                      : situacaoWa.janelaFechada ? <span style={{ color: '#b91c1c' }}>🔒 <strong>Janela de 24 h fechada</strong> · só Modelos da Meta</span>
                      : situacaoWa.iaRetomaEm ? <>👤 <strong>Humano conduz</strong> · {situacaoWa.iaRetomaEm > agoraTick ? `sem resposta, a IA retoma às ${horaCurta(situacaoWa.iaRetomaEm)}` : 'sem resposta: a IA retoma na próxima rodada'}</>
                      : situacaoWa.semRetomada ? <span style={{ color: '#b45309' }}>👤 <strong>A pessoa espera a sua resposta</strong> · a IA não vai retomar sozinha</span>
                      : situacaoWa.humano ? <>👤 <strong>Humano conduz</strong> · IA calada {situacaoWa.pausadaAte ? `até ${horaCurta(situacaoWa.pausadaAte)}` : 'até Finalizar'}</>
                      : <>🤖 <strong>IA conduz</strong> · responder aqui pausa a IA</>}
                    {situacaoWa && !situacaoWa.janelaFechada && situacaoWa.oficial && situacaoWa.fimJanela - agoraTick < 6 * 3600000 && (
                      <span style={{ color: '#b45309', fontWeight: 700 }}> · janela fecha às {horaCurta(situacaoWa.fimJanela)}</span>
                    )}
                    {' · '}<u>como funciona</u>
                    {situacaoWa?.humano && !situacaoWa.optout && chamadoAtivo.status !== 'finalizado' && (
                      <button type="button" disabled={devolvendo} onClick={(e) => { e.preventDefault(); devolverParaIa(); }}
                          style={{ marginLeft: 8, border: '1px solid #15803d', background: 'white', color: '#15803d', borderRadius: 14, padding: '2px 10px', fontSize: 12, fontWeight: 800, cursor: devolvendo ? 'wait' : 'pointer' }}>
                          🤖 {devolvendo ? 'Devolvendo…' : 'Devolver para a IA'}
                        </button>
                    )}
                  </summary>
                  Sua resposta sai pelo WhatsApp e a IA fica calada nesta conversa por 12 h. Mas, se a pessoa escrever e ninguém responder em <strong>30 min</strong>, a IA retoma e avisa — ninguém fica sozinho. <strong>Assumir</strong> também cala a IA; ao <strong>Finalizar</strong>, ela volta a atender quando a pessoa escrever. <strong>Devolver para a IA</strong> faz ela continuar a triagem na hora, a partir do que já foi conversado. Texto livre só até 24 h depois da última mensagem da pessoa; depois disso, use <strong>Modelos da Meta</strong>.
                </details>
              )}
                {!estreito && [['prontas', '💬 Respostas prontas'], ['links', '🔗 Links de venda'], ...(chamadoAtivo.canal === 'whatsapp' ? [['modelos', '📋 Modelos da Meta']] : [])].map(([k, l]) => {
                  const sel = atalho === k;
                  return (
                    <button key={k} type="button" onClick={() => setAtalho(sel ? null : k)}
                      style={{ border: `1px solid ${sel ? '#111' : '#e2e8f0'}`, background: sel ? '#111' : 'white', color: sel ? 'white' : '#334155', borderRadius: 20, padding: '5px 12px', fontSize: 12, fontWeight: 800, cursor: 'pointer' }}>
                      {l} {sel ? '▴' : '▾'}
                    </button>
                  );
                })}
                {!estreito && (
                  <button type="button" onClick={inserirAgenda} title="Põe na resposta o link para a pessoa escolher o dia e o horário"
                    style={{ border: '1px solid #99f6e4', background: '#f0fdfa', color: '#0f766e', borderRadius: 20, padding: '5px 12px', fontSize: 12, fontWeight: 800, cursor: 'pointer' }}>
                    📅 Agendar reunião
                  </button>
                )}
              </div>
              {atalho === 'prontas' && (
                <RespostasProntas contatoNome={chamadoAtivo.user_nome}
                  onInserir={(frase) => { setTexto((t) => (t.trim() ? `${t.replace(/\s+$/, '')}\n${frase}` : frase)); setAtalho(null); }} />
              )}
              {atalho === 'links' && (
                <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 10, marginBottom: 8, background: '#fafafa' }}>
                  <LinksVendaAtendimento canal={chamadoAtivo.canal || 'chat'}
                    onInserir={(frase) => { setTexto((t) => (t.trim() ? `${t.replace(/\s+$/, '')}\n${frase}` : frase)); setAtalho(null); }} />
                </div>
              )}
              {atalho === 'modelos' && chamadoAtivo.canal === 'whatsapp' && (
                <ModelosWhatsapp chamadoId={chamadoAtivo.id} contatoNome={chamadoAtivo.user_nome}
                  onFechar={() => setAtalho(null)}
                  onEnviado={() => { abrirChamado(chamadoAtivo); carregarChamados(); }} />
              )}
              {/* CELULAR (19/12): a folha "+" junta anexos e atalhos numa grade, como o "+" do WhatsApp. */}
              {estreito && folhaMais && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10, padding: '10px 4px 12px', marginBottom: 6, borderBottom: '1px solid #f1f5f9' }}>
                  {[
                    { k: 'prontas', rot: 'Respostas prontas', ic: <MessageCircle size={22} />, cor: '#0D63DB' },
                    { k: 'agenda', rot: 'Agendar reunião', ic: <span style={{ fontSize: 20 }}>📅</span>, cor: '#0f766e' },
                    { k: 'links', rot: 'Links de venda', ic: <span style={{ fontSize: 20 }}>🔗</span>, cor: '#7c3aed' },
                    ...(chamadoAtivo.canal === 'whatsapp' ? [{ k: 'modelos', rot: 'Modelos da Meta', ic: <ClipboardList size={22} />, cor: '#15803d' }] : []),
                    { k: 'doc', rot: 'Documento', ic: <FileText size={22} />, cor: '#475569' },
                    { k: 'camera', rot: 'Câmera', ic: <Camera size={22} />, cor: '#db2777' },
                  ].map((o) => (
                    <button key={o.k} type="button"
                      onClick={() => { setFolhaMais(false); if (o.k === 'doc') fileRef.current?.click(); else if (o.k === 'camera') cameraRef.current?.click(); else if (o.k === 'agenda') inserirAgenda(); else setAtalho(o.k); }}
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, background: 'none', border: 'none', cursor: 'pointer', padding: 0, minWidth: 0 }}>
                      <span style={{ width: 52, height: 52, borderRadius: '50%', background: `${o.cor}14`, color: o.cor, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{o.ic}</span>
                      <span style={{ fontSize: 11.5, color: '#334155', fontWeight: 600, textAlign: 'center', lineHeight: 1.2 }}>{o.rot}</span>
                    </button>
                  ))}
                </div>
              )}
              {estreito && atalho && (
                <button type="button" onClick={() => setAtalho(null)} style={{ display: 'block', margin: '0 0 6px auto', fontSize: 12, fontWeight: 700, color: '#64748b', background: 'none', border: 'none', cursor: 'pointer' }}>Fechar atalho ✕</button>
              )}
              <div style={{ display: 'flex', gap: estreito ? 6 : 8, alignItems: 'flex-end' }}>
                {estreito ? (
                  <button type="button" onClick={() => setFolhaMais(v => !v)} aria-label="Anexos e atalhos" aria-expanded={folhaMais}
                    style={{ background: folhaMais ? '#e2e8f0' : 'none', border: 'none', color: '#334155', cursor: 'pointer', borderRadius: '50%', width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, transform: folhaMais ? 'rotate(45deg)' : 'none', transition: 'transform .15s' }}>
                    <Plus size={24} />
                  </button>
                ) : (
                <button onClick={() => fileRef.current?.click()} aria-label="Anexar arquivo" style={{ background: 'none', border: 'none', color: '#94a3b8', cursor: 'pointer', padding: 8, borderRadius: 8, ...(toque ? { minWidth: 44, minHeight: 44 } : {}) }}>
                  <Paperclip size={16} />
                </button>
                )}
                <textarea
                  ref={campoRef} value={texto} onPaste={handlePaste} enterKeyHint={enterEnvia ? 'send' : 'enter'}
                  spellCheck lang="pt-BR" autoCorrect="on" autoCapitalize="sentences"
                  onChange={e => {
                    const el = e.target;
                    const r = autocorrigir(texto, el.value, el.selectionStart);
                    desfazerRef.current = r.desfazer ? { de: r.texto, para: r.desfazer } : null;
                    setTexto(r.texto);
                    // só reposiciona se nada mais foi digitado nesse meio-tempo (digitação rápida voltava o cursor para trás)
                    if (r.texto !== el.value) requestAnimationFrame(() => { if (el.value !== r.texto) return; try { el.setSelectionRange(r.cursor, r.cursor); } catch { /* campo já trocou */ } });
                  }}
                  onKeyDown={e => {
                    const d = desfazerRef.current;
                    if (e.key === 'Backspace' && d && d.de === texto && e.currentTarget.selectionStart === texto.length) {
                      // devolve a palavra como foi digitada (sem a pontuação que disparou a correção)
                      e.preventDefault(); desfazerRef.current = null;
                      const volta = d.para.slice(0, -1); setTexto(volta);
                      const el = e.currentTarget; requestAnimationFrame(() => { try { el.setSelectionRange(volta.length, volta.length); } catch { /* campo já trocou */ } });
                      return;
                    }
                    // No computador, Enter envia (Shift+Enter quebra linha). No celular, Enter quebra linha e só o botão envia.
                    if (e.key === 'Enter' && !e.shiftKey && enterEnvia && !e.nativeEvent.isComposing) { e.preventDefault(); enviarMensagem(); }
                  }}
                  placeholder={situacaoWa?.janelaFechada ? 'Janela de 24 h fechada — use 📋 Modelos da Meta' : enterEnvia
                    ? (chamadoAtivo.canal === 'email' ? 'Responder por e-mail… (Enter para enviar)' : chamadoAtivo.canal === 'whatsapp' ? 'Responder pelo WhatsApp… (Enter para enviar)' : chamadoAtivo.canal === 'instagram' ? 'Responder pelo direct… (Enter para enviar)' : 'Responder ao cliente… (Ctrl+V para colar print · Enter para enviar)')
                    : (chamadoAtivo.canal === 'email' ? 'Responder por e-mail…' : chamadoAtivo.canal === 'whatsapp' ? 'Responder pelo WhatsApp…' : chamadoAtivo.canal === 'instagram' ? 'Responder pelo direct…' : 'Responder ao cliente…')}
                  rows={estreito ? 1 : 2}
                  // 16 px no celular: abaixo disso o iPhone dá zoom na página ao tocar no campo.
                  style={{ flex: 1, minWidth: 0, padding: estreito ? '11px 14px' : '9px 12px', border: '1px solid #e2e8f0', borderRadius: estreito ? 22 : 10, fontSize: (estreito || toque) ? 16 : 13, resize: 'none', outline: 'none', fontFamily: 'inherit', lineHeight: 1.4, overflowY: 'auto', ...(estreito ? { background: '#f8fafc', maxHeight: 140 } : {}) }}
                />
                <button onClick={enviarMensagem} disabled={(!texto.trim() && !anexos.length) || enviando} aria-label="Enviar"
                  style={{ background: estreito ? '#0D63DB' : '#111111', color: 'white', border: 'none', borderRadius: estreito ? '50%' : 10, padding: 10, ...(toque || estreito ? { minWidth: 44, minHeight: 44 } : {}), flexShrink: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: ((!texto.trim() && !anexos.length) || enviando) ? 0.5 : 1 }}>
                  {enviando ? <Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> : <Send size={15} />}
                </button>
                <input ref={fileRef} type="file" accept={ACEITA_DOCUMENTO} style={{ display: 'none' }} onChange={handleFile} />
                <input ref={cameraRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={handleFile} />
              </div>
            </div>
          ) : (
            <div style={{ padding: '12px 20px', background: '#f8fafc', borderTop: '1px solid #f1f5f9', fontSize: 13, color: '#64748b', textAlign: 'center', flexShrink: 0 }}>
              <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 6, color: '#10b981' }} />
              Chamado finalizado
            </div>
          )}
        </div>
      )}

      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );
}

// Saques PJ "aguardando_pj" de UM cliente, com Aprovar/Reprovar (05/10, pendência 114).
// Lê pelo GET ?ver_como=<uid> de /api/saque (admin/analista) — o mesmo endpoint e o mesmo
// PATCH que o Admin usa (validarPJ). Falha de leitura vira aviso, nunca "nada pendente".
function SaquesPJDoCliente({ userId }) {
  const [estado, setEstado] = useState({ loading: true, erro: '', itens: [] });
  const [empresa, setEmpresa] = useState(null); // 29/12: conferência da empresa sem depender de saque
  const [processando, setProcessando] = useState('');
  const [msg, setMsg] = useState(null);

  async function carregar() {
    try {
      const r = await apiCall(`/api/saque?ver_como=${encodeURIComponent(userId)}`);
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !Array.isArray(j.extrato)) {
        setEstado({ loading: false, erro: j?.error || `HTTP ${r.status}`, itens: [] });
        return;
      }
      const itens = j.extrato.filter((l) => l.tipo === 'saque' && l.status === 'aguardando_pj');
      setEmpresa(j.empresa_a_conferir || null);
      setEstado({ loading: false, erro: '', itens });
    } catch (e) {
      setEstado({ loading: false, erro: e.message || 'falha de rede', itens: [] });
    }
  }
  useEffect(() => { carregar(); }, [userId]);

  async function validar(id, tipo) {
    let motivo = '';
    if (tipo === 'reprovar_pj') {
      motivo = window.prompt('Motivo da reprovação (será exibido ao parceiro):', 'Documentação insuficiente — reenviar contrato social legível');
      if (motivo === null) return;
    } else if (!window.confirm('Confirmar que a documentação foi conferida e o parceiro é sócio da empresa? Isto libera o saque para pagamento.')) {
      return;
    }
    setProcessando(String(id)); setMsg(null);
    try {
      const res = await apiCall(`/api/saque?id=${id}`, { method: 'PATCH', body: JSON.stringify({ acao: tipo, motivo }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) {
        setMsg({ ok: true, txt: tipo === 'aprovar_pj' ? 'PJ validada — saque liberado para pagamento.' : 'Saque reprovado e saldo devolvido.' });
        await carregar();
      } else setMsg({ ok: false, txt: data?.error || `Erro ao processar (HTTP ${res.status}).` });
    } catch (e) { setMsg({ ok: false, txt: 'Erro ao processar: ' + (e.message || e) }); }
    setProcessando('');
  }

  if (estado.loading) return null;
  if (estado.erro) return (
    <div style={{ padding: '8px 20px', fontSize: 12, color: '#b45309', background: '#fffbeb', borderBottom: '1px solid #fde68a' }}>
      Não consegui verificar saques PJ deste cliente: {estado.erro}
    </div>
  );
  async function validarEmpresa() {
    if (!window.confirm(`Confirmar que você conferiu o contrato social e que o parceiro é sócio da empresa ${empresa.razao_social || ''} (${empresa.cnpj})?`)) return;
    setProcessando('empresa'); setMsg(null);
    try {
      const res = await apiCall('/api/saque', { method: 'PATCH', body: JSON.stringify({ acao: 'validar_empresa', user_id: userId, cnpj: empresa.cnpj }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok) { setMsg({ ok: true, txt: 'Empresa validada.' }); await carregar(); }
      else setMsg({ ok: false, txt: data?.error || `Erro ao processar (HTTP ${res.status}).` });
    } catch (e) { setMsg({ ok: false, txt: 'Erro ao processar: ' + (e.message || e) }); }
    setProcessando('');
  }

  if (!estado.itens.length && !msg && !empresa) return null;
  const fmtBRL = (v) => `R$ ${Math.abs(Number(v || 0)).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <div style={{ padding: '10px 20px', background: '#fffbeb', borderBottom: '1px solid #fde68a' }}>
      <div style={{ fontSize: 12, fontWeight: 800, color: '#92400e', marginBottom: 6 }}>
        {empresa ? `Empresa do parceiro ainda não validada: ${empresa.razao_social || ''} (${empresa.cnpj}). Confira o contrato social antes de validar.`
          : `Saque PJ aguardando validação (${estado.itens.length})`}
      </div>
      {empresa && (
        <button onClick={validarEmpresa} disabled={!!processando}
          style={{ padding: '5px 12px', background: '#059669', color: 'white', border: 'none', borderRadius: 7, fontWeight: 700, fontSize: 12, cursor: processando ? 'default' : 'pointer', marginBottom: 6 }}>
          {processando === 'empresa' ? '…' : 'Validar empresa'}
        </button>
      )}
      {msg && <div style={{ fontSize: 12, color: msg.ok ? '#166534' : '#b91c1c', marginBottom: 6 }}>{msg.txt}</div>}
      {estado.itens.map((l) => (
        <div key={l.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', padding: '4px 0' }}>
          <span style={{ fontSize: 12.5, color: '#334155' }}>
            {fmtBRL(l.valor)} · pedido {new Date(l.criado_em).toLocaleDateString('pt-BR')}
          </span>
          <span style={{ display: 'flex', gap: 6 }}>
            <button onClick={() => validar(l.id, 'aprovar_pj')} disabled={!!processando}
              style={{ padding: '5px 12px', background: '#059669', color: 'white', border: 'none', borderRadius: 7, fontWeight: 700, fontSize: 12, cursor: processando ? 'default' : 'pointer' }}>
              {processando === String(l.id) ? '…' : 'Aprovar'}
            </button>
            <button onClick={() => validar(l.id, 'reprovar_pj')} disabled={!!processando}
              style={{ padding: '5px 10px', background: '#fee2e2', color: '#b91c1c', border: 'none', borderRadius: 7, fontWeight: 700, fontSize: 12, cursor: processando ? 'default' : 'pointer' }}>
              Reprovar
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}

// CHAMADO DE DOCUMENTOS DO LEILOEIRO (04/11, pedido do dono). O chamado nasce sozinho quando o
// pedido automático ao leiloeiro não consegue sair (sem e-mail cadastrado, leiloeiro que não
// responde, e-mail que falhou). Aqui a equipe resolve sem sair do chamado: cadastra o contato
// (mesma rota do Admin, /api/leiloeiro-contato), reenvia o pedido com o reply-to que faz a
// resposta entrar sozinha no lote, ou anexa o que chegou por WhatsApp (/api/upload-anexo, a mesma
// rota da Análise). Quando o que foi pedido entra no lote, o BANCO encerra o chamado
// (gatilho zz_anexo_chamado_documentos) — por qualquer caminho que o documento chegue.
const ROTULO_DOC = { matricula: 'Matrícula', edital: 'Edital', regras_venda: 'Regras de venda', regras: 'Regras', laudo: 'Laudo' };
// Texto do pedido ao leiloeiro (WhatsApp / copiar). O e-mail tem o próprio modelo no servidor
// (api/_pedido-leiloeiro-auto.js); aqui é a versão curta, no tom de mensagem.
function mensagemPedidoLeiloeiro(im, faltandoApontado = []) {
  // Matrícula e edital são o mínimo de qualquer pedido (05/11, dono); o resto vem "se houver".
  const faltando = [...new Set(['matricula', (faltandoApontado || []).includes('regras_venda') ? 'regras_venda' : 'edital', ...(faltandoApontado || [])])];
  const itens = faltando.map(t => (t === 'matricula' ? 'a matrícula atualizada do imóvel' : t === 'edital' ? 'o edital do leilão' : (ROTULO_DOC[t] || t).toLowerCase()));
  const lista = itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : itens[0];
  return [
    'Olá, tudo bem?',
    `Aqui é do BidPro Brasil. Estamos analisando para um cliente o lote "${im.titulo || 'do seu leilão'}"${im.cidade ? ` (${[im.cidade, im.estado].filter(Boolean).join('/')})` : ''}${im.numero_processo ? `, processo ${im.numero_processo}` : ''}.`,
    `Para concluir a análise, poderia nos enviar ${lista || 'os documentos do lote'}? Se houver outros anexos do lote (laudo de avaliação, auto de penhora, certidões), pode mandar junto também. Pode ser por aqui mesmo, em PDF.`,
    im.url_lote ? `Lote: ${im.url_lote}` : null,
    'Obrigado!',
  ].filter(Boolean).join('\n\n');
}

const STATUS_PEDIDO = {
  enviado: 'e-mail enviado', represado: 'na fila de envio', aguardando: 'na fila (teto semanal)',
  sem_contato: 'sem contato', equipe_whatsapp: 'leiloeiro não responde', falha: 'e-mail falhou',
  dispensado: 'dispensado', prazo_curto: 'leilão perto demais',
};

const MOTIVO_DONO = {
  resposta_sem_anexo: 'O leiloeiro respondeu sem anexo',
  destinatario_orgao_publico: 'Venda direta de órgão público (sem leiloeiro)',
  sem_resposta_2du: 'Leiloeiro sem resposta há 2 dias úteis',
  resposta_incompleta: 'O leiloeiro respondeu, mas falta documento',
};

function DocumentosLeiloeiroPainel({ chamadoId, encerrado, aoMudar }) {
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [msg, setMsg] = useState(null);
  const [email, setEmail] = useState('');
  const [telefone, setTelefone] = useState('');
  const [tipoAnexo, setTipoAnexo] = useState('matricula');

  async function carregar() {
    try {
      const r = await apiCall(`/api/chamado-documentos?chamado_id=${encodeURIComponent(chamadoId)}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) { setErro(j.error || `HTTP ${r.status}`); return; }
      setErro(''); setD(j);
      if (j.faltando?.length) setTipoAnexo(j.faltando[0]);
    } catch (e) { setErro(e.message || 'falha de rede'); }
  }
  useEffect(() => { carregar(); }, [chamadoId]);

  // `campo`: 'email' ou 'telefone' — o mesmo endpoint grava um ou outro (/api/leiloeiro-contato).
  async function salvarContato(campo = 'email') {
    const valor = (campo === 'email' ? email : telefone).trim();
    if (!valor || !d?.imovel?.fonte) return;
    setOcupado('contato'); setMsg(null);
    try {
      const r = await apiCall('/api/leiloeiro-contato', { method: 'POST', body: JSON.stringify({ fonte: d.imovel.fonte, [campo]: valor }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j?.error) throw new Error(j?.error || `HTTP ${r.status}`);
      if (campo === 'email') setEmail(''); else setTelefone('');
      setMsg({ ok: true, txt: `${campo === 'email' ? 'E-mail' : 'Telefone'} salvo para ${d.imovel.fonte} (vale para todos os lotes dele). Agora é só enviar o pedido.` });
      await carregar();
    } catch (e) { setMsg({ ok: false, txt: 'Não consegui salvar o contato: ' + e.message }); }
    setOcupado('');
  }

  // WhatsApp: abre a conversa JÁ com a mensagem (no aparelho da equipe, sem API paga) e registra no
  // chamado. A janela abre ANTES da chamada ao servidor — depois de um await o navegador bloqueia o pop-up.
  async function pedirWhatsapp(texto) {
    window.open(`https://wa.me/${d.telefone.numero}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
    setOcupado('whatsapp'); setMsg(null);
    try {
      const r = await apiCall('/api/chamado-documentos', { method: 'POST', body: JSON.stringify({ acao: 'whatsapp', chamado_id: chamadoId, mensagem: texto }) });
      const j = await r.json().catch(() => ({}));
      setMsg({ ok: r.ok && j.ok, txt: j.mensagem || j.error || `HTTP ${r.status}` });
    } catch (e) { setMsg({ ok: false, txt: 'WhatsApp aberto, mas não consegui registrar no chamado: ' + (e.message || 'falha de rede') }); }
    setOcupado('');
  }

  async function copiar(texto) {
    try { await navigator.clipboard.writeText(texto); setMsg({ ok: true, txt: 'Mensagem copiada.' }); }
    catch (e) { setMsg({ ok: false, txt: `Não consegui copiar (${e?.message || 'sem permissão'}) — selecione o texto e copie à mão.` }); }
  }

  async function acao(nome, extra = {}) {
    setOcupado(nome); setMsg(null);
    try {
      const r = await apiCall('/api/chamado-documentos', { method: 'POST', body: JSON.stringify({ acao: nome, chamado_id: chamadoId, ...extra }) });
      const j = await r.json().catch(() => ({}));
      setMsg({ ok: r.ok && j.ok, txt: j.mensagem || j.error || (j.ok ? 'Feito.' : `HTTP ${r.status}`) });
      if (r.ok && j.ok && j.chamado) aoMudar?.(j.chamado);
      await carregar();
    } catch (e) { setMsg({ ok: false, txt: e.message || 'falha de rede' }); }
    setOcupado('');
  }

  async function anexar(file) {
    if (!file || !d?.imovel?.id) return;
    if (file.size > 20 * 1024 * 1024) { setMsg({ ok: false, txt: 'Arquivo acima de 20 MB.' }); return; }
    setOcupado('anexo'); setMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file); fd.append('imovel_id', d.imovel.id); fd.append('tipo', tipoAnexo);
      const { data: { session } } = await supabase.auth.getSession();
      const r = await fetch('/api/upload-anexo', { method: 'POST', headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}, body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      // O documento entrou no lote: as análises paradas esperando por ele voltam para a fila.
      const rr = await apiCall('/api/chamado-documentos', { method: 'POST', body: JSON.stringify({ acao: 'regerar', chamado_id: chamadoId }) });
      const jr = await rr.json().catch(() => ({}));
      setMsg(rr.ok && jr.ok
        ? { ok: true, txt: `${ROTULO_DOC[tipoAnexo]} anexada ao lote.${jr.analises ? ` ${jr.analises} análise(s) serão geradas de novo.` : ''}` }
        : { ok: false, txt: `${ROTULO_DOC[tipoAnexo]} anexada, mas não consegui pôr as análises para gerar de novo: ${jr.error || `HTTP ${rr.status}`}` });
      await carregar();
    } catch (e) { setMsg({ ok: false, txt: 'Não consegui anexar: ' + e.message }); }
    setOcupado('');
  }

  const box = { padding: '12px 20px', background: '#f0f9ff', borderBottom: '1px solid #bae6fd', fontSize: 12.5, color: '#0c4a6e' };
  if (erro) return <div style={{ ...box, background: '#fffbeb', borderColor: '#fde68a', color: '#b45309' }}>Não consegui ler o lote deste chamado: {erro}</div>;
  if (!d) return <div style={box}>Carregando o lote…</div>;

  const im = d.imovel;
  const contatoErro = d.contato?.erro;
  const temEmail = !!d.contato?.email;
  const telErro = d.telefone?.erro;
  const temTel = !!d.telefone?.numero;
  const temWhats = temTel && !!d.telefone.whatsapp;
  const juntaErro = Array.isArray(d.junta) ? null : d.junta?.erro || null;
  const juntaContatos = Array.isArray(d.junta) ? d.junta : [];
  const textoPedido = mensagemPedidoLeiloeiro(im, d.faltando);
  const btn = (cor, extra = {}) => ({ padding: '6px 12px', background: cor, color: 'white', border: 'none', borderRadius: 7, fontWeight: 700, fontSize: 12, cursor: ocupado ? 'default' : 'pointer', opacity: ocupado ? 0.6 : 1, ...extra });
  return (
    <div style={box}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
        <b style={{ fontSize: 13 }}>📄 {im.titulo || 'Lote'}</b>
        <span style={{ color: '#475569' }}>{[im.cidade, im.estado].filter(Boolean).join('/')} · {im.leiloeiro || im.fonte}</span>
        <a href={`#/analise?imovel=${im.id}`} style={{ color: '#0D63DB', fontWeight: 700 }}>Abrir análise</a>
        {im.url_lote && <a href={im.url_lote} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>Página do leiloeiro ↗</a>}
      </div>

      {d.chamado?.precisa_dono && !encerrado && (
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '8px 10px', marginBottom: 8, color: '#92400e', display: 'grid', gap: 6 }}>
          <span>🔔 <b>{MOTIVO_DONO[d.chamado.precisa_dono_motivo] || 'Precisa da sua decisão'}</b>{d.chamado.precisa_dono_detalhe ? ` — ${d.chamado.precisa_dono_detalhe}` : ''}</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button onClick={() => acao('dispensar')} disabled={!!ocupado} style={btn('#64748b')}>Ciente (tirar o sinal)</button>
            <button onClick={() => {
              const quando = window.prompt('Confirmou com o leiloeiro? Nova data do leilão (dd/mm/aaaa), se houver. Deixe vazio se não souber:', '');
              if (quando === null) return;
              acao('suspensao', { nova_data: quando.trim() });
            }} disabled={!!ocupado} style={btn('#b45309')}>⏸️ Confirmar suspensão/adiamento</button>
          </div>
        </div>
      )}
      {d.aviso_manual && (
        <div style={{ marginBottom: 6, color: '#92400e', fontWeight: 700 }}>⏸️ Aviso no lote: {d.aviso_manual.texto}</div>
      )}

      <div style={{ marginBottom: 6 }}>
        {d.faltando.length
          ? <>Falta no lote: <b>{d.faltando.map(t => ROTULO_DOC[t]).join(' e ')}</b></>
          : <span style={{ color: '#166534', fontWeight: 700 }}>Matrícula e edital já estão no lote.</span>}
        {d.anexos?.length > 0 && <span style={{ color: '#475569' }}> · no lote: {[...new Set(d.anexos.map(a => ROTULO_DOC[a.tipo] || a.tipo))].join(', ')}</span>}
      </div>

      {!encerrado && d.faltando.length > 0 && (
        <div style={{ display: 'grid', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span>Contato:</span>
            {contatoErro ? <span style={{ color: '#b45309' }}>não consegui consultar ({contatoErro})</span>
              : temEmail ? <b>{d.contato.email}</b>
              : <span style={{ color: '#b45309', fontWeight: 700 }}>sem e-mail cadastrado</span>}
            <span>·</span>
            {telErro ? <span style={{ color: '#b45309' }}>telefone: não consegui consultar ({telErro})</span>
              : temTel ? <a href={temWhats ? `https://wa.me/${d.telefone.numero}` : `tel:+${d.telefone.numero}`} target="_blank" rel="noopener noreferrer" style={{ color: '#15803d', fontWeight: 700 }}>
                  {temWhats ? 'WhatsApp' : 'Telefone'} +{d.telefone.numero}
                </a>
              : <span style={{ color: '#b45309', fontWeight: 700 }}>sem telefone cadastrado</span>}
          </div>
          {/* Reserva (05/11): o que a Junta Comercial publica para o dono do site do lote. Só mostra;
              quem decide usar é a equipe — nada sai sozinho para um endereço da Junta. */}
          {(!temEmail || !temTel) && (juntaErro
            ? <div style={{ color: '#b45309' }}>Junta Comercial: não consegui consultar ({juntaErro})</div>
            : juntaContatos.length > 0 && (
              <div style={{ background: 'white', border: '1px solid #bae6fd', borderRadius: 8, padding: '8px 10px', display: 'grid', gap: 6 }}>
                <span style={{ fontWeight: 700 }}>📇 Pela Junta Comercial (cadastro oficial do leiloeiro dono do site):</span>
                {juntaContatos.map((c, i) => (
                  <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ color: '#475569' }}>{c.nome || 'Leiloeiro'}{c.uf ? ` (${c.uf})` : ''}{c.situacao && c.situacao !== 'ATIVO' ? ` · ${c.situacao.toLowerCase()}` : ''}</span>
                    {c.telefones.map(t => (
                      <span key={t.numero} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                        <a href={`tel:+${t.numero}`} style={{ color: '#15803d', fontWeight: 700 }}>📞 {t.texto}</a>
                        {t.celular && <a href={`https://wa.me/${t.numero}`} target="_blank" rel="noopener noreferrer" style={{ color: '#16a34a', fontSize: 11 }}>WhatsApp?</a>}
                        {!temTel && !telErro && <button onClick={() => setTelefone(t.texto)} disabled={!!ocupado} style={btn('#64748b', { padding: '2px 8px', fontSize: 11 })}>usar</button>}
                      </span>
                    ))}
                    {c.email && <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                      <b>{c.email}</b>
                      {!temEmail && !contatoErro && <button onClick={() => setEmail(c.email)} disabled={!!ocupado} style={btn('#64748b', { padding: '2px 8px', fontSize: 11 })}>usar este e-mail</button>}
                    </span>}
                  </div>
                ))}
              </div>
            ))}
          {((!temEmail && !contatoErro) || (!temTel && !telErro)) && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {!temEmail && !contatoErro && <>
                <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder={`e-mail do leiloeiro (${im.fonte})`}
                  style={{ flex: '1 1 200px', padding: '6px 10px', borderRadius: 7, border: '1px solid #cbd5e1', fontSize: 12 }} />
                <button onClick={() => salvarContato('email')} disabled={!!ocupado || !email.trim()} style={btn('#0f766e')}>{ocupado === 'contato' ? 'Salvando…' : 'Salvar e-mail'}</button>
              </>}
              {!temTel && !telErro && <>
                <input type="tel" value={telefone} onChange={e => setTelefone(e.target.value)} placeholder="WhatsApp/telefone: (11) 98765-4321"
                  style={{ flex: '1 1 180px', padding: '6px 10px', borderRadius: 7, border: '1px solid #cbd5e1', fontSize: 12 }} />
                <button onClick={() => salvarContato('telefone')} disabled={!!ocupado || !telefone.trim()} style={btn('#0f766e')}>{ocupado === 'contato' ? 'Salvando…' : 'Salvar telefone'}</button>
              </>}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button onClick={() => acao('enviar')} disabled={!!ocupado || !temEmail} title={temEmail ? '' : 'Cadastre o e-mail do leiloeiro primeiro'}
              style={btn(temEmail ? '#0D63DB' : '#94a3b8')}>{ocupado === 'enviar' ? 'Enviando…' : '✉️ Enviar e-mail pronto'}</button>
            {temWhats && (
              <button onClick={() => pedirWhatsapp(textoPedido)} disabled={!!ocupado} style={btn('#16a34a')}>
                {ocupado === 'whatsapp' ? 'Registrando…' : '💬 Pedir pelo WhatsApp'}
              </button>
            )}
            <span style={{ color: '#64748b' }}>ou anexe o que chegou:</span>
            <select value={tipoAnexo} onChange={e => setTipoAnexo(e.target.value)} style={{ padding: '5px 8px', borderRadius: 7, border: '1px solid #cbd5e1', fontSize: 12 }}>
              <option value="matricula">Matrícula</option>
              <option value="edital">Edital</option>
              <option value="regras_venda">Regras de venda</option>
            </select>
            <label style={{ ...btn('#475569'), display: 'inline-block' }}>
              {ocupado === 'anexo' ? 'Anexando…' : '📎 Anexar arquivo'}
              <input type="file" accept={ACEITA_DOCUMENTO} disabled={!!ocupado} style={{ display: 'none' }}
                onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; anexar(f); }} />
            </label>
          </div>
        </div>
      )}

      {!encerrado && d.faltando.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary style={{ cursor: 'pointer', color: '#0D63DB', fontWeight: 700 }}>Ver / copiar a mensagem do pedido</summary>
          <textarea readOnly value={textoPedido} rows={7}
            style={{ width: '100%', marginTop: 6, padding: 8, borderRadius: 7, border: '1px solid #cbd5e1', fontSize: 12, fontFamily: 'inherit', boxSizing: 'border-box' }} />
          <button onClick={() => copiar(textoPedido)} style={btn('#475569', { marginTop: 4 })}>📋 Copiar mensagem</button>
        </details>
      )}

      {!encerrado && (
        <div style={{ marginTop: 8 }}>
          <button onClick={() => {
            const motivo = window.prompt('Por que fechar este chamado? (fica registrado no chamado)', '');
            if (motivo && motivo.trim()) acao('fechar', { motivo: motivo.trim() });
          }} disabled={!!ocupado} style={btn('#475569')}>Fechar com motivo</button>
        </div>
      )}

      {msg && <div style={{ marginTop: 8, fontWeight: 600, color: msg.ok ? '#166534' : '#b91c1c' }}>{msg.txt}</div>}

      {d.pedidos?.length > 0 && (
        <div style={{ marginTop: 8, color: '#475569', fontSize: 11.5 }}>
          Pedidos: {d.pedidos.slice(0, 5).map(p => (
            `${new Date(p.criado_em).toLocaleDateString('pt-BR')} ${STATUS_PEDIDO[p.status] || p.status}${p.respondido_em ? ' · respondido' : ''}`
          )).join(' · ')}
        </div>
      )}
    </div>
  );
}
