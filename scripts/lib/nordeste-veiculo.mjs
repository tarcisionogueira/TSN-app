/**
 * Parser puro — VEÍCULOS da NORDESTE (30/09, pedido do dono: "só os veículos inteiros").
 * O acervo da NORDESTE (varas federais/TRT-5) tem ~400 lotes, a maioria bem móvel: o coletor de
 * imóveis descartava tudo. Aqui entram SÓ veículos inteiros — nada de sucata, peça, carcaça.
 * Mesmos dados do payload do site que o parser de imóvel já lê (`loteDoPayload`): título,
 * avaliação, lance da praça vigente, praças e leiloeiro; placa/chassi/Renavam e o local do bem
 * vêm da DESCRIÇÃO deste lote (nunca do texto solto da página, que traz os outros lotes).
 */
import { loteDoPayload, descricaoDoLote } from './nordeste-parse.mjs';
import { num, numPayload, fotoDeHtml } from './dom-parse-util.mjs';
import { classificarPatio } from './patio-veiculo.mjs';
// Veículo de pátio ("veículos conservados") vale R$ 400–1.500 de verdade: o piso de imóvel (R$ 1.000)
// descartava 31 de 40 no seco de 30/09. Aqui o piso é R$ 100.
const plausV = v => (v >= 100 && v <= 50_000_000 ? v : 0);

// Slug começa pelo TIPO do bem: "213-065-automovel-chevrolets10-…", "213-001-motocicleta-…".
const RE_TIPO_VEICULO = /^\d+-\d+-(?:\d+-)?(ve[íi]culo|automovel|motocicleta|motoneta|ciclomotor|moto|onibus|micro-?onibus|caminhao|caminhonete|camioneta|utilitario|van|furgao|reboque|semi-?reboque|carreta|cavalo-mecanico)(?:-|$)/i;
// Veículo INTEIRO: fora sucata, peça, carcaça, motor avulso, pneus.
const RE_NAO_INTEIRO = /sucata|pecas|peca-|carcaca|motor-avulso|pneus|lataria|sinistro-total|baixa-definitiva/i;

export function slugDoLote(url) { return (String(url).match(/\/lotes\/([a-z0-9-]+)/i) || [])[1] || ''; }

export function ehVeiculoInteiro(url) {
  const slug = slugDoLote(url);
  return RE_TIPO_VEICULO.test(slug) && !RE_NAO_INTEIRO.test(slug);
}

export function tipoVeiculo(titulo) {
  const t = String(titulo || '').toLowerCase();
  if (/motocicleta|motoneta|ciclomotor|\bmoto\b/.test(t)) return 'moto';
  // Lote de pátio ("VEÍCULO CONSERVADO HONDA CG 125 …") não diz o tipo: moto pela marca/modelo.
  if (/\b(dafra|shineray|traxx|sundown|kasinski|haojue|jtz|garinni)\b/.test(t)
    || /\b(honda|yamaha|suzuki)\b[\s/]*(cg|cb|cbx|biz|pop|titan|fan|bros|nxr|xre|nx|twister|lead|pcx|ybr|factor|fazer|crypton|xtz|lander|neo|yes|intruder|dt|xt)\b/.test(t)) return 'moto';
  // 24/12 (Grupo Carvalho, Celso Cunha): "HONDA/CB250F", "YAMAHA/YS150 FAZER" saíam carro. A Yamaha não faz carro.
  if (/\byamaha\b|\bsuzuki\b[\s/]*(?:gt|gsx?|dl|dr|en|gn)\b|\bhonda\b[\s/]*(?:cb|cbr|cg|nxr?|xr|xl|xre|nc|sh|adv|elite|pcx)\s?\d/.test(t)) return 'moto';
  if (/[ôo]nibus/.test(t)) return 'onibus';
  if (/caminh[ãa]o|cavalo mec/.test(t)) return 'caminhao';
  // Modelo que é SÓ caminhão e o título não diz "caminhão" (05/11, Silva: "AXOR 3344S6X4 | Mercedes Benz" saía carro).
  if (/\b(axor|actros|atego|accelo|constellation|tector|stralis)\b/.test(t)) return 'caminhao';
  // 24/12 (Gutemberg): "VW/DELIVERY 11.180" é caminhão; "HONDA/C100 BIZ" é moto.
  if (/\b(?:vw|volkswagen)\b[\s/]*delivery\b/.test(t)) return 'caminhao';
  if (/\bhonda\b[\s/]*c\s?100\b/.test(t)) return 'moto';
  if (/\bford\b[\s/]*cargo\b|\b(?:m\.?\s?benz|mercedes(?:[\s-]benz)?)\b[\s/]*l\s?\d{3,4}\b|\biveco\b[\s/]*cursor\b/.test(t)) return 'caminhao';
  if (/reboque|carreta/.test(t)) return 'reboque';
  if (/\bvan\b|furg[ãa]o|utilit[áa]rio/.test(t)) return 'van_utilitario';
  return 'carro';
}

// "AUTOMÓVEL CHEVROLET/S10 LTZ DD2 2.8 TDI 4X2 CD DIES. AUT, ANO 2012/2013"
// "VEÍCULO I/TOYOTA HILUX 4CD SR5, ANO 1998/1998" · "MOTOCICLETA HONDA/CG 160 FAN, ANO 2018/2018"
export function marcaModeloAno(titulo) {
  // "ITAÚNA/MG - LAND ROVER EVOQUE - 2013/2013 - Leilão 00005" (Clique, 24/12): a marca saía "ITAÚNA".
  const t = String(titulo || '').replace(/\s+/g, ' ').trim().replace(/^[A-Za-zÀ-ÿ' ]{3,40}\/[A-Z]{2}\s+-\s+/, '').replace(/\s+-\s+Leil[ãa]o\s+\d+$/i, '');
  const semTipo = t.replace(/^(ve[íi]culo|autom[óo]vel|motocicleta|motoneta|ciclomotor|moto|[ôo]nibus|micro-?[ôo]nibus|caminh[ãa]o|caminhonete|camioneta|utilit[áa]rio|van|furg[ãa]o|reboque|semi-?reboque|carreta)\b\s*:?\s*/i, '');
  const ano = t.match(/\bano\s*:?\s*(19[5-9]\d|20[0-4]\d)\s*\/\s*(19[5-9]\d|20[0-4]\d)/i) || t.match(/\b(19[5-9]\d|20[0-4]\d)\s*\/\s*(19[5-9]\d|20[0-4]\d)\b/);
  // "VEÍCULO CONSERVADO VW GOL 1.0 - 2004/2005": sai o "CONSERVADO" (é o lote de pátio, não a marca)
  // e o "- AAAA/AAAA" do fim, que é o ano.
  const corpo = semTipo.replace(/^conservad[oa]\s+/i, '').split(/,?\s*\bano\b/i)[0]
    .replace(/\s*-?\s*(19|20)\d{2}\s*\/\s*(19|20)\d{2}\s*$/, '')
    .replace(/^i\s*\//i, '').replace(/^marca\s*\/?\s*modelo\s*:?\s*/i, '');
  let [marcaBruta, ...resto] = corpo.split('/');
  // Sem barra ("I/TOYOTA HILUX" vira "TOYOTA HILUX"): 1ª palavra, se for marca conhecida.
  if (!resto.length) {
    const m = corpo.trim().match(/^(land\s+rover|\S+)\s+(.+)$/i);
    if (m && RE_MARCA.test(m[1])) { marcaBruta = m[1]; resto = [m[2]]; }
  }
  const marca = resto.length ? marcaBruta.trim().toUpperCase().replace(/^M\.?\s*BENZ$/, 'MERCEDES-BENZ') : null; // "Mercedes-Benz" inteiro também é marca (07/12, Emílio Matos)
  const modelo = (resto.length ? resto.join('/') : corpo).trim().replace(/[,.;]+$/, '') || null;
  return {
    marca, modelo: modelo ? modelo.slice(0, 80) : null,
    ano_fabricacao: ano ? Number(ano[1]) : null, ano_modelo: ano ? Number(ano[2]) : null,
  };
}

export const RE_MARCA = /^(honda|yamaha|fiat|ford|volkswagen|vw|chevrolet|gm|renault|toyota|hyundai|nissan|peugeot|citroen|jeep|mitsubishi|suzuki|kawasaki|bmw|iveco|scania|volvo|mercedes(?:-benz)?|m\.?benz|kia|chery|jac|audi|land(?:\s+rover)?|dafra|shineray|haojue|agrale|marcopolo|mpolo|chrysler|dodge|porsche|jaguar|subaru|byd|gwm|troller|lifan|caoa|lexus|harley|triumph|ducati|ktm|bajaj|volare|jinbei|foton)$/i;

const dataISO = v => (v && !isNaN(new Date(v)) ? new Date(v).toISOString() : null);

export function veiculoDoDetalhe(html, url) {
  const slug = slugDoLote(url);
  const lote = loteDoPayload(html, slug);
  if (!lote) return { motivo: 'payload do lote não encontrado na página' };
  // OBSERVAÇÕES (19/12, #291): nos lotes de pátio o leiloeiro deixa `description` vazio e publica a ficha em
  // `observation` (aba "Observações": "TAXA/DESALIENAÇÃO: SIM … CARENAGENS COM DANOS; BANCO RASGADO"). Conferido na
  // página viva do lote 345-001. Mesma leitura (texto inline ou referência "$NN") que a descrição.
  const obs = descricaoDoLote(html, { description: lote.observation });
  const desc = [descricaoDoLote(html, lote), obs].map((t) => String(t || '').trim()).filter(Boolean).join('\n');
  const titulo = String(lote.title || '').slice(0, 180);
  const avaliacao = plausV(numPayload(lote.avaliation)) || plausV(num((desc.match(/Avalia[çc][ãa]o:?\s*R\$\s*([\d.]+,\d{2})/i) || [])[1]));
  const minimo = plausV(numPayload(lote.initialBid)) || plausV(numPayload(lote.minimunSale)) || plausV(num((desc.match(/Lance M[íi]nimo:?\s*R\$\s*([\d.]+,\d{2})/i) || [])[1])) || avaliacao;
  const pracas = (lote.auction?.squares || []).filter(q => !q.hidden)
    .sort((a, b) => (a.type?.square || 0) - (b.type?.square || 0)).map(q => dataISO(q.closing)).filter(Boolean);
  const agora = new Date().toISOString();
  const proxima = pracas.find(d => d >= agora) || pracas[pracas.length - 1] || null;
  // "Localização do Bem: RUA …, CENTRO, PIRITIBA/BA."
  const loc = desc.match(/Localiza[çc][ãa]o do Bem:[^.]*?([A-ZÀ-Ý][A-Za-zÀ-ÿ' -]{2,40})\s*\/\s*([A-Z]{2})\b/);
  const placa = (desc.match(/\bPLACA(?:\s+POLICIAL)?\s*:?\s*([A-Z]{3}-?\d[A-Z0-9]\d{2})\b/i) || [])[1] || null;
  const chassi = (desc.match(/\bCHASSI\s*:?\s*([A-HJ-NPR-Z0-9]{17})\b/i) || [])[1] || null;
  const renavam = (desc.match(/\bRENAVAM\s*:?\s*(\d{9,11})\b/i) || [])[1] || null;
  return {
    titulo, ...marcaModeloAno(titulo), tipo_veiculo: tipoVeiculo(titulo),
    valor_avaliacao: avaliacao || 0, valor_minimo: minimo || 0,
    cidade: loc ? loc[1].trim() : (lote.city || null), estado: loc ? loc[2] : (/^[A-Z]{2}$/.test(lote.state || '') ? lote.state : null),
    placa: placa ? placa.replace('-', '').toUpperCase() : null, chassi: chassi ? chassi.toUpperCase() : null, renavam,
    descricao: desc.slice(0, 8000) || titulo,
    // A FICHA SEPARADA DO QUE VAI NA TELA (07/10). `descricao` cai para o título quando a ficha não
    // vem — o card não pode ficar em branco —, e esse fallback estava sendo entregue ao
    // classificador de pátio como se FOSSE a ficha: 112 dos 117 ativos (os leilões 197–207, de
    // pátio) tinham 41–57 caracteres de TÍTULO e saíam com o motivo "sem sinal de pátio na ficha",
    // afirmação sobre uma ficha que nunca foi lida.
    ficha: desc || null,
    // E AS DUAS AUSÊNCIAS NÃO SÃO A MESMA COISA (recon de 07/10 na página viva): nos lotes de
    // pátio o payload VEM, com 64 chaves, e `description` é string VAZIA — o leiloeiro não
    // publica descrição nesses lotes; a página não tem "Descrição" nem "Localização do Bem". No
    // lote judicial de controle o mesmo campo vem com 521 caracteres. Dizer "não li a ficha" onde
    // não HÁ ficha mandaria consertar um parser intacto, que é o pior desfecho de um alarme.
    fichaVazia: typeof lote.description === 'string' && !lote.description.trim() && !String(lote.observation || '').trim(),
    // Foto: o MESMO extrator dos imóveis da NORDESTE (24/24 com foto, 23 distintas). Até 05/10 o coletor de
    // veículos não lia foto nenhuma — 100 de 100 ativos sem foto, escondidos atrás da saúde que media 0% de tudo.
    foto: fotoDeHtml(html, url) || null,
    data_leilao: proxima,
    leiloeiro: lote.auction?.auctioneer?.name || 'Nordeste Leilões',
    email_leiloeiro: lote.auction?.auctioneer?.email || null,
    encerrado: lote.status?.code === 'CLOSED' || (pracas.length > 0 && !pracas.some(d => d >= agora)),
    motivo: null,
  };
}

export function montarRowVeiculo(url, v) {
  // Sem ficha, não há classificação: `indefinido` continua (o lote não aparece, que é o lado
  // seguro), mas o motivo diz que NÃO foi possível ler — não inventa "sem sinal de pátio".
  const patio = v.ficha
    ? classificarPatio(v.ficha)
    : {
      status: 'indefinido',
      motivo: v.fichaVazia
        ? 'o leiloeiro não publica descrição neste lote — nada a classificar (nordeste)'
        : 'ficha do lote não lida — pátio não classificado (nordeste)',
    };
  return {
    fonte: 'NORDESTE', fonte_id: `nordeste_${(slugDoLote(url).match(/^\d+-\d+/) || [slugDoLote(url)])[0]}`,
    titulo: v.titulo, descricao: v.descricao, marca: v.marca, modelo: v.modelo,
    ano_fabricacao: v.ano_fabricacao, ano_modelo: v.ano_modelo, placa: v.placa, chassi: v.chassi, renavam: v.renavam,
    tipo_veiculo: v.tipo_veiculo, valor_avaliacao: v.valor_avaliacao, valor_minimo: v.valor_minimo,
    cidade: v.cidade, estado: v.estado, link_lote: url, data_leilao: v.data_leilao,
    // Só manda `fotos` quando leu uma: null apagaria a já gravada numa leitura que falhou.
    ...(v.foto ? { fotos: [v.foto] } : {}),
    leiloeiro: v.leiloeiro, modalidade: 'judicial', forma_pagamento: 'a_vista', is_sucata: false,
    // Classificador ÚNICO (lib/patio-veiculo.mjs): "Localização do Bem: …" sem sinal de devedor = selo.
    status_patio: patio.status, status_patio_motivo: patio.motivo,
    ativo: !v.encerrado, atualizado_em: new Date().toISOString(),
  };
}

// ─── LEILÃO DE PÁTIO COMO PROVA (07/10, decisão do dono) ──────────────────────────────────────
// O recon na página viva provou que a NORDESTE NÃO PUBLICA descrição nos lotes dos leilões de
// pátio: o payload vem completo e o campo `description` é string vazia (no lote judicial de
// controle o mesmo campo traz 521 caracteres com "Localização do Bem: …"). Sem texto, o
// classificador único não tem o que ler e os 112 lotes ficavam `indefinido` — fora de /veiculos,
// justamente os que mais interessam à vitrine. Decisão do dono: usar o LEILÃO como prova.
//
// A marca é a nomenclatura do leiloeiro. Medido no acervo em 07/10: nos 7 leilões de pátio,
// 125 de 125 lotes se chamam "VEÍCULO CONSERVADO <marca> / <modelo> - ano/ano"; no leilão
// judicial, 0 de 5 (lá são "MOTOCICLETA …", "AUTOMÓVEL …"). Dois lotes do leilão 207 chegaram com
// um "\t" LITERAL (barra-t, não tabulação) colado no começo do título — por isso o regex engole
// espaço, tabulação de verdade e a sequência escapada; sem isso a regra acertaria 123 de 125 e a
// diferença passaria despercebida.
const RE_LOTE_PATIO = /^(?:\s|\\[tnr])*ve[íi]culo\s+conservad[oa]\b/i;
export const ehLoteDePatio = (titulo) => RE_LOTE_PATIO.test(String(titulo || ''));

const leilaoDe = (fonteId) => (String(fonteId || '').match(/^nordeste_(\d+)-/) || [])[1] || null;

/**
 * Promove a `confirmado` os lotes SEM ficha de um leilão de pátio. Muta e devolve `rows`.
 *
 * Três freios, cada um por um motivo:
 *  · só mexe em quem está `indefinido` — lote cuja FICHA foi lida e classificada manda nela:
 *    texto real vence inferência, sempre.
 *  · só promove quem tem a nomenclatura de pátio no título — é a prova, não o palpite.
 *  · VETO POR LEILÃO: se qualquer lote do MESMO leilão trouxe sinal de bem com o executado
 *    (`excluido`), o leilão inteiro deixa de servir de prova. É o "nenhum contra" que a regra de
 *    herança por leilão do scraper-puppeteer já usava — a rede de segurança do dono (11/09) é
 *    nunca exibir bem em posse do executado, e ela não pode ser atropelada por uma inferência.
 */
export function promoverLeilaoDePatio(rows) {
  const vetado = new Set();
  for (const r of rows || []) if (r?.status_patio === 'excluido') vetado.add(leilaoDe(r.fonte_id));
  for (const r of rows || []) {
    const leilao = leilaoDe(r?.fonte_id);
    if (!leilao || vetado.has(leilao)) continue;
    if (r.status_patio !== 'indefinido' || !ehLoteDePatio(r.titulo)) continue;
    r.status_patio = 'confirmado';
    r.status_patio_motivo = `leilão de pátio da Nordeste (lote "veículo conservado", leilão ${leilao}, nenhum sinal de executado no leilão)`;
  }
  return rows;
}
