/**
 * LEITURA DA ÍNTEGRA DOS AUTOS (17/12, dono: "ideal pedir ao jurídico para baixar o processo completo ao concluir
 * uma arrematação para complementar esse aprendizado").
 *
 * O casos-acompanhamento-cron pede ao escritório a cópia integral do processo quando a carta de arrematação chega.
 * A resposta entra na caixa, o caso-documentos-cron classifica o anexo como `autos_processo` — mas lá o documento
 * só ganha um resumo de 2 frases, e acima de 12 MB nem isso. Aqui ele é lido de verdade, uma vez:
 *   1. texto do PDF pela camada de texto (pdf-parse, custo zero de IA). Autos escaneados (sem camada) NÃO vão
 *      para leitura por imagem: centenas de páginas custariam caro; ficam `sem_texto`, com o motivo gravado;
 *   2. o texto é cortado em partes (até MAX_PARTES × TAM_PARTE caracteres) e cada parte vai ao modelo barato
 *      (Haiku) pedindo LIÇÕES GERAIS (valem para outros imóveis) e os marcos do processo;
 *   3. as lições entram em juridico_aprendizado (fonte 'autos'), que o gerar-documental já injeta no prompt.
 * Estado e prova em caso_autos_leitura (uma linha por documento). Chamado pelo caso-aprendizado-cron, 1 por rodada
 * (o projeto está no teto de 100 crons da Vercel: não cabe cron próprio).
 */
import { carregarPDFParse } from './_pdf-safe.js';
import { iaTexto } from './_claude.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const hdr = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
const sb  = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: { ...hdr, ...(opts.headers || {}) } });
const MAX_BYTES = 80 * 1024 * 1024;
const TAM_PARTE = 120_000;
const MAX_PARTES = 6;

async function ler(path) {
  const r = await sb(path);
  if (!r.ok) throw new Error(`leitura ${path.split('?')[0]} HTTP ${r.status}`);
  return r.json();
}

const SISTEMA = `Você é o analista jurídico de uma assessoria de leilões de imóveis. Recebe um TRECHO da cópia integral de um processo em que um imóvel foi arrematado. Extraia LIÇÕES GERAIS que ajudem a avaliar OUTROS imóveis antes do lance (riscos que o edital ou a matrícula não mostravam, exigências de cartório, prazos reais, incidentes, quem pagou o quê) e os marcos do processo. Responda SOMENTE com JSON válido:
{"marcos":[{"data":"AAAA-MM-DD ou null","fato":"o que aconteceu, em uma frase"}],"licoes":[{"tema":"palavra_chave","licao":"regra reaproveitável, sem nomes, números de processo, matrícula ou endereço","recorte":"geral|uf"}]}
Regras: no máximo 8 marcos e 6 lições por trecho. Lição só com base no que o trecho mostra; nada de conhecimento genérico de manual. Sem nomes de pessoas.`;

async function textoDoPdf(buf) {
  const PDFParse = await carregarPDFParse();
  const parser = new PDFParse({ data: buf });
  try {
    const r = await parser.getText();
    return { texto: String(r?.text || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(), paginas: Number(r?.total || r?.pages?.length || 0) || null };
  } finally { await parser.destroy().catch(() => {}); }
}

async function registrar(linha) {
  const r = await sb('caso_autos_leitura?on_conflict=caso_doc_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify({ ...linha, lido_em: new Date().toISOString() }) });
  const ok = r.ok ? await r.json().catch(() => []) : [];
  if (!ok.length) console.error(`[autos] não registrei a leitura de ${linha.caso_doc_id}: HTTP ${r.status}`);
}

/** Lê o próximo `autos_processo` ainda não lido. → resumo do que fez (ou null se não havia nada). */
export async function lerProximosAutos({ seco = false, licoesExistentes = [] } = {}) {
  const docs = await ler('caso_documentos?tipo=eq.autos_processo&storage_path=not.is.null&select=id,caso_id,nome,storage_path&order=criado_em.asc&limit=20');
  if (!docs.length) return null;
  const feitos = new Set((await ler(`caso_autos_leitura?caso_doc_id=in.(${docs.map((d) => d.id).join(',')})&status=neq.reler&select=caso_doc_id`)).map((x) => x.caso_doc_id));
  const d = docs.find((x) => !feitos.has(x.id));
  if (!d) return null;

  const base = { caso_doc_id: d.id, caso_id: d.caso_id };
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/documentos/${d.storage_path}`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
  if (!r.ok) { if (!seco) await registrar({ ...base, status: 'falhou', motivo: `storage HTTP ${r.status}` }); return { doc: d.id, erro: `storage HTTP ${r.status}` }; }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_BYTES) { if (!seco) await registrar({ ...base, status: 'grande_demais', motivo: `${Math.round(buf.length / 1048576)} MB` }); return { doc: d.id, erro: 'grande demais' }; }
  if (!/\.pdf$/i.test(d.nome || '') && buf.subarray(0, 4).toString() !== '%PDF') {
    if (!seco) await registrar({ ...base, status: 'sem_texto', motivo: 'não é PDF' });
    return { doc: d.id, erro: 'não é PDF' };
  }
  let lido;
  try { lido = await textoDoPdf(buf); }
  catch (e) { if (!seco) await registrar({ ...base, status: 'falhou', motivo: `pdf-parse: ${String(e?.message || e).slice(0, 160)}` }); return { doc: d.id, erro: 'pdf ilegível' }; }
  if (lido.texto.length < 2000) {
    if (!seco) await registrar({ ...base, status: 'sem_texto', paginas: lido.paginas, chars: lido.texto.length, motivo: 'PDF sem camada de texto (escaneado): leitura por imagem não feita por custo' });
    return { doc: d.id, erro: 'sem camada de texto' };
  }

  const [caso] = await ler(`casos?id=eq.${d.caso_id}&select=imovel_id,tipo_leilao`);
  const lote = /^[0-9a-f-]{36}$/i.test(String(caso?.imovel_id || '')) ? (await ler(`imoveis_leilao?id=eq.${caso.imovel_id}&select=estado,modalidade`))[0] : null;
  const uf = lote?.estado || null;
  const modalidade = lote?.modalidade || caso?.tipo_leilao || null;

  // Partes espalhadas pelo processo inteiro (início, meio e fim), não só as primeiras páginas.
  const total = lido.texto.length;
  const n = Math.min(MAX_PARTES, Math.ceil(total / TAM_PARTE));
  const passo = n > 1 ? (total - TAM_PARTE) / (n - 1) : 0;
  const partes = Array.from({ length: n }, (_, i) => lido.texto.slice(Math.round(i * passo), Math.round(i * passo) + TAM_PARTE));
  const ja = licoesExistentes.slice(0, 40).map((l) => `- ${l}`).join('\n');
  const licoes = []; const marcos = []; let falhas = 0;
  for (const [i, p] of partes.entries()) {
    const ia = await iaTexto({ system: SISTEMA, prompt: `Trecho ${i + 1} de ${n} (UF ${uf || '?'}, modalidade ${modalidade || '?'}).\nLições que já temos (não repita):\n${ja}\n\n${p}`, maxTokens: 1500, primario: 'claude', timeoutMs: 90000 });
    const t = ia?.texto || '';
    let j = null;
    try { j = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch { j = null; }
    if (!j) { falhas++; console.warn(`[autos] doc ${d.id} parte ${i + 1}: IA ${ia ? 'fora do formato' : 'indisponível'}`); continue; }
    for (const m of (Array.isArray(j.marcos) ? j.marcos : []).slice(0, 8)) if (m?.fato) marcos.push(`${m.data || '?'} · ${String(m.fato).slice(0, 200)}`);
    for (const l of (Array.isArray(j.licoes) ? j.licoes : []).slice(0, 6)) if (l?.licao) licoes.push(l);
  }
  if (falhas === n) { if (!seco) await registrar({ ...base, status: 'falhou', paginas: lido.paginas, chars: total, partes: n, motivo: 'IA falhou em todas as partes' }); return { doc: d.id, erro: 'IA falhou' }; }

  const vistas = new Set();
  const linhas = licoes.filter((l) => { const k = String(l.licao).toLowerCase().slice(0, 80); if (vistas.has(k)) return false; vistas.add(k); return true; })
    .slice(0, 15).map((l) => ({
      caso_id: d.caso_id, imovel_id: caso?.imovel_id || null, fonte: 'autos',
      uf: l.recorte === 'geral' ? null : uf, modalidade,
      campo: `licao_autos:${String(l.tema || 'geral').slice(0, 60)}`, valor_ia: null,
      valor_advogado: String(l.licao).replace(/\s*[—–]\s*/g, ', ').slice(0, 600),
      observacao: `aprendido da cópia integral do processo (${n} parte(s) lidas de ${total} caracteres) pelo caso-aprendizado-cron`,
    }));
  if (seco) return { doc: d.id, partes: n, chars: total, marcos, licoes: linhas };
  if (linhas.length) {
    const g = await sb('juridico_aprendizado', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(linhas) });
    const gravadas = g.ok ? await g.json() : [];
    if (gravadas.length !== linhas.length) throw new Error(`gravar lições dos autos HTTP ${g.status}`);
  }
  await registrar({ ...base, status: 'ok', paginas: lido.paginas, chars: total, partes: n, licoes: linhas.length,
    linha_tempo: marcos.slice(0, 40).join('\n'), motivo: falhas ? `${falhas} de ${n} parte(s) sem resposta da IA` : null });
  return { doc: d.id, partes: n, licoes: linhas.length, marcos: marcos.length };
}
