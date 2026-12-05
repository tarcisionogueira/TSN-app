/**
 * /api/convites-leiloeiros-cron — convite aos leiloeiros das juntas SEM site (e sites pequenos com imóvel).
 * Aprovado pelo dono em 04/12: texto que apresenta o BidPro (plataforma de INVESTIDORES, não sistema de leiloeiro),
 * pergunta por onde o leiloeiro divulga os lotes e oferece integração ou cadastro. Fila: `convite_leiloeiro_fila`.
 *
 * RITMO E CUSTO: até LIMITE por rodada, só dia útil (o disparo é o workflow .github/workflows/convites-leiloeiros.yml,
 * fim do dia — a Vercel já está no teto de 100 crons). Cada envio passa por `enviarEmail` com tipo em massa
 * (`convite_leiloeiro`, em TIPOS_EM_MASSA): reserva no MESMO contador do Resend e para quando o dia chega ao teto de
 * massa — as últimas vagas ficam para cliente, jurídico e cadastro. `semFila`: o que não coube fica pendente aqui,
 * não vai para a fila de e-mails do dia seguinte disputar vaga de manhã.
 *
 * FREIOS: `app_config.convites_leiloeiros_ativo` = 'true' (desligar = parar tudo); devolução/reclamação acima de 5%
 * (com pelo menos 20 enviados em 14 dias) desliga sozinho; quem respondeu "SAIR" vira `sair` antes de cada rodada.
 * `?seco=1` mostra quem iria, sem enviar.
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import { isCronAuthorized } from './_auth.js';
import { enviarEmail } from './_email.js';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
const BASE = 'https://bidprobrasil.com.br';
const LIMITE = 20;
const TIPO = 'convite_leiloeiro';
const REMETENTE = 'Tarcísio Nogueira (BidPro Brasil) <tarcisio@bidprobrasil.com.br>';
const hdr = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

async function ler(path) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: hdr });
  if (!r.ok) throw new Error(`leitura ${path.split('?')[0]} HTTP ${r.status}`);
  return r.json();
}
async function gravar(path, method, body) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { method, headers: { ...hdr, Prefer: 'return=representation' }, body: JSON.stringify(body) });
  const linhas = r.ok ? await r.json().catch(() => []) : [];
  if (!linhas.length) throw new Error(`${method} ${path.split('?')[0]} não gravou (HTTP ${r.status})`);
  return linhas;
}

export function montarConvite({ nome, uf, variante, dominio, link }) {
  const p = [
    `Olá, ${nome}!`,
    `Sou Tarcísio Nogueira, do BidPro Brasil. Encontrei o seu contato na lista oficial de leiloeiros da Junta Comercial${uf ? ` de ${uf}` : ''}.`,
    'O BidPro Brasil é uma plataforma para investidores em leilões de imóveis. Não somos sistema de leiloeiro e não realizamos leilões: reunimos os lotes de todo o país, analisamos documentação e mercado, e levamos o investidor até o local onde o lance acontece.',
    variante === 'site_pequeno' && dominio
      ? `Vi que o(a) senhor(a) publica leilões em ${dominio}. Gostaria de saber se os seus lotes também são divulgados em alguma plataforma ou portal, para trazermos todos eles para o BidPro.`
      : 'Por isso, gostaria de saber: por onde o(a) senhor(a) divulga hoje os lotes que tem em leilão? Site de outra empresa, plataforma de leilões, portal do tribunal, redes sociais?',
    `Se fizer sentido, trazemos os seus lotes para o BidPro sem custo, por integração com a plataforma que já usa ou por cadastro direto. Basta responder este e-mail ou fazer o cadastro de leiloeiro parceiro por este link: ${link}`,
    'Obrigado!',
    'Atenciosamente,',
    'Tarcísio Nogueira\nBidPro Brasil',
  ];
  const rodape = 'Se não quiser receber novos contatos, basta responder "SAIR".';
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return {
    subject: 'Divulgação dos seus leilões de imóveis no BidPro Brasil',
    text: `${p.join('\n\n')}\n\n${rodape}`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;color:#1e293b;line-height:1.6">${p.map((x) => `<p style="margin:0 0 14px;white-space:pre-line">${esc(x)}</p>`).join('')}<p style="margin:24px 0 0;color:#94a3b8;font-size:12px">${esc(rodape)}</p></div>`,
  };
}

async function handler(req) {
  if (!isCronAuthorized(req)) return new Response(JSON.stringify({ error: 'não autorizado' }), { status: 401 });
  const seco = new URL(req.url, BASE).searchParams.get('seco') === '1';
  const res = { seco, enviados: 0, parou_por: null, sair: 0, falhas: [], amostra: [] };
  try {
    const [cfg] = await ler('app_config?key=eq.convites_leiloeiros_ativo&select=value&limit=1');
    if (String(cfg?.value) !== 'true') { res.parou_por = 'desligado (app_config.convites_leiloeiros_ativo)'; return json(res); }

    // Freio de reputação: devolução/reclamação acima de 5% desliga a campanha.
    const desde = new Date(Date.now() - 14 * 86400_000).toISOString();
    const log = await ler(`emails_log?tipo=eq.${TIPO}&enviado_em=gte.${desde}&select=status`);
    const tot = log.filter((l) => ['enviado', 'entregue', 'bounce', 'reclamacao'].includes(l.status)).length;
    const ruins = log.filter((l) => ['bounce', 'reclamacao'].includes(l.status)).length;
    if (tot >= 20 && ruins / tot > 0.05) {
      if (!seco) await gravar('app_config?key=eq.convites_leiloeiros_ativo', 'PATCH', { value: 'false' });
      res.parou_por = `devolução/reclamação ${ruins}/${tot} acima de 5% — campanha desligada`;
      console.error('[convites-leiloeiros]', res.parou_por);
      return json(res);
    }

    // "SAIR": resposta de quem já recebeu o convite.
    const enviados = await ler('convite_leiloeiro_fila?status=eq.enviado&select=id,email&limit=1000');
    if (enviados.length) {
      // Só respostas que dizem SAIR (lista curta), cruzadas aqui com quem recebeu — sem montar URL com 456 e-mails.
      const desdeSair = new Date(Date.now() - 60 * 86400_000).toISOString();
      const respostas = await ler(`email_caixa?direcao=eq.entrada&criado_em=gte.${desdeSair}&or=(texto.ilike.*sair*,assunto.ilike.*sair*)&select=de_email,texto,assunto&limit=500`);
      const sair = new Set(respostas.filter((m) => /^\s*sair\b/i.test(String(m.texto || '')) || /\bsair\b/i.test(String(m.assunto || '')))
        .map((m) => String(m.de_email).toLowerCase()));
      for (const e of enviados.filter((x) => sair.has(String(x.email).toLowerCase()))) {
        if (!seco) await gravar(`convite_leiloeiro_fila?id=eq.${e.id}`, 'PATCH', { status: 'sair' });
        res.sair++;
      }
    }

    const fila = await ler(`convite_leiloeiro_fila?status=in.(pendente,falhou)&tentativas=lt.3&select=*&order=id.asc&limit=${LIMITE}`);
    for (const f of fila) {
      let token = null;
      if (seco) token = '00000000-0000-0000-0000-000000000000';
      else if (f.parceiro_id) token = (await ler(`leiloeiros_parceiros?id=eq.${f.parceiro_id}&select=token`))[0]?.token;
      if (!token) {
        const [p] = await gravar('leiloeiros_parceiros', 'POST', { nome: f.nome.slice(0, 200), email: f.email, uf: f.uf || null, status: 'convidado' });
        token = p.token;
        await gravar(`convite_leiloeiro_fila?id=eq.${f.id}`, 'PATCH', { parceiro_id: p.id });
      }
      const msg = montarConvite({ ...f, link: `${BASE}/#/leiloeiro/${token}` });
      if (seco) { res.amostra.push({ email: f.email, nome: f.nome, variante: f.variante }); continue; }
      const r = await enviarEmail({ from: REMETENTE, to: f.email, ...msg, meta: { tipo: TIPO }, semFila: true, idempotencyKey: `convite-leiloeiro:${f.id}` });
      if (r?.ok) {
        await gravar(`convite_leiloeiro_fila?id=eq.${f.id}`, 'PATCH', { status: 'enviado', enviado_em: new Date().toISOString(), erro: null, tentativas: f.tentativas + 1 });
        res.enviados++;
      } else if (r?.error === 'orcamento_diario_excedido') {
        res.parou_por = 'teto de envio em massa do dia — o resto fica para o próximo dia útil';
        break;
      } else {
        const erro = (r?.suprimido ? 'suprimido' : String(r?.error || 'falha')).slice(0, 300);
        await gravar(`convite_leiloeiro_fila?id=eq.${f.id}`, 'PATCH', { status: r?.suprimido ? 'descartado' : 'falhou', erro, tentativas: f.tentativas + 1 });
        res.falhas.push({ email: f.email, erro });
      }
    }
    console.log('[convites-leiloeiros]', JSON.stringify({ seco, enviados: res.enviados, sair: res.sair, falhas: res.falhas.length, parou_por: res.parou_por }));
    return json(res);
  } catch (e) {
    console.error('[convites-leiloeiros] falhou:', e.message);
    return json({ ...res, error: e.message }, 500);
  }
}
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });

export const GET = handler;
export const POST = handler;
