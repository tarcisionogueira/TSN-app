/**
 * EXTRATO DO EDITAL (determinístico, custo zero) — praças (nº, valor, data), forma de
 * pagamento e avaliação, lidos do edital/regras do LOTE para o relatório MERCADOLÓGICO
 * usar o DOCUMENTO como fonte de verdade da melhor praça e das condições (pedido do
 * dono 30/07). Sem IA e sem Bright Data: fetch direto + pdf-parse + regex. PDF
 * escaneado (sem camada de texto) não é lido aqui — fica para o laudo documental
 * (leitura por visão). Best-effort por contrato: QUALQUER falha devolve null e o
 * relatório segue exatamente como antes.
 */
import { hostExternoSeguro, fetchExternoSeguro } from './_allowed-hosts.js';
import { carregarPDFParse } from './_pdf-safe.js';
import { assinarDocumento } from './_storage.js';
import { normalizarDocumento } from './_doc-normalizar.js';
import { extrairDatasLeilao } from './enriquecer-lote.js';
import { normalizarDatasPorExtenso } from './_data-br.js';
import { cacheLer, cacheGravar, chaveUrl, chaveConteudo, extrairMatriculaTexto, extrairPagamentoTexto, extrairCustosTexto, custosSoGerais, extrairIdentidadeTexto, extrairNumeroProcessoTexto, extrairTecnicoTexto } from './_doc-extracao.js';
import { anthropicFetch } from './_claude.js';
import { classificarDocumento, blocoParaIA, temTextoUtil } from './_doc-leitura.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
// Deploy do conserto do extrator de pagamento (f6abb16 + dac5ae4, 15/11): `pagamento` em cache anterior é relido.
// 25/11 12h UTC: + "saldo em, no máximo, 30 (trinta) parcelas", "entrada de, no mínimo, 25%" e "à vista ou a prazo" (TRT4).
// Fica um pouco à frente do deploy de propósito: cache regravado pelo código velho até lá também é relido (só regex, custo zero).
export const CORTE_EXTRATOR_PAGAMENTO = '2026-11-25T12:00:00Z';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * ANEXO SEM NOME ÚTIL (24/11, achado do dono — apto 601 da Rua André Puente, DLD Leiloeiro, TRT4).
 * O leiloeiro publica o edital como dois botões, "Download" (`/media/download/1524`, sem extensão,
 * servido como `attachment`) e "Visualizar" (o mesmo PDF). O scraper classifica o anexo pelo NOME, e
 * "Download"/"Visualizar" viram `tipo:'anexo'` — que nem o leitor do edital nem o da matrícula
 * consideravam. Resultado: relatório sem a forma de pagamento do edital (25% + 30x SELIC) e sem a
 * metragem, com o documento disponível e legível. E o leitor da matrícula chegou a guardar o EDITAL
 * como "matrícula" (só porque o edital cita o nº da matrícula).
 *
 * Aqui o tipo vem do CONTEÚDO: pontua marcadores de cada documento e só responde quando um vence com
 * folga. `null` = não dá para afirmar (texto curto, escaneado, outro documento).
 */
export function tipoDocPorTexto(texto) {
  const t = String(texto || '').slice(0, 30000);
  if (!temTextoUtil(t)) return null;
  const n = (re) => (t.match(re) || []).length;
  const matricula = n(/registro\s+(?:geral\s+)?de\s+im[óo]veis/gi) * 3
    + n(/oficial\s+(?:registrador|do\s+registro)|livro\s*(?:n[ºo°.]?\s*)?2\b|ficha\s*(?:n[ºo°.]?\s*)?\d/gi) * 2
    + n(/\b(?:R|AV)[.\-\s]?\d{1,3}\s*[/-]\s*(?:M[.\-\s]?)?\d{3,}/g) * 2;
  const edital = n(/\bedital\b/gi) * 2
    + n(/leil[ãa]o|leiloeir|hasta\s+p[úu]blica|arremata[çc]|lance\s+m[íi]nimo|venda\s+direta|aliena[çc][ãa]o\s+(?:por\s+iniciativa|judicial)|condi[çc][õo]es\s+(?:da\s+proposta|de\s+pagamento)/gi);
  if (edital >= 4 && edital > matricula) return 'edital';
  if (matricula >= 4 && matricula > edital) return 'matricula';
  return null;
}

// TODOS OS ANEXOS, QUALQUER NOME (24/11, regra do dono: "o sistema deve ler todos os anexos independente do
// nome, seja link ou arquivo para baixar"). O nome/tipo só decide a ORDEM — os rotulados como o documento
// procurado vêm antes; todo o resto entra depois e o CONTEÚDO decide. Imagem/vídeo fica de fora (não é documento).
export const NAO_DOCUMENTO = /\.(jpe?g|png|gif|webp|bmp|svg|mp4|mov|avi)(\?|#|$)/i;
export function todosOsAnexos(anexos, { exceto = [] } = {}) {
  const ja = new Set(exceto);
  return [...new Set((Array.isArray(anexos) ? anexos : [])
    .map((a) => (typeof a === 'string' ? a : a?.url))
    .filter((u) => u && /^https?:\/\//i.test(u) && !NAO_DOCUMENTO.test(u) && !ja.has(u)))];
}
const LIMITE_CANDIDATOS = 10;

/**
 * PUBLICA NA FICHA DO IMÓVEL o que a leitura do documento apurou (pedido do dono, 06/08:
 * "que também apareça na tela do imóvel — isso gera mais credibilidade"). Fica aqui, e não
 * no chamador, porque TODO caminho que lê edital/matrícula passa por este módulo: o
 * mercadológico, o laudo e qualquer rotina futura enriquecem a ficha só de rodar.
 *
 * `registrar_doc_fatos` faz MERGE atômico por chave de topo — a leitura da matrícula não
 * apaga o que o edital apurou, e duas gerações simultâneas do mesmo lote não se atropelam.
 * Best-effort por contrato: falhar aqui nunca afeta o relatório em curso.
 */
// IDENTIDADE CONTAMINADA (05/10, #50): o mesmo logradouro "do documento" em lotes de CIDADES
// diferentes da mesma fonte não é o endereço deles — é o do leiloeiro (cabeçalho do edital: "Rua
// Alice Além Saadi, 855" em 25 lotes de 15 cidades do 3TORRES) ou o de UM lote de um edital de
// vários (ZUK "Rua Minas Gerais" em 26 lotes de 23 cidades). A ficha mostrava isso ao cliente como
// "Endereço na documentação". Se o logradouro já está em 2+ lotes ativos da fonte em outra cidade,
// a identidade não é publicada. Falha de leitura → não publica (o lado seguro: ficha sem o campo).
// Logradouro + BAIRRO quando há bairro: "Rua São Paulo" existe em muitas cidades de verdade; a
// cópia contaminada traz a identidade INTEIRA (mesmo bairro também), o homônimo legítimo não.
async function identidadeContaminada(imovelId, logradouro, bairro) {
  const h = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
  try {
    const r1 = await fetch(`${SUPABASE_URL}/rest/v1/imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=fonte,cidade_norm&limit=1`, { headers: h, signal: AbortSignal.timeout(6000) });
    if (!r1.ok) return true;
    const [im] = await r1.json();
    if (!im?.fonte) return true;
    const r2 = await fetch(`${SUPABASE_URL}/rest/v1/imoveis_leilao?fonte=eq.${encodeURIComponent(im.fonte)}&ativo=eq.true&id=neq.${encodeURIComponent(imovelId)}`
      + `&doc_fatos->identidade->>logradouro=eq.${encodeURIComponent(logradouro)}`
      + (bairro ? `&doc_fatos->identidade->>bairro=eq.${encodeURIComponent(bairro)}` : '') + '&select=cidade_norm&limit=20', { headers: h, signal: AbortSignal.timeout(6000) });
    if (!r2.ok) return true;
    const outras = new Set((await r2.json()).map((x) => x.cidade_norm).filter((c) => c && c !== im.cidade_norm));
    return outras.size >= 2;
  } catch { return true; } // padrao-ok: sem conferir, não publica — ficha sem endereço é melhor que endereço de outro
}

// ÁREA DA MATRÍCULA CONTAMINADA (22/12): mesma régua da identidade. 4 lotes CENTRALSUL de 2 cidades, cada um com o
// SEU PDF de matrícula, saíram com areaTerrenoM2 = 1080 (a do lote de 1.080 m²) — o invariante
// matricula_area_de_outro_lote acusou. Se a mesma área já está em lotes ativos da fonte em 2+ outras cidades, não publica.
async function areaMatriculaContaminada(imovelId, area) {
  const h = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };
  try {
    const r1 = await fetch(`${SUPABASE_URL}/rest/v1/imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=fonte,cidade_norm&limit=1`, { headers: h, signal: AbortSignal.timeout(6000) });
    if (!r1.ok) return true;
    const [im] = await r1.json();
    if (!im?.fonte) return true;
    const r2 = await fetch(`${SUPABASE_URL}/rest/v1/imoveis_leilao?fonte=eq.${encodeURIComponent(im.fonte)}&ativo=eq.true&id=neq.${encodeURIComponent(imovelId)}`
      + `&doc_fatos->matricula->>areaTerrenoM2=eq.${encodeURIComponent(String(area))}&select=cidade_norm&limit=20`, { headers: h, signal: AbortSignal.timeout(6000) });
    if (!r2.ok) return true;
    const outras = new Set((await r2.json()).map((x) => x.cidade_norm).filter((c) => c && c !== im.cidade_norm));
    return outras.size >= 2;
  } catch { return true; } // padrao-ok: sem conferir, não publica — ficha sem a área é melhor que a área de outro lote
}

export async function publicarDocFatos(imovelId, fatos) {
  if (!SUPABASE_URL || !SERVICE_KEY || !imovelId || !fatos) return;
  if (fatos.identidade?.logradouro && await identidadeContaminada(imovelId, fatos.identidade.logradouro, fatos.identidade.bairro)) {
    console.warn('[doc-fatos] identidade não publicada (logradouro repetido em outras cidades da fonte):', imovelId, fatos.identidade.logradouro);
    fatos = { ...fatos, identidade: null };
  }
  if (fatos.matricula?.areaTerrenoM2 && await areaMatriculaContaminada(imovelId, fatos.matricula.areaTerrenoM2)) {
    console.warn('[doc-fatos] área da matrícula não publicada (repetida em outras cidades da fonte):', imovelId, fatos.matricula.areaTerrenoM2);
    fatos = { ...fatos, matricula: { ...fatos.matricula, areaTerrenoM2: null } };
  }
  const uteis = Object.fromEntries(Object.entries(fatos).filter(([, v]) => v && (typeof v !== 'object' || Object.values(v).some((x) => x !== null && x !== ''))));
  if (!Object.keys(uteis).length) return;
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/rpc/registrar_doc_fatos`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ p_imovel_id: String(imovelId), p_fatos: { ...uteis, em: new Date().toISOString() } }),
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* enriquecer a ficha nunca bloqueia a geração */ }
}

const parseValor = (s) => {
  const v = parseFloat(String(s || '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(v) && v >= 1000 && v < 100000000 ? v : 0;
};

// EDITAIS JUDICIAIS FREQUENTEMENTE REÚNEM VÁRIOS LOTES NUM PDF SÓ (achado do dono, 12/09 — Lote
// 37, galpão de Feira de Santana/BA: o texto trazia identidade e datas de OUTRO lote do MESMO
// PDF, uma casa em Ilhéus/BA). `extrairCondicoes`/`extrairIdentidadeTexto`/etc. sempre leram o
// documento INTEIRO — sem noção de onde um lote acaba e o outro começa —, e o `pertence` calculado
// depois (em extratoEdital) só compara VALORES numa banda solta (0,3x–3,4x / 0,5x–2x, deliberada
// para tolerar as combinações reais de praça 1/2); a avaliação deste lote coube na banda por
// coincidência, e arrastou junto a identidade/datas do bloco vizinho. Isolar o bloco do lote ANTES
// de extrair elimina a dependência dessa coincidência. Só entra quando o documento tem 2+
// marcações "Lote N" E algum bloco contém um valor conhecido deste lote (avaliação/lance mínimo) —
// um edital de lote único (o caso comum, e a esmagadora maioria) devolve null e nada muda.
// DOCUMENTO DE VÁRIOS LOTES (28/09). Quando o bloco do lote NÃO é isolado, o texto inteiro do
// edital era usado para identidade e MATRÍCULA — e a 1ª matrícula do edital ia para TODOS os lotes
// dele: 5 lotes GRUPOLANCE em cidades diferentes com a mesma "matrícula" de 177 m², 7 ZUK com 774,5,
// uma gleba de 29.273 m² com 255 m² (27 lotes ativos contaminados). Só conta como multi-lote a
// ENUMERAÇÃO ("Lote 1)", "LOTE 02 –", "Lote 3:"), com 2+ números distintos — "confronta com o lote
// 30," de uma matrícula de loteamento não é enumeração e não pode apagar os fatos de um lote único.
// 2ª forma (03/10, ZUK leilão 37728 — 4 lotes em PE/PB/CE com a matrícula e o endereço do lote 001):
// o anexo lista "LOTE 001⏎MATRÍCULA 7513…" — o número ocupa a LINHA SOZINHO, sem pontuação depois.
// Linha inteira, não meio de frase: "Lote 23 Quadra 02" (endereço) e "confronta com o lote 30," seguem
// fora. Números normalizados ("001" e "1" são o mesmo lote).
export function ehDocMultiLote(texto) {
  const t = String(texto || '');
  const nums = new Set();
  for (const m of t.matchAll(/(?:^|[\n.;]\s*|\s{2,})Lotes?\s*(?:n[ºo°.]?\s*)?(\d{1,3})\s*[)\-–:]/gi)) nums.add(Number(m[1]));
  for (const m of t.matchAll(/^[ \t]*Lotes?[ \t]*(?:n[ºo°.]?[ \t]*)?(\d{1,3})[ \t]*$/gim)) nums.add(Number(m[1]));
  if (nums.size >= 2) return true;
  // 3ª forma (05/10, #50 — TRT-15/3TORRES): hasta unificada numera os bens por PROCESSO, sem a
  // palavra "lote": "1: 0180100-24.1994.5.15.0096 - EXE3 - Jundiaí". Dois itens distintos = vários bens.
  const itens = new Set([...t.matchAll(/^[ \t]*(\d{1,3})\s*:\s*\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/gm)].map((m) => Number(m[1])));
  if (itens.size >= 2) return true;
  // 4ª forma (05/10, #50 — edital de consolidação da Caixa, 146 páginas): lista os imóveis pela
  // MATRÍCULA. 3+ matrículas distintas = vários imóveis (lote único cita a sua e, às vezes, a de
  // origem — por isso 3, não 2). Errar aqui só deixa de extrair identidade: o lado seguro.
  const mats = matriculasDistintas(t);
  if (mats >= 3) return true;
  // 5ª forma (16/10, SUBLIME 5ª Vara de Franca): um lote principal com os bens por LETRA —
  // "(A) – PRÉDIO RESIDENCIAL ... MATRÍCULA Nº 15.839" / "(B) – GLEBA DE TERRAS ... MATRÍCULA Nº 17.677".
  // Sem "Lote N" e com 2 matrículas só, passava como lote único: a casa recebeu o número da gleba
  // e a gleba (10,55 ha) a área de 250 m² e o endereço da casa. Exige 2+ matrículas junto com as
  // letras: "a) pagamento à vista; b) parcelado" de edital de lote único não é enumeração de bens.
  return itensPorLetra(t).length >= 2 && mats >= 2;
}

const matriculasDistintas = (t) =>
  new Set([...String(t || '').matchAll(/matr[íi]cula\s*(?:n[ºo°.]?\s*)?:?\s*(\d[\d.]{2,9})/gi)].map((m) => m[1].replace(/\D/g, ''))).size;
// Bens enumerados por letra no INÍCIO da linha: "(A) –", "A) -", "B) :". Devolve só a 1ª ocorrência
// de cada letra, em ordem — são as fronteiras dos blocos.
function itensPorLetra(t) {
  const vistos = new Set();
  return [...String(t || '').matchAll(/^[ \t]*\(?([A-J])\)[ \t]*[–\-:]/gm)]
    .filter((m) => !vistos.has(m[1]) && vistos.add(m[1]));
}

export function isolarBlocoDoLote(texto, { valorMinimo, valorAvaliacao } = {}) {
  texto = String(texto || '');
  // Bens por letra (5ª forma acima) vêm ANTES de "lote N": num documento assim, "lote 04 da quadra
  // 17" e "confrontando com o lote 06" são endereço, e usá-los como fronteira devolvia um bloco
  // que começava no meio do bem (A) e ia até o fim do (B) — com os dois imóveis dentro.
  const letras = itensPorLetra(texto);
  const marcas = letras.length >= 2 && matriculasDistintas(texto) >= 2
    ? letras
    : [...texto.matchAll(/\bLotes?\s*(?:n[ºo°.]?)?\s*:?\s*\d+\b/gi)];
  if (marcas.length < 2) return null;
  const fmtBr = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const alvo = [valorAvaliacao, valorMinimo].map(Number).filter((v) => v > 0).map(fmtBr);
  if (!alvo.length) return null; // sem valor conhecido deste lote para casar — não arrisca escolher o bloco errado
  for (let i = 0; i < marcas.length; i++) {
    const inicio = marcas[i].index;
    const fimBloco = i + 1 < marcas.length ? marcas[i + 1].index : texto.length;
    const bloco = texto.slice(inicio, fimBloco);
    if (alvo.some((v) => bloco.includes(v))) return bloco;
  }
  return null; // nenhum bloco bate com os valores deste lote — mantém o texto inteiro, como sempre
}

// Extrai praças/pagamento/avaliação de TEXTO plano (PDF com camada de texto ou HTML).
// Exportada para teste isolado (scripts) e reuso.
export function extrairCondicoes(texto) {
  // Data por extenso ("21 de janeiro de 2027") vira dd/mm/aaaa antes de tudo — sem isto o edital da
  // Cravo 12733 (11/11) saiu com as duas praças SEM DATA e a divergência com o acervo nem foi vista.
  const t = normalizarDatasPorExtenso(String(texto || '')).replace(/\s+/g, ' ');
  if (t.length < 300) return null;
  const out = { pracas: [], formaPagamento: '', avaliacao: 0 };
  // Avaliação: maior valor ANCORADO na palavra (não pega débito/lance solto).
  for (const m of t.matchAll(/avalia[çc][ãa]o[^R$\d]{0,40}R?\$?\s*(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})/gi)) {
    const v = parseValor(m[1]);
    if (v > out.avaliacao) out.avaliacao = v;
  }
  // Praças/leilões: nº + data/valor na JANELA logo após a menção — janela FIXA de 240
  // chars cortada na próxima menção de praça (lookahead lazy falhava quando a última
  // praça ia até o fim do texto). 1ª ocorrência de cada nº vence.
  //
  // ⚠️ TODAS AS DATAS DA JANELA, NÃO A PRIMEIRA (28/08). Era `jan.match(/dd\/mm\/aaaa/)`,
  // que devolve a PRIMEIRA — e o edital publica um INTERVALO por praça: "o 2º Leilão terá
  // início no dia 20/08/2026 às 14:31 e se encerrará no dia 10/09/2026 às 14:30". A primeira
  // data é sempre o INÍCIO, e o início é justamente a data que NÃO responde a pergunta que o
  // sistema inteiro faz ("ainda dá para dar lance?"). No lote de Guarulhos isso gravou 20/08
  // como prazo de uma praça aberta até 10/09: o gate recusou o relatório, o cron desativou o
  // lote, e o cliente viu "leilão encerrado" faltando 13 dias de pregão.
  //
  // `data` continua sendo o INÍCIO (é o que a ficha mostra como "data da praça") e `fim`
  // passa a carregar o encerramento. Separados de propósito: são duas perguntas diferentes,
  // e foi juntá-las num campo só que produziu o defeito.
  const vistos = new Set();
  const reMencao = /([12])\s*[ºªo°.]{0,2}\s*(?:leil[ãa]o|pra[çc]a|hasta)/gi;
  let m;
  while ((m = reMencao.exec(t))) {
    const n = Number(m[1]);
    if (vistos.has(n)) continue;
    let jan = t.slice(m.index + m[0].length, m.index + m[0].length + 240);
    const prox = jan.search(/[12]\s*[ºªo°.]{0,2}\s*(?:leil[ãa]o|pra[çc]a|hasta)/i);
    if (prox > 0) jan = jan.slice(0, prox);
    const datas = [...jan.matchAll(/(\d{2})\/(\d{2})\/(\d{4})/g)].map(d => `${d[3]}-${d[2]}-${d[1]}`);
    const data = datas[0] || null;
    // Só chama de "fim" o que o texto ANCORA como encerramento. Duas datas soltas na janela
    // podem ser outra coisa (data de publicação, prazo de pagamento); inventar um prazo maior
    // do que o edital dá é pior que não ter prazo nenhum — mantém no ar um lote já encerrado.
    const ancoraFim = /(encerrar|encerramento|t[ée]rmino|terminar|at[ée]\s+o?\s*dia)/i.test(jan);
    const fim = (datas.length > 1 && ancoraFim && datas[datas.length - 1] > data)
      ? datas[datas.length - 1] : null;
    const vm = jan.match(/R\$\s*(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})/);
    let valor = vm ? parseValor(vm[1]) : 0;
    // PERCENTUAL DECLARADO VENCE O R$ SOLTO (28/08). O edital diz a REGRA — "lances com no
    // mínimo 60% (sessenta por cento) do valor da avaliação" — e é ela que define o lance
    // mínimo da praça. O primeiro "R$" da janela pode ser qualquer coisa (débito, avaliação
    // de outro lote): no lote de Guarulhos entrou R$ 136.999,99, que é 60% de R$ 228.333,33,
    // um valor que não é a avaliação deste imóvel (R$ 267.052,71). Como o preço do site é
    // `least()` entre as praças, um valor errado PARA BAIXO sempre vira a manchete — o erro
    // é enviesado para aparecer.
    const pm = jan.match(/(\d{1,3})\s*%[^.;]{0,40}?d[oae]s?\s+(?:valor\s+d[ae]\s+)?avalia[çc][ãa]o/i);
    const pct = pm ? Number(pm[1]) : 0;
    if (pct > 0 && pct <= 100 && out.avaliacao > 0) {
      const doPercentual = Math.round(out.avaliacao * pct) / 100;
      // Diverge do R$ lido em mais de 2%? A regra do edital manda — ela é texto normativo,
      // o R$ é um número solto que pode pertencer a outra frase.
      if (!(valor > 0) || Math.abs(valor - doPercentual) / doPercentual > 0.02) valor = doPercentual;
    }
    if (valor > 0 || data) { vistos.add(n); out.pracas.push({ n, valor, data, fim }); }
  }
  out.pracas.sort((a, b) => a.n - b.n);
  // Forma de pagamento: FRASES ORIGINAIS do edital com termos de condição (fiel, sem
  // IA) — o parecer e o front citam o texto, nunca uma paráfrase.
  // `parcel` (era `parcelad`) — a forma anterior não casava com "parcelamento", o
  // substantivo que os editais mais usam para anunciar a condição ("é permitido o
  // parcelamento do valor..."). Achado em 17/09: lote ZUK com parcelamento no edital
  // gravava `formaPagamento: ''` porque nenhuma frase batia no regex de citação.
  const reKw = /(à\s*vista|a\s*vista|parcel|sinal\b|entrada\s+de|cau[çc][ãa]o|fgts|financiament|itbi|comiss[ãa]o\s+d[oe]\s+leiloeiro|comiss[ãa]o\s+de\s+\d|carta\s+de\s+arremata|prazo\s+de\s+pagamento)/i;
  const frases = [];
  for (const fr of t.split(/(?<=[.;])\s+/)) {
    if (frases.length >= 4) break;
    const s = fr.trim();
    if (s.length >= 25 && s.length <= 400 && reKw.test(s)) frases.push(s.slice(0, 240));
  }
  out.formaPagamento = frases.join(' ').slice(0, 800);
  if (!out.pracas.length && !out.formaPagamento && !(out.avaliacao > 0)) return null;
  return out;
}

// Baixa e devolve o TEXTO de um candidato (PDF → pdf-parse; HTML → sem tags), ou null.
export async function lerTexto(url, deadline) {
  if (!hostExternoSeguro(url)) return null;
  const budget = deadline - Date.now();
  if (budget < 3000) return null;
  try {
    const r = await fetchExternoSeguro(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' }, signal: AbortSignal.timeout(Math.min(12000, budget - 500)) });
    if (!r.ok) return null;
    const ct = r.headers.get('content-type') || '';
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 12_000_000) return null;
    // O tipo vem do CONTEÚDO, não da URL — ~2.100 matrículas do acervo são servidas por
    // endpoint de API sem extensão nenhuma. E o que não é texto de verdade volta `null`
    // em vez de virar uma tira de bytes com cara de documento lido (ver `_doc-leitura.js`).
    const doc = classificarDocumento(buf, { url, contentType: ct, semBase64: true }); // teto único: MAX_BYTES_VISAO
    if (doc.kind === 'pdf') {
      const PDFParse = await carregarPDFParse();
      const parser = new PDFParse({ data: buf });
      try {
        const res = await parser.getText();
        return String(res?.text || '').slice(0, 120000);
      } finally { await parser.destroy().catch(() => {}); }
    }
    if (doc.kind === 'texto') return doc.texto.slice(0, 120000);
    // WORD (.doc/.docx) — 05/10, pendência 49: edital do Leilão Brasil é Word em 151 de 158 lotes.
    // A mesma rota de conversão do documental (`_doc-normalizar.js`), para os dois lerem igual.
    if (doc.kind === 'desconhecido') {
      const conv = await normalizarDocumento(buf, { url, contentType: ct });
      if (conv.kind === 'texto') return conv.texto.slice(0, 120000);
    }
    return null; // imagem/ilegível: quem resolve é a visão, não o parser de texto
  } catch { return null; }
}

/**
 * PDFs LINKADOS DENTRO DA PÁGINA DO LOTE (15/08, pedido do dono: "resolva o edital em HTML").
 *
 * O `link_edital` de 5.601 lotes ativos aponta para a PÁGINA do lote, não para o PDF —
 * SUPERBID (1.514), PESTANA (1.029), MEGA (659), ZUK (510), GRUPOLANCE (478), BIASI (458)
 * e mais. Essas páginas eram excluídas dos candidatos de propósito ("o valor não está no
 * HTML cru"), o que é verdade para o VALOR mas jogou fora o resto: o edital em PDF quase
 * sempre está LINKADO ali dentro. Foi por esse caminho que a condição de pagamento do lote
 * de Morada dos Pinheiros se perdeu — `condicoesEdital: null` num lote cujo edital existe.
 *
 * Genérico de propósito: nada de regra por leiloeiro. Baixa a página, colhe os `href` que
 * terminam em .pdf (resolvendo relativo contra a base) e ORDENA por quão provável é ser o
 * edital — href/texto com "edital" primeiro, depois "regras/condições", depois o resto.
 * Devolve no máximo 3, porque o chamador tem orçamento de tempo.
 */
// Texto visível entre o link anterior e este (o rótulo que a página escreve fora do <a>), no máximo 80 caracteres.
export function rotuloAntes(html, inicio) {
  const trecho = String(html || '').slice(Math.max(0, inicio - 1500), inicio);
  const fimAnterior = trecho.lastIndexOf('</a>');
  const solto = (fimAnterior >= 0 ? trecho.slice(fimAnterior + 4) : trecho)
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/\s+/g, ' ').trim();
  return solto.slice(-80);
}

async function pdfsNaPagina(url, fim, alvo = 'edital', { todos = false } = {}) {
  if (!hostExternoSeguro(url) || fim - Date.now() < 4000) return [];
  let html = '';
  try {
    const r = await fetchExternoSeguro(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' },
      signal: AbortSignal.timeout(Math.min(12000, fim - Date.now() - 1500)),
    });
    if (!r.ok) return [];
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 8_000_000) return [];
    // Se a própria URL já devolveu um PDF (servidor sem extensão no caminho), não há
    // página para varrer — quem trata isso é o `lerTexto`, que classifica por conteúdo.
    if (buf.slice(0, 5).toString('latin1') === '%PDF-') return [];
    html = buf.toString('utf8');
  } catch { return []; }
  const achados = new Map(); // url → pontuação
  // Até 3.000 caracteres dentro do <a> (30/11): link com ÍCONE SVG (Franco Leilões) passa de 200 e não casava — a
  // página inteira saía sem nenhum documento. O texto útil é extraído depois, sem as tags.
  const re = /<a\b[^>]*href\s*=\s*["']([^"']+\.pdf(?:\?[^"']*)?)["'][^>]*>([\s\S]{0,3000}?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && achados.size < 24) {
    let href = m[1];
    try { href = new URL(href, url).href; } catch { continue; }
    if (!/^https?:\/\//i.test(href) || !hostExternoSeguro(href)) continue;
    // RÓTULO FORA DO LINK (30/11, Franco Leilões): "Edital do Leilão <a>Visualizar</a> <a>Baixar</a>". O texto do <a>
    // não diz o que é; o rótulo vem ANTES. Soma o texto entre o fim do link anterior e este (até 80 caracteres).
    const antes = rotuloAntes(html, m.index, re.lastIndex);
    const contexto = `${href} ${String(m[2] || '').replace(/<[^>]+>/g, ' ')} ${antes}`.toLowerCase();
    // Peso pelo que o link diz ser. `matricula` entra NEGATIVO: é documento útil, mas
    // quem o procura é o `extratoMatricula` — aqui ele só tomaria a vaga do edital.
    let peso = 0;
    if (alvo === 'matricula') {
      // 24/11: a mesma varredura serve à matrícula (Peterlongo/Suporte Leilões: link "MATRICULA" na página).
      if (/matr[íi]cula/.test(contexto)) peso += 10;
      if (/edital|regras|laudo|foto/.test(contexto)) peso -= 8;
    } else {
      if (/edital/.test(contexto)) peso += 10;
      if (/regras|condi[çc]|venda\s*online|leil[ãa]o/.test(contexto)) peso += 5;
      if (/matr[íi]cula|certid|laudo|foto/.test(contexto)) peso -= 8;
    }
    achados.set(href, Math.max(achados.get(href) ?? -99, peso));
  }
  // LINK DE DOWNLOAD SEM EXTENSÃO (24/11, DLD Leiloeiro): `/media/download/1524` é o edital, servido
  // como anexo. Entra com peso menor que um .pdf rotulado; `lerTexto` classifica pelo conteúdo.
  const reDl = /<a\b[^>]*href\s*=\s*["']([^"'#]*\/(?:media\/)?(?:download|baixar|arquivo|documento)s?\/[^"'#]+)["'][^>]*>([\s\S]{0,3000}?)<\/a>/gi;
  while ((m = reDl.exec(html)) && achados.size < 30) {
    let href = m[1];
    try { href = new URL(href, url).href; } catch { continue; }
    if (!/^https?:\/\//i.test(href) || !hostExternoSeguro(href) || achados.has(href)) continue;
    const contexto = `${href} ${String(m[2] || '').replace(/<[^>]+>/g, ' ')} ${rotuloAntes(html, m.index)}`.toLowerCase();
    let peso = -1;
    const alvoRe = alvo === 'matricula' ? /matr[íi]cula/ : /edital/;
    const outroRe = alvo === 'matricula' ? /edital|laudo|foto/ : /matr[íi]cula|certid|laudo|foto/;
    if (alvoRe.test(contexto)) peso += 10;
    if (outroRe.test(contexto)) peso -= 8;
    achados.set(href, peso);
  }
  // Para a matrícula só vale o link que DIZ ser matrícula — o resto da página é edital/foto.
  // `todos` (24/11): a varredura completa devolve TODO documento da página, ordenado; quem chama
  // classifica cada um pelo conteúdo.
  return [...achados.entries()].filter(([, p]) => todos || alvo !== 'matricula' || p > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, todos ? LIMITE_CANDIDATOS : 3).map(([u]) => u);
}

/**
 * Lê o edital/regras do lote e devolve { pracas, formaPagamento, avaliacao, pagamento, custos,
 * identidade, datas, fonteUrl, pertenceAoLote } ou null. `pertenceAoLote:false` = o documento lido NÃO bate com os
 * valores do lote (edital de outro lote anexado por engano) — o chamador descarta e
 * registra anomalia; dado errado com selo de "confirmado no edital" é pior que ausente.
 *
 * `datas` = { inicio, fim } lidos do TEXTO do edital com âncora estrita. É a rede de
 * segurança pedida pelo dono em 03/08: há lote cujo LEILOEIRO não publica data na página
 * (ex.: `vegas_7588`) mas cujo edital publica. Enquanto ninguém pede relatório, ficamos de
 * acordo com o leiloeiro (sem data); ao gerar o relatório, o edital preenche a lacuna.
 */
/**
 * Grava o nº do processo no lote e o inscreve no monitor do CNJ — best-effort, custo zero.
 *
 * NÃO SOBRESCREVE o que já existe: o número vindo do scraper ou lido pela IA do documental
 * tem procedência melhor que um regex sobre o PDF inteiro. Aqui a regra é preencher buraco.
 *
 * O `on_conflict` no monitor é o que permite chamar isto a cada leitura de edital sem
 * duplicar inscrição — e sem ele o mesmo processo entraria uma vez por lote do mesmo leilão.
 */
async function gravarProcessoDoLote(imovelId, numero) {
  try {
    const sel = await fetch(
      `${SUPABASE_URL}/rest/v1/imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}&select=numero_processo,estado,modalidade&limit=1`,
      { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
    if (!sel.ok) return;                                    // `.ok` ANTES do corpo
    const [im] = await sel.json();
    if (!im || String(im.numero_processo || '').trim()) return;
    const up = await fetch(`${SUPABASE_URL}/rest/v1/imoveis_leilao?id=eq.${encodeURIComponent(String(imovelId))}`, {
      method: 'PATCH',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify({ numero_processo: numero }),
    });
    // `return=representation` de propósito: um PATCH que a RLS filtra devolve 200 com lista
    // VAZIA e nenhum erro. Sem olhar o que voltou, "gravei" seria uma suposição.
    const linhas = up.ok ? await up.json().catch(() => []) : [];
    if (!Array.isArray(linhas) || !linhas.length) {
      console.error('[edital-processo] NÃO gravado', JSON.stringify({ imovel: String(imovelId), http: up.status }));
      return;
    }
    await fetch(`${SUPABASE_URL}/rest/v1/processos_monitorados?on_conflict=numero_processo`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ numero_processo: numero, uf: im.estado || null, imovel_id: String(imovelId), rotulo: `Lote ${imovelId}`, ativo: true }),
    });
    console.log('[edital-processo]', JSON.stringify({ imovel: String(imovelId), processo: numero, monitorado: true }));
  } catch (e) {
    console.error('[edital-processo] exceção', String(e?.message || e).slice(0, 120));
  }
}

// Resposta presa ao formato (23/12), como na matrícula: texto fora do JSON não custa mais a leitura do edital.
const FORMATO_EDITAL = (() => {
  const texto = { type: 'string' }, numero = { type: 'number' }, simNaoOuNada = { anyOf: [{ type: 'boolean' }, { type: 'null' }] };
  const praca = { ordem: { type: 'integer' }, inicio: texto, fim: texto, hora: texto, valor: numero };
  const campos = {
    descricaoImovel: texto, tipoImovel: texto, areaConstruidaM2: numero, areaTerrenoM2: numero, enderecoCompleto: texto,
    pracas: { type: 'array', items: { type: 'object', additionalProperties: false, properties: praca, required: Object.keys(praca) } },
    condicoesPagamento: texto, parcelamentoPermitido: simNaoOuNada, parcelas: numero, sinalPct: numero, financiavel: simNaoOuNada,
  };
  return { type: 'json_schema', schema: { type: 'object', additionalProperties: false, properties: campos, required: Object.keys(campos) } };
})();
/**
 * EDITAL POR VISÃO — o caminho que a matrícula tinha e o edital não (17/08).
 *
 * POR QUE EXISTE. `doc_extracoes` tinha 18 linhas de matrícula (via 'visao', confiança 85) e
 * **ZERO de edital**, em toda a história do sistema. Não era azar: a matrícula tem
 * `matriculaPorVisao` e o edital só tinha o caminho de TEXTO. Edital de leiloeiro é quase
 * sempre PDF ESCANEADO — sem texto embutido, `lerTexto` volta vazio, o laço faz `continue` e
 * a leitura morre calada. O cliente então lê na ficha "consulte o documento no site", que é
 * verdade, mas por um motivo que ninguém enxergava.
 *
 * O CASO QUE ESCANCAROU (lote J126858, Sorocaba). Nosso acervo dizia "Apartamento 45 m²",
 * `descricao` era só o título repetido, sem endereço nem bairro, e a praça saiu como única —
 * enquanto a própria linha dizia "2 Praças" e o dono, lendo a descrição no site do leiloeiro,
 * viu uma CASA de ~200 m² construídos. Tudo o que faltava estava no edital, que nunca foi
 * aberto.
 *
 * CUSTO — por que sob demanda é seguro. `extratoEdital` tem UM chamador: `gerar-analise.js`,
 * a geração de relatório. Nenhum cron o invoca. Então a visão só roda quando um cliente pede
 * um relatório daquele lote — o gasto é proporcional à receita, e não há varredura de acervo.
 * NÃO chame esta função de cron sem antes rediscutir orçamento: são 13.939 lotes com edital.
 *
 * `max_tokens` é maior que o da matrícula porque aqui se pede a descrição do imóvel e as
 * praças, não um punhado de números.
 */
async function editalPorVisao(url, imovelId, fim, alvo = {}) {
  const diag = (motivo, extra = {}) => console.log('[edital-visao]', JSON.stringify({ imovel: String(imovelId), motivo, ...extra }));
  // Toda desistência REGISTRADA — foi a ausência disso que deixou o edital não-lido invisível
  // por meses. `CLAUDE_KEY` é o nome usado no projeto inteiro; ver a nota em matriculaPorVisao
  // sobre a versão que leu `CLAUDE_API_KEY` e nunca rodou.
  if (!process.env.CLAUDE_KEY) { diag('sem CLAUDE_KEY'); return null; }
  if (!hostExternoSeguro(url)) { diag('host bloqueado', { url }); return null; }
  const sobra = fim - Date.now();
  if (sobra < 15000) { diag('sem tempo hábil', { sobraMs: sobra }); return null; }
  let bloco = null;
  try {
    const r = await fetchExternoSeguro(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' },
      signal: AbortSignal.timeout(Math.min(15000, fim - Date.now() - 5000)),
    });
    if (!r.ok) { diag('download falhou', { http: r.status }); return null; }
    const buf = Buffer.from(await r.arrayBuffer());
    const doc = classificarDocumento(buf, { url, contentType: r.headers.get('content-type') || '' });
    bloco = blocoParaIA(doc, 'edital');
    if (!bloco) { diag('formato não legível', { kind: doc.kind, detalhe: doc.motivo || null }); return null; }
  } catch (e) { diag('erro no download', { erro: String(e?.message || e).slice(0, 120) }); return null; }
  // EDITAIS JUDICIAIS MULTI-LOTE TAMBÉM ATINGEM A VISÃO (12/09, mesmo achado do
  // `isolarBlocoDoLote` — Lote 37, galpão de Feira de Santana/BA). Quando a extração de
  // TEXTO não tem orçamento/tempo (documento grande — este tem 96 lotes, 575 KB) e cai
  // aqui, o modelo recebe o PDF INTEIRO sem saber qual dos vários lotes é o pedido — e lê
  // "o que aparece primeiro" (no caso real, um lote de OUTRO processo, uma casa em
  // Ilhéus/BA, nada a ver com o imóvel sendo analisado). Dando a avaliação/lance mínimo
  // JÁ CONHECIDOS deste lote, o próprio modelo consegue localizar o bloco certo entre
  // vários — o mesmo princípio do isolamento por texto, aplicado à leitura por imagem.
  const alvoAval = Number(alvo?.valorAvaliacao) || 0;
  const alvoMin = Number(alvo?.valorMinimo) || 0;
  const instrucaoLote = (alvoAval > 0 || alvoMin > 0)
    ? `ATENÇÃO: este documento pode reunir VÁRIOS LOTES de leilão (um edital judicial cobrindo vários processos). Encontre e leia SOMENTE o lote cuja Avaliação seja aproximadamente R$ ${alvoAval || '?'}${alvoMin ? ` e/ou Lance Mínimo aproximadamente R$ ${alvoMin}` : ''} — ignore os demais lotes do documento, mesmo que apareçam antes. Se nenhum lote bater com esses valores (tolerância de ~5%), devolva os campos vazios em vez de descrever outro lote.\n\n`
    : '';
  try {
    const pedir = (comFormato) => anthropicFetch({
      method: 'POST',
      headers: { 'x-api-key': process.env.CLAUDE_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6', max_tokens: 1500,
        ...(comFormato ? { output_config: { format: FORMATO_EDITAL } } : {}),
        system: 'Você é um EXTRATOR de dados de edital de leilão de imóvel. Leia com máxima atenção, INCLUSIVE páginas escaneadas/em imagem. Retorne SOMENTE JSON.',
        messages: [{ role: 'user', content: [
          bloco,
          { type: 'text', text: instrucaoLote + 'Extraia do edital, SOBRE O IMÓVEL DESTE LOTE:\n'
            + '• "descricaoImovel": a descrição do bem como o edital a redige (texto corrido, até 600 caracteres). É o campo mais importante.\n'
            + '• "tipoImovel": um de casa, apartamento, terreno, comercial, rural, galpao, outro.\n'
            + '• "areaConstruidaM2": área construída/edificada/privativa, em m². NÃO é a do terreno.\n'
            + '• "areaTerrenoM2": área do terreno/lote, em m².\n'
            + '• "enderecoCompleto": logradouro, número, bairro, cidade/UF, se constarem.\n'
            // A PRAÇA É UM INTERVALO (28/08). O prompt pedia uma "data" por praça e não dizia
            // QUAL — e o edital publica duas ("terá início no dia 20/08 e se encerrará no dia
            // 10/09"). Um modelo melhor não resolvia isso: não havia onde escrever a resposta,
            // e a data que ele devolvia era a que qualquer leitor chamaria de "a data do 2º
            // leilão" — o início, justamente a que não responde "ainda dá para dar lance?".
            + '• "pracas": lista das praças/leilões, cada uma {"ordem":1,"inicio":"AAAA-MM-DD","fim":"AAAA-MM-DD","hora":"HH:MM","valor":0}.\n'
            + '  - "inicio": quando a praça ABRE para lances. "fim": quando ela SE ENCERRA (a data-limite para dar lance).\n'
            + '  - O edital costuma dizer as duas na mesma frase ("terá início no dia X e se encerrará no dia Y"). Nesse caso preencha as duas.\n'
            + '  - Se o edital der uma data só para a praça, ponha em "inicio" e deixe "fim" vazio. NÃO deduza o encerramento.\n'
            + '  - "valor": o lance mínimo da praça. Se o edital der uma REGRA em vez de um número ("no mínimo 60% do valor da avaliação"), calcule sobre a avaliação DESTE lote.\n'
            + '  - Se houver 2ª praça, INCLUA as duas.\n'
            // FORMA DE PAGAMENTO NUNCA ERA PEDIDA AQUI (17/09) — o prompt só pedia descrição/
            // área/praças, então todo edital ESCANEADO (a maioria) publicava relatório com
            // pagamento sempre vazio, mesmo quando o documento tratava do assunto com clareza.
            // Achado real: lote ZUK Z37342 ("é permitido o parcelamento..."), a leitura por
            // visão confirmou identidade/praças e devolveu pagamento em branco porque NINGUÉM
            // perguntou. Pede os mesmos sinais que a extração de TEXTO já usa (ver
            // extrairPagamentoTexto em _doc-extracao.js), para o resto do pipeline (auditoria,
            // autocorreção de forma_pagamento) tratar os dois caminhos do mesmo jeito.
            + '• "condicoesPagamento": frase(s) do edital sobre forma de pagamento/parcelamento/sinal/comissão (texto corrido, até 400 caracteres, cite como o edital escreve). "" se o edital não tratar disso.\n'
            + '• "parcelamentoPermitido": true se o edital permite parcelar o valor do arremate (mesmo sem dizer quantas vezes), false se disser explicitamente que o pagamento é só à vista, null se o edital não afirmar nada sobre isso.\n'
            + '• "parcelas": número de parcelas, SÓ se o edital declarar um número explícito (ex.: "em até 60 parcelas" → 60). 0 se não constar.\n'
            + '• "sinalPct": percentual de sinal/entrada exigido no ato, se declarado. 0 se não constar.\n'
            + '• "financiavel": true se o edital permitir financiamento bancário/habitacional/FGTS, false/null caso contrário.\n'
            + 'NÃO invente: campo que o edital não afirma vai "" (texto), 0 (número), null ou [] (lista). Use ponto decimal.\n'
            + 'Retorne SOMENTE: {"descricaoImovel":"","tipoImovel":"","areaConstruidaM2":0,"areaTerrenoM2":0,"enderecoCompleto":"","pracas":[],"condicoesPagamento":"","parcelamentoPermitido":null,"parcelas":0,"sinalPct":0,"financiavel":null}' },
        ] }],
      }),
    }, { retries: 1, timeoutMs: Math.max(15000, Math.min(60000, fim - Date.now())), noFallback: true });
    let resp = await pedir(true);
    if (resp.status === 400 && fim - Date.now() > 15000) { diag('formato recusado pela API; repetindo sem ele'); resp = await pedir(false); }
    if (!resp.ok) { diag('IA respondeu erro', { http: resp.status }); return null; } // `.ok` ANTES do corpo
    const data = await resp.json().catch(() => null);
    const texto = (data?.content || []).map((b) => b?.text || '').join('').trim();
    const bruto = texto.match(/\{[\s\S]*\}/);
    if (!bruto) { diag('resposta sem JSON', { amostra: texto.slice(0, 80) }); return null; }
    const j = JSON.parse(bruto[0]);
    const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 && n <= 1000000 ? n : null; };
    // `data` aceita o nome antigo por compatibilidade com resposta que ainda venha no formato
    // anterior; `inicio` é o campo pedido hoje. `fim` só é aceito se for DEPOIS do início —
    // encerramento anterior à abertura é leitura errada, e gravá-lo daria o lote por vencido.
    const pracas = Array.isArray(j.pracas) ? j.pracas
      .map((p) => {
        const inicio = String(p?.inicio || p?.data || '').slice(0, 10) || null;
        const bruto = String(p?.fim || '').slice(0, 10) || null;
        return {
          ordem: Number(p?.ordem) || null,
          data: inicio,
          fim: (bruto && inicio && bruto > inicio) ? bruto : null,
          hora: String(p?.hora || '').slice(0, 5) || null,
          valor: num(p?.valor),
        };
      })
      .filter((p) => p.data || p.valor) : [];
    const out = {
      descricaoImovel: String(j.descricaoImovel || '').slice(0, 600) || null,
      tipoImovel: String(j.tipoImovel || '').toLowerCase().slice(0, 20) || null,
      areaConstruidaM2: num(j.areaConstruidaM2),
      areaTerrenoM2: num(j.areaTerrenoM2),
      enderecoCompleto: String(j.enderecoCompleto || '').slice(0, 240) || null,
      pracas,
      condicoesPagamento: String(j.condicoesPagamento || '').slice(0, 400) || null,
      parcelamentoPermitido: j.parcelamentoPermitido === true ? true : (j.parcelamentoPermitido === false ? false : null),
      parcelas: (() => { const n = Number(j.parcelas); return n >= 2 && n <= 420 ? n : null; })(),
      sinalPct: (() => { const n = Number(j.sinalPct); return n > 0 && n <= 100 ? n : null; })(),
      financiavel: j.financiavel === true ? true : null,
    };
    // VAZIO NÃO É LEITURA. Se nada de substantivo veio, isto é uma falha — não um edital sem
    // conteúdo. Registrar `null` aqui evita gravar um "li e não achei nada" que o chamador
    // trataria como fato.
    if (!out.descricaoImovel && !out.areaConstruidaM2 && !out.areaTerrenoM2 && !pracas.length) {
      diag('IA não achou nada de substantivo'); return null;
    }
    diag('ok', { area: out.areaConstruidaM2, tipo: out.tipoImovel, pracas: pracas.length });
    return { ...out, fonteUrl: url, via: 'visao' };
  } catch (e) { diag('erro na IA', { erro: String(e?.message || e).slice(0, 120) }); return null; }
}

export async function extratoEdital(imovelId, { deadline } = {}) {
  if (!SUPABASE_URL || !SERVICE_KEY) return null;
  const fim = Number(deadline) || (Date.now() + 45000);
  let im = null;
  try {
    const r = await fetch(
      `${SUPABASE_URL}/rest/v1/imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=link_edital,link_regras_venda,url_lote,anexos,valor_minimo,valor_avaliacao&limit=1`,
      { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } },
    );
    [im] = await r.json();
  } catch { return null; }
  if (!im) return null;
  const anexos = Array.isArray(im.anexos) ? im.anexos : [];
  // "PDF" aqui quer dizer ARQUIVO de documento: Word entra desde 05/10 (pendência 49) — antes o
  // .doc do Leilão Brasil não virava candidato e ia para `pdfsNaPagina` como se fosse página HTML.
  const ehPdfUrl = (u) => /\.(pdf|docx?|odt|rtf)(\?|#|$)/i.test(u || '');
  // Candidatos do mais provável ao menos: edital-PDF dos anexos → link_edital-arquivo →
  // regras-PDF → edital sem extensão. Página SPA do lote fica de fora (valor não está
  // no HTML cru — comprovado no garantirValores).
  // EDITAL QUE JÁ GUARDAMOS VEM PRIMEIRO (30/11, assessoria Tamboré 2). `imovel_anexos` tipo edital com arquivo no
  // nosso storage é o documento que a equipe (ou o arquivamento) já conferiu — e era IGNORADO aqui: o leitor só olhava
  // os links do leiloeiro, varreu a página do lote e aceitou as "Condições Gerais" como edital (o rótulo "Edital do
  // Leilão" ficava fora do <a>). Resultado: financiamento do banco (30% de sinal, até 240x) fora do relatório.
  let guardados = [];
  try {
    const rg = await fetch(`${SUPABASE_URL}/rest/v1/imovel_anexos?imovel_id=eq.${encodeURIComponent(imovelId)}&tipo=eq.edital&storage_path=not.is.null&select=storage_path&order=criado_em.desc&limit=2`,
      { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
    if (!rg.ok) throw new Error(`HTTP ${rg.status}`);
    for (const a of await rg.json()) { const u = await assinarDocumento(a.storage_path, 900); if (u) guardados.push(u); }
  } catch (e) { console.warn('[edital-extrato] edital guardado não lido:', e?.message || e); guardados = []; }
  const cands = [...new Set([
    ...guardados,
    ...anexos.filter(a => a?.tipo === 'edital' && ehPdfUrl(a.url)).map(a => a.url),
    ehPdfUrl(im.link_edital) ? im.link_edital : null,
    ...anexos.filter(a => a?.tipo === 'regras' && ehPdfUrl(a.url)).map(a => a.url),
    ...anexos.filter(a => a?.tipo === 'edital' && !ehPdfUrl(a.url)).map(a => a.url),
  ].filter(u => u && /^https?:\/\//i.test(u)))].slice(0, 3 + guardados.length);
  // EDITAL ATRÁS DA PÁGINA DO LOTE (15/08). Quando nenhum candidato é PDF, o `link_edital`
  // é a página do lote — e o edital costuma estar LINKADO nela. 5.601 lotes ativos estão
  // nessa situação. Só entra quando não há PDF direto: a página custa um download a mais e
  // não deve competir com o documento que já temos em mãos.
  if (!guardados.length && !cands.some(ehPdfUrl)) {
    const paginas = [im.link_edital, ...anexos.filter(a => a?.tipo === 'edital').map(a => a.url)]
      .filter(u => u && /^https?:\/\//i.test(u) && !ehPdfUrl(u));
    for (const pag of paginas.slice(0, 2)) {
      if (Date.now() > fim) break;
      const achados = await pdfsNaPagina(pag, fim);
      if (achados.length) {
        console.log('[edital-html]', JSON.stringify({ imovel: String(imovelId), pagina: pag.slice(0, 110), pdfs: achados.length }));
        for (const u of achados) if (!cands.includes(u)) cands.push(u);
        break;
      }
    }
  }
  // TODOS OS ANEXOS E TODOS OS DOCUMENTOS DA PÁGINA (24/11 — ver `todosOsAnexos`). Só quando os
  // candidatos rotulados se esgotam sem edital: o caso comum continua custando o mesmo. Cada um destes é
  // aceito só se o CONTEÚDO for de edital, e nunca vai para a visão (seria pagar para ler outro documento).
  const genericos = new Set();
  let expandido = false;
  const expandir = async () => {
    const add = (u) => { if (u && !cands.includes(u) && cands.length < LIMITE_CANDIDATOS) { cands.push(u); genericos.add(u); } };
    todosOsAnexos(anexos, { exceto: cands }).forEach(add);
    const paginas = [...new Set([im.link_edital, im.url_lote].filter(u => u && /^https?:\/\//i.test(u) && !ehPdfUrl(u)))];
    for (const pag of paginas.slice(0, 2)) {
      if (fim - Date.now() < 8000 || cands.length >= LIMITE_CANDIDATOS) break;
      const achados = await pdfsNaPagina(pag, fim, 'edital', { todos: true });
      achados.forEach(add);
      if (achados.length) break;
    }
    console.log('[edital-todos-anexos]', JSON.stringify({ imovel: String(imovelId), candidatos: cands.length, conferindo: genericos.size }));
  };
  for (let i = 0; ; i++) {
    if (i >= cands.length) {
      if (expandido || Date.now() > fim) break;
      expandido = true;
      await expandir();
      if (i >= cands.length) break;
    }
    const url = cands[i];
    if (Date.now() > fim) break;
    // CACHE-FIRST por URL canônica (querystring de signed URL fora): outro relatório
    // — ou a regeneração deste — já leu este edital → pula download+parse inteiros.
    // Só os FATOS do documento vêm do cache; `pertenceAoLote` é POR LOTE (o mesmo
    // edital cobre vários) e é sempre recalculado abaixo contra os valores DESTE lote.
    let cond = null, datas = null, pagamento = null, custos = null, identidade = null, processo = null, deCache = false, pracasVisao = null, tecnico = null;
    const hit = await cacheLer(chaveUrl(url));
    // Cache anterior a 15/10 com DÉBITO e sem a cláusula de quem paga (`responsabilidadeDebitos`): relê o edital
    // uma vez — senão o cartão seguiria pedindo ao cliente para ler o edital que o sistema já tinha lido.
    const cHit = hit?.campos?.custos;
    const custoSemResp = cHit && (cHit.iptuDebito != null || cHit.condominioDebito != null) && !('responsabilidadeDebitos' in cHit);
    if (hit?.campos?.condicoes && !custoSemResp) {
      cond = hit.campos.condicoes; datas = hit.campos.datas || null;
      pagamento = hit.campos.pagamento || null; deCache = true;
      // PAGAMENTO DE CACHE ANTERIOR AO CONSERTO DO EXTRATOR (15/11, arena — classe Brooklin): até f6abb16 o regex lia
      // "Não é permitida a utilização do FGTS" como fgts:true, não reconhecia "valor total da arrematação" como à vista
      // e não lia "sinal a partir de"/"de 24 a 240 parcelas". O cache guarda CAMPOS, não texto: o `pagamento` velho é
      // descartado e relido do texto (download direto + regex, custo zero). PDF sem camada de texto NÃO chama a visão só
      // para isso — o pagamento fica nulo (= não verificado), nunca o valor velho.
      const pagamentoVelho = pagamento && (!hit.atualizado_em || Date.parse(hit.atualizado_em) < Date.parse(CORTE_EXTRATOR_PAGAMENTO));
      if (pagamentoVelho) {
        pagamento = null;
        const txtP = await lerTexto(url, fim).catch((e) => { console.error('[edital-pagamento] releitura falhou:', e?.message || e); return ''; });
        if (txtP) {
          const bloco = isolarBlocoDoLote(txtP, { valorMinimo: im.valor_minimo, valorAvaliacao: im.valor_avaliacao });
          const marca = bloco ? txtP.search(/\bLotes?\s*(?:n[ºo°.]?)?\s*:?\s*\d+\b/i) : -1;
          pagamento = extrairPagamentoTexto(bloco ? (marca > 0 ? `${bloco} ${txtP.slice(0, marca)}` : bloco) : txtP);
          // Regrava o cache por URL com o pagamento novo (carimbo novo) — só edital de lote único, como a gravação
          // original (multi-lote cacheia pelo conteúdo do bloco, que aqui não se refaz).
          // Confiança 90: precisa VENCER o pagamento velho (visão = 80, regex = 60) no merge por campo do cacheGravar —
          // senão o carimbo renovava e o valor velho ficava, agora com cara de recente.
          if (!bloco && pagamento) await cacheGravar(chaveUrl(url), { url, imovelId: String(imovelId), tipoDoc: 'edital', campos: { pagamento }, via: 'regex_releitura_15nov', confianca: 90 });
        }
        console.log('[edital-pagamento]', JSON.stringify({ imovel: String(imovelId), releitura: txtP ? 'texto' : 'sem_texto_nao_verificado' }));
      }
      // Identidade de cache gravado ANTES de 05/10 13h UTC fica de fora: o detector de edital de
      // vários bens não reconhecia TRT ("1: processo") nem lista por matrícula, e o cache por URL
      // republicava a identidade de outro lote a cada geração (#50).
      const cacheConfiavel = !hit.atualizado_em || Date.parse(hit.atualizado_em) >= Date.parse('2026-10-05T13:00:00Z');
      custos = hit.campos.custos || null; identidade = cacheConfiavel ? (hit.campos.identidade || null) : null;
      processo = hit.campos.processo || null;
      tecnico = cacheConfiavel ? (hit.campos.tecnico || null) : null;
    } else {
      const txt = await lerTexto(url, fim);
      // Genérico só vale se o texto for de edital; rotulado como edital mas com texto de MATRÍCULA também sai.
      { const tipoTxt = tipoDocPorTexto(txt); if (genericos.has(url) ? tipoTxt !== 'edital' : tipoTxt === 'matricula') continue; }
      // PDF ESCANEADO NÃO É EDITAL AUSENTE (17/08). Sem texto embutido, `lerTexto` volta vazio
      // e este laço fazia `continue` — descartando o documento sem registrar nada. Era a razão
      // de `doc_extracoes` não ter UMA linha de edital em toda a história, enquanto a matrícula
      // tinha 18 pela via de visão. Agora o edital ganha a mesma segunda chance.
      if (!txt) {
        const vis = await editalPorVisao(url, imovelId, fim, { valorAvaliacao: im.valor_avaliacao, valorMinimo: im.valor_minimo });
        if (!vis) continue;
        identidade = {
          ...(vis.enderecoCompleto ? { endereco: vis.enderecoCompleto } : {}),
          ...(vis.descricaoImovel ? { descricao: vis.descricaoImovel } : {}),
          ...(vis.tipoImovel ? { tipo: vis.tipoImovel } : {}),
          ...(vis.areaConstruidaM2 ? { areaConstruidaM2: vis.areaConstruidaM2 } : {}),
          ...(vis.areaTerrenoM2 ? { areaTerrenoM2: vis.areaTerrenoM2 } : {}),
        };
        if (vis.pracas?.length) {
          const comData = vis.pracas.filter((p) => p.data).sort((a, b) => String(a.data).localeCompare(String(b.data)));
          if (comData.length) datas = { inicio: comData[0].data, fim: comData[comData.length - 1].data, pracas: vis.pracas };
          else datas = { pracas: vis.pracas };
        }
        // AS PRAÇAS DA VISÃO PRECISAM CHEGAR NO FORMATO QUE O CHAMADOR LÊ. `extrairCondicoes`
        // devolve {n, valor, data}; a visão devolve {ordem, data, hora, valor}. Sem esta
        // normalização o dado era extraído, gravado no cache e DESCARTADO na hora de usar —
        // e `gerar-analise.js:2238` fazia `.find()` sobre `undefined`, derrubando o relatório
        // inteiro (erro real em 17/08: "Cannot read properties of undefined (reading 'find')"
        // no lote de Copacabana, cujo edital escaneado tinha 2ª praça em 18/08 por R$ 505.173,65).
        // `fim` entra aqui junto (28/08): o caminho de VISÃO lê o mesmo edital escaneado e
        // passou a devolver o encerramento. Esquecer de normalizá-lo faria o lote com edital
        // em imagem continuar sem prazo real — o defeito consertado só no caminho de texto.
        pracasVisao = (vis.pracas || [])
          .map((p) => ({ n: Number(p.ordem) || null, valor: Number(p.valor) || 0, data: p.data || null, fim: p.fim || null }))
          .filter((p) => p.n && (p.valor > 0 || p.data));
        // REDE DE SEGURANÇA CONTRA LOTE ERRADO NA VISÃO (12/09, mesmo achado do galpão de
        // Feira de Santana): a instrução acima pede pro modelo procurar o lote certo, mas um
        // modelo pode ignorar a instrução — e diferente do caminho de texto, `cond` fica NULL
        // aqui, então o `pertence` computado mais abaixo (que só olha `cond?.pracas`) NUNCA
        // barrava uma identidade de outro lote vinda da visão. Confere aqui, na hora: se a
        // visão devolveu alguma praça com valor, ele PRECISA bater com este lote (mesma banda
        // 0,3x-3,4x do lance mínimo usada no caminho de texto) — senão a identidade/datas são
        // descartadas antes mesmo de chegar no `pertence` genérico.
        // PAGAMENTO PELA VISÃO (17/09) — não depende da banda de valor da praça (é cláusula
        // do edital, não dado numérico deste lote específico), então monta fora do `if
        // visPertence` abaixo. `cond` ganha SÓ `formaPagamento` — nunca `pracas`/`avaliacao`,
        // que continuam null de propósito na visão (ver comentário original abaixo).
        if (vis.condicoesPagamento) cond = { formaPagamento: vis.condicoesPagamento };
        if (vis.condicoesPagamento || vis.parcelamentoPermitido !== null || vis.parcelas || vis.sinalPct || vis.financiavel === true) {
          pagamento = {
            aVista: vis.parcelamentoPermitido === false ? true : null,
            parcelas: vis.parcelas || null,
            sinalPct: vis.sinalPct || null,
            caucaoPct: null, comissaoPct: null, prazoDias: null,
            financiavel: vis.financiavel === true ? true : null,
            fgts: null,
            parcelamentoPermitido: vis.parcelamentoPermitido === true ? true : null,
          };
        }
        const vminChk = Number(im.valor_minimo) || 0;
        const visPertence = !(vminChk > 0 && pracasVisao.some((p) => p.valor > 0))
          || pracasVisao.some((p) => p.valor > 0 && p.valor >= vminChk * 0.3 && p.valor <= vminChk * 3.4);
        if (!visPertence) {
          console.log('[edital-visao]', JSON.stringify({ imovel: String(imovelId), motivo: 'praca da visao fora da banda do lance minimo — descartada', vmin: vminChk, pracasVisao }));
          identidade = null; datas = null; pracasVisao = [];
        } else {
          const metaVis = { url, imovelId, tipoDoc: 'edital', campos: { identidade, ...(datas ? { datas } : {}), ...(pracasVisao.length ? { pracasVisao } : {}), ...(cond?.formaPagamento ? { condicoes: cond } : {}), ...(pagamento ? { pagamento } : {}) }, via: 'visao', confianca: 80 };
          await cacheGravar(chaveUrl(url), metaVis);
        }
        // `cond`/`pagamento` continuam null quando o edital não trata de forma de pagamento —
        // fabricá-los para "completar o registro" seria exatamente o defeito que este arquivo
        // combate. `cond.pracas`/`cond.avaliacao` seguem SEMPRE ausentes na visão: essas duas
        // dependem da leitura de TEXTO (extrairCondicoes) para a banda de valor abaixo não
        // confundir lote (ver comentário da rede de segurança logo acima).
      } else {
      // Isola o bloco DESTE lote quando o PDF reúne vários (ver isolarBlocoDoLote acima).
      // `null` = documento de lote único (ou nenhum bloco bateu com os valores conhecidos) —
      // usa o texto inteiro, exatamente como sempre foi.
      const blocoLote = isolarBlocoDoLote(txt, { valorMinimo: im.valor_minimo, valorAvaliacao: im.valor_avaliacao });
      const txtLote = blocoLote || txt;
      cond = extrairCondicoes(txtLote);
      // BLOCO DO LOTE SEM CLÁUSULA (30/11, edital Banco Inter/Franco, 4 lotes num PDF): o anexo do lote traz endereço,
      // matrícula e valor; forma de pagamento e sessão são GERAIS, no corpo. `cond` nulo no bloco descartava o edital
      // INTEIRO — e o leitor caía nas "Condições Gerais" do site (sem o financiamento 30% + 240x). As condições gerais
      // valem; praças e avaliação do corpo NÃO (seriam de outro lote).
      if (!cond && blocoLote) {
        const geral = extrairCondicoes(txt);
        if (geral?.formaPagamento) cond = { ...geral, pracas: [], avaliacao: 0 };
      }
      if (!cond) continue;
      // Datas do ATO (início/encerramento) direto do texto — só têm valor quando as
      // praças não trouxeram data; vão à parte, sem interferir no que já existia.
      try { const d = extrairDatasLeilao(txtLote, { estrito: true }); if (d.inicio || d.fim) datas = d; } catch { /* best-effort */ }
      // PAGAMENTO/CUSTOS/COMISSÃO EM EDITAL MULTI-LOTE (17/09) — a cláusula de forma de
      // pagamento costuma ser GERAL, escrita UMA VEZ antes da lista de lotes ("Das condições
      // de pagamento: ..."), e `isolarBlocoDoLote` corta exatamente a partir do "Lote N"
      // deste imóvel — o preâmbulo fica de fora. Achado real: lote ZUK Z37342 ("Apartamentos
      // e Flats em leilão"), identidade/praças isoladas corretamente (são por lote), mas
      // pagamento/custos saíam sempre null porque a cláusula mora antes do 1º "Lote N". O
      // preâmbulo é seguro de somar — não carrega dado NUMÉRICO de outro lote específico, só
      // cláusula contratual comum a todos. Ordem txtLote+preâmbulo (não o contrário): se ESTE
      // lote tiver uma condição própria que diverge da geral, ela casa primeiro no regex.
      let txtPagamento = txtLote;
      if (blocoLote) {
        const primeiraMarca = txt.search(/\bLotes?\s*(?:n[ºo°.]?)?\s*:?\s*\d+\b/i);
        if (primeiraMarca > 0) txtPagamento = `${txtLote} ${txt.slice(0, primeiraMarca)}`;
      }
      if (!cond.formaPagamento && txtPagamento !== txtLote) {
        try { cond.formaPagamento = extrairCondicoes(txtPagamento)?.formaPagamento || ''; } catch { /* mantém vazio */ }
      }
      // Pagamento ESTRUTURADO (fluxo de caixa) e metragem que o EDITAL às vezes traz —
      // grátis, no mesmo texto já baixado. Grava no cache pelas DUAS chaves: URL
      // (lookup pré-download) e conteúdo (idempotência entre URLs do mesmo PDF).
      pagamento = extrairPagamentoTexto(txtPagamento);
      // CUSTOS declarados (taxa administrativa, IPTU, condomínio — comissão vem no
      // `pagamento`) e IDENTIDADE (condomínio/logradouro/bairro). Os custos entram na
      // PROJEÇÃO; a identidade ancora a BUSCA e a classificação de tipo/padrão. Identidade
      // fica só em `txtLote` de propósito — é dado NUMÉRICO/descritivo por lote, o preâmbulo
      // nunca a contém, e ampliar aqui reabriria o risco que `isolarBlocoDoLote` existe para
      // fechar (identidade de outro lote vizinho).
      // Sem o bloco deste lote isolado num edital de VÁRIOS lotes, identidade e matrícula seriam de
      // outro lote (ver ehDocMultiLote). Condições/pagamento seguem: valem para o edital todo.
      const blocoConfiavel = !!blocoLote || !ehDocMultiLote(txt);
      // 28/11: IPTU/condomínio são POR LOTE — sem o bloco confiável, só os custos gerais (ver custosSoGerais).
      custos = blocoConfiavel ? extrairCustosTexto(txtPagamento) : custosSoGerais(extrairCustosTexto(txtPagamento));
      identidade = blocoConfiavel ? extrairIdentidadeTexto(txtLote) : null;
      // ÁREA no caminho de TEXTO (04/10, varredura): só a leitura por visão trazia
      // `areaConstruidaM2`, então edital em PDF com texto (a maioria) nunca preenchia a área que o
      // gerador agora usa quando anúncio e matrícula não têm. Régua estrita da matrícula (só área
      // privativa/útil/construída e terreno rotulados — nunca área comum ou "total" do prédio).
      if (identidade) {
        const am = extrairMatriculaTexto(txtLote);
        if (Number(am?.areaPrivativaM2) > 0) identidade.areaConstruidaM2 = Number(am.areaPrivativaM2);
        if (Number(am?.areaTerrenoM2) > 0) identidade.areaTerrenoM2 = Number(am.areaTerrenoM2);
      }
      // NÚMERO DO PROCESSO (CNJ) — grátis, no texto que já está em mãos. É a chave que abre a
      // consulta de movimentação e responde "este processo anda rápido?". Até 15/08 só a IA do
      // relatório documental o lia, e por isso 1.782 lotes judiciais tinham 3 números.
      processo = extrairNumeroProcessoTexto(txtLote);
      const mat = blocoConfiavel ? extrairMatriculaTexto(txtLote) : null;
      // Análise técnica (17/12): idade, data da avaliação e conservação são POR LOTE — mesma guarda da identidade.
      tecnico = blocoConfiavel ? extrairTecnicoTexto(txtLote, 'edital') : null;
      const campos = { condicoes: cond, datas, pagamento, custos, identidade, ...(tecnico ? { tecnico } : {}), ...(processo ? { processo } : {}), ...(mat ? { matricula: mat } : {}) };
      const meta = { url, imovelId, tipoDoc: 'edital', campos, via: 'regex', confianca: 60 };
      // MULTI-LOTE NÃO PODE CACHEAR POR URL: o mesmo PDF serve outros lotes, cada um com seu
      // próprio bloco — gravar por `chaveUrl` faria o PRÓXIMO lote a ler esta URL herdar o
      // bloco DESTE lote (a mesma poluição cruzada que este fix resolve, só que via cache em
      // vez de via extração). Cacheia só pelo CONTEÚDO DO BLOCO, que já é específico do lote —
      // a próxima geração/regeneração DESTE mesmo lote ainda reaproveita, sem custo.
      if (!blocoLote) await cacheGravar(chaveUrl(url), meta);
      await cacheGravar(chaveConteudo(txtLote), meta);
      }
    }
    const vmin = Number(im.valor_minimo) || 0;
    const aval = Number(im.valor_avaliacao) || 0;
    let pertence = true;
    // `cond` é NULL no caminho de visão (o edital escaneado deu identidade/praças, mas as
    // condições de arremate não foram lidas). Sem esta guarda, `cond.pracas` estouraria — e o
    // catch do chamador transformaria a leitura bem-sucedida em "sem edital", reintroduzindo
    // pela porta dos fundos o silêncio que esta mudança veio eliminar.
    if (vmin > 0 && cond?.pracas?.some(p => p.valor > 0)) {
      // Alguma praça do documento plausível vs o lance do lote (1ª praça ≈ avaliação
      // pode chegar a ~3,4x o lance da 2ª; abaixo de 0,3x ou acima disso = outro lote).
      pertence = cond.pracas.some(p => p.valor > 0 && p.valor >= vmin * 0.3 && p.valor <= vmin * 3.4);
    }
    if (pertence && aval > 0 && cond?.avaliacao > 0) {
      const razao = cond.avaliacao / aval;
      if (razao < 0.5 || razao > 2) pertence = false;
    }
    // Ficha do imóvel: só publica o que PERTENCE ao lote (edital de outro lote anexado por
    // engano vira anomalia no chamador e não pode virar "informação confirmada" na tela).
    if (pertence) {
      await publicarDocFatos(imovelId, { identidade, custos, pagamento, ...(tecnico ? { tecnico: { edital: tecnico } } : {}), fonteEdital: url });
      // Só grava o processo do edital que PERTENCE a este lote. Edital de outro lote anexado
      // por engano gravaria o processo errado — e processo errado no monitor não erra alto:
      // devolve a movimentação de um feito alheio com toda a cara de certa.
      if (processo?.numeroProcesso) await gravarProcessoDoLote(imovelId, processo.numeroProcesso);
    }
    // `pracas` SEMPRE array: o chamador itera sem guarda, e no caminho de visão `cond` é null
    // de propósito. Vem depois do spread para não ser sobrescrito por um `cond` sem praças.
    return { ...(cond || {}), pracas: (cond?.pracas?.length ? cond.pracas : (pracasVisao || [])),
             pagamento, custos, identidade, datas, processo, fonteUrl: url,
             pertenceAoLote: pertence, deCache, condicoesLidas: !!cond };
  }
  return null;
}

/**
 * METRAGEM/Nº DA MATRÍCULA para o mercadológico — determinística e com cache, SEM
 * depender do laudo documental (que continua sendo quem lê matrícula escaneada por
 * visão). Casos documentados de divergência de metragem anúncio×matrícula pedem a
 * área REAL antes do R$/m². Candidatos: anexos tipo matrícula → link_matricula →
 * anexo do acervo (imovel_anexos). Best-effort: null nunca degrada o relatório.
 */
/**
 * ÚLTIMO DEGRAU DA CASCATA: metragem da matrícula por VISÃO (15/08).
 *
 * POR QUE EXISTE. O regex só enxerga PDF com camada de texto — matrícula escaneada, que é a
 * maioria, sai vazia e o mercadológico seguia com a área do ANÚNCIO, que costuma ser a do
 * terreno. Medido no acervo em 15/08: **28.355 lotes ativos com matrícula disponível e 5 com
 * a área lida**, e ZERO relatório com `metodologia.area.fonte = 'matricula'`. O caminho
 * "confirmar a metragem antes de pesquisar" existia desde 06/08 e nunca chegou a rodar.
 *
 * O caso que trouxe isto à tona (Morada dos Pinheiros): lote de 396 m² anunciado, casa de
 * 236 m² na matrícula. Sem leitura, o relatório usou 396, viu que os comparáveis não fechavam
 * e IMPRIMIU "cerca de 129 m² privativos" — que é `avaliação ÷ R$/m²`, uma conta, não uma
 * medida. Área derivada exibida em m² é lida como leitura de documento: é a forma clássica
 * deste projeto, resposta calculada entregue como informação.
 *
 * CUSTO × BENEFÍCIO. Uma chamada curta (só as três áreas + o número), `max_tokens: 300`, e
 * o resultado é gravado em `doc_extracoes` chaveado por IMÓVEL — paga-se UMA vez por lote e
 * o mercadológico, o documental e o laudo herdam. Confiança 85: acima do regex (60), abaixo
 * da visão completa do documental (90), que lê o conjunto dos documentos e continua mandando.
 * Só roda quando o grátis falhou E existe documento, respeitando a cascata do arquivo.
 */
const FORMATO_MATRICULA = {
  type: 'json_schema',
  schema: {
    type: 'object', additionalProperties: false,
    properties: {
      areaPrivativaM2: { type: 'number' }, areaTerrenoM2: { type: 'number' }, areaTotalM2: { type: 'number' },
      numeroMatricula: { type: 'string' }, anoConstrucao: { type: 'integer' }, anoAverbacao: { type: 'integer' },
    },
    required: ['areaPrivativaM2', 'areaTerrenoM2', 'areaTotalM2', 'numeroMatricula', 'anoConstrucao', 'anoAverbacao'],
  },
};
async function matriculaPorVisao(url, imovelId, fim) {
  const diag = (motivo, extra = {}) => console.log('[matricula-visao]', JSON.stringify({ imovel: String(imovelId), motivo, ...extra }));
  // Toda desistência é REGISTRADA. A versão de 15/08 (manhã) saía calada em três pontos
  // distintos, e o efeito foi uma correção que não corrigia nada sem deixar rastro: o
  // relatório saiu com a área do anúncio e o log não tinha uma linha sobre o assunto.
  // `CLAUDE_KEY` é o nome usado no projeto inteiro (gerar-analise, gerar-documental). A
  // primeira versão desta função leu `CLAUDE_API_KEY`, que não existe em lugar nenhum: a
  // guarda batia SEMPRE, a função devolvia `null` na primeira linha e a leitura por visão
  // nunca rodou uma única vez em produção — com a aparência de "o documento não tem a área".
  // Um erro de nome de variável produzindo exatamente o defeito que a função vinha corrigir.
  if (!process.env.CLAUDE_KEY) { diag('sem CLAUDE_KEY'); return null; }
  if (!hostExternoSeguro(url)) { diag('host bloqueado', { url }); return null; }
  const sobra = fim - Date.now();
  if (sobra < 12000) { diag('sem tempo hábil', { sobraMs: sobra }); return null; }
  let bloco = null;
  try {
    const r = await fetchExternoSeguro(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' },
      signal: AbortSignal.timeout(Math.min(15000, fim - Date.now() - 4000)),
    });
    if (!r.ok) { diag('download falhou', { http: r.status }); return null; }
    const buf = Buffer.from(await r.arrayBuffer());
    // Classificação pelo CONTEÚDO: serve PDF (inclusive escaneado) e matrícula fotografada
    // /digitalizada como JPEG ou PNG — a IA lê os dois. HTML de bloqueio e formato que não
    // dá para ler voltam `desconhecido` e param aqui, em vez de virar prompt sobre nada.
    const doc = classificarDocumento(buf, { url, contentType: r.headers.get('content-type') || '' });
    bloco = blocoParaIA(doc, 'matricula');
    if (!bloco) { diag('formato não legível', { kind: doc.kind, detalhe: doc.motivo || null }); return null; }
  } catch (e) { diag('erro no download', { erro: String(e?.message || e).slice(0, 120) }); return null; }
  try {
    // RESPOSTA PRESA AO FORMATO (23/12, Rio Claro/SP): "retorne SOMENTE JSON" é pedido, não garantia. A IA leu a
    // matrícula e respondeu em prosa; a leitura inteira foi jogada fora ("resposta sem JSON").
    const pedir = (comFormato) => anthropicFetch({
      method: 'POST',
      headers: { 'x-api-key': process.env.CLAUDE_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6', max_tokens: 400,
        ...(comFormato ? { output_config: { format: FORMATO_MATRICULA } } : {}),
        system: 'Você é um EXTRATOR de metragem de matrícula de imóvel. Leia com máxima atenção, INCLUSIVE páginas escaneadas/em imagem. Retorne SOMENTE JSON.',
        messages: [{ role: 'user', content: [
          bloco,
          { type: 'text', text: 'Extraia as metragens da DESCRIÇÃO DO IMÓVEL nesta matrícula.\n'
            + '• "areaPrivativaM2": área PRIVATIVA (apartamento/sala) ou CONSTRUÍDA/EDIFICADA (casa) — a área da EDIFICAÇÃO. NÃO é a do terreno/lote, NÃO é a área comum, NÃO é a fração ideal. Se a matrícula DECOMPÕE a área ("776,43 m² de área construída, sendo 710,43 m² para a residência e 66,00 m² para a piscina"), use SÓ a da edificação (710,43): piscina, quadra, deck e telheiro não são área construída para avaliação.\n'
            + '• "areaTerrenoM2": área do TERRENO/lote. Se a matrícula não der a área, mas der as medidas de um lote RETANGULAR (frente igual aos fundos e lados iguais: "12,00 metros de frente, igual medida nos fundos, 15,00 de cada lado"), devolva frente × lado (180). Lote irregular sem área declarada: 0.\n'
            + '• "areaTotalM2": área TOTAL (privativa + comum), só se a matrícula disser "área total".\n'
            + '• "numeroMatricula": o número da matrícula.\n'
            + '• "anoConstrucao": ano em que a construção foi CONCLUÍDA, só se a matrícula afirmar o ano (ex.: "construído em 1998").\n'
            + '• "anoAverbacao": ano do ato que averbou a CONSTRUÇÃO/edificação/habite-se deste imóvel ou do prédio dele (inclusive quando a matrícula cita a averbação feita em outra matrícula). É a data do ATO, não a da abertura da matrícula nem a de venda, hipoteca ou penhora. Havendo várias, a mais antiga.\n'
            + 'Leia TODAS as averbações: casa averbada depois da descrição do lote ("construção da casa, com área construída de 27,15 m²") vale como área da edificação; construção com DEMOLIÇÃO averbada não vale.\n'
            + 'Se o imóvel for terreno sem construção, areaPrivativaM2 = 0. Use ponto decimal. NÃO invente: campo que a matrícula não afirma vai 0 (ou "" no número).\n'
            + 'Retorne SOMENTE: {"areaPrivativaM2":0,"areaTerrenoM2":0,"areaTotalM2":0,"numeroMatricula":"","anoConstrucao":0,"anoAverbacao":0}' },
        ] }],
      }),
    }, { retries: 1, timeoutMs: Math.max(15000, Math.min(60000, fim - Date.now())), noFallback: true });
    let resp = await pedir(true);
    // Formato recusado (400) não pode custar a leitura: repete como era antes, só com o pedido no texto.
    if (resp.status === 400 && fim - Date.now() > 12000) { diag('formato recusado pela API; repetindo sem ele'); resp = await pedir(false); }
    if (!resp.ok) { diag('IA respondeu erro', { http: resp.status }); return null; } // `.ok` ANTES do corpo
    const data = await resp.json().catch(() => null);
    const texto = (data?.content || []).map((b) => b?.text || '').join('').trim();
    const bruto = texto.match(/\{[\s\S]*\}/);
    if (!bruto) { diag('resposta sem JSON', { amostra: texto.slice(0, 80) }); return null; }
    const j = JSON.parse(bruto[0]);
    const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 5 && n <= 1000000 ? n : null; };
    const mat = {
      areaPrivativaM2: num(j.areaPrivativaM2),
      areaTerrenoM2: num(j.areaTerrenoM2),
      areaTotalM2: num(j.areaTotalM2),
      numeroMatricula: String(j.numeroMatricula || '').replace(/\D/g, '').slice(0, 40) || null,
    };
    // Análise técnica (17/12): a mesma leitura traz a construção. Ano fora da régua vira nulo, nunca palpite.
    const ano = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1850 && n <= new Date().getFullYear() ? n : null; };
    const tecVals = { anoConstrucao: ano(j.anoConstrucao), anoAverbacao: ano(j.anoAverbacao) };
    const tec = tecVals.anoConstrucao || tecVals.anoAverbacao ? Object.fromEntries(Object.entries(tecVals).filter(([, v]) => v)) : null;
    const fatoTec = tec ? { tecnico: { matricula: tec } } : {};
    if (!mat.areaPrivativaM2 && !mat.areaTerrenoM2 && !mat.areaTotalM2) { await publicarDocFatos(imovelId, fatoTec); diag('IA não achou metragem', { tecnico: tec }); return null; }
    // `tecnicoLido` marca que esta leitura JÁ pediu a construção: leitura antiga sem ela é refeita uma vez (extratoMatricula).
    const meta = { url, imovelId: String(imovelId), tipoDoc: 'matricula', campos: { matricula: mat, tecnicoLido: true, ...(tec ? { tecnico: tec } : {}) }, via: 'visao', confianca: 85 };
    await cacheGravar(chaveUrl(url), meta);
    await cacheGravar(`i:${String(imovelId)}`, meta);
    await publicarDocFatos(imovelId, { ...fatoTec, matricula: mat, fonteMatricula: url });
    diag('ok', { ...mat, tecnico: tec });
    return { ...mat, fonteUrl: url, deCache: false, via: 'visao' };
  } catch (e) { diag('erro na chamada à IA', { erro: String(e?.message || e).slice(0, 120) }); return null; }
}

// O link gravado no anexo vence (1 h quando salvo pelo documental): assina de novo pelo caminho do arquivo.
async function linkDaCopia(anexo, headers) {
  if (!anexo?.storage_path) return anexo?.url || null;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/documentos/${anexo.storage_path}`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: 1800 }), signal: AbortSignal.timeout(6000),
  }).catch((e) => { console.warn('[matricula-copia] não assinou:', e?.message || e); return null; });
  const s = r?.ok ? await r.json().catch(() => null) : null;
  return s?.signedURL ? `${SUPABASE_URL}/storage/v1${s.signedURL}` : anexo.url || null;
}
export async function extratoMatricula(imovelId, { deadline } = {}) {
  if (!SUPABASE_URL || !SERVICE_KEY) return null;
  const fim = Number(deadline) || (Date.now() + 30000);
  let im = null, nossaCopia = null;
  try {
    const hdr = { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } };
    const r = await fetch(`${SUPABASE_URL}/rest/v1/imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=link_matricula,link_edital,url_lote,anexos&limit=1`, hdr);
    [im] = await r.json();
    const ra = await fetch(`${SUPABASE_URL}/rest/v1/imovel_anexos?imovel_id=eq.${encodeURIComponent(imovelId)}&tipo=eq.matricula&select=url,storage_path&order=criado_em.desc&limit=1`, hdr);
    const [anexo] = ra.ok ? await ra.json().catch(() => []) : [];
    nossaCopia = await linkDaCopia(anexo, hdr.headers);
  } catch { return null; }
  if (!im) return null;
  // 1º: leitura por VISÃO do documental (confiança 90), publicada por imóvel. É a mais
  // precisa e já foi paga — se existe, nada é baixado nem re-lido.
  const porImovel = await cacheLer(`i:${String(imovelId)}`, { maxDias: 36500 });
  if (Number(porImovel?.campos?.matricula?.areaPrivativaM2) > 0) {
    // Leitura anterior a 17/12 não pediu a construção: refaz UMA vez (a nova grava `tecnicoLido`). Falhou → segue com o cache.
    if (!porImovel.campos.tecnicoLido && /^https?:\/\//i.test(porImovel.url || '')) {
      const nova = await matriculaPorVisao(porImovel.url, imovelId, fim);
      if (nova) return nova;
    }
    const tecCache = porImovel.campos.tecnico ? { tecnico: { matricula: porImovel.campos.tecnico } } : {};
    await publicarDocFatos(imovelId, { ...tecCache, matricula: porImovel.campos.matricula });
    return { ...porImovel.campos.matricula, fonteUrl: null, deCache: true, via: 'visao' };
  }
  const anexos = Array.isArray(im.anexos) ? im.anexos : [];
  // A NOSSA CÓPIA VEM PRIMEIRO (23/12): a Caixa responde 403 ao servidor, e a visão só tenta o 1º candidato sem texto.
  // Com o link dela na frente, a cópia guardada nunca era lida.
  const cands = [...new Set([
    nossaCopia,
    ...anexos.filter(a => a?.tipo === 'matricula').map(a => a.url),
    im.link_matricula,
  ].filter(u => u && /^https?:\/\//i.test(u) && !/matricula\.asp|detalhe-imovel\.asp/i.test(u)))].slice(0, 3);
  const paginasLote = [...new Set([im.url_lote, im.link_edital].filter(u => u && /^https?:\/\//i.test(u) && !/\.(pdf|docx?)(\?|#|$)/i.test(u)))];
  // MATRÍCULA SÓ NA PÁGINA DO LOTE (24/11): sem candidato direto, procura o link "Matrícula" na página.
  // Rotulado como matrícula pela própria página → candidato normal (pode ir à visão se for escaneado).
  if (!cands.length) {
    for (const pag of paginasLote.slice(0, 2)) {
      if (fim - Date.now() < 8000) break;
      const achados = await pdfsNaPagina(pag, fim, 'matricula');
      if (achados.length) {
        console.log('[matricula-html]', JSON.stringify({ imovel: String(imovelId), pagina: pag.slice(0, 110), links: achados.length }));
        cands.push(...achados);
        break;
      }
    }
  }
  // TODOS OS ANEXOS E DOCUMENTOS DA PÁGINA (24/11 — ver `todosOsAnexos`), quando os rotulados se esgotam sem
  // a área. Só valem se o CONTEÚDO for de matrícula — o edital cita o nº da matrícula e era guardado como se
  // fosse ela (DLD, apto 601 André Puente). Sem visão para eles: o nome não garante que seja matrícula.
  const genericos = new Set();
  let expandido = false;
  const expandir = async () => {
    const add = (u) => { if (u && !cands.includes(u) && cands.length < LIMITE_CANDIDATOS) { cands.push(u); genericos.add(u); } };
    todosOsAnexos(anexos, { exceto: cands }).forEach(add);
    for (const pag of paginasLote.slice(0, 2)) {
      if (fim - Date.now() < 8000 || cands.length >= LIMITE_CANDIDATOS) break;
      const achados = await pdfsNaPagina(pag, fim, 'matricula', { todos: true });
      achados.forEach(add);
      if (achados.length) break;
    }
    console.log('[matricula-todos-anexos]', JSON.stringify({ imovel: String(imovelId), candidatos: cands.length, conferindo: genericos.size }));
  };
  // Alvo da visão: começa no 1º candidato e é refinado pelo loop. Começar JÁ preenchido
  // cobre o caso em que o laço nem chega a rodar — o `break` por fim de orçamento logo
  // abaixo deixava `urlParaVisao` nulo e a visão simplesmente não era tentada, sem rastro.
  let urlParaVisao = cands[0] || null, regexParcial = null;
  for (let i = 0; ; i++) {
    if (i >= cands.length) {
      if (expandido || Date.now() > fim) break;
      expandido = true;
      await expandir();
      if (i >= cands.length) break;
    }
    const url = cands[i];
    if (Date.now() > fim) break;
    // O CONTEÚDO DECIDE, ANTES DO CACHE, PARA TODO CANDIDATO (24/11). Genérico só vale se o texto for de
    // matrícula. Rotulado vale, a menos que o texto seja de EDITAL: no lote BLM 2a82e635 (Floresta, POA) o scraper
    // gravou em `link_matricula` o edital — e a "área da matrícula" saía do edital. O cache por URL também pode ter
    // guardado um edital como matrícula (DLD, André Puente), por isso a checagem vem antes dele. Download é grátis.
    const txt = await lerTexto(url, fim);
    const tipoTxt = tipoDocPorTexto(txt);
    if (genericos.has(url) ? tipoTxt !== 'matricula' : tipoTxt === 'edital') {
      if (urlParaVisao === url) urlParaVisao = null;
      console.log('[matricula-conteudo]', JSON.stringify({ imovel: String(imovelId), url: url.slice(0, 110), conteudo: tipoTxt || 'indefinido', descartado: true }));
      continue;
    }
    const hit = await cacheLer(chaveUrl(url));
    // Averbação da construção (análise técnica, 17/12): sai do texto já baixado, com ou sem cache.
    const tecMat = txt ? extrairTecnicoTexto(txt, 'matricula') : null;
    const tecDoTexto = tecMat || hit?.campos?.tecnico || null;
    const fatoTec = tecDoTexto ? { tecnico: { matricula: tecDoTexto } } : {};
    if (hit?.campos?.matricula) {
      // Escaneada e lida por visão antes de 17/12: refaz uma vez para trazer a construção (ver acima).
      if (!tecDoTexto && !hit.campos.tecnicoLido && hit.extrator?.matricula?.via === 'visao') {
        const nova = await matriculaPorVisao(url, imovelId, fim);
        if (nova) return nova;
      }
      await publicarDocFatos(imovelId, { ...fatoTec, matricula: hit.campos.matricula, identidade: hit.campos.identidade || null, fonteMatricula: url });
      return { ...hit.campos.matricula, fonteUrl: url, deCache: true };
    }
    // Texto ausente OU insuficiente = página em IMAGEM. São coisas diferentes de "a
    // matrícula não diz a área", e tratá-las igual foi o que fez 28.355 documentos
    // disponíveis renderem 5 áreas lidas: o PDF escaneado devolve um punhado de
    // caracteres de cabeçalho, o regex não acha nada, e ninguém escalava para a visão.
    if (!txt || !temTextoUtil(txt)) { if (!urlParaVisao) urlParaVisao = url; continue; }
    const mat = extrairMatriculaTexto(txt);
    // PDF escaneado ou redação fora das âncoras: o regex não resolve. NÃO é "não há área" —
    // é "o barato não deu conta", e a diferença é justamente o que fazia o relatório seguir
    // com a área do anúncio. Guarda para a visão tentar depois de esgotados os candidatos.
    if (!mat || !mat.areaPrivativaM2) { if (!urlParaVisao) urlParaVisao = url; }
    if (!mat) continue;
    // A MATRÍCULA descreve o imóvel melhor que o edital (é dela que sai o nome do
    // empreendimento e o logradouro na forma registral) — lê a identidade no mesmo texto.
    const idm = extrairIdentidadeTexto(txt);
    const meta = { url, imovelId, tipoDoc: 'matricula', campos: { matricula: mat, ...(idm ? { identidade: idm } : {}) }, via: 'regex', confianca: 60 };
    await cacheGravar(chaveUrl(url), meta);
    await cacheGravar(chaveConteudo(txt), meta);
    await publicarDocFatos(imovelId, { ...fatoTec, matricula: mat, identidade: idm, fonteMatricula: url });
    // Só encerra aqui se o regex entregou o campo que o mercadológico precisa. Ter lido
    // APENAS o terreno é o pior desfecho possível para retornar satisfeito: é exatamente o
    // número que o anúncio já trazia, e devolvê-lo faz o relatório seguir com a área do
    // lote achando que confirmou a do imóvel. Sem a privativa, a visão ainda tenta.
    if (mat.areaPrivativaM2) return { ...mat, fonteUrl: url, deCache: false };
    regexParcial = { ...mat, fonteUrl: url, deCache: false };
  }
  // Esgotados os candidatos sem a área da edificação: último degrau da cascata (pago, uma
  // vez por lote, cacheado). Ver o cabeçalho de `matriculaPorVisao`.
  if (urlParaVisao) {
    const porVisao = await matriculaPorVisao(urlParaVisao, imovelId, fim);
    if (porVisao?.areaPrivativaM2) return porVisao;
    if (porVisao && !regexParcial) regexParcial = porVisao;
  } else {
    console.log('[matricula-extrato]', JSON.stringify({ imovel: String(imovelId), motivo: 'nenhum candidato de matrícula', candidatos: cands.length }));
  }
  console.log('[matricula-extrato]', JSON.stringify({
    imovel: String(imovelId), candidatos: cands.length,
    desfecho: regexParcial ? 'parcial_sem_privativa' : 'nada',
    privativa: Number(regexParcial?.areaPrivativaM2) || null,
    terreno: Number(regexParcial?.areaTerrenoM2) || null,
    sobraMs: fim - Date.now(),
  }));
  return regexParcial;
}
