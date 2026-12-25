// Token da HOLDING NOGUEIRA (05/10, autorizado pelo dono): o sistema da holding — projeto separado, outro banco, outro
// deploy — LÊ dados do BidPro com token PRÓPRIO (`HOLDING_API_TOKEN`), nunca com o CRON_SECRET: o cron secret dispara
// todas as rotinas; este token só lê as rotas que o aceitam (financeiro-extrato, livro-vendas, consumo-midia). Revogar = apagar a
// variável. Comparação em tempo constante sobre o hash (iguala o tamanho dos dois lados); ausente ou curto = fechado.
import { createHash, timingSafeEqual } from 'node:crypto';

export function ehHoldingAutorizada(req) {
  const esperado = (process.env.HOLDING_API_TOKEN || '').trim();
  if (esperado.length < 32) return false;
  const bruto = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '');
  const h = (v) => createHash('sha256').update(v).digest();
  return timingSafeEqual(h(bruto), h(esperado));
}
