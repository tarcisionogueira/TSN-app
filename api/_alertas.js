// CENTRAL DE ALERTAS (10/12, dono: e-mails de alerta demais na caixa — concentrar num lugar do sistema e
// compilar num e-mail só). Todo alerta interno passa por aqui: vira UMA linha em `alertas_central` (o mesmo
// problema repetido soma ocorrências) e aparece no Admin → 🔔 Alertas e no resumo do health-check.
// Só `critico` (dinheiro/pagamento) pede e-mail na hora, uma vez por ocorrência: só avisa de
// novo se o problema fechar e voltar. Entre 22h e 7h só o urgente (pagamento, cliente travado); o resto espera avisarPendentes (26/12).
//
// Falha aberta de propósito: se o banco não responder, devolve { registrado: false, emailar: true } — o
// chamador manda o e-mail como antes. Um alerta nunca some porque a central caiu.
// Roda no Edge e no Node (só fetch).
import { avisarNoCelular } from './_push-equipe.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;

export const NIVEIS = ['critico', 'agir', 'saber'];

/**
 * @param {{chave: string, origem: string, nivel?: 'critico'|'agir'|'saber', titulo: string, detalhe?: string, link?: string}} a
 * @returns {Promise<{registrado: boolean, emailar: boolean, ocorrencias?: number, motivo?: string}>}
 */
export async function registrarAlerta({ chave, origem, nivel = 'agir', titulo, detalhe = null, link = null }) {
  if (!NIVEIS.includes(nivel)) nivel = 'agir';
  if (!SB || !SVC) return { registrado: false, emailar: true, motivo: 'Supabase não configurado' };
  try {
    const r = await fetch(`${SB}/rest/v1/rpc/alerta_registrar`, {
      method: 'POST',
      headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_chave: String(chave || titulo).slice(0, 200), p_origem: String(origem || 'outro').slice(0, 40), p_nivel: nivel,
        p_titulo: String(titulo || chave).slice(0, 200), p_detalhe: detalhe == null ? null : String(detalhe).slice(0, 4000), p_link: link,
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) {
      const motivo = `HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`;
      console.warn('[alertas] central não gravou, segue por e-mail:', motivo);
      return { registrado: false, emailar: true, motivo };
    }
    const j = await r.json();
    // 11/12 (dono): crítico vai para o CELULAR do dono pelo app interno (push do Atendimento), não por e-mail nem
    // WhatsApp. O e-mail só sai se o push não chegou a nenhum aparelho — falha aberta, o alerta nunca some.
    if (j?.emailar) {
      const p = await avisarDono({ title: `🚨 ${String(titulo || chave).slice(0, 80)}`, body: detalhe || 'Abra a central de alertas.', tag: `alerta-${j.id}` });
      if (p.enviados > 0) return { registrado: true, emailar: false, push: p.enviados, ocorrencias: j?.ocorrencias };
    }
    return { registrado: true, emailar: !!j?.emailar, ocorrencias: j?.ocorrencias };
  } catch (e) {
    console.warn('[alertas] central inacessível, segue por e-mail:', e?.message || e);
    return { registrado: false, emailar: true, motivo: String(e?.message || e) };
  }
}

/** Alertas abertos que mudaram desde o último resumo (para o e-mail do health-check). */
export async function alertasParaResumo(limite = 40) {
  if (!SB || !SVC) throw new Error('Supabase não configurado');
  const r = await fetch(`${SB}/rest/v1/rpc/alertas_para_resumo`, {
    method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_limite: limite }), signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`alertas_para_resumo HTTP ${r.status}`);
  return r.json();
}

export async function marcarResumidos(ids) {
  if (!ids?.length) return 0;
  const r = await fetch(`${SB}/rest/v1/rpc/alertas_marcar_resumidos`, {
    method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_ids: ids }), signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`alertas_marcar_resumidos HTTP ${r.status}`);
  return r.json();
}

// Rotas em que um erro é DINHEIRO (pagamento, assinatura, saque): essas mandam e-mail na hora.
const ROTA_CRITICA = /asaas|mercado-?pago|\bmp-|webhook|checkout|pagamento|assinatura|saque|cobranca|kiwify/i;
export function nivelDoErroDeRota(rota) {
  return ROTA_CRITICA.test(String(rota || '')) ? 'critico' : 'agir';
}

const esc = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
const COR = { critico: '#991b1b', agir: '#dc2626', saber: '#d97706' };
const ROTULO = { critico: 'Crítico', agir: 'Agir', saber: 'Para saber' };

/** Bloco HTML dos alertas da central para o e-mail de resumo. */
export function htmlAlertasCentral(alertas = [], appUrl = 'https://bidprobrasil.com.br') {
  if (!alertas.length) return '';
  const linha = (a) => `<tr>
    <td style="padding:7px 8px;border-bottom:1px solid #f1f5f9;white-space:nowrap;color:${COR[a.nivel] || '#334155'};font-weight:700;font-size:12px">${ROTULO[a.nivel] || a.nivel}</td>
    <td style="padding:7px 8px;border-bottom:1px solid #f1f5f9;font-size:13px"><b>${esc(a.titulo)}</b>${a.ocorrencias > 1 ? ` <span style="color:#64748b">(${a.ocorrencias}×)</span>` : ''}${a.detalhe ? `<div style="color:#64748b;font-size:12px;margin-top:2px">${esc(String(a.detalhe).slice(0, 240))}</div>` : ''}</td>
  </tr>`;
  return `<h3 style="margin:0 0 8px;color:#0f172a">🔔 Central de alertas (${alertas.length} novo${alertas.length > 1 ? 's' : ''} ou repetido${alertas.length > 1 ? 's' : ''})</h3>
    <table style="width:100%;border-collapse:collapse;margin-bottom:8px"><tbody>${alertas.map(linha).join('')}</tbody></table>
    <p style="margin:0 0 20px;font-size:12px;color:#64748b">Detalhes e “resolver” em <a href="${appUrl}/#/admin?aba=Alertas">Admin → 🔔 Alertas</a>.</p>`;
}

const URL_ALERTAS = '/atendimento/#/atendimento?modo=alertas';

async function idsDoDono() {
  const r = await fetch(`${SB}/rest/v1/perfis?role=eq.admin&ativo=eq.true&select=id`, {
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error(`perfis HTTP ${r.status}`);
  return (await r.json()).map((x) => x.id);
}

/** Push para o celular do dono (app de Atendimento). Nunca lança: devolve { enviados, motivo? }. */
export async function avisarDono({ title, body, tag, url = URL_ALERTAS }) {
  try {
    return await avisarNoCelular(await idsDoDono(), { title, body, url, tag });
  } catch (e) {
    console.warn('[alertas] push ao dono falhou:', e?.message || e);
    return { enviados: 0, motivo: String(e?.message || e) };
  }
}

/**
 * A checagem que acusou o problema viu que passou: fecha a mesma chave (resolvido automático). Sem push (26/12, dono):
 * "normalizou" não pede ação e fica na central e no resumo. Nunca lança.
 */
export async function resolverAlerta(chave, motivo = 'a checagem voltou a passar') {
  if (!SB || !SVC || !chave) return { resolvido: false };
  try {
    const r = await fetch(`${SB}/rest/v1/rpc/alerta_resolver_chave`, {
      method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_chave: String(chave).slice(0, 200), p_motivo: motivo }), signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) { console.warn('[alertas] resolver HTTP', r.status); return { resolvido: false }; }
    return await r.json();
  } catch (e) { console.warn('[alertas] resolver falhou:', e?.message || e); return { resolvido: false }; }
}

/** Manda ao celular, num push só, os críticos abertos que ficaram calados (madrugada). Roda no health-check. Nunca lança. */
export async function avisarPendentes() {
  if (!SB || !SVC) return 0;
  try {
    const r = await fetch(`${SB}/rest/v1/rpc/alertas_pendentes_aviso`, {
      method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) { console.error('[alertas] pendentes HTTP', r.status); return 0; }
    const l = await r.json();
    if (!l.length) return 0;
    const um = l.length === 1;
    await avisarDono({
      title: `🚨 ${um ? String(l[0].titulo).slice(0, 80) : `${l.length} alertas da madrugada`}`,
      body: um ? l[0].detalhe || 'Abra a central de alertas.' : l.map((a) => a.titulo).join(' · '), tag: um ? `alerta-${l[0].id}` : 'alertas-pendentes',
    });
    return l.length;
  } catch (e) { console.error('[alertas] pendentes não avisados:', e?.message || e); return 0; }
}

/** Fecha o que parou de acontecer (erro de rota sem repetir há 24 h; o resto há 72 h). Roda no health-check. */
export async function autoresolverAlertas() {
  const r = await fetch(`${SB}/rest/v1/rpc/alertas_autoresolver`, {
    method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
    body: '{}', signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`alertas_autoresolver HTTP ${r.status}`);
  return r.json();
}
