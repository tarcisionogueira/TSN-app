/**
 * Scraper Puppeteer — Leiloeiros com proteção anti-bot
 * Fontes: Mega Leilões, Sold Leilões, Superbid, Banco do Brasil
 *
 * Estratégia: intercepta chamadas XHR/fetch do próprio site para capturar
 * as APIs internas JSON — mais robusto que scraping de HTML.
 */

import { aplicarCorrecaoEdital } from './lib/correcao-edital.mjs';
import { classificarPatio, patioPreservado } from './lib/patio-veiculo.mjs';
import { veiculoDoLote, modeloDoTitulo } from './lib/veiculo-do-lote.mjs';
import { marcaModeloAnoVIP } from './lib/vip-veiculo.mjs';
import { createClient } from '@supabase/supabase-js';
import puppeteer from 'puppeteer';
import { vasculharDocumentos, chaveDocCanonica, ehDocumento } from '../api/_doc-scan.js';
import { extrairDescricaoDoCorpo, decodificarEntidades, areaFichaCaixa, numeroArea } from '../api/_texto-imovel.js';
import { lotesDaPagina, loteAberto, cardDoLote } from './lib/suporte-lotes-rsc.mjs';
// Mesma heurística já validada em texto de matrícula PDF (api/_registro-matricula.js, usada
// por scripts/enriquecer-cartorio-matricula.mjs): "situado(a) na/no/à <logradouro>". Reaproveitada
// aqui (20/09) pra preencher `endereco` a partir do TEXTO DA DESCRIÇÃO do lote (nunca da página
// inteira) nas fontes que hoje gravam endereco vazio — BIASI/GRUPOLANCE/VIP/LEILOTECH/SUPORTE/
// WEBLEILOES/HASTAPUBLICA/SUPERBID e as demais que passam por enriquecerDocumentosLote(). Por
// exigir a locução situacional ("situado na"/"localizado no"/"à Rua X"), não captura texto solto
// de rodapé/institucional — é a mesma defesa que já livra o extrator de matrícula do mesmo risco.
import { extrairEnderecoMatricula } from '../api/_registro-matricula.js';
import { precoVendaDiretaSuperbid, pisoPropostaSuperbid } from '../api/_superbid-preco.js';
import { ehFracaoIdeal, extrairAreaM2, ehForaDoAcervo } from './lib/scraper-core.mjs';
import { metricasColeta } from './_saude-fonte.mjs';
import MUNICIPIOS from '../api/_municipios.js';
import { inferirUF } from './lib/inferir-uf.mjs';
import { argsNavegador } from './lib/navegador-args.mjs';
import { cidadeDoSlugLote } from './lib/cidade-slug-lote.mjs';
import { HASTA_BASE, urlAgendaHasta, urlLotesHasta, urlDetalheHasta, montarLoteApiHasta } from './lib/hastapublica-parse.mjs';
import { urlDiretaDoDocumento } from '../api/_anexo-nome.js';
import { cortarOutrosLotes, datasLjud } from '../api/enriquecer-lote.js';
import { pracasZuk } from './lib/zuk-pracas.mjs';
import { dataCartaoZuk } from './lib/zuk-data-cartao.mjs';
import { cardDoDetalheZuk, pagamentoZuk } from './lib/zuk-detalhe.mjs';
import { descartarFotoGenerica, mapaApiWebLeiloes, anexosApiWebLeiloes, pracasApiWebLeiloes, urlLoteApiWebLeiloes, API_WL } from './lib/webleiloes-lote.mjs';
import { fichaVip } from './lib/vip-ficha.mjs';
import { enderecoObsPestana } from './lib/pestana-endereco.mjs';
import { localizacaoGrupoLance } from './lib/grupolance-localizacao.mjs';
import { enderecoHastaPublica } from './lib/endereco-pagina.mjs';
import { descricaoDoPainel, FONTES_DESCRICAO_PAINEL } from './lib/descricao-lote.mjs';
import { proxyIspDisponivel, proxyIspServidor, proxyIspCredenciais } from './lib/motor/proxy-isp.mjs';
// A cidade sai do título CONFERIDA contra o município real (o defeito do BIASI, 01/09):
// 88% do acervo tinha o TÍTULO INTEIRO no campo cidade. Regra única em api/_cidade-do-titulo.js.
import { cidadeBairroDoTitulo } from '../api/_cidade-do-titulo.js';
import { capturarContatoSeAusente, lojaSuperbid, gravarContatosTenant } from './_contato-leiloeiro.mjs';
import { localVeiculoZuk } from './lib/zuk-local-veiculo.mjs';
import { galeriaDoHtml, montarFotos, fotosPreservadas } from './lib/galeria-veiculo.mjs';
import { fotoDoMeta } from './lib/dom-parse-util.mjs';
import { travaDoSweep, medianaTotais, tenantParcial, likePrefixo, MAX_PROTEGIDOS, codigosMapaZuk, semOsVivos, statusSuporteNavegado, todosFechadosNoSite, restantesPorEvento, amostraDoEvento, eventoFechadoNoSite } from './lib/sweep-trava.mjs';
import { dataDoCartaoSuporte, dataDoLeilaoSuporte, dataPorLeilaoSuporte, nomeDoLeilaoSuporte } from './lib/suporte-cartao.mjs';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY;
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// argsNavegador: no celular (Termux) soma os ajustes do Android; no PC/CI devolve a lista igual (lib/navegador-args.mjs).
const BROWSER_ARGS = argsNavegador([
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-blink-features=AutomationControlled',
  '--window-size=1280,900',
]);

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// ─── UTILS ───────────────────────────────────────────────────────────────────

// Mesma regra canônica de api/_tipo.js (inline: roda em GitHub Actions). Inclui
// 'rural' (fazenda/sítio/chácara) e industrial→'comercial', senão essas
// tipologias caem em 'imovel' e o filtro de tipo da Busca não as isola.
function normalizarTipo(tipo) {
  if (!tipo) return 'imovel';
  const t = String(tipo).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (t.includes('rural') || t.includes('fazenda') || t.includes('sitio') ||
      t.includes('chacara') || t.includes('agricol') || t.includes('agropecu') ||
      t.includes('pecuari') || t.includes('haras') || t.includes('lavoura')) return 'rural';
  if (t.includes('apart') || t.includes('apto') || t.includes('flat') ||
      t.includes('kitnet') || t.includes('kitinete') || t.includes('studio') || t.includes('cobertura')) return 'apartamento';
  // "RESIDENCIAL" É NOME DE LOTEAMENTO, NÃO TIPO (28/09): 'resid' casava "Parque Residencial
  // Jardim Ipanema" e o "Lote 200 m²" virava CASA — o relatório mercadológico comparou com casas
  // (R$ 5.710/m²) e o preço saiu errado. Casa = casa/sobrado/residência/área construída/edificação.
  if (t.includes('casa') || t.includes('sobrado') || /\bresid[eê]ncias?\b/.test(t) ||
      // ...mas 'residencial' qualificando CONSTRUÇÃO é moradia: benfeitoria residencial, prédios residenciais.
      /(benfeitorias?|pr[eé]dios?|constru[cç][aã]o|im[oó]vel)\s+residenc/.test(t) || /\bconstr\.?\s+de\s+\d/.test(t) ||
      t.includes('area construida') || /edifica[cç][aã]o|edificad/.test(t)) return 'casa';
  // 'area' CRU sai de propósito (bate com api/_tipo.js): senão "Galpão com área…" cairia
  // em terreno (este ramo vem antes do comercial). Só "area/data de terra" indica terreno.
  if (t.includes('terreno') || t.includes('lote') || t.includes('gleba') ||
      t.includes('data de terra') || t.includes('area de terra')) return 'terreno';
  if (t.includes('comerc') || t.includes('sala') || t.includes('loja') || t.includes('galp') ||
      t.includes('barrac') || t.includes('industr') || t.includes('armazem') ||
      t.includes('deposito') || t.includes('predio') || t.includes('escritorio') ||
      t.includes('conjunto') || t.includes('ponto') || t.includes('hotel') ||
      t.includes('pousada') || t.includes('motel')) return 'comercial';
  return 'imovel';
}

// Reforço CENTRAL de tipologia (choke point único p/ TODAS as fontes, aplicado no
// salvarImoveis). Quando o mapper da fonte NÃO classificou (tipo genérico 'imovel'),
// deriva o tipo: (a) da CATEGORIA embutida na URL do lote — autoritativa no Grupo Lance
// (/imoveis/<categoria>/…: terrenos-e-lotes→terreno, casas→casa, imoveis-rurais→rural,
// galpoes/imoveis-industriais→comercial…) — e, em seguida, (b) do TÍTULO do leiloeiro.
// Só faz UPGRADE do balde genérico: nunca sobrescreve um tipo específico que a fonte já
// entregou (regra do dono: o tipo espelha como veio do leiloeiro, não a nossa suposição).
// Corrige o vazamento de terrenos genéricos na intenção "Locação" (ex.: Bertioga).
function reforcarTipo(im) {
  if (im && im.tipo && im.tipo !== 'imovel') return im.tipo;
  const cat = (String((im && im.url_lote) || '').match(/\/imoveis\/([^/?#]+)/) || [])[1] || '';
  if (cat) { const tc = normalizarTipo(cat.replace(/-/g, ' ')); if (tc !== 'imovel') return tc; }
  return normalizarTipo((im && im.titulo) || '');
}

function toTitleCase(str) {
  if (!str) return '';
  return str.toLowerCase().replace(/(?:^|\s|-)(\S)/g, c => c.toUpperCase());
}

function parseBRL(str) {
  if (!str) return 0;
  if (typeof str === 'number') return str;
  return parseFloat(String(str).replace(/R\$\s*/g, '').replace(/\./g, '').replace(',', '.').trim()) || 0;
}

// Só imóveis do BRASIL (legislação) e sem valores placeholder. UFs válidas do país:
const UFS_BR = new Set(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']);
// UF vazia é tolerada (lote BR sem UF extraída — backfill à parte); UF preenchida tem de
// ser brasileira. Descarta estrangeiro (Peru/Paraguai/Argentina) e estado corrompido.
const ehBRouSemUF = (uf) => { const u = String(uf || '').trim().toUpperCase(); return u === '' || UFS_BR.has(u); };
// Reforço da regra "só Brasil" para o vazamento de estrangeiros: fontes da rede Superbid
// (SUPERBID/SBID9/SBID21/SOLD) têm inventário internacional (Peru/Paraguai/Argentina) cuja
// UF não vem separada — vem embutida no fim do texto de localização (ex.: "San Martín De
// Porres - PR"). O extrator de UF é um regex genérico (2 letras maiúsculas antes do fim da
// string) que não sabe que a string é estrangeira, e às vezes o sufixo bate por acaso com
// uma UF brasileira real (achado em 17/09: SBID21 gravou um imóvel de Lima/Peru como se
// fosse do Paraná) — por isso NÃO dá pra confiar só na UF vir vazia. Se a CIDADE existe mas
// NÃO é município brasileiro (dataset IBGE), é estrangeiro → descarta, com UF vazia OU não.
// Mesma normalização de api/_geo.js (minúsculas, sem acento) para bater com "UF|cidade".
const normCidadeBR = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const CIDADES_BR = new Set(Object.keys(MUNICIPIOS).map(k => normCidadeBR(k.split('|')[1])));
// ANEXOS (25/09, medido): 5 PDFs institucionais do SUPERBID (privacidade, cookies, termos, relatório
// "Mais Ativo") vinham grudados em 512 lotes cada — os dois `add` de PDF-no-JSON não passavam pelo
// portão central `ehDocumento` (que já barra esses nomes). E o PDF do EVENTO
// (s.superbid.net/event/<id>/attachment/…), que é o edital, saía como "outro".
const RE_PDF_DO_EVENTO = /\/event\/\d+\/attachment\//;
const FONTES_INTERNACIONAIS = new Set(['SUPERBID', 'SBID9', 'SBID21', 'SOLD']);
// Fontes com o classificador ehForaDoAcervo() validado (ver salvarImoveis abaixo). VIP/
// LEILAOBRASIL/LEILOTECH/ROCHALEILOES entraram em 22/09 (achado real: "236 Cadeiras, Tipo
// Universitárias" da VIP aparecendo na Busca como imóvel) — mesma metodologia do 20/09: diff
// completo do classificador contra TODO o acervo ativo das 4 fontes (335 lotes) antes de ligar,
// não só nos suspeitos óbvios. 20 candidatos a "fora do acervo"; 16 confirmados (móveis/
// hardware/eletrônicos/marca — cadeiras, sofás, armários, escrivaninhas, calçado, caixa de som,
// nome de marca sem produto) e 4 falso-candidato (não descartam de verdade: "Usina Solar..." e
// 2 lotes agrícolas da LEILAOBRASIL batem em "Fazenda <nome do lugar>" no endereço — falso
// negativo pré-existente, mesmo risco que SUPERBID/LJUD já assumem; "Pousada com 1.570 m²..."
// bate no "m²" — falso alarme da minha 1ª tentativa de validação em SQL, não do classificador
// real). Zero falso-positivo (nenhum imóvel de verdade seria descartado) — só então ligado.
// FRAZAO entrou em 28/10 (61 "EQUIPAMENTOS RETORNADOS DAS LOJAS" gravados como imóvel comercial): diff contra os 88
// ativos da fonte — os 61 equipamentos fora, os 27 imóveis dentro, nenhum outro.
// "Endereço Completo: Rua X, 147, Campinas/SP" no texto do anúncio (19/12, #405) — até "Características do Imóvel".
export function enderecoCompletoDoTexto(texto) {
  const t = String(texto || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const m = t.match(/endere[çc]o completo\s*:?\s*(.+?)(?=\s*caracter[íi]sticas do im[óo]vel|$)/i);
  const e = (m?.[1] || '').replace(/[.\s]+$/, '').trim();
  return e.length >= 8 && e.length < 200 ? e : null; // longo demais = o rótulo não fechou; não engole a descrição
}

// Nº da matrícula citado no texto do anúncio (19/12, #405). Devolve só quando há UM número distinto: "matrícula
// nº 13.843", "Matrícula n.º 5.610", "Matrícula: 31886". Vários números = vários imóveis ou averbações → null.
export function matriculaUnicaDoTexto(texto) {
  const t = String(texto || '').replace(/<[^>]+>/g, ' ');
  const achados = new Set();
  for (const m of t.matchAll(/matr[íi]cula\s*(?:n[.ºo°]{0,2}\s*)?[:.]?\s*(\d{1,3}(?:\.\d{3})+|\d{2,7})(?![\d.,]\d)/gi)) {
    achados.add(m[1].replace(/\./g, ''));
  }
  return achados.size === 1 ? [...achados][0] : null;
}

const FONTES_FORA_DO_ACERVO_VALIDADAS = new Set(['SUPERBID', 'LJUD', 'VIP', 'LEILAOBRASIL', 'LEILOTECH', 'ROCHALEILOES', 'FRAZAO']);
const baseFonte = (f) => String(f || '').trim().toUpperCase().replace(/\s+\d.*$/, ''); // "SBID9 1-500" → "SBID9"
const ehEstrangeiroPelaCidade = (fonte, cidade) => {
  if (!FONTES_INTERNACIONAIS.has(baseFonte(fonte))) return false; // só as fontes com inventário internacional
  const c = normCidadeBR(cidade);
  return c.length >= 3 && !CIDADES_BR.has(c);                     // cidade preenchida e não é município BR ⇒ estrangeiro
};
// Sentinela de preço: placeholder que alguns scrapers gravam quando NÃO leram o valor.
// NUNCA armazenar — mostrar R$999.999.999 é falha crítica e perde confiabilidade. Anula
// (o lote fica "sem lance" até o valor ser confirmado no edital).
const SENTINELAS_VALOR = new Set([999999999, 99999999, 9999999999, 111111111, 123456789]);
// MEGA e ZUK gravavam o lance inicial também como avaliação quando o card tinha uma praça só (até 23/12).
// Esse valor antigo não pode ser preservado nem trazido do banco: é cópia do mínimo, não avaliação.
const FONTES_AVAL_COPIA_MINIMO = new Set(['MEGA', 'ZUK']);
export function avaliacaoEraOMinimo(lote, aval) {
  const a = Number(aval) || 0, m = Number(lote?.valor_minimo) || 0;
  return FONTES_AVAL_COPIA_MINIMO.has(lote?.fonte) && a > 0 && m > 0 && Math.abs(a - m) < 0.01;
}
const semSentinela = (v) => (SENTINELAS_VALOR.has(Number(v)) ? null : v);

// ENDEREÇO QUE É RÓTULO DE PRAÇA (08/10, caso do dono: sbid_5027338 exibia "Praça única -, 13").
// O cadastro do leiloeiro põe a praça do LEILÃO no campo de rua (Superbid `location.street`,
// HASTAPUBLICA "Praca Única") e isso ia para a ficha e para o geocode como se fosse logradouro.
// Medido em 08/10: 10 lotes ativos (9 HASTAPUBLICA, 1 SUPERBID). Quando a descrição traz o
// endereço ROTULADO ("Endereço: Rua Rouxinol, nº 315 - …"), ele vence; senão fica vazio —
// "sem endereço" é verdade, "Praça única" é mentira com cara de rua.
const RE_ENDERECO_PRACA = /^\s*pra[çc]a\s+(?:[úu]nica|[12]\s*[ªaº°]?|primeira|segunda)(?![a-zà-ÿ])(?!\s+de\s)/i; // "Praça 1º de Maio" é rua
function enderecoSemRotuloDePraca(endereco, descricao) {
  if (!endereco || !RE_ENDERECO_PRACA.test(String(endereco))) return endereco;
  const m = String(descricao || '').match(/endere[çc]o\s*:?\s*((?:rua|r\.|avenida|av\.|alameda|al\.|travessa|estrada|rodovia|pra[çc]a|largo|via)\s[^.\-–]{3,80}?(?:,\s*(?:n[º°o.]?\s*)?\d+[a-z]?)?)(?=\s*[-–,.]|$)/i);
  return m && !RE_ENDERECO_PRACA.test(m[1]) ? m[1].trim() : null;
}

async function salvarImoveis(imoveis, fonte) {
  if (!imoveis.length) return { salvos: 0, esperados: 0 };
  // Guarda 1: só BRASIL. Descarta estrangeiros / estado inválido ANTES de salvar.
  // Inclui cidade estrangeira da rede Superbid via ehEstrangeiroPelaCidade — roda mesmo com
  // UF preenchida, porque o sufixo extraído pode coincidir com uma UF brasileira de verdade.
  const totalBruto = imoveis.length;
  // 23/09: link de documento embrulhado em login (LEILOFY `/login?redirect=…pdf`) grava o
  // endereço DIRETO do arquivo — senão o espelho e o e-mail ao leiloeiro recebem a tela de login.
  for (const im of imoveis) {
    for (const k of ['link_matricula', 'link_edital', 'link_regras_venda']) if (im[k]) im[k] = urlDiretaDoDocumento(im[k]);
    if (Array.isArray(im.anexos)) im.anexos = im.anexos.map(a => (a?.url ? { ...a, url: urlDiretaDoDocumento(a.url) } : a));
  }
  // 23/09: UF vazia some de /leiloes (invariante `estado_fora_do_padrao`, 96 ativos). Antes de
  // gravar, recupera a UF que a extração perdeu — só com prova do IBGE (ver lib/inferir-uf.mjs).
  // Roda ANTES do filtro de estrangeiro: UF recuperada do texto passa pela mesma guarda.
  let ufRecuperadas = 0;
  for (const im of imoveis) {
    if (/^[A-Za-z]{2}$/.test(String(im.estado || '').trim())) continue;
    const r = inferirUF(im);
    if (!r) continue;
    im.estado = r.uf;
    if (r.cidade && !String(im.cidade || '').trim()) im.cidade = r.cidade;
    ufRecuperadas++;
  }
  if (ufRecuperadas) console.log(`  [${fonte}] UF recuperada em ${ufRecuperadas} lote(s) (texto/cidade conferidos no IBGE).`);
  imoveis = imoveis.filter(im => ehBRouSemUF(im.estado) && !ehEstrangeiroPelaCidade(fonte, im.cidade));
  if (imoveis.length < totalBruto) console.log(`  [${fonte}] ${totalBruto - imoveis.length} lote(s) descartado(s) — fora do Brasil / estado inválido.`);
  // 17/09 (achado ao investigar o crash de hoje): este `return` era um `return;` sem valor —
  // diferente dos outros dois early-return desta função (linha 116 e a de baixo), que devolvem
  // `{ salvos, esperados }`. Quando TODOS os lotes de um bloco de 500 são estrangeiros/UF
  // inválida (aconteceu de verdade com SBID21: 6 de 6 descartados), `salvarEFinalizar` recebia
  // `undefined` em vez do objeto e quebrava em `r.salvos` — Erro fatal, processo encerrado, e
  // TUDO que vem depois na fila (LJUD, BIASI, GRUPOLANCE, ZUK, PESTANA) nunca rodava naquele
  // dia. `imoveis.length` aqui já reflete o filtro, então 0/0 é o valor correto.
  if (!imoveis.length) return { salvos: 0, esperados: 0 };

  // MESCLAGEM de documentos (fix de raiz): o upsert por fonte_id sobrescreve a linha
  // inteira, então o scrape diário APAGAVA os anexos/matrícula capturados fora dele
  // (backfill em jsonb de MEGA/BIASI/Sodré era transitório). Aqui carregamos os docs
  // já existentes e fazemos UNIÃO — o scrape do dia é a fonte da verdade, mas os docs
  // de backfill que ele não traz são preservados. Links de coluna (matrícula/regras)
  // idem: só sobrescreve quando o scrape traz um valor novo.
  const fonteIds = imoveis.map(im => im.fonte_id).filter(Boolean);
  const existentes = new Map();
  for (let i = 0; i < fonteIds.length; i += 150) {
    try {
      const { data, error } = await supabase
        .from('imoveis_leilao')
        .select('fonte_id, anexos, link_matricula, link_regras_venda, link_edital, valor_avaliacao, fotos, estado, cidade, correcao_edital, data_leilao, data_leilao_2, valor_minimo, valor_minimo_2')
        .in('fonte_id', fonteIds.slice(i, i + 150));
      if (error) throw new Error(error.message); // antes o erro do banco passava calado e a linha era regravada sem o que preservar
      for (const r of data || []) existentes.set(r.fonte_id, r);
    } catch (e) { console.log(`  [${fonte}] merge-docs lookup erro: ${String(e.message).slice(0, 80)}`); }
  }

  // ANTI VALUE-BLEEDING (raiz do bug LEILOFY): a MESMA avaliação/área COM CENTAVOS em >=3 lotes
  // de >=2 cidades no MESMO scrape é quase certo um seletor GLOBAL vazando (bloco "destaque"/
  // "relacionados") para vários lotes → anula (melhor "a confirmar" que um número mentiroso).
  const bledSet = (campo) => {
    const m = new Map();
    for (const im of imoveis) {
      const v = Number(im[campo]) || 0;
      if (v > 0 && Math.round(v * 100) % 100 !== 0) {
        const e = m.get(v) || { n: 0, cid: new Set() };
        e.n++; e.cid.add(String(im.cidade || '')); m.set(v, e);
      }
    }
    return new Set([...m].filter(([, e]) => e.n >= 3 && e.cid.size >= 2).map(([v]) => v));
  };
  const avalBled = bledSet('valor_avaliacao');
  const areaBled = bledSet('area_m2');
  const minBled  = bledSet('valor_minimo'); // o preço HEADLINE (lance mín.) também precisa da trava

  const rows = imoveis.map(im => {
    // Guarda 2: anula valores sentinela (placeholder) — nunca vira preço exibido.
    let vMin = semSentinela(im.valor_minimo);
    let vAval = semSentinela(im.valor_avaliacao);
    // TRAVA DE CREDIBILIDADE: avaliação grudada (bleeding) OU que implique desconto >=88% (aval
    // > 8,3x o mínimo — quase sempre mis-read/valor de outro lote) NÃO pode virar "% OFF" falso
    // no card/relatório → vira AUSENTE. Espelha a trava do gerar-analise.js (defesa em 2 camadas).
    if (avalBled.has(Number(vAval))) vAval = 0;
    if (Number(vAval) > 0 && Number(vMin) > 0 && (1 - Number(vMin) / Number(vAval)) >= 0.88) vAval = 0;
    if (minBled.has(Number(vMin))) vMin = 0; // lance mín. grudado (seletor vazando) → melhor "—" que preço mentiroso
    let areaM2 = Number(im.area_m2) || 0;
    if (areaBled.has(areaM2)) areaM2 = 0; // área grudada → melhor 0 (a matrícula/edital corrige)
    // url_lote: sem ele o imóvel NUNCA entra na fila de captura de documentos (bug do MEGA, que
    // só preenchia link_edital). Deriva da página do lote (link_edital http) quando o mapper faltou.
    const urlLote = im.url_lote || (/^https?:\/\//i.test(im.link_edital || '') ? im.link_edital : null);
    // Desconto/viabilidade SÓ com os dois valores presentes (>0). Sem isto, mínimo nulo
    // com avaliação preenchida virava "100% de desconto" (falso).
    const temPar = Number(vAval) > 0 && Number(vMin) > 0;
    const row = {
      ...im,
      tipo: reforcarTipo(im), // choke point: upgrade do balde 'imovel' via categoria-URL/título
      endereco: enderecoSemRotuloDePraca(im.endereco, im.descricao),
      valor_minimo: vMin,
      valor_avaliacao: vAval,
      area_m2: areaM2,
      url_lote: urlLote,
      ativo: true, // coletado agora ⇒ está ativo (reativa lotes que voltaram)
      // Limpa qualquer motivo de supressão anterior (ex.: 'sumiu_da_fonte' de uma rodada em que
      // o lote ficou de fora) — ele voltou a aparecer na fonte, então o motivo velho não vale
      // mais. Nunca toca fonte CEF/HASTA (não passam por este coletor — ver salvarEFinalizar).
      suprimido_motivo: null,
      viavel: temPar ? (1 - vMin / vAval) >= 0.3 : null,
      score_viabilidade: temPar ? Math.min(100, Math.round((1 - vMin / vAval) * 150)) : 30,
      desconto_percentual: temPar ? Math.round((1 - vMin / vAval) * 100) : null,
      atualizado_em: new Date().toISOString(),
    };
    const prev = im.fonte_id ? existentes.get(im.fonte_id) : null;
    if (prev) {
      // União de anexos por ARQUIVO — chave CANÔNICA, não URL completa (novos primeiro;
      // agrega os de backfill que faltaram). Cap 25. Era a raiz do "7x Edital": o CDN
      // do GL/ZUK muda a querystring (?v=/assinatura) a cada visita e a união por URL
      // completa acrescentava o MESMO edital a cada rodada diária. Com a chave canônica,
      // o scrape do dia SUBSTITUI a variante antiga (assinatura expirada = link morto).
      const novos = Array.isArray(im.anexos) ? im.anexos : [];
      const antigos = Array.isArray(prev.anexos) ? prev.anexos : [];
      if (antigos.length) {
        const kDe = (a) => chaveDocCanonica(a?.url) || a?.url || null;
        const vistos = new Set(novos.map(kDe).filter(Boolean));
        const merge = [...novos];
        // 05/10 (pendência 78): o portão `ehDocumento` barra desde 20/09 o link de CATEGORIA da
        // ZUK (".../recebendo-proposta?order=lancamento", tipo 'proposta'), mas a união aqui
        // re-adicionava o anexo VELHO a cada rodada — 29 lotes ZUK ativos o carregavam em 04/10,
        // todos atualizados hoje. Revalida só o tipo 'proposta' herdado (o "Modelo de Proposta"
        // .pdf/.docx de MEGA/HASTAPUBLICA/LJUD passa no portão; medido em 04/10).
        const propostaInvalida = (a) => a?.tipo === 'proposta' && !ehDocumento(a?.url, a?.nome || '', urlLote);
        for (const a of antigos) { if (propostaInvalida(a)) continue; const k = kDe(a); if (k && !vistos.has(k)) { vistos.add(k); merge.push(a); } }
        row.anexos = merge.length ? merge.slice(0, 25) : null;
      }
      // Preserva links de documento do backfill quando o scrape do dia não os traz.
      if (prev.link_matricula && !im.link_matricula) row.link_matricula = prev.link_matricula;
      if (prev.link_regras_venda && !im.link_regras_venda) row.link_regras_venda = prev.link_regras_venda;
      // link_edital idem: o scrape do dia (listagem) muitas vezes NÃO traz o edital (ou traz só a
      // página do lote), enquanto a captura dedicada (ex.: matricula-cef grava o PDF do edital).
      // Sem preservar, o scrape diário zerava o edital capturado → o nº de docs "flutuava" entre
      // rodadas e re-baixava à toa. Agora só sobrescreve quando o dia traz um edital novo.
      if (prev.link_edital && !im.link_edital) row.link_edital = prev.link_edital;
      // UF/cidade (06/10): coleta que veio SEM estado não apaga um estado válido já gravado — seja de
      // rodada anterior que leu, seja correção com prova (sbid_5042538: "Prefeitura Municipal de Santo
      // André", Jardim Irene → SP; o inferirUF recusa com razão, Santo André existe em SP e na PB).
      // Sem isto, a UF corrigida voltava a '' na coleta seguinte e o lote sumia de /leiloes de novo.
      if (!/^[A-Z]{2}$/.test(String(row.estado || '').trim()) && /^[A-Z]{2}$/.test(String(prev.estado || ''))) {
        row.estado = prev.estado;
        if (!String(row.cidade || '').trim() && prev.cidade) row.cidade = prev.cidade;
      }
      // GALERIA (17/09): a API nem sempre traz `fotos` (mesmo ~38% de vazio documentado no
      // backfill de capa abaixo) — sem preservar, o upsert diário apagaria a galeria já
      // capturada num dia anterior sempre que o scrape do dia vier sem `fotos`.
      if ((!Array.isArray(row.fotos) || !row.fotos.length) && Array.isArray(prev.fotos) && prev.fotos.length) row.fotos = prev.fotos;
      // AVALIAÇÃO recuperada FORA do scrape (garantirValores/on-demand leram o edital e
      // corrigiram o banco) não pode ser ZERADA pelo upsert diário: o card da listagem de
      // GL/LJUD/SODRE não traz avaliação (vem 0) e a linha inteira é sobrescrita. Preserva
      // o valor confirmado e mantém desconto/viabilidade coerentes com ele.
      // VALOR CORRIGIDO PELO EDITAL (07/10): o relatório leu o edital e corrigiu o lance que esta
      // coleta tinha trazido errado (rastro em `correcao_edital`: de → para). Se a fonte trouxer DE
      // NOVO o mesmo valor errado (`de`), mantém o corrigido — senão a coleta seguinte desfaz a
      // correção. Se trouxer um valor DIFERENTE do `de`, o site mudou (nova praça, retificação): o
      // site está vivo e vence.
      // 30/12: a 2ª praça conferida no edital segue a mesma regra (lib/correcao-edital.mjs).
      aplicarCorrecaoEdital(row, prev);
      if (Number(row.valor_avaliacao) > 0 && Number(row.valor_minimo) > 0 && row.valor_avaliacao >= row.valor_minimo) {
        row.desconto_percentual = Math.round((1 - row.valor_minimo / row.valor_avaliacao) * 100);
        row.viavel = (1 - row.valor_minimo / row.valor_avaliacao) >= 0.3;
        row.score_viabilidade = Math.min(100, Math.round((1 - row.valor_minimo / row.valor_avaliacao) * 150));
      }
      const avalPrev = Number(prev.valor_avaliacao) || 0;
      if (!(Number(row.valor_avaliacao) > 0) && avalPrev > 0 && !SENTINELAS_VALOR.has(avalPrev) && !avaliacaoEraOMinimo(row, avalPrev)) {
        row.valor_avaliacao = avalPrev;
        const vm = Number(row.valor_minimo) || 0;
        if (vm > 0 && avalPrev >= vm) {
          row.desconto_percentual = Math.round((1 - vm / avalPrev) * 100);
          row.viavel = (1 - vm / avalPrev) >= 0.3;
          row.score_viabilidade = Math.min(100, Math.round((1 - vm / avalPrev) * 150));
        }
      }
    }
    return row;
  });

  // FRAÇÃO IDEAL FORA (decisão do dono, 17/08). Este coletor genérico serve a maioria das
  // fontes e NÃO passa por `checarQualidade` — foi por aqui que entraram 117 dos 120 lotes de
  // parte/fração ideal do acervo (LJUD 53, SUPERBID 21, LEILOFY 13, MEGA 10, GRUPOLANCE 8…).
  // O mesmo `ehFracaoIdeal` do portão compartilhado, para a regra ter UMA definição só: dois
  // regexes equivalentes em arquivos diferentes divergem no primeiro ajuste, e aí a fonte que
  // ficou para trás volta a admitir o que a outra barra.
  const semFracao = rows.filter(r => !ehFracaoIdeal(r));
  const barrados = rows.length - semFracao.length;
  if (barrados) console.log(`  ⛔ ${fonte}: ${barrados} lote(s) de parte/fração ideal barrados (fora do acervo por decisão de negócio)`);

  // ACERVO SÓ IMÓVEL/VEÍCULO (20/09, ampliado 22/09) — mesma régua de scraper-core.mjs/
  // fora_do_acervo_imovel_veiculo() no banco (achado real: fresa de usinagem publicada como
  // terreno via LEILAOBRASIL; depois "236 Cadeiras, Tipo Universitárias" da VIP na Busca).
  // Aplicada aqui NA CAPTURA, não só via limpeza retroativa + qa_invariantes(). Escopo LIMITADO
  // às fontes de FONTES_FORA_DO_ACERVO_VALIDADAS — só entram depois de um diff completo contra
  // TODO o acervo ativo da fonte (0 falso-positivo real). As ~11 fontes que ainda passam por
  // aqui sem validar (MEGA/GRUPOLANCE/ZUK/BIASI/PESTANA/SOLD/SODRE/VENDASGOV/SUPORTE/
  // SBID9/SBID21/WEBLEILOES) tiveram, num teste rápido de 20/09, ~365 candidatos concentrados
  // nelas, quase todos falso-positivo de título mais terso. Ampliar pra elas sem validar
  // repetiria o erro que este mesmo filtro já evitou uma vez.
  const limpos = semFracao.filter(r => !FONTES_FORA_DO_ACERVO_VALIDADAS.has(r.fonte) || !ehForaDoAcervo(r));
  const foraDoAcervo = semFracao.length - limpos.length;
  if (foraDoAcervo) console.log(`  ⛔ ${fonte}: ${foraDoAcervo} lote(s) fora do acervo (nem imóvel nem veículo) barrados`);

  if (!limpos.length) { console.log(`  ${fonte}: nada a salvar após o filtro.`); return { salvos: 0, esperados: 0 }; }

  const { error } = await supabase
    .from('imoveis_leilao')
    .upsert(limpos, { onConflict: 'fonte_id', ignoreDuplicates: false });

  // O ERRO PRECISA SUBIR (18/08). Antes ele virava só um console.error e a função não devolvia
  // nada — quem chama seguia como se tivesse gravado, e o sweep logo abaixo desativava a fonte
  // inteira com base no que foi COLETADO. Ver salvarEFinalizar.
  if (error) { console.error(`  Erro ao salvar ${fonte}:`, error.message); return { salvos: 0, esperados: limpos.length }; }
  console.log(`  ✅ ${fonte}: ${limpos.length} imóveis salvos`);
  return { salvos: limpos.length, esperados: limpos.length };
}

// Salva em blocos (ver BLOCO abaixo) e desativa os obsoletos da fonte (lotes que saíram do
// ar). Trava de segurança: só desativa se a coleta foi saudável (>50), para um
// erro de rede não zerar o acervo. Retorna a quantidade coletada.
// O que a GRAVAÇÃO conseguiu por fonte nesta execução (22/10): a saúde media o COLETADO e carimbava
// "ok" com 2 de 3 upserts caindo em timeout — o monitor nunca viu os 900 lotes congelados do SUPERBID.
const gravacaoPorFonte = new Map();

async function salvarEFinalizar(imoveis, fonte) {
  // Captura automática do e-mail do leiloeiro (11/09) — best-effort, usa qualquer URL real já
  // coletada nesta rodada; nunca lança e nunca atrasa a coleta por mais que o timeout interno
  // (10s). Ver scripts/_contato-leiloeiro.mjs.
  const urlAmostra = imoveis.find(i => i.url_lote)?.url_lote || imoveis.find(i => i.link_edital)?.link_edital;
  if (urlAmostra) await capturarContatoSeAusente(supabase, fonte, urlAmostra);

  const runStart = new Date().toISOString();
  // CARÊNCIA DO SWEEP (17/11, #510). O sweep desligava todo lote que não veio NESTA listagem. Listagem que oscila
  // entre rodadas (leilão que vem 108 de 129 lotes, 2ª coleta do prazo curto lendo outro recorte que a do diário)
  // virava lote VIVO fora da vitrine até a rodada seguinte: em 17/11, FRAZAO frazao_44137..44139 (praça 09/12) foram
  // coletados às 17:27 e desligados às 19:55; havia 441 SUPERBID, 207 ZUK, 183 FRAZAO e 90 LJUD com praça futura
  // desligados como sumiu_da_fonte. Agora só sai quem também não foi visto nas últimas SWEEP_CARENCIA_H horas — a
  // mesma ideia do `sumidoDias` do motor (ausente em várias rodadas seguidas). Custo: lote que saiu de verdade fica
  // até ~36 h a mais; o que tem praça vencida continua saindo pela limpeza por data.
  const CARENCIA_H = Math.max(0, Number(process.env.SWEEP_CARENCIA_H ?? 36));
  const corteSweep = new Date(Date.parse(runStart) - CARENCIA_H * 3600e3).toISOString();
  // LEILÃO NEGATIVO FICA 15 DIAS (23/09) — ver o sweep abaixo. Mesmo filtro nos dois lugares.
  const janelaNegativo = new Date(Date.now() - 15 * 864e5).toISOString();
  const ORFILTRO_VARRIVEL = `resultado_leilao.is.null,resultado_leilao.eq.vendido,resultado_apurado_em.is.null,resultado_apurado_em.lt.${janelaNegativo}`;
  // Tamanho do acervo ATIVO antes da rodada — base da trava de proporção do sweep (abaixo).
  // SÓ O QUE O SWEEP PODE TOCAR (24/10, #277): contava também o "sem lance" retido pela janela de 15 dias, que
  // o site já não lista e o sweep nunca desliga. Na VIP eram 74 de 95 ativos: gravava 39 (tudo que o site tem),
  // 39 < 95 × 0,5, e o sweep era PULADO todo dia — o lote que saiu do site sem apuração ficava ativo. O
  // denominador da trava tem que ser a mesma população que o numerador pode cobrir — ver lib/sweep-trava.mjs.
  // TENANT PROTEGIDO (26/10): fonte multi-tenant marca em `imoveis.sweepProtegidos` o prefixo de fonte_id de cada
  // tenant (ou leilão) que falhou / veio cortado / veio vazio com acervo no banco — ver coletarPorTenant. O sweep e a
  // trava de proporção olham só o RESTO da fonte; o acervo do tenant protegido fica como está até a rodada dele valer.
  const protegidos = Array.isArray(imoveis.sweepProtegidos) ? [...new Set(imoveis.sweepProtegidos)] : [];
  const semProtegidos = (q) => { for (const p of protegidos) q = q.not('fonte_id', 'like', likePrefixo(p)); return q; };
  const { count: ativosAntes, error: eAtivos } = await semProtegidos(supabase
    .from('imoveis_leilao').select('id', { count: 'exact', head: true })
    .eq('fonte', fonte).eq('ativo', true));
  const { count: varriveisAntes, error: eVarr } = await semProtegidos(supabase
    .from('imoveis_leilao').select('id', { count: 'exact', head: true })
    .eq('fonte', fonte).eq('ativo', true).or(ORFILTRO_VARRIVEL));
  // Tamanho recente da fonte: mediana do total das últimas rodadas sadias (antes desta). Ilegível ⇒ null
  // ⇒ a trava volta à régua antiga (todo o acervo ativo), que é a mais conservadora.
  const { data: saudeRecente, error: eHist } = await supabase.from('fonte_saude').select('total')
    .eq('fonte', fonte).eq('status', 'ok').lt('executado_em', runStart).order('executado_em', { ascending: false }).limit(7);
  if (eHist || eVarr) console.error(`  ${fonte}: histórico/varríveis ilegível (${(eHist || eVarr).message}) — trava do sweep na régua antiga.`);
  const totalRecente = (eHist || eVarr) ? null : medianaTotais(saudeRecente);
  if (eAtivos) console.error(`  ${fonte}: não consegui contar o acervo ativo (${eAtivos.message}) — sweep será pulado.`);
  let salvos = 0, esperados = 0;
  // BLOCOS DE 100, E O QUE ESTOURA SE DIVIDE (22/10). Eram blocos de 500: com ~35 gatilhos BEFORE por
  // linha em imoveis_leilao, 500 linhas não cabem nos 8 s do statement_timeout — 2 de 3 blocos do
  // SUPERBID caíam em 57014 todo dia e só o último gravava. Medido em 22/10: SUPERBID 902 de 1.027
  // ativos sem regravar há 3+ dias (coletados 1.128), GRUPOLANCE 342 de 342, ZUK 672, MEGA 242,
  // PESTANA 247 — preço, data e documento congelados, e o sweep pulado (gravouTudo falso) deixava
  // lote vendido ativo. Bloco que ainda assim falhar é partido ao meio até 25 linhas.
  const BLOCO = Math.max(25, Number(process.env.SALVAR_BLOCO || 100));
  async function gravarBloco(lote, de) {
    const r = await salvarImoveis(lote, `${fonte} ${de + 1}-${de + lote.length}`);
    if (r.salvos === r.esperados || lote.length <= 25) return r;
    const meio = Math.ceil(lote.length / 2);
    console.log(`  ↻ ${fonte}: bloco de ${lote.length} não gravou — tentando em 2 de ${meio}`);
    const a = await gravarBloco(lote.slice(0, meio), de);
    const b = await gravarBloco(lote.slice(meio), de + meio);
    return { salvos: a.salvos + b.salvos, esperados: a.esperados + b.esperados };
  }
  for (let i = 0; i < imoveis.length; i += BLOCO) {
    const r = await gravarBloco(imoveis.slice(i, i + BLOCO), i);
    salvos += r.salvos; esperados += r.esperados;
  }
  // O GATE OLHA O GRAVADO, NÃO O COLETADO (18/08). `imoveis.length > 50` mede o que o scrape
  // BAIXOU; o sweep abaixo desativa tudo que não foi tocado nesta rodada. Se os upserts
  // falharem, nada é tocado — e a condição, apoiada no número errado, mandava desativar o
  // acervo INTEIRO da fonte. Este coletor serve MEGA, SUPERBID, LJUD, GRUPOLANCE, ZUK, BIASI e
  // PESTANA: o grosso do acervo fora da CEF, em uma única chamada.
  //
  // `esperados` exclui de propósito os lotes barrados por fração ideal — esses NÃO foram
  // gravados por decisão de negócio, e é correto que o sweep os aposente.
  const gravouTudo = salvos === esperados;
  gravacaoPorFonte.set(fonte, { salvos, esperados });
  if (!gravouTudo) {
    console.error(`  🛑 ${fonte}: sweep PULADO — gravou ${salvos} de ${esperados}. Desativar aqui aposentaria lote por falha nossa.`);
  }
  // COLETA PARCIAL NÃO APOSENTA NINGUÉM (23/09). Em 20/09 a API da Superbid cortou a
  // paginação na página 3 ("Failed to fetch" — provável rate limit mascarado pelo CORS do
  // fetch no navegador): 200 de 1.452 coletados, acima do piso de 50, e o sweep desativou
  // 1.219 lotes — 1.153 com leilão AINDA POR VIR. O piso absoluto não enxerga isso; duas
  // travas agora: (a) o coletor avisou que parou por falha (`coletaParcial`); (b) a rodada
  // gravou menos da METADE do que estava ativo. Queda grande legítima só atrasa a saída:
  // a limpeza por data do leilão continua aposentando o que venceu.
  const trava = travaDoSweep({ salvos, coletados: imoveis.length, varriveisAntes, ativosAntes, totalRecente });
  const metadeDoAcervo = trava.bloqueado;
  const demaisProtegidos = protegidos.length > MAX_PROTEGIDOS;
  // FONTE PEQUENA COM ENUMERAÇÃO PROVADA (19/12, #730): a DILSONMOREIRA tinha 2 abertos na loja e 16 ativos aqui; a
  // trava de 50% e o piso de 3 impediam a saída dos 14 que sumiram. Quando o coletor PROVA que leu o catálogo inteiro
  // (total da API = lidos, sem página falha), a lista curta é a verdade — as outras travas continuam valendo.
  const enumeracaoProvada = imoveis.enumeracaoCompleta === true && !imoveis.coletaParcial;
  const sweepBloqueado = imoveis.coletaParcial || eAtivos || (metadeDoAcervo && !enumeracaoProvada) || demaisProtegidos;
  // PISO DO SWEEP (22/10, #277): era `salvos > 50` fixo — fonte pequena (TOTALLEILOES 10, CALIL…) nunca
  // desligava o lote que saiu do site. O que protege contra lista ruim é o freio RELATIVO (metadeDoAcervo)
  // e a coleta parcial; o piso absoluto só evita varrer por 1–2 lotes soltos.
  const SWEEP_MIN = enumeracaoProvada ? 1 : 3;
  if (sweepBloqueado && gravouTudo && salvos >= SWEEP_MIN) {
    const pq = imoveis.coletaParcial ? `coleta parcial (${imoveis.coletaParcial})`
      : eAtivos ? 'acervo ativo não pôde ser contado'
      : demaisProtegidos ? `${protegidos.length} tenants/leilões falharam nesta rodada`
      : trava.motivo;
    console.error(`  🛑 ${fonte}: sweep PULADO — ${pq}. Desativar aqui aposentaria lote que a fonte ainda tem.`);
  }
  if (salvos >= SWEEP_MIN && gravouTudo && !sweepBloqueado) {
    // suprimido_motivo: registra POR QUE saiu de circulação — sumiu desta coleta (delisted,
    // vendido antes da praça, etc.). Sem isto o banco não distinguia "a fonte tirou do ar" de
    // "nós falhamos em coletar" para NENHUM lote destas fontes (0 de 2892 preenchidos no ZUK,
    // medido em 03/09). Nunca atinge CEF/HASTA (fora deste coletor — ver reconciliar_gemeos_hasta_cef).
    // LEILÃO NEGATIVO FICA 15 DIAS (23/09). Lote encerrado sai da vitrine da fonte (a SUPERBID só
    // lista oferta ABERTA) — então todo "sem lance" apurado era desligado aqui na coleta
    // seguinte (186 de 186 SUPERBID invisíveis). Mesma janela de desativar_leiloes_encerrados():
    // sem_lance/indeterminado apurado há < 15 dias continua ativo, para a proposta de compra.
    // PROVA DE VIDA (15/11, #428): fonte que sabe o acervo inteiro (ZUK: mapa da listagem) marca `vivosNaFonte`. Aí o
    // sweep lê os candidatos, tira os vivos e desliga por id — lote no mapa nunca sai como "sumiu da fonte".
    let error = null, count = 0, poupados = 0;
    if (imoveis.vivosNaFonte?.size) {
      // Fração ideal barrada nesta rodada continua saindo (decisão do dono, 17/08) mesmo estando no mapa.
      for (const im of imoveis) if (ehFracaoIdeal(im)) imoveis.vivosNaFonte.delete(im.fonte_id);
      const { data: cand, error: eCand } = await semProtegidos(supabase
        .from('imoveis_leilao').select('id, fonte_id')
        .eq('fonte', fonte).eq('ativo', true).lt('atualizado_em', corteSweep).or(ORFILTRO_VARRIVEL)).limit(5000);
      if (eCand) error = eCand;
      else {
        const r = semOsVivos(cand, imoveis.vivosNaFonte);
        poupados = r.poupados;
        for (let i = 0; i < r.varrer.length && !error; i += 200) {
          const ids = r.varrer.slice(i, i + 200).map((c) => c.id);
          const { data: feitos, error: eUp } = await supabase.from('imoveis_leilao')
            .update({ ativo: false, suprimido_motivo: 'sumiu_da_fonte' }).in('id', ids).eq('ativo', true).select('id');
          if (eUp) error = eUp; else count += feitos?.length || 0;
        }
      }
    } else {
      ({ error, count } = await semProtegidos(supabase
        .from('imoveis_leilao')
        .update({ ativo: false, suprimido_motivo: 'sumiu_da_fonte' }, { count: 'exact' })
        .eq('fonte', fonte)
        .eq('ativo', true)
        .lt('atualizado_em', corteSweep)
        .or(ORFILTRO_VARRIVEL)));
    }
    if (error) console.error(`  Erro ao desativar ${fonte} obsoletos:`, error.message);
    else console.log(`  🔻 ${fonte}: ${count ?? 0} lotes obsoletos desativados${poupados ? ` · ${poupados} poupados (vivos no mapa da fonte)` : ''}${protegidos.length ? ` (${protegidos.length} tenant(s)/leilão(ões) protegidos: ${protegidos.slice(0, 8).join(', ')})` : ''}`);
  } else if (gravouTudo && salvos < SWEEP_MIN) {
    console.log(`  ⚠️ ${fonte} gravou ${salvos} (< ${SWEEP_MIN}) — pulando desativação por segurança`);
  }
  return imoveis.length;
}

// ─── ESTEIRA + VALIDAÇÃO + SAÚDE ──────────────────────────────────────────────
// Critérios mínimos de qualidade por fonte. A coleta só é considerada "válida"
// se atinge o volume mínimo E os percentuais de campos essenciais (valor, UF,
// link do edital). Serve tanto para a esteira (tentar próxima estratégia se a
// atual reprovar) quanto para o monitor de regressão.
const CRITERIOS = {
  MEGA:     { min: 80,  valor: 0.85, uf: 0.55, link: 0.9 },
  SUPERBID: { min: 300, valor: 0.80, uf: 0.45, link: 0.9 },
  SOLD:     { min: 20,  valor: 0.80, uf: 0.45, link: 0.9 },
  ZUK:      { min: 150, valor: 0.85, uf: 0.55, link: 0.9 },
  SODRE:    { min: 10,  valor: 0.80, uf: 0.40, link: 0.9 },
  FRAZAO:   { min: 40,  valor: 0.85, uf: 0.55, link: 0.9 },
  LJUD:     { min: 200, valor: 0.85, uf: 0.55, link: 0.9 },
  // Imóveis da União (SPU/SERPRO): inventário pequeno e sazonal por sala (o leilão
  // pode ter poucas dezenas); min baixo para não marcar "degradado" à toa.
  VENDASGOV:{ min: 3,   valor: 0.60, uf: 0.60, link: 0.9 },
  // Pestana: cidade/UF às vezes só no texto da descrição (uf mais frouxo).
  PESTANA:  { min: 15,  valor: 0.75, uf: 0.40, link: 0.85 },
  // Biasi: server-rendered; cidade/UF no título ("… - Cidade/UF"), valor e link fortes.
  BIASI:    { min: 30,  valor: 0.85, uf: 0.55, link: 0.9 },
  // Leilão VIP: server-rendered; cidade/UF vêm limpos do .anc-local, valor e link fortes.
  VIP:      { min: 20,  valor: 0.85, uf: 0.55, link: 0.9 },
  // Leilotech: plataforma white-label de vários leiloeiros (GraphQL). Cloudflare
  // intermitente → volume varia; min baixo para não marcar degradado à toa.
  LEILOTECH:{ min: 15,  valor: 0.70, uf: 0.45, link: 0.9 },
  // Suporte Leilões: plataforma white-label server-rendered (/buscador?categoria=2).
  SUPORTE:  { min: 10,  valor: 0.80, uf: 0.50, link: 0.9 },
  // Grupo Lance: server-rendered, catálogo grande; cidade/UF fortes (card-locality).
  GRUPOLANCE:{ min: 50, valor: 0.85, uf: 0.60, link: 0.9 },
  // Sub-portais da rede Superbid (inventário pequeno, leiloeiro real vem no campo
  // `store` de cada oferta). Portal 9 ~72, portal 21 ~39 imóveis abertos.
  SBID9:    { min: 5,   valor: 0.80, uf: 0.40, link: 0.9 },
  SBID21:   { min: 5,   valor: 0.80, uf: 0.40, link: 0.9 },
  // Total Leilões (loja 16091 da mesma rede): 8 imóveis estáveis de 10/10 a 30/10 e 'degradado' TODO dia só pelo
  // piso _default de 10 (30/10). Queda real continua pega pela comparação com a execução anterior.
  TOTALLEILOES: { min: 5, valor: 0.80, uf: 0.40, link: 0.9 },
  // Dilson Moreira (loja 16253) e JMF (loja 16060), mesma rede: a API da loja tinha 2 imóveis abertos em cada uma em
  // 13/12 (o resto é veículo) — o piso _default de 10 os deixava 'degradado' todo dia com a coleta certa. Queda real
  // segue pega pela comparação com a execução anterior.
  DILSONMOREIRA: { min: 1, valor: 0.80, uf: 0.40, link: 0.9 },
  JMFLEILOES:    { min: 1, valor: 0.80, uf: 0.40, link: 0.9 },
  // WebLeilões: inventário de imóveis pequeno (poucas dezenas); cidade/UF vêm do texto
  // do card e do slug — critérios brandos para não marcar "degradado" à toa.
  WEBLEILOES:{ min: 5,  valor: 0.60, uf: 0.45, link: 0.9 },
  _default: { min: 10,  valor: 0.70, uf: 0.40, link: 0.8 },
};

// metricasColeta vem de _saude-fonte.mjs (28/10). A cópia local contava link só por `link_edital` e foto só
// por `link_foto`: no LJUD (link_edital = PDF do edital, nem todo lote tem; url_lote = página do lote, todos
// têm) o portão marcava "link 0.54<0.9" e a fonte vivia degradada com 100% dos lotes com link no acervo.

// Portão de qualidade: confirma que a coleta dá acesso real aos lotes com os
// campos que importam (valor/UF/edital). Retorna {ok, metricas, motivo}.
function validarColeta(imoveis, fonte) {
  const c = CRITERIOS[fonte] || CRITERIOS._default;
  const m = metricasColeta(imoveis);
  const falhas = [];
  if (m.n < c.min)              falhas.push(`total ${m.n}<${c.min}`);
  if (m.valor_pct < c.valor)    falhas.push(`valor ${m.valor_pct}<${c.valor}`);
  if (m.uf_pct < c.uf)          falhas.push(`uf ${m.uf_pct}<${c.uf}`);
  if (m.link_pct < c.link)      falhas.push(`link ${m.link_pct}<${c.link}`);
  return { ok: falhas.length === 0, metricas: m, motivo: falhas.join('; ') };
}

// Esteira: tenta cada estratégia na ordem; a 1ª que PASSA na validação vence.
// Se nenhuma passar, retorna a de maior volume (melhor esforço, degradado).
async function coletarComEsteira(fonte, estrategias) {
  let melhor = { imoveis: [], estrategia: null, validacao: validarColeta([], fonte) };
  for (const { nome, fn } of estrategias) {
    let imoveis = [];
    try { imoveis = (await fn()) || []; }
    catch (e) { console.log(`  [${fonte}] estratégia "${nome}" erro: ${String(e.message).slice(0, 90)}`); }
    const validacao = validarColeta(imoveis, fonte);
    console.log(`  [${fonte}] "${nome}": ${imoveis.length} imóveis — ${validacao.ok ? 'VÁLIDO ✅' : 'reprovado (' + validacao.motivo + ')'}`);
    if (imoveis.length > melhor.imoveis.length) melhor = { imoveis, estrategia: nome, validacao };
    if (validacao.ok) return { imoveis, estrategia: nome, validacao };
  }
  return melhor;
}

// Registra a saúde da coleta (1 linha por fonte por execução) e compara com a
// execução anterior para detectar regressão (queda >50% ou zeragem). O alerta
// por e-mail é disparado pelo cron /api/monitor-fontes-cron, que lê esta tabela.
// `enumerados` = quanto a FONTE declara ter, independente de quanto nós aprovamos. Este
// registrarSaude (o do puppeteer) simplesmente DESCARTAVA o campo — por isso as 24 fontes daqui
// aparecem com `enumerados: null`, enquanto as do motor o preenchem desde 17/08.
// Isso importa porque `fonte_regressao_suspeita()` e `fonte_baseline_aprendida()` passaram a ler
// `coalesce(nullif(enumerados,0), total)` (29/08): sem o campo, uma fonte que declara ter 1 lote
// e aprova 0 (VENDASGOV: o único imóvel está VENDIDO) é acusada de `zerou`, quando o zero é a
// resposta correta. Com o campo, o alarme para de disparar — e não por complacência: passa a
// comparar o TAMANHO DA FONTE contra o piso da fonte, que é o que ele sempre quis medir.
// ⚠️ Isto NÃO esconde coletor quebrado: enumerar 300 e aprovar 0 continua virando `status:
// falhou` aqui e "queda vs anterior" abaixo. O que muda é só o alarme de REGRESSÃO DA FONTE,
// que é outra pergunta.
async function registrarSaude(fonte, imoveis, estrategia, validacao) {
  const m = validacao?.metricas || metricasColeta(imoveis);
  const enumerados = Number.isFinite(Number(validacao?.enumerados)) ? Number(validacao.enumerados) : null;
  let status = 'ok', motivo = validacao?.motivo || '';
  // `vazioLegitimo` (13/12): o coletor PROVOU que a fonte não tem o que vender (ex.: VendasGov com tudo vendido) —
  // zero verdadeiro não é 'falhou'. Só o coletor que conferiu a causa pode passar isto.
  if (!m.n && validacao?.vazioLegitimo) { status = 'vazio'; motivo = [validacao.vazioLegitimo, motivo].filter(Boolean).join('; '); }
  else if (!m.n) status = 'falhou';
  else if (!validacao?.ok) status = 'degradado';
  // Coleta que o próprio coletor sabe PARCIAL não pode entrar no histórico como "ok" (06/10):
  // o piso aprendido (fonte_baseline_aprendida) só usa runs saudáveis, e um parcial carimbado de
  // saudável rebaixaria o "normal" da fonte — o monitor passaria a aceitar o buraco.
  if (imoveis?.coletaParcial) {
    if (status === 'ok') status = 'degradado';
    motivo = [motivo, `coleta parcial (${imoveis.coletaParcial})`].filter(Boolean).join('; ');
  }
  // Tenant protegido do sweep (26/10) também é coleta parcial — só que de UM pedaço da fonte.
  if (imoveis?.tenantsParciais) {
    if (status === 'ok') status = 'degradado';
    motivo = [motivo, `coleta parcial de tenant (${String(imoveis.tenantsParciais).slice(0, 300)})`].filter(Boolean).join('; ');
  }
  const grav = gravacaoPorFonte.get(fonte);
  if (grav && grav.salvos < grav.esperados) {
    if (status === 'ok') status = 'degradado';
    motivo = [motivo, `gravou ${grav.salvos} de ${grav.esperados} (upsert falhou — ver log)`].filter(Boolean).join('; ');
  }
  try {
    const { data: ant } = await supabase.from('fonte_saude')
      .select('total,enumerados').eq('fonte', fonte).order('executado_em', { ascending: false }).limit(1).maybeSingle();
    // Compara ENUMERADOS quando os dois lados têm — espelha o `usaEnum` de _saude-fonte.mjs.
    // Sem isso, a fonte que declara 1 e aprova 0 acusaria "queda" contra o total anterior.
    const usaEnum = enumerados != null && Number(ant?.enumerados) > 0;
    const atual = usaEnum ? enumerados : m.n;
    const anterior = usaEnum ? Number(ant.enumerados) : Number(ant?.total || 0);
    if (anterior > 0 && atual < anterior * 0.5) {
      if (status === 'ok') status = 'degradado';
      motivo = [motivo, `queda vs anterior (${usaEnum ? 'listados' : 'coletados'} ${atual}<${anterior})`].filter(Boolean).join('; ');
      console.log(`  ⚠️ [${fonte}] REGRESSÃO: caiu de ${anterior} para ${atual}`);
    }
    await supabase.from('fonte_saude').insert({
      fonte, total: m.n, enumerados, estrategia: estrategia || null,
      uf_pct: m.uf_pct, valor_pct: m.valor_pct, link_pct: m.link_pct, foto_pct: m.foto_pct,
      status, motivo: motivo || null,
    });
    // Auto-aprendizado (Passo 1b): refresca a qualidade na base de conhecimento —
    // upsert parcial preserva os campos ricos curados (plataforma/url_lote/etc.).
    try {
      const q = Number((((m.foto_pct || 0) + (m.valor_pct || 0) + (m.link_pct || 0)) / 3).toFixed(3));
      await supabase.from('leiloeiro_conhecimento').upsert(
        { fonte, qualidade: q, atualizado_em: new Date().toISOString() }, { onConflict: 'fonte' });
    } catch { /* base de conhecimento é opcional */ }
  } catch (e) { console.log(`  [${fonte}] registrarSaude erro: ${String(e.message).slice(0, 80)}`); }
  return { status, motivo, metricas: m };
}

// ─── INTERCEPTADOR DE REDE ────────────────────────────────────────────────────

async function capturarRespostasJSON(page, urlAlvo, { waitSelector, timeout = 20000 } = {}) {
  const respostas = [];

  page.on('response', async (response) => {
    const url = response.url();
    const contentType = response.headers()['content-type'] || '';
    if (!contentType.includes('json')) return;
    // Ignora recursos pequenos (tracking, analytics)
    try {
      const text = await response.text();
      if (text.length < 100) return;
      const data = JSON.parse(text);
      respostas.push({ url, data });
    } catch {}
  });

  await page.goto(urlAlvo, { waitUntil: 'networkidle2', timeout });

  if (waitSelector) {
    try { await page.waitForSelector(waitSelector, { timeout: 8000 }); } catch {}
  }

  // Aguarda mais um pouco para requests tardios
  await new Promise(r => setTimeout(r, 3600));

  return respostas;
}

// ─── MEGA LEILÕES ─────────────────────────────────────────────────────────────
// Estrutura validada contra HTML real (debug_fetch): a listagem é renderizada no
// servidor. Cada card é <div data-key="ID"><div class="card open">...; "open" =
// ATIVO (lotes encerrados não têm a classe "open"). Paginação: ?pagina=N (sem
// filtro de estado = varre TODOS os imóveis). Campos: .card-title (título +
// "X m²"), .card-price (1ª praça ≈ avaliação), .card-instance-value (valor por
// praça → menor = piso/lance mínimo), .card-locality[title]="Cidade, UF",
// .card-instance-title (Judicial/Extrajudicial), .card-status, datas de praça,
// categoria no path do href → tipo.

const MEGA_CAT_TIPO = {
  'apartamentos': 'apartamento',
  'casas': 'casa',
  'terrenos-e-lotes': 'terreno',
  'comerciais': 'comercial',
  'salas-comerciais': 'comercial',
  'lojas': 'comercial',
  'galpoes': 'comercial',
  'predios': 'comercial',
  'conjuntos-comerciais': 'comercial',
  'vagas-de-garagem': 'comercial',
  'hoteis': 'comercial',
  'imoveis-rurais': 'rural',
  'fazendas': 'rural',
  'sitios-e-chacaras': 'rural',
};

// Extrai os cards ATIVOS de uma página da listagem (executado no contexto do navegador)
async function coletarMegaPagina(page) {
  return await page.evaluate(() => {
    const norm = s => (s || '').replace(/\s+/g, ' ').trim();
    const toNum = s => {
      const m = (s || '').match(/(\d[\d.]*,\d{2})/);
      return m ? parseFloat(m[1].replace(/\./g, '').replace(',', '.')) : 0;
    };
    const parseData = txt => {
      const m = (txt || '').match(/(\d{2})\/(\d{2})\/(\d{4})(?:[^\d]*(\d{2}):(\d{2}))?/);
      if (!m) return null;
      return `${m[3]}-${m[2]}-${m[1]}T${m[4] || '00'}:${m[5] || '00'}:00-03:00`;
    };
    const out = [];
    document.querySelectorAll('div[data-key]').forEach(cont => {
      const card = cont.querySelector('.card');
      if (!card) return;
      // Somente ATIVOS: "open" (em praça) e "waiting" (leilão ainda por vir) — 22/10 (#275): só "open"
      // entrava, e os 231 de 610 "waiting" (judicial com 1ª/2ª praça marcadas, valor, cidade) nunca chegavam
      // ao acervo. Encerrado/arrematado/vendido continua fora pelo status escrito, abaixo.
      if (!card.classList.contains('open') && !card.classList.contains('waiting')) return;
      const status = norm(card.querySelector('.card-status')?.textContent).toLowerCase();
      if (status.includes('encerrad') || status.includes('arrematad') || status.includes('vendido')) return;

      const a = card.querySelector('a.card-title') || card.querySelector('a.card-image') || card.querySelector('a[href]');
      const href = (a?.href || '').split('?')[0];
      if (!href) return;

      const valores = Array.from(card.querySelectorAll('.card-instance-value'))
        .map(el => toNum(el.textContent)).filter(v => v > 0);
      const cardPrice = toNum(card.querySelector('.card-price')?.textContent);
      if (cardPrice > 0) valores.push(cardPrice);

      // datas das praças → escolhe a próxima data futura (a que poderemos participar)
      const datas = Array.from(card.querySelectorAll('[class*="instance-date"]'))
        .map(el => parseData(el.textContent)).filter(Boolean).sort();
      const agora = new Date().toISOString();
      const dataLeilao = datas.find(d => d >= agora) || datas[0] || null;

      // PRAÇAS EMPARELHADAS (1ª/2ª) — regra do dono: "quando há próxima praça, trazer as datas E
      // valores". Cada bloco .card-instance carrega título ("1ª Praça"), valor e data DA MESMA
      // praça. ADITIVO e DEFENSIVO: se a estrutura não existir, `pracas` fica [] e o mapeamento
      // segue o fluxo antigo (valores/dataLeilao) — zero regressão de captura.
      const pracas = Array.from(card.querySelectorAll('.card-instance')).map(ci => {
        const dEl = ci.querySelector('[class*="instance-date"]');
        return {
          titulo: norm(ci.querySelector('.card-instance-title')?.textContent) || '',
          valor: toNum(ci.querySelector('.card-instance-value')?.textContent),
          data: dEl ? parseData(dEl.textContent) : null,
        };
      }).filter(p => p.valor > 0);

      out.push({
        id: cont.getAttribute('data-key'),
        href,
        titulo: norm(card.querySelector('.card-title')?.textContent),
        numero: norm(card.querySelector('.card-number')?.textContent),
        localidade: card.querySelector('.card-locality')?.getAttribute('title')
          || norm(card.querySelector('.card-locality')?.textContent),
        instTitle: norm(card.querySelector('.card-instance-title')?.textContent),
        valores,
        pracas,
        dataLeilao,
        foto: card.querySelector('.card-image')?.getAttribute('data-bg')
          || card.querySelector('img')?.getAttribute('src') || null,
      });
    });
    return out;
  });
}

export function mapearMega(c) {
  const valores = (c.valores || []).filter(v => v > 0);
  if (!valores.length) return null;
  const valMin = Math.min(...valores);    // última praça = piso/lance mínimo
  // 1ª praça ≈ avaliação SÓ quando o card mostra mais de um valor (23/12). Com praça única (leilão de banco,
  // 2º leilão), max = min e a avaliação saía igual ao lance inicial: 3.890 de 5.610 lotes. Caso conferido:
  // Araraquara x132314, card R$ 72.500, "Valor de Avaliação R$ 582.000,00" na página do lote. Sem o 2º
  // valor, a avaliação fica 0 e `enriquecerDocumentosLote` a lê da página (extrairAvaliacaoHtml).
  const valAval = Math.max(...valores) > valMin ? Math.max(...valores) : 0;
  if (!valMin) return null;

  // 2ª PRAÇA (ADITIVO): com as praças emparelhadas, guardamos a OUTRA praça (a que não é o
  // lance mínimo já em valor_minimo) + a data dela em valor_minimo_2/data_leilao_2, para o
  // detalhe do imóvel e o relatório exibirem/projetarem sobre as duas praças. NÃO mexemos em
  // valor_avaliacao/valor_minimo/data_leilao (min/max/próxima) → desconto e filtros do catálogo
  // ficam idênticos; o relatório escolhe a praça mais descontada lendo as duas colunas.
  let valorMinimo2 = null, dataLeilao2 = null;
  try {
    const ps = (c.pracas || []).filter(p => p && p.valor > 0);
    if (ps.length >= 2) {
      const ord = [...ps].sort((a, b) => a.valor - b.valor); // asc: [mais barata, ..., mais cara]
      const maisBarata = ord[0], outra = ord[ord.length - 1];
      if (outra.valor > maisBarata.valor) { valorMinimo2 = outra.valor; dataLeilao2 = outra.data || null; }
    }
  } catch { /* aditivo: nunca quebra a captura */ }

  let cidade = '', estado = '';
  const loc = (c.localidade || '').match(/^(.*?),?\s*([A-Z]{2})\s*$/);
  if (loc) { cidade = loc[1].trim(); estado = loc[2]; }
  if (!estado) {
    const ufPath = (c.href.match(/\/imoveis\/[a-z-]+\/([a-z]{2})\//) || [])[1];
    if (ufPath) estado = ufPath.toUpperCase();
  }

  const categoria = (c.href.match(/\/imoveis\/([a-z-]+)\//) || [])[1] || '';
  const tipo = MEGA_CAT_TIPO[categoria] || normalizarTipo(c.titulo);
  const areaM = (c.titulo || '').match(/(\d[\d.,]*)\s*m[²2]/i); // número inteiro ("1.302,50m²"), não o pedaço depois do milhar
  const area = areaM ? numeroArea(areaM[1]) : 0;
  const modalidade = /judicial/i.test(c.instTitle) && !/extra/i.test(c.instTitle)
    ? 'judicial' : (/extra/i.test(c.instTitle) ? 'extrajudicial'
    : (/judicial/i.test(c.titulo) ? 'judicial' : 'extrajudicial'));

  return {
    fonte: 'MEGA',
    fonte_id: `mega_${c.id}`,
    titulo: (c.titulo || `Imóvel Mega ${estado}`).slice(0, 160),
    tipo,
    modalidade,
    estado,
    cidade: toTitleCase(cidade),
    bairro: '',
    endereco: '',
    valor_avaliacao: valAval,
    valor_minimo: valMin,
    valor_minimo_2: valorMinimo2,
    data_leilao_2: dataLeilao2,
    area_m2: area || 0,
    descricao: [c.titulo, c.numero, c.instTitle].filter(Boolean).join(' — ').slice(0, 500),
    link_edital: c.href,
    link_foto: c.foto,
    leiloeiro: 'Mega Leilões',
    data_leilao: c.dataLeilao,
    forma_pagamento: 'a_vista',
  };
}

// Varre TODAS as páginas da listagem de imóveis do Mega (somente ativos).
async function scraperMegaLeiloes(browser) {
  console.log('  Mega Leilões — varrendo todas as páginas...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });

  const imoveis = [];
  const seen = new Set();
  const MAX_PAGINAS = 300; // trava de segurança (não-silenciosa)
  // PAGINAR ATÉ A ÚLTIMA QUE O SITE DIZ TER (22/10, #275). O laço parava no 1º erro de navegação ou
  // página vazia e devolvia o que tinha como se fosse tudo: em 22/10 saíram 397 de 610 ("Exibindo
  // 1 - 48 de 610 itens. Página 1 de 13"), saúde ok. Agora o total vem do próprio rodapé, a página
  // que falha é tentada de novo, e o que faltar vira coletaParcial — trava o sweep e a saúde.
  let totalSite = null, totalPaginas = null, brutos = 0; // brutos = cards NA PÁGINA (abertos ou não) — é o que o rodapé conta
  const abrir = async (url) => {
    for (let t = 0; t < 2; t++) {
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        try { await page.waitForSelector('div[data-key] .card', { timeout: 8000 }); } catch { /* página vazia: quem decide é a contagem de cards */ }
        const cards = await coletarMegaPagina(page);
        const brutos = await page.evaluate(() => document.querySelectorAll('div[data-key] .card').length).catch(() => 0);
        if (cards.length || t === 1) return { cards, brutos };
      } catch (e) { if (t === 1) return { erro: e.message.slice(0, 60) }; }
      await new Promise(r => setTimeout(r, 5000));
    }
    return { cards: [] };
  };
  try {
    let p = 1;
    for (; p <= MAX_PAGINAS; p++) {
      const url = `https://www.megaleiloes.com.br/imoveis?pagina=${p}`;
      const { cards = [], brutos: nBrutos = 0, erro } = await abrir(url);
      brutos += nBrutos;
      if (p === 1 || totalSite == null) {
        const resumo = await page.evaluate(() => document.querySelector('.summary')?.textContent || '').catch(() => '');
        const m = String(resumo).replace(/\s+/g, ' ').match(/de\s+([\d.]+)\s+itens.*?P[áa]gina\s+\d+\s+de\s+(\d+)/i);
        if (m) { totalSite = Number(m[1].replace(/\./g, '')); totalPaginas = Number(m[2]); console.log(`    Mega: site diz ${totalSite} itens em ${totalPaginas} páginas`); }
      }
      if (erro) {
        console.log(`    Mega p${p}: erro de navegação 2× (${erro}) — parando`);
        if (!totalPaginas || p <= totalPaginas) imoveis.coletaParcial = `MEGA: navegação falhou na p${p}${totalPaginas ? ` de ${totalPaginas}` : ''}`;
        break;
      }
      if (!cards.length) {
        if (totalPaginas && p <= totalPaginas) imoveis.coletaParcial = `MEGA: p${p} de ${totalPaginas} veio vazia 2×`;
        console.log(`    Mega p${p}: 0 cards — fim da paginação`); break;
      }

      let novos = 0;
      for (const c of cards) {
        if (!c.id || seen.has(c.id)) continue;
        seen.add(c.id);
        const im = mapearMega(c);
        if (im) { imoveis.push(im); novos++; }
      }
      console.log(`    Mega p${p}: ${cards.length} ativos (${novos} novos, acumulado ${imoveis.length})`);
      if (totalPaginas && p >= totalPaginas) break;
      if (novos === 0 && !totalPaginas) { console.log('    Mega: página sem novos — fim da paginação'); break; }
      await new Promise(r => setTimeout(r, 1000));
    }
    // Cards BRUTOS da página contra o rodapé — os dois contam a mesma coisa. (A 1ª versão comparava os ACEITOS
    // com o rodapé, que inclui encerrados: acusou "379 de 610" numa coleta completa — forma nº 10.)
    if (totalSite && brutos < totalSite * 0.95 && !imoveis.coletaParcial) imoveis.coletaParcial = `MEGA: viu ${brutos} de ${totalSite} itens do site`;
    if (imoveis.coletaParcial) console.log(`    ⚠️ ${imoveis.coletaParcial}`);
    if (p > MAX_PAGINAS) console.log(`    ⚠️ Mega atingiu o limite de ${MAX_PAGINAS} páginas — pode haver mais imóveis`);
    console.log(`  Mega Leilões: ${imoveis.length} imóveis ativos coletados`);
    return imoveis;
  } catch (err) {
    console.log(`  Erro Mega Leilões: ${err.message.slice(0, 100)}`);
    return imoveis;
  } finally {
    await page.close();
  }
}

// ─── MEGA LEILÕES — VEÍCULOS (piloto, 13/09) ───────────────────────────────────
// Confirmado ao vivo (recon-veiculos-4fontes.mjs, 13/09): `/veiculos?pagina=N` usa o MESMO
// template/seletor `div[data-key] .card` que `/imoveis` — `coletarMegaPagina` já é agnóstico
// de categoria (só lê título/preço/localização/foto do card), então é reaproveitada tal como
// está. Só o mapeamento muda: em vez de área/praças de imóvel, extrai marca/ano/placa/km do
// título (regex compartilhado com os outros pilotos de veículo) e grava em `veiculos_leilao`.
// DESCRIÇÃO DO VEÍCULO MEGA (19/12, #291): a página do lote é visitada (detalhe.texto), mas a linha gravava só
// "título — número — vara" (0% dos 58 veículos com descrição real). A aba "Descrição" traz débitos de IPVA/dívida
// ativa, Renajud, restrição judicial, alienação fiduciária e estado do bem. No texto plano ela vem logo depois dos
// rótulos das abas ("... Parcelamento e Proposta") e termina onde começa o contrato padrão do site ("Pelo presente e
// na melhor forma admitida em direito"). Conferido em 2 lotes reais (Amarok e Fiesta). Sem os marcadores, null.
export function descricaoVeiculoMega(textoDetalhe) {
  const t = String(textoDetalhe || '').normalize('NFC').replace(/\s+/g, ' ');
  const m = t.match(/Descri[çc][ãa]o Contrato de compra e venda Lances Parcelamento e Proposta\s+/i);
  if (!m) return null;
  let corpo = t.slice(m.index + m[0].length);
  const fim = corpo.search(/Pelo presente e na melhor forma admitida em direito|DA IMPOSSIBILIDADE DE ARREPENDIMENTO/i);
  if (fim < 0) return null; // sem o fim conhecido, não grava a página inteira como descrição
  corpo = corpo.slice(0, fim).trim().slice(0, 3000);
  return corpo.length >= 20 ? corpo : null;
}
function mapearMegaVeiculo(c, detalhe = null) {
  const valores = (c.valores || []).filter(v => v > 0);
  if (!valores.length) return null;
  const valAval = Math.max(...valores);
  const valMin = Math.min(...valores);
  if (!valMin) return null;

  let cidade = '', uf = '';
  const loc = (c.localidade || '').match(/^(.*?),?\s*([A-Z]{2})\s*$/);
  if (loc) { cidade = loc[1].trim(); uf = loc[2]; }
  if (!uf) { const ufPath = (c.href.match(/\/veiculos\/[a-z-]+\/([a-z]{2})\//) || [])[1]; if (ufPath) uf = ufPath.toUpperCase(); }

  const titulo = (c.titulo || 'Veículo Mega').slice(0, 180);
  const descricaoLista = [c.titulo, c.numero, c.instTitle].filter(Boolean).join(' — ').slice(0, 500);
  // `textoCompleto` (marca/ano/placa) continua só com a listagem — a descrição longa cita outros veículos e valores.
  const textoCompleto = `${titulo} ${descricaoLista}`;
  const descricao = descricaoVeiculoMega(detalhe?.texto) || descricaoLista;
  // Pátio recebe TAMBÉM o texto da página de detalhe (visitarTextoDetalhe, bounded) — mesmo
  // motivo do ajuste da Suporte (13/09): a listagem é curta demais pro sinal aparecer.
  // Isolado de propósito: só entra aqui, nunca em `textoCompleto` (marca/ano/placa/km).
  const textoDetalhe = detalhe?.texto || '';
  const { status: statusPatio, motivo: statusPatioMotivo } = classificarPatio(textoDetalhe ? `${textoCompleto} ${textoDetalhe}` : textoCompleto);
  const anoMatch = textoCompleto.match(REGEX_ANO);
  const modalidade = /judicial/i.test(c.instTitle) && !/extra/i.test(c.instTitle)
    ? 'judicial' : (/extra/i.test(c.instTitle) ? 'extrajudicial' : 'nao_identificado');

  return {
    fonte: 'MEGA', fonte_id: `mega_veic_${c.id}`, leiloeiro: 'Mega Leilões',
    titulo, descricao,
    marca: textoCompleto.match(MARCAS_VEICULO)?.[0]?.toUpperCase() ?? null,
    tipo_veiculo: classificarTipoVeiculo(textoCompleto),
    modelo: null,
    ano_fabricacao: anoMatch?.[1] ? Number(anoMatch[1]) : null,
    ano_modelo: anoMatch?.[2] ? Number(anoMatch[2]) : null,
    placa: textoCompleto.match(REGEX_PLACA)?.[1]?.toUpperCase().replace(/\s/g, '') ?? null,
    km: textoCompleto.match(REGEX_KM)?.[1] ? Number(textoCompleto.match(REGEX_KM)[1].replace(/\./g, '')) : null,
    valor_minimo: valMin,
    valor_avaliacao: valAval > valMin ? valAval : null,
    desconto_percentual: descontoPercentualVeiculo(valMin, valAval > valMin ? valAval : null),
    modalidade,
    cidade: toTitleCase(cidade),
    // UF REAL (16/10): o caminho da URL traz "si" (sem informação) e 19 veículos saíram com UF "SI".
    estado: UFS_BR.has(uf) ? uf : null,
    link_lote: c.href,
    fotos: montarFotos(c.foto, detalhe?.fotos),
    anexos: detalhe?.anexos,
    forma_pagamento: 'a_vista',
    data_leilao: c.dataLeilao,
    status_patio: statusPatio,
    status_patio_motivo: statusPatioMotivo,
    motor_alerta: REGEX_MOTOR_ALERTA.test(textoCompleto) || null,
    ipva_situacao: (textoCompleto.match(REGEX_IPVA)?.[1] || '').toUpperCase() || null,
    ativo: true,
    raw: c,
    atualizado_em: new Date().toISOString(),
  };
}

async function scraperMegaVeiculos(browser) {
  console.log('  Mega Leilões (veículos, piloto) — varrendo todas as páginas...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  const cardsPorId = new Map();
  const MAX_PAGINAS = 100; // catálogo de veículo tende a ser bem menor que o de imóvel
  try {
    for (let p = 1; p <= MAX_PAGINAS; p++) {
      const url = `https://www.megaleiloes.com.br/veiculos?pagina=${p}`;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        try { await page.waitForSelector('div[data-key] .card', { timeout: 8000 }); } catch { /* padrao-ok: página pode ter 0 cards no fim da paginação — o length check logo abaixo já trata isso */ }
      } catch (e) {
        console.log(`    Mega veículos p${p}: erro de navegação (${e.message.slice(0, 50)}) — parando`);
        break;
      }
      const cards = await coletarMegaPagina(page);
      if (!cards.length) { console.log(`    Mega veículos p${p}: 0 cards — fim da paginação`); break; }
      let novos = 0;
      for (const c of cards) { if (c.id && !cardsPorId.has(c.id)) { cardsPorId.set(c.id, c); novos++; } }
      console.log(`    Mega veículos p${p}: ${cards.length} ativos (${novos} novos, acumulado ${cardsPorId.size})`);
      if (novos === 0) break;
      await new Promise(r => setTimeout(r, 1000));
    }
  } catch (err) {
    console.log(`  Erro Mega Leilões (veículos): ${err.message.slice(0, 100)}`);
  } finally {
    await page.close();
  }

  const cards = [...cardsPorId.values()];
  const detalhePorId = await visitarTextoDetalhe(browser, cards, {
    getUrl: (c) => c.href, getId: (c) => c.id, max: 60, label: 'Mega veículos',
    galeria: (html, c) => galeriaDoHtml('MEGA', html, { capa: c.foto, idLote: c.id }),
  });
  const veiculos = cards.map((c) => mapearMegaVeiculo(c, detalhePorId.get(c.id))).filter(Boolean);
  console.log(`  Mega Leilões (veículos): ${veiculos.length} coletados`);
  return veiculos;
}

// ─── SOLD LEILÕES ─────────────────────────────────────────────────────────────

async function scraperSold(browser, pageNum = 1) {
  console.log(`  Sold Leilões página ${pageNum}...`);
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });

  try {
    const url = pageNum === 1
      ? 'https://www.sold.com.br/leiloes-de-imoveis'
      : `https://www.sold.com.br/leiloes-de-imoveis?page=${pageNum}`;

    const respostas = await capturarRespostasJSON(page, url, {
      waitSelector: '[class*="lot"], [class*="card"], [class*="product"], article',
    });

    let lotes = [];
    for (const { url: apiUrl, data } of respostas) {
      const candidato = data?.lots || data?.data?.lots || data?.items || data?.results
        || data?.products || (Array.isArray(data) ? data : null);
      if (candidato?.length >= 2) {
        console.log(`    Sold p${pageNum}: API em ${apiUrl.slice(0, 80)} (${candidato.length} itens)`);
        lotes = candidato;
        break;
      }
    }

    if (!lotes.length) {
      lotes = await page.evaluate(() => {
        const items = [];
        const cards = document.querySelectorAll(
          '[class*="lot-card"], [class*="auction-card"], [class*="product-card"], article, [data-lot-id], [data-id]'
        );
        cards.forEach(card => {
          const link = card.querySelector('a[href]');
          const titulo = card.querySelector('h1,h2,h3,h4,[class*="title"],[class*="name"]');
          const valorEl = card.querySelector('[class*="price"],[class*="value"],[class*="lance"],[class*="bid"]');
          const imgEl = card.querySelector('img');
          const estadoEl = card.querySelector('[class*="state"],[class*="uf"],[class*="location"]');
          const valor = valorEl?.textContent || card.textContent.match(/R\$\s*[\d.,]+/)?.[0] || '';
          if (!valor) return;
          items.push({
            _dom: true,
            href: link?.href || '',
            titulo: titulo?.textContent?.trim() || '',
            valor: valor.trim(),
            foto: imgEl?.src || imgEl?.dataset?.src || null,
            estado: estadoEl?.textContent?.trim() || '',
          });
        });
        return items;
      });
      if (lotes.length) console.log(`    Sold p${pageNum}: DOM fallback — ${lotes.length} cards`);
    }

    if (!lotes.length) {
      console.log(`    Sold p${pageNum}: 0 imóveis`);
      return [];
    }

    const imoveis = lotes.map((lot, idx) => {
      if (lot._dom) {
        const valor = parseBRL(lot.valor);
        if (!valor) return null;
        const id = lot.href.split('/').filter(Boolean).pop()?.split('?')[0] || `${pageNum}_${idx}`;
        return {
          fonte: 'SOLD',
          fonte_id: `sold_${id}`,
          titulo: lot.titulo.slice(0, 120) || `Imóvel Sold`,
          tipo: normalizarTipo(lot.titulo),
          modalidade: (lot.titulo.toLowerCase().includes('judicial') && !/extra/i.test(lot.titulo || '')) ? 'judicial' : 'extrajudicial',
          estado: lot.estado.replace(/.*[-–]\s*/, '').trim().slice(0, 2).toUpperCase() || '',
          cidade: '',
          bairro: '',
          endereco: '',
          valor_avaliacao: 0,
          valor_minimo: valor,
          area_m2: 0,
          descricao: '',
          link_edital: lot.href || 'https://www.sold.com.br',
          link_foto: lot.foto,
          leiloeiro: 'Sold Leilões',
          data_leilao: null,
          forma_pagamento: 'a_vista',
        };
      }

      const id = lot.id || lot.lot_id || idx;
      const titulo = lot.title || lot.name || lot.description || '';
      const loc = lot.location || lot.address || {};
      const valMin = parseBRL(lot.minimum_bid || lot.initial_bid || lot.min_bid || lot.price || 0);
      const valAval = parseBRL(lot.appraisal_value || lot.evaluation || lot.appraisal || 0);
      if (!valMin) return null;

      return {
        fonte: 'SOLD',
        fonte_id: `sold_${id}`,
        titulo: titulo.slice(0, 120) || `Imóvel Sold ${id}`,
        tipo: normalizarTipo(lot.category || lot.type || titulo),
        modalidade: lot.judicial ? 'judicial' : 'extrajudicial',
        estado: loc.state || lot.state || lot.uf || '',
        cidade: toTitleCase(loc.city || lot.city || lot.cidade || ''),
        bairro: toTitleCase(loc.neighborhood || lot.neighborhood || ''),
        endereco: toTitleCase(loc.street || lot.address_street || ''),
        valor_avaliacao: valAval,
        valor_minimo: valMin,
        area_m2: parseFloat(lot.area || lot.useful_area || 0),
        // 20/09 (pedido do dono: "devemos trazê-lo completo, assim como está descrito no
        // próprio leiloeiro"): coluna `descricao` é `text` no banco (sem limite) — cortar em
        // 500 truncava o texto real do leiloeiro no meio da frase. Mesmo teto generoso já
        // usado em leiloeiro-webhook.js/leiloeiro-feed.js, com folga extra.
        descricao: (lot.description || titulo).replace(/<[^>]+>/g, '').slice(0, 8000),
        link_edital: lot.url || lot.link || `https://www.sold.com.br/lote/${id}`,
        link_foto: lot.image || lot.thumbnail || lot.photo || null,
        leiloeiro: lot.auctioneer?.name || lot.company || 'Sold Leilões',
        data_leilao: lot.end_date || lot.auction_date || null,
        forma_pagamento: 'a_vista',
      };
    }).filter(Boolean);

    console.log(`    Sold p${pageNum}: ${imoveis.length} imóveis`);
    return imoveis;
  } catch (err) {
    console.log(`    Erro Sold p${pageNum}: ${err.message.slice(0, 80)}`);
    return [];
  } finally {
    await page.close();
  }
}

// ─── SUPERBID ─────────────────────────────────────────────────────────────────

// Rede Superbid: Superbid e Sold são a mesma infraestrutura (offer-query.
// superbid.net). portalId 2 = Superbid, 15 = Sold. Chama a API pública de
// offers direto do navegador: searchType=opened (só ativos), filtra imóveis,
// pagina de 100 em 100 até acabar. Genérico por portal/fonte.
// `stores`: coleta por LOJA (white-label da rede — ex.: Total 16091, Crepaldi 16139, Round 35)
// em vez de portal; o filtro vira stores.id:<id> e o portalId sai da query (o site white-label
// consulta a MESMA offer-query assim — evidência no recon ofv35-total-xhr-list).
async function scraperSuperbidNet(browser, { portalId, stores, fonte, leiloeiro, prefix, baseSite, storeAsLeiloeiro = false }) {
  console.log(`  ${leiloeiro} — API offers (${stores ? `loja ${stores}` : `portal ${portalId}`}, somente abertos)...`);
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });

  // GALERIA (17/09, achado do dono, recon em scripts/recon-superbid-fotos.mjs): a API tem
  // `product.galleryJson` (array com `.link` por foto — mesma fonte do `thumbnailUrl` de
  // hoje, só que com TODAS as fotos, não só a capa). MAS combinar `galleryJson` com o
  // fieldList normal quebra `linkURL` (testado: 0 de 20 ofertas trouxeram linkURL com
  // galleryJson no mesmo fieldList — a API descarta campo antigo em silêncio quando o
  // fieldList tem esse campo nele). A única forma confirmada de ler `galleryJson` de
  // verdade é SEM fieldList nenhum (payload cheio, como o próprio site usa). Por isso é
  // uma SEGUNDA passada de paginação, não um campo a mais na primeira — dobra as
  // requisições (sem custo de Bright Data, é fetch grátis dentro do navegador), então fica
  // OPT-IN (SUPERBID_GALERIA=1). LIGADO no runner residencial desde 08/10 (é lá que a rede
  // Superbid coleta); a reserva do GitHub (leiloeiros-puppeteer.yml) segue opt-in.
  const buscarGaleria = process.env.SUPERBID_GALERIA === '1';

  try {
    // 06/12: SBID9/SBID21 zeraram desde 04/12 com "Failed to fetch" nas 4 tentativas, com a API
    // respondendo 52 ofertas do portal 9 pelo Node no mesmo dia (CORS `*`). O fetch roda DENTRO da
    // página, e esta navegação engolia o erro: quando o site devolve 403/desafio (curl recebe 403 em
    // /categorias/imoveis), a aba fica numa página de erro onde fetch nenhum sai. Agora o status é
    // lido; se a navegação falhou, a aba vai para a própria origem da API (mesma origem = sem CORS),
    // e a coleta se repete lá uma vez se ainda assim voltar "Failed to fetch".
    const ORIGEM_API = 'https://offer-query.superbid.net/offers/?portalId=2&locale=pt_BR&pageNumber=1&pageSize=1&searchType=opened';
    let naOrigemDaApi = false;
    const irParaOrigemDaApi = async (porque) => {
      console.log(`    ${leiloeiro}: ${porque} — coletando a partir da origem da API`);
      await page.goto(ORIGEM_API, { waitUntil: 'domcontentloaded', timeout: 30000 })
        .catch((e) => console.log(`    ${leiloeiro}: origem da API também não abriu: ${String(e?.message || e).slice(0, 120)}`));
      naOrigemDaApi = true;
    };
    const resp = await page.goto(`${baseSite}/categorias/imoveis`, { waitUntil: 'domcontentloaded', timeout: 30000 })
      .catch((e) => { console.log(`    ${leiloeiro}: ${baseSite} não abriu: ${String(e?.message || e).slice(0, 120)}`); return null; });
    const stNav = resp ? resp.status() : 0;
    if (!resp || stNav >= 400) await irParaOrigemDaApi(`${baseSite}/categorias/imoveis respondeu ${stNav || 'erro de navegação'}`);
    else await new Promise(r => setTimeout(r, 2500));

    const coletarNaPagina = async ([portal, lojas, comGaleria]) => {
      const FIELDS_BASE = 'id;linkURL;price;priceFormatted;endDate;endDateTime;offerStatus;store;product.shortDesc;product.location;product.productType;product.subCategory;product.thumbnailUrl;auction;offerDetail;offerDescription';
      // Campos de DOCUMENTO (edital/matrícula/laudo). Candidatos — a API ignora os
      // inexistentes; se por acaso REJEITAR o fieldList expandido (0 offers na 1ª página),
      // o fallback volta ao FIELDS_BASE → a coleta NUNCA quebra por causa disto.
      const FIELDS_DOCS = FIELDS_BASE + ';offerDocument;attachments;documents;offerAttachments;product.attachments;offerDetail.attachments;offerDetail.documents';
      const PS = lojas ? 30 : 100; // modo loja espelha o pageSize do próprio site white-label
      const apiUrl = (n, fields) => lojas
        // Modo LOJA: ESPELHO da URL que o site white-label usa (recon ofv35-total-xhr-list) —
        // portalId=[2,15] + requestOrigin=store são OBRIGATÓRIOS (sem eles a API devolve
        // vazio em silêncio; comprovado no 1º teste de 30/07). SEM filtro de productType
        // (a loja lista o catálogo inteiro) — imóveis são filtrados no mapeamento abaixo.
        ? `https://offer-query.superbid.net/offers/?filter=stores.id:${lojas}&locale=pt_BR&orderBy=endDate:asc&pageNumber=${n}&pageSize=${PS}&portalId=[2,15]&preOrderBy=orderByFirstOpenedOffers&requestOrigin=store&searchType=opened&timeZoneId=UTC${fields ? `&fieldList=${fields}` : ''}`
        : `https://offer-query.superbid.net/offers/?portalId=${portal}&locale=pt_BR&timeZoneId=America/Sao_Paulo&searchType=opened&filter=product.productType.description:imoveis;&pageNumber=${n}&pageSize=${PS}&orderBy=endDate:asc&fieldList=${fields}`;
      // Achado do QA/regressão de 20-21/09 (SOLD zerou de 96→0 num run só): antes, HTTP não-2xx
      // e falha de rede/parse viravam `null` do mesmo jeito que "página sem oferta" — a página 1
      // falhando é indistinguível de "leiloeiro genuinamente sem lote hoje" no log. Agora
      // `buscar` devolve o MOTIVO da falha, e as 3 tentativas da 1ª página (fieldList
      // completo/base/vazio) acumulam esse motivo — só quando SOBRA algum é que sabemos que o
      // 0 é falha da API, não catálogo vazio de verdade.
      const buscar = async (n, fields) => {
        try {
          const r = await fetch(apiUrl(n, fields), { headers: { Accept: 'application/json' } });
          if (!r.ok) return { arr: null, motivo: `HTTP ${r.status}` };
          const d = await r.json();
          // `total` (19/12, #730): quantas ofertas abertas a API diz ter — prova de enumeração completa em loja pequena.
          const tot = Number(d?.total ?? d?.totalElements ?? d?.totalCount);
          return { arr: d.offers || d.content || d.results || d.items || (Array.isArray(d) ? d : []), motivo: null, total: Number.isFinite(tot) ? tot : null };
        } catch (e) { return { arr: null, motivo: `erro: ${String(e?.message || e).slice(0, 100)}` }; }
      };
      // 05/10 (pendência 42): o 429 (rate-limit) já chegava no `motivo`, mas o retry só cobria
      // `erro:` de rede — em dia ruim a offer-query devolvia 429 e a coleta saía parcial/zerada
      // sem esperar nada. Espera crescente (2s, 5s, 12s; máx 3 novas tentativas) SÓ quando o
      // motivo é 429; resposta OK sai na primeira chamada, sem pausa (caminho de sucesso intacto).
      // Se o 429 persistir, o motivo diz isso por extenso (não vira "catálogo vazio").
      // Orçamento TOTAL de espera de 60s neste evaluate: o protocolTimeout do puppeteer é 180s e,
      // se o evaluate estourar, o catch devolve [] — perderia até as páginas já coletadas.
      let orcamento429 = 60000;
      const buscarCom429 = async (n, fields) => {
        let r = await buscar(n, fields);
        for (const espera of [2000, 5000, 12000]) {
          if (r.motivo !== 'HTTP 429') return r;
          if (espera > orcamento429) return { ...r, motivo: 'HTTP 429 (orçamento de espera de 60s esgotado)' };
          orcamento429 -= espera;
          await new Promise(res => setTimeout(res, espera));
          r = await buscar(n, fields);
        }
        if (r.motivo === 'HTTP 429') r = { ...r, motivo: 'HTTP 429 (persistiu após esperas de 2s/5s/12s)' };
        return r;
      };
      const motivosPag1 = [];
      let fields = FIELDS_DOCS;
      let r1 = await buscarCom429(1, FIELDS_DOCS);
      if (!r1.arr || !r1.arr.length) { if (r1.motivo) motivosPag1.push(`fieldList completo: ${r1.motivo}`); fields = FIELDS_BASE; r1 = await buscarCom429(1, FIELDS_BASE); } // fallback seguro
      if ((!r1.arr || !r1.arr.length) && lojas) { if (r1.motivo) motivosPag1.push(`fieldList base: ${r1.motivo}`); fields = ''; r1 = await buscarCom429(1, ''); } // loja: última carta — sem fieldList (payload cheio, como o site)
      // 21/09 (achado do dono rodando de novo em produção): o "Failed to fetch" do SOLD/SBID9/
      // CREPALDI em 20-21/09 é erro de REDE (não HTTP), e as 3 tentativas acima acontecem em
      // sequência imediata — não dão tempo de um blip transitório de rede passar. Uma última
      // tentativa depois de uma pausa curta é a diferença entre zerar o dia inteiro (o cron só
      // roda 1x/dia) e um blip de segundos que se resolveria sozinho.
      if ((!r1.arr || !r1.arr.length) && /^erro:/.test(r1.motivo || '')) {
        await new Promise(res => setTimeout(res, 4000));
        const rRetry = await buscarCom429(1, fields);
        if (rRetry.arr && rRetry.arr.length) { r1 = rRetry; motivosPag1.push('recuperado após pausa de 4s'); }
        else if (rRetry.motivo) motivosPag1.push(`após pausa de 4s: ${rRetry.motivo}`);
      }
      if ((!r1.arr || !r1.arr.length) && r1.motivo) motivosPag1.push(`última tentativa: ${r1.motivo}`);
      const first = r1.arr;
      const all = [...(first || [])];
      // 22/09 (achado revisando o SUPERBID: 1452→200 em 2 rodadas seguidas, sempre exatos
      // 2×pageSize): igual à página 1 antes do fix de 21/09, este loop lia só `arr` de
      // `buscar()` e descartava `motivo` — erro de rede/HTTP/rate-limit na página 2+ virava
      // "acabou o catálogo" sem deixar rastro (a mesma forma nº 4 do CLAUDE.md, agora dentro
      // da paginação). `paginaFalhou` grava ONDE e POR QUÊ parou quando não foi fim real do
      // catálogo (fim real = motivo null); a pausa de 4s é o mesmo tratamento de blip de rede
      // que a página 1 já tinha desde 21/09.
      let paginaFalhou = null;
      if (first && first.length >= PS) {
        for (let n = 2; n <= 100; n++) {
          let { arr, motivo } = await buscarCom429(n, fields);
          if ((!arr || !arr.length) && /^erro:/.test(motivo || '')) {
            await new Promise(res => setTimeout(res, 4000));
            const retry = await buscarCom429(n, fields);
            if (retry.arr && retry.arr.length) { arr = retry.arr; motivo = null; }
            else if (retry.motivo) motivo = `após pausa de 4s: ${retry.motivo}`;
          }
          if (!arr || !arr.length) { if (motivo) paginaFalhou = { pagina: n, motivo }; break; }
          all.push(...arr);
          if (arr.length < PS) break;
        }
      }
      const diagVazio = all.length === 0 && motivosPag1.length ? motivosPag1.join(' · ') : null;
      const diagParcial = all.length > 0 && paginaFalhou
        ? `parou na página ${paginaFalhou.pagina} (${all.length} coletadas até ali): ${paginaFalhou.motivo}` : null;
      // Loja lida INTEIRA: a API informou o total e nós lemos pelo menos isso, sem página falha.
      // Sem `total` na resposta (19/12, #730: a rodada de 14h41 não varreu a DILSONMOREIRA, 2 abertos × 1 lote velho de
      // 30/11), vale a outra prova: a paginação chegou ao FIM sozinha (página menor que PS, nenhuma falha, antes do teto).
      const fimNatural = !paginaFalhou && all.length > 0 && all.length < 100 * PS && all.length % PS !== 0;
      const enumeracaoCompleta = !!lojas && !paginaFalhou && (Number.isFinite(r1.total) && r1.total > 0
        ? all.length >= r1.total : fimNatural);

      // Segunda passada, SEM fieldList (payload cheio) — só assim `product.galleryJson`
      // sobrevive. Extrai só id+link de cada foto e descarta o resto na hora, pra não
      // segurar payload gigante em memória.
      const galeria = {};
      if (comGaleria) {
        const apiUrlCheia = lojas
          ? (n) => `https://offer-query.superbid.net/offers/?filter=stores.id:${lojas}&locale=pt_BR&orderBy=endDate:asc&pageNumber=${n}&pageSize=${PS}&portalId=[2,15]&preOrderBy=orderByFirstOpenedOffers&requestOrigin=store&searchType=opened&timeZoneId=UTC`
          : (n) => `https://offer-query.superbid.net/offers/?portalId=${portal}&locale=pt_BR&timeZoneId=America/Sao_Paulo&searchType=opened&filter=product.productType.description:imoveis;&pageNumber=${n}&pageSize=${PS}&orderBy=endDate:asc`;
        for (let n = 1; n <= 100; n++) {
          let arr;
          try {
            const r = await fetch(apiUrlCheia(n), { headers: { Accept: 'application/json' } });
            if (!r.ok) break;
            const d = await r.json();
            arr = d.offers || d.content || d.results || d.items || (Array.isArray(d) ? d : []);
          } catch { break; } // padrao-ok: mesma lógica do `buscar()` logo acima nesta função — passada de GALERIA é aditiva/best-effort (SUPERBID_GALERIA opt-in); falha de rede só encerra a paginação da galeria, nunca derruba `offers` (já coletado antes) nem o scrape principal
          if (!arr || !arr.length) break;
          for (const of of arr) {
            const gid = of.id || of.offerId;
            const g = of.product?.galleryJson;
            if (gid && Array.isArray(g) && g.length) {
              const links = g.map(f => f?.link).filter(Boolean);
              if (links.length) galeria[gid] = links;
            }
          }
          if (arr.length < PS) break;
        }
      }

      return { offers: all, galeriaPorId: galeria, diagVazio, diagParcial, enumeracaoCompleta, totalApi: r1.total ?? null };
    };
    let coleta = await page.evaluate(coletarNaPagina, [portalId, stores || null, buscarGaleria]);
    if (!coleta.offers.length && !naOrigemDaApi && /Failed to fetch/i.test(coleta.diagVazio || '')) {
      await irParaOrigemDaApi(`fetch falhou dentro de ${baseSite} (${coleta.diagVazio.slice(0, 120)})`);
      const segunda = await page.evaluate(coletarNaPagina, [portalId, stores || null, buscarGaleria]);
      coleta = segunda.offers.length ? segunda : { ...segunda, diagVazio: `${coleta.diagVazio} · na origem da API: ${segunda.diagVazio || 'catálogo vazio'}` };
    }
    const { offers, galeriaPorId, diagVazio, diagParcial } = coleta;

    console.log(`    ${leiloeiro}: ${offers.length} offers abertas coletadas${buscarGaleria ? ` · galeria capturada em ${Object.keys(galeriaPorId).length} oferta(s)` : ''}`);
    if (!offers.length && diagVazio) console.log(`    ⚠️ ${leiloeiro}: 0 offers pode ser FALHA da API, não catálogo vazio — ${diagVazio}`);
    if (offers.length && diagParcial) console.log(`    ⚠️ ${leiloeiro}: paginação pode ter parado por FALHA da API, não fim do catálogo — ${diagParcial}`);
    const seen = new Set();
    const str = v => (typeof v === 'string' ? v : (v == null ? '' : String(v?.description ?? v?.name ?? '')));
    const imoveis = offers.map(of => {
      const p = of.product || {};
      const loc = (p.location && typeof p.location === 'object') ? p.location : {};
      const locStr = typeof p.location === 'string' ? p.location : (loc.city || '');
      const det = of.offerDetail || {};
      const id = of.id || of.offerId;
      if (!id || seen.has(id)) return null;
      seen.add(id);

      // Modo LOJA: o catálogo vem INTEIRO (imóvel + veículo + equipamento + sucata) — o
      // filtro de imóvel é aqui, pelo productType da própria oferta.
      if (stores) { const pt = str(p.productType).toLowerCase(); if (!/im[oó]ve/.test(pt)) return null; }
      const titulo = str(p.shortDesc) || str(of.title);
      const estadoMatch = (locStr || '').match(/[-–]\s*([A-Z]{2})\s*$/);
      const valMin = precoVendaDiretaSuperbid(of, det) || parseFloat(det.initialBidValue || det.currentMinBid || of.price || 0);
      const valAval = parseFloat(det.referenceValue || det.directSaleValue || 0);
      if (!valMin) return null;

      const sub = str(p.subCategory);
      const tipoRaw = (sub && !/im[oó]ve/i.test(sub)) ? sub : titulo;
      const linkURL = str(of.linkURL);
      // DESCRIÇÃO (17/08): era `offerDescription || titulo`, e o resultado medido no acervo foi
      // **1.492 de 1.494 lotes SUPERBID com a descrição igual ao título** — ou seja,
      // `offerDescription` vem vazio em praticamente toda oferta e caíamos na manchete. Como o
      // corpo é onde mora a metragem, 377 lotes SUPERBID ficaram sem área (136 deles sem
      // matrícula nem edital, isto é, sem NENHUMA fonte de onde recuperá-la).
      //
      // A API já entrega outros campos no mesmo `fieldList` que pedimos e que estavam sendo
      // ignorados: `offerDetail` (detalhamento do lote) e `product.shortDesc` (descrição do
      // bem). Agora eles são CONCATENADOS — não escolhidos por prioridade — porque trazem
      // fatias diferentes (um costuma ter a condição, o outro a descrição física), e juntá-los
      // dá ao extrator de área mais chance de achar a metragem rotulada. Duplicatas saem.
      // O título só entra se, depois de tudo, não sobrar nada — aí é o que temos.
      const partesDesc = [textoDaOferta(of.offerDescription), str(p.shortDesc)]
        .map((x) => x.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      const vistosDesc = new Set();
      const descRica = partesDesc.filter((x) => {
        const k = x.toLowerCase();
        if (vistosDesc.has(k)) return false;
        vistosDesc.add(k); return true;
      }).join(' — ');
      const desc = descRica || titulo;
      // Área/ocupação vêm no texto (título+descrição) — confirmado nos dados.
      const ext = extrairDaDescricao(`${titulo} ${desc}`);
      // URL da página do lote (vem da API em linkURL). Serve tanto p/ link_edital
      // quanto p/ url_lote — este último destrava a captura de documentos
      // (enfileirar_docs_faltantes só enfileira quem tem url_lote http). Antes ficava
      // NULL nos ~1.431 SUPERBID + ~111 SBID, travando ~1,5k matrículas.
      const loteUrl = linkURL.startsWith('http') ? linkURL : (linkURL ? `${baseSite}${linkURL}` : `${baseSite}/oferta/${id}`);

      // DOCUMENTOS (edital/matrícula/laudo): a rede Superbid serve os anexos como PDFs em
      // s.superbid.net/attachment/… quando o fieldList os inclui. Varre as estruturas
      // prováveis + rede de segurança (qualquer .pdf solto no JSON da oferta) e classifica
      // pelo texto. Best-effort e ADITIVO: se não vier nada, `anexos` fica indefinido e o
      // enriquecerDocumentosLote (enrich) segue como estava — nunca piora.
      const anexos = (() => {
        try {
          const out = [], vis = new Set(), objSeen = new Set();
          // Classifica pelo ROTULO (objeto inteiro do anexo): a URL da rede Superbid é um
          // UUID opaco (s.superbid.net/attachment/…/uuid.pdf), mas o TIPO/nome-de-arquivo
          // vem em ALGUMA chave do objeto ("Edital", "Matrícula do imóvel"…). Por isso
          // classificamos pelo JSON inteiro do anexo, não por uma chave específica.
          const add = (url, label) => {
            if (!url || typeof url !== 'string') return;
            const u = url.startsWith('//') ? `https:${url}` : url;
            if (!/\.pdf(\?|#|$)/i.test(u) || vis.has(u) || !ehDocumento(u, label || '', '')) return; // mesmo portão central (_doc-scan.js) de todo anexo
            vis.add(u);
            const t = `${label || ''} ${u}`.toLowerCase();
            // `matr\S{0,6}cul` (08/10, #177): a Superbid manda `originalFileName` com o acento
            // corrompido ("matrãâ­cula consolidada.pdf") — `matr[ií]cul` não casava e a matrícula
            // entrava como "Outro", sem o selo tem_matricula_doc.
            const tipo = /matr\S{0,6}cul/.test(t) ? 'matricula' : /(laudo|avalia)/.test(t) ? 'laudo'
                       : (/(edital|regulament|condi[çc])/.test(t) || RE_PDF_DO_EVENTO.test(u)) ? 'edital' : 'outro';
            // Nome real do arquivo (08/10, #177): para "outro", o cliente via só "Outro" num auto de
            // penhora, IPTU ou convenção de condomínio. `originalFileName` vem com o UTF-8 lido como
            // Latin-1 (às vezes duas vezes) — desfaz enquanto houver a assinatura Ã/Â e o resultado
            // for UTF-8 válido.
            let orig = null;
            try { orig = JSON.parse(label || '{}')?.originalFileName || null; } catch { orig = null; } // padrao-ok: label nem sempre é JSON (rede de segurança passa texto) — sem nome original, fica o rótulo do tipo
            if (orig) {
              for (let i = 0; i < 3 && /[ÃÂ]/.test(orig); i++) {
                const d = Buffer.from(orig, 'latin1').toString('utf8');
                if (d.includes('\uFFFD')) break;
                orig = d;
              }
              orig = orig.replace(/\.pdf$/i, '').replace(/[\u00ad_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
            }
            const rotulo = tipo.charAt(0).toUpperCase() + tipo.slice(1);
            out.push({ nome: tipo === 'outro' && orig && !/^[0-9a-f-]{20,}$/i.test(orig) ? orig : rotulo, url: u, tipo });
          };
          // Varre recursivamente o objeto da oferta: qualquer objeto com uma URL .pdf vira
          // anexo, rotulado pelo próprio objeto (pega o tipo em qualquer chave/aninhamento).
          const walk = (node, depth) => {
            if (!node || typeof node !== 'object' || depth > 5) return;
            if (Array.isArray(node)) { for (const it of node) walk(it, depth + 1); return; }
            const url = node.url || node.link || node.href || node.fileUrl || node.path || node.value || node.document || node.attachmentUrl;
            if (typeof url === 'string' && /\.pdf(\?|#|$)/i.test(url)) add(url, JSON.stringify(node));
            for (const k in node) { const v = node[k]; if (v && typeof v === 'object' && !objSeen.has(v)) { objSeen.add(v); walk(v, depth + 1); } }
          };
          walk(of, 0);
          // Rede final: qualquer .pdf solto no JSON (sem objeto) — entra como "outro".
          for (const m of (JSON.stringify(of).match(/https?:\\?\/\\?\/[^"'\s\\]*\.pdf/gi) || [])) add(m.replace(/\\\//g, '/'), '');
          return out.length ? out.slice(0, 12) : undefined;
        } catch { return undefined; }
      })();

      return {
        fonte,
        fonte_id: `${prefix}_${id}`,
        titulo: (titulo || `Imóvel ${leiloeiro}`).slice(0, 160),
        tipo: normalizarTipo(tipoRaw),
        modalidade: ehJudicialSuperbid(of) ? 'judicial' : 'extrajudicial', // 24/12: o teste antigo lia o campo errado de subMarketplaces e nunca dava judicial
        estado: (estadoMatch?.[1] || loc.state || loc.uf || '').toString().toUpperCase().slice(0, 2),
        cidade: toTitleCase((locStr || '').replace(/\s*[-–]\s*[A-Z]{2}\s*$/, '').trim()),
        bairro: toTitleCase(str(loc.neighborhood)),
        // 19/12 (#405): sem `street` na API, o anúncio costuma trazer "Endereço Completo: …" no texto.
        endereco: toTitleCase(str(loc.street)) || enderecoCompletoDoTexto(desc) || '',
        valor_avaliacao: valAval,
        valor_minimo: valMin,
        valor_piso_proposta: pisoPropostaSuperbid(of, valMin, det),
        // `extrairDaDescricao` tem o regex antigo (exige `m²` literal). `extrairAreaM2` aceita
        // "m2"/"metros quadrados" e prefere área ROTULADA — entra como rede, nunca sobrescreve
        // o que o extrator específico já achou.
        area_m2: ext.area_m2 || extrairAreaM2(desc) || 0,
        ocupacao: ext.ocupacao || null,
        // 20/09: descrição real do leiloeiro (Superbid) — mesmo motivo do fix acima (SOLD).
        descricao: desc.replace(/<[^>]+>/g, '').slice(0, 8000),
        // Nº DA MATRÍCULA DO TEXTO (19/12, #405): a Superbid escreve "Matrícula nº 13.843" e não publica o PDF.
        // Só grava quando o texto cita UM número só (lote com várias matrículas fica para o documental).
        ...(matriculaUnicaDoTexto(desc) ? { numero_matricula: matriculaUnicaDoTexto(desc) } : {}),
        link_edital: loteUrl,
        // Galeria (17/09): `galeriaPorId` só vem preenchido com SUPERBID_GALERIA=1 (ver
        // acima) — sem isso, `fotosGaleria` fica `[]` e o comportamento é IDÊNTICO a antes
        // (só a capa via thumbnailUrl). link_foto prefere thumbnailUrl (mesmo campo de
        // sempre); cai pra 1ª da galeria só se a API não tiver mandado capa nenhuma.
        link_foto: p.thumbnailUrl || (galeriaPorId[id]?.[0]) || null,
        fotos: galeriaPorId[id]?.length ? galeriaPorId[id] : undefined,
        url_lote: loteUrl,
        ...(anexos ? { anexos } : {}),
        // Sub-portais: o leiloeiro real é a "loja" (store) de cada oferta; cai no
        // rótulo genérico da fonte se o campo vier vazio.
        leiloeiro: (storeAsLeiloeiro && str(of.store)) ? str(of.store).slice(0, 120) : leiloeiro,
        data_leilao: of.endDate || of.endDateTime || null,
        forma_pagamento: 'a_vista',
      };
    }).filter(Boolean);
    // Id do LEILÃO de cada lote, NÃO enumerável (não vai para o upsert): `compartilharEditalDoLeilao`
    // usa para dar a todos os lotes do leilão o edital achado em qualquer um deles (#103).
    for (const im of imoveis) {
      const of = offers.find((o) => String(o.id || o.offerId) === String(im.fonte_id).replace(`${prefix}_`, ''));
      const aid = of?.auction?.id;
      if (aid) Object.defineProperty(im, '_leilaoId', { value: String(aid), enumerable: false });
    }

    // EDITAL DO LEILÃO PELA API DE EVENTOS (22/10). A offer-query não traz `officialNoticeUrl` dentro de
    // `auction`, e o edital só chegava pelo HTML no enriquecimento (teto por rodada) ou por um lote irmão
    // que já o tivesse. Medido em 22/10: dos 263 lotes SUPERBID antigos sem documento, 149 dos 155 ainda
    // abertos têm o edital publicado no EVENTO (41 de 45 eventos). Uma chamada por bloco de 50 leilões.
    // Falha aqui não derruba a coleta: o lote segue como estava.
    try {
      const ids = [...new Set(imoveis.map((im) => im._leilaoId).filter(Boolean))];
      const editalPorLeilao = new Map();
      for (let i = 0; i < ids.length; i += 50) {
        const urlEv = `https://event-query.superbid.net/events/?filter=id:[${ids.slice(i, i + 50).join(',')}]&portalId=[2,15]&pageSize=100&locale=pt_BR`;
        const data = await page.evaluate(async (u) => {
          try { const r = await fetch(u); if (!r.ok) return { __status: r.status }; return await r.json(); }
          catch (e) { return { __err: String((e && e.message) || e) }; }
        }, urlEv).catch(() => null);
        const evs = (data && (data.events || data.items || data.data || (Array.isArray(data) ? data : []))) || [];
        if (!evs.length) console.log(`    ${leiloeiro}: eventos sem resposta (${data?.__status || data?.__err || 'vazio'}) — edital do leilão fica para o enriquecimento`);
        for (const ev of evs) {
          const u = String(ev?.officialNoticeUrl || '');
          if (ev?.id && /^https?:\/\//i.test(u)) editalPorLeilao.set(String(ev.id), u);
        }
      }
      let n = 0;
      for (const im of imoveis) {
        const url = im._leilaoId && editalPorLeilao.get(im._leilaoId);
        if (!url) continue;
        const atuais = Array.isArray(im.anexos) ? im.anexos : [];
        if (atuais.some((a) => a?.url === url)) continue;
        im.anexos = [...atuais, { tipo: 'edital', nome: 'Edital do leilão', url }];
        n++;
      }
      console.log(`    ${leiloeiro}: edital do leilão (API de eventos) em ${n} lote(s) · ${editalPorLeilao.size}/${ids.length} leilões com edital`);
    } catch (e) { console.log(`    ${leiloeiro}: edital do leilão pela API falhou (${String(e?.message || e).slice(0, 80)}) — segue sem`); }

    console.log(`    ${leiloeiro}: ${imoveis.length} imóveis mapeados`);
    // Contato de CADA leiloeiro da plataforma (28/09) — o `store` publica o e-mail dele.
    if (storeAsLeiloeiro) {
      const porLoja = new Map();
      for (const of of offers) { const l = lojaSuperbid(of.store); if (l.nome && l.email && !porLoja.has(l.nome)) porLoja.set(l.nome, { leiloeiro: l.nome.slice(0, 120), email: l.email, obs: `store da oferta ${of.id || ''} (${fonte})` }); }
      await gravarContatosTenant(supabase, fonte, [...porLoja.values()]);
    }
    // 23/09: a paginação que parou por FALHA (não por fim do catálogo) viaja até o sweep de
    // salvarEFinalizar — antes o aviso morria no log e o sweep aposentava o resto do acervo.
    if (diagParcial) imoveis.coletaParcial = diagParcial;
    if (coleta.enumeracaoCompleta && !diagParcial) {
      imoveis.enumeracaoCompleta = true;
      console.log(`    ✓ ${leiloeiro}: loja lida inteira (${offers.length} de ${coleta.totalApi ?? 'total não informado — paginação terminou sem falha'} ofertas abertas)`);
    }
    return imoveis;
  } catch (err) {
    console.log(`  Erro ${leiloeiro}: ${err.message.slice(0, 100)}`);
    return [];
  } finally {
    await page.close();
  }
}

// EDITAL DO LEILÃO (08/10, #103). Na rede Superbid o edital é do LEILÃO (PDF do evento,
// s.superbid.net/event/<id>/attachment/…) e aparece só em parte dos lotes — o que a visita de
// enriquecimento (teto por rodada) ou a API trouxe. Medido: 341 lotes com o PDF e outros 158 do
// MESMO leilão sem ele. Aqui o edital achado em qualquer lote vai para os irmãos; o salvamento une
// com os anexos do banco, então nada se perde. Só PDF de evento: matrícula/laudo são do LOTE.
function compartilharEditalDoLeilao(imoveis, fonte) {
  const porLeilao = new Map();
  for (const im of imoveis) {
    if (!im._leilaoId || !Array.isArray(im.anexos)) continue;
    const ed = im.anexos.find((a) => a?.tipo === 'edital' && RE_PDF_DO_EVENTO.test(a.url || ''));
    if (ed && !porLeilao.has(im._leilaoId)) porLeilao.set(im._leilaoId, ed);
  }
  let n = 0;
  for (const im of imoveis) {
    const ed = im._leilaoId && porLeilao.get(im._leilaoId);
    if (!ed) continue;
    const atuais = Array.isArray(im.anexos) ? im.anexos : [];
    if (atuais.some((a) => a?.url === ed.url)) continue;
    im.anexos = [...atuais, { ...ed }];
    n++;
  }
  if (n) console.log(`    ${fonte}: edital do leilão compartilhado com ${n} lote(s) do mesmo leilão`);
}

// ─── REDE SUPERBID — VEÍCULOS (piloto, 13/09) ──────────────────────────────────
// Mesma API do scraperSuperbidNet (offer-query.superbid.net/offers) — só troca o filtro de
// categoria. DIFERENÇA DELIBERADA do modo imóvel: lá o filtro `product.productType.
// description:imoveis;` (linha ~824) é usado com confiança porque já foi confirmado em
// produção há meses. O valor equivalente para veículo NUNCA foi confirmado ao vivo — não dá
// pra reescrever este scraper apostando num nome de categoria adivinhado ("forma nº 10" do
// CLAUDE.md: número plausível medindo a coisa errada, aqui seria "0 veículos" por string
// errada, lido como "sem veículo à venda"). Por isso: tenta "veiculos" primeiro e, se a 1ª
// página vier vazia, cai para SEM filtro de categoria + filtro CLIENT-SIDE por productType/
// subCategory — o MESMO mecanismo que o modo `stores` já usa (linha ~859) para separar
// imóvel do catálogo inteiro (imóvel+veículo+equipamento+sucata). Mais lento no pior caso,
// nunca silenciosamente vazio por nome de categoria errado.
const RE_TIPO_VEICULO_SBID = /carros?\s*&\s*motos|caminh[õo]es|[ôo]nibus|ve[ií]cul/i;
const RE_SUB_NAO_VEICULO_SBID = /pe[çc]as|rodas?\b|pneus?|motor(es)?\b|acess[óo]rios|ferramentas|bombas|redutor|turbina|som\b|equipamento/i;
export function ehVeiculoSuperbid(tipoProduto, subCategoria) {
  return RE_TIPO_VEICULO_SBID.test(tipoProduto || '') && !RE_SUB_NAO_VEICULO_SBID.test(subCategoria || '');
}

// ENCERRAMENTO DA OFERTA SUPERBID (30/09, print do dono: lote que fechava 12h04 de Brasília
// aparecia "Leilão encerrado" às 09h42). A consulta usa timeZoneId=America/Sao_Paulo, então
// `endDate` ("2026-09-30 12:04:30") é hora de BRASÍLIA sem fuso — gravado numa coluna timestamptz,
// o Postgres lê como UTC e o lote "encerra" 3 h antes: 7.623 de 7.644 veículos estavam assim.
// `endDateTime` é epoch em ms (instante absoluto, sem ambiguidade) e vence; na falta dele, o texto
// ganha o fuso de Brasília explícito (a consulta pediu esse fuso).
export function dataFimSuperbid(of) {
  const ms = Number(of?.endDateTime);
  if (ms > 0) return new Date(ms).toISOString();
  const t = String(of?.endDate || '').trim();
  return /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(t) ? `${t.replace(' ', 'T')}-03:00` : null;
}

// FICHA DO VEÍCULO na oferta Superbid (14/10, print do dono: Palio Weekend "sem FIPE — faltam marca, modelo
// ou ano"). A oferta tem `product.template.groups[].properties[]` com ids marca/modelo/anofabricacao/
// anomodelo, mas a coleta pedia uma `fieldList` sem `product.template` e lia o ano só do texto livre —
// 1.217 veículos SUPERBID ativos sem ano, logo sem FIPE. Ano fora de faixa ou modelo < fabricação → descarta.
export function fichaVeiculoSuperbid(template) {
  const props = {};
  for (const g of (template && Array.isArray(template.groups) ? template.groups : [])) {
    for (const pr of (Array.isArray(g?.properties) ? g.properties : [])) {
      const v = String(pr?.value ?? '').trim();
      if (pr?.id && v && !(pr.id in props)) props[pr.id] = v;
    }
  }
  const lim = new Date().getFullYear() + 1;
  const ano = (x) => { const n = Number(String(x || '').match(/\b(19[5-9]\d|20[0-4]\d)\b/)?.[1]); return n && n <= lim ? n : null; };
  let fab = ano(props.anofabricacao), mod = ano(props.anomodelo);
  if (!fab && mod) fab = mod;
  if (fab && mod && (mod < fab || mod - fab > 1)) mod = null;
  // FIPE da ficha (`valortabelafipe`, ~54% das ofertas de carro em 14/10) e MOTOR ("Condições Gerais", só
  // alguns vendedores preenchem). A FIPE vai para `valor_fipe_leiloeiro`: o trigger do banco só a usa quando
  // não há FIPE consultada por nós, com fipe_status 'leiloeiro' — a origem fica visível na tela.
  const fipe = Number(String(props.valortabelafipe || '').replace(',', '.'));
  return {
    fipe: fipe >= 1000 && fipe <= 5_000_000 ? Math.round(fipe) : null,
    motor: props.motor ? props.motor.slice(0, 40) : null,
    marca: props.marca ? props.marca.toUpperCase().slice(0, 60) : null,
    modelo: props.modelo ? props.modelo.slice(0, 120) : null,
    ano_fabricacao: fab, ano_modelo: fab ? mod : null,
  };
}

async function scraperSuperbidVeiculos(browser, { portalId = '[2]', fonte, leiloeiro, prefix, baseSite }) {
  console.log(`  ${leiloeiro} (veículos, piloto) — API offers (portal ${portalId})...`);
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  try {
    await page.goto(`${baseSite}/categorias/carros-motos`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await new Promise(r => setTimeout(r, 2000));

    // GALERIA DE FOTOS (29/09, print do dono: veículo com UMA foto só). Os 7.142 veículos SUPERBID
    // gravavam só `thumbnailUrl`. A galeria (`product.galleryJson`) só vem no payload SEM fieldList
    // (mesmo achado dos imóveis, 17/09 — ver scraperSuperbidNet) → 2ª passada aditiva. Aqui fica
    // LIGADA por padrão (~70 páginas, fetch grátis dentro do navegador); SUPERBID_VEIC_GALERIA=0 desliga.
    const comGaleria = process.env.SUPERBID_VEIC_GALERIA !== '0';
    const { offers: lista, comFiltro, totalApi, falhou } = await page.evaluate(async ([portal]) => {
      const FIELDS = 'id;linkURL;price;priceFormatted;endDate;endDateTime;offerStatus;store;product.shortDesc;product.location;product.productType;product.subCategory;product.thumbnailUrl;product.template;auction;offerDetail;offerDescription';
      // FILTRO POR ID DO TIPO (08/10, #178). `productType.description:veiculos` sempre voltou
      // total=0 (a descrição é "Carros & Motos" / "Caminhões & Ônibus") → a coleta caía no modo
      // SEM filtro: 20.455 ofertas abertas de todos os tipos contra o teto de 100 páginas (10.000),
      // ordenadas por endDate — os veículos que encerram mais tarde NUNCA chegavam. Por id
      // (10 = Carros & Motos, 11 = Caminhões & Ônibus) são 8.417 e cabem inteiros. O filtro local
      // (ehVeiculoSuperbid) continua valendo para tirar peças/acessórios.
      const apiUrl = (n, comFiltro) =>
        `https://offer-query.superbid.net/offers/?portalId=${portal}&locale=pt_BR&timeZoneId=America/Sao_Paulo&searchType=opened&${comFiltro ? 'filter=product.productType.id:[10,11];&' : ''}pageNumber=${n}&pageSize=100&orderBy=endDate:asc&fieldList=${FIELDS}`;
      const buscar = async (n, comFiltro) => {
        try { const r = await fetch(apiUrl(n, comFiltro), { headers: { Accept: 'application/json' } }); if (!r.ok) return null; const d = await r.json(); if (n === 1 && Number.isFinite(Number(d.total))) totalApi = Number(d.total); return d.offers || d.content || d.results || d.items || (Array.isArray(d) ? d : []); }
        catch { return null; } // padrao-ok: falha de rede/parse na página N vira array vazio e quebra a paginação naturalmente logo abaixo — mesmo padrão de scraperSuperbidNet (imóveis, linha ~827) e scraperSodreVeiculos
      };
      let comFiltro = true, totalApi = null, falhou = false;
      let first = await buscar(1, true);
      if (!first || !first.length) { comFiltro = false; first = await buscar(1, false); }
      const all = [...(first || [])];
      if (first && first.length >= 100) {
        for (let n = 2; n <= 100; n++) {
          const arr = await buscar(n, comFiltro);
          if (!arr) { falhou = true; break; }
          if (!arr.length) break;
          all.push(...arr);
          if (arr.length < 100) break;
        }
      }
      return { offers: all, comFiltro, totalApi, falhou };
    }, [portalId]);
    // 2ª passada (galeria + loja completa) em UM evaluate POR PÁGINA, com timeout por fetch (revisão
    // 29/09): dentro do evaluate da listagem, ~72 páginas pesadas somavam mais que o protocolTimeout
    // do puppeteer (180 s) — o evaluate lançava e o catch lá embaixo devolvia [] = os 7 mil veículos
    // do dia perdidos por causa de FOTO. Agora falha da galeria só para a galeria.
    const galeria = {};
    const lojasCheias = {};
    if (comGaleria && lista.length) {
      for (let n = 1; n <= 100; n++) {
        let pg;
        try {
          pg = await page.evaluate(async ([portal, comFiltro, n]) => {
            const url = `https://offer-query.superbid.net/offers/?portalId=${portal}&locale=pt_BR&timeZoneId=America/Sao_Paulo&searchType=opened&${comFiltro ? 'filter=product.productType.id:[10,11];&' : ''}pageNumber=${n}&pageSize=100&orderBy=endDate:asc`;
            const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(45000) });
            if (!r.ok) return { erro: `HTTP ${r.status} na página ${n}` };
            const d = await r.json();
            const arr = d.offers || d.content || d.results || d.items || (Array.isArray(d) ? d : []);
            const galeria = {}, lojas = {};
            for (const of of arr) {
              const gid = of.id || of.offerId;
              const g = of.product?.galleryJson;
              if (gid && Array.isArray(g)) { const links = g.map((f) => f?.link).filter(Boolean); if (links.length) galeria[gid] = links.slice(0, 30); }
              // CONTATO DE CADA LEILOEIRO (29/09): o `store` completo (com `ticker`, onde a loja publica
              // o e-mail) só vem neste payload sem fieldList. Um por loja, cru; o parse é o de lojaSuperbid.
              const nomeLoja = of.store && (of.store.description || of.store.name);
              if (nomeLoja && !lojas[nomeLoja]) lojas[nomeLoja] = JSON.stringify(of.store).slice(0, 3000);
            }
            return { n: arr.length, galeria, lojas };
          }, [portalId, comFiltro, n]);
        } catch (e) { galeria.__erro = `página ${n}: ${String(e?.message || e).slice(0, 80)}`; break; }
        if (pg.erro) { galeria.__erro = pg.erro; break; }
        Object.assign(galeria, pg.galeria);
        for (const [k, v] of Object.entries(pg.lojas)) if (!lojasCheias[k]) lojasCheias[k] = v;
        if (pg.n < 100) break;
      }
    }
    const erroGaleria = galeria.__erro; delete galeria.__erro;
    if (comGaleria) console.log(`    ${leiloeiro} (veículos): galeria capturada em ${Object.keys(galeria).length} oferta(s)${erroGaleria ? ` · parou: ${erroGaleria}` : ''}`);

    console.log(`    ${leiloeiro} (veículos): ${lista.length} offers coletadas (categoria ${comFiltro ? '"tipo 10+11" confirmada' : 'NÃO confirmada — filtrando aqui por productType/subCategory'})`);
    const str = (v) => (typeof v === 'string' ? v : (v == null ? '' : String(v?.description ?? v?.name ?? '')));
    const seen = new Set();
    const pendentes = [];
    for (const of of lista) {
      const p = of.product || {};
      const id = of.id || of.offerId;
      if (!id || seen.has(id)) continue;
      // SÓ VEÍCULO (25/09, print do dono: "Rodas de Land Rover" na busca de veículos). O filtro
      // da API (`productType.description:veiculos`) volta vazio e caía neste filtro local, que
      // aceitava qualquer "moto…": Motobombas (207), Motores Elétricos (86), Motoniveladoras (55),
      // Redutores… — e as PEÇAS de dentro de "Carros & Motos" (rodas, pneus, motores, acessórios).
      // Agora vale SEMPRE, com filtro API ou sem: tipo de produto de veículo + subcategoria que
      // não seja peça/acessório/equipamento. Sucata e sinistrado continuam (são veículos).
      if (!ehVeiculoSuperbid(str(p.productType), str(p.subCategory))) continue;
      seen.add(id);
      const loc = (p.location && typeof p.location === 'object') ? p.location : {};
      const locStr = typeof p.location === 'string' ? p.location : (loc.city || '');
      const det = of.offerDetail || {};
      const valMin = precoVendaDiretaSuperbid(of, det) || parseFloat(det.initialBidValue || det.currentMinBid || of.price || 0);
      if (!valMin) continue;
      const titulo = (str(p.shortDesc) || str(of.title) || `Veículo ${leiloeiro}`).slice(0, 180);
      const partesDesc = [textoDaOferta(of.offerDescription), str(p.shortDesc)]
        .map((x) => x.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
      // 20/09: mesmo fix — texto real do leiloeiro (offerDescription/offerDetail), não título.
      const ficha = fichaVeiculoSuperbid(p.template);
      // "Motor: <valor>" da ficha entra no texto: o classificador do banco (motor_status_do_texto) lê esse formato.
      const descBase = (partesDesc.join(' — ') || titulo);
      const descricao = (ficha.motor && !/motor\s*:/i.test(descBase) ? `${descBase} · Motor: ${ficha.motor}` : descBase).slice(0, 8000);
      const textoCompleto = `${titulo} ${descricao}`;
      const estadoMatch = (locStr || '').match(/[-–]\s*([A-Z]{2})\s*$/);
      const linkURL = str(of.linkURL);
      const link_lote = linkURL.startsWith('http') ? linkURL : (linkURL ? `${baseSite}${linkURL}` : `${baseSite}/oferta/${id}`);
      const anoMatch = textoCompleto.match(REGEX_ANO);
      const valAval = parseFloat(det.referenceValue || det.directSaleValue || 0) || null;
      pendentes.push({
        id, link_lote, textoCompleto,
        base: {
          // O leiloeiro de verdade é a loja (store) da oferta (28/09) — o rótulo da plataforma
          // fica só de reserva. Era "Superbid" para os 6.851 veículos.
          fonte, fonte_id: `${prefix}_veic_${id}`, leiloeiro: (lojaSuperbid(of.store).nome || leiloeiro).slice(0, 120), titulo, descricao,
          // FICHA da oferta primeiro (14/10): `product.template` traz marca/modelo/ano em campos próprios;
          // o texto livre fica de reserva para oferta sem ficha.
          marca: ficha.marca || (textoCompleto.match(MARCAS_VEICULO)?.[0]?.toUpperCase() ?? null),
          tipo_veiculo: classificarTipoVeiculo(textoCompleto),
          modelo: ficha.modelo,
          ano_fabricacao: ficha.ano_fabricacao || (anoMatch?.[1] ? Number(anoMatch[1]) : null),
          ano_modelo: ficha.ano_fabricacao ? ficha.ano_modelo : (anoMatch?.[2] ? Number(anoMatch[2]) : null),
          placa: textoCompleto.match(REGEX_PLACA)?.[1]?.toUpperCase().replace(/\s/g, '') ?? null,
          km: textoCompleto.match(REGEX_KM)?.[1] ? Number(textoCompleto.match(REGEX_KM)[1].replace(/\./g, '')) : null,
          valor_minimo: valMin,
          valor_piso_proposta: pisoPropostaSuperbid(of, valMin, det),
          valor_avaliacao: valAval,
          valor_fipe_leiloeiro: ficha.fipe,
          desconto_percentual: descontoPercentualVeiculo(valMin, valAval),
          modalidade: ehJudicialSuperbid(of) ? 'judicial' : 'extrajudicial', // 24/12: o teste antigo lia o campo errado de subMarketplaces e nunca dava judicial
          cidade: toTitleCase((locStr || '').replace(/\s*[-–]\s*[A-Z]{2}\s*$/, '').trim()),
          estado: (estadoMatch?.[1] || loc.state || loc.uf || '').toString().toUpperCase().slice(0, 2) || null,
          link_lote,
          fotos: galeria[id]?.length ? galeria[id] : (p.thumbnailUrl ? [p.thumbnailUrl] : []),
          // Anexos: a API já traz PDF quando existe (mesmo walker do imóvel Superbid,
          // 13/09, pedido do dono) — a visita à página do lote (abaixo) só completa
          // quando a API não trouxe nada.
          anexos: extrairAnexosPdfDeObjeto(of),
          forma_pagamento: 'a_vista',
          data_leilao: dataFimSuperbid(of),
          motor_alerta: REGEX_MOTOR_ALERTA.test(textoCompleto) || null,
          ipva_situacao: (textoCompleto.match(REGEX_IPVA)?.[1] || '').toUpperCase() || null,
          ativo: true,
          raw: of,
          atualizado_em: new Date().toISOString(),
        },
      });
    }
    // Pátio recebe TAMBÉM o texto da página do lote (mesmo motivo do ajuste da Suporte,
    // 13/09) — a API já entrega descrição rica, mas a página do lote pode ter texto que a
    // API não expõe (ex.: seção "Documentação"/condição do bem). Bounded: com 3.200+ ofertas
    // num catálogo só, visitar todas seria caro — 60 por rodada já é ganho sobre 0, e o
    // upsert diário vai cobrindo mais lotes ao longo do tempo.
    // 20/09: cap dobrado (60→120) — com 4.300+ ofertas, 60/rodada dava só ~1,4% de cobertura
    // por dia (3-4% acumulado); classificarPatio() é conservador por desenho (nunca cria falso
    // "confirmado"), então mais cobertura só aumenta veículos legitimamente exibidos, nunca risco.
    const detalhePorId = await visitarTextoDetalhe(browser, pendentes, {
      getUrl: (x) => x.link_lote, getId: (x) => x.id, max: 120, label: `${leiloeiro} veículos`,
    });
    const registros = pendentes.map((x) => {
      const detalhe = detalhePorId.get(x.id);
      const extra = detalhe?.texto || '';
      const { status: statusPatio, motivo: statusPatioMotivo } = classificarPatioSuperbid(x.base.raw, extra ? `${x.textoCompleto} ${extra}` : x.textoCompleto);
      return {
        ...x.base,
        anexos: x.base.anexos || detalhe?.anexos,
        status_patio: statusPatio, status_patio_motivo: statusPatioMotivo,
      };
    });
    console.log(`    ${leiloeiro} (veículos): ${registros.length} registros mapeados`);
    // Lista ABERTA completa? (#178) Só com o filtro por tipo confirmado, nenhuma página falhada e
    // ≥ 97% do `total` da API (oferta que encerra no meio da paginação desloca a página seguinte).
    // `reconciliarSumidosSuperbidVeic` só age com isso verdadeiro — e mesmo assim confere por id.
    registros.idsAbertos = new Set(lista.map((of) => String(of.id || of.offerId)).filter(Boolean));
    registros.enumeracaoCompleta = !!(comFiltro && !falhou && totalApi && registros.idsAbertos.size >= totalApi * 0.97);
    console.log(`    ${leiloeiro} (veículos): enumeração ${registros.enumeracaoCompleta ? 'COMPLETA' : 'INCOMPLETA'} (${registros.idsAbertos.size}/${totalApi ?? '?'}${falhou ? ', página falhou' : ''})`);
    {
      const porLoja = new Map();
      for (const of of lista) { const l = lojaSuperbid(of.store); if (l.nome && l.email && !porLoja.has(l.nome)) porLoja.set(l.nome, { leiloeiro: l.nome.slice(0, 120), email: l.email, obs: `store da oferta ${of.id || ''} (${fonte} veículos)` }); }
      // `store` completo da passada da galeria (29/09) — é onde o `ticker` com o e-mail aparece.
      for (const [nome, cru] of Object.entries(lojasCheias || {})) {
        if (porLoja.has(nome)) continue;
        let obj; try { obj = JSON.parse(cru); } catch { continue; } // padrao-ok: store truncado em 3000 chars não parseia — só perde essa loja
        const l = lojaSuperbid(obj);
        // E-mail da própria plataforma dentro do store não é o do leiloeiro.
        if (l.nome && l.email && !/@(superbid|sbid|sold)\./i.test(l.email)) porLoja.set(l.nome, { leiloeiro: l.nome.slice(0, 120), email: l.email, obs: `store completo (payload sem fieldList, ${fonte} veículos)` });
      }
      console.log(`    📧 ${fonte} veículos: ${Object.keys(lojasCheias || {}).length} loja(s) lidas no payload completo, ${porLoja.size} com e-mail`);
      await gravarContatosTenant(supabase, fonte, [...porLoja.values()]);
    }
    return registros;
  } catch (err) {
    console.log(`  Erro ${leiloeiro} (veículos): ${err.message.slice(0, 100)}`);
    return [];
  } finally {
    await page.close();
  }
}

// SUMIDOS DA LISTA ABERTA (08/10, #178). A Superbid encerra, retira ou remove oferta ANTES do
// `endDate` que gravamos (amostra: lote de 06/11 encerrado em 07/10; outro `removed: true`; outro
// que a API nem acha mais). O banco ficava com a data futura → nem a apuração (data passada) nem
// `desativar_leiloes_encerrados` chegavam: 2.160 veículos ativos assim em 08/10. Aqui, com a lista
// aberta COMPLETA, cada ativo de data futura que não está nela é conferido POR ID (nada é inferido
// da ausência — forma nº 4): some na API ou `removed` → desativa; encerrou → grava a data REAL, e a
// apuração + a regra dos 15 dias do dono seguem dali; ainda aberto (paginação deslocou) → nada.
// max 800 → 6000 (24/10): com 800 por rodada e o runner sem coletar alguns dias, acumularam 5.179 ativos
// de data futura sem atualização desde 20/10 — o dono abriu um (Porsche Macan, oferta 5025255) e o link
// dava "Página não encontrada". Cada conferência é 1 GET leve na API pública (20 em paralelo, ~5 min no total).
async function reconciliarSumidosSuperbidVeic(browser, registros, { fonte = 'SUPERBID', prefixo = 'sbid_veic_', baseSite = 'https://www.superbid.net', max = 6000 } = {}) {
  if (!registros?.enumeracaoCompleta) { console.log('    sumidos (veículos SUPERBID): PULADO — enumeração incompleta'); return; }
  const abertos = registros.idsAbertos;
  const candidatos = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabase.from('veiculos_leilao').select('id, fonte_id').eq('fonte', fonte).eq('ativo', true)
      .gt('data_leilao', new Date().toISOString()).order('id').range(de, de + 999);
    if (error) { console.log(`    sumidos: leitura falhou (${String(error.message).slice(0, 100)}) — PULADO`); return; }
    for (const v of data) { const oid = String(v.fonte_id || '').replace(prefixo, ''); if (/^\d+$/.test(oid) && !abertos.has(oid)) candidatos.push({ ...v, oid }); }
    if (data.length < 1000) break;
  }
  if (!candidatos.length) { console.log('    sumidos (veículos SUPERBID): nenhum'); return; }
  const alvo = candidatos.slice(0, max);
  const page = await browser.newPage();
  const cont = { desativados: 0, redatados: 0, abertos: 0, falhas: 0 };
  try {
    await page.goto(`${baseSite}/categorias/carros-motos`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {}); // padrao-ok: só dá a origem ao fetch; se a navegação falhar, cada consulta abaixo falha e conta em `falhas`
    for (let i = 0; i < alvo.length; i += 20) {
      const fatia = alvo.slice(i, i + 20);
      const resp = await page.evaluate(async (ids) => Promise.all(ids.map(async (id) => {
        try {
          const r = await fetch(`https://offer-query.superbid.net/offers/?portalId=[2,15]&locale=pt_BR&timeZoneId=America/Sao_Paulo&filter=id:${id}&pageNumber=1&pageSize=5&fieldList=id;endDate;endDateTime;offerStatus`, { headers: { Accept: 'application/json' } });
          if (!r.ok) return { id, erro: `HTTP ${r.status}` };
          const d = await r.json();
          if (!Number.isFinite(Number(d.total))) return { id, erro: 'resposta sem total' };
          return { id, total: Number(d.total), of: (d.offers || [])[0] || null };
        } catch (e) { return { id, erro: String(e?.message || e).slice(0, 80) }; }
      })), fatia.map((c) => c.oid));
      for (const [k, r] of resp.entries()) {
        const c = fatia[k];
        if (r.erro) { cont.falhas++; continue; }
        if (r.total === 0 || r.of?.offerStatus?.removed === true) {
          const { data, error } = await supabase.from('veiculos_leilao').update({ ativo: false }).eq('id', c.id).eq('ativo', true).select('id');
          if (error) cont.falhas++; else cont.desativados += data.length;
          continue;
        }
        const fim = dataFimSuperbid(r.of || {});
        if (fim && new Date(fim) <= new Date()) {
          const { data, error } = await supabase.from('veiculos_leilao').update({ data_leilao: fim }).eq('id', c.id).select('id');
          if (error) cont.falhas++; else cont.redatados += data.length;
        } else cont.abertos++;
      }
    }
  } finally { await page.close(); }
  console.log(`    sumidos (veículos SUPERBID): ${candidatos.length} fora da lista aberta, ${alvo.length} conferidos por id → ${cont.desativados} desativados (removidos/sem oferta), ${cont.redatados} com data real de encerramento (vão à apuração), ${cont.abertos} ainda abertos, ${cont.falhas} falhas`);
}

// ─── BANCO DO BRASIL ──────────────────────────────────────────────────────────

async function scraperBancoBrasil(browser, pageNum = 1) {
  console.log(`  Banco do Brasil página ${pageNum}...`);
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({
    'Accept-Language': 'pt-BR,pt;q=0.9',
    'Referer': 'https://www.bb.com.br/',
  });

  try {
    // Portal de venda de imóveis do BB (licitacoes-e-leiloes.bb.com.br mudou de domínio)
    const base = 'https://www43.bb.com.br/portalbb/leiloes';
    const url = pageNum === 1 ? base : `${base}?pagina=${pageNum}`;

    const respostas = await capturarRespostasJSON(page, url, {
      waitSelector: '[class*="card"], [class*="lote"], [class*="produto"], article',
      timeout: 25000,
    });

    let lotes = [];
    for (const { url: apiUrl, data } of respostas) {
      const candidato = data?.lotes || data?.imoveis || data?.items || data?.data
        || data?.results || data?.content || (Array.isArray(data) ? data : null);
      if (candidato?.length >= 2) {
        console.log(`    BB p${pageNum}: API em ${apiUrl.slice(0, 80)} (${candidato.length} itens)`);
        lotes = candidato;
        break;
      }
    }

    if (!lotes.length) {
      lotes = await page.evaluate(() => {
        const items = [];
        const cards = document.querySelectorAll(
          '[class*="card"], [class*="lote"], [class*="produto"], [class*="imovel"], article, [data-id]'
        );
        cards.forEach(card => {
          const link = card.querySelector('a[href]');
          const titulo = card.querySelector('h1,h2,h3,h4,[class*="title"],[class*="titulo"],[class*="nome"]');
          const valorEl = card.querySelector('[class*="price"],[class*="valor"],[class*="preco"],[class*="lance"]');
          const imgEl = card.querySelector('img');
          const locEl = card.querySelector('[class*="local"],[class*="cidade"],[class*="uf"]');
          const valor = valorEl?.textContent || card.textContent.match(/R\$\s*[\d.,]+/)?.[0] || '';
          if (!valor) return;
          items.push({
            _dom: true,
            href: link?.href || '',
            titulo: titulo?.textContent?.trim() || '',
            valor: valor.trim(),
            foto: imgEl?.src || imgEl?.dataset?.src || null,
            local: locEl?.textContent?.trim() || '',
          });
        });
        return items;
      });
      if (lotes.length) console.log(`    BB p${pageNum}: DOM fallback — ${lotes.length} cards`);
    }

    if (!lotes.length) {
      console.log(`    BB p${pageNum}: 0 imóveis`);
      return [];
    }

    const imoveis = lotes.map((lot, idx) => {
      if (lot._dom) {
        const valor = parseBRL(lot.valor);
        if (!valor) return null;
        const id = lot.href.split('/').filter(Boolean).pop()?.split('?')[0] || `${pageNum}_${idx}`;
        return {
          fonte: 'BB',
          fonte_id: `bb_${id}`,
          titulo: lot.titulo.slice(0, 120) || `Imóvel BB`,
          tipo: normalizarTipo(lot.titulo),
          modalidade: 'extrajudicial',
          estado: lot.local.slice(-2).toUpperCase() || '',
          cidade: lot.local.replace(/[/-]\s*[A-Z]{2}$/, '').trim(),
          bairro: '',
          endereco: '',
          valor_avaliacao: 0,
          valor_minimo: valor,
          area_m2: 0,
          descricao: '',
          link_edital: lot.href || 'https://licitacoes-e-leiloes.bb.com.br',
          link_foto: lot.foto,
          leiloeiro: 'Banco do Brasil',
          data_leilao: null,
          forma_pagamento: 'a_vista',
        };
      }

      const id = lot.id || lot.codImovel || lot.codigo || idx;
      const tipo = lot.tipoImovel || lot.tipo || lot.descTipo || '';
      const valMin = parseBRL(lot.precoVenda || lot.valorVenda || lot.vlrVenda || lot.preco || lot.lance_inicial || 0);
      const valAval = parseBRL(lot.valorAvaliacao || lot.vlrAvaliacao || lot.avaliacao || 0);
      if (!valMin) return null;

      return {
        fonte: 'BB',
        fonte_id: `bb_${id}`,
        titulo: `${tipo || 'Imóvel'} — ${toTitleCase(lot.cidade || lot.municipio || '')} ${lot.uf || lot.estado || ''}`.trim(),
        tipo: normalizarTipo(tipo),
        modalidade: (lot.modalidade || '').toLowerCase().includes('leil') ? 'judicial' : 'extrajudicial',
        estado: lot.uf || lot.estado || '',
        cidade: toTitleCase(lot.cidade || lot.municipio || ''),
        bairro: toTitleCase(lot.bairro || ''),
        endereco: toTitleCase(lot.logradouro || lot.endereco || ''),
        valor_avaliacao: valAval,
        valor_minimo: valMin,
        area_m2: parseFloat(lot.areaTotal || lot.area || 0),
        descricao: lot.descricao || lot.complemento || '',
        link_edital: lot.linkAcesso || lot.urlImovel || lot.link
          || `https://licitacoes-e-leiloes.bb.com.br/imovel/${id}`,
        link_foto: lot.foto || lot.urlFoto || lot.imagemPrincipal || null,
        leiloeiro: 'Banco do Brasil',
        data_leilao: lot.dataLeilao || lot.dtLeilao || null,
        forma_pagamento: 'a_vista',
      };
    }).filter(Boolean);

    console.log(`    BB p${pageNum}: ${imoveis.length} imóveis`);
    return imoveis;
  } catch (err) {
    console.log(`    Erro BB p${pageNum}: ${err.message.slice(0, 80)}`);
    return [];
  } finally {
    await page.close();
  }
}

// ─── RELATÓRIO DE CAPTAÇÃO ────────────────────────────────────────────────────

// Extrai a data do próximo leilão do HTML da página do lote (mesma lógica do
// api/enriquecer-lote.js): ancora em leilão/praça/encerra/data e pega a próxima
// data futura. Retorna 'YYYY-MM-DD' ou null.
function extrairDataLeilaoHTML(html) {
  if (!html) return null;
  // Sem a vitrine de outros lotes ("Veja também"): pegar a MENOR data futura da página inteira
  // escolheria a data de um vizinho mais cedo (ver cortarOutrosLotes, 23/09).
  const txt = cortarOutrosLotes(html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' '));
  const re = /(?:leil[ãa]o|pra[çc]a|encerra|licita[çc][ãa]o|data)[^0-9]{0,40}(\d{2})\/(\d{2})\/(\d{2,4})/gi;
  const ontem = Date.now() - 86400000;
  const limite = Date.now() + 400 * 86400000;
  const futuras = [];
  let m;
  while ((m = re.exec(txt))) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    const t = Date.parse(`${y}-${m[2]}-${m[1]}`);
    if (!isNaN(t) && t >= ontem && t < limite) futuras.push(t);
  }
  if (!futuras.length) return null;
  return new Date(Math.min(...futuras)).toISOString().slice(0, 10);
}

// Preenche data_leilao dos imóveis ZUK visitando a página de cada lote NO NAVEGADOR
// (a data do PortalZuk é renderizada por JavaScript — um fetch cru não a enxerga).
// Roda no runner do GitHub, grátis. Best-effort com teto de tempo p/ não estourar
// o timeout da Action (o scrape continua e salva mesmo se não der tempo de todos).
// FILA DAS DATAS ZUK (06/10). A visita às páginas tem teto de 25 min e parava em ~644 de 946 —
// e como a listagem vem sempre na mesma ordem, os MESMOS ~300 do fim nunca eram visitados: 156
// lotes ativos sem data nenhuma (sem data, o gate de leilão encerrado falha aberto). Pior: o
// mapeador manda `data_leilao: null` e o merge do salvarImoveis não preserva data, então lote não
// visitado PERDIA a data que já tinha. Agora: (1) cada lote parte da data que o banco já conhece
// (não visitado mantém); (2) a visita começa por quem não tem data, depois data vencida, depois o
// resto — o corte do teto cai sobre lotes já datados. `ordem` não muda o que é salvo (o array volta
// para a ordem original), só quem é visitado primeiro.
async function priorizarDatasZuk(imoveis) {
  const ids = imoveis.map(im => im.fonte_id).filter(Boolean);
  const conhecidas = new Map();
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabase.from('imoveis_leilao')
      .select('fonte_id, data_leilao, data_leilao_2').in('fonte_id', ids.slice(i, i + 150));
    if (error) { console.log(`    PortalZuk: datas conhecidas não lidas (${String(error.message).slice(0, 60)}) — segue na ordem da listagem`); return; }
    for (const r of data || []) conhecidas.set(r.fonte_id, r);
  }
  const hoje = new Date().toISOString().slice(0, 10);
  const peso = (im) => {
    const k = conhecidas.get(im.fonte_id);
    if (k?.data_leilao && !im.data_leilao) im.data_leilao = k.data_leilao;
    if (k?.data_leilao_2 && !im.data_leilao_2) im.data_leilao_2 = k.data_leilao_2;
    if (!k?.data_leilao && !k?.data_leilao_2) return 0;                       // sem data: primeiro
    const ultima = String(k.data_leilao_2 || k.data_leilao || '').slice(0, 10);
    return ultima < hoje ? 1 : 2;                                              // vencida, depois o resto
  };
  const ordenados = imoveis.map((im, i) => ({ im, i, p: peso(im) })).sort((a, b) => a.p - b.p || a.i - b.i);
  const semData = ordenados.filter(o => o.p === 0).length;
  imoveis.ordemDatas = ordenados.map(o => o.im);
  console.log(`    PortalZuk: ${semData} lote(s) sem data no banco vão primeiro na visita`);
}

async function enriquecerDatasZuk(browser, imoveis) {
  const DEADLINE = Date.now() + 25 * 60 * 1000; // teto de 25 min
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  // Acelera: não baixa imagem/css/fonte — só precisamos do texto renderizado.
  try {
    await page.setRequestInterception(true);
    page.on('request', req => {
      const t = req.resourceType();
      if (t === 'image' || t === 'media' || t === 'font' || t === 'stylesheet') req.abort();
      else req.continue();
    });
  } catch { /* segue sem interceptar */ }
  let ok = 0, edt = 0, feitos = 0, pracas2 = 0, parcelados = 0;
  for (const im of (imoveis.ordemDatas || imoveis)) {
    if (Date.now() > DEADLINE) { console.log('    PortalZuk: teto de tempo das datas atingido'); break; }
    if (!im.link_edital) continue;
    try {
      await page.goto(im.link_edital, { waitUntil: 'networkidle2', timeout: 20000 });
      const txt = await page.evaluate(() => document.body?.innerText || '');
      const d = extrairDataLeilaoHTML(txt);
      if (d) { im.data_leilao = d; ok++; }
      // 1ª e 2ª praça da tabela de lances (24/09): sem a 2ª, `data_fim` vencia na 1ª e a limpeza
      // horária tirava da vitrine o lote cuja 2ª praça — a mais barata — ainda ia acontecer.
      const pr = pracasZuk(cortarOutrosLotes(txt.replace(/\s+/g, ' ')));
      if (pr.p1) im.data_leilao = pr.p1.data;
      if (pr.p2) { im.data_leilao_2 = pr.p2.ts; pracas2++; }
      // Mesma visita: captura área e ocupação do texto do lote (grátis) — o Zuk
      // não traz área na listagem, só na página interna.
      const ext = extrairDaDescricao(txt);
      // ÁREA: o Zuk mostra "Metragem total" E a útil — que o site rotula "Metragem
      // PRIVATIVA" (medido em 02/09 no lote Z37106: total 124,04 · privativa 54,55). O
      // regex só aceitava "útil", então caía na TOTAL, e o relatório de mercado saiu com
      // R$ 12.718/m² × 124,04 m² = R$ 1,58 mi num apartamento de 54,55 m² (2,3× o valor).
      // Para preço/m² usar a PRIVATIVA/útil; cai p/ total, e só então para a área genérica.
      // E a privativa SOBRESCREVE uma área já gravada: os 480 lotes ZUK entraram com a
      // total antes deste conserto, e `!im.area_m2` os deixaria errados para sempre.
      const utilTxt  = (txt.match(/metragem\s*(?:[úu]til|privativa)[^\d]*([\d.,]+)\s*m/i) || [])[1];
      const totalTxt = (txt.match(/metragem\s*total[^\d]*([\d.,]+)\s*m/i) || [])[1];
      const areaUtil = utilTxt ? numeroArea(utilTxt) : 0;
      const areaZuk = areaUtil || (totalTxt ? numeroArea(totalTxt) : (ext.area_m2 || 0));
      if (areaUtil > 0 && areaUtil !== Number(im.area_m2 || 0)) im.area_m2 = areaUtil;
      else if (areaZuk && !im.area_m2) im.area_m2 = areaZuk;
      if (ext.ocupacao && !im.ocupacao) im.ocupacao = ext.ocupacao;
      // FORMAS DE PAGAMENTO (02/12, #557): o card grava 'a_vista' em todo lote; a página diz o que o vendedor oferece
      // (lib/zuk-detalhe.mjs pagamentoZuk). O bloco vai para `condicoes_plataforma`, e o gatilho do banco
      // (forma_pagamento_do_texto) o preserva quando a rodada seguinte não revisitar o lote — sem isso o 'a_vista' do
      // card rebaixaria o lote de novo. Judicial fica com a regra própria do banco (proposta parcelada é condicional).
      const pag = pagamentoZuk(txt);
      if (pag) {
        im.condicoes_plataforma = pag;
        if (pag.parcelamentoPermitido && im.modalidade !== 'judicial') { im.forma_pagamento = 'financiado'; parcelados++; }
      }
      // EDITAL PDF real (recon 18/07): na ZUK o link_edital é a PÁGINA do lote, não o
      // PDF. O <a> "Edital de venda" aponta p/ o PDF em documentacaoleilao.portalzuk;
      // "Condições de venda" → PDF de regras. Gravamos em anexos (o relatório documental
      // passa a ler o PDF certo, não a página) e em link_regras_venda — SEM tocar em
      // link_edital, que segue sendo a página do lote usada NESTA re-visita (sobrescrever
      // quebraria a próxima visita e o botão "Acessar leiloeiro"). O filtro por PDF/host
      // ignora "Matrícula do Imóvel", cujo anchor aponta p/ a própria página do lote.
      const docsZuk = await page.evaluate(() => {
        const ehPdf = (u) => /\.pdf(?:[?#]|$)/i.test(u || '') || /documentacaoleilao\.portalzuk\.com\.br/i.test(u || '');
        const acha = (re) => {
          for (const el of document.querySelectorAll('a[href]')) {
            const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (re.test(t) && ehPdf(el.href)) return el.href;
          }
          return null;
        };
        return { edital: acha(/edital/i), regras: acha(/condi[cç][õo]es\s*de\s*venda|regras/i) };
      });
      if (docsZuk.edital || docsZuk.regras) {
        if (!Array.isArray(im.anexos)) im.anexos = [];
        const jaTem = (u) => { const k = chaveDocCanonica(u) || u; return im.anexos.some(x => (chaveDocCanonica(x?.url) || x?.url) === k); };
        if (docsZuk.edital && !jaTem(docsZuk.edital)) { im.anexos.push({ nome: 'Edital de venda', url: docsZuk.edital, tipo: 'edital' }); edt++; }
        if (docsZuk.regras && !jaTem(docsZuk.regras)) im.anexos.push({ nome: 'Condições de venda', url: docsZuk.regras, tipo: 'regras' });
        if (docsZuk.regras && !im.link_regras_venda) im.link_regras_venda = docsZuk.regras;
      }
    } catch { /* best-effort */ }
    feitos++;
    if (feitos % 50 === 0) console.log(`    PortalZuk datas: ${feitos}/${imoveis.length} · ${ok} ok`);
  }
  try { await page.close(); } catch {}
  console.log(`    PortalZuk: datas preenchidas ${ok}/${imoveis.length} · 2ª praça ${pracas2} · editais PDF ${edt} · parcelados pelo vendedor ${parcelados}`);
  return imoveis;
}

// ─── PORTALZUK (ZUKERMAN) ─────────────────────────────────────────────────────
// Listagem server-rendered com SCROLL INFINITO (sem links de página). Card:
// .card-property → a[href*="/imovel/uf/cidade/..."] (title rico: tipo, endereço,
// cidade/UF, comitente), .card-property-price-lote (tipo), .card-property-address
// (cidade/UF), .card-property-news (ocupação), R$ no corpo (praças), img (foto).
async function scraperPortalZuk(browser) {
  console.log('  PortalZuk (Zukerman) — scroll infinito...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  try {
    await page.goto('https://www.portalzuk.com.br/leilao-de-imoveis', { waitUntil: 'networkidle2', timeout: 45000 });
    try { await page.waitForSelector('.card-property', { timeout: 10000 }); } catch {}
    // Prova de vida do acervo inteiro (15/11, #428): o JSON do mapa vem na 1ª página, antes de qualquer "Carregar mais".
    // Lido do HTML do servidor, não do DOM (o mapa pode nem ser montado no navegador sem tela).
    const mapaZuk = codigosMapaZuk(await page.content().catch((e) => { console.log(`    PortalZuk: mapa ilegível (${e.message.slice(0, 60)})`); return ''; }));
    console.log(`    PortalZuk: mapa da listagem com ${mapaZuk.size} lote(s)`);

    // A listagem tem um botão "Carregar mais" (#btn_carregarMais) que dispara o
    // POST leilao-de-imoveis/mais (rota Ziggy carrega.mais) e faz o append dos
    // próximos cards. O scroll puro NÃO aciona o botão — por isso parávamos em 30.
    // Clicamos o botão repetidamente (com scroll como fallback) até parar de crescer.
    //
    // O "/mais" TOMA 429 (25/09, recon-zuk-listagem.mjs): a 19ª chamada volta rate-limited, a
    // lista para de crescer com o botão AINDA na tela, e o laço antigo (3 voltas paradas) saía
    // achando que era o fim — ~480 de um acervo maior, e o sweep desligava como `sumiu_da_fonte`
    // lote com lance correndo (34 de 58 com 2ª praça futura estavam na listagem). Agora: 429 →
    // espera crescente e tenta de novo; se terminar com o botão visível, a coleta é PARCIAL e o
    // sweep não aposenta ninguém.
    let n429 = 0, ultimo429 = false;
    page.on('response', (res) => {
      if (/leilao-de-imoveis\/mais/.test(res.url()) && res.status() === 429) { n429++; ultimo429 = true; }
    });
    let prev = 0, estavel = 0, esperas429 = 0;
    for (let i = 0; i < 400 && estavel < 3; i++) {
      ultimo429 = false;
      const { n, botao } = await page.evaluate(() => {
        const btn = document.querySelector('#btn_carregarMais');
        const vis = !!(btn && btn.offsetParent !== null);
        if (vis) { btn.scrollIntoView({ block: 'center' }); btn.click(); }
        else { window.scrollTo(0, document.body.scrollHeight); }
        return { n: document.querySelectorAll('.card-property').length, botao: vis };
      });
      await new Promise(r => setTimeout(r, 2200));
      if (ultimo429 && esperas429 < 6) {
        esperas429++;
        const ms = 15000 * esperas429;
        console.log(`    PortalZuk: 429 no "carregar mais" com ${n} cards — espero ${ms / 1000}s e sigo`);
        await new Promise(r => setTimeout(r, ms));
        estavel = 0;
        continue;
      }
      if (n <= prev) estavel += botao ? 0.5 : 1; else { estavel = 0; prev = n; }
    }
    const botaoNoFim = await page.evaluate(() => { const b = document.querySelector('#btn_carregarMais'); return !!(b && b.offsetParent !== null); });

    const cards = await page.evaluate(() => {
      const norm = s => (s || '').replace(/\s+/g, ' ').trim();
      // Achado 19/09 (veículos ZUK, 64/64 registros): `.card-property-news` às vezes
      // embute um ícone SVG com <style> inline — `.textContent` lê o CSS junto ("Carro,
      // Ford/Focus... .st0{fill:none;stroke:#023B26;...}" foi parar na descrição do
      // cliente). Clona o nó e remove <style>/<script> ANTES de ler o texto.
      const textoLimpo = (el) => {
        if (!el) return '';
        const clone = el.cloneNode(true);
        clone.querySelectorAll('style,script').forEach((n) => n.remove());
        return norm(clone.textContent);
      };
      const out = [];
      document.querySelectorAll('.card-property').forEach(card => {
        const a = card.querySelector('a[href*="/imovel/"]');
        const href = (a?.href || '').split('?')[0];
        if (!href) return;
        const title = a?.getAttribute('title') || '';
        const tipo = textoLimpo(card.querySelector('.card-property-price-lote'));
        const addr = textoLimpo(card.querySelector('.card-property-address'));
        const ocup = textoLimpo(card.querySelector('.card-property-news'));
        const img = card.querySelector('img')?.getAttribute('src') || null;
        const valores = (card.textContent.match(/R\$\s*[\d.]+,\d{2}/g) || []);
        out.push({ href, title, tipo, addr, ocup, img, valores });
      });
      return out;
    });

    console.log(`    PortalZuk: ${cards.length} cards`);
    // LOTES DO MAPA FORA DA LISTA (15/11, pedido do dono). O "Carregar mais" para antes do fim (429) e 64 lotes do mapa
    // nunca tinham sido coletados; os que caem fora da lista num dia ficavam sem releitura. Cada um é aberto por
    // `/imovel/<il>-<ilo>` e vira o MESMO card da listagem (lib/zuk-detalhe.mjs) — segue o caminho de sempre.
    // Grátis (navegador do runner); teto de lotes e de tempo para não empurrar o resto da rodada.
    const codCards = new Set(cards.map((c) => (c.href.match(/(\d+-\d+)\/?$/) || [])[1]).filter(Boolean));
    const faltam = [...mapaZuk].filter((c) => !codCards.has(c));
    if (faltam.length) {
      const MAX = Number(process.env.ZUK_MAPA_MAX || 300);
      const ATE = Date.now() + Number(process.env.ZUK_MAPA_MIN || 12) * 60e3;
      const pg = await browser.newPage();
      await pg.setUserAgent(USER_AGENT);
      try {
        await pg.setRequestInterception(true);
        pg.on('request', (req) => (['image', 'media', 'font', 'stylesheet'].includes(req.resourceType()) ? req.abort() : req.continue()));
      } catch (e) { console.log(`    PortalZuk: sem interceptação (${String(e.message).slice(0, 50)}) — segue baixando tudo`); }
      let lidos = 0, semCard = 0, falhas = 0;
      for (const cod of faltam.slice(0, MAX)) {
        if (Date.now() > ATE) { console.log('    PortalZuk: teto de tempo dos lotes do mapa atingido'); break; }
        try {
          await pg.goto(`https://www.portalzuk.com.br/imovel/${cod}`, { waitUntil: 'networkidle2', timeout: 25000 });
          const d = await pg.evaluate(() => ({
            canonical: document.querySelector('link[rel="canonical"]')?.href || location.href,
            tituloPagina: document.title || '',
            ogImage: document.querySelector('meta[property="og:image"]')?.content || null,
            texto: document.body?.innerText || '',
          }));
          const card = cardDoDetalheZuk({ ...d, texto: cortarOutrosLotes(d.texto.replace(/\s+/g, ' ')) });
          if (card) {
            cards.push(card); lidos++;
            if (lidos <= 3) console.log(`    PortalZuk: mapa→card ${cod}: ${card.title.slice(0, 70)} · ${card.valores.join(' / ')}`);
          } else semCard++;
        } catch (e) {
          falhas++;
          if (falhas <= 3) console.log(`    PortalZuk: lote do mapa ${cod} não abriu (${String(e.message).slice(0, 60)})`);
        }
      }
      await pg.close().catch(() => {});
      console.log(`    PortalZuk: mapa tinha ${faltam.length} fora da lista · ${lidos} lidos pela página do lote · ${semCard} sem valor/URL · ${falhas} falha(s)`);
    }
    const seen = new Set();
    const imoveis = cards.map(c => {
      const idm = c.href.match(/(\d+(?:-\d+)?)\/?$/);
      const id = idm ? idm[1] : c.href;
      if (seen.has(id)) return null;
      seen.add(id);
      const vals = c.valores.map(v => parseBRL(v)).filter(v => v > 0);
      const valMin = vals.length ? Math.min(...vals) : 0;
      // A ZUK NÃO publica avaliação (23/12, páginas lidas: só "Em leilão pelo valor de R$ X" / "Lance inicial").
      // Com duas praças, a 1ª é a referência que já se usava; com uma só, copiar o mínimo inventava "desconto 0%".
      const valAval = vals.length && Math.max(...vals) > valMin ? Math.max(...vals) : 0;
      if (!valMin) return null;
      const pm = c.href.match(/\/imovel\/([a-z]{2})\/([^/]+)\//i);
      const uf = (pm?.[1] || '').toUpperCase();
      const cidade = pm?.[2] ? toTitleCase(pm[2].replace(/-/g, ' ')) : '';
      const tipoRaw = c.tipo || c.title;
      // O atributo `title` do card às vezes vem SEM a palavra do tipo (achado 19/09: 61 de
      // 73 imóveis do dia, todos do lote consignado "Z37427" do Banco Bradesco — o card
      // dessa leva usa um template diferente no site, sem o prefixo) — descrição saía
      // truncada tipo " em leilão - Rua X - Cidade/UF" sem dizer que é casa/apartamento/etc.
      // `c.tipo` vem de um seletor SEPARADO (.card-property-price-lote) e continua correto
      // mesmo quando o `title` falha — usa ele pra completar em vez de confiar cego no site.
      const tipoLabel = c.tipo ? toTitleCase(c.tipo) : '';
      const tituloBruto = (c.title || '').trim();
      const tituloCompleto = tipoLabel && !new RegExp(`^${tipoLabel}\\b`, 'i').test(tituloBruto)
        ? `${tipoLabel} ${tituloBruto}`.trim()
        : tituloBruto;
      // O card judicial da ZUK NÃO diz "judicial": diz o comitente, "Tribunal de Justiça do Estado
      // de São Paulo" (25/09: 126 de 559 ativos, todos gravados como extrajudicial).
      const modalidade = (/judicial|tribunal|justi[çc]a|\bvara\b|judici[áa]rio/i.test(c.title) && !/extrajudicial/i.test(c.title || '')) ? 'judicial' : 'extrajudicial';
      return {
        fonte: 'ZUK',
        fonte_id: `zuk_${id}`,
        titulo: (tituloCompleto || `Imóvel PortalZuk ${uf}`).slice(0, 180),
        tipo: normalizarTipo(tipoRaw),
        modalidade,
        estado: uf,
        cidade,
        bairro: '',
        endereco: '',
        valor_avaliacao: valAval,
        valor_minimo: valMin,
        area_m2: 0,
        ocupacao: extrairDaDescricao(`${c.title} ${c.ocup}`).ocupacao || null,
        descricao: [tituloCompleto, c.ocup].filter(Boolean).join(' · ').slice(0, 500),
        link_edital: c.href,
        link_foto: c.img,
        leiloeiro: 'Zukerman (PortalZuk)',
        data_leilao: null,
        forma_pagamento: 'a_vista',
      };
    }).filter(Boolean);
    console.log(`    PortalZuk: ${imoveis.length} imóveis mapeados${n429 ? ` · ${n429}× 429 no "carregar mais"` : ''}`);
    if (botaoNoFim) imoveis.coletaParcial = `ZUK: "carregar mais" ainda na tela no fim (${n429}× 429)`;
    // Mapa com menos de 300 lotes = leitura duvidosa (o ZUK tem ~1.100): sem prova de vida, o sweep segue as travas antigas.
    if (mapaZuk.size >= 300) {
      imoveis.vivosNaFonte = new Set([...mapaZuk].map((c) => `zuk_${c}`));
      const fora = imoveis.vivosNaFonte.size - imoveis.filter((i) => imoveis.vivosNaFonte.has(i.fonte_id)).length;
      if (fora > 0) console.log(`    PortalZuk: ${fora} lote(s) do mapa fora da lista de cards — o sweep não os desliga`);
    }
    await priorizarDatasZuk(imoveis);
    return await enriquecerDatasZuk(browser, imoveis);
  } catch (err) {
    console.log(`  Erro PortalZuk: ${err.message.slice(0, 100)}`);
    return [];
  } finally {
    await page.close();
  }
}

// ─── PORTALZUK — VEÍCULOS (piloto, 13/09) ──────────────────────────────────────
// Confirmado ao vivo (recon-veiculos-ljud-zuk-v3.mjs, 13/09): `/leilao-de-veiculos` usa o
// MESMO `.card-property` da listagem de imóvel (30 cards achados) — mesma infra de
// scroll+clique em "Carregar mais". Diferença deliberada do mapeamento de imóvel: o link do
// card NÃO é filtrado por `/imovel/` (não confirmado que veículo siga o mesmo padrão de URL
// com UF/cidade — carro não costuma navegar por cidade como imóvel), e UF/cidade viram
// best-effort via texto do card, não via segmento da URL.
async function scraperPortalZukVeiculos(browser) {
  console.log('  PortalZuk (Zukerman, veículos, piloto) — scroll infinito...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  try {
    // Visita a HOME primeiro (estabelece cookies/sessão antes de ir à listagem) — confirmado
    // por recon-veiculos-ljud-zuk-v3.mjs que isso evita o desafio Cloudflare que causou o
    // timeout de navegação da 1ª tentativa em produção (13/09). Até 2 tentativas na listagem.
    await page.goto('https://www.portalzuk.com.br/', { waitUntil: 'networkidle2', timeout: 45000 });
    await new Promise((r) => setTimeout(r, 2000));
    const linkMenu = await page.evaluate(() => {
      const a = [...document.querySelectorAll('a[href]')].find((el) => /ve[ií]culo/i.test(el.textContent || '') || /veiculo/i.test(el.getAttribute('href') || ''));
      return a ? a.href : null;
    });
    const urlListagem = linkMenu || 'https://www.portalzuk.com.br/leilao-de-veiculos';
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      await new Promise((r) => setTimeout(r, 2500));
      await page.goto(urlListagem, { waitUntil: 'networkidle2', timeout: 45000 });
      await new Promise((r) => setTimeout(r, 1500));
      const n = await page.evaluate(() => document.querySelectorAll('.card-property').length);
      if (n > 0) break;
      if (tentativa === 1) console.log('    PortalZuk (veículos): 1ª tentativa sem cards, tentando de novo...');
    }
    try { await page.waitForSelector('.card-property', { timeout: 10000 }); } catch { /* padrao-ok: página pode não ter veículo ativo agora — o length check logo abaixo já trata isso */ }

    // Mesmo 429 do "carregar mais" dos imóveis (25/09, ver scraperPortalZuk). Aqui não há sweep
    // por ausência (veículo sai só pela data — retencaoVeiculosVencidos), então o estrago era
    // outro: o que vinha depois do corte simplesmente nunca entrava no acervo.
    let n429 = 0, ultimo429 = false;
    page.on('response', (res) => {
      if (/\/mais(?:[?#]|$)/.test(res.url()) && res.status() === 429) { n429++; ultimo429 = true; }
    });
    let prev = 0, estavel = 0, esperas429 = 0;
    for (let i = 0; i < 400 && estavel < 3; i++) {
      ultimo429 = false;
      const { n, botao } = await page.evaluate(() => {
        const btn = document.querySelector('#btn_carregarMais');
        const vis = !!(btn && btn.offsetParent !== null);
        if (vis) { btn.scrollIntoView({ block: 'center' }); btn.click(); }
        else { window.scrollTo(0, document.body.scrollHeight); }
        return { n: document.querySelectorAll('.card-property').length, botao: vis };
      });
      await new Promise(r => setTimeout(r, 2200));
      if (ultimo429 && esperas429 < 6) {
        esperas429++;
        const ms = 15000 * esperas429;
        console.log(`    PortalZuk (veículos): 429 no "carregar mais" com ${n} cards — espero ${ms / 1000}s e sigo`);
        await new Promise(r => setTimeout(r, ms));
        estavel = 0;
        continue;
      }
      if (n <= prev) estavel += botao ? 0.5 : 1; else { estavel = 0; prev = n; }
    }
    const botaoNoFim = await page.evaluate(() => { const b = document.querySelector('#btn_carregarMais'); return !!(b && b.offsetParent !== null); });
    if (botaoNoFim) console.log(`    ⚠️ PortalZuk (veículos): coleta PARCIAL — "carregar mais" ainda na tela no fim (${n429}× 429)`);

    const cards = await page.evaluate(() => {
      const norm = s => (s || '').replace(/\s+/g, ' ').trim();
      // Mesmo achado do scraperPortalZuk (imóveis, 19/09): ícones SVG dentro do card
      // embutem <style> inline, e `.textContent` lê o CSS junto — clona e remove
      // <style>/<script> antes de ler o texto (aqui vale pro card inteiro também, já que
      // `textoCard`/`textoCompleto` alimentam a classificação de pátio/marca/ano).
      const textoLimpo = (el) => {
        if (!el) return '';
        const clone = el.cloneNode(true);
        clone.querySelectorAll('style,script').forEach((n) => n.remove());
        return norm(clone.textContent);
      };
      const out = [];
      document.querySelectorAll('.card-property').forEach(card => {
        const a = card.querySelector('a[href]');
        const href = (a?.href || '').split('?')[0];
        if (!href) return;
        const title = a?.getAttribute('title') || textoLimpo(card.querySelector('[class*="title"]')) || '';
        const addr = textoLimpo(card.querySelector('.card-property-address'));
        const news = textoLimpo(card.querySelector('.card-property-news'));
        const img = card.querySelector('img')?.getAttribute('src') || null;
        const valores = (card.textContent.match(/R\$\s*[\d.]+,\d{2}/g) || []);
        const textoCard = textoLimpo(card).slice(0, 500);
        out.push({ href, title, addr, news, img, valores, textoCard });
      });
      return out;
    });

    console.log(`    PortalZuk (veículos): ${cards.length} cards`);
    const idCardZuk = (href) => (String(href || '').match(/(\d+(?:-\d+)?)\/?$/) || [])[1] || href;
    // Visita o DETALHE de até 60 lotes (13/09, mesmo motivo já corrigido em Mega/Superbid/
    // LJUD/Suporte): o card da listagem nunca teve o sinal de "já em pátio"/"com o
    // executado" — sem isto, os 56 coletados hoje ficam TODOS 'indefinido' e nenhum aparece
    // em /veiculos (só mostra status_patio='confirmado'). `visitarTextoDetalhe` já rotaciona
    // a fatia visitada pelo dia do ano quando o acervo cresce além de 60.
    const detalhePorId = await visitarTextoDetalhe(browser, cards, {
      getUrl: (c) => c.href, getId: (c) => idCardZuk(c.href), max: 60, label: 'PortalZuk veículos',
      galeria: (html) => galeriaDoHtml('ZUK', html),
    });
    const seen = new Set();
    const veiculos = cards.map(c => {
      const id = idCardZuk(c.href);
      if (seen.has(id)) return null;
      seen.add(id);
      const vals = c.valores.map(v => parseBRL(v)).filter(v => v > 0);
      const valAval = vals.length ? Math.max(...vals) : 0;
      const valMin = vals.length ? Math.min(...vals) : 0;
      if (!valMin) return null;
      const titulo = (c.title || 'Veículo PortalZuk').slice(0, 180);
      const descricao = [c.title, c.addr, c.news].filter(Boolean).join(' · ').slice(0, 500) || c.textoCard;
      const textoCompleto = `${titulo} ${descricao} ${c.textoCard}`;
      // Pátio recebe TAMBÉM o texto do detalhe — isolado de propósito, nunca entra em
      // textoCompleto (usado por marca/ano/placa/km/tipo_veiculo acima).
      const detalhe = detalhePorId.get(id);
      const textoParaPatio = detalhe?.texto ? `${textoCompleto} ${detalhe.texto}` : textoCompleto;
      const { status: statusPatio, motivo: statusPatioMotivo } = classificarPatio(textoParaPatio);
      const anoMatch = textoCompleto.match(REGEX_ANO);
      // Local: " - Cidade/UF - " do título primeiro (o 1º "X/YY" do card é a MARCA — "Honda/CB"). Ver lib.
      const local = localVeiculoZuk(c);
      return {
        fonte: 'ZUK', fonte_id: `zuk_veic_${id}`, leiloeiro: 'Zukerman (PortalZuk)',
        titulo, descricao,
        marca: textoCompleto.match(MARCAS_VEICULO)?.[0]?.toUpperCase() ?? null,
        tipo_veiculo: classificarTipoVeiculo(textoCompleto),
        modelo: null,
        ano_fabricacao: anoMatch?.[1] ? Number(anoMatch[1]) : null,
        ano_modelo: anoMatch?.[2] ? Number(anoMatch[2]) : null,
        placa: textoCompleto.match(REGEX_PLACA)?.[1]?.toUpperCase().replace(/\s/g, '') ?? null,
        km: textoCompleto.match(REGEX_KM)?.[1] ? Number(textoCompleto.match(REGEX_KM)[1].replace(/\./g, '')) : null,
        valor_minimo: valMin,
        valor_avaliacao: valAval > valMin ? valAval : null,
        desconto_percentual: descontoPercentualVeiculo(valMin, valAval > valMin ? valAval : null),
        modalidade: (/judicial/i.test(c.title) && !/extra/i.test(c.title || '')) ? 'judicial' : (/extra/i.test(c.title || '') ? 'extrajudicial' : 'nao_identificado'),
        cidade: local.cidade ? toTitleCase(local.cidade) : null,
        estado: local.estado,
        link_lote: c.href,
        fotos: montarFotos(c.img, detalhe?.fotos),
        anexos: detalhe?.anexos,
        forma_pagamento: 'a_vista',
        data_leilao: dataCartaoZuk(c.textoCard),
        status_patio: statusPatio,
        status_patio_motivo: statusPatioMotivo,
        motor_alerta: REGEX_MOTOR_ALERTA.test(textoCompleto) || null,
        ipva_situacao: (textoCompleto.match(REGEX_IPVA)?.[1] || '').toUpperCase() || null,
        ativo: true,
        raw: c,
        atualizado_em: new Date().toISOString(),
      };
    }).filter(Boolean);
    console.log(`    PortalZuk (veículos): ${veiculos.length} mapeados${n429 ? ` · ${n429}× 429 no "carregar mais"` : ''}`);
    if (botaoNoFim) veiculos.coletaParcial = `ZUK_VEICULOS: "carregar mais" ainda na tela no fim (${n429}× 429)`;
    return veiculos;
  } catch (err) {
    console.log(`  Erro PortalZuk (veículos): ${err.message.slice(0, 100)}`);
    return [];
  } finally {
    await page.close();
  }
}

// ─── LJUD (LEILÕES JUDICIAIS) — VEÍCULOS (piloto, 13/09) ───────────────────────
// Confirmado ao vivo (recon-ljud-carros-cards.mjs, 13/09) após 3 rounds de recon que
// falharam adivinhando endpoint de API: `/veiculos/carros` é HTML renderizado no servidor,
// SEM chamada de API nenhuma pra imitar — card real é `.base-card > a.card-lote-leilao`,
// sem botão "carregar mais" visível (catálogo cresce por scroll, como Zuk/Mega). O texto
// inteiro do card já traz nº do lote, status, título/ano/cor do veículo, cidade/UF e os 3
// valores (avaliação/mínimo/atual) concatenados sem separador — regexes abaixo validadas
// em seco contra 7 amostras reais capturadas no recon antes de ir pra produção.
// NOTA: a listagem não traz texto de "está com o executado" (isso só aparia no detalhe do
// lote, não visitado aqui) — por segurança o pátio fica 'indefinido' por padrão, nunca
// 'confirmado' sem sinal explícito, então nenhum entra na tela (que só mostra confirmado)
// e a exclusão crítica do dono continua garantida (só filtra 'excluido', nunca promove).
// Conectivos minúsculos (do/da/dos/de/e) e "D'Oeste" fazem parte do nome: sem eles, "Santa Cruz do
// Sul/RS" virava "Sul" e "Primavera do Leste/MT" virava "Leste" (29/09: ~25 veículos). Prefixo que
// não é cidade ("Cinza Alvorada") o gatilho `cidade_pelo_ibge` do banco corta pelo sufixo IBGE.
const REGEX_LJUD_CIDADE_UF = /([A-ZÀ-Ÿ](?:'[A-ZÀ-Ÿ])?[a-zà-ÿ'-]+(?:(?:[\s-]|\s(?:d[aeo]s?|e)\s)[A-ZÀ-Ÿ](?:'[A-ZÀ-Ÿ])?[a-zà-ÿ'-]+)*)\/([A-Z]{2})\b/g;
const REGEX_LJUD_ANO_PAR = /\b(\d{2})\/(\d{2})\b/;
// Ano isolado de 4 dígitos (ex.: "GWM Haval - 2024 - Cinza") — cobre o caso sem par
// fabricação/modelo, distinto do REGEX_ANO existente (que exige o par no formato XXXX/XXXX).
const REGEX_ANO_ISOLADO_VEICULO = /\b(20[0-4]\d|19[5-9]\d)\b/;
function expandeAno2Digitos(yy) {
  const n = Number(yy);
  return n <= 30 ? 2000 + n : 1900 + n;
}

// ID do lote a partir do href do card ("/lote/<leilaoId>/<loteId>") — usado pra
// deduplicar e casar com o texto de detalhe visitado (visitarTextoDetalhe).
const idLoteLJUD = (href) => (String(href || '').match(/\/lote\/(\d+)\/(\d+)/) || [])[2] || href;

// GALERIA DO LJUD PELA API (29/09). A página do lote é montada por JS — o HTML servido não tem
// foto nenhuma (medido: 1,2 MB de página, zero `fotos/veiculos`) —, então a leitura do detalhe
// não serve aqui. A API que o coletor de imóveis já usa (get-lotes) devolve, com `tipo=1`, os
// ~2.250 lotes de veículo do portal com o array `fotos` inteiro (medido: 4 a 8 fotos por lote).
// ~47 páginas de 48, grátis, fetch dentro da página (mesmo TLS de Chrome do coletor de imóveis).
// Best-effort: se a API falhar, o lote fica com a capa do card, como antes — e o motivo é logado.
async function galeriaLJUDVeiculosApi(browser) {
  const mapa = new Map();
  // DESCRIÇÃO REAL (10/10, dono: "muitos veículos sem identificação do motor"). A MESMA chamada que
  // traz as fotos traz `nm_descricao` — e o coletor gravava `descricao: titulo` ("VW/GOL 1.0 – 06/06 –
  // Catanduva/SP") em 1.608 de 1.635 veículos: sem texto, o motor nunca podia ser classificado.
  // Mesmo leitor dos imóveis LJUD (descricaoRealLJUD, 07/10). Vai num mapa à parte, pendurado no de fotos.
  const descricoes = new Map();
  mapa.descricoes = descricoes;
  const page = await browser.newPage();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.goto('https://www.leiloesjudiciais.com.br/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    const commons = 'tipo=1&categoria=0&estado=0&cidade=0&valor_min=0&valor_max=0&palavra_chave=&leilao_id=0&lote_id=0&ordenacao=null';
    let totalPages = 60;
    for (let pg = 1; pg <= totalPages; pg++) {
      const url = `https://api.leiloesjudiciais.com.br/core/api/get-lotes?pg=${pg}&qtd_por_pagina=48&${commons}`;
      const data = await page.evaluate(async (u) => {
        try {
          const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
          if (!r.ok) return { __status: r.status };
          return await r.json();
        } catch (e) { return { __err: String((e && e.message) || e) }; }
      }, url);
      if (data?.__status || data?.__err) { console.log(`    LJUD galeria (API) p${pg}: ${data.__status || data.__err} — parando`); break; }
      const items = Array.isArray(data?.items) ? data.items : [];
      if (pg === 1) totalPages = Math.min(60, Number(data?.totalPages) || 60);
      if (!items.length) break;
      for (const it of items) {
        const fotos = (Array.isArray(it.fotos) ? it.fotos : [])
          .map((f) => f?.nm_path_completo ? String(f.nm_path_completo).replace('/196x146/', '/640x480/') : null)
          .filter(Boolean);
        if (it.lote_id && fotos.length) mapa.set(String(it.lote_id), fotos);
        if (it.lote_id && (it.nm_descricao || it.nm_descricao_lote || it.ds_descricao)) descricoes.set(String(it.lote_id), it);
      }
      await new Promise((r) => setTimeout(r, 120));
    }
  } catch (e) {
    console.log(`    LJUD galeria (API): ${String(e?.message || e).slice(0, 80)} — segue com a capa do card`);
  } finally { await page.close().catch(() => {}); } // padrao-ok: fechar página best-effort
  console.log(`    LJUD galeria (API): ${mapa.size} lotes com fotos · ${descricoes.size} com descrição`);
  return mapa;
}

async function scraperLJUDVeiculos(browser) {
  // CORREÇÃO 13/09 (HANDOFF pendência #8): a página NÃO usa scroll infinito — é 100%
  // server-rendered com paginação por QUERY STRING (`?pagina=N`, 0-indexado; confirmado
  // ao vivo: `?pagina=2` devolveu 42 IDs totalmente diferentes da página base, e o próprio
  // HTML tem links `?pagina=0/2/25`). O scroll de antes travava sempre nos mesmos ~42
  // cards da página 0 — nunca era "carregou pouco", era "nunca pediu a página seguinte".
  console.log('  LJUD (Leilões Judiciais, veículos, piloto) — paginação por URL (?pagina=N)...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  const cardsPorId = new Map();
  // Teto generoso (~2.500 lotes) sobre o total real observado (~570-1000, a depender do
  // dia) — para se o catálogo crescer, sem risco de loop eterno se a paginação repetir.
  const MAX_PAGINAS = 60;
  // TOLERÂNCIA DE 1 PÁGINA REPETIDA (achado ao validar ao vivo, 13/09): `?pagina=0` e
  // `?pagina=1` devolvem os MESMOS 42 IDs (o site clampa/duplica o índice 0↔1) — só
  // `?pagina=2` em diante é conteúdo novo de verdade. Parar no 1º "0 novos" (como o
  // primeiro fix fazia) parava bem cedo demais, na página 1, achando que tinha acabado.
  // Exigir 2 páginas SEGUIDAS sem novidade absorve essa duplicidade de borda sem precisar
  // hardcodar "pule a página 1" (mais frágil se o site mudar o índice de novo).
  let semNovidadeSeguidas = 0;
  // 29/10 (#379): o 1º timeout de navegação parava a paginação inteira e o resto seguia como se fosse
  // tudo — em 28/10 a p4 estourou os 45 s e a rodada gravou 125 de ~1.000 (antes 721). Quem salvou o acervo
  // foi a trava de < 50% do desligarVeiculosSemDataSumidos; com a falha numa página do FIM (≥ 50% lidos),
  // os veículos das páginas não lidas seriam desligados como sumidos. Agora, como no MEGA (#275): a página
  // que falha ganha nova tentativa, e a que falha 2× vira coletaParcial — trava a saúde e os sumidos.
  let coletaParcial = null;
  try {
    for (let p = 0; p < MAX_PAGINAS; p++) {
      let erroNav = null;
      for (let t = 0; t < 2; t++) {
        try {
          // 21/10: era `/veiculos/carros` — motos, caminhões, pesados e ônibus nunca entravam (o portal
          // tinha 795 veículos; a listagem de carros é uma fatia). `/veiculos` é o mesmo HTML com todas as
          // categorias (~19 páginas de 42, dentro do teto); o tipo sai do texto por classificarTipoVeiculo.
          await page.goto(`https://www.leiloesjudiciais.com.br/veiculos?pagina=${p}`, { waitUntil: 'networkidle2', timeout: 45000 });
          await new Promise((r) => setTimeout(r, 1500));
          erroNav = null;
          break;
        } catch (e) {
          erroNav = e.message.slice(0, 50);
          if (t === 0) { console.log(`    LJUD veículos p${p}: erro de navegação (${erroNav}) — nova tentativa em 5 s`); await new Promise((r) => setTimeout(r, 5000)); }
        }
      }
      if (erroNav) {
        coletaParcial = `LJUD_VEICULOS: navegação falhou 2× na p${p} (${erroNav})`;
        console.log(`    LJUD veículos p${p}: erro de navegação 2× — parando (coleta parcial)`);
        break;
      }
      const cardsPagina = await page.evaluate(() => {
        const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
        const out = [];
        document.querySelectorAll('.base-card').forEach((card) => {
          const a = card.querySelector('a[href]');
          const href = a?.href || '';
          if (!href) return;
          const img = card.querySelector('img')?.getAttribute('src') || null;
          out.push({ href, img, textoCard: norm(card.textContent).slice(0, 600) });
        });
        return out;
      });
      if (!cardsPagina.length) { console.log(`    LJUD veículos p${p}: 0 cards — fim da paginação`); break; }
      let novos = 0;
      for (const c of cardsPagina) {
        const id = idLoteLJUD(c.href);
        if (!cardsPorId.has(id)) { cardsPorId.set(id, c); novos++; }
      }
      console.log(`    LJUD veículos p${p}: ${cardsPagina.length} cards (${novos} novos, acumulado ${cardsPorId.size})`);
      if (novos === 0) {
        semNovidadeSeguidas++;
        if (semNovidadeSeguidas >= 2) { console.log(`    LJUD veículos: 2 páginas seguidas sem novidade — fim real da paginação`); break; }
      } else {
        semNovidadeSeguidas = 0;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  } catch (err) {
    console.log(`  Erro LJUD (veículos, listagem): ${err.message.slice(0, 100)}`);
    coletaParcial = `LJUD_VEICULOS: listagem interrompida (${err.message.slice(0, 60)})`;
  } finally {
    await page.close().catch(() => {});
  }

  const cards = [...cardsPorId.values()];
  try {
    console.log(`    LJUD (veículos): ${cards.length} cards`);
    // Visita o DETALHE de até 60 lotes para dar a classificarPatio() texto além do card da
    // listagem (13/09, mesmo motivo já corrigido em Mega/Superbid/Suporte): o card sozinho
    // nunca teve o sinal de "já em pátio"/"com o executado" — os 42 antigos ficavam TODOS
    // 'indefinido' e, por isso, NUNCA apareciam em /veiculos (que só mostra
    // status_patio='confirmado'). Sem isso, cobertura maior não adianta nada pro cliente.
    // `visitarTextoDetalhe` já rotaciona a fatia visitada pelo dia do ano quando o acervo
    // é maior que `max` (ver `janelaRotativaPorDia`) — sem isso, com >1.000 lotes e `cards`
    // reconstruído do zero a cada rodada, os mesmos ~60 primeiros seriam visitados todo dia.
    // 20/09: cap dobrado (60→120), mesmo motivo do SUPERBID veículos — classificarPatio() é
    // conservador por desenho, então mais cobertura só aumenta veículos exibidos, nunca risco.
    // 23/09: 1 lote de CADA leilão é lido antes do rodízio. O leilão (1º número de
    // /lote/<leilão>/<lote>) tem edital e comitente únicos — leilão de pátio municipal (Franca,
    // Catanduva, Palestina: centenas de carros de R$ 76 a R$ 261) — e a regra de leilão abaixo
    // só funciona se cada leilão tiver ao menos uma página lida.
    const leilaoLJUD = (href) => (String(href || '').match(/\/lote\/(\d+)\//) || [])[1] || null;
    const representantes = [...new Map(cards.map(c => [leilaoLJUD(c.href), c])).values()].filter(c => leilaoLJUD(c.href));
    const detalhePorId = await visitarTextoDetalhe(browser, representantes, {
      getUrl: (c) => c.href, getId: (c) => idLoteLJUD(c.href), max: 80, label: 'LJUD veículos (1 por leilão)',
    });
    const jaLidos = new Set(detalhePorId.keys());
    const rodizio = await visitarTextoDetalhe(browser, cards.filter(c => !jaLidos.has(idLoteLJUD(c.href))), {
      getUrl: (c) => c.href, getId: (c) => idLoteLJUD(c.href), max: 120, label: 'LJUD veículos',
    });
    for (const [k, v] of rodizio) detalhePorId.set(k, v);
    const galeriaApiLJUD = await galeriaLJUDVeiculosApi(browser);
    // DATA DO LEILÃO (05/10, #98): era `data_leilao: null` FIXO — 1.887 veículos sem data, que por
    // isso nunca eram apurados nem saíam da vitrine (a limpeza exige data). O detalhe traz
    // "1º/2º Encerramento - dd/mm/aaaa hh:mm" (mesmo leitor exato dos imóveis LJUD). Os lotes de um
    // leilão encerram juntos: o lote não lido hoje herda a data do representante do SEU leilão.
    const dataDoDetalhe = (det) => { const d = det?.texto ? datasLjud(det.texto) : null; return d?.encerramento || null; };
    const dataPorLeilao = new Map();
    for (const c of representantes) { const d = dataDoDetalhe(detalhePorId.get(idLoteLJUD(c.href))); if (d) dataPorLeilao.set(leilaoLJUD(c.href), d); }
    const seen = new Set();
    const veiculos = cards.map((c) => {
      const id = idLoteLJUD(c.href);
      if (seen.has(id)) return null;
      seen.add(id);
      const tituloMatch = c.textoCard.match(/Aberto para Lance\s*\d+\s*(.+?)Avalia[cç][ãa]o/i);
      const tituloBruto = tituloMatch ? tituloMatch[1] : c.textoCard.replace(/^#\d+/, '').slice(0, 120);
      const anoParMatch = tituloBruto.match(REGEX_LJUD_ANO_PAR);
      const anoIsoladoMatch = tituloBruto.match(REGEX_ANO_ISOLADO_VEICULO);
      const anoFab = anoParMatch ? expandeAno2Digitos(anoParMatch[1]) : (anoIsoladoMatch ? Number(anoIsoladoMatch[1]) : null);
      const anoMod = anoParMatch ? expandeAno2Digitos(anoParMatch[2]) : anoFab;
      const locMatches = [...tituloBruto.matchAll(REGEX_LJUD_CIDADE_UF)];
      const loc = locMatches[locMatches.length - 1];
      const avaliacaoMatch = c.textoCard.match(/Avalia[cç][ãa]o\s*R\$\s*([\d.,]+)/i);
      const minimoMatch = c.textoCard.match(/Lance m[ií]nimo\s*R\$\s*([\d.,]+)/i);
      const valAval = avaliacaoMatch ? parseBRL(`R$ ${avaliacaoMatch[1]}`) : 0;
      const valMin = minimoMatch ? parseBRL(`R$ ${minimoMatch[1]}`) : 0;
      if (!valMin && !valAval) return null;
      // Leilão de SIMULAÇÃO/TESTE da plataforma ("LEILÃO SIMULAÇÃO - TESTE TRANSMISSÃO", R$ 0,01).
      if (/simula[çc][ãa]o|teste de transmiss|teste transmiss/i.test(c.textoCard)) return null;
      const numeroLote = c.textoCard.match(/#(\d+)/)?.[1];
      const titulo = (tituloBruto || `Veículo LJUD ${numeroLote || id}`).slice(0, 180);
      // Pátio recebe TAMBÉM o texto da página de detalhe (bounded, até 60/rodada) — o card
      // da listagem é curto demais pro sinal aparecer (mesmo motivo do ajuste em Mega/
      // Superbid/Suporte). Isolado de propósito: só entra aqui, nunca no texto usado por
      // marca/ano/placa/km/tipo_veiculo acima.
      const detalhe = detalhePorId.get(id);
      const textoParaPatio = detalhe?.texto ? `${c.textoCard} ${detalhe.texto}` : c.textoCard;
      const { status: statusPatio, motivo: statusPatioMotivo } = classificarPatio(textoParaPatio);
      return {
        fonte: 'LJUD', fonte_id: `ljud_veic_${id}`, leiloeiro: 'Leilões Judiciais (LJUD)',
        titulo, descricao: galeriaApiLJUD.descricoes?.has(id) ? descricaoRealLJUD(galeriaApiLJUD.descricoes.get(id), titulo) : titulo,
        marca: c.textoCard.match(MARCAS_VEICULO)?.[0]?.toUpperCase() ?? null,
        tipo_veiculo: classificarTipoVeiculo(c.textoCard),
        modelo: null,
        ano_fabricacao: anoFab,
        ano_modelo: anoMod,
        placa: c.textoCard.match(REGEX_PLACA)?.[1]?.toUpperCase().replace(/\s/g, '') ?? null,
        km: c.textoCard.match(REGEX_KM)?.[1] ? Number(c.textoCard.match(REGEX_KM)[1].replace(/\./g, '')) : null,
        valor_minimo: valMin || valAval,
        valor_avaliacao: valAval > valMin ? valAval : null,
        desconto_percentual: descontoPercentualVeiculo(valMin || valAval, valAval > valMin ? valAval : null),
        modalidade: 'nao_identificado',
        cidade: loc ? toTitleCase(loc[1].trim()) : null,
        estado: loc ? loc[2].toUpperCase() : null,
        link_lote: c.href,
        fotos: montarFotos(c.img, galeriaApiLJUD.get(id)),
        anexos: detalhe?.anexos,
        forma_pagamento: 'a_vista',
        data_leilao: dataDoDetalhe(detalhe) || dataPorLeilao.get(leilaoLJUD(c.href)) || null,
        status_patio: statusPatio,
        status_patio_motivo: statusPatioMotivo,
        motor_alerta: REGEX_MOTOR_ALERTA.test(c.textoCard) || null,
        ipva_situacao: (c.textoCard.match(REGEX_IPVA)?.[1] || '').toUpperCase() || null,
        ativo: true,
        raw: c,
        atualizado_em: new Date().toISOString(),
      };
    }).filter(Boolean);
    // REGRA DE LEILÃO (23/09, decisão do dono: "todos os veículos que estão em pátio"). Um
    // leilão cujos lotes LIDOS hoje dizem todos "em pátio" (≥2 lidos — decisão do dono: 1 só é
    // evidência fraca —, nenhum lido ficou indefinido ou com sinal de executado) é leilão de
    // pátio: os lotes ainda não lidos dele herdam 'confirmado'. Lote com sinal de executado
    // nunca herda (é 'excluido' e nem é salvo). A herança é RECALCULADA a cada rodada
    // (salvarVeiculos não a preserva), para não congelar uma conclusão que a leitura desmentiu.
    const porLeilao = new Map();
    for (const v of veiculos) {
      const l = leilaoLJUD(v.link_lote); if (!l) continue;
      const lido = detalhePorId.has(idLoteLJUD(v.link_lote));
      const e = porLeilao.get(l) || { lidosConf: 0, lidosOutro: 0 };
      if (lido) { if (v.status_patio === 'confirmado') e.lidosConf++; else e.lidosOutro++; }
      porLeilao.set(l, e);
    }
    let herdados = 0;
    for (const v of veiculos) {
      const e = porLeilao.get(leilaoLJUD(v.link_lote));
      if (v.status_patio === 'indefinido' && e && e.lidosConf >= 2 && e.lidosOutro === 0) {
        v.status_patio = 'confirmado';
        v.status_patio_motivo = `leilão de pátio: ${e.lidosConf} lote(s) lido(s) do mesmo leilão confirmam pátio, nenhum contra`;
        herdados++;
      }
    }
    if (herdados) console.log(`    LJUD (veículos): ${herdados} lote(s) herdaram pátio do próprio leilão`);
    console.log(`    LJUD (veículos): ${veiculos.length} mapeados`);
    // salvarVeiculos lê `coletaParcial` do array (mesmo contrato dos imóveis).
    return coletaParcial ? Object.assign(veiculos, { coletaParcial }) : veiculos;
  } catch (err) {
    console.log(`  Erro LJUD (veículos, mapeamento): ${err.message.slice(0, 100)}`);
    return [];
  }
}

// DATA PELO LINK DO LOTE (05/10, #98). A listagem /veiculos/carros NÃO mostra todo lote aberto (a
// paginação repete a 1ª página: 833 cards × 1.894 ativos, e lote fora dela ainda tinha 2º
// encerramento em 22/10) — então "sumiu da listagem" não prova nada e o lote fora dela nunca
// ganhava data. Aqui a fila vem do BANCO: veículo LJUD ativo sem data, mais antigo primeiro, lido
// pelo próprio link (até 250/dia). Achou "Encerramento" → grava a data (aí a apuração e a limpeza
// por data funcionam). Lote de simulação da plataforma sai do ar.
async function datarVeiculosLjudSemData(browser, max = 250) {
  // Simulação da plataforma: desligada à parte (não depende de cair na fatia do dia).
  const { data: off, error: eSim } = await supabase.from('veiculos_leilao').update({ ativo: false })
    .eq('fonte', 'LJUD').eq('ativo', true).or('titulo.ilike.*simulação*,titulo.ilike.*simulacao*,titulo.ilike.*teste transmiss*').select('id');
  if (eSim) console.log(`  ⚠️ LJUD veículos: desligar simulação falhou (${String(eSim.message).slice(0, 80)})`);
  else if (off?.length) console.log(`    LJUD veículos: ${off.length} lote(s) de simulação desligado(s)`);
  // Nunca lido primeiro; depois o lido há mais tempo — quem não tinha rótulo vai para o fim.
  const { data: fila, error } = await supabase.from('veiculos_leilao')
    .select('id, fonte_id, link_lote, titulo').eq('fonte', 'LJUD').eq('ativo', true).is('data_leilao', null)
    .order('data_lida_em', { ascending: true, nullsFirst: true }).order('atualizado_em', { ascending: true }).limit(max);
  if (error) { console.log(`  ⚠️ LJUD veículos sem data: fila ilegível (${String(error.message).slice(0, 80)})`); return; }
  if (!fila?.length) { console.log('    LJUD veículos sem data: nenhum'); return; }
  const alvo = fila.filter((v) => /^https?:\/\//.test(v.link_lote || ''));
  const det = await visitarTextoDetalhe(browser, alvo, { getUrl: (v) => v.link_lote, getId: (v) => v.id, max, label: 'LJUD veículos sem data' });
  let datados = 0, semRotulo = 0, falhas = 0;
  for (const v of alvo) {
    const d = det.get(v.id);
    const enc = d?.texto ? datasLjud(d.texto)?.encerramento : null;
    const lidaEm = new Date().toISOString();
    if (!enc) {
      semRotulo++;
      if (d) await supabase.from('veiculos_leilao').update({ data_lida_em: lidaEm }).eq('id', v.id).select('id'); // vai para o fim da fila
      continue;
    }
    const { data: ok, error: e2 } = await supabase.from('veiculos_leilao').update({ data_leilao: enc, data_lida_em: lidaEm }).eq('id', v.id).is('data_leilao', null).select('id');
    if (e2 || !ok?.length) falhas++; else datados++;
  }
  console.log(`    LJUD veículos sem data: ${alvo.length} lidos pelo link · ${datados} datados · ${semRotulo} sem rótulo de encerramento · ${falhas} falha(s) ao gravar`);
}

// LISTAGEM DO SODRÉ = a busca que PEDE lotes (04/11). O site passou a disparar antes duas buscas de
// CONTAGEM (`size: 0`, só `aggs`) e o coletor guardava a primeira POST que via: paginava um corpo que
// nunca devolve lote, saía na página 1 e ficava só com os 48 do primeiro card — veículos com 3 ativos
// (todos vencidos) contra 1.126 no site, imóveis com 23. Fica a última busca com `size > 0`; sem
// nenhuma, a primeira (comportamento antigo). Forma nº 10: "results: []" era o pedido, não a fonte.
export function escolherReqListagemSodre(atual, req) {
  let corpo = {};
  try { corpo = JSON.parse(req.postData() || '{}') || {}; } catch { corpo = {}; } // padrao-ok: corpo ilegível = não é listagem; cai no critério "primeira vista"
  const novo = { url: req.url(), body: req.postData() || '', headers: req.headers(), lista: Number(corpo.size) > 0 };
  if (!atual) return novo;
  if (novo.lista && !atual.lista) return novo;
  return atual;
}

// ─── SODRÉ SANTORO ────────────────────────────────────────────────────────────
// Nuxt SPA. Os lotes vêm de POST /api/search-lots (results[] com campos ricos:
// lot_title, lot_category, lot_description, bid_initial, lot_city/state,
// auction_status, datas, lot_is_judicial). Como não temos o body do POST,
// interceptamos a própria chamada do site e rolamos para paginar.
async function scraperSodre(browser) {
  console.log('  Sodré Santoro — interceptando /api/search-lots...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  const lotesMap = new Map();
  let reqInfo = null;
  page.on('request', req => {
    if (/\/api\/search-lots/.test(req.url()) && req.method() === 'POST') reqInfo = escolherReqListagemSodre(reqInfo, req);
  });
  page.on('response', async (resp) => {
    if (!/\/api\/search-lots/.test(resp.url())) return;
    try {
      const j = await resp.json();
      (j?.results || []).forEach(r => {
        const id = String(r.lot_id || r.id || '');
        if (id) lotesMap.set(id, r);
      });
    } catch {}
  });
  try {
    // /imoveis/lotes = view flat de lotes (search-lots com corpo mais amplo).
    // 04/11: o site mantém conexão aberta e o networkidle2 pode não chegar; a listagem já foi interceptada
    // até lá (mesmo tratamento do coletor de veículos). Sem lista capturada, reqInfo fica nulo e nada é paginado.
    await page.goto('https://www.sodresantoro.com.br/imoveis/lotes', { waitUntil: 'networkidle2', timeout: 45000 }).catch((e) => console.log(`    Sodré: navegação sem networkidle (${String(e.message).slice(0, 60)}) — segue com o que foi interceptado`));
    await new Promise(r => setTimeout(r, 3500));

    // A resposta do search-lots é { results:[], total, page, perPage }. Paginamos
    // por page/perPage EXPLICITAMENTE (o body interceptado nem sempre traz essas
    // chaves — eram defaults do servidor — por isso a versão anterior parava em 20).
    // Reaproveitamos o body interceptado (preserva filtros/segmento) e só
    // sobrescrevemos page/perPage; paramos ao atingir o total ou página vazia.
    if (reqInfo?.url) {
      let baseBody = {};
      try { baseBody = JSON.parse(reqInfo?.body || '{}') || {}; } catch {}
      const hdrs = { ...(reqInfo.headers || {}) };
      ['host', 'content-length', 'accept-encoding', 'connection'].forEach(h => delete hdrs[h]);
      hdrs['content-type'] = hdrs['content-type'] || 'application/json';
      // 04/11: o site pagina por from/size (Elasticsearch); page/perPage são ignorados — ver escolherReqListagemSodre.
      const perPage = 100;
      for (let p = 1; p <= 60; p++) {
        const body = { ...baseBody, from: (p - 1) * perPage, size: perPage };
        let res = null;
        try {
          res = await page.evaluate(async (url, headers, b) => {
            const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(b), credentials: 'include' });
            if (!r.ok) return null;
            return await r.json();
          }, reqInfo.url, hdrs, body);
        } catch { res = null; }
        const arr = res?.results || [];
        if (!arr.length) break;
        let novos = 0;
        arr.forEach(r => { const id = String(r.lot_id || r.id || ''); if (id && !lotesMap.has(id)) { lotesMap.set(id, r); novos++; } });
        const total = Number(res?.total || 0);
        if (novos === 0) break;
        if (total && lotesMap.size >= total) break;
        await new Promise(r => setTimeout(r, 350));
      }
      await apurarEncerradosSodre(page, reqInfo.url, hdrs, baseBody.indices || ['imoveis', 'judiciais-imoveis'], 'imoveis_leilao', 'sodre_');
    }

    // Aprofunda POR LEILÃO: o view global mostra ~25, mas cada leilão tem seus
    // próprios lotes (o search-lots é escopado ao leilão na página /leilao/{id}).
    // Iteramos os leilões de imóveis ativos e visitamos cada um — o listener de
    // resposta acima coleta automaticamente os lotes de cada leilão.
    try {
      const aucs = await page.evaluate(async () => {
        try {
          const r = await fetch('https://prd-api.sodresantoro.com.br/api/v1/auctions?segmentName=imoveis&limit=100&page=1', { headers: { Accept: 'application/json' } });
          if (!r.ok) return [];
          const j = await r.json();
          return (j?.data || []).filter(a => String(a.status || '').toUpperCase() === 'A').map(a => a.id).filter(Boolean);
        } catch { return []; }
      });
      console.log(`    Sodré: ${aucs.length} leilões de imóveis para aprofundar`);
      for (const aid of aucs.slice(0, 50)) {
        try {
          await page.goto(`https://www.sodresantoro.com.br/leilao/${aid}`, { waitUntil: 'networkidle2', timeout: 40000 });
          await new Promise(r => setTimeout(r, 1400));
        } catch { /* pula leilão que falhar */ }
      }
    } catch { /* segue com o que já coletou */ }

    const parseData = (s) => {
      const m = (s || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
      return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00-03:00` : null;
    };
    const lotes = [...lotesMap.values()];
    console.log(`    Sodré: ${lotes.length} lotes capturados`);
    const imoveis = lotes.map(r => {
      if ((r.auction_status || '').toLowerCase() !== 'aberto') return null; // só ativos
      const valMin = parseFloat(r.bid_initial || r.bid_actual || 0);
      if (!valMin) return null;
      const titulo = r.lot_title || r.lot_description?.slice(0, 120) || 'Imóvel Sodré';
      const ufMatch = (titulo.match(/-\s*([A-Za-z]{2})\s*$/) || [])[1];
      const uf = (ufMatch || '').toUpperCase();
      // Área ÚTIL (privativa) primeiro para o preço/m² não sair subestimado; cai para a
      // total quando não houver útil (ex.: terreno). Mesmo princípio do Zuk.
      const area = parseFloat(r.lot_useful_area || r.lot_total_area || 0) || 0;
      return {
        fonte: 'SODRE',
        fonte_id: `sodre_${r.lot_id || r.id}`,
        titulo: String(titulo).slice(0, 180),
        tipo: normalizarTipo(r.lot_category || titulo),
        modalidade: r.lot_is_judicial ? 'judicial' : 'extrajudicial',
        estado: uf,
        cidade: toTitleCase(r.lot_city || ''),
        bairro: toTitleCase(r.lot_neighborhood || ''),
        endereco: toTitleCase(r.lot_street || ''),
        valor_avaliacao: 0,
        valor_minimo: valMin,
        area_m2: area || extrairDaDescricao(`${titulo} ${r.lot_description || ''}`).area_m2 || 0,
        ocupacao: extrairDaDescricao(`${titulo} ${r.lot_description || ''}`).ocupacao || null,
        // 20/09: lot_description é o texto real do leiloeiro (SODRE) — mesmo fix.
        descricao: String(r.lot_description || titulo).replace(/\s+/g, ' ').slice(0, 8000),
        // Rota REAL do lote (recon 30/07): www.../imoveis/lote/{id} devolve 404 (Nuxt)
        // MESMO em lote ativo — a página viva é a do subdomínio de leilão (o padrão que o
        // captura-docs-sodre já usa). Sem isto, link_edital/url_lote nasciam mortos e a
        // captura de matrícula/edital regredia (63% vs base ≥82/85%).
        link_edital: r.auction_id
          ? `https://leilao.sodresantoro.com.br/leilao/${r.auction_id}/lote/${r.lot_id || r.id}/`
          : `https://www.sodresantoro.com.br/imoveis/lote/${r.lot_id || r.id}`,
        // Campo real de imagem = lot_pictures (confirmado no recon-sodre-searchlots).
        // Aceita array de strings ou de objetos; normaliza relativo → absoluto. A
        // foto também é backfillada por captura-docs-sodre.mjs (og:image do lote).
        link_foto: (() => {
          const pic = Array.isArray(r.lot_pictures) ? r.lot_pictures[0] : r.lot_pictures;
          const u = typeof pic === 'string' ? pic : (pic?.url || pic?.src || pic?.image || pic?.path || null);
          if (!u) return r.lot_image || r.image || null;
          return /^https?:\/\//.test(u) ? u : `https://www.sodresantoro.com.br${u.startsWith('/') ? '' : '/'}${u}`;
        })(),
        leiloeiro: 'Sodré Santoro',
        data_leilao: parseData(r.auction_date_init || r.auction_date_end),
        forma_pagamento: 'a_vista',
      };
    }).filter(Boolean);
    console.log(`    Sodré: ${imoveis.length} imóveis mapeados`);
    return imoveis;
  } catch (err) {
    console.log(`  Erro Sodré: ${err.message.slice(0, 100)}`);
    return [];
  } finally {
    await page.close();
  }
}

// ─── SODRÉ SANTORO — VEÍCULOS (piloto, 11/09) ──────────────────────────────────
// Mesmo mecanismo de scraperSodre (interceptar /api/search-lots), só troca o segmento de
// 'imoveis' para 'veiculos' — Sodré é a ÚNICA fonte já integrada cujo negócio histórico é
// veículo recuperado por instituição financeira/seguradora (já em pátio), então reaproveita
// 100% da infra que já funciona em produção em vez de abrir site novo sem recon.
//
// Escreve em `veiculos_leilao` (tabela própria — schema de imóvel não serve para veículo:
// m²/matrícula não existem aqui, e placa/km/ano não existem lá). NÃO usa `salvarEFinalizar`
// nem `coletarFonte` (ambos assumem shape de imoveis_leilao); upsert direto nesta função.
//
// Nomes de campo para veículo (lot_brand/lot_model/lot_year/lot_plate/lot_mileage etc.) não
// foram confirmados ao vivo — sessão sem acesso de rede para inspecionar a API antes de
// escrever este código. Por isso: (a) guarda `raw` da oferta inteira, pra extrair depois se os
// nomes forem outros; (b) marca/modelo/ano/placa/km saem por REGEX de título+descrição, que
// não depende de nome de campo nenhum.
// Sem separador de ESPAÇO solto (só hífen ou colado): achado ao vivo em 11/09 no piloto
// SUPORTE — "...2P AUT 2014 2013 PRETO..." casava "AUT 2014" como placa antiga (3 letras +
// espaço + 4 dígitos), porque "AUT" (automático) é abreviação comum em título de veículo, não
// placa. Placa real quase nunca aparece com espaço solto em texto corrido (vem colada ou com
// hífen); apertar para -?/nada não perde placa verdadeira e corta esse falso positivo.
const REGEX_PLACA = /\b([A-Z]{3}-?\d[A-Z0-9]\d{2}|[A-Z]{3}-?\d{4})\b/;
// O TEXTO DO LEILOEIRO NA OFERTA SUPERBID (25/09, achado do dono: Polo TSI sem descrição nem FIPE).
// A offer-query devolve `offerDescription` como OBJETO — `{ offerDescription: "<p>…</p>" }` — e o
// `str()` local só sabe ler `description`/`name`: o texto virava '' e a descrição de 6.035 veículos e
// dos imóveis SUPERBID saía igual ao título. Era isso que o comentário de 17/08 media como "vem vazio
// em praticamente toda oferta": não vinha vazio, vinha embrulhado. (`offerDetail` é só preço.)
export function textoDaOferta(v) {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && typeof v.offerDescription === 'string') return v.offerDescription;
  return '';
}
const REGEX_ANO = /\b(19[5-9]\d|20[0-4]\d)\s*\/\s*(19[5-9]\d|20[0-4]\d)\b/;
const REGEX_KM = /\bKM[:\s]*([\d.]{1,3}(?:\.\d{3})*|\d+)\b/i;
// 'mmc' (21/09, achado real — lote SUPORTE "CAMINHONE MMC/L200 TRITON..."): sigla oficial de
// Mitsubishi Motors Corporation, usada pelo próprio DETRAN/CRLV em vez do nome por extenso —
// não é gíria nem abreviação nossa, é o que consta no documento do veículo. Sem ela, todo
// Mitsubishi cadastrado como "MMC/<modelo>" saía com marca null.
// Tipo de veículo no lugar de cidade (título "MARCA/MODELO" lido como "Cidade/UF" — mapLoteSuporteVeiculo).
const RE_TIPO_VEICULO_TITULO = /\b(onibus|ônibus|micro-?onibus|motocicleta|moto|caminh[aã]o|caminhonete|camioneta|automovel|automóvel|carro|reboque|semi-?reboque|trator|utilit[aá]rio|m\.\s*benz)\b/i;
const MARCAS_VEICULO = /\b(vw|volkswagen|gm|chevrolet|fiat|ford|renault|toyota|honda|hyundai|nissan|peugeot|citroen|citroën|scania|iveco|volvo|mercedes|mercedes-benz|mitsubishi|mmc|kia|jeep|caoa|byd|bmw|audi|troller|agrale)\b/i;

// MODELO via convenção DETRAN/CRLV "MARCA/MODELO" (ex.: "MMC/L200 TRITON", "VW/GOL") — o
// mesmo formato que já aparece cru no título de vários leiloeiros. Só age quando a marca
// reconhecida (MARCAS_VEICULO) é IMEDIATAMENTE seguida de "/" — não tenta adivinhar modelo
// de texto solto sem essa âncora, mesmo cuidado de sempre não inventar campo que a fonte não
// afirma claramente.
function extrairModeloPorBarra(texto) {
  const m = String(texto || '').match(/\b(?:vw|volkswagen|gm|chevrolet|fiat|ford|renault|toyota|honda|hyundai|nissan|peugeot|citroen|citroën|scania|iveco|volvo|mercedes(?:-benz)?|mitsubishi|mmc|kia|jeep|caoa|byd|bmw|audi|troller|agrale)\s*\/\s*([A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9 .-]{1,40}?)(?=\s*[,|]|\s{2}|$)/i);
  return m ? m[1].trim().toUpperCase() : null;
}

// CHASSI/RENAVAM/PLACA/COR a partir do bloco "Descrição" da página de DETALHE (21/09, achado
// real do lote SUPORTE/Rodrigo Collyer: "...Descrição CAMINHONE MMC/L200 TRITON 3.2 D, placa
// HKP6077, chassi 93XJRKB8T9C808991, RENAVAM 00121309878, ano fabricação/modelo 2008/2009,
// cor preta..."). ESCOPO DELIBERADAMENTE ESTREITO: só olha os ~400 caracteres logo após o
// rótulo "Descrição" — nunca a página inteira (que tem menu/rodapé, mesmo risco já documentado
// pra marca/ano/placa em mapLoteSuporteVeiculo). Sem o rótulo "Descrição", devolve tudo null —
// não adivinha por texto solto.
// DESCRIÇÃO DO VEÍCULO (19/12, #291). A página do lote já é visitada (textoDetalhe), mas a linha gravava só o TÍTULO
// como descrição: 92% dos veículos SUPORTE ficavam com < 120 caracteres, e o que importa na decisão (sinistro, monta,
// chave, "não operacional", chassi, observações do comitente) estava na página. Conferido em 5 sites (leiloespb,
// buaiz, goldenlance, liderleiloes, peterlongo): o bloco começa no rótulo "Descrição" (ou "Descrição do bem") e termina
// em "Formas de pagamento" / "Direito de Preferência" / "Histórico de Lances". Sem o rótulo, null (cai no título).
// JSON DO SITE NÃO É DESCRIÇÃO (24/12). Página sem o bloco visível: o 1º "descricao" era o do <script> do lote, e
// `"sucata":false` ia para a descrição — o gatilho do banco lia "sucata" e desligava veículo inteiro (65 casos).
const RE_JSON_DO_LOTE = /^["'\\]|"(?:sucata|valorInicial|valorLanceAtual)\\?"\s*:/;
export const descricaoEhJsonDoLote = (d) => RE_JSON_DO_LOTE.test(String(d || ''));
export function descricaoVeiculoSuporte(textoDetalhe) {
  // NFC: há site que manda o acento DECOMPOSTO (e + ^), e aí "Preferência" não casava e o corte passava direto.
  const t = String(textoDetalhe || '').normalize('NFC').replace(/\s+/g, ' ');
  const m = [...t.matchAll(/\bDescri[çc][aã]o(?:\s+do\s+bem)?\b\s*:?\s*/gi)].find((x) => !/^\\?["']/.test(t.slice(x.index + x[0].length)));
  if (!m) return null;
  let corpo = t.slice(m.index + m[0].length);
  const fim = corpo.search(/\b(?:Formas? de pagamento|Direito de Prefer[êe]ncia|Hist[óo]rico de Lances|Envie sua Proposta|Condi[çc][õo]es de pagamento|Lance inicial|Data do leil[ãa]o|Taxas e total a pagar)\b/i);
  if (fim >= 0) corpo = corpo.slice(0, fim);
  corpo = corpo.trim().slice(0, 3000);
  return corpo.length >= 20 && !descricaoEhJsonDoLote(corpo) ? corpo : null;
}
function extrairCamposDescricao(textoDetalhe) {
  const vazio = { chassi: null, renavam: null, placa: null, cor: null };
  if (!textoDetalhe) return vazio;
  const idx = textoDetalhe.search(/\bDescri[çc][aã]o\b/i);
  if (idx < 0) return vazio;
  const bloco = textoDetalhe.slice(idx, idx + 400);
  return {
    chassi: bloco.match(/\bchassi[:\s]+([A-HJ-NPR-Z0-9]{11,17})\b/i)?.[1]?.toUpperCase() ?? null,
    renavam: bloco.match(/\bRENAVAM[:\s]+(\d{9,11})\b/i)?.[1] ?? null,
    placa: bloco.match(/\bplaca[:\s]+([A-Z]{3}-?\d[A-Z0-9]\d{2}|[A-Z]{3}-?\d{4})\b/i)?.[1]?.toUpperCase().replace(/\s/g, '') ?? null,
    cor: bloco.match(/\bcor[:\s]+([A-Za-zÀ-ÿ]+)\b/i)?.[1]?.toLowerCase() ?? null,
  };
}
// ── CATEGORIA DO VEÍCULO (carro/moto/caminhão/...) — 13/09, pedido do dono: "inclua um
// filtro para selecionar por tipo de veículo (moto, carro, caminhão, etc)". Nenhuma fonte
// grava isso hoje (nem coluna existia — ver migração veiculos_leilao_tipo_veiculo.sql). Sem
// sinal ESTRUTURADO de nenhuma API (diferente de `lot_is_judicial`, campo próprio da Sodré
// pra modalidade): é palavra no título/descrição do próprio leiloeiro, igual `marca`.
//
// MOTO tem 2 níveis porque a amostra real mediu 94% de NULL só com palavra explícita
// ("moto"/"motocicleta") — um título real quase nunca diz isso, diz marca+modelo ("HONDA
// CG 160 START", "HONDA NXR125 BROS"). O 2º nível reconhece os nomes de modelo de moto mais
// comuns no Brasil — vocabulário fechado e bem conhecido, diferente de tentar enumerar
// modelo de CARRO (espaço grande demais pra ser seguro adivinhar; por isso não existe).
// De propósito, NÃO há fallback "marca → carro": uma marca como Chevrolet vende tanto sedã
// quanto picape (achado real: "CHEVROLET D20", uma picape) — melhor ficar sem categoria do
// que rotular picape/utilitário como carro errado.
const TIPO_VEICULO_REGEX = [
  ['moto', /\bmoto(?:cicleta|neta)?s?\b|\bscooter\b|\btricic(?:lo|los)?\b|\bquadricic(?:lo|los)?\b|\b(?:cg|titan|bros|nxr|fan|biz|pop|pcx|xre|cbr?|lead|elite|fazer|ybr|factor|crypton|xtz|tenere|nmax|crosser|hornet|twister|falcon|burgman|shineray|traxx|neo)\b/i],
  ['onibus', /\b[oô]nibus\b|\bmicro-?[oô]nibus\b/i],
  ['caminhao', /\bcaminh(?:[ãa]o|[õo]es)\b|\bcarreta\b|\bcavalo\s*mec[âa]nico\b/i],
  ['van_utilitario', /\bvan\b|\bfurg[ãa]o\b|\bkombi\b|\butilit[áa]rio\b/i],
  ['maquina', /\btrator(?:es)?\b|\bm[áa]quina\s*(?:agr[íi]cola|pesada)\b|\bretroescavadeira\b|\bp[áa]\s*carregadeira\b|\bmotoniveladora\b|\bempilhadeira\b|\bcolheitadeira\b/i],
  ['reboque', /\bsemi-?reboque\b|\breboque\b/i],
  ['embarcacao', /\blancha\b|\bembarca[çc][ãa]o\b|\bbarco\b|\bjet-?ski\b/i],
  ['carro', /\bcaminhonete\b|\bpick-?up\b|\bautom[óo]vel\b|\bcarro\b|\bpicape\b/i],
];
function classificarTipoVeiculo(texto) {
  const t = String(texto || '');
  for (const [tipo, re] of TIPO_VEICULO_REGEX) if (re.test(t)) return tipo;
  return null;
}
// Sinal de PÁTIO (bem já recolhido/disponível — o que o dono quer) vs sinal de EXECUTADO
// (bem ainda a apreender — o que o dono NÃO quer). Ausência dos dois = 'indefinido', e por
// desenho 'indefinido' não deve ser exibido por padrão (ver comentário da migração).
// "Bem encontra-se: <endereço>" confirmado ao vivo (11/09, dispatch 34594681250) como a
// frase-padrão da Sodré para dizer ONDE o veículo está fisicamente guardado — sinal de pátio
// tão forte quanto a palavra "pátio" em si, e presente em 47/47 lotes reais da 1ª carga real.
// "bem encontra-se\s*:" fica FORA do grupo \b...\b de propósito: o \b final não casa depois
// de ":" seguido de espaço (dois não-alfanuméricos não formam fronteira de palavra) — testado
// ao vivo em 11/09 (dispatch 34594866661) e confirmado como o motivo de 50/50 ficarem
// 'indefinido' mesmo com a frase presente em toda descrição real.
// SINAL_PATIO / SINAL_EXECUTADO / classificarPatio: lib/patio-veiculo.mjs (compartilhado com Astavero/Nordeste, 05/10).
// PÁTIO NA REDE SUPERBID (23/09, decisão do dono: "corporativo, prefeitura, extrajudicial ou
// judicial que o veículo está apreendido/em pátio. troca de frota. todos os veículos que estão
// em pátio"). 94% dos veículos SUPERBID (4.103 de 4.344) ficavam `indefinido` e sumiam da busca
// — inclusive os apurados "sem lance". Na venda EXTRAJUDICIAL quem vende é o próprio dono do bem
// (frota de prefeitura, empresa, pátio de trânsito): não existe executado, que é o único risco
// que o filtro de pátio protege. Judicial continua exigindo sinal textual (apreendido/pátio).
// A API marca judicial em `auction.modalityId === 4`, `auction.judicialPraca` e `product.judicial`.
function ehJudicialSuperbid(of) {
  const a = of?.auction || {};
  return Number(a.modalityId) === 4 || (a.judicialPraca !== null && a.judicialPraca !== undefined) || !!of?.product?.judicial;
}
function classificarPatioSuperbid(of, texto) {
  const c = classificarPatio(texto);
  if (c.status !== 'indefinido' || ehJudicialSuperbid(of)) return c;
  return { status: 'confirmado', motivo: 'venda extrajudicial pelo próprio dono do bem (frota/órgão/empresa) — não há executado' };
}
// ── SINISTRO/MOTOR/DOCUMENTAÇÃO/PAGAMENTO (11/09) ───────────────────────────────
// Corrige a avaliação anterior de que esses dados "não existem" — eles EXISTEM, só não
// tinham sido lidos: `lot_sinister`/`lot_is_scrap`/`lot_status_financeable` são campos
// PRÓPRIOS da API do Sodré (confirmados em `raw` de lotes reais, 11/09), o `raw` só não
// era exposto porque ia gravado como STRING dentro do jsonb (bug corrigido abaixo — ver
// `fotos`/`raw` no push) em vez de objeto, então nenhuma leitura conseguia extrair nada dele.
// `motor_alerta`/`ipva_situacao` não têm campo próprio — ficam por regex no texto, que É a
// forma como o leiloeiro informa isso (lista "Componente: Danificado" dentro da descrição,
// confirmada em amostra real: "Cambio: Danificado", "Motor: Danificado", "Air-Bags: Danificado").
const REGEX_MOTOR_ALERTA = /\bmotor\b[^.]{0,25}\b(danificad|incomplet|ausente|substitu[íi]d)/i;
const REGEX_IPVA = /IPVA\s*\d{0,4}\s*(PAGO|ATRASADO|EM ABERTO|PENDENTE|N[ÃA]O PAGO)/i;
// Mesma trava do front (BuscaVeiculos.jsx `desconto()`) e do já usado em imoveis_leilao —
// agora também na ORIGEM do dado (11/09, pedido do dono: filtro de desconto na tela), para
// o PostgREST poder filtrar sem trazer o acervo inteiro pro cliente. >95%/<=0 não existe na
// vida real — melhor sem número do que com um que não é verdade.
function descontoPercentualVeiculo(valorMinimo, valorAvaliacao) {
  const vm = Number(valorMinimo) || 0, va = Number(valorAvaliacao) || 0;
  if (!vm || !va || vm >= va) return null;
  const pct = Math.round((1 - vm / va) * 100);
  return (pct > 0 && pct <= 95) ? pct : null;
}

// ── RESULTADO DA SODRÉ LIDO NA PRÓPRIA API, ENQUANTO O LOTE AINDA ESTÁ LÁ (23/09) ─────────────
// A página da Sodré (Nuxt SSR) não diz "vendido" em lugar nenhum — por isso a fonte está fora do
// cron de apuração e 399 veículos ficaram sem resultado. Mas a search-lots (Elasticsearch
// repassado, recon-sodre-encerrados.yml) mantém o lote ENCERRADO por pouco tempo com o desfecho
// explícito: `lot_status = "não vendido"` (lot_status_id 6), último lance e lance inicial.
// Depois o lote SOME do índice (os 399 já não voltam por lot_id) — então o resultado só pode ser
// lido na janela, e a coleta diária é quem passa por ela. Só grava rótulo EXPLÍCITO: "não
// vendido" → sem_lance; "vendido"/"arrematado" → vendido com o lance; qualquer outro rótulo é
// só contado no log (vocabulário novo aparece ali antes de virar regra). Sumir do índice NÃO é
// tratado como venda — seria inferência.
async function apurarEncerradosSodre(page, url, hdrs, indices, tabela, prefixo) {
  const res = await page.evaluate(async (u, h, b) => {
    try {
      const r = await fetch(u, { method: 'POST', headers: h, body: JSON.stringify(b), credentials: 'include' });
      if (!r.ok) return { erro: `HTTP ${r.status}` };
      const j = await r.json();
      return { lotes: (j.results || []).map(l => ({ id: l.lot_id, ls: l.lot_status, lsid: l.lot_status_id, atual: l.bid_actual })) };
    } catch (e) { return { erro: String(e.message || e) }; }
  }, url, hdrs, { indices, query: { term: { auction_status: 'encerrado' } }, size: 1000 });
  if (res.erro) { console.log(`    Sodré ${tabela}: não li os encerrados (${res.erro}) — resultado fica para a próxima rodada`); return; }
  const rotulos = {};
  let gravados = 0;
  const agora = new Date().toISOString();
  for (const l of res.lotes || []) {
    const ls = String(l.ls || '').toLowerCase();
    rotulos[`${ls}|${l.lsid}`] = (rotulos[`${ls}|${l.lsid}`] || 0) + 1;
    const resultado = /^n[ãa]o\s+vendid/.test(ls) ? 'sem_lance' : /^(vendid|arrematad)/.test(ls) ? 'vendido' : null;
    if (!resultado || !l.id) continue;
    const patch = { resultado_leilao: resultado, resultado_apurado_em: agora };
    if (resultado === 'vendido' && Number(l.atual) > 0) patch.valor_lance_vencedor = Number(l.atual);
    if (tabela === 'imoveis_leilao') patch.resultado_origem = 'api_sodre';
    const { data, error } = await supabase.from(tabela).update(patch)
      .eq('fonte', 'SODRE').eq('fonte_id', `${prefixo}${l.id}`)
      .or('resultado_leilao.is.null,resultado_leilao.eq.indeterminado').select('id');
    if (error) { console.log(`    Sodré ${tabela}: falha ao gravar resultado de ${l.id}: ${String(error.message).slice(0, 80)}`); continue; }
    gravados += (data || []).length;
  }
  console.log(`    Sodré ${tabela}: ${res.lotes?.length || 0} encerrado(s) no índice · rótulos ${JSON.stringify(rotulos)} · ${gravados} resultado(s) gravado(s)`);
}

async function scraperSodreVeiculos(browser) {
  console.log('  Sodré Santoro (veículos) — interceptando /api/search-lots...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  const lotesMap = new Map();
  let reqInfo = null;
  page.on('request', req => {
    if (/\/api\/search-lots/.test(req.url()) && req.method() === 'POST') reqInfo = escolherReqListagemSodre(reqInfo, req);
  });
  page.on('response', async (resp) => {
    if (!/\/api\/search-lots/.test(resp.url())) return;
    try {
      const j = await resp.json();
      (j?.results || []).forEach(r => {
        const id = String(r.lot_id || r.id || '');
        if (id) lotesMap.set(id, r);
      });
    } catch {} // padrao-ok: resposta interceptada best-effort — payload não-JSON só significa que esta resposta não populou lotesMap; mesmo padrão de scraperSodre (imóveis)
  });
  const registros = [];
  try {
    await page.goto('https://www.sodresantoro.com.br/veiculos/lotes', { waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
    await new Promise(r => setTimeout(r, 3500));
    if (reqInfo?.url) {
      let baseBody = {};
      try { baseBody = JSON.parse(reqInfo?.body || '{}') || {}; } catch {}
      const hdrs = { ...(reqInfo.headers || {}) };
      ['host', 'content-length', 'accept-encoding', 'connection'].forEach(h => delete hdrs[h]);
      hdrs['content-type'] = hdrs['content-type'] || 'application/json';
      // 04/11: o site pagina por from/size (Elasticsearch); page/perPage são ignorados — ver escolherReqListagemSodre.
      const perPage = 100;
      for (let p = 1; p <= 60; p++) {
        const body = { ...baseBody, from: (p - 1) * perPage, size: perPage };
        let res = null;
        try {
          res = await page.evaluate(async (url, headers, b) => {
            const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(b), credentials: 'include' });
            if (!r.ok) return null;
            return await r.json();
          }, reqInfo.url, hdrs, body);
        } catch { res = null; } // padrao-ok: falha de rede/parse na página N vira `arr` vazio logo abaixo → break natural da paginação; mesmo padrão de scraperSodre (imóveis)
        const arr = res?.results || [];
        if (!arr.length) break;
        let novos = 0;
        arr.forEach(r => { const id = String(r.lot_id || r.id || ''); if (id && !lotesMap.has(id)) { lotesMap.set(id, r); novos++; } });
        const total = Number(res?.total || 0);
        if (novos === 0) break;
        if (total && lotesMap.size >= total) break;
        await new Promise(r => setTimeout(r, 350));
      }
      await apurarEncerradosSodre(page, reqInfo.url, hdrs, baseBody.indices || ['veiculos', 'judiciais-veiculos'], 'veiculos_leilao', 'sodre_veic_');
    }
    const parseData = (s) => {
      const m = (s || '').match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
      return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00-03:00` : null;
    };
    const lotes = [...lotesMap.values()];
    console.log(`    Sodré veículos: ${lotes.length} lotes capturados`);
    // Campos CONFIRMADOS ao vivo em 11/09 (dispatch manual, run 34594218044) — a rodada
    // anterior mapeou 0/48 porque `bid_initial` vem como STRING "0.00" (lote sem lance ainda,
    // valor corrente em bid_actual) — "0.00" é truthy em JS, então `a || b` nunca caía no
    // fallback. Number("0.00") = 0 resolve. O segmento veículo tem campo PRÓPRIO por bem
    // (lot_brand/lot_model/lot_plate/lot_km/lot_year_manufacture/lot_year_model/lot_location) —
    // não reaproveita lot_city/lot_neighborhood/lot_street do segmento imóvel. Guarda REGEX como
    // reforço só para o que a API não confirmou ter (nenhum campo de UF na lista de 11/09).
    for (const r of lotes) {
      // 21/10: era `auction_status === 'aberto'` — só o leilão do DIA SEGUINTE vem assim; os futuros
      // (o site tinha 1.214 veículos em 2 leilões) eram descartados, e cada rodada gravava ~46 que
      // venciam em horas: 1.236 no histórico, 0 ativos. Agora entra o que não está encerrado/cancelado
      // E cuja data ainda não passou (sem data, só 'aberto', como antes).
      const stLeilao = String(r.auction_status || '').toLowerCase();
      if (/encerr|finaliz|cancel|suspens|vendid|arrematad|retirad|sustad/.test(`${stLeilao} ${String(r.lot_status || '').toLowerCase()}`)) continue;
      const dataRef = parseData(r.auction_date_end || r.auction_date_init);
      if (dataRef ? new Date(dataRef) < new Date() : stLeilao !== 'aberto') continue;
      const valMin = Number(r.bid_initial) || Number(r.bid_actual) || 0;
      if (!valMin) continue;
      const titulo = String(r.lot_title || r.lot_description?.slice(0, 180) || 'Veículo Sodré').slice(0, 180);
      // 20/09: mesmo fix (SODRE veículos) — lot_description é o texto real do leiloeiro.
      const descricao = String(r.lot_description || titulo).replace(/\s+/g, ' ').slice(0, 8000);
      const textoCompleto = `${titulo} ${descricao} ${r.lot_location || ''}`;
      // Sem campo de UF confirmado: lot_location costuma trazer "Cidade - UF" (mesmo formato
      // do título de imóveis) — tenta ali primeiro, cai para o título se não achar.
      const ufMatch = (String(r.lot_location || '').match(/-\s*([A-Za-z]{2})\s*$/) || titulo.match(/-\s*([A-Za-z]{2})\s*$/) || [])[1];
      const cidadeBruta = String(r.lot_location || '').replace(/-\s*[A-Za-z]{2}\s*$/, '').trim();
      const { status: statusPatio, motivo: statusPatioMotivo } = classificarPatio(textoCompleto);
      const pic = Array.isArray(r.lot_pictures) ? r.lot_pictures : (r.lot_pictures ? [r.lot_pictures] : []);
      const fotos = pic.map(p => {
        const u = typeof p === 'string' ? p : (p?.url || p?.src || p?.image || p?.path || null);
        if (!u) return null;
        return /^https?:\/\//.test(u) ? u : `https://www.sodresantoro.com.br${u.startsWith('/') ? '' : '/'}${u}`;
      }).filter(Boolean);
      registros.push({
        fonte: 'SODRE',
        fonte_id: `sodre_veic_${r.lot_id || r.id}`,
        leiloeiro: 'Sodré Santoro',
        titulo,
        descricao,
        tipo_veiculo: classificarTipoVeiculo(textoCompleto),
        marca: r.lot_brand ? String(r.lot_brand).toUpperCase().slice(0, 60) : (textoCompleto.match(MARCAS_VEICULO)?.[0]?.toUpperCase() ?? null),
        modelo: r.lot_model ? String(r.lot_model).slice(0, 100) : null,
        ano_fabricacao: Number(r.lot_year_manufacture) || (textoCompleto.match(REGEX_ANO)?.[1] ? Number(textoCompleto.match(REGEX_ANO)[1]) : null),
        ano_modelo: Number(r.lot_year_model) || (textoCompleto.match(REGEX_ANO)?.[2] ? Number(textoCompleto.match(REGEX_ANO)[2]) : null),
        placa: r.lot_plate ? String(r.lot_plate).toUpperCase().replace(/\s/g, '').slice(0, 10) : (textoCompleto.match(REGEX_PLACA)?.[1]?.toUpperCase().replace(/\s/g, '') ?? null),
        km: Number(r.lot_km) || (textoCompleto.match(REGEX_KM)?.[1] ? Number(textoCompleto.match(REGEX_KM)[1].replace(/\./g, '')) : null),
        valor_minimo: valMin,
        valor_avaliacao: Number(r.appraisal_value) || Number(r.reference_value) || null,
        desconto_percentual: descontoPercentualVeiculo(valMin, Number(r.appraisal_value) || Number(r.reference_value) || 0),
        // Campo PRÓPRIO da API (`lot_is_judicial`), não regex sobre texto solto — confirmado
        // ao vivo em lote real (11/09). `nao_identificado` só entraria se a API mandasse o
        // campo ausente (nunca visto até agora, mas não supor 100% pra sempre).
        modalidade: r.lot_is_judicial === true ? 'judicial' : (r.lot_is_judicial === false ? 'extrajudicial' : 'nao_identificado'),
        cidade: toTitleCase(cidadeBruta),
        estado: (ufMatch || '').toUpperCase() || null,
        link_lote: r.auction_id
          ? `https://leilao.sodresantoro.com.br/leilao/${r.auction_id}/lote/${r.lot_id || r.id}/`
          : `https://www.sodresantoro.com.br/veiculos/lote/${r.lot_id || r.id}`,
        // Objeto direto — `.upsert()` do supabase-js já serializa jsonb sozinho. Passar
        // `JSON.stringify()` aqui gravava uma STRING dentro da coluna jsonb (double-encoding):
        // toda leitura subsequente via `.filter/.map` num array via cliente JS recebia uma
        // string, não um array, e a foto nunca aparecia — bug real, achado ao investigar os
        // campos de sinistro/motor abaixo (os 70 registros já gravados tinham esse defeito).
        fotos,
        // Mesmo walker da Superbid/imóvel (13/09, pedido do dono) sobre o `raw` da API —
        // pega qualquer PDF (edital/laudo) que o lote já traga, sem requisição extra.
        anexos: extrairAnexosPdfDeObjeto(r),
        forma_pagamento: 'a_vista',
        data_leilao: parseData(r.auction_date_init || r.auction_date_end),
        status_patio: statusPatio,
        status_patio_motivo: statusPatioMotivo,
        // Direto da API — não é inferência nossa, é o que o leiloeiro já informa por lote.
        sinistro: r.lot_sinister ? String(r.lot_sinister).slice(0, 60) : null,
        is_sucata: typeof r.lot_is_scrap === 'boolean' ? r.lot_is_scrap : null,
        financiavel: typeof r.lot_status_financeable === 'boolean' ? r.lot_status_financeable : null,
        combustivel: r.lot_fuel ? String(r.lot_fuel).slice(0, 40) : null,
        cambio: r.lot_transmission ? String(r.lot_transmission).slice(0, 40) : null,
        cor: r.lot_color ? String(r.lot_color).slice(0, 40) : null,
        opcionais: Array.isArray(r.lot_optionals) ? r.lot_optionals : null,
        // Sem campo próprio — regex sobre o texto que o próprio leiloeiro escreve (ver
        // REGEX_MOTOR_ALERTA/REGEX_IPVA acima). Best-effort: null quando não encontra, nunca
        // assume "motor ok"/"IPVA pago" por ausência de menção.
        motor_alerta: REGEX_MOTOR_ALERTA.test(textoCompleto) || null,
        ipva_situacao: (textoCompleto.match(REGEX_IPVA)?.[1] || '').toUpperCase() || null,
        ativo: true,
        raw: r,
        atualizado_em: new Date().toISOString(),
      });
    }
    console.log(`    Sodré veículos: ${registros.length} registros mapeados (após filtro de ativos/preço)`);
    // Não usa salvarEFinalizar (ver comentário no topo desta função). Captura de e-mail do
    // leiloeiro centralizada em `salvarVeiculos` (17/09) — deixou de ser específica daqui.
    return registros;
  } catch (err) {
    console.log(`  Erro Sodré veículos: ${err.message.slice(0, 100)}`);
    return registros;
  } finally {
    await page.close();
  }
}

// `rotulo` (13/09): antes fixo em "Sodré veículos" mesmo chamado para Suporte/Superbid/Mega/
// WebLeilões — todo log de salvamento dizia "Sodré" não importa qual fonte tivesse rodado.
// Deriva da própria fonte do 1º registro quando não informado, então chamadas antigas sem o
// parâmetro continuam funcionando (e corretas, já que passam a usar o `fonte` real).
// RETENÇÃO de veículos vencidos (17/09, pedido do dono; confirmada 21/09 — "esses leilões
// negativos devem manter por pelo menos 15 dias [...] pode ser necessário fazer alguma
// proposta e precisamos ter acesso à documentação"). `salvarVeiculos` só faz upsert —
// nenhuma fonte de veículo jamais desativa um registro (diferente de `salvarEFinalizar`,
// que tem sweep próprio para imóvel). Sem isto, todo veículo já coletado ficaria ativo PARA
// SEMPRE. Mas apagar assim que a data do leilão passa também é errado: um lote sem lance às
// vezes vira oportunidade de proposta de compra direta com o leiloeiro, e a equipe precisa de
// tempo com o lote ainda visível (e a documentação ainda acessível — `VeiculoDetalhe.jsx` não
// filtra por `ativo`, só some da LISTA) pra decidir e agir. Mantém por 15 dias depois do
// leilão (janela para a equipe usar o filtro "Resultado do leilão" em BuscaVeiculos.jsx —
// apurado de verdade desde 21/09, ver api/apurar-resultado-leilao-cron.js), desativa depois.
// `ativo=false` só tira da LISTA — a linha e os documentos continuam no banco. Aditivo — nunca
// derruba o job se falhar.
async function retencaoVeiculosVencidos() {
  try {
    const limite = new Date(Date.now() - 15 * 86400000).toISOString();
    // Leilão negativo (sem_lance/indeterminado) conta os 15 dias a partir da APURAÇÃO, não do
    // leilão (23/09) — mesma janela dos imóveis. Apuração tardia (backlog da SUPERBID) não
    // pode nascer já vencida.
    const { error, count } = await supabase
      .from('veiculos_leilao')
      .update({ ativo: false }, { count: 'exact' })
      .eq('ativo', true)
      .not('data_leilao', 'is', null)
      .lt('data_leilao', limite)
      .or(`resultado_leilao.is.null,resultado_leilao.eq.vendido,resultado_apurado_em.is.null,resultado_apurado_em.lt.${limite}`);
    if (error) { console.log(`  ⚠️ retenção de veículos vencidos falhou: ${String(error.message).slice(0, 120)}`); return; }
    if (count) console.log(`  🗑️  ${count} veículo(s) desativado(s) — leilão há mais de 15 dias.`);
    // SEM DATA E PARADO (06/11, #410). Veículo sem `data_leilao` nunca vence pela regra acima, e o tenant que ESVAZIOU
    // (SUPORTE esleiloes/vlleiloes: site sem veículo à venda) fica protegido do sweep por "vazio com N ativos" — 62
    // lotes vendidos/encerrados ficavam na vitrine para sempre. Lote vivo é regravado a cada rodada (atualizado_em);
    // 10 dias sem toque = saiu do site.
    const parado = new Date(Date.now() - 10 * 86400000).toISOString();
    const { error: e2, count: c2 } = await supabase.from('veiculos_leilao')
      .update({ ativo: false, suprimido_motivo: 'sem_data_parado' }, { count: 'exact' })
      .eq('ativo', true).is('data_leilao', null).lt('atualizado_em', parado);
    if (e2) console.log(`  ⚠️ veículos sem data parados: falhou (${String(e2.message).slice(0, 120)})`);
    else if (c2) console.log(`  🗑️  ${c2} veículo(s) sem data e sem toque há 10+ dias desativado(s).`);
  } catch (e) {
    console.log(`  ⚠️ retenção de veículos vencidos falhou: ${String(e.message).slice(0, 120)}`);
  }
}

// SAÚDE DOS VEÍCULOS (22/10, #281): MEGA/SUPERBID/ZUK/VIP/LJUD/SUPORTE/WEBLEILOES/CRLEILOES gravavam veículo sem
// NENHUMA linha em fonte_saude — SUPERBID com 10.722 ativos podia zerar ou cair pela metade sem o monitor ver.
// Centralizado aqui (todo piloto passa por salvarVeiculos); PESTANA já registra no próprio bloco.
const metricasVeiculos = (vs) => {
  const n = vs.length || 0, p = (x) => (n ? Number((x / n).toFixed(3)) : 0);
  return { n, uf_pct: p(vs.filter(v => /^[A-Z]{2}$/.test(v.estado || '')).length), valor_pct: p(vs.filter(v => Number(v.valor_minimo) > 0).length),
    link_pct: p(vs.filter(v => /^https?:\/\//.test(v.link_lote || '')).length), foto_pct: p(vs.filter(v => Array.isArray(v.fotos) ? v.fotos.length : v.fotos).length) };
};
async function saudeVeiculos(fonte, vs, { gravados, motivo } = {}) {
  if (!fonte || fonte === 'PESTANA') return;
  const parcial = vs?.coletaParcial;
  const ok = vs.length > 0 && !parcial && (gravados == null || gravados === vs.length);
  const mot = [parcial && `coleta parcial (${parcial})`, gravados != null && gravados < vs.length && `gravou ${gravados} de ${vs.length}`, motivo].filter(Boolean).join('; ');
  try { await registrarSaude(`${fonte}_VEICULOS`, vs, 'principal', { ok, metricas: metricasVeiculos(vs), motivo: mot || (vs.length ? '' : 'nenhum veículo mapeado') }); }
  catch (e) { console.log(`  ⚠️ ${fonte}_VEICULOS: saúde não gravada (${String(e?.message || e).slice(0, 80)})`); }
}

// Praça encerrada há 2+ dias (a mesma folga do invariante resultado_leilao_atrasado). Data ilegível = não vencida.
export const vencidaHa2Dias = (d, agora = Date.now()) => { const t = Date.parse(d || ''); return Number.isFinite(t) && t < agora - 2 * 864e5; };

async function salvarVeiculos(registros, rotulo) {
  const nome = rotulo || (registros[0]?.fonte ? `${registros[0].fonte} veículos` : 'veículos');
  // Lista vazia não diz de QUAL fonte é — quem chama com [] sem `fonte` não ganha saúde aqui (o rótulo é só texto).
  if (!registros.length) { console.log(`    ${nome}: nada para salvar.`); await saudeVeiculos(registros.fonte, registros); return 0; }
  // Captura automática do e-mail do leiloeiro (17/09) — mesmo mecanismo de `salvarEFinalizar`
  // (imóvel, 11/09), centralizado aqui pra cobrir TODOS os pilotos de veículo de uma vez (só
  // SODRE fazia isso, hardcoded dentro do próprio scraper). Alimenta `leiloeiro_contato`,
  // usado pra propor venda direta em leilão negativo (ver retencaoVeiculosVencidos acima).
  if (registros[0]?.fonte && registros[0]?.link_lote) {
    await capturarContatoSeAusente(supabase, registros[0].fonte, registros[0].link_lote);
  }
  // FILTRO CRÍTICO (13/09, pedido explícito do dono): "não tenho a intenção de mostrar
  // veículos que estão nessa situação" — bem ainda em poder do executado/devedor,
  // sujeito a busca e apreensão, não localizado (classificarPatio() já marca isso como
  // 'excluido', via SINAL_EXECUTADO). Antes, esses registros eram gravados normalmente e
  // só ficavam de fora da TELA (BuscaVeiculos.jsx filtra por status_patio='confirmado').
  // Ponto único aqui, e não em cada scraper: garante que NENHUMA fonte, presente ou
  // futura, guarde esse tipo de lote — mesmo que uma tela futura esqueça de filtrar.
  const aptos = registros.filter((r) => r.status_patio !== 'excluido');
  // MODELO PELO TÍTULO (22/10, #291): só preenche o que a fonte não deu, e só com marca conhecida (modeloDoTitulo).
  let comModelo = 0;
  for (const r of aptos) {
    if (r.modelo) continue;
    const m = modeloDoTitulo(r.titulo);
    if (m?.modelo) { r.modelo = m.modelo; comModelo++; }
    if (m?.marca && !r.marca) r.marca = m.marca;
  }
  if (comModelo) console.log(`    ${nome}: modelo lido do título em ${comModelo} veículo(s)`);
  const descartados = registros.length - aptos.length;
  if (descartados) console.log(`    ${nome}: ${descartados} descartado(s) — bem ainda com o executado/devedor (status_patio='excluido')`);
  if (!aptos.length) { console.log(`    ${nome}: nada para salvar (tudo excluído).`); await saudeVeiculos(registros[0]?.fonte, registros, { motivo: 'todos com o executado/devedor' }); return 0; }
  // PÁTIO NÃO ESQUECE (23/09). A leitura da página do lote (que é de onde sai o sinal de pátio)
  // cobre ~120 lotes por rodada, em rodízio. O upsert gravava o status do DIA por cima: lote
  // confirmado ontem e não relido hoje voltava a 'indefinido' e sumia da busca — a cobertura
  // nunca acumulava (LJUD: 87 de 1.248 visíveis). Agora 'indefinido' ("não li hoje") não
  // rebaixa um 'confirmado' já provado. Sinal de executado ('excluido') continua vencendo.
  const fonteV = aptos[0]?.fonte;
  if (fonteV) {
    const anteriores = new Map();
    let leituraOk = true;
    for (let i = 0; i < aptos.length; i += 200) {
      const ids = aptos.slice(i, i + 200).map(r => r.fonte_id).filter(Boolean);
      const { data, error } = await supabase.from('veiculos_leilao').select('fonte_id, ativo, status_patio, status_patio_motivo, cidade, estado, fotos, data_leilao, descricao').eq('fonte', fonteV).in('fonte_id', ids);
      if (error) { leituraOk = false; console.log(`  ⚠️ ${nome}: não li o pátio anterior (${String(error.message).slice(0, 80)}) — status do dia vale sozinho`); break; }
      for (const d of data || []) anteriores.set(d.fonte_id, d);
    }
    let mantidos = 0, encerradosNaEntrada = 0;
    if (leituraOk) for (const r of aptos) {
      const prev = anteriores.get(r.fonte_id);
      // CIDADE NÃO ESQUECE (24/09): a página do lote do SUPORTE não diz onde o veículo está; a
      // cidade vem do EDITAL (scripts/local-e-area-do-documento.mjs). Sem isto, a rodada seguinte
      // gravava cidade=null por cima do que o documento provou.
      if (!r.cidade && prev?.cidade) { r.cidade = prev.cidade; if (!r.estado && prev.estado) r.estado = prev.estado; }
      // DATA NÃO ESQUECE (05/10): a data sai do detalhe, lido em rodízio — lote não relido hoje não
      // pode voltar a data_leilao=null (era o que deixava o veículo eterno na vitrine).
      if (!r.data_leilao && prev?.data_leilao) r.data_leilao = prev.data_leilao;
      // DESCRIÇÃO NÃO ENCOLHE (19/12, #291): a página do lote é lida só para parte dos lotes por rodada (SUPORTE: 60 por
      // tenant). Lote não relido hoje chega com o TÍTULO como descrição (< 120 car.) e apagava a aba Descrição lida antes.
      if (prev?.descricao && !descricaoEhJsonDoLote(prev.descricao) && String(r.descricao || '').length < 120 && prev.descricao.length > String(r.descricao || '').length) r.descricao = prev.descricao;
      // PRAÇA VENCIDA NA ENTRADA (26/10, #357). Toda linha vai com `ativo: true`: o LJUD ainda lista lote de leilão
      // de 09/10 e ele NASCIA ativo em 22/10 (fora da janela de apuração de 10 dias — nunca seria apurado), e o
      // que a limpeza já tinha desligado voltava a cada rodada (invariante resultado_leilao_atrasado). Praça há
      // 2+ dias: lote NOVO nasce inativo e lote já desligado não ressuscita. Lote ATIVO segue como está — a retenção
      // de 15 dias da proposta (sem_lance) é decisão da limpeza (desativar_leiloes_encerrados), não do coletor.
      if (vencidaHa2Dias(r.data_leilao) && (!prev || prev.ativo === false)) { r.ativo = false; encerradosNaEntrada++; }
      // GALERIA NÃO ENCOLHE (29/09): lote não relido hoje chega só com a capa — não apaga a
      // galeria que a leitura do detalhe provou numa rodada anterior. Ver lib/galeria-veiculo.mjs.
      if (Array.isArray(r.fotos)) r.fotos = fotosPreservadas(r.fotos, prev?.fotos);
      // Só preserva o que foi LIDO no lote (sinal textual/regra da fonte). Herança de leilão
      // ('leilão de pátio: …') é recalculada na rodada — preservá-la a congelaria.
      if (patioPreservado(r, prev)) {
        r.status_patio = 'confirmado'; r.status_patio_motivo = prev.status_patio_motivo; mantidos++;
      }
    }
    if (mantidos) console.log(`    ${nome}: ${mantidos} mantido(s) como 'confirmado' de rodadas anteriores (não relidos hoje)`);
    if (encerradosNaEntrada) console.log(`    ${nome}: ${encerradosNaEntrada} com praça vencida há 2+ dias gravado(s) INATIVO(s) (novo ou já desligado — não ressuscita)`);
  }
  let salvos = 0;
  // LOTE DE 50 + METADES NO TIMEOUT (06/11). Com 200 linhas o upsert passava dos 8 s do banco (17 gatilhos por linha,
  // `trg_veiculo_local` consulta área urbana): "statement timeout" deixou de fora 400 da SODRE (827 de 1.227), 200 da
  // SUPORTE e, pela mesma assinatura, 600 da SUPERBID. Bloco que estoura é refeito em metades até 10 linhas.
  const gravar = async (bloco) => {
    const { error } = await supabase.from('veiculos_leilao').upsert(bloco, { onConflict: 'fonte,fonte_id' });
    if (!error) return bloco.length;
    if (/statement timeout/i.test(String(error.message)) && bloco.length > 10) {
      const meio = Math.ceil(bloco.length / 2);
      return (await gravar(bloco.slice(0, meio))) + (await gravar(bloco.slice(meio)));
    }
    console.log(`  ⚠️ veiculos_leilao upsert falhou (${bloco.length} linhas): ${String(error.message).slice(0, 150)}`);
    return 0;
  };
  // UPSERT POR FORMATO DE LINHA (30/11, #290 — mesmo conserto do motor em 13/10). Em lote, o supabase-js manda a
  // UNIÃO das chaves e completa com NULL a que falta: linha sem `anexos` apagava o anexo lido numa rodada anterior.
  // Veículos SUPERBID com anexo caíram de ~15% para 0 nos criados desde 23/11. Agrupar pelas chaves faz cada linha
  // mandar só o que trouxe.
  const formatos = new Map();
  for (const r of aptos) { const k = Object.keys(r).sort().join(','); if (!formatos.has(k)) formatos.set(k, []); formatos.get(k).push(r); }
  for (const grupo of formatos.values()) {
    for (let i = 0; i < grupo.length; i += 50) salvos += await gravar(grupo.slice(i, i + 50));
  }
  console.log(`    ${nome}: ${salvos} salvos em veiculos_leilao`);
  await saudeVeiculos(fonteV, Object.assign(aptos, { coletaParcial: registros.coletaParcial }), { gravados: salvos });
  if (registros.coletaParcial) console.log(`  🛑 ${nome}: coleta parcial (${String(registros.coletaParcial).slice(0, 160)}) — sumidos não desligados`);
  else await desligarVeiculosSemDataSumidos(fonteV, aptos, salvos, nome);
  return salvos;
}

// VEÍCULO SEM DATA QUE SUMIU DA FONTE (05/10, #98). A limpeza por data (retencaoVeiculosVencidos e
// desativar_leiloes_encerrados) exige `data_leilao` — e LJUD/SUPORTE/ZUK/WEBLEILOES/CRLEILOES não
// tinham data nenhuma: 2.262 veículos que nunca saíam da vitrine, nem depois de o site os tirar do
// ar (LJUD: só 840 de 1.887 vistos nos últimos 3 dias). Aqui só os SEM data — os com data seguem a
// regra por data. Mesmas travas do sweep de imóveis: gravou tudo, > 50 lotes e ≥ metade do que
// estava ativo (coleta parcial não aposenta ninguém).
async function desligarVeiculosSemDataSumidos(fonte, aptos, salvos, nome) {
  if (!fonte || salvos !== aptos.length || salvos <= 50) return;
  try {
    const { count: ativos, error: e1 } = await supabase.from('veiculos_leilao').select('id', { count: 'exact', head: true }).eq('fonte', fonte).eq('ativo', true);
    if (e1 || !Number.isFinite(ativos)) { console.log(`  ⚠️ ${nome}: não contei o acervo ativo — sumidos não desligados`); return; }
    if (salvos < ativos * 0.5) { console.log(`  🛑 ${nome}: gravou ${salvos} de ${ativos} ativos (< 50%) — sumidos não desligados`); return; }
    const corte = aptos.map((r) => r.atualizado_em).filter(Boolean).sort()[0];
    if (!corte) return;
    const { count, error } = await supabase.from('veiculos_leilao')
      .update({ ativo: false }, { count: 'exact' })
      .eq('fonte', fonte).eq('ativo', true).is('data_leilao', null).lt('atualizado_em', corte);
    if (error) console.log(`  ⚠️ ${nome}: desligar sumidos falhou: ${String(error.message).slice(0, 120)}`);
    else if (count) console.log(`  🔻 ${nome}: ${count} veículo(s) sem data que saíram do site desligados`);
  } catch (e) { console.log(`  ⚠️ ${nome}: desligar sumidos falhou: ${String(e.message).slice(0, 120)}`); }
}

// ─── FRAZÃO LEILÕES ───────────────────────────────────────────────────────────
// ASP.NET MVC server-rendered. Organiza por LEILÃO (/leilao/{id}/{slug}); cada
// leilão de imóveis lista os lotes. Card: a.visualizar_lote[data-lote-id]
// [data-tipo][data-addr] + img (cdn) + .lot-info (.lot-title-cap b[title="...,
// Cidade, UF"], .price-line "R$ x", .inf-leilao-calendar "Leilão: DD/MM/AAAA").
// (/imoveis dá 404 — não existe controller; os lotes vêm pelos leilões.)
// Extrai área (m²) e ocupação do TEXTO (título/descrição) que já coletamos — sem
// requisição extra. Ocupação só casa desocupad/ocupad (NÃO "livre", que costuma
// ser "livre de débitos", não posse). Confirmado nos dados: Superbid/Sold/Sodré
// trazem área na descrição; Superbid/Zuk trazem ocupação.
function extrairDaDescricao(txt) {
  const t = String(txt || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const out = {};
  // Prefere a área PRIVATIVA/ÚTIL nomeada: a Sodré descreve "privativa de 244,99 m²,
  // comum 217,43 m², total 462,42 m²" e o 1º m² genérico podia pegar a comum/terreno
  // (recon 30/07: a API zerou lot_useful_area e a descrição virou a fonte da área).
  const ap = t.match(/(?:privativa|útil|util)\s*(?:de\s*)?[:\s]*([\d][\d.]*(?:,\d+)?)\s*m(?:²|2)(?![a-z0-9])/i);
  const am = ap || t.match(/([\d][\d.]*(?:,\d+)?)\s*m(?:²|2)(?![a-z0-9])/i);
  // Rural "187ha0.323m²" (= 187 hectares + 323 m², 28/09, SUPERBID fazenda em MS): o regex acima
  // lia "0.323m²" e gravava 323 m² para 1.870.323 m² (invariante area_truncada_no_milhar).
  const ha = !ap && t.match(/(\d{1,3}(?:\.\d{3})*|\d+)\s*ha\s*(\d[\d.]*(?:,\d+)?)\s*m(?:²|2)(?![a-z0-9])/i);
  if (ha) { const n = Number(ha[1].replace(/\./g, '')) * 10000 + parseFloat(ha[2].replace(/\./g, '').replace(',', '.')); if (n > 0 && n < 1e9) out.area_m2 = n; }
  // 28/10 (#375): `numeroArea`, não "apaga todo ponto" — "195.66 m2" (SUPERBID, decimal com ponto) virava 19.566 m².
  // A linha do hectare acima segue apagando o ponto de propósito: em "187ha0.323m²" o 0.323 É 323 m².
  else if (am) { const n = numeroArea(am[1]); if (n > 0 && n < 1e7) out.area_m2 = n; }
  const om = t.match(/\b(desocupad[ao]|ocupad[ao])\b/i);
  if (om) out.ocupacao = /desocupad/i.test(om[1]) ? 'Desocupado' : 'Ocupado';
  return out;
}

const UF_SIGLAS = new Set(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']);
const NOME_UF = { 'acre':'AC','alagoas':'AL','amapa':'AP','amazonas':'AM','bahia':'BA','ceara':'CE','distrito federal':'DF','espirito santo':'ES','goias':'GO','maranhao':'MA','mato grosso do sul':'MS','mato grosso':'MT','minas gerais':'MG','para':'PA','paraiba':'PB','parana':'PR','pernambuco':'PE','piaui':'PI','rio de janeiro':'RJ','rio grande do norte':'RN','rio grande do sul':'RS','rondonia':'RO','roraima':'RR','santa catarina':'SC','sao paulo':'SP','sergipe':'SE','tocantins':'TO' };
// Extrai a UF do texto (título/endereço). Pega a sigla mais ao FIM (o estado
// costuma vir no fim do endereço); se não houver sigla, tenta o nome por extenso.
function extrairUFTexto(...textos) {
  const t = textos.filter(Boolean).join(' ');
  if (!t) return '';
  const siglas = [...t.matchAll(/[-,\/\s]([A-Za-z]{2})\b/g)].map(m => m[1].toUpperCase()).filter(s => UF_SIGLAS.has(s));
  if (siglas.length) return siglas[siglas.length - 1];
  const norm = t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  for (const [nome, uf] of Object.entries(NOME_UF)) if (new RegExp(`\\b${nome}\\b`).test(norm)) return uf;
  return '';
}
// Cidade = trecho imediatamente antes da UF no endereço (heurístico).
function extrairCidadeTexto(texto, uf) {
  if (!texto || !uf) return '';
  const segs = texto.split(/[,\-\/]/).map(s => s.trim()).filter(Boolean);
  for (let i = segs.length - 1; i >= 0; i--) {
    if (segs[i].toUpperCase() === uf) return segs[i - 1] || '';
    const m = segs[i].match(/^(.*?)[\s\/-]([A-Za-z]{2})$/);
    if (m && m[2].toUpperCase() === uf) return m[1].trim();
  }
  return '';
}

// Lê a PÁGINA DE DETALHE de um lote do Frazão (mesma origem, HTML server-rendered)
// e extrai área, ocupação, matrícula e avaliação. O site não tem API; buscamos o
// HTML do lote e casamos os rótulos (cobertura ~100% confirmada no garimpo).
async function detalheFrazao(page, url) {
  try {
    return await page.evaluate(async (u) => {
      const r = await fetch(u, { credentials: 'same-origin' });
      if (!r.ok) return { erro: `HTTP ${r.status}` };
      const html = await r.text();
      const t = (new DOMParser().parseFromString(html, 'text/html').body?.innerText || '').replace(/\s+/g, ' ');
      const g = (re) => { const m = t.match(re); return m ? (m[1] || m[0]).trim() : null; };
      const iPainel = html.search(/class="label-destaque"[^>]*>\s*Informa(?:ç|&#231;|&ccedil;)(?:õ|&#245;|&otilde;)es sobre o Lote/i);
      return {
        painel: iPainel >= 0 ? html.slice(Math.max(0, iPainel - 40), iPainel + 40000) : '', // 23/12: texto do lote (descricaoDoPainel)
        areaTxt: g(/[áa]rea[^:]*:?\s*([\d.,]+)\s*m²/i) || g(/([\d.,]+)\s*m²/i),
        ocupacao: g(/\b(DESOCUPAD[AO]|OCUPAD[AO])\b/i),
        matriculaTxt: g(/matr[íi]cula[:\s]*n?[º°]?\s*([\d.\/-]{3,})/i),
        avaliacaoTxt: g(/avalia[çc][ãa]o[^R]{0,25}R\$\s*([\d.,]+)/i),
      };
    }, url);
  } catch (e) { return { erro: String(e?.message || e).slice(0, 80) }; }
}

async function scraperFrazao(browser) {
  console.log('  Frazão Leilões — coletando leilões de imóveis...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  // 13/12 (#534): toda rodada desde 09/12 saía "listagem incompleta" — o site devolve 429 a partir do 4º-5º leilão
  // e nem 200 s de espera liberam (log de 12/12: 11 de 15 leilões vazios). Cada página puxava 23 arquivos do
  // próprio host (15 imagens, 3 CSS, 5 JS) + as do CDN. Os cards chegam por ajax (precisa de JS/XHR); imagem, CSS e
  // fonte não servem para nada aqui (a foto do card é lida do atributo `src`, sem baixar).
  let bloqueados = 0;
  try {
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const t = req.resourceType();
      if (t === 'image' || t === 'media' || t === 'font' || t === 'stylesheet') { bloqueados++; req.abort(); }
      else req.continue();
    });
  } catch (e) { console.log(`    Frazão: sem interceptação (${String(e?.message || e).slice(0, 60)}) — segue baixando tudo`); }
  const imoveisMap = new Map();

  const parseCards = () => page.evaluate(() => {
    const out = [];
    document.querySelectorAll('a.visualizar_lote[data-lote-id]').forEach(a => {
      const id = a.getAttribute('data-lote-id');
      if (!id) return;
      let card = a;
      for (let i = 0; i < 4 && card && !(card.querySelector && card.querySelector('.lot-info')); i++) card = card.parentElement;
      card = card || a.parentElement;
      const b = card.querySelector('.lot-title-cap b, .lot-title-cap');
      const titulo = ((b && (b.getAttribute('title') || b.textContent)) || '').replace(/\s+/g, ' ').trim();
      const priceLine = (card.querySelector('.price-line') || {}).textContent || '';
      const cal = (card.querySelector('.inf-leilao-calendar') || {}).textContent || '';
      out.push({
        id,
        tipo: a.getAttribute('data-tipo') || '',
        addr: a.getAttribute('data-addr') || '',
        titulo, priceLine, cal,
        href: (a.getAttribute('href') || '').split('?')[0],
        img: (a.querySelector('img') || {}).getAttribute ? a.querySelector('img').getAttribute('src') : '',
      });
    });
    return out;
  });

  try {
    await page.goto('https://www.frazaoleiloes.com.br/', { waitUntil: 'networkidle2', timeout: 45000 });
    // TODOS os leilões, e o filtro por LOTE (22/10, #276). O filtro era `/imove/` no slug do evento: 7 eventos
    // de imóvel ficavam de fora porque o slug diz "apartamento", "casas", "predio-comercial", "escritorio"…
    // O que não é imóvel (ex.: 3752, capinhas de celular) sai pelo tipo/título de cada card, abaixo.
    const auctions = await page.evaluate(() => {
      const set = new Set();
      document.querySelectorAll('a[href^="/leilao/"]').forEach(a => {
        const h = (a.getAttribute('href') || '').split('?')[0];
        if (/\/leilao\/\d+\//.test(h)) set.add(h);
      });
      return [...set];
    });
    console.log(`    Frazão: ${auctions.length} leilões na home`);

    // A home já traz lotes; visita cada leilão para pegar todos (cap de segurança).
    // Os cards do leilão chegam por ajax (/Sale/LotIndex → /Sale/SearchLotResult), DEPOIS do networkidle:
    // sem esperar o seletor, o evento 3733 (16 lotes) era lido vazio. `?pagina=N` pagina a lista.
    // ENCERRAMENTO DO EVENTO (22/10, #276): a data do card ("Leilão: 14/10 às 11h00") é a ABERTURA dos lances;
    // o lote segue "Liberado para Lance" até o encerramento do evento ("Encerramento para Habilitação:
    // 09/11/2026"). Gravar a abertura como data do leilão fazia a limpeza por data desligar lote à venda —
    // 105 de 141 coletados em 22/10.
    const encerramentoDe = new Map(); // lote id → 'AAAA-MM-DD' do encerramento do evento
    // DIAGNÓSTICO (05/12, #534): 98 de 124 lotes do leilão 3792 (Itaú) saíram como sumiu_da_fonte com o lote
    // "Liberado para Lance" no site. Registra por leilão quantos cards vieram e, no mapeamento, por que caíram.
    const leilaoDe = new Map(); // lote id → id do leilão
    const leiloesIncompletos = []; // leilão que veio vazio ou abaixo do total → trava a limpeza (coletaParcial)
    let n429Frazao = 0;
    const lidoPorLeilao = new Map(); // id do leilão → { total, vistos, unicos }
    // Rodízio (13/12, #534): se o 429 ainda vier, os leilões do FIM da lista nunca eram lidos (sempre os mesmos 11).
    // A ordem gira a cada 6 h: cada rodada começa num ponto diferente e, em ~1 dia, todos passam pela frente.
    const giro = auctions.length ? Math.floor(Date.now() / (6 * 3600e3)) % auctions.length : 0;
    const urls = ['/', ...auctions.slice(giro), ...auctions.slice(0, giro)].slice(0, 60);
    if (giro) console.log(`    Frazão: rodízio — começa pelo ${giro + 1}º leilão (${auctions[giro].split('/')[2]})`);
    for (const u of urls) {
      try {
        let total = null, vistos = 0;
        for (let pag = 1; pag <= 10; pag++) {
          if (u !== '/' || pag > 1) {
            // 429 (05/12, #534): o site limita requisições; depois do 1º leilão grande TODOS os demais vinham
            // vazios e a rodada saía "ok (211)" — a limpeza desligava os lotes dos leilões não lidos.
            const alvoUrl = `https://www.frazaoleiloes.com.br${u}${pag > 1 ? `?pagina=${pag}` : ''}`;
            for (let tent = 0; tent < 4; tent++) {
              const resp = await page.goto(alvoUrl, { waitUntil: 'networkidle2', timeout: 45000 });
              if (resp?.status() !== 429) break;
              n429Frazao++;
              const espera = 20000 * (tent + 1);
              console.log(`    Frazão ${u.split('/')[2] || u}: HTTP 429 — aguardando ${espera / 1000}s (tentativa ${tent + 1})`);
              await new Promise(r => setTimeout(r, espera));
            }
          }
          if (u !== '/') await page.waitForSelector('a.visualizar_lote[data-lote-id]', { timeout: 15000 }).catch(() => {});
          const ev = u === '/' ? {} : await page.evaluate(() => {
            const t = document.body.innerText.replace(/\s+/g, ' ');
            const m = t.match(/Encerramento\s+para\s+Habilita[çc][ãa]o:\s*(\d{2})\/(\d{2})\/(\d{4})/i);
            return { fim: m ? `${m[3]}-${m[2]}-${m[1]}` : null, total: Number(document.querySelector('#total_leilao_lotes')?.value) || null };
          });
          if (total == null) total = ev.total;
          const cards = await parseCards();
          let novos = 0;
          for (const c of cards) {
            if (!c.id) continue;
            if (ev.fim && !encerramentoDe.has(c.id)) encerramentoDe.set(c.id, ev.fim);
            if (u !== '/' && !leilaoDe.has(c.id)) leilaoDe.set(c.id, u.split('/')[2]);
            if (!imoveisMap.has(c.id)) { imoveisMap.set(c.id, c); novos++; }
          }
          vistos += cards.length;
          if (u === '/' || !novos || !total || vistos >= total) break;
        }
        if (total && vistos < total) console.log(`    Frazão ${u.split('/')[2]}: ${vistos} de ${total} lotes lidos`);
        if (u !== '/') lidoPorLeilao.set(u.split('/')[2], { total, vistos });
        if (u !== '/' && (!vistos || (total && vistos < total))) leiloesIncompletos.push(`${u.split('/')[2]}:${vistos}/${total ?? '?'}`);
        await new Promise(r => setTimeout(r, 2500));
      } catch (e) {
        console.log(`    Frazão ${u}: falhou (${String(e?.message || e).slice(0, 80)}) — pulado`);
        if (u !== '/') leiloesIncompletos.push(`${u.split('/')[2]}:erro`);
      }
    }

    const caiu = new Map(); // id do leilão → { sem_preco, nao_imovel, ex }
    const anotarQueda = (c, motivo) => {
      const k = leilaoDe.get(c.id) || 'home';
      const q = caiu.get(k) || { sem_preco: 0, nao_imovel: 0, ex: '' };
      q[motivo]++; if (!q.ex) q.ex = `${c.id} "${(c.titulo || '').slice(0, 50)}" preço="${(c.priceLine || '').replace(/\s+/g, ' ').trim().slice(0, 60)}"`;
      caiu.set(k, q);
    };
    const imoveis = [...imoveisMap.values()].map(c => {
      const valMin = parseBRL(c.priceLine);
      if (!valMin) { anotarQueda(c, 'sem_preco'); return null; }
      if (!c.tipo && !LT_IMOVEL.test(`${c.titulo} ${c.href}`)) { anotarQueda(c, 'nao_imovel'); return null; } // lote que não é imóvel (evento misto)
      // título "Tipo na Bairro, Cidade, UF" → UF/cidade nos 2 últimos campos;
      // fallback no endereço (data-addr) e no nome do estado por extenso — antes
      // só ~25% traziam UF (título sem a sigla), reprovando a qualidade.
      const parts = c.titulo.split(',').map(s => s.trim()).filter(Boolean);
      const ufTitulo = parts.length && /^[A-Za-z]{2}$/.test(parts[parts.length - 1]) && UF_SIGLAS.has(parts[parts.length - 1].toUpperCase()) ? parts[parts.length - 1].toUpperCase() : '';
      // O slug da URL do lote termina em "...-cidade-uf" (ex.: ...-sao-paulo-sp),
      // fonte mais confiável de UF que o título — confirmado no garimpo do site.
      const hrefTxt = (c.href || '').replace(/[-\/]+/g, ' ');
      const uf = ufTitulo || extrairUFTexto(c.addr, c.titulo, hrefTxt);
      let cidade = ufTitulo && parts.length >= 2 ? parts[parts.length - 2] : '';
      if (!cidade) cidade = extrairCidadeTexto(c.addr, uf) || extrairCidadeTexto(c.titulo, uf);
      const dm = c.cal.match(/(\d{2})\/(\d{2})\/(\d{4})/);
      const abertura = dm ? `${dm[3]}-${dm[2]}-${dm[1]}` : null;
      const fimEvento = encerramentoDe.get(c.id) || null;
      const dia = fimEvento && (!abertura || fimEvento > abertura) ? fimEvento : abertura;
      const data_leilao = dia ? `${dia}T00:00:00-03:00` : null;
      const href = c.href.startsWith('http') ? c.href : `https://www.frazaoleiloes.com.br${c.href}`;
      return {
        fonte: 'FRAZAO',
        fonte_id: `frazao_${c.id}`,
        titulo: (c.titulo || `Imóvel Frazão ${c.id}`).slice(0, 180),
        tipo: normalizarTipo(c.tipo || c.titulo),
        modalidade: (/judicial/i.test(c.titulo) && !/extra/i.test(c.titulo || '')) ? 'judicial' : 'extrajudicial',
        estado: uf,
        cidade: toTitleCase(cidade),
        bairro: '',
        endereco: c.addr || '',
        valor_avaliacao: 0,
        valor_minimo: valMin,
        area_m2: 0,
        descricao: [c.titulo, c.addr].filter(Boolean).join(' · ').slice(0, 500),
        link_edital: href,
        link_foto: c.img || null,
        leiloeiro: 'Frazão Leilões',
        data_leilao,
        forma_pagamento: 'a_vista',
      };
    }).filter(Boolean);
    // Leilão sem lote nenhum no site também cai aqui (vistos 0, total nulo) — custo: a limpeza da Frazão
    // espera a próxima rodada completa. O inverso (desligar lote à venda) é o que o cliente vê.
    if (leiloesIncompletos.length) {
      imoveis.coletaParcial = `FRAZAO: listagem incompleta — ${leiloesIncompletos.length} de ${lidoPorLeilao.size} leilões vazios ou abaixo do total (${n429Frazao}× 429): ${leiloesIncompletos.slice(0, 12).join(', ')}`;
      console.log(`    ⚠️ ${imoveis.coletaParcial}`);
    }
    console.log(`    Frazão: ${imoveis.length} imóveis mapeados · ${bloqueados} imagem/css/fonte não baixados`);
    for (const [k, l] of lidoPorLeilao) {
      const unicos = [...leilaoDe.values()].filter(v => v === k).length;
      const q = caiu.get(k);
      console.log(`    Frazão leilão ${k}: total ${l.total ?? '?'} · cards ${l.vistos} · únicos ${unicos}${q ? ` · caíram: sem preço ${q.sem_preco}, não imóvel ${q.nao_imovel} (ex.: ${q.ex})` : ''}`);
    }

    // Enriquece cada lote pela PÁGINA DE DETALHE: área real, ocupação e matrícula
    // (o CSV/listagem não traz). Cap de segurança + gentileza entre requisições.
    const brl2num = (s) => { const n = parseFloat(String(s || '').replace(/\./g, '').replace(',', '.')); return isNaN(n) ? 0 : n; };
    let enr = 0, errDet = 0, comDescr = 0;
    // 23/12: o 429 chega por volta do 27º detalhe e a lista vinha sempre na mesma ordem — só os primeiros eram lidos. Começa
    // 25 lotes adiante a cada dia; o que já foi lido volta pelo merge do enriquecerDocumentosLote.
    const iniDet = imoveis.length ? (Math.floor(Date.now() / 86_400_000) * 25) % imoveis.length : 0;
    for (const im of [...imoveis.slice(iniDet), ...imoveis.slice(0, iniDet)].slice(0, 400)) {
      const d = await detalheFrazao(page, im.link_edital);
      if (d?.erro) {
        if (!errDet) console.log(`    Frazão detalhe falhou (${im.fonte_id}): ${d.erro}`);
        errDet++;
        // 429 no detalhe: insistir só prolonga o bloqueio (e a próxima listagem herda). O detalhe é
        // enriquecimento — para aqui; os lotes seguem gravados com o que a listagem trouxe.
        if (/429/.test(d.erro)) { console.log(`    Frazão: detalhe interrompido no 1º 429 (${enr} enriquecidos antes)`); break; }
        continue;
      }
      if (d) {
        const area = numeroArea(d.areaTxt);
        if (area > 0) im.area_m2 = area;
        if (d.matriculaTxt) { const mm = d.matriculaTxt.replace(/\D/g, ''); if (mm) im.numero_matricula = mm; }
        if (d.ocupacao) im.ocupacao = /desocupad/i.test(d.ocupacao) ? 'Desocupado' : 'Ocupado';
        const av = brl2num(d.avaliacaoTxt);
        if (av > 0) im.valor_avaliacao = av;
        const desc = descricaoDoPainel('FRAZAO', d.painel);
        if (desc) { im.descricao = desc; comDescr++; }
        enr++;
      }
      await new Promise(r => setTimeout(r, 1200));
    }
    console.log(`    Frazão: ${enr}/${imoveis.length} enriquecidos (área/ocupação/matrícula) · descrição do lote em ${comDescr}${errDet ? ` · ${errDet} detalhe(s) falharam` : ''}`);
    return imoveis;
  } catch (err) {
    console.log(`  Erro Frazão: ${err.message.slice(0, 100)}`);
    return [];
  } finally {
    await page.close();
  }
}

// ─── LEILÕES JUDICIAIS (portal nacional) ──────────────────────────────────────
// leiloesjudiciais.com.br é um PORTAL que agrega centenas de leiloeiros oficiais
// (cada lote traz nm_leiloeiro/nm_url_leiloeiro da origem). API pública Nuxt:
//   GET api.leiloesjudiciais.com.br/core/api/get-bens-por-estados?tipo=3&pg=N...
// Dá 405 em navegação direta e CORS no navegador; por isso usamos fetch do NODE
// (sem CORS) com Origin/Referer do site → 200. tipo=3 = Imóveis. Servidor força
// 12 itens/página → iteramos as páginas. Campos: lote_id, nm_titulo_lote, vl_lanceminimo,
// nm_cidade/nm_estado, nm_subcategoria, fotos[].nm_path_completo (196x146 →
// troca p/ 640x480), nm_url_leiloeiro (site de origem = edital/matrícula/anexos).
// DESCRIÇÃO REAL do lote LJUD (07/10, print do dono: casa Alphaville 12 com "Casa 247,88m² - Terreno
// 445,66m² — Daniel Oliveira Júnior" na ficha e o texto inteiro da matrícula no site). O coletor
// gravava `título — leiloeiro` em 1.021 de 1.076 ativos. O Vlance (MESMO backend, mesma API
// `core/api/get-lotes`) já lê `nm_descricao` desde 20/09 (HTML rich-text) — a correção nunca foi
// portada para cá. Aditivo: sem o campo no payload, cai no resumo de antes.
function descricaoRealLJUD(it, titulo) {
  const bruto = it?.nm_descricao || it?.nm_descricao_lote || it?.ds_descricao || '';
  const txt = String(bruto).replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  const resumo = [titulo, it?.nm_leiloeiro].filter(Boolean).join(' — ').slice(0, 500);
  return txt.replace(titulo || '', '').trim().length >= 40 ? txt.slice(0, 8000) : resumo;
}
async function scraperLeiloesJudiciais(browser) {
  console.log('  Leilões Judiciais — portal nacional (cookie via navegador + Node fetch)...');
  const bensMap = new Map();
  const API = 'https://api.leiloesjudiciais.com.br/core/api/get-bens-por-estados';
  const qs = 'tipo=3&categoria=0&estado=&cidade=0&valor_min=0&valor_max=0&palavra_chave=&leilao_id=0&lote_id=0&ordenacao=null';
  // A API só devolve dados com o COOKIE de sessão — que o site seta via JS (o
  // fetch de Node não recebe). Solução: um NAVEGADOR real carrega a home (o JS
  // roda e seta o cookie), extraímos os cookies e paginamos com Node fetch (que
  // não tem CORS). Junta o melhor dos dois mundos.
  let cookie = '';
  const page = await browser.newPage();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
    await page.goto('https://www.leiloesjudiciais.com.br/', { waitUntil: 'networkidle2', timeout: 45000 });
    await new Promise(r => setTimeout(r, 2500));
    const cookies = await page.cookies();
    cookie = cookies.map(c => `${c.name}=${c.value}`).join('; ');
  } catch (e) { console.log(`    LJUD: home falhou: ${String(e.message).slice(0, 60)}`); }
  finally { try { await page.close(); } catch {} }
  console.log(`    LJUD: cookie ${cookie ? `obtido (${cookie.length} chars)` : 'NÃO obtido'}`);
  const headers = {
    'User-Agent': USER_AGENT,
    'Accept-Language': 'pt-BR,pt;q=0.9',
    Accept: '*/*',
    Origin: 'https://www.leiloesjudiciais.com.br',
    Referer: 'https://www.leiloesjudiciais.com.br/',
    ...(cookie ? { Cookie: cookie } : {}),
  };

  try {
    let totalPages = 100; // ajustado na 1ª resposta (servidor força 12/página)
    let vistos200 = 0;
    for (let pg = 1; pg <= totalPages; pg++) {
      let j = null, status = 0;
      try {
        const r = await fetch(`${API}?pg=${pg}&qtd_por_pagina=12&${qs}`, { headers });
        status = r.status;
        if (r.ok) { vistos200++; j = await r.json(); }
      } catch (e) { if (pg === 1) { console.log(`    LJUD: fetch falhou: ${String(e.message).slice(0, 80)}`); break; } }
      const items = j?.items || [];
      if (pg === 1) {
        console.log(`    LJUD diag p1: status=${status} cookie=${cookie ? 'sim' : 'não'} totalItems=${j?.totalItems ?? '?'} items=${items.length}`);
        if (!items.length) break;
        totalPages = Math.min(150, Number(j.totalPages) || 100);
        console.log(`    LJUD: ${j.totalItems} imóveis em ${totalPages} páginas`);
      }
      if (!items.length) break;
      for (const it of items) {
        const id = String(it.lote_id || it.imovel_id || '');
        if (id && !bensMap.has(id)) bensMap.set(id, it);
      }
      await new Promise(r => setTimeout(r, 150));
    }
    console.log(`    LJUD: ${bensMap.size} bens colhidos (${vistos200} páginas 200)`);
    // #275 (22/10): só statuslote_id=1 ("Aberto para Lance") entra. O site soma ~1.352 e a rodada ~1.259 —
    // este log mostra quantos dos que ficam de fora são "em breve" (que talvez devessem entrar) e quantos
    // estão encerrados/suspensos, antes de mexer na regra.
    {
      const porStatus = new Map();
      for (const it of bensMap.values()) {
        const k = `${it.statuslote_id ?? '?'}${it.nm_statuslote || it.statuslote ? ` ${it.nm_statuslote || it.statuslote}` : ''}`;
        porStatus.set(k, (porStatus.get(k) || 0) + 1);
      }
      console.log(`    LJUD por status: ${[...porStatus].sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k}: ${n}`).join(' · ')}`);
    }

    const imoveis = [...bensMap.values()].map(it => {
      if (Number(it.statuslote_id) !== 1) return null; // só "Aberto para Lance"
      const titulo = String(it.nm_titulo_lote || it.nm_titulo_leilao || '').replace(/\s+/g, ' ').trim();
      const cidade = String(it.nm_cidade || '').trim();
      // descarta lotes de teste/simulação do portal
      if (/simula|teste/i.test(titulo) || /teste/i.test(cidade)) return null;
      const valMin = parseFloat(it.vl_lanceminimo || it.vl_ordenacao || 0) || 0;
      if (!valMin) return null;
      const uf = String(it.nm_estado || '').toUpperCase().slice(0, 2);
      const areaM = (titulo.match(/([\d.,]+)\s*m²/) || [])[1];
      const area = areaM ? numeroArea(areaM) : 0;
      const leiloeiroTit = String(it.nm_titulo_leilao || '');
      const foto = (it.fotos && it.fotos[0] && it.fotos[0].nm_path_completo)
        ? it.fotos[0].nm_path_completo.replace('/196x146/', '/640x480/')
        : null;
      const urlLeiloeiro = String(it.nm_url_leiloeiro || '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
      return {
        fonte: 'LJUD',
        fonte_id: `ljud_${it.lote_id}`,
        titulo: (titulo || `Imóvel ${it.lote_id}`).slice(0, 180),
        tipo: normalizarTipo(it.nm_subcategoria || titulo),
        modalidade: /extrajudicial/i.test(leiloeiroTit) ? 'extrajudicial' : 'judicial',
        estado: uf,
        cidade: toTitleCase(cidade),
        bairro: '',
        endereco: '',
        valor_avaliacao: 0,
        valor_minimo: valMin,
        area_m2: area,
        descricao: descricaoRealLJUD(it, titulo),
        link_edital: urlLeiloeiro ? `https://${urlLeiloeiro}` : 'https://www.leiloesjudiciais.com.br',
        link_foto: foto,
        leiloeiro: String(it.nm_leiloeiro || 'Leilões Judiciais').slice(0, 120),
        data_leilao: null,
        forma_pagamento: 'a_vista',
      };
    }).filter(Boolean);
    console.log(`    LJUD: ${imoveis.length} imóveis mapeados`);
    return imoveis;
  } catch (err) {
    console.log(`  Erro Leilões Judiciais: ${err.message.slice(0, 100)}`);
    return [];
  }
}

// ─── LJUD via NAVEGADOR REAL (page.evaluate) — sem Bright Data ─────────────────
// A tentativa anterior (Node fetch + cookie) recebia 200 vazio: a API detecta o
// FINGERPRINT TLS do Node. A correção é fazer o fetch DENTRO da página (page.evaluate)
// → TLS de Chrome real → a API pública responde (confirmado: sem token). Usamos o
// endpoint get-lotes, que traz dt_fechamento (a DATA da praça). Isto vira a estratégia
// PRIMÁRIA (grátis); o Bright Data (api/scraper-leiloeiros.js) fica de BACKUP.
function parseDataLJUD(s) {
  if (!s || typeof s !== 'string') return null;
  const iso = s.trim().replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  const ano = d.getUTCFullYear();
  if (ano < 2020 || ano > 2035) return null;
  return iso;
}
// Normaliza nm_url_leiloeiro (o portal AGREGA centenas de leiloeiros oficiais) para uma
// URL https do SITE DE ORIGEM; devolve null quando não parece um domínio real (não vira
// destino do botão). É o alvo honesto do "Acessar leiloeiro".
function siteLeiloeiroLJUD(raw) {
  const s = String(raw || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!s || /\s/.test(s) || !/\.[a-z]{2,}/i.test(s)) return null;
  return `https://${s}`;
}
function mapLoteLJUD_pp(it) {
  const titulo = String(it.nm_titulo_lote || it.nm_titulo_leilao || '').replace(/\s+/g, ' ').trim();
  const cidade = String(it.nm_cidade || '').trim();
  // OS NOMES DOS CAMPOS MENTEM NO `get-lotes` (07/10, caso do dono: casa de Santana de Parnaíba com
  // "lance" de R$ 1,6 mi e avaliação 0). Conferido em 9 páginas reais contra 144 itens da API:
  //   vl_lanceminimo                → é a AVALIAÇÃO (bate com "Avaliação:" da página nos 9)
  //   vl_lanceinicial               → é o LANCE da 1ª praça ("Lance mínimo:" da página)
  //   vl_lanceinicialsegundoleilao  → lance da 2ª praça (111 de 144)
  // e não existe vl_avaliacao (0 de 144). Lendo vl_lanceminimo como lance, o acervo gravava a
  // avaliação no preço e deixava a avaliação zerada — 887 de 1.067 LJUD ativos sem avaliação.
  // No `get-bens-por-estados` (o fallback da esteira) o mesmo nome é o LANCE de verdade e não há
  // vl_lanceinicial: a presença de vl_lanceinicial é o que diz de qual endpoint o item veio.
  const num = (v) => parseFloat(v || 0) || 0;
  const doGetLotes = it.vl_lanceinicial != null;
  const valMin = doGetLotes ? (num(it.vl_lanceinicial) || num(it.vl_ordenacao)) : (num(it.vl_lanceminimo) || num(it.vl_ordenacao));
  const avalApi = num(it.vl_avaliacao) || (doGetLotes && num(it.vl_lanceminimo) >= valMin ? num(it.vl_lanceminimo) : 0);
  const lance2 = num(it.vl_lanceinicialsegundoleilao);
  const valMin2 = lance2 > 0 && lance2 < valMin ? lance2 : null;
  // GALERIA COMPLETA (17/09, achado do dono: "ainda há lotes sem fotos, precisamos de todas
  // as fotos fornecidas pelo leiloeiro"). `it.fotos` já vem como ARRAY da API — até hoje só
  // `fotos[0]` era usado (a capa). Captura todas, na mesma resolução 640x480 já aplicada à
  // capa; `link_foto` continua sendo a capa (thumbnail em listagem), `fotos` é a galeria que
  // a ficha do imóvel pode exibir.
  const fotosArr = (Array.isArray(it.fotos) ? it.fotos : [])
    .map(f => f?.nm_path_completo ? String(f.nm_path_completo).replace('/196x146/', '/640x480/') : null)
    .filter(Boolean);
  const foto = fotosArr[0] || null;
  const loteId = it.lote_id || it.id;
  // O portal é AGREGADOR: cada lote vem de um leiloeiro oficial (nm_url_leiloeiro), e a página
  // /lote/{id} do agregador responde "Leilão não encontrado" para muitos lotes. Por isso o
  // destino era o SITE do leiloeiro — que resolvia o erro e criava outro: a HOME não mostra o
  // imóvel, e um dos domínios devolve literalmente "Leiloeiro não cadastrado!".
  //
  // A URL DO LOTE TEM DOIS SEGMENTOS: /lote/{leilao_id}/{lote_id} (09/09, achado do dono).
  //
  // O RECON DE 28/08 (`scripts/recon-ljud-url.mjs`) testou quatro formas e concluiu que a página
  // do lote não existia:
  //   /lote/{lote_id}            → 2 de 3 "Leilão não encontrado"
  //   /leilao/{leilao_id}        → 3 de 3 abrem
  //   /leilao/{id}/lote/{id}     → 500 nos 3
  //   domínio do leiloeiro       → home
  // A conclusão estava errada porque a forma CERTA não estava entre as quatro: falta o
  // `leilao_id` ANTES do `lote_id`. Com isso o destino virou a página do LEILÃO — que abre, mas
  // mostra a lista inteira, não o imóvel. Foi o que o dono viu: "o botão não está caindo na
  // página do imóvel e sim na página geral do leiloeiro". 1.289 de 1.289 lotes ativos.
  //
  // A prova não precisou de recon novo: o PRÓPRIO portal emite essa forma dentro do payload de
  // anexos (`https://www.leiloesjudiciais.com.br/lote/98563/212605`), e o navegador do dono
  // estava em `/lote/98563/212684`. Duas fontes independentes, ambas com os dois segmentos.
  //
  // E o estrago era duplo: como `url_lote` apontava para a página do LEILÃO, o varredor de
  // documentos leu essa página e pendurou em CADA lote os documentos de TODOS os lotes do
  // leilão — 25 anexos num lote que tem 2 no site, incluindo matrícula de imóvel de outra
  // cidade. Um relatório documental lido em cima disso analisaria o imóvel errado.
  const siteLeiloeiro = siteLeiloeiroLJUD(it.nm_url_leiloeiro);
  const leilaoId = it.leilao_id;
  const loteUrlAgg = (leilaoId && loteId) ? `https://www.leiloesjudiciais.com.br/lote/${leilaoId}/${loteId}` : null;
  const loteUrl = loteUrlAgg || siteLeiloeiro || 'https://www.leiloesjudiciais.com.br';
  // `anexos`: documentos REAIS do lote (edital, matrícula, laudo…) com URL S3 direta.
  const anexosArr = (Array.isArray(it.anexos) ? it.anexos : [])
    .filter(a => a && a.nm_path_completo)
    .map(a => ({ nome: String(a.nm || a.nm_path || 'Documento').slice(0, 120), url: String(a.nm_path_completo) }));
  const achaDoc = (re) => anexosArr.find(a => re.test(a.nome))?.url || null;
  const matricula = achaDoc(/matr[íi]cula/i);
  const editalDoc = achaDoc(/edital|regras|leil[ãa]o/i);
  return {
    fonte: 'LJUD', fonte_id: `ljud_${loteId}`,
    titulo: (titulo || `Imóvel ${loteId}`).slice(0, 180),
    tipo: normalizarTipo(it.nm_subcategoria || it.nm_categoria || titulo),
    modalidade: /extrajudicial/i.test(it.nm_titulo_leilao || it.nm_tipo_leilao || '') ? 'extrajudicial' : 'judicial',
    estado: String(it.nm_estado || '').toUpperCase().slice(0, 2), cidade: toTitleCase(cidade),
    bairro: '', endereco: '', valor_avaliacao: avalApi, valor_minimo: valMin, valor_minimo_2: valMin2,
    area_m2: (() => { const m = (titulo.match(/([\d.,]+)\s*m²/) || [])[1]; return m ? numeroArea(m) : 0; })(),
    descricao: descricaoRealLJUD(it, titulo),
    // Documentos reais do lote (antes tudo apontava p/ a home do leiloeiro).
    // PÁGINA NÃO É EDITAL. O fallback para `loteUrl` fazia 423 lotes carregarem a página do
    // leilão no campo `link_edital` — a tela mostra "Edital" e abre uma listagem. Sem PDF de
    // edital, o campo fica vazio, que é a verdade e o que o enriquecimento procura para tentar
    // preencher depois.
    link_edital: editalDoc,
    link_matricula: matricula,
    url_lote: loteUrl,
    anexos: anexosArr.length ? anexosArr : null,
    link_foto: foto, fotos: fotosArr.length ? fotosArr : null,
    leiloeiro: String(it.nm_leiloeiro || 'Leilões Judiciais').slice(0, 120),
    data_leilao: parseDataLJUD(it.dt_fechamento), forma_pagamento: 'a_vista',
  };
}
// Coleta LJUD por um endpoint, fazendo o fetch DENTRO da página (TLS de Chrome).
async function scraperLJUD_navegador(browser, endpoint) {
  const LJUD_FOTO_MAX = Number(process.env.LJUD_FOTO_MAX || 60); // lotes/ run p/ backfill de foto
  const page = await browser.newPage();
  const bens = new Map();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
    await page.goto('https://www.leiloesjudiciais.com.br/', { waitUntil: 'networkidle2', timeout: 45000 });
    await new Promise(r => setTimeout(r, 2000));
    const base = `https://api.leiloesjudiciais.com.br/core/api/${endpoint}`;
    const commons = 'tipo=3&categoria=0&estado=0&cidade=0&valor_min=0&valor_max=0&palavra_chave=&leilao_id=0&lote_id=0&ordenacao=null';
    let totalPages = 100, vistos = 0;
    for (let pg = 1; pg <= totalPages; pg++) {
      const url = `${base}?pg=${pg}&qtd_por_pagina=48&${commons}`;
      // fetch NO CONTEXTO DA PÁGINA → usa o TLS/fingerprint do Chrome real.
      const data = await page.evaluate(async (u) => {
        try {
          const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
          if (!r.ok) return { __status: r.status };
          return await r.json();
        } catch (e) { return { __err: String((e && e.message) || e) }; }
      }, url).catch(() => null);
      const items = (data && (data.items || data.data || (Array.isArray(data) ? data : []))) || [];
      if (pg === 1) {
        console.log(`    LJUD/${endpoint} p1: status=${data?.__status ?? 200} total=${data?.totalItems ?? '?'} items=${items.length}`);
        if (!items.length) break;
        totalPages = Math.min(160, Number(data.totalPages) || 100);
      }
      if (!items.length) break;
      vistos++;
      for (const it of items) { const id = String(it.lote_id || it.imovel_id || it.id || ''); if (id && !bens.has(id)) bens.set(id, it); }
      await new Promise(r => setTimeout(r, 120));
    }
    console.log(`    LJUD/${endpoint}: ${bens.size} bens em ${vistos} páginas`);
    // RECON (LJUD_DEBUG=1): dumpa a estrutura do 1º bem p/ achar a URL do LOTE no
    // portal (hoje só guardamos nm_url_leiloeiro = home do leiloeiro, sem lote/matrícula).
    if (process.env.LJUD_DEBUG === '1') {
      const real = [...bens.values()].find(b => Number(b.statuslote_id) === 1 && !/simula|teste/i.test(String(b.nm_titulo_lote || b.nm_titulo_leilao || '')));
      const b = real || bens.values().next().value;
      if (b) {
        console.log('    LJUD DEBUG titulo:', b.nm_titulo_lote, '| lote_id', b.lote_id, '| leilao_id', b.leilao_id, '| url_leiloeiro', b.nm_url_leiloeiro);
        console.log('    LJUD DEBUG parcelas: nu_parcelas=', b.nu_parcelas, 'vl_percentualentrada=', b.vl_percentualentrada);
        console.log('    LJUD DEBUG anexos:', JSON.stringify(b.anexos).slice(0, 1400));
      }
    }
  } finally { try { await page.close(); } catch {} }
  const seen = new Set(); const imoveis = [];
  for (const it of bens.values()) {
    const ehImovel = Number(it.id_categoria) === 3 || it.imovel_id != null || /im[óo]ve/i.test(it.nm_categoria || '');
    if (!ehImovel) continue;
    if (it.statuslote_id != null && Number(it.statuslote_id) !== 1) continue;
    const t = String(it.nm_titulo_lote || it.nm_titulo_leilao || '').toLowerCase();
    if (/simula|teste/.test(t)) continue;
    const row = mapLoteLJUD_pp(it);
    if (!row.valor_minimo || seen.has(row.fonte_id)) continue;
    seen.add(row.fonte_id); imoveis.push(row);
  }
  // MEDIÇÃO da descrição real (07/10): quantos lotes vieram com o texto do leiloeiro e quais
  // chaves `*desc*` o payload traz — o sandbox não alcança a API, então a 1ª coleta é a prova.
  {
    const comTexto = imoveis.filter(i => i.descricao && !i.descricao.endsWith(i.leiloeiro || '\u0000')).length;
    const amostra = [...bens.values()][0] || {};
    console.log(`    LJUD descrição real: ${comTexto}/${imoveis.length} · chaves desc no payload: ${Object.keys(amostra).filter(k => /desc/i.test(k)).join(',') || '(nenhuma)'}`);
  }
  // BACKFILL DE FOTO (og:image) — APRENDIZADO 2026-07-18: o get-lotes devolve fotos:[]
  // p/ ~38% dos lotes (foto só na PÁGINA do lote). Visitamos os SEM foto (todos têm
  // url_lote) e lemos og:image (path S3 fotos/imoveis) — mesma tática comprovada do
  // SODRE. Bounded por run (LJUD_FOTO_MAX): ao longo dos scrapes diários cobre a cauda;
  // fonte_saude.foto_pct do LJUD confirma o ganho. Best-effort: nunca bloqueia o lote.
  const semFoto = imoveis.filter(i => !i.link_foto).slice(0, LJUD_FOTO_MAX);
  let fotoOk = 0;
  for (const im of semFoto) {
    let p2;
    // A URL do lote no agregador tem DOIS segmentos (/lote/{leilao_id}/{lote_id}, achado de
    // 09/09) e é o próprio `url_lote`. A forma antiga, só com o lote_id, abre "Leilão não
    // encontrado" na maioria dos lotes: o backfill visitava página de erro e contava 0 sem
    // dizer por quê. Sem a forma de dois segmentos, não há o que visitar.
    // Medido em 28/09 (1.209 lotes da API): dos 303 sem foto, 302 NÃO têm foto em lugar
    // nenhum — o site do leiloeiro (plataforma V-Lance, mesma API core/api/get-lotes) lê a
    // mesma base e mostra "nao-disponivel.jpg". Buscar "no site do leiloeiro" não acha nada.
    const aggUrl = /\/lote\/\d+\/\d+/.test(im.url_lote || '') ? im.url_lote : null;
    if (!aggUrl) continue;
    try {
      p2 = await browser.newPage();
      await p2.setUserAgent(USER_AGENT);
      await p2.goto(aggUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
      const og = await p2.evaluate(() => {
        const meta = document.querySelector('meta[property="og:image"]')?.getAttribute('content');
        if (meta) return meta;
        const hit = document.documentElement.innerHTML.match(/https?:\/\/[^"'\s)]*fotos\/imoveis\/[^"'\s)]+/);
        return hit ? hit[0] : null;
      });
      // Só aceita a foto REAL do imóvel (path S3 fotos/imoveis) — rejeita logo/og genérico.
      if (og && /^https?:\/\/\S+fotos\/imoveis\//.test(og)) { im.link_foto = og.replace('/196x146/', '/640x480/'); fotoOk++; }
    } catch { /* segue: foto é best-effort */ }
    finally { try { if (p2) await p2.close(); } catch {} }
    await new Promise(r => setTimeout(r, 150));
  }
  if (semFoto.length) console.log(`    LJUD: foto backfill ${fotoOk}/${semFoto.length} via og:image`);
  console.log(`    LJUD/${endpoint}: ${imoveis.length} imóveis mapeados (com data: ${imoveis.filter(i => i.data_leilao).length})`);
  return imoveis;
}

// ─── VENDASGOV — Imóveis da União (SPU / SERPRO) ──────────────────────────────
// Portal público do governo federal (imoveis.vendasgov.serpro.gov.br) sobre uma
// API REST pública:
//   GET /api/public/imoveis?size=&page=&sala={subtipo}
// ⚠️ ESTE CABEÇALHO ESTAVA DESATUALIZADO E FOI CAUSA, NÃO SÓ DOCUMENTAÇÃO (30/08).
// Ele dizia que a lista leva `sort=itens.edital.dtCertame,asc` e que *"o WAF do SERPRO bloqueia
// fetch de datacenter (403), então o fetch roda DENTRO da página (TLS de Chrome real)"*. As duas
// coisas eram verdade quando foram escritas e deixaram de ser: do IP residencial a API responde
// a `curl` em 0,6 s, e o `sort` aponta para um campo que pode não existir mais. O coletor foi
// construído para contornar um bloqueio que não se aplica mais aqui — e era o contorno que
// travava. Comentário que descreve uma restrição do AMBIENTE como se fosse propriedade do SITE
// envelhece mal: ao migrar uma fonte de runner, reconferir a premissa, não só o IP. Inventário
// EXCLUSIVO (imóveis públicos da União/INSS/fundos), não duplica os leiloeiros.
const VG_BASE = 'https://imoveis.vendasgov.serpro.gov.br';

function parseDataVG(s) {
  if (!s || typeof s !== 'string') return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const ano = Number(m[1]);
  if (ano < 2020 || ano > 2035) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00-03:00`; // sessão em BRT
}

function mapImovelVG(it) {
  const e = it.endereco || {};
  const uf = String(e.estado || '').toUpperCase().slice(0, 2);
  const cidade = toTitleCase(String(e.cidade || '').trim());
  const valor = Number(it.valor) || 0;
  // Foto de capa: o JSON traz src="/public/imoveis/{id}/fotos/{arquivo}"; a URL real
  // é host + /api + src (espaços no nome do arquivo → encodeURI).
  const fotos = Array.isArray(it.fotos) ? it.fotos : [];
  const capa = fotos.find(f => f && f.capa) || fotos[0] || null;
  const linkFoto = capa && capa.src ? `${VG_BASE}/api${encodeURI(capa.src)}` : null;
  const salaSub = it.sala && it.sala.subtipo ? it.sala.subtipo : '';
  // União: "leilao" = leilão administrativo (não judicial); demais = venda direta.
  const modalidade = salaSub === 'leilao' ? 'extrajudicial' : 'venda_direta';
  const orgao = (it.orgao && it.orgao.sigla) || (it.entidadeProprietaria && it.entidadeProprietaria.nome) || 'União';
  // Página pública de detalhe do imóvel — alvo da captura multi-rota de documentos
  // (edital/laudo/matrícula) feita pelo enriquecerDocumentosLote no navegador real.
  const detalhe = `${VG_BASE}/imovel/${it.id}/${it.idItemEdital}`;
  const endereco = String(e.completo || [e.logradouro, e.numero, e.bairro].filter(Boolean).join(', ')).slice(0, 500);
  return {
    fonte: 'VENDASGOV',
    fonte_id: `vendasgov_${it.id}`,
    titulo: [it.tipoImovel && it.tipoImovel.nome, cidade && uf ? `${cidade}/${uf}` : ''].filter(Boolean).join(' — ').slice(0, 180) || `Imóvel da União ${it.id}`,
    tipo: normalizarTipo((it.tipoImovel && it.tipoImovel.nome) || ''),
    modalidade,
    estado: uf,
    cidade,
    bairro: String(e.bairro || '').slice(0, 200),
    endereco,
    cep: String(e.cep || '').replace(/\D/g, '').slice(0, 8) || null,
    valor_avaliacao: 0, // a API não separa avaliação de valor de venda
    valor_minimo: valor,
    area_m2: 0,
    descricao: [it.tipoImovel && it.tipoImovel.nome, endereco, `Órgão: ${orgao}`, salaSub === 'leilao' ? 'Leilão da União' : 'Venda direta da União'].filter(Boolean).join(' — ').slice(0, 500),
    link_edital: detalhe,
    url_lote: detalhe,
    link_foto: linkFoto,
    leiloeiro: `Imóveis da União — ${orgao}`.slice(0, 120),
    data_leilao: parseDataVG(it.dataSessao),
    forma_pagamento: 'a_vista',
  };
}

// 30/08 — O PUPPETEER SAIU DAQUI, PORQUE A PREMISSA DELE CAIU.
// O desenho antigo abria o navegador, interceptava o XHR da SPA e rolava a página, tudo para
// contornar isto, escrito no cabeçalho da fonte: *"o WAF do SERPRO bloqueia fetch de datacenter
// (403), então o fetch roda DENTRO da página (TLS de Chrome real)"*. Era verdade **do
// datacenter**. Do IP residencial, medido pelo dono em 30/08:
//     GET /                                             → 200 · 0,14 s
//     GET /leilao                                       → 200 · 0,47 s
//     GET /api/public/imoveis?size=1&page=0&sala=leilao  → 200 · 0,63 s
// A API responde direto. E era o navegador que travava: as 5 rotas estouravam
// `domcontentloaded` em 45 s — site que responde curl em 0,6 s e estola o Chrome headless.
// Contornar um bloqueio que não existe mais custou 22 min/dia e 15 dias de acervo parado.
//
// O parser NÃO muda: `mapImovelVG` é o mesmo. O que muda é só como as páginas chegam.
const VG_SALAS = ['leilao', 'concorrencia', 'venda', 'pai', 'fundo'];
const VG_POR_PAGINA = 100;

async function scraperVendasGov() {
  console.log('  Imóveis da União (VendasGov/SPU) — API pública, fetch direto (sem navegador)...');
  const bens = new Map();
  let declarados = 0;   // soma dos `totalElements` — quanto a FONTE diz ter, some ou não no acervo
  // DIAGNÓSTICO POR SALA (10/09) — `enumerados` sozinho travou a investigação: 11 dias com o
  // mesmo `enumerados=2` provam que o fetch FUNCIONA (rede/WAF não é mais a causa, o 30/08 já
  // resolveu isso), mas não dizem qual das 5 salas responde o quê, nem por que os itens
  // colhidos não viram `imoveis`. Console.log some — este runner é a máquina de casa, sem
  // captura de log daqui. `porSala` fica no `motivo` de `fonte_saude` (linha abaixo), que É
  // lido daqui, para a próxima rodada já vir com resposta em vez de outra rodada de suspeita.
  const porSala = {};
  let recebidosTotal = 0, vendidosTotal = 0;
  for (const sala of VG_SALAS) {
    const antes = bens.size;
    let recebidos = 0;
    const descarte = { semId: 0, vendido: 0, repetido: 0 };
    for (let page = 0; page < 40; page++) {
      // SEM `sort` (30/08): `itens.edital.dtCertame` veio do comentário antigo da fonte e o
      // campo pode não existir mais. Ordenar não serve para nada aqui, e parâmetro obsoleto em
      // API que não reclama é filtro silencioso vestido de resposta legítima.
      const url = `${VG_BASE}/api/public/imoveis?size=${VG_POR_PAGINA}&page=${page}`
        + `&sala=${encodeURIComponent(sala)}`;
      let r;
      try {
        // SEM o User-Agent de Chrome (30/08). O `curl` do dono passou (200 · 0,63 s) mandando
        // o UA do próprio curl; a 1ª versão desta função mandava o `USER_AGENT` do arquivo, que
        // é um Chrome de desktop, e colheu zero. É a incoerência que WAF pega: o cabeçalho jura
        // ser Chrome e o handshake TLS diz Node. Isso reinterpreta o comentário original da
        // fonte — talvez nunca tenha sido "bloqueia datacenter", e sim "bloqueia quem se diz
        // Chrome sem ser". O navegador real passava por ser Chrome de verdade; o curl honesto
        // passa por não fingir. Aqui a gente para de fingir: é um cliente pedindo JSON.
        r = await fetch(url, {
          headers: { Accept: 'application/json', 'Accept-Language': 'pt-BR,pt;q=0.9' },
          signal: AbortSignal.timeout(30000),
        });
      } catch (e) {
        // Falha de rede NUNCA vira "a sala está vazia": para esta sala e deixa dito por quê.
        console.log(`    VendasGov/${sala}: falha de rede na pág ${page} (${String(e.message).slice(0, 60)}) — parando esta sala`);
        if (page === 0) porSala[sala] = 'erro-rede';
        break;
      }
      if (!r.ok) {
        console.log(`    VendasGov/${sala}: HTTP ${r.status} na pág ${page} — parando esta sala`);
        if (page === 0) porSala[sala] = `http-${r.status}`;
        break;
      }
      const j = await r.json().catch(() => null);
      const arr = j && Array.isArray(j.content) ? j.content : null;
      if (!arr) {
        console.log(`    VendasGov/${sala}: resposta sem \`content\` na pág ${page} — sala provavelmente inexistente`);
        if (page === 0) porSala[sala] = 'sem-content';
        break;
      }
      // `content: []` na página 0 é resposta VÁLIDA e vazia — coisa diferente de sala
      // inexistente, e diferente de erro. Sem esta linha as duas apareciam como um `+0`
      // mudo, e foi isso que escondeu por uma rodada que o problema era o `sort`.
      if (page === 0 && arr.length === 0) console.log(`    VendasGov/${sala}: respondeu 200 com content VAZIO — a sala existe e não trouxe lote`);
      // CONTA CADA DESCARTE. `+0` sem motivo custou duas rodadas: "a API não devolveu nada" e
      // "devolveu e o filtro jogou tudo fora" são causas opostas e apareciam iguais na tela.
      for (const it of arr) {
        const id = String(it && it.id != null ? it.id : '');
        if (!id) { descarte.semId++; continue; }
        if (it.vendido) { descarte.vendido++; vendidosTotal++; continue; }
        if (bens.has(id)) { descarte.repetido++; continue; }
        bens.set(id, it);
      }
      recebidos += arr.length;
      recebidosTotal += arr.length;
      // `totalElements` é o que a API DIZ ter (paginação Spring). É o número que separa "o
      // portal está vazio" de "a nossa consulta não enxerga o acervo" — duas causas opostas que,
      // sem ele, aparecem as duas como uma lista curta. Medido em 30/08: a sala `leilao`
      // devolveu 1 item com `size=100`, e esse item estava vendido.
      if (page === 0) {
        // O `if` anterior só imprimia QUANDO o campo existia — então "a API não manda
        // totalElements" e "este código não rodou" ficavam indistinguíveis, que é o log
        // condicional silencioso que este arquivo inteiro existe para não ter. Se o campo
        // esperado falta, imprime as CHAVES que vieram: o nome certo aparece sozinho.
        const total = Number(j?.totalElements ?? j?.total ?? j?.totalItems ?? NaN);
        if (Number.isFinite(total)) {
          declarados += total;
          porSala[sala] = total;
          console.log(`    VendasGov/${sala}: a API declara ${total} imóvel(is) no total desta sala`);
        } else {
          porSala[sala] = 'sem-total';
          console.log(`    VendasGov/${sala}: a resposta NÃO traz total — chaves recebidas: ${Object.keys(j || {}).join(', ') || '(nenhuma)'}`);
        }
      }
      if (arr.length < VG_POR_PAGINA) break;   // última página
      await new Promise(res => setTimeout(res, 300));
    }
    console.log(`    VendasGov/${sala}: +${bens.size - antes} (acumulado ${bens.size}) · a API mandou ${recebidos}`
      + (recebidos ? ` · descartados: ${descarte.vendido} vendido(s), ${descarte.semId} sem id, ${descarte.repetido} repetido(s)` : ''));
  }

  const seen = new Set();
  const imoveis = [];
  const perdidos = { semValor: 0, semUF: 0, repetido: 0 };
  for (const it of bens.values()) {
    const row = mapImovelVG(it);
    if (!row.valor_minimo) { perdidos.semValor++; continue; }
    if (!row.estado) { perdidos.semUF++; continue; }
    if (seen.has(row.fonte_id)) { perdidos.repetido++; continue; }
    seen.add(row.fonte_id);
    imoveis.push(row);
  }
  if (bens.size && !imoveis.length) {
    // Colheu e mapeou zero: o transporte funcionou e o FILTRO derrubou tudo. Dizer isso é o que
    // separa "a fonte está vazia" de "a nossa regra está errada" — e as duas pedem coisas opostas.
    console.log(`    VendasGov: ${bens.size} colhidos e NENHUM aprovado — ${perdidos.semValor} sem valor, ${perdidos.semUF} sem UF, ${perdidos.repetido} repetidos`);
  }
  // Devolve TAMBÉM o que a fonte declara ter — em objeto, não como propriedade pendurada no
  // array: `imoveis.declarados` sobreviveria a um `.filter()` mas não a um `.map()`, e some em
  // silêncio quando alguém mexer aqui daqui a três meses.
  console.log(`    VendasGov: ${imoveis.length} imóveis mapeados (${bens.size} colhidos · a fonte declara ${declarados})`);
  // `diagnostico` só existe quando `imoveis` sai vazio — é ISSO que precisa de explicação; uma
  // rodada saudável não precisa carregar o detalhe das 5 salas para `fonte_saude`. Vai no
  // `motivo` (ver o dispatch, seção 8): o console daqui é do runner residencial, que ninguém lê;
  // a tabela É lida.
  const diagnostico = imoveis.length ? null
    : `salas: ${VG_SALAS.map(s => `${s}=${porSala[s] ?? 'sem-resposta'}`).join(' ')} · colhidos=${bens.size}`
      + (bens.size ? ` (semValor=${perdidos.semValor} semUF=${perdidos.semUF} repetido=${perdidos.repetido})` : '');
  // PORTAL SÓ COM VENDIDOS (13/12): de 11 a 14/12 a API declarou 3 imóveis (leilao=2, venda=1) e os 3 vinham
  // `vendido: true` — a fonte ficou 'falhou' em toda rodada com o zero sendo o estado real. Vazio legítimo só quando
  // TODA sala respondeu (nenhum erro de rede/HTTP) e TUDO que veio estava vendido; qualquer outra causa segue 'falhou'.
  const salaComErro = VG_SALAS.some((sl) => /^(erro-rede|http-)/.test(String(porSala[sl] ?? 'sem-resposta')) || porSala[sl] == null);
  const vazioLegitimo = !imoveis.length && !salaComErro && recebidosTotal > 0 && vendidosTotal === recebidosTotal
    ? `portal VendasGov sem imóvel à venda: os ${recebidosTotal} que a API lista estão VENDIDOS` : null;
  return { imoveis, declarados, diagnostico, vazioLegitimo };
}

// ─── PESTANA LEILÕES ──────────────────────────────────────────────────────────
// Grava 'vendido' nos lotes PESTANA que a API mostrou como "Vendido" (ver a coleta, abaixo).
// Só toca lote ainda sem resultado (ou indeterminado); `.select()` prova quantos mudaram.
// 19/12 (#399): também para VEÍCULOS (`tabela = 'veiculos_leilao'`, sem a coluna resultado_origem). O ramo de veículos
// descartava o "Vendido" sem gravar, e 5.135 veículos PESTANA com pregão passado seguiam sem resultado nenhum.
async function registrarVendidosPestana(vendidos, tabela = 'imoveis_leilao', origem = 'api_pestana') {
  let gravados = 0;
  for (const [fonteId, valor] of vendidos) {
    const patch = { resultado_leilao: 'vendido', resultado_apurado_em: new Date().toISOString() }; // mesmos campos de patchDaApuracao
    if (tabela === 'imoveis_leilao') patch.resultado_origem = origem;
    else patch.teve_lance = true;
    if (valor) patch.valor_lance_vencedor = valor;
    const { data, error } = await supabase.from(tabela).update(patch)
      .eq('fonte', 'PESTANA').eq('fonte_id', fonteId)
      .or('resultado_leilao.is.null,resultado_leilao.eq.indeterminado').select('id');
    if (error) { console.log(`    Pestana: vendido ${fonteId} NÃO gravado — ${error.message}`); continue; }
    gravados += data?.length || 0;
  }
  console.log(`    Pestana${tabela === 'veiculos_leilao' ? ' veículos' : ''}: ${vendidos.size} vendido(s) na API · ${gravados} gravado(s) agora`);
  return gravados;
}

// RESULTADO DA PESTANA PELO LANCE (21/12, #399). Medido ao vivo em 21/12: a /api/v2/lote IGNORA leilao/page/qtd (uma
// chamada devolve TODOS os ~924 lotes correntes, 7,8 MB) e NÃO tem status "Vendido" (só Disponível/Retirado). O que ela
// mostra é o lance ao vivo: `valor` > 0 com `arrematante` mascarado = maior lance do momento. A primeira versão deste
// modo (8380eb5b) procurava "Vendido" página a página e leu 71.148 "lotes" (a mesma lista ~77 vezes) para achar 0.
// Agora: UMA leitura; grava o último lance visto (só em lote sem resultado — a tela só mostra o valor com resultado
// apurado); e lote PESTANA com lance >= mínimo gravado, pregão passado e AUSENTE de uma lista sã vira 'vendido'.
// Não infere 'sem_lance' (lance no último segundo existe). Lista curta ou com falha = não conclui nada (forma 4).
async function apurarResultadoPestana(browser) {
  const page = await browser.newPage();
  const out = { lotes_lidos: 0, com_lance: 0, abaixo_do_minimo: 0, lances_gravados: 0, vendidos_por_sumico: 0, falhas: [] };
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
    try { await page.goto(`${PESTANA_BASE}/lotes/veiculos`, { waitUntil: 'domcontentloaded', timeout: 45000 }); }
    catch (e) { console.log(`    Pestana resultado: goto (${String(e.message).slice(0, 35)})`); }
    await new Promise(r => setTimeout(r, 4000));
    const lotes = await paginaLotesPestana(page, 0, 1, 2000);
    if (!Array.isArray(lotes)) { out.falhas.push(`lista de lotes: ${lotes}`); return out; }
    out.lotes_lidos = lotes.length;
    const naApi = new Set();
    const lances = new Map(); // id do lote → valor
    for (const l of lotes) {
      if (!l || l.id == null) continue;
      naApi.add(String(l.id));
      const valor = Number(l.valor);
      if (!(valor > 0) || !String(l.arrematante || '').trim()) continue;
      out.com_lance++;
      const minimo = Number(l.lanceMinimo);
      if (minimo > 0 && valor < minimo) { out.abaixo_do_minimo++; continue; } // condicional: não é venda
      lances.set(String(l.id), valor);
    }
    for (const [id, valor] of lances) {
      for (const [tabela, fonteId, extra] of [['veiculos_leilao', `pestana_veic_${id}`, { teve_lance: true }], ['imoveis_leilao', `pestana_${id}`, {}]]) {
        const { data, error } = await supabase.from(tabela).update({ valor_lance_vencedor: valor, ...extra })
          .eq('fonte', 'PESTANA').eq('fonte_id', fonteId).is('resultado_leilao', null).select('id');
        if (error) { out.falhas.push(`lance ${fonteId}: ${error.message.slice(0, 40)}`); continue; }
        out.lances_gravados += data?.length || 0;
      }
    }
    if (out.falhas.length || naApi.size < 100) { out.falhas.push(`sem conclusão por sumiço (lista com ${naApi.size} lotes)`); return out; }
    const agora = Date.now();
    for (const tabela of ['veiculos_leilao', 'imoveis_leilao']) {
      const { data, error } = await supabase.from(tabela).select('fonte_id, data_leilao, valor_lance_vencedor')
        .eq('fonte', 'PESTANA').is('resultado_leilao', null).gt('valor_lance_vencedor', 0).limit(2000);
      if (error) { out.falhas.push(`${tabela}: ${error.message.slice(0, 40)}`); continue; }
      const vend = new Map();
      for (const r of data || []) {
        const id = String(r.fonte_id || '').replace(/^pestana_(veic_)?/, '');
        const quando = Date.parse(r.data_leilao);
        if (!id || naApi.has(id) || !(quando < agora - 3600e3)) continue; // ainda listado, ou pregão sem data/não passado
        vend.set(r.fonte_id, Number(r.valor_lance_vencedor));
      }
      if (vend.size) {
        const g = await registrarVendidosPestana(vend, tabela, 'api_pestana_lance');
        out.vendidos_por_sumico += g;
      }
    }
  } finally {
    await page.close().catch(() => {});
    console.log(`    Pestana resultado: ${out.lotes_lidos} lote(s) · ${out.com_lance} com lance (${out.abaixo_do_minimo} abaixo do mínimo) · ${out.lances_gravados} lance(s) gravado(s) · ${out.vendidos_por_sumico} vendido(s) por sumiço${out.falhas.length ? ` · FALHAS: ${out.falhas.slice(0, 3).join('; ')}` : ''}`);
    const { error } = await supabase.rpc('registrar_heartbeat', { p_chave: 'pestana_resultado', p_detalhe: JSON.stringify(out) });
    if (error) console.log(`    Pestana resultado: carimbo não gravado — ${error.message}`);
  }
  return out;
}

// Grande leiloeiro (líder no Sul). API JSON same-origin (o page.evaluate fetch passa,
// sem WAF). Modelo em 2 níveis, confirmado por captura real (debug_fetch):
//   /api/v2/leilao                      → todos os leilões (com documentos[]=Edital,
//                                          subTipoBens, data, leiloeiro, lotes[])
//   /api/v2/lote?leilao={id}&page&qtd   → lotes do leilão (lanceMinimo, descricao,
//                                          situacaoId, bens[].tipoBem/subTipoBem/origem/
//                                          imagens/caracteristicas)
// Fotos: ged.pestanaleiloes.com.br/ged/{arquivo}. Filtramos SÓ imóveis (tipoBem 462)
// e lotes DISPONÍVEIS (situacaoId=1) — o portal mistura veículos e lotes encerrados.
// PÁGINA DE LOTES COM ESPERA (09/11): em 08/11, 30 de 33 leilões voltaram "<!DOCTYPE" (página de bloqueio da
// API depois de uma rajada) e a coleta saiu PARCIAL — com o sweep pulado, lote encerrado ficou ativo. HTML no
// lugar de JSON ou 403/429 = espera crescente e nova tentativa; outro erro tenta 2× como antes.
async function paginaLotesPestana(page, id, pg, qtd) {
  const esperas = [0, 2000, 8000, 20000, 45000];
  let ultimo = null;
  for (let t = 0; t < esperas.length; t++) {
    if (esperas[t]) await new Promise(r => setTimeout(r, esperas[t]));
    ultimo = await page.evaluate(async ({ id, pg, qtd }) => {
      try {
        const r = await fetch(`/api/v2/lote?leilao=${id}&page=${pg}&qtd=${qtd}`, { headers: { Accept: 'application/json' } });
        if (!r.ok) return `HTTP ${r.status}`;
        const txt = await r.text();
        try { return JSON.parse(txt); } catch { return `html: ${txt.slice(0, 30)}`; }
      } catch (e) { return `rede: ${String(e?.message || e).slice(0, 40)}`; }
    }, { id, pg, qtd }).catch((e) => `evaluate: ${String(e?.message || e).slice(0, 40)}`);
    if (Array.isArray(ultimo)) return ultimo;
    const bloqueio = /^html|HTTP (403|429|503)/.test(String(ultimo));
    if (!bloqueio && t >= 1) break;
  }
  return ultimo;
}
const PESTANA_BASE = 'https://www.pestanaleiloes.com.br';
const PESTANA_GED = 'https://ged.pestanaleiloes.com.br/ged/';
const PESTANA_TIPOBEM_IMOVEL = 462;
// 421 = veículos (23 dos 46 leilões em 21/10: "Veículos Retomados", "de Seguradoras", "Simpala"…);
// 461 = máquinas/equipamentos (fora). Medido em /api/v2/leilao → subTipoBens[].tipoBem.
const PESTANA_TIPOBEM_VEICULO = 421;

function parseDataPestana(s) {
  if (!s || typeof s !== 'string') return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const ano = Number(m[1]);
  if (ano < 2020 || ano > 2035) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00-03:00`;
}

// Cidade/UF: primeiro dos campos do bem; senão extrai do texto. O Pestana usa
// tanto "Cidade/UF" (barra) quanto "… - Cidade - UF" (traço, UF no fim).
function cidadeUfPestana(bem, desc) {
  let cidade = String((bem && bem.cidade && bem.cidade.name) || '').trim();
  let uf = String((bem && bem.estado && bem.estado.name) || '').trim().toUpperCase().slice(0, 2);
  const temUf = () => /^[A-Z]{2}$/.test(uf);
  if (!cidade || !temUf()) {
    const t = String(desc || '').trim();
    let m = t.match(/([A-Za-zÀ-ÿ'.\- ]{2,40})\/([A-Z]{2})\b/); // "Cidade/UF"
    if (m) { cidade = cidade || m[1].trim(); if (!temUf()) uf = m[2]; }
    else {
      const parts = t.split(/\s+-\s+/); // "Tipo - Cidade - UF"
      const last = String(parts[parts.length - 1] || '').trim();
      if (/^[A-Z]{2}$/.test(last)) {
        if (!temUf()) uf = last;
        const c = String(parts[parts.length - 2] || '').trim().replace(/\s+e\s+.*/i, ''); // "A e B" → A
        if (!cidade && c) cidade = c;
      }
    }
  }
  return { cidade, uf: temUf() ? uf : '' };
}

// Descrição completa do bem PESTANA: título curto + texto jurídico (`observacao`) + as
// características "Nome: valor" (área, quartos, matrícula…), sem repetir trechos e com teto.
export function descricaoPestana(desc, bem, nomeLeilao) {
  const limpa = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const partes = [limpa(desc)];
  const obs = limpa(bem && bem.observacao);
  if (obs && !partes[0].includes(obs)) partes.push(obs);
  const carac = (Array.isArray(bem && bem.caracteristicas) ? bem.caracteristicas : [])
    .map(c => {
      const v = limpa(c && c.valor);
      const n = limpa(c && (c.nome || c.descricao || (c.caracteristica && c.caracteristica.nome)));
      return v ? (n && !v.toLowerCase().startsWith(n.toLowerCase()) ? `${n}: ${v}` : v) : '';
    })
    .filter(v => v && !obs.includes(v));
  if (carac.length) partes.push(carac.join(' · '));
  if (nomeLeilao) partes.push(limpa(nomeLeilao));
  return partes.filter(Boolean).join(' — ').slice(0, 4000);
}

function mapLotePestana(lote, leilao, leiloesPorId, { tipoBem = PESTANA_TIPOBEM_IMOVEL } = {}) {
  const bens = Array.isArray(lote.bens) ? lote.bens : [];
  const bem = bens.find(b => b && b.tipoBem && Number(b.tipoBem.id) === tipoBem);
  if (!bem) return null; // não é do tipo pedido (imóvel por padrão; veículo no modo veículo)
  // O LEILÃO DONO é `lote.leilao`, NÃO o leilão cuja LISTA trouxe o lote. A Pestana tem leilões
  // AGREGADORES (venda direta) que listam lotes de OUTROS leilões: o lote de Barueri/SP aparecia
  // na lista do #5872 "Venda Direta - Eldorado/RS" (data 26/10) mas pertence ao #6154 "Leilão de
  // Imóveis Santander" (data 25/08 11h — o pregão real). Usar o leilão da iteração dava a MESMA
  // data errada aos 1.031 lotes (e nome/UF/modalidade do agregador). Resolvido pelo dono; se o
  // dono não estiver no mapa, cai no leilão da lista (comportamento antigo, seguro).
  if (leiloesPorId && lote && lote.leilao != null) {
    const dono = leiloesPorId.get(Number(lote.leilao));
    if (dono) leilao = dono;
  }
  const valor = Number(lote.lanceMinimo || lote.valorInicial || lote.valorFiltro || 0) || 0;
  const desc = String(lote.descricao || bem.descricao || '').replace(/\s+/g, ' ').trim();
  const { cidade, uf } = cidadeUfPestana(bem, desc);
  // Área a partir das características ("893,46m²").
  // 13/12: os lotes de banco ("Valor Alvo do Banco") trazem "0,0 m²" nas primeiras características; o `break` no
  // primeiro m² gravava área 0 em 2/3 das casas ativas (34% com área, contra 98% nas anteriores). Vale o primeiro
  // valor POSITIVO; sem nenhum, o "Área(s): 242 m² de área de terreno, …" da descrição.
  let area = 0;
  for (const c of (bem.caracteristicas || [])) {
    const mm = String((c && c.valor) || '').match(/([\d.,]+)\s*m²/);
    const v = mm ? numeroArea(mm[1]) : 0;
    if (v > 0) { area = v; break; }
  }
  if (!(area > 0)) {
    const ma = desc.match(/[ÁA]rea\(s\):\s*([\d.,]+)\s*m²/i);
    if (ma) area = numeroArea(ma[1]) || 0;
  }
  // Foto: campo `media` do bem (imagemPrincipal ou 1ª de imagens) → GED redimensionado.
  // Terrenos costumam não ter foto (imagens vazio) — fica null, sem inventar.
  const imgs = Array.isArray(bem.imagens) ? bem.imagens : [];
  const capaMedia = (bem.imagemPrincipal && bem.imagemPrincipal.media)
    || ((imgs.find(i => i && i.destaque) || imgs[0] || {}).media)
    || null;
  const foto = capaMedia ? `${PESTANA_GED}${encodeURIComponent(capaMedia)}?ims=fit-in/640x0` : null;
  // GALERIA (08/10, #183): `bem.imagens` já vem com TODAS as fotos e só a capa era gravada. Capa primeiro,
  // depois a ordem da API, na mesma URL redimensionada da capa.
  const fotosPestana = [...new Set([capaMedia, ...imgs.map((i) => i && i.media)].filter(Boolean))]
    .slice(0, 30).map((m) => `${PESTANA_GED}${encodeURIComponent(m)}?ims=fit-in/640x0`);
  // MODALIDADE: `bem.origem` é a fonte preferida, mas vem VAZIA em boa parte do acervo da
  // PESTANA — e o fallback era 'extrajudicial', um palpite AFIRMATIVO sobre a natureza
  // jurídica do lote. Medido em 17/08: **1.021 lotes ativos** marcados extrajudicial cuja
  // descrição diz, com todas as letras, "Alienação Judicial Por Venda Direta". O dado estava
  // ali o tempo todo, em `leilao.nome`; o mapper só não olhava para lá.
  //
  // Não é rótulo cosmético: modalidade decide o risco jurídico que o cliente lê, a nota de
  // Perfil do BidScore e o texto do parecer. Dizer "extrajudicial" para uma alienação
  // JUDICIAL é afirmar ausência de processo onde há um.
  //
  // Ordem importa: 'extrajudicial' CONTÉM 'judicial'. O teste de extra vem primeiro, e o de
  // judicial usa limite de palavra — as duas defesas, porque foi exatamente essa colisão por
  // substring que errou a nota de Perfil de 9.589 lotes em src/utils/score.js.
  const origem = String(bem.origem || '').toLowerCase();
  const textoModal = `${origem} ${String(leilao.nome || '').toLowerCase()} ${desc.toLowerCase()}`;
  const modalidade = /extrajudicial/.test(textoModal) ? 'extrajudicial'
    : /\bjudicial\b/.test(textoModal) ? 'judicial'
    : 'extrajudicial';
  // DOCUMENTOS. O edital é do LEILÃO (um por leilão). Matrícula/laudo, quando
  // existem, são do LOTE/BEM (por-imóvel): NUNCA usar um doc de leilão como
  // matrícula, senão o mesmo arquivo grudaria em todos os lotes. Varremos os
  // arrays disponíveis (nomes de campo variam), classificamos por palavra-chave e
  // montamos os anexos para as IAs lerem e gerarem os relatórios.
  const linkDoc = (d) => (d && (d.link || d.url || d.arquivo || d.media || d.caminho)) || null;
  const classDoc = (nome) => {
    const t = String(nome || '');
    if (/matr[ií]cul/i.test(t)) return 'matricula';
    if (/edital/i.test(t)) return 'edital';
    if (/laudo|avalia[çc][ãa]o/i.test(t)) return 'laudo';
    if (/proposta/i.test(t)) return 'proposta';
    if (/regras|condi[cç][oõ]es/i.test(t)) return 'regras';
    return 'anexo';
  };
  const mkDocs = (arr) => (Array.isArray(arr) ? arr : [])
    .map(d => ({ nome: String((d && (d.nome || d.descricao)) || 'Documento').slice(0, 90), url: linkDoc(d), tipo: classDoc(d && (d.nome || d.descricao)) }))
    .filter(d => d.url);
  const docsLote = [...mkDocs(lote.documentos), ...mkDocs(bem.documentos), ...mkDocs(bem.anexos)]; // por-lote
  const docsLeilao = mkDocs(leilao.documentos); // por-leilão (edital)
  const anexos = [...docsLote, ...docsLeilao].filter((d, i, a) => a.findIndex(x => x.url === d.url) === i).slice(0, 25);
  const primeiroDoc = (tipo, lista) => (lista.find(d => d.tipo === tipo) || {}).url || null;
  const editalUrl = primeiroDoc('edital', anexos);
  const agenda = `${PESTANA_BASE}/agenda-de-leiloes/${leilao.id}`;
  // ENDEREÇO (20/09): `bem.endereco`/`cidade.name`/`estado.name` vêm VAZIOS no payload real da
  // API (confirmado por recon: `"cidade":{"name":""},"estado":{"name":""}` mesmo em imóvel
  // urbano) — `endereco:''` era o comportamento honesto do dado bruto. Mas `bem.observacao` e
  // `bem.caracteristicas[].valor` trazem o texto jurídico completo do bem, que ÀS VEZES contém
  // "situado na Rua X, nº Y" (heurística já validada em texto de matrícula). Best-effort: null
  // quando não casar — não força endereço num lote rural/loteamento sem logradouro urbano.
  const textoBem = [bem.observacao, ...(bem.caracteristicas || []).map(c => c?.valor)].filter(Boolean).join(' ');
  // Formato fixo da observação ("Cidade/UF. Bairro. Rua X, nº. …") — o extrator genérico procura
  // "situado à" e deixava 81% sem endereço (08/10, #88). Ele continua primeiro; este é o fallback.
  const endGenerico = textoBem ? extrairEnderecoMatricula(textoBem) : null;
  // O parágrafo "Cidade/UF. Bairro. Rua X, nº…" vem numa CARACTERÍSTICA (medido 08/10), às vezes na observação.
  const endFormatoPestana = [bem.observacao, ...(bem.caracteristicas || []).map((c) => c?.valor)]
    .map(enderecoObsPestana).find(Boolean) || null;
  const enderecoPestana = endGenerico?.logradouro ? endGenerico : (endFormatoPestana || endGenerico);
  // Subtipo PRIMEIRO, descrição se ele não decidir (28/09). O subtipo da PESTANA para terreno é
  // "Residencial" — antes virava CASA pelo 'resid' (29 "Terreno - <cidade>" como casa); agora
  // "Residencial" sozinho não decide, e o `||` antigo nunca chegava a olhar a descrição.
  const tipoPestana = [bem.subTipoBem && bem.subTipoBem.nome, desc].map(normalizarTipo).find((t) => t !== 'imovel') || 'imovel';
  const descricaoCompleta = descricaoPestana(desc, bem, leilao.nome);
  // Ficha CAIXA: as áreas vêm SEM "m²" nas características, então o laço acima não acha nada —
  // 342 lotes ativos sem área em 24/09 com a área escrita na própria descrição.
  if (!area) area = areaFichaCaixa(descricaoCompleta, tipoPestana);
  return {
    fonte: 'PESTANA',
    fonte_id: `pestana_${lote.id}`,
    titulo: (desc || `Lote ${lote.numero || lote.id}`).slice(0, 180),
    tipo: tipoPestana,
    modalidade,
    estado: uf,
    cidade: cidade ? toTitleCase(cidade) : '',
    bairro: enderecoPestana?.bairro || '',
    endereco: enderecoPestana?.logradouro || '',
    valor_avaliacao: 0,
    valor_minimo: valor,
    area_m2: area,
    // 24/09 — a descrição era só o título curto ("Casa - Três Corações - MG") + o nome do leilão:
    // 99% da PESTANA (802 lotes) com descrição = título na amostra de 20% da base. O texto
    // completo do bem (`observacao` + `caracteristicas`) JÁ era lido acima para o endereço e
    // jogado fora aqui. HTML/entidades que vierem nele são limpos no banco
    // (gatilho trg_a_descricao_sem_html).
    descricao: descricaoCompleta,
    link_edital: editalUrl || agenda,
    link_matricula: primeiroDoc('matricula', docsLote) || null, // só por-lote (nunca do leilão)
    link_regras_venda: primeiroDoc('regras', anexos) || null,
    anexos,
    // Página DO LOTE (22/10): era a do leilão — 154 lotes do leilão 6312 com o mesmo link. Rota do app do
    // site: `/agenda-de-leiloes/:id/:loteId/:slug?` (o slug é opcional).
    url_lote: lote.id ? `${agenda}/${lote.id}` : agenda,
    link_foto: foto,
    ...(fotosPestana.length > 1 ? { fotos: fotosPestana } : {}),
    leiloeiro: String(leilao.leiloeiro || 'Pestana Leilões').slice(0, 120),
    data_leilao: parseDataPestana(leilao.data),
    forma_pagamento: 'a_vista',
  };
}

async function scraperPestana(browser) {
  console.log('  Pestana Leilões — API /api/v2 same-origin (leilão → lotes)...');
  const page = await browser.newPage();
  const imoveis = [];
  const seen = new Set();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
    try { await page.goto(`${PESTANA_BASE}/lotes/imoveis`, { waitUntil: 'domcontentloaded', timeout: 45000 }); }
    catch (e) { console.log(`    Pestana: goto (${String(e.message).slice(0, 35)})`); }
    await new Promise(r => setTimeout(r, 4000)); // boot

    // 1) Todos os leilões. COM RETENTATIVA (12/08): esta chamada é o gargalo de TODA a fonte —
    // se ela falhar uma vez, o scraper devolve [] e um acervo de ~1.000 lotes vira `total 0`,
    // `status falhou` e "REGRESSÃO: caiu de 1014 para 0" no monitor. Foi exatamente o que
    // aconteceu às 12:13 de 12/08: às 13:08, sem tocar em nada, voltou a 992. Uma falha
    // transitória de rede não pode se apresentar como leiloeiro quebrado.
    let leiloes = null;
    for (let tentativa = 1; tentativa <= 3 && !Array.isArray(leiloes); tentativa++) {
      if (tentativa > 1) await new Promise(r => setTimeout(r, 3000 * tentativa));
      leiloes = await page.evaluate(async () => {
        try { const r = await fetch('/api/v2/leilao', { headers: { Accept: 'application/json' } }); return r.ok ? await r.json() : null; }
        catch (e) { return null; }
      }).catch(() => null);
      if (!Array.isArray(leiloes)) console.log(`    Pestana: /api/v2/leilao sem lista (tentativa ${tentativa}/3)`);
    }
    if (!Array.isArray(leiloes)) { console.log('    Pestana: /api/v2/leilao não retornou lista após 3 tentativas'); return []; }

    // 2) Só leilões que contêm IMÓVEIS (subTipoBens com tipoBem 462).
    // Só leilão recente ou por vir (09/11): a lista traz leilões desde 2018, e ler os passados era a
    // rajada que fazia a API responder página de bloqueio. Leilão sem data segue entrando (não dá para afirmar que passou).
    const agoraIm = Date.now();
    const imovLeiloes = leiloes.filter(l => Array.isArray(l.subTipoBens) && l.subTipoBens.some(s => Number(s.tipoBem) === PESTANA_TIPOBEM_IMOVEL)
      && (!l.data || !Number.isFinite(Date.parse(l.data)) || Date.parse(l.data) > agoraIm - 45 * 86400000)); // folga de 45 dias: 2ª praça/venda direta depois da data do leilão
    console.log(`    Pestana: ${imovLeiloes.length}/${leiloes.length} leilões com imóveis`);
    // Mapa de TODOS os leilões (não só os com imóveis) por id — para o mapper resolver o
    // `lote.leilao` (o leilão DONO real) em vez de usar o leilão-agregador da lista.
    const leiloesPorId = new Map(leiloes.filter(l => l && l.id != null).map(l => [Number(l.id), l]));

    // RESULTADO VISTO NA COLETA (25/09): depois do pregão o lote SOME da API (medido: 827 de 830),
    // então a apuração não tem o que ler depois. Mas enquanto ele ainda aparece, a própria Pestana
    // diz "Vendido" — sinal explícito, custo zero. Só "Vendido" grava (Aguardando repasse/Retirado
    // não afirmam venda). Nunca grava sem_lance: sumir da API não prova nada.
    const vendidosVistos = new Map();
    // 3) Lotes por leilão (fetch same-origin dentro da página).
    // LEILÃO QUE FALHA NÃO É LEILÃO VAZIO (06/10). Antes: `qtd=300` só na página 1 (leilão com
    // mais lotes era truncado calado) e `continue` em qualquer falha — e o sweep aposentava os lotes
    // daquele leilão como "sumiu_da_fonte" (23/09: 20 lotes com leilão futuro). Agora pagina até a
    // página vir incompleta, tenta 2× e, se ainda falhar, marca a coleta como PARCIAL.
    const QTD = 300;
    const falhas = [];
    // PROVA DE VIDA + MENOS CHAMADAS (15/11, #461). O /api/v2/lote responde a página de captcha da Radware depois de
    // poucas chamadas (29 de 32 leilões "não lidos" por dias seguidos), enquanto /api/v2/leilao segue aberto — e ele já
    // traz os ids de lote de cada leilão (`lotes: [443438, …]`). Então: (a) todo id listado é lote VIVO para o sweep
    // (vivosNaFonte, como o mapa do ZUK); (b) leilão cujos lotes já estão todos ativos e atualizados há < 3 dias não
    // chama o endpoint protegido — só gasta chamada quem tem lote novo ou parado. Menos chamadas, menos captcha.
    const vivosPestana = new Set();
    for (const l of imovLeiloes) for (const lid of (Array.isArray(l.lotes) ? l.lotes : [])) vivosPestana.add(`pestana_${lid}`);
    const frescos = new Set();
    {
      const desde = new Date(Date.now() - 3 * 86400000).toISOString();
      const { data: fr, error: eFr } = await supabase.from('imoveis_leilao').select('fonte_id')
        .eq('fonte', 'PESTANA').eq('ativo', true).gte('atualizado_em', desde).limit(5000);
      if (eFr) console.log(`    Pestana: sem leitura dos lotes frescos (${eFr.message}) — lê todos os leilões`);
      else for (const r of fr || []) frescos.add(r.fonte_id);
    }
    let pulados = 0;
    for (const leilao of imovLeiloes) {
      const idsDoLeilao = (Array.isArray(leilao.lotes) ? leilao.lotes : []).map((lid) => `pestana_${lid}`);
      if (idsDoLeilao.length && idsDoLeilao.every((f) => frescos.has(f))) { pulados++; continue; }
      let lotes = [];
      for (let pg = 1; pg <= 20; pg++) {
        const pagina = await paginaLotesPestana(page, leilao.id, pg, QTD);
        // 13/12: a Radware corta no meio (leilão 6493 caiu na p18) e o `lotes = null` jogava fora as 17 páginas já
        // lidas. Fica o que foi lido; a falha continua contada (coleta parcial) e os lotes não lidos seguem vivos pela
        // lista de leilões (`vivosPestana`), então o sweep não os aposenta.
        if (!Array.isArray(pagina)) { falhas.push(`leilão ${leilao.id} p${pg} (${pagina})`); break; }
        lotes.push(...pagina);
        if (pagina.length < QTD) break;
        await new Promise(r => setTimeout(r, 400));
      }
      for (const lote of lotes) {
        if (lote && lote.situacaoId != null && Number(lote.situacaoId) !== 1) continue; // só Disponível
        // 25/09 (recon-pestana-resultado): "Vendido" e "Aguardando repasse" vêm com situacaoId=1 —
        // o filtro acima deixava lote JÁ VENDIDO entrar como disponível. O texto de `status` é o que
        // a própria Pestana mostra; "Em pregão" continua (está acontecendo agora).
        if (lote && /^\s*vendid/i.test(String(lote.status || '')) && lote.id != null) {
          vendidosVistos.set(`pestana_${lote.id}`, Number(lote.valor) > 0 ? Number(lote.valor) : null);
        }
        if (lote && /vendid|repasse|retirad|arrematad|suspens|cancelad/i.test(String(lote.status || ''))) continue;
        const row = mapLotePestana(lote, leilao, leiloesPorId);
        if (!row || !row.valor_minimo || seen.has(row.fonte_id)) continue;
        seen.add(row.fonte_id);
        imoveis.push(row);
      }
      await new Promise(r => setTimeout(r, 120));
    }
    if (vendidosVistos.size) await registrarVendidosPestana(vendidosVistos);
    console.log(`    Pestana: ${pulados} leilão(ões) sem lote novo nem parado — não consultados · ${vivosPestana.size} lote(s) vivos pela lista de leilões`);
    if (vivosPestana.size) imoveis.vivosNaFonte = vivosPestana;
    if (falhas.length) {
      console.log(`    ⚠️ Pestana: coleta PARCIAL — ${falhas.length} leilão(ões) não lidos: ${falhas.slice(0, 5).join('; ')}`);
      imoveis.coletaParcial = `PESTANA: ${falhas.length} leilão(ões) não lidos`;
    }
  } finally { await page.close().catch(() => {}); }
  console.log(`    Pestana: ${imoveis.length} imóveis mapeados`);
  return imoveis;
}

// PESTANA — VEÍCULOS (21/10, pedido do dono: "faça todos os veículos"). Mesma API, mesmo mapeador
// (modo tipoBem=421) e a conversão única para veiculos_leilao (lib/veiculo-do-lote.mjs: pátio pelo
// classificador único, bem com o executado nunca gravado). A maior parte da agenda da Pestana é de
// veículo — retomados, seguradoras, liquidação — e nada disso entrava: o filtro só aceitava 462.
async function scraperPestanaVeiculos(browser) {
  console.log('  Pestana Leilões (veículos) — API /api/v2 (tipoBem 421)...');
  const page = await browser.newPage();
  const veiculos = [];
  const motivos = new Map();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
    try { await page.goto(`${PESTANA_BASE}/lotes/veiculos`, { waitUntil: 'domcontentloaded', timeout: 45000 }); }
    catch (e) { console.log(`    Pestana veículos: goto (${String(e.message).slice(0, 35)})`); }
    await new Promise(r => setTimeout(r, 4000));
    let leiloes = null;
    for (let tentativa = 1; tentativa <= 3 && !Array.isArray(leiloes); tentativa++) {
      if (tentativa > 1) await new Promise(r => setTimeout(r, 3000 * tentativa));
      leiloes = await page.evaluate(async () => {
        try { const r = await fetch('/api/v2/leilao', { headers: { Accept: 'application/json' } }); return r.ok ? await r.json() : null; }
        catch (e) { return null; }
      }).catch(() => null);
    }
    if (!Array.isArray(leiloes)) { console.log('    Pestana veículos: /api/v2/leilao sem lista após 3 tentativas'); veiculos.coletaParcial = 'PESTANA veículos: lista de leilões não veio'; return veiculos; }
    const agora = Date.now();
    // Só leilão com veículo E ainda por acontecer (há leilões de 2018 na lista).
    const alvo = leiloes.filter(l => Array.isArray(l.subTipoBens) && l.subTipoBens.some(s => Number(s.tipoBem) === PESTANA_TIPOBEM_VEICULO)
      && (!l.data || Date.parse(l.data) > agora - 86400000));
    const leiloesPorId = new Map(leiloes.filter(l => l && l.id != null).map(l => [Number(l.id), l]));
    console.log(`    Pestana veículos: ${alvo.length}/${leiloes.length} leilões com veículos por vir`);
    const QTD = 300;
    const falhas = [];
    const seen = new Set();
    const vendidosVeic = new Map();
    for (const leilao of alvo) {
      let lotes = [];
      for (let pg = 1; pg <= 20; pg++) {
        const pagina = await paginaLotesPestana(page, leilao.id, pg, QTD);
        if (!Array.isArray(pagina)) { falhas.push(`leilão ${leilao.id} p${pg} (${pagina})`); lotes = null; break; }
        lotes.push(...pagina);
        if (pagina.length < QTD) break;
        // 13/12: sem pausa entre páginas (os imóveis têm 400 ms) e 5 leilões caíam na captcha da Radware toda rodada.
        await new Promise(r => setTimeout(r, 400));
      }
      if (!Array.isArray(lotes)) continue;
      for (const lote of lotes) {
        if (lote && lote.situacaoId != null && Number(lote.situacaoId) !== 1) continue; // só Disponível
        // "Vendido" vem com situacaoId=1 (recon 25/09): é o único momento em que a Pestana diz o resultado.
        if (lote && /^\s*vendid/i.test(String(lote.status || '')) && lote.id != null) {
          vendidosVeic.set(`pestana_veic_${lote.id}`, Number(lote.valor) > 0 ? Number(lote.valor) : null);
        }
        if (lote && /vendid|repasse|retirad|arrematad|suspens|cancelad/i.test(String(lote.status || ''))) continue;
        const imo = mapLotePestana(lote, leilao, leiloesPorId, { tipoBem: PESTANA_TIPOBEM_VEICULO });
        if (!imo || seen.has(lote.id)) continue;
        seen.add(lote.id);
        const { row, motivo } = veiculoDoLote(imo, { id: String(lote.id), fonte: 'PESTANA' });
        if (!row || motivo) { motivos.set(motivo, (motivos.get(motivo) || 0) + 1); continue; }
        veiculos.push(row);
      }
      await new Promise(r => setTimeout(r, 400));
    }
    if (vendidosVeic.size) await registrarVendidosPestana(vendidosVeic, 'veiculos_leilao');
    if (falhas.length) veiculos.coletaParcial = `PESTANA veículos: ${falhas.length} leilão(ões) não lidos`;
  } finally { await page.close().catch(() => {}); }
  console.log(`    Pestana veículos: ${veiculos.length} mapeados${[...motivos].map(([m, n]) => ` · ${m}: ${n}`).join('')}`);
  return veiculos;
}

// ─── BIASI LEILÕES ────────────────────────────────────────────────────────────
// Server-rendered ASP.NET, SEM API JSON (todos os GetLotes dão 404).
// Estrutura do card (a mesma em toda listagem do site):
//   a.leilao-lote[data-id] href=/sale/detail?id=X · .card-title="Lote em … - Cidade/UF"
//   · .card-img-cover bg=cdn-biasi.blueintra.com/images/lot/… · "R$ …" (Valor Inicial)
// ESTRATÉGIA (2 camadas, após a regressão 369→173→26 de 07/2026):
//   1) PREFERIDA — listagem de imóveis paginada por URL (?pagina=N): determinística, sem
//      depender da vitrine ROTATIVA da home nem do clique-AJAX (os dois pontos frágeis que
//      regrediram). Reusa o MESMO card → qualidade idêntica; se a página não tiver o card,
//      volta VAZIA e caímos na camada 2 (nunca grava lote de baixa qualidade — safe-by-constr.).
//   2) FALLBACK — home (/leilao/{id}/…) → páginas do leilão por clique. Dedup POR LEILÃO
//      (a versão anterior usava um Set GLOBAL: um leilão travado abortava os demais) + nº de
//      páginas derivado de `total`/`limit`.
const BIASI_BASE = 'https://www.biasileiloes.com.br';

function mapLoteBiasi(l) {
  const title = String(l.title || '').replace(/\s+/g, ' ').trim();
  const { cidade, uf, bairro } = cidadeBairroDoTitulo(title);
  const valor = parseBRL(l.price || '');
  const foto = l.img && /^https?:\/\//.test(l.img) ? l.img : null;
  const detalhe = `${BIASI_BASE}/sale/detail?id=${l.id}`;
  return {
    fonte: 'BIASI',
    fonte_id: `biasi_${l.id}`,
    titulo: (title || `Lote ${l.id}`).slice(0, 180),
    tipo: normalizarTipo(title),
    modalidade: 'extrajudicial',
    estado: /^[A-Z]{2}$/.test(uf) ? uf : '',
    cidade: cidade ? toTitleCase(cidade) : '',
    bairro: bairro ? toTitleCase(bairro) : '',
    endereco: '',
    valor_avaliacao: 0,
    valor_minimo: valor,
    area_m2: 0,
    descricao: title.slice(0, 500),
    link_edital: detalhe,
    url_lote: detalhe,
    link_foto: foto,
    leiloeiro: 'Biasi Leilões',
    data_leilao: null,
    forma_pagamento: 'a_vista',
  };
}

// Extrai os cards de lote do DOM da página atual (leilão OU listagem agregada — o card
// `a.leilao-lote` é o mesmo em ambas; sem exigir o container #leilao-lista-lote, a mesma
// função serve as duas estratégias mantendo a MESMA qualidade de parse).
function biasiParsePagina(page) {
  return page.evaluate(() => {
    const out = [];
    document.querySelectorAll('a.leilao-lote[data-id]').forEach((a) => {
      const id = a.getAttribute('data-id');
      if (!id) return;
      const title = (a.querySelector('.card-title')?.textContent || '').replace(/\s+/g, ' ').trim();
      // Card de 2 praças (14/12): "1º Leilão" vencido vem dentro de `.expired`; o valor que vale é o da praça que NÃO
      // venceu. O 1º "R$" do texto era o da praça vencida (Aparecida de Goiânia: 293.295,30 no lugar de 282.111,02).
      const vigente = [...a.querySelectorAll('.price-line-2-pracas')].find((el) => !el.closest('.expired'));
      const pm = (vigente?.textContent || a.textContent || '').match(/R\$\s*([\d.]+,\d{2})/);
      // Capa (14/12): o site trocou o `background:url(...)` por `<img class="card-img-cover" src>` em meados de 11/2026 —
      // a foto caiu de 100% para 5% do acervo. Lê os dois formatos.
      const cover = a.querySelector('.card-img-cover');
      const bg = cover ? (cover.getAttribute('style') || '') : '';
      const src = cover ? (cover.getAttribute('src') || cover.getAttribute('data-src') || '') : '';
      const img = (/^https?:\/\//.test(src) ? src : null) || (bg.match(/url\(([^)'"]+)/) || [])[1] || null;
      out.push({ id, title, price: pm ? pm[1] : null, img });
    });
    return out;
  }).catch(() => []);
}

async function scraperBiasi(browser) {
  console.log('  Biasi Leilões — listagem agregada (?pagina) + fallback home→leilões...');
  const page = await browser.newPage();
  const bens = new Map();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });

    // ── ESTRATÉGIA 1: listagem agregada /lotes/imoveis/pesquisa, paginada por CLIQUE ──
    // Recon 30/07 (Round 34, debug_fetch ofv34-biasi-*): o site IGNORA `?pagina=` (a
    // listagem pagina por clique AJAX em .nav-paging) e /lotes/imoveis é rota MORTA
    // (404 ASP.NET) — o loop antigo por URL colhia no máximo a página 1 (48 lotes) e a
    // fonte vivia do fallback rotativo da home (por isso a oscilação 26→96→206). Agora:
    // carrega a pesquisa 1x, lê total/limit de #leilao-lista-lote (206/48 no recon) e
    // pagina por clique — o MESMO mecanismo já validado no fallback abaixo.
    try {
      await page.goto(`${BIASI_BASE}/lotes/imoveis/pesquisa`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await new Promise(r => setTimeout(r, 1800));
      const meta = await page.evaluate(() => {
        const el = document.getElementById('leilao-lista-lote');
        return { total: Number((el && el.getAttribute('total')) || 0), limit: Number((el && el.getAttribute('limit')) || 48) };
      }).catch(() => ({ total: 0, limit: 48 }));
      const paginas = meta.total > 0 ? Math.min(40, Math.ceil(meta.total / (meta.limit || 48))) : 1;
      let ultimoPrimeiro = null, semAvanco = 0;
      for (let p = 1; p <= paginas; p++) {
        if (p > 1) {
          const clicked = await page.evaluate((idx) => {
            const byIdx = document.querySelector(`.nav-paging a[index="${idx}"]`);
            const next = byIdx || document.querySelector('.nav-paging a[rel="next"], .nav-paging a.next, .nav-paging li.next a');
            if (next) { next.click(); return true; }
            return false;
          }, p).catch(() => false);
          if (!clicked) break;
          await new Promise(r => setTimeout(r, 2500)); // espera o AJAX re-renderizar
        }
        const lotes = await biasiParsePagina(page);
        const primeiro = lotes[0]?.id || null;
        if (!lotes.length || (primeiro && primeiro === ultimoPrimeiro)) { if (++semAvanco >= 2) break; else continue; }
        semAvanco = 0; ultimoPrimeiro = primeiro;
        for (const l of lotes) { if (l.id && !bens.has(l.id)) bens.set(l.id, l); }
      }
    } catch (e) { console.log(`    Biasi listagem agregada: ${String(e.message).slice(0, 60)}`); }
    console.log(`    Biasi: ${bens.size} lotes via listagem agregada`);

    // ── ESTRATÉGIA 2 (fallback): home → leilões → páginas por clique ────────────────
    // Só se a agregada veio fraca. Dedup POR LEILÃO (corrige o abort global da versão
    // anterior) e nº de páginas por `total`/`limit`; para quando a página não avança.
    if (bens.size < 60) {
      let auctions = [];
      try {
        await page.goto(`${BIASI_BASE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await new Promise(r => setTimeout(r, 2500));
        auctions = await page.evaluate(() => {
          const map = new Map();
          document.querySelectorAll('a[href*="/leilao/"]').forEach((a) => {
            const h = a.getAttribute('href') || '';
            const mm = h.match(/\/leilao\/(\d+)\//);
            if (mm) map.set(mm[1], h.startsWith('http') ? h : `https://www.biasileiloes.com.br${h}`);
          });
          return [...map.values()];
        });
      } catch (e) { console.log(`    Biasi home: ${String(e.message).slice(0, 50)}`); }
      console.log(`    Biasi (fallback): ${auctions.length} leilões na home`);

      for (const url of auctions) {
        try {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
          await new Promise(r => setTimeout(r, 1500));
          const meta = await page.evaluate(() => {
            const el = document.getElementById('leilao-lista-lote');
            return { total: Number((el && el.getAttribute('total')) || 0), limit: Number((el && el.getAttribute('limit')) || 48) };
          }).catch(() => ({ total: 0, limit: 48 }));
          const paginas = meta.total > 0 ? Math.min(25, Math.ceil(meta.total / (meta.limit || 48))) : 25;
          const seen = new Set();               // dedup POR LEILÃO (não global)
          let ultimoPrimeiro = null, semAvanco = 0;
          for (let p = 1; p <= paginas; p++) {
            if (p > 1) {
              const clicked = await page.evaluate((idx) => {
                const byIdx = document.querySelector(`.nav-paging a[index="${idx}"]`);
                const next = byIdx || document.querySelector('.nav-paging a[rel="next"], .nav-paging a.next, .nav-paging li.next a');
                if (next) { next.click(); return true; }
                return false;
              }, p).catch(() => false);
              if (!clicked) break;
              await new Promise(r => setTimeout(r, 2500)); // espera o AJAX re-renderizar
            }
            const lotes = await biasiParsePagina(page);
            const primeiro = lotes[0]?.id || null;
            // "não avançou" = página vazia OU o 1º lote repetiu (clique não paginou de fato).
            if (!lotes.length || (primeiro && primeiro === ultimoPrimeiro)) { if (++semAvanco >= 2) break; else continue; }
            semAvanco = 0; ultimoPrimeiro = primeiro;
            for (const l of lotes) { if (l.id && !seen.has(l.id)) { seen.add(l.id); bens.set(l.id, l); } }
          }
        } catch { /* leilão a leilão; nunca derruba o scrape */ }
        await new Promise(r => setTimeout(r, 150));
      }
    }
  } finally { await page.close().catch(() => {}); }

  const imoveis = [];
  for (const l of bens.values()) {
    const row = mapLoteBiasi(l);
    if (row && row.valor_minimo) imoveis.push(row);
  }
  console.log(`    Biasi: ${imoveis.length} imóveis mapeados (${bens.size} lotes colhidos)`);
  return imoveis;
}

// ─── WEBLEILÕES (webleiloes.com.br) ───────────────────────────────────────────
// Server-rendered. Listagens: /imoveis, /busca?categoria=imoveis, /leiloes (mix).
// Cada lote é um link /oferta/{leilao|venda-direta}/imoveis/{categoria}/{n}/id-{id}/{slug}.
// Extração robusta: a partir de cada link de lote, sobe ao card e lê texto/foto; o
// tipo/cidade/UF saem do texto e da URL. edital/matrícula na página de detalhe →
// enriquecerDocumentosLote vasculha.
const WEBLEILOES_BASE = 'https://www.webleiloes.com.br';

// Cidade/UF de "Cidade, UF" ou "Cidade/UF" — pega o ÚLTIMO par (o alt termina em
// "…, Cidade/UF") e ignora ruído antes. Retorna {cidade, uf} ou vazio.
function cidadeUfWL(txt) {
  const s = String(txt || '');
  let cidade = '', uf = '';
  const re = /([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'.\- ]{1,38}?)\s*[,/]\s*([A-Z]{2})\b/g;
  let m, ult = null;
  while ((m = re.exec(s))) ult = m;
  if (ult) { cidade = ult[1].replace(/\s+/g, ' ').trim(); uf = ult[2]; }
  return { cidade, uf };
}

// O mapeador do card de IMÓVEL saiu daqui em 07/10, quando o site trocou rota, URL e card de
// uma vez: hoje é `mapaCardWebLeiloes` (scripts/lib/webleiloes-lote.mjs), puro e testado com
// card real (npm run testar:webleiloes).

// HASTAPÚBLICA — SITE NOVO (02/12): agenda, lotes e detalhe pela API JSON do próprio site.
// O site foi refeito por volta de 28/11: a agenda deixou de ter `/leilao/painel/<id>` e a página `/leilao/<id>` não traz
// mais os cartões — o coletor antigo achou "0 leilões na agenda" por 5 dias seguidos (o sweep não desligou ninguém porque
// gravou < 3, então os 110 lotes ficaram parados, com preço e data de 27/11). Formato da API, medições e a prova de que o
// `fonte_id` continua o mesmo: cabeçalho de `montarLoteApiHasta` em lib/hastapublica-parse.mjs.
// As chamadas saem de DENTRO da página do site (mesma origem): o navegador já passou pelo que o site exigir para abrir a
// home, e a API responde como responde ao próprio front.
export async function scraperHastaPublica(browser) {
  console.log('  HastaPública — agenda → lotes → detalhe pela API JSON do site...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  // Lê JSON da API do site; falha LANÇA com o motivo (HTTP, corpo que não é JSON, `success:false`) — nunca vira lista vazia.
  const api = async (caminho) => {
    const r = await page.evaluate(async (u) => {
      try {
        const x = await fetch(u, { headers: { Accept: 'application/json' } });
        const t = await x.text();
        return { status: x.status, t };
      } catch (e) { return { status: 0, t: '', erro: String((e && e.message) || e) }; }
    }, caminho);
    if (r.status !== 200) throw new Error(`${caminho}: ${r.erro || `HTTP ${r.status}`}`);
    let j;
    try { j = JSON.parse(r.t); } catch { throw new Error(`${caminho}: resposta não é JSON (${r.t.slice(0, 60).replace(/\s+/g, ' ')})`); }
    if (j && j.success === false) throw new Error(`${caminho}: success=false (${String(j.error || '').slice(0, 80)})`);
    return j;
  };
  const RE_IMOVEL = /im[óo]vel|terreno|apartamento|\bcasa\b|s[íi]tio|ch[áa]cara|fazenda|galp[ãa]o|sala comercial|\bloja\b|[áa]rea constru|direitos?\s+d[eo]\s+im[óo]vel|pr[ée]dio|gleba|matr[íi]cula/i;
  const ehImovel = (t) => RE_IMOVEL.test(t);
  const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

  try {
    await page.goto(`${HASTA_BASE}/agenda/completa`, { waitUntil: 'networkidle2', timeout: 45000 });

    // 1) AGENDA. Página que falha derruba a coleta inteira: agenda pela metade faria o sweep desligar a outra metade.
    const leiloes = new Map();
    let declarados = null;
    for (let p = 1; p <= 20; p++) {
      const j = await api(urlAgendaHasta(p));
      const dados = Array.isArray(j?.data) ? j.data : null;
      if (!dados) throw new Error(`agenda página ${p}: sem "data" na resposta`);
      if (j.pagination?.total != null) declarados = Number(j.pagination.total);
      for (const l of dados) if (l?.id_leilao && !leiloes.has(l.id_leilao)) leiloes.set(l.id_leilao, l);
      const totalPaginas = Number(j.pagination?.totalPages || 0);
      if (!dados.length || (totalPaginas && p >= totalPaginas)) break;
      await pausa(200);
    }
    console.log(`    HastaPública: ${leiloes.size} leilões na agenda${declarados != null ? ` (o site declara ${declarados})` : ''}`);
    if (!leiloes.size) throw new Error('agenda respondeu e veio vazia — formato da API mudou?');

    // 2) LOTES de cada leilão + 3) DETALHE só dos candidatos a imóvel (categoria, avaliação, descrição longa, endereço).
    const imoveis = [];
    const fora = {};
    const protegidos = [];
    const motivosProt = [];
    const proteger = (id, motivo) => { protegidos.push(`hastapublica_${id}_`); motivosProt.push(`${id}: ${motivo}`); };
    let detalhesFalhos = 0;
    for (const [id, leilao] of leiloes) {
      let lotes = [];
      try {
        for (let p = 1; p <= 30; p++) {
          const j = await api(urlLotesHasta(id, p));
          const dados = Array.isArray(j?.data) ? j.data : null;
          if (!dados) throw new Error(`lotes página ${p}: sem "data"`);
          lotes.push(...dados);
          const totalPaginas = Number(j.pagination?.totalPages || 0);
          if (!dados.length || !totalPaginas || p >= totalPaginas) break;
          await pausa(150);
        }
      } catch (e) {
        // Leilão que não foi lido não é leilão que sumiu (26/10): protege do sweep e segue.
        proteger(id, String(e?.message || e).slice(0, 80));
        continue;
      }
      for (const lote of lotes) {
        // Detalhe só para quem PODE ser imóvel e está aberto — economiza ~2/3 das chamadas (agenda tem veículo e diversos).
        let detalhe = null;
        const previa = montarLoteApiHasta({ leilao, lote, detalhe: null, ehImovel });
        if (previa.row || previa.fora === 'não é imóvel') {
          if (previa.row || RE_IMOVEL.test(`${leilao.titulo} ${leilao.descricao}`)) {
            try { detalhe = (await api(urlDetalheHasta(lote.id)))?.data || null; }
            catch (e) { detalhesFalhos++; if (detalhesFalhos <= 5) console.log(`    HastaPública lote ${lote.id}: detalhe falhou (${String(e?.message || e).slice(0, 80)}) — segue sem descrição longa`); }
            await pausa(120);
          }
        }
        const r = detalhe ? montarLoteApiHasta({ leilao, lote, detalhe, ehImovel }) : previa;
        if (r.row) {
          r.row.tipo = normalizarTipo(`${detalhe?.sub_categoria || ''} ${r.row.titulo}`);
          r.row.cidade = toTitleCase(r.row.cidade);
          imoveis.push(r.row);
        } else fora[r.fora] = (fora[r.fora] || 0) + 1;
      }
      await pausa(150);
    }
    if (protegidos.length) { imoveis.sweepProtegidos = protegidos; imoveis.tenantsParciais = `${protegidos.length} leilão(ões) não lidos — ${motivosProt.slice(0, 6).join('; ')}`; }
    console.log(`    HastaPública: ${imoveis.length} imóveis de ${leiloes.size} leilões · fora: ${Object.entries(fora).map(([k, v]) => `${v} ${k}`).join(', ') || 'nenhum'}${detalhesFalhos ? ` · ${detalhesFalhos} detalhe(s) sem resposta` : ''}${protegidos.length ? ` · ${protegidos.length} leilão(ões) PROTEGIDOS do sweep: ${motivosProt.slice(0, 6).join('; ')}` : ''}`);
    return imoveis;
  } finally {
    await page.close().catch(() => {});
  }
}

// API PÚBLICA (22/12). O site virou app Next.js entre 20 e 21/12 e `/imoveis` passou a servir só a
// casca da busca: o leitor de cards achava ZERO com HTTP 200 e a fonte congelou em 167 ativos. Os
// lotes vêm agora de JSON (scripts/lib/webleiloes-lote.mjs, `mapaApiWebLeiloes`), sem navegador.
// Erro de API LANÇA (não vira "lista vazia"): HTTP não-2xx e corpo que não é a busca esperada.
const pausaWL = (ms) => new Promise((r) => setTimeout(r, ms));
async function jsonWebLeiloes(caminho) {
  const r = await fetch(`${API_WL}${caminho}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', 'Accept-Language': 'pt-BR,pt;q=0.9' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} em ${caminho}`);
  return r.json();
}

// Lê a busca paginada de uma categoria. Para no `paginas` que a própria API declara (teto 30).
async function buscaApiWebLeiloes(categoria) {
  const lotes = new Map();
  let total = 0, paginas = 1;
  for (let pagina = 1; pagina <= Math.min(paginas, 30); pagina++) {
    const j = await jsonWebLeiloes(`/busca?categoria=${categoria}${pagina > 1 ? `&pagina=${pagina}` : ''}`);
    if (!j || !Array.isArray(j.lotes)) throw new Error(`busca ${categoria} p${pagina}: resposta sem "lotes"`);
    total = Number(j.total) || total;
    paginas = Number(j.paginas) || paginas;
    for (const l of j.lotes) if (l?.codigo && l.categoria === categoria && !lotes.has(l.codigo)) lotes.set(l.codigo, l);
    await pausaWL(200);
  }
  return { lotes: [...lotes.values()], total };
}

// Detalhe de cada lote (descrição longa e documentos). Falha de UM lote não derruba a coleta: o
// lote segue com os dados da busca, e o número de falhas vai para o log.
async function detalhesApiWebLeiloes(lotes, rotulo) {
  const porId = new Map();
  let falhas = 0, primeiro = '';
  for (const l of lotes) {
    try { porId.set(l.id, await jsonWebLeiloes(`/lotes/${l.id}`)); }
    catch (e) { falhas++; if (!primeiro) primeiro = String(e?.message || e).slice(0, 80); }
    await pausaWL(150);
  }
  if (falhas) console.log(`    ${rotulo}: ${falhas} detalhe(s) sem resposta (1º: ${primeiro}) — seguem com os dados da busca`);
  return porId;
}

async function scraperWebLeiloes() {
  console.log('  WebLeilões — API pública /busca?categoria=imoveis (site novo de 21/12)...');
  const { lotes, total } = await buscaApiWebLeiloes('imoveis');
  console.log(`    WebLeilões: ${lotes.length} lotes na busca${total ? ` de ${total} declarados` : ''}`);
  const det = await detalhesApiWebLeiloes(lotes, 'WebLeilões');
  const imoveis = lotes.map((l) => mapaApiWebLeiloes(l, det.get(l.id))).filter((im) => im && (im.valor_minimo > 0 || (im.cidade && im.estado)));
  const { descartadas } = descartarFotoGenerica(imoveis);
  if (descartadas) console.log(`    WebLeilões: ${descartadas} foto(s) genérica(s) "sem foto" descartadas (mesmo arquivo em 2+ lotes)`);
  // O site DIZ quantos tem. Se o que saiu daqui for bem menos, é regressão silenciosa.
  if (total && imoveis.length < total * 0.8) {
    console.log(`    ⚠️ WebLeilões: ${imoveis.length} de ${total} itens declarados pelo site`);
    imoveis.coletaParcial = `${imoveis.length} de ${total} itens declarados`;
  }
  imoveis.declarados = total;
  console.log(`  ✅ WebLeilões: ${imoveis.length} imóveis (${imoveis.filter((i) => i.anexos?.length).length} com documento)`);
  return imoveis;
}

// O SITE RENUMEROU OS MESMOS IMÓVEIS (07/10). A gleba de Sorocaba era `id-2146` na rota antiga
// (/oferta/leilao/imoveis/…) e é `-25884` na nova; a casa de Piracicaba, 2172 → 25934. Como o
// fonte_id é o id do site, a rodada nova grava linhas NOVAS e as antigas ficam ativas — o
// mesmo imóvel duas vezes na vitrine, uma delas com link que o site não serve mais. O sweep
// geral não resolve: ele só roda com > 50 gravados, e o site inteiro hoje tem 49 lotes.
// Aposenta SÓ o que tem a URL do formato antigo (`/oferta/`, que não aparece em nenhum dos 243
// links da página nova) e SÓ depois de provar no banco que a rodada nova está gravada e ativa —
// senão a fonte zera. Quando não houver mais linha antiga, isto não faz nada.
async function aposentarRotaAntigaWebLeiloes(imoveis) {
  if (!imoveis.length || imoveis.coletaParcial) return;
  const ids = imoveis.map((i) => i.fonte_id);
  const { count: novos, error: eNovos } = await supabase.from('imoveis_leilao')
    .select('id', { count: 'exact', head: true })
    .eq('fonte', 'WEBLEILOES').eq('ativo', true).in('fonte_id', ids);
  if (eNovos) { console.error(`  WebLeilões: não consegui conferir a rodada nova (${eNovos.message}) — rota antiga mantida`); return; }
  if ((novos || 0) < imoveis.length * 0.8) {
    console.error(`  🛑 WebLeilões: só ${novos ?? 0} de ${imoveis.length} lotes novos estão ativos no banco — rota antiga mantida`);
    return;
  }
  // `.select()` é a prova do que mudou: update que não alcança nada devolve error null.
  const { data: aposentados, error } = await supabase.from('imoveis_leilao')
    .update({ ativo: false, suprimido_motivo: 'renumerado_pela_fonte' })
    .eq('fonte', 'WEBLEILOES').eq('ativo', true).like('url_lote', '%/oferta/%')
    .select('fonte_id');
  if (error) console.error(`  Erro ao aposentar a rota antiga do WebLeilões: ${error.message}`);
  else if (aposentados?.length) console.log(`  🔻 WebLeilões: ${aposentados.length} lotes da numeração antiga aposentados (renumerado_pela_fonte)`);
}

// ─── WEBLEILÕES — VEÍCULOS (piloto, 13/09) ─────────────────────────────────────
// Confirmado ao vivo (recon-veiculos-4fontes.mjs, 13/09): `categoria=imoveis`/`categoria=
// veiculos` NÃO filtram nada no servidor (as duas devolvem o mesmo catálogo misto) — quem
// filtra de verdade é `tipo=Veículos` (100% dos 20 resultados vieram com "/veiculos/" no
// href, 0 com "/imoveis/"). Por isso o path aqui é DIFERENTE do de imóvel, não uma cópia com
// "imoveis"→"veiculos" no meio da URL.
function mapLoteWebLeiloesVeiculo(l, detalhe = null) {
  const url = String(l.href || '').startsWith('http') ? l.href : `${WEBLEILOES_BASE}${l.href}`;
  const pm = String(l.texto || '').match(/R\$\s*([\d.]+,\d{2})/);
  const valor = pm ? parseBRL(pm[1]) : 0;
  const dm = String(l.descPct || l.texto || '').match(/(\d{1,3})\s*%/);
  const desc = dm ? Math.min(99, Math.max(0, Number(dm[1]))) : 0;
  const avaliacao = (desc > 0 && desc < 100 && valor > 0) ? Math.round(valor / (1 - desc / 100)) : null;
  let { cidade, uf } = cidadeUfWL(l.local);
  if (!uf) ({ cidade, uf } = cidadeUfWL(l.alt));
  if (!uf) { const ms = url.match(/-([a-z\- ]+)-([a-z]{2})(?:$|[/?#])/i); if (ms) { cidade = toTitleCase(ms[1].replace(/-/g, ' ')); uf = ms[2].toUpperCase(); } }
  const titulo = (String(l.alt || '').replace(/\s+/g, ' ').trim() || `Veículo WebLeilões${cidade ? ' em ' + cidade : ''}`).slice(0, 180);
  const descricao = String(l.alt || l.texto || '').slice(0, 500);
  const textoCompleto = `${titulo} ${descricao}`;
  // Pátio recebe TAMBÉM o texto da página de detalhe — mesmo motivo do ajuste da Suporte
  // (13/09). Isolado: só entra aqui, nunca em `textoCompleto` (marca/ano/placa/km).
  const textoDetalhe = detalhe?.texto || '';
  const { status: statusPatio, motivo: statusPatioMotivo } = classificarPatio(textoDetalhe ? `${textoCompleto} ${textoDetalhe}` : textoCompleto);
  const anoMatch = textoCompleto.match(REGEX_ANO);
  const modalidade = /venda-direta/.test(String(l.href)) ? 'venda_direta'
    : (/\bextrajudicial\b/i.test(l.texto || '') ? 'extrajudicial'
    : (/\bjudicial\b/i.test(l.texto || '') ? 'judicial' : 'nao_identificado'));
  const foto = l.img && /^https?:\/\//.test(l.img) ? l.img : null;
  return {
    fonte: 'WEBLEILOES', fonte_id: `webleiloes_veic_${l.id}`, leiloeiro: 'WebLeilões',
    titulo, descricao,
    marca: textoCompleto.match(MARCAS_VEICULO)?.[0]?.toUpperCase() ?? null,
    tipo_veiculo: classificarTipoVeiculo(textoCompleto),
    modelo: null,
    ano_fabricacao: anoMatch?.[1] ? Number(anoMatch[1]) : null,
    ano_modelo: anoMatch?.[2] ? Number(anoMatch[2]) : null,
    placa: textoCompleto.match(REGEX_PLACA)?.[1]?.toUpperCase().replace(/\s/g, '') ?? null,
    km: textoCompleto.match(REGEX_KM)?.[1] ? Number(textoCompleto.match(REGEX_KM)[1].replace(/\./g, '')) : null,
    valor_minimo: valor,
    valor_avaliacao: avaliacao,
    desconto_percentual: descontoPercentualVeiculo(valor, avaliacao),
    modalidade,
    estado: /^[A-Z]{2}$/.test(uf) ? uf : null,
    cidade: cidade ? toTitleCase(cidade) : null,
    link_lote: url,
    fotos: foto ? [foto] : [],
    anexos: detalhe?.anexos,
    forma_pagamento: 'a_vista',
    data_leilao: null,
    status_patio: statusPatio,
    status_patio_motivo: statusPatioMotivo,
    motor_alerta: REGEX_MOTOR_ALERTA.test(textoCompleto) || null,
    ipva_situacao: (textoCompleto.match(REGEX_IPVA)?.[1] || '').toUpperCase() || null,
    ativo: true,
    raw: l,
    atualizado_em: new Date().toISOString(),
  };
}

async function scraperWebLeiloesVeiculos() {
  // API PÚBLICA (22/12), o mesmo caminho dos imóveis — ver jsonWebLeiloes. O `codigo` da API é o
  // número em que a URL antiga terminava, então o fonte_id (`webleiloes_veic_<codigo>`) não muda.
  console.log('  WebLeilões (veículos) — API pública /busca?categoria=veiculos...');
  const { lotes, total } = await buscaApiWebLeiloes('veiculos');
  const lista = lotes.filter((l) => !/sucata|pe[çc]as|m[áa]quina|trator|embarca|aeronave/i.test(`${l.subcategoria || ''} ${l.titulo || ''}`));
  console.log(`    WebLeilões veículos: ${lista.length} de ${lotes.length} na busca${total ? ` (${total} declarados)` : ''}`);
  const det = await detalhesApiWebLeiloes(lista, 'WebLeilões veículos');
  const veiculos = lista.map((l) => {
    const d = det.get(l.id) || null;
    const pr = pracasApiWebLeiloes(l);
    const valor = Number(l.valorInicial) || 0;
    const cidade = toTitleCase(String(l.cidade || ''));
    const uf = String(l.uf || '').toUpperCase();
    const base = mapLoteWebLeiloesVeiculo({
      href: urlLoteApiWebLeiloes(l), id: l.codigo, local: cidade && uf ? `${cidade}/${uf}` : '',
      alt: `${l.titulo || ''}${d?.descricao ? ` ${d.descricao}` : ''}`.slice(0, 500),
      img: l.imagem?.full ? `${WEBLEILOES_BASE}${l.imagem.full}` : '',
      texto: `R$ ${valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} ${l.vendaDireta ? 'venda direta' : l.judicial ? 'judicial' : 'extrajudicial'}`,
      descPct: '',
    }, d ? { texto: String(d.descricao || ''), anexos: anexosApiWebLeiloes(d) } : null);
    const avaliacao = Number(l.valorAvaliacao) || null;
    return {
      ...base,
      titulo: String(l.titulo || base.titulo).replace(/\s+/g, ' ').trim().slice(0, 180),
      modalidade: l.vendaDireta ? 'venda_direta' : l.judicial ? 'judicial' : 'extrajudicial',
      valor_minimo: valor, valor_avaliacao: avaliacao,
      desconto_percentual: descontoPercentualVeiculo(valor, avaliacao),
      data_leilao: (pr.find((p) => p.n === 1) || pr[0] || {}).fim || null,
      raw: { id: l.id, codigo: l.codigo, leilaoCodigo: l.leilaoCodigo, vendedor: l.vendedor },
    };
  }).filter((v) => v.valor_minimo > 0);
  console.log(`  ✅ WebLeilões (veículos): ${veiculos.length} mapeados`);
  veiculos.aposentarRotaAntiga = veiculos.length > 0;
  return veiculos;
}

// ─── LEILÃO VIP (VIP Leilões) ─────────────────────────────────────────────────
// Server-rendered (.NET). Modelo em 2 níveis, confirmado por captura real:
//   /agenda?segmento=Imóveis   → cards .card-evento com links /evento/detalhes/{id}
//   /evento/lotes/{id}         → TODOS os anúncios (imóveis) do evento numa página
//                                (cards .card-anuncio server-rendered).
// Cada .card-anuncio: link /evento/anuncio/{slug}-{id}, foto (blob Azure direto),
// .anc-local "Cidade - UF", .anc-type, .anc-title h1 (com área), .valor-atual (R$).
const VIP_BASE = 'https://www.leilaovip.com.br';

function mapAnuncioVIP(a) {
  const titulo = String(a.titulo || '').replace(/\s+/g, ' ').trim();
  const local = String(a.local || '').replace(/local:?/i, '').replace(/\s+/g, ' ').trim();
  const lm = local.match(/^(.*?)\s*[-–]\s*([A-Za-z]{2})\s*$/);
  const cidade = lm ? lm[1].trim() : local;
  const uf = lm ? lm[2].toUpperCase() : '';
  const ext = extrairDaDescricao(titulo);
  const detalhe = a.href ? (a.href.startsWith('http') ? a.href : `${VIP_BASE}${a.href}`) : `${VIP_BASE}/agenda`;
  return {
    fonte: 'VIP',
    fonte_id: `vip_${a.id}`,
    titulo: (titulo || `Imóvel Leilão VIP ${a.id}`).slice(0, 180),
    tipo: normalizarTipo(a.tipo || titulo),
    modalidade: 'extrajudicial',
    estado: /^[A-Z]{2}$/.test(uf) ? uf : '',
    cidade: cidade ? toTitleCase(cidade) : '',
    bairro: '',
    endereco: '',
    valor_avaliacao: 0,
    valor_minimo: parseBRL(a.valor || ''),
    area_m2: ext.area_m2 || 0,
    ocupacao: ext.ocupacao || null,
    descricao: titulo.slice(0, 500),
    link_edital: detalhe,
    url_lote: detalhe,
    link_foto: a.foto && /^https?:\/\//.test(a.foto) ? a.foto : null,
    leiloeiro: 'Leilão VIP',
    data_leilao: dataVIP(a.data),
    forma_pagamento: 'a_vista',
  };
}

/**
 * dd/mm/aaaa → aaaa-mm-dd, e SÓ isso. Sem `new Date(texto)`: em `03/09/2026` o parser do
 * JavaScript entende mês 03, dia 09 — a data sairia trocada em 11 de cada 12 casos e
 * PLAUSÍVEL em todos, que é a pior combinação possível (forma nº 10 do CLAUDE.md).
 * Fora do formato → null: melhor sem data que com data errada, porque data errada expira lote
 * vivo e mantém vivo lote encerrado.
 */
function dataVIP(txt) {
  const m = String(txt || '').match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  if (!m) return null;
  const [, d, mes, ano] = m;
  const dd = Number(d), mm = Number(mes), aa = Number(ano);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  // Janela de plausibilidade: praça de 2 anos atrás ou de 3 anos à frente é erro de leitura,
  // não calendário de leilão.
  const agora = new Date().getFullYear();
  if (aa < agora - 2 || aa > agora + 3) return null;
  return `${ano}-${mes}-${d}`;
}

// Coleta comum da VIP (agenda → eventos → cards com scroll), usada por imóveis e veículos (05/10).
async function colherAnunciosVIP(browser, { segmentoQuery, rotulo }) {
  const bens = new Map();
  const DEADLINE = Date.now() + 7 * 60 * 1000;
  const page = await browser.newPage();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });

    // 1) Eventos de imóveis na agenda (server-rendered): /evento/detalhes/{id}
    let eventos = [];
    try {
      await page.goto(`${VIP_BASE}/agenda${segmentoQuery ? `?segmento=${segmentoQuery}` : ''}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await new Promise(r => setTimeout(r, 2500));
      eventos = await page.evaluate(() => {
        const set = new Set();
        document.querySelectorAll('a[href*="/evento/detalhes/"]').forEach((a) => {
          const mm = (a.getAttribute('href') || '').match(/\/evento\/detalhes\/([^/?#]+)/);
          if (mm) set.add(mm[1]);
        });
        return [...set];
      });
    } catch (e) { console.log(`    VIP agenda: ${String(e.message).slice(0, 50)}`); }
    console.log(`    VIP: ${eventos.length} eventos (${rotulo}) na agenda`);

    // 2) Cada evento: abre /evento/detalhes/{id} e ROLA para o JS renderizar os
    //    cards (Cloudflare Rocket Loader monta os anúncios no cliente — buscar o
    //    HTML cru só traz os ~8 primeiros já prontos). Parseia o DOM VIVO, onde o
    //    JS já preencheu link/título/valor/foto de todos os lotes carregados.
    for (const ev of eventos.slice(0, 80)) {
      if (Date.now() > DEADLINE) { console.log('    VIP: teto de tempo atingido'); break; }
      try {
        await page.goto(`${VIP_BASE}/evento/detalhes/${encodeURIComponent(ev)}`, { waitUntil: 'networkidle2', timeout: 45000 });
        await new Promise(r => setTimeout(r, 1500));
        // Scroll infinito: carrega os lotes restantes. Para quando estabiliza.
        let estavel = 0, prev = -1;
        for (let s = 0; s < 20 && estavel < 3; s++) {
          const n = await page.evaluate(() => document.querySelectorAll('.card-anuncio').length).catch(() => 0);
          estavel = n > prev ? 0 : estavel + 1;
          prev = n;
          try { await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); } catch { /* */ }
          await new Promise(r => setTimeout(r, 900));
        }
        // Nome do evento (05/10): é ele que diz judicial × extrajudicial (banco/financeira/seguradora/frota).
        const nomeEvento = await page.evaluate(() => (document.querySelector('h1')?.textContent || document.title || '').replace(/\s+/g, ' ').trim()).catch(() => '');
        const anuncios = await page.evaluate(() => {
          const out = [];
          document.querySelectorAll('.card-anuncio').forEach((c) => {
            const a = c.querySelector('a[href*="/evento/anuncio/"]');
            const href = a ? (a.getAttribute('href') || '') : '';
            const mm = href.match(/-(\d+)(?:[/?#].*)?$/);
            const aid = mm ? mm[1] : '';
            if (!aid) return;
            const img = c.querySelector('img.card-img-top, img');
            out.push({
              id: aid, href,
              titulo: (c.querySelector('.anc-title h1, .anc-title')?.textContent || (img && img.getAttribute('alt')) || '').trim(),
              local: (c.querySelector('.anc-local')?.textContent || '').trim(),
              tipo: (c.querySelector('.anc-type')?.textContent || '').trim(),
              valor: (c.querySelector('.valor-atual')?.textContent || '').trim(),
              // DATA E HORA DO PREGÃO (29/08). O mapeador escrevia `data_leilao: null` fixo —
              // nunca procurou —, e por isso os 93 lotes ativos do VIP nunca expiravam por prazo
              // e o gate de leilão encerrado falhava aberto neles. O recon de 29/08 mostrou a
              // marcação: `<div class="anc-row-4"><span class="anc-date">03/09/2026</span>
              // <span class="anc-hour">14:30</span></div>`. Lote de VENDA DIRETA não tem o
              // bloco — e é correto que não tenha: lá a venda é contínua, sem praça.
              data: (c.querySelector('.anc-date')?.textContent || '').trim(),
              hora: (c.querySelector('.anc-hour')?.textContent || '').trim(),
              rotulo: (c.querySelector('.anc-left-txt')?.textContent || '').replace(/\s+/g, ' ').trim(),
              foto: img ? (img.getAttribute('src') || '') : '',
            });
          });
          return out;
        }).catch(() => []);
        for (const an of anuncios) { if (an.id && !bens.has(an.id)) bens.set(an.id, { ...an, evento: nomeEvento, eventoId: ev }); }
      } catch { /* evento a evento; nunca derruba o scrape */ }
      await new Promise(r => setTimeout(r, 120));
    }
  } finally { await page.close().catch(() => {}); }

  return bens;
}

async function scraperVIP(browser) {
  console.log('  Leilão VIP — server-rendered (agenda → eventos → /evento/lotes)...');
  const bens = await colherAnunciosVIP(browser, { segmentoQuery: 'Im%C3%B3veis', rotulo: 'imóveis' });
  const seen = new Set();
  const imoveis = [];
  for (const a of bens.values()) {
    const row = mapAnuncioVIP(a);
    if (!row.valor_minimo || seen.has(row.fonte_id)) continue;
    seen.add(row.fonte_id);
    imoveis.push(row);
  }
  console.log(`    VIP: ${imoveis.length} imóveis mapeados (${bens.size} anúncios colhidos)`);
  return imoveis;
}

// ─── VIP — VEÍCULOS (05/10, pedido do dono: "VIP não está integrado") ──────────────────────────────
// Imóveis da VIP já entravam (agenda?segmento=Imóveis); veículos nunca foram pedidos — e a VIP é sobretudo
// casa de veículo. Mesma coleta (colherAnunciosVIP), segmentos de veículo achados na PRÓPRIA agenda.
// PÁTIO: regra do dono para a rede Superbid (23/09) — venda EXTRAJUDICIAL (banco, financeira, seguradora,
// frota) não tem executado → 'confirmado'. Evento JUDICIAL exige sinal textual (classificador único).
const RE_EVENTO_JUDICIAL = /judicial|\bvara\b|processo|tribunal|\btj[a-z]{2}\b|\btrt\b|execu[çc][ãa]o/i;
const RE_SEGMENTO_VEICULO = /ve[ií]cul|carro|moto|pesad|caminh|utilit|[ôo]nibus|reboque/i;

function mapVeiculoVIP(a) {
  const titulo = String(a.titulo || '').replace(/\s+/g, ' ').trim();
  const local = String(a.local || '').replace(/local:?/i, '').replace(/\s+/g, ' ').trim();
  const lm = local.match(/^(.*?)\s*[-–]\s*([A-Za-z]{2})\s*$/);
  const mm = marcaModeloAnoVIP(titulo);
  const texto = `${titulo} ${a.tipo || ''} ${a.rotulo || ''}`;
  const judicial = RE_EVENTO_JUDICIAL.test(a.evento || '');
  const patio = judicial ? classificarPatio(texto)
    : { status: 'confirmado', motivo: 'venda extrajudicial (banco/financeira/seguradora/frota) — não há executado' };
  const valor = parseBRL(a.valor || '');
  return {
    fonte: 'VIP', fonte_id: `vip_veic_${a.id}`, leiloeiro: 'Leilão VIP',
    titulo: (titulo || `Veículo Leilão VIP ${a.id}`).slice(0, 180), descricao: [titulo, a.rotulo, a.evento].filter(Boolean).join(' · ').slice(0, 500),
    marca: mm.marca, modelo: mm.modelo, ano_fabricacao: mm.ano_fabricacao, ano_modelo: mm.ano_modelo,
    tipo_veiculo: classificarTipoVeiculo(texto) || 'carro',
    placa: titulo.match(REGEX_PLACA)?.[1]?.toUpperCase().replace(/\s/g, '') ?? null,
    valor_minimo: valor || null, valor_avaliacao: null, desconto_percentual: null,
    modalidade: judicial ? 'judicial' : 'extrajudicial',
    cidade: lm ? toTitleCase(lm[1].trim()) : (local ? toTitleCase(local) : null), estado: lm ? lm[2].toUpperCase() : null,
    link_lote: a.href ? (a.href.startsWith('http') ? a.href : `${VIP_BASE}${a.href}`) : `${VIP_BASE}/agenda`,
    fotos: a.foto && /^https?:\/\//.test(a.foto) ? [a.foto] : null,
    data_leilao: dataVIP(a.data), forma_pagamento: 'a_vista',
    status_patio: patio.status, status_patio_motivo: patio.motivo,
    ativo: true, raw: { evento: a.evento || null, eventoId: a.eventoId || null, rotulo: a.rotulo || null, hora: a.hora || null },
    atualizado_em: new Date().toISOString(),
  };
}

async function scraperVIPVeiculos(browser) {
  console.log('  Leilão VIP — VEÍCULOS (agenda → segmentos de veículo → eventos)...');
  // Os segmentos vêm da PRÓPRIA agenda (o nome exato do segmento não é chutado).
  let segmentos = [];
  const page = await browser.newPage();
  try {
    await page.setUserAgent(USER_AGENT);
    await page.goto(`${VIP_BASE}/agenda`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await new Promise((r) => setTimeout(r, 2500));
    segmentos = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href*="segmento="]')]
      .map((a) => (a.getAttribute('href') || '').match(/segmento=([^&#"]+)/)?.[1]).filter(Boolean))]).catch(() => []);
  } catch (e) { console.log(`    VIP agenda (segmentos): ${String(e.message).slice(0, 60)}`); }
  finally { await page.close().catch(() => {}); }
  const deVeiculo = segmentos.filter((sg) => RE_SEGMENTO_VEICULO.test(decodeURIComponent(sg)));
  console.log(`    VIP: segmentos na agenda: ${segmentos.map((x) => decodeURIComponent(x)).join(', ') || '(nenhum)'} → veículo: ${deVeiculo.map((x) => decodeURIComponent(x)).join(', ') || '(nenhum — tenta "Veículos")'}`);
  const bens = new Map();
  for (const sg of (deVeiculo.length ? deVeiculo : ['Ve%C3%ADculos'])) {
    for (const [id, an] of await colherAnunciosVIP(browser, { segmentoQuery: sg, rotulo: decodeURIComponent(sg) })) if (!bens.has(id)) bens.set(id, an);
  }
  const veiculos = [...bens.values()].map(mapVeiculoVIP).filter((v) => v.valor_minimo);
  const n = (f) => veiculos.filter(f).length;
  console.log(`    VIP veículos: ${veiculos.length} mapeados (${bens.size} cards) · pátio confirmado ${n((v) => v.status_patio === 'confirmado')} · selo ${n((v) => v.status_patio === 'nao_confirmado')} · indefinido ${n((v) => v.status_patio === 'indefinido')} · excluído ${n((v) => v.status_patio === 'excluido')} · marca ${n((v) => v.marca)} · ano ${n((v) => v.ano_modelo)} · data ${n((v) => v.data_leilao)} · cidade ${n((v) => v.cidade)}`);
  for (const v of veiculos.slice(0, 6)) console.log(`      · ${v.fonte_id} | ${v.tipo_veiculo} | ${v.marca || '?'} ${v.modelo || ''} ${v.ano_fabricacao || '?'}/${v.ano_modelo || '?'} | R$ ${v.valor_minimo} | ${v.cidade}/${v.estado} | ${v.data_leilao} | ${v.modalidade} · ${v.status_patio} | evento: ${String(v.raw.evento || '').slice(0, 60)}`);
  return veiculos;
}

// ─── LEILOTECH (plataforma white-label GraphQL — vários leiloeiros) ───────────
// Leilotech é o "sistema operacional" de ~20 leiloeiros. Cada tenant é uma SPA V2
// que consulta {dominio}/go/graphql. A query HomeBootstrap devolve leiloesHome
// (leilões abertos, paginados) com primaryLote (imóvel: título, avaliação, lance,
// coverImageUrl, location{city,uf}). A API fica atrás de Cloudflare com desafio de
// bot: POST manual é barrado, mas as chamadas da PRÓPRIA SPA passam — então
// INTERCEPTAMOS as respostas GraphQL (mesmo método do VendasGov). fonte única
// 'LEILOTECH' com leiloeiro = nome do tenant (aparece no selo do card).
const LEILOTECH_TENANTS = [
  { domain: 'topoleiloes.com.br',        leiloeiro: 'Topo Leilões' },
  { domain: 'oleiloes.com.br',           leiloeiro: 'O Leilões' },
  { domain: 'spencerleiloes.com.br',     leiloeiro: 'Spencer Leilões' },
  { domain: 'vasconcelosleiloes.com.br', leiloeiro: 'Vasconcelos Leilões' },
  { domain: 'newtonleiloes.com.br',      leiloeiro: 'Newton Leilões' },
  { domain: 'bringelleiloes.com.br',     leiloeiro: 'Bringel Leilões' },
  { domain: 'alcanceleiloes.com.br',     leiloeiro: 'Alcance Leilões' },
  { domain: 'tulioleiloes.com.br',       leiloeiro: 'Túlio Leilões' },
  { domain: 'tesouroleiloes.com.br',     leiloeiro: 'Tesouro Leilões' },
  { domain: 'rdleiloes.com.br',          leiloeiro: 'RD Leilões' },
  { domain: 'vmleiloes.com.br',          leiloeiro: 'VM Leilões' },
  { domain: 'abrantesleiloes.com',       leiloeiro: 'Abrantes Leilões' },
  { domain: 'mariaclariceleiloes.com.br',leiloeiro: 'Maria Clarice Leilões' },
  { domain: 'ksleiloes.com.br',          leiloeiro: 'KS Leilões' },
  { domain: 'amleiloeiro.com.br',        leiloeiro: 'AM Leiloeiro' },
  { domain: 'mozarmirandaleiloes.com.br',leiloeiro: 'Mozar Miranda Leilões' },
  { domain: 'andredepaulaleiloes.com.br',leiloeiro: 'André de Paula Leilões' },
  { domain: 'ferleiloes.com.br',         leiloeiro: 'Fer Leilões' },
  { domain: 'alleiloes.com.br',          leiloeiro: 'AL Leilões' },
  // Backlog radar (recon 19/09, GRÁTIS via pg_net + Puppeteer): sfleiloes.com.br "SF Leilões"
  // é tenant Leilotech confirmado — GET direto no /go/graphql (query de branding, appName
  // "SF Leilões") e /lote//leilao/ com slugs reais já visíveis na home server-rendered.
  { domain: 'sfleiloes.com.br',          leiloeiro: 'SF Leilões' },
  // 26/10 (triagem da junta pelo banco — `cdn.leilotech.workers.dev` na home): 9 tenants que estavam
  // `nao_coletado`. Todos com `/agenda` server-rendered respondendo 200 pelo pg_net; leilões listados na
  // agenda em 26/10: Arremata Bem 12 · Shop 9 · Lance Justo 6 · Vargas & Pinto 5 · LB 4 · Marques 2 ·
  // Jorge Marco 1 · AJB 0 · DS 0 ("Nenhum leilão público encontrado" — entram assim mesmo: catálogo provado,
  // pedido do dono de ligar todos). `arrematebem.com.br` (com E) redireciona para a Vasconcelos, já acima.
  { domain: 'arrematabem.com.br',        leiloeiro: 'Arremata Bem Leilões' },
  { domain: 'shopleiloes.leilao.br',     leiloeiro: 'Shop Leilões' },
  { domain: 'lancejusto.com.br',         leiloeiro: 'Lance Justo Leilões' },
  { domain: 'vargasepintoleiloes.com.br',leiloeiro: 'Vargas & Pinto Leilões' },
  { domain: 'lbleiloes.com.br',          leiloeiro: 'LB Leilões' },
  { domain: 'marquesleiloes.com.br',     leiloeiro: 'Marques Leilões' },
  { domain: 'jorgemarcoleiloes.com.br',  leiloeiro: 'Jorge Marco Leilões' },
  { domain: 'ajbleiloes.com.br',         leiloeiro: 'AJB Leilões' },
  { domain: 'dsleiloes.com.br',          leiloeiro: 'DS Leilões' },
  // 28/10 (medição `medicao_2810`): magalhaesleiloes.com.br redireciona para o .leilao.br. /agenda 200 com o
  // `cdn.leilotech` e 3 leilões/3 lotes server-rendered (8 menções a imóvel). Só o .leilao.br — os dois dariam o mesmo lote.
  { domain: 'magalhaesleiloes.leilao.br', leiloeiro: 'Magalhães Leilões' },
];

// Extrai um número de campos que podem vir número OU string BR OU objeto de valores.
function ltNum(v) {
  if (v == null) return 0;
  if (typeof v === 'number') return v > 0 ? v : 0;
  if (typeof v === 'string') return parseBRL(v);
  if (typeof v === 'object') {
    // valores costuma ser um objeto/array com o lance inicial/atual em algum campo.
    for (const k of ['lanceInicial', 'inicial', 'minimo', 'valor', 'atual', 'value']) {
      if (v[k] != null) { const n = ltNum(v[k]); if (n) return n; }
    }
    if (Array.isArray(v)) { for (const it of v) { const n = ltNum(it); if (n) return n; } }
  }
  return 0;
}

const LT_IMOVEL = /im[oó]vel|imob|apartament|\bcasa\b|terreno|\bl[oó]te\b|rural|urban|s[íi]tio|fazenda|ch[aá]cara|gale|sala comercial|comercial|pr[eé]dio|sobrado|cobertura|kitnet|flat|gleba|\bloja\b/i;

// 19/12 (#371): "LOTE COM 500 CADEIRAS UNIVERSITÁRIAS" entrava como terreno — "lote" é palavra de imóvel E de leilão de
// bens. Bem móvel nomeado no título, sem nenhuma palavra forte de imóvel, não entra.
const LT_BEM_MOVEL = /\b(cadeiras?|mesas?|carteiras?|arm[áa]rios?|computadores?|notebooks?|monitores?|m[óo]veis|mobili[áa]rio|equipamentos?|sucatas?|ve[íi]culos?|motos?|motocicletas?|caminh(?:[ãa]o|[õo]es)|tratores?|m[áa]quinas?|ferramentas?|eletr[ôo]nicos?|celulares?|j[óo]ias?)\b/i;
const LT_IMOVEL_FORTE = /im[oó]vel|apartament|\bcasa\b|terreno|sala comercial|galp[ãa]o|pr[eé]dio|matr[íi]cula|\d+[.,]?\d*\s*m²|fazenda|ch[aá]cara|s[íi]tio/i;

function mapLoteLeilotech(lote, leilao, tenant) {
  if (!lote) return null;
  const loc = lote.location || {};
  const titulo = String(lote.titulo || leilao.title || '').replace(/\s+/g, ' ').trim();
  if (LT_BEM_MOVEL.test(titulo) && !LT_IMOVEL_FORTE.test(titulo)) return null;
  const ext = extrairDaDescricao(titulo);
  const valorMin = ltNum(lote.lanceAtual) || ltNum(lote.valores) || ltNum(lote.avaliacao);
  const valAval = ltNum(lote.avaliacao);
  const foto = (lote.coverImageUrl && /^https?:\/\//.test(lote.coverImageUrl)) ? lote.coverImageUrl
             : (lote.primeiraFoto?.url && /^https?:\/\//.test(lote.primeiraFoto.url) ? lote.primeiraFoto.url : null);
  const tenantKey = tenant.domain.replace(/\..*/, '');
  const slug = lote.slug ? `/${lote.slug}` : '';
  const uf = String(loc.uf || '').toUpperCase().slice(0, 2);
  const isRural = /rural|s[íi]tio|fazenda|ch[aá]cara|gleba/i.test(`${leilao.title||''} ${titulo}`);
  return {
    fonte: 'LEILOTECH',
    fonte_id: `lt_${tenantKey}_${lote.id}`,
    titulo: (titulo || `Imóvel ${tenant.leiloeiro}`).slice(0, 180),
    tipo: normalizarTipo(isRural ? 'rural' : (lote.categoria?.nome || titulo)),
    modalidade: (/judicial/i.test(leilao.modalidade || leilao.tipo || '') && !/extra/i.test(leilao.modalidade || leilao.tipo || '')) ? 'judicial' : 'extrajudicial',
    estado: /^[A-Z]{2}$/.test(uf) ? uf : '',
    cidade: toTitleCase(loc.city || ''),
    bairro: '',
    endereco: '',
    valor_avaliacao: valAval,
    valor_minimo: valorMin,
    area_m2: ext.area_m2 || 0,
    ocupacao: ext.ocupacao || null,
    descricao: titulo.slice(0, 500),
    link_edital: `https://${tenant.domain}/lote/${lote.id}${slug}`,
    url_lote: `https://${tenant.domain}/lote/${lote.id}${slug}`,
    link_foto: foto,
    leiloeiro: tenant.leiloeiro,
    data_leilao: leilao.endsAt || leilao.startsAt || null,
    forma_pagamento: 'a_vista',
  };
}

// Coleta um tenant Leilotech interceptando as respostas GraphQL da própria SPA.
async function scraperLeilotechTenant(browser, tenant) {
  const base = `https://${tenant.domain}/`;
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  const itens = new Map(); // leilaoId|loteId → { lote, leilao }
  // TODOS OS LOTES DO LEILÃO (22/10, #273). A home (leiloesHome) traz só o primaryLote de cada leilão:
  // o evento 3231 da Topo tem 12 terrenos e entrava 1. A página /leilao/<id> da própria SPA consulta
  // leilaoEntity { lotes(page, perPage: 15) { items: LoteCardFromEntity } } — mesmos campos do
  // primaryLote (lanceAtual, avaliacao, location, coverImageUrl), então o mapLoteLeilotech serve igual.
  // O HTML server-rendered lista os lotes mas sem o lance (20 de 72 ativos têm lance < avaliação).
  const leiloes = new Map(); // leilaoId → leilão da home (imóvel)
  let parcialLt = null;
  // Leilões cuja página RESPONDEU (leilaoEntity chegou), com ou sem lote de imóvel novo. Ver `faltou` abaixo.
  const respondeu = new Set();
  let amostraLogada = false;
  const ehImovel = (leilao, lote) => LT_IMOVEL.test(`${leilao.title || ''} ${leilao.categoriaMascara || ''} ${lote.categoria?.nome || ''} ${lote.titulo || ''}`);
  page.on('response', async (resp) => {
    try {
      if (!/\/go\/graphql/.test(resp.url())) return;
      const t = await resp.text();
      if (t[0] !== '{') return;
      const j = JSON.parse(t);
      const ent = j?.data?.leilaoEntity;
      if (ent && Array.isArray(ent.lotes?.items)) {
        if (ent.id != null) respondeu.add(String(ent.id));
        const leilao = { ...(leiloes.get(String(ent.id)) || {}), ...ent, lotes: undefined };
        for (const lote of ent.lotes.items) {
          if (lote?.id && ehImovel(leilao, lote)) itens.set(`${leilao.id}|${lote.id}`, { lote, leilao });
        }
        return;
      }
      const lista = j?.data?.leiloesHome?.items;
      if (!Array.isArray(lista)) return;
      for (const leilao of lista) {
        const lote = leilao.primaryLote;
        if (!lote || !lote.id) continue;
        if (!amostraLogada) { console.log(`    [${tenant.domain}] amostra primaryLote: ${JSON.stringify(lote).slice(0, 400)}`); amostraLogada = true; }
        // só imóveis (título/categoria do leilão ou do lote)
        if (!ehImovel(leilao, lote)) continue;
        itens.set(`${leilao.id}|${lote.id}`, { lote, leilao });
        leiloes.set(String(leilao.id), leilao);
      }
    } catch { /* resposta não-JSON/parcial */ }
  });

  try {
    // Cloudflare é intermitente: tenta carregar a home até a SPA disparar o GraphQL.
    let ok = false;
    for (let tentativa = 0; tentativa < 3 && !ok; tentativa++) {
      try { await page.goto(base, { waitUntil: 'networkidle2', timeout: 45000 }); } catch { /* */ }
      await new Promise(r => setTimeout(r, 4000));
      // rola para paginar (leiloesHome pagina no scroll)
      for (let s = 0; s < 12; s++) {
        try { await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); } catch { /* */ }
        await new Promise(r => setTimeout(r, 1000));
      }
      if (itens.size > 0) ok = true;
    }
    // Leilão com mais de um lote: abre a página dele na MESMA aba (já passou pelo Cloudflare). Teto de
    // 30 leilões por tenant para não estourar o job; a rolagem dispara as páginas seguintes (15 por vez).
    const multi = [...leiloes.values()].filter((l) => Number(l.lotesAtivosCount ?? l.lotesCount) > 1).slice(0, 30);
    let faltou = 0;
    for (const l of multi) {
      try { await page.goto(`${base}leilao/${l.id}${l.slug ? `/${l.slug}` : ''}`, { waitUntil: 'networkidle2', timeout: 30000 }); } catch { /* timeout parcial: usa o que já veio */ }
      for (let s = 0; s < Math.ceil(Number(l.lotesAtivosCount ?? l.lotesCount) / 15); s++) {
        try { await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); } catch { /* */ }
        await new Promise(r => setTimeout(r, 1500));
      }
      // 28/10 (noite): o networkidle2 volta ANTES do leilaoEntity chegar — medido 0,6 s de folga na spencer; no CI a
      // resposta vinha depois da checagem e o leilão contava como "sem resposta" toda rodada. Espera a resposta (até 10 s).
      for (let w = 0; w < 20 && !respondeu.has(String(l.id)); w++) await new Promise(r => setTimeout(r, 500));
      // 28/10: falta = a página NÃO respondeu. Antes era "não trouxe lote de imóvel novo", o que também
      // acontece quando os irmãos são veículo/máquina ou já tinham vindo na home — e aí o tenant ficava
      // parcial em TODA rodada (spencerleiloes, amleiloeiro desde 27/10) e fora do sweep de sumidos para sempre.
      if (!respondeu.has(String(l.id))) faltou++;
    }
    if (multi.length) console.log(`    [${tenant.domain}] ${multi.length} leilões com 2+ lotes abertos${faltou ? ` · ${faltou} sem resposta da página` : ''}`);
    // 26/10: leilão de vários lotes cuja página não respondeu deixava só o primaryLote — os irmãos (O Leilões
    // 7498/7499, mesmo prédio) saíam do acervo pelo sweep. Página que não trouxe lote novo, ou leilão além do teto
    // de 30, torna o tenant PARCIAL: fica fora do sweep nesta rodada.
    const alemDoTeto = [...leiloes.values()].filter((l) => Number(l.lotesAtivosCount ?? l.lotesCount) > 1).length - multi.length;
    if (faltou || alemDoTeto > 0) parcialLt = [faltou && `${faltou} leilão(ões) multi-lote sem resposta`, alemDoTeto > 0 && `${alemDoTeto} além do teto de 30`].filter(Boolean).join(', ');
  } finally { await page.close().catch(() => {}); }

  const imoveis = [];
  const seen = new Set();
  for (const { lote, leilao } of itens.values()) {
    const row = mapLoteLeilotech(lote, leilao, tenant);
    if (!row || !row.valor_minimo || seen.has(row.fonte_id)) continue;
    seen.add(row.fonte_id);
    imoveis.push(row);
  }
  console.log(`    [${tenant.domain}] ${tenant.leiloeiro}: ${imoveis.length} imóveis (${itens.size} lotes de imóvel)${parcialLt ? ` · PARCIAL: ${parcialLt}` : ''}`);
  if (parcialLt) imoveis.parcial = parcialLt;
  return imoveis;
}

// COLETA POR TENANT COM SWEEP POR TENANT (26/10). Fonte multi-tenant (LEILOTECH, SUPORTE — imóveis e veículos)
// grava vários leiloeiros na MESMA `fonte`, e o sweep desliga o que a rodada não tocou na fonte. Tenant que deu
// erro, veio com a paginação cortada (`lista.parcial`) ou veio VAZIO tendo lote ativo no banco entra em
// `sweepProtegidos` (prefixo de fonte_id): o salvarEFinalizar varre o resto da fonte e deixa o acervo dele como está.
// Antes era o contrário — a LEILOTECH perdeu 13 lotes vivos de 5 tenants no 1º dia (26/10), e o SUPORTE nunca
// conferiu nada (catch que só logava). Veredito por tenant: tenantParcial (lib/sweep-trava.mjs, testado).
// 06/12: em imoveis_leilao, "ativo no banco" do tenant vazio conta SÓ o que o sweep pode desligar (mesmo filtro do
// sweep em salvarEFinalizar). O "sem lance" retido 15 dias o site já não lista e o sweep nunca toca — contá-lo deixava
// o tenant protegido por nada (Kleiber: 14 retidos de 23/11, "vazio com 14 ativos" todo dia). E `confirmarFechados`
// (opcional) abre a página de cada lote que sobrou: se o SITE prova que todos fecharam, o tenant esvaziou de verdade
// e não é protegido (GS e Serpa, 06/12 — ver statusSuporteDaPagina em lib/sweep-trava.mjs).
async function coletarPorTenant({ rotulo, tabela, fonte, tenants, prefixoDe, coletarUm, confirmarFechados = null }) {
  const todos = [];
  const vistos = new Set();
  const protegidos = [];
  const motivos = [];
  for (const tenant of tenants) {
    let lista = null, erro = null;
    try { lista = await coletarUm(tenant); }
    catch (e) { erro = String(e?.message || e); console.log(`    [${tenant.domain}] erro: ${erro.slice(0, 80)}`); }
    lista = lista || [];
    for (const im of lista) { if (!vistos.has(im.fonte_id)) { vistos.add(im.fonte_id); todos.push(im); } }
    const prefixo = prefixoDe(tenant);
    let ativosNoBanco = 0;
    if (!erro && !lista.parcial && !lista.length) {
      let q = supabase.from(tabela).select('id', { count: 'exact', head: true })
        .eq('fonte', fonte).eq('ativo', true).like('fonte_id', likePrefixo(prefixo));
      if (tabela === 'imoveis_leilao') {
        const janelaNegativo = new Date(Date.now() - 15 * 864e5).toISOString();
        q = q.or(`resultado_leilao.is.null,resultado_leilao.eq.vendido,resultado_apurado_em.is.null,resultado_apurado_em.lt.${janelaNegativo}`);
      }
      const { count, error } = await q;
      ativosNoBanco = error ? null : count;
      if (error) console.log(`    [${tenant.domain}] acervo do tenant ilegível: ${error.message}`);
      if (ativosNoBanco > 0 && confirmarFechados) {
        let fechou = false;
        try { fechou = await confirmarFechados(tenant, prefixo); }
        catch (e) { console.log(`    [${tenant.domain}] conferência dos ${ativosNoBanco} restantes falhou: ${String(e?.message || e).slice(0, 80)} — segue protegido`); }
        if (fechou) {
          console.log(`    [${tenant.domain}] vazio e os ${ativosNoBanco} lote(s) restantes estão FECHADOS no site — tenant esvaziou, entra no sweep`);
          ativosNoBanco = 0;
        }
      }
    }
    const motivo = tenantParcial({ erro, n: lista.length, parcial: lista.parcial || null, ativosNoBanco });
    if (motivo) { protegidos.push(prefixo); motivos.push(`${tenant.domain}: ${motivo}`); }
  }
  if (protegidos.length) { todos.sweepProtegidos = protegidos; todos.tenantsParciais = motivos.join('; '); }
  // salvarVeiculos não sabe de prefixo: lá, tenant parcial = coleta parcial (o desligamento de sumidos é pulado).
  if (protegidos.length && tabela === 'veiculos_leilao') todos.coletaParcial = todos.tenantsParciais;
  console.log(`    ${rotulo}: ${todos.length} de ${tenants.length} leiloeiros${protegidos.length ? ` · ${protegidos.length} tenant(s) PROTEGIDO(S) do sweep: ${todos.tenantsParciais}` : ''}`);
  return todos;
}

async function scraperLeilotech(browser) {
  console.log('  Leilotech — plataforma white-label (interceptando GraphQL de cada tenant)...');
  return coletarPorTenant({ rotulo: 'Leilotech', tabela: 'imoveis_leilao', fonte: 'LEILOTECH', tenants: LEILOTECH_TENANTS,
    prefixoDe: (t) => `lt_${t.domain.replace(/\..*/, '')}_`, coletarUm: (t) => scraperLeilotechTenant(browser, t) });
}

// ─── SUPORTE LEILÕES (plataforma white-label server-rendered) ─────────────────
// Outra "OS de leiloeiros". Cada tenant tem catálogo em /buscador?categoria=2
// (2 = Imóveis, padrão da plataforma), server-rendered, paginado. Cada lote é um
// <article class="lote-main bem-index-{id}"> com: .strong-cod (código), <h3> (tipo),
// <p> (descrição), .r2 span (Cidade - UF), .r4 strong.reset-colorGrid (lance),
// img.img-evento (foto no static.suporteleiloes.com.br), link /eventos/leilao/.../lote/{id}/...
// IMPORTANTE: pular tenants 100% PGFN (redirecionam p/ comprei.pgfn.gov.br — sem docs).
const SUPORTE_TENANTS = [
  { domain: 'liderleiloes.com.br', leiloeiro: 'Líder Leilões' },
  // Backlog TRT-15 (recon 23/07 confirmou white-label SUPORTE, com imóveis reais):
  // valeroleiloes.com.br saiu daqui em 24/12: trocou a Suporte por site próprio (VALEROLEILOES, motor/fontes/sitesproprios.mjs).
  { domain: 'gustavoreisleiloes.com.br', leiloeiro: 'Gustavo Reis Leilões' },
  // Backlog SUPORTE (recon-suporte 20/08, GRÁTIS via Puppeteer): confirmados /buscador?categoria=2
  // com imóveis reais e SEM redirect PGFN. leilaobrasil ficou de fora (voltou 0 lotes — mudou de
  // estrutura ou catálogo em outro lugar; precisa de recon próprio antes de entrar).
  { domain: 'vecchileiloes.com.br', leiloeiro: 'Vecchi Leilões' },
  // ES/JUCEES (recon-leiloeiros-es + recon-suporte 21/08): white-label confirmada com 12 lotes
  // na 1ª página — único do lote JUCEES com atividade (21 leilões no histórico da junta).

  // ─── JUCEMG (triagem 29/08) ────────────────────────────────────────────────────────────
  // O dono trouxe a lista oficial da Junta Comercial de MG (236 leiloeiros). A triagem
  // (`recon-triagem-jucemg.mjs`) achou 19 sites carregando de `static.suporteleiloes.com.br`
  // — e TRÊS deles já eram tenants nossos que coletam hoje (lider, saraiva, valero). Ou seja,
  // não é palpite de que "parece a mesma plataforma": é a MESMA, provada por quem já funciona.
  //
  // Por isso entram por configuração, sem código novo.
  //
  // RESULTADO DO 1º RUN (29/08): 7 dos 17 renderam — porto 12, marcoantonio 12, rodrigo 12,
  // rofrem 6, sandrasantos 3, serpa 2, stefanelli 1. Total SUPORTE: 81 → 92 lotes ativos, 23
  // deles em MG.
  //
  // OS 10 QUE VIERAM COM ZERO FICAM. Eu tinha escrito que sairiam, e reconsiderei olhando o
  // resultado: a plataforma é comprovadamente a mesma (o parser leu 7 tenants novos sem um
  // ajuste), então zero aqui não é "não sei ler" — é "hoje não há imóvel neste catálogo".
  // Leiloeiro que só tem veículo esta semana pode ter imóvel no mês que vem, e um tenant custa
  // ~2 s por rodada num job que tem 150 min de teto. Tirar economizaria 20 s e perderia a
  // captura automática. Ficam.
  //
  // ⚠️ Os cinco marcados PGFN têm link para `comprei.pgfn.gov.br` na home. Isso NÃO os torna
  // 100% PGFN — e o run confirmou: DOIS deles (marcoantonio, rodrigo) trouxeram 12 imóveis
  // cada. Barrá-los por suposição teria custado 24 lotes.
  // 28/10: era `donizetteleiloes.com.br`, que redireciona /buscador para a HOME do .leilao.br (path perdido) — 0 lote
  // desde 29/08. O .leilao.br direto devolve 24 `lote-main` na 1ª página. Mesmo tenantKey (antes do 1º ponto) → mesmos fonte_id.
  { domain: 'donizetteleiloes.leilao.br', leiloeiro: 'Donizette Leilões' },
  // 14/12: Golden Lance migrou para o front Next.js "/lotes" (o /buscador redireciona) — lista lida do payload RSC,
  // sem Puppeteer (ver lib/suporte-lotes-rsc.mjs). Os ids são os mesmos de antes: os veículos gravados continuam.
  { domain: 'goldenlance.com.br', leiloeiro: 'Golden Lance Leilões', lotesRsc: true },
  { domain: 'lilianportugal.com.br', leiloeiro: 'Lilian Portugal Leilões' },
  { domain: 'pelesleiloes.com.br', leiloeiro: 'Peles Leilões' },
  { domain: 'portoleiloes.com.br', leiloeiro: 'Porto Leilões' },
  { domain: 'rofremleiloes.com.br', leiloeiro: 'Rofrem Leilões' },
  { domain: 'sandrasantosleiloes.com.br', leiloeiro: 'Sandra Santos Leilões' },
  { domain: 'serpaleiloes.com.br', leiloeiro: 'Serpa Leilões' },
  { domain: 'stefanellileiloes.com.br', leiloeiro: 'Stefanelli Leilões' },
  // luizlobatoleiloeiro.com.br SAIU daqui (28/10): /buscador dá 404, migrou para o front "oferta" — coleta em
  // scraper-suporteoferta.mjs (fonte LUIZLOBATO). anandaleiloes/marianoleiloes/mjleiloes também dão 404 aqui: a Ananda só
  // linka lotes da Saraiva (já tenant), a Mariano não tem catálogo, a MJ roda outro front (/leiloes/<id>) — ficam, vazios.
  // marcoantonioleiloeiro.com.br e rodrigoleiloeiro.com.br SAÍRAM daqui (24/10, pendência 296): migraram para o front
  // Next.js novo da Suporte (sem `lote-main`; 0 lote desde 13/09 e 25/09). Coleta agora em scraper-suportev2.mjs
  // (fonte MARCOANTONIO — um banco, quatro vitrines, junto com Anna Luiza e DCM).
  { domain: 'wermelingerleiloes.com.br', leiloeiro: 'Wermelinger Leilões' },           // PGFN na home
  // 17/11 (auditoria de captura, varredura dos 43 tenants pelo banco): SAÍRAM daqui
  //   • saraivaleiloes e anandaleiloes — migraram para o front "lei-" do Portal dos Leilões (`/buscador` dá 404).
  //     Coleta agora em scraper-suportenext.mjs, fontes SARAIVALEILOES e ANANDALEILOES (lib/motor/fontes/suportelei.mjs).
  //   • suedpeterleiloes — front Next.js próprio ("lote__/gcard"); fonte SUEDPETER (lib/motor/fontes/suedpeter.mjs).
  //   • marianoleiloes, mjleiloes e rafaelleiloeiro — o site responde "An Error Occurred: Not Found" em qualquer
  //     caminho; nenhum lote ativo no acervo. Voltam se o domínio voltar a ter catálogo.
  // ─── JUNTAS (levantamento 24/10, leiloeiro_triagem `junta_2410`) ──────────────────────────────
  // Mesmo template `article.lote-main` em /buscador?categoria=2. Seco do coletor REAL (scraperSuporteTenant em
  // Chrome, páginas lidas pelo banco) sobre catálogo + lotes de 24/10: Bueno 9 imóveis (GO/DF), Façanha 4 (RJ; 1 sai
  // pela regra de fora-do-acervo), Mais Leilão 30 no catálogo (SP/GO/MT/RS/RJ), Peterlongo 44 (RS/SC), Ricart 14 (RJ;
  // 3 saem por fração/fora). Conferido contra a página: sl_peterlongo_4888 (Porto Alegre/RS, avaliação R$ 98.000,
  // 1º leilão 24/11/2026, 2º 01/12/2026).
  // FICARAM DE FORA, de propósito: leiloesgoias.com.br (é o MESMO site da Bueno — mesmos 9 lotes, mesmo HTML);
  // kleiberleiloes/kleiberjrleiloes/alvaroantonioleiloes/lumussaleiloes (um banco só, os MESMOS 2 lotes nos quatro,
  // cidade ilegível no card — 27/10: o kleiberleiloes entrou como o representante do banco, bloco 27/10 abaixo); www.facanhaleiloes.com.br (= facanhaleiloes); emleilao.com.br (493 itens, todos
  // "Leilão CAIXA … licitação aberta" — imóvel da Caixa, que já entra pela fonte CEF; duplicaria).
  { domain: 'buenoleiloes.com.br', leiloeiro: 'Bueno Leilões' },
  // 24/12: TriLeilões ENTRA (Cristiano Schontag, JUCISRS 328 / JUCEPAR / JUCESC 565). O catálogo passou a trazer data. O
  // evento "+ de 500 imóveis Brasil" (342 de 396 lotes no dia) é cópia dos anúncios do Comprei, que já coletamos na fonte
  // COMPREI — a descrição diz "na Plataforma COMPREI". Fica fora pelo endereço; sobram os do próprio leiloeiro (54).
  { domain: 'trileiloes.com.br', leiloeiro: 'TriLeilões (Cristiano da Rosa Schontag)', foraDoAcervo: /\/eventos\/leilao\/de-500-imoveis-brasil/i },
  { domain: 'facanhaleiloes.com.br', leiloeiro: 'Façanha Leilões' },
  { domain: 'maisleilao.com.br', leiloeiro: 'Mais Leilão' },
  { domain: 'peterlongo.leilao.br', leiloeiro: 'Peterlongo Leilões' },
  { domain: 'ricartleiloes.com.br', leiloeiro: 'Ricart Leilões' },
  // 24/10 (2ª leva, triagem575 — leiloeiros ATIVOS das Juntas ainda não coletados). Mesmo template `article.lote-main`
  // em /buscador?categoria=2, catálogo baixado pelo banco e lido pela MESMA suporteParsePagina em Chrome (seco): Braga
  // 11 cards (PI; os 3 primeiros são lotes do Loteamento Delta Park, Marabá/PA), Dal'Aqua 4 (RS), GS 3 (Trindade do
  // Sul/RS), Marca 7 (MS/MT). Nenhum lote destes domínios estava no acervo. `bl.leilao.br` gera tenantKey `bl`
  // (fonte_id `sl_bl_<id>`) — único entre os tenants. FORA: abaleiloes (SE), casaforteleiloes (RS), leiloesaraujo
  // (PB) e rapidaovende (TO) devolvem 404 em /buscador — são do front Suporte "oferta" (/busca?tipo=Imoveis); ABA, Araújo e
  // Rapidão coletam por scraper-suporteoferta.mjs desde 24/10 (pendência 356), Casa Forte só tem box de garagem;
  // atlantico (PB/RN), pineiro (RS) e vlleiloes (PB) abriam o buscador com 0 imóvel (vl entrou em 25/10, pineiro em 26/10).
  { domain: 'bl.leilao.br', leiloeiro: 'Braga Leilões' },
  { domain: 'dalaqualeiloes.com.br', leiloeiro: "Dal'Aqua Leilões" },
  { domain: 'gsleiloes.com.br', leiloeiro: 'GS Leilões' },
  { domain: 'marcaleiloes.com.br', leiloeiro: 'Marca Leilões' },
  // 25/10 (pendência 321, FENALEI: JUCEPI/JUCEP). Mesmo template, /buscador?categoria=2 lido pelo banco e passado na
  // MESMA suporteParsePagina em Chrome (seco): Monteiro 12 cards (PB/PI; só 2 trazem "Cidade/UF" na descrição —
  // Guarabira/PB e Cabedelo/PB —, os outros 10 têm o campo de local VAZIO e entram sem cidade/UF até a descrição dizer),
  // VL 1 card (apto em João Pessoa/PB, R$ 150.000). Nenhum lote destes domínios estava no acervo. Do buscador vazio
  // de 25/10, o pineiro entrou em 26/10 (bloco abaixo); o atlantico segue fora por outro motivo (ver lá).
  { domain: 'leiloesmonteiro.com.br', leiloeiro: 'Leilões Monteiro (Miguel Alexandrino Monteiro Neto)' },
  { domain: 'vlleiloes.com.br', leiloeiro: 'VL Leilões (Vinícius Vidal Lacerda)' },
  // 26/10 — LIGADOS COM CATÁLOGO VAZIO (regra do dono: leiloeiro ATIVO em família que já lemos fica ligado mesmo sem
  // imóvel hoje). Prova pelo banco (pg_net, grátis): /buscador?categoria=2 HTTP 200, <title> "Buscador - <site>",
  // static.suporteleiloes.com.br, e NENHUM `lote-main` (o Bueno, com 9 imóveis, devolve 18 pelo mesmo caminho e na mesma
  // hora). A home de cada um também não tem evento de imóvel (Buaiz e Geilson: só veículos; Renan Neris: prefeituras).
  // O Piñeiro estava fora desde 24/10 só por estar vazio.
  // FORA, com motivo: atlanticoleiloes e esleiloes — a home lista evento de IMÓVEL ("apartamento…", "terreno em Alto
  // Parnaíba/MA"; "área … m² em São José do Calçado") e o /buscador?categoria=2 vem com 0: o catálogo que lemos não
  // enxerga o que o site mostra (cobertura < 90%), pede recon da categoria antes de entrar. lancevip, portaldosleiloes
  // e vixleiloes rodam um front Next.js novo (/leilao/N, /lote/N) em que /buscador, /busca e /leiloes-de dão 404 —
  // nenhum parser nosso lê. marcoleiloes não é a Suporte (/leiloes/N, /categoria/Imóveis).
  { domain: 'buaizleiloes.com.br', leiloeiro: 'Buaiz Leilões' },
  { domain: 'geilsonalmeidaleiloes.com.br', leiloeiro: 'Geilson Almeida Leilões' },
  { domain: 'ggleiloes.com.br', leiloeiro: 'GG Leilões' },
  { domain: 'mauriciomarizleiloes.com.br', leiloeiro: 'Maurício Mariz Leilões' },
  { domain: 'renannerisleiloeiro.com.br', leiloeiro: 'Renan Neris Leilões' },
  { domain: 'pineiroleiloes.com.br', leiloeiro: 'Piñeiro Leilões (Pierre Novo Piñeiro)' },
  // 26/10 (2ª passada, varredura dos 138 domínios `nao_coletado` das Juntas sem plataforma conhecida — home de cada um
  // pelo banco, pg_net): impressão digital da Suporte (`static.suporteleiloes.com.br/<cliente>`, `arrematante.<site>`,
  // /buscador) e o MESMO /buscador?categoria=2 com <title> "Buscador - <site>". Bessa: 1 `lote-main` (rural 37,44 ha
  // em Tarumirim/MG, "Aberto para Lances", R$ 1,5 mi) — a home anuncia 1 evento (Tarumirim) e é esse lote: 1 de 1.
  // Magliano (PB) e Salles (ES): buscador 200 e nenhum lote, home sem evento — ligados vazios (regra do dono).
  // FORA: djanirleiloes.com.br — o /buscador devolve a home (sem <title>), o único evento é "sucata veículo Fiat
  // Fiorino" e o static é o da Daros (`darosleiloescombr`), cujo buscador também vem vazio e sem nome de site.
  { domain: 'bessaleiloes.com.br', leiloeiro: 'Bessa Leilões (Paulo Roberto Araújo de Oliveira Bessa)' },
  { domain: 'maglianoleiloes.com.br', leiloeiro: 'Magliano Leilões (Raphael Queiroga Magliano)' },
  // sallesleiloes.com.br SAIU (06/12): o domínio não resolve DNS desde 20/11 (ERR_NAME_NOT_RESOLVED em 18 rodadas) e
  // nunca teve lote no acervo — só mantinha a SUPORTE "degradada" todo dia. Volta se o domínio voltar.
  // 27/10 — conectados os dois que ficaram de fora com motivo. Pelo banco (pg_net): /buscador (sem filtro) devolve o
  // MESMO `article.lote-main` deste template (24 cards em cada), então o parser é o certo.
  //  - Kleiber (MT): Kleiber, Kleiber Jr., Álvaro Antônio e Lumussa são UM banco — as quatro homes listam os mesmos
  //    eventos (136…158) e os mesmos lotes. Entra SÓ o kleiberleiloes (um tenant = um fonte_id por lote; os quatro
  //    duplicariam cada lote). Hoje: só prefeituras (veículos/máquinas — o coletor de veículos lê a mesma lista);
  //    imóvel em /buscador?categoria=2: 0.
  //  - ES Leilões: o "evento de imóvel" da home (área de 250.542 m² em São José do Calçado/ES) é o leilão 1, praça de
  //    18/06/2025 — encerrado. O buscador de imóveis vazio é o retrato certo (0 de 0 vivos); o resto é prefeitura.
  { domain: 'kleiberleiloes.com.br', leiloeiro: 'Kleiber Leilões (Kleiber Leite Pereira)' },
  { domain: 'esleiloes.com.br', leiloeiro: 'ES Leilões (Sérgio de Paula Pereira)' },
  // Donizette: só o `.leilao.br` (ver acima). O .com.br é o MESMO site; os dois juntos gerariam o mesmo `fonte_id`.
  // 28/10 (medição da junta `medicao_2810`): /buscador?categoria=2 responde 200 com 12 `article.lote-main` na 1ª página.
  { domain: 'pamelaleiloeira.com.br', leiloeiro: 'Pamela Leiloeira' },
  // 17/12 (auditoria das juntas, lista oficial da JUCEP-PB): /buscador?categoria=2 HTTP 200 pelo banco com o MESMO
  // `article.lote-main`. Lido com o seletor do coletor (Chrome, página do banco): Colosso 1 imóvel (cod. 629, apartamento
  // TRT13, R$ 110 mil), Leilões PB 2 (cod. 43271 apartamento em Manaíra/JP R$ 120 mil; 44426 imóvel rural em Conceição/PB
  // R$ 65 mil) — os dois sem `bem-index`, o id sai do `.strong-cod`.
  { domain: 'colossoleiloes.com.br', leiloeiro: 'Colosso Leilões (Samara Barbosa Araújo, JUCEP 23/2019)' },
  { domain: 'leiloespb.com.br', leiloeiro: 'Leilões PB (Cleber da Silva Melo, JUCEP 07/2013)' },
  // 24/12: /buscador?categoria=2 HTTP 200 com o mesmo `article.lote-main` — 1 imóvel (cod. 321, ponto comercial em Parada de Lucas/RJ).
  { domain: 'alexandroleiloeiro.com.br', leiloeiro: 'Alexandro Leiloeiro' },
];

// Lote de TESTE do próprio leiloeiro (SUEDPETER 21/08: "LEILÃO TESTE - LOTE 02" no evento
// /leilao-eletronico-somente-teste/). Não é imóvel — barrar por título/URL antes de gravar.
const RE_SUPORTE_TESTE = /\bleil[ãa]o[\s-]*(?:eletr[ôo]nico[\s-]*)?(?:somente[\s-]*)?teste\b|\bsomente[\s-]*teste\b|\b(?:lote|bem)[\s-]*(?:de[\s-]*)?teste\b|\bteste[\s-]*lote\b/i;

/**
 * DATAS DE PRAÇA DA FAMÍLIA SUPORTE LEILÕES (29/08) — serve SUPORTE **e** WEBLEILÕES, que rodam
 * a mesma plataforma (os dois carregam de `static.suporteleiloes.com.br`).
 *
 * POR QUE EXISTE: os dois mapeadores escreviam `data_leilao: null` fixo — nunca procuraram. São
 * 185 lotes ativos que, sem data, nunca expiram por prazo e deixam o gate de leilão encerrado
 * FALHAR ABERTO, com o cliente gastando cota num leilão que já aconteceu.
 *
 * A LISTAGEM NÃO TEM A DATA (o recon confirmou: só "Aberto para Lances · 1ª leilão"). Ela mora
 * na PÁGINA DO LOTE, em duas marcações irmãs que o recon mapeou:
 *   <li class="data-atual"><strong>1º Leilão<span>R$ …</span></strong> <small>31/08/2026 às 14h00</small></li>
 *   <li class="data-off"><div class="data-left"><strong>1º Leilão</strong> <span>26/08/2026 14:00</span></div>…
 * Daí a extração ser por TEXTO do bloco, e não por seletor de um layout só: as duas variantes
 * põem "1º/2º Leilão" e a data no mesmo `li`, e é essa vizinhança que identifica a praça.
 */
function datasPracaSuporte(html) {
  const out = { primeira: null, segunda: null };
  if (!html) return out;
  // Cada <li> que contenha "Nº Leilão" e uma data. `[^]` no lugar de `.` porque o HTML vem
  // com quebra de linha dentro do bloco.
  const blocos = String(html).match(/<li[^>]*>[^]*?<\/li>/gi) || [];
  for (const b of blocos) {
    const txt = b.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
    const praca = txt.match(/\b([12])\s*[ºªo°]?\s*Leil[ãa]o\b/i);
    const data = txt.match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
    if (!praca || !data) continue;
    const iso = dataBRparaISO(data[0]);
    if (!iso) continue;
    if (praca[1] === '1' && !out.primeira) out.primeira = iso;
    if (praca[1] === '2' && !out.segunda) out.segunda = iso;
  }
  return out;
}

/**
 * dd/mm/aaaa → aaaa-mm-dd. NUNCA `new Date(texto)`: "03/09/2026" seria lido como mês 03,
 * dia 09 — trocado em 11 de cada 12 casos e PLAUSÍVEL em todos, a forma nº 10 do CLAUDE.md.
 * Fora do formato ou fora da janela de plausibilidade → null: melhor sem data que com data
 * errada, porque data errada expira lote vivo e mantém vivo lote encerrado.
 */
function dataBRparaISO(txt) {
  const m = String(txt || '').match(/\b(\d{2})\/(\d{2})\/(\d{4})\b/);
  if (!m) return null;
  const [, d, mes, ano] = m;
  const dd = Number(d), mm = Number(mes), aa = Number(ano);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const agora = new Date().getFullYear();
  if (aa < agora - 2 || aa > agora + 3) return null;
  return `${ano}-${mes}-${d}`;
}

// DESCRIÇÃO COMPLETA DA PÁGINA DO LOTE (29/11, #371). O cartão da listagem traz só o título (Buaiz: "Edifício Spazio
// Wandenkolk - Apartamento N.º 404"), e o bem vem com `cidade`/`uf` NULOS no JSON — a cidade mora no texto do bem
// (`siteDescricao`: "…Parque Tamandaré - Campos dos Goytacazes - RJ, REG.CARTÓRIO…"). 29 lotes da Buaiz sem cidade/UF.
// A página já é visitada para as praças; aqui só se aproveita o que ela tem.
function descricaoSuporte(html) {
  const m = String(html || '').match(/"siteDescricao"\s*:\s*"((?:[^"\\]|\\.){20,20000})"/);
  if (!m) return null;
  let s; try { s = JSON.parse(`"${m[1]}"`); } catch { return null; } // padrao-ok: JSON malformado = sem descrição (não é I/O)
  s = decodificarEntidades(s.replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  return s.length >= 20 ? s : null;
}
// "<palavras> - RJ" / "<palavras>/RJ" no texto, pelo MAIOR sufixo (até 5 palavras) que é município da UF no IBGE. Sem
// casar o IBGE, não chuta (o texto cita cartório, comarca, condomínio…).
function cidadeUfDoTexto(txt) {
  for (const m of String(txt || '').matchAll(/((?:[A-Za-zÀ-ÿ'.]+\s+){0,4}[A-Za-zÀ-ÿ'.]+)\s*[-/–]\s*([A-Z]{2})\b/g)) {
    const pal = m[1].trim().split(/\s+/);
    for (let k = 0; k < pal.length; k++) {
      const nome = pal.slice(k).join(' ');
      if (Object.prototype.hasOwnProperty.call(MUNICIPIOS, `${m[2]}|${normCidadeBR(nome)}`)) return { cidade: nome, uf: m[2] };
    }
  }
  return null;
}

function mapLoteSuporte(l, tenant, datas = null, descDetalhe = null) {
  if (!l || !l.id) return null;
  // Lote que é cópia de outra fonte: pelo endereço do evento (tenant) ou pelo que a própria descrição declara.
  if (tenant.foraDoAcervo?.test(l.href || '') || /na\s+Plataforma\s+COMPREI\b/i.test(descDetalhe || '')) return null;
  const titulo = String(l.descricao || l.tipo || '').replace(/\s+/g, ' ').trim().replace(/^Melhor Proposta\s*\*+\s*/i, '');
  const loc = String(l.local || '').replace(/\s+/g, ' ').trim();
  const lm = loc.match(/^(.*?)\s*[-–]\s*([A-Za-z]{2})\s*$/);
  let cidade = lm ? lm[1].trim() : '';
  let uf = lm ? lm[2].toUpperCase() : '';
  // FALLBACK cidade/UF da DESCRIÇÃO (recon-suporte 20/08): alguns tenants (vecchi) deixam o
  // campo `.r2`/local VAZIO e põem a cidade no texto — "GOIÂNIA/GO - UM APARTAMENTO…" (começo)
  // ou "…, BELO HORIZONTE/MG" (fim). Sem isto, o lote entrava SEM cidade/UF (geocode falha, o
  // relatório imprime "não informada"). Só age quando `local` não resolveu — não toca quem já tem.
  if (!cidade || !uf) {
    // 26/10 (Sandra Santos 4105): "…do Cartório de Registro de Imóveis de Ubá/MG" saía cidade "O Cartório De Registro De
    // Imóveis De Ubá". Cada "<palavras>/<UF>" vale pelo MAIOR sufixo (até 5 palavras) que é município da UF no IBGE;
    // sem nenhum, segue o recorte antigo (não piora quem já saía certo sem estar no IBGE).
    const cands = [titulo.match(/^\s*([A-Za-zÀ-ÿ .'-]{2,40})\s*\/\s*([A-Z]{2})\b/), ...[...String(titulo).matchAll(/([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{1,60})\s*\/\s*([A-Z]{2})\b/g)].reverse()].filter(Boolean);
    let dm = null;
    for (const c of cands) {
      const pal = c[1].trim().split(/\s+/).slice(-5);
      for (let k = 0; k < pal.length && !dm; k++) {
        const nome = pal.slice(k).join(' ');
        if (Object.prototype.hasOwnProperty.call(MUNICIPIOS, `${c[2]}|${normCidadeBR(nome)}`)) dm = [null, nome, c[2]];
      }
      if (dm) break;
    }
    dm = dm || cands[0] || null;
    if (dm) { cidade = cidade || dm[1].trim(); uf = uf || dm[2].toUpperCase(); }
  }
  // 16/11 (#371): título "Apto 701" e local vazio → a cidade do SLUG DO LOTE (nunca o do evento, que é a comarca).
  if (!cidade && !uf) { const s = cidadeDoSlugLote(l.href || ''); cidade = s.cidade || ''; uf = s.estado || ''; }
  // 29/11 (#371): por último, o texto completo da página do lote (só município do IBGE).
  if (!cidade && !uf && descDetalhe) { const s = cidadeUfDoTexto(descDetalhe); if (s) { cidade = s.cidade; uf = s.uf; } }
  const ext = extrairDaDescricao(titulo);
  const tenantKey = tenant.domain.replace(/\..*/, '');
  const link = l.href ? (l.href.startsWith('http') ? l.href : `https://${tenant.domain}${l.href}`) : `https://${tenant.domain}/buscador?categoria=2`;
  return {
    fonte: 'SUPORTE',
    fonte_id: `sl_${tenantKey}_${l.id}`,
    titulo: (titulo || `Imóvel ${tenant.leiloeiro}`).slice(0, 180),
    tipo: normalizarTipo(l.tipo || titulo),
    modalidade: 'extrajudicial',
    estado: /^[A-Z]{2}$/.test(uf) ? uf : '',
    cidade: cidade ? toTitleCase(cidade) : '',
    bairro: '',
    endereco: '',
    valor_avaliacao: 0,
    valor_minimo: parseBRL(l.valor || ''),
    area_m2: ext.area_m2 || 0,
    ocupacao: ext.ocupacao || null,
    descricao: (descDetalhe && descDetalhe.length > titulo.length ? descDetalhe : titulo).slice(0, 4000),
    link_edital: link,
    url_lote: link,
    link_foto: (l.foto && /^https?:\/\//.test(l.foto)) ? l.foto : null,
    leiloeiro: tenant.leiloeiro,
    data_leilao: datas?.primeira || (datas?.segunda ? null : dataDoCartaoSuporte(l.cartao)),
    data_leilao_2: datas?.segunda || null,
    forma_pagamento: 'a_vista',
  };
}

function suporteParsePagina(page) {
  return page.evaluate(() => {
    const out = [];
    document.querySelectorAll('article.lote-main, article[class*="lote-main"]').forEach((c) => {
      const cls = c.className || '';
      const mm = cls.match(/bem-index-(\d+)/);
      const id = mm ? mm[1] : (c.querySelector('.strong-cod')?.textContent || '').replace(/[^\d]/g, '');
      if (!id) return;
      const a = c.querySelector('a[href*="/lote/"]');
      const img = c.querySelector('img.img-evento, img');
      const valEl = c.querySelector('.r4 strong.reset-colorGrid, .end-typeCol strong');
      out.push({
        id,
        href: a ? (a.getAttribute('href') || '') : '',
        tipo: (c.querySelector('h3')?.textContent || '').trim(),
        descricao: (c.querySelector('.cont-infos p, p')?.textContent || '').trim(),
        local: (c.querySelector('.r2 span, [class*="location"] + span')?.textContent || '').trim(),
        valor: (valEl?.textContent || '').trim(),
        foto: img ? (img.getAttribute('src') || '') : '',
        cartao: (c.textContent || '').replace(/\s+/g, ' ').slice(0, 600),
      });
    });
    return out;
  }).catch(() => []);
}

async function scraperSuporteTenant(browser, tenant) {
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  // 21/10: o parâmetro era `pagina=`, que a plataforma IGNORA (devolve a pág. 1) — a regra
  // "página sem novidade = acabou" parava na 2ª e cada tenant rendia 12 cards. A Líder tinha
  // 565 imóveis no site e 10 aqui. O link real da paginação é `page=` (o recon-suporte.mjs já
  // lia assim). Teto 60: a Líder tem 48 páginas de 12.
  let bens, parcial;
  try { ({ bens, parcial } = await paginarBuscadorSuporte(page, tenant, 2, 5 * 60 * 1000)); }
  finally { await page.close().catch(() => {}); }

  const imoveis = [];
  const seen = new Set();
  // VISITA À PÁGINA DO LOTE PARA PEGAR AS PRAÇAS (29/08). A listagem não traz data — o recon
  // confirmou: só "Aberto para Lances · 1ª leilão". Só entra aqui quem tem `href` de lote real,
  // e o teto por rodada existe para a visita não virar o gargalo do job (que já roda ~87 min
  // com todas as fontes). É acesso GRÁTIS: mesma origem que a listagem, sem Bright Data.
  const MAX_DETALHE = Number(process.env.SUPORTE_MAX_DETALHE || 60);
  const paginaLote = await browser.newPage();
  await paginaLote.setUserAgent(USER_AGENT);
  let visitados = 0, comData = 0;
  const datasPorLote = new Map();
  const descPorLote = new Map();   // 29/11 (#371): texto completo do bem (siteDescricao) — cidade quando o cartão não traz
  // Sem cidade no cartão primeiro (29/11): com o teto de MAX_DETALHE, são esses que mais precisam da página.
  const ordemVisita = [...bens.values()].sort((a, b) => (/\S\s*[-–]\s*[A-Za-z]{2}\s*$/.test(a.local || '') ? 1 : 0) - (/\S\s*[-–]\s*[A-Za-z]{2}\s*$/.test(b.local || '') ? 1 : 0));
  try {
    for (const l of ordemVisita) {
      if (visitados >= MAX_DETALHE) break;
      const href = l.href ? (l.href.startsWith('http') ? l.href : `https://${tenant.domain}${l.href}`) : '';
      if (!href || !/\/lote\//.test(href) || tenant.foraDoAcervo?.test(href)) continue;
      try {
        await paginaLote.goto(href, { waitUntil: 'domcontentloaded', timeout: 30000 });
        const html = await paginaLote.content();
        const d = datasPracaSuporte(html);
        if (d.primeira || d.segunda) { datasPorLote.set(l.id, d); comData++; }
        const desc = descricaoSuporte(html);
        if (desc) descPorLote.set(l.id, desc);
        visitados++;
        await new Promise(r => setTimeout(r, 250));
      } catch (e) {
        // Motivo preservado: "não abriu" e "abriu e não tem praça" pedem consertos diferentes.
        visitados++;
        console.log(`    [${tenant.domain}] lote ${l.id} sem detalhe: ${String(e?.message || e).slice(0, 60)}`);
      }
    }
  } finally { await paginaLote.close().catch(() => {}); }
  if (visitados) console.log(`    [${tenant.domain}] detalhe: ${comData}/${visitados} com praça`);

  for (const l of bens.values()) {
    if (RE_SUPORTE_TESTE.test(`${l.descricao || ''} ${l.tipo || ''} ${l.href || ''}`)) continue;
    const row = mapLoteSuporte(l, tenant, datasPorLote.get(l.id) || null, descPorLote.get(l.id) || null);
    if (!row || !row.valor_minimo || seen.has(row.fonte_id)) continue;
    seen.add(row.fonte_id);
    imoveis.push(row);
  }
  console.log(`    [${tenant.domain}] ${tenant.leiloeiro}: ${imoveis.length} imóveis (${bens.size} lotes)${parcial ? ` · PARCIAL: ${parcial}` : ''}`);
  if (parcial) imoveis.parcial = parcial;
  else {
    // Só com a listagem COMPLETA: lote fora dela e de leilão fechado no site sai (ver aposentarEventosFechadosSuporte).
    try { await aposentarEventosFechadosSuporte(browser, tenant, new Set(imoveis.map((i) => i.fonte_id))); }
    catch (e) { console.log(`    [${tenant.domain}] conferência de leilões fechados falhou: ${String(e?.message || e).slice(0, 80)} — nada desligado`); }
  }
  return imoveis;
}

// LEILÃO FECHADO NO SITE SAI DO ACERVO (13/12) — ver eventoSuporteDoUrl em lib/sweep-trava.mjs. Independe da trava de
// proporção do sweep (que continua valendo para o resto): aqui a prova é o status do EVENTO lido na própria página.
// Teto de eventos por rodada para não virar gargalo; o que sobrar entra na rodada seguinte.
async function aposentarEventosFechadosSuporte(browser, tenant, vistos) {
  const prefixo = `sl_${tenant.domain.replace(/\..*/, '')}_`;
  const { data, error } = await supabase.from('imoveis_leilao').select('id, fonte_id, url_lote')
    .eq('fonte', 'SUPORTE').eq('ativo', true).like('fonte_id', likePrefixo(prefixo)).limit(3000);
  if (error) throw new Error(`acervo do tenant ilegível: ${error.message}`);
  const porEvento = restantesPorEvento(data, vistos);
  if (!porEvento.size) return;
  const MAX_EVENTOS = Number(process.env.SUPORTE_MAX_EVENTOS_FECHADOS || 8);
  const seco = process.env.SUPORTE_FECHADOS_SECO === '1';
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  let eventos = 0, desligados = 0;
  try {
    for (const [ev, rows] of porEvento) {
      if (eventos++ >= MAX_EVENTOS) break;
      const statuses = [];
      for (const r of amostraDoEvento(rows)) {
        try {
          const resp = await page.goto(r.url_lote, { waitUntil: 'domcontentloaded', timeout: 30000 });
          if (resp && resp.status() < 400) statuses.push(statusSuporteNavegado(r.url_lote, page.url(), await page.content()));
          else console.log(`    [${tenant.domain}] ${r.fonte_id}: HTTP ${resp?.status() ?? '?'}`);
        } catch (e) { console.log(`    [${tenant.domain}] ${r.fonte_id}: página não abriu (${String(e?.message || e).slice(0, 60)})`); }
        await new Promise((res) => setTimeout(res, 250));
      }
      const fechado = eventoFechadoNoSite(statuses, rows.length);
      console.log(`    [${tenant.domain}] leilão ${ev.slice(0, 50)}: ${rows.length} lote(s) fora da listagem · status ${statuses.map((s) => s.leilao ?? '?').join('/') || '—'} → ${fechado ? (seco ? 'FECHADO (seco, nada gravado)' : 'FECHADO, desligando') : 'mantido'}`);
      if (!fechado || seco) continue;
      for (let i = 0; i < rows.length; i += 200) {
        const { data: feitos, error: eUp } = await supabase.from('imoveis_leilao')
          .update({ ativo: false, suprimido_motivo: 'leilao_encerrado_no_site' })
          .in('id', rows.slice(i, i + 200).map((r) => r.id)).eq('ativo', true).select('id');
        if (eUp) { console.error(`    [${tenant.domain}] desligar leilão ${ev.slice(0, 40)} falhou: ${eUp.message}`); break; }
        desligados += feitos?.length || 0;
      }
    }
  } finally { await page.close().catch(() => {}); }
  if (desligados) console.log(`    [${tenant.domain}] 🔻 ${desligados} lote(s) de leilão encerrado no site desligados`);
}

// PAGINAÇÃO DO /buscador DA SUPORTE (26/10) — imóveis (categoria 2) e veículos (1). Antes, `catch { break; }` na
// navegação tratava "a página 1 não abriu" como catálogo vazio e "a página 4 não abriu" como fim da lista — e o
// sweep da fonte SUPORTE aposentava o que faltou. Agora: página 1 que não abre LANÇA (tenant com erro); página
// seguinte que não abre, prazo estourado ou teto de páginas com lote novo = `parcial` (o tenant fica fora do sweep).
async function paginarBuscadorSuporte(page, tenant, categoria, prazoMs, tetoPaginas = 60) {
  const bens = new Map();
  const DEADLINE = Date.now() + prazoMs;
  let parcial = null;
  for (let p = 1; p <= tetoPaginas; p++) {
    if (Date.now() > DEADLINE) { parcial = `prazo de ${Math.round(prazoMs / 60000)} min estourou na página ${p}`; break; }
    const antes = bens.size;
    try {
      await page.goto(`https://${tenant.domain}/buscador?categoria=${categoria}&page=${p}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await new Promise(r => setTimeout(r, 1200));
    } catch (e) {
      if (p === 1) throw new Error(`buscador não abriu: ${String(e?.message || e).slice(0, 80)}`, { cause: e });
      parcial = `página ${p} não abriu (${String(e?.message || e).slice(0, 60)})`;
      break;
    }
    const lotes = await suporteParsePagina(page);
    for (const l of lotes) { if (l.id && !bens.has(l.id)) bens.set(l.id, l); }
    if (bens.size === antes) break; // página sem novidade → acabou
    if (p === tetoPaginas) parcial = `teto de ${tetoPaginas} páginas ainda trazendo lote novo`;
  }
  return { bens, parcial };
}

async function scraperSuporte(browser) {
  console.log('  Suporte Leilões — plataforma white-label (/buscador?categoria=2 por tenant)...');
  return coletarPorTenant({ rotulo: 'Suporte Leilões', tabela: 'imoveis_leilao', fonte: 'SUPORTE', tenants: SUPORTE_TENANTS,
    prefixoDe: (t) => `sl_${t.domain.replace(/\..*/, '')}_`, coletarUm: (t) => scraperSuporteTenant(browser, t),
    confirmarFechados: (t, prefixo) => suporteRestantesFechados(browser, t, prefixo) });
}

// Tenant SUPORTE que voltou VAZIO com lote varrível no banco (06/12): abre a página de cada um e lê o status do
// leilão no JSON embutido. true só se TODOS abriram e TODOS estão fechados (leilão 90+). Mais de 15 restantes não é
// "o leiloeiro tirou uns lotes" — fica protegido sem conferir.
async function suporteRestantesFechados(browser, tenant, prefixo) {
  const { data, error } = await supabase.from('imoveis_leilao').select('fonte_id, url_lote')
    .eq('fonte', 'SUPORTE').eq('ativo', true).like('fonte_id', likePrefixo(prefixo))
    .or(`resultado_leilao.is.null,resultado_leilao.eq.vendido,resultado_apurado_em.is.null,resultado_apurado_em.lt.${new Date(Date.now() - 15 * 864e5).toISOString()}`)
    .limit(16);
  if (error) throw new Error(`restantes ilegíveis: ${error.message}`);
  if (!data?.length || data.length > 15) return false;
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  const statuses = [];
  try {
    for (const r of data) {
      if (!/^https?:\/\//.test(r.url_lote || '')) { statuses.push({ leilao: null, lote: null }); continue; }
      try {
        const resp = await page.goto(r.url_lote, { waitUntil: 'domcontentloaded', timeout: 30000 });
        const st = resp && resp.status() < 400 ? statusSuporteNavegado(r.url_lote, page.url(), await page.content()) : { leilao: null, lote: null };
        console.log(`    [${tenant.domain}] ${r.fonte_id}: HTTP ${resp?.status() ?? '?'} · leilão ${st.leilao ?? '?'} · lote ${st.lote ?? '?'}${st.retirado ? ' · retirado (a página do lote volta para a home)' : ''}`);
        statuses.push(st);
      } catch (e) {
        console.log(`    [${tenant.domain}] ${r.fonte_id}: página não abriu (${String(e?.message || e).slice(0, 60)})`);
        statuses.push({ leilao: null, lote: null });
      }
      await new Promise((res) => setTimeout(res, 250));
    }
  } finally { await page.close().catch(() => {}); }
  return todosFechadosNoSite(statuses);
}

// ─── SUPORTE LEILÕES — VEÍCULOS (piloto, 11/09) ────────────────────────────────
// Mesma plataforma white-label do bloco de imóveis acima, mesma URL só trocando
// `categoria=2` (imóveis) por `categoria=1` (veículos) — confirmado pelo recon de
// e-mail/segmento desta sessão (`_contato-leiloeiro.mjs`), que achou o link
// "Veículos" apontando exatamente para `/buscador?categoria=1` no LiderLeilões.
// NÃO confirmado ao vivo: se o CARD de veículo usa o MESMO seletor
// `article.lote-main` do card de imóvel (reaproveita `suporteParsePagina` por
// suposição de mesmo template — mesma classe de risco já documentada na Sodré
// veículos: nomes de campo/seletor não confirmados, por isso o `raw` completo é
// sempre guardado e marca/modelo/placa/km saem por REGEX, que não depende de
// seletor nenhum). OPT-IN só (SUPORTE_VEICULOS), mesmo motivo da Sodré: piloto
// aguardando validação de dado real antes de entrar na rodada diária.
function mapLoteSuporteVeiculo(l, tenant, modalidadeDetectada = null, textoDetalhe = '', anexosDetalhe = undefined, galeriaDetalhe = undefined, dataDetalhe = null) {
  if (!l || !l.id) return null;
  const titulo = String(l.descricao || l.tipo || '').replace(/\s+/g, ' ').trim();
  if (RE_SUPORTE_TESTE.test(`${titulo} ${l.href || ''}`)) return null;
  const loc = String(l.local || '').replace(/\s+/g, ' ').trim();
  const lm = loc.match(/^(.*?)\s*[-–]\s*([A-Za-z]{2})\s*$/);
  let cidade = lm ? lm[1].trim() : '';
  let uf = lm ? lm[2].toUpperCase() : '';
  if (!cidade || !uf) {
    // Título de VEÍCULO é "MARCA/MODELO" ("ONIBUS M.BENZ/LO 814", "MOTOCICLETA HONDA/CG 150"): lido
    // como "Cidade/UF", gravava cidade "Onibus M.benz" e UF "LO" (16/10, pendência 226). Só aceita
    // UF que existe e "cidade" que não traz marca nem tipo de veículo — senão, sem cidade (o edital
    // preenche depois; ver CIDADE NÃO ESQUECE).
    const dm = [titulo.match(/^\s*([A-Za-zÀ-ÿ .'-]{2,40})\s*\/\s*([A-Z]{2})\b/),
      ...[...String(titulo).matchAll(/([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]{1,39})\s*\/\s*([A-Z]{2})\b/g)].reverse()]
      .find((m) => m && UFS_BR.has(m[2]) && !MARCAS_VEICULO.test(m[1]) && !RE_TIPO_VEICULO_TITULO.test(m[1]));
    if (dm) { cidade = cidade || dm[1].trim(); uf = uf || dm[2].toUpperCase(); }
  }
  const tenantKey = tenant.domain.replace(/\..*/, '');
  const link = l.href ? (l.href.startsWith('http') ? l.href : `https://${tenant.domain}${l.href}`) : `https://${tenant.domain}/buscador?categoria=1`;
  const valorMin = parseBRL(l.valor || '');
  if (!valorMin) return null;
  const textoCompleto = `${titulo} ${loc}`;
  // Classificação de pátio recebe TAMBÉM o texto da página de detalhe (13/09) — antes ia só
  // título+local da LISTAGEM, texto curto demais pra conter qualquer um dos sinais que
  // classificarPatio() procura ("pátio", "comitente: banco" etc.), e por isso 118 dos 120
  // veículos capturados na primeira carga saíam 'indefinido' mesmo quando o leiloeiro tinha
  // escrito o sinal — só que na página do lote, não na listagem. O detalhe já era visitado
  // (é de lá que vem a modalidade, logo abaixo); isto só aproveita a MESMA visita, sem
  // requisição nova. Escopo isolado de propósito: só entra no texto de classificarPatio(),
  // nunca em `textoCompleto` (usado por marca/ano/placa/km/ipva/motor_alerta) — a página
  // inteira do lote tem menu/rodapé que poderia inventar marca ou ano errado nesses campos.
  const textoParaPatio = textoDetalhe ? `${textoCompleto} ${textoDetalhe}` : textoCompleto;
  const { status: statusPatio, motivo: statusPatioMotivo } = classificarPatio(textoParaPatio);
  // SUPORTE escreve "aaaa aaaa" (espaço) em vez do "aaaa/aaaa" (barra) que REGEX_ANO espera
  // (confirmado ao vivo: "...BRANCA 2017 2017 - SINISTRADO..."). Tenta a barra primeiro (caso
  // algum tenant use o outro formato) e só cai no espaço se não achou — mantém REGEX_ANO
  // (compartilhado com a Sodré) intocado, escopo só neste mapper.
  const anoMatch = textoCompleto.match(REGEX_ANO) || textoCompleto.match(/\b(19[5-9]\d|20[0-4]\d)\s+(19[5-9]\d|20[0-4]\d)\b/);
  // chassi/RENAVAM/placa/cor: só do bloco "Descrição" da página de detalhe (ver
  // extrairCamposDescricao) — nunca da página inteira. `placa` daqui é preferida à antiga
  // (que buscava REGEX_PLACA solto em textoCompleto, sem âncora — já documentado como fonte
  // de falso positivo, ex. "AUT 2014"); só cai pro método antigo se o detalhe não tiver o rótulo.
  const camposDescricao = extrairCamposDescricao(textoDetalhe);
  return {
    fonte: 'SUPORTE',
    fonte_id: `slv_${tenantKey}_${l.id}`,
    leiloeiro: tenant.leiloeiro,
    titulo: (titulo || `Veículo ${tenant.leiloeiro}`).slice(0, 180),
    descricao: (descricaoVeiculoSuporte(textoDetalhe) || titulo).slice(0, 3000),
    marca: textoCompleto.match(MARCAS_VEICULO)?.[0]?.toUpperCase() ?? null,
    tipo_veiculo: classificarTipoVeiculo(textoCompleto),
    modelo: extrairModeloPorBarra(textoCompleto),
    chassi: camposDescricao.chassi,
    renavam: camposDescricao.renavam,
    cor: camposDescricao.cor,
    ano_fabricacao: anoMatch?.[1] ? Number(anoMatch[1]) : null,
    ano_modelo: anoMatch?.[2] ? Number(anoMatch[2]) : null,
    placa: camposDescricao.placa ?? (textoCompleto.match(REGEX_PLACA)?.[1]?.toUpperCase().replace(/\s/g, '') ?? null),
    km: textoCompleto.match(REGEX_KM)?.[1] ? Number(textoCompleto.match(REGEX_KM)[1].replace(/\./g, '')) : null,
    valor_minimo: valorMin,
    valor_avaliacao: null,
    // Sempre null hoje: SUPORTE não expõe avaliação de veículo na listagem (mesma limitação
    // de `valor_avaliacao` acima). Fica pronto para quando/se isso mudar — sem avaliação,
    // `descontoPercentualVeiculo` já devolve null sozinho, sem precisar de código extra aqui.
    desconto_percentual: descontoPercentualVeiculo(valorMin, null),
    // Rótulo ESTRUTURADO da própria página de detalhe ("Tipo Judicial"/"Tipo Extrajudicial",
    // confirmado ao vivo em 2 lotes reais, 11/09) — não é regex tentando adivinhar por texto
    // solto (essa forma de erro já mordeu o SOLEON hoje mais cedo). 'nao_identificado' honesto
    // quando o detalhe não foi visitado (teto de MAX_DETALHE) ou não trouxe o rótulo — nunca
    // deixa o lote de fora por causa disso (mesmo princípio de classificarPatio()).
    modalidade: modalidadeDetectada || 'nao_identificado',
    cidade: cidade ? toTitleCase(cidade) : null,
    estado: /^[A-Z]{2}$/.test(uf) ? uf : null,
    link_lote: link,
    fotos: montarFotos(l.foto, galeriaDetalhe),
    anexos: anexosDetalhe,
    forma_pagamento: 'a_vista',
    data_leilao: dataDetalhe || l.prazo || null,   // `prazo` = front novo (Golden Lance), que já o traz na lista
    status_patio: statusPatio,
    status_patio_motivo: statusPatioMotivo,
    motor_alerta: REGEX_MOTOR_ALERTA.test(textoCompleto) || null,
    ipva_situacao: (textoCompleto.match(REGEX_IPVA)?.[1] || '').toUpperCase() || null,
    is_sucata: false,   // o gatilho do banco recalcula por título + descrição; sem mandar, um "true" errado nunca saía
    ativo: true,
    raw: l,
    atualizado_em: new Date().toISOString(),
  };
}

// Texto puro da página de detalhe (tags fora) — usado tanto pra achar a modalidade
// estruturada quanto pra dar a classificarPatio() o texto que ela precisa (13/09, ver
// motivo em textoDetalhePorLote/scraperSuporteVeiculosTenant abaixo).
function htmlParaTextoPlano(html) {
  if (!html) return '';
  return String(html).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ');
}

// ── ANEXOS (PDF) — dois extratores, mesmo padrão do anexos da Superbid/imóvel (13/09,
// pedido do dono: "lembre de trazer... anexos"), generalizados pra qualquer piloto de
// veículo. Nunca derruba a coleta: falha vira `undefined` (sem anexos), nunca erro.
//
// (a) De um OBJETO (payload de API já em JSON, como a oferta da Superbid ou o `raw` da
// Sodré) — varre recursivamente por qualquer URL .pdf, rotulando pelo objeto que a contém.
function extrairAnexosPdfDeObjeto(obj) {
  try {
    const out = [], vis = new Set(), objSeen = new Set();
    const add = (url, label) => {
      if (!url || typeof url !== 'string') return;
      // `<br>` DENTRO da URL vem assim do payload (autoarremate via Superbid, 30/09) — link quebrado.
      const u = (url.startsWith('//') ? `https:${url}` : url).replace(/<br\s*\/?>|\s+/gi, '');
      if (!/\.pdf(\?|#|$)/i.test(u) || vis.has(u) || !ehDocumento(u, label || '', '')) return; // mesmo portão central (_doc-scan.js) de todo anexo
      vis.add(u);
      const t = `${label || ''} ${u}`.toLowerCase();
      const tipo = /matr[ií]cul/.test(t) ? 'matricula' : /(laudo|avalia)/.test(t) ? 'laudo'
                 : (/(edital|regulament|condi[çc])/.test(t) || RE_PDF_DO_EVENTO.test(u)) ? 'edital' : 'outro';
      out.push({ nome: tipo.charAt(0).toUpperCase() + tipo.slice(1), url: u, tipo });
    };
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 5) return;
      if (Array.isArray(node)) { for (const it of node) walk(it, depth + 1); return; }
      const url = node.url || node.link || node.href || node.fileUrl || node.path || node.value || node.document || node.attachmentUrl;
      if (typeof url === 'string' && /\.pdf(\?|#|$)/i.test(url)) add(url, JSON.stringify(node));
      for (const k in node) { const v = node[k]; if (v && typeof v === 'object' && !objSeen.has(v)) { objSeen.add(v); walk(v, depth + 1); } }
    };
    walk(obj, 0);
    for (const m of (JSON.stringify(obj).match(/https?:\\?\/\\?\/[^"'\s\\]*\.pdf/gi) || [])) add(m.replace(/\\\//g, '/'), '');
    return out.length ? out.slice(0, 12) : undefined;
  } catch { return undefined; } // padrao-ok: best-effort — falha em achar anexo nunca pode derrubar a coleta do lote
}

// (b) De um HTML cru (página de detalhe DOM-based — Suporte/Mega/WebLeilões) — regex
// direto na string, classificando pelo texto NAS PROXIMIDADES do link (a página não tem
// um objeto JS pra ler `label` como no caso da API).
function extrairAnexosPdfDeHtml(html) {
  if (!html) return undefined;
  try {
    const out = []; const vis = new Set();
    const re = /https?:\/\/[^\s"'<>]+\.pdf(?:\?[^\s"'<>]*)?/gi;
    let m;
    while ((m = re.exec(html))) {
      const url = m[0];
      if (vis.has(url)) continue;
      vis.add(url);
      // PDFs do RODAPÉ do site (10/10): a Superbid põe em toda página os 5 PDFs institucionais
      // (cookies, privacidade, termos de uso...) — ~690 lotes os gravavam como anexo, e como o
      // relatório lê só os 5 primeiros, o documento real do lote ficava de fora.
      if (/\/politicas-institucionais\/|blog\.superbid\.net\/|\/(?:aviso-de-cookies|aviso-de-privacidade|termos-de-uso[^/]*|politica-de-privacidade)\.pdf/i.test(url)) continue;
      // O NOME DO ARQUIVO decide primeiro (30/09): o texto ANTES do link termina no rótulo do link
      // ANTERIOR — no MEGA, `megaleiloes_laudo_*.pdf` saía "Edital" e `megaleiloes_edital_*` saía
      // "Outro" (um deslocado do outro). Só sem pista no nome é que o contexto conta.
      const nomeArq = url.split('?')[0].split('/').pop().toLowerCase();
      const contexto = html.slice(Math.max(0, m.index - 120), m.index).toLowerCase();
      const classe = (t) => /matr[ií]cul/.test(t) ? 'matricula' : /(laudo|avalia|vistoria)/.test(t) ? 'laudo'
                 : /(edital|regulament|condi[çc])/.test(t) ? 'edital' : null;
      const tipo = classe(nomeArq) || classe(contexto) || 'outro';
      out.push({ nome: tipo.charAt(0).toUpperCase() + tipo.slice(1), url, tipo });
      if (out.length >= 12) break;
    }
    return out.length ? out : undefined;
  } catch { return undefined; } // padrao-ok: best-effort — falha em achar anexo nunca pode derrubar a coleta do lote
}

// Visita a página de DETALHE de até `max` itens (bounded, best-effort) para dar a
// classificarPatio() texto além do título/localização da LISTAGEM — mesmo princípio
// aplicado à Suporte (13/09): o sinal de pátio ("pátio", "comitente: banco" etc.) costuma
// estar na página do lote, não na listagem, e a listagem sozinha é curta demais pra conter.
// `getUrl`/`getId` extraem URL e chave de dedup de cada item; devolve Map id→texto plano.
// Devolve Map id → { texto, anexos } — texto pro reforço de classificarPatio(), anexos
// (13/09, pedido do dono) pros PDFs (edital/laudo) que a página do lote exponha.
// JANELA ROTATIVA POR DIA (13/09, achado ao validar o fix do LJUD ao vivo): sem isto,
// catálogos maiores que `max` visitam SEMPRE a mesma fatia inicial (`itens` é reconstruído
// do zero em toda rodada, na mesma ordem) — prende status_patio='confirmado' pra sempre
// numa fração pequena do acervo. Medido em produção no mesmo dia: LJUD 11 confirmados de
// 1.036 (1,1%) antes da rotação; SUPERBID 36 de 3.200 (1,1%) — mesmo padrão, ainda sem
// corrigir ali. Desloca o início da fatia pelo dia do ano; ao longo de
// ceil(total/max) dias o catálogo inteiro passa pela visita de detalhe pelo menos 1 vez, e
// então recomeça. Sem efeito quando o catálogo já cabe inteiro em `max` (offset sempre 0).
function janelaRotativaPorDia(itens, max) {
  if (itens.length <= max) return itens;
  const diaDoAno = Math.floor((Date.now() - new Date(new Date().getUTCFullYear(), 0, 0).getTime()) / 86_400_000);
  const offset = diaDoAno % itens.length;
  return offset ? [...itens.slice(offset), ...itens.slice(0, offset)] : itens;
}

async function visitarTextoDetalhe(browser, itens, { getUrl, getId, max = 60, label = '', galeria = null }) {
  const mapa = new Map();
  if (!itens.length) return mapa;
  const janela = janelaRotativaPorDia(itens, max);
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  let visitados = 0;
  try {
    for (const item of janela) {
      if (visitados >= max) break;
      const url = getUrl(item);
      const id = getId(item);
      if (!url || !id) continue;
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        const html = await page.content();
        // `galeria` (29/09): fotos do lote lidas da MESMA página — ver scripts/lib/galeria-veiculo.mjs.
        mapa.set(id, { texto: htmlParaTextoPlano(html), anexos: extrairAnexosPdfDeHtml(html), fotos: galeria ? galeria(html, item) : undefined });
        visitados++;
        await new Promise(r => setTimeout(r, 250));
      } catch (e) {
        visitados++;
        console.log(`    ${label} detalhe ${id}: ${String(e?.message || e).slice(0, 60)}`);
      }
    }
  } finally { await page.close().catch(() => {}); } // padrao-ok: fechar página best-effort, mesmo padrão de scraperSuporteVeiculosTenant
  if (visitados) console.log(`    ${label}: ${visitados} páginas de detalhe visitadas (pátio + anexos)`);
  return mapa;
}

// "Tipo Judicial"/"Tipo Extrajudicial" — rótulo ESTRUTURADO da página de detalhe do veículo
// (recon-modalidade-veiculo.mjs, 11/09, 2 lotes reais confirmados: "Tipo Judicial Recebimento
// de lances Somente online"). O leiloeiro classifica; não é inferência nossa.
function modalidadeSuporteVeiculo(txt) {
  if (!txt) return null;
  const m = txt.match(/\bTipo\s+(Judicial|Extrajudicial)\b/i);
  return m ? m[1].toLowerCase() : null;
}

async function scraperSuporteVeiculosTenant(browser, tenant) {
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  // Teto menor que o do bloco de imóveis: é piloto, catálogo de veículo por tenant
  // tende a ser bem menor. Teto de 100 páginas (23/12): a Líder tem 65 e as 5 últimas nunca eram lidas. `page=`, não `pagina=` — ver scraperSuporteTenant (21/10).
  let bens, parcial;
  if (tenant.lotesRsc) { await page.close().catch(() => {}); ({ bens, parcial } = await paginarLotesRscSuporte(tenant)); }
  else {
    try { ({ bens, parcial } = await paginarBuscadorSuporte(page, tenant, 1, 5 * 60 * 1000, 100)); }
    finally { await page.close().catch(() => {}); }
  }

  // VISITA À PÁGINA DO LOTE PARA PEGAR A MODALIDADE (11/09, pedido do dono) — mesmo padrão
  // e mesmo teto (env própria) já usado pra data de praça em `scraperSuporteTenant`
  // (imóveis). Acesso GRÁTIS, mesma origem da listagem, sem Bright Data.
  const MAX_DETALHE = Number(process.env.SUPORTE_VEIC_MAX_DETALHE || 60);
  const modalidadePorLote = new Map();
  // Texto puro da página de detalhe, por lote — reaproveitado pela classificação de pátio
  // em mapLoteSuporteVeiculo (ver comentário lá). Mesma visita da modalidade, custo zero extra.
  const textoDetalhePorLote = new Map();
  // Anexos PDF (edital/laudo), da mesma visita (13/09, pedido do dono) — custo zero extra.
  const anexosPorLote = new Map();
  // Galeria do bem, da mesma visita (29/09) — ver scripts/lib/galeria-veiculo.mjs.
  const fotosPorLote = new Map();
  // Data do leilão, da mesma visita (24/12): até aqui TODO veículo SUPORTE era gravado sem data e ficava na busca depois do leilão.
  const dataPorLote = new Map();
  if (bens.size) {
    const paginaLote = await browser.newPage();
    await paginaLote.setUserAgent(USER_AGENT);
    let visitados = 0, comModalidade = 0;
    try {
      // RODÍZIO (19/12, #291): o teto lia sempre os MESMOS primeiros lotes da listagem; do 61º em diante nunca havia
      // descrição/anexos. A ordem gira a cada 6 h e, com a descrição preservada no upsert, a cobertura acumula.
      const lista = [...bens.values()];
      const giro = lista.length > MAX_DETALHE ? Math.floor(Date.now() / (6 * 3600e3)) % lista.length : 0;
      for (const l of [...lista.slice(giro), ...lista.slice(0, giro)]) {
        if (visitados >= MAX_DETALHE) break;
        const href = l.href ? (l.href.startsWith('http') ? l.href : `https://${tenant.domain}${l.href}`) : '';
        if (!href || !/\/lote\//.test(href)) continue;
        try {
          await paginaLote.goto(href, { waitUntil: 'domcontentloaded', timeout: 30000 });
          const html = await paginaLote.content();
          const txt = htmlParaTextoPlano(html);
          textoDetalhePorLote.set(l.id, txt);
          dataPorLote.set(l.id, dataDoLeilaoSuporte(html));
          anexosPorLote.set(l.id, extrairAnexosPdfDeHtml(html));
          fotosPorLote.set(l.id, galeriaDoHtml('SUPORTE', html, { capa: l.foto }));
          const mod = modalidadeSuporteVeiculo(txt);
          if (mod) { modalidadePorLote.set(l.id, mod); comModalidade++; }
          visitados++;
          await new Promise(r => setTimeout(r, 250));
        } catch (e) {
          visitados++;
          console.log(`    [${tenant.domain}] veículo ${l.id} sem detalhe: ${String(e?.message || e).slice(0, 60)}`);
        }
      }
    } finally { await paginaLote.close().catch(() => {}); }
    if (visitados) console.log(`    [${tenant.domain}] modalidade: ${comModalidade}/${visitados} identificados`);
  }

  const veiculos = [];
  const seen = new Set();
  const dataPorLeilao = dataPorLeilaoSuporte([...dataPorLote].map(([id, data]) => ({ href: bens.get(id)?.href, data })));
  for (const l of bens.values()) {
    const dataLote = dataPorLote.has(l.id) ? dataPorLote.get(l.id) : dataPorLeilao.get(nomeDoLeilaoSuporte(l.href));
    const row = mapLoteSuporteVeiculo(l, tenant, modalidadePorLote.get(l.id) || null, textoDetalhePorLote.get(l.id) || '', anexosPorLote.get(l.id), fotosPorLote.get(l.id), dataLote);
    if (!row || seen.has(row.fonte_id)) continue;
    seen.add(row.fonte_id);
    veiculos.push(row);
  }
  if (veiculos.length) console.log(`    [${tenant.domain}] ${tenant.leiloeiro}: ${veiculos.length} veículos (${bens.size} lotes)${parcial ? ` · PARCIAL: ${parcial}` : ''}`);
  if (parcial) veiculos.parcial = parcial;
  return veiculos;
}

// Front "/lotes" com a lista no RSC (14/12, Golden Lance). Fetch simples; só lote ABERTO. Lista menor que o `total` que o
// próprio site declara = parcial (a varredura não desliga quem não foi lido). Página que não abre no meio também.
async function paginarLotesRscSuporte(tenant) {
  const bens = new Map();
  let parcial = null, total = null, paginas = 1, lidos = 0;
  for (let p = 1; p <= Math.min(paginas, 40); p++) {
    const url = `https://www.${tenant.domain}/lotes?categoria=${encodeURIComponent('Veículos')}&page=${p}`;
    let html = null;
    try {
      const r = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'pt-BR,pt;q=0.9' }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      html = await r.text();
    } catch (e) {
      if (p === 1) throw new Error(`lista /lotes não abriu: ${String(e?.message || e).slice(0, 80)}`, { cause: e });
      parcial = `página ${p} de ${paginas} não abriu (${String(e?.message || e).slice(0, 60)})`;
      break;
    }
    const pg = lotesDaPagina(html);
    if (!pg) {
      if (p === 1) throw new Error('lista /lotes sem o payload de lotes — o front mudou de novo');
      parcial = `página ${p} sem o payload de lotes`;
      break;
    }
    if (p === 1) { total = pg.total; paginas = pg.pages || 1; }
    lidos += pg.lots.length;
    for (const l of pg.lots) {
      if (!loteAberto(l)) continue;
      const c = cardDoLote(l);
      if (c && !bens.has(c.id)) bens.set(c.id, c);
    }
    await new Promise(r => setTimeout(r, 400));
  }
  if (!parcial && total != null && lidos < total) parcial = `leu ${lidos} de ${total} lotes que o site declara`;
  console.log(`    [${tenant.domain}] /lotes: ${lidos} lido(s) de ${total ?? '?'} · ${bens.size} aberto(s)`);
  return { bens, parcial };
}

async function scraperSuporteVeiculosTodos(browser) {
  console.log('  Suporte Leilões (veículos, piloto) — /buscador?categoria=1 por tenant...');
  return coletarPorTenant({ rotulo: 'Suporte Leilões (veículos)', tabela: 'veiculos_leilao', fonte: 'SUPORTE', tenants: SUPORTE_TENANTS,
    prefixoDe: (t) => `slv_${t.domain.replace(/\..*/, '')}_`, coletarUm: (t) => scraperSuporteVeiculosTenant(browser, t) });
}

// ─── GRUPO LANCE ──────────────────────────────────────────────────────────────
// Leiloeiro grande (MG/nacional), server-rendered (Yii2, sem Cloudflare). Catálogo
// de imóveis em /imoveis?page=N. Cada card é .card-item[data-key={id}] com:
// a.card-title (título com área/endereço), .card-price (valor), a.card-locality
// (Cidade, UF), a[href*="/leiloes/"] (modalidade), foto no background da a.card-image
// (//cdn.grupolance.com.br/...). Detalhe server-rendered → docs via enriquecerDocumentosLote.
const GL_BASE = 'https://www.grupolance.com.br';

function mapLoteGrupoLance(l) {
  if (!l || !l.id) return null;
  // Anúncio de TESTE do próprio site (06/10: "TESTE 1/2/3", gl_28937/28938/28969, ativos na vitrine
  // e sem data). Não é imóvel. Fora da coleta, o sweep os desliga como sumiu_da_fonte.
  if (/^\s*teste\b/i.test(String(l.titulo || '')) || /\/teste-\d+-\d+\/?$/i.test(String(l.href || ''))) return null;
  // Limpa o glitch de scraping "sImóvel, 12.796,46m²…" (char extra colado ao início do
  // título): uma letra minúscula solta grudada numa Maiúscula no começo é artefato.
  const titulo = String(l.titulo || '').replace(/\s+/g, ' ').trim().replace(/^[a-zà-ÿ](?=[A-ZÀ-Þ])/, '');
  // "Cidade, UF" da card-locality; fallback: UF/cidade da URL /imoveis/{cat}/{uf}/{cidade}/...
  let cidade = '', uf = '';
  const lm = String(l.local || '').match(/^(.*?),\s*([A-Za-z]{2})\s*$/);
  if (lm) { cidade = lm[1].trim(); uf = lm[2].toUpperCase(); }
  const um = String(l.href || '').match(/\/imoveis\/[^/]+\/([a-z]{2})\/([^/]+)\//i);
  if (!uf && um) uf = um[1].toUpperCase();
  if (!cidade && um) cidade = toTitleCase(um[2].replace(/-/g, ' '));
  const ext = extrairDaDescricao(titulo);
  const foto = l.foto ? (l.foto.startsWith('//') ? `https:${l.foto}` : l.foto) : null;
  const href = l.href ? (l.href.startsWith('http') ? l.href : `${GL_BASE}${l.href}`) : `${GL_BASE}/imoveis`;
  return {
    fonte: 'GRUPOLANCE',
    fonte_id: `gl_${l.id}`,
    titulo: (titulo || `Imóvel Grupo Lance ${l.id}`).slice(0, 180),
    tipo: normalizarTipo(titulo),
    modalidade: (/judicial/i.test(l.modalidade || '') && !/extra/i.test(l.modalidade || '')) ? 'judicial' : 'extrajudicial',
    estado: /^[A-Z]{2}$/.test(uf) ? uf : '',
    cidade: cidade || '',
    bairro: '',
    endereco: '',
    valor_avaliacao: 0,
    valor_minimo: parseBRL(l.valor || ''),
    area_m2: ext.area_m2 || 0,
    ocupacao: ext.ocupacao || null,
    descricao: titulo.slice(0, 500),
    link_edital: href,
    url_lote: href,
    link_foto: (foto && /^https?:\/\//.test(foto)) ? foto : null,
    leiloeiro: 'Grupo Lance',
    data_leilao: null,
    forma_pagamento: 'a_vista',
  };
}

function grupoLanceParsePagina(page) {
  return page.evaluate(() => {
    const out = [];
    document.querySelectorAll('.card-item[data-key]').forEach((c) => {
      const id = c.getAttribute('data-key');
      if (!id) return;
      const t = c.querySelector('a.card-title');
      const loc = c.querySelector('a.card-locality');
      const modal = c.querySelector('.card-info a[href*="/leiloes/"]');
      const img = c.querySelector('a.card-image');
      const bg = img ? (img.getAttribute('style') || '') : '';
      const foto = (bg.match(/url\(([^)'"]+)/) || [])[1] || null;
      out.push({
        id,
        href: t ? (t.getAttribute('href') || '') : '',
        titulo: (t?.getAttribute('title') || t?.textContent || '').trim(),
        valor: (c.querySelector('.card-price')?.textContent || '').trim(),
        local: (loc?.getAttribute('title') || loc?.textContent || '').trim(),
        modalidade: (modal?.textContent || '').trim(),
        foto,
      });
    });
    return out;
  }).catch(() => []);
}

async function scraperGrupoLance(browser) {
  console.log('  Grupo Lance — server-rendered (/imoveis, paginado)...');
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  const bens = new Map();
  const DEADLINE = Date.now() + 7 * 60 * 1000;
  // FALHA NÃO É FIM DE CATÁLOGO (06/10). Em 05/10 o site devolveu 403 ao runner e a coleta parou
  // em 32 de 377 lotes com status "ok" da paginação: `catch { break; }` e a página de bloqueio
  // (sem cartões) eram lidos como "acabaram as páginas". Agora erro de navegação, HTTP >= 400 ou
  // teto de tempo marcam `coletaParcial` — a trava do salvarEFinalizar não aposenta ninguém.
  let parcial = null;
  try {
    for (let p = 1; p <= 60; p++) {
      if (Date.now() > DEADLINE) { parcial = `teto de tempo na página ${p}`; console.log('    Grupo Lance: teto de tempo atingido'); break; }
      const antes = bens.size;
      let resp = null;
      try {
        resp = await page.goto(`${GL_BASE}/imoveis?pagina=${p}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await new Promise(r => setTimeout(r, 900));
      } catch (e) {
        parcial = `página ${p}: ${String(e?.message || e).slice(0, 60)}`;
        break;
      }
      const st = resp ? resp.status() : 0;
      if (st >= 400 || !resp) { parcial = `página ${p}: HTTP ${st || 'sem resposta'}`; break; }
      const lotes = await grupoLanceParsePagina(page);
      for (const l of lotes) { if (l.id && !bens.has(l.id)) bens.set(l.id, l); }
      if (bens.size === antes) break; // página 200 sem novidade → fim da paginação
    }
  } finally { await page.close().catch(() => {}); }
  if (parcial) console.log(`    ⚠️ Grupo Lance: coleta PARCIAL (${parcial}) — ${bens.size} lotes lidos até aqui`);

  const imoveis = [];
  const seen = new Set();
  for (const l of bens.values()) {
    const row = mapLoteGrupoLance(l);
    if (!row || !row.valor_minimo || seen.has(row.fonte_id)) continue;
    seen.add(row.fonte_id);
    imoveis.push(row);
  }
  console.log(`    Grupo Lance: ${imoveis.length} imóveis mapeados (${bens.size} lotes)`);
  if (parcial) imoveis.coletaParcial = `GRUPOLANCE: ${parcial}`;
  return imoveis;
}

// CONTAGEM NO BANCO, não no JavaScript (30/08). Isto fazia `.select('fonte').eq('ativo', true)`
// e contava as linhas aqui — só que o PostgREST devolve no MÁXIMO 1.000 linhas por requisição e
// não havia `.range()`. O painel imprimia as mil primeiras como se fossem o acervo. A prova é
// aritmética: no relatório que o dono viu, 818+52+40+37+30+9+3+3+2+2+1+1+1+1 = **1.000 exatos**,
// com a CEF marcada 818 quando tinha 23.484 ativos, e HASTA/LJUD/MEGA/SOLD/GRUPOLANCE ausentes
// da lista — ausência que se lê como "essa fonte não traz nada".
// Mesma raiz do `.limit(12)` de 12/08: janela de TRANSPORTE tratada como se fosse o conjunto.
async function relatorioCapitacao() {
  const { data, error } = await supabase.rpc('acervo_por_fonte');
  // Sem este ramo, falha de leitura viraria um painel vazio — "nenhuma fonte captou nada",
  // que é a conclusão oposta e igualmente convincente.
  if (error || !Array.isArray(data)) {
    console.log(`\n📊 Captação atual por leiloeiro: NÃO FOI POSSÍVEL LER (${error?.message || 'resposta inesperada'}) — isto não é acervo vazio.`);
    return;
  }
  const total = data.reduce((s, r) => s + Number(r.ativos || 0), 0);
  console.log(`\n📊 Captação atual por leiloeiro (${total.toLocaleString('pt-BR')} ativos):`);
  for (const { fonte, ativos } of data) {
    console.log(`   ${String(fonte).padEnd(14)} ${Number(ativos).toLocaleString('pt-BR')} imóveis`);
  }
  console.log();
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────

// Valor de AVALIAÇÃO ancorado na palavra "avaliação" no texto da página (espelho de
// api/enriquecer-lote.js:extrairAvaliacao — duplicado aqui para o script não arrastar
// as dependências de runtime da API). 1º valor plausível ganha.
export function extrairAvaliacaoHtml(html) {
  if (!html) return null;
  const txt = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ');
  const re = /avalia[cç][aã]?[o]?\w*[^R$\d]{0,18}R?\$?\s*(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})/gi;
  let m;
  while ((m = re.exec(txt))) {
    const v = parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
    if (v && v >= 1000 && v < 100000000) return v;
  }
  return null;
}

// PREÇO AO VIVO da página do LOTE (03/09, achado do bloco 3 — WEBLEILOES). A "venda direta"
// deste site é lance vivo ("Valor atual" / "Incremento mínimo" / "Ver histórico de lances"),
// e o card da LISTAGEM pode divergir do que o comprador vê na hora de dar lance: um caso
// confirmado mostrava R$ 1.561.083,14 na listagem (== avaliação/2, o que a fórmula de
// antigo `mapLoteWebLeiloes` (até 07/10) produzia a partir do badge "50%") contra R$ 780.541,57 na página do lote,
// no MESMO dia da coleta. Ancorado em "valor atual"/"lance mínimo"/"lance inicial" — o rótulo
// que o site usa varia por tipo de oferta (leilão vs venda direta).
function extrairValorAtualWebLeiloesHtml(html) {
  if (!html) return null;
  const txt = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ');
  const re = /(?:valor\s*atual|lance\s*m[ií]nimo|lance\s*inicial)[^R$\d]{0,18}R?\$?\s*(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})/gi;
  let m;
  while ((m = re.exec(txt))) {
    const v = parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
    if (v && v >= 1000 && v < 100000000) return v;
  }
  return null;
}

// Enriquecimento GENÉRICO de documentos por lote (serve para QUALQUER leiloeiro).
// Roda no NAVEGADOR REAL (renderiza JS), então captura Edital / Matrícula / Laudo
// de Avaliação / Modelo de Proposta que o fetch simples do on-demand não enxerga
// (páginas de detalhe com documentos montados por JavaScript). Os links entram em
// `anexos` (jsonb) — NÃO mexemos em link_edital (que continua sendo a página do
// lote para o botão "Acessar leiloeiro"); só preenchemos link_matricula se vazio.
// Bounded por cap + deadline: preenche progressivamente entre as execuções diárias
// (mesmo ritmo do CEF). NUNCA lança — enriquece em memória; se um lote falhar, ele
// segue com o que já tinha e o scrape/salvamento continua normalmente.
// 20/09: extraída do meio de enriquecerDocumentosLote() — precisa ser chamada em DOIS
// lugares (o filtro de `alvos`, ANTES de decidir quem revisitar, e o patch de descrição
// depois de baixar o HTML). Mesma regra de `api/enriquecer-lote.js` (`descEcoDoTitulo`): só
// considera eco quando o que sobra depois de tirar o título é pouco (< 40 chars — cobre o
// padrão ZUK `[tituloCompleto, ocupação].join(' · ')`, mesmo defeito medido em 17/08 pra
// SUPERBID/PESTANA/LJUD/BIASI).
function descricaoEhEcoDoTitulo(im) {
  const d = String(im.descricao || '').trim();
  const t = String(im.titulo || '').trim();
  // FRAZAO (23/12): o card grava "título · endereço" (endereço longo passava por descrição e segurava o eco), e o
  // extrator genérico gravou a cláusula de regularização no lugar do texto do imóvel. Os dois são "sem descrição".
  if (im.fonte === 'FRAZAO' && (/^(?:Eventual regulariza|Caber[áa] ao Arrematante verificar)/i.test(d)
    || d === [t, String(im.endereco || '').trim()].filter(Boolean).join(' · '))) return true;
  return !d || (t && d.replace(t, '').replace(/[\s—·|-]+/g, '').length < 40);
}

// Fontes cuja página de lote tem regra de galeria em lib/galeria-veiculo.mjs (medida em HTML real).
const FONTES_GALERIA_DETALHE = new Set(['ZUK', 'MEGA', 'SUPORTE', 'BIASI', 'GRUPOLANCE', 'HASTAPUBLICA', 'VIP']);

// EDITAL DO EVENTO VALE PARA O EVENTO INTEIRO (22/10, #290). Na plataforma Suporte o edital é do LEILÃO
// (static.suporteleiloes.com.br/<tenant>/leiloes/<id>/documentos/…pdf) e aparece igual em todo lote dele; o
// enriquecimento visita 120 lotes por dia, então num evento de 500 lotes (Líder, evento 569) a maioria ficava sem.
// Medido em 22/10: 432 de 699 ativos sem edital em eventos cujo vizinho já o tinha. Copia só o anexo de EVENTO
// (o arquivo do BEM, …/bens/<id>/arquivos/, é de cada lote e nunca é copiado).
function compartilharEditalDoEvento(imoveis, rotulo) {
  const RE_DOC_EVENTO = /\/leiloes\/\d+\/documentos\//i;
  const evento = (im) => (String(im.url_lote || '').match(/^(.*)\/lote\//) || [])[1] || null;
  const porEvento = new Map();
  for (const im of imoveis) {
    const ev = evento(im);
    const ed = ev && Array.isArray(im.anexos) && im.anexos.find(a => a?.tipo === 'edital' && RE_DOC_EVENTO.test(a.url || ''));
    if (ed && !porEvento.has(ev)) porEvento.set(ev, ed);
  }
  let n = 0;
  for (const im of imoveis) {
    const ed = porEvento.get(evento(im));
    if (!ed) continue;
    const anexos = Array.isArray(im.anexos) ? im.anexos : [];
    if (anexos.some(a => a?.tipo === 'edital')) continue;
    im.anexos = [...anexos, { ...ed }];
    n++;
  }
  if (n) console.log(`    ${rotulo}: edital do evento copiado para ${n} lote(s) do mesmo leilão`);
  return n;
}

async function enriquecerDocumentosLote(browser, imoveis, { cap = 150, deadlineMs = 8 * 60 * 1000 } = {}) {
  // MERGE do que o BANCO já tem ANTES de decidir quem visitar (P3 de 21/08). Sem isto,
  // dois defeitos da mesma classe da regressão de datas da CEF: (a) o upsert diário do
  // card regrava 0 por cima da avaliação/área que o enriquecimento conquistou ontem;
  // (b) faltaAval/faltaArea olhavam só a linha FRESCA (sempre 0 p/ BIASI/GL/SODRE/VIP),
  // então o cap revisitava os MESMOS primeiros lotes todo dia e a cauda nunca chegava.
  // Best-effort: erro de leitura → segue como antes (revisita; upsert idempotente).
  try {
    const ids = (imoveis || []).map(im => im.fonte_id).filter(Boolean);
    for (let i = 0; i < ids.length; i += 200) {
      // padrao-ok: leitura best-effort de merge; falha só faz revisitar lote conhecido, nunca corrompe
      const { data } = await supabase.from('imoveis_leilao')
        .select('fonte_id, area_m2, valor_avaliacao, link_matricula, link_regras_venda, anexos, descricao, endereco, cep, ocupacao, fotos')
        .in('fonte_id', ids.slice(i, i + 200));
      for (const db of data || []) {
        const im = imoveis.find(x => x.fonte_id === db.fonte_id);
        if (!im) continue;
        // DESCRIÇÃO/ENDEREÇO/CEP/OCUPAÇÃO conquistados num dia anterior (07/10, #141). O upsert
        // grava `...im`, e o card do dia traz a descrição como ECO do título e o endereço vazio:
        // todo lote que ficava fora do rodízio de visitas daquele dia voltava ao eco no banco.
        // Mesmo defeito que este merge já resolvia para área/avaliação/documentos (21/08).
        if (descricaoEhEcoDoTitulo(im) && db.descricao && !descricaoEhEcoDoTitulo({ fonte: im.fonte, titulo: im.titulo, endereco: im.endereco, descricao: db.descricao })) im.descricao = db.descricao;
        if (!im.endereco && db.endereco) im.endereco = db.endereco;
        if (!im.cep && db.cep) im.cep = db.cep;
        if (!im.ocupacao && db.ocupacao) im.ocupacao = db.ocupacao;
        // GALERIA já gravada (08/10): sem isto o lote parecia "sem galeria" todo dia e voltava ao rodízio.
        if (Array.isArray(db.fotos) && db.fotos.length > (Array.isArray(im.fotos) ? im.fotos.length : 0)) im.fotos = db.fotos;
        if (!(Number(im.area_m2) > 0) && Number(db.area_m2) > 0) im.area_m2 = Number(db.area_m2);
        // Avaliação = mínimo gravada por MEGA/ZUK antes de 23/12 era o lance inicial copiado (ver mapearMega):
        // trazê-la de volta impediria a página do lote de ser lida e o valor errado ficaria para sempre.
        if (!(Number(im.valor_avaliacao) > 0) && Number(db.valor_avaliacao) > 0 && !avaliacaoEraOMinimo(im, db.valor_avaliacao)) im.valor_avaliacao = Number(db.valor_avaliacao);
        // REEXAMINA o que já estava gravado antes de carregar pra frente (achado 19/09, chácara
        // SUPERBID: 3 de 5 anexos eram texto de compartilhamento, gravados ANTES do reforço em
        // _doc-scan.js). Sem isto, lixo que um dia passou pelo filtro furado ficava imune para
        // sempre — o mesmo `atuais.filter(ehDocumento)` que `api/enriquecer-lote.js` já faz no
        // caminho sob-demanda, replicado aqui porque este merge (coleta periódica) é um segundo
        // ponto de entrada que nunca tinha o mesmo portão. link_matricula/link_regras_venda
        // também passam pelo portão — um .pdf de verdade sempre passa (RE_DOC_EXT), então isto
        // só derruba o que já era lixo.
        const base = im.url_lote || im.link_edital || '';
        if (!im.link_matricula && db.link_matricula && ehDocumento(db.link_matricula, 'Matrícula', base)) im.link_matricula = db.link_matricula;
        if (!im.link_regras_venda && db.link_regras_venda && ehDocumento(db.link_regras_venda, 'Regras', base)) im.link_regras_venda = db.link_regras_venda;
        if (!(Array.isArray(im.anexos) && im.anexos.length) && Array.isArray(db.anexos) && db.anexos.length) {
          im.anexos = db.anexos.filter(a => ehDocumento(a?.url, a?.nome || '', base));
        }
        // DESALINHAMENTO anexos×link_* (20/09, achado real: 735 lotes ativos com doc tipo
        // 'matricula'/'regras' dentro de `anexos`, mas `link_matricula`/`link_regras_venda`
        // nulos — SUPERBID/KRON/MEGA/GRUPOLANCE/BIASI/TOTAL/SOLD/LEILOTECH/FRAZAO). A causa:
        // `jaTemDocs` abaixo trata "tem anexos" como "já processado" e nunca revisita pra
        // completar o link individual quando ele ficou pra trás (ex.: `anexos` veio de uma
        // versão anterior deste código, sem a atribuição de `link_matricula`). Deriva os dois
        // AQUI, do que já está em `anexos`, então o gate abaixo nunca mais vê essa lacuna —
        // sem precisar revisitar a página pra um dado que já temos.
        if (!im.link_matricula && Array.isArray(im.anexos)) {
          const m = im.anexos.find(a => a?.tipo === 'matricula');
          if (m?.url) im.link_matricula = m.url;
        }
        if (!im.link_regras_venda && Array.isArray(im.anexos)) {
          const r = im.anexos.find(a => a?.tipo === 'regras');
          if (r?.url) im.link_regras_venda = r.url;
        }
      }
    }
  } catch { /* merge é otimização — nunca derruba o enriquecimento */ }

  const alvos = (imoveis || []).filter(im => {
    const url = im.url_lote || im.link_edital;
    if (!url || !/^https?:\/\//.test(url)) return false;
    const jaTemDocs = im.link_matricula || (Array.isArray(im.anexos) && im.anexos.length);
    // Também visita lotes SEM avaliação (GL/SODRE/BIASI/VIP não trazem no card da
    // listagem, só no detalhe): o valor é extraído do MESMO HTML que já renderizamos
    // p/ os documentos — custo marginal zero. Bounded pelos mesmos cap + deadline.
    // ZUK fora (23/12): a página do lote não publica avaliação — visitar só gastaria a vaga de outro lote.
    const faltaAval = !(Number(im.valor_avaliacao) > 0) && im.fonte !== 'ZUK';
    // E lotes SEM ÁREA, pelo mesmo motivo (P3 de 21/08): o card do BIASI não traz m² e o
    // mapper gravava area_m2:0 fixo — a fonte inteira (324 ativos) ficou 0% de área e foi
    // ela quem empurrou o invariante lote_sem_area_nem_matricula de 404→558. A área mora
    // no MESMO detalhe renderizado dos docs/avaliação.
    const faltaArea = !(Number(im.area_m2) > 0);
    // WEBLEILOES venda-direta (03/09): revisita MESMO com tudo preenchido, para reconferir o
    // preço na fonte — ver extrairValorAtualWebLeiloesHtml. Só 10 lotes ativos hoje; folga
    // grande dentro do cap.
    const reconferirPreco = im.fonte === 'WEBLEILOES' && im.modalidade === 'venda_direta';
    // 20/09 (achado do dono numa ficha ZUK): `jaTemDocs` sozinho travava a revisita PARA
    // SEMPRE em lotes que já tinham área/avaliação/matrícula — mesmo com a descrição ainda
    // sendo eco do título. O lote do print (zuk_37518-234619) já tinha os três preenchidos
    // (área 421,91 · avaliação R$1,5mi · matrícula capturada nesta mesma sessão) e por isso
    // NUNCA seria revisitado — o fix de descrição do PR #377 ficaria morto pra ele e pra
    // qualquer outro lote no mesmo estado (provavelmente boa parte do catálogo já antigo).
    const descEco = descricaoEhEcoDoTitulo(im);
    // HASTAPUBLICA (22/09, achado de qa_invariantes: foto_repetida_como_lote — 117/117 lotes
    // ativos com a MESMA foto). vasculharDocumentos pegava o og:image do <head> — imagem de
    // compartilhamento social do site inteiro, não do lote — como se fosse a foto (corrigido
    // em api/_doc-scan.js). `jaTemDocs` já era true pros 117 (todos tinham anexos), então sem
    // este gatilho eles nunca seriam revisitados. Escopo estreito de propósito — só o padrão
    // específico já confirmado, não vira "falta foto" geral (CEF/EDITAL_DJEN/LJUD, que também
    // ficam sem foto, não passam por este enriquecimento de qualquer forma — outra causa).
    const fotoOgGenerica = /\/(og|opengraph|og-image)\.(jpe?g|png|webp)(?:[?#]|$)/i.test(im.link_foto || '');
    // GALERIA (08/10, pedido do dono: "todas as fotos"): imóveis ZUK/MEGA/SUPORTE gravavam só a capa
    // do card (0 de 1.197 com galeria) — a página do lote, que esta visita JÁ baixa, tem todas.
    const faltaGaleria = FONTES_GALERIA_DETALHE.has(im.fonte) && !(Array.isArray(im.fotos) && im.fotos.length > 1);
    // GRUPOLANCE: o endereço só existe na seção "Localização" da página (#88) — sem rua, visita.
    const faltaEndereco = (im.fonte === 'GRUPOLANCE' || im.fonte === 'HASTAPUBLICA') && !String(im.endereco || '').trim();
    // SEM FOTO (22/10, #289): WEBLEILOES 36 de 95 com o card "sem foto" e a foto real no og:image do lote.
    const faltaFoto = !im.link_foto;
    return !jaTemDocs || faltaAval || faltaArea || reconferirPreco || descEco || fotoOgGenerica || faltaGaleria || faltaEndereco || faltaFoto;
  });
  // 20/09 (2ª parte do achado ZUK): o `.slice(0, cap)` cru sempre pegava os MESMOS primeiros
  // `cap` alvos da lista, na mesma ordem que `imoveis` chega a cada rodada — se `alvos.length`
  // > cap (catálogo grande com muita cauda pendente), a cauda NUNCA é alcançada, dia após dia.
  // Mesma classe de bug que `visitarTextoDetalhe` já resolve com `janelaRotativaPorDia`
  // (desloca o início da fatia pelo dia do ano): reaproveitado aqui pelo mesmo motivo.
  const alvosNoDia = janelaRotativaPorDia(alvos, cap).slice(0, cap);
  if (!alvosNoDia.length) return 0;

  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  const fim = Date.now() + deadlineMs;
  let enr = 0;
  try {
    for (const im of alvosNoDia) {
      if (Date.now() > fim) { console.log('    Documentos: deadline atingido — resto fica p/ a próxima execução'); break; }
      const url = im.url_lote || im.link_edital;
      try {
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 20000 });
        const html = await page.content(); // DOM RENDERIZADO (docs montados por JS aparecem aqui)
        // Foto do og:image da página do lote quando a listagem não deu (#289). O og:image de compartilhamento do site
        // inteiro (`/og.jpg`, o caso HASTAPUBLICA de 22/09) não conta como foto.
        if (!im.link_foto) {
          const f = fotoDoMeta(html, url);
          if (f && !/\/(og|opengraph|og-image)\.(jpe?g|png|webp)(?:[?#]|$)/i.test(f)) im.link_foto = f;
        }
        // WEBLEILOES venda-direta: o preço da LISTAGEM pode estar desatualizado frente ao lance
        // vivo do lote (achado de 03/09). Sobrescreve com o valor autoritativo da página; a
        // avaliação anterior era DERIVADA desse mesmo preço (valor/(1-desc%)), então zera para
        // o bloco abaixo (`faltaAval`) capturar a avaliação de verdade neste MESMO HTML.
        if (im.fonte === 'WEBLEILOES' && im.modalidade === 'venda_direta') {
          const vAtual = extrairValorAtualWebLeiloesHtml(html);
          if (vAtual && vAtual > 0 && vAtual !== Number(im.valor_minimo)) {
            console.log(`    [WEBLEILOES] preço da listagem divergia do lote (${im.fonte_id}): ${im.valor_minimo} → ${vAtual}`);
            im.valor_minimo = vAtual;
            im.valor_avaliacao = 0;
          }
        }
        // AVALIAÇÃO do detalhe renderizado (o card da listagem não traz em GL/SODRE/
        // BIASI/VIP/SUPORTE): mesma regex ancorada em "avaliação" do on-demand
        // (api/enriquecer-lote.js). Guards anti mis-read: > mínimo e <= 10x o mínimo.
        if (!(Number(im.valor_avaliacao) > 0)) {
          const av = extrairAvaliacaoHtml(html);
          const vm = Number(im.valor_minimo) || 0;
          if (av && av > vm && (vm <= 0 || av <= vm * 10)) im.valor_avaliacao = av;
        }
        // ÁREA do detalhe renderizado (mesmo HTML, custo zero): extrairAreaM2 prioriza
        // "área construída/privativa/útil" e tem régua de plausibilidade (8–1M m²).
        if (!(Number(im.area_m2) > 0)) {
          const texto = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
          // Página INTEIRA → sem o regex solto: só área ANCORADA (construída/privativa/útil/
          // total/terreno). O fallback `NUM m²` sobre a página toda pegava metragem de banner/
          // rodapé/outro lote e o trigger de preservação a tornava permanente (caso BIASI).
          const a2 = extrairAreaM2(texto, { permitirSolta: false });
          if (a2 > 0) im.area_m2 = a2;
        }
        // LEILÃO VIP (07/10, #141): o extrator genérico abaixo devolve NULL na página do VIP
        // (medido em 3 de 3 lotes vivos), e o painel "Descrição" dela é o mais rico do acervo —
        // endereço com CEP, ocupação, débitos por conta do comprador, penhoras. Leitor dedicado
        // e testado (scripts/lib/vip-ficha.mjs); o genérico continua como rede para o resto.
        if (im.fonte === 'VIP') {
          const txtVip = await page.evaluate(() => document.body.innerText || '').catch((e) => { console.log(`    [VIP] innerText falhou (${im.fonte_id}): ${String(e.message).slice(0, 60)}`); return ''; });
          const f = fichaVip(txtVip);
          if (f.descricao && descricaoEhEcoDoTitulo(im)) im.descricao = f.descricao;
          if (f.endereco && !im.endereco) im.endereco = f.endereco;
          if (f.cep && !im.cep) im.cep = f.cep;
          if (f.ocupacao && !im.ocupacao) im.ocupacao = f.ocupacao;
          if (!f.descricao) console.log(`    [VIP] painel "Descrição" não encontrado em ${im.fonte_id} — página mudou?`);
        }
        // DESCRIÇÃO REAL, não eco do título (20/09, achado do dono numa ficha ZUK: a
        // "Descrição" mostrada ao cliente era idêntica ao título, diferente do texto real do
        // portal do leiloeiro). Custo zero: já é o HTML que baixamos pra docs.
        // ZUK/MEGA (08/10): painel oficial com marcação fixa — leitor dedicado (lib/descricao-lote.mjs).
        // 692 ZUK e 339 MEGA seguiam com o eco do título: o genérico abaixo não achava o painel.
        if (descricaoEhEcoDoTitulo(im) && FONTES_DESCRICAO_PAINEL.has(im.fonte)) {
          const descPainel = descricaoDoPainel(im.fonte, html);
          if (descPainel) im.descricao = descPainel;
          else console.log(`    [${im.fonte}] painel de descrição não encontrado em ${im.fonte_id} — página mudou?`);
        }
        if (descricaoEhEcoDoTitulo(im)) {
          const descPag = extrairDescricaoDoCorpo(html);
          if (descPag) im.descricao = descPag;
        }
        // ENDEREÇO (20/09): a maioria destes scrapers só lê o CARD da listagem (nunca visita
        // este detalhe) e grava `endereco: ''` fixo — achado real, SQL confirmou 0% em
        // PESTANA/BIASI/GRUPOLANCE/HASTAPUBLICA/LEILAOBRASIL. Este ponto JÁ visita o detalhe
        // (pra docs/avaliação/área), custo marginal zero pra também tentar o endereço.
        // 1) BIASI tem um marcador fixo de template ("Fotos Mapa Street View" logo depois do
        //    endereço do imóvel) — validado com recon real (3 amostras corretas + 1 caso que
        //    SEM o marcador pegava o endereço do ESCRITÓRIO do leiloeiro, que aparece solto no
        //    HTML antes do bloco do imóvel). Usa o ÚLTIMO "/UF " antes do marcador — é onde o
        //    endereço do lote começa (depois do "Cidade/UF" do título, que sempre precede).
        if (!im.endereco && im.fonte === 'BIASI') {
          const txtPlano = decodificarEntidades(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
          const idxMarcador = txtPlano.indexOf('Fotos Mapa Street View');
          if (idxMarcador > 0) {
            const antes = txtPlano.slice(Math.max(0, idxMarcador - 200), idxMarcador);
            const mEnd = antes.match(/\/[A-Z]{2}\s+(.{5,150})$/);
            if (mEnd) im.endereco = mEnd[1].trim().slice(0, 200);
          }
        }
        // 2) Genérico (qualquer fonte deste enriquecimento): heurística situacional já validada
        //    em texto de matrícula ("situado na/no/à <logradouro>"), aplicada só ao texto da
        //    DESCRIÇÃO do lote — nunca à página inteira — pra nunca capturar o endereço do
        //    escritório do leiloeiro (que não é `descricao`, é rodapé/chrome da página).
        if (!im.endereco) {
          const baseTxt = im.descricao || '';
          const end = baseTxt ? extrairEnderecoMatricula(baseTxt) : null;
          if (end?.logradouro) im.endereco = end.logradouro;
          if (end?.bairro && !im.bairro) im.bairro = end.bairro;
        }
        // Galeria do lote, do MESMO html (regras e âncora por lote em lib/galeria-veiculo.mjs).
        if (FONTES_GALERIA_DETALHE.has(im.fonte)) {
          const gal = galeriaDoHtml(im.fonte, html, { capa: im.link_foto, idLote: im.fonte_id });
          if (gal.length) im.fotos = fotosPreservadas(montarFotos(im.link_foto, gal), im.fotos);
        }
        if (im.fonte === 'GRUPOLANCE' && !String(im.endereco || '').trim()) {
          const loc = localizacaoGrupoLance(html);
          if (loc) { im.endereco = loc.endereco; if (loc.bairro && !im.bairro) im.bairro = loc.bairro; }
        }
        if (im.fonte === 'HASTAPUBLICA' && !String(im.endereco || '').trim()) {
          const loc = enderecoHastaPublica(html);
          if (loc) { im.endereco = loc.endereco; if (loc.bairro && !im.bairro) im.bairro = loc.bairro; }
        }
        const docs = vasculharDocumentos(html, url, im.link_foto || null);
        // 20/09: docs.foto era CALCULADO aqui (vasculharDocumentos já varre <img> da página)
        // e descartado — nunca atribuído a im.link_foto. api/enriquecer-lote.js e
        // scraper-bayit.mjs, que chamam o mesmo vasculharDocumentos, já consomem docs.foto
        // corretamente; só este caller (usado por HASTAPUBLICA e WEBLEILOES) tinha o buraco.
        // Causa raiz confirmada do 0% de foto em HASTAPUBLICA, que não extrai foto no parser
        // dedicado e depende 100% deste enriquecimento genérico.
        if (docs.foto && !im.link_foto) im.link_foto = docs.foto;
        const achouAlgo = docs.matricula || docs.laudo || (Array.isArray(docs.anexos) && docs.anexos.length);
        if (achouAlgo) {
          if (!im.url_lote) im.url_lote = url;          // preserva a página do lote
          if (Array.isArray(docs.anexos) && docs.anexos.length) im.anexos = docs.anexos; // inclui edital/matrícula/laudo/proposta
          if (docs.matricula && !im.link_matricula) im.link_matricula = docs.matricula;
          if (docs.regras && !im.link_regras_venda) im.link_regras_venda = docs.regras;
          enr++;
        }
      } catch { /* lote a lote; nunca derruba o scrape */ }
    }
  } finally { await page.close().catch(() => {}); }
  console.log(`    📄 Documentos: ${enr}/${alvosNoDia.length} lotes enriquecidos (edital/matrícula/laudo/proposta).`);
  return enr;
}

// ─── RECON Leiloaria Smart (Leilofy) — mapeia a API/estrutura (SPA + Cloudflare) ──
// Roda só com SCRAPER_FONTES=LEILOFY_RECON. Carrega as páginas de listagem no
// navegador real, captura os endpoints JSON (XHR/fetch) e dá dump da estrutura para
// escrevermos o mapper. Não grava nada — é só descoberta.
async function reconLeilofy(browser) {
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  const apis = new Map();
  page.on('response', async (resp) => {
    try {
      const url = resp.url();
      if (/google|gtag|analytics|sentry|hotjar|clarity|facebook|recaptcha|cloudflare|cdn-cgi/i.test(url)) return;
      const ct = resp.headers()['content-type'] || '';
      if (!/json/i.test(ct)) return;
      const j = await resp.json().catch(() => null);
      if (!j || apis.has(url)) return;
      const keys = Array.isArray(j) ? `array[${j.length}] de {${j[0] && typeof j[0] === 'object' ? Object.keys(j[0]).join(',') : typeof j[0]}}` : `{${Object.keys(j).join(',')}}`;
      apis.set(url, { method: resp.request().method(), keys, sample: JSON.stringify(j).slice(0, 1500) });
    } catch { /* ignora */ }
  });
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  // 1) LISTAGEM: carrega /imoveis, faz scroll p/ carregar mais e dá dump do 1º card.
  try {
    console.log('\n[RECON] goto /imoveis');
    await page.goto('https://leiloariasmart.com.br/imoveis', { waitUntil: 'networkidle2', timeout: 45000 });
    await sleep(4000);
    for (let s = 0; s < 6; s++) { await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await sleep(1500); }
    const listing = await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll('a[href^="/imovel/"]'));
      const ids = [...new Set(anchors.map(a => a.getAttribute('href')))];
      const a = anchors[0];
      let card = a; for (let k = 0; k < 5 && card && card.parentElement; k++) { card = card.parentElement; if ((card.className || '').toString().match(/card|item|imovel|lote|col/i)) break; }
      return { total: ids.length, ids: ids.slice(0, 12), cardHTML: card ? card.outerHTML.replace(/\s+/g, ' ').slice(0, 3500) : null };
    });
    console.log(`[RECON] listagem: ${listing.total} ids. amostra: ${JSON.stringify(listing.ids)}`);
    console.log(`[RECON] card HTML: ${listing.cardHTML}`);

    // 2) DETALHE: amostra de vários imóveis (não só o 1º) — só o trecho de preço, para
    // achar a VARIAÇÃO de fraseado entre lotes (a 1ª rodada só olhou 1 lote e ele bateu
    // com o rótulo esperado; não explica por que 57 de 75 saem sem preço em produção).
    const amostraIds = listing.ids.slice(0, 8).map(h => String(h).replace('/imovel/', '')).filter(Boolean);
    for (const id of amostraIds) {
      try {
        console.log(`\n[RECON] goto /imovel/${id}`);
        await page.goto(`https://leiloariasmart.com.br/imovel/${id}`, { waitUntil: 'networkidle2', timeout: 45000 });
        await sleep(4000);
        const det = await page.evaluate(() => {
          const text = document.body?.innerText || '';
          // Trecho ao redor de "praça" (±120 chars) — é o que o mapper usa para achar o preço.
          const m = text.match(/[\s\S]{0,40}pra[çc]a[\s\S]{0,120}/i);
          const temMarcador = /valor de avalia|lance est[áa] fixado|Documentos do lote/i.test(text);
          return { trechoPreco: m ? m[0].replace(/\n+/g, ' | ') : '(nenhuma ocorrência de "praça" no texto)', temMarcador, tamanhoTexto: text.length };
        });
        console.log(`[RECON] /imovel/${id} marcador=${det.temMarcador} tamanho=${det.tamanhoTexto} :: ${det.trechoPreco}`);
      } catch (e) { console.log(`[RECON] /imovel/${id} falhou: ${String(e.message).slice(0, 100)}`); }
    }
  } catch (e) { console.log(`[RECON] falhou: ${String(e.message).slice(0, 120)}`); }
  console.log(`\n[RECON] ${apis.size} endpoint(s) JSON: ${[...apis.keys()].filter(u => !/jivosite|youtube/.test(u)).join(' | ') || '(nenhum relevante)'}`);
  console.log('\n[RECON] fim.');
  await page.close().catch(() => {});
  return [];
}

// ─── LEILOARIA SMART (Leilofy) — SPA server-rendered, DOM parsing ──────────────
// Listagem em /imoveis (links /imovel/{id}); cada detalhe tem endereço, avaliação,
// lance, matrícula, modalidade e os PDFs em /_admin_/upload/*.pdf (MATRÍCULA/EDITAL/
// LAUDO). Sem API JSON — parseia o texto da página do lote.
function mapLoteLeilofy(raw, id) {
  const text = String(raw?.text || '');
  const q = (re) => { const m = text.match(re); return m ? m[1].trim() : ''; };
  // Preço robusto: 1) tenta pelos rótulos (preciso quando a frase bate); 2) se algum
  // faltar, usa TODOS os "R$ x.xxx,xx" do texto — avaliação=maior, lance=menor —
  // filtrando valores pequenos (R$/m², taxas, comissão). Diagnóstico provou que a
  // página vem completa (avaliação e R$ no texto), mas a frase variou entre lotes e a
  // regex ancorada falhava → 0 mapeados. Este fallback não depende do fraseado.
  // O DETALHE do lote traz os valores na caixa "Primeira praça:" / "Segunda praça:", com o VALOR
  // logo após a data — VALIDADO no recon: "Primeira praça: 04/08/2026 às 10:25 R$ 18.000.000,00".
  // A SPA AINDA lista OUTROS lotes abaixo com o rótulo "Valor de Avaliação (1ª Praça)" — NÃO usar
  // (é de outro lote; foi o que fez a mansão de R$18M mostrar valor de outro imóvel). "Incremento"
  // (ex.: R$20.000) e "Último lance" (R$0,00) também aparecem — JAMAIS como piso (bug antigo: o
  // Math.min pegava o incremento). 1ª ocorrência de "Primeira/Segunda praça" = ESTE lote.
  let avaliacao = parseBRL(q(/Primeira\s+pra[çc]a[\s\S]{0,80}?R\$\s*([\d.]+,\d{2})/i));
  const praca2  = parseBRL(q(/Segunda\s+pra[çc]a[\s\S]{0,80}?R\$\s*([\d.]+,\d{2})/i));
  // PRAÇA ÚNICA (sem 1ª/2ª) — rótulo alternativo confirmado no recon de 03/09: 6 dos 8 lotes
  // amostrados vinham como "Praça Única: <data> R$ <valor>", zero como "Primeira praça". Sem
  // este fallback, avaliação E lance saíam 0 para todo lote de praça única → descartado
  // silenciosamente (57 de 75 na coleta do dia). Mesma convenção de quando falta a 2ª praça:
  // o valor único vale como avaliação e como lance (desconto 0%, honesto — não há 2º valor).
  if (!avaliacao) avaliacao = parseBRL(q(/Pra[çc]a\s+[uú]nica[\s\S]{0,80}?R\$\s*([\d.]+,\d{2})/i));
  // Lance mínimo (piso) = 2ª praça (condicional); sem 2ª praça, cai na 1ª/única (avaliação).
  // Sem os rótulos do detalhe → 0 (honesto; a matrícula/edital preenche depois). NUNCA o
  // Math.min global.
  let lance = praca2 || avaliacao;
  const localizacao = q(/Localiza[çc][ãa]o\s*\n\s*([^\n]+)/i);
  const tipoTxt = q(/Tipo:\s*([^\n]+)/i);
  const areaCon = q(/[ÁA]rea constru[íi]da:\s*([\d.,]+)/i);
  const titulo = String(raw?.titulo || '').replace(/\s+/g, ' ').trim() || q(/\n([^\n]{3,80}m²[^\n]*)\n/);
  const modalidade = /\bjudicial\b/i.test(text) && !/extrajudicial/i.test(text) ? 'judicial' : 'extrajudicial';
  // cidade/UF/bairro a partir de "Rua …, nº, Bairro, Cidade, UF, CEP"
  let cidade = '', uf = '', bairro = '';
  const parts = localizacao.split(',').map(s => s.trim()).filter(Boolean);
  const ufIdx = parts.findIndex(p => /^[A-Z]{2}$/.test(p));
  if (ufIdx > 0) { uf = parts[ufIdx]; cidade = parts[ufIdx - 1]; if (ufIdx >= 3) bairro = parts[ufIdx - 2]; }
  if (!uf && titulo) { const m = titulo.match(/([A-Za-zÀ-ÿ'.\- ]{2,40})\/([A-Z]{2})\b/); if (m) { cidade = m[1].trim(); uf = m[2]; } }
  const docs = (Array.isArray(raw?.docs) ? raw.docs : []).filter(d => d && d.url);
  const findDoc = (re) => (docs.find(d => re.test(d.label || '')) || {}).url || null;
  const anexos = docs.map(d => ({ tipo: /matr[íi]cula/i.test(d.label) ? 'matricula' : (/edital/i.test(d.label) ? 'edital' : (/laudo/i.test(d.label) ? 'laudo' : 'outro')), nome: (d.label || 'Documento').slice(0, 80), url: d.url }));
  const fotos = (Array.isArray(raw?.fotos) ? raw.fotos : []).filter(Boolean);
  // Fallback de foto (lotes sem imagem em /_admin_/upload/): og:image da página,
  // exceto se for logo/ícone/placeholder do site.
  const ogFoto = (raw?.ogImage && /^https?:\/\//i.test(raw.ogImage) && !/logo|icon|placeholder|default|favicon|sprite/i.test(raw.ogImage)) ? raw.ogImage : null;
  return {
    fonte: 'LEILOFY',
    fonte_id: `leilofy_${id}`,
    titulo: (titulo || `Imóvel ${id}`).slice(0, 180),
    tipo: normalizarTipo(tipoTxt || titulo),
    modalidade,
    estado: /^[A-Z]{2}$/.test(uf) ? uf : '',
    cidade: cidade ? toTitleCase(cidade) : '',
    bairro: bairro ? toTitleCase(bairro) : '',
    endereco: localizacao.slice(0, 200),
    valor_avaliacao: avaliacao || 0,
    valor_minimo: lance || 0,
    area_m2: Number(String(areaCon).replace(/\./g, '').replace(',', '.')) || 0,
    // 20/09: raw?.descricao é o texto real publicado pelo leiloeiro (LEILOFY) — mesmo fix.
    descricao: String(raw?.descricao || titulo || '').slice(0, 8000),
    link_edital: findDoc(/edital/i),
    link_matricula: findDoc(/matr[íi]cula/i),
    url_lote: `https://leiloariasmart.com.br/imovel/${id}`,
    // Foto: prioriza as imagens do lote (/_admin_/upload/); se o lote não tiver
    // (4 de 21 na 1ª coleta), cai para o og:image da página — desde que não seja
    // logo/ícone/placeholder (senão gravaria a marca do site como foto do imóvel).
    link_foto: fotos[0] || ogFoto || null,
    anexos,
    leiloeiro: 'Leiloaria Smart',
    // Data do leilão: reusa o extrator ancorado (procura dd/mm/aaaa perto de
    // "leilão/praça/encerra/licitação/data"; só aceita datas de ontem a +400 dias,
    // senão null). Antes era hardcoded null → 0/21 imóveis tinham data.
    data_leilao: extrairDataLeilaoHTML(text),
    forma_pagamento: 'a_vista',
  };
}

async function scraperLeilofy(browser) {
  const page = await browser.newPage();
  await page.setUserAgent(USER_AGENT);
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pt-BR,pt;q=0.9' });
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const ids = new Set();
  try {
    for (const path of ['/imoveis', '/busca']) {
      await page.goto(`https://leiloariasmart.com.br${path}`, { waitUntil: 'networkidle2', timeout: 45000 }).catch(() => {});
      await sleep(3000);
      for (let s = 0; s < 12; s++) { await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {}); await sleep(1200); }
      const found = await page.evaluate(() => [...new Set(Array.from(document.querySelectorAll('a[href^="/imovel/"]')).map(a => (a.getAttribute('href') || '').replace('/imovel/', '').split(/[#?]/)[0]))]).catch(() => []);
      found.forEach(id => { if (/^\d+$/.test(id)) ids.add(id); });
    }
  } catch (e) { console.log(`    Leilofy listagem: ${String(e.message).slice(0, 60)}`); }
  console.log(`    Leilofy: ${ids.size} imóveis na listagem`);
  const imoveis = [];
  let i = 0;
  for (const id of ids) {
    if (i++ >= 300) break;
    try {
      await page.goto(`https://leiloariasmart.com.br/imovel/${id}`, { waitUntil: 'networkidle2', timeout: 40000 });
      // O detalhe é um SPA: preço/descrição renderizam DEPOIS do networkidle. Espera por
      // MARCADORES ESPECÍFICOS do conteúdo real do lote — "valor de avaliação" / "lance
      // está fixado" / "Documentos do lote" (recon confirmou que só aparecem com a página
      // renderizada). Evita casar cedo demais num "R$" do shell e capturar texto sem o
      // preço (valor_minimo=0 → lote descartado → "0 mapeados"). Teto de 12s; adaptativo.
      await page.waitForFunction(
        () => /valor de avalia|lance est[áa] fixado|Documentos do lote/i.test(document.body?.innerText || ''),
        { timeout: 12000 }
      ).catch(() => {});
      await sleep(700);
      const det = await page.evaluate(() => {
        const text = (document.body?.innerText || '').slice(0, 9000);
        const titulo = (document.querySelector('h1,h2,.titulo,.title')?.innerText || '').trim();
        let descricao = '';
        const dm = text.match(/Descri[çc][ãa]o\s*([\s\S]{0,1500}?)\s*Detalhes do Im[óo]vel/i);
        if (dm) descricao = dm[1].replace(/\s+/g, ' ').trim();
        const docs = Array.from(document.querySelectorAll('a[href*="/_admin_/upload/"]')).filter(a => /\.pdf(\?|$)/i.test(a.href)).map(a => ({ url: a.href, label: (a.innerText || a.textContent || '').trim() }));
        const fotos = Array.from(document.querySelectorAll('img')).map(i2 => i2.src || i2.getAttribute('data-src')).filter(s => s && /_admin_\/upload/i.test(s) && /\.(png|jpe?g|webp)(\?|$)/i.test(s));
        const ogImage = document.querySelector('meta[property="og:image"]')?.content
          || document.querySelector('meta[name="og:image"]')?.content || null;
        return { text, titulo, descricao, docs, fotos: [...new Set(fotos)], ogImage };
      }).catch(() => null);
      if (!det) continue;
      const row = mapLoteLeilofy(det, id);
      if (row && row.valor_minimo) imoveis.push(row);
    } catch { /* lote a lote; nunca derruba o scrape */ }
    await sleep(300);
  }
  await page.close().catch(() => {});
  console.log(`    Leilofy: ${imoveis.length} imóveis mapeados`);
  return imoveis;
}

// ── REDE SUPERBID: RESIDENCIAL PRIMEIRO, ISP COMO RESERVA (23/09, decisão do dono) ──────────
// O Cloudflare da SUPERBID bloqueia IP de datacenter: do GitHub a offer-query entrega só a 1ª
// página (100 de ~1.300 lotes em 23/09) e 403 no resto, até de dentro do Chromium. SUPERBID,
// SOLD e os veículos SUPERBID passaram para o runner-residencial.sh (gate `SUPERBID`, 20 h).
// Aqui, no GitHub, a rede Superbid só roda se o residencial ficou 7 DIAS sem concluir — a
// mesma regra do radar do DJEN — e então sai pelo proxy ISP do Bright Data (custo fixo por
// IP, sem o freio por requisição do Web Unlocker). SUPERBID_FORCAR_ISP=1 força (teste).
// "Não consegui ler o gate" NÃO é "residencial em dia": nesse caso a reserva roda.
// 25/09: + os sub-portais e as lojas white-label da MESMA offer-query (SBID9, SBID21, TOTALLEILOES,
// CREPALDI, KRONLEILOES). Desde 24/09 14h53 as cinco tomam "Failed to fetch" em TODAS as tentativas
// do GitHub (run 36015162979) — o mesmo bloqueio que tirou SUPERBID/SOLD daqui em 23/09 — e caíam
// para 0 com alerta de regressão todo dia. Agora seguem o mesmo gate residencial.
const REDE_SBID_RESIDENCIAL = ['SUPERBID', 'SOLD', 'SUPERBID_VEICULOS', 'SBID9', 'SBID21', 'TOTALLEILOES', 'CREPALDI', 'KRONLEILOES', 'DILSONMOREIRA', 'JMFLEILOES'];
async function navegadorRedeSuperbid(browser) {
  if (process.env.GITHUB_ACTIONS !== 'true') return { browser, proprio: null };
  const forcar = process.env.SUPERBID_FORCAR_ISP === '1';
  if (!forcar) {
    const { data, error } = await supabase.from('coleta_cliente').select('ultima_em').eq('fonte', 'SUPERBID').maybeSingle();
    if (error) console.log(`  ⚠️ Rede Superbid: não consegui ler o gate residencial (${error.message}) — reserva ISP roda por precaução`);
    else if (data?.ultima_em && Date.now() - Date.parse(data.ultima_em) < 7 * 864e5) {
      console.log(`  ⏭️  Rede Superbid: residencial concluiu em ${data.ultima_em} (< 7 dias) — GitHub não coleta.`);
      return { browser: null, proprio: null };
    } else console.log(`  ⚠️ Rede Superbid: residencial SEM coleta há 7+ dias (última: ${data?.ultima_em || 'nunca'}) — reserva no GitHub.`);
  }
  if (!proxyIspDisponivel()) {
    console.log('  ⚠️ Rede Superbid: proxy ISP não configurado neste job — tentando direto (o Cloudflare deve cortar na 2ª página; a trava de coleta parcial protege o acervo).');
    return { browser, proprio: null };
  }
  const proprio = await puppeteer.launch({ headless: true, args: [...BROWSER_ARGS, `--proxy-server=${proxyIspServidor()}`] });
  const novaPagina = proprio.newPage.bind(proprio);
  proprio.newPage = async () => { const pg = await novaPagina(); await pg.authenticate(proxyIspCredenciais()); return pg; };
  console.log('  🌐 Rede Superbid: saindo pelo proxy ISP do Bright Data.');
  return { browser: proprio, proprio };
}

async function main() {
  console.log(`\n🏠 Scraper Puppeteer — ${new Date().toISOString()}\n`);

  const browser = await puppeteer.launch({
    headless: true,
    args: BROWSER_ARGS,
  });

  let total = 0;
  let sbidProprio = null; // navegador do proxy ISP da rede Superbid (só na reserva do GitHub)

  // Filtro opcional de fontes (env SCRAPER_FONTES="VENDASGOV" ou "MEGA,SOLD").
  // Vazio = roda todas. Útil para testar/reprocessar uma fonte isolada sem re-scrapear tudo.
  const ONLY = String(process.env.SCRAPER_FONTES || '').toUpperCase().split(',').map(s => s.trim()).filter(Boolean);
  // SCRAPER_EXCLUIR (29/08): tirar UMA fonte da rodada sem ter de listar as outras vinte no
  // include — foi o que a VENDASGOV pediu ao migrar para o residencial. `SCRAPER_FONTES` continua
  // vencendo quando presente (rodar só ela na mão é justamente como se testa a migração).
  const EXCLUIR = String(process.env.SCRAPER_EXCLUIR || '').toUpperCase().split(',').map(s => s.trim()).filter(Boolean);
  const rodar = (f) => (ONLY.length ? ONLY.includes(f) : !EXCLUIR.includes(f));
  if (ONLY.length) console.log(`⚙️  SCRAPER_FONTES ativo — rodando apenas: ${ONLY.join(', ')}\n`);
  if (!ONLY.length && EXCLUIR.length) console.log(`⚙️  SCRAPER_EXCLUIR ativo — fora desta rodada: ${EXCLUIR.join(', ')}\n`);

  // Modo descoberta da Leiloaria Smart (Leilofy): mapeia a API e encerra.
  if (rodar('LEILOFY_RECON')) {
    console.log('🔎 RECON Leiloaria Smart (Leilofy)...');
    try { await reconLeilofy(browser); } catch (e) { console.error('RECON falhou:', e?.message); }
    if (ONLY.length === 1) { await browser.close(); console.log('\n✅ RECON concluído.'); return; }
  }

  try {
    // 1. Mega Leilões — varre TODAS as páginas (todos os estados), somente ativos
    if (rodar('MEGA')) {
    console.log('📋 Mega Leilões...');
    {
      const imoveis = await scraperMegaLeiloes(browser);
      // Captura os documentos (edital/matrícula/laudo/proposta) da página de detalhe —
      // renderiza JS, então pega o que o on-demand (fetch simples) não vê. Bounded.
      try { await enriquecerDocumentosLote(browser, imoveis, { cap: 150 }); }
      catch (e) { console.log(`  ⚠️ Enriquecimento de documentos Mega falhou (segue sem): ${e.message.slice(0, 80)}`); }
      // USA `salvarEFinalizar` COMO AS OUTRAS 11 FONTES (18/08). Este bloco reimplementava a
      // função inteira — salvar em lotes de 500 + sweep — e por isso ficou para trás quando o
      // gate do sweep foi corrigido para olhar o GRAVADO em vez do COLETADO. Duas cópias da
      // mesma regra divergem no primeiro ajuste, e a que ficou para trás é a que apaga acervo.
      total += await salvarEFinalizar(imoveis, 'MEGA');
      await registrarSaude('MEGA', imoveis, 'principal', validarColeta(imoveis, 'MEGA'));
    }
    }

    // Mega Leilões — VEÍCULOS (piloto, 13/09). Mesmo padrão de gate/workflow separado dos
    // outros pilotos de veículo (ver .github/workflows/veiculos-puppeteer.yml).
    if (ONLY.includes('MEGA_VEICULOS')) {
      console.log('\n📋 Mega Leilões (veículos, piloto)...');
      const veiculosMega = await scraperMegaVeiculos(browser);
      await salvarVeiculos(veiculosMega);
    }

    // Coleta + salva + registra saúde de uma fonte (validação de qualidade).
    // opts.enrich: roda enriquecerDocumentosLote antes de salvar (captura edital/
    // matrícula/laudo da página do lote — para fontes cujo detalhe é server-rendered).
    const coletarFonte = async (fonte, fn, opts = {}) => {
      const imoveis = (await fn()) || [];
      if (opts.enrich) {
        try { await enriquecerDocumentosLote(opts.browser || browser, imoveis, { cap: opts.enrichCap || 120 }); }
        catch (e) { console.log(`  ⚠️ Enriquecimento de documentos ${fonte} falhou (segue sem): ${e.message.slice(0, 80)}`); }
      }
      compartilharEditalDoLeilao(imoveis, fonte);
      total += await salvarEFinalizar(imoveis, fonte);
      await registrarSaude(fonte, imoveis, 'principal', validarColeta(imoveis, fonte));
    };

    // 2. Superbid (portal 2) — API offers, todas as páginas, somente abertos. O
    // detalhe da oferta (/oferta/{id}) é server-rendered com a seção "Documentação"
    // (edital/matrícula/laudo) → enriquecerDocumentosLote os captura (progressivo).
    const pedeRedeSbid = REDE_SBID_RESIDENCIAL.some(f => (/_VEICULOS$/.test(f) ? ONLY.includes(f) : rodar(f)));
    const redeSbid = pedeRedeSbid ? await navegadorRedeSuperbid(browser) : { browser: null, proprio: null };
    sbidProprio = redeSbid.proprio;
    const bSbid = redeSbid.browser;
    if (bSbid && rodar('SUPERBID')) console.log('\n📋 Superbid...');
    if (bSbid && rodar('SUPERBID')) await coletarFonte('SUPERBID', () => scraperSuperbidNet(bSbid, { portalId: '[2]', fonte: 'SUPERBID', leiloeiro: 'Superbid', prefix: 'sbid', baseSite: 'https://www.superbid.net' , storeAsLeiloeiro: true }), { enrich: true, enrichCap: 150, browser: bSbid });

    // Superbid — VEÍCULOS (piloto, 13/09). Mesmo padrão de gate/workflow separado do
    // SODRE_VEICULOS/SUPORTE_VEICULOS (ver comentários lá e .github/workflows/
    // veiculos-puppeteer.yml) — fora de `rodar()`, roda pelo job diário dedicado de veículos.
    if (bSbid && ONLY.includes('SUPERBID_VEICULOS')) {
      console.log('\n📋 Superbid (veículos, piloto)...');
      // [2,15] (24/12): a R. Moysés publica veículo só no portal 15 (26 abertos, 0 no acervo). As duas listas numa consulta só
      // não duplicam: a chave é o id da oferta (2.606 + 26 = 2.632), e a conferência de sumidos já olhava os dois portais.
      const veiculosSuperbid = await scraperSuperbidVeiculos(bSbid, { portalId: '[2,15]', fonte: 'SUPERBID', leiloeiro: 'Superbid', prefix: 'sbid', baseSite: 'https://www.superbid.net' });
      await salvarVeiculos(veiculosSuperbid);
      try { await reconciliarSumidosSuperbidVeic(bSbid, veiculosSuperbid); }
      catch (e) { console.log(`  ⚠️ sumidos (veículos SUPERBID) falhou (segue sem): ${String(e.message).slice(0, 100)}`); }
    }

    // SOLD — VEÍCULOS: NÃO há coletor próprio, de propósito (21/10). Os veículos da Sold já entram pela
    // coleta do portal [2] acima, com fonte SUPERBID e leiloeiro "SOLD" (448 ativos em 21/10) — um
    // coletor do portal [15] gravaria as MESMAS ofertas de novo como `sold_veic_<id>`. Idem Kron (526),
    // Total, Dilson e JMF. A varredura de 21/10 contou por FONTE e leu esses como "0".

    // 3. Sold (portal 15 — mesma rede Superbid) — API offers, somente abertos.
    if (bSbid && rodar('SOLD')) console.log('\n📋 Sold Leilões...');
    if (bSbid && rodar('SOLD')) await coletarFonte('SOLD', () => scraperSuperbidNet(bSbid, { portalId: '[15]', fonte: 'SOLD', leiloeiro: 'Sold Leilões', prefix: 'sold', baseSite: 'https://www.sold.com.br' , storeAsLeiloeiro: true }), { enrich: true, enrichCap: 120, browser: bSbid });

    // 3b. Sub-portais da rede Superbid (mesma API, portalId diferente). Inventário
    // pequeno mas distinto do portal 2; leiloeiro real vem no campo `store`.
    // 09/09: SBID9/21 nunca passavam { enrich: true } — mesmo portal, mesmo template de
    // página de oferta que SUPERBID/SOLD (que capturam 74%/100% com enrich ligado), mas
    // aqui a chamada saía sem enriquecerDocumentosLote nenhuma vez → 0% de doc num
    // inventário pequeno o bastante (34/72 ativos) pro cap padrão (120) cobrir de sobra.
    // SBID21 SAIU (20/10, #250): o portal 21 é o da Superbid PERU — 3 lotes na história inteira (jul–set), todos
    // peruanos e todos descartados pelo filtro BR. O "piso 18" do monitor vinha de candidatos crus antes do filtro
    // (forma nº 10). Só volta com recon mostrando imóvel brasileiro no portal 21 (`SCRAPER_FONTES=SBID21` força).
    if (bSbid && rodar('SBID9')) console.log('\n📋 Rede Superbid — sub-portal 9...');
    if (bSbid && rodar('SBID9'))  await coletarFonte('SBID9',  () => scraperSuperbidNet(bSbid, { portalId: '[9]',  fonte: 'SBID9',  leiloeiro: 'Rede Superbid', prefix: 'sbid9',  baseSite: 'https://www.superbid.net', storeAsLeiloeiro: true }), { enrich: true, enrichCap: 120, browser: bSbid });
    if (bSbid && ONLY.includes('SBID21')) await coletarFonte('SBID21', () => scraperSuperbidNet(bSbid, { portalId: '[21]', fonte: 'SBID21', leiloeiro: 'Rede Superbid', prefix: 'sbid21', baseSite: 'https://www.superbid.net', storeAsLeiloeiro: true }), { enrich: true, enrichCap: 120, browser: bSbid });

    // 3c. White-labels da rede por LOJA (Round 35 do backlog TRT-15): mesma offer-query,
    // filtro stores.id — Total (65 ofertas no recon) e Crepaldi (0 hoje; fica armado).
    // 20/09: assim como SBID9/SBID21 (09/09), estas duas saíam sem { enrich: true } — mesmo
    // portal/template de oferta que SUPERBID/SOLD (74%/100% de matrícula com enrich ligado).
    if (bSbid && rodar('TOTALLEILOES')) await coletarFonte('TOTALLEILOES', () => scraperSuperbidNet(bSbid, { stores: '16091', fonte: 'TOTALLEILOES', leiloeiro: 'Total Leilões', prefix: 'totall', baseSite: 'https://www.totalleiloes.com.br' }), { enrich: true, enrichCap: 120, browser: bSbid });
    // CREPALDI FORA (22/10, #288): a loja 16139 da Superbid deu 0 lote nas 90 rodadas desde 30/07, e o site da
    // leiloeira virou página institucional que manda para o mybid.com.br — site da rede E-lance (franquia,
    // sem catálogo). Os lotes da rede saem pela loja E-LANCE (16396) do portal Superbid, que a coleta
    // SUPERBID já traz: recon de 22/10 (#295) achou 8 de 9 imóveis e 10 de 10 veículos no acervo (o 9º é
    // nua-propriedade, barrado por regra). Rodar aqui só gravava "falhou" todo dia. Religar: CREPALDI_SBID=1.
    if (bSbid && process.env.CREPALDI_SBID === '1' && rodar('CREPALDI')) await coletarFonte('CREPALDI', () => scraperSuperbidNet(bSbid, { stores: '16139', fonte: 'CREPALDI', leiloeiro: 'Crepaldi Leilões', prefix: 'crep', baseSite: 'https://www.crepaldileiloes.com.br' }), { enrich: true, enrichCap: 120, browser: bSbid });
    // KRONLEILOES (16/09): candidato do EDITAL_DJEN, site próprio (kronleiloes.com.br)
    // bloqueia Cloudflare direto (403 em fetch puro) — parecia exigir Bright Data pago. Recon
    // com Chromium real (recon-crepaldi.mjs, que passa o Cloudflare) mostrou que o site é só
    // um front-end white-label da rede Superbid: interceptado ao vivo, ele mesmo chama
    // offer-query.superbid.net com stores.id:16180 (444 ofertas na loja, confirmado por
    // teste direto na API pública). Zero Cloudflare, zero Bright Data — mesma API grátis que
    // TOTALLEILOES/CREPALDI já usam.
    if (bSbid && rodar('KRONLEILOES')) await coletarFonte('KRONLEILOES', () => scraperSuperbidNet(bSbid, { stores: '16180', fonte: 'KRONLEILOES', leiloeiro: 'Kron Leilões', prefix: 'kron', baseSite: 'https://www.kronleiloes.com.br' }), { enrich: true, enrichCap: 120, browser: bSbid });
    // DILSONMOREIRA + JMFLEILOES (27/09): o "SPA sem link" dos dois (HTML de ~69 KB, recon_dump
    // 69/70) é white-label da rede Superbid — o recon-dom-browser do PC do dono pegou as chamadas
    // ao vivo (recon_dump 75/76): offer-query com stores.id:16253 (Dilson) e 16060 (JMF). Até aqui
    // estavam marcados como "precisa do Scraping Browser" (16/09) e "site do Milan" (27/09) — os
    // dois errados. Mesma API grátis de KRON/CREPALDI/TOTAL.
    if (bSbid && rodar('DILSONMOREIRA')) await coletarFonte('DILSONMOREIRA', () => scraperSuperbidNet(bSbid, { stores: '16253', fonte: 'DILSONMOREIRA', leiloeiro: 'Dilson Moreira Leiloeiro', prefix: 'dilson', baseSite: 'https://www.dilsonmoreira.com.br' }), { enrich: true, enrichCap: 120, browser: bSbid });
    if (bSbid && rodar('JMFLEILOES')) await coletarFonte('JMFLEILOES', () => scraperSuperbidNet(bSbid, { stores: '16060', fonte: 'JMFLEILOES', leiloeiro: 'JMF Leilões', prefix: 'jmf', baseSite: 'https://www.jmfleiloes.com.br' }), { enrich: true, enrichCap: 120, browser: bSbid });

    // Leiloaria Smart (Leilofy) — imóveis não-CEF (securitizadoras etc.), DOM parsing.
    // 20/09: o parser próprio classifica matrícula só pelo texto DENTRO da âncora <a> (frágil —
    // mesma classe de bug já achada no Bayit 09/09, rótulo no elemento-pai). ADITIVO ligar
    // enriquecerDocumentosLote/vasculharDocumentos (mais robusto, com fallback de rótulo do
    // bloco-pai): só preenche o que o parser próprio deixou vazio, nunca substitui.
    if (rodar('LEILOFY')) console.log('\n📋 Leiloaria Smart (Leilofy)...');
    if (rodar('LEILOFY')) await coletarFonte('LEILOFY', () => scraperLeilofy(browser), { enrich: true, enrichCap: 120 });

    // 4. PortalZuk (Zukerman) — listagem com scroll infinito, somente ativos.
    // A página de detalhe do lote (link_edital) é server-rendered → enrich vasculha
    // edital/matrícula/laudo para as IAs lerem e para o mapa exato (endereço da matrícula).
    if (rodar('ZUK')) console.log('\n📋 PortalZuk (Zukerman)...');
    if (rodar('ZUK')) await coletarFonte('ZUK', () => scraperPortalZuk(browser), { enrich: true, enrichCap: 120 });

    // PortalZuk — VEÍCULOS (piloto, 13/09). Mesmo padrão de gate/workflow separado dos
    // outros pilotos de veículo (ver .github/workflows/veiculos-puppeteer.yml).
    if (ONLY.includes('ZUK_VEICULOS')) {
      console.log('\n📋 PortalZuk (veículos, piloto)...');
      const veiculosZuk = await scraperPortalZukVeiculos(browser);
      await salvarVeiculos(veiculosZuk);
    }

    // LJUD — VEÍCULOS (piloto, 13/09). Mesmo padrão de gate/workflow separado.
    // VIP — VEÍCULOS (05/10). SECO por padrão até o dono ver o 1º resultado: VIP_VEIC_DRYRUN=0 grava.
    if (ONLY.includes('VIP_VEICULOS')) {
      console.log('\n📋 Leilão VIP (veículos)...');
      try {
        const veiculosVIP = await scraperVIPVeiculos(browser);
        if (process.env.VIP_VEIC_DRYRUN === '0') await salvarVeiculos(veiculosVIP);
        else console.log('    VIP veículos: SECO — nada gravado (VIP_VEIC_DRYRUN=0 grava).');
      } catch (e) { console.log(`  ⚠️ VIP veículos falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`); }
    }

    if (ONLY.includes('LJUD_VEICULOS')) {
      console.log('\n📋 LJUD (veículos, piloto)...');
      const veiculosLJUD = await scraperLJUDVeiculos(browser);
      await salvarVeiculos(veiculosLJUD);
      await datarVeiculosLjudSemData(browser);
    }

    // 5. Sodré Santoro — API search-lots interceptada, somente ativos. Detalhe do
    // lote (/imoveis/lote/{id}) server-rendered → enrich captura edital/matrícula/laudo.
    if (rodar('SODRE')) console.log('\n📋 Sodré Santoro...');
    if (rodar('SODRE')) await coletarFonte('SODRE', () => scraperSodre(browser), { enrich: true, enrichCap: 120 });

    // 5b. Sodré Santoro — VEÍCULOS (validado, 13/09). Continua fora de `rodar()` de propósito
    // (ONLY vazio aqui SEMPRE significaria "não pedi veículo" — não dá pra reusar o mesmo
    // sinal de "rodar tudo" do bloco de imóvel). Roda diariamente, mas por um workflow
    // SEPARADO (`.github/workflows/veiculos-puppeteer.yml`), não dentro desta rodada de
    // imóvel — juntar os dois arriscaria estourar o timeout-minutes do job de imóvel (que já
    // foi cancelado no meio 3 dias seguidos em 10-12/08) e truncar as fontes do fim da lista.
    // Esse workflow passa `SCRAPER_FONTES=SODRE_VEICULOS,SUPORTE_VEICULOS`; continua possível
    // rodar só esta na mão com o mesmo valor. Escreve em `veiculos_leilao` — não entra em `total`.
    if (ONLY.includes('SODRE_VEICULOS')) {
      console.log('\n📋 Sodré Santoro (veículos, piloto)...');
      const veiculos = await scraperSodreVeiculos(browser);
      await salvarVeiculos(veiculos);
    }
    // PESTANA — RESULTADO pelo lance ao vivo (21/12, #399): grava lance e vendido por sumiço; não coleta acervo.
    if (ONLY.includes('PESTANA_RESULTADO')) {
      console.log('\n📋 Pestana (resultado do pregão)...');
      const r = await apurarResultadoPestana(browser);
      if (r.falhas.length && !r.lotes_lidos) process.exitCode = 1; // não leu nada por falha: o job fica vermelho
    }
    // PESTANA — VEÍCULOS (21/10): mesmo job diário de veículos (veiculos-puppeteer.yml).
    if (ONLY.includes('PESTANA_VEICULOS')) {
      console.log('\n📋 Pestana (veículos)...');
      const veiculos = await scraperPestanaVeiculos(browser);
      await salvarVeiculos(veiculos, 'PESTANA veículos');
      await registrarSaude('PESTANA_VEICULOS', veiculos, 'principal', { ok: veiculos.length > 0 && !veiculos.coletaParcial, motivo: veiculos.coletaParcial || (veiculos.length ? '' : 'nenhum veículo mapeado') });
    }

    // 6. Frazão Leilões — server-rendered, lotes por leilão de imóveis. Detalhe
    // server-rendered → enriquecerDocumentosLote captura edital/matrícula/laudo.
    if (rodar('FRAZAO')) console.log('\n📋 Frazão Leilões...');
    if (rodar('FRAZAO')) try {
      const imoveis = await scraperFrazao(browser);
      try { await enriquecerDocumentosLote(browser, imoveis, { cap: 120 }); }
      catch (e) { console.log(`  ⚠️ Enriquecimento de documentos Frazão falhou (segue sem): ${e.message.slice(0, 80)}`); }
      total += await salvarEFinalizar(imoveis, 'FRAZAO');
      await registrarSaude('FRAZAO', imoveis, 'principal', validarColeta(imoveis, 'FRAZAO'));
    } catch (e) {
      console.log(`  ⚠️ Frazão falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // 7. Leilões Judiciais — REATIVADO via NAVEGADOR REAL (page.evaluate → TLS de
    // Chrome). Esteira multi-estratégia: tenta get-lotes (traz a DATA da praça) e,
    // se o site mudar, cai no get-bens-por-estados. A estratégia que passa é
    // registrada em fonte_saude (vira a principal). O Bright Data
    // (api/scraper-leiloeiros.js → coletarLJUD) fica de BACKUP, e é poupado quando
    // esta coleta mantém o LJUD fresco — controlando o custo.
    if (rodar('LJUD')) console.log('\n📋 Leilões Judiciais (portal nacional — navegador)...');
    if (rodar('LJUD')) {
      const { imoveis, estrategia, validacao } = await coletarComEsteira('LJUD', [
        { nome: 'navegador-getlotes', fn: () => scraperLJUD_navegador(browser, 'get-lotes') },
        { nome: 'navegador-getbens',  fn: () => scraperLJUD_navegador(browser, 'get-bens-por-estados') },
      ]);
      // 20/09: LJUD é a única fonte rica em documento sem enriquecerDocumentosLote — matrícula
      // caiu de 93% (baseline 18/07) para 42%. Escopo RESTRITO à URL agregador de 2 segmentos
      // (/lote/{leilao_id}/{lote_id}): é a única forma que garante 1 lote = 1 página real.
      // NUNCA visitar o fallback (home do leiloeiro/domínio agregador) — foi o bug de 28/08 que
      // pendurou os documentos de um leilão inteiro em cada lote (25 anexos, matrícula de imóvel
      // de outra cidade); paginaLoteEhRaiz existe justamente para barrar isso no lado da fila.
      try {
        const comUrlPropria = imoveis.filter(im => /^https:\/\/www\.leiloesjudiciais\.com\.br\/lote\/\d+\/\d+$/.test(im.url_lote || ''));
        if (comUrlPropria.length) await enriquecerDocumentosLote(browser, comUrlPropria, { cap: 120 });
      } catch (e) { console.log(`  ⚠️ Enriquecimento de documentos LJUD falhou (segue sem): ${e.message.slice(0, 80)}`); }
      total += await salvarEFinalizar(imoveis, 'LJUD');
      await registrarSaude('LJUD', imoveis, estrategia, validacao);
    }

    // 8. Imóveis da União (VendasGov / SPU-SERPRO) — API pública, inventário
    // EXCLUSIVO (não duplica leiloeiros). Captura multi-rota de documentos: a foto
    // (capa) vem direto da API; edital/laudo/matrícula são vasculhados na página de
    // detalhe renderizada (enriquecerDocumentosLote), igual ao fluxo do Mega.
    if (rodar('VENDASGOV')) try {
      console.log('\n📋 Imóveis da União (VendasGov)...');
      const { imoveis, declarados, diagnostico, vazioLegitimo } = await scraperVendasGov();
      // A FOTO já vem da API (capa). NÃO usamos enriquecerDocumentosLote aqui: as
      // páginas de detalhe são SPA (Angular) e vasculharDocumentos não enxerga os PDFs
      // (montados via API) — só gastaria os 8 min do deadline à toa. Edital/laudo do
      // VendasGov virão por rota própria (API /api/public/editais) como follow-up.
      total += await salvarEFinalizar(imoveis, 'VENDASGOV');
      // `enumerados` = o que a API DECLARA ter (soma dos `totalElements`). Sem isto, a fonte que
      // declara 1 lote e aprova 0 porque ele está VENDIDO era acusada de `zerou` — alarme sobre
      // um zero verdadeiro, que é o que treina a ignorar alarme.
      const validacaoVG = { ...validarColeta(imoveis, 'VENDASGOV'), enumerados: declarados };
      // `diagnostico` (10/09): quando zera, o motivo do gate diz só "total 0<3" — mesmo texto
      // desde 30/08, porque é boilerplate do limiar, não da fonte. Sem o detalhe por sala aqui
      // dentro de `motivo`, cada rodada zerada é uma investigação do zero: o runner residencial
      // não tem captura de log, só esta tabela sobrevive até a próxima sessão.
      if (diagnostico) validacaoVG.motivo = [validacaoVG.motivo, diagnostico].filter(Boolean).join('; ');
      if (vazioLegitimo) validacaoVG.vazioLegitimo = vazioLegitimo;
      await registrarSaude('VENDASGOV', imoveis, 'principal', validacaoVG);
    } catch (e) {
      // Fonte nova nunca pode derrubar o job (as demais já salvaram acima).
      console.log(`  ⚠️ VendasGov falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // 9. Pestana Leilões — API /api/v2 (leilão → lotes), só imóveis disponíveis.
    // Foto direto do GED; edital direto do documentos[]. Doc-enrich não roda aqui
    // (o edital já vem no JSON). Blindado: nunca derruba o job.
    if (rodar('PESTANA')) console.log('\n📋 Pestana Leilões...');
    if (rodar('PESTANA')) try {
      const imoveis = await scraperPestana(browser);
      total += await salvarEFinalizar(imoveis, 'PESTANA');
      await registrarSaude('PESTANA', imoveis, 'principal', validarColeta(imoveis, 'PESTANA'));
    } catch (e) {
      console.log(`  ⚠️ Pestana falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // 10. Biasi Leilões — server-rendered (crawler HTML c/ paginação por clique).
    // Foto vem do card; edital/matrícula ficam na página /sale/detail (server-rendered)
    // → enriquecerDocumentosLote as vasculha. Blindado: nunca derruba o job.
    if (rodar('BIASI')) console.log('\n📋 Biasi Leilões...');
    if (rodar('BIASI')) try {
      const imoveis = await scraperBiasi(browser);
      try { await enriquecerDocumentosLote(browser, imoveis, { cap: 120 }); }
      catch (e) { console.log(`  ⚠️ Enriquecimento de documentos Biasi falhou (segue sem): ${e.message.slice(0, 80)}`); }
      total += await salvarEFinalizar(imoveis, 'BIASI');
      await registrarSaude('BIASI', imoveis, 'principal', validarColeta(imoveis, 'BIASI'));
    } catch (e) {
      console.log(`  ⚠️ Biasi falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // 11. Leilão VIP — server-rendered (agenda → /evento/lotes/{id}). Foto direto do
    // blob Azure; edital/matrícula ficam na página do anúncio → enriquecerDocumentosLote
    // as vasculha. Blindado: nunca derruba o job.
    if (rodar('VIP')) console.log('\n📋 Leilão VIP...');
    if (rodar('VIP')) try {
      const imoveis = await scraperVIP(browser);
      try { await enriquecerDocumentosLote(browser, imoveis, { cap: 120 }); }
      catch (e) { console.log(`  ⚠️ Enriquecimento de documentos VIP falhou (segue sem): ${e.message.slice(0, 80)}`); }
      total += await salvarEFinalizar(imoveis, 'VIP');
      await registrarSaude('VIP', imoveis, 'principal', validarColeta(imoveis, 'VIP'));
    } catch (e) {
      console.log(`  ⚠️ Leilão VIP falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // 12. Leilotech — plataforma white-label (~20 leiloeiros, GraphQL interceptado).
    // Foto vem do coverImageUrl; edital/matrícula ficam na página do lote →
    // enriquecerDocumentosLote vasculha. Blindado: nunca derruba o job.
    if (rodar('LEILOTECH')) console.log('\n📋 Leilotech (plataforma white-label)...');
    if (rodar('LEILOTECH')) try {
      const imoveis = await scraperLeilotech(browser);
      try { await enriquecerDocumentosLote(browser, imoveis, { cap: 120 }); }
      catch (e) { console.log(`  ⚠️ Enriquecimento de documentos Leilotech falhou (segue sem): ${e.message.slice(0, 80)}`); }
      total += await salvarEFinalizar(imoveis, 'LEILOTECH');
      await registrarSaude('LEILOTECH', imoveis, 'principal', validarColeta(imoveis, 'LEILOTECH'));
    } catch (e) {
      console.log(`  ⚠️ Leilotech falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // 13. Suporte Leilões — plataforma white-label server-rendered (/buscador).
    // Foto do static.suporteleiloes; edital/matrícula na página do lote →
    // enriquecerDocumentosLote vasculha. Blindado: nunca derruba o job.
    if (rodar('SUPORTE')) console.log('\n📋 Suporte Leilões (plataforma white-label)...');
    if (rodar('SUPORTE')) try {
      const imoveis = await scraperSuporte(browser);
      try { await enriquecerDocumentosLote(browser, imoveis, { cap: 120 }); }
      catch (e) { console.log(`  ⚠️ Enriquecimento de documentos Suporte falhou (segue sem): ${e.message.slice(0, 80)}`); }
      compartilharEditalDoEvento(imoveis, 'SUPORTE');
      total += await salvarEFinalizar(imoveis, 'SUPORTE');
      await registrarSaude('SUPORTE', imoveis, 'principal', validarColeta(imoveis, 'SUPORTE'));
    } catch (e) {
      console.log(`  ⚠️ Suporte Leilões falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // 13b. Suporte Leilões — VEÍCULOS (validado, 13/09). Mesmo motivo e mesmo workflow
    // separado do comentário de SODRE_VEICULOS acima (`veiculos-puppeteer.yml`) — este é o
    // mais caro dos dois (12 tenants, cada um visitando a página de detalhe de até 60
    // veículos para achar modalidade E o sinal de pátio, ver mapLoteSuporteVeiculo/
    // classificarPatio), então é o que mais faria sentido estourar o job de imóvel se
    // estivesse dentro dele. Escreve em `veiculos_leilao`, não entra na contagem de `total`.
    if (ONLY.includes('SUPORTE_VEICULOS')) {
      console.log('\n📋 Suporte Leilões (veículos, piloto)...');
      const veiculosSuporte = await scraperSuporteVeiculosTodos(browser);
      await salvarVeiculos(veiculosSuporte);
    }

    // 14. Grupo Lance — server-rendered (/imoveis). Foto do CDN; edital/matrícula/laudo
    // na página de detalhe (server-rendered) → enriquecerDocumentosLote vasculha.
    // Blindado: nunca derruba o job.
    if (rodar('GRUPOLANCE')) console.log('\n📋 Grupo Lance...');
    if (rodar('GRUPOLANCE')) try {
      const imoveis = await scraperGrupoLance(browser);
      try { await enriquecerDocumentosLote(browser, imoveis, { cap: 150 }); }
      catch (e) { console.log(`  ⚠️ Enriquecimento de documentos Grupo Lance falhou (segue sem): ${e.message.slice(0, 80)}`); }
      total += await salvarEFinalizar(imoveis, 'GRUPOLANCE');
      await registrarSaude('GRUPOLANCE', imoveis, 'principal', validarColeta(imoveis, 'GRUPOLANCE'));
    } catch (e) {
      console.log(`  ⚠️ Grupo Lance falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // 15. WebLeilões — API JSON pública desde 22/12 (site virou app Next.js). Blindado.
    if (rodar('WEBLEILOES')) console.log('\n📋 WebLeilões...');
    if (rodar('WEBLEILOES')) try {
      // 22/12: edital e matrícula já vêm do detalhe da API (anexos) — a página do lote virou app
      // Next.js sem conteúdo no HTML, então o enriquecimento por página não acharia nada.
      const imoveis = await scraperWebLeiloes();
      total += await salvarEFinalizar(imoveis, 'WEBLEILOES');
      await aposentarRotaAntigaWebLeiloes(imoveis);
      await registrarSaude('WEBLEILOES', imoveis, 'principal', validarColeta(imoveis, 'WEBLEILOES'));
    } catch (e) {
      console.log(`  ⚠️ WebLeilões falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // 16. HastaPública (18/09, radar de editais) — server-rendered, listagem → painel de
    // cada leilão. Blindado.
    if (rodar('HASTAPUBLICA')) console.log('\n📋 HastaPública...');
    if (rodar('HASTAPUBLICA')) try {
      const imoveis = await scraperHastaPublica(browser);
      try { await enriquecerDocumentosLote(browser, imoveis, { cap: 120 }); }
      catch (e) { console.log(`  ⚠️ Enriquecimento de documentos HastaPública falhou (segue sem): ${e.message.slice(0, 80)}`); }
      total += await salvarEFinalizar(imoveis, 'HASTAPUBLICA');
      await registrarSaude('HASTAPUBLICA', imoveis, 'principal', validarColeta(imoveis, 'HASTAPUBLICA'));
    } catch (e) {
      console.log(`  ⚠️ HastaPública falhou (segue sem derrubar o job): ${String(e.message).slice(0, 120)}`);
    }

    // WebLeilões — VEÍCULOS (piloto, 13/09). Mesmo padrão de gate/workflow separado dos
    // outros pilotos de veículo (ver .github/workflows/veiculos-puppeteer.yml).
    if (ONLY.includes('WEBLEILOES_VEICULOS')) {
      console.log('\n📋 WebLeilões (veículos, piloto)...');
      const veiculosWebLeiloes = await scraperWebLeiloesVeiculos();
      const salvosWL = await salvarVeiculos(veiculosWebLeiloes);
      // Rota antiga (`/oferta/`) aposentada só depois de a nova gravar algo — e `.select()` prova quantos saíram.
      if (veiculosWebLeiloes.aposentarRotaAntiga && salvosWL > 0) {
        const { data, error } = await supabase.from('veiculos_leilao').update({ ativo: false })
          .eq('fonte', 'WEBLEILOES').eq('ativo', true).like('link_lote', '%/oferta/%').select('id');
        if (error) console.log(`    WebLeilões veículos: rota antiga NÃO aposentada — ${error.message}`);
        else if (data.length) console.log(`    WebLeilões veículos: ${data.length} da rota antiga (/oferta/) aposentados`);
      }
    }

    // Roda sempre no fim do job (não depende de qual fonte de veículo rodou nesta
    // execução) — é limpeza por DATA, não por coleta. Custo desprezível (1 UPDATE).
    await retencaoVeiculosVencidos();

  } finally {
    if (sbidProprio) await sbidProprio.close().catch(e => console.log(`  (fechar navegador ISP: ${e.message})`));
    await browser.close();
  }

  await relatorioCapitacao();
  console.log(`✅ Scraper Puppeteer concluído: ${total} imóveis processados\n`);
}

// Guarda de entry-point: só roda o job inteiro quando o arquivo é executado diretamente
// (`node scripts/scraper-puppeteer.mjs`). Sem isto, importar uma função exportada daqui
// (ex.: pra testar um coletor novo isolado, sem gravar no banco) disparava TODOS os
// coletores + gravação em produção como efeito colateral do import.
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => {
    console.error('Erro fatal:', err);
    process.exit(1);
  });
}
