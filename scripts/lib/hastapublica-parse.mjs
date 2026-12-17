/**
 * Parser puro — HASTAPÚBLICA, página ESTÁTICA do leilão (`/leilao/<id>`).
 *
 * Por que esta página (28/09): o coletor lia só o `innerText` do Auditório (`/leilao/painel/<id>`),
 * que é montado por socket.io — nunca viu uma <img>, e 126 de 126 lotes saíam sem foto. A página
 * `/leilao/<id>` vem pronta do servidor (medido pelo servidor do banco: 100 de 100 leilões ativos,
 * 129 cartões) e cada cartão amarra NÚMERO do lote + foto + link do lote no mesmo bloco — a foto é
 * do lote pelo HTML, não por posição ou adivinhação.
 *
 * Também traz o LEILOEIRO de verdade ("Leiloeiro: Euclides Maraschi Junior"). O coletor gravava
 * em `leiloeiro` o "Comitente:" do painel — a vara, o banco, e às vezes a data da praça junto.
 *
 * O LOTE INTEIRO, NÃO SÓ A FOTO (03/11). O painel chega "pronto" e as linhas de lote vêm pelo socket.io
 * (porta 8080) segundos depois; em 02/11, 88 de 180 painéis não mostraram lote nenhum em 15 s (eram 18 em
 * 30/10) e esses leilões ficavam só protegidos do sweep, com preço e data parados — o lote 104650 (Águas
 * Claras/DF) estava sem leitura desde 23/10 com a praça no dia. O cartão desta página já traz título,
 * Cidade/UF, data, status e o valor da praça VIGENTE (o par 1ª/2ª fica num comentário HTML, que é
 * descartado antes de ler); o cabeçalho traz judicial/extrajudicial, a vara e o encerramento de cada praça.
 * O coletor usa isto quando o painel não renderizou.
 *
 * Fixtures reais: scripts/testes/fixtures/hastapublica-leilao-*.html.
 */

// Só a foto enviada ao CDN do site (hash de 32 hex). O cartão sem foto usa
// `util/img/nopicfull.png`, e o cabeçalho do leilão traz o logo do tribunal (`medium-TJSP.png`)
// — nenhum dos dois pode virar capa do imóvel.
const RE_FOTO_REAL = /^https:\/\/s3-sa-east-1\.amazonaws\.com\/cdnhp\/content\/[0-9a-f]{32}\.(?:jpe?g|png|webp)$/i;

const limpar = (s) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// "29/10/2026 14:30:00" → ISO com o fuso de Brasília (o site não diz o fuso; é o mesmo que o painel assume).
const dataISO = (s) => {
  const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00-03:00` : null;
};

export function parseLeilaoHasta(html) {
  // O par "Valor 1ª Praça / Valor 2ª Praça" fica comentado (<!--div ... div-->) e o visível é só o da praça
  // vigente: sem tirar os comentários, o 1º valor achado seria sempre o da 1ª praça.
  const h = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  const leiloeiro = limpar((h.match(/<strong>\s*Leiloeir[oa]:\s*<\/strong>\s*([^<]+)/i) || [])[1]) || null;

  // A cor do selo muda com o estado ("Em andamento" greenbg, "Aguarda Início" yellowbg).
  const selo = limpar((h.match(/class="\w+bg rounded">([^<]*)</i) || [])[1]);
  const judicial = selo ? /\bJudicial\b/i.test(selo) : null;
  const mCab = h.match(/<strong>\s*#\d+[^<]*<\/strong>\s*<br>\s*([^<]+)<br>\s*([^<]+)<\/p>/i);
  const varaComarca = mCab ? limpar(mCab[1]) : '';
  const mCidUfLeilao = mCab && limpar(mCab[2]).match(/\|\s*(.+?)\s*\/\s*([A-Za-z]{2})$/);
  const pracas = {};
  for (const m of h.matchAll(/Encerramento\s*-\s*(1ª Praça|2ª Praça|Praça Única)\s*<\/small>\s*<div>\s*<strong>([^<]+)</gi)) {
    pracas[/2ª/.test(m[1]) ? 'praca2' : 'praca1'] = dataISO(m[2]);
  }

  const lotes = new Map();
  for (const card of h.split('class="card card-leilao"').slice(1)) {
    const num = (card.match(/<dt>\s*Lote\s*<\/dt>\s*<dd>\s*(\d+)\s*<\/dd>/i) || [])[1];
    if (!num || lotes.has(num)) continue;
    // Recorta o bloco da imagem: sem o recorte, um cartão sem <img> pegaria a do seguinte.
    const bloco = (card.split(/class="imgLoteSmall"/i)[1] || '').split(/class="card-body"/i)[0];
    const src = (bloco.match(/<img[^>]*\ssrc="([^"]+)"/i) || [])[1] || '';
    const href = (bloco.match(/href="(https?:\/\/[^"]*\/lote\/\d+\/[^"]*)"/i) || [])[1] || null;
    const mTit = card.match(/<dt>\s*<small>([^<]*)<br>\s*<\/small>([^<]+)<\/dt>/i);
    // Na 2ª praça o número vem dentro de um <span> (leilão 18416, medido em 03/11).
    const valorTxt = (card.match(/<dt>\s*Valor\s+(?:1ª Praça|2ª Praça|Praça Única)\s*<\/dt>\s*<dd>\s*(?:<span[^>]*>)?\s*([\d.,]+)/i) || [])[1] || null;
    lotes.set(num, {
      foto: RE_FOTO_REAL.test(src) ? src : null,
      urlLote: href,
      titulo: mTit ? limpar(mTit[2]) : '',
      cidadeUf: mTit ? limpar(mTit[1]) : '',
      status: limpar((card.match(/<dt>\s*Status\s*<\/dt>\s*<dd>([^<]*)</i) || [])[1]) || null,
      dataLote: dataISO((card.match(/Data do Leil[ãa]o\s*<\/dt>\s*<dd>\s*<span[^>]*>([^<]+)</i) || [])[1]),
      valorTxt,
    });
  }
  return {
    leiloeiro, lotes, judicial, varaComarca,
    cidadeLeilao: mCidUfLeilao ? mCidUfLeilao[1] : '', ufLeilao: mCidUfLeilao ? mCidUfLeilao[2].toUpperCase() : '',
    ...pracas,
  };
}

/* ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * SITE NOVO (medido em 02/12): a HastaPública foi refeita e o coletor gravou 0 desde 28/11.
 * A agenda deixou de ter links `/leilao/painel/<id>` (agora `/leilao/<id>/<slug>`), e a página `/leilao/<id>` não
 * traz mais `card-leilao` — tudo é montado no navegador a partir de uma API JSON do próprio site:
 *   /api/destaques/agenda-leiloes?periodo=completa&filtro=disponiveis&page=N&perPage=100&judicial=1&empresarial=1
 *       → { data: [leilão...], pagination: { total, totalPages } }   (273 leilões em 02/12; a agenda antiga tinha 276)
 *   /api/leiloes/<id>/lotes?page=N&filtro=todos → { data: [lote...], pagination }
 *   /api/lotes/<idLote> → { data: { descricao_longa, valor_avaliacao, categoria, local_deposito, leiloeiro_oficial_nome… } }
 * O `lote` da API é o MESMO número que o painel mostrava: `hastapublica_18726_1` no banco = lote 1 do leilão 18726
 * (conferido título, valor R$ 180 mil = `valor_inicial` e foto pelo mesmo arquivo do CDN). Trocar a forma de ler não
 * duplica o acervo. Datas vêm em UTC; o banco guarda no horário de Brasília (o painel mostrava 10:00 = 13:00Z).
 * Fixture real: scripts/testes/fixtures/hastapublica-api.json.
 * ───────────────────────────────────────────────────────────────────────────────────────────────────────────── */

export const HASTA_BASE = 'https://hastapublica.com.br';
export const HASTA_CDN = 'https://s3-sa-east-1.amazonaws.com/cdnhp/content/';
export const urlAgendaHasta = (page) =>
  `/api/destaques/agenda-leiloes?periodo=completa&filtro=disponiveis&page=${page}&perPage=100&judicial=1&empresarial=1`;
export const urlLotesHasta = (idLeilao, page) => `/api/leiloes/${idLeilao}/lotes?page=${page}&filtro=todos`;
export const urlDetalheHasta = (idLote) => `/api/lotes/${idLote}`;

// Lote em aberto. "Ativo" é o que o site mostra para lote com praça correndo; "Divulgação"/"Aguardar" eram os
// outros dois abertos medidos no site antigo (03/11). Qualquer outro (Vendido, Sustado, Cancelado…) não entra.
export const loteAbertoHasta = (l) =>
  /^(Ativo|Divulga[çc][ãa]o|Aguard)/i.test(String(l?.status_lote || '')) && !/vendid|cancel|sustad|encerr/i.test(String(l?.status_efetivo || ''));

// "2026-12-10T13:00:00.000Z" → "2026-12-10T10:00:00-03:00" (Brasília não tem horário de verão desde 2019).
export function isoBrasilia(utc) {
  const t = Date.parse(utc || '');
  if (!Number.isFinite(t)) return null;
  const d = new Date(t - 3 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:00-03:00`;
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120);

/**
 * Monta a linha do acervo a partir da API. Devolve `{ row }` ou `{ fora: '<motivo>' }` — nunca `null`, para o
 * coletor poder contar POR QUE cada lote ficou de fora (vazio sem motivo é a forma nº 10).
 * `ehImovel(texto)` vem do coletor (o mesmo RE_IMOVEL de sempre); a `categoria` do detalhe, quando existe, decide.
 */
export function montarLoteApiHasta({ leilao, lote, detalhe = null, ehImovel }) {
  if (!loteAbertoHasta(lote)) return { fora: `status ${lote?.status_lote || '?'}` };
  const titulo = String(lote.titulo || '').replace(/\s+/g, ' ').trim();
  if (!titulo) return { fora: 'sem título' };
  // A categoria do detalhe decide quando existe. Sem ela, o título do LOTE vem primeiro; o nome do leilão só desempata
  // quando o lote não tem cara de veículo/bem móvel — "Leilão de imóveis Mapfre" não pode puxar uma moto para o acervo.
  const cat = String(detalhe?.categoria || '');
  const RE_MOVEL = /\b(moto|motocicleta|carro|ve[íi]culo|caminh[ãa]o|[ôo]nibus|trator|reboque|ano\/modelo|placa|chassi|m[áa]quina|equipamento|sucata)/i;
  const imovel = cat ? /im[óo]ve/i.test(cat)
    : ehImovel(titulo) || (!RE_MOVEL.test(titulo) && ehImovel(`${leilao?.titulo || ''} ${leilao?.descricao || ''}`));
  if (!imovel) return { fora: 'não é imóvel' };
  const valor = num(lote.valor_inicial) || num(lote.valor_mesa_exibicao) || num(lote.valor_minimo2) || num(lote.valor_minimo);
  if (!valor) return { fora: 'sem valor' };

  const uf = String(lote.sigla || detalhe?.estado_sigla || leilao?.sigla || '').trim().toUpperCase();
  const cidade = String(lote.cidade || detalhe?.cidade || leilao?.cidade || '').trim();
  const judicial = Number(lote.id_tipo_leilao ?? leilao?.id_tipo_leilao) === 1;
  const leiloeiro = String(detalhe?.leiloeiro_oficial_nome || String(leilao?.leiloeiro || '').split(/\s+-\s+/)[0] || 'HastaPública Leilões').trim();
  const comitente = String(lote.comitente_lote || leilao?.comitente || '').replace(/\s+/g, ' ').trim();
  const onus = String(detalhe?.onus || '').trim();
  const foto = /^[0-9a-f]{32}\.(?:jpe?g|png|webp)$/i.test(String(lote.foto || '')) ? `${HASTA_CDN}${lote.foto}` : null;
  const endereco = String(detalhe?.local_deposito || '').replace(/[\s-]+$/, '').trim();

  return {
    row: {
      fonte: 'HASTAPUBLICA',
      // Sub-lote: o painel antigo mostrava só o número do lote, e o banco tem `18702_1` para o sub-lote 1. O 1º sub-lote
      // fica com o número puro (não duplica o que já está gravado); do 2º em diante ganha `-N` (o painel fundia os dois
      // numa linha só e o segundo sumia — 18716 tem os lotes 3, 22 e 25 assim).
      fonte_id: `hastapublica_${lote.id_leilao || leilao?.id_leilao}_${lote.lote}${Number(lote.sub_lote) > 1 ? `-${lote.sub_lote}` : ''}`,
      titulo: titulo.slice(0, 180),
      // 17/12: "Alienação Direta - site Comprei" e "Alienação Particular" são prazo de PROPOSTA (até 1 ano), não praça:
      // saíam 'judicial' e o prazo ia ao cliente como "leilão 07/06/2027" (24 de 24 lotes com data em 2027).
      modalidade: /aliena[çc][ãa]o\s+(direta|particular)|comprei|venda\s+direta/i.test(`${leilao?.titulo || ''} ${detalhe?.leilao_titulo || ''}`)
        ? 'venda_direta' : judicial ? 'judicial' : 'extrajudicial',
      estado: /^[A-Z]{2}$/.test(uf) ? uf : '',
      cidade,
      bairro: '',
      endereco,
      valor_avaliacao: num(detalhe?.valor_avaliacao),
      valor_minimo: valor,
      area_m2: 0,
      descricao: [
        String(detalhe?.descricao_longa || titulo).replace(/\s+/g, ' ').trim(),
        leilao?.titulo,
        comitente && `Comitente: ${comitente}`,
        detalhe?.processo && !/^0{7}-/.test(detalhe.processo) && `Processo: ${detalhe.processo}`,
        onus && !/^NI$/i.test(onus) && `Ônus: ${onus}`,
      ].filter(Boolean).join(' · ').slice(0, 2000),
      link_edital: `${HASTA_BASE}/leilao/${lote.id_leilao || leilao?.id_leilao}/${slug(leilao?.titulo)}`,
      url_lote: `${HASTA_BASE}/lote/${lote.id}/${slug(titulo)}`,
      link_foto: foto,
      leiloeiro: leiloeiro.slice(0, 120),
      data_leilao: isoBrasilia(lote.dt_encerramento_praca_atual || lote.dt_finalizacao),
      forma_pagamento: 'a_vista',
    },
  };
}
