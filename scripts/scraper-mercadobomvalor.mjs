/**
 * Scraper MERCADO BOM VALOR (mercado.bomvalor.com.br). Fonte `fetch`, custo ZERO (semBD).
 * Wrapper fino do motor; fonte em lib/motor/fontes/mercadobomvalor.mjs; parser em lib/mercadobomvalor-parse.mjs.
 *
 * Antes de rodar, lê os IDs MBV que outras fontes já coletam ATIVOS pela mesma plataforma e os tira da fila — é o
 * mesmo lote, e gravá-lo aqui faria um gêmeo. Hoje são duas (17/12): GLOBOLEILOES (URL
 * mercado.bomvalor.com.br/globoleiloes/…-<ID>, 16 dos 232 lidos) e EMILIOMATOS (site exclusivo Bom Valor,
 * emiliomatosleiloes.com.br/…/imoveis/<cat>/<slug>-<ID>, 30 dos 232). Leitura que falha = não roda (sem a lista, o
 * gêmeo entraria calado).
 *
 * Env: MERCADOBOMVALOR_MAX_LOTES (250) · MERCADOBOMVALOR_DRYRUN (default '1') · MERCADOBOMVALOR_DEBUG.
 * Env infra: VITE_SUPABASE_URL, SUPABASE_SERVICE_KEY.
 */
import './lib/env-runner.mjs';
import { createClient } from '@supabase/supabase-js';
import { rodarFonte } from './lib/motor/runner.mjs';
import cfg from './lib/motor/fontes/mercadobomvalor.mjs';
import { definirIdsJaColetados, idDaUrl } from './lib/mercadobomvalor-parse.mjs';

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
if (!SB_URL || !SB_KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }
const supabase = createClient(SB_URL, SB_KEY);

// Fontes que publicam lote da plataforma Bom Valor com o ID MBV no fim da URL. Fonte nova da mesma plataforma: entra aqui.
const FONTES_MESMO_ID = ['GLOBOLEILOES', 'EMILIOMATOS'];
const RE_URL_MBV = /(?:bomvalor\.com\.br|emiliomatosleiloes\.com\.br)\/.*imoveis\/[a-z0-9_-]+\/[a-z0-9-]+-\d{5,7}$/i;

async function idsJaColetados() {
  const ids = new Set();
  for (let de = 0; ; de += 1000) {
    // padrao-ok: só LÊ imoveis_leilao (dedup por id MBV); a saúde da fonte é gravada pelo runner (registrarSaude em lib/motor/runner.mjs)
    const { data, error } = await supabase.from('imoveis_leilao').select('url_lote')
      .in('fonte', FONTES_MESMO_ID).eq('ativo', true)
      .order('id').range(de, de + 999);
    if (error) throw new Error(`não consegui ler os lotes de ${FONTES_MESMO_ID.join('/')} (${error.message}) — sem a lista, gravaria gêmeo; não rodo`);
    for (const r of data || []) { if (!RE_URL_MBV.test(r.url_lote || '')) continue; const id = idDaUrl(r.url_lote); if (id) ids.add(id); }
    if (!data || data.length < 1000) break;
  }
  return ids;
}

const ids = await idsJaColetados().catch((e) => { console.error(e.message); process.exit(1); });
definirIdsJaColetados(ids);
console.log(`[MERCADOBOMVALOR] ${ids.size} lote(s) já vêm por ${FONTES_MESMO_ID.join('/')} com o mesmo ID — fora da fila`);

rodarFonte(cfg, {
  supabase,
  maxLotes: Number(process.env.MERCADOBOMVALOR_MAX_LOTES || 250),
  maxPages: 12,
  semBD: true,
  dryrun: process.env.MERCADOBOMVALOR_DRYRUN !== '0',
  debug: process.env.MERCADOBOMVALOR_DEBUG === '1',
}).catch(e => { console.error(e); process.exit(1); });
