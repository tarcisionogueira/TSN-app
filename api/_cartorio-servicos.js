/**
 * SERVIÇOS DE CARTÓRIO COBRADOS DO CLIENTE (11/12, dono) — núcleo usado pela rota da tela (api/cartorio-servico.js),
 * pelo cron (api/cartorio-servicos-cron.js) e pelo e-Protocolo (api/onr-protocolo.js).
 *
 * Tabela aprovada pelo dono: honorário (regra_negocio 'cartorio.honorarios', avaliador único `cartorio_preco`) + custas
 * repassadas pelo valor exato. Arremate do dono (conta admin) = isento: nada é cobrado de ninguém.
 *
 *  · Matrícula (visualização / inteiro teor): cobra ANTES honorário + custo estimado → paga, o cron faz o pedido na ONR.
 *  · Registro / averbação: cobra o honorário na abertura; o envio à ONR só libera pago ('liberado'). Quando o cartório
 *    anexa o boleto no pedido (GetPedidoAC_v4: VLRegistro / Boletos), as custas viram cobrança com o valor exato →
 *    paga pelo cliente, o DONO paga o boleto (nunca o sistema) e marca na tela.
 *  · Cada cobrança vai pelo WhatsApp com o link e pede o comprovante; a foto/PDF que o cliente mandar na conversa é
 *    arquivada como `comprovante_cartorio` e ligada ao serviço (ver arquivarMidiasWa em _wa-parcelas.js).
 *
 * O pagamento é lido da própria cobrança avulsa (`cobrancas_avulsas.status = 'pago'`), que os webhooks do Inter/MP/Asaas
 * já baixam com reconsulta — o serviço nunca aceita "pago" vindo do navegador.
 */
import { avisarNoCelular } from './_push-equipe.js';
import { enviarModeloParcela, imovelCurto, brl } from './_wa-parcelas.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TIPOS = {
  visualizacao: { rotulo: 'Matrícula de visualização', matricula: true },
  inteiro_teor: { rotulo: 'Certidão de inteiro teor da matrícula', matricula: true },
  averbacao: { rotulo: 'Averbação no cartório', matricula: false },
  registro: { rotulo: 'Registro no cartório', matricula: false },
};
// Operação do e-Protocolo → registro ou averbação (manual ONR 3.6.56).
export const TIPO_DA_OPERACAO = { 1: 'registro', 2: 'registro', 4: 'registro', 5: 'registro', 6: 'averbacao', 7: 'averbacao', 14: 'averbacao' };
export const ABERTOS = ['aguardando_pagamento', 'pago', 'aguardando_credito', 'liberado', 'protocolado', 'custas_cobradas', 'custas_pagas'];

export const MODELO_COBRANCA = 'cartorio_cobranca';
export const MODELO_LEMBRETE = 'cartorio_cobranca_lembrete';
export const MODELO_RECEBIDO = 'cartorio_pagamento_recebido';

export async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

/** PATCH que PROVA que mudou (RLS/filtro que não alcança nada não dá erro — forma nº 3). */
export async function atualizar(id, campos) {
  const r = await sb('PATCH', `cartorio_servicos?id=eq.${Number(id)}`, { ...campos, atualizado_em: new Date().toISOString() }, 'return=representation');
  if (!Array.isArray(r) || !r.length) throw new Error(`serviço de cartório ${id} não foi atualizado`);
  return r[0];
}

/**
 * Preço pelo avaliador único do banco. Com arremate: `cartorio_preco`. Antes do arremate (envio ao jurídico, 12/12):
 * `cartorio_preco_cliente` — sem cliente (estudo do dono pela tela do lote) é isento.
 */
export async function preco(tipo, arrematadoId, { clienteId = null } = {}) {
  const r = arrematadoId
    ? await sb('POST', 'rpc/cartorio_preco', { p_tipo: tipo, p_arrematado_id: arrematadoId })
    : await sb('POST', 'rpc/cartorio_preco_cliente', { p_tipo: tipo, p_cliente_id: UUID.test(String(clienteId || '')) ? clienteId : null });
  if (!r || typeof r.honorario === 'undefined') throw new Error('preço do serviço de cartório ilegível');
  return r;
}

/** Valor "1234,56" / "1.234,56" / 1234.56 da ONR → número (null se ilegível ou zero). */
export function valorOnr(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null;
  const s = String(v).trim();
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/** Ids da equipe dona (admin) — quem recebe o aviso de "pagar o boleto da ONR". */
export async function idsDono() {
  const r = await sb('GET', 'perfis?role=eq.admin&ativo=is.true&select=id');
  return (r || []).map((p) => p.id);
}
export async function avisarDono(payload) {
  try { return await avisarNoCelular(await idsDono(), { tag: 'cartorio', url: `${BASE}/#/arrematados`, ...payload }); }
  catch (e) { console.warn('[cartorio] aviso ao dono não saiu:', e?.message || e); return { enviados: 0 }; }
}

async function perfilComEmail(userId) {
  const [perfil] = UUID.test(String(userId || '')) ? (await sb('GET', `perfis?id=eq.${userId}&select=id,nome,telefone,role`)) || [] : [];
  if (!perfil) return null;
  const u = await fetch(`${SB}/auth/v1/admin/users/${perfil.id}`, { headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(8000) });
  if (!u.ok) throw new Error(`e-mail do cliente ilegível (auth ${u.status})`);
  return { ...perfil, email: (await u.json().catch(() => null))?.email || null };
}

/** Contexto de um serviço SEM arremate (antes do leilão): o lote faz o papel do arremate nas mensagens. */
async function loteCompleto(imovelId, clienteId) {
  const [im] = UUID.test(String(imovelId || '')) ? (await sb('GET', `imoveis_leilao?id=eq.${imovelId}&select=id,titulo,cidade,estado`)) || [] : [];
  return { arr: { id: null, user_id: clienteId || null, imovel_id: im?.id || imovelId || null, titulo: im?.titulo || null, cidade: im?.cidade || null, estado: im?.estado || null }, perfil: await perfilComEmail(clienteId) };
}
export async function contextoDoServico(s) {
  return s.arrematado_id ? arremateCompleto(s.arrematado_id) : loteCompleto(s.imovel_id, s.cliente_id);
}

async function arremateCompleto(arrId) {
  const [arr] = (await sb('GET', `arrematados?id=eq.${arrId}&select=id,user_id,imovel_id,titulo,cidade,estado,imovel`)) || [];
  if (!arr) return null;
  const [perfil] = UUID.test(String(arr.user_id || '')) ? (await sb('GET', `perfis?id=eq.${arr.user_id}&select=id,nome,telefone,role`)) || [] : [];
  // O e-mail mora em auth.users (perfis não tem): é o destinatário da cobrança.
  let email = null;
  if (perfil) {
    const u = await fetch(`${SB}/auth/v1/admin/users/${perfil.id}`, { headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(8000) });
    if (!u.ok) throw new Error(`e-mail do cliente ilegível (auth ${u.status})`);
    email = (await u.json().catch(() => null))?.email || null;
  }
  return { arr, perfil: perfil ? { ...perfil, email } : null };
}

/** Cria a cobrança avulsa (Pix/boleto Inter, cartão MP) e devolve { id, link }. */
export async function criarCobranca({ descricao, valor, perfil, criadoPor, parcelasMax = 1 }) {
  const [c] = (await sb('POST', 'cobrancas_avulsas', {
    descricao: String(descricao).slice(0, 500), valor: Math.round(Number(valor) * 100) / 100,
    destinatario_nome: perfil?.nome || null, destinatario_email: perfil?.email || null,
    criado_por: criadoPor || null, parcelas_max: parcelasMax, parcelas_sem_juros: 1, quantidade: 1,
    subtitulo: 'Serviço de cartório pela ONR — BidPro',
  }, 'return=representation')) || [];
  if (!c?.id) throw new Error('a cobrança não foi criada');
  return { id: c.id, link: `${BASE}/#/cobranca/${c.id}` };
}

const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || 'tudo bem';

/** WhatsApp da cobrança (modelo de utilidade). Nunca lança; registra o desfecho no serviço. */
export async function enviarWhats(servico, { modelo, oQue, valor, link }) {
  let r;
  try {
    const ctx = await contextoDoServico(servico);
    if (!ctx?.perfil) r = { enviado: false, motivo: 'cliente sem perfil' };
    else {
      const imv = imovelCurto(ctx.arr);
      const vars = modelo === MODELO_RECEBIDO ? [primeiroNome(ctx.perfil.nome), oQue, imv]
        : [primeiroNome(ctx.perfil.nome), oQue, imv, brl(valor), link];
      r = await enviarModeloParcela({ perfil: ctx.perfil, nome: modelo, vars });
    }
  } catch (e) { r = { enviado: false, motivo: String(e?.message || e).slice(0, 200) }; }
  await atualizar(servico.id, {
    wa_envios: (servico.wa_envios || 0) + (r.enviado ? 1 : 0), wa_ultimo_em: new Date().toISOString(),
    wa_motivo: r.enviado ? `${modelo} enviado` : `${modelo} NÃO enviado: ${r.motivo}`,
  }).catch((e) => console.warn('[cartorio] desfecho do WhatsApp não gravado:', e?.message || e));
  return r;
}

const descricaoInicial = (tipo, p, arr) => {
  const base = TIPOS[tipo].rotulo;
  const alvo = p?.matricula ? ` — matrícula ${p.matricula}${p.cartorio_nome ? `, ${p.cartorio_nome}` : ''}` : '';
  return `${base}${alvo} (${imovelCurto(arr)})`;
};

/**
 * Abre um serviço para o arremate. Isento (arremate do dono) não gera cobrança: matrícula entra como 'pago' (o cron pede
 * na ONR) e registro/averbação como 'liberado'. Cliente: cobrança + WhatsApp, status 'aguardando_pagamento'.
 */
export async function abrirServico({ arrematadoId = null, casoId = null, imovelId = null, clienteId = null, tipo, idTipoServico = null, parametros = {}, criadoPor }) {
  if (!TIPOS[tipo]) throw new Error('tipo de serviço inválido');
  // Sem arremate (12/12, matrícula pedida no envio ao jurídico): o lote e o cliente do caso fazem o papel do arremate.
  const ctx = arrematadoId ? await arremateCompleto(arrematadoId) : await loteCompleto(imovelId, clienteId);
  if (!ctx) throw new Error('arremate não encontrado');
  const p = await preco(tipo, arrematadoId, { clienteId: ctx.arr.user_id });
  const total = Number(p.total_agora) || 0;
  const base = {
    arrematado_id: arrematadoId, caso_id: UUID.test(String(casoId || '')) ? casoId : null,
    imovel_id: UUID.test(String(ctx.arr.imovel_id || '')) ? ctx.arr.imovel_id : null,
    cliente_id: UUID.test(String(ctx.arr.user_id || '')) ? ctx.arr.user_id : null, tipo, id_tipo_servico: idTipoServico, isento: !!p.isento,
    honorario: Number(p.honorario) || 0, custo_estimado: Number(p.custo_estimado) || 0, parametros, criado_por: criadoPor,
  };
  if (p.isento || total <= 0) {
    const [s] = (await sb('POST', 'cartorio_servicos', { ...base, status: TIPOS[tipo].matricula ? 'pago' : 'liberado', pago_em: new Date().toISOString() }, 'return=representation')) || [];
    return { servico: s, cobranca: null, whatsapp: null };
  }
  if (!ctx.perfil?.email) throw new Error('o cliente não tem e-mail no cadastro (a cobrança precisa dele)');
  const cob = await criarCobranca({
    // 17/12 (dono): a descrição discrimina o que é honorário e o que é taxa de cartório/ONR (repasse).
    descricao: `${descricaoInicial(tipo, parametros, ctx.arr)} — honorário BidPro ${brl(Number(p.honorario) || 0)}${Number(p.custo_estimado) > 0 && TIPOS[tipo].matricula ? ` + taxa do cartório/ONR (repasse) ${brl(Number(p.custo_estimado))}` : ''}`, valor: total, perfil: ctx.perfil, criadoPor,
    parcelasMax: tipo === 'registro' ? 3 : 1,
  });
  const [s] = (await sb('POST', 'cartorio_servicos', { ...base, status: 'aguardando_pagamento', cobranca_id: cob.id }, 'return=representation')) || [];
  if (!s?.id) throw new Error(`cobrança ${cob.id} criada, mas o serviço não foi gravado`);
  const oQue = TIPOS[tipo].matricula ? `${TIPOS[tipo].rotulo.toLowerCase()} (custas e honorário)` : `honorário do ${TIPOS[tipo].rotulo.toLowerCase()}`;
  const whatsapp = await enviarWhats(s, { modelo: MODELO_COBRANCA, oQue, valor: total, link: cob.link });
  return { servico: s, cobranca: cob, whatsapp };
}

/** Custas do cartório → cobrança do valor exato (isento: só avisa o dono para pagar o boleto). */
export async function cobrarCustas(servico, { valor, boletoUrl = null, criadoPor = null }) {
  const v = Math.round(Number(valor) * 100) / 100;
  if (!(v > 0)) throw new Error('valor das custas inválido');
  if (servico.isento) {
    const s = await atualizar(servico.id, { status: 'custas_pagas', custas_valor: v, custo_real: v, boleto_url: boletoUrl, custas_pagas_em: new Date().toISOString() });
    await avisarDono({ title: 'Boleto do cartório liberado', body: `${TIPOS[s.tipo].rotulo}: ${brl(v)}. Pague o boleto pela ONR e marque como pago na aba Registro.` });
    return { servico: s, cobranca: null };
  }
  // 17/12 (dono, reforma tributária): com o BOLETO DO CARTÓRIO em mãos, o cliente paga direto ao cartório — as custas
  // não passam pelo caixa da BidPro (cobramos só o honorário). Sem boleto (valor informado à mão), cai no fluxo antigo.
  if (/^https:\/\//i.test(String(boletoUrl || ''))) {
    const s = await atualizar(servico.id, {
      status: 'custas_cobradas', custas_valor: v, custo_real: v, boleto_url: boletoUrl, cobranca_custas_id: null, wa_envios: 0,
      parametros: { ...(servico.parametros || {}), custas_direto: true, comprovantes_antes: (servico.comprovantes || []).length },
    });
    const whatsapp = await enviarWhats(s, { modelo: MODELO_COBRANCA, oQue: 'custas do cartório (boleto do próprio cartório, o pagamento vai direto para ele)', valor: v, link: boletoUrl });
    await avisarDono({ title: 'Boleto do cartório enviado ao cliente', body: `${brl(v)} (${TIPOS[s.tipo].rotulo}): o cliente paga direto ao cartório. Quando ele mandar o comprovante, você confirma e conclui na aba Registro.` });
    return { servico: s, cobranca: null, whatsapp };
  }
  const ctx = await contextoDoServico(servico);
  const cob = await criarCobranca({
    descricao: `Custas do cartório — ${TIPOS[servico.tipo].rotulo.toLowerCase()} (${imovelCurto(ctx?.arr)}), repassadas pelo valor do boleto`,
    valor: v, perfil: ctx?.perfil, criadoPor,
  });
  const s = await atualizar(servico.id, { status: 'custas_cobradas', custas_valor: v, custo_real: v, boleto_url: boletoUrl, cobranca_custas_id: cob.id, wa_envios: 0 });
  const whatsapp = await enviarWhats(s, { modelo: MODELO_COBRANCA, oQue: 'custas do cartório', valor: v, link: cob.link });
  await avisarDono({ title: 'Custas do cartório cobradas', body: `${brl(v)} cobrado do cliente (${TIPOS[s.tipo].rotulo}). Quando ele pagar, você recebe o aviso para pagar o boleto.` });
  return { servico: s, cobranca: cob, whatsapp };
}

/** Status da cobrança avulsa (só o banco diz que foi paga). */
export async function cobrancaPaga(id) {
  if (!UUID.test(String(id || ''))) return null;
  const [c] = (await sb('GET', `cobrancas_avulsas?id=eq.${id}&select=id,status,pago_em,valor`)) || [];
  return c ? { paga: c.status === 'paga', pagoEm: c.pago_em, valor: Number(c.valor) } : null;
}

export const linkCobranca = (id) => (id ? `${BASE}/#/cobranca/${id}` : null);
