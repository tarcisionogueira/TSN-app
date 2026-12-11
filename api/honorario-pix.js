/**
 * POST /api/honorario-pix  { arrematacao_id }
 *
 * HONORÁRIO ACIMA DO TETO DO BOLETO (11/12, dono): "quando o valor dos honorários passar esse valor do boleto
 * enviarei um Pix estático da conta e através da conciliação bancária você compensa o pagamento".
 *
 * Devolve o Pix ESTÁTICO da conta (chave em app_config.pix_estatico_conta, preenchida pelo dono) com o valor
 * exato do saldo, e grava um pedido em honorario_pix_pedidos. A baixa NÃO sai daqui: sai de
 * honorario_pix_conciliar(), chamada pelo /api/conciliacao-sync-cron depois de importar o extrato do Banco Inter.
 *
 * Mesma credencial da tela de pagamento (api/honorario-info.js): o uuid da arrematação, conhecido só por quem
 * recebeu o link. Só responde acima do teto — abaixo dele o caminho é boleto/cartão/Pix do gateway, que dão baixa
 * sozinhos e na hora.
 */
import { checkRateLimit, getIP } from './_rate-limit.js';
import { pixEstatico } from './_pix-brcode.js';
import { TETO_BOLETO_ASAAS } from '../src/utils/taxaHonorario.js';

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sb = (path, opts = {}) => fetch(`${SB_URL}/rest/v1/${path}`, {
  ...opts,
  headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  signal: AbortSignal.timeout(10000),
});

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  if (!SB_URL || !SB_KEY) return res.status(500).json({ error: 'Configuração ausente' });
  const rl = await checkRateLimit(`honorario-pix:${getIP(req)}`, 10, 60_000);
  if (!rl.ok) return res.status(429).json({ error: 'Muitas tentativas. Aguarde um minuto.' });

  const id = String(req.body?.arrematacao_id || '');
  if (!UUID_RE.test(id)) return res.status(400).json({ error: 'arrematacao_id inválido' });

  try {
    const [arrR, recR, cfgR] = await Promise.all([
      sb(`arrematacoes?id=eq.${id}&select=id,honorarios_valor,honorarios_status`),
      sb(`honorarios_recebimentos?arrematacao_id=eq.${id}&status=eq.confirmado&select=valor`),
      sb(`app_config?key=eq.pix_estatico_conta&select=value`),
    ]);
    if (!arrR.ok || !recR.ok || !cfgR.ok) throw new Error(`leitura falhou: ${arrR.status}/${recR.status}/${cfgR.status}`);
    const [arr] = await arrR.json();
    if (!arr) return res.status(404).json({ error: 'Cobrança não encontrada' });
    const recebido = (await recR.json()).reduce((s, x) => s + Number(x.valor || 0), 0);
    const saldo = Math.max(0, Math.round((Number(arr.honorarios_valor || 0) - recebido) * 100) / 100);
    if (!(saldo > 0) || arr.honorarios_status === 'pago') return res.status(409).json({ error: 'Este honorário já está quitado.' });
    if (saldo <= TETO_BOLETO_ASAAS) return res.status(409).json({ error: 'Para este valor, use boleto, cartão ou Pix pela própria tela.' });

    const [cfgLinha] = await cfgR.json();
    let cfg = null;
    try { cfg = typeof cfgLinha?.value === 'string' ? JSON.parse(cfgLinha.value) : cfgLinha?.value; } catch (e) { console.error('[honorario-pix] config ilegível:', e?.message); }
    if (!cfg?.chave || !cfg?.nome || !cfg?.cidade) {
      console.error('[honorario-pix] app_config.pix_estatico_conta sem chave/nome/cidade — dono precisa preencher');
      return res.status(503).json({ error: 'pix_nao_configurado', mensagem: 'O Pix para este valor ainda não está disponível. Nossa equipe vai te enviar os dados de pagamento.' });
    }

    // Reaproveita o pedido aberto do MESMO valor (a pessoa recarregou a tela); valor diferente = saldo mudou,
    // e o pedido antigo é cancelado para não casar com um crédito que não é dele.
    const abR = await sb(`honorario_pix_pedidos?arrematacao_id=eq.${id}&status=in.(aguardando,ambiguo)&select=id,valor,txid`);
    if (!abR.ok) throw new Error(`pedidos abertos: ${abR.status}`);
    const abertos = await abR.json();
    let pedido = abertos.find((p) => Number(p.valor) === saldo);
    for (const p of abertos.filter((x) => x !== pedido)) {
      const c = await sb(`honorario_pix_pedidos?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ status: 'cancelado', observacao: 'saldo mudou; novo pedido gerado' }) });
      if (!c.ok) console.error('[honorario-pix] não cancelei o pedido antigo', p.id, c.status);
    }
    if (!pedido) {
      const txid = `HON${id.replace(/-/g, '').slice(0, 20)}`.toUpperCase();
      const ins = await sb('honorario_pix_pedidos', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ arrematacao_id: id, valor: saldo, txid }) });
      if (!ins.ok) throw new Error(`gravar pedido: ${ins.status} ${(await ins.text().catch(() => '')).slice(0, 200)}`);
      [pedido] = await ins.json();
    }

    return res.status(200).json({
      ok: true, valor: saldo,
      copia_e_cola: pixEstatico({ chave: cfg.chave, nome: cfg.nome, cidade: cfg.cidade, valor: saldo, txid: pedido.txid }),
      // `favorecido` = como a tela apresenta a conta; `nome` = o curto (até 25) que vai DENTRO do QR.
      favorecido: cfg.favorecido || cfg.nome, banco: cfg.banco || 'Banco Inter',
      chave: /^\d{14}$/.test(cfg.chave) ? String(cfg.chave).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') + ' (CNPJ)' : cfg.chave,
    });
  } catch (e) {
    console.error('[honorario-pix] falhou:', e?.message || e);
    return res.status(500).json({ error: 'Não foi possível gerar o Pix agora. Tente de novo em instantes.' });
  }
}
