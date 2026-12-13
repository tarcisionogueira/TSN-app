/**
 * _checkout-rapido.js — compra de produto SEM criar senha e SEM código por e-mail (13/12, dono).
 *
 * Quem chega pelo link de campanha (`?oferta=`) já passou pela página de vendas: a tela só pede nome, e-mail,
 * WhatsApp e CPF, e paga. A conta nasce por trás com senha ALEATÓRIA que ninguém conhece (`senha_pendente`) —
 * a pessoa define a dela pelo link do e-mail de acesso, que só o dono do e-mail recebe. Por isso o código
 * de posse do e-mail (#251) não é exigido aqui: ele existia para impedir conta com e-mail alheio E senha do
 * atacante; sem senha conhecida, quem digitar o e-mail de outro só compra para o outro.
 *
 * Conta que JÁ EXISTE: a compra entra nela (a pessoa segue entrando com a senha de sempre). Exceção: conta com
 * senha própria e sem CPF no cadastro pede login — o CPF digitado iria para o cliente Asaas dela (05/12).
 *
 * Devolve { userId, email, nome, contaNova } ou { status, erro } — quem cobra continua sendo o ramo
 * `criar_cobranca_avulsa` de api/asaas.js, com o mesmo preço, split e rastreamento de sempre.
 */
import { erroNome, normalizarNome } from './_nome.js';
import { erroTelefone, normalizarTelefoneBR } from './_telefone.js';
import { hashCpf, encryptCpf, validarCPF } from './_cpf.js';
import { checkRateLimit } from './_rate-limit.js';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const H = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };

function senhaAleatoria() {
  const b = new Uint8Array(18);
  globalThis.crypto.getRandomValues(b);
  return 'Aa1!' + Buffer.from(b).toString('base64url').slice(0, 20);
}

const corta = (v, n) => (String(v ?? '').trim().slice(0, n) || null);

export async function prepararCheckoutRapido({ body, ip }) {
  const rl = await checkRateLimit(`checkout-rapido:${ip}`, 6, 10 * 60_000);
  if (!rl.ok) return { status: 429, erro: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' };

  const nome = normalizarNome(body.nome);
  const email = String(body.email || '').trim().toLowerCase();
  const cpf = String(body.cpf || '').replace(/\D/g, '');
  const tel = normalizarTelefoneBR(body.telefone);
  { const e = erroNome(nome); if (e) return { status: 400, erro: e }; }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { status: 400, erro: 'Confira o seu e-mail.' };
  if (!tel) return { status: 400, erro: 'Informe o seu WhatsApp com DDD.' };
  { const e = erroTelefone(tel); if (e) return { status: 400, erro: e }; }
  if (!validarCPF(cpf)) return { status: 400, erro: 'CPF inválido.' };
  if (body.aceite !== true) return { status: 400, erro: 'Marque o aceite dos termos para continuar.' };

  // Conta existente? Busca falhou ≠ "não existe": criar por cima daria 409 lá adiante ou duplicaria.
  const busca = await fetch(`${SB}/auth/v1/admin/users?filter=${encodeURIComponent(email)}`, { headers: H });
  if (!busca.ok) { console.error('[checkout-rapido] busca de conta', busca.status); return { status: 503, erro: 'Não consegui conferir o seu e-mail agora. Tente de novo em instantes.' }; }
  const lista = (await busca.json().catch(() => ({})))?.users || [];
  const existente = lista.find((u) => String(u.email || '').toLowerCase() === email);

  if (existente) {
    const r = await fetch(`${SB}/rest/v1/perfis?id=eq.${existente.id}&select=senha_pendente,cpf,cpf_enc`, { headers: H });
    if (!r.ok) { console.error('[checkout-rapido] perfil existente', r.status); return { status: 503, erro: 'Não consegui ler o seu cadastro agora. Tente de novo em instantes.' }; }
    const [p] = await r.json();
    // Conta nascida aqui mesmo (tentativa anterior que parou no meio) não tem senha conhecida: segue.
    const nasceuAqui = existente.user_metadata?.origem === 'checkout_rapido';
    if (!nasceuAqui && !p?.senha_pendente && !p?.cpf && !p?.cpf_enc) return { status: 409, erro: 'entrar_para_pagar' };
    if (nasceuAqui && !p?.senha_pendente) {
      const r2 = await fetch(`${SB}/rest/v1/perfis?id=eq.${existente.id}`, { method: 'PATCH', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ senha_pendente: true }) });
      if (!r2.ok) console.error('[checkout-rapido] senha_pendente não gravada', existente.id, r2.status);
    }
    return { userId: existente.id, email, nome, contaNova: false };
  }

  const ref = corta(body.ref, 60);
  const meta = { nome, whatsapp: tel, role: 'explorador', lgpd_aceito: true, lgpd_data: new Date().toISOString(), origem: 'checkout_rapido', ...(ref ? { ref_codigo: ref } : {}) };
  const c = await fetch(`${SB}/auth/v1/admin/users`, {
    method: 'POST', headers: H,
    body: JSON.stringify({ email, password: senhaAleatoria(), email_confirm: true, user_metadata: meta }),
  });
  const cd = await c.json().catch(() => ({}));
  const userId = cd?.id || cd?.user?.id;
  if (!c.ok || !userId) {
    console.error('[checkout-rapido] conta não criada', c.status, String(cd?.msg || cd?.message || '').slice(0, 200));
    return { status: 502, erro: 'Não consegui criar o seu acesso agora. Tente de novo em instantes.' };
  }

  const a = body.atrib && typeof body.atrib === 'object' ? body.atrib : {};
  const [cpf_hash, cpf_enc] = await Promise.all([hashCpf(cpf), encryptCpf(cpf)]);
  const perfil = {
    id: userId, nome, telefone: tel, cpf_hash, cpf_enc, role: 'explorador', senha_pendente: true,
    lgpd_aceito: true, lgpd_data: meta.lgpd_data,
    mkt_utm_source: corta(a.utm_source, 120), mkt_utm_medium: corta(a.utm_medium, 120), mkt_utm_campaign: corta(a.utm_campaign, 200),
    mkt_utm_content: corta(a.utm_content, 200), mkt_utm_term: corta(a.utm_term, 200), mkt_gclid: corta(a.gclid, 300),
    mkt_fbclid: corta(a.fbclid, 300), mkt_referrer: corta(a.referrer, 120), mkt_landing: corta(a.landing, 300),
    mkt_capturado_em: new Date().toISOString(),
  };
  const gravar = (corpo) => fetch(`${SB}/rest/v1/perfis?on_conflict=id`, {
    method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(corpo),
  });
  let rp = await gravar(perfil);
  // 409 = WhatsApp ou CPF já cadastrados em OUTRA conta (índices únicos). 1º teste do dono (13/12): o CPF dele já
  // estava na conta de admin e a compra parava em "não consegui criar o seu acesso". Grava o resto sem os dois;
  // o CPF segue para a cobrança pelo corpo do pedido (cpfAutenticado cai nele quando o perfil não tem).
  if (rp.status === 409) {
    const { telefone: _t, cpf_hash: _h, cpf_enc: _e, ...semUnicos } = perfil;
    console.warn('[checkout-rapido] WhatsApp/CPF já usados por outra conta — perfil gravado sem eles', userId);
    rp = await gravar(semUnicos);
  }
  // Sem o perfil, a cobrança sairia sem CPF e a conta sem `senha_pendente`: não segue.
  if (!rp.ok) {
    console.error('[checkout-rapido] perfil não gravado', rp.status, (await rp.text().catch(() => '')).slice(0, 200));
    return { status: 502, erro: 'Não consegui criar o seu acesso agora. Tente de novo em instantes.' };
  }
  return { userId, email, nome, contaNova: true };
}

// Aceite do termo com IP do servidor (prova para chargeback), como api/registrar-aceite.js faz para quem está logado.
export async function registrarAceiteRapido({ userId, email, produtoRef, valor, termosVersao, ip, userAgent }) {
  try {
    const r = await fetch(`${SB}/rest/v1/aceites_plano`, {
      method: 'POST', headers: { ...H, Prefer: 'return=minimal' },
      body: JSON.stringify({ user_id: userId, user_email: email, plano_key: produtoRef, valor: valor != null ? Number(valor) : null, ip, user_agent: userAgent || null, termos_versao: corta(termosVersao, 60) }),
    });
    if (!r.ok) console.error('[checkout-rapido] aceite não gravado', r.status, (await r.text().catch(() => '')).slice(0, 200));
  } catch (e) { console.error('[checkout-rapido] aceite não gravado', e?.message || e); }
}
