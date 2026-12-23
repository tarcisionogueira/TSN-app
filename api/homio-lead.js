/**
 * POST /api/homio-lead?campanha=<nome> — inscrição vinda da página de lançamento na Homio (11/11).
 *
 * Quem se inscreve na página da Homio ganha uma conta Explorador (plano grátis) aqui, na hora.
 * A conta nasce TRANCADA: senha aleatória, sem aceite dos termos. Ela só abre pelo link de
 * ativação mandado ao e-mail — é a prova de posse do endereço que a regra de #251 exige, porque a
 * Homio não tem como provar que o e-mail digitado é de quem digitou. No primeiro acesso, a pessoa
 * define a senha (/redefinir-senha) e o popup de cadastro incompleto pede cidade e o aceite.
 *
 * Proteções:
 * - segredo no cabeçalho `x-homio-secret` (HOMIO_WEBHOOK_SECRET); sem ele configurado, recusa tudo;
 * - e-mail que JÁ tem conta não é tocado (nem senha, nem plano, nem origem): só fica registrado;
 * - a mesma inscrição repetida (a Homio reenvia em falha) não cria nada de novo;
 * - o link de ativação NUNCA volta na resposta: ele autentica (bug bounty de 19/10).
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { checkRateLimit } from './_rate-limit.js';
import { erroNomeCadastro, normalizarNome } from './_nome.js';
import { erroTelefone, limparTelefone, normalizarTelefoneBR } from './_telefone.js';
import { lerLeadHomio, campanhaDe, segredoConfere, tokenAtivacao, VALIDADE_ATIVACAO_DIAS, veioDeForaDaHomio } from './_homio.js';
import { SUPABASE_URL, SERVICE_KEY, SEGREDO, sb, atualizarLead, enviarEmailAtivacao, avisarHomio } from './_homio-io.js';
import { resolverCampanha } from './_lancamento.js';
import { createHash } from 'node:crypto';

function senhaAleatoria() {
  const b = new Uint8Array(18);
  globalThis.crypto.getRandomValues(b);
  return 'Aa1!' + Buffer.from(b).toString('base64url').slice(0, 20);
}

async function contaPorEmail(email) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?filter=${encodeURIComponent(email)}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
    signal: AbortSignal.timeout(10000),
  });
  // Leitura que FALHOU não é "não existe": seguir criaria conta duplicada ou daria erro confuso.
  if (!r.ok) throw new Error(`busca de conta HTTP ${r.status}`);
  const j = await r.json().catch(() => ({}));
  const lista = Array.isArray(j?.users) ? j.users : [];
  return lista.find((u) => String(u.email || '').toLowerCase() === email) || null;
}

/**
 * 23/12 (dono): rastro de TODA chamada, com o desfecho — inclusive a repetida (que volta `repetido` sem gravar
 * nada em homio_leads) e a recusada (401/400/429/502). Sem isso não dava para saber se um lead que a Meta contou
 * deixou de ser CHAMADO aqui ou foi absorvido/recusado aqui. E-mail só como sha256. Tabela: homio_lead_chamadas.
 * Falha ao gravar o rastro não muda a resposta (a inscrição é o que importa), mas fica no log.
 */
async function registrarChamada(req, status, corpo, duracaoMs) {
  try {
    // 401 vem de quem NÃO tem o segredo: teto próprio para um ataque não encher a tabela.
    if (status === 401 && !(await checkRateLimit('homio-lead:log401', 200, 600_000)).ok) return;
    const lido = lerLeadHomio(req.body);
    const resultado = corpo?.repetido ? `repetido:${corpo.situacao || '?'}`
      : corpo?.situacao ? String(corpo.situacao)
      : `erro:${String(corpo?.error || 'sem corpo').slice(0, 80)}`;
    const r = await sb('homio_lead_chamadas', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({
        status_http: status,
        resultado,
        campanha_param: req.query?.campanha ? String(req.query.campanha).slice(0, 80) : null,
        email_sha256: lido.email ? createHash('sha256').update(lido.email.trim()).digest('hex') : null,
        contact_id: lido.contactId || null,
        utm_source: lido.utm.utm_source || null,
        utm_medium: lido.utm.utm_medium || null,
        utm_campaign: lido.utm.utm_campaign || null,
        utm_content: lido.utm.utm_content || null,
        utm_term: lido.utm.utm_term || null,
        duracao_ms: duracaoMs,
      }),
    });
    if (!r.ok) console.error('[homio-lead] rastro da chamada não gravado', r.status, (await r.text().catch(() => '')).slice(0, 200));
  } catch (e) {
    console.error('[homio-lead] rastro da chamada não gravado', e?.message || e);
  }
}

export default async function handler(req, res) {
  const inicio = Date.now();
  let status = 200;
  // Mesmo `res`, só anotando o que a rota responde (a rota usa apenas res.status().json()). O rastro é gravado
  // ANTES de a resposta sair: a Vercel congela a função quando ela termina, e o que vinha depois do res.json()
  // nunca chegou ao banco (primeiro deploy de 23/12, conferido com uma chamada 401 que não deixou linha).
  const resp = {
    status(c) { status = c; res.status(c); return resp; },
    async json(b) {
      await registrarChamada(req, status, b, Date.now() - inicio);
      return res.json(b);
    },
  };
  try {
    return await tratar(req, resp);
  } catch (e) {
    await registrarChamada(req, 500, { error: String(e?.message || e) }, Date.now() - inicio);
    throw e;
  }
}

async function tratar(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  if (!SUPABASE_URL || !SERVICE_KEY) return res.status(500).json({ error: 'Configuração ausente' });

  const segredo = SEGREDO();
  if (!segredo) {
    console.error('[homio-lead] HOMIO_WEBHOOK_SECRET não configurado — recusando');
    return res.status(503).json({ error: 'Integração não configurada' });
  }
  // Aceita o token em qualquer um dos três cabeçalhos (11/11: o desenvolvedor da página propôs
  // `x-webhook-secret` e `Authorization: Bearer`); o valor é o mesmo HOMIO_WEBHOOK_SECRET.
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const recebido = req.headers['x-homio-secret'] || req.headers['x-webhook-secret'] || bearer;
  if (!segredoConfere(recebido, segredo)) {
    // Rastro da recusa (nunca o valor): qual cabeçalho veio e o tamanho, para diagnosticar a integração.
    const veio = req.headers['x-homio-secret'] ? 'x-homio-secret' : req.headers['x-webhook-secret'] ? 'x-webhook-secret' : bearer ? 'authorization' : 'nenhum';
    console.warn(`[homio-lead] 401: token não confere (cabeçalho: ${veio}, tamanho recebido ${String(recebido || '').length}, esperado ${segredo.length})`);
    return res.status(401).json({ error: 'Não autorizado' });
  }

  // Teto global (todas as chamadas vêm dos servidores da Homio): protege o cadastro em massa
  // se o segredo vazar, sem atrapalhar um lançamento de verdade (600 por 10 min).
  const rl = await checkRateLimit('homio-lead:global', 600, 600_000);
  if (!rl.ok) return res.status(429).json({ error: 'Muitas inscrições seguidas. A Homio tenta de novo.' });

  const lido = lerLeadHomio(req.body);
  if (lido.faltando.length) {
    const chaves = Object.keys(req.body && typeof req.body === 'object' ? req.body : {}).slice(0, 20).join(',');
    console.warn(`[homio-lead] 400: faltando ${lido.faltando.join(',')} (campos recebidos: ${chaves || 'corpo vazio ou não-JSON'})`);
    return res.status(400).json({ error: 'Campos obrigatórios ausentes', faltando: lido.faltando });
  }
  // 12/12: `lancamento` (o que a página da Homio manda sempre) vira a campanha do lançamento VIGENTE — cada lançamento
  // tem a sua, senão quem veio a um não se inscreve no próximo (homio_leads é único por e-mail+campanha).
  const campanha = await resolverCampanha(campanhaDe(req.query?.campanha));
  // 11/12 (dono): conta criada pela IA do WhatsApp (botão do site / contato direto) é do DONO: não vai ao lançador
  // da Homio (Romualdo) nem é avisada à Homio. Só campanha/lançamento entra nesse funil.
  const campanhaPropria = campanha === 'whatsapp';
  // 13/12 (dono): inscrição que não veio da Homio (IA do WhatsApp, anúncio do WhatsApp, fila) também fica fora do
  // funil dela: sem vínculo ao lançador (repasse indevido) e sem aviso à Homio. Ver veioDeForaDaHomio em _homio.js.
  const foraDaHomio = campanhaPropria || veioDeForaDaHomio(lido.utm);
  const { email } = lido;

  // Nome e telefone passam pela MESMA régua do cadastro; o que não passa fica vazio e o popup de
  // cadastro incompleto pede no primeiro acesso (melhor que gravar "Joao" ou celular sem o 9).
  // SÓ O PRIMEIRO NOME BASTA AQUI (dono, 11/11): "para pagamentos precisamos de nome completo, mas para
  // esse cadastro não". O nome entra no perfil mesmo sem sobrenome — desde que seja nome de gente (só
  // letras, sem número, sem cara de empresa). O sobrenome é exigido no checkout, antes de pagar.
  const nomeNorm = normalizarNome(lido.nome);
  const nome = nomeNorm && !erroNomeCadastro(nomeNorm) ? nomeNorm : null;
  const telNorm = normalizarTelefoneBR(lido.telefone).slice(0, 15);
  const telefone = limparTelefone(telNorm) && !erroTelefone(telNorm) ? telNorm : null;

  // ── O lead: uma linha por (e-mail, campanha). Reenvio da Homio cai na mesma linha. ──
  const ex = await sb(`homio_leads?email=eq.${encodeURIComponent(email)}&campanha=eq.${encodeURIComponent(campanha)}&select=*`);
  if (!ex.ok) return res.status(502).json({ error: 'Não foi possível registrar agora. Tente de novo.' });
  let [lead] = await ex.json().catch(() => []);
  if (lead && (lead.situacao === 'conta_criada' || lead.situacao === 'ja_tinha_conta')) {
    return res.status(200).json({ ok: true, repetido: true, situacao: lead.situacao });
  }
  if (!lead) {
    const ins = await sb('homio_leads?on_conflict=email,campanha', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        email, campanha, nome: nome || lido.nome || null, telefone: telefone || lido.telefone || null,
        homio_contact_id: lido.contactId || null, utm: lido.utm, payload: req.body ?? null,
      }),
    });
    if (!ins.ok) {
      console.error('[homio-lead] lead não gravado', ins.status, (await ins.text().catch(() => '')).slice(0, 200));
      return res.status(502).json({ error: 'Não foi possível registrar agora. Tente de novo.' });
    }
    [lead] = await ins.json().catch(() => []);
    if (!lead?.id) return res.status(502).json({ error: 'Não foi possível registrar agora. Tente de novo.' });
  }

  // LANÇADOR DA OPERAÇÃO (04/12, dono): o lead da Homio fica com o lançador como indicante — quem
// é e se vale está em regra_negocio `comercial.lancador_homio` (função homio_vincular_lancador, que
// só troca upline PADRÃO). Best-effort: falha aqui não derruba o cadastro, mas deixa rastro.
async function vincularLancador(userId) {
  if (!userId) return;
  try {
    const r = await sb('rpc/homio_vincular_lancador', { method: 'POST', body: JSON.stringify({ p_user: userId }) });
    if (!r.ok) console.error('[homio-lead] vínculo do lançador HTTP', r.status, (await r.text().catch(() => '')).slice(0, 200));
  } catch (e) { console.error('[homio-lead] vínculo do lançador', e?.message || e); }
}

// ── A conta ──
  let existente;
  try { existente = await contaPorEmail(email); } catch (e) {
    await atualizarLead(lead.id, { situacao: 'erro', erro: String(e.message).slice(0, 300) });
    return res.status(502).json({ error: 'Não foi possível registrar agora. Tente de novo.' });
  }
  let userId = existente?.id || null;
  // Conta que ESTA integração criou numa tentativa anterior que caiu no meio: retoma de onde parou em vez de
  // tratá-la como cliente antigo e nunca mandar a ativação.
  // 13/12 (bug bounty): antes só retomava com o lead em `erro`. Mas a tentativa que caía DEPOIS de criar a conta
  // deixava o lead em `recebido` (tempo esgotado no meio, ou a gravação final falhando), e a nova tentativa — que
  // a própria rota pedia ("Tente de novo") — virava `ja_tinha_conta`: conta com senha aleatória, sem e-mail de
  // ativação, travada para sempre. Aqui o lead nunca está em conta_criada/ja_tinha_conta (esses saíram acima).
  const retomada = !!existente && !['conta_criada', 'ja_tinha_conta'].includes(lead.situacao)
    && existente.user_metadata?.origem_homio === campanha;

  if (userId && !retomada) {
    // Já é cliente: não muda nada na conta. Registra e avisa a Homio para tratar como cliente.
    await atualizarLead(lead.id, { situacao: 'ja_tinha_conta', user_id: userId, erro: null });
    lead = { ...lead, situacao: 'ja_tinha_conta', user_id: userId };
    if (!foraDaHomio) await vincularLancador(userId);   // só se o upline dele ainda for o padrão
    if (!foraDaHomio) await avisarHomio('ja_tinha_conta', lead);
    return res.status(200).json({ ok: true, situacao: 'ja_tinha_conta' });
  }

  // Telefone já usado por outra conta (11/11, 1º teste: o WhatsApp do testador já estava na conta antiga
  // dele). A conta nasce sem telefone e o popup pede outro; fica anotado na inscrição para a equipe ver.
  let telefoneDuplicado = false;
  if (!retomada) {
  const meta = { role: 'explorador', origem_homio: campanha, ...(nome ? { nome } : {}), ...(telefone ? { whatsapp: telefone } : {}) };
  const cRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    // email_confirm: a conta fica inacessível sem o link (senha aleatória que ninguém conhece);
    // abrir o link mandado AO E-MAIL é a confirmação de posse.
    body: JSON.stringify({ email, password: senhaAleatoria(), email_confirm: true, user_metadata: meta }),
    signal: AbortSignal.timeout(10000),
  });
  const cData = await cRes.json().catch(() => ({}));
  if (!cRes.ok) {
    const msg = String(cData?.msg || cData?.error_description || cData?.error || cData?.message || '');
    // Corrida com outro caminho de cadastro do mesmo e-mail: agora a conta existe — trata como já cliente.
    if (/already.*(registered|exists)|been registered|duplicate/i.test(msg)) {
      const u2 = await contaPorEmail(email).catch((e) => { console.error('[homio-lead] releitura da conta falhou', e?.message); return null; });
      await atualizarLead(lead.id, { situacao: 'ja_tinha_conta', user_id: u2?.id || null, erro: null });
      return res.status(200).json({ ok: true, situacao: 'ja_tinha_conta' });
    }
    await atualizarLead(lead.id, { situacao: 'erro', erro: `criação da conta: HTTP ${cRes.status} ${msg}`.slice(0, 300) });
    return res.status(502).json({ error: 'Não foi possível criar a conta agora. Tente de novo.' });
  }
  userId = cData?.id || cData?.user?.id || null;
  } // fim do `if (!retomada)` — a RETOMADA também regrava o perfil (13/12): a falha anterior pode ter sido nele.

  // Perfil: Explorador, senha pendente (dispara o popup de definir senha), SEM aceite dos termos
  // (o popup de cadastro incompleto pede), e a origem do lançamento para medir o funil.
  const u = lido.utm;
  const perfil = {
    id: userId, role: 'explorador', senha_pendente: true, lgpd_aceito: false,
    ...(nome ? { nome } : {}), ...(telefone ? { telefone } : {}),
    ...(lido.cidade && lido.uf ? { endereco_cidade: lido.cidade, endereco_uf: lido.uf } : {}),
    mkt_utm_source: u.utm_source || (campanhaPropria ? 'whatsapp' : 'homio'), mkt_utm_medium: u.utm_medium || null,
    mkt_utm_campaign: u.utm_campaign || campanha, mkt_utm_content: u.utm_content || null,
    mkt_utm_term: u.utm_term || null, mkt_gclid: u.gclid || null, mkt_fbclid: u.fbclid || null,
    mkt_landing: campanhaPropria ? 'whatsapp:ia' : `homio:${campanha}`, mkt_capturado_em: new Date().toISOString(),
  };
  // 14/12: sem nome válido (ex.: 53 letras que não passam na régua) o upsert mandava a linha SEM `nome`, que é NOT NULL:
  // o INSERT do upsert falhava (23502) antes de cair no conflito, e a conta ficava sem ativação. O perfil já existe (o
  // trigger handle_new_user cria junto com a conta), então nesse caso é PATCH — e 0 linhas alteradas é falha.
  const gravarPerfil = async (corpo) => {
    if (corpo.nome) {
      return sb('perfis?on_conflict=id', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(corpo),
      });
    }
    const { id, ...resto } = corpo;
    const r = await sb(`perfis?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(resto),
    });
    if (!r.ok) return r;
    const linhas = await r.json().catch(() => []);
    return linhas.length ? r : { ok: false, status: 404, text: async () => 'perfil inexistente para atualizar' };
  };
  // 13/12 (bug bounty): perfil que não gravou NÃO segue para `conta_criada`. O perfil que sobra é o do trigger
  // handle_new_user, com `senha_pendente = false` (o default): o link de ativação mandava ao login com "sua conta já
  // está ativa, entre com a senha que você criou" (senha que ninguém criou) e o cron avisava `conta_ativada` à Homio.
  // Agora o lead fica em `erro` e a próxima tentativa RETOMA (acima) e regrava o perfil.
  let falhaPerfil = null;
  try {
    let rp = await gravarPerfil(perfil);
    if (rp.status === 409 && perfil.telefone) {
      // Índice único de telefone: WhatsApp já usado por outra conta. Grava o resto sem ele.
      const { telefone: _t, ...semTel } = perfil;
      rp = await gravarPerfil(semTel);
      telefoneDuplicado = true;
    }
    if (!rp.ok) falhaPerfil = `perfil não gravado: HTTP ${rp.status} ${(await rp.text().catch(() => '')).slice(0, 200)}`;
  } catch (e) { falhaPerfil = `perfil não gravado: ${e?.message || e}`; }
  if (falhaPerfil) {
    console.error('[homio-lead]', lead.id, falhaPerfil);
    await atualizarLead(lead.id, { situacao: 'erro', user_id: userId, erro: falhaPerfil.slice(0, 300) });
    return res.status(502).json({ error: 'Conta criada, perfil não registrado. Tente de novo.' });
  }
  if (!foraDaHomio) await vincularLancador(userId);

  const tok = tokenAtivacao(lead.id, segredo);
  const expira = new Date(Date.now() + VALIDADE_ATIVACAO_DIAS * 86400000).toISOString();
  const okGrav = await atualizarLead(lead.id, {
    situacao: 'conta_criada', user_id: userId, conta_nova: true,
    erro: telefoneDuplicado ? 'aviso: WhatsApp já usado por outra conta — conta criada sem telefone (o popup pede outro)' : null,
    token_hash: tok.hash, token_expira_em: expira,
  });
  lead = { ...lead, situacao: 'conta_criada', user_id: userId, conta_nova: true, token_hash: tok.hash, token_expira_em: expira };
  if (!okGrav) {
    // Sem o hash no banco o link não abriria: não manda e-mail que levaria a "link inválido".
    // 13/12: marca `erro` (melhor esforço — a gravação acabou de falhar, pode falhar de novo; se falhar, o lead fica
    // em `recebido`, que a retomada acima também cobre agora).
    if (!(await atualizarLead(lead.id, { situacao: 'erro', user_id: userId, erro: 'conta criada, ativação não registrada (gravação do token falhou)' }))) {
      console.error('[homio-lead] lead', lead.id, 'nem a marcação de erro gravou: fica na situação anterior (a retomada cobre)');
    }
    return res.status(502).json({ error: 'Conta criada, ativação não registrada. Tente de novo.' });
  }

  const em = await enviarEmailAtivacao(lead);
  if (!foraDaHomio) await avisarHomio('conta_criada', lead);
  return res.status(200).json({ ok: true, situacao: 'conta_criada', email_ativacao: em.ok ? 'enviado' : (em.enfileirado ? 'enfileirado' : 'falhou') });
}
