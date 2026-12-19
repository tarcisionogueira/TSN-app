#!/usr/bin/env node
// REAPURAÇÃO DOS "SEM LANCE" ANTIGOS DA PLATAFORMA LEILÃO ELETRÔNICO (#391, 19/12).
//
// Antes de 30/10 o leitor genérico lia a frase-modelo "Sem lance" da página destes sites e gravava
// sem_lance em lote que tinha sido VENDIDO (auditoria de 30/11: 39 de 160, FRANCO 32). A verdade está
// em POST /ApiEngine/GetRealTime de cada domínio, mas a Cloudflare recusa servidor: da Vercel deu 403
// em todos os domínios (logs de 19/12). Por isso roda no CELULAR (IP residencial, grátis).
//
// Só CORRIGE o que a API prova diferente: vendido (com valor) ou cancelado. Sem lance confirmado,
// pregão aberto ou indeterminado ficam como estão — trocar um sem_lance confirmado por
// "indeterminado" perderia informação verdadeira. Padrão = seco (só conta); `--aplicar` grava.
import { alvoTenantRealTime, buscarRealTimeTenant, achadoDoRealTimeLeilaoEletronico } from '../api/_resultado-leilaoeletronico.js';
import { patchDaApuracao } from '../api/_resultado-leilao.js';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
const APLICAR = process.argv.includes('--aplicar');
const CORTE = '2026-10-30';
if (!SB || !KEY) { console.error('faltam VITE_SUPABASE_URL/SUPABASE_SERVICE_KEY'); process.exit(2); }
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

const r = await fetch(`${SB}/rest/v1/imoveis_leilao?resultado_leilao=eq.sem_lance&resultado_apurado_em=lt.${CORTE}&url_lote=like.*%2Flote%2F*&select=id,url_lote,fonte,resultado_apuracao_tentativas&limit=1000`, { headers: H });
if (!r.ok) { console.error('leitura falhou', r.status, (await r.text()).slice(0, 200)); process.exit(1); }
const linhas = await r.json();

const porHost = new Map();
for (const l of linhas) {
  const a = alvoTenantRealTime(l.url_lote);
  if (a) porHost.set(a.host, [...(porHost.get(a.host) || []), { ...l, idApi: a.id }]);
}

const placar = { vendido: 0, cancelado: 0, sem_lance: 0, aberto_ou_indeterminado: 0, sem_dado: 0, gravados: 0, falhas: [] };
for (const [host, lotes] of porHost) {
  let mapa;
  try { mapa = await buscarRealTimeTenant(host, lotes.map((x) => x.idApi)); }
  catch (e) { console.error('[reapurar-tenants]', host, e.message); placar.falhas.push(`${host}: ${e.message}`); continue; }
  for (const l of lotes) {
    const g = mapa.get(l.idApi);
    if (!g) { placar.sem_dado++; continue; }
    const achado = achadoDoRealTimeLeilaoEletronico(g);
    const res = achado?.resultado;
    if (res !== 'vendido' && res !== 'cancelado') {
      if (res === 'sem_lance') placar.sem_lance++; else placar.aberto_ou_indeterminado++;
      continue;
    }
    placar[res]++;
    if (!APLICAR) continue;
    const patch = patchDaApuracao(achado, { tabela: 'imoveis_leilao', tentativasAntes: l.resultado_apuracao_tentativas });
    const w = await fetch(`${SB}/rest/v1/imoveis_leilao?id=eq.${l.id}&resultado_leilao=eq.sem_lance`, {
      method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify(patch),
    });
    const prova = w.ok ? await w.json().catch(() => []) : [];
    if (Array.isArray(prova) && prova.length) placar.gravados++;
    else placar.falhas.push(`${l.fonte} ${l.id}: PATCH ${w.status}`);
  }
}

console.log(JSON.stringify({ modo: APLICAR ? 'aplicar' : 'seco', candidatos: linhas.length, hosts: Object.fromEntries([...porHost].map(([h, v]) => [h, v.length])), ...placar }, null, 2));
if (placar.falhas.length && !placar.gravados && !placar.vendido && !placar.cancelado && !placar.sem_lance) process.exit(1);
