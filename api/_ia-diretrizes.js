/**
 * DIRETRIZES DA IA — a memória do que a IA do WhatsApp aprendeu (22/12, dono).
 * ═══════════════════════════════════════════════════════════════════════════
 * Uma linha por regra em `ia_diretrizes` (supabase/migrations/ia_diretrizes.sql):
 *  - origem 'dono'       → instrução do dono (pela tela do Admin ou numa sessão do Claude). Nasce ativa, prioridade 1.
 *  - origem 'supervisor' → lição que o whatsapp-sdr-aprendizado-cron tirou das conversas. Nasce PROPOSTA e só entra
 *                          no prompt quando o dono ativa: conversa é texto de terceiros e não vira instrução sozinha.
 * As ativas entram no prompt da IA que conversa e no do supervisor, que as AUDITA nas conversas da semana
 * (`ultima_auditoria`): é isso que diz se a regra pegou ou se precisa ser reescrita.
 *
 * Funções puras aqui; a leitura de rede fica com quem chama (cada um tem o seu `sb`).
 */

export const TEMAS = ['qualificacao', 'pagamento', 'oferta', 'preco', 'imoveis', 'evento', 'tom', 'conversa'];
export const SELECT_ATIVAS = 'ia_diretrizes?status=eq.ativa&canal=in.(whatsapp,todos)&select=id,tema,regra,origem,prioridade,criado_em&order=prioridade.asc,criado_em.desc';

const limpa = (t, n) => String(t || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * Texto para o prompt da IA. As do dono vêm primeiro e valem acima das outras. Se o total passar do teto, as de
 * prioridade mais baixa saem por ÚLTIMO e o texto diz quantas ficaram de fora (corte calado seria a forma nº 9).
 */
export function textoDiretrizes(rows = [], { teto = 10000 } = {}) {
  const ord = [...rows].filter((r) => r?.regra).sort((a, b) => (a.prioridade - b.prioridade) || String(b.criado_em).localeCompare(String(a.criado_em)));
  const dono = []; const resto = []; let usado = 0; let fora = 0;
  for (const r of ord) {
    const linha = `• ${limpa(r.regra, 500)}`;
    if (usado + linha.length > teto) { fora += 1; continue; }
    usado += linha.length;
    (r.origem === 'dono' ? dono : resto).push(linha);
  }
  if (!dono.length && !resto.length) return '';
  return '\n\n## DIRETRIZES APRENDIDAS (siga; as do dono valem acima de qualquer outra regra, menos as de segurança):'
    + (dono.length ? `\nDo dono: ${dono.join(' ')}` : '')
    + (resto.length ? `\nDas conversas anteriores, aprovadas pelo dono: ${resto.join(' ')}` : '')
    + (fora ? `\n(${fora} diretriz(es) de prioridade menor ficaram fora por tamanho.)` : '');
}

/** Lista numerada para o supervisor: ele precisa do id para auditar e para propor substituição. */
export function listaParaSupervisor(rows = []) {
  return rows.map((r) => `[${r.id}] (${r.origem === 'dono' ? 'DONO' : 'lição'}, ${r.tema}) ${limpa(r.regra, 500)}`).join('\n');
}

/**
 * Propostas do supervisor → linhas de `ia_diretrizes` (status 'proposta'). Descarta o que não cabe no schema,
 * repetição literal de regra ativa e substituição de regra do DONO (só o dono muda regra dele).
 */
export function propostasDoSupervisor(sugestoes = [], ativas = [], sugestaoId = null) {
  const porId = new Map(ativas.map((a) => [Number(a.id), a]));
  const jaTem = new Set(ativas.map((a) => limpa(a.regra, 500).toLowerCase()));
  const out = [];
  for (const s of Array.isArray(sugestoes) ? sugestoes : []) {
    const regra = limpa([s?.titulo, s?.acao].filter(Boolean).join(': '), 500);
    if (regra.length < 10 || jaTem.has(regra.toLowerCase())) continue;
    const alvo = porId.get(Number(s?.substitui_id));
    out.push({
      regra, porque: limpa(s?.porque, 600) || null,
      tema: TEMAS.includes(s?.tema) ? s.tema : 'conversa',
      origem: 'supervisor', status: 'proposta', prioridade: 2,
      substitui_id: alvo && alvo.origem !== 'dono' ? alvo.id : null,
      sugestao_id: sugestaoId,
    });
    jaTem.add(regra.toLowerCase());
  }
  return out;
}

/**
 * Auditoria do supervisor → PATCH por diretriz. Só grava o que ele DE FATO avaliou: id fora das ativas ou número
 * ilegível não vira "0 violações" (zero falso seria a regra parecendo cumprida sem ninguém ter olhado — forma nº 4).
 */
export function auditoriasValidas(auditoria = [], ativas = [], conversas = 0, em = new Date().toISOString()) {
  const ids = new Set(ativas.map((a) => Number(a.id)));
  const out = new Map();
  for (const a of Array.isArray(auditoria) ? auditoria : []) {
    const id = Number(a?.id); const v = Number(a?.violadas);
    if (!ids.has(id) || !Number.isInteger(v) || v < 0 || !(conversas > 0)) continue;
    out.set(id, { em, conversas, violadas: Math.min(v, conversas), exemplo: limpa(a?.exemplo, 300) || null });
  }
  return [...out].map(([id, ultima_auditoria]) => ({ id, ultima_auditoria }));
}
