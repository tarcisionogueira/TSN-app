/**
 * CORREÇÃO PENDENTE (29/12, dono): o Fred disse à Juçara que recebeu um comprovante que não existia, e a janela de 24 h já tinha fechado.
 * O texto aprovado fica em `wa_conversas.correcao_pendente` e sai UMA vez, no começo da próxima resposta. `sb` = o acesso ao banco de quem chama.
 */
const onde = (tel) => `wa_conversas?telefone=eq.${encodeURIComponent(tel)}`;

/** Tira a correção da fila e devolve o texto, ou ''. Só quem limpou a coluna envia: webhook e cron juntos não mandam duas vezes. Nunca lança. */
export async function pegarCorrecao(sb, tel) {
  try {
    const [c] = await sb('GET', `${onde(tel)}&correcao_pendente=not.is.null&select=correcao_pendente`) || [];
    const texto = String(c?.correcao_pendente || '').trim();
    if (!texto) return '';
    const meu = await sb('PATCH', `${onde(tel)}&correcao_pendente=not.is.null&select=telefone`, { correcao_pendente: null }, 'return=representation');
    return meu?.length ? texto : '';
  } catch (e) { console.error('[wa-correcao] correção não lida (a resposta sai sem ela e tenta na próxima):', e?.message || e); return ''; }
}

/** Envia com a correção na frente. Volta à fila só quando a Meta DECLAROU que não enviou (#código); em timeout, a mensagem pode ter chegado. */
export async function enviarComCorrecao({ sb, tel, texto, enviar }) {
  const correcao = await pegarCorrecao(sb, tel);
  const inteiro = correcao ? `${correcao}\n\n${texto}` : texto;
  try { return { wamid: await enviar(inteiro), texto: inteiro }; } catch (e) {
    if (correcao && /#\d{3,}/.test(String(e?.message || e))) {
      await sb('PATCH', `${onde(tel)}&correcao_pendente=is.null`, { correcao_pendente: correcao }, 'return=minimal')
        .catch((er) => console.error('[wa-correcao] correção não voltou para a fila:', er?.message || er));
    } else if (correcao) console.error('[wa-correcao] envio incerto; a correção não será repetida:', String(tel).slice(-4));
    throw e;
  }
}
