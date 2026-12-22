/**
 * /api/reconciliar-assinaturas-cron — rede de segurança das assinaturas MP.
 *
 * Caso raro: o cliente paga (preapproval 'authorized' no MP), mas a ativação
 * direta E o webhook falham juntos → fica pagando e preso no Explorador.
 * Este cron varre os preapprovals AUTORIZADOS no MP e, se o usuário do
 * external_reference (userId|plano) ainda está como 'explorador' (e não é
 * inadimplência), reativa o plano. Idempotente.
 *
 * Roda 1x/dia (vercel.json). Autorizado por CRON_SECRET.
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { processarNotas } from './_notas-fiscais.js';
import { isCronAuthorized } from './_auth.js';
import { ativarPlanoDireto, suspenderPlanoDireto, ehTrilhaVeiculos } from './_webhook-core.js';
import { planoDaAssinaturaAsaas } from './_recorrencia-unica.js';
import { createClient } from '@supabase/supabase-js';
import { preencherDocumentosPendentes } from './_signatario.js';
import { valorConfereComPreco } from './_gateway-taxas.js';
import { liquidoMp } from './_base-comissao.js';

const MP_TOKEN = (process.env.MP_ACCESS_TOKEN || '').trim();

// Pro ANUAL vigente: âncora no perfil por plano_vencimento — REANCORADO a cada renovação
// (ativarPlanoDireto/processarConfirmado). Medir por plano_pago_em quebrava no ano 2 do
// recorrente (a janela de 13m expirava com o mandato ativo → rebaixava quem paga — P1.1).
function proAnualVigente(perfil) {
  if (!/anual/i.test(perfil?.plano_ciclo || '') || !perfil?.plano_vencimento) return false;
  const venc = new Date(perfil.plano_vencimento).getTime();
  return Number.isFinite(venc) && venc > Date.now();
}
// Assinatura ativa no Asaas (outro gateway) — quem cancelou no MP e re-assinou no Asaas.
async function temAssinaturaAsaasAtiva(asaasId) {
  const c = await checarAsaasAtivo(asaasId);
  return c.ativo; // compat (usado no loop de DOWNGRADE, onde false-on-erro é conservador o bastante)
}
// Versão TRI-ESTADO para o loop de rebaixamento anual (B3): distingue "ativo" de
// "erro de consulta" — um 5xx/timeout NÃO pode ser lido como "sem assinatura" e derrubar
// quem paga. { ativo, erro }.
async function checarAsaasAtivo(asaasId) {
  const ASAAS_KEY = (process.env.ASAAS_API_KEY || '').trim();
  if (!asaasId || !ASAAS_KEY) return { ativo: false, erro: false };
  try {
    const url = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
    const r = await fetch(`${url}/subscriptions?customer=${encodeURIComponent(asaasId)}&status=ACTIVE&limit=20`, { headers: { access_token: ASAAS_KEY } });
    if (!r.ok) return { ativo: false, erro: true };          // consulta falhou → INCERTO
    const d = await r.json().catch(() => null);
    if (d == null) return { ativo: false, erro: true };
    // Só a trilha PRINCIPAL segura o plano (20/10): a assinatura de Veículos não mantém o Pro vivo.
    return { ativo: (d?.data || []).some((x) => !ehTrilhaVeiculos(planoDaAssinaturaAsaas(x))), erro: false };
  } catch { return { ativo: false, erro: true }; }
}

// IMPORTANTE: exportar por MÉTODO nomeado (GET/POST), não `export default`. No runtime
// Node da Vercel, `export default` é tratado como assinatura Express `(req, res)` e o
// `Response` retornado é IGNORADO — a função nunca sinaliza fim e trava até o maxDuration
// (504) a cada execução. Com GET/POST o `req` é um Request Web e o `Response` é honrado.
export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (!isCronAuthorized(req)) return new Response('unauthorized', { status: 401 });
  if (!MP_TOKEN) return new Response(JSON.stringify({ error: 'MP_ACCESS_TOKEN ausente' }), { status: 500 });
  if (!process.env.VITE_SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    return new Response(JSON.stringify({ error: 'Supabase não configurado' }), { status: 500 });
  }
  const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

  // DOCUMENTOS COM LACUNA DO SIGNATÁRIO (01/10): termo/procuração aguardando assinatura que ainda têm
  // "[CPF/CNPJ DO SIGNATÁRIO]"/"[ENDEREÇO DO SIGNATÁRIO]" são preenchidos com o que o sistema sabe
  // (perfil com CPF decifrado aqui, no servidor; ou o último documento que o cliente assinou).
  let signatario = null;
  try {
    const sbRest = (path, opts = {}) => fetch(`${process.env.VITE_SUPABASE_URL}/rest/v1/${path}`, { ...opts,
      headers: { apikey: process.env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    signatario = await preencherDocumentosPendentes(sbRest);
  } catch (e) { signatario = { erro: String(e?.message || e).slice(0, 120) }; }

  let verificados = 0, corrigidos = 0, rebaixados = 0;
  // 14/10: o 429 seguiu mesmo com a nova tentativa de 2 s — o limite do MP é de RAJADA no /preapproval/search
  // (5-6 buscas no mesmo segundo; só há 8 assinaturas, o volume é pequeno). Espaça as chamadas em 700 ms.
  let ultimaMp = 0;
  const mpGet = async (path) => {
    const falta = ultimaMp + 700 - Date.now();
    if (falta > 0) await new Promise(ok => setTimeout(ok, falta));
    ultimaMp = Date.now();
    let r = await fetch(`https://api.mercadopago.com${path}`, { headers: { Authorization: `Bearer ${MP_TOKEN}` } });
    // 13/10: o MP devolve 429 "local_rate_limited" em rajada (este cron + o da fila de webhook, que
    // roda a cada minuto, no mesmo token). Uma nova tentativa após o Retry-After (teto 5 s) resolve
    // o transitório; persistindo, segue o null de falha (fail-closed nos chamadores).
    // 15/10: com 1 só nova tentativa o 429 seguiu em ~5 de 24 rodadas — agora até 2 novas tentativas,
    // 5 s e 15 s (o cron tem 300 s e faz poucas chamadas). Persistindo, continua o fail-closed.
    for (const base of [5000, 15000]) {
      if (r.status !== 429) break;
      const espera = Math.min(15000, Math.max(base, (Number(r.headers.get('retry-after')) || 0) * 1000));
      await new Promise(ok => setTimeout(ok, espera));
      ultimaMp = Date.now();
      r = await fetch(`https://api.mercadopago.com${path}`, { headers: { Authorization: `Bearer ${MP_TOKEN}` } });
    }
    // 13/10: o null sozinho não dizia POR QUE — "histórico indisponível" repetia 1×/h sem o status.
    if (!r.ok) console.error('[reconciliar] MP', path.split('?')[0], 'HTTP', r.status, (await r.text().catch(() => '')).slice(0, 160));
    return r.ok ? r.json() : null;
  };
  try {
    // ── UPGRADE: pagou (authorized) mas segue no Explorador → reativa. ─────────
    for (let offset = 0; offset < 3000; offset += 100) {
      // Via mpGet (13/10): ganha o log do status e a nova tentativa no 429 — o fetch cru daqui
      // encerrava a varredura em silêncio. Falha → null → lista vazia → para (não ativa ninguém).
      const data = await mpGet(`/preapproval/search?status=authorized&offset=${offset}&limit=100`);
      const results = data?.results || [];
      if (!results.length) break;

      for (const sub of results) {
        const [userId, planoKey] = String(sub.external_reference || '').split('|');
        if (!userId || !planoKey) continue;
        verificados++;
        // Espelho local (financeiro): mantém mp_assinaturas em dia + backfilla o histórico.
        try {
          await supabase.from('mp_assinaturas').upsert({
            mp_assinatura_id: String(sub.id), user_id: userId, plano_key: planoKey,
            status: sub.status || null, dados_mp: sub, atualizado_em: new Date().toISOString(),
          }, { onConflict: 'mp_assinatura_id' });
        } catch { /* espelho — não bloqueia a reconciliação */ }
        const { data: perfil } = await supabase.from('perfis').select('role, inadimplente_desde, acesso_veiculos_ate').eq('id', userId).maybeSingle();
        // Órfão: assinatura autorizada no MP, mas o cliente segue no Explorador
        // (e não é suspensão por inadimplência). Reativa o plano contratado.
        // TRILHA VEÍCULOS (20/10): o órfão é "acesso a veículos vencido" (o role não muda); o Combo é órfão
        // pelos dois lados. A reativação é idempotente por pagamento (estenderAcessoVeiculos).
        // Combo fica só no caso de órfão do Pro: ele passa pela ativação inteira (conversão de anúncio), e
        // repetir com a mesma cobrança todo dia inflaria a medição. Veículos é idempotente de ponta a ponta.
        const acessoVencido = ehTrilhaVeiculos(planoKey) && !(perfil?.acesso_veiculos_ate && Date.parse(perfil.acesso_veiculos_ate) > Date.now());
        const orfaoPrincipal = !ehTrilhaVeiculos(planoKey) && perfil?.role === 'explorador' && !perfil?.inadimplente_desde;
        if (perfil && (orfaoPrincipal || acessoVencido)) {
          // BLINDAGEM (P0.4): NÃO re-conceder plano a quem exerceu a garantia de 7 dias. O
          // cancelamento MP na garantia é best-effort; se o PUT falhou, o preapproval segue
          // authorized e este loop re-concederia o plano REEMBOLSADO. Pula se há reembolso.
          const { data: garantia } = await supabase.from('reembolsos_garantia').select('id').eq('user_id', userId).limit(1).maybeSingle();
          if (garantia) continue;
          // MANDATO AUTORIZADO NÃO É PAGAMENTO (16/08). O laço acima varre
          // `preapproval/search?status=authorized`, que devolve todo mandato que o MP tem
          // permissão de cobrar — inclusive o de quem NUNCA pagou. Concedendo o plano só
          // por estar nessa lista, este cron reproduzia em rotina o mesmo defeito que hoje
          // foi corrigido nas seis portas do checkout: bastava o cartão ser válido.
          // Agora exige a fatura: `/authorized_payments` é o histórico de cobranças DESTE
          // mandato; sem uma processada/aprovada, não há o que reativar. Quando há, ela vai
          // como `cobranca` — o que também restaura a recuperação legítima de quem pagou e
          // perdeu o webhook, caso que a guarda de `ativarPlanoDireto` sozinha barraria.
          // 13/10: `limit=20` dava HTTP 400 ("Invalid value for limit") — a checagem NUNCA rodou desde
          // 18/09 (o log só passou a dizer o motivo hoje). E ela aceitava QUALQUER cobrança aprovada do
          // histórico: o mandato 059f6e7a… pagou em 06/08 e foi RECUSADO em 06/09 e 06/10 — com o 400
          // consertado, seria reativado como pagante. Vale só cobrança aprovada nos últimos 35 dias.
          const pagos = await mpGet(`/authorized_payments/search?preapproval_id=${encodeURIComponent(sub.id)}`);
          if (pagos === null) { console.error('[reconciliar] histórico de cobranças indisponível para', sub.id, '— não ativa às cegas'); continue; }
          const recente = Date.now() - 35 * 864e5;
          const cobrado = (pagos?.results || []).find(p =>
            (p?.status === 'processed' || p?.payment?.status === 'approved') && p?.payment?.status !== 'rejected'
            && Number(p?.transaction_amount) > 0
            && Date.parse(p?.debit_date || p?.date_created || p?.last_modified || '') >= recente);
          if (!cobrado) continue;
          try {
            // Líquido real para a comissão (15/12); sem ele, baseComissao desconta a tarifa do MP.
            const pag = cobrado.payment?.id ? await mpGet(`/v1/payments/${cobrado.payment.id}`) : null;
            await ativarPlanoDireto({ userId, planoKey, gateway: 'mercadopago',
              cobranca: { gatewayPaymentId: String(cobrado.payment?.id || cobrado.id), valor: cobrado.transaction_amount, valorLiquido: liquidoMp(pag) } });
            corrigidos++;
          }
          catch (e) { console.error('[reconciliar] ativar', userId, e?.message); }
        }
      }
      const total = Number(data?.paging?.total || 0);
      if (offset + 100 >= total) break;
    }

    // ── PAGOU E NÃO TEM ACESSO: pagamento AVULSO de plano (regra do dono, 05/08) ──
    // A varredura acima cobre PREAPPROVAL (assinatura recorrente). O Pro ANUAL via PIX é
    // pagamento AVULSO com metadata.proposito='plano_anual' — ficava FORA de qualquer
    // reconciliação: se a ativação no webhook falhasse, o cliente pagava R$449,90 e nada
    // nem ninguém corrigia. O bug de idempotência que causava isso foi corrigido em
    // mp-webhook (as duas marcas caem no erro), mas a regra do dono é categórica: "se o
    // cliente pagou, deve ter acesso". Esta passagem é a rede que não depende do webhook.
    // Idempotente: ativarPlanoDireto não re-concede o que já está ativo, e a escada
    // anti-rebaixamento impede que um anual antigo derrube um tier maior atual.
    try {
      const { data: pagosAvulsos } = await supabase
        .from('mp_pagamentos')
        .select('mp_payment_id, valor, dados_mp, criado_em')
        .eq('status', 'approved')
        .order('criado_em', { ascending: false })
        .limit(300);
      const precosAnuais = {};
      for (const pg of (pagosAvulsos || [])) {
        const meta = pg?.dados_mp?.metadata || {};
        if (meta.proposito !== 'plano_anual') continue;
        const uid = meta.user_id;
        if (!uid) continue;
        // 19/10 (bug bounty): um anual pago HÁ MAIS DE 12 MESES já foi consumido. Sem esta trava, ao vencer o
        // plano esta passagem reativava com a MESMA cobrança antiga e o ativarPlanoDireto dava +12 meses — renovação
        // anual de graça, para sempre.
        if (Date.now() - new Date(pg.criado_em).getTime() > 365 * 86400_000) continue;
        // 21/10 (bug bounty): o plano PAGO vem no metadata (mp-checkout) e o VALOR é conferido contra o preço anual
        // dele. Antes ativava sempre o Pro e sem olhar o valor: um PIX de R$ 1 com proposito=plano_anual virava 12
        // meses de Pro, e Veículos/Combo anual ganhavam o plano errado. Sem `plano` = pagamento antigo, só havia o Pro.
        const planoPago = ['top2', 'veiculos', 'combo'].includes(meta.plano) ? meta.plano : 'top2';
        if (!(planoPago in precosAnuais)) {
          const { data: pc, error: ePc } = await supabase.from('planos_config').select('preco_anual').eq('plano_key', planoPago).maybeSingle();
          precosAnuais[planoPago] = ePc ? null : (Number(pc?.preco_anual) || null);
          if (ePc) console.error('[reconciliar] preço anual ilegível', planoPago, ePc.message);
        }
        const precoA = precosAnuais[planoPago];
        if (!(precoA > 0)) continue;                           // sem preço = não sei → não ativa
        // 07/11: aceita também o anual com juros absorvidos pelo BidPro (metadata.valor_base + total pago pelo cliente).
        if (!valorConfereComPreco(pg.dados_mp || { transaction_amount: pg.valor }, precoA)) continue;
        verificados++;
        const { data: perfil } = await supabase.from('perfis')
          .select('role, plano_ciclo, plano_vencimento, inadimplente_desde, acesso_veiculos_ate').eq('id', uid).maybeSingle();
        if (!perfil || perfil.inadimplente_desde) continue;
        const veiculosVigente = perfil.acesso_veiculos_ate && new Date(perfil.acesso_veiculos_ate) > new Date();
        if (planoPago === 'veiculos' ? veiculosVigente : (proAnualVigente(perfil) && (planoPago !== 'combo' || veiculosVigente))) continue;
        if (planoPago !== 'veiculos' && ['assessorado', 'clube'].includes(perfil.role)) continue; // tier MAIOR: não mexe
        // Garantia de 7 dias exercida → não re-conceder o que foi reembolsado (mesma
        // blindagem P0.4 do laço de preapproval).
        const { data: garantia } = await supabase.from('reembolsos_garantia').select('id').eq('user_id', uid).limit(1).maybeSingle();
        if (garantia) continue;
        try {
          await ativarPlanoDireto({ userId: uid, planoKey: `${planoPago}_anual`, gateway: 'mercadopago',
            cobranca: { gatewayPaymentId: String(pg.mp_payment_id), valor: Number(pg.valor) || 0, valorLiquido: liquidoMp(pg.dados_mp) } });
          corrigidos++;
          console.log('[reconciliar] plano anual pago e sem acesso → ativado', uid, pg.mp_payment_id);
        } catch (e) { console.error('[reconciliar] anual avulso', uid, e?.message); }
      }
    } catch (e) { console.error('[reconciliar] varredura avulsos:', e?.message); }

    // ── DOWNGRADE: cancelou/pausou E o período pago já terminou → rebaixa. ─────
    // Mantém o acesso até o fim do período pago (next_payment_date); só rebaixa
    // depois disso. Rede de segurança caso o webhook de cancelamento não chegue.
    const agora = new Date();
    for (const status of ['cancelled', 'paused']) {
      for (let offset = 0; offset < 3000; offset += 100) {
        const data = await mpGet(`/preapproval/search?status=${status}&offset=${offset}&limit=100`);
        const results = data?.results || [];
        if (!results.length) break;

        for (const sub of results) {
          const [userId, planoKey] = String(sub.external_reference || '').split('|');
          if (!userId || !planoKey) continue;
          // Espelho local (financeiro): reflete cancelamento/pausa em mp_assinaturas.
          try {
            await supabase.from('mp_assinaturas').upsert({
              mp_assinatura_id: String(sub.id), user_id: userId, plano_key: planoKey,
              status: sub.status || null, dados_mp: sub, atualizado_em: new Date().toISOString(),
            }, { onConflict: 'mp_assinatura_id' });
          } catch { /* espelho — não bloqueia */ }
          // ASSESSORIA é recorrência FINITA (12×): o preapproval terminar/cancelar é o
          // fim NORMAL do parcelamento, não perda de plano — o encerramento da assessoria
          // é pelo fluxo de POSSE (marcar-posse), nunca pelo gateway (regra do dono 30/07).
          if (/^assessorado/.test(planoKey)) continue;
          // Mandato de VEÍCULOS cancelado não rebaixa nada: o acesso vence sozinho (20/10).
          if (ehTrilhaVeiculos(planoKey)) continue;
          // Período pago ainda vigente → mantém acesso. Sem data confiável, não
          // rebaixa (conservador: o webhook é o caminho primário).
          const fim = sub.next_payment_date ? new Date(sub.next_payment_date) : null;
          if (!fim || fim > agora) continue;

          const { data: perfil } = await supabase.from('perfis').select('role, asaas_id, plano_ciclo, plano_pago_em, plano_vencimento').eq('id', userId).maybeSingle();
          if (!perfil || perfil.role === 'explorador') continue;
          // Anti-flip: não rebaixa quem está num degrau MAIOR que o plano desta
          // assinatura (ex.: virou assessorado/clube e o preapproval antigo do Pro
          // foi cancelado — o plano vigente não depende mais dele).
          const RANK = { explorador: 0, top2: 1, top2_anual: 1, combo: 1, assessorado: 2, assessorado_anual: 2, clube: 3, clube_anual: 3 };
          if ((RANK[perfil.role] ?? 99) > (RANK[planoKey] ?? 0)) continue;

          // Não rebaixa quem tem assinatura ATIVA no MP (re-assinou após cancelar).
          // Busca por `payer_id` — `/preapproval/search` NÃO devolve `payer_email` (achado
          // 04/08: a chave nem existe no payload). Com `payer_email=` vazio o filtro era
          // ignorado pelo MP e a busca voltava QUALQUER assinatura autorizada da conta →
          // este `continue` disparava sempre e a rede de rebaixamento nunca agia. Sem
          // `payer_id` (não deveria acontecer) preferimos o conservador: não rebaixa.
          const payerId = sub.payer_id || sub.payer?.id;
          if (!payerId) continue;
          const ativoBruto = await mpGet(`/preapproval/search?payer_id=${encodeURIComponent(payerId)}&status=authorized&limit=20`);
          // Só mandato da trilha PRINCIPAL segura o plano (20/10) — o de Veículos não é "re-assinou o Pro".
          const ativo = ativoBruto === null ? null
            : { results: (ativoBruto?.results || []).filter((x) => !ehTrilhaVeiculos(String(x.external_reference || '').split('|')[1])) };
          // mpGet devolve null em falha (429/5xx/timeout) — `ativo?.results?.length` vira
          // undefined (falsy) e o `continue` de baixo NÃO disparava, deixando o rebaixamento
          // seguir às cegas para quem pode muito bem ter assinatura ativa (bug bounty 03/09).
          // Mesmo princípio fail-closed já usado 100 linhas acima (pagos === null → continue).
          if (ativo === null) { console.error('[reconciliar] verificação de assinatura ativa falhou para', payerId, '— não rebaixa às cegas'); continue; }
          if (ativo?.results?.length) continue;
          // ...NEM quem tem o plano vivo por OUTRA via (bug bounty #9): re-assinou no Asaas
          // ou pagou o Pro ANUAL avulso (sem recorrência). Sem isto, o cron rebaixava todo
          // dia e a mensalidade Asaas/o anual "recuperava" — flip-flop com dias sem acesso.
          if (proAnualVigente(perfil) || await temAssinaturaAsaasAtiva(perfil.asaas_id)) continue;

          try { await suspenderPlanoDireto({ userId, gateway: 'mercadopago' }); rebaixados++; }
          catch (e) { console.error('[reconciliar] rebaixar', userId, e?.message); }
        }
        const total = Number(data?.paging?.total || 0);
        if (offset + 100 >= total) break;
      }
    }

    // ── ANUAL VENCIDO (regra b materializada + fim do anual/legado) ───────────
    // A âncora anual expirou. Se o cliente re-assinou (mandato ativo em qualquer gateway),
    // o webhook já regravou ciclo/vencimento → nada a fazer. Sem mandato ativo → o anual
    // terminou (agendou mensal e não reautorizou, cancelou, ou legado avulso vencido):
    // rebaixa a explorador e limpa a âncora. GRAÇA de 5 dias evita rebaixar um recorrente
    // cuja renovação está sendo processada perto do vencimento.
    const grace = new Date(Date.now() - 5 * 24 * 3600 * 1000).toISOString();
    // 'cortesia' entra junto com 'anual' (26/08): a compra de produto passou a conceder
    // plano por N meses (regra `produto.concede_plano`), e o acesso concedido precisa
    // VENCER. Filtrar só por 'anual' deixaria a cortesia sem rebaixamento nenhum — o
    // cliente ganharia 6 meses e ficaria com eles para sempre, sem erro e sem log.
    const { data: anuaisVencidos, error: eVenc } = await supabase.from('perfis')
      .select('id, role, plano_ciclo, plano_vencimento, ciclo_agendado, asaas_id, mp_preapproval_id')
      .in('plano_ciclo', ['anual', 'cortesia']).lt('plano_vencimento', grace)
      .in('role', ['top2', 'top2_anual']);
    // Sem esta checagem, uma falha de leitura vira "ninguém a rebaixar" — a lista vazia
    // que não sabe que falhou (forma nº 2 do CLAUDE.md). Um DELETE/UPDATE que não alcança
    // nada não dá erro, e o acesso pago seguiria de graça em silêncio.
    if (eVenc) throw new Error(`leitura de vencidos falhou: ${eVenc.message}`);
    for (const p of (anuaisVencidos || [])) {
      // FAIL-SAFE (B3): só rebaixa com CONFIRMAÇÃO de que não há mandato ativo. Qualquer
      // INCERTEZA (erro/timeout de gateway) → pula — um 5xx transitório na janela de renovação
      // NÃO pode derrubar quem está pagando (auto-recupera no próximo cron).
      let mandatoAtivo = false, incerto = false;
      const asaas = await checarAsaasAtivo(p.asaas_id);
      if (asaas.erro) incerto = true; else if (asaas.ativo) mandatoAtivo = true;
      if (!mandatoAtivo && p.mp_preapproval_id) {
        const pre = await mpGet(`/preapproval/${p.mp_preapproval_id}`);
        if (pre == null) incerto = true;                 // consulta MP falhou → INCERTO
        else if (pre.status === 'authorized') mandatoAtivo = true; // renovando → não rebaixa
      }
      if (mandatoAtivo || incerto) continue;
      // Anual encerrado (confirmado sem mandato): fim do acesso (nunca cobramos a mensal sem
      // reautorização — regra b é consent-based). Limpa âncora/agendamento; role_anterior p/ reativar.
      const upd = { role: 'explorador', role_anterior: p.role, plano_ciclo: null, plano_vencimento: null, ciclo_agendado: null };
      const { error: e2 } = await supabase.from('perfis').update(upd).eq('id', p.id);
      if (!e2) rebaixados++;
    }

    // ── DOWNGRADE AGENDADO NÃO AUTORIZADO (#246, 20/10) ───────────────────────
    // /api/agendar-plano cancela a renovação nos dois gateways e grava plano_agendado. Se o cliente autoriza o
    // plano menor, a ativação cumpre a troca e limpa a marca. Se NÃO autoriza, nada encerrava o plano maior —
    // o laço de DOWNGRADE acima só enxerga mandato MP cancelado, e o Clube/Pro mensal do Asaas seguia de graça.
    // Mesma graça de 5 dias e o mesmo fail-safe: só rebaixa com confirmação de que não há mandato ativo.
    const { data: agendadosVencidos, error: eAg } = await supabase.from('perfis')
      .select('id, role, plano_agendado, asaas_id, mp_preapproval_id')
      .not('plano_agendado', 'is', null).lt('plano_vencimento', grace)
      .in('role', ['top2', 'top2_anual', 'clube', 'clube_anual']);
    if (eAg) throw new Error(`leitura de downgrades agendados falhou: ${eAg.message}`);
    for (const p of (agendadosVencidos || [])) {
      let mandatoAtivo = false, incerto = false;
      const asaas = await checarAsaasAtivo(p.asaas_id);
      if (asaas.erro) incerto = true; else if (asaas.ativo) mandatoAtivo = true;
      if (!mandatoAtivo && p.mp_preapproval_id) {
        const pre = await mpGet(`/preapproval/${p.mp_preapproval_id}`);
        if (pre == null) incerto = true;
        else if (pre.status === 'authorized') mandatoAtivo = true;
      }
      if (mandatoAtivo || incerto) continue;
      const upd = { role: 'explorador', role_anterior: p.role, plano_ciclo: null, plano_vencimento: null, plano_agendado: null };
      const { error: e3 } = await supabase.from('perfis').update(upd).eq('id', p.id);
      if (e3) console.error('[reconciliar] downgrade agendado vencido', p.id, e3.message);
      else { rebaixados++; console.log('[reconciliar] downgrade agendado sem autorização → explorador', p.id, p.role, '→', p.plano_agendado); }
    }
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message }), { status: 500 });
  }
  // Carona (22/12): notas de venda. Nunca lança; com app_config.nf_emissao desligado só lê a configuração.
  const notas = await processarNotas();
  return new Response(JSON.stringify({ ok: true, verificados, corrigidos, rebaixados, signatario, notas }), { headers: { 'Content-Type': 'application/json' } });
}
