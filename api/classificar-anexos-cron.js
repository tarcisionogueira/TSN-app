export const config = { runtime: 'nodejs', maxDuration: 300 };
/**
 * /api/classificar-anexos-cron — o que cada anexo É, pelo CONTEÚDO (06/12, pedido do dono: "faça a
 * identificação pelo conteúdo"). Lê as 2 primeiras páginas do PDF que já está no NOSSO storage com o
 * classificador de 05/10 (api/_doc-tipo.js, sem IA, custo zero) e grava `tipo_conteudo`.
 *
 * Por que importa: o documental lê no máx. 10 anexos guardados, ordenados por tipo (matrícula/edital/laudo
 * na frente). Matrícula guardada como 'outro' ia para o fim da fila e podia ficar fora da leitura — e a tela
 * pedia ao cliente um documento que o lote tinha.
 *
 * Quando o lote ainda não tem o tipo (índice único: 1 edital e 1 matrícula por lote), promove `tipo` também.
 * Laudo não tem índice único e é promovido sempre. Agendado pelo GitHub Actions (vercel.json no teto de 100).
 *
 * Falha de LEITURA (download, pdf.js) não é "documento indefinido": não marca a linha como lida, e 3 falhas
 * seguidas param a rodada com erro — se o pdf.js quebrar, nada é carimbado como lido (13/10: o worker fora do
 * pacote fez toda leitura de PDF falhar em silêncio por 3 semanas).
 */
import { isCronAuthorized } from './_auth.js';
import { tipoPorConteudoPdf } from './_doc-tipo.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const POR_RODADA = Number(process.env.CLASSIFICAR_ANEXOS_POR_RODADA || 60);
const PRAZO_MS = 230000;
const MAX_BYTES = 12 * 1024 * 1024;
const PROMOVE = new Set(['matricula', 'edital', 'laudo']);

const H = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...opts, headers: { ...H, 'Content-Type': 'application/json', ...(opts.headers || {}) },
});

async function marcar(id, campos) {
  const r = await sb(`imovel_anexos?id=eq.${id}`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ ...campos, conteudo_lido_em: new Date().toISOString() }),
  });
  if (!r.ok) return { ok: false, status: r.status, corpo: (await r.text().catch(() => '')).slice(0, 160) };
  const rows = await r.json();
  return { ok: Array.isArray(rows) && rows.length === 1, status: r.status };
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) { res.status(401).json({ error: 'não autorizado' }); return; }
  const inicio = Date.now();
  const resumo = { lidos: 0, porTipo: {}, promovidos: 0, jaTinhaTipo: 0, falhasLeitura: 0, motivoParada: null };
  try {
    const rf = await sb('rpc/anexos_para_classificar', { method: 'POST', body: JSON.stringify({ p_limite: POR_RODADA }) });
    if (!rf.ok) throw new Error(`fila HTTP ${rf.status}: ${(await rf.text().catch(() => '')).slice(0, 160)}`);
    const fila = await rf.json();
    if (!Array.isArray(fila)) throw new Error('fila ilegível');
    if (!fila.length) resumo.motivoParada = 'fila vazia';

    let falhasSeguidas = 0;
    for (const a of fila) {
      if (Date.now() - inicio > PRAZO_MS) { resumo.motivoParada = 'prazo da função'; break; }
      if ((a.tamanho_kb || 0) * 1024 > MAX_BYTES) { await marcar(a.id, { tipo_conteudo: 'grande' }); resumo.porTipo.grande = (resumo.porTipo.grande || 0) + 1; continue; }

      const caminho = String(a.storage_path).split('/').map(encodeURIComponent).join('/');
      let buf = null;
      try {
        const r = await fetch(`${SUPABASE_URL}/storage/v1/object/documentos/${caminho}`, { headers: H, signal: AbortSignal.timeout(30000) });
        if (r.ok) buf = Buffer.from(await r.arrayBuffer());
        else console.error('[classificar-anexos] download HTTP', r.status, a.id);
      } catch (e) { console.error('[classificar-anexos] download falhou:', a.id, String(e?.message || e).slice(0, 80)); }
      if (!buf) {
        resumo.falhasLeitura++;
        if (++falhasSeguidas >= 3) throw new Error('3 downloads seguidos falharam — rodada interrompida');
        continue;
      }

      let tipoConteudo;
      if (buf.subarray(0, 5).toString() !== '%PDF-') tipoConteudo = 'nao_pdf';
      else if (buf.length > MAX_BYTES) tipoConteudo = 'grande';
      else {
        const { tipo, cabeca, erro } = await tipoPorConteudoPdf(buf, { comTexto: true });
        // 22/12: ARQUIVO defeituoso (o pdf.js abriu e o arquivo não é um PDF válido) é desfecho do arquivo, não do leitor:
        // marca 'pdf_invalido' e sai da fila. Antes ele ficava sem marca e voltava no topo de toda rodada; três desses
        // seguidos (os mais novos da fila) derrubavam o freio abaixo e a classificação parou com 500+ anexos atrás.
        if (cabeca === '(falha de leitura)' && /invalid pdf structure|bad xref|invalid xref|password|encrypted|unexpected end|no pdf header|invalid root/i.test(String(erro || ''))) {
          const mi = await marcar(a.id, { tipo_conteudo: 'pdf_invalido' });
          if (!mi.ok) throw new Error(`gravar ${a.id} (pdf_invalido): HTTP ${mi.status} ${mi.corpo || 'nenhuma linha alterada'}`);
          resumo.porTipo.pdf_invalido = (resumo.porTipo.pdf_invalido || 0) + 1;
          continue;
        }
        if (cabeca === '(falha de leitura)') {   // o pdf.js não abriu: não é "indefinido", é "não consegui ler"
          resumo.falhasLeitura++;
          if (++falhasSeguidas >= 3) throw new Error('3 PDFs seguidos sem leitura — pdf.js quebrado? rodada interrompida');
          continue;
        }
        tipoConteudo = tipo || (cabeca ? 'indefinido' : 'sem_texto');
      }
      falhasSeguidas = 0;
      resumo.lidos++;
      resumo.porTipo[tipoConteudo] = (resumo.porTipo[tipoConteudo] || 0) + 1;

      // Promove o tipo; o índice único recusa (409) quando o lote já tem edital/matrícula — fica só o tipo_conteudo.
      if (PROMOVE.has(tipoConteudo)) {
        const p = await marcar(a.id, { tipo_conteudo: tipoConteudo, tipo: tipoConteudo });
        if (p.ok) { resumo.promovidos++; continue; }
        if (p.status !== 409) console.error('[classificar-anexos] promoção recusada:', a.id, p.status, p.corpo);
        else resumo.jaTinhaTipo++;
      }
      const m = await marcar(a.id, { tipo_conteudo: tipoConteudo });
      if (!m.ok) throw new Error(`gravar ${a.id}: HTTP ${m.status} ${m.corpo || 'nenhuma linha alterada'}`);
    }
    resumo.motivoParada = resumo.motivoParada || 'rodada completa';
    const hb = await sb('rpc/registrar_heartbeat', { method: 'POST', body: JSON.stringify({ p_chave: 'classificar_anexos', p_detalhe: JSON.stringify(resumo) }) });
    if (!hb.ok) console.error('[classificar-anexos] heartbeat não gravado: HTTP', hb.status);
    res.status(200).json({ ok: true, ...resumo });
  } catch (e) {
    console.error('[classificar-anexos] falhou:', e?.message || e);
    res.status(500).json({ ok: false, erro: String(e?.message || e).slice(0, 300), ...resumo });
  }
}
