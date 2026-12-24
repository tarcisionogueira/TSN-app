#!/usr/bin/env node
/**
 * LEILÕES RN — FEED PRÓPRIO (30/11). O leiloeiro saiu da plataforma Soleon em 28/10 e respondeu ao nosso pedido de
 * conexão com um feed: https://www.leiloesrn.com.br/feed/lotes.json (543 lotes). Desde a migração o coletor Soleon
 * enumerava 0 e os 26 lotes ativos no acervo ficaram parados com praças de outubro.
 *
 * O QUE ENTRA: só os lotes PRÓPRIOS (modalidade LEILAO_JUDICIAL, ~30). Os outros ~513 são a vitrine da Comprei (venda
 * direta da PGFN) que eles revendem — esses já chegam pela fonte COMPREI, direto da origem; importar daqui seria
 * duplicar o acervo com o link de um intermediário.
 * Imóveis em imoveis_leilao. Veículos e "Diversos" ficam de fora nesta versão (o feed os traz; ligar depois se valer).
 *
 * DESLIGAMENTO: o feed é o catálogo INTEIRO do leiloeiro (`total` = tamanho da lista). Lote ativo da LEILOESRN que não
 * está no feed como imóvel disponível sai com `sumiu_da_fonte` — inclusive os 26 antigos da era Soleon (ids
 * `leiloesrn_<n>`, link /item/<n>/detalhes, que o site novo não tem mais). Só desliga com o feed lido e coerente.
 *
 * Env: LEILOESRN_DRYRUN (default '1' = não grava).
 */
import './lib/env-runner.mjs';
import { createClient } from '@supabase/supabase-js';
import { montarDocumentos, docsDoHtml } from './lib/docs-do-lote.mjs';
import { registrarSaude } from './_saude-fonte.mjs';
import { inferirTipo, extrairArea } from './lib/leilaopro-parse.mjs';
import { montarRowDom } from './lib/dom-parse-util.mjs';

const FEED = 'https://www.leiloesrn.com.br/feed/lotes.json';
const FONTE = 'LEILOESRN';
const TENANT = { fonte: FONTE, leiloeiro: 'Leilões RN (Stella Araújo Zanatta)' };
const DRYRUN = process.env.LEILOESRN_DRYRUN !== '0';
const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
if (!SB_URL || !SB_KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }
const supabase = createClient(SB_URL, SB_KEY);

// Data no fuso de Brasília (o feed manda ISO em UTC: "2026-12-07T12:00:00.000Z" = 09h do dia 07).
const diaBR = (iso) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t - 3 * 3600000).toISOString().slice(0, 10) : null; };
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };

/** Lote do feed → linha de imoveis_leilao, ou { motivo } quando não entra. Exportada para o teste. */
export function loteParaRow(l) {
  if (l?.modalidade === 'COMPREI_PGFN') return { motivo: 'vitrine Comprei (vem pela fonte COMPREI)' };
  if (l?.categoria !== 'Imóveis') return { motivo: `categoria ${l?.categoria || '?'}` };
  if (/suspens|cancelad|encerrad|arrematad|vendid/i.test(l.status || '')) return { motivo: `status ${l.status}` };
  const id = String(l.id || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!id || !/^https?:\/\//.test(l.url || '')) return { motivo: 'sem id ou url' };
  const pracas = (Array.isArray(l.pracas) ? l.pracas : [])
    .map((p) => ({ data: diaBR(p.dataHora), valor: num(p.valor) })).filter((p) => p.valor > 0)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)));
  // VENDA DIRETA depois das praças (3 lotes de Caicó em 30/11: praças de 20/10 e 20/11, status "Venda direta"): o lote
  // segue à venda, sem data — mesmo formato dos ~10 mil de venda direta do acervo (modalidade venda_direta, sem data).
  // Com as datas vencidas ele seria desligado como praça vencida estando à venda.
  const vendaDireta = /venda direta/i.test(l.status || '');
  const p1 = vendaDireta ? { data: null, valor: num(l.lanceMinimoAtual) || pracas[pracas.length - 1]?.valor || 0 }
    : (pracas[0] || { data: diaBR(l.dataLeilao), valor: num(l.lanceMinimoAtual) });
  const p2 = vendaDireta ? null : (pracas[1] || null);
  // Título: o feed às vezes manda a descrição inteira da matrícula como título (Caicó: 700+ caracteres).
  const bruto = String(l.titulo || '').replace(/\s+/g, ' ').trim();
  const titulo = bruto.length > 160 ? `${bruto.slice(0, 160).replace(/\s+\S*$/, '')}…` : bruto;
  const det = {
    titulo, cidade: l.cidade || null, estado: /^[A-Z]{2}$/.test(l.uf || '') ? l.uf : null,
    valor_avaliacao: num(l.avaliacao) || p1.valor, valor_minimo: p1.valor,
    modalidade: vendaDireta ? 'venda_direta' : 'judicial', area_m2: extrairArea(bruto, l.descricao || '') || 0,
    descricao: String(l.descricao || '').slice(0, 8000) || null,
    link_edital: /^https?:\/\//.test(l.edital || '') ? l.edital : null,
    link_foto: (Array.isArray(l.fotos) ? l.fotos : []).find((f) => /^https?:\/\//.test(f)) || null,
    data_leilao: p1.data, data_leilao_2: p2?.data || null,
  };
  if (!(det.valor_minimo > 0)) return { motivo: 'sem valor' };
  // Tipo pelo texto do título (inteiro); a subcategoria do feed ("Comercial", "Residencial") só desempata quando o texto
  // não diz nada — somada sempre, "Residencial" virava "casa" num "parte de terra" (o regex de casa vem antes do de terreno).
  const tipoDe = (_t, u) => { const t = inferirTipo(bruto, u); return t !== 'outros' ? t : inferirTipo(`${bruto} ${l.subcategoria || ''}`, u); };
  const row = montarRowDom(l.url, det, TENANT, id, tipoDe);
  return { row: { ...row, valor_minimo_2: p2?.valor || null, numero_processo: l.processo || null, endereco: l.enderecoResumido || null } };
}

async function main() {
  console.log(`LEILÕES RN ${DRYRUN ? '(DRY-RUN — não grava)' : '(GRAVANDO)'} · feed ${FEED}`);
  const r = await fetch(FEED, { headers: { 'User-Agent': 'Mozilla/5.0 (BidPro Brasil; +https://bidprobrasil.com.br)' }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`feed HTTP ${r.status}`);
  const j = await r.json();
  const lotes = Array.isArray(j?.lotes) ? j.lotes : null;
  if (!lotes || !lotes.length || (j.total && j.total !== lotes.length)) throw new Error(`feed incoerente (total ${j?.total}, lista ${lotes?.length})`);
  const proprios = lotes.filter((l) => l.modalidade !== 'COMPREI_PGFN');
  const rows = [], motivos = {};
  for (const l of proprios) {
    const { row, motivo } = loteParaRow(l);
    if (row) rows.push(row); else motivos[motivo] = (motivos[motivo] || 0) + 1;
  }
  console.log(`feed: ${lotes.length} lotes · ${proprios.length} próprios · ${rows.length} imóveis prontos · fora: ${JSON.stringify(motivos)}`);
  // DOCUMENTOS (24/12): o feed só traz o edital; matrícula e auto de penhora estão na página do lote.
  for (const row of rows) {
    try {
      const p = await fetch(row.url_lote, { headers: { 'User-Agent': 'Mozilla/5.0 (BidPro Brasil; +https://bidprobrasil.com.br)' }, signal: AbortSignal.timeout(30000) });
      if (!p.ok) throw new Error(`HTTP ${p.status}`);
      const d = montarDocumentos(docsDoHtml(await p.text()));
      Object.assign(row, { anexos: d.anexos, link_matricula: d.link_matricula || row.link_matricula || null });
    } catch (e) { console.warn(`documentos de ${row.fonte_id}: ${e.message} — segue só com o edital`); }
  }
  console.log(`documentos: ${rows.filter((r) => r.link_matricula).length} de ${rows.length} com matrícula`);
  if (DRYRUN) { console.log(JSON.stringify(rows.slice(0, 3).map((x) => ({ fonte_id: x.fonte_id, titulo: x.titulo, tipo: x.tipo, cidade: x.cidade, estado: x.estado, min: x.valor_minimo, min2: x.valor_minimo_2, data: x.data_leilao, data2: x.data_leilao_2, area: x.area_m2 })), null, 2)); return; }

  let gravados = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const { data, error } = await supabase.from('imoveis_leilao').upsert(rows.slice(i, i + 100), { onConflict: 'fonte,fonte_id' }).select('id');
    if (error) throw new Error(`upsert: ${error.message}`);
    gravados += data?.length || 0;
  }
  // Desliga o que o catálogo inteiro não traz mais como imóvel disponível (inclusive os ids da era Soleon).
  const vivos = new Set(rows.map((x) => x.fonte_id));
  const { data: ativos, error: eA } = await supabase.from('imoveis_leilao').select('id,fonte_id').eq('fonte', FONTE).eq('ativo', true);
  let desligados = 0;
  if (eA) console.warn(`leitura dos ativos falhou (${eA.message}) — desligamento pulado`);
  else {
    const sair = ativos.filter((a) => !vivos.has(a.fonte_id)).map((a) => a.id);
    for (let i = 0; i < sair.length; i += 100) {
      const { data, error } = await supabase.from('imoveis_leilao').update({ ativo: false, suprimido_motivo: 'sumiu_da_fonte' })
        .in('id', sair.slice(i, i + 100)).select('id');
      if (error) console.warn(`desligar falhou: ${error.message}`); else desligados += data.length;
    }
  }
  console.log(`✅ ${gravados} imóveis gravados/atualizados · ${desligados} desligados (fora do feed)`);
  // Catálogo lido inteiro: todo lote próprio foi gravado ou recusado por regra → nada fica de fora sem motivo.
  await registrarSaude(supabase, FONTE, rows, 'feed_json', { enumerados: proprios.length, foraDoAcervo: 0 });
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  main().catch(async (e) => {
    console.error(`[leiloesrn] FALHA: ${e?.message || e}`);
    try { if (!DRYRUN) await registrarSaude(supabase, FONTE, [], 'feed_json', { ok: false, motivo: `erro: ${String(e?.message || e).slice(0, 200)}` }); } catch { /* o erro já foi impresso acima */ }
    process.exit(1);
  });
}
