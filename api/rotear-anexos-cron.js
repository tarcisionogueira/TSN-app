/**
 * /api/rotear-anexos-cron — leva o e-mail com anexo ao lugar certo (lote ou caso) e confirma ao remetente.
 * Arena de 02/12 (pedido do dono: "e-mail com documento deve ter direcionamento e resposta automática").
 *
 * Roda de hora em hora, DEPOIS do arquivar-anexos-email-cron (:25) e ANTES do caso-documentos-cron (:40): só trabalha
 * com anexo já guardado no nosso storage, então não baixa nada nem gasta nada — aponta para o MESMO arquivo.
 *
 * Para cada e-mail de entrada com anexo e sem `roteamento_status` (60 dias para trás — o primeiro passe é o backfill):
 *   spam → ruido · já ligado a caso → ja_roteado · virou chamado → atendimento · e o resto passa pelo roteador PURO
 *   (api/_roteador-anexos.js), que só aceita destino com prova emitida por nós (resposta do leiloeiro já gravada,
 *   ou fio de um envio nosso com o mesmo imóvel no assunto).
 *   destino caso → liga email_caixa.caso_id (o caso-documentos-cron classifica e organiza a pasta);
 *   destino lote → imovel_anexos apontando para o arquivo guardado (parecer/laudo/outro ficam só para a equipe —
 *   a RLS só mostra matrícula/edital/regras a cliente);
 *   sem prova → triagem (view email_triagem). Nada some calado: todo e-mail termina com um status e um motivo.
 *
 * CONFIRMAÇÃO AO REMETENTE: só para quem NÓS escrevemos (o remetente tem que estar entre os destinatários do nosso
 * envio, ou ser o destinatário do pedido ao leiloeiro), só para e-mail recente (< 48 h: o backfill não responde
 * nada), uma por conversa (email_autoresposta, gravada ANTES do envio) e no máximo 30 por dia — sem conseguir
 * contar, não envia. `?seco=1` mostra as decisões sem gravar nem enviar.
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import { isCronAuthorized } from './_auth.js';
import { rotearEmailComAnexo, anexoEhEnfeite } from './_roteador-anexos.js';
import { enviarEmail } from './_email.js';
import { RE_ASSUNTO_SERVICO, avisarDono } from './_cartorio-servicos.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const ADMIN_EMAIL  = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const BASE         = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
const LOTE = 40;
const TETO_DIA = 30;
const RECENTE_MS = 48 * 3600_000;
const ESPERA_ARQUIVO_MS = 3 * 86400_000;

const hdr = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: { ...hdr, ...(opts.headers || {}) } });
async function ler(path) {
  const r = await sb(path);
  if (!r.ok) throw new Error(`leitura ${path.split('?')[0]} HTTP ${r.status}`);
  return r.json();
}
const enc = encodeURIComponent;
const enderecos = (v) => [].concat(v || []).map((x) => String(x || '').toLowerCase().replace(/^cc:/, '').match(/[^\s<>,;]+@[^\s<>,;]+/)?.[0]).filter(Boolean);

function tipoPeloNome(nome) {
  const n = String(nome || '').toLowerCase();
  if (/matr[ií](c|mov)/.test(n)) return 'matricula';
  if (/edital/.test(n)) return 'edital';
  if (/laudo|avalia/.test(n)) return 'laudo';
  return 'outro';
}

// Grava o desfecho; sem linha devolvida = não gravou (RLS/filtro), e isso é erro, não sucesso.
async function marcar(id, status, roteamento, extra = {}) {
  const r = await sb(`email_caixa?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ roteamento_status: status, roteamento, roteado_em: new Date().toISOString(), ...extra }) });
  const linhas = r.ok ? await r.json().catch(() => []) : [];
  if (!linhas.length) throw new Error(`marcar ${status} não gravou (HTTP ${r.status})`);
}

async function provaDoFio(m) {
  if (!m.resposta_de) return null;
  const [saida] = await ler(`email_caixa?id=eq.${m.resposta_de}&select=resend_email_id,assunto,para,cc,caixa,de_email,message_id,referencias&limit=1`);
  if (!saida?.resend_email_id) return null;
  const [ce] = await ler(`caso_emails_enviados?resend_id=eq.${enc(saida.resend_email_id)}&select=imovel_id,caso_id,destino&limit=1`);
  if (!ce?.imovel_id && !ce?.caso_id) return null;
  let casoId = ce.caso_id || null;
  if (!casoId && ce.imovel_id) {
    const [c] = await ler(`casos?imovel_id=eq.${enc(ce.imovel_id)}&select=id&order=created_at.desc&limit=1`);
    casoId = c?.id || null;
  }
  return { assunto: saida.assunto, imovel_id: ce.imovel_id || null, caso_id: casoId, destino: ce.destino, saida };
}

async function confirmar({ m, chave, contatos, salvos, seco, res }) {
  if (seco || !salvos.length) return;
  if (Date.now() - Date.parse(m.criado_em) > RECENTE_MS) return;                 // backfill: nunca responde
  const de = String(m.de_email || '').toLowerCase();
  if (!de || /^(no-?reply|notifications?|mailer-daemon|postmaster|donotreply)@/.test(de)) return;
  if (!contatos.includes(de)) { res.confirmacoes_puladas.push({ id: m.id, motivo: 'remetente não é o contato que escrevemos' }); return; }
  const hoje = new Date(); hoje.setUTCHours(0, 0, 0, 0);
  const rc = await sb(`email_autoresposta?criado_em=gte.${hoje.toISOString()}&select=chave`, { headers: { Prefer: 'count=exact', Range: '0-0' } });
  const usados = rc.ok ? Number((rc.headers.get('content-range') || '').split('/')[1]) : NaN;
  if (!Number.isFinite(usados)) { res.confirmacoes_puladas.push({ id: m.id, motivo: 'teto diário ilegível — não envia' }); return; }
  if (usados >= TETO_DIA) { res.confirmacoes_puladas.push({ id: m.id, motivo: 'teto diário atingido' }); return; }
  // Trava ANTES do envio: a segunda rodada (ou a reentrega) bate aqui e não manda de novo.
  const ri = await sb('email_autoresposta', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
    body: JSON.stringify({ chave, email_id: m.id, destinatario: de }) });
  const travou = ri.ok ? await ri.json().catch(() => []) : [];
  if (!travou.length) return;                                                     // já confirmado nesta conversa
  const lista = salvos.map((s) => `• ${s}`).join('\n');
  const texto = `Prezados,\n\nConfirmamos o recebimento dos arquivos abaixo, referentes a "${String(m.assunto || '').replace(/^(\s*(re|res|enc|fw|fwd)\s*:\s*)+/i, '')}":\n\n${lista}\n\nEles já foram encaminhados à equipe responsável. Caso falte algum documento, entraremos em contato.\n\nObrigado!\n\nTarcísio Nogueira\nBidPro Brasil`;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const r = await enviarEmail({
    to: de,
    subject: `Re: ${String(m.assunto || '').replace(/^(\s*(re|res|enc|fw|fwd)\s*:\s*)+/i, '')}`.slice(0, 250),
    text: texto,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;color:#1e293b;white-space:pre-wrap;line-height:1.6">${esc(texto)}</div>`,
    headers: m.message_id ? { 'In-Reply-To': m.message_id, References: m.message_id, 'Auto-Submitted': 'auto-replied' } : { 'Auto-Submitted': 'auto-replied' },
    idempotencyKey: `autoresp:${chave}`.slice(0, 250),
    meta: { tipo: 'confirmacao_recebimento_documentos' },
  });
  const rs = await sb(`email_autoresposta?chave=eq.${enc(chave)}`, { method: 'PATCH', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ status: r.ok ? 'enviada' : 'falhou', erro: r.ok ? null : String(r.error || 'falha').slice(0, 300) }) });
  if (!rs.ok) console.error('[rotear-anexos] status da confirmação não gravou', chave, rs.status);
  res.confirmacoes.push({ id: m.id, para: de, ok: !!r.ok, erro: r.ok ? null : r.error || null });
}

async function gravarNoLote(m, imovelId, roleCriador, seco) {
  const salvos = [], ignorados = [], falhas = [];
  for (const [idx, a] of (m.anexos || []).entries()) {
    if (anexoEhEnfeite({ nome: a?.nome, content_type: a?.content_type, tamanho_bytes: Number(a?.tamanho) })) { ignorados.push(a?.nome); continue; }
    if (!a?.arquivo) { falhas.push(`${a?.nome}: sem arquivo guardado`); continue; }
    const origem = `email-caixa:${m.id}:${idx}`;
    if (seco) { salvos.push(a.nome); continue; }
    const [ja] = await ler(`imovel_anexos?imovel_id=eq.${enc(imovelId)}&origem_url=eq.${enc(origem)}&select=id&limit=1`);
    if (ja) { salvos.push(a.nome); continue; }
    const linha = {
      imovel_id: imovelId, tipo: tipoPeloNome(a.nome), nome: String(a.nome || 'documento').slice(0, 160),
      storage_path: a.arquivo, origem_url: origem, tamanho_kb: Number(a.tamanho) ? Math.round(Number(a.tamanho) / 1024) : null,
      role_criador: roleCriador, arrematado: false,
      descricao: { advogado: 'Recebido do advogado por e-mail (roteado automaticamente)', equipe: 'Recebido por e-mail e ligado ao lote na triagem' }[roleCriador] || 'Recebido do leiloeiro por e-mail (roteado automaticamente)',
    };
    let ins = await sb('imovel_anexos', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(linha) });
    // O lote já tem esse tipo (único por lote p/ matrícula/edital): guarda como 'outro' sem sobrescrever.
    if (ins.status === 409) ins = await sb('imovel_anexos', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ ...linha, tipo: 'outro' }) });
    const [g] = ins.ok ? await ins.json().catch(() => []) : [];
    if (g?.id) salvos.push(a.nome); else falhas.push(`${a.nome}: imovel_anexos HTTP ${ins.status}`);
  }
  return { salvos, ignorados, falhas };
}

/**
 * COMPROVANTE DO BOLETO DA ONR (22/12, dono): o e-mail do boleto pede "responda com o comprovante". A resposta traz
 * "serviço de cartório #N" no assunto; só vale se o remetente for a pessoa a quem mandamos (ou alguém da equipe).
 * Cada anexo vira `comprovante_cartorio` do lote e entra em cartorio_servicos.comprovantes.
 */
async function gravarComprovanteCartorio(m, sv, interno, seco) {
  const salvos = [], falhas = [], ids = [];
  for (const [idx, a] of (m.anexos || []).entries()) {
    if (anexoEhEnfeite({ nome: a?.nome, content_type: a?.content_type, tamanho_bytes: Number(a?.tamanho) })) continue;
    if (!a?.arquivo) { falhas.push(`${a?.nome}: sem arquivo guardado`); continue; }
    if (seco) { salvos.push(a.nome); continue; }
    const origem = `email-caixa:${m.id}:${idx}`;
    let [g] = await ler(`imovel_anexos?imovel_id=eq.${enc(sv.imovel_id)}&origem_url=eq.${enc(origem)}&select=id&limit=1`);
    if (!g) {
      const ins = await sb('imovel_anexos', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
        imovel_id: sv.imovel_id, tipo: 'comprovante_cartorio', nome: String(a.nome || 'comprovante').slice(0, 160), storage_path: a.arquivo,
        origem_url: origem, tamanho_kb: Number(a.tamanho) ? Math.round(Number(a.tamanho) / 1024) : null, role_criador: interno ? 'equipe' : 'cliente',
        arrematado: !!sv.arrematado_id, descricao: `Comprovante recebido por e-mail — serviço de cartório #${sv.id}`,
      }) });
      [g] = ins.ok ? await ins.json().catch(() => []) : [];
      if (!g?.id) { falhas.push(`${a.nome}: imovel_anexos HTTP ${ins.status}`); continue; }
    }
    ids.push(g.id); salvos.push(a.nome);
  }
  if (!seco && ids.length) {
    const novos = [...new Set([...(sv.comprovantes || []), ...ids])];
    const r = await sb(`cartorio_servicos?id=eq.${sv.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ comprovantes: novos, atualizado_em: new Date().toISOString() }) });
    const linhas = r.ok ? await r.json().catch(() => []) : [];
    if (!linhas.length) falhas.push(`comprovante guardado, mas não ligou ao serviço #${sv.id} (HTTP ${r.status})`);
  }
  return { salvos, falhas };
}

async function handler(req) {
  if (!isCronAuthorized(req)) return new Response(JSON.stringify({ error: 'não autorizado' }), { status: 401 });
  const seco = new URL(req.url, BASE).searchParams.get('seco') === '1';
  const res = { seco, vistos: 0, decisoes: {}, itens: [], confirmacoes: [], confirmacoes_puladas: [], erros: [] };
  try {
    const desde = new Date(Date.now() - 60 * 86400_000).toISOString();
    const msgs = await ler(`email_caixa?direcao=eq.entrada&roteamento_status=is.null&criado_em=gte.${desde}&anexos=not.is.null&anexos=neq.[]`
      + '&select=id,criado_em,de_email,assunto,autenticacao,anexos,caso_id,chamado_id,pasta,spam_motivo,resposta_de,message_id,roteamento'
      + `&order=criado_em.asc&limit=${LOTE}`);
    const [cfg] = await ler('app_config?key=eq.email_remetentes_ruido&select=value&limit=1');
    let ruido = [];
    try { ruido = cfg?.value ? JSON.parse(cfg.value).map((x) => String(x).toLowerCase()) : []; }
    catch (e) { console.error('[rotear-anexos] email_remetentes_ruido ilegível:', e.message); }
    const equipe = new Set((await ler('equipe_email?select=endereco')).map((e) => String(e.endereco).toLowerCase()));

    for (const m of msgs) {
      res.vistos++;
      try {
        const de = String(m.de_email || '').toLowerCase();
        let status, rot;
        if (m.pasta === 'spam' || m.spam_motivo) { status = 'ruido'; rot = { regra: 'spam', motivo: m.spam_motivo || 'pasta spam' }; }
        else if (m.caso_id) { status = 'ja_roteado'; rot = { regra: 'caso', destino: { tipo: 'caso', id: m.caso_id }, motivo: 'já ligado ao caso' }; }
        else if (m.chamado_id) { status = 'atendimento'; rot = { regra: 'chamado', motivo: 'virou chamado de atendimento' }; }
        if (status) {
          res.decisoes[status] = (res.decisoes[status] || 0) + 1;
          if (!seco) await marcar(m.id, status, rot);
          continue;
        }
        // Espera o arquivamento (o arquivar-anexos-email-cron roda antes); passou de 3 dias sem arquivo = erro visível.
        const docs = (m.anexos || []).filter((a) => !anexoEhEnfeite({ nome: a?.nome, content_type: a?.content_type, tamanho_bytes: Number(a?.tamanho) }));
        if (docs.some((a) => !a?.arquivo)) {
          if (Date.now() - Date.parse(m.criado_em) < ESPERA_ARQUIVO_MS) continue;
        }
        // Resposta ao e-mail do boleto da ONR com o comprovante (antes do roteador geral: a prova é o "#N" do assunto).
        const servNo = String(m.assunto || '').match(RE_ASSUNTO_SERVICO);
        if (servNo) {
          const [sv] = await ler(`cartorio_servicos?id=eq.${Number(servNo[1])}&select=id,imovel_id,arrematado_id,comprovantes,parametros`);
          const contatos = [sv?.parametros?.credito_boleto?.email?.para, sv?.parametros?.liberacao_email?.para].filter(Boolean).map((x) => String(x).toLowerCase());
          const daEquipe = equipe.has(de) || (ADMIN_EMAIL && de === ADMIN_EMAIL) || /@bidprobrasil\.com\.br$/.test(de);
          if (sv?.imovel_id && (contatos.includes(de) || daEquipe)) {
            const g = await gravarComprovanteCartorio(m, sv, daEquipe, seco);
            const item = { id: m.id, de, assunto: String(m.assunto || '').slice(0, 80), regra: 'cartorio_comprovante', destino: { tipo: 'cartorio', id: sv.id }, arquivos: g.salvos };
            if (g.falhas.length) { item.status = 'erro'; if (!seco) await marcar(m.id, 'erro', { regra: item.regra, destino: item.destino, motivo: g.falhas.join(' | ').slice(0, 500) }); }
            else if (!g.salvos.length) { item.status = 'ruido'; if (!seco) await marcar(m.id, 'ruido', { regra: item.regra, destino: item.destino, motivo: 'só logotipo/assinatura, nenhum comprovante' }); }
            else {
              item.status = 'gravado';
              if (!seco) {
                await marcar(m.id, 'gravado', { regra: item.regra, destino: item.destino, motivo: 'resposta ao e-mail do boleto da ONR' });
                await avisarDono({ title: 'Comprovante do boleto ONR recebido', body: `Serviço #${sv.id} (matrícula ${sv.parametros?.matricula || '?'}): ${g.salvos.length} arquivo(s) por e-mail. A matrícula sai sozinha quando o crédito compensar.` });
              }
              if (!daEquipe) await confirmar({ m, chave: `cartorio:${sv.id}`, contatos: [de], salvos: g.salvos, seco, res });
            }
            res.decisoes[item.status] = (res.decisoes[item.status] || 0) + 1;
            res.itens.push(item);
            continue;
          }
        }
        const msgId = m.message_id || '';
        const jaNoLote = msgId ? (await ler(`imovel_anexos?origem_url=eq.${enc(`email-leiloeiro:${msgId}`)}&select=imovel_id&limit=1`))[0] : null;
        const fio = jaNoLote ? null : await provaDoFio(m);
        const interno = equipe.has(de) || (ADMIN_EMAIL && de === ADMIN_EMAIL) || /@bidprobrasil\.com\.br$/.test(de);
        const ehRuido = ruido.some((r) => r && (de === r || de.endsWith(`@${r.replace(/^@/, '')}`)));
        // Destino escolhido pela EQUIPE na tela de Triagem (CaixaEmail.jsx): vale como prova — foi uma pessoa nossa.
        const manual = m.roteamento?.manual?.tipo === 'lote' && /^[0-9a-f-]{36}$/i.test(String(m.roteamento.manual.id || ''))
          ? { status: 'destinado', destino: { tipo: 'lote', id: m.roteamento.manual.id }, regra: 'manual', motivo: 'destino escolhido na triagem', por: m.roteamento.por || null } : null;
        const d = manual || rotearEmailComAnexo({ de_email: de, assunto: m.assunto, autenticacao: m.autenticacao, interno },
          { jaNoLote: !!jaNoLote, ruido: ehRuido, fio: fio ? { assunto: fio.assunto, imovel_id: fio.imovel_id, caso_id: fio.caso_id } : null });
        const item = { id: m.id, de, assunto: String(m.assunto || '').slice(0, 80), status: d.status, regra: d.regra, destino: d.destino || d.candidato || null };

        if (d.status === 'ja_roteado') {
          // Resposta do leiloeiro já gravada pelo webhook: confirma ao contato do pedido (o endereço a quem pedimos).
          const imovel = jaNoLote.imovel_id;
          const peds = await ler(`documental_pedidos_leiloeiro?imovel_id=eq.${enc(imovel)}&destinatario_email=ilike.${enc(de)}&select=id&order=criado_em.desc&limit=1`);
          if (!seco) await marcar(m.id, 'ja_roteado', { ...d, destino: { tipo: 'lote', id: imovel } });
          const salvosNomes = docs.map((a) => a.nome);
          if (peds[0]) await confirmar({ m, chave: `pedido:${peds[0].id}`, contatos: [de], salvos: salvosNomes, seco, res });
        } else if (d.status === 'destinado' && d.destino.tipo === 'caso') {
          if (!seco) await marcar(m.id, 'gravado', d, { caso_id: d.destino.id });
          item.arquivos = docs.map((a) => a.nome);
          const contatos = enderecos([...(fio?.saida?.para || []), ...(fio?.saida?.cc || [])]);
          await confirmar({ m, chave: `fio:${m.resposta_de}`, contatos, salvos: item.arquivos, seco, res });
        } else if (d.status === 'destinado' && d.destino.tipo === 'lote') {
          const g = await gravarNoLote(m, d.destino.id, manual ? 'equipe' : fio?.destino === 'juridico' ? 'advogado' : 'leiloeiro', seco);
          item.arquivos = g.salvos; item.ignorados = g.ignorados;
          if (g.falhas.length) {
            item.status = 'erro';
            if (!seco) await marcar(m.id, 'erro', { ...d, motivo: g.falhas.join(' | ').slice(0, 500) });
          } else if (!g.salvos.length) {
            item.status = 'ruido';
            if (!seco) await marcar(m.id, 'ruido', { ...d, motivo: 'só logotipo/assinatura, nenhum documento' });
          } else {
            item.status = 'gravado';
            if (!seco) await marcar(m.id, 'gravado', d);
            const contatos = enderecos([...(fio?.saida?.para || []), ...(fio?.saida?.cc || [])]);
            await confirmar({ m, chave: `fio:${m.resposta_de}`, contatos, salvos: g.salvos, seco, res });
          }
        } else {
          if (!seco) await marcar(m.id, d.status, d);
        }
        res.decisoes[item.status] = (res.decisoes[item.status] || 0) + 1;
        res.itens.push(item);
      } catch (e) {
        console.error('[rotear-anexos]', m.id, e.message);
        res.erros.push({ id: m.id, erro: String(e.message).slice(0, 200) });
        if (!seco) await marcar(m.id, 'erro', { regra: 'excecao', motivo: String(e.message).slice(0, 300) })
          .catch((e2) => console.error('[rotear-anexos] nem o erro gravou', m.id, e2.message));
      }
    }
    console.log('[rotear-anexos]', JSON.stringify({ seco, vistos: res.vistos, decisoes: res.decisoes, confirmacoes: res.confirmacoes.length, erros: res.erros.length }));
    return new Response(JSON.stringify(res), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error('[rotear-anexos] falhou:', e.message);
    return new Response(JSON.stringify({ ...res, error: e.message }), { status: 500 });
  }
}

export const GET = handler;
export const POST = handler;
