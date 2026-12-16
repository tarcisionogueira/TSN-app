/**
 * /api/juridico-devolutivas-cron — a IA lê as respostas do escritório e aprende (15/10, pedido do dono).
 *
 * Para cada resposta NOVA do jurídico ligada a um caso (email_caixa: direcao='entrada', caso_id, sem
 * análise ainda), lê a conversa inteira do caso (inclusive o histórico importado do Gmail da Reimob) e
 * grava em caso_acompanhamento_analise:
 *   - situação, último movimento e o que se aguarda;
 *   - o que é pendência NOSSA e, dentro dela, o que exige AÇÃO AGORA (`acao_agora`). Só a ação vai por e-mail ao dono
 *     (15/12: "evitar comunicações desnecessárias"): andamento, espera e monitoramento ficam gravados, sem e-mail;
 *   - o intervalo do próximo acompanhamento: 14 dias quando o que se espera é lento (decisão judicial,
 *     carta de arrematação, registro) ou a resposta se repete sem novidade; senão 7. O
 *     casos-acompanhamento-cron respeita casos.acompanhamento_intervalo_dias;
 *   - uma referência curta ao último ponto, citada no próximo e-mail ao escritório.
 * Lições GERAIS (valem para outros imóveis) entram em juridico_aprendizado, que o gerar-documental já lê.
 *
 * Uma análise por resposta (índice único em email_id). Falha da IA não grava nada e a resposta volta na
 * próxima rodada. `?seco=1` mostra a análise sem gravar nem avisar. `?caso=<uuid>` analisa a conversa do
 * caso mesmo sem resposta nova (backfill do histórico importado).
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import { isCronAuthorized } from './_auth.js';
import { iaTexto } from './_claude.js';
import { enviarEmail } from './_email.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const BASE         = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
const hdr = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
const sb  = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, headers: { ...hdr, ...(opts.headers || {}) } });
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const MAX_POR_RODADA = 5;
const AGUARDANDO = ['juiz', 'cartorio', 'cliente', 'escritorio', 'nos', 'nada'];

async function ler(path) {
  const r = await sb(path);
  if (!r.ok) throw new Error(`leitura ${path.split('?')[0]} HTTP ${r.status}`);
  return r.json();
}

const SISTEMA = `Você acompanha, para uma empresa de assessoria em leilões de imóveis, a pasta de um cliente que já arrematou o imóvel. Recebe a conversa por e-mail entre a empresa e o escritório de advocacia, em ordem cronológica. Responda SOMENTE com um JSON válido:
{"situacao":"2-3 frases: onde o processo está hoje","ultimo_movimento":"o último fato concreto, com data se houver","referencia_curta":"até 110 caracteres, para citar no próximo e-mail ao escritório (ex.: \\"o pedido de reconsideração para expedição da Carta de Arrematação, protocolado em 07/10\\")","aguardando":"juiz|cartorio|cliente|escritorio|nos|nada","pendencias_nossas":["o que a EMPRESA ou o CLIENTE precisa fazer, se houver"],"acao_agora":["só o que a EMPRESA ou o CLIENTE já pode e precisa fazer AGORA"],"intervalo_dias":7|14,"motivo_intervalo":"uma frase","licoes":[{"tema":"curto","licao":"regra geral útil para OUTROS imóveis, só se o escritório afirmou com clareza"}]}
Regras: nunca invente fatos, datas ou números; use só o que está nos e-mails. intervalo_dias=14 quando o que se espera depende de prazo longo de terceiros (decisão do juiz, expedição de carta, registro em cartório) ou quando as últimas respostas não trouxeram novidade; senão 7. acao_agora: só ação concreta que dependa da empresa ou do cliente e que já possa ser feita hoje (pagar guia que já chegou, enviar documento pedido, responder pergunta ou tomar decisão que o escritório pediu), com o prazo se houver. NÃO entra: aguardar, acompanhar, monitorar, manter controle, tarefa do escritório, nem o que só poderá ser feito depois de outra etapa (ex.: quitar valor cuja guia ainda não saiu). Também não entra o que já consta em "AÇÕES JÁ AVISADAS", salvo se o escritório cobrou de novo ou surgiu prazo novo. Sem nada assim, devolva []. Lições só quando forem regra geral (não fatos deste caso) e nunca com nome, CPF ou endereço de pessoa: elas entram nos relatórios de outros clientes. Sem travessões no texto.`;

// A IA às vezes classifica espera como ação ("acompanhar o despacho"): o código barra o que começa por verbo de espera ou é
// tarefa do escritório. Campo ausente ou fora do formato = não sei → avisa com as pendências (melhor um e-mail a mais que um prazo perdido).
const RE_ESPERA = /^(?:(?:a\s+)?(?:empresa|cliente|n[óo]s)\s*:\s*)?(?:aguard|acompanh|monitor|mant(?:er|enha)\s+(?:o\s+)?(?:controle|acompanhamento)|observar|ficar\s+atent)/i;
const RE_DO_ESCRITORIO = /^(?:o\s+)?(?:escrit[óo]rio|advogad[oa]s?|jur[íi]dico)\s*:/i;
export function acoesDeAgora(a = {}) {
  const fonte = Array.isArray(a.acao_agora) ? a.acao_agora : (Array.isArray(a.pendencias_nossas) ? a.pendencias_nossas : []);
  return fonte.map((x) => String(x || '').trim()).filter((x) => x && !RE_ESPERA.test(x) && !RE_DO_ESCRITORIO.test(x)).slice(0, 8);
}

// Nossos endereços (reencaminhamentos de importação, cópias internas) não são o escritório falando.
const RE_NOSSO = /@(reimob\.com\.br|bidprobrasil\.com\.br)$/i;
const autor = (m) => (m.direcao !== 'entrada' || RE_NOSSO.test(m.de_email || '') ? 'EMPRESA' : `ESCRITÓRIO/CLIENTE`);

// Anexo com leitura da IA (caso_documentos) entra pelo RESUMO, não só pelo nome: é o conteúdo que ensina.
function conversaTexto(msgs, docsPorPath = new Map()) {
  return msgs.map((m) => {
    const anexos = (m.anexos || []).map((a) => {
      const d = a?.arquivo ? docsPorPath.get(a.arquivo) : null;
      return d ? `${d.titulo || a.nome} (${String(d.resumo || '').slice(0, 300)})` : a?.nome;
    }).filter(Boolean);
    return `### ${String(m.criado_em).slice(0, 10)} · ${autor(m)} (${m.de_email})${anexos.length ? ` · anexos: ${anexos.join('; ')}` : ''}\n${String(m.texto || '').slice(0, 4000)}`;
  }).join('\n\n');
}

function lerJSON(txt) {
  const ini = txt.indexOf('{'), fim = txt.lastIndexOf('}');
  if (ini < 0 || fim < 0) return null;
  try { return JSON.parse(txt.slice(ini, fim + 1)); } catch { return null; }
}

async function analisarCaso(casoId, emailId, { seco }) {
  const [caso] = await ler(`casos?id=eq.${casoId}&select=id,imovel_id,imovel_endereco,cliente_id,tipo_leilao,acompanhamento_intervalo_dias,acompanhamento_intervalo_manual`);
  if (!caso) return { caso: casoId, erro: 'caso não encontrado' };
  const msgs = await ler(`email_caixa?caso_id=eq.${casoId}&pasta=neq.spam&pasta=neq.lixeira&select=id,direcao,de_email,criado_em,texto,anexos&order=criado_em.asc&limit=60`);
  if (!msgs.length) return { caso: casoId, erro: 'sem mensagens' };
  const docs = await ler(`caso_documentos?caso_id=eq.${casoId}&select=storage_path,titulo,resumo&limit=200`);
  const docsPorPath = new Map(docs.map((d) => [d.storage_path, d]));
  const lote = caso.imovel_id ? (await ler(`imoveis_leilao?id=eq.${caso.imovel_id}&select=estado,modalidade`))[0] : null;
  const uf = lote?.estado || (/\/([A-Z]{2})\b(?!.*\/[A-Z]{2}\b)/.exec(caso.imovel_endereco || '') || [])[1] || null;
  const modalidade = lote?.modalidade || caso.tipo_leilao || null;
  const avisadas = (await ler(`caso_acompanhamento_analise?caso_id=eq.${casoId}&select=acao_agora&order=criado_em.desc&limit=5`)).flatMap((x) => x.acao_agora || []);
  const ia = await iaTexto({ system: SISTEMA, prompt: `${avisadas.length ? `AÇÕES JÁ AVISADAS:\n${[...new Set(avisadas)].map((x) => `- ${x}`).join('\n')}\n\n` : ''}Conversa do caso (${caso.imovel_endereco || 'imóvel arrematado'}):\n\n${conversaTexto(msgs, docsPorPath)}`, maxTokens: 1500, primario: 'claude', timeoutMs: 60000 });
  // Falha da IA não é "nada a aprender": não grava, e a resposta volta na próxima rodada.
  if (!ia) return { caso: casoId, erro: 'IA indisponível' };
  const a = lerJSON(ia.texto);
  if (!a) return { caso: casoId, erro: 'IA respondeu fora do formato' };
  const intervalo = a.intervalo_dias === 14 ? 14 : 7;
  const linha = {
    caso_id: casoId, email_id: emailId || null,
    situacao: a.situacao || null, ultimo_movimento: a.ultimo_movimento || null,
    referencia_curta: a.referencia_curta ? String(a.referencia_curta).replace(/\s*[—–]\s*/g, ', ').slice(0, 140) : null,
    aguardando: AGUARDANDO.includes(a.aguardando) ? a.aguardando : null,
    pendencias_nossas: Array.isArray(a.pendencias_nossas) ? a.pendencias_nossas.filter(Boolean).slice(0, 8) : [],
    acao_agora: acoesDeAgora(a),
    intervalo_dias: intervalo, motivo_intervalo: a.motivo_intervalo || null, provedor: ia.provedor,
  };
  const licoes = (Array.isArray(a.licoes) ? a.licoes : []).filter((l) => l?.licao).slice(0, 5);
  if (seco) return { caso: casoId, analise: linha, licoes };

  const ins = await sb('caso_acompanhamento_analise', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(linha) });
  if (!ins.ok) {
    // 409 = esta resposta já foi analisada (rodada concorrente): não é falha.
    if (ins.status === 409) return { caso: casoId, ja_analisado: true };
    throw new Error(`gravar análise HTTP ${ins.status}: ${(await ins.text().catch(() => '')).slice(0, 200)}`);
  }
  // 12/11 (dono): frequência escolhida na tela do caso manda — a leitura das devolutivas só sugere quando não há escolha manual.
  if (!caso.acompanhamento_intervalo_manual && caso.acompanhamento_intervalo_dias !== intervalo) {
    const up = await sb(`casos?id=eq.${casoId}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ acompanhamento_intervalo_dias: intervalo }) });
    const mudou = up.ok ? await up.json() : [];
    if (!mudou.length) console.error(`[devolutivas] intervalo do caso ${casoId} NÃO atualizado: HTTP ${up.status}`);
  }
  if (licoes.length) {
    const r = await sb('juridico_aprendizado', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(licoes.map((l) => ({
      caso_id: casoId, imovel_id: caso.imovel_id || null, fonte: 'devolutiva', uf, modalidade, campo: `licao_escritorio:${String(l.tema || 'geral').slice(0, 60)}`,
      valor_ia: null, valor_advogado: String(l.licao).slice(0, 600), observacao: 'aprendido das devolutivas por e-mail (juridico-devolutivas-cron)',
    }))) });
    if (!r.ok) console.error(`[devolutivas] lições do caso ${casoId} não gravadas: HTTP ${r.status}`);
  }
  return { caso: casoId, analise: linha, licoes: licoes.length };
}

async function avisarDono(resultados) {
  const comPendencia = resultados.filter((r) => r.analise?.acao_agora?.length);
  if (!comPendencia.length) return;
  const admin = (await ler('perfis?role=eq.admin&ativo=eq.true&select=id,nome&order=created_at.asc&limit=1'))[0];
  const remet = admin ? (await ler(`equipe_email?user_id=eq.${admin.id}&select=endereco`))[0] : null;
  const para = process.env.ADMIN_ALERT_EMAIL || remet?.endereco;
  if (!para) { console.error('[devolutivas] sem destinatário para o resumo ao dono'); return; }
  const blocos = [];
  for (const r of comPendencia) {
    const [c] = await ler(`casos?id=eq.${r.caso}&select=imovel_endereco,cliente_id`);
    const [cli] = c ? await ler(`perfis?id=eq.${c.cliente_id}&select=nome`) : [null];
    const a = r.analise;
    blocos.push(`<h3 style="margin:18px 0 4px">${esc(cli?.nome || 'Cliente')} · ${esc(c?.imovel_endereco || '')}</h3>`
      + `<p style="margin:4px 0">${esc(a.situacao || '')}</p>`
      + (a.ultimo_movimento ? `<p style="margin:4px 0;color:#475569">Último movimento: ${esc(a.ultimo_movimento)}</p>` : '')
      + (a.acao_agora.length ? `<p style="margin:4px 0"><b>O que fazer agora:</b></p><ul>${a.acao_agora.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '')
      + `<p style="margin:4px 0;color:#475569">Próximo acompanhamento: ${a.intervalo_dias === 14 ? 'quinzenal' : 'semanal'} (${esc(a.motivo_intervalo || '')})</p>`);
  }
  const env = await enviarEmail({
    from: `BidPro Brasil <${remet?.endereco || 'contato@bidprobrasil.com.br'}>`, to: para,
    subject: `Jurídico: ${comPendencia.length === 1 ? '1 caso precisa' : `${comPendencia.length} casos precisam`} de uma ação sua`,
    html: `<div style="font-family:Arial,sans-serif;max-width:640px;color:#1e293b;line-height:1.55">${blocos.join('')}<p style="margin-top:18px"><a href="${BASE}/atendimento">Abrir a caixa de e-mail</a></p></div>`,
    meta: { tipo: 'devolutivas_juridico' },
  }).catch((e) => ({ ok: false, error: e?.message }));
  if (!env?.ok) console.error('[devolutivas] resumo ao dono falhou:', env?.error);
}

async function handler(req) {
  if (!isCronAuthorized(req)) return new Response(JSON.stringify({ error: 'não autorizado' }), { status: 401 });
  const url = new URL(req.url, BASE);
  const seco = url.searchParams.get('seco') === '1';
  const casoForcado = url.searchParams.get('caso');
  const res = { seco, analisados: 0, falhas: 0, resultados: [] };
  try {
    let alvos;
    if (casoForcado) {
      if (!/^[0-9a-f-]{36}$/i.test(casoForcado)) throw new Error('caso inválido');
      alvos = [{ caso_id: casoForcado, id: null }];
    } else {
      // Respostas do escritório ligadas a caso, das últimas 3 semanas, ainda sem análise.
      const desde = new Date(Date.now() - 21 * 864e5).toISOString();
      const novas = await ler(`email_caixa?direcao=eq.entrada&caso_id=not.is.null&pasta=eq.entrada&criado_em=gte.${desde}&de_email=not.ilike.*@reimob.com.br&de_email=not.ilike.*@bidprobrasil.com.br&select=id,caso_id,criado_em&order=criado_em.asc&limit=50`);
      const ids = novas.map((n) => n.id);
      const feitas = ids.length ? await ler(`caso_acompanhamento_analise?email_id=in.(${ids.join(',')})&select=email_id`) : [];
      const ja = new Set(feitas.map((f) => f.email_id));
      // 19/10: a análise só grava a linha da resposta MAIS RECENTE; as anteriores do mesmo caso ficavam
      // "sem análise" e o caso era reanalisado na rodada seguinte (3 respostas = 3 IAs e 3 resumos ao dono).
      // Resposta anterior à última análise do caso já está coberta por ela.
      const casosIds = [...new Set(novas.filter((n) => !ja.has(n.id)).map((n) => n.caso_id))];
      const ultimas = casosIds.length ? await ler(`caso_acompanhamento_analise?caso_id=in.(${casosIds.join(',')})&select=caso_id,criado_em&order=criado_em.desc`) : [];
      const ultimaPorCaso = new Map();
      for (const u of ultimas) if (!ultimaPorCaso.has(u.caso_id)) ultimaPorCaso.set(u.caso_id, u.criado_em);
      const coberta = (n) => ultimaPorCaso.has(n.caso_id) && new Date(n.criado_em) <= new Date(ultimaPorCaso.get(n.caso_id));
      // Uma análise por caso por rodada (a da resposta mais recente cobre as anteriores).
      const porCaso = new Map();
      for (const n of novas) if (!ja.has(n.id) && !coberta(n)) porCaso.set(n.caso_id, n);
      alvos = [...porCaso.values()].slice(0, MAX_POR_RODADA);
    }
    for (const a of alvos) {
      try {
        const r = await analisarCaso(a.caso_id, a.id, { seco });
        res.resultados.push(r);
        if (r.analise) res.analisados++;
        if (r.erro) res.falhas++;
      } catch (e) {
        res.falhas++;
        res.resultados.push({ caso: a.caso_id, erro: e?.message });
        console.error(`[devolutivas] caso ${a.caso_id}:`, e?.message);
      }
    }
    if (!seco) await avisarDono(res.resultados);
  } catch (e) {
    console.error('[devolutivas] falhou:', e?.message);
    return new Response(JSON.stringify({ ok: false, erro: e?.message, ...res }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
  console.log('[devolutivas]', JSON.stringify({ analisados: res.analisados, falhas: res.falhas }));
  return new Response(JSON.stringify({ ok: true, ...res }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

export const GET = handler;
export const POST = handler;
