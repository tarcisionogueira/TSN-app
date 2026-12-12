/**
 * POST /api/campanha-ppa7d-lembrete — lembrete de VÉSPERA da palestra do lançamento vigente (data em api/_lancamento.js).
 * CRON_SECRET. Pedido do dono em 11/12: o convite teve 86 aberturas e 0 cliques no botão do WhatsApp, então o lembrete
 * leva DOIS caminhos: "Quero me inscrever" direto na LP (principal) e "Tenho uma dúvida" no WhatsApp.
 *
 * Duas versões, pelo que a pessoa fez com o convite (`campanha_lembrete_publico`):
 *  - abriu e não clicou: curto, vai direto ao ponto (já conhece o assunto);
 *  - não abriu: assunto novo e o conteúdo completo, como um primeiro contato.
 * Fica de fora quem clicou, se inscreveu na LP, falou no WhatsApp depois do convite, descadastrou ou está suprimido.
 *
 * NÃO grava nada sem `?aprovado=1` (o padrão é seco: contagem + as duas versões para conferir). Com aprovação, põe na
 * fila com `agendado_para` (padrão segunda 14/12 às 9h de Brasília; `?quando=<ISO>` muda) — a drenagem só manda a partir
 * dessa hora, quem abriu primeiro. Idempotente: rodar de novo só pega quem ainda não tem o lembrete.
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { isCronAuthorized } from './_auth.js';
import { assinarUnsub } from './cancelar-alertas.js';
import { primeiroNome, tipoConvite } from './campanha-ppa7d-enfileirar.js';
import { lancamentoAtual } from './_lancamento.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
export const TIPO = 'campanha_ppa7d_lembrete';
const LP = 'https://lucreantesdearrematar.com.br/ppa7d?utm_source=email&utm_medium=lembrete&utm_campaign=ppa7d';
const WA = 'https://wa.me/551151044959?text=' + encodeURIComponent('Oi! Tenho uma dúvida sobre a palestra.');

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const BOTOES = `<p style="margin:8px 0 12px;"><a href="${LP}" style="display:inline-block;background:#0D63DB;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:10px;font-weight:700;">Quero me inscrever</a></p>
<p style="margin:0 0 6px;font-size:14px;">Ficou com alguma dúvida? Fale com a gente pelo WhatsApp:</p>
<p style="margin:0 0 24px;"><a href="${WA}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:10px;font-weight:700;">Falar no WhatsApp</a></p>`;
// 11/12 (dono): e-mail de comunicação NÃO recebe resposta; o caminho de volta é o WhatsApp. Sem reply_to (drenar-fila).
export const AVISO_NAO_RESPONDA_HTML = '<p style="margin:24px 0 0;font-size:12px;color:#94a3b8;">Este e-mail é automático e não recebe respostas. Para falar com a gente, use o botão do WhatsApp acima.</p>';
export const AVISO_NAO_RESPONDA_TEXTO = 'Este e-mail é automático e não recebe respostas. Para falar com a gente, use o WhatsApp acima.';

function envelope({ preheader, corpo, unsubUrl }) {
  return `<!DOCTYPE html><html lang="pt-BR"><body style="margin:0;background:#ffffff;">
<span style="display:none;max-height:0;overflow:hidden;">${esc(preheader)}</span>
<div style="max-width:560px;margin:0 auto;padding:24px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1e293b;">
${corpo}
<p style="margin:0;">Tarcísio Nogueira<br>BidPro Brasil</p>
${AVISO_NAO_RESPONDA_HTML}
<p style="margin:16px 0 0;font-size:12px;color:#94a3b8;">Você recebe este e-mail porque tem conta no BidPro Brasil. Para não receber mais comunicações como esta, <a href="${unsubUrl}" style="color:#94a3b8;">clique aqui</a>.</p>
</div></body></html>`;
}

const p = (t) => `<p style="margin:0 0 16px;">${t}</p>`;

// Lembrete de VÉSPERA: "amanhã" é o desenho; a data e a hora vêm do lançamento vigente (12/12).
export const tipoLembrete = (ev) => (ev.campanha === 'lancamento' ? TIPO : `lembrete_${ev.campanha}`);
export function montarLembrete({ nome, abriu, unsubUrl, ev }) {
  const H = ev.hora; const E = ev.extenso;
  const n = primeiroNome(nome);
  const saudacao = n ? `Olá, ${n}, tudo bem?` : 'Olá, tudo bem?';
  const rodapeTexto = ['Tarcísio Nogueira\nBidPro Brasil', AVISO_NAO_RESPONDA_TEXTO, `Para não receber mais comunicações como esta: ${unsubUrl}`];

  if (abriu) {
    const assunto = n ? `${n}, sua vaga para amanhã às ${H} ainda está aberta` : `Sua vaga para amanhã às ${H} ainda está aberta`;
    const html = envelope({ preheader: 'Palestra online e gratuita. Inscrição em um minuto, direto na página.', unsubUrl, corpo: [
      p(esc(saudacao)),
      p(`Há alguns dias te mandei um convite, então vou ser breve: <strong>a palestra é amanhã, ${E}</strong>, online e gratuita.`),
      p('Em uma hora, mostro o caminho para você sair do "só olhando" e ficar <strong>pronto para dar o primeiro lance em 7 dias</strong>, sabendo o que analisar e até quanto pagar.'),
      p('Para garantir a vaga, é só se inscrever na página:'),
      BOTOES,
      p('Te vejo amanhã!'),
    ].join('\n') });
    const texto = [saudacao,
      `Há alguns dias te mandei um convite, então vou ser breve: a palestra é amanhã, ${E}, online e gratuita.`,
      'Em uma hora, mostro o caminho para você sair do "só olhando" e ficar pronto para dar o primeiro lance em 7 dias, sabendo o que analisar e até quanto pagar.',
      `Para garantir a vaga, é só se inscrever na página:\n${LP}`,
      `Ficou com alguma dúvida? Fale com a gente pelo WhatsApp:\n${WA}`,
      'Te vejo amanhã!', ...rodapeTexto].join('\n\n');
    return { assunto, html, texto };
  }

  const assunto = n ? `${n}, amanhã às ${H}: como ficar pronto para arrematar em 7 dias` : `Amanhã às ${H}: como ficar pronto para arrematar em 7 dias`;
  const html = envelope({ preheader: 'Palestra online e gratuita sobre leilão de imóveis. Inscreva-se em um minuto.', unsubUrl, corpo: [
    p(esc(saudacao)),
    p('Você tem conta no BidPro para acompanhar leilões de imóveis. Se ainda não deu o primeiro lance, quase sempre o motivo é o mesmo: medo de errar na análise e pagar caro por um problema escondido.'),
    p(`<strong>Amanhã, ${E}</strong>, faço uma palestra online e gratuita sobre isso: <strong>como ficar pronto para arrematar em 7 dias</strong>.`),
    '<p style="margin:0 0 6px;">Vou mostrar:</p>\n<ul style="margin:0 0 16px;padding-left:20px;">\n<li>o que realmente importa antes de dar o primeiro lance;</li>\n<li>as três análises que separam uma oportunidade de uma armadilha;</li>\n<li>como definir o seu lance máximo sem comprometer o lucro;</li>\n<li>como usar a inteligência artificial para analisar mais imóveis em menos tempo.</li>\n</ul>',
    p('A inscrição leva um minuto:'),
    BOTOES,
    p('Até amanhã!'),
  ].join('\n') });
  const texto = [saudacao,
    'Você tem conta no BidPro para acompanhar leilões de imóveis. Se ainda não deu o primeiro lance, quase sempre o motivo é o mesmo: medo de errar na análise e pagar caro por um problema escondido.',
    `Amanhã, ${E}, faço uma palestra online e gratuita sobre isso: como ficar pronto para arrematar em 7 dias.`,
    'Vou mostrar:\n- o que realmente importa antes de dar o primeiro lance;\n- as três análises que separam uma oportunidade de uma armadilha;\n- como definir o seu lance máximo sem comprometer o lucro;\n- como usar a inteligência artificial para analisar mais imóveis em menos tempo.',
    `A inscrição leva um minuto:\n${LP}`,
    `Ficou com alguma dúvida? Fale com a gente pelo WhatsApp:\n${WA}`,
    'Até amanhã!', ...rodapeTexto].join('\n\n');
  return { assunto, html, texto };
}

export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (!isCronAuthorized(req)) return new Response('unauthorized', { status: 401 });
  if (!SUPABASE_URL || !SERVICE_KEY) return Response.json({ error: 'Supabase ausente' }, { status: 500 });
  const url = new URL(req.url);
  const aprovado = url.searchParams.get('aprovado') === '1';
  const quandoParam = url.searchParams.get('quando');

  let ev;
  try { ev = await lancamentoAtual(); } catch (e) { return Response.json({ error: `lançamentos ilegíveis: ${e.message}` }, { status: 502 }); }
  if (!ev) return Response.json({ error: 'nenhum lançamento no ar (Admin › Lançamentos)' }, { status: 409 });
  // O texto diz "amanhã": o envio agendado tem de cair na VÉSPERA do lançamento (Brasília), senão o e-mail mente.
  const diaBr = (d) => new Date(Date.parse(d) - 3 * 3600e3).toISOString().slice(0, 10);
  const vespera = diaBr(new Date(Date.parse(ev.data) - 86400e3).toISOString());
  // Sem `quando`: véspera às 9h de Brasília.
  const quando = new Date(quandoParam || `${vespera}T12:00:00Z`);
  if (Number.isNaN(quando.getTime())) return Response.json({ error: 'quando inválido' }, { status: 400 });
  if (diaBr(quando.toISOString()) !== vespera) return Response.json({ error: `o lembrete diz "amanhã": agende para ${vespera} (véspera de ${ev.dia}), não ${diaBr(quando.toISOString())}` }, { status: 409 });
  const TIPO_L = tipoLembrete(ev);
  const r = await sb('rpc/campanha_lembrete_publico', { method: 'POST', body: JSON.stringify({ p_origem: tipoConvite(ev), p_tipo: TIPO_L }) });
  if (!r.ok) return Response.json({ error: 'público ilegível', status: r.status, detalhe: (await r.text().catch(() => '')).slice(0, 200) }, { status: 502 });
  const publico = await r.json();
  if (!Array.isArray(publico)) return Response.json({ error: 'resposta inesperada do público' }, { status: 502 });

  // Sem reply_to (11/12, dono): o e-mail de comunicação não recebe resposta; o caminho de volta é o WhatsApp.
  const replyTo = null;

  const linhas = publico.map((x) => {
    const m = montarLembrete({ nome: x.nome, abriu: !!x.abriu, unsubUrl: `${BASE}/api/cancelar-alertas?token=${assinarUnsub(x.user_id)}`, ev });
    return { destinatario: x.email, assunto: m.assunto, html: m.html, texto_plano: m.texto, reply_to: replyTo, tipo: TIPO_L,
      user_id: x.user_id, prioridade: Number(x.pontos) || 1, agendado_para: quando.toISOString() };
  });
  const abriram = publico.filter((x) => x.abriu).length;
  if (!aprovado) {
    const exA = montarLembrete({ nome: 'Maria', abriu: true, unsubUrl: '#', ev });
    const exB = montarLembrete({ nome: 'Maria', abriu: false, unsubUrl: '#', ev });
    return Response.json({ ok: true, seco: true, total: linhas.length, abriram, nao_abriram: linhas.length - abriram,
      agendado_para: quando.toISOString(), reply_to_ok: !!replyTo,
      versao_abriu: { assunto: exA.assunto, texto: exA.texto }, versao_nao_abriu: { assunto: exB.assunto, texto: exB.texto } });
  }

  let gravados = 0;
  for (let i = 0; i < linhas.length; i += 200) {
    const ins = await sb('emails_fila', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(linhas.slice(i, i + 200)) });
    if (!ins.ok) {
      const det = (await ins.text().catch(() => '')).slice(0, 300);
      console.error('[campanha-lembrete] lote não gravado', ins.status, det);
      return Response.json({ ok: false, gravados, total: linhas.length, erro: `HTTP ${ins.status}: ${det}` }, { status: 502 });
    }
    const ok = await ins.json().catch(() => []);
    gravados += Array.isArray(ok) ? ok.length : 0;
  }
  return Response.json({ ok: gravados === linhas.length, gravados, total: linhas.length, abriram, agendado_para: quando.toISOString() });
}
