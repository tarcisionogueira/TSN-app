/**
 * /api/consumo-midia?competencia=AAAA-MM — quanto a Meta CONSUMIU no mês, por dia, para a HOLDING (25/12, dono).
 *
 * A DRE é da holding (regra `financeiro.conciliacao_e_contabilidade_na_holding`). Lá, a despesa de anúncio é o consumo e
 * a recarga é adiantamento; a recarga ela vê no extrato, o consumo só o BidPro lê (meta-insights-cron).
 *
 * Quem lê: a holding (Bearer HOLDING_API_TOKEN, só leitura), o cron (CRON_SECRET) e o admin logado.
 * Só sai data e valor: nada de campanha, clique ou conversão. Falha de leitura é 502 com o motivo, nunca "mês sem gasto".
 * `resumo.dias` = tamanho de `dias`, para a holding provar que a lista veio inteira.
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { supabase } from './_webhook-core.js';
import { getUser, getUserRoleById, isCronAuthorized } from './_auth.js';
import { ehHoldingAutorizada } from './_holding-token.js';
import { checkRateLimit } from './_rate-limit.js';
import { diasDoMes, montarConsumo } from './_consumo-midia.js';

const CANAL = 'Meta Ads';
const PAGINA = 1000;

export default async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ error: 'Método não permitido' }); return; }
  res.setHeader('Cache-Control', 'no-store');

  const ehCron = isCronAuthorized(req);
  const ehHolding = !ehCron && ehHoldingAutorizada(req);
  if (!ehCron && !ehHolding) {
    const user = await getUser(req);
    if (!user?.id) { res.status(401).json({ error: 'Não autenticado' }); return; }
    if ((await getUserRoleById(user.id)) !== 'admin') { res.status(403).json({ error: 'Acesso restrito a administradores' }); return; }
  }
  const rl = await checkRateLimit(ehHolding ? 'consumo-midia:holding' : 'consumo-midia', 30, 5 * 60_000);
  if (!rl.ok) { res.status(429).json({ error: 'Muitas consultas. Aguarde alguns minutos.' }); return; }

  const competencia = new URL(req.url, 'http://localhost').searchParams.get('competencia');
  const per = diasDoMes(competencia);
  if (!per) { res.status(400).json({ error: 'competência inválida (use AAAA-MM)' }); return; }

  try {
    const { data: hb, error: eHb } = await supabase.from('sistema_heartbeat').select('ultimo_em').eq('chave', 'meta_insights').maybeSingle();
    if (eHb) throw new Error(`última coleta: ${eHb.message}`);
    const linhas = [];
    for (let de = 0; ; de += PAGINA) {
      const { data, error } = await supabase.from('marketing_metricas_dia').select('data,campanha,gasto')
        .eq('canal', CANAL).gte('data', per.de).lte('data', per.ate).order('data').order('campanha').range(de, de + PAGINA - 1);
      if (error) throw new Error(`consumo: ${error.message}`);
      linhas.push(...data);
      if (data.length < PAGINA) break;
    }
    res.status(200).json({ ok: true, ...montarConsumo({ competencia, canal: CANAL, linhas, coletadoEm: hb?.ultimo_em }), gerado_em: new Date().toISOString() });
  } catch (e) {
    console.error('[consumo-midia]', e?.message);
    res.status(502).json({ ok: false, error: `Não consegui ler o consumo de mídia: ${e?.message}` });
  }
}
