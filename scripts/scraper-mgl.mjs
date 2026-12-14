/**
 * Scraper MGL — Fernando, Jonas e Lucas Leiloeiro (semanal). Wrapper fino do motor; fonte em lib/motor/fontes/mgl.mjs;
 * enumeração e valores pela API de busca do site (lib/mgl-api.mjs, sem custo desde 14/12); documentos pela página do lote.
 *
 * Env: MGL_TENANTS (csv: fernando,jonas,lucas — padrão todos; viva e jinkings foram para o coletor leilaoeletronico em 06/11) · MGL_MAX_LOTES (400:
 * a busca é grátis e traz tudo; o teto antigo de 40 era o custo do Firecrawl) · MGL_DRYRUN (default '1') · MGL_DEBUG · CURL_BIN.
 * Env infra: VITE_SUPABASE_URL, SUPABASE_SERVICE_KEY.
 */
import './lib/env-runner.mjs';
import { createClient } from '@supabase/supabase-js';
import { rodarFonte } from './lib/motor/runner.mjs';
import cfg from './lib/motor/fontes/mgl.mjs';

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
if (!SB_URL || !SB_KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }

const sel = (process.env.MGL_TENANTS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const tenants = sel.length ? sel.map((k) => cfg.tenants.find((t) => t.fonte.toLowerCase().startsWith(k))).filter(Boolean) : undefined;

rodarFonte(cfg, {
  tenants,
  supabase: createClient(SB_URL, SB_KEY),
  maxLotes: Number(process.env.MGL_MAX_LOTES || 400),
  maxPages: 1,
  dryrun: process.env.MGL_DRYRUN !== '0',
  debug: process.env.MGL_DEBUG === '1',
}).catch(e => { console.error(e); process.exit(1); });
