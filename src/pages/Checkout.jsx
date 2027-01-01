import React, { useState, useEffect, useRef } from 'react';
import { senhaForte, requisitosSenha } from '../lib/senha.js';
import { validarNome, validarNomeCadastro, normalizarNome } from '../lib/nome.js';
import { salvarConvite, CHAVE_PLANO } from '../utils/convitePendente';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { acessoAssessoria } from '../lib/assessoria-acesso';
import { useAuth } from '../contexts/AuthContext';
import { termosUsoPendente, abrirTermosModal } from '../components/TermosAtualizadosModal';
import { trackCheckoutIniciado, trackPlanContratado, trackCadastro } from '../utils/gtag';
import { Loader2, CheckCircle2, ExternalLink, Briefcase, ShieldCheck, TrendingUp, Headphones, ArrowUpRight, ArrowDownRight, AlertTriangle, RefreshCw, MapPin } from 'lucide-react';
import LogoB from '../components/LogoB';
import { PLANOS as PLANOS_STATIC } from '../data/cursos';
import OfertaCombo, { podeOferecerCombo, ComboCheckbox, AvisoProParaCombo, AvisoProAnualParaVeiculos } from '../components/OfertaCombo';
import { supabase } from '../utils/supabase';
import { fetchPlanosComConfig } from '../utils/planosConfig';
import { apiCall } from '../utils/apiCall';
import { registrarEvento } from '../utils/tracker';
import { DESTAQUES_ENTRADA, vagasEPrazo } from '../data/ofertaEntrada';
import { motivoErroAuth } from '../lib/erroAuth.js';
import { salvarRef } from '../utils/ref';
import { reportarErroCliente } from '../utils/reportarErro';
import { versaoTermoProduto, termoDoProduto } from '../utils/termos';
import PagamentoServico, { obterDeviceId } from '../components/PagamentoServico';
import { parcelamento, POLITICA_PARCELAMENTO } from '../utils/parcelamento';
import { useJurosCartao } from '../utils/jurosCartao';
import { useCartaoSeguroMP } from '../utils/cartaoSeguroMP';
import EnderecoAutocomplete from '../components/EnderecoAutocomplete';
import { ESTADOS_UF } from '../data/cidades';
import { pedirComprovanteEmail, esquecerComprovanteEmail } from '../lib/comprovanteEmail.jsx';
import { useCaptcha } from '../hooks/useCaptcha.jsx'; // #234: login/cadastro fora do Login.jsx sem captchaToken eram recusados
import { mpDesligado } from '../utils/gatewayPrincipal';
import PagamentoNaTela from '../components/PagamentoNaTela';

const ckInp = { padding: '9px 11px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, color: '#111', background: 'white', outline: 'none', boxSizing: 'border-box' };

const PLANOS_PAGOS = ['top2', 'clube', 'assessorado'];
// 20/10: Veículos e Combo são assinaturas próprias (ver "DUAS TRILHAS" em api/_webhook-core.js) — nunca
// "troca de plano" da assinatura atual: criam uma nova; a antiga da mesma trilha é cancelada pelo webhook
// depois do 1º pagamento (o Combo substitui o Pro e o Veículos). O acesso vive em perfis.acesso_veiculos_ate.
const PLANOS_VEICULOS = ['veiculos', 'combo'];
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAVE_VOLTA = 'tsn_checkout_volta';

// Mapeia mensagens técnicas de erro do Asaas para orientações amigáveis
const MENSAGENS_RECUSA = [
  {
    detectar: ['INSUFFICIENT_FUNDS', 'saldo insuficiente', 'insufficient'],
    titulo: 'Saldo ou limite insuficiente',
    orientacao: 'Seu cartão não possui limite disponível para esta transação. Tente outro cartão, realize um pagamento via PIX, ou libere o limite com seu banco.',
    icone: '💳',
  },
  {
    detectar: ['EXPIRED_CARD', 'cartão vencido', 'expired'],
    titulo: 'Cartão vencido',
    orientacao: 'O cartão informado está expirado. Use um cartão com data de validade vigente ou escolha pagar via PIX ou boleto.',
    icone: '📅',
  },
  {
    detectar: ['INVALID_SECURITY_CODE', 'cvv', 'security code', 'código de segurança'],
    titulo: 'Código de segurança inválido',
    orientacao: 'O CVV digitado não corresponde ao cartão. Verifique os 3 dígitos no verso do cartão (ou 4 dígitos na frente, para Amex).',
    icone: '🔒',
  },
  {
    detectar: ['TRANSACTION_NOT_PERMITTED', 'não permitida', 'not permitted', 'bloqueado'],
    titulo: 'Transação não permitida pelo banco',
    orientacao: 'Seu banco bloqueou a transação. Acesse o app do seu banco, libere compras online ou entre em contato com a central de atendimento do cartão.',
    icone: '🏦',
  },
  {
    detectar: ['CREDIT_LIMIT_EXCEEDED', 'limite excedido', 'limit exceeded'],
    titulo: 'Limite do cartão excedido',
    orientacao: 'Você atingiu o limite de crédito disponível. Tente outro cartão ou escolha pagar via PIX para ativação imediata.',
    icone: '📊',
  },
  {
    detectar: ['INVALID_CARD_DATA', 'dados inválidos', 'invalid card'],
    titulo: 'Dados do cartão inválidos',
    orientacao: 'Os dados do cartão foram recusados. Confira o número, o nome impresso, a validade e o CVV. Tente novamente ou use outro meio de pagamento.',
    icone: '⚠️',
  },
];

function mapearErro(msg = '') {
  const lower = msg.toLowerCase();
  for (const m of MENSAGENS_RECUSA) {
    if (m.detectar.some(d => lower.includes(d.toLowerCase()))) return m;
  }
  return null;
}

// Passo de IDENTIFICAÇÃO por CPF no link de VENDA da assessoria (parceiro/sistema compartilha
// ?plano=assessorado&ref=CODE). Um convidado NÃO-logado digita o CPF e é orientado: reusa
// /api/verificar-cpf (rate-limit por IP + hash determinístico; NUNCA devolve nome/dados — só o
// suficiente pra guiar). Dois caminhos: sem cadastro (cria a conta e contrata) ou já tem conta
// (entra e contrata). Desde 06/10 a assessoria NÃO exige assinar o Investidor Pro: enquanto ela
// está ativa, os benefícios do Pro vêm junto (regra_negocio['assessoria.inclui_pro']).
function IdentificacaoCpfAssessoria({ nav, refCode }) {
  const [cpf, setCpf] = useState('');
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState('');
  const [nivel, setNivel] = useState(null); // 'novo' | 'conta'
  const refQ = refCode ? `&ref=${refCode}` : '';
  const fmtCpf = (v) => v.replace(/\D/g, '').slice(0, 11)
    .replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');

  const identificar = async () => {
    const limpo = cpf.replace(/\D/g, '');
    if (limpo.length !== 11) { setErro('Digite os 11 dígitos do CPF.'); return; }
    setErro(''); setLoading(true);
    try {
      const res = await apiCall('/api/verificar-cpf', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cpf: limpo, produto: { tipo: 'plano', planoKey: 'assessorado' } }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setErro(d.error || 'Não foi possível verificar agora. Tente em instantes.'); return; }
      setNivel(d.temConta ? 'conta' : 'novo');
    } catch { setErro('Falha de conexão. Tente de novo.'); }
    finally { setLoading(false); }
  };
  const card = (children) => (
    <div style={{ minHeight: '100vh', background: '#111111', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '40px 20px' }}>
      <div style={{ maxWidth: 460, width: '100%', textAlign: 'center', background: '#1a1a1a', border: '1px solid #334155', borderRadius: 20, padding: '36px 32px' }}>{children}</div>
    </div>
  );
  const cta = (texto, destino) => (
    <button onClick={() => nav(destino)} style={{ width: '100%', padding: '14px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: 'pointer', marginBottom: 12 }}>{texto}</button>
  );
  const trocarCpf = (
    <button onClick={() => { setNivel(null); setCpf(''); }} style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: 13, cursor: 'pointer' }}>Usar outro CPF</button>
  );

  const beneficio = (
    <p style={{ color: '#64748b', fontSize: 12.5, lineHeight: 1.6, marginBottom: 18 }}>
      Sem mensalidade: enquanto a assessoria estiver ativa, você tem <strong style={{ color: '#94a3b8' }}>tudo do Investidor Pro, imóveis e veículos</strong> incluído.
    </p>
  );

  if (nivel === 'conta') return card(<>
    <div style={{ fontSize: 40, marginBottom: 14 }}>✅</div>
    <h2 style={{ color: 'white', fontSize: 21, fontWeight: 900, marginBottom: 12 }}>Encontramos seu cadastro</h2>
    <p style={{ color: '#94a3b8', fontSize: 14, lineHeight: 1.7, marginBottom: 14 }}>Entre na sua conta para contratar a assessoria — é rápido.</p>
    {beneficio}
    {cta('Entrar e contratar a assessoria →', `/login?next=${encodeURIComponent('/checkout?plano=assessorado')}`)}
    {trocarCpf}
  </>);

  if (nivel === 'novo') return card(<>
    <div style={{ fontSize: 40, marginBottom: 14 }}>🤝</div>
    <h2 style={{ color: 'white', fontSize: 21, fontWeight: 900, marginBottom: 12 }}>Vamos criar sua conta</h2>
    <p style={{ color: '#94a3b8', fontSize: 14, lineHeight: 1.7, marginBottom: 14 }}>
      Não encontramos cadastro com esse CPF — sem problema. Você <strong style={{ color: 'white' }}>cria sua conta e contrata a assessoria</strong> em seguida.
    </p>
    {beneficio}
    {cta('Criar conta e contratar →', `/checkout?plano=assessorado&cadastro=1${refQ}`)}
    {trocarCpf}
  </>);

  return card(<>
    <div style={{ fontSize: 40, marginBottom: 14 }}>🤝</div>
    <h2 style={{ color: 'white', fontSize: 22, fontWeight: 900, marginBottom: 10 }}>Contratar a Assessoria</h2>
    <p style={{ color: '#94a3b8', fontSize: 14, lineHeight: 1.7, marginBottom: 18 }}>Acompanhamento completo, do lance à imissão de posse. Digite seu CPF para começar.</p>
    <input value={cpf} inputMode="numeric" placeholder="Seu CPF" onChange={(e) => setCpf(fmtCpf(e.target.value))}
      onKeyDown={(e) => { if (e.key === 'Enter') identificar(); }}
      style={{ width: '100%', padding: '13px 14px', border: '1px solid #334155', borderRadius: 12, fontSize: 16, color: 'white', background: '#0f172a', outline: 'none', boxSizing: 'border-box', textAlign: 'center', letterSpacing: 1, marginBottom: 12 }} />
    {erro && <p style={{ color: '#f87171', fontSize: 12.5, marginBottom: 12 }}>{erro}</p>}
    <button onClick={identificar} disabled={loading} style={{ width: '100%', padding: '14px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: loading ? 'wait' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: loading ? 0.7 : 1, marginBottom: 12 }}>
      {loading ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Verificando…</> : 'Continuar →'}
    </button>
    <button onClick={() => nav('/planos')} style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: 13, cursor: 'pointer' }}>Ver todos os planos</button>
    <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
  </>);
}

export default function Checkout() {
  const nav = useNavigate();
  const { juros: jurosMp } = useJurosCartao(); // juros reais do 12× (gateway_taxas), 07/11
  const [params] = useSearchParams();
  const { user, role, refreshPerfil, nome: nomePerfil, loading: authCarregando } = useAuth();
  const planoKey = params.get('plano');
  // Retorno pós-ativação (?apos=<plano>): ao ativar um plano, volta direto para contratar o
  // seguinte. (Até 06/10 era o fluxo Pro→assessoria; links antigos com ?apos seguem valendo.) Assim o
  // link único de assessoria vira uma jornada só, reaproveitando os checkouts já testados.
  const aposPlano = params.get('apos') || '';
  // PLANO ÚNICO (22/12, dono): link antigo de Veículos ou Combo abre o Investidor Pro, que inclui os dois. A volta
  // do pagamento (`status`) não é redirecionada, para confirmar o que foi pago.
  useEffect(() => {
    const antigo = /^(veiculos|combo)(_anual)?$/.exec(params.get('plano') || '');
    if (!antigo || params.get('status')) return;
    const p = new URLSearchParams(params);
    p.set('plano', 'top2');
    if (antigo[2]) p.set('ciclo', 'anual');
    if (antigo[1] === 'veiculos') p.set('de', 'veiculos');
    nav(`/checkout?${p}`, { replace: true });
  }, [params, nav]);
  // Oferta do Combo no link de qualquer plano (21/10, dono) — troca o plano mantendo ref/promo do link.
  const irParaCombo = () => { const p = new URLSearchParams(params); p.set('plano', 'combo'); nav(`/checkout?${p}`); window.scrollTo(0, 0); };
  const promoCode = params.get('promo')?.toUpperCase() || '';
  const refCode = params.get('ref') || '';
  // `volta=<uuid>` (25/10, arena — passo 7): quem veio do cadeado de um lote (ImovelDetalhe/Analise) volta a ELE
  // depois do pagamento aprovado, e não à home. Só UUID (nunca caminho livre: seria um redirecionamento aberto).
  // Vai também para o localStorage com prazo curto: o Mercado Pago abre em OUTRA aba e devolve
  // `/checkout?plano=X&status=approved` sem o `volta` (o back_url é montado em api/mp.js).
  const voltaParam = (params.get('volta') || '').trim();
  const voltaId = RE_UUID.test(voltaParam) ? voltaParam.toLowerCase() : '';
  const voltaEhVeiculo = planoKey === 'veiculos' || /^veiculos_/.test(String(planoKey || '')) || (['combo', 'top2'].includes(planoKey) && params.get('de') === 'veiculos');
  const rotaVolta = voltaId ? `${voltaEhVeiculo ? '/veiculo/' : '/imovel/'}${voltaId}` : '';
  useEffect(() => {
    if (!rotaVolta) return;
    try { localStorage.setItem(CHAVE_VOLTA, JSON.stringify({ rota: rotaVolta, ts: Date.now() })); } catch { /* storage bloqueado: segue só com a URL */ }
  }, [rotaVolta]);
  // Destino depois de aprovado: o `volta` da URL, senão o guardado nesta máquina há menos de 2 h.
  const voltaGuardada = () => {
    try {
      const o = JSON.parse(localStorage.getItem(CHAVE_VOLTA) || 'null');
      const rota = o && Date.now() - Number(o.ts) < 2 * 3600 * 1000 && /^\/(imovel|veiculo)\/[0-9a-f-]{36}$/.test(String(o.rota || '')) ? o.rota : '';
      // Checkout abandonado não pode sequestrar a compra seguinte de OUTRA trilha (imóvel × veículo).
      if (rota.startsWith('/imovel/') && /^veiculos/.test(String(planoKey || ''))) return '';
      if (rota.startsWith('/veiculo/') && /^(clube|assessorado)/.test(String(planoKey || ''))) return '';
      return rota;
    } catch { return ''; /* storage bloqueado: fica com o da URL */ }
  };
  const destinoVolta = () => {
    const rota = rotaVolta || voltaGuardada();
    try { localStorage.removeItem(CHAVE_VOLTA); } catch { /* storage bloqueado: nada a limpar */ }
    return rota;
  };
  // `origem` (25/10): de qual botão a pessoa veio (alvo do lp_cta de origem). Só [a-z0-9_], curto.
  const origemParam = String(params.get('origem') || '').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40);
  const mpStatus = params.get('status'); // 'approved' | 'rejected' | 'pending', vindo do redirect MP
  const [PLANOS, setPLANOS] = useState(PLANOS_STATIC);
  // À prova de falha: nunca indexa um PLANOS indefinido e sempre cai no estático.
  const plano = (PLANOS && PLANOS[planoKey]) || PLANOS_STATIC[planoKey] || null;
  // Checkbox do Combo (21/10): troca o plano NA MESMA TELA (replace — o Voltar não passa por cada clique) e
  // lembra o plano de origem em `de` para desmarcar voltar a ele.
  const comboBase = planoKey === 'combo' ? params.get('de') : planoKey;
  const mostrarComboCheckbox = ['top2', 'veiculos'].includes(comboBase) && podeOferecerCombo(comboBase, role, PLANOS);
  const alternarCombo = (marcar) => {
    const p = new URLSearchParams(params);
    if (marcar) { p.set('plano', 'combo'); p.set('de', comboBase); } else { p.set('plano', comboBase); p.delete('de'); }
    nav(`/checkout?${p}`, { replace: true });
  };

  useEffect(() => {
    // Só troca o catálogo se veio um objeto válido — senão mantém o estático
    // (evita quebrar o checkout se a config do banco falhar/vier vazia).
    fetchPlanosComConfig()
      .then(p => { if (p && typeof p === 'object') setPLANOS(p); })
      .catch(() => {});
  }, []);

  // Persiste o código de referência do consultor
  useEffect(() => {
    if (refCode) salvarRef(refCode); // persiste com janela de 30 dias
  }, [refCode]);

  const [loading, setLoading] = useState(false);
  const [promoInfo, setPromoInfo] = useState(null);
  const [linkPagamento, setLinkPagamento] = useState(null);
  const [resultadoMudanca, setResultadoMudanca] = useState(null);
  const [erro, setErro] = useState('');
  const [pago, setPago] = useState(false); // tela de aprovado
  const [pagoPendente, setPagoPendente] = useState(false); // assinatura em análise (3DS/antifraude)
  // Pagou, mas o contrato não pôde ser emitido. Estado PRÓPRIO: sem ele, o cliente lia
  // "Preparando seu contrato…" e caía na home sem contrato e sem explicação (10/08).
  const [contratoFalhou, setContratoFalhou] = useState(false);
  // `?ciclo=anual` (21/10): /planos com o seletor no Anual abre o checkout já no anual.
  const [modalidade, setModalidade] = useState(() => (params.get('ciclo') === 'anual' ? 'anual' : 'mensal')); // 'mensal' | 'anual' | 'vista'
  // `checkout_aberto` (25/10, arena pré-login): uma vez por montagem, com plano + ciclo PEDIDO na URL. Fecha a
  // conta "escolheu anual em /planos" (lp_cta planos_*_anual) × "chegou ao checkout no anual" — antes o ciclo se
  // perdia no caminho do login e nada deixava rastro. Retorno do gateway (?status=) não conta como abertura.
  const checkoutAbertoRef = useRef(false);
  useEffect(() => {
    if (checkoutAbertoRef.current || mpStatus || authCarregando) return; // espera a sessão: senão logado=0 mentiria
    checkoutAbertoRef.current = true;
    registrarEvento('checkout_aberto', {
      alvo: String(planoKey || '(sem plano)'),
      detalhe: `ciclo=${params.get('ciclo') === 'anual' || /_anual$/.test(String(planoKey || '')) ? 'anual' : 'mensal'};logado=${user ? 1 : 0}${origemParam ? `;origem=${origemParam}` : ''}${voltaId ? ';volta=1' : ''}`,
    });
  }, [planoKey, mpStatus, params, user, authCarregando]);
  const [aceitouTermos, setAceitouTermos] = useState(false);
  const [asaasIds, setAsaasIds] = useState(null); // { subscriptionId, paymentId }
  // Pagamento NA NOSSA TELA (13/12, dono): { tipo: 'assinatura' } ou { tipo: 'diferenca', paymentId, valor, ok }.
  const [pagNaTela, setPagNaTela] = useState(null);
  // Cartão recusado no Asaas → o cartão do Mercado Pago abre nesta tela (13/12, dono). Mostra o aviso e impede
  // que a recusa no MP mande a pessoa de volta ao Asaas (laço).
  const [reservaMp, setReservaMp] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const [gatewayUsado, setGatewayUsado] = useState(null); // 'mp' | 'asaas'
  const [ofertandoFallback, setOfertandoFallback] = useState(false); // cliente recusado no MP, oferece Asaas
  const [showPagamento, setShowPagamento] = useState(false); // PagamentoServico inline (assessorado)
  const [showPixAnual, setShowPixAnual] = useState(false); // Investidor Pro anuidade à vista no PIX
  const [pixAnualFase, setPixAnualFase] = useState('pagando'); // pagando | ativando | erro
  const pixAnualPidRef = React.useRef(null); // paymentId do PIX-anuidade, p/ retry da ativação
  // Cadastro inline do visitante não-logado (cria a conta no próprio checkout)
  const [su, setSu] = useState({ nome: '', email: '', senha: '', aceite: false });
  const captcha = useCaptcha();
  const [card, setCard] = useState({ nome: '' }); // número/validade/CVV: Secure Fields do MP
  const [etapa, setEtapa] = useState('ident'); // 'ident' (dados) | 'pgto' (cartão), só top2 não-logado
  const [suErro, setSuErro] = useState('');
  const [suLoading, setSuLoading] = useState(false);
  const [contaCriada, setContaCriada] = useState(false);
  // Secure Fields do MP (24/09): número/validade/CVV montados só na etapa do cartão do top2 sem login.
  const cartaoSeguro = useCartaoSeguroMP(!user && !contaCriada && planoKey === 'top2' && etapa === 'pgto', 'checkout');
  const pollingRef = React.useRef(null);
  const jaConfirmouRef = React.useRef(false);
  const assinandoRef = React.useRef(false); // trava anti-duplo-clique na assinatura
  const iniciandoRef = React.useRef(false); // trava anti-duplo-clique no botão "Ir para pagamento"
  // 05/10 (pendência 117): trava SÍNCRONA do "Criar conta grátis" — suLoading é estado e só
  // vale no próximo render; dois cliques no mesmo tick criavam a conta duas vezes.
  const criandoContaRef = React.useRef(false);

  // Limpa o formulário inline ao trocar de plano (evita dados do plano anterior).
  useEffect(() => {
    setSu({ nome: '', email: '', senha: '', aceite: false });
    setCard({ nome: '' });
    setEtapa('ident'); setSuErro('');
  }, [planoKey]);

  // Endereço do assinante — obrigatório antes de pagar um produto pago (usado em
  // contratos de assessoria / leilão clube e na pré-filtragem da Busca).
  const [end, setEnd] = useState({ cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '' });
  const [cpf, setCpf] = useState('');
  const [nomeFat, setNomeFat] = useState('');
  const [endLoaded, setEndLoaded] = useState(false);
  const [cepLoadingCk, setCepLoadingCk] = useState(false);
  const [cicloAtual, setCicloAtual] = useState(null); // ciclo vigente do plano (mensal/anual)
  useEffect(() => {
    if (!user?.id) return;
    supabase.from('perfis')
      .select('nome,plano_ciclo,plano_vencimento,endereco_cep,endereco_logradouro,endereco_numero,endereco_complemento,endereco_bairro,endereco_cidade,endereco_uf')
      .eq('id', user.id).single()
      .then(({ data }) => {
        if (data) {
          setEnd({
            cep: data.endereco_cep || '', logradouro: data.endereco_logradouro || '', numero: data.endereco_numero || '',
            complemento: data.endereco_complemento || '', bairro: data.endereco_bairro || '', cidade: data.endereco_cidade || '', uf: data.endereco_uf || '',
          });
          setNomeFat(data.nome || '');
          setCicloAtual(data.plano_ciclo || null);
        }
        setEndLoaded(true);
      }, () => setEndLoaded(true)); // erro no perfil não pode travar o checkout
    // CPF do próprio titular, decifrado no backend, para pré-preencher (o texto
    // claro não fica mais no perfil/metadata; o valor vem via endpoint seguro).
    apiCall('/api/cpf-revelar', { method: 'POST', body: JSON.stringify({ ids: [user.id], full: true }) })
      .then(r => r.json()).then(d => { const c = d?.cpfs?.[user.id]; if (c) setCpf(c); }).catch(() => {});
  }, [user?.id]);

  // Assessoria é 1 arrematação POR CONTRATO (regra do dono): quem já tem uma em
  // andamento só contrata a próxima depois de SINALIZAR o arremate. O servidor
  // decide (/api/assessoria-status); erro de rede não trava o checkout (fail-open —
  // o pagamento continua sendo uma ação manual e o contrato registra a operação).
  const [assessoriaStatus, setAssessoriaStatus] = useState(null);
  useEffect(() => {
    if (planoKey !== 'assessorado' || !user?.id) { setAssessoriaStatus(null); return; }
    let vivo = true;
    apiCall('/api/assessoria-status')
      // O fail-open acima só valia para erro de REDE: um 5xx resolve a promise normalmente e o
      // corpo de erro ({error: '...'}) virava um status sem `podeContratar` → falsy → a tela de
      // bloqueio aparecia numa contratação de R$ 4.800-6.000 por causa de um soluço do servidor.
      // Agora só um veredito EXPLÍCITO do servidor bloqueia; qualquer outra coisa libera.
      .then(async (r) => (r.ok ? await r.json().catch(() => null) : null))
      .then(d => {
        if (!vivo) return;
        setAssessoriaStatus(typeof d?.podeContratar === 'boolean' ? d : { podeContratar: true, motivo: 'indisponivel' });
      })
      .catch(() => { if (vivo) setAssessoriaStatus({ podeContratar: true, motivo: 'ok' }); });
    return () => { vivo = false; };
    // `role` na dep: ao voltar do Pro recém-assinado (fluxo guiado), o gate re-consulta
    // com o papel novo (top2) e libera a assessoria sem precisar recarregar a página.
  }, [planoKey, user?.id, role]);

  const temModalidade = planoKey === 'assessorado' || planoKey === 'clube';
  // Anual em todos os planos de assinatura (21/10, dono), mesmo desconto do Pro — só aparece se houver preço anual.
  const temToggleAnual = ['top2', 'veiculos', 'combo'].includes(planoKey) && Number(plano?.precoAnual) > 0;
  // Desconto REAL do anual (o selo dizia "20% off" fixo: 899 sobre 12 × 89,90 é 16,7%).
  const descontoAnualPct = Number(plano?.precoAnual) > 0 && Number(plano?.preco) > 0
    ? Math.round((1 - Number(plano.precoAnual) / (Number(plano.preco) * 12)) * 100) : 0;
  const mesesGratisAnual = Number(plano?.precoAnual) > 0 && Number(plano?.preco) > 0
    ? Math.round(12 - Number(plano.precoAnual) / Number(plano.preco)) : 0;
  const planoApiKey = temModalidade && modalidade === 'vista'
    ? `${planoKey}_vista`
    : temToggleAnual && modalidade === 'anual' ? `${planoKey}_anual` : planoKey;

  useEffect(() => {
    if (planoKey && PLANOS_STATIC[planoKey]) {
      trackCheckoutIniciado(planoKey, PLANOS_STATIC[planoKey]?.valor || 0);
    }
  }, [planoKey]);

  useEffect(() => {
    if (!promoCode) return;
    import('../utils/supabase').then(({ supabase }) => {
      supabase.from('links_promo').select('*').eq('codigo', promoCode).eq('ativo', true).single()
        .then(({ data }) => { if (data) setPromoInfo(data); });
    });
  }, [promoCode]);

  React.useEffect(() => {
    if (!plano && planoKey !== 'explorador') nav('/');
    // Plano desligado no banco (ex.: Leilão Club, aposentado em 21/10) não vende por link antigo.
    else if (plano?.ativo === false && mpStatus !== 'approved' && !/^(veiculos|combo)/.test(planoKey)) nav('/planos', { replace: true });
  }, [planoKey, plano?.ativo]);

  // Ativa plano quando MP redireciona de volta com status=approved.
  //
  // O QUERY PARAM NÃO É PROVA DE PAGAMENTO (corrigido em 07/08 — achado da varredura de
  // 05/08). Antes, `?plano=clube&status=approved` bastava: qualquer usuário logado que
  // abrisse essa URL (link compartilhado, histórico do navegador, curiosidade) via a tela
  // "Pagamento aprovado!", tinha um ACEITE de contrato gravado sem transação nenhuma e ainda
  // era mandado para o fluxo de contrato. Quem ativa o plano é o webhook, no servidor; então
  // agora conferimos NO SERVIDOR que o plano ficou ativo antes de comemorar. O webhook às
  // vezes chega alguns segundos depois do redirect, daí as tentativas espaçadas; se mesmo
  // assim não confirmar, cai na tela honesta de "Pagamento em análise" (pagoPendente), que já
  // existe e não grava aceite nem gera contrato.
  useEffect(() => {
    if (mpStatus !== 'approved' || jaConfirmouRef.current) return;
    jaConfirmouRef.current = true;
    let vivo = true;
    (async () => {
      const HIER = ['explorador', 'top2', 'assessorado', 'clube'];
      const alvo = HIER.indexOf(String(planoKey || '').replace(/_(anual|vista|mensal)$/i, ''));
      const ehVeiculos = PLANOS_VEICULOS.includes(planoKey);
      for (let i = 0; i < 6 && vivo; i++) { // ~30s de tolerância para o webhook
        let p = null;
        try { p = await refreshPerfil?.(); } catch { /* tenta de novo */ }
        // Veículos/Combo: a prova é o acesso a veículos gravado pelo webhook (o role do Veículos não muda).
        if (ehVeiculos) {
          const { data: temAcesso, error: eAc } = await supabase.rpc('tem_acesso_veiculos');
          if (eAc) console.warn('[checkout] confirmação do acesso a veículos:', eAc.message); // tenta de novo no próximo ciclo
          const roleOk = planoKey !== 'combo' || HIER.indexOf(String(p?.role || '').replace(/_anual$/, '')) >= 1;
          if (temAcesso === true && roleOk) { if (vivo) confirmarPagamento(); return; }
          await new Promise(r => setTimeout(r, 5000));
          continue;
        }
        const atual = HIER.indexOf(String(p?.role || '').replace(/_anual$/, ''));
        if (alvo < 0 || (atual >= 0 && atual >= alvo)) { if (vivo) confirmarPagamento(); return; }
        await new Promise(r => setTimeout(r, 5000));
      }
      if (vivo) setPagoPendente(true);
    })();
    return () => { vivo = false; };
  }, [mpStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // Polling automático — verifica a cada 8s se o Asaas confirmou o pagamento.
  // Trava de segurança: para após ~10 min (75 tentativas) e avisa o cliente,
  // em vez de ficar "aguardando" para sempre se o webhook falhar.
  useEffect(() => {
    if (!asaasIds || pago) return;
    setVerificando(true);
    let tentativas = 0;
    const MAX_TENTATIVAS = 75; // 75 × 8s ≈ 10 min
    const verificar = async () => {
      tentativas += 1;
      try {
        const res = await apiCall('/api/verificar-pagamento', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(asaasIds),
        });
        if (res.ok) {
          const data = await res.json();
          if (data.confirmado && !jaConfirmouRef.current) {
            jaConfirmouRef.current = true;
            clearInterval(pollingRef.current);
            setVerificando(false);
            confirmarPagamento();
            return;
          }
        }
      } catch (_) {}
      if (tentativas >= MAX_TENTATIVAS && !jaConfirmouRef.current) {
        clearInterval(pollingRef.current);
        setVerificando(false);
        setErro('Ainda não recebemos a confirmação do pagamento. Se você já pagou, o acesso é liberado automaticamente assim que o banco confirmar (pode levar alguns minutos). Você pode fechar esta tela com segurança, ou tentar novamente.');
      }
    };
    verificar(); // primeira verificação imediata
    pollingRef.current = setInterval(verificar, 8000);
    return () => clearInterval(pollingRef.current);
  }, [asaasIds, pago]);

  // Purchase — evento de CONVERSÃO (Meta Pixel + Google Ads). Dispara UMA única vez
  // quando o pagamento é APROVADO. Todos os fluxos de sucesso convergem em setPago(true):
  // confirmarPagamento (redirect MP · polling Asaas · PagamentoServico inline) e
  // assinarComCadastro (visitante). pagoPendente (análise antifraude) NÃO conta — a
  // conversão só é contabilizada quando a assinatura é efetivamente aprovada. Sem isto,
  // Meta/Google mediam clique e início de checkout, mas NÃO a venda (métrica que otimiza
  // campanha e mede ROI). O valor real é reforçado depois server-side no webhook (CAPI).
  const compradoRef = useRef(false);
  useEffect(() => {
    if (!pago || compradoRef.current) return;
    compradoRef.current = true;
    try {
      // event_id determinístico p/ DEDUP com o servidor (Meta CAPI). MESMO formato do
      // backend (api/_meta-capi.js → purchaseEventId): pur_<userId>_<planoBase>_<YYYYMMDD UTC>.
      // A base (top2/clube/assessorado) sem sufixo casa com o mapeamento do webhook.
      const base = String(planoApiKey || planoKey || '').replace(/_(anual|vista|mensal)$/i, '');
      const dia = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const eventID = user?.id ? `pur_${user.id}_${base}_${dia}` : undefined;
      // Enhanced Conversions (Google): dados primários do titular p/ casar a conversão.
      const userData = { email: user?.email, nome: nomeFat || nomePerfil || user?.user_metadata?.nome, cidade: end.cidade, uf: end.uf, cep: end.cep };
      trackPlanContratado(planoApiKey || planoKey, Number(plano?.preco) || 0, eventID, userData);
    } catch { /* nunca bloqueia o fluxo */ }
  }, [pago]);

  if (!plano && planoKey !== 'explorador') return null;

  // Explorador (grátis): mesma lógica do fluxo pago, sem a etapa de pagamento —
  // cria a conta já confirmada e libera o acesso direto.
  const criarContaGratis = async () => {
    if (criandoContaRef.current) return;
    setSuErro('');
    const nome = normalizarNome(su.nome), email = su.email.trim().toLowerCase(), senha = su.senha;
    if (!nome || !email || !senha) { setSuErro('Preencha nome, e-mail e senha.'); return; }
    // Explorador é grátis: só o nome basta (dono, 11/11). O nome completo é cobrado só ao pagar.
    { const v = validarNomeCadastro(nome); if (!v.ok) { setSuErro(v.erro); return; } }
    if (!senhaForte(senha)) { setSuErro('A senha não atende aos requisitos listados.'); return; }
    if (!su.aceite) { setSuErro('Aceite os Termos de Uso para continuar.'); return; }
    criandoContaRef.current = true; // marca antes do 1º await
    setSuLoading(true);
    try {
      // 19/10 (#251): a conta nasce confirmada — antes, o código enviado ao e-mail prova que ele é seu.
      const comprovante = await pedirComprovanteEmail(email);
      if (!comprovante) { setSuLoading(false); return; }
      const res = await apiCall('/api/criar-conta-checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome, email, senha, comprovante_email: comprovante, ...(refCode ? { ref_codigo: refCode } : {}) }),
      });
      const data = await res.json();
      if (data?.codigo_necessario) esquecerComprovanteEmail(email);
      if (!res.ok) throw new Error(data.error || 'Não foi possível criar a conta.');
      // 18/08: a conversão de CADASTRO só disparava no Login.jsx — as três telas de criação
      // de conta do checkout (onde o tráfego PAGO aterrissa) nunca avisavam o Google Ads.
      // Cadastro pago existia no banco e não existia na campanha.
      trackCadastro(email, nome);
      // 19/08: signInWithPassword NÃO lança — devolve { error }; o try/catch antigo era
      // código morto e a falha de login mandava a pessoa DESLOGADA para /membros (o
      // PrivateRoute jogava no /login sem explicação). Mesmo tratamento do Promo.jsx.
      const { error: erroLogin } = await supabase.auth.signInWithPassword({ email, password: senha, options: await captcha.aguardarOpcoes() });
      if (erroLogin) {
        setSuErro('Conta criada! Não conseguimos entrar automaticamente — clique em "Já tenho conta — Entrar" e use o e-mail e a senha que você acabou de cadastrar.');
        setSuLoading(false);
        return;
      }
      nav('/membros');
    } catch (e) { setSuErro(e.message || 'Erro ao criar a conta.'); }
    finally { criandoContaRef.current = false; }
    setSuLoading(false);
  };

  // Assessoria (por arrematação) só pode ser contratada por assinante Investidor
  // Pro ou acima. Explorador/deslogado veem um upsell para assinar o Pro antes.
  // A regra saiu daqui para src/lib/assessoria-acesso.js em 09/09, junto com a da tela de
  // Planos e a do servidor. A lista literal que estava aqui tinha 'top2' mas NÃO 'top2_anual':
  // quem assinava o Investidor Pro ANUAL era mandado de volta para "assine o Pro". A regex
  // compartilhada (^top2) cobre os dois — e é o tipo de divergência que só some com fonte única.
  // Assessoria SEM exigir o Investidor Pro (06/10, regra_negocio['assessoria.inclui_pro']): o
  // explorador contrata direto. Só o visitante sem conta passa antes pela identificação por CPF
  // (link de venda do parceiro) — `cadastro=1` é a volta dela para criar a conta aqui mesmo.
  if (planoKey === 'assessorado' && acessoAssessoria(role) === 'requer_conta' && !user && params.get('cadastro') !== '1') {
    return <IdentificacaoCpfAssessoria nav={nav} refCode={refCode} />;
  }

  // Assessoria em ANDAMENTO (contratada e ainda sem arremate sinalizado): a próxima
  // só libera quando o cliente sinalizar a arrematação ("Arrematei") — regra de 1
  // operação por contrato. Leilão Club nem passa por aqui (assessoria já inclusa).
  if (planoKey === 'assessorado' && assessoriaStatus && !assessoriaStatus.podeContratar) {
    const ehClube = assessoriaStatus.motivo === 'clube_incluido';
    return (
      <div style={{ minHeight: '100vh', background: '#111111', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '40px 20px' }}>
        <div style={{ maxWidth: 480, textAlign: 'center', background: '#1a1a1a', border: '1px solid #334155', borderRadius: 20, padding: '40px 32px' }}>
          <div style={{ fontSize: 40, marginBottom: 16 }}>{ehClube ? '♾️' : '🏗️'}</div>
          <h2 style={{ color: 'white', fontSize: 22, fontWeight: 900, marginBottom: 12 }}>
            {ehClube ? 'Assessoria já inclusa no seu plano' : 'Você já tem uma assessoria em andamento'}
          </h2>
          <p style={{ color: '#94a3b8', fontSize: 14, lineHeight: 1.7, marginBottom: 24 }}>
            {ehClube
              ? <>Como membro do <strong style={{ color: '#c084fc' }}>Leilão Club</strong>, você tem assessoria completa para TODAS as suas arrematações — não precisa contratar avulsa. Fale com o time para iniciar o acompanhamento de um novo imóvel.</>
              : <>A assessoria é individual: <strong style={{ color: 'white' }}>uma arrematação por contrato</strong>. Assim que você arrematar o imóvel da assessoria atual e sinalizar com o botão <strong style={{ color: '#34d399' }}>"Arrematei"</strong> (em Minhas Análises), a contratação da próxima é liberada — mesmo antes de vender ou tomar posse.</>}
          </p>
          <button onClick={() => nav(ehClube ? '/painel' : '/analises')} style={{ width: '100%', padding: '14px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: 'pointer', marginBottom: 12 }}>
            {ehClube ? 'Falar com o time' : 'Ir para Minhas Análises'}
          </button>
          <button onClick={() => nav('/planos')} style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: 13, cursor: 'pointer' }}>
            Ver todos os planos
          </button>
        </div>
      </div>
    );
  }

  // Página de apresentação do plano Explorador (gratuito)
  if (planoKey === 'explorador') {
    const planoExp = PLANOS['explorador'];
    return (
      <div style={{ minHeight: '100vh', background: '#111111', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '40px 20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 380px) minmax(280px, 420px)', gap: 24, maxWidth: 840, width: '100%', alignItems: 'stretch' }} className="checkout-grid">
          {/* Coluna esquerda, apresentação */}
          <div style={{ color: 'white' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
              <div style={{ background: '#0D63DB', borderRadius: 12, padding: 10, fontSize: 20 }}>🏢</div>
              <div>
                <div style={{ fontWeight: 900, fontSize: 16, letterSpacing: 1 }}>BIDPRO BRASIL</div>
                <div style={{ fontSize: 11, color: '#64748b', letterSpacing: 2, textTransform: 'uppercase' }}>Leilão & Investimentos</div>
              </div>
            </div>
            <div style={{ fontSize: 11, fontWeight: 800, color: '#10b981', textTransform: 'uppercase', letterSpacing: 2, marginBottom: 10 }}>Plano Explorador, Gratuito</div>
            <h1 style={{ fontSize: 28, fontWeight: 900, lineHeight: 1.2, margin: '0 0 16px' }}>Comece a explorar leilões imobiliários sem pagar nada.</h1>
            <p style={{ color: '#94a3b8', fontSize: 14, lineHeight: 1.8, marginBottom: 28 }}>
              Crie sua conta gratuitamente e tenha acesso à plataforma BidPro Brasil, sem cartão de crédito, sem compromisso.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {[
                'Acesso à plataforma BidPro Brasil',
                'Calculadora de lances gratuita',
                'Visualização de leilões disponíveis',
                'Perfil de investidor ativo',
                'Suporte via chat da plataforma',
              ].map(r => (
                <div key={r} style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <div style={{ width: 22, height: 22, borderRadius: '50%', background: '#10b98122', border: '1px solid #10b98144', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <span style={{ color: '#10b981', fontSize: 12 }}>✓</span>
                  </div>
                  <span style={{ fontSize: 13, color: '#cbd5e1' }}>{r}</span>
                </div>
              ))}
            </div>
            {podeOferecerCombo(planoKey, role, PLANOS) && (
              <div style={{ marginTop: 28 }}><OfertaCombo planoKey={planoKey} PLANOS={PLANOS} onEscolher={irParaCombo} escuro /></div>
            )}
          </div>
          {/* Coluna direita, cadastro grátis inline (mesma lógica, sem pagamento) */}
          <div style={{ background: 'white', borderRadius: 20, padding: '32px 28px', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <div style={{ fontSize: 28, fontWeight: 900, color: '#111111', marginBottom: 2 }}>Grátis</div>
            <div style={{ fontSize: 13, color: '#64748b', marginBottom: 18 }}>Sem cartão de crédito · Acesso imediato</div>
            {user ? (
              <>
                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '14px 16px', marginBottom: 16, fontSize: 13, color: '#166534', fontWeight: 600 }}>Você já tem uma conta ativa.</div>
                <button onClick={() => nav('/membros')} style={{ width: '100%', padding: '15px', background: '#10b981', color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 16, cursor: 'pointer' }}>Ir para a plataforma →</button>
              </>
            ) : (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 10 }}>
                  <input value={su.nome} placeholder="Nome completo" autoComplete="name" onChange={e => setSu(p => ({ ...p, nome: e.target.value }))} style={{ ...ckInp, width: '100%' }} />
                  <input value={su.email} type="email" placeholder="E-mail" autoComplete="email" onChange={e => setSu(p => ({ ...p, email: e.target.value }))} style={{ ...ckInp, width: '100%' }} />
                  <input value={su.senha} type="password" placeholder="Crie uma senha" autoComplete="new-password" onChange={e => setSu(p => ({ ...p, senha: e.target.value }))} style={{ ...ckInp, width: '100%' }} />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, margin: '0 2px 10px' }}>
                  {requisitosSenha(su.senha).map(rr => (
                    <div key={rr.txt} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: rr.ok ? '#059669' : '#94a3b8', fontWeight: rr.ok ? 600 : 400 }}>
                      <span style={{ fontSize: 12, width: 12, display: 'inline-block' }}>{rr.ok ? '✓' : '○'}</span> {rr.txt}
                    </div>
                  ))}
                </div>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: '#475569', cursor: 'pointer', marginBottom: 10 }}>
                  <input type="checkbox" checked={su.aceite} onChange={e => setSu(p => ({ ...p, aceite: e.target.checked }))} style={{ marginTop: 2, flexShrink: 0 }} />
                  <span>Li e aceito os <a href="#/termos" target="_blank" style={{ color: '#0D63DB' }}>Termos de Uso</a> e a <a href="#/privacidade" target="_blank" style={{ color: '#0D63DB' }}>Política de Privacidade</a>.</span>
                </label>
                {suErro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 14px', fontSize: 13, color: '#dc2626', marginBottom: 10 }}>{suErro}</div>}
                {captcha.widget}
                <button onClick={criarContaGratis} disabled={suLoading || !senhaForte(su.senha) || captcha.pendente} style={{ width: '100%', padding: '15px', background: suLoading ? '#94a3b8' : '#10b981', color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 16, cursor: suLoading ? 'not-allowed' : 'pointer', marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                  {suLoading ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Criando conta…</> : 'Criar conta grátis →'}
                </button>
                <p style={{ fontSize: 11, color: '#94a3b8', textAlign: 'center', margin: 0 }}>
                  Já tem conta? <button onClick={() => nav('/login')} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', fontSize: 11 }}>Entrar</button>
                </p>
              </>
            )}
          </div>
        </div>
        <style>{`@media (max-width: 760px) { .checkout-grid { grid-template-columns: 1fr !important; } }`}</style>
      </div>
    );
  }

  const nomeUsuario = nomeFat || nomePerfil || user?.user_metadata?.nome || user?.email?.split('@')[0] || '';
  const cpfDigits = (cpf || '').replace(/\D/g, '');
  const cpfUsuario = cpfDigits || user?.user_metadata?.cpf || '';

  // Dados de faturamento/emissão fiscal completos? (CPF + nome + endereço).
  // Só quando falta algo é que a coleta aparece antes do pagamento.
  const enderecoOk = !!(end.cep && end.logradouro && end.numero && end.bairro && end.cidade && end.uf);
  const cpfOk = cpfDigits.length === 11;
  // NOME COMPLETO PARA PAGAR (11/11, dono): o cadastro grátis aceita só o primeiro nome (inscritos da
  // Homio), o pagamento não — NF, contrato e gateway precisam de nome e sobrenome. Antes bastava existir
  // um nome; agora a mesma régua do cadastro (src/lib/nome.js) e, faltando, o campo aparece abaixo.
  const nomeCompletoOk = validarNome(normalizarNome(nomeUsuario)).ok;
  const perfilFaturamentoOk = cpfOk && nomeCompletoOk && enderecoOk;
  // Autopreenchimento pelo endereço digitado (24/09, pedido do dono — o mesmo do Índice e do contrato):
  // escolher a sugestão preenche tudo; os campos continuam editáveis à mão (o CEP segue buscando também).
  const preencherEnderecoCk = (e) => setEnd(p => ({
    ...p,
    cep: e?.cep ? String(e.cep).replace(/\D/g, '') : p.cep,
    logradouro: e?.logradouro || p.logradouro,
    numero: e?.numero || p.numero,
    bairro: e?.bairro || p.bairro,
    cidade: e?.cidade || p.cidade,
    uf: e?.uf || p.uf,
  }));
  const buscarCepCk = async (cepRaw) => {
    const cep = (cepRaw || '').replace(/\D/g, '');
    if (cep.length !== 8) return;
    setCepLoadingCk(true);
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const j = await r.json();
      if (!j.erro) setEnd(p => ({ ...p, cep, logradouro: j.logradouro || p.logradouro, bairro: j.bairro || p.bairro, cidade: j.localidade || p.cidade, uf: j.uf || p.uf }));
    } catch { /* CEP offline, usuário preenche manualmente */ }
    setCepLoadingCk(false);
  };
  const salvarDadosFaturamento = async () => {
    const enderecoFmt = [
      [end.logradouro, end.numero].filter(Boolean).join(', '),
      end.complemento, end.bairro,
      [end.cidade, end.uf].filter(Boolean).join(' - '),
      end.cep ? `CEP ${end.cep}` : '',
    ].filter(Boolean).join(' · ');
    await supabase.from('perfis').update({
      endereco: enderecoFmt || null, endereco_cep: end.cep || null, endereco_logradouro: end.logradouro || null,
      endereco_numero: end.numero || null, endereco_complemento: end.complemento || null, endereco_bairro: end.bairro || null,
      endereco_cidade: end.cidade || null, endereco_uf: end.uf || null,
      // Nome completo digitado aqui (conta que nasceu só com o primeiro nome) vai para o perfil.
      ...(validarNome(normalizarNome(nomeFat)).ok ? { nome: normalizarNome(nomeFat) } : {}),
    }).eq('id', user.id);
    // CPF pelo backend (grava só hash + cifra; a chave só existe lá). Não
    // gravamos mais o CPF em texto claro no metadata do Auth.
    if (cpfOk) { try { await apiCall('/api/cpf-set', { method: 'POST', body: JSON.stringify({ cpf: cpfDigits }) }); } catch { /* best-effort */ } }
  };
  // Salva os dados de faturamento e então dispara o fluxo de pagamento original.
  // Visitante não-logado: cria a conta no checkout (cadastro normal, com
  // confirmação de e-mail). O plano fica guardado para, após o login, voltar ao
  // checkout e concluir o pagamento (Explorador não tem pagamento). O pagamento
  // exige login por segurança (a assinatura é sempre da conta autenticada).
  const criarContaInline = async () => {
    setSuErro('');
    const nome = normalizarNome(su.nome), email = su.email.trim().toLowerCase(), senha = su.senha;
    if (!nome || !email || !senha) { setSuErro('Preencha nome, e-mail e senha.'); return; }
    { const v = validarNome(nome); if (!v.ok) { setSuErro(v.erro); return; } }
    if (!senhaForte(senha)) {
      setSuErro('A senha deve ter ao menos 8 caracteres, com maiúscula, minúscula, número e caractere especial.'); return;
    }
    if (!su.aceite) { setSuErro('Aceite os Termos de Uso para continuar.'); return; }
    setSuLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email, password: senha,
        options: {
          ...captcha.opcoes(),
          emailRedirectTo: `${window.location.origin}/`,
          data: { nome, role: 'explorador', lgpd_aceito: true, lgpd_data: new Date().toISOString(), ...(refCode ? { ref_codigo: refCode } : {}) },
        },
      });
      if (error) throw error;
      // E-MAIL É ÚNICO POR CADASTRO (regra do dono, 05/08). Com "Confirm email" ligado, o
      // Supabase NÃO devolve erro para e-mail já cadastrado — é a proteção anti-enumeração:
      // responde 200 com um usuário "fantasma" e `identities: []`, e NÃO manda e-mail nenhum.
      // O código só checava `error` → a tela dizia "Cadastro criado!" e o cliente ficava
      // esperando uma confirmação que nunca chegaria (venda perdida em silêncio).
      // `identities` vazio é o sinal documentado para esse caso.
      if (Array.isArray(data?.user?.identities) && data.user.identities.length === 0) {
        setSuErro('Este e-mail já tem conta. Clique em "Já tenho conta, Entrar" para continuar a assinatura.');
        setSuLoading(false);
        return;
      }
      // Guarda o plano p/ o Login redirecionar de volta ao checkout após o login
      // (Explorador não tem pagamento → não guarda, cai direto na plataforma).
      if (planoKey !== 'explorador') { salvarConvite(CHAVE_PLANO, planoApiKey); }
      trackCadastro(email, nome); // mesma conversão do Login — ver comentário na tela paga
      setContaCriada(true);
    } catch (e) {
      // 14/09: mesmo gap que `cadastro_falha` em Login.jsx tinha (achado generalizando o fix
      // pro resto da base) — este cadastro (Explorador grátis dentro do Checkout) não deixava
      // NENHUM rastro em falha, nem a versão fraca. `motivoErroAuth` extrai status+code mesmo
      // quando `.message` vem "{}" vazio (ver lib/erroAuth.js).
      registrarEvento('api_erro', { alvo: 'cadastro_checkout_falha', detalhe: motivoErroAuth(e) });
      const m = String(e?.message || '');
      setSuErro(/already|registered|exists/i.test(m)
        ? 'Este e-mail já tem conta. Clique em "Já tenho conta, Entrar".'
        : (m || 'Erro ao criar a conta.'));
    }
    setSuLoading(false);
  };


  // Etapa 1 → 2: valida os dados de identificação (incl. CPF/endereço p/ fiscal)
  // antes de mostrar o cartão. Mesma validação que o servidor refaz.
  const irParaPagamento = () => {
    setSuErro('');
    const nome = normalizarNome(su.nome), email = su.email.trim(), senha = su.senha;
    if (!nome || !email || !senha) { setSuErro('Preencha nome, e-mail e senha.'); return; }
    { const v = validarNome(nome); if (!v.ok) { setSuErro(v.erro); return; } }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setSuErro('E-mail inválido.'); return; }
    if (!senhaForte(senha)) { setSuErro('A senha não atende aos requisitos listados.'); return; }
    if (!su.aceite) { setSuErro('Aceite os Termos de Uso para continuar.'); return; }
    setEtapa('pgto');
  };

  // Visitante assina o Investidor Pro (pay-first): cria a conta + paga de forma
  // ATÔMICA no servidor. Se o pagamento não autoriza, nada é gravado (a conta é
  // apagada) e o cliente refaz. Autorizado → acesso direto. CPF/endereço vão junto
  // e ficam salvos no perfil para os próximos pagamentos e a emissão fiscal.
  const assinarComCadastro = async () => {
    setSuErro('');
    const nome = su.nome.trim(), email = su.email.trim().toLowerCase(), senha = su.senha;
    if (!nome || !email || !senha || !su.aceite) { setSuErro('Complete seus dados no passo 1.'); setEtapa('ident'); return; }
    if (!cpfOk) { setSuErro('Informe um CPF válido (11 dígitos).'); return; }
    if (!enderecoOk) { setSuErro('Preencha o endereço completo para a nota fiscal.'); return; }
    if (!card.nome.trim()) { setSuErro('Informe o nome impresso no cartão.'); return; }
    const MP_PUBLIC_KEY = import.meta.env.VITE_MP_PUBLIC_KEY;
    if (!MP_PUBLIC_KEY) { setSuErro('Pagamento indisponível no momento. Tente mais tarde.'); return; }
    if (assinandoRef.current) return; // evita duplo-clique/duplo-envio
    assinandoRef.current = true;
    setSuLoading(true);
    try {
      // Secure Fields (24/09): token sai dos campos do MP montados no formulário — o número do cartão
      // não passa pelo nosso código. SDK barrado chega com `sdkBloqueado`, como antes.
      // 19/10 (#251): prova de posse do e-mail ANTES de tokenizar o cartão (a conta nasce confirmada).
      const comprovante = await pedirComprovanteEmail(email);
      if (!comprovante) return;
      const token = await cartaoSeguro.tokenizar({ cardholderName: card.nome.trim(), cpf: cpfDigits });
      const deviceId = await obterDeviceId();
      const res = await apiCall('/api/assinar-com-cadastro', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome, email, senha, cpf: cpfDigits, endereco: end, cardTokenId: token.id, plano: 'top2', deviceId, comprovante_email: comprovante }),
      });
      const data = await res.json();
      if (data?.codigo_necessario) esquecerComprovanteEmail(email);
      if (!res.ok) {
        // 409 também é "comando repetido" (_pedido-unico.js): não é e-mail com conta, e mandar a pessoa entrar
        // escondia que a 1ª tentativa pode ter assinado (#654).
        if (res.status === 409 && data?.repetido) { setSuErro(data.error); return; }
        if (res.status === 409) { setSuErro('Este e-mail já tem conta. Clique em "Já tenho conta — Entrar".'); setEtapa('ident'); return; }
        throw new Error(data.error || 'Não foi possível concluir a assinatura.');
      }
      trackCadastro(email, nome); // conversão de cadastro; a de PLANO dispara no webhook de pagamento
      // Conta criada → loga. O plano é liberado pelo WEBHOOK, na primeira cobrança
      // confirmada (ele entra como Explorador por ora).
      // 19/08: signInWithPassword NÃO lança — devolve { error }; o try/catch antigo era
      // código morto. Aqui o MANDATO JÁ FOI AUTORIZADO: a tela de sucesso continua (é
      // verdade), mas o destino do redirect vira /login quando a sessão não abriu — antes
      // a pessoa PAGAVA e caía deslogada em /membros → tela de login sem explicação.
      const { error: erroLoginPos } = await supabase.auth.signInWithPassword({ email, password: senha, options: await captcha.aguardarOpcoes() });
      const destinoPos = erroLoginPos ? '/login' : null;
      // `acesso: 'aguardando_pagamento'` (16/08): o mandato aceito pelo MP — inclusive
      // com status 'authorized' — NÃO é pagamento recebido. Antes, 'authorized' caía no
      // ramo verde e a tela dizia "Pagamento aprovado" para quem podia ser recusado
      // minutos depois; foi o que aconteceu com o 1º assinante Pro. A tela de "Pagamento
      // em análise" já existia e já dizia a verdade — agora é ela que atende os dois.
      if (data.acesso === 'aguardando_pagamento' || data.status === 'pending') {
        setPagoPendente(true);
        setTimeout(() => nav(destinoPos || '/membros'), 3500);
      } else {
        setPago(true);
        // Pro ativo agora → se veio do fluxo guiado da assessoria, segue direto p/ ela.
        setTimeout(() => nav(destinoPos || (aposPlano ? `/checkout?plano=${aposPlano}` : (destinoVolta() || '/membros'))), 3000);
      }
    } catch (e) {
      // 20/08: o conserto de 18/08 tratou o SDK que não CARREGA (s.onerror). Faltava o outro
      // meio-caminho: o SDK carrega, mas a chamada INTERNA do createCardToken ao MP é barrada
      // pelo bloqueador → estoura "Failed to fetch" (TypeError de rede). É a MESMA causa
      // (extensão/adblock) e acontece ANTES de qualquer cobrança (o /api/assinar-com-cadastro
      // nem rodou), então trocar de gateway aqui é SEGURO (sem risco de duplo-mandato).
      // Pedido do dono (20/08): a troca de gateway na tentativa não-concluída deve ser PARTE
      // DO FLUXO, não um beco com instrução. Então caímos AUTOMÁTICO no Asaas por link.
      const m = String(e?.message || '');
      const bloqueado = e?.sdkBloqueado || /failed to fetch|load failed|networkerror|net::err|fetch/i.test(m);
      if (bloqueado) { assinandoRef.current = false; await recuperarVisitanteComAsaas(); return; }
      // 14/09: fluxo PAGO (cadastro + cobrança num passo só) sem NENHUM registro de falha —
      // era o caminho mais valioso pra ficar invisível (mesmo gap generalizado de Login.jsx).
      registrarEvento('api_erro', { alvo: 'assinatura_com_cadastro_falha', detalhe: motivoErroAuth(e) });
      setSuErro(m || 'Erro ao processar a assinatura.');
    } finally {
      assinandoRef.current = false;
      setSuLoading(false);
    }
  };

  // Recuperação AUTOMÁTICA da venda quando o cartão/MP é barrado no visitante (SDK ou fetch
  // bloqueado): cria a conta (explorador) e gera o link Asaas — que NÃO depende de SDK/cartão
  // no navegador. É a versão "em-fluxo" do plano B (antes exigia o clique manual em "Criar
  // conta grátis"). Só é chamada quando a falha ocorre ANTES da cobrança, então não duplica
  // mandato. Se a própria recuperação falhar, mostra a saída amigável como último recurso.
  const recuperarVisitanteComAsaas = async () => {
    const nome = normalizarNome(su.nome), email = su.email.trim().toLowerCase(), senha = su.senha;
    setSuLoading(true); setSuErro('');
    try {
      // 1) garante a conta. signUp não lança p/ e-mail já cadastrado (identities []) — ok,
      //    a conta existe e o webhook do pagamento vai anexar o plano pelo e-mail.
      await supabase.auth.signUp({
        email, password: senha,
        options: { ...(await captcha.aguardarOpcoes()), emailRedirectTo: `${window.location.origin}/`,
          data: { nome, role: 'explorador', lgpd_aceito: true, lgpd_data: new Date().toISOString(), ...(refCode ? { ref_codigo: refCode } : {}) } },
      });
      // 2) tenta logar (best-effort; se a senha divergir de uma conta antiga, o pagamento
      //    ainda vale — o plano cai pelo e-mail no webhook).
      try { await supabase.auth.signInWithPassword({ email, password: senha, options: await captcha.aguardarOpcoes(8000) }); } catch { /* segue */ }
      trackCadastro(email, nome);
      // 3) com a sessão aberta, paga NA NOSSA TELA (13/12); sem sessão, segue o link de antes.
      const { data: { session: sessaoNova } } = await supabase.auth.getSession();
      if (sessaoNova) { setGatewayUsado('asaas'); setPagNaTela({ tipo: 'assinatura' }); return; }
      const res = await apiCall('/api/asaas', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'criar_assinatura', nome, email, cpf: cpfDigits, plano: 'top2' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.linkPagamento) throw new Error(data.error || 'Não foi possível gerar o link de pagamento.');
      setGatewayUsado('asaas');
      setLinkPagamento(data.linkPagamento);
      setAsaasIds({ subscriptionId: data.subscriptionId || null, paymentId: data.paymentId || null });
      window.open(data.linkPagamento, '_blank', 'noopener');
      setPagoPendente(true); // tela "aguardando confirmação"; o webhook do Asaas libera o Pro
    } catch (err) {
      setSuErro('O cartão foi barrado pelo navegador e não consegui abrir o link de pagamento agora. Tente novamente em instantes, desative o bloqueador de anúncios para este site, ou responda o e-mail de confirmação que enviamos o link direto. (' + (err?.message || 'falha') + ')');
    } finally {
      setSuLoading(false);
    }
  };

  // Travas de quem já tem veículos (20/10 e 23/10). Função própria porque o botão "Pagar o ano de uma vez"
  // não passa por iniciarPagamento — antes dela (24/10) o assessorado comprava o Combo anual por ali.
  const bloqueioCompraVeiculos = async () => {
    if (!PLANOS_VEICULOS.includes(planoKey)) return null;
    if (['assessorado', 'assessorado_anual'].includes(role)) return 'Sua assessoria já inclui o Combo: imóveis e veículos, sem mensalidade, enquanto ela estiver ativa.';
    if (planoKey === 'combo' && ['clube', 'clube_anual'].includes(role)) return 'Seu plano já inclui o Investidor Pro. Para veículos, assine o Leilão de Veículos (R$ 29,90/mês).';
    if (!user) return null;
    const { data: temAcesso, error: eAc } = await supabase.rpc('tem_acesso_veiculos');
    // FALHA FECHADA (25/10, arena — passo 10). Antes, erro na leitura seguia para o pagamento como se a pessoa não
    // tivesse veículos: quem já tem o Combo/Veículos podia abrir uma 2ª assinatura cobrando em paralelo. Sem a
    // resposta, não cobra — e diz por quê (o botão "Tentar novamente" do aviso fecha e deixa pagar de novo).
    if (eAc) {
      console.warn('[checkout] leitura do acesso a veículos falhou:', eAc.message);
      registrarEvento('api_erro', { alvo: 'checkout_tem_acesso_veiculos', detalhe: String(eAc.message || eAc).slice(0, 160) });
      return 'Não conseguimos confirmar agora se a sua conta já tem acesso a veículos. Para não cobrar você duas vezes, o pagamento não foi iniciado. Nada foi cobrado: tente novamente em alguns segundos.';
    }
    if (temAcesso === true && (planoKey === 'veiculos' || ['top2', 'assessorado', 'clube'].includes(role))) {
      return planoKey === 'veiculos'
        ? 'O Leilão de Veículos já está ativo na sua conta (sozinho ou no Combo).'
        : 'Você já tem imóveis e veículos ativos na sua conta.';
    }
    return null;
  };

  const iniciarPagamento = async () => {
    if (!perfilFaturamentoOk) return;
    // TERMOS NO MOMENTO CERTO (15/08): o upgrade é onde a pessoa está deliberadamente
    // assumindo um compromisso — é aqui que reler e aceitar faz sentido, e não num popup
    // avulso ao logar. Barra ANTES de ir ao gateway: aceitar depois de pagar seria pedir
    // concordância sobre algo já feito.
    if (user?.id && await termosUsoPendente(user.id)) { abrirTermosModal('upgrade'); return; }
    // Trava anti-duplo-clique SÍNCRONA (ref): o handler faz awaits (salvar faturamento) ANTES
    // de qualquer setLoading, então dois cliques rápidos passariam ambos e gerariam duas
    // preferências/assinaturas no gateway. O ref bloqueia na hora (state async não bloquearia).
    if (iniciandoRef.current) return;
    iniciandoRef.current = true;
    try {
      try { await salvarDadosFaturamento(); } catch { /* não bloqueia o pagamento por falha ao gravar */ }
      // TROCA DE CICLO (mensal↔anual) antes de tudo:
      //  - para ANUAL (regra a): cancela a recorrência mensal + cria a anual recorrente, cobra
      //    agora (via gerarLink, que já cancela as anteriores antes de criar).
      //  - para MENSAL (regra b): NÃO cobra agora — agenda a virada para o fim do anual vigente.
      // Já tem o que está comprando (20/10)? Evita a segunda assinatura cobrando em paralelo.
      // Assessoria inclui o Combo (23/10, regra_negocio['assessoria.inclui_combo']): nada de veículos para
      // comprar enquanto ela está ativa. Clube já inclui o Pro: para veículos, o certo é o plano Veículos — o
      // Combo trocaria o plano de imóveis por um Pro (revisão 20/10).
      const bloqueio = await bloqueioCompraVeiculos();
      if (bloqueio) { setErro(bloqueio); return; }
      if (ehTrocaCiclo && cicloAlvo === 'anual') return await gerarLink();
      if (ehTrocaCiclo && cicloAlvo === 'mensal') return await agendarCiclo();
      if (ehMudanca) return await mudarPlano();
      if (planoKey === 'assessorado') return setShowPagamento(true);
      // Investidor Pro mensal (recorrente): checkout transparente inline (cartão coletado no
      // BidPro). O anual (recorrente 12m) segue pelo fluxo de link (redirect autoriza o mandato).
      // 13/12 (dono): com o Asaas como principal, o cartão vai primeiro ao Asaas (na tela) e, se recusar, ao MP.
      if (planoKey === 'top2' && modalidade !== 'anual' && !(await mpDesligado())) return setShowPagamento(true);
      return await gerarLink();
    } finally {
      iniciandoRef.current = false;
    }
  };

  // Mudança de plano: já assina um plano pago e escolheu outro plano recorrente
  const planoAtual = PLANOS[role];
  const ehMudanca = PLANOS_PAGOS.includes(role) && role !== planoKey && planoKey !== 'assessorado' && role !== 'assessorado'
    && !PLANOS_VEICULOS.includes(planoKey);
  const ehUpgrade = ehMudanca && plano.preco > (planoAtual?.preco || 0);
  // Troca de CICLO do Investidor Pro (mensal↔anual): ehMudanca compara a base (top2×top2),
  // então dá false de propósito — este é o sinal separado. Só quando o cliente JÁ é top2 e
  // o ciclo escolhido difere do vigente.
  const cicloAlvo = (temToggleAnual && modalidade === 'anual') ? 'anual' : 'mensal';
  const ehTrocaCiclo = role === 'top2' && planoKey === 'top2' && (cicloAtual || 'mensal') !== cicloAlvo;

  // Preço de link no plano mensal (é o que o servidor cobra) e a oferta de entrada: 1º mês promocional, depois o valor normal (30/12).
  const promoMensal = promoCode && modalidade !== 'anual' && Number(promoInfo?.recorrente_preco) > 0 ? Number(promoInfo.recorrente_preco) : null;
  const entrada = !!promoMensal && Number(promoInfo?.promo_meses) === 1;

  // Log de aceite para proteção contra chargeback
  const logAceite = async (planoKey, valor, asaasData, gateway = null) => {
    if (!user) return;
    try {
      // Server-side: grava o aceite com o IP de origem (prova para chargeback)
      await apiCall('/api/registrar-aceite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plano_key: planoKey,
          valor,
          asaas_payment_id: asaasData?.subscriptionId || asaasData?.customerId || null,
          asaas_subscription_id: asaasData?.subscriptionId || null,
          user_agent: navigator.userAgent,
          // Versão POR PRODUTO (ex.: 'top2-v2.0'): prova qual termo, de qual produto,
          // em qual versão foi aceito — cada produto tem o seu (registro em utils/termos.js).
          termos_versao: versaoTermoProduto(planoKey),
          gateway,
        }),
      });
    } catch (_) {}
  };

  // Tenta pagar via Asaas (backup) com dados já preenchidos
  const pagarAsaas = async () => {
    // O preço promocional de plano recorrente só existe no Mercado Pago (api/mp.js → promo_plano_preco).
    if (promoCode && ['top2', 'veiculos', 'combo'].includes(planoApiKey)) {
      setErro('O pagamento com o preço promocional está indisponível agora. Tente de novo em alguns minutos.');
      return;
    }
    setLoading(true);
    setErro('');
    setOfertandoFallback(false);
    try {
      await criarAsaas();
    } catch (err) {
      setErro(err.message);
    }
    setLoading(false);
  };

  // Pagamento pelo Asaas NA NOSSA TELA (13/12, dono: "sem redirecionar a páginas externas"). Antes daqui saía a
  // fatura do Asaas em outra aba; agora abre o painel com o cartão digitado (e PIX no anual/avulso) e a cobrança só
  // nasce quando a pessoa clica em Pagar (criar_assinatura com o cartão → o Asaas cobra a 1ª na hora).
  const criarAsaas = async () => {
    setGatewayUsado('asaas');
    setPagNaTela({ tipo: 'assinatura' });
  };
  const chamarAsaas = async (corpo) => {
    const res = await apiCall('/api/asaas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !data.error) data.error = 'Não foi possível gerar o pagamento agora. Tente de novo.';
    return data;
  };
  const assinarNaTela = async (extra) => {
    const data = await chamarAsaas({ action: 'criar_assinatura', nome: nomeUsuario, email: user.email, cpf: cpfUsuario, plano: planoApiKey, ...extra });
    if (data.error) return data;
    if (data.customerId && user?.id) {
      // 19/08: falha aqui perdia o vínculo cliente↔gateway que a conciliação usa. Não bloqueia; grita no console.
      supabase.from('perfis').update({ asaas_id: data.customerId }).eq('id', user.id)
        .then(({ error: eAsaas }) => { if (eAsaas) console.error('[checkout] asaas_id não gravado:', eAsaas.message); });
    }
    return data;
  };
  const pagarFatura = (paymentId, extra) => chamarAsaas({ action: 'pagar_fatura_na_tela', paymentId, ...extra });
  // Para onde vai o cartão recusado no Asaas: o formulário do Mercado Pago desta mesma tela (assinatura recorrente
  // pelo mandato transparente; anual pelo pagamento único). Plano avulso sem cartão do MP aqui fica com o erro.
  const recorrenteMp = ['top2', 'clube', 'veiculos', 'combo'].includes(planoApiKey);
  const anualMp = temToggleAnual && modalidade === 'anual';
  const irParaMercadoPago = () => {
    if (!recorrenteMp && !anualMp) return false;
    setPagNaTela(null);
    setReservaMp(true);
    setGatewayUsado('mp');
    if (anualMp) { setPixAnualFase('pagando'); setShowPixAnual(true); } else setShowPagamento(true);
    return true;
  };
  const assinarCartaoComReserva = async (cartao, telefone) => {
    const d = await assinarNaTela({ cartao, telefone });
    if (d?.error === 'cartao_recusado' && irParaMercadoPago()) {
      console.warn('[checkout] Asaas recusou o cartão, indo para o Mercado Pago:', d.motivo);
      return { desviado: true };
    }
    return d;
  };
  // O polling (asaasIds) confirma e chama confirmarPagamento — no cartão aprovado já na 1ª leitura.
  const acompanharAssinatura = (d) => {
    setAsaasIds({ subscriptionId: d.subscriptionId || null, paymentId: d.paymentId || null });
  };
  const planoMensalSoCartao = ['clube', 'top2', 'veiculos', 'combo'].includes(planoApiKey);

  const gerarLink = async () => {
    setLoading(true);
    setErro('');
    setOfertandoFallback(false);

    // NÃO cancela mais a assinatura ativa aqui (04/10, pendência 123): cancelar ANTES de existir o
    // pagamento novo deixava sem recorrência quem abandonava o upgrade (ou tinha MP e Asaas falhando).
    // A recorrência antiga agora é cancelada pelos WEBHOOKS, só depois da nova confirmada, nos dois
    // gateways — api/_recorrencia-unica.js.

    // ORDEM DOS GATEWAYS (11/12, dono): com a chave do Admin em Asaas, o Asaas é o PRINCIPAL e o
    // Mercado Pago vira a RESERVA (não é desligado: há cobranças e fluxo vivos lá). Link
    // promocional de plano recorrente continua no MP, onde o preço promocional existe.
    const asaasPrimeiro = (await mpDesligado()) && !(promoCode && ['top2', 'veiculos', 'combo'].includes(planoApiKey));
    if (asaasPrimeiro) {
      try { await criarAsaas(); setLoading(false); return; }
      catch (asaasErr) { console.warn('[checkout] Asaas falhou, tentando Mercado Pago:', asaasErr.message); }
    }

    {
      // ── Tenta Mercado Pago primeiro ───────────────────────────────────
      try {
        const planoRecorrente = ['clube', 'top2', 'top2_anual', 'veiculos', 'veiculos_anual', 'combo', 'combo_anual'].includes(planoApiKey);
        const action = planoRecorrente ? 'criar_assinatura' : 'criar_preferencia';
        const res = await apiCall('/api/mp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // promo (22/10): o servidor confere o link e cobra o preço promocional; sem o código ia o preço cheio.
          body: JSON.stringify({ action, plano: planoApiKey, email: user.email, nome: nomeUsuario, cpf: cpfUsuario, ...(promoCode && planoRecorrente ? { promo: promoCode } : {}) }),
        });
        const data = await res.json();
        // Link promocional recusado pelo servidor (vencido, já usado, benefício perdido…): mostra o motivo e PARA —
        // cair no Asaas cobraria o preço cheio de quem clicou numa oferta.
        if (!res.ok && promoCode && planoRecorrente) { setErro(data.error || 'Este link promocional não vale para a sua conta.'); setLoading(false); return; }
        if (!res.ok) throw new Error(data.error || 'MP indisponível');
        const link = data.initPoint || data.init_point;
        setGatewayUsado('mp');
        setLinkPagamento(link);
        // Abre o pagamento em NOVA ABA (não substitui a tela do BidPro — antes o
      // window.location.href levava a cliente embora "sozinha"). A tela de
      // "aguardando confirmação" fica aberta e o plano ativa quando o pagamento cai.
      if (link) window.open(link, '_blank', 'noopener');
        setLoading(false);
        return;
      } catch (mpErr) {
        // MP falhou — fallback automático para Asaas sem mostrar erro ao cliente.
        // ANTI-DUPLO-MANDATO (P0.2): se o MP criou o preapproval e só o response falhou, ele fica
        // PENDENTE (não cobra sem o cliente autorizar). Se um dia os dois forem autorizados, o
        // webhook que confirmar por último cancela o outro (api/_recorrencia-unica.js, 04/10).
        console.warn('[checkout] MP falhou, tentando Asaas:', mpErr.message);
      }
    }

    // Asaas já foi tentado e falhou, e o MP também: não há terceira opção.
    if (asaasPrimeiro) {
      setErro('Não foi possível gerar o pagamento agora. Tente de novo em alguns minutos.');
      setLoading(false);
      return;
    }

    // Link promocional de plano recorrente: o preço promocional só existe no Mercado Pago — o Asaas cobraria o cheio.
    if (promoCode && ['top2', 'veiculos', 'combo'].includes(planoApiKey)) {
      setErro('O pagamento com o preço promocional está indisponível agora. Tente de novo em alguns minutos.');
      setLoading(false);
      return;
    }

    // ── Asaas (backup automático) ─────────────────────────────────────
    try {
      await pagarAsaas();
    } catch (err) {
      setErro(err.message);
    }
    setLoading(false);
  };

  // MUDANÇA DE PLANO — o Asaas não é o único lugar onde a assinatura pode estar (10/08).
  // `gerenciar_assinatura` existe SÓ em /api/mp NÃO tem action equivalente, e o Mercado Pago é
  // o gateway PRINCIPAL: o assinante típico não está no Asaas. A tela mostrava "Confirmar
  // upgrade →" e devolvia *"Cliente não encontrado no Asaas. Faça a primeira assinatura."*,
  // sem nenhum caminho alternativo — upgrade impossível pela plataforma para quem assinou pelo
  // MP. Agora o 404 do Asaas significa "a assinatura está no MP" e o UPGRADE segue pelo
  // `gerarLink()`, que é o caminho já usado (e testado) na troca mensal→anual: ele cancela as
  // recorrências anteriores e cria a nova, cobrando agora — que é exatamente a semântica de um
  // upgrade.
  // DOWNGRADE pelo MP fica de fora de propósito: cancelar e recriar por um valor menor faria o
  // cliente perder o restante do período já pago, e isso é decisão de produto, não detalhe de
  // implementação. Enquanto não houver decisão, a tela diz a verdade e encaminha ao suporte.
  // DOWNGRADE agenda a virada para o fim do período JÁ PAGO (10/08), em qualquer gateway: não cobra agora e
  // não tira nada do cliente; perto do vencimento ele recebe o link para autorizar o plano novo.
  const agendarDowngrade = async () => {
    const ag = await apiCall('/api/agendar-plano', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alvo: planoKey }),
    });
    const dAg = await ag.json().catch(() => ({}));
    setLoading(false);
    if (!ag.ok) { setErro(dAg.error || 'Não foi possível agendar a troca agora.'); return; }
    setResultadoMudanca({ tipo: 'downgrade_agendado', ...dAg });
  };

  const mudarPlano = async () => {
    setLoading(true);
    setErro('');
    try {
      // #246 (20/10): downgrade vai SEMPRE ao agendamento. Pelo Asaas ele baixava só o valor e o Clube seguia
      // Clube pagando o preço do Pro (o servidor agora recusa com 409).
      if (!ehUpgrade) return await agendarDowngrade();
      const res = await apiCall('/api/asaas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'gerenciar_assinatura', email: user.email, plano: planoKey }),
      });
      // 19/08: `res.json()` antes de qualquer checagem — uma página de erro HTML da Vercel
      // virava exceção de parse exibida crua no fluxo de upgrade (mesmo defeito que o
      // IndiceConsulta já resolveu). Lê como texto e tenta o JSON depois.
      const bruto = await res.text().catch(() => '');
      let data = {}; try { data = JSON.parse(bruto); } catch { data = { error: bruto.slice(0, 120) || `HTTP ${res.status}` }; }
      if (res.status === 404) {
        // 404 do Asaas = a assinatura está no MP (o gateway PRINCIPAL).
        setLoading(false); return await gerarLink();
      }
      if (!res.ok) throw new Error(data.error || 'Erro ao alterar plano');
      setResultadoMudanca(data);
      if (data.paymentIdDiferenca) {
        // Diferença paga NA NOSSA TELA (13/12): cartão digitado ou PIX, sem abrir a fatura do Asaas.
        setPagNaTela({ tipo: 'diferenca', paymentId: data.paymentIdDiferenca, valor: Number(data.cobrancaDiferenca) || 0 });
      } else if (data.linkPagamento) {
        setLinkPagamento(data.linkPagamento);
      } else {
        // Upgrade sem diferença a cobrar: mostra sucesso e redireciona (ao lote de origem, se veio de um)
        setTimeout(() => nav(destinoVolta() || '/'), 3000);
      }
    } catch (err) {
      setErro(err.message);
    }
    setLoading(false);
  };

  // Regra (b) anual→mensal: AGENDA a virada para o fim do anual vigente (não cobra agora).
  // O servidor marca ciclo_agendado='mensal', cancela a auto-renovação anual (para a regra c
  // não recobrar 449,90) e mantém o acesso até plano_vencimento. A mensal é materializada
  // no vencimento (cron) — o cliente reautoriza o cartão por e-mail perto da virada.
  const agendarCiclo = async () => {
    setLoading(true); setErro('');
    try {
      const res = await apiCall('/api/agendar-ciclo', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alvo: 'mensal' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.msg || data.error || 'Não foi possível agendar a mudança.');
      setResultadoMudanca({ agendado: 'mensal', ate: data.ate });
      setTimeout(() => nav('/'), 4000);
    } catch (err) { setErro(err.message); }
    setLoading(false);
  };

  // Investidor Pro ANUIDADE via PIX: o PIX foi confirmado (paymentId) → ativa o Pro anual
  // via endpoint VERIFICADO (confere valor+dono+aprovação no MP). Depois segue o fluxo guiado
  // (volta pra assessoria se veio do bundle). Idempotente no servidor; erro → oferece retry.
  const ativarProAnual = async (paymentId) => {
    pixAnualPidRef.current = paymentId;
    setPixAnualFase('ativando');
    try {
      const res = await apiCall('/api/ativar-pro-anual', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentId, plano: planoKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setPixAnualFase('erro'); return; }
      try { await logAceite(`${planoKey}_anual`, plano?.precoAnual, {}, 'mp'); } catch (_) {}
      try { await refreshPerfil?.(); } catch (_) {}
      nav(aposPlano ? `/checkout?plano=${aposPlano}` : (destinoVolta() || '/membros'));
    } catch { setPixAnualFase('erro'); }
  };

  const confirmarPagamento = async () => {
    setPago(true);
    // Registra o aceite dos termos SOMENTE quando o pagamento é efetivado — antes
    // era gravado a cada clique em "Ir para Pagamento" (mesmo em checkout abandonado),
    // gerando aceites sem transação. O aceite agora é prova do pagamento concluído.
    try { await logAceite(planoApiKey, plano?.preco, {}, gatewayUsado || (mpStatus ? 'mp' : null)); } catch (_) {}
    // O plano já foi ativado no servidor de forma síncrona (assinatura transparente).
    // Reavalia o perfil AGORA para o novo role valer sem precisar de re-login/reload.
    try { await refreshPerfil?.(); } catch (_) {}
    if (planoKey === 'assessorado' || planoKey === 'clube') {
      // O CONTRATO PODE NÃO SAIR, E ISSO NÃO PODE SER SILENCIOSO (10/08). O `auto-contrato` é
      // fail-closed de propósito (409/502 quando não deve emitir). Antes, o `catch(_){}` engolia
      // e o `data.token` indefinido caía no `nav('/')` do fim — o cliente acabava de PAGAR, lia
      // "Pagamento aprovado! Preparando seu contrato para assinatura…" e era mandado para a home
      // sem contrato e sem nenhuma explicação. Pagou e não recebeu, sem rastro.
      try {
        // 19/10: o servidor passou a exigir o pagamento confirmado (402 até o webhook do MP gravar).
        // O webhook chega segundos depois da aprovação — tenta de novo por ~15 s antes de desistir.
        let res, data;
        for (let tentativa = 0; tentativa < 6; tentativa++) {
          if (tentativa) await new Promise((ok) => setTimeout(ok, 3000));
          res = await apiCall('/api/auto-contrato', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId: user?.id,
              planoKey,
              nomeUsuario,
              emailUsuario: user?.email,
            }),
          });
          data = await res.json().catch(() => ({}));
          if (res.status !== 402) break;
        }
        if (res.ok && data.token) {
          setTimeout(() => nav(`/c/${data.token}`), 2000);
          return;
        }
        throw new Error(data?.error || data?.motivo || `auto-contrato ${res.status}`);
      } catch (e) {
        // Deixa RASTRO em `erros_cliente` (o mesmo canal que o ritual de abertura lê todo dia):
        // "pagou e o contrato não saiu" é exatamente o que não pode passar despercebido.
        try {
          await reportarErroCliente({
            msg: `PAGOU E O CONTRATO NÃO SAIU (${planoKey}): ${String(e?.message || e)}`,
            url: window.location.href,
          });
        } catch (_) { /* rastro é best-effort; a tela abaixo é a garantia p/ o cliente */ }
        setContratoFalhou(true);
        return;
      }
    }
    // Fluxo guiado: Pro recém-ativado → segue DIRETO para contratar o que motivou (assessoria).
    setTimeout(() => nav(aposPlano ? `/checkout?plano=${aposPlano}` : (destinoVolta() || '/')), 3500);
  };

  // Tela de aprovado — cobre tudo, redireciona para home (ou contrato)
  const ehContratoPlano = planoKey === 'assessorado' || planoKey === 'clube';
  if (pagoPendente) return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #1e3a5f 0%, #0f172a 100%)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20, textAlign: 'center' }}>
      <div style={{ fontSize: 64, marginBottom: 20 }}>⏳</div>
      <h1 style={{ color: 'white', fontWeight: 900, fontSize: 28, margin: '0 0 12px' }}>Pagamento em análise</h1>
      <p style={{ color: '#cbd5e1', fontSize: 15, margin: '0 0 24px', lineHeight: 1.6, maxWidth: 440 }}>
        Seu banco está confirmando a assinatura (costuma levar alguns minutos). Assim que aprovado, o plano <strong style={{ color: 'white' }}>{plano?.nome}</strong> é liberado automaticamente. Você já pode entrar na plataforma.
      </p>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#93c5fd', fontSize: 14 }}>
        <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Entrando…
      </div>
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );

  // PAGOU E O CONTRATO NÃO SAIU — precede a tela verde, porque dizer "aprovado" e sumir é pior
  // que dizer a verdade. O pagamento está feito e registrado: a mensagem tranquiliza sobre o
  // dinheiro e assume a pendência como NOSSA, sem mandar o cliente pagar de novo.
  if (contratoFalhou) return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #1e3a5f 0%, #0f172a 100%)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20, textAlign: 'center' }}>
      <AlertTriangle size={52} color="#fbbf24" style={{ marginBottom: 18 }} />
      <h1 style={{ color: 'white', fontWeight: 900, fontSize: 26, margin: '0 0 12px' }}>Pagamento confirmado — contrato pendente</h1>
      <p style={{ color: '#cbd5e1', fontSize: 15, margin: '0 0 26px', lineHeight: 1.7, maxWidth: 460 }}>
        Seu pagamento foi <strong style={{ color: 'white' }}>recebido e registrado</strong>. Não conseguimos gerar o contrato de assinatura automaticamente agora — nossa equipe já foi avisada e conclui para você. <strong style={{ color: 'white' }}>Não pague de novo.</strong>
      </p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
        <button onClick={() => { setContratoFalhou(false); confirmarPagamento(); }}
          style={{ padding: '12px 20px', background: '#059669', color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 14.5, cursor: 'pointer' }}>Tentar gerar de novo</button>
        {/* Mesmo caminho que o resto do app usa para suporte: o chat, por evento. NÃO existe
            rota /suporte — um nav() para lá cairia em 404 justamente com o cliente aflito. */}
        <button onClick={() => window.dispatchEvent(new CustomEvent('tsn:open-chat'))}
          style={{ padding: '12px 20px', background: 'transparent', color: '#93c5fd', border: '1px solid #334155', borderRadius: 12, fontWeight: 700, fontSize: 14.5, cursor: 'pointer' }}>Falar com o suporte</button>
      </div>
    </div>
  );

  if (pago) return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #064e3b 0%, #065f46 100%)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20, textAlign: 'center' }}>
      <div style={{ fontSize: 72, marginBottom: 24, animation: 'pop 0.4s ease' }}>✅</div>
      <h1 style={{ color: 'white', fontWeight: 900, fontSize: 32, margin: '0 0 12px' }}>Pagamento aprovado!</h1>
      <p style={{ color: '#a7f3d0', fontSize: 16, margin: '0 0 32px', lineHeight: 1.6 }}>
        {ehContratoPlano ? (
          <>Pagamento aprovado! Preparando seu contrato para assinatura…</>
        ) : (
          (rotaVolta || voltaGuardada())
            ? <>Pronto: seu plano <strong style={{ color: 'white' }}>{plano?.nome}</strong> está ativo.<br/>{/^\/veiculo\//.test(rotaVolta || voltaGuardada()) ? 'Voltando ao veículo que você estava vendo…' : 'Leiloeiro, edital e matrícula deste imóvel liberados. Voltando a ele…'}</>
            : <>Seu plano <strong style={{ color: 'white' }}>{plano?.nome}</strong> está ativo.<br/>Redirecionando para o início em instantes…</>
        )}
      </p>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: '#6ee7b7', fontSize: 14 }}>
        <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Aguarde…
      </div>
      <style>{`@keyframes pop{0%{transform:scale(0.5);opacity:0}80%{transform:scale(1.1)}100%{transform:scale(1);opacity:1}} @keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #111111 0%, #1e3a5f 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>

      {/* Banner: MP rejeitou o pagamento, oferece Asaas com 1 clique */}
      {mpStatus === 'rejected' && !ofertandoFallback && gatewayUsado !== 'asaas' && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 998, background: '#fef3c7', borderBottom: '2px solid #f59e0b', padding: '14px 20px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 14, color: '#92400e', fontWeight: 600 }}>
            ⚠️ Pagamento não aprovado no Mercado Pago. Tente finalizar pelo Asaas (link bancário seguro), seus dados já estão preenchidos.
          </span>
          <button
            onClick={pagarAsaas}
            disabled={loading}
            style={{ padding: '8px 20px', background: '#d97706', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            {loading ? 'Aguarde…' : 'Continuar pelo Asaas →'}
          </button>
          <button onClick={() => window.history.replaceState({}, '', window.location.pathname + '?plano=' + planoKey)}
            style={{ background: 'none', border: 'none', color: '#92400e', fontSize: 18, cursor: 'pointer', padding: '0 4px' }}>✕</button>
        </div>
      )}

      {/* Popup de erro, overlay sobre o checkout */}
      {erro && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', zIndex: 999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}
          onClick={() => setErro('')}>
          <div style={{ background: 'white', borderRadius: 20, padding: '32px 30px', maxWidth: 440, width: '100%', boxShadow: '0 24px 60px rgba(0,0,0,0.4)', textAlign: 'center' }}
            onClick={e => e.stopPropagation()}>
            {(() => {
              const m = mapearErro(erro);
              return m ? (
                <>
                  <div style={{ fontSize: 52, marginBottom: 12 }}>{m.icone}</div>
                  <h3 style={{ color: '#dc2626', margin: '0 0 10px', fontWeight: 900, fontSize: 20 }}>{m.titulo}</h3>
                  <p style={{ color: '#475569', fontSize: 14, lineHeight: 1.7, margin: '0 0 24px' }}>{m.orientacao}</p>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 52, marginBottom: 12 }}>⚠️</div>
                  <h3 style={{ color: '#dc2626', margin: '0 0 10px', fontWeight: 900, fontSize: 20 }}>Pagamento não processado</h3>
                  <p style={{ color: '#475569', fontSize: 14, lineHeight: 1.7, margin: '0 0 24px' }}>{erro}</p>
                </>
              );
            })()}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button onClick={() => setErro('')}
                style={{ padding: '10px 20px', background: '#dc2626', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                <RefreshCw size={14} /> Tentar novamente
              </button>
              <button onClick={() => window.dispatchEvent(new CustomEvent('tsn:open-chat'))}
                style={{ padding: '10px 20px', background: '#0D63DB', color: 'white', borderRadius: 10, fontWeight: 700, fontSize: 14, border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                💬 Falar com suporte
              </button>
            </div>
          </div>
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 380px) minmax(280px, 460px)', gap: 24, maxWidth: 880, width: '100%', alignItems: 'stretch' }} className="checkout-grid">

        {/* Coluna esquerda, conteúdo BidPro Brasil sobre o produto (alinhado ao topo). Na promoção de R$ 1 o celular mostra só a
            marca: a pessoa já leu a apresentação na página da oferta, e o preço ficava uma tela inteira abaixo (01/01/2027). */}
        <div className={entrada ? 'checkout-so-marca' : undefined} style={{ color: 'white', display: 'flex', flexDirection: 'column', justifyContent: 'flex-start', padding: '4px 4px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 24 }}>
            <div style={{ background: '#0D63DB', borderRadius: 10, padding: '8px 10px' }}>
              <LogoB size={20} />
            </div>
            <div>
              <div style={{ fontWeight: 900, fontSize: 18 }}>BIDPRO BRASIL</div>
              <div style={{ fontSize: 9, color: '#94a3b8', fontWeight: 700, letterSpacing: 2, textTransform: 'uppercase' }}>Leilão & Investimentos</div>
            </div>
          </div>
          {/* Texto da coluna conforme o plano (21/10): o de Veículos falava de imóveis. */}
          <h2 style={{ fontSize: 26, fontWeight: 900, lineHeight: 1.25, margin: '0 0 14px' }}>
            {planoKey === 'veiculos' ? 'Arremate veículos sabendo quanto valem e de quem são.'
              : ['combo', 'top2'].includes(planoKey) ? 'Imóveis e veículos de leilão, com segurança, num plano só.'
                : 'Arremate imóveis com segurança e inteligência de dados.'}
          </h2>
          <p style={{ color: '#cbd5e1', fontSize: 14, lineHeight: 1.6, margin: '0 0 24px' }}>
            {planoKey === 'veiculos'
              ? 'O BidPro Brasil mostra a FIPE de cada carro, revela o leiloeiro e gera o relatório por IA para você dar o lance certo, sem surpresa no pátio.'
              : 'O BidPro Brasil une análise mercadológica, viabilidade financeira e leitura jurídica para você investir em leilões com confiança, do primeiro lance à arrematação.'}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {(planoKey === 'veiculos' ? [
              [TrendingUp, 'FIPE de cada veículo', 'Valor de referência gravado no lote — e a faixa do modelo quando o leiloeiro não informa o ano.'],
              [ShieldCheck, 'Leiloeiro desbloqueado', 'Quem vende, o link do lote, os documentos e o endereço do pátio.'],
              [MapPin, 'Veículos no Brasil inteiro', 'Lotes com aviso quando o pátio não está confirmado, e filtros por marca, ano e cidade.'],
              [Headphones, 'Relatório por IA', 'Condição, riscos e teto de lance antes de você dar o lance.'],
            ] : [
              [TrendingUp, 'Viabilidade real', 'Relatórios de mercado e fluxo de caixa antes de dar o lance.'],
              [ShieldCheck, 'Risco jurídico mapeado', 'Análise de edital, matrícula e processo para evitar surpresas.'],
              [MapPin, ['combo', 'top2'].includes(planoKey) ? 'Imóveis e veículos no Brasil inteiro' : 'Imóveis no Brasil inteiro', ['combo', 'top2'].includes(planoKey) ? 'Lotes da Caixa e dos maiores leiloeiros, e o leiloeiro de cada carro desbloqueado.' : 'Milhares de oportunidades da Caixa e dos maiores leiloeiros, num só lugar.'],
              [Headphones, 'Suporte da equipe', 'Assessoria humana quando você precisar avançar na arrematação.'],
            ]).map(([Icon, t, d]) => (
              <div key={t} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                <div style={{ background: 'rgba(37,99,235,0.2)', borderRadius: 9, padding: 8, flexShrink: 0 }}><Icon size={16} color="#60a5fa" /></div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{t}</div>
                  <div style={{ fontSize: 12.5, color: '#94a3b8', lineHeight: 1.5 }}>{d}</div>
                </div>
              </div>
            ))}
          </div>
          {/* Selo de confiança */}
          <div style={{ marginTop: 22, display: 'flex', gap: 10, alignItems: 'center', background: 'rgba(16,185,129,0.10)', border: '1px solid rgba(16,185,129,0.25)', borderRadius: 12, padding: '12px 14px' }}>
            <CheckCircle2 size={18} color="#34d399" style={{ flexShrink: 0 }} />
            <div style={{ fontSize: 12.5, color: '#a7f3d0', lineHeight: 1.5 }}>
              <strong style={{ color: '#fff' }}>Método dos 30%:</strong> a análise só aponta como oportunidade o imóvel com margem de segurança sobre o valor de mercado. A decisão do lance é sempre sua.
            </div>
          </div>
          <p style={{ fontSize: 11, color: '#64748b', marginTop: 16 }}>{planoKey === 'assessorado' ? 'Contrato de 12 meses · 7 dias para desistir · Pagamento seguro' : 'Cancele quando quiser · Sem fidelidade · Pagamento seguro'}</p>
        </div>

        {/* Coluna direita, card de checkout */}
        <div style={{ background: 'white', borderRadius: 20, padding: '36px 34px', boxShadow: '0 24px 60px rgba(0,0,0,0.3)' }}>

          {ehMudanca && (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: ehUpgrade ? '#eff6ff' : '#fef3c7', color: ehUpgrade ? '#084BA6' : '#92400e', fontSize: 12, fontWeight: 800, padding: '5px 12px', borderRadius: 20, marginBottom: 16 }}>
              {ehUpgrade ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
              {ehUpgrade ? 'Upgrade de plano' : 'Downgrade de plano'}
            </div>
          )}
          <h2 style={{ margin: '0 0 4px', fontWeight: 900, fontSize: 22, color: '#111111' }}>
            Plano {plano.nome}
          </h2>

          {/* Toggle mensal/anual, Investidor Pro (top2) */}
          {temToggleAnual && !entrada && (
            <div style={{ display: 'flex', gap: 8, marginBottom: 20, background: '#f1f5f9', borderRadius: 10, padding: 4 }}>
              {[
                { key: 'mensal', label: 'Mensal' },
                { key: 'anual',  label: 'Anual' },
              ].map(({ key, label }) => (
                <button key={key} onClick={() => setModalidade(key)}
                  style={{ flex: 1, padding: '9px 4px', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 14, cursor: 'pointer',
                    background: modalidade === key ? plano.cor : 'transparent',
                    color: modalidade === key ? 'white' : '#64748b' }}>
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* Seletor de modalidade, apenas para assessorado e clube */}
          {temModalidade && (
            <div style={{ display: 'flex', gap: 8, marginBottom: 16, background: '#f1f5f9', borderRadius: 10, padding: 4 }}>
              {[
                { key: 'mensal', label: 'Parcelado' },
                { key: 'vista',  label: 'À vista' },
              ].map(({ key, label }) => (
                <button key={key} onClick={() => setModalidade(key)}
                  style={{ flex: 1, padding: '8px 4px', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer',
                    background: modalidade === key ? plano.cor : 'transparent',
                    color: modalidade === key ? 'white' : '#64748b' }}>
                  {label}
                </button>
              ))}
            </div>
          )}

          {promoInfo ? (() => {
            const orig = temModalidade && modalidade === 'vista' ? (plano.precoVista || plano.preco)
              : temToggleAnual && modalidade === 'anual' ? (plano.precoAnual || plano.preco * 12) : plano.preco;
            // Preço garantido do link (recorrente_preco) é o que o servidor cobra — a tela mostra o mesmo número.
            const promo = Number(promoInfo.recorrente_preco) > 0 && modalidade !== 'anual' && modalidade !== 'vista' ? Number(promoInfo.recorrente_preco)
              : promoInfo.desconto_pct > 0
              ? orig * (1 - promoInfo.desconto_pct / 100)
              : promoInfo.desconto_valor > 0 ? Math.max(0, orig - promoInfo.desconto_valor) : orig;
            const fmtR = v => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            return (
              <div style={{ marginBottom: 20 }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                  {!entrada && <span style={{ fontSize: 14, color: '#94a3b8' }}>Valor cheio: <span style={{ textDecoration: 'line-through' }}>R$ {fmtR(orig)}</span></span>}
                  <strong style={{ color: '#059669', fontSize: 28 }}>{entrada ? `R$ ${fmtR(promo)} no primeiro mês` : `Você paga R$ ${fmtR(promo)}`}</strong>
                  <span style={{ color: entrada ? '#111111' : '#64748b', fontSize: entrada ? 17 : 15, fontWeight: entrada ? 800 : 400 }}>{entrada ? `depois, ${plano.precoLabel} por mês` : plano.periodicidade}</span>
                </div>
                {entrada ? (
                  <div style={{ marginTop: 12, padding: '10px 14px', background: '#f1f5f9', borderRadius: 10, fontSize: 14, color: '#334155', lineHeight: 1.5 }}>
                    <div style={{ fontWeight: 800, color: '#111' }}>{vagasEPrazo(promoInfo)}</div>
                    <div>Só para quem nunca assinou, uma vez por CPF. Cancele quando quiser, sem multa.</div>
                  </div>
                ) : (
                  <div style={{ marginTop: 8, padding: '8px 12px', background: '#fef9c3', borderRadius: 8, fontSize: 13, color: '#a16207', fontWeight: 700 }}>
                    🎁 Código <strong>{promoCode}</strong> aplicado
                    {promoInfo.descricao_condicoes && `, ${promoInfo.descricao_condicoes}`}
                  </div>
                )}
              </div>
            );
          })() : temToggleAnual ? (
            <div style={{ marginBottom: 20 }}>
              {modalidade === 'mensal' ? (
                <>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ color: '#111111', fontSize: 32 }}>{plano.precoLabel}</strong>
                    <span style={{ color: '#64748b', fontSize: 15, fontWeight: 600 }}>/mês</span>
                  </div>
                  <div style={{ marginTop: 6, fontSize: 12, color: '#64748b', lineHeight: 1.6 }}>
                    Assinatura recorrente, cobrado <strong>{plano.precoLabel}</strong> todo mês no cartão. Cancele a qualquer momento pela plataforma. Sem multa ou fidelidade.
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ color: '#111111', fontSize: 32 }}>12× {plano.precoMensalAnualLabel}</strong>
                    {descontoAnualPct > 0 && <span style={{ background: '#d1fae5', color: '#065f46', fontSize: 11, fontWeight: 800, padding: '3px 10px', borderRadius: 20 }}>{descontoAnualPct}% off{mesesGratisAnual > 0 ? ` · ${mesesGratisAnual} meses grátis` : ''}</span>}
                  </div>
                  <div style={{ marginTop: 6, fontSize: 12, color: '#64748b', lineHeight: 1.6 }}>
                    Total de <strong>{plano?.precoAnualLabel || 'R$ 899,00'}/ano</strong>, em até 12× sem juros no cartão ou à vista. Renova automaticamente a cada 12 meses pelo valor vigente. Você pode <strong>cancelar a renovação quando quiser</strong>, o acesso continua até o fim do período já pago.
                  </div>
                </>
              )}
            </div>
          ) : temModalidade ? (() => {
            // Apresentação REATIVA ao toggle: parcelado mostra "12× R$ X"; à vista
            // mostra o valor com desconto + PIX sem taxa e cartão à vista.
            const fmtR = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            const preco = Number(plano.preco) || 0;
            const precoVista = Number(plano.precoVista) || 0;
            // 07/11 (dono): assessoria parcelada em até 12× SEM juros (o BidPro absorve, src/utils/parcelamento.js
            // POLITICA_PARCELAMENTO); à vista só Pix ou cartão 1×.
            const p12 = parcelamento(preco, 12, POLITICA_PARCELAMENTO.assessoria_parcelada.sem_juros_ate, jurosMp);
            const parcela = p12.parcela;
            const economia = preco - precoVista;
            return (
              <div style={{ marginBottom: 20 }}>
                {modalidade === 'vista' ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ color: '#111111', fontSize: 32 }}>{fmtR(precoVista)}</strong>
                      <span style={{ color: '#64748b', fontSize: 16, fontWeight: 600 }}>à vista</span>
                      <span style={{ background: '#d1fae5', color: '#065f46', fontSize: 11, fontWeight: 800, padding: '3px 10px', borderRadius: 20 }}>20% OFF</span>
                    </div>
                    <div style={{ marginTop: 6, fontSize: 13, color: '#64748b', lineHeight: 1.6 }}>
                      No <strong>PIX</strong> ou <strong>cartão de crédito à vista</strong>.{economia > 0 ? ` Economize ${fmtR(economia)} em relação ao parcelado.` : ''}
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ color: '#111111', fontSize: 32 }}>12× {fmtR(parcela)}</strong>
                    </div>
                    <div style={{ marginTop: 6, fontSize: 13, color: '#64748b', lineHeight: 1.6 }}>
                      Total {fmtR(p12.total)} em até 12× sem juros no cartão. À vista sai {fmtR(precoVista)} no Pix ou no cartão em 1×.
                    </div>
                  </>
                )}
              </div>
            );
          })() : (
            <p style={{ margin: '0 0 20px', color: '#64748b', fontSize: 15 }}>
              <strong style={{ color: '#111111', fontSize: 28 }}>{plano.precoLabel}</strong> {plano.periodicidade}
            </p>
          )}
          {typeof plano.honorarios === 'string' && plano.honorarios && (
            <div style={{ background: plano.bg, color: plano.cor, fontSize: 13, fontWeight: 700, padding: '8px 12px', borderRadius: 8, marginBottom: 16 }}>
              {plano.honorarios}
            </div>
          )}

          <div style={{ background: '#f8fafc', borderRadius: 12, padding: '16px', marginBottom: 20 }}>
            {entrada && promoInfo.limite_relatorios > 0 && (
              <div style={{ fontSize: 14, fontWeight: 800, color: '#111', lineHeight: 1.4, marginBottom: 10 }}>Com até {promoInfo.limite_relatorios} análises de cada tipo no primeiro mês:</div>
            )}
            {(entrada ? DESTAQUES_ENTRADA.map(([titulo]) => titulo) : plano.recursos || plano.features || []).map(f => (
              <div key={f} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 8 }}>
                <CheckCircle2 size={14} color={plano.cor} style={{ flexShrink: 0, marginTop: 2 }} />
                <span style={{ fontSize: 13, color: '#334155' }}>{f.replace(/^[✅❌]\s*/, '')}</span>
              </div>
            ))}
          </div>

          {ehMudanca && planoAtual && (
            <div style={{ background: '#f1f5f9', borderRadius: 10, padding: '10px 14px', marginBottom: 12, fontSize: 12, color: '#64748b' }}>
              Plano atual: <strong>{planoAtual.nome}</strong> ({planoAtual.precoLabel})
            </div>
          )}
          {/^combo/.test(String(planoKey || '')) && role === 'top2_anual' && !resultadoMudanca && (
            <AvisoProAnualParaVeiculos PLANOS={PLANOS} onTrocar={() => {
              registrarEvento('lp_cta', { alvo: 'checkout_proanual_veiculos' });
              const p = new URLSearchParams(params); p.set('plano', 'veiculos'); nav(`/checkout?${p}`, { replace: true }); window.scrollTo(0, 0);
            }} />
          )}
          {/^combo/.test(String(planoKey || '')) && role === 'top2' && !resultadoMudanca && (
            <AvisoProParaCombo PLANOS={PLANOS} anual={temToggleAnual && modalidade === 'anual'} />
          )}
          {mostrarComboCheckbox && !resultadoMudanca && (
            <ComboCheckbox marcado={planoKey === 'combo'} base={comboBase} PLANOS={PLANOS} onChange={alternarCombo} anual={temToggleAnual && modalidade === 'anual'} />
          )}
          {/* Aviso LGPD, CPF e nome são enviados ao processador de pagamento */}
          <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 8, padding: '8px 12px', marginBottom: 20, fontSize: 11, color: '#0369a1', lineHeight: 1.5 }}>
            Seus dados (nome e CPF) serão compartilhados com o processador de pagamento para emissão da cobrança, conforme a <strong>Lei nº 13.709/2018 (LGPD)</strong>.
          </div>

          {/* Resultado de mudança de plano */}
          {resultadoMudanca ? (
            <div>
              <div style={{ background: '#d1fae5', border: '1px solid #6ee7b7', borderRadius: 10, padding: '14px', marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#065f46', marginBottom: 6 }}>
                  <CheckCircle2 size={16} /> {resultadoMudanca.agendado ? 'Mudança agendada!' : 'Plano alterado com sucesso!'}
                </div>
                {resultadoMudanca.tipo === 'downgrade_agendado' ? (
                  /* Downgrade pelo Mercado Pago: a virada é no FIM do período já pago. As três
                     coisas que o cliente precisa saber estão aqui — não paga agora, não perde o
                     que pagou, e vai receber o link para autorizar o plano novo. */
                  <p style={{ margin: 0, fontSize: 13, color: '#047857', lineHeight: 1.6 }}>
                    Você mantém o <strong>{PLANOS[resultadoMudanca.de]?.nome || 'plano atual'}</strong> até{' '}
                    <strong>{resultadoMudanca.vale_a_partir_de ? new Date(resultadoMudanca.vale_a_partir_de).toLocaleDateString('pt-BR') : 'o fim do período pago'}</strong>{' '}
                    — <strong>sem nenhuma cobrança agora</strong> e sem perder nada do que já pagou.
                    A renovação automática foi cancelada e, perto do vencimento, enviamos o link para você
                    ativar o <strong>{PLANOS[resultadoMudanca.para]?.nome || 'novo plano'}</strong>.
                  </p>
                ) : resultadoMudanca.agendado === 'mensal' ? (
                  <p style={{ margin: 0, fontSize: 13, color: '#047857', lineHeight: 1.6 }}>
                    Você continua no plano anual até <strong>{resultadoMudanca.ate ? new Date(resultadoMudanca.ate).toLocaleDateString('pt-BR') : 'o fim do período pago'}</strong>. Ao fim dos 12 meses, o plano passa a ser <strong>mensal ({plano?.precoLabel || 'R$ 89,90'}/mês)</strong> — enviaremos um e-mail perto da virada para você confirmar o cartão. Nenhuma cobrança agora.
                  </p>
                ) : resultadoMudanca.tipo === 'upgrade' ? (
                  <p style={{ margin: 0, fontSize: 13, color: '#047857', lineHeight: 1.6 }}>
                    Geramos a cobrança da diferença de <strong>R$ {Number(resultadoMudanca.cobrancaDiferenca).toFixed(2)}</strong>. O vencimento da recorrência permanece em <strong>{resultadoMudanca.proximoVencimento}</strong>.
                  </p>
                ) : (
                  <p style={{ margin: 0, fontSize: 13, color: '#047857', lineHeight: 1.6 }}>
                    Você mantém os benefícios do plano atual até a próxima cobrança (<strong>{resultadoMudanca.proximoVencimento}</strong>), quando passará a pagar <strong>{plano.precoLabel}</strong>.
                  </p>
                )}
              </div>
              {pagNaTela?.tipo === 'diferenca' && (pagNaTela.ok ? (
                <div style={{ background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 12, padding: 14, fontSize: 14, color: '#166534', fontWeight: 700, textAlign: 'center' }}>
                  {pagNaTela.ok === 'pago' ? 'Diferença paga! O novo plano já está valendo.' : 'Pagamento em análise. Assim que o banco aprovar, o novo plano passa a valer.'}
                </div>
              ) : (
                <PagamentoNaTela valorLabel={`R$ ${pagNaTela.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`} permitePix
                  onCartao={(cartao, telefone) => pagarFatura(pagNaTela.paymentId, { cartao, telefone })}
                  onPix={() => pagarFatura(pagNaTela.paymentId, { meio: 'pix' })}
                  onPago={() => { setPagNaTela((p) => ({ ...p, ok: 'pago' })); refreshPerfil?.(); setTimeout(() => nav(destinoVolta() || '/'), 3000); }}
                  onAnalise={() => setPagNaTela((p) => ({ ...p, ok: 'analise' }))} />
              ))}
              {!pagNaTela && linkPagamento && (
                <a href={linkPagamento} target="_blank" rel="noopener noreferrer"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '14px', background: '#10b981', color: 'white', borderRadius: 12, fontWeight: 700, fontSize: 15, textDecoration: 'none', boxSizing: 'border-box' }}>
                  <ExternalLink size={16} /> Pagar diferença agora
                </a>
              )}
            </div>
          ) : pagNaTela?.tipo === 'assinatura' ? (
            <div>
              {asaasIds ? (
                <div style={{ width: '100%', padding: '14px', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 12, textAlign: 'center', boxSizing: 'border-box' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: '#166534', fontWeight: 700, fontSize: 14 }}>
                    <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />
                    Confirmando o pagamento…
                  </div>
                  <p style={{ fontSize: 12, color: '#166534', margin: '4px 0 0' }}>Assim que o banco confirmar, o {plano?.nome || 'plano'} é ativado sozinho.</p>
                </div>
              ) : null}
              <div style={{ display: asaasIds && !pagNaTela.pix ? 'none' : 'block', marginTop: asaasIds ? 12 : 0 }}>
                <div style={{ fontWeight: 800, color: '#111111', marginBottom: 10, fontSize: 16 }}>Pagamento · {plano?.nome}</div>
                <PagamentoNaTela valorLabel={plano?.precoLabel || ''} permitePix={!planoMensalSoCartao}
                  rodape={planoMensalSoCartao ? 'As próximas mensalidades saem do mesmo cartão; cancele quando quiser.' : ''}
                  onCartao={assinarCartaoComReserva}
                  onPix={async () => {
                    const d = await assinarNaTela({});
                    if (d.error) return d;
                    const pid = d.paymentId || d.primeiraId;
                    if (!pid) return { error: 'Não foi possível gerar o PIX agora. Tente de novo.' };
                    const r = await pagarFatura(pid, { meio: 'pix' });
                    if (!r.error) { setPagNaTela({ tipo: 'assinatura', pix: true }); acompanharAssinatura(d); }
                    return r;
                  }}
                  onPago={(d) => acompanharAssinatura(d)}
                  onAnalise={(d) => acompanharAssinatura(d)}
                  onCancelar={() => setPagNaTela(null)} />
              </div>
            </div>
          ) : linkPagamento ? (
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>🔗</div>
              <p style={{ fontWeight: 800, color: '#111111', marginBottom: 8, fontSize: 16 }}>Página de pagamento aberta!</p>
              <p style={{ fontSize: 13, color: '#64748b', lineHeight: 1.6, marginBottom: 20 }}>
                Complete o pagamento na página de pagamento. <strong>Não precisa fazer mais nada</strong>, assim que o pagamento cair, seu plano é ativado automaticamente. Se a página não abrir, use o botão abaixo.
              </p>
              <a href={linkPagamento} target="_blank" rel="noopener noreferrer"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', padding: '12px', background: '#f1f5f9', color: '#374151', border: '1px solid #e2e8f0', borderRadius: 10, fontWeight: 600, fontSize: 14, textDecoration: 'none', boxSizing: 'border-box', marginBottom: 10 }}>
                <ExternalLink size={15} /> Reabrir página de pagamento
              </a>
              <div style={{ width: '100%', padding: '14px', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: 12, textAlign: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: '#166534', fontWeight: 700, fontSize: 14, marginBottom: 4 }}>
                  <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />
                  Aguardando confirmação do pagamento…
                </div>
                <p style={{ fontSize: 12, color: '#4ade80', margin: 0 }}>Verificando automaticamente a cada 8 segundos</p>
              </div>
              <p style={{ fontSize: 11, color: '#94a3b8', marginTop: 10, textAlign: 'center' }}>
                Assim que seu pagamento for processado, seu plano será ativado automaticamente.
              </p>
            </div>
          ) : !user && promoMensal && planoKey === 'top2' ? (
            /* Preço de link: a rotina que cria a conta e cobra junto só conhece o preço cheio (30/12). Primeiro a conta, depois o cartão. */
            <div style={{ textAlign: 'center' }}>
              <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.6, margin: '0 0 14px' }}>Para usar este preço, entre na sua conta ou crie uma grátis. Você volta para esta tela com a oferta aplicada.</p>
              <button onClick={() => nav(`/login?plano=${planoKey}&promo=${promoCode}${refCode ? `&ref=${encodeURIComponent(refCode)}` : ''}`)} disabled={authCarregando}
                style={{ width: '100%', padding: '14px', background: plano.cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>
                Entrar ou criar conta →
              </button>
            </div>
          ) : !user ? (
            /* Visitante não-logado — cria a conta AQUI (confirma e-mail e depois loga) */
            <>
              {contaCriada ? (
                <div style={{ textAlign: 'center', padding: '10px 0' }}>
                  <CheckCircle2 size={48} color="#10b981" style={{ margin: '0 auto 14px' }} />
                  <h3 style={{ margin: '0 0 8px', fontWeight: 900, color: '#111' }}>Cadastro criado!</h3>
                  <p style={{ color: '#64748b', fontSize: 14, lineHeight: 1.6, marginBottom: 20 }}>
                    Enviamos um e-mail de confirmação para <strong>{su.email}</strong>. Confirme (verifique também o spam) e faça login{planoKey !== 'explorador' ? ` para concluir a assinatura do ${plano.nome}.` : ' para acessar a plataforma.'}
                  </p>
                  <button onClick={() => nav(`/login?plano=${planoKey}${promoCode ? '&promo=' + promoCode : ''}`)}
                    style={{ width: '100%', padding: '14px', background: plano.cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>
                    Ir para o login →
                  </button>
                </div>
              ) : (
              <>
              {planoKey === 'top2' && etapa === 'pgto' ? (
                /* ── Etapa 2: Pagamento (cartão) ── */
                <>
                  <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '12px 14px', marginBottom: 14 }}>
                    <div style={{ fontSize: 12, color: '#64748b' }}>Você está assinando</div>
                    <div style={{ fontSize: 15, fontWeight: 800, color: '#111' }}>{plano.nome} · {plano.precoLabel || 'R$ 89,90'}/mês</div>
                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>Como {su.email} · Cancele quando quiser</div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>Dados para a nota fiscal</div>
                    <input value={cpf} inputMode="numeric" placeholder="CPF"
                      onChange={e => setCpf(e.target.value)} style={{ ...ckInp, width: '100%' }} />
                    <EnderecoAutocomplete placeholder="Digite seu endereço (rua e número) para preencher" inputStyle={{ ...ckInp, width: '100%', paddingLeft: 34 }} onSelect={preencherEnderecoCk} />
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input value={end.cep} inputMode="numeric" placeholder="CEP"
                        onChange={e => setEnd(p => ({ ...p, cep: e.target.value }))} onBlur={e => buscarCepCk(e.target.value)} style={{ ...ckInp, width: 120 }} />
                      <input value={end.logradouro} placeholder="Logradouro"
                        onChange={e => setEnd(p => ({ ...p, logradouro: e.target.value }))} style={{ ...ckInp, flex: 1 }} />
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input value={end.numero} placeholder="Nº"
                        onChange={e => setEnd(p => ({ ...p, numero: e.target.value }))} style={{ ...ckInp, width: 80 }} />
                      <input value={end.bairro} placeholder="Bairro"
                        onChange={e => setEnd(p => ({ ...p, bairro: e.target.value }))} style={{ ...ckInp, flex: 1 }} />
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input value={end.cidade} placeholder="Cidade"
                        onChange={e => setEnd(p => ({ ...p, cidade: e.target.value }))} style={{ ...ckInp, flex: 1 }} />
                      <select value={end.uf} onChange={e => setEnd(p => ({ ...p, uf: e.target.value }))} style={{ ...ckInp, width: 90 }}>
                        <option value="">UF</option>
                        {ESTADOS_UF.map(uf => <option key={uf} value={uf}>{uf}</option>)}
                      </select>
                    </div>
                    {cepLoadingCk && <div style={{ fontSize: 11, color: '#0D63DB' }}>Buscando endereço…</div>}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#64748b' }}>Dados do cartão</div>
                    <div id={cartaoSeguro.ids.numero} style={{ ...ckInp, width: '100%', height: 38, padding: '0 11px' }} />
                    <input value={card.nome} placeholder="Nome impresso no cartão"
                      onChange={e => setCard(p => ({ ...p, nome: e.target.value.toUpperCase() }))} style={{ ...ckInp, width: '100%' }} />
                    <div style={{ display: 'flex', gap: 10 }}>
                      <div id={cartaoSeguro.ids.validade} style={{ ...ckInp, flex: 1, minWidth: 0, height: 38, padding: '0 11px' }} />
                      <div id={cartaoSeguro.ids.cvv} style={{ ...ckInp, flex: 1, minWidth: 0, height: 38, padding: '0 11px' }} />
                    </div>
                    {!cartaoSeguro.pronto && !cartaoSeguro.erroSdk && <div style={{ fontSize: 11, color: '#94a3b8' }}>Carregando campos seguros do cartão…</div>}
                    {cartaoSeguro.erroSdk && <div style={{ fontSize: 12, color: '#b91c1c' }}>{cartaoSeguro.erroSdk} Ou clique em "Criar conta grátis" acima e assine em seguida, por link de pagamento.</div>}
                    <div style={{ fontSize: 11, color: '#64748b' }}>🔒 Número, validade e CVV ficam em campos protegidos do Mercado Pago.</div>
                  </div>
                  {suErro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 14px', fontSize: 13, color: '#dc2626', marginBottom: 12 }}>{suErro}</div>}
                  {captcha.widget}
                  <button onClick={assinarComCadastro} disabled={suLoading || !senhaForte(su.senha) || captcha.pendente}
                    style={{ width: '100%', padding: '15px', background: suLoading ? '#94a3b8' : plano.cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: suLoading ? 'not-allowed' : 'pointer', marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                    {suLoading ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Processando…</> : `Assinar e pagar ${plano.precoLabel || 'R$ 89,90'}`}
                  </button>
                  <button onClick={() => { setSuErro(''); setEtapa('ident'); }} disabled={suLoading}
                    style={{ width: '100%', padding: '10px', background: 'none', border: 'none', color: '#64748b', fontSize: 13, cursor: suLoading ? 'default' : 'pointer' }}>
                    ← Voltar aos dados
                  </button>
                </>
              ) : (
                /* ── Etapa 1: Identificação (top2) ou cadastro simples (demais) ── */
                <>
                  <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '14px 16px', marginBottom: 18, fontSize: 13, color: '#084BA6', fontWeight: 600 }}>
                    ✅ Plano <strong>{plano.nome}</strong> selecionado{planoKey === 'top2' ? ' — seus dados (passo 1 de 2)' : ' — crie sua conta'}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12 }}>
                    <input value={su.nome} placeholder="Nome completo" autoComplete="name"
                      onChange={e => setSu(p => ({ ...p, nome: e.target.value }))} style={{ ...ckInp, width: '100%' }} />
                    <input value={su.email} type="email" placeholder="E-mail" autoComplete="email"
                      onChange={e => setSu(p => ({ ...p, email: e.target.value }))} style={{ ...ckInp, width: '100%' }} />
                    <input value={su.senha} type="password" placeholder="Crie uma senha" autoComplete="new-password"
                      onChange={e => setSu(p => ({ ...p, senha: e.target.value }))} style={{ ...ckInp, width: '100%' }} />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, margin: '2px 2px 0' }}>
                      {requisitosSenha(su.senha).map(r => (
                        <div key={r.txt} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: r.ok ? '#059669' : '#94a3b8', fontWeight: r.ok ? 600 : 400 }}>
                          <span style={{ fontSize: 12, width: 12, display: 'inline-block' }}>{r.ok ? '✓' : '○'}</span> {r.txt}
                        </div>
                      ))}
                    </div>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: '#475569', cursor: 'pointer', marginBottom: 12 }}>
                    <input type="checkbox" checked={su.aceite} onChange={e => setSu(p => ({ ...p, aceite: e.target.checked }))} style={{ marginTop: 2, flexShrink: 0 }} />
                    <span>Li e aceito os <a href="#/termos" target="_blank" style={{ color: '#0D63DB' }}>Termos de Uso</a> e a <a href="#/privacidade" target="_blank" style={{ color: '#0D63DB' }}>Política de Privacidade</a>.</span>
                  </label>
                  {suErro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 14px', fontSize: 13, color: '#dc2626', marginBottom: 12 }}>{suErro}</div>}
                  {planoKey !== 'top2' && captcha.widget}
                  <button onClick={planoKey === 'top2' ? irParaPagamento : criarContaInline} disabled={suLoading || !senhaForte(su.senha) || (planoKey !== 'top2' && captcha.pendente)}
                    style={{ width: '100%', padding: '15px', background: suLoading ? '#94a3b8' : plano.cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: suLoading ? 'not-allowed' : 'pointer', marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                    {suLoading ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Processando…</>
                      : (planoKey === 'top2' ? 'Continuar para pagamento →' : 'Criar conta e continuar →')}
                  </button>
                  <button onClick={() => nav(`/login?plano=${planoKey}${promoCode ? '&promo=' + promoCode : ''}`)}
                    style={{ width: '100%', padding: '12px', background: 'white', color: '#374151', border: '1px solid #e2e8f0', borderRadius: 12, fontWeight: 600, fontSize: 14, cursor: 'pointer', marginBottom: 12 }}>
                    Já tenho conta, Entrar
                  </button>
                  <p style={{ fontSize: 11, color: '#94a3b8', textAlign: 'center', margin: 0 }}>
                    {planoKey === 'top2' ? 'Cartão de crédito · Cancele quando quiser' : planoKey === 'assessorado' ? 'Pague via PIX ou cartão em até 12× (com juros do cartão) · Contrato de 12 meses' : 'Pague via PIX ou cartão de crédito · Cancele quando quiser'}
                  </p>
                </>
              )}
              </>
              )}
            </>
          ) : showPixAnual && temToggleAnual ? (
            /* ── Investidor Pro ANUIDADE à vista no PIX (pagamento único de 12 meses) ── */
            pixAnualFase === 'ativando' ? (
              <div style={{ textAlign: 'center', padding: '48px 24px' }}>
                <Loader2 size={40} color="#059669" style={{ animation: 'spin 1s linear infinite', margin: '0 auto 16px' }} />
                <div style={{ fontSize: 16, fontWeight: 800, color: '#0f172a' }}>Ativando seu {plano?.nome || 'plano'}…</div>
                <div style={{ fontSize: 13, color: '#64748b', marginTop: 6 }}>Pagamento confirmado. Só um instante.</div>
              </div>
            ) : pixAnualFase === 'erro' ? (
              <div style={{ background: 'white', borderRadius: 16, padding: '28px 24px', maxWidth: 460, margin: '0 auto', textAlign: 'center', boxShadow: '0 4px 24px rgba(0,0,0,0.10)' }}>
                <AlertTriangle size={40} color="#d97706" style={{ margin: '0 auto 14px' }} />
                <div style={{ fontSize: 17, fontWeight: 800, color: '#0f172a', marginBottom: 8 }}>Pagamento recebido — ativação pendente</div>
                <p style={{ fontSize: 13.5, color: '#64748b', lineHeight: 1.7, marginBottom: 18 }}>Seu PIX foi pago, mas não conseguimos ativar o plano agora. Tente de novo — se não resolver, fale com o suporte que ativamos na hora (o pagamento está registrado).</p>
                <button onClick={() => ativarProAnual(pixAnualPidRef.current)} style={{ width: '100%', padding: '13px', background: '#059669', color: 'white', border: 'none', borderRadius: 12, fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>Tentar ativar de novo</button>
              </div>
            ) : (<>
              {reservaMp && <AvisoReservaMp />}
              <PagamentoServico
                // PAGAMENTO ÚNICO DE 12 MESES (21/10, dono): PIX à vista OU cartão parcelado — no anual a taxa do
                // cartão fica com a plataforma. Ativação conferida no servidor (api/ativar-pro-anual.js: valor do
                // plano pedido, dono, aprovado). O mensal continua só cartão recorrente.
                servico={{
                  id: `${planoKey}_anual`,
                  nome: `${plano?.nome || 'Plano'} — 1 ano`,
                  valor: plano.precoAnual,
                  descricao: `${plano?.nome || 'Plano'} anual`,
                  proposito: 'plano_anual',
                }}
                parcelasMax={12}
                // 07/11 (dono): no anual o BidPro ABSORVE os juros — até 12× sem juros. O servidor envia preço ÷ (1 + juros
                // do MP para o cartão) e a ativação confere pelo valor_base (api/_gateway-taxas.js valorConfereComPreco).
                parcelasSemJuros={12}
                // O PLANO vai no pagamento: o servidor tira dele o preço e o webhook/reconciliação/garantia sabem
                // se foi Pro, Veículos ou Combo.
                extra={{ plano: planoKey }}
                onPago={(pid) => ativarProAnual(pid)}
                onCancelar={() => { setShowPixAnual(false); setPixAnualFase('pagando'); setReservaMp(false); }}
              />
            </>)
          ) : showPagamento && planoKey === 'assessorado' ? (
            /* ── Assessoria: pagamento inline PIX + cartão ── */
            <PagamentoServico
              servico={{
                id: planoApiKey,
                nome: `${plano.nome}${modalidade === 'vista' ? ' (à vista)' : ' (parcelado)'}`,
                valor: modalidade === 'vista' ? (plano.precoVista || plano.preco) : plano.preco,
                descricao: plano.nome,
                // Declara o propósito para o /api/mp-checkout aplicar o gate "1 assessoria por
                // contrato" e conferir o preço no servidor ANTES de cobrar (10/08). Sem isto o
                // pagamento da assessoria era o único caminho de dinheiro sem gate nenhum.
                proposito: 'assessoria',
              }}
              assinatura={false}
              // 07/11 (dono): à vista = só 1× no cartão (ou Pix); parcelado = até 12× sem juros (o BidPro absorve).
              parcelasMax={modalidade === 'vista' ? POLITICA_PARCELAMENTO.assessoria_vista.parcelas_max : POLITICA_PARCELAMENTO.assessoria_parcelada.parcelas_max}
              parcelasSemJuros={modalidade === 'vista' ? 1 : POLITICA_PARCELAMENTO.assessoria_parcelada.sem_juros_ate}
              onPago={() => confirmarPagamento()}
              onCancelar={() => setShowPagamento(false)}
              // 18/09 (HANDOFF pendência #1): recusa real do MP aqui não caía pro Asaas —
              // só o mandato de assinatura (top2 mensal, abaixo) tinha isso. `planoApiKey`
              // já resolve pra 'assessorado' ou 'assessorado_vista' conforme a modalidade
              // (linha ~294), a MESMA chave que api/asaas.js (criar_assinatura → PLANOS)
              // já reconhece — reusa o mesmo caminho, sem pedir CPF/endereço de novo.
              onGatewayBloqueado={pagarAsaas}
            />
          ) : showPagamento && reservaMp && recorrenteMp && modalidade !== 'anual' ? (
            /* ── Reserva: o Asaas recusou o cartão, assinatura pelo Mercado Pago na mesma tela (13/12) ── */
            <div>
              <AvisoReservaMp />
              <PagamentoServico
                servico={{ id: planoApiKey, plano: planoApiKey, nome: plano.nome, valor: plano.preco, descricao: plano.nome }}
                assinatura
                onPago={() => confirmarPagamento()}
                onCancelar={() => { setShowPagamento(false); setReservaMp(false); }}
              />
            </div>
          ) : showPagamento && planoKey === 'top2' && modalidade !== 'anual' ? (
            /* ── Investidor Pro mensal: assinatura transparente inline (cartão no BidPro) ── */
            <PagamentoServico
              servico={{
                id: 'top2',
                plano: 'top2',
                nome: plano.nome,
                valor: promoMensal || plano.preco,
                descricao: plano.nome,
                promo: promoMensal ? promoCode : undefined,
                depois: entrada ? plano.precoLabel : undefined,
              }}
              assinatura
              onPago={() => confirmarPagamento()}
              onCancelar={() => setShowPagamento(false)}
              onGatewayBloqueado={pagarAsaas}
            />
          ) : (
            <>
              {/* Dados de faturamento, aparecem SÓ quando o perfil não está completo
                  (CPF + endereço). Necessários para faturamento e emissão fiscal. */}
              {!linkPagamento && !perfilFaturamentoOk && (
                <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 14, marginBottom: 14, background: '#f8fafc' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 4 }}>
                    <MapPin size={15} color="#0D63DB" />
                    <span style={{ fontSize: 13, fontWeight: 800, color: '#111' }}>Dados de faturamento</span>
                  </div>
                  <p style={{ fontSize: 11, color: '#64748b', margin: '0 0 10px', lineHeight: 1.5 }}>Necessários para faturamento e emissão fiscal da contratação.</p>
                  {!nomeCompletoOk && (
                    <div style={{ marginBottom: 8 }}>
                      <input value={nomeFat} placeholder="Nome completo (como no documento)"
                        onChange={e => setNomeFat(e.target.value)} style={{ ...ckInp, width: '100%' }} />
                      {nomeFat && !validarNome(normalizarNome(nomeFat)).ok && (
                        <p style={{ fontSize: 11, color: '#b91c1c', margin: '4px 0 0' }}>{validarNome(normalizarNome(nomeFat)).erro}</p>
                      )}
                    </div>
                  )}
                  {!cpfOk && (
                    <div style={{ marginBottom: 8 }}>
                      <input value={cpf} inputMode="numeric" placeholder="CPF (somente números)"
                        onChange={e => setCpf(e.target.value)} style={{ ...ckInp, width: '100%' }} />
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <div style={{ width: '100%' }}>
                      <EnderecoAutocomplete placeholder="Digite seu endereço (rua e número) para preencher" inputStyle={{ ...ckInp, width: '100%', paddingLeft: 34 }} onSelect={preencherEnderecoCk} />
                    </div>
                    <div style={{ width: 110 }}>
                      <input value={end.cep} inputMode="numeric" placeholder="CEP"
                        onChange={e => setEnd(p => ({ ...p, cep: e.target.value }))} onBlur={e => buscarCepCk(e.target.value)}
                        style={ckInp} />
                    </div>
                    <input value={end.logradouro} placeholder="Logradouro" onChange={e => setEnd(p => ({ ...p, logradouro: e.target.value }))} style={{ ...ckInp, flex: 1, minWidth: 150 }} />
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                    <input value={end.numero} placeholder="Nº" onChange={e => setEnd(p => ({ ...p, numero: e.target.value }))} style={{ ...ckInp, width: 80 }} />
                    <input value={end.bairro} placeholder="Bairro" onChange={e => setEnd(p => ({ ...p, bairro: e.target.value }))} style={{ ...ckInp, flex: 1, minWidth: 120 }} />
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                    <input value={end.cidade} placeholder="Cidade" onChange={e => setEnd(p => ({ ...p, cidade: e.target.value }))} style={{ ...ckInp, flex: 1, minWidth: 140 }} />
                    <select value={end.uf} onChange={e => setEnd(p => ({ ...p, uf: e.target.value }))} style={{ ...ckInp, width: 90 }}>
                      <option value="">UF</option>
                      {ESTADOS_UF.map(uf => <option key={uf} value={uf}>{uf}</option>)}
                    </select>
                  </div>
                  {cepLoadingCk && <div style={{ fontSize: 11, color: '#0D63DB', marginTop: 6 }}>Buscando endereço…</div>}
                </div>
              )}

              {/* Aceite dos termos, prova de consentimento */}
              {!linkPagamento && (
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12, color: '#475569', cursor: 'pointer', marginBottom: 12 }}>
                  <input type="checkbox" checked={aceitouTermos} onChange={e => setAceitouTermos(e.target.checked)} style={{ marginTop: 2, flexShrink: 0 }} />
                  <span>
                    Li e aceito os <a href="#/termos" target="_blank" style={{ color: '#0D63DB' }}>Termos de Uso</a>.{' '}
                    {planoKey === 'assessorado'
                      ? `Estou ciente de que este é um serviço de assessoria ${modalidade === 'vista' ? 'pago à vista' : 'parcelado em até 12×'}. O acesso à assessoria é ativado após confirmação do pagamento.`
                      : temToggleAnual && modalidade === 'anual'
                        ? `Autorizo a cobrança anual recorrente (${plano?.precoAnualLabel || 'R$ 899,00'}), que renova automaticamente a cada 12 meses pelo valor vigente. Posso cancelar a renovação a qualquer momento pela plataforma, sem multa — o acesso continua até o fim do período já pago.`
                        : entrada ? `Autorizo a cobrança de R$ ${Number(promoMensal).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} hoje e de ${plano?.precoLabel} por mês a partir do segundo mês, no mesmo cartão. Posso cancelar a qualquer momento pela plataforma, sem multa; cancelando antes do segundo mês, pago só o primeiro.`
                        : 'Autorizo a cobrança recorrente mensal conforme o plano selecionado. Sei que posso cancelar a qualquer momento pela plataforma sem multa.'}
                    {(() => {
                      // Termo COMPLETO do produto (registro central utils/termos.js) — o texto
                      // exibido é o mesmo versionado que o aceite grava (termos_versao por produto).
                      const t = termoDoProduto(planoKey, {
                        nome: plano?.nome,
                        valorLabel: modalidade === 'anual' ? (plano?.precoAnualLabel || plano?.precoLabel) : entrada ? `R$ ${Number(promoMensal).toLocaleString('pt-BR', { minimumFractionDigits: 2 })} no primeiro mês e ${plano?.precoLabel} por mês a partir do segundo` : plano?.precoLabel,
                        modelo: planoKey === 'assessorado' ? (modalidade === 'vista' ? 'unico' : 'parcelado') : 'recorrente',
                      });
                      return (
                        <details style={{ marginTop: 6 }}>
                          <summary style={{ color: '#0D63DB', cursor: 'pointer', fontWeight: 600 }}>Ver o termo de contratação — {t.titulo} (versão {t.versao})</summary>
                          <p style={{ margin: '6px 0 0', fontSize: 11.5, color: '#64748b', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 10px', whiteSpace: 'pre-wrap' }}>{t.texto}</p>
                        </details>
                      );
                    })()}
                  </span>
                </label>
              )}
              <button
                onClick={iniciarPagamento}
                disabled={loading || !aceitouTermos || !perfilFaturamentoOk}
                style={{ width: '100%', padding: '14px', background: plano.cor, color: 'white', border: 'none', borderRadius: 12, fontWeight: 700, fontSize: 15, cursor: (!aceitouTermos || !perfilFaturamentoOk || loading) ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: (loading || !aceitouTermos || !perfilFaturamentoOk) ? 0.6 : 1 }}>
                {loading
                  ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Processando...</>
                  : ehTrocaCiclo ? (cicloAlvo === 'anual' ? 'Passar para o plano anual →' : 'Agendar mensalidade ao fim do anual →')
                  : ehMudanca ? `Confirmar ${ehUpgrade ? 'upgrade' : 'downgrade'} →` : 'Ir para Pagamento →'}
              </button>
              {/* Investidor Pro por PIX = ANUIDADE à vista (cartão = mensalidade recorrente, acima).
                  Só num contrato NOVO do Pro anual (não em troca de ciclo / mudança de plano). */}
              {temToggleAnual && modalidade === 'anual' && !ehTrocaCiclo && !ehMudanca && (
                <button
                  onClick={async () => {
                    if (!aceitouTermos || !perfilFaturamentoOk) return;
                    const bloqueio = await bloqueioCompraVeiculos();
                    if (bloqueio) { setErro(bloqueio); return; }
                    setPixAnualFase('pagando'); setShowPixAnual(true);
                  }}
                  disabled={loading || !aceitouTermos || !perfilFaturamentoOk}
                  style={{ width: '100%', marginTop: 10, padding: '13px', background: 'white', color: '#059669', border: '1.5px solid #059669', borderRadius: 12, fontWeight: 700, fontSize: 14, cursor: (!aceitouTermos || !perfilFaturamentoOk || loading) ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: (!aceitouTermos || !perfilFaturamentoOk || loading) ? 0.6 : 1 }}>
                  Pagar o ano de uma vez: PIX ou cartão em até 12× ({plano?.precoAnualLabel || 'R$ 899,00'})
                </button>
              )}
              {!perfilFaturamentoOk && aceitouTermos && (
                <p style={{ fontSize: 11, color: '#b45309', textAlign: 'center', marginTop: 8 }}>
                  {!cpfOk && !enderecoOk ? 'Preencha o CPF e o endereço acima para continuar.'
                    : !cpfOk ? 'Preencha o CPF acima para continuar.'
                    : 'Preencha o endereço acima para continuar.'}
                </p>
              )}
              <p style={{ fontSize: 11, color: '#94a3b8', textAlign: 'center', marginTop: 12 }}>
                {planoKey === 'assessorado'
                  ? 'Pague via PIX ou cartão em até 12× (com juros do cartão) · Contrato de 12 meses · 7 dias para desistir'
                  : temToggleAnual && modalidade === 'anual'
                    ? `Cobrança anual recorrente (${plano?.precoAnualLabel || 'R$ 899,00'}) · Renova a cada 12 meses · Cancele a renovação quando quiser`
                    : 'Somente cartão de crédito · Cancele quando quiser'}
              </p>
            </>
          )}

          <button onClick={() => nav('/')} style={{ marginTop: 16, width: '100%', background: 'none', border: 'none', color: '#94a3b8', fontSize: 12, cursor: 'pointer' }}>
            Voltar para o início
          </button>
        </div>

        <style>{`
          @keyframes spin { to { transform: rotate(360deg); } }
          @media (max-width: 760px) { .checkout-grid { grid-template-columns: 1fr !important; } .checkout-so-marca > :not(:first-child) { display: none !important; } .checkout-so-marca > :first-child { margin-bottom: 0 !important; } }
        `}</style>
      </div>
    </div>
  );
}

// Aviso de quando o Asaas recusou o cartão e a tela seguiu para o Mercado Pago (13/12).
function AvisoReservaMp() {
  return (
    <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 12, padding: '12px 14px', fontSize: 13.5, color: '#1e3a8a', lineHeight: 1.55, margin: '0 auto 12px', maxWidth: 460 }}>
      <strong>Vamos tentar por outro processador.</strong> O primeiro processador não aprovou o cartão. Nada foi cobrado.
      Digite o cartão abaixo: o pagamento segue pelo Mercado Pago, aqui mesmo, no mesmo valor.
    </div>
  );
}
