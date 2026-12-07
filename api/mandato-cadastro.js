/**
 * POST /api/mandato-cadastro — o cliente que abriu o link do MANDATO PARA ARREMATAR (gerado por
 * `gerarMandatoImovel`, api/_termo-assessoria.js) vira cliente da plataforma ANTES de assinar (07/12, dono):
 *
 *   1. confere o link (aguardando assinatura, `produto_tipo = 'mandato_arrematacao'`, ainda sem dono)
 *   2. exige a prova de posse do e-mail (código de 6 dígitos, api/codigo-email.js) — sem ela, qualquer
 *      um com o link amarraria o mandato e uma conta ao e-mail de outra pessoa (#251)
 *   3. conta: usa a que já existe com esse e-mail, ou cria uma EXPLORADOR (confirmada, senha aleatória
 *      + `senha_pendente`, LGPD aceita agora). Nunca muda o papel de quem já tem conta.
 *   4. abre (ou reaproveita) o CASO deste cliente para este imóvel = a operação
 *   5. passa o documento para `arrematacao`/caso (o mesmo vínculo da procuração gerada pela equipe) e
 *      cria o contrato pendente, que `assinar-contrato` marca como assinado logo em seguida
 *   6. conta NOVA: devolve um código de recuperação para a pessoa criar a senha na sequência
 *
 * Body: { token, tipo_pessoa, dados: { nome|razao_social, cpf|cnpj, email, telefone }, lgpd: true, comprovante }
 * Público (o signatário é anônimo). Rate limit por IP. Repetir com o mesmo e-mail é seguro (idempotente).
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { checkRateLimit, getIP } from './_rate-limit.js';
import { comprovanteValido, ERRO_SEM_COMPROVANTE } from './_comprovante-email.js';
import { hashCpf, encryptCpf } from './_cpf.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const APP_URL = 'https://www.bidprobrasil.com.br';

const H = () => ({ apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' });
const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: { ...H(), ...(opts.headers || {}) }, signal: AbortSignal.timeout(10000) });
const authAdmin = (path, opts = {}) => fetch(`${SUPABASE_URL}/auth/v1/admin/${path}`, { ...opts, headers: { ...H(), ...(opts.headers || {}) }, signal: AbortSignal.timeout(10000) });

function senhaAleatoria() {
  return 'Aa1!' + crypto.randomBytes(18).toString('base64url').slice(0, 20);
}

async function contaPorEmail(email) {
  const r = await authAdmin(`users?filter=${encodeURIComponent(email)}`);
  // Leitura que FALHOU não é "não existe": seguir criaria conta duplicada.
  if (!r.ok) throw new Error(`busca de conta HTTP ${r.status}`);
  const j = await r.json().catch(() => ({}));
  return (Array.isArray(j?.users) ? j.users : []).find((u) => String(u.email || '').toLowerCase() === email) || null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!SUPABASE_URL || !SERVICE_KEY) return res.status(500).json({ error: 'Configuração ausente' });
  if (!(await checkRateLimit(`mandato-cadastro:${getIP(req)}`, 8, 10 * 60_000)).ok) {
    return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' });
  }

  const b = req.body || {};
  const token = String(b.token || '').trim();
  const d = (b.dados && typeof b.dados === 'object') ? b.dados : {};
  const email = String(d.email || '').trim().toLowerCase();
  const pj = b.tipo_pessoa === 'pj';
  const nome = String((pj ? d.razao_social : d.nome) || '').trim().slice(0, 160);
  const cpf = pj ? '' : String(d.cpf || '').replace(/\D/g, '');
  const telefone = String(d.telefone || '').replace(/\D/g, '').slice(0, 15) || null;

  if (!/^[a-f0-9]{20,80}$/i.test(token)) return res.status(400).json({ error: 'Link inválido.' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'E-mail inválido.' });
  if (!nome) return res.status(400).json({ error: 'Informe o nome.' });
  if (b.lgpd !== true) return res.status(400).json({ error: 'É preciso autorizar o uso dos dados (LGPD) para continuar.' });
  if (!comprovanteValido(b.comprovante, email)) return res.status(400).json(ERRO_SEM_COMPROVANTE);

  // 1) O link
  const rC = await sb(`contratos_link?token=eq.${encodeURIComponent(token)}&select=id,status,expira_em,produto_tipo,produto_id,arremate_imovel_id,arremate_user_id,criado_por&limit=1`);
  if (!rC.ok) return res.status(503).json({ error: 'Não consegui ler o documento agora. Tente de novo.' });
  const [contrato] = await rC.json().catch(() => []);
  if (!contrato) return res.status(404).json({ error: 'Documento não encontrado.' });
  if (!['aguardando', 'aguardando_assinatura'].includes(contrato.status)) return res.status(409).json({ error: 'Este documento não está mais disponível para assinatura.' });
  if (contrato.expira_em && new Date(contrato.expira_em) < new Date()) return res.status(410).json({ error: 'Link de assinatura expirado.' });

  // 3) A conta (antes de olhar o dono do link: a repetição do mesmo cliente precisa do id dele)
  let usuario;
  try { usuario = await contaPorEmail(email); } catch (e) {
    console.error('[mandato-cadastro] busca de conta', e?.message || e);
    return res.status(503).json({ error: 'Não consegui verificar o seu cadastro agora. Tente de novo.' });
  }

  // Link já amarrado: só segue se for o MESMO cliente repetindo (rede caiu entre este passo e a assinatura).
  if (contrato.arremate_user_id) {
    if (contrato.produto_tipo === 'arrematacao' && usuario?.id === contrato.arremate_user_id) {
      return res.status(200).json({ ok: true, jaVinculado: true, casoId: contrato.produto_id, contaNova: false });
    }
    return res.status(409).json({ error: 'Este mandato já foi vinculado a outro cliente. Peça um novo link à equipe BidPro.' });
  }
  if (contrato.produto_tipo !== 'mandato_arrematacao' || !contrato.arremate_imovel_id) {
    return res.status(400).json({ error: 'Este documento não é um mandato de arrematação.' });
  }

  const agora = new Date().toISOString();
  let contaNova = false;
  if (!usuario) {
    const meta = { nome, role: 'explorador', lgpd_aceito: true, lgpd_data: agora, origem: 'mandato_arrematacao' };
    const cRes = await authAdmin('users', { method: 'POST', body: JSON.stringify({ email, password: senhaAleatoria(), email_confirm: true, user_metadata: meta }) });
    const cData = await cRes.json().catch(() => ({}));
    if (!cRes.ok) {
      const msg = String(cData?.msg || cData?.error_description || cData?.error || cData?.message || '');
      if (/already.*(registered|exists)|been registered|duplicate/i.test(msg)) {
        usuario = await contaPorEmail(email).catch((e) => { console.error('[mandato-cadastro] releitura da conta', e?.message || e); return null; });
      }
      if (!usuario) {
        console.error('[mandato-cadastro] criação da conta', cRes.status, msg);
        return res.status(502).json({ error: 'Não foi possível criar a sua conta agora. Tente de novo.' });
      }
    } else {
      usuario = { id: cData?.id || cData?.user?.id };
      contaNova = true;
    }
    if (!usuario?.id) return res.status(502).json({ error: 'Falha ao criar a conta.' });
  }
  const userId = usuario.id;

  // Perfil: só a conta NOVA ganha papel/dados; quem já é cliente não tem nada sobrescrito.
  if (contaNova) {
    const [cpf_hash, cpf_enc] = cpf.length === 11 ? await Promise.all([hashCpf(cpf), encryptCpf(cpf)]) : [null, null];
    const perfil = {
      id: userId, nome, role: 'explorador', senha_pendente: true, lgpd_aceito: true, lgpd_data: agora,
      ...(cpf_hash ? { cpf_hash, cpf_enc } : {}), ...(telefone ? { telefone } : {}),
      mkt_landing: 'mandato_arrematacao', mkt_capturado_em: agora,
    };
    const gravar = (corpo) => sb('perfis?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(corpo) });
    let rp = await gravar(perfil);
    // Índice único de telefone/CPF: já usado por outra conta → grava o resto sem eles (a equipe vê no audit).
    if (rp.status === 409) {
      const { telefone: _t, cpf_hash: _h, cpf_enc: _e, ...semUnicos } = perfil;
      rp = await gravar(semUnicos);
    }
    if (!rp.ok) {
      console.error('[mandato-cadastro] perfil', rp.status, (await rp.text().catch(() => '')).slice(0, 200));
      return res.status(502).json({ error: 'Conta criada, mas o perfil não foi gravado. Tente de novo em instantes.' });
    }
  }

  // 4) A operação: caso deste cliente para este imóvel (reaproveita se já houver)
  const imovelId = contrato.arremate_imovel_id;
  const rCaso = await sb(`casos?cliente_id=eq.${userId}&imovel_id=eq.${encodeURIComponent(imovelId)}&select=id&order=created_at.desc&limit=1`);
  if (!rCaso.ok) return res.status(503).json({ error: 'Não consegui abrir a operação agora. Tente de novo.' });
  let [caso] = await rCaso.json().catch(() => []);
  if (!caso) {
    const rI = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=endereco,cidade,estado,valor_minimo,valor_avaliacao,modalidade&limit=1`);
    if (!rI.ok) return res.status(503).json({ error: 'Não consegui ler o imóvel agora. Tente de novo.' });
    const [im] = await rI.json().catch(() => []);
    const novo = await sb('casos', {
      method: 'POST', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        cliente_id: userId, imovel_id: imovelId,
        imovel_endereco: [im?.endereco, im?.cidade, im?.estado].filter(Boolean).join(', ') || null,
        imovel_valor: im?.valor_minimo || im?.valor_avaliacao || null,
        status_etapa: 'analise_solicitada',
        tipo_leilao: im?.modalidade === 'judicial' ? 'judicial' : /^venda_(direta|online)$/.test(im?.modalidade || '') ? 'venda_direta' : 'extrajudicial',
      }),
    });
    if (!novo.ok) {
      console.error('[mandato-cadastro] caso', novo.status, (await novo.text().catch(() => '')).slice(0, 200));
      return res.status(502).json({ error: 'Não consegui abrir a operação agora. Tente de novo.' });
    }
    [caso] = await novo.json().catch(() => []);
    if (!caso?.id) return res.status(502).json({ error: 'A operação não voltou do banco.' });
  }

  // 5) Documento → operação. Condicional a "ainda sem dono": dois envios simultâneos não amarram duas pessoas.
  const rVinc = await sb(`contratos_link?id=eq.${contrato.id}&arremate_user_id=is.null`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ arremate_user_id: userId, produto_tipo: 'arrematacao', produto_id: caso.id, assinante_email: email, assinante_nome: nome }),
  });
  const vinc = rVinc.ok ? await rVinc.json().catch(() => []) : [];
  if (!rVinc.ok || !vinc.length) {
    console.error('[mandato-cadastro] vínculo do documento', rVinc.status, vinc.length);
    return res.status(409).json({ error: 'Não consegui vincular o mandato à sua operação. Recarregue a página e tente de novo.' });
  }
  const rPend = await sb('contratos_pendentes?on_conflict=user_id,produto_tipo,produto_id', {
    method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: userId, produto_tipo: 'arrematacao', produto_id: caso.id, contrato_link_id: contrato.id,
      status: 'aguardando', expira_em: new Date(Date.now() + 30 * 86400000).toISOString() }),
  });
  if (!rPend.ok) console.error('[mandato-cadastro] contrato pendente', rPend.status); // o documento já está vinculado; o bloqueio é reforço

  const rAud = await sb('audit_logs', { method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ acao: 'mandato_cadastro', ip: getIP(req), sucesso: true,
      detalhes: { contrato_id: contrato.id, user_id: userId, caso_id: caso.id, imovel_id: imovelId, conta_nova: contaNova } }) }).catch((e) => ({ ok: false, status: e?.message }));
  if (!rAud.ok) console.error('[mandato-cadastro] audit_logs', rAud.status);

  // 6) Conta nova: código de recuperação para criar a senha logo após assinar (posse do e-mail já provada).
  let th = null;
  if (contaNova) {
    try {
      const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
      const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo: `${APP_URL}/#/redefinir-senha` } });
      if (error) console.error('[mandato-cadastro] generateLink', error.message);
      th = data?.properties?.hashed_token || null;
    } catch (e) { console.error('[mandato-cadastro] generateLink lançou', e?.message || e); }
  }

  return res.status(200).json({ ok: true, casoId: caso.id, contaNova, th });
}
