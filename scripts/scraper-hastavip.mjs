/**
 * Scraper rede HASTA VIP — Erico Sobral e Tassiana Menezes (07/12). Fonte com transporte próprio, custo ZERO (semBD).
 * Wrapper fino do motor; fonte em lib/motor/fontes/hastavip.mjs; parser em lib/hastavip-parse.mjs.
 *
 * Env: HASTAVIP_MAX_LOTES (80) · HASTAVIP_DRYRUN (default '1') · HASTAVIP_DEBUG.
 * Env infra: VITE_SUPABASE_URL, SUPABASE_SERVICE_KEY.
 */
import './lib/env-runner.mjs';
import { createClient } from '@supabase/supabase-js';
import { rodarFonte } from './lib/motor/runner.mjs';
import cfg from './lib/motor/fontes/hastavip.mjs';

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
if (!SB_URL || !SB_KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }

rodarFonte(cfg, {
  supabase: createClient(SB_URL, SB_KEY),
  maxLotes: Number(process.env.HASTAVIP_MAX_LOTES || 80),
  maxPages: 1,
  semBD: true,
  dryrun: process.env.HASTAVIP_DRYRUN !== '0',
  debug: process.env.HASTAVIP_DEBUG === '1',
}).catch(e => { console.error(e); process.exit(1); });
