/**
 * Peças do envio de MODELO (template) pelo WhatsApp oficial, usadas pela tela (atendimento-modelos)
 * e pelo envio em lote (wa-lotes-cron). Uma cópia só: regra duplicada só vale enquanto as cópias
 * forem idênticas.
 */
import { MODELOS, WABA } from './_wa-modelos.js';

export const GRAPH = 'https://graph.facebook.com/v21.0';
const ROTULOS = Object.fromEntries(MODELOS.filter((m) => m.rotulos).map((m) => [m.name, m.rotulos]));

export async function graph(caminho, corpo) {
  const r = await fetch(`${GRAPH}/${caminho}`, {
    method: corpo ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${(process.env.WA_TOKEN || '').trim()}`, 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.error) {
    const e = new Error(`Meta ${r.status}${j?.error?.code ? ` (código ${j.error.code})` : ''}: ${j?.error?.error_user_msg || j?.error?.message || 'corpo ilegível'}`.slice(0, 220));
    e.codigo = j?.error?.code || null;
    throw e;
  }
  return j;
}

export const qtdVars = (texto) => new Set((String(texto || '').match(/\{\{(\d+)\}\}/g) || [])).size;
export const preencher = (texto, vars) => String(texto || '').replace(/\{\{(\d+)\}\}/g, (_, n) => vars[Number(n) - 1] ?? `{{${n}}}`);

/** Modelo como a tela precisa: corpo, nº de variáveis, rótulos, botões (e se o link do botão tem variável). */
export function paraTela(t, usos) {
  const corpo = (t.components || []).find((c) => c.type === 'BODY')?.text || '';
  const botoes = (t.components || []).find((c) => c.type === 'BUTTONS')?.buttons || [];
  const botaoUrl = botoes.find((b) => b.type === 'URL' && /\{\{1\}\}/.test(b.url || ''));
  const n = qtdVars(corpo);
  return {
    nome: t.name, categoria: t.category, corpo, variaveis: n,
    rotulos: (ROTULOS[t.name] || []).slice(0, n).concat(Array.from({ length: Math.max(0, n - (ROTULOS[t.name] || []).length) }, (_, i) => `Variável ${i + 1 + (ROTULOS[t.name] || []).length}`)),
    botoes: botoes.map((b) => b.text),
    botao_url: botaoUrl ? { base: String(botaoUrl.url).replace('{{1}}', ''), exemplo: String(botaoUrl.example?.[0] || '').replace(String(botaoUrl.url).replace('{{1}}', ''), '') } : null,
    usos: usos?.usos || 0, ultimo_em: usos?.ultimo_em || null,
  };
}

export async function modelosAprovados() {
  const j = await graph(`${WABA}/message_templates?fields=name,status,category,components,language&limit=200`);
  return (j.data || []).filter((t) => t.status === 'APPROVED' && t.name !== 'hello_world');
}


/** Componentes do envio (corpo + botão com link variável), a partir do modelo da Meta. */
export function componentesDoEnvio(t, vars, botaoUrl) {
  const info = paraTela(t);
  const components = [];
  if (vars.length) components.push({ type: 'body', parameters: vars.map((text) => ({ type: 'text', text })) });
  if (info.botao_url) {
    const sufixo = String(botaoUrl || info.botao_url.exemplo || '').trim();
    if (!sufixo) throw new Error('Informe o final do link do botão');
    const idx = ((t.components || []).find((c) => c.type === 'BUTTONS')?.buttons || []).findIndex((b) => b.type === 'URL');
    components.push({ type: 'button', sub_type: 'url', index: String(idx), parameters: [{ type: 'text', text: sufixo }] });
  }
  return components;
}

/** Envia o modelo e devolve o wamid (lança com o motivo da Meta). */
export async function enviarModelo(telefone, t, vars, botaoUrl) {
  const phoneId = (process.env.WA_PHONE_NUMBER_ID || '').trim();
  const env = await graph(`${phoneId}/messages`, {
    messaging_product: 'whatsapp', to: telefone, type: 'template',
    template: { name: t.name, language: { code: t.language || 'pt_BR' }, components: componentesDoEnvio(t, vars, botaoUrl) },
  });
  const wamid = env?.messages?.[0]?.id;
  if (!wamid) throw new Error('Meta não devolveu o id da mensagem');
  return wamid;
}
