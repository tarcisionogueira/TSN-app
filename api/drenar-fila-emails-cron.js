/**
 * /api/drenar-fila-emails-cron — envia o que ficou represado em `emails_fila` (e-mails que
 * `enviarEmail`/`enviar-alertas-cron.js` não mandaram porque o orçamento diário do Resend
 * (plano Free, 100/dia) já tinha estourado). Dentro do orçamento QUE SOBRAR hoje, mais antigo
 * primeiro. Roda a cada poucas horas (vercel.json) — não precisa ser exato, o que importa é
 * drenar assim que o teto do dia liberar espaço. CRON_SECRET.
 *
 * Chama `enviarEmailAgora` (não `enviarEmail`): o orçamento já foi checado aqui, no laço —
 * se chamasse `enviarEmail` de novo, um segundo estouro no meio da drenagem re-enfileiraria
 * o MESMO e-mail como linha nova em vez de deixar a linha atual pendente.
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { isCronAuthorized } from './_auth.js';
import { enviarEmailAgora, orcamentoRestanteHoje, reservarOrcamentoEmail, ehEnvioEmMassa, ehEnvioPrioritario, tetoDoDia, REMETENTE_COMUNICACAO } from './_email.js';
import { drenarPedidosAguardando } from './_pedido-leiloeiro-auto.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

// Jurídico, contabilidade, leiloeiro e equipe saem primeiro (29/12); depois o transacional; massa por último.
const ordem = (tipo) => (ehEnvioPrioritario(tipo) ? 0 : ehEnvioEmMassa(tipo) ? 2 : 1);

export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (!isCronAuthorized(req)) return new Response('unauthorized', { status: 401 });
  if (!SUPABASE_URL || !SERVICE_KEY) return new Response(JSON.stringify({ error: 'Supabase ausente' }), { status: 500 });

  let restante = await orcamentoRestanteHoje(tetoDoDia('caixa_equipe'));
  if (restante <= 0) {
    return new Response(JSON.stringify({ ok: true, processados: 0, motivo: 'sem orcamento sobrando hoje' }), { headers: { 'Content-Type': 'application/json' } });
  }

  // Lê mais do que cabe e ordena: transacional (ativação da Homio, boas-vindas, contrato…)
  // antes do envio em massa, mais antigo primeiro dentro de cada grupo (21/11). Desde 11/12, `prioridade`
  // (maior primeiro) vem antes da data: a campanha da palestra passa à frente das divulgações represadas.
  //
  // 09/12: a ordenação valia só DENTRO da janela de 200 mais antigos. Com 257 divulgações
  // represadas à frente, nenhum transacional entrava na janela: de 07 a 09/12 saíram 137 e-mails
  // em massa e ZERO de ativação da Homio, boas-vindas ou devolutiva. Agora a escolha é feita sobre
  // a fila inteira (só id/tipo/data, leve) e só depois os escolhidos são lidos por completo.
  // Lembrete de campanha já enfileirado (11/12): quem reagiu ao convite antes do envio é dispensado aqui.
  try {
    const d = await sb('rpc/campanha_lembrete_descartar', { method: 'POST', body: JSON.stringify({ p_origem: 'campanha_ppa7d', p_tipo: 'campanha_ppa7d_lembrete' }) });
    if (!d.ok) console.error('[drenar] descarte do lembrete HTTP', d.status);
    else { const n = await d.json(); if (n) console.log('[drenar] lembretes dispensados (já reagiram):', n); }
  } catch (e) { console.error('[drenar] descarte do lembrete falhou:', e?.message || e); }
  // agendado_para (11/12): linha com hora marcada só entra quando a hora chegar.
  const idx = await sb(`emails_fila?status=eq.pendente&or=(agendado_para.is.null,agendado_para.lte.${encodeURIComponent(new Date().toISOString())})&order=prioridade.desc,criado_em.asc&limit=5000&select=id,tipo`);
  if (!idx.ok) return new Response(JSON.stringify({ error: 'query falhou', status: idx.status }), { status: 500 });
  const escolhidos = (await idx.json())
    .sort((a, b) => ordem(a.tipo) - ordem(b.tipo)) // estável: mantém a data dentro do grupo
    // 11/12: 200 por rodada (era 50) — com o Resend Pro o teto é nosso, e 50 a cada 3 h não escoava uma campanha.
    .slice(0, Math.min(restante, 200));
  let fila = [];
  if (escolhidos.length) {
    const r = await sb(`emails_fila?id=in.(${escolhidos.map((e) => e.id).join(',')})&status=eq.pendente&select=*`);
    if (!r.ok) return new Response(JSON.stringify({ error: 'query falhou', status: r.status }), { status: 500 });
    const porId = new Map((await r.json()).map((x) => [x.id, x]));
    fila = escolhidos.map((e) => porId.get(e.id)).filter(Boolean); // mesma ordem da escolha
  }

  let enviados = 0, falhas = 0, emMassaSemVaga = false;
  for (const item of fila) {
    const emMassa = ehEnvioEmMassa(item.tipo);
    if (emMassa && emMassaSemVaga) continue;
    // RESERVA ATÔMICA por item (14/09): a foto de `restante` lida antes do loop pode já estar
    // velha — `enviarEmail` (requests comuns) e `enviar-alertas-cron.js` reservam no MESMO
    // contador enquanto esta drenagem roda. Sem reservar aqui item a item, os três chamadores
    // concorrentes liam contagens desatualizadas e, juntos, estouravam o teto real do Resend
    // (foi o que causou as falhas reais de "daily email sending quota" de 13/09).
    const reserva = await reservarOrcamentoEmail(item.tipo);
    if (!reserva.permitido) {
      // Em massa bateu no seu teto: o transacional ainda pode ter vaga. Transacional sem vaga = acabou o dia.
      if (emMassa) { emMassaSemVaga = true; continue; }
      break; // sem margem agora — os que sobrarem seguem 'pendente'
    }
    let res;
    try {
      res = await enviarEmailAgora({
        to: item.destinatario.split(',').filter(Boolean),
        cc: item.cc || undefined,
        subject: item.assunto,
        html: item.html || undefined,
        text: item.texto_plano || undefined,
        // Lista (vários reply-to) é gravada com vírgula pelo `enfileirar` — volta a ser array.
        // Campanha (11/12, dono): sai da caixa de comunicação e NÃO recebe resposta (sem reply_to); o e-mail leva o
        // botão do WhatsApp. Vale também para o que já estava na fila com reply_to da caixa pessoal.
        replyTo: /^campanha_/.test(item.tipo || '') ? undefined
          : item.reply_to ? (item.reply_to.includes(',') ? item.reply_to.split(/\s*,\s*/).filter(Boolean) : item.reply_to) : undefined,
        // Campanha sai assinada pelo Tarcísio (carta), não pelo noreply, mas do endereço de comunicação.
        from: /^(campanha_|(convite|lembrete)_lanc-)/.test(item.tipo || '') ? REMETENTE_COMUNICACAO : undefined,
        headers: item.headers || undefined, // #671: List-Unsubscribe guardado no enfileirar
        meta: { tipo: item.tipo || undefined, userId: item.user_id || undefined },
      });
    } catch (e) {
      res = { ok: false, error: String(e?.message || e) };
    }
    if (res?.ok) {
      restante--;
      enviados++;
      await sb(`emails_fila?id=eq.${item.id}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'enviado', processado_em: new Date().toISOString(), tentativas: item.tentativas + 1 }),
      });
      // Ativação da Homio que saiu pela fila: o lead ficava para sempre com "enfileirado" e sem
      // `email_ativacao_em` — o painel dizia "nunca enviado" e o lembrete nunca disparava (21/11).
      if (item.tipo === 'homio_ativacao') {
        for (const dest of item.destinatario.split(',').filter(Boolean)) {
          // `eq` com minúsculas (homio_leads.email já é gravado assim): `ilike` trataria o `_` do endereço como curinga.
          await sb(`homio_leads?email=eq.${encodeURIComponent(dest.trim().toLowerCase())}&email_ativacao_em=is.null`, {
            method: 'PATCH', headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ email_ativacao_em: new Date().toISOString(), email_ativacao_erro: null }),
          }).catch((e) => console.error('[drenar-fila-emails] homio_leads:', e?.message));
        }
      }
    } else {
      falhas++;
      // Suprimido/sem chave: não adianta tentar de novo amanhã com o mesmo destino/config.
      // 5 tentativas: teto pra não represar pra sempre um e-mail que nunca vai sair (evita
      // consumir orçamento de dias futuros com algo definitivamente quebrado).
      const definitivo = res?.suprimido || res?.error === 'sem_resend' || item.tentativas + 1 >= 5;
      await sb(`emails_fila?id=eq.${item.id}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          status: definitivo ? 'falha' : 'pendente',
          tentativas: item.tentativas + 1,
          erro: String(res?.error || 'falha desconhecida').slice(0, 300),
        }),
      });
    }
  }
  // Pedidos de documento ao leiloeiro que esperavam o teto semanal do endereço liberar (05/10).
  // Depois da fila de e-mail, para não disputar o orçamento com o que já estava represado.
  let pedidosLeiloeiro = null;
  try { pedidosLeiloeiro = await drenarPedidosAguardando({ max: 10 }); }
  catch (e) { pedidosLeiloeiro = { erro: String(e?.message || e).slice(0, 160) }; console.error('[drenar-fila-emails] pedidos ao leiloeiro:', pedidosLeiloeiro.erro); }
  return new Response(JSON.stringify({ ok: true, processados: fila.length, enviados, falhas, orcamento_restante: restante, pedidosLeiloeiro }), { headers: { 'Content-Type': 'application/json' } });
}
