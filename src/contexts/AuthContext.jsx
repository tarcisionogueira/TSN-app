import React, { createContext, useContext, useEffect, useState } from 'react';
import { supabase, marcarSimulacao } from '../utils/supabase';
import { ativarPushAutomatico } from '../utils/push';
import { salvarRef, lerRef, limparRef } from '../utils/ref';
import { lerMarketing } from '../utils/marketing';
import { anonId, registrarEvento } from '../utils/tracker';
import { identificarPostHog } from '../utils/posthog';
import { salvarConvite, lerConvite, limparConvite, lerTermosAceitos, limparTermosAceitos, CHAVE_EQUIPE, CHAVE_CLIENTE, CHAVE_PLANO, CHAVE_LEILOEIRO, CHAVE_DESTINO, CHAVE_CPF, CHAVE_KYC_EQUIPE } from '../utils/convitePendente';
import { apiCall } from '../utils/apiCall';
import { lerComRenovacao, ehErroDeSessao } from '../lib/sessao-expirada';

const AuthContext = createContext(null);

const IMPERSONATE_KEY  = 'tsn_impersonate';
const SIM_ROLE_KEY     = 'tsn_sim_role';
const LAST_ACTIVITY_KEY = 'tsn_last_activity';
const SESSION_TIMEOUT_MS = 24 * 60 * 60 * 1000; // 24h

// Atualiza o timestamp de atividade a cada interação.
// TRY/CATCH obrigatório (21/08): num Firefox com a cota de storage cheia/bloqueada, este
// setItem lançava QuotaExceededError A CADA interação — 4 rotas de um mesmo usuário em
// erros_cliente num minuto, e a exceção morria no meio de quem chamou. Storage indisponível
// não pode derrubar nada: sem o carimbo, a sessão simplesmente não expira por inatividade.
function updateActivity() {
  try { localStorage.setItem(LAST_ACTIVITY_KEY, Date.now().toString()); } catch { /* storage cheio/bloqueado — segue sem carimbo */ }
}

function isSessionExpired() {
  try {
    const last = localStorage.getItem(LAST_ACTIVITY_KEY);
    if (!last) return false;
    return Date.now() - Number(last) > SESSION_TIMEOUT_MS;
  } catch { return false; } // storage bloqueado (Firefox sem cookies) → nunca expira à força
}

async function fetchPerfil(userId) {
  if (!userId) return { role: 'explorador', ativo: true, inadimplenteDias: 0, cadastroIncompleto: false, planoLegado: false };
  // FALHA DE LEITURA ≠ PERFIL VAZIO (10/08). O postgrest-js **não lança** em não-2xx: devolve
  // `{data:null,error}`. Desestruturando só `data`, um 500/503/401 transitório (timeout de
  // statement, pool esgotado, corrida no refresh do token) caía no MESMO ramo de "perfil não
  // existe" — e o ramo foi escrito para o segundo caso. Resultado: o assinante `clube` que
  // trocava de aba virava `explorador` na UI, com o popup de "Complete seu cadastro" por cima,
  // e o perfil FALSO era gravado no cache. 401/403/406 estão em STATUS_IGNORADOS do relator,
  // então nem rastro em `erros_cliente` sobrava.
  // `maybeSingle` em vez de `single`: com zero linhas devolve `{data:null,error:null}`, o que
  // separa de vez "não tem perfil" (dado) de "não consegui ler" (falha).
  // SESSÃO VENCIDA SE CONSERTA SOZINHA (10/09). O `role` cair para `explorador` quando a
  // leitura falha é fail-closed e está certo — o que estava errado era desistir na primeira
  // tentativa: num PWA aberto há horas o token expira, e o dono ADMIN passava a ver a
  // interface de cliente comum até fechar e reabrir o app. Renova e relê UMA vez; só depois
  // disso o fail-closed vale. A régua mora em src/lib/sessao-expirada.js, a MESMA das outras
  // três telas que reagiam cada uma do seu jeito.
  const { data, error, motivoRenovacao } = await lerComRenovacao(supabase, () => supabase
    .from('perfis')
    .select('role, ativo, inadimplente_desde, cpf_hash, lgpd_aceito, nome, telefone, endereco_cidade, endereco_uf, plano_legado')
    .eq('id', userId)
    .maybeSingle());
  const falhouLeitura = !!error;
  if (falhouLeitura && ehErroDeSessao(error)) {
    // Sem isto, "o app me rebaixou" não deixa rastro nenhum — e foi assim que passou meses.
    try { registrarEvento('sessao_expirada', { alvo: 'perfis', detalhe: `${error.code || 's/cod'} ${String(error.message || '').slice(0, 60)}${motivoRenovacao ? ` | renovacao: ${motivoRenovacao}` : ''}` }); } catch { /* nunca derruba o login */ }
  }

  // Cadastro-base obrigatório: nome, telefone/WhatsApp, cidade E estado, + aceite LGPD.
  // O CPF NÃO entra aqui — só é exigido na hora de PAGAR (checkout) e de SACAR. A cidade
  // é obrigatória porque alimenta o filtro por região e os alertas por e-mail.
  // Falta QUALQUER um → um popup pede para completar (um campo por vez) antes de usar o app.
  const cadastroFalta = !data?.nome || !String(data?.nome).trim()
    || !data?.telefone
    || !data?.endereco_cidade || !data?.endereco_uf
    || !data?.lgpd_aceito;

  let inadimplenteDias = 0;
  if (data?.inadimplente_desde) {
    const desde = new Date(data.inadimplente_desde);
    inadimplenteDias = Math.floor((Date.now() - desde.getTime()) / 86400000);
  }

  // Após 5 dias sem pagar, persiste o downgrade para explorador.
  // Roles operacionais (admin, analista, advogado, consultor) nunca são downgradeados.
  const ROLES_OPERACIONAIS = ['admin', 'analista', 'advogado', 'consultor'];
  if (inadimplenteDias > 5 && data?.role && data.role !== 'explorador' && !ROLES_OPERACIONAIS.includes(data.role)) {
    // 19/08: o resultado era descartado — se a RLS barrasse a escrita, a UI rebaixava e o
    // banco não, divergência sem rastro. A UI continua rebaixando (a regra dos 5 dias vale
    // de qualquer forma na sessão), mas a falha da persistência fica registrada.
    const { error: errDown } = await supabase.from('perfis').update({
      role_anterior: data.role,
      role: 'explorador',
    }).eq('id', userId);
    if (errDown) console.error('[auth] downgrade por inadimplência não persistiu:', errDown.message);
    return { role: 'explorador', ativo: data?.ativo !== false, inadimplenteDias, cadastroIncompleto: cadastroFalta, planoLegado: false, falhouLeitura };
  }

  // Normaliza o sufixo _anual: a modalidade anual é forma de PAGAMENTO, não um
  // papel distinto. O role efetivo é sempre o base (top2/assessorado/clube), para
  // que todas as listas de permissão funcionem sem precisar duplicar cada '_anual'.
  const roleFinal = (data?.role || 'explorador').replace(/_anual$/, '');
  const ehCliente = !ROLES_OPERACIONAIS.includes(roleFinal);
  return {
    // Sem perfil carregado → menor privilégio (explorador), nunca um role usável por engano
    role: roleFinal,
    ativo: data?.ativo !== false,
    inadimplenteDias,
    // Cliente sem nome/telefone/CPF/cidade/UF/LGPD precisa completar antes de usar o app.
    // Numa FALHA de leitura, nunca: trancar o app atrás de um popup por causa de um 500
    // transitório é o oposto do que o popup existe para fazer. O `role` segue fail-closed
    // (menor privilégio) porque permissão errada a MAIS é pior; já o popup só atrapalha.
    cadastroIncompleto: ehCliente && cadastroFalta && !falhouLeitura,
    nome: data?.nome || '',
    // Grandfather de cota (assinantes antigos mantêm 15+15+5). Só o flag; a cota real
    // vem de limite_ia_efetivo no banco — aqui é só para o espelho de UI não bloquear antes.
    planoLegado: !!data?.plano_legado,
    falhouLeitura,
  };
}

// Cache é para acelerar a PRÓXIMA abertura com o último perfil CONHECIDO. Gravar o resultado
// de uma leitura que falhou envenena exatamente isso: a próxima abertura hidrataria com o
// perfil rebaixado antes de revalidar. Uma linha, e ela é o que impede o erro de durar mais
// que o segundo em que aconteceu.
function podeCachear(p) { return !!p && !p.falhouLeitura; }

function loadImpersonate() {
  try { return JSON.parse(sessionStorage.getItem(IMPERSONATE_KEY) || 'null'); }
  catch { return null; }
}

// Cache do perfil (role/nome/etc.) em localStorage → na volta do usuário, a tela aparece
// INSTANTÂNEA com o último perfil conhecido enquanto o valor fresco é revalidado em 2º plano
// (stale-while-revalidate). Antes, o app ficava em tela branca esperando a query do perfil.
const PERFIL_CACHE_KEY = 'tsn_perfil_cache';
function loadPerfilCache(uid) {
  try { const c = JSON.parse(localStorage.getItem(PERFIL_CACHE_KEY) || 'null'); return (c && c.uid === uid) ? c.p : null; }
  catch { return null; }
}
function savePerfilCache(uid, p) {
  if (!uid) return;
  try { localStorage.setItem(PERFIL_CACHE_KEY, JSON.stringify({ uid, p })); } catch { /* ok */ }
}

// 04/12 — VERIFICAÇÃO EM DUAS ETAPAS (2FA) QUE NÃO PROTEGIA NADA. O signInWithPassword já grava uma
// sessão aal1; o onAuthStateChange entregava esse usuário ao app e todo PrivateRoute abria ANTES de o
// código ser digitado (bastava trocar a URL na tela do código). Quem tem fator verificado só vira
// usuário do app com a sessão em aal2. Lido do JWT de forma síncrona: o callback do onAuthStateChange
// roda sob o lock do auth e não pode chamar funções async do supabase (ver comentário abaixo).
// Falha ao ler o JWT de quem TEM fator verificado = bloqueia (fail closed); sem fator, segue normal.
function sessaoUtil(session) {
  const u = session?.user ?? null;
  if (!u) return null;
  const temFator = (u.factors || []).some((f) => f?.status === 'verified');
  if (!temFator) return u;
  try {
    const b64 = String(session.access_token || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    return claims?.aal === 'aal2' ? u : null;
  } catch (e) {
    console.warn('[auth] não li o nível da sessão de quem tem 2FA; segue bloqueado até o código', e?.message);
    return null;
  }
}
// 14/12 (#651): há sessão, mas ela ainda espera o código do 2FA. Quem entra pelo GOOGLE volta do OAuth sem passar
// pelo handleLogin (o único que pedia o código) e ficava no app como visitante, sem saber por quê. O App leva essa
// pessoa à tela do código (/login?mfa=1).
function esperaCodigo(session) {
  return !!session?.user && !sessaoUtil(session);
}

export function AuthProvider({ children }) {
  const [user, setUser]             = useState(null);
  const [role, setRole]             = useState('explorador');
  const [ativo, setAtivo]           = useState(true);
  const [inadimplenteDias, setInad] = useState(0);
  const [cadastroIncompleto, setCadastroIncompleto] = useState(false);
  const [nome, setNome]             = useState(''); // nome do usuário (p/ cabeçalho de relatórios)
  const [planoLegado, setPlanoLegado] = useState(false); // assinante antigo (cota 15+15+5)
  const [loading, setLoading]       = useState(true);
  const [mfaPendente, setMfaPendente] = useState(false);
  // #430 item 4 (19/12): de quem é o perfil (role) já aplicado. No SIGNED_IN o usuário chega antes do papel, e a rota
  // que exige papel avaliava o 'explorador' inicial e mandava para "/" com replace — o next= do login se perdia.
  const [perfilUid, setPerfilUid] = useState(null);
  // PostHog (13/10): só identifica quando o perfil terminou de carregar — antes disso o papel é o
  // padrão 'explorador' e a sessão da equipe seria gravada. Sem usuário = visitante anônimo.
  useEffect(() => { if (!loading) identificarPostHog(user?.id || null, user ? role : null); }, [loading, user?.id, role]);
  // Modo suporte: admin/analista visualizando a conta de um cliente
  const [impersonate, setImpersonate] = useState(loadImpersonate);
  // Simulação de role: admin testa a UI como outro tipo de usuário
  // try/catch no INICIALIZADOR (21/08): com cookies/site-data bloqueados o Firefox lança
  // SecurityError já no getItem — sem a guarda, o AuthProvider morria na montagem e o app
  // inteiro virava tela branca para esse navegador.
  const [roleSimulado, setRoleSimulado] = useState(() => { try { const r = sessionStorage.getItem(SIM_ROLE_KEY) || null; marcarSimulacao(r); return r; } catch { return null; } });

  useEffect(() => {
    // Captura GLOBAL da indicação do parceiro (?ref=), venha ANTES ou DEPOIS do # (HashRouter).
    // Antes cada página capturava por conta própria e a Landing/início NÃO capturava — então o
    // link GERAL do parceiro (que aponta p/ o início, para o visitante navegar e assinar) perdia
    // a indicação. Aqui persiste 1x, cedo, para QUALQUER ponto de entrada; o bloco SIGNED_IN
    // abaixo consome via vincular_upline no cadastro. O código é FIXO do parceiro → o MESMO link
    // vincula quantas pessoas clicarem (todas atribuídas a quem indicou).
    try {
      const pegaRef = (qs) => { try { return new URLSearchParams(qs).get('ref'); } catch { return null; } };
      const h = window.location.hash || '';
      const iq = h.indexOf('?');
      const ref = pegaRef(window.location.search) || (iq >= 0 ? pegaRef(h.slice(iq)) : null);
      if (ref) salvarRef(ref); // localStorage + janela de 30 dias (sobrevive a fechar a aba)
    } catch { /* ignore */ }
    // Verificar expiração de 24h na carga inicial
    const aplicarPerfil = (p, uid) => {
      setRole(p.role); setAtivo(p.ativo); setInad(p.inadimplenteDias); setPerfilUid(uid ?? null);
      setCadastroIncompleto(p.cadastroIncompleto ?? false); setNome(p.nome || '');
      setPlanoLegado(p.planoLegado ?? false);
    };
    // Link de recuperação de senha abre uma sessão de RECOVERY. Não aplicar a expiração de
    // 24h nesse contexto — senão o signOut derrubava a sessão de recovery e o RedefinirSenha
    // mostrava "link inválido/expirado" (atingindo justamente quem não acessava há tempos).
    const ehRecovery = typeof window !== 'undefined' && (
      /type=recovery/.test(window.location.href) || /redefinir-senha|recuperar|reset/i.test(window.location.hash)
    );
    // VIGIA DO CARREGAMENTO (22/10, dono no celular: app parado no círculo da tela inicial com a internet OK).
    // `getSession()` renova o token pela rede quando ele venceu, e nem a renovação nem o fetch têm prazo: com o
    // 5G oscilando (ou o lock do auth preso depois de o app voltar do segundo plano), a promessa não resolve e
    // `loading` fica `true` para sempre — sem erro nenhum, então nada chegava a erros_cliente. Em 8 s: libera a
    // tela com a sessão GRAVADA neste aparelho + perfil em cache (o que o app já usaria se a rede respondesse),
    // e registra o travamento para medir. Quando a rede responder, o fluxo normal abaixo corrige o estado.
    let resolvido = false;
    const vigia = setTimeout(() => {
      if (resolvido) return;
      let uGravado = null;
      try {
        const k = Object.keys(localStorage).find((x) => /^sb-.*-auth-token$/.test(x));
        // Pelo MESMO crivo do 2FA (14/12, #651): antes a sessão gravada em aal1 virava usuário do app aqui, e quem
        // tem 2FA passava sem o código sempre que a rede demorasse 8 s.
        uGravado = k ? sessaoUtil(JSON.parse(localStorage.getItem(k) || 'null')) : null;
      } catch { /* storage bloqueado: segue como visitante */ }
      const cachedV = uGravado?.id ? loadPerfilCache(uGravado.id) : null;
      if (uGravado && cachedV && !isSessionExpired()) { setUser(uGravado); aplicarPerfil(cachedV, uGravado.id); }
      setLoading(false);
      import('../utils/reportarErro.js')
        .then((m) => m?.reportarErroCliente?.({ msg: `auth: sessão não respondeu em 8s (${uGravado ? (cachedV ? 'liberado com cache' : 'sessão gravada sem cache') : 'sem sessão gravada'})` }))
        .catch(() => {});
    }, 8000);
    // O vigia só se desarma quando a tela é LIBERADA (sessão e, no 1º acesso, perfil) — o perfil sem cache
    // também é uma ida à rede que pode não voltar.
    const liberar = () => { resolvido = true; clearTimeout(vigia); setLoading(false); };
    supabase.auth.getSession().then(({ data }) => {
      const u = sessaoUtil(data.session);
      setMfaPendente(esperaCodigo(data.session));
      if (u && isSessionExpired() && !ehRecovery) {
        supabase.auth.signOut();
        try { localStorage.removeItem(LAST_ACTIVITY_KEY); localStorage.removeItem(PERFIL_CACHE_KEY); } catch { /* storage bloqueado */ }
        liberar();
        return;
      }
      if (u) updateActivity();
      setUser(u);
      if (!u) { liberar(); return; }
      // Hidrata do cache NA HORA (se houver) e já libera a UI — sem esperar a rede.
      const cached = loadPerfilCache(u.id);
      if (cached) { aplicarPerfil(cached, u.id); liberar(); }
      // Revalida em 2º plano; só o 1º acesso (sem cache) espera a query.
      fetchPerfil(u.id).then((p) => { aplicarPerfil(p, u.id); if (podeCachear(p)) savePerfilCache(u.id, p); liberar(); })
        .catch(() => { setPerfilUid(u.id); liberar(); });
    }).catch(() => liberar());

    // Atualiza atividade em cliques e teclas
    const onActivity = () => updateActivity();
    window.addEventListener('click', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity, { passive: true });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const u = sessaoUtil(session);
      setUser(u);
      setMfaPendente(esperaCodigo(session));
      // Recuperação de senha conta como atividade → não deixa a expiração de 24h derrubar
      // a sessão de recovery recém-criada pelo link do e-mail.
      if (event === 'PASSWORD_RECOVERY') updateActivity();
      // Limpeza do modo suporte no logout (não usa supabase → pode ser síncrono).
      if (event === 'SIGNED_OUT') {
        try {
          sessionStorage.removeItem(IMPERSONATE_KEY);
          localStorage.removeItem(LAST_ACTIVITY_KEY);
          localStorage.removeItem(PERFIL_CACHE_KEY);
        } catch { /* storage bloqueado — o estado React abaixo limpa o que importa */ }
        setImpersonate(null);
      }
      // IMPORTANTE: NÃO chamar funções async do supabase DENTRO do callback do
      // onAuthStateChange. Ele roda sob o lock interno do auth e a query de perfil
      // vinha com o contexto de sessão ainda não propagado, retornando role='explorador'
      // até o usuário dar refresh (o sistema "não reconhecia o role" no login). Deferindo
      // para FORA do lock (setTimeout 0), a query usa a sessão já estabelecida e o role
      // é reconhecido de primeira, sem precisar recarregar a tela.
      setTimeout(async () => {
        const p = await fetchPerfil(u?.id);
        setRole(p.role);
        setPerfilUid(u?.id ?? null);
        setAtivo(p.ativo);
        setInad(p.inadimplenteDias);
        setCadastroIncompleto(p.cadastroIncompleto ?? false);
      setNome(p.nome || '');
        setPlanoLegado(p.planoLegado ?? false);
        if (u && podeCachear(p)) savePerfilCache(u.id, p);
        // Vincula o cliente ao consultor que o indicou (link de afiliado), inclusive no
        // login Google onde o trigger não recebe o código. Só no sign-in real.
        // MFA_CHALLENGE_VERIFIED (14/12, #651): com 2FA, o SIGNED_IN chega com a sessão ainda em aal1 (u = null) e
        // nada disto rodava — ref, convite de equipe, boas-vindas e o destino pós-Google se perdiam. Vale como SIGNED_IN.
        const entrou = event === 'SIGNED_IN' || event === 'MFA_CHALLENGE_VERIFIED';
        if (u && (entrou || event === 'INITIAL_SESSION')) {
          // Log de uso — prova de acesso para proteção contra chargeback
          if (entrou) {
            // O try/catch NÃO pega a rejeição do import() dinâmico: em chunk stale
            // pós-deploy o módulo vem undefined e o destructure quebrava (erro-cliente
            // "Cannot destructure property 'logUso' of 'undefined'" na /analise).
            // Optional chaining + .catch tornam o log de acesso à prova de falha.
            import('../utils/logUso').then(m => m?.logUso?.(u.id, 'login')).catch(() => {});
            // Boas-vindas UNIVERSAL: dispara 1x por conta (idempotente no servidor por
            // perfis.boas_vindas_em). Só no SIGNED_IN (login novo, inclui o 1º acesso após
            // qualquer cadastro: grátis, pago, normal, Google, convite) — não no
            // INITIAL_SESSION (reabertura). Best-effort, não bloqueia o login.
            fetch('/api/boas-vindas', { method: 'POST', headers: { Authorization: `Bearer ${session?.access_token || ''}` } }).catch(() => {});
          }
          // Push automático (só 1x por navegador).
          try { ativarPushAutomatico(() => session); } catch (_) {}
          // Coleta client-side (IP residencial do STAFF) — dispara no LOGIN, independente da
          // ROTA. Antes só rodava num useEffect do MainLayout, que NÃO monta em /admin (onde o
          // staff trabalha) → nunca disparava. Aqui roda em SIGNED_IN (login novo) e
          // INITIAL_SESSION (reabertura do app/PWA com sessão). Só staff; o gate 2x/semana +
          // a trava de sessão em coletaCliente cuidam da frequência. import() dinâmico p/ não
          // rodar para cliente comum nem inflar o chunk principal.
          if (['admin', 'analista', 'advogado'].includes(p.role)) {
            import('../utils/coletaCliente').then(m => m?.dispararColetaClienteStaff?.()).catch(() => {});
            // Coleta OPORTUNISTA das fontes PAGAS (SOLEON/GESTAO/RJ/PECINI, Bright Data): dispara o
            // scraper na NUVEM ao abrir o app, mas o servidor só dispara se já passou o espaçamento
            // (~20h, gate atômico) — quem acessa todo dia mantém as pagas frescas sem PC ligado e
            // sem gastar BD a cada abertura. Rede de 7 dias = cron semanal dessas fontes na CI.
            fetch('/api/coleta-oportunista', { method: 'POST', headers: { Authorization: `Bearer ${session?.access_token || ''}` } }).catch(() => {});
          }
          const ref = lerRef(); // localStorage c/ janela de 30 dias (+ compat sessionStorage antigo)
          let refPendente = false; // ref existe mas ainda NÃO foi resolvido (erro transitório)
          if (ref) {
            // vincular_upline: QUALQUER usuário pode ser o indicador (antes só consultor);
            // aceita o id do link (?ref=<id>) ou um código de indicação. Grava indicado_por.
            // (No cadastro por e-mail o trigger handle_new_user JÁ vinculou server-side via
            // ref_codigo na metadata; este RPC é o caminho do OAuth/Google — onde o trigger
            // não recebe o ?ref= — e um reforço idempotente.)
            // SÓ limpa o ref quando houve resposta DEFINITIVA (true=vinculou, false=código
            // inválido ou já tinha upline). Em ERRO de rede/propagação NÃO limpa — deixa
            // re-tentar num próximo SIGNED_IN/INITIAL_SESSION (antes, um erro transitório
            // apagava o ref e o owner-default abaixo "roubava" a indicação do parceiro).
            let vinc = null;
            try {
              const { data, error } = await supabase.rpc('vincular_upline', { p_ref: ref });
              vinc = error ? null : data; // erro (rede/RLS) → null: não limpa, re-tenta depois
            } catch (_) { vinc = null; }
            if (vinc === true || vinc === false) limparRef(); else refPendente = true;
          }
          // Sem link de parceiro → upline PADRÃO é o dono (pedido do dono: "todos que entraram e
          // não são pelo link dos parceiros são para o meu usuário"). Idempotente — só preenche se
          // indicado_por ainda for NULL, então nunca sobrepõe a indicação de parceiro gravada acima.
          // NÃO roda quando há um ref PENDENTE (upline não resolvido por erro transitório): senão o
          // dono "roubaria" o slot e o retry do parceiro já não teria como sobrepor.
          if (!refPendente) { try { await supabase.rpc('vincular_owner_default'); } catch (_) {} }
          // ATRIBUIÇÃO de marketing (gclid/fbclid/utm) capturada na chegada → grava 1x (first-touch)
          // para casar a captação com a origem paga (Google Ads / Meta).
          // ATRIBUIÇÃO — TRÊS CONSERTOS DE 30/08, e o do meio é o que mais doía.
          // (a) `if (mkt)` PULAVA a chamada quando o localStorage não tinha nada (aba anônima,
          //     storage bloqueado, cadastro em navegador diferente do da chegada). Agora o
          //     `anon_id` vai junto e o SERVIDOR busca a origem em `visita_origem`, que é o
          //     caminho saudável: 1.735 visitas em 30 dias, 968 com gclid e 463 com gbraid,
          //     contra 17 de 53 cadastros com origem. A atribuição deixa de depender do
          //     caminho mais fraco dos dois.
          // (b) `supabase.rpc()` devolve `{data, error}` e NÃO LANÇA em não-2xx (forma #2 do
          //     CLAUDE.md): o try/catch aqui nunca viu uma recusa de RLS nem um 400. Somado ao
          //     `catch (_) {}`, uma falha de atribuição era literalmente invisível — e
          //     atribuição perdida não dá erro em lugar nenhum, só some do relatório.
          // (c) O retorno agora diz o que foi gravado, então dá para separar "não veio de
          //     anúncio" de "não consegui registrar".
          try {
            const mkt = lerMarketing();
            const { data: rMkt, error: eMkt } = await supabase.rpc('registrar_marketing', { p: mkt || null, p_anon_id: anonId() });
            if (eMkt) console.warn('[atribuicao] nao registrada:', eMkt.message || eMkt);
            else if (rMkt && rMkt.ok === false) console.warn('[atribuicao] recusada:', rMkt.motivo);
          } catch (e) { console.warn('[atribuicao] excecao:', e?.message || e); }
          // Conversão OFFLINE de Cadastro ao Google Ads — complementa o gtag do navegador
          // (trackCadastro), mesmo princípio do CAPI pro Meta. Idempotente no servidor
          // (api/marketing-confirmar-cadastro.js).
          // 18/09: rodava só no SIGNED_IN — mas `registrar_marketing` (acima) roda em
          // SIGNED_IN **e** INITIAL_SESSION, e é no clique do link de confirmação de e-mail
          // (que carrega a sessão como INITIAL_SESSION, não SIGNED_IN) que o gclid acaba de
          // ser persistido. Resultado real, banco em 18/09: **0 de 54 cadastros com gclid
          // desde sempre** tinham `mkt_cadastro_ads_enviado=true` — a rota nunca disparava
          // para quem tinha origem paga pra reportar, só para quem não tinha (e aí ela
          // mesma pula o envio por falta de gclid). Zero conversão de Cadastro chegou ao
          // Google Ads por este caminho, em nenhuma data. Rota já é idempotente no servidor
          // (`mkt_cadastro_ads_enviado=is.false` no WHERE), então chamar também no
          // INITIAL_SESSION é seguro — só reenviaria à toa quem já foi marcado.
          if (entrou || event === 'INITIAL_SESSION') {
            fetch('/api/marketing-confirmar-cadastro', { method: 'POST', headers: { Authorization: `Bearer ${session?.access_token || ''}` } }).catch(() => {});
          }
          // INDICAÇÃO DE CLIENTE — o mesmo tratamento que o convite de EQUIPE ganhou em 05/08
          // (bloco logo abaixo) e que este nunca recebeu (31/08).
          //
          // Estava assim: `try { await supabase.rpc('usar_convite', …) } catch (_) {}` seguido de
          // `limparConvite()` INCONDICIONAL. Dois defeitos somados:
          //   • `supabase.rpc` devolve `{data, error}` e NÃO LANÇA em não-2xx (forma #2), então o
          //     `catch` nunca disparava e o `error` nunca era lido;
          //   • o código do convite era APAGADO de qualquer jeito. Rede fora do ar, RPC
          //     indisponível, RLS — a indicação sumia sem rastro e sem segunda chance, e o
          //     parceiro que trouxe o cliente simplesmente não recebia.
          //
          // `usar_convite` devolve BOOLEANO: `true` vinculou; `false` é recusa DEFINITIVA
          // (código inexistente/inativo, ou auto-indicação). Os dois são desfecho — descartam o
          // código. Só `error` é transitório, e aí o código FICA para a próxima sessão tentar.
          const convite = lerConvite(CHAVE_CLIENTE);
          if (convite) {
            try {
              const { data: rConv, error: eConv } = await supabase.rpc('usar_convite', { p_codigo: convite });
              if (!eConv) limparConvite(CHAVE_CLIENTE);   // vinculou (true) ou recusa definitiva (false)
              else console.warn('[convite] resgate adiado (código preservado):', eConv.message || eConv);
              if (!eConv && rConv === false) console.warn('[convite] código recusado:', convite);
            } catch (e) { console.warn('[convite] resgate adiado (exceção):', e?.message || e); }
          }
          // CONVITE DE EQUIPE — o token só é descartado quando o resgate teve DESFECHO
          // (05/08). Antes o removeItem era incondicional: falha de rede, RPC fora do ar ou
          // qualquer exceção apagava o token e o convite sumia sem rastro — a pessoa entrava
          // como explorador e nada indicava o porquê. Agora: sucesso OU recusa definitiva
          // (inválido/expirado/já usado) descartam; falha TRANSITÓRIA preserva o token para
          // a próxima sessão tentar de novo. Uso único e validade são garantidos no RPC.
          // FOTOS DO KYC do convite (#430 item 2, 19/12) — ANTES do resgate: `salvar_kyc_equipe` só grava em convite
          // ainda ativo, e `usar_convite_equipe` o desativa. Só o dono da conta aplica; recusa (false) é definitiva.
          try {
            const kycRaw = lerConvite(CHAVE_KYC_EQUIPE);
            if (kycRaw) {
              let kyc = null;
              try { kyc = JSON.parse(kycRaw); } catch { kyc = null; }
              if (!kyc?.token || !kyc?.fotos || kyc.uid !== u.id) limparConvite(CHAVE_KYC_EQUIPE);
              else {
                const { data: rK, error: eK } = await supabase.rpc('salvar_kyc_equipe', { p_token: kyc.token, p_fotos: kyc.fotos });
                if (!eK) limparConvite(CHAVE_KYC_EQUIPE);
                if (eK || rK !== true) console.warn('[convite-equipe] KYC pendente não salvo:', eK?.message || 'convite sem gravação disponível');
              }
            }
          } catch (e) { console.warn('[convite-equipe] KYC adiado:', e?.message || e); }
          const conviteEq = lerConvite(CHAVE_EQUIPE);
          if (conviteEq) {
            try {
              const { data: rEq, error: eEq } = await supabase.rpc('usar_convite_equipe', { p_token: conviteEq, p_user_id: u.id });
              const definitivo = rEq?.ok === true || (rEq?.ok === false && !/não autorizado/i.test(String(rEq?.erro || '')));
              if (!eEq && definitivo) limparConvite(CHAVE_EQUIPE);
              if (rEq?.ok === false) console.warn('[convite-equipe] não resgatado:', rEq?.erro);
            } catch (e) { console.warn('[convite-equipe] resgate adiado:', e?.message || e); }
          }
          // CONVITE DE LEILOEIRO-PARA-LEILOEIRO (10/09). Mesma disciplina do convite de
          // equipe: só descarta o código em desfecho DEFINITIVO (sucesso, ou recusa que não
          // seja "não autorizado" — essa é a única que pode ser a sessão ainda não ter
          // propagado, e vale re-tentar). `sem_cota`/`codigo_inexistente`/`papel_existente`
          // são definitivos — re-tentar não muda o resultado, e manter o código preso
          // significaria tentar de novo para sempre sem nunca conseguir.
          const conviteLeil = lerConvite(CHAVE_LEILOEIRO);
          if (conviteLeil) {
            try {
              const { data: rLeil, error: eLeil } = await supabase.rpc('resgatar_convite_leiloeiro', { p_ref_codigo: conviteLeil, p_user_id: u.id });
              const definitivoLeil = rLeil?.ok === true || (rLeil?.ok === false && rLeil?.motivo !== undefined && !/não autorizado/i.test(String(rLeil?.erro || '')));
              if (!eLeil && definitivoLeil) limparConvite(CHAVE_LEILOEIRO);
              if (rLeil?.ok === false) console.warn('[convite-leiloeiro] não resgatado:', rLeil?.erro, rLeil?.motivo);
            } catch (e) { console.warn('[convite-leiloeiro] resgate adiado:', e?.message || e); }
          }
          // TERMOS ACEITOS NO CONVITE — carimbo no banco (28/08). A pessoa leu e aceitou antes
          // de a conta existir; aqui, na primeira sessão, o aceite vira registro. Roda DEPOIS
          // do resgate do convite de propósito: as RPCs exigem o papel já elevado (advogado
          // para o jurídico), e invertendo a ordem o carimbo do jurídico voltaria NULL na
          // estreia — aceite lido, aceite perdido.
          try {
            const termos = lerTermosAceitos();
            const pend = Object.entries(termos).filter(([, v]) => !!v);
            if (pend.length) {
              const feitos = [];
              for (const [qual, versao] of pend) {
                const rpc = qual === 'juridico' ? 'aceitar_termo_juridico' : qual === 'parceiro' ? 'aceitar_parceria' : null;
                if (!rpc) { feitos.push(qual); continue; }   // chave desconhecida não fica presa para sempre
                const { data, error } = await supabase.rpc(rpc, { p_versao: versao });
                // `data` NULO = a RPC recusou (papel ainda não elevado, por exemplo). NÃO
                // limpar nesse caso: a próxima sessão tenta de novo. Tratar recusa como
                // sucesso apagaria a prova de um aceite que existiu.
                if (!error && data) feitos.push(qual);
                else console.warn(`[termo:${qual}] carimbo adiado:`, error?.message || 'RPC devolveu vazio');
              }
              if (feitos.length === pend.length) limparTermosAceitos();
            }
          } catch (e) { console.warn('[termos] carimbo adiado:', e?.message || e); }
          // CPF DO CONVITE DE EQUIPE (04/12, #561) — ver CHAVE_CPF. Só o dono da conta aplica;
          // falha transitória mantém para a próxima sessão, 400 (CPF inválido) descarta.
          try {
            const cpfPend = lerConvite(CHAVE_CPF);
            const [uidCpf, cpfDig] = cpfPend ? cpfPend.split(':') : [];
            if (cpfPend && uidCpf !== u.id) limparConvite(CHAVE_CPF);
            else if (cpfDig) {
              const rc = await apiCall('/api/cpf-set', { method: 'POST', body: JSON.stringify({ cpf: cpfDig }) });
              if (rc.ok || rc.status === 400) limparConvite(CHAVE_CPF);
              if (!rc.ok) console.warn('[cpf-convite] não gravado: HTTP', rc.status);
            }
          } catch (e) { console.warn('[cpf-convite] gravação adiada:', e?.message || e); }
          // Redirect pós-login social (Google) ao destino preservado antes do OAuth.
          let oauthDest = null;   // usado também no resgate do plano abaixo (só resgata sem redirect pendente)
          try {
            oauthDest = sessionStorage.getItem('tsn_oauth_redirect');
            if (oauthDest) {
              sessionStorage.removeItem('tsn_oauth_redirect');
              if (window.location.hash.replace(/^#/, '') !== oauthDest) window.location.hash = oauthDest;
            }
          } catch { /* storage bloqueado — sem redirect preservado, fica na rota atual */ }
          // PLANO ESCOLHIDO ANTES DO CADASTRO — resgatado aqui (10/08). `CHAVE_PLANO` era
          // GRAVADA em três lugares (Login, Checkout) e LIDA só dentro do Login.jsx, no
          // `handleLogin`/`handleGoogle`. Só que o caminho mais comum não passa por nenhum dos
          // dois: quem escolhe plano pago se cadastra, abre o e-mail (em geral no celular, outra
          // aba), clica em confirmar, e o Supabase estabelece a sessão por `detectSessionInUrl`
          // — que dispara ESTE bloco e joga a pessoa em `${origin}/`. Ela chegava na Home como
          // explorador, sem nenhuma menção ao plano, depois de a tela ter prometido "após o
          // login você será direcionado para o pagamento". A intenção de compra evaporava no
          // ponto final do funil. O resgate vive junto dos outros (convite de cliente, de
          // equipe, ref, marketing) porque é o único ponto por onde TODOS os logins passam.
          // Roda depois do oauthDest para não competir com ele, e o `limparConvite` garante
          // que aconteça no máximo uma vez.
          const planoPend = lerConvite(CHAVE_PLANO);
          // #430 item 5 (19/12): perfil ILEGÍVEL (500/rede) devolve role 'explorador' — decidir por ele mandava ao checkout
          // pagar de novo quem já estava no plano, e apagava o pedido. Sem leitura, o plano pendente espera o próximo login.
          if (planoPend && !oauthDest && !p.falhouLeitura) {
            limparConvite(CHAVE_PLANO);
            // Já está no plano que pediu (webhook chegou antes, ou pagou por outro caminho):
            // não manda para o checkout cobrar de novo.
            const roleBase = String(p.role || '').replace(/_anual$/, '');
            if (roleBase !== String(planoPend).replace(/_anual$/, '') && !/^\/?checkout/.test(window.location.hash.replace(/^#/, ''))) {
              // 25/10: se o Login guardou o checkout INTEIRO do mesmo plano (com ciclo=anual), é ele que vale —
              // remontar `/checkout?plano=X` aqui era o ponto onde o anual escolhido virava mensal.
              const destCk = lerConvite(CHAVE_DESTINO);
              let planoDoDest = null;
              try { planoDoDest = /^\/checkout\?/.test(destCk || '') ? new URLSearchParams(destCk.split('?')[1]).get('plano') : null; } catch { planoDoDest = null; /* destino ilegível = usa o plano */ }
              window.location.hash = planoDoDest === planoPend ? destCk : `/checkout?plano=${encodeURIComponent(planoPend)}`;
            }
          }
          // DESTINO pedido antes do cadastro por e-mail (24/10). Só resgata quem chegou na raiz
          // (o link de confirmação abre `${origin}/`) e só caminho interno — nunca outro domínio.
          const destPend = lerConvite(CHAVE_DESTINO);
          if (destPend) {
            limparConvite(CHAVE_DESTINO);
            const atual = window.location.hash.replace(/^#/, '');
            if (!oauthDest && !planoPend && /^\/(?!\/)/.test(destPend) && (atual === '' || atual === '/')) window.location.hash = destPend;
          }
          // 25/10 (arena — passo 11): o localStorage acima só existe no navegador do CADASTRO. Quem confirma o e-mail
          // em outro aparelho chega aqui com ele vazio — e caía na Home como explorador. O Login.jsx manda o mesmo
          // destino no user_metadata (`pos_cadastro_destino`/`pos_cadastro_plano`) e no link (`?destino=`). Vale uma
          // vez por aparelho, só em conta de até 3 dias, só caminho interno, só se a pessoa chegou na raiz, e não
          // manda ao checkout quem já está no plano pedido (webhook chegou antes).
          try {
            // Aparelho que já tinha o destino local (ou já o usou): o metadata não repete o redirecionamento depois.
            if (oauthDest || planoPend || destPend) { try { localStorage.setItem(`tsn_pos_cadastro_usado_${u.id}`, '1'); } catch { /* idem */ } }
            if (!oauthDest && !planoPend && !destPend) {
              const md = u.user_metadata || {};
              let destUrl = '';
              try { destUrl = new URLSearchParams(window.location.search).get('destino') || ''; } catch { destUrl = ''; }
              const destMeta = destUrl || String(md.pos_cadastro_destino || '')
                || (md.pos_cadastro_plano ? `/checkout?plano=${encodeURIComponent(md.pos_cadastro_plano)}` : '');
              const criadoMs = Date.parse(u.created_at || '');
              const recente = Number.isFinite(criadoMs) && Date.now() - criadoMs < 3 * 86400000;
              const marca = `tsn_pos_cadastro_usado_${u.id}`;
              const jaUsado = (() => { try { return !!localStorage.getItem(marca); } catch { return false; } })();
              const atual = window.location.hash.replace(/^#/, '');
              const planoMeta = String(md.pos_cadastro_plano || '').replace(/_anual$/, '');
              const jaNoPlano = !!planoMeta && /^\/checkout/.test(destMeta) && String(p.role || '').replace(/_anual$/, '') === planoMeta;
              if (destMeta && recente && !jaUsado && !jaNoPlano && !p.falhouLeitura && /^\/(?!\/)/.test(destMeta) && (atual === '' || atual === '/')) {
                try { localStorage.setItem(marca, '1'); } catch { /* sem marca: a janela de 3 dias limita a repetição */ }
                window.location.hash = destMeta;
              }
              if (destUrl) { try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`); } catch { /* URL fica com ?destino — inofensivo */ } }
            }
          } catch (e) { console.warn('[pos-cadastro] destino não resgatado:', e?.message || e); }
          updateActivity();
        }
      }, 0);
    });

    // Reavalia o perfil (role/inadimplência/cadastro) quando a aba volta ao foco.
    // Antes mantínhamos 1 conexão Realtime por usuário (supabase.channel por uid),
    // o que estoura o teto de 200 conexões simultâneas do plano Free em escala.
    // O refetch no foco entrega o mesmo efeito (mudanças do webhook refletem ao
    // voltar à aba) sem custo de conexão persistente.
    const refetchPerfil = async () => {
      const { data } = await supabase.auth.getSession();
      const uid = data.session?.user?.id;
      if (!uid) return;
      const p = await fetchPerfil(uid);
      setRole(p.role);
      setAtivo(p.ativo);
      setInad(p.inadimplenteDias);
      setCadastroIncompleto(p.cadastroIncompleto ?? false);
      setNome(p.nome || '');
      setPlanoLegado(p.planoLegado ?? false);
      if (podeCachear(p)) savePerfilCache(uid, p);
    };
    const onVisible = () => { if (document.visibilityState === 'visible') refetchPerfil(); };
    window.addEventListener('focus', refetchPerfil);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      clearTimeout(vigia);
      subscription.unsubscribe();
      window.removeEventListener('focus', refetchPerfil);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('click', onActivity);
      window.removeEventListener('keydown', onActivity);
    };
  }, []);

  // Reavaliação manual do perfil (usado logo após um pagamento: o role já foi
  // ativado no servidor de forma síncrona, mas o contexto ainda tem o valor antigo
  // até um foco/reload — chamar isto libera o acesso na hora, sem re-login).
  // Devolve o perfil recém-lido além de atualizar o contexto: quem precisa DECIDIR na hora
  // (ex.: o Checkout, que só pode comemorar o pagamento depois de ver o plano ativo no
  // servidor) não consegue ler o `role` do contexto no mesmo tick — o state ainda é o antigo.
  const refreshPerfil = async () => {
    const { data } = await supabase.auth.getSession();
    const uid = data.session?.user?.id;
    if (!uid) return null;
    const p = await fetchPerfil(uid);
    setRole(p.role);
    setAtivo(p.ativo);
    setInad(p.inadimplenteDias);
    setCadastroIncompleto(p.cadastroIncompleto ?? false);
    setNome(p.nome || '');
    setPlanoLegado(p.planoLegado ?? false);
    return p;
  };

  // Inicia o modo suporte. Os dados continuam protegidos por RLS: admin/analista
  // só conseguem ler o que as policies de equipe permitem.
  const iniciarSuporte = (alvo) => {
    try { sessionStorage.setItem(IMPERSONATE_KEY, JSON.stringify(alvo)); } catch { /* sem persistência entre reloads; o modo ainda funciona nesta aba */ }
    setImpersonate(alvo);
  };
  const encerrarSuporte = () => {
    try { sessionStorage.removeItem(IMPERSONATE_KEY); } catch { /* idem */ }
    setImpersonate(null);
  };

  // Ao ENTRAR na simulação, cai na TELA INICIAL; ao SAIR, volta ao painel de onde se veio
  // (pedido do dono, 15/08: "parar na tela inicial independente do nível de usuário").
  // Sem isto o admin ficava onde estava — em `/admin`, de onde a própria troca de papel o
  // expulsa —, e a simulação começava por um redirecionamento em vez de pela home.
  // `location.hash` porque o AuthProvider ENVOLVE o HashRouter: aqui não há `useNavigate`.
  const simularRole = (r) => {
    // A flag EM MEMÓRIA é marcada ANTES (e independente) do sessionStorage: é ela que faz a
    // trava de escrita da simulação (supabase.js) funcionar mesmo com storage bloqueado/cheio.
    marcarSimulacao(r || null);
    try { if (r) sessionStorage.setItem(SIM_ROLE_KEY, r); else sessionStorage.removeItem(SIM_ROLE_KEY); } catch { /* sem persistência: a flag de memória cobre */ }
    if (r) { setRoleSimulado(r); window.location.hash = '#/'; }
    else   { setRoleSimulado(null); window.location.hash = '#/admin'; }
  };

  // SIMULAÇÃO MOSTRA UMA CONTA RECÉM-CRIADA (15/08, pedido do dono: "vendo exatamente a tela
  // como se fosse aquele nível de usuário, como sendo recém criada a conta").
  //
  // Trocar o PAPEL não bastava. Na simulação de papel o usuário continua sendo o admin — e o
  // acervo lê identidade em dois lugares, com a mesma divisão que havia entre `role` e
  // `effectiveRole`: **151 leituras por `user.id` cru contra 57 por `effectiveUserId`**. Ou
  // seja, simular "explorador" ainda desenhava os CASOS, as ANÁLISES, a REDE e os CONTRATOS do
  // admin — a tela do explorador preenchida com a vida de outra pessoa, que é o oposto de
  // "conta nova".
  //
  // Mexer nos 20 arquivos teria a vida curta de sempre: o 21º nasceria lendo `user.id`. Então a
  // troca acontece na IDENTIDADE, num ponto só — durante a simulação, `user` passa a apontar
  // para uma conta que NÃO EXISTE. Toda consulta, crua ou efetiva, volta vazia, e vazio é
  // exatamente o estado de quem acabou de se cadastrar. Não é um mock: é o banco respondendo a
  // verdade sobre um id sem linhas.
  //
  // ⚠️ LIMITE QUE PRECISA FICAR CLARO: isto vale para o que a tela LÊ do banco. Chamada de API
  // viaja com o token REAL do admin, então um fluxo que grave pelo servidor age como admin, não
  // como o papel simulado. Por isso o banner diz "só visualização" — e por isso a saudação
  // proativa do chat já é bloqueada em simulação (ver ChatSuporte.jsx). Escrever direto no
  // banco, por sua vez, falha fechado: a RLS compara com `auth.uid()`, que nunca será este id.
  const SIM_USER_ID = '00000000-0000-0000-0000-000000000000';
  const usuarioVisivel = (roleSimulado && user)
    ? { ...user, id: SIM_USER_ID, email: `simulacao+${roleSimulado}@bidprobrasil.com.br` }
    : user;

  // Identidade/role efetivos: simulação > suporte > real
  const effectiveUserId = impersonate?.id || usuarioVisivel?.id || null;
  const effectiveRole   = (((role === 'admin' && roleSimulado) ? roleSimulado : (impersonate?.role || role)) || 'explorador').replace(/_anual$/, '');
  const podeImpersonar  = role === 'admin' || role === 'analista';

  // `role` EXPOSTO = o EFETIVO. Corrigido em 15/08, achado do dono: "coloquei para simular o
  // acesso de um explorador, mas ainda assim há vícios na exibição".
  //
  // A simulação só existia em `effectiveRole` — e o acervo estava dividido ao meio:
  // **29 componentes liam `role` (o real) contra 12 que liam `effectiveRole`**. Ou seja, no
  // modo simulação a maioria das telas continuava desenhando para o ADMIN, e as poucas
  // corrigidas desenhavam para o explorador. O resultado não era nem uma coisa nem outra: era
  // uma tela que não existe para usuário nenhum — inútil justamente para o fim de validar.
  //
  // Corrigir 29 arquivos um a um teria a mesma vida curta: o 30º componente nasceria lendo
  // `role`, como os 29 nasceram, e o vício voltaria. A regra passa a ser a segura por padrão:
  // **`role` é o que a pessoa VÊ**; quem precisa do papel de verdade pede `roleReal`, e a
  // exceção fica explícita no código de quem a usa (hoje: `podeImpersonar` e o controle de
  // simulação). `isAdmin` acompanha `role` — simular explorador tem de esconder o que é de
  // admin, senão a simulação não simula nada.
  //
  // A saída NÃO depende disto: o botão "Voltar ao Admin" vive no banner do Header, que é
  // desenhado a partir de `roleSimulado`, fora desta troca. Sem isso, simular explorador
  // trancaria o admin fora do /admin sem porta de volta.
  const roleVisivel = effectiveRole;

  return (
    <AuthContext.Provider value={{
      user: usuarioVisivel, userReal: user, perfilUid, mfaPendente, role: roleVisivel, roleReal: role, nome, ativo, inadimplenteDias, loading, cadastroIncompleto, setCadastroIncompleto, planoLegado,
      isAdmin: roleVisivel === 'admin',
      isLoggedIn: !!user,
      impersonate, iniciarSuporte, encerrarSuporte, podeImpersonar,
      effectiveUserId, effectiveRole,
      roleSimulado, simularRole, refreshPerfil,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
