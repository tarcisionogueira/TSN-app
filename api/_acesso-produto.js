/**
 * _acesso-produto.js — e-mail "seu acesso está liberado" da compra de produto (13/12, dono).
 *
 * Até aqui ninguém recebia e-mail ao comprar curso/ebook: quem comprava estava logado e via o acesso na tela.
 * Com o checkout rápido (api/_checkout-rapido.js) a pessoa paga SEM senha, então o e-mail é a porta de entrada.
 * O botão aponta para /api/acesso-compra com um selo HMAC da compra — e só NO CLIQUE gera o link de senha
 * (o link de recuperação do Supabase vence em horas; o e-mail pode ser aberto dias depois).
 */
import crypto from 'crypto';
import { enviarEmail } from './_email.js';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const H = { apikey: SVC, Authorization: `Bearer ${SVC}` };
const APP_URL = process.env.APP_URL || 'https://www.bidprobrasil.com.br';
const segredo = () => process.env.EMAIL_CODIGO_SECRET || SVC || '';

export const seloCompra = (compraId) => crypto.createHmac('sha256', segredo()).update(`acesso|${compraId}`).digest('base64url').slice(0, 32);
export function seloValido(compraId, selo) {
  const a = Buffer.from(seloCompra(compraId)); const b = Buffer.from(String(selo || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export const destinoDoProduto = (tipo, id) => (tipo === 'ebook' ? `/membros/ebook/${id}` : `/membros/curso/${id}`);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Nunca lança: o pagamento já foi confirmado, o e-mail é complemento (a falha fica no log). */
export async function enviarAcessoProduto({ compraId, email }) {
  try {
    const rc = await fetch(`${SB}/rest/v1/compras_produtos?id=eq.${compraId}&select=user_id,produto_tipo,produto_id`, { headers: H });
    if (!rc.ok) throw new Error(`compra HTTP ${rc.status}`);
    const [c] = await rc.json();
    if (!c) throw new Error('compra não encontrada');
    const tabela = c.produto_tipo === 'ebook' ? 'ebooks_admin' : 'cursos_admin';
    const [rp, rf] = await Promise.all([
      fetch(`${SB}/rest/v1/${tabela}?id=eq.${c.produto_id}&select=titulo`, { headers: H }),
      fetch(`${SB}/rest/v1/perfis?id=eq.${c.user_id}&select=nome,senha_pendente`, { headers: H }),
    ]);
    if (!rp.ok || !rf.ok) throw new Error(`leitura HTTP ${rp.status}/${rf.status}`);
    const [prod] = await rp.json(); const [perfil] = await rf.json();
    let destino = email;
    if (!destino) {
      const ru = await fetch(`${SB}/auth/v1/admin/users/${c.user_id}`, { headers: H });
      destino = ru.ok ? (await ru.json())?.email : null;
    }
    if (!destino) throw new Error('sem e-mail do comprador');
    const titulo = prod?.titulo || 'seu conteúdo';
    const primeiro = String(perfil?.nome || '').trim().split(/\s+/)[0] || 'tudo bem';
    const semSenha = perfil?.senha_pendente === true;
    const link = `${APP_URL}/api/acesso-compra?c=${compraId}&s=${seloCompra(compraId)}`;
    const botao = semSenha ? 'Criar minha senha e acessar' : 'Acessar agora';
    const passo = semSenha
      ? 'No primeiro acesso você cria a sua senha. Depois é só entrar com este e-mail e a senha que escolheu.'
      : 'Entre com este e-mail e a sua senha de sempre.';
    const r = await enviarEmail({
      to: destino,
      subject: `Seu acesso a ${titulo} está liberado`,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0f172a">
        <p style="font-size:15px">Olá, ${esc(primeiro)}!</p>
        <p style="font-size:14px;line-height:1.7">Recebemos o seu pagamento. O acesso a <strong>${esc(titulo)}</strong> já está liberado.</p>
        <p style="font-size:14px;line-height:1.7">${esc(passo)}</p>
        <p style="margin:24px 0"><a href="${link}" style="background:#0D63DB;color:#fff;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:10px;display:inline-block">${esc(botao)}</a></p>
        <p style="font-size:14px;line-height:1.7">Bons estudos!</p>
        <p style="font-size:14px;line-height:1.7">Tarcísio Nogueira<br>BidPro Brasil</p>
      </div>`,
      text: `Olá, ${primeiro}!\n\nRecebemos o seu pagamento. O acesso a ${titulo} já está liberado.\n\n${passo}\n\n${botao}: ${link}\n\nBons estudos!\n\nTarcísio Nogueira\nBidPro Brasil`,
      meta: { userId: c.user_id, tipo: 'acesso_produto' },
      idempotencyKey: `acesso-produto-${compraId}`,
    });
    if (r && r.ok === false) console.error('[acesso-produto] e-mail não saiu', compraId, r.error || r.motivo || '');
  } catch (e) {
    console.error('[acesso-produto] e-mail de acesso:', compraId, e?.message || e);
  }
}
