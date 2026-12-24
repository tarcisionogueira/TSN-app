/**
 * Scraper SITES PRÓPRIOS (24/12) — imóveis da Rossi Leilões e do Mayco Santos. Wrapper fino do motor; fonte em
 * lib/motor/fontes/sitesproprios.mjs. Os veículos destes sites saem pelo scraper-veiculos-motor.mjs (VEIC_FONTES=sitesproprios).
 * Env: SITESPROPRIOS_MAX_LOTES (60) · SITESPROPRIOS_DRYRUN (default '1') · SITESPROPRIOS_DEBUG.
 */
import './lib/env-runner.mjs';
import { createClient } from '@supabase/supabase-js';
import { rodarFonte } from './lib/motor/runner.mjs';
import cfg from './lib/motor/fontes/sitesproprios.mjs';

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
if (!SB_URL || !SB_KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }

rodarFonte(cfg, {
  supabase: createClient(SB_URL, SB_KEY),
  maxLotes: Number(process.env.SITESPROPRIOS_MAX_LOTES || 60),
  dryrun: process.env.SITESPROPRIOS_DRYRUN !== '0',
  debug: process.env.SITESPROPRIOS_DEBUG === '1',
  semBD: true,
  exitCodeSeFalha: true,
}).catch(e => { console.error(e); process.exit(1); });
