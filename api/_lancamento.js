/**
 * LANÇAMENTO — fonte única (12/12, dono). Tudo que fala da palestra/lançamento (IA do WhatsApp, confirmação de
 * inscrição, e-mails de convite/lembrete/ativação, porta da Homio) lê daqui, de `app_config.wa_lancamentos`
 * (editado em Admin › Lançamentos, ou pelo comando dos coprodutores no WhatsApp). Data escrita à mão em texto é
 * o que este módulo existe para eliminar: em 12/12 havia "terça, 15 de dezembro" fixo em 7 arquivos.
 *
 * Cada lançamento tem a SUA campanha (`campanha`): homio_leads é único por (e-mail, campanha), então reaproveitar
 * `lancamento` impediria quem veio a um lançamento de se inscrever no próximo. O de 15/12 ficou com `lancamento`
 * (os leads já existem assim); os novos nascem `lanc-AAAAMMDD`. A Homio continua chamando `?campanha=lancamento`
 * e a porta resolve para a campanha do lançamento vigente — ninguém reconfigura a página a cada lançamento.
 *
 * COMANDO DOS COPRODUTORES (WhatsApp, receptivo: eles escrevem, a resposta sai na janela gratuita):
 *   "próximo lançamento 19/01 às 20h"  → o sistema mostra o que entendeu e pede SIM
 *   "sim"                               → grava o novo lançamento (copiando título, oferta e link do anterior)
 * Números autorizados: `app_config.coprodutores_wa` (JSON com telefones no formato 55DDDNNNNNNNN).
 */
import { aulaAnterior, lancamentoVigente } from './_wa-acervo.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const hdr = (extra = {}) => ({ apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...extra });
const TZ = 'America/Sao_Paulo';
export const CAMPANHA_GENERICA = 'lancamento';
const PRAZO_CONFIRMAR_MS = 2 * 3600e3;

async function lerConfig(chave) {
  const r = await fetch(`${SB}/rest/v1/app_config?key=eq.${chave}&select=value`, { headers: hdr(), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`app_config ${chave} HTTP ${r.status}`);
  const [row] = await r.json();
  if (!row?.value) return null;
  return typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
}
async function gravarConfig(chave, valor) {
  const r = await fetch(`${SB}/rest/v1/app_config?on_conflict=key`, {
    method: 'POST', headers: hdr({ Prefer: 'resolution=merge-duplicates,return=representation' }),
    body: JSON.stringify({ key: chave, value: JSON.stringify(valor) }), signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`app_config ${chave} gravar HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 120)}`);
  const rows = await r.json().catch(() => []);
  if (!rows?.length) throw new Error(`app_config ${chave}: gravação não confirmada`);
}

export async function lerLancamentos() {
  const v = await lerConfig('wa_lancamentos');
  return Array.isArray(v) ? v : [];
}

/** O próximo lançamento que AINDA VAI ACONTECER (o de data mais próxima). null = nenhum.
 * 13/12: exige `data` futura. Com `fecha_em` (a condição especial vale dias DEPOIS da palestra), o lançamento segue
 * "vigente" para a IA citar a oferta — mas inscrição, convite e lembrete não podem chamar para uma palestra que já foi. */
export function proximoLancamento(lista, agora = new Date()) {
  return (lista || []).filter((l) => lancamentoVigente(l, agora) && l.data && Date.parse(l.data) > agora.getTime())
    .sort((a, b) => Date.parse(a.data) - Date.parse(b.data))[0] || null;
}

// Lançamentos até o de 15/12/2026 usam a genérica (os leads já existem assim); os seguintes, `lanc-AAAAMMDD` pela
// data em Brasília — vale também para o cadastrado pela tela, que não preenche `campanha`.
const ULTIMO_GENERICO = Date.parse('2026-12-16T03:00:00Z');
export function campanhaDoLancamento(l) {
  if (l?.campanha) return l.campanha;
  const t = l?.data ? Date.parse(l.data) : NaN;
  if (!Number.isFinite(t) || t < ULTIMO_GENERICO) return CAMPANHA_GENERICA;
  return `lanc-${new Date(t - 3 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '')}`;
}

/** Textos de data prontos para mensagem/e-mail, sempre no horário de Brasília. */
export function formatarLancamento(l) {
  if (!l?.data) return null;
  const d = new Date(l.data);
  const parte = (o) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, ...o }).format(d);
  const diaSemana = parte({ weekday: 'long' });            // terça-feira
  const dia = parte({ day: '2-digit', month: '2-digit' });  // 15/12
  const diaMes = parte({ day: 'numeric', month: 'long' });  // 15 de dezembro
  const h = parte({ hour: '2-digit', minute: '2-digit', hour12: false }).replace(/^24/, '00');
  const hora = h.endsWith(':00') ? `${Number(h.slice(0, 2))}h` : h.replace(':', 'h');
  return {
    data: l.data, titulo: l.titulo, link: l.link || null, grupo: l.grupo || null, sala: l.sala || null, campanha: campanhaDoLancamento(l),
    diaSemana, dia, diaMes, hora,
    curto: `${diaSemana}, ${dia}, às ${hora}`,                // terça-feira, 15/12, às 20h
    extenso: `${diaSemana}, ${diaMes}, às ${hora}`,          // terça-feira, 15 de dezembro, às 20h
    diasAte: Math.ceil((Date.parse(l.data) - Date.now()) / 86400e3),
  };
}

/** Atalho: o próximo lançamento já formatado (ou null). Lança se a configuração estiver ilegível. */
export async function lancamentoAtual() {
  const lista = await lerLancamentos(); const prox = proximoLancamento(lista); const f = formatarLancamento(prox);
  return f && { ...f, desde: aulaAnterior(lista, prox) };
}

/** A campanha que a inscrição genérica (`lancamento`) deve usar agora. Na dúvida, a genérica. */
export async function resolverCampanha(campanha) {
  if (campanha !== CAMPANHA_GENERICA) return campanha;
  try { return campanhaDoLancamento(proximoLancamento(await lerLancamentos())); }
  catch (e) { console.warn('[lancamento] campanha não resolvida, usa a genérica:', e?.message || e); return campanha; }
}

// ─── Comando dos coprodutores ────────────────────────────────────────────────────────────────────────────
const RE_COMANDO = /pr[oó]xim[oa]\s+(lan[cç]amento|palestra)/i;
const RE_SIM = /^\s*(sim|confirmo|confirma|isso|ok|pode)\b/i;

/** "19/01", "19/01/2027", "às 20h", "20:30" → Date em UTC (Brasília = UTC-3). null se não houver data. */
export function lerDataDoTexto(texto, agora = new Date()) {
  const m = String(texto || '').match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (!m) return null;
  const dia = Number(m[1]); const mes = Number(m[2]);
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return null;
  const resto = String(texto).slice(m.index + m[0].length);
  const hm = resto.match(/\b(\d{1,2})\s*(?:h|:)\s*(\d{2})?/i);
  const hora = hm ? Number(hm[1]) : 20; const min = hm?.[2] ? Number(hm[2]) : 0;
  if (hora > 23 || min > 59) return null;
  let ano = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : agora.getUTCFullYear();
  let d = new Date(Date.UTC(ano, mes - 1, dia, hora + 3, min));
  if (!m[3] && d < agora) d = new Date(Date.UTC(++ano, mes - 1, dia, hora + 3, min));
  if (d.getUTCDate() !== dia && hora + 3 < 24) return null; // 31/02 etc.
  return d;
}

/**
 * Trata a mensagem de um coprodutor. Devolve o texto a responder, ou null quando a mensagem não é comando
 * (aí a conversa segue o fluxo normal). Nunca grava sem o SIM explícito do mesmo número.
 */
export async function comandoCoprodutor(tel, texto) {
  const autorizados = (await lerConfig('coprodutores_wa').catch(() => null)) || [];
  if (!Array.isArray(autorizados) || !autorizados.map(String).includes(String(tel))) return null;

  if (RE_COMANDO.test(texto)) {
    const data = lerDataDoTexto(texto);
    if (!data) return 'Entendi que é sobre o próximo lançamento, mas não achei a data. Mande assim: "próximo lançamento 19/01 às 20h".';
    if (data <= new Date()) return 'Essa data já passou. Confira e mande de novo, por exemplo: "próximo lançamento 19/01 às 20h".';
    await gravarConfig('wa_lancamento_proposto', { tel: String(tel), data: data.toISOString(), em: new Date().toISOString() });
    const f = formatarLancamento({ data: data.toISOString() });
    return `Entendi: próximo lançamento na ${f.extenso} (horário de Brasília). Vou copiar título, oferta e link do lançamento anterior; o grupo do WhatsApp fica em branco até você cadastrar o novo em Admin › Lançamentos.\n\nResponda SIM para confirmar.`;
  }

  // DEPOIS DO LANÇAMENTO (12/12, dono): passado o último e sem próximo cadastrado, a primeira mensagem do coprodutor
  // (no máx. 1x/dia) recebe a pergunta — receptivo, na janela que ele mesmo abriu. Não é comando: só pergunta.
  if (!RE_SIM.test(texto)) {
    const lista = await lerLancamentos().catch(() => null);
    if (lista && !proximoLancamento(lista) && lista.some((l) => l.data && Date.parse(l.data) < Date.now())) {
      const ja = await lerConfig('wa_lancamento_perguntado').catch(() => null);
      if (!ja?.[tel] || Date.now() - Date.parse(ja[tel]) > 24 * 3600e3) {
        await gravarConfig('wa_lancamento_perguntado', { ...(ja || {}), [tel]: new Date().toISOString() });
        return 'O último lançamento já passou e ainda não há o próximo cadastrado. Qual a data do próximo? Responda assim: "próximo lançamento 19/01 às 20h".\n\n'
          + 'E as campanhas: mantemos título, oferta e link do anterior, ou muda algo? Se mudar, me diga o que (ou ajuste em Admin › Lançamentos).\n\n'
          + '(Pergunto no máximo uma vez por dia; se quiser falar de outra coisa, mande de novo.)';
      }
    }
  }

  if (RE_SIM.test(texto)) {
    const prop = await lerConfig('wa_lancamento_proposto').catch(() => null);
    if (!prop?.data || String(prop.tel) !== String(tel) || Date.now() - Date.parse(prop.em) > PRAZO_CONFIRMAR_MS) return null;
    const lista = await lerLancamentos();
    const base = [...lista].sort((a, b) => Date.parse(b.data || 0) - Date.parse(a.data || 0))[0] || {};
    const campanha = campanhaDoLancamento({ data: prop.data });
    if (lista.some((l) => campanhaDoLancamento(l) === campanha)) return `Já existe um lançamento cadastrado para ${formatarLancamento({ data: prop.data }).dia}. Nada mudou.`;
    const novo = { titulo: base.titulo, oferta: base.oferta, link: base.link, data: prop.data, ativo: true, campanha, criado_por_wa: String(tel) };
    await gravarConfig('wa_lancamentos', [...lista, novo]);
    await gravarConfig('wa_lancamento_proposto', {});
    const f = formatarLancamento(novo);
    return `Pronto: lançamento de ${f.extenso} cadastrado (campanha ${campanha}). Depois que o atual passar, a IA e as inscrições passam a apontar para ele sozinhas. Ajuste título, oferta e grupo em Admin › Lançamentos se precisar.`;
  }
  return null;
}
