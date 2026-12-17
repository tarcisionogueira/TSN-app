/**
 * /api/link-documentos — link para o ASSESSORADO enviar os próprios documentos (dono, 15/12): a equipe copia o link,
 * o cliente abre no celular, escolhe o tipo e manda foto ou arquivo. Cai em `usuario_docs`, no mesmo painel
 * "Doc. pessoais" que a equipe já usa.
 *
 * O código do link é permissão de ENTREGA, nunca de leitura (mesmo modelo de captura-handoff.js): a rota pública só
 * devolve o primeiro nome e os tipos que ESTE link já recebeu. O banco guarda o hash do código.
 *
 *   POST ?acao=criar     (equipe) { user_id, pedidos?, observacao? } → { url, nome, expira_em }
 *     `pedidos` (17/12): tipos que a conferência do registro achou faltando — a página do cliente mostra só
 *     o que falta, em vez de oferecer todos os tipos e receber de novo o que já temos.
 *   POST ?acao=cancelar  (equipe) { user_id }              → cancela todos os links ativos da pessoa
 *   POST ?acao=abrir     (público) { codigo }              → { nome, tipos, recebidos, pedidos, observacao }
 *   POST ?acao=preparar  (público) { codigo, nome, tamanho } → { path, token } para subir direto ao Storage
 *   POST ?acao=confirmar (público) { codigo, path, tipo, descricao? } → confere o arquivo e registra
 *
 * O arquivo vai DIRETO ao Storage (URL assinada) porque o corpo de uma função da Vercel para em ~4,5 MB, e PDF
 * escaneado no celular passa disso.
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { createHash, randomBytes } from 'node:crypto';
import { getUser } from './_auth.js';
import { checkRateLimit, getIP } from './_rate-limit.js';
import { detectarArquivoAceito, FORMATOS_ACEITOS_TXT } from './_tipo-arquivo.js';
import { DOC_PESSOAL_TIPOS, TIPOS_PESSOAL_OK } from './_doc-pessoal-tipos.js';
import { avisarNoCelular } from './_push-equipe.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
const BUCKET = 'documentos';
const ROLES_STAFF = ['admin', 'consultor', 'analista', 'advogado'];
const MAX_BYTES = 20 * 1024 * 1024;
const VALIDADE_DIAS = 15;
const TETO_ENVIOS = 60;
const DESCRICAO_LINK = 'Enviado pelo cliente pelo link';

export const hashCodigo = (c) => createHash('sha256').update(String(c)).digest('hex');
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));

/** Pasta + marca do link: só o código que preparou o envio consegue confirmá-lo. */
export const prefixoDoLink = (userId, hash) => `pessoais/${userId}/link${hash.slice(0, 12)}_`;
export function caminhoDoEnvio(userId, hash, nome, agora = Date.now()) {
  const limpo = String(nome || 'documento').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/\.{2,}/g, '.').slice(-80) || 'documento';
  return `${prefixoDoLink(userId, hash)}${agora}_${limpo}`;
}
export const caminhoEhDoLink = (path, userId, hash) =>
  String(path || '').startsWith(prefixoDoLink(userId, hash)) && /^pessoais\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+$/.test(path);

/** Motivo de o link não valer mais, ou null. */
export function motivoInvalido(l, agora = Date.now()) {
  if (!l) return 'invalido';
  if (l.cancelado_em) return 'cancelado';
  if (!(new Date(l.expira_em).getTime() > agora)) return 'expirado';
  return null;
}
const MSG = {
  invalido: 'Este link não é válido.',
  cancelado: 'Este link foi cancelado.',
  expirado: 'Este link venceu.',
};

const cab = (extra) => ({ apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, ...extra });
const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: cab({ 'Content-Type': 'application/json', ...(opts.headers || {}) }) });
const storage = (path, opts = {}) => fetch(`${SUPABASE_URL}/storage/v1/${path}`, { ...opts, headers: cab(opts.headers) });
async function lerUm(path) {
  const r = await sb(path);
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}`);
  return (await r.json())[0] || null;
}
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';

async function exigirEquipe(req, res) {
  const user = await getUser(req);
  if (!user) { res.status(401).json({ error: 'Não autenticado' }); return null; }
  const p = await lerUm(`perfis?id=eq.${user.id}&select=role`);
  if (!p || !ROLES_STAFF.includes(p.role)) { res.status(403).json({ error: 'Acesso restrito à equipe' }); return null; }
  return user;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'Método não permitido' }); return; }
  if (!SUPABASE_URL || !SERVICE_KEY) { res.status(500).json({ error: 'Servidor não configurado' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  const acao = new URL(req.url, 'http://localhost').searchParams.get('acao');
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    if (acao === 'criar') return await criar(req, res, body);
    if (acao === 'cancelar') return await cancelar(req, res, body);
    if (['abrir', 'preparar', 'confirmar'].includes(acao)) return await publico(req, res, body, acao);
    res.status(400).json({ error: 'Ação desconhecida' });
  } catch (e) {
    console.error('[link-documentos]', acao, e?.message || e);
    res.status(503).json({ error: 'Não consegui concluir agora. Tente de novo em instantes.' });
  }
}

async function criar(req, res, body) {
  const user = await exigirEquipe(req, res); if (!user) return;
  if (!isUuid(body.user_id)) { res.status(400).json({ error: 'Cliente inválido' }); return; }
  const cliente = await lerUm(`perfis?id=eq.${body.user_id}&select=id,nome`);
  if (!cliente) { res.status(404).json({ error: 'Cliente não encontrado' }); return; }
  const pedidos = [...new Set((Array.isArray(body.pedidos) ? body.pedidos : []).filter((t) => TIPOS_PESSOAL_OK.includes(t)))].slice(0, 7);
  const observacao = String(body.observacao || '').trim().slice(0, 300) || null;
  const codigo = randomBytes(16).toString('hex');
  const expira = new Date(Date.now() + VALIDADE_DIAS * 86400_000).toISOString();
  const ins = await sb('link_documentos', {
    method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ codigo_hash: hashCodigo(codigo), user_id: cliente.id, criado_por: user.id, expira_em: expira, pedidos: pedidos.length ? pedidos : null, observacao }),
  });
  if (!ins.ok) throw new Error(`não gravei o link: ${ins.status} ${(await ins.text()).slice(0, 200)}`);
  // O código vai na query (`?c=`) e não na rota: as ferramentas de medição registram só a rota.
  res.status(200).json({ ok: true, url: `${BASE}/#/enviar-documentos?c=${codigo}`, nome: primeiroNome(cliente.nome), expira_em: expira, validade_dias: VALIDADE_DIAS, pedidos, observacao });
}

async function cancelar(req, res, body) {
  const user = await exigirEquipe(req, res); if (!user) return;
  if (!isUuid(body.user_id)) { res.status(400).json({ error: 'Cliente inválido' }); return; }
  const r = await sb(`link_documentos?user_id=eq.${body.user_id}&cancelado_em=is.null&expira_em=gt.${new Date().toISOString()}&select=codigo_hash`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ cancelado_em: new Date().toISOString() }),
  });
  if (!r.ok) throw new Error(`não cancelei: ${r.status}`);
  res.status(200).json({ ok: true, cancelados: (await r.json()).length });
}

async function publico(req, res, body, acao) {
  const rl = await checkRateLimit(`link-docs:${acao}:${getIP(req)}`, 60, 10 * 60_000);
  if (!rl.ok) { res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' }); return; }

  const codigo = String(body.codigo || '');
  const hash = hashCodigo(codigo);
  const link = /^[a-f0-9]{32}$/.test(codigo) ? await lerUm(`link_documentos?codigo_hash=eq.${hash}&select=*`) : null;
  const motivo = motivoInvalido(link);
  if (motivo) { res.status(410).json({ error: MSG[motivo], motivo }); return; }
  const prefixo = prefixoDoLink(link.user_id, hash);

  if (acao === 'abrir') {
    const [perfil, docsR] = await Promise.all([
      lerUm(`perfis?id=eq.${link.user_id}&select=nome`),
      sb(`usuario_docs?user_id=eq.${link.user_id}&url=like.${encodeURIComponent(`${prefixo}*`)}&select=tipo&order=criado_em.asc`),
    ]);
    if (!docsR.ok) throw new Error(`usuario_docs ${docsR.status}`);
    res.status(200).json({ ok: true, nome: primeiroNome(perfil?.nome), tipos: DOC_PESSOAL_TIPOS, recebidos: (await docsR.json()).map((d) => d.tipo), expira_em: link.expira_em,
      pedidos: Array.isArray(link.pedidos) ? link.pedidos.filter((t) => TIPOS_PESSOAL_OK.includes(t)) : [], observacao: link.observacao || '' });
    return;
  }

  if (acao === 'preparar') {
    if (link.envios >= TETO_ENVIOS) { res.status(429).json({ error: 'Este link atingiu o limite de envios. Peça um novo à nossa equipe.' }); return; }
    const tamanho = Number(body.tamanho);
    if (!(tamanho > 0)) { res.status(400).json({ error: 'O arquivo está vazio.' }); return; }
    if (tamanho > MAX_BYTES) { res.status(413).json({ error: 'O arquivo passa de 20 MB. Envie um menor ou uma foto.' }); return; }
    const conta = await sb(`link_documentos?codigo_hash=eq.${hash}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ envios: link.envios + 1 }) });
    if (!conta.ok) throw new Error(`contador ${conta.status}`);
    const path = caminhoDoEnvio(link.user_id, hash, body.nome);
    const s = await storage(`object/upload/sign/${BUCKET}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (!s.ok) throw new Error(`assinatura ${s.status} ${(await s.text()).slice(0, 200)}`);
    const j = await s.json();
    const token = j.token || new URL(j.url, 'http://x').searchParams.get('token');
    if (!token) throw new Error('assinatura sem token');
    res.status(200).json({ ok: true, path, token });
    return;
  }

  // confirmar
  const path = String(body.path || '');
  const tipo = String(body.tipo || '');
  if (!caminhoEhDoLink(path, link.user_id, hash)) { res.status(400).json({ error: 'Envio inválido. Tente de novo.' }); return; }
  if (!TIPOS_PESSOAL_OK.includes(tipo)) { res.status(400).json({ error: 'Escolha o tipo do documento.' }); return; }
  // Toque repetido ou resposta perdida no caminho: o mesmo arquivo não vira dois documentos.
  if (await lerUm(`usuario_docs?url=eq.${encodeURIComponent(path)}&select=id&limit=1`)) { res.status(200).json({ ok: true, tipo }); return; }

  const arq = await storage(`object/${BUCKET}/${path}`);
  if (!arq.ok) { res.status(409).json({ error: 'O arquivo não chegou inteiro. Envie de novo.' }); return; }
  const bytes = new Uint8Array(await arq.arrayBuffer());
  const descartar = async () => {
    const d = await storage(`object/${BUCKET}/${path}`, { method: 'DELETE' });
    if (!d.ok) console.warn('[link-documentos] arquivo recusado ficou no storage:', path, d.status);
  };
  if (bytes.byteLength > MAX_BYTES) { await descartar(); res.status(413).json({ error: 'O arquivo passa de 20 MB. Envie um menor ou uma foto.' }); return; }
  const t = detectarArquivoAceito(bytes, path);
  if (!t.ok) { await descartar(); res.status(415).json({ error: `Não aceitamos esse arquivo: ${t.motivo}. Envie ${FORMATOS_ACEITOS_TXT}.` }); return; }
  // O tipo gravado é o dos BYTES, não o que o aparelho declarou (HTML disfarçado não vira página).
  if ((arq.headers.get('content-type') || '').split(';')[0] !== t.mime.split(';')[0]) {
    const up = await storage(`object/${BUCKET}/${path}`, { method: 'POST', headers: { 'Content-Type': t.mime, 'x-upsert': 'true' }, body: bytes });
    if (!up.ok) throw new Error(`regravar tipo ${up.status}`);
  }

  const extra = String(body.descricao || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const ins = await sb('usuario_docs', {
    method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      user_id: link.user_id, tipo, nome: path.slice(prefixo.length).replace(/^\d+_/, ''), url: path,
      tamanho_kb: Math.max(1, Math.round(bytes.byteLength / 1024)), descricao: extra ? `${extra} · ${DESCRICAO_LINK}` : DESCRICAO_LINK,
    }),
  });
  if (!ins.ok) throw new Error(`usuario_docs ${ins.status} ${(await ins.text()).slice(0, 200)}`);

  const marca = await sb(`link_documentos?codigo_hash=eq.${hash}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ultimo_envio_em: new Date().toISOString() }) });
  if (!marca.ok) console.warn('[link-documentos] não marquei o último envio:', marca.status);
  // Aviso a quem criou o link. `avisarNoCelular` nunca lança; o documento já está salvo.
  if (link.criado_por) {
    const p = await lerUm(`perfis?id=eq.${link.user_id}&select=nome`).catch((e) => { console.warn('[link-documentos] nome:', e.message); return null; });
    const rotulo = DOC_PESSOAL_TIPOS.find(([v]) => v === tipo)[1];
    await avisarNoCelular([link.criado_por], {
      title: '📄 Documento recebido', body: `${p?.nome || 'Cliente'} enviou: ${rotulo}`,
      url: `/#/arrematados?cliente_id=${link.user_id}&nome=${encodeURIComponent(p?.nome || '')}`, tag: `link-docs-${link.user_id}`,
    });
  }
  res.status(200).json({ ok: true, tipo });
}
