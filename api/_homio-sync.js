/**
 * Sincronia Homio → BidPro (05/12). Chamada pelo `homio-reenvio-cron` (o projeto está no teto de 100
 * crons da Vercel; por isso não ganhou cron próprio).
 *
 * Lê os contatos da Homio pela API (Integração Privada) e manda os que ainda não estão na BidPro para o
 * MESMO /api/homio-lead que a Homio chama — conta, ativação, aviso de volta e vínculo do lançador saem
 * pelo caminho de sempre, sem lógica duplicada.
 *
 * SEGMENTAÇÃO PELO TETO DE E-MAIL: cada conta nova manda uma ativação (transacional, que divide 80
 * vagas/dia com boas-vindas, contrato etc.). Então: no máx. LOTE_POR_RODADA por rodada, só uma rodada
 * por hora, só em horário comercial (12–21 UTC = 9h–18h de Brasília) e no máx. TETO_DIA contas/dia
 * contadas no banco. ~150 contatos antigos ≈ 5 dias, sem tomar a vaga de quem acabou de se cadastrar.
 *
 * Variáveis (nomes; valores só no painel): HOMIO_API_TOKEN (token da Integração Privada da Homio, com
 * escopo de leitura de contatos), HOMIO_LOCATION_ID (opcional; padrão = a subconta Nogueira).
 * Sem token: não faz nada e diz por quê (`pulado`) — não é "não há contato".
 */
import { escolherParaSincronia } from './_homio.js';
import { sb, APP_URL, SEGREDO } from './_homio-io.js';

const API = 'https://services.leadconnectorhq.com';
const LOCATION_PADRAO = 'NwuSaveGm8TjAV7Ij4in';
export const TETO_DIA = 30;
export const LOTE_POR_RODADA = 5;
// A sincronia usa campanhas PRÓPRIAS: é o que o teto diário conta (sem coluna nova no banco) e o que
// separa, no funil, o lead que veio pelo webhook do que foi resgatado aqui.
const CAMPANHA_RETRO = 'retroativo-2026';
const CAMPANHA_NOVO = 'lancamento-sync';
const CAMPANHAS_SYNC = [CAMPANHA_RETRO, CAMPANHA_NOVO];
const MAX_PAGINAS = 30; // 3.000 contatos; acima disso avisa em vez de parar calado

async function lerContatosHomio(token, locationId) {
  const todos = [];
  let url = `${API}/contacts/?locationId=${encodeURIComponent(locationId)}&limit=100`;
  for (let pag = 0; pag < MAX_PAGINAS; pag++) {
    const r = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Version: '2021-07-28', Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
    // Página que falhou NÃO é "acabaram os contatos" (forma nº 4): lança e a rodada não decide nada.
    if (!r.ok) throw new Error(`API Homio contatos HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 150)}`);
    const j = await r.json();
    const lote = Array.isArray(j?.contacts) ? j.contacts : null;
    if (!lote) throw new Error('API Homio: resposta sem `contacts`');
    todos.push(...lote);
    const m = j.meta || {};
    if (lote.length < 100 || !m.startAfterId) return { contatos: todos, completo: true };
    url = `${API}/contacts/?locationId=${encodeURIComponent(locationId)}&limit=100&startAfterId=${encodeURIComponent(m.startAfterId)}&startAfter=${encodeURIComponent(m.startAfter ?? '')}`;
  }
  return { contatos: todos, completo: false };
}

export async function sincronizarHomio({ agora = new Date(), forcar = false } = {}) {
  const token = (process.env.HOMIO_API_TOKEN || '').trim();
  if (!token) return { pulado: 'HOMIO_API_TOKEN não configurado' };
  const h = agora.getUTCHours();
  if (!forcar && (h < 12 || h > 21 || agora.getUTCMinutes() >= 10)) return { pulado: 'fora da janela (1x/hora, 12–21 UTC)' };

  // Quantas contas a sincronia já criou hoje (UTC, a janela do Resend).
  const inicio = new Date(agora); inicio.setUTCHours(0, 0, 0, 0);
  const c = await sb(`homio_leads?campanha=in.(${CAMPANHAS_SYNC.join(',')})&recebido_em=gte.${inicio.toISOString()}&select=id`, { method: 'HEAD', headers: { Prefer: 'count=exact' } });
  if (!c.ok) throw new Error(`contagem do dia HTTP ${c.status}`);
  const feitosHoje = Number(String(c.headers.get('content-range') || '').split('/')[1]);
  if (!Number.isFinite(feitosHoje)) throw new Error('contagem do dia ilegível');
  const vagas = Math.min(LOTE_POR_RODADA, TETO_DIA - feitosHoje);
  if (vagas <= 0) return { pulado: `teto do dia atingido (${feitosHoje}/${TETO_DIA})` };

  const vistosR = await sb('homio_leads?select=email&limit=20000');
  if (!vistosR.ok) throw new Error(`leitura de homio_leads HTTP ${vistosR.status}`);
  const vistos = (await vistosR.json()).map((l) => l.email);
  // O PostgREST corta em 1.000 linhas por padrão: lista cortada faria contato já atendido parecer novo
  // e receber outra conta/e-mail. Lista no teto = não decido (lança) até paginar isto.
  if (vistos.length >= 1000) throw new Error(`homio_leads com ${vistos.length} linhas: a leitura pode estar cortada — paginar antes de sincronizar`);

  const { contatos, completo } = await lerContatosHomio(token, (process.env.HOMIO_LOCATION_ID || LOCATION_PADRAO).trim());
  const { escolhidos, pulados } = escolherParaSincronia(contatos, vistos, { limite: vagas, agora: agora.getTime(), campanhaRetro: CAMPANHA_RETRO, campanhaNovo: CAMPANHA_NOVO });

  const out = { contatos: contatos.length, lista_completa: completo, feitos_hoje_antes: feitosHoje, enviados: [], falhas: [], pulados };
  for (const { campanha, corpo } of escolhidos) {
    const r = await fetch(`${APP_URL}/api/homio-lead?campanha=${encodeURIComponent(campanha)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-homio-secret': SEGREDO() },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(25000),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      out.enviados.push({ campanha, situacao: j.situacao || 'ok' });
    } else out.falhas.push(`${corpo.email}: HTTP ${r.status} ${j.error || ''}`.slice(0, 160));
  }
  return out;
}
