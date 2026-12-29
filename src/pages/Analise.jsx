import { buscaDaAmostra } from '../utils/buscaAmostra';
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { leilaoEncerrado, pracaMaisDescontada, dataBR, pracaAtualPorData, liberaEquipePosLeilao } from '../utils/leilaoEncerrado';
import { useIsMobile } from '../utils/useIsMobile';
import {
  FileText, Loader2, Sparkles, BarChart3, ShieldAlert, TrendingUp,
  CheckCircle2, XCircle, AlertTriangle, Printer, ExternalLink,
  Save, ChevronDown, ChevronUp, UploadCloud, Building2, MapPin,
  Home, ClipboardList, LineChart, Award, Info, RefreshCw, Lock, FileWarning,
  Scale, Search, User, Calendar, ChevronRight, AlertCircle, MessageCircle, ClipboardCheck, CreditCard,
} from 'lucide-react';
import { arquivoParaBase64, ACEITA_DOCUMENTO } from '../utils/arquivo';
import { reportarErroCliente } from '../utils/reportarErro';
import { registrarEvento } from '../utils/tracker';
import { extrairDadosDocumento, extrairDadosDocumentoUrl, gerarParecer, extrairDadosDeArquivo, textoDeArquivo, consolidarDocsImovel, extrairLoteDoEdital, transcreverDocumento, lerPaginaDoLote } from '../utils/claude';
import { ehTextoSoCarimbo, ehEditalMultiLote, textoUtil, escolherParcelamento, ehNomeDeCarimbo } from '../utils/loteNoEdital';
import { calcularMetricasCenario, calcularTetoLance, calcularSAC, calcularPrice, calcularVPL, calcularTIR, calcularPayback, calcularMultiplo, fluxoLocacao, TMA_PADRAO, fmt, fmtPct, moedaOuTraco, pctOuTraco, SEM_MEDIDA } from '../utils/calculos';
import { caixaMatriculaUrl, caixaRegrasVendaUrl } from '../utils/caixa';
import { ehDocArquivo, ehMatriculaValida, hrefDoc } from '../utils/documento';
import { faltaAreaParaValor } from '../lib/valor-sem-area';
import { loadImoveis, saveImoveis, generateId } from '../utils/storage';
import { useAuth } from '../contexts/AuthContext';
import { useAnalises } from '../contexts/AnalisesContext';
import { supabase } from '../utils/supabase';
import { lerComRenovacao } from '../lib/sessao-expirada';
import { lerCotas, bloqueado } from '../utils/cotaAnalise';
import { assinarAnexos, chaveDocCanonica, ANEXO_COM_ARQUIVO } from '../utils/docUrl';
import TabelaAmortizacao from '../components/TabelaAmortizacao';
import ParecerJuridicoCard from '../components/ParecerJuridicoCard';
import MatriculaLeitura from '../components/MatriculaLeitura';
import { gerarPDF } from '../components/RelatorioPDF';
import { gerarLaudoPDF } from '../components/LaudoPDF';
import { gerarDocumentalPDF, rotuloExecutado } from '../components/DocumentalPDF';
import ComparativoMatricula from '../components/ComparativoMatricula';
import { PartesProcesso } from '../components/PartesProcesso';
import { gerarCombinadoPDF } from '../components/CombinadoPDF';
import { scoreBidPro, scoreLabel } from '../utils/score';
import { apiCall } from '../utils/apiCall';
import NotaMetodologica from '../components/NotaMetodologica';
import { fotosDoImovel } from '../utils/fotosImovel';
import RevisarTexto from '../components/RevisarTexto';
import { alertaAvaliacaoMercado } from '../utils/alertaAvaliacao';
import { COMISSAO_LEILOEIRO_PCT, ITBI_REGISTRO_PCT } from '../lib/rentabilidade';
import { faltaNoRelatorio, relatorioEntregue } from '../lib/entrega-relatorio';
import { vendasDe, locacoesDe, totalAmostrasDe, RAIO_NIVEL, precoM2DoRelatorio } from '../lib/niveis-mercado';
import { aplicarCondicoesEdital, pagamentoNaoConfirmado, AVISO_PAGAMENTO_NAO_CONFIRMADO } from '../lib/condicoes-pagamento';
import { fraseTerrenoExcedente } from '../lib/terreno-excedente';
import { vereditoMercadologico, fraseOrigemAmostras } from '../lib/veredito-mercadologico';
import { soAceitaAVista } from '../data/pagamento.js';
import { VAZIO } from '../lib/viabilidade-vazio.js';
import { dataBrParaIso } from '../../api/_data-br.js';
import { definirTrabalhoNaoSalvo } from '../utils/swAtualizacao';
import EnviarEmailCasoLote from '../components/EnviarEmailCasoLote';
import { podeVerLeiloeiro, CHECKOUT_LEILOEIRO } from '../utils/leiloeiroAcesso';
import { usePlanos } from '../contexts/PlanosContext';
import { tipoDoAnexo } from '../lib/tipo-anexo';
import AnaliseTecnica from '../components/AnaliseTecnica';
import { preencherPrazoReforma, tetoDeReforma, ORIGEM_REFORMA, ROTULO_ORIGEM_REFORMA } from '../lib/analise-tecnica';

// Rótulos do tipo de ocupação no Raio-X jurídico (Fase 1).
const OCUP_LABEL_A = {
  desocupado: 'Desocupado', proprietario: 'Ocupado pelo proprietário', locatario: 'Ocupado por locatário',
  posseiro: 'Ocupado por posseiro', comodato: 'Ocupado (comodato)', invasao: 'Ocupado (invasão)',
};

// VAZIO mora em src/lib/viabilidade-vazio.js (30/11): o relatório sem clique (api/relatorio-fila-cron.js) usa o mesmo.

// FONTE DA AMOSTRA: nome do portal + busca (29/12; o link direto, escrito pela pesquisa, abria anúncio expirado).
function FonteAmostra({ a }) {
  const busca = buscaDaAmostra(a);
  return <>{a?.fonte || '—'}{busca && <> · <a href={busca} target="_blank" rel="noopener noreferrer" title="Procura anúncios parecidos. O anúncio original pode já ter saído do ar." style={{ color:'#2563eb' }}>procurar ↗</a></>}</>;
}

// LOTE MANUAL (05/10, achado do dono: "o lote inserido manualmente não aparece nas análises").
// Lote do acervo é relido do banco pelo uuid; o manual (`tsn_…`) só existe no que a análise gravou.
// Gerava com `imovel: null` e, ao reabrir pela lista, a tela abria com o formulário zerado (valor 0,
// área 0, sem o card de anexos) — com cara de análise sumida. Agora a geração grava esta FOTO do lote
// e a reabertura a lê de volta (ou, nas análises antigas, remonta de `inputs.parecerInputs.d`).
const ID_ACERVO_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ehIdManual = (id) => !!id && !ID_ACERVO_RE.test(String(id));
const fotoLoteManual = (x, id, linkEdital) => ({
  id, manual: true, titulo: x?.nome || x?.endereco || 'Imóvel', tipo: x?.tipo || '', endereco: x?.endereco || '',
  cidade: x?.cidade || '', estado: x?.estado || '', valorAvaliacao: Number(x?.valorAvaliacao) || 0,
  valorMinimo: Number(x?.valorArrematacao) || 0, areaM2: Number(x?.areaM2) || 0, areaTerrenoM2: Number(x?.areaTerrenoM2) || 0, leiloeiro: x?.leiloeiro || '',
  dataLeilao: dataBrParaIso(x?.dataLeilao) || '', modalidade: x?.origem || '', linkEdital: linkEdital || '',
});

const STATUS_OPTS = [
  ['analise','Em Análise'],['aprovado','Aprovado'],['arrematado','Arrematado'],
  ['em_reforma','Em Reforma'],['venda','À Venda'],['alugado','Alugado'],
  ['concluido','Concluído'],['reprovado','Reprovado'],
];

const TIPO_OPTS = [['casa','Casa'],['apartamento','Apartamento'],['terreno','Terreno'],['comercial','Comercial']];

const inp = { width:'100%', padding:'9px 11px', border:'1px solid #e2e8f0', borderRadius:8, fontSize:13, background:'white', color:'#111111', boxSizing:'border-box' };
const lbl = { fontSize:10, fontWeight:700, color:'#64748b', display:'block', marginBottom:5, textTransform:'uppercase', letterSpacing:0.5 };

function Field({ label, name, value, onChange, type='text', opts=[], rows=2, ph='', prefix='' }) {
  const s = { ...inp, background: prefix ? '#f8fafc' : 'white' };
  return (
    <div>
      <label style={lbl}>{label}</label>
      {type==='select'
        ? <select name={name} value={value} onChange={onChange} style={s}>{opts.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select>
        : type==='textarea'
        ? <textarea name={name} value={value} onChange={onChange} rows={rows} placeholder={ph} style={{...s,resize:'vertical'}}/>
        : <div style={{position:'relative'}}>
            {prefix && <span style={{position:'absolute',left:10,top:'50%',transform:'translateY(-50%)',fontSize:12,color:'#64748b',fontWeight:600}}>{prefix}</span>}
            <input name={name} type={type} value={value} onChange={onChange} placeholder={ph} style={{...s,paddingLeft:prefix?28:s.padding}}/>
          </div>
      }
    </div>
  );
}

function Section({ step, title, icon: Icon, color='#0D63DB', open, onToggle, badge, children, id }) {
  return (
    <div id={id} style={{background:'white',borderRadius:16,border:'1px solid #e2e8f0',overflow:'hidden',boxShadow:'0 1px 4px rgba(0,0,0,0.04)',scrollMarginTop:'80px'}}>
      <button onClick={onToggle} style={{width:'100%',padding:'16px 20px',border:'none',background:'white',cursor:'pointer',display:'flex',alignItems:'center',gap:14,textAlign:'left'}}>
        <div style={{width:36,height:36,borderRadius:10,background:open?color:'#f1f5f9',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,transition:'background 0.2s'}}>
          <Icon size={17} color={open?'white':color}/>
        </div>
        <div style={{flex:1}}>
          <div style={{display:'flex',alignItems:'center',gap:8}}>
            {step && <span style={{fontSize:10,fontWeight:800,color:open?color:'#94a3b8',textTransform:'uppercase',letterSpacing:1}}>Etapa {step}</span>}
            {badge && <span style={{fontSize:10,fontWeight:700,padding:'2px 8px',borderRadius:20,background:open?color+'18':' #f1f5f9',color:open?color:'#94a3b8'}}>{badge}</span>}
          </div>
          <div style={{fontSize:15,fontWeight:800,color:'#111111',marginTop:1}}>{title}</div>
        </div>
        {open ? <ChevronUp size={16} color="#94a3b8"/> : <ChevronDown size={16} color="#94a3b8"/>}
      </button>
      {open && <div style={{padding:'0 20px 20px',borderTop:'1px solid #f1f5f9'}}>{children}</div>}
    </div>
  );
}

function BandaMercado({ n, titulo, sub, cor = '#0D63DB' }) {
  return (
    <div style={{ display:'flex', alignItems:'center', gap:10, marginTop:2 }}>
      <span style={{ width:22, height:22, borderRadius:7, background:cor, color:'white', display:'inline-flex', alignItems:'center', justifyContent:'center', fontSize:12, fontWeight:900, flexShrink:0 }}>{n}</span>
      <span style={{ fontSize:12.5, fontWeight:800, color:'#0f172a', textTransform:'uppercase', letterSpacing:0.5 }}>{titulo}</span>
      {sub && <span style={{ fontSize:11, color:'#94a3b8', fontWeight:600 }}>· {sub}</span>}
      <span style={{ flex:1, height:1, background:'#e2e8f0' }} />
    </div>
  );
}

// O limite NÃO mora mais aqui: vem de `minhas_cotas` no banco (via utils/cotaAnalise).
// Havia quatro cópias desta tabela no frontend e todas já divergiam do servidor.
const ROLES_SEM_LIMITE = ['admin'];
// Documental/jurídico só a partir do Investidor Pro (explorador/consultor não têm).
const ROLES_SEM_DOCUMENTAL = ['explorador']; // consultor liberado em 14/10 (limite_ia documental = 5)
const ROLES_COM_CNJ   = ['top2','assessorado','clube','analista','advogado','admin'];
// "Pedir ao leiloeiro" (12/09, pedido do dono; restrito à equipe em 17/09 — o cliente
// Assessorado tinha acesso e o dono decidiu que essa comunicação com o leiloeiro deve
// ser só da equipe interna, nunca do cliente). Espelha ROLES_PEDIDO_LEILOEIRO em
// api/pedir-documento-leiloeiro.js — o servidor confere de novo (a tela só evita mostrar
// um botão que a API recusaria).
const ROLES_PEDIDO_LEILOEIRO = ['admin', 'analista', 'advogado']; // 05/10: sem 'suporte' — só quem faz as análises (pedido do dono)

export default function Analise() {
  const location = useLocation();
  const nav = useNavigate();
  const isMobile = useIsMobile();
  const { user, role, nome, planoLegado, effectiveUserId, impersonate, roleSimulado } = useAuth();
  // MODO SUPORTE (20/08): a cota tem de ser a de QUEM se está vendo, não a do admin logado.
  // `minhas_cotas` aceita p_user_id e libera admin/analista a ler de terceiros — mas a tela
  // passava `user.id` (o admin). Resultado ao ver a conta do Marcelo: contador "0/0" (cota do
  // admin) e, pior, o botão de gerar/atualizar TRAVADO (bloqueado(0/0)=true) — o dono clicava em
  // "atualizar pesquisa" e nada acontecia. `effectiveUserId` = impersonado no suporte, senão o
  // próprio usuário (fallback user.id). Sem suporte, é o mesmo id de antes: comportamento igual.
  const cotaUid = effectiveUserId || user?.id;
  // O IMÓVEL NÃO PODE DEPENDER SÓ DO `location.state` (10/09 — Neuma, ao vivo). Ela clicou em
  // "Analisar" num lote de Feira de Santana e a tela remontou 1,2 s depois (dois pageviews de
  // /analise no rastro). Na segunda montagem o state tinha sumido, e o efeito foi silencioso e
  // cruel: `analiseImovelId` cai para `d.id` — o id LOCAL, SEMPRE preenchido — então a tela
  // parecia inteira (mostrou a cota 0/10, disparou os eventos), mas o formulário estava vazio.
  // Ela clicou em Gerar SETE VEZES e as sete bateram em "imóvel sem endereço/cidade", num lote
  // que tem endereço, bairro, cidade, UF e coordenadas no banco.
  //
  // A MESMA perda explicava o segundo sintoma que o dono relatou no mesmo dia: sem imóvel,
  // `semImovelBase` fica true e a INCLUSÃO MANUAL abre sozinha — num lote que já tem documentos.
  // Uma raiz, dois defeitos.
  //
  // Agora o id viaja na URL (`/analise?imovel=<uuid>`) e o state é só o caminho rápido. Com o id
  // na URL a tela se recupera de remount, de recarregar a página e de link colado — coisas que
  // `history.state` não garante.
  const [params] = useSearchParams();
  const idDaUrl = (params.get('imovel') || '').trim() || null;
  const [imovelRecuperado, setImovelRecuperado] = useState(null);
  // Texto dos anexos de um lote MANUAL, relido da própria análise (ver api/_docs-manuais.js).
  const [docsRecuperados, setDocsRecuperados] = useState(null);
  // O recuperado VENCE o state: o state que a lista passa é magro ({id, título, cidade}); quando a
  // recuperação roda é porque ele não servia (ver o efeito RECUPERAÇÃO).
  // Leiloeiro só para plano pago (21/10, dono — utils/leiloeiroAcesso.js): sem plano, o lote chega à tela sem nome
  // do leiloeiro, link e documentos hospedados no site dele (a amostra do relatório de mercado continua).
  const verLeiloeiro = podeVerLeiloeiro(role);
  // #265 (21/10): fonte e foto também identificam o leiloeiro. A cópia do imóvel guardada numa análise ANTIGA
  // (antes da máscara) chega crua por aqui — fora da Caixa/lote manual, some a fonte e a foto vai pelo proxy por id.
  const FONTES_NEUTRAS = ['CEF', 'caixa', 'MANUAL', 'EDITAL_DJEN'];
  const mascararLeiloeiro = (im) => {
    if (!im || verLeiloeiro) return im;
    const neutra = FONTES_NEUTRAS.includes(im.fonte) || /^(webhook|parceiro)_/.test(im.fonte || '');
    const ehCaixa = im.fonte === 'CEF' || im.fonte === 'caixa';
    const uuid = /^[0-9a-f-]{36}$/i.test(String(im.id || ''));
    return {
      ...im, leiloeiro: null, urlLote: null, linkEdital: null, linkMatricula: null, anexos: [],
      ...(neutra ? {} : { fonte: null, fonteId: null }),
      ...(ehCaixa || !im.foto || String(im.foto).startsWith('/') ? {} : { foto: uuid ? `/api/img-proxy?imovel=${im.id}&capa=1` : null, fotos: undefined }),
    };
  };
  const imovelInicial = mascararLeiloeiro(imovelRecuperado || location.state?.imovel);
  // PRO NO PICO DE INTENÇÃO (25/10, arena — passo 7). Amostra esgotada e fim do 1º relatório são os dois momentos
  // em que o explorador mais quer o próximo passo; o modal mandava a /planos (sem preço, sem rastro). Agora vai
  // DIRETO ao checkout do Pro com `volta=<lote>` (o checkout aprovado devolve a pessoa a este imóvel) e grava o
  // clique em `lp_cta` com um alvo por ponto de origem. Preço só do planos_config (`doBanco`) — nunca escrito à mão.
  const planosCtx = usePlanos();
  const precoProNum = planosCtx?.top2?.doBanco && Number(planosCtx.top2.preco) > 0 ? Number(planosCtx.top2.preco) : null;
  const fmtPreco = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const precoPro = precoProNum ? `${fmtPreco(precoProNum)}/mês` : null;
  const ehUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
  const voltaImovel = [idDaUrl, imovelInicial?.id].find(ehUuid) || '';
  const irCheckoutPro = (alvo) => {
    registrarEvento('lp_cta', { alvo, detalhe: `imovel=${voltaImovel};role=${role || ''}` });
    nav(`${CHECKOUT_LEILOEIRO}${voltaImovel ? `&volta=${voltaImovel}` : ''}&origem=${alvo}`);
  };
  // Arremate atribuído pela equipe: gera os relatórios EM NOME DO cliente (paraUserId)
  // para que eles pertençam a ele (aparecem nas Análises/acompanhamento do cliente).
  const paraUserId = location.state?.paraUserId || null;
  // Arremate atribuído com docs → gera os 3 relatórios EM SEQUÊNCIA automaticamente
  // (mercadológico → documental → laudo), lendo os anexos. Só na chegada da atribuição.
  const autoGerar = location.state?.autoGerar || false;
  // Modo "inclusão manual de lote": cola URL e/ou anexa edital/matrícula; a IA
  // extrai e libera os relatórios. Vira um botão de opção no menu — ao ativar, a
  // inclusão manual sobe pro topo do centro e a geração de relatórios fica abaixo.
  // Sem imóvel da base (entrada 100% manual) já começa ligado e não desliga.
  // Enquanto houver id na URL, este lote VEIO do acervo — mesmo que a linha ainda esteja
  // chegando. Sem esta condição a inclusão manual abria sozinha no intervalo entre a montagem e
  // a resposta do banco (e ficava aberta de vez quando o state se perdia): foi o "campo de
  // inclusão manual expandido num imóvel que tem documentos anexados" relatado em 10/09.
  const semImovelBase = !imovelInicial && !idDaUrl;
  // Lote manual reaberto pela lista abre como qualquer análise: o texto dos anexos volta da própria
  // análise. Só se não houver nada guardado (análise anterior a 05/10) o card de anexos abre.
  const [modoManual, setModoManual] = useState(location.state?.manual || semImovelBase);

  const temCNJ = ROLES_COM_CNJ.includes(role);
  const semLimite = ROLES_SEM_LIMITE.includes(role);

  const [cotaMercado, setCotaMercado] = useState(null);
  const [upgrade, setUpgrade] = useState(null); // popup de compra: null | { tipo:'plano'|'cota', titulo }
  const [entendaAberto, setEntendaAberto] = useState(false); // "Entenda cada número deste relatório" (explorador)

  const limiteRole = Number(cotaMercado?.limite || 0);
  const analisesUsadas = Number(cotaMercado?.usado || 0);
  const analisesBonus = Number(cotaMercado?.bonus || 0);
  // Regra ÚNICA em `cotaAnalise.bloqueado()` — inclui o crédito comprado, que o servidor
  // aceita (`gerar-analise.js:1551` → `pode_debitar`) e a tela ignorava, deixando o cliente
  // que RECARREGOU preso em "Limite atingido". Não duplicar esta lógica: mexeu no banco,
  // mexe no espelho, e as telas acompanham.
  const analisesBloqueado = bloqueado(cotaMercado);
  const temCredito = Number(cotaMercado?.credito_saldo || 0) > 0;
  // "amostra" = contador VITALÍCIO (explorador). Quem decide é o banco, não o papel adivinhado
  // na tela: dizer "este mês" a quem tem amostra faz a pessoa esperar uma renovação que não vem.
  const ehAmostra = !!cotaMercado?.amostra;

  // Lê a cota do BANCO (minhas_cotas espelha exatamente o que consumir_analise_por escreve).
  // O CONSUMO é server-side; aqui só LEMOS para pintar a tela — no mount e após cada geração.
  const carregarCota = React.useCallback(async () => {
    if (!cotaUid || semLimite) return;
    const c = await lerCotas(supabase, cotaUid, { roleSimulado });   // no suporte, a cota do cliente visto (não a do admin)
    // `credito_saldo` vem no TOPO do retorno, não dentro de `mercado`: sem carregá-lo junto,
    // a tela não sabe que o cliente recarregou e segue barrando o que o servidor liberaria.
    if (c?.mercado) setCotaMercado({ ...c.mercado, credito_saldo: Number(c.credito_saldo || 0) });
  }, [cotaUid, semLimite, roleSimulado]);

  useEffect(() => { carregarCota(); }, [carregarCota]);

  // LEILÃO ENCERRADO — mesma regra do servidor (api/_leilao-encerrado.js). O gate de lá já
  // recusava gerar (sem cobrar cota), mas esta tela seguia oferecendo os três botões: o cliente
  // clicava, esperava, e só então tomava o "não". Achado do dono em 07/08, no lote de Guarulhos.
  // 14/10: a EQUIPE gera de lote encerrado sem lance (proposta de compra direta) — o servidor já
  // aceitava (ehEquipe); aqui o gate deixa de travar os botões e a tela avisa o porquê.
  const loteEncerradoReal = leilaoEncerrado(imovelInicial);
  const propostaPosLeilao = loteEncerradoReal.encerrado && liberaEquipePosLeilao(imovelInicial, role);
  const loteEncerrado = propostaPosLeilao ? { ...loteEncerradoReal, encerrado: false } : loteEncerradoReal;
  // SEMENTE DO FORMULÁRIO A PARTIR DO IMÓVEL (extraída em 31/08 para poder ser REUSADA).
  // Era o corpo do inicializador de `useState`, que roda UMA ÚNICA VEZ no mount — ver o efeito
  // de re-semeadura logo abaixo do `useState` para o porquê.
  const sementeDoImovel = (im) => {
    if (!im) return { ...VAZIO, id: generateId() };
    // O lance que abre o formulário é o da praça MAIS DESCONTADA ainda disponível — não o
    // `valor_minimo` cru, que é a 1ª praça (a mais cara) sempre que o lote tem duas. Era daí que
    // saíam as projeções que o dono viu na apresentação, feitas sobre a praça mais PRÓXIMA.
    const pracaAlvo = pracaMaisDescontada(im);
    const imovelInicial = im;   // mantém o corpo abaixo idêntico ao original
    return {
      // `id` é o id LOCAL do portfólio (`tsn_…`), gerado sempre — inclusive para lote vindo do
      // acervo. Guardar o uuid REAL à parte (10/08): sem ele, quem seguisse do portfólio para
      // "Arrematei" gravava o `tsn_…` em `arrematados.imovel_id`, e esse id não casa com
      // `imovel_anexos`/`analises_mercado`/`imoveis_leilao` — documentos somem, upload é
      // recusado e a lista de arremates zera inteira. O uuid já existia na tela
      // (`analiseImovelId`), só não sobrevivia ao registro salvo.
      ...VAZIO, id: generateId(), imovelIdAcervo: imovelInicial.id || null, nome: imovelInicial.titulo||'',
      tipo: imovelInicial.tipo||'apartamento', endereco: imovelInicial.endereco||'',
      cidade: imovelInicial.cidade||'', estado: imovelInicial.estado||'',
      valorAvaliacao: imovelInicial.valorAvaliacao||0, valorArrematacao: pracaAlvo.valor || imovelInicial.valorMinimo || 0,
      areaM2: imovelInicial.areaM2||0, leiloeiro: imovelInicial.leiloeiro||'',
      dataLeilao: (pracaAlvo.data ? String(pracaAlvo.data).slice(0,10) : imovelInicial.dataLeilao) || '', origem: imovelInicial.modalidade||'extrajudicial',
      // 28/11: decide as custas da ação de imissão de posse (calculos.js → exigeAcaoImissao). Vazio = sem informação.
      ocupacao: imovelInicial.ocupacao || '',
      // "SÓ À VISTA" É AFIRMAÇÃO, E PRECISA DE PROVA (15/08, achado do dono). Ela vem do
      // `forma_pagamento` do acervo e DESABILITA o cenário financiado na tela — o
      // investidor nem vê a opção. Num lote cujo título anuncia "Entrada 30% + 240x", o
      // relatório saía com "Custo mensal R$ 0,00 · Sem parcela (à vista)": capital
      // necessário, custo mensal, ROI e teto de lance, todos calculados sobre a premissa
      // errada. Medido: 132 lotes ativos com entrada/parcelamento no título gravados como
      // `a_vista`. Agora, qualquer indício de parcelamento lido no DOCUMENTO ou no anúncio
      // (`doc_fatos.pagamento`) destrava o cenário — o acervo deixa de ter a última palavra
      // contra o que o próprio leiloeiro publicou.
      // 15/11 (arena): `sinalPct > 0` saiu — sinal sozinho é prova fraca (entrada + saldo à vista continua à vista) e o
      // servidor já não o aceita; a tela destravava o parcelado por um critério que o servidor recusava.
      somenteAVista: soAceitaAVista(imovelInicial.pagamento)
        && !(Number(imovelInicial.docFatos?.pagamento?.parcelas) >= 2
          || imovelInicial.docFatos?.pagamento?.financiavel === true),
      // Venda direta e Licitação (Caixa) normalmente NÃO têm leiloeiro → sem taxa.
      // Demais: 5% (editável — alguns leiloeiros cobram mais). Confirmar no edital.
      taxaLeiloeiroPercentual: /venda[_ ]?direta|licitac/i.test(imovelInicial.modalidade||'') ? 0 : 5,
      // PADRÃO LEGAL DO LOTE JUDICIAL (31/08, ampliado 12/09). O parcelado do VAZIO — 5% de
      // entrada em 360 meses a 12% a.a. — é financiamento BANCÁRIO, e num leilão judicial esse
      // produto não existe: o que existe é o art. 895 do CPC (entrada mínima de 25%, saldo em
      // até 30 meses, imóvel hipotecado ao juízo até quitar). Deixar o default bancário fazia o
      // cenário parcelado sair plausível e errado — parcela pequena, payback longo e capital de
      // entrada subestimado em 20 pontos.
      //
      // 12/09 (achado do dono, relendo a projeção do galpão de Feira de Santana): o parcelamento
      // do art. 895 NÃO cobra JUROS — é saldo dividido em parcelas mensais sujeitas apenas a
      // CORREÇÃO MONETÁRIA (o índice vem do edital; sem ele publicado, tratar como 0% real é
      // mais correto do que herdar uma taxa de financiamento bancário). Manter `cetAnual: 12` // padrao-ok: comentário histórico, não é atribuição
      // aqui inflava a parcela em ~28% (R$ 16.588 em vez de ~R$ 13.459 — a AMORTIZAÇÃO pura,
      // sem juros nenhum) e subestimava o lucro projetado na mesma proporção. Quando o edital
      // trouxer a taxa/índice real, `aplicarExtracao` sobrescreve; até lá, 0% descreve o
      // parcelamento judicial melhor do que um financiamento que ninguém está cobrando.
      ...(String(imovelInicial.modalidade || '').toLowerCase() === 'judicial'
        ? { sinalPercentual: 25, prazoMeses: 30, cetAnual: 0, origemCondicoesPagamento: 'padrao_legal' }
        : {}),
    };
  };

  const [d, setD] = useState(() => sementeDoImovel(imovelInicial));

  // RECUPERAÇÃO PELO ID DA URL. Só age quando o state NÃO trouxe o imóvel (ou trouxe uma versão
  // magra, sem endereço nem cidade — é o que `MinhasAnalises` e o toast passam: {id, título,
  // cidade, estado}). Lê a linha do acervo e re-semeia. Sem isto, a tela fica "montada e vazia",
  // que é o estado em que a Neuma clicou sete vezes sem nada acontecer.
  const recuperouRef = React.useRef(false);
  useEffect(() => {
    if (!idDaUrl || recuperouRef.current) return;
    const jaTem = location.state?.imovel;
    const manual = ehIdManual(idDaUrl);
    // Lote manual: só a foto completa (`manual: true`) serve — a magra da lista tem cidade e nada mais.
    if (jaTem && String(jaTem.id) === idDaUrl && (manual ? jaTem.manual : (jaTem.endereco || jaTem.cidade))) return; // state serve
    recuperouRef.current = true;
    let vivo = true;
    if (manual) {
      (async () => {
        const uid = effectiveUserId || user?.id;
        const ler = (tabela, cols) => lerComRenovacao(supabase, () => supabase.from(tabela).select(cols)
          .eq('user_id', uid).eq('imovel_id', idDaUrl).limit(1));
        const [m, dc] = await Promise.all([ler('analises_mercado', 'imovel, inputs'), ler('analises_documental', 'imovel, inputs')]);
        if (!vivo) return;
        const docs = dc.data?.[0]?.inputs?.docsManuais || m.data?.[0]?.inputs?.docsManuais;
        if (Array.isArray(docs) && docs.length) setDocsRecuperados(docs);
        else if (!m.error && !dc.error) setModoManual(true); // nada guardado: os anexos precisam vir de novo
        const foto = m.data?.[0]?.imovel || dc.data?.[0]?.imovel;
        const dIn = m.data?.[0]?.inputs?.parecerInputs?.d;
        const rec = foto?.manual ? foto : (dIn ? fotoLoteManual(dIn, idDaUrl) : null);
        if (!rec) {
          const motivo = m.error?.message || dc.error?.message || 'sem análise gravada';
          registrarEvento('erro_ui', { alvo: 'analise_recuperar_manual', detalhe: `${idDaUrl}: ${motivo}`.slice(0, 120) });
          return;
        }
        setImovelRecuperado({ ...rec, id: idDaUrl });
      })();
      return () => { vivo = false; };
    }
    (async () => {
      // `{ data, error }`: falha de leitura não pode virar "imóvel sem endereço" — que é
      // exatamente o defeito que esta recuperação existe para consertar.
      const { data, error } = await lerComRenovacao(supabase, () => supabase
        .from('imoveis_leilao_mascarado')
        .select('id, fonte, titulo, tipo, endereco, bairro, cidade, estado, valor_avaliacao, valor_minimo, valor_minimo_2, data_leilao, data_leilao_2, area_m2, leiloeiro, modalidade, ocupacao, forma_pagamento, anexos, link_edital, link_matricula, url_lote, doc_fatos, tem_edital_doc, tem_matricula_doc')
        .eq('id', idDaUrl).maybeSingle());
      if (!vivo) return;
      if (error || !data) {
        registrarEvento('erro_ui', { alvo: 'analise_recuperar_imovel', detalhe: `${idDaUrl}: ${error?.message || 'sem linha'}`.slice(0, 120) });
        return;
      }
      setImovelRecuperado({
        id: data.id, titulo: data.titulo, tipo: data.tipo, endereco: data.endereco, bairro: data.bairro,
        cidade: data.cidade, estado: data.estado,
        valorAvaliacao: Number(data.valor_avaliacao) || 0, valorMinimo: Number(data.valor_minimo) || 0,
        valorMinimo2: Number(data.valor_minimo_2) || 0, dataLeilao: data.data_leilao, dataLeilao2: data.data_leilao_2,
        areaM2: Number(data.area_m2) || 0, leiloeiro: data.leiloeiro, modalidade: data.modalidade, ocupacao: data.ocupacao || '',
        pagamento: data.forma_pagamento, anexos: data.anexos, linkEdital: data.link_edital,
        linkMatricula: data.link_matricula, urlLote: data.url_lote, docFatos: data.doc_fatos,
        temEditalDoc: !!data.tem_edital_doc, temMatriculaDoc: !!data.tem_matricula_doc,
        fonte: data.fonte, manual: data.fonte === 'MANUAL',
      });
    })();
    return () => { vivo = false; };
  }, [idDaUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const [textoDoc, setTextoDoc] = useState('');
  const [textoMatricula, setTextoMatricula] = useState('');
  const [urlEdital, setUrlEdital] = useState(imovelInicial?.linkEdital || '');

  // Entradas automáticas: o imóvel vindo do leiloeiro/busca já traz docs e dados.
  // Carrega anexos (matrícula/edital/regras) e pré-preenche o processo p/ o CNJ.
  useEffect(() => {
    if (!imovelInicial) return;
    // Trocou de imóvel sem desmontar a tela (mesma rota, outro `state`): o relido do lote ANTERIOR
    // não pode sobreviver — sem isto, se a nova releitura falha (ou o id não é da base), o relatório
    // deste imóvel saía com as fotos e os anexos do outro. null = "não relido" (ver os useState).
    setFotosLote(null);
    setAnexosLote(null);
    setSeloDocs(null);
    if (imovelInicial.numeroProcesso) setCnjNumero(imovelInicial.numeroProcesso);
    const idImovel = imovelInicial.id;
    if (!idImovel) return;
    // Lote manual ANTIGO (id local `tsn_…`): não é imóvel da base — consultar `imovel_anexos` com ele dava
    // erro de tipo e a tela dizia "Não foi possível carregar os documentos guardados" (06/10).
    if (ehIdManual(idImovel)) { setDocsLeiloeiro([]); setErroDocsLeiloeiro(false); return; }
    let cancel = false;
    (async () => {
      const { data, error: eAnexos } = await supabase.from('imovel_anexos')
        .select('id,tipo,tipo_conteudo,nome,url,criado_em,data_documento')
        .eq('imovel_id', idImovel)
        .or(ANEXO_COM_ARQUIVO)
        .in('tipo', ['matricula', 'edital', 'regras_venda', 'laudo', 'proposta', 'auto_arrematacao', 'carta_arrematacao', 'contrato_banco', 'escritura', 'boleto_sinal', 'boleto_aquisicao', 'matricula_registrada', 'outro']);
      // 04/10: `error` conferido (mesmo padrão do bloco abaixo) — falha de leitura não pode
      // virar "nenhum documento do leiloeiro". Zera a lista (não herda a do imóvel anterior)
      // e a tela diz que não conseguiu ler.
      if (eAnexos) {
        console.warn('[analise] imovel_anexos não lidos:', eAnexos.message);
        if (!cancel) { setDocsLeiloeiro([]); setErroDocsLeiloeiro(true); }
      } else if (!cancel) {
        setErroDocsLeiloeiro(false);
        // Re-assina os docs guardados (o url gravado é signed de 1h e expira).
        const assinados = await assinarAnexos(data || []);
        if (!cancel) setDocsLeiloeiro(assinados);
      }

      // OS ANEXOS DO LOTE SÃO RELIDOS DO BANCO (09/09, achado do dono).
      // `imovelInicial` vem de `location.state`: é uma FOTO tirada quando o usuário navegou
      // para cá, e esta tela nunca a atualizava. Depois de limpar no banco os anexos que o
      // varredor tinha pendurado errado no lote de Guarapari, a aba aberta seguiu listando os
      // 25 antigos — e nem o F5 resolve, porque o React Router restaura o `state` do
      // `history`. Corrigir dado no banco e o cliente continuar vendo o errado é o pior dos
      // dois mundos. Só os ANEXOS são relidos: a semente do formulário continua sendo a foto,
      // de propósito (o usuário pode ter editado valores).
      if (/^[0-9a-f-]{36}$/i.test(String(idImovel))) {
        const { data: fresco, error: eFresco } = await supabase
          .from('imoveis_leilao_mascarado').select('anexos, fotos, link_foto, fonte, fonte_id, url_lote, tem_edital_doc, tem_matricula_doc').eq('id', idImovel).maybeSingle();
        // `error` conferido: leitura que falha NÃO pode virar "o lote não tem anexo" e apagar
        // da tela o que existe — sem isto, um 5xx transitório esconderia os documentos.
        if (!cancel && !eFresco && fresco) {
          setAnexosLote(Array.isArray(fresco.anexos) ? fresco.anexos : []);
          setSeloDocs({ edital: !!fresco.tem_edital_doc, matricula: !!fresco.tem_matricula_doc });
          // Registro fotográfico do relatório (01/10): as fotos vêm do lote, relidas como os anexos.
          setFotosLote({ lista: fotosDoImovel({ fotos: fresco.fotos, linkFoto: fresco.link_foto, fonte: fresco.fonte, fonteId: fresco.fonte_id, imovelId: idImovel }), linkLote: verLeiloeiro ? (fresco.url_lote || '') : '' });
        } else if (!cancel && eFresco) {
          console.warn('[analise] fotos/anexos do lote não relidos:', eFresco.message);
        }
      }
    })();
    return () => { cancel = true; };
  }, [imovelInicial]);

  // CNJ DataJud
  const [cnjNumero, setCnjNumero] = useState('');
  const [cnjNome, setCnjNome] = useState('');
  const [cnjResultados, setCnjResultados] = useState(null);
  const [loadCnj, setLoadCnj] = useState(false);
  const [cnjErro, setCnjErro] = useState('');

  // Certidões (CND + PGFN)
  const [certDocumento, setCertDocumento] = useState('');
  const [certResultados, setCertResultados] = useState(null);
  const [loadCert, setLoadCert] = useState(false);
  const [certErro, setCertErro] = useState('');

  const buscarCertidoes = async () => {
    if (!certDocumento.trim()) return;
    setLoadCert(true); setCertErro(''); setCertResultados(null);
    try {
      const res = await apiCall('/api/certidoes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documento: certDocumento.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro na consulta');
      setCertResultados(data);
      // Adiciona irregularidade como risco automaticamente
      if (data.parecer?.nivel === 'vermelho') {
        const txt = `[Certidão] ${data.parecer.texto}`;
        const existentes = new Set((d.riscos || []).map(r => r.texto));
        if (!existentes.has(txt)) up('riscos', [...(d.riscos || []), { id: Date.now(), texto: txt, tipo: 'alerta' }]);
      }
    } catch (err) { setCertErro(err.message); }
    setLoadCert(false);
  };

  const cenario_role_pro = ['top2', 'assessorado', 'clube', 'analista', 'advogado', 'admin'];

  const buscarCNJ = async () => {
    if (!cnjNumero.trim() && !cnjNome.trim()) return;
    if (!d.estado) { setCnjErro('Preencha o Estado do imóvel (Etapa 2) para determinar o tribunal.'); return; }
    setLoadCnj(true); setCnjErro(''); setCnjResultados(null);
    try {
      const res = await apiCall('/api/cnj-datajud', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ numero_processo: cnjNumero.trim(), nome_parte: cnjNome.trim(), uf: d.estado, modalidade: d.origem || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro na consulta');
      setCnjResultados(data);
      // Adiciona riscos automaticamente ao perfil da análise
      if (data.processos?.length > 0) {
        const existentes = new Set((d.riscos || []).map(r => r.texto));
        const novos = [];
        data.processos.forEach(p => {
          p.riscos?.forEach(r => {
            const txt = `[CNJ ${p.tribunal}] ${r.descricao}, ${p.numero}`;
            if (!existentes.has(txt)) {
              novos.push({ id: Date.now() + Math.random(), texto: txt, tipo: r.severidade });
              existentes.add(txt);
            }
          });
        });
        if (novos.length) up('riscos', [...(d.riscos || []), ...novos]);
      }
    } catch (err) { setCnjErro(err.message); }
    setLoadCnj(false);
  };

  // 15/11 (arena — classe Brooklin): abria 'financiado' por padrão, num acervo com 30.596 lotes à vista contra 2.414
  // financiados, e o financiado vazio usa o default bancário (5% / 360 / 12%). Agora abre à vista; o relatório
  // carregado troca para o cenário que o SERVIDOR provou (`mercado.condicoesPagamento.cenarioInicial`).
  const [cenario, setCenarioBruto] = useState('aVista');
  const cenarioEscolhidoRef = React.useRef(false);
  const setCenario = setCenarioBruto;
  const escolherCenario = (v) => { cenarioEscolhidoRef.current = true; setCenarioBruto(v); };
  const [mercado, setMercado] = useState(null);
  const [parecer, setParecer] = useState('');
  const [loadDoc, setLoadDoc] = useState(false);
  const [loadParecer, setLoadParecer] = useState(false);
  const [saved, setSaved] = useState(false);
  const [msg, setMsg] = useState({ text:'', type:'' });
  const [solicitando, setSolicitando] = useState(false);
  const [solicitado, setSolicitado] = useState(false);

  // ─── Fluxo de relatórios (nova tela orientada a relatórios) ────────────────
  // relSel: qual painel está aberto no centro.
  //   null      → launcher (somente os botões de gerar)
  //   'mercado' → Relatório Mercadológico + Viabilidade Financeira
  //   'documental' → Relatório de Análise Documental + Processo
  const [relSel, setRelSel] = useState(null);
  // Análise mercadológica roda em SEGUNDO PLANO no AnalisesContext: o usuário pode
  // sair desta tela e navegar/buscar imóveis enquanto gera. "Gerando" deriva do
  // contexto; o resultado é aplicado de volta quando concluído (efeito abaixo).
  const { iniciar: iniciarAnalise, getAnalise, iniciarDocumental, getDocumental, iniciarLaudo, getLaudo, garantirCarregado } = useAnalises();
  const analiseImovelId = imovelInicial?.id || d.id;
  // A TELA TEM O IMÓVEL? (10/09) — a mesma condição que `gerarRelMercado` usa para recusar.
  // Ela existia SÓ dentro do clique, então o botão continuava verde e clicável enquanto o
  // formulário estava vazio: a Neuma clicou sete vezes em 66 segundos e as sete quicaram.
  // Aqui ela vira estado da tela: desabilita o botão E explica, em vez de recusar depois.
  const semDadosDoImovel = !d.endereco && !d.cidade;
  const aindaCarregandoImovel = semDadosDoImovel && !!idDaUrl && !imovelInicial;
  // Puxa os relatórios DESTE imóvel mesmo que ele esteja fora da janela de recentes do contexto.
  // Sem isto, abrir uma análise antiga mostrava os três cards como "não gerado" — e gerar de
  // novo reprocessava a IA de um relatório que já existia.
  const [falhouCarregar, setFalhouCarregar] = useState(false);
  // A AUTO-SEQUÊNCIA espera isto (30/09): antes da conferência, "sem mercadológico" pode ser só
  // "ainda não li" — e gerar por cima reprocessaria IA paga de um relatório que já existia.
  const [conferiuRelatorios, setConferiuRelatorios] = useState(false);
  useEffect(() => {
    let vivo = true;
    if (!analiseImovelId) { setConferiuRelatorios(true); return undefined; } // sem id não há o que conferir (comportamento de antes)
    Promise.resolve(garantirCarregado(analiseImovelId)).then(ok => { if (vivo) { setFalhouCarregar(!ok); setConferiuRelatorios(!!ok); } });
    return () => { vivo = false; };
  }, [analiseImovelId, garantirCarregado]);
  // "Arrematei este imóvel": o cliente sinaliza o arremate → mantém os documentos
  // (Retenção Etapa 2). Autoconsentido; só protege, nunca apaga.
  const [arrematadoSinalizado, setArrematadoSinalizado] = useState(false);
  const [sinalizandoArremate, setSinalizandoArremate] = useState(false);
  // 13/12 (bug bounty): confirmação NA TELA. window.prompt/alert são bloqueados em silêncio no celular e no app
  // embutido (o mesmo motivo da #254 na MinhasAnalises) — o botão "não fazia nada".
  const [confirmandoArremate, setConfirmandoArremate] = useState(false);
  const [valorArremate, setValorArremate] = useState('');
  const [erroArremate, setErroArremate] = useState('');
  const sinalizarArremate = async () => {
    // MODO SUPORTE é só visualização: /api/sinalizar-arremate usa o token REAL (do admin em
    // suporte, não do cliente visto — impersonate nunca troca a sessão do Supabase Auth) e
    // registraria o arremate na conta do ADMIN, não do cliente. Mesmo guard de solicitarAnalista
    // (bug bounty 03/09 — este botão tinha ficado de fora da varredura anterior).
    if (impersonate) { showMsg('No modo suporte a conta é só para visualização — saia do suporte para agir como você mesmo.', 'error'); return; }
    if (arrematadoSinalizado || sinalizandoArremate) return;
    if (!confirmandoArremate) { setConfirmandoArremate(true); setErroArremate(''); return; }
    const valor = Number(String(valorArremate).replace(/[^\d]/g, ''));
    if (!valor || valor <= 0) { setErroArremate('Informe o valor do arremate em reais (somente números, ex: 250000).'); return; }
    setSinalizandoArremate(true); setErroArremate('');
    try {
      const res = await apiCall('/api/sinalizar-arremate', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imovel_id: analiseImovelId, titulo: d.nome || imovelInicial?.titulo, cidade: d.cidade, estado: d.estado, valor }) });
      if (res.ok) { setArrematadoSinalizado(true); setConfirmandoArremate(false); }
      else { const dd = await res.json().catch(() => ({})); setErroArremate(dd.error || 'Não foi possível registrar o arremate.'); }
    } catch (e) {
      console.error('[analise] sinalizar arremate:', e?.message || e);
      setErroArremate('Sem conexão agora. Confira a internet e tente de novo.');
    }
    setSinalizandoArremate(false);
  };
  const analiseEntry = getAnalise(analiseImovelId);
  const docEntry = getDocumental(analiseImovelId);
  const laudoEntry = getLaudo(analiseImovelId);
  const gerandoLaudo = laudoEntry?.status === 'gerando';
  const relLaudoGerado = relatorioEntregue('laudo', laudoEntry);
  const gerandoMercado = analiseEntry?.status === 'gerando';
  // Documental também roda em SEGUNDO PLANO no servidor (/api/gerar-documental):
  // o "gerando"/"pronto" derivam do contexto (persistente, vale entre devices).
  const gerandoDocumental = docEntry?.status === 'gerando';
  // Derivado do contexto (persistente), igual ao documental. Antes era useState(false) LOCAL
  // que só virava true nesta sessão ao observar o mercado — com documental-sem-mercado ficava
  // false para sempre e as duas metades do gate liam fontes diferentes. Agora leem a MESMA
  // fonte de verdade, então o card reflete o estado real ao reabrir.
  const relMercadoGerado = analiseEntry?.status === 'concluida' && !!analiseEntry?.result;
  // ENTREGA INCOMPLETA (caso Marcelo, 21/08): relatório 'concluida' cujo mercado veio mas o
  // PARECER saiu vazio (a redação falhou). Sem sinalizar, a tela mostrava um relatório "pronto"
  // sem texto e sem botão de PDF (podeExportarPDF exige parecer) — e o cliente entende "gerei e
  // não saiu nada". O servidor marca `parecerPendente`; aqui a tela fica HONESTA (banner) e
  // dispara UMA regeração automática (sem custo — o imóvel já tem relatório, isNovo=false),
  // fechando a janela que antes só o self-heal do cron fechava, horas depois.
  // A regra saiu daqui para src/lib/entrega-relatorio.js em 09/09: o toast tinha a MESMA regra
  // escrita de outro jeito e divergiu (anunciava "Pronto!" no estado que esta linha chama de
  // incompleto). Duas cópias da mesma regra é uma cópia demais.
  const relMercadoIncompleto = faltaNoRelatorio('mercado', analiseEntry) === 'parecer';
  // 13/12 (bug bounty): a cota só barra relatório NOVO. Refazer/completar um mercadológico já concluído é grátis no
  // servidor (api/gerar-analise.js, isNovo) — a tela barrava assim mesmo, e com a cota esgotada o parecer em branco
  // ficava "Finalizando relatório…" sem auto-reparo nem botão.
  const mercadoBloqueadoCota = analisesBloqueado && analiseEntry?.status !== 'concluida';
  // "concluida" com precisaDocumentos NÃO é pronto — ainda está capturando/faltando
  // documentos. Separar os dois estados evita a incoerência "Pronto na lista / abre
  // Preparando ainda" (o mesmo status precisa valer em TODA a tela).
  //
  // MAS "preparando" PRECISA TERMINAR. A captura automática promete "os documentos
  // chegam em ~1 min e a análise sai sozinha". Quando a fonte simplesmente não
  // entrega o PDF pelas rotas automáticas, a linha fica 'concluida' +
  // precisaDocumentos PARA SEMPRE — e o card girava "Preparando documentos…"
  // eternamente COM O BOTÃO DESABILITADO (`travado` incluía `preparando`): spinner
  // infinito e nenhuma saída para o usuário (relatado no lote de Cuiabá, 03/08).
  // Régua igual à de MinhasAnalises: só é "preparando" enquanto a captura é REAL
  // (emCaptura) E a linha é recente; passado o prazo vira um estado ACIONÁVEL
  // (tentar de novo / abrir e anexar os PDFs), sem spinner e com botão liberado.
  const CAPTURA_MAX_MS = 20 * 60 * 1000; // 20 min (a mensagem promete ~1 min)
  const docPrecisaDocs = docEntry?.status === 'concluida' && !!docEntry?.result?.precisaDocumentos;
  const relDocumentalPreparando = docPrecisaDocs
    && !!docEntry?.result?.emCaptura
    && !!docEntry?.updatedAt
    && (Date.now() - new Date(docEntry.updatedAt).getTime()) < CAPTURA_MAX_MS;
  // Estado TERMINAL e acionável: a busca automática não trouxe edital/matrícula.
  const relDocumentalFaltamDocs = docPrecisaDocs && !relDocumentalPreparando;
  const relDocumentalGerado = relatorioEntregue('documental', docEntry);
  // A janela acima é calculada no render; sem isto o card só sairia de "Preparando…"
  // no próximo re-render (o usuário via o spinner girar além do prazo). Agenda o
  // re-render para o instante em que a janela expira.
  const [, setTickCaptura] = useState(0);
  useEffect(() => {
    if (!relDocumentalPreparando) return;
    const resta = CAPTURA_MAX_MS - (Date.now() - new Date(docEntry.updatedAt).getTime());
    const t = setTimeout(() => setTickCaptura(x => x + 1), Math.max(1000, resta + 500));
    return () => clearTimeout(t);
  }, [relDocumentalPreparando, docEntry?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const [parecerDocumental, setParecerDocumental] = useState(null); // resultado do servidor
  const [docMsg, setDocMsg] = useState('');
  // Pedido de informação ao leiloeiro (11/09; revisão em 12/09): estado do disparo + fallback
  // quando a fonte ainda não tem e-mail cadastrado (`leiloeiro_contato`) — nesse caso o servidor
  // devolve o texto pronto para copiar, em vez de fingir que enviou. Desde 12/09 há um passo de
  // REVISÃO no meio: o clique só monta o rascunho (`action=preview`, não manda nada); o texto
  // fica editável em `textoLeiloeiro` até quem está usando confirmar o envio.
  const [pedindoLeiloeiro, setPedindoLeiloeiro] = useState(false);
  const [pedidoLeiloeiroTexto, setPedidoLeiloeiroTexto] = useState(null); // { texto, linkLote, contatoDisponivel } | null
  const [textoLeiloeiro, setTextoLeiloeiro] = useState('');
  const [pedidoLeiloeiroEnviado, setPedidoLeiloeiroEnviado] = useState(false);
  // Auto-poll da captura de documentos (leiloeiro integrado): quando o servidor está
  // baixando os PDFs, re-gera sozinho até ler — sem o usuário clicar de novo.
  const [preparandoDocs, setPreparandoDocs] = useState(false);
  const capturaPollRef = React.useRef({ n: 0, timer: null });
  React.useEffect(() => () => clearTimeout(capturaPollRef.current.timer), []);
  // Estado do workflow analista → jurídico (sessão)
  const [reuniaoSolicitada, setReuniaoSolicitada] = useState(false);
  const [reuniaoRealizada, setReuniaoRealizada] = useState(false);
  const [juridicoEnviado, setJuridicoEnviado] = useState(false);
  const [docsLeiloeiro, setDocsLeiloeiro] = useState([]); // anexos do imóvel (matrícula/edital/regras)
  const [erroDocsLeiloeiro, setErroDocsLeiloeiro] = useState(false); // leitura FALHOU (≠ sem documento)
  // null = ainda não releu do banco → usa a foto que veio na navegação (comportamento anterior).
  const [anexosLote, setAnexosLote] = useState(null);
  // Selo do servidor (tem_*_doc: arquivo lido de verdade), RELIDO do banco (06/12). A foto da navegação só o
  // traz quando se vem da Busca; aberto por link, F5 ou "Minhas análises" ele faltava, e a tela pedia ao
  // cliente a matrícula de um lote que tinha o selo verdadeiro (Rua Mali, Porto Alegre).
  const [seloDocs, setSeloDocs] = useState(null);
  // null = não relido (lote fora da base ou leitura falhou) → o relatório sai sem a seção de fotos.
  const [fotosLote, setFotosLote] = useState(null);
  const isStaffAnalise = ['analista','advogado','admin','consultor'].includes(role);
  // Cliente: analisar imóvel de leiloeiro ainda não integrado (fora da base)
  const [externoLink, setExternoLink] = useState('');
  const [externoEnviando, setExternoEnviando] = useState(false);
  const [externoNotificado, setExternoNotificado] = useState(false);
  // Inclusão manual com VÁRIOS documentos (05/10, dono: "só permitiu anexar um documento, o que não permite
  // uma avaliação completa"). Cada item: { id, nome, tipo: 'edital'|'matricula'|'outro', texto, ext, lendo, aviso }.
  const [docsManuais, setDocsManuais] = useState([]);

  // Controle de abertura por seção. Os formulários MANUAIS do documental (Edital,
  // Matrícula, CNJ) começam RECOLHIDOS: a análise é um clique (o servidor lê os
  // documentos e consulta o CNJ sozinho); a digitação manual fica como opção
  // avançada, sem poluir a tela.
  const [openSec, setOpenSec] = useState({ doc:false, dados:true, mercado:true, viabilidade:true, fluxo:true, laudo:true, matricula:false, cnj:false, guia:true, financiamento:true });
  const toggleSec = (k) => setOpenSec(p => ({ ...p, [k]: !p[k] }));
  // Abre uma seção e rola até ela (usado pela barra lateral)
  const irPara = (k, id) => { setOpenSec(p => ({ ...p, [k]: true })); setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80); };

  // Abre o COMPROVANTE de certidão renderizado (não em código): busca o HTML e reabre num Blob
  // FORÇANDO text/html — a URL do Storage às vezes exibe o comprovante como CÓDIGO-FONTE em vez de
  // renderizar a página. Injeta charset e, quando dá p/ detectar, um <base> no domínio do órgão
  // (p/ o CSS/JS relativo carregar). Reserva a aba no clique; se falhar, cai na URL original.
  const verComprovante = useCallback(async (e, url) => {
    e.preventDefault();
    const w = window.open('', '_blank');
    try {
      const res = await fetch(url);
      let html = await res.text();
      // O comprovante é uma página PRÓPRIA, estática e sem dependências externas. NÃO
      // injetamos <base> no domínio do órgão (era isso que fazia um shell de portal
      // re-hidratar AO VIVO e mostrar a tela de digitação em vez da prova). Como defesa
      // em profundidade contra comprovantes legados (shells crus), removemos qualquer
      // <script> e <base> e renderizamos INERTE.
      html = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<base\b[^>]*>/gi, '');
      if (!/<meta\s+charset/i.test(html)) html = `<!doctype html><meta charset="utf-8">${html}`;
      const blobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
      if (w) w.location.href = blobUrl; else window.open(blobUrl, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } catch {
      if (w) w.location.href = url; else window.open(url, '_blank', 'noopener');
    }
  }, []);

  // Abre um anexo do nosso Storage RE-ASSINANDO na hora: as signed URLs do bucket `documentos`
  // EXPIRAM, então a URL gravada em imovel_anexos dá erro ("invalid signature") depois de um tempo.
  // Reserva a aba já no clique (evita bloqueio de popup) e navega quando a URL fresca chega do
  // /api/anexo-url (servidor, service role, gated a staff/dono). Se falhar, cai na URL persistida.
  const abrirAnexo = useCallback(async (e, anexoId, fallbackUrl) => {
    e.preventDefault();
    const w = window.open('', '_blank');
    let url = fallbackUrl;
    try {
      const res = await apiCall('/api/anexo-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ anexo_id: anexoId }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.url) url = data.url;
    } catch { /* usa o fallback (URL persistida) */ }
    if (w) w.location.href = url; else window.open(url, '_blank', 'noopener');
  }, []);

  const up = useCallback((name, val) => setD(p => ({ ...p, [name]: val })), []);
  const upN = useCallback((e) => {
    const { name, value } = e.target;
    const texts = ['nome','tipo','endereco','cidade','estado','cep','nomeCondominio','objetivoCompra','origem','status','tabelaAmortizacao','leiloeiro','dataLeilao','observacoes'];
    // Sinal/prazo digitados = escolha do CLIENTE (03/11): o edital não sobrescreve, e o rodapé não os
    // apresenta como lidos no documento.
    const doCliente = (name === 'sinalPercentual' || name === 'prazoMeses') ? { origemCondicoesPagamento: 'cliente' }
      // Prazo digitado é do cliente: a estimativa do BidPro não volta por cima (17/12).
      : name === 'prazoReformaMeses' ? { origemPrazoReforma: 'cliente' } : {};
    setD(p => ({ ...p, [name]: texts.includes(name) ? value : (parseFloat(value)||0), ...doCliente }));
  }, []);

  const isAVista = cenario === 'aVista' || d.somenteAVista;
  const isUsoProprio = d.objetivoCompra === 'uso_proprio';
  const META = isUsoProprio ? 0 : 30;

  const metricas = useMemo(() => calcularMetricasCenario(d, d.valorArrematacao||0, isAVista), [d, isAVista]);
  const teto = useMemo(() => calcularTetoLance(d, isAVista, META, d.valorMercado||0), [d, isAVista, META]);
  const tetoReforma = useMemo(() => tetoDeReforma(d, isAVista), [d, isAVista]); // acompanha o lance e a forma de pagamento da tela
  const metricasTeto = useMemo(() => calcularMetricasCenario(d, teto, isAVista), [d, teto, isAVista]);
  const isViavel = isUsoProprio ? true : metricas.roi >= META;
  // Pesquisa de mercado veio VAZIA (fonte instável no momento): sem valor de mercado o
  // ROI daria "-100%/reprovada" — enganoso. Nesse caso mostramos "não estimado".
  //
  // ⚠️ 29/08 — A GUARDA EXISTIA E NÃO PEGAVA, porque exigia TRÊS coisas ao mesmo tempo:
  //     !(valorMercado>0) && !(precoMedioM2>0) && (comparáveis === 0)
  // Bastava a pesquisa devolver UM comparável, ou um preço/m² que não virou valor final, para
  // `mercadoSemDados` ficar FALSO — e aí o cliente lia **"Operação reprovada, retorno
  // insuficiente · ROI −100%"** na mesma linha em que "Desconto vs. mercado" mostrava "—",
  // porque aquela célula testa só `d.valorMercado>0`. **A mesma página julgava o mesmo fato de
  // duas maneiras, e a versão frouxa era a que assinava o veredito para o cliente.**
  // Medido em 29/08 num relatório real (APARTAMENTO — SÃO PAULO/SP, aval. R$ 340.000):
  // venda estimada vazia, desconto "—", e mesmo assim "reprovada" com ROI −100%.
  //
  // O teste certo é UM só, e é o da grandeza que origina tudo: ROI, TIR, desconto e teto de
  // lance são todos derivados de `valorMercado`. Sem ele, nenhum desses números existe —
  // independentemente de quantos comparáveis a pesquisa tenha listado.
  const mercadoSemDados = !(Number(d.valorMercado) > 0);
  const riscosBloqueantes = (d.riscos||[]).filter(r => r.tipo === 'bloqueante');

  // ─── Cenários de disputa (relatório mercadológico) ─────────────────────────
  // "Sem disputa": arremata pelo lance base. "Com disputa": pior caso aceitável —
  // a concorrência empurra o preço até o teto que ainda preserva o piso de lucro
  // líquido. Tudo calculado na MELHOR condição de pagamento.
  const PISO_LUCRO = 30;
  // Data do anúncio ("2025-11" → "nov/25"). Preço varia no tempo — mostramos a data.
  const fmtDataAnuncio = (s) => {
    if (!s) return '';
    const m = String(s).match(/^(\d{4})-(\d{2})$/);
    if (!m) return String(s);
    const meses = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
    return `${meses[(+m[2]) - 1] || m[2]}/${m[1].slice(2)}`;
  };
  const cenariosDisputa = useMemo(() => {
    const lanceBase = d.valorArrematacao || 0;
    const podeFin = !d.somenteAVista;
    const mAV = calcularMetricasCenario(d, lanceBase, true);
    const mFIN = podeFin ? calcularMetricasCenario(d, lanceBase, false) : null;
    // Melhor condição = maior retorno no lance base (sem disputa)
    const usarAVista = !mFIN || mAV.roi >= mFIN.roi;
    const condLabel = usarAVista ? 'À Vista' : 'Financiado / Alavancado';
    const semDisputa = usarAVista ? mAV : mFIN;
    const tetoBest = calcularTetoLance(d, usarAVista, PISO_LUCRO, d.valorMercado || 0);
    const comDisputa = calcularMetricasCenario(d, tetoBest, usarAVista);
    return { condLabel, usarAVista, lanceBase, semDisputa, tetoBest, comDisputa };
  }, [d]);

  const sacTab = useMemo(() => {
    const p = (d.valorArrematacao||0) * (1 - (d.sinalPercentual||0)/100);
    return calcularSAC(p, d.cetAnual||0, d.prazoMeses||0);
  }, [d.valorArrematacao, d.sinalPercentual, d.cetAnual, d.prazoMeses]);

  const priceTab = useMemo(() => {
    const p = (d.valorArrematacao||0) * (1 - (d.sinalPercentual||0)/100);
    return calcularPrice(p, d.cetAnual||0, d.prazoMeses||0);
  }, [d.valorArrematacao, d.sinalPercentual, d.cetAnual, d.prazoMeses]);

  const fluxo = useMemo(() => {
    const pVenda = Number(d.prazoVendaMeses)||12;
    const pRef = Math.min(Number(d.prazoReformaMeses)||3, pVenda);
    const parcelaRef = d.manutencaoEstimada>0 ? d.manutencaoEstimada/pRef : 0;
    let saldo = -(isAVista?metricas.vArremate:metricas.valorSinal) - metricas.taxaLeiloeiro - metricas.honorarios - metricas.itbiRegistro - (metricas.custasImissao||0) - (d.laudemio||0) - (d.foreiro||0);
    const linhas = [{ mes:0, entrada:0, saida:-saldo, descricao:'Investimento Inicial', saldo }];
    let totalSaidas = -saldo;
    for (let i=1; i<=pVenda; i++) {
      let saida = (d.iptuMensal||0) + (d.condominioMensal||0);
      const parts = [];
      if (saida>0) parts.push('Carrego');
      if (!isAVista && i<=(d.prazoMeses||0)) { saida += metricas.parcelaMedia; parts.push('Parcela'); }
      if (i===1 && d.debitosAssumidos>0) { saida += d.debitosAssumidos; parts.push('Débitos'); }
      if (i<=pRef && parcelaRef>0) { saida += parcelaRef; parts.push('Reforma'); }
      // Operação de revenda (flip): a única entrada é a VENDA no mês-alvo (pVenda).
      // Não há renda de aluguel mês a mês — o imóvel é comprado para revender, não
      // para locar. Os meses anteriores só têm saídas (carrego/parcela/reforma).
      const entrada = i===pVenda ? metricas.receitaLiquida : 0;
      saldo += entrada - saida;
      totalSaidas += saida;
      linhas.push({ mes:i, entrada, saida, descricao: parts.join('+')||'Manutenção', saldo });
    }
    return { linhas, totalSaidas, totalEntradas: metricas.receitaLiquida };
  }, [d, metricas, isAVista, isUsoProprio]);

  // ─── Indicadores de retorno (VPL, TIR, payback, múltiplo) ──────────────────
  // TMA (régua): padrão 12% a.a., ajustável em Premissas (d.tmaAnual).
  const tma = Number(d.tmaAnual) || TMA_PADRAO;
  const indicadores = useMemo(() => {
    const fluxosRevenda = (fluxo.linhas || []).map(l => (l.entrada || 0) - (l.saida || 0));
    const loc = fluxoLocacao(d, Number(d.horizonteLocacaoMeses) || 60);
    return {
      tma,
      vpl: calcularVPL(fluxosRevenda, tma),
      tir: calcularTIR(fluxosRevenda),
      payback: calcularPayback(fluxosRevenda, tma),
      multiplo: calcularMultiplo(metricas.capitalMobilizado, metricas.receitaLiquida),
      loc: { ...loc, vpl: calcularVPL(loc.fluxos, tma), tir: calcularTIR(loc.fluxos) },
    };
  }, [fluxo, metricas, d, tma]);

  const showMsg = (text, type='success') => { setMsg({ text, type }); setTimeout(()=>setMsg({text:'',type:''}), 3500); };

  const aplicarExtracao = (ext) => {
    if (!ext) return;
    setD(p => ({
      ...p, ...ext,
      // ── DUAS REGRAS QUE O `...ext` CRU VIOLAVA (31/08) ────────────────────────────────
      // Este helper é o caminho de TODAS as extrações (URL do edital, texto, PDF e a leitura
      // automática do link do lote), e o spread deixava qualquer campo devolvido pela IA
      // sobrescrever o que veio do acervo, sem par e sem regra.
      //
      // 1) A PRAÇA É UM PAR — data E lance andam juntos. Medido no apartamento do Itaim Bibi
      //    (print do dono): a leitura trouxe a data da 2ª praça (09/09) e NÃO trouxe o lance
      //    dela, então a data avançou e o valor ficou nos R$ 418.648,84 da 1ª, que já passara.
      //    O relatório saiu "praça atual · 09/09/2026 · R$ 418.648,84 · 50% abaixo" enquanto o
      //    acervo dizia R$ 400.000 e 52% — R$ 18.648 a mais no preço de entrada e o desconto
      //    subestimado. Os dois números existem e são plausíveis; só pertencem a praças
      //    diferentes. Sem o lance da praça nova, a data não avança: um par velho e coerente
      //    descreve um leilão que existiu, um par misto não descreve leilão nenhum.
      ...(ext.dataLeilao && !ext.valorArrematacao && Number(p.valorArrematacao) > 0
        ? { dataLeilao: p.dataLeilao }
        : {}),
      // 2) O EDITAL MANDA — INCLUSIVE PARA TRANCAR (revisto em 31/08, correção do dono).
      //
      //    A 1ª versão desta regra deixava o edital apenas DESTRAVAR o parcelado, nunca
      //    trancar. Isso protegia contra uma leitura ruim, mas embutia uma premissa errada:
      //    **as condições mudam de edital para edital, em judicial e em extrajudicial**. Um
      //    edital que veda o parcelamento é a regra daquele leilão, e ignorá-lo mostraria ao
      //    cliente um cenário que ele não pode contratar — o mesmo tipo de erro, na direção
      //    oposta.
      //
      //    O que torna seguro obedecer agora é a instrução nova do extrator: `somenteAVista`
      //    só volta `true` quando o documento VEDA o parcelamento de forma EXPRESSA; silêncio
      //    volta `false`. Ou seja, `true` deixou de significar "não achei" e passou a
      //    significar "achei a proibição". Sem essa mudança no prompt, obedecer seria repetir
      //    o caso do Itaim Bibi, em que o leitor devolveu `aVista: true` para um lote com
      //    "Modelo de Proposta Parcelada" nos próprios anexos.
      //
      //    Hierarquia: edital explícito > acervo/lei. Silêncio do edital não derruba o acervo.
      ...(ext.somenteAVista === true
        ? { somenteAVista: true, origemCondicoesPagamento: 'edital_veda' }
        : ext.parcelamento?.aceita === true
          ? { somenteAVista: false, origemCondicoesPagamento: 'edital' }
          : {}),
      // 3) OS TERMOS DO PARCELAMENTO LIDOS NO EDITAL ENTRAM NA PROJEÇÃO (31/08). Antes o leitor
      //    devolvia só `somenteAVista` — um booleano sem condição nenhuma —, então mesmo com o
      //    cenário parcelado disponível a conta usava os DEFAULTS de financiamento bancário
      //    (5% de entrada, 360 meses). Para um lote judicial isso descreve outro produto: o
      //    art. 895 do CPC pede entrada mínima de 25% e saldo em até 30 meses, o que muda
      //    capital de entrada, parcela e payback. Campo em branco é preenchido; o que o usuário
      //    já ajustou é respeitado.
      ...(Number(ext.parcelamento?.entradaPct) > 0 && !(Number(p.sinalPercentual) > 0 && p.sinalPercentual !== VAZIO.sinalPercentual)
        ? { sinalPercentual: Number(ext.parcelamento.entradaPct) } : {}),
      ...(Number(ext.parcelamento?.parcelas) > 0 && p.prazoMeses === VAZIO.prazoMeses
        ? { prazoMeses: Number(ext.parcelamento.parcelas) } : {}),
      valorMercado: ext.valorMercado || (ext.valorAvaliacao ? ext.valorAvaliacao * 1.15 : p.valorMercado),
      riscos: ext.riscos ? ext.riscos.map(r => ({
        id: Date.now() + Math.random(), texto: r, tipo:
          r.toLowerCase().includes('usufruto') || r.toLowerCase().includes('bloqueio') || r.toLowerCase().includes('impedimento') ? 'bloqueante' : 'alerta'
      })) : p.riscos,
    }));
    setOpenSec(p => ({ ...p, doc: false, dados: true, viabilidade: true }));
    showMsg('Dados extraídos com sucesso!');
  };

  const analisarUrl = async () => {
    const url = urlEdital.trim();
    if (!url || !/^https?:\/\//.test(url)) { showMsg('Informe uma URL válida (https://...).', 'error'); return; }
    setLoadDoc(true);
    try {
      const ext = await extrairDadosDocumentoUrl(url);
      aplicarExtracao(ext);
    } catch (e) { showMsg(e.message || 'Erro ao analisar URL.', 'error'); }
    setLoadDoc(false);
  };

  const extrairDoc = async () => {
    if (!textoDoc.trim() && !textoMatricula.trim()) { showMsg('Cole o texto do edital ou matrícula primeiro.','error'); return; }
    setLoadDoc(true);
    try {
      // Combina edital + matrícula para extração unificada (top2+)
      const textoCompleto = [
        textoDoc.trim() ? `=== EDITAL ===\n${textoDoc.trim()}` : '',
        textoMatricula.trim() ? `=== MATRÍCULA ===\n${textoMatricula.trim()}` : '',
      ].filter(Boolean).join('\n\n');
      const ext = await extrairDadosDocumento(textoCompleto);
      aplicarExtracao(ext);
    } catch { showMsg('Erro ao extrair dados.','error'); }
    setLoadDoc(false);
  };

  // Upload do PDF direto para o bucket (imovel_anexos) feito PELO PRÓPRIO USUÁRIO —
  // sem os documentos ele não gera os relatórios nem agenda. O arquivo vira CACHE
  // (a análise documental passa a ler o documento de verdade). Requer imóvel da
  // base (uuid); em inclusão manual pura, o caminho é colar o texto do documento.
  const [enviandoAnexo, setEnviandoAnexo] = useState('');
  // Mercadológico recusado por falta de matrícula (dono, 04/11): { motivo } enquanto o aviso está na
  // tela. Anexar a matrícula por ele gera o MERCADOLÓGICO (não o documental).
  const [faltaMatMercado, setFaltaMatMercado] = useState(null);
  const [variosImoveis, setVariosImoveis] = useState(null); // 05/12: lote com N imóveis → relatório recusado
  const enviarDocBucket = async (file, tipo) => {
    if (!file) return;
    const imovelId = imovelInicial?.id;
    if (!imovelId) { showMsg('Envio direto de arquivo é para imóveis da base. Aqui, cole o texto do documento.', 'error'); return; }
    // Formato: o servidor (api/upload-anexo → _tipo-arquivo) decide pelos bytes e diz o motivo.
    if (file.size > 20 * 1024 * 1024) { showMsg('Arquivo acima de 20 MB.', 'error'); return; }
    setEnviandoAnexo(tipo);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('imovel_id', imovelId);
      fd.append('tipo', tipo);
      if (imovelInicial?.dataLeilao) fd.append('data_leilao', String(imovelInicial.dataLeilao).slice(0, 10));
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/upload-anexo', {
        method: 'POST',
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Falha no envio');
      const LBL = { matricula: 'Matrícula', edital: 'Edital', outro: 'Documento complementar' };
      // Complementares ('outro') podem ser vários — acumula. Matrícula/edital são
      // únicos — substitui o do mesmo tipo.
      setDocsLeiloeiro(prev => [...prev.filter(x => tipo === 'outro' ? true : x.tipo !== tipo), { id: data.anexo_id, tipo, nome: file.name, url: data.url_publica }]);
      if (tipo === 'outro') {
        // Complementar não dispara a geração sozinho (o usuário pode anexar vários
        // antes de gerar); entra na próxima análise pois o servidor lê todos os anexos.
        showMsg('Documento complementar anexado.');
      } else if (faltaMatMercado && tipo === 'matricula') {
        // Veio do aviso do mercadológico: gera ELE (o selo do lote acaba de ser recalculado pelo anexo).
        setFaltaMatMercado(null);
        showMsg('Matrícula enviada! Gerando o relatório mercadológico…');
        gerarRelMercado(null, { matriculaAnexada: true, refazer: true });
      } else {
        showMsg(`${LBL[tipo] || 'Documento'} enviado! Gerando a análise…`);
        // bypassPreCheck: o doc acabou de subir (está no banco/imovel_anexos que o
        // servidor lê); o docsLeiloeiro do closure ainda está desatualizado, então
        // não deixamos a pré-checagem barrar de novo — o servidor já vê o anexo.
        gerarRelDocumental(false, true, true);
      }
    } catch (e) {
      showMsg(e.message || 'Erro ao enviar o documento.', 'error');
    } finally { setEnviandoAnexo(''); }
  };

  // Pede ao LEILOEIRO, por e-mail, os itens do checklist documental que ainda estão em
  // aberto (faltando + lacunas já calculadas pela IA — nunca uma lista nova inventada aqui).
  // DOIS PASSOS: 'preview' só monta o rascunho e devolve para revisão (não manda, não gasta
  // rate limit); 'enviar' manda o texto ATUAL de `textoLeiloeiro` (o que a pessoa revisou/
  // complementou na tela). Sem e-mail cadastrado para a fonte (a maioria hoje), o servidor
  // devolve o texto para copiar em vez de fingir que enviou — ver `api/pedir-documento-leiloeiro.js`.
  const pedirAoLeiloeiro = async (acao = 'preview') => {
    if (!imovelInicial?.id || pedindoLeiloeiro) return;
    setPedindoLeiloeiro(true);
    try {
      // Reenvio só com o aviso do pedido anterior já na tela (05/11): o servidor recusa sem isso.
      const confirmar = acao === 'enviar' && !!pedidoLeiloeiroTexto?.pedidoRecente;
      const r = await apiCall('/api/pedir-documento-leiloeiro', {
        method: 'POST',
        body: JSON.stringify({ imovel_id: imovelInicial.id, action: acao, ...(acao === 'enviar' ? { texto: textoLeiloeiro, confirmar_reenvio: confirmar } : {}) }),
      });
      const j = await r.json().catch(() => ({}));
      if (j?.jaPedido) { setPedidoLeiloeiroTexto(prev => prev ? { ...prev, pedidoRecente: j.pedidoRecente } : prev); showMsg(j.error, 'error'); return; }
      if (j?.semContato) { setPedidoLeiloeiroTexto({ texto: j.texto, linkLote: j.linkLote, contatoDisponivel: false, telefone: j.telefone || null, telefoneErro: !!j.telefoneErro, chamadoId: j.chamadoId || null }); setTextoLeiloeiro(j.texto); return; }
      if (!r.ok || j?.error) { showMsg(j?.error || 'Não foi possível preparar o pedido agora.', 'error'); return; }
      if (acao === 'preview') {
        setPedidoLeiloeiroTexto({ texto: j.texto, linkLote: j.linkLote, contatoDisponivel: j.contatoDisponivel, telefone: j.telefone || null, telefoneErro: !!j.telefoneErro, chamadoId: j.chamadoId || null, pedidoRecente: j.pedidoRecente || null });
        setTextoLeiloeiro(j.texto);
        return;
      }
      setPedidoLeiloeiroEnviado(true);
      showMsg(`Pedido enviado ao leiloeiro (${j.destinatario}). A resposta cai direto no seu e-mail.`, 'success');
    } catch {
      showMsg('Não foi possível concluir o pedido agora.', 'error');
    } finally { setPedindoLeiloeiro(false); }
  };
  const formatarTelefoneBR = (t) => { const d = String(t || '').replace(/^55/, ''); return d.length === 11 ? `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}` : `(${d.slice(0,2)}) ${d.slice(2,6)}-${d.slice(6)}`; };
  const cancelarPedidoLeiloeiro = () => { setPedidoLeiloeiroTexto(null); setTextoLeiloeiro(''); };

  // Tela DEDICADA de "documento faltante": pede SÓ o que falta (matrícula e/ou
  // edital/regras), mostra o link do leiloeiro para baixar, e deixa anexar outros
  // documentos. Reaproveitada tanto quando NÃO há nada legível (precisaDocumentos)
  // quanto quando a análise saiu mas faltou um documento central (ex.: SUPERBID
  // com matrícula lida e edital ausente — pede só o edital).
  const DOC_FALTA_LABEL = { matricula: 'Matrícula', edital: 'Edital', regras_venda: 'Regras de venda' };
  const DocsFaltantesCard = ({ faltando = [], paginaLeiloeiro, motivo, compact = false, titulo: tituloFixo, onGerar }) => {
    const faltam = [...new Set(faltando)].filter(t => DOC_FALTA_LABEL[t]);
    if (!faltam.length && !compact) faltam.push('matricula', 'edital'); // fallback defensivo
    const complementares = docsLeiloeiro.filter(x => x.tipo === 'outro');
    const jaTem = (t) => docsLeiloeiro.some(x => x.tipo === t);
    // MATRÍCULA E EDITAL SÃO O MÍNIMO (05/11, dono): no documental, o botão do que o lote não tem em
    // ARQUIVO aparece mesmo que a análise anterior não o tenha apontado — antes da trava nova a página
    // do lote contava como edital, e o cartão não oferecia anexá-lo (Tramandaí). Não vale para o
    // aviso do mercadológico (onGerar), que só precisa da matrícula.
    if (!onGerar && docsLeiloeiro.length) {
      if (!jaTem('matricula') && !faltam.includes('matricula')) faltam.unshift('matricula');
      if (!jaTem('edital') && !jaTem('regras_venda') && !faltam.includes('edital') && !faltam.includes('regras_venda')) faltam.push('edital');
    }
    const listaTxt = faltam.map(t => DOC_FALTA_LABEL[t].toLowerCase()).join(' e ');
    const AnexoBtn = ({ tipo, cor, rotulo, ok }) => (
      <label style={{ padding:'11px 18px', background: ok ? '#f0fdf4' : cor, color: ok ? '#15803d' : 'white', border: ok ? '1px solid #86efac' : 'none', borderRadius:10, fontWeight:800, fontSize:13.5, cursor: enviandoAnexo?'default':'pointer', display:'inline-flex', alignItems:'center', gap:7, opacity: (enviandoAnexo && enviandoAnexo!==tipo) ? 0.6 : 1 }}>
        {enviandoAnexo===tipo ? <><Loader2 size={15} style={{animation:'spin 1s linear infinite'}}/> Enviando…</> : ok ? <>✓ {rotulo} anexado</> : <>📎 {rotulo}</>}
        <input type="file" accept={ACEITA_DOCUMENTO} disabled={!!enviandoAnexo} onChange={e=>{ const f=e.target.files?.[0]; e.target.value=''; enviarDocBucket(f, tipo); }} style={{display:'none'}}/>
      </label>
    );
    const titulo = tituloFixo || (faltam.length === 1
      ? `Falta ${DOC_FALTA_LABEL[faltam[0]].toLowerCase()} para concluir a análise`
      : 'Faltam documentos para concluir a análise');
    const gerandoAqui = onGerar ? gerandoMercado : gerandoDocumental;
    return (
      <div style={{ background:'#fff7ed', border:'1px solid #fed7aa', borderRadius:16, padding: compact ? '18px 20px' : '24px', display:'flex', flexDirection:'column', gap:13, alignItems:'flex-start' }}>
        <div style={{ display:'flex', alignItems:'center', gap:10 }}>
          <FileText size={compact?18:20} color="#c2410c"/>
          <div style={{ fontSize: compact?15:16, fontWeight:900, color:'#9a3412' }}>{titulo}</div>
        </div>
        <p style={{ fontSize: compact?13:14, color:'#7c2d12', lineHeight:1.6, margin:0 }}>
          {motivo || `Para a análise ficar completa, anexe ${listaTxt} (PDF, foto, Word ou texto). Você encontra ${faltam.length>1?'os documentos':'o documento'} na página do lote, no site do leiloeiro.`}
        </p>
        {paginaLeiloeiro && (
          <a href={paginaLeiloeiro} target="_blank" rel="noreferrer"
            style={{ display:'inline-flex', alignItems:'center', gap:7, padding:'9px 15px', background:'white', border:'1px solid #fdba74', borderRadius:10, color:'#c2410c', fontWeight:800, fontSize:13, textDecoration:'none' }}>
            <ExternalLink size={14}/> Abrir a página do lote no leiloeiro
          </a>
        )}
        {/* 14/10 (dono: "ainda não consigo gerar"): esta tela só oferecia anexar/pedir ao
            leiloeiro — com um "faltam documentos" ANTIGO gravado, não havia como mandar o
            servidor tentar ler de novo os links que a barra lateral já mostra (ex.: BAYIT, que
            passou a ler pela cota própria do leiloeiro). Pula a pré-checagem: ela só olha se HÁ
            link, e aqui o problema era a leitura, não a falta de link. */}
        {!compact && (
          <button onClick={() => (onGerar ? onGerar() : gerarRelDocumental(false, true))} disabled={gerandoAqui}
            style={{ display:'inline-flex', alignItems:'center', gap:7, padding:'10px 16px', background:'#0D63DB', color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13.5, cursor: gerandoAqui ? 'default' : 'pointer', opacity: gerandoAqui ? 0.6 : 1 }}>
            <RefreshCw size={15}/> {gerandoAqui ? 'Gerando…' : onGerar ? 'Conferir de novo e gerar' : 'Buscar os documentos de novo e gerar'}
          </button>
        )}
        {imovelInicial?.id ? (<>
          <div style={{ display:'flex', flexWrap:'wrap', gap:10 }}>
            {faltam.map(t => (
              <AnexoBtn key={t} tipo={t} cor={t==='matricula'?'#c2410c':'#9a3412'} rotulo={`${DOC_FALTA_LABEL[t]} (PDF)`} ok={jaTem(t)}/>
            ))}
            <AnexoBtn tipo="outro" cor="#b45309" rotulo="Outro documento" ok={false}/>
          </div>
          {complementares.length > 0 && (
            <div style={{ fontSize:12, color:'#7c2d12', lineHeight:1.5 }}>
              <strong>{complementares.length}</strong> documento(s) complementar(es) anexado(s): {complementares.map(c=>c.nome).join(', ')}
            </div>
          )}
          <button onClick={()=>setModoManual(true)} style={{ background:'none', border:'none', color:'#9a3412', fontSize:12.5, fontWeight:700, cursor:'pointer', textDecoration:'underline', padding:0 }}>ou colar o texto do documento</button>
          {/* Pedir ao leiloeiro (11/09; revisão em 12/09; restrito só à equipe em 17/09): não
              pede tudo de novo, só o que o próprio checklist já sinalizou como faltando/em
              aberto. Só equipe interna (ROLES_PEDIDO_LEILOEIRO) — nem o Assessorado tem mais
              esta ação (tinha até 17/09); o servidor confere de novo, isto aqui só evita
              mostrar um botão que a API recusaria. */}
          {ROLES_PEDIDO_LEILOEIRO.includes(role) && (
            pedidoLeiloeiroEnviado ? (
              <div style={{ fontSize:12.5, color:'#15803d', fontWeight:700 }}>✓ Pedido enviado ao leiloeiro — a resposta cai no seu e-mail.</div>
            ) : pedidoLeiloeiroTexto ? (
              <div style={{ background:'white', border:'1px solid #fdba74', borderRadius:10, padding:'12px 14px', display:'flex', flexDirection:'column', gap:8, width:'100%', boxSizing:'border-box' }}>
                <div style={{ fontSize:12.5, color:'#7c2d12', fontWeight:700 }}>
                  {pedidoLeiloeiroTexto.contatoDisponivel
                    ? 'Revise o texto abaixo — complemente com o que achar pertinente antes de enviar.'
                    : pedidoLeiloeiroTexto.telefone
                      ? 'Ainda não temos o e-mail deste leiloeiro — ajuste o texto se quiser e mande pelo WhatsApp (ou copie).'
                      : 'Ainda não temos o e-mail deste leiloeiro cadastrado — ajuste o texto se quiser e copie para enviar pelo canal de contato dele.'}
                  {!pedidoLeiloeiroTexto.contatoDisponivel && pedidoLeiloeiroTexto.chamadoId && <span style={{ display:'block', fontWeight:500, color:'#0f766e', marginTop:4 }}>Abrimos um chamado de documentos no Atendimento: lá dá para cadastrar o contato, reenviar e anexar o que chegar.</span>}
                  {pedidoLeiloeiroTexto.pedidoRecente && (() => { const pr = pedidoLeiloeiroTexto.pedidoRecente; return (
                    <span style={{ display:'block', fontWeight:600, color:'#b91c1c', marginTop:4 }}>
                      Já saiu um pedido para este lote em {new Date(pr.criado_em).toLocaleString('pt-BR', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' })}{pr.automatico ? ' (automático)' : ''}{pr.destinatario_email ? `, para ${pr.destinatario_email}` : ''}{Array.isArray(pr.itens_pedidos) && pr.itens_pedidos.length ? `, pedindo: ${pr.itens_pedidos.join(', ')}` : ''}. {pr.respondido_em ? 'O leiloeiro já respondeu.' : 'Ainda sem resposta.'} Só envie de novo se for pedir algo diferente.
                    </span>
                  ); })()}
                  {pedidoLeiloeiroTexto.telefoneErro && <span style={{ display:'block', fontWeight:500, color:'#b45309', marginTop:4 }}>Não consegui consultar o telefone do leiloeiro agora — o botão do WhatsApp volta quando você reabrir o pedido.</span>}
                </div>
                <textarea value={textoLeiloeiro} onChange={e => setTextoLeiloeiro(e.target.value)} rows={8} spellCheck lang="pt-BR"
                  style={{ width:'100%', boxSizing:'border-box', fontSize:12, fontFamily:'inherit', border:'1px solid #fed7aa', borderRadius:8, padding:8, color:'#1e293b', resize:'vertical' }} />
                <RevisarTexto texto={textoLeiloeiro} onAplicar={setTextoLeiloeiro} />
                <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
                  {pedidoLeiloeiroTexto.contatoDisponivel ? (
                    <button onClick={() => pedirAoLeiloeiro('enviar')} disabled={pedindoLeiloeiro || !textoLeiloeiro.trim()}
                      style={{ padding:'8px 14px', background:'#c2410c', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12.5, cursor: (pedindoLeiloeiro || !textoLeiloeiro.trim())?'default':'pointer', opacity: (pedindoLeiloeiro || !textoLeiloeiro.trim())?0.7:1 }}>
                      {pedindoLeiloeiro ? 'Enviando…' : pedidoLeiloeiroTexto.pedidoRecente ? 'Enviar mesmo assim' : 'Enviar ao leiloeiro'}
                    </button>
                  ) : (
                    <button onClick={() => { navigator.clipboard?.writeText(textoLeiloeiro).then(() => showMsg('Texto copiado.', 'success')).catch(() => {}); }}
                      style={{ padding:'8px 14px', background:'#c2410c', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12.5, cursor:'pointer' }}>
                      Copiar texto
                    </button>
                  )}
                  {/* WhatsApp (05/10, pedido do dono): abre o WhatsApp Web de QUEM CLICA, com o texto
                      revisado acima já na caixa — nada é enviado sem a pessoa apertar Enviar lá.
                      Sem API oficial. No celular, wa.me abre o aplicativo. */}
                  {pedidoLeiloeiroTexto.telefone && (
                    <a href={`${/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'https://wa.me/' + pedidoLeiloeiroTexto.telefone.numero + '?' : 'https://web.whatsapp.com/send?phone=' + pedidoLeiloeiroTexto.telefone.numero + '&'}text=${encodeURIComponent(textoLeiloeiro)}`}
                      target="_blank" rel="noreferrer"
                      title={pedidoLeiloeiroTexto.telefone.whatsapp ? 'Abre o WhatsApp com o texto pronto' : 'Número fixo — pode não ter WhatsApp'}
                      style={{ padding:'8px 14px', background:'#16a34a', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12.5, textDecoration:'none', opacity: textoLeiloeiro.trim() ? 1 : 0.6, pointerEvents: textoLeiloeiro.trim() ? 'auto' : 'none' }}>
                      WhatsApp {formatarTelefoneBR(pedidoLeiloeiroTexto.telefone.numero)}{pedidoLeiloeiroTexto.telefone.whatsapp ? '' : ' (fixo)'}
                    </a>
                  )}
                  {pedidoLeiloeiroTexto.linkLote && (
                    <a href={pedidoLeiloeiroTexto.linkLote} target="_blank" rel="noreferrer"
                      style={{ padding:'8px 14px', background:'white', border:'1px solid #fdba74', borderRadius:8, color:'#c2410c', fontWeight:700, fontSize:12.5, textDecoration:'none' }}>
                      Abrir página do lote
                    </a>
                  )}
                  <button onClick={cancelarPedidoLeiloeiro}
                    style={{ padding:'8px 14px', background:'none', border:'1px solid #e2e8f0', borderRadius:8, color:'#64748b', fontWeight:700, fontSize:12.5, cursor:'pointer' }}>
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <button onClick={() => pedirAoLeiloeiro('preview')} disabled={pedindoLeiloeiro}
                style={{ display:'inline-flex', alignItems:'center', gap:7, padding:'9px 15px', background:'white', border:'1px solid #fdba74', borderRadius:10, color:'#c2410c', fontWeight:800, fontSize:13, cursor: pedindoLeiloeiro?'default':'pointer', opacity: pedindoLeiloeiro?0.7:1, alignSelf:'flex-start' }}>
                {pedindoLeiloeiro ? 'Preparando…' : '✉️ Pedir estas informações ao leiloeiro'}
              </button>
            )
          )}
        </>) : (
          <button onClick={()=>setModoManual(true)} style={{ padding:'11px 18px', background:'#c2410c', color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:14, cursor:'pointer' }}>
            📎 Anexar {listaTxt}
          </button>
        )}
      </div>
    );
  };

  // Mapeia o que a IA leu de UM arquivo (ou a fusão de vários) para os dados do imóvel. Era o corpo de
  // handleFileUpload; virou função para a inclusão manual com VÁRIOS documentos usar a mesma regra (05/10).
  const aplicarDadosDoArquivo = (extBruto) => {
    // Art. 895 do CPC é parcelamento de leilão JUDICIAL. Numa venda de banco (AF/Lei 9.514) a leitura da
    // matrícula do Alphaville devolveu "art. 895, 25% + 30x" — e a projeção saiu num financiamento que não existe.
    // Quando o documento LISTA as opções do vendedor, a escolha é do código (src/utils/loteNoEdital.js):
    // a que vale para o lance, menor juro primeiro — não a que a IA achou melhor.
    const escolhido = escolherParcelamento(extBruto?.opcoesParcelamento, extBruto?.valorArrematacao || d.valorArrematacao);
    const ext0 = escolhido ? { ...extBruto, parcelamento: { ...escolhido, base: escolhido.base || 'proposta_parcelada' } } : extBruto;
    const origemLida = ext0?.origem;
    const ext = ext0?.parcelamento?.base === 'art_895_cpc' && (origemLida || d.origem) === 'extrajudicial'
      ? { ...ext0, parcelamento: null } : ext0;
    const pc = ext?.parcelamento;
    setD(p => ({
      ...p,
      nome: ext.nome || p.nome, tipo: ext.tipo || p.tipo, nomeCondominio: ext.nomeCondominio || p.nomeCondominio,
      endereco: ext.endereco || p.endereco, cidade: ext.cidade || p.cidade,
      estado: ext.estado || p.estado, cep: ext.cep || p.cep,
      valorAvaliacao: ext.valorAvaliacao || p.valorAvaliacao,
      valorArrematacao: ext.valorArrematacao || p.valorArrematacao,
      areaM2: ext.areaM2 || p.areaM2, areaTerrenoM2: ext.areaTerrenoM2 || p.areaTerrenoM2,
      debitosAssumidos: ext.debitosAssumidos ?? p.debitosAssumidos,
      iptuMensal: ext.iptuMensal ?? p.iptuMensal,
      condominioMensal: ext.condominioMensal ?? p.condominioMensal,
      laudemio: ext.laudemio ?? p.laudemio, foreiro: ext.foreiro ?? p.foreiro,
      taxaLeiloeiroPercentual: ext.taxaLeiloeiroPercentual || p.taxaLeiloeiroPercentual,
      // O EDITAL PODE DESTRAVAR O PARCELADO, NUNCA TRANCAR (31/08) — é a regra de 15/08
      // ("o acervo deixa de ter a última palavra contra o que o próprio leiloeiro
      // publicou") aplicada na direção certa. O leitor devolveu `aVista: true` para um
      // lote judicial cujos PRÓPRIOS anexos incluem "Modelo de Proposta Parcelada" — e,
      // com `??`, esse `true` trancava o cenário financiado por cima do acervo, que já
      // dizia `hipotecado` (= parcelável, art. 895 CPC). Uma leitura de PDF que erra para
      // "à vista" não pode remover uma opção que o leiloeiro oferece; errar para
      // "parcelável" só mantém o cenário disponível, e quem decide é o cliente.
      // Mesma hierarquia do `aplicarExtracao`: edital explícito manda nos dois sentidos,
      // silêncio preserva o que o acervo/lei já dizia. Ver o bloco (2) daquele helper.
      ...(ext.somenteAVista === true
        ? { somenteAVista: true, origemCondicoesPagamento: 'edital_veda' }
        : ext.parcelamento?.aceita === true
          ? { somenteAVista: false, origemCondicoesPagamento: 'edital' }
          : {}),
      ...(Number(ext.parcelamento?.entradaPct) > 0 ? { sinalPercentual: Number(ext.parcelamento.entradaPct) } : {}),
      ...(Number(ext.parcelamento?.parcelas) > 0 ? { prazoMeses: Number(ext.parcelamento.parcelas) } : {}),
      // Juros e tabela DA PROPOSTA do vendedor ("12 parcelas sem acréscimos" = 0%): sem isto a projeção
      // aplicava os 12% a.a. em SAC do padrão bancário a um parcelamento sem juros.
      ...(pc && pc.jurosAnualPct != null && Number(pc.jurosAnualPct) >= 0 ? { cetAnual: Number(pc.jurosAnualPct) } : {}),
      ...(pc && /^(price|sac)$/.test(pc.tabela || '') ? { tabelaAmortizacao: pc.tabela } : {}),
      ...(Number(ext.descontoAVistaPct) > 0 ? { descontoAVistaPercentual: Number(ext.descontoAVistaPct) } : {}),
      origem: ext.origem || p.origem, leiloeiro: ext.leiloeiro || p.leiloeiro,
      // A PRAÇA É UM PAR — data E lance andam juntos (31/08).
      //
      // Cada campo era fundido com `||` por conta própria, e isso PARTE a praça ao meio.
      // Medido no apartamento do Itaim Bibi (print do dono): o leitor trouxe
      // `dataLeilao` da 2ª praça (09/09) e NÃO trouxe o lance dela, então a data avançou
      // e o valor ficou nos R$ 418.648,84 da 1ª praça — que já tinha passado. O relatório
      // saiu "praça atual · 09/09/2026 · R$ 418.648,84 · 50% abaixo", enquanto o acervo
      // dizia R$ 400.000 e 52%: R$ 18.648 a mais no preço de entrada, e o desconto
      // subestimado. Nada disso dá erro — os dois números existem e são plausíveis, só
      // pertencem a praças diferentes. É a forma #9 (cortes independentes cruzados
      // depois) em cima de uma única entidade.
      //
      // Sem o lance da praça nova, a data NÃO avança: um par velho e coerente descreve um
      // leilão que existiu; um par misto não descreve leilão nenhum.
      ...(ext.dataLeilao && !ext.valorArrematacao && Number(p.valorArrematacao) > 0
        ? {}
        : { dataLeilao: ext.dataLeilao || p.dataLeilao }),
      riscos: ext.riscos?.length ? ext.riscos.map(r => ({ id: Date.now()+Math.random(), texto: r, tipo: r.toLowerCase().includes('usufruto')||r.toLowerCase().includes('bloqueio')||r.toLowerCase().includes('impedimento') ? 'bloqueante' : 'alerta' })) : p.riscos,
      observacoes: ext.observacoes || p.observacoes,
    }));
  };

  // ─── Inclusão manual: VÁRIOS documentos, cada um com seu tipo (05/10) ──────────────────────────
  // Antes: um campo só, que (1) trocava o documento anterior pelo novo, (2) dizia "Edital anexado ✓" até
  // para matrícula e (3) mandava ao documental o TEXTO "[Arquivo: x.pdf]" — o conteúdo nunca chegava ao
  // servidor (o upload ao bucket exige imóvel da base, e lote manual não tem). Agora o texto INTEGRAL de
  // cada arquivo vai como textoEdital/textoMatricula, e os dados do imóvel saem da FUSÃO por autoridade
  // (consolidarDocsImovel: matrícula manda no endereço/área, edital no lance/praças) — não do último a chegar.
  const tipoPeloNomeArquivo = (nome) => (/matr[ií]c/i.test(nome) ? 'matricula' : /edital|regras?\s*(de\s*)?venda/i.test(nome) ? 'edital' : null);
  const tipoPelaLeitura = (ext) => { const t = String(ext?.tipoDocumento || '').toLowerCase(); return /matric/.test(t) ? 'matricula' : /edital|regra/.test(t) ? 'edital' : null; };
  // ── LOTE MANUAL → LOTE DA BASE (06/10, api/lote-manual.js) ──────────────────────────────────────────
  // Na 1ª geração o lote incluído à mão vira um imóvel de verdade (fonte MANUAL, inativo, fora da busca): os
  // arquivos anexados passam a ser GUARDADOS em `imovel_anexos` (painel "Documentos do leiloeiro", leitura do
  // servidor, envio ao jurídico) e as análises feitas com o id local são movidas para ele.
  const subirAnexo = async (file, tipo, imovelId) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('imovel_id', imovelId);
    fd.append('tipo', ['edital', 'matricula'].includes(tipo) ? tipo : 'outro');
    const { data: { session } } = await supabase.auth.getSession();
    const res = await fetch('/api/upload-anexo', { method: 'POST', headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}, body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  };
  const docsManuaisRef = React.useRef([]);
  useEffect(() => {
    docsManuaisRef.current = docsManuais;
    // Arquivo lendo ou ainda não guardado = trabalho que um recarregamento apagaria (src/utils/swAtualizacao.js).
    definirTrabalhoNaoSalvo(docsManuais.some((x) => x.lendo || (x.file && !x.anexoId)));
  }, [docsManuais]);
  useEffect(() => () => definirTrabalhoNaoSalvo(false), []);
  const subirDocsManuaisPendentes = async (imovelId) => {
    const pendentes = docsManuaisRef.current.filter((x) => x.file && !x.anexoId && !x.lendo);
    let falhas = 0;
    for (const x of pendentes) {
      try {
        const r = await subirAnexo(x.file, x.tipo, imovelId);
        setDocsManuais((prev) => prev.map((y) => (y.id === x.id ? { ...y, anexoId: r.anexo_id || true, file: undefined } : y)));
        setDocsLeiloeiro((prev) => [...(prev || []).filter((y) => x.tipo === 'outro' || y.tipo !== x.tipo), { id: r.anexo_id, tipo: ['edital', 'matricula'].includes(x.tipo) ? x.tipo : 'outro', nome: x.nome, url: r.url_publica }]);
      } catch (e) {
        falhas++;
        console.warn('[analise] anexo do lote manual não guardado:', x.nome, e?.message);
      }
    }
    if (falhas) showMsg(`${falhas} documento(s) não foram guardados — a análise usa o texto lido; anexe de novo para guardar.`, 'error');
  };
  const promovendoRef = React.useRef(null);
  const promovidoParaRef = React.useRef(null);
  // Devolve o id com que gerar: o da base (lote do acervo ou manual já promovido) ou o recém-criado.
  // `null` = não consegui criar (a tela já disse o motivo) — a geração NÃO segue com id local.
  const garantirLoteReal = () => {
    if (!ehIdManual(analiseImovelId)) return Promise.resolve(analiseImovelId);
    if (promovendoRef.current) return promovendoRef.current;
    const deTsn = analiseImovelId;
    const foto = fotoLoteManual(d, deTsn, urlEdital);
    // O link colado some num recarregamento; o documento "Descrição do leiloeiro" guarda de onde veio.
    const linkLote = externoLink.trim() || docsManuaisRef.current.find((x) => x.origemLink)?.origemLink || null;
    promovendoRef.current = (async () => {
      try {
        const r = await apiCall('/api/lote-manual', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lote: { ...foto, valorMinimo: foto.valorMinimo, urlLote: linkLote }, de_tsn: deTsn }) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.id) throw new Error(j.error || `HTTP ${r.status}`);
        const novo = { ...foto, id: j.id, fonte: 'MANUAL', manual: true, urlLote: linkLote };
        // Arquivos ANTES de trocar de id: o painel de documentos relê `imovel_anexos` ao trocar e já os encontra.
        await subirDocsManuaisPendentes(j.id);
        promovidoParaRef.current = j.id; // a troca de id abaixo é o MESMO lote — nada da tela é descartado
        setD((p) => ({ ...p, id: j.id, imovelIdAcervo: j.id }));
        nav(`/analise?imovel=${j.id}`, { replace: true, state: { imovel: novo } });
        return j.id;
      } catch (e) {
        showMsg(`Não consegui registrar o lote para guardar os documentos (${String(e?.message || 'erro').slice(0, 90)}). Tente de novo.`, 'error');
        return null;
      } finally { promovendoRef.current = null; }
    })();
    return promovendoRef.current;
  };
  const aindaLendoDocs = () => docsManuais.some((x) => x.lendo);

  // O que vai GRAVADO com a análise (lote manual): texto e dados lidos — nunca o arquivo.
  const docsManuaisParaGravar = () => (docsManuais.length
    ? docsManuais.filter((x) => !x.lendo && (x.texto || x.ext)).map(({ nome, tipo, texto, ext, aviso, origemLink }) => ({ nome, tipo, texto, ext, aviso, origemLink }))
    : []);
  const recomporDocsManuais = (lista) => {
    const prontos = lista.filter((x) => !x.lendo);
    const bloco = (tipos, rot) => prontos.filter((x) => tipos.includes(x.tipo) && x.texto)
      .map((x) => `=== ${rot}: ${x.nome} ===\n${x.texto}`).join('\n\n');
    // Edital antes dos complementares: o servidor lê até 60 mil caracteres por campo; se cortar, corta o complementar.
    setTextoDoc([bloco(['edital'], 'EDITAL'), bloco(['outro'], 'DOCUMENTO COMPLEMENTAR')].filter(Boolean).join('\n\n'));
    setTextoMatricula(bloco(['matricula'], 'MATRÍCULA'));
    // CAMPOS DO LEILÃO (comissão, lance, pagamento, data, leiloeiro) são do EDITAL e da DESCRIÇÃO do
    // leiloeiro — NUNCA da matrícula: a do Alphaville deu "comissão 10,49%" (juros do financiamento
    // antigo) e "lance R$ 2.430.000" (a dívida). E um campo VAZIO do edital não apaga o da descrição:
    // `Object.assign` copiava o `null` por cima (a comissão que só a página do lote trazia sumia).
    const DO_LEILAO = ['taxaLeiloeiroPercentual', 'valorArrematacao', 'parcelamento', 'opcoesParcelamento', 'descontoAVistaPct', 'somenteAVista', 'leiloeiro', 'dataLeilao', 'taxaAdministrativaPercentual'];
    const exts = prontos.filter((x) => x.ext).map((x) => {
      const e = { ...x.ext, tipoDocumento: x.tipo === 'outro' ? (x.ext.tipoDocumento || 'outro') : x.tipo };
      if (e.tipoDocumento === 'matricula') for (const k of DO_LEILAO) delete e[k];
      return e;
    });
    if (!exts.length) return;
    // Campos sem regra de autoridade (custos, parcelamento, taxa): o EDITAL por último, então ele vence —
    // mas só com valor (vazio não sobrescreve).
    const peso = (e) => ({ matricula: 1, edital: 2 }[e.tipoDocumento] || 0);
    const temValor = (v) => v != null && v !== '' && !(typeof v === 'number' && Number.isNaN(v)) && !(Array.isArray(v) && !v.length);
    const fundido = {};
    for (const e of [...exts].sort((a, b) => peso(a) - peso(b))) for (const [k, v] of Object.entries(e)) if (temValor(v)) fundido[k] = v;
    const autoridade = consolidarDocsImovel(exts);
    for (const k of ['endereco', 'cidade', 'estado', 'cep', 'tipo', 'areaM2', 'areaTerrenoM2', 'valorAvaliacao', 'valorArrematacao', 'dataLeilao', 'leiloeiro', 'modalidade']) {
      if (autoridade[k] != null && String(autoridade[k]).trim() !== '') fundido[k] = autoridade[k];
    }
    fundido.riscos = [...new Set(exts.flatMap((e) => (Array.isArray(e.riscos) ? e.riscos : [])))];
    fundido.observacoes = exts.map((e) => e.observacoes).filter(Boolean).join('\n\n') || undefined;
    aplicarDadosDoArquivo(fundido);
  };
  const anexarDocsManuais = async (files) => {
    const novos = [...(files || [])].filter(Boolean);
    if (!novos.length) return;
    const grandes = novos.filter((f) => f.size > 20 * 1024 * 1024);
    if (grandes.length) showMsg(`Acima de 20 MB, não lido: ${grandes.map((f) => f.name).join(', ')}`, 'error');
    const itens = novos.filter((f) => f.size <= 20 * 1024 * 1024)
      .map((f) => ({ id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, nome: f.name, tipo: tipoPeloNomeArquivo(f.name) || 'outro', tipoDoNome: !!tipoPeloNomeArquivo(f.name), lendo: true, texto: '', ext: null, aviso: null, file: f }));
    if (!itens.length) return;
    setDocsManuais((prev) => [...prev, ...itens]);
    const lidosAgora = [];
    for (const it of itens) {
      let texto = '', ext = null, aviso = null;
      try {
        // Texto integral (vai ao documental) e leitura estruturada pela IA (dados do imóvel) — as duas
        // falhas são independentes: PDF escaneado não tem texto, mas a IA lê a imagem.
        const [t, e] = await Promise.allSettled([textoDeArquivo(it.file), extrairDadosDeArquivo(it.file)]);
        texto = t.status === 'fulfilled' ? (t.value?.texto || '') : '';
        ext = e.status === 'fulfilled' ? (e.value || null) : null;
        // Camada de texto que é SÓ o carimbo de assinatura digital = PDF escaneado (matrícula do
        // Alphaville: 410 caracteres de "Valide este documento…", e a tela dizia "texto integral").
        // O documental precisa dos atos da matrícula, não de um resumo: a IA transcreve.
        if (ehTextoSoCarimbo(texto) && /pdf|image/i.test(`${it.file?.type} ${it.nome}`.replace(/\.(pdf|jpe?g|png|heic|webp)$/i, ' pdf'))) {
          // Texto curto mas REAL (sem ser carimbo) sobrevive se a transcrição falhar.
          const original = textoUtil(texto) ? texto : '';
          texto = original;
          try {
            const tr = await transcreverDocumento(it.file);
            if (!ehTextoSoCarimbo(tr)) {
              texto = `[Documento escaneado — transcrito pela IA]\n${tr}`; aviso = 'escaneado: transcrito pela IA';
              // A leitura estruturada do PDF original pode ter lido só o manifesto de assinaturas (#142): sem
              // endereço nem cidade, os dados saem da transcrição — uma chamada a mais, só neste caso.
              if (!ext?.endereco && !ext?.cidade) {
                const ext2 = await extrairDadosDocumento(tr).catch((errEx) => { console.warn('[analise] extração da transcrição:', errEx?.message); return null; });
                if (ext2) ext = ext2;
              }
            }
          } catch (errTr) { console.warn('[analise] transcrição do escaneado falhou:', errTr?.message); }
        }
        // Nome de CARIMBO não é nome de imóvel ("Manifesto de Assinaturas - Assinador ONR" virou o título do lote).
        if (ext && ehNomeDeCarimbo(ext.nome)) ext = { ...ext, nome: '' };
        if (!texto && ext?.observacoes) { texto = `[Documento escaneado — resumo lido pela IA]\n${ext.observacoes}`; aviso = 'escaneado: o texto integral não é legível, foi usado o resumo da IA'; }
        if (!texto && !ext) aviso = `não consegui ler (${(t.reason || e.reason)?.message || 'formato não suportado'})`;
        // Texto lido mas DADOS não (05/10, edital do Alphaville): antes a tela dizia "lido" e o relatório saía
        // sem avaliação nem lance. O texto ainda vai ao documental; os valores, a pessoa confere/preenche.
        else if (texto && !ext) aviso = `texto lido, mas os valores não foram extraídos (${e.reason?.message || 'resposta vazia da IA'}) — confira avaliação e lance nos dados do imóvel`;
      } catch (err) { aviso = `não consegui ler (${err?.message || 'erro'})`; }
      setDocsManuais((prev) => prev.map((x) => (x.id === it.id ? { ...x, lendo: false, texto, ext, aviso,
        tipo: x.tipoDoNome ? x.tipo : (tipoPelaLeitura(ext) || x.tipo) } : x)));
      lidosAgora.push({ id: it.id, tipo: it.tipoDoNome ? it.tipo : (tipoPelaLeitura(ext) || it.tipo), texto, ext });
    }
    // EDITAL COM VÁRIOS IMÓVEIS (Bradesco: ~20 lotes num PDF) — a leitura genérica não sabe qual é o
    // nosso e volta vazia (ou com o lote errado). 2ª passada: localiza o lote pelos dados da MATRÍCULA
    // (ou da ficha) e lê só o item dele. Uma chamada a mais, só neste caso.
    const exts = [...lidosAgora, ...docsManuais].map((x) => x.ext).filter(Boolean);
    const daMatricula = exts.find((x) => x.tipoDocumento === 'matricula' && (x.endereco || x.nome)) || exts.find((x) => x.endereco);
    const alvo = daMatricula || (d.endereco ? d : null);
    const editaisMulti = lidosAgora.filter((y) => y.tipo === 'edital' && y.texto && ehEditalMultiLote(y.texto));
    // Enquanto o lote é LOCALIZADO, o edital segue "lendo": a geração espera (06/10 — o dono clicou em Gerar
    // no meio desta passada e o relatório saiu com lance 0 e o parcelamento padrão).
    if (editaisMulti.length) setDocsManuais((prev) => prev.map((y) => (editaisMulti.some((x) => x.id === y.id) ? { ...y, lendo: true, aviso: 'edital com vários imóveis: localizando o lote…' } : y)));
    for (const x of editaisMulti) {
      let ext2 = null, aviso2;
      if (!alvo) aviso2 = 'edital com vários imóveis: anexe a matrícula para localizarmos o lote — confira avaliação e lance';
      else {
        try {
          ext2 = await extrairLoteDoEdital(x.texto, { nome: alvo.nome, endereco: alvo.endereco, cidade: alvo.cidade, nomeCondominio: alvo.nomeCondominio, areaM2: alvo.areaM2, areaTerrenoM2: alvo.areaTerrenoM2 });
          aviso2 = !ext2 ? 'edital com vários imóveis: o lote não foi localizado no texto — confira avaliação e lance'
            : Number(ext2.valorArrematacao) > 0 ? 'edital com vários imóveis: lote localizado pela matrícula' : 'lote localizado, mas sem lance legível — confira';
        } catch (errLote) { aviso2 = `edital com vários imóveis: falha ao ler o lote (${errLote?.message || 'erro'}) — confira avaliação e lance`; }
      }
      setDocsManuais((prev) => prev.map((y) => (y.id === x.id ? { ...y, lendo: false, aviso: aviso2, ...(ext2 ? { ext: { ...ext2, tipoDocumento: 'edital' } } : {}) } : y)));
    }
    // Lote manual que JÁ é lote da base (criado na 1ª geração): o arquivo novo é guardado na hora.
    if (imovelInicial?.manual && !ehIdManual(imovelInicial.id)) await subirDocsManuaisPendentes(imovelInicial.id);
    setOpenSec((p) => ({ ...p, doc: false, dados: true, viabilidade: true }));
    showMsg(itens.length > 1 ? `${itens.length} documentos lidos.` : `Documento lido: ${itens[0].nome}`);
  };
  const mudarTipoDocManual = (id, tipo) => setDocsManuais((prev) => prev.map((x) => (x.id === id ? { ...x, tipo } : x)));
  const removerDocManual = (id) => setDocsManuais((prev) => prev.filter((x) => x.id !== id));
  // Recompõe textos e dados a cada mudança da lista. `usouDocsManuais`: sem ele, a lista vazia do 1º render
  // apagaria o texto que a pessoa digitou/colou nos campos de edital e matrícula de outra seção da tela.
  const usouDocsManuais = React.useRef(false);
  useEffect(() => {
    if (docsManuais.length) usouDocsManuais.current = true;
    if (!usouDocsManuais.current) return;
    recomporDocsManuais(docsManuais);
  }, [docsManuais]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.type === 'text/plain') {
      setTextoDoc(await file.text());
    } else {
      // Extrai via IA de QUALQUER arquivo (02/10): PDF direto; Word, foto (inclusive HEIC no
      // Safari) e texto pelo extrator do navegador (utils/claude.js → extrairDadosDeArquivo).
      // Antes só PDF/.txt — o resto era recusado na tela.
      setLoadDoc(true);
      try {
        // Base64 em BLOCOS (utils/arquivo.js): espalhar um PDF de vários MB em
        // String.fromCharCode(...bytes) estoura a pilha. Dentro do try — fora dele a falha
        // era silenciosa: o loader nem começava e nenhum erro aparecia.
        const ext = await extrairDadosDeArquivo(file);
        if (ext) {
          setTextoDoc(`[Arquivo: ${file.name}]`);
          aplicarDadosDoArquivo(ext);
          setOpenSec(p => ({ ...p, doc: false, dados: true, viabilidade: true }));
          showMsg(`Documento lido pela IA: ${file.name}`);
        } else showMsg(`Não consegui extrair dados de "${file.name}".`, 'error');
      } catch (err) { showMsg(err?.message ? `Não consegui ler o arquivo: ${err.message}` : 'Erro ao processar o arquivo.', 'error'); }
      setLoadDoc(false);
    }
  };

  // ─── Cliente: analisar imóvel de leiloeiro ainda NÃO integrado ─────────────
  // O cliente cola o link do lote e/ou anexa edital/matrícula. Reaproveita a
  // extração por URL/arquivo (antes restrita à equipe) para liberar a geração
  // dos relatórios e avisa a equipe (solicitacoes 'leiloeiro_sugerido') para
  // avaliar integrar o leiloeiro. É uma análise "fora da base" — sem a garantia
  // da curadoria BidPro; depende do que o cliente forneceu.
  const dominioDoLink = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const analisarLeiloeiroExterno = async () => {
    const link = externoLink.trim();
    const temDoc = !!(textoDoc.trim() || textoMatricula.trim());
    if (!link && !temDoc) { showMsg('Cole o link do lote ou anexe o edital/matrícula primeiro.', 'error'); return; }
    if (link && !/^https?:\/\//.test(link)) { showMsg('Informe um link válido (https://...).', 'error'); return; }
    setExternoEnviando(true);
    try {
      // 0) O LINK JÁ É UM LOTE DO ACERVO? (#142, 10/10) O teste do dono colou um lote da MILAN que estava na
      // base: virou lote MANUAL sem cidade (a matrícula foi lida pelo manifesto de assinaturas) e a tela
      // travou o mercadológico. O acervo já tem endereço, valores e edital — abre o lote de lá.
      if (link && ehIdManual(analiseImovelId)) {
        const semProto = link.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/[/#?]+$/, '');
        const variantes = [...new Set(['https://', 'http://', 'https://www.', 'http://www.'].flatMap((p) => [`${p}${semProto}`, `${p}${semProto}/`]))];
        // RPC (21/10, #264): url_lote não é mais legível pelo navegador — a função só diz SE o link está na base.
        const { data: achados, error: errAcervo } = await supabase.rpc('imovel_por_url_lote', { p_urls: variantes });
        const noAcervo = (achados || []).slice().sort((a, b) => (Number(b.ativo) - Number(a.ativo)) || String(b.data_leilao || '').localeCompare(String(a.data_leilao || '')));
        if (errAcervo) console.warn('[analise] busca do link no acervo falhou — segue como lote manual:', errAcervo.message);
        else if (noAcervo?.[0]?.id) {
          showMsg(noAcervo[0].ativo
            ? 'Este lote já está na nossa base — abrimos a análise dele com os dados e documentos do leiloeiro.'
            : 'Este lote já está na nossa base, mas o leilão dele já passou — abrimos o lote para consulta.');
          nav(`/analise?imovel=${noAcervo[0].id}`);
          return;
        }
      }
      // 1) Extrai os dados do imóvel a partir do que o cliente forneceu
      if (link) {
        // Só PDF é "o edital". A página do lote ia como `urlEdital`, o servidor tentava BAIXAR um edital de
        // uma página HTML e o documental travava com "Edital não lido" (Alphaville, 05/10).
        if (/\.pdf($|[?#])/i.test(link)) setUrlEdital(link);
        // DESCRIÇÃO DO LEILOEIRO (pedido do dono): muitas vezes o que não está no edital (comissão, pagamento,
        // ocupação, débitos) está na página do lote. Ela entra como DOCUMENTO — vai ao documental como
        // complementar e participa da consolidação (sem nunca vencer o edital no que o edital disser).
        // Falhar ao ler o link NÃO bloqueia (os anexos seguem valendo), mas tem que APARECER.
        try {
          const pagina = await lerPaginaDoLote(link);
          if (pagina?.texto && pagina.texto.length > 200) {
            const ext = await extrairDadosDocumento(pagina.texto).catch((e) => { console.warn('[analise] extração da página do lote:', e?.message); return null; });
            setDocsManuais((prev) => [...prev.filter((x) => x.origemLink !== link), {
              id: `link_${Date.now()}`, nome: `Descrição do leiloeiro — ${dominioDoLink(link)}`, tipo: 'outro', tipoDoNome: true, origemLink: link,
              lendo: false, texto: pagina.texto, ext: ext ? { ...ext, tipoDocumento: 'outro' } : null,
              aviso: ext ? 'página do lote lida' : 'página lida, mas sem dados estruturados — o texto vai para a análise documental',
            }]);
          } else if (pagina?.base64) {
            const ext = await extrairDadosDocumentoUrl(link);
            if (ext) aplicarExtracao(ext);
          } else showMsg('A página do lote não trouxe texto legível — seguimos com os anexos.', 'error');
        } catch (e) { showMsg(`Não consegui ler a página do lote (${String(e?.message || 'erro').slice(0, 90)}) — seguimos com os anexos.`, 'error'); }
      } else if (temDoc && !docsManuais.length) {
        // Com docsManuais os dados JÁ foram lidos arquivo a arquivo — extrair de novo seria IA paga à toa.
        await extrairDoc();
      }
      // 2) Avisa a equipe para avaliar integrar este leiloeiro (uma única vez).
      // No modo suporte NÃO cria a solicitação: gravaria em nome do admin, não do cliente.
      if (user && !externoNotificado && !impersonate) {
        const dominio = dominioDoLink(link);
        const { error } = await supabase.from('solicitacoes').insert({
          user_id: user.id, // padrao-ok: gate !impersonate acima — sob suporte a solicitação nem é criada
          imovel_ref: d.id || 'externo',
          imovel_nome: d.nome || d.endereco || 'Imóvel fora da base',
          imovel_cidade: d.cidade || '',
          tipo: 'leiloeiro_sugerido',
          status: 'solicitado',
          notas_analista: `Análise fora da base (cliente). Link: ${link || '(somente anexos)'}${dominio ? ` · domínio: ${dominio}` : ''}.`,
        });
        if (error) throw error;
      }
      setExternoNotificado(true);
      showMsg('Análise liberada! Gere os relatórios acima. A equipe foi avisada para avaliar integrar este leiloeiro.');
    } catch {
      showMsg('Não foi possível liberar a análise. Tente novamente.', 'error');
    } finally {
      setExternoEnviando(false);
    }
  };

  // O caminho LEGADO do cliente (`analisarMercadoClick` → utils/claude.js → /api/claude)
  // foi REMOVIDO em 10/08: era IA paga sem cota, sem crédito e sem registro de custo, e o
  // resultado só vivia em estado local (sumia no reload, e o laudo — que lê
  // `analises_mercado` — seguia decidindo sobre os dados antigos). Tudo passa pela geração
  // do servidor, `gerarRelMercado`, que debita, mede e persiste. Não ressuscitar.

  // ─── Relatório 1: Mercadológico + Viabilidade Financeira ───────────────────
  // Gera tudo automaticamente a partir dos dados do imóvel (sem formulário).
  // `override` (10/08): "Corrigir e regerar" precisa gerar com os valores CORRIGIDOS no MESMO
  // clique — `setD` é assíncrono e esta função captura o `d` do render atual. Mesma razão do
  // override em `analisarMercadoClick`; a diferença é que aqui a geração é a do SERVIDOR, que
  // persiste. As derivadas (`metricas`/`teto`) são recalculadas sobre o snapshot corrigido,
  // senão o laudo iria com a viabilidade dos dados velhos.
  // A tela já sabe que o lote tem matrícula? (só para poupar a consulta; quem decide é o servidor)
  const matriculaNaTela = () => {
    // 23/12: link que NÃO é arquivo não prova matrícula. Rio Claro/WebLeilões tinha link sem o selo: a tela pulava a
    // conferência, o servidor recusava, e o cartão com "pedir ao leiloeiro" nunca aparecia. Mesma régua do selo.
    return !!(/caixa|cef/i.test(String(imovelInicial?.fonte || ''))
      || imovelInicial?.temMatriculaDoc || seloDocs?.matricula
      || docsLeiloeiro.some(x => tipoDoAnexo(x) === 'matricula')
      || (anexosLote || []).some(x => tipoDoAnexo(x) === 'matricula' && ehMatriculaValida(x?.url))
      || ehMatriculaValida(imovelInicial?.linkMatricula)
      || textoMatricula.trim()
      || docsManuais.some(x => x.tipo === 'matricula' && !x.lendo && (x.texto || x.ext)));
  };
  // Pergunta ao servidor se o lote tem matrícula; a mesma rota já registra o pedido ao leiloeiro. null = não consegui conferir.
  const conferirMatriculaDoLote = async (idLote) => {
    try {
      const rc = await apiCall('/api/pedido-documentos-lote', { method: 'POST', body: JSON.stringify({ imovel_id: idLote, faltando: ['matricula'] }) });
      const chk = await rc.json().catch(() => null);
      if (!rc.ok && chk?.matriculaOk === undefined) { console.warn('[mercado] conferência da matrícula:', rc.status, chk?.error); return null; }
      return chk;
    } catch (e) { console.warn('[mercado] conferência da matrícula (rede):', e?.message || e); return null; }
  };
  // Cartão "falta a matrícula": anexar ou (equipe) pedir ao leiloeiro. É o único lugar com esses botões no mercadológico.
  const mostrarFaltaMatricula = (chk) => {
    setFaltaMatMercado({
      // 16/12 (dono): o Comprei só libera a matrícula perto da data da venda. Dizer isso de cara, sem a frase genérica
      // do pedido ("o leiloeiro publicou sem o documento"), evita a expectativa de um relatório que não vem agora.
      motivo: imovelInicial?.fonte === 'COMPREI'
        ? 'Este imóvel é de venda direta da PGFN, pelo Comprei. O Comprei só disponibiliza a matrícula muito perto da data da venda, e o relatório depende dela para avaliar o imóvel. Por isso ainda não é possível gerar este primeiro relatório.'
          // só promete o e-mail quando o pedido foi registrado de fato (a frase do servidor vem vazia sem ele)
          + (chk?.frase ? ' Já pedimos o documento: assim que ele estiver disponível, você recebe o relatório pronto por e-mail, sem precisar gerar de novo.' : '')
          + ' Se você já tiver a matrícula, anexe o PDF e ele é gerado na hora. Nada foi cobrado.'
        : 'O relatório mercadológico só é gerado com a matrícula do imóvel, e este lote ainda não tem. Anexe a matrícula (PDF) e ele é gerado na hora. Nada foi cobrado.' + (chk?.frase || ''),
      paginaLeiloeiro: /^https?:\/\//i.test(imovelInicial?.linkEdital || '') ? imovelInicial.linkEdital : null,
    });
    setRelSel(null);
  };
  const gerarRelMercado = async (override = null, opcoes = {}) => {
    const ov = (override && typeof override === 'object' && !override.nativeEvent && !override.target) ? override : null;
    const dSnap = ov ? { ...d, ...ov } : { ...d };
    // A tentativa é registrada ANTES das recusas: sem isto, o clique que morre aqui some do
    // rastro e a leitura vira "não clicou" — que é a conclusão oposta.
    registrarEvento('analise_gerar', { alvo: 'mercado', detalhe: 'tentou' });
    if (mercadoBloqueadoCota) {
      registrarEvento('analise_gerar', { alvo: 'mercado', detalhe: 'recusado: cota' });
      showMsg('Limite de análises atingido.', 'error'); return;
    }
    if (!dSnap.endereco && !dSnap.cidade) {
      registrarEvento('analise_gerar', { alvo: 'mercado', detalhe: 'recusado: imovel sem endereco/cidade' });
      showMsg('Imóvel sem endereço/cidade para avaliar o mercado.', 'error'); return;
    }
    if (gerandoMercado) { registrarEvento('analise_gerar', { alvo: 'mercado', detalhe: 'ignorado: ja gerando' }); return; }
    if (aindaLendoDocs()) {
      registrarEvento('analise_gerar', { alvo: 'mercado', detalhe: 'aguardando: documentos ainda em leitura' });
      showMsg('Aguarde: os documentos anexados ainda estão sendo lidos.', 'error'); return;
    }
    const idAlvo = await garantirLoteReal();
    if (!idAlvo) return;
    // LOTE COM VÁRIOS IMÓVEIS NÃO GERA (dono, 05/12): o relatório avalia um imóvel por vez e compararia só o 1º com o
    // lance do conjunto. O servidor confere de novo (api/gerar-analise.js); aqui é para recusar ANTES de gastar.
    // Falha de leitura segue (o servidor decide). A equipe (paraUserId) gera mesmo assim.
    if (!paraUserId && /^[0-9a-f-]{36}$/i.test(String(idAlvo))) {
      const { data: q, error: eq } = await supabase.from('imoveis_leilao_mascarado').select('qtd_imoveis').eq('id', idAlvo).maybeSingle();
      if (eq) console.warn('[mercado] qtd_imoveis não lida (segue; o servidor confere):', eq.message);
      else if (Number(q?.qtd_imoveis) > 1) {
        registrarEvento('analise_gerar', { alvo: 'mercado', detalhe: 'recusado: lote com varios imoveis' });
        setVariosImoveis(Number(q.qtd_imoveis));
        setRelSel(null);
        return;
      }
    }
    setVariosImoveis(null);
    // SEM MATRÍCULA NÃO GERA (dono, 04/11): pergunta ao servidor ANTES de gastar. A mesma rota já
    // pede a matrícula ao leiloeiro (ou abre o chamado da equipe) com as travas de sempre. Se a
    // consulta falhar, segue: o servidor de geração confere de novo e recusa sem cobrar.
    if (!paraUserId && !opcoes?.matriculaAnexada && !matriculaNaTela()) {
      const chk = await conferirMatriculaDoLote(idAlvo);
      if (chk?.matriculaOk === false) {
        registrarEvento('analise_gerar', { alvo: 'mercado', detalhe: 'recusado: lote sem matricula' });
        mostrarFaltaMatricula(chk);
        return;
      }
    }
    setFaltaMatMercado(null);
    const isAVistaSnap = cenario === 'aVista' || dSnap.somenteAVista;
    const metricasSnap = ov ? calcularMetricasCenario(dSnap, dSnap.valorArrematacao || 0, isAVistaSnap) : metricas;
    const tetoSnap = ov ? calcularTetoLance(dSnap, isAVistaSnap, META, dSnap.valorMercado || 0) : teto;
    // Snapshots dos dados no momento do clique — a geração roda no provider e
    // não depende mais desta tela ficar montada.
    const mercadoInputs = {
      endereco: dSnap.endereco || dSnap.cidade, tipoImovel: dSnap.tipo,
      areaM2: dSnap.areaM2, areaTerrenoM2: dSnap.areaTerrenoM2 || 0,
      cidade: dSnap.cidade, estado: dSnap.estado,
      nomeCondominio: dSnap.nomeCondominio || '',
    };
    // `cenarioEscolhido` (15/11): o servidor só respeita o cenário da tela se o CLIENTE o escolheu; senão usa o que ele
    // mesmo provou nas condições do edital (a tela, antes do relatório, está sempre no à vista padrão).
    const parecerInputs = { d: dSnap, metricas: metricasSnap, teto: tetoSnap, cenario: isAVistaSnap ? 'À Vista' : 'Alavancado', cenarioEscolhido: cenarioEscolhidoRef.current };
    registrarEvento('analise_gerar', { alvo: 'mercado', detalhe: 'iniciou no servidor' });
    showMsg('Geração iniciada no servidor, pode até fechar a aba; acompanhe em "Análises" no topo.');
    iniciarAnalise(
      { imovelId: idAlvo, titulo: dSnap.nome || dSnap.endereco || imovelInicial?.titulo || 'Imóvel', cidade: dSnap.cidade, estado: dSnap.estado, imovel: imovelInicial && !imovelInicial.manual && !ehIdManual(imovelInicial.id) ? imovelInicial : fotoLoteManual(dSnap, idAlvo, urlEdital), paraUserId },
      { mercadoInputs, parecerInputs, ...((ov || opcoes?.refazer) ? { refazer: true } : {}), ...(docsManuaisParaGravar().length ? { docsManuais: docsManuaisParaGravar() } : {}) }
    );
  };

  // 25/12: refazer sem nada novo devolve o relatório pronto (servidor, api/_nada-mudou.js); refazer de verdade é escolha da pessoa.
  const avisoSemMudanca = (qual, cor) => {
    const em = (qual === 'mercado' ? analiseEntry : qual === 'documental' ? docEntry : null)?.semMudanca;
    if (!em) return null;
    return (
      <div style={{ fontSize:12.5, color:'#475569', lineHeight:1.5 }}>
        {qual === 'mercado' && analiseEntry?.result?.mercadoVazio
          ? <>Já pesquisamos este imóvel e não foi possível calcular o valor. Uma nova pesquisa só ajuda com um dado novo, como a metragem ou outro documento.</>
          : <>Nada mudou neste imóvel desde {new Date(em).toLocaleDateString('pt-BR')}, então mantivemos o relatório pronto.</>}{' '}
        <button onClick={() => (qual === 'mercado' ? gerarRelMercado(null, { refazer: true }) : gerarRelDocumental(false, false, true))}
          style={{ background:'none', border:'none', padding:0, color:cor, fontWeight:800, fontSize:12.5, cursor:'pointer', textDecoration:'underline' }}>Refazer mesmo assim</button>
      </div>
    );
  };

  // Aplica o resultado da geração (que rodou em segundo plano) ao reabrir/voltar
  // à tela: mercado, valores e laudo. Roda uma vez por conclusão.
  const aplicadoRef = React.useRef(null);
  // Item 2: correções que o documental achou nos docs e que impactam o mercadológico já gerado
  // (ex.: cidade/metragem diferentes) — a tela informa o IMPACTO e oferece regerar ao usuário.
  const [correcoesMercado, setCorrecoesMercado] = useState(null);
  const [areaDigitada, setAreaDigitada] = useState('');
  // Custos lidos NO EDITAL que o sistema aplicou sozinho na projeção (comissão, taxa
  // administrativa, IPTU, condomínio) — a tela precisa dizer o que mudou e por quê.
  const [custosEdital, setCustosEdital] = useState(null);

  // TROCAR DE IMÓVEL NA MESMA ROTA TEM DE ZERAR A TELA (31/08).
  //
  // `d` nasce de `useState(() => sementeDoImovel(imovelInicial))` — inicializador LAZY, que roda
  // uma única vez, no mount. Quando o cliente vai de um imóvel para outro SEM desmontar a página
  // (é o que o toast "Ver relatório" faz: navega para `/analise` com um `location.state.imovel`
  // novo), `imovelInicial` e `analiseImovelId` mudam e `d` NÃO — ele continua com o imóvel
  // anterior inteiro: avaliação, nome, endereço, área e lance.
  //
  // O sintoma reportado foi a AVALIAÇÃO do imóvel anterior aparecendo sob o relatório novo, e a
  // guarda da linha ~939 fecha o cerco por engano: `Number(p.valorAvaliacao) > 0 ? p : …` existe
  // para "nunca sobrescrever o que o usuário digitou", mas não distingue um valor DIGITADO de um
  // valor HERDADO de outro imóvel — então ela protege justamente o dado errado.
  //
  // A raiz é mais larga que a avaliação: se só ela fosse corrigida, nome, endereço, área e lance
  // seguiriam do imóvel anterior e a projeção inteira (ROI, teto de lance, capital) sairia sobre
  // a premissa errada — pior que o sintoma original, porque plausível.
  //
  // `imovelIdAcervo` é o desempate exato: ele guarda de QUAL imóvel do acervo esta ficha veio.
  // Diferente do `analiseImovelId` atual → tudo o que está na tela pertence a outro lote e é
  // re-semeado. Igual → nada é tocado, e a edição do usuário fica intacta.
  useEffect(() => {
    const idNovo = imovelInicial?.id;
    if (!idNovo) return;
    setD((prev) => (prev.imovelIdAcervo === idNovo ? prev : sementeDoImovel(imovelInicial)));
  }, [imovelInicial?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Recuperado com o MESMO id do state magro (lista → lote manual): o efeito acima não dispara, e a
  // ficha ficava semeada com o magro (valor 0, área 0). Re-semeia — salvo se o usuário já preencheu.
  useEffect(() => {
    if (!imovelRecuperado) return;
    setD((prev) => (prev.imovelIdAcervo === imovelRecuperado.id && (Number(prev.valorAvaliacao) || Number(prev.areaM2))
      ? prev : sementeDoImovel(mascararLeiloeiro(imovelRecuperado))));
  }, [imovelRecuperado]); // eslint-disable-line react-hooks/exhaustive-deps
  // Os anexos guardados entram DEPOIS da re-semeadura acima (efeito declarado depois = roda depois):
  // a recomposição deles aplica à ficha os dados lidos (avaliação, lance, área), e a semente não os apaga.
  // LOTE MANUAL JÁ PROMOVIDO (uuid, fonte MANUAL): os textos dos anexos também voltam da análise. A recuperação
  // acima só os relia para id local `tsn_…` — reaberto pela lista, o lote abria sem documento e o documental
  // pedia edital e matrícula de novo (06/10). Independe de a recuperação rodar (o state da lista pode servir).
  const restauradoRef = React.useRef(null);
  useEffect(() => {
    const id = imovelInicial?.id;
    if (!id || ehIdManual(id) || !(imovelInicial?.manual || imovelInicial?.fonte === 'MANUAL')) return;
    if (restauradoRef.current === id || docsManuais.length) return;
    restauradoRef.current = id;
    const uid = effectiveUserId || user?.id;
    let vivo = true;
    (async () => {
      const ler = (t) => lerComRenovacao(supabase, () => supabase.from(t).select('inputs').eq('user_id', uid).eq('imovel_id', id).limit(1));
      const [dc, m] = await Promise.all([ler('analises_documental'), ler('analises_mercado')]);
      if (!vivo) return;
      const docsDoc = dc.data?.[0]?.inputs?.docsManuais;
      const docs = Array.isArray(docsDoc) && docsDoc.length ? docsDoc : m.data?.[0]?.inputs?.docsManuais;
      if (Array.isArray(docs) && docs.length) setDocsRecuperados(docs);
      else if (dc.error || m.error) registrarEvento('erro_ui', { alvo: 'analise_restaurar_docs', detalhe: `${id}: ${(dc.error || m.error).message}`.slice(0, 120) });
    })();
    return () => { vivo = false; };
  }, [imovelInicial?.id, imovelInicial?.manual, imovelInicial?.fonte]); // eslint-disable-line react-hooks/exhaustive-deps
  // "OS DOCUMENTOS CHEGARAM" (05/11, dono): o cliente parou aqui por falta de matrícula/edital e o
  // leiloeiro já mandou — `documentos_aguardando.pronto_em` (gatilhos da migração 20261105). Mesma
  // notícia do e-mail do avisar-documentos-cron. Falha de leitura só some a faixa (é aviso, não trava).
  const [documentosChegaram, setDocumentosChegaram] = useState(null);
  useEffect(() => {
    const id = imovelInicial?.id;
    if (!ehUuid(id)) { setDocumentosChegaram(null); return; }
    let vivo = true;
    (async () => {
      const { data, error } = await supabase.from('documentos_aguardando').select('pronto_em').eq('imovel_id', id).not('pronto_em', 'is', null).limit(1);
      if (!vivo) return;
      if (error) { registrarEvento('erro_ui', { alvo: 'analise_documentos_chegaram', detalhe: `${id}: ${error.message}`.slice(0, 120) }); return; }
      setDocumentosChegaram(data?.[0]?.pronto_em || null);
    })();
    return () => { vivo = false; };
  }, [imovelInicial?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // AVISO MANUAL DO LOTE (04/12, arena dos chamados): suspensão/adiamento confirmado pela equipe
  // (`lote_aviso_manual`, texto padrão nosso). O coletor não sobrescreve; leitura que falha só some a faixa.
  const [avisoManualLote, setAvisoManualLote] = useState(null);
  useEffect(() => {
    const id = imovelInicial?.id;
    if (!ehUuid(id)) { setAvisoManualLote(null); return; }
    let vivo = true;
    (async () => {
      const { data, error } = await supabase.from('lote_aviso_manual').select('texto').eq('imovel_id', id).limit(1);
      if (!vivo) return;
      if (error) { registrarEvento('erro_ui', { alvo: 'analise_aviso_manual', detalhe: `${id}: ${error.message}`.slice(0, 120) }); return; }
      setAvisoManualLote(data?.[0]?.texto || null);
    })();
    return () => { vivo = false; };
  }, [imovelInicial?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!docsRecuperados) return;
    setDocsManuais(docsRecuperados.map((x, i) => ({ ...x, id: `rec_${i}_${Date.now()}`, lendo: false, tipoDoNome: false })));
    setDocsRecuperados(null);
  }, [docsRecuperados]);

  // Conteúdo DERIVADO do imóvel anterior — some junto, pelo mesmo motivo. `aplicadoRef` volta a
  // null para que o resultado do imóvel novo seja aplicado: ele guarda o `updatedAt` já aplicado
  // e, sem zerar, um relatório novo com o mesmo carimbo seria descartado como "já aplicado".
  const idAcervoRef = React.useRef(imovelInicial?.id || null);
  useEffect(() => {
    const idNovo = imovelInicial?.id;
    if (!idNovo || idAcervoRef.current === idNovo) return;
    idAcervoRef.current = idNovo;
    // Lote manual que acabou de virar lote da base (garantirLoteReal): é o MESMO imóvel com id novo —
    // apagar anexos, textos e relatório aqui descartaria tudo o que a pessoa acabou de anexar.
    if (promovidoParaRef.current === idNovo) return;
    aplicadoRef.current = null;
    setMercado(null);
    setParecer('');
    setCorrecoesMercado(null);
    setCustosEdital(null);
    setTextoDoc('');
    setTextoMatricula('');
    setDocsManuais([]);
    setUrlEdital(imovelInicial?.linkEdital || '');
    // O pedido ao leiloeiro é DESTE lote: sem zerar, o próximo imóvel abria com "✓ Pedido enviado" e sem o botão (23/12).
    setAreaDigitada('');
    setFaltaMatMercado(null);
    setPedidoLeiloeiroTexto(null);
    setTextoLeiloeiro('');
    setPedidoLeiloeiroEnviado(false);
  }, [imovelInicial?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Reidrata o aviso a partir do que o documental GRAVOU (analises_mercado.correcoes_sugeridas).
  // Sem isto o alerta só existia na resposta HTTP daquela geração: recarregar a página — ou
  // fechar a aba durante o documental — fazia a divergência (cidade/metragem errada no
  // mercadológico) sumir para sempre, mesmo estando salva no banco.
  useEffect(() => {
    if (correcoesMercado) return;
    const salvas = getAnalise(analiseImovelId)?.correcoesSugeridas;
    if (Array.isArray(salvas) && salvas.length) setCorrecoesMercado(salvas);
  }, [analiseImovelId, analiseEntry?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const entry = getAnalise(analiseImovelId);
    if (entry?.status === 'gerando') return;
    if (entry?.status === 'erro' && aplicadoRef.current !== entry.updatedAt) {
      aplicadoRef.current = entry.updatedAt;
      registrarEvento('analise_gerar', { alvo: 'mercado', detalhe: `falhou: ${String(entry.erro || 'sem motivo').slice(0, 120)}` });
      showMsg(entry.erro || 'Erro ao gerar o relatório mercadológico.', 'error');
      // Recusa do SERVIDOR por falta de matrícula mostra o mesmo cartão da pré-checagem (23/12): só o aviso de erro
      // deixava a pessoa clicando em Gerar sem saída (3 vezes em 13 s, no meio de uma gravação). O cartão abre já; a
      // frase do pedido ao leiloeiro entra quando a rota responder.
      if (entry.motivoErro === 'sem_matricula') {
        mostrarFaltaMatricula(null);
        const idLote = imovelInicial?.id;
        if (/^[0-9a-f-]{36}$/i.test(String(idLote || ''))) {
          conferirMatriculaDoLote(idLote).then(chk => { if (chk?.frase && idAcervoRef.current === idLote) mostrarFaltaMatricula(chk); });
        }
      }
      carregarCota(); // ex.: bloqueio por limite/sem-crédito veio do servidor
      return;
    }
    if (entry?.status !== 'concluida' || !entry.result) return;
    if (aplicadoRef.current === entry.updatedAt) return;
    aplicadoRef.current = entry.updatedAt;
    const r = entry.result;
    if (r.mercado) setMercado(r.mercado);
    // CENÁRIO INICIAL DECIDIDO PELO SERVIDOR (15/11, arena — classe Brooklin): abre no que o servidor provou
    // (trecho do edital citado ou ficha da Caixa); sem prova, À VISTA. Só antes de o cliente escolher um cenário.
    // Relatório antigo (sem o objeto) também abre à vista: era o 'financiado' padrão que mostrou o "sinal de 5%".
    if (!cenarioEscolhidoRef.current) setCenario(r.mercado?.condicoesPagamento?.cenarioInicial === 'financiado' ? 'financiado' : 'aVista');
    if (r.valorMercado) up('valorMercado', r.valorMercado);
    if (r.valorLocacao) up('valorLocacao', r.valorLocacao);
    // Avaliação confirmada no SERVIDOR (garantirValores leu edital/anexos e corrigiu o
    // banco durante a geração): sem isto o card seguia "Não informada" mesmo com o valor
    // recuperado — só voltava se o usuário reabrisse o imóvel pela Busca. Preenche apenas
    // quando o campo está vazio (nunca sobrescreve o que o usuário digitou).
    if (Number(r.valorAvaliacao) > 0) setD(p => (Number(p.valorAvaliacao) > 0 ? p : { ...p, valorAvaliacao: r.valorAvaliacao }));
    // Mesma regra para a METRAGEM que o servidor usou (edital/acervo/matrícula) quando o card veio sem.
    // Área lida na MATRÍCULA prevalece sobre a do anúncio mesmo com o card preenchido (03/11, caso Itu: o
    // card guardava 3.017,5 m² — o terreno — como área construída, e a matrícula dizia 219,5 m²).
    const aSrv = Number(r.mercado?.metodologia?.area?.valor) || 0;
    const tSrv = Number(r.mercado?.metodologia?.area?.terreno) || 0;
    const daMatricula = r.mercado?.metodologia?.area?.fonte === 'matricula';
    if (aSrv > 0) setD(p => ((Number(p.areaM2) > 0 && !daMatricula) ? p : { ...p, areaM2: aSrv }));
    if (tSrv > 0) setD(p => ((Number(p.areaTerrenoM2) > 0 && !daMatricula) ? p : { ...p, areaTerrenoM2: tSrv }));
    if (r.parecer) { setParecer(r.parecer); setD(p => ({ ...p, parecer: r.parecer })); }
    // Prazo da obra estimado na Análise técnica (17/12): o que o cliente digitou fica.
    if (r.mercado?.analiseTecnica) setD(p => { const x = preencherPrazoReforma(p, r.mercado.analiseTecnica); return x ? { ...p, ...x } : p; });
    // ── CUSTOS LIDOS NO EDITAL → PROJEÇÃO (pedido do dono, 06/08) ──────────────────
    // O servidor lê o edital ANTES de pesquisar e extrai o que muda a conta: comissão do
    // leiloeiro (que varia de edital para edital), taxa administrativa, IPTU e condomínio.
    // Aqui esses números entram nos campos da viabilidade — senão ficariam só no texto do
    // parecer e o ROI continuaria calculado sobre a premissa da tela.
    // Regras: campo em branco é PREENCHIDO; campo já preenchido pelo usuário é respeitado.
    // A comissão é exceção — o edital é a fonte de verdade dela e o 5% é só o padrão do
    // sistema. Débito em aberto (IPTU/condomínio) NÃO entra sozinho: quem assume depende
    // de cláusula do edital, então ele é mostrado para o cliente confirmar.
    const ce = r.mercado?.condicoesEdital;
    const cst = ce?.custos || null;
    const rp = ce?.regrasPagamento || null;
    const comissaoEd = ce?.regrasOrigem === 'padrao_leiloeiro' ? 0 : Number(rp?.comissaoPct) || 0;
    if (cst || comissaoEd > 0 || rp) {
      const patch = {}, aplicados = [];
      if (comissaoEd > 0 && Number(d.taxaLeiloeiroPercentual) !== comissaoEd) {
        patch.taxaLeiloeiroPercentual = comissaoEd; aplicados.push(`comissão do leiloeiro ${String(comissaoEd).replace('.', ',')}%`);
      }
      if (Number(cst?.taxaAdmPct) > 0 && !(Number(d.taxaAdministrativaPercentual) > 0)) {
        patch.taxaAdministrativaPercentual = Number(cst.taxaAdmPct); aplicados.push(`taxa administrativa ${String(cst.taxaAdmPct).replace('.', ',')}%`);
      }
      if (Number(cst?.despesasAdm) > 0 && !(Number(d.despesasAdministrativas) > 0)) {
        patch.despesasAdministrativas = Number(cst.despesasAdm); aplicados.push(`despesas administrativas R$ ${fmt(cst.despesasAdm)}`);
      }
      const iptuMes = Number(cst?.iptuMensal) > 0 ? Number(cst.iptuMensal)
        : (Number(cst?.iptuAnual) > 0 ? Math.round(Number(cst.iptuAnual) / 12) : 0);
      if (iptuMes > 0 && !(Number(d.iptuMensal) > 0)) { patch.iptuMensal = iptuMes; aplicados.push(`IPTU R$ ${fmt(iptuMes)}/mês`); }
      if (Number(cst?.condominioMensal) > 0 && !(Number(d.condominioMensal) > 0)) {
        patch.condominioMensal = Number(cst.condominioMensal); aplicados.push(`condomínio R$ ${fmt(cst.condominioMensal)}/mês`);
      }
      // DÉBITOS EM ABERTO (15/10, dono): o servidor lê no edital QUEM paga. Do arrematante → entra na projeção.
      // Sub-rogado no preço → só o SALDO que o lance não cobre entra. Ambíguo/sem cláusula → fica no cartão.
      const debTotal = (Number(cst?.iptuDebito) || 0) + (Number(cst?.condominioDebito) || 0);
      // 28/11: débito maior que o próprio imóvel não entra sozinho na projeção — quase sempre é de outro lote do edital
      // ou o valor da causa (GOLD: R$ 567 mil "do arrematante" num imóvel de R$ 476 mil; o anúncio diz IPTU R$ 314).
      // Fica no cartão para o cliente conferir; quem confirmar lança à mão em "débitos assumidos".
      const valorRefDeb = Math.max(Number(d.valorAvaliacao) || 0, Number(d.valorMercado) || 0);
      if (debTotal > 0 && valorRefDeb > 0 && debTotal > valorRefDeb) aplicados.push(`débitos citados no edital (R$ ${fmt(debTotal)}) NÃO aplicados: maiores que o valor do imóvel — confira no edital`);
      else if (debTotal > 0 && !(Number(d.debitosAssumidos) > 0)) {
        const lanceRef = Number(d.valorArrematacao) || Number(d.valorMinimo) || 0;
        if (cst.responsabilidadeDebitos === 'arrematante') {
          patch.debitosAssumidos = debTotal; aplicados.push(`débitos em aberto R$ ${fmt(debTotal)} (o edital os põe por conta do arrematante)`);
        } else if (cst.responsabilidadeDebitos === 'subrogacao' && lanceRef > 0 && debTotal > lanceRef) {
          patch.debitosAssumidos = debTotal - lanceRef; aplicados.push(`saldo de débitos que o lance não cobre R$ ${fmt(debTotal - lanceRef)}`);
        }
      }
      // ── AS CONDIÇÕES DE PARCELAMENTO DO EDITAL TAMBÉM PRECISAM CHEGAR AQUI (17/09) ──────
      // `aplicarExtracao` (extração manual por URL/PDF/texto) já aplicava `regrasPagamento`
      // à projeção há semanas — mas o carregamento AUTOMÁTICO do relatório recém-gerado
      // (este efeito) só puxava `custos`/`comissaoPct`, nunca `parcelas`/`sinalPct`/
      // `parcelamentoPermitido`. Resultado medido: relatório do ZUK (10 parcelas, 25% de
      // sinal, conforme o próprio edital) abria a projeção com os DEFAULTS de financiamento
      // bancário (5% de entrada, 360 meses) — Fluxo de Caixa e capital necessário calculados
      // sobre um produto que o leilão nem oferece. Mesma hierarquia já usada em
      // `aplicarExtracao`: edital manda, inclusive para destravar/trancar o parcelado;
      // campo que o usuário já ajustou (não está mais no valor de VAZIO) é respeitado.
      // 03/11 (caso Peruíbe): o "valor de VAZIO" era só o default bancário (5%/360) — o piso do art. 895
      // que o lote judicial já traz (25%/30) passava por escolha do cliente e as 10 parcelas do edital
      // nunca entravam. A regra agora é a MESMA do servidor (src/lib/condicoes-pagamento.js).
      const pc = aplicarCondicoesEdital(d, rp, ce?.formaPagamento, { regrasOrigem: ce?.regrasOrigem || '' });
      if (pc) {
        const { faltando, parcelaMinimaAplicada, parcelaMinimaEdital, ...campos } = pc;
        Object.assign(patch, campos);
        if (campos.somenteAVista) aplicados.push('parcelamento vedado pelo edital');
        else {
          aplicados.push(`sinal ${String(campos.sinalPercentual).replace('.', ',')}% e ${campos.prazoMeses} parcelas${parcelaMinimaAplicada ? ` (limitadas pela parcela mínima de R$ ${fmt(parcelaMinimaEdital)})` : ''}`);
          if (faltando.length) aplicados.push(`o edital não informa ${faltando.join(' nem ')}`);
        }
        if (parcelaMinimaEdital) patch.parcelaMinimaEdital = parcelaMinimaEdital;
        if (faltando.length) patch.condicoesFaltando = faltando;
      }
      if (aplicados.length) { setD(p => ({ ...p, ...patch })); setCustosEdital({ aplicados, custos: cst }); }
    }
    carregarCota(); // a geração consumiu cota no servidor, atualiza os contadores
    // "Concluiu" e "concluiu COM base de mercado" não são a mesma coisa — o relatório de
    // mercado vazio é exatamente o que virou anomalia hoje. O desfecho registra os dois.
    registrarEvento('analise_gerar', {
      alvo: 'mercado',
      detalhe: Number(r.valorMercado) > 0 ? 'concluiu com base de mercado' : 'concluiu SEM base de mercado',
    });
    showMsg('Relatório Mercadológico + Viabilidade pronto!');
  }, [analiseEntry?.status, analiseEntry?.updatedAt, analiseImovelId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Relatório 2: Análise Documental + Processo (AO MOTOR / servidor) ───────
  // Dispara /api/gerar-documental: lê edital/matrícula/anexos do lote e consulta o
  // CNJ NO SERVIDOR. O usuário pode FECHAR a aba — continua e grava no banco; o
  // resultado é aplicado de volta pelo efeito abaixo. Texto/processo colados na
  // tela (staff/inclusão manual) são enviados como reforço.
  const gerarRelDocumental = async (auto, bypassPreCheck, refazer = false) => {
    if (gerandoDocumental) return;
    if (aindaLendoDocs()) { showMsg('Aguarde: os documentos anexados ainda estão sendo lidos.', 'error'); return; }
    const idAlvo = await garantirLoteReal();
    if (!idAlvo) return;
    // Ação manual do usuário (não é o auto-poll da captura) → zera o contador de
    // tentativas para uma nova rodada completa de espera pela captura.
    if (auto !== true) { capturaPollRef.current.n = 0; clearTimeout(capturaPollRef.current.timer); setPreparandoDocs(false); }
    setDocMsg('');
    // Limpa o resultado anterior (ex.: "precisa documentos") para a tela mostrar
    // "Gerando…" como no mercadológico, e não a tela antiga de anexos na hora.
    setParecerDocumental(null);
    aplicadoDocRef.current = null;
    // Resolve as URLs REAIS dos documentos (mesma lógica da barra lateral): para a
    // Caixa, o PDF estático da matrícula/regras — não a página .asp do banco. Sem
    // isto o servidor chegava sem documento legível e o laudo saía bloqueado.
    const ehArq = (v) => /^https?:\/\//i.test(v||'') && !/matricula\.asp|detalhe-imovel\.asp/i.test(v);
    const anexoMat = (docsLeiloeiro.find(x => x.tipo === 'matricula') || docsLeiloeiro.find(x => tipoDoAnexo(x) === 'matricula'))?.url;
    const urlMatricula = caixaMatriculaUrl({ fonte: imovelInicial?.fonte, estado: imovelInicial?.estado, fonteId: imovelInicial?.fonteId })
      || (ehArq(anexoMat) ? anexoMat : null) || (ehArq(imovelInicial?.linkMatricula) ? imovelInicial.linkMatricula : null) || undefined;
    const urlRegras = caixaRegrasVendaUrl({ fonte: imovelInicial?.fonte })
      || (ehArq(imovelInicial?.linkRegrasVenda) ? imovelInicial.linkRegrasVenda : null) || undefined;

    // PRÉ-CHECAGEM DE DOCUMENTOS (no próprio botão, antes de gerar):
    // • matrícula + edital legíveis → gera direto (nada é pedido depois).
    // • falta algo, mas o leiloeiro é integrado / tem página do lote → gera e deixa a
    //   captura automática buscar (mostra "preparando", sem pedir ao cliente).
    // • falta algo e NÃO dá pra baixar sozinho → pede o documento AGORA, sem gastar a
    //   análise nem fazer o cliente esperar o servidor só para então pedir o anexo.
    const ehVendaDiretaDoc = /venda_(direta|online)/i.test(String(imovelInicial?.modalidade || ''));
    // 04/12: o SELO do servidor (tem_*_doc) também vale. O documento que chega como anexo 'outro'
    // ("RGI Mat. 59962", matrícula enviada pelo leiloeiro por e-mail) não tem tipo 'matricula' aqui,
    // mas o servidor lê TODOS os anexos e decide pelo conteúdo. Sem isto, 171 lotes com o selo
    // verdadeiro travavam o documental na tela ("anexe a matrícula") sem nem chamar o servidor.
    // 06/12: anexo 'outro' cujo NOME diz matrícula/edital ("Matr_cula_ap.pdf") também conta, e o selo
    // relido do banco (seloDocs) vale mesmo quando a foto da navegação não o trouxe.
    const ehMatricula = (x) => tipoDoAnexo(x) === 'matricula';
    const ehEdital = (x) => ['edital', 'regras', 'regras_venda'].includes(tipoDoAnexo(x));
    const temMatriculaDoc = !!(urlMatricula || textoMatricula.trim() || imovelInicial?.temMatriculaDoc || seloDocs?.matricula
      || (anexosLote || []).some(ehMatricula)
      || docsManuais.some(x => x.tipo === 'matricula' && !x.lendo && (x.texto || x.ext)));
    const temEditalDoc = !!(ehArq(imovelInicial?.linkEdital) || urlRegras || urlEdital.trim() || textoDoc.trim()
      || docsLeiloeiro.some(ehEdital) || (anexosLote || []).some(ehEdital) || imovelInicial?.temEditalDoc || seloDocs?.edital);
    const ehCaixaDoc = /caixa|cef/i.test(String(imovelInicial?.fonte || ''));
    // A MATRÍCULA só é baixada sozinha na Caixa (PDF estático). Nos demais leiloeiros
    // ela quase nunca é hospedada — então, faltando, pede logo. O EDITAL costuma estar
    // na página do lote → é auto-capturável em quem tem página.
    const matriculaAutoCap = ehCaixaDoc;
    const editalAutoCap = ehCaixaDoc || ehArq(imovelInicial?.linkEdital) || ehArq(imovelInicial?.linkRegrasVenda);
    const faltando = [];
    if (!temMatriculaDoc && !matriculaAutoCap) faltando.push('matricula');
    if (!temEditalDoc && !editalAutoCap) faltando.push(ehVendaDiretaDoc ? 'regras_venda' : 'edital');
    if (auto !== true && !bypassPreCheck && faltando.length) {
      const labelDoc = { matricula: 'a matrícula', edital: 'o edital', regras_venda: 'as regras da venda' };
      const faltaTxt = faltando.map(t => labelDoc[t]).join(' e ');
      setParecerDocumental({
        precisaDocumentos: true, faltando,
        paginaLeiloeiro: (ehArq(imovelInicial?.linkEdital) ? imovelInicial.linkEdital : null),
        motivo: `A análise jurídica precisa da matrícula e do edital. Anexe ${faltaTxt} (PDF) para gerar a análise.`,
      });
      setRelSel('documental');
      // Sem isto o pedido automático ao leiloeiro (e o chamado de documentos) nunca rodava neste
      // caso, que é o mais comum: ele só existia dentro do gerar-documental (04/11). Não gera
      // análise nem usa IA; as travas por lote e por leiloeiro são do servidor.
      if (imovelInicial?.id) {
        const imovelPedido = imovelInicial.id;
        apiCall('/api/pedido-documentos-lote', { method: 'POST', body: JSON.stringify({ imovel_id: imovelPedido, faltando }) })
          .then(async r => {
            const j = await r.json().catch(() => ({}));
            if (!r.ok) { console.warn('[pedido-documentos-lote]', r.status, j?.error); return; }
            if (!j.frase) return;
            setParecerDocumental(prev => (prev?.precisaDocumentos && !prev.pedidoLeiloeiro)
              ? { ...prev, motivo: prev.motivo + j.frase, pedidoLeiloeiro: { status: j.status } }
              : prev);
          })
          .catch(e => console.warn('[pedido-documentos-lote] rede:', e?.message || e));
      }
      return; // pede o anexo já — não chama o servidor de análise nem consome a análise
    }

    const payload = {
      urlEdital: (ehArq(imovelInicial?.linkEdital) ? imovelInicial.linkEdital : (urlEdital || '')).trim() || undefined,
      urlMatricula,
      urlRegras,
      textoEdital: textoDoc.trim() || undefined,
      textoMatricula: textoMatricula.trim() || undefined,
      processoNumero: cnjNumero.trim() || undefined,
      processoNome: cnjNome.trim() || undefined,
      ...(refazer === true ? { refazer: true } : {}),
      ...(docsManuaisParaGravar().length ? { inputs: { docsManuais: docsManuaisParaGravar() } } : {}),
    };
    showMsg('Análise documental iniciada no servidor, pode fechar a aba; acompanhe em "Análises" no topo.');
    iniciarDocumental(
      { imovelId: idAlvo, titulo: d.nome || d.endereco || imovelInicial?.titulo || 'Imóvel', cidade: d.cidade, estado: d.estado, imovel: imovelInicial && !imovelInicial.manual && !ehIdManual(imovelInicial.id) ? imovelInicial : fotoLoteManual(d, idAlvo, urlEdital), paraUserId },
      payload
    );
    // Gera IN-PLACE como o mercadológico: o card mostra "Gerando…" e o usuário
    // fica no launcher. Não troca para a tela dedicada aqui — só quando o servidor
    // pedir documentos (ver efeito abaixo), aí sim abre a tela de anexar.
  };

  // Aplica o resultado da documental gerada em segundo plano (riscos, extração,
  // CNJ e parecer) quando concluída. Roda uma vez por conclusão.
  const aplicadoDocRef = React.useRef(null);
  useEffect(() => {
    if (!docEntry) return;
    if (docEntry.status === 'gerando') return;
    if (docEntry.status === 'erro' && aplicadoDocRef.current !== docEntry.updatedAt) {
      aplicadoDocRef.current = docEntry.updatedAt;
      showMsg(docEntry.erro || 'Erro ao gerar a análise documental.', 'error');
      return;
    }
    if (docEntry.status !== 'concluida' || !docEntry.result) return;
    if (aplicadoDocRef.current === docEntry.updatedAt) return;
    aplicadoDocRef.current = docEntry.updatedAt;
    const r = docEntry.result;
    // Sem documentos legíveis → não mostra um laudo de "não consta"; pede os
    // anexos (matrícula/edital). A análise só roda com material real.
    if (r.precisaDocumentos) {
      setParecerDocumental(r);
      setDocMsg(r.motivo || 'Anexe a matrícula e o edital (PDF) para gerar a análise documental.');
      // O `setRelSel('documental')` ficava AQUI, antes do if — e arrancava o cliente do hub
      // mesmo quando não havia nada para ele fazer (30/08, relatado pelo dono: "ao gerar o
      // documental deve ficar na tela de análises, não redirecionar para uma tela de gerando").
      // Quando a captura automática está buscando os PDFs, o salto leva a um SPINNER: o
      // princípio já escrito na linha do laudo é "o salto leva a uma ação, não a uma espera".
      // O hub já mostra tudo o que a tela dedicada mostraria — o card tem estado próprio
      // ("Preparando documentos…", borda âmbar, explicação embaixo) — então ficar é
      // estritamente mais informativo: o cliente vê o documental progredindo E os outros dois
      // relatórios. O salto continua nos casos em que ele PRECISA anexar (o `else` abaixo, e o
      // pré-check que roda antes de chamar o servidor): ali a tela é onde se envia o PDF.
      // Leiloeiro integrado baixando os documentos → re-gera sozinho (até ~2 min).
      // SÓ faz o poll quando a captura é REAL (emCaptura) E a linha é RECENTE (dentro da
      // janela de captura ~3 min). Sem a trava de frescor, reabrir um relatório ANTIGO
      // preso em "precisaDocumentos" reiniciava o loop de 5 regerações a cada visita
      // (custo de IA à toa + spinner infinito). Linha antiga → mostra direto o anexo manual.
      const fresco = docEntry.updatedAt && (Date.now() - new Date(docEntry.updatedAt).getTime() < 3 * 60 * 1000);
      if (r.emCaptura && fresco && capturaPollRef.current.n < 5) {
        capturaPollRef.current.n += 1;
        setPreparandoDocs(true);
        showMsg('Preparando os documentos… a análise sai sozinha em cerca de 1 minuto.');
        clearTimeout(capturaPollRef.current.timer);
        capturaPollRef.current.timer = setTimeout(() => { gerarRelDocumental(true); }, 25000);
      } else {
        setPreparandoDocs(false);
        capturaPollRef.current.n = 0;
        setRelSel('documental');   // agora SIM: aqui o cliente tem de anexar o PDF — a tela é a ação
        showMsg(r.motivo || 'Anexe a matrícula e o edital para gerar a análise.', 'error');
      }
      return;
    }
    // Leu os documentos: encerra qualquer poll de captura em andamento.
    setPreparandoDocs(false);
    capturaPollRef.current.n = 0;
    clearTimeout(capturaPollRef.current.timer);
    // `regenTentativas` vem do wrapper (docEntry), não do `result` em si — precisa ser
    // mesclado aqui para a tela saber se ainda vale prometer nova tentativa (ver o aviso de
    // ANÁLISE PRELIMINAR abaixo, achado do dono 18/09: "confirme que o sistema continua
    // tentando... e sinalize que é da fonte, não do nosso sistema" quando esgotar).
    setParecerDocumental({ ...r, regenTentativas: docEntry.regenTentativas || 0, startedAt: docEntry.startedAt || null });
    // Preenche os riscos do imóvel a partir do que a IA encontrou nos documentos.
    if (Array.isArray(r.riscos) && r.riscos.length) {
      setD(p => ({ ...p, riscos: r.riscos.map(x => ({
        id: Date.now() + Math.random(),
        texto: x.constaNaDoc !== true ? `${x.descricao || x.categoria} (não consta na documentação, a confirmar)` : (x.descricao || x.categoria),
        tipo: x.severidade === 'bloqueante' ? 'bloqueante' : 'alerta',
      })) }));
    }
    // Custos do edital que a IA extraiu (taxa administrativa/despesas) → alimenta a
    // projeção financeira. Só sobrescreve quando a IA trouxe um valor > 0.
    if (r.extracao) {
      const ex = r.extracao;
      const taxaAdm = Number(ex.taxaAdministrativaPercentual) || 0;
      const despAdm = Number(ex.despesasAdministrativas) || 0;
      if (taxaAdm > 0 || despAdm > 0) {
        // 15/11 (arena, Fase 2): campo que o CLIENTE já preencheu (≠ 0, o valor do VAZIO) não é sobrescrito pela IA —
        // antes a leitura do documental trocava o que o cliente digitou sem avisar.
        setD(p => ({ ...p,
          ...(taxaAdm > 0 && !(Number(p.taxaAdministrativaPercentual) > 0) ? { taxaAdministrativaPercentual: taxaAdm } : {}),
          ...(despAdm > 0 && !(Number(p.despesasAdministrativas) > 0) ? { despesasAdministrativas: despAdm } : {}),
        }));
      }
    }
    // Espelha a consulta CNJ que rodou no servidor, no console de CNJ da tela.
    if (r.cnj) setCnjResultados({ processos: r.cnj.processos || [], total: r.cnj.total || 0, tribunais_consultados: r.cnj.tribunais || [], parecer: r.cnj.parecer });
    // Item 2: o documental leu os docs e achou dado que corrige o mercadológico → informa o impacto.
    if (Array.isArray(r.correcoesMercado) && r.correcoesMercado.length) setCorrecoesMercado(r.correcoesMercado);
    if (!r.parecer && !(r.documentosLidos || []).length) {
      setDocMsg('Não foi possível ler documentos automaticamente. Anexe a matrícula/edital ou cole o texto/nº do processo e gere novamente.');
    }
    showMsg('Análise Documental + Processo pronta!');
  }, [docEntry?.status, docEntry?.updatedAt, analiseImovelId]); // eslint-disable-line react-hooks/exhaustive-deps

  const ambosRelatorios = relMercadoGerado && relDocumentalGerado;

  // ── O LAUDO DE VIABILIDADE SAIU DE CENA (28/08, decisão do dono) ─────────────
  // Ele não trazia informação nova: consolidava o Mercadológico e o Documental num veredito.
  // Como terceira etapa OBRIGATÓRIA, custava uma espera a mais entre o cliente e a conversa
  // com o analista — que é onde a decisão realmente acontece.
  //
  // "Tirar da tela, manter o que existe": não se gera laudo NOVO, e quem já tem um continua
  // vendo o seu. Por isso a visibilidade é `relLaudoGerado`, não uma constante: laudo que o
  // cliente já gerou é entrega paga, e apagá-lo da tela seria tirar dele o que recebeu.
  const LAUDO_NOVO_ATIVO = false;
  const laudoVisivel = relLaudoGerado;   // só aparece para quem JÁ tem

  // Gate do AGENDAMENTO com o analista: agora os DOIS relatórios bastam.
  // ⚠️ Este gate TINHA de mudar junto: ele exigia `relLaudoGerado`, e tirar o laudo da tela
  // sem mexer aqui deixaria o agendamento travado para sempre — o botão pedindo um relatório
  // que não existe mais em lugar nenhum para ser gerado. Retirar uma etapa é mexer em tudo
  // que a esperava.
  const relatoriosConcluidos = relMercadoGerado && relDocumentalGerado;

  // ─── Relatório 3: Laudo de Viabilidade (Agente de Defesa / parecer final) ───
  // Consolida os DOIS relatórios anteriores num veredito. Roda no servidor
  // (/api/gerar-laudo-viabilidade) e NÃO reprocessa fontes pagas — só sintetiza o
  // que já foi gerado. Só liberado com os dois relatórios prontos.
  const gerarRelLaudo = () => {
    if (!ambosRelatorios) { showMsg('Gere o Mercadológico e a Documental antes do Laudo de Viabilidade.', 'error'); return; }
    if (gerandoLaudo) return;
    showMsg('Laudo de viabilidade iniciado no servidor, consolida os dois relatórios; pode fechar a aba.');
    iniciarLaudo({ imovelId: analiseImovelId, titulo: d.nome || d.endereco || imovelInicial?.titulo || 'Imóvel', cidade: d.cidade, estado: d.estado, imovel: imovelInicial || null, paraUserId });
    // FLUXO UNIFICADO (13/08, pedido do dono). Havia um `setRelSel('laudo')` aqui: clicar em
    // "Gerar" no laudo ARRANCAVA o cliente do hub e o jogava numa tela à parte com um spinner
    // mudo, enquanto o mercadológico ficava no lugar mostrando etapa a etapa. Os três agora se
    // comportam igual — ficam no hub, com a barra de evolução embaixo do próprio card, e o
    // cliente abre o relatório quando ele fica pronto (botão "Abrir").
    // O documental ainda navega, mas SÓ quando faltam documentos: ali a tela separada é o
    // lugar onde se anexa o PDF, então o salto leva a uma ação, não a uma espera.
  };

  // AUTO-SEQUÊNCIA (arremate atribuído com docs): gera os 3 relatórios EM ORDEM sozinho —
  // mercadológico → documental → laudo. A ordem do produto já é segura: a atribuição (item 1)
  // lê a matrícula p/ os dados, e o item 2 oferece regerar se o documental achar uma correção.
  // Cada etapa dispara a seguinte quando a anterior CONCLUI (máquina de estados por ref).
  const autoSeqRef = React.useRef({ etapa: 0 });
  useEffect(() => {
    if (!autoGerar || !conferiuRelatorios) return;
    const s = autoSeqRef.current;
    // Etapa JÁ FEITA é pulada (30/09): com o mercadológico pronto, a sequência ficava parada na
    // etapa 0 e nunca pedia documental/laudo — só funcionava do zero. A proposta ao leiloeiro
    // reusa esta sequência justamente quando falta PARTE dos relatórios.
    if (s.etapa === 0 && relMercadoGerado) s.etapa = 1;
    if (s.etapa === 1 && relDocumentalGerado) s.etapa = 2;
    if (s.etapa === 0 && !relMercadoGerado && analiseEntry?.status !== 'gerando') { s.etapa = 1; gerarRelMercado(); return; }
    if (s.etapa === 1 && relMercadoGerado && !relDocumentalGerado && !gerandoDocumental && !relDocumentalPreparando) { s.etapa = 2; gerarRelDocumental(true); return; }
    if (s.etapa === 2 && ambosRelatorios && LAUDO_NOVO_ATIVO && !relLaudoGerado && !gerandoLaudo) { s.etapa = 3; gerarRelLaudo(); }
  }, [autoGerar, conferiuRelatorios, relMercadoGerado, relDocumentalGerado, relLaudoGerado, gerandoDocumental, gerandoLaudo, relDocumentalPreparando, ambosRelatorios, analiseEntry?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // DOCUMENTAL SÓ QUANDO PEDIDO (22/10, dono: "prefiro não colocar para gerar de forma automática e sim
  // quando eu solicitar"). De 14/10 a 22/10 o documental disparava sozinho quando o mercadológico
  // terminava — e no Vinco 7399 rodou antes de o lote ter os documentos. Fica no botão. A auto-sequência
  // acima (proposta/arremate) continua: ali a geração é a ação que o usuário pediu.

  // AUTO-HEAL do parecer vazio (caso Marcelo): ao abrir um relatório concluído com o parecer em
  // branco, dispara UMA regeração — sem custo (isNovo=false) e sem loop (ref por imóvel). Fecha a
  // janela em que o cliente veria um relatório "pronto" sem texto/PDF, em vez de esperar o cron.
  //
  // O "ref por imóvel" só durava enquanto a PÁGINA ficava montada — um F5 ou sair/voltar zera o
  // ref e, se o vício persistir (a redação falha de novo), a tela dispara OUTRA regeração automática
  // sozinha, e outra a cada nova visita. Do lado do cliente isso aparece como "o relatório fica
  // pronto e volta a gerar sozinho" (achado do dono, 12/09): visto no mesmo imóvel enquanto eu
  // testava outra correção nele, cada regeração passava por 'gerando' de novo. O cron
  // (regenerar-relatorios-cron.js) já tem teto de tentativas para este mesmo vício
  // (MAX_PARECER=4) — a tela não tinha nenhum, então sozinha ela nunca para. Persistir a tentativa
  // no localStorage (sobrevive a reload/nova visita, sem servidor) faz a tela se comportar como o
  // comentário sempre disse que ela se comportava: UMA tentativa automática por imóvel, de verdade,
  // não uma por carregamento de página. O botão "Gerar novamente" abaixo continua liberado sempre.
  const autoHealRef = React.useRef(null);
  useEffect(() => {
    if (!relMercadoIncompleto || gerandoMercado || mercadoBloqueadoCota) return;
    if (!(d?.endereco || d?.cidade)) return;              // espera os dados do imóvel carregarem
    if (autoHealRef.current === analiseImovelId) return;  // já tentou p/ este imóvel nesta montagem
    const chaveTentativa = `bidpro_autoheal_mercado_${analiseImovelId}`;
    try { if (localStorage.getItem(chaveTentativa)) { autoHealRef.current = analiseImovelId; return; } } catch { /* sem storage, segue e tenta uma vez */ }
    autoHealRef.current = analiseImovelId;
    try { localStorage.setItem(chaveTentativa, String(Date.now())); } catch { /* best-effort */ }
    gerarRelMercado();
  }, [relMercadoIncompleto, gerandoMercado, mercadoBloqueadoCota, d?.endereco, d?.cidade, analiseImovelId]); // eslint-disable-line react-hooks/exhaustive-deps

  // O QUE A TELA OFERECIA NA CHEGADA — um evento por imóvel, por sessão (29/08). Medido: das
  // 16 contas novas que abriram a /analise em 30 dias, 10 nunca clicaram em Gerar. O clique
  // genérico do rastreador diz que elas não clicaram; não diz se a porta estava aberta. Sem
  // este carimbo, "10 não clicaram" tanto pode ser tela confusa quanto três cadeados — e as
  // duas conclusões pedem correções opostas.
  const estadoRef = React.useRef(null);
  useEffect(() => {
    if (semLimite || !analiseImovelId) return;
    if (!cotaMercado) return;                       // espera a cota do banco; sem ela o retrato mente
    if (estadoRef.current === analiseImovelId) return;
    estadoRef.current = analiseImovelId;
    const est = (ok, bloqueio) => (ok ? 'pronto' : bloqueio || 'livre');
    registrarEvento('analise_estado', {
      alvo: role || '?',
      detalhe: [
        `mercado=${est(relMercadoGerado, loteEncerrado.encerrado ? 'encerrado' : analisesBloqueado ? 'cota' : null)}`,
        `documental=${est(relDocumentalGerado, ROLES_SEM_DOCUMENTAL.includes(role) ? 'plano' : loteEncerrado.encerrado ? 'encerrado' : !relMercadoGerado ? 'sequencia' : null)}`,
        `cota=${Number(cotaMercado.usado || 0)}/${limiteRole}${cotaMercado.amostra ? ' (amostra)' : ''}`,
      ].join(';'),
    });
  }, [analiseImovelId, cotaMercado, role, relMercadoGerado, relDocumentalGerado, analisesBloqueado, loteEncerrado.encerrado, semLimite, limiteRole]); // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Reunião com analista → ACOMPANHAMENTO (fluxo real no Caso) ─────────────
  // O agendamento de verdade (escolher analista+horário, o analista dar o parecer
  // e só então liberar o jurídico) vive na tela do Caso. Aqui apenas levamos o
  // cliente para lá — o Caso cria/abre o caso deste imóvel e mostra o agendamento.
  // Isso substitui o antigo stub (flags locais + "marcar realizada" pelo cliente).
  const irParaAcompanhamento = () => {
    if (!relatoriosConcluidos) { showMsg('Gere o Mercadológico e a Análise Documental antes de agendar.', 'error'); return; }
    const imv = imovelInicial || {
      id: d.id, endereco: d.endereco, cidade: d.cidade, estado: d.estado,
      valorMinimo: d.valorArrematacao, valorAvaliacao: d.valorAvaliacao, modalidade: d.origem,
    };
    nav('/caso', { state: { imovel: imv } });
  };

  const salvar = async () => {
    const list = loadImoveis();
    const idx = list.findIndex(i => i.id===d.id);
    const isNovo = idx < 0;
    const entry = { ...d, parecer, mercado, updatedAt: new Date().toISOString() };
    saveImoveis(isNovo ? [...list, entry] : list.map(i=>i.id===d.id?entry:i));
    setSaved(true); showMsg('Imóvel salvo no portfólio!');
    setTimeout(()=>setSaved(false), 2500);

    // Salva/atualiza no banco (relatorios) — falha silenciosa não afeta o portfólio local
    if (user) {
      try {
        const isArrematado = d.status === 'arrematado';
        const expiraEm = isArrematado ? null : new Date(Date.now() + 90*24*60*60*1000).toISOString();
        const payload = {
          user_id: user.id, // padrao-ok: espelho do portfólio LOCAL (localStorage) de quem navega; on-behalf real é feature (HANDOFF item 4 de 21/08)
          imovel_id: imovelInicial?.id || d.id,
          imovel_nome: d.nome,
          imovel_cidade: d.cidade,
          imovel_estado: d.estado,
          valor_minimo: d.valorArrematacao || null,
          valor_avaliacao: d.valorAvaliacao || null,
          desconto_percentual: d.valorAvaliacao > 0 ? Math.round((1 - d.valorArrematacao / d.valorAvaliacao) * 100) : null,
          status: d.status || 'analise',
          dados: { ...d, mercado },
          parecer: parecer || null,
          arrematado: isArrematado,
          data_arrematacao: isArrematado ? (d.dataArrematacao || new Date().toISOString()) : null,
          expira_em: expiraEm,
        };
        const { data: existing, error: existErr } = await supabase.from('relatorios')
          .select('id').eq('user_id', user.id).eq('imovel_id', payload.imovel_id).maybeSingle(); // padrao-ok: mesma linha do payload acima (portfólio local do logado)
        if (!existErr) {
          if (existing?.id) {
            await supabase.from('relatorios').update(payload).eq('id', existing.id);
          } else {
            await supabase.from('relatorios').insert(payload);
          }
        }
        // Sincroniza o flag arrematado nas análises geradas (regra de limpeza: o
        // cron só apaga as NÃO arrematadas 15 dias após o leilão). 19/08: SÓ escreve
        // quando é arremate — `d.status` nunca vale 'arrematado' nesta tela, então o
        // update incondicional gravava `false` SEMPRE e apagaria a proteção que o
        // /api/sinalizar-arremate gravou. Flag de arremate nunca regride por aqui.
        if (isArrematado) {
          for (const tabela of ['analises_mercado', 'analises_documental', 'analises_laudo']) {
            const { error: errFlag } = await supabase.from(tabela).update({ arrematado: true }).eq('user_id', user.id).eq('imovel_id', payload.imovel_id); // padrao-ok: análises do PRÓPRIO logado (RLS); portfólio local
            if (errFlag) console.error(`[portfolio] flag arrematado em ${tabela} falhou:`, errFlag.message);
          }
        }
      } catch { /* portfólio local já foi salvo, erro de rede não bloqueia o usuário */ }
    }

    // A cota NÃO é mais consumida aqui: o consumo passou para o servidor, na
    // geração (/api/gerar-analise → consumir_analise_por), à prova de burla.
    // Aqui apenas relemos os contadores para manter a tela em dia.
    carregarCota();
  };

  // BidScore da aba documental: deriva a camada JURÍDICA do nível de risco +
  // pontos de atenção (mesma fórmula do backend), o que funciona também para
  // análises antigas (a coluna score_juridico quase não está preenchida). As demais
  // camadas vêm dos campos do imóvel quando disponíveis.
  const bidscoreDoc = (() => {
    if (!parecerDocumental || parecerDocumental.precisaDocumentos) return null;
    const pa = parecerDocumental.pontosAtencao || {};
    const nr = parecerDocumental.nivelRisco;
    const baseJur = nr === 'verde' ? 85 : nr === 'vermelho' ? 30 : 55;
    const scoreJuridico = Math.max(0, Math.min(100, Math.round(baseJur - (pa.altos || 0) * 10 - (pa.medios || 0) * 4)));
    const desc = d.valorAvaliacao > 0 ? (1 - d.valorArrematacao / d.valorAvaliacao) * 100 : (d.descontoPercentual ?? undefined);
    return scoreBidPro({ desconto: desc, modalidade: d.modalidade, tipo: d.tipo, scoreLocalizacao: d.scoreLocalizacao, scoreJuridico, scoreFinanceiro: d.scoreFinanceiro, valorMercado: d.valorMercado, valorMinimo: d.valorArrematacao, analiseViavel: d.analiseViavel });
  })();

  // Veredito jurídico do documental para o CABEÇALHO (aprovado / com ressalvas /
  // reprovado), derivado do nível de risco + pontos de atenção.
  const vereditoDoc = (() => {
    if (!parecerDocumental || parecerDocumental.precisaDocumentos) return null;
    // Preliminar = algo ainda impede um veredito confiante. A causa varia — leitura de
    // documento, matrícula da Caixa pendente, ou consulta externa (CNJ/DJEN) indisponível —
    // e cada uma pede uma mensagem diferente: sugerir anexar a matrícula/edital quando o
    // problema é justamente as consultas externas (documentos já lidos) é uma orientação
    // inútil que não resolve nada. Achado do dono (12/09): "ali fala de anexar a matricula e
    // edital sendo que o problema não esta nesses documentos".
    if (parecerDocumental.preliminar) {
      const motivo = parecerDocumental.preliminarMotivo;
      // ESGOTADO = o retry-cron já parou de tentar (teto de tentativas batido — ver
      // documental-retry-cron.js MAX_TENT/MAX_TENT_EXTERNAS — ou a janela de 48h desde a
      // criação já fechou). Achado do dono (18/09): o texto abaixo prometia "por até 48h"
      // incondicionalmente, mesmo depois de o sistema já ter desistido — uma promessa que
      // vira falsa em silêncio. Quando esgota, a mensagem passa a CONFIRMAR que a causa é a
      // fonte pública (não o nosso sistema) e que as tentativas automáticas pararam, em vez
      // de continuar prometendo algo que já não está mais acontecendo.
      const tetoTentativas = motivo === 'fontes_externas' ? 47 : 3;
      const criadoEm = parecerDocumental.startedAt || docEntry?.startedAt || 0;
      const esgotado = (parecerDocumental.regenTentativas || 0) >= tetoTentativas
        || (criadoEm > 0 && (Date.now() - criadoEm) > 48 * 3600 * 1000);
      if (motivo === 'fontes_externas') {
        return esgotado
          ? { txt: 'ANÁLISE PRELIMINAR', sub: 'Confirmado: o processo no CNJ/DataJud e/ou os andamentos no DJEN seguiram indisponíveis em todas as tentativas dos últimos dias — é uma limitação da fonte pública, não do nosso sistema. Os documentos já foram lidos e continuam válidos. As tentativas automáticas pararam aqui; gere novamente quando quiser reconferir (grátis) ou confirme com o analista.', bg: '#e0e7ff', c: '#3730a3' }
          : { txt: 'ANÁLISE PRELIMINAR', sub: 'O processo no CNJ/DataJud e/ou os andamentos no DJEN não puderam ser confirmados agora (fonte pública indisponível). Os documentos já foram lidos — não é preciso reanexar nada. O sistema retenta sozinho de hora em hora, por até 48h.', bg: '#e0e7ff', c: '#3730a3' };
      }
      if (motivo === 'matricula_caixa') {
        return esgotado
          ? { txt: 'ANÁLISE PRELIMINAR', sub: 'A captura automática da matrícula da Caixa não concluiu nas tentativas realizadas. As tentativas automáticas pararam aqui — anexe a matrícula (PDF ou foto) para concluir a análise.', bg: '#e0e7ff', c: '#3730a3' }
          : { txt: 'ANÁLISE PRELIMINAR', sub: 'A matrícula da Caixa ainda está sendo capturada automaticamente. O sistema vai tentar de novo sozinho (a cada hora, por até 48h). Se preferir, anexe a matrícula (PDF ou foto) para sair na hora.', bg: '#e0e7ff', c: '#3730a3' };
      }
      return esgotado
        ? { txt: 'ANÁLISE PRELIMINAR', sub: 'A fonte seguiu indisponível nas tentativas realizadas e não deu para concluir a leitura. As tentativas automáticas pararam aqui — anexe a matrícula/edital (PDF ou foto) para concluir, ou gere novamente para tentar de novo.', bg: '#e0e7ff', c: '#3730a3' }
        : { txt: 'ANÁLISE PRELIMINAR', sub: 'A fonte ficou indisponível agora e não deu para concluir a leitura. O sistema vai tentar de novo automaticamente (a cada hora, por até 48h). Se preferir, anexe a matrícula/edital (PDF ou foto) para sair na hora.', bg: '#e0e7ff', c: '#3730a3' };
    }
    const nr = parecerDocumental.nivelRisco;
    const pa = parecerDocumental.pontosAtencao || {};
    // VEREDITO ÚNICO (15/11, arena — Fase 2): com `nivelRisco` do servidor, ele manda. `pontosAtencao` conta também os
    // riscos NÃO confirmados no documento — misturar os dois dava "Risco verde" no selo e "REPROVADO" no cabeçalho.
    if (nr === 'verde') return { txt: 'APROVADO', sub: (pa.altos || pa.medios) ? 'Sem impedimento confirmado na documentação — há pontos a diligenciar (não confirmados no documento)' : 'Sem impedimentos jurídicos identificados na documentação', bg: '#dcfce7', c: '#15803d' };
    if (nr === 'vermelho' || (!nr && (pa.altos || 0) > 0)) return { txt: 'REPROVADO', sub: 'Alto risco jurídico — resolver os pontos antes de qualquer lance', bg: '#fee2e2', c: '#b91c1c' };
    if (nr === 'amarelo' || (!nr && (pa.medios || 0) > 0)) return { txt: 'APROVADO COM RESSALVAS', sub: 'Viável, com pontos a confirmar com o analista e jurídico', bg: '#fef3c7', c: '#92400e' };
    return { txt: 'APROVADO', sub: 'Sem impedimentos jurídicos identificados na documentação', bg: '#dcfce7', c: '#15803d' };
  })();

  // Exportação de PDF CONTEXTUAL: cada aba baixa o SEU relatório (antes o botão do
  // topo sempre gerava o mercadológico, mesmo estando no documental).
  const podeExportarPDF =
    (relSel === 'documental' && parecerDocumental && !parecerDocumental.precisaDocumentos) ||
    (relSel === 'laudo' && relLaudoGerado && !!laudoEntry?.result) ||
    ((relSel === 'mercado' || relSel === null) && !!parecer);

  // Cabeçalho comum dos PDFs (identificação): quem solicitou + nível (role), e — quando o
  // documental já rodou — executado/processo/matrícula extraídos. Todos opcionais (só aparece o
  // que houver). Um só objeto passado aos 3 relatórios.
  const cabPDF = {
    solicitante: { nome, role },
    executado: rotuloExecutado(parecerDocumental?.extracao || {}),
    processo: parecerDocumental?.extracao?.numeroProcesso || cnjNumero || '',
    matricula: parecerDocumental?.extracao?.numeroMatricula || '',
  };

  const imprimirPDF = () => {
    if (relSel === 'documental' && parecerDocumental && !parecerDocumental.precisaDocumentos) {
      return gerarDocumentalPDF({ imovel: d, parecer: parecerDocumental, bidscore: bidscoreDoc, cab: cabPDF });
    }
    if (relSel === 'laudo' && relLaudoGerado && laudoEntry?.result) {
      return gerarLaudoPDF({ imovel: d, laudo: laudoEntry.result, cab: cabPDF });
    }
    return gerarPDF({ d, metricas, metricasTeto, teto, isAVista, isUsoProprio, isViavel, fluxo, sacTab, priceTab, mercado, parecer, indicadores, divergenciaArea: analiseEntry?.result?.divergenciaArea || null, cab: { ...cabPDF, geradoEm: analiseEntry?.updatedAt || analiseEntry?.createdAt || null }, fotos: fotosLote?.lista || null, linkLote: fotosLote?.linkLote || '' });
  };

  // "Baixar os 3": só liberado quando os TRÊS relatórios estão prontos. Gera um
  // único PDF com Mercadológico + Documental + Conclusão, na ordem.
  const mercadoProntoPDF = !!parecer;
  const documentalProntoPDF = !!parecerDocumental && !parecerDocumental.precisaDocumentos;
  const laudoProntoPDF = relLaudoGerado && !!laudoEntry?.result;
  const podeExportarTodos = mercadoProntoPDF && documentalProntoPDF && laudoProntoPDF;

  const imprimirTodosPDF = () => {
    gerarCombinadoPDF({
      mercado: mercadoProntoPDF ? { d, metricas, metricasTeto, teto, isAVista, isUsoProprio, isViavel, fluxo, sacTab, priceTab, mercado, parecer, indicadores, cab: { ...cabPDF, geradoEm: analiseEntry?.updatedAt || analiseEntry?.createdAt || null }, fotos: fotosLote?.lista || null, linkLote: fotosLote?.linkLote || '' } : null,
      documental: documentalProntoPDF ? { imovel: d, parecer: parecerDocumental, bidscore: bidscoreDoc, cab: cabPDF } : null,
      laudo: laudoProntoPDF ? { imovel: d, laudo: laudoEntry.result, cab: cabPDF } : null,
    });
  };

  const solicitarAnalista = async () => {
    // MODO SUPORTE é só visualização: um insert direto grava com o id do ADMIN (ou falha na RLS),
    // nunca em nome do cliente visto. Bloqueia para não criar solicitação atribuída errado.
    if (impersonate) { showMsg('No modo suporte a conta é só para visualização — saia do suporte para agir como você mesmo.', 'error'); return; }
    if (!user || solicitando || solicitado) return;
    setSolicitando(true);
    const { error } = await supabase.from('solicitacoes').insert({
      user_id: user.id, // padrao-ok: bloqueado sob suporte logo acima
      imovel_ref: d.id || null,
      imovel_nome: d.nome || d.endereco || 'Imóvel sem nome',
      imovel_cidade: d.cidade || '',
      tipo: 'consulta',
      status: 'solicitado',
      notas_analista: `Laudo gerado. Desconto: ${d.valorAvaliacao > 0 ? ((1 - d.valorArrematacao / d.valorAvaliacao) * 100).toFixed(2) : '?'}%. Pedido de revisão pelo cliente.`,
    });
    setSolicitando(false);
    if (!error) {
      setSolicitado(true);
      showMsg('Solicitação enviada! Nossa equipe entrará em contato em breve.', 'success');
    } else {
      showMsg('Erro ao enviar solicitação. Tente novamente.', 'error');
    }
  };

  const descontoArremate = d.valorAvaliacao>0 ? ((1 - d.valorArrematacao/d.valorAvaliacao)*100) : 0;
  // A MAIORIA dos leilões NÃO divulga avaliação (só CEF/MEGA a têm; LJUD/GrupoLance/
  // Pestana/Biasi/Frazão/VIP/Sodré = 100% sem). Sem ela, o desconto vs avaliação sai 0%
  // e o relatório parece "sem oportunidade" — enganoso para o assinante. Ancoramos o
  // número PRINCIPAL no MERCADO (que a pesquisa sempre estima) quando não há avaliação.
  const descontoMercado = (d.valorMercado>0 && d.valorArrematacao>0) ? (1 - d.valorArrematacao/d.valorMercado)*100 : 0;
  const descontoPrincipal = descontoArremate > 0 ? descontoArremate : descontoMercado;
  const descontoPrincipalVsMercado = !(descontoArremate > 0) && descontoMercado > 0;

  // ÁREA SUSPEITA (provável TOTAL/terreno, não a privativa): a base do valor de mercado é a
  // área privativa. O gerador sinaliza via mercado.areaAlerta; como reforço, detectamos aqui
  // quando os comparáveis passam de 3× o R$/m² implícito na avaliação (ex.: 121 m² × R$10.980
  // = R$1,3M vs avaliação R$329k, que ~30 m² privativos explicariam). Nesse caso não exibimos a
  // base pm²×área inflada: pedimos a Área Privativa e usamos a avaliação como referência.
  // AUDITORIA FINAL DA GERAÇÃO (15/08). O servidor cruza os campos entre si antes de
  // liberar e devolve `result.auditoria`. `suprimido(campo)` diz se um indicador saiu
  // contraditório — nesse caso a tela mostra "—" em vez do número, e a ressalva explica.
  const auditoria = d?.result?.auditoria || mercado?.auditoria || null;
  const suprimido = (campo) => Array.isArray(auditoria?.suprimir) && auditoria.suprimir.includes(campo);
  const areaAlerta = mercado?.areaAlerta || null;
  // A MESMA condição do gerador (api/gerar-analise.js, `areaFonte !== 'matricula'`): quando a
  // matrícula já confirmou a área, o servidor deliberadamente NÃO levanta este alerta — uma
  // avaliação de leilão bem abaixo do mercado é normal (é o desconto do leilão), não indício de
  // área errada. Sem esta guarda, o "reforço" cliente reacendia o aviso já resolvido pelo
  // servidor: achado real 12/09, galpão de Feira de Santana — matrícula confirmou 2.500 m²,
  // mercado.areaAlerta saiu null, e mesmo assim a tela mostrava "área não confirmada".
  const areaConfirmadaPelaMatricula = mercado?.metodologia?.area?.fonte === 'matricula';
  // Terreno só é base quando o imóvel É terreno: R$/m² de casa × área do lote seria um valor inventado (23/12).
  const tipoPorTerreno = !d.tipo || /terreno|rural|gleba|fazenda|s[ií]tio|ch[aá]cara/i.test(String(d.tipo));
  const semAreaConstruida = faltaAreaParaValor({ mercado, tipo: d.tipo, areaM2: d.areaM2, valorMercado: d.valorMercado });
  const _aArea = Number(d.areaM2) || (tipoPorTerreno ? Number(d.areaTerrenoM2) : 0) || 0;
  const _aPm2 = Number(mercado?.precoMedioM2) || 0;
  const _aAvalM2 = Number(d.valorAvaliacao) > 0 && _aArea > 0 ? Number(d.valorAvaliacao) / _aArea : 0;
  // `avaliacaoDefasada` (04/11): o servidor concluiu que a área é sustentada pelo lote e a avaliação é que destoa.
  const areaSuspeita = !!areaAlerta || (!mercado?.avaliacaoDefasada && !areaConfirmadaPelaMatricula && _aAvalM2 > 0 && _aPm2 > 0 && _aPm2 > 3 * _aAvalM2);
  // A "área privativa implícita" (avaliação ÷ R$/m²) continua no `areaAlerta` do gerador
  // como sinal de diagnóstico, mas NÃO é mais exibida: número derivado impresso em m² é
  // lido como metragem do imóvel, e não é medida de lugar nenhum. Ver o aviso abaixo.

  return (
    <div style={{ maxWidth: 1280, margin:'0 auto', padding: isMobile ? '12px' : '20px', display:'flex', flexDirection:'column', gap:14 }}>

      {/* HEADER */}
      <div style={{ background:'#111111', borderRadius:16, padding:'18px 22px', display:'flex', alignItems:'center', justifyContent:'space-between', gap:12, flexWrap:'wrap' }}>
        <div>
          <div style={{ fontSize:11, color:'#64748b', fontWeight:700, textTransform:'uppercase', letterSpacing:1, marginBottom:4 }}>Análise de Viabilidade</div>
          <div style={{ fontSize:18, fontWeight:900, color:'white', lineHeight:1.2 }}>{d.nome||'Novo Imóvel'}</div>
          {d.cidade && <div style={{ fontSize:12, color:'#94a3b8', marginTop:3, display:'flex', alignItems:'center', gap:5 }}><MapPin size={11}/>{d.cidade}{d.estado?`, ${d.estado}`:''}</div>}
        </div>
        {/* Ações do topo. "Ver imóvel" leva à ficha completa (mais fotos, mapa,
            documentos e dados que podem ser úteis durante a análise). Salvar/PDF
            só aparecem quando já há algo gerado. */}
        <div style={{ display:'flex', gap:8, alignItems:'center', flexWrap:'wrap' }}>
          {imovelInicial?.id && (
            <button onClick={() => nav(`/imovel/${imovelInicial.id}`)} title="Abrir a ficha completa do imóvel"
              style={{ padding:'8px 14px', background:'transparent', color:'white', border:'1px solid #475569', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer', display:'flex', alignItems:'center', gap:6 }}>
              <Building2 size={14}/> Ver imóvel
            </button>
          )}
          {(relMercadoGerado || relDocumentalGerado) && (
            <>
              <button onClick={salvar} style={{ padding:'8px 16px', background:saved?'#10b981':'#0D63DB', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer', display:'flex', alignItems:'center', gap:6, transition:'background 0.2s' }}>
                {saved ? <><CheckCircle2 size={14}/> Salvo!</> : <><Save size={14}/> Salvar</>}
              </button>
              {podeExportarPDF && (
                <button onClick={imprimirPDF} style={{ padding:'8px 14px', background:'#f59e0b', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer', display:'flex', alignItems:'center', gap:6 }}>
                  <Printer size={14}/> PDF
                </button>
              )}
              {podeExportarTodos && (
                <button onClick={imprimirTodosPDF} title="Baixar os três relatórios num único PDF, na ordem" style={{ padding:'8px 14px', background:'#111111', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer', display:'flex', alignItems:'center', gap:6 }}>
                  <Printer size={14}/> Baixar os 3 (PDF)
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Contador de análises por role */}
      {!semLimite && (
        <div style={{ padding:'10px 16px', borderRadius:10, background: analisesBloqueado && !ehAmostra ? '#fee2e2' : role === 'explorador' ? '#eff6ff' : '#fef3c7', color: analisesBloqueado && !ehAmostra ? '#dc2626' : role === 'explorador' ? '#084BA6' : '#92400e', fontSize:12, fontWeight:700, display:'flex', alignItems:'center', justifyContent:'space-between', gap:12 }}>
          <span>{analisesBloqueado
            ? (ehAmostra
                ? '🔒 Os relatórios fazem parte do Investidor Pro.'
                : `🔒 Limite de ${limiteRole} análises mensais atingido.`)
            : (analisesUsadas >= limiteRole && analisesBonus <= 0 && temCredito)
              // Cota acabou, mas há CRÉDITO: o servidor gera e debita. Dizer isso é o que
              // faltava — quem recarregou precisa saber que pode usar, e que vai consumir saldo.
              ? (ehAmostra ? '💳 Seus relatórios usam o saldo de créditos.' : '💳 Cota do mês esgotada — as próximas análises usam seu saldo de créditos.')
            // COTA NÃO CARREGADA NÃO É COTA ZERO (09/09). `lerCotas` devolve null de propósito
            // quando a leitura falha ("nunca inventa"), e a tela transformava esse null em
            // "0/0" — que o dono leu, com razão, como "não tenho mais relatórios". É o vazio
            // entregue como resposta, no lugar mais caro possível: o contador que diz se a
            // pessoa ainda pode gerar. Sem número, diz que não sabe.
            : !cotaMercado
              ? '📊 Não conseguimos ler sua cota agora — recarregue a página. Gerar continua liberado; quem decide é o servidor.'
            : ehAmostra
              ? `📊 Relatórios para usar: ${Math.max(0, limiteRole - analisesUsadas) + analisesBonus}`
              : `📊 Análises este mês: ${analisesUsadas}/${limiteRole}`
          }</span>
          {analisesBloqueado && (
            role === 'explorador'
              // Amostra esgotada (25/10): o Pro é a ação PRINCIPAL; crédito avulso vira link secundário.
              ? <span style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:4 }}>
                  <button onClick={() => irCheckoutPro('analise_amostra_esgotada')} style={{ padding:'7px 14px', background:'#0D63DB', color:'white', border:'none', borderRadius:8, fontWeight:800, fontSize:12, cursor:'pointer', whiteSpace:'nowrap' }}>
                    Assinar Investidor Pro{precoPro ? ` · ${precoPro}` : ''}
                  </button>
                  <span style={{ fontSize:11, fontWeight:600, color:'#475569', textAlign:'right' }}>10 relatórios/mês{precoProNum ? ` (cerca de ${fmtPreco(precoProNum / 10)} cada)` : ''} + jurídico + leiloeiro</span>
                  <button onClick={() => { registrarEvento('lp_cta', { alvo: 'analise_exemplo' }); nav('/exemplo'); }} style={{ background:'none', border:'none', padding:0, color:'#0D63DB', fontSize:12, fontWeight:800, textDecoration:'underline', cursor:'pointer' }}>
                    Ver um relatório de exemplo
                  </button>
                  <button onClick={() => nav('/creditos')} style={{ background:'none', border:'none', padding:0, color:'#64748b', fontSize:11, fontWeight:600, textDecoration:'underline', cursor:'pointer' }}>
                    ou comprar créditos avulsos
                  </button>
                </span>
              : <button onClick={() => setUpgrade({ tipo:'cota', titulo:null })} style={{ padding:'6px 14px', background:'#dc2626', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer', whiteSpace:'nowrap' }}>
                  Fazer upgrade
                </button>
          )}
        </div>
      )}

      {msg.text && <div style={{ padding:'10px 16px', borderRadius:10, background:msg.type==='error'?'#fee2e2':'#d1fae5', color:msg.type==='error'?'#dc2626':'#065f46', fontSize:12, fontWeight:700 }}>{msg.text}</div>}

      {/* ENTREGA INCOMPLETA — parecer vazio (caso Marcelo). A tela fica HONESTA em vez de mostrar
          um relatório "pronto" sem texto e sem PDF. O auto-heal já disparou; isto explica e dá saída. */}
      {relMercadoIncompleto && (
        <div style={{ background:'#eef2ff', border:'1px solid #c7d2fe', borderRadius:12, padding:'12px 16px', display:'flex', gap:10, alignItems:'flex-start' }}>
          <Loader2 size={18} color="#4338ca" style={{ flexShrink:0, marginTop:1, animation:'spin 1s linear infinite' }} />
          <div style={{ fontSize:12.5, color:'#3730a3', lineHeight:1.5 }}>
            <strong>Relatório em finalização.</strong> A avaliação de mercado já saiu, mas a redação do
            parecer ainda está sendo concluída — {gerandoMercado ? 'estamos gerando agora' : 'o sistema termina isso automaticamente'} e
            costuma levar poucos minutos. O PDF fica disponível assim que o parecer ficar pronto.
            {!gerandoMercado && (
              <div style={{ marginTop:8 }}>
                <button onClick={() => gerarRelMercado(null, { refazer: true })}
                  style={{ padding:'6px 14px', background:'#4338ca', color:'white', border:'none', borderRadius:8, fontWeight:700, fontSize:12, cursor:'pointer' }}>
                  Gerar novamente (sem consumir cota)
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ALERTA BLOQUEANTE */}
      {riscosBloqueantes.length>0 && (
        <div style={{ background:'#fef2f2', border:'2px solid #dc2626', borderRadius:14, padding:'14px 18px', display:'flex', gap:12 }}>
          <ShieldAlert size={22} color="#dc2626" style={{flexShrink:0,marginTop:2}}/>
          <div>
            <div style={{ fontWeight:900, color:'#b91c1c', fontSize:14, marginBottom:6 }}>⚠ RISCO JURÍDICO BLOQUEANTE, OPERAÇÃO SUSPENSA</div>
            {riscosBloqueantes.map(r=><div key={r.id} style={{color:'#dc2626',fontSize:12,marginBottom:2}}>• {r.texto}</div>)}
          </div>
        </div>
      )}

      {/* DIVERGÊNCIA DE DOCUMENTAÇÃO (≠ risco jurídico): os documentos descrevem um imóvel
          DIFERENTE do informado p/ análise. Não reprova a operação — pede REGERAR com o dado certo. */}
      {Array.isArray(parecerDocumental?.divergenciasImovel) && parecerDocumental.divergenciasImovel.length>0 && (
        <div style={{ background:'#fffbeb', border:'2px solid #f59e0b', borderRadius:14, padding:'14px 18px', display:'flex', gap:12 }}>
          <FileText size={22} color="#d97706" style={{flexShrink:0,marginTop:2}}/>
          <div>
            <div style={{ fontWeight:900, color:'#92400e', fontSize:14, marginBottom:6 }}>⚠️ DIVERGÊNCIA DE DOCUMENTAÇÃO — não é risco jurídico</div>
            {parecerDocumental.divergenciasImovel.map((dv,i)=><div key={i} style={{color:'#92400e',fontSize:12,marginBottom:2}}>• {dv.descricao || dv.titulo}</div>)}
            <div style={{ fontSize:11.5, color:'#78350f', marginTop:6 }}>Os documentos descrevem um imóvel diferente do informado para análise (endereço/cidade/lote). A matrícula é a fonte de verdade — <strong>regere o relatório com os dados corretos</strong> (use “Corrigir e regerar” abaixo, quando aparecer).</div>
          </div>
        </div>
      )}

      {/* ===== 2 COLUNAS: barra lateral (status/ações) + central (etapas) ===== */}
      <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : '260px minmax(0, 1fr)', gap:16, alignItems:'start' }}>

        {/* ── BARRA LATERAL ── */}
        {!isMobile && (
        <aside style={{ position:'sticky', top:80, display:'flex', flexDirection:'column', gap:12 }}>

          {/* Opção de menu: inclusão manual (URL/arquivos). Ao ativar, o centro
              mostra a inclusão manual em cima e a geração de relatórios embaixo.
              Some quando a entrada já é 100% manual (não há o que alternar). */}
          {!semImovelBase && (
            <>
              <button onClick={() => setModoManual(m => !m)}
                style={{ display:'flex', alignItems:'center', gap:9, width:'100%', padding:'12px 14px', border:`1px solid ${modoManual?'#7c3aed':'#e2e8f0'}`, background: modoManual?'#faf5ff':'white', borderRadius:14, cursor:'pointer', fontSize:13, fontWeight:800, color: modoManual?'#7c3aed':'#334155', textAlign:'left' }}>
                <Building2 size={17} color={modoManual?'#7c3aed':'#94a3b8'}/>
                <span style={{ flex:1 }}>{modoManual ? 'Inclusão manual ativa' : 'Incluir URL / arquivos'}</span>
                <span style={{ width:34, height:18, borderRadius:20, background: modoManual?'#7c3aed':'#e2e8f0', position:'relative', flexShrink:0, transition:'background .15s' }}>
                  <span style={{ position:'absolute', top:2, left: modoManual?18:2, width:14, height:14, borderRadius:'50%', background:'white', transition:'left .15s' }}/>
                </span>
              </button>
              <div style={{ fontSize:11, color:'#94a3b8', lineHeight:1.5, padding:'0 4px', marginTop:-2 }}>
                Use quando o imóvel <strong>não veio da busca do BidPro</strong> ou quando <strong>algum documento não foi coletado</strong>: cole a <strong>URL do lote no site do leiloeiro</strong> (a IA busca os anexos) ou <strong>anexe os arquivos</strong> (edital, matrícula, regras) para a IA analisar.
              </div>
            </>
          )}

          {/* Documentos do leiloeiro — só plano pago (21/10). */}
          {verLeiloeiro && <div style={{ background:'white', border:'1px solid #e2e8f0', borderRadius:14, padding:14 }}>
            <div style={{ fontSize:11, fontWeight:800, color:'#94a3b8', textTransform:'uppercase', letterSpacing:1, marginBottom:10 }}>Documentos do leiloeiro</div>
            {erroDocsLeiloeiro && (
              <div style={{ fontSize:12.5, color:'#991b1b', background:'#fef2f2', border:'1px solid #fecaca', borderRadius:8, padding:'8px 11px', marginBottom:10, fontWeight:600 }}>
                Não foi possível carregar os documentos guardados deste imóvel — tente de novo (recarregue a página).
              </div>
            )}
            {(() => {
              const docMap = { edital:'Edital', matricula:'Matrícula', regras_venda:'Regra de venda online', laudo:'Laudo de Avaliação' };
              // Só os tópicos pertinentes à modalidade: venda direta/venda online têm
              // "regra de venda online" (não edital de leilão) — mesmo PDF padrão da Caixa
              // para as duas; leilão judicial/extrajudicial tem edital. Matrícula vale em todos.
              const isVendaDireta = /^venda_(direta|online)$/.test(imovelInicial?.modalidade || '');
              // Anexos capturados pelo scraper/on-demand (imoveis_leilao.anexos) —
              // fonte do Laudo de Avaliação e demais docs além do que o usuário subiu.
              // Prefere o que foi RELIDO do banco; cai na foto da navegação só enquanto a
              // releitura não voltou (ou quando o id não é do acervo).
              const anexosScrape = Array.isArray(anexosLote) ? anexosLote
                : (Array.isArray(imovelInicial?.anexos) ? imovelInicial.anexos : []);
              // 22/12 (dono): matrícula ATUALIZADA pedida pela ONR (visualização ou certidão de inteiro teor) tem linha
              // própria, com a data — não se mistura com a matrícula do leiloeiro (na CEF esta vence sempre).
              const ehDaOnr = (x) => /^(matricula_onr_|certidao_inteiro_teor_matricula_)/i.test(String(x?.nome || ''));
              const docsOnr = docsLeiloeiro.filter(ehDaOnr).sort((a, b) => String(b.criado_em || '').localeCompare(String(a.criado_em || '')));
              const acharAnexo = (t) => docsLeiloeiro.find(x => x.tipo === t && !ehDaOnr(x)) || anexosScrape.find(x => x.tipo === t);
              const temLaudo = !!acharAnexo('laudo');
              const base = isVendaDireta ? ['regras_venda','matricula'] : ['edital','matricula'];
              // Laudo de avaliação entra quando existe (traz o valor oficial — pesa no mercadológico).
              const topicos = temLaudo ? [...base, 'laudo'] : base;
              // Links válidos: matricula.asp e detalhe-imovel.asp são páginas do
              // portal (dão 404 / não são arquivo) — não viram link de documento.
              const ehArquivo = (v) => /^https?:\/\//i.test(v||'') && !/matricula\.asp|detalhe-imovel\.asp/i.test(v);
              // DOCUMENTO de verdade = ARQUIVO (PDF ou objeto no nosso Storage). Uma PÁGINA
              // (link_edital = página do lote na maioria dos leiloeiros; link_matricula = página)
              // NÃO é doc — se cair aqui, o item vira "via página do leiloeiro" (honesto), não
              // finge ser a matrícula/edital. `ehDocArquivo` vem de src/utils/documento.js: era
              // copiado aqui e na tela do imóvel, e a busca — sem cópia — prometia o que não tinha.
              // Matrícula CEF: PDF estático em /editais/matricula/<UF>/<num>.pdf.
              const matriculaCef = caixaMatriculaUrl({ fonte: imovelInicial?.fonte, estado: imovelInicial?.estado, fonteId: imovelInicial?.fonteId });
              // Fallback "nunca sem documento": se o ARQUIVO não foi coletado, o
              // documento cai na PÁGINA do lote no leiloeiro (onde ele está).
              const paginaLeiloeiro = [imovelInicial?.urlLote, imovelInicial?.linkEdital, imovelInicial?.linkLeilao, imovelInicial?.url]
                .find(u => /^https?:\/\//i.test(u || '')) || null;
              const docsView = topicos.map(t => {
                const a = acharAnexo(t);
                const anexoUrl = (a?.url && /^https?:\/\//.test(a.url)) ? a.url : null;
                let fileUrl;
                if (t === 'matricula') {
                  // Prefere o PDF estático da Caixa (limpo, abre igual à tela do
                  // imóvel) ao anexo capturado — que às vezes é um "print" de
                  // visualizador, com baixa legibilidade. Anexo só como fallback.
                  fileUrl = matriculaCef || anexoUrl || (ehDocArquivo(imovelInicial?.linkMatricula) ? imovelInicial.linkMatricula : null);
                } else if (t === 'regras_venda') {
                  // "Regras da Venda Online": PDF padrão da Caixa (o link azul do
                  // portal). É o ARQUIVO de regras de fato — preferido ao anexo.
                  fileUrl = (isVendaDireta && caixaRegrasVendaUrl({ fonte: imovelInicial?.fonte }))
                    || anexoUrl || (ehDocArquivo(imovelInicial?.linkRegrasVenda) ? imovelInicial.linkRegrasVenda : null);
                } else if (t === 'laudo') {
                  // Laudo de avaliação: só existe como anexo capturado (sem coluna
                  // dedicada). Não cai na página do lote — se não há arquivo, não mostra.
                  fileUrl = anexoUrl;
                } else {
                  // Guard: link_edital só vira "Edital" se for ARQUIVO (PDF/Storage) E não for a
                  // matrícula (CEF grava link_edital = matrícula). A maioria dos leiloeiros grava
                  // link_edital = página do lote → não é arquivo → cai p/ o anexo (edital-PDF real)
                  // ou p/ a página do leiloeiro. Nunca finge ser edital, nem abre a matrícula.
                  const editalArq = (ehDocArquivo(imovelInicial?.linkEdital) && imovelInicial.linkEdital !== matriculaCef) ? imovelInicial.linkEdital : null;
                  fileUrl = anexoUrl || editalArq;
                }
                // Edital/regra/matrícula sempre com destino: arquivo, senão a página do leiloeiro.
                const url = fileUrl || paginaLeiloeiro;
                // anexoId p/ RE-ASSINAR no clique: só quando a URL escolhida É a do nosso anexo
                // (imovel_anexos) — as signed URLs do bucket `documentos` EXPIRAM e a URL gravada
                // passa a dar erro ao abrir; re-assinamos na hora via /api/anexo-url.
                const anexoId = (fileUrl && fileUrl === anexoUrl && a?.id) ? a.id : null;
                return { t, label: docMap[t], url, fileUrl, anexoId, viaPagina: !fileUrl && !!paginaLeiloeiro };
              });
              // CONTRAMEDIDA (docs capturados que não classificaram): alguns leiloeiros
              // servem edital/matrícula por URLs OPACAS (hash, sem "edital"/"matric" no
              // nome — ex.: SUPERBID s.superbid.net/attachment/...pdf). O capturador
              // salva como tipo 'outro'. Antes esses PDFs ficavam ESCONDIDOS. Aqui
              // listamos TODO PDF capturado que ainda não apareceu, com rótulo LIMPO
              // (nunca a URL crua) — nada fica atrás de um link do site.
              // Dedup por ARQUIVO (chave canônica): o mesmo edital com querystring volátil
              // (?v=/assinatura regenerada a cada scrape) aparecia como 7 linhas "Edital".
              const kDoc = (u) => chaveDocCanonica(u) || u;
              // Além da URL que a tela ESCOLHEU mostrar (docsView.fileUrl — às vezes uma cópia
              // nossa, com URL própria), inclui as URLs BRUTAS de link_edital/link_matricula.
              // Achado real (LJUD): o scraper grava o mesmo PDF duas vezes — uma vez no campo
              // dedicado, outra dentro de `anexos[]` com tipo genérico 'anexo' (sem classificar).
              // Sem isto, o dedup só pega o duplicado quando a URL exibida É a bruta; quando o
              // servidor copiou o arquivo pro nosso Storage (URL diferente), o mesmo edital/
              // matrícula reaparecia como "Documento do lote" — o cliente via o MESMO PDF 2x.
              const urlsMostradas = new Set([
                ...docsView.map(d => d.fileUrl).filter(Boolean).map(kDoc),
                kDoc(imovelInicial?.linkEdital),
                kDoc(imovelInicial?.linkMatricula),
              ].filter(Boolean));
              // Rótulo humano: só usa o "nome" se for texto de verdade (não URL, path
              // ou nome de arquivo tipo "1727787880704.pdf"); senão, rótulo genérico.
              // Dedução de tipo SÓ para detectar duplicidade na lista (ver o uso abaixo).
              const tipoPeloNome = (n) => {
                const t = String(n || '').toLowerCase();
                if (/matr[íi]cula/.test(t)) return 'matricula';
                if (/laudo/.test(t)) return 'laudo';
                if (/edital/.test(t)) return 'edital';
                if (/regras/.test(t)) return 'regras_venda';
                return null;
              };
              const nomeLimpo = (n) => {
                const s = (n || '').trim();
                if (!s || /https?:|\/|\.pdf$|^\d[\d._-]*$/i.test(s) || !/[a-zà-ú]{3}/i.test(s)) return null;
                return s.slice(0, 48);
              };
              const todosAnexos = [...docsLeiloeiro, ...anexosScrape];
              const extras = [];
              const vistos = new Set();
              // Rótulos distintos p/ docs DIFERENTES do mesmo tipo (legítimo: edital 1ª/2ª
              // praça, retificação): "Edital", "Edital (2)"… — nunca N linhas idênticas.
              const porRotulo = {};
              for (const d of docsView) if (d.fileUrl && d.label) porRotulo[d.label] = 1;
              for (const a of todosAnexos) {
                const u = (a?.url && /^https?:\/\//.test(a.url)) ? a.url : null;
                if (!u) continue;
                if (ehDaOnr(a)) continue; // tem linha própria ("Matrícula atualizada"), abaixo
                const k = kDoc(u);
                if (urlsMostradas.has(k) || vistos.has(k)) continue;
                // já contemplado pelos tópicos padrão? (evita duplicar laudo/edital/etc.)
                //
                // O `a.tipo` NÃO BASTA (09/09): os anexos que vêm do portal do leiloeiro chegam
                // SEM tipo, então este guarda nunca disparava para eles — e o mesmo documento
                // aparecia duas vezes, uma da nossa cópia guardada (imovel_anexos, "Matrícula") e
                // outra do anexo do portal ("MATRÍCULA"). Aqui o tipo é deduzido do NOME quando
                // ele não vier, só para decidir DUPLICIDADE — a classificação de verdade continua
                // no servidor (api/_doc-scan.js).
                const tipoDup = a.tipo || tipoPeloNome(a.nome);
                if (topicos.includes(tipoDup) && docsView.find(d => d.t === tipoDup)?.fileUrl) continue;
                vistos.add(k);
                // 06/12: rótulo pelo tipo deduzido do nome também para 'outro' ("Matr_cula_ap.pdf" → "Matrícula").
                const rot = docMap[tipoDup] || docMap[tipoDoAnexo(a)] || nomeLimpo(a.nome) || `Documento do lote${extras.length ? ' ' + (extras.length + 1) : ''}`;
                porRotulo[rot] = (porRotulo[rot] || 0) + 1;
                const label = porRotulo[rot] > 1 ? `${rot} (${porRotulo[rot]})` : rot;
                extras.push({ t: `extra_${extras.length}`, label, url: u, fileUrl: u, anexoId: a?.id || null });
              }
              // Quando HÁ PDFs capturados sem classificação (extras), o "no site" por
              // tópico vira enganoso: aparece "Matrícula → abre o site" AO LADO do PDF
              // real. Nesses casos escondemos o fallback por tópico e oferecemos UM
              // link único ao leiloeiro (para o que faltou, ex.: edital não coletado).
              const temExtras = extras.length > 0;
              const principais = docsView.filter(d => d.fileUrl || !temExtras);
              const fmtDia = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') : '');
              const onrView = docsOnr.filter(a => a?.url && /^https?:\/\//.test(a.url)).map((a, i) => ({
                t: `onr_${i}`, url: a.url, fileUrl: a.url, anexoId: a.id,
                label: `${/^certidao_inteiro_teor/i.test(a.nome) ? 'Certidão de inteiro teor (ONR)' : 'Matrícula atualizada (ONR)'}${fmtDia(a.data_documento || a.criado_em) ? ` · ${fmtDia(a.data_documento || a.criado_em)}` : ''}`,
                // Visualização sem cópia em PDF: o link é o visualizador da ONR, que vale 24 h depois de aberto.
                nota: /^matricula_onr_/i.test(a.nome) && !/\.pdf$/i.test(a.nome) ? 'link da ONR · 24 h' : null,
              }));
              const docsFinal = [...principais, ...onrView, ...extras];
              const algum = docsFinal.some(x => x.url);
              // Faltou algum doc padrão (sem arquivo) e temos página do leiloeiro?
              const faltando = docsView.some(d => !d.fileUrl);
              return (
                <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                  {docsFinal.map(it => it.url ? (
                    <a key={it.t} href={hrefDoc(it.url)} target="_blank" rel="noreferrer"
                      onClick={it.anexoId ? (e) => abrirAnexo(e, it.anexoId, it.url) : undefined}
                      style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 10px', borderRadius:8, textDecoration:'none', fontSize:13, fontWeight:600, color:'#0D63DB', minWidth:0 }}
                      onMouseEnter={e=>e.currentTarget.style.background='#f8fafc'} onMouseLeave={e=>e.currentTarget.style.background='none'}>
                      <FileText size={14} style={{ flexShrink:0 }}/>
                      <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{it.label}</span>
                      {/* "no site" era lido como "existe no site" — e o link só abre a PÁGINA do lote (05/10). */}
                      {it.nota && <span title="O visualizador da ONR vale 24 h depois de aberto; depois, peça de novo pela aba de matrícula" style={{ fontSize:10, color:'#7c3aed', fontWeight:700, flexShrink:0 }}>{it.nota}</span>}
                      {it.viaPagina && <span title="Não temos o arquivo — o link abre a página do lote no leiloeiro" style={{ fontSize:10, color:'#b45309', fontWeight:700, flexShrink:0 }}>não capturado · ver site</span>}
                      <ExternalLink size={11} style={{ marginLeft:'auto', flexShrink:0 }}/>
                    </a>
                  ) : (
                    <div key={it.t} style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 10px', fontSize:13, fontWeight:600, color:'#94a3b8' }}>
                      <FileText size={14} style={{ flexShrink:0 }}/> <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{it.label}</span> <span style={{ marginLeft:'auto', fontSize:10, fontWeight:700, flexShrink:0 }}>anexe acima ↑</span>
                    </div>
                  ))}
                  {/* Link único ao leiloeiro quando escondemos os "no site" por tópico */}
                  {temExtras && faltando && paginaLeiloeiro && (
                    <a href={paginaLeiloeiro} target="_blank" rel="noreferrer"
                      style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 10px', borderRadius:8, textDecoration:'none', fontSize:12, fontWeight:600, color:'#64748b' }}
                      onMouseEnter={e=>e.currentTarget.style.background='#f8fafc'} onMouseLeave={e=>e.currentTarget.style.background='none'}>
                      <ExternalLink size={13} style={{ flexShrink:0 }}/> Ver outros documentos no site do leiloeiro
                    </a>
                  )}
                  {!algum && <div style={{ fontSize:11, color:'#94a3b8', marginTop:4, lineHeight:1.4 }}>Sem anexos do leiloeiro para este imóvel.</div>}
                </div>
              );
            })()}
          </div>}

          {/* Relatórios gerados */}
          <div style={{ background:'white', border:'1px solid #e2e8f0', borderRadius:14, padding:14 }}>
            <div style={{ fontSize:11, fontWeight:800, color:'#94a3b8', textTransform:'uppercase', letterSpacing:1, marginBottom:10 }}>Relatórios</div>
            <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
              {[
                { k:'mercado', label:'Mercadológico + Viabilidade', ok: relMercadoGerado && !relMercadoIncompleto, busy: gerandoMercado || relMercadoIncompleto },
                { k:'documental', label:'Documental + Processo', ok: relDocumentalGerado, busy: gerandoDocumental || relDocumentalPreparando },
                // `laudoVisivel` = já existe um laudo deste imóvel. Quem nunca gerou não vê a
                // linha; quem gerou continua abrindo o dele.
                ...(laudoVisivel ? [{ k:'laudo', label:'Laudo de Viabilidade', ok: relLaudoGerado, busy: gerandoLaudo }] : []),
              ].map(it => {
                // Clicável quando pronto OU em andamento (para abrir e ver o status).
                const clicavel = it.ok || it.busy;
                return (
                <button key={it.k} disabled={!clicavel} onClick={() => { if (clicavel) setRelSel(it.k); }}
                  title={clicavel ? '' : 'Gere o relatório no centro para abrir aqui'}
                  style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 10px', border:'none', background: relSel===it.k ? '#eff6ff' : 'none', borderRadius:8, cursor: clicavel?'pointer':'default', textAlign:'left', fontSize:13, fontWeight:600, color: it.ok ? '#334155' : it.busy ? '#b45309' : '#cbd5e1' }}
                  onMouseEnter={e=>{ if(clicavel && relSel!==it.k) e.currentTarget.style.background='#f8fafc'; }} onMouseLeave={e=>{ if(relSel!==it.k) e.currentTarget.style.background='none'; }}>
                  <span style={{ width:18, height:18, borderRadius:'50%', flexShrink:0, display:'flex', alignItems:'center', justifyContent:'center', fontSize:11, fontWeight:800, background: it.ok ? '#dcfce7' : it.busy ? '#fef3c7' : '#f1f5f9', color: it.ok ? '#15803d' : it.busy ? '#b45309' : '#cbd5e1' }}>{it.ok ? '✓' : it.busy ? <Loader2 size={11} style={{ animation:'spin 1s linear infinite' }}/> : '·'}</span>
                  {it.label}
                </button>
                );
              })}
            </div>
          </div>

          {/* Reunião com analista → acompanhamento (fluxo real no Caso: agenda o
              horário, o analista dá o parecer e só então libera o jurídico). */}
          <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
            <button onClick={irParaAcompanhamento} disabled={!relatoriosConcluidos}
              title={!relatoriosConcluidos ? 'Gere os três relatórios para liberar' : ''}
              style={{ width:'100%', padding:'11px', background: !relatoriosConcluidos ? '#e2e8f0' : '#0D63DB', color: !relatoriosConcluidos ? '#94a3b8' : 'white', border:'none', borderRadius:12, fontWeight:700, fontSize:13, cursor: !relatoriosConcluidos ? 'default' : 'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:7 }}>
              <Calendar size={15}/> Agendar reunião com analista
            </button>
            <div style={{ fontSize:10, color:'#94a3b8', textAlign:'center', lineHeight:1.4 }}>
              {!relatoriosConcluidos
                ? 'Disponível após gerar o Mercadológico e a Análise Documental.'
                : 'Você escolhe o horário; após a reunião o analista dá o parecer e libera o jurídico.'}
            </div>
            {/* E-MAIL AO JURÍDICO / LEILOEIRO PELA ANÁLISE (06/10, pedido do dono). O MESMO componente do caso e da ficha
                do lote: abre a mensagem para REVISAR e EDITAR (destinatários, texto, relatórios anexados) e só envia ao
                confirmar. Só com o lote na base (os anexos guardados são os do imóvel). */}
            {['admin', 'analista'].includes(role) && !ehIdManual(analiseImovelId) && (
              <EnviarEmailCasoLote imovelId={analiseImovelId} imovel={imovelInicial} cardStyle={{ background:'white', border:'1px solid #e2e8f0', borderRadius:12, padding:'12px 14px' }} />
            )}
          </div>
        </aside>
        )}

        {/* ── CENTRAL (relatórios) ── */}
        <div style={{ display:'flex', flexDirection:'column', gap:14, minWidth:0 }}>

          {/* Barra de voltar (quando um relatório está aberto no centro) */}
          {relSel !== null && (
            <div style={{ position:'sticky', top:0, zIndex:20, display:'flex', alignItems:'center', justifyContent:'space-between', gap:10, background:'#f8fafc', padding:'10px 0', marginBottom:2 }}>
              <button onClick={() => setRelSel(null)} style={{ display:'flex', alignItems:'center', gap:6, background:'white', border:'1px solid #cbd5e1', borderRadius:10, padding:'9px 15px', fontSize:13, fontWeight:800, color:'#0D63DB', cursor:'pointer', boxShadow:'0 1px 4px rgba(0,0,0,0.1)' }}>← Voltar / gerar outro relatório</button>
              {podeExportarPDF && <button onClick={imprimirPDF} style={{ display:'flex', alignItems:'center', gap:6, background:'#0D63DB', border:'none', borderRadius:10, padding:'9px 15px', fontSize:13, fontWeight:700, color:'white', cursor:'pointer' }}><Printer size={14}/> PDF</button>}
            </div>
          )}

          {/* LAUNCHER, inclusão manual (topo, quando ativa) + botões de gerar */}
          {relSel === null && (
          <>
            {/* Opção de menu no mobile (a barra lateral fica oculta em telas pequenas) */}
            {isMobile && !semImovelBase && (
              <>
                <button onClick={() => setModoManual(m => !m)}
                  style={{ display:'flex', alignItems:'center', gap:9, width:'100%', padding:'12px 14px', border:`1px solid ${modoManual?'#7c3aed':'#e2e8f0'}`, background: modoManual?'#faf5ff':'white', borderRadius:14, cursor:'pointer', fontSize:13, fontWeight:800, color: modoManual?'#7c3aed':'#334155', textAlign:'left' }}>
                  <Building2 size={17} color={modoManual?'#7c3aed':'#94a3b8'}/>
                  <span style={{ flex:1 }}>{modoManual ? 'Inclusão manual ativa' : 'Incluir URL / arquivos'}</span>
                  <span style={{ width:34, height:18, borderRadius:20, background: modoManual?'#7c3aed':'#e2e8f0', position:'relative', flexShrink:0 }}>
                    <span style={{ position:'absolute', top:2, left: modoManual?18:2, width:14, height:14, borderRadius:'50%', background:'white' }}/>
                  </span>
                </button>
                <div style={{ fontSize:11, color:'#94a3b8', lineHeight:1.5, padding:'0 4px', marginTop:-2 }}>
                  Use quando o imóvel <strong>não veio da busca do BidPro</strong> ou quando <strong>algum documento não foi coletado</strong>: cole a <strong>URL do lote no site do leiloeiro</strong> (a IA busca os anexos) ou <strong>anexe os arquivos</strong> para a IA analisar.
                </div>
              </>
            )}

            {/* ── Inclusão manual / imóvel de outro leiloeiro (URL + anexos) ──
                Sobe pro topo do centro quando o modo manual está ativo. NÃO aparece quando o
                relatório documental JÁ foi gerado (ex.: arremate atribuído manualmente) — aí o
                imóvel já está na base e "incluir imóvel de outro leiloeiro" só confunde. */}
            {modoManual && !relDocumentalGerado && (
              <div style={{ border:'1px dashed #c4b5fd', background:'#faf5ff', borderRadius:16, padding: isMobile?'16px 18px':'20px 22px' }}>
                <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:6 }}>
                  <Building2 size={17} color="#7c3aed"/>
                  <div style={{ fontSize:15, fontWeight:900, color:'#111' }}>{semImovelBase ? 'Incluir lote manualmente' : 'Imóvel de outro leiloeiro'}</div>
                </div>
                <div style={{ fontSize:12, color:'#64748b', lineHeight:1.6, marginBottom:12 }}>
                  Cole o <strong>link do lote</strong> e/ou anexe o <strong>edital e a matrícula</strong> (pode anexar vários arquivos) de um imóvel que não está na nossa base. A IA extrai os dados (endereço, valores, área, leiloeiro, riscos) e libera os relatórios abaixo. <strong>É uma análise fora da base</strong>, os dados dependem do que você fornecer (sem a curadoria BidPro). Nossa equipe é avisada para avaliar integrar este leiloeiro.
                </div>
{/* Documentos da inclusão manual (05/10): vários, cada um com o seu tipo — o texto integral de cada
                    um vai à análise documental. Continua disponível depois de liberar, para completar. */}
                {docsManuais.length > 0 && (
                  <div style={{ display:'flex', flexDirection:'column', gap:6, marginBottom:10 }}>
                    {docsManuais.map(dm => (
                      <div key={dm.id} style={{ display:'flex', alignItems:'center', gap:8, padding:'8px 10px', background:'white', border:'1px solid #ede9fe', borderRadius:9, fontSize:12.5 }}>
                        {dm.lendo ? <Loader2 size={14} color="#7c3aed" style={{ animation:'spin 1s linear infinite', flexShrink:0 }}/> : <FileText size={14} color={dm.aviso ? '#b45309' : '#7c3aed'} style={{ flexShrink:0 }}/>}
                        <div style={{ flex:1, minWidth:0 }}>
                          <div style={{ fontWeight:700, color:'#111', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{dm.nome}</div>
                          <div style={{ fontSize:11, color: dm.aviso ? '#b45309' : '#64748b' }}>{dm.lendo ? 'Lendo com a IA…' : (dm.aviso || (dm.texto ? 'lido — texto integral vai para a análise documental' : 'lido'))}</div>
                        </div>
                        <select value={dm.tipo} onChange={e => mudarTipoDocManual(dm.id, e.target.value)} disabled={dm.lendo} title="Tipo do documento"
                          style={{ padding:'5px 6px', border:'1px solid #ddd6fe', borderRadius:7, fontSize:12, color:'#4c1d95', background:'#faf5ff', flexShrink:0 }}>
                          <option value="edital">Edital</option>
                          <option value="matricula">Matrícula</option>
                          <option value="outro">Outro documento</option>
                        </select>
                        <button onClick={() => removerDocManual(dm.id)} disabled={dm.lendo} title="Remover"
                          style={{ background:'none', border:'none', color:'#94a3b8', cursor: dm.lendo ? 'default' : 'pointer', fontSize:16, lineHeight:1, padding:'0 2px', flexShrink:0 }}>×</button>
                      </div>
                    ))}
                    {!docsManuais.some(x => x.tipo === 'matricula') && !docsManuais.some(x => x.lendo) && (
                      <div style={{ fontSize:11.5, color:'#b45309' }}>Falta a <strong>matrícula</strong> — sem ela a análise documental fica incompleta (ônus, proprietários, averbações).</div>
                    )}
                    {!docsManuais.some(x => x.tipo === 'edital') && !docsManuais.some(x => x.lendo) && (
                      <div style={{ fontSize:11.5, color:'#b45309' }}>Falta o <strong>edital</strong> — sem ele não há regras do leilão (praças, débitos, comissão).</div>
                    )}
                  </div>
                )}
                {externoNotificado ? (
                  <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                    <div style={{ display:'flex', alignItems:'center', gap:8, padding:'10px 14px', background:'#ecfdf5', border:'1px solid #a7f3d0', borderRadius:10, fontSize:12, fontWeight:700, color:'#065f46' }}>
                      <CheckCircle2 size={15}/> Análise liberada, gere os relatórios abaixo. Equipe avisada.
                    </div>
                    <div style={{ display:'flex' }}>
                      <label style={{ display:'flex', alignItems:'center', gap:7, padding:'9px 14px', border:'2px dashed #ddd6fe', borderRadius:10, color:'#7c3aed', fontSize:12, fontWeight:700, cursor: docsManuais.some(x => x.lendo) ? 'wait' : 'pointer', background:'white' }}>
                        <UploadCloud size={15}/> {docsManuais.length ? 'Anexar mais documentos' : 'Anexar edital e matrícula (pode selecionar vários)'}
                        <input type="file" multiple accept={ACEITA_DOCUMENTO} onChange={e => { anexarDocsManuais(e.target.files); e.target.value = ''; }} style={{display:'none'}}/>
                      </label>
                    </div>
                  </div>
                ) : (
                  <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                    <input value={externoLink} onChange={e=>setExternoLink(e.target.value)} placeholder="Link do lote / página do leiloeiro (https://...)"
                      style={{ width:'100%', padding:'10px 12px', border:'1px solid #ddd6fe', borderRadius:9, fontSize:13, color:'#111', boxSizing:'border-box' }}
                      onKeyDown={e=>{ if(e.key==='Enter' && !externoEnviando) analisarLeiloeiroExterno(); }}/>
                    <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
<label style={{ display:'flex', alignItems:'center', gap:7, padding:'9px 14px', border:'2px dashed #ddd6fe', borderRadius:10, color:'#7c3aed', fontSize:12, fontWeight:700, cursor: docsManuais.some(x => x.lendo) ? 'wait' : 'pointer', background:'white' }}>
                        <UploadCloud size={15}/> {docsManuais.length ? 'Anexar mais documentos' : 'Anexar edital e matrícula (pode selecionar vários)'}
                        <input type="file" multiple accept={ACEITA_DOCUMENTO} onChange={e => { anexarDocsManuais(e.target.files); e.target.value = ''; }} style={{display:'none'}}/>
                      </label>
                      <button onClick={analisarLeiloeiroExterno} disabled={externoEnviando || analisesBloqueado || docsManuais.some(x => x.lendo)}
                        style={{ flex:1, minWidth:180, padding:'10px 16px', background:(externoEnviando||analisesBloqueado)?'#cbd5e1':'#7c3aed', color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor:(externoEnviando||analisesBloqueado)?'default':'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:7 }}>
                        {externoEnviando ? <><Loader2 size={15} style={{animation:'spin 1s linear infinite'}}/> Liberando...</> : analisesBloqueado ? <><Lock size={14}/> {ehAmostra ? 'Disponível no Investidor Pro' : 'Limite atingido'}</> : <><Sparkles size={15}/> Liberar análise deste imóvel</>}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div style={{ background:'white', border:'1px solid #e2e8f0', borderRadius:16, padding: isMobile?'18px':'26px' }}>
              <div style={{ fontSize:16, fontWeight:900, color:'#111', marginBottom:4 }}>Gerar relatórios de análise</div>
              <div style={{ fontSize:13, color:'#64748b', marginBottom:18, lineHeight:1.6 }}>A IA usa automaticamente os dados e documentos deste imóvel. Gere cada relatório, eles vão para a barra lateral e abrem aqui. Com os dois prontos, libera a reunião com o analista.</div>
              {/* Se a leitura dos relatórios deste imóvel FALHOU, os três cards abaixo aparecem
                  como "não gerado" — e gerar de novo custaria IA sobre algo que talvez exista.
                  Avisar é obrigatório: aqui, "não achei" e "não consegui ler" se parecem. */}
              {semDadosDoImovel && !aindaCarregandoImovel && (
                <div style={{ background:'#fef2f2', border:'1px solid #fecaca', borderRadius:12, padding:'12px 14px', marginBottom:16, fontSize:12.5, color:'#b91c1c', lineHeight:1.6 }}>
                  {ehIdManual(analiseImovelId) ? (<>
                  <strong>Os documentos não trouxeram o endereço nem a cidade do imóvel.</strong> O relatório
                  mercadológico precisa de um dos dois para avaliar o mercado — preencha a cidade e o endereço
                  em <strong>Dados do imóvel</strong> (ou anexe a matrícula legível). <strong>Nenhuma cota foi consumida</strong>.
                  </>) : (<>
                  <strong>Não conseguimos carregar os dados deste imóvel nesta tela.</strong> O relatório
                  mercadológico precisa do endereço ou da cidade para avaliar o mercado, então ele fica
                  indisponível até os dados chegarem — <strong>nenhuma cota foi consumida</strong>.
                  {' '}<button onClick={() => window.location.reload()} style={{ background:'none', border:'none', padding:0, color:'#b91c1c', fontWeight:800, textDecoration:'underline', cursor:'pointer', font:'inherit' }}>Recarregar a página</button>
                  {' '}costuma resolver; se voltar a acontecer, abra o imóvel pela busca de novo.
                  </>)}
                </div>
              )}
              {falhouCarregar && (
                <div style={{ background:'#fef2f2', border:'1px solid #fecaca', borderRadius:12, padding:'12px 14px', marginBottom:16, fontSize:12.5, color:'#b91c1c', lineHeight:1.6 }}>
                  <strong>Não foi possível verificar os relatórios já gerados deste imóvel.</strong> Recarregue a página antes de gerar de novo — se algum já existir, gerar outra vez só reprocessa o que você já tem.
                </div>
              )}
              {loteEncerrado.encerrado && (
                <div style={{ background:'#fff7ed', border:'1px solid #fed7aa', borderRadius:12, padding:'12px 14px', marginBottom:16, fontSize:12.5, color:'#9a3412', lineHeight:1.6 }}>
                  <strong>Leilão encerrado{loteEncerrado.ultimaData ? ` em ${dataBR(loteEncerrado.ultimaData)}` : ''}.</strong> Como não é mais possível dar lance, novos relatórios não são gerados para este lote — e nenhuma cota é consumida. Relatórios já gerados continuam disponíveis para consulta.
                </div>
              )}
              {propostaPosLeilao && (
                <div style={{ background:'#f3e8ff', border:'1px solid #ddd6fe', borderRadius:12, padding:'12px 14px', marginBottom:16, fontSize:12.5, color:'#5b21b6', lineHeight:1.6 }}>
                  <strong>Leilão encerrado{loteEncerradoReal.ultimaData ? ` em ${dataBR(loteEncerradoReal.ultimaData)}` : ''} sem lance registrado.</strong> Liberado para a equipe gerar os relatórios e compor a proposta de compra direta ao leiloeiro.
                </div>
              )}
              {avisoManualLote && (
                <div style={{ background:'#fffbeb', border:'1px solid #fde68a', borderRadius:12, padding:'12px 14px', marginBottom:16, fontSize:12.5, color:'#92400e', lineHeight:1.6 }}>
                  <strong>⏸️ Atenção:</strong> {avisoManualLote}
                </div>
              )}
              {documentosChegaram && !faltaMatMercado && !(relMercadoGerado && relDocumentalGerado) && (
                <div style={{ background:'#f0fdf4', border:'1px solid #bbf7d0', borderRadius:12, padding:'12px 14px', marginBottom:16, fontSize:12.5, color:'#166534', lineHeight:1.6 }}>
                  <strong>📎 Os documentos chegaram!</strong> Os documentos que faltavam neste lote já foram fornecidos pelo leiloeiro{documentosChegaram ? ` (${new Date(documentosChegaram).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })})` : ''} e estão anexados. Você já pode gerar o relatório.
                </div>
              )}
              {variosImoveis > 1 && (
                <div style={{ marginBottom:16, padding:'14px 16px', borderRadius:12, background:'#fffbeb', border:'1px solid #fde68a', color:'#92400e', fontSize:13.5, lineHeight:1.6 }}>
                  <strong>Este lote vende {variosImoveis} imóveis num lance só.</strong> O relatório mercadológico avalia um imóvel por vez:
                  comparar só um deles com o lance do conjunto daria um resultado errado. Nada foi cobrado.{' '}
                  <a href="#/chamados" style={{ color:'#92400e', fontWeight:800 }}>Fale com a equipe</a> para a análise do conjunto.
                </div>
              )}
              {faltaMatMercado && (
                <div style={{ marginBottom:16 }}>
                  <DocsFaltantesCard faltando={['matricula']} titulo="O relatório mercadológico precisa da matrícula"
                    motivo={faltaMatMercado.motivo} paginaLeiloeiro={faltaMatMercado.paginaLeiloeiro}
                    onGerar={() => gerarRelMercado()} />
                </div>
              )}
              <div style={{ display:'grid', gridTemplateColumns: isMobile?'minmax(0, 1fr)':'minmax(0, 1fr) minmax(0, 1fr)', gap:14 }}>
                {[
                  { k:'mercado', cor:'#0d9488', bg:'#f0fdfa', Icon:BarChart3, titulo:'Mercadológico + Viabilidade Financeira', desc:'Avaliação de mercado (níveis 1 e 2), estrutura de custos, cenários, ROI/ROE e teto de lance.', ok:relMercadoGerado && !relMercadoIncompleto, gerando:gerandoMercado || relMercadoIncompleto, fn:gerarRelMercado, block: mercadoBloqueadoCota, seqBloqueado:false, ordem:1, entry: analiseEntry },
                  { k:'documental', cor:'#1e3a8a', bg:'#eef2ff', Icon:Scale, titulo:'Análise Documental + Processo', desc:'Leitura do edital/matrícula (ônus e gravames) e consulta do processo no CNJ + certidões fiscais.', ok:relDocumentalGerado, gerando:gerandoDocumental, preparando:relDocumentalPreparando, faltamDocs:relDocumentalFaltamDocs, fn:gerarRelDocumental, block:false, seqBloqueado: !relMercadoGerado && !relDocumentalGerado, planoBloqueado: ROLES_SEM_DOCUMENTAL.includes(role), ordem:2, entry: docEntry },
                  // O card do laudo só existe para quem JÁ gerou um (ver LAUDO_NOVO_ATIVO acima).
                  ...(laudoVisivel ? [{ k:'laudo', cor:'#111111', bg:'#f1f5f9', Icon:Award, titulo:'Laudo de Viabilidade (Parecer Final)', desc:'Consolida os dois relatórios acima num veredito de defesa. Não é mais gerado para novas análises — o parecer agora vem do analista, na reunião.', ok:relLaudoGerado, gerando:gerandoLaudo, fn:gerarRelLaudo, block:false, seqBloqueado:false, planoBloqueado: ROLES_SEM_DOCUMENTAL.includes(role), ordem:3, entry: laudoEntry }] : []),
                ].map(c => {
                  const travado = c.gerando || c.preparando || c.block || c.seqBloqueado || c.planoBloqueado || (loteEncerrado.encerrado && !c.ok) || (semDadosDoImovel && c.k === 'mercado');
                  return (
                  <div key={c.k} style={{ border:`1px solid ${c.ok?c.cor:(c.preparando||c.faltamDocs)?'#fde68a':'#e2e8f0'}`, borderRadius:14, padding:'18px', display:'flex', flexDirection:'column', gap:12, background: c.ok?c.bg:'white', opacity: c.seqBloqueado?0.7:1 }}>
                    <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                      <div style={{ width:40, height:40, borderRadius:10, background:c.bg, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}><c.Icon size={20} color={c.cor}/></div>
                      <div style={{ fontSize:14, fontWeight:800, color:'#111', lineHeight:1.25 }}><span style={{ color:c.cor }}>{c.ordem}.</span> {c.titulo}</div>
                    </div>
                    <div style={{ fontSize:12, color:'#64748b', lineHeight:1.6, flex:1 }}>{c.desc}</div>
                    <div style={{ display:'flex', gap:8 }}>
                      {c.planoBloqueado ? (
                        <button onClick={() => { registrarEvento('analise_bloqueio', { alvo:c.k, detalhe:`plano ${role}` }); setUpgrade({ tipo:'plano', titulo:c.titulo }); }}
                          style={{ flex:1, padding:'10px', background:c.cor, color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:7 }}>
                          <Lock size={14}/> Disponível no Investidor Pro
                        </button>
                      ) : c.block ? (
                        <button onClick={() => { registrarEvento('analise_bloqueio', { alvo:c.k, detalhe:'cota esgotada' }); setUpgrade({ tipo:'cota', titulo:c.titulo }); }}
                          style={{ flex:1, padding:'10px', background:c.cor, color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:7 }}>
                          <Lock size={14}/> {ehAmostra ? 'Disponível no Investidor Pro' : 'Limite atingido, fazer upgrade'}
                        </button>
                      ) : (
                        <button onClick={c.fn} disabled={travado}
                          style={{ flex:1, padding:'10px', background: travado?(c.preparando?'#d97706':'#cbd5e1'):(c.faltamDocs?'#b45309':c.cor), color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor: (travado && !c.preparando)?'default':'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:7 }}>
                          {c.gerando ? <><Loader2 size={15} style={{animation:'spin 1s linear infinite'}}/> Gerando...</>
                            : c.preparando ? <><Loader2 size={15} style={{animation:'spin 1s linear infinite'}}/> Preparando documentos…</>
                            : (loteEncerrado.encerrado && !c.ok) ? <><Lock size={14}/> Leilão encerrado</>
                            : c.seqBloqueado ? <><Lock size={14}/> Gere o 1º antes</>
                            : c.faltamDocs ? <><RefreshCw size={15}/> Tentar de novo</>
                            : (semDadosDoImovel && c.k === 'mercado')
                              ? (aindaCarregandoImovel
                                  ? <><Loader2 size={15} style={{animation:'spin 1s linear infinite'}}/> Carregando o imóvel…</>
                                  : <><Lock size={14}/> Dados do imóvel indisponíveis</>)
                            : <><Sparkles size={15}/> {c.ok?'Regerar':'Gerar'}</>}
                        </button>
                      )}
                      {(c.ok || c.preparando || c.faltamDocs) && <button onClick={()=>setRelSel(c.k)} style={{ padding:'10px 14px', background:'white', color:c.faltamDocs?'#b45309':c.cor, border:`1px solid ${c.faltamDocs?'#b45309':c.cor}`, borderRadius:10, fontWeight:800, fontSize:13, cursor:'pointer' }}>{c.faltamDocs?'Anexar':'Abrir'}</button>}
                    </div>
                    {c.ok && !travado && avisoSemMudanca(c.k, c.cor)}
                    {/* Estado TERMINAL da captura: sem spinner e com saída clara. Antes esta
                        mesma situação ficava presa em "Preparando documentos…" para sempre. */}
                    {c.faltamDocs && !c.gerando && (
                      <div style={{ display:'flex', alignItems:'flex-start', gap:7, fontSize:11, color:'#b45309', lineHeight:1.5, background:'#fffbeb', border:'1px solid #fde68a', borderRadius:9, padding:'8px 10px' }}>
                        <FileWarning size={14} style={{ flexShrink:0, marginTop:1 }}/>
                        <span>A busca automática não encontrou o edital/matrícula deste lote. <strong>Tente de novo</strong> ou clique em <strong>Anexar</strong> para enviar os PDFs — a análise roda normalmente com os documentos que você fornecer.</span>
                      </div>
                    )}
                    {(c.gerando || c.preparando) && (
                      <div style={{ fontSize:11, color: c.preparando?'#b45309':c.cor, lineHeight:1.4, textAlign:'center' }}>
                        {c.preparando
                          ? 'Ainda buscando o edital/matrícula do lote pelas rotas automáticas. Se não chegarem, você pode anexar os PDFs manualmente ao abrir.'
                          : c.k==='mercado'
                          ? 'Buscando preços de mercado em tempo real e montando a viabilidade, pode levar até ~2 min. Pode fechar a aba; continua no servidor.'
                          : 'Lendo edital/matrícula/anexos e consultando o processo no CNJ, roda no servidor; pode fechar a aba.'}
                      </div>
                    )}
                    {/* BARRA DE EVOLUÇÃO — cada etapa da geração preenche a barra e mostra sua
                        contagem quando conclui. Etapas isoladas com tempos independentes.
                        UNIFICADA NOS 3 (13/08): era `c.k==='mercado'` e lia `analiseEntry` fixo,
                        então documental e laudo geravam sob um spinner mudo — e o laudo ainda
                        arrancava o cliente para outra tela. Agora cada card lê o progresso da
                        SUA entrada (`c.entry`), e os três backends emitem etapas no mesmo
                        formato. Card sem etapas (linha antiga, geração que não reporta) não
                        desenha nada, exatamente como antes. */}
                    {c.gerando && Array.isArray(c.entry?.progresso?.etapas) && c.entry.progresso.etapas.length > 0 && (() => {
                      const ets = c.entry.progresso.etapas;
                      const resolved = ets.filter(e => ['concluido','pulado','erro','indisponivel'].includes(e.status)).length + 0.5 * ets.filter(e => e.status==='gerando').length;
                      const pct = Math.round((resolved / ets.length) * 100);
                      return (
                        <div style={{ marginTop:2 }}>
                          <div style={{ height:6, borderRadius:99, background:'#e2e8f0', overflow:'hidden' }}>
                            <div style={{ height:'100%', width:`${Math.max(6, pct)}%`, background:c.cor, borderRadius:99, transition:'width .5s ease' }}/>
                          </div>
                          <div style={{ display:'flex', flexDirection:'column', gap:6, marginTop:10 }}>
                            {ets.map((e) => {
                              const st = e.status;
                              const ic = st==='concluido' ? <CheckCircle2 size={13} color="#15803d"/>
                                : st==='gerando' ? <Loader2 size={13} color={c.cor} style={{ animation:'spin 1s linear infinite' }}/>
                                : st==='erro' ? <AlertTriangle size={13} color="#b45309"/>
                                // 'indisponivel' = a etapa RODOU, mas a fonte não confirmou (ex.: CNJ/
                                // DataJud fora do ar) — diferente de 'concluido' (confirmou), 'pulado'
                                // (nem havia o que consultar) e do 'pendente' (etapa que ainda NEM
                                // COMEÇOU — default de marcarProgresso). Precisa de ícone PRÓPRIO: antes
                                // caía no círculo vazio genérico (mesma cara de "ainda não começou") ou,
                                // pior, ficava marcado 'concluido' com check verde — achado do dono
                                // (12/09): "aparece o check como carregando verde sendo que não
                                // conseguiu fazer a consulta".
                                : st==='indisponivel' ? <span style={{ fontSize:12, color:'#d97706' }}>⏳</span>
                                : st==='pulado' ? <span style={{ fontSize:12, color:'#94a3b8', fontWeight:800 }}>—</span>
                                : <span style={{ width:12, height:12, borderRadius:'50%', border:'2px solid #cbd5e1', display:'inline-block' }}/>;
                              const cor = st==='concluido' ? '#15803d' : st==='gerando' ? '#111' : st==='erro' ? '#b45309' : st==='indisponivel' ? '#92400e' : '#94a3b8';
                              return (
                                <div key={e.key} style={{ display:'flex', alignItems:'center', gap:8, fontSize:11.5, color:cor, fontWeight: st==='gerando'?800:600 }}>
                                  <span style={{ width:14, display:'flex', justifyContent:'center', flexShrink:0 }}>{ic}</span>
                                  <span style={{ flex:1, lineHeight:1.3 }}>{e.label}</span>
                                  {e.n != null && st==='concluido' && <span style={{ fontSize:10.5, fontWeight:800, color:'#64748b', background:'#f1f5f9', borderRadius:6, padding:'1px 6px' }}>{e.n}</span>}
                                  {st==='erro' && e.key==='contexto' && <span style={{ fontSize:10, color:'#94a3b8' }}>opcional</span>}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                );})}
              </div>
              {/* 3º relatório (17/12): o parecer do jurídico, quando o lote foi enviado ao escritório. Só equipe. */}
              {isStaffAnalise && <ParecerJuridicoCard imovelId={imovelInicial?.id} />}
              {docMsg && <div style={{ marginTop:14, padding:'10px 14px', background:'#fef3c7', border:'1px solid #fde68a', borderRadius:10, fontSize:12, color:'#92400e' }}>{docMsg}</div>}
            </div>
          </>
          )}

          {/* ===== RELATÓRIO: ANÁLISE DOCUMENTAL + PROCESSO ===== */}
          {relSel === 'documental' && (
            <div style={{ background:'linear-gradient(135deg,#0f172a,#1e3a8a)', borderRadius:16, padding:'18px 22px', color:'white', display:'flex', alignItems:'center', justifyContent:'space-between', gap:14, flexWrap:'wrap' }}>
              <div style={{ minWidth:0 }}>
                <div style={{ fontSize:11, fontWeight:800, letterSpacing:1, textTransform:'uppercase', opacity:0.85 }}>Relatório · BidPro Brasil</div>
                <div style={{ fontSize:18, fontWeight:900, marginTop:2 }}>Análise Documental e Processo</div>
                <div style={{ fontSize:12, opacity:0.9, marginTop:4 }}>{d.nome||'Imóvel'}{[d.cidade,d.estado].filter(Boolean).length ? ` · ${[d.cidade,d.estado].filter(Boolean).join(', ')}` : ''}</div>
              </div>
              {vereditoDoc && (
                <div style={{ background:vereditoDoc.bg, color:vereditoDoc.c, borderRadius:12, padding:'10px 16px', textAlign:'right', flexShrink:0, maxWidth:280 }}>
                  <div style={{ fontSize:15, fontWeight:900, letterSpacing:0.3 }}>{vereditoDoc.txt}</div>
                  <div style={{ fontSize:10.5, fontWeight:600, marginTop:2, lineHeight:1.35, opacity:0.95 }}>{vereditoDoc.sub}</div>
                </div>
              )}
            </div>
          )}

          {/* Enquanto a IA gera (cliente): estado de carregamento no lugar da antiga
              tela de formulários, a análise roda inteira no servidor. */}
          {relSel === 'documental' && !parecerDocumental && (gerandoDocumental || docEntry?.status === 'gerando') && (
            <div style={{ background:'white', border:'1px solid #e2e8f0', borderRadius:16, padding:'28px 22px', display:'flex', flexDirection:'column', alignItems:'center', gap:12, textAlign:'center' }}>
              <Loader2 size={28} color="#1e3a8a" style={{ animation:'spin 1s linear infinite' }}/>
              <div style={{ fontSize:15, fontWeight:800, color:'#111' }}>Gerando a análise documental e jurídica…</div>
              <div style={{ fontSize:13, color:'#64748b', lineHeight:1.6, maxWidth:460 }}>A IA está lendo o edital/matrícula e as regras da venda, consultando o processo no CNJ e as certidões fiscais. Leva alguns instantes, você pode fechar a aba; continua no servidor e aparece aqui quando pronto.</div>
            </div>
          )}

          {/* Captura de documentos em andamento (leiloeiro integrado) → a análise
              sai sozinha quando os PDFs chegarem; não pedimos anexo manual aqui. */}
          {relSel === 'documental' && parecerDocumental?.precisaDocumentos && preparandoDocs && (
            <div style={{ background:'#fff7ed', border:'1px solid #fed7aa', borderRadius:16, padding:'28px 22px', display:'flex', flexDirection:'column', alignItems:'center', gap:12, textAlign:'center' }}>
              <Loader2 size={28} color="#c2410c" style={{ animation:'spin 1s linear infinite' }}/>
              <div style={{ fontSize:15, fontWeight:800, color:'#9a3412' }}>Preparando os documentos…</div>
              <div style={{ fontSize:13, color:'#7c2d12', lineHeight:1.6, maxWidth:460 }}>Estamos baixando o edital e a matrícula direto do leiloeiro integrado. Leva cerca de 1 minuto e a análise é gerada sozinha, sem você precisar clicar. Se preferir, você pode anexar os PDFs manualmente abaixo.</div>
            </div>
          )}

          {/* Parecer documental gerado NO SERVIDOR (lê edital/matrícula/anexos + CNJ) */}
          {relSel === 'documental' && parecerDocumental?.precisaDocumentos && !preparandoDocs && (
            <DocsFaltantesCard
              faltando={parecerDocumental.faltando || ['matricula','edital']}
              paginaLeiloeiro={parecerDocumental.paginaLeiloeiro}
              motivo={parecerDocumental.motivo}
            />
          )}
          {/* Análise gerada, mas faltou um documento central (ex.: matrícula lida e
              edital ausente): pede SÓ o que falta, sem refazer tudo. */}
          {relSel === 'documental' && parecerDocumental && !parecerDocumental.precisaDocumentos && (parecerDocumental.faltando?.length > 0) && (
            <DocsFaltantesCard compact faltando={parecerDocumental.faltando} paginaLeiloeiro={parecerDocumental.paginaLeiloeiro} />
          )}
          {relSel === 'documental' && parecerDocumental && !parecerDocumental.precisaDocumentos && (
            <div style={{ background:'white', border:'1px solid #e2e8f0', borderRadius:16, padding:'20px 22px', display:'flex', flexDirection:'column', gap:14 }}>
              <div style={{ display:'flex', alignItems:'center', gap:10, flexWrap:'wrap' }}>
                <Scale size={18} color="#1e3a8a"/>
                <div style={{ fontSize:15, fontWeight:900, color:'#111' }}>Parecer Documental e Jurídico (IA)</div>
                {parecerDocumental.nivelRisco && (
                  <span style={{ marginLeft:'auto', fontSize:11, fontWeight:800, padding:'3px 10px', borderRadius:20,
                    background: parecerDocumental.nivelRisco==='vermelho'?'#fee2e2':parecerDocumental.nivelRisco==='amarelo'?'#fef3c7':'#dcfce7',
                    color: parecerDocumental.nivelRisco==='vermelho'?'#b91c1c':parecerDocumental.nivelRisco==='amarelo'?'#92400e':'#15803d' }}>
                    Risco {parecerDocumental.nivelRisco}
                  </span>
                )}
                {/* CONFIANÇA — o segundo eixo (31/08). "Risco" diz o que foi ENCONTRADO;
                    "confiança" diz quanto deu para VERIFICAR. Antes os dois viviam no mesmo
                    rótulo e o resultado era 19 de 19 relatórios "amarelo": um lote limpo mal
                    verificado ficava indistinguível de um lote com problema. Só aparece quando
                    NÃO é alta — confiança alta é o esperado e não precisa ocupar espaço. */}
                {parecerDocumental.confianca && parecerDocumental.confianca !== 'alta' && (
                  <span title={parecerDocumental.confiancaMotivo || ''}
                    style={{ fontSize:11, fontWeight:800, padding:'3px 9px', borderRadius:20,
                      background: parecerDocumental.confianca==='baixa'?'#e0e7ff':'#f1f5f9',
                      color: parecerDocumental.confianca==='baixa'?'#3730a3':'#475569' }}>
                    Confiança {parecerDocumental.confianca}
                  </span>
                )}
              </div>

              {/* CONSULTA JURÍDICA AINDA PENDENTE (12/09, pedido do dono): "Risco"/"Confiança"
                  acima descrevem o que JÁ foi verificado — sem isto, um relatório com o CNJ/DJEN
                  ainda pendente lia como veredito fechado. O aviso deixa claro que a parte
                  documental está liberada, mas a jurídica (processo/andamentos) segue em
                  tentativa automática — o servidor reagenda sozinho (30min→1h→2h→4h→6h, depois
                  a cada 6h) até a fonte pública responder, e o e-mail sai só a partir de quando a
                  espera alcança 2h (api/juridico-retry-cron.js) — instabilidade de minutos não
                  precisa incomodar ninguém. */}
              {(parecerDocumental.checklist || []).some(c => /CNJ|DJEN/i.test(c.label || '') && c.status === 'pendente') && (
                <div style={{ display:'flex', gap:10, background:'#fffbeb', border:'1px solid #fde68a', borderRadius:12, padding:'12px 14px' }}>
                  <span style={{ fontSize:16, flexShrink:0 }}>⏳</span>
                  <div style={{ fontSize:12.5, color:'#92400e', lineHeight:1.55 }}>
                    <strong>Consulta jurídica ainda em andamento.</strong> A fonte pública (CNJ/DataJud ou DJEN) está indisponível no momento — a parte documental já foi conferida e está liberada abaixo, mas o processo/andamentos judiciais seguem sendo tentados automaticamente. Assim que a fonte responder, você recebe um e-mail com o relatório atualizado.
                  </div>
                </div>
              )}

              {/* BidScore (0 a 10): potencial de oportunidade, com a camada jurídica
                  desta análise já incorporada. */}
              {bidscoreDoc && (() => {
                const corCamada = (n) => n >= 7 ? '#16a34a' : n >= 4 ? '#d97706' : '#dc2626';
                return (
                  <div style={{ padding:'12px 14px', background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:12 }}>
                    <div style={{ display:'flex', alignItems:'center', gap:10 }}>
                      <div style={{ width:46, height:46, borderRadius:11, background:bidscoreDoc.cor, color:'white', fontWeight:900, fontSize:18, display:'flex', alignItems:'center', justifyContent:'center', flexShrink:0 }}>{bidscoreDoc.nota.toFixed(1)}</div>
                      <div style={{ minWidth:0 }}>
                        <div style={{ fontSize:13.5, fontWeight:900, color:'#111' }}>BidScore</div>
                        <div style={{ fontSize:11.5, color:'#64748b', lineHeight:1.3 }}>{scoreLabel(bidscoreDoc.base)}</div>
                      </div>
                    </div>
                    <div style={{ marginTop:10, display:'flex', flexDirection:'column', gap:6 }}>
                      {bidscoreDoc.camadas.map(c => (
                        <div key={c.key} style={{ display:'flex', alignItems:'center', gap:8 }}>
                          <div style={{ width:82, fontSize:11.5, fontWeight:700, color:'#475569', flexShrink:0 }}>{c.label}</div>
                          <div style={{ flex:1, height:7, background:'#e2e8f0', borderRadius:20, overflow:'hidden' }}>
                            <div style={{ width:`${c.nota*10}%`, height:'100%', background:corCamada(c.nota), borderRadius:20 }}/>
                          </div>
                          <div style={{ width:62, textAlign:'right', fontSize:11.5, color:'#64748b', flexShrink:0 }}>{c.nota.toFixed(1)} <span style={{ color:'#cbd5e1' }}>·{c.peso}%</span></div>
                        </div>
                      ))}
                    </div>
                    <div style={{ marginTop:8, fontSize:11, color:'#94a3b8', lineHeight:1.5 }}>Nota de 0 a 10 (triagem), média ponderada das camadas presentes. Não substitui o parecer do analista.</div>
                  </div>
                );
              })()}

              {/* Resumo escaneável: pontos de atenção + dados-chave da matrícula */}
              {(() => {
                const pa = parecerDocumental.pontosAtencao;
                const ex = parecerDocumental.extracao || {};
                const chips = [];
                if (pa && pa.total > 0) {
                  if (pa.altos > 0) chips.push({ t: `${pa.altos} alta${pa.altos>1?'s':''}`, bg:'#fee2e2', c:'#b91c1c' });
                  if (pa.medios > 0) chips.push({ t: `${pa.medios} média${pa.medios>1?'s':''}`, bg:'#fef3c7', c:'#92400e' });
                }
                const fatos = [];
                if (ex.indisponibilidadePenhora === 'sim') fatos.push({ t:'Indisponibilidade/penhora ativa', bg:'#fee2e2', c:'#b91c1c' });
                else if (ex.indisponibilidadePenhora === 'nao') fatos.push({ t:'Sem indisponibilidade/penhora', bg:'#dcfce7', c:'#15803d' });
                if (ex.dataConsolidacao) fatos.push({ t:`Consolidação: ${ex.dataConsolidacao}`, bg:'#eff6ff', c:'#0D63DB' });
                if (ex.condominioNome) fatos.push({ t:`Condomínio: ${ex.condominioNome}${ex.condominioCnpj?` (${ex.condominioCnpj})`:''}`, bg:'#f1f5f9', c:'#475569' });
                if (!chips.length && !fatos.length) return null;
                return (
                  <div style={{ display:'flex', flexDirection:'column', gap:8, background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:12, padding:'12px 14px' }}>
                    {pa && pa.total > 0 && (
                      <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
                        <span style={{ fontSize:12.5, fontWeight:800, color:'#334155' }}>⚠ {pa.total} ponto{pa.total>1?'s':''} de atenção</span>
                        {chips.map((c,i)=><span key={i} style={{ fontSize:11, fontWeight:700, padding:'2px 9px', borderRadius:20, background:c.bg, color:c.c }}>{c.t}</span>)}
                      </div>
                    )}
                    {fatos.length > 0 && (
                      <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                        {fatos.map((c,i)=><span key={i} style={{ fontSize:11, fontWeight:700, padding:'3px 10px', borderRadius:8, background:c.bg, color:c.c }}>{c.t}</span>)}
                      </div>
                    )}
                    {/* LISTA DE RISCOS (15/11, arena — Fase 2): a tela só mostrava a CONTAGEM; cada risco agora aparece com
                        o que ele é — "confirmado no documento" (constaNaDoc === true) ou "a confirmar" (diligência). */}
                    {Array.isArray(parecerDocumental.riscos) && parecerDocumental.riscos.length > 0 && (
                      <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                        {parecerDocumental.riscos.filter((r) => r && r.severidade !== 'informativo').slice(0, 12).map((r, i) => (
                          <div key={i} style={{ fontSize:11.5, color:'#334155', lineHeight:1.45, display:'flex', gap:6, alignItems:'baseline', minWidth:0 }}>
                            <span style={{ flexShrink:0, fontWeight:800, color: r.severidade === 'bloqueante' ? '#b91c1c' : '#92400e' }}>{r.severidade === 'bloqueante' ? '⛔' : '⚠'}</span>
                            <span style={{ minWidth:0 }}>
                              <strong>{r.categoria || 'Risco'}</strong>: {r.descricao || ''}{' '}
                              <span style={{ fontSize:10.5, fontWeight:700, color: r.constaNaDoc === true ? '#047857' : '#b45309' }}>
                                {r.constaNaDoc === true ? '· confirmado no documento' : '· a confirmar (não consta no documento lido)'}
                              </span>
                              {/* 29/11 (arena #488): a CITAÇÃO — onde o documento diz isso. Só em risco confirmado. */}
                              {r.constaNaDoc === true && typeof r.trecho === 'string' && r.trecho.trim() && (
                                <span style={{ display:'block', marginTop:2, fontSize:10.5, color:'#475569', fontStyle:'italic', borderLeft:'2px solid #cbd5e1', paddingLeft:6, overflowWrap:'anywhere' }}>
                                  “{r.trecho.trim().slice(0, 240)}”
                                </span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

              {(parecerDocumental.documentosLidos || []).length > 0 && (
                <div style={{ display:'flex', gap:6, flexWrap:'wrap' }}>
                  {parecerDocumental.documentosLidos.map((dl, i) => (
                    <a key={i} href={hrefDoc(dl.url)} target="_blank" rel="noopener noreferrer" style={{ fontSize:11, fontWeight:700, color:'#1e3a8a', background:'#eef2ff', padding:'3px 9px', borderRadius:6, textDecoration:'none' }}>📄 {dl.rotulo}</a>
                  ))}
                </div>
              )}
              {(parecerDocumental.checklist || []).length > 0 && (
                <div style={{ background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:12, padding:'14px 16px' }}>
                  <div style={{ fontSize:12, fontWeight:800, color:'#334155', marginBottom:2, display:'flex', alignItems:'center', gap:7 }}>
                    📋 Fontes e comprovantes das informações
                    {parecerDocumental.pendencias > 0 && (
                      <span style={{ marginLeft:'auto', fontSize:10.5, fontWeight:800, color:'#92400e', background:'#fef3c7', padding:'2px 8px', borderRadius:20 }}>
                        {parecerDocumental.pendencias} pendente(s)
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize:11, color:'#94a3b8', lineHeight:1.5, marginBottom:10 }}>
                    De onde vieram os dados deste relatório — documentos lidos e consultas públicas, com o comprovante de cada uma.
                  </div>
                  <div style={{ display:'flex', flexDirection:'column', gap:8 }}>
                    {parecerDocumental.checklist.map((c, i) => {
                      const cor = c.status==='feito' ? '#16a34a' : c.status==='pendente' ? '#d97706' : c.status==='diligencia' ? '#2563eb' : '#94a3b8';
                      const ic  = c.status==='feito' ? '✓' : c.status==='pendente' ? '⏳' : c.status==='diligencia' ? '📌' : '—';
                      // Chip de CONEXÃO/diagnóstico por fonte: deixa claro se a fonte
                      // respondeu, ficou indisponível agora, exige diligência manual, ou
                      // não havia dado para consultar.
                      const conn = c.status==='feito' ? { t:'conectado', bg:'#dcfce7', c:'#15803d' }
                        : c.status==='pendente' ? { t:'indisponível agora', bg:'#fef3c7', c:'#92400e' }
                        : c.status==='diligencia' ? { t:'em validação (jurídico)', bg:'#dbeafe', c:'#1e40af' }
                        : { t:'sem dado p/ consultar', bg:'#f1f5f9', c:'#64748b' };
                      return (
                        <div key={i} style={{ display:'flex', gap:9, alignItems:'flex-start' }}>
                          <span style={{ color:cor, fontWeight:900, fontSize:13, lineHeight:1.5, flexShrink:0, width:14, textAlign:'center' }}>{ic}</span>
                          <div style={{ minWidth:0, flex:1 }}>
                            <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap' }}>
                              <div style={{ fontSize:12.5, fontWeight:700, color:'#111' }}>{c.label}</div>
                              <span style={{ fontSize:10, fontWeight:800, padding:'1px 7px', borderRadius:20, background:conn.bg, color:conn.c }}>{conn.t}</span>
                            </div>
                            <div style={{ fontSize:11.5, color:'#64748b', lineHeight:1.5 }}>{c.detalhe}</div>
                            {c.comprovante && (
                              <a href={c.comprovante} target="_blank" rel="noopener noreferrer" onClick={(e) => verComprovante(e, c.comprovante)} style={{ display:'inline-flex', alignItems:'center', gap:4, marginTop:3, fontSize:11, fontWeight:700, color:'#1e3a8a', textDecoration:'none' }}>📄 Ver certidão do portal</a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {parecerDocumental.pendencias > 0 && (() => {
                    // Mesmo critério de esgotamento do aviso principal (vereditoDoc acima) —
                    // duplicado aqui porque este bloco vive fora daquele useMemo. Ver o
                    // comentário de 18/09 lá em cima para o porquê.
                    const tetoTentativas = parecerDocumental.preliminarMotivo === 'fontes_externas' ? 47 : 3;
                    const criadoEm = parecerDocumental.startedAt || docEntry?.startedAt || 0;
                    const esgotadoPend = (parecerDocumental.regenTentativas || 0) >= tetoTentativas
                      || (criadoEm > 0 && (Date.now() - criadoEm) > 48 * 3600 * 1000);
                    return (
                      <div style={{ marginTop:10, fontSize:11.5, color:'#92400e', background:'#fffbeb', border:'1px solid #fde68a', borderRadius:8, padding:'8px 11px', lineHeight:1.5 }}>
                        {esgotadoPend
                          ? 'Algumas consultas públicas seguiram indisponíveis em todas as tentativas realizadas — confirmado que é limitação da fonte externa, não do nosso sistema. As tentativas automáticas pararam aqui: o analista/jurídico confirma antes do lance, ou gere novamente para tentar de novo.'
                          : 'Algumas consultas públicas não retornaram de forma conclusiva automaticamente agora — por isso este parecer está marcado como PRELIMINAR (veja o aviso acima). Mostramos o que já temos, mas o veredito ainda não é definitivo: o sistema retenta sozinho de hora em hora (até 48h) e o analista/jurídico confirma antes do lance.'}
                      </div>
                    );
                  })()}
                </div>
              )}
              <PartesProcesso dados={parecerDocumental.partesProcesso} />
              {parecerDocumental.raioX && (() => {
                const rx = parecerDocumental.raioX;
                const brl = v => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
                const dataBR = s => { const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (s || ''); };
                const cad = (rx.cadeiaDominial || []).filter(a => a && (a.parte || a.evento));
                const cert = (rx.certidoesRecomendadas || []).filter(c => c && c.nome);
                const oc = rx.ocupacaoDetalhe || {}, fr = rx.fraudeExecucao || {}, dp = rx.direitoPreferencia || {}, db = rx.debitos || {}, cr = rx.cronogramaLeilao || {};
                const temOc = oc.tipo && oc.tipo !== 'nao_consta';
                const temFr = fr.risco && fr.risco !== 'nenhum';
                const cron = [cr.primeiraPraca && `1ª praça: ${dataBR(cr.primeiraPraca)}`, cr.segundaPraca && `2ª praça: ${dataBR(cr.segundaPraca)}`, cr.prazoPagamento && `Pagamento: ${cr.prazoPagamento}`, cr.prazoEmbargos && `Embargos: ${cr.prazoEmbargos}`].filter(Boolean);
                if (!cad.length && !cert.length && !temOc && !temFr && !dp.existe && !db.totalAssumidoArrematante && !db.aLevantar && !cron.length) return null;
                const Bloco = ({ titulo, children }) => (
                  <div style={{ background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:10, padding:'12px 14px' }}>
                    <div style={{ fontSize:12, fontWeight:800, color:'#334155', marginBottom:8 }}>{titulo}</div>
                    {children}
                  </div>
                );
                return (
                  <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                    <div style={{ fontSize:13, fontWeight:900, color:'#1e3a8a', display:'flex', alignItems:'center', gap:7 }}>🔎 Raio-X jurídico</div>
                    {temFr && (
                      <div style={{ background: fr.risco==='alto'?'#fef2f2':'#fffbeb', border:`1px solid ${fr.risco==='alto'?'#fecaca':'#fde68a'}`, borderRadius:10, padding:'12px 14px' }}>
                        <div style={{ fontSize:12.5, fontWeight:800, color: fr.risco==='alto'?'#b91c1c':'#b45309' }}>⚠ Risco de fraude à execução: {fr.risco}</div>
                        {fr.motivo && <div style={{ fontSize:12, color:'#475569', marginTop:4, lineHeight:1.5 }}>{fr.motivo}</div>}
                      </div>
                    )}
                    {temOc && (
                      <Bloco titulo="Ocupação">
                        <div style={{ fontSize:12.5, color:'#334155', lineHeight:1.6 }}>
                          <strong>{OCUP_LABEL_A[oc.tipo] || oc.tipo}</strong>
                          {oc.direitos ? ` · ${oc.direitos}` : ''}
                          {oc.procedimentoDesocupacao ? <div style={{ color:'#64748b', marginTop:3 }}>{oc.procedimentoDesocupacao}</div> : null}
                        </div>
                      </Bloco>
                    )}
                    {(db.totalAssumidoArrematante > 0 || (db.propterRem||[]).length > 0 || db.aLevantar) && (
                      <Bloco titulo="Débitos">
                        <div style={{ fontSize:12.5, color:'#334155', lineHeight:1.6 }}>
                          {db.totalAssumidoArrematante > 0 ? <div>Você assume (propter rem): <strong style={{ color:'#b45309' }}>{brl(db.totalAssumidoArrematante)}</strong></div> : (db.aLevantar ? <div style={{ color:'#b45309' }}>Débitos propter rem a levantar (IPTU/condomínio).</div> : null)}
                          {(db.propterRem||[]).length>0 && <div style={{ color:'#64748b' }}>Acompanham o imóvel: {(db.propterRem).map((x) => (x && typeof x === 'object') ? [x.tipo || x.descricao || x.natureza, Number(x.valor) > 0 ? `R$ ${fmt(x.valor)}` : null].filter(Boolean).join(' ') : String(x)).join(', ')}</div>}
                          {(db.pessoais||[]).length>0 && <div style={{ color:'#64748b' }}>Do devedor (não transferem): {(db.pessoais).join(', ')}</div>}
                        </div>
                      </Bloco>
                    )}
                    {dp.existe && (
                      <Bloco titulo="Direito de preferência/adjudicação">
                        <div style={{ fontSize:12.5, color:'#334155' }}>Sujeito a preferência de: {(dp.titulares||[]).join(', ') || 'terceiros (verificar)'}.</div>
                      </Bloco>
                    )}
                    {cron.length > 0 && (
                      <Bloco titulo="Cronograma do leilão">
                        <div style={{ fontSize:12.5, color:'#334155', display:'flex', flexWrap:'wrap', gap:'4px 14px' }}>{cron.map((c,i)=><span key={i}>{c}</span>)}</div>
                      </Bloco>
                    )}
                    {cad.length > 0 && (
                      <Bloco titulo={`Cadeia dominial (${cad.length})`}>
                        <div style={{ display:'flex', flexDirection:'column', gap:5 }}>
                          {cad.slice(0,10).map((a,i)=>(
                            <div key={i} style={{ fontSize:12, color:'#334155', display:'flex', gap:8 }}>
                              <span style={{ color:'#94a3b8', fontWeight:700, flexShrink:0, minWidth:70 }}>{a.ato || '—'}{a.data ? ` · ${dataBR(a.data)}` : ''}</span>
                              <span>{[a.evento, a.parte].filter(Boolean).join(' — ')}</span>
                            </div>
                          ))}
                        </div>
                      </Bloco>
                    )}
                    {cert.length > 0 && (
                      <Bloco titulo={`Certidões recomendadas (${cert.length})`}>
                        <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                          {cert.map((c,i)=>(
                            <div key={i} style={{ fontSize:12, color:'#334155', display:'flex', gap:8, alignItems:'flex-start' }}>
                              <span style={{ flexShrink:0 }}>{c.online ? '🟢' : '📄'}</span>
                              <div><strong>{c.nome}</strong>{c.orgao ? ` · ${c.orgao}` : ''}{c.motivo ? <span style={{ color:'#64748b' }}> — {c.motivo}</span> : ''}</div>
                            </div>
                          ))}
                        </div>
                        <div style={{ fontSize:10.5, color:'#94a3b8', marginTop:6 }}>🟢 emissão online gratuita · 📄 requer cartório/órgão</div>
                      </Bloco>
                    )}
                  </div>
                );
              })()}
              {/* 22/12 (dono): matrícula mais nova na pasta do imóvel → tópico comparando com a que o relatório leu. */}
              <ComparativoMatricula imovelId={imovelInicial?.id} parecer={parecerDocumental} docs={docsLeiloeiro}
                onAtualizado={(c) => setParecerDocumental(p => (p ? { ...p, comparativoMatricula: c } : p))} />
              {parecerDocumental.parecer && (
                <div style={{ fontSize:15, color:'#1e293b', lineHeight:1.85, whiteSpace:'pre-wrap', fontWeight:400 }}>
                  {parecerDocumental.parecer.replace(/§\s*SEÇÃO:/g, '\n§ ').trim()}
                </div>
              )}
              {(parecerDocumental.lacunas || []).length > 0 && (
                <div style={{ background:'#fffbeb', border:'1px solid #fde68a', borderRadius:12, padding:'12px 16px' }}>
                  <div style={{ fontSize:12, fontWeight:800, color:'#92400e', marginBottom:6 }}>⚠ Dados a confirmar (não constam na documentação)</div>
                  <ul style={{ margin:0, paddingLeft:18, fontSize:12.5, color:'#92400e', lineHeight:1.6 }}>
                    {parecerDocumental.lacunas.map((l, i) => <li key={i}>{l}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* PRÓXIMO PASSO, destaque ao fim do Documental: reunião com o analista */}
          {relSel === 'documental' && parecerDocumental && !isStaffAnalise && (
            <div style={{ background:'#faf5ff', border:'2px solid #c4b5fd', borderRadius:16, padding:'18px 20px', display:'flex', gap:14, alignItems:'flex-start' }}>
              <ShieldAlert size={22} color="#7c3aed" style={{ flexShrink:0, marginTop:2 }}/>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:14, fontWeight:900, color:'#5b21b6', marginBottom:4 }}>Antes de dar o lance, valide com um especialista</div>
                <div style={{ fontSize:12.5, color:'#4c1d95', lineHeight:1.7, marginBottom:12 }}>
                  Arrematar é uma <strong>operação de risco</strong> e deve ser conduzida profissionalmente. Com o Mercadológico e a Documental prontos, o passo seguinte é <strong>agendar uma reunião com um analista BidPro</strong> para revisar a operação, tirar dúvidas e decidir com segurança.
                </div>
                <button onClick={irParaAcompanhamento} disabled={!relatoriosConcluidos}
                  title={!relatoriosConcluidos ? 'Gere o Mercadológico e a Análise Documental para liberar' : ''}
                  style={{ padding:'11px 18px', background: !relatoriosConcluidos?'#cbd5e1':'#7c3aed', color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor:!relatoriosConcluidos?'default':'pointer', display:'inline-flex', alignItems:'center', gap:8 }}>
                  <Calendar size={15}/> Agendar reunião com analista
                </button>
                {!relatoriosConcluidos && <div style={{ fontSize:11, color:'#7c3aed', marginTop:8 }}>Gere o Mercadológico e a Análise Documental para liberar o agendamento.</div>}
              </div>
            </div>
          )}

          {/* ===== RELATÓRIO 3: LAUDO DE VIABILIDADE (AGENTE DE DEFESA) ===== */}
          {relSel === 'laudo' && (
            <div style={{ background:'linear-gradient(135deg,#111827,#334155)', borderRadius:16, padding:'18px 22px', color:'white' }}>
              <div style={{ fontSize:11, fontWeight:800, letterSpacing:1, textTransform:'uppercase', opacity:0.85 }}>Parecer Final · BidPro Brasil</div>
              <div style={{ fontSize:18, fontWeight:900, marginTop:2, display:'flex', alignItems:'center', gap:8 }}><Award size={19}/> Laudo de Viabilidade</div>
              <div style={{ fontSize:12, opacity:0.9, marginTop:4 }}>Consolida o Mercadológico + a Documental num veredito de defesa · {d.nome||'Imóvel'}</div>
            </div>
          )}

          {relSel === 'laudo' && (gerandoLaudo || (laudoEntry?.status === 'gerando')) && (
            <div style={{ background:'white', border:'1px solid #e2e8f0', borderRadius:16, padding:'28px 22px', display:'flex', flexDirection:'column', alignItems:'center', gap:12, textAlign:'center' }}>
              <Loader2 size={28} color="#111827" style={{ animation:'spin 1s linear infinite' }}/>
              <div style={{ fontSize:15, fontWeight:800, color:'#111' }}>Consolidando o parecer final…</div>
              <div style={{ fontSize:13, color:'#64748b', lineHeight:1.6, maxWidth:460 }}>O agente de defesa está cruzando o relatório mercadológico/financeiro com o documental/jurídico para emitir o veredito. É rápido, não refaz pesquisas nem lê documentos de novo, só sintetiza o que já foi gerado.</div>
            </div>
          )}

          {relSel === 'laudo' && laudoEntry?.result?.precisaRelatorios && (
            <div style={{ background:'#fffbeb', border:'2px solid #fde68a', borderRadius:16, padding:'22px', display:'flex', gap:14, alignItems:'flex-start' }}>
              <AlertTriangle size={22} color="#d97706" style={{ flexShrink:0, marginTop:2 }}/>
              <div>
                <div style={{ fontSize:14, fontWeight:900, color:'#92400e', marginBottom:4 }}>Gere os dois relatórios antes do laudo</div>
                <div style={{ fontSize:13, color:'#b45309', lineHeight:1.6 }}>{laudoEntry.result.motivo || 'O laudo de viabilidade é uma síntese, precisa do Mercadológico e da Documental prontos.'}</div>
              </div>
            </div>
          )}

          {relSel === 'laudo' && relLaudoGerado && laudoEntry?.result && (() => {
            const L = laudoEntry.result;
            const vMap = {
              aprovado:    { txt:'APROVADO, VIÁVEL', bg:'#dcfce7', bd:'#86efac', cor:'#15803d', ic:'✓' },
              condicional: { txt:'CONDICIONAL, VIÁVEL COM RESSALVAS', bg:'#fef3c7', bd:'#fde68a', cor:'#92400e', ic:'!' },
              reprovado:   { txt:'REPROVADO, NÃO RECOMENDADO', bg:'#fee2e2', bd:'#fca5a5', cor:'#b91c1c', ic:'✗' },
            };
            const v = vMap[L.veredito] || vMap.condicional;
            const bloco = (titulo, itens, cor) => (Array.isArray(itens) && itens.length) ? (
              <div style={{ marginTop:14 }}>
                <div style={{ fontSize:12, fontWeight:800, color:cor, textTransform:'uppercase', letterSpacing:0.5, marginBottom:6 }}>{titulo}</div>
                <ul style={{ margin:0, paddingLeft:18, display:'flex', flexDirection:'column', gap:4 }}>
                  {itens.map((it,i)=><li key={i} style={{ fontSize:13, color:'#334155', lineHeight:1.6 }}>{it}</li>)}
                </ul>
              </div>
            ) : null;
            return (
              <div style={{ background:'white', border:'1px solid #e2e8f0', borderRadius:16, padding:'22px' }}>
                <div style={{ background:v.bg, border:`2px solid ${v.bd}`, borderRadius:12, padding:'14px 16px', textAlign:'center' }}>
                  <div style={{ fontSize:16, fontWeight:900, color:v.cor }}>{v.ic} VEREDITO: {v.txt}</div>
                  {L.resumoExecutivo && <div style={{ fontSize:13, color:v.cor, marginTop:6, lineHeight:1.6 }}>{L.resumoExecutivo}</div>}
                </div>
                {bloco('Pontos fortes', L.pontosFortes, '#15803d')}
                {bloco('Pontos de atenção', L.pontosDeAtencao, '#92400e')}
                {bloco('Condições para aprovação', L.condicoes, '#b45309')}
                {bloco('Diligências pendentes (confirmar antes do lance)', L.diligenciasPendentes, '#0369a1')}
                {L.controleQualidade && (() => {
                  const q = L.controleQualidade;
                  const barra = (label, v) => (
                    <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                      <div style={{ width:110, fontSize:11, fontWeight:700, color:'#475569' }}>{label}</div>
                      <div style={{ flex:1, height:7, background:'#e2e8f0', borderRadius:20, overflow:'hidden' }}>
                        <div style={{ width:`${Math.max(0,Math.min(100,v||0))}%`, height:'100%', background: (v||0)>=70?'#16a34a':(v||0)>=50?'#d97706':'#dc2626', borderRadius:20 }}/>
                      </div>
                      <div style={{ width:38, textAlign:'right', fontSize:11, color:'#64748b' }}>{v!=null?`${v}%`:'—'}</div>
                    </div>
                  );
                  return (
                    <div style={{ marginTop:16, padding:'12px 14px', border:'1px solid #e2e8f0', borderRadius:12, background:'#f8fafc' }}>
                      <div style={{ fontSize:12, fontWeight:800, color:'#475569', textTransform:'uppercase', letterSpacing:0.5, marginBottom:8, display:'flex', alignItems:'center', gap:8 }}>
                        Controle de qualidade dos relatórios
                        {q.recomendaRevisao && <span style={{ fontSize:10, fontWeight:800, color:'#b91c1c', background:'#fee2e2', padding:'2px 8px', borderRadius:20 }}>Revisar antes do lance</span>}
                      </div>
                      <div style={{ display:'flex', flexDirection:'column', gap:6 }}>
                        {barra('Mercadológico', q.confiancaMercadologico)}
                        {barra('Documental', q.confiancaDocumental)}
                      </div>
                      {bloco('Contradições encontradas', q.contradicoes, '#b91c1c')}
                      {bloco('Lacunas críticas', q.lacunasCriticas, '#92400e')}
                    </div>
                  );
                })()}
                {L.parecer && (
                  <div style={{ marginTop:16, paddingTop:14, borderTop:'1px solid #f1f5f9' }}>
                    <div style={{ fontSize:12, fontWeight:800, color:'#475569', textTransform:'uppercase', letterSpacing:0.5, marginBottom:8 }}>Parecer de defesa</div>
                    {/* § SEÇÃO vira tópicos titulados. O LEMBRETE (aviso legal) sai daqui e vai como
                        rodapé, para o "Resumo da Operação" ser o fecho do relatório. */}
                    {String(L.parecer).split(/§\s*SEÇÃO:/i).map(s => s.trim()).filter(Boolean)
                      .filter(sec => !/^LEMBRETE/i.test(sec))
                      .map((sec, i) => {
                        const nl = sec.indexOf('\n');
                        const titulo = (nl < 0 ? sec : sec.slice(0, nl)).trim();
                        const corpo = (nl < 0 ? '' : sec.slice(nl)).trim();
                        return (
                          <div key={i} style={{ marginBottom:12 }}>
                            <div style={{ fontSize:11.5, fontWeight:800, color:'#111827', textTransform:'uppercase', letterSpacing:0.5, marginBottom:3 }}>{titulo}</div>
                            {corpo && <div style={{ fontSize:13, color:'#334155', lineHeight:1.75, whiteSpace:'pre-wrap' }}>{corpo}</div>}
                          </div>
                        );
                      })}
                  </div>
                )}
                {Array.isArray(L.resumoOperacao) && L.resumoOperacao.length > 0 && (
                  <div style={{ marginTop:16, padding:'14px 16px', border:'2px solid #111827', borderRadius:12, background:'#f8fafc' }}>
                    <div style={{ fontSize:12, fontWeight:900, color:'#111827', textTransform:'uppercase', letterSpacing:0.5, marginBottom:8 }}>Resumo da Operação</div>
                    <ul style={{ margin:0, paddingLeft:18, display:'flex', flexDirection:'column', gap:5 }}>
                      {L.resumoOperacao.map((it,i)=><li key={i} style={{ fontSize:13, color:'#1e293b', lineHeight:1.65, fontWeight:600 }}>{it}</li>)}
                    </ul>
                  </div>
                )}
                <div style={{ marginTop:12, fontSize:11, color:'#94a3b8', lineHeight:1.5 }}>
                  Documento de apoio à decisão, gerado com apoio de inteligência artificial a partir dos relatórios Mercadológico e Documental. Não substitui a análise de um profissional nem a vistoria do imóvel. Valide o veredito com um analista BidPro antes de qualquer lance.
                </div>
                <button onClick={() => gerarLaudoPDF({ imovel: d, laudo: L, cab: cabPDF })}
                  style={{ marginTop:16, width:'100%', padding:'13px', background:'#111827', color:'white', border:'none', borderRadius:12, fontWeight:800, fontSize:14, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
                  <Printer size={16}/> Baixar Parecer Final em PDF
                </button>
                {['assessorado', 'clube', 'admin'].includes(role) && (
                <button onClick={sinalizarArremate}
                  disabled={arrematadoSinalizado || sinalizandoArremate}
                  title="Confirmo que arrematei este imóvel — mantém os documentos guardados"
                  style={{ marginTop:10, width:'100%', padding:'12px', background: arrematadoSinalizado ? '#ecfdf5' : 'white', color:'#059669', border:'1.5px solid #a7f3d0', borderRadius:12, fontWeight:800, fontSize:14, cursor: arrematadoSinalizado ? 'default' : 'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
                  {/* "registrado", não "confirmado" (05/10, #34): quem confirma é a equipe, com comprovante. */}
                  <Award size={16}/> {arrematadoSinalizado ? 'Arremate registrado ✓ — anexe o auto ou recibo em Meus Arrematados' : (sinalizandoArremate ? 'Enviando…' : confirmandoArremate ? 'Confirmar arremate' : 'Arrematei este imóvel')}
                </button>
                )}
                {confirmandoArremate && !arrematadoSinalizado && (
                  <div style={{ marginTop:8, display:'flex', flexDirection:'column', gap:6 }}>
                    <span style={{ fontSize:12, color:'#334155' }}>Por quanto você arrematou? (R$, somente números)</span>
                    <div style={{ display:'flex', gap:8 }}>
                      <input type="text" inputMode="numeric" autoFocus value={valorArremate} placeholder="ex: 250000"
                        onChange={(e) => setValorArremate(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') sinalizarArremate(); if (e.key === 'Escape') setConfirmandoArremate(false); }}
                        style={{ flex:1, fontSize:13, padding:'8px 10px', borderRadius:8, border:'1px solid #cbd5e1' }} />
                      <button type="button" onClick={() => { setConfirmandoArremate(false); setErroArremate(''); }} disabled={sinalizandoArremate}
                        style={{ fontSize:12, padding:'8px 12px', borderRadius:8, border:'1px solid #cbd5e1', background:'white', cursor:'pointer' }}>Cancelar</button>
                    </div>
                    {erroArremate && <span style={{ fontSize:12, color:'#b91c1c', fontWeight:600 }}>{erroArremate}</span>}
                  </div>
                )}
              </div>
            );
          })()}

          {relSel === 'documental' && isStaffAnalise && modoManual && !relDocumentalGerado && (<>

      {/* ── ETAPA 1: DOCUMENTO ── */}
      <Section id="sec-doc" step="1" title="Edital" icon={FileText} color="#0D63DB" open={openSec.doc} onToggle={()=>toggleSec('doc')} badge="Upload ou cole o texto">
        <div style={{ display:'flex', flexDirection:'column', gap:12, paddingTop:14 }}>
          <textarea value={textoDoc} onChange={e=>setTextoDoc(e.target.value)} rows={7}
            placeholder="Cole aqui o texto do edital do leilão. A extração irá capturar endereço, valores, área, leiloeiro, riscos jurídicos, ônus, débitos, datas e muito mais..."
            style={{ width:'100%', padding:'12px', border:'1px solid #e2e8f0', borderRadius:10, fontSize:13, color:'#111111', resize:'vertical', boxSizing:'border-box', lineHeight:1.6, fontFamily:'inherit' }}/>
          {/* URL do edital/lote */}
          <div style={{ display:'flex', gap:6 }}>
            <input value={urlEdital} onChange={e=>setUrlEdital(e.target.value)} placeholder="URL do edital ou página do lote (https://...)"
              style={{ flex:1, padding:'9px 12px', border:'1px solid #e2e8f0', borderRadius:9, fontSize:13, color:'#111' }}
              onKeyDown={e=>{ if(e.key==='Enter' && !loadDoc) analisarUrl(); }}/>
            <button onClick={analisarUrl} disabled={loadDoc||analisesBloqueado||!urlEdital.trim()}
              style={{ padding:'9px 14px', background:urlEdital.trim()&&!analisesBloqueado?'#7c3aed':'#e2e8f0', color:urlEdital.trim()&&!analisesBloqueado?'white':'#94a3b8', border:'none', borderRadius:9, fontWeight:700, fontSize:12, cursor:'pointer', whiteSpace:'nowrap' }}>
              {loadDoc ? '⏳' : <><Search size={13}/> Analisar URL</>}
            </button>
          </div>
          <div style={{ display:'flex', gap:8 }}>
            <label style={{ flex:1, display:'flex', alignItems:'center', justifyContent:'center', gap:7, padding:'10px', border:'2px dashed #e2e8f0', borderRadius:10, color:'#64748b', fontSize:13, fontWeight:600, cursor:'pointer', transition:'border-color 0.2s' }}
              onMouseEnter={e=>e.currentTarget.style.borderColor='#0D63DB'} onMouseLeave={e=>e.currentTarget.style.borderColor='#e2e8f0'}>
              <UploadCloud size={16}/> Upload do documento (PDF, foto, Word ou texto)
              <input type="file" accept={ACEITA_DOCUMENTO} onChange={handleFileUpload} style={{display:'none'}}/>
            </label>
            <button onClick={extrairDoc} disabled={loadDoc||analisesBloqueado||(!textoDoc.trim()&&!textoMatricula.trim())}
              style={{ flex:2, padding:'10px', background:(textoDoc.trim()||textoMatricula.trim())&&!analisesBloqueado?'#0D63DB':'#e2e8f0', color:(textoDoc.trim()||textoMatricula.trim())&&!analisesBloqueado?'white':'#94a3b8', border:'none', borderRadius:10, fontWeight:700, fontSize:13, cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:7 }}>
              {loadDoc ? <><Loader2 size={15} style={{animation:'spin 1s linear infinite'}}/> Extraindo dados...</> : analisesBloqueado ? <><Lock size={14}/> {ehAmostra ? 'Disponível no Investidor Pro' : 'Limite atingido'}</> : <><Sparkles size={15}/> Extrair dados</>}
            </button>
          </div>
          <div style={{ display:'flex', gap:8, fontSize:11, color:'#94a3b8' }}>
            <Info size={12} style={{flexShrink:0,marginTop:1}}/>
            <span>Cole a URL do lote, faça upload de PDF/TXT ou cole o texto do edital. A IA extrai todos os dados sem armazenar o arquivo.</span>
          </div>
        </div>
      </Section>

      {/* ── ETAPA 1B: MATRÍCULA (Investidor Pro e acima) ── */}
      {['top2','assessorado','clube','analista','advogado','admin'].includes(role) && (
        <Section id="sec-matricula" step="1B" title="Matrícula do Imóvel" icon={ClipboardList} color="#7c3aed" open={openSec.matricula ?? false} onToggle={()=>toggleSec('matricula')} badge="Incluso no Investidor Pro">
          <div style={{ display:'flex', flexDirection:'column', gap:12, paddingTop:14 }}>
            {/* 10/12 (dono): matrícula de leitura ANTES de arrematar — idade da que temos e pedido da
                atualizada pela ONR, para o jurídico. Só equipe; pedir é só admin (gasta créditos). */}
            {['admin','analista','advogado','consultor'].includes(role) && /^[0-9a-f-]{36}$/i.test(String(imovelInicial?.id || '')) && (
              <MatriculaLeitura imovelId={imovelInicial.id} />
            )}
            <div style={{ background:'#ede9fe', border:'1px solid #c4b5fd', borderRadius:10, padding:'10px 14px', fontSize:12, color:'#6d28d9' }}>
              <strong>Investidor Pro:</strong> Cole a matrícula do imóvel junto com o edital. Os dois documentos são extraídos juntos em uma única análise, identificando ônus, usufrutos, hipotecas, alienações e histórico de proprietários.
            </div>
            <textarea value={textoMatricula} onChange={e=>setTextoMatricula(e.target.value)} rows={6}
              placeholder="Cole aqui o texto da matrícula do imóvel (certidão de inteiro teor). A análise identificará automaticamente ônus reais, hipotecas, penhoras, usufrutos, alienação fiduciária e histórico de proprietários..."
              style={{ width:'100%', padding:'12px', border:'1px solid #c4b5fd', borderRadius:10, fontSize:13, color:'#111111', resize:'vertical', boxSizing:'border-box', lineHeight:1.6, fontFamily:'inherit' }}/>
            <label style={{ display:'flex', alignItems:'center', justifyContent:'center', gap:7, padding:'10px', border:'2px dashed #c4b5fd', borderRadius:10, color:'#7c3aed', fontSize:13, fontWeight:600, cursor:'pointer' }}>
              <UploadCloud size={16}/> Upload da matrícula (PDF, foto, Word ou texto)
              <input type="file" accept={ACEITA_DOCUMENTO} onChange={async e => {
                const f = e.target.files[0]; if (!f) return;
                // ERA AQUI o crash de 30/07: `String.fromCharCode(...new Uint8Array(buf))`
                // espalhava cada byte do PDF como argumento e estourava a pilha ("Maximum call
                // stack size exceeded") — a aba morria sem mensagem nenhuma. Agora usa o mesmo
                // conversor em blocos do resto do app, e a falha vira aviso em vez de tela morta.
                try {
                  if (f.type === 'application/pdf') {
                    const b64 = await arquivoParaBase64(f);
                    const ext = await extrairDadosDocumento('', b64).catch(() => null);
                    if (ext?.observacoes) setTextoMatricula(ext.observacoes);
                    else setTextoMatricula(`[PDF matrícula: ${f.name}]`);
                  } else {
                    // 02/10: Word/foto eram lidos com `f.text()` e o campo enchia de lixo binário,
                    // que ia para a IA como "texto da matrícula". Agora: texto real, ou a IA lê a foto.
                    const { texto, temImagem, motivo } = await textoDeArquivo(f);
                    if (texto) setTextoMatricula(texto);
                    else if (temImagem) {
                      const ext = await extrairDadosDeArquivo(f).catch(() => null);
                      setTextoMatricula(ext?.observacoes || `[Matrícula: ${f.name}]`);
                    } else throw new Error(motivo || 'formato não lido');
                  }
                } catch (err) {
                  showMsg('Não consegui ler esse arquivo de matrícula. Tente um PDF menor ou cole o texto.', 'error');
                  reportarErroCliente({ msg: `upload matrícula: ${err?.message || err}`, stack: err?.stack });
                }
              }} style={{display:'none'}}/>
            </label>
          </div>
        </Section>
      )}

      </>)}
      {/* Formulários manuais (CNJ, certidões, dados/custos editáveis) só aparecem se a
          equipe LIGAR "Incluir URL / arquivos" (modoManual) — para leiloeiro não
          integrado ou refino. Por padrão é 1 clique: a IA lê os docs e consulta o CNJ
          e as certidões no servidor, sem tela intermediária. */}
      {relSel === 'documental' && isStaffAnalise && modoManual && !relDocumentalGerado && (<>

      {/* ── ETAPA 1C: CONSULTA JURÍDICA CNJ, apenas roles com CNJ ── */}
      {!temCNJ && (
        <div style={{ padding:'12px 16px', borderRadius:10, background:'#f8fafc', border:'1px solid #e2e8f0', fontSize:13, color:'#64748b', display:'flex', alignItems:'center', gap:10, marginBottom:8 }}>
          <Lock size={15} color="#94a3b8"/>
          <span>Consulta Jurídica CNJ disponível a partir do plano <strong>Investidor Pro</strong>.</span>
          <button onClick={() => nav('/planos')} style={{ marginLeft:'auto', padding:'5px 12px', background:'#0D63DB', color:'white', border:'none', borderRadius:7, fontWeight:700, fontSize:12, cursor:'pointer' }}>Ver planos</button>
        </div>
      )}
      {temCNJ && <Section step="1C" title="Consulta Jurídica, CNJ DataJud" icon={Scale} color="#dc2626"
        open={openSec.cnj ?? false} onToggle={() => toggleSec('cnj')}
        badge="Investidor Pro">

        {!cenario_role_pro.includes(role) ? (
          /* Tela de bloqueio para planos abaixo do Investidor Pro */
          <div style={{ paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ background: '#fef2f2', border: '2px solid #fca5a5', borderRadius: 14, padding: '22px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, textAlign: 'center' }}>
              <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#fee2e2', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Lock size={26} color="#dc2626" />
              </div>
              <div>
                <div style={{ fontWeight: 900, fontSize: 16, color: '#b91c1c', marginBottom: 6 }}>Consulta Jurídica disponível no Investidor Pro</div>
                <div style={{ fontSize: 13, color: '#dc2626', lineHeight: 1.7, maxWidth: 420 }}>
                  Busque o processo judicial pelo número CNJ ou nome da parte diretamente no tribunal. Identifica penhoras, arrestos, hastas públicas e todas as movimentações processuais em tempo real.
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', maxWidth: 360 }}>
                {[
                  'Busca por número do processo (CNJ)',
                  'Busca por nome da parte / executado',
                  'Detecção automática de penhoras e arrestos',
                  'Histórico completo de movimentações',
                  'Adição automática de riscos jurídicos',
                ].map(item => (
                  <div key={item} style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'white', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#334155' }}>
                    <CheckCircle2 size={14} color="#dc2626" /> {item}
                  </div>
                ))}
              </div>
              <button onClick={() => nav('/planos')}
                style={{ padding: '11px 28px', background: '#dc2626', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>
                Conhecer o Investidor Pro
              </button>
            </div>
          </div>
        ) : (
          /* Funcionalidade completa para Investidor Pro+ */
          <div style={{ paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 10, padding: '10px 14px', fontSize: 12, color: '#b91c1c', lineHeight: 1.6 }}>
              <strong>DataJud, CNJ:</strong> Busca o processo diretamente no tribunal do estado informado na Etapa 2. Penhoras e arrestos são adicionados automaticamente como riscos jurídicos.
            </div>

            {/* Formulário de busca */}
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
              <div>
                <label style={{ fontSize: 10, fontWeight: 700, color: '#64748b', display: 'block', marginBottom: 5, textTransform: 'uppercase', letterSpacing: 0.5 }}>Número do Processo (CNJ)</label>
                <input value={cnjNumero} onChange={e => setCnjNumero(e.target.value)}
                  placeholder="0000000-00.0000.8.26.0000"
                  style={{ width: '100%', padding: '9px 11px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, background: 'white', boxSizing: 'border-box' }} />
              </div>
              <div>
                <label style={{ fontSize: 10, fontWeight: 700, color: '#64748b', display: 'block', marginBottom: 5, textTransform: 'uppercase', letterSpacing: 0.5 }}>Nome da Parte / Executado</label>
                <input value={cnjNome} onChange={e => setCnjNome(e.target.value)}
                  placeholder="Nome completo, razão social ou CNPJ"
                  style={{ width: '100%', padding: '9px 11px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, background: 'white', boxSizing: 'border-box' }} />
              </div>
            </div>

            <button onClick={buscarCNJ} disabled={loadCnj || (!cnjNumero.trim() && !cnjNome.trim())}
              style={{ width: '100%', padding: '11px', background: loadCnj ? '#fca5a5' : '#dc2626', color: 'white', border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              {loadCnj ? <><Loader2 size={15} style={{ animation: 'spin 1s linear infinite' }} /> Consultando DataJud...</> : <><Search size={15} /> Buscar no CNJ DataJud</>}
            </button>

            {cnjErro && (
              <div style={{ padding: '10px 14px', background: '#fee2e2', borderRadius: 8, fontSize: 12, color: '#dc2626', display: 'flex', gap: 8 }}>
                <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} /> {cnjErro}
              </div>
            )}

            {/* Resultados */}
            {cnjResultados && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>

                {/* Parecer consolidado */}
                {(() => {
                  const p = cnjResultados.parecer;
                  // FALLBACK NUNCA É VERDE (08/08). Era `|| cores.verde`: qualquer nível que a
                  // tela não conhecesse virava "VIABILIDADE JURÍDICA PRELIMINAR FAVORÁVEL" —
                  // um selo de segurança jurídica dado por desconhecimento. Agora o padrão é o
                  // neutro "não verificado", e verde só sai quando o servidor diz verde.
                  const cores = {
                    vermelho: ['#fef2f2','#dc2626','#fee2e2'],
                    amarelo: ['#fefce8','#d97706','#fef3c7'],
                    verde: ['#f0fdf4','#16a34a','#dcfce7'],
                    nao_verificado: ['#f8fafc','#475569','#e2e8f0'],
                  };
                  const [bg, cor, borda] = cores[p?.nivel] || cores.nao_verificado;
                  return (
                    <div style={{ background: bg, border: `2px solid ${borda}`, borderRadius: 12, padding: '14px 18px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                        {p?.nivel === 'vermelho' ? <ShieldAlert size={18} color={cor} />
                          : p?.nivel === 'amarelo' ? <AlertTriangle size={18} color={cor} />
                          : p?.nivel === 'verde' ? <CheckCircle2 size={18} color={cor} />
                          : <AlertTriangle size={18} color={cor} />}
                        <span style={{ fontWeight: 900, fontSize: 13, color: cor }}>
                          {p?.nivel === 'vermelho' ? 'RISCO ALTO — ATENÇÃO ANTES DE ARREMATAR'
                            : p?.nivel === 'amarelo' ? 'RISCOS A MONITORAR'
                            : p?.nivel === 'verde' ? 'VIABILIDADE JURÍDICA PRELIMINAR FAVORÁVEL'
                            : 'CONSULTA PROCESSUAL PENDENTE — NÃO VERIFICADO'}
                        </span>
                      </div>
                      <p style={{ margin: 0, fontSize: 12, color: cor, lineHeight: 1.7 }}>{p?.texto}</p>
                      {p?.recomendacao && <p style={{ margin: '8px 0 0', fontSize: 11, color: cor, fontStyle: 'italic', lineHeight: 1.6 }}>→ {p.recomendacao}</p>}
                      <div style={{ marginTop: 10, fontSize: 11, color: '#94a3b8' }}>
                        Tribunais consultados: {cnjResultados.tribunais_consultados?.map(t => t.toUpperCase()).join(', ')} · {cnjResultados.total} processo(s) encontrado(s)
                        {cnjResultados.erros?.length > 0 && <span style={{ color: '#f59e0b' }}> · {cnjResultados.erros.length} tribunal(is) indisponível(is)</span>}
                      </div>
                    </div>
                  );
                })()}

                {/* Sem processo na lista: o texto tem de acompanhar o PARECER. Antes afirmava
                    "nenhum processo encontrado" mesmo quando a consulta não tinha acontecido. */}
                {cnjResultados.total === 0 && (
                  <div style={{ padding: '16px', background: '#f8fafc', borderRadius: 10, fontSize: 12, color: '#64748b', textAlign: 'center', lineHeight: 1.6 }}>
                    {cnjResultados.parecer?.nivel === 'verde'
                      ? 'Nenhum processo encontrado nos tribunais consultados. Verifique também no cartório de registro de imóveis.'
                      : (cnjResultados.parecer?.texto || 'Consulta processual pendente.')}
                  </div>
                )}

                {cnjResultados.processos?.map((proc, idx) => (
                  <div key={idx} style={{ border: `2px solid ${proc.tem_bloqueante ? '#fca5a5' : proc.riscos?.length > 0 ? '#fde68a' : '#e2e8f0'}`, borderRadius: 12, overflow: 'hidden' }}>

                    {/* Header do processo */}
                    <div style={{ background: proc.tem_bloqueante ? '#fef2f2' : proc.riscos?.length > 0 ? '#fefce8' : '#f8fafc', padding: '12px 16px', borderBottom: '1px solid #e2e8f0' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                        <Scale size={13} color={proc.tem_bloqueante ? '#dc2626' : '#64748b'} />
                        <span style={{ fontWeight: 800, fontSize: 13, color: '#111111' }}>{proc.numero}</span>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 20, background: '#e2e8f0', color: '#475569' }}>{proc.tribunal}</span>
                        {proc.viaSocio && (
                          <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#dbeafe', color: '#1e40af' }} title="O imóvel está em nome de uma empresa (CNPJ); este processo é do sócio, não da empresa.">👤 sócio: {proc.viaSocio}</span>
                        )}
                        {proc.riscos?.filter(r => r.severidade === 'bloqueante').map(r => (
                          <span key={r.categoria} style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#fee2e2', color: '#dc2626' }}>⛔ {r.categoria}</span>
                        ))}
                        {proc.riscos?.filter(r => r.severidade === 'alerta').map(r => (
                          <span key={r.categoria} style={{ fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 20, background: '#fef3c7', color: '#92400e' }}>⚠ {r.categoria}</span>
                        ))}
                      </div>
                      <div style={{ fontSize: 12, color: '#64748b' }}>
                        {proc.classe}{proc.assuntos ? `, ${proc.assuntos}` : ''} · Fase: <strong>{proc.fase}</strong>
                      </div>
                    </div>

                    <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>

                      {/* KPIs do processo */}
                      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                        {[
                          ['Órgão Julgador', proc.orgao],
                          ['Ajuizado em', proc.data_ajuizamento],
                          ['Última mov.', proc.ultima_atualizacao],
                          proc.valor_causa ? ['Valor da Causa', `R$ ${Number(proc.valor_causa).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`] : null,
                        ].filter(Boolean).map(([l, v]) => (
                          <div key={l} style={{ background: '#f8fafc', borderRadius: 8, padding: '8px 10px' }}>
                            <div style={{ fontSize: 9, color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>{l}</div>
                            <div style={{ fontSize: 11, color: '#334155', fontWeight: 600 }}>{v || '—'}</div>
                          </div>
                        ))}
                      </div>

                      {/* Score de risco */}
                      {proc.score_risco > 0 && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span style={{ fontSize: 11, color: '#64748b', fontWeight: 700, flexShrink: 0 }}>Score de risco:</span>
                          <div style={{ flex: 1, height: 8, background: '#e2e8f0', borderRadius: 4, overflow: 'hidden' }}>
                            <div style={{ height: '100%', width: `${proc.score_risco}%`, background: proc.score_risco >= 70 ? '#dc2626' : proc.score_risco >= 35 ? '#f59e0b' : '#10b981', borderRadius: 4, transition: 'width 0.5s' }} />
                          </div>
                          <span style={{ fontSize: 12, fontWeight: 900, color: proc.score_risco >= 70 ? '#dc2626' : proc.score_risco >= 35 ? '#f59e0b' : '#10b981', flexShrink: 0 }}>{proc.score_risco}/100</span>
                        </div>
                      )}

                      {/* Partes */}
                      {proc.partes?.length > 0 && (
                        <div>
                          <div style={{ fontSize: 10, fontWeight: 800, color: '#0D63DB', textTransform: 'uppercase', marginBottom: 6, letterSpacing: 0.5 }}>Partes Processuais</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {proc.partes.map((parte, i) => (
                              <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '7px 10px', background: i % 2 === 0 ? '#f8fafc' : 'white', borderRadius: 6, fontSize: 12 }}>
                                <User size={12} color="#64748b" style={{ flexShrink: 0, marginTop: 1 }} />
                                <div style={{ flex: 1 }}>
                                  <span style={{ fontWeight: 700, color: '#111111' }}>{parte.nome}</span>
                                  {parte.tipo && <span style={{ color: '#94a3b8', marginLeft: 6, fontSize: 11 }}>({parte.tipo})</span>}
                                  {parte.documento && <span style={{ color: '#64748b', marginLeft: 6, fontSize: 10 }}>{parte.documento}</span>}
                                  {parte.advogados?.length > 0 && (
                                    <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
                                      Adv: {parte.advogados.map(a => `${a.nome}${a.oab ? ` (OAB ${a.oab})` : ''}`).join(', ')}
                                    </div>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Movimentações */}
                      {proc.movimentos?.length > 0 && (
                        <div>
                          <div style={{ fontSize: 10, fontWeight: 800, color: '#dc2626', textTransform: 'uppercase', marginBottom: 6, letterSpacing: 0.5 }}>Movimentações Recentes ({proc.movimentos.length})</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 280, overflowY: 'auto' }}>
                            {proc.movimentos.map((mov, i) => (
                              <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '6px 10px', background: mov.risco === 'bloqueante' ? '#fef2f2' : mov.risco === 'alerta' ? '#fefce8' : i % 2 === 0 ? '#f8fafc' : 'white', borderRadius: 6, fontSize: 11 }}>
                                <div style={{ flexShrink: 0, color: '#94a3b8', fontSize: 10, paddingTop: 1, minWidth: 76 }}>{mov.data}</div>
                                <span style={{ color: mov.risco === 'bloqueante' ? '#dc2626' : mov.risco === 'alerta' ? '#92400e' : '#334155', lineHeight: 1.5 }}>
                                  {mov.risco && <strong>[{mov.risco === 'bloqueante' ? '⛔' : '⚠'}] </strong>}{mov.descricao}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* ── Certidões: CND + PGFN ── */}
            <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.5 }}>
              Certidões Fiscais, CPF ou CNPJ do Executado
            </div>
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '10px 14px', fontSize: 12, color: '#475569' }}>
              Consulta pública na <strong>Receita Federal</strong> (situação cadastral) e <strong>PGFN</strong> (Dívida Ativa da União). Não requer certificado digital.
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                value={certDocumento}
                onChange={e => setCertDocumento(e.target.value)}
                placeholder="CPF (000.000.000-00) ou CNPJ (00.000.000/0000-00)"
                style={{ flex: 1, padding: '9px 11px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13 }}
              />
              <button onClick={buscarCertidoes} disabled={loadCert || !certDocumento.trim()}
                style={{ padding: '9px 16px', background: loadCert ? '#94a3b8' : '#0f172a', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 6 }}>
                {loadCert ? <><Loader2 size={13} style={{ animation: 'spin 1s linear infinite' }} /> Consultando...</> : <><Search size={13} /> Consultar</>}
              </button>
            </div>

            {certErro && (
              <div style={{ padding: '10px 14px', background: '#fee2e2', borderRadius: 8, fontSize: 12, color: '#dc2626', display: 'flex', gap: 8 }}>
                <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} /> {certErro}
              </div>
            )}

            {certResultados && (() => {
              const cores = { vermelho: ['#fef2f2','#dc2626','#fee2e2'], amarelo: ['#fefce8','#d97706','#fef3c7'], verde: ['#f0fdf4','#16a34a','#dcfce7'] };
              const [bg, cor, borda] = cores[certResultados.parecer?.nivel] || cores.verde;
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ background: bg, border: `2px solid ${borda}`, borderRadius: 10, padding: '12px 16px' }}>
                    <div style={{ fontWeight: 800, fontSize: 12, color: cor, marginBottom: 4 }}>
                      {certResultados.parecer?.nivel === 'verde' ? '✅ SITUAÇÃO FISCAL REGULAR' : certResultados.parecer?.nivel === 'amarelo' ? '⚠️ VERIFICAÇÃO PARCIAL' : '🔴 IRREGULARIDADE FISCAL'}
                    </div>
                    <div style={{ fontSize: 12, color: cor }}>{certResultados.parecer?.texto}</div>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
                    {/* Receita Federal */}
                    {certResultados.receita_federal && (
                      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '12px 14px' }}>
                        <div style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>Receita Federal</div>
                        {certResultados.receita_federal.ok ? (
                          <>
                            <div style={{ fontSize: 13, fontWeight: 700, color: '#0f172a', marginBottom: 4 }}>{certResultados.receita_federal.nome || '—'}</div>
                            <div style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: certResultados.receita_federal.regular ? '#16a34a' : '#dc2626' }} />
                              <span style={{ color: certResultados.receita_federal.regular ? '#16a34a' : '#dc2626', fontWeight: 700 }}>{certResultados.receita_federal.situacao}</span>
                            </div>
                            {certResultados.receita_federal.municipio && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>{certResultados.receita_federal.municipio}/{certResultados.receita_federal.uf}</div>}
                          </>
                        ) : (
                          <div style={{ fontSize: 12, color: '#94a3b8' }}>{certResultados.receita_federal.erro || 'Indisponível'}</div>
                        )}
                      </div>
                    )}
                    {/* PGFN */}
                    {certResultados.divida_ativa && (
                      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '12px 14px' }}>
                        <div style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>Dívida Ativa, PGFN</div>
                        {certResultados.divida_ativa.ok ? (
                          <div style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: certResultados.divida_ativa.regular ? '#16a34a' : '#dc2626' }} />
                            <span style={{ color: certResultados.divida_ativa.regular ? '#16a34a' : '#dc2626', fontWeight: 700 }}>{certResultados.divida_ativa.situacao}</span>
                          </div>
                        ) : (
                          <div style={{ fontSize: 12, color: '#94a3b8' }}>{certResultados.divida_ativa.erro || 'Indisponível'}</div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
            </div>

          </div>
        )}

        {/* Nota metodológica do relatório ABERTO (documental/laudo). Fica aqui, e não dentro
            de cada bloco, para o rodapé acompanhar o relatório que o cliente está lendo. */}
        {relSel === 'documental' && parecerDocumental && !parecerDocumental.precisaDocumentos && (
          <NotaMetodologica tipo="documental" dados={parecerDocumental} />
        )}
        {relSel === 'laudo' && laudoEntry?.result && !laudoEntry.result.precisaRelatorios && (
          <NotaMetodologica tipo="laudo" dados={laudoEntry.result} />
        )}
      </Section>}

      {/* ── ETAPA 2: DADOS DO IMÓVEL ── */}
      <Section step="2" title="Dados do Imóvel" icon={Home} color="#111111" open={openSec.dados} onToggle={()=>toggleSec('dados')}
        badge={d.nome ? d.tipo.charAt(0).toUpperCase()+d.tipo.slice(1) : 'Preencha ou extraia do edital'}>
        <div style={{ display:'flex', flexDirection:'column', gap:18, paddingTop:14 }}>

          {/* Identificação */}
          <div>
            <div style={{ fontSize:11, fontWeight:800, color:'#0D63DB', textTransform:'uppercase', letterSpacing:1, marginBottom:10, paddingBottom:6, borderBottom:'2px solid #eff6ff' }}>Identificação</div>
            <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap:12 }}>
              <div style={{ gridColumn:'span 2' }}>
                <Field label="Nome / Referência" name="nome" value={d.nome||''} onChange={upN} ph="Ex: Apt 302 Torre Norte, Rua das Flores"/>
              </div>
              <Field label="Tipo de Imóvel" name="tipo" value={d.tipo} onChange={upN} type="select" opts={TIPO_OPTS}/>
              <Field label="Modalidade" name="origem" value={d.origem||'extrajudicial'} onChange={upN} type="select" opts={[['extrajudicial','Extrajudicial'],['judicial','Judicial']]}/>
              <div style={{ gridColumn:'span 2' }}>
                <Field label="Endereço Completo" name="endereco" value={d.endereco||''} onChange={upN} type="textarea" rows={2} ph="Rua, número, complemento, bairro"/>
              </div>
              <Field label="Nome do Condomínio (se houver)" name="nomeCondominio" value={d.nomeCondominio||''} onChange={upN} ph="Ex: Residencial Park View"/>
              <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 2fr) minmax(0, 1fr)', gap:10 }}>
                <Field label="Cidade" name="cidade" value={d.cidade||''} onChange={upN}/>
                <Field label="UF" name="estado" value={d.estado||''} onChange={upN} ph="SP"/>
              </div>
              <Field label="Objetivo da Compra" name="objetivoCompra" value={d.objetivoCompra} onChange={upN} type="select" opts={[['investimento','Investimento'],['uso_proprio','Uso Próprio']]}/>
              <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr)', gap:10 }}>
                <Field label="Leiloeiro" name="leiloeiro" value={d.leiloeiro||''} onChange={upN}/>
                <Field label="Data do Leilão" name="dataLeilao" value={d.dataLeilao||''} onChange={upN} type="date"/>
              </div>
            </div>
          </div>

          {/* Valores */}
          <div>
            <div style={{ fontSize:11, fontWeight:800, color:'#10b981', textTransform:'uppercase', letterSpacing:1, marginBottom:10, paddingBottom:6, borderBottom:'2px solid #f0fdf4' }}>Valores do Leilão</div>
            <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'repeat(3, minmax(0, 1fr))', gap:12 }}>
              <Field label="Avaliação do Edital (R$)" name="valorAvaliacao" value={d.valorAvaliacao||0} onChange={upN} type="number" prefix="R$"/>
              <Field label="Lance / Arrematação (R$)" name="valorArrematacao" value={d.valorArrematacao||0} onChange={upN} type="number" prefix="R$"/>
              <div style={{ background:'#fef3c7', borderRadius:10, padding:'10px 12px' }}>
                <div style={{ fontSize:10, color:'#92400e', fontWeight:700, textTransform:'uppercase', marginBottom:4 }}>Desconto</div>
                <div style={{ fontSize:26, fontWeight:900, color:descontoArremate>30?'#16a34a':'#d97706' }}>{fmtPct(descontoArremate)}</div>
                <div style={{ fontSize:10, color:'#92400e' }}>sobre avaliação</div>
              </div>
              <Field label="Área Privativa (m²)" name="areaM2" value={d.areaM2||0} onChange={upN} type="number"/>
              <Field label="Área Terreno (m²)" name="areaTerrenoM2" value={d.areaTerrenoM2||0} onChange={upN} type="number"/>
              <Field label="Preço de Mercado / VGV (R$)" name="valorMercado" value={d.valorMercado||0} onChange={upN} type="number" prefix="R$"/>
            </div>
          </div>

          {/* Custos */}
          <div>
            <div style={{ fontSize:11, fontWeight:800, color:'#8b5cf6', textTransform:'uppercase', letterSpacing:1, marginBottom:10, paddingBottom:6, borderBottom:'2px solid #ede9fe' }}>Custos e Encargos</div>
            <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'repeat(3, minmax(0, 1fr))', gap:12 }}>
              {/* `??`, não `||`: em venda direta/licitação a comissão é legitimamente 0 (linha
                  ~231) e o `||` mostrava 5% no campo enquanto a conta usava 0 — o cliente lia
                  uma premissa e o relatório aplicava outra. O ITBI caía para 3 aqui e nascia 5
                  no estado inicial; a régua única é a de src/lib/rentabilidade.js. */}
              <Field label="Taxa Leiloeiro (%)" name="taxaLeiloeiroPercentual" value={d.taxaLeiloeiroPercentual ?? COMISSAO_LEILOEIRO_PCT} onChange={upN} type="number"/>
              {/* Desconto para pagamento à vista oferecido pelo VENDEDOR (ex.: Bradesco 10%). Só o cenário à vista o usa. */}
              <Field label="Desconto à vista (%)" name="descontoAVistaPercentual" value={d.descontoAVistaPercentual || 0} onChange={upN} type="number"/>
              <Field label="ITBI + Registro (%)" name="itbiPercentual" value={d.itbiPercentual ?? ITBI_REGISTRO_PCT} onChange={upN} type="number"/>
              {/* Honorários BidPro (taxa de ÊXITO do escritório, partilhada com jurídico/
                  analista quando ativos): 10% por padrão, aplica-se a TODO arremate
                  (judicial E extrajudicial), NÃO é sucumbência. Editável; entra nos
                  aportes e na viabilidade. */}
              <Field label="Honorários BidPro / êxito (%)" name="honorariosPercentual"
                value={d.honorariosPercentual != null ? d.honorariosPercentual : 10}
                onChange={upN} type="number"/>
              {/* Taxa administrativa do leilão (% além do leiloeiro, comum na Superbid)
                  e despesas administrativas (valor fixo, raras). Constam no EDITAL. */}
              <Field label="Taxa Administrativa (%)" name="taxaAdministrativaPercentual" value={d.taxaAdministrativaPercentual||0} onChange={upN} type="number"/>
              <Field label="Despesas Administrativas (R$)" name="despesasAdministrativas" value={d.despesasAdministrativas||0} onChange={upN} type="number"/>
              <Field label="IPTU Mensal (R$)" name="iptuMensal" value={d.iptuMensal||0} onChange={upN} type="number"/>
              <Field label="Condomínio (R$)" name="condominioMensal" value={d.condominioMensal||0} onChange={upN} type="number"/>
              <Field label="Débitos Assumidos (R$)" name="debitosAssumidos" value={d.debitosAssumidos||0} onChange={upN} type="number"/>
              <Field label="Reforma / Retrofit (R$)" name="manutencaoEstimada" value={d.manutencaoEstimada||0} onChange={upN} type="number"/>
              <Field label="Prazo Reforma (meses)" name="prazoReformaMeses" value={d.prazoReformaMeses||3} onChange={upN} type="number"/>
              {d.origemPrazoReforma === ORIGEM_REFORMA && (
                <div style={{ gridColumn:'1 / -1', fontSize:11, color:'#1d4ed8', lineHeight:1.5 }}>
                  Prazo da reforma: {ROTULO_ORIGEM_REFORMA}, pelo cenário conservador. Troque quando tiver o seu.
                </div>
              )}
              <Field label="Prazo p/ Venda (meses)" name="prazoVendaMeses" value={d.prazoVendaMeses||12} onChange={upN} type="number"/>
              <Field label="Laudêmio (R$)" name="laudemio" value={d.laudemio||0} onChange={upN} type="number"/>
              <Field label="Foreiro (R$)" name="foreiro" value={d.foreiro||0} onChange={upN} type="number"/>
              <Field label="Locação Ref. Mensal (R$)" name="valorLocacao" value={d.valorLocacao||0} onChange={upN} type="number"/>
            </div>
          </div>

          {/* Financiamento */}
          <div>
            <div style={{ fontSize:11, fontWeight:800, color:'#f59e0b', textTransform:'uppercase', letterSpacing:1, marginBottom:10, paddingBottom:6, borderBottom:'2px solid #fef3c7' }}>Financiamento</div>
            <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'repeat(4, minmax(0, 1fr))', gap:12 }}>
              <div style={{ gridColumn: isMobile ? 'span 2' : 'span 4', background:'#fff7ed', border:'1px solid #fed7aa', borderRadius:10, padding:'10px 14px', display:'flex', justifyContent:'space-between', alignItems:'center', flexWrap:'wrap', gap:8 }}>
                <span style={{ fontSize:12, fontWeight:700, color:'#c2410c' }}>Condição de Pagamento</span>
                <select value={d.somenteAVista?'sim':'nao'} onChange={e=>up('somenteAVista',e.target.value==='sim')}
                  style={{ fontSize:12, fontWeight:700, border:'1px solid #fed7aa', borderRadius:8, padding:'5px 10px', background:'white', color:'#c2410c' }}>
                  <option value="nao">Aceita Financiamento / Alavancado</option>
                  <option value="sim">Exclusivamente À Vista</option>
                </select>
              </div>
              <Field label="Sinal (%)" name="sinalPercentual" value={d.sinalPercentual ?? 5} onChange={upN} type="number"/>
              <Field label="Prazo (meses)" name="prazoMeses" value={d.prazoMeses ?? 360} onChange={upN} type="number"/>
              {/* `?? 12`, não `|| 12` (12/09): parcelamento judicial (art. 895 CPC) grava
                  cetAnual=0 de propósito (sem juros, só correção monetária) — `||` trataria o
                  zero LEGÍTIMO como "vazio" e mostraria 12% na tela mesmo a conta usando 0%,
                  exatamente a confusão que motivou este default existir. */}
              <Field label="CET / Juros a.a. (%)" name="cetAnual" value={d.cetAnual ?? 12} onChange={upN} type="number"/>
              <div>
                <label style={lbl}>Tabela</label>
                <div style={{ display:'flex', gap:6 }}>
                  {[['sac','SAC'],['price','PRICE']].map(([v,l])=>(
                    <button key={v} onClick={()=>up('tabelaAmortizacao',v)}
                      style={{ flex:1, padding:'9px', border:'none', borderRadius:8, background:(d.tabelaAmortizacao||'sac')===v?'#111111':'#f1f5f9', color:(d.tabelaAmortizacao||'sac')===v?'white':'#64748b', fontWeight:700, fontSize:12, cursor:'pointer' }}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Riscos jurídicos: NÃO se digita mais. A análise Documental + Processo lê
              os documentos e consulta as integrações (CNJ + certidões) e preenche os
              riscos sozinha — basta gerar o relatório. Mantemos só as notas de visita. */}
          <div>
            <Field label="Observações / Notas de Visita (opcional)" name="observacoes" value={d.observacoes||''} onChange={upN} type="textarea" rows={3} ph="Anotações de visita, pontos de atenção, potencial de negociação..."/>
          </div>
          {/* Lançamentos financeiros NÃO pertencem à análise (que é de ORIENTAÇÃO).
              O lançamento real acontece no fluxo de ACOMPANHAMENTO pós-arrematação
              (tela do Caso/Guia). Removido daqui para não confundir. */}
        </div>
      </Section>

      </>)}

      {relSel === 'mercado' && (
        <div style={{ background:'linear-gradient(135deg,#0B48A6,#0D63DB)', borderRadius:16, padding:'18px 22px', color:'white' }}>
          <div style={{ fontSize:11, fontWeight:800, letterSpacing:1, textTransform:'uppercase', opacity:0.85 }}>Relatório · BidPro Brasil</div>
          <div style={{ fontSize:18, fontWeight:900, marginTop:2 }}>Mercadológico e Viabilidade Financeira</div>
          <div style={{ fontSize:12, opacity:0.9, marginTop:4 }}>{d.nome||'Imóvel'}{[d.cidade,d.estado].filter(Boolean).length ? ` · ${[d.cidade,d.estado].filter(Boolean).join(', ')}` : ''}{descontoPrincipal>0 ? ` · Desconto ${fmtPct(descontoPrincipal)}${descontoPrincipalVsMercado ? ' vs mercado' : ''}` : ''}</div>
        </div>
      )}
      {relSel === 'mercado' && (<>

      <div style={{ display:'flex', flexDirection:'column', gap:14, marginTop:14 }}>
        {/* ── VALORES DE REFERÊNCIA (topo): avaliação do leilão + lance mínimo da
             praça + venda estimada no mercado. Os 3 números que o leigo compara. ── */}
        {(() => {
          const area = Number(d.areaM2) || (tipoPorTerreno ? Number(d.areaTerrenoM2) : 0) || 0;
          // 'matricula' | 'acervo' | 'informada' | 'cliente' — gravado pelo gerador.
          const fonteArea = mercado?.metodologia?.area?.fonte || null;
          const pm2 = precoM2DoRelatorio(mercado);
          const valorMedia = pm2 && area ? Math.round(pm2 * area) : (Number(d.valorMercado) || 0);
          // 15/11 (arena, Fase 2): sem ×0,9 aqui — "venda estimada no mercado" é o valor de mercado; o desconto de 10% é
          // a premissa de venda, mostrada logo abaixo ("valor sugerido de venda") e usada UMA vez na projeção.
          const sugerido = Number(d.valorMercado) || valorMedia || 0;
          const vAval = Number(d.valorAvaliacao) || 0;
          const vArr = Number(d.valorArrematacao) || 0;
          if (!valorMedia && !sugerido && !vAval && !vArr) return null;
          const descAval = vAval > 0 && vArr > 0 ? (1 - vArr / vAval) * 100 : 0;
          // Quantas amostras de VENDA compõem o preço médio (transparência do tíquete)
          // e quanto a venda estimada fica abaixo dessa média (cálculo explícito).
          const nAmostras = vendasDe(mercado).length
            || Number(mercado?.totalAmostrasVenda) || (mercado?.vendas?.length || 0)
            || totalAmostrasDe(mercado);
          const descSugerido = valorMedia > 0 && sugerido > 0 ? Math.round((1 - sugerido / valorMedia) * 100) : 0;
          const card = { background:'rgba(255,255,255,0.12)', borderRadius:12, padding:'12px 14px' };
          const rot = { fontSize:10, opacity:0.85, fontWeight:700, textTransform:'uppercase', letterSpacing:0.5, marginBottom:4 };
          const num = { fontSize:22, fontWeight:900 };
          const sub = { fontSize:10, opacity:0.8, marginTop:2, lineHeight:1.4 };
          return (
            <div style={{ background:'linear-gradient(135deg,#0B48A6,#0D63DB)', borderRadius:16, padding: isMobile?'16px':'18px 22px', color:'white' }}>
              <div style={{ fontSize:11, fontWeight:800, letterSpacing:1, textTransform:'uppercase', opacity:0.85, marginBottom:10 }}>Valores de referência</div>
              <div style={{ display:'grid', gridTemplateColumns: isMobile?'minmax(0, 1fr)':'repeat(3, minmax(0, 1fr))', gap:12 }}>
                <div style={card}>
                  <div style={rot}>Avaliação do leilão</div>
                  <div style={num}>{vAval>0 ? `R$ ${fmt(vAval)}` : 'Não informada'}</div>
                  <div style={sub}>{vAval>0 ? 'valor que o leilão atribuiu ao imóvel' : 'o leilão não divulgou avaliação; a análise usa o valor de mercado'}</div>
                </div>
                {/* ⚠️ 29/08 — O CARD MOSTRAVA A PRAÇA MAIS DESCONTADA COM O RÓTULO "PRAÇA ATUAL".
                    Um número certo com o nome errado — a forma nº 10 do CLAUDE.md dentro da tela
                    do cliente. As duas praças respondem perguntas diferentes e AMBAS importam:
                      • atual por data  → por quanto se lança HOJE (é o que este card promete)
                      • mais descontada → quanto pode render (regra do dono, 07/08: as projeções
                        do relatório saem sobre a praça mais descontada)
                    Num lote com 1ª a R$ 340.000 em 05/09 e 2ª a R$ 170.000 em 20/09, hoje se
                    lança 340 mil e a projeção olha os 170. Por isso o card passa a mostrar a
                    ATUAL e a DIZER, na mesma caixa, que a análise usou a outra — senão o leitor
                    vê dois números diferentes na mesma página e conclui que um deles está errado.
                    `d.valorArrematacao` NÃO muda: ele alimenta ROI/TIR/teto, e mexer nele
                    reverteria a decisão de 07/08 por um efeito de rótulo. */}
                {(() => {
                  const pAtual = pracaAtualPorData(imovelInicial || {});
                  const vAtual = pAtual.valor || vArr;
                  const divergem = pAtual.valor > 0 && vArr > 0 && Math.round(pAtual.valor) !== Math.round(vArr);
                  const descAtual = vAval > 0 && vAtual > 0 ? (1 - vAtual / vAval) * 100 : 0;
                  const dataFmt = pAtual.data ? String(pAtual.data).slice(0, 10).split('-').reverse().join('/') : null;
                  const nomePraca = pAtual.temDuas ? (pAtual.n === 2 ? '2ª praça' : '1ª praça') : 'praça única';
                  return (
                    <div style={card}>
                      <div style={rot}>Lance mínimo (praça atual)</div>
                      <div style={num}>{vAtual>0 ? `R$ ${fmt(vAtual)}` : '—'}</div>
                      <div style={sub}>
                        {vAtual>0 ? `${nomePraca}${dataFmt ? ` · ${dataFmt}` : ''}` : 'ponto de partida do lance'}
                        {descAtual>0 ? ` · ${fmtPct(descAtual)} abaixo da avaliação` : ''}
                        {divergem ? ` — a análise projeta sobre a praça mais descontada (R$ ${fmt(vArr)})` : ''}
                      </div>
                    </div>
                  );
                })()}
                <div style={{ ...card, background:'rgba(167,243,208,0.18)' }}>
                  <div style={rot}>Venda estimada no mercado</div>
                  <div style={{ ...num, color:'#a7f3d0' }}>{sugerido>0 ? `R$ ${fmt(sugerido)}` : '—'}</div>
                  <div style={sub}>quanto tende a vender no mercado (conservador)</div>
                </div>
              </div>
              {/* VALOR SUGERIDO DE VENDA (12/09, pedido do dono na simulação de redesign): a conta
                  de lucro/ROI (calculosMercado, `valorRef = isUsoProprio ? vMercado : vMercado*0.90`)
                  já assume vender 10% abaixo da "venda estimada" acima — para sair mais rápido —,
                  mas essa premissa nunca aparecia como número visível: ficava escondida dentro do
                  lucro projetado. Só mostra quando difere de verdade do card acima (>1%); quando
                  `sugerido` já É o valor com desconto (ex.: vindo de d.valorMercado já ajustado),
                  repetir o mesmo número na tela seria a duplicação que este ajuste existe pra evitar.
                  BASE = `sugerido` (o valor JÁ adotado/exibido), NUNCA `valorMedia` (a média bruta
                  de `mercado.precoMedioM2`) — achado real, mesma sessão: quando o valor final vem
                  REFINADO por tipo (`mercado.consolidado.precoMedioM2`, avaliador type-correct),
                  ele diverge do `precoMedioM2` bruto do topo, e usar o bruto aqui produziu um
                  "sugerido" MAIOR que a própria venda estimada (R$ 17,6 milhões contra R$ 7,8
                  milhões de mercado) — o oposto do que "10% abaixo" promete. */}
              {(() => {
                if (!(sugerido > 0)) return null;
                const valorVendaSugerida = Math.round(sugerido * 0.9);
                return (
                  <div style={{ marginTop:10, background:'rgba(255,255,255,0.10)', borderRadius:10, padding:'10px 14px', display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:8 }}>
                    <span style={{ fontSize:11.5, opacity:0.9 }}>Valor sugerido de venda (10% abaixo do mercado, para vender mais rápido — é a premissa usada no lucro projetado)</span>
                    <span style={{ fontSize:15, fontWeight:900 }}>R$ {fmt(valorVendaSugerida)}</span>
                  </div>
                );
              })()}
              {areaSuspeita ? (
                <div style={{ fontSize:10.5, marginTop:10, lineHeight:1.5, background:'rgba(250,204,21,0.16)', border:'1px solid rgba(250,204,21,0.55)', borderRadius:8, padding:'8px 10px' }}>
                  {/* 15/08: este aviso IMPRIMIA a área implícita como se fosse a metragem do
                      imóvel ("indicam cerca de 129 m² privativos"). Ela não é medida de
                      lugar nenhum — é `avaliação ÷ R$/m² dos comparáveis`, uma conta que só
                      vale se os dois números estiverem certos. Um lote de 396 m² com
                      construção de 236 m² pela matrícula aparecia como "129 m²", e o número
                      derivado foi lido como leitura do documento. Agora o aviso diz o que
                      sabe (a área do anúncio não se sustenta) sem afirmar o que não sabe. */}
                  ⚠️ A área informada ({fmt(area)} m²) <strong>não foi confirmada na matrícula</strong> e parece ser a área <strong>total/terreno</strong>, não a construída: os comparáveis da região (R$ {fmt(pm2)}/m²) são incompatíveis com ela. <strong>Não estimamos a metragem real aqui</strong> — para isso é preciso ler a matrícula. Gere o <strong>relatório documental</strong> deste imóvel (a matrícula é lida por lá) ou informe a <strong>Área Construída/Privativa (m²)</strong> do edital. Enquanto isso, a análise usa a <strong>avaliação do leilão</strong> como referência, sem multiplicar o R$/m² pela área total.
                </div>
              ) : mercado?.fonteEstimativa === 'indice_bidpro' ? (
                <div style={{ fontSize:10.5, opacity:0.85, marginTop:10, lineHeight:1.5 }}>
                  Base de mercado: <strong>Índice BidPro</strong> (base própria da região) — sem anúncios comparáveis ativos no momento; a conta de comparáveis não se aplica.
                </div>
              ) : semAreaConstruida ? null : mercado?.consolidado?.baseCalculo ? (
                <div style={{ fontSize:10.5, opacity:0.85, marginTop:10, lineHeight:1.5 }}>
                  Base de mercado ({(mercado?.consolidado?.unidadeValor || '').replace(/_/g,' ') || 'por tipo'}): {mercado.consolidado.baseCalculo}.{fraseOrigemAmostras(mercado, d.cidade, nAmostras)} Valor conservador para revenda em prazo saudável.
                  {mercado?.consolidado?.terrenoExcedente?.haExcedente && !mercado.consolidado.terrenoExcedente.avaliado && (
                    <div style={{ marginTop:6, background:'rgba(250,204,21,0.16)', border:'1px solid rgba(250,204,21,0.55)', borderRadius:8, padding:'6px 9px' }}>
                      ⚠️ {fraseTerrenoExcedente(mercado.consolidado.terrenoExcedente)}
                    </div>
                  )}
                </div>
              ) : valorMedia>0 && (
                <div style={{ fontSize:10.5, opacity:0.8, marginTop:10, lineHeight:1.5 }}>
                  Base de mercado: {pm2 && area ? `R$ ${fmt(pm2)}/m² × ${fmt(area)} m² = R$ ${fmt(valorMedia)}` : `R$ ${fmt(valorMedia)}`}{nAmostras > 0 ? ` — média de ${nAmostras} anúncio${nAmostras > 1 ? 's' : ''} comparáve${nAmostras > 1 ? 'is' : 'l'} (mesmo condomínio/endereço + raio de ~1 km)` : ' (média dos anúncios)'}.{descSugerido > 0 ? ` A venda estimada (R$ ${fmt(sugerido)}) fica ${descSugerido}% abaixo dessa média — margem conservadora para revenda em prazo saudável.` : ' A venda estimada aplica margem conservadora para revenda em prazo saudável.'}
                </div>
              )}
              {/* ORIGEM DA METRAGEM — sempre declarada (15/08).
                  O gerador já gravava `metodologia.area.fonte`, e o comentário dele dizia que
                  'acervo'/'informada' seria "declarado ao cliente como o que é: a área do
                  anúncio, a confirmar na matrícula". Só que essa declaração NUNCA chegou à
                  tela: o campo era gravado e nunca lido aqui. Resultado prático — a metragem
                  do anúncio aparecia com a mesma cara de um dado conferido, e todo o valor de
                  mercado pendura nela. O aviso de área suspeita acima só dispara quando os
                  comparáveis passam de 3x; abaixo disso o erro passava inteiramente calado. */}
              {!areaSuspeita && area > 0 && fonteArea !== 'matricula' && (
                <div style={{ fontSize:10.5, opacity:0.75, marginTop:6, lineHeight:1.5 }}>
                  Metragem de {fmt(area)} m² {fonteArea === 'cliente' ? 'informada por você' : fonteArea === 'edital' ? 'lida no edital do leilão' : fonteArea === 'laudo' ? 'lida no laudo de avaliação' :'conforme o anúncio do leiloeiro'} — <strong>não confirmada na matrícula</strong>. O valor de mercado é calculado sobre ela; o relatório documental lê a matrícula e confirma a área real.
                </div>
              )}
            </div>
          );
        })()}
        {/* ── FALTA A ÁREA CONSTRUÍDA (23/12): achamos o preço do m² e nenhum documento diz a metragem da casa. Antes a
            tela só mostrava "—" e ninguém entendia por que as contas não saíram. ── */}
        {semAreaConstruida && !gerandoMercado && (
          <div style={{ background:'#fffbeb', border:'2px solid #f59e0b', borderRadius:14, padding:'16px 18px', color:'#78350f', lineHeight:1.6 }}>
            <div style={{ fontSize:15, fontWeight:900, color:'#92400e', marginBottom:4 }}>Falta só a área construída para fechar as contas</div>
            <div style={{ fontSize:13 }}>
              {Number(mercado?.precoMedioM2) > 0 && <>Encontramos o preço da região: <strong>R$ {fmt(mercado.precoMedioM2)} por m²</strong>. </>}
              Não encontramos a metragem construída nos documentos deste leilão{Number(d.areaTerrenoM2) > 0 ? <> (só a do terreno: {fmt(d.areaTerrenoM2)} m²)</> : null}. Sem ela não dá para calcular valor de mercado, lucro e teto de lance, e não vamos inventar um número. O carnê do IPTU e o cadastro da prefeitura costumam informar.
            </div>
            <div style={{ display:'flex', gap:8, flexWrap:'wrap', alignItems:'center', marginTop:10 }}>
              <input type="number" min="5" inputMode="decimal" aria-label="Área construída em metros quadrados" placeholder="Área construída (m²)" value={areaDigitada} onChange={e => setAreaDigitada(e.target.value)}
                style={{ padding:'9px 12px', border:'1px solid #fcd34d', borderRadius:8, fontSize:14, width:190 }}/>
              <button disabled={!(Number(areaDigitada) >= 5)} onClick={() => { const areaM2 = Number(areaDigitada); up('areaM2', areaM2); gerarRelMercado({ areaM2 }); }}
                style={{ padding:'9px 16px', background: Number(areaDigitada) >= 5 ? '#d97706' : '#d6d3d1', color:'white', border:'none', borderRadius:8, fontWeight:800, fontSize:13, cursor: Number(areaDigitada) >= 5 ? 'pointer' : 'not-allowed' }}>
                Calcular com esta metragem
              </button>
            </div>
          </div>
        )}
        {/* ── CUSTOS DO EDITAL APLICADOS NA PROJEÇÃO: o cliente precisa saber que a conta
            mudou por causa do DOCUMENTO (e não por um ajuste invisível do sistema). ── */}
        {custosEdital?.aplicados?.length > 0 && (
          <div style={{ background:'#ecfdf5', border:'1px solid #a7f3d0', borderRadius:14, padding:'12px 16px', fontSize:12.5, color:'#065f46', lineHeight:1.6 }}>
            <strong>Projeção ajustada pelo edital:</strong> lemos o documento do lote antes da pesquisa e aplicamos {custosEdital.aplicados.join(', ')} nos campos da viabilidade. Os números acima já consideram esses custos. Confira no edital e ajuste manualmente se divergir.
          </div>
        )}
        {/* ── CONDIÇÕES LIDAS NO EDITAL (extrato determinístico do servidor): praças com
            valores/datas + forma de pagamento, direto do DOCUMENTO do lote. ── */}
        {(mercado?.condicoesEdital && ((mercado.condicoesEdital.pracas || []).some(p => p.valor > 0 || p.data) || mercado.condicoesEdital.formaPagamento || mercado.condicoesEdital.custos)) && (() => {
          const ce = mercado.condicoesEdital;
          // O link do edital identifica o leiloeiro (25/10): só plano pago. Relatório antigo sem `fonte` cai no link
          // do lote que a view mascarada já entrega a quem paga — sem leitura extra.
          const linkEditalVer = verLeiloeiro ? (ce.fonte || imovelInicial?.linkEdital || null) : null;
          const pr = (ce.pracas || []).filter(p => p.valor > 0 || p.data);
          const dataBr = (d) => (d ? String(d).split('-').reverse().join('/') : null);
          // Custos e encargos que o servidor leu no edital. Os RECORRENTES já foram
          // aplicados na projeção (ver aviso acima); os DÉBITOS em aberto ficam aqui como
          // informação — quem os assume depende de cláusula do edital, então não entram
          // sozinhos na conta.
          const cst = ce.custos || {};
          const cmEd = ce.regrasOrigem === 'padrao_leiloeiro' ? 0 : Number(ce.regrasPagamento?.comissaoPct) || 0;
          const custoLinhas = [
            cmEd > 0 && `Comissão do leiloeiro: ${String(cmEd).replace('.', ',')}%`,
            Number(cst.taxaAdmPct) > 0 && `Taxa administrativa: ${String(cst.taxaAdmPct).replace('.', ',')}%`,
            Number(cst.despesasAdm) > 0 && `Despesas administrativas: R$ ${fmt(cst.despesasAdm)}`,
            Number(cst.iptuMensal) > 0 ? `IPTU: R$ ${fmt(cst.iptuMensal)}/mês`
              : (Number(cst.iptuAnual) > 0 && `IPTU: R$ ${fmt(cst.iptuAnual)}/ano`),
            Number(cst.condominioMensal) > 0 && `Condomínio: R$ ${fmt(cst.condominioMensal)}/mês`,
          ].filter(Boolean);
          const debitoLinhas = [
            Number(cst.iptuDebito) > 0 && `IPTU em aberto: R$ ${fmt(cst.iptuDebito)}`,
            Number(cst.condominioDebito) > 0 && `Condomínio em aberto: R$ ${fmt(cst.condominioDebito)}`,
          ].filter(Boolean);
          return (
            <div style={{ background:'#f0f9ff', border:'1px solid #bae6fd', borderRadius:14, padding:'14px 18px' }}>
              <div style={{ fontSize:11, fontWeight:800, letterSpacing:1, textTransform:'uppercase', color:'#0369a1', marginBottom:8 }}>Condições lidas no edital</div>
              {pr.length > 0 && (
                <div style={{ display:'flex', gap:14, flexWrap:'wrap', marginBottom: ce.formaPagamento ? 8 : 0 }}>
                  {pr.map(p => (
                    <div key={p.n} style={{ fontSize:13, color:'#0c4a6e' }}>
                      <strong>{p.n}ª praça:</strong> {p.valor > 0 ? `R$ ${fmt(p.valor)}` : (ce.valoresDesatualizados ? 'valor desatualizado no documento — use o lance mínimo do anúncio' : 'valor no edital')}{p.data ? ` · ${dataBr(p.data)}` : ''}
                      {/* `estimado` (03/09): o PDF está desatualizado, mas o valor foi CRUZADO com o
                          anúncio atual (avaliação/lance mínimo vigentes) em vez de só descartado —
                          rótulo deixa claro que não é uma leitura literal do documento. */}
                      {p.estimado === 'avaliacao_atual' && <span style={{ fontSize:11, color:'#64748b' }}> (estimado: avaliação atual, mínimo legal)</span>}
                      {p.estimado === 'anuncio_atual' && <span style={{ fontSize:11, color:'#64748b' }}> (estimado: lance mínimo do anúncio)</span>}
                    </div>
                  ))}
                </div>
              )}
              {ce.formaPagamento && (
                <div style={{ fontSize:12, color:'#0c4a6e', lineHeight:1.55 }}><strong>Pagamento (edital):</strong> {ce.formaPagamento}</div>
              )}
              {custoLinhas.length > 0 && (
                <div style={{ fontSize:12, color:'#0c4a6e', lineHeight:1.55, marginTop:8 }}>
                  <strong>Custos declarados:</strong> {custoLinhas.join(' · ')}
                </div>
              )}
              {debitoLinhas.length > 0 && (
                <div style={{ fontSize:12, color:'#9a3412', lineHeight:1.55, marginTop:6, background:'#fff7ed', border:'1px solid #fed7aa', borderRadius:10, padding:'8px 10px' }}>
                  <strong>Débitos em aberto no documento:</strong> {debitoLinhas.join(' · ')}.{' '}
                  {(() => {
                    const tot = (Number(cst.iptuDebito) || 0) + (Number(cst.condominioDebito) || 0);
                    const lance = Number(d.valorArrematacao) || Number(d.valorMinimo) || 0;
                    const cit = cst.responsabilidadeTrecho ? <> Edital: <em>"…{String(cst.responsabilidadeTrecho).slice(0, 220)}…"</em></> : null;
                    // 28/11: o mesmo critério da projeção (acima) — maior que o imóvel não foi somado; diz isso.
                    const refDeb = Math.max(Number(d.valorAvaliacao) || 0, Number(d.valorMercado) || 0);
                    if (refDeb > 0 && tot > refDeb) return <><strong>Valor a conferir</strong> — maior que o valor do próprio imóvel; costuma ser de outro lote do mesmo edital ou o valor do processo. Não foi somado à projeção: confirme o débito no edital ou na certidão e, se for real, lance em "Débitos assumidos".{cit}</>;
                    if (cst.responsabilidadeDebitos === 'arrematante') return <><strong>Por conta do arrematante</strong> — já somados à projeção em "Débitos assumidos".{cit}</>;
                    if (cst.responsabilidadeDebitos === 'subrogacao') {
                      if (!(lance > 0)) return <><strong>Sub-rogados no preço</strong> (pagos com o valor da arrematação).{cit}</>;
                      return tot <= lance
                        ? <><strong>Sub-rogados no preço:</strong> o lance de R$ {fmt(lance)} cobre os R$ {fmt(tot)} — nada fica com o arrematante.{cit}</>
                        : <><strong>Sub-rogados no preço, mas o lance de R$ {fmt(lance)} não cobre:</strong> o saldo de R$ {fmt(tot - lance)} pode recair sobre o arrematante e foi somado à projeção.{cit}</>;
                    }
                    if (cst.responsabilidadeDebitos === 'ambigua') return <>O edital traz cláusulas nos dois sentidos (sub-rogação e responsabilidade do arrematante) — o <strong>relatório documental</strong> decide qual vale para estes débitos.{cit}</>;
                    return <>O edital não diz quem paga: o <strong>relatório documental</strong> lê a cláusula; se for do arrematante, lance o valor em "Débitos assumidos".</>;
                  })()}
                </div>
              )}
              {ce.identidade?.nomeCondominio && (
                <div style={{ fontSize:11.5, color:'#0c4a6e', marginTop:6 }}><strong>Empreendimento no documento:</strong> {ce.identidade.nomeCondominio} — usado como âncora da pesquisa de comparáveis.</div>
              )}
              <div style={{ fontSize:10.5, color:'#64748b', marginTop:8 }}>Extraído automaticamente do edital do lote — confirme no documento antes do lance{linkEditalVer ? <> (<a href={hrefDoc(linkEditalVer)} target="_blank" rel="noreferrer" style={{ color:'#0369a1' }}>abrir edital</a>)</> : null}.</div>
            </div>
          );
        })()}
        {/* ── CUSTO TOTAL ESTIMADO DO ARREMATE (25/10, aprovado pelo dono a partir da pesquisa de mercado) ──
            O leigo compara o LANCE com o preço de mercado e esquece o que vem junto. Só reaproveita o que este
            relatório JÁ calculou (mesma régua da tabela de viabilidade: `metricas`) — nenhuma IA, nenhum custo.
            Componente desconhecido aparece como "não informado", NUNCA como R$ 0: zero aqui seria a forma nº 4 do
            CLAUDE.md (o vazio entregue como resposta), e o leitor somaria um custo que não sabemos. */}
        {(() => {
          const lance = Number(metricas?.vArremate) || Number(d.valorArrematacao) || 0;
          if (!(lance > 0)) return null;
          const ceC = mercado?.condicoesEdital || null;
          // 15/11 (arena, Fase 2): "lido no edital" só quando a regra veio do EDITAL — título do anúncio e documental (IA)
          // também preenchiam `regrasPagamento.comissaoPct` e saíam com o mesmo rótulo.
          const comEdital = ceC && (!ceC.regrasOrigem || ceC.regrasOrigem === 'edital') ? Number(ceC.regrasPagamento?.comissaoPct) || 0 : 0;
          const pctCom = Number(d.taxaLeiloeiroPercentual ?? COMISSAO_LEILOEIRO_PCT);
          const pctItbi = Number(d.itbiPercentual ?? ITBI_REGISTRO_PCT);
          const pctTxt = (v) => String(v).replace('.', ',');
          const linhas = [
            ['Lance (sem disputa)', lance, null],
            ['Comissão do leiloeiro', Number(metricas?.taxaLeiloeiro) || 0, comEdital > 0 && comEdital === pctCom ? `${pctTxt(pctCom)}% lido no edital` : `${pctTxt(pctCom)}% — padrão de mercado; confirme no edital`],
            Number(d.taxaAdministrativaPercentual) > 0 && ['Taxa administrativa', Number(metricas?.taxaAdministrativa) || 0, `${pctTxt(d.taxaAdministrativaPercentual)}%`],
            Number(d.despesasAdministrativas) > 0 && ['Despesas administrativas', Number(metricas?.despesasAdm) || 0, null],
            ['ITBI + registro', Number(metricas?.itbiRegistro) || 0, `${pctTxt(pctItbi)}% estimado`],
            // 15/11 (arena, Fase 2): honorários entravam no CAPITAL aportado e não neste total — dois "custos" diferentes
            // para o mesmo arremate. Agora o total é um só.
            Number(metricas?.honorarios) > 0 && ['Honorários (assessoria)', Number(metricas.honorarios), `${pctTxt(d.honorariosPercentual ?? 10)}% do lance`],
            ['Débitos conhecidos (IPTU/condomínio)', Number(d.debitosAssumidos) > 0 ? (Number(metricas?.debitos) || Number(d.debitosAssumidos)) : null, Number(d.debitosAssumidos) > 0 ? 'por conta do arrematante' : 'só a leitura do edital/matrícula diz'],
            ['Reforma', Number(d.manutencaoEstimada) > 0 ? (Number(metricas?.manutencao) || Number(d.manutencaoEstimada)) : null, Number(d.manutencaoEstimada) > 0 ? 'estimativa deste relatório' : null],
            // 28/11: fora do leilão judicial, imóvel ocupado (ou sem informação) exige AÇÃO de imissão de posse — custas
            // pela tabela do tribunal do estado (calculos.js → custasTribunal.js). No judicial, a posse sai no próprio processo.
            // UF sem tabela confirmada: a linha aparece SEM valor (vira "a confirmar"), nunca com estimativa.
            Number(metricas?.custasImissao) > 0
              ? ['Custas da ação de imissão de posse', Number(metricas.custasImissao), metricas.custasImissaoOrigem === 'manual' ? 'valor informado manualmente'
                  : `tabela de custas do TJ${d.estado || ''}${metricas.custasImissaoAno ? ` ${metricas.custasImissaoAno}` : ''}${metricas.custasImissaoDesatualizada ? ' — reajuste anual a conferir' : ''}`
                    + (Number(metricas.custasImissaoAtos) > 0 ? `: ${fmt(metricas.custasImissaoEntrada)} na entrada + ${fmt(metricas.custasImissaoAtos)} de citação e mandado de imissão pelo oficial${metricas.custasImissaoAtosParcial ? ' (parte das diligências não localizada)' : ''}` : metricas.custasImissaoAtosOrigem === 'sem_tabela' ? ' (só a entrada; diligências do oficial de justiça não incluídas)' : '')
                    + `${Number(metricas.custasImissaoDiferido) > 0 ? ` · ${fmt(metricas.custasImissaoDiferido)} só após a audiência de conciliação sem acordo` : ''} (imóvel ocupado ou sem informação)`]
              : metricas?.custasImissaoOrigem === 'sem_tabela'
                ? ['Custas da ação de imissão de posse', null, `imóvel ocupado ou sem informação: a ação tem custo, mas a tabela do TJ${d.estado || ''} ainda não está cadastrada`]
                : ['Desocupação', null, 'depende de quem ocupa o imóvel'],
          ].filter(Boolean);
          const conhecidos = linhas.filter(([, v]) => v != null && v > 0);
          const total = conhecidos.reduce((a, [, v]) => a + v, 0);
          const faltam = linhas.filter(([, v]) => v == null).length;
          return (
            <div style={{ background:'white', border:'1px solid #e2e8f0', borderRadius:14, padding:'14px 18px' }}>
              <div style={{ fontSize:11, fontWeight:800, letterSpacing:1, textTransform:'uppercase', color:'#475569', marginBottom:8 }}>Custo total estimado do arremate</div>
              <div style={{ display:'flex', flexDirection:'column', gap:5 }}>
                {linhas.map(([rot, v, obs]) => (
                  <div key={rot} style={{ display:'flex', justifyContent:'space-between', gap:10, fontSize:12.5, flexWrap:'wrap' }}>
                    <span style={{ color:'#334155', minWidth:0 }}>{rot}{obs ? <span style={{ color:'#94a3b8', fontSize:11.5 }}> · {obs}</span> : null}</span>
                    <span style={{ fontWeight:700, color: v == null ? '#94a3b8' : '#111111', whiteSpace:'nowrap' }}>{v == null ? 'não informado' : `R$ ${fmt(v)}`}</span>
                  </div>
                ))}
              </div>
              <div style={{ display:'flex', justifyContent:'space-between', gap:10, borderTop:'1px solid #e2e8f0', marginTop:10, paddingTop:8, fontSize:13.5, fontWeight:900, color:'#111111', flexWrap:'wrap' }}>
                <span>{faltam > 0 ? 'Total do que já se sabe' : 'Total estimado'}</span>
                <span>{faltam > 0 ? 'a partir de ' : ''}R$ {fmt(total)}</span>
              </div>
              {faltam > 0 && (
                <div style={{ fontSize:11, color:'#64748b', marginTop:6, lineHeight:1.5 }}>
                  {faltam} {faltam === 1 ? 'item não informado fica' : 'itens não informados ficam'} fora da soma — o custo real pode ser maior. A análise documental lê débitos e ocupação no edital e na matrícula.
                </div>
              )}
            </div>
          );
        })()}
        {/* ── CAPA = PAINEL ÚNICO DE RETORNO: veredito + números que decidem + detalhe + próximo passo ── */}
        <div style={{ background:'white', borderRadius:16, border:'1px solid #e2e8f0', padding: isMobile?'16px':'20px 22px', boxShadow:'0 1px 4px rgba(0,0,0,0.04)' }}>
          {(() => {
            // Selo pela regra única de src/lib/veredito-mercadologico.js (03/11): viável sem base local e
            // reprovada com terreno não avaliado viram "indicativa", em âmbar.
            const v = vereditoMercadologico({ isViavel, isUsoProprio, mercadoSemDados, mercado, cidade: d.cidade });
            const ambar = v.estado === 'sem_dados' || v.estado === 'indicativa';
            const verde = v.estado === 'uso_proprio' || v.estado === 'viavel';
            return (
              <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:14, flexWrap:'wrap' }}>
                {ambar ? <AlertTriangle size={22} color="#f59e0b"/> : (verde ? <CheckCircle2 size={22} color="#10b981"/> : <XCircle size={22} color="#ef4444"/>)}
                <span style={{ fontSize:16, fontWeight:900, color: ambar ? '#92400e' : (verde ? '#065f46' : '#b91c1c') }}>
                  {v.texto}
                </span>
              </div>
            );
          })()}
          {(() => {
            const al = alertaAvaliacaoMercado(d.valorMercado, d.valorAvaliacao);
            return al ? (
              <div style={{ fontSize:12.5, lineHeight:1.6, color:'#991b1b', background:'#fef2f2', border:'1px solid #fecaca', borderRadius:10, padding:'10px 12px', marginBottom:14, display:'flex', gap:8 }}>
                <AlertTriangle size={18} color="#dc2626" style={{ flexShrink:0, marginTop:2 }}/>
                <div><strong>{al.titulo}.</strong> {al.texto}</div>
              </div>
            ) : null;
          })()}
          {mercadoSemDados && (
            <div style={{ fontSize:12.5, lineHeight:1.6, color:'#92400e', background:'#fffbeb', border:'1px solid #fde68a', borderRadius:10, padding:'10px 12px', marginBottom:14 }}>
              A pesquisa de mercado <strong>não retornou amostras desta vez</strong> (fonte instável no momento). <strong>Não consumimos sua cota</strong> e o sistema vai <strong>tentar de novo automaticamente</strong> (a cada poucas horas, por até 48h) — quando preencher, aparece aqui sozinho. Se preferir na hora, <strong>gere novamente</strong> (grátis) ou informe o valor de mercado. Os indicadores de retorno (ROI/TIR) ficam indisponíveis até haver estimativa — <strong>não é uma reprovação da operação</strong>.
            </div>
          )}
          {/* PAINEL ÚNICO DE RETORNO (13/10, decisão do dono — pendência #84). ROI/ROE, TIR, teto e o
              veredito apareciam em 3 lugares (esta capa, "Indicadores de retorno" e os cartões grandes +
              faixa de veredito da Etapa 4), cada um com um recorte. Agora é um painel só: 1ª linha = o
              que decide (desconto, lucro com ROI/ROE, TIR, teto); 2ª = o detalhe (capital, VPL, payback,
              múltiplo, aluguel). Sem mercado estimado, tudo que DERIVA dele sai "—" em vez de um
              "−100% / reprovada" que mede a ausência do dado, não a operação. */}
          {(() => {
            const semM = mercadoSemDados;
            const roiTxt = semM ? '—' : `${fmtPct(metricas.roi)} ${isAVista ? 'ROI' : 'ROE'}`;
            const linha1 = [
              [areaSuspeita ? 'Desconto vs. avaliação' : 'Desconto vs. mercado', d.valorMercado>0 ? fmtPct((1-(d.valorArrematacao||0)/d.valorMercado)*100) : '—', '#0D63DB', null],
              [isUsoProprio ? 'Economia real' : 'Lucro líquido', semM ? '—' : `R$ ${fmt(metricas.lucro)}`, semM ? '#64748b' : (metricas.roi>=META?'#10b981':'#ef4444'), isUsoProprio ? null : roiTxt + (semM ? '' : ` · mín. ${META}%`)],
              ['TIR (revenda)', !semM && indicadores.tir!=null ? fmtPct(indicadores.tir)+' a.a.' : '—', '#7c3aed', 'Rentabilidade anual'],
              ['Teto de disputa', semM ? '—' : `R$ ${fmt(teto)}`, '#f59e0b', isUsoProprio ? null : `Margem de ${META}%`],
            ];
            const linha2 = [
              ['Capital aportado', `R$ ${fmt(metricas.capitalMobilizado)}`, 'Total mobilizado'],
              ['VPL (revenda)', semM ? '—' : `R$ ${fmt(indicadores.vpl,0)}`, 'Ganho além da régua'],
              ['Payback', !semM && indicadores.payback.meses!=null ? `${indicadores.payback.meses} meses` : '—', 'Tempo p/ recuperar'],
              ['Múltiplo do capital', !semM && indicadores.multiplo!=null ? `${fmt(indicadores.multiplo)}x` : '—', 'Quanto o capital volta'],
              ['Rentab. do aluguel', Number(metricas.yieldMensal) > 0 ? fmtPct(metricas.yieldMensal)+'/mês' : '—', Number(metricas.yieldAnual) > 0 ? fmtPct(metricas.yieldAnual)+' a.a.' : 'Sem aluguel apurado'],
            ];
            return (
              <>
                <div style={{ display:'grid', gridTemplateColumns: isMobile?'minmax(0, 1fr) minmax(0, 1fr)':'repeat(4, minmax(0, 1fr))', gap:10 }}>
                  {linha1.map(([l,v,c,sub])=>(
                    <div key={l} style={{ background:'#f8fafc', borderRadius:12, padding:'12px 14px', border:'1px solid #e2e8f0', minWidth:0 }}>
                      <div style={{ fontSize:9, color:'#64748b', fontWeight:800, textTransform:'uppercase', letterSpacing:0.5, marginBottom:6 }}>{l}</div>
                      <div style={{ fontSize:20, fontWeight:900, color:c, overflowWrap:'anywhere' }}>{v}</div>
                      {sub && <div style={{ fontSize:10.5, color:'#64748b', marginTop:3 }}>{sub}</div>}
                    </div>
                  ))}
                </div>
                <div style={{ display:'grid', gridTemplateColumns: isMobile?'minmax(0, 1fr) minmax(0, 1fr)':'repeat(5, minmax(0, 1fr))', gap:8, marginTop:8 }}>
                  {linha2.map(([l,v,sub])=>(
                    <div key={l} style={{ borderRadius:10, padding:'8px 12px', border:'1px solid #eef2f7', minWidth:0 }}>
                      <div style={{ fontSize:9, color:'#94a3b8', fontWeight:800, textTransform:'uppercase', letterSpacing:0.5 }}>{l}</div>
                      <div style={{ fontSize:14, fontWeight:800, color:'#334155', marginTop:2, overflowWrap:'anywhere' }}>{v}</div>
                      <div style={{ fontSize:9.5, color:'#94a3b8' }}>{sub}</div>
                    </div>
                  ))}
                </div>
                {!semM && <div style={{ fontSize:10.5, color:'#94a3b8', marginTop:8 }}>Régua (TMA) de VPL e payback: o dinheiro deveria render ao menos <strong>{fmtPct(indicadores.tma,0)} ao ano</strong>; os números já descontam essa régua.</div>}
                {/* PREMISSAS USADAS (15/11, arena — Fase 2): lucro, ROI, TIR e teto saem de premissas que o cliente não via
                    (só a TMA aparecia). Cada uma aqui, com o valor em uso — premissa invisível é número sem fonte. */}
                {!semM && (
                  <div style={{ fontSize:10.5, color:'#64748b', marginTop:8, background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:8, padding:'8px 10px', lineHeight:1.6 }}>
                    <strong style={{ color:'#334155' }}>Premissas usadas no cálculo</strong> (ajustáveis nos campos da viabilidade):{' '}
                    venda a <strong>90%</strong> do valor de mercado · comissão de venda <strong>5%</strong> · IR sobre ganho de capital <strong>15%</strong> ·
                    honorários <strong>{String(d.honorariosPercentual ?? 10).replace('.', ',')}%</strong> do lance · comissão do leiloeiro <strong>{String(d.taxaLeiloeiroPercentual ?? 5).replace('.', ',')}%</strong> ·
                    ITBI + registro <strong>{String(d.itbiPercentual ?? 5).replace('.', ',')}%</strong> · prazo até a venda <strong>{d.prazoVendaMeses || 12} meses</strong>
                    {Number(d.prazoReformaMeses) > 0 ? <> · reforma <strong>{d.prazoReformaMeses} meses</strong></> : null} ·
                    rentabilidade líquida do aluguel = bruta <strong>−15%</strong> (vacância/despesas).
                  </div>
                )}
                {!semM && (Number(indicadores.loc?.aluguelLiquido) > 0 ? (
                  <div style={{ marginTop:10, padding:'10px 14px', background:'#faf5ff', border:'1px solid #e9d5ff', borderRadius:12 }}>
                    <div style={{ fontSize:12, fontWeight:800, color:'#6b21a8', marginBottom:6 }}>Cenário de locação (segurar e alugar por {indicadores.loc.horizonte} meses, venda ao final)</div>
                    <div style={{ display:'flex', gap:18, flexWrap:'wrap', fontSize:13, color:'#4b5563' }}>
                      <div>Aluguel líquido: <strong>{moedaOuTraco(indicadores.loc.aluguelLiquido, { sufixo: '/mês' })}</strong></div>
                      <div>VPL: <strong style={{ color: indicadores.loc.vpl>=0?'#10b981':'#ef4444' }}>R$ {fmt(indicadores.loc.vpl,0)}</strong></div>
                      <div>TIR: <strong>{indicadores.loc.tir!=null?fmtPct(indicadores.loc.tir)+' a.a.':'—'}</strong></div>
                    </div>
                    <div style={{ fontSize:10, color:'#a78bfa', marginTop:6 }}>Premissa: compra à vista, aluguel líquido de IPTU/condomínio e venda ao valor de mercado atual no fim do período.</div>
                  </div>
                ) : (
                  /* Sem aluguel apurado o cenário não é calculável (15/08): VPL/TIR sobre zero seriam inventados. */
                  <div style={{ marginTop:10, padding:'10px 14px', background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:12, fontSize:12, color:'#475569', lineHeight:1.6 }}>
                    <b style={{ color:'#334155' }}>Cenário de locação: não projetado.</b> A pesquisa não encontrou aluguel para este imóvel; os indicadores de revenda acima não dependem de aluguel e seguem valendo.
                  </div>
                ))}
              </>
            );
          })()}
          {(() => {
            const okStyle = mercadoSemDados
              ? { bg:'#fffbeb', bd:'#fde68a', fg:'#92400e' }
              : (isViavel ? { bg:'#f0fdf4', bd:'#bbf7d0', fg:'#15803d' } : { bg:'#fef2f2', bd:'#fecaca', fg:'#991b1b' });
            const txt = mercadoSemDados
              ? 'O sistema já vai tentar de novo automaticamente (por até 48h, sem consumir sua cota) para obter a estimativa de mercado e os indicadores de retorno. Se preferir na hora, gere novamente (grátis) ou informe o valor de mercado manualmente.'
              : (isUsoProprio
                ? 'Imóvel adequado ao uso próprio pelo preço analisado. Confirme os documentos com o time.'
                : (isViavel
                  ? 'Os números fecham acima da meta. Agende a reunião com o analista para validar e seguir com a documentação.'
                  : 'Pelo lance analisado, o retorno fica abaixo da meta. Reveja o valor do lance (veja o teto adiante) ou avalie outro imóvel.'));
            return (
              <div style={{ marginTop:14, padding:'12px 14px', background:okStyle.bg, border:`1px solid ${okStyle.bd}`, borderRadius:12, fontSize:13, color:okStyle.fg, lineHeight:1.6 }}>
                <strong>Próximo passo:</strong> {txt}
              </div>
            );
          })()}
        </div>

      </div>

      {/* Item 2 — CORREÇÃO COM IMPACTO: a leitura dos documentos (documental) achou dado que
          corrige o mercadológico já gerado. Informa o impacto e OFERECE regerar (dono pediu). */}
      {Array.isArray(correcoesMercado) && correcoesMercado.length > 0 && (
        <div style={{ background:'#fffbeb', border:'1px solid #fcd34d', borderRadius:12, padding:'14px 16px', marginBottom:14 }}>
          <div style={{ fontSize:13, fontWeight:800, color:'#92400e', marginBottom:6 }}>
            ⚠️ A leitura dos documentos corrigiu dados que impactam a Avaliação Mercadológica
          </div>
          <ul style={{ margin:'6px 0 10px', paddingLeft:18, fontSize:12.5, color:'#78350f', lineHeight:1.6 }}>
            {correcoesMercado.map((c, i) => (
              <li key={i}><strong style={{textTransform:'capitalize'}}>{c.campo}:</strong> {c.de} → <strong>{c.para}</strong>. {c.impacto}</li>
            ))}
          </ul>
          <div style={{ display:'flex', gap:8, flexWrap:'wrap' }}>
            <button onClick={() => {
              const cs = correcoesMercado || [];
              // Monta o override ANTES: o mesmo objeto vai para o estado e para a pesquisa,
              // então a regeração usa exatamente os dados corrigidos (não os do render atual).
              const corr = {};
              for (const c of cs) {
                if (c.campo === 'cidade') { const m = String(c.para).match(/(.+?)[\/,]\s*([A-Za-z]{2})\s*$/); if (m) { corr.cidade = m[1].trim(); corr.estado = m[2].toUpperCase(); } }
                if (c.campo === 'metragem') {
                  // "90,05 m²" (BR) ou "90.0485 m²" (formato antigo, ponto DECIMAL). Tirar todos os pontos
                  // transformava o antigo em 900.485 m² (15/10). Ponto só é milhar quando seguido de 3 dígitos.
                  const bruto = String(c.para).replace(/[^0-9,.]/g, '');
                  const n = parseFloat(/,/.test(bruto) ? bruto.replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.') : (/\.\d{3}$/.test(bruto) ? bruto.replace(/\./g, '') : bruto));
                  if (n > 0) corr.areaM2 = Math.round(n * 100) / 100;
                }
              }
              setD(p => ({ ...p, ...corr }));
              setCorrecoesMercado(null);
              // GERAÇÃO DO SERVIDOR, não o caminho legado do cliente (10/08). Antes este botão
              // chamava `analisarMercadoClick`, que roda o `utils/claude.js` e só faz
              // `setMercado()` em estado LOCAL: os números mudavam na tela e voltavam ao
              // recarregar, porque `analises_mercado` nunca era atualizado. E o laudo lê
              // DESSA tabela (`api/gerar-laudo-viabilidade.js:253`) — então o parecer final
              // seguia decidindo sobre a cidade/área que o documental acabara de desmentir.
              // O resultado legado ainda era mais pobre que o salvo (sem metodologia,
              // condicoesEdital, indiceBidPro, pracaReferencia, divergenciaArea).
              gerarRelMercado(corr);
            }} style={{ padding:'8px 14px', background:'#d97706', color:'white', border:'none', borderRadius:8, fontWeight:800, fontSize:12.5, cursor:'pointer' }}>
              Corrigir e regerar a avaliação
            </button>
            <button onClick={() => setCorrecoesMercado(null)} style={{ padding:'8px 14px', background:'transparent', color:'#92400e', border:'1px solid #fcd34d', borderRadius:8, fontWeight:700, fontSize:12.5, cursor:'pointer' }}>
              Manter como está
            </button>
          </div>
        </div>
      )}

      {/* ── ETAPA 3: AVALIAÇÃO MERCADOLÓGICA ── */}
      <Section id="sec-mercado" step="3" title="Avaliação Mercadológica" icon={BarChart3} color="#10b981" open={openSec.mercado} onToggle={()=>toggleSec('mercado')}
        badge={mercado ? `Nível 1: ${mercado.nivel1?.totalAmostras||0} · Nível 2: ${mercado.nivel2?.totalAmostras||0}${mercado.nivel3?.totalAmostras ? ` · Nível 3: ${mercado.nivel3.totalAmostras}` : ''} amostras` : 'Comparativos de venda e locação'}>
        <div style={{ display:'flex', flexDirection:'column', gap:16, paddingTop:14 }}>
          <div style={{ background:'#f0fdf4', border:'1px solid #bbf7d0', borderRadius:12, padding:'14px 16px', display:'flex', gap:12, alignItems:'flex-start' }}>
            <Info size={15} color="#16a34a" style={{flexShrink:0,marginTop:1}}/>
            <div style={{ fontSize:12, color:'#15803d', lineHeight:1.6 }}>
              <strong>Dois níveis de pesquisa:</strong> A IA busca o máximo de amostras <strong>no mesmo condomínio/endereço</strong> (Nível 1) e depois no <strong>bairro/vizinhança</strong> (Nível 2), tanto para venda quanto para locação. Preencha o endereço e nome do condomínio na etapa anterior para resultados mais precisos.
            </div>
          </div>

          {/* GERAÇÃO DO SERVIDOR, com cota (10/08). Este botão era o último ponto vivo do
              caminho LEGADO do cliente (`utils/claude.js` → /api/claude): disparava Sonnet com
              `web_search max_uses: 8` a CADA clique, sem debitar cota, sem debitar crédito e sem
              registrar custo em lugar nenhum — uma cota comprava pesquisas ilimitadas. Também
              era o único da tela sem o gate `analisesBloqueado`, que os botões vizinhos já
              tinham. Agora usa a mesma geração do card do Mercadológico: é medida, é cobrada
              como as outras e PERSISTE (o resultado legado só vivia em estado local). */}
          <button onClick={() => gerarRelMercado()} disabled={gerandoMercado || mercadoBloqueadoCota}
            style={{ width:'100%', padding:'13px', background:(gerandoMercado||mercadoBloqueadoCota)?'#6ee7b7':'#10b981', color:'white', border:'none', borderRadius:12, fontWeight:800, fontSize:14, cursor:(gerandoMercado||mercadoBloqueadoCota)?'default':'pointer', display:'flex', alignItems:'center', justifyContent:'center', gap:8 }}>
            {gerandoMercado ? <><Loader2 size={16} style={{animation:'spin 1s linear infinite'}}/> Pesquisando amostras no mercado...</>
              : mercadoBloqueadoCota ? <><Lock size={14}/> {ehAmostra ? 'Disponível no Investidor Pro' : 'Limite atingido'}</>
              : <><BarChart3 size={16}/> {mercado ? 'Atualizar Pesquisa de Mercado' : 'Iniciar Avaliação Mercadológica com IA'}</>}
          </button>
          {avisoSemMudanca('mercado', '#047857')}

          {mercado && (
            <div style={{ display:'flex', flexDirection:'column', gap:16 }}>

              {/* ═══════════ BANDA 1 — RESUMO: para que serve + números-chave ═══════════ */}
              <BandaMercado n={1} titulo="Resumo" sub="para que serve e números-chave" cor="#0D63DB" />

              {/* Classificação por objetivo — para QUE o imóvel é bom (Revenda / Locação / Temporada) */}
              {mercado.classificacaoIntencao?.algum && (() => {
                const c = mercado.classificacaoIntencao;
                const chips = [
                  c.revenda && ['🔁 Revenda', c.motivos?.revenda, '#0D63DB', '#eff6ff'],
                  c.locacao && ['🏠 Locação', c.motivos?.locacao, '#7c3aed', '#f5f3ff'],
                  c.temporada && ['🏖️ Temporada', c.motivos?.temporada, '#0891b2', '#ecfeff'],
                ].filter(Boolean);
                return (
                  <div style={{ background:'white', border:'1px solid #e2e8f0', borderRadius:12, padding:'12px 16px' }}>
                    <div style={{ fontSize:11, fontWeight:800, color:'#64748b', textTransform:'uppercase', letterSpacing:0.5, marginBottom:8 }}>Indicado para</div>
                    <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : `repeat(${chips.length}, minmax(0, 1fr))`, gap:8 }}>
                      {chips.map(([label, motivo, cor, bg]) => (
                        <div key={label} style={{ background:bg, border:`1px solid ${cor}30`, borderRadius:10, padding:'10px 12px' }}>
                          <div style={{ fontSize:13, fontWeight:800, color:cor }}>{label}</div>
                          {motivo && <div style={{ fontSize:11, color:'#475569', marginTop:3, lineHeight:1.45 }}>{motivo}</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {mercado.fonteEstimativa === 'indice_bidpro' && (
                <div style={{ fontSize:12.5, lineHeight:1.6, color:'#3730a3', background:'#eef2ff', border:'1px solid #c7d2fe', borderRadius:10, padding:'10px 12px', marginBottom:12 }}>
                  <strong>Referência: Índice BidPro.</strong> Não havia anúncios comparáveis ativos nesta localidade no momento, então a estimativa de mercado usa o <strong>Índice BidPro</strong> (nossa base própria da região) como referência. Serve para saber se o valor é atrativo; assim que surgirem comparáveis ativos, o sistema atualiza automaticamente.
                </div>
              )}

              {/* KPIs consolidados.
                  LOTE NÃO SE ALUGA: para terreno, os três cards de aluguel saem da grade e dão
                  lugar a uma linha que explica POR QUE não existem. Antes eles apareciam com
                  número — o lote de Cotia saiu com "aluguel médio R$ 3.000,00/mês" (preço de
                  casa) —, e mesmo zerados diriam "rentabilidade 0,00%", que é outra afirmação
                  falsa: o retorno de um lote é revenda, não aluguel. */}
              <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr) minmax(0, 1fr)' : (mercado.locacaoNaoSeAplica ? 'minmax(0, 1fr)' : 'repeat(4, minmax(0, 1fr))'), gap:10 }}>
                {[
                  [mercado.fonteEstimativa === 'indice_bidpro' ? 'Preço/m² (Índice BidPro)' : 'Preço Médio/m²', moedaOuTraco(precoM2DoRelatorio(mercado)), '#0D63DB','#eff6ff'],
                  ...(mercado.locacaoNaoSeAplica ? [] : [
                    // 15/11 (arena, Fase 2): `aluguelEstimadoPorIndice` era gravado e nunca lido — o aluguel do Índice
                    // (R$/m² da base × área) aparecia como se fosse a média dos anúncios de locação deste imóvel.
                    [mercado.aluguelEstimadoPorIndice ? 'Aluguel (estimado pelo Índice)' : 'Aluguel Médio', moedaOuTraco(mercado.aluguelMedio, { sufixo: '/mês' }), '#8b5cf6','#ede9fe'],
                    // A auditoria final pode marcar um indicador como incoerente (ex.: yield
                    // que não fecha com o próprio aluguel). Indicador contraditório NÃO é
                    // exibido — mostrar o número e o aviso juntos deixaria o cliente decidir
                    // qual acreditar, que é justamente o que não se quer.
                    ['Rentabilidade Bruta (aluguel)', suprimido('yieldBruto') ? SEM_MEDIDA : pctOuTraco(mercado.yieldBruto, { sufixo: ' a.a.' }), '#10b981','#f0fdf4'],
                    ['Rentabilidade Líquida (premissa: −15% vacância/despesas)', suprimido('yieldLiquido') ? SEM_MEDIDA : pctOuTraco(mercado.yieldLiquido, { sufixo: ' a.a.' }), '#f59e0b','#fef3c7'],
                  ]),
                ].map(([l,v,c,bg])=>(
                  <div key={l} style={{background:bg,borderRadius:12,padding:'14px 16px',textAlign:'center',border:`1px solid ${c}30`}}>
                    <div style={{fontSize:9,color:c,fontWeight:800,textTransform:'uppercase',marginBottom:6,letterSpacing:0.5}}>{l}</div>
                    <div style={{fontSize:20,fontWeight:900,color:c}}>{v}</div>
                  </div>
                ))}
              </div>
              {/* RESSALVA DA INSPEÇÃO FINAL (15/08). O servidor cruza os campos entre si
                  antes de liberar; o que não fechou aparece aqui, em vez de o cliente
                  descobrir sozinho comparando duas seções — que foi exatamente como o dono
                  achou a contradição do aluguel. Crítico e "faltando" em vermelho (algo está
                  errado ou ausente); avisos em âmbar (o número vale, com ressalva). */}
              {(auditoria?.criticos?.length > 0 || auditoria?.faltando?.length > 0 || auditoria?.avisos?.length > 0) && (
                <div style={{ borderRadius:12, padding:'12px 14px', fontSize:12.5, lineHeight:1.6,
                  background: (auditoria.criticos?.length || auditoria.faltando?.length) ? '#fef2f2' : '#fffbeb',
                  border: `1px solid ${(auditoria.criticos?.length || auditoria.faltando?.length) ? '#fecaca' : '#fde68a'}`,
                  color: (auditoria.criticos?.length || auditoria.faltando?.length) ? '#991b1b' : '#92400e' }}>
                  <b>{(auditoria.criticos?.length || auditoria.faltando?.length)
                    ? 'Conferência final: este relatório tem ponto que não fecha'
                    : 'Conferência final: ressalvas sobre a base deste relatório'}</b>
                  <ul style={{ margin:'6px 0 0', paddingLeft:18 }}>
                    {[...(auditoria.criticos||[]), ...(auditoria.faltando||[]), ...(auditoria.avisos||[])].map((it) => (
                      <li key={it.chave} style={{ marginBottom:2 }}>{it.msg}</li>
                    ))}
                  </ul>
                  {(auditoria.suprimir?.length > 0) && (
                    <div style={{ marginTop:6, fontSize:11.5, opacity:0.9 }}>
                      Os indicadores contraditórios aparecem como “{SEM_MEDIDA}” — preferimos não mostrar número que não se sustenta.
                    </div>
                  )}
                </div>
              )}
              {/* COERÊNCIA ENTRE OS QUADROS (15/08). Quando a busca de anúncios não acha
                  locação mas a base própria TEM locação para a cidade, o resumo dizia
                  "R$ 0,00/mês" enquanto o Índice, duas seções abaixo, mostrava R$/m²/mês com
                  N amostras. Dois quadros do mesmo relatório afirmando coisas opostas. O
                  traço acima já não mente; esta nota fecha o vão, explicando por que um está
                  vazio e o outro não — e NÃO multiplica o R$/m² do Índice pela área, porque
                  a área pode não estar confirmada (é o caso deste mesmo lote). */}
              {!mercado.locacaoNaoSeAplica && !(Number(mercado.aluguelMedio) > 0) && Number(mercado.indiceBidPro?.aluguel_m2) > 0 && (
                <div style={{ background:'#faf5ff', border:'1px solid #e9d5ff', borderRadius:12, padding:'12px 14px', fontSize:12.5, color:'#5b21b6', lineHeight:1.6 }}>
                  <b>Sem anúncios de locação encontrados</b> para este imóvel na pesquisa — por isso o aluguel e a rentabilidade aparecem como “{SEM_MEDIDA}”, e não como zero.
                  {' '}A base própria (Índice BidPro) tem locação para {mercado.indiceBidPro?.nivel === 'cidade' ? 'a cidade' : 'a região'}: <b>R$ {fmt(mercado.indiceBidPro.aluguel_m2)}/m²/mês</b>
                  {Number(mercado.indiceBidPro?.n_amostras) > 0 ? ` (${mercado.indiceBidPro.n_amostras} amostras)` : ''} — ver a seção de referências.
                  {' '}Não projetamos o aluguel a partir desse índice porque isso exigiria multiplicar pela área{mercado?.metodologia?.area?.fonte !== 'matricula' ? ', que ainda não foi confirmada na matrícula' : ''}.
                </div>
              )}
              {mercado.locacaoNaoSeAplica && (
                <div style={{ background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:12, padding:'12px 14px', fontSize:12.5, color:'#475569', lineHeight:1.6 }}>
                  <b style={{ color:'#334155' }}>Aluguel e rentabilidade: não se aplica a este imóvel.</b><br/>
                  {mercado.locacaoNaoSeAplica}
                </div>
              )}

              {/* ═══════════ BANDA 2 — REFERÊNCIAS DE PREÇO: validação cruzada ═══════════ */}
              {(mercado.referenciaFipeZap?.encontrado || (mercado.indiceBidPro && (Number(mercado.indiceBidPro.venda_m2) > 0 || Number(mercado.indiceBidPro.aluguel_m2) > 0))) && (
                <BandaMercado n={2} titulo="Referências de preço" sub="FipeZAP + Índice BidPro (validação cruzada)" cor="#4f46e5" />
              )}

              {/* Validação FipeZAP, média dos anúncios × índice independente */}
              {mercado.referenciaFipeZap?.encontrado && mercado.referenciaFipeZap.precoMedioM2 > 0 && (() => {
                const anuncios = precoM2DoRelatorio(mercado);
                const fipe = mercado.referenciaFipeZap.precoMedioM2 || 0;
                const div = fipe ? Math.round((anuncios - fipe) / fipe * 100) : 0;
                const alinhado = Math.abs(div) <= 15;
                return (
                  <div style={{ borderRadius:12, border:`1px solid ${alinhado ? '#bbf7d0' : '#fed7aa'}`, background: alinhado ? '#f0fdf4' : '#fff7ed', padding:'12px 16px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8, flexWrap:'wrap' }}>
                      <span style={{ fontSize:12, fontWeight:800, color:'#111' }}>Validação FipeZAP</span>
                      <span style={{ fontSize:10.5, color:'#64748b' }}>{mercado.referenciaFipeZap.localidade || ''} · {mercado.referenciaFipeZap.mesReferencia || 'recente'}
                        {/* 15/11 (arena, Fase 3): de onde veio o número — série oficial com link, ou só a palavra da pesquisa. */}
                        {mercado.referenciaFipeZap.oficial === true
                          ? <> · <a href={mercado.referenciaFipeZap.url} target="_blank" rel="noopener noreferrer" style={{ color:'#2563eb' }}>série oficial da Fipe ↗</a></>
                          : mercado.referenciaFipeZap.oficial === false ? <> · <span style={{ color:'#b45309' }}>não conferido na série oficial</span></> : null}
                      </span>
                      <span style={{ marginLeft:'auto', fontSize:11, fontWeight:800, padding:'2px 8px', borderRadius:999, background: alinhado ? '#dcfce7' : '#ffedd5', color: alinhado ? '#166534' : '#9a3412' }}>
                        {alinhado ? '✓ Média alinhada' : `⚠ ${div > 0 ? '+' : ''}${div}% vs FipeZAP`}
                      </span>
                    </div>
                    <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)', gap:8, fontSize:12 }}>
                      <div><div style={{ color:'#94a3b8', fontSize:10, fontWeight:700 }}>ANÚNCIOS R$/m²</div><div style={{ fontWeight:800, color:'#0D63DB' }}>R$ {fmt(anuncios)}</div></div>
                      <div><div style={{ color:'#94a3b8', fontSize:10, fontWeight:700 }}>FipeZAP R$/m²</div><div style={{ fontWeight:800, color:'#111' }}>R$ {fmt(fipe)}</div></div>
                      {/* Valorização NEGATIVA é dado legítimo (mercado em queda), então aqui
                          não serve o `> 0` dos outros campos: o que não é medida é o zero
                          EXATO, que o FipeZAP praticamente nunca publica — é o "não veio no
                          retorno" virando "o imóvel não valorizou nada", que é conclusão. */}
                      <div><div style={{ color:'#94a3b8', fontSize:10, fontWeight:700 }}>VALORIZAÇÃO 12M</div><div style={{ fontWeight:800, color: Number(mercado.referenciaFipeZap.valorizacao12m) > 0 ? '#059669' : Number(mercado.referenciaFipeZap.valorizacao12m) < 0 ? '#dc2626' : '#94a3b8' }}>{Number(mercado.referenciaFipeZap.valorizacao12m) ? fmtPct(mercado.referenciaFipeZap.valorizacao12m) : SEM_MEDIDA}</div></div>
                    </div>
                  </div>
                );
              })()}

              {/* Índice BidPro — nossa base própria de mercado por microrregião (venda + locação) */}
              {mercado.indiceBidPro && (Number(mercado.indiceBidPro.venda_m2) > 0 || Number(mercado.indiceBidPro.aluguel_m2) > 0) && (() => {
                const ib = mercado.indiceBidPro;
                const nivelLabel = ib.nivel === 'bairro' ? `bairro ${ib.bairro_norm || ''}`.trim()
                  : ib.nivel === 'grid' ? 'microrregião (~1 km)'
                  : ib.nivel === 'estado' ? 'estado (referência ampla)' : 'cidade';
                const yieldIdx = (Number(ib.venda_m2) > 0 && Number(ib.aluguel_m2) > 0) ? (Number(ib.aluguel_m2) * 12 / Number(ib.venda_m2) * 100) : 0;
                return (
                  <div style={{ borderRadius:12, border:'1px solid #c7d2fe', background:'#eef2ff', padding:'12px 16px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8, flexWrap:'wrap' }}>
                      <Award size={14} color="#4f46e5"/>
                      <span style={{ fontSize:12, fontWeight:800, color:'#111' }}>Índice BidPro (nossa base)</span>
                      <span style={{ fontSize:10.5, color:'#64748b' }}>{nivelLabel} · {ib.n_amostras || 0} amostras</span>
                      <span style={{ marginLeft:'auto', fontSize:10, fontWeight:700, padding:'2px 8px', borderRadius:999, background:'#e0e7ff', color:'#3730a3' }}>{ib.fonte === 'relatorio' ? 'consolidado dos relatórios' : 'base do acervo'}</span>
                    </div>
                    <div style={{ display:'grid', gridTemplateColumns:'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr)', gap:8, fontSize:12 }}>
                      <div><div style={{ color:'#94a3b8', fontSize:10, fontWeight:700 }}>VENDA R$/m²</div><div style={{ fontWeight:800, color:'#4f46e5' }}>{Number(ib.venda_m2) > 0 ? `R$ ${fmt(ib.venda_m2)}` : '—'}</div></div>
                      <div><div style={{ color:'#94a3b8', fontSize:10, fontWeight:700 }}>LOCAÇÃO R$/m²/mês</div><div style={{ fontWeight:800, color:'#7c3aed' }}>{Number(ib.aluguel_m2) > 0 ? `R$ ${fmt(ib.aluguel_m2)}` : 'em formação'}</div></div>
                      <div><div style={{ color:'#94a3b8', fontSize:10, fontWeight:700 }}>YIELD ÍNDICE</div><div style={{ fontWeight:800, color:'#059669' }}>{yieldIdx > 0 ? fmtPct(yieldIdx)+' a.a.' : '—'}</div></div>
                    </div>
                    <div style={{ fontSize:10.5, color:'#6366f1', marginTop:8, lineHeight:1.5 }}>Índice proprietário BidPro (nível {nivelLabel}), referência independente para <strong>venda</strong> e <strong>locação</strong>, consolidada das análises da plataforma (complementar ao FipeZAP e aos anúncios). O aluguel é semeado à medida que os relatórios da região são gerados.{ib.nivel === 'cidade' ? ' '+'No nível cidade, o número representa as regiões pesquisadas (onde há imóveis de leilão e relatórios), que costumam ser mais baratas que a média do município; não é a média da cidade inteira.' : ''}</div>
                  </div>
                );
              })()}

              {/* Composição por período (4 meses) + frescor: valor recente OU projetado p/ hoje pela curva */}
              {mercado.indiceComposicao && Array.isArray(mercado.indiceComposicao.periodos) && mercado.indiceComposicao.periodos.length >= 1 && (() => {
                const comp = mercado.indiceComposicao;
                return (
                  <div style={{ borderRadius:12, border:'1px solid #c7d2fe', background:'#f8faff', padding:'12px 16px' }}>
                    {mercado.avisoFrescor && (
                      <div style={{ display:'flex', gap:8, alignItems:'flex-start', marginBottom:10, padding:'8px 12px', borderRadius:8, background:'#fff7ed', border:'1px solid #fed7aa' }}>
                        <span style={{ fontSize:14, lineHeight:1 }}>⏳</span>
                        <span style={{ fontSize:11, color:'#9a3412', lineHeight:1.5 }}>{mercado.avisoFrescor}</span>
                      </div>
                    )}
                    <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:8, flexWrap:'wrap' }}>
                      <span style={{ fontSize:12, fontWeight:800, color:'#111' }}>Composição por período (venda R$/m²)</span>
                      {/* A FONTE PRECISA ESTAR NO RÓTULO (09/09, pergunta do dono: "por que mostra
                          amostras num campo e no outro não"). Este painel conta os anúncios da
                          NOSSA BASE (Índice BidPro); o painel "Amostras e comparativos", logo
                          abaixo, conta os comparáveis da busca AO VIVO. São populações diferentes
                          com a mesma palavra — então "39 anúncios" aqui e "0 amostras" ali pareciam
                          o relatório se contradizendo, quando os dois estavam certos. */}
                      <span style={{ fontSize:9.5, fontWeight:800, padding:'2px 7px', borderRadius:999, background:'#eef2ff', color:'#4338ca' }}>ÍNDICE BIDPRO</span>
                      <span style={{ fontSize:10.5, color:'#64748b' }}>a cada 4 meses · {comp.total_anuncios || 0} anúncio(s) na nossa base · {comp.n_recentes || 0} recente(s)</span>
                      {comp.projetado && <span style={{ marginLeft:'auto', fontSize:10, fontWeight:800, padding:'2px 8px', borderRadius:999, background:'#fff7ed', color:'#c2410c' }}>VALOR PROJETADO</span>}
                    </div>
                    <div style={{ display:'flex', flexWrap:'wrap', gap:8 }}>
                      {comp.periodos.slice(-6).map((p, i) => (
                        <div key={i} style={{ flex:'1 1 90px', minWidth:90, background:'white', borderRadius:8, padding:'8px 10px', border:'1px solid #eef2f7' }}>
                          <div style={{ fontSize:10, color:'#64748b' }}>{p.label}</div>
                          <div style={{ fontSize:14, fontWeight:800, color:'#0f172a' }}>{Number(p.m2) > 0 ? `R$ ${fmt(p.m2)}` : '—'}</div>
                          <div title={p.fora_padrao ? 'Período com poucas amostras no padrão — valor usa a referência da região' : undefined}
                            style={{ fontSize:9.5, color: p.fora_padrao ? '#c2410c' : '#94a3b8' }}>
                            {p.n} anúncio(s){p.fora_padrao ? ' · ref. região' : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                    {comp.taxa_aa != null && <div style={{ fontSize:10.5, color:'#6366f1', marginTop:8, lineHeight:1.5 }}>Valorização estimada da região: ~{comp.taxa_aa}% a.a. (curva do Índice BidPro).{comp.projetado ? ' O valor de mercado exibido é projetado para hoje a partir dos anúncios de períodos anteriores.' : ''}</div>}
                    {!totalAmostrasDe(mercado) && (
                      <div style={{ fontSize:10.5, color:'#475569', marginTop:8, lineHeight:1.55, paddingTop:8, borderTop:'1px dashed #c7d2fe' }}>
                        Estes {comp.total_anuncios || 0} anúncio(s) vêm da <strong>nossa base própria</strong>, acumulada de análises
                        anteriores nesta praça — não da busca ao vivo. É por isso que o painel
                        <strong> Amostras e comparativos</strong> mostra 0: naquela busca, feita agora, não entrou nenhum
                        comparável ativo. Os dois números estão certos e contam coisas diferentes.
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Valorização BidPro — curva de preço/m² por ano (base própria de amostras datadas) */}
              {Array.isArray(mercado.valorizacao?.serie) && mercado.valorizacao.serie.length >= 2 && (() => {
                const vz = mercado.valorizacao;
                const serie = vz.serie;
                const max = Math.max(...serie.map(p => Number(p.m2) || 0)) || 1;
                const pos = Number(vz.valorizacao_periodo_pct) >= 0;
                return (
                  <div style={{ borderRadius:12, border:'1px solid #bbf7d0', background:'#f0fdf4', padding:'12px 16px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:10, flexWrap:'wrap' }}>
                      <TrendingUp size={14} color="#059669"/>
                      <span style={{ fontSize:12, fontWeight:800, color:'#111' }}>Valorização BidPro (venda R$/m²)</span>
                      <span style={{ fontSize:10.5, color:'#64748b' }}>{vz.ano_inicial}–{vz.ano_final} · base própria</span>
                      <span style={{ marginLeft:'auto', fontSize:11, fontWeight:800, padding:'2px 10px', borderRadius:999, background: pos ? '#dcfce7' : '#fee2e2', color: pos ? '#166534' : '#991b1b' }}>
                        {pos ? '+' : ''}{Number(vz.valorizacao_periodo_pct).toFixed(1)}% no período · {Number(vz.valorizacao_aa_pct).toFixed(1)}% a.a.
                      </span>
                    </div>
                    <div style={{ display:'flex', alignItems:'flex-end', gap:10, height:96, padding:'0 4px' }}>
                      {serie.map(p => {
                        const h = Math.max(6, Math.round((Number(p.m2) / max) * 72));
                        return (
                          <div key={p.ano} style={{ flex:1, display:'flex', flexDirection:'column', alignItems:'center', gap:4, justifyContent:'flex-end', height:'100%' }}>
                            <div style={{ fontSize:10, fontWeight:800, color:'#065f46' }}>R$ {fmt(p.m2)}</div>
                            <div title={`${p.n} amostras`} style={{ width:'100%', maxWidth:46, height:h, borderRadius:'6px 6px 0 0', background:'linear-gradient(180deg,#34d399,#059669)' }} />
                            <div style={{ fontSize:10.5, fontWeight:700, color:'#334155' }}>{p.ano}</div>
                            <div style={{ fontSize:9, color:'#94a3b8' }}>{p.n} am.</div>
                          </div>
                        );
                      })}
                    </div>
                    <div style={{ fontSize:10.5, color:'#047857', marginTop:8, lineHeight:1.5 }}>Mediana do preço/m² dos <strong>anúncios de venda</strong> por ano na base BidPro da região — leitura de <strong>tendência</strong> (anos com poucas amostras têm menos precisão). Não inclui preços de leilão/arremate.</div>
                  </div>
                );
              })()}

              {/* DEMOGRAFIA E PRESSÃO HABITACIONAL — o fundamento de DEMANDA da praça.
                  Lê do SNAPSHOT do relatório (mercado.socio), não do banco ao vivo: relatório é
                  retrato de uma data; se consultasse agora, o PDF de hoje mudaria amanhã.
                  O parecer já discute isso em texto — este bloco mostra os NÚMEROS com fonte e
                  ano, para o cliente conferir de onde veio a conclusão. */}
              {mercado.socio && (Number(mercado.socio.pop_estim) > 0 || Number(mercado.socio.populacao) > 0 || Number(mercado.socio.domicilios) > 0) && (() => {
                const s = mercado.socio;
                const cls = {
                  demanda_reprimida: { rot: 'Demanda reprimida', cor: '#166534', bg: '#f0fdf4', bd: '#bbf7d0',
                    txt: 'a cidade cresce e sobra pouco imóvel: preço com sustentação, revenda mais líquida e menos vacância no aluguel.' },
                  equilibrio: { rot: 'Equilíbrio', cor: '#475569', bg: '#f8fafc', bd: '#e2e8f0',
                    txt: 'oferta e demanda em linha com a média do país — sem vento a favor nem contra.' },
                  estoque_ocioso: { rot: 'Estoque ocioso', cor: '#9a3412', bg: '#fff7ed', bd: '#fed7aa',
                    txt: 'muito imóvel vazio e pouco crescimento: exige desconto maior no lance, prazo de saída mais longo e cautela com projeção de valorização.' },
                }[s.pressao_classe] || { rot: '', cor: '#475569', bg: '#f8fafc', bd: '#e2e8f0', txt: '' };
                const num = (v) => (Number(v) > 0 ? Math.round(Number(v)).toLocaleString('pt-BR') : null);
                const dec = (v, c = 1) => (Number.isFinite(Number(v)) ? Number(v).toFixed(c).replace('.', ',') : null);
                const pop = num(s.pop_estim) || num(s.populacao);
                const popAno = Number(s.pop_estim) > 0 ? s.pop_estim_ano : s.populacao_ano;
                const celulas = [
                  pop && ['População', pop, popAno ? `IBGE, ${popAno}` : ''],
                  dec(s.crescimento_recente_aa_pct, 2) && ['Crescimento', `${dec(s.crescimento_recente_aa_pct, 2)}% a.a.`, 'ritmo recente'],
                  num(s.domicilios) && ['Domicílios', num(s.domicilios), s.domicilios_ano ? `Censo ${s.domicilios_ano}` : ''],
                  dec(s.domicilios_vagos_pct) && ['Domicílios vagos', `${dec(s.domicilios_vagos_pct)}%`, num(s.domicilios_vagos) ? `${num(s.domicilios_vagos)} imóveis` : ''],
                  dec(s.moradores_por_domicilio, 2) && ['Moradores/domicílio', dec(s.moradores_por_domicilio, 2), ''],
                  num(s.nascimentos) && ['Nascimentos', num(s.nascimentos), s.nascimentos_ano ? `Registro Civil, ${s.nascimentos_ano}` : ''],
                ].filter(Boolean);
                return (
                  <div style={{ borderRadius:12, border:`1px solid ${cls.bd}`, background:cls.bg, padding:'12px 16px' }}>
                    <div style={{ display:'flex', alignItems:'center', gap:8, marginBottom:10, flexWrap:'wrap' }}>
                      <Home size={14} color={cls.cor}/>
                      <span style={{ fontSize:12, fontWeight:800, color:'#111' }}>Demografia e pressão habitacional</span>
                      {cls.rot && <span style={{ marginLeft:'auto', fontSize:11, fontWeight:800, padding:'2px 10px', borderRadius:999, background:'#fff', border:`1px solid ${cls.cor}`, color:cls.cor }}>{cls.rot}</span>}
                    </div>
                    <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(110px, 1fr))', gap:10 }}>
                      {celulas.map(([r, v, sub]) => (
                        <div key={r}>
                          <div style={{ fontSize:10, color:'#64748b' }}>{r}</div>
                          <div style={{ fontSize:15, fontWeight:800, color:'#0f172a' }}>{v}</div>
                          {sub && <div style={{ fontSize:9.5, color:'#94a3b8' }}>{sub}</div>}
                        </div>
                      ))}
                    </div>
                    {cls.txt && <div style={{ fontSize:11, color:'#334155', marginTop:9, lineHeight:1.55 }}><strong>O que isso muda:</strong> {cls.txt}</div>}
                    {Number(s.deficit_fjp) > 0 && (
                      <div style={{ fontSize:11, color:'#334155', marginTop:6 }}>Déficit habitacional oficial (Fundação João Pinheiro, {s.deficit_fjp_ano}): <strong>{num(s.deficit_fjp)}</strong> domicílios.</div>
                    )}
                    <div style={{ fontSize:10, color:'#94a3b8', marginTop:8, lineHeight:1.5 }}>
                      Fonte: IBGE (Censo, estimativas e Registro Civil). A leitura de pressão é interpretação do BidPro sobre esses dados — compara a cidade aos tercis de todos os municípios do país — e <strong>não</strong> é o déficit habitacional oficial da Fundação João Pinheiro.
                    </div>
                  </div>
                );
              })()}

              {/* PADRÃO DO IMÓVEL — popular/médio/alto (comparar SEMELHANTE com SEMELHANTE) */}
              {mercado?.consolidado?.padraoImovel && (() => {
                const meta = {
                  popular:    { label: 'Popular / econômico', cor: '#0369a1', bg: '#f0f9ff', bd: '#bae6fd' },
                  medio:      { label: 'Médio',               cor: '#334155', bg: '#f1f5f9', bd: '#e2e8f0' },
                  medio_alto: { label: 'Médio-alto',          cor: '#6d28d9', bg: '#f5f3ff', bd: '#ddd6fe' },
                  alto:       { label: 'Alto padrão',         cor: '#6d28d9', bg: '#f5f3ff', bd: '#ddd6fe' },
                  luxo:       { label: 'Luxo',                cor: '#b45309', bg: '#fffbeb', bd: '#fde68a' },
                }[String(mercado.consolidado.padraoImovel).toLowerCase()];
                if (!meta) return null;
                return (
                  <div style={{ display:'flex', alignItems:'center', gap:8, flexWrap:'wrap', borderRadius:12, border:`1px solid ${meta.bd}`, background:meta.bg, padding:'10px 16px' }}>
                    <Home size={14} color={meta.cor} />
                    <span style={{ fontSize:12, fontWeight:800, color:'#111' }}>Padrão do imóvel</span>
                    <span style={{ fontSize:11, fontWeight:800, padding:'2px 10px', borderRadius:999, background:'#fff', border:`1px solid ${meta.cor}`, color:meta.cor }}>{meta.label}</span>
                    <span style={{ fontSize:10.5, color:'#64748b', flexBasis:'100%' }}>A avaliação compara SÓ imóveis do mesmo padrão (semelhante com semelhante): dentro do mesmo tipo e cidade, o padrão altera o R$/m² em várias vezes.</span>
                  </div>
                );
              })()}

              {/* ANÁLISE TÉCNICA — idade, conservação, nível de obra, custo e prazo (17/12) */}
              {mercado?.analiseTecnica && <AnaliseTecnica analise={mercado.analiseTecnica} teto={tetoReforma} />}

              {/* PERFIL DA REGIÃO — atratividade e valorização (explica o R$/m² da microrregião) */}
              {mercado.perfilRegiao && (mercado.perfilRegiao.tier || mercado.perfilRegiao.motivos || (mercado.perfilRegiao.atratividades || []).filter(Boolean).length > 0) && (() => {
                const pr = mercado.perfilRegiao;
                const tierLabel = { valorizado_alto: 'Região valorizada', intermediario: 'Região intermediária', valorizado_baixo: 'Região menos valorizada' }[pr.tier] || '';
                const tierColor = { valorizado_alto: '#059669', intermediario: '#d97706', valorizado_baixo: '#dc2626' }[pr.tier] || '#0D63DB';
                const atr = (pr.atratividades || []).filter(Boolean);
                const fra = (pr.fragilidades || []).filter(Boolean);
                return (
                  <div style={{ borderRadius: 12, border: '1px solid #dbeafe', background: '#f8fafc', padding: '12px 16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                      <MapPin size={14} color={tierColor} />
                      <span style={{ fontSize: 12, fontWeight: 800, color: '#111' }}>Perfil da região (atratividade e valorização)</span>
                      {tierLabel && <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 800, padding: '2px 10px', borderRadius: 999, background: '#fff', border: `1px solid ${tierColor}`, color: tierColor }}>{tierLabel}</span>}
                    </div>
                    {pr.motivos && <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.6, marginBottom: (atr.length || fra.length) ? 8 : 0 }}>{pr.motivos}</div>}
                    <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
                      {atr.length > 0 && <div><div style={{ fontSize: 10, fontWeight: 800, color: '#059669', textTransform: 'uppercase', marginBottom: 4 }}>Atratividades</div><ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, color: '#334155', lineHeight: 1.6 }}>{atr.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
                      {fra.length > 0 && <div><div style={{ fontSize: 10, fontWeight: 800, color: '#dc2626', textTransform: 'uppercase', marginBottom: 4 }}>Fragilidades</div><ul style={{ margin: 0, paddingLeft: 16, fontSize: 11.5, color: '#334155', lineHeight: 1.6 }}>{fra.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
                    </div>
                  </div>
                );
              })()}

              {/* SEGURANÇA PÚBLICA — dados OFICIAIS, factual (não rótulo subjetivo) */}
              {mercado.segurancaPublica && (mercado.segurancaPublica.encontrado || mercado.segurancaPublica.recomendacao) && (() => {
                const sp = mercado.segurancaPublica;
                return (
                  <div style={{ borderRadius: 12, border: '1px solid #e2e8f0', background: '#fff', padding: '12px 16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                      <ShieldAlert size={14} color="#64748b" />
                      <span style={{ fontSize: 12, fontWeight: 800, color: '#111' }}>Segurança pública da região (dados oficiais)</span>
                      {sp.periodo && <span style={{ marginLeft: 'auto', fontSize: 10.5, color: '#94a3b8' }}>{sp.periodo}</span>}
                    </div>
                    {sp.encontrado ? (
                      <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.6 }}>
                        {sp.nivel && <div><strong>Nível:</strong> {sp.nivel}</div>}
                        {sp.indicadores && <div>{sp.indicadores}</div>}
                        {sp.tendencia && <div><strong>Tendência:</strong> {sp.tendencia}</div>}
                        {sp.fonte && <div style={{ fontSize: 10.5, color: '#94a3b8', marginTop: 4 }}>Fonte: {sp.fonte}</div>}
                      </div>
                    ) : (
                      <div style={{ fontSize: 11.5, color: '#64748b', lineHeight: 1.6 }}>Sem indicador oficial confiável para a microrregião. {sp.recomendacao || 'Recomenda-se diligência local (visita ao local e consulta de ocorrências da região).'}</div>
                    )}
                  </div>
                );
              })()}

              {/* ═══════════ BANDA 3 — AMOSTRAS E COMPARATIVOS (recolhível) ═══════════ */}
              {/* A "muita informação" ficava aberta o tempo todo e poluía. Agora as amostras
                  brutas vêm num <details> fechado por padrão — o resumo/refs ficam à vista e
                  quem quer o detalhe expande. As tabelas continuam idênticas. */}
              {/* COMPARÁVEIS NÃO CONFIRMÁVEIS (29/11, #482): o servidor tira da conta o comparável de venda com link
                  provado morto — mas, se sobrariam menos de 3, MANTÉM e grava `linksMortosMantidos`. O cliente precisa
                  saber que parte da base do valor não pode ser conferida (2 relatórios assim entre 18 e 28/11). */}
              {Number(mercado.linksMortosMantidos) > 0 && (
                <div style={{ display:'flex', gap:8, alignItems:'flex-start', padding:'10px 14px', borderRadius:10, background:'#fff7ed', border:'1px solid #fed7aa' }}>
                  <span style={{ fontSize:14, lineHeight:1 }}>⚠️</span>
                  <span style={{ fontSize:12, color:'#9a3412', lineHeight:1.55 }}>
                    <b>{mercado.linksMortosMantidos} {Number(mercado.linksMortosMantidos) === 1 ? 'comparável de venda não pôde ser confirmado' : 'comparáveis de venda não puderam ser confirmados'}</b>: o anúncio saiu do ar.
                    Foram mantidos porque, sem eles, a base ficaria com menos de 3 vendas — trate o valor de mercado com mais cautela.
                  </span>
                </div>
              )}
              <details style={{ border:'1px solid #e2e8f0', borderRadius:12, overflow:'hidden' }}>
                <summary style={{ cursor:'pointer', listStyle:'none', padding:'12px 16px', background:'#f8fafc', display:'flex', alignItems:'center', gap:10, fontSize:12.5, fontWeight:800, color:'#0f172a' }}>
                  <span style={{ width:22, height:22, borderRadius:7, background:'#10b981', color:'white', display:'inline-flex', alignItems:'center', justifyContent:'center', fontSize:12, fontWeight:900, flexShrink:0 }}>3</span>
                  <span style={{ textTransform:'uppercase', letterSpacing:0.5 }}>Amostras e comparativos</span>
                  <span style={{ fontSize:11, color:'#64748b', fontWeight:600 }}>· Nível 1: {mercado.nivel1?.totalAmostras||0} · Nível 2: {mercado.nivel2?.totalAmostras||0}{mercado.nivel3?.totalAmostras ? ` · Nível 3: ${mercado.nivel3.totalAmostras}` : ''} amostras</span>
                  {!totalAmostrasDe(mercado) && mercado.fonteEstimativa === 'indice_bidpro' && (
                    <span style={{ fontSize:11, color:'#5b21b6', fontWeight:700 }}>· valor via Índice BidPro</span>
                  )}
                  <span style={{ marginLeft:'auto', fontSize:11, color:'#0D63DB', fontWeight:700 }}>ver detalhes ▾</span>
                </summary>
                <div style={{ display:'flex', flexDirection:'column', gap:14, padding:'14px' }}>
                  {/* DE ONDE VEIO A MÉDIA, E COMO ELA SE COMPARA À AVALIAÇÃO (09/09, achado do
                      dono: "o mercadológico deu muito fora"). O apartamento de Coqueiral saiu a
                      R$ 467.100 porque as 39 amostras de Vila Velha na base eram 25 de Itapuã e
                      14 da Praia da Costa — a orla — e nenhuma do bairro dele. "Nível cidade"
                      era rótulo honesto e insuficiente. Aqui a tela diz QUAIS bairros formaram a
                      média e quanto o número se afasta da avaliação do próprio lote. */}
                  {/* ÍNDICE DE ESTADO NÃO PRECIFICA (09/09, achado do dono: "valor deu muito
                      fora"). No mesmo dia, os mesmos R$ 3.900–4.200/m² de MG saíram 48% ABAIXO
                      da avaliação num apto de BH e 145% ACIMA numa casa de São Joaquim de Bicas
                      — 17 e 15 amostras para o estado inteiro. O servidor parou de transformar
                      isso em valor de mercado (src/lib/indice-precifica.js); aqui a tela diz
                      POR QUE não há valor, em vez de deixar o vazio parecer defeito. */}
                  {mercado.indiceAmploNaoPrecifica && (
                    <div style={{ padding:'11px 14px', borderRadius:10, background:'#fff7ed', border:'1px solid #fdba74' }}>
                      <div style={{ fontSize:12, fontWeight:800, color:'#9a3412', marginBottom:5 }}>
                        Sem valor de mercado: a única referência é ampla demais
                      </div>
                      <div style={{ fontSize:11.5, color:'#7c2d12', lineHeight:1.6 }}>
                        Não achamos anúncio comparável ativo agora, e o Índice BidPro só tem cobertura em
                        nível <strong>{mercado.indiceAmploNaoPrecifica.rotulo}</strong>
                        {Number(mercado.indiceAmploNaoPrecifica.n_amostras) > 0
                          ? ` (${mercado.indiceAmploNaoPrecifica.n_amostras} amostra${mercado.indiceAmploNaoPrecifica.n_amostras === 1 ? '' : 's'}${mercado.indiceAmploNaoPrecifica.uf ? ` em todo o ${mercado.indiceAmploNaoPrecifica.uf}` : ''})`
                          : ''} — R$ {fmt(mercado.indiceAmploNaoPrecifica.venda_m2)}/m². Uma média de estado não separa
                        um bairro de capital de uma cidade pequena, então <strong>não a usamos como valor deste imóvel</strong>:
                        sairia um número plausível medindo outra coisa, e é dele que o teto de lance e o ROI seriam calculados.
                        Fica só como faixa de referência da região. <strong>Você não foi cobrado por este relatório.</strong>
                      </div>
                    </div>
                  )}
                  {(mercado.indiceOutrosBairros || mercado.divergenciaAvaliacao) && (
                    <div style={{ padding:'11px 14px', borderRadius:10, background:'#fff7ed', border:'1px solid #fdba74' }}>
                      <div style={{ fontSize:12, fontWeight:800, color:'#9a3412', marginBottom:5 }}>
                        Leia este valor como FAIXA, não como preço
                      </div>
                      {mercado.indiceOutrosBairros && (
                        <div style={{ fontSize:11.5, color:'#7c2d12', lineHeight:1.6, marginBottom: mercado.divergenciaAvaliacao ? 6 : 0 }}>
                          A nossa base <strong>não tem amostra do bairro deste imóvel</strong>. A referência foi formada
                          por {(mercado.indiceBidPro?.bairros || []).map(b => `${b.bairro} (${b.n})`).join(', ')}.
                          Se esses bairros forem de padrão diferente, o valor está deslocado na mesma proporção.
                        </div>
                      )}
                      {mercado.divergenciaAvaliacao && (
                        <div style={{ fontSize:11.5, color:'#7c2d12', lineHeight:1.6 }}>
                          A estimativa ficou <strong>{Math.abs(mercado.divergenciaAvaliacao.pct)}% {mercado.divergenciaAvaliacao.pct > 0 ? 'acima' : 'abaixo'}</strong> da
                          avaliação do lote ({moedaOuTraco(mercado.divergenciaAvaliacao.avaliacao)} · R$ {fmt(mercado.divergenciaAvaliacao.avaliacaoM2)}/m²),
                          contra R$ {fmt(mercado.divergenciaAvaliacao.indiceM2)}/m² do índice.
                        </div>
                      )}
                    </div>
                  )}
                  {/* RECONCILIAÇÃO (09/09, achado do dono: relatório com "0 amostras" aqui e um
                      valor de mercado classificado, sem explicação visível no mesmo painel).
                      Zero amostras diretas + fonteEstimativa='indice_bidpro' é o fallback já
                      documentado acima (linha ~2812 de gerar-analise.js, regra do dono) — o valor
                      existe, só que vem do Índice BidPro (base própria consolidada), não desta
                      busca. `mercado.comentario` já explica isso em outra seção do relatório; esta
                      nota fecha o vão bem aqui, onde o "0" apareceria sozinho e pareceria dizer
                      que o valor não tem lastro nenhum — mesmo princípio da nota de coerência do
                      aluguel (BANDA 1, acima). */}
                  {!totalAmostrasDe(mercado) && mercado.fonteEstimativa === 'indice_bidpro' && (
                    <div style={{ background:'#faf5ff', border:'1px solid #e9d5ff', borderRadius:12, padding:'12px 14px', fontSize:12.5, color:'#5b21b6', lineHeight:1.6 }}>
                      <b>Nenhuma amostra direta encontrada nesta busca</b> (nem no condomínio/endereço, nem na vizinhança). O valor de mercado deste relatório usa o <b>Índice BidPro</b> — base própria da região, consolidada de outras análises da plataforma
                      {Number(mercado.indiceBidPro?.n_amostras) > 0 ? `, com ${mercado.indiceBidPro.n_amostras} amostra(s)` : ''} — como referência, não um anúncio ao vivo específico deste imóvel.
                    </div>
                  )}

              {/* Nível 1, Mesmo Condomínio */}
              <div style={{ borderRadius:12, border:'2px solid #0D63DB', overflow:'hidden' }}>
                <div style={{ background:'#0D63DB', padding:'10px 16px', display:'flex', alignItems:'center', gap:8 }}>
                  <Building2 size={15} color="white"/>
                  <span style={{ fontWeight:800, color:'white', fontSize:13 }}>Comparativos diretos, mesmo condomínio / endereço (raio ~250 m)</span>
                  <span style={{ marginLeft:'auto', background:'rgba(255,255,255,0.2)', borderRadius:20, padding:'2px 10px', fontSize:11, fontWeight:700, color:'white', whiteSpace:'nowrap' }}>
                    {mercado.nivel1?.totalAmostras||0} amostras
                  </span>
                </div>
                {mercado.nivel1?.descricao && (
                  <div style={{ padding:'11px 16px', background:'#eff6ff', borderBottom:'1px solid #dbeafe', fontSize:12, color:'#334155', lineHeight:1.65 }}>{mercado.nivel1.descricao}</div>
                )}
                <div style={{ padding:14, display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap:14 }}>
                  {mercado.nivel1?.vendas?.length > 0 && (
                    <div>
                      <div style={{ fontSize:11, fontWeight:700, color:'#0D63DB', textTransform:'uppercase', marginBottom:8 }}>Venda, {mercado.nivel1.vendas.length} imóveis</div>
                      <div style={{ display:'grid', gridTemplateColumns:'repeat(3, minmax(0, 1fr))', gap:8, marginBottom:8 }}>
                        {[['Mín R$/m²',moedaOuTraco(mercado.nivel1.precoMinM2,{prefixo:''}),'#ef4444'],['Médio R$/m²',moedaOuTraco(mercado.nivel1.precoMedioM2,{prefixo:''}),'#0D63DB'],['Máx R$/m²',moedaOuTraco(mercado.nivel1.precoMaxM2,{prefixo:''}),'#10b981']].map(([l,v,c])=>(
                          <div key={l} style={{ background:'#f8fafc', borderRadius:8, padding:'8px 10px', textAlign:'center' }}>
                            <div style={{ fontSize:9, color:'#94a3b8', fontWeight:700, textTransform:'uppercase', marginBottom:2 }}>{l}</div>
                            <div style={{ fontSize:14, fontWeight:900, color:c }}>R$ {v}</div>
                          </div>
                        ))}
                      </div>
                      <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                        {mercado.nivel1.vendas.map((v,i)=>(
                          <div key={i} style={{ display:'flex', justifyContent:'space-between', padding:'6px 10px', background:i%2===0?'#f8fafc':'white', borderRadius:6, fontSize:11 }}>
                            <span style={{ color:'#334155', flex:1, marginRight:8 }}>{v.descricao} <span style={{ color:'#94a3b8' }}>(<FonteAmostra a={v}/>{v.data ? ` · ${fmtDataAnuncio(v.data)}` : ''})</span></span>
                            <span style={{ fontWeight:700, color:'#0D63DB', flexShrink:0 }}>R$ {fmt(v.valor)} · {fmt(v.valorM2)}/m²</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {mercado.nivel1?.locacoes?.length > 0 && (
                    <div>
                      <div style={{ fontSize:11, fontWeight:700, color:'#8b5cf6', textTransform:'uppercase', marginBottom:8 }}>Locação, {mercado.nivel1.locacoes.length} imóveis</div>
                      <div style={{ background:'#f5f3ff', borderRadius:8, padding:'10px 12px', marginBottom:8, textAlign:'center' }}>
                        <div style={{ fontSize:9, color:'#7c3aed', fontWeight:700, textTransform:'uppercase', marginBottom:2 }}>Aluguel Médio</div>
                        <div style={{ fontSize:20, fontWeight:900, color:'#7c3aed' }}>{moedaOuTraco(mercado.nivel1.aluguelMedio, { sufixo: '/mês' })}</div>
                      </div>
                      <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                        {mercado.nivel1.locacoes.map((l,i)=>(
                          <div key={i} style={{ display:'flex', justifyContent:'space-between', padding:'6px 10px', background:i%2===0?'#f8fafc':'white', borderRadius:6, fontSize:11 }}>
                            <span style={{ color:'#334155' }}>{l.descricao} <span style={{ color:'#94a3b8' }}>(<FonteAmostra a={l}/>{l.data ? ` · ${fmtDataAnuncio(l.data)}` : ''})</span></span>
                            <span style={{ fontWeight:700, color:'#8b5cf6' }}>R$ {fmt(l.valorMensal)}/mês</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {!mercado.nivel1?.vendas?.length && !mercado.nivel1?.locacoes?.length && (
                    <div style={{ gridColumn:'span 2', textAlign:'center', padding:'20px', color:'#94a3b8', fontSize:12 }}>
                      <AlertTriangle size={20} color="#f59e0b" style={{margin:'0 auto 8px'}}/>
                      Não foram encontradas amostras no mesmo condomínio/endereço. Consulte o Nível 2.
                    </div>
                  )}
                </div>
              </div>

              {/* Nível 2, Vizinhança */}
              <div style={{ borderRadius:12, border:'2px solid #10b981', overflow:'hidden' }}>
                <div style={{ background:'#10b981', padding:'10px 16px', display:'flex', alignItems:'center', gap:8 }}>
                  <MapPin size={15} color="white"/>
                  <span style={{ fontWeight:800, color:'white', fontSize:13 }}>Vizinhança, bairro e adjacências (~1 km)</span>
                  <span style={{ marginLeft:'auto', background:'rgba(255,255,255,0.2)', borderRadius:20, padding:'2px 10px', fontSize:11, fontWeight:700, color:'white', whiteSpace:'nowrap' }}>
                    {mercado.nivel2?.totalAmostras||0} amostras
                  </span>
                </div>
                {mercado.nivel2?.descricao && (
                  <div style={{ padding:'11px 16px', background:'#f0fdf4', borderBottom:'1px solid #bbf7d0', fontSize:12, color:'#334155', lineHeight:1.65 }}>{mercado.nivel2.descricao}</div>
                )}
                <div style={{ padding:14, display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap:14 }}>
                  {mercado.nivel2?.vendas?.length > 0 && (
                    <div>
                      <div style={{ fontSize:11, fontWeight:700, color:'#10b981', textTransform:'uppercase', marginBottom:8 }}>Venda, {mercado.nivel2.vendas.length} imóveis</div>
                      <div style={{ display:'grid', gridTemplateColumns:'repeat(3, minmax(0, 1fr))', gap:8, marginBottom:8 }}>
                        {[['Mín',moedaOuTraco(mercado.nivel2.precoMinM2,{prefixo:''}),'#ef4444'],['Médio',moedaOuTraco(mercado.nivel2.precoMedioM2,{prefixo:''}),'#10b981'],['Máx',moedaOuTraco(mercado.nivel2.precoMaxM2,{prefixo:''}),'#0D63DB']].map(([l,v,c])=>(
                          <div key={l} style={{ background:'#f0fdf4', borderRadius:8, padding:'8px 10px', textAlign:'center' }}>
                            <div style={{ fontSize:9, color:'#94a3b8', fontWeight:700, textTransform:'uppercase', marginBottom:2 }}>{l} R$/m²</div>
                            <div style={{ fontSize:14, fontWeight:900, color:c }}>R$ {v}</div>
                          </div>
                        ))}
                      </div>
                      <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                        {mercado.nivel2.vendas.slice(0,8).map((v,i)=>(
                          <div key={i} style={{ display:'flex', justifyContent:'space-between', padding:'6px 10px', background:i%2===0?'#f8fafc':'white', borderRadius:6, fontSize:11 }}>
                            <span style={{ color:'#334155', flex:1, marginRight:8 }}>{v.descricao} <span style={{ color:'#94a3b8' }}>(<FonteAmostra a={v}/>{v.data ? ` · ${fmtDataAnuncio(v.data)}` : ''})</span></span>
                            <span style={{ fontWeight:700, color:'#10b981', flexShrink:0 }}>R$ {fmt(v.valor)} · {fmt(v.valorM2)}/m²</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {mercado.nivel2?.locacoes?.length > 0 && (
                    <div>
                      <div style={{ fontSize:11, fontWeight:700, color:'#8b5cf6', textTransform:'uppercase', marginBottom:8 }}>Locação, {mercado.nivel2.locacoes.length} imóveis</div>
                      <div style={{ background:'#f5f3ff', borderRadius:8, padding:'10px 12px', marginBottom:8, textAlign:'center' }}>
                        <div style={{ fontSize:9, color:'#7c3aed', fontWeight:700, textTransform:'uppercase', marginBottom:2 }}>Aluguel Médio</div>
                        <div style={{ fontSize:20, fontWeight:900, color:'#7c3aed' }}>{moedaOuTraco(mercado.nivel2.aluguelMedio, { sufixo: '/mês' })}</div>
                      </div>
                      <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                        {mercado.nivel2.locacoes.map((l,i)=>(
                          <div key={i} style={{ display:'flex', justifyContent:'space-between', padding:'6px 10px', background:i%2===0?'#f8fafc':'white', borderRadius:6, fontSize:11 }}>
                            <span style={{ color:'#334155' }}>{l.descricao} <span style={{ color:'#94a3b8' }}>(<FonteAmostra a={l}/>{l.data ? ` · ${fmtDataAnuncio(l.data)}` : ''})</span></span>
                            <span style={{ fontWeight:700, color:'#8b5cf6' }}>R$ {fmt(l.valorMensal)}/mês</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* NÍVEL 3 — RAIO AMPLIADO (1km a 2km). Só aparece quando foi ABERTO: ele existe
                  porque faltou comparável perto, e mostrá-lo vazio sugeriria que a busca foi
                  mais longe do que foi. O raio vem de RAIO_NIVEL, a mesma constante que o
                  prompt usa — para a tela nunca prometer um alcance diferente do pedido. */}
              {(mercado.nivel3?.vendas?.length > 0 || mercado.nivel3?.locacoes?.length > 0) && (
              <div style={{ borderRadius:12, border:'2px solid #f59e0b', overflow:'hidden', marginTop:12 }}>
                <div style={{ background:'#f59e0b', padding:'10px 16px', display:'flex', alignItems:'center', gap:8 }}>
                  <MapPin size={15} color="white"/>
                  <span style={{ fontWeight:800, color:'white', fontSize:13 }}>Raio ampliado ({RAIO_NIVEL.nivel3})</span>
                  <span style={{ marginLeft:'auto', background:'rgba(255,255,255,0.25)', borderRadius:20, padding:'2px 10px', fontSize:11, fontWeight:700, color:'white', whiteSpace:'nowrap' }}>
                    {mercado.nivel3?.totalAmostras || (mercado.nivel3?.vendas?.length || 0) + (mercado.nivel3?.locacoes?.length || 0)} amostras
                  </span>
                </div>
                <div style={{ padding:'11px 16px', background:'#fffbeb', borderBottom:'1px solid #fde68a', fontSize:11.5, color:'#92400e', lineHeight:1.6 }}>
                  Não havia comparáveis suficientes até 1 km, então a busca foi ampliada até 2 km.
                  Estas amostras pesam <strong>menos</strong> na média — quanto mais longe, menos elas
                  descrevem a mesma praça.{mercado.nivel3?.descricao ? ` ${mercado.nivel3.descricao}` : ''}
                </div>
                <div style={{ padding:'14px 16px', display:'grid', gap:14 }}>
                  {mercado.nivel3?.vendas?.length > 0 && (
                    <div>
                      <div style={{ fontSize:11, fontWeight:700, color:'#d97706', textTransform:'uppercase', marginBottom:8 }}>Venda, {mercado.nivel3.vendas.length} imóveis</div>
                      <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                        {mercado.nivel3.vendas.slice(0,8).map((v,i)=>(
                          <div key={i} style={{ display:'flex', justifyContent:'space-between', gap:10, padding:'6px 10px', background:i%2===0?'#f8fafc':'white', borderRadius:6, fontSize:11 }}>
                            <span style={{ color:'#334155' }}>{v.descricao} <span style={{ color:'#94a3b8' }}>(<FonteAmostra a={v}/>{v.data ? ` · ${fmtDataAnuncio(v.data)}` : ''}{Number(v.distanciaKm) > 0 ? ` · ${Number(v.distanciaKm).toFixed(1)} km` : ''})</span></span>
                            <span style={{ fontWeight:700, color:'#d97706', whiteSpace:'nowrap' }}>R$ {fmt(v.valor)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {mercado.nivel3?.locacoes?.length > 0 && (
                    <div>
                      <div style={{ fontSize:11, fontWeight:700, color:'#8b5cf6', textTransform:'uppercase', marginBottom:8 }}>Locação, {mercado.nivel3.locacoes.length} imóveis</div>
                      <div style={{ display:'flex', flexDirection:'column', gap:4 }}>
                        {mercado.nivel3.locacoes.map((l,i)=>(
                          <div key={i} style={{ display:'flex', justifyContent:'space-between', padding:'6px 10px', background:i%2===0?'#f8fafc':'white', borderRadius:6, fontSize:11 }}>
                            <span style={{ color:'#334155' }}>{l.descricao} <span style={{ color:'#94a3b8' }}>(<FonteAmostra a={l}/>{l.data ? ` · ${fmtDataAnuncio(l.data)}` : ''}{Number(l.distanciaKm) > 0 ? ` · ${Number(l.distanciaKm).toFixed(1)} km` : ''})</span></span>
                            <span style={{ fontWeight:700, color:'#8b5cf6' }}>R$ {fmt(l.valorMensal)}/mês</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              )}

                </div>
              </details>

              {/* ═══════════ BANDA 4 — METODOLOGIA E OBSERVAÇÕES ═══════════ */}
              <BandaMercado n={4} titulo="Metodologia e observações" sub="datas, fontes e ressalvas" cor="#64748b" />

              {/* Datas do relatório: quando foi gerado e quando expira (removido se não arrematado) */}
              {(() => {
                const ent = analiseEntry;
                const fmtD = (ms) => ms ? new Date(ms).toLocaleDateString('pt-BR') : null;
                const dl = ent?.dataLeilao || imovelInicial?.dataLeilao || d.dataLeilao;
                const dlMs = dl && !isNaN(Date.parse(dl)) ? Date.parse(dl) : null;
                // Gerado: usa updatedAt do relatório; se faltar (ex.: cache antigo), cai no
                // pesquisaEm do próprio resultado (sempre presente) e por fim no startedAt.
                const geradoMs = ent?.updatedAt
                  || (mercado?.pesquisaEm && !isNaN(Date.parse(mercado.pesquisaEm)) ? Date.parse(mercado.pesquisaEm) : null)
                  || ent?.startedAt || null;
                const baseCriacao = ent?.startedAt || geradoMs;
                // Regra do cron: 15 dias após o leilão (se há data) OU 60 dias após a criação —
                // com PISO de 15 dias a partir da GERAÇÃO (07/08). Sem o piso, um lote cujo leilão
                // já ocorreu produzia "Gerado em 07/08 · Expira em 31/07": data no passado. E não
                // era só o rótulo — o cron apagava mesmo, então o cliente gastava a cota e perdia
                // o relatório na execução seguinte. A fórmula aqui espelha a do banco de
                // propósito: tela e cron divergirem é uma classe de bug por si só.
                const PISO_MS = baseCriacao ? baseCriacao + 15 * 864e5 : null;
                const porLeilao = dlMs ? dlMs + 15 * 864e5 : null;
                const expMs = porLeilao
                  ? (PISO_MS ? Math.max(porLeilao, PISO_MS) : porLeilao)
                  : (baseCriacao ? baseCriacao + 60 * 864e5 : null);
                // Quando o piso é que manda (leilão já passado), o texto não pode seguir dizendo
                // "15 dias após o leilão" — seria explicar a data por uma conta que não é a dela.
                const pisoMandou = !!(porLeilao && PISO_MS && PISO_MS > porLeilao);
                if (!geradoMs && !expMs) return null; // sem nada a mostrar (não deixa "—" vazio)
                return (
                  <div style={{ display:'flex', flexWrap:'wrap', gap:10, alignItems:'center', fontSize:11.5, color:'#64748b', background:'#f8fafc', border:'1px solid #e2e8f0', borderRadius:10, padding:'8px 14px' }}>
                    {geradoMs && <span>🗓️ Gerado em <strong style={{ color:'#334155' }}>{fmtD(geradoMs)}</strong></span>}
                    {expMs && <span>· ⏳ Expira em <strong style={{ color:'#334155' }}>{fmtD(expMs)}</strong> <span style={{ color:'#94a3b8' }}>({pisoMandou ? '15 dias após a geração — o leilão já ocorreu' : dlMs ? '15 dias após o leilão' : '60 dias'}, se não arrematado)</span></span>}
                  </div>
                );
              })()}

              {mercado.comentario && (
                <div style={{ background:'#f8fafc', borderRadius:10, padding:'14px 16px', borderLeft:'4px solid #10b981' }}>
                  <div style={{ fontSize:10, fontWeight:800, color:'#10b981', textTransform:'uppercase', marginBottom:6 }}>Análise de Mercado</div>
                  <p style={{ margin:0, fontSize:12, color:'#334155', lineHeight:1.8 }}>{mercado.comentario}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </Section>

      {/* ── ETAPA 4: ANÁLISE DE VIABILIDADE ── */}
      <Section id="sec-viabilidade" step="4" title="Análise de Viabilidade" icon={TrendingUp} color="#f59e0b" open={openSec.viabilidade} onToggle={()=>toggleSec('viabilidade')}
        badge={d.valorArrematacao>0 ? (isViavel?'✓ Aprovada':'✗ Reprovada') : 'Preencha os valores'}>
        <div style={{ display:'flex', flexDirection:'column', gap:14, paddingTop:14 }}>

          {/* Cenário */}
          <div style={{ display:'flex', alignItems:'center', gap:10, background:'#f8fafc', borderRadius:10, padding:'12px 16px' }}>
            <span style={{ fontSize:12, fontWeight:700, color:'#64748b' }}>CENÁRIO:</span>
            {[['aVista','À Vista','#0D63DB'],['financiado','Alavancado','#10b981']].map(([v,l,c])=>(
              <button key={v} onClick={()=>escolherCenario(v)} disabled={v==='financiado'&&d.somenteAVista}
                style={{ padding:'7px 20px', borderRadius:8, background:cenario===v?c:'white', color:cenario===v?'white':'#64748b', fontWeight:800, fontSize:13, cursor:'pointer', border:`2px solid ${cenario===v?c:'#e2e8f0'}`, opacity:v==='financiado'&&d.somenteAVista?0.4:1 }}>
                {l}
              </button>
            ))}
          </div>
          {/* 15/11 (arena — classe Brooklin): o aviso também ao lado da ESCOLHA do cenário, não só no cartão do sinal. */}
          {cenario === 'financiado' && pagamentoNaoConfirmado(d, isAVista) && (
            <div style={{ fontSize:11.5, color:'#b91c1c', fontWeight:700, background:'#fef2f2', border:'1px solid #fecaca', borderRadius:8, padding:'8px 12px', marginTop:-6 }}>
              ⚠ {AVISO_PAGAMENTO_NAO_CONFIRMADO}{mercado?.condicoesPagamento?.motivo ? ` (${mercado.condicoesPagamento.motivo})` : ''}
            </div>
          )}

          {/* Cenários de disputa, Sem disputa vs Com disputa (piso de 30% de lucro) */}
          {!isUsoProprio && d.valorArrematacao > 0 && d.valorMercado > 0 && (() => {
            const cd = cenariosDisputa;
            const pisoOk = cd.tetoBest > cd.lanceBase;
            // Só mostra o cenário "com disputa" quando ele é REAL: o teto que
            // preserva o piso de lucro precisa estar ACIMA do lance base (mínimo).
            // Um teto abaixo do lance mínimo é impossível (não se dá lance abaixo
            // do mínimo) — então não exibimos esse card irreal.
            const cards = [
              { tag:'SEM DISPUTA', cor:'#10b981', bg:'#f0fdf4', lance:cd.lanceBase, m:cd.semDisputa, nota:'Arremata pelo lance base' },
              ...(pisoOk ? [{ tag:'COM DISPUTA, PIOR CASO', cor:'#f59e0b', bg:'#fef3c7', lance:cd.tetoBest, m:cd.comDisputa, nota:`Piso de ${PISO_LUCRO}% de lucro líquido` }] : []),
            ];
            return (
              <div style={{ border:'1px solid #e2e8f0', borderRadius:12, overflow:'hidden' }}>
                <div style={{ background:'#0B48A6', padding:'10px 16px', display:'flex', alignItems:'center', justifyContent:'space-between', gap:8, flexWrap:'wrap' }}>
                  <span style={{ fontSize:13, fontWeight:800, color:'white' }}>Cenários de Disputa</span>
                  <span style={{ fontSize:11, fontWeight:700, color:'white', background:'rgba(255,255,255,0.18)', borderRadius:20, padding:'2px 10px' }}>Melhor condição: {cd.condLabel}</span>
                </div>
                <div style={{ padding:14, display:'grid', gridTemplateColumns: (isMobile || cards.length === 1) ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)', gap:12 }}>
                  {cards.map(c => (
                    <div key={c.tag} style={{ border:`2px solid ${c.cor}`, borderRadius:12, overflow:'hidden' }}>
                      <div style={{ background:c.bg, padding:'8px 14px', fontSize:11, fontWeight:800, color:c.cor, letterSpacing:0.5 }}>{c.tag}</div>
                      <div style={{ padding:'12px 14px', display:'flex', flexDirection:'column', gap:7 }}>
                        {[
                          ['Lance', `R$ ${fmt(c.lance)}`],
                          ['Capital aportado', `R$ ${fmt(c.m.capitalMobilizado)}`],
                          ['Lucro líquido', `R$ ${fmt(c.m.lucro)}`],
                        ].map(([l,v]) => (
                          <div key={l} style={{ display:'flex', justifyContent:'space-between', fontSize:12 }}>
                            <span style={{ color:'#64748b' }}>{l}</span><span style={{ fontWeight:700, color:'#111' }}>{v}</span>
                          </div>
                        ))}
                        <div style={{ marginTop:4, background:c.cor, borderRadius:8, padding:'8px 12px', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                          <span style={{ fontSize:11, fontWeight:700, color:'white', opacity:0.9 }}>{cd.usarAVista ? 'ROI' : 'ROE'}</span>
                          <span style={{ fontSize:18, fontWeight:900, color:'white' }}>{fmtPct(c.m.roi)}</span>
                        </div>
                        <div style={{ fontSize:10, color:'#94a3b8' }}>{c.nota}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ padding:'0 14px 14px' }}>
                  <div style={{ background: pisoOk ? '#f0fdf4' : '#fef2f2', border:`1px solid ${pisoOk ? '#bbf7d0' : '#fecaca'}`, borderRadius:10, padding:'10px 14px', fontSize:12, color: pisoOk ? '#15803d' : '#b91c1c', lineHeight:1.6 }}>
                    {pisoOk
                      ? <><strong>Validação:</strong> mesmo numa disputa, dá para cobrir até <strong>R$ {fmt(cd.tetoBest)}</strong> mantendo o piso de {PISO_LUCRO}% de lucro líquido. Acima desse lance, a operação deixa de compensar, é o limite para parar de dar lances.</>
                      : <><strong>Atenção:</strong> no lance base o retorno já está abaixo de {PISO_LUCRO}%. Não há margem para disputa, só compensa abaixo de <strong>R$ {fmt(cd.tetoBest)}</strong>.</>}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* KPIs grandes + faixa de veredito SAÍRAM daqui (13/10, #84): repetiam veredito, ROI/ROE,
              teto e desconto já mostrados no painel único de retorno, no topo do relatório. */}
          {/* Resumo de caixa: quanto ter AO ARREMATAR × quanto suportar POR MÊS × despesas NA VENDA */}
          <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : (isUsoProprio ? 'repeat(2, minmax(0, 1fr))' : 'repeat(3, minmax(0, 1fr))'), gap:12 }}>
            <div style={{ background:'#fff7ed', border:'1px solid #fed7aa', borderRadius:14, padding:'16px 18px' }}>
              <div style={{ fontSize:11, fontWeight:800, color:'#c2410c', textTransform:'uppercase', letterSpacing:0.5 }}>1 · Disponível ao arrematar</div>
              <div style={{ fontSize:23, fontWeight:900, color:'#9a3412', margin:'6px 0 4px' }}>R$ {fmt(metricas.desembolsoInicial)}</div>
              <div style={{ fontSize:12, color:'#9a3412' }}>{isAVista ? 'Lance + custos, pagos à vista na arrematação' : `Sinal (${d.sinalPercentual||0}%) + custos iniciais (leiloeiro, honorários, ITBI…)`}</div>
              {pagamentoNaoConfirmado(d, isAVista) && <div style={{ fontSize:11.5, color:'#b91c1c', fontWeight:700, marginTop:6 }}>⚠ {AVISO_PAGAMENTO_NAO_CONFIRMADO}</div>}
            </div>
            <div style={{ background:'#eff6ff', border:'1px solid #bfdbfe', borderRadius:14, padding:'16px 18px' }}>
              <div style={{ fontSize:11, fontWeight:800, color:'#1d4ed8', textTransform:'uppercase', letterSpacing:0.5 }}>2 · Custo mensal a suportar</div>
              <div style={{ fontSize:23, fontWeight:900, color:'#1e3a8a', margin:'6px 0 4px' }}>R$ {fmt(metricas.parcelaMedia + metricas.carregoMensal)}<span style={{ fontSize:13, fontWeight:700 }}> /mês</span></div>
              <div style={{ fontSize:12, color:'#1e3a8a' }}>
                {metricas.parcelaMedia>0 ? `Parcela do banco ~R$ ${fmt(metricas.parcelaMedia)}` : 'Sem parcela (à vista)'}
                {metricas.carregoMensal>0 ? ` + IPTU/cond. R$ ${fmt(metricas.carregoMensal)}` : ''} · projeção {metricas.mesesCarregados} meses
              </div>
            </div>
            {!isUsoProprio && (
              <div style={{ background:'#fef2f2', border:'1px solid #fecaca', borderRadius:14, padding:'16px 18px' }}>
                <div style={{ fontSize:11, fontWeight:800, color:'#b91c1c', textTransform:'uppercase', letterSpacing:0.5 }}>3 · Despesas ao vender</div>
                <div style={{ fontSize:23, fontWeight:900, color:'#991b1b', margin:'6px 0 4px' }}>R$ {fmt(metricas.custoVenda)}</div>
                <div style={{ fontSize:12, color:'#991b1b' }}>Comissão 5% + IR sobre ganho de capital{metricas.saldoDevedor>0 ? ' + quitação do saldo do banco' : ''}</div>
              </div>
            )}
          </div>

          {/* Cenário alternativo: LOCAÇÃO (segurar e alugar em vez de vender) */}
          {metricas.aluguelMensal>0 && (() => {
            const custoMensal = metricas.parcelaMedia + metricas.carregoMensal;
            const cobertura = custoMensal>0 ? (metricas.aluguelMensal / custoMensal) * 100 : 100;
            const liquidoMensal = metricas.aluguelMensal - custoMensal;
            return (
              <div style={{ background:'#f5f3ff', border:'1px solid #ddd6fe', borderRadius:14, padding:'16px 20px' }}>
                <div style={{ fontSize:11, fontWeight:800, color:'#6d28d9', textTransform:'uppercase', letterSpacing:0.5, marginBottom:10 }}>Cenário alternativo · Locação (segurar e alugar, sem vender)</div>
                <div style={{ display:'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'repeat(4, minmax(0, 1fr))', gap:12 }}>
                  <div><div style={{ fontSize:11, color:'#7c3aed', fontWeight:700 }}>Aluguel mensal</div><div style={{ fontSize:18, fontWeight:900, color:'#5b21b6' }}>R$ {fmt(metricas.aluguelMensal)}</div></div>
                  <div><div style={{ fontSize:11, color:'#7c3aed', fontWeight:700 }}>Cobre do custo mensal</div><div style={{ fontSize:18, fontWeight:900, color: cobertura>=100?'#059669':'#5b21b6' }}>{fmtPct(cobertura,0)}</div></div>
                  <div><div style={{ fontSize:11, color:'#7c3aed', fontWeight:700 }}>Resultado mensal</div><div style={{ fontSize:18, fontWeight:900, color: liquidoMensal>=0?'#059669':'#dc2626' }}>{liquidoMensal>=0?'+ ':'- '}R$ {fmt(Math.abs(liquidoMensal))}</div></div>
                  <div><div style={{ fontSize:11, color:'#7c3aed', fontWeight:700 }}>Yield anual</div><div style={{ fontSize:18, fontWeight:900, color:'#5b21b6' }}>{fmtPct(metricas.yieldAnual)}</div></div>
                </div>
                <div style={{ fontSize:11.5, color:'#6d28d9', marginTop:10, lineHeight:1.6 }}>
                  Alugando, o aluguel cobre {cobertura>=100?'integralmente':'parcialmente'} a parcela + carrego. <strong>Não incidem</strong> IR de ganho de capital nem comissão de corretor sobre venda — só os custos de locação (IPTU/condomínio e eventual taxa de administração). {cobertura<100 ? `Faltam R$ ${fmt(custoMensal-metricas.aluguelMensal)}/mês de aporte até o aluguel cobrir tudo.` : 'O imóvel se paga sozinho no mês.'}
                </div>
              </div>
            );
          })()}

          {/* Tabela financeira detalhada */}
          <div style={{ borderRadius:12, border:'1px solid #e2e8f0', overflow:'hidden' }}>
            <div style={{ background:'#111111', padding:'12px 18px' }}>
              <div style={{ fontSize:13, fontWeight:800, color:'white' }}>Detalhamento Financeiro, Lance sem disputa vs com disputa</div>
            </div>
            <div style={{ overflowX:'auto' }}>
              <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
                <thead>
                  <tr style={{ background:'#f8fafc' }}>
                    {['Item','% do Aporte',`Lance sem disputa  R$ ${fmt(d.valorArrematacao)}`,`Lance com disputa  R$ ${fmt(teto)}`].map((h,i)=>(
                      <th key={h} style={{ padding:'10px 14px', textAlign:i===0?'left':'right', fontWeight:700, color:'#475569', borderBottom:'2px solid #e2e8f0', whiteSpace:'nowrap' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Arrematação/Sinal', isAVista?metricas.vArremate:metricas.valorSinal, isAVista?metricasTeto.vArremate:metricasTeto.valorSinal],
                    ['Honorários Jurídicos (10%)', metricas.honorarios, metricasTeto.honorarios],
                    ['Taxa Leiloeiro', metricas.taxaLeiloeiro, metricasTeto.taxaLeiloeiro],
                    d.taxaAdministrativaPercentual>0 && ['Taxa Administrativa', metricas.taxaAdministrativa, metricasTeto.taxaAdministrativa],
                    d.despesasAdministrativas>0 && ['Despesas Administrativas', metricas.despesasAdm, metricasTeto.despesasAdm],
                    ['ITBI + Registro', metricas.itbiRegistro, metricasTeto.itbiRegistro],
                    metricas.custasImissao>0 && [`Custas da imissão de posse (${metricas.custasImissaoOrigem === 'manual' ? 'informado' : `tabela TJ${d.estado || ''}${metricas.custasImissaoAno ? ` ${metricas.custasImissaoAno}` : ''}`})`, metricas.custasImissao, metricasTeto.custasImissao],
                    d.laudemio>0 && ['Laudêmio', metricas.laudemio, metricasTeto.laudemio],
                    d.foreiro>0 && ['Foreiro', metricas.foreiro, metricasTeto.foreiro],
                    d.debitosAssumidos>0 && ['Débitos Assumidos', metricas.debitos, metricasTeto.debitos],
                    d.manutencaoEstimada>0 && ['Reforma/Retrofit', metricas.manutencao, metricasTeto.manutencao],
                    !isAVista && metricas.parcelasPagas>0 && [`Parcelas Banco (projeção ${metricas.mesesCarregados} meses)`, metricas.parcelasPagas, metricasTeto.parcelasPagas],
                    (d.iptuMensal>0||d.condominioMensal>0) && [`Carrego IPTU/Cond. (${metricas.mesesCarregados} meses)`, metricas.custoCarrrego, metricasTeto.custoCarrrego],
                  ].filter(Boolean).filter(r=>r[1]>0||r[2]>0).map(([label,base,tetoV],i)=>(
                    <tr key={i} style={{ borderBottom:'1px solid #f1f5f9', background:i%2===0?'white':'#fafafa' }}>
                      <td style={{ padding:'9px 14px', color:'#334155' }}>{label}</td>
                      <td style={{ padding:'9px 14px', textAlign:'right', color:'#94a3b8', fontSize:11 }}>{metricas.capitalMobilizado>0?fmtPct(base/metricas.capitalMobilizado*100):'-'}</td>
                      <td style={{ padding:'9px 14px', textAlign:'right', color:'#dc2626', fontWeight:600 }}>- R$ {fmt(base)}</td>
                      <td style={{ padding:'9px 14px', textAlign:'right', color:'#92400e', fontWeight:600 }}>- R$ {fmt(tetoV)}</td>
                    </tr>
                  ))}
                  <tr style={{ background:'#fef2f2', fontWeight:800 }}>
                    <td style={{ padding:'11px 14px' }}>TOTAL APORTADO (A)</td>
                    <td style={{ padding:'11px 14px', textAlign:'right', color:'#94a3b8' }}>100%</td>
                    <td style={{ padding:'11px 14px', textAlign:'right', color:'#dc2626', fontSize:14 }}>R$ {fmt(metricas.capitalMobilizado)}</td>
                    <td style={{ padding:'11px 14px', textAlign:'right', color:'#92400e', fontSize:14 }}>R$ {fmt(metricasTeto.capitalMobilizado)}</td>
                  </tr>
                  {[
                    [isUsoProprio?'Valor de Mercado':'Venda Bruta (90%)', metricas.valorRef, metricasTeto.valorRef, '#10b981'],
                    !isUsoProprio && ['(-) Comissão + IR', -(metricas.comissao+metricas.ir), -(metricasTeto.comissao+metricasTeto.ir), '#dc2626'],
                    !isAVista && metricas.saldoDevedor>0 && ['(-) Quitação Banco', -metricas.saldoDevedor, -metricasTeto.saldoDevedor, '#dc2626'],
                  ].filter(Boolean).map(([label,base,tetoV,color],i)=>(
                    <tr key={'r'+i} style={{ borderBottom:'1px solid #f1f5f9' }}>
                      <td style={{ padding:'9px 14px', color:'#334155' }}>{label}</td><td/>
                      <td style={{ padding:'9px 14px', textAlign:'right', color, fontWeight:600 }}>{base>0?'+ ':'- '}R$ {fmt(Math.abs(base))}</td>
                      <td style={{ padding:'9px 14px', textAlign:'right', color, fontWeight:600 }}>{tetoV>0?'+ ':'- '}R$ {fmt(Math.abs(tetoV))}</td>
                    </tr>
                  ))}
                  <tr style={{ background:'#d1fae5', fontWeight:900 }}>
                    <td style={{ padding:'12px 14px', color:'#065f46', fontSize:14 }}>RESULTADO (B − A)</td><td/>
                    <td style={{ padding:'12px 14px', textAlign:'right', color:metricas.lucro>=0?'#10b981':'#dc2626', fontSize:18 }}>R$ {fmt(metricas.lucro)}</td>
                    <td style={{ padding:'12px 14px', textAlign:'right', color:metricasTeto.lucro>=0?'#047857':'#dc2626', fontSize:18 }}>R$ {fmt(metricasTeto.lucro)}</td>
                  </tr>
                  <tr style={{ background:'#dbeafe', fontWeight:900 }}>
                    <td style={{ padding:'12px 14px', color:'#084BA6', fontSize:14 }}>RETORNO ({isAVista?'ROI':'ROE'})</td><td/>
                    <td style={{ padding:'12px 14px', textAlign:'right', color:'#0D63DB', fontSize:20 }}>{fmtPct(metricas.roi)}</td>
                    <td style={{ padding:'12px 14px', textAlign:'right', color:'#f59e0b', fontSize:20 }}>{fmtPct(metricasTeto.roi)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </Section>

      {/* ── ETAPA 5: PROJEÇÃO DE FLUXO DE CAIXA ── */}
      <Section step="5" title="Projeção de Fluxo de Caixa" icon={LineChart} color="#6366f1" open={openSec.fluxo} onToggle={()=>toggleSec('fluxo')}
        badge={`${d.prazoVendaMeses||12} meses`}>
        <div style={{ display:'flex', flexDirection:'column', gap:16, paddingTop:14 }}>
          {/* Sumário */}
          <div style={{ display:'grid', gridTemplateColumns:'repeat(3, minmax(0, 1fr))', gap:12 }}>
            {[
              ['Total de Saídas',`R$ ${fmt(fluxo.totalSaidas)}`,'#ef4444','#fef2f2'],
              ['Receita Final',`R$ ${fmt(fluxo.totalEntradas)}`,'#10b981','#f0fdf4'],
              ['Resultado',`R$ ${fmt(fluxo.totalEntradas-fluxo.totalSaidas)}`,(fluxo.totalEntradas-fluxo.totalSaidas)>=0?'#10b981':'#ef4444',(fluxo.totalEntradas-fluxo.totalSaidas)>=0?'#d1fae5':'#fee2e2'],
            ].map(([l,v,c,bg])=>(
              <div key={l} style={{background:bg,borderRadius:12,padding:'14px 16px',textAlign:'center'}}>
                <div style={{fontSize:10,color:c,fontWeight:800,textTransform:'uppercase',marginBottom:6}}>{l}</div>
                <div style={{fontSize:22,fontWeight:900,color:c}}>{v}</div>
              </div>
            ))}
          </div>

          {/* Tabela fluxo */}
          <div style={{ borderRadius:10, border:'1px solid #e2e8f0', overflowX:'auto' }}>
            <table style={{ width:'100%', borderCollapse:'collapse', fontSize:12 }}>
              <thead>
                <tr style={{ background:'#111111' }}>
                  {['Mês','Descrição','Entradas','Saídas','Saldo Acumulado'].map((h,i)=>(
                    <th key={h} style={{ padding:'9px 12px', textAlign:i<=1?'left':'right', fontWeight:700, color:'#94a3b8', whiteSpace:'nowrap' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {fluxo.linhas.map((row,i)=>(
                  <tr key={i} style={{ borderBottom:'1px solid #f1f5f9', background:i%2===0?'white':'#fafafa' }}>
                    <td style={{ padding:'7px 12px', fontWeight:700, color:'#111111' }}>Mês {row.mes}</td>
                    <td style={{ padding:'7px 12px', color:'#64748b', fontSize:11 }}>{row.descricao}</td>
                    <td style={{ padding:'7px 12px', textAlign:'right', color:'#10b981', fontWeight:600 }}>{row.entrada>0?`+ R$ ${fmt(row.entrada)}`:'—'}</td>
                    <td style={{ padding:'7px 12px', textAlign:'right', color:'#dc2626', fontWeight:600 }}>{row.saida>0?`- R$ ${fmt(row.saida)}`:'—'}</td>
                    <td style={{ padding:'7px 12px', textAlign:'right', fontWeight:700, color:row.saldo>=0?'#10b981':'#dc2626', background:row.saldo>=0?'#f0fdf4':'#fef2f2' }}>R$ {fmt(row.saldo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* SAC / PRICE — não se aplica ao parcelamento judicial (12/09, achado do dono, mesmo
              motivo do PDF: RelatorioPDF.jsx). "SAC vs PRICE" é linguagem de financiamento
              BANCÁRIO, com contrato e taxa reais; o parcelamento do art. 895 do CPC é saldo
              hipotecado ao juízo, dividido por lei, sem escolha de sistema — e com CET=0%
              (default judicial) os dois sistemas nem chegam a divergir. O cronograma mês a mês
              já aparece no Fluxo de Caixa Mensal, logo acima. */}
          {/* 15/11 (arena, Fase 2): só com condição do EDITAL ou digitada pelo CLIENTE — sobre o default do sistema (5%/360/12%) a
              tabela era um financiamento que ninguém ofereceu, com cara de cronograma real. */}
          {!d.somenteAVista && ['edital', 'cliente'].includes(d.origemCondicoesPagamento) && <TabelaAmortizacao sacTabela={sacTab} priceTabela={priceTab} d={d}/>}
        </div>
      </Section>

      {/* Laudo/defesa (texto longo) saiu daqui: agora é o 3º relatório (Laudo de Viabilidade). O Mercadológico fica só com os números. */}

      {/* PRÓXIMO PASSO, destaque ao fim do Mercadológico: seguir para o Documental */}
      <div style={{ background:'#fff7ed', border:'2px solid #fdba74', borderRadius:16, padding:'18px 20px', display:'flex', gap:14, alignItems:'flex-start' }}>
        <ShieldAlert size={22} color="#ea580c" style={{ flexShrink:0, marginTop:2 }}/>
        <div style={{ flex:1, minWidth:0 }}>
          <div style={{ fontSize:14, fontWeight:900, color:'#9a3412', marginBottom:4 }}>Próximo passo para uma decisão segura</div>
          <div style={{ fontSize:12.5, color:'#7c2d12', lineHeight:1.7, marginBottom:12 }}>
            Arrematar em leilão é uma <strong>operação de risco</strong> e deve ser conduzida de forma profissional. A viabilidade financeira sozinha não basta: gere também a <strong>Análise Documental + Jurídica</strong> (ônus, gravames, ocupação e processo) antes de dar o lance.
          </div>
          {ROLES_SEM_DOCUMENTAL.includes(role) ? (
            <button onClick={() => setUpgrade({ tipo:'plano', titulo:'Análise Documental + Jurídica' })} style={{ padding:'11px 18px', background:'#1e3a8a', color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor:'pointer', display:'inline-flex', alignItems:'center', gap:8 }}>
              <Lock size={15}/> Análise Documental, disponível no Investidor Pro
            </button>
          ) : (
            <button onClick={()=> relDocumentalGerado ? setRelSel('documental') : gerarRelDocumental()} disabled={gerandoDocumental}
              style={{ padding:'11px 18px', background: gerandoDocumental?'#cbd5e1':'#1e3a8a', color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor: gerandoDocumental?'default':'pointer', display:'inline-flex', alignItems:'center', gap:8 }}>
              {gerandoDocumental ? <><Loader2 size={15} style={{animation:'spin 1s linear infinite'}}/> Gerando…</> : <><Scale size={15}/> {relDocumentalGerado ? 'Abrir Análise Documental + Jurídica' : 'Gerar Análise Documental + Jurídica'}</>}
            </button>
          )}
        </div>
      </div>

      {/* ── NOTA METODOLÓGICA (rodapé em letra pequena) ────────────────────────────────
          Pedido do dono: o referenciamento de apresentação — a metodologia de pesquisa e de
          análise no rodapé, para resguardo do que sustenta o parecer. Montada dos FATOS desta
          geração (origem dos comparáveis, período, área que prevaleceu, documento lido), não
          de texto fixo: rodapé que repete a mesma frase em todo relatório não resguarda nada. */}
      <NotaMetodologica tipo="mercadologico" dados={{ ...(analiseEntry?.result || { mercado }), cidade: d.cidade }} condicoesPagamento={{ somenteAVista: d.somenteAVista, sinalPercentual: d.sinalPercentual, prazoMeses: d.prazoMeses, origem: d.origemCondicoesPagamento, faltando: d.condicoesFaltando, parcelaMinima: d.parcelaMinimaEdital }} />

      {/* ── REGISTRO FOTOGRÁFICO (01/10, pedido do dono) — ao final, depois das projeções; o PDF
          traz a mesma grade numerada. Só quando o lote foi relido do banco (fotosLote ≠ null). */}
      {fotosLote && (
        <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 14, padding: 16, marginTop: 16 }}>
          <div style={{ fontSize: 13, fontWeight: 900, color: '#111111', textTransform: 'uppercase', marginBottom: 8 }}>
            Registro fotográfico {fotosLote.lista.length ? `— ${fotosLote.lista.length} foto${fotosLote.lista.length > 1 ? 's' : ''}` : ''}
          </div>
          {fotosLote.lista.length ? (
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
              {fotosLote.lista.map((u, i) => (
                <div key={u} style={{ minWidth: 0 }}>
                  <div style={{ position: 'relative', paddingTop: '66%', background: '#f8fafc', borderRadius: 8, overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                    <img src={u} alt={`Foto ${i + 1}`} loading="lazy" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  </div>
                  <div style={{ fontSize: 10.5, color: '#64748b', textAlign: 'center', marginTop: 3, fontWeight: 700 }}>Foto {String(i + 1).padStart(2, '0')}/{String(fotosLote.lista.length).padStart(2, '0')}</div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ fontSize: 12.5, color: '#64748b' }}>O leiloeiro não publicou fotos deste imóvel.</div>
          )}
          <div style={{ marginTop: 8, fontSize: 11, color: '#94a3b8' }}>As fotos entram no final do PDF, numeradas.</div>
        </div>
      )}

      {/* ── PRÓXIMO PASSO: A ANÁLISE DOCUMENTAL (28/08, pedido do dono) ──────────────────
          O mercadológico responde QUANTO vale e a que preço fecha a conta. Ele não responde
          se o imóvel PODE ser arrematado com segurança — ônus na matrícula, ocupação, dívida
          que passa para o arrematante, processo. Um cliente que lê só este relatório sai com
          meia decisão e a impressão de decisão inteira, que é o pior desfecho possível.
          Só aparece quando ainda FALTA gerar o documental — pronto, o card vira convite a
          agendar (o CTA roxo no painel documental). */}
      {/* FIM DO 1º RELATÓRIO DO EXPLORADOR (25/10, arena — passo 7): no lugar de um botão desabilitado ("disponível a
          partir do Pro"), o convite com preço e checkout direto — é o pico de intenção. "Entenda cada número" explica
          as seções que JÁ estão na tela (nada de IA, nada de custo). */}
      {!isStaffAnalise && !relDocumentalGerado && ROLES_SEM_DOCUMENTAL.includes(role) && (
        <div style={{ background:'#eef2ff', border:'2px solid #c7d2fe', borderRadius:16, padding:'18px 20px', marginTop:14 }}>
          <div style={{ display:'flex', gap:14, alignItems:'flex-start' }}>
            <Scale size={22} color="#1e3a8a" style={{ flexShrink:0, marginTop:2 }}/>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ fontSize:14.5, fontWeight:900, color:'#1e3a8a', marginBottom:4, lineHeight:1.4 }}>Você já sabe quanto vale. Antes do lance falta saber quem conduz o leilão e se a documentação esconde uma bomba.</div>
              <div style={{ fontSize:12.5, color:'#1e40af', lineHeight:1.7, marginBottom:12 }}>
                No <strong>Investidor Pro{precoPro ? ` (${precoPro})` : ''}</strong>: quem é o leiloeiro e o link do lote, o edital e a matrícula, a análise jurídica (ônus, ocupação, dívidas que passam para o arrematante) e 10 relatórios por mês.
              </div>
              <div style={{ display:'flex', gap:12, alignItems:'center', flexWrap:'wrap' }}>
                <button onClick={() => irCheckoutPro('analise_pos_relatorio')}
                  style={{ padding:'11px 18px', background:'#0D63DB', color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor:'pointer', display:'inline-flex', alignItems:'center', gap:8 }}>
                  <Sparkles size={15}/> Assinar o Investidor Pro{precoPro ? ` · ${precoPro}` : ''}
                </button>
                <button onClick={() => setEntendaAberto(v => !v)}
                  style={{ background:'none', border:'none', padding:0, color:'#1e3a8a', fontSize:12.5, fontWeight:700, textDecoration:'underline', cursor:'pointer' }}>
                  {entendaAberto ? 'Fechar a explicação' : 'Entenda cada número deste relatório'}
                </button>
              </div>
            </div>
          </div>
          {entendaAberto && (
            <div style={{ marginTop:14, background:'white', border:'1px solid #c7d2fe', borderRadius:12, padding:'12px 14px', fontSize:12.5, color:'#334155', lineHeight:1.65 }}>
              {[
                ['Valores de referência (topo)', 'a avaliação do leilão, o lance mínimo da praça e a venda estimada no mercado — os três números que você compara.'],
                ['Custo total estimado do arremate', 'o que sai do seu bolso além do lance: comissão do leiloeiro, ITBI e registro, débitos e reforma. O que não sabemos aparece como "não informado", nunca como zero.'],
                ['Avaliação Mercadológica', 'imóveis comparáveis à venda e para alugar na região, em níveis de proximidade; quanto mais amostras, mais firme o valor.', 'sec-mercado'],
                ['Análise de Viabilidade', 'lance sem disputa × com disputa (o teto até onde a conta ainda fecha), o lucro na revenda e o retorno (ROI).', 'sec-viabilidade'],
                ['Fluxo de caixa', 'mês a mês, quanto entra e quanto sai até a venda — mostra o dinheiro que fica parado.'],
              ].map(([t, ds, alvo]) => (
                <div key={t} style={{ marginBottom:6 }}>
                  <strong>{t}:</strong> {ds}{alvo && <> <button onClick={() => { try { document.getElementById(alvo)?.scrollIntoView({ behavior:'smooth', block:'start' }); } catch { /* rolagem é cortesia */ } }} style={{ background:'none', border:'none', padding:0, color:'#0D63DB', fontSize:12, fontWeight:700, cursor:'pointer', textDecoration:'underline' }}>ver</button></>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {!isStaffAnalise && !relDocumentalGerado && !ROLES_SEM_DOCUMENTAL.includes(role) && (
        <div style={{ background:'#eef2ff', border:'2px solid #c7d2fe', borderRadius:16, padding:'18px 20px', display:'flex', gap:14, alignItems:'flex-start', marginTop:14 }}>
          <Scale size={22} color="#1e3a8a" style={{ flexShrink:0, marginTop:2 }}/>
          <div style={{ flex:1, minWidth:0 }}>
            <div style={{ fontSize:14, fontWeight:900, color:'#1e3a8a', marginBottom:4 }}>Próximo passo: a Análise Documental e Jurídica</div>
            <div style={{ fontSize:12.5, color:'#1e40af', lineHeight:1.7, marginBottom:12 }}>
              Este relatório mostrou <strong>quanto o imóvel vale e a que preço a conta fecha</strong>. Ele não diz se dá para arrematar com segurança: <strong>ônus e gravames na matrícula, ocupação, dívidas que passam para o arrematante</strong> e a situação do processo. É a Análise Documental que responde isso — e é ela que muda um lance bom em um lance seguro.
            </div>
            <button onClick={() => { setRelSel(null); setTimeout(() => gerarRelDocumental(false), 0); }}
              disabled={gerandoDocumental || relDocumentalPreparando || ROLES_SEM_DOCUMENTAL.includes(role)}
              title={ROLES_SEM_DOCUMENTAL.includes(role) ? 'Disponível a partir do plano Investidor Pro' : ''}
              style={{ padding:'11px 18px', background: (gerandoDocumental || relDocumentalPreparando || ROLES_SEM_DOCUMENTAL.includes(role)) ? '#cbd5e1' : '#1e3a8a', color:'white', border:'none', borderRadius:10, fontWeight:800, fontSize:13, cursor: (gerandoDocumental || relDocumentalPreparando || ROLES_SEM_DOCUMENTAL.includes(role)) ? 'default' : 'pointer', display:'inline-flex', alignItems:'center', gap:8 }}>
              <Scale size={15}/> {gerandoDocumental || relDocumentalPreparando ? 'Gerando a Documental…' : 'Gerar a Análise Documental'}
            </button>
            {ROLES_SEM_DOCUMENTAL.includes(role) && (
              <div style={{ fontSize:11, color:'#1e3a8a', marginTop:8 }}>A Análise Documental está disponível a partir do plano Investidor Pro.</div>
            )}
          </div>
        </div>
      )}

      </>)}

      {/* Guia Pós-Arrematação, Financiamento e registro ONR foram movidos para o
          ACOMPANHAMENTO (tela do Caso), o pós-arremate não pertence à análise de
          orientação. Lá aparecem num botão fixo + popup após sinalizar o arremate. */}

        </div>{/* fim central */}
      </div>{/* fim grid 2 colunas */}

      {/* Popup de compra (passo 5): upgrade para o Investidor Pro quando o cliente esbarra
          num relatório bloqueado por plano ou por cota. Abre no lugar, sem tirar o cliente da
          análise. O CTA usa o fluxo de assinatura existente (/planos); quando o checkout do
          passo 7 estiver pronto, é só repontar aqui. */}
      {upgrade && (
        <div onClick={() => setUpgrade(null)}
          style={{ position:'fixed', inset:0, background:'rgba(15,23,42,0.6)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:1000, padding:16 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background:'white', borderRadius:18, width:'100%', maxWidth:440, overflow:'hidden', boxShadow:'0 20px 60px rgba(0,0,0,0.3)' }}>
            <div style={{ background:'linear-gradient(135deg,#0D63DB,#084BA6)', padding:'22px 24px', color:'white' }}>
              <div style={{ display:'inline-flex', alignItems:'center', gap:8, background:'rgba(255,255,255,0.18)', borderRadius:20, padding:'4px 12px', fontSize:11, fontWeight:800, letterSpacing:0.5, textTransform:'uppercase' }}>
                <Sparkles size={13}/> Investidor Pro{precoPro ? ` · ${precoPro}` : ''}
              </div>
              <div style={{ fontSize:13, fontWeight:700, marginTop:10, lineHeight:1.45 }}>
                Quem é o leiloeiro, o link do lote, o edital, a matrícula e a análise jurídica — e 10 relatórios por mês.
              </div>
              <div style={{ fontSize:20, fontWeight:900, marginTop:12, lineHeight:1.2 }}>
                {upgrade.tipo === 'cota'
                  ? (ehAmostra ? 'Assine para gerar o relatório' : 'Você usou suas análises do mês')
                  : 'Desbloqueie a análise completa'}
              </div>
              <div style={{ fontSize:13, opacity:0.92, marginTop:6, lineHeight:1.55 }}>
                {upgrade.tipo === 'cota'
                  ? (ehAmostra
                      ? 'O plano Explorador busca os leilões e avisa das oportunidades. No Investidor Pro você gera 10 relatórios mercadológicos por mês.'
                      : `Você atingiu o limite de ${limiteRole} análises mensais. Assine o Investidor Pro e continue analisando com folga.`)
                  : `${upgrade.titulo ? `"${upgrade.titulo}" faz parte do ` : 'Faz parte do '}Investidor Pro: a leitura jurídica e a reunião com analista que decidem o lance com segurança.`}
              </div>
            </div>
            <div style={{ padding:'20px 24px' }}>
              <div style={{ fontSize:12, fontWeight:800, color:'#64748b', textTransform:'uppercase', letterSpacing:0.5, marginBottom:10 }}>O que você desbloqueia</div>
              <div style={{ display:'flex', flexDirection:'column', gap:10 }}>
                {[
                  ['⚖️','Análise Documental + Jurídica','Edital e matrícula lidos (ônus, gravames, ocupação) mais o processo no CNJ e as certidões.'],
                  // 28/08: aqui anunciava o "Laudo de Viabilidade (Parecer Final)". Ele saiu do
                  // fluxo, e vitrine de plano pago que promete entrega descontinuada é promessa
                  // de venda que o produto não cumpre. O parecer final passou a ser a reunião.
                  ['🗓️','Reunião com um analista BidPro','O parecer final sobre a operação, com um especialista, depois dos dois relatórios.'],
                  ['📊','Mais análises por mês','Volume de relatórios mercadológicos folgado para investir sem travar.'],
                ].map(([ic,t,ds],i) => (
                  <div key={i} style={{ display:'flex', gap:10, alignItems:'flex-start' }}>
                    <span style={{ fontSize:18, flexShrink:0 }}>{ic}</span>
                    <div>
                      <div style={{ fontSize:13.5, fontWeight:800, color:'#111' }}>{t}</div>
                      <div style={{ fontSize:12, color:'#64748b', lineHeight:1.5 }}>{ds}</div>
                    </div>
                  </div>
                ))}
              </div>
              <button onClick={() => { const t = upgrade?.tipo; setUpgrade(null); irCheckoutPro(t === 'cota' ? 'analise_modal_cota' : 'analise_modal_plano'); }}
                style={{ width:'100%', marginTop:18, padding:'13px', background:'#0D63DB', color:'white', border:'none', borderRadius:12, fontWeight:800, fontSize:15, cursor:'pointer' }}>
                Assinar o Investidor Pro{precoPro ? ` · ${precoPro}` : ''} →
              </button>
              <button onClick={() => setUpgrade(null)}
                style={{ width:'100%', marginTop:8, padding:'10px', background:'none', color:'#94a3b8', border:'none', fontSize:13, fontWeight:600, cursor:'pointer' }}>
                Agora não
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`@keyframes spin{to{transform:rotate(360deg);}}`}</style>
    </div>
  );
}
