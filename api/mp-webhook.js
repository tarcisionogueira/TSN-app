/**
 * Webhook Mercado Pago → normaliza e delega ao _webhook-core.js
 * Docs: https://www.mercadopago.com.br/developers/pt/docs/notifications/webhooks
 *
 * Env vars:
 *   MP_ACCESS_TOKEN       — access_token para consultar o pagamento
 *   MP_WEBHOOK_SECRET     — secret configurado no painel MP (X-Signature header)
 */
import { compraMeta } from './_meta-produto.js';
import { enviarAcessoProduto } from './_acesso-produto.js';
import crypto from 'crypto';
import { cancelarOutrasRecorrencias, assinaturasAsaasAtivas } from './_recorrencia-unica.js';
import { processarConfirmado, processarVencido, processarRecusado, processarChargeback, processarReembolso, eventoJaProcessado, removerEventoProcessado, registrarPagamentoParaConferir, ativarPlanoDireto, suspenderPlanoDireto, registrarConversaoAnuncio, enviarEmailResgateCancelamento, registrarLiberacaoPagamento, ehTrilhaVeiculos, planoDaReferencia } from './_webhook-core.js';
import { enviarEmail } from './_email.js';
import { reverterHonorarioEstornado, reverterCobrancaAvulsaEstornada } from './_honorario-estorno.js';
import { valorConfereComPreco } from './_gateway-taxas.js';
import { mpSdk } from './_mp-sdk.js';
import { liquidoMp } from './_base-comissao.js';

// 30 s explícitos (24/09): o SDK do MP pode fazer 1 nova tentativa (12 s cada) — a função não pode
// morrer no meio de uma cobrança.
export const config = { maxDuration: 30 };

const MP_BASE = 'https://api.mercadopago.com';

// Compra AVULSA de produto: o pagamento herda external_reference = compras_produtos.id
// (uuid) da preferência. Caminho 100% separado do de PLANO (external_reference tem pipe
// 'userId|plano') — nunca eleva role; ativa a compra + credita a comissão do parceiro.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const _SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const _SB_SVC = process.env.SUPABASE_SERVICE_KEY;
async function rpcProduto(fn, payload) {
  try {
    const r = await fetch(`${_SB_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
    });
    return r.ok ? await r.json() : { ok: false, http: r.status };
  } catch (e) { return { ok: false, erro: String(e?.message || e) }; }
}

// Curso/e-book pago no MP (reserva do checkout): grava o líquido real ANTES de confirmar (15/12 — faltava, e a
// comissão saía sobre o bruto). Falha não trava a liberação: confirmar_compra_produto desconta a tarifa do MP.
async function gravarLiquidoProdutoMp(compraId, liquido) {
  if (!(liquido > 0)) { console.error('[mp-webhook] produto sem líquido informado', compraId); return; }
  try {
    const r = await fetch(`${_SB_URL}/rest/v1/compras_produtos?id=eq.${encodeURIComponent(compraId)}&status=eq.pendente`, {
      method: 'PATCH',
      headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ valor_liquido: liquido }), signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) console.error('[mp-webhook] líquido do produto: HTTP', r.status, compraId);
  } catch (e) { console.error('[mp-webhook] líquido do produto:', e?.message || e); }
}

// reverterHonorarioEstornado / reverterCobrancaAvulsaEstornada (18/09): movidas pra
// ./_honorario-estorno.js, compartilhadas com api/asaas-webhook.js — mesmo estorno,
// os dois gateways precisam se comportar igual.

// Título do produto (para o `content_name` da conversão) — best-effort: sem título a
// conversão ainda sai, só sem o rótulo legível no Meta (nunca vale bloquear a venda por isso).
async function tituloDoProduto(tipo, id) {
  try {
    const tabela = tipo === 'curso' ? 'cursos_admin' : tipo === 'ebook' ? 'ebooks_admin' : null;
    if (!tabela) return null;
    const r = await fetch(`${_SB_URL}/rest/v1/${tabela}?id=eq.${encodeURIComponent(id)}&select=titulo`, {
      headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` }, signal: AbortSignal.timeout(5000),
    });
    const [row] = r.ok ? await r.json() : [];
    return row?.titulo || null;
  } catch { return null; } // padrao-ok: título é só o rótulo legível da conversão (content_name); sem ele o Purchase ainda sai, com o fallback `${tipo} ${id}` — nunca vale bloquear a venda por uma falha de leitura de nome
}

// Espelho local (financeiro) — upsert idempotente via PostgREST. Fire-and-forget: nunca
// derruba o fluxo do webhook (o pagamento/plano já foi tratado; isto é só o registro).
async function upsertTabela(tabela, conflito, obj) {
  try {
    const r = await fetch(`${_SB_URL}/rest/v1/${tabela}?on_conflict=${conflito}`, {
      method: 'POST',
      headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(obj), signal: AbortSignal.timeout(10000),
    });
    // 04/12: o fetch não lança em 4xx/5xx — sem isto o espelho financeiro falhava calado (forma 1).
    if (!r.ok) console.error('[mp-webhook] upsert', tabela, 'HTTP', r.status, (await r.text().catch(() => '')).slice(0, 200));
  } catch (e) { console.error('[mp-webhook] upsert', tabela, e?.message); }
}

// Retorna:
//   'ok'         → assinatura válida (secret configurado e HMAC confere)
//   'sem_secret' → MP_WEBHOOK_SECRET não configurado (não bloqueia: cada evento é
//                  reconferido na API do MP com o nosso token, então não há como
//                  forjar ativação — só destrava enquanto o secret não é setado)
//   'invalida'   → secret configurado mas HMAC não confere → BLOQUEAR
function verificarAssinatura(req) {
  const secret = process.env.MP_WEBHOOK_SECRET;
  // Sem secret, cada evento ainda é reconferido via API do MP antes de ativar
  // (não confia no corpo). Mas isso é uma brecha — logue alto para o secret ser setado.
  if (!secret) { console.error('[mp-webhook] CRÍTICO: MP_WEBHOOK_SECRET não configurado — assinatura não verificada. Configure no painel do Mercado Pago.'); return 'sem_secret'; }

  // MP envia x-signature: ts=<timestamp>,v1=<hmac>
  const xSig = req.headers['x-signature'] || '';
  const xReqId = req.headers['x-request-id'] || '';
  const match = xSig.match(/ts=(\d+),v1=([a-f0-9]+)/);
  if (!match) return 'invalida';

  const [, ts, v1] = match;
  const dataId = req.body?.data?.id || '';
  const template = `id:${dataId};request-id:${xReqId};ts:${ts};`;

  const expected = crypto.createHmac('sha256', secret).update(template).digest('hex');
  try {
    const eBuf = Buffer.from(expected);
    const vBuf = Buffer.from(v1);
    if (eBuf.length !== vBuf.length) return 'invalida';
    return crypto.timingSafeEqual(eBuf, vBuf) ? 'ok' : 'invalida';
  } catch { return 'invalida'; }
}

// Handler FINO (21/09) — verifica a assinatura, ENFILEIRA e responde na hora. A lógica de
// negócio de verdade (processarEventoMp, abaixo, ORIGINALMENTE era todo o corpo deste handler
// — nenhuma linha da lógica mudou) roda depois, drenada pelo cron
// `processar-fila-webhook-mp-cron.js`. Por quê: `waitUntil()` da Vercel (a forma "óbvia" de
// "responde rápido, processa depois") é best-effort — sem retry, sem durabilidade, e a própria
// Vercel desaconselha pra lógica de negócio crítica. Fila em tabela + cron é o que garante que
// nenhum evento se perde mesmo se o processamento demorar ou falhar na primeira tentativa.
//
// Se o ENFILEIRAMENTO falhar (Supabase fora do ar, ex.), cai pro caminho de SEMPRE: processa
// síncrono agora mesmo e deixa o MP reentregar se der erro — nunca troca "seguro e lento" por
// "rápido e arriscado" quando o rápido não está disponível.
export default async function handler(req, res) {
  // Health-check: abrir a URL no navegador (GET) confirma que a função está viva
  // e acessível pelo domínio. Se aqui responde 200 JSON, o webhook existe e o
  // problema (quando houver) está na assinatura/eventos, não no deploy/roteamento.
  if (req.method === 'GET' || req.method === 'HEAD') {
    return res.status(200).json({ ok: true, service: 'mp-webhook', hint: 'Endpoint ativo. O Mercado Pago envia POST assinado aqui.' });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  // Log de entrada: torna cada entrega do MP visível nos logs da Vercel
  // (antes, retornos silenciosos com 200 não geravam nenhuma linha de log).
  console.log('[mp-webhook] recebido', { type: req.body?.type, action: req.body?.action, dataId: req.body?.data?.id });

  const sig = verificarAssinatura(req);
  if (sig === 'invalida') {
    console.warn('[mp-webhook] assinatura inválida');
    return res.status(401).json({ error: 'Não autorizado' });
  }
  if (sig === 'sem_secret') {
    // Fail-closed: o MP_WEBHOOK_SECRET ESTÁ configurado em produção, então esta
    // condição só ocorre se a env for removida — aí bloqueamos em vez de aceitar
    // eventos não assinados.
    console.error('[mp-webhook] MP_WEBHOOK_SECRET ausente — bloqueando (401)');
    return res.status(401).json({ error: 'Não autorizado' });
  }

  const tipoFila = req.body?.type || req.body?.action || '';
  const dataIdFila = req.body?.data?.id;
  if (!tipoFila) return res.status(200).json({ ok: true, ignored: 'sem tipo' });

  try {
    // SEM dedup na gravação (de propósito — ver comentário na migração mp_webhook_fila.sql):
    // o MESMO (tipo, data.id) chega mais de uma vez conforme o pagamento muda de estado de
    // verdade, e uma trava aqui rejeitaria a entrega que importa. processarEventoMp já é
    // seguro pra rodar de novo pro mesmo pagamento — a idempotência mora lá, não na fila.
    const r = await fetch(`${_SB_URL}/rest/v1/mp_webhook_fila`, {
      method: 'POST',
      headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ mp_topic: tipoFila, mp_data_id: String(dataIdFila || ''), payload: req.body }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`enfileirar_${r.status}`);
    return res.status(200).json({ ok: true, enfileirado: true });
  } catch (e) {
    console.error('[mp-webhook] falha ao enfileirar, processando síncrono (fallback):', e?.message || e);
    return processarEventoMp(req, res);
  }
}

// #248 (20/10): reembolso/chargeback de RECARGA tira o crédito do saldo. `total` é o ACUMULADO devolvido
// (a função debita só a diferença → idempotente na reentrega e no parcial seguido de total). Lança em falha:
// o catch do handler desmarca o evento e devolve 5xx para o MP reentregar.
async function estornarRecargaMp(pagamento, total, motivo) {
  if (pagamento.metadata?.proposito !== 'recarga' || !(Number(total) > 0)) return null;
  const r = await fetch(`${_SB_URL}/rest/v1/rpc/estornar_recarga_credito`, {
    method: 'POST',
    headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_referencia: `mp_${pagamento.id}`, p_total_estornado: Number(total), p_motivo: motivo }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || j?.ok === false) throw new Error(`estornar_recarga_credito: HTTP ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

export async function processarEventoMp(req, res) {
  const tipo = req.body?.type || req.body?.action || '';
  const dataId = req.body?.data?.id;
  const ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
  const mpGet = async (path) => {
    // 30/11 (evento 30, 28/11): um 429 do MP na 7ª tentativa marcou o cancelamento como 'falhou'. Limite de
    // requisição e 5xx são passageiros: tenta de novo aqui mesmo (até 2×, 1,5 s e 4 s, ou o Retry-After até 5 s)
    // antes de devolver o erro à fila.
    let r;
    for (let tent = 0; ; tent++) {
      r = await fetch(`${MP_BASE}${path}`, { headers: { Authorization: `Bearer ${ACCESS_TOKEN}` } });
      if (!(r.status === 429 || r.status >= 500) || tent >= 2) break;
      const ra = Number(r.headers.get('retry-after'));
      await new Promise((ok) => setTimeout(ok, Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : (tent ? 4000 : 1500)));
    }
    if (r.ok) return r.json();
    // 19/08: 429/5xx do MP virava `null`, o chamador respondia 200 ("não encontrado") e o
    // MP parava de reentregar — ativação de plano pago perdida sem rastro. Só o 404 é
    // "não existe" de verdade; o resto LANÇA, o catch do ramo devolve 5xx e o MP reentrega.
    if (r.status === 404) return null;
    const e = new Error(`MP ${r.status} em ${path}`);
    e.mpStatus = r.status;
    throw e;
  };

  // ── Assinaturas (checkout transparente / recorrência) ──────────────────────
  // subscription_preapproval: assinatura criada/ativada → ativa o plano.
  // subscription_authorized_payment: cobrança recorrente → mantém/renova o plano.
  // Mapeia pelo external_reference (userId|planoKey), não pelo valor.
  if (tipo === 'subscription_preapproval' || tipo === 'subscription_authorized_payment') {
    if (!dataId) return res.status(200).json({ ok: true, ignored: 'sem id' });
    if (!ACCESS_TOKEN) return res.status(500).json({ error: 'MP_ACCESS_TOKEN não configurado' });
    // Chave de idempotência JÁ GRAVADA nesta execução — declarada FORA do try porque o
    // catch precisa dela para desfazer a marca (ver o catch ao fim do ramo).
    let idemGravado = null;
    try {
      let preapproval = null;
      let ap = null;
      let cobrancaRecusada = false;
      if (tipo === 'subscription_preapproval') {
        preapproval = await mpGet(`/preapproval/${dataId}`);
      } else {
        // Cobrança recorrente: 'processed' = paga; 'rejected' = falhou.
        ap = await mpGet(`/authorized_payments/${dataId}`);
        const st = ap?.status;
        if (st !== 'processed' && st !== 'rejected') return res.status(200).json({ ok: true, status: st || null });
        // 07/11: o DESFECHO do dinheiro está em `ap.payment.status`, não em `ap.status` (caso Erik, 16/08:
        // `processed` + `payment.status: rejected`). Antes só o espelho financeiro lia o campo certo; o ramo de
        // ativação lia `ap.status` e REATIVAVA o plano e pagava comissão sobre cobrança recusada.
        const pst = String(ap?.payment?.status || '').toLowerCase();
        if (st === 'processed' && ['pending', 'in_process', 'authorized'].includes(pst)) {
          return res.status(200).json({ ok: true, status: st, pagamento: pst, aguardando: true });
        }
        cobrancaRecusada = st === 'rejected' || ['rejected', 'cancelled', 'refunded', 'charged_back'].includes(pst);
        if (ap?.preapproval_id) preapproval = await mpGet(`/preapproval/${ap.preapproval_id}`);
      }
      if (!preapproval) return res.status(200).json({ ok: true, erro: 'preapproval não encontrado' });
      const [userId, planoKey] = String(preapproval.external_reference || '').split('|');
      if (!userId) return res.status(200).json({ ok: true, status: preapproval.status });

      // 19/08: MANDATO ÓRFÃO — rede de segurança. Se o external_reference aponta para um
      // usuário que NÃO existe (ex.: o rollback do assinar-com-cadastro apagou a conta
      // depois de um timeout, mas o mandato ficou vivo no MP), o fantasma seria COBRADO
      // todo mês sem nenhum webhook achar ninguém. Usuário inexistente + mandato vivo =
      // CANCELA o mandato no MP, loga alto e encerra. Falha na checagem segue o fluxo
      // normal (buscarCliente decide) — nunca cancela por não ter conseguido ler.
      if (UUID_RE.test(userId)) {
        try {
          const pr = await fetch(`${_SB_URL}/rest/v1/perfis?id=eq.${userId}&select=id&limit=1`, {
            headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` }, signal: AbortSignal.timeout(8000),
          });
          if (pr.ok) {
            const existe = ((await pr.json().catch(() => [])) || []).length > 0;
            if (!existe) {
              if (['authorized', 'pending'].includes(preapproval.status)) {
                const c = await fetch(`${MP_BASE}/preapproval/${preapproval.id}`, {
                  method: 'PUT',
                  headers: { Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
                  body: JSON.stringify({ status: 'cancelled' }),
                });
                console.error(`[mp-webhook] MANDATO ÓRFÃO cancelado: preapproval=${preapproval.id} user_inexistente=${userId} payer=${preapproval.payer_email || '?'} cancelamento_http=${c.status}`);
                return res.status(200).json({ ok: true, mandato_orfao_cancelado: c.ok, preapproval: String(preapproval.id) });
              }
              console.error(`[mp-webhook] mandato de usuário inexistente (status=${preapproval.status}) — nada a cobrar/cancelar: ${preapproval.id}`);
              return res.status(200).json({ ok: true, mandato_orfao: true, status: preapproval.status });
            }
          }
        } catch { /* checagem best-effort: segue o fluxo normal */ }
      }

      // Espelho local (financeiro). mp_assinaturas = estado da assinatura (para contar
      // assinantes ativos); a cobrança recorrente PROCESSADA vira uma "mensalidade recebida"
      // em mp_pagamentos (origem='recorrente'). Idempotente por id; não bloqueia o fluxo.
      await upsertTabela('mp_assinaturas', 'mp_assinatura_id', {
        mp_assinatura_id: String(preapproval.id || dataId), user_id: userId || null,
        plano_key: planoKey || null, status: preapproval.status || null,
        dados_mp: preapproval, atualizado_em: new Date().toISOString(),
      });
      // ⚠️ O STATUS AQUI É O DO PAGAMENTO, NÃO O DO ENVELOPE (28/08).
      // Até hoje esta linha era `ap.status === 'processed'` → grava `status: 'approved'`. Mas
      // `ap.status` é o estado da TENTATIVA de cobrança recorrente ("o MP processou o evento"),
      // e não o desfecho do dinheiro. O desfecho está em `ap.payment.status`.
      //
      // Custo real: a cobrança do Erik Migliorini em 16/08 voltou `ap.status: 'processed'` com
      // `ap.payment.status: 'rejected'` (cartão recusado, 4 tentativas). Foi espelhada como
      // APROVADA, e `funil_publico` — cujo próprio comentário diz "DINHEIRO QUE ENTROU no
      // gateway" — passou a contar R$ 49,90 de receita que nunca entrou e a exibi-lo em
      // "Últimas contratações" como assinante top2, enquanto o perfil dele já estava
      // corretamente rebaixado para explorador. O painel contradizia o próprio banco.
      //
      // É a forma 1 do CLAUDE.md no lugar mais caro: o erro morava DENTRO de um envelope de
      // sucesso. Agora grava-se o status VERDADEIRO — inclusive `rejected`, que é informação
      // (mostra a recusa e as retentativas), e o funil já filtra por approved/authorized.
      if (tipo === 'subscription_authorized_payment' && ap && ap.payment?.id) {
        const statusReal = String(ap.payment?.status || '').trim() || null;
        await upsertTabela('mp_pagamentos', 'mp_payment_id', {
          mp_payment_id: String(ap.payment.id), user_id: userId || null, plano_key: planoKey || null,
          valor: ap.transaction_amount ?? ap.payment?.transaction_amount ?? null, status: statusReal,
          status_detalhe: ap.payment?.status_detail || ap.rejection_code || null,
          metodo: 'recorrente', origem: 'recorrente', external_ref: preapproval.external_reference || null,
          dados_mp: ap, atualizado_em: new Date().toISOString(),
        });
        if (statusReal && statusReal !== 'approved') {
          console.error(`[mp-webhook] cobranca recorrente NAO aprovada: user=${userId} status=${statusReal} detalhe=${ap.payment?.status_detail || ap.rejection_code || '?'} tentativa=${ap.retry_attempt ?? '?'}`);
        }
      }

      // Idempotência POR TRANSIÇÃO: o preapproval_id se repete durante todo o
      // ciclo de vida da assinatura. Chavear só por (id, tipo) fazia o evento de
      // cancelamento/pausa ser descartado como "duplicado" após o de ativação →
      // acesso pago vitalício. Incluir o status na chave separa as transições.
      // (authorized_payment tem id único por cobrança, então basta o tipo.)
      // 07/11: a cobrança recorrente entra com o DESFECHO na chave — a retentativa aprovada do mesmo
      // authorized_payment, depois de uma recusa, não pode ser descartada como duplicada.
      const idemEvento = tipo === 'subscription_preapproval'
        ? `subscription_preapproval:${preapproval.status}`
        : (cobrancaRecusada ? `${tipo}:recusada` : tipo);   // a paga mantém a chave antiga: marcas já gravadas seguem valendo
      if (await eventoJaProcessado({ gateway: 'mercadopago', gatewayPaymentId: dataId, evento: idemEvento })) {
        return res.status(200).json({ ok: true, duplicado: true });
      }
      // `eventoJaProcessado` INSERE a marca (é insert-e-checa). A partir daqui, qualquer
      // falha do EFEITO precisa desfazê-la — senão a reentrega do MP é descartada como
      // duplicada e a transição se perde de vez. Ver o catch ao fim deste ramo.
      idemGravado = idemEvento;

      // FALHA: cobrança recusada, ou assinatura pausada/cancelada no MP → rebaixa + avisa.
      const assinaturaMorta = preapproval.status === 'paused' || preapproval.status === 'cancelled';
      if (cobrancaRecusada || assinaturaMorta) {
        // TRILHA VEÍCULOS (20/10): recusa/cancelamento da assinatura de veículos não rebaixa nada — o
        // acesso (perfis.acesso_veiculos_ate) vence sozinho. Sem isto, a recusa de R$ 29,90 derrubava o Pro.
        if (ehTrilhaVeiculos(planoKey)) {
          console.log(`[mp-webhook] veículos: ${cobrancaRecusada ? 'cobrança recusada' : `mandato ${preapproval.status}`} para ${userId} — acesso vence no fim do período pago`);
          return res.status(200).json({ ok: true, ignorado: 'trilha_veiculos' });
        }
        // BLINDAGEM (P0.1 do design): NÃO rebaixar cego por userId. Se o cliente tem OUTRO
        // mandato authorized (troca de ciclo: cancelamos o mensal e criamos o anual — a ordem
        // de entrega dos webhooks do MP NÃO é garantida), o cancelamento do antigo não pode
        // clobberar a ativação do novo → senão vira explorador+inadimplente e o cron de
        // UPGRADE nunca resgata (só reativa com !inadimplente_desde).
        const outra = await mpGet(`/preapproval/search?payer_email=${encodeURIComponent(preapproval.payer_email || '')}&status=authorized&limit=10`);
        // Só conta mandato da MESMA trilha (20/10): a assinatura de veículos não segura o Pro.
        const temOutraAtiva = (outra?.results || []).some(p => {
          const [uidRef, planoRef] = String(p.external_reference || '').split('|');
          return uidRef === userId && String(p.id) !== String(preapproval.id) && !ehTrilhaVeiculos(planoRef);
        });
        if (temOutraAtiva) return res.status(200).json({ ok: true, ignorado: 'outro_mandato_ativo' });
        // E NO OUTRO GATEWAY (04/10, pendência 123): a troca para o Asaas cancela este mandato (ver
        // _recorrencia-unica.js) — sem esta checagem o cliente que acabou de pagar no Asaas era
        // rebaixado aqui e recebia o e-mail de "resgate". Erro de consulta = incerto → não rebaixa
        // agora; a reconciliação diária (que já checa o Asaas) decide depois.
        {
          const { subs, erro } = await assinaturasAsaasAtivas({ userId });
          if (subs.some((x) => !ehTrilhaVeiculos(x.plano))) return res.status(200).json({ ok: true, ignorado: 'assinatura_asaas_ativa' });
          if (erro) {
            console.error('[mp-webhook] consulta Asaas falhou — rebaixamento adiado para a reconciliação:', erro);
            return res.status(200).json({ ok: true, ignorado: 'asaas_incerto_reconciliacao_decide' });
          }
        }
        // CANCELAMENTO NÃO TIRA O MÊS JÁ PAGO (01/10). A tela de cancelamento promete "seu acesso
        // continua até o fim do período já pago", e a reconciliação diária já cumpria isso
        // (só rebaixa mandato cancelado depois do `next_payment_date`) — mas ESTE ramo rebaixava
        // no mesmo segundo do cancelamento: o Marcos pagou em 12/09, cancelou em 01/10 e perdeu
        // 11 dias pagos. A régua é a última cobrança APROVADA + 1 mês: quem cancelou em dia
        // segue com acesso até lá (a reconciliação rebaixa depois); quem teve o mandato
        // cancelado por falta de pagamento não tem cobrança recente aprovada e cai na hora,
        // como antes. Cobrança recusada e pausa não passam por aqui. Assessoria é contrato
        // próprio (encerramento pela posse), também fora.
        if (preapproval.status === 'cancelled' && !cobrancaRecusada && !/^assessorado/.test(planoKey || '')) {
          // 28/11: sem `limit` — o MP responde 400 "Invalid value for limit" nesta busca (mesmo defeito
          // consertado em reconciliar-assinaturas-cron.js em 13/10). O 400 travava o cancelamento na fila.
          const hist = await mpGet(`/authorized_payments/search?preapproval_id=${encodeURIComponent(preapproval.id)}`);
          const aprovadas = (hist?.results || [])
            .filter((p) => p?.payment?.status === 'approved' && Number(p?.transaction_amount) > 0)
            .map((p) => Date.parse(p.debit_date || p.date_created))
            .filter(Number.isFinite);
          if (aprovadas.length) {
            const fim = new Date(Math.max(...aprovadas));
            fim.setMonth(fim.getMonth() + 1);
            if (fim.getTime() > Date.now()) {
              console.log(`[mp-webhook] cancelamento de ${userId}: acesso mantido até ${fim.toISOString()} (período pago); a reconciliação rebaixa depois`);
              return res.status(200).json({ ok: true, ignorado: 'periodo_pago_vigente', ate: fim.toISOString() });
            }
          }
        }
        const result = await suspenderPlanoDireto({ userId, gateway: 'mercadopago', planoKey });
        if (result?.suspenso && preapproval.payer_email) {
          // 14/09, pedido do dono: cobrança RECUSADA e CANCELAMENTO de verdade são coisas
          // diferentes pro cliente — mandar "não conseguimos processar sua cobrança" pra quem
          // cancelou de propósito é mensagem errada (e não cumpre o pedido: alertar sobre o
          // risco de perder o timing de praça/leilão sem monitoramento). Só o cancelamento
          // GENUÍNO (preapproval.status === 'cancelled', não 'paused' nem cobrança recusada)
          // dispara o e-mail de RESGATE — geral, pra QUALQUER assinante pago, não só um caso.
          if (assinaturaMorta && preapproval.status === 'cancelled') {
            await enviarEmailResgateCancelamento({ userId, email: preapproval.payer_email }).catch(() => {});
          } else {
            try {
              await enviarEmail({
                from: process.env.EMAIL_FROM || 'BidPro Brasil <nao-responda@bidprobrasil.com.br>',
                to: preapproval.payer_email,
                subject: 'Falha no pagamento da sua assinatura — BidPro Brasil',
                html: `<p>Olá!</p><p>Não conseguimos processar a cobrança da sua assinatura <strong>${preapproval.reason || 'BidPro Brasil'}</strong>. Seu acesso foi temporariamente reduzido ao plano Explorador.</p><p>Para reativar, atualize os dados do cartão na plataforma (Perfil → Assinatura). Assim que o pagamento for aprovado, seu plano volta automaticamente.</p><p>BidPro Brasil</p>`,
                meta: { userId, tipo: 'falha_pagamento_assinatura' },
              });
            } catch { /* não bloqueia */ }
          }
        }
        return res.status(200).json(result);
      }

      // SUCESSO: assinatura autorizada ou cobrança recorrente aprovada → ativa/renova.
      if (preapproval.status === 'authorized' && planoKey) {
        // BACKSTOP (B1): garante UM SÓ mandato MP ativo por usuário. Se o cancelamento da
        // recorrência anterior falhou no front (rede/timeout — falha silenciosa), o cliente
        // ficaria com 2 preapprovals authorized (ex.: mensal 49,90 + anual 449,90) cobrando
        // em paralelo. Ao ativar ESTE mandato, cancela os OUTROS authorized do mesmo userId.
        // Só no evento de AUTORIZAÇÃO (subscription_preapproval), não a cada cobrança recorrente.
        // 04/10 (pendência 123): o backstop cobre os DOIS gateways — é ele, e não mais o checkout,
        // quem cancela a recorrência antiga (MP e Asaas), e só DEPOIS da nova estar autorizada.
        if (tipo === 'subscription_preapproval') {
          await cancelarOutrasRecorrencias({ userId, email: preapproval.payer_email || '', manterMpId: preapproval.id, manterCriadaEm: preapproval.date_created || null, manterPlano: planoKey, origem: 'mp-autorizacao' });
        }
        // Comissão SÓ mediante pagamento recebido: uma cobrança recorrente PROCESSADA
        // (subscription_authorized_payment + ap.status='processed') é dinheiro que ENTROU →
        // carrega a cobrança p/ o motor comissionar cada mensalidade. A mera autorização do
        // mandato (subscription_preapproval, sem ap) passa cobranca=null → ativa sem comissão.
        // Usa ap.payment.id (não ap.id) p/ idempotência e alinhamento com o estorno.
        let cobranca = null;
        if (tipo === 'subscription_authorized_payment' && ap?.status === 'processed' && !cobrancaRecusada && ap?.payment?.id) {
          const valorBrutoAp = ap.transaction_amount ?? ap.payment?.transaction_amount;
          // O corpo do webhook de assinatura não traz transaction_details (só a API de
          // pagamento traz) — busca o pagamento completo só para achar o valor LÍQUIDO que
          // vira base da comissão. Falha aqui NUNCA bloqueia a cobrança: baseComissao desconta a
          // tarifa do MP no lugar do líquido real.
          let valorLiquidoAp = null;
          try {
            const pagCompleto = await mpGet(`/v1/payments/${ap.payment.id}`);
            const liq = Number(pagCompleto?.transaction_details?.net_received_amount);
            if (liq > 0) valorLiquidoAp = liq;
          } catch { /* sem o líquido: baseComissao estima pela tarifa */ }
          cobranca = { gatewayPaymentId: String(ap.payment.id), valor: valorBrutoAp, valorLiquido: valorLiquidoAp };
        }
        const result = await ativarPlanoDireto({ userId, planoKey, gateway: 'mercadopago', cobranca });
        return res.status(200).json(result);
      }
      return res.status(200).json({ ok: true, status: preapproval.status });
    } catch (e) {
      // ROLLBACK DA IDEMPOTÊNCIA (07/08) — o ramo de PAGAMENTO já fazia isso em 6 pontos;
      // o de ASSINATURA não, e a assimetria custava caro: `suspenderPlanoDireto`/
      // `ativarPlanoDireto` LANÇAM em erro de escrita (_webhook-core), então um erro
      // transitório do Supabase caía aqui com a marca já gravada. A reentrega do MP virava
      // `{duplicado:true}` e a suspensão NUNCA acontecia — cliente com cobrança recusada
      // seguia no plano pago sem `inadimplente_desde`. Os dois loops do
      // reconciliar-assinaturas-cron não pegam esse caso: o de downgrade só varre mandato
      // `cancelled`/`paused`, e uma recusa sobre mandato ainda `authorized` não entra lá.
      if (idemGravado) {
        await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: dataId, evento: idemGravado })
          .catch((err) => console.error('[mp-webhook] rollback idempotência falhou:', err?.message || err));
      }
      console.error('[mp-webhook] assinatura:', e.message);
      // 30/11: a causa vai no corpo — a fila grava em `ultimo_erro` e decide se é passageira (MP 429/5xx). Antes
      // ia só "Erro interno" e o alerta não dizia o motivo.
      return res.status(500).json({ error: 'Erro interno', causa: String(e?.message || e).slice(0, 200), mpStatus: e?.mpStatus || null });
    }
  }

  // Apenas processar notificações de pagamento
  if (tipo !== 'payment' || !dataId) {
    return res.status(200).json({ ok: true, ignored: tipo });
  }

  // Busca detalhes completos do pagamento na API MP
  if (!ACCESS_TOKEN) return res.status(500).json({ error: 'MP_ACCESS_TOKEN não configurado' });

  let pagamento;
  try {
    // SDK oficial (24/09). Mesma regra de 19/08: só o 404 é "pagamento não existe"; 429/5xx e falha
    // de rede respondem 500 para o MP reentregar — a notificação nunca se perde.
    try {
      pagamento = await mpSdk.obterPagamento(dataId);
    } catch (e) {
      if (e.status === 404) return res.status(200).json({ ok: true, erro: 'payment not found' });
      if (e.status) return res.status(500).json({ error: `MP ${e.status} ao buscar pagamento — reentregar` });
      throw e;
    }
  } catch (e) {
    console.error('[mp-webhook] erro ao buscar pagamento:', e.message);
    return res.status(500).json({ error: 'Erro interno' });
  }

  const status = pagamento.status;
  // BASE DA COMISSÃO = valor líquido recebido, não o bruto cobrado do cliente (15/09, pedido do
  // dono). `transaction_details.net_received_amount` só existe (e só é > 0) quando o dinheiro
  // REALMENTE entrou — reserva não capturada vem com ele em 0 (mesmo sinal que `ativar-pro-anual`
  // já trata à parte); aqui só interessa como base de comissão, então um 0/ausente vira estimativa pela tarifa.
  const valorLiquidoMp = liquidoMp(pagamento);
  // Quando o dinheiro deste pagamento chega à conta — prende a comissão até lá (ver
  // registrarLiberacaoPagamento). Só em aprovado: pendente ainda não tem data real.
  if (pagamento.status === 'approved' && pagamento.money_release_date) {
    await registrarLiberacaoPagamento({ gatewayPaymentId: String(pagamento.id), liberarEm: pagamento.money_release_date, gateway: 'mercadopago' });
  }

  // Espelho local do pagamento (financeiro) — todas as transições de status. Recorrente vs
  // avulso pelo operation_type do MP. Idempotente por mp_payment_id; roda antes do corte de
  // idempotência para refletir pending→approved→charged_back. Não bloqueia o fluxo.
  {
    const ext = String(pagamento.external_reference || '').trim();
    const [refUser, refPlano] = ext.includes('|') ? ext.split('|') : [];
    const usuario = refUser || pagamento.metadata?.user_id || pagamento.metadata?.userId || null;
    await upsertTabela('mp_pagamentos', 'mp_payment_id', {
      mp_payment_id: String(pagamento.id),
      user_id: usuario,
      plano_key: refPlano || pagamento.metadata?.planoKey || null,
      valor: pagamento.transaction_amount ?? null, status,
      status_detalhe: pagamento.status_detail || null, metodo: pagamento.payment_method_id || null,
      external_ref: ext || null,
      // 25/08: sem vinculo com usuario NAO e venda nossa — e a conta pagando fornecedor
      // (Anthropic/Supabase/Meta) ou Pix de terceiro. Mesma regra do backfill; sem ela o
      // financeiro somava despesa como faturamento.
      origem: !usuario ? 'terceiro' : (pagamento.operation_type === 'recurring_payment' ? 'recorrente' : 'avulso'),
      dados_mp: pagamento, atualizado_em: new Date().toISOString(),
    });
  }

  // Idempotência: o MP reenvia a mesma notificação. Se já tratamos este
  // (pagamento, status), responde OK sem reprocessar.
  // 15/11 (bug bounty 07/11 — achado 8): o 2º reembolso PARCIAL do mesmo pagamento chega com o mesmo status
  // 'partially_refunded' e era descartado como reenvio — o estorno do segundo valor nunca acontecia. A chave do parcial
  // carrega o ACUMULADO devolvido (estornarRecargaMp já trabalha pelo acumulado, então reprocessar não estorna em dobro).
  const statusIdem = status === 'partially_refunded' ? `partially_refunded:${Number(pagamento.transaction_amount_refunded) || 0}` : status;
  if (await eventoJaProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem })) {
    return res.status(200).json({ ok: true, duplicado: true });
  }

  const payer = pagamento.payer || {};
  const contexto = {
    gateway: 'mercadopago',
    valor: pagamento.transaction_amount || 0,
    valorLiquido: valorLiquidoMp,
    descricao: pagamento.description || '',
    email: payer.email || null,
    gatewayCustomerId: payer.id ? String(payer.id) : null,
    gatewayPaymentId: String(pagamento.id),
    metadados: pagamento.metadata || {},
    // Pagamento avulso de serviço (não-assinatura): o webhook não deve elevar plano.
    servico: (pagamento.metadata?.tipo === 'servico'),
  };

  // Produto avulso? external_reference é o uuid da compra (sem pipe).
  const extRefMp = String(pagamento.external_reference || '').trim();
  // Plano pela REFERÊNCIA (`uid|plano`), não pelo valor (20/10): a cobrança recorrente de Veículos (29,90)
  // e do Combo (99,90 = valor do Pro legado no mapearPlano) chega também por aqui. O núcleo decide a trilha.
  if (extRefMp.includes('|')) contexto.planoReferencia = planoDaReferencia(extRefMp);
  // Anual À VISTA (21/10): a referência é `servico:uid:plano_anual`, sem `|` — o plano pago vem no metadata
  // (mp-checkout). Sem isto, estorno de Veículos/Combo anual revogava a trilha errada.
  const planoAnualMeta = pagamento.metadata?.proposito === 'plano_anual'
    ? (['top2', 'veiculos', 'combo'].includes(pagamento.metadata?.plano) ? pagamento.metadata.plano : 'top2') : null;
  if (planoAnualMeta && !contexto.planoReferencia) contexto.planoReferencia = `${planoAnualMeta}_anual`;
  const ehProdutoMp = UUID_RE.test(extRefMp);
  // Honorário de êxito (pagamento Transparente via api/mp-checkout.js, proposito
  // 'honorario_exito' — src/pages/PagarHonorario.jsx): checado ANTES de ehProdutoMp por
  // metadata.tipo, que é o discriminador real (external_reference não é usado aqui).
  const ehHonorarioMp = pagamento.metadata?.tipo === 'honorario_exito' && !!pagamento.metadata?.arrematacao_id;
  // Cobrança avulsa (17/09, api/cobranca-avulsa-criar.js + api/mp-checkout.js): mesmo
  // discriminador por metadata.tipo, external_reference não é usado aqui também.
  const ehCobrancaAvulsaMp = pagamento.metadata?.tipo === 'cobranca_avulsa' && !!pagamento.metadata?.cobranca_id;

  try {
    let result;
    if (status === 'approved') {
      // Investidor Pro ANUIDADE via PIX (pagamento único de 12m): ATIVAÇÃO SERVER-SIDE
      // resiliente — se o cliente fechar o navegador antes do fast-path do front, o Pro
      // ainda ativa aqui. Mesmas guardas do /api/ativar-pro-anual (propósito + VALOR do
      // servidor + idempotência com a MESMA chave 'pix_plano_anual' → nunca ativa em dobro).
      // metadata.tipo continua 'servico' (o caminho genérico do webhook NÃO eleva plano).
      if (pagamento.metadata?.proposito === 'plano_anual') {
        const uidAnual = pagamento.metadata?.user_id;
        if (!uidAnual) return res.status(200).json({ ok: true, ignorado: 'plano_anual_sem_user' });
        // Preço do PLANO PAGO (21/10: Veículos/Combo anual eram conferidos contra o Pro e ignorados). Sem preço legível
        // responde 500 para o MP reenviar — o 200 de antes perdia o pagamento (e a reserva fixa era o preço velho).
        let precoAnual = null;
        try {
          const rc = await fetch(`${_SB_URL}/rest/v1/planos_config?plano_key=eq.${planoAnualMeta}&select=preco_anual`, { headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` } });
          const [row] = rc.ok ? await rc.json().catch(() => []) : [];
          if (row?.preco_anual) precoAnual = Number(row.preco_anual);
        } catch (e) { console.error('[mp-webhook] plano_anual preço:', e?.message || e); }
        if (!(precoAnual > 0)) {
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: String(pagamento.id), evento: statusIdem });
          return res.status(500).json({ error: 'plano_anual_preco_indisponivel' });
        }
        const vAnual = Number(pagamento.transaction_amount) || 0;
        if (!valorConfereComPreco(pagamento, precoAnual)) { // 07/11: aceita o anual com juros absorvidos (valor_base)
          return res.status(200).json({ ok: true, ignorado: 'plano_anual_valor_incompativel' });
        }
        if (await eventoJaProcessado({ gateway: 'mercadopago', gatewayPaymentId: String(pagamento.id), evento: 'pix_plano_anual' })) {
          return res.status(200).json({ ok: true, duplicado: 'plano_anual' });
        }
        try {
          const r = await ativarPlanoDireto({ userId: uidAnual, planoKey: `${planoAnualMeta}_anual`, gateway: 'mercadopago', cobranca: { gatewayPaymentId: String(pagamento.id), valor: vAnual, valorLiquido: valorLiquidoMp } });
          // Recorrência da mesma trilha para de cobrar (cliente que fechou a aba antes do ativar-pro-anual).
          // Pro anual não toca a trilha principal de assessoria/clube (o parcelamento deles é recorrência principal).
          try {
            const rr = await fetch(`${_SB_URL}/rest/v1/perfis?id=eq.${encodeURIComponent(uidAnual)}&select=role`, { headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` } });
            const [pf] = rr.ok ? await rr.json().catch(() => []) : [];
            if (rr.ok && !(planoAnualMeta === 'top2' && /^(assessorado|clube)/.test(pf?.role || ''))) {
              await cancelarOutrasRecorrencias({ userId: uidAnual, email: payer.email || '', manterPagamentoId: String(pagamento.id), manterCriadaEm: pagamento.date_created || null, manterPlano: `${planoAnualMeta}_anual`, origem: 'anual-a-vista-webhook' });
            } else if (!rr.ok) console.error('[mp-webhook] plano_anual: papel ilegível, recorrência antiga não conferida', rr.status);
          } catch (e) { console.error('[mp-webhook] plano_anual recorrência antiga:', e?.message || e); }
          return res.status(200).json({ ok: true, plano_anual: r });
        } catch (e) {
          // O CLIENTE PAGOU: o reenvio do MP PRECISA reprocessar (regra do dono, 05/08).
          // Desmarcar só 'pix_plano_anual' não bastava — a marca EXTERNA (evento=status,
          // gravada bem antes, na entrada do handler) continuava lá e a retentativa do MP
          // morria no guard de duplicidade sem NUNCA chegar aqui. Resultado: R$449,90 pagos
          // e Pro anual jamais ativado, sem reconciliação. Agora as DUAS marcas caem.
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: String(pagamento.id), evento: 'pix_plano_anual' });
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: String(pagamento.id), evento: statusIdem });
          console.error('[mp-webhook] plano_anual ativação:', e?.message);
          return res.status(500).json({ error: 'plano_anual_ativacao_falhou' });
        }
      }
      if (ehHonorarioMp) {
        const arrId = pagamento.metadata.arrematacao_id;
        const arrRes = await fetch(`${_SB_URL}/rest/v1/arrematacoes?id=eq.${arrId}&select=id,honorarios_valor,honorarios_status`, {
          headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` },
        });
        // Leitura FALHA não é "não encontrada" (04/10, varredura): o 200 marcava o evento como
        // processado e o honorário PAGO sumia sem recibo. Falhou → desfaz a marca e devolve 5xx,
        // para o MP/fila reentregar. Só a lista vazia de verdade é "não encontrada".
        if (!arrRes.ok) {
          console.error('[mp-webhook] honorário: leitura da arrematação falhou', arrRes.status, arrId);
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem });
          return res.status(500).json({ error: 'honorario_leitura_falhou' });
        }
        const [arr] = await arrRes.json();
        if (!arr) return res.status(200).json({ ok: true, ignorado: 'honorario_arrematacao_nao_encontrada' });
        if (['pago', 'distribuido'].includes(arr.honorarios_status)) {
          // 19/10: se ESTE pagamento não é uma das partes já gravadas, é dinheiro a mais (2º boleto/link).
          const jaR = await fetch(`${_SB_URL}/rest/v1/honorarios_recebimentos?gateway_payment_id=eq.${pagamento.id}&select=id&limit=1`, { headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` } });
          if (!jaR.ok) throw new Error(`honorário: leitura do recebimento falhou (${jaR.status})`);
          const [jaParte] = await jaR.json();
          if (!jaParte) await registrarPagamentoParaConferir({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, referencia: `arrematacao:${arrId}`, valor: pagamento.transaction_amount, esperado: 0, motivo: 'ja_quitado' });
          return res.status(200).json({ ok: true, ignorado: 'honorario_ja_pago', conferencia: !jaParte });
        }
        // 17/09: o webhook não patcheia mais `arrematacoes` direto — GRAVA A PARTE em
        // honorarios_recebimentos (idempotente por gateway_payment_id, unique) e deixa a
        // trigger `honorarios_recebimentos_fecha_se_completo` do banco decidir se a soma
        // já fecha o honorário. O "esperado" agora é o SALDO restante (total menos partes
        // já confirmadas por fora — Pix externo, cheque), não o valor cheio: o link cobra
        // exatamente esse saldo (api/mp-checkout.js), então o valor pago aqui tem que bater
        // com ele, nunca com o total bruto.
        const jaRes = await fetch(`${_SB_URL}/rest/v1/honorarios_recebimentos?gateway_payment_id=eq.${pagamento.id}&select=id&limit=1`, {
          headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` },
        });
        const [ja] = jaRes.ok ? await jaRes.json() : [];
        if (ja) return res.status(200).json({ ok: true, duplicado: 'honorario_recebimento' });

        const recR = await fetch(`${_SB_URL}/rest/v1/honorarios_recebimentos?arrematacao_id=eq.${arrId}&status=eq.confirmado&select=valor`, {
          headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` },
        });
        const confirmados = recR.ok ? await recR.json() : [];
        const jaRecebido = confirmados.reduce((s, x) => s + Number(x.valor || 0), 0);
        const total = Number(arr.honorarios_valor) || 0;
        const esperado = Math.max(0, Math.round((total - jaRecebido) * 100) / 100);
        // TAXA REPASSADA (30/09): o cliente pagou saldo + taxa do cartão (metadata.taxa_repassada,
        // gravada por api/mp-checkout.js). O que entra como HONORÁRIO é o líquido — senão o total
        // passaria do saldo e a baixa seria recusada como "valor incompatível".
        const taxaRepassada = Math.max(0, Number(pagamento.metadata?.taxa_repassada) || 0);
        const pago = Math.round(((Number(pagamento.transaction_amount) || 0) - taxaRepassada) * 100) / 100;
        // PIX + CARTÃO COMBINADO (17/09): o pagamento pode ser uma PARTE do saldo (Pix
        // parcial escolhido pelo pagador em api/mp-checkout.js), não só o saldo inteiro —
        // então não é mais "bater exato", é "não pode passar do que falta". A trava real
        // contra passar do total é a trigger `honorarios_recebimentos_valida_teto` no
        // banco (raise no INSERT abaixo se, por qualquer corrida, isto ainda assim
        // ultrapassar); aqui só se rejeita o absurdo (pago ≤ 0 ou maior que o saldo atual).
        if (esperado <= 0 || pago <= 0 || pago > esperado + Math.max(1, esperado * 0.01)) {
          console.error('[mp-webhook] honorario valor incompatível', { arrId, pago, esperado, total, jaRecebido });
          await registrarPagamentoParaConferir({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, referencia: `arrematacao:${arrId}`, valor: pago, esperado, motivo: esperado <= 0 ? 'ja_quitado' : 'valor_acima_do_saldo' });
          return res.status(200).json({ ok: true, ignorado: 'honorario_valor_incompativel', conferencia: true });
        }
        // Método real (17/09): antes tudo que vinha do link gravava 'cartao_mp', mesmo Pix —
        // rótulo errado desde que o Pix parcial existe. `payment_method_id` do MP diz 'pix'
        // para Pix; qualquer outro valor aqui (visa/master/elo/...) é cartão.
        // Boleto MP (07/10): payment_type_id 'ticket' (payment_method_id 'bolbradesco').
        const metodoReal = pagamento.payment_method_id === 'pix' ? 'pix_mp'
          : (pagamento.payment_type_id === 'ticket' || pagamento.payment_method_id === 'bolbradesco') ? 'boleto_mp' : 'cartao_mp';
        const insRes = await fetch(`${_SB_URL}/rest/v1/honorarios_recebimentos`, {
          method: 'POST',
          headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({
            arrematacao_id: arrId, metodo: metodoReal, valor: pago, status: 'confirmado',
            justificativa: ({ pix_mp: 'Pago via Pix pelo link de honorários (Mercado Pago)', boleto_mp: 'Pago via boleto pelo link de honorários (Mercado Pago)' }[metodoReal] || 'Pago via cartão pelo link de honorários (Mercado Pago)')
              + (taxaRepassada > 0 ? ` — taxa do ${metodoReal === 'boleto_mp' ? 'boleto' : 'cartão'} de R$ ${taxaRepassada.toFixed(2)} paga pelo cliente, fora do honorário` : ''),
            gateway_payment_id: String(pagamento.id),
          }),
        });
        if (!insRes.ok) {
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem });
          return res.status(502).json({ error: 'honorario_patch_falhou' });
        }
        // O INSERT acima já disparou a trigger `honorarios_recebimentos_fecha_se_completo`
        // (mesma transação) — se a soma bateu o total, `honorarios_status` já está 'pago'
        // neste ponto. Recibo é best-effort: nunca falha a resposta ao MP por causa de e-mail.
        try {
          const posRes = await fetch(`${_SB_URL}/rest/v1/arrematacoes?id=eq.${arrId}&select=honorarios_status`, {
            headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` },
          });
          const [pos] = posRes.ok ? await posRes.json() : [];
          if (pos?.honorarios_status === 'pago') {
            const { enviarReciboHonorario } = await import('./_honorario-recibo.js');
            await enviarReciboHonorario(arrId);
          }
        } catch (e) { console.error('[mp-webhook] recibo honorário falhou:', e?.message || e); }
        return res.status(200).json({ ok: true, honorario: { arrematacao_id: arrId, recebido: pago, saldo_restante: Math.max(0, esperado - pago) } });
      }
      if (ehCobrancaAvulsaMp) {
        const cobId = pagamento.metadata.cobranca_id;
        const cobRes = await fetch(`${_SB_URL}/rest/v1/cobrancas_avulsas?id=eq.${cobId}&select=id,valor,valor_pago_pix,status,gateway_payment_id`, {
          headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}` },
        });
        if (!cobRes.ok) { // mesmo caso do honorário acima (04/10)
          console.error('[mp-webhook] cobrança avulsa: leitura falhou', cobRes.status, cobId);
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem });
          return res.status(500).json({ error: 'cobranca_avulsa_leitura_falhou' });
        }
        const [cob] = await cobRes.json();
        if (!cob) return res.status(200).json({ ok: true, ignorado: 'cobranca_avulsa_nao_encontrada' });
        if (cob.status !== 'aberta') {
          // 19/10: pagamento diferente do que quitou = dinheiro a mais (cobrança já paga/cancelada).
          const outro = String(cob.gateway_payment_id || '') !== String(pagamento.id);
          if (outro) await registrarPagamentoParaConferir({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, referencia: `cobranca:${cobId}`, valor: pagamento.transaction_amount, esperado: 0, motivo: 'ja_quitado' });
          return res.status(200).json({ ok: true, ignorado: 'cobranca_avulsa_ja_paga', conferencia: outro });
        }
        // Dedup por payment_id: mesmo pagamento não pode incrementar valor_pago_pix 2x
        // (reenvio do MP do MESMO evento já é barrado por eventoJaProcessado lá em cima,
        // mas esta é a 2ª camada — o mesmo cuidado do gateway_payment_id único em
        // honorarios_recebimentos, só que aqui é 1 linha só, não um ledger).
        if (String(cob.gateway_payment_id || '') === String(pagamento.id)) {
          return res.status(200).json({ ok: true, duplicado: 'cobranca_avulsa_mesmo_payment' });
        }
        const total = Number(cob.valor) || 0;
        const jaPagoPix = Number(cob.valor_pago_pix) || 0;
        const esperado = Math.max(0, Math.round((total - jaPagoPix) * 100) / 100);
        // 07/11: no cartão parcelado COM JUROS (cliente assume), o MP recebe saldo + juros. O checkout grava o saldo
        // que a parcela cobre em metadata.valor_base; é ele que abate a cobrança (os juros não são "dinheiro a mais").
        // Parcelado SEM JUROS (o BidPro absorve): o checkout envia saldo ÷ (1 + juros do MP) e o cliente paga, com os
        // juros que o MP soma, o próprio saldo — então o teto para aceitar o valor_base é o que o CLIENTE pagou
        // (total_paid_amount), não o transaction_amount.
        const pagoBruto = Number(pagamento.transaction_amount) || 0;
        const pagoCliente = Math.max(pagoBruto, Number(pagamento.transaction_details?.total_paid_amount) || 0);
        const base = Number(pagamento.metadata?.valor_base);
        const pago = Number.isFinite(base) && base > 0 && base <= pagoCliente + 0.15 ? base : pagoBruto;
        // PIX + CARTÃO COMBINADO (17/09): mesmo raciocínio do honorário — o pagamento pode
        // ser uma PARTE do saldo (Pix parcial), não precisa bater exato com o que falta.
        if (esperado <= 0 || pago <= 0 || pago > esperado + Math.max(1, esperado * 0.01)) {
          console.error('[mp-webhook] cobranca_avulsa valor incompatível', { cobId, pago, esperado, total, jaPagoPix });
          await registrarPagamentoParaConferir({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, referencia: `cobranca:${cobId}`, valor: pago, esperado, motivo: esperado <= 0 ? 'ja_quitado' : 'valor_acima_do_saldo' });
          return res.status(200).json({ ok: true, ignorado: 'cobranca_avulsa_valor_incompativel', conferencia: true });
        }
        const completou = pago >= esperado - Math.max(1, esperado * 0.01);
        // Trava otimista (pentest 19/12, #738 e): dois pagamentos parciais processados juntos (MP e Asaas,
        // ou fallback e cron) liam o mesmo valor_pago_pix e um sobrescrevia o outro. O PATCH só vale se o
        // valor e o status ainda são os lidos; senão 0 linhas → 502 e o gateway reentrega com o valor novo.
        const travaPix = cob.valor_pago_pix == null ? 'is.null' : `eq.${cob.valor_pago_pix}`;
        const patchRes = await fetch(`${_SB_URL}/rest/v1/cobrancas_avulsas?id=eq.${cobId}&status=eq.aberta&valor_pago_pix=${travaPix}`, {
          method: 'PATCH',
          headers: { apikey: _SB_SVC, Authorization: `Bearer ${_SB_SVC}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
          body: JSON.stringify(completou
            ? { status: 'paga', pago_em: new Date().toISOString(), gateway_payment_id: String(pagamento.id), valor_pago_pix: pagamento.payment_method_id === 'pix' ? jaPagoPix + pago : jaPagoPix }
            : { valor_pago_pix: jaPagoPix + pago, gateway_payment_id: String(pagamento.id) }),
        });
        if (!patchRes.ok) {
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem });
          return res.status(502).json({ error: 'cobranca_avulsa_patch_falhou' });
        }
        const linhasPix = await patchRes.json().catch(() => null);
        if (!Array.isArray(linhasPix) || !linhasPix.length) {
          console.error('[mp-webhook] cobranca_avulsa mudou durante o processamento; gateway vai reentregar', { cobId });
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem });
          return res.status(502).json({ error: 'cobranca_avulsa_concorrente' });
        }
        return res.status(200).json({ ok: true, cobranca_avulsa: { id: cobId, pago: completou, saldo_restante: completou ? 0 : Math.max(0, esperado - pago) } });
      }
      if (ehProdutoMp) {
        await gravarLiquidoProdutoMp(extRefMp, valorLiquidoMp);
        result = await rpcProduto('confirmar_compra_produto', { p_compra_id: extRefMp, p_gateway: 'mercadopago', p_gateway_payment_id: String(pagamento.id) });
        if (result && result.ok === false) {
          // Efeito falhou → desmarca a idempotência e devolve 5xx p/ o MP reenviar (senão a
          // compra ficaria presa em 'pendente' e a comissão nunca creditaria — sem reconciliação).
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem });
          return res.status(502).json({ error: 'confirmar_compra_produto_falhou', detalhe: result });
        }
        // PAGAMENTO EM DOBRO (13/12, bug bounty): compra já ativa por OUTRO pagamento (fatura do Asaas paga antes, ou
        // um 2º pagamento do MP) era aceita em silêncio. Vai para a conferência, como honorário e cobrança avulsa.
        // Sem id gravado (compra antiga/manual) não há como comparar.
        const gravadoProd = String(result?.gateway_payment_id || '');
        if (result?.ok && result.ja_ativo && gravadoProd && gravadoProd !== String(pagamento.id)) {
          await registrarPagamentoParaConferir({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, referencia: `produto:${extRefMp}`, valor: pagamento.transaction_amount, esperado: 0, motivo: 'ja_quitado' });
          return res.status(200).json({ ok: true, ignorado: 'produto_ja_pago_por_outro_pagamento', conferencia: true });
        }
        // Conversão de anúncio (Meta CAPI + Google Ads offline) — só na ativação DE VERDADE
        // (nunca em `ja_ativo`, que é reenvio do MP sobre uma compra já confirmada antes;
        // contar de novo inflaria o faturamento reportado ao anúncio). Best-effort: nunca
        // impede a resposta 200 — a compra já foi ativada acima, o que importa é medir.
        if (result?.ok && !result.ja_ativo && result.user_id) {
          try {
            const titulo = await tituloDoProduto(result.produto_tipo, result.produto_id);
            await registrarConversaoAnuncio({
              userId: result.user_id, valor: result.valor, gateway: 'mercadopago', email: contexto.email,
              base: `${result.produto_tipo}_${result.produto_id}`,
              contentName: titulo || `${result.produto_tipo} ${result.produto_id}`,
              contentIds: [result.produto_id], contentType: result.produto_tipo,
            });
          } catch (e) { console.error('[mp-webhook] conversao produto:', e?.message || e); }
          // Purchase ao conjunto de dados da CAMPANHA do produto (PPA7D → lançamentos), com a origem da compra.
          await compraMeta({ compraId: extRefMp, email: contexto.email, gateway: 'mercadopago', gatewayPaymentId: String(pagamento.id) });
          await enviarAcessoProduto({ compraId: extRefMp });
        }
        return res.status(200).json({ ok: true, produto: result });
      }
      // 19/10 (bug bounty): pagamento SEM marca nossa (link "Cobrar" do app do MP, Pix de conta MP, pagamento a
      // fornecedor) caía em mapearPlano pelo VALOR — um Pix de R$ 500 com o e-mail de um cliente o fazia
      // assessorado, sem mandato que o rebaixasse depois. Só eleva plano o que o nosso checkout gerou.
      const pagamentoNosso = pagamento.metadata?.origem === 'tsn-app' || !!pagamento.metadata?.user_id
        || extRefMp.includes('|') || pagamento.operation_type === 'recurring_payment';
      if (!pagamentoNosso) {
        console.warn('[mp-webhook] aprovado sem identificação do app — não mapeia plano:', pagamento.id, pagamento.transaction_amount);
        return res.status(200).json({ ok: true, ignorado: 'pagamento_sem_identificacao' });
      }
      // #244 (20/10): assessoria paga pelo MP é a venda do plano assessorado — comissiona e promove como no Asaas.
      result = await processarConfirmado(pagamento.metadata?.proposito === 'assessoria'
        ? { ...contexto, servico: false, planoForcado: 'assessorado' } : contexto);
    } else if (status === 'rejected' || status === 'cancelled') {
      // Compra AVULSA de produto/serviço não é assinatura: PIX que expirou ou cartão recusado só
      // deixa a compra pendente. Sem este guard (que os ramos 'approved' e 'charged_back' já
      // tinham), o assinante em dia que abandonava um PIX de produto era rebaixado a explorador
      // com inadimplente_desde marcado. Mesmo defeito corrigido no asaas-webhook nesta sessão.
      if (ehProdutoMp) return res.status(200).json({ ok: true, ignorado: `produto_${status}` });
      if (ehHonorarioMp) return res.status(200).json({ ok: true, ignorado: `honorario_${status}` });
      if (ehCobrancaAvulsaMp) return res.status(200).json({ ok: true, ignorado: `cobranca_avulsa_${status}` });
      result = await processarRecusado({ ...contexto, motivo: pagamento.status_detail || status });
    } else if (status === 'charged_back') {
      if (ehProdutoMp) {
        // #669: marcada como suspensão por disputa (reativar_compra_produto desfaz se o MP devolver o valor).
        result = await rpcProduto('chargeback_compra_produto', { p_gateway_payment_id: String(pagamento.id) });
        if (result && result.ok === false) {
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem });
          return res.status(502).json({ error: 'estornar_compra_produto_falhou', detalhe: result });
        }
        return res.status(200).json({ ok: true, produto_estorno: result });
      }
      if (ehHonorarioMp) {
        const r = await reverterHonorarioEstornado(pagamento.metadata.arrematacao_id, 'chargeback', String(pagamento.id));
        return res.status(200).json({ ok: true, honorario_estorno: r });
      }
      if (ehCobrancaAvulsaMp) {
        const r = await reverterCobrancaAvulsaEstornada(pagamento.metadata.cobranca_id, 'chargeback', String(pagamento.id));
        return res.status(200).json({ ok: true, cobranca_estorno: r });
      }
      const recargaEstorno = await estornarRecargaMp(pagamento, pagamento.transaction_amount, 'chargeback'); // #248
      // 19/10: o Pro ANUAL pago por PIX vem com metadata.tipo='servico' (para o caminho genérico não
      // elevar plano) — mas no chargeback/reembolso ele É a assinatura: sem isto, R$ 449,90 voltavam
      // e os 12 meses de Pro ficavam. O ramo de recusa NÃO usa isto (PIX expirado rebaixaria o mensal).
      // #244 (20/10): o mesmo vale para a ASSESSORIA (R$ 4.800–6.000): chargeback dela mantinha o acesso.
      result = await processarChargeback({
        ...contexto,
        servico: contexto.servico && !['plano_anual', 'assessoria'].includes(pagamento.metadata?.proposito),
        evento: 'charged_back',
        motivo: pagamento.status_detail || 'charged_back',
        raw: { id: pagamento.id, status, status_detail: pagamento.status_detail },
      });
      if (recargaEstorno) result = { ...result, recarga_estorno: recargaEstorno };
    } else if (status === 'refunded' || status === 'partially_refunded') {
      // Reembolso: estorna a comissão de rede e (no total) suspende o acesso. Antes caía no
      // 'ignored' → a comissão ficava paga sobre dinheiro devolvido (perda dupla / fraude).
      const parcial = status === 'partially_refunded';
      if (ehHonorarioMp) {
        if (parcial) return res.status(200).json({ ok: true, ignorado: 'honorario_reembolso_parcial' });
        const r = await reverterHonorarioEstornado(pagamento.metadata.arrematacao_id, 'reembolso', String(pagamento.id));
        return res.status(200).json({ ok: true, honorario_estorno: r });
      }
      if (ehCobrancaAvulsaMp) {
        if (parcial) return res.status(200).json({ ok: true, ignorado: 'cobranca_avulsa_reembolso_parcial' });
        const r = await reverterCobrancaAvulsaEstornada(pagamento.metadata.cobranca_id, 'reembolso', String(pagamento.id));
        return res.status(200).json({ ok: true, cobranca_estorno: r });
      }
      if (ehProdutoMp) {
        if (parcial) return res.status(200).json({ ok: true, ignorado: 'reembolso_parcial_produto' });
        result = await rpcProduto('estornar_compra_produto', { p_gateway_payment_id: String(pagamento.id) });
        if (result && result.ok === false) {
          await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem });
          return res.status(502).json({ error: 'estornar_compra_produto_falhou', detalhe: result });
        }
        return res.status(200).json({ ok: true, produto_estorno: result });
      }
      // Reembolso de SERVIÇO avulso (recarga, assessoria) estorna a comissão mas NÃO
      // suspende o plano: o assinante devolvido de uma compra avulsa segue pagante.
      // Mesma lacuna do ramo rejected/cancelled — o guard cobria só produto.
      const servicoReemb = contexto.servico && !['plano_anual', 'assessoria'].includes(pagamento.metadata?.proposito); // Pro anual e assessoria (#244): ver chargeback
      const recargaEstorno = await estornarRecargaMp(pagamento,
        parcial ? pagamento.transaction_amount_refunded : (pagamento.transaction_amount_refunded || pagamento.transaction_amount),
        parcial ? 'reembolso_parcial' : 'reembolso');
      result = await processarReembolso({ ...contexto, servico: servicoReemb, suspender: !parcial && !servicoReemb });
      if (recargaEstorno) result = { ...result, recarga_estorno: recargaEstorno };
    } else {
      // pending, in_process, authorized — aguardar próxima notificação
      return res.status(200).json({ ok: true, ignored: status });
    }
    return res.status(200).json(result);
  } catch (e) {
    console.error('[mp-webhook]', e.message);
    // Efeito falhou após a marca de idempotência → desmarca p/ o MP reenviar.
    await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: pagamento.id, evento: statusIdem });
    return res.status(500).json({ error: 'Erro interno' });
  }
}
