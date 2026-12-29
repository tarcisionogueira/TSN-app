/**
 * Peças do envio de MODELO (template) pelo WhatsApp oficial, usadas pela tela (atendimento-modelos)
 * e pelo envio em lote (_wa-lotes.js). Uma cópia só: regra duplicada só vale enquanto as cópias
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

/**
 * Rótulo de uma variável sem nome cadastrado aqui (modelo criado direto na Meta). 15/12: "Oi, {{1}}!" aparecia como
 * "Variável 1" e o lote, que só troca pelo nome da pessoa quando o rótulo diz "nome", mandaria o mesmo texto a todos.
 */
export function rotuloPeloTexto(corpo, n) {
  const antes = String(corpo || '').split(`{{${n}}}`)[0];
  if (n === 1 && /^\W*(oi|ol[áa]|opa|e a[íi]|bom dia|boa tarde|boa noite)[\s,!]*$/i.test(antes)) return 'Nome';
  if (/\blink\b[^{}\n]{0,20}:\s*$/i.test(antes)) return 'Link (cole o endereço completo)';
  return `Variável ${n}`;
}

/** Modelo como a tela precisa: corpo, nº de variáveis, rótulos, botões (e se o link do botão tem variável). */
export function paraTela(t, usos) {
  const corpo = (t.components || []).find((c) => c.type === 'BODY')?.text || '';
  const botoes = (t.components || []).find((c) => c.type === 'BUTTONS')?.buttons || [];
  const botaoUrl = botoes.find((b) => b.type === 'URL' && /\{\{1\}\}/.test(b.url || ''));
  const n = qtdVars(corpo);
  return {
    nome: t.name, categoria: t.category, corpo, variaveis: n,
    rotulos: (ROTULOS[t.name] || []).slice(0, n).concat(Array.from({ length: Math.max(0, n - (ROTULOS[t.name] || []).length) }, (_, i) => rotuloPeloTexto(corpo, i + 1 + (ROTULOS[t.name] || []).length))),
    botoes: botoes.map((b) => b.text),
    botao_url: botaoUrl ? { base: String(botaoUrl.url).replace('{{1}}', ''), exemplo: String(botaoUrl.example?.[0] || '').replace(String(botaoUrl.url).replace('{{1}}', ''), '') } : null,
    usos: usos?.usos || 0, ultimo_em: usos?.ultimo_em || null,
  };
}

export async function todosModelos() {
  const j = await graph(`${WABA}/message_templates?fields=name,status,category,components,language&limit=200`);
  return (j.data || []).filter((t) => t.name !== 'hello_world');
}
export const modelosAprovados = async () => (await todosModelos()).filter((t) => t.status === 'APPROVED');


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

// OFERTA DE CAMPANHA NO LINK DO CURSO (13/12, pendência #633). O exemplo que a Meta aprovou para os
// botões "lanc_oferta_aberta" / "lanc_ultima_chamada" é `p/curso/<id>?utm…` SEM `oferta=`, e é ele
// que vai quando a equipe não troca o final do link: o lead que acabou de assistir a palestra abria
// a página com o preço CHEIO. Regra do dono: a página do curso mostra o preço cheio e o promocional
// só vale para quem vem da palestra, pelo link com o código. Então: link de curso que tem oferta de
// campanha ABERTA e ainda não traz `oferta=` ganha o código. Link que já traz um código fica como está.
// Ler as ofertas falhar não impede o envio (o link sai com preço cheio, o comportamento antigo), mas
// fica no log com o motivo.
// 29/12: código de NEGOCIAÇÃO (preço dado a quem questionou e confirmou) fica fora daqui: nunca vai em modelo nem em catálogo.
let _ofertas = { em: 0, lista: null };
export async function ofertasCampanhaAbertas() {
  if (_ofertas.lista && Date.now() - _ofertas.em < 5 * 60_000) return _ofertas.lista;
  const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const SVC = process.env.SUPABASE_SERVICE_KEY;
  if (!SB || !SVC) { console.error('[wa-modelo] ofertas de campanha: Supabase não configurado'); return []; }
  try {
    const r = await fetch(`${SB}/rest/v1/produto_oferta_campanha?ativo=eq.true&negociacao=is.false&select=codigo,produto_id,abre_em,fecha_em,preco,ficha_ia`, {
      headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) throw new Error(`PostgREST ${r.status}`);
    const agora = Date.now();
    const lista = ((await r.json()) || []).filter((o) => o?.codigo && o?.produto_id
      && (!o.abre_em || Date.parse(o.abre_em) <= agora) && (!o.fecha_em || Date.parse(o.fecha_em) > agora));
    _ofertas = { em: agora, lista };
    return lista;
  } catch (e) {
    console.error('[wa-modelo] ofertas de campanha ilegíveis, link sai sem código:', e?.message || e);
    return [];
  }
}

/** Acrescenta `oferta=<código>` ao final de link de curso com campanha aberta (puro, testável). */
export function sufixoComOferta(sufixo, ofertas) {
  const s = String(sufixo || '');
  if (!s || /[?&]oferta=/i.test(s)) return s;
  const id = (s.match(/p\/curso\/([0-9a-f-]{36})/i) || [])[1];
  const o = id && (ofertas || []).find((x) => String(x.produto_id).toLowerCase() === id.toLowerCase());
  if (!o) return s;
  return `${s}${s.includes('?') ? '&' : '?'}oferta=${encodeURIComponent(o.codigo)}`;
}

/** Envia o modelo e devolve o wamid (lança com o motivo da Meta). */
export async function enviarModelo(telefone, t, vars, botaoUrl) {
  const phoneId = (process.env.WA_PHONE_NUMBER_ID || '').trim();
  const info = paraTela(t);
  const sufixo = info.botao_url ? sufixoComOferta(String(botaoUrl || info.botao_url.exemplo || '').trim(), await ofertasCampanhaAbertas()) : botaoUrl;
  const env = await graph(`${phoneId}/messages`, {
    messaging_product: 'whatsapp', to: telefone, type: 'template',
    template: { name: t.name, language: { code: t.language || 'pt_BR' }, components: componentesDoEnvio(t, vars, sufixo) },
  });
  const wamid = env?.messages?.[0]?.id;
  if (!wamid) throw new Error('Meta não devolveu o id da mensagem');
  return wamid;
}
