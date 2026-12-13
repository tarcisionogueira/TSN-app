// AGENTE DE DEFESA / LAUDO DE VIABILIDADE (3º documento) — NO SERVIDOR, persistente.
//
// Consolida os DOIS relatórios já gerados — MERCADOLÓGICO + VIABILIDADE FINANCEIRA
// (analises_mercado) e DOCUMENTAL + JURÍDICO (analises_documental) — num PARECER
// FINAL DE DEFESA com veredito (aprovado/condicional/reprovado).
//
// ECONOMIA DELIBERADA: este agente NÃO reprocessa fontes pagas. Ele NÃO usa
// web_search nem Bright Data — apenas LÊ os resultados dos outros dois relatórios
// e faz UMA passada de IA de síntese. Assim o 3º documento é barato e não drena
// cota de scraping/pesquisa. Espelha a mecânica de gerar-analise/gerar-documental.
export const config = { runtime: 'nodejs', maxDuration: 180 };

import { getUser, isCronAuthorized } from './_auth.js';
import { logAtividade } from './_atividade.js';
import { anthropicFetch } from './_claude.js';
import { custoRespostaClaude, registrarCustoGeracao } from './_uso.js';
import { resumoAprendizadoTexto, recalcularArremate } from './_arremate-aprendizado.js';
import { aprenderNaEmissao, vicioRegen } from './_aprendizado.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const CLAUDE_KEY   = process.env.CLAUDE_KEY;
const MODEL = 'claude-sonnet-4-6';
// Rodapé fixo do laudo. No ESCOPO DO MÓDULO porque a checagem de "laudo vazio" (fora da
// IIFE de geração) precisa descontá-lo para medir o conteúdo REAL do parecer.
const AVISO = '\n\n§ SEÇÃO: LEMBRETE\nEste laudo de viabilidade é um parecer consolidado gerado com apoio de inteligência artificial a partir dos dois relatórios anteriores — tem caráter de apoio à decisão e não substitui a análise de um profissional nem a verificação presencial. Recomendamos agendar a reunião com um analista para validar o veredito antes de qualquer lance.';

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}
// LANÇA em não-2xx (04/10, varredura) — mesmo contrato do mercadológico/documental.
async function upsertLaudo(row) {
  const r = await sb('analises_laudo?on_conflict=user_id,imovel_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...row, updated_at: new Date().toISOString() }),
  });
  if (!r.ok) throw new Error(`analises_laudo ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
}
function extractText(data) {
  if (!data?.content) return '';
  return data.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
}
// Fecha strings/colchetes/chaves abertos num JSON TRUNCADO (resposta cortada no
// max_tokens). Idêntico ao do documental — que o tem desde sempre, e por isso nunca
// perdeu um parecer inteiro por um corte no fim. O laudo era o ÚNICO dos três sem
// esta rede: JSON cortado virava `{}` e o relatório saía vazio, com o veredito
// 'condicional' do default e o parecer contendo apenas o aviso de rodapé.
function fecharJSONtruncado(frag) {
  let out = frag, inStr = false, esc = false;
  const st = [];
  for (let k = 0; k < out.length; k++) {
    const ch = out[k];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') st.push(ch === '{' ? '}' : ']');
    else if (ch === '}' || ch === ']') st.pop();
  }
  if (inStr) out += '"';
  out = out.replace(/\\+$/, '');
  out = out.replace(/[\s,]+$/, '');
  out = out.replace(/:\s*$/, ': null');
  out = out.replace(/,\s*"[^"]*"\s*$/, '');
  out = out.replace(/[\s,]+$/, '');
  while (st.length) out += st.pop();
  return out;
}
function parseJSON(text) {
  if (!text) return null;
  const clean = text.trim();
  try { return JSON.parse(clean); } catch {}
  const md = clean.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (md) { try { return JSON.parse(md[1].trim()); } catch {} }
  const obj = clean.match(/\{[\s\S]*\}/);
  if (obj) { try { return JSON.parse(obj[0]); } catch {} }
  const i = clean.indexOf('{');
  if (i >= 0) {
    const s = clean.slice(i).replace(/```/g, '');
    try { return JSON.parse(fecharJSONtruncado(s)); } catch {}
    for (const m of ['"', '}', ']']) {
      const p = s.lastIndexOf(m);
      if (p > 0) { try { return JSON.parse(fecharJSONtruncado(s.slice(0, p + 1))); } catch {} }
    }
  }
  return null;
}
// Custo REAL acumulado desta geração (a função Vercel processa 1 requisição por
// instância → é seguro acumular em módulo e zerar por request).
let _custoMicroReq = 0;
async function anthropic(payload, fetchOpts) {
  const headers = { 'x-api-key': CLAUDE_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  const r = await anthropicFetch({ method: 'POST', headers, body: JSON.stringify(payload) }, fetchOpts);
  // FALHA-ALTO: erro NÃO-retryável do Anthropic não pode virar {} silencioso (laudo "vazio").
  // Loga e propaga p/ o handler gravar status=erro e o self-heal re-tentar. Igual à /analise.
  if (!r.ok) {
    let corpo = ''; try { corpo = JSON.stringify(await r.clone().json()); } catch { try { corpo = await r.text(); } catch { /* corpo indisponível */ } }
    console.error('[anthropic:laudo] HTTP', r.status, String(corpo).slice(0, 600));
    throw new Error(`anthropic_http_${r.status}`);
  }
  const j = await r.json();
  try { _custoMicroReq += custoRespostaClaude(payload?.model, j?.usage); } catch { /* medição nunca quebra a geração */ }
  return j;
}
async function ultimoConcluido(tabela, userId, imovelId) {
  const r = await sb(`${tabela}?user_id=eq.${userId}&imovel_id=eq.${encodeURIComponent(String(imovelId))}&status=eq.concluida&select=result,data_leilao,updated_at&order=updated_at.desc&limit=1`);
  // 19/10 (forma 2/4): `null` aqui significa "não existe" — devolvê-lo também em falha de leitura mandava quem
  // JÁ tem os dois relatórios "gerar o Mercadológico" de novo (IA à toa). Falha agora é falha.
  if (!r.ok) throw Object.assign(new Error(`leitura de ${tabela} falhou: HTTP ${r.status}`), { leitura: true });
  const [row] = await r.json().catch(() => []);
  return row || null;
}

// Resumo enxuto dos dois relatórios (só o que importa p/ a defesa) — controla custo.
function resumoMercado(m) {
  if (!m) return 'RELATÓRIO MERCADOLÓGICO: ausente.';
  const merc = m.mercado || {};
  const idx = merc.indiceBidPro || {};                 // base própria (venda_m2/aluguel_m2/nivel)
  const val = merc.valorizacao || {};                  // curva R$/m² por ano (serie/…_pct)
  const partes = [
    // NUNCA imprimir "R$ 0" aqui: o laudo lê isto como "o imóvel não vale nada" e reprova.
    // Aconteceu em 31/07 (imóvel 1d117f3c), com o mercadológico sem `valorMercado` mas com
    // preço/m² de R$ 10.049. O gate acima já barra este caso; a frase fica como segunda
    // barreira, porque um relatório antigo reprocessado pode chegar aqui sem o campo.
    Number(m.valorMercado) > 0
      ? `- Valor de mercado estimado: R$ ${Number(m.valorMercado).toLocaleString('pt-BR')}`
      : '- Valor de mercado estimado: NÃO ESTIMADO nesta pesquisa. NÃO trate como zero e NÃO conclua prejuízo por ausência de referência: aponte a falta da estimativa como LACUNA a suprir antes do lance.',
    merc.precoMedioM2 ? `- Preço médio/m²: R$ ${Number(merc.precoMedioM2).toLocaleString('pt-BR')}` : '',
    merc.aluguelMedio ? `- Aluguel médio: R$ ${Number(merc.aluguelMedio).toLocaleString('pt-BR')} (yield ${(merc.yieldBruto||0).toFixed?.(1) || merc.yieldBruto || 0}% bruto)` : '',
    merc.referenciaFipeZap?.encontrado ? `- FipeZAP ${merc.referenciaFipeZap.localidade || ''}: R$ ${Number(merc.referenciaFipeZap.precoMedioM2||0).toLocaleString('pt-BR')}/m², valorização 12m ${(Number(merc.referenciaFipeZap.valorizacao12m)||0).toFixed(1)}%` : '',
    // ÍNDICE BIDPRO (aprendizado da plataforma): a base própria consolidada das análises
    // já rodadas. O laudo de viabilidade DEVE cruzá-la com o FipeZAP e usá-la como
    // referência independente de revenda/renda — antes só chegava aqui indiretamente.
    (Number(idx.venda_m2) > 0 || Number(idx.aluguel_m2) > 0)
      ? `- Índice BidPro (base própria, nível ${idx.nivel || 'regional'}): ${Number(idx.venda_m2) > 0 ? `venda R$ ${Number(idx.venda_m2).toLocaleString('pt-BR')}/m²` : ''}${Number(idx.aluguel_m2) > 0 ? `${Number(idx.venda_m2) > 0 ? ' · ' : ''}locação R$ ${Number(idx.aluguel_m2).toLocaleString('pt-BR')}/m²/mês` : ''} (referência interna independente — cruzar com o FipeZAP)`
      : '',
    Array.isArray(val.serie) && val.serie.length >= 2
      ? `- Valorização BidPro (R$/m² de venda por ano, base própria): ${val.serie.map(p => `${p.ano}: R$ ${Number(p.m2).toLocaleString('pt-BR')}`).join(' · ')} — variação ${Number(val.valorizacao_periodo_pct||0).toFixed(1)}% no período (${Number(val.valorizacao_aa_pct||0).toFixed(1)}% a.a.); leitura de TENDÊNCIA da microrregião` : '',
    merc.comentario ? `- Leitura de mercado: ${String(merc.comentario).slice(0, 600)}` : '',
  ].filter(Boolean);
  const parecer = m.parecer ? `\nPARECER MERCADOLÓGICO/FINANCEIRO (na íntegra):\n${String(m.parecer).slice(0, 6000)}` : '';
  return `RELATÓRIO MERCADOLÓGICO + VIABILIDADE FINANCEIRA:\n${partes.join('\n')}${parecer}`;
}
function resumoDocumental(d) {
  if (!d) return 'RELATÓRIO DOCUMENTAL/JURÍDICO: ausente.';
  const riscos = Array.isArray(d.riscos) ? d.riscos : [];
  const rTxt = riscos.length
    ? riscos.map(r => `  · [${(r.severidade || 'informativo').toUpperCase()}] ${r.descricao || r.categoria}${r.constaNaDoc === false ? ' (não consta na documentação — confirmar)' : ''}`).join('\n')
    : '  · Nenhum risco discriminado.';
  const lacunas = Array.isArray(d.lacunas) && d.lacunas.length ? `\nLACUNAS/DILIGÊNCIAS PENDENTES:\n${d.lacunas.map(l => '  · ' + l).join('\n')}` : '';
  const parecer = d.parecer ? `\nPARECER DOCUMENTAL/JURÍDICO (na íntegra):\n${String(d.parecer).slice(0, 6000)}` : '';
  return `RELATÓRIO DOCUMENTAL + JURÍDICO:\n- Nível de risco: ${d.nivelRisco || 'não classificado'}\nRISCOS IDENTIFICADOS:\n${rTxt}${lacunas}${parecer}`;
}

function promptDefesa(im, resMerc, resDoc) {
  return `Você é o GESTOR SÊNIOR de decisão do BidPro Brasil. Sua função é emitir o PARECER FINAL DE VIABILIDADE (laudo de defesa) de uma arrematação em leilão, CONSOLIDANDO os dois relatórios abaixo — o mercadológico/financeiro e o documental/jurídico. Você NÃO refaz as análises; você as PONDERA e conclui.

IMÓVEL: ${im.tipo || 'imóvel'} — ${im.endereco || ''}, ${im.cidade || ''}/${im.estado || ''}

════════ ENTRADA 1 ════════
${resMerc}

════════ ENTRADA 2 ════════
${resDoc}

════════ SUA TAREFA ════════
Além de consolidar, você é o MODERADOR/CONTROLE DE QUALIDADE dos dois relatórios:
avalie a CONFIANÇA de cada um (0–100: completude + consistência + presença de dados
concretos vs. "não consta"), aponte CONTRADIÇÕES entre eles (ex.: mercadológico diz
"ótimo desconto" mas o documental achou ocupação/ônus que corrói a margem) e as
LACUNAS CRÍTICAS que faltam para decidir. Se houver contradição relevante ou um
relatório com confiança baixa (<50), marque "recomendaRevisao": true (o caso deve
ser revisado antes do lance).

Emita um VEREDITO consolidado, cruzando as duas visões:
- "aprovado": mercado/financeiro favorável E sem risco jurídico bloqueante.
- "condicional": vale a pena, MAS depende de resolver diligências/pendências (ex.: confirmar débitos, ocupação, laudêmio) ou de respeitar um teto de lance. Liste as CONDIÇÕES objetivas.
- "reprovado": retorno insuficiente OU risco jurídico bloqueante que inviabiliza/onera demais a operação.

REGRAS:
- Um RISCO BLOQUEANTE no jurídico derruba para "reprovado" ou "condicional" mesmo com bom retorno — explique o porquê.
- VULNERABILIDADE NA OCUPAÇÃO (idoso, PcD, criança, vulnerabilidade social) é fator de RESISTÊNCIA/ATRASO na desocupação e deve entrar como CONDIÇÃO/diligência em TODO imóvel — o status "ocupado/desocupado" do edital é notoriamente furado (dito desocupado com moradores e vice-versa), então a verificação em campo é sempre necessária, mesmo que o documental não tenha apontado ocupação. Trate como "condicional", nunca bloqueio automático, e liste a verificação lícita (consulta processual/prioridade de tramitação se judicial, visita ao imóvel). Nunca sugira consultar dados de saúde/SUS — é ilegal (LGPD) e não deve constar como diligência.
- ÍNDICE BIDPRO (aprendizado da plataforma): se a Entrada 1 trouxer o "Índice BidPro" e/ou a "Valorização BidPro" (base própria da plataforma), CRUZE-os com o FipeZAP e com o valor de mercado. Se o Índice divergir muito do FipeZAP, comente e ancore a defesa na referência mais CONSERVADORA. Use a valorização por ano como leitura de TENDÊNCIA da microrregião (nunca como promessa de retorno futuro).
- Retorno abaixo de 30% (investimento) sem economia relevante = "reprovado".
- Seja HONESTO e OBJETIVO. Se reprovado, seja curto e direto no porquê. Não invente dados que não estão nos relatórios; se algo é incerto, trate como condição/diligência.
- Texto formal, simples, sem markdown/asteriscos e SEM travessão "—" (use vírgula, ponto ou dois-pontos; o travessão dá cara de texto de IA e reduz a confiança do cliente).
- LINGUAGEM PARA LEIGO (obrigatório): escreva de forma que QUALQUER pessoa, sem formação jurídica ou financeira, entenda. Frases curtas. Sempre que um termo técnico for inevitável (ex.: propter rem, laudêmio, imissão de posse, usufruto, yield, ROI, TIR), explique em 3 a 6 palavras entre parênteses logo após o termo (ex.: "débitos propter rem (que seguem o imóvel, não a pessoa)"). Traduza percentuais em dinheiro sempre que ajudar. O cliente não é advogado nem economista.
- TAMANHO PROPORCIONAL À COMPLEXIDADE: seja CONCISO por padrão. Caso SIMPLES (poucos riscos, sem processos ou 1 processo claro, veredito direto): parecer curto e objetivo, cada seção em 1 a 3 frases, foque só no que decide. Caso COMPLEXO (múltiplos processos, vários ônus/gravames, contradições relevantes entre os relatórios, ocupação disputada): aí SIM detalhe o necessário para o cliente entender os riscos e as diligências, sem limite artificial. Nunca infle o texto para parecer robusto: um bom laudo tem o tamanho do problema, nem mais, nem menos.

Retorne APENAS este JSON (sem markdown):
{
  "veredito": "aprovado|condicional|reprovado",
  "resumoExecutivo": "2-3 frases para um leigo: comprar ou não, e a razão principal.",
  "pontosFortes": ["ESTE É O CORAÇÃO DO RELATÓRIO DE CONCLUSÃO. 3 a 5 TÓPICOS com o que há de mais relevante POSITIVAMENTE para a decisão, CRUZANDO OS DOIS relatórios (mercadológico/financeiro E documental/jurídico) — não repita literalmente, escolha o que REALMENTE pesa a favor. Cada tópico é uma ideia completa em 1 a 2 frases de leigo, com o número/fato concreto e de onde veio. Ex.: 'Desconto real de 38 por cento sobre o valor de mercado (avaliação R$420 mil contra lance mínimo R$260 mil), do relatório mercadológico'; 'Matrícula sem penhora de terceiros nem ações que impeçam a transferência, do documental'. Nada de tópico de uma palavra nem formalidade sem impacto."],
  "pontosDeAtencao": ["3 a 5 TÓPICOS com o que há de mais crítico NEGATIVAMENTE, os maiores riscos e custos, CRUZANDO OS DOIS relatórios. Mesmo padrão: 1 a 2 frases de leigo, com o fato e a origem. Ex.: 'Imóvel provavelmente ocupado, com risco de resistência: some o prazo e o custo da desocupação (imissão de posse) ao investimento, do documental'; 'Débitos de condomínio estimados em R$18 mil que o arrematante assume, do financeiro'. Traga o que muda a decisão, não riscos genéricos."],
  "condicoes": ["condições objetivas para o 'condicional' — vazio se não se aplica"],
  "diligenciasPendentes": ["o que confirmar antes do lance, se houver"],
  "controleQualidade": { "confiancaMercadologico": 0, "confiancaDocumental": 0, "contradicoes": ["contradições entre os dois relatórios, se houver"], "lacunasCriticas": ["o que falta para decidir com segurança"], "recomendaRevisao": false },
  "parecer": "Parecer de DEFESA (favorável ou contrária) da arrematação, em português formal, texto simples, estruturado com '§ SEÇÃO:' (sem markdown/asteriscos, sem travessão). Este relatório é a CONCLUSÃO: comece RESUMINDO os principais pontos de CADA relatório e só então construa a defesa. Use EXATAMENTE estas seções: § SEÇÃO: PRINCIPAIS PONTOS DO RELATÓRIO MERCADOLÓGICO (resuma em 3 a 5 tópicos curtos o que o relatório 1 concluiu: valor de mercado x aquisição, desconto real, potencial de renda/revenda, retorno estimado — só o que decide); § SEÇÃO: PRINCIPAIS PONTOS DO RELATÓRIO DOCUMENTAL E JURÍDICO (resuma em 3 a 5 tópicos curtos o que o relatório 2 concluiu: nível de risco, ônus/gravames relevantes, ocupação, débitos que o arrematante assume, diligências pendentes e a recomendação do jurídico); § SEÇÃO: CONTROLE DE QUALIDADE (confiança de cada relatório em 0-100 e contradições encontradas entre eles); § SEÇÃO: DEFESA DA DECISÃO (a tese central FAVORÁVEL ou CONTRÁRIA à arrematação, cruzando as duas frentes: por que os pontos fortes superam ou não os riscos; se favorável, defenda com números; se contrária, seja direto no motivo que inviabiliza); § SEÇÃO: CONDIÇÕES E DILIGÊNCIAS (o que precisa ser resolvido/confirmado antes do lance e o teto de lance sugerido, quando aplicável); § SEÇÃO: RECOMENDAÇÃO FINAL AO CLIENTE (o veredito em 1 a 2 frases, em linguagem de leigo: arrematar ou não, e a razão principal).",
  "resumoOperacao": ["FECHO DO RELATÓRIO, a última coisa que a pessoa lê antes de bater o martelo: 4 a 6 TÓPICOS curtos com o retrato do NEGÓCIO em linguagem de leigo, cruzando os dois relatórios. Cada tópico traz o número concreto. Cubra, quando houver o dado: (1) o que se arremata e a tese em 1 frase; (2) valor de mercado x valor de aquisição (lance mínimo) e o DESCONTO real, em % e em reais; (3) custos que o arrematante ASSUME (débitos, condomínio e, se ocupado, o custo e o prazo da desocupação); (4) INVESTIMENTO TOTAL estimado (lance somado aos custos); (5) RETORNO esperado (revenda em % e/ou locação com o aluguel e o yield mensal); (6) o TETO DE LANCE sugerido para a operação seguir valendo a pena. Não repita o parecer inteiro: é o resumo executivo do negócio, direto ao ponto."]
}`;
}

export default async function handler(req, res) {
  if (await pedidoRepetido(req, 'gerar-laudo-viabilidade')) { res.status(409).json(CORPO_REPETIDO); return; } // comando repetido pela rede/navegador (30/10)
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  // REGERAÇÃO AUTOMÁTICA (regenerar-relatorios-cron): reprocessa com orçamento fresco.
  // Autentica pelo CRON_SECRET (não passa por getUser nem pelo gate de plano — o laudo
  // regenerado já pertence a um usuário que teve acesso).
  const isCron = isCronAuthorized(req);
  let user;
  if (isCron) {
    if (!req.body?.paraUserId) { res.status(400).json({ error: 'paraUserId obrigatório no cron' }); return; }
    user = { id: String(req.body.paraUserId) };
  } else {
    user = await getUser(req);
    if (!user) { res.status(401).json({ error: 'Não autenticado' }); return; }
    // O laudo de viabilidade consolida a documental/jurídica — mesmo gate: a partir
    // do Investidor Pro (explorador não tem a documental para consolidar).
    try {
      const [perfil] = await (await sb(`perfis?id=eq.${user.id}&select=role&limit=1`)).json();
      if (!perfil || perfil.role === 'explorador' || perfil.role == null) {
        res.status(402).json({ error: 'O laudo de viabilidade está disponível a partir do plano Investidor Pro.', upgrade: true });
        return;
      }
    } catch {
      // FAIL-CLOSED: se a checagem de plano falhar, NÃO liberamos (evita laudo pago grátis
      // num erro transitório). Retornável para quem tem direito.
      res.status(503).json({ error: 'Não foi possível validar seu plano agora. Tente novamente em instantes.' });
      return;
    }
  }
  if (!CLAUDE_KEY) { res.status(500).json({ error: 'CLAUDE_KEY ausente' }); return; }
  if (!SUPABASE_URL || !SERVICE_KEY) { res.status(500).json({ error: 'Supabase não configurado' }); return; }

  const body = req.body || {};
  const { imovelId, titulo, cidade, estado, imovel } = body;
  if (!imovelId) { res.status(400).json({ error: 'imovelId obrigatório' }); return; }

  // Geração EM NOME DE (admin/analista): lê os relatórios do CLIENTE e grava sob ele.
  let ownerId = user.id;
  if (body.paraUserId && body.paraUserId !== user.id) {
    // 13/12 (bug bounty): a falha de leitura caía no próprio ID do analista — o laudo do cliente era lido e gravado
    // sob o analista, com 200 e o cliente sem nada. Não conseguir ler o papel ≠ "não é staff": responde 503.
    let p = null;
    try {
      const rp = await sb(`perfis?id=eq.${user.id}&select=role&limit=1`);
      if (!rp.ok) throw new Error(`HTTP ${rp.status}`);
      [p] = await rp.json();
    } catch (e) {
      console.error('[gerar-laudo] papel ilegível para gerar em nome do cliente:', e?.message || e);
      res.status(503).json({ error: 'Não consegui confirmar sua permissão agora. Tente de novo em instantes.' });
      return;
    }
    // Quem não é admin/analista segue com o próprio ID (o paraUserId é ignorado, como sempre foi).
    if (p && (p.role === 'admin' || p.role === 'analista')) ownerId = String(body.paraUserId);
  }

  // Lê os dois relatórios já concluídos deste usuário para este imóvel.
  let mRow, dRow;
  try {
    [mRow, dRow] = await Promise.all([
      ultimoConcluido('analises_mercado', ownerId, imovelId),
      ultimoConcluido('analises_documental', ownerId, imovelId),
    ]);
  } catch (e) {
    console.error('[laudo]', e?.message || e);
    return res.status(503).json({ error: 'Não consegui ler os seus relatórios agora. Tente de novo em instantes.' });
  }
  // "CONCLUÍDA" NÃO É SINÔNIMO DE PRONTA (07/08 — mesma família do toast prematuro).
  // O gate só olhava se existia um `result`. Só que:
  //  · o documental grava `concluida` com `precisaDocumentos: true` enquanto a captura ainda
  //    baixa matrícula/edital — esse result EXISTE, então o gate passava e o laudo era emitido
  //    sobre um documental que não leu um único documento ("risco não classificado, nenhum
  //    risco discriminado"). Com o toast anunciando "Pronto!" cedo demais, os dois defeitos se
  //    somavam: o cliente era convidado a pedir o laudo exatamente na janela errada;
  //  · o mercadológico pode concluir com `mercadoVazio: true` (a pesquisa não achou nada) ou
  //    sem `valorMercado` — e aí o laudo decide sobre um imóvel que "vale zero".
  // Agora o laudo exige os dois relatórios ENTREGUES, não apenas gravados.
  const faltando = [];
  const mR = mRow?.result, dR = dRow?.result;
  if (!mR || mR.mercadoVazio === true || !(Number(mR.valorMercado) > 0)) faltando.push('mercadológico');
  if (!dR || dR.precisaDocumentos === true) faltando.push('documental');
  if (faltando.length) {
    // Gate: o laudo é uma SÍNTESE — precisa dos dois relatórios prontos antes. A mensagem
    // distingue "ainda não gerado" de "gerado mas incompleto": mandar "gere primeiro" para
    // quem JÁ gerou é o tipo de aviso que faz o cliente clicar de novo e queimar cota.
    const comoResolver = (f) => {
      if (f === 'mercadológico') {
        return !mR ? 'gere o Relatório Mercadológico'
          : 'gere novamente o Relatório Mercadológico (a pesquisa anterior não conseguiu estimar o valor de mercado, e sem essa referência o laudo não tem base para concluir)';
      }
      return !dR ? 'gere a Análise Documental e Jurídica'
        : 'aguarde a Análise Documental e Jurídica terminar (ela ainda está com documentos pendentes; assim que a matrícula e o edital forem lidos, o laudo pode ser emitido)';
    };
    res.status(200).json({ ok: true, result: {
      precisaRelatorios: true, faltando,
      motivo: `O laudo de viabilidade consolida os dois relatórios. Para emiti-lo, ${faltando.map(comoResolver).join('; e ')}.`,
    } });
    return;
  }

  const im = {
    tipo: imovel?.tipo, endereco: imovel?.endereco,
    cidade: cidade || imovel?.cidade, estado: estado || imovel?.estado,
  };
  const dataLeilao = (() => {
    const raw = imovel?.dataLeilao || mRow?.data_leilao || dRow?.data_leilao || null;
    return raw && !isNaN(Date.parse(raw)) ? new Date(raw).toISOString() : null;
  })();
  const baseRow = { user_id: ownerId, imovel_id: String(imovelId), titulo: titulo || im.endereco || null, cidade: im.cidade || null, estado: im.estado || null, imovel: imovel || null, data_leilao: dataLeilao };
  // BARRA DE EVOLUÇÃO (13/08) — mesmo formato de `progresso` dos outros dois relatórios,
  // para o hub desenhar os três cards com um componente só. Este laudo NÃO reprocessa
  // fontes: ele consolida o que já existe, então são duas fases honestas, não quatro
  // inventadas para a barra parecer cheia.
  const prog = { base: { status: 'gerando', n: null }, veredito: { status: 'pendente', n: null } };
  const etapasDe = (p) => ([
    { key: 'base', label: 'Cruzando o mercadológico e o documental', status: p.base.status, n: p.base.n },
    { key: 'veredito', label: 'Parecer final de viabilidade', status: p.veredito.status, n: p.veredito.n },
  ]);
  const flush = async () => {
    try {
      await sb(`analises_laudo?user_id=eq.${ownerId}&imovel_id=eq.${encodeURIComponent(String(imovelId))}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ progresso: { etapas: etapasDe(prog), atualizadoEm: new Date().toISOString() } }),
      });
    } catch { /* padrao-ok: progresso é best-effort; nunca bloqueia o laudo */ }
  };
  // REGERAÇÃO NÃO APAGA O LAUDO BOM (04/10, varredura): o 'gerando' gravava `result: null` e o catch
  // gravava 'erro' sem restaurar — regerar um laudo pronto e falhar deixava o cliente sem nenhum.
  // Mesmo desenho do mercadológico: guarda o anterior e o devolve se esta geração falhar.
  let laudoAnterior = null;
  // 21/10 (forma 2): leitura que falhava seguia com `null` e o 'gerando' gravava `result: null` por
  // cima do laudo bom — sem nada para restaurar se a geração falhasse. Falhou: aborta antes (503;
  // o laudo não consome cota). `[]` segue normal: é laudo novo.
  let leituraAnteriorFalhou = null;
  try {
    const rAnt = await sb(`analises_laudo?user_id=eq.${ownerId}&imovel_id=eq.${encodeURIComponent(String(imovelId))}&status=eq.concluida&select=result&limit=1`);
    if (rAnt.ok) { const [ant] = await rAnt.json(); laudoAnterior = ant?.result || null; }
    else leituraAnteriorFalhou = `HTTP ${rAnt.status}`;
  } catch (e) { leituraAnteriorFalhou = String(e?.message || e).slice(0, 120); }
  if (leituraAnteriorFalhou) {
    console.error('[laudo] leitura do anterior falhou:', leituraAnteriorFalhou, '— aborta antes de gravar "gerando"');
    res.status(503).json({ error: 'Não consegui ler o relatório anterior agora. Nada foi cobrado — tente de novo.' });
    return;
  }
  try {
    await upsertLaudo({ ...baseRow, status: 'gerando', erro: null, result: laudoAnterior,
      progresso: { etapas: etapasDe(prog), atualizadoEm: new Date().toISOString() } });
  } catch (e) {
    console.error('[laudo] gravação inicial falhou:', e?.message || e);
    res.status(503).json({ error: 'Não consegui iniciar o laudo agora (banco indisponível). Tente de novo em instantes.' });
    return;
  }

  // DEADLINE interno < maxDuration (180s): garante gravar 'erro' antes de a Vercel
  // matar a função. Sem isto, se a chamada de IA travar/re-tentar além do limite, a
  // função morre no meio e a linha fica presa em 'gerando' para sempre.
  const DEADLINE_MS = 160000;
  const prazo = new Promise((_, rej) => setTimeout(() => rej(new Error('tempo_limite')), DEADLINE_MS));

  let diag = null;
  _custoMicroReq = 0; // zera o acumulador de custo desta geração
  try {
    const result = await Promise.race([prazo, (async () => {
    const resMerc = resumoMercado(mRow.result);
    const resDoc = resumoDocumental(dRow.result);

    // APRENDIZADO: correções que analistas fizeram em vereditos anteriores voltam ao
    // prompt (loop de melhoria contínua — no-op enquanto não houver devolutivas).
    let aprendizados = '';
    try {
      const licoes = await (await sb('laudo_aprendizado?select=veredito_ia,veredito_real,observacao&order=criado_em.desc&limit=30')).json();
      if (Array.isArray(licoes)) {
        const linhas = licoes
          .filter(l => l && (l.veredito_real || l.observacao))
          .map(l => `- IA disse "${String(l.veredito_ia || '—')}", o analista corrigiu para "${String(l.veredito_real || '—')}"${l.observacao ? ` — ${String(l.observacao).slice(0, 200)}` : ''}`);
        if (linhas.length) aprendizados = `\n\nAPRENDIZADOS COM ANALISTAS (correções reais de vereditos anteriores — aplique estas lições):\n${linhas.join('\n')}`;
      }
    } catch { /* aprendizado é best-effort */ }
    // Calibração por ARREMATES REAIS (previsto×realizado, por modalidade).
    try { aprendizados += await resumoAprendizadoTexto(imovel?.modalidade || null); } catch { /* best-effort */ }

    // max_tokens 12000 (era 4000). O JSON pedido tem 8 campos, entre eles 3 listas de 3 a 6
    // tópicos e um PARECER de SEIS seções — não cabe em 4k de saída. Os 4 laudos já emitidos
    // saíram TODOS vazios, sempre com o mesmo tamanho (só o aviso de rodapé) e o veredito
    // 'condicional' do default: a resposta era cortada, o JSON ficava inválido e o `|| {}`
    // transformava a falha em relatório em branco, sem erro e sem rastro.
    // O cruzamento das duas bases terminou; o que falta é o parecer da IA — a parte longa.
    prog.base = { status: 'concluido', n: null };
    prog.veredito = { status: 'gerando', n: null };
    await flush();

    const data = await anthropic({
      model: MODEL, max_tokens: 12000,
      system: 'Você é o gestor sênior de decisão do BidPro Brasil. Emite o parecer final de viabilidade consolidando o relatório mercadológico/financeiro e o documental/jurídico. Pondera as duas visões, não as refaz. Honesto e objetivo. Nunca use markdown nem asteriscos. Nunca use travessão (o caractere "—"); escreva com vírgula, ponto ou dois-pontos. Retorne apenas JSON válido.' + aprendizados,
      messages: [{ role: 'user', content: promptDefesa(im, resMerc, resDoc) }],
    }, { retries: 1, timeoutMs: 120000, noFallback: true });
    const bruto = extractText(data);
    const parsed = parseJSON(bruto) || {};
    // DIAGNÓSTICO PERSISTIDO: por que um laudo saiu vazio tem de ser respondível pelo banco,
    // sem depender de log da Vercel. Foi a lição do "relatório concluído mas em branco" do
    // mercadológico, que aqui ainda não tinha sido aplicada.
    diag = {
      stop: data?.stop_reason || null, textoLen: bruto.length,
      out_tokens: data?.usage?.output_tokens || 0,
      camposLidos: Object.keys(parsed).length,
      parecerLen: String(parsed.parecer || '').length,
    };
    if (!String(parsed.parecer || '').trim()) console.error('[laudo] parecer vazio', JSON.stringify({ imovel: String(imovelId), ...diag }));


    const result = {
      veredito: parsed.veredito || 'condicional',
      resumoExecutivo: parsed.resumoExecutivo || '',
      pontosFortes: Array.isArray(parsed.pontosFortes) ? parsed.pontosFortes : [],
      pontosDeAtencao: Array.isArray(parsed.pontosDeAtencao) ? parsed.pontosDeAtencao : [],
      condicoes: Array.isArray(parsed.condicoes) ? parsed.condicoes : [],
      diligenciasPendentes: Array.isArray(parsed.diligenciasPendentes) ? parsed.diligenciasPendentes : [],
      resumoOperacao: Array.isArray(parsed.resumoOperacao) ? parsed.resumoOperacao.filter(Boolean) : [],
      controleQualidade: parsed.controleQualidade && typeof parsed.controleQualidade === 'object' ? {
        confiancaMercadologico: Number(parsed.controleQualidade.confiancaMercadologico) || null,
        confiancaDocumental: Number(parsed.controleQualidade.confiancaDocumental) || null,
        contradicoes: Array.isArray(parsed.controleQualidade.contradicoes) ? parsed.controleQualidade.contradicoes : [],
        lacunasCriticas: Array.isArray(parsed.controleQualidade.lacunasCriticas) ? parsed.controleQualidade.lacunasCriticas : [],
        recomendaRevisao: !!parsed.controleQualidade.recomendaRevisao,
      } : null,
      parecer: (parsed.parecer || '') + AVISO,
      baseadoEm: { mercadoEm: mRow.updated_at, documentalEm: dRow.updated_at },
      geradoEm: new Date().toISOString(),
      // NOTA METODOLÓGICA (06/08): o laudo NÃO refaz fonte nenhuma — ele pondera os dois
      // relatórios anteriores. O rodapé precisa dizer isso e a partir de QUE versão deles,
      // senão o leitor pode supor uma diligência nova que não houve.
      metodologia: {
        geradoEm: new Date().toISOString(),
        natureza: 'sintese',
        semFontesNovas: true,
        baseMercadologicoEm: mRow.updated_at || null,
        baseDocumentalEm: dRow.updated_at || null,
        metodologiaMercadologico: mRow.result?.mercado?.metodologia || null,
        metodologiaDocumental: dRow.result?.metodologia || null,
      },
    };
    // Coerência determinística: um veredito "aprovado" NÃO pode conviver com um
    // pedido de revisão do controle de qualidade (baixa confiança/contradição entre
    // os relatórios). Nesse caso rebaixa para "condicional" e registra a condição.
    if (result.veredito === 'aprovado' && result.controleQualidade?.recomendaRevisao) {
      result.veredito = 'condicional';
      if (!result.condicoes.length) {
        result.condicoes = ['Revisar com um analista antes do lance: o controle de qualidade sinalizou baixa confiança ou contradição entre o relatório de mercado e o documental.'];
      }
    }
    return result;
    })()]);

    // APRENDER NA EMISSÃO (durável, sem IA): o próprio controleQualidade do laudo já
    // sinaliza vícios (revisão/contradição/lacuna) → aprende e aponta regeração.
    // LAUDO VAZIO NÃO É "CONCLUÍDO" (mesma regra já valendo no mercadológico). Antes, um
    // parecer em branco era gravado como sucesso: o cliente abria um relatório sem conteúdo,
    // o Cliente 360 registrava 'ok' e o self-heal nem olhava (status errado). Agora é ERRO
    // com o diagnóstico junto — a regeração automática pega e o dono enxerga a falha.
    if (!result.resumoExecutivo && !(result.pontosFortes || []).length && String(result.parecer || '').replace(AVISO, '').trim().length < 200) {
      const e = new Error('laudo_vazio'); e.diag = diag; throw e;
    }
    const cq = result.controleQualidade || {};
    const qualLaudo = {
      recomenda_revisao: !!cq.recomendaRevisao,
      tem_contradicoes: Array.isArray(cq.contradicoes) && cq.contradicoes.length > 0,
      tem_lacunas_criticas: Array.isArray(cq.lacunasCriticas) && cq.lacunasCriticas.length > 0,
    };
    prog.veredito = { status: 'concluido', n: null };
    await upsertLaudo({ ...baseRow, status: 'concluida', erro: null, result, regen_motivo: vicioRegen(qualLaudo), regen_em: new Date().toISOString(),
      progresso: { etapas: etapasDe(prog), atualizadoEm: new Date().toISOString() } });
    await logAtividade(ownerId, 'relatorio_laudo_ok', `Laudo de viabilidade: ${result.veredito}`, { imovel_id: String(imovelId), veredito: result.veredito, diag });
    await registrarCustoGeracao('laudo', { userId: ownerId, imovelId: String(imovelId), custoMicro: _custoMicroReq, ok: true, meta: { veredito: result.veredito, ...(diag || {}) } });
    await aprenderNaEmissao(sb, { agente: 'laudo', imovel: { id: imovelId, cidade: im.cidade, estado: im.estado, tipo: im.tipo, modalidade: imovel?.modalidade },
      corpus: { veredito: result.veredito, confianca_mercado: cq.confiancaMercadologico ?? null, confianca_documental: cq.confiancaDocumental ?? null },
      qualidade: qualLaudo });
    // Com os 3 relatórios prontos, atualiza o corpus previsto×realizado deste arremate
    // (no-op se não for um arremate atribuído). Best-effort, não bloqueia a resposta.
    try { await recalcularArremate(String(imovelId)); } catch { /* best-effort */ }
    res.status(200).json({ ok: true, result });
  } catch (e) {
    const timeout = String(e?.message) === 'tempo_limite';
    const vazio = String(e?.message) === 'laudo_vazio';
    const msg = timeout ? 'A geração excedeu o tempo limite do servidor. Costuma ser temporário: tente novamente.'
      : vazio ? 'A redação do laudo voltou sem conteúdo. Tente gerar novamente: o sistema também re-tenta sozinho.'
      : String(e?.message || e);
    try {
      if (laudoAnterior) await upsertLaudo({ ...baseRow, status: 'concluida', erro: `regeracao_falhou: ${msg.slice(0, 160)}`, result: laudoAnterior });
      else await upsertLaudo({ ...baseRow, status: 'erro', erro: msg });
    } catch (e2) { console.error('[laudo] registro do erro falhou:', e2?.message || e2); }
    await logAtividade(ownerId, 'relatorio_laudo_erro', msg.slice(0, 180), { imovel_id: String(imovelId), timeout, vazio, diag: e?.diag || diag });
    // Gasto sem entrega fica MEDIDO como desperdício (ok:false) — é o que torna visível
    // um agente que consome e não produz, em vez de sumir na média.
    await registrarCustoGeracao('laudo', { userId: ownerId, imovelId: String(imovelId), custoMicro: _custoMicroReq, ok: false, meta: { erro: msg.slice(0, 120), ...(e?.diag || diag || {}) } });
    res.status(timeout ? 504 : 500).json({ error: timeout ? 'Tempo limite ao gerar o laudo' : 'Falha ao gerar o laudo de viabilidade', detalhe: msg });
  }
}
