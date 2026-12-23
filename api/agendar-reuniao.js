/**
 * POST /api/agendar-reuniao
 * Cliente reserva um slot disponível → cria reuniao + sala Daily.co + envia email.
 *
 * Body: { slot_id, caso_id, reuniao_numero (1|2) }
 */
export const config = { runtime: 'edge' };

import { avisarAtendente } from './_push-equipe.js';
import { getAuthUser } from './_auth.js';
import { criarEventoAgenda } from './_gcal.js';
import { criarSalaMeet, emailDoUsuario } from './_meet.js';
import { registrarUso } from './_uso.js';
import { pedidoRepetido, respostaRepetido } from './_pedido-unico.js';

const SUPABASE_URL  = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY   = process.env.SUPABASE_SERVICE_KEY;
const DAILY_API     = 'https://api.daily.co/v1';
const DAILY_DOMAIN  = 'tsn-reunioes';
const RESEND_KEY    = process.env.RESEND_API_KEY;
const APP_URL       = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(opts.headers || {}),
    },
  });
}

function fmtDataHora(iso) {
  const d = new Date(iso);
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// Escapa dado controlado pelo usuário (nome do perfil, endereço do imóvel) antes de ir pro HTML
// do e-mail — o nome é definido no cadastro e caía cru no e-mail ao analista (pentest 19/11).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default async function handler(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (req.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  if (await pedidoRepetido(req, 'agendar-reuniao')) return respostaRepetido();

  const user = await getAuthUser(req);
  if (!user) return new Response(JSON.stringify({ error: 'Não autenticado' }), { status: 401 });

  let body;
  try { body = await req.json(); } catch { return new Response(JSON.stringify({ error: 'JSON inválido' }), { status: 400 }); }

  const { slot_id, caso_id, reuniao_numero } = body;
  if (!slot_id || !caso_id || !reuniao_numero) {
    return new Response(JSON.stringify({ error: 'slot_id, caso_id e reuniao_numero são obrigatórios' }), { status: 400 });
  }
  // reuniao_numero controla o gate abaixo e vai pra tabela — só 1 ou 2 (pentest 19/11: valor
  // arbitrário era aceito, e numero=2 pulava o gate dos relatórios).
  const numero = Number(reuniao_numero);
  if (numero !== 1 && numero !== 2) {
    return new Response(JSON.stringify({ error: 'reuniao_numero deve ser 1 ou 2' }), { status: 400 });
  }
  // slot_id/caso_id vão crus em filtros PostgREST → exige UUID (defesa contra injeção de parâmetros).
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!UUID_RE.test(String(slot_id)) || !UUID_RE.test(String(caso_id))) {
    return new Response(JSON.stringify({ error: 'slot_id ou caso_id inválido' }), { status: 400 });
  }

  // 1. Valida que o caso pertence ao cliente
  const casoRes = await sb(`casos?id=eq.${caso_id}&select=id,cliente_id,analista_id,imovel_endereco,imovel_id`);
  const [caso] = await casoRes.json();
  if (!caso || caso.cliente_id !== user.id) {
    return new Response(JSON.stringify({ error: 'Caso não encontrado ou sem permissão' }), { status: 403 });
  }

  // 1.2. GATE DE PLANO (pentest 19/11): agendar reunião com o analista é recurso de assessoria —
  // só cliente pagante (Investidor Pro / Assessorado / Clube) ou equipe. Antes, qualquer logado
  // (inclusive explorador grátis) que criasse um caso para si — a RLS de `casos` permite — e
  // mandasse reuniao_numero=2 agendava: criava sala Daily (custo) e e-mail ao analista, sem plano
  // e sem relatório. Whitelist (não blacklist): papel novo de conta grátis não passa por engano.
  const PODE_AGENDAR = new Set(['top2', 'assessorado', 'clube', 'admin', 'analista', 'advogado', 'consultor']);
  const perfilRes = await sb(`perfis?id=eq.${user.id}&select=role,ativo`);
  if (!perfilRes.ok) {
    return new Response(JSON.stringify({ error: 'Não foi possível validar seu plano agora. Tente novamente em instantes.' }), { status: 503 });
  }
  const [perfilUser] = await perfilRes.json();
  if (!perfilUser || perfilUser.ativo === false || !PODE_AGENDAR.has(perfilUser.role)) {
    return new Response(JSON.stringify({ error: 'O agendamento de reuniões é exclusivo de assinantes do Investidor Pro / Assessoria.' }), { status: 403 });
  }

  // 1.3. Reuniões já existentes do caso: não reagendar o mesmo número já agendado (dedup contra
  // reserva repetida de slots) e exigir a 1ª antes da 2ª. Falha de leitura → 503 (fail-closed).
  const reuExistRes = await sb(`reunioes?caso_id=eq.${caso_id}&select=numero,status`);
  if (!reuExistRes.ok) {
    return new Response(JSON.stringify({ error: 'Não foi possível validar o caso agora. Tente novamente em instantes.' }), { status: 503 });
  }
  const reuExist = await reuExistRes.json();
  const listaReu = Array.isArray(reuExist) ? reuExist : [];
  if (listaReu.some((r) => Number(r.numero) === numero && r.status === 'agendada')) {
    return new Response(JSON.stringify({ error: 'Já existe uma reunião desse tipo agendada para este caso.' }), { status: 409 });
  }
  if (numero === 2 && !listaReu.some((r) => Number(r.numero) === 1 && r.status !== 'cancelada')) {
    return new Response(JSON.stringify({ error: 'A 2ª reunião só pode ser agendada após a 1ª.' }), { status: 403 });
  }

  // 1.5. GATE: a reunião com o analista só é liberada com os TRÊS relatórios concluídos
  // (Mercadológico + Documental + Laudo de Viabilidade). O gate do front (Analise.jsx) é
  // burlável por POST direto, então revalidamos no servidor. Aplica às DUAS reuniões (pentest
  // 19/11: numero=2 pulava este gate inteiro); a 2ª ainda exige a 1ª já existente, conferido
  // acima. Paridade com o front: o documental só conta quando NÃO está pendente
  // (precisaDocumentos != true).
  if (caso.imovel_id) {
    const enc = encodeURIComponent(caso.imovel_id);
    const uid = encodeURIComponent(user.id);
    try {
      // O LAUDO SAIU DO GATE (28/08). Ele deixou de ser gerado — a tela não o oferece mais —,
      // e um gate de servidor exigindo relatório que o produto não produz é um 403 que ninguém
      // consegue satisfazer: o cliente veria o botão liberado e a API recusando, sem caminho.
      // Mudar a tela sem mudar esta linha teria trocado um passo a mais por um beco sem saída.
      const [mR, dR] = await Promise.all([
        sb(`analises_mercado?user_id=eq.${uid}&imovel_id=eq.${enc}&status=eq.concluida&select=imovel_id&limit=1`),
        sb(`analises_documental?user_id=eq.${uid}&imovel_id=eq.${enc}&status=eq.concluida&select=result&limit=1`),
      ]);
      const [m, d2] = await Promise.all([mR.json(), dR.json()]);
      const mercadoOk = Array.isArray(m) && m.length > 0;
      const docOk = Array.isArray(d2) && d2.length > 0 && d2[0]?.result?.precisaDocumentos !== true;
      if (!(mercadoOk && docOk)) {
        return new Response(JSON.stringify({ error: 'É necessário gerar o Relatório Mercadológico e a Análise Documental antes de agendar a reunião com o analista.' }), { status: 403 });
      }
    } catch {
      return new Response(JSON.stringify({ error: 'Não foi possível validar seus relatórios agora. Tente novamente em instantes.' }), { status: 503 });
    }
  }

  // 2. Busca e reserva o slot atomicamente (usa update com condição disponivel=true)
  const slotRes = await sb(
    `slots_reuniao?id=eq.${slot_id}&disponivel=eq.true`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        disponivel: false,
        reservado_por: user.id,
        caso_id,
        reuniao_numero,
      }),
    }
  );

  if (!slotRes.ok || slotRes.status === 404) {
    return new Response(JSON.stringify({ error: 'Slot indisponível ou já reservado' }), { status: 409 });
  }
  const [slot] = await slotRes.json();
  if (!slot) return new Response(JSON.stringify({ error: 'Slot não encontrado ou já reservado' }), { status: 409 });

  // Sorteio/fixação do analista: definido na 1ª reunião e mantido no caso.
  // Usa o analista do slot; se ausente, sorteia entre os analistas ativos.
  if (!caso.analista_id) {
    let analistaId = slot.analista_id;
    if (!analistaId) {
      const ans = await (await sb('perfis?role=eq.analista&ativo=eq.true&select=id')).json();
      if (Array.isArray(ans) && ans.length) analistaId = ans[Math.floor(Math.random() * ans.length)].id;
    }
    // Fallback: sem NENHUM analista ativo, o ADMIN assume a função (mantém o fluxo
    // funcionando na largada). Quando um analista for habilitado, os novos casos
    // passam a sorteá-lo automaticamente (admin só entra como último recurso).
    if (!analistaId) {
      const adm = await (await sb('perfis?role=eq.admin&ativo=not.is.false&select=id&limit=1')).json();
      if (Array.isArray(adm) && adm.length) analistaId = adm[0].id;
    }
    if (analistaId) {
      await sb(`casos?id=eq.${caso_id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ analista_id: analistaId }) });
      caso.analista_id = analistaId;
    }
  }

  // 3. Sala: Google Meet com transcrição (16/12, dono) — uma sala por reunião, transcrição guardada depois pelo
  // meet-transcricoes-cron. Sem Google conectado (ou se ele recusar), cai na sala Daily de antes.
  const DAILY_KEY = process.env.DAILY_API_KEY;
  let meetLink = null;
  let roomName = null;
  const gm = await criarSalaMeet({ titulo: `Reunião ${reuniao_numero} com analista`, inicioISO: slot.data_hora, origem: 'analista', refId: `${caso_id}:${reuniao_numero}` });
  if (gm.sala) meetLink = gm.sala.uri;
  else console.warn('[agendar-reuniao] sem Google Meet, usando Daily:', gm.motivo);

  if (!meetLink && DAILY_KEY) {
    const inicioTs   = Math.floor(new Date(slot.data_hora).getTime() / 1000);
    const expiracaoTs = inicioTs + (30 + 90) * 60;
    roomName = `tsn-${caso_id.slice(0, 8)}-r${reuniao_numero}-${Date.now()}`;

    const dailyRes = await fetch(`${DAILY_API}/rooms`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${DAILY_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: roomName,
        privacy: 'private',
        properties: {
          exp: expiracaoTs,
          transcription_enabled_default: true,
          max_participants: 2,
          lang: 'pt',
          redirect_on_meeting_exit: APP_URL,
          enable_prejoin_ui: true,
          prejoin_ui_title: 'BidPro Brasil — Reunião de Assessoria',
          prejoin_ui_description: '⚠️ Esta reunião é automaticamente transcrita para fins de qualidade e auditoria interna (Lei 9.296/1996, Art. 10 e LGPD Art. 7º, I).',
        },
      }),
    });

    if (dailyRes.ok) {
      meetLink = `https://${DAILY_DOMAIN}.daily.co/${roomName}`;
      registrarUso('daily', 'sala', { unidades: 1 });
    }
  }

  // 4. Registra na tabela reunioes
  const reuniaoRes = await sb('reunioes', {
    method: 'POST',
    body: JSON.stringify({
      caso_id,
      numero: reuniao_numero,
      analista_id: caso.analista_id || slot.analista_id,
      cliente_id: user.id,
      data_hora: slot.data_hora,
      status: 'agendada',
      link_videochamada: meetLink,
      agendado_em: new Date().toISOString(),
    }),
  });
  const [reuniao] = await reuniaoRes.json();

  // 5. Busca dados do cliente e analista para email
  // O e-mail mora no Auth: pedir `email` a `perfis` dava 400 e derrubava a rota DEPOIS de reservar o horário (23/12).
  const pessoa = async (id) => {
    const [nome, email] = await Promise.all([
      sb(`perfis?id=eq.${id}&select=nome`).then(async (r) => { if (!r.ok) throw new Error(`perfil ilegível: ${r.status}`); return (await r.json())[0]?.nome; }),
      emailDoUsuario(id),
    ].map((p) => p.catch((e) => { console.error('[agendar-reuniao] dados da pessoa:', e?.message || e); return null; })));
    return { nome, email };
  };
  const [cliente, analista] = await Promise.all([pessoa(user.id), caso.analista_id ? pessoa(caso.analista_id) : null]);

  const dataFormatada = fmtDataHora(slot.data_hora);
  const tituloReu = reuniao_numero === 1 ? '1ª Reunião de Análise' : '2ª Reunião — Aprovação';

  // 5.5. Cria evento REAL no Google Calendar (convite + lembretes nativos).
  // Best-effort: se a Google falhar ou não estiver configurada, o agendamento segue.
  let gcalLink = null;
  try {
    const descricaoEvento = [
      'Reunião de assessoria imobiliária — BidPro Brasil.',
      caso.imovel_endereco ? `Imóvel: ${caso.imovel_endereco}` : '',
      meetLink ? `Videochamada: ${meetLink}` : '',
      `Caso: ${APP_URL}/#/caso/${caso_id}`,
      '⚠️ A reunião é transcrita (sem gravação de vídeo) para registro e melhoria da análise (LGPD Art. 7º, I).',
    ].filter(Boolean).join('\n');

    const ev = await criarEventoAgenda({
      titulo: `🏠 BidPro Brasil — ${tituloReu}`,
      descricao: descricaoEvento,
      local: meetLink || caso.imovel_endereco || undefined,
      inicioISO: slot.data_hora,
      duracaoMin: slot.duracao_min || 30,
      convidados: [
        cliente?.email ? { email: cliente.email, nome: cliente.nome } : null,
        analista?.email ? { email: analista.email, nome: analista.nome } : null,
      ].filter(Boolean),
    });
    if (ev) {
      gcalLink = ev.htmlLink;
      await sb(`reunioes?id=eq.${reuniao?.id}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ gcal_event_id: ev.eventId, gcal_html_link: ev.htmlLink }),
      });
    }
  } catch (e) {
    console.error('[agendar-reuniao] Google Calendar falhou:', e?.message || e);
  }

  // 6. Envia email ao cliente
  if (RESEND_KEY && cliente?.email) {
    const calLink = (() => {
      const d = new Date(slot.data_hora);
      const fmt = (dt) => dt.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
      const fim = new Date(d.getTime() + 30 * 60000);
      const p = new URLSearchParams({
        action: 'TEMPLATE',
        text: `BidPro Brasil — ${tituloReu}`,
        dates: `${fmt(d)}/${fmt(fim)}`,
        details: `Reunião de assessoria imobiliária.\n\n${meetLink ? `Link: ${meetLink}` : ''}\nImóvel: ${caso.imovel_endereco || ''}`,
      });
      return `https://calendar.google.com/calendar/render?${p.toString()}`;
    })();

    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'BidPro Brasil <noreply@bidprobrasil.com.br>',
        to: [cliente.email],
        subject: `✅ ${tituloReu} agendada — ${dataFormatada}`,
        html: `
          <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
            <h2 style="color:#0D63DB">Reunião confirmada!</h2>
            <p>Olá, <strong>${esc(cliente.nome) || 'cliente'}</strong>.</p>
            <p>Sua <strong>${tituloReu}</strong> foi agendada com sucesso:</p>
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px;margin:16px 0">
              <div><b>Data e hora:</b> ${dataFormatada}</div>
              <div><b>Duração:</b> 30 minutos</div>
              ${analista ? `<div><b>Analista:</b> ${esc(analista.nome)}</div>` : ''}
              <div><b>Imóvel:</b> ${esc(caso.imovel_endereco) || '-'}</div>
            </div>
            ${meetLink ? `<a href="${meetLink}" style="display:inline-block;padding:12px 24px;background:#0D63DB;color:white;border-radius:8px;text-decoration:none;font-weight:700">Acessar videochamada</a>` : ''}
            <p style="margin-top:20px"><a href="${gcalLink || calLink}" style="color:#0D63DB">📅 ${gcalLink ? 'Ver na sua Google Agenda' : 'Adicionar ao Google Agenda'}</a></p>
            <p style="font-size:12px;color:#94a3b8;margin-top:24px">⚠️ Esta reunião é transcrita (sem gravação de vídeo) para registro e melhoria da análise.</p>
          </div>
        `,
      }),
    });
  }

  // 7. Notifica o analista — 11/12 (dono): por NOTIFICAÇÃO no celular; o e-mail só sai se o push não chegou.
  const avisoAnalista = caso.analista_id
    ? await avisarAtendente({ userIds: [caso.analista_id], title: `📅 Nova ${tituloReu} — ${dataFormatada}`,
        body: `${cliente?.nome || 'Cliente'} · ${caso.imovel_endereco || 'imóvel'}`, url: '/#/admin', tag: `reuniao-${reuniao?.id || caso.id}` })
    : { ok: false };
  if (!avisoAnalista.ok && RESEND_KEY && analista?.email) {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'BidPro Brasil <noreply@bidprobrasil.com.br>',
        to: [analista.email],
        subject: `📅 Nova ${tituloReu} agendada — ${dataFormatada}`,
        html: `
          <div style="font-family:sans-serif;max-width:520px;margin:0 auto">
            <h2 style="color:#0D63DB">Nova reunião agendada</h2>
            <p><strong>${tituloReu}</strong> marcada pelo cliente:</p>
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:16px;margin:16px 0">
              <div><b>Cliente:</b> ${esc(cliente?.nome) || esc(user.id)}</div>
              <div><b>Data e hora:</b> ${dataFormatada}</div>
              <div><b>Imóvel:</b> ${esc(caso.imovel_endereco) || '-'}</div>
            </div>
            ${meetLink ? `<a href="${meetLink}" style="display:inline-block;padding:12px 24px;background:#0D63DB;color:white;border-radius:8px;text-decoration:none;font-weight:700">Acessar videochamada</a>` : ''}
          </div>
        `,
      }),
    });
  }

  return new Response(JSON.stringify({
    ok: true,
    reuniao_id: reuniao?.id,
    data_hora: slot.data_hora,
    meet_link: meetLink,
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
