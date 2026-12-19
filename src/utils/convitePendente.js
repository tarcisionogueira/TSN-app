// CONVITE PENDENTE (equipe e cliente) — armazenamento com JANELA, igual ao `?ref=`.
//
// Por que existe (07/08): os dois tokens de convite viviam em `sessionStorage`, que NÃO
// sobrevive ao link de confirmação de e-mail — ele abre numa ABA NOVA (ou em outro
// aparelho, quando a pessoa lê o e-mail no celular). O resgate roda no `SIGNED_IN` do
// AuthContext, que nessa aba encontrava `null`: `usar_convite_equipe` nunca era chamado, o
// convidado entrava como EXPLORADOR e nada na tela explicava o porquê. Pior, o convite
// continuava `ativo`/`usado_em is null` no painel, então nem rastro sobrava para o admin.
//
// Esta é exatamente a lição que `src/utils/ref.js` já documenta ("dezenas de indicados
// ficaram sem parceiro") e que nunca foi propagada para os convites. Mesmo remédio:
// localStorage + carimbo de tempo + janela de validade.
//
// JANELA de 30 dias: acompanha `convites_equipe.expira_em` (validade obrigatória) com folga.
// O uso único e a expiração REAIS continuam sendo garantidos no RPC — aqui é só o
// transporte entre a aba do cadastro e a aba do e-mail.
export const JANELA_DIAS = 30;
const JANELA_MS = JANELA_DIAS * 24 * 60 * 60 * 1000;

export const CHAVE_EQUIPE = 'tsn_convite_equipe';
export const CHAVE_CLIENTE = 'tsn_convite_codigo';
// Convite de leiloeiro-para-leiloeiro (10/09) — mesma doença, mesmo remédio: o link de
// confirmação de e-mail abre noutra aba/aparelho, então o código precisa sobreviver até o
// primeiro SIGNED_IN. Resgatado por `resgatar_convite_leiloeiro` (ver AuthContext).
export const CHAVE_LEILOEIRO = 'tsn_convite_leiloeiro';
// PLANO ESCOLHIDO antes do cadastro (item 7 de docs/BUGS_ABERTOS_2026-08-07.md). Mesma
// doença dos convites: a tela promete "após o login você será direcionado para o pagamento",
// mas o link de confirmação abre em OUTRA aba/aparelho e o sessionStorage vem vazio — a
// pessoa cai na home como explorador e a intenção de compra evapora no caminho mais comum
// do funil. Guardado aqui pela mesma janela.
export const CHAVE_PLANO = 'tsn_plano_pendente';
// DESTINO pedido antes do cadastro por e-mail (`?next=` ou página de produto) — 24/10. Mesma doença:
// /planos?plano=assessorado mandava para /login?next=..., e quem confirmava o e-mail caía na Home.
export const CHAVE_DESTINO = 'tsn_destino_pendente';
// CPF DIGITADO NO CONVITE DE EQUIPE (04/12, #561). `/api/cpf-set` exige sessão, e com confirmação
// de e-mail o signUp não devolve sessão — o CPF digitado era descartado e pedido de novo depois.
// Guardado como `<user_id>:<cpf>` e aplicado no 1º login SÓ se o usuário for o mesmo; apagado assim
// que o servidor grava (ou recusa por CPF inválido). O banco nunca recebe o texto claro (só hash+cifra).
export const CHAVE_CPF = 'tsn_cpf_pendente';
// FOTOS DO KYC DO CONVITE DE EQUIPE (19/12, #430 item 2). `salvar_kyc_equipe` exige sessão (anon não tem EXECUTE), e
// com confirmação de e-mail o signUp não devolve sessão — as 3 fotos eram perdidas e pedidas de novo antes do saque.
// Guardadas como JSON `{uid, token, fotos}` (fotos já comprimidas, ~0,5 MB) e salvas no 1º login ANTES do resgate do
// convite (o RPC só grava em convite ainda ativo). Apagadas no desfecho ou ao expirar a janela.
export const CHAVE_KYC_EQUIPE = 'tsn_kyc_equipe_pendente';

// Guarda o token com carimbo de tempo. NÃO normaliza a caixa: o token de equipe é um
// `crypto.randomUUID()` (minúsculo) e o RPC compara com igualdade sensível a caixa
// (`c.token = p_token`) — qualquer conversão aqui inviabiliza o resgate.
export function salvarConvite(chave, token) {
  if (!chave || !token) return;
  try { localStorage.setItem(chave, JSON.stringify({ token: String(token), ts: Date.now() })); } catch { /* ignore */ }
}

// Lê o token vigente (dentro da janela). Retorna '' se ausente/expirado.
// Compat: aceita o valor ANTIGO (string simples, em localStorage OU sessionStorage) — quem
// estava no meio de um cadastro quando isto subiu não pode perder o convite.
export function lerConvite(chave) {
  if (!chave) return '';
  try {
    const raw = localStorage.getItem(chave) || sessionStorage.getItem(chave);
    if (!raw) return '';
    let token, ts;
    try { const o = JSON.parse(raw); token = o?.token; ts = o?.ts; } catch { token = raw; ts = null; }
    if (!token) return '';
    // Só expira quando HÁ timestamp; valor legado sem ts é aceito (melhor resgatar do que perder).
    if (ts && (Date.now() - Number(ts)) > JANELA_MS) { limparConvite(chave); return ''; }
    return String(token);
  } catch { return ''; }
}

// Remove o token — após resgate com desfecho, ou quando expira.
export function limparConvite(chave) {
  if (!chave) return;
  try { localStorage.removeItem(chave); } catch { /* ignore */ }
  try { sessionStorage.removeItem(chave); } catch { /* ignore */ }
}

// TERMOS ACEITOS NO CONVITE (28/08) — mesma doença, mesmo remédio.
//
// O aceite passou a acontecer NO CONVITE, antes da conta existir (decisão do dono: "o termo
// deve abrir para que visualize o documento e ele aceitar"). Só que o carimbo no banco exige
// sessão, e o link de confirmação de e-mail abre em OUTRA aba/aparelho — exatamente o caminho
// que já tinha comido convite e indicação antes. Sem persistir aqui, a pessoa leria e aceitaria
// o termo, e o banco ficaria sem registro nenhum: o pior desfecho possível para um documento
// cuja única função é ser prova.
//
// Guarda QUAIS termos e em QUE versão, para o AuthContext carimbar no primeiro login.
export const CHAVE_TERMOS = 'tsn_termos_aceitos';

export function salvarTermosAceitos(mapa) {
  if (!mapa || !Object.keys(mapa).length) return;
  try { localStorage.setItem(CHAVE_TERMOS, JSON.stringify({ termos: mapa, ts: Date.now() })); } catch { /* ignore */ }
}

/** @returns {{parceiro?:string, juridico?:string}} — vazio se ausente/expirado. */
export function lerTermosAceitos() {
  try {
    const raw = localStorage.getItem(CHAVE_TERMOS);
    if (!raw) return {};
    const o = JSON.parse(raw);
    if (o?.ts && (Date.now() - Number(o.ts)) > JANELA_MS) { limparTermosAceitos(); return {}; }
    return o?.termos && typeof o.termos === 'object' ? o.termos : {};
  } catch { return {}; }
}

export function limparTermosAceitos() {
  try { localStorage.removeItem(CHAVE_TERMOS); } catch { /* ignore */ }
}
