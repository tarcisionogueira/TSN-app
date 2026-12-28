// Leitor do marcador [[AGENDA: ...]] em arquivo próprio: chat-suporte.js roda no Edge e não pode carregar o _wa-agenda.js (web push, Node).
const plano = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
// 28/12: a IA escreveu "[AGENDA: reservar=...]" com um colchete só; nada foi reservado e o marcador chegou à pessoa.
const RE_MARCADOR = /\[{1,2}\s*(AGENDA|PERFIL|DOSSIE|ACERVO|OFERTA|CONTA|PALESTRA|ESCALAR|BUG|SIM_NAO|COMPRAR_OU_EQUIPE|GRUPO|SALA|REPLAY|ENCERRAR|GUIA)\s*(:[^[\]]*)?\]{1,2}/g;
/** Marcador interno com colchete faltando → [[NOME: ...]], a forma que todos os leitores esperam. Puro. */
export const normalizarMarcadores = (texto) => String(texto || '').replace(RE_MARCADOR, (_, nome, resto) => `[[${nome}${resto || ''}]]`);
/** Última defesa antes do envio: nenhum marcador interno chega à pessoa. Puro. */
export const semMarcadores = (texto) => String(texto || '').replace(RE_MARCADOR, '');
/** Lê [[AGENDA: ...]] → { acao, inicio?, pref? } ou null. Vocabulário fechado: o que fugir dele é 'oferecer'. Puro. */
export function lerPedidoAgenda(texto) {
  const m = /\[\[AGENDA:?\s*([^\]]*)\]\]/i.exec(String(texto || ''));
  if (!m) return null;
  const [bruta, ...resto] = m[1].split('='); const acao = plano(bruta).trim(); const v = resto.join('=').trim();
  if (['confirmar', 'cancelar', 'link'].includes(acao)) return { acao };
  if (['reservar', 'remarcar'].includes(acao)) {
    const d = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2})(?::(\d{2}))?/.exec(v);
    const ms = d ? Date.parse(`${d[1]}T${d[2].padStart(2, '0')}:${d[3] || '00'}:00-03:00`) : NaN;
    return Number.isFinite(ms) ? { acao, inicio: new Date(ms).toISOString() } : { acao: 'oferecer', pref: '' };
  }
  return { acao: 'oferecer', pref: plano(v).trim() };
}
