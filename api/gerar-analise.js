// Geração da análise mercadológica + laudo NO SERVIDOR (persistente).
// O cliente dispara e pode FECHAR a aba: a função Vercel continua rodando até o
// fim e grava o resultado em `analises_mercado`. Ao reabrir (qualquer device), o
// app lê o resultado do banco. Espelha os prompts de src/utils/claude.js.
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { getUser, getUserRoleById, isCronAuthorized } from './_auth.js';
import { podeVerLeiloeiro, limparLeiloeiroDoRelatorio } from './_leiloeiro-acesso.js';
import { aplicarRestricaoNasAmostras } from './_restricao-amostras.js';
import { logAtividade } from './_atividade.js';
import { leilaoEncerrado, respostaLeilaoEncerrado, ehEquipe } from './_leilao-encerrado.js';
import { fetchExternoSeguro } from './_allowed-hosts.js';
import { anthropicFetch } from './_claude.js';
import { custoRespostaClaude, registrarCustoGeracao } from './_uso.js';
import { groundingGemini, mercadoNoGemini } from './_grounding.js';
import { resumoAprendizadoTexto, recalcularArremate } from './_arremate-aprendizado.js';
import { ehCidadeTemporada, motivoTemporada } from './_temporada.js';
import { avaliarMercado, explicarCalculo, ehAmostraDeLeilao, limparComentarioDeLeilao, urlsEmSequencia } from './_valor-mercado.js';
import { resolverRedirecionadores, semLinksMortos } from './_link-anuncio.js';
import { composicaoTemporal, avisoFrescor } from './_indice-composicao.js';
import { referenciaPonderada } from './_indice-ponderacao.js';
import { aplicarPesos } from './_indice-peso.js';
import { montarCondicoesPagamento } from './_condicoes-origem.js';
import { geocodificarCascata, rankNivel, coordValida } from './_geo.js';
import { extratoEdital, extratoMatricula, publicarDocFatos } from './_edital-extrato.js';
import { carregarPDFParse } from './_pdf-safe.js';
import { montarAnaliseTecnica, preencherPrazoReforma, tetoDeReforma, linhasAnaliseTecnica, explicacaoTeto } from '../src/lib/analise-tecnica.js';
import { auditarMercadologico, motivoBuscaFraca } from './_auditoria-relatorio.js';
import { enviarEmail } from './_email.js';
import { resolverPagamentoDoc, extrairPagamentoTexto, extrairTecnicoTexto, normalizarTecnicoIA } from './_doc-extracao.js';
import { pagamentoPrior, pagamentoAprender } from './_doc-extracao.js';
// MESMA função pura que a tela usa para ROI/ROE/capital/teto. Importada aqui para o
// servidor RECALCULAR a viabilidade depois de descobrir o valor de mercado (ver o bloco
// "MÉTRICAS RECALCULADAS NO SERVIDOR" no parecer) — parecer e tela param de divergir.
import { calcularMetricasCenario, calcularTetoLance, exigeAcaoImissao } from '../src/utils/calculos.js';
import { NIVEIS, vendasDe, locacoesDe, totalAmostrasDe, MIN_AMOSTRAS_ANTES_DO_NIVEL3, dedupVendasEntreNiveis, vendaComPreco, limparAmostrasSemPreco } from '../src/lib/niveis-mercado.js';
import { aplicarCondicoesEdital } from '../src/lib/condicoes-pagamento.js';
import { MIN_COMPARAVEIS_LOCAIS, cidadeEscritaDaAmostra } from '../src/lib/origem-amostras.js';
import { avaliarTerrenoExcedente, fraseTerrenoExcedente } from '../src/lib/terreno-excedente.js';
import { valorDaIaUtilizavel, limparContaSemArea, contaSemArea } from '../src/lib/valor-sem-area.js';
import { indicePrecifica, indiceApenasContexto, rotuloNivelIndice } from '../src/lib/indice-precifica.js';
import { comCascataBusca, parametrosDoModelo } from './_busca-modelo.js';
import { somaAreasMultiBem, avaliacaoAtualizadaDoTexto } from './_texto-imovel.js';
import { normalizarTipo } from './_tipo.js';
import { extrairEnderecoMatricula } from './_registro-matricula.js';
import { enderecoDoTexto } from './_endereco-do-texto.js';
import { areaCorroborada, fatorArea, areaMedianaComparaveis, matriculaParcial } from './_area-coerencia.js';
import { areasCaixa, edificacaoNoAnuncio, edificacaoNaMatricula } from './_tipo-edificado.js';
import { docsManuaisSaneados } from './_docs-manuais.js';
import { lerAnuncio, areaComProva, tecnicoDoAnuncio, textoAnuncioParaParecer } from './_leitura-anuncio.js';
import { relatorioSemMudanca } from './_nada-mudou.js';
import { pedirLeitura, textoParaViabilidade } from './_apontamentos.js';
import { dataLeilaoIso } from './_data-br.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';
import { mercadoDeOutroUsuario, copiaParaReuso } from './_reuso-relatorio.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const CLAUDE_KEY   = process.env.CLAUDE_KEY;
const MODEL = 'claude-sonnet-4-6';
const REUSE_DIAS = Number(process.env.ANALISE_REUSE_DIAS || 7); // reaproveita a pesquisa de mercado deste imóvel se feita há < N dias

// MOTOR DA PESQUISA: Gemini com crédito, Claude sem (dono, 26/12); a troca é automática nos dois sentidos (mercadoNoGemini).

// Pesquisa mercadológica no Gemini com grounding. MESMO prompt/sistema do Claude. O motor
// saiu daqui para `_grounding.js` em 06/08 e passou a ser compartilhado com o ÍNDICE, que
// continuava no Claude web_search e abortava por timeout (200s) em endereço comum. Aqui fica
// só o que é do relatório: o parse (com recuperação de JSON truncado) e o __diag.
async function buscarGeminiGrounding({ prompt, sistema, timeoutMs }) {
  const g = await groundingGemini({ prompt, sistema, timeoutMs });
  if (g.__falhou) return g;
  const parsed = parseJSON(g.texto) || {};
  parsed.__diag = g.diag;
  return parsed;
}

// ENDEREÇO COMPLETO A PARTIR DO DOCUMENTO (pedido do dono: "não puxar o endereço estando no
// edital/matrícula não pode se repetir"). Lê a matrícula/edital (PDF via Claude — leitura de doc
// é do Claude; HTML por regex) e devolve {texto, bairro, cep} do imóvel do leilão, ou null.
async function extrairEnderecoPdf(base64, deadline) {
  const budget = deadline - Date.now();
  if (budget < 12000) return null;
  const data = await anthropic({
    model: MODEL, max_tokens: 300,
    system: 'Você lê documentos de leilão de imóvel. Responda SOMENTE JSON válido, sem markdown.',
    messages: [{ role: 'user', content: [
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 }, title: 'documento do lote' },
      { type: 'text', text: 'Extraia o ENDEREÇO do imóvel objeto do leilão: {"logradouro": string, "numero": string, "bairro": string, "cidade": string, "uf": string, "cep": string}. Copie da DESCRIÇÃO do imóvel no edital/matrícula. Use "" quando não constar. NUNCA invente.' },
    ] }],
  }, false, { retries: 0, timeoutMs: Math.min(30000, budget - 3000), noFallback: true });
  const j = parseJSON(extractText(data)) || {};
  const partes = [[j.logradouro, j.numero].filter(Boolean).join(', '), j.bairro, j.cidade].map((s) => String(s || '').trim()).filter(Boolean);
  if (!partes.length) return null;
  const uf = String(j.uf || '').trim();
  return { texto: partes.join(', ') + (uf ? `/${uf}` : ''), bairro: String(j.bairro || '').trim(), cep: String(j.cep || '').trim() };
}
// SEM MATRÍCULA NÃO GERA (dono, 04/11: "está gerando um relatório sem ter os anexos, só consumindo
// verba"). true = há matrícula; false = não há; null = NÃO CONSEGUI CONFERIR (≠ "não há": quem chama
// recusa com outro motivo, sem cobrar). Mesma régua da tela (api/pedido-documentos-lote.js):
// selo do lote (`tem_matricula_doc`, recalculado pelos anexos) ou Caixa (matrícula baixada sozinha);
// e, para o lote incluído à mão, a matrícula que veio nos docs da própria análise.
async function matriculaDisponivel(imovelId, docsManuais) {
  if ((docsManuais || []).some((x) => x.tipo === 'matricula' && (x.texto || x.ext))) return true;
  const r = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=id,fonte,tem_matricula_doc,link_matricula,anexos,estado,fonte_id&limit=1`);
  if (!r.ok) { console.error('[mercado] conferência da matrícula falhou: HTTP', r.status); return null; }
  const [im] = await r.json();
  if (!im) return false;
  if (im.tem_matricula_doc || /caixa|cef/i.test(String(im.fonte || ''))) return true;
  // Selo ainda não refletiu (anexo acabou de subir): recalcula pela MESMA função do selo (#565, 19/12). Antes aqui só
  // valia imovel_anexos.tipo='matricula' — "Mat. 1234.pdf" com tipo 'outro' passava no selo e na tela, não aqui.
  const ra = await sb('rpc/calc_tem_matricula_doc', {
    method: 'POST',
    body: JSON.stringify({ p_id: im.id, p_link: im.link_matricula, p_anexos: im.anexos, p_fonte: im.fonte, p_estado: im.estado, p_fonte_id: im.fonte_id }),
  });
  if (!ra.ok) { console.error('[mercado] recálculo do selo de matrícula falhou: HTTP', ra.status); return null; }
  return (await ra.json()) === true;
}

async function garantirEnderecoDoc(imovelId, deadline) {
  try {
    const rows = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=url_lote,link_edital,link_matricula,anexos&limit=1`)).json();
    const im = Array.isArray(rows) ? rows[0] : null;
    if (!im) return null;
    let anexosUrls = [];
    try { anexosUrls = Array.isArray(im.anexos) ? im.anexos.map((a) => (typeof a === 'string' ? a : a?.url)).filter(Boolean) : []; } catch { /* ignore */ }
    // Matrícula/edital primeiro (é onde vem a descrição/endereço do imóvel); PDFs antes de páginas.
    const candidatos = [...new Set([im.link_matricula, im.link_edital, ...anexosUrls, im.url_lote])].filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
    const ehDoc = (u) => (/\.pdf(\?|#|$)|\/edital|matricula|documentacao/i.test(u) ? 0 : 1);
    candidatos.sort((a, b) => ehDoc(a) - ehDoc(b));
    for (const url of candidatos) {
      if (Date.now() > deadline) break;
      let buf = null, ct = '';
      try {
        // URL vem do banco (anexo/edital do leiloeiro) — fetchExternoSeguro barra rede interna
        // e revalida cada redirect, igual aos demais leitores de documento (gerar-documental,
        // enriquecer-lote). Antes era fetch cru: só filtrava por ^https?://.
        const r = await fetchExternoSeguro(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'pt-BR,pt;q=0.9' }, signal: AbortSignal.timeout(12000) });
        if (!r.ok) continue;
        ct = r.headers.get('content-type') || '';
        buf = Buffer.from(await r.arrayBuffer().catch(() => new ArrayBuffer(0)));
      } catch { continue; }
      if (!buf?.length) continue;
      const ehPdf = /pdf/i.test(ct) || buf.slice(0, 5).toString('latin1') === '%PDF-';
      if (ehPdf && buf.length <= 6_500_000 && Date.now() < deadline) {
        try { const e = await extrairEnderecoPdf(buf.toString('base64'), deadline); if (e?.texto) return e; } catch { /* próxima fonte */ }
      } else if (!ehPdf) {
        const txt = buf.toString('utf8').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ');
        const m = txt.match(/endere[çc]o[:\s]+([^.;|]{10,120})/i) || txt.match(/((?:rua|avenida|av\.|travessa|alameda|rodovia|estrada|pra[çc]a)\s+[^.;|,]{4,80}[^.;|]{0,60})/i);
        if (m && m[1]) return { texto: m[1].trim(), bairro: '', cep: '' };
      }
    }
  } catch { /* best-effort — nunca bloqueia o relatório */ }
  return null;
}

// Custo REAL (micro-USD) acumulado da geração ATUAL. A função Node da Vercel processa 1
// requisição por instância → é seguro resetar por request. Usado para cobrar CRÉDITO quando
// a cota mensal do plano acaba (débito = custo real × multiplicador, em debitar_credito).
let _custoMicroReq = 0;

const brl = (v) => (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}
// Chamada de RPC. Existe porque `indice_amostra` deduplica por um índice de EXPRESSÃO, e o
// `on_conflict=` do PostgREST só aceita nomes de coluna — ver o comentário longo no bloco que
// grava as amostras.
function sbRpc(fn, body) {
  return sb(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(body) });
}
async function upsertAnalise(row) {
  // upsert por (user_id, imovel_id)
  const r = await sb('analises_mercado?on_conflict=user_id,imovel_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...row, updated_at: new Date().toISOString() }),
  });
  // Achado do QA de 21/09: um 400/409/500 do PostgREST (constraint, coluna renomeada) seguia
  // como sucesso — crédito debitado, cliente recebe 200, relatório pode não ter sido salvo.
  if (!r.ok) {
    const corpo = await r.text().catch(() => '');
    throw new Error(`upsertAnalise: HTTP ${r.status} — ${corpo.slice(0, 300)}`);
  }
}
// BARRA DE EVOLUÇÃO (pedido do dono: "coloque uma barra de evolução que a cada resposta vai
// preenchendo ou sinalizando que foi concluída"). Grava o progresso das ETAPAS da geração na
// coluna `progresso` da linha 'gerando' (chave user_id+imovel_id) — com CONTAGEM ISOLADA por
// etapa. O front lê enquanto faz o polling e preenche a barra a cada etapa concluída. É
// best-effort: nunca bloqueia nem atrasa a geração (um PATCH curto entre as chamadas caras).
const PROG_LABELS = {
  comparaveis: 'Comparáveis de mercado (venda e locação)',
  contexto: 'Contexto da região (FipeZAP, zoneamento, perfil, segurança)',
  parecer: 'Parecer de viabilidade',
};
async function marcarProgresso(imovelId, ownerId, etapas) {
  try {
    if (!ownerId || !imovelId) return;
    const norm = (etapas || []).map(e => ({ key: e.key, label: PROG_LABELS[e.key] || e.key, status: e.status || 'pendente', n: (e.n ?? null) }));
    await sb(`analises_mercado?user_id=eq.${ownerId}&imovel_id=eq.${encodeURIComponent(String(imovelId))}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ progresso: { etapas: norm, atualizadoEm: new Date().toISOString() } }),
    });
  } catch { /* progresso é best-effort */ }
}
export function extractText(data) {
  if (!data?.content) return '';
  return data.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
}
// SALVAMENTO de JSON TRUNCADO (causa-raiz do "relatório sem amostras" em cidade grande): quando
// a IA encontra MUITAS amostras, a resposta pode estourar o max_tokens e ser cortada no meio →
// o JSON fica inválido e o parse estrito jogava TUDO fora (0 amostras), mesmo com nivel1/nivel2
// (que vêm PRIMEIRO no schema) já completos. Aqui recuperamos o objeto até o último elemento
// COMPLETO, fechando os colchetes/chaves abertos e descartando só a cauda truncada (a colheita
// ampla, que vem por último). Best-effort: só roda quando o parse normal falha; devolve null se
// não der para salvar. Trata strings/escapes para não fechar dentro de um texto.
function repairTruncatedJSON(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  const s = text.slice(start);
  let inStr = false, esc = false, lastComplete = -1;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '}' || ch === ']') lastComplete = i; // fim de uma estrutura completa
  }
  if (lastComplete < 0) return null;
  let cand = s.slice(0, lastComplete + 1).replace(/,\s*$/, '');
  // Recalcula os delimitadores abertos no candidato e fecha na ordem inversa.
  const stack = [];
  let inS = false, es = false;
  for (let i = 0; i < cand.length; i++) {
    const ch = cand[i];
    if (inS) { if (es) es = false; else if (ch === '\\') es = true; else if (ch === '"') inS = false; continue; }
    if (ch === '"') inS = true;
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') stack.pop();
  }
  while (stack.length) cand += stack.pop();
  try { return JSON.parse(cand); } catch { return null; }
}

export function parseJSON(text) {
  if (!text) return null;
  const clean = text.trim();
  try { return JSON.parse(clean); } catch {}
  const md = clean.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (md) { try { return JSON.parse(md[1].trim()); } catch {} }
  const obj = clean.match(/\{[\s\S]*\}/);
  if (obj) { try { return JSON.parse(obj[0]); } catch {} }
  // Resposta truncada (estourou o max_tokens) → recupera o que veio completo (nivel1/nivel2).
  const salvo = repairTruncatedJSON(clean);
  if (salvo) return salvo;
  return null;
}

// TRAVA DE COERÊNCIA entre a avaliação do EDITAL (documento estático) e a avaliação ATUAL
// do anúncio (`avalDb` — o leiloeiro pode republicar com valor atualizado, ex.: tabela do TJ).
// Divergência >2% = o PDF é de outra base (desatualizado ou de outro lote): os VALORES dele
// não podem ser gravados nem exibidos — só a DATA continua confiável (tem validação própria).
// Extraída para função pura testável (achado do dono, 03/09, lote MEGA J126875): a trava já
// existia para a COLUNA do banco, mas o relatório e o prompt do parecer não a respeitavam —
// ver `mercado.condicoesEdital` mais abaixo.
export function editalValoresBatem({ avalDb, extratoAvaliacao, p1Valor }) {
  const refEd = (Number(extratoAvaliacao) || 0) || (Number(p1Valor) || 0);
  return !(Number(avalDb) > 0) || !(refEd > 0) || Math.abs(refEd - Number(avalDb)) / Number(avalDb) <= 0.02;
}

// DERIVA praça 1/praça 2 do que JÁ TEMOS quando o edital está desatualizado (achado do dono,
// 03/09: "se fazemos scraper do leiloeiro, temos mais fontes pra cruzar as informações" — em
// vez de só descartar o PDF velho, cruza com o que o próprio anúncio ATUAL já confirma).
//
// VALIDADO contra 5 lotes judiciais reais da MEGA (03/09): em TODOS, `valor_minimo` (scraped,
// ATUAL) / `valor_avaliacao` (scraped, ATUAL) bate — com precisão de centavo — na MESMA razão
// que o edital (velho) tinha entre suas duas praças: 50% ou 60%, sempre um número redondo,
// nunca ruído de captura. Não é coincidência: PRAÇA 1 = AVALIAÇÃO é o piso legal do art. 891 do
// CPC — o mesmo invariante que `editalValoresBatem` já usa para decidir se o edital bate. Um
// edital "desatualizado" tem avaliação errada, mas a REGRA (praça 1 = avaliação, praça 2 = X%
// dela) continua valendo — só a fonte do número muda: usa o anúncio ATUAL, não o PDF parado.
//
// ESCOPO ESTREITO DE PROPÓSITO: só `modalidade === 'judicial'` (o extrajudicial/SFI não segue o
// art. 891 — o contra-exemplo de Itapema, 19/08, tem razão de 25%, não 50/60%: aplicar aqui
// inventaria um número plausível e ERRADO) e só quando o PRÓPRIO edital já mostrava DUAS praças
// (a estrutura existe; só o valor envelheceu) — não inventa uma 2ª praça que o documento nunca
// disse existir.
//
// `dataLeilao2` (12/09, achado do dono): exige que o ACERVO AO VIVO confirme uma 2ª praça, não
// só o PDF. Achado real: o lote LJUD dfc5ab9b tinha o edital de OUTRO imóvel anexado por engano
// (bug do scraper, fora deste arquivo) — um edital de 3 praças de uma casa em Ilhéus, sem relação
// com o galpão de Feira de Santana. Como o PDF errado tinha `p1`+`p2`, esta função fabricava uma
// "2ª praça" com data do documento errado, enquanto `imDb.data_leilao_2` (o acervo real) é NULO —
// ou seja, este leilão especificamente É de praça única. O card "Condições lidas no edital"
// mostrava 2 praças; o card "Valores de referência" (que lê `imDb` direto) mostrava "praça
// única" — a mesma tela se contradizendo. Mesmo com o documento CERTO, um PDF pode estar
// desatualizado a ponto de descrever uma estrutura de praças que o leilão, hoje, não tem mais.
export function derivarPracasDoAnuncio({ modalidade, avalDb, valorMinimo, valorMinimo2, dataLeilao2, p1, p2 }) {
  if (modalidade !== 'judicial' || !(Number(avalDb) > 0) || !p1 || !p2 || !dataLeilao2) return null;
  const vm = Number(valorMinimo) || 0;
  const vm2 = Number(valorMinimo2) || 0;
  // Praça 2 do ANÚNCIO ATUAL: prefere valor_minimo_2 (quando o card do leiloeiro já emparelhou
  // as duas praças); senão valor_minimo, mas SÓ quando ele é claramente MENOR que a avaliação —
  // igual a ela significa que ainda estamos na janela da 1ª praça, e a 2ª ainda não tem valor
  // publicado (mostrar um valor aqui seria inventar o que o leiloeiro ainda não decidiu).
  const p2ValorAtual = vm2 > 0 ? vm2 : (vm > 0 && vm < Number(avalDb) ? vm : null);
  return [
    { n: 1, data: p1.data, fim: p1.fim, valor: Number(avalDb), estimado: 'avaliacao_atual' },
    { n: 2, data: p2.data, fim: p2.fim, valor: p2ValorAtual, estimado: p2ValorAtual ? 'anuncio_atual' : null },
  ];
}

// O agente que aprende com os relatórios SINALIZA anomalias (o gerador achou algo errado
// nos dados) para a verificação de saúde — sem custo, sem gerar relatório.
/**
 * `jaResolvido` (29/08): distingue o RASTRO de um conserto do PROBLEMA em aberto.
 * O invariante `data_edital_recuou_prazo` acusava 3, e os 3 diziam "corrigido pelo documento" —
 * o sistema leu o edital, viu o acervo errado e arrumou na hora. Eram registros de SUCESSO
 * sendo contados como pendência. Um painel que acusa o próprio conserto treina o dono a ignorar
 * o painel, e o custo é esse, não a linha. Só o caso MANTIDO (o edital recuaria o prazo sem
 * declarar encerramento) é divergência de verdade e continua pedindo olho humano.
 */
async function registrarAnomalia(tipo, fonte, imovelId, campo, detalhe, jaResolvido = false) {
  try {
    await sb('rpc/registrar_anomalia_relatorio', {
      method: 'POST',
      body: JSON.stringify({ p_tipo: tipo, p_fonte: fonte || '', p_imovel_id: String(imovelId || ''), p_campo: campo || '', p_detalhe: detalhe || '', p_resolvido: !!jaResolvido }),
    });
  } catch { /* nunca bloqueia o relatório */ }
}

// APRENDER NA EMISSÃO: ao emitir o relatório, grava uma lição DURÁVEL (corpus + sinais de
// qualidade) em agente_aprendizado — SEM chamada de IA extra (custo zero). Sobrevive à
// exclusão do relatório (tabela separada de analises_*). Guarda só dado POISON-RESISTENTE:
// valores do imóvel (scraper) e da pesquisa (servidor) — nunca derivados de input do
// usuário (ex.: valorMercado depende de areaM2 do cliente), p/ não envenenar o coletivo.
async function aprenderNaEmissao(imovel, mercado, temParecer, avalReal, minReal, areaUsada) {
  try {
    // Usa os valores VALIDADOS do imóvel (avalDb/vminImovel: lidos de imoveis_leilao após
    // garantirValores, já com as travas de sentinela/implausível) quando o chamador os passa.
    // Antes lia só imovel.valor_avaliacao (snake_case), mas a tela /analise envia valorAvaliacao
    // (camelCase) → Number(...) = NaN → avaliacao_ausente:true em TODO relatório (sinal de
    // aprendizado 100% ruído). Fallback aceita as duas grafias se os validados não vierem.
    const aval = Number(avalReal) > 0 ? Number(avalReal)
      : (Number(imovel?.valor_avaliacao) || Number(imovel?.valorAvaliacao) || null);
    const min  = Number(minReal) > 0 ? Number(minReal)
      : (Number(imovel?.valor_minimo) || Number(imovel?.valorMinimo) || null);
    // CAMPO MORTO ATÉ 14/08: lia `amostras`/`comparaveis`/`anuncios`, três nomes que o objeto
    // `mercado` NUNCA teve — as amostras moram em `nivel1`/`nivel2` (e nas listas achatadas
    // `vendas`/`locacoes`). Resultado: `n_amostras: 0` em **140 de 140** registros desde 18/07,
    // justamente o campo que diz se um relatório foi feito sobre 3 amostras ou sobre 30. É o
    // mesmo defeito de nome que o comentário acima descreve para `valorAvaliacao`, na mesma
    // função. A expressão certa já existia neste arquivo (linha ~2353, semeadura do Índice).
    const nAmostras = totalAmostrasDe(mercado)
      || ((Array.isArray(mercado?.vendas) ? mercado.vendas.length : 0)
        + (Array.isArray(mercado?.locacoes) ? mercado.locacoes.length : 0));
    const precoM2 = Number(mercado?.precoMedioM2) || null;
    const corpus = {
      valor_avaliacao: aval, valor_minimo: min,
      desconto_pct: (aval > 0 && min > 0) ? Math.round((1 - min / aval) * 100) : null,
      preco_medio_m2: precoM2,
      aluguel_medio: Number(mercado?.aluguelMedio) || null,
      fipe_zap_m2: Number(mercado?.referenciaFipeZap?.precoMedioM2) || null,
      n_amostras: nAmostras,
      // Particularidade do imóvel (objetivo p/ que serve): revenda/locação/temporada — o agente
      // aprende o perfil de adequação por região/tipo. Derivado de desconto/yield/cidade (poison-resistente).
      intencao: mercado?.classificacaoIntencao
        ? { revenda: !!mercado.classificacaoIntencao.revenda, locacao: !!mercado.classificacaoIntencao.locacao, temporada: !!mercado.classificacaoIntencao.temporada }
        : null,
    };
    const qualidade = {
      avaliacao_ausente: !(aval > 0),
      minimo_ausente: !(min > 0),
      mercado_vazio: !(precoM2 > 0) && nAmostras === 0,
      sem_parecer: !temParecer,
      ...incoerenciasDaEmissao(imovel, precoM2, aval, min, areaUsada),
    };
    // Incoerência vira ANOMALIA (entra no ritual 1b) — senão a lição fica gravada e ninguém lê.
    for (const [k, detalhe] of Object.entries(qualidade._detalhe || {})) {
      try { await registrarAnomalia(`aprendizado_${k}`, imovel?.fonte || '', String(imovel?.id || ''), k, detalhe); } catch { /* best-effort */ }
    }
    delete qualidade._detalhe;
    await sb('agente_aprendizado', {
      method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        agente: 'mercadologico', imovel_id: String(imovel?.id || ''),
        cidade: imovel?.cidade || null, uf: imovel?.estado || null,
        tipo: imovel?.tipo || null, modalidade: imovel?.modalidade || null,
        corpus, qualidade,
      }),
    });
  } catch { /* aprendizado é best-effort: nunca bloqueia o relatório */ }
}

// O QUE O AGENTE NÃO SABIA VER (28/09): os relatórios de Embu-Guaçu e Araraquara saíram com
// preço errado e foram gravados aqui com TODOS os sinais de qualidade `false` — o agente só
// perguntava "faltou dado?", nunca "os dados se contradizem?". As três contradições abaixo
// estavam na cara nos dois: lance mínimo 285% da avaliação (Embu), mercado 195× a avaliação
// (Araraquara) e tipo gravado ≠ tipo que o título diz. Custo zero (sem IA).
// Relatório com qualquer uma delas NÃO entra no corpus da região (corpusDaRegiao), para o erro
// não virar referência dos próximos.
export const VICIOS_INCOERENCIA = ['lance_acima_avaliacao', 'mercado_incoerente_avaliacao', 'tipo_contradiz_titulo'];
function incoerenciasDaEmissao(imovel, precoM2, aval, min, areaUsada) {
  const out = { _detalhe: {} };
  if (aval > 0 && min > aval * 1.05) {
    out.lance_acima_avaliacao = true;
    out._detalhe.lance_acima_avaliacao = `Lance mínimo R$${Math.round(min)} acima da avaliação R$${Math.round(aval)} (${Math.round(min / aval * 100)}%) — avaliação velha, parcial ou de outro bem.`;
  }
  const area = Number(areaUsada) || Number(imovel?.area_m2) || Number(imovel?.areaM2) || 0;
  if (aval > 0 && precoM2 > 0 && area > 0) {
    const r = (precoM2 * area) / aval;
    if (r > 4 || r < 0.25) {
      out.mercado_incoerente_avaliacao = true;
      out._detalhe.mercado_incoerente_avaliacao = `Mercado R$${Math.round(precoM2)}/m² × ${area} m² = ${r.toFixed(1)}× a avaliação R$${Math.round(aval)} — tipo, área ou avaliação provavelmente errados.`;
    }
  }
  const TIPOS = ['casa', 'apartamento', 'terreno', 'comercial', 'rural'];
  // "Lote 06 - Quadra 10 - Alphaville..." é o ENDEREÇO no loteamento, não o tipo (06/10: casa de
  // 246 m² construídos acusada 5× como "título diz terreno"). Tira a designação lote/quadra + número
  // antes de ler o tipo; "Lote 200,00m²" (metragem) continua valendo como terreno.
  const tituloSemLoteamento = String(imovel?.titulo || imovel?.title || '')
    .replace(/\b(?:lote|quadra|qd|lt)\.?\s*(?:n[º°o.]*\s*)?\d+[a-z]?\b(?![.,]\d|\s*m)/gi, ' ');
  const doTitulo = normalizarTipo(tituloSemLoteamento);
  if (TIPOS.includes(doTitulo) && TIPOS.includes(imovel?.tipo) && doTitulo !== imovel.tipo) {
    out.tipo_contradiz_titulo = true;
    out._detalhe.tipo_contradiz_titulo = `Relatório como "${imovel.tipo}", título diz "${doTitulo}" — comparáveis do tipo errado.`;
  }
  return out;
}

// Corpus coletivo (emissões anteriores) da MESMA região/tipo, como referência
// observacional no prompt. Só valores poison-resistentes (pesquisa/scraper). Custo: 1 SELECT.
async function corpusDaRegiao(uf, tipo) {
  try {
    if (!uf || !tipo) return '';
    const rows = await (await sb(`agente_aprendizado?agente=eq.mercadologico&uf=eq.${encodeURIComponent(uf)}&tipo=eq.${encodeURIComponent(tipo)}&select=corpus,qualidade&order=criado_em.desc&limit=40`)).json();
    if (!Array.isArray(rows)) return '';
    const limpos = rows.filter((r) => !VICIOS_INCOERENCIA.some((k) => r?.qualidade?.[k]));
    const m2 = limpos.map(r => Number(r?.corpus?.preco_medio_m2)).filter(v => v > 0);
    if (m2.length < 3) return '';
    const desc = limpos.map(r => Number(r?.corpus?.desconto_pct)).filter(v => v >= 0);
    const med = Math.round(m2.reduce((a, b) => a + b, 0) / m2.length);
    const descMed = desc.length ? Math.round(desc.reduce((a, b) => a + b, 0) / desc.length) : null;
    return `\n\nCORPUS DA REGIÃO (${tipo} em ${uf}, ${m2.length} análises recentes, referência OBSERVACIONAL): preço médio observado ~R$ ${med}/m²${descMed != null ? `, desconto médio ~${descMed}%` : ''}. Use como sanity-check, nunca como verdade absoluta.`;
  } catch { return ''; }
}

// ÍNDICE BIDPRO — base própria de mercado por microrregião (cidade_indicadores). Cada relatório
// SEMEIA (aprende) e LÊ o índice consolidado, sem depender de fonte externa. Best-effort: nunca
// bloqueia o relatório. Recebe cidade_norm JÁ normalizado (coluna gerada) + bairro/lat/lng crus.
// SEGMENTO do Índice (mesma régua do SQL public.indice_segmento): não misturar apto com
// terreno — unidades diferentes de R$/m². apto/casa = m² privativo/construído; terreno = m²
// de terreno; comercial/industrial = régua própria; rural = R$/ha (fora do índice por m²).
function segmentoIndice(tipoRaw) {
  const t = String(tipoRaw || '').toLowerCase();
  if (/terreno|lote|gleba|area|área/.test(t)) return 'terreno';
  if (/rural|fazenda|sitio|sítio|chacara|chácara/.test(t)) return 'rural';
  if (/comerc|loja|galp|barrac|industri|armaz/.test(t)) return 'comercial';
  if (/apart|apto|flat|kitnet|studio|stúdio|cobertura|loft/.test(t)) return 'apartamento';
  if (/casa|sobrado/.test(t)) return 'casa';
  return 'apartamento';
}
async function semearIndiceBidPro(imDb, precoM2, aluguelM2, nAmostras, segmento = 'apartamento') {
  try {
    if (!imDb?.cidade_norm || !imDb?.estado) return;
    const venda = Number(precoM2) > 0 ? Number(precoM2) : null;
    const aluguel = Number(aluguelM2) > 0 ? Number(aluguelM2) : null;
    if (venda == null && aluguel == null) return;
    await sb('rpc/semear_indice_relatorio', {
      method: 'POST',
      body: JSON.stringify({
        p_cidade_norm: imDb.cidade_norm, p_uf: imDb.estado, p_bairro: imDb.bairro || '',
        p_lat: imDb.latitude ?? null, p_lng: imDb.longitude ?? null,
        p_tipo: segmento, p_venda_m2: venda, p_aluguel_m2: aluguel, p_n: Number(nAmostras) || 0,
      }),
    });
  } catch { /* semeadura best-effort */ }
}
// Central ROBUSTO por padrão (mediana + bandas p25/p50/p75) da base própria (indice_amostra
// singular, por-tipo plausível, sem leilão). Evita o número BLENDADO (média sobre padrões
// misturados) que o fallback do relatório usava — mesma correção do card do índice.
async function centralIndiceRegiao(imDb, segmento = 'apartamento') {
  try {
    if (!imDb?.cidade_norm || !imDb?.estado) return null;
    const uf = String(imDb.estado).toUpperCase();
    // 15/11 (#482): view `indice_amostra_valida` — unidade independente (a mesma oferta em 4 portais conta 1×) e sem
    // link morto, como o Índice. E coordenada só GEOCODIFICADA: a carimbada com a posição do alvo de outro relatório
    // (a IA DECLARAVA "mesmo condomínio") virava vizinha perfeita aqui e puxava o valor.
    const r = await sb(`indice_amostra_valida?cidade_norm=eq.${encodeURIComponent(imDb.cidade_norm)}&uf=eq.${uf}&tipo=eq.${encodeURIComponent(segmento)}&especie=eq.venda&${faixaVendaQ(segmento)}&select=valor_m2,fonte,lat,lng,bairro_norm,coord_origem,geo_nivel,url,prova&limit=800`);
    if (!r.ok) return null;
    const j = await r.json().catch(() => []);
    const limpas = (Array.isArray(j) ? j : []).filter(a => Number(a.valor_m2) > 0 && !ehFonteLeilao(a));
    const vals = limpas.map(a => Number(a.valor_m2)).sort((x, y) => x - y);
    if (vals.length < 4) return null;
    const pct = (p) => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))];
    // Headline por PROXIMIDADE + PADRÃO ao imóvel-alvo, misturado ao ticket médio quando há poucas
    // amostras perto (pedido do dono). Só quando o alvo tem coordenada; senão mediana da cidade.
    // As BANDAS (popular/médio/alto) seguem os percentis da CIDADE — descrevem o espectro de padrão.
    // 29/11 (#482): nível "cidade" é o centro da cidade, não posição da amostra (26% das geocodificadas).
    const geoOk = (a) => a.coord_origem === 'geocodificada' && a.geo_nivel !== 'cidade';
    const pond = referenciaPonderada(aplicarPesos(limpas).map(a => ({ valor_m2: Number(a.valor_m2), lat: geoOk(a) ? a.lat : null, lng: geoOk(a) ? a.lng : null, peso: a.peso })),
      { lat: imDb.latitude, lng: imDb.longitude });
    const venda_m2 = (pond && pond.valor > 0) ? pond.valor : Math.round(pct(0.50));
    // DE QUAIS BAIRROS ESSA MÉDIA É FEITA (09/09, achado do dono: "o mercadológico deu muito
    // fora"). O apartamento de Coqueiral de Itaparica saiu a R$ 10.000/m² porque as 39 amostras
    // de Vila Velha na base eram 25 de Itapuã e 14 da Praia da Costa — os dois bairros de praia
    // mais caros da cidade — e NENHUMA de Coqueiral. O rótulo "nível cidade" era honesto e ainda
    // assim insuficiente: numa cidade com orla, "cidade" pode significar "só a orla". A
    // ponderação por proximidade não salva, porque não há sinal nenhum da faixa do imóvel.
    const porBairro = new Map();
    for (const a of limpas) {
      const b = String(a.bairro_norm || '').trim();
      if (!b) continue;
      const cur = porBairro.get(b) || { n: 0, soma: 0 };
      cur.n += 1; cur.soma += Number(a.valor_m2) || 0;
      porBairro.set(b, cur);
    }
    const bairros = [...porBairro.entries()]
      .map(([bairro, v]) => ({ bairro, n: v.n, m2: Math.round(v.soma / v.n) }))
      .sort((x, y) => y.n - x.n).slice(0, 6);
    const alvoNorm = _norm(imDb.bairro || '');
    const temBairroDoImovel = !!alvoNorm && bairros.some((b) => _norm(b.bairro) === alvoNorm);
    return { venda_m2, bandas: { popular: Math.round(pct(0.25)), medio: Math.round(pct(0.50)), alto: Math.round(pct(0.75)) }, n: vals.length, ponderacao: pond || null, bairros, temBairroDoImovel };
  } catch { return null; }
}
async function lerIndiceBidPro(imDb, segmento = 'apartamento') {
  try {
    if (!imDb?.cidade_norm || !imDb?.estado) return null;
    let j = null;
    try {
      const r = await sb('rpc/indice_bidpro_regiao', {
        method: 'POST',
        body: JSON.stringify({
          p_cidade_norm: imDb.cidade_norm, p_uf: imDb.estado, p_bairro: imDb.bairro || '',
          p_lat: imDb.latitude ?? null, p_lng: imDb.longitude ?? null, p_tipo: segmento,
        }),
      });
      j = await r.json().catch(() => null);
    } catch { j = null; }
    // PREFERE a MEDIANA aparada por tipo (base própria) — corrige o preço BLENDADO do fallback
    // (Alphaville×popular ~R$6.921 que não servia a ninguém). Mantém aluguel/nível do RPC. Só cai
    // no número blendado quando não há amostra própria suficiente (< 4).
    const central = await centralIndiceRegiao(imDb, segmento);
    // Campos COMPLETOS e HONESTOS (auditoria 01/08 — o card mostrava "bairro · 0 amostras"
    // com dado da cidade): n_amostras/fonte sempre presentes, e o NÍVEL declara o escopo
    // REAL do número — o caminho central usa amostras da CIDADE (ponderadas por proximidade),
    // então nunca herda o rótulo 'bairro'/'grid' do RPC (prometia granularidade que não tem).
    if (central) return { venda_m2: central.venda_m2, aluguel_m2: Number(j?.aluguel_m2) || 0, nivel: 'cidade', bandas: central.bandas, n_amostras: central.n, fonte: 'relatorio', bairros: central.bairros, temBairroDoImovel: central.temBairroDoImovel };
    if (j && (Number(j.venda_m2) > 0 || Number(j.aluguel_m2) > 0)) return j;
    // ÚLTIMO nível do cascata: ESTADO (referência ampla majorada) quando a cidade não tem base
    // própria — dá um valor de referência em vez de nada (deixa EXPLÍCITO que é do estado).
    try {
      const re = await sb('rpc/indice_estado_ponderado', { method: 'POST', body: JSON.stringify({ p_uf: imDb.estado, p_tipo: segmento }) });
      const e = await re.json().catch(() => null);
      if (e && Number(e.venda_m2) > 0) return {
        venda_m2: Number(e.venda_med) > 0 ? Number(e.venda_med) : Number(e.venda_m2), aluguel_m2: 0, nivel: 'estado',
        bandas: Number(e.venda_pop) > 0 ? { popular: e.venda_pop, medio: e.venda_med, alto: e.venda_alto } : null,
        n_amostras: Number(e.n_venda) || 0, fonte: 'acervo' };
    } catch { /* sem base no estado ainda */ }
    return null;
  } catch { return null; }
}

// DEMOGRAFIA E PRESSÃO HABITACIONAL da cidade (base própria `cidade_socio`, alimentada pelo
// cron mensal /api/socio-ingestao-cron a partir do IBGE).
//
// POR QUE ISTO É UMA LEITURA E NÃO UMA BUSCA: a regra que o dono cravou nesta entrega foi
// "atenção com a separação das etapas para não sobrecarregar o tempo de coleta do relatório".
// Se este dado entrasse na ETAPA B (busca web), somaria segundos e outro ponto de falha a cada
// relatório. Aqui é UMA linha por índice — milissegundos — e a coleta pesada já aconteceu no
// cron mensal. Falhou? Devolve null e o parecer segue sem o bloco. Nunca bloqueia.
async function lerSocioRegiao(imDb) {
  try {
    if (!imDb?.cidade_norm || !imDb?.estado) return null;
    const r = await sb('rpc/socio_regiao', {
      method: 'POST',
      body: JSON.stringify({ p_cidade_norm: imDb.cidade_norm, p_uf: String(imDb.estado).toUpperCase(), p_bairro: imDb.bairro || '' }),
    });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    return (j && typeof j === 'object' && (j.populacao || j.pop_estim || j.domicilios)) ? j : null;
  } catch { return null; }
}

// Guarda DETERMINÍSTICA anti-leilão: mesmo o prompt mandando descartar leilão, o LLM às
// vezes inclui um comparável de leilão/Caixa (ex.: "LeilaoImovel / CEF", "... / CEF"),
// cujo preço fica 30–60% abaixo e CONTAMINA o índice (derruba o R$/m² da região). Aqui
// barramos pela fonte, URL e descrição antes de gravar — não confia só no prompt.
const ehFonteLeilao = ehAmostraDeLeilao;

// Faixa PLAUSÍVEL de R$/m² de VENDA por TIPO — espelha public.indice_plausivel. Barra outlier E
// não descarta TERRENO legítimo (R$/m² baixo, ex.: R$150), que o piso plano de 200 rejeitava.
// Usada em TODAS as escritas/leituras do índice no relatório (antes usavam 200–50000 fixo).
const FAIXA_VENDA_TIPO = { apartamento: [800, 60000], casa: [600, 50000], comercial: [400, 80000], terreno: [20, 20000] };
const faixaVenda = (tipo) => FAIXA_VENDA_TIPO[String(tipo || '').toLowerCase()] || [200, 200000];
const vendaPlausivelTipo = (tipo, v) => { const [lo, hi] = faixaVenda(tipo); const n = Number(v); return n >= lo && n <= hi; };
const faixaVendaQ = (tipo) => { const [lo, hi] = faixaVenda(tipo); return `valor_m2=gte.${lo}&valor_m2=lte.${hi}`; };

// ── SANIDADE DA LOCAÇÃO (achado do dono em 03/08) ────────────────────────────────────────
// A VENDA sempre teve faixa por tipo; a LOCAÇÃO entrava com uma única condição: `mensal > 0`.
// Resultado no relatório de um TERRENO de 486 m² em Santana de Parnaíba: "aluguel médio
// R$ 63.409/mês" e "yield 79,53% a.a.". Na base havia aluguéis de R$ 363.000, R$ 150.000 e
// R$ 135.900/mês para terreno — quase certamente PREÇO DE VENDA que o anúncio classificou como
// locação. Três outliers puxaram a média e o número saiu no relatório do cliente como se fosse
// pesquisa de mercado. Precisão aqui não é detalhe: é o produto.
//
// Teto por tipo, em R$/mês, generoso o bastante para não cortar imóvel de luxo (uma casa de
// alto padrão em Alphaville aluga por R$ 30–40 mil) e apertado o bastante para barrar preço de
// venda disfarçado. Piso de R$ 200 corta lixo e valor em centavos.
const FAIXA_LOCACAO_TIPO = {
  terreno:    [200, 60000],   // terreno raramente passa disso; acima é venda ou área industrial
  apartamento:[200, 80000],
  casa:       [200, 120000],
  comercial:  [200, 300000],  // galpão/laje corporativa legitimamente chega a valores altos
  rural:      [200, 200000],
};
const faixaLocacao = (tipo) => FAIXA_LOCACAO_TIPO[String(tipo || '').toLowerCase()] || [200, 150000];
const locacaoPlausivel = (tipo, mensal) => { const [lo, hi] = faixaLocacao(tipo); const n = Number(mensal); return n >= lo && n <= hi; };
// Aluguel/m²/mês fora de [0,50 … 500] não existe no Brasil: abaixo disso é erro de área,
// acima é preço de venda dividido por área. Serve de 2ª malha quando a área é conhecida.
const locacaoM2Plausivel = (v) => { const n = Number(v); return n >= 0.5 && n <= 500; };

// Grava as amostras DATADAS deste relatório em indice_amostra (base da valorização por
// ano e da recência real). Só residencial, poison-resistente (dados da pesquisa). O prompt
// já descarta leilão das amostras → arremate NUNCA entra aqui. Dedup pelo índice único.
// Normalização de bairro (igual ao _bairro_norm do banco) e grid ~1km ('lat.dd,lng.dd')
// — para escopar as amostras por LOCALIDADE e permitir o reaproveitamento por bairro/grid.
const _norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// cidade_norm no formato do banco (imoveis_leilao/indice_amostra): minúsculas, sem acento e SEM
// separadores (ex.: "São Bernardo" → "saobernardo"). Difere do _norm, que mantém espaço (usado p/ bairro).
const _cidadeNorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
// Coordenada VÁLIDA: `Number(null)` é 0 e passa no isFinite — imóvel sem lat/lng virava o ponto
// 0,0 (Golfo da Guiné) e as amostras herdavam isso (13/10: 54 amostras de Santana de Parnaíba com
// geo_grid "0.00,0.00", invisíveis a qualquer recorte por raio). 0 exato não é coordenada do Brasil.
const coordNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) !== 0;
const geoGridDe = (lat, lng) => (coordNum(lat) && coordNum(lng)) ? `${Number(lat).toFixed(2)},${Number(lng).toFixed(2)}` : '';

// TRIANGULAÇÃO DO IMÓVEL-ALVO (pedido do dono): quando a coordenada do imóvel é IMPRECISA (nível
// bairro/cidade/nula), o raio de 250m/1km do relatório ancora num centroide errado. Aqui, NO
// MOMENTO do relatório, re-triangulamos pelo ENDEREÇO + CEP (Correios/ViaCEP) + IBGE — a cascata
// GRÁTIS de _geo.js (sem Google) — para obter uma âncora melhor e PERSISTIMOS a coord (conserta o
// índice e os próximos relatórios). Reusa exatamente o motor do geocodificar-imovel. Best-effort,
// time-boxed; nunca bloqueia o relatório. Se já está preciso (rua/endereço), não mexe.
async function ancorarImovel(imovelId, deadline) {
  try {
    const [im] = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=id,titulo,endereco,bairro,cidade,estado,latitude,longitude,geocod_nivel,cep,condominio:nomecondominio&limit=1`)).json();
    if (!im) return null;
    const nivelAtual = im.geocod_nivel || (im.latitude != null ? 'cidade' : null);
    const atualValida = im.latitude != null && coordValida(Number(im.latitude), Number(im.longitude), im.estado, im.cidade);
    if (atualValida && rankNivel(nivelAtual) >= rankNivel('rua')) return { nivel: nivelAtual, alterado: false }; // já preciso
    const coords = await geocodificarCascata(im, { sleepMs: 0, permitirPago: false, deadline });
    if (coords && coordValida(coords.lat, coords.lng, im.estado, im.cidade) && (!atualValida || rankNivel(coords.nivel) > rankNivel(nivelAtual))) {
      await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ latitude: coords.lat, longitude: coords.lng, geocod_nivel: coords.nivel }) });
      return { nivel: coords.nivel, alterado: true };
    }
    return { nivel: nivelAtual, alterado: false };
  } catch { return null; }
}

async function gravarAmostrasIndice(imDb, mercado, imovelId, segmento = 'apartamento') {
  try {
    if (!imDb?.cidade_norm || !imDb?.estado) return;
    const uf = String(imDb.estado).toUpperCase();
    const bairroNorm = _norm(imDb.bairro);          // bairro do imóvel-alvo (fallback)
    const bDe = (s) => _norm(s?.bairro) || bairroNorm;   // bairro POR AMOSTRA (a IA marca cada uma)
    const geoGrid = geoGridDe(imDb.latitude, imDb.longitude);
    const nowMes = new Date().toISOString().slice(0, 7);
    const dref = (d) => (/^\d{4}-\d{2}$/.test(String(d || '')) ? `${d}-01` : `${nowMes}-01`);
    const vendas = vendasDe(mercado);
    const locs   = locacoesDe(mercado);
    const rows = [];
    // TETO DE DISTÂNCIA NA BASE (achado do dono em 03/08): o relatório de um lote em Santana
    // de Parnaíba puxou comparáveis de Alphaville — mesma cidade, mas a >5km e de outro padrão
    // de praça, enquanto havia lotes em Aldeia da Serra a 1–3km. Amostra longe não é só ruim
    // para AQUELE relatório: ela entra no Índice com o bairro/grid do ALVO e envenena todos os
    // relatórios seguintes da microrregião. O prompt agora exige `distanciaKm`; aqui é a trava
    // final — acima de 2km não entra na base, mesmo que a IA insista.
    const LONGE_KM = 2;
    // PROXIMIDADE POR EVIDÊNCIA, não por declaração (15/08, pedido do dono: "garantir o
    // máximo de assertividade com amostras próximas ao imóvel").
    //
    // O `perto()` anterior era `!Number.isFinite(d) || d <= 2` — ou seja, amostra SEM
    // distância passava. E como a distância vem do modelo, isso significava aprovar por
    // omissão. Medido em 15/08 sobre as 389 amostras de nível 1 já emitidas: a trava nunca
    // reprovou uma sequer (0 acima de 2 km), e **122 delas (31%) não têm âncora nenhuma** —
    // nem condomínio, nem endereço, nem bairro, nem distância. Entravam no recorte mais
    // próximo, ponderavam o preço do imóvel e semeavam o Índice da microrregião.
    //
    // A régua agora é a EVIDÊNCIA que a amostra carrega:
    //   forte  → mesmo condomínio, ou mesmo logradouro, ou distância declarada ≤ 250 m;
    //   media  → mesmo bairro do alvo, ou distância declarada ≤ 2 km;
    //   fraca  → tem bairro (de outro bairro) — serve ao Índice pelo bairro DELA, não ao alvo;
    //   nenhuma→ nada verificável: NÃO entra.
    //
    // Repare no ganho duplo: derruba as 122 sem âncora e ao mesmo tempo PROMOVE a amostra
    // do mesmo condomínio que não declarou distância — hoje ela não recebia a coordenada do
    // alvo mesmo sendo, comprovadamente, do mesmo lugar.
    const condAlvo = _norm(mercado?.condicoesEdital?.identidade?.nomeCondominio || mercado?.identidadeLote?.nomeCondominio || '');
    const ruaAlvo = _norm(String(imDb?.endereco || '').replace(/,.*$/, ''));
    const grauProximidade = (s) => {
      const d = Number(s?.distanciaKm);
      const cond = _norm(s?.condominio), rua = _norm(String(s?.endereco || '').replace(/,.*$/, '')), bai = _norm(s?.bairro);
      if (condAlvo && cond && (cond === condAlvo || cond.includes(condAlvo) || condAlvo.includes(cond))) return 'forte';
      if (ruaAlvo && rua && (rua === ruaAlvo || rua.includes(ruaAlvo) || ruaAlvo.includes(rua))) return 'forte';
      if (Number.isFinite(d) && d <= 0.25) return 'forte';
      if (bairroNorm && bai && bai === bairroNorm) return 'media';
      if (Number.isFinite(d) && d <= LONGE_KM) return 'media';
      if (bai) return 'fraca';
      return 'nenhuma';
    };
    // Entra na base do Índice quem tem QUALQUER âncora. "Não sei onde fica" deixa de ser
    // aprovado — é a diferença entre uma base auditável e uma média de coisa nenhuma.
    const perto = (s) => grauProximidade(s) !== 'nenhuma';
    // A COORDENADA DO ALVO SÓ VALE PARA QUEM ESTÁ MESMO NO RAIO (achado 06/08). Toda amostra
    // herdava lat/lng do imóvel-alvo — inclusive a que a própria IA disse estar a 1,8 km. Como o
    // recorte "nível 1" é ≤250 m, a amostra distante entrava como se fosse da mesma rua. Só
    // carimba a coordenada quando o anúncio declara estar dentro do raio; fora dele a amostra
    // vale pelo BAIRRO (casamento por texto), que é o que ela de fato é.
    // A coordenada do ALVO só é carimbada na amostra com evidência FORTE de que ela está
    // mesmo ali: mesmo condomínio, mesmo logradouro ou distância declarada ≤ 250 m. Antes
    // era só a distância — o que excluía a amostra do mesmo condomínio que não a declarou
    // (a maioria) e a rebaixava a "bairro", perdendo o recorte mais preciso que existe.
    // 15/11 (#482): deixa de carimbar lat/lng. A "evidência forte" é a PALAVRA da IA (mesmo condomínio/rua) — 992 de
    // 1.247 amostras de relatório tinham a coordenada do alvo, e no Índice viravam vizinhas de tudo. Fica só a
    // quadrícula de ~1 km (grão compatível com "mesmo condomínio/rua"); coordenada de verdade vem do cron de
    // geocodificação pelo endereço do anúncio (coord_origem='geocodificada'), a única que as leituras aceitam.
    const coordDe = (s) => (grauProximidade(s) === 'forte'
      ? { geo_grid: geoGrid, lat: null, lng: null }
      : { geo_grid: '', lat: null, lng: null });
    // REFERÊNCIA CITÁVEL da amostra (link/endereço/condomínio). Sem ela, um comparável guardado
    // na base não é auditável pelo cliente — e é a base que sustenta o relatório em MODO BASE.
    const refDe = (s) => ({
      url: (typeof s?.url === 'string' && /^https?:\/\//i.test(s.url)) ? s.url.slice(0, 500) : null,
      endereco: s?.endereco ? String(s.endereco).slice(0, 200) : null,
      condominio: s?.condominio ? String(s.condominio).slice(0, 160) : null,
    });
    // Composição da proximidade — vai ao relatório para que a assertividade seja VISÍVEL,
    // e não uma promessa do texto ("ponderada por proximidade"). É também o que a auditoria
    // final lê para saber se a base do valor está ancorada ou é palpite geográfico.
    const prox = { forte: 0, media: 0, fraca: 0, descartadas: 0 };
    for (const s of [...vendas, ...locs]) { const g = grauProximidade(s); if (g === 'nenhuma') prox.descartadas++; else prox[g]++; }
    if (mercado) mercado.proximidadeAmostras = prox;

    for (const s of vendas) {
      const m2 = Number(s?.valorM2);
      if (s?.origemBase) continue; // veio DA base (amostrasBaseParaValor): regravar seria a base se auto-alimentar
      if (!perto(s)) continue;
      if (!vendaPlausivelTipo(segmento, m2) || ehFonteLeilao(s)) continue; // faixa por tipo (terreno não é cortado)
      rows.push({ cidade_norm: imDb.cidade_norm, uf, bairro_norm: bDe(s), ...coordDe(s), tipo: segmento,
        especie: 'venda', valor_m2: Math.round(m2), valor_total: Number(s?.valor) || null, area_m2: Number(s?.m2) || null,
        data_ref: dref(s?.data), fonte: (s?.fonte ? String(s.fonte).slice(0, 200) : null), ...refDe(s), origem: 'relatorio', imovel_id: String(imovelId || '') });
    }
    for (const s of locs) {
      const mensal = Number(s?.valorMensal); const area = Number(s?.m2);
      // Faixa por TIPO (antes bastava ser > 0 — foi por aqui que entrou "aluguel de terreno
      // de R$ 363.000/mês", que era preço de venda). E, quando a área é conhecida, 2ª malha
      // pelo R$/m²: barra o caso em que o valor é plausível mas a área denuncia a troca.
      // TERRENO NÃO TEM MERCADO DE LOCAÇÃO (achado do dono em 03/08). Lote residencial —
      // sobretudo em condomínio — não se aluga: não há anúncio, não há praça, não há yield.
      // O que os portais devolvem como "terreno para alugar" é OUTRO produto: chácara de
      // evento, pátio, área comercial. Guardar isso como comparável de lote contamina o
      // Índice do tipo e produz "aluguel médio" e "rentabilidade" para algo que não se aluga.
      // Melhor não ter o número do que ter o número errado.
      if (segmento === 'terreno') continue;
      if (!perto(s)) continue;
      if (!locacaoPlausivel(segmento, mensal) || ehFonteLeilao(s)) continue;
      const vm2 = area > 0 ? Math.round((mensal / area) * 100) / 100 : null;
      if (vm2 !== null && !locacaoM2Plausivel(vm2)) continue;
      rows.push({ cidade_norm: imDb.cidade_norm, uf, bairro_norm: bDe(s), ...coordDe(s), tipo: segmento,
        especie: 'locacao', valor_m2: vm2, valor_total: mensal, area_m2: area || null,
        data_ref: dref(s?.data), fonte: (s?.fonte ? String(s.fonte).slice(0, 200) : null), ...refDe(s), origem: 'relatorio', imovel_id: String(imovelId || '') });
    }
    // COLHEITA AMPLA — MESMO TIPO em OUTROS bairros (pedido do dono: "extrair o máximo mesmo fora
    // da localidade e marcar pelo bairro para ir compondo cidade/estado"). Vai à base com o bairro
    // de CADA amostra, nível CIDADE (sem grid/coord do alvo — são de outros bairros); geocodifica
    // depois pelo bairro (cron gratuito). NUNCA entra no valor do imóvel-alvo, só no Índice.
    for (const s of (mercado.outrosBairros || [])) {
      const m2 = Number(s?.valorM2); const b = _norm(s?.bairro);
      if (!b || !vendaPlausivelTipo(segmento, m2) || ehFonteLeilao(s)) continue;
      rows.push({ cidade_norm: imDb.cidade_norm, uf, bairro_norm: b, geo_grid: '', lat: null, lng: null, tipo: segmento,
        especie: 'venda', valor_m2: Math.round(m2), valor_total: Number(s?.valor) || null, area_m2: Number(s?.m2) || null,
        data_ref: dref(s?.data), fonte: (s?.fonte ? String(s.fonte).slice(0, 200) : null), ...refDe(s), origem: 'relatorio_regiao', imovel_id: String(imovelId || '') });
    }
    const comAnc = rows.filter(r => String(r.bairro_norm || '').trim() || r.endereco || r.condominio);
    if (comAnc.length !== rows.length) console.log('[indice-ancora] descartadas', rows.length - comAnc.length, 'de', rows.length);
    if (!comAnc.length) return;
    // Via RPC, e não POST direto (28/08). `resolution=ignore-duplicates` sem `on_conflict`
    // resolve pela PRIMARY KEY — que aqui é o `id`, gerado, e portanto nunca conflita. O lote
    // seguia até bater no índice de dedupe REAL (`uq_indice_amostra_deduce`, sobre EXPRESSÕES)
    // e voltava 409, levando junto as amostras NOVAS. Medido em 28/08: três relatórios da mesma
    // cidade, e só o primeiro gravou — os outros dois perderam tudo por terem amostra repetida.
    // `on_conflict=` na URL não resolve: o parâmetro aceita nomes de coluna, não expressões.
    const rIdx = await sbRpc('indice_amostra_inserir', { p_linhas: comAnc });
    if (!rIdx.ok) console.error('[indice-ancora] amostras NAO gravadas', rIdx.status);
  } catch { /* aprendizado é best-effort: nunca bloqueia o relatório */ }
}

// ÂNCORA DE LOCALIZAÇÃO (regra do dono, 07/08): amostra sem NENHUMA referência de lugar —
// bairro, endereço ou condomínio — não entra no corpus. Sem isso ela afirma só "nesta cidade" e
// mesmo assim pesa como se fosse da região consultada; pode ser outro lugar, com o portal apenas
// querendo vender. Medido em 07/08: 1.216 das 2.490 linhas do corpus de consulta estavam assim,
// todas vindas DESTE caminho (origem 'relatorio'/'relatorio_regiao').
// O filtro aqui é o par do CHECK que existe na tabela: sem ele o banco rejeitaria o INSERT
// INTEIRO por causa de uma linha ruim, e o lote bom se perderia junto (o insert é best-effort e
// a falha seria silenciosa).
const comAncora = (rs) => rs.filter(r => String(r.bairro_norm || '').trim() || r.endereco || r.condominio);

// COLHEITA DE OUTRAS TIPOLOGIAS (aproveitamento da MESMA busca — pedido do dono): a IA lista em
// LEGADO (06/08): o prompt NÃO pede mais outras tipologias — pedir 4 segmentos na mesma busca
// diluía a atenção e a assertividade do tipo-alvo, que é o que o cliente contratou. A função
// fica só para o caso de um `mercado` em cache antigo ainda trazer o campo; nada novo o produz.
// mercado.outrasTipologias os comparáveis de VENDA que JÁ VIU de outros segmentos (apto/casa/
// terreno/comercial) na mesma cidade, SEM buscas dedicadas. Semeamos o Índice desses segmentos
// no nível CIDADE (bairro/grid VAZIOS de propósito: o quarteirão do imóvel-alvo NÃO vale para
// uma casa do outro lado da cidade), sem leilão, com teto por segmento. Uma busca paga passa a
// semear vários segmentos. NUNCA entra no valor do relatório atual (só na base do Índice).
const OUTRAS_SEGS = ['apartamento', 'casa', 'terreno', 'comercial'];
const TETO_OUTRA_SEG = 15;
async function gravarOutrasTipologias(imDb, outras, imovelId, segAlvo = '') {
  try {
    if (!imDb?.cidade_norm || !imDb?.estado || !outras || typeof outras !== 'object') return 0;
    const uf = String(imDb.estado).toUpperCase();
    const nowMes = new Date().toISOString().slice(0, 7);
    const dref = (d) => (/^\d{4}-\d{2}$/.test(String(d || '')) ? `${d}-01` : `${nowMes}-01`);
    const rows = [];
    for (const seg of OUTRAS_SEGS) {
      if (seg === segAlvo) continue; // o tipo-alvo já foi gravado por gravarAmostrasIndice (com geo)
      const lista = Array.isArray(outras[seg]) ? outras[seg].slice(0, TETO_OUTRA_SEG) : [];
      for (const s of lista) {
        const m2 = Number(s?.valorM2);
        if (!vendaPlausivelTipo(seg, m2) || ehFonteLeilao(s)) continue; // só venda de mercado, faixa por tipo
        rows.push({ cidade_norm: imDb.cidade_norm, uf, bairro_norm: '', geo_grid: '', tipo: seg,
          especie: 'venda', valor_m2: Math.round(m2), valor_total: Number(s?.valor) || null, area_m2: Number(s?.m2) || null,
          data_ref: dref(s?.data), fonte: (s?.fonte ? String(s.fonte).slice(0, 200) : null), origem: 'relatorio_regiao', imovel_id: String(imovelId || '') });
      }
    }
    const comAnc2 = comAncora(rows);
    if (!comAnc2.length) return 0;
    // Mesma troca do bloco acima: RPC com `on conflict do nothing` SEM alvo, que é o único
    // caminho que cobre um índice único de expressão.
    const rIdx2 = await sbRpc('indice_amostra_inserir', { p_linhas: comAnc2 });
    if (!rIdx2.ok) console.error('[outras-tipologias] amostras NAO gravadas', rIdx2.status);
    console.log('[outras-tipologias]', JSON.stringify({ imovel: String(imovelId), n: rows.length, cidade: imDb.cidade_norm }));
    return rows.length;
  } catch { return 0; }
}

// REAPROVEITAMENTO POR REGIÃO (cache do mercadológico). Quando a microrregião já tem uma
// amostra DENSA e RECENTE de VENDA na base própria (indice_amostra, capturada por relatórios
// anteriores, SEM leilão), reaproveitamos esses comparáveis REAIS em vez de refazer a pesquisa
// web cara toda vez. Escopo do MAIS FINO ao mais amplo: bairro_norm → grid (~1 km) → cidade —
// para no 1º nível com densidade suficiente. Devolve só HIT com >= MIN amostras e recência
// <= DIAS. Não substitui a IA: injeta os comparáveis no prompt como ÂNCORA e permite reduzir a
// busca web (5 → 2 usos), deixando a IA só complementar lacunas (padrão, anúncio ativo).
// Thresholds e liga/desliga por env (MERCADO_CACHE / MERCADO_CACHE_MIN / MERCADO_CACHE_DIAS).
async function amostrasRegiaoCache(imDb, segmento = 'apartamento') {
  try {
    if (!imDb?.cidade_norm || !imDb?.estado) return null;
    const MIN = Math.max(4, Number(process.env.MERCADO_CACHE_MIN || 8));   // densidade mínima p/ confiar
    // FRESCOR PELO QUADRIMESTRE DO DADO (data_ref = data do anúncio), não por quando foi capturado
    // (criado_em). Regra do dono: "se o quadrimestre for mais distante da data atual, refaz a busca".
    // 120 dias ~ 1 quadrimestre. Sem ≥MIN amostras DATADAS nesse período → miss → o chamador refaz a
    // pesquisa COMPLETA (atualiza o índice p/ todos); com densidade recente → reusa (não desperdiça).
    const DIAS = Math.max(15, Number(process.env.MERCADO_CACHE_DIAS || 120));
    const uf = String(imDb.estado).toUpperCase();
    const bairroNorm = _norm(imDb.bairro);
    const geoGrid = geoGridDe(imDb.latitude, imDb.longitude);
    const desde = new Date(Date.now() - DIAS * 24 * 3600 * 1000).toISOString().slice(0, 10); // data_ref é DATE
    const baseFiltro = `cidade_norm=eq.${encodeURIComponent(imDb.cidade_norm)}&uf=eq.${uf}&tipo=eq.${encodeURIComponent(segmento)}&especie=eq.venda&${faixaVendaQ(segmento)}&data_ref=gte.${desde}`;
    const cols = 'select=valor_m2,valor_total,area_m2,data_ref,fonte,url,endereco,condominio,bairro_norm,geo_grid,criado_em&order=criado_em.desc&limit=400';
    const buscar = async (extra) => {
      try {
        // 15/11 (#482): unidades independentes, sem link morto (mesma base do Índice).
        const r = await sb(`indice_amostra_valida?${baseFiltro}${extra}&${cols}`);
        if (!r.ok) return [];
        const j = await r.json().catch(() => []);
        return (Array.isArray(j) ? j : []).filter(a => Number(a.valor_m2) > 0 && !ehFonteLeilao(a));
      } catch { return []; }
    };
    // MAIS FINO → mais amplo; para no 1º nível com densidade suficiente.
    let nivel = '', arr = [];
    if (bairroNorm) { const a = await buscar(`&bairro_norm=eq.${encodeURIComponent(bairroNorm)}`); if (a.length >= MIN) { nivel = 'bairro'; arr = a; } }
    if (!nivel && geoGrid) { const a = await buscar(`&geo_grid=eq.${encodeURIComponent(geoGrid)}`); if (a.length >= MIN) { nivel = 'grid'; arr = a; } }
    if (!nivel) { const a = await buscar(''); if (a.length >= MIN) { nivel = 'cidade'; arr = a; } }
    if (!nivel) return null;
    const m2s = arr.map(a => Number(a.valor_m2)).filter(v => v > 0).sort((a, b) => a - b);
    const mediana = m2s.length ? (m2s.length % 2 ? m2s[(m2s.length - 1) / 2] : Math.round((m2s[m2s.length / 2 - 1] + m2s[m2s.length / 2]) / 2)) : 0;
    // Bloco de TEXTO p/ o prompt: comparáveis reais já capturados na região (âncora).
    const linhas = arr.slice(0, 40).map(a => {
      const ar = Number(a.area_m2) > 0 ? ` · ${Math.round(a.area_m2)} m²` : '';
      const vt = Number(a.valor_total) > 0 ? ` · R$${Math.round(a.valor_total).toLocaleString('pt-BR')}` : '';
      const ft = a.fonte ? ` · ${String(a.fonte).slice(0, 60)}` : '';
      return `- ${Math.round(a.valor_m2).toLocaleString('pt-BR')} R$/m²${ar}${vt}${ft} (ref ${String(a.data_ref || '').slice(0, 7)})`;
    }).join('\n');
    const text = `\n\nBASE PRÓPRIA DA REGIÃO (Índice BidPro — ${arr.length} comparáveis de VENDA do MESMO tipo já capturados no nível ${nivel}, SEM leilão; mediana ${Math.round(mediana).toLocaleString('pt-BR')} R$/m²). Use estes comparáveis REAIS como ÂNCORA principal e complemente com no MÁXIMO 1–2 buscas web só para preencher lacunas (padrão do imóvel, anúncios ativos recentes). NÃO ignore esta base nem invente números fora dela:\n${linhas}`;
    return { hit: true, nivel, n: arr.length, mediana, text, arr };
  } catch { return null; }
}

// BASE ACUMULADA ENTRA NA CONTA DO VALOR (13/10, pendência #144 — opção A do dono).
// O valor de mercado já era CÓDIGO (_valor-mercado.js), mas a ENTRADA da conta eram só os
// anúncios que a IA achava NESTA geração — cada geração uma amostra diferente, e o mesmo imóvel
// de Alphaville saiu 3,38 / 2,74 / 2,56 / 3,30 mi. Toda amostra de relatório anterior já fica
// guardada em `indice_amostra`; aqui ela volta para a conta, com a MESMA régua de níveis:
//   • com coordenada válida dos dois lados → distância real (≤250 m n1 · ≤1 km n2 · ≤2 km n3);
//   • sem coordenada, mas do MESMO bairro → nível 2 sem distância (o teto nominal de 1 km, pior
//     caso do nível — erra para o conservador, igual às amostras da IA sem distância).
// A cada geração a base cresce e a média converge, em vez de recomeçar do zero. Marcadas
// `origemBase` para (a) o cliente ver de onde vieram e (b) `gravarAmostrasIndice` não as regravar.
// Falha de leitura = segue só com as amostras da geração (nunca derruba o relatório), com rastro.
async function amostrasBaseParaValor(imDb, segmento, existentes = []) {
  if (!imDb?.cidade_norm || !imDb?.estado) return { 1: [], 2: [], 3: [] };
  const uf = String(imDb.estado).toUpperCase();
  const desde = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  // 15/11 (#482): `indice_amostra_valida` (unidade independente, sem link morto) e distância só com coordenada
  // GEOCODIFICADA — a carimbada com o alvo de outro relatório caía no nível 1 (≤250 m) sem prova nenhuma de lugar.
  const r = await sb(`indice_amostra_valida?cidade_norm=eq.${encodeURIComponent(imDb.cidade_norm)}&uf=eq.${uf}&tipo=eq.${encodeURIComponent(segmento)}&especie=eq.venda&${faixaVendaQ(segmento)}&data_ref=gte.${desde}`
    + '&select=valor_m2,valor_total,area_m2,data_ref,fonte,url,endereco,condominio,bairro_norm,lat,lng,coord_origem,geo_nivel&order=criado_em.desc&limit=600');
  if (!r.ok) throw new Error(`indice_amostra HTTP ${r.status}`);
  const rows = await r.json();
  const latA = coordNum(imDb.latitude) && coordNum(imDb.longitude) ? Number(imDb.latitude) : null;
  const lngA = latA !== null ? Number(imDb.longitude) : null;
  const bairroAlvo = _norm(imDb.bairro);
  const chave = (x) => (x?.url ? `u:${x.url}` : `v:${Math.round(Number(x?.valorM2 ?? x?.valor_m2) || 0)}|${Math.round(Number(x?.m2 ?? x?.area_m2) || 0)}`);
  const vistos = new Set((existentes || []).map(chave));
  const out = { 1: [], 2: [], 3: [] };
  for (const a of (Array.isArray(rows) ? rows : [])) {
    if (!(Number(a.valor_m2) > 0) || ehFonteLeilao(a)) continue;
    let nivel = null, dist;
    // 29/11 (#482): centro da cidade (geo_nivel 'cidade') não dá distância — cai no bairro, se houver.
    if (latA !== null && a.coord_origem === 'geocodificada' && a.geo_nivel !== 'cidade' && coordNum(a.lat) && coordNum(a.lng)) {
      const rad = Math.PI / 180, dLat = (a.lat - latA) * rad, dLng = (a.lng - lngA) * rad;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(latA * rad) * Math.cos(a.lat * rad) * Math.sin(dLng / 2) ** 2;
      dist = 2 * 6371 * Math.asin(Math.sqrt(h));
      nivel = dist <= 0.25 ? 1 : dist <= 1 ? 2 : dist <= 2 ? 3 : null;
    } else if (bairroAlvo && a.bairro_norm === bairroAlvo) {
      nivel = 2;
    }
    if (!nivel) continue;
    const amostra = { valor: Number(a.valor_total) || null, m2: Number(a.area_m2) || null, valorM2: Number(a.valor_m2),
      ...(dist !== undefined ? { distanciaKm: Math.round(dist * 1000) / 1000 } : {}),
      data: String(a.data_ref || '').slice(0, 7), fonte: a.fonte || 'Base BidPro', url: a.url || null,
      endereco: a.endereco || null, condominio: a.condominio || null, origemBase: true };
    const k = chave(amostra);
    if (vistos.has(k)) continue;
    vistos.add(k);
    out[nivel].push(amostra);
  }
  return out;
}

/**
 * MODO BASE — o relatório mercadológico SEM busca na web (pedido do dono, 06/08).
 *
 * "A parte mercadológica conseguiremos ter economia bastando pegar apenas os valores e
 *  referências para apresentar no relatório, e fazer o cálculo para a unidade de acordo com
 *  a forma de pagamento, mostrando a viabilidade."
 *
 * Quando a base própria já cobre a praça com DENSIDADE e em nível FINO, os comparáveis saem
 * dela — anúncios REAIS já capturados, com fonte, data e link — e a Etapa A (a busca cara)
 * não roda. O que decide o relatório continua determinístico: R$/m² da base × área da
 * MATRÍCULA, e a viabilidade pela forma de pagamento lida no edital.
 *
 * Guardas, porque o barato não pode custar a credibilidade:
 *  • nível FINO (bairro/grid). Base de CIDADE é grossa demais para avaliar um imóvel
 *    específico — nesses casos a busca continua valendo.
 *  • densidade maior que a exigida para só ENCURTAR a busca (12 contra 8): substituir a
 *    pesquisa pede mais evidência do que complementá-la.
 *  • frescor de 120 dias já garantido por `amostrasRegiaoCache`. Como o modo base não gera
 *    amostra nova, a praça envelhece e sai do modo sozinha — aí um relatório pesquisa e
 *    reabastece. É um ciclo, não um caminho sem volta.
 *  • o relatório DIZ que os comparáveis vêm da base própria, com a data de cada um. Amostra
 *    real de 2 meses atrás é honesta; apresentá-la como anúncio ativo de hoje não seria.
 */
const MODO_BASE_MIN = Math.max(8, Number(process.env.MERCADO_BASE_MIN || 12));
// LOCAÇÕES da mesma praça, da base própria. Sem elas o relatório em modo base sairia sem
// aluguel e sem yield — e yield é metade da decisão de quem compra para renda. O recorte
// acompanha o da venda (mesmo nível, mesma janela de 120 dias).
async function locacoesDaBase(imDb, segmento, nivel) {
  try {
    if (segmento === 'terreno') return [];              // lote não se aluga (regra de 03/08)
    if (!imDb?.cidade_norm || !imDb?.estado) return [];
    const DIAS = Math.max(15, Number(process.env.MERCADO_CACHE_DIAS || 120));
    const desde = new Date(Date.now() - DIAS * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const uf = String(imDb.estado).toUpperCase();
    const bairroNorm = _norm(imDb.bairro);
    const geoGrid = geoGridDe(imDb.latitude, imDb.longitude);
    const recorte = nivel === 'bairro' && bairroNorm ? `&bairro_norm=eq.${encodeURIComponent(bairroNorm)}`
      : nivel === 'grid' && geoGrid ? `&geo_grid=eq.${encodeURIComponent(geoGrid)}` : '';
    const r = await sb(`indice_amostra_valida?cidade_norm=eq.${encodeURIComponent(imDb.cidade_norm)}&uf=eq.${uf}&tipo=eq.${encodeURIComponent(segmento)}&especie=eq.locacao&data_ref=gte.${desde}${recorte}&select=valor_m2,valor_total,area_m2,data_ref,fonte,url,endereco,condominio,bairro_norm&order=data_ref.desc&limit=60`);
    if (!r.ok) return [];
    const j = await r.json().catch(() => []);
    return (Array.isArray(j) ? j : []).filter(a => Number(a.valor_total) > 0 && Number(a.area_m2) > 0 && !ehFonteLeilao(a));
  } catch { return []; }
}
async function mercadoDaBase(cacheReg, segmento, imDb) {
  const arr = Array.isArray(cacheReg?.arr) ? cacheReg.arr : [];
  if (!cacheReg?.hit || arr.length < MODO_BASE_MIN) return null;
  if (!['bairro', 'grid'].includes(cacheReg.nivel)) return null;
  const mesRef = (a) => String(a.data_ref || '').slice(0, 7);
  const item = (a) => ({
    bairro: a.bairro_norm || '', descricao: [a.condominio, a.endereco].filter(Boolean).join(' — ').slice(0, 160) || 'comparável da base BidPro',
    valor: Number(a.valor_total) || 0, m2: Number(a.area_m2) || 0, valorM2: Math.round(Number(a.valor_m2) || 0),
    distanciaKm: 0, fonte: a.fonte || 'base BidPro', url: a.url || '', data: mesRef(a), daBase: true,
  });
  // Nível 1 = mesmo bairro/grid do alvo (é o recorte que o cache já aplicou); os demais no 2.
  // ORDEM POR PROXIMIDADE + IDADE (pedido do dono, 07/08): "sempre deve trazer, tanto no índice
  // quanto no relatório mercadológico, as amostras que tiveram maior peso na precificação e mais
  // próximas do endereço solicitado". Antes a ordem era SÓ por `data_ref` — então o Nível 1
  // (as 12 primeiras) era simplesmente "as 12 mais recentes do bairro", e um anúncio do PRÓPRIO
  // condomínio do imóvel podia cair no Nível 2 ou ficar de fora, enquanto um de outra rua
  // aparecia como comparável principal.
  // Mesma régua do Índice (api/indice-consulta.js): condomínio > endereço > grid > bairro; e,
  // dentro do mesmo nível, o anúncio mais NOVO — que é o que pesa mais na precificação, porque a
  // composição por quadrimestre projeta o valor a partir dos mais recentes.
  const alvoCondB = String(imDb?.nomecondominio || imDb?.condominio || '').trim().toLowerCase();
  const alvoBairroB = String(imDb?.bairro || '').trim().toLowerCase();
  const alvoGridB = String(cacheReg?.grid || '').trim();
  const rankProx = (a) => {
    const cond = String(a.condominio || '').trim().toLowerCase();
    const end = String(a.endereco || '').trim().toLowerCase();
    if (alvoCondB && cond && (cond.includes(alvoCondB) || alvoCondB.includes(cond))) return 0;
    if (alvoCondB && end && end.includes(alvoCondB)) return 1;
    if (alvoGridB && String(a.geo_grid || '') === alvoGridB) return 2;
    if (alvoBairroB && String(a.bairro_norm || '').toLowerCase() === alvoBairroB) return 3;
    return 4;
  };
  const ord = arr.slice().sort((a, b) => rankProx(a) - rankProx(b)
    || String(b.data_ref || '').localeCompare(String(a.data_ref || '')));
  const vendas = ord.map(item);
  const m2s = vendas.map(v => v.valorM2).filter(v => v > 0).sort((a, b) => a - b);
  if (m2s.length < MODO_BASE_MIN) return null;
  const med = m2s.length % 2 ? m2s[(m2s.length - 1) / 2] : Math.round((m2s[m2s.length / 2 - 1] + m2s[m2s.length / 2]) / 2);
  const nv1 = vendas.slice(0, 12);
  const nv2 = vendas.slice(12, 40);
  const locs = (await locacoesDaBase(imDb, segmento, cacheReg.nivel)).map(a => ({
    bairro: a.bairro_norm || '', descricao: [a.condominio, a.endereco].filter(Boolean).join(' — ').slice(0, 160) || 'locação da base BidPro',
    valorMensal: Math.round(Number(a.valor_total)), m2: Math.round(Number(a.area_m2)), distanciaKm: 0,
    fonte: a.fonte || 'base BidPro', url: a.url || '', data: mesRef(a), daBase: true,
  }));
  // MEDIANA (não média) do aluguel, mesma régua da busca; com menos de 3, fica sem número —
  // "não localizamos" é melhor que um aluguel sustentado por uma amostra só (regra do dono).
  const alugs = locs.map(l => l.valorMensal).filter(v => v > 0).sort((a, b) => a - b);
  const aluguelMedio = alugs.length >= 3 ? (alugs.length % 2 ? alugs[(alugs.length - 1) / 2] : Math.round((alugs[alugs.length / 2 - 1] + alugs[alugs.length / 2]) / 2)) : 0;
  const agreg = (vs) => {
    const xs = vs.map(v => v.valorM2).filter(v => v > 0).sort((a, b) => a - b);
    if (!xs.length) return { precoMedioM2: 0, precoMinM2: 0, precoMaxM2: 0 };
    const m = xs.length % 2 ? xs[(xs.length - 1) / 2] : Math.round((xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2);
    return { precoMedioM2: m, precoMinM2: xs[0], precoMaxM2: xs[xs.length - 1] };
  };
  return {
    nivel1: { descricao: `Base própria BidPro — ${nv1.length} comparáveis reais já capturados no nível ${cacheReg.nivel}`, vendas: nv1, locacoes: locs.slice(0, 12), ...agreg(nv1), aluguelMedio, totalAmostras: nv1.length + Math.min(locs.length, 12), disponiveis: true },
    nivel2: { descricao: `Base própria BidPro — demais comparáveis da praça`, vendas: nv2, locacoes: locs.slice(12), ...agreg(nv2), aluguelMedio: 0, totalAmostras: nv2.length + Math.max(0, locs.length - 12) },
    consolidado: { precoMedioM2: med, aluguelMedio, yieldBruto: 0, yieldLiquido: 0, valorEstimadoImovel: 0, unidadeValor: segmento === 'terreno' ? 'm2_terreno' : 'm2_privativo', areaConsiderada: 0, baseCalculo: '', padraoImovel: '' },
    precoMedioM2: med,
    fonteEstimativa: 'base_propria',
    __modoBase: { nivel: cacheReg.nivel, n: arr.length, mediana: med },
    comentario: `Os comparáveis deste relatório vêm da BASE PRÓPRIA BidPro: ${arr.length} anúncios reais do mesmo tipo já capturados nesta praça (nível ${cacheReg.nivel}), todos com fonte e data. Não houve nova pesquisa na web porque a base já cobre a região com densidade e no período recente. A mediana de ${Math.round(med).toLocaleString('pt-BR')} R$/m² é o que sustenta o valor estimado.`,
  };
}

// Valorização por ano (mediana de R$/m² de VENDA) da microrregião — vai no relatório
// como MAIS UMA referência (curva no tempo), independente do FipeZAP.
async function lerValorizacao(imDb, segmento = 'apartamento') {
  try {
    if (!imDb?.cidade_norm || !imDb?.estado) return null;
    const r = await sb('rpc/indice_valorizacao_anual', { method: 'POST', body: JSON.stringify({
      p_cidade_norm: imDb.cidade_norm, p_uf: imDb.estado, p_tipo: segmento, p_especie: 'venda', p_anos: 6 }) });
    if (!r.ok) return null;
    const v = await r.json().catch(() => null);
    return (v && Array.isArray(v.serie) && v.serie.length >= 2) ? v : null;
  } catch { return null; }
}

// COMPOSIÇÃO TEMPORAL da região p/ o mercadológico (mesma matemática do Índice): períodos de
// 4 meses, quantitativo e valor RECENTE quando há amostra nova; senão PROJETA os anúncios
// antigos p/ hoje pela curva da própria região. Base = indice_amostra (venda, sem leilão).
async function lerComposicaoRegiao(imDb, segmento = 'apartamento') {
  try {
    if (!imDb?.cidade_norm || !imDb?.estado) return null;
    const uf = String(imDb.estado).toUpperCase();
    const filtro = `cidade_norm=eq.${encodeURIComponent(imDb.cidade_norm)}&uf=eq.${uf}&tipo=eq.${encodeURIComponent(segmento)}&especie=eq.venda&${faixaVendaQ(segmento)}`;
    const r = await sb(`indice_amostra_valida?${filtro}&select=valor_m2,data_ref,fonte&order=data_ref.desc&limit=600`);
    if (!r.ok) return null;
    const j = await r.json().catch(() => []);
    const rows = (Array.isArray(j) ? j : []).filter(a => Number(a.valor_m2) > 0 && !ehFonteLeilao(a));
    if (rows.length < 4) return null; // sem base suficiente na região
    // Curva por ano (mediana R$/m² de venda) para a taxa de projeção.
    const porAno = {};
    for (const a of rows) { const y = String(a.data_ref || '').slice(0, 4); if (/^\d{4}$/.test(y)) (porAno[y] ||= []).push(Number(a.valor_m2)); }
    const med = (arr) => { const s = arr.slice().sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
    const amostrasAno = Object.keys(porAno).sort().map(y => ({ ano: Number(y), n: porAno[y].length, m2: med(porAno[y]) })).filter(p => p.n >= 2 && p.m2 > 0);
    // BANDA CENTRAL (p25–p75) — MESMA contramedida do Índice (indice-consulta.js). Sem ela o
    // mercadológico usava a mediana CRUA e a composição por período "virava" com a bimodalidade
    // popular×alto (ex.: Barueri set–dez/2025 = R$3.990). A banda estabiliza a série no tempo.
    const m2Ord = rows.map(a => Number(a.valor_m2)).filter(v => v > 0).sort((x, y) => x - y);
    const pctl = (arr, p) => (arr.length ? arr[Math.min(arr.length - 1, Math.floor(p * arr.length))] : null);
    const bandaCentral = m2Ord.length >= 6 ? { lo: pctl(m2Ord, 0.25), hi: pctl(m2Ord, 0.75) } : null;
    return composicaoTemporal(rows, amostrasAno, Date.now(), bandaCentral);
  } catch { return null; }
}

// CLASSIFICAÇÃO DE INTENÇÃO — o mesmo objetivo dos filtros da busca (revenda/locação/temporada),
// agora DENTRO do relatório: diz para QUÊ o imóvel é bom (um, vários ou os três) e POR QUÊ.
// Alimenta a defesa do parecer e o aprendizado. Critérios ancorados nos dados que já temos.
function classificarIntencao({ baseTipo, desconto, yieldBruto, cidadeNorm, turismoSazonal }) {
  const residencial = baseTipo === 'residencial';
  const liquido = baseTipo === 'residencial' || baseTipo === 'comercial';
  const cls = { revenda: false, locacao: false, temporada: false, motivos: {} };
  if (liquido && Number(desconto) >= 30) {
    cls.revenda = true;
    cls.motivos.revenda = `Desconto de ${Math.round(desconto)}% frente à avaliação: margem de revenda (flip) saudável e boa liquidez do tipo.`;
  }
  // LOCAÇÃO: piso de yield elevado para 1% AO MÊS (= 12% a.a. bruto) — decisão do dono.
  // yieldBruto aqui é ANUAL (aluguel×12/valor×100); 12% a.a. ≈ 1% do valor por mês.
  const y = Number(yieldBruto) || 0;
  if (residencial && y >= 12) {
    cls.locacao = true;
    cls.motivos.locacao = `Yield bruto de locação ~${y.toFixed(1)}% a.a. (~${(y / 12).toFixed(2)}% ao mês): renda de aluguel atrativa (piso de 1% ao mês).`;
  }
  // TEMPORADA: destino turístico/SAZONAL — não só litoral. Duas fontes (decisão do dono
  // "veja nas classificações das buscas mercadológicas"): (1) lista curada `_temporada.js`
  // (praia, termas, serra/inverno, histórica, parques); (2) o sinal turístico que a IA leu da
  // região na busca (perfilRegiao.turismoSazonal) — pega destinos fora da lista, com o TIPO.
  const ts = turismoSazonal && (turismoSazonal.e === true || turismoSazonal.e === 'sim') ? turismoSazonal : null;
  if (residencial && (ehCidadeTemporada(cidadeNorm) || ts)) {
    cls.temporada = true;
    const TIPO_LABEL = { praia: 'litoral/praia', historica: 'cidade histórica', serra_inverno: 'serra / inverno', termas_aguas: 'termas / águas', parques_natureza: 'parques / natureza', campo_verao: 'campo / veraneio', religioso: 'turismo religioso' };
    cls.motivos.temporada = motivoTemporada(cidadeNorm)
      || (ts ? `Destino turístico e sazonal${ts.tipo ? ` (${TIPO_LABEL[ts.tipo] || ts.tipo})` : ''}: ${ts.motivo || 'potencial de aluguel por temporada (curta duração)'}.`
            : 'Cidade de destino turístico: potencial de aluguel por temporada (curta duração).');
  }
  cls.algum = cls.revenda || cls.locacao || cls.temporada;
  return cls;
}

// Anti-SSRF simples: as URLs vêm do banco (leiloeiro/anexos) — bloqueia destinos internos/
// metadados; libera o resto. Evita que um anexo com host interno vire uma requisição indevida.
function hostExterno(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.internal') || h.endsWith('.local')) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (h === '::1' || h === 'metadata.google.internal') return false;
    return true;
  } catch { return false; }
}
// EDITAL/MATRÍCULA em PDF: extração FOCADA via IA (só avaliação + lance mínimo) — barata e curta,
// disparada apenas quando o valor falta E o documento é PDF (o fetch grátis não dá pra regex).
async function extrairValoresPdf(base64, deadline) {
  const budget = deadline - Date.now();
  if (budget < 12000) return null; // sem tempo suficiente p/ a IA ler o PDF
  const data = await anthropic({
    model: MODEL, max_tokens: 1300, // 17/12: 500 não comportava os campos técnicos, e JSON cortado perderia a leitura toda
    system: 'Você lê documentos de leilão de imóvel. Responda SOMENTE JSON válido, sem markdown.',
    messages: [{ role: 'user', content: [
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: base64 }, title: 'documento do lote' },
      // 20/09, pedido do dono: "todos os anexos podem informar dívida a assumir, forma de
      // pagamento, descritivo do imóvel" — mesma leitura de PDF já feita para avaliação/lance
      // ganha 3 campos extras SEM custo de chamada nova (é o mesmo documento, a mesma IA já
      // com ele na tela). Cada campo é uma frase, não estrutura — o texto entra no parecer
      // como CITAÇÃO do documento, não como número calculado.
      { type: 'text', text: 'Extraia do documento (edital/matrícula/laudo de avaliação): {"avaliacao": number, "lanceMinimo": number, "debitos": string, "condicaoImovel": string, "formaPagamento": string, "enderecoImovel": string, "municipioImovel": string, "areaConstruidaM2": number, "trechoArea": string, "tecnico": {"anoConstrucao": number, "idadeAnos": number, "dataAvaliacao": string, "dataVistoria": string, "vistoria": string, "conservacao": string, "problemas": [string], "padrao": string, "temFotos": boolean}}. avaliacao = valor de AVALIAÇÃO do imóvel (auto/laudo de avaliação) em reais; lanceMinimo = menor lance admitido (1º leilão/praça) em reais — SÓ números (sem "R$", sem pontos de milhar), 0 se não constar. debitos = resumo em UMA frase de dívidas/ônus/encargos que o arrematante assume conforme o documento (IPTU atrasado, condomínio em aberto, hipoteca, penhora etc.) — "" se não mencionar. condicaoImovel = resumo em UMA frase do estado físico/ocupação do imóvel conforme o documento (ex.: "em ruínas", "ocupado", "desocupado", "reformado", "pronto para morar") — "" se não constar. formaPagamento = resumo em UMA frase das formas de pagamento aceitas (à vista, financiado, parcelado, sinal + saldo) — "" se não constar. enderecoImovel = o ENDEREÇO/DESCRIÇÃO DA LOCALIZAÇÃO do IMÓVEL em si (rua, número, bairro, loteamento/condomínio), exatamente como o documento descreve ONDE o imóvel está — NUNCA o endereço de uma das partes, do perito, do procurador ou do cartório — "" se não constar. municipioImovel = o MUNICÍPIO/cidade onde o IMÓVEL está localizado conforme o documento (não a comarca do processo, se forem diferentes) — "" se não constar. areaConstruidaM2 = área CONSTRUÍDA/edificada (casa) ou PRIVATIVA/útil (apartamento, sala) DESTE imóvel declarada no documento — nunca a do terreno, nunca estimada, 0 se não constar; trechoArea = cópia LITERAL do trecho que declara essa área, até 200 caracteres. tecnico = só o que o documento AFIRMA sobre a construção: anoConstrucao (0 se não constar); idadeAnos = idade real ou aparente em anos (0 se não constar); dataAvaliacao = data em que o laudo/auto de avaliação foi feito e dataVistoria = data da vistoria, em AAAA-MM-DD ("" se não constar; nunca a data de protocolo ou de juntada); vistoria = "interna" se o avaliador entrou no imóvel, "parcial" se viu só parte do interior, "externa" se só viu por fora, "" se o documento não diz; conservacao = cópia LITERAL do trecho que descreve o estado de conservação, até 200 caracteres; problemas = cópias LITERAIS curtas de trechos que relatam NESTE imóvel infiltração, rachadura, trinca, dano estrutural, telhado, elétrica ou hidráulica comprometida, ou obra inacabada ([] se não houver; ignore tabela ou texto genérico de critério); padrao = padrão construtivo citado; temFotos = true se o documento traz fotos do imóvel. NUNCA invente nenhum campo.' },
    ] }],
  }, false, { retries: 0, timeoutMs: Math.min(30000, budget - 3000), noFallback: true });
  return parseJSON(extractText(data));
}

// LAUDO DE AVALIAÇÃO — LEITURA SEMPRE, NÃO SÓ QUANDO FALTA VALOR (20/09, achado do dono com
// caso real: Vila Mariana/SP, card com R$ 680.000 de avaliação, nunca conferido contra o
// laudo anexado ao lote). `garantirValores` acima só abre documento quando o CARD não tem
// avaliação/lance — nunca CONFRONTA um valor já presente com o que o laudo, a fonte mais
// autoritativa para esse campo específico, realmente diz. Esta função roda SEMPRE que existe
// um anexo tipo "laudo" (independente do card já ter valor), e também aproveita a MESMA
// leitura para trazer débitos/condição/forma de pagamento — pedido explícito do dono: "todos
// os anexos podem informar dívida a assumir, responsabilidades, forma de pagamento ou
// descritivo do imóvel". Best-effort: nunca bloqueia o relatório.
//
// FALLBACK PRO ANEXO QUE SOBROU (20/09, mesma sessão): quando o lote NÃO tem matrícula nem
// edital (as duas fontes mais completas), qualquer outro documento anexado é o que resta — e
// o dono foi explícito: "a não leitura de documentação pode gerar impactos". Sem matrícula/
// edital, lê o primeiro anexo de qualquer tipo (proposta, "outro", etc.), não só "laudo" — é
// a mesma leitura, só sem exigir que o rótulo bata com /laudo/i.
//
// `coleta` (17/12, análise técnica) sai preenchida mesmo quando a função devolve null: { existe, lido, tecnico } separa
// "não há laudo" de "há laudo e a leitura falhou". A IA é a MESMA chamada de antes; o regex só entra quando ela não leu.
const LIMITE_PDF_IA = 6_500_000; // mesmo teto das demais leituras de PDF por IA deste arquivo
// PDF grande demais para a IA: devolve as PRIMEIRAS páginas que cabem no teto (o laudo traz vistoria, idade e conservação no
// começo; o fim costuma ser foto, ART e anexos). null quando nem 3 páginas cabem ou o PDF não abre — o motivo vai ao log.
async function pdfAteLimite(buf, limite) {
  try {
    const { PDFDocument } = await import('pdf-lib');
    const orig = await PDFDocument.load(buf, { ignoreEncryption: true });
    const total = orig.getPageCount();
    for (let n = Math.min(total - 1, Math.floor(total * (limite / buf.length))); n >= 3; n = Math.floor(n * 0.8)) {
      const novo = await PDFDocument.create();
      (await novo.copyPages(orig, [...Array(n).keys()])).forEach((p) => novo.addPage(p));
      const out = Buffer.from(await novo.save());
      if (out.length <= limite) return { buf: out, paginas: n, total };
    }
    console.warn('[laudo-avaliacao] nem 3 páginas cabem no teto da IA', { bytes: buf.length, total });
  } catch (e) { console.warn('[laudo-avaliacao] PDF não pôde ser reduzido:', e?.message || e); }
  return null;
}
async function tecnicoDoPdfPorTexto(buf) {
  try {
    const PDFParse = await carregarPDFParse();
    const parser = new PDFParse({ data: new Uint8Array(buf) });
    try { return extrairTecnicoTexto((await parser.getText())?.text || '', 'laudo'); }
    finally { await parser.destroy().catch((e) => console.warn('[analise-tecnica] parser não liberado:', e?.message || e)); }
  } catch (e) { console.warn('[analise-tecnica] texto do laudo não lido:', e?.message || e); return null; }
}
async function lerLaudoAvaliacao(imovelId, deadline, coleta = {}) {
  // Log INCONDICIONAL a cada saída (mesmo princípio de [endereco-busca]/[metragem-doc]):
  // sem isto, "não tinha documento", "leitura falhou" e "documento sem nada a acrescentar" são
  // indistinguíveis de fora — e essa distinção é o que valida se a função funciona de verdade.
  const sai = (motivo, extra) => { console.log('[laudo-avaliacao]', JSON.stringify({ imovel: String(imovelId), motivo, ...extra })); return null; };
  if (Date.now() > deadline - 12000) return sai('sem_orcamento');
  let im = null;
  try {
    const rows = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=fonte,anexos,valor_avaliacao,valor_minimo,numero_matricula,link_matricula,link_edital,descricao&limit=1`)).json();
    im = Array.isArray(rows) ? rows[0] : null;
  } catch { return sai('erro_leitura_imovel'); } // padrao-ok: `sai()` já registra o motivo via console.log — ver comentário da função
  if (!im || !Array.isArray(im.anexos)) return sai('sem_anexos');
  const semMatriculaNemEdital = !im.numero_matricula && !im.link_matricula && !im.link_edital;
  // A SOBRA SEM RÓTULO (20/09, achado real: lote do Marcos — TEM matrícula e edital, os dois
  // ligados a 2 dos 3 anexos, mas todos os 3 vêm do scraper com `tipo: 'anexo'` genérico. O
  // terceiro (nem matrícula nem edital pelo link) nunca era aberto por ninguém — e é
  // frequentemente o laudo do perito. Diferente do fallback de cima (sem matrícula/edital
  // NENHUM), aqui os dois JÁ EXISTEM; só falta abrir o que sobrou. Só entra quando sobra
  // EXATAMENTE UM candidato — com 2+ sobras a escolha seria arbitrária (qual delas é o laudo?)
  // e abrir o documento errado custa uma leitura de IA à toa.
  const sobra = () => {
    const s = im.anexos.filter(a => a?.url && a.url !== im.link_matricula && a.url !== im.link_edital && a?.tipo !== 'matricula' && a?.tipo !== 'edital');
    return s.length === 1 ? s[0] : null;
  };
  // VÁRIOS LAUDOS (17/12, Praia Grande ce64bdab): o leiloeiro anexou o mesmo laudo escaneado duas vezes, 9 MB e 6 MB. Só o
  // primeiro era tentado, passava do teto da IA e a análise técnica saía sem nada. Agora tenta os laudos em ordem.
  const laudosRotulados = im.anexos.filter(a => a?.url && (a?.tipo === 'laudo' || /laudo/i.test(String(a?.nome || '')))).slice(0, 3);
  const laudo = laudosRotulados[0]
    || (semMatriculaNemEdital ? im.anexos.find(a => a?.tipo !== 'matricula' && a?.tipo !== 'edital' && a?.url) : sobra());
  if (!laudo?.url) return sai('sem_anexo_util', { totalAnexos: im.anexos.length, semMatriculaNemEdital });
  const candidatosLaudo = laudosRotulados.length ? laudosRotulados : [laudo];
  // Rótulo HONESTO pro texto do parecer/anomalia: só chama de "laudo de avaliação" quando for
  // mesmo um (tipo/nome batem) — o fallback pode ser "proposta"/"outro"/anexo sem tipo, e
  // chamar isso de laudo seria a MESMA forma nº10 que este código existe pra evitar em outros
  // campos (medir uma coisa, reportar com o nome de outra).
  const ehLaudo = laudo?.tipo === 'laudo' || /laudo/i.test(String(laudo?.nome || ''));
  const nomeDoc = ehLaudo ? 'laudo de avaliação' : `documento anexado ao lote${laudo?.nome ? ` ("${laudo.nome}")` : ''}`;

  coleta.existe = ehLaudo;
  const guardarTecnico = async (tecnico) => {
    if (!tecnico) return;
    coleta.tecnico = { ...tecnico, nomeDoc: ehLaudo ? 'laudo de avaliação' : 'documento anexado ao lote' };
    await publicarDocFatos(imovelId, { tecnico: { laudo: coleta.tecnico } });
  };
  const tecnicoSemIA = async (b) => { const tec = await tecnicoDoPdfPorTexto(b); coleta.lido = !!tec; await guardarTecnico(tec); };

  // Baixa os candidatos até achar um PDF que caiba na IA. Nenhum coube: o primeiro PDF vai com as primeiras páginas que cabem
  // (`pdfAteLimite`) — antes ia só o texto, e laudo escaneado não tem texto. Cada desistência fica no log com o motivo.
  let base64 = null, bufLaudo = null, grande = null, paginasLidas = null;
  const tentativas = [];
  for (const cand of candidatosLaudo) {
    if (Date.now() > deadline - 12000) { tentativas.push({ url: cand.url, motivo: 'sem_orcamento' }); break; }
    try {
      const r = await fetch(cand.url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) { tentativas.push({ url: cand.url, motivo: `http_${r.status}` }); continue; }
      const buf = Buffer.from(await r.arrayBuffer().catch(() => new ArrayBuffer(0)));
      if (!(buf.length > 0 && buf.slice(0, 5).toString('latin1') === '%PDF-')) { tentativas.push({ url: cand.url, motivo: 'nao_e_pdf', bytes: buf.length }); continue; }
      if (buf.length <= LIMITE_PDF_IA) { bufLaudo = buf; base64 = buf.toString('base64'); break; }
      tentativas.push({ url: cand.url, motivo: 'grande_demais', bytes: buf.length });
      if (!grande) grande = buf;
    } catch (e) { tentativas.push({ url: cand.url, motivo: 'erro_fetch', erro: String(e?.message || e).slice(0, 120) }); }
  }
  if (!base64 && grande) {
    bufLaudo = grande;
    const menor = await pdfAteLimite(grande, LIMITE_PDF_IA);
    if (menor) { base64 = menor.buf.toString('base64'); paginasLidas = `${menor.paginas} de ${menor.total}`; }
    else { await tecnicoSemIA(grande); return sai('grande_demais', { tentativas }); }
  }
  if (!base64) return sai('nenhum_laudo_legivel', { tentativas });
  if (tentativas.length || paginasLidas) console.log('[laudo-avaliacao]', JSON.stringify({ imovel: String(imovelId), motivo: 'escolhido', paginasLidas, tentativas }));

  let ext = null;
  try { ext = await extrairValoresPdf(base64, deadline); } catch (e) { await tecnicoSemIA(bufLaudo); return sai('erro_ia', { erro: String(e?.message || e).slice(0, 160) }); }
  if (!ext) { await tecnicoSemIA(bufLaudo); return sai('ia_sem_resposta'); }
  coleta.lido = true;
  await guardarTecnico(normalizarTecnicoIA(ext.tecnico));

  const avalLaudo = Number(ext.avaliacao) || 0;
  const avalCard = Number(im.valor_avaliacao) || 0;
  const vmin = Number(im.valor_minimo) || 0;
  // Só corrige o card quando o laudo tem número plausível E (o card não tinha nenhum, ou
  // diverge de verdade — >15%). Abaixo desse teto é a MESMA leitura vista de fontes
  // diferentes (arredondamento), não uma correção — mesmo critério de tolerância que o resto
  // desta base usa antes de sobrescrever um valor (ver `avaliacao_incoerente` acima).
  const faltava = avalLaudo >= 1000 && avalCard <= 0;
  const divergiu = avalLaudo >= 1000 && avalCard > 0 && Math.abs(avalLaudo - avalCard) / avalCard > 0.15;
  // LAUDO VELHO OU DE UM BEM SÓ (28/09, Embu-Guaçu): o PDF anexado era o laudo de 2005 do 1º dos
  // dois terrenos (R$ 11.700); o card tinha a avaliação ATUALIZADA do lote inteiro (R$ 66.650,75,
  // escrita na descrição). A "correção" trocou o certo pelo velho — e deixou o lance mínimo
  // (R$ 33.325) em 285% da avaliação, o que praça nenhuma aceita. Duas provas de que o laudo não
  // é o valor vigente: ele fica ABAIXO do mínimo, ou a descrição traz avaliação atualizada maior.
  const atualizadaTexto = avaliacaoAtualizadaDoTexto(im.descricao || '') || 0;
  const laudoVencido = avalLaudo > 0 && ((vmin > 0 && avalLaudo < vmin) || (atualizadaTexto > avalLaudo * 1.15));
  if (divergiu && laudoVencido) {
    try {
      await registrarAnomalia('laudo_desatualizado', im.fonte, imovelId, 'valor_avaliacao',
        `${nomeDoc} anexado (${laudo.url}) diz R$${Math.round(avalLaudo)}, card R$${Math.round(avalCard)}, mínimo R$${Math.round(vmin)}${atualizadaTexto ? `, descrição traz atualizada R$${Math.round(atualizadaTexto)}` : ''}. MANTIDO o card — o documento é anterior ou cobre só parte do lote.`);
    } catch { /* best-effort */ }
  }
  if (faltava || (divergiu && !laudoVencido)) {
    const patch = { valor_avaliacao: avalLaudo };
    if (vmin > 0 && avalLaudo >= vmin) {
      patch.desconto_percentual = Math.round((1 - vmin / avalLaudo) * 100);
      patch.viavel = (1 - vmin / avalLaudo) >= 0.3;
      patch.score_viabilidade = Math.min(100, Math.round((1 - vmin / avalLaudo) * 150));
    }
    // Achado do QA de 21/09: o PATCH não conferia `.ok` — um 400/409/500 (ex.: coluna
    // renomeada) seguia SEM erro visível e a anomalia era gravada dizendo "corrigido para esse
    // valor" mesmo que o catálogo não tivesse mudado. Todo relatório futuro deste imóvel
    // herdaria o valor errado, com o log dizendo que já estava certo.
    let patchOk = false;
    try {
      const rPatch = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) });
      patchOk = rPatch.ok;
      if (!rPatch.ok) console.error(`[laudo-avaliacao] PATCH do catálogo falhou (imóvel ${imovelId}): HTTP ${rPatch.status}`);
    } catch (e) { console.error(`[laudo-avaliacao] PATCH do catálogo lançou (imóvel ${imovelId}):`, e?.message || e); }
    if (patchOk) {
      try {
        await registrarAnomalia('avaliacao_diverge_laudo', im.fonte, imovelId, 'valor_avaliacao', faltava
          ? `Card sem avaliação; o ${nomeDoc} anexado (${laudo.url}) diz R$${Math.round(avalLaudo)}. Preenchido a partir dele.`
          : `Card mostrava R$${Math.round(avalCard)}; o ${nomeDoc} anexado (${laudo.url}) diz R$${Math.round(avalLaudo)} (${Math.round((avalLaudo - avalCard) / avalCard * 100)}%). Corrigido para esse valor — é a fonte mais autoritativa disponível para este campo.`);
      } catch { /* best-effort */ }
    }
  }

  // Log INCONDICIONAL (mesmo princípio de [endereco-busca]/[metragem-doc] acima): sem isto,
  // "o laudo não tinha nada a acrescentar" e "a leitura falhou antes de chegar aqui" são
  // indistinguíveis de fora — e essa distinção é exatamente o que valida se a função funciona.
  console.log('[laudo-avaliacao]', JSON.stringify({
    imovel: String(imovelId), url: laudo.url, ehLaudo, nomeDoc, avalCard: avalCard || null, avalLaudo: avalLaudo || null,
    faltava, divergiu, debitos: !!ext.debitos, condicaoImovel: !!ext.condicaoImovel, formaPagamento: !!ext.formaPagamento,
    enderecoLaudo: !!ext.enderecoImovel, municipioLaudo: ext.municipioImovel || null,
  }));

  return {
    avaliacaoLaudo: avalLaudo || null,
    avaliacaoUsada: (faltava || divergiu) ? avalLaudo : (avalCard || avalLaudo || null),
    debitos: String(ext.debitos || '').trim() || null,
    condicaoImovel: String(ext.condicaoImovel || '').trim() || null,
    formaPagamento: String(ext.formaPagamento || '').trim() || null,
    // ENDEREÇO/MUNICÍPIO conforme o documento (20/09, pedido do dono — caso do Marcos: o
    // laudo do perito pode descrever um imóvel numa localidade DIFERENTE da matrícula/card,
    // por erro de averbação ou erro do próprio perito. Mesma leitura de PDF já feita acima,
    // sem chamada extra. Quem decide o que fazer com a divergência é o bloco "ENDEREÇO RICO
    // PARA A BUSCA" mais abaixo, que também tem a leitura da matrícula para comparar.
    enderecoLaudo: String(ext.enderecoImovel || '').trim() || null,
    municipioLaudo: String(ext.municipioImovel || '').trim() || null,
    // ÁREA CONSTRUÍDA DO LAUDO (23/12): o laudo era lido e a metragem dele, ignorada. Só vale com o trecho que a prova.
    areaLaudo: ehLaudo ? areaComProva(ext.areaConstruidaM2, ext.trechoArea) : 0,
    nomeDoc,
    url: laudo.url,
  };
}

// Confirmação SOB DEMANDA de VALORES consultando o EDITAL (só quando um relatório é pedido —
// sem varredura em massa). Cobre dois casos:
//  - AVALIAÇÃO ausente (ex.: GrupoLance/LJUD judicial — só vem no edital/laudo, não no card);
//  - LANCE MÍNIMO ausente/sentinela (ex.: o scraper anulou um 999999999 — regra do dono:
//    "se vier valor assim, acessar o edital pra confirmar o valor da venda").
// ASSERTIVIDADE: consulta VÁRIAS fontes (edital, matrícula, anexos, página do lote), não só o
// card — HTML por regex; PDF por IA focada. Fetch DIRETO (grátis); o Bright Data (pago) fica para
// o relatório documental. Corrige no banco (com desconto/score) e o que não confirmar vira anomalia.
async function garantirValores(imovelId, deadline) {
  let im = null;
  try {
    const rows = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=fonte,url_lote,link_edital,link_matricula,anexos,valor_avaliacao,valor_minimo&limit=1`)).json();
    im = Array.isArray(rows) ? rows[0] : null;
  } catch { return; }
  if (!im) return;
  const SENT = new Set([999999999, 99999999, 9999999999, 111111111, 123456789]);
  const limpo = (v) => { const n = Number(v) || 0; return SENT.has(n) ? 0 : n; };
  let aval = limpo(im.valor_avaliacao);
  let vmin = limpo(im.valor_minimo);
  const faltaAval = aval <= 0, faltaMin = vmin <= 0;
  if (!faltaAval && !faltaMin) return; // nada a confirmar
  const jaTem = () => (!faltaAval || aval > 0) && (!faltaMin || vmin > 0);

  // Fontes candidatas, do documento mais provável (edital/matrícula/anexos = onde a avaliação
  // realmente consta) para o menos (página do lote, em geral SPA sem o valor). Dedup + externas.
  const anexosUrls = Array.isArray(im.anexos) ? im.anexos.map(a => a?.url).filter(Boolean) : [];
  const candidatos = [...new Set([im.link_edital, im.link_matricula, ...anexosUrls, im.url_lote])]
    .filter(u => u && /^https?:\/\//.test(u) && hostExterno(u));
  // Prioriza DOCUMENTOS (PDF / endpoint de edital) sobre PÁGINAS de lote: a página costuma ser
  // SPA (Grupo Lance/LJUD) — o valor é renderizado por JS e NÃO está no HTML cru do fetch, além
  // de a leitura por IA do PDF exigir ≥12s de orçamento. Tentar o PDF PRIMEIRO garante que ele
  // pegue o tempo (era o bug: o edital-PDF vinha por último e ficava sem orçamento → avaliação
  // "não informada" mesmo com o edital em mãos, ex.: terreno Grupo Lance de Santana de Parnaíba).
  const ehDoc = (u) => /\.pdf(\?|#|$)|\/edital|documentacao/i.test(u) ? 0 : 1;
  candidatos.sort((a, b) => ehDoc(a) - ehDoc(b));

  let usei = im.url_lote || im.link_edital || '';
  for (const url of candidatos) {
    if (jaTem() || Date.now() > deadline) break;
    usei = url;
    let doc = null;
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'pt-BR,pt;q=0.9' }, signal: AbortSignal.timeout(12000) });
      if (!r.ok) continue;
      const ct = r.headers.get('content-type') || '';
      const buf = Buffer.from(await r.arrayBuffer().catch(() => new ArrayBuffer(0)));
      if (!buf.length) continue;
      const ehPdf = /pdf/i.test(ct) || buf.slice(0, 5).toString('latin1') === '%PDF-';
      if (ehPdf) doc = { kind: 'pdf', base64: buf.length <= 6_500_000 ? buf.toString('base64') : null };
      else doc = { kind: 'text', text: buf.toString('utf8').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ') };
    } catch { continue; } // fonte inacessível → tenta a próxima
    if (doc.kind === 'text' && doc.text) {
      const txt = doc.text;
      const maior = (re) => { let best = 0; for (const m of txt.matchAll(re)) { const v = parseFloat(m[1].replace(/\./g, '').replace(',', '.')) || 0; if (v > best) best = v; } return best; };
      if (faltaAval && aval <= 0) { const a = maior(/avalia[çc][aã]o[^R]{0,40}R\$\s*([\d.]+,\d{2})/gi); if (a >= 1000) aval = a; }
      if (faltaMin && vmin <= 0) { const mn = maior(/(?:lance\s*m[íi]nimo|valor\s*m[íi]nimo|lance\s*inicial|1[ºoª°]?\s*(?:leil[aã]o|pra[çc]a)|2[ºoª°]?\s*(?:leil[aã]o|pra[çc]a))[^R]{0,40}R\$\s*([\d.]+,\d{2})/gi); if (mn >= 1000) vmin = mn; }
    } else if (doc.kind === 'pdf' && doc.base64 && Date.now() < deadline) {
      try {
        const ext = await extrairValoresPdf(doc.base64, deadline);
        if (faltaAval && aval <= 0 && Number(ext?.avaliacao) >= 1000) aval = Number(ext.avaliacao);
        if (faltaMin && vmin <= 0 && Number(ext?.lanceMinimo) >= 1000) vmin = Number(ext.lanceMinimo);
      } catch { /* IA falhou nesta fonte → tenta a próxima */ }
    }
  }

  // SANIDADE do valor LIDO do edital: uma avaliação muito acima do lance mínimo (desconto
  // implícito >= 88%) é quase sempre MIS-READ (a IA/regex pegou um total de vários lotes, outra
  // métrica, ou erro) — não pode virar um "94% de desconto" FALSO no card. Descarta e sinaliza.
  // 12/10 (QA): o corte era 90% (aval > 10×) e o relatório usa 88% — a faixa 88–90% era gravada
  // aqui e depois tratada como "avaliação ausente" no relatório ("a confirmar" com edital em mãos).
  if (faltaAval && aval > 0 && vmin > 0 && (1 - vmin / aval) >= 0.88) {
    await registrarAnomalia('avaliacao_incoerente', im.fonte, imovelId, 'valor_avaliacao',
      `Avaliação lida R$${Math.round(aval)} vs lance mínimo R$${Math.round(vmin)} (${(aval / vmin).toFixed(1)}x = desconto ~${Math.round((1 - vmin / aval) * 100)}%) — provável leitura errada do edital. Descartada (mantém sem avaliação).`);
    aval = 0;
  }

  const patch = {};
  if (faltaAval && aval > 0) patch.valor_avaliacao = aval;
  if (faltaMin && vmin > 0) patch.valor_minimo = vmin;
  const par = aval > 0 && vmin > 0 && aval >= vmin; // desconto só faz sentido com avaliação >= mínimo
  if (par && (patch.valor_avaliacao != null || patch.valor_minimo != null)) {
    patch.desconto_percentual = Math.round((1 - vmin / aval) * 100);
    patch.viavel = (1 - vmin / aval) >= 0.3;
    patch.score_viabilidade = Math.min(100, Math.round((1 - vmin / aval) * 150));
  }
  if (Object.keys(patch).length) {
    // Achado do QA de 21/09: mesmo bug do PATCH de lerLaudoAvaliacao — sem checar `.ok`, uma
    // falha de escrita fica invisível e o catálogo (fonte de verdade pra TODO relatório futuro
    // deste imóvel) não recebe o valor confirmado no edital/matrícula.
    try {
      const rPatch = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) });
      if (!rPatch.ok) console.error(`[garantirValores] PATCH do catálogo falhou (imóvel ${imovelId}): HTTP ${rPatch.status}`);
    } catch (e) { console.error(`[garantirValores] PATCH do catálogo lançou (imóvel ${imovelId}):`, e?.message || e); }
  }
  if (aval <= 0) await registrarAnomalia('avaliacao_ausente', im.fonte, imovelId, 'valor_avaliacao', `Avaliação não confirmada no edital/matrícula/anexos (${usei || 'sem url'}).`);
  if (vmin <= 0) await registrarAnomalia('valor_minimo_ausente', im.fonte, imovelId, 'valor_minimo', `Lance mínimo não confirmado no edital/matrícula/anexos (${usei || 'sem url'}).`);
}
// Pesquisa de mercado recente do MESMO imóvel (de qualquer usuário). Reaproveitada
// para não refazer a busca cara a cada pedido — só a data é renovada. O laudo
// (parecer) continua sendo gerado por pedido, pois depende do lance/cenário de cada um.
async function mercadoRecente(imovelId) {
  const desde = new Date(Date.now() - REUSE_DIAS * 24 * 3600 * 1000).toISOString();
  const r = await sb(`analises_mercado?imovel_id=eq.${encodeURIComponent(imovelId)}&status=eq.concluida&updated_at=gte.${desde}&select=result,updated_at&order=updated_at.desc&limit=1`);
  if (!r.ok) return null;
  const [row] = await r.json().catch(() => []);
  return mercadoReutilizavel(row);
}
// Uma linha de analises_mercado serve de cache? Mesma regra para os dois caminhos (o de
// qualquer usuário, acima, e a geração ANTERIOR do próprio usuário, guardada antes do reset).
// NÃO reaproveita pesquisa VAZIA (sem amostras nem preço): reusar um resultado ruim
// propagaria o "mercadológico sem amostras". Nem fora da janela de REUSE_DIAS.
function mercadoReutilizavel(row) {
  const mkt = row?.result?.mercado;
  if (!mkt || !row?.updated_at) return null;
  if (Date.now() - new Date(row.updated_at).getTime() > REUSE_DIAS * 24 * 3600 * 1000) return null;
  // Pesquisa que não trouxe venda com preço não é base: gerar de novo precisa buscar de novo (Carpina, 08/11).
  // O R$/m² dela pode ser só o Índice, que não prova que houve comparável.
  if (mkt.fonteEstimativa === 'indice_bidpro') return null;
  const vendasCache = vendasDe(mkt);
  if (vendasCache.length && !vendasCache.some((v) => Number(v?.valor) > 0 || Number(v?.valorM2) > 0)) return null;
  if (((mkt.vendas?.length || 0) + (mkt.locacoes?.length || 0)) > 0 || mkt.precoMedioM2 > 0) {
    return { mercado: mkt, em: row.updated_at };
  }
  return null;
}

async function anthropic(payload, useSearch, fetchOpts) {
  const headers = { 'x-api-key': CLAUDE_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  // web_search_20260209 (filtragem dinâmica) não pede header beta — o antigo
  // 'web-search-2025-03-05' era do tipo _20250305 e virou ruído aqui.
  const r = await anthropicFetch({ method: 'POST', headers, body: JSON.stringify(payload) }, fetchOpts);
  // FALHA-ALTO: um erro NÃO-retryável do Anthropic (400 modelo/beta inválido, 401 chave, 404,
  // web_search indisponível) NÃO pode virar "mercado vazio" silencioso — o parseJSON do corpo
  // de erro devolvia {} → 0 amostras → relatório inútil "concluído". Loga e PROPAGA a falha
  // para o chamador tratar (re-tentar / cair no Índice BidPro). Era a causa-raiz do relatório vazio.
  if (!r.ok) {
    let corpo = ''; try { corpo = JSON.stringify(await r.clone().json()); } catch { try { corpo = await r.text(); } catch { /* corpo indisponível */ } }
    console.error('[anthropic] HTTP', r.status, String(corpo).slice(0, 600));
    throw new Error(`anthropic_http_${r.status}`);
  }
  const j = await r.json();
  try { _custoMicroReq += custoRespostaClaude(payload?.model, j?.usage); } catch { /* medição nunca quebra a geração */ }
  return j;
}

export function promptMercado({ endereco, tipoImovel, areaM2, cidade, estado, nomeCondominio, bairro, fontesConhecidas, restricoes }) {
  // Bairro e lista de imobiliárias já conhecidas alimentam o bloco FONTES (ordem local→portal).
  // `fontesConhecidas` chega pronta do chamador (RPC `fontes_locais_frescas`); antes ela era
  // COLADA NO FIM do prompt, longe da seção de fontes — a instrução mais específica que temos
  // chegava por último e desgrudada. Agora entra DENTRO do passo 1.
  const bairroTxt = bairro ? ` (bairro ${bairro})` : '';
  const bairroTxt2 = bairro ? `${bairro}, ${cidade}/${estado}` : `${cidade}/${estado}`;
  return `Você é um perito avaliador imobiliário. Realize pesquisa de mercado COMPLETA em DOIS NÍVEIS para o imóvel:
- Tipo: ${tipoImovel}, ${areaM2 ? areaM2 + 'm²' : 'área não informada'}
- Endereço: ${endereco}, ${cidade}/${estado}
${nomeCondominio ? `- Condomínio: ${nomeCondominio}` : ''}
${restricoes ? `- RESTRIÇÃO TERRITORIAL (mapa oficial): ${restricoes}
  Os comparáveis têm que estar SUJEITOS À MESMA RESTRIÇÃO (dentro da mesma área de proteção /
  manancial / unidade de conservação). Anúncio de fora dela superestima o preço, porque não
  carrega as limitações de lote mínimo e ocupação. Sem 3 amostras de dentro, diga isso
  EXPLICITAMENTE e alargue a faixa para baixo.` : ''}

REGRA OBRIGATÓRIA — MESMO TIPO: considere SOMENTE imóveis do MESMO TIPO (${tipoImovel}).
Descarte qualquer amostra de tipo diferente. Compare sempre ${tipoImovel} com ${tipoImovel}.

MÉTODO DE AVALIAÇÃO POR TIPO (DIRECIONE a avaliação pelo tipo "${tipoImovel}" — cada tipo tem
uma BASE DE CÁLCULO e itens próprios; usar a régua errada gera valor irreal):
- Apartamento / unidade em CONDOMÍNIO: preço por m² PRIVATIVO de aptos do mesmo condomínio/edifício e região; ajuste por andar, nº de VAGAS, estado, lazer.
- Casa de rua (urbana): preço por m² CONSTRUÍDO da região/padrão (o terreno padrão já está embutido no comparável de casas); ajuste por padrão construtivo, idade e garagem.
- Imóvel com TERRENO EXCEDENTE (edificação em lote MUITO acima do padrão da quadra): avalie a CONSTRUÇÃO por m² construído E SOME, À PARTE, a ÁREA DE TERRENO EXCEDENTE (o que passa do padrão) por R$/m² de TERRENO. NUNCA multiplique o R$/m² de construção pela área total do lote. Considere potencial de desmembramento/incorporação (zoneamento).
- Terreno / lote urbano: preço por m² de TERRENO (nunca de construção); considere ZONEAMENTO/coeficiente de aproveitamento (potencial construtivo), frente, esquina e topografia.
- Áreas / GLEBAS (grande porte): por m² OU por hectare conforme o porte; considere potencial de PARCELAMENTO/loteamento, infraestrutura e restrições ambientais.
- Comercial (sala, loja, conjunto): preço por m² COMERCIAL na mesma vocação/região; considere ponto/fluxo, vaga e potencial de LOCAÇÃO (cap rate comercial).
- Galpão / INDÚSTRIA / logística: preço por m² de área CONSTRUÍDA do galpão (+ terreno quando relevante), considerando PÉ-DIREITO, docas, piso/carga, ZONEAMENTO industrial, acesso rodoviário e energia; comparáveis de galpões, JAMAIS residenciais.
- Rural (FAZENDA, sítio, chácara): avalie por HECTARE (terra nua) + BENFEITORIAS à parte, considerando aptidão do solo (lavoura/pasto), recursos hídricos, CAR/georreferenciamento, culturas e acesso; comparáveis RURAIS (por ha) da região.
- Vaga de garagem / box: por UNIDADE, com comparáveis de vagas/boxes da região.
- Atípico/especial (posto, hotel, imóvel de uso específico, terreno de marinha): mercado RASO. Busque o tipo específico; sem ao menos 3–4 amostras coerentes, diga EXPLICITAMENTE que a estimativa é apenas INDICATIVA, alargue a faixa (precoMinM2/precoMaxM2) e recomende laudo presencial. NUNCA force média residencial num imóvel atípico/rural.
Se o tipo exigir outra unidade que não o m² de construção (rural por hectare, terreno por m² de lote, vaga por unidade), use essa unidade em precoMedioM2, informe em "consolidado.unidadeValor" e explique a conta em "consolidado.baseCalculo".

REGRA OBRIGATÓRIA — NADA DE LEILÃO NA AMOSTRA: descarte QUALQUER anúncio de leilão, praça,
hasta pública, venda direta bancária/Caixa, alienação fiduciária, extrajudicial/judicial ou
imóvel retomado. Esses preços ficam 30–60% abaixo do mercado e CONTAMINAM a média e o mínimo
(R$/m²). Compare só com o MERCADO LIVRE de venda normal. Outlier muito abaixo dos demais, sem
justificativa, também deve ser descartado como provável leilão disfarçado. O PRÓPRIO imóvel avaliado
republicado em portal (mesmo endereço e unidade) também é leilão: não é amostra. Identificou leilão?
Retire a amostra da lista e não comente isso em "comentario". Em dúvida, mantenha com "ehLeilao": true.

REGRA OBRIGATÓRIA — PADRÃO DO IMÓVEL (comparar SEMELHANTE com SEMELHANTE): identifique o
PADRÃO do imóvel avaliado — popular/econômico, médio, médio-alto, alto padrão ou luxo — a
partir do CONDOMÍNIO/empreendimento${nomeCondominio ? ` "${nomeCondominio}"` : ''}, do endereço,
da área e do acabamento típico da região. Use SOMENTE comparáveis do MESMO padrão: um
condomínio FECHADO / de ALTO PADRÃO NÃO se compara a casas populares de rua (e vice-versa) —
mesmo tipo e mesma cidade, o padrão muda o R$/m² em várias vezes. Se um comparável tiver
R$/m² muito distante do padrão do imóvel (ex.: cerca de metade, ou o dobro), é de OUTRO
padrão: DESCARTE. Em empreendimento de alto padrão com poucos anúncios internos, prefira
comparáveis do MESMO padrão na cidade/região a comparáveis apenas PRÓXIMOS porém de padrão
inferior. Informe o padrão em "consolidado.padraoImovel" e explique-o no "comentario".

OBJETIVO: reunir o MÁXIMO de amostras possível do tipo-alvo (${tipoImovel}). Faça várias buscas
em fontes diferentes e TRAGA TODAS as amostras coerentes que encontrar (não corte a lista para
"resumir": quanto mais comparáveis do MESMO tipo/padrão, melhor a média). Só depois filtre padrão/leilão.

═══ NÍVEL 1 — COMPARATIVOS DIRETOS (mesmo condomínio/endereço) ═══
Busque o máximo de anúncios de venda E locação DENTRO do mesmo condomínio/edifício ou
na mesma rua. Se NÃO encontrar ao menos 5 amostras, EXPANDA o raio para ~250m ao redor
do endereço para complementar (mantendo o mesmo tipo de imóvel). Meta: 8+ vendas e 5+ locações.

═══ NÍVEL 2 — VIZINHANÇA (250m a ~1km) ═══
Busque o máximo de anúncios (mesmo tipo) no bairro e adjacências, até ~1km. Meta: 15+ vendas e 8+ locações.
UM NÍVEL SÓ POR COMPARÁVEL: cada imóvel comparável (mesmo anúncio/endereço/metragem) aparece em UM
nível só — no mais próximo em que se encaixa. Não repita o mesmo imóvel em nível 1 e nível 2 (nem no 3):
repetir infla a contagem e pesa o mesmo preço duas vezes na média. Nível vazio é melhor que repetir.

═══ TETO DE DISTÂNCIA (REGRA DURA — não negocie) ═══
O raio EXISTE para não comparar o imóvel com outra praça. Bairro nobre a 5km tem preço de outro
mercado; usá-lo como comparável INFLA a estimativa e o cliente decide errado.
• NUNCA use amostra a mais de 1km nos níveis 1 e 2.
• Só se, somados os níveis 1 e 2, houver MENOS de 10 amostras VÁLIDAS (com preço E metragem), você pode expandir até 2km — e então,
  OBRIGATORIAMENTE: (a) marque cada amostra assim obtida com "distanciaKm" (ex.: 1.8); (b) dê a ela
  PESO MENOR na média; (c) escreva no "comentario", com todas as letras, que faltaram comparáveis
  próximos e o raio foi ampliado para 2km.
• Mais de 2km: NÃO USE, em nenhuma hipótese. Prefira devolver poucas amostras a devolver amostras
  de outra praça. Se nem a 2km houver 5 vendas, diga isso no "comentario" e alargue
  precoMinM2/precoMaxM2 para refletir a incerteza.
• Preencha "distanciaKm" em TODA amostra sempre que conseguir estimar a distância até o alvo.
• MESMO PRODUTO: lote em condomínio compara com lote em condomínio; não com lote de rua aberta,
  chácara ou área comercial, ainda que a distância seja parecida.

═══ FONTES — A ORDEM IMPORTA (decisão do dono, 13/08) ═══
A busca começa PELAS IMOBILIÁRIAS LOCAIS e só depois soma os grandes portais. Não é preferência
de estilo: quem vende naquela rua é a imobiliária do bairro, e o anúncio dela é o preço praticado
na praça. O portal nacional é COMPLEMENTO — serve para completar a amostra, não para formá-la.
${fontesConhecidas || ''}
PASSO 1 — IMOBILIÁRIAS LOCAIS (primeiro, dentro do ORÇAMENTO DE BUSCA informado no fim).
${fontesConhecidas
  ? 'NÃO gaste busca para descobrir quem atende a praça: a lista acima já é o resultado das análises anteriores. Vá DIRETO aos sites dela e colha os anúncios do tipo-alvo — isto não consome o orçamento de descoberta.'
  : `Gaste a PRIMEIRA busca descobrindo quem atende a praça, com esta string exatamente: "imobiliária ${bairroTxt2}". Se sobrar orçamento e faltar amostra, a próxima é "${tipoImovel || 'apartamento'} à venda ${bairroTxt2}".`}
Inclua as amostras nos níveis 1/2 com "fonte" = NOME da imobiliária. Meta: pelo menos METADE das
amostras vindas daqui — é o anúncio da imobiliária do bairro que reflete o preço praticado na praça.

PASSO 2 — GRANDES PORTAIS (depois, para COMPLEMENTAR o passo 1, com o que sobrar do orçamento).
ZAP, VivaReal, OLX, Quinto Andar, Imovelweb, Loft, 123i, Chaves na Mão, Net Imóveis, sempre na
MESMA localidade dos níveis 1/2. Se o passo 1 já entregou amostra suficiente, o portal serve para
CONFERIR o preço, não para substituí-la. NÃO estoure o orçamento para cumprir a meta do passo 1:
poucas amostras boas valem mais que muitas de outra praça, e o orçamento é limite, não sugestão.

Ao final, liste em "fontesLocais" TODAS as imobiliárias locais que você encontrou (nome + url),
mesmo as que não renderam anúncio do tipo-alvo — nós memorizamos e reusamos nesta praça. Um site
que você abriu e não tinha o tipo-alvo hoje pode tê-lo na próxima análise.

DATA DO ANÚNCIO: para CADA amostra, capture a data no campo "data" (formato "AAAA-MM"; senão "recente").
RECÊNCIA (IMPORTANTE): priorize FORTEMENTE anúncios do ANO CORRENTE e dos últimos ~12 meses. EVITE anúncios com mais de ~18 meses, a menos que não haja recentes suficientes — o preço muda rápido. Na média, dê MENOS peso às amostras antigas. Se a maioria das amostras for antiga (ex.: de anos anteriores), diga isso EXPLICITAMENTE no "comentario" e trate a estimativa como menos precisa (alargue precoMinM2/precoMaxM2).

═══ REFERÊNCIA INDEPENDENTE — ÍNDICE FipeZAP ═══
Busque o Índice FipeZAP mais recente para ${cidade}/${estado}: preço médio de VENDA por m²
(residencial), e a VALORIZAÇÃO acumulada em 12 meses da cidade. É uma referência oficial
independente da média de anúncios — serve para VALIDAR se nossa média está coerente. Se não
achar a cidade, use a região metropolitana/capital mais próxima e sinalize em "fonte". Se não
houver dado confiável, marque "encontrado": false (não invente número).

═══ ZONEAMENTO URBANO (uso do solo) ═══
Consulte o ZONEAMENTO OFICIAL do endereço no órgão municipal (Plano Diretor / Lei de Uso e Ocupação do Solo; em capitais use o GIS oficial: GeoSampa/SP, Data.Rio, IPPUC/Curitiba, BHMap/PBH etc.). Informe a ZONA e o que ela permite (residencial/comercial/misto; e gabarito/coeficiente de aproveitamento se constar) SOMENTE se achar em FONTE OFICIAL — e cite a fonte. Se NÃO houver fonte oficial confiável, marque "encontrado": false e diga exatamente ONDE obter (Secretaria de Urbanismo/Planejamento da Prefeitura, pelo endereço ou inscrição imobiliária). NUNCA invente ou especule a zona.

VALOR ESTIMADO DO IMÓVEL (OBRIGATÓRIO — é o número que sustenta o relatório): em
"consolidado.valorEstimadoImovel" calcule o valor de mercado CONSERVADOR do imóvel pelo MÉTODO
DO TIPO acima (não apenas preço/m² × área quando o tipo não for por m² privativo). Preencha também
"unidadeValor", "areaConsiderada" (a medida que multiplicou: m² privativo/construído/terreno OU
hectares OU unidades) e "baseCalculo" (a conta em texto). Para imóvel com TERRENO EXCEDENTE, some
a construção + o terreno excedente e detalhe em "terrenoExcedente". Se a área da métrica não for
confiável (ex.: veio a área TOTAL no lugar da privativa), DIGA no "comentario" e seja conservador.

═══ COLHEITA AMPLA — MESMO TIPO EM TODA A CIDADE (compõe o Índice) ═══
Ao pesquisar (grandes portais E imobiliárias LOCAIS), você verá MUITOS anúncios do MESMO tipo
(${tipoImovel}) em OUTROS bairros da cidade, fora da vizinhança do imóvel-alvo. NÃO os use no
valor do imóvel-alvo, MAS liste em "outrosBairros" ATÉ 25 (sem buscas dedicadas; NÃO passe de 25
para a resposta não estourar o limite e ser cortada), CADA UM com o seu "bairro" — isso alimenta o
Índice da cidade/estado (composição por bairro). PRIORIDADE ABSOLUTA: preencha nivel1/nivel2 por
completo ANTES de "outrosBairros"; se faltar espaço, corte "outrosBairros", nunca os níveis 1/2.
Apenas VENDA, mesmo tipo (${tipoImovel}), SEM leilão; o "bairro" de cada amostra é OBRIGATÓRIO.

LOCAÇÃO EM TERRENO — NÃO SE APLICA: se o imóvel-alvo for TERRENO ou LOTE (inclusive em condomínio),
devolva "locacoes": [], "aluguelMedio": 0, "yieldBruto": 0 e "yieldLiquido": 0, e diga na descrição
que lote não possui mercado de locação. O que os portais listam como "terreno para alugar" é OUTRO
produto — chácara de eventos, pátio de estacionamento, área comercial —, não comparável a um lote
residencial. Rentabilidade de aluguel para lote é informação FALSA, não informação faltante.

LOCAÇÃO — REGRA DE SANIDADE (o relatório de um TERRENO já saiu com "aluguel médio R$ 63.409/mês"
porque três anúncios de VENDA foram lidos como aluguel): em "locacoes", só inclua anúncios de
ALUGUEL RESIDENCIAL/COMERCIAL MENSAL do mesmo tipo. Antes de incluir, faça a checagem: um aluguel
mensal quase nunca passa de 1% do valor de VENDA do mesmo imóvel. Se o "aluguel" for da ordem de
grandeza de um preço de venda (dezenas ou centenas de milhares de reais para um imóvel comum),
DESCARTE — é anúncio de venda mal classificado. Informe "m2" (área do imóvel anunciado) sempre que
o anúncio trouxer, para permitir o cálculo de R$/m². E em "aluguelMedio" use a MEDIANA das
locações, não a média: a mediana não é derrubada por um outlier. Se sobrarem menos de 3 locações
plausíveis, devolva "aluguelMedio": 0 e yield 0 — vazio é honesto, número inventado não é.

═══ PERFIL DA REGIÃO (atratividade e valorização — explica o R$/m² da microrregião) ═══
Com base na sua pesquisa, classifique a REGIÃO (bairro/microrregião) do imóvel dentro de ${cidade}/${estado}:
- "tier": se está entre as MAIS valorizadas, INTERMEDIÁRIAS ou MENOS valorizadas da cidade (valorizado_alto|intermediario|valorizado_baixo);
- "atratividades": fatores POSITIVOS reais que puxam o valor (infraestrutura, comércio, transporte/mobilidade, escolas/saúde, áreas verdes/orla, novos empreendimentos, baixa vacância);
- "fragilidades": fatores que PESAM (risco de enchente, ruído, proximidade de indústria/insalubre, difícil acesso, saturação);
- "motivos": 1–2 frases explicando POR QUE a região é mais/menos valorizada (sustenta o ajuste vs. a mediana da cidade — casa com o padrão do imóvel).
Use o que aparecer na pesquisa (portais, imobiliárias locais, notícias). NÃO invente: sem base, deixe "tier":"" e explique a limitação em "motivos".

═══ SEGURANÇA PÚBLICA DA REGIÃO (dados OFICIAIS — factual, NUNCA rótulo subjetivo) ═══
Traga um perfil de segurança pública da região SOMENTE de FONTES OFICIAIS (Secretaria de Segurança
Pública do estado/SSP, ISP-RJ, Atlas da Violência/IPEA, dados municipais) — citando a FONTE e o PERÍODO.
Reporte indicadores FACTUAIS (ex.: faixa/tendência de índices de criminalidade da região ou município),
JAMAIS um juízo do tipo "bairro perigoso". Se NÃO houver dado oficial confiável para a região, marque
"encontrado": false e recomende diligência local (visita ao local, consulta de ocorrências) — não invente
nem estime. É diligência de investidor sobre a REGIÃO, não juízo de valor sobre quem mora nela.

REGRA DAS LOCAÇÕES (obrigatória): em cada item de "locacoes", o campo "m2" é OBRIGATÓRIO e deve trazer a
ÁREA do imóvel anunciado (privativa/útil, em m²). Sem a área, o aluguel não vira R$/m² e a amostra é
DESCARTADA — anúncio de locação sem metragem não deve ser incluído. Prefira menos locações COM área a
muitas sem área.

Retorne APENAS este JSON (sem markdown):
{
  "nivel1": { "descricao": "", "vendas": [{"bairro":"","descricao":"","valor":0,"m2":0,"valorM2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","condominio":"","data":"AAAA-MM"}], "locacoes": [{"bairro":"","descricao":"","valorMensal":0,"m2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","data":"AAAA-MM"}], "precoMedioM2": 0, "precoMinM2": 0, "precoMaxM2": 0, "aluguelMedio": 0, "totalAmostras": 0, "disponiveis": true },
  "nivel2": { "descricao": "", "vendas": [{"bairro":"","descricao":"","valor":0,"m2":0,"valorM2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","condominio":"","data":"AAAA-MM"}], "locacoes": [{"bairro":"","descricao":"","valorMensal":0,"m2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","data":"AAAA-MM"}], "precoMedioM2": 0, "precoMinM2": 0, "precoMaxM2": 0, "aluguelMedio": 0, "totalAmostras": 0 },
  "consolidado": { "precoMedioM2": 0, "aluguelMedio": 0, "yieldBruto": 0, "yieldLiquido": 0, "valorEstimadoImovel": 0, "unidadeValor": "m2_privativo|m2_construido|m2_terreno|hectare|unidade", "areaConsiderada": 0, "baseCalculo": "(explique a conta: ex.: 'R$ 10.980/m² privativo × 30 m²' ou 'R$ 45.000/ha × 120 ha terra nua + R$ 200k benfeitorias' ou 'construção 90 m² × R$ 4.000 + terreno excedente 300 m² × R$ 800')", "padraoImovel": "popular|medio|medio_alto|alto|luxo", "terrenoExcedente": { "haExcedente": false, "areaExcedenteM2": 0, "valorTerrenoExcedente": 0 }, "descontoArremate": null },
  "referenciaFipeZap": { "encontrado": true, "precoMedioM2": 0, "valorizacao12m": 0, "mesReferencia": "AAAA-MM", "localidade": "", "fonte": "" },
  "outrosBairros": [{"bairro":"","valorM2":0,"valor":0,"m2":0,"fonte":"","url":"","data":"AAAA-MM"}],
  "fontesLocais": [{"nome":"","url":""}],
  "zoneamento": { "encontrado": false, "zona": "", "resumoUso": "", "fonte": "", "ondeObter": "" },
  "perfilRegiao": { "tier": "valorizado_alto|intermediario|valorizado_baixo|", "atratividades": [""], "fragilidades": [""], "motivos": "" },
  "segurancaPublica": { "encontrado": false, "nivel": "", "indicadores": "", "tendencia": "", "fonte": "", "periodo": "", "recomendacao": "" },
  "comentario": "Análise qualitativa de 3-4 frases comparando os dois níveis, a tendência e a ADERÊNCIA da média dos anúncios ao FipeZAP (se divergirem >15%, explique por quê)."
}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// BUSCA EM ETAPAS (pedido do dono: separar as chamadas da IA em blocos com CONTAGENS e TEMPOS
// INDEPENDENTES — "várias coisas ao mesmo tempo sobrecarregam e estouram o tempo, o relatório
// vem incompleto e com amostras inconsistentes"). O promptMercado (mega-prompt único) segue
// exportado para o A/B (ab-mercadologica.js), mas a GERAÇÃO REAL agora usa DUAS chamadas:
//   • ETAPA A — promptComparaveis (ESSENCIAL): tudo que sustenta o VALOR — níveis 1/2 de venda e
//     locação, consolidado (valorEstimadoImovel), fontes locais. Recebe o maior orçamento de
//     tempo e de buscas web; é a etapa que NÃO pode falhar.
//   • ETAPA B — promptContexto (BEST-EFFORT): FipeZAP, zoneamento, perfil da região, segurança
//     pública, outras tipologias e outros bairros (semeiam o Índice). Roda com tempo/ buscas
//     PRÓPRIOS e curtos; se falhar/estourar, o relatório entrega assim mesmo com a Etapa A.
// Assim um contexto lento nunca mais derruba (ou esvazia) o relatório inteiro.
// ─────────────────────────────────────────────────────────────────────────────
export function promptComparaveis({ endereco, tipoImovel, areaM2, cidade, estado, nomeCondominio, bairro, fontesConhecidas, restricoes }) {
  // Bairro e lista de imobiliárias já conhecidas alimentam o bloco FONTES (ordem local→portal).
  // `fontesConhecidas` chega pronta do chamador (RPC `fontes_locais_frescas`); antes ela era
  // COLADA NO FIM do prompt, longe da seção de fontes — a instrução mais específica que temos
  // chegava por último e desgrudada. Agora entra DENTRO do passo 1.
  const bairroTxt = bairro ? ` (bairro ${bairro})` : '';
  const bairroTxt2 = bairro ? `${bairro}, ${cidade}/${estado}` : `${cidade}/${estado}`;
  return `Você é um perito avaliador imobiliário. Realize a PESQUISA DE COMPARÁVEIS em ATÉ TRÊS NÍVEIS para o imóvel:
- Tipo: ${tipoImovel}, ${areaM2 ? areaM2 + 'm²' : 'área não informada'}
- Endereço: ${endereco}, ${cidade}/${estado}
${nomeCondominio ? `- Condomínio: ${nomeCondominio}` : ''}
${restricoes ? `- RESTRIÇÃO TERRITORIAL (mapa oficial): ${restricoes}
  Os comparáveis têm que estar SUJEITOS À MESMA RESTRIÇÃO (dentro da mesma área de proteção /
  manancial / unidade de conservação). Anúncio de fora dela superestima o preço, porque não
  carrega as limitações de lote mínimo e ocupação. Sem 3 amostras de dentro, diga isso
  EXPLICITAMENTE e alargue a faixa para baixo.
  Em CADA venda, inclua "dentroRestricao": true só quando o anúncio (endereço/bairro/texto) mostrar
  que o imóvel está dentro da MESMA área; false quando estiver fora; omita se não der para saber.
  O valor final é calculado SÓ com as marcadas true.` : ''}

FOCO DESTA ETAPA: SÓ comparáveis de venda e locação + o valor consolidado. NÃO gaste buscas com
FipeZAP, zoneamento, segurança ou perfil da região (isso é pedido numa etapa separada).

REGRA OBRIGATÓRIA — MESMO TIPO: considere SOMENTE imóveis do MESMO TIPO (${tipoImovel}).
Descarte qualquer amostra de tipo diferente. Compare sempre ${tipoImovel} com ${tipoImovel}.

MÉTODO DE AVALIAÇÃO POR TIPO (DIRECIONE a avaliação pelo tipo "${tipoImovel}" — cada tipo tem
uma BASE DE CÁLCULO e itens próprios; usar a régua errada gera valor irreal):
- Apartamento / unidade em CONDOMÍNIO: preço por m² PRIVATIVO de aptos do mesmo condomínio/edifício e região; ajuste por andar, nº de VAGAS, estado, lazer.
- Casa de rua (urbana): preço por m² CONSTRUÍDO da região/padrão (o terreno padrão já está embutido no comparável de casas); ajuste por padrão construtivo, idade e garagem.
- Imóvel com TERRENO EXCEDENTE (edificação em lote MUITO acima do padrão da quadra): avalie a CONSTRUÇÃO por m² construído E SOME, À PARTE, a ÁREA DE TERRENO EXCEDENTE (o que passa do padrão) por R$/m² de TERRENO. NUNCA multiplique o R$/m² de construção pela área total do lote. Considere potencial de desmembramento/incorporação (zoneamento).
- Terreno / lote urbano: preço por m² de TERRENO (nunca de construção); considere ZONEAMENTO/coeficiente de aproveitamento (potencial construtivo), frente, esquina e topografia.
- Áreas / GLEBAS (grande porte): por m² OU por hectare conforme o porte; considere potencial de PARCELAMENTO/loteamento, infraestrutura e restrições ambientais.
- Comercial (sala, loja, conjunto): preço por m² COMERCIAL na mesma vocação/região; considere ponto/fluxo, vaga e potencial de LOCAÇÃO (cap rate comercial).
- Galpão / INDÚSTRIA / logística: preço por m² de área CONSTRUÍDA do galpão (+ terreno quando relevante), considerando PÉ-DIREITO, docas, piso/carga, ZONEAMENTO industrial, acesso rodoviário e energia; comparáveis de galpões, JAMAIS residenciais.
- Rural (FAZENDA, sítio, chácara): avalie por HECTARE (terra nua) + BENFEITORIAS à parte, considerando aptidão do solo (lavoura/pasto), recursos hídricos, CAR/georreferenciamento, culturas e acesso; comparáveis RURAIS (por ha) da região.
- Vaga de garagem / box: por UNIDADE, com comparáveis de vagas/boxes da região.
- Atípico/especial (posto, hotel, imóvel de uso específico, terreno de marinha): mercado RASO. Busque o tipo específico; sem ao menos 3–4 amostras coerentes, diga EXPLICITAMENTE que a estimativa é apenas INDICATIVA, alargue a faixa (precoMinM2/precoMaxM2) e recomende laudo presencial. NUNCA force média residencial num imóvel atípico/rural.
Se o tipo exigir outra unidade que não o m² de construção (rural por hectare, terreno por m² de lote, vaga por unidade), use essa unidade em precoMedioM2, informe em "consolidado.unidadeValor" e explique a conta em "consolidado.baseCalculo".

REGRA OBRIGATÓRIA — NADA DE LEILÃO NA AMOSTRA: descarte QUALQUER anúncio de leilão, praça,
hasta pública, venda direta bancária/Caixa, alienação fiduciária, extrajudicial/judicial ou
imóvel retomado. Esses preços ficam 30–60% abaixo do mercado e CONTAMINAM a média e o mínimo
(R$/m²). Compare só com o MERCADO LIVRE de venda normal. Outlier muito abaixo dos demais, sem
justificativa, também deve ser descartado como provável leilão disfarçado. O PRÓPRIO imóvel avaliado
republicado em portal (mesmo endereço e unidade) também é leilão: não é amostra. Identificou leilão?
Retire a amostra da lista e não comente isso em "comentario". Em dúvida, mantenha com "ehLeilao": true.

REGRA OBRIGATÓRIA — PADRÃO DO IMÓVEL (comparar SEMELHANTE com SEMELHANTE): identifique o
PADRÃO do imóvel avaliado — popular/econômico, médio, médio-alto, alto padrão ou luxo — a
partir do CONDOMÍNIO/empreendimento${nomeCondominio ? ` "${nomeCondominio}"` : ''}, do endereço,
da área e do acabamento típico da região. Use SOMENTE comparáveis do MESMO padrão: um
condomínio FECHADO / de ALTO PADRÃO NÃO se compara a casas populares de rua (e vice-versa) —
mesmo tipo e mesma cidade, o padrão muda o R$/m² em várias vezes. Se um comparável tiver
R$/m² muito distante do padrão do imóvel (ex.: cerca de metade, ou o dobro), é de OUTRO
padrão: DESCARTE. Em empreendimento de alto padrão com poucos anúncios internos, prefira
comparáveis do MESMO padrão na cidade/região a comparáveis apenas PRÓXIMOS porém de padrão
inferior. Informe o padrão em "consolidado.padraoImovel" e explique-o no "comentario".

OBJETIVO: reunir o MÁXIMO de amostras possível do tipo-alvo (${tipoImovel}). Faça várias buscas
em fontes diferentes e TRAGA TODAS as amostras coerentes que encontrar (não corte a lista para
"resumir": quanto mais comparáveis do MESMO tipo/padrão, melhor a média). Só depois filtre padrão/leilão.

═══ NÍVEL 1 — COMPARATIVOS DIRETOS (mesmo condomínio/endereço) ═══
Busque o máximo de anúncios de venda E locação DENTRO do mesmo condomínio/edifício ou
na mesma rua. Se NÃO encontrar ao menos 5 amostras, EXPANDA o raio para ~250m ao redor
do endereço para complementar (mantendo o mesmo tipo de imóvel). Meta: 8+ vendas e 5+ locações.

═══ NÍVEL 2 — VIZINHANÇA (250m a ~1km) ═══
Busque o máximo de anúncios (mesmo tipo) no bairro e adjacências, até ~1km. Meta: 15+ vendas e 8+ locações.
UM NÍVEL SÓ POR COMPARÁVEL: cada imóvel comparável (mesmo anúncio/endereço/metragem) aparece em UM
nível só — no mais próximo em que se encaixa. Não repita o mesmo imóvel em nível 1 e nível 2 (nem no 3):
repetir infla a contagem e pesa o mesmo preço duas vezes na média. Nível vazio é melhor que repetir.

═══ NÍVEL 3 — RAIO AMPLIADO (1km a 2km) — SÓ QUANDO FALTAR AMOSTRA ═══
Abra este nível SOMENTE se os níveis 1 e 2, SOMADOS, tiverem MENOS de ${MIN_AMOSTRAS_ANTES_DO_NIVEL3}
amostras VÁLIDAS (com preço E metragem). Com menos de 5, ele é OBRIGATÓRIO: é melhor apresentar
dados de 2km, ditos como tal, do que devolver um relatório sem comparável nenhum.
As amostras daqui vão no balde "nivel3" — NUNCA misturadas em nivel1/nivel2, porque a tela mostra
o raio de cada nível, e amostra de 2km rotulada como "até 1km" é informação errada.
OBRIGATÓRIO em cada amostra deste nível: (a) "distanciaKm" preenchido (ex.: 1.8); (b) PESO MENOR na
média consolidada que as dos níveis 1 e 2; (c) diga no "comentario", com todas as letras, que
faltaram comparáveis próximos e o raio foi ampliado para 2km.

═══ TETO DE DISTÂNCIA (REGRA DURA — não negocie) ═══
O raio EXISTE para não comparar o imóvel com outra praça. Bairro nobre a 5km tem preço de outro
mercado; usá-lo como comparável INFLA a estimativa e o cliente decide errado.
• NUNCA use amostra a mais de 1km nos níveis 1 e 2 — acima disso é NÍVEL 3, e só sob a condição acima.
• Mais de 2km: NÃO USE, em nenhuma hipótese. Prefira devolver poucas amostras a devolver amostras
  de outra praça. Se nem a 2km houver 5 vendas, diga isso no "comentario" e alargue
  precoMinM2/precoMaxM2 para refletir a incerteza.
• Preencha "distanciaKm" em TODA amostra sempre que conseguir estimar a distância até o alvo.
• MESMO PRODUTO: lote em condomínio compara com lote em condomínio; não com lote de rua aberta,
  chácara ou área comercial, ainda que a distância seja parecida.

═══ FONTES — A ORDEM IMPORTA (decisão do dono, 13/08) ═══
A busca começa PELAS IMOBILIÁRIAS LOCAIS e só depois soma os grandes portais. Não é preferência
de estilo: quem vende naquela rua é a imobiliária do bairro, e o anúncio dela é o preço praticado
na praça. O portal nacional é COMPLEMENTO — serve para completar a amostra, não para formá-la.
${fontesConhecidas || ''}
PASSO 1 — IMOBILIÁRIAS LOCAIS (primeiro, dentro do ORÇAMENTO DE BUSCA informado no fim).
${fontesConhecidas
  ? 'NÃO gaste busca para descobrir quem atende a praça: a lista acima já é o resultado das análises anteriores. Vá DIRETO aos sites dela e colha os anúncios do tipo-alvo — isto não consome o orçamento de descoberta.'
  : `Gaste a PRIMEIRA busca descobrindo quem atende a praça, com esta string exatamente: "imobiliária ${bairroTxt2}". Se sobrar orçamento e faltar amostra, a próxima é "${tipoImovel || 'apartamento'} à venda ${bairroTxt2}".`}
Inclua as amostras nos níveis 1/2 com "fonte" = NOME da imobiliária. Meta: pelo menos METADE das
amostras vindas daqui — é o anúncio da imobiliária do bairro que reflete o preço praticado na praça.

PASSO 2 — GRANDES PORTAIS (depois, para COMPLEMENTAR o passo 1, com o que sobrar do orçamento).
ZAP, VivaReal, OLX, Quinto Andar, Imovelweb, Loft, 123i, Chaves na Mão, Net Imóveis, sempre na
MESMA localidade dos níveis 1/2. Se o passo 1 já entregou amostra suficiente, o portal serve para
CONFERIR o preço, não para substituí-la. NÃO estoure o orçamento para cumprir a meta do passo 1:
poucas amostras boas valem mais que muitas de outra praça, e o orçamento é limite, não sugestão.

Ao final, liste em "fontesLocais" TODAS as imobiliárias locais que você encontrou (nome + url),
mesmo as que não renderam anúncio do tipo-alvo — nós memorizamos e reusamos nesta praça. Um site
que você abriu e não tinha o tipo-alvo hoje pode tê-lo na próxima análise.

DATA DO ANÚNCIO: para CADA amostra, capture a data no campo "data" (formato "AAAA-MM"; senão "recente").
RECÊNCIA (IMPORTANTE): priorize FORTEMENTE anúncios do ANO CORRENTE e dos últimos ~12 meses. EVITE anúncios com mais de ~18 meses, a menos que não haja recentes suficientes — o preço muda rápido. Na média, dê MENOS peso às amostras antigas. Se a maioria das amostras for antiga (ex.: de anos anteriores), diga isso EXPLICITAMENTE no "comentario" e trate a estimativa como menos precisa (alargue precoMinM2/precoMaxM2).

VALOR ESTIMADO DO IMÓVEL (OBRIGATÓRIO — é o número que sustenta o relatório): em
"consolidado.valorEstimadoImovel" calcule o valor de mercado CONSERVADOR do imóvel pelo MÉTODO
DO TIPO acima (não apenas preço/m² × área quando o tipo não for por m² privativo). Preencha também
"unidadeValor", "areaConsiderada" (a medida que multiplicou: m² privativo/construído/terreno OU
hectares OU unidades) e "baseCalculo" (a conta em texto). Para imóvel com TERRENO EXCEDENTE, some
a construção + o terreno excedente e detalhe em "terrenoExcedente". Se a área da métrica não for
confiável (ex.: veio a área TOTAL no lugar da privativa), DIGA no "comentario" e seja conservador.

REGRA DAS LOCAÇÕES (obrigatória): em cada item de "locacoes", o campo "m2" é OBRIGATÓRIO e deve trazer a
ÁREA do imóvel anunciado (privativa/útil, em m²). Sem a área, o aluguel não vira R$/m² e a amostra é
DESCARTADA — anúncio de locação sem metragem não deve ser incluído. Prefira menos locações COM área a
muitas sem área.

Retorne APENAS este JSON (sem markdown):
{
  "nivel1": { "descricao": "", "vendas": [{"bairro":"","descricao":"","valor":0,"m2":0,"valorM2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","condominio":"","data":"AAAA-MM"}], "locacoes": [{"bairro":"","descricao":"","valorMensal":0,"m2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","data":"AAAA-MM"}], "precoMedioM2": 0, "precoMinM2": 0, "precoMaxM2": 0, "aluguelMedio": 0, "totalAmostras": 0, "disponiveis": true },
  "nivel2": { "descricao": "", "vendas": [{"bairro":"","descricao":"","valor":0,"m2":0,"valorM2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","condominio":"","data":"AAAA-MM"}], "locacoes": [{"bairro":"","descricao":"","valorMensal":0,"m2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","data":"AAAA-MM"}], "precoMedioM2": 0, "precoMinM2": 0, "precoMaxM2": 0, "aluguelMedio": 0, "totalAmostras": 0 },
  "nivel3": { "descricao": "preencha SÓ se abriu o nível 3 (1km a 2km); caso contrário devolva totalAmostras 0 e listas vazias", "vendas": [{"bairro":"","descricao":"","valor":0,"m2":0,"valorM2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","condominio":"","data":"AAAA-MM"}], "locacoes": [{"bairro":"","descricao":"","valorMensal":0,"m2":0,"distanciaKm":0,"fonte":"","url":"","endereco":"","data":"AAAA-MM"}], "precoMedioM2": 0, "precoMinM2": 0, "precoMaxM2": 0, "aluguelMedio": 0, "totalAmostras": 0 },
  "consolidado": { "precoMedioM2": 0, "aluguelMedio": 0, "yieldBruto": 0, "yieldLiquido": 0, "valorEstimadoImovel": 0, "unidadeValor": "m2_privativo|m2_construido|m2_terreno|hectare|unidade", "areaConsiderada": 0, "baseCalculo": "(explique a conta: ex.: 'R$ 10.980/m² privativo × 30 m²' ou 'R$ 45.000/ha × 120 ha terra nua + R$ 200k benfeitorias' ou 'construção 90 m² × R$ 4.000 + terreno excedente 300 m² × R$ 800')", "padraoImovel": "popular|medio|medio_alto|alto|luxo", "terrenoExcedente": { "haExcedente": false, "areaExcedenteM2": 0, "valorTerrenoExcedente": 0 }, "descontoArremate": null },
  "fontesLocais": [{"nome":"","url":""}],
  "comentario": "Análise qualitativa de 3-4 frases comparando os níveis, a tendência e a coerência da média (se as amostras forem antigas/poucas, DIGA e alargue a faixa)."
}`;
}

export function promptContexto({ endereco, tipoImovel, areaM2, cidade, estado, nomeCondominio }) {
  return `Você é um perito avaliador imobiliário. Traga o CONTEXTO e as REFERÊNCIAS da região do imóvel:
- Tipo: ${tipoImovel}, ${areaM2 ? areaM2 + 'm²' : 'área não informada'}
- Endereço: ${endereco}, ${cidade}/${estado}
${nomeCondominio ? `- Condomínio: ${nomeCondominio}` : ''}

Esta etapa é COMPLEMENTAR (os comparáveis de valor já foram coletados à parte). NUNCA invente:
sem fonte confiável, marque "encontrado": false. Seja RÁPIDO e objetivo.

═══ REFERÊNCIA INDEPENDENTE — ÍNDICE FipeZAP ═══
Busque o Índice FipeZAP mais recente para ${cidade}/${estado}: preço médio de VENDA por m²
(residencial), e a VALORIZAÇÃO acumulada em 12 meses da cidade. É uma referência oficial
independente da média de anúncios. Se não achar a cidade, use a região metropolitana/capital
mais próxima e sinalize em "fonte". Se não houver dado confiável, marque "encontrado": false.

═══ ZONEAMENTO URBANO (uso do solo) ═══
Consulte o ZONEAMENTO OFICIAL do endereço no órgão municipal (Plano Diretor / Lei de Uso e Ocupação do Solo; em capitais use o GIS oficial: GeoSampa/SP, Data.Rio, IPPUC/Curitiba, BHMap/PBH etc.). Informe a ZONA e o que ela permite (residencial/comercial/misto; e gabarito/coeficiente de aproveitamento se constar) SOMENTE se achar em FONTE OFICIAL — e cite a fonte. Se NÃO houver fonte oficial confiável, marque "encontrado": false e diga exatamente ONDE obter. NUNCA invente ou especule a zona.

═══ PERFIL DA REGIÃO (atratividade e valorização) ═══
Classifique a REGIÃO (bairro/microrregião) do imóvel dentro de ${cidade}/${estado}:
- "tier": se está entre as MAIS valorizadas, INTERMEDIÁRIAS ou MENOS valorizadas da cidade (valorizado_alto|intermediario|valorizado_baixo);
- "atratividades": fatores POSITIVOS reais que puxam o valor (infraestrutura, comércio, transporte, escolas/saúde, áreas verdes/orla, novos empreendimentos);
- "fragilidades": fatores que PESAM (risco de enchente, ruído, proximidade de indústria, difícil acesso, saturação);
- "motivos": 1–2 frases explicando POR QUE a região é mais/menos valorizada.
- "turismoSazonal": a cidade ${cidade}/${estado} é um DESTINO TURÍSTICO e SAZONAL com demanda real de aluguel por TEMPORADA/curta duração (Airbnb)? Considere TODOS os tipos: litoral/praia, cidade HISTÓRICA (patrimônio), SERRA/INVERNO, TERMAS/águas, PARQUES/natureza/aventura, campo/veraneio, turismo religioso. Preencha { "e": true|false, "tipo": "praia|historica|serra_inverno|termas_aguas|parques_natureza|campo_verao|religioso", "motivo": "1 frase objetiva" }. Só marque "e": true se a cidade tiver vocação turística REAL e sazonalidade (não uma cidade comum). Sem certeza, "e": false.
Sem base, deixe "tier":"" e explique a limitação em "motivos".

═══ SEGURANÇA PÚBLICA DA REGIÃO (dados OFICIAIS — factual, NUNCA rótulo subjetivo) ═══
Traga um perfil de segurança pública da região SOMENTE de FONTES OFICIAIS (SSP do estado, ISP-RJ,
Atlas da Violência/IPEA, dados municipais) — citando a FONTE e o PERÍODO. Reporte indicadores
FACTUAIS, JAMAIS um juízo do tipo "bairro perigoso". Sem dado oficial confiável, marque
"encontrado": false e recomende diligência local. Não invente nem estime.

═══ COLHEITA AMPLA — MESMO TIPO EM OUTROS BAIRROS (compõe o Índice) ═══
Liste em "outrosBairros" ATÉ 25 anúncios do MESMO tipo (${tipoImovel}) em OUTROS bairros da cidade
(sem buscas dedicadas; não passe de 25), CADA UM com o seu "bairro" — alimenta o Índice da
cidade/estado. Apenas VENDA, mesmo tipo, SEM leilão; o "bairro" de cada amostra é OBRIGATÓRIO.

LOCAÇÃO EM TERRENO — NÃO SE APLICA: imóvel-alvo TERRENO/LOTE → "locacoes": [], "aluguelMedio": 0 e
yields 0. Lote não tem mercado de locação; "terreno para alugar" nos portais é chácara de evento,
pátio ou área comercial — outro produto. Rentabilidade de aluguel para lote é informação FALSA.

LOCAÇÃO — REGRA DE SANIDADE: em "locacoes", só anúncios de ALUGUEL MENSAL do mesmo tipo. Um aluguel
mensal quase nunca passa de 1% do valor de VENDA do mesmo imóvel — se o valor tiver ordem de
grandeza de preço de venda, DESCARTE (é anúncio de venda mal classificado). Informe "m2" quando o
anúncio trouxer. Em "aluguelMedio" use a MEDIANA, não a média. Menos de 3 locações plausíveis →
"aluguelMedio": 0 e yield 0.

REGRA DAS LOCAÇÕES (obrigatória): em cada item de "locacoes", o campo "m2" é OBRIGATÓRIO e deve trazer a
ÁREA do imóvel anunciado (privativa/útil, em m²). Sem a área, o aluguel não vira R$/m² e a amostra é
DESCARTADA — anúncio de locação sem metragem não deve ser incluído. Prefira menos locações COM área a
muitas sem área.

Retorne APENAS este JSON (sem markdown):
{
  "referenciaFipeZap": { "encontrado": true, "precoMedioM2": 0, "valorizacao12m": 0, "mesReferencia": "AAAA-MM", "localidade": "", "fonte": "" },
  "outrosBairros": [{"bairro":"","valorM2":0,"valor":0,"m2":0,"fonte":"","url":"","data":"AAAA-MM"}],
  "zoneamento": { "encontrado": false, "zona": "", "resumoUso": "", "fonte": "", "ondeObter": "" },
  "perfilRegiao": { "tier": "valorizado_alto|intermediario|valorizado_baixo|", "atratividades": [""], "fragilidades": [""], "motivos": "", "turismoSazonal": { "e": false, "tipo": "praia|historica|serra_inverno|termas_aguas|parques_natureza|campo_verao|religioso", "motivo": "" } },
  "segurancaPublica": { "encontrado": false, "nivel": "", "indicadores": "", "tendencia": "", "fonte": "", "periodo": "", "recomendacao": "" }
}`;
}

// BASE DE CÁLCULO por tipo de imóvel (direciona a avaliação — ver docs/AVALIACAO_POR_TIPO.md).
// Só as bases por m² PRIVATIVO ('residencial'/'comercial') sofrem a guarda de coerência
// área-total×privativa; terreno/rural/indústria/unidade têm métrica própria (m² de terreno,
// hectare, unidade) e usam o valorEstimadoImovel type-correct da IA.
function baseAvaliacaoPorTipo(tipo) {
  const t = String(tipo || '').toLowerCase();
  if (/vaga|garagem|\bbox\b/.test(t)) return 'unidade';
  if (/fazenda|s[íi]tio|ch[aá]cara|rural|agro|gleba/.test(t)) return 'rural';        // R$/hectare
  if (/terreno|lote|\b[aá]rea\b/.test(t)) return 'terreno';                          // R$/m² de terreno
  if (/gal[pn]|ind[uú]stri|log[íi]stic|barrac[aã]o|armaz[eé]m/.test(t)) return 'industrial'; // m² construído galpão
  if (/sala|loja|comercial|conjunto|escrit[óo]rio|laje/.test(t)) return 'comercial'; // m² privativo comercial
  return 'residencial'; // apto/casa: m² privativo/construído
}

// Bloco de débitos/encargos JÁ INFORMADOS que serão assumidos (entram como CUSTO
// na viabilidade). Se constam na documentação do lote → o parecer cita; se não
// constam → cita mesmo assim e aponta ONDE buscar/confirmar (referências).
function blocoDebitos(inp, docs, brlFn) {
  const itens = [];
  if (Number(inp.debitosAssumidos) > 0) itens.push(`Débitos assumidos (gerais): R$ ${brlFn(inp.debitosAssumidos)}`);
  if (Number(inp.iptuMensal) > 0) itens.push(`IPTU: R$ ${brlFn(inp.iptuMensal)}/mês`);
  if (Number(inp.condominioMensal) > 0) itens.push(`Condomínio: R$ ${brlFn(inp.condominioMensal)}/mês`);
  if (Number(inp.laudemio) > 0) itens.push(`Laudêmio: R$ ${brlFn(inp.laudemio)}`);
  if (Number(inp.foreiro) > 0) itens.push(`Foreiro/foro: R$ ${brlFn(inp.foreiro)}`);
  if (!itens.length) return '';
  const temDocs = !!(docs && (docs.edital || docs.matricula || (Array.isArray(docs.anexos) && docs.anexos.length)));
  return `
DÉBITOS/ENCARGOS A ASSUMIR (informados — JÁ ENTRAM como custo na viabilidade acima):
${itens.map(i => '- ' + i).join('\n')}
${temDocs
  ? 'A documentação do lote está disponível (edital/matrícula/anexos). Na seção de débitos, CONFIRME se cada débito acima consta na documentação; para os que constarem, cite a fonte; para os que NÃO estiverem discriminados, sinalize e indique onde obter (referências abaixo).'
  : 'A documentação detalhada do lote NÃO foi anexada. Na seção de débitos, liste-os e — como não há documento discriminando-os — oriente claramente ONDE buscar/confirmar cada um (referências abaixo).'}
REFERÊNCIAS para confirmar/obter os valores quando não constarem na documentação:
- IPTU e taxas municipais: certidão de débitos imobiliários na Prefeitura (Secretaria da Fazenda), pelo número de inscrição/IPTU.
- Condomínio: declaração de débitos condominiais com a administradora ou o síndico.
- Ônus, hipotecas e débitos propter rem: matrícula atualizada no Cartório de Registro de Imóveis competente.
- Responsabilidade por débitos após a arrematação (quem paga o quê): cláusulas do EDITAL do leilão.
- Laudêmio/foro (terreno de marinha): SPU — Secretaria de Patrimônio da União, ou o ente foreiro.`;
}

// Bloco DEMOGRÁFICO do parecer. Todo número sai com FONTE e ANO — dado velho apresentado como
// atual é pior do que dado nenhum. Duas coisas nunca se misturam aqui:
//   • FATOS do IBGE (população, domicílios, vagos, nascimentos);
//   • a LEITURA derivada do BidPro (pressão habitacional), que é claramente rotulada como nossa
//     e comparada aos tercis do país. O déficit habitacional OFICIAL é da FJP e só aparece se o
//     número oficial estiver carregado — jamais estimado e chamado de FJP.
function blocoSocio(s, cidade) {
  if (!s) return '';
  const int = (v) => (Number(v) > 0 ? Math.round(Number(v)).toLocaleString('pt-BR') : null);
  const pct = (v, d = 1) => (Number.isFinite(Number(v)) ? `${Number(v).toFixed(d).replace('.', ',')}%` : null);
  const L = [];
  const pop = int(s.pop_estim) || int(s.populacao);
  const popAno = s.pop_estim > 0 ? s.pop_estim_ano : s.populacao_ano;
  if (pop) L.push(`- População: ${pop} habitantes (IBGE, ${popAno || 'ano não informado'})`);
  if (Number.isFinite(Number(s.crescimento_recente_aa_pct)))
    L.push(`- Ritmo de crescimento populacional: ${pct(s.crescimento_recente_aa_pct, 2)} ao ano`);
  if (int(s.domicilios)) L.push(`- Domicílios: ${int(s.domicilios)} (Censo IBGE ${s.domicilios_ano || ''})${int(s.domicilios_vagos) ? ` · vagos: ${int(s.domicilios_vagos)} (${pct(s.domicilios_vagos_pct)})` : ''}`);
  if (Number(s.moradores_por_domicilio) > 0) L.push(`- Média de moradores por domicílio: ${Number(s.moradores_por_domicilio).toFixed(2).replace('.', ',')}`);
  if (Number(s.densidade_hab_km2) > 0) L.push(`- Densidade: ${int(s.densidade_hab_km2)} hab/km²`);
  if (int(s.nascimentos)) L.push(`- Nascimentos: ${int(s.nascimentos)} (Registro Civil/IBGE, ${s.nascimentos_ano || ''})`);
  if (int(s.empregos_saldo)) L.push(`- Saldo de emprego formal: ${int(s.empregos_saldo)} (${s.empregos_ref || ''})`);
  if (int(s.deficit_fjp)) L.push(`- Déficit habitacional OFICIAL (Fundação João Pinheiro, ${s.deficit_fjp_ano || ''}): ${int(s.deficit_fjp)} domicílios${pct(s.deficit_fjp_pct) ? ` (${pct(s.deficit_fjp_pct)} dos domicílios)` : ''}`);
  if (s.pressao_classe) {
    const rot = { demanda_reprimida: 'DEMANDA REPRIMIDA', equilibrio: 'EQUILÍBRIO', estoque_ocioso: 'ESTOQUE OCIOSO' }[s.pressao_classe] || s.pressao_classe;
    L.push(`- Leitura BidPro de pressão habitacional: ${rot}${s.pressao_nota ? ` — ${s.pressao_nota}` : ''}`);
  }
  if (!L.length) return '';
  return `
DEMOGRAFIA E PRESSÃO HABITACIONAL DE ${String(cidade || '').toUpperCase() || 'DA CIDADE'} (base própria BidPro, alimentada do IBGE — NÃO pesquise nada disso, use exatamente estes números):
${L.join('\n')}
COMO USAR ESTE BLOCO (obrigatório): dedique um parágrafo curto ao FUNDAMENTO DE DEMANDA da praça,
ligando estes números à decisão — cidade que cresce com poucos domicílios vagos sustenta preço,
dá liquidez de revenda e reduz vacância no aluguel; cidade estagnada com muito imóvel vago pede
desconto maior no lance, prazo de saída mais longo e cautela com projeção de valorização. CITE a
fonte e o ANO de cada número que usar. A "Leitura BidPro de pressão habitacional" é uma leitura
NOSSA derivada do Censo — apresente-a como tal e NUNCA a chame de déficit habitacional da FJP${int(s.deficit_fjp) ? '' : ' (o número oficial da FJP não está disponível para esta cidade)'}.
NÃO invente indicador que não esteja acima; se algo faltar, simplesmente não comente.`;
}

// Foco do parecer por PERFIL-BASE do investidor (triagem no cadastro). Direciona o
// que o agente prioriza — o mesmo imóvel se defende diferente para cada perfil.
const PERFIL_FOCO = {
  revenda: 'PERFIL DO COMPRADOR: REVENDA (flip). Priorize margem, velocidade de saída e liquidez de revenda; enfatize o teto de lance que preserva o lucro na revenda.',
  locacao: 'PERFIL DO COMPRADOR: LOCAÇÃO (renda). Priorize o yield (aluguel/preço), a renda mensal líquida e o payback pela locação; o cenário de revenda é secundário.',
  uso_proprio: 'PERFIL DO COMPRADOR: USO PRÓPRIO. Priorize a economia frente ao mercado e a adequação ao uso; o piso de 30% de lucro não se aplica.',
  incorporacao: 'PERFIL DO COMPRADOR: INCORPORAÇÃO. Priorize o POTENCIAL CONSTRUTIVO (terreno, aproveitamento e zoneamento) e a viabilidade de incorporar; avalie o valor pelo potencial, não só pelo imóvel atual.',
};

function promptParecer(inp, m, mercado, docs) {
  const usoProprio = inp.objetivoCompra === 'uso_proprio';
  const debitos = blocoDebitos(inp, docs, brl);
  const focoPerfil = PERFIL_FOCO[inp._perfil] || '';
  return `
Redija um PARECER EXECUTIVO MERCADOLÓGICO E DE VIABILIDADE FINANCEIRA como Gestor Sênior do BidPro Brasil.
${focoPerfil ? `\n${focoPerfil}\n` : ''}

ESCOPO ESTRITO: foque EXCLUSIVAMENTE em mercado × valor de aquisição e viabilidade
financeira. NÃO faça análise JURÍDICA (consulta de processo/CNJ, validade de penhora,
gravames, riscos de nulidade, diligências) — isso é dos relatórios DOCUMENTAL e
JURÍDICO. EXCEÇÃO: os DÉBITOS/ENCARGOS A ASSUMIR informados abaixo DEVEM constar,
pois são CUSTO da operação e impactam a viabilidade — apenas no aspecto financeiro
(valor e onde confirmar), sem entrar no mérito jurídico.

IMÓVEL: ${inp.tipo || inp.tipoImovel} — ${inp.endereco}, ${inp.cidade || ''}/${inp.estado || ''}
OBJETIVO: ${usoProprio ? 'USO PRÓPRIO' : 'INVESTIMENTO'}
${inp.nomeCondominio ? `CONDOMÍNIO: ${inp.nomeCondominio}` : ''}
${inp.restricoesGeo ? `RESTRIÇÃO TERRITORIAL (mapa oficial — cite e explique o efeito no preço e no uso): ${inp.restricoesGeo}` : ''}
${inp._laudo && (inp._laudo.debitos || inp._laudo.condicaoImovel || inp._laudo.formaPagamento) ? `
${(inp._laudo.nomeDoc || 'laudo de avaliação').toUpperCase()} ANEXADO AO LOTE (leitura automática — cite como informação do PRÓPRIO documento, nunca como premissa sua; use o nome exato "${inp._laudo.nomeDoc || 'laudo de avaliação'}" ao citar, não invente outro tipo de documento):
${inp._laudo.condicaoImovel ? `- Condição/ocupação do imóvel conforme o documento: ${inp._laudo.condicaoImovel}` : ''}
${inp._laudo.debitos ? `- Débitos/ônus mencionados no documento: ${inp._laudo.debitos} — trate como CUSTO/RISCO da operação na seção de débitos e na defesa.` : ''}
${inp._laudo.formaPagamento ? `- Forma de pagamento mencionada no documento: ${inp._laudo.formaPagamento}` : ''}
` : ''}
${inp._anuncio || ''}
${inp._divergencia ? `
⚠️ DIVERGÊNCIA DE LOCALIZAÇÃO ENTRE DOCUMENTOS DO LOTE (leitura automática — cite ao cliente com transparência, é informação relevante para a decisão, não a esconda):
${inp._divergencia.resolvida
  ? `- ${inp._divergencia.perdedor.fonte} indicava "${inp._divergencia.perdedor.municipio}"; ${inp._divergencia.vencedor.fonte} indica "${inp._divergencia.vencedor.municipio}". Usamos "${inp._divergencia.vencedor.municipio}" (geocodificação mais precisa), mas isso pode ser erro de averbação na matrícula ou erro do perito — recomende ao cliente confirmar em campo antes de decidir o lance.`
  : `- ${inp._divergencia.candidatoA.fonte} indica "${inp._divergencia.candidatoA.municipio}" e ${inp._divergencia.candidatoB.fonte} indica "${inp._divergencia.candidatoB.municipio}" — os documentos do lote DIVERGEM sobre onde o imóvel está e não foi possível confirmar qual está correto. Informe as DUAS localidades ao cliente como pendência de verificação ANTES do lance — não escolha uma sem dizer que há divergência.`}
` : ''}

MERCADO:${mercado?.fonteEstimativa === 'indice_bidpro' ? '\n- ATENÇÃO: não há anúncios comparáveis ativos na região agora; a estimativa de mercado abaixo vem do ÍNDICE BIDPRO (base própria). O parecer DEVE informar isso ao cliente com transparência (referência de mercado por falta de comparativos ativos na localidade), SEM inventar comparáveis nem citar anúncios específicos.' : ''}
${mercado?.fonteEstimativa === 'base_propria' ? '\n- ORIGEM DOS COMPARÁVEIS: base própria BidPro. São anúncios REAIS do mesmo tipo já capturados nesta praça, cada um com fonte e mês de referência, e não uma pesquisa feita agora. Diga isso ao cliente com naturalidade e transparência (a base é recente e do mesmo recorte), e trate as datas dos comparáveis como o que são: o retrato do período, não do minuto.' : ''}
- Preço médio/m² (${mercado?.fonteEstimativa === 'indice_bidpro' ? 'Índice BidPro, base própria' : mercado?.fonteEstimativa === 'base_propria' ? 'mediana dos comparáveis da base própria' : 'média dos anúncios'}): R$ ${brl(mercado?.precoMedioM2)}
${mercado?.avaliacaoDefasada ? `- ⚠️ AVALIAÇÃO DO LEILÃO DEFASADA: a avaliação equivale a R$ ${brl(mercado.avaliacaoDefasada.avalM2)}/m², contra R$ ${brl(mercado.avaliacaoDefasada.compM2)}/m² dos comparáveis, e a área de ${brl(mercado.avaliacaoDefasada.areaUsada)} m² é sustentada pelo próprio lote (${mercado.avaliacaoDefasada.motivos.join('; ')}). O valor de mercado usa os comparáveis com fator de área ${String(mercado.avaliacaoDefasada.fatorArea).replace('.', ',')} (NBR 14653-2: unidade grande vende por m² menor que as pequenas). Explique isso ao cliente; trate a avaliação como possivelmente antiga e recomende vistoria/opinião de corretor local antes do lance, dada a diferença.` : ''}
${mercado?.areaAlerta ? `- ⚠️ ÁREA NÃO CONFIRMADA: os ${brl(mercado.areaAlerta.areaUsada)} m² do anúncio são provavelmente ÁREA TOTAL (com áreas comuns/terreno), NÃO privativa — a R$ ${brl(mercado.areaAlerta.compM2)}/m² dos comparáveis, a avaliação corresponde a cerca de ${brl(mercado.areaAlerta.areaPrivativaImplicita)} m² privativos. NUNCA chame essa metragem de "área privativa" nem multiplique o R$/m² por ela; o valor de mercado foi ancorado na avaliação. Diga isso ao cliente e recomende confirmar a área privativa na matrícula antes do lance.` : ''}
- Aluguel médio: R$ ${brl(mercado?.aluguelMedio)} · Yield: ${(mercado?.yieldBruto || 0).toFixed(2)}% bruto / ${(mercado?.yieldLiquido || 0).toFixed(2)}% líquido
${mercado?.referenciaFipeZap?.encontrado ? `- Referência FipeZAP (${mercado.referenciaFipeZap.localidade || inp.cidade || ''}, ${mercado.referenciaFipeZap.mesReferencia || 'recente'}): R$ ${brl(mercado.referenciaFipeZap.precoMedioM2)}/m² · valorização 12m: ${(Number(mercado.referenciaFipeZap.valorizacao12m) || 0).toFixed(1)}%. Compare com a média dos anúncios acima: se divergirem muito, comente e use a mais conservadora na defesa.` : ''}
${mercado?.indiceBidPro && (Number(mercado.indiceBidPro.venda_m2) > 0 || Number(mercado.indiceBidPro.aluguel_m2) > 0) ? `- Índice BidPro (nossa base própria por microrregião, nível ${mercado.indiceBidPro.nivel})${Number(mercado.indiceBidPro.venda_m2) > 0 ? `: venda R$ ${brl(mercado.indiceBidPro.venda_m2)}/m²` : ''}${Number(mercado.indiceBidPro.aluguel_m2) > 0 ? ` · locação R$ ${brl(mercado.indiceBidPro.aluguel_m2)}/m²/mês` : ''}. Referência interna independente (venda e locação), consolidada das análises da plataforma — use como sanity-check adicional junto ao FipeZAP.` : ''}
${mercado?.valorizacao?.serie?.length >= 2 ? `- Valorização BidPro (${inp.cidade || ''}, venda R$/m² por ano, base própria): ${mercado.valorizacao.serie.map(p => `${p.ano}: R$ ${brl(p.m2)}`).join(' · ')}. Variação no período: ${Number(mercado.valorizacao.valorizacao_periodo_pct).toFixed(1)}% (${Number(mercado.valorizacao.valorizacao_aa_pct).toFixed(1)}% a.a.). Use como leitura de TENDÊNCIA da microrregião (amostras podem ser poucas nos anos iniciais).` : ''}
${(() => {
  const c = mercado?.classificacaoIntencao;
  if (!c || !c.algum) return '';
  const bons = [];
  if (c.revenda) bons.push(`REVENDA — ${c.motivos.revenda}`);
  if (c.locacao) bons.push(`LOCAÇÃO — ${c.motivos.locacao}`);
  if (c.temporada) bons.push(`TEMPORADA — ${c.motivos.temporada}`);
  return `ADEQUAÇÃO POR OBJETIVO (CLASSIFIQUE e DEFENDA no parecer para quais objetivos este imóvel é bom — pode ser um, dois ou os três): ${bons.join(' | ')}. Na seção de posicionamento/defesa, diga EXPLICITAMENTE se o imóvel é bom para REVENDA, LOCAÇÃO e/ou TEMPORADA, usando esses argumentos.${c.temporada ? ' Para TEMPORADA, sustente a ATRATIVIDADE TURÍSTICA da cidade (demanda de alta temporada, ocupação, perfil do público) como diferencial de renda frente à locação tradicional.' : ''}`;
})()}
${mercado?.comentario ? `- Leitura de mercado: ${mercado.comentario}` : ''}
${blocoSocio(mercado?.socio, inp.cidade)}

AQUISIÇÃO E RETORNO:
- Lance SEM disputa (lance base): R$ ${brl(inp.valorArrematacao)}
${Number(inp.valorMercado) > 0
  // SEM valor de mercado NÃO existe retorno: lucro e ROI sairiam de uma venda por zero
  // (o "prejuízo integral" que reprovava imóveis bons). Nesse caso o parecer diz que a
  // referência não foi estimada, em vez de imprimir um número que não significa nada.
  ? `- Lance MÁXIMO COM disputa (preserva o piso de lucro): R$ ${brl(inp._teto)}
- Capital total aportado: R$ ${brl(m.capitalMobilizado)}
- Lucro/Economia estimada: R$ ${brl(m.lucro)}
- Retorno (ROI/ROE): ${(m.roi || 0).toFixed(2)}%`
  : `- Capital total aportado: R$ ${brl(m.capitalMobilizado)}
- ATENÇÃO: a pesquisa NÃO conseguiu estimar o valor de mercado desta unidade. NÃO calcule
  nem cite lucro, ROI, ROE ou teto de lance neste parecer, e NÃO trate a ausência de
  referência como prejuízo. Informe com transparência que a referência de mercado não foi
  estimada nesta rodada, apresente apenas os CUSTOS da operação e oriente o cliente a
  confirmar o valor de mercado antes de definir o lance.`}
OBSERVAÇÕES: ${inp.observacoes || 'Sem observações adicionais'}
${debitos}

REGRA DE VIABILIDADE:
${usoProprio
  ? '- Como é USO PRÓPRIO, o piso de 30% de lucro NÃO se aplica. O foco é a ECONOMIA frente ao valor de mercado (quanto o comprador economiza ao adquirir no leilão em vez de no mercado). Defenda a aquisição pela economia e adequação ao uso.'
  : '- A operação só é VIÁVEL com no mínimo 30% de lucro líquido. Avalie SEM DISPUTA (lance base) e COM DISPUTA (até o lance máximo que ainda preserva 30%).'}

Escreva em português formal, texto simples (sem markdown/asteriscos e SEM travessão "—"; use vírgula, ponto ou dois-pontos, pois o travessão dá cara de texto gerado por IA e reduz a confiança do cliente). Estruture com "§ SEÇÃO:":
§ SEÇÃO: POSICIONAMENTO ESTRATÉGICO (mercado × valor de aquisição; desconto real frente ao mercado)
${mercado?.classificacaoIntencao?.algum ? '§ SEÇÃO: ADEQUAÇÃO POR OBJETIVO (diga para QUAIS objetivos o imóvel é bom, entre Revenda, Locação e Temporada, podendo ser mais de um, com o porquê de cada; sendo cidade turística, DEFENDA a temporada como diferencial de renda)' : ''}
§ SEÇÃO: CENÁRIOS DE LANCE (sem disputa e com disputa; até onde dá para subir o lance mantendo ${usoProprio ? 'a economia' : 'o piso de 30%'})
§ SEÇÃO: PROJEÇÃO DE RENTABILIDADE (projeção de 12 MESES considerando o pagamento em parcelas até a revenda; deixe claro que VENDER ANTES dos 12 meses AUMENTA o lucro; cite ROI/ROE, yield de locação como alternativa e payback)${(debitos || inp._laudo?.debitos) ? '\n§ SEÇÃO: DÉBITOS E ENCARGOS ASSUMIDOS (liste os débitos informados que entram como custo; diga se constam na documentação do lote; para os que não constarem, aponte as referências de onde obter/confirmar; inclua o que o laudo de avaliação mencionar, se houver)' : ''}
§ SEÇÃO: DEFESA DA OPERAÇÃO (argumentos objetivos de por que ${usoProprio ? 'a compra para uso compensa' : 'o investimento compensa'})
§ SEÇÃO: CONCLUSÃO E RECOMENDAÇÃO

IMPORTANTE — SE NÃO HOUVER VIABILIDADE${usoProprio ? ' (economia irrelevante frente ao mercado)' : ' (lucro abaixo de 30%)'}:
seja DIRETO e CURTO. Explique objetivamente O PORQUÊ (ex.: preço de aquisição próximo do
mercado, custos elevados, margem insuficiente) e recomende NÃO avançar. Não alongue o relatório.`;
}

export default async function handler(req, res) {
  if (await pedidoRepetido(req, 'gerar-analise')) { res.status(409).json(CORPO_REPETIDO); return; } // comando repetido pela rede/navegador (30/10)
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  // REGERAÇÃO AUTOMÁTICA (regenerar-relatorios-cron): reprocessa relatório com vício,
  // com orçamento fresco. Autentica pelo CRON_SECRET (não passa por getUser nem cota).
  const isCron = isCronAuthorized(req);
  let user;
  if (isCron) {
    if (!req.body?.paraUserId) { res.status(400).json({ error: 'paraUserId obrigatório no cron' }); return; }
    user = { id: String(req.body.paraUserId) };
  } else {
    user = await getUser(req);
    if (!user) { res.status(401).json({ error: 'Não autenticado' }); return; }
  }
  if (!CLAUDE_KEY) { res.status(500).json({ error: 'CLAUDE_KEY ausente' }); return; }
  if (!SUPABASE_URL || !SERVICE_KEY) { res.status(500).json({ error: 'Supabase não configurado' }); return; }

  const body = req.body || {};
  const { imovelId, titulo, cidade, estado, imovel, mercadoInputs, parecerInputs } = body;
  if (!imovelId || !mercadoInputs) { res.status(400).json({ error: 'imovelId e mercadoInputs obrigatórios' }); return; }
  // Defesa contra chamada direta (bypassando o gate da tela, Analise.jsx) e contra o cron de
  // regeneração insistir em algo que nunca vai se resolver sozinho: sem endereço NEM cidade,
  // o pipeline de mercado (semearIndiceBidPro/centralIndiceRegiao/lerIndiceBidPro) falha mudo
  // e devolve relatório incompleto em vez de abortar — achado do ritual de 11/09.
  //
  // 15/09: cliente top2 (Neuma Nogueira) travou 14x nesse gate com um lote que TEM endereço e
  // cidade no banco desde a criação — o front (Analise.jsx) mandou os dois campos vazios por
  // alguma race de estado não reproduzida ao vivo. Em vez de confiar cegamente no que o cliente
  // mandou, quando vier vazio busca a linha real do imóvel antes de recusar — o dado de origem
  // é o banco, não o que o navegador conseguiu montar.
  if (!String(mercadoInputs.endereco || '').trim() && !String(mercadoInputs.cidade || '').trim()) {
    try {
      const rImv = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=endereco,cidade&limit=1`);
      if (rImv.ok) {
        const [rowImv] = await rImv.json();
        if (rowImv && (String(rowImv.endereco || '').trim() || String(rowImv.cidade || '').trim())) {
          mercadoInputs.endereco = mercadoInputs.endereco || rowImv.endereco || '';
          mercadoInputs.cidade = mercadoInputs.cidade || rowImv.cidade || '';
        }
      }
    } catch { /* segue para a recusa abaixo se a busca falhar */ }
  }
  if (!String(mercadoInputs.endereco || '').trim() && !String(mercadoInputs.cidade || '').trim()) {
    res.status(422).json({ error: 'Imóvel sem endereço/cidade — não é possível avaliar o mercado.' }); return;
  }

  // Geração EM NOME DE (admin/analista ao atribuir um arremate manual): grava sob o
  // CLIENTE (para o relatório pertencer a ele) e não cobra cota — atribuição
  // administrativa gratuita. Só admin/analista pode; senão ignora e usa o próprio.
  let ownerId = user.id, onBehalf = false;
  if (body.paraUserId && body.paraUserId !== user.id) {
    try {
      const [p] = await (await sb(`perfis?id=eq.${user.id}&select=role&limit=1`)).json();
      if (p && (p.role === 'admin' || p.role === 'analista')) { ownerId = String(body.paraUserId); onBehalf = true; }
    } catch { /* mantém o próprio */ }
  }
  // COFRE DO LEILOEIRO (25/10): quem decide se o relatório leva o LINK do edital/matrícula é o papel do DONO do
  // relatório (em nome de: o cliente, não o admin que gerou; cron: o paraUserId). Fail-closed: getUserRoleById
  // devolve null em falha de leitura e null não vê. Aplicado antes de GRAVAR e de RESPONDER — cobre também o
  // result reaproveitado de outro usuário (mercadoRecente), que pode trazer o link lido para um pagante.
  const donoVeLeiloeiro = podeVerLeiloeiro(await getUserRoleById(ownerId));

  // Data do leilão (para a regra de limpeza: 15 dias após o leilão sem arrematar).
  const rawData = imovel?.dataLeilao || parecerInputs?.d?.dataLeilao || null;
  const dataLeilao = dataLeilaoIso(rawData); // dd/mm/aaaa do edital NÃO é mm/dd (ver api/_data-br.js)
  // LOTE MANUAL (05/10): o texto dos anexos fica guardado com a análise (api/_docs-manuais.js) — é dele
  // que a tela reabre e o documental relê. A regeração pelo cron não manda os docs: preserva os gravados.
  let docsManuais = [];
  { // qualquer id: o lote manual vira lote da base (uuid) — ver api/lote-manual.js
    docsManuais = docsManuaisSaneados(body.docsManuais);
    if (!docsManuais.length) {
      try {
        const rIn = await sb(`analises_mercado?user_id=eq.${ownerId}&imovel_id=eq.${encodeURIComponent(String(imovelId))}&select=inputs&limit=1`);
        if (!rIn.ok) throw new Error(`HTTP ${rIn.status}`);
        docsManuais = docsManuaisSaneados((await rIn.json())?.[0]?.inputs?.docsManuais);
      } catch (e) { console.warn('[mercado] docs do lote manual não lidos:', e?.message); }
    }
  }
  const base = { user_id: ownerId, imovel_id: String(imovelId), titulo: titulo || null, cidade: cidade || null, estado: estado || null, imovel: imovel || null, inputs: { mercadoInputs, parecerInputs, ...(docsManuais.length ? { docsManuais } : {}) }, data_leilao: dataLeilao };

  // ── SEM MATRÍCULA → não gera e não cobra (dono, 04/11) ─────────────────────
  // Antes da cota e da IA: o ponto é não gastar. Ficam de fora só a geração EM NOME DE cliente
  // (atribuição de arremate pela equipe) e a regeração pós-arremate do cron — ali o lote já foi
  // comprado e o relatório serve ao acompanhamento.
  if (!onBehalf && !(isCron && body.posArremate === true)) {
    const temMat = await matriculaDisponivel(imovelId, docsManuais);
    if (temMat === null) {
      res.status(503).json({ error: 'Não consegui conferir agora se o lote tem a matrícula. Tente de novo em instantes; nada foi cobrado.', motivo: 'matricula_nao_conferida' });
      return;
    }
    if (!temMat) {
      res.status(422).json({ error: 'O relatório mercadológico só é gerado com a matrícula do imóvel. Anexe a matrícula do lote para gerar; nada foi cobrado.', motivo: 'sem_matricula' });
      return;
    }
  }

  // ── LOTE COM VÁRIOS IMÓVEIS → não gera e não cobra (dono, 05/12) ─────────────
  // O relatório avalia UM imóvel (comparáveis do tipo, na cidade do lote, R$/m² × área). No Freitas 8177/5 (casa em
  // Santana de Parnaíba + escritório no Alphaville, R$ 4 mi num lance) ele avaliaria só a casa contra o lance do
  // conjunto e daria "sobrepreço" falso. `qtd_imoveis` vem do gatilho trg_imovel_qtd_imoveis. Mesmas exceções da
  // matrícula: em nome de cliente (equipe) e pós-arremate seguem. Falha de leitura NÃO bloqueia (log e segue): aqui
  // o "não" só existe quando o lote DECLARA vários imóveis, e o lote manual (id não-uuid) nunca tem a coluna.
  if (!onBehalf && !(isCron && body.posArremate === true) && /^[0-9a-f-]{36}$/i.test(String(imovelId))) {
    try {
      const rq = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=qtd_imoveis&limit=1`);
      if (!rq.ok) throw new Error(`HTTP ${rq.status}`);
      const qtd = Number((await rq.json())?.[0]?.qtd_imoveis) || 0;
      if (qtd > 1) {
        res.status(422).json({ error: `Este lote vende ${qtd} imóveis num lance só, e o relatório automático avalia um imóvel por vez. Fale com a equipe para a análise do conjunto; nada foi cobrado.`, motivo: 'varios_imoveis', qtdImoveis: qtd });
        return;
      }
    } catch (e) { console.warn('[mercado] qtd_imoveis não conferida (segue):', e?.message || e); }
  }

  // ── LEILÃO JÁ ENCERRADO → não gera e não cobra (regra do dono, 07/08) ───────
  // "não vale, pois já passou a data de arrematar". Checado ANTES da cota: o ponto do gate é
  // justamente não consumir. Considera a 2ª praça e usa a data do ACERVO (a do cliente entra só
  // como reforço); sem data confiável, deixa passar — ver api/_leilao-encerrado.js.
  {
    const lz = await leilaoEncerrado(sb, imovelId, rawData);
    // Pós-arremate (15/10, dono: relatórios dos casos do Rafael e do Matheus): o servidor gera em nome do
    // cliente que JÁ arrematou — o relatório serve ao acompanhamento e ao aprendizado, não a um lance.
    const posArremateCron = isCron && body.posArremate === true;
    if (lz.encerrado && !posArremateCron && !(await ehEquipe(sb, user.id))) { // equipe gera p/ proposta pós-leilão (ehEquipe)
      res.status(422).json(respostaLeilaoEncerrado(lz.ultimaData));
      return;
    }
  }

  // ── Cota NO SERVIDOR (anti-abuso do custo de IA) ────────────────────────────
  // A cota é consumida aqui (onde o custo ocorre), não mais só no cliente — que
  // podia ser burlado chamando esta API direto. Cobra apenas em análise NOVA
  // deste imóvel para este usuário; re-gerar/atualizar o mesmo imóvel não recobra
  // (espelha o "isNovo" do cliente). Falha na checagem não trava quem tem direito.
  let cota = null;
  let cobrarCredito = false; // cota mensal esgotada → esta geração será cobrada do crédito
  let primeiraDoDono = false; // 1º relatório deste usuário para o lote (regerar o próprio nunca reaproveita o de outro)
  try {
    const rj = await sb(`analises_mercado?user_id=eq.${ownerId}&imovel_id=eq.${encodeURIComponent(String(imovelId))}&status=eq.concluida&select=imovel_id&limit=1`);
    // 18/10 (bug bounty): sem checar .ok, um 4xx/5xx virava "análise nova" e cobrava cota numa re-geração
    // que é grátis. Leitura falhou → não cobra (mesma regra de "falha na checagem não trava quem tem direito").
    const jaConcluida = rj.ok ? await rj.json().catch(() => null) : null;
    if (!rj.ok) console.error('[gerar-analise] checagem de análise existente falhou: HTTP', rj.status, '— não cobra cota');
    const isNovo = rj.ok && !(Array.isArray(jaConcluida) && jaConcluida.length);
    primeiraDoDono = isNovo;
    if (isNovo && !onBehalf && !isCron) {
      const rc = await sb('rpc/consumir_analise_por', { method: 'POST', body: JSON.stringify({ p_user_id: user.id }) });
      cota = await rc.json().catch(() => null);
      if (cota && cota.ok === false) {
        // Cota mensal do plano acabou → tenta CRÉDITO. Pré-autoriza com uma estimativa
        // conservadora do mercadológico (debitar_credito nunca deixa o saldo negativo).
        const EST_MERCADO_MICRO = 1200000; // ~US$1,20 (busca web + tokens)
        const pode = await sb('rpc/pode_debitar', { method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_custo_micro_estimado: EST_MERCADO_MICRO }) });
        const podeCredito = await pode.json().catch(() => false);
        if (podeCredito === true) {
          cobrarCredito = true;
        } else {
          res.status(402).json({ error: cota.erro === 'amostra_esgotada' ? 'Os relatórios fazem parte do Investidor Pro. Assine ou use créditos para gerar este relatório.' : 'Sua cota mensal de relatórios mercadológicos acabou. Recarregue créditos para gerar relatórios adicionais.', motivo: 'sem_credito', cota });
          return;
        }
      }
    }
  } catch { /* checagem de cota nunca bloqueia quem tem direito */ }
  _custoMicroReq = 0; // zera o acumulador de custo desta geração (cobrança por crédito)

  // NADA MUDOU DESDE O ÚLTIMO (25/12): devolve o pronto em vez de pagar a IA de novo. "Refazer mesmo assim" manda `refazer`.
  if (!isCron && !primeiraDoDono && body.refazer !== true) {
    const pronto = await relatorioSemMudanca(sb, { tabela: 'analises_mercado', ownerId, imovelId, mercadoInputs, parecerInputs, docsManuais });
    if (pronto) {
      if (!donoVeLeiloeiro) limparLeiloeiroDoRelatorio(pronto.result);
      await logAtividade(ownerId, 'relatorio_sem_mudanca', 'Mercadológico: pedido para refazer sem nada novo, relatório pronto devolvido (sem IA)', { imovelId: String(imovelId), em: pronto.em });
      res.status(200).json({ ok: true, result: pronto.result, cota: null, mercadoVazio: pronto.result?.mercadoVazio === true, semMudanca: true, geradoEm: pronto.em });
      return;
    }
  }

  // ── RELATÓRIO QUE OUTRO USUÁRIO JÁ GEROU (06/12, dono: "economizaria o uso da IA") ──────────
  // Depois dos gates e da cota (o cliente recebe um relatório, como num clique normal), antes de qualquer IA. Só no 1º
  // relatório do usuário para o lote, fora do cron e da equipe, sem documentos anexados à mão, e só quando o formulário
  // e o perfil dele são IGUAIS aos de quem gerou — senão o parecer seria outro. Regras em api/_reuso-relatorio.js.
  if (primeiraDoDono && !isCron && !onBehalf && !docsManuais.length) {
    const outro = await mercadoDeOutroUsuario(sb, { imovelId, ownerId, mercadoInputs, parecerInputs, donoVeLeiloeiro, podeVer: podeVerLeiloeiro });
    if (outro) {
      const result = copiaParaReuso(outro.result, outro.em);
      if (!donoVeLeiloeiro) limparLeiloeiroDoRelatorio(result);
      try {
        await upsertAnalise({ ...base, status: 'concluida', erro: null, result });
        await logAtividade(ownerId, 'relatorio_mercado_ok', `Reaproveitado de relatório gerado em ${String(outro.em).slice(0, 10)} (sem IA)`,
          { imovelId: String(imovelId), cidade: cidade || null, reaproveitadoDeOutro: true, valorMercado: result.valorMercado || null, ator: user.id });
        await registrarCustoGeracao('mercadologico', { userId: ownerId, imovelId: String(imovelId), custoMicro: 0, ok: true,
          meta: { cidade: cidade || null, reaproveitado: true, reaproveitadoDeOutro: true, evento: 'relatorio_mercado_ok' } });
        console.log('[gerar-analise] reaproveitado de outro usuário', JSON.stringify({ imovel: String(imovelId), em: outro.em }));
        res.status(200).json({ ok: true, result, cota, mercadoVazio: false, reaproveitadoDeOutro: true });
        return;
      } catch (e) {
        // Gravar a cópia falhou: segue a geração normal (com IA) — o cliente não fica sem relatório.
        console.error('[gerar-analise] cópia do relatório de outro usuário não gravada — gera com IA:', e?.message || e);
      }
    }
  }

  // ORÇAMENTO DE TEMPO GLOBAL (< maxDuration 300s). Toda etapa cara (edital, busca de mercado,
  // parecer) é limitada ao tempo RESTANTE — nunca inicia uma chamada que não caberia antes do
  // corte da Vercel. Foi o que resolveu o timeout: antes, o anthropicFetch com retries:1 podia
  // rodar 2×200s por chamada (+ um retry por "sem amostras") e estourar o deadline de 270s;
  // agora cada busca é 1 tentativa (retries:0) com timeout = tempo restante e o retry só ocorre
  // se couber. O deadline vira BACKSTOP (não mais a 1ª linha de defesa).
  const T0 = Date.now();
  const HARD_MS = 285000; // < maxDuration 300s, deixa ~15s p/ gravar 'erro'/'concluida' e responder
  const restante = () => HARD_MS - (Date.now() - T0);

  // Confirmação sob demanda dos VALORES (avaliação + lance mínimo) consultando EDITAL/MATRÍCULA/
  // ANEXOS (não só a página do lote) — corrige avaliação zerada e valor sentinela; o que não
  // confirmar vira anomalia. Limitada a uma fração do orçamento p/ não roubar tempo do mercado.
  try { await garantirValores(String(imovelId), Date.now() + Math.min(30000, Math.max(0, restante() - 235000))); } catch { /* nunca bloqueia o relatório */ }

  // LAUDO DE AVALIAÇÃO — confronta o card com o documento, mesmo quando o card já tem valor
  // (ver comentário da função). Roda logo em seguida, mesmo orçamento restante — é 1 fetch +
  // 1 leitura de PDF, best-effort.
  let laudoInfo = null;
  const coletaLaudo = { existe: false, lido: false, tecnico: null };
  try { laudoInfo = await lerLaudoAvaliacao(String(imovelId), Date.now() + Math.min(20000, Math.max(0, restante() - 215000)), coletaLaudo); } catch { /* nunca bloqueia o relatório */ }

  // EXTRATO DO EDITAL (determinístico, SEM await): praças com valores/datas, forma de
  // pagamento e avaliação lidas do DOCUMENTO do lote (pdf-parse + regex, sem IA). Roda
  // EM PARALELO com a busca de mercado (60-190s de espera de rede) e é colhido com race
  // curto antes das projeções — o mercadológico passa a usar o edital como fonte de
  // verdade da MELHOR PRAÇA e das condições de pagamento, sem alongar a geração.
  const extratoEditalP = extratoEdital(String(imovelId), { deadline: Date.now() + Math.min(60000, Math.max(15000, restante() - 90000)) }).catch(() => null);

  // METRAGEM DA MATRÍCULA (determinístico + cache, SEM IA — pedido do dono 05/08: casos
  // documentados de divergência anúncio×matrícula): roda em paralelo como o extrato do
  // edital e é colhida no bloco de área. Sem depender do laudo documental ter rodado.
  const extratoMatriculaP = extratoMatricula(String(imovelId), { deadline: Date.now() + Math.min(45000, Math.max(12000, restante() - 100000)) }).catch(() => null);

  // FOTOS, DESCRIÇÃO E DEMAIS ANEXOS (23/12, dono: ler tudo o que o leiloeiro fornece). Em paralelo com as duas de cima.
  const leituraAnuncioP = (async () => {
    const r = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=id,link_foto,fotos,descricao,anexos,link_matricula,link_edital&limit=1`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const [im] = await r.json();
    return im ? lerAnuncio(im, { deadline: Date.now() + Math.min(45000, Math.max(12000, restante() - 100000)) }) : null;
  })().catch((e) => { console.warn('[leitura-anuncio] não leu o lote:', e?.message || e); return null; });

  // LEITURA ÚNICA (23/12, dono): matrícula, edital, regras e anexos lidos NA ÍNTEGRA em outra função, sem disputar o
  // tempo deste relatório. O que ficar pronto entra no parecer; tudo fica guardado para o documental não reler.
  const leituraDocsP = pedirLeitura(imovelId, { rapida: true });

  // Triangula o imóvel-alvo (endereço+CEP+IBGE, grátis) se a coord for imprecisa — âncora do raio
  // de 250m/1km. Grava a coord melhor (durável). Time-boxed; roda ANTES da busca para o recorte por
  // raio já usar a âncora certa. Só re-geocodifica os ~27% imprecisos (os precisos passam direto).
  try {
    const anc = await ancorarImovel(String(imovelId), Date.now() + Math.min(12000, Math.max(0, restante() - 225000)));
    if (anc?.alterado) console.log('[ancora]', JSON.stringify({ imovel: String(imovelId), nivel: anc.nivel }));
  } catch { /* nunca bloqueia o relatório */ }

  // ENDEREÇO RICO PARA A BUSCA (pedido do dono: "o endereço não foi consultado na documentação/
  // descrição — impacta a precisão"). O scraper às vezes deixa `endereco` com LIXO ("praça Valor
  // inicial R$…") e o BAIRRO real fica só no TÍTULO/descrição (ex.: MEGA: "Apartamento 59 m² -
  // Vila Nossa Senhora de Fátima - Guarulhos - SP"). Aqui, no SERVIDOR, montamos o melhor endereço
  // (rua válida + bairro do título + cidade/UF) + nome do condomínio, para o Nível 1/2 da busca não
  // ficar genérico ("cidade"). Best-effort; nunca bloqueia.
  let enderecoGenerico = false; // sem rua E sem bairro conhecidos → o edital pode completar
  // DIVERGÊNCIA DE LOCALIZAÇÃO ENTRE DOCUMENTOS (20/09, pedido do dono — caso real do Marcos:
  // matrícula/card apontavam um endereço; o laudo do perito, no mesmo lote, descrevia um
  // imóvel em OUTRA localidade — erro de averbação ou erro do próprio perito, não erro de
  // captura). A matrícula NÃO é automaticamente a fonte certa nesses casos; por isso o
  // desempate abaixo usa a PRECISÃO da geocodificação (grátis) como critério objetivo, e
  // quando não dá pra desempatar com segurança, os DOIS candidatos ficam registrados em vez
  // de escolher às cegas — exposta ao parecer via `pInp._divergencia` mais abaixo.
  let divergenciaLocalizacao = null;
  let descricaoImovel = null; // usada adiante pela soma de áreas de lote com vários bens
  let fichaCefPre = null; // nº da matrícula na ficha da Caixa: confere se a matrícula lida é deste lote
  let areaAcervoPre = 0; // área do anúncio no acervo — o edital só preenche quando ela também é 0
  try {
    const [imA] = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=endereco,bairro,cidade,estado,titulo,descricao,nomecondominio,fonte,situacao_geo,restricoes_geo,area_m2,tipo,ficha_cef&limit=1`)).json();
    descricaoImovel = imA?.descricao || null;
    fichaCefPre = imA?.ficha_cef || null;
    areaAcervoPre = Number(imA?.area_m2) || 0;
    // TIPO GENÉRICO (15/10, SUBLIME Vila Sônia): a tela mandou "outros" (estado antigo do lote) e o acervo já
    // dizia "apartamento". O tipo orienta os comparáveis — vale o específico do acervo.
    if (mercadoInputs && /^(outros|imovel|)$/i.test(String(mercadoInputs.tipoImovel || '').trim()) && imA?.tipo && !/^(outros|imovel)$/i.test(imA.tipo)) {
      mercadoInputs.tipoImovel = imA.tipo;
      if (parecerInputs?.d && /^(outros|imovel|)$/i.test(String(parecerInputs.d.tipo || ''))) parecerInputs.d.tipo = imA.tipo;
    }
    // "RURAL" PELO NOME DO LUGAR (15/10, Fazenda Tamboré Residencial 2): lote gravado rural antes da
    // correção do normalizarTipo chega aqui com tipo rural e o mercado sai por HECTARE. Se o texto do
    // lote, relido com a régua atual, diz unidade urbana, vale ela (só abaixo de 1 ha).
    if (mercadoInputs && /^rural$/i.test(String(mercadoInputs.tipoImovel || '')) && imA?.titulo) {
      const tipoTexto = normalizarTipo(`${imA.titulo} ${imA.descricao || ''}`);
      const areaR = Number(mercadoInputs.areaTerrenoM2) || Number(mercadoInputs.areaM2) || Number(imA.area_m2) || 0;
      if (tipoTexto !== 'rural' && tipoTexto !== 'imovel' && areaR > 0 && areaR < 10000) {
        mercadoInputs.tipoImovel = tipoTexto;
        if (parecerInputs?.d && /^rural$/i.test(String(parecerInputs.d.tipo || ''))) parecerInputs.d.tipo = tipoTexto;
        try { await registrarAnomalia('tipo_rural_por_nome', imA.fonte || null, String(imovelId), 'tipo', `Lote gravado rural; o texto diz "${tipoTexto}" ("fazenda" é nome do lugar).`, true); }
        catch (e) { console.warn('[analise] anomalia tipo_rural_por_nome:', e?.message); }
      }
    }
    // ÁREA FORA DE ESCALA (15/10, SUBLIME Vila Sônia): o acervo tinha 90,0485 m² (área privativa da
    // matrícula, 4 casas decimais) e o relatório chegou com 485 m² — "90,0485" lido como "485". O
    // relatório inteiro saiu sem valor de mercado. Quando a área recebida está a mais de 3× (para mais ou
    // para menos) da do acervo, vale a do acervo — a matrícula, se lida adiante, continua mandando.
    {
      const aIn = Number(mercadoInputs?.areaM2) || 0;
      if (areaAcervoPre >= 5 && aIn > 0 && (aIn / areaAcervoPre > 3 || areaAcervoPre / aIn > 3)) {
        console.warn('[area] informada fora de escala — usando a do acervo', JSON.stringify({ imovel: String(imovelId), informada: aIn, acervo: areaAcervoPre }));
        mercadoInputs.areaM2 = Math.round(areaAcervoPre * 100) / 100;
        if (parecerInputs?.d && Number(parecerInputs.d.areaM2) === aIn) parecerInputs.d.areaM2 = mercadoInputs.areaM2;
      }
    }
    if (imA && mercadoInputs) {
      const lixo = /valor\s*inicial|lance\s*m[íi]nimo|avalia[çc]|r\$|^\s*\d+\s*$/i;
      const ruaOk = (e) => { const s = String(e || '').trim(); return s.length >= 6 && /[a-zà-ú]{3}/i.test(s) && !lixo.test(s); };
      const cid = imA.cidade || cidade || '';
      const est = imA.estado || estado || '';
      let bairro = String(imA.bairro || '').trim();
      if (!bairro && imA.titulo) { // extrai o bairro do título: "Tipo 00 m² - BAIRRO - Cidade - UF"
        const segs = String(imA.titulo).split(/\s+[-–—]\s+/).map(s => s.trim()).filter(Boolean);
        const ehTipoArea = (s) => /m²|m2|apartamento|casa|terreno|\blote\b|sala|loja|gal[pnã]|comercial|ch[aá]cara|s[íi]tio|fazenda|vaga|garagem|im[óo]vel|\d/i.test(s);
        const cand = segs.find(s => s && !ehTipoArea(s) && _norm(s) !== _norm(cid) && !/^[a-z]{2}$/i.test(s));
        if (cand) bairro = cand;
      }
      let rua = ruaOk(imA.endereco) ? String(imA.endereco).trim() : '';
      let cidFinal = cid;
      // MATRÍCULA JÁ NO BANCO, LIDA AGORA, DE GRAÇA (20/09, achado real: terreno "Gênesis II"
      // em Barueri/SP). `imA.descricao` às vezes JÁ TEM o texto completo da matrícula (o
      // scraper colou) — sem precisar buscar PDF nenhum. Esse texto dizia "situado na Alameda
      // das Guaraunas... loteamento denominado RESIDENCIAL E COMERCIAL GÊNESIS II... Município
      // de Santana de Parnaíba", e NADA disso era lido: `endereco` no card era "Alameda lberica"
      // (rua ERRADA, mas passava no `ruaOk` por ter cara de rua válida — o teste é de FORMATO,
      // não de correção), `cidade` era "São Paulo" (nunca conferida contra o documento) e
      // `nomecondominio` ficava vazio. A busca de comparáveis procurava em "São Paulo" por uma
      // rua que não existe lá — zero chance de achar os 3 anúncios reais que o dono achou no
      // Google em segundos, todos publicados sob "Gênesis II".
      // A matrícula é a fonte MAIS autoritativa para estes 3 campos — quando ela contradiz o
      // card, ela vence, e a divergência de cidade vira anomalia (mesmo padrão de
      // `avaliacao_diverge_laudo`) + correção no acervo, porque cidade errada atrapalha todo
      // relatório futuro deste lote, não só este.
      const doDescricao = extrairEnderecoMatricula(imA.descricao);
      if (doDescricao?.municipio && _norm(doDescricao.municipio) !== _norm(cid)) {
        cidFinal = doDescricao.municipio;
        console.log('[cidade-diverge-matricula]', JSON.stringify({ imovel: String(imovelId), card: cid, matricula: doDescricao.municipio }));
        try {
          await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ cidade: doDescricao.municipio }) });
          await registrarAnomalia('cidade_diverge_matricula', imA.fonte || null, String(imovelId), 'cidade',
            `Card mostrava "${cid}"; a própria matrícula (já no acervo) diz "Município de ${doDescricao.municipio}". Corrigido no acervo.`);
        } catch { /* best-effort — a busca abaixo já usa cidFinal mesmo se o PATCH falhar */ }
      }
      if (doDescricao?.logradouro && _norm(doDescricao.logradouro) !== _norm(rua)) rua = doDescricao.logradouro;
      if (doDescricao?.loteamento && !imA.nomecondominio) {
        imA.nomecondominio = doDescricao.loteamento; // usado logo abaixo, e evita reprocessar a mesma extração
        try { await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ nomecondominio: doDescricao.loteamento }) }); } catch { /* best-effort */ }
      } else if (doDescricao?.loteamento && imA.nomecondominio && _norm(doDescricao.loteamento) !== _norm(imA.nomecondominio)) {
        // Achado do dono: "informar um endereço e na documentação informar um condomínio que
        // não corresponde ao endereço" já aconteceu de verdade. Pode ser o MESMO empreendimento
        // com grafia diferente — por isso NÃO sobrescreve às cegas; só sinaliza para revisão
        // humana, mesmo princípio de "informar a divergência" do bloco de localização abaixo.
        console.log('[condominio-diverge-matricula]', JSON.stringify({ imovel: String(imovelId), card: imA.nomecondominio, matricula: doDescricao.loteamento }));
        try {
          await registrarAnomalia('condominio_diverge_matricula', imA.fonte || null, String(imovelId), 'nomecondominio',
            `Card mostrava condomínio "${imA.nomecondominio}"; a matrícula (já no acervo) diz "${doDescricao.loteamento}" — pode ser grafia diferente do MESMO empreendimento, ou o condomínio informado não corresponder ao endereço do lote. Conferir manualmente.`);
        } catch { /* best-effort */ }
      }
      // LAUDO × MATRÍCULA/CARD — divergência ENTRE DOCUMENTOS sobre a localização, não só
      // vs. o card (caso real do Marcos: o laudo do perito, dentro do mesmo lote, descrevia um
      // imóvel em OUTRA localidade — erro de averbação da matrícula ou erro do próprio perito).
      // A matrícula não é automaticamente a fonte certa aqui, então o desempate usa a
      // PRECISÃO da geocodificação (grátis, sem Google — mesmo motor do `ancorarImovel` acima)
      // como critério objetivo: geocodifica os dois candidatos e só troca quando um sai
      // CLARAMENTE mais preciso (diferença de 2+ níveis, ex. endereço × cidade). Sem essa
      // folga, não escolhe — registra os DOIS candidatos para revisão humana, em vez de
      // fabricar certeza que não existe. Também blinda contra municípios vizinhos que se
      // confundem (ex. Barueri/Santana de Parnaíba): o mecanismo pega QUALQUER divergência
      // entre documentos, não uma lista fixa de cidades parecidas.
      const munLaudo = String(laudoInfo?.municipioLaudo || '').trim();
      const endLaudo = String(laudoInfo?.enderecoLaudo || '').trim();
      if (munLaudo && _norm(munLaudo) !== _norm(cidFinal)) {
        const deadlineGeo = Date.now() + Math.min(15000, Math.max(0, restante() - 212000));
        let gAtual = null, gLaudo = null;
        try { gAtual = await geocodificarCascata({ endereco: rua, bairro, cidade: cidFinal, estado: est }, { sleepMs: 0, permitirPago: false, deadline: deadlineGeo }); } catch { /* geocode best-effort */ }
        try { gLaudo = await geocodificarCascata({ endereco: endLaudo, cidade: munLaudo, estado: est }, { sleepMs: 0, permitirPago: false, deadline: deadlineGeo }); } catch { /* geocode best-effort */ }
        const rAtual = gAtual ? rankNivel(gAtual.nivel) : -1;
        const rLaudo = gLaudo ? rankNivel(gLaudo.nivel) : -1;
        const candidatoAtual = { fonte: 'matrícula/card', municipio: cidFinal, endereco: rua || bairro || '', nivelGeo: gAtual?.nivel || 'falhou' };
        const candidatoLaudo = { fonte: laudoInfo?.nomeDoc || 'laudo', municipio: munLaudo, endereco: endLaudo, nivelGeo: gLaudo?.nivel || 'falhou' };
        const laudoVenceu = rLaudo >= rAtual + 2;
        const atualVenceu = rAtual >= rLaudo + 2;
        if (laudoVenceu) { cidFinal = munLaudo; if (endLaudo) rua = endLaudo; }
        divergenciaLocalizacao = laudoVenceu
          ? { resolvida: true, vencedor: candidatoLaudo, perdedor: candidatoAtual, motivo: `geocode ${candidatoLaudo.nivelGeo} × ${candidatoAtual.nivelGeo}` }
          : atualVenceu
            ? { resolvida: true, vencedor: candidatoAtual, perdedor: candidatoLaudo, motivo: `geocode ${candidatoAtual.nivelGeo} × ${candidatoLaudo.nivelGeo}` }
            : { resolvida: false, candidatoA: candidatoAtual, candidatoB: candidatoLaudo };
        console.log('[localizacao-diverge-documentos]', JSON.stringify({ imovel: String(imovelId), ...divergenciaLocalizacao }));
        try {
          await registrarAnomalia('localizacao_diverge_entre_documentos', imA.fonte || null, String(imovelId), 'cidade',
            divergenciaLocalizacao.resolvida
              ? `Documentos divergem sobre a localização: ${candidatoAtual.fonte} diz "${candidatoAtual.municipio}" (${candidatoAtual.endereco || 's/ rua'}); ${candidatoLaudo.fonte} diz "${candidatoLaudo.municipio}" (${candidatoLaudo.endereco || 's/ rua'}). Desempatado por precisão de geocodificação (${divergenciaLocalizacao.motivo}) a favor de "${divergenciaLocalizacao.vencedor.municipio}". Pode ser erro de averbação na matrícula ou erro do perito — considerar correção formal se confirmado em campo.`
              : `Documentos divergem sobre a localização e a geocodificação NÃO desempatou com segurança: ${candidatoAtual.fonte} diz "${candidatoAtual.municipio}" (${candidatoAtual.endereco || 's/ rua'}, geocode "${candidatoAtual.nivelGeo}"); ${candidatoLaudo.fonte} diz "${candidatoLaudo.municipio}" (${candidatoLaudo.endereco || 's/ rua'}, geocode "${candidatoLaudo.nivelGeo}"). Revisão humana necessária.`);
        } catch { /* best-effort */ }
        if (laudoVenceu) {
          try { await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ cidade: cidFinal }) }); } catch { /* best-effort */ }
        }
      }
      // `mercadoInputs.cidade` também precisa da cidade CORRIGIDA — senão a busca de
      // comparáveis usa o endereço certo mas o contexto demográfico/FipeZAP/socio continua
      // pedindo dado da cidade ERRADA, os dois desalinhados no mesmo relatório.
      if (cidFinal !== cid) mercadoInputs.cidade = cidFinal;
      // RUA QUE ESTÁ NA DESCRIÇÃO DO PRÓPRIO LOTE (04/11, Campinas/SUPERBID 2af9c54c): o card veio com
      // `endereco` vazio e a descrição dizia "Endereço Completo RUA PRESBÍTERO SIGMUNDO SIMBERG,55,APTO 107
      // … CEP: 13067-790". O relatório buscou comparáveis por "Parque das Constelações" (`rua:false`) — a
      // rua só era lida do card ou de texto de cartório ("situado na…"), e anúncio não escreve assim. Mesma
      // régua (com as travas de rua vizinha/leiloeiro/outro município) do backfill endereco-da-descricao.
      // Grava no acervo só onde está vazio, para a próxima geração e o geocodificador já partirem dela.
      if (!rua) {
        const doTexto = enderecoDoTexto(`${imA.titulo || ''}. ${imA.descricao || ''}`, cidFinal);
        if (doTexto?.endereco) {
          rua = doTexto.endereco;
          const patchEnd = { endereco: rua.slice(0, 200) };
          if (doTexto.cep) patchEnd.cep = doTexto.cep;
          try {
            const rEnd = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&or=(endereco.is.null,endereco.eq.)`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(patchEnd) });
            if (!rEnd.ok) console.warn('[endereco-descricao] gravar falhou', rEnd.status);
          } catch (e) { console.warn('[endereco-descricao] gravar falhou', e?.message); }
        }
        console.log('[endereco-descricao]', JSON.stringify({ imovel: String(imovelId), achou: doTexto?.endereco || null, cep: doTexto?.cep || null, motivo: doTexto?.motivo || null }));
      }
      const partes = [rua, bairro, cidFinal].filter(Boolean);
      if (rua || bairro) mercadoInputs.endereco = partes.join(', ') + (est ? `/${est}` : '');
      if (!mercadoInputs.nomeCondominio && imA.nomecondominio) mercadoInputs.nomeCondominio = imA.nomecondominio;
      // URBANO × RURAL PELA LOCALIZAÇÃO (29/09, dono): o mercado comparável é o do lugar, não o da
      // matrícula — terreno "rural" no papel dentro do perímetro urbano vende como lote urbano, e
      // vice-versa. `situacao_geo` vem da área urbana do IBGE (migração 20260929_area_urbana_ibge)
      // e só é 'urbana'/'rural' com pino preciso e longe da divisa; 'indeterminada' não mexe.
      // RESTRIÇÃO TERRITORIAL (29/09): manancial / unidade de conservação que o ponto toca
      // (restricao_territorial, migração 20260929_restricao_territorial). Embu-Guaçu: APRM
      // Guarapiranga — anúncios de fora dela davam R$ 450/m² contra avaliação de ~R$ 27/m².
      // Ausência NÃO vira "sem restrição" no relatório: só se afirma o que o mapa mostrou.
      const itensRestr = Array.isArray(imA.restricoes_geo?.itens) ? imA.restricoes_geo.itens : [];
      if (itensRestr.length) {
        mercadoInputs.restricoes = itensRestr.slice(0, 4)
          .map((r) => `${r.nome}${r.categoria ? ` (${r.categoria})` : ''}${r.subarea ? `, ${r.subarea}` : ''}`).join('; ');
      }
      // O MAPA SOZINHO NÃO DECIDE (29/09, medido na carga): dos 61 terrenos que o IBGE pôs em área
      // rural, parte era "Terreno urbano 610 m²", lote de condomínio e quadra de loteamento —
      // pino de bairro, ou loteamento aberto DEPOIS do Censo 2022 (31 apartamentos saíram
      // "rurais" pelo mesmo motivo). Só troca quando o PRÓPRIO imóvel concorda com o mapa:
      // porte (gleba ≥ 1 ha / lote ≤ 1 ha) ou o texto, e o texto não diz o contrário.
      const tipoAntes = String(mercadoInputs.tipoImovel || '');
      const txtIm = `${imA.titulo || ''} ${imA.descricao || ''}`.toLowerCase();
      const areaIm = Number(mercadoInputs.areaTerrenoM2) || Number(mercadoInputs.areaM2) || 0;
      const textoRural = /\brural\b|hectare|\bha\b|alqueire|gleba|fazenda|s[íi]tio|ch[áa]cara/.test(txtIm);
      const textoUrbano = /\burban[oa]\b|\bquadra\b|condom[íi]nio|loteamento|\blote\s+(n[ºo°.]?\s*)?\d/.test(txtIm);
      const tipoGeo = imA.situacao_geo === 'urbana' && tipoAntes === 'rural' && !textoRural && areaIm > 0 && areaIm <= 10000 ? 'terreno'
        : imA.situacao_geo === 'rural' && tipoAntes === 'terreno' && !textoUrbano && (textoRural || areaIm >= 10000) ? 'rural' : null;
      if (tipoGeo) {
        mercadoInputs.tipoImovel = tipoGeo;
        mercadoInputs.situacaoGeo = imA.situacao_geo;
        try {
          await registrarAnomalia('tipo_pela_localizacao', imA.fonte || null, String(imovelId), 'tipo',
            `Cadastro "${tipoAntes}", localização (área urbana IBGE) diz "${imA.situacao_geo}" — comparáveis de ${tipoGeo}.`, true);
        } catch { /* best-effort */ }
      }
      // Ainda genérico (sem rua E sem bairro no card/título/matrícula)? LÊ o edital/matrícula
      // (via PDF) para achar o endereço completo — o erro de não puxar o endereço estando no
      // documento não pode repetir.
      if (!rua && !bairro) {
        enderecoGenerico = true;
        try {
          const alvo = await garantirEnderecoDoc(String(imovelId), Date.now() + Math.min(28000, Math.max(0, restante() - 210000)));
          if (alvo?.texto) {
            mercadoInputs.endereco = alvo.texto;
            if (alvo.bairro) bairro = alvo.bairro;
            enderecoGenerico = false;
            console.log('[endereco-doc]', JSON.stringify({ imovel: String(imovelId), usado: alvo.texto }));
          }
        } catch { /* leitura de documento é best-effort */ }
      }
      console.log('[endereco-busca]', JSON.stringify({ imovel: String(imovelId), rua: !!rua, bairro: bairro || null, cidadeCorrigida: cidFinal !== cid ? cidFinal : null, usado: mercadoInputs.endereco }));
    }
  } catch { /* enriquecimento é best-effort */ }

  // ── LER O DOCUMENTO ANTES DE PESQUISAR (pedido do dono, 06/08) ──────────────────────────────
  // A ORDEM importa e estava invertida: a matrícula era colhida DEPOIS da busca e só corrigia o
  // R$/m² no fim — mas a pesquisa já tinha ido atrás de comparáveis do tamanho ERRADO, o do
  // anúncio. Confirmar a metragem ANTES faz a busca procurar imóveis do tamanho REAL, que é o
  // que decide a assertividade dos comparáveis. Determinístico e cache-first (regex sobre o PDF,
  // sem IA, custo zero); se o documento não abrir a tempo, segue com a área do anúncio e o bloco
  // de correção lá embaixo continua valendo como rede de segurança.
  // As DUAS leituras (matrícula e edital) já rodam em paralelo desde o início; aqui só as
  // colhemos dentro de UM limite comum — esperar as duas em sequência dobraria a espera.
  let matriculaPre = null, editalPre = null, areaDoEdital = 0;
  const areaAnunciada = Number(mercadoInputs?.areaM2) || 0;
  // ORÇAMENTO DA ESPERA — refeito em 15/08 (tarde), depois de a correção da manhã NÃO ter
  // efeito nenhum em produção. O `extratoMatricula` já recebia 45s de deadline e roda em
  // paralelo desde o início; o problema era AQUI: a janela de colheita era
  // `min(16s, restante-210s)`, e quando a leitura do endereço no documento gastava tempo
  // (foi o caso, `[endereco-busca] rua:true`) o `restante()` caía abaixo de 210s, a janela
  // virava ZERO e o `colher` resolvia `null` no mesmo instante. A leitura por visão podia
  // até estar em curso — ninguém esperava por ela, e o relatório saía com a área do anúncio.
  //
  // A metragem NÃO é enfeite: todo o valor de mercado pendura nela, e a busca de comparáveis
  // precisa do tamanho certo ANTES de sair procurando. Então ela ganha janela de verdade
  // (até 45s, o mesmo do deadline da leitura), ainda protegida pelo tempo restante — e o
  // desfecho é SEMPRE registrado, porque foi a ausência de log que escondeu isto por um dia.
  const janelaPre = Math.min(45000, Math.max(0, restante() - 175000));
  const limitePre = Date.now() + janelaPre;
  const colher = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), Math.max(0, limitePre - Date.now())))]).catch(() => null);
  const tPre = Date.now();
  try { matriculaPre = await colher(extratoMatriculaP); } catch { matriculaPre = null; }
  try { editalPre = await colher(extratoEditalP); } catch { editalPre = null; }
  let anuncioLido = await colher(leituraAnuncioP);
  // LOTE COM VÁRIAS MATRÍCULAS (04/11, Porto Trapiche): a matrícula lida pode ser de UMA das unidades — a área
  // dela não substitui a do lote (api/_area-coerencia.js · matriculaParcial). Vale para os três pontos abaixo.
  const textoLoteMat = `${imovel?.titulo || ''} ${descricaoImovel || ''}`;
  const parcialPre = matriculaPre ? matriculaParcial({ texto: textoLoteMat, areaMatricula: matriculaPre.areaPrivativaM2, areaAnuncio: areaAnunciada }) : { parcial: false };
  if (parcialPre.parcial) {
    console.log('[matricula-parcial]', JSON.stringify({ imovel: String(imovelId), matriculas: parcialPre.matriculas, lida: Number(matriculaPre.areaPrivativaM2) || null, anuncio: areaAnunciada }));
    try { await registrarAnomalia('matricula_parcial_multi', imovel?.fonte || '', imovelId, 'area_m2', `Lote com ${parcialPre.matriculas.length} matrículas (${parcialPre.matriculas.join(', ')}); a matrícula lida dá ${matriculaPre.areaPrivativaM2} m² contra ${areaAnunciada} m² do lote — mantida a área do lote.`, true); } catch { /* best-effort */ }
  }
  // TERRENO COM CASA EM CIMA (24/12, Feira de Santana): o anúncio ou a averbação na matrícula provam a construção → o tipo
  // vira casa ANTES da busca, com a área construída e a do terreno cada uma no seu lugar. Ver api/_tipo-edificado.js.
  let edificacao = null;
  if (mercadoInputs && /terreno/i.test(String(mercadoInputs.tipoImovel || ''))) {
    const doAnuncio = edificacaoNoAnuncio(descricaoImovel);
    edificacao = doAnuncio || (parcialPre.parcial ? null : edificacaoNaMatricula({
      matricula: matriculaPre, numeroDoLote: fichaCefPre?.matricula, terrenoAnuncio: areasCaixa(descricaoImovel)?.terreno || areaAnunciada, descricao: descricaoImovel }));
    if (edificacao) {
      mercadoInputs.tipoImovel = 'casa';
      mercadoInputs.areaM2 = edificacao.construida; // 0 = casa sem área declarada: a matrícula completa; a do lote não serve
      if (edificacao.terreno > 0) mercadoInputs.areaTerrenoM2 = edificacao.terreno;
      if (parecerInputs?.d) Object.assign(parecerInputs.d, { tipo: 'casa', areaM2: mercadoInputs.areaM2, areaTerrenoM2: mercadoInputs.areaTerrenoM2 });
      console.log('[terreno-com-casa]', JSON.stringify({ imovel: String(imovelId), ...edificacao }));
      try {
        const rt = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&tipo=eq.terreno`, { method: 'PATCH', headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ tipo: 'casa', area_m2: edificacao.construida || null, ...(/^Terreno —/.test(imovel?.titulo || '') ? { titulo: imovel.titulo.replace(/^Terreno/, 'Casa') } : {}) }) });
        if (!rt.ok) console.warn('[terreno-com-casa] acervo não corrigido', rt.status);
        await registrarAnomalia('terreno_com_edificacao', imovel?.fonte || '', imovelId, 'tipo',
          `Anunciado como terreno, tem construção (${edificacao.prova}): ${edificacao.construida || '?'} m² construídos em ${edificacao.terreno || '?'} m² de terreno. Avaliado como casa.`, true);
      } catch (e) { console.warn('[terreno-com-casa] registro:', e?.message || e); }
    }
  }
  if (mercadoInputs && matriculaPre && !parcialPre.parcial) {
    const aMat = Number(matriculaPre.areaPrivativaM2) || 0;
    const aTer = Number(matriculaPre.areaTerrenoM2) || 0;
    // Terreno que segue terreno não recebe área de EDIFICAÇÃO: sem prova de que é deste lote, ela virava "área do terreno" (24/12).
    const soTerreno = /terreno/i.test(String(mercadoInputs.tipoImovel || '')) && areaAnunciada > 0;
    if (aMat >= 5 && aMat <= 100000 && !soTerreno) mercadoInputs.areaM2 = aMat;
    if (aTer >= 5 && aTer <= 10000000 && !(Number(mercadoInputs.areaTerrenoM2) > 0)) mercadoInputs.areaTerrenoM2 = aTer;
    // TERRENO: a área da matrícula É a área do imóvel (28/09). Só `areaTerrenoM2` recebia a
    // matrícula; `areaM2` — a que vai no pedido da pesquisa e na conta do valor — ficava com a do
    // anúncio. Embu-Guaçu: matrícula 1.200 m² lida, relatório precificou 1.303 m².
    // TRAVA (28/09, mesma noite): a "matrícula" lida às vezes é de OUTRO imóvel — 5 lotes GRUPOLANCE
    // em cidades diferentes com a mesma área de matrícula (177 m²), 7 ZUK com 774,5, uma gleba de
    // 29.273 m² com 255 m². Deixar a matrícula vencer sempre trocaria um erro pequeno do anúncio por
    // um erro enorme. Só substitui quando as duas são COMPATÍVEIS (±30%, a faixa de arredondamento e
    // de área de anúncio desatualizada — Embu: 1.200 × 1.303); fora disso fica a do anúncio e a
    // divergência vira anomalia para revisão, em vez de uma escolha às cegas.
    const ehTerreno = /terreno|rural/.test(String(mercadoInputs.tipoImovel || ''));
    if (ehTerreno && aTer >= 5 && aTer <= 10000000) {
      const razao = areaAnunciada > 0 ? aTer / areaAnunciada : 1;
      if (razao >= 0.7 && razao <= 1.43) { mercadoInputs.areaTerrenoM2 = aTer; mercadoInputs.areaM2 = aTer; }
      else {
        mercadoInputs.areaTerrenoM2 = areaAnunciada;
        try { await registrarAnomalia('area_matricula_incompativel', imovel?.fonte || '', imovelId, 'area_m2', `Terreno: matrícula lida diz ${aTer} m², anúncio ${areaAnunciada} m² (${razao.toFixed(2)}x). Mantida a do anúncio — a matrícula lida pode ser de outro imóvel.`); } catch { /* anomalia é best-effort */ }
      }
    }
  }
  // LOTE COM VÁRIOS BENS (28/09): "Lote 1) … 1.303 m² … Lote 2) … 1.200 m²" — o arrematante leva
  // a SOMA, e a matrícula lida cobre um bem só. Para terreno a soma prevalece sobre as duas
  // (anúncio e matrícula); nos demais tipos só registra, porque somar área construída de um bem
  // com área de terreno de outro daria um número sem sentido.
  const multiBem = somaAreasMultiBem(descricaoImovel);
  if (mercadoInputs && multiBem && /terreno|rural/.test(String(mercadoInputs.tipoImovel || ''))) {
    mercadoInputs.areaTerrenoM2 = multiBem.soma; mercadoInputs.areaM2 = multiBem.soma;
  }
  // Log INCONDICIONAL. A versão anterior só registrava quando a matrícula trazia alguma
  // metragem — ou seja, calava-se exatamente no caso que precisava ser investigado, e o
  // silêncio era indistinguível de "não havia matrícula para ler".
  console.log('[metragem-doc]', JSON.stringify({
    imovel: String(imovelId),
    janelaMs: janelaPre, gastoMs: Date.now() - tPre, restanteMs: restante(),
    leu: !!matriculaPre, via: matriculaPre?.via || null, deCache: matriculaPre?.deCache ?? null,
    anuncio: areaAnunciada || null,
    matricula: Number(matriculaPre?.areaPrivativaM2) || null,
    terreno: Number(matriculaPre?.areaTerrenoM2) || null,
    multiBem: multiBem ? multiBem.partes : null,
    usadaNaBusca: mercadoInputs?.areaM2 || null,
  }));
  // IDENTIDADE lida no edital (06/08): o NOME DO CONDOMÍNIO é a âncora Nível 1 da busca
  // — comparável do MESMO empreendimento vale mais que qualquer média de bairro — e é o
  // que permite classificar tipo e PADRÃO pelo que o mercado pede naquele prédio. Quando
  // o acervo não traz o nome (a maioria dos leiloeiros não publica), o documento traz.
  // O logradouro/bairro só entram se o endereço ainda estiver genérico: a página do
  // leiloeiro continua sendo a fonte de verdade quando ela diz alguma coisa.
  if (mercadoInputs && editalPre?.identidade && editalPre.pertenceAoLote !== false) {
    const idt = editalPre.identidade;
    const usados = {};
    if (!mercadoInputs.nomeCondominio && idt.nomeCondominio) { mercadoInputs.nomeCondominio = idt.nomeCondominio; usados.condominio = idt.nomeCondominio; }
    if (enderecoGenerico && (idt.logradouro || idt.bairro)) {
      const cid = mercadoInputs.cidade || cidade || '';
      const est = mercadoInputs.estado || estado || '';
      const partes = [idt.logradouro, idt.bairro, cid].filter(Boolean);
      if (partes.length) {
        mercadoInputs.endereco = partes.join(', ') + (est ? `/${est}` : '');
        enderecoGenerico = false;
        usados.endereco = mercadoInputs.endereco;
      }
    }
    // ÁREA DO EDITAL (04/10, Santo Amaro/LEILAOBRASIL): o edital lido trazia "área privativa de
    // 49,42 m²", o anúncio vinha sem área e não havia matrícula publicada — e o relatório saiu
    // SEM valor de mercado, com 11 comparáveis do MESMO condomínio na mão, porque só a área da
    // matrícula era aproveitada aqui. Só PREENCHE o vazio: anúncio e matrícula, quando existem,
    // continuam valendo (o `pertenceAoLote` acima já barra edital de outro lote).
    if (!(Number(mercadoInputs.areaM2) > 0) && !(areaAcervoPre >= 5)) {
      const ehTerr = /terreno|rural/.test(String(mercadoInputs.tipoImovel || ''));
      const aEd = Number(ehTerr ? (idt.areaTerrenoM2 || idt.areaConstruidaM2) : idt.areaConstruidaM2) || 0;
      if (aEd >= 5 && aEd <= 100000) {
        mercadoInputs.areaM2 = aEd;
        if (ehTerr && !(Number(mercadoInputs.areaTerrenoM2) > 0)) mercadoInputs.areaTerrenoM2 = aEd;
        areaDoEdital = aEd;
        usados.area = aEd;
      }
    }
    if (Object.keys(usados).length) console.log('[identidade-doc]', JSON.stringify({ imovel: String(imovelId), ...usados }));
  }

  // ÁREA NO LAUDO OU NO ANÚNCIO (23/12): matrícula, edital e acervo sem metragem. Só PREENCHE o vazio, só com trecho
  // que a prove (`areaComProva`), e nunca em terreno/rural (lá a área é a do lote).
  let areaDeOutroDoc = null;
  if (mercadoInputs && !(Number(mercadoInputs.areaM2) > 0) && !(areaAcervoPre >= 5) && !/terreno|rural/.test(String(mercadoInputs.tipoImovel || ''))) {
    const aLaudo = Number(laudoInfo?.areaLaudo) || 0, aAnuncio = Number(anuncioLido?.areaConstruidaM2) || 0;
    if (aLaudo > 0 || aAnuncio > 0) {
      areaDeOutroDoc = aLaudo > 0 ? { valor: aLaudo, fonte: 'laudo' } : { valor: aAnuncio, fonte: 'acervo' };
      mercadoInputs.areaM2 = areaDeOutroDoc.valor;
      console.log('[area-outro-doc]', JSON.stringify({ imovel: String(imovelId), ...areaDeOutroDoc }));
    }
  }

  // REGERAÇÃO NÃO PODE DESTRUIR O RELATÓRIO QUE JÁ ESTAVA PRONTO (07/08 — achado da varredura
  // de 05/08). O reset abaixo grava `result: null` no INÍCIO de toda geração. Se a regeração
  // falhar por um motivo diferente de timeout (429, 5xx, rede), o catch grava status 'erro' sem
  // restaurar nada — e o cliente que clicou "Regerar" num relatório PRONTO ficava sem nenhum
  // dos dois. Guardamos o result anterior aqui e o catch o devolve.
  let resultAnterior = null;
  // O MESMO registro é o CACHE da pesquisa de mercado (08/10, #144). O reset logo abaixo grava
  // `result: null` nesta linha ANTES de `mercadoRecente` procurar pesquisa recente — e quase
  // sempre a única pesquisa recente do imóvel é justamente a deste usuário. Resultado: todo
  // "Regerar" apagava o cache que ia procurar em seguida e refazia a busca ao vivo, com
  // comparáveis diferentes a cada vez. Medido no atividade_log (60 dias): o mesmo imóvel
  // saiu R$ 3,6 mi e R$ 7,8 mi com minutos de diferença; outro, R$ 0,65 mi e R$ 1,6 mi no
  // mesmo dia — nenhuma das gerações marcada como reaproveitada.
  let mercadoAnteriorReuso = null;
  // 21/10 (formas 2/4): sem `.ok`, um 4xx/5xx/timeout virava "não havia anterior" e o reset abaixo
  // gravava `result: null` por cima do relatório bom — sem nada para restaurar se a geração falhasse.
  // Leitura que FALHA aborta antes do reset (mesmo ramo de estorno + 503); `[]` segue (é relatório novo).
  let leituraAnteriorFalhou = null;
  try {
    const rPrev = await sb(`analises_mercado?user_id=eq.${ownerId}&imovel_id=eq.${encodeURIComponent(String(imovelId))}&status=eq.concluida&select=result,updated_at&limit=1`);
    if (!rPrev.ok) leituraAnteriorFalhou = `HTTP ${rPrev.status}`;
    else {
      const [prev] = await rPrev.json();
      if (prev?.result) resultAnterior = prev.result;
      mercadoAnteriorReuso = mercadoReutilizavel(prev);
    }
  } catch (e) { leituraAnteriorFalhou = String(e?.message || e).slice(0, 120); }
  if (leituraAnteriorFalhou) {
    console.error('[gerar-analise] leitura do relatório anterior falhou:', leituraAnteriorFalhou, '— aborta antes do reset');
    if (cota && cota.ok && cota.tipo) {
      try { await sb('rpc/estornar_analise_por', { method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_tipo: cota.tipo }) }); } catch (e2) { console.error('[gerar-analise] estorno falhou:', e2?.message || e2); }
    }
    res.status(503).json({ error: 'Não consegui ler o relatório anterior agora. Nada foi cobrado — tente de novo.' });
    return;
  }

  // Reseta a barra de evolução ao começar (não herda o progresso de uma geração anterior):
  // Etapa A (comparáveis) já entra como 'gerando'; B (contexto) e o parecer ficam 'pendente'.
  // FORA do try principal, esta escrita derrubava a função sem estornar a cota já consumida
  // (upsertAnalise lança em não-2xx desde 21/09) — varredura de 04/10. Falhou: estorna e responde.
  try {
    await upsertAnalise({ ...base, status: 'gerando', erro: null, result: null, progresso: {
      etapas: [
        { key: 'comparaveis', label: PROG_LABELS.comparaveis, status: 'gerando', n: null },
        { key: 'contexto', label: PROG_LABELS.contexto, status: 'pendente', n: null },
        { key: 'parecer', label: PROG_LABELS.parecer, status: 'pendente', n: null },
      ], atualizadoEm: new Date().toISOString(),
    } });
  } catch (e) {
    console.error('[gerar-analise] gravação inicial falhou:', e?.message || e);
    if (cota && cota.ok && cota.tipo) {
      try { await sb('rpc/estornar_analise_por', { method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_tipo: cota.tipo }) }); } catch (e2) { console.error('[gerar-analise] estorno falhou:', e2?.message || e2); }
    }
    res.status(503).json({ error: 'Não consegui iniciar o relatório agora (banco indisponível). Nada foi cobrado — tente de novo em instantes.' });
    return;
  }

  const prazo = new Promise((_, rej) => setTimeout(() => rej(new Error('tempo_limite')), Math.max(20000, restante())));

  try {
    const { result, valorMercado, avalDb, vminImovel } = await Promise.race([prazo, (async () => {
    // BARRA DE EVOLUÇÃO — estado local das etapas; `flush()` persiste na coluna progresso a cada
    // transição (best-effort). Uma etapa concluída mostra a CONTAGEM (n) de amostras/itens dela.
    const prog = { comparaveis: { status: 'gerando', n: null }, contexto: { status: 'pendente', n: null }, parecer: { status: 'pendente', n: null } };
    const flush = () => marcarProgresso(imovelId, ownerId, [
      { key: 'comparaveis', ...prog.comparaveis }, { key: 'contexto', ...prog.contexto }, { key: 'parecer', ...prog.parecer },
    ]);
    // 1) Mercado — reaproveita pesquisa recente do mesmo imóvel (se houver), senão busca.
    // INVALIDAÇÃO type-aware: uma pesquisa antiga (anterior à avaliação por tipo) NÃO traz
    // consolidado.valorEstimadoImovel/baseCalculo. Para bases por m² construído/privativo
    // (residencial/comercial/industrial) isso é ok — o cálculo cai no precoM2×área. Mas para
    // TERRENO/RURAL/UNIDADE não há esse fallback (a régua é m² de terreno/hectare/unidade),
    // então reaproveitar o cache antigo deixaria o valor VAZIO. Nesses tipos, se o cache não
    // for type-aware, IGNORAMOS e refazemos a busca (recalcula com o método do tipo).
    let mercado, reaproveitado = false;
    // `semCache` (31/08): o self-heal do MERCADO VAZIO pede pesquisa NOVA. Sem isto ele
    // reaproveitaria a MESMA pesquisa que não fechou valor e devolveria o mesmo zero — quatro
    // vezes, até bater o teto de `MAX_VAZIO`. Ficaria de graça (reúso não paga web search) e
    // não daria erro, e é justamente esse o problema: um auto-conserto que roda, não conserta e
    // não reclama. Só o cron liga (`isCron`); cliente nenhum pode forçar busca paga.
    const semCache = isCron && body.semCache === true;
    const recente = semCache ? null : ((await mercadoRecente(String(imovelId))) || mercadoAnteriorReuso);
    const baseReuso = baseAvaliacaoPorTipo(mercadoInputs.tipoImovel || imovel?.tipo);
    const cacheTypeAware = (c) => !!(c?.consolidado?.baseCalculo) || Number(c?.consolidado?.valorEstimadoImovel) > 0;
    // UNIDADE DO CACHE × TIPO DE AGORA (15/10, Fazenda Tamboré): a pesquisa anterior foi feita com o tipo
    // errado (rural, R$/hectare). Corrigido o tipo, reaproveitá-la devolveria o MESMO valor por hectare para
    // uma casa. Pesquisa em hectare só serve a rural, e rural só aceita pesquisa em hectare.
    const unidadeCache = String(recente?.mercado?.consolidado?.unidadeValor || '');
    // Idem para lote × casa (24/12): pesquisa em m² de terreno só serve a terreno.
    const unidadeConfere = !unidadeCache || (((unidadeCache === 'hectare') === (baseReuso === 'rural')) && !(unidadeCache === 'm2_terreno' && baseReuso === 'residencial'));
    const reusoValido = recente && unidadeConfere && (cacheTypeAware(recente.mercado) || ['residencial', 'comercial', 'industrial'].includes(baseReuso));
    if (reusoValido) {
      mercado = { ...recente.mercado, reaproveitado: true, pesquisaEm: recente.em };
      reaproveitado = true;
      // O DESCARTE POR OUTLIER NÃO É HERANÇA (30/11, #543). A pesquisa gravada já sai PODADA: o que a régua da geração
      // anterior chamou de "discrepante" sumia dos níveis e o reúso nunca mais o via — corrigida a régua (âncora no
      // condomínio), a regeração seguia sem as casas do condomínio e com o valor errado. Outlier é JULGAMENTO, refeito a
      // cada geração: volta para o nível pela distância e passa de novo pelo filtro vigente. (Link morto, anúncio
      // inventado, outra cidade e o próprio leilão continuam fora — esses são fato, não régua.)
      try {
        const voltam = (Array.isArray(mercado.amostrasDescartadas) ? mercado.amostrasDescartadas : [])
          .filter((d) => d?.motivo === 'outlier' && Number(d.valor) > 0 && Number(d.m2) > 0);
        for (const d of voltam) {
          const km = Number(d.distanciaKm);
          const k = Number.isFinite(km) && km <= 0.25 ? 'nivel1' : Number.isFinite(km) && km <= 1 ? 'nivel2' : 'nivel3';
          const { motivo, ...amostra } = d;
          mercado[k] = { ...(mercado[k] || {}), vendas: [...(mercado[k]?.vendas || []), { ...amostra, valorM2: Math.round(d.valor / d.m2) }] };
        }
        if (voltam.length) console.log('[gerar-analise] reúso: outliers da geração anterior reavaliados', JSON.stringify({ imovel: String(imovelId), n: voltam.length }));
      } catch (e) { console.error('[gerar-analise] reúso: outliers não reavaliados:', e?.message || e); }
      // Reaproveitou pesquisa recente: as duas etapas de busca já estão "prontas" (vieram do cache).
      const nReuso = (vendasDe(mercado).length + locacoesDe(mercado).length) || null;
      prog.comparaveis = { status: 'concluido', n: nReuso };
      prog.contexto = { status: 'concluido', n: null };
      await flush();
    } else {
      // REAPROVEITAMENTO POR REGIÃO — LIGADO POR PADRÃO (regra do dono: "todo dado deve ser
      // aproveitado, evita desperdício"; desliga só com MERCADO_CACHE=0). Se a microrregião já tem
      // amostra densa e do QUADRIMESTRE ATUAL de VENDA na base própria (indice_amostra, sem leilão),
      // injetamos esses comparáveis REAIS no prompt e reduzimos a busca web de 5 → 2 usos — a IA
      // ancora na base e só complementa lacunas (padrão/anúncio ativo). Se o dado mais recente for de
      // quadrimestre distante, amostrasRegiaoCache devolve miss → busca COMPLETA (5) = refaz/atualiza.
      // Vale igual para dono e cliente (mesmo código). Rural fica fora (régua de ha).
      const segCache = segmentoIndice(mercadoInputs.tipoImovel || imovel?.tipo);
      let cacheReg = null, imRegBase = null;   // imRegBase: a praça do alvo, reusada pelo modo base
      const cacheLigado = process.env.MERCADO_CACHE !== '0';
      if (cacheLigado && segCache !== 'rural') {
        try {
          const [imReg] = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=cidade_norm,estado,bairro,latitude,longitude&limit=1`)).json();
          imRegBase = imReg || null;
          cacheReg = await amostrasRegiaoCache(imReg, segCache);
        } catch { cacheReg = null; }
      }
      // QUALIDADE em 1º lugar (decisão do dono: "a busca deve ser apurada; pode demorar mais, mas
      // tem que entregar com qualidade"). Agora em DUAS etapas com buscas SEPARADAS: a Etapa A
      // (comparáveis, essencial) leva o grosso das buscas; a Etapa B (contexto) é enxuta. Com cache
      // denso da praça, poucas buscas bastam (ancora na base própria).
      const maxWebA = cacheReg?.hit ? 2 : 6; // comparáveis (venda/locação + valor) — o essencial
      const maxWebB = cacheReg?.hit ? 1 : 3; // contexto (FipeZAP/zoneamento/perfil/segurança) — leve
      const cacheTxt = cacheReg?.hit ? cacheReg.text : '';
      // FONTES LOCAIS já conhecidas da praça (revalidação ORGÂNICA): injeta as imobiliárias locais
      // vistas recentemente para a IA ir direto COLHER (economiza a busca de descoberta). Best-effort.
      let fontesTxt = '';
      try {
        const fl = await (await sb('rpc/fontes_locais_frescas', { method: 'POST', body: JSON.stringify({ p_cidade_norm: _norm(cidade), p_uf: String(estado || '').toUpperCase() }) })).json();
        // ENTRA NO CORPO DO PROMPT, no passo 1 do bloco FONTES — não mais colado no fim.
        // Era `promptComparaveis(...) + cacheTxt + fontesTxt`: a lista concreta de imobiliárias
        // da praça (a instrução mais específica que temos) chegava DEPOIS de ~200 linhas de
        // outras regras e desgrudada da seção de fontes, que ainda por cima mandava começar
        // pelos grandes portais. Guarulhos tinha 13 imobiliárias mapeadas e 88 reusos, e mesmo
        // assim análises saíam 100% de portal.
        if (Array.isArray(fl) && fl.length) fontesTxt = `IMOBILIÁRIAS DESTA PRAÇA JÁ CONHECIDAS (comece por estas, abra os sites e colha os anúncios do tipo-alvo):\n`
          + fl.map(f => `- ${f.nome || f.url} (${f.url})`).join('\n') + '\n';
      } catch { /* best-effort */ }
      console.log('[mercado-cache]', JSON.stringify({ on: cacheLigado, hit: !!cacheReg?.hit, nivel: cacheReg?.nivel || null, n: cacheReg?.n || 0, maxWebA, maxWebB, imovel: String(imovelId) }));
      // Cada ETAPA é uma chamada com timeout PRÓPRIO (retries:0). UMA etapa nunca soma tempo com
      // a outra — o orçamento é fatiado. pause_turn tratado (a busca server-side pausa em pesquisas
      // longas). max_tokens 32k dá folga p/ os blocos de resultado + o JSON final (a causa do "sem
      // amostras" em cidade grande era a resposta ser cortada, não o nº de buscas). { __falhou } em
      // abort/timeout/erro → o chamador decide re-tentar ou tratar como transitório (self-heal).
      const RESERVA_PARECER = 55000; // guarda p/ o parecer + a escrita final
      let motivoGemini = null; // por que o motor primário caiu — segue junto do resultado do fallback
      const buscarEtapa = async ({ prompt, sistema, msBudget, webUses, pauseCap = 8, minReserva = RESERVA_PARECER + 12000 }) => {
        // Gemini (Google Search grounding) primeiro. Aceita se devolveu JSON útil (mais que
        // só __diag); se falhar/vier vazio, CAI para o Claude web_search abaixo (fallback seguro).
        if (mercadoNoGemini()) {
          // TETO DE BUSCAS TAMBÉM NO GEMINI (06/08). `webUses` cai de 6 para 2 quando a base
          // própria já cobre a praça — é o mecanismo que faz o relatório BARATEAR conforme a
          // base cresce. Só que ele era passado como `max_uses` do Claude e o Gemini, motor
          // PRIMÁRIO desde 30/07, nunca o via: a economia estava ligada no motor errado e o
          // custo não caía por mais densa que a base ficasse. O `google_search` do Gemini não
          // tem parâmetro de teto, então o limite vai por INSTRUÇÃO — que é onde ele funciona.
          const teto = `\n\nORÇAMENTO DE BUSCA: faça no MÁXIMO ${webUses} busca(s) na web. ${webUses <= 2
            ? 'A base própria acima já cobre esta praça: use-a como fonte principal e busque apenas para CONFIRMAR/ATUALIZAR o que estiver faltando ou desatualizado. Não refaça do zero o que já está na base.'
            : 'Priorize as buscas que trazem comparáveis do MESMO tipo e da MENOR distância.'}`;
          const g = await buscarGeminiGrounding({ prompt: prompt + teto, sistema, timeoutMs: Math.min(115000, Math.max(30000, msBudget)) });
          if (g && !g.__falhou && Object.keys(g).some((k) => k !== '__diag')) {
            // Link do grounding é redirecionador do Google: troca pelo destino real ANTES de qualquer filtro — é o que
            // deixa a trava anti-leilão ver o BidHero/ZUK e o "ver anúncio" abrir a página certa (15/11, Capão).
            const rr = await resolverRedirecionadores(g, { tetoTotalMs: Math.max(3000, Math.min(10000, restante() - minReserva)) });
            if (g.__diag && typeof g.__diag === 'object') g.__diag.linksResolvidos = `${rr.resolvidos}/${rr.total}`;
            return g;
          }
          // O MOTIVO DA QUEDA DO MOTOR PRIMÁRIO NÃO PODE SER DESCARTADO (09/09).
          // `groundingGemini` devolve o motivo real (`HTTP 429: ...`, `sem GEMINI_API_KEY`,
          // `gemini exc: ...`) e esta linha o jogava fora ao cair no Claude. Resultado medido
          // hoje: o grounding do Gemini fez ZERO chamadas (contra 2 a 33 por dia desde 31/08,
          // a última em 08/09 14:50) e TODO relatório passou a cair no Claude web_search, que
          // é o caminho que o cabeçalho de _grounding.js já documenta como abortando por
          // timeout. 17 de 17 eventos de relatório hoje trouxeram "This operation was aborted"
          // — contra 0 em 62 eventos nos 13 dias anteriores. Passamos o dia lendo o sintoma do
          // fallback porque a causa morria aqui.
          motivoGemini = g?.__erroApi || 'gemini devolveu vazio';
          console.log('[gemini-grounding-falhou]', JSON.stringify({ motivo: motivoGemini, imovel: String(imovelId) }));
        }
        // FALLBACK CLAUDE EM CASCATA: Haiku (barato e rápido) e, só se ele for recusado por
        // ESTRUTURA, o Sonnet de antes. A régua e o pareamento modelo×ferramenta moram em
        // `_busca-modelo.js` — a variante da busca NUNCA é escolhida aqui (mandar a nova para
        // o Haiku é 400, e 400 aqui derruba o relatório inteiro, não "zera as amostras").
        try {
          return await comCascataBusca(async (degrau, i) => {
            const messages = [{ role: 'user', content: prompt }];
            let data, stop, cont = 0;
            do {
              data = await anthropic({
                model: degrau.model, ...parametrosDoModelo(degrau.model), max_tokens: 32000,
                tools: [degrau.ferramenta(webUses)],
                system: sistema,
                messages,
              }, true, { retries: 0, timeoutMs: Math.max(30000, msBudget), noFallback: true });
              stop = data?.stop_reason;
              if (stop === 'pause_turn' && Array.isArray(data.content)) { messages.push({ role: 'assistant', content: data.content }); cont++; }
            } while (stop === 'pause_turn' && cont < pauseCap && restante() > minReserva);
            const txt = extractText(data);
            const parsed = parseJSON(txt) || {};
            // Diagnóstico PERSISTIDO (fica no result mesmo quando vazio) p/ validar o fluxo pelo
            // banco. `modeloBusca` é novo e é o que responde "quanto este relatório custou de
            // busca?" sem abrir a fatura: sem ele, trocar o modelo do fallback seria uma mudança
            // que ninguém consegue verificar depois.
            parsed.__diag = { stop: stop || null, blocos: Array.isArray(data?.content) ? data.content.length : 0, textoLen: txt.length, out_tokens: data?.usage?.output_tokens || 0, buscas: webUses, continuou: cont, geminiErro: motivoGemini, modeloBusca: degrau.model, degrauBusca: i };
            return parsed;
          }, {
            // Só sobe de degrau se ainda houver orçamento: em abort/timeout o tempo JÁ foi
            // gasto, e repetir num modelo mais lento apenas troca o instante da morte — foi o
            // que a medição de 09/09 refutou ao ampliar o orçamento de 118s para 180s.
            podeContinuar: () => restante() > minReserva,
            aoFalhar: (degrau, e, subiu) => console.log('[busca-claude-degrau]', JSON.stringify({ modelo: degrau.model, erro: String(e?.message || e).slice(0, 80), subiu, imovel: String(imovelId) })),
          });
        } catch (e) { return { __falhou: true, __erroApi: String(e?.message || e || '').slice(0, 120), __geminiErro: motivoGemini }; }
      };

      // ── ETAPA A — COMPARÁVEIS (ESSENCIAL): venda + locação (níveis 1/2) + valor consolidado ──
      // MODO BASE primeiro: com a praça já coberta em nível fino e densidade suficiente, os
      // comparáveis saem da base própria e a busca (a etapa CARA) não roda. Ver mercadoDaBase().
      const daBase = process.env.MERCADO_MODO_BASE === '0' ? null : await mercadoDaBase(cacheReg, segCache, imRegBase);
      const sysComp = `Você é um perito avaliador imobiliário sênior. Busque o MÁXIMO de amostras possível, SEMPRE do mesmo tipo (${mercadoInputs.tipoImovel}). Retorne apenas JSON válido.`;
      const promptA = promptComparaveis({ ...mercadoInputs, bairro: imRegBase?.bairro || null, fontesConhecidas: fontesTxt }) + cacheTxt;
      // 1ª busca: reserva o parecer, ~55s p/ a Etapa B (contexto) e ~35s p/ uma 2ª tentativa da A.
      // CRONÔMETRO DA BUSCA (09/09). O terreno de Guarapari falhou NOVE vezes seguidas com o
      // mesmo `This operation was aborted`, e não havia como saber ONDE o tempo foi: o orçamento
      // da 1ª passada, o gasto real, se a 2ª chegou a rodar — nada disso ficava registrado, então
      // qualquer ajuste no orçamento seria chute. Isto não conserta o timeout; faz a próxima
      // falha DIZER o que aconteceu, que é o passo que faltava para consertar com dado.
      // ORÇAMENTO DA 1ª PASSADA — mantido como estava, e o motivo fica registrado (09/09).
      // Cheguei a ampliá-lo de 118s para 180s com base no cronômetro (as duas passadas morriam
      // exatamente no próprio teto). A tentativa seguinte MEDIU e refutou: com orcamentoA
      // 180,3s o Claude abortou no teto igual, e a 2ª passada nem coube (segundaCabe: false).
      // A causa não era o tamanho do orçamento — era o motor primário fora do ar
      // (Gemini: HTTP 403 "Your project has been denied access"), o que joga TODA busca no
      // fallback Claude web_search, que este arquivo já documenta como o caminho que aborta.
      // Ampliar o teto só trocava o instante da morte e ainda espremia a Etapa B: revertido.
      const diagBusca = { orcamentoA: Math.min(135000, restante() - RESERVA_PARECER - 90000), webA: maxWebA, restanteAoIniciar: restante() };
      const tBuscaA = Date.now();
      let compar = daBase || await buscarEtapa({ prompt: promptA, sistema: sysComp, msBudget: diagBusca.orcamentoA, webUses: maxWebA });
      diagBusca.gastoA = Date.now() - tBuscaA;
      diagBusca.falhouA = !!compar?.__falhou;
      // A razão pela qual o Claude foi acionado. Sem isto, "o Claude abortou" é tudo o que
      // sobra no banco, e a pergunta "por que não foi o Gemini?" fica sem rastro.
      diagBusca.geminiErro = compar?.__geminiErro || compar?.__diag?.geminiErro || motivoGemini || null;
      if (daBase) console.log('[modo-base]', JSON.stringify({ imovel: String(imovelId), ...daBase.__modoBase, tipo: segCache }));
      const semAmostrasA = (m) => (vendasDe(m).length + locacoesDe(m).length) === 0 && !(Number(m?.consolidado?.precoMedioM2) > 0);

      // ═══ O RETRY OLHAVA "ZERO DE QUALQUER COISA"; QUEM PRECIFICA É VENDA (30/08) ═══════════
      // Relatado pelo dono: "às vezes não traz amostras suficientes para precificação, e ao
      // reprocessar consegue — não deve ser necessário reprocessar". Medido nos 67 relatórios
      // dos últimos 60 dias: 5 saíram com MENOS DE 4 comparáveis de VENDA, e nos cinco o
      // `__diag` traz `stop: "STOP"` — o modelo terminou limpo e simplesmente trouxe pouco.
      // Não era timeout, não era truncagem, não era orçamento: era o PORTÃO.
      //
      //   São Paulo ............ 2 vendas, 0 locações → precificado a R$ 1.670/m²
      //   Santana de Parnaíba .. 1 venda,  4 locações → R$ 6.568/m²
      //   Itapevi .............. 2 vendas, 0 locações · Campo Grande 2 · Itapipoca 3
      //
      // Duas falhas somadas no `semAmostrasA`, e cada uma sozinha já bastaria:
      //  (a) soma VENDA com LOCAÇÃO. Santana tinha 1 venda e 4 locações: o total dava 5, longe
      //      de zero, e o retry não disparava — mas locação não precifica venda.
      //  (b) `&& !(precoMedioM2 > 0)` faz o NÚMERO QUE O MODELO ESCREVEU suprimir a nova
      //      tentativa. Nos 5 casos o preço veio preenchido. Quanto mais fina a base, mais
      //      confiante o modelo, MENOS chance de tentar de novo — o gate invertido.
      //
      // O ALVO NÃO É INVENTADO. `avaliarMercado` (_valor-mercado.js) descarta o que não é
      // comparável (o próprio lote, anúncio sem preço, fora do raio, outlier) e só substitui o
      // número da IA com `MIN_P_SUBSTITUIR = 3` amostras USADAS. Perseguir 4 BRUTAS é o que
      // sobrevive aos descartes e chega às 3 — abaixo disso o relatório sai com o número da IA
      // e o aviso de base fina, que é exatamente o que o cliente reclamou.
      const MIN_VENDAS_ALVO = 4;
      // Só conta o que dá para precificar. Anúncio com `valor: 0` não é amostra: em Carpina (08/11) 5 vendas,
      // 4 sem preço, bateram o alvo e a 2ª busca não rodou, mesmo com tempo sobrando. Rural e vaga vão por unidade.
      const porUnidade = baseReuso === 'rural' || baseReuso === 'unidade';
      const vendaUtil = (v) => !ehAmostraDeLeilao(v) && (vendaComPreco(v) || (porUnidade && Number(v?.valor) > 0));
      const contarVendas = (m) => vendasDe(m).filter(vendaUtil).length;

      // FUNDIR, NUNCA SUBSTITUIR. O retry antigo fazia `compar = await buscarEtapa(...)`: se a
      // segunda passada voltasse MAIS POBRE que a primeira, o cliente perdia o que já tinha —
      // uma "melhoria" que podia piorar. Com união deduplicada, um segundo clique só pode
      // somar. É isso que faz o UM clique ser assertivo: o resultado é monotônico.
      const chaveAmostra = (x) => {
        const u = String(x?.url || '').trim().toLowerCase().replace(/[?#].*$/, '');
        if (u) return `u:${u}`;
        const end = String(x?.endereco || x?.condominio || x?.bairro || '').trim().toLowerCase();
        const val = Number(x?.valor ?? x?.valorMensal) || 0;
        const m2 = Number(x?.m2) || 0;
        return `d:${end}|${val}|${m2}`;
      };
      const unir = (a, b) => {
        const vistos = new Set();
        const saida = [];
        for (const x of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
          if (!x || typeof x !== 'object') continue;
          const k = chaveAmostra(x);
          if (vistos.has(k)) continue;
          vistos.add(k);
          saida.push(x);
        }
        return saida;
      };
      const fundirMercado = (base, extra) => {
        if (!extra || extra.__falhou) return base;
        // O objeto de MAIOR base manda nos campos escalares (descrição, consolidado): trocar o
        // consolidado por um derivado de menos amostras seria desfazer a fusão no campo que a
        // capa lê. As LISTAS são sempre a união.
        const maior = contarVendas(extra) > contarVendas(base) ? extra : base;
        const fundido = { ...base, ...maior };
        for (const nv of NIVEIS) {
          if (!base?.[nv] && !extra?.[nv]) continue;
          fundido[nv] = {
            ...(base?.[nv] || {}), ...(maior?.[nv] || {}),
            vendas: unir(base?.[nv]?.vendas, extra?.[nv]?.vendas),
            locacoes: unir(base?.[nv]?.locacoes, extra?.[nv]?.locacoes),
          };
        }
        fundido.__diagSegundaPassada = extra.__diag || null;
        return fundido;
      };

      // Re-tenta se (falhou OU vazio OU vendas abaixo do alvo) E ainda há orçamento. Falhou → 1
      // busca (quase sempre conclui e dá um R$/m² de referência); os outros dois → ≤3 buscas.
      const vendas1 = contarVendas(compar);
      diagBusca.restanteAposA = restante();
      diagBusca.segundaCabe = restante() > RESERVA_PARECER + 55000;
      if (!daBase && (compar.__falhou || semAmostrasA(compar) || vendas1 < MIN_VENDAS_ALVO) && restante() > RESERVA_PARECER + 55000) {
        const usos = compar.__falhou ? 1 : Math.min(maxWebA, 3);
        // A segunda passada precisa saber o que a primeira já trouxe, senão ela repete os mesmos
        // anúncios e a união não soma nada — gastar a busca para redescobrir o que já se tem é o
        // mesmo que não tentar. Locação é dito explicitamente porque a 1ª passada às vezes volta
        // cheia de aluguel e vazia de venda (Santana: 1 × 4).
        const jaTem = vendasDe(compar).filter(vendaUtil)
          .map(v => String(v?.endereco || v?.condominio || v?.bairro || '').trim()).filter(Boolean).slice(0, 8);
        const reforco = compar.__falhou ? '' : `

SEGUNDA PASSADA — FOCO EXCLUSIVO EM VENDA. A primeira busca trouxe ${vendas1} comparável(is) de VENDA com preço e metragem, e a precificação exige pelo menos ${MIN_VENDAS_ALVO}. Traga anúncios de VENDA do mesmo tipo (${mercadoInputs.tipoImovel}), priorizando a MENOR distância. Abra o anúncio para ler o preço e a área: amostra sem preço não serve, não a devolva com valor 0. Locação não substitui venda aqui: se só houver aluguel, devolva vendas vazias em vez de preencher com locação.${jaTem.length ? `
JÁ TENHO (não repita): ${jaTem.join(' · ')}` : ''}`;
        diagBusca.orcamentoB = Math.min(100000, restante() - RESERVA_PARECER - 30000);
        diagBusca.webB = usos;
        const tBuscaB = Date.now();
        const segunda = await buscarEtapa({ prompt: promptA + reforco, sistema: sysComp, msBudget: diagBusca.orcamentoB, webUses: usos });
        diagBusca.gastoB = Date.now() - tBuscaB;
        diagBusca.falhouB = !!segunda?.__falhou;
        // Falha total na 1ª → não há o que fundir. Nos demais, união: o resultado nunca encolhe.
        compar = compar.__falhou ? segunda : fundirMercado(compar, segunda);
        // Sem este rastro, "a 2ª passada resolveu" e "a 2ª passada não achou nada" ficam
        // idênticos no banco — e a pergunta do dono ("parou de precisar reprocessar?") só se
        // responde comparando as duas.
        if (!compar.__falhou) compar.__diagVendas = { primeira: vendas1, final: contarVendas(compar), alvo: MIN_VENDAS_ALVO, buscas2: usos };
      }
      // Monta o `mercado` a partir da Etapa A (mesmos campos derivados de antes). Se a A FALHOU
      // (abort/timeout — não "vazio de verdade"), vira TRANSITÓRIO (__instavel): o Índice BidPro/
      // self-heal assume mais abaixo; não derruba aqui. Vazio genuíno (JSON ok, 0 anúncio) segue.
      if (compar.__falhou) {
        mercado = { vendas: [], locacoes: [], precoMedioM2: 0, pesquisaEm: new Date().toISOString(), __instavel: true, __erroApi: compar.__erroApi || '', __diagBusca: diagBusca };
        prog.comparaveis = { status: 'erro', n: 0 };
      } else {
        mercado = compar;
        mercado.__diagBusca = diagBusca;
        mercado.precoMedioM2 = mercado.consolidado?.precoMedioM2 || mercado.nivel2?.precoMedioM2 || 0;
        mercado.aluguelMedio = mercado.consolidado?.aluguelMedio || 0;
        // ALUGUEL RECALCULADO NO SERVIDOR (07/08) — mesmo princípio da correção de Cotia: se o
        // servidor TEM as amostras, ele não reimprime o agregado que o modelo mandou.
        // Caso real (Sorocaba, `8407e489`): as 7 locações vieram PERFEITAS (R$ 950 a 2.100,
        // 42-47 m², todas em Caguassu/Jd. Carandá a menos de 1 km), mas o `consolidado` trouxe
        // `aluguelMedio: 27,62` — a mediana em R$/m²·mês, não a mediana do valor MENSAL
        // (que é R$ 1.300). O modelo carregou a unidade do bloco vizinho (`unidadeValor:
        // m2_privativo`, `baseCalculo: "R$ 3206,91/m² × 47,4 m²"`) para um campo que o resto do
        // sistema trata como TOTAL — a linha 2134 abaixo prova a semântica ao fazer
        // `aluguelMedio = aluguelM2 × área`. Sem esta trava o estrago é em cascata: card com
        // "R$ 27,62/mês", yield contaminado, e `valorLocacao` do parecer virando R$ 28 de renda
        // mensal (Analise.jsx:814 arredonda o aluguelMedio para o formulário).
        // A regra é a MESMA que o prompt já pede — mediana do `valorMensal` — só que executada
        // de forma determinística, com o mínimo de 3 amostras que o dono definiu.
        {
          const locs = [...locacoesDe(mercado), ...(Array.isArray(mercado.locacoes) ? mercado.locacoes : [])];
          const mensais = locs.map(l => Number(l?.valorMensal) || 0).filter(v => v > 0).sort((a, b) => a - b);
          if (mensais.length >= 3) {
            const mediana = mensais.length % 2
              ? mensais[(mensais.length - 1) / 2]
              : Math.round((mensais[mensais.length / 2 - 1] + mensais[mensais.length / 2]) / 2);
            const doModelo = Number(mercado.aluguelMedio) || 0;
            // Só sobrescreve quando o modelo DIVERGE do que as amostras dizem (>5%), para não
            // mexer no caso em que ele acertou. A divergência típica aqui é de ordem de grandeza.
            if (Math.abs(mediana - doModelo) / mediana > 0.05) {
              mercado.__diagAluguel = { doModelo, recalculado: mediana, nAmostras: mensais.length, motivo: 'mediana do valorMensal das locações' };
              mercado.aluguelMedio = mediana;
              if (mercado.consolidado) mercado.consolidado.aluguelMedio = mediana;
              // O yield foi derivado do aluguel ERRADO, então corrigir só o aluguel deixaria a
              // rentabilidade mentindo do lado do número certo. Fórmula ANUAL, a mesma da linha
              // ~787: aluguel × 12 / valor × 100. No caso de Sorocaba, 0,0103 vira ~10,3% a.a.
              const valImovel = Number(mercado.consolidado?.valorEstimadoImovel) || 0;
              if (valImovel > 0) {
                const yBruto = Number(((mediana * 12 / valImovel) * 100).toFixed(2));
                mercado.__diagAluguel.yieldAntes = Number(mercado.consolidado?.yieldBruto) || 0;
                mercado.__diagAluguel.yieldDepois = yBruto;
                if (mercado.consolidado) mercado.consolidado.yieldBruto = yBruto;
              }
            }
          }
        }
        // ═══ LOTE NÃO SE ALUGA — A REGRA DE 03/08, AGORA APLICADA (14/08) ════════════════
        // O prompt manda o modelo devolver `locacoes: []`, `aluguelMedio: 0` e yield 0 para
        // terreno/lote, com a frase "rentabilidade de aluguel para lote é informação FALSA,
        // não informação faltante". `locacoesDaBase` obedece (linha ~690). O caminho do MODELO
        // não: a regra vivia só como instrução em texto, e o modelo a ignorou. Relatado pelo
        // dono em 14/08 num lote em condomínio de Cotia, que saiu com "aluguel médio
        // R$ 3.000,00/mês" — valor de casa, não de terreno vazio.
        // É o padrão do §2b do CLAUDE.md: regra escrita que o código não aplica. Aqui ela vira
        // código. `segCache` é o segmento já resolvido para este imóvel.
        const naoAluga = segCache === 'terreno';
        if (naoAluga) {
          mercado.locacoes = [];
          if (mercado.nivel1) mercado.nivel1.locacoes = [];
          for (const k of NIVEIS) if (mercado[k]) mercado[k].locacoes = [];
          mercado.aluguelMedio = 0;
          if (mercado.consolidado) { mercado.consolidado.aluguelMedio = 0; mercado.consolidado.yieldBruto = 0; mercado.consolidado.yieldLiquido = 0; }
          // A tela precisa saber a DIFERENÇA entre "não apuramos" e "não existe": sem esta
          // marca, zero vira lacuna e alguém tenta preencher de novo.
          mercado.locacaoNaoSeAplica = 'Lote/terreno não tem mercado de locação residencial. O que os portais listam como "terreno para alugar" é outro produto (pátio, área de eventos, área comercial) e não serve de comparável — o retorno aqui é revenda/valorização, não aluguel.';
        }

        // ═══ O YIELD É CONTA, NÃO OPINIÃO (14/08) ════════════════════════════════════════
        // O yield vinha do MODELO. No relatório de Cotia ele devolveu **0,09** — a RAZÃO
        // (36.000 / 386.191,76 = 0,0932), sem o ×100 que o próprio prompt pede. A tela imprimiu
        // "0,09% a.a." onde o número certo é 9,32% a.a.: cem vezes menor, e com cara de
        // resposta. O "yield 0,00%" de 43 relatórios (visto em 07/08) é a mesma falha com
        // arredondamento. Sinal de que ninguém conferia: bruto e líquido saíram IDÊNTICOS,
        // quando o líquido é, por definição do prompt, 15% menor.
        // Yield é função pura de dois números que o servidor já tem — então o servidor calcula,
        // e a resposta do modelo deixa de participar. A trava do aluguel logo acima já fazia
        // isso, mas só quando o aluguel divergia da mediana; quando ele acertava o aluguel e
        // errava a unidade do yield, passava.
        {
          const valImovel = Number(mercado.consolidado?.valorEstimadoImovel) || 0;
          const aluguel = Number(mercado.aluguelMedio) || 0;
          if (valImovel > 0 && aluguel > 0) {
            const yBruto = Number(((aluguel * 12 / valImovel) * 100).toFixed(2));
            const yLiquido = Number((yBruto * 0.85).toFixed(2)); // 15% vacância/despesas, como o prompt define
            if (mercado.consolidado) { mercado.consolidado.yieldBruto = yBruto; mercado.consolidado.yieldLiquido = yLiquido; }
          } else if (mercado.consolidado) {
            // Sem aluguel ou sem valor não há yield — e 0 aqui é ausência declarada, não
            // rentabilidade zero. A tela já trata 0 como "—".
            mercado.consolidado.yieldBruto = 0;
            mercado.consolidado.yieldLiquido = 0;
          }
        }
        mercado.yieldBruto = mercado.consolidado?.yieldBruto || 0;
        mercado.yieldLiquido = mercado.consolidado?.yieldLiquido || 0;
        // O PDF lista TODAS as amostras (nível 1 = mesmo condomínio é a mais relevante;
        // antes só o nível 2 entrava e um lote com amostras só de condomínio saía sem nenhuma).
        mercado.vendas = vendasDe(mercado);
        mercado.locacoes = locacoesDe(mercado);
        // Agregados por nível SEMPRE consistentes com as listas: o repair de JSON truncado
        // preserva os arrays e perde os agregados (que vêm depois) → a tela mostrava
        // "0 amostras · Mín/Médio/Máx R$ 0" ao lado de uma lista cheia. Recalcula no servidor.
        for (const nv of NIVEIS.map((k) => mercado[k]).filter(Boolean)) {
          const vs = (nv.vendas || []).map(v => Number(v.valorM2 ?? v.valor_m2)).filter(x => x > 0).sort((a, b) => a - b);
          nv.totalAmostras = Math.max(Number(nv.totalAmostras) || 0, (nv.vendas?.length || 0) + (nv.locacoes?.length || 0));
          if (vs.length) {
            if (!(Number(nv.precoMedioM2) > 0)) nv.precoMedioM2 = Math.round(vs.reduce((s, x) => s + x, 0) / vs.length);
            if (!(Number(nv.precoMinM2) > 0)) nv.precoMinM2 = Math.round(vs[0]);
            if (!(Number(nv.precoMaxM2) > 0)) nv.precoMaxM2 = Math.round(vs[vs.length - 1]);
          }
        }
        mercado.totalAmostrasVenda = mercado.vendas.length; // o PDF imprime esta contagem (era undefined)
        mercado.pesquisaEm = new Date().toISOString();
        const nA = vendasDe(mercado).length + locacoesDe(mercado).length;
        prog.comparaveis = { status: 'concluido', n: nA };
      }
      prog.contexto = { status: mercado.__instavel ? 'pulado' : 'gerando', n: null };
      await flush();

      // ── ETAPA B — CONTEXTO (BEST-EFFORT): FipeZAP, zoneamento, perfil, segurança, tipologias ──
      // Só roda se a A NÃO falhou (se falhou, vamos ao Índice/transitório — o contexto seria inútil)
      // E se ainda há orçamento além do parecer. Timeout e buscas PRÓPRIOS e curtos: se falhar/
      // estourar, o relatório entrega assim mesmo com os comparáveis da Etapa A (nunca mais esvazia).
      if (!mercado.__instavel && restante() > RESERVA_PARECER + 30000) {
        const ctx = await buscarEtapa({
          prompt: promptContexto(mercadoInputs),
          sistema: 'Você é um perito avaliador imobiliário. Traga referências e contexto da região SÓ de fontes confiáveis; nunca invente (sem base, "encontrado": false). Retorne apenas JSON válido.',
          msBudget: Math.min(55000, restante() - RESERVA_PARECER - 8000), webUses: maxWebB, pauseCap: 4, minReserva: RESERVA_PARECER + 8000,
        });
        if (ctx && !ctx.__falhou) {
          for (const k of ['referenciaFipeZap', 'zoneamento', 'perfilRegiao', 'segurancaPublica', 'outrasTipologias', 'outrosBairros']) {
            if (ctx[k] != null) mercado[k] = ctx[k];
          }
          mercado.__diagContexto = ctx.__diag || null;
          const nB = (mercado.outrosBairros?.length || 0) + Object.values(mercado.outrasTipologias || {}).reduce((s, a) => s + (Array.isArray(a) ? a.length : 0), 0);
          prog.contexto = { status: 'concluido', n: nB };
        } else {
          mercado.__diagContexto = { falhou: true, erro: ctx?.__erroApi || 'sem_resposta' };
          prog.contexto = { status: 'erro', n: null }; // best-effort: NÃO derruba o relatório
        }
      } else if (!mercado.__instavel) {
        prog.contexto = { status: 'pulado', n: null }; // sem orçamento p/ o contexto
      }
      await flush();
    }
    // Parecer entra em geração (a barra sinaliza a última etapa). Best-effort.
    prog.parecer = { status: 'gerando', n: null };
    await flush();
    const buscaInstavel = !!mercado.__instavel;
    const erroApiBusca = mercado.__erroApi || '';

    const precoM2 = Number(mercado.precoMedioM2) || 0;
    // A base do valor de mercado é a ÁREA PRIVATIVA (útil). Fonte de verdade da metragem é a
    // MATRÍCULA/EDITAL: quando o documental já leu e extraiu a privativa (ficha_juridica.
    // areaPrivativaM2), ela PREVALECE sobre a área do site (que às vezes é a total/terreno) e
    // sobre a área do cliente. Sem documental ainda, usa a área informada e a coerência abaixo
    // protege o número. Também lemos avaliação/fonte para a checagem de coerência.
    let areaM2 = Number(mercadoInputs.areaM2) || 0;
    let avalDb = 0, fonteDb = '', areaFonte = areaDoEdital > 0 && areaM2 === areaDoEdital ? 'edital'
      : areaDeOutroDoc && areaM2 === areaDeOutroDoc.valor ? areaDeOutroDoc.fonte : 'informada';
    // Terreno com área conhecida: área de EDIFICAÇÃO lida em documento não é a do lote (24/12, ver api/_tipo-edificado.js).
    const terrenoMedido = /terreno/i.test(String(mercadoInputs.tipoImovel || '')) && areaM2 > 0;
    let imDb = null; // reusado depois para semear/ler o Índice BidPro da microrregião
    try {
      [imDb] = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=fonte,fonte_id,modalidade,ocupacao,valor_avaliacao,valor_minimo,valor_minimo_2,data_leilao,data_leilao_2,area_m2,ficha_juridica,cidade_norm,estado,bairro,latitude,longitude,tem_matricula_doc,forma_pagamento,doc_fatos,ficha_cef,titulo,correcao_edital&limit=1`)).json();
      const n = Number(imDb?.valor_avaliacao) || 0;
      const vminDb = Number(imDb?.valor_minimo) || 0;
      const sentinela = [999999999, 99999999, 9999999999, 111111111, 123456789].includes(n);
      // TRAVA DE CREDIBILIDADE: avaliação que implica desconto >= 88% (aval > 8,3x o mínimo) é
      // quase sempre mis-read do edital ou valor "grudado" de outro lote pelo scraper. NÃO pode
      // virar um "95% OFF" falso no relatório do cliente → trata como ausente (mostra "a
      // confirmar" em vez de mentir). O card/busca é protegido pela limpeza de dados + monitor.
      const implausivel = n > 0 && vminDb > 0 && (1 - vminDb / n) >= 0.88;
      avalDb = (sentinela || implausivel) ? 0 : n;
      if (implausivel) { try { await registrarAnomalia('avaliacao_implausivel', imDb?.fonte || '', imovelId, 'valor_avaliacao',
        `Avaliação R$${Math.round(n)} vs mínimo R$${Math.round(vminDb)} = desconto ~${Math.round((1 - vminDb / n) * 100)}% — implausível/grudada; ignorada no relatório.`); } catch { /* log best-effort */ } }
      fonteDb = imDb?.fonte || '';
      // ÁREA DO ACERVO como fallback — mesma família do bug de Cotia: o servidor JÁ LIA
      // `area_m2` aqui (está no select acima) e mandava imprimir o 0 que veio do cliente.
      // Sem área, `valorMercado = precoM2 × área × 0,9` não computa e o relatório sai sem
      // referência — a ausência que produziu os ROIs impossíveis. Confirmado no banco em
      // 07/08: 4 mercadológicos concluíram sem valor de mercado APESAR de a pesquisa ter
      // achado preço/m², e em 2 deles o acervo tinha a área. Ordem: matrícula > acervo >
      // cliente — a matrícula continua vencendo logo abaixo e no bloco de divergência.
      // `areaFonte` sai no relatório (result.mercado.area.fonte), então 'acervo' é
      // declarado ao cliente como o que é: a área do anúncio do leiloeiro, a confirmar
      // na matrícula — nunca um número mudo passando por medição própria.
      const aAcervo = Number(imDb?.area_m2) || 0;
      if (areaM2 <= 0 && aAcervo >= 5 && aAcervo <= 100000) { areaM2 = aAcervo; areaFonte = 'acervo'; }
      // O anúncio não traz área e ela não veio do edital: quem digitou foi o cliente (a tela diz "informada por você").
      else if (areaM2 > 0 && !(aAcervo > 0) && areaFonte === 'informada') areaFonte = 'cliente';
      const aDoc = Number(imDb?.ficha_juridica?.areaPrivativaM2) || 0;
      const docParcial = matriculaParcial({ texto: textoLoteMat, areaMatricula: aDoc, areaAnuncio: areaAnunciada || aAcervo }).parcial;
      if (aDoc >= 5 && aDoc <= 100000 && !docParcial && !terrenoMedido) { areaM2 = aDoc; areaFonte = 'matricula'; } // autoritativa
    } catch { /* segue com a área informada */ }

    // ── METRAGEM DA MATRÍCULA sem depender do documental (05/08) ────────────────
    // O documental (ficha_juridica) só existe se o cliente já gerou aquele relatório.
    // Aqui colhemos a leitura DETERMINÍSTICA disparada no início (cache-first, custo
    // zero): se a matrícula declara a área privativa, ela PREVALECE sobre a do anúncio
    // — os casos documentados de divergência mostram que o site erra (traz total/
    // terreno) e o R$/m² sai inflado. Divergência > 10% vira aviso EXPLÍCITO no
    // relatório: o cliente precisa saber que o anúncio e a matrícula discordam.
    let divergenciaArea = null;
    if (areaFonte !== 'matricula') {
      // Reusa o que já foi colhido ANTES da busca; só corre atrás de novo se lá não deu tempo.
      // A ESPERA ERA DE 2,5s (15/08): uma leitura por visão de matrícula escaneada leva
      // dezenas de segundos, então essa corrida praticamente sempre devolvia `null` — a
      // "segunda chance" era decorativa. Agora a janela vem do tempo REALMENTE disponível
      // (a busca de mercado, que é a parte cara, já terminou neste ponto), com teto de 30s.
      let mat = matriculaPre;
      if (!mat) {
        const janela2 = Math.min(30000, Math.max(0, restante() - 60000));
        const t2 = Date.now();
        try { mat = await Promise.race([extratoMatriculaP, new Promise(r => setTimeout(() => r(null), janela2))]); } catch { /* best-effort */ }
        console.log('[metragem-doc-2a-chance]', JSON.stringify({
          imovel: String(imovelId), janelaMs: janela2, gastoMs: Date.now() - t2,
          leu: !!mat, via: mat?.via || null, privativa: Number(mat?.areaPrivativaM2) || null,
        }));
      }
      const aMat = Number(mat?.areaPrivativaM2) || 0;
      const matParcial = matriculaParcial({ texto: textoLoteMat, areaMatricula: aMat, areaAnuncio: areaAnunciada || Number(areaM2) || 0 }).parcial;
      // A matrícula chegou DEPOIS da busca e mostra casa no terreno: os comparáveis já são de lote. O parecer avisa e o
      // acervo é corrigido, para a próxima geração já sair como casa (a pesquisa em m² de terreno não é reaproveitada).
      const casaTardia = terrenoMedido && !matParcial ? edificacaoNaMatricula({ matricula: mat, numeroDoLote: imDb?.ficha_cef?.matricula,
        terrenoAnuncio: areaAnunciada, descricao: descricaoImovel }) : null;
      if (casaTardia) {
        mercado.edificacaoTardia = casaTardia;
        try {
          const rt = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&tipo=eq.terreno`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ tipo: 'casa', area_m2: casaTardia.construida }) });
          if (!rt.ok) console.warn('[terreno-com-casa] acervo não corrigido', rt.status);
        } catch (e) { console.warn('[terreno-com-casa] acervo não corrigido', e?.message || e); }
      }
      if (aMat >= 5 && aMat <= 100000 && !matParcial && !terrenoMedido) {
        // A referência da divergência é a área ANUNCIADA, capturada antes de a matrícula
        // sobrescrever o input da busca — senão a comparação seria matrícula×matrícula e o
        // aviso ao cliente nunca dispararia.
        const aAnuncio = areaAnunciada > 0 ? areaAnunciada : (Number(areaM2) || 0);
        if (aAnuncio > 0 && Math.abs(aMat - aAnuncio) / aAnuncio > 0.10) {
          divergenciaArea = {
            anuncio: aAnuncio, matricula: aMat,
            diferencaPct: Math.round(((aMat - aAnuncio) / aAnuncio) * 100),
            fonte: mat.fonteUrl || null,
          };
          try { await registrarAnomalia('area_divergente', fonteDb, imovelId, 'area_m2',
            `Área do anúncio ${aAnuncio} m² vs matrícula ${aMat} m² (${divergenciaArea.diferencaPct > 0 ? '+' : ''}${divergenciaArea.diferencaPct}%) — o relatório usou a da MATRÍCULA.`); } catch { /* best-effort */ }
        }
        areaM2 = aMat; areaFonte = 'matricula';
        // Persiste o nº da matrícula quando o acervo ainda não tem (grátis, durável).
        if (mat.numeroMatricula && !imDb?.numero_matricula) {
          try { await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ numero_matricula: String(mat.numeroMatricula).slice(0, 40) }) }); } catch { /* best-effort */ }
        }
      }
    }

    // Edital venceu até o fim (sem matrícula): grava no lote — card, busca e Índice também ganham.
    // Só aqui, DEPOIS da 2ª chance da matrícula: antes, o acervo ficava com a área do edital mesmo
    // quando o relatório acabava usando a da matrícula (achado da varredura de 04/10).
    if (areaFonte === 'edital' && !(Number(imDb?.area_m2) > 0)) {
      try {
        const rp = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ area_m2: areaM2 }) });
        if (!rp.ok) console.warn('[area-edital] PATCH', rp.status);
      } catch (e) { console.warn('[area-edital]', e?.message); }
    }

    // ── ÁREA NÃO CONFIRMADA NÃO MORRE EM SILÊNCIO (18/08, caso gl_28430 Vila Velha) ────
    // A análise concluiu com área NENHUMA (anúncio 0, acervo 0, matrícula não lida a tempo)
    // e a estimativa saiu ancorada nos comparáveis — o cliente viu "80 m²" que eram dos
    // VIZINHOS. O lote TINHA a matrícula capturada; faltava alguém mandar ler. Vira regra:
    // terminou sem área de matrícula e existe documento → entra na fila de leitura (dedup
    // por imovel_id). A PRÓXIMA geração encontra a área confirmada — o conserto que fiz à
    // mão para o gl_28430, automatizado para todo o acervo. Best-effort: fila é reforço.
    if (areaFonte !== 'matricula' && imDb) {
      try {
        if (/caixa|cef/i.test(String(imDb.fonte || ''))) {
          // `hdniip` é obrigatório: sem ele o banco recusava (400) e o pedido nunca entrou na fila (23/12).
          const hdniip = String(imDb.fonte_id || '').replace(/\D/g, '');
          const rf = hdniip && await sb('cef_matricula_fila?on_conflict=imovel_id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ imovel_id: String(imovelId), hdniip, status: 'pendente' }) });
          if (!rf || !rf.ok) console.warn('[metragem-doc] matrícula da Caixa não entrou na fila', String(imovelId), rf ? rf.status : 'sem número do imóvel');
        } else if (imDb.tem_matricula_doc) {
          await sb('documentos_fila?on_conflict=imovel_id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ imovel_id: String(imovelId), status: 'pendente', solicitado_em: new Date().toISOString() }) });
        }
      } catch { /* fila é reforço, não caminho crítico da geração */ }
    }

    // ── CONDIÇÕES DO EDITAL (colhe o extrato disparado lá no início; a busca de mercado
    // já deu o tempo de sobra — se ainda não terminou em 3s, segue sem ele). Divergente
    // (edital de OUTRO lote anexado por engano) → descarta + anomalia; nunca "confirma"
    // no relatório um documento que não bate com o lote.
    let extratoDoc = editalPre; // já colhido antes da busca (identidade); não relê
    try { if (!extratoDoc) extratoDoc = await Promise.race([extratoEditalP, new Promise(r => setTimeout(() => r(null), 3000))]); } catch { /* best-effort */ }
    if (extratoDoc && extratoDoc.pertenceAoLote === false) {
      try { await registrarAnomalia('edital_divergente', fonteDb, imovelId, 'anexos', `Edital lido (${extratoDoc.fonteUrl || '?'}) diverge dos valores do lote — extrato descartado no mercadológico.`); } catch { /* log best-effort */ }
      extratoDoc = null;
    }
    if (extratoDoc) {
      // Avaliação do edital cobre a lacuna do card (com as MESMAS travas de sanidade do
      // garantirValores) e é persistida — o acervo inteiro se beneficia, não só o relatório.
      const aEd = Number(extratoDoc.avaliacao) || 0;
      const vmDb = Number(imDb?.valor_minimo) || 0;
      if (!(avalDb > 0) && aEd > 0 && (vmDb <= 0 || (aEd > vmDb && (1 - vmDb / aEd) < 0.88))) {
        avalDb = aEd;
        try {
          await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({
            valor_avaliacao: aEd,
            ...(vmDb > 0 && aEd >= vmDb ? { desconto_percentual: Math.round((1 - vmDb / aEd) * 100), viavel: (1 - vmDb / aEd) >= 0.3, score_viabilidade: Math.min(100, Math.round((1 - vmDb / aEd) * 150)) } : {}),
          }) });
        } catch { /* patch best-effort */ }
      }
      // Praças do edital completam as colunas VAZIAS (nunca sobrescrevem o scraper): a
      // escolha da praça de referência abaixo passa a enxergar a 2ª praça/datas reais.
      // `|| []` como cinto e suspensório: `extratoEdital` passou a SEMPRE devolver `pracas`
      // (17/08), mas iterar sem guarda sobre o retorno de um módulo best-effort é o que
      // derrubou a geração inteira quando o caminho de visão apareceu — o relatório do
      // cliente morreu com "Cannot read properties of undefined (reading 'find')".
      const pracasEd = extratoDoc.pracas || [];
      const p1 = pracasEd.find(p => p.n === 1);
      const p2 = pracasEd.find(p => p.n === 2);
      // TRAVA DE COERÊNCIA ANTES DE GRAVAR O VALOR (28/08). O único teste era `p2.valor !==
      // valor_minimo`, e por isso entrou R$ 136.999,99 num lote avaliado em R$ 267.052,71 —
      // 60% de R$ 228.333,33, uma avaliação que não é a deste imóvel. O erro só apareceu na
      // tela porque o preço do site é `least()` entre as praças: valor errado PARA BAIXO
      // sempre vira a manchete, o filtro de busca e o selo de desconto. O viés é o ponto —
      // um erro para cima seria ignorado em silêncio, um para baixo é sempre visível.
      // A defesa principal está no extrator (o percentual declarado no edital vence o "R$"
      // solto); aqui fica a rede: 2ª praça acima da avaliação é impossível.
      // 02/09 (MEGA J126875): a trava acima NÃO pega o edital DESATUALIZADO. O edital
      // (PDF de 16/07) avaliava em R$ 228.333,33 (60% = R$ 137.000); o leiloeiro já
      // publicava a avaliação atualizada pela tabela do TJ (R$ 265.984,50 → 2ª praça
      // R$ 159.590,70). 137.000 < 265.984 passou, virou `valor_minimo_ref` (LEAST) e foi
      // manchete, filtro de busca, alerta e relatório com um lance que não existe mais.
      // A régua: se o edital declara uma avaliação (ou 1ª praça) que NÃO bate com a do
      // leiloeiro (>2%), os VALORES dele são de outra base (desatualizado ou de outro
      // lote) — não gravam. As datas têm regra própria, logo abaixo.
      const valoresBatem = editalValoresBatem({ avalDb, extratoAvaliacao: extratoDoc.avaliacao, p1Valor: p1?.valor });
      // 03/09 (MESMO LOTE, achado do dono ao regenerar): a trava acima protegia a COLUNA do
      // banco (valor_minimo_2 nunca recebia o R$ 136.999,99 errado), mas `mercado.condicoesEdital
      // .pracas` — o que o RELATÓRIO mostra e o que vai no PROMPT do parecer como "fonte de
      // verdade" (linha ~2939) — seguia recebendo os MESMOS valores incoerentes sem filtro. O
      // cliente via "Lance mínimo R$ 159.590,70" no topo da ficha e "1ª praça R$ 228.333,00 · 2ª
      // praça R$ 137.000,00" no corpo do relatório: três números, nenhum deles conciliado com os
      // outros dois. `valoresBatem` agora gate os DOIS destinos (grava E exibe), não só o banco.
      if (imDb) {
        const patchPr = {};
        const p2Coerente = p2?.valor > 0 && (!(avalDb > 0) || p2.valor <= avalDb) && valoresBatem;
        if (p2?.valor > 0 && !p2Coerente) {
          try { await registrarAnomalia('valor_praca_incoerente', fonteDb, imovelId, 'valor_minimo_2', valoresBatem
            ? `Edital deu 2ª praça R$ ${p2.valor} contra avaliação R$ ${avalDb} — descartado.`
            : `Edital avalia em R$ ${(Number(extratoDoc.avaliacao) || 0) || (Number(p1?.valor) || 0)} e o leiloeiro em R$ ${avalDb} (>2%): os valores do edital são de outra base (desatualizado ou de outro lote) — 2ª praça R$ ${p2.valor} descartada.`); } catch { /* rastro best-effort */ }
        }
        if (!(Number(imDb.valor_minimo_2) > 0) && p2Coerente && p2.valor !== (Number(imDb.valor_minimo) || 0)) {
          imDb.valor_minimo_2 = p2.valor; patchPr.valor_minimo_2 = p2.valor;
        }
        // A DATA da 2ª praça é o PRAZO PARA DAR LANCE (vira `data_fim`) e NÃO pode ficar
        // dependendo do VALOR: quando o lance da 2ª praça já estava preenchido — ou quando o
        // edital só publica a data —, o prazo real nunca era gravado. Mesmo defeito que
        // escondia a 2ª data na tela em 02/08, aqui no lado da escrita.
        if (p2?.data && !imDb.data_leilao_2) { imDb.data_leilao_2 = p2.data; patchPr.data_leilao_2 = p2.data; }
        if (p1?.data && !imDb.data_leilao) { imDb.data_leilao = p1.data; patchPr.data_leilao = p1.data; }
        // Edital sem praça DATADA (ou sem praça nenhuma — alienação/venda por proposta): usa as
        // datas ancoradas do texto. Cobre o lote cujo LEILOEIRO não publica data na página, mas
        // o edital publica (achado do dono em 03/08). Só preenche COLUNA VAZIA: a página do
        // leiloeiro continua sendo a fonte de verdade quando ela diz alguma coisa.
        const dEd = extratoDoc.datas;
        if (dEd) {
          if (!imDb.data_leilao && dEd.inicio) { imDb.data_leilao = dEd.inicio; patchPr.data_leilao = dEd.inicio; }
          if (!imDb.data_leilao_2 && dEd.fim) { imDb.data_leilao_2 = dEd.fim; patchPr.data_leilao_2 = dEd.fim; }
        }
        // CONFERIR ≠ só COMPLETAR (23/08, regra do dono após o caso Ville de Lyon: o
        // acervo dizia 24/09 — o teto de encerramento da plataforma — e o edital,
        // "praça única — 25/08 15h"; o preenche-só-vazio jamais corrigiria). Quando o
        // edital traz data de PRAÇA EXPLÍCITA divergindo em mais de 1 dia do acervo, o
        // DOCUMENTO oficial vence: corrige o lote e deixa rastro em relatorio_anomalias
        // (a mesma divergência repetindo numa fonte = o scraper dela lê o campo errado).
        // Só as praças estruturadas (p1/p2) corrigem; as datas ancoradas genéricas (dEd)
        // seguem completando vazio — confiança menor não sobrescreve dado existente.
        const DIA_MS = 86400000;
        const divergeDoAcervo = (doc, atual) => {
          const a = Date.parse(doc), b = Date.parse(atual);
          return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) > DIA_MS;
        };
        // ENCERRAMENTO DA PRAÇA: o documento SEMPRE vence, porque aqui ele leu um prazo E
        // SABE que é um prazo ("se encerrará no dia 10/09/2026"). É a única leitura sobre a
        // qual não há ambiguidade, e por isso é a única autorizada a encurtar a janela.
        if (p1?.fim) { imDb.praca1_fim = p1.fim; patchPr.praca1_fim = p1.fim; }
        if (p2?.fim) { imDb.praca2_fim = p2.fim; patchPr.praca2_fim = p2.fim; }

        // ⚠️ A REGRA DE 23/08 ("o documento oficial vence") ESTAVA CERTA NA INTENÇÃO E ERRADA
        // NA DIREÇÃO (28/08). Ela venceu com uma leitura PIOR: o extrator pegava a primeira
        // data da janela — sempre o INÍCIO da praça — e sobrescrevia o prazo correto que o
        // scraper tinha capturado. O rastro de hoje diz tudo: "Acervo dizia 2026-09-10T14:30;
        // edital diz 2026-08-17 — corrigido pelo documento". O acervo estava certo. Em 25/08
        // aconteceu o mesmo (31/08 → 26/08): as duas moveram a data PARA TRÁS, porque o
        // início é sempre anterior ao fim. O viés era sistemático, não azar.
        //
        // Agora `p.data` é declaradamente o INÍCIO e vai para as colunas de início. Ele só
        // sobrescreve um valor existente quando NÃO encurta o prazo efetivo — e a assimetria
        // é o motivo: encurtar por engano some com o lote e recusa o relatório de quem ainda
        // pode dar lance (custo alto e silencioso); manter um dia a mais apenas adia uma
        // baixa que o próprio scraper faz quando o lote some da fonte.
        //
        // A EXCEÇÃO PRESERVA O CASO VILLE DE LYON (23/08): quando o edital declara PRAÇA
        // ÚNICA, ele é completo sobre a estrutura do leilão, e aí encurtar é legítimo — era
        // o acervo carregando o teto de encerramento da plataforma (24/09) contra uma praça
        // única em 25/08.
        const pracaUnica = pracasEd.length === 1 && !p2;
        const encurtaPrazo = (novaData, atual) => {
          const a = Date.parse(novaData), b = Date.parse(atual);
          return Number.isFinite(a) && Number.isFinite(b) && a < b;
        };
        // 02/09 (MEGA J126875, o mesmo lote): `p1.fim` existia (20/08) e por isso o "recuo
        // sem prova" não segurou — o edital dizia "1ª praça de 17/08 a 20/08" e o acervo
        // carregava a praça VIGENTE (2ª, encerra 10/09). Data de início JÁ PASSADA não pode
        // ser a correção de uma data FUTURA que o leiloeiro publica agora: o documento é
        // estático, o site é vivo. Ville de Lyon (23/08) segue coberto — lá a praça única
        // (25/08) ainda estava no futuro quando corrigiu o teto da plataforma (24/09).
        const jaPassou = (d) => { const t = Date.parse(d); return Number.isFinite(t) && t < Date.now() - DIA_MS; };
        const acervoNoFuturo = (d) => { const t = Date.parse(d); return Number.isFinite(t) && t > Date.now(); };
        // FORA DO CALENDÁRIO DO EDITAL (11/11, Cravo 12733, pedido do dono: "não pode se repetir").
        // O edital trazia o calendário COMPLETO — 1º leilão 21/01/2027 e 2º 28/01/2027, os dois no
        // futuro — e o acervo carregava 09/03/2027, DEPOIS da última praça. O "recuo sem prova"
        // protege o prazo quando o documento pode estar falando do INÍCIO de uma praça que vai além;
        // mas uma data posterior à ÚLTIMA praça do edital não é prazo de nada: é data errada. Mesma
        // lógica da praça única (o edital é completo sobre a estrutura), estendida às duas praças.
        const ultimaPracaEd = p2?.fim || p2?.data || null;
        const foraDoCalendario = !!(p1?.data && ultimaPracaEd && !jaPassou(p1.data) && imDb.data_leilao
          && Date.parse(imDb.data_leilao) > Date.parse(ultimaPracaEd) + DIA_MS);
        if (p1?.data && imDb.data_leilao && divergeDoAcervo(p1.data, imDb.data_leilao)) {
          const pracaVencida = jaPassou(p1.data) && acervoNoFuturo(imDb.data_leilao);
          const recuaSemProva = (encurtaPrazo(p1.data, imDb.data_leilao) && !p1.fim && !pracaUnica && !foraDoCalendario) || pracaVencida;
          try {
            await registrarAnomalia('data_divergente_edital', fonteDb, imovelId, 'data_leilao',
              `Acervo dizia ${imDb.data_leilao}; edital diz ${p1.data} — ${recuaSemProva ? (pracaVencida ? 'MANTIDO o acervo (o edital aponta praça já encerrada; o leiloeiro publica data futura).' : 'MANTIDO o acervo (o edital recuaria o prazo sem dizer que é encerramento).') : 'corrigido pelo documento.'}`,
              // corrigido = nada pendente; mantido = divergência de verdade, fica em aberto.
              // EXCETO praça vencida (02/10, FRANCO 9225): documento estático × site vivo é a regra
              // de 02/09 funcionando — não há o que decidir, e em aberto acendia o invariante à toa.
              !recuaSemProva || pracaVencida);
          } catch { /* rastro best-effort */ }
          if (!recuaSemProva) { imDb.data_leilao = p1.data; patchPr.data_leilao = p1.data; }
        }
        if (p2?.data && imDb.data_leilao_2 && divergeDoAcervo(p2.data, imDb.data_leilao_2)) {
          const pracaVencida2 = jaPassou(p2.data) && acervoNoFuturo(imDb.data_leilao_2);
          const recuaSemProva = (encurtaPrazo(p2.data, imDb.data_leilao_2) && !p2.fim) || pracaVencida2;
          if (!recuaSemProva) { imDb.data_leilao_2 = p2.data; patchPr.data_leilao_2 = p2.data; }
          else {
            try { await registrarAnomalia('data_divergente_edital', fonteDb, imovelId, 'data_leilao_2', `Acervo dizia ${imDb.data_leilao_2}; edital diz ${p2.data} — MANTIDO o acervo (${pracaVencida2 ? 'o edital aponta praça já encerrada; o leiloeiro publica data futura' : 'recuo sem encerramento declarado'}).`, pracaVencida2); } catch { /* rastro best-effort */ }
          }
        }
        // Edital com PRAÇA ÚNICA e acervo carregando uma "2ª praça": ela não existe —
        // apaga (a praça fantasma inventava um mês de folga que custaria o leilão).
        if (p1?.data && !p2 && pracasEd.length === 1 && imDb.data_leilao_2) {
          imDb.data_leilao_2 = null; patchPr.data_leilao_2 = null;
        }
        // VALORES: CONFERIR ≠ SÓ COMPLETAR (07/10, pedido do dono: "faça o sistema corrigir também
        // os valores errados ao gerar relatório" — caso LJUD 217021, lance de R$ 1,6 mi que o site
        // não mostra). Até aqui o edital só preenchia valor VAZIO; um lance que a coleta trouxe
        // ERRADO seguia errado no card, na busca e no relatório. Agora o edital corrige, com as
        // mesmas travas que já protegem as datas e mais três próprias de valor:
        //   1. `valoresBatem` — o edital confere com a avaliação do anúncio (não é edital velho
        //      nem de outro lote); sem isso nada é corrigido.
        //   2. plausibilidade — 2ª praça ≤ 1ª praça ≤ avaliação (+5%).
        //   3. faixa — só corrige diferença de 2% a 4× (fora disso é mais provável o edital de
        //      vários lotes do que um erro de coleta: vira anomalia em aberto para olho humano).
        // E uma regra de semântica: se `valor_minimo` já é o valor da 2ª praça (o site mostra a
        // praça VIGENTE), ele está certo — não "corrige" para a 1ª. O rastro (de → para) fica em
        // `correcao_edital`, que o coletor consulta para não regravar o mesmo valor errado.
        if (valoresBatem) {
          const p1v = Number(p1?.valor) || 0, p2v = Number(p2?.valor) || 0;
          const vm1 = Number(imDb.valor_minimo) || 0, vm2 = Number(imDb.valor_minimo_2) || 0;
          const aRef = avalDb > 0 ? avalDb : (Number(aEd) || 0);
          const difere = (novo, atual) => novo > 0 && atual > 0 && Math.abs(novo - atual) / atual > 0.02;
          const naFaixa = (novo, atual) => novo / atual <= 4 && novo / atual >= 0.25;
          const perto = (x, y) => x > 0 && y > 0 && Math.abs(x - y) / y <= 0.02;
          const plausivel = (!p1v || !p2v || p2v <= p1v * 1.001) && (!aRef || !p1v || p1v <= aRef * 1.05);
          const corr = {};
          const corrigir = (col, atual, novo) => {
            if (!difere(novo, atual)) return;
            if (!plausivel || !naFaixa(novo, atual)) {
              registrarAnomalia('valor_divergente_edital', fonteDb, imovelId, col, `Acervo ${col}=R$ ${atual}; edital diz R$ ${novo} — MANTIDO (${!plausivel ? 'valores do edital incoerentes entre si' : 'diferença acima de 4×: edital de vários lotes?'}). Conferir.`).catch(() => {});
              return;
            }
            corr[col] = { de: atual, para: novo };
            imDb[col] = novo; patchPr[col] = novo;
          };
          // 1ª praça já passou e há 2ª: o lance VIGENTE é o da 2ª — corrigir para a 1ª (mais alta e
          // vencida) seria o erro que o QA de 12/10 apontou no 1acdc4e.
          const d1 = String(p1?.data || imDb.data_leilao || '').slice(0, 10);
          const primeiraPassou = p2v > 0 && /^\d{4}-\d{2}-\d{2}$/.test(d1) && Date.parse(`${d1}T23:59:59-03:00`) < Date.now();
          if (primeiraPassou) corrigir('valor_minimo', vm1, p2v);
          else if (!perto(vm1, p2v)) corrigir('valor_minimo', vm1, p1v);
          corrigir('valor_minimo_2', vm2, p2v);
          if (Object.keys(corr).length) {
            patchPr.correcao_edital = { ...(imDb.correcao_edital || {}), ...corr, em: new Date().toISOString(), fonte: extratoDoc.fonteUrl || null };
            const vmNovo = Number(patchPr.valor_minimo ?? imDb.valor_minimo) || 0;
            if (avalDb > 0 && vmNovo > 0 && avalDb >= vmNovo) {
              patchPr.desconto_percentual = Math.round((1 - vmNovo / avalDb) * 100);
              patchPr.viavel = (1 - vmNovo / avalDb) >= 0.3;
              patchPr.score_viabilidade = Math.min(100, Math.round((1 - vmNovo / avalDb) * 150));
            }
            registrarAnomalia('valor_corrigido_edital', fonteDb, imovelId, Object.keys(corr).join(','),
              Object.entries(corr).map(([k, v]) => `${k}: R$ ${v.de} → R$ ${v.para}`).join('; ') + ' — corrigido pelo edital.', true).catch(() => {});
          }
        }
        if (Object.keys(patchPr).length) {
          try { await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patchPr) }); } catch { /* best-effort */ }
        }
      }
      // Vai no result (dentro de mercado): o front/PDF mostram e o parecer cita.
      // `valoresBatem` (calculado acima, achado do dono 03/09): quando o edital é de outra base
      // (desatualizado ou de outro lote), os VALORES não vão pro relatório nem pro prompt do
      // parecer — só a data continua (tem validação própria, mais abaixo). Sem isto o cliente
      // via um "lance mínimo" no topo e uma tabela de praças com número diferente no corpo do
      // mesmo relatório, e o parecer citava o número velho como "fonte de verdade".
      // Antes de desistir do valor, tenta DERIVAR do que o próprio anúncio já confirma
      // (`derivarPracasDoAnuncio` — ver comentário na função, mesmo achado do dono 03/09).
      const pracasDerivadas = valoresBatem ? null : derivarPracasDoAnuncio({
        modalidade: imDb?.modalidade, avalDb, valorMinimo: imDb?.valor_minimo, valorMinimo2: imDb?.valor_minimo_2,
        dataLeilao2: imDb?.data_leilao_2, p1, p2,
      });
      // A DATA EXIBIDA é a que a reconciliação ACIMA (linhas 2612-2629) decidiu gravar
      // (imDb.data_leilao/_2), não a bruta do PDF (p1.data/p2.data) — achado do dono, 12/09:
      // quando o edital está desatualizado e a reconciliação conclui "MANTIDO o acervo" (o
      // documento erra a data), o cartão "Condições lidas no edital" seguia mostrando a data
      // velha do PDF, divergindo da data real já corrigida e exibida no resto da MESMA tela.
      // `imDb.data_leilao` é timestamptz completo ("2026-09-15T09:00:00-03:00"); `p.data` e o
      // formatador da tela (`dataBr`, Analise.jsx) esperam "AAAA-MM-DD" puro. Sem o `slice(0,10)`
      // o texto saía quebrado ("03:00/15T09:00:00/09/2026" em vez de "15/09/2026") — regressão
      // do próprio fix acima, pega na mesma sessão ao conferir o resultado no imóvel real.
      const dataParaExibir = (n) => {
        const v = n === 1 ? imDb?.data_leilao : n === 2 ? imDb?.data_leilao_2 : null;
        return v ? String(v).slice(0, 10) : null;
      };
      // Sem 2ª praça no acervo real (imDb.data_leilao_2 nulo) E o documento não é confiável
      // (valoresBatem=false), não fabrica uma — mesmo que o PDF (possivelmente de outro lote,
      // possivelmente só desatualizado) descreva duas. Quando valoresBatem=true (documento
      // confere com o anúncio atual), a leitura de `pracasEd` segue confiável por si e não
      // passa por este filtro — o scraper às vezes não captura a 2ª data isoladamente, e isso
      // não pode apagar uma 2ª praça real que o PRÓPRIO documento correto confirma.
      const pracasParaExibir = (valoresBatem ? pracasEd : (pracasDerivadas || pracasEd.map(p => ({ ...p, valor: null })))
        .filter(p => p.n !== 2 || imDb?.data_leilao_2))
        .map(p => ({ ...p, data: dataParaExibir(p.n) || p.data }));
      mercado.condicoesEdital = {
        pracas: pracasParaExibir,
        valoresDesatualizados: !valoresBatem,
        datas: extratoDoc.datas || null,
        formaPagamento: extratoDoc.formaPagamento || null,
        avaliacao: valoresBatem ? (aEd || null) : null,
        fonte: extratoDoc.fonteUrl || null,
        // REGRAS ESTRUTURADAS p/ projeção de fluxo de caixa (05/08): à vista?, parcelas,
        // sinal/caução, comissão do leiloeiro, prazo de pagamento, financiável/FGTS.
        regrasPagamento: extratoDoc.pagamento || null,
        // CUSTOS DECLARADOS (06/08): taxa administrativa, IPTU e condomínio — carrego e
        // débito separados. O front aplica na projeção (campos da viabilidade) e o parecer
        // cita como número do DOCUMENTO, não premissa.
        custos: extratoDoc.custos || null,
        identidade: extratoDoc.identidade || null,
      };
      // O AGENTE APRENDE: cada leitura bem-sucedida vota no padrão do leiloeiro ×
      // modalidade. Só de documento que PERTENCE ao lote (extratos divergentes já
      // foram descartados acima) — o consenso não pode ser envenenado por edital alheio.
      if (extratoDoc.pagamento && !extratoDoc.deCache) {
        try { await pagamentoAprender(fonteDb, String(imDb?.modalidade || ''), extratoDoc.pagamento); } catch { /* best-effort */ }
      }
    }
    // CONDIÇÕES DE PAGAMENTO LIDAS PELO DOCUMENTAL (15/10, terreno judicial TJSP em Santana de Parnaíba): o
    // documental leu "à vista ou parcelado: sinal de 50% + duas parcelas de 25%" e o mercadológico saiu só à vista,
    // porque a projeção olha o edital/ficha/título e nunca o que o documental extraiu. Entra quando o edital não
    // trouxe regra de parcelamento — documento lido vale mais que o padrão do leiloeiro (logo abaixo).
    // CAMADAS DE PROVA DO PAGAMENTO (15/11, arena — classe Brooklin): cada fonte guardada SEPARADA, antes de os blocos
    // abaixo fundirem tudo em `regrasPagamento`. É daqui que `condicoesPagamento` (origem por campo + cenário inicial
    // decidido no servidor) é montado no fim — a tela e o PDF leem esse objeto em vez de decidir por conta própria.
    const camadasPag = {
      edital: mercado?.condicoesEdital?.regrasPagamento ? { regras: mercado.condicoesEdital.regrasPagamento, texto: mercado.condicoesEdital.formaPagamento || '' } : null,
    };
    {
      const rpAtual = mercado.condicoesEdital?.regrasPagamento;
      const semParcelaNoEdital = !rpAtual || !(Number(rpAtual.parcelas) >= 2 || rpAtual.parcelamentoPermitido === true || rpAtual.financiavel === true);
      if (semParcelaNoEdital) {
        try {
          const rDoc = await sb(`analises_documental?imovel_id=eq.${encodeURIComponent(String(imovelId))}&status=eq.concluida&select=result->extracao->>formaPagamento&order=updated_at.desc&limit=1`);
          const [dRow] = rDoc.ok ? await rDoc.json() : [];
          const formaTxt = dRow?.formaPagamento || '';
          const doDoc = formaTxt ? extrairPagamentoTexto(formaTxt) : null;
          if (doDoc) camadasPag.documental = { regras: doDoc, texto: formaTxt };
          if (doDoc &&(Number(doDoc.parcelas) >= 2 || doDoc.parcelamentoPermitido === true || doDoc.financiavel === true)) {
            mercado.condicoesEdital = { ...(mercado.condicoesEdital || {}),
              regrasPagamento: { ...(rpAtual || {}), ...Object.fromEntries(Object.entries(doDoc).filter(([, v]) => v !== null)), parcelamentoPermitido: true },
              regrasOrigem: 'documental', regrasTexto: formaTxt.slice(0, 400) };
          }
        } catch (e) { console.warn('[analise] condições do documental:', e?.message); }
      }
    }
    // CONDIÇÃO ANUNCIADA PELO VENDEDOR (04/11, Campinas/SUPERBID 2af9c54c): o título dizia "Entrada de 30% +
    // Saldo em 240x" e o edital (regras genéricas do Banco Inter) só "à vista ou financiado com o vendedor",
    // sem números. Como o edital EXISTIA, `regrasPagamento` = {aVista, fgts, comissão} e a projeção saiu 100%
    // à vista no mês 0 — o título nunca era consultado neste caminho. Completa SÓ os campos que o documento
    // não disse (o edital continua mandando no que afirma); 240x cai na regra de financiamento de
    // `aplicarCondicoesEdital` (juros do sistema, condição não confirmada).
    {
      const rpAtual = mercado.condicoesEdital?.regrasPagamento;
      const semParcela = !rpAtual || !(Number(rpAtual.parcelas) >= 2 || Number(rpAtual.sinalPct) > 0);
      const txtAnuncio = String(imDb?.titulo || '');
      const doAnuncio = semParcela && txtAnuncio ? extrairPagamentoTexto(txtAnuncio) : null;
      if (doAnuncio) camadasPag.anuncio = { regras: doAnuncio, texto: txtAnuncio };
      if (doAnuncio && (Number(doAnuncio.parcelas) >= 2 || Number(doAnuncio.sinalPct) > 0) && rpAtual?.parcelamentoPermitido !== false) {
        const preencher = Object.fromEntries(Object.entries(doAnuncio).filter(([k, v]) => v !== null && (rpAtual?.[k] ?? null) === null));
        mercado.condicoesEdital = { ...(mercado.condicoesEdital || {}),
          regrasPagamento: { ...(rpAtual || {}), ...preencher, ...(Number(doAnuncio.parcelas) >= 2 ? { parcelamentoPermitido: true } : {}) },
          regrasOrigem: mercado.condicoesEdital?.regrasOrigem || (rpAtual ? 'edital+anuncio' : 'anuncio'),
          regrasTexto: mercado.condicoesEdital?.regrasTexto || txtAnuncio.slice(0, 400) };
        console.log('[pagamento-anuncio]', JSON.stringify({ imovel: String(imovelId), preencheu: Object.keys(preencher) }));
      }
    }
    // EDITAL NÃO LIDO (escaneado/judicial/sem PDF): herda o CONSENSO aprendido do
    // leiloeiro × modalidade, sempre rotulado como estimativa com a base declarada —
    // o cliente vê "padrão deste leiloeiro (N editais lidos)", nunca um número órfão.
    if (!mercado.condicoesEdital?.regrasPagamento && fonteDb) {
      try {
        const prior = await pagamentoPrior(fonteDb, String(imDb?.modalidade || ''));
        if (prior) {
          const { amostras, ...regras } = prior;
          mercado.condicoesEdital = {
            ...(mercado.condicoesEdital || {}),
            regrasPagamento: regras,
            regrasOrigem: 'padrao_leiloeiro',
            regrasAmostras: amostras,
          };
          camadasPag.prior = { regras, amostras };
        }
      } catch { /* best-effort */ }
    }
    // FIPEZAP OFICIAL (15/11, arena — Fase 3): a "Referência FipeZAP" do relatório era o que a pesquisa da IA declarava
    // (Salvador a R$ 12.434/m² com 2 valores; Goiânia "casa" — o índice é de apartamentos). Agora vem da série publicada
    // pela Fipe (fipezap_cidade, scripts/fipezap-ingerir.mjs). Cidade fora da série: o número da IA fica, rotulado como
    // não conferido. Não entra no valor — é referência.
    if (mercado && imDb?.cidade_norm && imDb?.estado) {
      try {
        const rFz = await sb(`fipezap_cidade?cidade_norm=eq.${encodeURIComponent(imDb.cidade_norm)}&uf=eq.${encodeURIComponent(String(imDb.estado).toUpperCase())}&venda_m2=gt.0&select=mes,venda_m2,cidade_rotulo&order=mes.desc&limit=13`);
        const serie = rFz.ok ? await rFz.json() : null;
        if (!rFz.ok) console.error('[fipezap-oficial] leitura falhou: HTTP', rFz.status);
        if (Array.isArray(serie) && serie.length) {
          const ult = serie[0], ano = serie.find((x) => String(x.mes).slice(0, 7) === `${Number(String(ult.mes).slice(0, 4)) - 1}${String(ult.mes).slice(4, 7)}`);
          mercado.referenciaFipeZap = { encontrado: true, oficial: true, precoMedioM2: Math.round(Number(ult.venda_m2)),
            valorizacao12m: ano && Number(ano.venda_m2) > 0 ? Math.round((Number(ult.venda_m2) / Number(ano.venda_m2) - 1) * 1000) / 10 : null,
            mesReferencia: String(ult.mes).slice(0, 7), localidade: `${ult.cidade_rotulo || imDb.cidade_norm} (média de apartamentos da cidade)`,
            fonte: 'FipeZAP — série oficial da Fipe', url: 'https://www.fipe.org.br/pt-br/indices/fipezap/' };
        } else if (Array.isArray(serie)) {
          // Cidade fora das 56 da série (29/12): Mogi saiu com a média NACIONAL (R$ 10.100) como se fosse dela. Sem número, nem na tela nem no parecer.
          mercado.referenciaFipeZap = { encontrado: false, oficial: false, fonte: 'cidade fora da série oficial do FipeZAP' };
        } else if (mercado.referenciaFipeZap?.encontrado) { // não deu para ler a série: fica, rotulado
          mercado.referenciaFipeZap = { ...mercado.referenciaFipeZap, oficial: false, fonte: 'declarado pela pesquisa (não conferido na série oficial)' };
        }
      } catch (e) { console.error('[fipezap-oficial] falhou:', e?.message || e); }
    }
    // UM DECISOR SÓ (15/11, arena): servidor monta as condições com origem por campo e decide o cenário inicial; a tela
    // abre nele. Sem prova forte (trecho citado do edital ou ficha da Caixa) abre À VISTA — o erro do lado seguro.
    if (mercado) {
      try {
        mercado.condicoesPagamento = montarCondicoesPagamento({ ...camadasPag, fichaCef: imDb?.ficha_cef || null, modalidade: imDb?.modalidade || imovel?.modalidade || '' });
        console.log('[condicoes-pagamento]', JSON.stringify({ imovel: String(imovelId), cenario: mercado.condicoesPagamento.cenarioInicial, campos: Object.fromEntries(Object.entries(mercado.condicoesPagamento.campos).map(([k, v]) => [k, v.origem])) }));
      } catch (e) { console.error('[condicoes-pagamento] não montado:', e?.message || e); }
    }
    // VALOR type-correct: o avaliador (IA) calcula valorEstimadoImovel pelo MÉTODO DO TIPO
    // (m² privativo/construído, m² de terreno, hectare, terreno excedente à parte) — preferimos
    // esse número. Só caímos no m²×área quando a IA não o forneceu E a base é por m² construído/
    // privativo (residencial/comercial/industrial); terreno/rural sem estimativa ficam sem valor
    // (o front pede o dado) em vez de multiplicar a régua errada.
    const baseTipo = baseAvaliacaoPorTipo(mercadoInputs.tipoImovel || imovel?.tipo);

    // RESTRIÇÃO TERRITORIAL (30/09, decisão do dono — opção 3): com 3+ comparáveis DENTRO da
    // mesma APRM/UC, só eles contam; com menos, o valor fica com alerta explícito. Antes da conta
    // ponderada abaixo, para ela também só enxergar as amostras de dentro. Ver _restricao-amostras.js.
    if (mercado && mercadoInputs?.restricoes) {
      try {
        aplicarRestricaoNasAmostras(mercado, { restricoes: mercadoInputs.restricoes,
          // m² de TERRENO para terreno/rural; m² privativo/construído para o resto; vaga (unidade) → 0 = alerta.
          areaM2: ['terreno', 'rural'].includes(baseTipo) ? (Number(mercadoInputs.areaTerrenoM2) || Number(areaM2) || 0)
            : baseTipo === 'unidade' ? 0 : (Number(areaM2) || 0) });
      } catch (e) { console.error('[gerar-analise] restrição nas amostras:', e?.message || e); }
    }

    // ─── R$/m² PONDERADO POR PROXIMIDADE — a conta passa a ser CÓDIGO (13/08) ──────────────
    // Até aqui o número da capa era o que a IA escrevia em `valorEstimadoImovel`, seguindo uma
    // instrução em texto. Sem conta determinística, a MESMA microrregião de Guarulhos saiu
    // entre R$ 4.209 e R$ 7.248/m² dependendo da análise que se abrisse. Agora a IA continua
    // ACHANDO e DESCREVENDO os anúncios (o que ela faz bem) e `_valor-mercado.js` faz a conta:
    // descarta o que não é comparável (o próprio leilão, anúncio sem preço, aluguel travestido
    // de venda, fora do raio, discrepante da mediana) e pondera por proximidade × recência.
    // Só se aplica a bases por m² privativo/construído — terreno/rural/hectare/unidade seguem
    // com o método type-aware da IA, que a régua do m² não substitui.
    let avalPond = null;
    try {
      if (['residencial', 'comercial', 'industrial'].includes(baseTipo) && areaM2 > 0) {
        let base = { 1: [], 2: [], 3: [] };
        try {
          base = await amostrasBaseParaValor(imDb, segmentoIndice(mercadoInputs.tipoImovel || imovel?.tipo),
            vendasDe(mercado));
        } catch (e) { console.error('[gerar-analise] base acumulada fora da conta do valor:', e?.message || e); }
        if (mercado) mercado.amostrasDaBase = base[1].length + base[2].length + base[3].length;
        // Duplicata entre níveis sai ANTES da conta (03/11, Pirituba: média com 42, tela com 40).
        if (mercado) dedupVendasEntreNiveis(mercado);
        // ANÚNCIO INVENTADO SAI ANTES DE TUDO (30/11, #543 — ver `urlsEmSequencia`): ids em escadinha no mesmo lote de
        // resultados. Vale para venda E locação (o aluguel do relatório sai das locações) e não tem a trava de "sobrar 3":
        // amostra fabricada não sustenta conta nenhuma — base fina é o aviso honesto.
        if (mercado) {
          try {
            const todas = NIVEIS.flatMap((k) => [...(mercado[k]?.vendas || []), ...(mercado[k]?.locacoes || [])]);
            const susp = urlsEmSequencia(todas);
            if (susp.size) {
              for (const k of NIVEIS) {
                if (!mercado[k]) continue;
                if (Array.isArray(mercado[k].vendas)) mercado[k].vendas = mercado[k].vendas.filter((v) => !susp.has(String(v?.url || '')));
                if (Array.isArray(mercado[k].locacoes)) mercado[k].locacoes = mercado[k].locacoes.filter((v) => !susp.has(String(v?.url || '')));
              }
              mercado.amostrasInventadas = susp.size;
              console.log('[gerar-analise] anúncios com id em sequência removidos', JSON.stringify({ imovel: String(imovelId), n: susp.size }));
            }
          } catch (e) { console.error('[gerar-analise] checagem de anúncio inventado falhou:', e?.message || e); }
        }
        // LINK MORTO SAI ANTES DA CONTA (18/11, #482). Medido em 41 relatórios de 30 dias: 99 de 390 comparáveis
        // (25%) tinham o anúncio fora do ar; tirá-los muda a mediana do m² em mais de 10% em 9 relatórios, e 1 estava
        // apoiado só em links mortos. O Índice já os ignorava (view indice_amostra_valida); o relatório não. Só sai o
        // PROVADO morto (404/410 etc.; incerto fica). Trava: se sobrarem menos de 3 vendas, NÃO tira — relatório sem
        // base é pior — e marca `linksMortosMantidos` para a tela avisar.
        // 75 s = a reserva do parecer (55 s, RESERVA_PARECER da busca) + 20 s; literal para não depender do escopo dela.
        if (mercado && restante() > 75000) {
          try {
            const comUrl = NIVEIS.flatMap((k) => mercado[k]?.vendas || []).filter((v) => v?.url);
            if (comUrl.length) {
              const { vivas, mortas } = await semLinksMortos(comUrl, { tetoTotalMs: Math.min(12000, restante() - 70000) });
              if (mortas) {
                const vivasSet = new Set(vivas);
                const totalVendas = NIVEIS.reduce((s, k) => s + (mercado[k]?.vendas?.length || 0), 0);
                if (totalVendas - mortas >= 3) {
                  for (const k of NIVEIS) if (mercado[k]?.vendas) mercado[k].vendas = mercado[k].vendas.filter((v) => !v?.url || vivasSet.has(v));
                  mercado.linksMortosRemovidos = mortas;
                } else {
                  mercado.linksMortosMantidos = mortas;
                }
                console.log('[gerar-analise] links mortos nos comparáveis', JSON.stringify({ imovel: String(imovelId), mortas, totalVendas, removidos: totalVendas - mortas >= 3 }));
              }
            }
          } catch (e) { console.error('[gerar-analise] checagem de links fora da conta:', e?.message || e); }
        }
        avalPond = avaliarMercado({
          nivel1: [...(mercado?.nivel1?.vendas || []), ...base[1]],
          nivel2: [...(mercado?.nivel2?.vendas || []), ...base[2]],
          nivel3: [...(mercado?.nivel3?.vendas || []), ...base[3]],
          // `vminImovel` só é declarado mais abaixo (const, zona morta temporal) — usar aqui
          // daria ReferenceError engolido pelo catch, desligando a trava de auto-referência EM
          // SILÊNCIO. Lê direto do acervo, que é a mesma origem daquela variável.
          lote: { valorMinimo: Number(imDb?.valor_minimo) || 0, valorAvaliacao: avalDb, endereco: imovel?.endereco,
            area: Number(mercadoInputs?.areaM2) || Number(imDb?.area_m2) || 0,
            cidade: cidade || imovel?.cidade || imDb?.cidade || '' },
        });
        if (mercado?.comentario) {
          const comentarioLimpo = limparComentarioDeLeilao(mercado.comentario);
          if (comentarioLimpo !== mercado.comentario) mercado.comentarioCitouLeilao = true;
          mercado.comentario = comentarioLimpo;
        }
        // BASE LOCAL (03/11, caso Peruíbe): quantos comparáveis da PRÓPRIA cidade sustentam o valor. Abaixo
        // de MIN_COMPARAVEIS_LOCAIS a tela não carimba "viável, vale avançar" e o texto diz a origem real.
        if (mercado) {
          const fora = avalPond.descartadas.filter(x => x._motivo === 'outra_cidade');
          mercado.baseLocal = {
            locais: avalPond.consolidado.n,
            foraDaCidade: fora.length,
            cidadesFora: [...new Set(fora.map(cidadeEscritaDaAmostra).filter(Boolean))],
            suficiente: avalPond.consolidado.n >= MIN_COMPARAVEIS_LOCAIS,
          };
        }
        // QUANTAS AMOSTRAS AUTORIZAM SUBSTITUIR O NÚMERO DA IA (revisão 13/08).
        // Com 1 ou 2 amostras, a média ponderada é o preço de UM anúncio com nome de
        // estatística — e foi exatamente disso que este trabalho veio reclamar (o nível 1 da
        // análise `ea0f6aa9` tinha "2 amostras", uma sem preço, e virava a régua da capa).
        // Abaixo de 3, os níveis e os descartes são gravados para o cliente ver, mas o VALOR
        // continua o da IA, que ao menos triangula FipeZAP e a avaliação. `baseFina` avisa.
        const MIN_P_SUBSTITUIR = 3;
        if (avalPond.consolidado.n > 0 && mercado) {
          // Reescreve o que a tela mostra por nível, já sem as amostras descartadas — o
          // `totalAmostras` passa a bater com o que sustenta a conta (antes um anúncio SEM
          // PREÇO contava como amostra e o cliente lia "2" onde havia 1).
          for (const [k, r] of NIVEIS.map((k) => [k, avalPond[k]])) {
            if (!mercado[k]) continue;
            mercado[k] = { ...mercado[k], vendas: r.usadas.map(({ _valorM2, _dist, _distEstimada, _nivel, ...v }) => v),
              precoMedioM2: r.precoMedioM2, precoMinM2: r.precoMinM2, precoMaxM2: r.precoMaxM2, totalAmostras: r.n };
          }
          const podeSubstituir = avalPond.consolidado.n >= MIN_P_SUBSTITUIR;
          // UM R$/m² SÓ (03/11, Pirituba): o topo (`precoMedioM2`, lido pelo Resumo, pelo PDF e pelo parecer)
          // guardava o número da IA (R$ 7.256) enquanto a conta ponderada valia R$ 6.684,69.
          if (podeSubstituir) mercado.precoMedioM2 = avalPond.consolidado.precoMedioM2;
          mercado.consolidado = {
            ...(mercado.consolidado || {}),
            precoMedioM2: avalPond.consolidado.precoMedioM2,
            ...(podeSubstituir ? {
              valorEstimadoImovel: Math.round(avalPond.consolidado.precoMedioM2 * areaM2),
              areaConsiderada: areaM2,
              baseCalculo: explicarCalculo({ precoM2: avalPond.consolidado.precoMedioM2, area: areaM2,
                n: avalPond.consolidado.n, descartadas: avalPond.descartadas }),
            } : {}),
          };
          mercado.valorPonderado = {
            precoMedioM2: avalPond.consolidado.precoMedioM2, amostras: avalPond.consolidado.n,
            valor: Math.round(avalPond.consolidado.precoMedioM2 * areaM2), aplicado: podeSubstituir,
            motivo: podeSubstituir ? null : `base fina (${avalPond.consolidado.n} amostra(s), mínimo ${MIN_P_SUBSTITUIR})`,
          };
          // Transparência: o que foi descartado e por quê fica no result. Descarte silencioso
          // é a mesma família de defeito que esta correção veio fechar.
          // Limitado a 40: o result vai inteiro para o banco e para a tela, e uma análise com
          // 200 descartes engordaria a linha sem informar mais nada. O TOTAL por motivo já vai
          // no `baseCalculo`, que é o número que importa.
          mercado.amostrasDescartadas = avalPond.descartadas.slice(0, 40)
            // url/data/condomínio/endereço (30/11, #543): o reúso devolve o outlier à conta e precisa da amostra inteira.
            .map(d => ({ fonte: d.fonte, valor: d.valor, m2: d.m2, distanciaKm: d.distanciaKm, motivo: d._motivo,
              ...(d.url ? { url: d.url } : {}), ...(d.data ? { data: d.data } : {}),
              ...(d.condominio ? { condominio: d.condominio } : {}), ...(d.endereco ? { endereco: d.endereco } : {}) }));
          mercado.raioAmpliado = !!avalPond.ampliado;
          mercado.baseFina = !!avalPond.baseFina;
        } else if (mercado && avalPond.descartadas.length) {
          // Nenhuma amostra sobreviveu (ex.: todas de outra cidade). O número da IA continua, mas o motivo e
          // os descartes ficam gravados — e `baseLocal.suficiente=false` segura o selo da tela.
          mercado.amostrasDescartadas = avalPond.descartadas.slice(0, 40)
            // url/data/condomínio/endereço (30/11, #543): o reúso devolve o outlier à conta e precisa da amostra inteira.
            .map(d => ({ fonte: d.fonte, valor: d.valor, m2: d.m2, distanciaKm: d.distanciaKm, motivo: d._motivo,
              ...(d.url ? { url: d.url } : {}), ...(d.data ? { data: d.data } : {}),
              ...(d.condominio ? { condominio: d.condominio } : {}), ...(d.endereco ? { endereco: d.endereco } : {}) }));
          mercado.valorPonderado = { aplicado: false, amostras: 0, motivo: 'nenhum comparável local válido' };
          mercado.baseFina = true;
          // O que não sustenta a conta não aparece como comparável; o motivo fica em amostrasDescartadas.
          for (const nv of NIVEIS.map((k) => mercado[k]).filter(Boolean)) {
            nv.vendas = [];
            nv.totalAmostras = Array.isArray(nv.locacoes) ? nv.locacoes.length : 0;
          }
        }
      }
    } catch (e) {
      // Refinamento: se falhar, o relatório sai com o número da IA em vez de não sair. Mas NÃO
      // pode falhar em silêncio — foi essa a família de defeito que ocupou o dia inteiro. Fica
      // no log do servidor e no result, para a próxima varredura achar sem precisar adivinhar.
      console.error('[valor-ponderado] falhou:', String(e?.message || e).slice(0, 200));
      if (mercado) mercado.valorPonderado = { aplicado: false, motivo: `erro: ${String(e?.message || e).slice(0, 120)}` };
    }

    // ── TERRENO EXCEDENTE, POR CÓDIGO (03/11, caso Itu: 219,5 m² construídos em 3.017,5 m² de terreno) ──
    // Antes só existia se a IA preenchesse, e a conta ponderada acima reescrevia o valor só com a construção.
    // Regra e textos em src/lib/terreno-excedente.js. Preço do terreno: Índice BidPro do segmento terreno.
    try {
      if (mercado && baseTipo === 'residencial' && areaM2 > 0) {
        const aT = Number(mercadoInputs.areaTerrenoM2) || 0;
        const tipoAlvo = mercadoInputs.tipoImovel || imovel?.tipo;
        let te = avaliarTerrenoExcedente({ tipo: tipoAlvo, areaConstruidaM2: areaM2, areaTerrenoM2: aT });
        if (te.haExcedente) {
          let idxTerreno = null;
          try { idxTerreno = imDb?.cidade_norm ? await lerIndiceBidPro(imDb, 'terreno') : null; } catch (e) { console.error('[terreno-excedente] índice de terreno:', e?.message || e); }
          te = avaliarTerrenoExcedente({ tipo: tipoAlvo, areaConstruidaM2: areaM2, areaTerrenoM2: aT, indiceTerreno: idxTerreno });
          const cons = mercado.consolidado || {};
          const vCons = Number(cons.valorEstimadoImovel) || 0;
          mercado.consolidado = {
            ...cons,
            terrenoExcedente: te,
            ...(te.avaliado && vCons > 0 ? {
              valorEstimadoImovel: vCons + te.valorTerrenoExcedente,
              baseCalculo: `${cons.baseCalculo || ''} ${fraseTerrenoExcedente(te)}`.trim(),
            } : {}),
          };
        }
      }
    } catch (e) {
      console.error('[terreno-excedente] falhou:', String(e?.message || e).slice(0, 200));
    }

    // ── LOCAÇÃO PELA MESMA RÉGUA DA VENDA (decisão do dono, 20/08) ──────────────────────
    // "Faça o tíquete médio de venda E DE LOCAÇÃO para TODAS as unidades." A venda já é
    // determinística acima: R$/m² (nível 1+2 ponderado) × área. A locação vinha como a MEDIANA
    // do `valorMensal` dos comparáveis (bloco ~2000) — que NÃO escala com a área: um studio de
    // 33,5 m² herdava o aluguel de comps de 55 m². Aqui trazemos a locação para a MESMA régua:
    // mediana do R$/m²·mês (nível 1+2) × área do imóvel. Só age com ≥3 locações plausíveis
    // (0,5–500 R$/m²·mês) e área conhecida; senão preserva o valor anterior. Terreno não aluga
    // (zerado acima). Recalcula o yield da renda nova sobre o valor final — yield é conta.
    if (baseTipo !== 'terreno' && areaM2 > 0 && mercado) {
      const locs = [...locacoesDe(mercado), ...(Array.isArray(mercado.locacoes) ? mercado.locacoes : [])];
      const m2mes = locs
        .map((l) => { const v = Number(l?.valorMensal) || 0; const a = Number(l?.m2) || 0; return (v > 0 && a > 0) ? v / a : 0; })
        .filter((x) => x >= 0.5 && x <= 500)
        .sort((a, b) => a - b);
      if (m2mes.length >= 3) {
        const locM2 = m2mes.length % 2 ? m2mes[(m2mes.length - 1) / 2] : (m2mes[m2mes.length / 2 - 1] + m2mes[m2mes.length / 2]) / 2;
        const aluguelEstimado = Math.round(locM2 * areaM2);
        if (aluguelEstimado > 0) {
          const antes = Number(mercado.aluguelMedio) || 0;
          mercado.aluguelMedio = aluguelEstimado;
          if (mercado.consolidado) {
            mercado.consolidado.aluguelMedio = aluguelEstimado;
            mercado.consolidado.aluguelM2 = Math.round(locM2 * 100) / 100;
            const vImv = Number(mercado.consolidado.valorEstimadoImovel) || 0;
            if (vImv > 0) {
              const yB = Number(((aluguelEstimado * 12 / vImv) * 100).toFixed(2));
              mercado.consolidado.yieldBruto = yB;
              mercado.consolidado.yieldLiquido = Number((yB * 0.85).toFixed(2));
            }
          }
          mercado.yieldBruto = mercado.consolidado?.yieldBruto || 0;
          mercado.yieldLiquido = mercado.consolidado?.yieldLiquido || 0;
          mercado.__diagAluguelM2 = { antes, precoLocacaoM2: Math.round(locM2 * 100) / 100, area: areaM2, aluguelEstimado, nAmostras: m2mes.length, metodo: 'R$/m2.mes (nivel1+2) x area — decisao do dono 20/08' };
        }
      }
    }

    // Sem área, o valor da IA numa base por m² é palpite (03/11, sala em BH: R$ 451 mil × avaliação de
    // R$ 100 mil). Regra em src/lib/valor-sem-area.js; o número recusado fica no result para diagnóstico.
    const iaUso = valorDaIaUtilizavel({ valorIa: mercado?.consolidado?.valorEstimadoImovel, areaM2, baseTipo });
    if (iaUso.descartado && mercado) {
      mercado.valorIaDescartado = iaUso.descartado;
      console.log('[valor-sem-area]', JSON.stringify({ imovel: String(imovelId), ...iaUso.descartado }));
    }
    // Fora do `if` de propósito: a IA pode zerar o valor e ainda deixar "× 120 m² estimados" na conta (Rio Claro, 23/12).
    if (mercado && contaSemArea({ areaM2, baseTipo })) {
      mercado.consolidado = limparContaSemArea(mercado.consolidado);
      mercado.yieldBruto = 0; mercado.yieldLiquido = 0; // o rendimento saiu da mesma área suposta
    }
    const vEstIA = iaUso.valor;
    let valorMercado = null;
    if (vEstIA > 0) valorMercado = Math.round(vEstIA);
    // 15/11 (arena, Fase 2): sem o ×0,9. O valor de MERCADO é o dos comparáveis; o desconto para vender (90%) é premissa
    // da PROJEÇÃO (src/utils/calculos.js) e já era aplicado lá — aqui ele entrava de novo (venda a 81% do mercado), e só
    // neste caminho: quando o valor vinha da estimativa da IA, o desconto era um só. Mesmo imóvel, duas réguas.
    else if (precoM2 && areaM2 && ['residencial', 'comercial', 'industrial'].includes(baseTipo)) valorMercado = Math.round(precoM2 * areaM2);
    // MODO BASE + TERRENO: sem a IA, não há `valorEstimadoImovel`, e o fallback acima cobre só
    // as bases por m² construído — um terreno sairia SEM valor de mercado. Aqui a conta é a
    // mesma, com a régua do tipo: R$/m² de TERRENO da base × área de terreno (da matrícula
    // quando ela foi lida). É determinística, que é justamente o ponto do modo base.
    else if (mercado?.__modoBase && baseTipo === 'terreno' && precoM2 > 0) {
      const aT = Number(mercadoInputs.areaTerrenoM2) || Number(areaM2) || 0;
      if (aT > 0) {
        valorMercado = Math.round(precoM2 * aT);   // 15/11: sem ×0,9 — o desconto de venda é premissa da projeção
        mercado.consolidado = { ...(mercado.consolidado || {}), valorEstimadoImovel: valorMercado, areaConsiderada: aT,
          baseCalculo: `R$ ${Math.round(precoM2).toLocaleString('pt-BR')}/m² de terreno (mediana da base própria) × ${Math.round(aT).toLocaleString('pt-BR')} m²` };
      }
    }
    // COERÊNCIA (só bases por m² privativo/construído) — se o R$/m² dos comparáveis divergir
    // MUITO do R$/m² implícito na AVALIAÇÃO (área provável TOTAL/terreno, não privativa: 121 m²
    // × R$10.980 = R$1,3M vs avaliação R$329k gerava desconto/ROI irreais), ancoramos o mercado
    // na AVALIAÇÃO (conservador), sinalizamos o alerta p/ o front pedir a privativa e registramos
    // anomalia. Não se aplica quando a área veio da matrícula nem a terreno/rural/unidade.
    let areaAlerta = null;
    try {
      if (valorMercado && avalDb > 0 && areaM2 > 0 && precoM2 > 0 && areaFonte !== 'matricula' && (baseTipo === 'residencial' || baseTipo === 'comercial')) {
        const avalM2 = avalDb / areaM2;
        const areaPrivTeste = Math.round(avalDb / precoM2);
        // A ÁREA PODE ESTAR CERTA E A AVALIAÇÃO DEFASADA (04/11, Porto Trapiche: 4 aptos unificados, 700 m²,
        // 5 suítes, comparáveis do próprio prédio a R$ 32 mil/m² × avaliação de 2019 a R$ 6,5 mil/m²). Quando o
        // texto do lote sustenta a área (ver api/_area-coerencia.js), vale o mercado — homogeneizado pelo fator
        // de área da NBR 14653-2, porque o m² de uma unidade grande não é o de uma pequena.
        const corr = precoM2 > 3 * avalM2
          ? areaCorroborada({ texto: `${imDb?.titulo || ''} ${descricaoImovel || ''}`, areaPrivImplicita: areaPrivTeste })
          : { corroborada: false, motivos: [] };
        if (corr.corroborada) {
          // Só os níveis 1 e 2 (os comparáveis próximos), pela régua única — a soma à mão reprovava testar:niveis.
          const areaComp = areaMedianaComparaveis(vendasDe({ nivel1: mercado.nivel1, nivel2: mercado.nivel2 }));
          const fa = fatorArea(areaComp, areaM2);
          valorMercado = Math.round(precoM2 * fa * areaM2);
          mercado.avaliacaoDefasada = { avalM2: Math.round(avalM2), compM2: Math.round(precoM2), areaUsada: areaM2, areaMediaComparaveis: areaComp || null, fatorArea: fa, motivos: corr.motivos };
          if (mercado.consolidado) mercado.consolidado = { ...mercado.consolidado, valorEstimadoImovel: valorMercado, areaConsiderada: areaM2,
            baseCalculo: `R$ ${Math.round(precoM2).toLocaleString('pt-BR')}/m² dos comparáveis × fator de área ${String(fa).replace('.', ',')} (NBR 14653-2: avaliando de ${Math.round(areaM2)} m² contra comparáveis de ~${areaComp} m²) × ${Math.round(areaM2)} m²` };
          console.log('[avaliacao-defasada]', JSON.stringify({ imovel: String(imovelId), ...mercado.avaliacaoDefasada, valorMercado }));
          await registrarAnomalia('avaliacao_defasada', fonteDb, imovelId, 'valor_avaliacao',
            `Comparáveis R$${Math.round(precoM2)}/m² vs avaliação R$${Math.round(avalM2)}/m² (${(precoM2 / avalM2).toFixed(1)}x) com a área ${areaM2} m² sustentada pelo lote (${corr.motivos.join('; ')}) — mercado pelos comparáveis com fator de área ${fa}.`, true);
        } else if (precoM2 > 3 * avalM2) {
          const areaPriv = areaPrivTeste;
          areaAlerta = { areaUsada: areaM2, compM2: Math.round(precoM2), avalM2: Math.round(avalM2), areaPrivativaImplicita: areaPriv, motivo: 'area_provavel_total_nao_privativa' };
          valorMercado = Math.round(avalDb); // âncora conservadora (avaliação), não o comps×área inflado
          await registrarAnomalia('mercado_area_incoerente', fonteDb, imovelId, 'area_m2',
            `Comparáveis R$${Math.round(precoM2)}/m² vs avaliação R$${Math.round(avalM2)}/m² (${(precoM2 / avalM2).toFixed(1)}x) — área ${areaM2} m² provável TOTAL, não privativa (~${areaPriv} m²). Mercado ancorado na avaliação.`);
        }
      }
    } catch { /* coerência é best-effort: nunca bloqueia o relatório */ }
    // Reaproveitamento não herda o diagnóstico de outra geração: só fica o que ESTA rodada concluiu.
    if (!mercado.avaliacaoDefasada?.compM2 || areaAlerta) mercado.avaliacaoDefasada = null;
    mercado.areaAlerta = areaAlerta; // null quando coerente (limpa alerta antigo em reaproveitamento)
    let valorLocacao = mercado.aluguelMedio ? Math.round(mercado.aluguelMedio) : null;

    // ÍNDICE BIDPRO (loop com os relatórios — fecha o ciclo de cidade_indicadores):
    // (1) SEMEIA a microrregião com venda R$/m² e aluguel R$/m² REAIS deste relatório;
    // (2) LÊ o índice consolidado (bairro > grid > cidade) para CONSTAR no relatório
    //     (venda e locação). Só residencial: o índice é por m² privativo — terreno/rural
    //     têm régua própria (m² de terreno/hectare) e contaminariam a base residencial.
    // ÍNDICE POR SEGMENTO: apto/casa (m² privativo), terreno (m² de terreno), comercial (régua
    // própria). Cada segmento tem sua base — NÃO se misturam. Rural é R$/ha (fora do índice/m²).
    // O terreno usa a ÁREA DE TERRENO (não a construída) para o R$/m².
    // FALLBACK DE REGIÃO (não desperdiçar a busca): se o lote não está mais no imoveis_leilao
    // (removido pela limpeza) OU veio de atribuição manual, imDb fica sem cidade_norm e a colheita
    // no índice seria PULADA — a pesquisa cara viraria lixo. Reconstrói a região (nível cidade) a
    // partir do que o próprio relatório carrega (cidade/estado do corpo, bairro/coords do snapshot).
    if (!imDb?.cidade_norm && (cidade || imovel?.cidade)) {
      imDb = { ...(imDb || {}), cidade_norm: _cidadeNorm(cidade || imovel?.cidade),
        estado: estado || imovel?.estado || imDb?.estado || '',
        bairro: imDb?.bairro || imovel?.bairro || null,
        latitude: imDb?.latitude ?? imovel?.lat ?? null, longitude: imDb?.longitude ?? imovel?.lng ?? null };
    }
    mercado.indiceBidPro = null;
    // Demografia: dispara JUNTO com as leituras do Índice (não em série) e é colhida logo
    // abaixo. Vale para TODO tipo de imóvel — inclusive rural —, por isso fica fora do bloco
    // que só trata do índice por m².
    const pSocio = lerSocioRegiao(imDb);
    const segIdx = segmentoIndice(mercadoInputs.tipoImovel || imovel?.tipo);
    const areaTerreno = Number(mercadoInputs.areaTerrenoM2) || 0;
    const areaSeg = segIdx === 'terreno' ? (areaTerreno || areaM2) : areaM2;
    if (segIdx !== 'rural') {
      const nAmostras = totalAmostrasDe(mercado)
        || ((mercado.vendas?.length || 0) + (mercado.locacoes?.length || 0));
      const aluguelM2 = (Number(mercado.aluguelMedio) > 0 && areaSeg > 0) ? Number(mercado.aluguelMedio) / areaSeg : null;
      await semearIndiceBidPro(imDb, precoM2, aluguelM2, nAmostras, segIdx);
      mercado.indiceBidPro = await lerIndiceBidPro(imDb, segIdx);
      // Amostras datadas (valorização/recência) + curva de valorização por ano no relatório.
      // NO MODO BASE, NÃO regrava: os comparáveis VIERAM da base. Reinserir faria a base
      // crescer de si mesma — a mesma amostra contada várias vezes inflaria a densidade e a
      // praça nunca mais sairia do modo base, congelando um retrato antigo como se fosse
      // evidência nova. É a diferença entre reaproveitar e se auto-alimentar.
      if (!mercado.__modoBase) await gravarAmostrasIndice(imDb, mercado, imovelId, segIdx);
      // FONTES LOCAIS vistas neste relatório → registro da praça (revalidação orgânica: ult_visto=now,
      // vezes+1). Empresas que somem param de aparecer e envelhecem sozinhas; novas entram aqui.
      try { if (Array.isArray(mercado.fontesLocais) && mercado.fontesLocais.length) await sb('rpc/registrar_fontes_locais', { method: 'POST', body: JSON.stringify({ p_cidade_norm: _norm(cidade), p_uf: String(estado || '').toUpperCase(), p_fontes: mercado.fontesLocais }) }); } catch { /* best-effort */ }
      mercado.valorizacao = await lerValorizacao(imDb, segIdx);
      // COMPOSIÇÃO TEMPORAL da base própria (pedido do dono): períodos de 4 meses, quantitativo
      // e valor recente/projetado a hoje. Lê DEPOIS de gravar as amostras deste relatório (entram
      // na composição). Serve p/ confrontar a avaliação com o valor de mercado por período e p/
      // avisar quem gerou o relatório quando não há anúncio recente na região.
      mercado.indiceComposicao = await lerComposicaoRegiao(imDb, segIdx);
      mercado.avisoFrescor = avisoFrescor(mercado.indiceComposicao);
    }
    mercado.socio = await pSocio;

    // ALUGUEL AUSENTE COM ÍNDICE DISPONÍVEL (12/09, achado do dono no galpão de Feira de
    // Santana/BA — o card "Aluguel médio" saía zerado/errado enquanto o Índice BidPro, logo
    // abaixo, mostrava R$ 16,20/m²/mês). A auditoria (`aluguel_ausente_com_indice`,
    // _auditoria-relatorio.js) JÁ sinalizava exatamente isto como ressalva desde antes — só
    // ninguém agia sobre o sinal. O fallback de índice para VENDA (linhas abaixo) só entra
    // quando NEM venda nem aluguel foram achados; aluguel não tinha o espelho disso: uma busca
    // que acha venda mas não acha locação (comum — poucos anúncios de aluguel ficam ativos)
    // deixava o aluguel em 0 mesmo com referência de cidade disponível. "Não apuramos" virava
    // "não existe" — a mesma forma que já mordeu venda, mercado vazio e parecer.
    if (!(Number(mercado.aluguelMedio) > 0) && segIdx !== 'terreno' && segIdx !== 'rural') {
      const aluIdx = Number(mercado.indiceBidPro?.aluguel_m2) || 0;
      if (aluIdx > 0 && areaSeg > 0) {
        mercado.aluguelMedio = Math.round(aluIdx * areaSeg);
        if (mercado.consolidado) mercado.consolidado.aluguelMedio = mercado.aluguelMedio;
        // A TELA PRECISA DISTINGUIR "amostra ao vivo" de "estimado pelo índice de cidade" — um
        // aluguel vindo de comparável real e um vindo da média da cidade carregam confiança
        // MUITO diferente, e apresentá-los com a mesma cara é o "instrumento medindo uma coisa
        // e reportando com o nome de outra" (CLAUDE.md, forma nº 10).
        mercado.aluguelEstimadoPorIndice = true;
        const valImovel = Number(mercado.consolidado?.valorEstimadoImovel) || 0;
        if (valImovel > 0 && mercado.consolidado) {
          const yBruto = Number(((mercado.aluguelMedio * 12 / valImovel) * 100).toFixed(2));
          mercado.consolidado.yieldBruto = yBruto;
          mercado.consolidado.yieldLiquido = Number((yBruto * 0.85).toFixed(2)); // mesma regra da linha ~2309 (15% vacância/despesas)
        }
      }
    }

    // COLHEITA de outras tipologias (aproveitamento da busca): semeia o Índice dos OUTROS
    // segmentos da região com o que a IA já viu (nível cidade, sem leilão). Só em busca FRESCA
    // (o reaproveitado não traz esse bloco). Independe do segmento-alvo (mesmo p/ alvo rural,
    // semeia apto/casa/terreno/comercial da cidade). Best-effort, nunca bloqueia o relatório.
    if (!reaproveitado && mercado.outrasTipologias) {
      try { await gravarOutrasTipologias(imDb, mercado.outrasTipologias, imovelId, segmentoIndice(mercadoInputs.tipoImovel || imovel?.tipo)); } catch { /* best-effort */ }
      try { delete mercado.outrasTipologias; } catch { /* mantém enxuto o result persistido */ }
    }

    // FALLBACK ÍNDICE BIDPRO (regra do dono): sem comparativos ATIVOS de mercado na região agora
    // (busca vazia OU fonte instável), mas COM base própria do MESMO segmento → a estimativa usa o
    // Índice como referência, DEIXANDO EXPLÍCITO no relatório ("por falta de comparativo ativo,
    // usamos o Índice"). Terreno usa m² de terreno; rural fica fora (régua de hectare no relatório).
    const indiceVenda = Number(mercado.indiceBidPro?.venda_m2) || 0;
    // ...MAS SÓ QUANDO O ÍNDICE TEM ESCOPO PARA PRECIFICAR ESTE LOTE (09/09). Nível `estado`/`uf`
    // é média de um estado inteiro: em 09/09 os mesmos R$ 3.900–4.200/m² de MG precificaram um
    // apto de Belo Horizonte 48% ABAIXO da avaliação e uma casa de São Joaquim de Bicas 145%
    // ACIMA, com 17 e 15 amostras. A regra mora em src/lib/indice-precifica.js (a MESMA que a
    // tela usa) — ver lá o porquê do allowlist. Sem valor de mercado, `mercadoVazio` fica true:
    // a cota é ESTORNADA e ninguém paga por uma estimativa que o dado não sustenta.
    if (!(valorMercado > 0) && !(precoM2 > 0) && indicePrecifica(mercado.indiceBidPro) && areaSeg > 0 && segIdx !== 'rural') {
      valorMercado = Math.round(indiceVenda * areaSeg);   // 15/11: sem ×0,9 — o desconto de venda é premissa da projeção (uma vez só)
      mercado.precoMedioM2 = indiceVenda;
      const aluIdx = Number(mercado.indiceBidPro?.aluguel_m2) || 0;
      if (aluIdx > 0) { mercado.aluguelMedio = Math.round(aluIdx * areaSeg); valorLocacao = mercado.aluguelMedio; }
      mercado.fonteEstimativa = 'indice_bidpro';
      // O bloco do cálculo acompanha o valor; antes seguia com o texto da IA ("não foi possível calcular") ao lado de um valor.
      mercado.consolidado = {
        ...(mercado.consolidado || {}), precoMedioM2: indiceVenda, valorEstimadoImovel: valorMercado, areaConsiderada: areaSeg,
        baseCalculo: `Índice BidPro: R$ ${Math.round(indiceVenda).toLocaleString('pt-BR')}/m² × ${areaSeg.toLocaleString('pt-BR')} m² = R$ ${valorMercado.toLocaleString('pt-BR')} (preço pedido em anúncio; a projeção vende a 90% deste valor). Sem comparável ativo com preço.`,
      };
      const rotSeg ={ apartamento: 'apartamento', casa: 'casa', terreno: 'terreno', comercial: 'imóvel comercial' }[segIdx] || segIdx;
      mercado.comentario = `Não encontramos anúncios comparáveis ATIVOS de ${rotSeg} para ${mercadoInputs.cidade || 'esta localidade'} no momento; a estimativa usa o Índice BidPro (base própria por microrregião e segmento, R$ ${Math.round(indiceVenda).toLocaleString('pt-BR')}/m²${mercado.indiceBidPro?.nivel ? `, nível ${mercado.indiceBidPro.nivel}` : ''}) como referência. É uma referência interna consolidada das análises da plataforma, não um comparativo de anúncio ao vivo.`;

      // DE ONDE VEIO A MÉDIA, QUANDO O BAIRRO DO IMÓVEL NÃO ESTÁ NELA (09/09, achado do dono:
      // "o mercadológico deu muito fora"). "Nível cidade" é rótulo honesto e insuficiente: em
      // Vila Velha as 39 amostras eram 25 de Itapuã e 14 da Praia da Costa — a orla — e o imóvel
      // fica em Coqueiral de Itaparica. Dizer QUAIS bairros formaram a média é a diferença entre
      // um número que o cliente pode conferir e um número em que ele só pode acreditar.
      const bairrosIdx = Array.isArray(mercado.indiceBidPro?.bairros) ? mercado.indiceBidPro.bairros : [];
      if (bairrosIdx.length && mercado.indiceBidPro?.temBairroDoImovel === false) {
        mercado.indiceOutrosBairros = true;
        const lista = bairrosIdx.map((b) => `${b.bairro} (${b.n})`).join(', ');
        mercado.comentario += ` ATENÇÃO: a base não tem amostra do bairro ${imDb?.bairro || 'do imóvel'} — a referência vem de ${lista}. Se esses bairros forem de padrão diferente, o valor acima está deslocado na mesma proporção.`;
      }

      // O NÚMERO PRECISA SER CONFRONTADO COM A AVALIAÇÃO DO PRÓPRIO LOTE. O relatório publicou
      // R$ 467.100 para um apartamento cuja avaliação judicial era R$ 308.000 (52% acima) sem
      // dizer uma palavra. A avaliação não é verdade absoluta — costuma ser conservadora ou
      // antiga —, mas divergência grande é sinal de que a referência não descreve este imóvel, e
      // esconder isso é entregar confiança que o dado não tem.
      const avalM2 = avalDb > 0 && areaSeg > 0 ? avalDb / areaSeg : 0;
      if (avalM2 > 0 && valorMercado > 0) {
        const desvio = Math.round((valorMercado / avalDb - 1) * 100);
        if (Math.abs(desvio) >= 30) {
          mercado.divergenciaAvaliacao = {
            pct: desvio, avaliacao: avalDb, avaliacaoM2: Math.round(avalM2), indiceM2: Math.round(indiceVenda),
          };
          mercado.comentario += ` A estimativa ficou ${desvio > 0 ? `${desvio}% ACIMA` : `${Math.abs(desvio)}% ABAIXO`} da avaliação do lote (R$ ${Math.round(avalDb).toLocaleString('pt-BR')}, equivalente a R$ ${Math.round(avalM2).toLocaleString('pt-BR')}/m²). Trate o valor como FAIXA, não como ponto, até haver comparável ativo.`;
        }
      }
    }

    // ÍNDICE AMPLO: some do PREÇO, não do relatório. Continua visível como faixa de referência
    // da região, com o escopo e o nº de amostras à vista — o cliente precisa saber que existe
    // uma referência e por que ela não vira o valor dele. Marcado para a tela e para o parecer.
    if (!(valorMercado > 0) && !(precoM2 > 0) && indiceApenasContexto(mercado.indiceBidPro) && segIdx !== 'rural') {
      const nvRot = rotuloNivelIndice(mercado.indiceBidPro?.nivel);
      const nIdx = Number(mercado.indiceBidPro?.n_amostras) || 0;
      mercado.indiceAmploNaoPrecifica = {
        nivel: mercado.indiceBidPro?.nivel || null, rotulo: nvRot,
        venda_m2: Math.round(indiceVenda), n_amostras: nIdx, uf: String(estado || imDb?.estado || '').toUpperCase() || null,
      };
      mercado.comentario = `Não encontramos anúncios comparáveis ATIVOS de ${{ apartamento: 'apartamento', casa: 'casa', terreno: 'terreno', comercial: 'imóvel comercial' }[segIdx] || segIdx} para ${mercadoInputs.cidade || 'esta localidade'} no momento, e a única referência disponível do Índice BidPro está em nível ${nvRot}${nIdx ? ` (${nIdx} amostra${nIdx === 1 ? '' : 's'} em todo o estado)` : ''}. Uma média de estado não distingue um bairro de capital de uma cidade pequena, então NÃO a usamos para estimar o valor deste imóvel — seria um número plausível medindo outra coisa. Ela fica registrada apenas como faixa de referência ampla (R$ ${Math.round(indiceVenda).toLocaleString('pt-BR')}/m²). Assim que houver comparável ativo ou base própria da cidade, o relatório sai com valor.`;
    }

    // "NÃO SE REPITA" (incidente BH 28/07): busca web INSTÁVEL (timeout/abort) E o Índice NÃO
    // cobriu (sem valor) NÃO pode virar um relatório em BRANCO salvo como 'concluida' — o cliente
    // via um relatório vazio e o self-heal de TIMEOUT nem pegava (status errado). Aqui usamos o
    // buscaInstavel (antes era variável MORTA): tratamos como falha TRANSITÓRIA → lança
    // tempo_limite → o catch salva 'erro', devolve 504 "tente novamente", estorna a cota, e o
    // self-heal re-tenta com orçamento fresco. Cliente 360 passa a registrar ERRO (não sucesso
    // vazio). Mercado GENUINAMENTE vazio (busca OK, 0 anúncios reais) NÃO cai aqui: buscaInstavel
    // é false → segue como 'concluida'/não estimado, como antes.
    if (buscaInstavel && !(Number(valorMercado) > 0) && !(Number(precoM2) > 0)) {
      const e = new Error('tempo_limite');
      e.detalhe = erroApiBusca || 'busca instável';
      e.diagBusca = mercado.__diagBusca || null;
      // SEM ÍNDICE, A BUSCA É A ÚNICA FONTE — e isso muda o que se pode PROMETER ao cliente.
      // Com cobertura, uma busca instável é mesmo transitória: o Índice cobre na próxima. Sem
      // cobertura, não há segunda fonte, e "tente de novo" vira convite a repetir a mesma falha
      // — o terreno de Guarapari/ES foi clicado NOVE vezes em 09/09 com esse texto na tela,
      // enquanto o Índice tinha zero amostra de terreno no estado inteiro.
      // "Tem índice" aqui significa "tem índice QUE PRECIFICA". Um índice de nível estado é a
      // mesma promessa vazia do terreno de Guarapari citado acima: convida a clicar de novo
      // numa segunda fonte que nunca vai cobrir este lote.
      e.semIndice = !indicePrecifica(mercado.indiceBidPro);
      e.segmento = segIdx || null;
      throw e;
    }

    // PRAÇA DE REFERÊNCIA (regra do dono: "no relatório deve fazer em relação à praça MAIS
    // DESCONTADA as projeções"). O imóvel pode ter 1ª e 2ª praça (valor_minimo/data_leilao e
    // valor_minimo_2/data_leilao_2). Escolhemos o MENOR lance entre as praças cuja DATA ainda
    // esteja no FUTURO (uma praça já encerrada não vale como oportunidade); se nenhuma tiver
    // data futura conhecida, cai no menor lance disponível; por fim, no valor_minimo. Robusto a
    // qual coluna guarda a 1ª/2ª (fontes divergem): decide pelo valor, não pela posição.
    const escolherPraca = () => {
      const agora = new Date().toISOString().slice(0, 10);
      const futuraOuSemData = (d) => !d || String(d).slice(0, 10) >= agora;
      const cand = [
        { valor: Number(imDb?.valor_minimo) || 0, data: imDb?.data_leilao || null },
        { valor: Number(imDb?.valor_minimo_2) || 0, data: imDb?.data_leilao_2 || null },
      ].filter(p => p.valor > 0);
      if (!cand.length) return { valor: 0, data: null, qual: 'nenhuma' };
      const futuras = cand.filter(p => futuraOuSemData(p.data));
      const pool = futuras.length ? futuras : cand; // sem futura conhecida → considera todas
      const melhor = pool.reduce((a, b) => (b.valor < a.valor ? b : a));
      const temDuas = cand.length === 2 && cand[0].valor !== cand[1].valor;
      const ehMaisDescontada = temDuas && melhor.valor === Math.min(cand[0].valor, cand[1].valor);
      return { valor: melhor.valor, data: melhor.data, qual: temDuas ? (ehMaisDescontada ? '2a_praca' : '1a_praca') : 'unica', temDuas };
    };
    const pracaRef = escolherPraca();
    mercado.pracaReferencia = pracaRef; // consta no relatório (qual praça sustentou as projeções)
    // CLASSIFICAÇÃO DE INTENÇÃO (revenda/locação/temporada) — consta no relatório e vira defesa no
    // parecer. Desconto pela avaliação confirmada (avalDb) × lance da PRAÇA MAIS DESCONTADA (futura).
    const vminImovel = pracaRef.valor || Number(imDb?.valor_minimo) || 0;
    const descontoImovel = (avalDb > 0 && vminImovel > 0 && avalDb >= vminImovel) ? (1 - vminImovel / avalDb) * 100 : 0;
    const yieldParaCls = Number(mercado.yieldBruto) > 0 ? Number(mercado.yieldBruto)
      : (Number(mercado.indiceBidPro?.aluguel_m2) > 0 && Number(mercado.indiceBidPro?.venda_m2) > 0
        ? Number(mercado.indiceBidPro.aluguel_m2) * 12 / Number(mercado.indiceBidPro.venda_m2) * 100 : 0);
    mercado.classificacaoIntencao = classificarIntencao({ baseTipo, desconto: descontoImovel, yieldBruto: yieldParaCls, cidadeNorm: imDb?.cidade_norm, turismoSazonal: mercado.perfilRegiao?.turismoSazonal });

    // ── ANÁLISE TÉCNICA (17/12, Aula 4 do PPA7D): estado do imóvel e teto de reforma ──────────
    // Fatos lidos nos documentos (doc_fatos.tecnico, uma chave por fonte) + padrão e metragem deste relatório. Regras em
    // src/lib/analise-tecnica.js. Sem chamada de IA. Falhou a leitura → o relatório sai sem a seção, com o motivo no log.
    try {
      const rT = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=tipo,criado_em,link_foto,fotos,doc_fatos&limit=1`);
      if (!rT.ok) throw new Error(`HTTP ${rT.status}`);
      const lt = (await rT.json())?.[0] || {};
      // As fotos são lidas em paralelo: se não ficaram prontas antes da pesquisa, a esta altura já terminaram.
      if (!anuncioLido) anuncioLido = await Promise.race([leituraAnuncioP, new Promise((r) => setTimeout(() => r(null), 3000))]);
      mercado.leituraAnuncio = anuncioLido || null;
      const doAnuncio = tecnicoDoAnuncio(anuncioLido);
      const tecnico = { ...(lt.doc_fatos?.tecnico || {}), ...(coletaLaudo.tecnico ? { laudo: coletaLaudo.tecnico } : {}), ...(doAnuncio ? { anuncio: doAnuncio } : {}) };
      for (const doc of docsManuais) { // lote manual: o texto dos anexos já veio com o pedido
        const fonteDoc = doc.tipo === 'outro' ? (/laudo|avalia/i.test(doc.nome) ? 'laudo' : null) : doc.tipo;
        const lido = fonteDoc && doc.texto ? extrairTecnicoTexto(doc.texto, fonteDoc) : null;
        if (lido && !tecnico[fonteDoc]) tecnico[fonteDoc] = lido;
      }
      mercado.analiseTecnica = montarAnaliseTecnica({
        tecnico, tipo: mercadoInputs?.tipoImovel || lt.tipo, areaM2, areaTerrenoM2: mercadoInputs?.areaTerrenoM2,
        areaConfirmada: ['matricula', 'edital', 'laudo'].includes(areaFonte), padrao: mercado.consolidado?.padraoImovel,
        fotosCapturaEm: lt.criado_em, temFoto: !!lt.link_foto || (Array.isArray(lt.fotos) && lt.fotos.length > 0),
        laudo: { existe: coletaLaudo.existe, lido: coletaLaudo.lido || !!tecnico.laudo },
      });
    } catch (e) { mercado.analiseTecnica = null; console.error('[analise-tecnica] não montada:', String(imovelId), e?.message || e); }

    // 2) Laudo (parecer). Carrega os docs do lote para o parecer poder dizer se os
    // débitos informados já constam na documentação (ou apontar onde buscar).
    let parecer = '';
    // DIAGNÓSTICO DO PARECER (persiste no result para diagnóstico pelo banco): a CAUSA-RAIZ do
    // "relatório concluído mas em branco" era o erro da REDAÇÃO do parecer ser ENGOLIDO no catch
    // vazio (erro de API silenciado) → parecer '' sem pista do motivo, e o self-heal do cron
    // re-tentava contra o MESMO bug, queimando as tentativas sem nunca preencher. Agora: (a)
    // registramos POR QUE o parecer saiu vazio (sem inputs / sem orçamento / erro de API), e
    // (b) RE-TENTAMOS a redação, já que a busca de mercado (a etapa CARA) já foi paga — não
    // desperdiça o custo por causa de um 429/overloaded transitório.
    const parecerDiag = { tinhaInputs: !!parecerInputs?.d, restanteInicio: Math.round(restante()), tentativas: 0 };
    // CONTRADIÇÃO À VISTA × DOCUMENTO, CEDO (18/09) — achado investigando o lote ZUK: o
    // `forma_pagamento='a_vista'` do acervo chega ao PARECER via `pInp.somenteAVista` (o
    // MESMO campo que a tela usa para desabilitar o cenário financiado) e trava capital,
    // ROI e teto de lance no cenário à vista — ANTES de este arquivo, mais abaixo, checar
    // o documento e mostrar ao cliente a ressalva "pagamento contradiz documento". O
    // relatório saía com a ressalva visível E os números por baixo dela ainda calculados
    // com a premissa errada. Aqui é a MESMA cascata de força (doc > edital > ficha CEF >
    // título), só que ANTES do parecer usar `somenteAVista` — só desarma o "à vista" (não
    // reescreve pro cenário oposto) quando o sinal é FORTE, mesmo critério do self-heal
    // de `forma_pagamento` logo abaixo neste arquivo.
    const pagamentoDocCedo = resolverPagamentoDoc({
      docFatos: imDb?.doc_fatos?.pagamento,
      fichaCef: imDb?.ficha_cef,
      titulo: imDb?.titulo,
      regrasPagamentoEdital: mercado?.condicoesEdital?.regrasPagamento,
    });
    const pagamentoContraditorio = String(imDb?.forma_pagamento || '') === 'a_vista' && !!pagamentoDocCedo
      // 15/11 (arena, classe Brooklin): FGTS NÃO é parcelamento — "aceita FGTS" num lote à vista continua à vista, e o
      // extrator antigo lia até "não é permitido o FGTS" como fgts:true. Só parcela/financiamento/parcelamento desarmam.
      && (pagamentoDocCedo.financiavel === true || Number(pagamentoDocCedo.parcelas) >= 2 || pagamentoDocCedo.parcelamentoPermitido === true);
    if (pagamentoContraditorio) parecerDiag.pagamentoContraditorio = true;
    // Só gera o parecer se ainda houver orçamento (a pesquisa de mercado é a etapa cara e já
    // rodou). Sem tempo, ENTREGA o relatório de mercado SEM o parecer — melhor que estourar o
    // deadline e perder TUDO. O parecer curto (regen) pode vir depois.
    if (parecerInputs?.d && restante() > 25000) {
      try {
        let docs = null;
        try {
          const [dRow] = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=link_edital,link_matricula,link_regras_venda,anexos&limit=1`)).json();
          if (dRow) docs = { edital: dRow.link_edital, matricula: dRow.link_matricula, regras: dRow.link_regras_venda, anexos: dRow.anexos };
        } catch { /* sem docs → o parecer orienta onde buscar */ }
        // Perfil-base do investidor (triagem) — direciona o foco do parecer.
        let perfilInvestidor = null;
        try {
          const [p] = await (await sb(`perfis?id=eq.${ownerId}&select=perfil_investidor&limit=1`)).json();
          perfilInvestidor = p?.perfil_investidor || null;
          base.inputs.perfil = perfilInvestidor; // o "nada mudou" compara com o perfil de quando gerou
        } catch { /* sem perfil → parecer padrão pelo objetivoCompra */ }
        // ALUGUEL: mesma correção do valorMercado, um campo ao lado. A tela manda
        // `valorLocacao` do formulário — que é 0 enquanto a pesquisa não rodou — e o servidor
        // nunca aplicava o `aluguelMedio` que ACABOU de descobrir. Medição em 07/08: 43 dos
        // 55 relatórios com inputs gravados tinham locação 0 no cliente com aluguel real
        // encontrado pela busca (Cotia: R$ 4.771/mês) → TODO parecer imprimia yield 0,00%,
        // como se o imóvel não rendesse nada.
        const aluguelServidor = Number(mercado?.aluguelMedio) || 0;
        const locacaoCliente = Number(parecerInputs.d?.valorLocacao) || 0;
        // ── LANCE DAS PROJEÇÕES = PRAÇA MAIS DESCONTADA (07/08) ──────────────────────
        // `pracaRef` já era calculado acima com a regra do dono ("as projeções sobre a praça
        // mais descontada"), mas só alimentava a CLASSIFICAÇÃO de intenção. As projeções em si
        // — capital, lucro, ROI, teto de lance — seguiam usando o `valorArrematacao` que veio da
        // tela, semeado com `valor_minimo`, isto é, a 1ª praça: a mais PRÓXIMA e a mais CARA.
        // Era exatamente o que o dono viu na apresentação.
        // O valor digitado pelo cliente é respeitado: só substituímos quando o que chegou é o
        // semeado automaticamente (bate com uma das praças do lote) e a praça de referência é
        // mais barata — aí o número não é uma escolha dele, é o padrão errado.
        const vArrCliente = Number(parecerInputs.d?.valorArrematacao) || 0;
        const pracasDoLote = [Number(imDb?.valor_minimo) || 0, Number(imDb?.valor_minimo_2) || 0].filter(v => v > 0);
        const veioSemeado = pracasDoLote.some(v => Math.abs(v - vArrCliente) < 0.01);
        const usarPraca = pracaRef.valor > 0 && (vArrCliente <= 0 || (veioSemeado && pracaRef.valor < vArrCliente));
        // ENDEREÇO/CONDOMÍNIO do PARECER (20/09, achado do dono: "não informa qual o
        // endereço do imóvel mesmo consultando a documentação e matrícula"). `parecerInputs.d`
        // vem do CLIENTE (Analise.jsx) e nunca recebe o enriquecimento feito acima em
        // `mercadoInputs` (rua/condomínio lidos do edital/matrícula via `garantirEnderecoDoc`/
        // `editalPre.identidade`) — os dois pipelines corriam em paralelo e só o da BUSCA de
        // comparáveis era corrigido; o texto do parecer citava sempre o endereço cru do cliente
        // (muitas vezes vazio). `pInp.endereco`/`nomeCondominio` agora herdam o valor já
        // enriquecido quando o do cliente vier vazio ou só com o bairro.
        // Espera a leitura dos documentos só com folga (o parecer precisa de ~130 s).
        const leituraDocs = await Promise.race([leituraDocsP, new Promise((r) => setTimeout(() => r(null), Math.min(45000, Math.max(1000, restante() - 130000))))]);
        const docsLidos = (leituraDocs?.documentos || []).filter((x) => x.leitura);
        mercado.leituraDocumentos = { lidos: docsLidos.length, completos: docsLidos.filter((x) => x.completa).length, prontaATempo: !!leituraDocs };
        console.log('[leitura-documentos]', JSON.stringify({ imovel: String(imovelId), ...mercado.leituraDocumentos }));
        const pInp = {
          ...parecerInputs.d,
          endereco: String(parecerInputs.d?.endereco || '').trim() || mercadoInputs?.endereco || '',
          nomeCondominio: parecerInputs.d?.nomeCondominio || mercadoInputs?.nomeCondominio || '',
          restricoesGeo: mercadoInputs?.restricoes
            ? `${mercadoInputs.restricoes}${mercado?.restricaoAmostras?.alerta ? ` — ${mercado.restricaoAmostras.alerta}` : (mercado?.restricaoAmostras?.aplicada ? ` — valor de mercado calculado só com ${mercado.restricaoAmostras.dentro} anúncios de DENTRO da restrição` : '')}`
            : '',
          // Mesma lógica do endereço: `parecerInputs.d.valorAvaliacao` é o que o CLIENTE mandou
          // (snapshot da tela); se o laudo divergiu/preencheu, o parecer tem que citar o valor
          // JÁ CORRIGIDO, não o número antigo do card.
          ...(laudoInfo?.avaliacaoUsada && Math.abs(laudoInfo.avaliacaoUsada - (Number(parecerInputs.d?.valorAvaliacao) || 0)) > 0.01
            ? { valorAvaliacao: laudoInfo.avaliacaoUsada } : {}),
          ...(usarPraca ? { valorArrematacao: pracaRef.valor } : {}),
          valorMercado: valorMercado || parecerInputs.d.valorMercado,
          // 28/11: custas da imissão de posse (calculos.js → exigeAcaoImissao) — a tela pode não ter mandado a ocupação/modalidade.
          ocupacao: parecerInputs.d?.ocupacao || imDb?.ocupacao || '',
          origem: parecerInputs.d?.origem || imDb?.modalidade || '',
          estado: parecerInputs.d?.estado || imDb?.estado || '', // escolhe a tabela de custas do tribunal
          valorLocacao: locacaoCliente > 0 ? locacaoCliente : aluguelServidor,
          _cenario: parecerInputs.cenario, _teto: parecerInputs.teto, _perfil: perfilInvestidor,
          // Débitos/condição/forma de pagamento LIDOS do laudo (não digitados pelo cliente) —
          // `promptParecer` cita como informação do PRÓPRIO documento, nunca como premissa.
          _laudo: laudoInfo,
          _anuncio: [textoAnuncioParaParecer(anuncioLido), textoParaViabilidade(docsLidos.map((x) => x.leitura)),
            mercado?.edificacaoTardia ? `ATENÇÃO (obrigatório citar): a matrícula tem construção averbada de ${mercado.edificacaoTardia.construida} m² neste lote, anunciado como terreno. O valor de mercado acima foi calculado só como terreno e NÃO inclui a construção: trate a viabilidade como indicativa e oriente gerar o relatório de novo.` : ''].filter(Boolean).join('\n\n'), // fotos, descrição, anexos e documentos na íntegra (23/12)
          // Divergência de localização ENTRE DOCUMENTOS (matrícula × laudo), quando houve —
          // ver bloco "ENDEREÇO RICO PARA A BUSCA" acima. `promptParecer` expõe ao cliente em
          // vez de esconder a incerteza atrás de um endereço só.
          _divergencia: divergenciaLocalizacao,
        };
        // ÁREAS DA VIABILIDADE = AS DO MERCADO (03/11, caso Itu). `parecerInputs.d` vem da tela, que
        // guardou a área do anúncio (3.017,5 m², o terreno) como construída e zerou o terreno; o mercado
        // já tinha corrigido pela matrícula (219,5 m² construídos em 3.017,5 m²).
        if (Number(mercadoInputs?.areaM2) > 0) pInp.areaM2 = Number(mercadoInputs.areaM2);
        if (Number(mercadoInputs?.areaTerrenoM2) > 0) pInp.areaTerrenoM2 = Number(mercadoInputs.areaTerrenoM2);
        // CONDIÇÕES DO EDITAL NO RECÁLCULO (03/11, caso Peruíbe). Antes o ROE e o teto saíam do piso do
        // art. 895 (30 parcelas) com o edital dizendo 10 parcelas. Regra em src/lib/condicoes-pagamento.js.
        {
          const patchCond = aplicarCondicoesEdital(pInp, mercado?.condicoesEdital?.regrasPagamento, mercado?.condicoesEdital?.formaPagamento, { regrasOrigem: mercado?.condicoesEdital?.regrasOrigem || '' });
          if (patchCond) {
            const { faltando, parcelaMinimaAplicada, ...campos } = patchCond;
            Object.assign(pInp, campos);
            parecerDiag.condicoesEdital = { aplicado: campos.origemCondicoesPagamento, sinal: campos.sinalPercentual, prazo: campos.prazoMeses, parcelaMinimaAplicada, faltando };
          }
        }
        // PRAZO DA OBRA (17/12): preenche só o que o cliente não digitou. Nenhum valor de reforma entra sozinho na conta.
        Object.assign(pInp, preencherPrazoReforma(pInp, mercado.analiseTecnica) || {});
        if (usarPraca) {
          parecerDiag.lanceTrocadoPelaPraca = { cliente: vArrCliente, usado: pracaRef.valor, qual: pracaRef.qual, data: pracaRef.data };
          console.log('[praca-referencia]', JSON.stringify({ imovel: String(imovelId), cliente: vArrCliente, usado: pracaRef.valor, qual: pracaRef.qual }));
        }
        // ── MÉTRICAS RECALCULADAS NO SERVIDOR (07/08) ────────────────────────────────
        // As métricas de viabilidade (capital, lucro, ROI, teto de lance) chegavam PRONTAS
        // do cliente: a tela as calcula no clique, ANTES da pesquisa de mercado existir.
        // Quando o imóvel ainda não tinha valor de mercado preenchido, o cliente calculava
        // com valorMercado = 0 e mandava o resultado disso — o servidor corrigia só o
        // `valorMercado` do pInp e imprimia as métricas velhas no parecer. Caso real (Cotia,
        // 07/08): mercado R$ 895.000 contra praça de R$ 500.929 (44% de desconto), mas o
        // parecer saiu com capital R$ 169.407, prejuízo de R$ 629.427 e ROI −371,55% —
        // números de um imóvel que valeria zero. O LAUDO leu o parecer e REPROVOU, com
        // razão; o terceiro relatório era o mensageiro, não o bug. Agora o servidor
        // recalcula com o valor que ele mesmo descobriu, usando a MESMA função pura da
        // tela, para que parecer, laudo e tela falem do mesmo imóvel.
        // 15/11 (arena — classe Brooklin): sem escolha do cliente, o parecer segue o cenário que o SERVIDOR provou
        // (mercado.condicoesPagamento) — o mesmo em que a tela abre. Cliente que escolheu, manda.
        const cenarioProvado = mercado?.condicoesPagamento?.cenarioInicial;
        const isAVistaParecer = parecerInputs.cenarioEscolhido
          ? (parecerInputs.cenario === 'À Vista' || (!!pInp.somenteAVista && !pagamentoContraditorio))
          : cenarioProvado ? cenarioProvado === 'aVista'
          : (parecerInputs.cenario === 'À Vista' || (!!pInp.somenteAVista && !pagamentoContraditorio));
        let metricasParecer = parecerInputs.metricas || {};
        const vmCliente = Number(parecerInputs.d?.valorMercado) || 0;
        const vmServidor = Number(pInp.valorMercado) || 0;
        // Recalcula quando o cliente não tinha valor de mercado, quando o servidor achou
        // outro (>2% de diferença), quando o aluguel entrou só agora (yield estava 0) ou
        // quando as métricas vieram vazias/zeradas.
        const aluguelEntrouAgora = locacaoCliente <= 0 && aluguelServidor > 0;
        // `pagamentoContraditorio` força o recálculo mesmo quando valor de mercado e
        // métricas já vieram "prontos" do cliente — sem isto, o cenário à vista errado
        // (calculado no CLIENTE, antes de existir qualquer checagem de documento) passava
        // batido intacto pelo servidor.
        const condicoesMudaram = !!parecerDiag.condicoesEdital;
        // O cenário do parecer pode ter mudado acima (decisão do servidor ≠ tela padrão): as métricas do cliente valem
        // para o OUTRO cenário e precisam ser refeitas, e o rótulo que vai ao texto também.
        const cenarioDivergiu = isAVistaParecer !== (parecerInputs.cenario === 'À Vista');
        if (cenarioDivergiu) { pInp._cenario = isAVistaParecer ? 'À Vista' : 'Alavancado'; parecerDiag.cenarioDoServidor = pInp._cenario; }
        // 28/11: métricas da tela SEM as custas da imissão de posse num lote que as exige (tela antiga / cache) — recalcula,
        // senão o parecer sai com capital e retorno sem esse custo.
        // Origem fora das três atuais = métrica de antes das tabelas por tribunal (ex.: 'estimado' de 1%) — refaz também.
        const faltaImissao = exigeAcaoImissao(pInp) && pInp.custasImissaoPercentual == null
          && !['tabela', 'sem_tabela'].includes(metricasParecer.custasImissaoOrigem);
        if (faltaImissao) parecerDiag.custasImissaoRecalculadas = true;
        const precisaRecalcular = faltaImissao || (vmServidor > 0 || aluguelEntrouAgora || pagamentoContraditorio || condicoesMudaram || cenarioDivergiu)
          && (vmCliente <= 0
            || aluguelEntrouAgora
            || pagamentoContraditorio
            || condicoesMudaram
            || cenarioDivergiu
            || (vmServidor > 0 && Math.abs(vmServidor - vmCliente) / vmServidor > 0.02)
            || !(Number(metricasParecer.capitalMobilizado) > 0));
        if (precisaRecalcular) {
          try {
            const antesRoi = Number(metricasParecer.roi) || 0;
            metricasParecer = calcularMetricasCenario(pInp, Number(pInp.valorArrematacao) || 0, isAVistaParecer);
            // Mesma meta da tela: uso próprio não persegue retorno, investimento mira 30%.
            const metaRetorno = pInp.objetivoCompra === 'uso_proprio' ? 0 : 30;
            pInp._teto = calcularTetoLance(pInp, isAVistaParecer, metaRetorno, vmServidor);
            parecerDiag.metricasRecalculadas = {
              vmCliente, vmServidor, cenario: isAVistaParecer ? 'aVista' : 'alavancado',
              locacaoCliente, locacaoUsada: Number(pInp.valorLocacao) || 0,
              roiAntes: Math.round(antesRoi * 100) / 100,
              roiDepois: Math.round((Number(metricasParecer.roi) || 0) * 100) / 100,
              yieldAntes: Math.round((Number(parecerInputs.metricas?.yieldAnual) || 0) * 100) / 100,
              yieldDepois: Math.round((Number(metricasParecer.yieldAnual) || 0) * 100) / 100,
              tetoAntes: Math.round(Number(parecerInputs.teto) || 0),
              tetoDepois: Math.round(Number(pInp._teto) || 0),
            };
          } catch (e) {
            // Falhou o recálculo: segue com o que veio do cliente (parecer imperfeito é
            // melhor que geração perdida), mas fica registrado no diagnóstico.
            metricasParecer = parecerInputs.metricas || {};
            parecerDiag.metricasErro = String(e?.message || e || '').slice(0, 160);
          }
        }
        // APRENDIZADO: correções que analistas fizeram em avaliações anteriores
        // (via transcrição de reunião → mercado_aprendizado) voltam ao prompt. No-op
        // enquanto não houver lições; fica mais assertivo com o uso.
        let aprendizadoMercado = '';
        try {
          const licoes = await (await sb('mercado_aprendizado?select=campo,valor_ia,valor_real,observacao&order=criado_em.desc&limit=30')).json();
          if (Array.isArray(licoes)) {
            const linhas = licoes
              .filter(l => l && (l.valor_real || l.observacao))
              .map(l => `- ${l.campo ? l.campo + ': ' : ''}o sistema estimou "${String(l.valor_ia || '—').slice(0, 100)}", o analista corrigiu para "${String(l.valor_real || '—').slice(0, 100)}"${l.observacao ? ` — ${String(l.observacao).slice(0, 160)}` : ''}`);
            if (linhas.length) aprendizadoMercado = `\n\nAPRENDIZADOS COM ANALISTAS (correções reais de avaliações anteriores — aplique estas lições e evite repetir os mesmos erros):\n${linhas.join('\n')}`;
          }
        } catch { /* aprendizado é best-effort */ }
        // Calibração por ARREMATES REAIS (previsto×realizado, por modalidade).
        try { aprendizadoMercado += await resumoAprendizadoTexto(imovel?.modalidade || null); } catch { /* best-effort */ }
        // Corpus coletivo da MESMA região/tipo (aprendizado das emissões anteriores).
        try { aprendizadoMercado += await corpusDaRegiao(imovel?.estado || null, imovel?.tipo || null); } catch { /* best-effort */ }
        const sysParecer = 'Você é gestor sênior do BidPro Brasil. Redija um parecer MERCADOLÓGICO e de VIABILIDADE FINANCEIRA. Não faça análise jurídica (CNJ, gravames, diligências) — isso é de outros relatórios. EXCEÇÃO: os débitos/encargos informados que serão assumidos DEVEM constar (são custo da operação), com a indicação de onde confirmá-los. Preciso e persuasivo. Nunca use markdown nem asteriscos. Nunca use travessão (o caractere "—"); escreva com vírgula, ponto ou dois-pontos. Apenas texto simples.' + aprendizadoMercado;
        let conteudoParecer = promptParecer(pInp, metricasParecer, mercado, docs);
        // 28/11 (devolutiva do advogado parceiro): fora do judicial, a posse de imóvel ocupado exige ação própria.
        if (metricasParecer.custasImissaoOrigem === 'sem_tabela') {
          conteudoParecer += `\n\nCUSTAS DA AÇÃO DE IMISSÃO DE POSSE: NÃO incluídas no capital nem no retorno acima, porque a tabela de custas do TJ${pInp.estado || ''} ainda não está cadastrada. Em leilão ${String(pInp.origem || 'extrajudicial').replace('_', ' ')}, com o imóvel ocupado${pInp.ocupacao ? '' : ' (o anúncio não informa a ocupação)'}, é preciso ajuizar ação de imissão de posse com valor da causa igual ao valor da aquisição. Diga no parágrafo de custos que esse custo existe, que não está na conta e que deve ser confirmado com o advogado. Não invente valor.`;
        } else if (Number(metricasParecer.custasImissao) > 0) {
          conteudoParecer += `\n\nCUSTAS DA AÇÃO DE IMISSÃO DE POSSE (já incluídas no capital e no retorno acima): R$ ${Math.round(Number(metricasParecer.custasImissao)).toLocaleString('pt-BR')} (${metricasParecer.custasImissaoOrigem === 'tabela' ? `calculado pela tabela de custas ${metricasParecer.custasImissaoAno || ''} do TJ${pInp.estado || ''} sobre o valor da causa, que é o valor da aquisição${Number(metricasParecer.custasImissaoAtos) > 0 ? `; inclui R$ ${Math.round(Number(metricasParecer.custasImissaoAtos)).toLocaleString('pt-BR')} de citação do ocupante e cumprimento do mandado de imissão pelo oficial de justiça` : metricasParecer.custasImissaoAtosOrigem === 'sem_tabela' ? '; só as custas de entrada, as diligências do oficial de justiça não estão incluídas' : ''}${Number(metricasParecer.custasImissaoDiferido) > 0 ? `; R$ ${Math.round(Number(metricasParecer.custasImissaoDiferido)).toLocaleString('pt-BR')} disso só é pago se não houver acordo na audiência de conciliação` : ''}` : 'valor informado pelo usuário'}). Em leilão ${String(pInp.origem || 'extrajudicial').replace('_', ' ')}, a posse NÃO vem no mesmo processo: com o imóvel ocupado${pInp.ocupacao ? '' : ' (o anúncio não informa a ocupação, então o cálculo assume ocupado)'}, é preciso ajuizar ação de imissão de posse, o valor da causa é o valor da aquisição e a Justiça Gratuita costuma ser negada. Cite este custo no parágrafo de custos da operação e diga que, se o imóvel estiver desocupado, ele não se aplica.`;
        }
        if (mercado.analiseTecnica) {
          const aT = mercado.analiseTecnica;
          aT.teto = tetoDeReforma(pInp, isAVistaParecer); // gravado no relatório: a ficha do imóvel lê daqui
          const daConta = Number(pInp.manutencaoEstimada) > 0 ? 'O valor de reforma da conta foi informado pelo cliente.' : 'NENHUM valor de reforma está na conta: diga isso.';
          conteudoParecer += `\n\nANÁLISE TÉCNICA (calculada pelo sistema; a tela já mostra a seção, então resuma em até 3 frases no parágrafo de custos e não mude nenhum número; o TETO DE REFORMA é o máximo a investir na obra mantendo o piso, nunca o custo da obra):\n${linhasAnaliseTecnica(aT).map(([k, v]) => `- ${k}: ${v}`).join('\n')}\n${explicacaoTeto(aT.teto)}\n${aT.avisos.join(' ')}\n${daConta} Onde estiver "não informado", diga que não consta; nunca complete com suposição.`;
        }
        // Condições LIDAS no edital (extrato determinístico): o parecer cenariza pela
        // praça real (valores/datas) e cita o pagamento do DOCUMENTO, não suposição.
        if (mercado.condicoesEdital) {
          const ce = mercado.condicoesEdital;
          // `estimado` (03/09, derivarPracasDoAnuncio): quando o valor não veio do PDF mas foi
          // CRUZADO com o anúncio atual (praça 1 = avaliação atual, art. 891 CPC; praça 2 = lance
          // mínimo atual do site), o rótulo diz de onde veio — não é "lido no edital", é calculado.
          const rotuloOrigem = { avaliacao_atual: ' [estimado: avaliação atual, mínimo legal art. 891 CPC]', anuncio_atual: ' [estimado: lance mínimo do anúncio atual]' };
          const linhas = (ce.pracas || []).filter(p => p.valor > 0 || p.data)
            .map(p => `${p.n}ª praça: ${p.valor > 0 ? `R$ ${Math.round(p.valor).toLocaleString('pt-BR')}${rotuloOrigem[p.estimado] || ''}` : 'valor desatualizado no documento'}${p.data ? ` em ${String(p.data).split('-').reverse().join('/')}` : ''}`);
          // valoresDesatualizados (03/09, achado do dono): o PDF é de outra base (avaliação do
          // edital diverge >2% da avaliação atual do anúncio). Quando NENHUMA praça foi
          // derivada (fora do escopo de derivarPracasDoAnuncio — ex.: extrajudicial, ou só 1
          // praça no edital), os valores vieram null e o aviso pede pra usar o lance mínimo do
          // anúncio; quando alguma praça FOI derivada e citada acima com "[estimado: ...]", o
          // aviso muda — os números já estão na linha, só reforça a origem.
          const algumaEstimada = (ce.pracas || []).some(p => p.estimado);
          const avisoDesatualizado = !ce.valoresDesatualizados ? ''
            : algumaEstimada
              ? '\nOBSERVAÇÃO: o PDF do edital está desatualizado (avaliação diverge da atual) — os valores acima marcados "[estimado]" foram calculados a partir do anúncio atual, não lidos do documento. Cite-os como estimativa, não como "valor do edital".'
              : '\nATENÇÃO: os VALORES deste edital são de outra base (documento desatualizado ou avaliação já republicada pelo leiloeiro) e foram descartados — use exclusivamente o(s) valor(es) de lance mínimo do anúncio atual (fornecidos acima) para os cenários e a manchete. As DATAS acima seguem confiáveis.';
          conteudoParecer += `\n\nCONDIÇÕES LIDAS NO EDITAL DO LOTE (fonte de verdade; use nos cenários de lance e indique a melhor entrada):\n${linhas.join(' · ') || 'praças não localizadas'}${avisoDesatualizado}${ce.formaPagamento ? `\nPagamento segundo o edital: ${ce.formaPagamento}` : ''}${ce.avaliacao ? `\nAvaliação no edital: R$ ${Math.round(ce.avaliacao).toLocaleString('pt-BR')}` : ''}`;
          // CUSTOS DECLARADOS NO DOCUMENTO × os que sustentaram as projeções (06/08). A
          // comissão do leiloeiro MUDA de edital para edital e a taxa administrativa às
          // vezes nem é mencionada na página do lote: quando o documento diz um número
          // diferente do projetado, o parecer avisa e recalcula o efeito, em vez de
          // apresentar uma viabilidade construída sobre premissa vencida.
          const cst = ce.custos || {};
          const comissaoEd = Number(ce.regrasPagamento?.comissaoPct) || 0;
          const brlN = (v) => Math.round(Number(v)).toLocaleString('pt-BR');
          const cl = [];
          if (comissaoEd > 0) cl.push(`Comissão do leiloeiro no edital: ${String(comissaoEd).replace('.', ',')}%${Number(pInp.taxaLeiloeiroPercentual) >= 0 ? ` (a projeção usou ${String(Number(pInp.taxaLeiloeiroPercentual) || 0).replace('.', ',')}%)` : ''}`);
          if (Number(cst.taxaAdmPct) > 0) cl.push(`Taxa administrativa: ${String(cst.taxaAdmPct).replace('.', ',')}% sobre a arrematação (a projeção usou ${String(Number(pInp.taxaAdministrativaPercentual) || 0).replace('.', ',')}%)`);
          if (Number(cst.despesasAdm) > 0) cl.push(`Despesas administrativas fixas: R$ ${brlN(cst.despesasAdm)}`);
          if (Number(cst.iptuMensal) > 0) cl.push(`IPTU informado: R$ ${brlN(cst.iptuMensal)}/mês`);
          else if (Number(cst.iptuAnual) > 0) cl.push(`IPTU informado: R$ ${brlN(cst.iptuAnual)}/ano (equivale a R$ ${brlN(cst.iptuAnual / 12)}/mês de carrego)`);
          if (Number(cst.condominioMensal) > 0) cl.push(`Condomínio informado: R$ ${brlN(cst.condominioMensal)}/mês`);
          // 28/11: débito MAIOR que o próprio imóvel quase sempre é número de outro lote do mesmo edital ou o valor da
          // causa (GOLD: anúncio diz IPTU R$ 314, lido R$ 27 mil; cemitério com R$ 176 mil de "condomínio"). Não vira
          // fato no parecer: vai como valor A CONFERIR, sem entrar na conta. Verdadeiro também existe — por isso confere.
          const valorImovel = Math.max(Number(avalDb) || 0, Number(ce.avaliacao) || 0, Number(pInp.valorMercado) || 0);
          const desproporcional = (v) => valorImovel > 0 && Number(v) > valorImovel;
          for (const [rot, v, extra] of [['IPTU', cst.iptuDebito, 'verifique no edital de quem é a responsabilidade após a arrematação'],
            ['condomínio', cst.condominioDebito, 'débito propter rem — confirme no edital quem assume']]) {
            if (!(Number(v) > 0)) continue;
            cl.push(desproporcional(v)
              ? `VALOR A CONFERIR (não use nos cálculos): o documento cita R$ ${brlN(v)} perto de "${rot}", MAIS que o valor do próprio imóvel (R$ ${brlN(valorImovel)}). Pode ser de outro lote do mesmo edital ou o valor do processo — diga ao cliente para confirmar o débito de ${rot} no edital/certidão antes de lançar, sem afirmar que ele existe`
              : `DÉBITO de ${rot} em aberto: R$ ${brlN(v)} (${extra})`);
          }
          if (cl.length) {
            conteudoParecer += `\n\nCUSTOS E ENCARGOS DECLARADOS NO DOCUMENTO DO LOTE (lidos automaticamente do edital, use estes números em vez de qualquer premissa):\n${cl.map(x => '- ' + x).join('\n')}
COMO USAR (obrigatório): dedique um parágrafo aos CUSTOS DA OPERAÇÃO segundo o documento. Se algum número do edital DIVERGIR do que sustentou as projeções acima, diga isso EXPLICITAMENTE ao cliente, estime o impacto no capital aportado e no retorno, e oriente a refazer a conta com o número do edital. Os DÉBITOS em aberto (IPTU/condomínio) NÃO são carrego mensal: são valores a assumir na aquisição, e a responsabilidade depende de cláusula do edital, portanto trate-os como tal e mande confirmar. Não invente valor que não esteja nesta lista.`;
          }
        }
        // RESSALVAS QUE O VEREDITO DA TELA JÁ APLICA (03/11) — o parecer não pode recomendar AVANÇAR por cima delas.
        if (mercado?.baseLocal && !mercado.baseLocal.suficiente) {
          conteudoParecer += `\n\nBASE DE MERCADO NÃO LOCAL (obrigatório citar): só ${mercado.baseLocal.locais} comparável(is) de venda da própria cidade${mercado.baseLocal.foraDaCidade ? `; ${mercado.baseLocal.foraDaCidade} anúncio(s) de outras cidades (${(mercado.baseLocal.cidadesFora || []).join(', ')}) foram excluídos da conta` : ''}. A viabilidade é INDICATIVA: não recomende avançar sem antes confirmar o preço de venda localmente (corretor da região ou anúncios do bairro).`;
        }
        const teP = mercado?.consolidado?.terrenoExcedente;
        if (teP?.haExcedente && !teP.avaliado) {
          conteudoParecer += `\n\nTERRENO EXCEDENTE NÃO AVALIADO (obrigatório citar): ${fraseTerrenoExcedente(teP)} Um resultado negativo pode ser efeito desta lacuna; trate a viabilidade como INDICATIVA e oriente avaliar o terreno com comparáveis de lote.`;
        }
        // RE-TENTA a redação: até 2 tentativas enquanto houver orçamento. Um 429/overloaded/timeout
        // do Anthropic (retries:0) não pode mais deixar o parecer vazio de forma definitiva. A causa
        // da última falha fica em parecerDiag.erro (não é mais engolida).
        for (let tent = 1; tent <= 2 && !parecer && restante() > 18000; tent++) {
          parecerDiag.tentativas = tent;
          try {
            const pData = await anthropic({
              model: MODEL, max_tokens: 8000,
              system: sysParecer,
              messages: [{ role: 'user', content: conteudoParecer }],
            // Teto 150s (era 60s): a redação pode ter até 8k tokens — em API lenta estourava os 60s
            // e AMBAS as tentativas morriam em 'aborted' com minutos de orçamento sobrando (3 casos
            // reais em 30/07, restanteInicio 240–281s). O guard restante()-12s preserva a escrita.
            }, false, { retries: 0, timeoutMs: Math.min(150000, restante() - 12000), noFallback: true });
            parecer = extractText(pData);
            parecerDiag.len = parecer.length;
            if (!parecer) parecerDiag.erro = 'resposta_sem_texto';
          } catch (e) {
            parecerDiag.erro = String(e?.message || e || '').slice(0, 160);
            console.error(`[parecer] falha na redação (tentativa ${tent}) imovel ${imovelId}:`, parecerDiag.erro);
          }
        }
      } catch (e) { parecerDiag.erroSetup = String(e?.message || e || '').slice(0, 160); }
    } else {
      parecerDiag.erro = !parecerInputs?.d ? 'sem_parecerInputs' : 'sem_orcamento';
    }
    // Anexa o diagnóstico ao mercado (vai dentro do result salvo) — torna trivial diagnosticar
    // pelo banco por que um parecer específico saiu vazio, sem depender de logs da Vercel.
    if (mercado && typeof mercado === 'object') mercado.__diagParecer = parecerDiag;
    // Fecha a barra de evolução: parecer concluído (ou erro/pulado). O status 'concluida' logo
    // abaixo é o sinal final p/ o front; esta marca deixa a última etapa cheia por um instante.
    prog.parecer = { status: (parecer && parecer.trim()) ? 'concluido' : (parecerInputs?.d ? 'erro' : 'pulado'), n: null };
    await flush();

    // Lembrete fixo (não-IA): a análise é apoio e não substitui a verificação
    // presencial. Recomenda visitar o imóvel ou ver um similar com corretor.
    const AVISO_MERCADO = '§ SEÇÃO: LEMBRETE E PRÓXIMO PASSO\nEsta análise mercadológica é gerada com apoio de inteligência artificial e tem caráter informativo — pode conter imprecisões e não substitui a verificação presencial. Antes de decidir, recomendamos VISITAR o imóvel pessoalmente ou AGENDAR com um corretor de confiança para conhecer um imóvel similar na região, confirmando estado de conservação, localização e o valor praticado no mercado.';
    if (parecer) parecer += `\n\n${AVISO_MERCADO}`;

      // MERCADO VAZIO (fonte instável no momento → 0 amostras / sem valor): marca no result.
      // Serve para (a) o front mostrar "não estimado" e o servidor NÃO cobrar cota, e (b) o
      // self-heal (regenerar-relatorios-cron) re-tentar com orçamento fresco por até 48h. Uma
      // pesquisa que se PREENCHE numa próxima tentativa limpa o flag e para de ser re-tentada.
      //
      // ⚠️ 29/08 — A CONDIÇÃO EXIGIA TRÊS COISAS, E POR ISSO QUASE NUNCA ERA VERDADE.
      // Bastava a pesquisa devolver UM comparável (ou um preço/m² que não virou valor final)
      // para `mercadoVazio` ficar FALSO com `valorMercado = 0`. E aqui isso não é só cosmético,
      // porque este flag decide DINHEIRO e CONSERTO:
      //   • `if (cobrarCredito && !mercadoVazio …)` → **o cliente é cobrado** por um relatório
      //     que não estimou mercado;
      //   • o self-heal (`regenerar-relatorios-cron`) só re-tenta o que está marcado como vazio
      //     → o auto-conserto ficava desligado **exatamente no caso que ele existe para curar**.
      // Medido: das 66 análises com resultado, **2 têm `valorMercado = 0` e as duas gravaram
      // `mercadoVazio: false`** — uma delas com `precoMedioM2 > 0`. Foi a que o dono abriu e leu
      // "Operação reprovada, retorno insuficiente · ROI −100%" com a venda estimada em branco.
      //
      // O teste certo é UM só, o da grandeza que origina tudo: valorMercado. ROI, TIR, desconto
      // e teto de lance são todos derivados dele — sem ele nenhum desses números existe, tenha a
      // pesquisa listado 0 ou 40 comparáveis. `src/pages/Analise.jsx` carregava a MESMA condição
      // em cópia e foi corrigido junto: regra duplicada é como o defeito sobrevive nos dois lados
      // (a lição do `roteiarDatasPraca`, 29/08).
      // ⚠️ 31/08 — O `!reaproveitado` SOBROU e CONTRADIZIA o parágrafo acima. O texto de 29/08
      // conclui, com todas as letras, que "o teste certo é UM só, o da grandeza que origina
      // tudo: valorMercado" — e a linha seguia exigindo DUAS coisas. Efeito: relatório vindo do
      // CACHE com `valorMercado = 0` saía `mercadoVazio: false`, ou seja, **cobrado do cliente**
      // e fora do self-heal, que é a combinação exata que a correção de 29/08 veio matar.
      //
      // Não é hipotético, e também não é o que o cache barra: `mercadoRecente` (linha ~1055) só
      // recusa pesquisa com ZERO amostra E sem `precoMedioM2`. Ter amostra NÃO implica ter valor
      // final — é literalmente o caso descrito acima ("bastava a pesquisa devolver UM comparável
      // para `mercadoVazio` ficar FALSO com `valorMercado = 0`"). Uma pesquisa com amostras cuja
      // consolidação não fecha valor para ESTE tipo de imóvel reaproveita, sai zerada e cobra.
      //
      // Medido em 31/08, antes de mexer: 66 análises concluídas · 2 reaproveitadas (as duas COM
      // valor) · 2 sem `valorMercado` (nenhuma reaproveitada) → **0 ocorrências**. O defeito
      // estava latente, não ativo. Consertado antes de cobrar alguém, não depois.
      const mercadoVazio = !(Number(valorMercado) > 0);
      // valorAvaliacao: fecha o loop servidor→tela — o valor confirmado no edital (garantir
      // Valores/extrato) chegava ao BANCO mas nunca voltava ao card já aberto ("Não informada").
      // ── NOTA METODOLÓGICA (pedido do dono, 06/08) ───────────────────────────────────────
      // "Como funciona em apresentações: letras pequenas no rodapé dizendo a metodologia de
      //  pesquisa e de análise realizada, para resguardo das informações em cima de um parecer."
      //
      // Fatos ESTRUTURADOS desta geração — não texto genérico. A frase é montada na tela a
      // partir daqui, então o rodapé descreve o que ESTE relatório de fato fez: se pesquisou ou
      // leu da base, quantas amostras, de que período, que documento foi lido, qual área
      // prevaleceu. Um rodapé padrão que diz sempre a mesma coisa não resguarda nada; o que
      // resguarda é ele bater com o relatório acima dele.
      const nVend = vendasDe(mercado).length;
      const nLoc = locacoesDe(mercado).length;
      const datasAmostra = [...vendasDe(mercado),
        ...locacoesDe(mercado)]
        .map(a => String(a?.data || '')).filter(d => /^\d{4}-\d{2}/.test(d)).sort();
      mercado.metodologia = {
        geradoEm: new Date().toISOString(),
        comparaveis: {
          origem: mercado.__modoBase ? 'base_propria'
            : mercado.fonteEstimativa === 'indice_bidpro' ? 'indice_bidpro'
            : reaproveitado ? 'reaproveitado' : 'pesquisa_web',
          motor: mercado.__diag?.motor || (mercado.__modoBase ? null : 'web'),
          nVendas: nVend, nLocacoes: nLoc,
          nivelBase: mercado.__modoBase?.nivel || null,
          periodo: datasAmostra.length ? { de: datasAmostra[0].slice(0, 7), ate: datasAmostra[datasAmostra.length - 1].slice(0, 7) } : null,
          pesquisaEm: mercado.pesquisaEm || null,
        },
        // `terreno` (03/11): a tela leva as DUAS áreas para a viabilidade (caso Itu: só a construída voltava).
        area: { valor: areaM2 || null, fonte: areaFonte, divergencia: divergenciaArea, terreno: Number(mercadoInputs?.areaTerrenoM2) || null },
        documento: {
          editalLido: !!mercado.condicoesEdital?.fonte,
          editalFonte: mercado.condicoesEdital?.fonte || null,
          regrasOrigem: mercado.condicoesEdital?.regrasOrigem || (mercado.condicoesEdital?.regrasPagamento ? 'edital' : null),
          custosLidos: !!mercado.condicoesEdital?.custos,
        },
        referencias: {
          fipeZap: !!mercado.referenciaFipeZap?.encontrado,
          zoneamento: !!mercado.zoneamento?.encontrado,
          seguranca: !!mercado.segurancaPublica?.encontrado,
          ibge: !!mercado.socio,
          indiceBidPro: mercado.indiceBidPro?.nivel || null,
          valorizacaoAnos: Array.isArray(mercado.valorizacao?.serie) ? mercado.valorizacao.serie.length : 0,
        },
      };
      const result = { mercado, parecer, valorMercado, valorLocacao, valorAvaliacao: avalDb > 0 ? avalDb : null, reaproveitado, pesquisaEm: mercado.pesquisaEm, mercadoVazio,
        // DIVERGÊNCIA DE ÁREA: era calculada, virava anomalia interna e MORRIA aqui — nunca
        // chegava ao cliente, apesar de o comentário do bloco prometer "aviso EXPLÍCITO no
        // relatório". Agora vai no result e a tela mostra.
        divergenciaArea };
      return { result, valorMercado, avalDb, vminImovel };
    })()]);

    // ── INSPEÇÃO FINAL ANTES DE LIBERAR (15/08, pedido do dono) ────────────────────────
    // Última etapa da geração: cruza os campos entre si — rentabilidade contra aluguel e
    // valor, área da metodologia contra a do cálculo, preço/m² contra FipeZAP e Índice,
    // aluguel ausente contra a locação da base própria. Todo defeito que chegou ao cliente
    // neste projeto passava por cada peça isolada parecendo certa; o que denunciava era o
    // cruzamento, e ninguém cruzava.
    //
    // NÃO retém o relatório: cliente sem nada, com a cota gasta, é trocar um erro visível
    // por um prejuízo invisível. O achado vai gravado no próprio result, a tela mostra a
    // ressalva no topo, e o que é contraditório entra em `suprimir` para NÃO ser exibido —
    // a regra do projeto aplicada a ela mesma: quando não dá para afirmar, não se afirma.
    try {
      // `temMatricula` é lido aqui mesmo (consulta curta) e não herdado de variável do
      // bloco de cima: aquelas vivem dentro do IIFE do Promise.race e não alcançam este
      // escopo — referenciá-las daria ReferenceError bem no passo que existe para evitar
      // relatório errado. Best-effort: se a leitura falhar, a auditoria roda sem esse sinal.
      let temMatricula = false, pagamentoDoc = null, somenteAVista = false;
      try {
        const [ix] = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=link_matricula,anexos,titulo,forma_pagamento,doc_fatos,ficha_cef,modalidade,fonte&limit=1`)).json();
        temMatricula = !!(ix?.link_matricula || (Array.isArray(ix?.anexos) && ix.anexos.some((a) => a?.tipo === 'matricula')));
        somenteAVista = String(ix?.forma_pagamento || '') === 'a_vista';
        // A CAIXA JÁ PUBLICA A CONDIÇÃO, E NÓS JÁ GUARDAMOS (15/08). `ficha_cef` traz
        // `financiamento` e `fgts` em todos os 24 mil lotes CEF ativos — e o relatório os
        // ignorava. Medido: 8 lotes com `financiamento: true` gravados como `a_vista`
        // (erro direto) e 7.191 que aceitam FGTS tratados como pagamento à vista. Não é
        // leitura de documento nem chamada de IA: o dado está no acervo desde a captura.
        // CONDIÇÃO DE PAGAMENTO PUBLICADA PELO LEILOEIRO NO PRÓPRIO TÍTULO. "Entrada 30% +
        // 240x" está na chamada da oferta e era simplesmente ignorado — o acervo gravava
        // `a_vista` e a tela desabilitava o cenário financiado. Ler daqui é determinístico
        // e custo zero; a leitura do edital continua sendo a fonte mais forte quando existe.
        // Ordem de força (em `resolverPagamentoDoc`, api/_doc-extracao.js — MESMA cascata
        // usada mais acima neste arquivo antes do parecer, 18/09): o que a leitura do
        // documento apurou > o edital > a ficha oficial da Caixa > o que o leiloeiro
        // anunciou no título.
        // 17/09: a chave real do objeto é `regrasPagamento` (ver montagem em
        // `condicoesEdital` logo acima) — `.pagamento` nunca existiu, e por isso este
        // sinal (o mais forte da cadeia, a leitura do PRÓPRIO edital) nunca disparava.
        // Achado ao investigar lote ZUK com "parcelamento" no edital gravado como
        // `a_vista`: `regrasPagamento` já vinha `null` porque o regex de citação e o de
        // extração estruturada também não reconheciam "parcelamento" — os três defeitos
        // se somavam e o sinal nunca chegava a existir.
        pagamentoDoc = resolverPagamentoDoc({
          docFatos: ix?.doc_fatos?.pagamento,
          fichaCef: ix?.ficha_cef,
          titulo: ix?.titulo,
          regrasPagamentoEdital: result?.mercado?.condicoesEdital?.regrasPagamento,
        });
        // 15/11 (arena, classe Brooklin): o RELATÓRIO NÃO ESCREVE NO ACERVO. Aqui ele publicava em doc_fatos o resultado
        // da cascata (que mistura título do anúncio e ficha CEF) como se fosse leitura de documento — e doc_fatos é a camada
        // MAIS FORTE na próxima geração: uma inferência virava "prova" para todos os clientes seguintes.
        // 14/09: o `registrar_doc_fatos` acima só grava dentro do JSON — a coluna PLANA
        // `forma_pagamento` (a que a Busca filtra e a que trava o cenário financiado na tela)
        // nunca era atualizada. Achado ao investigar a queixa do dono sobre forma de pagamento:
        // 554 lotes ATIVOS tinham `forma_pagamento='a_vista'` com o próprio documento já
        // extraído dizendo o contrário (financiável/FGTS/parcelado) — o audit `pagamento_
        // contradiz_documento` só pega quem gera relatório; o filtro de busca e a ficha do
        // imóvel para os outros 550+ nunca corrigiam. `sinalPct` sozinho fica de fora (é sinal
        // fraco: entrada + saldo à vista continua sendo à vista) — só sinal FORTE reescreve.
        //
        // 18/09: esta correção gravava `'financiado'` SEMPRE, mesmo em leilão JUDICIAL — onde
        // o parcelamento (quando não há financiamento bancário explícito) é o do art. 895 do
        // CPC, imóvel hipotecado ao JUÍZO, não financiamento bancário. É uma forma canônica
        // PRÓPRIA (`hipotecado`, ver src/data/pagamento.js e o gatilho
        // `default_forma_pagamento_judicial`), com rótulo e risco diferentes do financiamento.
        // Gravar `'financiado'` num lote judicial fica PERMANENTE: o gatilho só reescreve
        // quando o valor novo é `null`/`a_vista`, e `'financiado'` não é nenhum dos dois — a
        // mesma classe de troca de rótulo que o dono relatou (hipotecado aparecendo como
        // financiamento). Nenhum lote judicial ATIVO está com esse valor hoje (conferido:
        // 2437/2437 corretamente `hipotecado`), mas o código sempre escreveu o rótulo errado
        // por baixo — corrigido antes que aconteça de verdade.
        // 15/11 (arena, classe Brooklin): era aqui que o lote do Brooklin virou 'financiado' — bastava fgts===true, e
        // um relatório de UM cliente reescrevia a coluna que a Busca, a ficha e os próximos relatórios leem. Agora a
        // divergência (cadastro à vista × leitura dizendo parcelável) vira ANOMALIA para conferência; nada é reescrito.
        if (somenteAVista && pagamentoDoc && (pagamentoDoc.financiavel === true || Number(pagamentoDoc.parcelas) >= 2 || pagamentoDoc.parcelamentoPermitido === true)) {
          const prova = [pagamentoDoc.financiavel === true ? 'financiável' : '', Number(pagamentoDoc.parcelas) >= 2 ? `${pagamentoDoc.parcelas} parcelas` : '',
            pagamentoDoc.parcelamentoPermitido === true ? 'parcelamento permitido' : ''].filter(Boolean).join(', ');
          // registrarAnomalia nunca lança (engole e segue): o rastro, se faltar, é a ausência da linha na tabela.
          await registrarAnomalia('pagamento_divergente', ix?.fonte || null, String(imovelId), 'forma_pagamento',
            `Cadastro do lote = à vista; a leitura (${pagamentoDoc.origem || 'cascata doc > edital > ficha CEF > título'}) diz: ${prova}. Conferir no edital antes de mudar o cadastro.`);
        }
      } catch { /* sinais opcionais da auditoria */ }
      const aud = auditarMercadologico(result, { temMatricula, pagamentoDoc, somenteAVista });
      // Gravada nos DOIS lugares de propósito: a tela carrega `mercado` num estado próprio
      // e nem sempre tem o `result` inteiro em mãos — pendurar a auditoria só na raiz faria
      // a ressalva sumir justamente onde ela precisa aparecer.
      result.auditoria = { ...aud, em: new Date().toISOString() };
      if (result.mercado) result.mercado.auditoria = result.auditoria;
      // PESQUISA FRACA (08/11): 1ª vez, o cron busca de novo em até 30 min. Continuou fraca, o dono recebe e-mail na hora.
      // O relatório não é retido: decisão pendente do dono. Falha no e-mail não derruba a entrega.
      const motivoFraca = motivoBuscaFraca(result, { porUnidade: ['rural', 'unidade'].includes(baseAvaliacaoPorTipo(mercadoInputs.tipoImovel || imovel?.tipo)) });
      if (motivoFraca && result.mercado) {
        const retentativa = isCron && body.retentativaQualidade === true;
        result.mercado.buscaFraca = { motivo: motivoFraca, tentativas: retentativa ? 1 : 0 };
        if (retentativa) {
          const rotulo = motivoFraca === 'sem_comparavel_com_preco' ? 'nenhum comparável de venda com preço' : 'a pesquisa apontou anúncios de leilão';
          const destino = process.env.ADMIN_EMAIL || 'tarcisioaraujo@reimob.com.br';
          const link = `https://www.bidprobrasil.com.br/#/imovel/${encodeURIComponent(String(imovelId))}`;
          const envio = await enviarEmail({
            to: destino, subject: `Relatório fraco depois de nova busca: ${String(titulo || cidade || imovelId).slice(0, 80)}`,
            text: `O relatório continua com ${rotulo}, mesmo depois de uma nova busca.\n\nCidade: ${cidade || 'não informada'}\nValor no relatório: R$ ${Math.round(Number(result.valorMercado) || 0).toLocaleString('pt-BR')}\nImóvel: ${link}`,
            html: `<p>O relatório continua com ${rotulo}, mesmo depois de uma nova busca.</p><p>Cidade: ${cidade || 'não informada'}<br>Valor no relatório: R$ ${Math.round(Number(result.valorMercado) || 0).toLocaleString('pt-BR')}</p><p><a href="${link}">Abrir o imóvel</a></p>`,
            idempotencyKey: `busca-fraca-${String(imovelId)}-${new Date().toISOString().slice(0, 10)}`,
            semFila: true,
          }).catch((e) => ({ ok: false, error: e?.message || e }));
          if (!envio?.ok) console.error('[busca-fraca] aviso ao dono não saiu', String(imovelId), envio?.error);
        }
      }
      if (aud.criticos.length || aud.faltando.length || aud.avisos.length) {
        console.log('[auditoria-relatorio]', JSON.stringify({ imovel: String(imovelId), criticos: aud.criticos.map((c) => c.chave), faltando: aud.faltando.map((f) => f.chave), avisos: aud.avisos.map((a) => a.chave) }));
      }
      for (const c of [...aud.criticos, ...aud.faltando]) {
        await registrarAnomalia('relatorio_incoerente', '', imovelId, c.chave, c.msg).catch(() => {});
      }
      // BAIXA quando a geração sai LIMPA (06/10): o alerta era gravado e nunca baixado — 5 de 6
      // abertos já tinham relatório atual sem nenhum crítico/faltando. Só mexe na linha aberta.
      if (!aud.criticos.length && !aud.faltando.length) {
        await sb(`relatorio_anomalias?tipo=eq.relatorio_incoerente&imovel_id=eq.${encodeURIComponent(String(imovelId))}&resolvido=eq.false`, {
          method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ resolvido: true, atualizado_em: new Date().toISOString() }),
        }).catch((e) => console.warn('[auditoria-relatorio] baixa do relatorio_incoerente falhou:', e?.message || e));
      }
    } catch (e) { console.warn('[auditoria-relatorio] falhou:', e?.message); }

    // CONSISTÊNCIA FINAL DAS CONTAGENS DE AMOSTRA (12/09, achado do dono: "a quantidade de
    // amostras esta variando... na comparação por quadrimestre e na etapa zona 1/2/3 mostra
    // outra quantidade"). O recompute de `nivel.totalAmostras` roda logo após a pesquisa (linha
    // ~2329), mas etapas SEGUINTES (refinamento por matrícula/edital, filtro do valor ponderado,
    // remoção de terreno-não-aluga) podem alterar `vendas`/`locacoes` de um nível sem re-somar o
    // total — o campo fica com o número de QUANDO foi calculado, não o de agora. Achado real
    // neste relatório: nível 1 tinha 4 vendas + 1 locação (5 comparáveis) e `totalAmostras`
    // gravava 4 — os badges "Nível 1/2/3" (que leem o campo declarado) contavam diferente do
    // card "Valores de referência" (que soma os arrays de venda direto). Mesmo dado, dois
    // números. Recomputa como ÚLTIMO passo, imediatamente antes de gravar, para nenhuma etapa
    // no meio do caminho desfazer isto de novo — o `vendas`/`locacoes`/`totalAmostrasVenda` do
    // topo voltam a ser, de verdade, a soma dos níveis (o propósito de niveis-mercado.js).
    // DEDUP ENTRE NÍVEIS (12/09, mesmo achado — galpão de Feira de Santana): o nível 2 trazia
    // os DOIS MESMOS imóveis do nível 1 (mesmo endereço, mesmo valor, mesma descrição), com o
    // próprio texto admitindo "duplicado nível 1, replicado conforme base própria" — o modelo,
    // sem comparável genuíno na faixa de 250m-1km, preencheu o nível copiando o nível mais
    // próximo em vez de deixar o nível mais fino. Resultado: "8 amostras" onde só 6 imóveis
    // ÚNICOS existem — a mediana de R$/m² sai enviesada pelas duas contadas em dobro, e ninguém
    // vê isso: os badges e o card de referência concordam entre si, só que no número errado.
    // Assinatura = valor+m2+endereço (imóveis genuinamente diferentes não colidem nisso); mantém
    // a ocorrência do nível MAIS PRÓXIMO (nível 1 vence) e descarta a repetição dos níveis 2/3.
    if (result.mercado) {
      // Desde 03/11 a mesma função roda ANTES da conta ponderada; aqui pega o que etapas posteriores trouxeram.
      dedupVendasEntreNiveis(result.mercado);
      limparAmostrasSemPreco(result.mercado);
      for (const nv of NIVEIS.map((k) => result.mercado[k]).filter(Boolean)) {
        nv.totalAmostras = (nv.vendas?.length || 0) + (nv.locacoes?.length || 0);
      }
      result.mercado.vendas = vendasDe(result.mercado);
      result.mercado.locacoes = locacoesDe(result.mercado);
      result.mercado.totalAmostrasVenda = result.mercado.vendas.length;
    }

    // ENTREGA INCOMPLETA HONESTA (21/08 — caso Marcelo): quando o mercado veio mas o PARECER
    // saiu vazio (a redação falhou), o relatório era salvo como 'concluida' e o cliente via um
    // relatório "pronto" SEM texto e SEM botão de PDF (podeExportarPDF exige parecer) — sem uma
    // linha explicando. A impressão é "gerei e não saiu nada". Marcamos o result com
    // `parecerPendente` para a TELA mostrar "em finalização, gerando de novo" em vez do vazio
    // mudo; o self-heal (regenerar-relatorios-cron, branch result->>parecer='') completa e o
    // gerador LIMPA o flag ao reemitir com parecer. status segue 'concluida' de propósito: é o
    // que o cron re-visita e o que mantém contagem/lista coerentes.
    const _parecerPendente = !result.mercadoVazio && !(result.parecer || '').trim();
    if (_parecerPendente) result.parecerPendente = true;
    else if (result.parecerPendente) delete result.parecerPendente;

    if (!donoVeLeiloeiro) limparLeiloeiroDoRelatorio(result);
    await upsertAnalise({ ...base, status: 'concluida', erro: null, result });
    // FECHA O LOOP previsto×realizado quando este é o ÚLTIMO dos 2 relatórios do arremate
    // (18/09): o Laudo de Viabilidade parou de ser gerado para análises novas — "o parecer
    // agora vem do analista, na reunião" — e era ELE quem disparava recalcularArremate() ao
    // terminar. Sem este gatilho, o corpus de aprendizado (arremate_aprendizado) nunca mais
    // seria recalculado para nenhum arremate novo. Best-effort, nunca bloqueia a entrega.
    try {
      const docOk = await (await sb(`analises_documental?imovel_id=eq.${encodeURIComponent(String(imovelId))}&status=eq.concluida&select=imovel_id&limit=1`)).json().catch(() => []);
      if (Array.isArray(docOk) && docOk.length) await recalcularArremate(String(imovelId));
    } catch { /* best-effort */ }
    // Aprende NA EMISSÃO (durável, sem IA): corpus + qualidade → agente_aprendizado.
    // mercado/parecer vivem DENTRO do Promise.race acima; aqui usamos o result (que os
    // carrega) para não referenciar variável fora de escopo (bug "mercado is not defined").
    await aprenderNaEmissao(imovel, result.mercado, !!result.parecer, avalDb, vminImovel, mercadoInputs?.areaM2);

    // MERCADO VAZIO (fonte instável no momento → 0 amostras / sem valor): o relatório é
    // salvo e mostrado como "não estimado", mas NÃO cobramos a cota — o cliente gera de novo
    // sem custo. Antes, um relatório "concluído mas vazio" consumia o crédito injustamente.
    // O flag foi calculado junto do result (acima) e será re-tentado pelo self-heal por 48h.
    const mercadoVazio = !!result.mercadoVazio;
    // 19/08: `semParecer` era calculado DEPOIS dos blocos de cobrança e nenhum deles o
    // considerava — o cliente recebia relatório sem parecer ("entrega incompleta", como o
    // próprio log admite) e mesmo assim a cota não era estornada e o crédito era debitado.
    // O documental já estorna nas suas 4 saídas de falha; o mercadológico não estornava nesta.
    const semParecer = !mercadoVazio && !(result.parecer || '').trim();
    if ((mercadoVazio || semParecer) && cota && cota.ok && cota.tipo) {
      try { await sb('rpc/estornar_analise_por', { method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_tipo: cota.tipo }) }); cota.estornada = true; } catch { /* estorno best-effort */ }
    }
    // Cobra o CRÉDITO quando esta geração usou crédito (cota mensal esgotada) e o relatório
    // saiu COMPLETO (mercado + parecer). Débito = custo real medido × multiplicador;
    // debitar_credito nunca deixa negativo (já pré-autorizamos). Best-effort.
    if (cobrarCredito && !mercadoVazio && !semParecer) {
      try {
        const dc = await sb('rpc/debitar_credito', { method: 'POST', body: JSON.stringify({
          p_user_id: user.id, p_func: 'mercadologico', p_custo_micro: Math.round(_custoMicroReq),
          p_justificativa: `Relatório mercadológico — ${cidade || ''}/${estado || ''}`, p_referencia: String(imovelId),
        }) });
        cota = { ...(cota || {}), credito: await dc.json().catch(() => null) };
      } catch { /* débito best-effort */ }
    }

    // LOG DE ATIVIDADE (Cliente 360): registra o resultado do relatório com o MOTIVO. Quando
    // vazio, guarda o erro da API (ex.: "sem créditos") — é o que teria mostrado a causa na hora.
    try {
      const m = result.mercado || {};
      const fonte = m.fonteEstimativa === 'indice_bidpro' ? 'índice' : 'mercado ao vivo';
      const nComp = vendasDe(m).length;
      // ENTREGA INCOMPLETA: mercado veio, mas o PARECER saiu vazio (a redação falhou). Antes isso
      // ia para o 360 como 'relatorio_mercado_ok' — a falha ficava INVISÍVEL para diagnóstico. Agora
      // é um evento próprio (relatorio_parecer_vazio) com o motivo (__diagParecer), rastreável no
      // Cliente 360. O self-heal do cron re-gera; o evento fica como trilha do que aconteceu.
      const dp = m.__diagParecer || null;
      // `semParecer` agora vem de cima (também governa estorno/débito).
      const evento = mercadoVazio ? 'relatorio_mercado_vazio' : semParecer ? 'relatorio_parecer_vazio' : 'relatorio_mercado_ok';
      const detalhe = mercadoVazio
        // 04/10: "sem comparáveis" saía também quando a pesquisa ACHOU comparáveis e faltou a ÁREA do
        // imóvel (Santo Amaro: 11 do mesmo condomínio) — o motivo apontava para a busca, que estava sã.
        ? `Sem estimativa de mercado${m.__erroApi ? ` (API: ${m.__erroApi})` : nComp > 0 && !(Number(m.metodologia?.area?.valor) > 0) ? ` (${nComp} comparáveis, sem área do imóvel)` : ' (sem comparáveis ativos)'}`
        : semParecer
          ? `Entrega incompleta: mercado OK${valorMercado ? ` (R$ ${Math.round(valorMercado).toLocaleString('pt-BR')})` : ''} mas SEM parecer — motivo: ${dp?.erro || dp?.erroSetup || 'desconhecido'}${dp?.tentativas ? ` (${dp.tentativas} tentativa(s))` : ''}`
          : `Mercado estimado por ${fonte}${valorMercado ? ` — R$ ${Math.round(valorMercado).toLocaleString('pt-BR')}` : ''}`;
      // O DIAGNÓSTICO DA BUSCA TAMBÉM VALE QUANDO O RELATÓRIO CONCLUI (09/09).
      // Ele só ia no caminho de ERRO — e o caso mais comum não é erro: é o relatório que SAI,
      // pelo Índice, porque a busca ao vivo caiu. Nesse caminho o motivo (403 do Gemini, aborto
      // do Claude) ficava sem rastro, e a pergunta "a chave nova funcionou?" não tinha resposta
      // no banco: `fonte: indice_bidpro` diz o QUE aconteceu, nunca o PORQUÊ.
      await logAtividade(ownerId, evento, detalhe,
        { imovelId: String(imovelId), cidade: cidade || null, fonte, comparaveis: nComp, valorMercado: valorMercado || null, erroApi: m.__erroApi || null, geminiErro: m.__diagBusca?.geminiErro || null, diagBusca: m.__diagBusca || null, parecerDiag: dp, reaproveitado: !!result.reaproveitado, ator: user.id });
      // CUSTO REAL desta geração (uma linha por relatório). Sem isto, "quanto custa um
      // mercadológico" só saía por inferência do agregado diário — que num dia com
      // documentais junto mistura os dois. `ok:false` na entrega incompleta: o gasto de
      // uma geração que não entregou precisa aparecer como desperdício, não como custo
      // normal do produto. Vale para geração reaproveitada também (custo perto de zero,
      // que é justamente o que o cache economiza e queremos ver na média).
      await registrarCustoGeracao('mercadologico', {
        userId: ownerId, imovelId: String(imovelId), custoMicro: _custoMicroReq,
        ok: !mercadoVazio && !semParecer,
        meta: { cidade: cidade || null, comparaveis: nComp, reaproveitado: !!result.reaproveitado, evento, motor: m.__modoBase ? 'base' : m.__diag?.modeloBusca || m.__diag?.motor || null },
      });
    } catch { /* log best-effort */ }

    // SEGURANÇA: NÃO realimentar o score do CARD do catálogo com valores desta análise.
    // roi (parecerInputs.metricas) e areaM2 (mercadoInputs) vêm do CLIENTE e são
    // por-cenário — assim um usuário conseguia ENVENENAR score_financeiro/analise_viavel/
    // valor_mercado que TODOS veem naquele imóvel. O score do catálogo é calculado pelo
    // processo confiável (api/calcular-score.js) a partir dos dados do PRÓPRIO imóvel,
    // nunca por input de usuário. A análise individual continua salva acima (upsertAnalise)
    // e visível só para quem a gerou.
    res.status(200).json({ ok: true, result, cota, mercadoVazio });
  } catch (e) {
    const timeout = String(e?.message) === 'tempo_limite';
    const msg = timeout
      ? (e?.semIndice
        // Sem cobertura do Índice não existe segunda fonte: repetir o clique repete a falha.
        ? `Não encontramos anúncios comparáveis ativos${e?.segmento ? ` de ${e.segmento}` : ''}${cidade ? ` em ${cidade}` : ''} e nossa base própria ainda não cobre esse segmento nessa região. Tentar de novo tende a dar no mesmo — nos avise para incluirmos essa praça na base.`
        : 'A pesquisa de mercado demorou mais que o tempo limite do servidor. Costuma ser temporário: tente gerar novamente.')
      : String(e?.message || e);
    // REGERAÇÃO QUE FALHOU: devolve o relatório anterior em vez de deixar o cliente sem nada.
    // Volta como 'concluida' (é um relatório íntegro, o de antes) com o motivo da falha em
    // `erro`, para a tela poder avisar "não deu para atualizar, este é o anterior".
    // upsertAnalise agora lança em falha de escrita — protegido aqui para não deixar a
    // resposta ao cliente sem retorno se o PRÓPRIO registro do erro também falhar.
    try {
      if (resultAnterior) {
        if (!donoVeLeiloeiro) limparLeiloeiroDoRelatorio(resultAnterior);
        await upsertAnalise({ ...base, status: 'concluida', erro: `regeracao_falhou: ${String(msg).slice(0, 160)}`, result: resultAnterior });
      } else {
        await upsertAnalise({ ...base, status: 'erro', erro: msg });
      }
    } catch (e2) { console.error('upsertAnalise (registro do erro) falhou:', e2?.message || e2); }
    try { await logAtividade(ownerId, 'relatorio_mercado_erro', String(msg).slice(0, 200), { imovelId: String(imovelId), cidade: cidade || null, timeout, erroApi: e?.detalhe || null, semIndice: e?.semIndice ?? null, segmento: e?.segmento || null, diagBusca: e?.diagBusca || null, restaurouAnterior: !!resultAnterior, ator: user.id }); } catch { /* log best-effort */ }
    // Estorna a cota consumida (não cobra por análise que falhou; evita cobrança
    // dupla na re-tentativa, já que 'erro' não conta como concluída em isNovo).
    if (cota && cota.ok && cota.tipo) {
      try { await sb('rpc/estornar_analise_por', { method: 'POST', body: JSON.stringify({ p_user_id: user.id, p_tipo: cota.tipo }) }); } catch { /* estorno best-effort */ }
    }
    res.status(timeout ? 504 : 500).json({ error: timeout ? 'Tempo limite ao gerar a análise' : 'Falha ao gerar a análise', detalhe: msg });
  }
}
