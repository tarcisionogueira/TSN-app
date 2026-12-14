import React, { useState, useEffect } from 'react';
import { usePlanos } from '../contexts/PlanosContext';
import { useNavigate, useLocation } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import { trackCadastro } from '../utils/gtag';
import { registrarEvento } from '../utils/tracker';
import { Briefcase, Eye, EyeOff, Loader2, CheckCircle2 } from 'lucide-react';
import { apiCall } from '../utils/apiCall';
import { buscarTodasCidades } from '../data/cidades';
import { salvarRef, lerRef } from '../utils/ref';
import { salvarConvite, lerConvite, limparConvite, CHAVE_EQUIPE, CHAVE_CLIENTE, CHAVE_PLANO, CHAVE_LEILOEIRO, CHAVE_DESTINO } from '../utils/convitePendente';
import { versaoTermoProduto } from '../utils/termos';

const inp = {
  width: '100%', padding: '11px 14px', border: '1px solid #e2e8f0', borderRadius: 10,
  fontSize: 14, background: 'white', color: '#111111', boxSizing: 'border-box',
};
const lbl = { fontSize: 12, fontWeight: 700, color: '#475569', display: 'block', marginBottom: 6 };

// REGRA DA SENHA EM UM LUGAR SÓ. Ela é usada em três pontos — a validação do envio, o gate
// do botão e a lista de requisitos ao vivo — e regra de negócio duplicada em três lugares é
// regra que vai divergir. Ver o comentário do botão de cadastro sobre por que o gate existe.
// Regra de senha: uma definicao so para o front (src/lib/senha.js). Ver o cabecalho de la.
import { SENHA_FORTE, requisitosSenha } from '../lib/senha.js';
import { traduzErroAuth, motivoErroAuth } from '../lib/erroAuth.js';
import { validarNomeCadastro, normalizarNome } from '../lib/nome.js';
import { validarTelefone } from '../lib/telefone.js';
import TurnstileWidget, { turnstileConfigurado } from '../components/TurnstileWidget.jsx';

export default function Login() {
  const planosCtx = usePlanos();
  const pNome = (key) => planosCtx?.[key]?.nome || { top2: 'Investidor Pro', assessorado: 'Assessoria', clube: 'Leilão Club', explorador: 'Explorador' }[key] || key;
  const nav = useNavigate();
  const loc = useLocation();
  // HashRouter coloca query params dentro do hash, ex: /#/login?ref=ABC
  // useLocation().search parseia corretamente dentro do hash
  const params = new URLSearchParams(loc.search);
  const nextParam = params.get('next') || '';
  // 25/10 (arena pré-login, passo 2) — REDE DE SEGURANÇA DO CLIQUE DE COMPRA. Todo botão de compra de quem não
  // está logado acaba aqui com `next=/checkout?...` (Planos, BuscaVeiculos, PrivateRoute, links antigos). Antes,
  // só `modo=cadastro`/`plano=` abriam o cadastro: quem queria PAGAR caía em "Entrar · Acesse sua conta", com
  // campo de senha e sem o aviso do plano. Agora `next` começando com /checkout abre o cadastro e o plano vem de
  // DENTRO do next — vale também para botões que ninguém lembrou de consertar. E o next inteiro (com ciclo=anual)
  // é o destino pós-login: montar `/checkout?plano=X` de novo era onde o anual virava mensal.
  const nextCheckout = /^\/checkout(\?|$)/.test(nextParam) ? nextParam : '';
  const planoDoNext = nextCheckout ? new URLSearchParams(nextCheckout.split('?')[1] || '').get('plano') : null;
  const planoEscolhido = params.get('plano') || planoDoNext;
  const promoParam = params.get('promo')?.toUpperCase() || '';
  const refParam = params.get('ref')?.toUpperCase() || '';
  const conviteParam = params.get('convite')?.toUpperCase() || '';
  const modoParam = params.get('modo');
  // Convite de leiloeiro-para-leiloeiro (10/09): o link que o leiloeiro compartilha é o
  // PRÓPRIO código de indicação dele (?leiloeiro=CODIGO), sem pool de tokens separado. Sem
  // ?ref= explícito, este código TAMBÉM vira a indicação (mesma pessoa nos dois papéis) —
  // é por isso que entra no fallback do refCodigo logo abaixo.
  const leiloeiroParam = params.get('leiloeiro')?.toUpperCase() || '';
  const [refCodigo] = useState(() => refParam || leiloeiroParam || lerRef());

  const conviteEquipeParam = params.get('convite_equipe') || '';
  // O LOTE QUE TROUXE A PESSOA — hoje só MEDIDO, não usado (29/08).
  // `api/publico.js` manda `/#/login?modo=cadastro&imovel=<id>` da página do lote, e esta tela
  // nunca leu o parâmetro: quem clicou em "Criar conta grátis e ver a ficha" naquele apartamento
  // específico cria a conta e cai na Home. Antes de ligar o caminho de volta, medir quanta gente
  // chega assim — dimensionar no escuro é como se escolhe a correção errada.
  const imovelParam = params.get('imovel') || '';

  // Carimba a chegada SEMPRE, com imóvel e sem imóvel. Registrar só quando o parâmetro existe
  // daria o numerador sem o denominador — e, pior, um zero seria indistinguível de "o evento não
  // está subindo". Com as duas metades no mesmo rastro, zero-com-imóvel é uma medição, não uma
  // dúvida. Uma vez por montagem: a tela re-renderiza a cada tecla do formulário.
  const chegadaRef = React.useRef(false);
  useEffect(() => {
    if (chegadaRef.current) return;
    chegadaRef.current = true;
    registrarEvento('origem_lote', {
      alvo: imovelParam ? 'com_imovel' : 'sem_imovel',
      // `next` (25/10): a contagem 'modo=login;next=/checkout' tem de ficar em ZERO depois do conserto — é o
      // vigia de que ninguém mais chega para pagar numa tela de "Entrar". Só o caminho (sem query) por economia.
      // `modo` aqui é o modo EFETIVO de abertura, não só o parâmetro.
      detalhe: `modo=${modoParam || (nextCheckout || planoEscolhido || leiloeiroParam ? 'cadastro' : 'login')}${imovelParam ? `;imovel=${imovelParam}` : ''}${nextParam ? `;next=${nextParam.split('?')[0].slice(0, 60)}` : ''}`,
    });
  }, [imovelParam, modoParam, nextParam, nextCheckout, planoEscolhido, leiloeiroParam]);

  // Destino de checkout depois do login/cadastro: o next INTEIRO quando ele é o checkout do mesmo plano (preserva
  // ciclo=anual e o que mais vier), senão o checkout montado só com o plano, como antes.
  const destinoCheckout = (planoKey, promo) => {
    if (nextCheckout && (!planoDoNext || planoDoNext === planoKey)) {
      return promo && !/[?&]promo=/.test(nextCheckout) ? `${nextCheckout}${nextCheckout.includes('?') ? '&' : '?'}promo=${promo}` : nextCheckout;
    }
    // Cadeado de um lote (25/10): `next=/imovel/<uuid>` + `plano=top2` → o checkout leva `volta` e, aprovado, devolve
    // a pessoa ao imóvel que motivou a compra (Checkout.jsx). Só UUID — nunca caminho livre.
    const voltaDoNext = (/^\/(imovel|veiculo)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(nextParam) || [])[2] || '';
    return `/checkout?plano=${planoKey}${promo ? `&promo=${promo}` : ''}${voltaDoNext ? `&volta=${voltaDoNext}&origem=cadastro_lote` : ''}`;
  };
  // "Continuar sem login" volta para a página de ONDE a pessoa veio (25/10). Antes ia sempre para '/': quem
  // abriu o login a partir de um lote ou de /veiculos perdia o lugar. O PrivateRoute usa `replace`, então o
  // voltar não cai de novo na rota privada.
  const voltarSemLogin = () => {
    const idx = window.history.state?.idx;
    if (typeof idx === 'number' && idx > 0) nav(-1);
    else nav('/');
  };

  // Persiste o ref e convite em sessionStorage
  useEffect(() => {
    if (refParam) salvarRef(refParam); // persiste com janela de 30 dias
    if (conviteParam) salvarConvite(CHAVE_CLIENTE, conviteParam);
    if (conviteEquipeParam) salvarConvite(CHAVE_EQUIPE, conviteEquipeParam);
    if (leiloeiroParam) salvarConvite(CHAVE_LEILOEIRO, leiloeiroParam);
  }, [refParam, conviteParam, conviteEquipeParam, leiloeiroParam]);

  // Processa convite de equipe após autenticação
  async function processarConviteEquipe(userId) {
    const token = lerConvite(CHAVE_EQUIPE);
    if (!token) return;
    try {
      // RPC SECURITY DEFINER: valida (ativo/expira_em/usado_em), atribui o role
      // e marca o convite como usado. Atualizar perfis/convites direto do cliente
      // é barrado pela RLS (usuário comum não altera o próprio role).
      const { data, error } = await supabase.rpc('usar_convite_equipe', { p_token: token, p_user_id: userId });
      if (error) throw error;
      if (data?.ok) limparConvite(CHAVE_EQUIPE);
    } catch (e) {
      console.error('Erro ao processar convite de equipe:', e);
    }
  }

  const produtoParam = params.get('produto') || ''; // tipo:id ex: curso:abc123
  // Destino da página do produto (ebook/curso) a partir de ?produto=tipo:id.
  const destinoProduto = (pp) => {
    const i = String(pp || '').indexOf(':');
    if (i <= 0) return '';
    const t = pp.slice(0, i), id = pp.slice(i + 1);
    return (id && (t === 'ebook' || t === 'curso')) ? `/p/${t}/${id}` : '';
  };
  const [modo, setModo] = useState(modoParam === 'cadastro' || nextCheckout || planoEscolhido || leiloeiroParam ? 'cadastro' : 'login'); // 'login' | 'cadastro' | 'sucesso' | 'recuperar' | 'recuperar_sucesso'
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  // Ambientes onde o login com Google costuma FALHAR no 2FA: o Google BLOQUEIA navegadores
  // embutidos (Instagram/Facebook/etc.) e, em PWA instalado (standalone) / iOS, o OAuth abre num
  // navegador sobreposto e o retorno "perde" a sessão (armazenamento isolado). Nesses casos
  // orientamos o e-mail/senha (funciona 100% ali) ou abrir no Safari/Chrome. Detecção client-only.
  const [ambienteFragilGoogle] = useState(() => {
    try {
      if (typeof window === 'undefined') return false;
      const ua = navigator.userAgent || '';
      const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
      const inApp = /(FBAN|FBAV|FB_IAB|Instagram|Line\/|Twitter|LinkedInApp|Snapchat|Pinterest|MicroMessenger|WhatsApp|GSA\/)/i.test(ua);
      return !!(standalone || inApp);
    } catch { return false; }
  });
  // Volta do link "Ative sua conta" (inscritos da Homio, api/ativar-conta.js, 11/11): o motivo vem
  // em `?ativacao=` e vira a primeira mensagem da tela, em vez de um login mudo sem explicação.
  const [erro, setErro] = useState(() => ({
    ja_ativa: 'Sua conta já está ativa. Entre com o seu e-mail e a senha que você criou.',
    expirado: 'O link de ativação venceu. Use "Esqueci minha senha" com o seu e-mail para receber um novo.',
    invalido: 'Este link de ativação não é válido. Use "Esqueci minha senha" com o seu e-mail para receber um novo.',
    erro: 'Não conseguimos abrir o link de ativação agora. Tente de novo em instantes ou use "Esqueci minha senha".',
    aguarde: 'Muitas tentativas seguidas. Aguarde alguns minutos e abra o link de novo.',
  }[params.get('ativacao')] || ''));
  const [emailNaoConfirmado, setEmailNaoConfirmado] = useState(false);
  // "Email ou senha incorretos" é o 2º maior ponto de perda do funil (8 pessoas, 3 não voltaram):
  // a pessoa esqueceu a senha e o "Esqueci minha senha" fica pequeno no canto, desligado do erro.
  // Aqui, quando o erro é ESSE, oferecemos o caminho de recuperação em destaque, na hora.
  const [credencialInvalida, setCredencialInvalida] = useState(false);
  const [reenviando, setReenviando] = useState(false);
  const [reenviado, setReenviado] = useState(false);
  // Cooldown do reenvio: o Supabase limita ("only request this after N seconds") e a mensagem
  // crua virava beco. Um contador desativa o botão e mostra QUANDO poderá reenviar.
  const [cooldownReenvio, setCooldownReenvio] = useState(0);
  const [showSenha, setShowSenha] = useState(false);
  // 2FA no login (18/09): conta com fator TOTP verificado exige o código aqui, senão o "Ativar
  // 2FA" do Perfil só pediria o QR code uma vez e nunca mais — cosmético, não proteção real.
  const [mfaFactorId, setMfaFactorId] = useState('');
  const [mfaCodigoLogin, setMfaCodigoLogin] = useState('');
  const [mfaVerificandoLogin, setMfaVerificandoLogin] = useState(false);
  const [posLoginPendente, setPosLoginPendente] = useState(null); // guarda o redirect até o código confirmar
  const [cpfCheck, setCpfCheck] = useState(null); // null | { temConta, temAcesso, role }
  const [cpfChecking, setCpfChecking] = useState(false);
  const [emailDuplicado, setEmailDuplicado] = useState(false);
  const [telDuplicado, setTelDuplicado] = useState(false);

  const [aceite, setAceite] = useState(false);
  // Turnstile: token do desafio + contador que força o widget a recarregar depois de um
  // submit malsucedido (o token é de uso único — reenviar o mesmo depois de um erro de
  // senha/e-mail duplicado seria recusado pelo Supabase sem nenhuma mensagem clara).
  const [captchaToken, setCaptchaToken] = useState(null);
  const [turnstileTentativa, setTurnstileTentativa] = useState(0);
  // Login e cadastro compartilham este token (17/09, ao ligar Turnstile no login também) —
  // sem isto, completar o desafio no cadastro e trocar para "login" deixava o botão de
  // Entrar liberado com um token de OUTRO widget/ação, nunca verificado para o login em si.
  // Troca de modo sempre invalida o token e força o widget (o que estiver montado) a recarregar.
  useEffect(() => { setCaptchaToken(null); setTurnstileTentativa(n => n + 1); }, [modo]);
  // 14/12 (#651): sessão aberta que ainda espera o código do 2FA (voltou do Google, ou recarregou a página na tela
  // do código) abre direto a tela do código. Antes só o login por senha pedia o código.
  useEffect(() => {
    let vivo = true;
    (async () => {
      const { data: aal, error: eAal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (eAal) { console.warn('[login] nível da sessão ilegível:', eAal.message); return; }
      if (!vivo || aal?.nextLevel !== 'aal2' || aal?.currentLevel === 'aal2') return;
      const { data: fs, error: eFs } = await supabase.auth.mfa.listFactors();
      if (eFs) { console.warn('[login] fatores ilegíveis:', eFs.message); return; }
      const fator = fs?.totp?.[0];
      if (!vivo || !fator) return;
      setMfaFactorId(fator.id);
      setModo('mfa');
    })();
    return () => { vivo = false; };
  }, []);
  // Conta regressiva do cooldown de reenvio (1 tick/s até zerar).
  useEffect(() => {
    if (cooldownReenvio <= 0) return;
    const t = setTimeout(() => setCooldownReenvio(s => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldownReenvio]);

  const [form, setForm] = useState({
    email: '', senha: '', nome: '', cpf: '', telefone: '', endereco: '',
  });

  async function checarEmail(email) {
    if (!email || !email.includes('@')) return;
    try {
      const res = await apiCall('/api/verificar-cpf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      // Erro/rate-limit (429/5xx): NÃO rebaixar para "não duplicado" — isso destravaria
      // o botão de cadastro e deixaria passar um e-mail já existente. Mantém o estado atual.
      if (!res.ok) return;
      const data = await res.json();
      setEmailDuplicado(!!data.temConta);
    } catch (_) {}
  }

  // TELEFONE JÁ CADASTRADO — avisa ANTES de enviar o formulário (30/08).
  // Sem isto, a violação do índice único acontece dentro do trigger que cria o perfil, e o
  // `auth.signUp` devolve "Database error saving new user" — mensagem técnica que empurra a
  // pessoa a tentar de novo com outro e-mail, que é exatamente como os duplicados nasceram.
  async function checarTelefone(tel) {
    const limpo = String(tel || '').replace(/\D/g, '');
    if (limpo.length < 10) { setTelDuplicado(false); return; }
    try {
      const res = await apiCall('/api/verificar-cpf', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telefone: limpo }),
      });
      // Mesma regra do e-mail: erro/rate-limit NÃO vira "não duplicado" — isso destravaria o
      // botão e deixaria passar o cadastro que a trava do banco vai recusar adiante.
      if (!res.ok) return;
      const data = await res.json();
      setTelDuplicado(!!data.temConta);
    } catch (_) { /* indisponível: mantém o estado, não libera */ }
  }

  async function checarCPF(cpf) {
    const cpfLimpo = cpf.replace(/\D/g, '');
    if (cpfLimpo.length < 11) { setCpfCheck(null); return; }
    setCpfChecking(true);
    try {
      const produto = planoEscolhido
        ? { tipo: 'plano', planoKey: planoEscolhido }
        : produtoParam
        ? { tipo: produtoParam.split(':')[0], id: produtoParam.split(':')[1] }
        : null;
      const res = await apiCall('/api/verificar-cpf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cpf: cpfLimpo, produto }),
      });
      // Só confia no resultado se a chamada OK; um 429/5xx tem corpo { error } que
      // viraria cpfCheck.temConta = undefined e abriria os gates de "CPF já tem conta".
      if (res.ok) {
        const data = await res.json();
        setCpfCheck(data);
      }
    } catch (_) { setCpfCheck(null); }
    setCpfChecking(false);
  }

  const [emailRecuperar, setEmailRecuperar] = useState('');

  const handleRecuperarSenha = async (e) => {
    e.preventDefault();
    setErro(''); setLoading(true);
    try {
      // 18/10 (bug bounty): com o captcha ligado no Supabase, /recover sem token devolvia `captcha_failed`
      // — 8 pedidos de "esqueci a senha" recusados até 30/09 sem o cliente entender o porquê.
      const { error } = await supabase.auth.resetPasswordForEmail(emailRecuperar, {
        redirectTo: `${window.location.origin}/#/redefinir-senha`,
        ...(turnstileConfigurado ? { captchaToken } : {}),
      });
      if (error) throw error;
      setModo('recuperar_sucesso');
    } catch (err) {
      registrarEvento('api_erro', { alvo: 'recuperacao_senha_falha', detalhe: motivoErroAuth(err) });
      setErro(traduzErroAuth(err.message) || 'Erro ao enviar email de recuperação.');
      if (turnstileConfigurado) { setCaptchaToken(null); setTurnstileTentativa(n => n + 1); } // token é de uso único
    }
    setLoading(false);
  };

  const up = (k, v) => setForm(p => ({ ...p, [k]: v }));

  // Máscaras de digitação
  const maskCPF = (v) => v.replace(/\D/g, '').slice(0, 11)
    .replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  const maskTel = (v) => {
    const d = v.replace(/\D/g, '').slice(0, 11);
    if (d.length <= 10) return d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2');
    return d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2');
  };

  // Login com Google: se o usuário ABRE a tela do Google e CANCELA (botão X / voltar),
  // a página volta do bfcache do Safari com googleLoading=true — o botão fica travado em
  // "Conectando…" e desabilitado, sem nenhum erro (o redirect tinha dado certo). Reseta o
  // estado quando a página reaparece (pageshow do bfcache ou aba voltando a ficar visível).
  // No caso de SUCESSO o retorno é um load novo (googleLoading já nasce false), então é seguro.
  useEffect(() => {
    const reset = () => setGoogleLoading(false);
    const onPageShow = (e) => { if (e.persisted) reset(); };
    const onVisible = () => { if (document.visibilityState === 'visible') reset(); };
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // Autocomplete de cidade (IBGE nacional, carregado uma vez)
  const [cidadesBR, setCidadesBR] = useState([]);
  useEffect(() => { buscarTodasCidades().then(setCidadesBR).catch(() => {}); }, []);
  const sugestoesCidade = (() => {
    const q = (form.endereco || '').toLowerCase().trim();
    if (q.length < 2 || !cidadesBR.length) return [];
    return cidadesBR.filter(c => c.toLowerCase().includes(q)).slice(0, 8);
  })();

  const handleGoogle = async () => {
    setErro(''); setGoogleLoading(true);
    try {
      if (planoEscolhido) salvarConvite(CHAVE_PLANO, planoEscolhido);
      // Salva ref antes do redirect OAuth (sessionStorage pode ser limpo em alguns browsers)
      if (refCodigo) salvarRef(refCodigo); // persiste antes do redirect OAuth (janela de 30 dias)
      // O fluxo OAuth NÃO passa pelo handleLogin, então calculamos aqui o destino
      // pós-login (plano/checkout, next ou produto) e o AuthContext o consome.
      const produtoRedirect = sessionStorage.getItem('tsn_redirect_produto');
      const planoPendente = planoEscolhido || lerConvite(CHAVE_PLANO);
      const promoPendente = promoParam || sessionStorage.getItem('tsn_promo_pendente') || '';
      let dest = '';
      if (produtoRedirect) dest = produtoRedirect;
      else if (planoPendente) dest = destinoCheckout(planoPendente, promoPendente);
      else if (nextParam) dest = nextParam;
      if (dest) sessionStorage.setItem('tsn_oauth_redirect', dest);
      // redirectTo = origem atual, mas força www no domínio de produção: o apex
      // bidprobrasil.com.br responde 308 e o redirect do OAuth pode perder o token
      // na volta (mesmo motivo dos webhooks). Em www/preview fica inalterado.
      const redirectTo = window.location.origin.replace('://bidprobrasil.com.br', '://www.bidprobrasil.com.br');
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        // O destino final precisa estar na allowlist do Supabase (Authentication >
        // URL Configuration > Redirect URLs) e o callback do Supabase, nas URIs
        // autorizadas do OAuth client no Google Cloud.
        options: { redirectTo },
      });
      if (error) throw error;
      // Em sucesso, o browser redireciona para o Google (não volta aqui).
    } catch (err) {
      registrarEvento('api_erro', { alvo: 'oauth_google_falha', detalhe: motivoErroAuth(err) });
      setErro(traduzErroAuth(err.message) || 'Não foi possível conectar com o Google. Tente novamente.');
      setGoogleLoading(false);
    }
  };


  const reenviarConfirmacao = async () => {
    if (!form.email) { setErro('Informe seu e-mail no campo acima para reenviar a confirmação.'); return; }
    if (cooldownReenvio > 0) return;
    if (turnstileConfigurado && !captchaToken) { setErro('Aguarde a verificação de segurança logo abaixo terminar e clique de novo.'); return; }
    setReenviando(true);
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: form.email,
        // Mesmo motivo do /recover: /resend sem captchaToken era recusado (4 falhas até 06/10).
        options: { emailRedirectTo: `${window.location.origin}/`, ...(turnstileConfigurado ? { captchaToken } : {}) },
      });
      if (error) throw error;
      setReenviado(true); setErro('');
      setCooldownReenvio(30); // evita o "only request this after N seconds" no clique seguinte
    } catch (err) {
      registrarEvento('api_erro', { alvo: 'reenvio_confirmacao_falha', detalhe: motivoErroAuth(err) });
      // Se o próprio Supabase disse "after N seconds", respeita o N no contador.
      const seg = Number((String(err?.message || '').match(/after (\d+) seconds?/i) || [])[1]);
      if (seg > 0) setCooldownReenvio(seg);
      setErro(traduzErroAuth(err.message));
    }
    // O token foi gasto (com sucesso ou não): pede um novo para o próximo clique — inclusive o "Entrar".
    if (turnstileConfigurado) { setCaptchaToken(null); setTurnstileTentativa(n => n + 1); }
    setReenviando(false);
  };

  // Extraído de handleLogin (18/09) pra poder rodar tanto direto (sem 2FA) quanto depois do
  // código confirmado (com 2FA) — as DUAS entradas têm que acabar no mesmo lugar.
  const concluirLoginPosAuth = async (signInData) => {
    // Processa convite de equipe se existir
    if (signInData?.user) await processarConviteEquipe(signInData.user.id);
    // Verifica plano no sessionStorage (definido durante cadastro) ou na URL
    const produtoRedirect = sessionStorage.getItem('tsn_redirect_produto');
    sessionStorage.removeItem('tsn_redirect_produto');
    const planoPendente = planoEscolhido || lerConvite(CHAVE_PLANO);
    limparConvite(CHAVE_PLANO);
    const promoPendente = promoParam || sessionStorage.getItem('tsn_promo_pendente') || '';
    sessionStorage.removeItem('tsn_promo_pendente');
    // Funil de produto pago: quem veio de /p/ebook|curso/:id ("Já tenho conta, Entrar" ou
    // "Comprar agora") chega com ?produto=tipo:id. Antes esse param era ignorado no redirect
    // e o visitante caía na Home, perdendo a intenção de compra. Volta para a página do produto.
    const destProduto = destinoProduto(produtoParam);
    if (produtoRedirect) {
      nav(produtoRedirect);
    } else if (destProduto) {
      nav(destProduto);
    } else if (planoPendente) {
      nav(destinoCheckout(planoPendente, promoPendente));
    } else if (nextParam) {
      // nextParam já vem decodificado de URLSearchParams — não decodificar de novo
      nav(nextParam);
    } else {
      nav('/');
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setErro(''); setEmailNaoConfirmado(false); setCredencialInvalida(false); setReenviado(false); setLoading(true);
    try {
      // Achado do QA de 21/09 (fechado): login era o único fluxo de auth sem NENHUMA
      // fricção própria — só o limite genérico do GoTrue, pensado para abuso de infra, não
      // para travar tentativa de senha contra UMA conta específica (credential-stuffing,
      // possivelmente rotacionando IP). `api/login-rate.js` conta falhas recentes POR
      // CONTA (login certo nunca penaliza ninguém); fail-open se a checagem falhar — nunca
      // trava um login legítimo por causa da própria infra do limite.
      try {
        const rl = await apiCall('/api/login-rate', { method: 'POST', body: JSON.stringify({ action: 'check', email: form.email }) });
        const rlData = rl.ok ? await rl.json().catch(() => null) : null;
        if (rlData?.bloqueado) {
          setErro(`Muitas tentativas para este e-mail. Aguarde ${rlData.minutos || 15} minutos e tente novamente.`);
          setLoading(false);
          return;
        }
      } catch { /* checagem best-effort — nunca bloqueia o login por falha nossa */ }

      const { data: signInData, error } = await supabase.auth.signInWithPassword({
        email: form.email, password: form.senha,
        options: { ...(turnstileConfigurado ? { captchaToken } : {}) },
      });
      if (error) throw error;
      // 2FA (18/09): senha certa não é suficiente pra quem tem fator TOTP verificado — o
      // signIn já devolve um JWT válido em aal1, então SEM este passo o código nunca seria
      // pedido de fato (a tela seguinte seria só decoração). `nextLevel` vem 'aal2' quando
      // existe fator verificado; só então buscamos o factorId e trocamos pra tela de código.
      // FAIL-CLOSED nos dois `error`: se não dá pra saber o nível de verificação, ou pra achar
      // o fator, não completa o login sozinho — cai no catch abaixo e pede pra tentar de novo,
      // em vez de destravar a conta por não ter conseguido checar (a mesma forma de bug que
      // .ok/.error mede lá em cima, agora no fluxo de 2FA).
      const { data: aalData, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aalError) throw aalError;
      if (aalData?.nextLevel === 'aal2' && aalData?.currentLevel !== 'aal2') {
        const { data: factorsData, error: factorsError } = await supabase.auth.mfa.listFactors();
        if (factorsError) throw factorsError;
        const fator = factorsData?.totp?.[0];
        if (!fator) throw new Error('Sua conta exige verificação em duas etapas, mas não encontrei um fator ativo. Contate o suporte.');
        setMfaFactorId(fator.id);
        setPosLoginPendente(signInData);
        setModo('mfa');
        setLoading(false);
        return;
      }
      await concluirLoginPosAuth(signInData);
    } catch (err) {
      // Falha de LOGIN agora deixa rastro (antes: zero registro — gap da auditoria E1.6).
      registrarEvento('api_erro', { alvo: 'login_falha', detalhe: motivoErroAuth(err) });
      const credErrada = /invalid login credentials/i.test(err.message || '');
      if (/email not confirmed/i.test(err.message || '')) setEmailNaoConfirmado(true);
      if (credErrada) setCredencialInvalida(true);
      // Só SENHA ERRADA conta pro rate-limit — e-mail não confirmado, MFA etc. não são
      // tentativa de adivinhar senha. Best-effort: nunca atrasa nem quebra o retorno de erro.
      if (credErrada) apiCall('/api/login-rate', { method: 'POST', body: JSON.stringify({ action: 'registrar_falha', email: form.email }) }).catch(() => {});
      setErro(traduzErroAuth(err.message));
      // Token do Turnstile é de uso único — mesma limpeza do cadastro, senão o próximo clique
      // reenviaria um token já consumido.
      if (turnstileConfigurado) { setCaptchaToken(null); setTurnstileTentativa(n => n + 1); }
    }
    setLoading(false);
  };

  const handleMfaLogin = async (e) => {
    e.preventDefault();
    setErro(''); setMfaVerificandoLogin(true);
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: mfaFactorId, code: mfaCodigoLogin.trim() });
      if (error) throw error;
      // Voltou do Google (sem posLoginPendente): o destino guardado antes do OAuth é aplicado pelo AuthContext no
      // MFA_CHALLENGE_VERIFIED; navegar daqui competiria com ele.
      let destOauth = null;
      try { destOauth = sessionStorage.getItem('tsn_oauth_redirect'); } catch { /* storage bloqueado */ }
      if (posLoginPendente || !destOauth) await concluirLoginPosAuth(posLoginPendente);
    } catch (err) {
      registrarEvento('api_erro', { alvo: 'login_mfa_falha', detalhe: motivoErroAuth(err) });
      setErro('Código inválido ou expirado. Confira o app autenticador e tente de novo.');
    }
    setMfaVerificandoLogin(false);
  };

  const handleCadastro = async (e) => {
    e.preventDefault();
    setErro(''); setLoading(true);
    try {
      if (!form.nome || !form.email || !form.senha) throw new Error('Preencha nome, email e senha.');
      // Nome e sobrenome: um primeiro nome solto nao identifica ninguem na hora de emitir
      // contrato ou falar com o cliente. Regra unica em src/lib/nome.js.
      { const v = validarNomeCadastro(form.nome); if (!v.ok) throw new Error(v.erro); } // cadastro grátis: só o nome basta (dono, 11/11)
      // Telefone é opcional; digitado, tem de ser um número discável (2 de 53 perfis
      // tinham dígito faltando — regra única em src/lib/telefone.js).
      { const t = validarTelefone(form.telefone); if (!t.ok) throw new Error(t.erro); }
      // Cidade é obrigatória (mesmo no explorador grátis): filtra os imóveis da região do
      // usuário e é a base dos alertas por e-mail. CPF NÃO é exigido aqui — só na hora de pagar.
      if (!form.endereco || !form.endereco.trim()) throw new Error('Informe sua cidade — ela filtra os imóveis da sua região e é a base dos seus alertas por e-mail.');
      // Senha forte: 8+ com maiúscula, minúscula, número e caractere especial
      if (!SENHA_FORTE.test(form.senha)) {
        throw new Error('A senha deve ter ao menos 8 caracteres, com letra maiúscula, minúscula, número e caractere especial.');
      }
      if (!aceite) throw new Error('É necessário aceitar os Termos de Uso e a Política de Privacidade.');
      // DESTINO QUE ATRAVESSA A CONFIRMAÇÃO DE E-MAIL (25/10, arena — passo 11). O localStorage (CHAVE_PLANO /
      // CHAVE_DESTINO, abaixo) só vale NESTE navegador: quem lê o e-mail no celular abre o link em outro e caía na
      // Home como explorador. O destino vai também no user_metadata (lido pelo AuthContext no 1º login, quando o
      // localStorage vier vazio) e no próprio link de confirmação (`?destino=`). Só caminho interno.
      const destProdPre = destinoProduto(produtoParam);
      const destinoPosCadastro = destProdPre
        || (planoEscolhido ? destinoCheckout(planoEscolhido, promoParam || '') : '')
        || (/^\/(?!\/)/.test(nextParam) ? nextParam : '');
      const destinoSeguro = /^\/(?!\/)/.test(destinoPosCadastro) ? destinoPosCadastro.slice(0, 300) : '';
      const { data: signUpData, error } = await supabase.auth.signUp({
        email: form.email,
        password: form.senha,
        options: {
          emailRedirectTo: `${window.location.origin}/${destinoSeguro ? `?destino=${encodeURIComponent(destinoSeguro)}` : ''}`,
          // Só envia captchaToken quando o Turnstile está configurado (env var presente) — do
          // contrário o Supabase recusaria por token ausente numa instância que nem pede
          // captcha. Ver TurnstileWidget.jsx sobre o rollout seguro sem a site key.
          ...(turnstileConfigurado ? { captchaToken } : {}),
          data: {
            nome: normalizarNome(form.nome), telefone: form.telefone.replace(/\D/g, ''), endereco: form.endereco, role: 'explorador',
            lgpd_aceito: true, lgpd_data: new Date().toISOString(),
            // A VERSÃO ACEITA VIAJA NO CADASTRO (14/08). O checkbox acima é obrigatório — sem
            // ele o botão nem habilita —, mas a versão aceita não era gravada em lugar nenhum:
            // `perfis.termos_uso_versao` ficava NULA e o `TermosAtualizadosModal`, que dispara
            // quando ela difere da vigente, pedia os termos DE NOVO um segundo depois de a
            // pessoa tê-los aceitado no formulário. Vai no metadata porque, com confirmação de
            // e-mail ligada, ainda não há sessão para dar UPDATE em `perfis` — quem persiste é
            // o trigger `handle_new_user` (migração handle_new_user_grava_termos_aceitos).
            termos_uso_versao: versaoTermoProduto('termos_uso'),
            ref_codigo: refCodigo || undefined,
            pos_cadastro_destino: destinoSeguro || undefined,
            pos_cadastro_plano: planoEscolhido || undefined,
          },
        },
      });
      if (error) throw error;
      // Com "Confirm email" ligado, o Supabase NÃO retorna erro para um e-mail JÁ cadastrado
      // (proteção anti-enumeração): devolve user com identities: [] e não envia e-mail. Sem este
      // guard, o usuário via "Cadastro realizado! Verifique seu email" e esperava um e-mail que
      // nunca chega. Detecta e trata como duplicata (mesma intenção do onBlur checarEmail).
      if (signUpData?.user && Array.isArray(signUpData.user.identities) && signUpData.user.identities.length === 0) {
        setEmailDuplicado(true);
        throw new Error('Este e-mail já está cadastrado. Faça login ou recupere a senha.');
      }
      trackCadastro(form.email, form.nome);
      // Este navegador resgata pelo localStorage (abaixo); o user_metadata é para OUTRO aparelho — marca aqui para o
      // AuthContext não repetir o redirecionamento numa visita futura à raiz (25/10).
      if (signUpData?.user?.id) { try { localStorage.setItem(`tsn_pos_cadastro_usado_${signUpData.user.id}`, '1'); } catch { /* storage bloqueado */ } }
      // Preserva o plano na URL de confirmação de email (HashRouter usa /#/)
      if (planoEscolhido) {
        salvarConvite(CHAVE_PLANO, planoEscolhido);
      }
      // Preserva a intenção de PRODUTO (ebook/curso) → após confirmar o e-mail e entrar,
      // o usuário volta à página do produto para comprar, em vez de cair na Home.
      const destProdCad = destinoProduto(produtoParam);
      if (destProdCad) sessionStorage.setItem('tsn_redirect_produto', destProdCad);
      // sessionStorage não sobrevive ao link de confirmação aberto noutra aba: o destino vai também
      // para o localStorage e o AuthContext resgata no 1º login (plano pendente tem prioridade).
      // Com plano: o destino só vai junto quando é o checkout (25/10) — é ele que carrega o ciclo=anual até o
      // resgate do AuthContext, que antes remontava `/checkout?plano=X` e perdia o anual.
      if (!planoEscolhido && (destProdCad || nextParam)) salvarConvite(CHAVE_DESTINO, destProdCad || nextParam);
      else if (planoEscolhido && (nextCheckout || /[?&]volta=/.test(destinoSeguro))) salvarConvite(CHAVE_DESTINO, destinoSeguro || nextCheckout);
      setModo('sucesso');
    } catch (err) {
      // Falha de CADASTRO (validação local, e-mail duplicado ou erro do Auth) deixa rastro no
      // funil público — é exatamente o que se perde quando "mandei links e ninguém cadastrou".
      // MOTIVO de verdade, não só status (14/09 — achado no painel de qualidade: 8 falhas
      // seguidas gravaram só "{}", zero diagnóstico). `motivoErroAuth` (lib/erroAuth.js)
      // generaliza esse fix pra qualquer chamada de supabase.auth.* — ver o comentário lá.
      registrarEvento('api_erro', { alvo: 'cadastro_falha', detalhe: motivoErroAuth(err) });
      setErro(traduzErroAuth(err.message));
      // Token do Turnstile é de uso único — some do estado e o widget recarrega (resetKey),
      // senão o PRÓXIMO clique reenviaria um token já consumido e o botão pareceria travado.
      if (turnstileConfigurado) { setCaptchaToken(null); setTurnstileTentativa(n => n + 1); }
    }
    setLoading(false);
  };

  // O GATE DO BOTÃO E A APARÊNCIA DELE PRECISAM SER A MESMA EXPRESSÃO (30/08). Estavam
  // separados: `disabled` já contava `emailDuplicado`, mas o `cursor`/`opacity` não — o botão
  // ficava azul, com cursor de mão, e simplesmente NÃO respondia ao clique. Isso é a inversão
  // do defeito de 12/08 registrado logo acima do botão: lá ele informava sem impedir; aqui
  // impedia sem informar, que é a metade pior (o visitante conclui que o site travou). Uma
  // variável só, usada nos três lugares, e a divergência deixa de ser possível.
  const cadastroBloqueado = loading || !aceite || !SENHA_FORTE.test(form.senha)
    || emailDuplicado || telDuplicado
    || (turnstileConfigurado && !captchaToken)
    || ((produtoParam || planoEscolhido) && cpfCheck?.temConta);
  // Mesma disciplina do cadastro: gate e aparência do botão vêm da MESMA expressão (17/09).
  const loginBloqueado = loading || (turnstileConfigurado && !captchaToken);

  return (
    <div style={{ minHeight: '100vh', background: 'linear-gradient(135deg, #111111 0%, #1e3a5f 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ background: 'white', borderRadius: 20, padding: '40px 36px', width: '100%', maxWidth: 420, boxShadow: '0 24px 60px rgba(0,0,0,0.3)' }}>

        {/* Veio de um lote (25/10): diz POR QUE está aqui — antes caía num "Entrar" mudo pedindo senha. */}
        {!planoEscolhido && params.get('motivo') === 'lote' && modo === 'cadastro' && (
          <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '10px 14px', marginBottom: 20, fontSize: 13, color: '#084BA6', fontWeight: 600 }}>
            🔍 Crie sua conta grátis para continuar — leva 1 minuto e você volta direto para onde estava.
          </div>
        )}
        {/* Banner plano escolhido */}
        {planoEscolhido && (
          <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 10, padding: '10px 14px', marginBottom: 20, fontSize: 13, color: '#084BA6', fontWeight: 600 }}>
            ✅ Plano <strong>{planoEscolhido === 'explorador' ? 'Explorador (Gratuito)' : pNome(planoEscolhido)}</strong> selecionado — crie sua conta para continuar
          </div>
        )}
        {/* Banner convite cliente */}
        {conviteParam && !planoEscolhido && !conviteEquipeParam && (
          <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 10, padding: '10px 14px', marginBottom: 20, fontSize: 13, color: '#15803d', fontWeight: 600 }}>
            🎯 Você foi convidado, crie sua conta ou entre para continuar
          </div>
        )}
        {/* Banner convite equipe */}
        {conviteEquipeParam && !planoEscolhido && (
          <div style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: 10, padding: '10px 14px', marginBottom: 20, fontSize: 13, color: '#5b21b6', fontWeight: 600 }}>
            🏢 Convite de equipe BidPro Brasil, entre ou crie sua conta para aceitar
          </div>
        )}
        {/* Banner convite leiloeiro→leiloeiro (10/09) */}
        {leiloeiroParam && !planoEscolhido && (
          <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '10px 14px', marginBottom: 20, fontSize: 13, color: '#c2410c', fontWeight: 600 }}>
            🔨 Convite de Leiloeiro Parceiro — crie sua conta para ativar sua integração
          </div>
        )}

        {/* Marca BidPro Brasil (wordmark, legível no fundo claro) */}
        <button onClick={() => nav('/')}
          style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 11, width: '100%', marginBottom: 30, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
          <div style={{ background: '#0D63DB', borderRadius: 12, width: 42, height: 42, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 14px rgba(13,99,219,0.30)', flexShrink: 0 }}>
            <span style={{ color: 'white', fontWeight: 900, fontSize: 24, letterSpacing: '-1px' }}>B</span>
          </div>
          <div style={{ textAlign: 'left', lineHeight: 1 }}>
            <div style={{ fontSize: 21, fontWeight: 900, letterSpacing: '-0.5px' }}>
              <span style={{ color: '#111111' }}>Bid</span><span style={{ color: '#0D63DB' }}>Pro</span><span style={{ color: '#111111' }}> Brasil</span>
            </div>
            <div style={{ fontSize: 9, color: '#94a3b8', fontWeight: 700, letterSpacing: 2.5, textTransform: 'uppercase', marginTop: 4 }}>Leilão &amp; Investimentos</div>
          </div>
        </button>

        {/* 2FA — senha certa, mas a conta tem TOTP verificado (18/09) */}
        {modo === 'mfa' && (
          <>
            <h2 style={{ margin: '0 0 4px', fontWeight: 900, fontSize: 22, color: '#111111' }}>Código de verificação</h2>
            <p style={{ margin: '0 0 24px', color: '#64748b', fontSize: 14, lineHeight: 1.6 }}>
              Digite o código de 6 dígitos do seu app autenticador.
            </p>
            <form onSubmit={handleMfaLogin} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={lbl}>Código</label>
                <input type="text" inputMode="numeric" maxLength={6} value={mfaCodigoLogin}
                  onChange={e => setMfaCodigoLogin(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000" required autoFocus
                  style={{ ...inp, textAlign: 'center', letterSpacing: 6, fontSize: 20 }} />
              </div>
              {erro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#dc2626' }}>{erro}</div>}
              <button type="submit" disabled={mfaVerificandoLogin || mfaCodigoLogin.length !== 6}
                style={{ width: '100%', padding: '12px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: (mfaVerificandoLogin || mfaCodigoLogin.length !== 6) ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: (mfaVerificandoLogin || mfaCodigoLogin.length !== 6) ? 0.7 : 1 }}>
                {mfaVerificandoLogin ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Verificando...</> : 'Confirmar'}
              </button>
            </form>
            <div style={{ marginTop: 16, textAlign: 'center' }}>
              <button onClick={async () => { await supabase.auth.signOut(); setModo('login'); setErro(''); setMfaCodigoLogin(''); setPosLoginPendente(null); }}
                style={{ background: 'none', border: 'none', color: '#64748b', fontSize: 13, cursor: 'pointer' }}>
                ← Voltar para o login
              </button>
            </div>
          </>
        )}

        {/* Sucesso cadastro */}
        {modo === 'sucesso' && (
          <div style={{ textAlign: 'center', padding: '20px 0' }}>
            <CheckCircle2 size={48} color="#10b981" style={{ margin: '0 auto 16px' }} />
            <h2 style={{ margin: '0 0 8px', fontWeight: 900, color: '#111111' }}>Falta um passo: confirme seu e-mail</h2>
            {/* O maior ponto de perda do funil (16 pessoas) é "Email not confirmed" no login: a
                pessoa se cadastra e tenta ENTRAR antes de clicar no link do e-mail. Por isso a tela
                de sucesso agora PEDE a confirmação em destaque (com o endereço e o aviso de spam) e
                oferece o reenvio aqui — em vez de convidar para o login antes da hora. */}
            <p style={{ color: '#64748b', fontSize: 14, lineHeight: 1.6, marginBottom: 16 }}>
              Enviamos um link de confirmação para {form.email ? <strong style={{ color: '#111' }}>{form.email}</strong> : 'seu e-mail'}.
              Clique no link para ativar sua conta — <strong>o login só funciona depois disso</strong>. Não chegou? Confira o <strong>spam</strong> ou reenvie abaixo.
              {planoEscolhido && <><br /><strong style={{ color: '#084BA6' }}>Depois de ativar e entrar, você vai direto para o pagamento do Plano {pNome(planoEscolhido)}.</strong></>}
            </p>
            {/* 19/10: a troca de modo zera o captchaToken e esta tela não montava o widget nem mostrava
                `erro` — o reenvio esbarrava no guarda do captcha e o clique parecia morto. */}
            {erro && !reenviado && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#b91c1c', marginBottom: 12 }}>{erro}</div>}
            {turnstileConfigurado && !reenviado && (
              <TurnstileWidget
                resetKey={turnstileTentativa}
                onVerify={setCaptchaToken}
                onExpire={() => setCaptchaToken(null)}
              />
            )}
            {reenviado
              ? <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#15803d', marginBottom: 12 }}>✅ Confirmação reenviada. Verifique a caixa de entrada e o spam.</div>
              : <button type="button" onClick={reenviarConfirmacao} disabled={reenviando || cooldownReenvio > 0}
                  style={{ width: '100%', padding: '10px', background: '#fff7ed', color: '#9a3412', border: '1px solid #fed7aa', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: (reenviando || cooldownReenvio > 0) ? 'default' : 'pointer', opacity: cooldownReenvio > 0 ? 0.7 : 1, marginBottom: 12 }}>
                  {reenviando ? 'Reenviando…' : cooldownReenvio > 0 ? `Aguarde ${cooldownReenvio}s para reenviar` : 'Reenviar e-mail de confirmação'}
                </button>}
            <button onClick={() => setModo('login')}
              style={{ width: '100%', padding: '12px', background: 'white', color: '#0D63DB', border: '1px solid #bfdbfe', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              Já confirmei — ir para o login
            </button>
          </div>
        )}

        {/* Login */}
        {modo === 'login' && (
          <>
            <h2 style={{ margin: '0 0 4px', fontWeight: 900, fontSize: 22, color: '#111111' }}>Entrar</h2>
            <p style={{ margin: '0 0 24px', color: '#64748b', fontSize: 14 }}>Acesse sua conta BidPro Brasil</p>
            <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={lbl}>Email</label>
                <input type="email" value={form.email} onChange={e => up('email', e.target.value)}
                  placeholder="seu@email.com" required style={inp} />
              </div>
              <div>
                <label style={lbl}>Senha</label>
                <div style={{ position: 'relative' }}>
                  <input type={showSenha ? 'text' : 'password'} value={form.senha} onChange={e => up('senha', e.target.value)}
                    placeholder="••••••••" required style={{ ...inp, paddingRight: 44 }} />
                  <button type="button" onClick={() => setShowSenha(p => !p)}
                    style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 0 }}>
                    {showSenha ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>
              <div style={{ textAlign: 'right', marginTop: -8 }}>
                <button type="button" onClick={() => { setModo('recuperar'); setErro(''); }}
                  style={{ background: 'none', border: 'none', color: '#0D63DB', fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0 }}>
                  Esqueci minha senha
                </button>
              </div>
              {erro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#dc2626' }}>{erro}</div>}
              {/* Senha errada → oferece a recuperação AQUI, no momento do erro (o link do topo é
                  discreto e a pessoa que esqueceu a senha não o associa ao "incorretos"). */}
              {credencialInvalida && (
                <button type="button" onClick={() => { setEmailRecuperar(form.email); setModo('recuperar'); setErro(''); setCredencialInvalida(false); }}
                  style={{ width: '100%', padding: '10px', background: '#eff6ff', color: '#0D63DB', border: '1px solid #bfdbfe', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                  Esqueceu a senha? Redefinir agora
                </button>
              )}
              {emailNaoConfirmado && !reenviado && (
                <button type="button" onClick={reenviarConfirmacao} disabled={reenviando || cooldownReenvio > 0}
                  style={{ width: '100%', padding: '10px', background: '#fff7ed', color: '#9a3412', border: '1px solid #fed7aa', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: (reenviando || cooldownReenvio > 0) ? 'default' : 'pointer', opacity: cooldownReenvio > 0 ? 0.7 : 1 }}>
                  {reenviando ? 'Reenviando…'
                    : cooldownReenvio > 0 ? `Aguarde ${cooldownReenvio}s para reenviar`
                    : form.email ? `Reenviar confirmação para ${form.email}` : 'Reenviar e-mail de confirmação'}
                </button>
              )}
              {reenviado && (
                <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#15803d' }}>
                  ✅ Confirmação reenviada. Verifique sua caixa de entrada e o spam.
                </div>
              )}
              {turnstileConfigurado && (
                <TurnstileWidget
                  resetKey={turnstileTentativa}
                  onVerify={setCaptchaToken}
                  onExpire={() => setCaptchaToken(null)}
                />
              )}
              <button type="submit" disabled={loginBloqueado}
                style={{ width: '100%', padding: '12px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: loginBloqueado ? 'default' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: loginBloqueado ? 0.7 : 1 }}>
                {loading ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Entrando...</> : 'Entrar'}
              </button>
            </form>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '16px 0 4px' }}>
              <div style={{ flex: 1, height: 1, background: '#e2e8f0' }}/>
              <span style={{ fontSize: 12, color: '#94a3b8', whiteSpace: 'nowrap' }}>ou continue com</span>
              <div style={{ flex: 1, height: 1, background: '#e2e8f0' }}/>
            </div>
            {ambienteFragilGoogle && (
              <div style={{ margin: '4px 0 10px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 8, padding: '9px 12px', fontSize: 11.5, color: '#9a3412', lineHeight: 1.5 }}>
                ⚠️ Neste app instalado (ou navegador de outro app) o Google pode falhar na <b>verificação em duas etapas</b>. Prefira <b>e-mail e senha</b> acima — ou abra <b>www.bidprobrasil.com.br</b> no Safari/Chrome.
              </div>
            )}
            <button type="button" onClick={handleGoogle} disabled={googleLoading}
              style={{ width: '100%', padding: '11px', border: '1px solid #e2e8f0', borderRadius: 10, background: 'white', color: '#374151', fontWeight: 600, fontSize: 14, cursor: googleLoading ? 'not-allowed' : 'pointer', opacity: googleLoading ? 0.6 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.2l6.8-6.8C35.7 2.4 30.2 0 24 0 14.7 0 6.8 5.5 3 13.5l7.9 6.1C12.8 13.6 17.9 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17z"/><path fill="#FBBC05" d="M10.9 28.4A14.4 14.4 0 0 1 9.5 24c0-1.5.3-3 .8-4.4L2.4 13.5A23.9 23.9 0 0 0 0 24c0 3.8.9 7.4 2.4 10.5l8.5-6.1z"/><path fill="#34A853" d="M24 48c6.2 0 11.4-2 15.2-5.5l-7.5-5.8c-2 1.4-4.6 2.2-7.7 2.2-6.1 0-11.2-4.1-13.1-9.6l-7.9 6.1C6.8 42.5 14.7 48 24 48z"/></svg>
              {googleLoading ? 'Conectando…' : 'Entrar com Google'}
            </button>

            <div style={{ marginTop: 16, textAlign: 'center' }}>
              <span style={{ fontSize: 13, color: '#64748b' }}>Não tem conta? </span>
              <button onClick={() => { setModo('cadastro'); setErro(''); }}
                style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                Criar conta grátis
              </button>
            </div>
            <button onClick={voltarSemLogin}
              style={{ marginTop: 12, width: '100%', background: 'none', border: 'none', color: '#94a3b8', fontSize: 12, cursor: 'pointer' }}>
              Continuar sem login →
            </button>
          </>
        )}

        {/* Cadastro */}
        {modo === 'cadastro' && (
          <>
            <h2 style={{ margin: '0 0 4px', fontWeight: 900, fontSize: 22, color: '#111111' }}>Criar conta</h2>
            <p style={{ margin: '0 0 24px', color: '#64748b', fontSize: 14 }}>Grátis, sem cartão de crédito</p>
            {/* GOOGLE NO TOPO (23/08): é o caminho mais eficiente e mais seguro do dado — entra
                na hora, SEM o gargalo da confirmação de e-mail (o maior ponto de perda do funil),
                o Google verifica a identidade e não guardamos senha. Em navegador dentro de app
                (Instagram etc.), onde o Google 2FA falha, NÃO subimos o botão: ele continua
                embaixo com o aviso, e o e-mail/senha fica em primeiro plano. */}
            {!ambienteFragilGoogle && (
              <>
                <button type="button" onClick={handleGoogle} disabled={googleLoading}
                  style={{ width: '100%', padding: '11px', border: '1px solid #e2e8f0', borderRadius: 10, background: 'white', color: '#374151', fontWeight: 600, fontSize: 14, cursor: googleLoading ? 'not-allowed' : 'pointer', opacity: googleLoading ? 0.6 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                  <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.2l6.8-6.8C35.7 2.4 30.2 0 24 0 14.7 0 6.8 5.5 3 13.5l7.9 6.1C12.8 13.6 17.9 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17z"/><path fill="#FBBC05" d="M10.9 28.4A14.4 14.4 0 0 1 9.5 24c0-1.5.3-3 .8-4.4L2.4 13.5A23.9 23.9 0 0 0 0 24c0 3.8.9 7.4 2.4 10.5l8.5-6.1z"/><path fill="#34A853" d="M24 48c6.2 0 11.4-2 15.2-5.5l-7.5-5.8c-2 1.4-4.6 2.2-7.7 2.2-6.1 0-11.2-4.1-13.1-9.6l-7.9 6.1C6.8 42.5 14.7 48 24 48z"/></svg>
                  {googleLoading ? 'Conectando…' : 'Cadastrar com Google'}
                </button>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '16px 0 4px' }}>
                  <div style={{ flex: 1, height: 1, background: '#e2e8f0' }}/>
                  <span style={{ fontSize: 12, color: '#94a3b8', whiteSpace: 'nowrap' }}>ou cadastre-se com e-mail</span>
                  <div style={{ flex: 1, height: 1, background: '#e2e8f0' }}/>
                </div>
              </>
            )}
            <form onSubmit={handleCadastro} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label style={lbl}>Nome completo *</label>
                <input value={form.nome} onChange={e => up('nome', e.target.value)} placeholder="Seu nome" required style={inp} />
              </div>
              <div>
                <label style={lbl}>Email *</label>
                <input type="email" value={form.email}
                  onChange={e => { up('email', e.target.value); setEmailDuplicado(false); }}
                  onBlur={e => checarEmail(e.target.value)}
                  placeholder="seu@email.com" required
                  style={{ ...inp, borderColor: emailDuplicado ? '#dc2626' : undefined }} />
                {emailDuplicado && (
                  <div style={{ marginTop: 6, fontSize: 12, color: '#dc2626', fontWeight: 600 }}>
                    ⚠️ Este email já está cadastrado.{' '}
                    <button type="button" onClick={() => { setModo('login'); setErro(''); }}
                      style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, fontSize: 12, cursor: 'pointer', padding: 0 }}>
                      Fazer login →
                    </button>
                  </div>
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
                <div>
                  <label style={lbl}>CPF</label>
                  <input value={form.cpf} inputMode="numeric"
                    onChange={e => { up('cpf', maskCPF(e.target.value)); setCpfCheck(null); }}
                    onBlur={e => checarCPF(e.target.value)}
                    placeholder="000.000.000-00"
                    style={{ ...inp, borderColor: cpfCheck?.temConta ? (cpfCheck.temAcesso ? '#dc2626' : '#d97706') : undefined }} />
                </div>
                <div>
                  <label style={lbl}>Telefone</label>
                  <input value={form.telefone} inputMode="numeric"
                    onChange={e => { up('telefone', maskTel(e.target.value)); setTelDuplicado(false); }}
                    onBlur={e => checarTelefone(e.target.value)}
                    placeholder="(00) 90000-0000"
                    style={{ ...inp, borderColor: telDuplicado ? '#dc2626' : undefined }} />
                  {telDuplicado && (
                    <div style={{ marginTop: 6, fontSize: 12, color: '#dc2626', fontWeight: 600, lineHeight: 1.5 }}>
                      ⚠️ Este telefone já tem cadastro. Você provavelmente já tem conta aqui —{' '}
                      <button type="button" onClick={() => { setModo('login'); setErro(''); }}
                        style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, fontSize: 12, cursor: 'pointer', padding: 0 }}>
                        entrar
                      </button>{' '}ou{' '}
                      <button type="button" onClick={() => { setModo('recuperar'); setErro(''); }}
                        style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, fontSize: 12, cursor: 'pointer', padding: 0 }}>
                        recuperar a senha
                      </button>. Se não for você, use outro número.
                    </div>
                  )}
                </div>
              </div>
              <div>
                <label style={lbl}>Cidade * (filtra imóveis da sua região e é a base dos seus alertas)</label>
                <input value={form.endereco} onChange={e => up('endereco', e.target.value)}
                  placeholder="Comece a digitar a cidade…" style={inp} required
                  list="cidades-datalist" autoComplete="off" />
                <datalist id="cidades-datalist">
                  {sugestoesCidade.map(c => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div>
                <label style={lbl}>Senha *</label>
                <div style={{ position: 'relative' }}>
                  <input type={showSenha ? 'text' : 'password'} value={form.senha} onChange={e => up('senha', e.target.value)}
                    placeholder="••••••••" required style={{ ...inp, paddingRight: 44 }} />
                  <button type="button" onClick={() => setShowSenha(p => !p)}
                    style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 0 }}>
                    {showSenha ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                {/* REQUISITOS AO VIVO, como já existe no Checkout. Até 12/08 a regra só aparecia
                    (a) miúda, entre parênteses no rótulo, e (b) como ERRO depois do submit, com os
                    quatro requisitos numa frase só — sem dizer qual estava faltando.
                    Custo medido no Cliente 360: um visitante às 15h13 tentou criar conta CINCO
                    vezes, tomou a mesma mensagem nas cinco, tentou o Google, voltou, tentou de
                    novo e foi embora sem conta. Tráfego pago entrando pela porta da frente e
                    esbarrando na fechadura. */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, margin: '7px 2px 0' }}>
                  {requisitosSenha(form.senha).map(rr => (
                    <div key={rr.txt} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: rr.ok ? '#059669' : '#94a3b8', fontWeight: rr.ok ? 600 : 400 }}>
                      <span style={{ fontSize: 12, width: 12, display: 'inline-block' }}>{rr.ok ? '✓' : '○'}</span> {rr.txt}
                    </div>
                  ))}
                </div>
              </div>
              <label style={{ display: 'flex', gap: 9, alignItems: 'flex-start', fontSize: 12, color: '#475569', lineHeight: 1.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={aceite} onChange={e => setAceite(e.target.checked)}
                  style={{ marginTop: 2, width: 16, height: 16, flexShrink: 0, cursor: 'pointer', accentColor: '#0D63DB' }} />
                <span>
                  Li e aceito os <a href="#/termos" target="_blank" style={{ color: '#0D63DB', fontWeight: 700 }}>Termos de Uso</a> e a <a href="#/privacidade" target="_blank" style={{ color: '#0D63DB', fontWeight: 700 }}>Política de Privacidade</a>, e autorizo o tratamento dos meus dados conforme a LGPD.
                </span>
              </label>
              {turnstileConfigurado && (
                <TurnstileWidget
                  resetKey={turnstileTentativa}
                  onVerify={setCaptchaToken}
                  onExpire={() => setCaptchaToken(null)}
                />
              )}
              {/* Aviso CPF já cadastrado */}
              {cpfChecking && <div style={{ fontSize: 12, color: '#94a3b8', textAlign: 'center' }}>Verificando CPF…</div>}

              {/* CPF com conta + produto é benefício da assinatura + já tem acesso → bloqueia */}
              {cpfCheck?.temConta && cpfCheck.temAcesso && cpfCheck.ehBeneficio && (
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '14px 16px' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#dc2626', marginBottom: 6 }}>
                    🚫 Este conteúdo já está incluído na sua assinatura.
                  </div>
                  <div style={{ fontSize: 12, color: '#7f1d1d', marginBottom: 12, lineHeight: 1.5 }}>
                    Você não precisa comprar novamente. Entre na sua conta para acessar.
                  </div>
                  <button type="button"
                    onClick={() => {
                      if (produtoParam) {
                        const [t, pid] = produtoParam.split(':');
                        sessionStorage.setItem('tsn_redirect_produto', `/${t === 'curso' ? 'membros/curso' : t === 'ebook' ? 'membros/ebook' : 'checkout?plano'}/${pid}`);
                      }
                      setModo('login'); setErro('');
                    }}
                    style={{ width: '100%', padding: '10px', background: '#dc2626', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                    Entrar e acessar o conteúdo →
                  </button>
                </div>
              )}

              {/* CPF com conta + produto pago avulso + já comprou → bloqueia */}
              {cpfCheck?.temConta && cpfCheck.temAcesso && !cpfCheck.ehBeneficio && (
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '14px 16px' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#dc2626', marginBottom: 6 }}>
                    🚫 Você já adquiriu este produto.
                  </div>
                  <div style={{ fontSize: 12, color: '#7f1d1d', marginBottom: 12, lineHeight: 1.5 }}>
                    Entre na sua conta para acessar o conteúdo.
                  </div>
                  <button type="button"
                    onClick={() => {
                      if (produtoParam) {
                        const [t, pid] = produtoParam.split(':');
                        sessionStorage.setItem('tsn_redirect_produto', `/${t === 'curso' ? 'membros/curso' : t === 'ebook' ? 'membros/ebook' : 'checkout?plano'}/${pid}`);
                      }
                      setModo('login'); setErro('');
                    }}
                    style={{ width: '100%', padding: '10px', background: '#dc2626', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                    Entrar e acessar →
                  </button>
                </div>
              )}

              {/* CPF com conta + sem acesso ainda → pode comprar, mas sugere login */}
              {cpfCheck?.temConta && !cpfCheck.temAcesso && (
                <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#92400e', marginBottom: 6 }}>
                    ⚠️ Este CPF já tem uma conta BidPro Brasil.
                  </div>
                  <div style={{ fontSize: 12, color: '#78350f', marginBottom: 10 }}>
                    {cpfCheck.ehBeneficio
                      ? 'Entre na sua conta e faça upgrade do plano para acessar este conteúdo.'
                      : (produtoParam || planoEscolhido)
                        ? 'Entre na sua conta para concluir a compra e vincular o produto ao seu acesso.'
                        : 'Se essa conta é sua, entre por ela. Para criar uma conta nova, o CPF é opcional — deixe o campo em branco para continuar.'}
                  </div>
                  <button type="button"
                    onClick={() => {
                      if (produtoParam) {
                        const [t, pid] = produtoParam.split(':');
                        sessionStorage.setItem('tsn_redirect_produto', `/${t === 'curso' ? 'membros/curso' : t === 'ebook' ? 'membros/ebook' : 'checkout?plano'}/${pid}`);
                      }
                      setModo('login'); setErro('');
                    }}
                    style={{ width: '100%', padding: '9px', background: '#d97706', color: 'white', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                    Fazer login para continuar →
                  </button>
                </div>
              )}
              {erro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#dc2626' }}>{erro}</div>}
              {/* A SENHA ENTRA NO GATE DO BOTÃO (15/08). Em 12/08 a lista de requisitos ao vivo
                  foi acrescentada porque um visitante tentou criar conta cinco vezes e foi
                  embora sem conta. A lista INFORMA, mas o botão continuou aceitando o clique
                  com senha inválida — e o erro só aparecia depois de enviar. O rastro mostra
                  que não bastou: houve nova tentativa recusada em 13/08 e outra em 15/08,
                  DEPOIS da correção, de pessoas diferentes. Agora o clique não acontece
                  enquanto a senha não cumpre a regra, e a lista logo acima diz exatamente o
                  que falta — informar e impedir são coisas diferentes. */}
              <button type="submit" disabled={cadastroBloqueado}
                style={{ width: '100%', padding: '12px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: cadastroBloqueado ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: cadastroBloqueado ? 0.6 : 1 }}>
                {loading
                  ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Criando conta...</>
                  : planoEscolhido ? 'Criar conta e ir para pagamento →' : 'Criar conta grátis'
                }
              </button>
            </form>
            {/* Só no ambiente FRÁGIL (in-app browser): aí o Google fica embaixo e o e-mail/senha
                é o caminho primário. No ambiente normal o botão já está no TOPO (acima do form). */}
            {ambienteFragilGoogle && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '16px 0 4px' }}>
                  <div style={{ flex: 1, height: 1, background: '#e2e8f0' }}/>
                  <span style={{ fontSize: 12, color: '#94a3b8', whiteSpace: 'nowrap' }}>ou cadastre-se com</span>
                  <div style={{ flex: 1, height: 1, background: '#e2e8f0' }}/>
                </div>
                <div style={{ margin: '4px 0 10px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 8, padding: '9px 12px', fontSize: 11.5, color: '#9a3412', lineHeight: 1.5 }}>
                  ⚠️ Neste app instalado (ou navegador de outro app) o Google pode falhar na <b>verificação em duas etapas</b>. Prefira o cadastro por <b>e-mail e senha</b> acima — ou abra <b>www.bidprobrasil.com.br</b> no Safari/Chrome.
                </div>
                <button type="button" onClick={handleGoogle} disabled={googleLoading}
                  style={{ width: '100%', padding: '11px', border: '1px solid #e2e8f0', borderRadius: 10, background: 'white', color: '#374151', fontWeight: 600, fontSize: 14, cursor: googleLoading ? 'not-allowed' : 'pointer', opacity: googleLoading ? 0.6 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                  <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.2l6.8-6.8C35.7 2.4 30.2 0 24 0 14.7 0 6.8 5.5 3 13.5l7.9 6.1C12.8 13.6 17.9 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17z"/><path fill="#FBBC05" d="M10.9 28.4A14.4 14.4 0 0 1 9.5 24c0-1.5.3-3 .8-4.4L2.4 13.5A23.9 23.9 0 0 0 0 24c0 3.8.9 7.4 2.4 10.5l8.5-6.1z"/><path fill="#34A853" d="M24 48c6.2 0 11.4-2 15.2-5.5l-7.5-5.8c-2 1.4-4.6 2.2-7.7 2.2-6.1 0-11.2-4.1-13.1-9.6l-7.9 6.1C6.8 42.5 14.7 48 24 48z"/></svg>
                  {googleLoading ? 'Conectando…' : 'Cadastrar com Google'}
                </button>
              </>
            )}
            <div style={{ marginTop: 16, textAlign: 'center' }}>
              <span style={{ fontSize: 13, color: '#64748b' }}>Já tem conta? </span>
              <button onClick={() => { setModo('login'); setErro(''); }}
                style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                Fazer login
              </button>
            </div>
          </>
        )}
        {/* Recuperar senha */}
        {modo === 'recuperar' && (
          <>
            <h2 style={{ margin: '0 0 4px', fontWeight: 900, fontSize: 22, color: '#111111' }}>Recuperar senha</h2>
            <p style={{ margin: '0 0 24px', color: '#64748b', fontSize: 14, lineHeight: 1.6 }}>
              Informe seu email e enviaremos um link para você criar uma nova senha.
            </p>
            <form onSubmit={handleRecuperarSenha} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <label style={lbl}>Email cadastrado</label>
                <input
                  type="email"
                  value={emailRecuperar}
                  onChange={e => setEmailRecuperar(e.target.value)}
                  placeholder="seu@email.com"
                  required
                  style={inp}
                  autoFocus
                />
              </div>
              {erro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#dc2626' }}>{erro}</div>}
              {turnstileConfigurado && (
                <TurnstileWidget
                  resetKey={turnstileTentativa}
                  onVerify={setCaptchaToken}
                  onExpire={() => setCaptchaToken(null)}
                />
              )}
              <button type="submit" disabled={loading || (turnstileConfigurado && !captchaToken)}
                style={{ width: '100%', padding: '12px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: (loading || (turnstileConfigurado && !captchaToken)) ? 0.7 : 1 }}>
                {loading ? <><Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} /> Enviando...</> : 'Enviar link de recuperação'}
              </button>
            </form>
            <div style={{ marginTop: 16, textAlign: 'center' }}>
              <button onClick={() => { setModo('login'); setErro(''); }}
                style={{ background: 'none', border: 'none', color: '#64748b', fontSize: 13, cursor: 'pointer' }}>
                ← Voltar para o login
              </button>
            </div>
          </>
        )}

        {/* Recuperar senha, sucesso */}
        {modo === 'recuperar_sucesso' && (
          <div style={{ textAlign: 'center', padding: '20px 0' }}>
            <CheckCircle2 size={48} color="#10b981" style={{ margin: '0 auto 16px' }} />
            <h2 style={{ margin: '0 0 8px', fontWeight: 900, color: '#111111' }}>Email enviado!</h2>
            <p style={{ color: '#64748b', fontSize: 14, lineHeight: 1.6, marginBottom: 8 }}>
              Se o email <strong>{emailRecuperar}</strong> estiver cadastrado, você receberá um link para redefinir sua senha em instantes.
            </p>
            <p style={{ color: '#94a3b8', fontSize: 12, lineHeight: 1.6, marginBottom: 24 }}>
              Verifique também a caixa de spam. O link expira em 1 hora.
            </p>
            <button onClick={() => { setModo('login'); setErro(''); setEmailRecuperar(''); }}
              style={{ width: '100%', padding: '12px', background: '#0D63DB', color: 'white', border: 'none', borderRadius: 10, fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
              Voltar para o login
            </button>
          </div>
        )}

        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    </div>
  );
}
