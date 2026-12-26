export const config = { runtime: 'nodejs', maxDuration: 300 };
/**
 * /api/triagem-retomada-cron — triagem por IA dos veículos escondidos por estarem (ou poderem estar) com o executado
 * (06/12, pedido do dono: "se identificarmos isso e a IA triar esses carros, podemos incluir um filtro específico").
 *
 * Por execução: até TRIAGEM_RETOMADA_POR_RODADA veículos (padrão 8), respeitando TRIAGEM_RETOMADA_MAX_DIA (padrão 40)
 * — Claude Haiku, com o Gemini de reserva. Candidatos: ativos, `indefinido`, origem judicial ou não identificada, com
 * leilão por vir, ainda não triados (falha é tentada de novo depois de 3 dias).
 *
 * Lê a descrição do lote e até 3 documentos (auto de penhora/laudo antes do edital), extrai os fatos de posse com a IA
 * (api/_triagem-retomada.js), confere cada prova contra o texto e aplica a régua A/B/C. Grava em
 * `veiculo_retomada_triagem` — tabela interna; o cliente não vê nada daqui até existir o filtro e a seção do relatório.
 *
 * Falha da IA, PDF ilegível ou texto insuficiente NUNCA viram nota: ficam com `nota` nula e `erro` preenchido.
 */
import { isCronAuthorized } from './_auth.js';
import { iaLeve } from './_claude.js';
import { carregarPDFParse } from './_pdf-safe.js';
import { anexosParaLer, trechoDoDocumento, montarPedidoTriagem, lerJsonResposta, validarFatos, notaDaRetomada } from './_triagem-retomada.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const POR_RODADA = Number(process.env.TRIAGEM_RETOMADA_POR_RODADA || 8);
const MAX_DIA = Number(process.env.TRIAGEM_RETOMADA_MAX_DIA || 40);
const PRAZO_MS = 240000;
const MAX_PDF = 12 * 1024 * 1024;

const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...opts, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
});

async function lerJson(path) {
  const r = await sb(path);
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
  return r.json();
}

async function contarHoje() {
  const hoje = new Date().toISOString().slice(0, 10);
  const r = await sb(`veiculo_retomada_triagem?atualizado_em=gte.${hoje}&select=veiculo_id`, { headers: { Prefer: 'count=exact', Range: '0-0' } });
  if (!r.ok) throw new Error(`contagem do dia HTTP ${r.status}`);
  const total = Number(String(r.headers.get('content-range') || '').split('/')[1]);
  if (!Number.isFinite(total)) throw new Error('contagem do dia ilegível');   // não sabe quanto gastou = não gasta
  return total;
}

async function textoDoPdf(url, PDFParse) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BidPro/1.0)' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`http_${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error('nao_e_pdf');
  if (buf.length > MAX_PDF) throw new Error('pdf_grande');
  const p = new PDFParse({ data: buf });
  try { return String((await p.getText())?.text || ''); } finally { await p.destroy?.(); }
}

async function gravar(linha) {
  const r = await sb('veiculo_retomada_triagem?on_conflict=veiculo_id', {
    method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({ ...linha, atualizado_em: new Date().toISOString() }),
  });
  if (!r.ok) throw new Error(`gravar triagem HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
  const rows = await r.json();
  if (!Array.isArray(rows) || !rows.length) throw new Error('gravar triagem: nenhuma linha devolvida');
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) { res.status(401).json({ error: 'não autorizado' }); return; }
  const inicio = Date.now();
  const resumo = { triados: 0, A: 0, B: 0, C: 0, falhas: 0, emPatio: 0, motivoParada: null };
  try {
    const feitosHoje = await contarHoje();
    const cabe = Math.min(POR_RODADA, MAX_DIA - feitosHoje);
    if (cabe <= 0) { resumo.motivoParada = `teto do dia (${MAX_DIA})`; res.status(200).json({ ok: true, ...resumo }); return; }

    const agoraIso = new Date().toISOString();
    const cand = await lerJson('veiculos_leilao?ativo=eq.true&status_patio=eq.indefinido&origem_venda=in.(judicial,nao_identificado)'
      + `&or=(data_leilao.is.null,data_leilao.gt.${agoraIso})&order=data_leilao.asc.nullslast&limit=150`
      + '&select=id,titulo,marca,modelo,ano_modelo,ano_fabricacao,placa,chassi,renavam,cidade,estado,descricao,anexos,valor_minimo,valor_fipe');
    if (!cand.length) { resumo.motivoParada = 'sem candidatos'; res.status(200).json({ ok: true, ...resumo }); return; }
    const ja = await lerJson(`veiculo_retomada_triagem?veiculo_id=in.(${cand.map((c) => c.id).join(',')})&select=veiculo_id,nota,atualizado_em`);
    const tresDias = Date.now() - 3 * 864e5;
    const feito = new Set(ja.filter((t) => t.nota || Date.parse(t.atualizado_em) > tresDias).map((t) => t.veiculo_id));
    const fila = cand.filter((c) => !feito.has(c.id)).slice(0, cabe);

    let PDFParse = null;
    try { PDFParse = await carregarPDFParse(); } catch (e) { console.error('[triagem-retomada] pdf-parse não carregou:', String(e?.message || e).slice(0, 120)); }
    const cachePdf = new Map();
    for (const v of fila) {
      if (Date.now() - inicio > PRAZO_MS) { resumo.motivoParada = 'prazo da função'; break; }
      const blocos = [];
      const desc = String(v.descricao || '').replace(/\s+/g, ' ').trim();
      if (desc.length >= 80) blocos.push({ rotulo: 'Descrição do lote (site do leiloeiro)', texto: desc });
      const errosDoc = [];
      for (const a of anexosParaLer(v.anexos)) {
        if (!cachePdf.has(a.url)) {
          try { cachePdf.set(a.url, { t: PDFParse ? await textoDoPdf(a.url, PDFParse) : null, e: PDFParse ? null : 'pdf_parse_indisponivel' }); }
          catch (e) { cachePdf.set(a.url, { t: null, e: String(e?.message || e).slice(0, 60) }); }
        }
        const { t, e } = cachePdf.get(a.url);
        if (!t) { errosDoc.push(`${a.nome || 'doc'}: ${e}`); continue; }
        const tr = trechoDoDocumento(t, v);
        if (tr) blocos.push({ rotulo: `${a.nome || a.tipo || 'Documento'} (${tr.como})`, texto: tr.texto });
        else errosDoc.push(`${a.nome || 'doc'}: lote não achado no documento`);
      }
      const temDoc = blocos.some((b) => !b.rotulo.startsWith('Descrição'));
      const base = { veiculo_id: v.id, fonte_texto: temDoc ? 'edital' : 'descricao' };
      if (!temDoc && desc.length < 300) {
        await gravar({ ...base, nota: null, motivos: [], fatos: null, situacao: null, modelo: null, erro: `texto insuficiente${errosDoc.length ? ` (${errosDoc.join('; ')})` : ''}`.slice(0, 300) });
        resumo.falhas++; continue;
      }
      const { system, user } = montarPedidoTriagem(v, blocos);
      let resp = null;
      try {
        resp = await iaLeve({
          method: 'POST', headers: { 'x-api-key': process.env.CLAUDE_KEY || '', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', system, messages: [{ role: 'user', content: user }], max_tokens: 1500 }),
        }, { timeoutMs: 45000, retries: 0 });
      } catch (e) { console.error('[triagem-retomada] IA fora:', e?.message || e); }
      const j = resp?.ok ? await resp.json().catch(() => null) : null;
      const bruto = lerJsonResposta(j?.content?.[0]?.text);
      if (!bruto) {
        await gravar({ ...base, nota: null, motivos: [], fatos: null, situacao: null, modelo: j?.model || null, erro: resp?.ok ? 'resposta da IA sem JSON válido' : `IA não respondeu${resp ? ` (HTTP ${resp.status})` : ''}` });
        resumo.falhas++; continue;
      }
      const fonte = blocos.map((b) => b.texto).join(' ');
      const { fatos, situacao } = validarFatos(bruto, fonte);
      const { nota, motivos, emPatio, desconto } = notaDaRetomada(fatos, v);
      await gravar({ ...base, nota, motivos, fatos: { ...fatos, em_patio: emPatio, desconto_fipe: desconto, docs_com_erro: errosDoc }, situacao, modelo: j?.model || null, erro: null });
      resumo.triados++; resumo[nota]++; if (emPatio) resumo.emPatio++;
    }
    resumo.motivoParada = resumo.motivoParada || 'rodada completa';
    const hb = await sb('rpc/registrar_heartbeat', { method: 'POST', body: JSON.stringify({ p_chave: 'triagem_retomada', p_detalhe: JSON.stringify(resumo) }) });
    if (!hb.ok) console.error('[triagem-retomada] heartbeat não gravado: HTTP', hb.status);
    res.status(200).json({ ok: true, ...resumo });
  } catch (e) {
    console.error('[triagem-retomada] falhou:', e?.message || e);
    res.status(500).json({ ok: false, erro: String(e?.message || e).slice(0, 300), ...resumo });
  }
}
