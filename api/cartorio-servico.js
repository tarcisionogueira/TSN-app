/**
 * /api/cartorio-servico — cobrança dos serviços de cartório pela ONR (11/12, dono). Núcleo em api/_cartorio-servicos.js.
 *
 * GET  ?arrematado_id=<uuid>  → { isento, precos{tipo:{honorario,custo_estimado,total_agora}}, servicos[] (com link das cobranças) }
 * POST { acao: 'abrir', arrematado_id, tipo, id_tipo_servico?, parametros? }
 *        matrícula: parametros = { id_cartorio, cartorio_nome, cidade, uf, matricula, finalidade? } (o cron pede na ONR quando pago)
 * POST { acao: 'custas', id, valor, boleto_url? }  → cobra as custas do cartório (valor do boleto) — quando o cron não leu
 * POST { acao: 'onr_pago', id }                    → o dono pagou o boleto da ONR: conclui
 * POST { acao: 'reenviar', id }                    → manda de novo a cobrança no WhatsApp
 * POST { acao: 'cancelar', id }
 * Leitura: equipe. Gravação: só admin (mexe em cobrança de cliente).
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { getUser } from './_auth.js';
import { sb, atualizar, preco, abrirServico, cobrarCustas, enviarWhats, cobrancaPaga, linkCobranca, TIPOS, MODELO_COBRANCA } from './_cartorio-servicos.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req, res) {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autenticado' });
  try {
    const [perfil] = (await sb('GET', `perfis?id=eq.${user.id}&select=role`)) || [];
    if (!['admin', 'analista', 'advogado', 'consultor'].includes(perfil?.role)) return res.status(403).json({ error: 'Apenas equipe' });
    const ehAdmin = perfil.role === 'admin';

    if (req.method === 'GET') {
      const arrId = String(req.query?.arrematado_id || '');
      if (!UUID.test(arrId)) return res.status(400).json({ error: 'arrematado_id obrigatório' });
      const tipos = Object.keys(TIPOS);
      const [precos, servicos, antigos] = await Promise.all([
        Promise.all(tipos.map((t) => preco(t, arrId))),
        sb('GET', `cartorio_servicos?arrematado_id=eq.${arrId}&order=criado_em.desc&limit=30`),
        // Catálogo de 07/10 (registro simples em parcelas): convive; quem tem um contratado não recebe outra cobrança de registro.
        sb('GET', `servicos_cartorio?arrematado_id=eq.${arrId}&status=neq.cancelado&select=id,servico_nome,status`),
      ]);
      const ids = [...new Set((servicos || []).flatMap((s) => [s.cobranca_id, s.cobranca_custas_id]).filter(Boolean))];
      const cobs = ids.length ? await sb('GET', `cobrancas_avulsas?id=in.(${ids.join(',')})&select=id,status,valor,pago_em`) : [];
      const cob = (id) => (cobs || []).find((c) => c.id === id) || null;
      return res.status(200).json({
        ok: true, pode_gravar: ehAdmin, isento: !!precos[0]?.isento, servicos_catalogo: antigos || [],
        precos: Object.fromEntries(tipos.map((t, i) => [t, precos[i]])),
        servicos: (servicos || []).map((s) => ({
          ...s, rotulo: TIPOS[s.tipo]?.rotulo || s.tipo,
          cobranca: s.cobranca_id ? { ...cob(s.cobranca_id), link: linkCobranca(s.cobranca_id) } : null,
          cobranca_custas: s.cobranca_custas_id ? { ...cob(s.cobranca_custas_id), link: linkCobranca(s.cobranca_custas_id) } : null,
        })),
      });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
    if (!ehAdmin) return res.status(403).json({ error: 'Só o administrador cobra serviço de cartório' });
    const b = req.body || {};

    if (b.acao === 'abrir') {
      const arrId = String(b.arrematado_id || '');
      if (!UUID.test(arrId)) return res.status(400).json({ error: 'arrematado_id obrigatório' });
      if (!TIPOS[b.tipo]) return res.status(400).json({ error: 'Tipo de serviço inválido' });
      let parametros = {};
      let idTipo = null;
      if (TIPOS[b.tipo].matricula) {
        const p = b.parametros || {};
        const matricula = String(p.matricula || '').trim();
        if (!Number(p.id_cartorio)) return res.status(400).json({ error: 'Escolha o cartório' });
        if (!/^[\w.\-/ ]{1,30}$/.test(matricula)) return res.status(400).json({ error: 'Número da matrícula inválido' });
        parametros = {
          id_cartorio: Number(p.id_cartorio), cartorio_nome: String(p.cartorio_nome || '').slice(0, 200), cidade: String(p.cidade || '').slice(0, 80),
          uf: String(p.uf || '').slice(0, 2).toUpperCase(), matricula, ...(b.tipo === 'inteiro_teor' ? { finalidade: Number(p.finalidade) || 2 } : {}),
        };
      } else {
        idTipo = Number(b.id_tipo_servico) || null;
        if (idTipo && ![1, 2, 4, 5, 6, 7, 14].includes(idTipo)) return res.status(400).json({ error: 'Operação inválida' });
      }
      if (b.tipo === 'registro') {
        const antigos = await sb('GET', `servicos_cartorio?arrematado_id=eq.${arrId}&status=neq.cancelado&select=id,servico_nome`);
        if ((antigos || []).length) return res.status(409).json({ error: `Este arremate já tem "${antigos[0].servico_nome}" contratado no catálogo de serviços: a cobrança do registro é por lá.` });
      }
      // Um serviço aberto do mesmo tipo por arremate: evita cobrar duas vezes o mesmo pedido.
      const abertos = await sb('GET', `cartorio_servicos?arrematado_id=eq.${arrId}&tipo=eq.${b.tipo}&status=in.(aguardando_pagamento,pago,aguardando_credito,liberado)&select=id`);
      if ((abertos || []).length) return res.status(409).json({ error: 'Já existe um serviço deste tipo aberto para este arremate. Cancele-o antes de abrir outro.' });
      const r = await abrirServico({ arrematadoId: arrId, tipo: b.tipo, idTipoServico: idTipo, parametros, criadoPor: user.id });
      return res.status(200).json({ ok: true, ...r });
    }

    const id = Number(b.id);
    if (!id) return res.status(400).json({ error: 'id obrigatório' });
    const [s] = (await sb('GET', `cartorio_servicos?id=eq.${id}`)) || [];
    if (!s) return res.status(404).json({ error: 'Serviço não encontrado' });

    if (b.acao === 'custas') {
      if (!['liberado', 'protocolado'].includes(s.status)) return res.status(409).json({ error: `As custas se cobram com o pedido protocolado (agora: ${s.status})` });
      const v = Number(String(b.valor ?? '').replace(/\./g, '').replace(',', '.'));
      if (!(v > 0) || v > 200000) return res.status(400).json({ error: 'Informe o valor do boleto do cartório' });
      const url = /^https:\/\//i.test(String(b.boleto_url || '')) ? String(b.boleto_url).slice(0, 1000) : s.boleto_url;
      return res.status(200).json({ ok: true, ...(await cobrarCustas(s, { valor: v, boletoUrl: url, criadoPor: user.id })) });
    }
    if (b.acao === 'onr_pago') {
      // Boleto pago direto ao cartório (17/12): o dono pode concluir já em 'custas_cobradas', ao conferir o pagamento.
      if (s.status !== 'custas_pagas' && !(s.status === 'custas_cobradas' && s.parametros?.custas_direto)) return res.status(409).json({ error: 'Só depois de o cliente pagar as custas (ou, no seu arremate, do boleto liberado)' });
      return res.status(200).json({ ok: true, servico: await atualizar(id, { status: 'concluido', onr_pago_em: new Date().toISOString() }) });
    }
    if (b.acao === 'reenviar') {
      const custas = s.status === 'custas_cobradas';
      if (custas && s.parametros?.custas_direto && s.boleto_url) {
        const w = await enviarWhats(s, { modelo: MODELO_COBRANCA, oQue: 'custas do cartório (boleto do próprio cartório, o pagamento vai direto para ele)', valor: s.custas_valor, link: s.boleto_url });
        return res.status(200).json({ ok: w.enviado, whatsapp: w, erro: w.enviado ? null : w.motivo });
      }
      const cobId = custas ? s.cobranca_custas_id : s.cobranca_id;
      if (!cobId || !['aguardando_pagamento', 'custas_cobradas'].includes(s.status)) return res.status(409).json({ error: 'Não há cobrança em aberto neste serviço' });
      const c = await cobrancaPaga(cobId);
      if (!c) return res.status(404).json({ error: 'Cobrança não encontrada' });
      if (c.paga) return res.status(409).json({ error: 'Esta cobrança já foi paga (a baixa entra na próxima rodada)' });
      const w = await enviarWhats(s, { modelo: MODELO_COBRANCA, oQue: custas ? 'custas do cartório' : TIPOS[s.tipo].rotulo.toLowerCase(), valor: c.valor, link: linkCobranca(cobId) });
      return res.status(200).json({ ok: w.enviado, whatsapp: w, erro: w.enviado ? null : w.motivo });
    }
    if (b.acao === 'cancelar') {
      if (!['aguardando_pagamento', 'liberado', 'custas_cobradas', 'erro'].includes(s.status)) return res.status(409).json({ error: `Não dá para cancelar neste ponto (${s.status})` });
      for (const cid of [s.cobranca_id, s.cobranca_custas_id]) {
        const c = await cobrancaPaga(cid);
        if (c?.paga) return res.status(409).json({ error: 'Há cobrança já paga neste serviço: devolva o valor antes de cancelar' });
      }
      return res.status(200).json({ ok: true, servico: await atualizar(id, { status: 'cancelado' }) });
    }
    return res.status(400).json({ error: 'acao desconhecida' });
  } catch (e) {
    console.error('[cartorio-servico]', e?.message || e);
    return res.status(500).json({ error: String(e?.message || e).slice(0, 300) });
  }
}
