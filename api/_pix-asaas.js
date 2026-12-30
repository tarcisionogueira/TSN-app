/**
 * api/_pix-asaas.js — Pix da cobrança avulsa pela CHAVE FIXA do Asaas (dono, 30/12: Pix por chave não tem taxa).
 *
 * Contratos que importam:
 *  - O QR é estático, mas criado na API para CADA cobrança: o pagamento volta com `pixQrCodeId`, e é ele que liga o
 *    dinheiro à cobrança. Nunca casar por valor (dois clientes podem dever o mesmo).
 *  - A conferência só existe quando um checkout gera o Pix: de 30 em 30 s, por 10 min. Não há cron. Quem paga depois
 *    disso recebe baixa pelo webhook do Asaas (api/asaas-webhook.js), que roda mesmo com a tela fechada.
 *  - Tela e webhook podem chegar juntos: o PATCH só vale com a cobrança ainda aberta e o valor_pago_pix lido.
 *  - Dinheiro que não dá para aplicar vai para `pagamentos_conferencia`, nunca some.
 * Dependências injetadas em `d`: o teste roda sem banco nem gateway.
 */
export const INTERVALO_S = 30;
export const JANELA_MIN = 10;
const VALIDADE_S = 24 * 3600;
const FOLGA_CONSULTA_MS = 20_000; // duas telas abertas não dobram as consultas ao Asaas
export const PAGOS = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
const cent = (v) => Math.round((Number(v) || 0) * 100) / 100;

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
const ASAAS_URL = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';

async function sbReal(path, { method = 'GET', body } = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    method, headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} HTTP ${r.status}`);
  return r.json();
}
async function asaasReal(path, { method = 'GET', body } = {}) {
  const key = (process.env.ASAAS_API_KEY || '').trim();
  if (!key) throw new Error('ASAAS_API_KEY ausente');
  const r = await fetch(`${ASAAS_URL}${path}`, {
    method, headers: { access_token: key, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`Asaas ${method} ${path.split('?')[0]} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.json();
}
const conferirReal = async (x) => (await import('./_webhook-core.js')).registrarPagamentoParaConferir(x);
export const reais = { sb: sbReal, asaas: asaasReal, conferencia: conferirReal, agora: () => Date.now() };

const iso = (ms) => new Date(ms).toISOString();
const CAMPOS_COB = 'id,descricao,valor,valor_pago_pix,status,meio,termo_texto,termo_aceito_em,gateway_payment_id,dados_nf';

export const visao = (p) => ({
  pago: false, valor: Number(p.valor), copia_e_cola: p.copia_e_cola, conferir_ate: p.conferir_ate, intervalo_s: INTERVALO_S,
});

/** Gera (ou reaproveita) o Pix do saldo atual e abre a janela de conferência. */
export async function gerar(cobrancaId, { nfCompleta, d = reais }) {
  const [cob] = await d.sb(`cobrancas_avulsas?id=eq.${cobrancaId}&select=${CAMPOS_COB}&limit=1`);
  if (!cob) return { http: 404, erro: 'Cobrança não encontrada.' };
  if (cob.status !== 'aberta') return { http: 409, erro: 'Esta cobrança já foi paga ou cancelada.' };
  if (cob.termo_texto && !cob.termo_aceito_em) return { http: 409, erro: 'Leia e aceite o termo antes de pagar.' };
  if (cob.meio === 'boleto') return { http: 409, erro: 'Esta cobrança é paga por boleto.' };
  if (!nfCompleta(cob.dados_nf)) return { http: 409, erro: 'Complete os dados da nota fiscal antes de pagar.' };
  const saldo = cent(cent(cob.valor) - cent(cob.valor_pago_pix));
  if (saldo <= 0) return { http: 409, erro: 'Esta cobrança já foi coberta.' };

  const agora = d.agora();
  const conferir_ate = iso(agora + JANELA_MIN * 60_000);
  // Recarregou a tela: mesmo Pix, janela nova. Exige sobra de validade maior que a janela.
  const [vivo] = await d.sb(`pix_asaas_pedidos?cobranca_avulsa_id=eq.${cob.id}&pago_em=is.null&valor=eq.${saldo}&expira_em=gt.${iso(agora + 2 * JANELA_MIN * 60_000)}&order=criado_em.desc&limit=1`);
  if (vivo) {
    const [p] = await d.sb(`pix_asaas_pedidos?id=eq.${vivo.id}`, { method: 'PATCH', body: { conferir_ate } });
    return { pix: visao(p || { ...vivo, conferir_ate }) };
  }

  const [linha] = await d.sb('app_config?key=eq.pix_chaves_recebimento&select=value');
  const cfg = typeof linha?.value === 'string' ? JSON.parse(linha.value) : linha?.value;
  const chave = cfg?.chaves?.asaas?.chave;
  if (!chave) return { http: 503, erro: 'O Pix está indisponível agora.', indisponivel: true };

  const qr = await d.asaas('/pix/qrCodes/static', { method: 'POST', body: {
    addressKey: chave, description: `BidPro ${String(cob.id).slice(0, 8)}`, value: saldo, format: 'ALL', expirationSeconds: VALIDADE_S,
  } });
  // Todo Pix copia e cola começa por 000201. Outra coisa aqui (imagem, base64) viraria um QR que nenhum banco lê.
  if (!qr?.id || !/^000201/.test(String(qr.payload || ''))) throw new Error('Asaas não devolveu um Pix copia e cola válido');
  const [p] = await d.sb('pix_asaas_pedidos', { method: 'POST', body: {
    cobranca_avulsa_id: cob.id, qr_code_id: String(qr.id), copia_e_cola: qr.payload, valor: saldo, expira_em: iso(agora + VALIDADE_S * 1000), conferir_ate,
  } });
  if (!p) throw new Error('pedido de Pix não gravou');
  return { pix: visao(p) };
}

/** Consulta da tela. Fora da janela só responde a pedido manual ("Já paguei"). */
export async function conferir(cobrancaId, { manual = false, d = reais }) {
  const [cob] = await d.sb(`cobrancas_avulsas?id=eq.${cobrancaId}&select=${CAMPOS_COB}&limit=1`);
  if (!cob) return { http: 404, erro: 'Cobrança não encontrada.' };
  if (cob.status === 'paga') return { pix: { pago: true } }; // o webhook chegou antes: nem consulta o Asaas
  const pedidos = await d.sb(`pix_asaas_pedidos?cobranca_avulsa_id=eq.${cob.id}&order=criado_em.desc&limit=5`);
  const p = pedidos[0];
  if (!p) return { http: 404, erro: 'Nenhum Pix gerado para esta cobrança.' };
  const agora = d.agora();
  if (!manual && agora > Date.parse(p.conferir_ate)) return { pix: { ...visao(p), encerrada: true } };
  if (p.consultado_em && agora - Date.parse(p.consultado_em) < FOLGA_CONSULTA_MS) return { pix: visao(p) };

  await d.sb(`pix_asaas_pedidos?id=eq.${p.id}`, { method: 'PATCH', body: { consultado_em: iso(agora), consultas: (p.consultas || 0) + 1 } });
  // O pedido manual olha também os Pix anteriores desta cobrança (a pessoa pode ter pago o código antigo).
  for (const alvo of manual ? pedidos : [p]) {
    const r = await d.asaas(`/payments?pixQrCodeId=${encodeURIComponent(alvo.qr_code_id)}&limit=20`);
    if (!Array.isArray(r?.data)) throw new Error('Asaas não devolveu a lista de pagamentos');
    for (const pag of r.data) {
      // Confere aqui também: um filtro ignorado pela API devolveria pagamento de outro cliente.
      if (!PAGOS.has(pag.status) || String(pag.pixQrCodeId || '') !== alvo.qr_code_id) continue;
      const b = await baixar(alvo, pag, d);
      if (b.quitada) return { pix: { pago: true } };
    }
  }
  return { pix: visao(p) };
}

/** Aplica um pagamento confirmado. Idempotente por id de pagamento. */
export async function baixar(pedido, pag, d = reais) {
  const [cob] = await d.sb(`cobrancas_avulsas?id=eq.${pedido.cobranca_avulsa_id}&select=${CAMPOS_COB}&limit=1`);
  const id = String(pag.id);
  const recebido = cent(pag.value);
  const paraConferir = async (esperado, motivo) => {
    await d.conferencia({ gateway: 'asaas', gatewayPaymentId: id, referencia: `cobranca:${pedido.cobranca_avulsa_id}`, valor: recebido, esperado, motivo });
    await anotar(pedido, pag, d);
    return { quitada: cob?.status === 'paga', conferencia: true };
  };
  if (!cob) return paraConferir(0, 'cobranca_inexistente');
  if (String(cob.gateway_payment_id || '') === id) { await anotar(pedido, pag, d); return { quitada: cob.status === 'paga' }; }
  if (cob.status !== 'aberta') return paraConferir(0, 'ja_quitado');
  const jaPago = cent(cob.valor_pago_pix);
  const esperado = cent(cent(cob.valor) - jaPago);
  const tol = Math.max(1, esperado * 0.01);
  // Mesma régua do webhook.
  if (!(recebido > 0) || recebido > esperado + tol) return paraConferir(esperado, 'valor_acima_do_saldo');
  // O QR já leva o valor, então Pix menor é exceção: a baixa parcial fica com o webhook, um caminho só.
  if (recebido < esperado - tol) return { quitada: false };
  const trava = cob.valor_pago_pix == null ? 'is.null' : `eq.${cob.valor_pago_pix}`;
  const linhas = await d.sb(`cobrancas_avulsas?id=eq.${cob.id}&status=eq.aberta&valor_pago_pix=${trava}`, { method: 'PATCH', body: {
    status: 'paga', pago_em: iso(d.agora()), gateway_payment_id: id, valor_pago_pix: cent(jaPago + recebido),
  } });
  if (!linhas.length) return { quitada: false }; // o webhook aplicou no mesmo instante; a próxima leitura mostra "paga"
  await anotar(pedido, pag, d);
  return { quitada: true };
}

// Registro de qual pagamento quitou qual Pix. A baixa já está gravada: falha aqui vira log, não desfaz nada.
export async function anotar(pedido, pag, d = reais) {
  try {
    await d.sb(`pix_asaas_pedidos?id=eq.${pedido.id}&pago_em=is.null`, { method: 'PATCH', body: { gateway_payment_id: String(pag.id), pago_em: iso(d.agora()) } });
  } catch (e) { console.error('[pix-asaas] registro do pagamento no pedido falhou', pedido.id, e?.message || e); }
}

/** Para o webhook: a qual pedido pertence este QR? null = QR que não é nosso. Falha de leitura LANÇA. */
export async function pedidoDoQr(qrCodeId, d = reais) {
  const [p] = await d.sb(`pix_asaas_pedidos?qr_code_id=eq.${encodeURIComponent(qrCodeId)}&limit=1`);
  return p || null;
}
