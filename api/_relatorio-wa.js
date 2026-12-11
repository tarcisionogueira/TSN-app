/**
 * Relatório pedido e entregue pelo WhatsApp — fase 2 do "BidPro assessor pelo WhatsApp" (12/12, dono).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * O cliente (perfil ligado ao telefone) pede "o relatório" de um imóvel na conversa. O imóvel vem do link que ele
 * mandou (…/imovel/<id>), senão do último imóvel citado na conversa nas 24 h, senão da última indicação da equipe.
 * O pedido entra na MESMA fila do relatório sem clique (relatorio_pedidos → api/relatorio-fila-cron.js), com a cota do
 * plano consumida AQUI (o cron não cobra) e estornada se a geração falhar de vez. Pronto, o cron devolve o resumo
 * (valor de mercado, aluguel, desconto, risco documental) e o link do relatório completo na conversa; fora da janela
 * de 24 h, pelo modelo aprovado `relatorio_pronto`.
 *
 * Determinístico, antes da IA: dinheiro (cota) não passa por interpretação de modelo de linguagem.
 */
import { lerLista, sb } from './_atendimento-canal.js';
import { enviarTextoWhatsapp } from './_whatsapp-envio.js';
import { enviarModeloParcela, imovelCurto, brl } from './_wa-parcelas.js';

const BASE = 'https://www.bidprobrasil.com.br';
export const RE_PEDE_RELATORIO = /\brelat[óo]rio|\ban[aá]lise\s+(d[oe]|dess[ea]|dest[ea])\b/i;
const RE_LOTE = /imovel\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const linkRelatorio = (id) => `${BASE}/#/analise?imovel=${id}`;

async function rpc(nome, corpo) {
  const r = await sb(`rpc/${nome}`, { method: 'POST', body: corpo });
  if (!r.ok) throw new Error(`${nome} HTTP ${r.status}`);
  return r.json().catch(() => null);
}

const RE_LOTE_G = new RegExp(RE_LOTE.source, 'gi');
const ORDINAL = [[/\b(1|primeiro|1º)\b/i, 0], [/\b(2|dois|segundo|2º)\b/i, 1], [/\b(3|tr[eê]s|terceiro|3º)\b/i, 2]];
/** "relatório do 2" depois da lista numerada da busca (fase 3): índice escolhido, ou null. */
const numeroPedido = (textos) => { const t = textos.join(' '); for (const [re, i] of ORDINAL) if (re.test(t)) return i; return null; };

/**
 * Qual imóvel: link na mensagem → última mensagem da conversa com link(s) nas 24 h (se tiver vários, o número pedido;
 * sem número, `{ ambiguo }`) → última indicação da equipe (7 dias).
 */
async function loteDoPedido({ tel, perfilId, textos }) {
  for (const t of [...textos].reverse()) { const m = RE_LOTE.exec(String(t || '')); if (m) return m[1]; }
  const desde = new Date(Date.now() - 24 * 3600e3).toISOString();
  const conversa = await lerLista(`wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&criado_em=gt.${encodeURIComponent(desde)}&texto=ilike.*imovel/*&select=texto&order=criado_em.desc&limit=10`);
  for (const c of conversa) {
    const ids = [...String(c.texto || '').matchAll(RE_LOTE_G)].map((m) => m[1]);
    if (!ids.length) continue;
    if (ids.length === 1) return ids[0];
    const n = numeroPedido(textos);
    return n != null && ids[n] ? ids[n] : { ambiguo: ids.length };
  }
  const [ind] = await lerLista(`oportunidades_selecionadas?cliente_id=eq.${perfilId}&status=in.(selecionada,aprovada)&selecionada_em=gt.${encodeURIComponent(new Date(Date.now() - 7 * 864e5).toISOString())}&select=imovel_id&order=selecionada_em.desc&limit=1`);
  return ind?.imovel_id || null;
}

export async function relatoriosProntos(userId, imovelId) {
  const [m, d] = await Promise.all([
    lerLista(`analises_mercado?user_id=eq.${userId}&imovel_id=eq.${imovelId}&status=eq.concluida&select=result&limit=1`),
    lerLista(`analises_documental?user_id=eq.${userId}&imovel_id=eq.${imovelId}&status=eq.concluida&select=result&limit=1`),
  ]);
  return { mercado: m[0]?.result || null, documental: d[0]?.result || null };
}

const ROTULO_RISCO = { verde: 'baixo (verde)', amarelo: 'moderado (amarelo)', vermelho: 'alto (vermelho)' };
/** O resumo que vai na conversa. Só número que o relatório tem; o que falta, não aparece. */
export function resumoRelatorio({ nome, lote, mercado, documental }) {
  const vm = Number(mercado?.valorMercado) || null;
  const aluguel = Number(mercado?.valorLocacao) || null;
  const lance = Number(lote?.valor_minimo) || null;
  const desconto = vm && lance && lance < vm ? Math.round((1 - lance / vm) * 100) : null;
  const linhas = [
    `${primeiroNome(nome) ? `${primeiroNome(nome)}, o` : 'O'} relatório de ${imovelCurto(lote)} ficou pronto.`,
    '',
    ...(vm ? [`• Valor de mercado estimado: ${brl(vm)}`] : []),
    ...(aluguel ? [`• Aluguel estimado: ${brl(aluguel)}/mês`] : []),
    ...(lance ? [`• Lance inicial: ${brl(lance)}${desconto ? ` (${desconto}% abaixo do mercado)` : ''}`] : []),
    ...(documental?.nivelRisco ? [`• Documentação: risco ${ROTULO_RISCO[documental.nivelRisco] || documental.nivelRisco}${documental.confianca ? `, confiança ${documental.confianca} na leitura` : ''}`] : []),
    '',
    `O relatório completo, com o parecer e os documentos lidos, está aqui: ${linkRelatorio(lote.id)}`,
    '',
    'Se gostar do imóvel, me diga aqui que a equipe leva para a análise jurídica com você.',
  ];
  return linhas.join('\n');
}

/**
 * Trata o pedido na conversa. true = respondeu (a IA não fala por cima); false = não é pedido de relatório que eu
 * consiga atender sozinho (sem imóvel identificado, por exemplo) e a IA segue.
 */
export async function pedirRelatorioWa({ perfil, tel, msgs, enviarTexto }) {
  const textos = msgs.map((m) => m.texto || '');
  if (!perfil?.id || !textos.some((t) => RE_PEDE_RELATORIO.test(t))) return false;
  const imovelId = await loteDoPedido({ tel, perfilId: perfil.id, textos });
  if (!imovelId) return false;
  if (imovelId.ambiguo) { await enviarTexto(`De qual dos ${imovelId.ambiguo} imóveis você quer o relatório? Responda, por exemplo, "relatório do 2".`); return true; }
  const [lote] = await lerLista(`imoveis_leilao?id=eq.${imovelId}&select=id,titulo,cidade,estado,valor_minimo,ativo&limit=1`);
  if (!lote) return false;

  const prontos = await relatoriosProntos(perfil.id, imovelId);
  if (prontos.mercado && prontos.documental) {
    await enviarTexto(resumoRelatorio({ nome: perfil.nome, lote, ...prontos }));
    return true;
  }
  const [andamento] = await lerLista(`relatorio_pedidos?para_user_id=eq.${perfil.id}&imovel_id=eq.${imovelId}&status=in.(pendente,processando)&select=id&limit=1`);
  if (andamento) { await enviarTexto(`Já estou gerando o relatório de ${imovelCurto(lote)}. Assim que ficar pronto, mando aqui.`); return true; }
  if (lote.ativo === false) { await enviarTexto(`${imovelCurto(lote)} não está mais em disputa, então não gero relatório novo para ele. Quer que eu procure imóveis parecidos?`); return true; }

  // Cota do plano, a mesma do clique no app. Consumida antes de pedir; estornada se a geração falhar de vez.
  const cota = {};
  const estornar = async () => {
    if (cota.mercado) await rpc('estornar_analise_por', { p_user_id: perfil.id, p_tipo: cota.mercado }).catch((e) => console.error('[relatorio-wa] estorno mercado:', e?.message || e));
    if (cota.documental) await rpc('estornar_documental_por', { p_user_id: perfil.id, p_tipo: cota.documental }).catch((e) => console.error('[relatorio-wa] estorno documental:', e?.message || e));
  };
  for (const [parte, fn] of [['mercado', 'consumir_analise_por'], ['documental', 'consumir_documental_por']]) {
    if (prontos[parte]) continue;
    const c = await rpc(fn, { p_user_id: perfil.id });
    if (!c || c.ok === false) {
      await estornar();
      await enviarTexto(`Seu plano não tem mais relatórios ${parte === 'mercado' ? 'mercadológicos' : 'documentais'} disponíveis neste mês. Dá para recarregar créditos ou mudar de plano por aqui: ${BASE}/#/planos`);
      return true;
    }
    if (c.tipo) cota[parte] = c.tipo;
  }
  const tipo = !prontos.mercado && !prontos.documental ? 'ambos' : !prontos.mercado ? 'mercado' : 'documental';
  const r = await sb('relatorio_pedidos', { method: 'POST', prefer: 'return=representation', body: {
    imovel_id: imovelId, tipo, para_user_id: perfil.id, pedido_por: 'whatsapp', wa_telefone: tel, cota,
  } });
  const [pedido] = r.ok ? await r.json() : [];
  if (!pedido) { await estornar(); throw new Error(`pedido de relatório não gravado (HTTP ${r.status})`); }
  await enviarTexto(`Pedido recebido! Vou gerar o relatório ${tipo === 'ambos' ? 'de mercado e o documental' : tipo === 'mercado' ? 'de mercado' : 'documental'} de ${imovelCurto(lote)}. Leva uns 15 minutos; mando o resultado aqui.`);
  return true;
}

/**
 * Triagem antes do analista (12/12, dono: "se não tiver viabilidade, já não ocupa uma pessoa"). Usa os relatórios DO
 * CLIENTE: desconto do lance sobre o valor de mercado ≥ 30% (mesma régua de imoveis_leilao.viavel) e documental não
 * vermelho. Sem o número para medir, NÃO declara inviável (`viavel: null`): quem decide então é uma pessoa.
 */
export const DESCONTO_MINIMO = 0.3;
export function avaliarViabilidade({ lote, mercado, documental }) {
  const vm = Number(mercado?.valorMercado) || null;
  const lance = Number(lote?.valor_minimo_ref ?? lote?.valor_minimo) || null;
  const desconto = vm && lance ? 1 - lance / vm : null;
  const risco = documental?.nivelRisco || null;
  const motivos = [];
  if (desconto != null && desconto < DESCONTO_MINIMO) motivos.push(`o lance inicial está só ${Math.max(0, Math.round(desconto * 100))}% abaixo do valor de mercado estimado (o mínimo para fechar a conta é ${DESCONTO_MINIMO * 100}%)`);
  if (risco === 'vermelho') motivos.push('a documentação tem risco alto (vermelho)');
  const viavel = motivos.length ? false : (desconto == null || !risco ? null : true);
  return { viavel, desconto: desconto != null ? Math.round(desconto * 100) : null, risco, motivos, em: new Date().toISOString() };
}

/** Chamado pelo relatorio-fila-cron no desfecho FINAL de um pedido do WhatsApp. Nunca lança. */
export async function entregarRelatorioWa(pedido, status) {
  if (!pedido?.wa_telefone) return null;
  const marcar = (campos) => sb(`relatorio_pedidos?id=eq.${pedido.id}&select=id`, { method: 'PATCH', prefer: 'return=representation', body: campos })
    .then(async (r) => { if (!r.ok || !(await r.json()).length) console.error('[relatorio-wa] entrega não registrada', pedido.id, r.status); })
    .catch((e) => console.error('[relatorio-wa] entrega não registrada', pedido.id, e?.message || e));
  try {
    const [[perfil], [lote]] = await Promise.all([
      lerLista(`perfis?id=eq.${pedido.para_user_id}&select=id,nome,telefone&limit=1`),
      lerLista(`imoveis_leilao?id=eq.${pedido.imovel_id}&select=id,titulo,cidade,estado,valor_minimo&limit=1`),
    ]);
    if (status === 'falha') {
      const c = pedido.cota || {};
      if (c.mercado) await rpc('estornar_analise_por', { p_user_id: pedido.para_user_id, p_tipo: c.mercado });
      if (c.documental) await rpc('estornar_documental_por', { p_user_id: pedido.para_user_id, p_tipo: c.documental });
      const t = `Não consegui gerar o relatório de ${imovelCurto(lote || {})} agora, e não descontei nada do seu plano. A equipe foi avisada; pode pedir de novo mais tarde.`;
      const w = await enviarTextoWhatsapp(pedido.wa_telefone, t, { canal: 'oficial' }).catch((e) => { console.warn('[relatorio-wa] aviso de falha não saiu:', e?.message || e); return null; });
      await marcar({ entrega_erro: w ? 'falhou e o cliente foi avisado (cota estornada)' : 'falhou; cota estornada; aviso não saiu' });
      return { entregue: !!w };
    }
    const prontos = await relatoriosProntos(pedido.para_user_id, pedido.imovel_id);
    const texto = resumoRelatorio({ nome: perfil?.nome, lote: lote || { id: pedido.imovel_id }, ...prontos });
    let wamid = null; let motivo = null;
    try { wamid = await enviarTextoWhatsapp(pedido.wa_telefone, texto, { canal: 'oficial' }); }
    catch (e) { motivo = String(e?.message || e).slice(0, 160); }
    if (wamid) {
      await sb('wa_mensagens?on_conflict=wamid', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { wamid, telefone: pedido.wa_telefone, canal: 'oficial', direcao: 'enviada', autor: 'ia', texto, ocorrido_em: new Date().toISOString() } })
        .catch((e) => console.warn('[relatorio-wa] mensagem não registrada:', e?.message || e));
      await marcar({ entregue_em: new Date().toISOString(), entrega_erro: null });
      return { entregue: true };
    }
    // Texto livre recusado (passou a janela de 24 h, por exemplo): o modelo aprovado leva o link.
    const m = perfil ? await enviarModeloParcela({ perfil, nome: 'relatorio_pronto', vars: [primeiroNome(perfil.nome) || 'tudo bem', imovelCurto(lote || {}), linkRelatorio(pedido.imovel_id)] }) : { enviado: false, motivo: 'sem perfil' };
    await marcar(m.enviado ? { entregue_em: new Date().toISOString(), entrega_erro: `texto recusado (${motivo}); foi pelo modelo` } : { entrega_erro: `texto: ${motivo}; modelo: ${m.motivo}` });
    return { entregue: !!m.enviado };
  } catch (e) {
    await marcar({ entrega_erro: String(e?.message || e).slice(0, 200) });
    return { entregue: false };
  }
}
