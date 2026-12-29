/**
 * /api/saque — fluxo único de saldo e saque (razão saldo_lancamentos)
 *  GET            → extrato + saldo do próprio usuário
 *  GET ?todos=1   → admin: prestação de contas (todos os saldos + solicitações)
 *  POST {valor}   → solicita saque (reserva no ledger, status 'solicitado')
 *  PATCH ?id=X {acao:'pagar'|'recusar'} → admin: pagar (só no dia 10) ou recusar
 *  PATCH {acao:'validar_empresa', user_id} → admin/analista: confere à mão a empresa do parceiro
 *
 * 29/12 (dono): com a regra `repasse.somente_automatico` ligada, pedir e pagar saque à mão estão
 * encerrados (trava no banco: trigger `saque_manual_bloqueado`). O repasse sai no split da venda.
 *
 * Substitui os fluxos paralelos (saques/mp_saques/saldos_profissionais).
 */
import { getAuthUser, unauthorized, forbidden } from './_auth.js';
import { cpfDoRegistro } from './_cpf.js';
import { verificarSocioQSA } from './_pj-socio.js';
import { checkRateLimit, rateLimitedResponse } from './_rate-limit.js';
import { pedidoRepetido, respostaRepetido } from './_pedido-unico.js';

export const config = { runtime: 'edge' };

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': process.env.APP_ORIGIN || 'https://bidprobrasil.com.br',
  'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: CORS });

async function db(path, opts = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

/**
 * Explica um PATCH de saque que não alcançou linha nenhuma (31/08).
 *
 * "Não consegui" sem dizer QUAL é o estado atual só troca um silêncio por outro — e aqui o
 * estado é a informação que decide a ação do admin: `sacado` significa que **o dinheiro já
 * saiu** e o problema agora é de estorno, não de fila; `cancelado` significa que alguém já
 * recusou; e sumir do banco é outro caso ainda. Ler a linha custa uma consulta e evita que o
 * admin tente de novo achando que foi falha de rede.
 */
async function conflitoSaque(id, acao) {
  const atual = (await db(`saldo_lancamentos?id=eq.${id}&select=id,status,pago_em`)).data?.[0];
  if (!atual) return { error: `Lançamento ${id} não existe.`, status_atual: null, acao };
  const alerta = atual.status === 'sacado'
    ? ' ATENÇÃO: já consta como PAGO' + (atual.pago_em ? ` em ${atual.pago_em}` : '') + ' — o dinheiro já saiu. Trate como estorno, não como fila.'
    : '';
  return {
    error: `Não foi possível ${acao}: o lançamento não está mais em "solicitado" (agora: "${atual.status}").${alerta}`,
    status_atual: atual.status, pago_em: atual.pago_em || null, acao,
  };
}

// Chama uma função RPC do Postgres (service_role).
async function rpc(fn, args) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args || {}),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

// Saque manual aberto? Só `true` com a regra lida e desligada; leitura que falha fecha (o banco trava de todo modo).
const MSG_AUTOMATICO = 'O saque por pedido foi encerrado. O repasse é automático, na conta Asaas da sua empresa.';
async function saqueManualAberto() {
  const r = await rpc('regra', { p_chave: 'repasse.somente_automatico' });
  if (!r.ok) { console.error('[saque] regra repasse.somente_automatico HTTP', r.status); return false; }
  return r.data?.ativo !== true;
}

const roleFor = async (id) => (await db(`perfis?id=eq.${id}&select=role`)).data?.[0]?.role || null;
const saldoDe = async (id) => Number((await db(`saldo_usuarios?user_id=eq.${id}&select=saldo_disponivel`)).data?.[0]?.saldo_disponivel || 0);
// Comissão de venda ainda não recebida pelo gateway (regra comissao.libera_no_recebimento): aparece, não saca.
const aLiberarDe = async (id) => Number((await db(`saldo_usuarios?user_id=eq.${id}&select=saldo_a_liberar`)).data?.[0]?.saldo_a_liberar || 0);

// Abre um chamado de supervisão/validação do saque (analista + dono veem no Atendimento).
async function abrirChamadoSaquePJ(user, perfil, valor, titulo) {
  try {
    await db('chamados', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({
      user_id: user.id, user_email: user.email || null, user_nome: perfil?.nome || null,
      titulo: `${titulo} (R$ ${Number(valor).toFixed(2)})`, segmento: 'saque_pj', status: 'aguardando_atendente',
    }) });
  } catch { /* o chamado é auxiliar — não bloqueia a solicitação de saque */ }
}

// Log de atividade do SAQUE (Cliente 360) — ação FINANCEIRA que antes era invisível na linha
// do tempo (só aparecia indireta em saldo_lancamentos). Best-effort: nunca afeta a solicitação.
async function logSaque(userId, evento, detalhe, meta = {}) {
  try { await rpc('registrar_atividade', { p_user_id: userId, p_evento: evento, p_detalhe: detalhe, p_meta: meta }); } catch { /* best-effort */ }
}

// DIREITO DE RECEBER (regra do dono): qualquer cliente pode ser PARCEIRO e indicar, mas só tem
// direito a RECEBER (sacar) as comissões quem é PAGANTE (plano pago) — ou quem é EQUIPE/
// profissional (admin/analista/advogado/consultor/afiliado/leiloeiro, que recebem por função).
// Um Explorador (grátis) indica normalmente; para sacar, precisa de uma assinatura ativa.
const PLANOS_PAGOS = ['top2', 'top2_anual', 'assessorado', 'assessorado_anual', 'clube', 'clube_anual'];
const ROLES_EQUIPE = ['admin', 'analista', 'advogado', 'consultor', 'afiliado', 'leiloeiro'];
const podeReceber = (role) => PLANOS_PAGOS.includes(role) || ROLES_EQUIPE.includes(role);

// ── Janela de saque (fuso America/Bahia, UTC−3 sem horário de verão) ──────────
// Regra (dono, 05/12 — antes era toda sexta): solicitações são avulsas e ilimitadas; o
// PAGAMENTO sai UMA VEZ POR MÊS, no DIA 10, com CORTE ao meio-dia — o que entra até o dia 10
// às 12h cai naquele dia 10; depois disso, no dia 10 do mês seguinte.
const DIA_PAGAMENTO = 10;
function partesBahia(d) {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return { ymd, dia: Number(ymd.slice(8, 10)), ano: Number(ymd.slice(0, 4)), mes: Number(ymd.slice(5, 7)) };
}
function ehDiaPagamento(now = new Date()) { return partesBahia(now).dia === DIA_PAGAMENTO; }
// Meio-dia de HOJE em Bahia como instante UTC (corte da liberação do dia 10).
function corteHojeBahia(now = new Date()) { return new Date(`${partesBahia(now).ymd}T12:00:00-03:00`); }
// Próxima liberação: dia 10 às 12:00 (Bahia) igual/após `now`; passado o corte, o dia 10 do mês seguinte.
function proximaLiberacao(now = new Date()) {
  const { ano, mes } = partesBahia(now);
  const em = (a, m) => new Date(`${a}-${String(m).padStart(2, '0')}-${String(DIA_PAGAMENTO).padStart(2, '0')}T12:00:00-03:00`);
  let lib = em(ano, mes);
  if (now.getTime() > lib.getTime()) lib = mes === 12 ? em(ano + 1, 1) : em(ano, mes + 1);
  return lib;
}

export default async function handler(req) {
  if (await pedidoRepetido(req, 'saque')) return respostaRepetido(); // comando repetido pela rede/navegador (30/10)
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const user = await getAuthUser(req);
  if (!user) return unauthorized();

  // RATE LIMIT (17/09, achado de auditoria de segurança): este endpoint mexe em saldo/saque
  // e não passava por `_rate-limit.js` como os outros ~50 endpoints sensíveis do projeto. O
  // ledger (`saque_avaliar`) já impede saque duplicado/indevido, mas nada travava alguém
  // martelando POST (inflar a fila de aprovação do admin) ou GET ?ver_como=/?todos=1 (admin/
  // analista). POST é mais restrito (pedir saque é raro); GET/PATCH ficam mais soltos (extrato
  // é consultado com frequência normal pela tela, e o admin processa fila em lote).
  const rlLimite = req.method === 'POST' ? 5 : 60;
  const rlJanela = req.method === 'POST' ? 10 * 60_000 : 5 * 60_000;
  const rl = await checkRateLimit(`saque:${req.method}:${user.id}`, rlLimite, rlJanela);
  if (!rl.ok) return rateLimitedResponse(rl.resetAt);

  const url = new URL(req.url);
  const role = await roleFor(user.id);

  // MODO SUPORTE (só leitura): admin/analista pode ver o saldo/extrato de OUTRO usuário via
  // ?ver_como=<uid> — só no GET básico (nunca em POST/PATCH: pedir saque sempre age sobre
  // quem está autenticado; pagar/recusar já exige admin explícito por ?id=). Achado do dono
  // (03/09): sem isto, o painel de suporte simplesmente DESISTIA de buscar o saldo, porque a
  // sessão do admin sempre respondia com o PRÓPRIO saldo dele ("R$ 74,88 aparecendo no
  // suporte" — bug antigo). A defesa certa é resolver o ALVO explicitamente e checar o papel
  // de quem pede, não parar de mostrar o dado.
  const verComoId = req.method === 'GET' ? url.searchParams.get('ver_como') : null;
  if (verComoId && role !== 'admin' && role !== 'analista') return forbidden();
  const alvoId = verComoId || user.id;
  const alvoRole = verComoId ? await roleFor(alvoId) : role;

  // ── GET ─────────────────────────────────────────────────────────────────
  if (req.method === 'GET') {
    if (url.searchParams.get('todos') === '1') {
      if (role !== 'admin') return forbidden();
      const saldos = (await db('saldo_usuarios?select=*&order=saldo_disponivel.desc')).data || [];
      // Embute o solicitante (nome/papel/PIX) para a conferência do admin.
      // Embute dados de pagamento: PIX pessoal (equipe) OU PIX da empresa (parceiro-cliente B2B).
      const pendentes = (await db("saldo_lancamentos?status=eq.solicitado&order=criado_em.asc&select=*,perfis(nome,role,chave_pix,cnpj,razao_social,pj_chave_pix)")).data || [];
      // Marca quais solicitações já passaram do corte (elegíveis para a liberação de HOJE,
      // se hoje for dia 10) — o admin vê o que pode pagar neste dia 10.
      const corte = corteHojeBahia();
      const hojeDia = ehDiaPagamento();
      for (const p of pendentes) p.elegivel_hoje = hojeDia && new Date(p.criado_em) <= corte;
      // Fila de saques de parceiro AGUARDANDO validação da PJ (analista/dono liberam ou reprovam
      // após conferir contrato social + quadro societário). Não é pagável enquanto não aprovado.
      const em_validacao_pj = (await db("saldo_lancamentos?status=eq.aguardando_pj&tipo=eq.saque&order=criado_em.asc&select=id,user_id,valor,descricao,criado_em,perfis(nome,role,cnpj,razao_social,pj_chave_pix,pj_validada_via,identidade_validada)")).data || [];
      return json({ saldos, pendentes, em_validacao_pj, hoje_dia_pagamento: hojeDia, proxima_liberacao: proximaLiberacao().toISOString() });
    }

    // Analítico de UM beneficiário: cada crédito (honorário/comissão) com o valor da
    // VENDA que o originou e o REPASSE, para a conferência antes de liberar o saque.
    if (url.searchParams.get('analitico') === '1') {
      if (role !== 'admin') return forbidden();
      const uid = url.searchParams.get('user_id') || '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uid)) return json({ error: 'user_id inválido' }, 400);
      const creditos = (await db(`saldo_lancamentos?user_id=eq.${uid}&tipo=in.(honorario_exito,comissao_venda)&order=criado_em.desc&select=tipo,valor,origem_tipo,origem_id,descricao,criado_em,status`)).data || [];
      const arremIds = [...new Set(creditos.filter(c => c.tipo === 'honorario_exito' && c.origem_id).map(c => c.origem_id))];
      const comIds  = [...new Set(creditos.filter(c => c.tipo === 'comissao_venda' && c.origem_id).map(c => c.origem_id))];
      const arremMap = {}, comMap = {};
      if (arremIds.length) {
        const rows = (await db(`arrematacoes?id=in.(${arremIds.join(',')})&select=id,valor_arrematado`)).data || [];
        for (const r of rows) arremMap[r.id] = Number(r.valor_arrematado || 0);
      }
      if (comIds.length) {
        const rows = (await db(`comissoes?gateway_payment_id=in.(${comIds.map(encodeURIComponent).join(',')})&select=gateway_payment_id,valor_base,percentual,referencia`)).data || [];
        for (const r of rows) comMap[r.gateway_payment_id] = r;
      }
      const linhas = creditos.map(c => ({
        data: c.criado_em, tipo: c.tipo, descricao: c.descricao, status: c.status,
        repasse: Number(c.valor || 0),
        venda: c.tipo === 'honorario_exito' ? (arremMap[c.origem_id] ?? null) : (comMap[c.origem_id]?.valor_base ?? null),
        percentual: c.tipo === 'comissao_venda' ? (comMap[c.origem_id]?.percentual ?? null) : null,
        referencia: c.tipo === 'comissao_venda' ? (comMap[c.origem_id]?.referencia ?? null) : null,
      }));
      const totalRepasse = linhas.reduce((s, l) => s + (l.repasse > 0 ? l.repasse : 0), 0);
      return json({ user_id: uid, linhas, total_repasse: totalRepasse });
    }
    const saldo = await saldoDe(alvoId);
    const saldoALiberar = await aLiberarDe(alvoId);
    const extrato = (await db(`saldo_lancamentos?user_id=eq.${alvoId}&order=criado_em.desc&limit=200&select=*`)).data || [];

    // UM CÉREBRO SÓ (08/08). Esta tela costumava calcular os pré-requisitos por conta
    // própria, "espelhando" a RPC. Espelho não é a coisa: foi exatamente assim que a regra
    // do dono ("Explorador indica, mas só saca sendo pagante") virou letra morta — a tela
    // avisava por `podeReceber()` e o banco decidia por outro caminho, que não bloqueava
    // ninguém. Agora quem responde é `saque_avaliar`, a MESMA função que a RPC obedece e
    // que a auditoria confere. Passamos valor 0 = "o que você diria antes de eu pedir".
    const avR = await rpc('saque_avaliar', { p_user_id: alvoId, p_valor: 0 });
    // Erro do banco não é "não pode sacar": sem isto a tela travava sem motivo (QA 12/10).
    if (!avR.ok || !avR.data || typeof avR.data !== 'object') {
      console.error('[saque] saque_avaliar (GET) falhou:', avR.status, String(JSON.stringify(avR.data)).slice(0, 200));
      return json({ error: 'Não foi possível consultar as regras de saque agora. Tente novamente em instantes.' }, 503);
    }
    const av = avR.data;
    const perfil = (await db(`perfis?id=eq.${alvoId}&select=pj_revalidacao_motivo,cnpj,razao_social,pj_validada_em,pj_revalidacao_pendente`)).data?.[0] || {};

    // Flag INFORMATIVO (não bloqueia): quem não está em plano pago não GANHA comissões
    // novas — mas o parceiro GRÁTIS agora ganha (regra comissao.gratis_ganha).
    const naoGanhaNovas = !podeReceber(alvoRole) && alvoRole !== 'explorador';
    return json({ saldo, saldo_a_liberar: saldoALiberar, extrato, proxima_liberacao: proximaLiberacao().toISOString(),
      nao_ganha_novas: naoGanhaNovas,
      saque_manual: await saqueManualAberto(),
      // Empresa esperando conferência manual (só no modo suporte: quem decide é a equipe).
      empresa_a_conferir: verComoId && perfil.cnpj && (!perfil.pj_validada_em || perfil.pj_revalidacao_pendente)
        ? { cnpj: perfil.cnpj, razao_social: perfil.razao_social || null } : null,
      pj_pendente: !!av.pj_pendente, pj_revalidar: !!av.pj_revalidar,
      pj_revalidacao_motivo: perfil.pj_revalidacao_motivo || null,
      // Teto do mês: desde 16/10 governa só o PLANO PAGO (acima dele). A nota fiscal vale para
      // TODO saque (`saque.exige_nf_sempre`) — os nomes `*_sem_nf` ficaram por compatibilidade.
      teto_sem_nf: av.teto ?? null,
      ja_sacado_na_janela: av.ja_sacado_na_janela ?? 0,
      disponivel_sem_nf: av.disponivel_sem_nf ?? null,
      exige_nf_sempre: av.exige_nf !== false,
      saque_habilitado: !!av.permitido,
      faltando: av.faltando || [],
      motivo: av.permitido ? null : (av.motivo || null) });
  }

  // ── POST: solicitar saque ────────────────────────────────────────────────
  if (req.method === 'POST') {
    if (!(await saqueManualAberto())) return json({ error: MSG_AUTOMATICO, somente_automatico: true }, 409);
    let body; try { body = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); }
    const valor = Math.round(Number(body.valor) * 100) / 100;
    if (!valor || valor <= 0) return json({ error: 'Valor inválido' }, 400);

    // QUEM DECIDE É O AVALIADOR (08/08). Antes, esta rota refazia à mão as checagens de KYC
    // e PJ antes de chamar a RPC — mais um espelho, mais uma chance de divergir. Agora ela
    // só PERGUNTA. Todas as travas (cadastro, KYC, PJ, teto do mês, nota fiscal) vivem em
    // `saque_avaliar`, e a RPC reavalia sob advisory lock antes de reservar o valor.
    const avR = await rpc('saque_avaliar', { p_user_id: user.id, p_valor: valor });
    if (!avR.ok || !avR.data || typeof avR.data !== 'object') {
      console.error('[saque] saque_avaliar (POST) falhou:', avR.status, String(JSON.stringify(avR.data)).slice(0, 200));
      return json({ error: 'Não foi possível validar o saque agora. Tente novamente em instantes.' }, 503);
    }
    const av = avR.data;

    // Equipe operacional e parceiro já liberado: caminho direto.
    if (av.permitido) {
      const r = await rpc('solicitar_saque_ledger', { p_user_id: user.id, p_valor: valor });
      if (!r.ok) return json({ error: 'Erro ao solicitar saque', detail: r.data }, 500);
      if (!r.data?.ok) return json({ error: r.data?.error || 'Não foi possível solicitar o saque', ...r.data }, 400);
      await logSaque(user.id, 'saque', `Saque solicitado — R$ ${valor.toFixed(2)}`, { valor });
      return json({ ok: true, saldo_restante: r.data.saldo_restante }, 201);
    }

    // Falta assinar (acima do teto) ou falta a nota fiscal deste saque. `falta_nf`, e não
    // `exige_nf`: desde 16/10 a nota é exigida SEMPRE, então `exige_nf` vem true em toda recusa
    // (até de cadastro incompleto) e mandaria tudo para esta resposta.
    if (av.precisa_assinar || av.falta_nf) {
      return json({
        error: av.motivo,
        acima_do_teto: !!av.acima_do_teto,
        precisa_assinar: !!av.precisa_assinar,
        exige_nf: !!av.falta_nf,
        nf_em_revisao: !!av.nf_em_revisao,
        teto: av.teto, ja_sacado_na_janela: av.ja_sacado_na_janela,
        disponivel_sem_nf: av.disponivel_sem_nf,
        // `nf_valor_exigido` e `total_do_mes` vinham do `saque_avaliar` e eram DESCARTADOS aqui
        // (10/08). A tela lia `data.nf_valor_exigido` — campo que nunca chegava — e caía no
        // fallback `|| valor`, pedindo a nota do PEDIDO em vez da do INTEGRAL do mês, ao
        // contrário do que o próprio comentário dela dizia.
        // (O motor no banco está correto e sempre esteve: ele exige `valor_nf >= total_do_mes`,
        // ou seja, `ja_sacado_na_janela + este pedido` — não dá para escapar fatiando saques.
        // O defeito era só de TRANSPORTE: a regra certa não chegava à tela.)
        nf_valor_exigido: av.nf_valor_exigido ?? av.total_do_mes ?? null,
        total_do_mes: av.total_do_mes ?? null,
      }, 422);
    }

    // Daqui para baixo é só quem está com a PJ pendente — o resto já foi respondido.
    // NÃO filtra mais por "é parceiro-cliente" (08/08): não existe pagamento a pessoa
    // física, então TODA classe passa pela validação da empresa, e a automação do QSA
    // precisa alcançar todas elas.
    if (!av.pj_pendente) {
      return json({ error: av.motivo || 'Não foi possível solicitar o saque', faltando: av.faltando || [] }, 422);
    }

    const perfil = (await db(`perfis?id=eq.${user.id}&select=nome,cpf,cpf_enc,cnpj,razao_social,pj_chave_pix,pj_validada_em,identidade_validada,pj_revalidacao_pendente,pj_revalidacao_motivo`)).data?.[0] || {};

    // 1ª validação do cadastro: tenta a AUTOMAÇÃO (CPF do parceiro no quadro societário/QSA da
    // Receita, grátis). Match → valida e libera; sem match → conferência manual (analista/dono).
    let autoOk = false;
    try {
      const cpf = await cpfDoRegistro(perfil);
      const v = await verificarSocioQSA({ cnpj: perfil.cnpj, cpf, nome: perfil.nome });
      if (v.matched) { await rpc('registrar_pj_validacao_auto', { p_user_id: user.id, p_snapshot: v.snapshot }); autoOk = true; }
    } catch { autoOk = false; } // fail-closed → conferência manual

    if (autoOk) {
      const r = await rpc('solicitar_saque_ledger', { p_user_id: user.id, p_valor: valor });
      if (!r.ok || !r.data?.ok) return json({ error: r.data?.error || 'Não foi possível solicitar o saque', detail: r.data }, 400);
      await abrirChamadoSaquePJ(user, perfil, valor, 'Saque de parceiro liberado pela automação (CPF confere no quadro societário) — supervisão');
      await logSaque(user.id, 'saque', `Saque de parceiro solicitado — R$ ${valor.toFixed(2)} (validação automática QSA)`, { valor, via: 'auto_qsa' });
      return json({ ok: true, saldo_restante: r.data.saldo_restante, via: 'auto_qsa' }, 201);
    }

    // Validação MANUAL: reserva como 'aguardando_pj' (não pagável) e abre chamado p/ analista + dono.
    const r = await rpc('solicitar_saque_pj_pendente', { p_user_id: user.id, p_valor: valor });
    if (!r.ok) return json({ error: 'Erro ao solicitar saque', detail: r.data }, 500);
    if (!r.data?.ok) return json({ error: r.data?.error || 'Não foi possível solicitar o saque', faltando: r.data?.faltando, kyc_pendente: r.data?.kyc_pendente,
      exige_nf: !!r.data?.falta_nf, nf_valor_exigido: r.data?.nf_valor_exigido ?? null, precisa_assinar: !!r.data?.precisa_assinar }, r.data?.falta_nf ? 422 : 400);
    await abrirChamadoSaquePJ(user, perfil, valor, 'Saque de parceiro — CPF não confirmado no quadro societário; conferir contrato social e liberar/reprovar');
    await logSaque(user.id, 'saque', `Saque de parceiro solicitado — R$ ${valor.toFixed(2)} (em validação manual da PJ)`, { valor, em_validacao: true });
    return json({ ok: true, em_validacao: true, saldo_restante: r.data.saldo_restante }, 201);
  }

  // ── PATCH: validação da PJ (analista/dono) + pagamento (admin, só no dia 10) ──
  if (req.method === 'PATCH') {
    let body; try { body = await req.json(); } catch { body = {}; }
    const acao = body.acao;

    // Conferência manual da EMPRESA (29/12): antes só existia presa a um pedido de saque. Sem ela, o sócio
    // que a consulta à Receita não confirma nunca ficaria apto ao repasse automático.
    if (acao === 'validar_empresa') {
      if (role !== 'admin' && role !== 'analista') return forbidden();
      const alvo = String(body.user_id || '');
      if (!/^[0-9a-f-]{36}$/i.test(alvo)) return json({ error: 'user_id inválido' }, 400);
      if (alvo === user.id) return json({ error: 'Outra pessoa da equipe precisa conferir a sua empresa.' }, 403);
      const agora = new Date().toISOString();
      // O CNPJ que a pessoa conferiu na tela vai no filtro: se o parceiro trocou no meio, nada é validado.
      const r = await db(`perfis?id=eq.${alvo}&cnpj=eq.${encodeURIComponent(String(body.cnpj || ''))}`, {
        method: 'PATCH', body: JSON.stringify({ pj_validada_em: agora, pj_validada_via: 'manual', pj_validada_por: user.id,
          pj_revalidacao_pendente: false, pj_revalidacao_motivo: null, pj_revalidado_em: agora,
          abandono_inicio_em: null, abandono_avisos: 0, abandono_avisado_em: null }),
      });
      if (!r.ok) { console.error('[saque] validar_empresa HTTP', r.status); return json({ error: 'Erro ao validar a empresa.' }, 500); }
      if (!Array.isArray(r.data) || r.data.length !== 1 || !r.data[0].pj_validada_em) return json({ error: 'A empresa deste parceiro mudou ou não foi gravada. Recarregue e confira de novo.' }, 409);
      await logSaque(alvo, 'saque_pj_aprovado', 'Empresa conferida pela equipe', { validador: user.id });
      return json({ ok: true });
    }

    if (['aprovar_pj', 'pagar', 'pagar_todos'].includes(acao) && !(await saqueManualAberto())) {
      return json({ error: 'O pagamento manual foi encerrado: o repasse ao parceiro é automático, pelo Asaas.', somente_automatico: true }, 409);
    }

    // Validação MANUAL do saque de parceiro (2º+ ou 1º sem match automático).
    // Analista (funcionário) OU dono (admin, supervisiona e pode assumir) liberam ou reprovam.
    if (acao === 'aprovar_pj' || acao === 'reprovar_pj') {
      if (role !== 'admin' && role !== 'analista') return forbidden();
      const idv = url.searchParams.get('id');
      if (!idv || !/^\d+$/.test(idv)) return json({ error: 'id inválido' }, 400);
      if (acao === 'aprovar_pj') {
        const r = await rpc('aprovar_saque_pj', { p_lanc_id: Number(idv), p_validador: user.id, p_via: 'manual' });
        if (!r.ok || !r.data?.ok) return json({ error: r.data?.error || 'Erro ao aprovar' }, 400);
        await logSaque(r.data.user_id, 'saque_pj_aprovado', 'PJ validada, saque liberado para pagamento', { validador: user.id });
        return json({ ok: true });
      }
      const r = await rpc('reprovar_saque_pj', { p_lanc_id: Number(idv), p_motivo: String(body.motivo || '') });
      if (!r.ok || !r.data?.ok) return json({ error: r.data?.error || 'Erro ao reprovar' }, 400);
      await logSaque(r.data.user_id, 'saque_pj_reprovado', String(body.motivo || ''), { validador: user.id });
      return json({ ok: true });
    }

    // Pagamento do saque é só do admin.
    if (role !== 'admin') return forbidden();

    // Liberar TODOS os elegíveis de uma vez (dia 10 + até o corte de 12h).
    if (acao === 'pagar_todos') {
      if (!ehDiaPagamento()) return json({ error: 'Pagamentos de saque são processados apenas no dia 10 de cada mês.' }, 422);
      const corteISO = corteHojeBahia().toISOString();
      const patch = { status: 'sacado', pago_em: new Date().toISOString(), pago_por: user.id };
      if (body.descricao) patch.comprovante_desc = String(body.descricao).slice(0, 500);
      // 19/10: um estorno de comissão que chega entre a solicitação e a sexta deixa o saldo NEGATIVO
      // (o saque pendente já está descontado na view). Quem está negativo fica fora do lote.
      const neg = await db(`saldo_usuarios?saldo_disponivel=lt.-0.005&select=user_id`);
      if (!neg.ok) return json({ error: 'Erro ao conferir saldos antes do lote', detail: neg.data }, 500);
      const negativos = (Array.isArray(neg.data) ? neg.data : []).map(x => x.user_id);
      const filtroNeg = negativos.length ? `&user_id=not.in.(${negativos.join(',')})` : '';
      const r = await db(`saldo_lancamentos?status=eq.solicitado&criado_em=lte.${encodeURIComponent(corteISO)}${filtroNeg}`, {
        method: 'PATCH', body: JSON.stringify(patch), headers: { Prefer: 'return=representation' },
      });
      if (!r.ok) return json({ error: 'Erro ao liberar pagamentos', detail: r.data }, 500);
      const linhas = Array.isArray(r.data) ? r.data : [];
      await Promise.all(linhas.map((l) => logSaque(l.user_id, 'saque_pago', `R$ ${Number(l.valor).toFixed(2)} (lote do dia 10)`, { valor: l.valor, pago_por: user.id, lanc_id: l.id })));
      return json({ ok: true, pagos: linhas.length, retidos_saldo_negativo: negativos.length });
    }

    // Ações individuais precisam do id do lançamento (bigint).
    const id = url.searchParams.get('id');
    if (!id) return json({ error: 'id obrigatório' }, 400);
    if (!/^\d+$/.test(id)) return json({ error: 'id inválido' }, 400);

    if (acao === 'pagar') {
      if (!ehDiaPagamento()) return json({ error: 'Pagamentos de saque são processados apenas no dia 10 de cada mês.' }, 422);
      // Corte do dia 10 ao meio-dia: só paga hoje o que foi solicitado até 12h de HOJE.
      // Solicitação feita depois do corte entra na liberação do mês seguinte.
      const alvo = (await db(`saldo_lancamentos?id=eq.${id}&status=eq.solicitado&select=id,criado_em,user_id`)).data?.[0];
      if (!alvo) return json({ error: 'Solicitação não encontrada ou já processada.' }, 404);
      // 19/10: estorno chegado depois da solicitação deixa o saldo negativo — pagar seria pagar o estornado.
      const sal = await db(`saldo_usuarios?user_id=eq.${alvo.user_id}&select=saldo_disponivel`);
      if (!sal.ok || !Array.isArray(sal.data)) return json({ error: 'Não foi possível conferir o saldo do parceiro. Tente de novo.' }, 500);
      const disp = Number(sal.data[0]?.saldo_disponivel ?? 0);
      if (disp < -0.005) return json({ error: `Saldo do parceiro ficou negativo (R$ ${disp.toFixed(2)}) depois da solicitação — houve estorno. Recuse ou ajuste antes de pagar.` }, 409);
      if (new Date(alvo.criado_em) > corteHojeBahia()) {
        return json({ error: 'Solicitação feita após o corte do dia 10 (12h). Entra na liberação do dia 10 do mês seguinte.' }, 422);
      }
      const patch = { status: 'sacado', pago_em: new Date().toISOString(), pago_por: user.id };
      if (body.comprovante_url) patch.comprovante_url = String(body.comprovante_url).slice(0, 2000);
      if (body.descricao) patch.comprovante_desc = String(body.descricao).slice(0, 500);
      // PROVA DO QUE MUDOU (31/08) — forma #3 do CLAUDE.md, aqui em cima de DINHEIRO.
      // Estas duas ações sobrescreviam o `return=representation` que o helper `db` já traz por
      // padrão (linha 29) e pediam `return=minimal`: abriam mão da prova de propósito. Um PATCH
      // filtrado por `status=eq.solicitado` que não alcança NENHUMA linha é 204 com sucesso —
      // `r.ok` é true e nada mudou.
      //
      // No `pagar` o SELECT logo acima cobre o caso comum, mas continua sendo TOCTOU: se outro
      // admin pagar entre a leitura e a escrita, esta chamada responde "ok" sem gravar, e o
      // `comprovante_url` que veio no corpo some sem aviso.
      // No `recusar` não havia checagem NENHUMA: dava para **"recusar com sucesso" um saque já
      // PAGO** — a tela dizia recusado, e o dinheiro já tinha saído. Nenhum log, nenhum erro.
      const r = await db(`saldo_lancamentos?id=eq.${id}&status=eq.solicitado`, {
        method: 'PATCH', body: JSON.stringify(patch),
      });
      if (!r.ok) return json({ error: 'Erro ao marcar pago' }, 500);
      if (!Array.isArray(r.data) || r.data.length !== 1) return json(await conflitoSaque(id, 'pagar'), 409);
      await logSaque(r.data[0].user_id, 'saque_pago', `R$ ${Number(r.data[0].valor).toFixed(2)}`, { valor: r.data[0].valor, pago_por: user.id, lanc_id: r.data[0].id });
      return json({ ok: true });
    }
    if (acao === 'recusar') {
      const r = await db(`saldo_lancamentos?id=eq.${id}&status=eq.solicitado`, {
        method: 'PATCH', body: JSON.stringify({ status: 'cancelado' }),
      });
      if (!r.ok) return json({ error: 'Erro ao recusar' }, 500);
      if (!Array.isArray(r.data) || r.data.length !== 1) return json(await conflitoSaque(id, 'recusar'), 409);
      await logSaque(r.data[0].user_id, 'saque_recusado', `R$ ${Number(r.data[0].valor).toFixed(2)}`, { valor: r.data[0].valor, recusado_por: user.id, lanc_id: r.data[0].id });
      return json({ ok: true });
    }
    return json({ error: 'acao inválida' }, 400);
  }

  return json({ error: 'Método não permitido' }, 405);
}
