/**
 * Acervo das conversas da Homio (19/12, #582). Chamada pelo `homio-reenvio-cron` (a cada 10 min; o projeto está
 * no teto de 100 crons da Vercel, por isso não ganhou cron próprio).
 *
 * Copia as conversas (Instagram, Facebook, TikTok, WhatsApp, SMS, e-mail — o que a Homio centraliza) pela API da
 * Integração Privada (HOMIO_API_TOKEN, escopos conversations*.readonly) para `homio_conversas`/`homio_mensagens`.
 * Serve para ligar a conversa ao resultado (conta, ativação, compra) e, na 2ª etapa, preencher o perfil do
 * investidor (prazo, preocupações, capital, profissão) a partir do que a pessoa escreveu.
 *
 * INCREMENTAL: o cursor de cada conversa é `ultima_msg_em` (lastMessageDate da Homio). Só é gravado DEPOIS de as
 * mensagens entrarem — falha no meio não avança o cursor, e a próxima rodada refaz (o id da mensagem é a chave,
 * então refazer não duplica). Por rodada: no máx. MAX_CONVERSAS conversas e TEMPO_MS de relógio; o acervo antigo
 * entra aos poucos, sem prender o cron.
 *
 * Forma nº 1/2 do CLAUDE.md: todo `fetch` confere `.ok` e o formato do corpo; 401/403 vira erro com o motivo
 * ("token sem escopo de conversas"), nunca "não há conversa".
 */
import { sb } from './_homio-io.js';

const API = 'https://services.leadconnectorhq.com';
const VERSAO = '2021-04-15';
const LOCATION_PADRAO = 'NwuSaveGm8TjAV7Ij4in';
const MAX_PAGINAS_BUSCA = 20;   // 2.000 conversas; acima disso avisa
const MAX_CONVERSAS = 15;       // por rodada
const MAX_PAGINAS_MSG = 20;     // 2.000 mensagens por conversa; passou disso, a sobra antiga é registrada em `truncadas`
const TEMPO_MS = 30000;

async function homio(token, caminho) {
  const r = await fetch(`${API}${caminho}`, {
    headers: { Authorization: `Bearer ${token}`, Version: VERSAO, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (r.status === 401 || r.status === 403) throw new Error(`Homio recusou ${caminho.split('?')[0]} (HTTP ${r.status}) — o token precisa do escopo conversations.readonly / conversations/message.readonly`);
  if (!r.ok || !j) throw new Error(`Homio ${caminho.split('?')[0]} HTTP ${r.status} ${String(j?.message || '').slice(0, 120)}`);
  return j;
}

const iso = (v) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : (/^\d+$/.test(String(v)) ? Number(v) : Date.parse(v));
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
};

export async function sincronizarConversasHomio({ inicio = Date.now() } = {}) {
  const token = (process.env.HOMIO_API_TOKEN || '').trim();
  if (!token) return { pulado: 'HOMIO_API_TOKEN não configurado' };
  const loc = (process.env.HOMIO_LOCATION_ID || LOCATION_PADRAO).trim();

  // Cursor de cada conversa já vista.
  const vr = await sb('homio_conversas?select=id,ultima_msg_em&limit=5000');
  if (!vr.ok) throw new Error(`leitura de homio_conversas HTTP ${vr.status}`);
  const vistas = new Map((await vr.json()).map((c) => [c.id, c.ultima_msg_em ? Date.parse(c.ultima_msg_em) : 0]));
  if (vistas.size >= 5000) throw new Error('homio_conversas com 5.000 linhas: a leitura pode estar cortada — paginar antes de sincronizar');

  // Busca da mais recente para a mais antiga; junta as que mudaram desde o cursor.
  const pendentes = [];
  let depois = null, completo = false;
  for (let p = 0; p < MAX_PAGINAS_BUSCA; p++) {
    const q = `/conversations/search?locationId=${encodeURIComponent(loc)}&limit=100&sortBy=last_message_date&sort=desc${depois ? `&startAfterDate=${depois}` : ''}`;
    const j = await homio(token, q);
    if (!Array.isArray(j.conversations)) throw new Error('Homio /conversations/search sem lista de conversas');
    for (const c of j.conversations) {
      const ult = Number(c.lastMessageDate) || Date.parse(c.lastMessageDate) || 0;
      if (!vistas.has(c.id) || ult > (vistas.get(c.id) || 0)) pendentes.push({ ...c, _ult: ult });
    }
    if (j.conversations.length < 100) { completo = true; break; }
    const ultima = j.conversations[j.conversations.length - 1];
    depois = Number(ultima.lastMessageDate) || Date.parse(ultima.lastMessageDate);
    if (!depois) break;
  }

  const out = { pendentes: pendentes.length, lista_completa: completo, sincronizadas: 0, mensagens: 0, truncadas: [], erros: [] };
  for (const c of pendentes.slice(0, MAX_CONVERSAS)) {
    if (Date.now() - inicio > TEMPO_MS) break;
    try {
      const desde = vistas.get(c.id) || 0;
      const msgs = [];
      let ultimoId = null;
      for (let p = 0; p < MAX_PAGINAS_MSG; p++) {
        const j = await homio(token, `/conversations/${encodeURIComponent(c.id)}/messages?limit=100${ultimoId ? `&lastMessageId=${encodeURIComponent(ultimoId)}` : ''}`);
        const bloco = j.messages;
        if (!bloco || !Array.isArray(bloco.messages)) throw new Error('resposta de mensagens sem lista');
        let chegouNoCursor = false;
        for (const m of bloco.messages) {
          const em = iso(m.dateAdded);
          if (desde && em && Date.parse(em) <= desde) { chegouNoCursor = true; continue; }
          msgs.push({
            id: String(m.id), conversa_id: c.id, contato_id: m.contactId || c.contactId || null,
            canal: m.messageType || null, direcao: m.direction || null,
            texto: typeof m.body === 'string' ? m.body.slice(0, 20000) : null, ocorrido_em: em,
          });
        }
        if (chegouNoCursor || !bloco.nextPage || !bloco.lastMessageId) break;
        if (p === MAX_PAGINAS_MSG - 1) out.truncadas.push(c.id); // não some calado: fica no retorno do cron
        ultimoId = bloco.lastMessageId;
      }
      // 1º a conversa (a mensagem tem FK), SEM avançar o cursor; depois as mensagens; por fim o cursor.
      const base = {
        id: c.id, contato_id: c.contactId || null, nome: c.fullName || c.contactName || null,
        email: c.email || null, telefone: c.phone || null, canal: c.lastMessageType || null,
      };
      const r1 = await sb('homio_conversas?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(base) });
      if (!r1.ok) throw new Error(`gravar conversa HTTP ${r1.status}`);
      if (msgs.length) {
        const r2 = await sb('homio_mensagens?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(msgs) });
        if (!r2.ok) throw new Error(`gravar mensagens HTTP ${r2.status} ${(await r2.text().catch(() => '')).slice(0, 120)}`);
      }
      const cnt = await sb(`homio_mensagens?conversa_id=eq.${encodeURIComponent(c.id)}&select=id`, { method: 'HEAD', headers: { Prefer: 'count=exact' } });
      const total = Number(String(cnt.headers.get('content-range') || '').split('/')[1]);
      const r3 = await sb(`homio_conversas?id=eq.${encodeURIComponent(c.id)}`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ ultima_msg_em: iso(c._ult), sincronizada_em: new Date().toISOString(), ...(Number.isFinite(total) ? { mensagens: total } : {}) }),
      });
      const linhas = r3.ok ? await r3.json().catch(() => []) : [];
      if (!r3.ok || !linhas.length) throw new Error(`cursor da conversa não gravado (HTTP ${r3.status})`);
      out.sincronizadas++; out.mensagens += msgs.length;
    } catch (e) {
      out.erros.push(`${c.id}: ${String(e?.message || e).slice(0, 160)}`);
      // Recusa de escopo vale para todas: para a rodada em vez de repetir o mesmo erro 15 vezes.
      if (/HTTP 40[13]/.test(String(e?.message))) break;
    }
  }
  return out;
}
