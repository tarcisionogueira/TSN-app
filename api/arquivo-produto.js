export const config = { runtime: 'edge' };
import { getAuthUser, isCronAuthorized } from './_auth.js';

/**
 * GET /api/arquivo-produto?tipo=ebook&id=<ebook>            → { url } do PDF do e-book
 * GET /api/arquivo-produto?tipo=aula&id=<aula>&i=<posição>  → { url } do material de apoio da aula
 *
 * 29/12 (dono): o cadastro guardava o link ASSINADO POR 10 ANOS numa coluna de leitura pública, e o PDF pago abria sem
 * compra. Agora o cadastro guarda só o caminho (`storage:<pasta>/<arquivo>`, gravado por gatilho) e o link nasce aqui,
 * curto, depois de o banco confirmar o direito da pessoa (as mesmas funções que liberam o leitor e o vídeo).
 *
 * GET ?acao=renovar (só com CRON_SECRET): troca o nome dos arquivos ainda não trocados, o que anula os links antigos.
 */
const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const ANON = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_KEY;
const VALE_S = 7200;
const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));

/** `storage:ebooks/x.pdf` → `ebooks/x.pdf`. Só as duas pastas de produto; qualquer outra coisa → null. Puro. */
export function caminhoDoProduto(valor) {
  const m = String(valor || '').match(/^storage:((?:ebooks|materiais)\/[A-Za-z0-9][A-Za-z0-9._-]*)$/);
  return m ? m[1] : null;
}
/** Nome novo, impossível de adivinhar; null se já foi trocado. Puro. */
export function caminhoRenovado(caminho, aleatorio) {
  const m = String(caminho || '').match(/^(ebooks|materiais)\/(.+?)\.([A-Za-z0-9]+)$/);
  return !m || m[2].startsWith('r-') ? null : `${m[1]}/r-${aleatorio}.${m[3].toLowerCase()}`;
}

const servico = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
async function chamar(path, opts = {}) {
  const r = await fetch(`${SB}${path}`, { headers: servico, ...opts });
  const corpo = await r.text();
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}: ${corpo.slice(0, 160)}`);
  return corpo ? JSON.parse(corpo) : null;
}

async function renovar() {
  const [ebooks, aulas] = await Promise.all([
    chamar('/rest/v1/ebooks_admin?select=id,arquivo_url&arquivo_url=like.storage:*'),
    chamar('/rest/v1/aulas_admin?select=id,materiais&materiais=neq.[]'),
  ]);
  const caminhos = new Set([...ebooks.map((e) => e.arquivo_url), ...aulas.flatMap((a) => (a.materiais || []).map((m) => m.url))].map(caminhoDoProduto).filter(Boolean));
  const saida = [];
  for (const antigo of caminhos) {
    const novo = caminhoRenovado(antigo, crypto.randomUUID().replace(/-/g, ''));
    if (!novo) { saida.push({ pasta: antigo.split('/')[0], situacao: 'ja_trocado' }); continue; }
    const mover = (de, para) => chamar('/storage/v1/object/move', { method: 'POST', body: JSON.stringify({ bucketId: 'documentos', sourceKey: de, destinationKey: para }) });
    await mover(antigo, novo);
    try {
      for (const e of ebooks.filter((x) => caminhoDoProduto(x.arquivo_url) === antigo)) {
        await chamar(`/rest/v1/ebooks_admin?id=eq.${e.id}`, { method: 'PATCH', body: JSON.stringify({ arquivo_url: `storage:${novo}` }) });
      }
      for (const a of aulas.filter((x) => (x.materiais || []).some((m) => caminhoDoProduto(m.url) === antigo))) {
        a.materiais = a.materiais.map((m) => (caminhoDoProduto(m.url) === antigo ? { ...m, url: `storage:${novo}` } : m));
        await chamar(`/rest/v1/aulas_admin?id=eq.${a.id}`, { method: 'PATCH', body: JSON.stringify({ materiais: a.materiais }) });
      }
      saida.push({ pasta: antigo.split('/')[0], situacao: 'trocado' });
    } catch (e) {
      await mover(novo, antigo);   // o cadastro não mudou: devolve o arquivo ao nome que ele ainda aponta
      throw e;
    }
  }
  return saida;
}

export default async function handler(req) {
  if (req.method !== 'GET') return json({ error: 'Method not allowed' }, 405);
  if (!SB || !ANON || !SERVICE) return json({ error: 'Storage não configurado' }, 500);
  const q = new URL(req.url, 'http://x').searchParams;
  try {
    if (q.get('acao') === 'renovar') {
      if (!isCronAuthorized(req)) return json({ error: 'Não autorizado' }, 401);
      return json({ ok: true, arquivos: await renovar() });
    }
    const user = await getAuthUser(req);
    if (!user?.id) return json({ error: 'Entre na sua conta para abrir o arquivo.' }, 401);
    const id = q.get('id');
    if (!isUuid(id)) return json({ error: 'id inválido' }, 400);

    let valor = null;
    if (q.get('tipo') === 'ebook') {
      // Com o token DA PESSOA: quem decide o direito é a função do banco (devolve nulo para quem não tem).
      const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
      valor = await chamar('/rest/v1/rpc/obter_arquivo_ebook', { method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_id: id }) });
    } else if (q.get('tipo') === 'aula') {
      const pode = await chamar('/rest/v1/rpc/aula_pode_assistir', { method: 'POST', body: JSON.stringify({ p_aula: id, p_user: user.id }) });
      if (pode === true) valor = (await chamar(`/rest/v1/aulas_admin?id=eq.${id}&select=materiais`))?.[0]?.materiais?.[Number(q.get('i')) || 0]?.url;
    } else return json({ error: 'tipo inválido' }, 400);

    if (!valor) return json({ error: 'Este arquivo não está liberado na sua conta.' }, 403);
    const caminho = caminhoDoProduto(valor);
    if (!caminho) return /^https:\/\//i.test(valor) ? json({ url: valor }) : json({ error: 'Arquivo indisponível' }, 404);   // link externo cadastrado
    const s = await chamar(`/storage/v1/object/sign/documentos/${caminho}`, { method: 'POST', body: JSON.stringify({ expiresIn: VALE_S }) });
    if (!s?.signedURL) throw new Error('assinatura sem URL');
    return json({ url: `${SB}/storage/v1${s.signedURL}` });
  } catch (e) {
    console.error('[arquivo-produto]', e?.message || e);
    return json({ error: 'Não consegui abrir o arquivo agora. Tente de novo em instantes.' }, 502);
  }
}
