/**
 * /api/reconciliar-asaas-cron — rede de segurança das assinaturas ASAAS.
 *
 * O Asaas é o gateway de BACKUP do Mercado Pago. Se o cliente paga no Asaas mas o
 * WEBHOOK falha (fila pausada, token divergente, indisponibilidade), ele fica pagando
 * e preso no Explorador. Este cron espelha a reconciliação do MP
 * (reconciliar-assinaturas-cron.js), com uma diferença importante: o Asaas NÃO carrega
 * external_reference, então o vínculo com o usuário é pelo E-MAIL do customer e o plano
 * vem do VALOR pago (mapearPlano) — a mesma regra do webhook.
 *
 * O que faz (idempotente, best-effort):
 *  - Varre os pagamentos PAGOS (CONFIRMED/RECEIVED) criados nos últimos 45 dias.
 *  - Resolve o e-mail do customer, acha o perfil e, se ele segue 'explorador' e NÃO é
 *    inadimplência, ativa o plano do valor pago e grava o asaas_id no perfil (para o
 *    webhook localizar o cliente pelo ID daí em diante).
 *  - Só age quando o papel está errado → rodar de novo não repete nada.
 *
 * NÃO credita comissão (igual à reconciliação do MP): comissão é responsabilidade do
 * webhook. Este cron cuida apenas de não deixar cliente pago preso no plano grátis.
 *
 * Roda de 6/6h (vercel.json). Autorizado por CRON_SECRET (Authorization: Bearer).
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { isCronAuthorized } from './_auth.js';
import { supabase, buscarCliente, ativarPlanoDireto, mapearPlano, planoDaReferencia } from './_webhook-core.js';
import { alertarErro } from './_error-alert.js';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // externalReference de compra de produto

const ASAAS_URL = process.env.ASAAS_ENV === 'sandbox'
  ? 'https://api-sandbox.asaas.com/v3'
  : 'https://api.asaas.com/v3';
const ASAAS_KEY = (process.env.ASAAS_API_KEY || '').trim();

// FALHA da API (auth/rede/5xx) precisa ser DISTINGUÍVEL de "sem resultados" — um `null`
// genérico aqui, dentro do laço de paginação abaixo, vira silenciosamente "fim das páginas"
// e a rede de segurança do Asaas passaria a reportar "ok" mesmo com a chave revogada/expirada
// (a mesma forma nº 4 já documentada no HANDOFF: null como "acabou").
class ErroAsaasApi extends Error {}
async function asaasGet(path) {
  const r = await fetch(`${ASAAS_URL}${path}`, { headers: { access_token: ASAAS_KEY } });
  if (!r.ok) {
    const corpo = await r.text().catch(() => '');
    throw new ErroAsaasApi(`HTTP ${r.status} em ${path}: ${corpo.slice(0, 300)}`);
  }
  return r.json();
}

// IMPORTANTE: exportar por MÉTODO nomeado (GET/POST), não `export default`. No runtime
// Node da Vercel, `export default` é tratado como assinatura Express (req, res) e o
// `Response` retornado é IGNORADO — a função trava até o maxDuration (504) a cada run.
// O pagamento é ANTERIOR à última recusa de cobrança registrada no perfil? (achado 5, 15/11). Leitura que falha
// devolve true — fail-closed: sem saber, não reativa; a varredura seguinte tenta de novo.
async function pagoAntesDaRecusa(userId, p) {
  const { data, error } = await supabase.from('perfis').select('pagamento_erro_data').eq('id', userId).maybeSingle();
  if (error) { console.error('[reconciliar-asaas] recusa ilegível, pagamento pulado:', p.id, error.message); return true; }
  return dataPagamentoAnteriorARecusa(p, data?.pagamento_erro_data);
}
/** Puro (testado em scripts/testes/reconciliar-pagamento-antes-da-recusa.mjs). */
export function dataPagamentoAnteriorARecusa(p, erroEm) {
  if (!erroEm) return false;
  const pagoEm = Date.parse(p?.confirmedDate || p?.paymentDate || p?.clientPaymentDate || p?.dateCreated || '');
  const recusa = Date.parse(erroEm);
  if (!Number.isFinite(recusa)) return false;
  if (!Number.isFinite(pagoEm)) return true;   // sem data do pagamento: não dá para provar que é novo
  // Datas do Asaas são DIA (sem hora): pagamento no MESMO dia da recusa conta como posterior (regularização no dia).
  return pagoEm < Date.parse(new Date(recusa).toISOString().slice(0, 10));
}

export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (!isCronAuthorized(req)) return new Response('unauthorized', { status: 401 });
  if (!ASAAS_KEY) return new Response(JSON.stringify({ error: 'ASAAS_API_KEY ausente' }), { status: 500 });
  if (!process.env.VITE_SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    return new Response(JSON.stringify({ error: 'Supabase não configurado' }), { status: 500 });
  }

  // Janela: pagamentos criados nos últimos 45 dias (cobre o ciclo mensal vigente).
  // dateCreated do Asaas é DATA (YYYY-MM-DD); brackets vão URL-encodados (%5Bge%5D).
  const desde = new Date(Date.now() - 45 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const emailCache = new Map(); // custId → email (evita repetir GET /customers/{id})
  const emailDoCustomer = async (custId) => {
    if (!custId) return null;
    if (emailCache.has(custId)) return emailCache.get(custId);
    const c = await asaasGet(`/customers/${custId}`);
    const email = c?.email || null;
    emailCache.set(custId, email);
    return email;
  };

  let verificados = 0, corrigidos = 0;
  const erros = [];
  try {
    for (const status of ['CONFIRMED', 'RECEIVED']) {
      for (let offset = 0; offset < 5000; offset += 100) {
        const data = await asaasGet(`/payments?status=${status}&dateCreated%5Bge%5D=${desde}&limit=100&offset=${offset}`);
        const results = data?.data || [];
        if (!results.length) break;

        for (const p of results) {
          const custId = typeof p.customer === 'string' ? p.customer : (p.customer?.id || null);
          if (!custId) continue;
          // Compra AVULSA de produto (curso/e-book/serviço) NÃO vira plano. O webhook já separa
          // produto de assinatura por `externalReference` (UUID da compra); esta reconciliação —
          // que é a REDE de segurança do webhook — não separava, e mapearPlano() decide pelo
          // VALOR: um produto cujo preço bata com o de um plano (ex.: R$ 49,90) promovia o
          // comprador a Investidor Pro de graça.
          if (UUID_RE.test(String(p.externalReference || '').trim())) continue;
          // SERVIÇO avulso também não vira plano (22/08). O webhook (api/asaas-webhook.js)
          // reconhece serviço pela convenção externalReference 'servico|…'/'servico:…' ou
          // description '[servico]…' — esta rede de segurança precisa da MESMA régua, senão um
          // pagamento de serviço cujo valor bata com um plano (R$ 49,90) promove o comprador de
          // graça (e ainda credita comissão de rede em cima). Espelha o guard do webhook.
          {
            const extRef = String(p.externalReference || '').trim();
            if (/^servico[|:]/i.test(extRef) || /^\[servico\]/i.test(p.description || '')) continue;
            // 07/11: honorário de êxito e cobrança avulsa da equipe também não são plano — com valor
            // batendo numa faixa do mapearPlano (ex.: 5.000), o explorador virava assessorado com comissão.
            if (/^(honorario|cobranca_avulsa)\|/i.test(extRef)) continue;
          }
          // 30/12: Pix por QR fixo (api/_pix-asaas.js) é cobrança avulsa e chega sem referência: nunca é plano.
          if (p.pixQrCodeId) continue;
          verificados++;

          // Vínculo: asaas_id (se já salvo) OU e-mail do customer no Asaas.
          const email = await emailDoCustomer(custId);
          // buscarCliente LANÇA em erro de leitura desde 04/10: aqui um erro pula só ESTE pagamento
          // (a reconciliação de amanhã o pega), em vez de abortar a varredura inteira.
          let cliente = null;
          try { cliente = await buscarCliente({ gatewayCustomerId: custId, email, gateway: 'asaas' }); }
          catch (e) { console.error('[reconciliar-asaas] perfil ilegível, pagamento pulado:', p.id, e?.message || e); continue; }
          if (!cliente) continue;
          // Garantia de 7 dias exercida → não re-conceder o que foi reembolsado (21/10, bug bounty). Até o admin
          // estornar no painel a cobrança segue RECEIVED, e a cada 6 h este laço devolvia o Pro/Combo/Veículos.
          // Mesma trava do cron do MP. Leitura que falha pula (fail-closed: amanhã tenta de novo).
          const { data: garantia, error: eGar } = await supabase.from('reembolsos_garantia').select('id').eq('user_id', cliente.id).limit(1).maybeSingle();
          if (eGar) { erros.push(`${cliente.id}: garantia ilegível (${eGar.message})`); continue; }
          if (garantia) continue;

          // TRILHA VEÍCULOS / COMBO (20/10): o plano vem da referência (ou da descrição que o Asaas copia
          // da assinatura), nunca do valor — 99,90 é também o Pro legado. ativarPlanoDireto é idempotente
          // por pagamento no acesso a veículos, então re-chamar com a mesma cobrança não estende de novo.
          const refPlano = (() => {
            const pr = planoDaReferencia(String(p.externalReference || ''));
            if (/^(veiculos|combo)(_anual)?$/.test(pr || '')) return pr; // anual desde 21/10
            const anual = /anual/i.test(p.description || '') ? '_anual' : '';
            if (/^Leil[aã]o de Ve[ií]culos/i.test(p.description || '')) return `veiculos${anual}`;
            if (/^Combo Im[oó]veis/i.test(p.description || '')) return `combo${anual}`;
            return null;
          })();
          // Veículos: idempotente de ponta a ponta (repetir não estende nem conta conversão). Combo passa pela
          // ativação inteira do Pro, então só entra no mesmo caso de órfão do Pro (explorador sem inadimplência).
          if (/^combo/.test(refPlano || '') && (cliente.role !== 'explorador' || cliente.inadimplente_desde)) continue;
          if (/^combo/.test(refPlano || '') && await pagoAntesDaRecusa(cliente.id, p)) continue;
          if (refPlano) {
            try {
              await ativarPlanoDireto({ userId: cliente.id, planoKey: refPlano, gateway: 'asaas',
                cobranca: { gatewayPaymentId: String(p.id), valor: Number(p.value), valorLiquido: Number(p.netValue) || null } });
              corrigidos++;
            } catch (e) { erros.push(`${cliente.id}: ${e?.message || 'erro'}`); } // padrao-ok: motivo vai para `erros`, devolvido na resposta do cron
            continue;
          }

          // Órfão: pagou mas segue no Explorador (e não é suspensão por inadimplência).
          if (cliente.role !== 'explorador' || cliente.inadimplente_desde) continue;
          // PAGAMENTO ANTERIOR À RECUSA NÃO REATIVA (15/11, bug bounty 07/11 — achado 5). Mensal recusado vira explorador
          // SEM inadimplente_desde (regra do dono, 17/08); a janela de 45 dias achava o pagamento do MÊS ANTERIOR e
          // devolvia o plano a quem não pagou este mês. Só reativa se o pagamento é posterior à última recusa.
          if (await pagoAntesDaRecusa(cliente.id, p)) continue;

          // Plano vem do valor pago (difference/upgrade avulso não mapeia → ignora).
          const mapeado = mapearPlano(Number(p.value), p.description || '');
          if (!mapeado) continue;

          try {
            // O CICLO precisa ir junto: ativarPlanoDireto deriva mensal/anual do sufixo _anual
            // do planoKey. Passando só `mapeado.role`, um pagamento ANUAL (R$ 449,90) era
            // gravado como plano_ciclo='mensal' e a âncora anti-rebaixamento do anual sumia.
            const planoKeyComCiclo = mapeado.ciclo === 'anual' ? `${mapeado.role}_anual` : mapeado.role;
            // A COBRANÇA VAI JUNTO (16/08). Este laço já varre só pagamentos CONFIRMED/
            // RECEIVED — dinheiro que entrou — mas não repassava isso adiante, e a guarda
            // nova de `ativarPlanoDireto` ("sem histórico de pagamento, sem acesso") barraria
            // justamente o caso que este cron existe para resolver: cliente que PAGOU pelo
            // Asaas e ficou como Explorador porque o webhook se perdeu. Com a cobrança
            // explícita, a rede de segurança volta a funcionar sem reabrir o furo — e a
            // comissão de rede, idempotente por payment id, passa a ser paga como deve.
            await ativarPlanoDireto({ userId: cliente.id, planoKey: planoKeyComCiclo, gateway: 'asaas',
              cobranca: { gatewayPaymentId: String(p.id), valor: Number(p.value), valorLiquido: Number(p.netValue) || null } });
            // Grava o asaas_id p/ o webhook localizar o cliente pelo ID daqui pra frente.
            await supabase.from('perfis').update({ asaas_id: custId }).eq('id', cliente.id);
            corrigidos++;
          } catch (e) {
            erros.push(`${cliente.id}: ${e?.message || 'erro'}`);
          }
        }
        if (!data?.hasMore) break;
      }
    }
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message, parcial: { verificados, corrigidos } }), { status: 500 });
  }

  return new Response(JSON.stringify({ ok: true, verificados, corrigidos, erros: erros.slice(0, 20) }), { headers: { 'Content-Type': 'application/json' } });
}
