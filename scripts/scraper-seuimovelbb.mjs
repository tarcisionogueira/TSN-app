/**
 * Scraper SEU IMÓVEL BB (seuimovelbb.com.br, 24/12 — pendência #812). Wrapper
 * fino do motor; fonte em lib/motor/fontes/seuimovelbb.mjs; parser puro em lib/seuimovelbb-parse.mjs. Só via
 * grátis (`semBD`).
 *
 * Env: SEUIMOVELBB_MAX_LOTES (250) · SEUIMOVELBB_DRYRUN (default '1') · SEUIMOVELBB_DEBUG.
 * Env infra: VITE_SUPABASE_URL, SUPABASE_SERVICE_KEY.
 */
import './lib/env-runner.mjs';
import { createClient } from '@supabase/supabase-js';
import { rodarFonte } from './lib/motor/runner.mjs';
import cfg from './lib/motor/fontes/seuimovelbb.mjs';

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
if (!SB_URL || !SB_KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }

rodarFonte(cfg, {
  supabase: createClient(SB_URL, SB_KEY),
  maxLotes: Number(process.env.SEUIMOVELBB_MAX_LOTES || 250),
  dryrun: process.env.SEUIMOVELBB_DRYRUN !== '0',
  debug: process.env.SEUIMOVELBB_DEBUG === '1',
  semBD: true,
  exitCodeSeFalha: true,
}).catch(e => { console.error(e); process.exit(1); });
