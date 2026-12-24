/**
 * PAGOU E NÃO CONSEGUE ACESSAR (24/12, dono): a equipe é avisada SEMPRE, sem depender de a IA pôr [[ESCALAR]] na resposta — em dois
 * ensaios ela pediu um print e ninguém soube. A IA continua ajudando: este aviso não pausa a conversa.
 */
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
const RE_PAGOU = /(?<!\b(?:nao|nunca|nem|ainda nao|se eu) )\b(paguei|pagamos|comprei|compramos|assinei|(fiz|efetuei|realizei) (o |um |a )?(pagamento|pix|compra|assinatura)|(pagamento|compra|pix|assinatura)( ja)?( foi| esta)? (aprovad|confirmad|feit|efetuad|realizad)[oa]|(ja )?(debitou|descontou|cobraram|cobrou))\b/;
const RE_SEM_ACESSO = /\b(nao|nem) (\S+ ){0,3}(consigo|consegui|consegue|conseguindo|da pra|da para) (\S+ ){0,2}(acess|entr|abr|log|assist|ver\b)|\bnao (\S+ ){0,2}(liber|cheg|receb|aparec|abre|abriu|entra\b|acess)|\b(sem|perdi( o)?|cade( o)?( meu)?) acesso|\bacesso (\S+ ){0,2}(bloquead|negad|expirad)|\bsenha (\S+ ){0,3}(nao|invalid|errad|incorret)/;
const JANELA = 6;   // últimas falas da pessoa: quem diz "paguei" numa mensagem conta o resto na seguinte

const casa = (falas, pagante) => {
  const t = falas.map(norm);
  return t.some((x) => RE_SEM_ACESSO.test(x)) && (pagante || t.some((x) => RE_PAGOU.test(x)));
};

/**
 * Puro. `falas` = todas as falas da pessoa, em ordem; `novas` = quantas do fim chegaram agora. Devolve null, 'novo' (primeira vez que o
 * relato se completa) ou 'repetido' (já estava completo antes destas falas).
 */
export function pagoSemAcesso(falas = [], { novas = 1, pagante = false } = {}) {
  const ult = falas.slice(-Math.max(JANELA, novas));
  const agora = ult.slice(-novas);
  if (!agora.some((f) => RE_SEM_ACESSO.test(norm(f)) || RE_PAGOU.test(norm(f))) || !casa(ult, pagante)) return null;
  return casa(ult.slice(0, -novas), pagante) ? 'repetido' : 'novo';
}

const esc = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Avisa atendente + administradores no celular (a cada relato; a mesma etiqueta troca o aviso anterior) e por e-mail no primeiro relato,
 * ou sempre que o celular não recebeu. Nunca lança: a resposta à pessoa não pode depender do aviso.
 */
export async function avisarPagoSemAcesso({ situacao, sb, avisarNoCelular, enviarEmail, atendentePadrao, conv, perfil, tel, fala, site }) {
  if (!situacao) return false;
  try {
    const ler = (q) => sb('GET', q).catch((e) => { console.warn('[wa-pago] destinatário ilegível:', e?.message || e); return []; });
    const [chamados, admins] = await Promise.all([
      conv?.chamado_id ? ler(`chamados?id=eq.${conv.chamado_id}&select=atendente_id`) : [], ler('perfis?role=eq.admin&ativo=eq.true&select=id')]);
    const atendente = chamados?.[0]?.atendente_id || (await atendentePadrao().catch((e) => { console.warn('[wa-pago] atendente padrão ilegível:', e?.message || e); return null; }))?.id;
    const nome = String(conv?.nome || perfil?.nome || 'Contato').replace(/[\r\n]+/g, ' ').slice(0, 60);
    const dig = String(tel).replace(/\D/g, '');
    const p = await avisarNoCelular([atendente, ...(admins || []).map((x) => x.id)], {
      title: `🔑 ${nome} pagou e não consegue acessar`, body: String(fala || '').slice(0, 160), url: '/atendimento/#/atendimento', tag: `wa-pago-${conv?.chamado_id || dig}`,
    }).catch((e) => ({ enviados: 0, motivo: e?.message || String(e) }));
    if (p?.enviados && situacao === 'repetido') return true;
    const env = await enviarEmail({
      to: process.env.ADMIN_ALERT_EMAIL || 'tarcisioaraujo@reimob.com.br',
      subject: `WhatsApp: ${nome} pagou e não consegue acessar`,
      html: `<p><b>${esc(nome)}</b> — +${dig}</p><p><b>Última mensagem:</b><br>${esc(fala)}</p>`
        + `<p>${p?.enviados ? '' : `O aviso no app de Atendimento NÃO chegou (${esc(p?.motivo || 'push não entregue')}). `}A IA continua ajudando na conversa. Confira o pagamento e o acesso, e responda pela tela de <a href="${site}/#/atendimento">Atendimento</a>.</p>`,
      meta: { tipo: 'whatsapp_pago_sem_acesso', userId: perfil?.id || null },
    }).catch((e) => ({ ok: false, error: e?.message }));
    if (!env?.ok) console.error('[wa-pago] e-mail não saiu:', env?.error || 'motivo desconhecido');
    return !!(p?.enviados || env?.ok);
  } catch (e) { console.error('[wa-pago] aviso de pago sem acesso falhou:', e?.message || e); return false; }
}
