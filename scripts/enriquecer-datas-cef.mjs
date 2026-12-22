#!/usr/bin/env node
/**
 * Enriquecimento de DATAS da Caixa (CEF) — ROTA 2, no runner do GitHub (grátis).
 *
 * A data de licitação/leilão da Caixa é renderizada por JavaScript — um fetch cru
 * pega o HTML "vazio" (confirmado: 1000 páginas, 0 datas). Então visitamos cada
 * página NO NAVEGADOR (puppeteer) e lemos o texto RENDERIZADO — mesma técnica que
 * resolveu o ZUK (42 → 539). Venda direta é venda contínua (sem data) e é ignorada.
 *
 * Pool de páginas + deadline: processa um lote por execução (rotaciona por
 * enriquecido_em) para caber no timeout da Action; execuções seguintes cobrem o resto.
 *
 * Env: VITE_SUPABASE_URL, SUPABASE_SERVICE_KEY. Opcional: CEF_DATAS_LIMITE, CEF_DATAS_CONC.
 */
import puppeteer from 'puppeteer';
import { createClient } from '@supabase/supabase-js';
import { argsNavegador } from './lib/navegador-args.mjs';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
const LIMITE = parseInt(process.env.CEF_DATAS_LIMITE || '4000', 10);
const CONC = parseInt(process.env.CEF_DATAS_CONC || '2', 10); // gentil = sustenta mais antes do bloqueio da Caixa
const DEADLINE = Date.now() + 75 * 60 * 1000; // para antes do timeout de 90 min
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BROWSER_ARGS = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--window-size=1280,900'];

if (!SB || !KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }
const supabase = createClient(SB, KEY);

// A página da Caixa às vezes volta como erro de borda (504/CloudFront): um HTML
// minúsculo "Server Error / Status Code 504". networkidle2 "carrega" essa página
// sem falhar, mas ela NÃO tem data — se tratada como "sem data" e marcada como
// enriquecida, o imóvel nunca mais é tentado. Detectamos o erro para RE-tentar.
// Página de detalhe de imóvel que saiu da venda: a Caixa devolve a busca vazia, com o menu do site
// ("Buscar imóveis · Minhas disputas") e "Nenhum imóvel encontrado para o filtro selecionado" (conferido em 22/12).
function ehForaDoSiteCEF(txt) {
  return !!txt && /Nenhum im[óo]vel encontrado/i.test(txt) && /Minhas\s*disputas|Buscar\s*im[óo]veis/i.test(txt)
    && !/n[úu]mero do im[óo]vel/i.test(txt);
}

function paginaComErro(txt) {
  if (!txt || txt.length < 500) return true;
  if (/server error|status code\s*5\d\d|request id|erro inesperado|forbidden|access denied|indispon[íi]vel/i.test(txt)) return true;
  // A página válida de detalhe sempre traz "Número do imóvel".
  if (!/n[úu]mero do im[óo]vel/i.test(txt)) return true;
  return false;
}

// Extrai a data do TEXTO renderizado. A página de detalhe da Caixa traz a data
// INLINE, com rótulos específicos por modalidade (confirmado no diagnóstico):
//   Leilão SFI / extrajudicial → "Data do 1º Leilão - DD/MM/AAAA" (+ 2º Leilão)
//   Licitação Aberta          → "Data da Licitação Aberta - DD/MM/AAAA"
// Usamos a data mais próxima no futuro (para leilão único, o 1º leilão).
function extrairDataLeilao(txt) {
  if (!txt) return null;
  const ontem = Date.now() - 86400000;
  const limite = Date.now() + 400 * 86400000;
  const futuras = [];
  const push = (d, mo, y) => {
    const yy = y.length === 2 ? '20' + y : y;
    const t = Date.parse(`${yy}-${mo}-${d}`);
    if (!isNaN(t) && t >= ontem && t < limite) futuras.push(t);
  };
  // Rótulos específicos da Caixa (mais confiáveis).
  const alvos = /(?:data do 1[ºo°]?\s*leil[ãa]o|data do 2[ºo°]?\s*leil[ãa]o|data da licita[çc][ãa]o aberta|data do leil[ãa]o)\s*[-–:]?\s*(\d{2})\/(\d{2})\/(\d{2,4})/gi;
  let m;
  while ((m = alvos.exec(txt))) push(m[1], m[2], m[3]);
  // Fallback genérico (licitações/propostas com outros rótulos).
  if (!futuras.length) {
    const re = /(?:leil[ãa]o|pra[çc]a|encerra|licita[çc][ãa]o|proposta|recebimento|limite|abertura|data)[^0-9]{0,40}(\d{2})\/(\d{2})\/(\d{2,4})/gi;
    while ((m = re.exec(txt))) push(m[1], m[2], m[3]);
  }
  if (!futuras.length) return null;
  return new Date(Math.min(...futuras)).toISOString().slice(0, 10);
}

// Extrai as DUAS praças do leilão SFI/extrajudicial da Caixa (valor + data de cada).
// Ex.: "Valor mínimo de venda 1º Leilão: R$ 550.000,00" / "2º Leilão: R$ 330.000,00";
// "Data do 1º Leilão - 03/08/2026". Leilão único/licitação → 2ª praça vem null.
function extrairPracasCEF(txt) {
  const vazio = { data1: null, data2: null, valor1: null, valor2: null };
  if (!txt) return vazio;
  const brNum = (s) => { const n = Number(String(s).replace(/\./g, '').replace(',', '.')); return isFinite(n) && n > 0 ? n : null; };
  const dataDe = (rx) => { const m = rx.exec(txt); if (!m) return null; const yy = m[3].length === 2 ? '20' + m[3] : m[3]; const t = Date.parse(`${yy}-${m[2]}-${m[1]}`); return isNaN(t) ? null : new Date(t).toISOString().slice(0, 10); };
  const valorDe = (rx) => { const m = rx.exec(txt); return m ? brNum(m[1]) : null; };
  return {
    valor1: valorDe(/valor\s+m[íi]nimo\s+de\s+venda\s+1[ºo°]?\s*leil[ãa]o\s*[:\-–]?\s*R?\$?\s*([\d.]+,\d{2})/i),
    valor2: valorDe(/valor\s+m[íi]nimo\s+de\s+venda\s+2[ºo°]?\s*leil[ãa]o\s*[:\-–]?\s*R?\$?\s*([\d.]+,\d{2})/i),
    data1: dataDe(/data\s+do\s+1[ºo°]?\s*leil[ãa]o\s*[-–:]?\s*(\d{2})\/(\d{2})\/(\d{2,4})/i),
    data2: dataDe(/data\s+do\s+2[ºo°]?\s*leil[ãa]o\s*[-–:]?\s*(\d{2})\/(\d{2})\/(\d{2,4})/i),
  };
}

// Mesma exclusão usada dentro de extrairLinkEdital() (que roda NO NAVEGADOR, via
// page.evaluate, e por isso precisa da sua própria cópia — closures não atravessam
// esse limite). Esta cópia roda em Node, no worker(), para decidir se o link_edital
// ATUAL já é confiável antes de sobrescrever.
const ehMatriculaPdf = (u) => /\/editais\/matricula\//i.test(u || '') || /matr[íi]cula[^/]*\.pdf/i.test(u || '');

// Extrai a URL do "Baixar edital e anexos". O controle da Caixa NÃO é um <a href>
// simples (diagnóstico: âncoras com pdf/edital no href = []); vem via onclick (ex.:
// window.open('/editais/...pdf')) ou action de <form>. Esta função RODA NO NAVEGADOR
// (passada a page.evaluate) e inspeciona o DOM: onclick/href de botões e links com
// "edital"/"anexo", qualquer atributo que referencie /editais/ · .pdf · .asp?...edital,
// e o action de <form> próximo. Devolve a melhor URL absoluta (resolvida contra a
// origem) ou null, mais uma amostra do outerHTML do controle para diagnóstico.
function extrairLinkEdital() {
  try {
    const abs = (u) => { if (!u) return null; try { return new URL(u.trim(), location.href).href; } catch { return null; } };
    // parece link de edital/PDF de fato? EXCLUI matrícula (03/09, achado do bloco 4):
    // a Caixa às vezes rotula o botão de download com "edital"/"anexo" mesmo quando o
    // link é o PDF da MATRÍCULA (/editais/matricula/<UF>/<n>.pdf — a mesma URL que
    // scraper.js já calcula para link_matricula). Sem esta exclusão, este script gravava
    // o mesmo PDF em link_edital: o botão "Edital" abria a matrícula (190 lotes ativos em
    // 03/09). Mesmo padrão já usado em backfill-edital-cef.mjs (EXCLUI) e na função do
    // banco eh_edital_pdf() — só faltava aqui.
    const ehMatriculaPdf = (u) => /\/editais\/matricula\//i.test(u) || /matr[íi]cula[^/]*\.pdf/i.test(u);
    const bom = (u) => !!u && !ehMatriculaPdf(u) && /(\/editais?\/|\.pdf(\?|#|$)|edital[^/"']*\.(?:pdf|asp)|\.asp\?[^"'\s]*edital)/i.test(u);
    // extrai a 1ª URL de dentro de um trecho de JS (onclick), ex.: window.open('...').
    const urlDeJS = (s) => {
      if (!s) return null;
      const m = s.match(/(?:https?:\/\/[^'"\s)]+|\/[^'"\s)]+|[\w.\-/]+\.(?:pdf|asp)[^'"\s)]*)/i);
      return m ? m[0] : null;
    };
    let amostra = null;
    // 1) elementos explicitamente ligados a "edital"/"anexo".
    const ligados = Array.from(document.querySelectorAll('a,button,input,[onclick]')).filter((el) => {
      const t = [el.textContent, el.value, el.getAttribute('onclick'), el.getAttribute('href'),
        el.id, el.className, el.getAttribute('title')].join(' ');
      return /edital|anexo/i.test(t);
    });
    for (const el of ligados) {
      if (!amostra) amostra = (el.outerHTML || '').slice(0, 200);
      const cand = abs(el.getAttribute('href'))
        || abs(urlDeJS(el.getAttribute('onclick')))
        || abs(el.closest('form') && el.closest('form').getAttribute('action'));
      if (bom(cand)) return { url: cand, amostra };
    }
    // 2) varredura ampla: qualquer onclick/href/action na página que pareça edital.
    for (const el of Array.from(document.querySelectorAll('[onclick],[href],[action]'))) {
      const cand = abs(urlDeJS(el.getAttribute('onclick'))) || abs(el.getAttribute('href')) || abs(el.getAttribute('action'));
      if (bom(cand)) return { url: cand, amostra };
    }
    return { url: null, amostra };
  } catch { return { url: null, amostra: null }; }
}

// Ficha estruturada da Caixa, lida do MESMO texto renderizado da visita da data
// (custo zero). Tolerante: devolve só os campos que encontrar. Complementa a tela
// do imóvel com o que a Caixa mostra na página de detalhe e o CSV não traz:
// ocupação, áreas, matrícula, inscrição imobiliária, comarca, ofício, aceite de
// FGTS/consórcio/financiamento e responsabilidade das despesas (IPTU/condomínio).
function extrairFichaCEF(txt) {
  if (!txt) return null;
  const t = String(txt).replace(/\r/g, ' ').replace(/[ \t]{2,}/g, ' ');
  const f = {};
  const val = (rot, vre = '([^\\n]{1,90})') => {
    const m = t.match(new RegExp(rot + '\\s*[:\\-–]?\\s*\\n?\\s*' + vre, 'i'));
    return m ? m[1].trim().replace(/[.;,]\s*$/, '') : null;
  };
  const areaDe = (tipo) => {
    const m = t.match(new RegExp('([\\d.,]+)\\s+de\\s+[áa]rea\\s+' + tipo, 'i'));
    return m ? m[1].replace('.', ',') : null;
  };

  // Ocupação (o status da Caixa é falho, mas é uma referência).
  const oc = /im[óo]vel\s+ocupad|situa[çc][ãa]o[^\n]{0,20}ocupad/i.test(t) ? 'Ocupado'
           : /desocupad|im[óo]vel\s+(?:livre|vazio)|situa[çc][ãa]o[^\n]{0,20}desocupad/i.test(t) ? 'Desocupado' : null;
  if (oc) f.ocupacao = oc;

  // Áreas
  const aP = areaDe('privativa'), aT = areaDe('total'), aTer = areaDe('do\\s+terreno'), aC = areaDe('constru[íi]da');
  if (aP) f.area_privativa = aP;
  if (aT) f.area_total = aT;
  if (aTer) f.area_terreno = aTer;
  if (aC) f.area_construida = aC;

  // Referências registrárias
  const matr = val('matr[íi]cula(?:\\(s\\))?(?:\\s+n[º°o]?\\.?(?:\\(s\\))?)?', '([\\d./\\-\\s]{2,40})');
  if (matr && /\d/.test(matr)) f.matricula = matr.replace(/\s{2,}/g, ' ').trim();
  const insc = val('inscri[çc][ãa]o\\s+imobili[áa]ria', '([\\w./\\-]{2,40})');
  if (insc && /\d/.test(insc)) f.inscricao_imobiliaria = insc;
  const com = val('comarca', '([A-Za-zÀ-ú0-9 ./\\-]{2,60})');
  if (com) f.comarca = com;
  const ofc = val('of[íi]cio', '([\\wº°ª./\\- ]{1,30})');
  if (ofc && /\d/.test(ofc)) f.oficio = ofc.trim();

  // Formas de pagamento aceitas (lê o bloco perto do rótulo p/ não pegar "não").
  const iFp = t.search(/formas?\s+de\s+pagamento/i);
  const bloco = iFp >= 0 ? t.slice(iFp, iFp + 500) : t;
  const aceita = (re) => {
    if (!re.test(bloco)) return undefined;
    return !new RegExp('n[ãa]o[^.\\n]{0,25}' + re.source, 'i').test(bloco);
  };
  const fgts = aceita(/fgts/i);              if (fgts !== undefined) f.fgts = fgts;
  const cons = aceita(/cons[óo]rcio/i);      if (cons !== undefined) f.consorcio = cons;
  const finc = aceita(/financiament/i);      if (finc !== undefined) f.financiamento = finc;

  // Responsabilidade das despesas (quem paga IPTU/condomínio/tributos).
  if (/(condom[íi]nio|iptu|tributo|despesa)[^.\n]{0,60}(arrematante|comprador)\s+(?:paga|arca|responsáve)/i.test(t)
      || /(arrematante|comprador)\s+(?:paga|arca|responsáve)[^.\n]{0,50}(condom[íi]nio|iptu|tributo|despesa)/i.test(t)) {
    f.despesas_por_conta = 'Arrematante';
  }

  return Object.keys(f).length ? f : null;
}

async function novaPagina(browser) {
  const page = await browser.newPage();
  await page.setUserAgent(UA);
  try {
    await page.setRequestInterception(true);
    // A data/edital vêm SERVER-SIDE no HTML (confirmado: sem XHR). Então cortamos
    // TUDO que não é o documento: imagens/mídia/fontes/css e os scripts de
    // analytics/ads de terceiros (GA, GTM, DoubleClick, Clarity...). Página mínima
    // = muito mais rápida por imóvel = MAIS imóveis por run antes do bloqueio de IP.
    const BLOCK_HOST = /google-analytics|googletagmanager|doubleclick|googlesyndication|googleadservices|google\.com\/(ads|pagead)|clarity\.ms|facebook\.|connect\.facebook|hotjar|\/collect\b/i;
    page.on('request', req => {
      const t = req.resourceType();
      if (t === 'image' || t === 'media' || t === 'font' || t === 'stylesheet') return req.abort();
      if ((t === 'script' || t === 'xhr' || t === 'fetch' || t === 'other') && BLOCK_HOST.test(req.url())) return req.abort();
      req.continue();
    });
  } catch { /* segue sem interceptar */ }
  return page;
}

// O Supabase limita cada resposta a ~1000 linhas; paginamos com range() para
// juntar até LIMITE candidatos numa única execução (senão só cobria 1000/dia).
async function buscarCandidatos() {
  const PAG = 1000;
  const out = [];
  // DATA VENCIDA PRIMEIRO (16/11, #373): a Caixa bloqueia o IP do runner depois de ~3 min, então a ordem decide quem é
  // visitado. Lote à venda mostrando data passada é o defeito que o cliente vê — vai na frente da fila.
  {
    const corte = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    const { data, error } = await supabase.from('imoveis_leilao')
      .select('id, link_edital, url_lote, ficha_cef, valor_minimo, valor_avaliacao, valor_minimo_2')
      .eq('fonte', 'CEF').eq('ativo', true).lt('data_leilao', corte).is('data_leilao_2', null)
      .not('modalidade', 'ilike', '%venda%direta%').not('url_lote', 'is', null)
      .order('enriquecido_em', { ascending: true, nullsFirst: true }).limit(300);
    if (error) console.error('query de data vencida falhou (segue a fila normal):', error.message);
    else out.push(...(data || []));
  }
  const jaNaFila = new Set(out.map((c) => c.id));
  let off = 0;   // deslocamento da fila NORMAL (independe dos vencidos que já entraram na frente)
  while (out.length < LIMITE) {
    const { data, error } = await supabase.from('imoveis_leilao')
      .select('id, link_edital, url_lote, ficha_cef, valor_minimo, valor_avaliacao, valor_minimo_2')
      .eq('fonte', 'CEF').eq('ativo', true)
      // Precisa de enriquecimento se falta a DATA, o EDITAL REAL (PDF em /editais/),
      // a FICHA técnica OU a 2ª PRAÇA (valor_minimo_2). Uma única visita à página
      // captura tudo (data + 2ª praça + edital + ficha), sem custo extra.
      // + DATA VENCIDA (16/11, #373): venda online da Caixa fecha a rodada e reabre com data nova, o lote segue no CSV e
      // a tela mostrava a data VELHA (45 lotes, de 20/07 a 11/11). Lote com data já preenchida nunca voltava à fila.
      .or(`data_leilao.is.null,data_leilao.lt.${new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10)},link_edital.is.null,link_edital.not.ilike.*/editais/*,ficha_cef.is.null,valor_minimo_2.is.null`)
      .not('modalidade', 'ilike', '%venda%direta%')
      .not('url_lote', 'is', null)
      .order('enriquecido_em', { ascending: true, nullsFirst: true })
      .range(off, off + PAG - 1);
    if (error) { console.error('query erro:', error.message); break; }
    if (!data?.length) break;
    off += data.length;
    out.push(...data.filter((c) => !jaNaFila.has(c.id)));
    if (data.length < PAG) break;
  }
  return out.slice(0, LIMITE);
}

// #605 (09/12): data/edital pelo LOTE DO LEILOEIRO que conduz o leilão da Caixa e cita o número do
// imóvel (13 dígitos). Não depende do site da Caixa, então roda antes — e roda mesmo se a Caixa bloquear.
async function casarComLeiloeiro() {
  const { data, error } = await supabase.rpc('cef_casar_leiloeiro', { p_aplicar: true });
  if (error) { console.error('cef_casar_leiloeiro falhou:', error.message); return false; }
  console.log('Casamento com leiloeiro (número do imóvel Caixa):', JSON.stringify(data));
  return true;
}

async function main() {
  const casouOk = await casarComLeiloeiro();
  const cands = await buscarCandidatos();
  if (!cands?.length) { console.log('CEF: sem candidatos sem data.'); if (!casouOk) process.exitCode = 1; return; }
  console.log(`CEF sem data (não venda direta): ${cands.length} candidatos · conc ${CONC} · limite ${LIMITE}`);

  // 17/12 (#605): também roda no CELULAR (IP de casa, onde a Caixa entrega a página sem desafio) — lá precisa dos
  // ajustes do Chromium do Android e do executável do Termux. No GitHub nada muda.
  const browser = await puppeteer.launch({ headless: true, args: argsNavegador(BROWSER_ARGS),
    ...(process.env.PUPPETEER_EXECUTABLE_PATH ? { executablePath: process.env.PUPPETEER_EXECUTABLE_PATH } : {}) });
  let idx = 0, ok = 0, semData = 0, falha = 0, feitos = 0, foraDoSite = 0;
  // Disjuntor: a Caixa bloqueia o IP do runner depois de ~3 min de requisições
  // (todas as páginas passam a dar erro). Sem isso, o job fica ~70 min re-tentando
  // à toa. Abortamos após muitos erros seguidos e deixamos o resto p/ a próxima run.
  const CORTE_ERROS = 40;
  let errosSeguidos = 0, bloqueado = false;
  let amostrasEdital = 0; // loga o outerHTML do controle "edital" p/ os primeiros casos sem URL
  let fichasLog = 0;      // loga a ficha extraída dos primeiros imóveis (validar rótulos)

  // Carrega a página; o erro de borda da Caixa (504/CloudFront) é transitório,
  // então re-tenta poucas vezes com backoff curto (o bloqueio não passa in-run).
  async function carregar(page, url) {
    for (let tent = 0; tent < 2; tent++) {
      let txt = '';
      try {
        // 'domcontentloaded' (não 'networkidle2'): a data já está no HTML inicial
        // renderizado pelo servidor — não esperamos analytics/ads terminarem.
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
        txt = await page.evaluate(() => document.body?.innerText || '');
      } catch { txt = ''; }
      // 22/12 (#765): imóvel que a Caixa tirou do site responde a página de busca vazia — não é erro de borda e
      // não pode contar para o disjuntor (o lote relistado em massa tem metade fora do site).
      if (ehForaDoSiteCEF(txt)) return { txt, erro: false };
      if (!paginaComErro(txt)) return { txt, erro: false };
      await sleep(2000 * (tent + 1)); // 2s, 4s
    }
    return { txt: '', erro: true };
  }

  async function worker() {
    const page = await novaPagina(browser);
    while (idx < cands.length && Date.now() < DEADLINE && !bloqueado) {
      const im = cands[idx++];
      const url = im.url_lote || im.link_edital;
      const { txt, erro } = await carregar(page, url);
      if (erro) {
        // Erro persistente da Caixa: NÃO marca enriquecido_em, para voltar à
        // fila e ser re-tentado na próxima execução (não perde o imóvel).
        falha++;
        if (++errosSeguidos >= CORTE_ERROS) { bloqueado = true; break; }
      } else if (ehForaDoSiteCEF(txt)) {
        // 22/12 (#765): a Caixa tirou o imóvel do site. Antes o lote ficava no ar até sumir do CSV — e o CSV baixado
        // à mão pode ter dias. Desliga como sumiu_da_fonte; volta sozinho se reaparecer no CSV (reativar_imoveis_cef).
        errosSeguidos = 0;
        const { data: off, error: errOff } = await supabase.from('imoveis_leilao')
          .update({ ativo: false, suprimido_motivo: 'sumiu_da_fonte', enriquecido_em: new Date().toISOString() })
          .eq('id', im.id).select('id');
        if (errOff) console.error(`  ${im.id}: falha ao desligar imóvel fora do site da Caixa: ${errOff.message}`);
        else if (off?.length) foraDoSite++;
      } else {
        errosSeguidos = 0;
        const patch = { enriquecido_em: new Date().toISOString() };
        // 2ª PRAÇA (SFI/extrajudicial): captura valor + data da 1ª e 2ª praça na MESMA
        // visita. A 1ª praça continua em data_leilao/valor_minimo (do CSV); a 2ª (quase
        // sempre a oportunidade real, mais barata) vai para data_leilao_2/valor_minimo_2.
        const pr = extrairPracasCEF(txt);
        const d = pr.data1 || extrairDataLeilao(txt);
        if (d) { patch.data_leilao = d; ok++; } else semData++;
        if (pr.data2) patch.data_leilao_2 = pr.data2;
        // Só grava a 2ª praça se for MENOR que a avaliação e diferente da 1ª (senão é
        // leilão de praça única e não há 2ª praça real).
        if (pr.valor2 && pr.valor2 !== pr.valor1 && (!im.valor_avaliacao || pr.valor2 < Number(im.valor_avaliacao))) {
          patch.valor_minimo_2 = pr.valor2;
        }
        // Best-effort ADICIONAL: captura o link do edital/anexos. Só grava quando
        // acha algo confiável E o registro ainda não tem link_edital — nunca
        // sobrescreve um valor bom com null. Não interfere na data nem no disjuntor.
        try {
          const ed = await page.evaluate(extrairLinkEdital);
          // Grava o EDITAL REAL (PDF em /editais/EL....PDF, achado no onclick do botão
          // "Baixar edital e anexos") sobrescrevendo o placeholder (a página de
          // detalhe). Antes a condição era `!im.link_edital` — e como o CEF já vem
          // com link_edital = página de detalhe, NUNCA gravava o PDF (0/32k). Agora
          // sobrescreve quando o atual não é um edital real.
          // EXCLUI matrícula (03/09): um link_edital que hoje é o PDF da matrícula (achado
          // antigo desta mesma classe de bug) não conta como "edital real" — sem isto, este
          // registro nunca seria retentado por este script (retry acontece no
          // backfill-edital-cef.mjs, mas alinhar os dois evita a mesma régua com dois pesos).
          const jaTemEditalReal = /\/editais\//i.test(im.link_edital || '') && !ehMatriculaPdf(im.link_edital || '');
          if (ed?.url && !jaTemEditalReal) {
            patch.link_edital = ed.url;
          } else if (!ed?.url && !jaTemEditalReal && amostrasEdital < 5) {
            amostrasEdital++;
            const amostra = (ed?.amostra || '(nenhum controle "edital" no DOM)').replace(/\s+/g, ' ').slice(0, 200);
            console.log(`  [edital ${amostrasEdital}] sem URL confiável · controle: ${amostra}`);
          }
        } catch { /* extração de edital é opcional; ignora falhas */ }
        // Ficha técnica (mesma página): complementa a tela do imóvel. Só grava
        // quando encontra algo — nunca zera uma ficha boa com null.
        try {
          const ficha = extrairFichaCEF(txt);
          if (ficha) {
            patch.ficha_cef = ficha;
            if (fichasLog < 3) { fichasLog++; console.log(`  [ficha ${fichasLog}] ${JSON.stringify(ficha)}`); }
          }
        } catch { /* ficha é opcional; ignora falhas */ }
        await supabase.from('imoveis_leilao').update(patch).eq('id', im.id).then(() => {}, () => {});
      }
      feitos++;
      if (feitos % 100 === 0) console.log(`  ${feitos}/${cands.length} · datas ${ok} · sem-data ${semData} · falha(erro-caixa) ${falha}`);
      await sleep(500); // gentileza entre requisições
    }
    try { await page.close(); } catch {}
  }

  await Promise.all(Array.from({ length: CONC }, () => worker()));
  await browser.close();
  if (bloqueado) console.log(`ATENÇÃO: a Caixa bloqueou o runner após ${errosSeguidos} erros seguidos — abortado; o restante fica p/ a próxima execução.`);
  console.log(`FIM CEF datas: preenchidas ${ok} · sem-data-na-pagina ${semData} · fora-do-site ${foraDoSite} · falha ${falha} · processados ${feitos}`);
  // #605: até 09/12 o bloqueio total (antirrobô da Caixa desde 29/11) terminava VERDE, sem ler UMA página —
  // o freio entregue como sucesso (forma nº 5 do CLAUDE.md). Não lemos nada = falha visível, com o motivo.
  if (ok + semData + foraDoSite === 0 && falha > 0) {
    console.error(`🛑 Nenhuma página da Caixa lida (${falha} recusadas): o antirrobô bloqueou este runner. Data/edital seguem só pelo casamento com o leiloeiro${casouOk ? '' : ' — que TAMBÉM falhou'}.`);
    process.exitCode = 1;
  } else if (!casouOk) {
    process.exitCode = 1;
  }
}

main().catch(e => { console.error(e); process.exit(1); });
