// Resiliência para a API do Claude (SPOF nº1: um provedor, uma chave, zero retry).
// Mesma semântica do fetch — devolve o Response — mas re-tenta em 429/500/502/503/529
// e erros de rede, com backoff exponencial + jitter, honrando Retry-After. Ponto
// único para toda chamada Claude do backend: troque `fetch(URL_CLAUDE, opts)` por
// `anthropicFetch(opts)`.
import { geminiFetch } from './_gemini.js';
import { medirClaude, registrarUso } from './_uso.js';
import { registrarAlerta } from './_alertas.js';

export const URL_CLAUDE = 'https://api.anthropic.com/v1/messages';
const RETRYABLE = new Set([429, 500, 502, 503, 529]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Falha do PROVEDOR (não do pedido): chave inválida/revogada (401/403), sem crédito (402, ou 400
// "credit balance is too low" — é assim que o Anthropic avisa saldo zerado), modelo retirado (404).
// Re-tentar não adianta; trocar de IA sim.
const FALHA_PROVEDOR = new Set([401, 402, 403, 404]);
async function provedorParou(res) {
  if (FALHA_PROVEDOR.has(res.status)) return true;
  if (res.status !== 400) return false;
  const corpo = await res.clone().text().catch(() => '');
  return /credit balance|billing|quota/i.test(corpo);
}

/** Mesma chave da checagem no health-check: quando o Claude volta, ela fecha o alerta. */
export const NOME_CHECK_CLAUDE = 'Claude — API';
let ultimoAvisoClaude = 0; // por instância; a central segura a repetição
/** O Claude recusou por saldo ou chave: avisa o dono na hora (26/12). Com a reserva respondendo, ninguém saberia. Nunca lança. */
async function avisarClaudeParou(status) {
  if (Date.now() - ultimoAvisoClaude < 30 * 60000) return;
  ultimoAvisoClaude = Date.now();
  await registrarAlerta({
    chave: `health:${NOME_CHECK_CLAUDE}`, origem: 'claude', nivel: 'critico', titulo: 'O Claude parou de responder',
    detalhe: `HTTP ${status}, em geral crédito zerado. O Gemini assume só se tiver crédito. Confira o saldo no Console do Claude.`,
    link: 'https://platform.claude.com/spending/billing',
  }).catch((e) => console.error('[ia] alerta do Claude não registrado:', e?.message || e));
}

// TEMPO DA RESERVA = o que SOBRA do orçamento que o chamador deu, nunca além (revisão 30/09). Muitos
// chamadores passam em `timeoutMs` exatamente o tempo até o próprio prazo (documental, mercadológico,
// KYC no Edge com teto de 25 s): dar à reserva um piso fixo por cima disso estourava a função e ela
// morria sem gravar o erro. Orçamento = timeoutMs × tentativas; a reserva usa o restante (teto 60 s)
// e é PULADA com menos de 8 s — falha rápida do provedor (402/401, ~1 s) deixa quase tudo para ela;
// Claude que estourou o tempo não deixa nada, e aí o erro original volta ao chamador como antes.
const RESERVA_MIN_MS = 8000;
async function reservaGemini(options, restanteMs, motivo) {
  if (!(restanteMs >= RESERVA_MIN_MS)) {
    console.warn(`[ia] Claude indisponível (${motivo}) — sem tempo para a reserva (${Math.round(restanteMs || 0)} ms)`);
    return null;
  }
  const fb = await geminiFetch(options, { timeoutMs: Math.min(restanteMs, 60000) });
  if (fb) console.warn(`[ia] Claude indisponível (${motivo}) — respondido pelo Gemini`);
  return fb;
}

export async function anthropicFetch(options, { retries = 3, baseDelay = 800, timeoutMs = 120000, noFallback = false } = {}) {
  // 30/09 (pedido do dono: "se uma IA parar, a outra assume, nos dois sentidos"): a reserva Gemini
  // vale para TODA função, inclusive o núcleo (documental/mercadológico/laudo), que antes era
  // Claude-only porque o conversor descartava os PDFs. Agora api/_gemini.js lê os mesmos anexos e
  // faz a mesma busca na web — e recusa (null) quando não consegue, caso em que volta a resposta
  // do Claude. Os APRENDIZADOS entram no `system`, que vai inteiro para as duas IAs.
  // `noFallback: 'estrito'` é a única exceção (teste A/B, que precisa medir o Claude puro);
  // o antigo `noFallback: true` passou a ser ignorado de propósito.
  const estrito = noFallback === 'estrito';
  const fimOrcamento = Date.now() + timeoutMs * (retries + 1);
  const restante = () => fimOrcamento - Date.now();
  let lastRes; // último Response retornável (falha retryável exaurida)
  for (let tent = 0; tent <= retries; tent++) {
    // Timeout por tentativa: sem ele, uma conexão pendurada trava a chamada para
    // sempre e o retry/fallback nunca acionam. O abort cai no catch → re-tenta.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(URL_CLAUDE, { ...options, signal: options.signal || ctrl.signal });
      if (!RETRYABLE.has(res.status)) {
        if (res.ok) {
          // Resposta em FLUXO (SSE) é medida por quem a lê (gerar-documental): clonar aqui manteria a
          // conexão aberta depois de o chamador cortar a leitura, e a IA seguiria gerando (e cobrando).
          if (!String(res.headers.get('content-type') || '').includes('text/event-stream')) medirClaude(options, res.clone());
          return res;
        } // mede tokens/buscas sem consumir o corpo do caller
        if (!estrito && await provedorParou(res)) {
          console.error(`[ia] Claude HTTP ${res.status} (falha do provedor) — tentando o Gemini`);
          const reserva = await reservaGemini(options, restante(), `HTTP ${res.status}`);
          if (res.status !== 404) await avisarClaudeParou(res.status); // 404 é modelo retirado, não a conta
          return reserva || res;
        }
        return res; // erro do PEDIDO (400 comum, 413…) → devolve direto; a outra IA erraria igual
      }
      if (tent === retries) { lastRes = res; break; } // retries exauridos com falha retryável
      const ra = Number(res.headers.get('retry-after'));
      const espera = ra > 0 ? ra * 1000 : baseDelay * 2 ** tent + Math.floor(Math.random() * 300);
      await sleep(espera);
    } catch (e) {
      // GASTO INVISÍVEL: `medirClaude` só mede `res.ok`. Um timeout do NOSSO lado (AbortError)
      // não cancela o trabalho já feito do outro lado — a chamada é cobrada e não aparece em
      // `uso_integracoes`, então o painel some justamente com o desperdício. Cada tentativa
      // abortada/quebrada vira uma linha `abortada` (sem custo estimável — não sabemos os
      // tokens), para que o número de chamadas cobradas e não entregues seja AUDITÁVEL.
      registrarUso('claude', 'abortada', { requests: 1 }); // fire-and-forget: nunca atrasa o retry
      if (tent === retries) { // rede caiu/timeout no último ataque → tenta fallback antes de propagar
        if (estrito) throw e;
        const fb = await reservaGemini(options, restante(), e?.name === 'AbortError' ? 'timeout' : 'rede');
        if (fb) return fb;
        throw e;
      }
      await sleep(baseDelay * 2 ** tent + Math.floor(Math.random() * 300));
    } finally {
      clearTimeout(timer);
    }
  }
  // Chegou aqui = falha retryável do Anthropic esgotou os retries → fallback Gemini.
  if (estrito) return lastRes;
  return (await reservaGemini(options, restante(), `HTTP ${lastRes?.status} esgotado`)) || lastRes;
}

/**
 * MODELO DAS TAREFAS LEVES (25/12, dono): 10x mais barato por token que o Haiku 4.5. Quem usa manda também SEM_RACIOCINIO, porque o
 * raciocínio vem ligado por padrão, gasta do `max_tokens` e ocupa o primeiro bloco da resposta. O mesmo texto conta ~30% mais tokens:
 * ao migrar uma chamada, suba o `max_tokens` em 40%. Não aceita `temperature` nem mensagem final do assistente.
 */
export const MODELO_LEVE = 'claude-haiku-5-5';
export const SEM_RACIOCINIO = { thinking: { type: 'disabled' } };

// As funções leves saem no Haiku 5.5 (25/12): no 4.5 custavam 10x mais. Pensamento
// desligado porque quem chama lê `content[0].text`. Só troca o Haiku 4.5; os outros modelos passam intactos. Exportada para o teste.
export function reservaBarata(options) {
  let corpo;
  try { corpo = JSON.parse(options?.body || '{}'); } catch { return options; }
  const { temperature: _t, top_p: _p, top_k: _k, ...resto } = corpo;
  if (!/^claude-haiku-4-5/.test(String(resto.model || '')) || resto.messages?.at(-1)?.role === 'assistant' || resto.thinking) return options;
  // O mesmo texto conta ~30% mais tokens no 5.5: sem folga, a resposta sairia cortada.
  return { ...options, body: JSON.stringify({ ...resto, model: MODELO_LEVE, ...SEM_RACIOCINIO, ...(resto.max_tokens ? { max_tokens: Math.ceil(resto.max_tokens * 1.4) } : {}) }) };
}

/**
 * TAREFA LEVE (26/12, dono): Claude no Haiku 5.5 primeiro, Gemini só de reserva. Antes era o contrário: o crédito do Gemini ia em
 * texto e faltava para o áudio do WhatsApp, que só ele transcreve. Devolve o Response no shape do Anthropic.
 */
export function iaLeve(options, { timeoutMs = 20000, retries = 1 } = {}) {
  return anthropicFetch(reservaBarata(options), { retries, timeoutMs });
}

// Atalho para prompt de TEXTO simples (Claude primeiro, Gemini de reserva). Monta o corpo no formato Anthropic — as duas IAs
// recebem o MESMO `system` e o MESMO prompt. Devolve { texto, provedor } ou null (as duas falharam / sem chave).
export async function iaTexto({ prompt, system, maxTokens = 2000, model = 'claude-haiku-4-5-20251001', timeoutMs = 30000 }) {
  const chave = (process.env.CLAUDE_KEY || process.env.ANTHROPIC_API_KEY || '').trim();
  const options = {
    method: 'POST',
    headers: { 'x-api-key': chave, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: maxTokens, ...(system ? { system } : {}), messages: [{ role: 'user', content: prompt }] }),
  };
  let r;
  try {
    r = await iaLeve(options, { timeoutMs });
  } catch (e) {
    console.error('[ia] iaTexto: as duas IAs falharam:', e?.message || e);
    return null;
  }
  if (!r.ok) {
    console.error(`[ia] iaTexto: HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
    return null;
  }
  const data = await r.json();
  const texto = (data?.content || []).filter((b) => b?.type === 'text').map((b) => b.text).join('');
  if (!texto) return null;
  return { texto, provedor: data?.provedor || 'claude', stop: data?.stop_reason || null };
}
