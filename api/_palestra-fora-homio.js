/**
 * INSCRITO NA PALESTRA FORA DA HOMIO (13/12, dono: "o certo é fazer os dois ... e sempre direcionar ao Romualdo").
 * Chamado pelo `homio-reenvio-cron` (10 em 10 min; o projeto está no teto de 100 crons da Vercel).
 *
 * Quem se inscreve pela IA do WhatsApp oficial (ou pela fila de inscrição) não nasce na Homio, então não recebe o que
 * a Homio manda (lembretes, link da sala) e o Romualdo não vê o rastro. Para cada um do lançamento vigente:
 *   1. (até 13/12 criava o contato na Homio pela API. Desligado a pedido do dono: quem não veio da Homio não vai
 *      para a Homio, para não gerar repasse indevido ao lançador. Ver veioDeForaDaHomio em _homio.js.)
 *   2. e-mail de CONFIRMAÇÃO (uma vez, antes da palestra), com data, hora e o grupo onde o link da sala é enviado;
 *   3. e-mail de LEMBRETE no dia (a partir de 12 h antes), uma vez.
 * Dúvida → WhatsApp oficial do BidPro, que já entrega a conversa ao Romualdo quando a IA não resolve.
 * O e-mail é transacional (confirma o que a pessoa pediu), não campanha: não entra no limite semanal.
 */
import { sb, atualizarLead } from './_homio-io.js';
import { enviarEmail } from './_email.js';
import { lancamentoAtual } from './_lancamento.js';

const WA_OFICIAL = 'https://wa.me/551151044959';
const LEMBRETE_ANTES_MS = 12 * 3600e3;
const JANELA_INSCRICAO_MS = 21 * 86400e3;
const POR_RODADA = 20;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** Qual e-mail este lead deve receber agora (puro, testável): 'confirmacao' | 'lembrete' | null. */
export function emailDevido(lead, dataPalestraMs, agoraMs = Date.now()) {
  if (!lead?.email || !Number.isFinite(dataPalestraMs) || agoraMs >= dataPalestraMs) return null;
  const noDia = dataPalestraMs - agoraMs <= LEMBRETE_ANTES_MS;
  if (noDia) return lead.palestra_lembrete_em ? null : 'lembrete';
  return lead.palestra_confirmacao_em ? null : 'confirmacao';
}

/** Texto do e-mail no formato de carta (dono, 26/10). Puro, testável. */
export function textoEmailPalestra(tipo, lead, ev) {
  const primeiro = String(lead?.nome || '').trim().split(/\s+/)[0];
  const saudacao = primeiro ? `Olá, ${primeiro}!` : 'Olá!';
  const titulo = ev?.titulo || 'Como ficar pronto para arrematar em 7 dias';
  const assunto = tipo === 'lembrete'
    ? `Hoje às ${ev.hora}: palestra "${titulo}"`
    : `Sua inscrição está confirmada: ${ev.curto}`;
  const paragrafos = tipo === 'lembrete'
    ? [
        `É hoje! A palestra online e gratuita "${titulo}" começa às ${ev.hora} (horário de Brasília).`,
        ev.grupo ? 'O link da sala é enviado no grupo do WhatsApp da palestra. Se ainda não entrou, entre agora pelo botão abaixo para não perder o início.' : 'O link da sala chega pelo WhatsApp perto do horário.',
        'Separe papel e caneta: vou mostrar, na prática, como avaliar um imóvel de leilão antes de dar o lance.',
        'Ficou com alguma dúvida? É só responder no nosso WhatsApp oficial que a nossa equipe te atende.',
      ]
    : [
        `Sua vaga na palestra online e gratuita "${titulo}" está garantida: ${ev.extenso} (horário de Brasília).`,
        ev.grupo ? 'O link da sala é enviado no grupo do WhatsApp da palestra. Entre pelo botão abaixo para receber o link e os avisos.' : 'O link da sala chega pelo WhatsApp perto do horário.',
        'No dia, eu te mando um lembrete por aqui também.',
        'Ficou com alguma dúvida? É só responder no nosso WhatsApp oficial que a nossa equipe te atende.',
      ];
  const botoes = [
    ev.grupo ? { url: ev.grupo, rotulo: 'Entrar no grupo da palestra', cor: '#16a34a' } : null,
    { url: `${WA_OFICIAL}?text=${encodeURIComponent('Olá! Tenho uma dúvida sobre a palestra.')}`, rotulo: 'Tenho uma dúvida', cor: '#1d4ed8' },
  ].filter(Boolean);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0f172a;font-size:14px;line-height:1.7">
    <p>${esc(saudacao)}</p>
    ${paragrafos.slice(0, 2).map((p) => `<p>${esc(p)}</p>`).join('')}
    <p style="margin:22px 0">${botoes.map((b) => `<a href="${esc(b.url)}" style="display:inline-block;margin:0 8px 8px 0;background:${b.cor};color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700">${esc(b.rotulo)}</a>`).join('')}</p>
    ${paragrafos.slice(2).map((p) => `<p>${esc(p)}</p>`).join('')}
    <p>Até lá!</p>
    <p>Tarcísio Nogueira<br>BidPro Brasil</p>
  </div>`;
  const links = botoes.map((b) => `${b.rotulo}: ${b.url}`).join('\n');
  const text = `${saudacao}\n\n${paragrafos[0]}\n\n${paragrafos[1]}\n\n${links}\n\n${paragrafos[2]}\n\n${paragrafos[3]}\n\nAté lá!\n\nTarcísio Nogueira\nBidPro Brasil`;
  return { assunto, html, text };
}

export async function palestraForaHomio({ agora = new Date() } = {}) {
  const ev = await lancamentoAtual();
  if (!ev?.data) return { pulado: 'sem palestra futura' };
  const dataMs = Date.parse(ev.data);
  const desde = new Date(dataMs - JANELA_INSCRICAO_MS).toISOString();
  // Inscrito fora da Homio = o MEIO que só a IA do WhatsApp (ia, ctwa = anúncio que abre o WhatsApp) e a fila de
  // inscrição gravam. NÃO serve `utm_source=whatsapp`: a Homio também usa (`whatsapp/org` da campanha da Black, cuja
  // palestra foi 26/11 e que caem na mesma campanha genérica) — essa gente receberia "inscrição confirmada" errada.
  // 13/12 (bug bounty): a consulta pede SÓ o que vence agora — fora da janela do lembrete, quem ainda não recebeu a
  // confirmação; dentro dela, quem ainda não recebeu o lembrete. Antes era `confirmacao nula OU lembrete nulo`, com
  // limit 20 por ordem de chegada: os 20 mais antigos, já confirmados e esperando o lembrete, voltavam a cada rodada
  // e ocupavam o lote inteiro — do 21º inscrito em diante ninguém recebia a confirmação (com o link do grupo).
  const noDia = dataMs - agora.getTime() <= LEMBRETE_ANTES_MS;
  const q = `homio_leads?campanha=eq.${encodeURIComponent(ev.campanha)}&recebido_em=gte.${encodeURIComponent(desde)}`
    + `&utm->>utm_medium=in.(ia,ctwa,fila)`
    + (noDia ? '&palestra_lembrete_em=is.null' : '&palestra_confirmacao_em=is.null')
    + `&select=*&order=recebido_em.asc&limit=${POR_RODADA}`;
  const r = await sb(q);
  if (!r.ok) throw new Error(`inscritos fora da Homio HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
  const leads = await r.json();
  const out = { candidatos: leads.length, confirmacoes: 0, lembretes: 0, emails_falha: 0, erros: [] };
  for (const lead of leads) {
    const tipo = emailDevido(lead, dataMs, agora.getTime());
    if (!tipo) continue;
    const t = textoEmailPalestra(tipo, lead, ev);
    let e;
    try {
      e = await enviarEmail({ to: lead.email, subject: t.assunto, html: t.html, text: t.text, meta: { userId: lead.user_id, tipo: `palestra_inscricao_${tipo}` } });
    } catch (err) { e = { ok: false, error: String(err?.message || err) }; }
    // Enfileirado por orçamento do Resend sai na drenagem: conta como entregue ao envio, para não duplicar.
    if (e?.ok || e?.enfileirado) {
      const agoraIso = new Date().toISOString();
      // O lembrete do dia cobre a confirmação que não chegou a sair: marca as duas.
      const marcou = await atualizarLead(lead.id, tipo === 'lembrete' ? { palestra_lembrete_em: agoraIso, palestra_confirmacao_em: lead.palestra_confirmacao_em || agoraIso } : { palestra_confirmacao_em: agoraIso });
      // 13/12: e-mail que saiu sem a marca gravada sai DE NOVO na próxima rodada (10 min). Não conta como feito:
      // vira erro com o motivo, para o cron acusar (atualizarLead já loga o HTTP).
      if (!marcou) {
        out.marca_falha = (out.marca_falha || 0) + 1;
        if (out.erros.length < 3) out.erros.push(`${tipo} enviado a ${lead.id}, mas a marca não gravou (risco de reenvio)`);
      } else if (tipo === 'lembrete') out.lembretes++; else out.confirmacoes++;
    } else {
      out.emails_falha++;
      if (out.erros.length < 3) out.erros.push(`e-mail ${tipo}: ${String(e?.error || 'falha').slice(0, 120)}`);
    }
  }
  return out;
}
