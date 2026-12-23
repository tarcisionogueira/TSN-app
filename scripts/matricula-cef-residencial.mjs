/**
 * MATRÍCULA DA CAIXA PELO APARELHO DE CASA (23/12, dono: "pode usar o celular para ter acesso").
 *
 * O PDF /editais/matricula/<UF>/<num>.pdf é público e abre em 2 s no navegador de qualquer pessoa, mas a Caixa responde
 * 403 à Vercel e ao GitHub. Resultado medido: 11 de 11 relatórios de imóvel da Caixa em 30 dias saíram com a área do
 * anúncio, sem ler a matrícula, e a fila `cef_matricula_fila` não capturava nada em dezembro (7 de 7 com erro).
 *
 * Roda dentro de `celular-tarefas.mjs` (a cada 5 min). Um GET simples por documento, sem navegador e sem seguir
 * redirecionamento: se vier desafio ou bloqueio, PARA e espera 1 h. Não tentamos resolver desafio (decisão de 30/11).
 */
import './lib/env-runner.mjs';
import { pathToFileURL } from 'node:url';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
const BUCKET = 'documentos';
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
export const NAO_PUBLICADA = 'nao_publicada';           // 404 da própria Caixa: resposta definitiva
export const SEM_ACESSO = 'nenhum_documento_capturado'; // recusa/bloqueio: vale tentar de novo por aqui
const MAX_BYTES = 20 * 1024 * 1024;

/** Endereço do PDF, ou null quando faltam UF ou número. */
export function urlMatricula(uf, hdniip) {
  const u = String(uf || '').trim().toUpperCase(), n = String(hdniip || '').replace(/\D/g, '');
  return /^[A-Z]{2}$/.test(u) && n.length >= 6 ? `https://venda-imoveis.caixa.gov.br/editais/matricula/${u}/${n}.pdf` : null;
}

/** 'pdf' | 'nao_publicada' | 'sem_acesso': só `%PDF-` conta como documento; página de erro nunca é salva. */
export function desfecho(status, buf) {
  if (status === 404) return NAO_PUBLICADA;
  if (status === 200 && buf?.length >= 5000 && buf.length <= MAX_BYTES && buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  return 'sem_acesso';
}

async function sb(path, opts = {}) {
  const r = await fetch(`${SB}/${path}`, { ...opts, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
  return r;
}
// `sb` já lança em resposta não-2xx: aqui o corpo só é lido depois de conferido.
async function sbJson(path, opts) { const r = await sb(path, opts); return r.json(); }
const marcar = (id, campos) => sb(`rest/v1/cef_matricula_fila?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(campos) });

/** O banco aceita UMA matrícula por imóvel. Arquivo que já existe (inclusive o anexado à mão) nunca é trocado. */
export const jaTemArquivo = (anexo) => !!anexo?.storage_path;
const anexoAtual = async (imovelId) => (await sbJson(`rest/v1/imovel_anexos?imovel_id=eq.${imovelId}&tipo=eq.matricula&select=id,storage_path&limit=1`))[0] || null;

async function salvar(imovelId, buf, origem, ja) {
  const path = `casos/${imovelId}/matricula_cef_auto.pdf`;
  await sb(`storage/v1/object/${BUCKET}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-upsert': 'true' }, body: buf });
  const { signedURL } = await sbJson(`storage/v1/object/sign/${BUCKET}/${path}`, { method: 'POST', body: JSON.stringify({ expiresIn: 31536000 }) });
  const linha = { imovel_id: imovelId, tipo: 'matricula', nome: 'Matrícula (CEF, automática).pdf', url: signedURL ? `${SB}/storage/v1${signedURL}` : null,
    storage_path: path, origem_url: origem, tamanho_kb: Math.round(buf.length / 1024), role_criador: 'sistema' };
  await sb(`rest/v1/imovel_anexos${ja ? `?id=eq.${ja.id}` : ''}`, { method: ja ? 'PATCH' : 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(linha) });
}

export async function drenarMatriculasCef({ lote = 10 } = {}) {
  const corte = new Date(Date.now() - 3600000).toISOString();
  const filtro = `or=(status.eq.pendente,and(status.eq.erro,erro.eq.${SEM_ACESSO},or(processado_em.is.null,processado_em.lt.${corte})))`;
  const fila = await sbJson(`rest/v1/cef_matricula_fila?${filtro}&select=id,imovel_id,hdniip,tentativas&order=criado_em.desc&limit=${lote}`);
  const r = { fila: fila.length, salvas: 0, ja_tinham: 0, falhas: 0, nao_publicadas: 0, sem_acesso: 0 };
  const agora = () => new Date().toISOString();
  for (const item of fila) try {
    const ja = await anexoAtual(item.imovel_id);
    if (jaTemArquivo(ja)) { await marcar(item.id, { status: 'ok', erro: null, processado_em: agora() }); r.ja_tinham++; continue; }
    const [im] = await sbJson(`rest/v1/imoveis_leilao?id=eq.${item.imovel_id}&select=estado&limit=1`);
    const url = urlMatricula(im?.estado, item.hdniip);
    if (!url) { await marcar(item.id, { status: 'erro', erro: 'sem UF ou número do imóvel', processado_em: agora() }); continue; }
    let status = 0, buf = null;
    try {
      const resp = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': UA, Accept: 'application/pdf,*/*' }, signal: AbortSignal.timeout(40000) });
      status = resp.status;
      if (status === 200) buf = Buffer.from(await resp.arrayBuffer());
    } catch (e) { console.warn(`[matricula-cef] ${item.imovel_id}: rede ${String(e?.message || e).slice(0, 80)}`); }
    const d = desfecho(status, buf);
    const tentativas = (item.tentativas || 0) + 1;
    if (d === 'pdf') {
      await salvar(item.imovel_id, buf, url, ja);
      await marcar(item.id, { status: 'ok', erro: null, tentativas, processado_em: agora() });
      r.salvas++;
    } else if (d === NAO_PUBLICADA) {
      await marcar(item.id, { status: 'erro', erro: NAO_PUBLICADA, tentativas, processado_em: agora() });
      r.nao_publicadas++;
    } else {
      await marcar(item.id, { status: 'erro', erro: SEM_ACESSO, tentativas, processado_em: agora() });
      r.sem_acesso++;
      console.warn(`[matricula-cef] ${item.imovel_id}: a Caixa não entregou o PDF (HTTP ${status}); paro aqui e tento em 1 h`);
      break;
    }
    await new Promise((ok) => setTimeout(ok, 1500));
  } catch (e) { // um imóvel com problema não pode travar a fila inteira
    r.falhas++; r.motivo = String(e?.message || e).slice(0, 200);
    await marcar(item.id, { status: 'erro', erro: `falha ao guardar: ${r.motivo}`.slice(0, 300), processado_em: agora() });
  }
  return r;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!SB || !KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(2); }
  drenarMatriculasCef().then((r) => console.log('[matricula-cef]', JSON.stringify(r))).catch((e) => { console.error(e.message); process.exit(1); });
}
