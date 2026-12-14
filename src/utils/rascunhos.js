// RASCUNHO POR CONVERSA (14/12, arena do Atendimento): o texto digitado e não enviado fica preso à conversa em que foi
// escrito. Antes o campo era um só para todas: o que se escrevia para o Felipe aparecia na conversa seguinte, e um Enter
// mandava para a pessoa errada, sem volta. Guarda só TEXTO no aparelho (localStorage), para sobreviver a recarregar a
// página; anexo (imagem em data-URL, pesado) fica só na memória da aba. Vence em 7 dias; no máximo 60 conversas.
const CHAVE = 'atd_rascunhos_v1';
const VALIDADE_MS = 7 * 24 * 3600 * 1000;
const MAX = 60;

function ler(armazem) {
  try {
    const bruto = armazem?.getItem(CHAVE);
    const obj = bruto ? JSON.parse(bruto) : {};
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
  } catch { return {}; } // padrao-ok: armazenamento local ilegível = sem rascunho salvo, a tela segue
}

function gravar(armazem, obj) {
  try { armazem?.setItem(CHAVE, JSON.stringify(obj)); }
  catch (e) { console.warn('[rascunhos] não consegui guardar no aparelho:', e?.message || e); }
}

const padrao = () => (typeof window !== 'undefined' ? window.localStorage : null);

/** Texto guardado para a conversa `id` ('' se não houver ou se venceu). */
export function lerRascunho(id, armazem = padrao(), agora = Date.now()) {
  if (!id) return '';
  const r = ler(armazem)[id];
  if (!r || typeof r.t !== 'string' || !(agora - (r.em || 0) < VALIDADE_MS)) return '';
  return r.t;
}

/** Guarda (ou apaga, se vazio) o texto da conversa `id`. Limpa os vencidos e corta os mais antigos acima de MAX. */
export function salvarRascunho(id, texto, armazem = padrao(), agora = Date.now()) {
  if (!id) return;
  const obj = ler(armazem);
  if (texto && texto.trim()) obj[id] = { t: String(texto).slice(0, 8000), em: agora };
  else delete obj[id];
  const vivos = Object.entries(obj)
    .filter(([, r]) => r && typeof r.t === 'string' && agora - (r.em || 0) < VALIDADE_MS)
    .sort((a, b) => b[1].em - a[1].em)
    .slice(0, MAX);
  gravar(armazem, Object.fromEntries(vivos));
}
