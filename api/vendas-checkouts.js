/**
 * /api/vendas-checkouts?dias=30 — toda tentativa de pagamento, de qualquer checkout (Admin → Financeiro → Vendas).
 * Banco (compras, cobranças avulsas, Mercado Pago, Inter, recusas) + Asaas AO VIVO: boleto em aberto ou vencido só
 * existe lá. Só leitura, só admin. Se o Asaas não responder, a lista sai com `asaas.erro` e a tela avisa: lista
 * parcial não pode parecer completa.
 */
export const config = { runtime: 'nodejs', maxDuration: 45 };

import { getUser } from './_auth.js';
import { consolidarVendas, idsDasReferencias } from './_vendas-checkouts.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const ASAAS = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
const H = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };

async function asaas(path) {
  const r = await fetch(`${ASAAS}${path}`, { headers: { access_token: process.env.ASAAS_API_KEY }, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`Asaas HTTP ${r.status}`);
  return r.json();
}
async function paginas(filtro) {
  const tudo = [];
  for (let i = 0; i < 6; i++) {
    const d = await asaas(`/payments?${filtro}&limit=100&offset=${i * 100}`);
    if (!Array.isArray(d?.data)) throw new Error('Asaas respondeu sem a lista de cobranças');
    tudo.push(...d.data);
    if (!d.hasMore) return { tudo, cortado: false };
  }
  return { tudo, cortado: true };
}
// Poucos por vez: são leituras de apoio (nome do cliente, data da assinatura); falha de uma não derruba a lista.
async function porId(rota, ids, campo) {
  const out = {}; let falhas = 0;
  for (let i = 0; i < ids.length; i += 8) {
    await Promise.all(ids.slice(i, i + 8).map(async (id) => {
      try { const d = await asaas(`/${rota}/${encodeURIComponent(id)}`); out[id] = campo ? d[campo] : d; }
      catch (e) { falhas++; console.error(`[vendas-checkouts] ${rota}:`, e?.message || e); }
    }));
  }
  return { out, falhas };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' });
  const user = await getUser(req);
  if (!user?.id) return res.status(401).json({ error: 'Não autenticado' });
  const pr = await fetch(`${SB}/rest/v1/perfis?id=eq.${user.id}&select=role`, { headers: H });
  if (!pr.ok) return res.status(503).json({ error: 'Não consegui conferir a sua permissão. Tente de novo.' });
  if ((await pr.json())?.[0]?.role !== 'admin') return res.status(403).json({ error: 'Acesso restrito a administradores' });

  const dias = Math.min(180, Math.max(1, Number(req.query?.dias) || 30));
  const desde = new Date(Date.now() - dias * 86400_000);
  const dia = desde.toISOString().slice(0, 10);
  let pagamentos = [], assinaturas = {}, clientes = {};
  const estado = { ok: true, erro: null, cortado: false };
  try {
    const [criadas, pagas] = await Promise.all([paginas(`dateCreated[ge]=${dia}`), paginas(`paymentDate[ge]=${dia}`)]);
    pagamentos = [...new Map([...criadas.tudo, ...pagas.tudo].map((p) => [p.id, p])).values()];
    estado.cortado = criadas.cortado || pagas.cortado;
    const subs = [...new Set(pagamentos.map((p) => p.subscription).filter(Boolean))];
    // Nome só para quem não tem conta ligada à cobrança (link avulso, cobrança criada no painel do Asaas).
    const semConta = [...new Set(pagamentos.filter((p) => !/^[0-9a-f-]{36}(\||$)/i.test(p.externalReference || '')).map((p) => p.customer).filter(Boolean))];
    const [s, c] = await Promise.all([porId('subscriptions', subs.slice(0, 60), 'dateCreated'), porId('customers', semConta.slice(0, 60))]);
    assinaturas = s.out; clientes = c.out;
  } catch (e) {
    console.error('[vendas-checkouts] asaas:', e?.message || e);
    estado.ok = false; estado.erro = e?.name === 'TimeoutError' ? 'o Asaas demorou a responder' : String(e?.message || e).slice(0, 120);
  }

  const b = await fetch(`${SB}/rest/v1/rpc/vendas_checkouts_base`, { method: 'POST', headers: H, body: JSON.stringify({ p_desde: desde.toISOString(), p_refs: idsDasReferencias(pagamentos) }) });
  if (!b.ok) {
    console.error('[vendas-checkouts] base:', b.status, (await b.text()).slice(0, 300));
    return res.status(502).json({ error: 'Não consegui ler as vendas no banco. Tente de novo em instantes.' });
  }
  const base = await b.json();
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ linhas: consolidarVendas({ base, pagamentos, assinaturas, clientes }), contadores: base.contadores || {}, asaas: estado, dias, lido_em: new Date().toISOString() });
}
