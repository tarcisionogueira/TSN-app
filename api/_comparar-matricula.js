/**
 * COMPARATIVO COM A MATRÍCULA ATUALIZADA (22/12, dono: "quando se obtém uma matrícula atualizada, permitir gerar um
 * relatório documental comparando a primeira matrícula com a segunda e se traz algum impacto à operação").
 *
 * O relatório documental foi escrito sobre uma matrícula (a BASE: a da pasta do imóvel anterior à geração do relatório,
 * ou a que o relatório leu pelo link). Chegou outra depois (visualização ou inteiro teor da ONR, upload da equipe ou do
 * cliente, matrícula após registro): a IA lê as duas e diz que atos são novos, o que mudou e se o parecer muda. O
 * resultado vira um TÓPICO do mesmo relatório (`result.comparativoMatricula`), na tela e no PDF.
 *
 * Nunca entrega falha como conteúdo: sem a matrícula nova legível, sem resposta da IA ou JSON inválido → `{ ok:false,
 * erro }` e nada é gravado. Sem a base em arquivo, compara contra os atos que o relatório extraiu e diz isso no campo
 * `base.origem` (a tela mostra), em vez de fingir que leu as duas.
 */
import { anthropicFetch } from './_claude.js';
import { custoRespostaClaude, registrarCustoGeracao } from './_uso.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const CLAUDE_KEY = process.env.CLAUDE_KEY;
const MODEL = 'claude-sonnet-4-6';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PDF = 15 * 1024 * 1024;

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

/** Anexo da pasta que é uma MATRÍCULA (a do lote, a da ONR, a anterior guardada, a após registro). */
export const ehMatriculaAnexo = (a) => a?.tipo === 'matricula' || a?.tipo === 'matricula_registrada'
  || /^(matricula_|certidao_inteiro_teor_matricula_)/i.test(String(a?.nome || ''))
  || /^matr[íi]cula anterior/i.test(String(a?.descricao || '')); // a que foi substituída (upload ou inteiro teor)

async function baixarPdf({ storage_path: path, url }) {
  let r;
  if (path) {
    r = await fetch(`${SB}/storage/v1/object/documentos/${path.split('/').map(encodeURIComponent).join('/')}`, {
      headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(60000),
    });
  } else if (/^https:\/\//i.test(String(url || ''))) {
    r = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'Mozilla/5.0' } });
  } else throw new Error('sem arquivo');
  if (!r.ok) throw new Error(`download ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.subarray(0, 4).toString() !== '%PDF') throw new Error('não é PDF (o visualizador da ONR é página: baixe o PDF e anexe)');
  if (buf.byteLength > MAX_PDF) throw new Error('PDF grande demais para a leitura');
  return buf;
}

const dataBr = (v) => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : null; };

/**
 * Escolhe base e nova na pasta. `nova` = a matrícula pedida (novaId) ou a mais recente criada DEPOIS do relatório;
 * `base` = a mais recente criada ATÉ a geração do relatório (a que ele leu), senão o link que o relatório leu.
 */
export function escolherMatriculas(anexos, result, geradoEm, novaId = null) {
  const mats = (anexos || []).filter(ehMatriculaAnexo).sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)));
  const corte = new Date(geradoEm || 0).getTime();
  const nova = novaId ? mats.find((a) => a.id === novaId) : mats.find((a) => new Date(a.criado_em).getTime() > corte);
  if (!nova) return { nova: null, base: null };
  const anexoBase = mats.find((a) => a.id !== nova.id && new Date(a.criado_em).getTime() <= corte)
    || (novaId ? mats.find((a) => a.id !== nova.id && new Date(a.criado_em) < new Date(nova.criado_em)) : null);
  const lida = (result?.documentosLidos || []).find((d) => d?.tipo === 'matricula' && /^https:\/\//i.test(String(d.url || '')));
  const base = anexoBase ? { ...anexoBase, origem: 'anexo' } : lida ? { url: lida.url, nome: lida.rotulo || 'Matrícula', origem: 'link' } : null;
  return { nova, base };
}

/** Matrícula nova da pasta que o relatório ainda não comparou (null = nada a comparar). A tela usa a mesma regra. */
export function matriculaPendente(anexos, result, geradoEm) {
  const { nova } = escolherMatriculas(anexos, result, geradoEm);
  if (!nova) return null;
  if (result?.comparativoMatricula?.nova?.id === nova.id) return null;
  return nova;
}

function contextoDoParecer(r) {
  const ex = r?.extracao || {};
  const campos = {
    numeroMatricula: ex.numeroMatricula, cartorio: ex.cartorio, executado: ex.executadoNome,
    indisponibilidadePenhora: ex.indisponibilidadePenhora, financiamentoCredor: ex.financiamentoCredor,
    dataConsolidacao: ex.dataConsolidacao, ocupacao: ex.ocupacao, areaTotalM2: ex.areaTotalM2, areaPrivativaM2: ex.areaPrivativaM2,
    usufrutoVitalicio: ex.usufrutoVitalicio, atosLidosNaMatricula: ex.movimentacoesMatricula,
  };
  const riscos = (r?.riscos || []).slice(0, 25).map((x) => ({ texto: x.texto || x.titulo || x.descricao, nivel: x.nivel || x.gravidade, bloqueante: x.bloqueante || undefined }));
  return JSON.stringify({ nivelRisco: r?.nivelRisco || null, riscos, dadosExtraidos: campos }).slice(0, 14000);
}

const PROMPT = `Você é advogado especialista em registro de imóveis e arrematação em leilão. Há um RELATÓRIO DOCUMENTAL já
emitido sobre um imóvel, escrito com base na MATRÍCULA ANTERIOR. Agora chegou uma MATRÍCULA ATUALIZADA.

Compare as duas, ato por ato (R- e AV-), e diga:
- quais atos existem na atualizada e NÃO existiam na anterior (registros, averbações, penhoras, indisponibilidades,
  cancelamentos, consolidação, arrematação, cessão, retificação de área, mudança de proprietário etc.);
- o que mudou em proprietário, ônus/gravames, descrição e área do imóvel;
- se isso muda o parecer do relatório (riscos que surgem, que se confirmam ou que caem) e o impacto na operação de
  arrematação (custos, prazo, desocupação, registro da carta/escritura).

Regras: use SÓ o que está nos documentos. Não invente ato, data ou número. Se a matrícula anterior não vier em arquivo,
compare com a lista "atosLidosNaMatricula" do relatório e diga isso em "limitacoes". Se as duas forem iguais em
conteúdo, "mudou" = false e diga que o parecer se mantém.

Responda SOMENTE JSON válido, sem markdown:
{"mudou": boolean,
 "resumo": "1 a 3 frases, em português simples, para o investidor",
 "ultimoAtoAnterior": "ex.: AV.3-47708" | null,
 "ultimoAtoAtual": "ex.: AV.5-47708" | null,
 "atosNovos": [{"ato": "R.4-47708", "data": "aaaa-mm-dd" | null, "descricao": "...", "impacto": "nenhum"|"baixo"|"medio"|"alto"}],
 "alteracoes": ["mudança em proprietário/ônus/descrição/área, uma por item"],
 "impactoParecer": "mantem" | "melhora" | "piora",
 "nivelRiscoSugerido": "verde" | "amarelo" | "vermelho" | null,
 "parecerAtualizado": "o que muda no parecer e na operação (ou por que se mantém), 2 a 6 frases",
 "recomendacoes": ["próximos passos concretos"],
 "limitacoes": "o que não deu para conferir" | null}`;

function parseJSON(t) {
  const s = String(t || '').trim();
  for (const c of [s, (s.match(/```(?:json)?\s*([\s\S]*?)```/) || [])[1], (s.match(/\{[\s\S]*\}/) || [])[0]]) {
    if (!c) continue;
    try { return JSON.parse(c); } catch { /* tenta a próxima forma */ }
  }
  return null;
}

/**
 * Gera e grava o comparativo no relatório documental de (userId, imovelId).
 * opções: novaId (anexo a comparar; senão a mais recente posterior ao relatório), forcar (refaz mesmo já comparado).
 */
export async function compararMatricula({ imovelId, userId, novaId = null, forcar = false }) {
  if (!UUID.test(String(imovelId || '')) || !UUID.test(String(userId || ''))) return { ok: false, erro: 'imóvel ou usuário inválido' };
  if (!SB || !SVC || !CLAUDE_KEY) return { ok: false, erro: 'servidor sem configuração' };
  const [doc] = (await sb('GET', `analises_documental?user_id=eq.${userId}&imovel_id=eq.${imovelId}&status=eq.concluida&select=id,result,updated_at&limit=1`)) || [];
  if (!doc?.result || doc.result.precisaDocumentos) return { ok: false, erro: 'não há relatório documental concluído deste imóvel' };
  const r = doc.result;
  const geradoEm = r.geradoEm || doc.updated_at;
  const anexos = (await sb('GET', `imovel_anexos?imovel_id=eq.${imovelId}&select=id,tipo,nome,storage_path,url,criado_em,data_documento,descricao&order=criado_em.desc&limit=60`)) || [];
  const { nova, base } = escolherMatriculas(anexos, r, geradoEm, UUID.test(String(novaId || '')) ? novaId : null);
  if (!nova) return { ok: false, erro: 'não há matrícula na pasta do imóvel mais nova que o relatório' };
  if (!forcar && r.comparativoMatricula?.nova?.id === nova.id) return { ok: true, jaFeito: true, comparativo: r.comparativoMatricula };

  let bufNova;
  try { bufNova = await baixarPdf(nova); } catch (e) { return { ok: false, erro: `a matrícula atualizada não abriu: ${e.message}` }; }
  let bufBase = null; let baseErro = null;
  if (base) { try { bufBase = await baixarPdf(base); } catch (e) { baseErro = e.message; } }

  const pdf = (buf, title) => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') }, title });
  const content = [
    ...(bufBase ? [pdf(bufBase, `MATRÍCULA ANTERIOR (base do relatório)`)] : []),
    pdf(bufNova, `MATRÍCULA ATUALIZADA (${dataBr(nova.data_documento || nova.criado_em) || 'data não informada'})`),
    { type: 'text', text: `RELATÓRIO DOCUMENTAL EMITIDO em ${dataBr(geradoEm) || '?'} (resumo):\n${contextoDoParecer(r)}\n\n${bufBase ? 'Os dois PDFs acima: o primeiro é a matrícula anterior, o segundo a atualizada.' : `A matrícula anterior NÃO veio em arquivo${baseErro ? ` (${baseErro})` : ''}: compare a atualizada com "atosLidosNaMatricula".`}` },
  ];
  const res = await anthropicFetch({
    method: 'POST',
    headers: { 'x-api-key': CLAUDE_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 3000, system: PROMPT, messages: [{ role: 'user', content }] }),
  }, { retries: 2, timeoutMs: 120000 });
  if (!res?.ok) return { ok: false, erro: `a IA não respondeu (HTTP ${res?.status ?? 'sem resposta'})` };
  const data = await res.json().catch(() => null);
  const j = parseJSON((data?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'));
  if (!j || typeof j.mudou !== 'boolean' || !j.resumo) return { ok: false, erro: 'a IA devolveu uma resposta ilegível; tente de novo' };
  registrarCustoGeracao('comparar_matricula', { userId, imovelId, custoMicro: custoRespostaClaude(MODEL, data?.usage || {}) || 0 }).catch(() => {});

  const IMP = ['nenhum', 'baixo', 'medio', 'alto'];
  const comparativo = {
    mudou: j.mudou,
    resumo: String(j.resumo).slice(0, 800),
    ultimoAtoAnterior: j.ultimoAtoAnterior || null,
    ultimoAtoAtual: j.ultimoAtoAtual || null,
    atosNovos: (Array.isArray(j.atosNovos) ? j.atosNovos : []).slice(0, 30).map((a) => ({
      ato: String(a?.ato || '').slice(0, 40), data: a?.data || null, descricao: String(a?.descricao || '').slice(0, 600),
      impacto: IMP.includes(a?.impacto) ? a.impacto : 'baixo',
    })),
    alteracoes: (Array.isArray(j.alteracoes) ? j.alteracoes : []).slice(0, 15).map((x) => String(x).slice(0, 400)),
    impactoParecer: ['mantem', 'melhora', 'piora'].includes(j.impactoParecer) ? j.impactoParecer : (j.mudou ? 'piora' : 'mantem'),
    nivelRiscoSugerido: ['verde', 'amarelo', 'vermelho'].includes(j.nivelRiscoSugerido) ? j.nivelRiscoSugerido : null,
    parecerAtualizado: String(j.parecerAtualizado || '').slice(0, 2000),
    recomendacoes: (Array.isArray(j.recomendacoes) ? j.recomendacoes : []).slice(0, 10).map((x) => String(x).slice(0, 300)),
    limitacoes: j.limitacoes ? String(j.limitacoes).slice(0, 500) : null,
    nova: { id: nova.id, nome: nova.nome, data: nova.data_documento || String(nova.criado_em).slice(0, 10) },
    base: bufBase ? { id: base.id || null, nome: base.nome, origem: base.origem } : { origem: 'atos_do_relatorio', motivo: baseErro || 'sem matrícula anterior em arquivo' },
    relatorioDe: geradoEm,
    geradoEm: new Date().toISOString(),
  };
  // Relê antes de gravar: o relatório pode ter sido regerado durante a leitura (dezenas de segundos).
  const [atual] = (await sb('GET', `analises_documental?id=eq.${doc.id}&select=result`)) || [];
  if (!atual?.result) return { ok: false, erro: 'o relatório sumiu durante a comparação' };
  const gravou = (await sb('PATCH', `analises_documental?id=eq.${doc.id}`, { result: { ...atual.result, comparativoMatricula: comparativo } }, 'return=representation')) || [];
  if (!gravou.length) return { ok: false, erro: 'comparativo gerado, mas não gravou no relatório' };
  return { ok: true, comparativo };
}
