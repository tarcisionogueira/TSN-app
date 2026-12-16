/**
 * _vendas-checkouts.js — junta numa lista só toda tentativa de pagamento, de qualquer checkout (15/12, dono).
 * Função pura (testada em scripts/testes/vendas-checkouts.mjs): recebe a base do banco (`vendas_checkouts_base`) e as
 * cobranças lidas do Asaas, e devolve uma linha por COMPRA, não por pagamento — 12 parcelas do cartão são uma venda,
 * e três cartões recusados antes do aprovado são uma venda com 3 tentativas.
 *
 * Situações: pago · aguardando (boleto/Pix/link emitido e em aberto) · vencido · recusado · analise ·
 * nao_concluiu (abriu a compra e não há cobrança) · agendado (mensalidade futura) · estornado · cancelado.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGO_ASAAS = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED']);
const ESTORNO_ASAAS = new Set(['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL']);
const MEIO_ASAAS = { BOLETO: 'boleto', CREDIT_CARD: 'cartao', DEBIT_CARD: 'cartao', PIX: 'pix' };
const MEIO_MP = { credit_card: 'cartao', debit_card: 'cartao', prepaid_card: 'cartao', bank_transfer: 'pix', ticket: 'boleto', account_money: 'saldo MP' };
const num = (v) => Number(v) || 0;
// O Asaas manda só o DIA. Lido como meia-noite, o pagamento parecia anterior à recusa da mesma manhã e a venda saía em
// duas linhas (15/12, dono). Dia sem hora vale como fim do dia em Brasília.
const ts = (v) => (v ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T23:59:59-03:00` : v).getTime() : 0);
// Gateway de uma recusa do audit_logs: as do Mercado Pago gravam a referência dele (`uid|plano`, `cobranca:id`…).
const gwRecusa = (r) => (!r.compra_id && /^(honorario:|cobranca:|servico:|[0-9a-f-]{36}\|)/i.test(r.ref || '') ? 'Mercado Pago' : 'Asaas');

/** Referência gravada na cobrança → de qual checkout ela veio. */
export function lerReferencia(ref) {
  const r = String(ref || '').trim();
  if (UUID.test(r)) return { tipo: 'produto', id: r };
  let m = r.match(/^honorario[|:]([0-9a-f-]{36})/i); if (m) return { tipo: 'honorario', id: m[1] };
  m = r.match(/^cobranca(?:_avulsa)?[|:]([0-9a-f-]{36})/i); if (m) return { tipo: 'avulsa', id: m[1] };
  m = r.match(/^servico[|:]([0-9a-f-]{36})[|:]?(.*)$/i); if (m) return { tipo: 'servico', id: m[1], extra: m[2] };
  m = r.match(/^([0-9a-f-]{36})\|([a-z0-9_]+)/i); if (m) return { tipo: 'plano', id: m[1], plano: m[2] };
  return { tipo: 'outro', id: null };
}

/** Todos os uuids citados nas cobranças do Asaas: a base do banco precisa deles mesmo fora da janela. */
export const idsDasReferencias = (pagamentos) => [...new Set((pagamentos || []).map((p) => lerReferencia(p.externalReference).id).filter((x) => x && UUID.test(x)))];

/** Parcelas do mesmo parcelamento viram UMA cobrança com o valor total. */
export function agruparParcelas(pagamentos) {
  const mapa = new Map();
  for (const p of pagamentos || []) {
    if (p.deleted) continue;
    const k = p.installment ? `inst:${p.installment}` : p.id;
    const g = mapa.get(k);
    if (!g) { mapa.set(k, { ...p, chave: k, valor: num(p.value), parcelas: 1 }); continue; }
    const total = g.valor + num(p.value), n = g.parcelas + 1;
    // A linha representa a parcela que conta a história: a paga, senão a de vencimento mais próximo.
    const troca = (PAGO_ASAAS.has(p.status) && !PAGO_ASAAS.has(g.status)) || (PAGO_ASAAS.has(p.status) === PAGO_ASAAS.has(g.status) && String(p.dueDate) < String(g.dueDate));
    mapa.set(k, { ...(troca ? { ...p, chave: k } : g), valor: total, parcelas: n });
  }
  return [...mapa.values()].map((g) => ({ ...g, valor: Math.round(g.valor * 100) / 100 }));
}

function doAsaas(p, hoje) {
  const situacao = PAGO_ASAAS.has(p.status) ? 'pago'
    : ESTORNO_ASAAS.has(p.status) ? 'estornado'
      : p.status === 'AWAITING_RISK_ANALYSIS' ? 'analise'
        : (p.status === 'OVERDUE' || (p.status === 'PENDING' && String(p.dueDate) < hoje)) ? 'vencido' : 'aguardando';
  return {
    situacao, meio: MEIO_ASAAS[p.billingType] || null, parcelas: p.parcelas > 1 ? p.parcelas : null, valor: p.valor ?? num(p.value),
    gateway: 'Asaas', cobranca_id: p.id, vencimento: p.dueDate || null, customer: p.customer || null,
    link: ['aguardando', 'vencido'].includes(situacao) ? (p.bankSlipUrl || p.invoiceUrl || null) : null,
    pago_em: situacao === 'pago' ? (p.clientPaymentDate || p.confirmedDate || p.paymentDate || p.dateCreated || null) : null,
    em: p.dateCreated || null,
  };
}

function doMp(m, agora) {
  const st = m.status, venceu = m.vence_em && new Date(m.vence_em) < agora;
  const situacao = st === 'approved' ? 'pago'
    : ['refunded', 'charged_back'].includes(st) ? 'estornado'
      : st === 'rejected' ? 'recusado'
        : st === 'cancelled' ? (m.detalhe === 'expired' ? 'vencido' : 'cancelado')
          : ['in_process', 'in_mediation', 'authorized'].includes(st) ? 'analise'
            : venceu ? 'vencido' : 'aguardando';
  return {
    situacao, motivo: m.motivo || null, meio: MEIO_MP[m.tipo_meio] || (m.metodo === 'pix' ? 'pix' : m.metodo ? 'cartao' : null),
    parcelas: num(m.parcelas) > 1 ? num(m.parcelas) : null, valor: num(m.valor), gateway: 'Mercado Pago', cobranca_id: m.id,
    vencimento: null, link: null, pago_em: situacao === 'pago' ? m.criado_em : null, em: m.criado_em,
  };
}

// Entre várias cobranças da mesma compra, vale a que decide: paga > estornada > em análise > em aberto > vencida > recusada.
const PESO = { pago: 7, estornado: 6, analise: 5, aguardando: 4, vencido: 3, recusado: 2, cancelado: 1 };
const decisiva = (lista) => [...lista].sort((a, b) => (PESO[b.situacao] || 0) - (PESO[a.situacao] || 0) || String(b.em).localeCompare(String(a.em)))[0] || null;

function montar(base, cobrancas, recusas) {
  const d = decisiva(cobrancas);
  const recusadas = [...recusas.map((r) => ({ em: r.em, motivo: r.motivo, gateway: gwRecusa(r) })), ...cobrancas.filter((c) => c.situacao === 'recusado').map((c) => ({ em: c.em, motivo: c.motivo, gateway: c.gateway }))]
    .sort((a, b) => ts(b.em) - ts(a.em));
  const linha = { ...base, ...(d || {}), em: base.em || d?.em, valor: d?.valor || base.valor, tentativas_recusadas: recusadas.length, motivo: recusadas[0]?.motivo || null, recusadas };
  if (base.forcar) linha.situacao = base.forcar;
  else if (!d) linha.situacao = recusadas.length ? 'recusado' : base.vazio;
  // Cartão recusado e nenhum outro meio em andamento = recusado, mesmo que reste uma fatura de cartão em aberto.
  else if (recusadas.length && ['aguardando', 'vencido'].includes(d.situacao) && d.meio === 'cartao') linha.situacao = 'recusado';
  if (linha.situacao === 'recusado' && !linha.meio) linha.meio = 'cartao';
  linha.ultima_em = [linha.pago_em, recusadas[0]?.em, linha.em].filter(Boolean).sort((a, b) => ts(b) - ts(a))[0] || null;
  delete linha.forcar; delete linha.vazio;
  return linha;
}

/**
 * @param base        retorno de vendas_checkouts_base
 * @param pagamentos  cobranças do Asaas (cruas)
 * @param assinaturas { [subscriptionId]: dateCreated } — separa a 1ª cobrança da renovação
 * @param clientes    { [customerId]: {name,email,mobilePhone,phone} }
 */
export function consolidarVendas({ base, pagamentos = [], assinaturas = {}, clientes = {}, agora = new Date() }) {
  const hoje = new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);   // dia em Brasília
  const pessoas = base.pessoas || {}, planos = base.planos || {}, teste = new Set(base.contas_teste || []);
  const grupos = new Map();   // "tipo:id" → cobranças dos dois gateways
  const juntar = (k, c) => { if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(c); };
  const planosPago = [], outros = [];

  for (const p of agruparParcelas(pagamentos)) {
    const r = lerReferencia(p.externalReference), c = doAsaas(p, hoje);
    if (['produto', 'avulsa', 'honorario'].includes(r.tipo)) { juntar(`${r.tipo}:${r.id}`, c); continue; }
    if (r.tipo === 'plano' || p.subscription) {
      const nasceu = p.subscription ? assinaturas[p.subscription] : null;
      const renovacao = !!nasceu && (new Date(p.dateCreated) - new Date(nasceu)) > 2 * 86400_000;
      if (renovacao && c.situacao === 'aguardando' && String(p.dueDate) > hoje) c.situacao = 'agendado';
      planosPago.push({ ...c, uid: r.id, plano: r.plano, renovacao, descricao: p.description });
      continue;
    }
    outros.push({ ...c, uid: r.id, tipo: r.tipo, descricao: p.description });
  }
  for (const m of base.mp || []) {
    const r = lerReferencia(m.ref), c = doMp(m, agora), t = m.meta || {};
    if (t.compra_id || r.tipo === 'produto') juntar(`produto:${t.compra_id || r.id}`, c);
    else if (t.cobranca_id || r.tipo === 'avulsa') juntar(`avulsa:${t.cobranca_id || r.id}`, c);
    else if (t.arrematacao_id || r.tipo === 'honorario') juntar(`honorario:${t.arrematacao_id || r.id}`, c);
    else if (m.plano || r.tipo === 'plano' || /^plano/.test(t.proposito || '')) planosPago.push({ ...c, uid: m.user_id || r.id, plano: m.plano || r.plano, renovacao: !!m.renovacao, descricao: m.descricao });
    else outros.push({ ...c, uid: m.user_id || r.id, tipo: r.tipo === 'outro' ? t.tipo : r.tipo, descricao: m.descricao });
  }
  for (const i of base.inter || []) {
    const s = String(i.situacao || '').toUpperCase();
    juntar(`avulsa:${i.cobranca_id}`, {
      situacao: i.pago_em || /RECEBID|PAGO/.test(s) ? 'pago' : /CANCEL/.test(s) ? 'cancelado' : /EXPIRAD|ATRASAD|VENCID/.test(s) || String(i.vencimento) < hoje ? 'vencido' : 'aguardando',
      meio: 'boleto', valor: num(i.valor), gateway: 'Banco Inter', vencimento: i.vencimento, pago_em: i.pago_em, em: i.criado_em, link: null,
    });
  }

  const recusas = { produto: {}, avulsa: {}, honorario: {}, plano: [] };
  const semDono = [];
  for (const r of base.recusas || []) {
    const ref = r.compra_id ? { tipo: 'produto', id: r.compra_id } : lerReferencia(r.ref);
    if (recusas[ref.tipo] && ref.tipo !== 'plano') (recusas[ref.tipo][ref.id] ||= []).push(r);
    else if (ref.tipo === 'plano' || planos[r.ref]) recusas.plano.push({ ...r, plano: ref.plano || r.ref });
    else {
      const alvo = [...grupos.values()].flat().concat(planosPago, outros).find((c) => c.cobranca_id && c.cobranca_id === r.ref);
      if (alvo) (alvo.recusas ||= []).push(r); else semDono.push(r);
    }
  }
  const pegar = (tipo, id) => {
    const cobr = grupos.get(`${tipo}:${id}`) || []; grupos.delete(`${tipo}:${id}`);
    return [cobr, [...(recusas[tipo][id] || []), ...cobr.flatMap((c) => c.recusas || [])]];
  };
  const porEmail = Object.fromEntries(Object.values(pessoas).filter((p) => p.email).map((p) => [p.email.toLowerCase(), p]));
  const quem = (uid, extra = {}) => {
    const cli = clientes[extra.customer] || {}, p = pessoas[uid] || porEmail[String(extra.email || cli.email || '').toLowerCase()] || {};
    return { user_id: uid || null, nome: extra.nome || p.nome || cli.name || null, email: extra.email || p.email || cli.email || null, telefone: p.tel || cli.mobilePhone || cli.phone || null, interno: !!p.equipe || teste.has(uid) };
  };
  const linhas = [];

  const inicio = Object.fromEntries((base.iniciadas || []).map((i) => [i.compra_id, i]));
  for (const c of base.compras || []) {
    const [cobr, rec] = pegar('produto', c.id), i = inicio[c.id] || {}, a = c.atribuicao || {};
    linhas.push({
      ...montar({
        id: `produto:${c.id}`, checkout: 'produto', checkout_nome: `${c.tipo === 'ebook' ? 'Página do e-book' : 'Página do curso'}${c.campanha ? ' (link de campanha)' : ''}`,
        produto: c.produto || c.tipo, campanha: c.campanha || null, origem: a.utm_source || a.source || null, indicacao: c.ref_codigo || null,
        valor: num(c.valor), em: c.criado_em, meio: i.meio || null, parcelas: num(i.parcelas) || null, gateway: c.gateway === 'mercadopago' ? 'Mercado Pago' : c.gateway ? 'Asaas' : null, pago_em: c.pago_em,
        forcar: c.status === 'ativo' ? 'pago' : c.status === 'estornado' ? 'estornado' : c.status === 'cancelado' ? 'cancelado' : null, vazio: 'nao_concluiu',
      }, cobr, rec),
      ...quem(c.user_id), acesso_liberado: c.status === 'ativo',
    });
    const l = linhas[linhas.length - 1];
    // O Asaas diz "pago" e a nossa compra segue pendente: a pessoa pagou e está sem acesso.
    if (l.situacao === 'pago' && c.status !== 'ativo') l.pago_sem_acesso = true;
  }
  for (const a of base.avulsas || []) {
    const [cobr, rec] = pegar('avulsa', a.id);
    linhas.push({
      ...montar({
        id: `avulsa:${a.id}`, checkout: a.cartorio ? 'cartorio' : 'avulsa', checkout_nome: a.cartorio ? 'Link de cartório' : 'Link de cobrança avulsa', produto: a.descricao,
        valor: num(a.valor), em: a.criado_em, pago_em: a.pago_em, meio: a.meio || null,
        forcar: a.status === 'paga' ? 'pago' : a.status === 'cancelada' ? 'cancelado' : null, vazio: 'link_enviado',
      }, cobr, rec), ...quem(null, { nome: a.nome, email: a.email, customer: cobr[0]?.customer }),
    });
    const l = linhas[linhas.length - 1];
    if (l.situacao === 'pago' && cobr.some((c) => c.situacao === 'pago') && a.status === 'aberta') l.pago_sem_acesso = true;
  }
  const arr = Object.fromEntries((base.arrematacoes || []).map((x) => [x.id, x]));
  for (const id of new Set([...[...grupos.keys()].filter((k) => k.startsWith('honorario:')).map((k) => k.slice(10)), ...Object.keys(recusas.honorario)])) {
    const [cobr, rec] = pegar('honorario', id);
    linhas.push({ ...montar({ id: `honorario:${id}`, checkout: 'honorario', checkout_nome: 'Página do honorário', produto: arr[id]?.titulo ? `Honorário de êxito: ${arr[id].titulo}` : 'Honorário de êxito', vazio: 'nao_concluiu' }, cobr, rec), ...quem(arr[id]?.user_id, { customer: cobr[0]?.customer }) });
    // Quitado por outro caminho (Pix direto, cobrança feita à parte): a tentativa vencida não é dívida.
    const l = linhas[linhas.length - 1];
    if (arr[id]?.quitado && l.situacao !== 'pago') l.resolvido = true;
  }

  // PLANOS: recusa e pagamento da mesma pessoa no mesmo plano, com até 3 dias de distância, são a mesma compra.
  const tent = [...planosPago.flatMap((c) => [c, ...(c.recusas || []).map((r) => ({ uid: r.user_id || c.uid, plano: c.plano, situacao: 'recusado', motivo: r.motivo, em: r.em, meio: 'cartao', gateway: 'Asaas', valor: c.valor, renovacao: c.renovacao }))]),
    ...recusas.plano.map((r) => ({ uid: r.user_id, plano: r.plano, situacao: 'recusado', motivo: r.motivo, em: r.em, meio: 'cartao', gateway: gwRecusa(r), valor: null, renovacao: false }))]
    .sort((a, b) => ts(a.em) - ts(b.em));
  const compras = [];
  for (const t of tent) {
    const g = t.uid && [...compras].reverse().find((x) => x.uid === t.uid && x.plano === t.plano && x.renovacao === t.renovacao
      && ts(t.em) - ts(x.itens[x.itens.length - 1].em) < 3 * 86400_000 && !x.itens.some((i) => i.situacao === 'pago'));
    if (g) g.itens.push(t); else compras.push({ uid: t.uid, plano: t.plano, renovacao: t.renovacao, itens: [t] });
  }
  for (const g of compras) {
    const p = g.itens[0];
    linhas.push({
      ...montar({
        id: `plano:${p.cobranca_id || `${g.uid}:${p.em}`}`, checkout: g.renovacao ? 'renovacao' : 'planos', checkout_nome: g.renovacao ? 'Renovação automática' : 'Página de planos',
        produto: planos[g.plano] || p.descricao || 'Assinatura', em: p.em, vazio: 'nao_concluiu',
      }, g.itens, []), ...quem(g.uid, { customer: g.itens.find((i) => i.customer)?.customer }),
    });
  }
  for (const o of outros) {
    const serv = /servico/.test(o.tipo || '');
    linhas.push({ ...montar({ id: `outro:${o.cobranca_id}`, checkout: serv ? 'servico' : 'direto', checkout_nome: serv ? 'Página de serviço' : 'Criada direto no gateway', produto: o.descricao || 'Sem descrição' }, [o], o.recusas || []), ...quem(o.uid, { customer: o.customer }) });
  }
  // Cobrança cuja compra não está no banco (apagada ou de teste): aparece, em vez de sumir.
  for (const [k, cobr] of grupos) linhas.push({ ...montar({ id: k, checkout: 'direto', checkout_nome: 'Sem registro no app', produto: 'Cobrança sem compra correspondente no app' }, cobr, []), ...quem(null, { customer: cobr[0]?.customer }) });
  for (const r of semDono) linhas.push({ ...montar({ id: `recusa:${r.id}`, checkout: 'direto', checkout_nome: 'Não identificado', produto: 'Cartão recusado', em: r.em }, [], [r]), ...quem(r.user_id) });

  for (const l of linhas) { delete l.customer; delete l.uid; delete l.recusas; delete l.tipo; delete l.descricao; delete l.plano; delete l.renovacao; }
  // MESMA OPERAÇÃO por dois caminhos (15/12, dono): o Pix da página do honorário venceu e o valor entrou numa cobrança
  // criada à mão no gateway. Descrições diferentes, mesma pessoa e mesmo valor em até 15 dias: é uma venda só. Fica a
  // linha paga, com o nome e o checkout da operação registrada no app.
  const tel = (v) => String(v || '').replace(/\D/g, '').slice(-8), txt = (v) => String(v || '').trim().toLowerCase();
  const mesmaPessoa = (a, b) => (a.user_id && b.user_id ? a.user_id === b.user_id
    : (!!txt(a.email) && txt(a.email) === txt(b.email)) || (!!tel(a.telefone) && tel(a.telefone) === tel(b.telefone)) || (!!txt(a.nome) && txt(a.nome) === txt(b.nome)));
  const usadas = new Set();
  for (const l of linhas) {
    if (!['honorario', 'avulsa', 'cartorio', 'servico', 'produto'].includes(l.checkout) || !(l.valor > 0)) continue;
    // Marcada como paga à mão, sem cobrança: a do gateway com o mesmo valor é esse mesmo dinheiro.
    const pagaSemCobranca = l.situacao === 'pago' && !l.cobranca_id && l.checkout !== 'produto';
    if (!pagaSemCobranca && !['recusado', 'nao_concluiu', 'vencido'].includes(l.situacao) && !(l.resolvido && l.situacao === 'aguardando')) continue;
    const p = linhas.find((x) => x.checkout === 'direto' && x.situacao === 'pago' && !usadas.has(x) && Math.abs(x.valor - l.valor) < 0.01
      && mesmaPessoa(x, l) && Math.abs(ts(x.pago_em || x.em) - ts((pagaSemCobranca && l.pago_em) || l.em)) <= 15 * 86400_000);
    if (!p) continue;
    usadas.add(p); l.juntada = true;
    Object.assign(p, { produto: l.produto, checkout: l.checkout, checkout_nome: l.checkout_nome, user_id: p.user_id || l.user_id, nome: l.nome || p.nome, email: p.email || l.email, telefone: p.telefone || l.telefone, interno: p.interno || l.interno });
    p.recusadas = [...p.recusadas, ...l.recusadas].sort((a, b) => ts(b.em) - ts(a.em));
    p.tentativas_recusadas = p.recusadas.length; p.motivo = p.recusadas[0]?.motivo || null;
  }
  // Recusa já resolvida: a mesma pessoa pagou depois por qualquer checkout — não é mais venda a recuperar.
  const pagos = linhas.filter((l) => l.situacao === 'pago' && l.user_id && !l.juntada);
  for (const l of linhas) {
    if (l.juntada || l.resolvido || !['recusado', 'nao_concluiu', 'vencido'].includes(l.situacao)) continue;
    const p = pagos.filter((x) => x.user_id === l.user_id && x.produto === l.produto && ts(x.pago_em || x.em) >= ts(l.em))
      .sort((a, b) => ts(a.pago_em || a.em) - ts(b.pago_em || b.em))[0];
    if (!p) continue;
    l.resolvido = true;
    // Até 15 dias entre uma e outra é a MESMA venda: a tentativa entra na linha paga e não vira segunda linha.
    if ((p.checkout === 'renovacao') !== (l.checkout === 'renovacao') || ts(p.pago_em || p.em) - ts(l.em) > 15 * 86400_000) continue;
    p.recusadas = [...p.recusadas, ...l.recusadas].sort((a, b) => ts(b.em) - ts(a.em));
    p.tentativas_recusadas = p.recusadas.length; p.motivo = p.recusadas[0]?.motivo || null;
    l.juntada = true;
  }
  // Ninguém escolhe o gateway no checkout: recusa num e aprovação no outro é a reserva do sistema que salvou a venda.
  for (const l of linhas) {
    const outro = l.situacao === 'pago' && l.recusadas.find((r) => r.gateway && l.gateway && r.gateway !== l.gateway);
    if (outro) l.recuperada_de = outro.gateway;
    delete l.recusadas;
  }
  return linhas.filter((l) => !l.juntada).sort((a, b) => ts(b.ultima_em) - ts(a.ultima_em));
}
