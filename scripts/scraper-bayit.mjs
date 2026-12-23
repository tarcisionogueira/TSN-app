/**
 * Scraper Portal Bayit (portalbayit.com.br) — via Bright Data Web Unlocker.
 * ────────────────────────────────────────────────────────────────────────────
 * Recon (09/09, 3 rodadas — leiloeiro_conhecimento.fonte='BAYIT' tem o achado completo)
 * mostrou que a NAVEGAÇÃO do site (busca/AJAX com hash de rota) fica atrás de Cloudflare
 * e só monta a grade de lotes via JS (Ajax_Leiloes.js) — inútil pra fetch cru, mesmo via
 * Bright Data. Mas o site também publica um FEED XML completo em /sitemap.xml, no formato
 * Facebook/Google "Dynamic Ads for Real Estate" (<listings><listing>...), que dá a
 * enumeração INTEIRA sem precisar da navegação bloqueada — é essa a porta usada aqui.
 *
 * O feed NÃO tem matrícula/edital (schema de anúncio genérico, não de leilão). Pra isso,
 * visita a página do LOTE (campo <url> de cada <listing>, já pronta) via Bright Data e
 * usa o scanner compartilhado `vasculharDocumentos` (api/_doc-scan.js) — o mesmo que
 * `enriquecer-lote.js` usa sob demanda.
 *
 * FILTRO DE CATEGORIA (o feed mistura imóvel com outros bens — um veículo apareceu no
 * recon com property_type=other, igual a itens que SÃO imóvel). O sinal mais confiável
 * não é property_type (não discrimina), é a própria URL do lote: todo imóvel real visto
 * no recon tem a forma /lote/<cidade>-<uf>/<id>/ com UF brasileira válida; o veículo tinha
 * /lote/ford/647/ — sem esse padrão. Filtra ANTES de gastar Bright Data na página de detalhe.
 *
 * PLANO REGISTRADO (09/09, pedido do dono): esta 1ª versão é 100% Bright Data (pago). Para
 * amanhã: testar se o runner RESIDENCIAL (Chromium em IP de casa, grátis — mesmo padrão de
 * GESTAO_HEADLESS em scraper-gestao.mjs/fetch-residencial.mjs) também passa do Cloudflare
 * aqui. Se passar, migra pra lá e este arquivo para de gastar cota paga.
 *
 * FOTO — ACHADO AO VIVO (09/09): teste de hotlink puro (sem Bright Data, sem Referer —
 * exatamente o que o <img> do nosso front faz) devolveu HTTP 403. O Cloudflare do Bayit
 * bloqueia o CDN de imagem, não só a navegação — o link cru do feed NÃO carrega pro
 * visitante. Decisão (dono: "resolva da forma mais eficiente e segura"): re-hospeda só a
 * CAPA (link_foto — é a única foto que qualquer tela hoje exibe) no bucket `imoveis-fotos`,
 * mesmo padrão já usado pra CEF (garantirFotoCapa). A GALERIA completa (`fotos`) continua
 * como link externo, sem re-hospedar — não existe UI de galeria ainda pra exibi-la, então
 * pagar Bright Data por foto que ninguém vê é gasto especulativo; a lista fica pronta pra
 * quando a galeria for construída (reusa garantirFotoCapa nela também).
 *
 * SEGURANÇA DE CUSTO: proposito 'bayit' tem sub-cota própria em brightdata_reserva (teto
 * 350/semana, subiu de 100→200→280→350 ao longo do backfill de 09/09 — dimensionar
 * ~160 requests pra uma 1ª carga completa com foto; bem menos depois, ver abaixo). Não
 * compete pelo orçamento geral compartilhado com CALIL/VEGAS/GESTAO.
 *   - MANUTENÇÃO INCREMENTAL: quem já tem `anexos` gravado (fonte_id em imoveis_leilao)
 *     NUNCA reentra no loop de enriquecimento nem no upsert — nem reprocessa (custaria
 *     Bright Data à toa) nem sobrescreve (upsert substitui a linha inteira; reprocessar
 *     um lote já bom e ser cortado pelo ENRICH_CAP no meio arriscaria gravar anexos=null
 *     por cima do que já estava certo). Rodadas depois da 1ª carga só pagam pelos lotes
 *     NOVOS no feed ou pelos que ficaram sem doc por falta de orçamento numa rodada
 *     anterior (ver Parte 20 do HANDOFF — 38/78 ficaram assim no backfill de 09/09).
 *   - BAYIT_ENRICH_CAP (default 200): teto de páginas de detalhe visitadas/execução,
 *     dentro do que sobrou depois do filtro de manutenção incremental acima.
 *   - garantirFotoCapa() checa o bucket ANTES de gastar Bright Data — listing já
 *     re-hospedado (mesmo fonte_id) não paga de novo em rodadas futuras.
 *   - BAYIT_DRYRUN (default '1'): NÃO grava — parseia e loga o que inseriria (não
 *     re-hospeda foto em dry-run, mesmo motivo de não gastar cota à toa do scraper-gestao.mjs).
 *
 * Env: BRIGHTDATA_API_TOKEN, BRIGHTDATA_ZONE, VITE_SUPABASE_URL, SUPABASE_SERVICE_KEY.
 */
import { pracasDoFeed } from './lib/bayit-pracas.mjs';
import './lib/env-runner.mjs';
import { createClient } from '@supabase/supabase-js';
import { buscarViaBrightData, ErroBrightData } from '../api/_brightdata.js';
import { vasculharDocumentos } from '../api/_doc-scan.js';
import { decodificarEntidades, extrairAreaM2 } from '../api/_texto-imovel.js';
import { checarQualidade } from './lib/scraper-core.mjs';
import { sintetizarDescricao } from './lib/dom-parse-util.mjs';
import { registrarConhecimento, qualidadeColeta } from './lib/conhecimento.mjs';
// Monitor de fontes: sem esta linha a fonte fica INVISÍVEL ao bug bounty (ver _saude-fonte.mjs).
import { registrarSaude, metricasColeta } from './_saude-fonte.mjs';

const BASE = 'https://www.portalbayit.com.br';
const DRYRUN = process.env.BAYIT_DRYRUN !== '0';
const ENRICH_CAP = Number(process.env.BAYIT_ENRICH_CAP || 200);
const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
const BUCKET_FOTOS = 'imoveis-fotos';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!SB_URL || !SB_KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(1); }
const supabase = createClient(SB_URL, SB_KEY);

const UFS_BR = new Set(['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG',
  'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO']);

// O freio de custo agiu em ALGUM fetch desta execução? Mesmo padrão de scraper-gestao.mjs —
// separa "a fonte mudou" de "eu não fui olhar" na hora de gravar fonte_saude.
let semCotaVisto = false;

// MODO DIRETO (16/11): o site bloqueia só IP de DATACENTER — o /sitemap.xml respondeu 200 com 198 KB de um IP
// residencial e 400 pelo pg_net do banco no mesmo minuto. No runner residencial (`BAYIT_NO_BD=1`) a busca é fetch
// puro, grátis; o workflow da CI segue pelo Bright Data como rede de segurança semanal. Sem fallback pago aqui:
// quem pediu o modo grátis não pode gastar cota sem saber.
const DIRETO = process.env.BAYIT_NO_BD === '1';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
async function direto(url, timeoutMs) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) { console.error(`  [direto] ${url}: HTTP ${r.status}`); return null; }
    return r;
  } catch (e) { console.error(`  [direto] ${url}: ${e?.message || e}`); return null; }
}

async function bd(url, { timeoutMs = 45000 } = {}) {
  if (DIRETO) { const r = await direto(url, timeoutMs); return r ? await r.text() : null; }
  try {
    const r = await buscarViaBrightData(url, { proposito: 'bayit', timeoutMs, exigirOk: false });
    if (!r || !r.ok) return null;
    return await r.text();
  } catch (e) {
    if (!(e instanceof ErroBrightData)) throw e; // erro de verdade não vira "página vazia"
    if (e.semCota) semCotaVisto = true;
    console.error(`  [bd] ${url}: ${e.message}`);
    return null;
  }
}

// Binário (foto) — mesmo caminho pago do bd(), mas sem forçar .text() (corromperia o JPEG).
async function bdBinario(url, { timeoutMs = 45000 } = {}) {
  if (DIRETO) {
    const r = await direto(url, timeoutMs);
    return r ? { buffer: Buffer.from(await r.arrayBuffer()), contentType: r.headers.get('content-type') || null } : null;
  }
  try {
    const r = await buscarViaBrightData(url, { proposito: 'bayit', timeoutMs, exigirOk: false });
    if (!r || !r.ok) return null;
    return { buffer: Buffer.from(await r.arrayBuffer()), contentType: r.headers.get('content-type') || null };
  } catch (e) {
    if (!(e instanceof ErroBrightData)) throw e;
    if (e.semCota) semCotaVisto = true;
    console.error(`  [bd-foto] ${url}: ${e.message}`);
    return null;
  }
}

function campo(bloco, tag) {
  const m = bloco.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? decodificarEntidades(m[1]).trim() || null : null;
}
function componente(bloco, nome) {
  const m = bloco.match(new RegExp(`<component\\s+name=["']${nome}["'][^>]*>([\\s\\S]*?)<\\/component>`, 'i'));
  return m ? decodificarEntidades(m[1]).trim() || null : null;
}
// "326542,97 BRL" → 326542.97 (pt-BR: ponto de milhar, vírgula decimal).
function precoTexto(s) {
  if (!s) return 0;
  const n = String(s).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.');
  return parseFloat(n) || 0;
}
// "rate" do feed vem como INTEIRO em centavos, sem separador: "32654297 BRL" = R$ 326.542,97.
function rateTexto(s) {
  if (!s) return 0;
  const n = parseInt(String(s).replace(/[^\d]/g, ''), 10);
  return Number.isFinite(n) ? n / 100 : 0;
}

// FIM DAS PRAÇAS (14/10): o feed só traz o INÍCIO de cada praça (start_date). A página do lote mostra
// "Abertura dd/mm/aaaa - hh:mm / Fechamento dd/mm/aaaa - hh:mm" por praça; sem o fechamento, a praça
// única do lote 640 (aberta até 26/01/2027) foi dada por encerrada no dia da ABERTURA e apurada como
// "sem lance". praca1_fim/praca2_fim são o prazo real que a limpeza e o gate de relatório leem.
function fimDasPracas(txt) {
  const fins = [...String(txt || '').matchAll(/\bFechamento\s*:?\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s*-?\s*(\d{2}):(\d{2}))?/gi)]
    .map(f => `${f[3]}-${f[2]}-${f[1]}T${f[4] || '23'}:${f[5] || '59'}:00-03:00`);
  if (!fins.length) return {};
  return fins.length > 1 ? { praca1_fim: fins[0], praca2_fim: fins[fins.length - 1] } : { praca1_fim: fins[0] };
}

function parseFeed(xml) {
  const blocos = xml.match(/<listing>[\s\S]*?<\/listing>/gi) || [];
  return blocos.map((bloco) => {
    const pracas = [...bloco.matchAll(/<available_dates_price_config>([\s\S]*?)<\/available_dates_price_config>/gi)]
      .map((m) => ({ startDate: campo(m[1], 'start_date'), endDate: campo(m[1], 'end_date'), rate: rateTexto(campo(m[1], 'rate')) }));
    const fotos = [...bloco.matchAll(/<image>\s*<url>([\s\S]*?)<\/url>\s*<\/image>/gi)]
      .map((m) => decodificarEntidades(m[1]).trim()).filter(Boolean);
    // <image><url>...</url></image> (foto) usa a MESMA tag <url> do lote — sem remover os
    // blocos de imagem antes, campo(bloco,'url') pega a 1ª ocorrência (a foto), não a
    // página do lote. Achado ao vivo: 84/84 listings zerados no filtro de categoria porque
    // "url" nunca batia com /lote/<cidade>-<uf>/<id>/ — era sempre um link de .jpg.
    const blocoSemFotos = bloco.replace(/<image>[\s\S]*?<\/image>/gi, '');
    return {
      id: campo(bloco, 'home_listing_id'),
      nome: campo(bloco, 'name'),
      availability: campo(bloco, 'availability'),
      addr1: componente(bloco, 'addr1'),
      cep: componente(bloco, 'postal_code'),
      lat: campo(bloco, 'latitude'),
      lon: campo(bloco, 'longitude'),
      bairro: campo(bloco, 'neighborhood'),
      price: precoTexto(campo(bloco, 'price')),
      url: campo(blocoSemFotos, 'url'),
      fotos,
      pracas,
    };
  });
}

// Ver cabeçalho do arquivo: é o filtro real de "isto é imóvel?" — mais confiável que
// property_type (que não discrimina veículo de imóvel no feed do Bayit).
function slugCidadeUf(url) {
  const m = String(url || '').match(/\/lote\/([a-z0-9]+(?:-[a-z0-9]+)*)-([a-z]{2})\/\d+\/?$/i);
  if (!m) return null;
  const uf = m[2].toUpperCase();
  if (!UFS_BR.has(uf)) return null;
  const cidade = m[1].split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return { cidade, uf };
}

// ACHADO AO VIVO (09/09, dono: imóvel do Alphaville/Tamboré "não vem" na busca): o lote
// EXISTE no acervo (ativo, com anexos, valor batendo com o site) — o problema é geográfico,
// não de coleta. Bayit usa bairro/distrito informal na URL quando o lote fica numa região
// conhecida ("alphaville-sp"), não o MUNICÍPIO legal — e Alphaville não é cidade própria,
// é distrito que atravessa Santana de Parnaíba E Barueri. `cidade='Alphaville'` não bate com
// nenhum município real: a busca do site filtra cidade_norm por igualdade exata contra uma
// lista de municípios de verdade (src/data/cidades.js), então nenhuma busca por "Santana de
// Parnaíba" (nem por "Alphaville", que nem está na lista) jamais encontra este lote — ele fica
// permanentemente invisível, mesmo ativo e correto no banco.
// O feed traz o endereço completo (`addr1`) com o MUNICÍPIO real por extenso — só não é usado
// pra cidade/UF hoje. Extrai daqui como fonte preferencial (mais confiável que o slug de
// marketing da URL); cai pro slug só quando o endereço não bate no formato esperado
// ("..., <Cidade> - <UF>, <CEP>") — nunca pior que o comportamento atual, só corrige o caso
// em que o slug mente.
function cidadeUfDoEndereco(addr1) {
  const m = String(addr1 || '').match(/,\s*([A-ZÀ-Ý][A-Za-zà-ÿÀ-Ý0-9.'\-\s]+?)\s*-\s*([A-Z]{2})\s*,\s*\d{5}/);
  if (!m) return null;
  const uf = m[2].toUpperCase();
  if (!UFS_BR.has(uf)) return null;
  return { cidade: m[1].trim(), uf };
}

function inferirTipo(txt = '') {
  const t = txt.toLowerCase();
  if (/apartament|apto|flat|kitnet|studio|unidade aut/.test(t)) return 'apartamento';
  if (/casa|sobrado|residenc|condom[íi]nio/.test(t)) return 'casa';
  if (/terreno|gleba|data de terra|v[áa]rzea|fazenda|s[íi]tio|ch[áa]cara|rural/.test(t)) return 'terreno';
  if (/comercial|loja|sala|gal[pã]|pr[ée]dio|escrit[óo]rio|barrac/.test(t)) return 'comercial';
  return 'outros';
}

function extensaoDaUrl(url) {
  const m = String(url || '').match(/\.(jpe?g|png|webp)(?:[?#]|$)/i);
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
}

// Re-hospeda a CAPA no bucket imoveis-fotos (mesmo padrão de scripts/foto-cef.mjs) — o
// hotlink cru devolve 403 (Cloudflare protege o CDN de imagem do Bayit, não só a
// navegação; confirmado ao vivo em 09/09). `existentes` é o Set de paths já no bucket
// (listado 1x no início do run, de graça) — listing já re-hospedado não paga Bright Data
// de novo. Falha em qualquer etapa cai pro link externo original (best-effort: nunca some
// a foto por causa de um erro de upload; só fica sujeita ao mesmo 403 de antes).
async function garantirFotoCapa(fotoUrl, fonteId, existentes) {
  if (!fotoUrl) return fotoUrl;
  const path = `bayit/${fonteId}.${extensaoDaUrl(fotoUrl)}`;
  if (existentes.has(path)) {
    return supabase.storage.from(BUCKET_FOTOS).getPublicUrl(path).data.publicUrl;
  }
  const baixado = await bdBinario(fotoUrl);
  if (!baixado || baixado.buffer.length < 500) return fotoUrl;
  const { error } = await supabase.storage.from(BUCKET_FOTOS).upload(path, baixado.buffer, {
    contentType: baixado.contentType || `image/${extensaoDaUrl(fotoUrl) === 'jpg' ? 'jpeg' : extensaoDaUrl(fotoUrl)}`,
    upsert: true,
  });
  if (error) { console.error(`  [foto] upload ${path} falhou: ${error.message}`); return fotoUrl; }
  existentes.add(path);
  return supabase.storage.from(BUCKET_FOTOS).getPublicUrl(path).data.publicUrl;
}

// O site monta alguns links de "Baixar Boleto/Depósito Comissão" com template TrimPath
// client-side (${rowLancamento.ID_Financeiro_Lancamento}, {if ...}{else}...{/if}) — como só
// buscamos o HTML cru (sem executar o JS que resolve o template), esses "documentos" são
// URL/rótulo LITERAIS do template, nunca resolvidos: um clique bateria em ".../$%7BrowLanc
// amento.ID_Financeiro_Lancamento%7D", 404 garantido. Achado ao vivo no 1º dry-run real —
// aparecia em TODOS os lotes testados.
//
// FILTRO MOVIDO PRA api/_doc-scan.js EM 09/09 (RE_TEMPLATE_NAO_RESOLVIDO, dentro de
// ehDocumento()). Nasceu aqui, local — e por ser local, só protegia a coleta semanal:
// api/enriquecer-lote.js chama o MESMO vasculharDocumentos() sob demanda (toda vez que um
// cliente abre a ficha do imóvel) sem passar por este filtro, então o simples ato de abrir
// o imóvel reintroduzia o lixo pela outra porta — achado ao vivo em bayit_640/bayit_627
// (o PATCH daquele endpoint só grava `enriquecido_em`, nunca `atualizado_em`, por isso a
// corrupção não aparecia no timestamp). Agora vasculharDocumentos() já devolve limpo pra
// QUALQUER chamador — nada a filtrar de novo aqui.
async function enriquecerDetalhe(urlLote, fotoAtual, nPracasComData = 0) {
  const html = await bd(urlLote);
  if (!html) return {};
  const docs = vasculharDocumentos(html, urlLote, fotoAtual);
  const txt = decodificarEntidades(
    html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  ).replace(/\s+/g, ' ');
  // Modalidade — ACHADO AO VIVO (09/09, dono flagrou em bayit_694): a página tem um menu de
  // NAVEGAÇÃO/FILTRO genérico ("Judiciais Extrajudiciais Venda Direta…", "Tipo de leilão…
  // Judicial Extrajudicial Particular Venda direta") que lista TODAS as modalidades como
  // OPÇÕES DE FILTRO — não a modalidade DESTE lote — e aparece em toda página do site,
  // contaminando qualquer busca de texto solto (inclusive a checagem de "judicial": o menu
  // usa "Judicial" no singular num dos blocos, então também cola nela). 77 dos 78 imóveis
  // BAYIT saíam "venda_direta" por causa disso, incluindo lotes com praça — a assinatura
  // estrutural de leilão formal, não venda direta (o feed já traz `pracas`, dado estruturado
  // e confiável, ao contrário do texto).
  //
  // CORREÇÃO (09/09, 2ª rodada — pedido literal do dono): "se há praças com datas, não há
  // venda direta. Venda direta eu compro na hora, bastando me cadastrar no leiloeiro ou
  // comitente vendedor" — ou seja, QUALQUER praça com data (não só 2+) já descarta venda
  // direta; não é caso ambíguo. A 1ª correção só cobria nPracas>=2 (o caso do print) e deixava
  // 35/60 lotes ativos ainda errados: praça ÚNICA com data caía no texto contaminado. Como o
  // texto está contaminado nos dois sentidos (judicial E venda direta vêm do mesmo menu), não
  // há sinal de texto confiável pra distinguir judicial/extrajudicial aqui — mantém o default
  // seguro 'extrajudicial' já usado no resto do repo pra leilão/praça genérico sem rótulo
  // exato do leiloeiro (ver api/_modalidade.js). Só cai pro texto quando não há NENHUMA praça
  // com data (aí sim pode ser venda direta de verdade, ou o texto ao menos não é o único sinal
  // disponível).
  // NÚMERO CNJ = JUDICIAL (14/10): os 38 BAYIT ativos saíam todos "extrajudicial" (o default acima),
  // inclusive o lote 640, um Cumprimento de Sentença da 1ª Vara Cível de Santana de Parnaíba — o
  // documental o tratou como extrajudicial. Processo no padrão CNJ não aparece no menu genérico
  // que contamina o texto: é sinal do PRÓPRIO lote.
  const cnj = (txt.match(/\b\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}\b/) || [])[0] || null;
  const modalidade = cnj ? 'judicial'
    : nPracasComData >= 1 ? 'extrajudicial'
    : /venda\s*direta/i.test(txt) ? 'venda_direta'
    : /(?<!extra)judicial/i.test(txt) ? 'judicial'
    : 'extrajudicial';
  const numeroMatricula = (txt.match(/matr[íi]cula[:\s]*n?[ºo°.]?\s*(\d[\d.\-\/]{2,})/i) || [])[1] || null;
  return {
    link_matricula: docs.matricula,
    link_edital: docs.edital,
    link_regras_venda: docs.regras,
    anexos: docs.anexos.length ? docs.anexos : null,
    link_foto: docs.foto || fotoAtual || null,
    modalidade,
    area_m2: extrairAreaM2(txt) || 0,
    numero_matricula: numeroMatricula,
    ...(cnj ? { numero_processo: cnj } : {}),
    ...fimDasPracas(txt),
  };
}

async function main() {
  console.log(`BAYIT ${DRYRUN ? '(DRY-RUN — não grava)' : '(GRAVANDO)'} · cap enriquecimento ${ENRICH_CAP}`);

  // Listagem do bucket é de graça (Storage, não Bright Data) — feita 1x aqui pra
  // garantirFotoCapa() não pagar de novo por capa já re-hospedada em rodada anterior.
  const fotosExistentes = new Set();
  if (!DRYRUN) {
    try {
      const { data, error } = await supabase.storage.from(BUCKET_FOTOS).list('bayit', { limit: 1000 });
      if (!error) for (const f of data || []) fotosExistentes.add(`bayit/${f.name}`);
    } catch { /* segue sem cache — pior caso é re-hospedar o que já existia */ }
  }

  // MANUTENÇÃO INCREMENTAL (09/09): quem JÁ tem anexos gravados não entra de novo no loop
  // de enriquecimento — nem no upsert. Duas razões, uma de custo e uma de correção:
  // (a) não paga Bright Data de novo por um lote que já foi buscado com sucesso;
  // (b) o upsert do Supabase SUBSTITUI a linha inteira — reprocessar um lote já bom e
  // upar de novo arriscaria sobrescrever anexos reais por null se ENRICH_CAP cortasse
  // antes dele (ordem do feed não é garantida estável). Excluir de saída é mais seguro
  // que confiar em reprocessar igual. Rodar sem essa lista (ex.: 1ª carga) processa tudo.
  //
  // SEM `if (!DRYRUN)` DE PROPÓSITO (09/09 — achado ao vivo): esta consulta é Supabase, não
  // Bright Data — de graça. Estava atrás do guard por analogia com fotosExistentes (que aí sim
  // custaria à toa), e o efeito colateral não era o de custo: em DRY-RUN o Set ficava vazio,
  // ENTÃO o loop de enriquecimento (esse sim, PAGO) reprocessava os 78 candidatos inteiros —
  // inclusive os já bons — só pra "prever". Um dry-run gastou a cota da semana inteira sem
  // gravar nada. Tirar o guard faz o PREVIEW mostrar (e o loop pagar) só o que é novo de
  // verdade, em dry-run ou não — o mesmo comportamento, sem custo escondido atrás do "não grava".
  // FORÇA REPROCESSAMENTO (09/09) — pontual: o fix de classificação de documento
  // (rotuloDoBloco) e o de modalidade (praças) corrigem a LEITURA, não os dados já gravados
  // com a leitura antiga (77/78 lotes com anexos "anexo" genérico e/ou modalidade errada). A
  // manutenção incremental existe pra NUNCA reprocessar quem já tem anexos — exatamente o que
  // impediria esses 77 de serem corrigidos. BAYIT_FORCAR_TODOS=1 desliga a exclusão só nesta
  // rodada; upsert substitui a linha inteira, então cada lote sai da rodada já com o dado
  // CERTO, sem passar por um estado intermediário "sem documento".
  const forcarTodos = process.env.BAYIT_FORCAR_TODOS === '1';
  const jaEnriquecidos = new Set();
  if (!forcarTodos) {
    const { data, error } = await supabase.from('imoveis_leilao')
      .select('fonte_id').eq('fonte', 'BAYIT').not('anexos', 'is', null);
    if (!error) for (const r of data || []) jaEnriquecidos.add(r.fonte_id);
    console.log(`${jaEnriquecidos.size} lote(s) já enriquecido(s) em rodada anterior — não reprocessa.`);
  } else {
    console.log('BAYIT_FORCAR_TODOS=1 — ignorando manutenção incremental, reprocessando TODOS os candidatos.');
  }

  const feedXml = await bd(`${BASE}/sitemap.xml`);
  if (!feedXml) {
    await registrarSaude(supabase, 'BAYIT', [], 'feed_xml', {
      ok: false, semCota: semCotaVisto,
      metricas: { n: 0, uf_pct: 0, valor_pct: 0, link_pct: 0, foto_pct: 0 },
      motivo: semCotaVisto ? 'SEM COTA Bright Data — feed não buscado' : 'feed /sitemap.xml não veio (rede/HTTP)',
    });
    console.error('feed não veio. Saindo com erro.');
    process.exitCode = 1;
    return;
  }

  const itens = parseFeed(feedXml);
  console.log(`Feed: ${itens.length} <listing> no total.`);

  // MODO BUSCA (09/09) — diagnóstico pontual: "por que o imóvel X não aparece / aparece
  // errado?" sem rodar o pipeline inteiro. BAYIT_BUSCAR=<termo> filtra por nome (contém,
  // case-insensitive) e imprime o item CRU do feed + se ele passaria no filtro de
  // categoria — reusa parseFeed/slugCidadeUf de verdade, não é grep de texto solto.
  if (process.env.BAYIT_BUSCAR) {
    const termo = process.env.BAYIT_BUSCAR.toLowerCase();
    const achados = itens.filter((it) => (it.nome || '').toLowerCase().includes(termo));
    console.log(`\n🔎 BUSCA "${process.env.BAYIT_BUSCAR}": ${achados.length} achado(s) no feed AO VIVO.`);
    for (const it of achados) {
      const su = slugCidadeUf(it.url);
      console.log(JSON.stringify({ ...it, passaFiltroCategoria: !!su, slugDetectado: su }, null, 2));
    }
    if (!achados.length) console.log('  (nenhum item do feed atual tem esse nome — não é filtro nosso: ou saiu do site, ou nunca existiu com esse nome)');
    return;
  }

  // MODO INSPECIONAR (09/09) — diagnóstico pontual: busca a página de detalhe FRESCA de UM
  // lote (não o pipeline inteiro) e mostra o que vasculharDocumentos() encontra. Foi assim
  // que se achou a causa raiz do bug de anexos incorretos (09/09): o filtro de template
  // TrimPath não-resolvido vivia só aqui no scraper — api/enriquecer-lote.js chama o mesmo
  // vasculharDocumentos() sob demanda, sem esse filtro, e reintroduzia o lixo toda vez que
  // um cliente abria a ficha. Filtro agora mora em api/_doc-scan.js (ehDocumento), protege
  // todo chamador — o que este modo mostra abaixo já sai limpo por construção.
  if (process.env.BAYIT_INSPECIONAR) {
    const alvo = process.env.BAYIT_INSPECIONAR.trim();
    const item = itens.find((it) => `bayit_${it.id}` === alvo || it.url === alvo);
    const urlLote = item?.url || alvo;
    console.log(`\n🔬 INSPECIONAR: "${alvo}" → item do feed ${item ? 'ENCONTRADO' : 'NÃO encontrado (tratando alvo como URL direta)'} → url_lote = ${urlLote}`);
    const html = await bd(urlLote);
    if (!html) { console.log('  (página não veio — ver erro do [bd] acima, provavelmente sem cota ou rede)'); return; }
    console.log(`  HTML recebido: ${html.length} chars.`);
    const docs = vasculharDocumentos(html, urlLote, item?.fotos?.[0] || null);
    console.log(`  anexos (${docs.anexos.length}):`);
    console.log(JSON.stringify(docs.anexos, null, 2));
    console.log(`  matricula=${docs.matricula} · edital=${docs.edital} · regras=${docs.regras} · laudo=${docs.laudo}`);

    // RAIO-X (09/09) — dono reportou modalidade errada (venda_direta com 2 praças) e
    // documento sem classificação (edital 2x, matrícula não veio). Mostra o CONTEXTO bruto
    // ao redor de cada sinal, pra ver o que o classificador está realmente lendo.
    console.log(`\n  --- RAIO-X ---`);
    console.log(`  pracas do feed (${item?.pracas?.length ?? '?'}):`, JSON.stringify(item?.pracas || []));
    const txtPlano = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    for (const m of txtPlano.matchAll(/venda\s*direta/gi)) {
      const i = m.index;
      console.log(`  "venda direta" em ${i}: …${txtPlano.slice(Math.max(0, i - 80), i + 80)}…`);
    }
    let nPraca = 0;
    for (const m of txtPlano.matchAll(/\d[ªa]?\s*pra[çc]a/gi)) {
      if (nPraca++ >= 4) break;
      const i = m.index;
      console.log(`  "praça" em ${i}: …${txtPlano.slice(Math.max(0, i - 60), i + 60)}…`);
    }
    for (const m of html.matchAll(/(?:previewlote|downloadlote)\/[\w/.-]+/gi)) {
      const i = m.index;
      const antes = html.slice(Math.max(0, i - 400), i).replace(/\s+/g, ' ');
      console.log(`  doc "${m[0]}" — 400 chars ANTES (bruto): …${antes.slice(-250)}…`);
    }
    return;
  }

  // DIAGNÓSTICO (09/09, pedido do dono): a foto é link externo direto — carrega no NAVEGADOR
  // do cliente, não passa pelo Bright Data. Cloudflare bloqueia a NAVEGAÇÃO do site (HTML);
  // não sabíamos se também bloqueia o CDN de imagem. fetch() PURO (sem Bright Data, sem
  // Referer do próprio Bayit) simula exatamente o que o <img> do nosso front faz.
  const fotoTeste = itens.find((it) => it.fotos?.[0])?.fotos?.[0];
  if (fotoTeste) {
    try {
      const r = await fetch(fotoTeste, { method: 'GET', signal: AbortSignal.timeout(15000) });
      console.log(`🖼️  Teste de hotlink (sem Bright Data, sem Referer) em ${fotoTeste}: `
        + `HTTP ${r.status} · content-type ${r.headers.get('content-type') || '?'}`);
    } catch (e) {
      console.log(`🖼️  Teste de hotlink falhou: ${String(e.message).slice(0, 120)}`);
    }
  }

  const todosCandidatos = itens.filter((it) => it.availability === 'for_sale' && !!slugCidadeUf(it.url));
  const candidatos = todosCandidatos.filter((it) => !jaEnriquecidos.has(`bayit_${it.id}`));
  console.log(`${todosCandidatos.length} candidato(s) a imóvel (for_sale + URL cidade-UF válida); `
    + `${itens.length - todosCandidatos.length} descartado(s) na enumeração (não-imóvel ou indisponível); `
    + `${candidatos.length} entram no loop (${todosCandidatos.length - candidatos.length} já enriquecido(s), pulado(s)).`);

  const rows = [];
  let enriquecidos = 0;
  for (const it of candidatos) {
    const su = slugCidadeUf(it.url);
    // Endereço (município legal) prevalece sobre o slug (bairro/distrito de marketing) quando
    // dá pra ler — ver comentário de cidadeUfDoEndereco(). su continua sendo o filtro de
    // categoria (já aplicado acima); aqui só decide QUAL cidade/uf gravar.
    const suEndereco = cidadeUfDoEndereco(it.addr1);
    const cidadeUf = suEndereco || su;
    const ratesPositivos = it.pracas.map((p) => p.rate).filter((v) => v > 0);
    const valorAval = it.price || (ratesPositivos.length ? Math.max(...ratesPositivos) : 0);
    const { valorMinimo, valorMinimo2, dataLeilao, dataLeilao2, praca1Fim, praca2Fim } = pracasDoFeed(it.pracas, valorAval);
    const temDesconto = valorAval > 0 && valorMinimo > 0 && valorMinimo <= valorAval;

    let row = {
      fonte: 'BAYIT',
      fonte_id: `bayit_${it.id}`,
      titulo: (it.nome || `Imóvel Portal Bayit ${it.id}`).slice(0, 180),
      tipo: inferirTipo(it.nome || ''),
      modalidade: 'extrajudicial', // default; enriquecerDetalhe() ajusta com o texto real do lote
      estado: cidadeUf.uf,
      cidade: cidadeUf.cidade,
      bairro: it.bairro || null,
      endereco: it.addr1 || null,
      valor_avaliacao: valorAval,
      valor_minimo: valorMinimo,
      area_m2: 0,
      descricao: null,
      numero_matricula: null,
      link_edital: null,
      link_matricula: null,
      anexos: null,
      url_lote: it.url,
      link_foto: it.fotos[0] || null,
      // Galeria completa (não só a capa) — fica como link externo (não re-hospedada; só a
      // capa é, ver garantirFotoCapa abaixo). Sem UI de galeria ainda pra exibir mais de 1
      // foto — re-hospedar a galeria inteira hoje seria gasto especulativo. Pedido do
      // dono, 09/09.
      fotos: it.fotos.length ? it.fotos : null,
      leiloeiro: 'Portal Bayit',
      data_leilao: dataLeilao,
      data_leilao_2: dataLeilao2,
      valor_minimo_2: valorMinimo2,
      praca1_fim: praca1Fim,
      praca2_fim: praca2Fim,
      forma_pagamento: 'a_vista',
      ativo: true,
      latitude: it.lat ? Number(it.lat) : null,
      longitude: it.lon ? Number(it.lon) : null,
      // cep é varchar(8) no banco (mesmo padrão dos outros coletores: só dígitos, sem
      // hífen) — o feed vem formatado "67110-470" (9 chars), que estourava a coluna e
      // derrubava o upsert inteiro (achado ao vivo: "value too long for type varchar(8)").
      cep: it.cep ? it.cep.replace(/\D/g, '').slice(0, 8) || null : null,
      viavel: temDesconto ? (1 - valorMinimo / valorAval) >= 0.3 : null,
      score_viabilidade: temDesconto ? Math.min(100, Math.round((1 - valorMinimo / valorAval) * 150)) : 30,
      desconto_percentual: temDesconto ? Math.round((1 - valorMinimo / valorAval) * 100) : null,
      atualizado_em: new Date().toISOString(),
    };

    if (enriquecidos < ENRICH_CAP) {
      enriquecidos++;
      const nPracasComData = it.pracas.filter((p) => p.startDate).length;
      const det = await enriquecerDetalhe(it.url, row.link_foto, nPracasComData);
      row = { ...row, ...Object.fromEntries(Object.entries(det).filter(([, v]) => v != null)) };
      await sleep(400);
    }
    // Re-hospeda a CAPA (não em DRY-RUN — ver cabeçalho do arquivo: não gasta Bright Data
    // com foto de uma linha que não vai nem ser gravada).
    if (!DRYRUN) row.link_foto = await garantirFotoCapa(row.link_foto, row.fonte_id, fotosExistentes);
    // DESCRIÇÃO (10/09): `descricao` nascia `null` e `enriquecerDetalhe()` nunca a preenchia —
    // medido em produção como 0% em todo o acervo BAYIT, mesmo com foto/doc em 100%. Mesmo
    // fallback seguro da família `dom` (área/cidade/UF/avaliação — nunca texto bruto, que já
    // provou vir contaminado por menu/filtro genérico nesta MESMA fonte, ver `modalidade`
    // acima): reexportado de dom-parse-util.mjs em vez de duplicado.
    row.descricao = row.descricao || sintetizarDescricao(row);
    rows.push(row);
  }

  const prontos = rows.filter((r) => !checarQualidade(r, { estrito: false }).descartar);
  console.log(`${rows.length} candidato(s) montado(s) · ${prontos.length} passam na qualidade · `
    + `${enriquecidos} página(s) de detalhe visitada(s).`);

  // Zero pronto não é "a fonte está vazia" — é coleta quebrada até prova em contrário
  // (mesmo princípio de todos os coletores do repo, ver scraper-gestao.mjs).
  // Feed cheio e nenhum imóvel NOVO é o dia comum, não coleta quebrada (23/12): saía aqui com total 0, o monitor acusava a
  // fonte zerada, e as praças dos 59 já conhecidos deixavam de ser renovadas logo abaixo.
  const jaConhecidosNoFeed = todosCandidatos.length - candidatos.length;
  if (!prontos.length && !jaConhecidosNoFeed) {
    await registrarSaude(supabase, 'BAYIT', [], 'feed_xml', {
      ok: false, semCota: semCotaVisto,
      metricas: { n: 0, uf_pct: 0, valor_pct: 0, link_pct: 0, foto_pct: 0 },
      motivo: semCotaVisto ? 'SEM COTA Bright Data — enriquecimento não tentado' : `nada pronto (${rows.length} candidatos brutos)`,
    });
    console.error('nada a gravar. Saindo com erro para não carimbar coleta que não coletou.');
    process.exitCode = 1;
    return;
  }

  if (DRYRUN) {
    console.log('DRY-RUN: não gravei. Amostra:');
    console.log(JSON.stringify(prontos.slice(0, 3), null, 2));
    console.log('\nPara gravar, rode com BAYIT_DRYRUN=0.');
    return;
  }

  const { error } = !prontos.length ? { error: null } : await supabase.from('imoveis_leilao').upsert(prontos, { onConflict: 'fonte_id', ignoreDuplicates: false });
  if (error) { console.error('erro ao gravar:', error.message); process.exit(1); }
  console.log(`✅ ${prontos.length} imóveis do Portal Bayit gravados/atualizados.`);

  // "VISTO HOJE" para quem foi PULADO por já estar enriquecido (27/09): continua no feed, logo
  // continua à venda — só não foi reprocessado para economizar cota. Sem renovar `atualizado_em`,
  // desativar_imoveis_leiloeiro_stale() lia "não tocado na última coleta" como "sumiu da fonte" e
  // escondia o acervo inteiro a cada rodada (31 lotes com praça futura em 27/09).
  const jaNoFeedItens = todosCandidatos.filter((it) => jaEnriquecidos.has(`bayit_${it.id}`));
  const idsNoFeed = jaNoFeedItens.map((it) => `bayit_${it.id}`);
  // PRAÇAS ATUALIZADAS PELO FEED (01/12, #279): o lote pulado continuava com as praças da 1ª coleta. Lote RELANÇADO
  // (leilão negativo, praças novas em 2027) ficava com a data velha de set–nov, a limpeza o desligava como
  // `praca_vencida`, e o religamento abaixo não via data futura — 24 lotes à venda no feed fora do acervo em 01/12.
  // Valor e datas vêm do feed desta rodada (grátis); documentos e descrição seguem os da 1ª leitura.
  let renovados = 0, falhasRenova = 0;
  for (const it of jaNoFeedItens) {
    const ratesPos = it.pracas.map((p) => p.rate).filter((v) => v > 0);
    const aval = it.price || (ratesPos.length ? Math.max(...ratesPos) : 0);
    const pr = pracasDoFeed(it.pracas, aval);
    const campos = { atualizado_em: new Date().toISOString() };
    if (pr.dataLeilao) Object.assign(campos, {
      valor_minimo: pr.valorMinimo, valor_minimo_2: pr.valorMinimo2, data_leilao: pr.dataLeilao, data_leilao_2: pr.dataLeilao2,
      praca1_fim: pr.praca1Fim, praca2_fim: pr.praca2Fim, ...(aval > 0 ? { valor_avaliacao: aval } : {}),
    });
    const { data: tocado, error: eToque } = await supabase.from('imoveis_leilao').update(campos)
      .eq('fonte', 'BAYIT').eq('fonte_id', `bayit_${it.id}`).select('id');
    if (eToque) { falhasRenova++; if (falhasRenova <= 3) console.error(`  ⚠️ bayit_${it.id}: praças não renovadas — ${eToque.message}`); }
    else renovados += (tocado || []).length;
  }
  console.log(`  ${idsNoFeed.length} já no acervo e ainda no feed — praças e "visto hoje" renovados em ${renovados}${falhasRenova ? ` (${falhasRenova} falha(s))` : ''}.`);

  // RELIGA quem está no feed mas foi desligado por engano (28/09). `jaEnriquecidos` inclui
  // INATIVOS: um lote à venda no feed, com documento, desligado pela varredura de "sumiu da
  // fonte" (foi o que escondeu 31 lotes em 24/09) só tinha `atualizado_em` renovado acima e
  // ficava fora do acervo PARA SEMPRE. Religa só o que tem praça futura e nenhum
  // suprimido_motivo (o motivo marca retirada deliberada — ex.: os 8 não-imóveis de 21/09).
  // Sem gasto de Bright Data: é só o que o feed desta rodada já provou.
  const hojeISO = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < idsNoFeed.length; i += 200) {
    const { data: desligados, error: eDes } = await supabase.from('imoveis_leilao')
      // 01/12: `praca_vencida` e `sumiu_da_fonte` são desligamentos AUTOMÁTICOS — lote relançado no feed com praça
      // futura volta. Os demais motivos (não-imóvel, gêmeo…) continuam sendo decisão e ficam de fora.
      .select('id,fonte_id,data_leilao,data_leilao_2,data_fim').eq('fonte', 'BAYIT').eq('ativo', false)
      .or('suprimido_motivo.is.null,suprimido_motivo.in.(praca_vencida,sumiu_da_fonte)')
      .in('fonte_id', idsNoFeed.slice(i, i + 200));
    if (eDes) { console.error(`  ⚠️ não consegui checar desligados que seguem no feed: ${eDes.message}`); continue; }
    const futuro = (r) => [r.data_leilao, r.data_leilao_2, r.data_fim].some(d => d && String(d).slice(0, 10) >= hojeISO);
    const religar = (desligados || []).filter(futuro).map(r => r.id);
    if (!religar.length) continue;
    const { data: voltou, error: eRel } = await supabase.from('imoveis_leilao').update({ ativo: true, suprimido_motivo: null }).in('id', religar).select('fonte_id');
    if (eRel) console.error(`  ⚠️ não religuei ${religar.length} lote(s) que seguem no feed: ${eRel.message}`);
    else console.log(`  ♻️ ${(voltou || []).length} lote(s) ainda à venda no feed estavam desligados — religados.`);
  }

  // SAÚDE DA FONTE: entra no monitor de regressão junto das demais desde o 1º dia.
  // TOTAL = acervo válido no feed AGORA (27/09, forma nº 10): a coleta é INCREMENTAL — os já
  // enriquecidos que continuam no feed são pulados de propósito (custo). Gravar só os
  // processados desta rodada media "quanto havia de novo" com o nome de "total da fonte": em
  // 24/09 saiu 5 (feed com 91 válidos, 85 já no acervo) e o monitor acusou regressão 31→5.
  const jaNoFeed = todosCandidatos.length - candidatos.length;
  const m = metricasColeta(prontos);
  await registrarSaude(supabase, 'BAYIT', prontos, 'feed_xml', {
    ...(semCotaVisto ? { semCota: true } : {}),
    metricas: { ...m, n: prontos.length + jaNoFeed },
    enumerados: todosCandidatos.length,
    motivo: jaNoFeed ? `incremental: ${prontos.length} processado(s) + ${jaNoFeed} já no acervo e ainda no feed` : '',
  });
  await registrarConhecimento(supabase, {
    fonte: 'BAYIT',
    plataforma: 'Motor próprio (jQuery/AJAX, Cloudflare) + feed XML Dynamic-Ads-for-Real-Estate em /sitemap.xml',
    // 16/11: no runner residencial o feed vem por fetch direto (grátis); a CI segue pelo Bright Data.
    acesso: DIRETO ? 'residencial' : 'brightdata', custo: DIRETO ? 'gratis' : 'pago',
    anti_bot: 'bloqueia IP de datacenter; de IP residencial o /sitemap.xml abre direto',
    enumeracao: '/sitemap.xml (feed XML)', url_lote: '<url> de cada <listing> do feed',
    scraper: 'scraper-bayit.mjs', qualidade: qualidadeColeta(prontos),
  });
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((e) => { console.error(e); process.exit(1); });
