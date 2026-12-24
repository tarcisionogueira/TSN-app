/**
 * /api/veiculo-anexo — documentos da arrematação de veículo (24/12).
 *
 * POST   { caso_id, tipo, nome, storage_path, descricao?, visivel_cliente? } → registra o arquivo que a tela acabou de
 *        subir em documentos/veiculos/{caso_id}/ e, se visível, enfileira o aviso ao cliente. Admin/analista.
 *        O arquivo vai do navegador DIRETO para o Storage: função da Vercel não recebe corpo de 20 MB.
 *        Aqui ele é conferido pelos BYTES (PDF/JPG/PNG/HEIC) e pelo tamanho; reprovado = apagado do Storage.
 * DELETE { anexo_id } → apaga arquivo e registro. Só admin.
 */
export const config = { runtime: 'edge' };

import { getUser } from './_auth.js';
import { detectarArquivoAceito } from './_tipo-arquivo.js';
import { emailDocumentoVeiculo } from './_veiculo-anexo-email.js';
import { VEICULO_DOC_LABEL, VEICULO_DOC_MAX_BYTES } from '../src/utils/veiculoDocs.js';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXT_OK = ['pdf', 'jpg', 'png', 'heic'];
const MIME_OK = ['application/pdf', 'image/jpeg', 'image/png', 'image/heic'];

const json = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } });
const auth = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const sb = (path, opts = {}) => fetch(`${SB}/rest/v1/${path}`, {
  ...opts, signal: AbortSignal.timeout(10000), headers: { ...auth, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(opts.headers || {}) },
});
const objeto = (path, opts = {}) => fetch(`${SB}/storage/v1/object/documentos/${path.split('/').map(encodeURIComponent).join('/')}`, {
  ...opts, signal: AbortSignal.timeout(20000), headers: { ...auth, ...(opts.headers || {}) },
});

/** true = o arquivo não está mais lá (apagado agora ou já ausente). */
async function apagarArquivo(path) {
  const r = await objeto(path, { method: 'DELETE' });
  if (r.ok) return true;
  const corpo = await r.text().catch(() => '');
  if (r.status === 404 || /not.?found/i.test(corpo)) return true;
  console.error('[veiculo-anexo] arquivo não apagado:', r.status, corpo.slice(0, 200));
  return false;
}

/** Confere tipo (bytes) e tamanho do que está no Storage. */
async function conferirArquivo(path) {
  const r = await objeto(path, { headers: { Range: 'bytes=0-8191' } });
  if (!r.ok) return { ok: false, status: 502, motivo: `Não consegui ler o arquivo enviado (HTTP ${r.status}). Tente de novo.` };
  const total = Number(String(r.headers.get('content-range') || '').split('/')[1] || (r.status === 200 ? r.headers.get('content-length') : NaN));
  const mime = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const leitor = r.body.getReader();
  const { value } = await leitor.read();
  leitor.cancel().catch(() => { /* só o começo interessa */ });
  if (!Number.isFinite(total)) return { ok: false, status: 502, motivo: 'Não consegui conferir o tamanho do arquivo. Tente de novo.' };
  if (total > VEICULO_DOC_MAX_BYTES) return { ok: false, status: 413, motivo: 'Arquivo acima de 20 MB.' };
  const t = detectarArquivoAceito(value || new Uint8Array());
  if (!t.ok || !EXT_OK.includes(t.ext) || !MIME_OK.includes(mime)) return { ok: false, status: 415, motivo: 'Formato não aceito. Envie PDF, JPG, PNG ou HEIC.' };
  return { ok: true };
}

/** Enfileira o aviso. Devolve { email } ou { aviso } (o documento já está salvo: falha aqui não o desfaz). */
async function avisarCliente(caso) {
  if (!caso.cliente_id) return { aviso: 'Caso sem cliente vinculado: ninguém foi avisado por e-mail.' };
  try {
    const [ru, rp] = await Promise.all([
      fetch(`${SB}/auth/v1/admin/users/${caso.cliente_id}`, { headers: auth, signal: AbortSignal.timeout(10000) }),
      sb(`perfis?id=eq.${caso.cliente_id}&select=nome&limit=1`),
    ]);
    if (!ru.ok) throw new Error(`leitura do e-mail do cliente HTTP ${ru.status}`);
    const u = await ru.json();
    const destino = String((u?.user || u)?.email || '').trim().toLowerCase();
    if (!destino) return { aviso: 'O cliente não tem e-mail cadastrado: ninguém foi avisado.' };
    const nome = rp.ok ? (await rp.json())?.[0]?.nome : ''; // sem o nome o e-mail sai com "Olá!"
    const m = emailDocumentoVeiculo({ nome, veiculo: caso.titulo });
    const r = await sb('rpc/veiculo_anexo_enfileirar_email', { method: 'POST', body: JSON.stringify({
      p_caso: caso.id, p_user: caso.cliente_id, p_destinatario: destino, p_assunto: m.assunto, p_html: m.html, p_texto: m.texto }) });
    if (!r.ok) throw new Error(`fila HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
    return { email: (await r.json()) === true ? 'enfileirado' : 'agrupado' };
  } catch (e) {
    console.error('[veiculo-anexo] aviso ao cliente não enfileirado:', e?.message || e);
    return { aviso: 'Documento salvo, mas o aviso por e-mail ao cliente não foi enfileirado.' };
  }
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (!['POST', 'DELETE'].includes(req.method)) return json({ error: 'Method not allowed' }, 405);
  if (!SB || !KEY) return json({ error: 'Storage não configurado' }, 500);
  const user = await getUser(req);
  if (!user) return json({ error: 'Não autenticado' }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); }

  try {
    const rP = await sb(`perfis?id=eq.${user.id}&select=role,funcao_equipe&limit=1`);
    if (!rP.ok) return json({ error: 'Não foi possível verificar seu acesso agora. Tente de novo.' }, 502);
    const [perfil] = await rP.json();
    const tem = (f) => perfil?.role === f || perfil?.funcao_equipe === f; // mesma régua de eh_funcao()

    if (req.method === 'DELETE') {
      if (!tem('admin')) return json({ error: 'Só o administrador pode excluir documentos.' }, 403);
      if (!UUID.test(String(body?.anexo_id || ''))) return json({ error: 'anexo_id inválido' }, 400);
      const rA = await sb(`veiculo_caso_anexos?id=eq.${body.anexo_id}&select=id,storage_path&limit=1`);
      if (!rA.ok) return json({ error: 'Não consegui ler o documento. Tente de novo.' }, 502);
      const [anexo] = await rA.json();
      if (!anexo) return json({ error: 'Documento não encontrado.' }, 404);
      // Arquivo primeiro: se falhar, o registro continua na lista e dá para tentar de novo (nada fica órfão).
      if (!await apagarArquivo(anexo.storage_path)) return json({ error: 'O arquivo não pôde ser apagado. Nada foi excluído.' }, 502);
      const rD = await sb(`veiculo_caso_anexos?id=eq.${anexo.id}`, { method: 'DELETE' });
      const apagados = rD.ok ? await rD.json() : [];
      if (!apagados.length) return json({ error: 'O arquivo foi apagado, mas o registro não. Tente excluir de novo.' }, 502);
      return json({ ok: true });
    }

    if (!tem('admin') && !tem('analista')) return json({ error: 'Acesso restrito à equipe.' }, 403);
    const casoId = String(body?.caso_id || '');
    const path = String(body?.storage_path || '');
    if (!UUID.test(casoId)) return json({ error: 'caso_id inválido' }, 400);
    // Só a pasta DESTE caso, no formato que a tela gera: o caminho é lido e, se reprovado, apagado com a service key.
    if (!new RegExp(`^veiculos/${casoId}/[0-9a-f-]{36}-[A-Za-z0-9._-]+$`).test(path)) return json({ error: 'storage_path inválido' }, 400);
    if (!Object.hasOwn(VEICULO_DOC_LABEL, String(body?.tipo))) return json({ error: 'tipo inválido' }, 400);

    const [rC, rJa] = await Promise.all([
      sb(`veiculo_casos?id=eq.${casoId}&select=id,cliente_id,titulo&limit=1`),
      sb(`veiculo_caso_anexos?storage_path=eq.${encodeURIComponent(path)}&select=id&limit=1`),
    ]);
    if (!rC.ok || !rJa.ok) return json({ error: 'Não consegui ler o caso. Tente de novo.' }, 502);
    const [ja] = await rJa.json();
    if (ja) return json({ ok: true, anexo_id: ja.id, ja_existia: true });
    const [caso] = await rC.json();
    if (!caso) { await apagarArquivo(path); return json({ error: 'Caso não encontrado.' }, 404); }

    const conf = await conferirArquivo(path);
    if (!conf.ok) { await apagarArquivo(path); return json({ error: conf.motivo }, conf.status); }

    const visivel = body.visivel_cliente !== false;
    const ins = await sb('veiculo_caso_anexos', { method: 'POST', body: JSON.stringify({
      caso_id: casoId, tipo: body.tipo, storage_path: path, visivel_cliente: visivel, enviado_por: user.id,
      nome: String(body.nome || 'documento').trim().slice(0, 200) || 'documento',
      descricao: String(body.descricao || '').trim().slice(0, 300) || null }) });
    const [anexo] = ins.ok ? await ins.json() : [];
    if (!anexo) {
      console.error('[veiculo-anexo] insert falhou:', ins.status, ins.ok ? '' : (await ins.text().catch(() => '')).slice(0, 300));
      await apagarArquivo(path);
      return json({ error: 'Não foi possível registrar o documento. Tente de novo.' }, 502);
    }
    return json({ ok: true, anexo_id: anexo.id, ...(visivel ? await avisarCliente(caso) : {}) });
  } catch (e) {
    console.error('[veiculo-anexo]', e?.message || e);
    return json({ error: 'Falha ao processar o documento. Tente de novo.' }, 500);
  }
}
