/**
 * POST /api/inbound-juridico  (webhook do Resend — evento email.received)
 * Recebe a resposta do advogado por e-mail, casa ao caso (reply-to juridico+token@
 * + cabeçalhos In-Reply-To/References), remove o texto citado, salva anexos,
 * compila a devolutiva com a IA (parecer + divergências vs. avaliação documental),
 * atualiza o caso e publica no chat interno (analista/admin).
 *
 * Config no Resend: webhook do tipo email.received apontando para esta URL,
 * com o segredo em INBOUND_WEBHOOK_SECRET. Domínio de recebimento em INBOUND_EMAIL_DOMAIN.
 */
export const config = { runtime: 'edge' };
import { anthropicFetch } from './_claude.js';
import { referenciasNormalizadas } from './_email-referencias.js';
import { anexoEhEnfeite } from './_roteador-anexos.js';
import { ocultarContatos, nomeSemContato } from '../src/utils/ocultarContato.js';
import { TIPO_JURIDICO_CLIENTE, lerLista, emailAoAdvogado, emailAoClienteRespostaDoAdvogado, remetenteDoCaso } from './_atendimento-canal.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;

// Tipos de anexo aceitos para gravar no Storage — MESMA lista nos dois ramos (atendimento
// e juridico). content_type e declarado (falsificavel), mas combinado com o teto de tamanho
// e a lista fechada impede hospedar HTML/SVG executavel sob URL assinada nossa.
const TIPO_ANEXO_OK = /^(application\/pdf|image\/(png|jpe?g|gif|webp)|text\/plain|application\/(msword|vnd\.openxmlformats))/i;
const ANEXO_MAX_BYTES = 10 * 1024 * 1024;
const ANEXO_MAX_QTD = 5;
const CLAUDE_KEY   = process.env.CLAUDE_KEY;
const WH_SECRET    = process.env.INBOUND_WEBHOOK_SECRET; // whsec_... (Svix)
const ADMIN_EMAIL  = (process.env.ADMIN_EMAIL || 'tarcisioaraujo@reimob.com.br').trim().toLowerCase();
// Remetente que não é cliente de verdade: o próprio dono testando, ou notificação automática
// que caiu na caixa de suporte (ex.: e-mail do Google Ads). `tempo_processo()`/`cliente_travou`
// contam só autor_tipo='cliente' como "o cliente falou" — gravar esses como 'cliente' infla a
// métrica de chamado-sem-resposta-humana com o que nunca precisou de resposta (achado real:
// 5 dos 7 chamados "sem resposta" eram testes do dono ou notificação automática, não cliente).
function remetenteInterno(endereco) {
  const e = String(endereco || '').toLowerCase();
  return e === ADMIN_EMAIL || /^(no-?reply|notifications?|mailer-daemon|postmaster|donotreply)@/i.test(e);
}

// HTML do e-mail para GUARDAR (29/10). Imagem colada no corpo (print, assinatura) chega como
// `data:image/...;base64` DENTRO do HTML — um print de 227 KB vira ~300 mil caracteres e sozinho
// estourava o corte de 300k: a tag <img> ficava aberta e TUDO depois dela sumia (e-mail do
// escritório Cajado de Menezes chegou na caixa cortado em "vejamos:"). A imagem já chega como
// anexo (o botão de download aparece na mensagem), então no HTML ela vira um aviso que aponta
// para o anexo. Se ainda passar do teto, corta antes da última tag aberta, nunca no meio dela.
const HTML_MAX = 300000;
function htmlParaGuardar(html) {
  if (typeof html !== 'string' || !html.trim()) return null;
  let h = html.replace(/<img\b[^>]*?\bsrc\s*=\s*["']?data:[^>]*>/gi, (tag) => {
    const alt = (tag.match(/\balt\s*=\s*["']([^"']{1,120})["']/i) || [])[1] || 'imagem';
    return `<span style="display:inline-block;padding:4px 8px;border:1px dashed #94a3b8;border-radius:6px;color:#475569;font-size:12px">[${alt.replace(/[<>&]/g, '')} — imagem colada no e-mail; abra o anexo acima]</span>`;
  });
  if (h.length > HTML_MAX) { h = h.slice(0, HTML_MAX); const ab = h.lastIndexOf('<'); if (ab > h.lastIndexOf('>')) h = h.slice(0, ab); }
  return h;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}
function sb(path, { method = 'GET', body, prefer } = {}) {
  const headers = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
}

// ---- Verificação de assinatura Svix (Resend) ----
async function verificarAssinatura(req, raw) {
  // Fail-closed: sem segredo configurado, REJEITA (evita processar e-mails forjados
  // que sobrescreveriam o parecer jurídico). Em produção, definir INBOUND_WEBHOOK_SECRET.
  if (!WH_SECRET) { console.error('[inbound-juridico] INBOUND_WEBHOOK_SECRET não configurado — devolutivas do advogado serão rejeitadas. Configure no deploy.'); return false; }
  try {
    const id = req.headers.get('svix-id');
    const ts = req.headers.get('svix-timestamp');
    const sigHeader = req.headers.get('svix-signature') || '';
    if (!id || !ts || !sigHeader) return false;
    const secretB64 = WH_SECRET.replace(/^whsec_/, '');
    const keyBytes = Uint8Array.from(atob(secretB64), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signed = `${id}.${ts}.${raw}`;
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signed));
    const expected = btoa(String.fromCharCode(...new Uint8Array(sig)));
    // 19/08 (hardening): comparação em TEMPO CONSTANTE — `===` retorna no primeiro byte
    // diferente e vaza, por timing, quantos bytes do HMAC o atacante já acertou.
    const igualConstante = (a, b) => {
      if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
      return diff === 0;
    };
    return sigHeader.split(' ').some(p => igualConstante(p.split(',')[1] || '', expected));
  } catch { return false; }
}

// ---- Remove o trecho citado, mantém só a resposta nova ----
function limparResposta(texto) {
  if (!texto) return '';
  const linhas = texto.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  const marcadores = [
    /^\s*Em .*escreveu:\s*$/i,           // Gmail pt
    /^\s*On .*wrote:\s*$/i,              // Gmail en
    /^\s*-{2,}\s*Mensagem original\s*-{2,}/i,
    /^\s*-{2,}\s*Original Message\s*-{2,}/i,
    /^\s*De:\s.+/i,                      // Outlook pt (bloco de cabeçalho)
    /^\s*From:\s.+/i,                    // Outlook en
    /^\s*_{5,}\s*$/,                     // separador Outlook
  ];
  for (const l of linhas) {
    if (marcadores.some(m => m.test(l))) break;
    if (/^\s*>/.test(l)) continue; // linha citada
    out.push(l);
  }
  return out.join('\n').trim() || texto.trim();
}

// ─── O WEBHOOK ANUNCIA O E-MAIL; O CORPO MORA NA API (18/08) ─────────────────────
// Contrato REAL do `email.received`, conferido numa entrega de produção (não presumido —
// foi presumir que custou o primeiro e-mail da história do endpoint): o payload traz
// attachments, bcc, cc, created_at, EMAIL_ID, from, message_id, received_for, subject, to.
// text/html NÃO vêm. O corpo se busca em GET /emails/receiving/{email_id} — endpoint
// conferido no SDK OFICIAL (resend@npm, src/emails/receiving): a resposta traz text, html,
// headers e anexos. NÃO é o GET /emails/{id}: esse só serve e-mails ENVIADOS e devolve
// 404 para os recebidos — foi o que o teste de 18:53 provou, com o log dizendo por extenso.
//
// Falha aqui NUNCA derruba o webhook: sem corpo, o chamado nasce mesmo assim com o aviso
// "[mensagem sem texto…]" — visível na fila, onde alguém pergunta "cadê o texto?" — e o
// log diz o que a API respondeu. Ausência visível, nunca 200 mudo.
//
// 29/10: o e-mail da Goldstone de 28/10 17:44 entrou SEM TEXTO — a API deu 200 com corpo vazio
// ("keys:" em branco) 1 s depois do recebimento, e no dia seguinte o mesmo id devolvia text e
// html completos. É corrida: o webhook chega antes de o Resend terminar de processar a mensagem.
// Por isso 200 sem corpo e 404 ganham nova tentativa (1,5 s e 3 s). Edge tem ~25 s até a 1ª
// resposta: 3 × 6 s + 4,5 s de espera cabe.
const ESPERAS_CORPO_MS = [1500, 3000];
async function buscarCorpoNaApi(emailId) {
  const key = process.env.RESEND_API_KEY;
  if (!key || !emailId) return null;
  for (let tentativa = 0; ; tentativa++) {
    const ultima = tentativa >= ESPERAS_CORPO_MS.length;
    const corpo = await buscarCorpoUmaVez(emailId, key, ultima);
    if (corpo !== 'tentar_de_novo') return corpo;
    await new Promise(ok => setTimeout(ok, ESPERAS_CORPO_MS[tentativa]));
  }
}

async function buscarCorpoUmaVez(emailId, key, ultima) {
  try {
    const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) {
      if (r.status === 404 && !ultima) return 'tentar_de_novo';
      console.error('[inbound] corpo: API respondeu', r.status, (await r.text().catch(() => '')).slice(0, 200));
      return null;
    }
    const j = await r.json().catch(() => null);
    if (!j || (!j.text && !j.html)) {
      if (!ultima) return 'tentar_de_novo';
      // 200 sem corpo mesmo depois de esperar = o contrato é OUTRO. As chaves no log dizem qual.
      console.error('[inbound] corpo: API 200 sem text/html após 3 tentativas — keys:', Object.keys(j || {}).join(','));
      return null;
    }
    // `attachments` da API traz id/filename/size/content_type (metadados; o binário se
    // busca por anexo, em /attachments/{id} → download_url). O payload do webhook NÃO
    // traz o conteúdo — este é o único caminho para o arquivo de verdade.
    // `headers` (23/09): o webhook NÃO traz cabeçalho nenhum — sem devolver os da API, o
    // encadeamento por In-Reply-To/References (resposta voltar ao MESMO chamado) e o
    // Authentication-Results (spam) liam um objeto vazio desde sempre.
    return { text: j.text || '', html: j.html || '', attachments: Array.isArray(j.attachments) ? j.attachments : [], headers: j.headers || null };
  } catch (e) {
    console.error('[inbound] corpo: busca falhou', String(e?.message || e).slice(0, 120));
    return null;
  }
}

// Baixa o binário de um anexo recebido: GET /emails/receiving/{emailId}/attachments/{id}
// devolve { download_url } temporária (contrato lido do SDK oficial, como o do corpo).
// Falha = null e log — anexo perdido vira NOME registrado, nunca erro silencioso.
async function baixarAnexoApi(emailId, attId) {
  const key = process.env.RESEND_API_KEY;
  if (!key || !emailId || !attId) return null;
  try {
    const r = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(attId)}`, {
      headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) { console.error('[inbound] anexo: API', r.status); return null; }
    const j = await r.json().catch(() => null);
    if (!j?.download_url) { console.error('[inbound] anexo: sem download_url — keys:', Object.keys(j || {}).join(',')); return null; }
    // 19/08 (hardening): allowlist de host — a URL vem da API do Resend, mas quem baixa é
    // o NOSSO servidor com timeout de 30s: se a resposta for adulterada/inesperada, isto
    // impede o fetch de virar SSRF para host arbitrário. https + domínios do Resend/S3.
    let hostOk = false;
    try {
      const u = new URL(j.download_url);
      hostOk = u.protocol === 'https:' && (
        u.hostname === 'resend.com' || u.hostname.endsWith('.resend.com') ||
        // 27/09: o download_url REAL do Resend é `cdn.resend.app` — sem isto todo anexo recebido
        // era recusado aqui e virava só NOME (chamado/jurídico sem o arquivo).
        u.hostname === 'resend.app' || u.hostname.endsWith('.resend.app') ||
        u.hostname.endsWith('.amazonaws.com') || u.hostname.endsWith('.cloudflarestorage.com'));
    } catch { hostOk = false; }
    if (!hostOk) { console.error('[inbound] anexo: download_url com host fora da allowlist — ignorado:', String(j.download_url).slice(0, 80)); return null; }
    const bin = await fetch(j.download_url, { signal: AbortSignal.timeout(30000) });
    if (!bin.ok) { console.error('[inbound] anexo: download', bin.status); return null; }
    return new Uint8Array(await bin.arrayBuffer());
  } catch (e) {
    console.error('[inbound] anexo: falha', String(e?.message || e).slice(0, 120));
    return null;
  }
}

// Grava um anexo de CHAMADO no bucket privado e devolve a entrada para `anexos` da
// mensagem. Assina por 1 ano (mesmo prazo do parecer jurídico).
async function salvarAnexoChamado(chamadoId, nomeCru, contentType, bytes) {
  try {
    const nome = String(nomeCru || 'anexo').replace(/[^\w.\-]+/g, '_').slice(0, 120);
    const path = `chamados/${chamadoId}/${Date.now()}_${nome}`;
    const up = await fetch(`${SUPABASE_URL}/storage/v1/object/documentos/${path}`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': contentType || 'application/octet-stream' },
      body: bytes,
    });
    if (!up.ok) { console.error('[inbound] anexo: storage', up.status); return null; }
    const signed = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/documentos/${path}`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 60 * 60 * 24 * 365 }),
    }).then(r => r.json()).catch(() => null);
    const url = signed?.signedURL ? `${SUPABASE_URL}/storage/v1${signed.signedURL}` : null;
    if (!url) return null;
    return { nome, url, tipo: /^image\//i.test(contentType || '') ? 'imagem' : 'arquivo', tamanho_kb: Math.round(bytes.length / 1024) };
  } catch { return null; }
}

function headerMap(data) {
  const h = {};
  const arr = data?.headers || [];
  if (Array.isArray(arr)) arr.forEach(x => { if (x?.name) h[x.name.toLowerCase()] = x.value; });
  else if (arr && typeof arr === 'object') Object.entries(arr).forEach(([k, v]) => { h[k.toLowerCase()] = v; });
  return h;
}
function destinatarios(data, headers) {
  return []
    .concat(data?.to || [], data?.cc || [], headers['delivered-to'] || [], headers['to'] || [])
    .flatMap(x => typeof x === 'string' ? [x] : (x?.address ? [x.address] : []));
}
function extrairToken(data, headers) {
  for (const d of destinatarios(data, headers)) {
    const m = String(d).match(/juridico\+([a-z0-9]+)@/i);
    if (m) return m[1];
  }
  return null;
}
// Token do fio de ATENDIMENTO: `suporte+<token>@` no To/Cc.
function extrairTokenSuporte(data, headers) {
  for (const d of destinatarios(data, headers)) {
    const m = String(d).match(/(?:suporte|contato|privacidade)\+([a-z0-9]+)@/i);
    if (m) return m[1];
  }
  return null;
}
function remetente(data) {
  const f = data?.from;
  const endereco = (typeof f === 'string' ? f : f?.address) || '';
  const nome = (typeof f === 'string' ? '' : f?.name) || '';
  const m = String(endereco).match(/<([^>]+)>/);
  return { endereco: (m ? m[1] : endereco).trim().toLowerCase(), nome: nome.trim() };
}

async function uploadAnexo(imovelId, att, bytesApi = null) {
  try {
    const bytes = bytesApi || Uint8Array.from(atob(att.content), c => c.charCodeAt(0));
    const nome = (att.filename || 'parecer').replace(/[^\w.\-]+/g, '_');
    const path = `casos/${imovelId}/parecer_${Date.now()}_${nome}`;
    const up = await fetch(`${SUPABASE_URL}/storage/v1/object/documentos/${path}`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': att.content_type || 'application/octet-stream' },
      body: bytes,
    });
    if (!up.ok) return null;
    const signed = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/documentos/${path}`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 60 * 60 * 24 * 365 }),
    }).then(r => r.json()).catch(() => null);
    const url = signed?.signedURL ? `${SUPABASE_URL}/storage/v1${signed.signedURL}` : null;
    return { nome, url, tipo: 'parecer_juridico', tamanho_kb: Math.round(bytes.length / 1024) };
  } catch { return null; }
}

async function compilarComIA(devolutiva, docMd) {
  if (!CLAUDE_KEY) return null;
  const sys = `Você compila pareceres jurídicos de imóveis em leilão. Recebe a AVALIAÇÃO DOCUMENTAL PRELIMINAR do sistema e a DEVOLUTIVA do advogado (texto de e-mail). Sua tarefa: extrair a posição do advogado, compilar um parecer jurídico final (documental + jurídico) e listar divergências em relação à avaliação do sistema.
Responda SOMENTE com um JSON válido, sem texto fora dele:
{"resultado":"recomendo|recomendo_ressalvas|nao_recomendo|null","nivel_risco":"baixo|medio|alto|null","ressalvas":"string","relatorio_md":"parecer final compilado em markdown","red_flags":["..."],"divergencias":[{"campo":"...","valor_ia":"...","valor_advogado":"...","observacao":"..."}]}
Regras: nunca invente fatos; se o advogado não deu posição clara, use null em resultado/nivel_risco e explique no relatório. Seja fiel ao que o advogado escreveu.`;
  const userMsg = `## Avaliação documental preliminar do sistema:\n${docMd || '(não disponível)'}\n\n## Devolutiva do advogado (e-mail):\n${devolutiva}`;
  try {
    const res = await anthropicFetch({
      method: 'POST',
      headers: { 'x-api-key': CLAUDE_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 2048, system: sys, messages: [{ role: 'user', content: userMsg }] }),
    });
    // FALHA-ALTO: `anthropicFetch` DEVOLVE o Response não-ok depois de esgotar os retries
    // (não lança), então sem checar `.ok` um 429/529 da Anthropic virava `txt = ''` e a
    // compilação retornava null EM SILÊNCIO. O caso seguia para `juridico_status='publicado'`
    // com resultado/nivel_risco/red_flags nulos e zero linhas em `juridico_aprendizado` — e,
    // publicado, saía do alcance do juridico-lembretes-cron (que só varre `em_revisao`).
    // Ou seja: a devolutiva do advogado era perdida como aprendizado e ninguém era avisado.
    // Distinguir null (sem IA) de erro permite ao chamador NÃO publicar.
    if (!res.ok) {
      const corpo = await res.text().catch(() => '');
      console.error('[inbound-juridico] compilação IA falhou', res.status, String(corpo).slice(0, 300));
      return { __falhouIA: true };
    }
    const data = await res.json();
    const txt = data?.content?.[0]?.text || '';
    const ini = txt.indexOf('{'), fim = txt.lastIndexOf('}');
    if (ini < 0 || fim < 0) return null;
    return JSON.parse(txt.slice(ini, fim + 1));
  } catch { return null; }
}

const ENUM_RESULT = ['recomendo', 'recomendo_ressalvas', 'nao_recomendo'];
const ENUM_RISCO = ['baixo', 'medio', 'alto'];

// ─── E-mail que NÃO é devolutiva de advogado → vira CHAMADO no Atendimento ────
//
// Três formas de casar com uma conversa que já existe, da mais forte para a mais
// fraca, antes de abrir um chamado novo:
//   1. token do reply-to (`suporte+<token>@`) — é o que nós mesmos enviamos;
//   2. In-Reply-To/References contra o Message-ID de uma mensagem já gravada —
//      cobre o cliente que responde um e-mail nosso anterior ao token existir;
//   3. remetente com chamado ABERTO no canal e-mail — cobre quem escreve de novo
//      em vez de responder o fio. Sem isto, cada mensagem viraria um chamado solto.
//
// ANEXOS (política de 18/08): o binário agora é baixado da API DO RESEND — origem
// autenticada, nunca o corpo do webhook — com teto de 5 anexos × 10 MB e tipos
// permitidos (PDF, imagem, doc, txt). Isso contém o abuso que a política antiga
// (registrar só nomes) evitava: o custo de storage tem teto por e-mail, e um e-mail
// = um chamado visível na fila, não um canal mudo de upload. O que passar do teto,
// falhar ou ter tipo estranho continua entrando como NOME registrado.
// Existe porque em 18/08 o primeiro e-mail REAL da história do endpoint entrou, saiu 200
// e não deixou rastro — nem chamado, nem log. Descarte silencioso é o defeito da casa.
function formatoDoPayload(data) {
  return `keys=[${Object.keys(data || {}).join(',')}] text=${(data?.text || '').length} html=${(data?.html || '').length} anexos=${(data?.attachments || []).length}`;
}

// ─── CAIXA DE E-MAIL DA EQUIPE (23/09) ─────────────────────────────────────────────────────
// Todo e-mail que entra vira uma linha em `email_caixa` (a tela /atendimento → E-mail), além
// do fluxo de sempre (chamado / devolutiva do jurídico). É o REGISTRO; o chamado é o trabalho.
// Falha ao registrar NUNCA derruba o webhook — loga e segue, o chamado continua nascendo.

// Authentication-Results: "spf=pass …; dkim=fail …; dmarc=fail …". Ausente = não sabemos
// (fica null), e "não sei" NÃO é spam — só falha explícita classifica.
function autenticacaoDe(headers) {
  const ar = String(headers['authentication-results'] || headers['arc-authentication-results'] || '').toLowerCase();
  if (!ar) return null;
  const le = (k) => (ar.match(new RegExp(`\\b${k}=([a-z]+)`)) || [])[1] || null;
  return { spf: le('spf'), dkim: le('dkim'), dmarc: le('dmarc') };
}

// Motivo de spam, ou null. Duas fontes: bloqueio manual da equipe (decisão humana, vence
// tudo) e autenticação que FALHOU de verdade (remetente forjado é o risco que importa aqui).
async function motivoDeSpam(endereco, headers, aut) {
  try {
    const r = await sb('rpc/email_remetente_bloqueado', { method: 'POST', body: { p_email: endereco } });
    if (r.ok && (await r.json()) === true) return 'remetente bloqueado pela equipe';
    if (!r.ok) console.error('[caixa] checagem de bloqueio HTTP', r.status, '— segue sem ela');
  } catch (e) { console.error('[caixa] checagem de bloqueio falhou — segue sem ela:', String(e?.message || e)); }
  if (/^yes/i.test(String(headers['x-spam-flag'] || ''))) return 'marcado como spam pelo servidor de origem';
  if (aut?.dmarc === 'fail') return 'falhou na autenticação DMARC (remetente pode ser forjado)';
  if (aut?.spf === 'fail' && aut?.dkim === 'fail') return 'falhou em SPF e DKIM (remetente pode ser forjado)';
  return null;
}

// Endereço PESSOAL da equipe entre os destinatários (tabela `equipe_email`, só o admin edita).
// Devolve { endereco, user_id, token } — `token` é o +sufixo que casa a resposta com o envio.
// null também quando a mensagem foi para algum endereço de COMUNICAÇÃO nosso (contato@,
// suporte@…): aí prevalece o atendimento — cliente que copiou alguém da equipe não pode perder
// o chamado.
async function enderecoPessoal(dests) {
  const nossos = dests.map(d => String(d).toLowerCase().trim().replace(/^.*<([^>]+)>.*$/, '$1'))
    .map(d => d.match(/^([a-z0-9._-]+)(?:\+([a-z0-9]+))?@bidprobrasil\.com\.br$/)).filter(Boolean)
    .map(m => ({ base: `${m[1]}@bidprobrasil.com.br`, token: m[2] || null }));
  if (!nossos.length) return null;
  const r = await sb(`equipe_email?endereco=in.(${[...new Set(nossos.map(n => `"${n.base}"`))].join(',')})&select=endereco,user_id`);
  if (!r.ok) { console.error('[caixa] equipe_email HTTP', r.status, '— segue como atendimento'); return null; }
  const pessoais = await r.json().catch(() => []);
  if (!pessoais.length) return null;
  if (nossos.some(n => !pessoais.find(p => p.endereco === n.base))) return null; // também foi p/ comunicação
  const n = nossos.find(x => x.token) || nossos[0];
  const p = pessoais.find(x => x.endereco === n.base) || pessoais[0];
  return { endereco: p.endereco, user_id: p.user_id, token: n.token };
}

async function registrarNaCaixa(data, headers, messageId, { pasta = 'entrada', spamMotivo = null, aut = null, respostaDe = null, dono = null, caixa = null } = {}) {
  try {
    if (messageId) {
      const rd = await sb(`email_caixa?direcao=eq.entrada&message_id=eq.${encodeURIComponent(messageId)}&select=id&limit=1`);
      if (rd.ok) { const [ja] = await rd.json(); if (ja) return ja.id; } // reentrega do webhook
    }
    const { endereco, nome } = remetente(data);
    const nossos = destinatarios(data, headers).map(d => String(d).toLowerCase()).filter(d => /@bidprobrasil\.com\.br$/.test(d));
    const lista = (v) => [].concat(v || []).map(x => typeof x === 'string' ? x : x?.address).filter(Boolean).map(x => String(x).slice(0, 200));
    const anexos = (data?._anexosApi?.length ? data._anexosApi : (data?.attachments || [])).slice(0, 20)
      .map(a => ({ id: a?.id || null, nome: String(a?.filename || 'anexo').slice(0, 160), content_type: a?.content_type || null, tamanho: a?.size ?? null }));
    const r = await sb('email_caixa', { method: 'POST', prefer: 'return=representation', body: {
      direcao: 'entrada', pasta, caixa: caixa || nossos[0]?.replace(/\+[^@]*@/, '@') || null, dono,
      de_email: endereco || null, de_nome: nome || null,
      para: lista(data?.to), cc: lista(data?.cc),
      assunto: String(data?.subject || '').slice(0, 500) || null,
      texto: String(data?.text || '').slice(0, 100000) || null,
      html: htmlParaGuardar(data?.html),
      message_id: messageId, in_reply_to: headers['in-reply-to'] || null, referencias: referenciasNormalizadas(headers['references']),
      resend_email_id: data?.email_id || null, anexos, autenticacao: aut, spam_motivo: spamMotivo,
      resposta_de: respostaDe,
    } });
    if (!r.ok) { console.error('[caixa] registrar HTTP', r.status, (await r.text().catch(() => '')).slice(0, 200)); return null; }
    const [linha] = await r.json();
    return linha?.id || null;
  } catch (e) { console.error('[caixa] registrar falhou:', String(e?.message || e)); return null; }
}

async function encaminharParaAtendimento(data, headers, messageId, caixaId = null) {
  const { endereco, nome } = remetente(data);
  if (!endereco) {
    console.error('[inbound-atendimento] IGNORADO sem_remetente —', formatoDoPayload(data));
    return json({ ok: true, ignorado: 'sem_remetente' });
  }

  const assunto = String(data?.subject || '').trim().slice(0, 200) || 'Mensagem por e-mail';
  const corpo = limparResposta(data?.text || data?.html?.replace(/<[^>]+>/g, ' ') || '').slice(0, 20000);
  // Metadados de anexo: os da API (têm id → binário alcançável) ou os do payload (só nomes).
  const anexosMeta = (data?._anexosApi?.length ? data._anexosApi : (data?.attachments || []));
  let anexos = anexosMeta.map(a => ({ nome: String(a?.filename || 'anexo').slice(0, 120), tipo: 'email_nao_armazenado' }));
  // Só descarta quando NÃO HÁ NADA: nem corpo, nem anexo, nem assunto. E-mail com assunto e
  // corpo vazio ainda é um cliente falando (ou o payload do webhook veio sem o corpo — caso
  // em que descartar esconderia o problema; gravar com '[mensagem sem texto]' o torna visível
  // na fila, onde alguém pergunta "cadê o texto?" e o defeito aparece).
  if (!corpo && !anexos.length && !String(data?.subject || '').trim()) {
    console.error('[inbound-atendimento] IGNORADO vazio —', formatoDoPayload(data));
    return json({ ok: true, ignorado: 'vazio' });
  }

  // Leitura que LANÇA em não-2xx. Aqui um `{}` silencioso não é inofensivo: falhar em
  // achar o fio existente faz a resposta do cliente virar um chamado NOVO, fragmentando a
  // conversa sem nenhum erro à vista. Melhor devolver 500 e deixar o Resend reentregar.
  const buscar1 = async (path) => {
    const r = await sb(path);
    if (!r.ok) throw new Error(`consulta ${r.status}: ${path.split('?')[0]}`);
    const linhas = await r.json();
    return Array.isArray(linhas) ? (linhas[0] || null) : null;
  };

  let chamado = null;
  try {
    const tok = extrairTokenSuporte(data, headers);
    if (tok) chamado = await buscar1(`chamados?email_token=eq.${encodeURIComponent(tok)}&select=id,status,tipo,user_id,user_email,user_nome,titulo,caso_id,email_token&limit=1`);
    if (!chamado) {
      const refs = `${headers['in-reply-to'] || ''} ${headers['references'] || ''}`.match(/[^\s<>]+/g) || [];
      for (const ref of refs) {
        const m = await buscar1(`chamados_mensagens?email_message_id=eq.${encodeURIComponent(ref)}&select=chamado_id&limit=1`);
        if (!m?.chamado_id) continue;
        chamado = await buscar1(`chamados?id=eq.${encodeURIComponent(m.chamado_id)}&select=id,status,tipo,user_id,user_email,user_nome,titulo,caso_id,email_token&limit=1`);
        if (chamado) break;
      }
    }
    if (!chamado) {
      chamado = await buscar1(`chamados?canal=eq.email&user_email=eq.${encodeURIComponent(endereco)}&status=eq.aberto&select=id,status&order=criado_em.desc&limit=1`);
    }
  } catch (e) {
    console.error('[inbound-atendimento] busca do fio', e?.message || e);
    return json({ error: 'consulta_falhou' }, 500);
  }

  // Conversa do cliente com o advogado (api/_atendimento-canal.js): quem escreve define o papel, e
  // a IA não pode voltar a responder, então o status não cai para 'aberto'.
  const fioAdvogado = chamado?.tipo === TIPO_JURIDICO_CLIENTE;
  const falaDoCliente = fioAdvogado && endereco === String(chamado.user_email || '').trim().toLowerCase();
  if (fioAdvogado && !remetenteInterno(endereco)) {
    // Autoresposta ("estou de férias") não é resposta do advogado. A mensagem fica na caixa, fora da conversa.
    const auto = String(headers['auto-submitted'] || '').toLowerCase();
    const ehAuto = (auto && auto !== 'no') || headers['x-autoreply'] || headers['x-autorespond'] || /auto_reply|auto-reply/i.test(String(headers['precedence'] || ''));
    if (ehAuto) { console.warn('[inbound-atendimento] autoresposta no fio do advogado', chamado.id); return json({ ok: true, ignorado: 'autoresposta' }); }
    if (!falaDoCliente) {
      let doCaso = false;
      try {
        const [casoFio] = await lerLista(`casos?id=eq.${chamado.caso_id}&select=id,advogado_id,acompanhamento_para,acompanhamento_cc&limit=1`);
        doCaso = !!casoFio && await remetenteDoCaso(casoFio, endereco);
      } catch (e) {
        // Não conferiu não é "não é do caso": pede reentrega ao Resend em vez de sumir com a resposta.
        console.error('[inbound-atendimento] conferir remetente do caso', String(e?.message || e));
        return json({ error: 'consulta_falhou' }, 500);
      }
      if (!doCaso) { console.warn('[inbound-atendimento] remetente fora do caso no fio do advogado', chamado.id); return json({ ok: true, ignorado: 'remetente_fora_do_caso' }); }
    }
  }
  // 23/12 (dono): o cliente lê esta conversa na tela. Telefone e e-mail do advogado entram ocultos; o original
  // completo continua na caixa de e-mail da equipe.
  const deAdvogado = fioAdvogado && !falaDoCliente && !remetenteInterno(endereco);
  let novo = false;
  if (!chamado) {
    // RATE LIMIT (19/08, decisao do dono: 15/remetente/hora). So na CRIACAO de chamado novo
    // — resposta a fio existente ja passou pelos matchers acima e nao chega aqui. O webhook
    // e assinado pelo Resend, entao a assinatura NAO contem flood: qualquer um manda e-mail
    // para contato@ e cada assunto novo abriria um chamado. Conta os criados por este
    // remetente na ultima hora; no teto, DESCARTA com 200 (nao 500 — 500 faria o Resend
    // reentregar e amplificar). `error` checado: se a contagem falhar, deixa passar (nao
    // barrar cliente legitimo por falha nossa de leitura) mas loga.
    const h1 = new Date(Date.now() - 3600 * 1000).toISOString();
    let recentes = 0, rateOk = true;
    try {
      const rc = await sb(`chamados?canal=eq.email&user_email=eq.${encodeURIComponent(endereco)}&criado_em=gte.${encodeURIComponent(h1)}&select=id`,
        { method: 'HEAD', prefer: 'count=exact' });
      if (!rc.ok) { rateOk = false; console.error('[inbound-atendimento] rate-check HTTP', rc.status); }
      else recentes = Number((rc.headers.get('content-range') || '0-0/0').split('/')[1]) || 0;
    } catch (e) { rateOk = false; console.error('[inbound-atendimento] rate-check erro (deixa passar):', String(e?.message || e)); }
    // Falha na contagem NAO barra cliente legitimo (rateOk=false → passa), mas fica no log.
    if (rateOk && recentes >= 15) {
      console.error(`[inbound-atendimento] RATE LIMIT: ${endereco} com ${recentes} chamados na ultima hora — descartado`);
      return json({ ok: true, rate_limited: true, remetente_chamados_1h: recentes });
    }
    const token = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    // PEDIDO DE TITULAR (LGPD art. 18/19, 30/09): o que chega em privacidade@ precisa ser visto
    // como tal e ter PRAZO — 15 dias para a resposta completa. Antes virava um chamado comum,
    // igual a qualquer dúvida. O título carrega a marca e a data-limite, visíveis na fila.
    const ehLgpd = destinatarios(data, headers).some((d) => /(^|<|\s)privacidade@/i.test(String(d)));
    const prazoLgpd = new Date(Date.now() + 15 * 86400000).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const r = await sb('chamados', {
      method: 'POST', prefer: 'return=representation',
      body: {
        user_id: null, user_email: endereco, user_nome: nome || endereco,
        titulo: ehLgpd ? `[LGPD — responder até ${prazoLgpd}] ${assunto || ''}`.slice(0, 250) : assunto, status: 'aberto', segmento: 'curioso', tipo: 'duvida',
        origem: 'email', canal: 'email', email_token: token,
      },
    });
    if (!r.ok) {
      // Falhar aqui é PERDER a mensagem do cliente. 500 faz o Resend re-entregar.
      console.error('[inbound-atendimento] criar chamado', r.status, await r.text().catch(() => ''));
      return json({ error: 'nao_foi_possivel_abrir_chamado' }, 500);
    }
    [chamado] = await r.json();
    novo = true;
  } else if (fioAdvogado) {
    if (chamado.status !== 'em_atendimento') await sb(`chamados?id=eq.${chamado.id}`, { method: 'PATCH', body: { status: 'em_atendimento' } });
  } else if (chamado.status !== 'aberto') {
    await sb(`chamados?id=eq.${chamado.id}`, { method: 'PATCH', body: { status: 'aberto' } });
  }

  if (data?._anexosApi?.length && chamado?.id) {
    const baixados = [];
    for (const meta of data._anexosApi.slice(0, ANEXO_MAX_QTD)) {
      const tamanhoOk = !Number.isFinite(meta?.size) || meta.size <= ANEXO_MAX_BYTES;
      const tipoOk = TIPO_ANEXO_OK.test(meta?.content_type || '');
      let entrada = null;
      if (tamanhoOk && tipoOk) {
        const bytes = await baixarAnexoApi(data.email_id, meta.id);
        if (bytes && bytes.length <= ANEXO_MAX_BYTES) {
          entrada = await salvarAnexoChamado(chamado.id, meta.filename, meta.content_type, bytes);
        }
      }
      baixados.push(entrada || { nome: String(meta?.filename || 'anexo').slice(0, 120), tipo: 'email_nao_armazenado' });
    }
    // Alem dos 5 primeiros, os demais ficam so como nome.
    for (const meta of data._anexosApi.slice(ANEXO_MAX_QTD)) {
      baixados.push({ nome: String(meta?.filename || 'anexo').slice(0, 120), tipo: 'email_nao_armazenado' });
    }
    anexos = baixados;
  }

  const rm = await sb('chamados_mensagens', {
    method: 'POST', prefer: 'return=representation',
    body: {
      chamado_id: chamado.id, autor_id: null, autor_nome: deAdvogado ? nomeSemContato(nome, 'Advogado do caso') : (nome || endereco),
      // O CHECK da coluna só aceita cliente/atendente/ia/sistema: o advogado entra como atendente, com o próprio nome.
      autor_tipo: remetenteInterno(endereco) ? 'sistema' : (fioAdvogado && !falaDoCliente ? 'atendente' : 'cliente'),
      conteudo: (deAdvogado ? ocultarContatos(corpo) : corpo) || `[mensagem sem texto — ler no painel do Resend, id ${data?.email_id || '?'}]`,
      // Versão HTML do e-mail (parágrafos, links, imagens), quando a API a devolveu. A tela
      // do Atendimento a renderiza SÓ dentro de iframe sandbox — ver o comentário da coluna.
      // `conteudo` (texto) segue sendo a fonte para IA, busca e notificação.
      // Do advogado, só o texto: no HTML o contato também mora em link, assinatura e histórico citado.
      conteudo_html: deAdvogado ? null : htmlParaGuardar(data?.html),
      anexos, canal: 'email', email_message_id: messageId || null,
    },
  });
  if (!rm.ok) {
    const txt = await rm.text().catch(() => '');
    // 23505 = índice único de email_message_id: o webhook reentregou a MESMA
    // mensagem. Isso é sucesso, não erro — devolver 500 pediria mais reentregas.
    if (/23505|duplicate key/i.test(txt)) return json({ ok: true, duplicate: true });
    console.error('[inbound-atendimento] gravar mensagem', rm.status, txt);
    return json({ error: 'nao_foi_possivel_gravar_mensagem' }, 500);
  }

  await sb(`chamados?id=eq.${chamado.id}`, { method: 'PATCH', body: { atualizado_em: new Date().toISOString() } });
  // Leva a fala ao outro lado. A mensagem já está gravada: falha aqui fica no log e não pede reentrega.
  if (fioAdvogado && corpo && !remetenteInterno(endereco)) {
    try {
      let r;
      if (falaDoCliente) {
        const [caso] = await lerLista(`casos?id=eq.${chamado.caso_id}&select=id,imovel_endereco,advogado_id,acompanhamento_para,acompanhamento_cc&limit=1`);
        r = caso ? await emailAoAdvogado({ chamado, caso, clienteNome: chamado.user_nome, texto: corpo, chaveEnvio: messageId ? `inbound-${messageId}`.slice(0, 200) : undefined }) : { ok: false, error: 'caso não encontrado' };
      } else {
        r = await emailAoClienteRespostaDoAdvogado({ chamado, autorNome: nome, texto: corpo });
      }
      if (!r.ok) console.error('[inbound-atendimento] repasse da conversa com o advogado não saiu', r.error);
    } catch (e) { console.error('[inbound-atendimento] repasse da conversa com o advogado', String(e?.message || e)); }
  }
  if (caixaId) {
    const rl = await sb(`email_caixa?id=eq.${caixaId}`, { method: 'PATCH', prefer: 'return=minimal', body: { chamado_id: chamado.id } });
    if (!rl.ok) console.error('[caixa] vincular ao chamado HTTP', rl.status);
  }
  return json({ ok: true, atendimento: true, chamado_id: chamado.id, novo });
}

// ---- RESPOSTA DO LEILOEIRO (05/10, pedido do dono) ----
// O pedido de documento ao leiloeiro (api/pedir-documento-leiloeiro.js) sai com reply-to
// `documentos+<token>@`. Quando o leiloeiro responde com o arquivo, ele vira anexo DO LOTE
// (imovel_anexos) — matrícula/edital ficam visíveis a qualquer usuário logado (RLS), e o
// gatilho `imovel_anexos_recalcula_selo` acende o selo de documento sozinho.
function extrairTokenDocumentos(data, headers) {
  for (const d of destinatarios(data, headers)) {
    const m = String(d).match(/documentos\+([a-f0-9]{8,32})@/i);
    if (m) return m[1].toLowerCase();
  }
  return null;
}
// Tipo pelo NOME do arquivo; sem pista no nome, pelo que foi pedido (se pediu uma coisa só).
// O pdf-parse não roda no edge — a classificação pelo conteúdo fica para a equipe/cron.
function tipoDoAnexoLeiloeiro(nome, itensPedidos) {
  const n = String(nome || '').toLowerCase();
  if (/matr[ií](c|mov)/.test(n)) return 'matricula'; // 02/12: '37_MATRIMOVEL3.pdf' (Turani) caía em 'outro'
  if (/edital/.test(n)) return 'edital';
  if (/laudo|avalia|(^|[^a-z])aval([^a-z]|$)/.test(n)) return 'laudo';
  // 14/12: 'Regulamento_Comprei_PGFN_-_Mat_3906.pdf' caía em matrícula pelo 'Mat' e tomava o lugar da matrícula de verdade.
  if (/regulamento|regras|condi[cç](o|õ)es.{0,6}venda/.test(n)) return 'regras_venda';
  // 05/12: abreviação como PALAVRA ('5280415_..._0001_Mat.pdf', Müller) caía em 'outro' — o documental dizia
  // "falta matrícula" com ela no lote. Só o token isolado, e só se o nome não disser que é OUTRO documento sobre a
  // matrícula ('IPTU - MAT. 279.330', 'Termo de penhora - mat.', 'PARECER ... MAT 8.582' — vistos no acervo).
  if (/(^|[^a-z])mat([^a-z]|$)/.test(n)
    && !/iptu|parecer|despacho|penhora|mem[oó]ria|processo|extrato|testamento|enfit|d[eé]bito|prefeitura/.test(n)) return 'matricula';
  const p = String(itensPedidos || '').toLowerCase();
  const pediuMatricula = /matr[ií]c/.test(p), pediuEdital = /edital/.test(p);
  if (pediuMatricula && !pediuEdital) return 'matricula';
  if (pediuEdital && !pediuMatricula) return 'edital';
  return 'outro';
}
// imoveis_leilao.data_leilao é TEXTO (ISO ou dd/mm/aaaa); imovel_anexos.data_leilao é DATE —
// formato inesperado vira null em vez de derrubar o insert inteiro com 400.
function dataIso(v) {
  const t = String(v || '');
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}
// Leiloeiro que ENCAMINHA (ENC/Fwd) em vez de responder (09/11): o Jorge Brasil mandou matrícula + edital
// do Don Alonso para noreply@, sem o `documentos+<token>@` do reply-to, e o pedido ficou "sem resposta" com
// os PDFs parados na caixa. Sem token, casa pelo par que só o nosso pedido tem: remetente = destinatário do
// pedido E o assunto cita o lote do pedido. Mais de um pedido aberto casando → não chuta (segue o fluxo normal).
const normAssunto = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
async function tokenDocumentosPorAssunto(data) {
  const de = remetente(data).endereco;
  const assunto = normAssunto(data?.subject);
  if (!de || !/documenta[cç]?a?o do lote|documentacao do lote/.test(assunto)) return null;
  const r = await sb(`documental_pedidos_leiloeiro?destinatario_email=ilike.${encodeURIComponent(de)}&respondido_em=is.null&resposta_token=not.is.null&select=resposta_token,texto_enviado&order=criado_em.desc&limit=20`);
  if (!r.ok) { console.error('[inbound-leiloeiro] busca por assunto HTTP', r.status); return null; }
  const casam = (await r.json().catch(() => [])).filter((p) => {
    const lote = normAssunto((String(p.texto_enviado || '').match(/Lote:\s*(.+)/) || [])[1]);
    return lote.length >= 10 && assunto.includes(lote);
  });
  if (!casam.length) return null;
  // Duplicata do MESMO pedido (04/12: o ADRINGLEIL recebeu 2 pedidos do mesmo lote e a resposta "leilão cancelado"
  // ficou sem dono porque casava 2). Mesmo lote = mesma resposta: vale o mais recente (a lista vem em ordem desc).
  const lotes = new Set(casam.map((p) => normAssunto((String(p.texto_enviado || '').match(/Lote:\s*(.+)/) || [])[1])));
  if (lotes.size > 1) { console.error('[inbound-leiloeiro] assunto casa', casam.length, 'pedidos de lotes diferentes — não chuto'); return null; }
  return casam[0].resposta_token;
}
async function tratarRespostaLeiloeiro(data, headers, messageId, token) {
  const rp = await sb(`documental_pedidos_leiloeiro?resposta_token=eq.${encodeURIComponent(token)}&select=id,imovel_id,user_id,itens_pedidos,anexos_recebidos,automatico,chamado_id&limit=1`);
  if (!rp.ok) { console.error('[inbound-leiloeiro] pedido HTTP', rp.status); return json({ error: 'pedido_ilegivel' }, 500); }
  const [pedido] = await rp.json().catch(() => []);
  if (!/^[0-9a-f-]{36}$/i.test(String(pedido?.imovel_id || ''))) return null; // token desconhecido → roteamento normal (atendimento)

  const aut = autenticacaoDe(headers);
  // Pedido AUTOMÁTICO saiu em nome da equipe: a resposta vai para a caixa comum (dono null), não
  // para o cliente que gerou o relatório.
  return await arquivarRespostaLeiloeiro(pedido, data, headers, messageId, token, { aut, dono: pedido.automatico ? null : pedido.user_id });
}

// `pedido.id` nulo = resposta ao e-mail "Contato" (#414, sem linha em documental_pedidos_leiloeiro): arquiva os
// documentos no lote do mesmo jeito, mas resposta SEM documento é conversa comum — fica só na caixa, sem chamado.
async function arquivarRespostaLeiloeiro(pedido, data, headers, messageId, token, opcoesCaixa) {
  const caixaId = await registrarNaCaixa(data, headers, messageId, opcoesCaixa);
  if (pedido.contato && !caixaId) return json({ error: 'nao_foi_possivel_registrar' }, 500); // Resend reentrega
  const origem = `email-leiloeiro:${messageId || data?.email_id || token}`;
  const rj = await sb(`imovel_anexos?imovel_id=eq.${pedido.imovel_id}&origem_url=eq.${encodeURIComponent(origem)}&select=id&limit=1`);
  if (rj.ok && (await rj.json().catch(() => [])).length) return json({ ok: true, duplicate: true, leiloeiro: true });

  // data_leilao só alimenta a retenção do anexo; ilegível → null (o anexo fica, não some cedo).
  const ri = await sb(`imoveis_leilao?id=eq.${pedido.imovel_id}&select=data_leilao&limit=1`);
  if (!ri.ok) console.error('[inbound-leiloeiro] imovel HTTP', ri.status);
  const [imovel] = ri.ok ? await ri.json().catch(() => []) : [];
  const salvos = [], falhas = [], ignorados = [];
  for (const att of (data?._anexosApi?.length ? data._anexosApi : (data?.attachments || [])).slice(0, ANEXO_MAX_QTD)) {
    const ct = att?.content_type || '';
    // Só documento: PDF, Word e imagem (foto/scan da matrícula). Texto puro/assinatura não.
    if (!/^(application\/pdf|image\/(png|jpe?g|webp)|application\/(msword|vnd\.openxmlformats))/i.test(ct)) continue;
    if (Number.isFinite(att?.size) && att.size > ANEXO_MAX_BYTES) { falhas.push(`${att?.filename}: acima de 10MB`); continue; }
    const bytes = att?.content ? Uint8Array.from(atob(att.content), c => c.charCodeAt(0)) : (att?.id ? await baixarAnexoApi(data.email_id, att.id) : null);
    if (!bytes || bytes.length > ANEXO_MAX_BYTES) { falhas.push(`${att?.filename}: download falhou`); continue; }
    // Logotipo/assinatura não é documento do lote (02/12: a resposta automática da Zuk gravou 4 PNG de 13–16 KB).
    if (anexoEhEnfeite({ nome: att?.filename, content_type: ct, tamanho_bytes: bytes.length })) { ignorados.push(att?.filename || 'imagem'); continue; }
    const nome = String(att.filename || 'documento').replace(/[^\w.\-]+/g, '_').slice(0, 120);
    const path = `casos/${pedido.imovel_id}/leiloeiro_${Date.now()}_${nome}`;
    const up = await fetch(`${SUPABASE_URL}/storage/v1/object/documentos/${path}`, {
      method: 'POST', headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': ct || 'application/octet-stream' }, body: bytes,
    });
    if (!up.ok) { falhas.push(`${nome}: storage ${up.status}`); continue; }
    const signed = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/documentos/${path}`, {
      method: 'POST', headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 60 * 60 * 24 * 365 }),
    }).then(r => r.ok ? r.json() : null).catch(() => null); // padrao-ok: sem URL assinada o anexo vale pelo storage_path (doc-url assina na hora)
    const linha = {
      imovel_id: pedido.imovel_id, tipo: tipoDoAnexoLeiloeiro(nome, pedido.itens_pedidos), nome,
      url: signed?.signedURL ? `${SUPABASE_URL}/storage/v1${signed.signedURL}` : null, storage_path: path,
      origem_url: origem, tamanho_kb: Math.round(bytes.length / 1024), criado_por: pedido.user_id,
      role_criador: 'leiloeiro', descricao: pedido.contato ? 'Enviado pelo leiloeiro em resposta ao e-mail de contato' : 'Enviado pelo leiloeiro em resposta ao pedido de documento',
      data_leilao: dataIso(imovel?.data_leilao), arrematado: false,
    };
    let ins = await sb('imovel_anexos', { method: 'POST', prefer: 'return=representation', body: linha });
    // 409 = o lote JÁ tem esse tipo (unique imovel_id+tipo p/ edital/matrícula): guarda como
    // 'outro' para a equipe comparar, sem sobrescrever o documento que já estava lá.
    if (ins.status === 409) ins = await sb('imovel_anexos', { method: 'POST', prefer: 'return=representation', body: { ...linha, tipo: 'outro', nome: `${linha.tipo}_leiloeiro_${nome}`.slice(0, 160) } });
    const [gravado] = ins.ok ? await ins.json().catch(() => []) : [];
    if (!gravado?.id) { falhas.push(`${nome}: imovel_anexos ${ins.status}`); continue; }
    salvos.push({ id: gravado.id, tipo: gravado.tipo, nome });
  }
  if (falhas.length) console.error('[inbound-leiloeiro] anexos com falha:', pedido.id, falhas.join(' | '));
  if (ignorados.length) console.log('[inbound-leiloeiro] imagens de assinatura/logotipo ignoradas:', pedido.id, ignorados.join(' | '));
  // Nada gravado mas havia arquivo que falhou → 500 para o Resend reentregar (o dedup acima
  // só olha anexo gravado, então a reentrega tenta de novo).
  if (!salvos.length && falhas.length) return json({ error: 'anexos_nao_gravados', falhas }, 500);

  // Resposta SEM documento (resposta automática "recebemos sua mensagem", só logotipo) não é resposta ao pedido:
  // marcar `respondido_em` aqui escondia o pedido como atendido (02/12: Zuk × 4, pedido fechado, lote sem nada).
  // Mas NÃO pode sumir (04/12, arena dos chamados): "o leilão foi cancelado por decisão judicial" chegou assim, sem
  // anexo, e ninguém viu por 2 dias. O texto vai para o chamado do lote e o dono é chamado — o lote NÃO muda por texto livre.
  if (!salvos.length && pedido.contato) return json({ ok: true, pessoal: true, contato_leiloeiro: true, sem_documento: true, caixa_id: caixaId });
  if (!salvos.length) {
    await respostaSemDocumentoNoChamado(pedido, data);
    await reavaliarChamados(pedido.imovel_id);
    return json({ ok: true, leiloeiro: true, pedido_id: pedido.id, sem_documento: true, ignorados, caixa_id: caixaId });
  }
  if (pedido.id) {
    const rpd = await sb(`documental_pedidos_leiloeiro?id=eq.${pedido.id}`, { method: 'PATCH', prefer: 'return=representation',
      body: { respondido_em: new Date().toISOString(), anexos_recebidos: (pedido.anexos_recebidos || 0) + salvos.length } });
    if (!rpd.ok) console.error('[inbound-leiloeiro] marcar respondido HTTP', rpd.status);
  }
  // Quem esperava pelo documento é atendido sozinho: toda análise documental deste lote parada em
  // "faltam documentos" ganha regen_motivo, e o regenerar-relatorios-cron re-gera com o arquivo novo.
  if (salvos.length) {
    const rr = await sb(`analises_documental?imovel_id=eq.${encodeURIComponent(pedido.imovel_id)}&result->>precisaDocumentos=eq.true`, {
      method: 'PATCH', prefer: 'return=representation', body: { regen_motivo: 'matricula_nao_lida', regen_tentativas: 0, updated_at: new Date().toISOString() } }); // sem gatilho de updated_at: a janela do cron lê esta data
    if (!rr.ok) console.error('[inbound-leiloeiro] marcar regeração HTTP', rr.status);
    else console.log('[inbound-leiloeiro] análises a regerar:', (await rr.json().catch(() => [])).length);
  }
  await reavaliarChamados(pedido.imovel_id);
  return json({ ok: true, leiloeiro: true, pedido_id: pedido.id, anexos: salvos, falhas, caixa_id: caixaId });
}

// Texto da resposta sem o histórico citado ("Em ... escreveu:", linhas com ">").
function textoProprio(t) {
  const linhas = [];
  for (const l of String(t || '').split(/\r?\n/)) {
    if (/^\s*>/.test(l)) continue;
    if (/^\s*(em|on) .{4,120}(escreveu|wrote)\s*:?\s*$/i.test(l) || /^-{2,}\s*(mensagem original|original message)/i.test(l)) break;
    linhas.push(l);
  }
  return linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
const URGENTE = /cancel|suspens|adiad|sustad|decis[aã]o judicial|sem data|retirad/i;
async function respostaSemDocumentoNoChamado(pedido, data) {
  try {
    let chamadoId = pedido.chamado_id;
    if (!chamadoId) {
      const rc = await sb(`chamados?tipo=eq.documentos_leiloeiro&imovel_id=eq.${pedido.imovel_id}&status=neq.finalizado&select=id&limit=1`);
      if (!rc.ok) { console.error('[inbound-leiloeiro] chamado do lote HTTP', rc.status); return; }
      chamadoId = (await rc.json().catch(() => []))[0]?.id;
    }
    if (!chamadoId) return; // sem chamado aberto: a mensagem segue visível na caixa de e-mail
    const trecho = textoProprio(data?.text || '').slice(0, 500);
    if (!trecho) return; // resposta automática vazia/só assinatura: nada a mostrar
    const urgente = URGENTE.test(trecho);
    const de = remetente(data).endereco || 'leiloeiro';
    const rm = await sb('chamados_mensagens', { method: 'POST', prefer: 'return=representation', body: {
      chamado_id: chamadoId, autor_tipo: 'sistema', autor_nome: 'Sistema',
      conteudo: `${urgente ? '🚨' : '📨'} Resposta do leiloeiro (${de}) SEM documento — texto do leiloeiro, não verificado:\n\n${trecho}`,
    } });
    if (!rm.ok) console.error('[inbound-leiloeiro] mensagem no chamado HTTP', rm.status);
    const rp = await sb(`chamados?id=eq.${chamadoId}`, { method: 'PATCH', prefer: 'return=representation', body: {
      precisa_dono: true, precisa_dono_motivo: 'resposta_sem_anexo', atualizado_em: new Date().toISOString(),
      precisa_dono_detalhe: urgente ? 'O leiloeiro fala em cancelamento/suspensão/adiamento: confirmar antes de avisar os clientes.' : 'O leiloeiro respondeu sem anexo: ler e decidir.',
    } });
    if (!rp.ok || !(await rp.json().catch(() => [])).length) console.error('[inbound-leiloeiro] sinalizar dono HTTP', rp.status);
  } catch (e) { console.error('[inbound-leiloeiro] resposta sem documento no chamado:', String(e?.message || e).slice(0, 160)); }
}
// Máquina de estados do chamado (migração 20261204d): fecha o que ficou resolvido com esta resposta.
async function reavaliarChamados(imovelId) {
  try {
    const r = await sb('rpc/chamados_doc_reavaliar', { method: 'POST', body: { p_imovel: imovelId, p_seco: false } });
    if (!r.ok) console.error('[inbound-leiloeiro] reavaliar chamado HTTP', r.status, (await r.text().catch(() => '')).slice(0, 160));
  } catch (e) { console.error('[inbound-leiloeiro] reavaliar chamado:', String(e?.message || e).slice(0, 160)); }
}

export default async function handler(req) {
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  const raw = await req.text();
  if (!(await verificarAssinatura(req, raw))) return json({ error: 'assinatura inválida' }, 401);

  let evt; try { evt = JSON.parse(raw); } catch { return json({ error: 'JSON inválido' }, 400); }
  if (evt?.type && evt.type !== 'email.received') {
    console.error('[inbound-juridico] IGNORADO tipo de evento:', evt.type);
    return json({ ok: true, ignored: evt.type });
  }
  const data = evt?.data || evt;
  // Hidrata o corpo ANTES de rotear: tanto a devolutiva do advogado quanto o chamado de
  // atendimento leem data.text/data.html, e o payload não os traz.
  if (!data?.text && !data?.html && data?.email_id) {
    const corpo = await buscarCorpoNaApi(data.email_id);
    if (corpo) {
      data.text = corpo.text; data.html = corpo.html; data._anexosApi = corpo.attachments;
      if (!data.headers && corpo.headers) data.headers = corpo.headers;
    }
  }
  const headers = headerMap(data);
  const messageId = headers['message-id'] || data?.message_id || data?.id || null;

  // Idempotência
  if (messageId) {
    const [dup] = await (await sb(`juridico_emails?message_id=eq.${encodeURIComponent(messageId)}&direcao=eq.entrada&select=id&limit=1`)).json();
    if (dup) return json({ ok: true, duplicate: true });
  }

  // Resposta do leiloeiro a um pedido de documento (documentos+<token>@) → anexo do lote.
  const tokenDoc = extrairTokenDocumentos(data, headers) || await tokenDocumentosPorAssunto(data);
  if (tokenDoc) {
    const resp = await tratarRespostaLeiloeiro(data, headers, messageId, tokenDoc);
    if (resp) return resp;
  }

  // Casa ao caso: token do reply-to → fallback In-Reply-To/References
  let caso = null;
  const token = extrairToken(data, headers);
  if (token) {
    [caso] = await (await sb(`casos?juridico_token=eq.${encodeURIComponent(token)}&select=*`)).json();
  }
  if (!caso) {
    const refs = `${headers['in-reply-to'] || ''} ${headers['references'] || ''}`.match(/[^\s<>]+/g) || [];
    for (const ref of refs) {
      [caso] = await (await sb(`casos?juridico_email_id=eq.${encodeURIComponent(ref)}&select=*`)).json();
      if (caso) break;
    }
  }
  // NÃO É UM CASO JURÍDICO → é e-mail para o atendimento (suporte@, privacidade@,
  // contato@ …). Antes esta linha era `return { ok:true, unmatched:true }`: o e-mail
  // sumia com HTTP 200, sem log e sem alerta — inclusive a resposta do cliente ao
  // "é só responder este e-mail" que nós mesmos mandamos, e pedido de titular de
  // dados endereçado ao privacidade@, que a LGPD obriga a atender.
  const aut = autenticacaoDe(headers);
  // ENDEREÇO PESSOAL DA EQUIPE (23/09, decisão do dono): tarcisio@ e afins são caixa de uma
  // PESSOA — vão para a caixa dela (privada), encadeados ao envio original quando vêm no
  // `+token` do reply-to, e não abrem chamado. Comunicação (contato@/suporte@…) segue abaixo.
  if (!caso) {
    const pessoal = await enderecoPessoal(destinatarios(data, headers));
    if (pessoal) {
      let respostaDe = null;
      if (pessoal.token) {
        const ro = await sb(`email_caixa?resposta_token=eq.${encodeURIComponent(pessoal.token)}&dono=eq.${pessoal.user_id}&select=id&limit=1`);
        if (ro.ok) respostaDe = ((await ro.json().catch(() => []))[0] || {}).id || null;
        else console.error('[caixa] busca do envio original HTTP', ro.status);
      }
      const spamMotivo = pessoal.token && respostaDe ? null : await motivoDeSpam(remetente(data).endereco, headers, aut);
      // #414 (19/12): resposta ao "Contato" mandado ao leiloeiro de um LOTE → documento anexado vira anexo do lote.
      if (pessoal.token && respostaDe) {
        const rc = await sb(`caso_emails_enviados?resposta_token=eq.${encodeURIComponent(pessoal.token)}&destino=eq.leiloeiro&imovel_id=not.is.null&select=imovel_id,enviado_por&limit=1`);
        const [env] = rc.ok ? await rc.json().catch(() => []) : [];
        if (!rc.ok) console.error('[caixa] envio ao leiloeiro HTTP', rc.status, '— resposta fica só na caixa');
        if (env?.imovel_id) {
          return await arquivarRespostaLeiloeiro(
            { id: null, contato: true, imovel_id: env.imovel_id, user_id: env.enviado_por || pessoal.user_id, itens_pedidos: [], anexos_recebidos: 0, chamado_id: null },
            data, headers, messageId, pessoal.token,
            { aut, respostaDe, dono: pessoal.user_id, caixa: pessoal.endereco, pasta: 'entrada' });
        }
      }
      const caixaId = await registrarNaCaixa(data, headers, messageId,
        { aut, respostaDe, dono: pessoal.user_id, caixa: pessoal.endereco, pasta: spamMotivo ? 'spam' : 'entrada', spamMotivo });
      if (!caixaId) return json({ error: 'nao_foi_possivel_registrar' }, 500); // Resend reentrega
      return json({ ok: true, pessoal: true, resposta_de: respostaDe, caixa_id: caixaId });
    }
  }
  if (!caso) {
    // Spam só se decide no ramo de ATENDIMENTO: o do jurídico já foi casado por token secreto
    // (juridico+<token>@) ou pelo Message-ID que nós mesmos enviamos — isso é prova mais forte
    // que SPF/DKIM de um escritório com DNS mal configurado.
    // Resposta na conversa cliente × advogado vem com o nosso token secreto: mesma prova do ramo jurídico.
    // Sem isso, escritório com DNS mal configurado teria a resposta presa no spam e o cliente sem retorno.
    const tokFio = extrairTokenSuporte(data, headers);
    let fioDeAdvogado = false;
    if (tokFio) {
      const rf = await sb(`chamados?email_token=eq.${encodeURIComponent(tokFio)}&tipo=eq.${TIPO_JURIDICO_CLIENTE}&select=id&limit=1`);
      if (!rf.ok) return json({ error: 'consulta_falhou' }, 500); // Resend reentrega
      fioDeAdvogado = (await rf.json()).length > 0;
    }
    const spamMotivo = fioDeAdvogado ? null : await motivoDeSpam(remetente(data).endereco, headers, aut);
    const caixaId = await registrarNaCaixa(data, headers, messageId, { pasta: spamMotivo ? 'spam' : 'entrada', spamMotivo, aut });
    if (spamMotivo) {
      console.warn('[inbound-atendimento] SPAM — não abre chamado:', spamMotivo);
      return json({ ok: true, spam: true, motivo: spamMotivo, caixa_id: caixaId });
    }
    return await encaminharParaAtendimento(data, headers, messageId, caixaId);
  }
  const caixaJur = await registrarNaCaixa(data, headers, messageId, { aut });

  // CASO JÁ ARREMATADO (02/12, arena): no pós-arremate o advogado/despachante manda GUIA, PARCELA, AUTO e CARTA no
  // mesmo fio — não é parecer. Antes, qualquer resposta aqui era compilada como parecer pré-arremate e o caso voltava
  // para "jurídico concluído". Agora só liga o e-mail ao caso; o caso-documentos-cron lê e organiza a pasta.
  // Decide pela ETAPA do caso (estado nosso), não pelo nome do anexo (texto do remetente).
  if (['arrematado', 'concluido'].includes(String(caso.status_etapa || ''))) {
    if (!caixaJur) return json({ error: 'nao_foi_possivel_registrar' }, 500); // Resend reentrega
    const rl = await sb(`email_caixa?id=eq.${caixaJur}`, { method: 'PATCH', prefer: 'return=representation', body: { caso_id: caso.id } });
    const lig = rl.ok ? await rl.json().catch(() => []) : [];
    if (!lig.length) { console.error('[inbound-juridico] pós-arremate: não liguei o e-mail ao caso', caso.id, rl.status); return json({ error: 'vinculo_falhou' }, 500); }
    return json({ ok: true, caso_id: caso.id, pos_arremate: true, caixa_id: caixaJur });
  }

  const corpoBruto = data?.text || data?.html?.replace(/<[^>]+>/g, ' ') || '';
  const devolutiva = limparResposta(corpoBruto);

  // 19/08: a compilação vem para ANTES de qualquer escrita. O caminho antigo de "IA
  // indisponível" mantinha o caso em revisão "para a próxima passada" — mas gravava a
  // auditoria de entrada, e o dedup por message_id descartava a reentrega do Resend como
  // duplicada: a próxima passada NUNCA existia e o parecer ficava órfão (sem veredito
  // estruturado, sem juridico_aprendizado), com nenhum cron para recompilar. Agora, IA
  // fora = 503 SEM efeito colateral → o Resend reentrega com backoff e a tentativa
  // seguinte refaz do zero. A compilação só precisa do texto + relatório preliminar.
  const [docPrel] = await (await sb(`analise_relatorios?caso_id=eq.${encodeURIComponent(caso.id)}&tipo=eq.juridica_preliminar&select=conteudo_md&order=versao.desc&limit=1`)).json();
  const compilado = await compilarComIA(devolutiva, docPrel?.conteudo_md);
  if (compilado?.__falhouIA) {
    console.warn('[inbound-juridico] IA indisponível — 503 para o Resend reentregar (nenhuma escrita feita)', caso.id);
    return json({ ok: false, erro: 'ia_indisponivel_reentregar' }, 503);
  }

  // Anexos do advogado → storage + imovel_anexos
  const anexosSalvos = [];
  // 18/08: o payload do webhook NUNCA traz `content` — o `continue` abaixo pulava TODO
  // anexo do advogado em silêncio (parecer em PDF perdido, sem log). Com a API, o binário
  // é baixado pelo id; `content` fica como caminho legado se um dia voltar a existir.
  // 19/08: os MESMOS tetos do ramo de atendimento (a ofensiva de seguranca achou a
  // assimetria — este ramo subia TODOS os anexos, sem cap de qtd/tamanho/tipo). Gated por
  // conhecer um juridico_token, mas defesa em profundidade: um advogado (ou quem forjar o
  // fio) nao hospeda arquivo arbitrario no nosso bucket.
  for (const att of (data?._anexosApi?.length ? data._anexosApi : (data?.attachments || [])).slice(0, ANEXO_MAX_QTD)) {
    const tamanhoOk = !Number.isFinite(att?.size) || att.size <= ANEXO_MAX_BYTES;
    const tipoOk = TIPO_ANEXO_OK.test(att?.content_type || '');
    if (!tamanhoOk || !tipoOk) { console.error('[inbound-juridico] anexo recusado (tipo/tamanho):', att?.content_type, att?.size); continue; }
    let bytesApi = null;
    if (!att?.content && att?.id) bytesApi = await baixarAnexoApi(data.email_id, att.id);
    if (!att?.content && !bytesApi) continue;
    if (bytesApi && bytesApi.length > ANEXO_MAX_BYTES) { console.error('[inbound-juridico] anexo excede 10MB apos download'); continue; }
    const salvo = await uploadAnexo(caso.imovel_id, att, bytesApi);
    if (salvo) {
      anexosSalvos.push(salvo);
      await sb('imovel_anexos', { method: 'POST', prefer: 'return=minimal',
        body: { imovel_id: caso.imovel_id, tipo: 'parecer_juridico', nome: salvo.nome, url: salvo.url, tamanho_kb: salvo.tamanho_kb, criado_por: caso.advogado_id, role_criador: 'advogado' } });
    }
  }

  // (compilado já veio de cima, antes de qualquer escrita — ver comentário no topo do ramo)

  // Persiste parecer em analise_juridica (upsert por caso)
  const resultado = ENUM_RESULT.includes(compilado?.resultado) ? compilado.resultado : null;
  const nivel = ENUM_RISCO.includes(compilado?.nivel_risco) ? compilado.nivel_risco : null;
  const ajPayload = {
    caso_id: caso.id, advogado_id: caso.advogado_id, entregue_em: new Date().toISOString(),
    resultado, nivel_risco: nivel,
    ressalvas: compilado?.ressalvas || null,
    relatorio_md: compilado?.relatorio_md || devolutiva,
    red_flags: Array.isArray(compilado?.red_flags) ? compilado.red_flags : null,
  };
  const [ajExist] = await (await sb(`analise_juridica?caso_id=eq.${encodeURIComponent(caso.id)}&select=id&limit=1`)).json();
  if (ajExist) await sb(`analise_juridica?id=eq.${ajExist.id}`, { method: 'PATCH', prefer: 'return=minimal', body: ajPayload });
  else await sb('analise_juridica', { method: 'POST', prefer: 'return=minimal', body: ajPayload });

  // Aprendizado: divergências
  for (const d of (compilado?.divergencias || [])) {
    await sb('juridico_aprendizado', { method: 'POST', prefer: 'return=minimal',
      body: { caso_id: caso.id, imovel_id: caso.imovel_id, campo: d.campo || null, valor_ia: d.valor_ia || null, valor_advogado: d.valor_advogado || null, observacao: d.observacao || null } });
  }

  // Atualiza o caso (o ramo de IA indisponível já saiu com 503 lá em cima, antes de
  // qualquer escrita — chegou aqui, a compilação é real).
  await sb(`casos?id=eq.${caso.id}`, { method: 'PATCH', prefer: 'return=minimal',
    body: { status_etapa: 'juridico_concluido', juridico_status: 'publicado' } });

  // Auditoria do e-mail recebido
  await sb('juridico_emails', { method: 'POST', prefer: 'return=minimal',
    body: { caso_id: caso.id, direcao: 'entrada', message_id: messageId, in_reply_to: headers['in-reply-to'] || null, de: data?.from?.address || data?.from || null, para: `juridico+${token || ''}`, assunto: data?.subject || null, corpo: devolutiva, anexos: anexosSalvos.map(a => ({ nome: a.nome })) } });

  // Publica no chat interno (analista/admin)
  let [chamado] = await (await sb(`chamados?caso_id=eq.${encodeURIComponent(caso.id)}&segmento=eq.interno&select=id&limit=1`)).json();
  if (!chamado) {
    const refCurto = String(caso.id).split('-')[0].toUpperCase();
    [chamado] = await (await sb('chamados', { method: 'POST', prefer: 'return=representation',
      body: { user_id: null, user_email: null, user_nome: 'Jurídico', titulo: `Jurídico — ${caso.imovel_endereco || refCurto}`, status: 'em_atendimento', segmento: 'interno', caso_id: caso.id } })).json();
  }
  if (chamado?.id) {
    const anexosMsg = anexosSalvos.map(a => ({ tipo: 'arquivo', url: a.url, nome: a.nome }));
    await sb('chamados_mensagens', { method: 'POST', prefer: 'return=minimal',
      body: { chamado_id: chamado.id, autor_id: caso.advogado_id, autor_nome: 'Advogado', autor_tipo: 'advogado', conteudo: devolutiva, anexos: anexosMsg } });
    const resumo = resultado ? `Resultado: ${resultado.replace('_', ' ')}${nivel ? ` · risco ${nivel}` : ''}` : 'parecer registrado';
    await sb('chamados_mensagens', { method: 'POST', prefer: 'return=minimal',
      body: { chamado_id: chamado.id, autor_tipo: 'sistema', autor_nome: 'Sistema', conteudo: `✅ Parecer jurídico recebido e compilado (${resumo}). Caso movido para "jurídico concluído".`, anexos: [] } });
  }

  return json({ ok: true, caso_id: caso.id, resultado, divergencias: (compilado?.divergencias || []).length });
}
