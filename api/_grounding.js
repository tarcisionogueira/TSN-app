/**
 * PESQUISA WEB COM GROUNDING (Gemini + Google Search) — motor ÚNICO de busca de mercado.
 *
 * Estava embutido no `gerar-analise.js` desde 30/07, quando o mercadológico migrou do Claude
 * web_search para cá. O ÍNDICE ficou para trás no Claude e o preço disso apareceu em 06/08:
 * a pesquisa de "casa" em Santana de Parnaíba/Jardim Paula **abortou nas duas tentativas
 * (200s)** e o cliente recebeu "a pesquisa de mercado falhou" — enquanto o mercadológico, no
 * mesmo tipo de trabalho, conclui em 60–90s.
 *
 * ── O CUSTO, MEDIDO (10/09) — e o número velho aqui já não valia ─────────────────────────
 * Esta linha dizia "~4x mais caro (US$ 0,54 contra US$ 0,14 por geração)". Era verdade com o
 * Sonnet; virou mentira quando o fallback passou a rodar no Haiku 4.5 (ver `_busca-modelo.js`).
 * Números do nosso próprio ledger `uso_integracoes`, não de estimativa:
 *   gemini/grounding      US$ 0,042–0,055 por chamada (13 dias, 28/08 a 08/09)
 *   claude/web_search     US$ 0,088 por chamada — 5 chamadas, 18 buscas, US$ 0,44, sendo
 *                         US$ 0,26 de token (bate EXATO com o preço do Haiku; no Sonnet seriam
 *                         US$ 0,78) e US$ 0,18 das 18 buscas a US$ 0,01 cada.
 * Ou seja: o Gemini segue mais barato, mas por ~1,9x, não por 10x. O que continua caro no
 * Claude é o resultado da busca voltar para o contexto — ~114 mil tokens de ENTRADA por
 * chamada — e a taxa fixa de US$ 0,01 por busca, que nenhum modelo mais barato reduz.
 *
 * Aqui a função vira compartilhada, e o Claude segue como FALLBACK em ambos — quem já rodava
 * assim não muda de comportamento, e o Índice ganha o caminho rápido.
 *
 * Devolve TEXTO cru + diagnóstico: cada chamador aplica o próprio parser (o do relatório
 * recupera JSON truncado; o do Índice é mais simples), então o motor não precisa saber do
 * formato de ninguém.
 */
import { medirGemini } from './_uso.js';

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

/**
 * Motor da pesquisa de mercado (dono, 26/12): Gemini primeiro enquanto houver crédito. Sem crédito ele recusa na hora, sem cobrar, e o
 * Claude assume no mesmo relatório; cada pesquisa tenta de novo, então a recarga devolve sozinha. MERCADO_MOTOR=claude pula o Gemini.
 */
export const mercadoNoGemini = () => (process.env.MERCADO_MOTOR || 'gemini').trim().toLowerCase() !== 'claude' && !!GEMINI_KEY;

/**
 * @returns {{texto: string, custoMicro: number, diag: object}} em sucesso, ou {__falhou: true, __erroApi} em falha.
 * NUNCA lança: o chamador decide se cai no Claude.
 */
export async function groundingGemini({ prompt, sistema, timeoutMs, maxOutputTokens = 24000 }) {
  if (!GEMINI_KEY) return { __falhou: true, __erroApi: 'sem GEMINI_API_KEY' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(20000, timeoutMs || 60000));
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`,
      { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY }, signal: ctrl.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sistema }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          tools: [{ google_search: {} }],
          // thinkingBudget 0: sem isto o "pensamento" do 2.5-flash consome o teto de saída e o
          // JSON vem truncado (configuração validada no piloto A/B).
          generationConfig: { maxOutputTokens, thinkingConfig: { thinkingBudget: 0 } },
        }) });
    if (!r.ok) { const b = await r.text().catch(() => ''); return { __falhou: true, __erroApi: `HTTP ${r.status}: ${b.slice(0, 120)}` }; }
    const data = await r.json();
    // O custo volta para o chamador acumular na medição por geração (custo_micro), além de
    // já ficar registrado no painel por provedor/dia.
    let custoMicro = 0;
    try { custoMicro = (await medirGemini(GEMINI_MODEL, data, 'grounding')) || 0; } catch { /* mede best-effort */ }
    const texto = (data?.candidates?.[0]?.content?.parts || []).map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
    return {
      texto, custoMicro,
      diag: { motor: 'gemini', stop: data?.candidates?.[0]?.finishReason || null, textoLen: texto.length, out_tokens: data?.usageMetadata?.candidatesTokenCount || 0 },
    };
  } catch (e) {
    return { __falhou: true, __erroApi: `gemini exc: ${String(e?.message || e).slice(0, 120)}` };
  } finally { clearTimeout(timer); }
}
