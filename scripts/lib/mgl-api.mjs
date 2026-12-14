/**
 * MGL pela API de BUSCA da plataforma Degrau (14/12) — Fernando, Jonas e Lucas Leiloeiro.
 *
 * Por que mudou: o catálogo era o feed `/sitemap.xml`, que passou a responder 204 vazio nos três (a coleta semanal
 * falhava com "catálogo não abriu" desde 02/11, e o acervo dos três ficou com 0 ativo). A tela /busca/ do site monta a
 * lista com `POST /apiplugin/GetBusca/0/1/0` (corpo JSON, `QtdPorPagina` respeitado: uma chamada traz o catálogo
 * inteiro — Fernando 1.332 lotes, 6,6 MB, ~13 s). Cada lote vem COMPLETO: valores e encerramento de cada praça
 * (`GetLoteRealTime`), cidade/UF, endereço, comitente, processo, fotos e status. Valor e data saem daqui, sem abrir a
 * página do lote — que só se preenche por JS (o motivo de a coleta antiga precisar do Firecrawl com espera de 7 s).
 *
 * Transporte (medido em 14/12):
 *  - o `fetch` do Node leva 403 do Cloudflare com QUALQUER cabeçalho (impressão digital do TLS); o curl passa;
 *  - de IP de datacenter (pg_net), o IIS responde 400 a User-Agent de navegador e 200 sem ele.
 *  Então: curl SEM User-Agent; se falhar, o banco (`pagina_postar_json_pelada`). Nenhum dos dois custa crédito.
 *  A página do lote (documentos: edital, matrícula, "Informações") vem do servidor e abre pelo mesmo caminho.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { titleCase, montarRowDom } from './dom-parse-util.mjs';
import { inferirTipo } from './leilaopro-parse.mjs';
import { documentosDoHtml } from './mgl-parse.mjs';

export const CAMINHO_BUSCA = '/apiplugin/GetBusca/0/1/0';
export const corpoBusca = (qtd = 5000) => ({
  RangeValores: 0, Scopo: 0, IgnoreScopo: 0, OrientacaoBusca: 0, Mapa: '', Busca: '', ID_Categoria: 0, ID_Modelo: 0,
  ID_Estado: 0, ID_Cidade: 0, Bairro: '', ID_Regiao: 0, ValorMinSelecionado: 0, ValorMaxSelecionado: 0, CFGs: '',
  Pagina: 0, sInL: '', Ordem: 0, QtdPorPagina: qtd, SubStatus: [],
});

// ---------------------------------------------------------------- parser puro

/** Texto da resposta → { total, lotes } ou null quando não é a resposta da busca. */
export function lerBusca(txt) {
  const t = String(txt || '').trimStart();
  if (!t.startsWith('{')) return null;
  let j; try { j = JSON.parse(t); } catch { return null; }
  if (!j || !Array.isArray(j.Lotes)) return null;
  return { total: Number(j.CountTotal) || 0, lotes: j.Lotes };
}

const rt = (l) => (Array.isArray(l?.GetLoteRealTime) && l.GetLoteRealTime[0]) || {};
// "2026-12-16T13:00:00" (hora de Brasília, sem fuso) → ISO com -03:00; "1900-01-01…" = praça que não existe.
export const dataApi = (s) => {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m && Number(m[1]) > 1900 ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00-03:00` : null;
};

// Status que ainda recebem lance ou vão receber. Fora: Arrematado, Encerrado, Prejudicado (cancelado), Suspenso e
// Repasse (venda direta depois do leilão, sem praça).
const RE_ABERTO = /^(Aberto|Online|Aguardando)/i;
export const ehAberto = (l) => RE_ABERTO.test(String(rt(l).StatusLote || '')) && !l?.IsEncerrado;

// `comprei-`: a vitrine redireciona para comprei.pgfn.gov.br — não é lote do leiloeiro (já entra pela GLOBOLEILOES).
const ehComprei = (l) => /^\/?lote\/comprei-/i.test(String(l?.URLlote || ''));
// Categoria do LOTE pelo ícone (a `Categoria` é a do leilão: "Órgãos Públicos/Entidades" mistura imóvel e frota).
export const ehImovelApi = (l) => !ehComprei(l)
  && (/residenciais|imoveis|comerciais|rurais|terrenos/i.test(String(l?.IconeCategoria || '')) || String(l?.Categoria || '').toUpperCase() === 'IMÓVEIS');
export const ehVeiculoApi = (l) => !ehComprei(l) && /ve[ií]culos|carros|caminhoes|motos/i.test(String(l?.IconeCategoria || ''));

export const urlDoLote = (l, base) => `${base}/${String(l.URLlote || '').replace(/^\/+/, '')}`;

/** Lote da API → det no formato do parseDetalhe da página (o mesmo montarRow serve). */
export function detDoLote(l, base, agora = new Date()) {
  const r = rt(l);
  const ORD = ['Primeira', 'Segunda', 'Terceira'];
  const pracas = ORD.map((o) => ({
    // Encerramento só vem em parte dos lotes (Fernando, 14/12: 41 de 300 imóveis abertos); nos outros a praça é marcada
    // pela ABERTURA (`DataHoraAbertura…Praca`, a hora do pregão) e o encerramento fica 1900. Sem o recuo, 86% saíam sem data.
    fim: dataApi(r[`DataHoraEncerramento${o}Praca`]) || dataApi(r[`DataHoraAbertura${o}Praca`]),
    // Só com a abertura, a praça é o PREGÃO daquele dia: os lotes são apregoados em sequência a partir da hora marcada
    // e ficam "Aguardando o Inicio" até a vez deles (EMDEC, 14/12: 234 veículos com abertura 09:00 saíam como
    // encerrados às 09:01). Vale até o fim do dia; o StatusLote (Arrematado/Encerrado) tira o lote antes disso.
    ate: dataApi(r[`DataHoraEncerramento${o}Praca`])
      || (dataApi(r[`DataHoraAbertura${o}Praca`]) || '').replace(/T\d{2}:\d{2}:00/, 'T23:59:59') || null,
    valor: Number(r[`ValorMinimoLance${o}Praca`]) || Number(l[`ValorInicial${o}Praca`]) || 0,
  })).filter((p) => p.fim || p.valor);
  const avaliacao = Number(l.ValorAvaliacao) || Number(r.ValorAvaliacao) || 0;
  const abertas = pracas.filter((p) => p.ate && new Date(p.ate) > agora);
  const corrente = abertas[0] || pracas[pracas.length - 1] || {};
  const ultima = pracas[pracas.length - 1] || {};
  const fotos = (Array.isArray(l.Fotos) ? l.Fotos : []).map((f) => f?.Foto).filter(Boolean)
    .map((f) => `${base}/imagens-complete/605x487/${f}`);
  const titulo = String(l.Lote || '').replace(/\s+/g, ' ').trim();
  const endereco = [l.Lote_Endereco, l.Lote_Numero, l.Lote_Complemento, l.Lote_Bairro].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  const processo = String(l.NumeroProcesso || '').trim();
  const descricao = [titulo, endereco && `Endereço: ${endereco}${l.Cidade ? `, ${l.Cidade}/${l.UF || ''}` : ''}${l.Lote_CEP ? `, CEP ${l.Lote_CEP}` : ''}.`,
    l.Comitente && `Comitente: ${String(l.Comitente).trim()}.`, processo && `Processo: ${processo}${l.Vara ? ` — ${String(l.Vara).trim()}` : ''}.`]
    .filter(Boolean).join(' ');
  return {
    titulo: titulo || null,
    cidade: l.Cidade ? titleCase(String(l.Cidade).toLowerCase()) : null,
    estado: /^[A-Z]{2}$/.test(String(l.UF || '').toUpperCase()) ? String(l.UF).toUpperCase() : null,
    valor_avaliacao: avaliacao || null,
    valor_minimo: corrente.valor || avaliacao || null,
    modalidade: /judicial/i.test(String(l.LabelModalidade || '')) && !/extra/i.test(String(l.LabelModalidade || '')) || processo ? 'judicial' : 'extrajudicial',
    area_m2: 0,
    descricao: descricao || null,
    data_leilao: corrente.fim || null,
    data_leilao_2: ultima.fim && ultima.fim !== corrente.fim ? ultima.fim : null,
    link_foto: fotos[0] || null,
    fotos: fotos.length > 1 ? fotos : undefined,
    comissao_pct: Number(l.Comissao) || null,
    anexos: [], link_edital: null, link_matricula: null,
    encerrado: !ehAberto(l) || (pracas.some((p) => p.fim) && !abertas.length),
  };
}

const filtrar = (txt, base, ehDoTipo) => {
  const b = lerBusca(txt);
  return b ? b.lotes.filter((l) => l?.URLlote && l.ID_Leiloes_Lote && ehAberto(l) && ehDoTipo(l)) : null;
};
const urlsDe = (lotes, base) => new Map(lotes.map((l) => [String(l.ID_Leiloes_Lote), urlDoLote(l, base)]));
const detsDe = (lotes, base) => new Map(lotes.map((l) => [urlDoLote(l, base), detDoLote(l, base)]));

export const urlsDeImovel = (txt, base) => { const l = filtrar(txt, base, ehImovelApi); return l ? urlsDe(l, base) : null; };
export const detsDeImovel = (txt, base) => { const l = filtrar(txt, base, ehImovelApi); return l ? detsDe(l, base) : new Map(); };
export const urlsDeVeiculo = (txt, base) => { const l = filtrar(txt, base, ehVeiculoApi); return l ? urlsDe(l, base) : null; };
// Título de veículo vem "SÃO LOURENÇO/MG - FIAT Palio Fire Economy - 2011/2012": o prefixo de cidade era lido como
// marca/modelo ("VAZANTE MG - FORD…", marca "?"). A cidade já vem em campo próprio; no veículo o título começa na marca.
export const tituloVeiculo = (t) => String(t || '').replace(/^[^/–-]{2,60}\/[A-Z]{2}\s*[-–]\s*/, '').replace(/\s+[-–]\s+(?=(?:19|20)\d{2}\/(?:19|20)\d{2}\s*$)/, ' ').trim();
export const detsDeVeiculo = (txt, base) => {
  const l = filtrar(txt, base, ehVeiculoApi);
  if (!l) return new Map();
  const m = detsDe(l, base);
  for (const det of m.values()) det.titulo = tituloVeiculo(det.titulo) || det.titulo;
  return m;
};

// ---------------------------------------------------------------- transporte

const CURL_WINDOWS = '/mnt/c/Windows/System32/curl.exe';
const binCurl = () => process.env.CURL_BIN || (existsSync(CURL_WINDOWS) ? CURL_WINDOWS : 'curl');

// curl SEM User-Agent (o `-H "User-Agent:"` tira o padrão do curl). Devolve { txt } ou { txt: null, motivo } — nunca lança.
function curl(url, { corpo = null, timeoutMs = 90000 } = {}) {
  return new Promise((ok) => {
    const args = ['-sS', '--compressed', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-H', 'User-Agent:', '-w', '\n__HTTP__%{http_code}'];
    if (corpo) args.push('-H', 'Content-Type: application/json', '--data-binary', '@-');
    const p = execFile(binCurl(), [...args, url], { maxBuffer: 60 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
      if (err) return ok({ txt: null, motivo: `curl: ${String(err.code || err.message).slice(0, 60)}` });
      const i = stdout.lastIndexOf('\n__HTTP__');
      const status = Number(stdout.slice(i + 9)) || 0;
      const txt = i >= 0 ? stdout.slice(0, i) : stdout;
      ok(status >= 200 && status < 300 && txt ? { txt } : { txt: null, motivo: `curl HTTP ${status}` });
    });
    if (corpo) { p.stdin.on('error', () => { /* curl saiu antes de ler o corpo: o motivo vem pelo callback */ }); p.stdin.end(JSON.stringify(corpo)); }
  });
}

// Via banco (pg_net, IP de datacenter, sem cabeçalho de navegador). { txt } ou { txt: null, motivo }.
async function banco(url, { corpo = null } = {}) {
  const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const KEY = process.env.SUPABASE_SERVICE_KEY;
  if (!SB || !KEY) return { txt: null, motivo: 'banco: sem credencial' };
  const rpc = async (fn, body) => {
    const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${fn} HTTP ${r.status}`);
    return r.json();
  };
  try {
    const id = corpo ? await rpc('pagina_postar_json_pelada', { p_url: url, p_corpo: corpo }) : await rpc('pagina_pedir_pelada', { p_url: url });
    for (let i = 0; i < 75; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const [row] = await rpc('pagina_ler', { p_id: id });
      if (!row?.pronto) continue;
      if (row.status >= 200 && row.status < 300 && row.conteudo) return { txt: row.conteudo };
      return { txt: null, motivo: `banco: ${row.erro ? String(row.erro).slice(0, 60) : `HTTP ${row.status}`}` };
    }
    return { txt: null, motivo: 'banco: sem resposta em 75 s' };
  } catch (e) { return { txt: null, motivo: `banco: ${String(e?.message || e).slice(0, 60)}` }; }
}

async function pedir(url, opts) {
  const a = await curl(url, opts);
  if (a.txt) return { txt: a.txt, via: 'curl' };
  const b = await banco(url, opts);
  if (b.txt) return { txt: b.txt, via: 'banco' };
  return { txt: null, motivo: `${a.motivo} · ${b.motivo}` };
}

/**
 * Motor do MGL (contrato { fetchFonte, estado } do runner). A URL da busca vira o POST; o resto é GET.
 * Busca que volta com menos lotes do que o próprio site declara (`CountTotal`) é recusada: lista cortada lida como
 * inteira faria a varredura desligar o que só não veio.
 */
export function criarMotorMgl() {
  const estado = { semCota: false };
  async function fetchFonte(url) {
    if (url.includes(CAMINHO_BUSCA)) {
      // O motor pede "?page=2" depois da 1ª: a busca já veio inteira, então devolve vazio (o laço para sem lote novo).
      if (/[?&]page=\d/.test(url)) return { html: null, via: 'mgl-api: lista inteira na 1ª chamada' };
      const r = await pedir(url.replace(/\?.*$/, ''), { corpo: corpoBusca() });
      if (!r.txt) return { html: null, via: `mgl-api: ${r.motivo}`.slice(0, 120) };
      const b = lerBusca(r.txt);
      if (!b) return { html: null, via: `mgl-api (${r.via}): resposta não é a busca` };
      if (b.lotes.length < b.total) return { html: null, via: `mgl-api (${r.via}): veio ${b.lotes.length} de ${b.total} lotes` };
      console.log(`   mgl-api (${r.via}): ${b.lotes.length} lote(s) no site`);
      return { html: r.txt, via: r.via };
    }
    const r = await pedir(url, { timeoutMs: 45000 });
    return r.txt ? { html: r.txt, via: r.via } : { html: null, via: r.motivo };
  }
  return { fetchFonte, estado };
}

/**
 * Documentos de cada imóvel pela página do lote (enriquecerProntos do runner). Valor e data já vieram da API; daqui
 * vêm edital, matrícula, anexos, nº da matrícula e o texto "Informações". Página que não abre: o lote segue sem
 * documento (conta no resumo), nunca é descartado por isso.
 */
export async function documentosDosProntos(prontos) {
  let ok = 0, falha = 0, comEdital = 0, comMatricula = 0;
  for (const row of prontos) {
    const r = await pedir(row.url_lote, { timeoutMs: 45000 });
    if (!r.txt) { falha++; continue; }
    const d = documentosDoHtml(r.txt, row.url_lote);
    if (d.link_edital) row.link_edital = d.link_edital;
    if (d.link_matricula) row.link_matricula = d.link_matricula;
    if (d.anexos?.length) row.anexos = d.anexos;
    if (d.numero_matricula && !row.numero_matricula) row.numero_matricula = d.numero_matricula;
    if (d.descricao) row.descricao = `${row.descricao ? `${row.descricao} ` : ''}${d.descricao}`.slice(0, 4000);
    ok++; if (d.link_edital) comEdital++; if (d.link_matricula) comMatricula++;
    await new Promise((res) => setTimeout(res, 300));
  }
  return `documentos: ${ok} página(s) lida(s), ${falha} não abriram · ${comEdital} com edital · ${comMatricula} com matrícula`;
}

// Linha do acervo: o mesmo montarRowDom do parser da página + a galeria que a API já traz.
export function montarRowApi(url, det, tenant, id) {
  const row = montarRowDom(url, det, tenant, id, inferirTipo);
  if (det.fotos?.length > 1) row.fotos = det.fotos;
  return row;
}
