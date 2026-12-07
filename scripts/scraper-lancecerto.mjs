/**
 * Scraper LANCE CERTO LEILÕES (07/12) — leilões da Caixa e do TJRN. Custo ZERO (semBD).
 * Wrapper fino do motor; fonte em lib/motor/fontes/lancecerto.mjs; parser em lib/lancecerto-parse.mjs.
 *
 * Env: LANCECERTO_MAX_LOTES (250) · LANCECERTO_DRYRUN (default '1') · LANCECERTO_DEBUG.
 * Env infra: VITE_SUPABASE_URL, SUPABASE_SERVICE_KEY.
 */
import './lib/env-runner.mjs';
import { createClient } from '@supabase/supabase-js';
import { rodarFonte } from './lib/motor/runner.mjs';
import cfg from './lib/motor/fontes/lancecerto.mjs';

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
if (!SB_URL || !SB_KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }

rodarFonte(cfg, {
  supabase: createClient(SB_URL, SB_KEY),
  maxLotes: Number(process.env.LANCECERTO_MAX_LOTES || 250),
  maxPages: 1,
  semBD: true,
  dryrun: process.env.LANCECERTO_DRYRUN !== '0',
  debug: process.env.LANCECERTO_DEBUG === '1',
}).catch(e => { console.error(e); process.exit(1); });
