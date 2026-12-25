export const config = { runtime: 'nodejs', maxDuration: 300 };
/**
 * /api/ler-documentos — LEITURA ÚNICA dos documentos do lote (23/12). Só o servidor chama (CRON_SECRET): o mercadológico
 * ao começar, e a fila `leitura_pedidos` (relatorio-fila-cron). Função à parte para não disputar o tempo do relatório:
 * se ele terminar antes, a leitura segue e fica guardada para o documental. Ver `_apontamentos.js`.
 */
import { isCronAuthorized } from './_auth.js';
import { fetchExternoSeguro } from './_allowed-hosts.js';
import { urlDocumento } from './_storage.js';
import { normalizarDocumento } from './_doc-normalizar.js';
import { registrarCustoGeracao } from './_uso.js';
import { impressaoDoc, lerDocumento, gravarLeitura, MODELO_LEITURA, MODELO_ANEXO, MODELOS_ACEITOS, modeloPara, filaRapida, serveParaMercado, VERSAO_LEITURA } from './_apontamentos.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const MAX_DOCS = 6;
const TETO_DIA_MICRO = (Number(process.env.LEITURA_DOCS_TETO_USD_DIA) || 10) * 1e6; // freio de custo: passou disso no dia, para até o dia seguinte
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

async function ler(path) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}`);
  const j = await r.json();
  return j;
}

/** Documentos do lote: nossas cópias primeiro, depois os links. Foto, guia e comprovante de parcela ficam fora. */
export function candidatos(im, anexos) {
  const peso = (t, n) => {
    const s = `${t || ''} ${n || ''}`.toLowerCase();
    return /matr/.test(s) ? 0 : /edital/.test(s) ? 1 : /regras/.test(s) ? 2 : /laudo|avalia/.test(s) ? 3 : 4;
  };
  const fora = (a) => /parcela|foto|imagem/i.test(String(a?.tipo || '')) || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(String(a?.url || a?.storage_path || '')) && !/matr|edital/i.test(`${a?.tipo || ''} ${a?.nome || ''}`);
  const guardados = (anexos || []).filter((a) => a.storage_path && !fora(a)).map((a) => ({ rotulo: a.nome || a.tipo, tipo: a.tipo, anexo: a }));
  const http = (u) => /^https?:\/\//i.test(String(u || ''));
  const links = [
    { url: im.link_matricula, rotulo: 'Matrícula', tipo: 'matricula' }, { url: im.link_edital, rotulo: 'Edital', tipo: 'edital' },
    { url: im.link_regras_venda, rotulo: 'Regras de venda', tipo: 'regras_venda' },
    ...(Array.isArray(im.anexos) ? im.anexos : []).filter((a) => !fora(a)).map((a) => ({ url: a?.url, rotulo: a?.nome || 'Anexo', tipo: a?.tipo })),
  ].filter((x) => http(x.url) && !/matricula\.asp|detalhe-imovel\.asp/i.test(x.url));
  const vistos = new Set();
  return [...guardados, ...links]
    .filter((x) => { const k = x.anexo?.storage_path || x.url; if (vistos.has(k)) return false; vistos.add(k); return true; })
    .map((x, i) => ({ ...x, i, peso: peso(x.tipo, x.rotulo) })).sort((a, b) => a.peso - b.peso || a.i - b.i);
}

async function baixar(c) {
  const url = c.anexo ? await urlDocumento(c.anexo) : c.url;
  if (!url) throw new Error('sem endereço');
  const opts = { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(20000) };
  const r = c.anexo ? await fetch(url, opts) : await fetchExternoSeguro(url, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await normalizarDocumento(Buffer.from(await r.arrayBuffer()), { url, contentType: r.headers.get('content-type') || '' });
  // Mesmos cortes do lerDoc do documental: a impressão só casa se o conteúdo for idêntico.
  const um = (x) => (x.kind === 'texto' ? { kind: 'text', text: String(x.texto || '').slice(0, 60000) } : { kind: x.kind, base64: x.base64, mediaType: x.mediaType });
  if (d.kind === 'pacote') return d.itens.map((it) => ({ doc: um(it), rotulo: `${c.rotulo} › ${it.nome || 'arquivo'}`, peso: c.peso }));
  if (d.kind === 'texto' && !d.convertido) throw new Error('é a página do lote, não um documento');
  if (!['pdf', 'imagem', 'texto'].includes(d.kind)) throw new Error(d.motivo || 'formato não legível');
  return [{ doc: um(d), rotulo: c.rotulo, peso: c.peso }];
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) { res.status(401).json({ error: 'Não autorizado' }); return; }
  const T0 = Date.now();
  const { imovelId, modelo: pedido, pedidoId, rapida } = req.body || {};
  if (!/^[0-9a-f-]{36}$/i.test(String(imovelId || ''))) { res.status(400).json({ error: 'imovelId inválido' }); return; }
  const desfecho = async (status, resultado) => {
    if (!Number(pedidoId)) return;
    const r = await fetch(`${SUPABASE_URL}/rest/v1/leitura_pedidos?id=eq.${Number(pedidoId)}`, { method: 'PATCH',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, resultado, concluido_em: new Date().toISOString() }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) console.error('[ler-documentos] desfecho não gravou', pedidoId, r.status);
  };
  const forcado = MODELOS_ACEITOS.includes(pedido) ? pedido : null; // só nos testes comparativos
  try {
    const [[im], anexos, prontas] = await Promise.all([
      ler(`imoveis_leilao?id=eq.${imovelId}&select=id,titulo,tipo,endereco,cidade,estado,modalidade,link_matricula,link_edital,link_regras_venda,anexos&limit=1`),
      ler(`imovel_anexos?imovel_id=eq.${imovelId}&storage_path=not.is.null&select=tipo,nome,url,storage_path&order=criado_em.desc&limit=30`),
      ler(`documento_leituras?imovel_id=eq.${imovelId}&modelo=in.(${forcado || `${MODELO_LEITURA},${MODELO_ANEXO}`})&versao=eq.${VERSAO_LEITURA}&select=hash,modelo,rotulo,tipo,leitura,completa,motivo`),
    ]);
    const hoje = await ler(`documento_leituras?criado_em=gte.${new Date().toISOString().slice(0, 10)}&select=custo_micro&limit=1000`);
    const gastoHoje = hoje.reduce((s, l) => s + (Number(l.custo_micro) || 0), 0);
    if (gastoHoje >= TETO_DIA_MICRO) {
      console.warn('[ler-documentos] teto do dia atingido', (gastoHoje / 1e6).toFixed(2));
      await desfecho('falha', { erro: 'teto de custo do dia atingido' });
      res.status(429).json({ error: 'teto de custo do dia atingido' }); return;
    }
    if (!im) { res.status(404).json({ error: 'Lote não encontrado' }); return; }
    const falhas = [];
    const baixados = (await Promise.all(candidatos(im, anexos).slice(0, 12).map((c) => baixar(c)
      .catch((e) => { falhas.push({ rotulo: c.rotulo, motivo: String(e?.message || e).slice(0, 120) }); return []; })))).flat();
    const porHash = new Map();
    for (const b of baixados) { const h = impressaoDoc(b.doc); if (!porHash.has(h)) porHash.set(h, b); }
    const guardadas = new Map(prontas.map((p) => [`${p.hash}|${p.modelo}`, p]));
    let custo = 0;
    const docs = await Promise.all([...porHash].slice(0, MAX_DOCS).map(async ([hash, b]) => {
      // RÁPIDA (mercadológico): o que o modelo principal já leu vale primeiro; senão lê o barato, e o principal só entra se a
      // leitura barata não servir (vazia, cortada, matrícula com ato pulado). Ver `serveParaMercado`.
      const fila = forcado ? [forcado] : rapida ? filaRapida(b.peso) : [modeloPara(b.peso)];
      const serve = (l) => !rapida || serveParaMercado(l.leitura, l.motivo);
      const jaLidas = [...fila].reverse().map((m) => guardadas.get(`${hash}|${m}`)).filter((l) => l && (!forcado || l.completa));
      const ja = jaLidas.find(serve) || (jaLidas.length === fila.length ? jaLidas[0] : null);
      if (ja) return { ...ja, reaproveitada: true };
      let melhor = jaLidas[0] || null;
      for (const modelo of fila.filter((m) => forcado || !guardadas.has(`${hash}|${m}`))) {
        const t = Date.now();
        try {
          const { leitura, custo: c, motivo } = await lerDocumento(b.doc, im, { rotulo: b.rotulo, modelo, semRaciocinio: b.peso === 0 && modelo === MODELO_ANEXO, timeoutMs: Math.max(10000, 280000 - (Date.now() - T0)) });
          custo += c;
          const linha = { rotulo: String(b.rotulo || '').slice(0, 200), tipo: leitura?.tipoDocumento || null, leitura, completa: !motivo, motivo, custo_micro: c, ms: Date.now() - t };
          await gravarLeitura(imovelId, hash, modelo, linha);
          if (!melhor || leitura) melhor = { hash, modelo, ...linha };
          if (serve(linha)) break;
          console.log('[ler-documentos] a leitura rápida não serviu', JSON.stringify({ imovel: imovelId, modelo, tipo: linha.tipo, motivo }));
        } catch (e) {
          falhas.push({ rotulo: b.rotulo, motivo: `${modelo}: ${String(e?.message || e).slice(0, 180)}` });
        }
      }
      return melhor;
    }));
    const lidos = docs.filter(Boolean);
    if (custo) await registrarCustoGeracao('leitura_documentos', { imovelId, custoMicro: custo, ok: lidos.some((d) => d.completa), meta: { modelo: forcado || (rapida ? 'rapida' : MODELO_LEITURA), docs: lidos.length, falhas: falhas.length,
      ...(rapida ? { recorreuAoPrincipal: lidos.filter((d) => d.modelo === MODELO_LEITURA && !d.reaproveitada).length } : {}) } });
    console.log('[ler-documentos]', JSON.stringify({ imovel: imovelId, modelo: forcado || MODELO_LEITURA, ms: Date.now() - T0, custo, lidos: lidos.map((d) => ({ tipo: d.tipo, completa: d.completa, motivo: d.motivo, atos: d.leitura?.atos?.length || 0, ja: !!d.reaproveitada })), falhas }));
    await desfecho(lidos.length ? 'concluido' : 'falha', { ms: Date.now() - T0, custo, falhas, lidos: lidos.map((d) => ({ tipo: d.tipo, completa: d.completa, motivo: d.motivo })) });
    res.status(200).json({ ok: true, ms: Date.now() - T0, custo, falhas, documentos: lidos.map((d) => ({ rotulo: d.rotulo, tipo: d.tipo, modelo: d.modelo, completa: d.completa, motivo: d.motivo, leitura: d.leitura })) });
  } catch (e) {
    console.error('[ler-documentos] falhou:', e?.message || e);
    await desfecho('falha', { erro: String(e?.message || e).slice(0, 200) }).catch((e2) => console.error('[ler-documentos] desfecho:', e2?.message));
    res.status(500).json({ error: String(e?.message || e).slice(0, 200) });
  }
}
