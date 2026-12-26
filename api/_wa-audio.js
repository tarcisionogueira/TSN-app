/**
 * ÁUDIO DO WHATSAPP → TEXTO (11/12, dono): "mesmo que o cliente mande áudio, a IA tem de entender e responder".
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * O webhook guarda o id da mídia (`wa_mensagens.midia`); aqui o responder baixa o áudio da Meta e pede a
 * transcrição ao Gemini (o Claude não recebe áudio). SEM CRÉDITO (dono, 26/12): a transcrição fica em pausa e a IA pede por escrito;
 * cada áudio novo tenta de novo, então ela volta sozinha quando o crédito entrar. O texto vira
 * `[áudio] <transcrição>` na própria mensagem, e a IA e o painel de atendimento leem isso.
 *
 * Falha NÃO vira conteúdo: sem transcrição, a mensagem segue com o marcador `[áudio]` e o motivo fica em
 * `midia_destino` — a IA já sabe pedir que a pessoa escreva. Nunca inventa o que foi dito.
 */
import { graph } from './_wa-modelo-meta.js';
import { medirGemini } from './_uso.js';

const MAX_BYTES = 15 * 1024 * 1024; // nota de voz de vários minutos ainda cabe; acima disso é outra coisa
const PROMPT = 'Transcreva fielmente este áudio em português do Brasil. Devolva SOMENTE o texto falado, sem '
  + 'comentários, sem aspas e sem descrever sons. Se não houver fala compreensível, devolva exatamente: (sem fala)'
  // Vocabulário do negócio (11/12): no 1º teste real "BidPro" saiu "Bipra". Só grafia — não acrescenta palavra
  // que não foi dita.
  + '\nContexto: conversa com a BidPro Brasil, empresa de leilões de imóveis. Quando estas palavras forem ditas, '
  + 'escreva-as exatamente assim: BidPro, BidPro Brasil, Caixa, leilão, leiloeiro, arrematação, arrematante, arremate, '
  + 'edital, matrícula, ITBI, cartório, imissão na posse, desocupação, praça, lance, lance mínimo, avaliação, '
  + 'parcelamento, guia, boleto, comprovante, Investidor Pro, Clube BidPro, assessoria, Romualdo, Tarcísio. '
  + 'Não acrescente nenhuma palavra que não tenha sido dita.';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;

/**
 * GUARDA O ÁUDIO (12/12, dono: "continua igual sem poder ler a transcrição ou ouvir"). A mídia da Meta não é
 * permanente; o arquivo vai para o bucket privado `documentos` e a equipe ouve pelo painel (/api/wa-audio, só
 * equipe). Devolve o caminho; falha LANÇA com o motivo.
 */
export function caminhoDoAudio(msgId, mime = '') {
  const ext = /mpeg|mp3/.test(mime) ? 'mp3' : /mp4|m4a|aac/.test(mime) ? 'm4a' : 'ogg';
  return `whatsapp-audio/${String(msgId).replace(/[^\w-]+/g, '_')}.${ext}`;
}
export async function guardarAudio(msgId, bytes, mime = 'audio/ogg') {
  if (!SB || !SVC) throw new Error('Supabase sem URL/chave de serviço');
  const path = caminhoDoAudio(msgId, mime);
  const up = await fetch(`${SB}/storage/v1/object/documentos/${path}`, {
    method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': String(mime).split(';')[0] || 'audio/ogg', 'x-upsert': 'true' },
    body: bytes, signal: AbortSignal.timeout(30000),
  });
  if (!up.ok) throw new Error(`storage HTTP ${up.status} ${(await up.text().catch(() => '')).slice(0, 120)}`);
  return path;
}

/** Base64 do Node (este módulo roda só no runtime Node do responder). */
const b64 = (buf) => Buffer.from(buf).toString('base64');

/** Tipo de mensagem de voz nos dois canais (oficial: `audio`; Evolution: `audioMessage`). */
export const ehAudio = (tipo) => tipo === 'audio' || tipo === 'audioMessage';

/** Áudio que chegou e não tem fala (toque sem querer, silêncio): a IA diz que veio sem som e segue (12/12). */
export const AUDIO_SEM_FALA = '[áudio sem fala]';

/**
 * TRANSCRIÇÃO QUE FALHOU ≠ ÁUDIO SEM FALA (24/12, Wyron e Sidney). O banco guarda "[áudio]" puro; lido assim, a IA disse
 * "seu áudio chegou sem som" com o áudio perfeito. Para a IA vai este marcador, que diz de quem é a falha.
 */
export const AUDIO_NAO_ABERTO = '[áudio que NÓS não conseguimos abrir: falha nossa, o áudio dela tem som]';
/** Troca o "[áudio]" puro pelo marcador da falha. Transcrição e "[áudio sem fala]" passam intactos. Puro. */
export const audioParaIa = (texto) => (/^\s*\[áudio\]\s*$/i.test(String(texto || '')) ? AUDIO_NAO_ABERTO : String(texto || ''));

const RE_SEM_SOM = /(?:o |seu |o seu )?áudio\s+(?:(?:chegou|veio|ficou|está|estava)\s+)(?:aqui\s+)?(?:sem (?:som|fala|áudio)|mudo|vazio|em silêncio)(?:\s+(?:aqui|para mim|pra mim))?/gi;
/** Trava da resposta: a IA só pode dizer "sem som" se a transcrição ouviu e não achou fala. `falas` = o que ela está respondendo. Puro. */
export function corrigirSemSom(resposta, falas = []) {
  const limpas = falas.map((f) => String(f || '').trim());
  if (!limpas.some((f) => /^\[áudio\]$/i.test(f)) || limpas.includes(AUDIO_SEM_FALA)) return String(resposta || '');
  return String(resposta || '').replace(RE_SEM_SOM, (m) => `${/^\p{Lu}/u.test(m) ? 'Não' : 'não'} consegui abrir o seu áudio aqui`);
}

/** Áudio que não abriu SEMPRE recebe o pedido por escrito (dono, 26/12), mesmo que a IA esqueça. `falas` = o que ela está respondendo. Puro. */
export function pedirPorEscrito(resposta, falas = []) {
  const t = String(resposta || '');
  if (!falas.some((f) => /^\[áudio\]$/i.test(String(f || '').trim())) || /\b(escrev|digit|por escrito|por texto|em texto)/i.test(t)) return t;
  return `Não consigo ouvir áudio agora. Pode me mandar por escrito, por favor?${t.trim() ? `\n\n${t}` : ''}`;
}

/** Texto que a conversa guarda para o áudio transcrito. */
export function textoDoAudio(transcricao) {
  const t = String(transcricao || '').replace(/\s+/g, ' ').trim();
  if (!t || /^\(?sem fala\)?$/i.test(t)) return null;
  return `[áudio] ${t.slice(0, 3000)}`;
}

// ÁUDIO CURTO DEMAIS (12/12): um toque sem querer no microfone (2 KB, < 1 s) voltou transcrito como "BidPro Brasil" —
// com quase nada para ouvir, o modelo devolve palavras do vocabulário do próprio prompt. Abaixo disto não se transcreve:
// opus de voz do WhatsApp fica perto de 2 KB/s, então 5 KB ≈ 2 s de áudio.
export const MIN_BYTES_FALA = 5 * 1024;
export const curtoDemais = (bytes) => !bytes || bytes.length < MIN_BYTES_FALA;

/** Transcreve os bytes de um áudio. Lança com o motivo (não devolve vazio em falha). Curto demais → '(sem fala)'. */
export async function transcreverBytes(bytes, mime = 'audio/ogg', { prompt = PROMPT, maxTokens = 2000, timeoutMs = 40000, uso = null } = {}) {
  if (curtoDemais(bytes)) return '(sem fala)';
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) throw new Error('GEMINI_API_KEY ausente');
  const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ inline_data: { mime_type: String(mime).split(';')[0] || 'audio/ogg', data: b64(bytes) } }, { text: prompt }] }],
      generationConfig: { maxOutputTokens: maxTokens, temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) {
    const det = await r.text().catch(() => '');
    throw new Error(`Gemini HTTP ${r.status}: ${det.slice(0, 160)}`);
  }
  const data = await r.json();
  if (uso) Object.assign(uso, data?.usageMetadata, { fim: data?.candidates?.[0]?.finishReason });
  medirGemini(model, data, 'transcricao_audio'); // entra no painel Custos & Uso
  const cand = data?.candidates?.[0];
  if (!cand) throw new Error(`Gemini sem resposta (${data?.promptFeedback?.blockReason || 'sem candidato'})`);
  const texto = (cand.content?.parts || []).map((p) => p?.text || '').join('').trim();
  if (!texto) throw new Error(`Gemini devolveu vazio (${cand.finishReason || '?'})`);
  return texto;
}

/** Baixa o áudio: pela Meta (número oficial) ou pela Evolution (número do QR). */
export async function baixarMidia(midia) {
  if (midia?.origem === 'evolution') return baixarMidiaEvolution(midia.id);
  return baixarMidiaMeta(midia.id);
}

async function baixarMidiaEvolution(keyId) {
  const url = String(process.env.EVOLUTION_URL || '').replace(/\/+$/, '');
  const inst = process.env.EVOLUTION_INSTANCIA, apikey = process.env.EVOLUTION_APIKEY;
  if (!url || !inst || !apikey) throw new Error('Evolution sem URL/instância/chave');
  const r = await fetch(`${url}/chat/getBase64FromMediaMessage/${encodeURIComponent(inst)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey },
    body: JSON.stringify({ message: { key: { id: String(keyId) } }, convertToMp4: false }), signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error(`Evolution mídia HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 120)}`);
  const j = await r.json();
  if (!j?.base64) throw new Error('Evolution não devolveu o áudio');
  const bytes = Buffer.from(String(j.base64).replace(/^data:[^,]+,/, ''), 'base64');
  if (bytes.length > MAX_BYTES) throw new Error(`áudio com ${(bytes.length / 1048576).toFixed(1)} MB`);
  return { bytes, mime: j.mimetype || 'audio/ogg' };
}

/** Baixa da Meta a mídia pelo id. */
export async function baixarMidiaMeta(mediaId) {
  const info = await graph(String(mediaId));
  if (!info?.url) throw new Error('Meta não devolveu a URL da mídia');
  const r = await fetch(info.url, { headers: { Authorization: `Bearer ${(process.env.WA_TOKEN || '').trim()}` }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`download da mídia HTTP ${r.status}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes.length > MAX_BYTES) throw new Error(`áudio com ${(bytes.length / 1048576).toFixed(1)} MB`);
  return { bytes, mime: info.mime_type || r.headers.get('content-type') || 'audio/ogg' };
}

/**
 * Transcreve os áudios ainda não transcritos de uma lista de mensagens pendentes (mutando `texto` na lista,
 * para a IA desta rodada já ler a fala) e grava o resultado. `patch(id, campos)` grava em wa_mensagens.
 */
export async function transcreverAudiosPendentes(mensagens, { patch, limite = 6 } = {}) {
  const res = { transcritos: 0, falhas: 0 };
  const audios = mensagens.filter((m) => ehAudio(m.tipo) && m.midia?.id && !m.midia_arquivado_em).slice(0, limite);
  for (const m of audios) {
    const quando = new Date().toISOString();
    try {
      const { bytes, mime } = await baixarMidia(m.midia);
      // Guarda o arquivo para a equipe ouvir; falhar aqui não impede a transcrição (o painel baixa de novo da Meta).
      const arquivo = await guardarAudio(m.id, bytes, m.midia.mime || mime)
        .catch((e) => { console.warn(`[wa-audio] ${m.id} áudio não guardado (painel tenta a Meta):`, e?.message || e); return null; });
      const texto = textoDoAudio(await transcreverBytes(bytes, m.midia.mime || mime)) || AUDIO_SEM_FALA;
      m.texto = texto;
      m.midia_arquivado_em = quando; // a mesma rodada responde (sem isto, a trava de 3 min segurava o áudio já transcrito)
      await patch(m.id, { texto, ...(arquivo ? { midia: { ...m.midia, arquivo } } : {}), midia_arquivado_em: quando, midia_destino: texto === AUDIO_SEM_FALA ? 'áudio sem fala compreensível' : 'transcrito' });
      res.transcritos++;
    } catch (e) {
      res.falhas++;
      const motivo = String(e?.message || e).slice(0, 180);
      console.error(`[wa-audio] ${m.id} sem transcrição (segue como [áudio]):`, motivo);
      // Marca para não tentar a cada rodada; a IA responde com o marcador e pede que escreva.
      m.midia_arquivado_em = quando;
      await patch(m.id, { midia_arquivado_em: quando, midia_destino: `transcrição falhou: ${motivo}` })
        .catch((e2) => console.error('[wa-audio] não marquei a falha:', e2?.message || e2));
    }
  }
  return res;
}
