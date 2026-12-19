/**
 * POST /api/baixar-doc
 * Baixa um documento de uma URL e salva no Supabase Storage (bucket: documentos).
 * Nunca armazena apenas a URL — sempre o arquivo em si.
 *
 * Body: { url, tipo, imovel_id, caso_id?, nome?, data_leilao? }
 * Resposta: { storage_path, url_publica, anexo_id }
 *
 * Acesso: planos pagos (top2, assessorado, clube) + staff
 */

export const config = { runtime: 'edge' };

import { getAuthUser } from './_auth.js';
import { hostPermitido, fetchExternoSeguro } from './_allowed-hosts.js';
import { fetchViaBrightData } from './_brightdata.js';
import { refererExigido } from './_foto-hotlink.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const BUCKET       = 'documentos';
const ROLES_PAGOS  = ['top2', 'assessorado', 'clube', 'analista', 'advogado', 'admin'];
const MAX_BYTES    = 20 * 1024 * 1024; // 20 MB

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(opts.headers || {}),
    },
  });
}

function storage(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/storage/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      ...(opts.headers || {}),
    },
  });
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });

  const user = await getAuthUser(req);
  if (!user) return new Response(JSON.stringify({ error: 'Não autenticado' }), { status: 401 });

  // Verifica perfil e plano
  const perfRes = await sb(`perfis?id=eq.${user.id}&select=role`);
  const [perfil] = await perfRes.json();
  if (!perfil || !ROLES_PAGOS.includes(perfil.role)) {
    return new Response(JSON.stringify({ error: 'Plano não permite armazenamento de documentos' }), { status: 403 });
  }

  let body;
  try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: 'JSON inválido' }), { status: 400 }); }

  const { url, tipo = 'outro', imovel_id, caso_id, nome, data_leilao } = body;
  if (!url || !imovel_id) {
    return new Response(JSON.stringify({ error: 'url e imovel_id são obrigatórios' }), { status: 400 });
  }
  // 19/10 (bug bounty): `tipo` ia cru para imovel_anexos. Com `carta_arrematacao` + `matricula_registrada`
  // qualquer plano pago encerrava a assessoria de OUTRO cliente (concluir_assessorias_entregues), e com
  // `guia_parcela` entrava na fila de parcelas. Documento do arremate só pelo upload-anexo, que tem o gate.
  if (!['matricula', 'edital', 'regras_venda', 'outro'].includes(tipo)) {
    return new Response(JSON.stringify({ error: 'tipo inválido' }), { status: 400 });
  }
  // SEGURANÇA: imovel_id vai cru no caminho do Storage (casos/${imovel_id}/...). Sem
  // validar, um "../" manipularia a chave. Exige UUID (mesma guarda do upload-anexo).
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(imovel_id))) {
    return new Response(JSON.stringify({ error: 'imovel_id inválido' }), { status: 400 });
  }
  // Anti-SSRF: só baixa de hosts de leiloeiros/CEF na whitelist exata
  if (!hostPermitido(url)) {
    return new Response(JSON.stringify({ error: 'Domínio não permitido' }), { status: 403 });
  }

  // Pentest 19/12 (#738 c): a cópia é COMPARTILHADA entre os clientes do imóvel, então a 1ª conta paga
  // escolhia o que os outros iam ler (qualquer arquivo de um host liberado). Agora, se o lote existe no
  // acervo, a URL tem que ser um dos links de documento que o coletor gravou para ELE.
  {
    const loteRes = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovel_id)}&select=link_edital,link_matricula,link_regras_venda,url_lote,anexos&limit=1`);
    if (!loteRes.ok) {
      console.error('[baixar-doc] leitura do lote falhou', loteRes.status);
      return new Response(JSON.stringify({ error: 'Não consegui conferir o imóvel agora. Tente em instantes.' }), { status: 503 });
    }
    const [lote] = await loteRes.json().catch(() => []);
    if (lote) {
      const conhecidos = JSON.stringify(lote);
      const alvo = String(url).trim();
      if (!conhecidos.includes(alvo) && !conhecidos.includes(alvo.replace(/\//g, '\\/'))) {
        return new Response(JSON.stringify({ error: 'Este link não é um documento deste imóvel.' }), { status: 403 });
      }
    }
  }

  // Dedup: 1 cópia compartilhada por imóvel. Se já existe esse tipo de doc para o
  // imóvel (com arquivo no bucket), reusa — sem novo download nem custo.
  const jaRes = await sb(`imovel_anexos?imovel_id=eq.${encodeURIComponent(imovel_id)}&tipo=eq.${encodeURIComponent(tipo)}&storage_path=not.is.null&select=id,url,storage_path&limit=1`);
  if (jaRes.ok) {
    const existentes = await jaRes.json().catch(() => []);
    if (Array.isArray(existentes) && existentes[0]) {
      const e = existentes[0];
      return new Response(JSON.stringify({ storage_path: e.storage_path, url_publica: e.url, anexo_id: e.id, reused: true }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  // Baixa o arquivo da URL original
  let fileBuffer, contentType, fileName;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    // SSRF (17/09, achado de auditoria): `hostPermitido` só valida a URL inicial — um 302
    // do próprio host permitido para 169.254.169.254/10.x/localhost passava batido com
    // `redirect:'follow'` cru. `fetchExternoSeguro` revalida CADA hop (mesmo padrão já usado
    // em enriquecer-lote.js/gerar-analise.js/etc.).
    // CDN com Referer exigido (HASTAPÚBLICA/cdnhp): sem ele é 403 garantido — e o fallback PAGO também.
    const ref = refererExigido(url);
    let resp = await fetchExternoSeguro(url, { signal: ctrl.signal, ...(ref ? { headers: { Referer: ref } } : {}) }).catch(() => null);
    clearTimeout(timer);

    // Fallback: a fonte bloqueou o IP do servidor (ex.: Caixa bloqueia a Vercel).
    // Tenta via Bright Data Web Unlocker (respeitando o teto semanal). Se BD não
    // estiver configurado ou o teto for atingido, retorna null e mantém o erro.
    if (!resp || !resp.ok) {
      const bd = await fetchViaBrightData(url, ref ? { headers: { Referer: ref } } : {});
      if (bd && bd.ok) resp = bd;
    }
    if (!resp || !resp.ok) throw new Error(`HTTP ${resp?.status || 'falha'} ao baixar ${url}`);

    contentType = resp.headers.get('content-type') || 'application/octet-stream';

    // Verifica tamanho
    const cl = resp.headers.get('content-length');
    if (cl && parseInt(cl) > MAX_BYTES) throw new Error('Arquivo excede 20 MB');

    fileBuffer = await resp.arrayBuffer();
    if (fileBuffer.byteLength > MAX_BYTES) throw new Error('Arquivo excede 20 MB');

    // Tipo pelos BYTES, não pelo cabeçalho da origem (pentest 19/12): um host liberado servindo HTML
    // gravava text/html no bucket. Só PDF, imagem e Office mantêm o tipo; o resto vira binário.
    const b = new Uint8Array(fileBuffer.slice(0, 8));
    const magia = b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 ? 'application/pdf'
      : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'image/png'
      : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg'
      : b[0] === 0x50 && b[1] === 0x4b ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : b[0] === 0xd0 && b[1] === 0xcf ? 'application/msword'
      : 'application/octet-stream';
    contentType = magia;

    // Infere extensão
    const ext = contentType.includes('pdf') ? 'pdf'
      : contentType.includes('png') ? 'png'
      : contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg'
      : contentType.includes('word') ? 'docx'
      : 'bin';

    fileName = nome || `${tipo}_${Date.now()}.${ext}`;
  } catch (e) {
    return new Response(JSON.stringify({ error: `Falha ao baixar documento: ${e.message}` }), { status: 422 });
  }

  // Salva no bucket
  const storagePath = `casos/${imovel_id}/${Date.now()}_${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const uploadRes = await storage(`object/${BUCKET}/${storagePath}`, {
    method: 'POST',
    headers: { 'Content-Type': contentType, 'x-upsert': 'true' },
    body: fileBuffer,
  });

  if (!uploadRes.ok) {
    const err = await uploadRes.text();
    console.error('baixar-doc storage erro:', err);
    return new Response(JSON.stringify({ error: 'Erro ao salvar no storage' }), { status: 500 });
  }

  // Bucket privado: gera signed URL de 1 ano (acessível por token, inclusive pelo
  // Anthropic em processar-analise). Fallback para a URL pública se a assinatura falhar.
  let urlPublica = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${storagePath}`;
  try {
    const signRes = await storage(`object/sign/${BUCKET}/${storagePath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 60 * 60 * 24 * 365 }),
    });
    if (signRes.ok) {
      const { signedURL } = await signRes.json();
      if (signedURL) urlPublica = `${SUPABASE_URL}/storage/v1${signedURL}`;
    }
  } catch (_) { /* mantém fallback */ }

  // Registra em imovel_anexos
  const insertRes = await sb('imovel_anexos', {
    method: 'POST',
    body: JSON.stringify({
      imovel_id,
      tipo,
      nome: fileName,
      url: urlPublica,
      storage_path: storagePath,
      origem_url: url,
      data_leilao: data_leilao || null,
      arrematado: false,
      tamanho_kb: Math.round(fileBuffer.byteLength / 1024),
      criado_por: user.id,
    }),
  });

  if (!insertRes.ok) {
    // Remove arquivo do storage se falhar ao registrar
    await storage(`object/${BUCKET}/${storagePath}`, { method: 'DELETE' });
    const err = await insertRes.text();
    console.error('baixar-doc registrar anexo erro:', err);
    return new Response(JSON.stringify({ error: 'Erro ao registrar anexo' }), { status: 500 });
  }

  const [anexo] = await insertRes.json();
  return new Response(JSON.stringify({ storage_path: storagePath, url_publica: urlPublica, anexo_id: anexo.id }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
