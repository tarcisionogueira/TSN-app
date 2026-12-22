/**
 * _webhook-core.js
 * Lógica de negócio compartilhada entre todos os gateways de pagamento.
 * Mercado Pago e Asaas normalizam seus eventos para o formato abaixo
 * e chamam processarPagamentoConfirmado / processarPagamentoVencido / etc.
 *
 * Formato normalizado:
 * {
 *   tipo:        'confirmado' | 'vencido' | 'recusado' | 'estornado'
 *   valor:       number          // valor em R$
 *   descricao:   string          // descrição do pagamento
 *   email:       string | null
 *   gatewayCustomerId: string | null   // id do cliente no gateway
 *   gatewayPaymentId:  string          // id único do pagamento no gateway
 *   gateway:     'mercadopago' | 'asaas'
 * }
 */

import { nomePlano } from '../src/utils/nomePlano.js';
import { createClient } from '@supabase/supabase-js';
import { alertarErro } from './_error-alert.js';
import { emitirNFSeServico, nfseAtivo } from './_nfse.js';
import { cpfDoRegistro } from './_cpf.js';
import { enviarPurchaseCapi, purchaseEventId } from './_meta-capi.js';
import { enviarConversaoOffline, googleAdsAtivo } from './_google-ads.js';
import { enviarEmail } from './_email.js';
import { deveAncorarGarantia } from './_ancora-cdc.js';
import { logAtividade } from './_atividade.js';
import { cancelarRecorrenciaPro } from './_recorrencia-unica.js';
import { baseComissao } from './_base-comissao.js';

// Normaliza o plano para a BASE (top2/clube/assessorado) — o event_id do Purchase precisa
// bater com o do navegador, que usa a mesma base (sem sufixo _anual/_vista/_mensal).
const planoBase = (p) => String(p || '').replace(/_(anual|vista|mensal)$/i, '');

// ─── RECORRÊNCIA NÃO TEM INADIMPLÊNCIA (regra do dono, 17/08) ──────────────────────────
// "Não há inadimplência em recorrência do Investidor Pro — ele é reduzido a explorador.
//  Leilão Clube tem contrato de 12 meses, por isso há inadimplência." Compartilhado entre
// suspenderPlanoDireto e processarRecusado — os dois caminhos que podem rebaixar por falha
// de cobrança precisam da MESMA régua, senão o mesmo cliente pode virar "inadimplente" por
// um caminho e não pelo outro dependendo de qual webhook chegou primeiro (18/09).
const ROLES_COM_FIDELIDADE = ['clube', 'clube_anual'];

// ─── DUAS TRILHAS DE ASSINATURA (20/10, decisão do dono) ─────────────────────────────────
// Até aqui o faturamento supunha UMA assinatura por cliente. Com o plano VEÍCULOS (R$ 29,90) o cliente
// pode ter o Pro E veículos ao mesmo tempo — por isso a assinatura de veículos é outra TRILHA:
//   • principal: top2 / clube / assessorado / combo (o combo é o Pro + veículos numa assinatura só);
//   • veículos:  'veiculos'.
// A trilha veículos NUNCA mexe em role/ciclo/agendamento: ela só estende `perfis.acesso_veiculos_ate`
// (+1 mês por cobrança REAL, uma vez por pagamento). Cobrança recusada ou assinatura cancelada não
// rebaixa ninguém — o acesso vence sozinho; estorno/chargeback revogam o acesso na hora. Evento da
// trilha veículos JAMAIS pode rebaixar o Pro, o Clube ou a Assessoria do mesmo cliente.
// O plano vem da REFERÊNCIA do pedido (`userId|plano`), nunca do valor: 99,90 é também o Pro legado
// no mapearPlano, e 29,90 não mapeia nada.
export const PLANO_VEICULOS = 'veiculos';
export const PLANO_COMBO = 'combo';
export const ehTrilhaVeiculos = (k) => planoBase(k) === PLANO_VEICULOS;
export const daAcessoVeiculos = (k) => [PLANO_VEICULOS, PLANO_COMBO].includes(planoBase(k));
// ANUAL também nas duas trilhas (21/10, dono: "o plano anual disponível para todos os planos com o mesmo % de
// desconto"): `veiculos_anual` / `combo_anual` pagam 12 meses de uma vez → o acesso a veículos cresce 12 meses.
export const mesesDoCiclo = (k) => (/_anual$/.test(String(k || '')) ? 12 : 1);
export function planoDaReferencia(ref) {
  const s = String(ref || ''); const i = s.indexOf('|');
  const plano = i > 0 ? s.slice(i + 1).trim() : '';
  return /^[a-z0-9_]{2,40}$/.test(plano) ? plano : null;
}

// +1 mês sobre o que ainda resta (ou sobre agora), UMA vez por pagamento (marca em
// webhook_eventos_processados — o webhook de assinatura e o tópico `payment` do MP chegam com o
// MESMO id, e a reconciliação re-chama com a mesma cobrança). A folga de pagamento atrasado mora
// em tem_acesso_veiculos() (3 dias), não aqui: somar folga a cada mês faria o acesso escorregar.
export async function estenderAcessoVeiculos({ userId, gatewayPaymentId, gateway, meses = 1 }) {
  if (!userId || !gatewayPaymentId) return { skipped: 'sem_cobranca' };
  if (await eventoJaProcessado({ gateway, gatewayPaymentId, evento: 'acesso_veiculos' })) return { ok: true, duplicado: true };
  try {
    const { data: p, error: eP } = await supabase.from('perfis').select('acesso_veiculos_ate').eq('id', userId).maybeSingle();
    if (eP) throw new Error(`leitura do perfil falhou: ${eP.message}`);
    const atual = p?.acesso_veiculos_ate ? new Date(p.acesso_veiculos_ate) : null;
    const renovacao = !!(atual && atual.getTime() > Date.now());
    const base = renovacao ? atual : new Date();
    base.setMonth(base.getMonth() + (meses === 12 ? 12 : 1));
    // Período NOVO (sem acesso vigente) = contratação: âncora da garantia de 7 dias (garantia-cancelar).
    const upd = renovacao ? { acesso_veiculos_ate: base.toISOString() } : { acesso_veiculos_ate: base.toISOString(), veiculos_pago_em: new Date().toISOString() };
    const { data: ok, error } = await supabase.from('perfis').update(upd).eq('id', userId).select('id');
    if (error) throw new Error(error.message);
    if (!ok?.length) throw new Error('perfil não encontrado para estender o acesso a veículos');
    console.log(`[${gateway}] acesso a veículos de ${userId} até ${base.toISOString()}`);
    return { ok: true, ate: base.toISOString(), anterior: p?.acesso_veiculos_ate || null };
  } catch (e) { // padrao-ok: desfaz a marca e RELANÇA o erro — o webhook devolve 5xx e o gateway reentrega
    await removerEventoProcessado({ gateway, gatewayPaymentId, evento: 'acesso_veiculos' });
    throw e;
  }
}

// Estorno/chargeback de cobrança que deu acesso a veículos: o acesso acaba agora.
export async function revogarAcessoVeiculos({ userId, gateway, motivo }) {
  if (!userId) return { skipped: 'sem_cliente' };
  const { error } = await supabase.from('perfis').update({ acesso_veiculos_ate: new Date().toISOString(), veiculos_pago_em: null })
    .eq('id', userId).gt('acesso_veiculos_ate', new Date().toISOString());
  if (error) throw new Error(`revogar acesso a veículos: ${error.message}`);
  console.log(`[${gateway}] acesso a veículos de ${userId} revogado (${motivo || 'estorno'})`);
  return { ok: true };
}

// ── Escada de planos do CLIENTE (regra do dono, 30/07): um pagamento NUNCA rebaixa ──
// o role. A mensalidade do Investidor Pro CONTINUA sendo cobrada enquanto o cliente é
// assessorado (a assessoria é por arrematação, em cima do Pro) — sem esta guarda, a
// renovação mensal do Pro gravava role='top2' e o assessorado perdia o acompanhamento
// (Caso/jurídico) no meio do contrato. Papéis fora da escada (admin/analista/advogado/
// suporte/consultor) nunca são tocados por pagamento.
const RANK_PLANO = { explorador: 0, top2: 1, top2_anual: 1, assessorado: 2, assessorado_anual: 2, clube: 3, clube_anual: 3 };
export function roleAposPagamento(roleAtual, planoPago) {
  const atual = RANK_PLANO[roleAtual];
  const novo  = RANK_PLANO[planoPago];
  if (novo == null) return roleAtual ?? null;              // pagamento não mapeado → não mexe
  if (roleAtual != null && atual == null) return roleAtual; // papel de equipe/protegido → não mexe
  return (atual ?? -1) >= novo ? roleAtual : planoPago;     // só sobe na escada, nunca desce
}

export const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
);

// ── Idempotência ──────────────────────────────────────────────────────────────
// Registra (gateway, payment_id, evento) e retorna true se JÁ havia sido
// processado. O próprio INSERT é a trava (PK única → 23505 em duplicata),
// então é atômico mesmo com dois disparos simultâneos do gateway.
// Sem payment_id não há como deduplicar → processa (fail-open).
export async function eventoJaProcessado({ gateway, gatewayPaymentId, evento }) {
  if (!gatewayPaymentId || !evento) return false;
  const { error } = await supabase
    .from('webhook_eventos_processados')
    .insert({ gateway, gateway_payment_id: String(gatewayPaymentId), evento });
  if (!error) return false;                 // inseriu agora → primeira vez
  if (error.code === '23505') return true;  // PK duplicada → já processado
  // Erro inesperado: não bloqueia o pagamento (melhor reprocessar do que perder).
  console.error(`[${gateway}] idempotência:`, error.message);
  return false;
}

// Remove a marca de idempotência (gateway, payment_id, evento). Usar quando o EFEITO do
// evento FALHOU depois da marca ter sido gravada: sem isso, o reenvio do gateway seria
// deduplicado e o efeito (ativação/estorno) nunca completaria. Best-effort.
/**
 * Pagamento APROVADO que o webhook não pode aplicar (19/10, pendência 232): valor acima do saldo,
 * ou honorário/cobrança já quitado por OUTRO pagamento. Antes: console.error + desfazer a marca + 200
 * — o gateway não reentrega um 200, então o dinheiro entrava na conta sem rastro. Agora vai para a
 * fila `pagamentos_conferencia` (invariante `pagamento_sem_conferencia` grita) e a marca FICA.
 * Lança se não conseguir gravar: aí sim o webhook devolve 5xx e o gateway reentrega.
 */
export async function registrarPagamentoParaConferir({ gateway, gatewayPaymentId, referencia, valor, esperado, motivo }) {
  const { error } = await supabase.from('pagamentos_conferencia').upsert({
    gateway, gateway_payment_id: String(gatewayPaymentId), referencia: referencia || null,
    valor: Number.isFinite(Number(valor)) ? Number(valor) : null,
    esperado: Number.isFinite(Number(esperado)) ? Number(esperado) : null, motivo,
  }, { onConflict: 'gateway,gateway_payment_id', ignoreDuplicates: true });
  if (error) throw new Error(`pagamentos_conferencia: ${error.message}`);
  alertarErro({ rota: `webhook/${gateway}/conferencia`, erro: `Pagamento aprovado NÃO aplicado (${motivo}) — conferir/devolver: ${gateway} ${gatewayPaymentId} · ${referencia} · pago ${valor} × esperado ${esperado}`, extra: { gateway, gatewayPaymentId: String(gatewayPaymentId), referencia, motivo } });
}

export async function removerEventoProcessado({ gateway, gatewayPaymentId, evento }) {
  if (!gatewayPaymentId || !evento) return;
  // Conferido (04/10, revisão de segurança): todo o "falhou → 5xx → gateway reentrega" depende
  // desta exclusão. Se ela falha calada, a reentrega cai em `duplicado` e o efeito se perde sem
  // rastro. Não lança (o chamador já está respondendo 5xx), mas ALERTA a equipe.
  try {
    const { error } = await supabase.from('webhook_eventos_processados')
      .delete()
      .eq('gateway', gateway)
      .eq('gateway_payment_id', String(gatewayPaymentId))
      .eq('evento', evento);
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error(`[${gateway}] remover idempotência:`, e?.message || e);
    alertarErro({ rota: `webhook/${gateway}/idempotencia`, erro: `Marca de idempotência NÃO removida após falha — a reentrega será descartada como duplicada. Reprocessar à mão: ${gateway} ${gatewayPaymentId} (${evento}). Motivo: ${e?.message || e}`, extra: { gateway, gatewayPaymentId: String(gatewayPaymentId), evento } });
  }
}

// ── Mapeamento valor → plano ──────────────────────────────────────────────────
// Atualizar aqui quando mudar preços. Tolerância de ±1% ou ±R$1 (o que for maior).
function dentroFaixa(valor, alvo, tol = 1) {
  return Math.abs(valor - alvo) <= Math.max(tol, alvo * 0.01);
}

export function mapearPlano(valor, descricao = '') {
  const v = Number(valor) || 0;
  const desc = descricao.toLowerCase();

  // Investidor Pro — mensal (49,90) ou anual (449,90). 99,90 mantido por
  // compatibilidade com assinaturas legadas no preço antigo. O `ciclo` distingue o anual
  // (antes ambos colapsavam em top2 sem ciclo → plano_ciclo='anual' nunca era gravado e a
  // proteção anti-rebaixamento do anual ficava órfã; bug bounty).
  // 20/10: o Pro passou a 89,90 / 899 em 01/10 (preço agendado em planos_config) e esta tabela não
  // acompanhou — um Pro pago pelo ASAAS (backup do MP) e o reconciliar-asaas-cron não reconheciam o
  // valor e não ativavam o plano. Preço novo em planos_config = linha nova aqui no mesmo commit.
  if (dentroFaixa(v, 89.9))  return { plano: 'top2', role: 'top2', ciclo: 'mensal' }; // Pro mensal (desde 01/10)
  if (dentroFaixa(v, 899))   return { plano: 'top2', role: 'top2', ciclo: 'anual' };  // Pro anual (desde 01/10)
  if (dentroFaixa(v, 49.9))  return { plano: 'top2', role: 'top2', ciclo: 'mensal' }; // Pro mensal (preço anterior)
  if (dentroFaixa(v, 99.9))  return { plano: 'top2', role: 'top2', ciclo: 'mensal' }; // legado
  if (dentroFaixa(v, 449.9)) return { plano: 'top2', role: 'top2', ciclo: 'anual' };  // Pro anual

  // Leilão Club — verificar ANTES de assessorado pois ambos têm opção de R$5.000.
  // Casa 'clube' E 'club' (o nome oficial é "Leilão Club", sem o 'e'); sem isso
  // um pagamento de Club de R$5.000 caía por engano em assessorado.
  if (dentroFaixa(v, 5000) && desc.includes('club')) return { plano: 'clube', role: 'clube' };
  if (dentroFaixa(v, 48000, 100)) return { plano: 'clube', role: 'clube' };
  if (dentroFaixa(v, 60000, 200)) return { plano: 'clube', role: 'clube' };

  // Assessoria — parcela mensal (500), à vista (4800 = 6000 −20%) ou total (6000).
  // Mantém 5000 por compatibilidade com cobranças à-vista antigas (valor anterior).
  if (dentroFaixa(v, 500))   return { plano: 'assessorado', role: 'assessorado' };
  if (dentroFaixa(v, 4800))  return { plano: 'assessorado', role: 'assessorado' };
  if (dentroFaixa(v, 5000))  return { plano: 'assessorado', role: 'assessorado' };
  if (dentroFaixa(v, 6000, 60)) return { plano: 'assessorado', role: 'assessorado' };

  return null;
}

// ── Busca perfil por gateway_id ou email ──────────────────────────────────────
export async function buscarCliente({ gatewayCustomerId, email, gateway }) {
  // 1. Tenta por ID do gateway no campo correto do perfil
  if (gatewayCustomerId) {
    const campo = gateway === 'mercadopago' ? 'mp_id' : 'asaas_id';
    // LANÇA em erro de leitura (04/10, varredura): `{ data }` sem `error` fundia "perfil não
    // existe" com "não consegui ler" — um PAYMENT_CONFIRMED durante instabilidade do banco virava
    // `perfil_nao_encontrado` com 200, a marca de idempotência ficava e o plano PAGO nunca ativava.
    // Lançando, o catch do webhook desfaz a marca e devolve 5xx para o gateway reentregar.
    const { data, error } = await supabase
      .from('perfis')
      .select('id, indicado_por, comissionado_por, role, role_anterior, inadimplente_desde, plano_pago_em, plano_ciclo, plano_vencimento, plano_agendado')
      .eq(campo, gatewayCustomerId)
      .maybeSingle();
    if (error) throw new Error(`buscarCliente(${campo}): ${error.message}`);
    if (data) return data;
  }

  // 2. Fallback por email
  if (email) {
    const { data: userId, error: eId } = await supabase.rpc('get_user_id_by_email', { p_email: email });
    if (eId) throw new Error(`buscarCliente(email): ${eId.message}`);
    if (userId) {
      const { data, error } = await supabase
        .from('perfis')
        .select('id, indicado_por, comissionado_por, role, role_anterior, inadimplente_desde, plano_pago_em, plano_ciclo, plano_vencimento, plano_agendado')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw new Error(`buscarCliente(id): ${error.message}`);
      if (data) return data;
    }
  }

  return null;
}

// ── ATIVAÇÃO DIRETA POR REFERÊNCIA (assinaturas transparentes) ────────────────
// As assinaturas (preapproval) informam o plano no external_reference
// (`userId|planoKey`), então ativamos direto — sem adivinhar o plano pelo valor.
/**
 * CONVERSÃO DE ANÚNCIO — avisa Meta e Google que este pagamento virou venda.
 *
 * Os dois canais medem do SERVIDOR porque o navegador falha justamente onde mais dói: PIX
 * pago depois de sair do checkout, aba fechada, bloqueador de anúncio, iOS. Sem isto, a
 * plataforma de anúncio conclui que a campanha não converte e tira verba de onde está
 * vendendo — o prejuízo é silencioso e cresce com o investimento.
 *
 * • META: `event_id` determinístico, o MESMO que o Pixel do navegador manda → o Meta une os
 *   dois numa conversão só. Quando o Pixel é bloqueado, sobra o do servidor.
 * • GOOGLE: precisa do `gclid` (o clique do anúncio), capturado na chegada e guardado em
 *   `perfis.mkt_gclid`. Sem gclid a venda é orgânica e não há o que atribuir. O mesmo id vai
 *   como `orderId` para o Google não contar duas vezes quando o evento do navegador já saiu.
 *
 * Best-effort por contrato: qualquer falha aqui é logada e engolida — medir venda nunca pode
 * impedir a venda de ser ativada.
 */
// `contentName`/`contentIds`/`contentType` (12/09): exportada para os webhooks poderem
// chamá-la direto na compra de PRODUTO avulso (ebook/curso) — esse fluxo nunca passa por
// `processarConfirmado` (que já chama isto para plano/serviço) porque é deliberadamente
// separado do de assinatura (não pode elevar role nem repetir NFS-e/comissão de plano).
// Sem isto, a venda de produto não gerava Purchase em lugar nenhum — achado da auditoria
// de rastreamento pedida pelo dono.
export async function registrarConversaoAnuncio({ userId, valor, base, gateway, email, contentName, contentIds, contentType }) {
  const v = Number(valor) || 0;
  if (!userId || !(v > 0)) return;
  const eventId = purchaseEventId(userId, base);
  try {
    await enviarPurchaseCapi({ userId, email, valor: v, planoBase: base, gateway, eventId, contentName, contentIds, contentType });
  } catch (e) { console.error(`[${gateway}] meta capi:`, e?.message || e); }
  try {
    // Só consulta o gclid se o Google Ads estiver ligado — enquanto dormente, zero leitura extra.
    if (googleAdsAtivo()) {
      const { data } = await supabase.from('perfis').select('mkt_gclid').eq('id', userId).maybeSingle();
      if (data?.mkt_gclid) await enviarConversaoOffline({ gclid: data.mkt_gclid, valor: v, orderId: eventId });
    }
  } catch (e) { console.error(`[${gateway}] google ads offline:`, e?.message || e); }
}

export async function ativarPlanoDireto({ userId, planoKey, gateway, cobranca = null }) {
  if (!userId || !planoKey) return { skipped: 'sem_referencia' };
  // O TIER fica no `role` (top2/clube/…). NÃO gravar em `plano`: essa coluna tem
  // check constraint (gratuito|analista|gestor) e planoKey='top2' a VIOLAVA →
  // toda ativação de plano pago falhava (webhook e reconciliação). role é a fonte.
  const PAGANTES = ['top2', 'assessorado', 'clube', 'top2_anual', 'assessorado_anual', 'clube_anual'];
  const { data: atual, error: eAtual } = await supabase.from('perfis').select('role, role_anterior, inadimplente_desde, plano_pago_em, plano_vencimento, plano_ciclo, ciclo_agendado, plano_agendado').eq('id', userId).maybeSingle();
  // 19/10 (forma 2): sem isto um erro transitório virava `atual = null` e um assessorado que renovava o Pro era
  // rebaixado a top2. Lança: os chamadores desfazem a marca de idempotência e devolvem 5xx (o gateway reentrega).
  if (eAtual) throw new Error(`leitura do perfil falhou: ${eAtual.message}`);

  // ── ACESSO SÓ COM DINHEIRO NA CONTA (decisão do dono, 16/08) ────────────────────
  // A trava mora AQUI, e não em cada chamador, porque o defeito já tinha aparecido em
  // quatro portas diferentes (assinar-com-cadastro, mp.js, PagamentoServico, ativar-pro-
  // anual) e a quinta seria só questão de tempo. Todo caminho de ativação passa por esta
  // função; travando aqui, um chamador novo nasce protegido em vez de nascer com o furo.
  //
  // O QUE ESTAVA ERRADO: `mp-webhook.js` chama esta função com `cobranca=null` na simples
  // autorização do MANDATO (`subscription_preapproval`), que é o MP dizendo "o cartão é
  // válido e eu tenho permissão de cobrar" — uma transação de R$ 0,00. A primeira cobrança
  // é assíncrona. No 1º assinante Pro ela veio 22 minutos depois e foi RECUSADA por
  // antifraude (`cc_rejected_high_risk`): zero real recebido, mandato `authorized` desde o
  // primeiro segundo. Sem esta guarda, ele teria plano pago sem ter pago.
  //
  // A EXCEÇÃO É DELIBERADA: quem JÁ tem histórico de pagamento (âncora `plano_pago_em`,
  // role pagante, ou `role_anterior` de uma suspensão) continua podendo ser reativado sem
  // cobrança nova — é o que a reconciliação faz para CONSERTAR estado de cliente que já
  // pagou. Negar isso trocaria o buraco de acesso por um buraco de atendimento: cliente
  // adimplente preso como Explorador porque um webhook se perdeu.
  const temCobrancaReal = !!(cobranca?.gatewayPaymentId && Number(cobranca.valor) > 0);
  // TRILHA VEÍCULOS (20/10): não toca role/ciclo/agendamento/garantia do plano principal — só o acesso.
  if (ehTrilhaVeiculos(planoKey)) return ativarTrilhaVeiculos({ userId, gateway, cobranca, temCobrancaReal, meses: mesesDoCiclo(planoKey) });
  const semHistoricoDePagamento = !atual?.plano_pago_em && !PAGANTES.includes(atual?.role) && !atual?.role_anterior;
  if (semHistoricoDePagamento && !temCobrancaReal) {
    console.log(`[${gateway}] ativação SEGURADA para ${userId} (${planoKey}): mandato aceito, cobrança ainda não recebida`);
    return { ok: true, skipped: 'aguardando_pagamento' };
  }
  // O role fica sempre na BASE (top2/clube/assessorado) — o CICLO mora só em plano_ciclo (D5).
  // Assim nenhum gate que leia o sufixo do role classifica o anual como mensal.
  const planoBaseKey = String(planoKey).replace(/_anual$/, '');
  // COMBO (20/10) = Pro + veículos numa assinatura: na escada de planos ele é o Pro (role top2).
  const roleKey = planoBaseKey === PLANO_COMBO ? 'top2' : planoBaseKey;
  // Recuperação de inadimplência restaura o role suspenso (que pode ser MAIOR que o
  // plano pago — ex.: assessorado suspenso pagando a mensalidade do Pro); fora dela,
  // a escada decide: pagamento só SOBE o role, nunca desce (guarda anti-flip).
  const candidato = (atual?.role_anterior && atual?.inadimplente_desde)
    ? roleAposPagamento(atual.role_anterior, roleKey)
    : roleKey;
  const upd = {
    inadimplente_desde: null,
    role_anterior:      null,
    // #246 (20/10): DOWNGRADE AGENDADO cumprido — o cliente pediu para descer (plano_agendado) e autorizou o plano
    // menor. A escada (só sobe) mantinha o Clube cobrando o preço do Pro. Só vale para o plano que ELE agendou.
    role:               atual?.plano_agendado && atual.plano_agendado === roleKey
      ? roleKey
      : (roleAposPagamento(atual?.role, candidato) ?? roleKey),
  };
  // CICLO do plano (mensal/anual) derivado do planoKey — o recorrente MP não usa valor.
  const cicloKey = /_anual$/.test(planoKey) ? 'anual' : 'mensal';
  // MENSAL NÃO PASSA POR CIMA DE ANUAL VIGENTE (04/10, pendência 133): cobrança de um mandato
  // mensal ANTIGO (gerada antes do cancelamento e processada depois de o anual ativar) gravava
  // 'mensal' sobre o anual e limpava o agendamento. O anual vale até plano_vencimento.
  const anualVigente = /anual/i.test(atual?.plano_ciclo || '') && atual?.plano_vencimento
    && new Date(atual.plano_vencimento).getTime() > Date.now();
  if (!(cicloKey === 'mensal' && anualVigente)) upd.plano_ciclo = cicloKey;
  else console.warn(`[${gateway}] ativação mensal de ${userId} com anual vigente — ciclo anual mantido`);
  if (cicloKey === 'anual' && (cobranca?.gatewayPaymentId || !atual?.plano_vencimento)) {
    // Reancora a vigência de 12m SÓ com COBRANÇA REAL (renovação — regra c) OU na 1ª
    // ativação (sem âncora ainda). A mera autorização do mandato / a reconciliação
    // (cobranca=null com âncora já setada) NÃO estica o vencimento (P1.2 — anti-exploração).
    const venc = new Date(); venc.setMonth(venc.getMonth() + 12);
    upd.plano_vencimento = venc.toISOString();
  }
  // Confirmou a mensal após um agendamento anual→mensal → limpa a intenção (idempotente).
  if (cicloKey === 'mensal' && !anualVigente && atual?.ciclo_agendado) upd.ciclo_agendado = null;
  // DOWNGRADE AGENDADO cumprido (ou desfeito): qualquer ativação de plano encerra o
  // agendamento. Deixá-lo pendurado faria o cron seguir convidando para uma troca que já
  // aconteceu — e o cliente receberia e-mail pedindo para ativar o plano que ele já tem.
  upd.plano_agendado = null;
  // Garantia de 7 dias (CDC art. 49). A decisão mora em `_ancora-cdc.js` — era escrita
  // aqui, em processarConfirmado e no mp.js, sempre como `!PAGANTES.includes(role)`, que
  // usa "o role já é pagante" como sinônimo de "já foi ancorado". Não são a mesma coisa:
  // quem vira pagante por um caminho que não grava a âncora ficava impedido para sempre
  // de gravá-la, e perdia o direito legal em silêncio. Renovação segue não reiniciando a
  // janela; recontratação após cancelar (que rebaixa a explorador) segue ganhando uma nova.
  if (await deveAncorarGarantia(userId, cobranca?.gatewayPaymentId)) {
    upd.plano_pago_em = new Date().toISOString();
  }
  const { error } = await supabase.from('perfis').update(upd).eq('id', userId);
  if (error) throw new Error(error.message);
  // Combo pago de verdade → também libera veículos (+1 mês, uma vez por pagamento).
  if (planoBaseKey === PLANO_COMBO && temCobrancaReal) {
    await estenderAcessoVeiculos({ userId, gatewayPaymentId: cobranca.gatewayPaymentId, gateway, meses: mesesDoCiclo(planoKey) });
  }
  // ASSESSORIA INCLUI O PRO (06/10): assessoria PAGA de verdade → para de cobrar a mensalidade
  // do Investidor Pro. Só com cobrança real (mandato autorizado sem pagamento não conta) e só se o
  // papel de fato virou assessorado (equipe/clube não são tocados). Nunca lança.
  if (planoBaseKey === 'assessorado' && upd.role === 'assessorado' && temCobrancaReal) {
    await cancelarRecorrenciaPro({ userId, origem: `${gateway}-ativacao` });
  }
  try {
    // Trava de preço só conhece chaves-base (top2/clube) — normaliza (o valor anual mora
    // no mandato do gateway; preco_contratado é informativo). Evita o no-op silencioso.
    await supabase.rpc('registrar_preco_contratado', { p_user_id: userId, p_plano_key: planoBaseKey });
  } catch (e) {
    console.error(`[${gateway}] registrar_preco_contratado:`, e.message);
  }

  // COMISSÃO DE REDE — repasse MEDIANTE PAGAMENTO (regra do dono: sem pagamento, sem repasse).
  // Só comissiona quando esta ativação carrega uma cobrança RECEBIDA de verdade
  // (cobranca.gatewayPaymentId + valor>0): a mensalidade recorrente PROCESSADA. A mera
  // autorização da assinatura (sem pagamento) e a reconciliação de role passam cobranca=null
  // → NÃO comissionam. Idempotente por (payment_id, nível) na RPC; usa o MESMO id do estorno
  // (chargeback/reembolso reverte por origem_id LIKE '{payment_id}-%'). try/catch NÃO relança
  // (mantém a ativação; o ramo de assinatura não desmarca a idempotência do evento).
  if (cobranca?.gatewayPaymentId && Number(cobranca.valor) > 0) {
    try {
      const p_tipo = ['assessorado', 'assessorado_anual', 'clube', 'clube_anual'].includes(planoKey)
        ? 'venda_direta' : 'assinatura';
      // BASE DA COMISSÃO = VALOR LÍQUIDO recebido, não o bruto cobrado do cliente (15/09,
      // pedido do dono: "pagar de acordo com o que recebemos"). `cobranca.valorLiquido` vem do
      // gateway (MP: transaction_details.net_received_amount; Asaas: netValue) quando o chamador
      // já o tem à mão; sem ele, baseComissao desconta a tarifa do gateway — nunca o bruto (15/12).
      const p_valor = baseComissao({ ...cobranca, gateway, ref: cobranca.gatewayPaymentId });
      const { data: dist, error: eDist } = await supabase.rpc('distribuir_comissao_rede', {
        p_comprador: userId, p_tipo, p_valor, p_gateway_payment_id: String(cobranca.gatewayPaymentId),
      });
      // 19/10: `{data}` sem `error` perdia a comissão calada num timeout. Lança para o catch abaixo alertar.
      if (eDist) throw new Error(`distribuir_comissao_rede: ${eDist.message}`);
      if (dist && dist.ok === false) console.warn(`[${gateway}] comissao_rede (recorrente):`, JSON.stringify(dist).slice(0, 200));
      // VENDA DA ASSESSORIA pelo advogado que conduziu a reunião (28/08). Chamada à parte, e não
      // dentro de `distribuir_comissao_rede`, porque o vínculo é OUTRO: aquela percorre a cadeia
      // `indicado_por`, e o advogado é encontrado pelo CASO. A RPC decide sozinha se há alguém
      // elegível — `sem_advogado_elegivel` é resposta correta, não erro.
      if (planoBase(planoKey) === 'assessorado') {
        const { data: cv, error: eCv } = await supabase.rpc('comissao_venda_assessoria', {
          p_comprador: userId, p_valor, p_gateway_payment_id: String(cobranca.gatewayPaymentId),
        });
        if (eCv) console.error(`[${gateway}] comissao_venda_assessoria:`, eCv.message);
        else if (cv?.sem_comissao) console.warn(`[${gateway}] venda assessoria sem comissao: ${cv.sem_comissao}`);
      }
    } catch (e) {
      console.error(`[${gateway}] comissao_rede (recorrente):`, e.message);
      alertarErro({ rota: `webhook/${gateway}`, erro: `Falha na comissão de rede (recorrente): ${e.message}`, extra: { user_id: userId, payment_id: cobranca?.gatewayPaymentId } });
    }
    // Conversão de anúncio (Meta + Google) — cobrança recorrente RECEBIDA de verdade.
    await registrarConversaoAnuncio({ userId, valor: cobranca.valor, base: planoBase(planoKey), gateway });

    // BOAS-VINDAS DO PLANO — mora AQUI, dentro do ramo de cobrança recebida, e não em
    // `assinar-com-cadastro.js` (16/08). Lá o gatilho era `preapproval.status ===
    // 'authorized'`, que é o MANDATO aceito (validação de cartão de R$ 0,00), não
    // pagamento: o 1º assinante Pro recebeu "Bem-vindo ao Investidor Pro" 22 minutos
    // ANTES de a cobrança de R$ 49,90 ser recusada por antifraude. Dizer "sua assinatura
    // foi confirmada" para quem não pagou é pior que não dizer nada — some com a conta e
    // deixa o cliente achando que tem acesso.
    // Só na PRIMEIRA ativação: `role_anterior` preenchido indica recuperação de
    // inadimplência (voltou a pagar), e renovação mensal não é estreia.
    if (!atual?.plano_pago_em && !PAGANTES.includes(atual?.role) && !atual?.role_anterior) {
      try {
        // `error` conferido: sem isso, uma falha de leitura vira "usuário sem e-mail" e o
        // cliente que ACABOU de pagar simplesmente não recebe aviso nenhum — silêncio que
        // parece sucesso, que é a família de bugs que este repositório já conhece bem.
        const { data: u, error: errU } = await supabase.auth.admin.getUserById(userId);
        if (errU) throw new Error(`getUserById: ${errU.message}`);
        const paraEmail = u?.user?.email;
        const primeiroNome = String(u?.user?.user_metadata?.nome || '').trim().split(' ')[0] || '';
        if (paraEmail) {
          await enviarEmail({
            from: process.env.EMAIL_FROM || 'BidPro Brasil <nao-responda@bidprobrasil.com.br>',
            to: paraEmail,
            subject: 'Sua assinatura está ativa — BidPro Brasil',
            html: `<p>Olá, ${primeiroNome}!</p><p>Recebemos o seu pagamento e o plano já está <strong>ativo</strong> na sua conta. É só entrar com o seu e-mail e senha.</p><p>Bons arremates!<br/>BidPro Brasil</p>`,
            meta: { tipo: 'boas_vindas', userId },
          });
        } else {
          console.error(`[${gateway}] boas-vindas: e-mail do usuário ${userId} não encontrado`);
        }
      } catch (e) { console.error(`[${gateway}] boas-vindas:`, e?.message || e); }
    }
  }
  return { ok: true, plano: planoKey };
}

// Ativação da TRILHA VEÍCULOS: só com cobrança real (mandato autorizado não é pagamento — mesma regra
// de 16/08). Comissão de rede como assinatura e conversão de anúncio, iguais às do Pro.
async function ativarTrilhaVeiculos({ userId, gateway, cobranca, temCobrancaReal, meses = 1 }) {
  if (!temCobrancaReal) {
    console.log(`[${gateway}] veículos: mandato de ${userId} aceito, cobrança ainda não recebida`);
    return { ok: true, skipped: 'aguardando_pagamento' };
  }
  const r = await estenderAcessoVeiculos({ userId, gatewayPaymentId: cobranca.gatewayPaymentId, gateway, meses });
  if (r?.duplicado) return { ok: true, plano: PLANO_VEICULOS, duplicado: true };
  const primeiraVez = !r?.anterior; // nunca teve acesso → boas-vindas; renovação não é estreia
  try {
    const { data: dist, error: eDist } = await supabase.rpc('distribuir_comissao_rede', {
      p_comprador: userId, p_tipo: 'assinatura', p_valor: baseComissao({ ...cobranca, gateway, ref: cobranca.gatewayPaymentId }),
      p_gateway_payment_id: String(cobranca.gatewayPaymentId),
    });
    if (eDist) throw new Error(`distribuir_comissao_rede: ${eDist.message}`);
    if (dist && dist.ok === false) console.warn(`[${gateway}] comissao_rede (veículos):`, JSON.stringify(dist).slice(0, 200));
  } catch (e) {
    console.error(`[${gateway}] comissao_rede (veículos):`, e.message);
    alertarErro({ rota: `webhook/${gateway}`, erro: `Falha na comissão de rede (veículos): ${e.message}`, extra: { user_id: userId, payment_id: cobranca.gatewayPaymentId } });
  }
  await registrarConversaoAnuncio({ userId, valor: cobranca.valor, base: PLANO_VEICULOS, gateway });
  await logAtividade(userId, 'plano_alterado', 'acesso a veículos', { plano: PLANO_VEICULOS, gateway, ate: r?.ate || null });
  if (primeiraVez) {
    try {
      const { data: u, error: errU } = await supabase.auth.admin.getUserById(userId);
      if (errU) throw new Error(`getUserById: ${errU.message}`);
      const paraEmail = u?.user?.email;
      const primeiroNome = String(u?.user?.user_metadata?.nome || '').trim().split(' ')[0] || '';
      if (paraEmail) {
        await enviarEmail({
          from: process.env.EMAIL_FROM || 'BidPro Brasil <nao-responda@bidprobrasil.com.br>',
          to: paraEmail,
          subject: 'Leilão de Veículos liberado — BidPro Brasil',
          html: `<p>Olá, ${primeiroNome}!</p><p>Recebemos o seu pagamento: o <strong>Leilão de Veículos</strong> está liberado na sua conta. Agora você vê quem é o leiloeiro de cada carro, acessa o lote e gera o relatório por IA antes de dar o lance.</p><p>Bons arremates!<br/>BidPro Brasil</p>`,
          meta: { tipo: 'boas_vindas_veiculos', userId },
        });
      }
    } catch (e) { console.error(`[${gateway}] boas-vindas veículos:`, e?.message || e); }
  }
  return { ok: true, plano: PLANO_VEICULOS };
}

// ── SUSPENSÃO DIRETA POR REFERÊNCIA (falha de recorrência) ────────────────────
// Cobrança recorrente recusada / assinatura pausada ou cancelada no MP → rebaixa
// o cliente para 'explorador' e marca inadimplência (dispara o aviso in-app).
// Idempotente: se já está inadimplente, não repete. Guarda role_anterior para
// reativar quando o pagamento voltar.
/**
 * Guardas que impedem rebaixar o assinante por falha/recusa de cobrança recorrente (puro; testado em
 * scripts/testes/recusa-recorrencia-guardas.mjs). Devolve o motivo para NÃO rebaixar, ou null.
 *   'papel_acima_do_plano' — a cobrança recusada é de um plano MENOR que o papel atual (anti-flip);
 *   'anual_vigente'        — ciclo anual com vencimento no futuro: os 12 meses já foram pagos.
 */
// MESES GANHOS NUMA COMPRA (22/12, PPA7D): assinante MENSAL que comprou o curso tem os meses em plano_vencimento
// (só conceder_plano_usuario grava data futura no ciclo mensal).
// 'cortesia' entra junto: a reconciliação revisita todo dia o mandato cancelado e, sem isto, derrubaria na 2ª passada. O fim da mensalidade não pode levar o que ele pagou à parte.
export function mesesDeCompraVigentes(cliente, agoraMs = Date.now()) {
  return ['mensal', 'cortesia'].includes(cliente?.plano_ciclo) && /^top2/.test(cliente?.role || '') && !!cliente?.plano_vencimento
    && new Date(cliente.plano_vencimento).getTime() > agoraMs;
}
// A mensalidade acabou: o acesso segue como cortesia até a data, e o reconciliar rebaixa no vencimento.
async function virarCortesia(userId) {
  const { error } = await supabase.from('perfis').update({ plano_ciclo: 'cortesia' }).eq('id', userId);
  if (error) throw new Error(error.message);
  return { ok: true, ignorado: 'meses_de_compra_vigentes' };
}

export function guardaRebaixeRecorrencia(cliente, planoKey, agoraMs = Date.now()) {
  const RANK = { explorador: 0, top2: 1, combo: 1, assessorado: 2, clube: 3 };
  const rPlano = RANK[planoBase(planoKey)], rPapel = RANK[planoBase(cliente?.role)];
  if (planoKey && rPlano != null && rPapel != null && rPapel > rPlano) return 'papel_acima_do_plano';
  if (/anual/i.test(cliente?.plano_ciclo || '') && cliente?.plano_vencimento && new Date(cliente.plano_vencimento).getTime() > agoraMs) return 'anual_vigente';
  return null;
}

export async function suspenderPlanoDireto({ userId, gateway, planoKey = null }) {
  if (!userId) return { skipped: 'sem_referencia' };
  // Falha/cancelamento da assinatura de VEÍCULOS não rebaixa o plano principal: o acesso vence sozinho.
  if (ehTrilhaVeiculos(planoKey)) return { ok: true, ignorado: 'trilha_veiculos' };
  const { data: cliente, error: eCli } = await supabase
    .from('perfis').select('role, inadimplente_desde, plano_ciclo, plano_vencimento').eq('id', userId).maybeSingle();
  // 19/10 (forma 2): erro de leitura virava `perfil_nao_encontrado` com 200 e a suspensão se perdia.
  if (eCli) throw new Error(`leitura do perfil falhou: ${eCli.message}`);
  if (!cliente) return { skipped: 'perfil_nao_encontrado' };
  if (cliente.inadimplente_desde) return { ok: true, ja_inadimplente: true };
  // ANTI-FLIP (24/10, mesma guarda do reconciliar-assinaturas-cron): falha/cancelamento de um plano MENOR
  // que o papel atual não rebaixa. Caso real: contratar a assessoria cancela o mandato do Combo/Pro
  // (cancelarRecorrenciaPro), o MP manda `cancelled` com planoKey=combo e, sem esta guarda, quem acabou
  // de pagar a assessoria virava explorador e recebia o e-mail de resgate.
  const RANK = { explorador: 0, top2: 1, combo: 1, assessorado: 2, clube: 3 };
  const rPlano = RANK[planoBase(planoKey)], rPapel = RANK[planoBase(cliente.role)];
  if (planoKey && rPlano != null && rPapel != null && rPapel > rPlano) return { ok: true, ignorado: 'papel_acima_do_plano' };
  // GUARDA da âncora ANUAL: cancelar o MANDATO anual (troca anual→mensal agendada, ou
  // cancelamento no meio do ano já pago) NÃO rebaixa — o cliente pagou os 12 meses e
  // mantém acesso até plano_vencimento. A virada/rebaixe acontece no vencimento.
  if (/anual/i.test(cliente.plano_ciclo || '') && cliente.plano_vencimento
      && new Date(cliente.plano_vencimento).getTime() > Date.now()) {
    return { ok: true, ignorado: 'anual_vigente' };
  }
  if (mesesDeCompraVigentes(cliente)) return virarCortesia(userId);
  const ROLES_PAGANTES = ['top2', 'assessorado', 'clube', 'top2_anual', 'assessorado_anual', 'clube_anual'];
  // ─── RECORRÊNCIA NÃO TEM INADIMPLÊNCIA (regra do dono, 17/08) ──────────────────────────
  // "Não há inadimplência em recorrência do Investidor Pro — ele é reduzido a explorador.
  //  Leilão Clube tem contrato de 12 meses, por isso há inadimplência."
  //
  // A distinção é contratual, não técnica: numa assinatura recorrente, cobrança recusada
  // significa que a assinatura DEIXA DE VIGORAR — não que o cliente ficou devendo. Não há
  // saldo a cobrar, porque não há período contratado além do mês que não foi pago. Já o
  // Clube compromete 12 meses, então a parcela não paga é dívida de verdade.
  //
  // O QUE ISTO EVITA. Até hoje esta função marcava `inadimplente_desde` para TODO mundo,
  // antes mesmo de olhar o papel — e essa marca dispara, em cascata: o popup "Não conseguimos
  // processar a cobrança / Regularize o pagamento" a cada acesso, a etiqueta vermelha
  // "Inadimplente" no Admin, o corte de elegibilidade de comissão de rede e — o mais grave —
  // a regra `r1_inadimplente` da retenção, que manda "Regularize para manter seus documentos"
  // e AGENDA A EXCLUSÃO dos arquivos do cliente em 30 dias. Cobrar quem não deve é ruim;
  // apagar documento de quem não deve é irreversível.
  //
  // Efeito colateral bem-vindo: quem NUNCA pagou é `explorador`, que não está em nenhuma das
  // duas listas — então não é rebaixado (já está na base) nem marcado. Era o caso do cliente
  // de 16/08, cuja primeira cobrança foi recusada e que mesmo assim virou "devedor".
  const temFidelidade = ROLES_COM_FIDELIDADE.includes(cliente.role);

  const update = {};
  if (temFidelidade) update.inadimplente_desde = new Date().toISOString().slice(0, 10);
  // O rebaixamento vale para TODO plano pago, inclusive o Clube: o acesso acompanha o
  // pagamento. `role_anterior` é o que permite devolver o degrau quando a cobrança voltar.
  if (ROLES_PAGANTES.includes(cliente.role)) { update.role_anterior = cliente.role; update.role = 'explorador'; }
  if (!Object.keys(update).length) return { ok: true, ignorado: 'sem_plano_vigente' };

  const { error } = await supabase.from('perfis').update(update).eq('id', userId);
  if (error) throw new Error(error.message);
  console.log(`[${gateway}] assinatura: cliente ${userId} rebaixado por falha de pagamento${temFidelidade ? ' (contrato com fidelidade: marcado inadimplente)' : ' (recorrência: sem inadimplência)'}`);
  return { ok: true, suspenso: true, inadimplente: temFidelidade };
}

// ── E-MAIL DE RESGATE NO CANCELAMENTO (14/09, pedido do dono) ──────────────────────────────
// "Não vou enviar e-mail ao Marcelo diretamente. Podemos colocar um e-mail de resgate para ele
// e qualquer assinante pago que venha a cancelar, sinalizando a importância de monitorar e
// acompanhar uma praça e imóveis de leilão." Dispara para QUALQUER assinante pago cujo mandato
// MP vire `cancelled` de verdade (chamado só por `mp-webhook.js`, depois de confirmar
// `suspenderPlanoDireto` rebaixou alguém que ERA pagante — nunca para quem nunca pagou).
// Sem gesto comercial (desconto/crédito): decisão do dono, não incluído aqui de propósito
// (mesma reserva já registrada no HANDOFF sobre o rascunho do Marcelo).
export async function enviarEmailResgateCancelamento({ userId, email }) {
  if (!userId || !email) return { skipped: 'sem_referencia' };
  // Guarda por HIGIENE, além da idempotência do evento MP em mp-webhook.js: um mesmo cliente
  // não recebe este e-mail duas vezes em 24h, mesmo se o mandato oscilar authorized→cancelled
  // mais de uma vez no mesmo dia (troca de cartão, retry do MP).
  try {
    const desde = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { data: jaEnviado } = await supabase // padrao-ok: guarda best-effort — falha de leitura aqui só faz tentar enviar de novo (fail-open deliberado), o teto de verdade é a idempotência do evento MP em mp-webhook.js
      .from('emails_log').select('id').eq('user_id', userId).eq('tipo', 'resgate_cancelamento')
      .gte('enviado_em', desde).limit(1).maybeSingle();
    if (jaEnviado) return { ok: true, ignorado: 'ja_enviado_24h' };
  } catch { /* checagem best-effort: na dúvida, segue e tenta enviar */ }

  const { data: perfil } = await supabase.from('perfis').select('nome').eq('id', userId).maybeSingle(); // padrao-ok: só personalização da saudação — falha aqui não muda o envio, cai pro "Olá!" genérico
  const primeiroNome = String(perfil?.nome || '').trim().split(/\s+/)[0] || null;
  const saudacao = primeiroNome ? `Olá, ${primeiroNome}!` : 'Olá!';

  const html = `
    <p>${saudacao}</p>
    <p>Sua assinatura BidPro Brasil foi cancelada e seu acesso voltou ao plano Explorador.</p>
    <p>Antes de você ir, um ponto que vale a pena considerar: leilão de imóvel é uma janela que
    se fecha — uma praça tem data marcada, e o desconto real (às vezes 40-70% abaixo do valor de
    mercado) só existe enquanto ela está aberta. Sem acompanhamento ativo, é fácil perder o
    timing certo de lance, ou arrematar sem ter visto a análise documental e mercadológica que
    aponta se aquele imóvel vale a pena.</p>
    <p>Foi exatamente pra isso que o BidPro existe: monitorar praças e imóveis de leilão por
    você, todos os dias, e avisar quando o que importa muda.</p>
    <p>Se quiser voltar a acompanhar, é só reativar quando fizer sentido:
    <a href="https://bidprobrasil.com.br/#/planos">bidprobrasil.com.br/#/planos</a>.</p>
    <p>BidPro Brasil</p>`;

  return enviarEmail({
    from: process.env.EMAIL_FROM || 'BidPro Brasil <nao-responda@bidprobrasil.com.br>',
    to: email,
    subject: 'Sua assinatura foi cancelada — não perca o timing da próxima praça',
    html,
    meta: { userId, tipo: 'resgate_cancelamento' },
  });
}

// ── ESTORNO DE COMISSÃO (chargeback / reembolso) ──────────────────────────────
// DATA EM QUE O DINHEIRO CHEGA (24/09, regra do dono: comissão só fica sacável quando o BidPro
// RECEBE, não quando vende). O banco prende toda comissão como 'a_liberar' (trigger
// saldo_lancamento_segura_ate_receber); esta chamada diz ATÉ QUANDO — MP `money_release_date`,
// Asaas `creditDate`/`estimatedCreditDate`. Chamar ANTES de creditar comissão: a trigger lê a data
// na hora do insert; chamar depois também serve (a RPC ajusta as já presas). Nunca lança — sem
// a data, a comissão fica presa pelo prazo padrão da regra (33 dias), que é o lado seguro.
export async function registrarLiberacaoPagamento({ gatewayPaymentId, liberarEm, gateway }) {
  if (!gatewayPaymentId || !liberarEm || !Number.isFinite(Date.parse(liberarEm))) return { skipped: 'sem_data' };
  try {
    const { data, error } = await supabase.rpc('registrar_liberacao_pagamento', {
      p_gateway_payment_id: String(gatewayPaymentId), p_liberar_em: new Date(liberarEm).toISOString(), p_gateway: gateway || null,
    });
    if (error) { console.error(`[${gateway}] registrar_liberacao_pagamento:`, error.message); return { erro: error.message }; }
    return data;
  } catch (e) {
    console.error(`[${gateway}] registrar_liberacao_pagamento:`, e?.message || e);
    return { erro: String(e?.message || e) };
  }
}

// Reverte a comissão de afiliado de um pagamento que foi revertido: cancela a
// comissão e lança um ESTORNO NEGATIVO no saldo (fonte do saque). Sem isto o
// afiliado ficava com a comissão MESMO com o pagamento estornado — fraude: indicar
// → comissão vira 'disponivel' → chargeback/reembolso → sacar. Idempotente por
// origem_id (não estorna duas vezes o mesmo pagamento).
export async function estornarComissao({ gatewayPaymentId, gateway, motivo = 'chargeback' }) {
  if (!gatewayPaymentId) return { skipped: 'sem_payment_id' };
  const motivoTxt = motivo === 'reembolso' ? 'reembolso' : 'chargeback';
  try {
    // Cliente (indicado) que gerou a reversão — para SINALIZAR no relatório QUEM contestou
    // e que foi CHARGEBACK. O valor negativo desconta do saldo (fica negativo se já sacado →
    // abate no PAGAMENTO SEGUINTE, como o dono pediu).
    let clienteNome = '';
    try {
      const { data: com } = await supabase.from('comissoes')
        .select('cliente_id').eq('gateway_payment_id', gatewayPaymentId).eq('gateway', 'rede').limit(1).maybeSingle();
      if (com?.cliente_id) {
        const { data: cli } = await supabase.from('perfis').select('nome').eq('id', com.cliente_id).maybeSingle();
        clienteNome = (cli?.nome || '').trim();
      }
    } catch { /* sem nome: segue com descrição genérica */ }
    // Comissão MULTINÍVEL + BÔNUS INFINITO: um pagamento gera N lançamentos (origem_id =
    // <pay>-n1..n5 da rede e <pay>-inf1..N da liderança). Reverte TODOS, cada um idempotente
    // por um origem_id de estorno próprio.
    // TODA leitura/escrita daqui é conferida (04/10, varredura): leitura falha virava
    // `sem_comissao`, e insert/update falhos passavam calados — o chargeback era marcado como
    // processado e o afiliado mantinha a comissão SACÁVEL. Lança; o webhook desfaz a marca e o
    // gateway reentrega. É seguro repetir: cada estorno é idempotente pelo `estOid`.
    const { data: lancs, error: eLancs } = await supabase.from('saldo_lancamentos')
      .select('id, user_id, valor, origem_id, origem_tipo')
      .in('tipo', ['comissao_rede', 'comissao_infinito', 'comissao_venda']).like('origem_id', `${gatewayPaymentId}-%`); // comissao_venda (advogado, <pay>-advvenda): 19/10
    if (eLancs) throw new Error(`leitura de comissões: ${eLancs.message}`);
    let estornado = 0;
    for (const l of (lancs || [])) {
      const estOid = `estorno-${l.origem_id}`;
      const { data: ja, error: eJa } = await supabase.from('saldo_lancamentos')
        .select('id').eq('origem_id', estOid).eq('tipo', 'estorno_comissao').maybeSingle();
      if (eJa) throw new Error(`leitura de estorno ${estOid}: ${eJa.message}`);
      if (!ja && Number(l.valor) > 0) {
        const { error: eIns } = await supabase.from('saldo_lancamentos').insert({
          user_id: l.user_id, tipo: 'estorno_comissao', valor: -Number(l.valor),
          origem_tipo: l.origem_tipo || 'assinatura', origem_id: estOid,
          descricao: `Estorno de comissão — ${motivoTxt.toUpperCase()}${clienteNome ? ` do cliente ${clienteNome}` : ''} (${gateway}); descontado do saldo/pagamento seguinte`, status: 'disponivel',
        });
        // 23505 = outra entrega (chargeback × reembolso do mesmo pagamento, em paralelo) já gravou
        // este estorno — índice único uq_saldo_estorno_comissao_origem (04/10). É "já feito".
        if (eIns && eIns.code !== '23505') throw new Error(`estorno ${estOid} não gravado: ${eIns.message}`);
        if (eIns) continue;
        estornado += Number(l.valor);
      }
    }
    // Cancela as comissoes de rede deste pagamento e REGISTRA o motivo + o cliente no relatório.
    const { error: eCom } = await supabase.from('comissoes').update({ status: 'cancelado',
      referencia: `Cancelada por ${motivoTxt}${clienteNome ? ` do cliente ${clienteNome}` : ''}` })
      .eq('gateway_payment_id', gatewayPaymentId).eq('gateway', 'rede').neq('status', 'cancelado');
    if (eCom) throw new Error(`cancelamento das comissões: ${eCom.message}`);
    if (!lancs || lancs.length === 0) return { skipped: 'sem_comissao' };
    return { ok: true, estornado };
  } catch (e) {
    console.error(`[${gateway}] estornarComissao:`, e.message);
    throw e; // quem chama decide; nunca mais "deu certo" sem ter estornado
  }
}

// ── PAGAMENTO CONFIRMADO ──────────────────────────────────────────────────────
// `valorLiquido` (15/09): valor líquido recebido do gateway (após taxa), usado como BASE da
// comissão de rede — `valor` (bruto) segue sendo o que BidPro cobrou do cliente e o que vai na
// NFS-e própria (imposto do BidPro incide sobre o que ele faturou, não sobre o que sobrou depois
// da taxa do gateway). Sem `valorLiquido`, baseComissao desconta a tarifa do gateway.
export async function processarConfirmado({ valor, valorLiquido, descricao, email, gatewayCustomerId, gatewayPaymentId, gateway, servico, planoForcado = null, planoReferencia = null }) {
  const cliente = await buscarCliente({ gatewayCustomerId, email, gateway });
  if (!cliente) {
    console.log(`[${gateway}] perfil não encontrado — id=${gatewayCustomerId} email=${email}`);
    return { skipped: 'perfil_nao_encontrado' };
  }
  // TRILHA VEÍCULOS / COMBO (20/10): o plano vem da referência do pedido, não do valor (99,90 = Pro legado
  // no mapearPlano; 29,90 não mapeia). Veículos não toca role; Combo é o Pro + acesso a veículos.
  if (ehTrilhaVeiculos(planoReferencia)) {
    return ativarTrilhaVeiculos({ userId: cliente.id, gateway, temCobrancaReal: !!(gatewayPaymentId && Number(valor) > 0),
      cobranca: { gatewayPaymentId, valor, valorLiquido }, meses: mesesDoCiclo(planoReferencia) });
  }
  const ehComboRef = planoBase(planoReferencia) === PLANO_COMBO;
  if (ehComboRef && gatewayPaymentId && Number(valor) > 0) await estenderAcessoVeiculos({ userId: cliente.id, gatewayPaymentId, gateway, meses: mesesDoCiclo(planoReferencia) });

  // Pagamento avulso de SERVIÇO (mp-checkout sem planoId): apenas limpa
  // inadimplência; NUNCA mapeia valor→plano (senão um serviço de R$500/5000/99,90
  // elevaria o plano do cliente "de graça"). mapeado=null pula toda a elevação.
  // `planoForcado` (20/10, #244): a ASSESSORIA paga pelo Checkout Transparente do MP chega com metadata.tipo='servico'
  // e proposito='assessoria' — o preço já foi conferido no mp-checkout (≥ tabela; de 4x em diante o total leva juros
  // e sai das faixas do mapearPlano). Sem isto ela não comissionava nem promovia; pelo Asaas, a mesma venda fazia os dois.
  const mapeado = ehComboRef ? { plano: PLANO_COMBO, role: 'top2', ciclo: mesesDoCiclo(planoReferencia) === 12 ? 'anual' : 'mensal' }
    : planoForcado ? { plano: planoForcado, role: planoForcado } : (servico ? null : mapearPlano(valor, descricao));
  let cicloMarcado = false; // marca 'ciclo_aplicado' gravada nesta chamada (desfeita se a gravação falhar)

  // Atualiza perfil. NÃO limpar inadimplência aqui: um pagamento de SERVIÇO (mapeado=null)
  // não restaura o plano — se limpasse a flag sem restaurar o role, deixaria role_anterior
  // órfão e a recuperação na próxima renovação do Pro falharia (o cliente viraria top2 e
  // perderia o assessorado para sempre). A limpeza da flag só acontece com plano mapeado.
  const campoId = gateway === 'mercadopago' ? 'mp_id' : 'asaas_id';
  const update = {
    [campoId]: gatewayCustomerId || undefined,
  };
  if (mapeado) {
    update.inadimplente_desde = null;
    // NÃO gravar `plano`: a coluna tem check constraint (gratuito|analista|gestor) e
    // planoKey 'top2'/'clube'/'assessorado' a VIOLA → o update inteiro falhava (throw),
    // deixando o cliente PAGO sem acesso (bug ativo no caminho Asaas / fallback, que usa
    // este processarConfirmado). O TIER mora em `role` — mesma correção do ativarPlanoDireto.
    // Escada anti-flip (mesma do ativarPlanoDireto): a renovação do Pro de um cliente
    // que virou assessorado NÃO pode rebaixá-lo; recuperação de inadimplência restaura
    // o role suspenso (role_anterior), que também nunca é rebaixado pelo valor pago.
    const candidato = (cliente.role_anterior && cliente.inadimplente_desde)
      ? roleAposPagamento(cliente.role_anterior, mapeado.role)
      : mapeado.role;
    update.role = roleAposPagamento(cliente.role, candidato) ?? mapeado.role;
    // #246 (20/10): mesmo cumprimento do downgrade agendado do ativarPlanoDireto, no caminho Asaas/fallback.
    if (cliente.plano_agendado && cliente.plano_agendado === mapeado.role) update.role = mapeado.role;
    if (cliente.plano_agendado) update.plano_agendado = null;
    if (cliente.role_anterior && cliente.inadimplente_desde) update.role_anterior = null;
    // Garantia de 7 dias (CDC art. 49): ancora plano_pago_em na 1ª ativação paga —
    // MESMO critério do ativarPlanoDireto, agora com a regra única em `_ancora-cdc.js`.
    // Sem isto, quem paga via Asaas ou plano ANUAL avulso (ambos caem NESTE caminho, não
    // no ativarPlanoDireto) ficava com plano_pago_em=null e tinha o reembolso de 7 dias
    // NEGADO indevidamente (garantia-cancelar.js: dentro7 = null → reembolso:false).
    // Renovação (âncora já gravada, ou pagante COM pagamento anterior) não reinicia a
    // janela; conta promovida sem cobrança que passa a pagar ganha a dela, que era o
    // buraco de 29/08.
    if (await deveAncorarGarantia(cliente.id, gatewayPaymentId)) {
      update.plano_pago_em = new Date().toISOString();
    }
    // Grava o CICLO do pagamento (mensal/anual). Antes só o mp.js mensal gravava 'mensal'
    // fixo e o anual (avulso via link/webhook) não gravava nada → plano_ciclo='anual' nunca
    // existia e a proteção anti-rebaixamento do anual (reconciliar-cron, marcar-posse) ficava
    // órfã. Para o ANUAL, também ancora a vigência de 12 meses (usada pela proteção e, no
    // futuro, pela renovação/troca de ciclo).
    // CICLO UMA VEZ POR PAGAMENTO + MENSAL NÃO PASSA POR CIMA DE ANUAL VIGENTE (04/10, pend. 133).
    // O Asaas manda CONFIRMED e, ~30 dias depois, RECEIVED do MESMO pagamento de cartão — os dois
    // chegam aqui. Na troca mensal→anual, o RECEIVED atrasado da última mensal regravava
    // plano_ciclo='mensal' sobre o anual e limpava o agendamento; no anual, cada RECEIVED
    // empurrava o vencimento ~30 dias ("hoje + 12 meses" recalculado). Agora: (1) ciclo e
    // vencimento só na 1ª aplicação de cada pagamento (marca atômica; desfeita se a gravação
    // falhar, para a reentrega refazer); (2) pagamento MENSAL com anual vigente não troca o ciclo
    // (renovação mensal antiga paga com atraso — outro pagamento, a trava 1 não pega).
    const anualVigente = /anual/i.test(cliente.plano_ciclo || '') && cliente.plano_vencimento
      && new Date(cliente.plano_vencimento).getTime() > Date.now();
    if (mapeado.ciclo && !(mapeado.ciclo === 'mensal' && anualVigente)
        && !(await eventoJaProcessado({ gateway, gatewayPaymentId, evento: 'ciclo_aplicado' }))) {
      cicloMarcado = true;
      update.plano_ciclo = mapeado.ciclo;
      if (mapeado.ciclo === 'anual') {
        const venc = new Date(); venc.setMonth(venc.getMonth() + 12);
        update.plano_vencimento = venc.toISOString();
      } else {
        // Mensal confirmado → limpa qualquer agendamento anual→mensal (idempotente). É por
        // aqui que a regra (b) se materializa quando o cliente re-assina no ciclo mensal.
        update.ciclo_agendado = null;
      }
    } else if (mapeado.ciclo === 'mensal' && anualVigente) {
      console.warn(`[${gateway}] pagamento mensal ${gatewayPaymentId} com anual vigente — ciclo mantido`);
    }
  }

  // Só grava se há algo REAL a atualizar. Sem isto, um pagamento de SERVIÇO sem customer id
  // (MP avulso com payer.id null) montaria update={[campoId]:undefined} → PATCH de corpo
  // vazio (borda apontada na auditoria de regressão). Remove chaves undefined e pula se vazio.
  for (const k of Object.keys(update)) if (update[k] === undefined) delete update[k];
  if (Object.keys(update).length > 0) {
    const { error } = await supabase.from('perfis').update(update).eq('id', cliente.id);
    if (error) {
      // A marca de ciclo foi gravada nesta chamada, mas o ciclo não: desfaz, senão a reentrega
      // pularia o ciclo para sempre (o webhook desfaz só a marca do EVENTO).
      if (cicloMarcado) await removerEventoProcessado({ gateway, gatewayPaymentId, evento: 'ciclo_aplicado' });
      throw new Error(error.message);
    }
  }
  // Mesma regra do ativarPlanoDireto, no outro caminho de confirmação (Asaas / fallback):
  // assessoria paga → cancela a mensalidade do Investidor Pro (regra_negocio['assessoria.inclui_pro']).
  if (mapeado?.plano === 'assessorado' && update.role === 'assessorado') {
    // Sem o e-mail do PAGADOR (24/10): os mandatos nascem com o e-mail da CONTA, e quem paga a assessoria
    // pode ser outra pessoa — a busca achava zero sem erro. cancelarRecorrenciaPro lê o da conta.
    await cancelarRecorrenciaPro({ userId: cliente.id, asaasCustomerId: gateway === 'asaas' ? gatewayCustomerId : null, origem: `${gateway}-confirmado` });
  }

  // LOG DE ATIVIDADE (Cliente 360) — cobre os dois gateways (MP e Asaas) num ponto só, já
  // que os dois confirmam por aqui. `plano_alterado` só quando o pagamento de fato mudou o
  // role (pagamento de serviço avulso não mapeia plano, ver `mapeado` acima). `await`ado
  // (não fire-and-forget solto): em runtime serverless o container pode congelar assim que
  // a resposta é enviada, derrubando um fetch ainda em voo — mesmo padrão que o resto do
  // arquivo já segue pra NFS-e/comissão abaixo.
  await logAtividade(cliente.id, 'pagamento_aprovado', descricao || null,
    { gateway, valor, valorLiquido, servico: !!servico, gatewayPaymentId });
  if (mapeado && update.role) {
    await logAtividade(cliente.id, 'plano_alterado', `${nomePlano(cliente.role)} → ${nomePlano(update.role)}`,
      { de: cliente.role, para: update.role, ciclo: mapeado.ciclo || null, gateway });
  }

  // Grava preço contratado (trava de 12 meses para recorrência)
  if (mapeado) {
    try {
      await supabase.rpc('registrar_preco_contratado', {
        p_user_id:   cliente.id,
        p_plano_key: mapeado.plano,
      });
    } catch (e) {
      console.error(`[${gateway}] registrar_preco_contratado:`, e.message);
    }
  }

  // NFS-e (serviço) — GANCHO preparado; no-op enquanto NFSE_* não configurado.
  // Quando ativo, emite a nota do tomador (perfil) com o valor pago. Nunca
  // bloqueia a ativação do plano (try/catch + função que não lança).
  if (mapeado && Number(valor) > 0 && nfseAtivo()) {
    try {
      const { data: tomador } = await supabase.from('perfis')
        .select('nome, cpf, cpf_enc, endereco_cep, endereco_logradouro, endereco_numero, endereco_complemento, endereco_bairro, endereco_cidade, endereco_uf')
        .eq('id', cliente.id).single();
      const cpfTomador = await cpfDoRegistro(tomador);
      const r = await emitirNFSeServico({
        tomador: { ...(tomador || {}), cpf: cpfTomador, email },
        valor,
        descricao: descricao || `Assinatura ${mapeado.plano} — BidPro Brasil`,
        referencia: gatewayPaymentId,
      });
      if (r?.ok) console.log(`[${gateway}] NFS-e emitida (${mapeado.plano})`);
      else if (!r?.skipped) console.error(`[${gateway}] NFS-e falhou:`, JSON.stringify(r).slice(0, 300));
    } catch (e) {
      console.error(`[${gateway}] NFS-e (gancho):`, e.message);
    }
  }

  // COMISSÃO MULTINÍVEL (Programa de Parceiros) — substitui o nível-único de afiliado.
  // Distribui pela árvore indicado_por, SÓ para uplines PAGANTES (compressão dinâmica),
  // com os % de comissao_regras (tipo 'assinatura'). NÃO comissiona honorário de êxito
  // nem recarga de crédito (esta função só roda no pagamento de ASSINATURA recorrente).
  // Idempotente por pagamento+nível dentro de distribuir_comissao_rede.
  if (mapeado && gatewayPaymentId) {
    try {
      // Trilho por produto: alto ticket (Assessoria/Leilão Club) usa 'venda_direta' — indicação
      // REDUZIDA (protege a eficiência); os demais (Investidor Pro) usam 'assinatura' (atrativo).
      const p_tipo = ['assessorado', 'assessorado_anual', 'clube', 'clube_anual'].includes(mapeado.plano)
        ? 'venda_direta' : 'assinatura';
      const p_valor = baseComissao({ valor, valorLiquido, gateway, ref: gatewayPaymentId });
      const { data: dist, error: eDist } = await supabase.rpc('distribuir_comissao_rede', {
        p_comprador: cliente.id, p_tipo, p_valor, p_gateway_payment_id: gatewayPaymentId,
      });
      if (eDist) throw new Error(`distribuir_comissao_rede: ${eDist.message}`); // 19/10: o catch abaixo alerta
      if (dist && dist.ok === false) console.warn(`[${gateway}] comissao_rede:`, JSON.stringify(dist).slice(0, 200));
      // Mesma comissão de venda da assessoria, no outro caminho de pagamento. Precisa estar nos
      // DOIS: um pagamento de assessoria pode chegar por qualquer um deles, e cobrir só um faria
      // a comissão sair ou não conforme o caminho — que é a pior forma de erro em dinheiro,
      // porque parece funcionar na metade dos casos.
      if (mapeado.plano === 'assessorado') {
        const { data: cv, error: eCv } = await supabase.rpc('comissao_venda_assessoria', {
          p_comprador: cliente.id, p_valor, p_gateway_payment_id: gatewayPaymentId,
        });
        if (eCv) console.error(`[${gateway}] comissao_venda_assessoria:`, eCv.message);
        else if (cv?.sem_comissao) console.warn(`[${gateway}] venda assessoria sem comissao: ${cv.sem_comissao}`);
      }
    } catch (e) {
      console.error(`[${gateway}] comissao_rede:`, e.message);
      // alertarErro é SÍNCRONO e recebe UM objeto { rota, erro, extra } — chamá-lo com args
      // posicionais e .catch() em cima do retorno (undefined) lançava TypeError aqui dentro.
      alertarErro({ rota: `webhook/${gateway}`, erro: `Falha na comissão de rede: ${e.message}`, extra: { cliente_id: cliente?.id } });
    }
  }

  // CONVERSÃO DE ANÚNCIO — este é o caminho do pagamento INICIAL (Asaas e MP), inclusive o
  // PIX confirmado depois que o cliente já saiu do checkout. Ele estava SEM medição alguma:
  // o Meta CAPI só era disparado em `ativarPlanoDireto` (recorrência), então a primeira venda
  // — a que decide se a campanha é lucrativa — só contava quando o navegador conseguia
  // avisar. Com PIX, muitas vezes não conseguia.
  await registrarConversaoAnuncio({
    userId: cliente.id, valor, gateway, email,
    base: mapeado?.plano ? planoBase(mapeado.plano) : (servico ? 'servico' : 'avulso'),
  });

  return { ok: true, plano: mapeado?.plano };
}

// ── PAGAMENTO VENCIDO ─────────────────────────────────────────────────────────
export async function processarVencido({ gatewayCustomerId, email, gateway, servico = false, planoReferencia = null }) {
  // Cobrança de VEÍCULOS vencida: o acesso vence sozinho — não rebaixa o plano principal (20/10).
  if (ehTrilhaVeiculos(planoReferencia)) return { ok: true, trilha_veiculos: true, suspensao_ignorada: true };
  // Mesmo guard do processarRecusado (19/08): cobrança avulsa de SERVIÇO vencida não é
  // inadimplência de assinatura — sem isto, o assinante em dia que abandona um boleto de
  // serviço seria rebaixado a explorador com documentos em prazo de expiração.
  if (servico) return { ok: true, servico: true, suspensao_ignorada: true };
  const cliente = await buscarCliente({ gatewayCustomerId, email, gateway });
  if (cliente && mesesDeCompraVigentes(cliente)) return virarCortesia(cliente.id);
  if (cliente && !cliente.inadimplente_desde) {
    const ROLES_PAGANTES = ['top2', 'assessorado', 'clube', 'top2_anual', 'assessorado_anual', 'clube_anual'];
    // 18/09: mesma régua de fidelidade de processarRecusado/suspenderPlanoDireto —
    // só Clube marca inadimplência de verdade.
    const update = {};
    if (ROLES_COM_FIDELIDADE.includes(cliente.role)) update.inadimplente_desde = new Date().toISOString().slice(0, 10);
    if (ROLES_PAGANTES.includes(cliente.role)) {
      update.role_anterior = cliente.role;
      update.role = 'explorador';
    }
    // Derruba a âncora anual: reembolso/chargeback/renovação-falha do anual não pode deixar
    // plano_ciclo='anual'+plano_vencimento vigentes, senão marcar-posse/reconciliar
    // re-concedem top2 sobre dinheiro devolvido (P2.2). ciclo_agendado também é limpo.
    update.plano_vencimento = null;
    update.ciclo_agendado = null;
    // 19/08: o resultado era DESCARTADO — as irmãs deste arquivo lançam (`:365`, `:493`),
    // e só o throw faz o webhook devolver 5xx, desfazer a marca de idempotência e o
    // gateway reentregar. Engolir o erro aqui = cliente vencido mantém role pago para
    // sempre, e a reentrega é descartada como `duplicado`.
    const { error } = await supabase.from('perfis').update(update).eq('id', cliente.id);
    if (error) throw new Error(error.message);
    // LGPD Art. 16 — documentos pessoais retidos por 90 dias após cancelamento. Só para
    // quem tem fidelidade (mesmo critério de processarRecusado, 18/09).
    if (ROLES_COM_FIDELIDADE.includes(cliente.role)) await setExpiracaoDocumentos(cliente.id);
  }
  return { ok: true };
}

// ── CHARGEBACK / DISPUTA ──────────────────────────────────────────────────────
// Identifica o chargeback, monta o dossiê de defesa (aceite com IP/UA/versão +
// pagamento), registra em `chargebacks`, suspende o acesso e alerta a equipe.
// TODO (pendência): submissão AUTOMÁTICA da defesa via API de disputas do MP.
// Adiado até poder validar contra a API real — ver docs/PENDENCIAS_PAGAMENTOS.md.
// Hoje o dossiê fica pronto e copiável em Admin › Financeiro › Chargebacks (envio manual).
export async function processarChargeback({ valor, descricao, email, gatewayCustomerId, gatewayPaymentId, gatewaySubscriptionId, gateway, evento, motivo, raw, servico = false, planoReferencia = null }) {
  const cliente = await buscarCliente({ gatewayCustomerId, email, gateway });

  // Busca o aceite mais relevante (por pagamento → por usuário → por email)
  let aceite = null;
  try {
    if (gatewayPaymentId) {
      const { data } = await supabase.from('aceites_plano').select('*')
        .or(`asaas_payment_id.eq.${gatewayPaymentId},asaas_subscription_id.eq.${gatewayPaymentId}`)
        .order('aceito_em', { ascending: false }).limit(1);
      aceite = data?.[0] || null;
    }
    if (!aceite && cliente?.id) {
      const { data } = await supabase.from('aceites_plano').select('*')
        .eq('user_id', cliente.id).order('aceito_em', { ascending: false }).limit(1);
      aceite = data?.[0] || null;
    }
    if (!aceite && email) {
      const { data } = await supabase.from('aceites_plano').select('*')
        .eq('user_email', email).order('aceito_em', { ascending: false }).limit(1);
      aceite = data?.[0] || null;
    }
  } catch (e) { console.error(`[${gateway}] dossiê aceite:`, e.message); }

  const dossie = {
    resumo: 'Defesa de chargeback — serviço digital (plataforma de análise de leilões) contratado, com aceite eletrônico dos termos e acesso disponibilizado ao cliente.',
    cliente: { id: cliente?.id || null, email: email || aceite?.user_email || null },
    pagamento: { gateway, payment_id: gatewayPaymentId, subscription_id: gatewaySubscriptionId || null, valor, descricao: descricao || motivo || evento },
    aceite: aceite ? {
      aceito_em: aceite.aceito_em, ip: aceite.ip, user_agent: aceite.user_agent,
      termos_versao: aceite.termos_versao, plano_key: aceite.plano_key, valor: aceite.valor, gateway: aceite.gateway || null,
    } : null,
    gerado_em: new Date().toISOString(),
  };

  // Falhas juntadas e LANÇADAS no fim (04/10) — inclui o dossiê, que antes passava calado
  // (`try/catch` não vê o `{error}` do postgrest-js).
  const falhas = [];
  try {
    const { error: eDossie } = await supabase.from('chargebacks').upsert({
      gateway,
      gateway_payment_id: gatewayPaymentId,
      gateway_subscription_id: gatewaySubscriptionId || null,
      user_id: cliente?.id || null,
      user_email: email || aceite?.user_email || null,
      plano_key: aceite?.plano_key || null,
      valor,
      status: 'aberto',
      motivo: motivo || descricao || evento,
      evento,
      dossie,
      defesa_status: aceite ? 'pendente' : 'sem_evidencia',
      raw: raw || null,
      atualizado_em: new Date().toISOString(),
    }, { onConflict: 'gateway,gateway_payment_id' });
    if (eDossie) throw new Error(eDossie.message);
  } catch (e) {
    console.error(`[${gateway}] insert chargeback:`, e.message);
    falhas.push(`dossiê: ${e?.message || e}`);
  }

  // Suspende o acesso (mesmo efeito de inadimplência) enquanto a disputa corre — EXCETO
  // chargeback de SERVIÇO avulso, que não é a assinatura (22/08). O dossiê e o estorno de
  // comissão abaixo continuam valendo (são daquele pagamento); só a suspensão de acesso é pulada.
  // As duas etapas abaixo eram `catch (_) {}` (04/10, varredura): falhavam caladas e o evento
  // ficava marcado como processado. Agora as falhas são juntadas e, depois do alerta, LANÇAM —
  // o webhook desfaz a marca e o gateway reentrega (dossiê é upsert; estorno é idempotente).
  // Trilha VEÍCULOS (20/10): revoga só o acesso a veículos; Combo revoga o acesso E rebaixa o Pro.
  // FOTO DO ANTES (13/12, dono: "faça o mesmo para a assinatura"): plano, vencimento, prazo dos documentos e
  // status das comissões, para a disputa GANHA devolver tudo (reativar_plano_chargeback). Tem de acontecer
  // ANTES de suspender: se falhar (ou o dossiê, onde a foto mora), lança já — numa reentrega depois da suspensão
  // a foto sairia do estado suspenso e a reversão "devolveria" o explorador.
  if (falhas.length) throw new Error(`chargeback incompleto antes da suspensão — ${falhas.join(' | ')}`);
  if (gatewayPaymentId) {
    const { data: foto, error: eFoto } = await supabase.rpc('chargeback_guardar_estado', { p_gateway: gateway, p_gateway_payment_id: String(gatewayPaymentId) });
    if (eFoto || foto?.ok === false) throw new Error(`chargeback: foto do estado anterior não gravada — ${eFoto?.message || foto?.erro}`);
  }
  if (daAcessoVeiculos(planoReferencia)) { try { await revogarAcessoVeiculos({ userId: cliente?.id, gateway, motivo: 'chargeback' }); } catch (e) { falhas.push(`acesso veículos: ${e?.message || e}`); } }
  if (!servico && !ehTrilhaVeiculos(planoReferencia)) { try { await processarVencido({ gatewayCustomerId, email, gateway }); } catch (e) { falhas.push(`suspensão: ${e?.message || e}`); } }

  // Estorna a comissão de afiliado deste pagamento (o dinheiro voltou → a comissão
  // não é mais devida). Evita "refund + comissão paga" (perda dupla).
  try { await estornarComissao({ gatewayPaymentId, gateway, motivo: 'chargeback' }); } catch (e) { falhas.push(`estorno de comissão: ${e?.message || e}`); }

  // Alerta a equipe
  // Assinatura correta ({rota,erro,extra}, síncrona). Antes: dois args posicionais + .catch()
  // sobre undefined → TypeError JUSTO AQUI, depois de já ter gravado o chargeback e suspendido
  // o acesso: a equipe nunca recebia o alerta e o webhook devolvia 5xx ao gateway em TODO
  // chargeback (com o evento já marcado como processado, a reentrega era descartada).
  alertarErro({
    rota: `webhook/${gateway}/chargeback`,
    erro: `Chargeback recebido — ${email || gatewayPaymentId} — R$ ${Number(valor || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Defesa: ${aceite ? 'dossiê pronto' : 'SEM evidência de aceite'}.`,
    extra: { gatewayPaymentId, plano: aceite?.plano_key, temAceite: !!aceite, falhas },
  });
  if (falhas.length) throw new Error(`chargeback incompleto — ${falhas.join(' | ')}`);

  return { ok: true, chargeback: true, defesa: aceite ? 'dossie_pronto' : 'sem_evidencia' };
}

// ── DISPUTA GANHA (chargeback revertido) ──────────────────────────────────────
// O dinheiro voltou: devolve o plano (se o perfil ainda está na suspensão que a disputa causou), o prazo
// dos documentos e as comissões da rede, a partir da foto que processarChargeback guardou. O que não dá
// para devolver sozinho (perfil mudou no meio, sem foto, acesso a veículos) vai para a conferência.
export async function processarChargebackRevertido({ valor, gatewayPaymentId, gateway, planoReferencia = null }) {
  const { data, error } = await supabase.rpc('reativar_plano_chargeback', { p_gateway: gateway, p_gateway_payment_id: String(gatewayPaymentId) });
  if (error || data?.ok === false) throw new Error(`reativar_plano_chargeback: ${error?.message || data?.erro}`);
  const plano = data?.plano ?? data?.reversao?.plano;
  const conferir = data?.ignorado ? null
    : (plano && plano !== 'restaurado' && plano !== 'nao_era_pagante') ? `chargeback_revertido_${plano}`
    : daAcessoVeiculos(planoReferencia) ? 'chargeback_revertido_veiculos' : null;
  if (conferir && !data?.ja_revertido) {
    await registrarPagamentoParaConferir({ gateway, gatewayPaymentId, referencia: `chargeback:${gatewayPaymentId}`, valor: Number(valor) || null, esperado: 0, motivo: conferir });
  }
  if (!data?.ignorado && !data?.ja_revertido) {
    alertarErro({ rota: `webhook/${gateway}/chargeback`, erro: `Disputa GANHA — ${gatewayPaymentId}: plano ${plano}, ${data?.comissoes_restauradas || 0} comissão(ões) e ${data?.estornos_anulados || 0} lançamento(s) devolvidos.`, extra: { gatewayPaymentId, ...data } });
  }
  return { ok: true, chargeback_revertido: data };
}

// ── REEMBOLSO (refund) ────────────────────────────────────────────────────────
// Diferente de chargeback (que é DISPUTA e abre dossiê de defesa): reembolso é o estorno
// voluntário/administrativo. O dinheiro voltou → a comissão de rede daquele pagamento não é
// mais devida (senão: indicar → comissão vira 'disponivel' → reembolso → sacar = fraude).
// `suspender` (padrão true no reembolso TOTAL) rebaixa o acesso; no PARCIAL fica false
// (o cliente pagou a maior parte) — a reconciliação re-ativa se a assinatura seguir ativa.
export async function processarReembolso({ valor, email, gatewayCustomerId, gatewayPaymentId, gateway, suspender = true, servico = false, planoReferencia = null }) {
  // 22/08: SERVIÇO avulso reembolsado NÃO derruba a assinatura. O guard já existia em
  // processarVencido/processarRecusado, mas processarReembolso não recebia `servico` e chamava
  // processarVencido sem ele — um assinante `clube` em dia que reembolsa uma assessoria avulsa
  // pelo Asaas era rebaixado a explorador (inadimplente_desde, docs em prazo LGPD). O MP já
  // fecha isto; agora o núcleo fecha para os dois gateways.
  const suspendeAcesso = suspender && !servico && !ehTrilhaVeiculos(planoReferencia);
  // Mesma regra do chargeback (04/10): a suspensão não bloqueia o estorno, mas nenhuma das duas
  // falha mais calada — juntadas e lançadas depois do alerta, para o gateway reentregar.
  const falhas = [];
  // Reembolso TOTAL de Veículos/Combo (20/10): o acesso a veículos acaba agora.
  if (suspender && daAcessoVeiculos(planoReferencia)) {
    try {
      const cli = await buscarCliente({ gatewayCustomerId, email, gateway });
      await revogarAcessoVeiculos({ userId: cli?.id, gateway, motivo: 'reembolso' });
    } catch (e) { falhas.push(`acesso veículos: ${e?.message || e}`); }
  }
  if (suspendeAcesso) {
    try { await processarVencido({ gatewayCustomerId, email, gateway }); } catch (e) { falhas.push(`suspensão: ${e?.message || e}`); }
  }
  let estorno = null;
  try { estorno = await estornarComissao({ gatewayPaymentId, gateway, motivo: 'reembolso' }); } catch (e) { falhas.push(`estorno de comissão: ${e?.message || e}`); }
  alertarErro({
    rota: `webhook/${gateway}/reembolso`,
    erro: `Reembolso processado — ${email || gatewayPaymentId} — R$ ${Number(valor || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. ${falhas.length ? `FALHOU (gateway vai reentregar): ${falhas.join(' | ')}` : 'Comissão de rede estornada'}${suspendeAcesso ? '; acesso suspenso' : (servico ? ' (serviço avulso — assinatura mantida)' : ' (reembolso parcial — acesso mantido)')}.`,
    extra: { gatewayPaymentId, falhas },
  });
  if (falhas.length) throw new Error(`reembolso incompleto — ${falhas.join(' | ')}`);
  return { ok: true, reembolso: true, suspenso: suspendeAcesso, servico, estorno };
}

async function setExpiracaoDocumentos(userId) {
  const expira = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
  // Só seta em docs que ainda não têm expira_em (não sobrescreve prazo já existente).
  // O update é idempotente — em caso de throw, a reentrega do webhook refaz sem efeito duplo.
  const { error } = await supabase.from('usuario_docs')
    .update({ expira_em: expira })
    .eq('user_id', userId)
    .is('expira_em', null);
  if (error) throw new Error(error.message);
}

// ── PAGAMENTO RECUSADO ────────────────────────────────────────────────────────
export async function processarRecusado({ gatewayCustomerId, email, motivo, gateway, servico = false, planoReferencia = null }) {
  // Recusa da assinatura de VEÍCULOS registra o erro como serviço — nunca rebaixa o plano principal (20/10).
  if (ehTrilhaVeiculos(planoReferencia)) servico = true;
  const cliente = await buscarCliente({ gatewayCustomerId, email, gateway });
  if (cliente) {
    const ROLES_PAGANTES = ['top2', 'assessorado', 'clube', 'top2_anual', 'assessorado_anual', 'clube_anual'];
    const update = {
      pagamento_erro:      motivo || 'RECUSADO',
      pagamento_erro_data: new Date().toISOString(),
    };
    // SERVIÇO AVULSO NÃO É ASSINATURA (05/08): recarga de crédito, assessoria avulsa ou
    // PIX de anuidade ABANDONADO chegam aqui com metadata.tipo='servico'. O chamador já
    // marcava `contexto.servico`, mas esta função nem recebia o campo — então o assinante
    // EM DIA que desistia de um PIX avulso era rebaixado a 'explorador', ganhava
    // inadimplente_desde e tinha os documentos agendados para expurgo LGPD (90 dias).
    // O guard de `ehProdutoMp` no webhook cobria só PRODUTO; serviço passava reto.
    // Falha de cobrança avulsa registra o erro, mas NUNCA suspende o plano vigente.
    if (servico) {
      const { error } = await supabase.from('perfis').update(update).eq('id', cliente.id);
      if (error) throw new Error(error.message);
      return { ok: true, servico: true, suspensao_ignorada: true };
    }
    // Só suspende se ainda não está inadimplente (evita sobrescrever role_anterior já salvo).
    // 19/08: os três updates abaixo descartavam o erro — ver o comentário em processarVencido.
    // 18/09: `inadimplente_desde` só entra para quem tem FIDELIDADE (Clube) — mesma régua de
    // suspenderPlanoDireto. Antes, esta função marcava inadimplência para QUALQUER plano pago
    // (inclusive Investidor Pro sem fidelidade), o que travava a reativação automática do
    // reconciliar-assinaturas-cron (guarda `!perfil.inadimplente_desde`) mesmo quando o mandato
    // MP seguia autorizado e a cobrança seguinte podia passar sozinha.
    // GUARDAS DE RECORRÊNCIA (15/11, bug bounty de 07/11 — achado 3): as mesmas de suspenderPlanoDireto, que esta função
    // não tinha. (a) ANTI-FLIP: recusa de um plano MENOR que o papel atual não rebaixa (contratou a assessoria, o mandato
    // antigo do Pro é recusado → virava explorador). (b) ANUAL VIGENTE: quem pagou os 12 meses mantém o acesso até
    // plano_vencimento — a recusa da renovação/troca rebaixa no vencimento, não antes. O erro fica registrado nos dois.
    const naoRebaixa = guardaRebaixeRecorrencia(cliente, planoReferencia);
    if (naoRebaixa) {
      const { error } = await supabase.from('perfis').update(update).eq('id', cliente.id);
      if (error) throw new Error(error.message);
      return { ok: true, suspensao_ignorada: naoRebaixa };
    }
    if (mesesDeCompraVigentes(cliente)) {
      const { error } = await supabase.from('perfis').update({ ...update, plano_ciclo: 'cortesia' }).eq('id', cliente.id);
      if (error) throw new Error(error.message);
      return { ok: true, suspensao_ignorada: 'meses_de_compra_vigentes' };
    }
    if (ROLES_PAGANTES.includes(cliente.role) && !cliente.inadimplente_desde) {
      const temFidelidade = ROLES_COM_FIDELIDADE.includes(cliente.role);
      if (temFidelidade) update.inadimplente_desde = new Date().toISOString().slice(0, 10);
      update.role_anterior = cliente.role;
      update.role = 'explorador';
      const { error } = await supabase.from('perfis').update(update).eq('id', cliente.id);
      if (error) throw new Error(error.message);
      // LGPD Art. 16 — documentos pessoais retidos por 90 dias após cancelamento. Só para
      // quem tem fidelidade: recorrência sem fidelidade pode voltar sozinha na próxima
      // tentativa do gateway (suspenderPlanoDireto, caminho correto, nunca inicia este prazo).
      if (temFidelidade) await setExpiracaoDocumentos(cliente.id);
    } else {
      const { error } = await supabase.from('perfis').update(update).eq('id', cliente.id);
      if (error) throw new Error(error.message);
    }
  }
  return { ok: true };
}
