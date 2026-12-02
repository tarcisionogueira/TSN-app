/**
 * Captura GENÉRICA de documentos com MÚLTIPLOS CAMINHOS por leiloeiro (qualquer
 * fonte que não a Caixa — essa tem o script próprio captura-matricula-cef.mjs).
 * Lê `documentos_fila` (status=pendente) e, para cada imóvel, tenta em CASCATA por
 * custo (para no 1º caminho que traz documento — economia pelo resultado):
 *   CAMINHO 1 — fetch DIRETO dos links já conhecidos (link_matricula/edital/regras
 *               e anexos[].url). Grátis, sem navegador; resolve quem já tem o PDF.
 *   CAMINHO 2 — Puppeteer (navegador real): renderiza JS, abre abas/acordeões,
 *               intercepta PDFs de rede e varre <a href> rotulados como documento.
 *   CAMINHO 3 — Bright Data Web Unlocker: SÓ quando o navegador é BLOQUEADO
 *               (Cloudflare/403, ex.: PECINI). Respeita o teto semanal de custo
 *               (proposito 'docs') → nunca estoura o orçamento.
 * Guarda no Storage (bucket 'documentos') e registra em `imovel_anexos` (com
 * storage_path) — que a análise documental já lê PRIMEIRO. Roda no GitHub Actions.
 */
import { createClient } from '@supabase/supabase-js';
import puppeteer from 'puppeteer';
import { Buffer } from 'buffer';
import { createHash } from 'node:crypto';
import { fetchViaBrightData, buscarViaBrightData, ErroBrightData, brightDataDisponivel, propositoDaFonte } from '../api/_brightdata.js';
import { limparNome, classificar, publicarFatosDoPdf as publicarFatos, tipoDocumento, ehNaoDoc } from './lib/doc-fatos.mjs';
import { ehDocInstitucional } from '../api/_doc-scan.js';
import { argsNavegador } from './lib/navegador-args.mjs';

// ─── MODO RESIDENCIAL (02/12, pedido do dono: reduzir o Bright Data) ─────────────────────────────
// Medido em 02/12: `docs` = 1.203 das ~2.600 chamadas pagas em 4 semanas (46%), quase tudo PDF de leiloeiro que
// barra IP de DATACENTER (GLOBO, NAKAKOGUE, DESTAK, SUPERBID…). De casa (PC/celular) esses sites abrem de graça.
//  · DOCS_RESIDENCIAL=1 (runner do PC/celular): lê SÓ os `bloqueado` (documentos_fila_bloqueados) e NUNCA chama o
//    Bright Data. Se nem de casa abrir, o erro diz "residencial também bloqueado" — só esse volta a poder pagar.
//  · GitHub (padrão): com uma máquina de casa viva (residencial_ativo), o CAMINHO 3 pago é ADIADO — o lote vira
//    `bloqueado` e a máquina de casa pega. PC e celular fora ao mesmo tempo → o pago volta sozinho (falha aberta,
//    para documento de cliente não parar por máquina desligada).
const RESIDENCIAL = process.env.DOCS_RESIDENCIAL === '1';
let adiarBDAgora = false; // por lote, decidido no laço de main()
const bdLiberado = () => !RESIDENCIAL && !adiarBDAgora && brightDataDisponivel();

const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const BUCKET = 'documentos';
const LOTE = Number(process.env.DOCS_LOTE || 40);
// ORÇAMENTO DE TEMPO (22/11). O job tem 55 min no GitHub; em 22/11 duas rodadas seguidas foram
// CANCELADAS no teto antigo de 45 min. Cancelado, o processo morre sem fechar nada: o lote da vez
// ficava em 'processando' para sempre (8 presos, o mais velho desde 26/10) e o resumo nunca saía.
// Agora a rodada para de PEGAR lote novo depois de DOCS_MAX_MIN e cada lote tem teto próprio.
const MAX_MS = Number(process.env.DOCS_MAX_MIN || 38) * 60_000;
const TETO_LOTE_MS = 5 * 60_000;
const INICIO = Date.now();
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const publicarFatosDoPdf = (imovelId, buffer, tipo, valores) => publicarFatos(supabase, imovelId, buffer, tipo, valores);
const ehUrl = v => typeof v === 'string' && /^https?:\/\//i.test(v);
async function salvarAnexo(imovelId, buffer, tipo, nome, idx = 0, valores = {}, origemUrl = null) {
  // Caminho ENDEREÇADO POR CONTEÚDO (hash do PDF), NÃO por Date.now(). Assim uma
  // recaptura do MESMO documento reaproveita o mesmo objeto (upsert sobrescreve) em vez
  // de criar uma cópia nova a cada run — era a causa do inchaço do bucket (lotes de
  // "outro_auto" idênticos) e de objetos órfãos. Conteúdo diferente → hash diferente.
  const hash = createHash('md5').update(buffer).digest('hex').slice(0, 16);
  // PDF ou Word (22/11) — a extensão e o content-type do objeto seguem os BYTES.
  const doc = tipoDocumento(buffer) || { ext: 'pdf', mime: 'application/pdf' };
  const ehPdfDoc = doc.ext === 'pdf';
  // NÃO SOBRESCREVER DOCUMENTO DE OUTRA ORIGEM (22/11). Desde 21/11 o `arquivar-docs-conhecidos`
  // guarda TODOS os documentos do lote, cada um com a `origem_url`. A regra "1 por tipo → atualiza
  // o existente" abaixo trocaria, por exemplo, o edital do leilão (já guardado) pelo edital do lote
  // que esta fila acabou de achar — e o primeiro sumia da tela. Mesmo tipo com origem conhecida e
  // DIFERENTE da deste arquivo é outro documento: entra como 'outro', em linha própria.
  // LINHA VAZIA NÃO É DOCUMENTO (02/12, #526): a limpeza de leilão encerrado apaga o arquivo e mantém a linha só com
  // a origem_url, e a fila de download cria a linha antes de baixar. Essa linha "ocupava" o tipo: o documento real de
  // outra origem ia para 'outro' e a vaga de edital/matrícula seguia vazia — 127 lotes com o edital guardado como
  // 'outro' e 26 com a matrícula (medido em 02/12; o caso do Marcos, 26/11, era este). Sem arquivo nem url, a linha é
  // vaga livre: o documento entra no tipo certo e o "atualiza o existente" lá embaixo a preenche.
  if (tipo !== 'outro' && origemUrl) {
    const { data: doTipo, error: eTipo } = await supabase.from('imovel_anexos').select('origem_url, storage_path, url').eq('imovel_id', imovelId).eq('tipo', tipo).limit(1);
    if (eTipo) console.log(`  tipo ocupado? ${imovelId}: ${eTipo.message} — segue como ${tipo}`);
    const ex = doTipo?.[0];
    const vazia = ex && !ex.storage_path && !String(ex.url || '').trim();
    if (!vazia && ex?.origem_url && ex.origem_url !== origemUrl && !String(ex.storage_path || '').includes(`_${hash}.`)) tipo = 'outro';
  }
  // MESMO CONTEÚDO GUARDADO COM OUTRO TIPO (22/11): o arquivamento pode ter guardado este PDF como
  // 'outro' (2º edital do lote) e esta fila o classificaria 'edital' — o path muda pelo tipo e o
  // mesmo arquivo entraria de novo, em duplicata. O hash do nome do arquivo é o que identifica.
  const { data: porConteudo, error: eConteudo } = await supabase.from('imovel_anexos').select('id, tipo, origem_url')
    .eq('imovel_id', imovelId).like('storage_path', `casos/${imovelId}/%\\_${hash}.%`).limit(1);
  if (eConteudo) console.log(`  dedup por conteúdo ${imovelId}: ${eConteudo.message}`);
  const outroTipo = porConteudo?.[0] && porConteudo[0].tipo !== tipo ? porConteudo[0] : null;
  if (outroTipo) {
    if (origemUrl && !outroTipo.origem_url) {
      const { error: eO } = await supabase.from('imovel_anexos').update({ origem_url: origemUrl }).eq('id', outroTipo.id).select('id');
      if (eO) console.log(`  origem_url ${imovelId}: ${eO.message}`);
    }
    if (ehPdfDoc) await publicarFatosDoPdf(imovelId, buffer, outroTipo.tipo, valores);
    return;
  }
  const path = `casos/${imovelId}/${tipo}_${hash}.${doc.ext}`;
  // Já existe um anexo apontando p/ esse conteúdo neste imóvel? (dedup determinístico)
  const { data: jaTem } = await supabase.from('imovel_anexos').select('id').eq('imovel_id', imovelId).eq('storage_path', path).limit(1);
  const up = await supabase.storage.from(BUCKET).upload(path, buffer, { contentType: doc.mime, upsert: true });
  if (up.error) throw new Error('upload: ' + up.error.message);
  const signed = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 60 * 24 * 365);
  const url = signed.data?.signedUrl || null;
  const row = { imovel_id: imovelId, tipo, nome, url, storage_path: path, tamanho_kb: Math.round(buffer.length / 1024), role_criador: 'sistema', ...(origemUrl ? { origem_url: origemUrl } : {}) };
  // Lê o PDF que acabou de chegar e publica os fatos na ficha (nome do condomínio,
  // despesas mensais, custos do edital, área da matrícula). Antes do return de dedup:
  // documento já cadastrado continua valendo, e o merge da RPC é idempotente.
  if (ehPdfDoc) await publicarFatosDoPdf(imovelId, buffer, tipo, valores);
  // Mesmo conteúdo já cadastrado (qualquer tipo) → só atualiza a linha, não duplica.
  if (jaTem?.length) { await supabase.from('imovel_anexos').update(row).eq('id', jaTem[0].id); await sincronizarJsonbAnexos(imovelId, tipo, url); return; }
  // Classificados (edital/matrícula/laudo/regras): 1 por tipo → atualiza o existente.
  // 'outro' é GENÉRICO e pode haver VÁRIOS docs distintos do lote (edital+matrícula
  // que não classificaram) — insere os DISTINTOS (conteúdo diferente = path diferente),
  // sem sobrescrever, mas sem duplicar os idênticos (guard acima).
  if (tipo !== 'outro') {
    const { data: existente } = await supabase.from('imovel_anexos').select('id').eq('imovel_id', imovelId).eq('tipo', tipo).limit(1);
    if (existente?.length) { await supabase.from('imovel_anexos').update(row).eq('id', existente[0].id); await sincronizarJsonbAnexos(imovelId, tipo, url); return; }
  }
  await supabase.from('imovel_anexos').insert(row);
  await sincronizarJsonbAnexos(imovelId, tipo, url);
}

// Espelho JSONB (imoveis_leilao.anexos) acompanha o path canônico quando a recaptura
// troca o objeto (path por hash de conteúdo): sem isto, o JSONB ficava apontando p/ o
// objeto ANTIGO, a limpeza o apagava (órfão em imovel_anexos) e o clique do cliente
// abria {"code":"NoSuchKey"} — as 14 matrículas GRUPOLANCE mortas de 05/08. Só toca
// entradas do MESMO tipo que apontam para o NOSSO storage com URL diferente; URLs de
// CDN do leiloeiro ficam como estão.
async function sincronizarJsonbAnexos(imovelId, tipo, urlNova) {
  if (!urlNova || tipo === 'outro') return;
  try {
    const { data } = await supabase.from('imoveis_leilao').select('anexos').eq('id', imovelId).single();
    const lista = Array.isArray(data?.anexos) ? data.anexos : null;
    if (!lista || !lista.length) return;
    let mudou = false;
    const novo = lista.map((a) => {
      if (a?.tipo === tipo && /\/storage\/v1\/object/.test(a?.url || '') && a.url !== urlNova) { mudou = true; return { ...a, url: urlNova }; }
      return a;
    });
    if (mudou) await supabase.from('imoveis_leilao').update({ anexos: novo }).eq('id', imovelId);
  } catch (e) { console.log(`  sync jsonb anexos ${imovelId}: ${e.message}`); }
}

// Documento aceito: PDF (pelos bytes ou pelo content-type) ou Word .doc/.docx (pelos bytes, 22/11).
const ehPdfBuf = (buf, ct) => !!buf && buf.length > 1500 && ((ct || '').includes('pdf') || !!tipoDocumento(buf));

// Download DIRETO (Node fetch, sem navegador). Base do CAMINHO 1 e primeira tentativa
// do baixarPdf. Funciona cross-origin (essencial p/ PDFs em CDN, ex.: megaleiloes),
// onde o fetch da página é bloqueado por CORS. Só retorna se for REALMENTE PDF.
async function baixarPdfDireto(url, referer) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,*/*', ...(referer ? { Referer: referer } : {}) }, redirect: 'follow', signal: AbortSignal.timeout(25000) });
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (ehPdfBuf(buf, r.headers.get('content-type'))) return buf;
    }
  } catch { /* chamador tenta outro caminho */ }
  return null;
}

// Download via Bright Data (CAMINHO 3): para PDFs cujo host também barra o fetch
// direto (Cloudflare no CDN do leiloeiro). Respeita o teto semanal (proposito 'docs').
// Última recusa de ORÇAMENTO do Bright Data nesta captura (05/11): sem ela, "o teto disse não" e "a página não
// tem documento" saíam iguais, e o lote ia para `sem_documento` — terminal, nunca retentado (forma nº 5).
// POR PROPÓSITO (05/11): leiloeiro com cota própria (ex.: LEILAOBRASIL) esgotada não pode travar o `docs` dos outros.
const recusasOrcamentoBD = new Map(); // proposito → motivo
async function baixarPdfBD(url, referer, proposito = 'docs') {
  if (!bdLiberado()) return null;
  let resp = null;
  try {
    resp = await buscarViaBrightData(url, { proposito, timeoutMs: 45000, headers: referer ? { Referer: referer } : null, exigirOk: false });
  } catch (e) {
    if (!(e instanceof ErroBrightData)) throw e;
    if (e.semCota) recusasOrcamentoBD.set(proposito, e.motivo);
    return null;
  }
  if (!resp || !resp.ok) return null;
  try {
    const buf = Buffer.from(await resp.arrayBuffer());
    return ehPdfBuf(buf, resp.headers.get('content-type')) ? buf : null;
  } catch { return null; }
}

// Extrai links de documentos (edital/matrícula/laudo/anexos) de um HTML CRU — usado
// no CAMINHO 3, onde não há DOM/navegador. Espelha o filtro do scan por Puppeteer:
// pega .pdf OU âncora rotulada como documento; ignora material institucional.
function linksDocDeHtml(html, base) {
  if (!html) return [];
  const out = [];
  const vistos = new Set();
  for (const m of html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let href = m[1];
    try { href = new URL(href, base).href; } catch { continue; }
    if (vistos.has(href)) continue;
    const txt = (m[2] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    const alvo = `${txt} ${href}`;
    const ehPdf = /\.(pdf|docx?)(\?|#|$)/i.test(href);
    const ehDoc = /edital|matr[ií]cula|laudo|documento|anexo|processo|arquivo|download/i.test(alvo);
    // O ruído CORPORATIVO vem da régua canônica (`api/_doc-scan.js`), não de uma cópia local:
    // esta linha tinha a própria lista e faltava nela a palavra "cookie" — foi assim que o
    // "Aviso de Cookies" do site do leiloeiro virou DOCUMENTO DO LOTE em 1.122 imóveis. O
    // resto do padrão continua aqui porque é específico da CAPTURA (material de apoio à
    // compra: não é ruído corporativo, mas também não é documento deste lote).
    const ehGenerico = ehDocInstitucional(alvo)
      || /modelo|proposta|como.?comprar|cadastr|manual|passo.?a.?passo|imprensa|investidor|carreira|institucional/i.test(alvo);
    if ((!ehPdf && !ehDoc) || ehGenerico) continue;
    vistos.add(href);
    out.push({ href, txt });
  }
  return out;
}

async function baixarPdf(page, url, referer) {
  // 1) Node fetch direto (SEM CORS) — cobre a maioria dos PDFs cross-origin.
  const direto = await baixarPdfDireto(url, referer);
  if (direto) return direto;
  // 2) Fetch DENTRO da página (usa a sessão validada) — cobre PDFs same-origin que a
  //    origem só serve com cookie/sessão.
  try {
    const res = await page.evaluate(async (u) => {
      try {
        const r = await fetch(u, { credentials: 'include' });
        if (!r.ok) return null;
        const ct = (r.headers.get('content-type') || '').toLowerCase();
        const bytes = new Uint8Array(await r.arrayBuffer());
        let bin = ''; for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return { ct, b64: btoa(bin), len: bytes.length };
      } catch { return null; }
    }, url);
    if (res && res.len >= 1500) { const buf = Buffer.from(res.b64, 'base64'); if (ehPdfBuf(buf, res.ct)) return buf; }
  } catch { /* */ }
  return null;
}

async function processar(browser, item) {
  const { data: im } = await supabase.from('imoveis_leilao')
    .select('link_edital, link_matricula, link_regras_venda, anexos, fonte, url_lote, valor_minimo, valor_avaliacao').eq('id', item.imovel_id).single();
  if (!im) throw new Error('imovel_nao_encontrado');

  const page = await browser.newPage();
  await page.setUserAgent(UA);

  // 1) Interceptação: guarda qualquer PDF que a página carregar sozinha.
  const pdfsRede = [];
  page.on('response', async (resp) => {
    try {
      const ct = (resp.headers()['content-type'] || '').toLowerCase();
      if (ct.includes('pdf') && resp.status() < 400) {
        const buf = Buffer.from(await resp.buffer());
        if (buf.length > 1500) pdfsRede.push({ url: resp.url(), buf });
      }
    } catch { /* ignora */ }
  });

  const capturados = [];
  const salvos = new Set();     // tipos CLASSIFICADOS já salvos (1 por tipo)
  const urlsSalvas = new Set(); // evita baixar/salvar a MESMA URL duas vezes
  let nOutro = 0;               // índice p/ vários 'outro' (paths únicos)
  const salvar = async (buf, url, nome) => {
    if (urlsSalvas.has(url)) return;
    let tipo = classificar(url, nome, im.fonte);
    // BIASI: o 1º /loteanexo/ vira matrícula; se a matrícula já foi salva, os anexos
    // extras do mesmo lote voltam a 'outro' (salvos como linha própria, não descartados).
    // Não altera o comportamento das demais fontes.
    if (tipo === 'matricula' && im.fonte === 'BIASI' && salvos.has('matricula')) tipo = 'outro';
    // Classificados: 1 por tipo. 'outro' é genérico → pode haver vários (edital +
    // matrícula que não classificaram); cada um vira uma linha própria.
    if (tipo !== 'outro' && salvos.has(tipo)) return;
    await salvarAnexo(item.imovel_id, buf, tipo, nome || `${tipo}.${tipoDocumento(buf)?.ext || 'pdf'}`, tipo === 'outro' ? ++nOutro : 0,
      { valorMinimo: im.valor_minimo, valorAvaliacao: im.valor_avaliacao }, url || null);
    urlsSalvas.add(url);
    if (tipo !== 'outro') salvos.add(tipo);
    capturados.push(tipo);
  };

  // Página do lote (referer + navegação): em muitas fontes o link_edital É a própria
  // página. Mas quando ele já é o PDF do edital (CEF depois do backfill, e agora
  // permanentemente — ver trg_preservar_link_edital), navegar para ele mandaria o
  // Puppeteer para um PDF em vez da página do lote: nenhum outro documento seria
  // encontrado e o Referer do caminho 1 ficaria errado. Aí a url_lote é que vale.
  const ehPdf = (u) => /\.(pdf|docx?)(\?|#|$)/i.test(u || '');
  const paginaLote = (ehUrl(im.link_edital) && !ehPdf(im.link_edital)) ? im.link_edital
    : (ehUrl(im.url_lote) ? im.url_lote : (ehUrl(im.link_regras_venda) ? im.link_regras_venda : null));

  // ─── CAMINHO 1 — fetch DIRETO dos links já conhecidos (grátis, sem navegador) ───
  // Resolve de imediato quem já tem o PDF (link_matricula real, anexos[].url). O
  // baixarPdfDireto só aceita application/pdf, então uma página HTML em link_edital
  // é ignorada de graça. Quem já tiver documento aqui nem aciona os caminhos 2/3.
  const conhecidos = [];
  if (ehUrl(im.link_matricula)) conhecidos.push({ url: im.link_matricula, nome: 'matricula' });
  if (ehUrl(im.link_edital) && /\.(pdf|docx?)(\?|#|$)/i.test(im.link_edital)) conhecidos.push({ url: im.link_edital, nome: 'edital' });
  if (ehUrl(im.link_regras_venda) && /\.(pdf|docx?)(\?|#|$)/i.test(im.link_regras_venda)) conhecidos.push({ url: im.link_regras_venda, nome: 'regras venda' });
  for (const a of (Array.isArray(im.anexos) ? im.anexos : [])) if (ehUrl(a?.url) && !ehNaoDoc(a.url)) conhecidos.push({ url: a.url, nome: a?.nome || '' });
  // Cota própria do leiloeiro (14/10): quem tem sub-cota em brightdata_reserva (ex.: BAYIT, cujo
  // Cloudflare devolve 403 a qualquer datacenter) busca o PDF CONHECIDO direto pelo Bright Data —
  // 1 request por documento, em vez de esperar a página ser barrada e gastar a cota `docs` comum.
  const propositoBD = await propositoDaFonte(im.fonte, 'docs');
  const temCotaPropria = propositoBD !== 'docs';
  let viaCotaPropria = 0;
  for (const c of conhecidos) {
    if (capturados.length >= 8) break;
    if (urlsSalvas.has(c.url)) continue;
    let buf = await baixarPdfDireto(c.url, paginaLote);
    if (!buf && temCotaPropria && viaCotaPropria < 4) { viaCotaPropria++; buf = await baixarPdfBD(c.url, paginaLote, propositoBD); }
    if (buf) { try { await salvar(buf, c.url, limparNome(c.nome)); } catch { /* */ } }
  }

  // ─── CAMINHO 2 — Puppeteer (renderiza JS, abre abas/acordeões, intercepta PDFs) ───
  let bloqueado = false; // vira true se o navegador for barrado (anti-bot) → escala p/ CAMINHO 3
  // ── NÃO VASCULHAR A RAIZ DO SITE (28/08) ────────────────────────────────────────────────
  // Causa-raiz do "Aviso de Cookies" em 1.100 lotes ativos: no LJUD o `url_lote` é, DE
  // PROPÓSITO, o domínio do leiloeiro — a página de lote do agregador responde "Leilão não
  // encontrado" para muitos lotes (ver `mapLoteLJUD_pp`). Só que aí esta rotina navegava para
  // a HOME e colhia o que existe em toda home: aviso de cookies, termos, institucional. Não é
  // documento deste lote; não é documento de lote nenhum. Página sem caminho não tem o que
  // vasculhar, e vasculhar mesmo assim custou 1.826 arquivos guardados à toa.
  const paginaLoteEhRaiz = (() => {
    if (!paginaLote) return false;
    try { const u = new URL(paginaLote); return (u.pathname === '/' || u.pathname === '') && !u.search; }
    catch { return false; }
  })();
  if (paginaLoteEhRaiz) console.log(`    ↷ ${item.imovel_id}: url_lote é a raiz do site (${paginaLote}) — nada a vasculhar`);
  if (paginaLote && !paginaLoteEhRaiz) {
    try {
      await page.goto(paginaLote, { waitUntil: 'networkidle2', timeout: 45000 });
      // Anti-bot (Cloudflare "just a moment"): espera o desafio JS resolver e o
      // conteúdo real carregar, senão varremos a página de bloqueio (0 documentos).
      await page.waitForFunction(() => {
        const t = document.body?.innerText || '';
        if (/just a moment|um momento|verificando|attention required|checking your browser/i.test(t)) return false;
        return document.querySelectorAll('a[href]').length > 5;
      }, { timeout: 12000 }).catch(() => {});
      // O desafio anti-bot resolveu ou a página segue bloqueada? Se sim, o CAMINHO 3
      // (Bright Data) assume — o navegador direto não vence Cloudflare/403 (ex.: PECINI).
      try {
        bloqueado = await page.evaluate(() => {
          const t = document.body?.innerText || '';
          return /just a moment|um momento|verificando|attention required|checking your browser|acesso negado|forbidden/i.test(t)
            || document.querySelectorAll('a[href]').length <= 5;
        });
      } catch { bloqueado = true; }
      await new Promise(r => setTimeout(r, 1500));
      // CONTRAMEDIDA (docs atrás de aba/acordeão): muitos leiloeiros — SUPERBID em
      // especial — escondem edital/matrícula/anexos numa aba ("Documentos", "Edital
      // e Regulamento", "Habilitação") ou num acordeão que só renderiza os links ao
      // clicar. Aqui expandimos esses gatilhos (botões/abas/summary — NUNCA <a> que
      // navega para outra página) e rolamos a página para disparar carregamento lazy.
      try {
        await page.evaluate(async () => {
          // Só gatilhos claramente ligados a DOCUMENTOS DO LOTE. NÃO clicamos em
          // nav/menu/footer (levava a PDFs corporativos — "Transparência Salarial",
          // "Quem somos" — que não são do imóvel). Sem .nav-link / a[href=#].
          const rx = /documento|edital|anexo|regulamento|matr[ií]cula|habilita[çc]/i;
          const sleep = (ms) => new Promise(r => setTimeout(r, ms));
          const cliqueis = Array.from(document.querySelectorAll(
            'button, summary, [role="tab"], [aria-controls], .accordion-header, [data-toggle="collapse"]'
          ));
          let cliques = 0;
          for (const el of cliqueis) {
            if (cliques >= 8) break;
            // Ignora gatilhos dentro de nav/header/footer.
            if (el.closest('nav,header,footer,[role="navigation"]')) continue;
            const txt = (el.getAttribute('aria-label') || el.textContent || '').trim();
            if (!rx.test(txt) || txt.length > 48) continue;
            try { el.click(); cliques++; await sleep(400); } catch { /* */ }
          }
          // rola até o fim para carregar seções lazy
          for (let y = 0; y < 4; y++) { window.scrollTo(0, document.body.scrollHeight * (y + 1) / 4); await sleep(300); }
        });
        await new Promise(r => setTimeout(r, 1200));
      } catch { /* segue */ }
    } catch { bloqueado = true; /* goto falhou (timeout/403) → tenta o CAMINHO 3 */ }
  }

  // 2) Links de PDF/documento na página renderizada (rótulo OU extensão).
  //    Além do texto do <a>, colhemos o CONTEXTO em volta (aria-label, title, e o
  //    texto do bloco pai / cabeçalho anterior). CONTRAMEDIDA para leiloeiros que
  //    servem edital/matrícula por URL OPACA (hash) com o texto do link = nome do
  //    arquivo (ex.: SUPERBID): o rótulo "Edital"/"Matrícula" costuma estar na
  //    seção/linha em volta, não no href — assim classificamos certo mesmo assim.
  let linksPdf = [];
  try {
    linksPdf = await page.evaluate(() => Array.from(document.querySelectorAll('a[href]'))
      .map(a => {
        // Sobe até ~3 níveis pegando texto curto do contêiner (rótulo da seção).
        let ctx = '';
        let el = a;
        for (let i = 0; i < 3 && el; i++) {
          el = el.parentElement;
          const t = (el?.getAttribute?.('aria-label') || el?.textContent || '').trim();
          if (t && t.length < 140) ctx += ' ' + t;
        }
        const head = a.closest('section,li,tr,div')?.querySelector?.('h1,h2,h3,h4,strong,th,legend,label');
        return {
          href: a.href,
          txt: (a.textContent || '').trim().slice(0, 80),
          ctx: (`${a.getAttribute('aria-label') || ''} ${a.getAttribute('title') || ''} ${head?.textContent || ''} ${ctx}`).trim().slice(0, 160),
          // Link dentro de nav/header/footer → institucional (não é doc do lote).
          nav: !!a.closest('nav,header,footer,[role="navigation"],[class*="footer"],[class*="menu"]'),
        };
      })
      .filter(x => !x.nav && (/\.(pdf|docx?)(\?|#|$)/i.test(x.href) || /edital|matr[ií]cula|laudo|documento|anexo|processo|arquivo|download/i.test(x.txt + ' ' + x.ctx + ' ' + x.href))));
  } catch { /* sem links */ }

  // DIAGNÓSTICO p/ calibrar leiloeiros anti-bot (aparece nos logs do GitHub Actions).
  try {
    const diag = await page.evaluate(() => ({ title: document.title.slice(0, 70), len: (document.body?.innerText || '').length }));
    console.log(`[docs] ${item.imovel_id} ${im.fonte || ''}: title="${diag.title}" bodyLen=${diag.len} candidatos=${linksPdf.length} rede=${pdfsRede.length}${linksPdf.length ? ' :: ' + linksPdf.slice(0, 6).map(l => `${l.txt}->${l.href}`).join(' | ').slice(0, 500) : ''}`);
  } catch { /* */ }

  // Guarda os PDFs que já vieram pela rede.
  for (const p of pdfsRede) { try { await salvar(p.buf, p.url, ''); } catch { /* */ } }
  // Baixa os candidatos: .pdf direto OU link ROTULADO como documento (mesmo sem a
  // extensão .pdf — muitos leiloeiros servem o edital/matrícula por uma rota).
  // baixarPdf só salva se a resposta for REALMENTE application/pdf (filtra HTML/rotas).
  for (const l of linksPdf) {
    if (capturados.length >= 8) break; // teto de segurança (não só 4 tipos — vários 'outro')
    const alvo = l.txt + ' ' + (l.ctx || '') + ' ' + l.href;
    const ehPdfHref = /\.(pdf|docx?)(\?|#|$)/i.test(l.href);
    const ehDocTxt = /edital|matr[ií]cula|laudo|documento|anexo|processo|arquivo|download/i.test(alvo);
    // Ignora documentos GENÉRICOS/INSTITUCIONAIS do site (não são do lote): modelo
    // de proposta, "como comprar", termos, cadastro, e material CORPORATIVO do
    // leiloeiro (relatório de transparência, igualdade salarial, quem somos,
    // imprensa, investidores, carreira) — evita salvar lixo como "edital"/"outro".
    // O ruído CORPORATIVO vem da régua canônica (`api/_doc-scan.js`), não de uma cópia local:
    // esta linha tinha a própria lista e faltava nela a palavra "cookie" — foi assim que o
    // "Aviso de Cookies" do site do leiloeiro virou DOCUMENTO DO LOTE em 1.122 imóveis. O
    // resto do padrão continua aqui porque é específico da CAPTURA (material de apoio à
    // compra: não é ruído corporativo, mas também não é documento deste lote).
    const ehGenerico = ehDocInstitucional(alvo)
      || /modelo|proposta|como.?comprar|cadastr|manual|passo.?a.?passo|imprensa|investidor|carreira|institucional/i.test(alvo);
    if ((!ehPdfHref && !ehDocTxt) || ehGenerico) continue;
    const buf = await baixarPdf(page, l.href, paginaLote);
    // Passa o CONTEXTO (rótulo da seção) além do texto do link para classificar
    // certo mesmo quando a URL é opaca (hash sem "edital"/"matric").
    if (buf) { try { await salvar(buf, l.href, limparNome(`${l.txt} ${l.ctx || ''}`)); } catch { /* */ } }
  }
  // Também os anexos que o scrape já registrou como URL (retenta pela SESSÃO da
  // página os que o fetch direto do CAMINHO 1 não pegou — ex.: PDF só servido com cookie).
  for (const a of (Array.isArray(im.anexos) ? im.anexos : [])) {
    if (capturados.length >= 8) break;
    if (!ehUrl(a?.url) || urlsSalvas.has(a.url)) continue;
    const buf = await baixarPdf(page, a.url, paginaLote);
    if (buf) { try { await salvar(buf, a.url, limparNome(a.nome || '')); } catch { /* */ } }
  }

  await page.close();

  // ─── CAMINHO 3 — Bright Data Web Unlocker (só quando o navegador foi BLOQUEADO) ───
  // Escala ao proxy pago APENAS se o caminho barato foi barrado E ainda não temos
  // documento — desbloqueia fontes como o PECINI (Cloudflare 403). Baixa o HTML do
  // lote, extrai os links de documento e busca cada PDF (direto → e, se o host também
  // barrar, via Bright Data). Respeita o teto semanal de custo (proposito 'docs').
  // Com o PDF já CONHECIDO (anexos lidos pelo coletor), vai direto nele: 1 request por documento em vez de
  // gastar um com a página bloqueada para redescobrir o mesmo link (05/11: GF/Destak/Silva — Cloudflare no runner).
  // Sem exigir `!capturados.length` (22/11): o lote que chega aqui pelo `arquivar-docs-conhecidos`
  // costuma ter parte dos documentos num CDN aberto (já guardados, recapturados de graça no caminho 1)
  // e o resto no host barrado — com a exigência antiga, o recapturado bastava para o Bright Data nunca
  // ser tentado e o documento bloqueado nunca chegava. Continua limitado a 3 por lote e ao teto.
  if (bloqueado && bdLiberado()) {
    for (const c of conhecidos.filter((k) => /\.(pdf|docx?)(\?|#|$)/i.test(k.url) && !urlsSalvas.has(k.url)).slice(0, 3)) {
      if (capturados.length >= 8 || recusasOrcamentoBD.has(propositoBD)) break;
      const buf = await baixarPdfBD(c.url, paginaLote, propositoBD);
      if (buf) { try { await salvar(buf, c.url, limparNome(c.nome)); } catch { /* */ } }
    }
  }
  if (!capturados.length && bloqueado && paginaLote && bdLiberado() && !recusasOrcamentoBD.has(propositoBD)) {
    let resp = null;
    try {
      resp = await buscarViaBrightData(paginaLote, { proposito: propositoBD, timeoutMs: 45000, exigirOk: false });
    } catch (e) {
      if (!(e instanceof ErroBrightData)) throw e;
      if (e.semCota) recusasOrcamentoBD.set(propositoBD, e.motivo);
      console.log(`[docs] ${item.imovel_id} ${im.fonte || ''}: CAMINHO 3 recusado — ${e.message}`);
    }
    if (resp && resp.ok) {
      const html = await resp.text().catch(() => '');
      const cands = linksDocDeHtml(html, paginaLote);
      console.log(`[docs] ${item.imovel_id} ${im.fonte || ''}: CAMINHO 3 (Bright Data) — ${cands.length} candidato(s)`);
      for (const l of cands) {
        if (capturados.length >= 8) break;
        let buf = await baixarPdfDireto(l.href, paginaLote);
        if (!buf) buf = await baixarPdfBD(l.href, paginaLote, propositoBD);
        if (buf) { try { await salvar(buf, l.href, limparNome(l.txt)); } catch { /* */ } }
      }
    }
  }

  // BLOQUEADO não é "sem documento" (05/11): a página de desafio do Cloudflare ("Just a moment...") era varrida,
  // dava 0 links e o lote saía `sem_documento` — terminal. 327 lotes da plataforma Degrau e centenas de outros
  // (GF 116, Bolsa 54, Destak 46…) com edital/matrícula no anexo foram arquivados assim. Agora vira `bloqueado`,
  // que a fila retenta depois (documentos_fila_proxima), e o motivo diz se foi orçamento ou anti-bot.
  const recusaBD = recusasOrcamentoBD.get(propositoBD);
  if (!capturados.length && bloqueado) throw new Error(`bloqueado_antibot${recusaBD ? ` (Bright Data sem cota: ${propositoBD}/${recusaBD})` : RESIDENCIAL ? ' (residencial também bloqueado)' : adiarBDAgora ? ' (adiado para o IP residencial)' : brightDataDisponivel() ? '' : ' (Bright Data não configurado)'}`);
  if (!capturados.length) throw new Error('nenhum_documento_encontrado');
  return capturados;
}

async function main() {
  // Processa PENDENTES e re-tenta ERROS transitórios (até 4 tentativas) — assim uma
  // falha momentânea (fonte instável) não deixa o lote sem documentos para sempre.
  // A ORDEM DEIXA DE SER FIFO PURO (29/08). Eram 1.315 pendentes atendidos por ordem de
  // chegada, enquanto a leitura de documento — que existe para preencher data de quem não tem —
  // encontrava 137 de 160 candidatos SEM documento nenhum. As duas rotinas trabalhavam em
  // paralelo em vez de uma alimentar a outra.
  //
  // `documentos_fila_proxima` põe na frente o lote ATIVO e SEM DATA, que é o único em que o
  // documento destrava duas coisas de uma vez: a expiração automática (que é cega sem data) e
  // o gate de leilão encerrado (que sem data FALHA ABERTO e deixa o cliente gastar cota num
  // leilão que já aconteceu). Dentro de cada faixa a ordem continua sendo `criado_em`.
  const { data: fila, error: eFila } = await supabase.rpc(RESIDENCIAL ? 'documentos_fila_bloqueados' : 'documentos_fila_proxima', { p_limite: LOTE });
  // `error` checado: fila vazia e fila ilegível levam a ações opostas — uma é "nada a fazer",
  // a outra é "o worker rodou sem trabalhar e ninguém soube". Sair com código 1 faz o
  // `if: failure()` do workflow avisar.
  if (eFila) { console.error('Fila NÃO pôde ser lida:', eFila.message); process.exit(1); }
  if (!fila?.length) { console.log('Fila vazia.'); return; }
  // Quem já foi tentado DE CASA e continuou barrado pode usar o pago; o resto espera a máquina de casa.
  let residencialVivo = false;
  const jaTentadoEmCasa = new Set();
  if (!RESIDENCIAL) {
    const { data: viva, error: eViva } = await supabase.rpc('residencial_ativo', { p_horas: 12 });
    if (eViva) console.log(`residencial_ativo ilegível (${eViva.message}) — Bright Data segue liberado`);
    residencialVivo = viva === true;
    if (residencialVivo) {
      const { data: erros, error: eErr } = await supabase.from('documentos_fila').select('imovel_id, erro').in('imovel_id', fila.map((f) => f.imovel_id));
      if (eErr) console.log(`erros da fila ilegíveis (${eErr.message}) — trata todos como não tentados em casa`);
      for (const r of erros || []) if (/residencial também bloqueado/.test(r.erro || '')) jaTentadoEmCasa.add(r.imovel_id);
    }
    console.log(residencialVivo ? `Máquina de casa ativa: Bright Data adiado (exceto ${jaTentadoEmCasa.size} já barrado(s) também em casa).` : 'Nenhuma máquina de casa ativa nas últimas 12 h: Bright Data liberado.');
  } else console.log('MODO RESIDENCIAL: só lotes bloqueados, sem Bright Data.');
  const p1 = fila.filter(f => f.prioridade === 1).length;
  console.log(`Processando ${fila.length} imóvel(is) — ${p1} deles ativos SEM data (prioridade máxima)...`);

  const browser = await puppeteer.launch({ headless: 'new', args: argsNavegador(['--no-sandbox', '--disable-setuid-sandbox']),
    ...(process.env.PUPPETEER_EXECUTABLE_PATH ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH } : {}) });
  let ok = 0, erros = 0, semDoc = 0, bloq = 0;
  // Negative-cache: quando CHECAMOS o lote e a matrícula NÃO saiu (só edital, ou nada),
  // marca matricula_checada_em. Torna a lacuna CONHECIDA (não silenciosa) e faz o
  // enfileirador respeitar um cooldown de 30d em vez de re-capturar todo dia um lote
  // cuja matrícula não está na página pública. (ZUK/GRUPOLANCE não entram nesta fila —
  // são login-gated, resolvidos pelos pipelines próprios — então não há conflito.)
  const marcarChecadoSemMatricula = async (imovelId) => {
    try {
      await supabase.from('imoveis_leilao')
        .update({ matricula_checada_em: new Date().toISOString() })
        .eq('id', imovelId).is('link_matricula', null);
    } catch { /* best-effort */ }
  };
  let parouPorTempo = 0;
  for (const item of fila) {
    if (Date.now() - INICIO > MAX_MS) { parouPorTempo = fila.length - (ok + semDoc + bloq + erros); break; }
    const tentativaAtual = (item.tentativas || 0) + 1;
    adiarBDAgora = residencialVivo && !jaTentadoEmCasa.has(item.imovel_id);
    // processado_em marca a HORA em que o lote foi pego: é por ela que documentos_fila_proxima
    // devolve à fila o lote largado em 'processando' (rodada morta no meio).
    const { error: ePeg } = await supabase.from('documentos_fila').update({ status: 'processando', tentativas: tentativaAtual, processado_em: new Date().toISOString() }).eq('imovel_id', item.imovel_id).select('imovel_id');
    if (ePeg) console.log(`  ${item.imovel_id}: não marquei 'processando' (${ePeg.message})`);
    try {
      let relogio;
      const docs = await Promise.race([
        processar(browser, item),
        new Promise((_, rej) => { relogio = setTimeout(() => rej(new Error(`teto_por_lote: passou de ${TETO_LOTE_MS / 60000} min`)), TETO_LOTE_MS); }),
      ]).finally(() => clearTimeout(relogio));
      await supabase.from('documentos_fila').update({ status: 'ok', erro: null, processado_em: new Date().toISOString() }).eq('imovel_id', item.imovel_id);
      ok++; console.log(`✓ ${item.imovel_id}: ${docs.join(', ')}`);
      // Checado com sucesso, mas sem matrícula (pegou só edital/anexo) → negative-cache.
      if (!docs.includes('matricula')) await marcarChecadoSemMatricula(item.imovel_id);
    } catch (e) {
      // "OLHEI E NÃO TINHA" NÃO É FALHA (18/08). `nenhum_documento_encontrado` só é lançado
      // DEPOIS de a página ter carregado e sido varrida — o anti-bot já foi tratado e, quando
      // barra, o CAMINHO 3 (Bright Data) assume. Ou seja: é MEDIÇÃO, não erro.
      //
      // Arquivado como 'erro', ele era retentado 4 vezes para reaprender a mesma coisa e
      // inflava a contagem: 177 de 252 linhas da fila em 18/08 (70%), todas deste tipo, o que
      // afogava qualquer falha de verdade no meio. Agora vira estado TERMINAL 'sem_documento',
      // com o negative-cache aplicado de imediato, e sai da conta de erros.
      const semDocumento = /nenhum_documento_encontrado/.test(String(e.message));
      const bloqueadoAntibot = /^bloqueado_antibot/.test(String(e.message));
      if (bloqueadoAntibot) {
        // Não é medição nem erro de código: a fonte barrou (e o pago não pôde entrar). Volta à fila depois,
        // sem negative-cache e sem gastar tentativa — quem decide a hora é documentos_fila_proxima.
        const { error: eBloq } = await supabase.from('documentos_fila').update({
          status: 'bloqueado', tentativas: item.tentativas || 0, erro: String(e.message).slice(0, 300), processado_em: new Date().toISOString(),
        }).eq('imovel_id', item.imovel_id).select('imovel_id');
        if (eBloq) console.error(`  ${item.imovel_id}: não gravei 'bloqueado' (${eBloq.message})`);
        bloq++; console.log(`⛔ ${item.imovel_id}: ${e.message} — volta à fila depois`);
        continue;
      }
      await supabase.from('documentos_fila').update({
        status: semDocumento ? 'sem_documento' : 'erro',
        erro: String(e.message).slice(0, 300), processado_em: new Date().toISOString(),
      }).eq('imovel_id', item.imovel_id);
      if (semDocumento) {
        semDoc++; console.log(`· ${item.imovel_id}: sem documento na página (medido, não será retentado)`);
        await marcarChecadoSemMatricula(item.imovel_id);
      } else {
        erros++; console.log(`✗ ${item.imovel_id}: ${e.message}`);
        // Erro TERMINAL (esgotou as 4 tentativas) sem nunca achar a matrícula → negative-cache.
        if (tentativaAtual >= 4) await marcarChecadoSemMatricula(item.imovel_id);
      }
    }
    await new Promise(r => setTimeout(r, 800));
  }
  await browser.close().catch((e) => console.log(`browser.close: ${e.message}`));
  console.log(`Concluído: ${ok} ok, ${semDoc} sem documento (medido), ${bloq} bloqueado(s) pela fonte (voltam à fila), ${erros} erro(s) de verdade.${parouPorTempo ? ` Parou por tempo (${MAX_MS / 60000} min): ${parouPorTempo} lote(s) ficam para a próxima rodada.` : ''}`);
}

main().catch(e => { console.error(e); process.exit(1); });
