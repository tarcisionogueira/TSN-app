/**
 * /api/cartorio-servicos-cron — o que anda sozinho na cobrança dos serviços de cartório (11/12, dono). De hora em hora (22/12; antes a cada 10 min),
 * disparado pelo inter-cobrancas-cron (a Vercel limita a 100 crons):
 *  A) cobrança inicial PAGA → matrícula vira 'pago' / registro e averbação viram 'liberado'; WhatsApp "recebemos, mande
 *     o comprovante" ao cliente e aviso ao dono.
 *  B) matrícula 'pago' → faz o pedido na ONR (visualização ou certidão) e grava em onr_matriculas_leitura.
 *     CRÉDITO SOB DEMANDA (17/12, dono): o saldo do convênio fica perto de zero de propósito. Antes de pedir, lê o saldo;
 *     se não cobre o custo estimado (ou a ONR recusa por saldo, código 53), o serviço vira 'aguardando_credito', o
 *     cron gera pela API o boleto de crédito do valor que falta (18/12) e manda ao dono o link; sem boleto, UM aviso manual. Sem prazo para virar erro: a cada rodada relê o saldo e pede quando cobrir.
 *     A ONR fora do ar
 *     (o login da homologação já passou de 55 s) NÃO perde o pedido: fica 'pago' com o erro e tenta na próxima rodada;
 *     depois de 24 h vira 'erro' e o dono é avisado.
 *  C) 'protocolado' → consulta o pedido na ONR a cada 6 h; quando o cartório anexa o boleto (VLRegistro / Boletos),
 *     cobra as custas pelo valor exato. Boleto sem valor legível: avisa o dono para informar o valor na tela.
 *  D) custas PAGAS pelo cliente → 'custas_pagas' e aviso ao dono para pagar o boleto da ONR (o sistema não paga).
 *  E) lembrete de cobrança em aberto: a cada 2 dias, até 3 lembretes.
 *  F) envio ao jurídico AGENDADO (12/12): matrícula entregue (visualização: link; inteiro teor: PDF no acervo, consultado
 *     a cada 2 h) → dispara /api/enviar-email-caso com o agendamento. Matrícula que não sai (cancelada, erro, devolvida)
 *     encerra o agendamento com o motivo e avisa o dono — a pasta não fica esperando para sempre.
 * `?seco=1` mostra o que faria sem gravar, cobrar, pedir nem enviar.
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { isCronAuthorized } from './_auth.js';
import { configOnr, faltaOnr, saldoCreditos, comprarCreditosBoleto, visualizarMatricula, solicitarCertidaoMatricula, pedidoEprotocolo, lista } from './_onr-ws.js';
import { sb, atualizar, cobrarCustas, enviarWhats, cobrancaPaga, avisarDono, valorOnr, linkCobranca, TIPOS, MODELO_RECEBIDO, MODELO_LEMBRETE, enviarBoletoCredito, avisarMatriculaLiberada, custoOnr } from './_cartorio-servicos.js';
import { brl } from './_wa-parcelas.js';
import { verificarEArquivar, arquivarVisualizacao, arquivarDocsRegistro } from './_onr-matricula-auto.js';
import { compararMatricula } from './_comparar-matricula.js';

const BASE_ENVIO = (process.env.APP_BASE_URL || 'https://www.bidprobrasil.com.br').replace('://bidprobrasil', '://www.bidprobrasil');
const dataBR = (t) => new Date(t).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// 22/12 (dono): matrícula nova na pasta do imóvel → o comparativo com a matrícula que o relatório documental leu sai
// sozinho, nos relatórios documentais mais recentes do imóvel (até 2 por rodada: cada um é uma leitura de IA). Nunca lança.
async function compararNosRelatorios(imovelId, log) {
  if (!imovelId) return;
  try {
    const docs = (await sb('GET', `analises_documental?imovel_id=eq.${imovelId}&status=eq.concluida&select=user_id&order=updated_at.desc&limit=2`)) || [];
    for (const d of docs) {
      const r = await compararMatricula({ imovelId, userId: d.user_id });
      log.comparativos = (log.comparativos || 0) + (r.ok && !r.jaFeito ? 1 : 0);
      if (!r.ok) log.erros.push({ id: `imovel ${imovelId}`, etapa: 'comparativo da matrícula', erro: String(r.erro).slice(0, 200) });
    }
  } catch (e) {
    console.warn(`[cartorio-cron] comparativo da matrícula, imóvel ${imovelId}:`, e?.message || e);
    log.erros.push({ id: `imovel ${imovelId}`, etapa: 'comparativo da matrícula', erro: String(e?.message || e).slice(0, 200) });
  }
}

async function encerrarAgendado(ag, status, campos = {}) {
  const r = await sb('PATCH', `juridico_envios_agendados?id=eq.${ag.id}`, { status, atualizado_em: new Date().toISOString(), ...campos }, 'return=representation');
  if (!r?.length) throw new Error(`agendamento ${ag.id} não foi atualizado`);
  return r[0];
}

/** F) Um agendamento: a matrícula já está aí? Então envia. Devolve o que fez (para o log). */
async function processarAgendado(ag, seco) {
  const [s] = ag.cartorio_servico_id ? (await sb('GET', `cartorio_servicos?id=eq.${ag.cartorio_servico_id}&select=id,status,erro,onr_matricula_id,parametros`)) || [] : [];
  if (!s) { if (!seco) await encerrarAgendado(ag, 'erro', { erro: 'serviço de cartório do agendamento sumiu' }); return 'sem_servico'; }
  if (['cancelado', 'erro'].includes(s.status)) {
    if (seco) return 'matricula_falhou';
    await encerrarAgendado(ag, 'erro', { erro: `a matrícula não saiu (${s.status}${s.erro ? `: ${s.erro}` : ''})` });
    await avisarDono({ title: 'Envio ao jurídico parado', body: `A matrícula do envio agendado não saiu (${s.status}). A pasta NÃO foi enviada: envie sem a matrícula ou agende de novo.` });
    return 'matricula_falhou';
  }
  if (s.status !== 'concluido' || !s.onr_matricula_id) return 'esperando';
  const [m] = (await sb('GET', `onr_matriculas_leitura?id=eq.${s.onr_matricula_id}&select=id,modalidade,id_pedido,imovel_id,arrematado_id,matricula,anexo_id,url,status,atualizado_em,criado_em,cartorio_nome`)) || [];
  if (!m) return 'esperando';
  let nota;
  if (m.modalidade === 'inteiro_teor') {
    if (!m.anexo_id) {
      if (horasDesde(m.atualizado_em || m.criado_em) < 2 || seco) return 'esperando_certidao';
      const v = await verificarEArquivar(m, {});
      if (v.devolvido) {
        await encerrarAgendado(ag, 'erro', { erro: `o cartório devolveu a certidão: ${v.motivo || 'sem motivo'}` });
        await avisarDono({ title: 'Certidão devolvida pelo cartório', body: `Matrícula ${m.matricula}: ${String(v.motivo || 'sem motivo').slice(0, 90)}. A pasta ao jurídico NÃO foi enviada.` });
        return 'devolvida';
      }
      if (!v.anexoId) return 'esperando_certidao';
    }
    nota = `A certidão de inteiro teor da matrícula ${m.matricula}, emitida hoje pelo cartório via ONR, segue anexada como "Matrícula"; a matrícula disponibilizada pelo leiloeiro segue junto, para comparação.`;
  } else {
    if (!m.url) return 'esperando';
    nota = `Matrícula ${m.matricula} atualizada (visualização pela ONR${m.cartorio_nome ? `, ${m.cartorio_nome}` : ''}, gerada em ${dataBR(m.criado_em)}): ${m.url}\nO link vale 24 horas a partir da primeira abertura. A matrícula disponibilizada pelo leiloeiro segue anexada.`;
  }
  if (seco) return 'enviaria';
  // Trava: só um processo envia (status 'enviando' gravado com filtro no anterior).
  const pego = await sb('PATCH', `juridico_envios_agendados?id=eq.${ag.id}&status=eq.aguardando_matricula`, { status: 'enviando', tentativas: (ag.tentativas || 0) + 1, atualizado_em: new Date().toISOString() }, 'return=representation');
  if (!pego?.length) return 'ja_em_envio';
  let r, j;
  try {
    r = await fetch(`${BASE_ENVIO}/api/enviar-email-caso`, {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.CRON_SECRET}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ agendado_id: ag.id, nota_matricula: nota }), signal: AbortSignal.timeout(90000),
    });
    j = await r.json().catch(() => ({}));
  } catch (e) { r = null; j = { error: String(e?.message || e) }; }
  if (r?.ok && j?.ok) {
    await encerrarAgendado(ag, 'enviado', { enviado_em: new Date().toISOString(), resultado: { destinatario: j.destinatario, anexos: j.anexos, aviso: j.aviso || null }, erro: null });
    await avisarDono({ title: 'Pasta enviada ao jurídico', body: `Com a matrícula ${m.matricula} atualizada, para ${j.destinatario} (${j.anexos} anexos).${j.aviso ? ` Atenção: ${String(j.aviso).slice(0, 80)}` : ''}` });
    return 'enviado';
  }
  const motivo = String(j?.error || `HTTP ${r?.status}`).slice(0, 300);
  const desiste = (ag.tentativas || 0) + 1 >= 3;
  await encerrarAgendado(ag, desiste ? 'erro' : 'aguardando_matricula', { erro: motivo });
  if (desiste) await avisarDono({ title: 'Envio ao jurídico falhou', body: `3 tentativas sem sucesso: ${motivo.slice(0, 100)}. Envie pela tela do lote.` });
  throw new Error(`envio agendado ${ag.id}: ${motivo}`);
}

const H = 3600e3;
const horasDesde = (t) => (t ? (Date.now() - new Date(t).getTime()) / H : Infinity);

async function pedirMatricula(s, cfg) {
  const p = s.parametros || {};
  const requerente = { nome: 'NOGUEIRA EMPREENDIMENTOS LTDA', email: cfg.email, cpf: cfg.cpf };
  const r = s.tipo === 'inteiro_teor'
    ? await solicitarCertidaoMatricula({ idCartorio: p.id_cartorio, matricula: p.matricula, requerente, finalidade: p.finalidade || 2 }, {})
    : await visualizarMatricula({ idCartorio: p.id_cartorio, matricula: p.matricula, requerente }, {});
  const valor = valorOnr(r.ValorTotal);
  const [linha] = (await sb('POST', 'onr_matriculas_leitura', {
    modalidade: s.tipo === 'inteiro_teor' ? 'inteiro_teor' : 'visualizacao',
    imovel_id: s.imovel_id, arrematado_id: s.arrematado_id, id_cartorio: p.id_cartorio, cartorio_nome: p.cartorio_nome || null,
    cidade: p.cidade || null, uf: p.uf || null, matricula: p.matricula,
    id_pedido: Number(r.IDPedidoArisp) || null, protocolo: r.Protocolo || null, valor_total: valor,
    ...(s.tipo === 'inteiro_teor'
      ? { status: r.Status || null, prazo_entrega: r.PrazoEntrega ? new Date(r.PrazoEntrega).toISOString() : null, finalidade: p.finalidade || 2 }
      : { url: r.URLVisualizacao || null, validade_ate: new Date(Date.now() + 24 * H).toISOString() }),
    ambiente: cfg.base, pedido_por: s.criado_por,
  }, 'return=representation')) || [];
  return { linha, valor };
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: 'Não autorizado' });
  const seco = String(req.query?.seco || '') === '1';
  const log = { seco, pagos: 0, pedidos_onr: 0, custas_cobradas: 0, custas_pagas: 0, lembretes: 0, erros: [] };
  const falha = (s, etapa, e) => { log.erros.push({ id: s.id, etapa, erro: String(e?.message || e).slice(0, 200) }); console.warn(`[cartorio-cron] ${etapa} #${s.id}:`, e?.message || e); };
  try {
    const servicos = (await sb('GET', 'cartorio_servicos?status=in.(aguardando_pagamento,pago,aguardando_credito,protocolado,custas_cobradas)&order=criado_em.asc&limit=60')) || [];
    const cfg = configOnr();
    const onrOk = faltaOnr(cfg).length === 0;
    // Saldo do convênio: lido UMA vez por rodada e abatido a cada pedido feito. Ilegível = null → segue o fluxo antigo
    // (tenta o pedido; se faltar saldo, a própria ONR recusa com 53 e cai no 'aguardando_credito' abaixo).
    let saldo; // undefined = ainda não lido
    const lerSaldo = async () => {
      if (saldo !== undefined) return saldo;
      try { const v = Number(await saldoCreditos({})); saldo = Number.isFinite(v) ? v : null; }
      catch (e) { saldo = null; console.warn('[cartorio-cron] saldo da ONR ilegível:', e?.message || e); }
      return saldo;
    };
    // CRÉDITO SOB DEMANDA COM BOLETO (18/12, dono): faltou saldo → gera pela API UM boleto de crédito no valor que
    // falta para ESTE pedido (Creditos.ComprarCreditosBoleto) e manda ao dono o link e a linha digitável. O dono paga;
    // quando o crédito compensar, a rodada seguinte lê o saldo e faz o pedido sozinha. Um boleto por serviço, gerado
    // uma vez só (fica em parametros.credito_boleto). Se a ONR recusar ou o WSDL não bater, cai no aviso manual de
    // antes — o pedido nunca se perde, só deixa de ter o boleto pronto.
    let reservado = 0; // crédito já "prometido" a serviços anteriores nesta rodada (o saldo é um só)
    const aguardarCredito = async (s, falta, motivo) => {
      const msg = `aguardando crédito na ONR: ${motivo}`.slice(0, 300);
      const jaAvisado = s.status === 'aguardando_credito';
      const par = s.parametros || {};
      if (par.credito_boleto || par.credito_boleto_erro) {
        const novo = await atualizar(s.id, { status: 'aguardando_credito', erro: msg });
        // 22/12 (dono): boleto gerado antes do e-mail existir (ou e-mail que falhou) → manda UMA vez por aqui.
        if (par.credito_boleto && !par.credito_boleto.email) {
          const em = await enviarBoletoCredito(novo).catch((e) => ({ ok: false, erro: String(e?.message || e) }));
          if (!em?.ok) console.warn(`[cartorio-cron] e-mail do boleto #${s.id}:`, em?.erro);
        }
        return;
      }
      const valor = Math.max(Math.round(Number(falta || 0) * 100) / 100, 1);
      let boleto = null; let erroBoleto = null;
      try { boleto = await comprarCreditosBoleto(valor, {}); }
      catch (e) { erroBoleto = String(e?.message || e).slice(0, 300); console.warn(`[cartorio-cron] boleto de crédito #${s.id}:`, erroBoleto); }
      const parametros = { ...par, ...(boleto ? { credito_boleto: { ...boleto, gerado_em: new Date().toISOString() } } : { credito_boleto_erro: erroBoleto }) };
      await atualizar(s.id, { status: 'aguardando_credito', erro: msg, parametros });
      if (boleto) {
        log.boletos_credito = (log.boletos_credito || 0) + 1;
        const [atual] = (await sb('GET', `cartorio_servicos?id=eq.${s.id}&select=*`)) || [];
        const em = atual ? await enviarBoletoCredito(atual).catch((e) => ({ ok: false, erro: String(e?.message || e) })) : { ok: false, erro: 'serviço ilegível' };
        if (!em?.ok) console.warn(`[cartorio-cron] e-mail do boleto #${s.id}:`, em?.erro);
        await avisarDono({
          title: `Boleto de crédito ONR: ${brl(boleto.valor)}`,
          body: `Cliente pagou: ${TIPOS[s.tipo].rotulo} (matrícula ${par.matricula || '?'}). Pague o boleto de ${brl(boleto.valor)}${boleto.linha ? ` (linha: ${boleto.linha})` : ''}. O pedido sai sozinho quando o crédito compensar.`,
          ...(boleto.url ? { url: boleto.url } : {}),
        });
      } else if (!jaAvisado) {
        await avisarDono({ title: 'Compre crédito na ONR', body: `Cliente pagou: ${TIPOS[s.tipo].rotulo} (matrícula ${par.matricula || '?'}). O boleto automático falhou (${String(erroBoleto).slice(0, 80)}). Compre ${brl(valor)} no ri digital (Acesso Conveniado → Extrato e Compra de Créditos). O pedido sai sozinho quando o saldo entrar.` });
      }
    };

    for (const s of servicos) {
      try {
        // A) cobrança inicial paga
        if (s.status === 'aguardando_pagamento') {
          const c = await cobrancaPaga(s.cobranca_id);
          if (c?.paga) {
            log.pagos++;
            if (seco) continue;
            const novo = await atualizar(s.id, { status: TIPOS[s.tipo].matricula ? 'pago' : 'liberado', pago_em: c.pagoEm || new Date().toISOString(), wa_envios: 0 });
            await enviarWhats(novo, { modelo: MODELO_RECEBIDO, oQue: TIPOS[s.tipo].rotulo.toLowerCase() });
            await avisarDono({ title: 'Cliente pagou serviço de cartório', body: `${TIPOS[s.tipo].rotulo}: ${brl(c.valor)}.${TIPOS[s.tipo].matricula ? ' O pedido à ONR sai sozinho.' : ' Pode protocolar na aba Registro.'}` });
            continue;
          }
          // E) lembrete
          if (horasDesde(s.wa_ultimo_em || s.criado_em) >= 48 && (s.wa_envios || 0) < 4 && c && !c.paga) {
            log.lembretes++;
            if (!seco) await enviarWhats(s, { modelo: MODELO_LEMBRETE, oQue: TIPOS[s.tipo].rotulo.toLowerCase(), valor: c.valor, link: linkCobranca(s.cobranca_id) });
          }
          continue;
        }
        // B) matrícula paga → pedido na ONR
        if ((s.status === 'pago' || s.status === 'aguardando_credito') && TIPOS[s.tipo].matricula) {
          if (!onrOk) { falha(s, 'pedido_onr', new Error('ONR não configurado')); continue; }
          // 22/12: preço REAL do cartório (último pago), quando já conhecido, vence a estimativa gravada na abertura.
          const real = await custoOnr(s.parametros?.id_cartorio, s.tipo);
          const precisa = Math.max(Number(s.custo_estimado) || 0, real || 0, 1);
          const sd = await lerSaldo();
          const livre = sd != null ? Math.max(0, sd - reservado) : null;
          if (livre != null && livre < precisa) {
            log.aguardando_credito = (log.aguardando_credito || 0) + 1;
            reservado += livre;
            if (!seco) await aguardarCredito(s, Math.round((precisa - livre) * 100) / 100, `saldo livre ${brl(livre)}, custo estimado ${brl(precisa)}`);
            continue;
          }
          log.pedidos_onr++;
          if (seco) continue;
          // TRAVA (12/12, varredura): o pedido à ONR COBRA. Sem trava, timeout depois de a ONR registrar (ou duas rodadas
          // juntas) pedia de novo a cada rodada por 24 h. Só um processo pega a linha (filtro status=pago); se a ONR
          // RESPONDEU recusando (ErroOnr com código, nada cobrado), volta a 'pago'; incerteza fica parada para conferir.
          const pego = await sb('PATCH', `cartorio_servicos?id=eq.${s.id}&status=eq.${s.status}`, { status: 'erro', erro: 'pedindo na ONR (em andamento)' }, 'return=representation');
          if (!pego?.length) continue;
          let pediu = null;
          try {
            pediu = await pedirMatricula(s, cfg);
          } catch (e) {
            // Saldo insuficiente (código 53 da ONR): não é falha, é o crédito sob demanda — espera sem prazo.
            // 22/12: a VisualizarMatricula_v2 recusa saldo com o código 2112 ("Erro! Saldo Insuficiente."), não o 53.
            // Sem isto o serviço ficava 'pago' tentando de hora em hora e, passadas 24 h, virava 'erro' como se travado.
            const semSaldo = Number(e?.codigo) === 53 || Number(e?.codigo) === 2112 || /saldo insuficiente/i.test(String(e?.message || ''));
            if (semSaldo) {
              // 22/12: o saldo lido COBRIA o que estimamos e a ONR recusou mesmo assim → o preço do cartório é maior
              // que a estimativa (era R$ 35 contra R$ 39,58 em Feira de Santana). Sem isto o pedido ficava recusado de
              // hora em hora, em silêncio. Avisa UMA vez: o preço aparece no painel do ri digital antes de confirmar.
              const estimativaBaixa = sd != null && sd >= precisa && !s.parametros?.aviso_preco_acima;
              saldo = 0; await aguardarCredito(s, precisa, String(e?.message || e));
              if (estimativaBaixa) {
                await avisarDono({ title: 'Preço da ONR acima da estimativa', body: `Serviço #${s.id} (matrícula ${s.parametros?.matricula || '?'}${s.parametros?.cartorio_nome ? `, ${s.parametros.cartorio_nome}` : ''}): o saldo de ${brl(sd)} cobria a estimativa de ${brl(precisa)} e a ONR recusou por saldo. Veja o preço no painel do ri digital e compre a diferença; o pedido sai sozinho quando o saldo cobrir.` });
                const [atual] = (await sb('GET', `cartorio_servicos?id=eq.${s.id}&select=parametros`)) || [];
                await atualizar(s.id, { parametros: { ...(atual?.parametros || s.parametros || {}), aviso_preco_acima: new Date().toISOString() } })
                  .catch((e2) => console.warn(`[cartorio-cron] marca do aviso de preço #${s.id} não gravou:`, e2?.message || e2));
              }
              continue;
            }
            const recusaClara = !!e?.codigo || /n[ãa]o configurado|DataTitulo obrigat/i.test(String(e?.message || ''));
            const desistir = horasDesde(s.pago_em) > 24;
            await atualizar(s.id, recusaClara && !desistir
              ? { status: 'pago', erro: String(e?.message || e).slice(0, 300) }
              : { status: 'erro', erro: `${recusaClara ? '' : 'CONFERIR NA ONR antes de repetir (pode ter sido cobrado): '}${String(e?.message || e)}`.slice(0, 300) });
            if (!recusaClara || desistir) await avisarDono({ title: recusaClara ? 'Pedido de matrícula travado na ONR' : 'Pedido à ONR sem confirmação', body: `Serviço #${s.id}: ${String(e?.message || e).slice(0, 90)}. ${recusaClara ? 'Pago há mais de 24 h.' : 'Confira no painel da ONR se o pedido entrou antes de pedir de novo.'}` });
            throw e;
          }
          try {
            const { linha, valor } = pediu;
            if (saldo != null) saldo = Math.max(0, saldo - (Number(valor) || precisa));
            const concl = await atualizar(s.id, { status: 'concluido', onr_matricula_id: linha?.id || null, custo_real: valor, erro: null });
            // 22/12 (dono): a visualização entra nos documentos do lote (caixa "Documentos do leiloeiro"). Nunca lança.
            if (s.tipo !== 'inteiro_teor') {
              const arq = await arquivarVisualizacao(linha, { userId: s.criado_por });
              if (!arq.anexoId) log.erros.push({ id: s.id, etapa: 'documentos do lote', erro: arq.aviso });
              else if (arq.copia) await compararNosRelatorios(arq.imovelId, log);
            }
            // 22/12 (dono): "ele faz a comunicação e liberação" — a pessoa vinculada recebe a matrícula pelo mesmo fio.
            const em = await avisarMatriculaLiberada(concl, linha).catch((e) => ({ ok: false, erro: String(e?.message || e) }));
            await atualizar(s.id, { parametros: { ...(concl.parametros || {}), liberacao_email: em } }).catch((e) => console.warn('[cartorio-cron] desfecho do e-mail de liberação não gravou:', e?.message || e));
            if (!em?.ok) await avisarDono({ title: 'Matrícula pedida, e-mail não saiu', body: `Serviço #${s.id}: ${String(em?.erro || '').slice(0, 90)}. Mande o link à pessoa pela tela.` });
            const dif = valor != null && !s.isento ? Number(s.custo_estimado) - valor : null;
            await avisarDono({ title: `${TIPOS[s.tipo].rotulo} pedida na ONR`, body: `Matrícula ${s.parametros?.matricula}: custo ${valor != null ? brl(valor) : 'não informado'}${dif != null && Math.abs(dif) >= 0.01 ? ` (estimado ${brl(s.custo_estimado)}; diferença ${brl(dif)} ${dif > 0 ? 'a favor do cliente' : 'a nosso cargo'})` : ''}.` });
          } catch (e) {
            // A ONR JÁ registrou (e cobrou): falhou só a gravação do nosso lado. Nunca volta a 'pago'.
            await atualizar(s.id, { status: 'erro', erro: `ONR pediu (protocolo ${pediu?.linha?.protocolo || '?'}), mas a gravação falhou: ${String(e?.message || e)}`.slice(0, 300) }).catch(() => {});
            await avisarDono({ title: 'Matrícula pedida, registro incompleto', body: `Serviço #${s.id}: a ONR aceitou o pedido, mas não gravamos a conclusão. Não peça de novo; confira a tela.` });
            throw e;
          }
          continue;
        }
        // C) protocolado → boleto do cartório?
        if (s.status === 'protocolado') {
          if (!onrOk || horasDesde(s.atualizado_em) < 6) continue;
          const [p] = s.onr_protocolo_id ? (await sb('GET', `onr_protocolos?id=eq.${s.onr_protocolo_id}&select=id,id_pedido`)) || [] : [];
          if (!p?.id_pedido) continue;
          const r = await pedidoEprotocolo(p.id_pedido, {});
          // 22/12 (dono): PDF que vier no acompanhamento (matrícula registrada, certidão) entra na pasta do imóvel.
          if (!seco) {
            const [proto] = (await sb('GET', `onr_protocolos?id=eq.${p.id}&select=id,imovel_id,arrematado_id,matricula`)) || [];
            const arq = await arquivarDocsRegistro(proto, r, { userId: s.criado_por });
            if (arq.arquivados) await compararNosRelatorios(proto?.imovel_id, log);
          }
          const boletos = lista(r?.Boletos, Object.keys(r?.Boletos || {})[0]);
          const url = boletos.map((x) => x?.URLBoleto).find((u) => /^https?:\/\//i.test(String(u || ''))) || null;
          const v = valorOnr(r?.VLRegistro);
          if (!seco) await sb('PATCH', `onr_protocolos?id=eq.${p.id}`, { atualizado_em: new Date().toISOString() }, 'return=minimal');
          if (!url && !v) { if (!seco) await atualizar(s.id, {}); continue; }
          if (!v) {
            if (!seco && !s.boleto_url) {
              await atualizar(s.id, { boleto_url: url });
              await avisarDono({ title: 'Boleto do cartório sem valor', body: `O cartório anexou o boleto do serviço #${s.id}, mas a ONR não informou o valor. Informe o valor na aba Registro para cobrar o cliente.` });
            }
            continue;
          }
          log.custas_cobradas++;
          if (!seco) await cobrarCustas(s, { valor: v, boletoUrl: url });
          continue;
        }
        // D) custas pagas pelo cliente
        if (s.status === 'custas_cobradas' && s.parametros?.custas_direto) {
          // Boleto do cartório pago DIRETO pelo cliente: a prova é o comprovante que ele manda no WhatsApp (arquivado em
          // `comprovantes`). Chegou comprovante novo → 'custas_pagas' e o dono confere e conclui; senão, lembrete.
          if ((s.comprovantes || []).length > (Number(s.parametros.comprovantes_antes) || 0)) {
            log.custas_pagas++;
            if (seco) continue;
            await atualizar(s.id, { status: 'custas_pagas', custas_pagas_em: new Date().toISOString(), wa_envios: 0 });
            await avisarDono({ title: 'Cliente mandou o comprovante do cartório', body: `Serviço #${s.id}: confira o comprovante do boleto de ${brl(s.custas_valor)} e conclua na aba Registro.` });
          } else if (horasDesde(s.wa_ultimo_em) >= 48 && (s.wa_envios || 0) < 4 && s.boleto_url) {
            log.lembretes++;
            if (!seco) await enviarWhats(s, { modelo: MODELO_LEMBRETE, oQue: 'custas do cartório (boleto do próprio cartório)', valor: s.custas_valor, link: s.boleto_url });
          }
          continue;
        }
        if (s.status === 'custas_cobradas') {
          const c = await cobrancaPaga(s.cobranca_custas_id);
          if (c?.paga) {
            log.custas_pagas++;
            if (seco) continue;
            const novo = await atualizar(s.id, { status: 'custas_pagas', custas_pagas_em: c.pagoEm || new Date().toISOString(), wa_envios: 0 });
            await enviarWhats(novo, { modelo: MODELO_RECEBIDO, oQue: 'custas do cartório' });
            await avisarDono({ title: 'Pague o boleto do cartório', body: `O cliente pagou ${brl(c.valor)} de custas (serviço #${s.id}). Pague o boleto na ONR e marque como pago na aba Registro.` });
          } else if (horasDesde(s.wa_ultimo_em) >= 48 && (s.wa_envios || 0) < 4 && c) {
            log.lembretes++;
            if (!seco) await enviarWhats(s, { modelo: MODELO_LEMBRETE, oQue: 'custas do cartório', valor: c.valor, link: linkCobranca(s.cobranca_custas_id) });
          }
        }
      } catch (e) { falha(s, s.status, e); }
    }
    // E) 22/12 (dono): certidão de inteiro teor pedida que ainda não entrou na pasta do imóvel. Antes só o envio agendado
    // ao jurídico (F) e o botão "Verificar" da tela buscavam o PDF; a certidão pedida por serviço avulso ficava na ONR.
    if (onrOk && !seco) {
      const pend = (await sb('GET', `onr_matriculas_leitura?modalidade=eq.inteiro_teor&anexo_id=is.null&criado_em=gt.${new Date(Date.now() - 30 * 864e5).toISOString()}&atualizado_em=lt.${new Date(Date.now() - 2 * 36e5).toISOString()}&select=id,modalidade,id_pedido,imovel_id,arrematado_id,matricula,anexo_id,status&order=atualizado_em.asc&limit=5`)) || [];
      for (const m of pend.filter((x) => x.id_pedido && !/devolvid/i.test(String(x.status || '')))) {
        try {
          const v = await verificarEArquivar(m, {});
          if (v.anexoId) { log.certidoes_arquivadas = (log.certidoes_arquivadas || 0) + 1; await compararNosRelatorios(v.imovelId || m.imovel_id, log); }
          if (v.devolvido) await avisarDono({ title: 'Certidão devolvida pelo cartório', body: `Matrícula ${m.matricula}: ${String(v.motivo || 'sem motivo').slice(0, 90)}.` });
        } catch (e) { falha({ id: `certidão ${m.id}` }, 'certidao_inteiro_teor', e); } // padrao-ok: falha() grava o motivo no log da rodada e no console
      }
    }
    // F) envios ao jurídico esperando matrícula (depois do B: a visualização pedida nesta rodada já sai agora)
    log.agendados = {};
    const ags = (await sb('GET', 'juridico_envios_agendados?status=eq.aguardando_matricula&order=criado_em.asc&limit=10&select=id,cartorio_servico_id,tentativas')) || [];
    for (const ag of ags) {
      try { const o = await processarAgendado(ag, seco); log.agendados[o] = (log.agendados[o] || 0) + 1; }
      catch (e) { falha({ id: `agendado ${ag.id}` }, 'envio_juridico', e); } // padrao-ok: falha() grava o motivo no log da rodada e no console
    }
    return res.status(200).json({ ok: log.erros.length === 0, ...log });
  } catch (e) {
    console.error('[cartorio-cron]', e?.message || e);
    return res.status(500).json({ ok: false, erro: String(e?.message || e).slice(0, 300), ...log });
  }
}
