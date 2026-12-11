/**
 * /api/cartorio-servicos-cron — o que anda sozinho na cobrança dos serviços de cartório (11/12, dono). A cada 10 min,
 * disparado pelo inter-cobrancas-cron (a Vercel limita a 100 crons):
 *  A) cobrança inicial PAGA → matrícula vira 'pago' / registro e averbação viram 'liberado'; WhatsApp "recebemos, mande
 *     o comprovante" ao cliente e aviso ao dono.
 *  B) matrícula 'pago' → faz o pedido na ONR (visualização ou certidão) e grava em onr_matriculas_leitura. A ONR fora do ar
 *     (o login da homologação já passou de 55 s) NÃO perde o pedido: fica 'pago' com o erro e tenta na próxima rodada;
 *     depois de 24 h vira 'erro' e o dono é avisado.
 *  C) 'protocolado' → consulta o pedido na ONR a cada 6 h; quando o cartório anexa o boleto (VLRegistro / Boletos),
 *     cobra as custas pelo valor exato. Boleto sem valor legível: avisa o dono para informar o valor na tela.
 *  D) custas PAGAS pelo cliente → 'custas_pagas' e aviso ao dono para pagar o boleto da ONR (o sistema não paga).
 *  E) lembrete de cobrança em aberto: a cada 2 dias, até 3 lembretes.
 * `?seco=1` mostra o que faria sem gravar, cobrar, pedir nem enviar.
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { isCronAuthorized } from './_auth.js';
import { configOnr, faltaOnr, visualizarMatricula, solicitarCertidaoMatricula, pedidoEprotocolo, lista } from './_onr-ws.js';
import { sb, atualizar, cobrarCustas, enviarWhats, cobrancaPaga, avisarDono, valorOnr, linkCobranca, TIPOS, MODELO_RECEBIDO, MODELO_LEMBRETE } from './_cartorio-servicos.js';
import { brl } from './_wa-parcelas.js';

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
    const servicos = (await sb('GET', 'cartorio_servicos?status=in.(aguardando_pagamento,pago,protocolado,custas_cobradas)&order=criado_em.asc&limit=60')) || [];
    const cfg = configOnr();
    const onrOk = faltaOnr(cfg).length === 0;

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
        if (s.status === 'pago' && TIPOS[s.tipo].matricula) {
          if (!onrOk) { falha(s, 'pedido_onr', new Error('ONR não configurado')); continue; }
          log.pedidos_onr++;
          if (seco) continue;
          try {
            const { linha, valor } = await pedirMatricula(s, cfg);
            await atualizar(s.id, { status: 'concluido', onr_matricula_id: linha?.id || null, custo_real: valor, erro: null });
            const dif = valor != null && !s.isento ? Number(s.custo_estimado) - valor : null;
            await avisarDono({ title: `${TIPOS[s.tipo].rotulo} pedida na ONR`, body: `Matrícula ${s.parametros?.matricula}: custo ${valor != null ? brl(valor) : 'não informado'}${dif != null && Math.abs(dif) >= 0.01 ? ` (estimado ${brl(s.custo_estimado)}; diferença ${brl(dif)} ${dif > 0 ? 'a favor do cliente' : 'a nosso cargo'})` : ''}.` });
          } catch (e) {
            const desistir = horasDesde(s.pago_em) > 24;
            await atualizar(s.id, { erro: String(e?.message || e).slice(0, 300), ...(desistir ? { status: 'erro' } : {}) });
            if (desistir) await avisarDono({ title: 'Pedido de matrícula travado na ONR', body: `Serviço #${s.id} pago há mais de 24 h e a ONR recusou/não respondeu: ${String(e?.message || e).slice(0, 90)}` });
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
    return res.status(200).json({ ok: log.erros.length === 0, ...log });
  } catch (e) {
    console.error('[cartorio-cron]', e?.message || e);
    return res.status(500).json({ ok: false, erro: String(e?.message || e).slice(0, 300), ...log });
  }
}
