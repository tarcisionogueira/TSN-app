export const config = { runtime: 'edge' };
import { getUser, getUserRoleById, unauthorized, forbidden } from './_auth.js';
import { checkRateLimit, getIP, rateLimitedResponse } from './_rate-limit.js';
import { registrarUso } from './_uso.js';
import { criarSalaMeet } from './_meet.js';

const DAILY_API = 'https://api.daily.co/v1';
const DOMAIN = 'tsn-reunioes';

export default async function handler(req) {

  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  const ip = getIP(req);
  const rl = await checkRateLimit(`criar-sala:${ip}`, 5, 60_000);
  if (!rl.ok) return rateLimitedResponse(rl.resetAt);

  const user = await getUser(req);
  if (!user) return unauthorized();
  const role = await getUserRoleById(user.id);
  if (!['admin', 'consultor', 'analista', 'advogado'].includes(role)) return forbidden('Apenas consultores podem criar salas de reunião');


  let reqBody;
  try {
    reqBody = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: 'JSON inválido' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  }
  const { solicitacaoId, reuniaoEm, duracaoMin = 30 } = reqBody;
  if (!solicitacaoId || !reuniaoEm) {
    return new Response(JSON.stringify({ error: 'solicitacaoId e reuniaoEm são obrigatórios' }), { status: 400 });
  }

  // Google Meet com transcrição (16/12, dono). Sem Google conectado, a sala Daily de antes.
  const gm = await criarSalaMeet({ titulo: 'Reunião da solicitação', inicioISO: new Date(reuniaoEm).toISOString(), origem: 'solicitacao', refId: solicitacaoId });
  if (gm.sala) {
    return new Response(JSON.stringify({ meetLink: gm.sala.uri, provedor: 'google_meet', transcricaoAuto: gm.sala.transcricaoAuto }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  }
  console.warn('[criar-sala-reuniao] sem Google Meet, usando Daily:', gm.motivo);
  const DAILY_KEY = process.env.DAILY_API_KEY;
  if (!DAILY_KEY) return new Response(JSON.stringify({ error: `Sem sala: Google (${gm.motivo}) e DAILY_API_KEY ausente` }), { status: 500 });

  const inicioTs = Math.floor(new Date(reuniaoEm).getTime() / 1000);
  // Sala expira 2h após o horário agendado (segurança)
  const expiracaoTs = inicioTs + (duracaoMin + 90) * 60;
  const roomName = `tsn-${solicitacaoId.slice(0, 8)}-${Date.now()}`;

  const res = await fetch(`${DAILY_API}/rooms`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${DAILY_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: roomName,
      privacy: 'private',
      properties: {
        exp: expiracaoTs,
        transcription_enabled_default: true,
        max_participants: 2,
        lang: 'pt',
        redirect_on_meeting_exit: process.env.APP_BASE_URL || 'https://bidprobrasil.com.br',
        advanced_chat: false,
        // Tela de entrada com aviso legal de transcrição (Lei 9.296/1996 Art. 10 + LGPD Art. 7º, I)
        enable_prejoin_ui: true,
        prejoin_ui_title: 'Reunião BidPro Brasil',
        prejoin_ui_description: '⚠️ Esta reunião é automaticamente transcrita para fins de qualidade e auditoria interna. Ao entrar, você declara ciência da transcrição, conforme Lei 9.296/1996, Art. 10 e LGPD (Lei 13.709/2018), Art. 7º, I.',
      },
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    console.error('Daily criar sala erro:', err);
    return new Response(JSON.stringify({ error: 'Erro ao criar sala Daily', detail: err }), { status: 500 });
  }

  const sala = await res.json();
  registrarUso('daily', 'sala', { unidades: 1 }); // 1 sala criada (cobrança por minuto-participante ocorre no uso)
  const meetLink = `https://${DOMAIN}.daily.co/${roomName}`;

  return new Response(JSON.stringify({ meetLink, roomName, sala }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}
