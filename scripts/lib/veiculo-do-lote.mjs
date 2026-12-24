/**
 * VEÍCULO A PARTIR DO LOTE LIDO PELO MOTOR (21/10, pedido do dono: "faça todos os veículos").
 *
 * A varredura de 21/10 achou ~3.000 veículos à venda em ~25 fontes e ZERO no acervo: o motor de
 * imóveis buscava e lia cada lote e só NO FIM descartava o que não é imóvel (`naoEhImovel`). Em vez
 * de um parser por plataforma, o coletor de veículos (scraper-veiculos-motor.mjs) usa o MESMO
 * `parseDetalhe`/`montarRow` da fonte e esta função converte a linha de imóvel na de veículo.
 *
 * Regras que valem para todo coletor de veículo (as mesmas do NORDESTE/Astavero):
 *  · pátio pelo classificador ÚNICO (lib/patio-veiculo.mjs); sem ficha lida, `indefinido` com o
 *    motivo dizendo que NÃO leu (não inventa "sem sinal de pátio");
 *  · bem com o executado/devedor (`excluido`) nunca é gravado — quem chama descarta;
 *  · só veículo INTEIRO: sucata, peça, carcaça e máquina ficam de fora (decisão de 30/09).
 * Puro, sem rede: `npm run testar:veiculo-do-lote`.
 */
import { classificarPatio } from './patio-veiculo.mjs';
import { tipoVeiculo, marcaModeloAno, RE_MARCA } from './nordeste-veiculo.mjs';

// É veículo? Palavra de tipo, documento de veículo, ou "MARCA modelo" de marca conhecida no começo.
// 07/12 (Emílio Matos): o `\b` da frente nunca casa antes de letra acentuada — "Ônibus Mercedes-Benz…" no começo do
// título não era reconhecido e 9 ônibus saíam "não é veículo inteiro". Fronteira explícita que conhece À-ÿ. + kombi.
const RE_PALAVRA_VEICULO = /(?<![\wÀ-ÿ])(ve[íi]culo|autom[óo]vel|carro|motocicleta|motoneta|ciclomotor|moto|caminh[ãa]o|caminhonete|camioneta|[ôo]nibus|micro-?[ôo]nibus|utilit[áa]rio|furg[ãa]o|reboque|semi-?reboque|carreta|kombi|placa\s*:?\s*[a-z]{3}-?\d|chassi|renavam)\b/i;
// Não é veículo inteiro (fica fora mesmo com marca no título).
// "para veículo" (28/11, ANANDALEILOES "10 portas para veículo automóvel Volkswagen"): é peça, não o veículo.
const RE_NAO_VEICULO = /\b(sucata|(?:portas?|rodas?|pneus?|bancos?|motor|pe[çc]as?)\s+(?:para|de)\s+ve[íi]culos?|carreta\s+(?:agr[íi]cola|graneleira)|carca[çc]a|pe[çc]as?\s+(avulsas|usadas|diversas)|lote\s+de\s+pe[çc]as|trator|colheitadeira|empilhadeira|retroescavadeira|escavadeira|motoniveladora|p[áa]\s+carregadeira|m[áa]quina|equipamento|implemento|embarca[çc][ãa]o|barco|lancha|jet-?ski|aeronave|avi[ãa]o|helic[óo]ptero|bicicleta|patinete|gerador|compressor|buffet|self[\s-]?service)\b/i; // buffet/self service: 05/11, Destak "Carro Buffet Self Service" (equipamento de comida, não veículo)
// 28/11 (ANANDALEILOES: 27 imóveis gravados como "carro" — "Apto c/ 02 qtos", "Cobertura Duplex", "Casa de 2 pav c/
// 268m²", "Lote c/ 420m²", "FRAÇÃO IDEAL DE 50% DE LOTE", "ÁREA DE 74,5 HECTARES"): o título não tinha nenhum termo daqui
// e a palavra "veículo" do menu/ficha decidia. Termos ESPECÍFICOS — "lote" sozinho é comum em veículo ("Lote 01 - Uno").
// 24/12 (VZ Leilões): "Uma Gleba de Terras … Buritis/MG" saía carro — o "/MG" casava com a marca MG.
const RE_IMOVEL_FORTE = /\b(im[óo]vel|terreno|glebas?|apartamento|apto|matr[íi]cula\s+n|casa\s+(?:t[ée]rrea|residencial|de|com|c\/)|sobrado|cobertura\s+(?:duplex|triplex|linear|de|com|c\/)|sala\s+comercial|galp[ãa]o|fazenda|ch[áa]cara|s[íi]tio|propriedade\s+rural|[áa]rea\s+rural|hectares?|fra[çc][ãa]o\s+ideal|lote\s+(?:urbano|rural|murado)|lote\s+(?:de|com|c\/)\s*\d[\d.,]*\s*m|qtos|quartos)(?![\wÀ-ÿ])/i;

/**
 * Pré-filtro pelo SLUG da URL (21/10, Leilão Brasil/Luthero: a home lista ~290 anúncios de tudo e o
 * slug é o título — "/eventos/leilao/4399/i-lr-freelander-2-hse-i6-2007-2007/lote"). Só decide quem
 * ABRIR; quem grava continua sendo `veiculoDoLote` com a ficha lida. Na dúvida, abre.
 */
export function slugPareceVeiculo(url) {
  let t = '';
  try { t = decodeURIComponent(new URL(url).pathname); } catch { t = String(url || ''); } // padrao-ok: URL inválida = usa o texto cru
  t = t.replace(/[-_/]+/g, ' ');
  if (RE_NAO_VEICULO.test(t) || RE_IMOVEL_FORTE.test(t)) return false;
  if (RE_PALAVRA_VEICULO.test(t)) return true;
  if (/\b(?:19[5-9]|20[0-4])\d\s+(?:19[5-9]|20[0-4])\d\b/.test(t)) return true; // ano/modelo "2007-2007"
  if (/\b(?:19[5-9]|20[0-4])\d\s*$/.test(t.replace(/\s*lote\s*$/, ''))) return true; // "monza-sl-1993": ano no fim (abrir é barato)
  return t.split(/\s+/).some((w) => RE_MARCA.test(w));
}

export function ehVeiculoInteiro(titulo, descricao = '') {
  const t = String(titulo || '');
  const tudo = `${t} ${String(descricao || '').slice(0, 600)}`;
  if (RE_NAO_VEICULO.test(t) || RE_IMOVEL_FORTE.test(t)) return false;
  if (/\blinhas?\s+(?:inter|intra)?(?:municipa|estadua)(?:l|is)\b/i.test(t)) return false; // 24/12: concessão de linhas de ônibus com frota
  if (RE_PALAVRA_VEICULO.test(tudo)) return true;
  const primeira = (t.replace(/^[^A-Za-zÀ-ÿ]+/, '').match(/^([A-Za-z.]+)/) || [])[1] || '';
  return RE_MARCA.test(primeira) || !!marcaModeloAno(t).marca;
}

// "YYYY-MM-DD" (data_leilao de imoveis_leilao é texto) ou ISO → timestamptz de veiculos_leilao.
function dataParaTimestamp(v) {
  if (!v) return null;
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T12:00:00-03:00`;
  const d = new Date(s);
  return isNaN(d) ? null : d.toISOString();
}

// marcaModeloAno (NORDESTE) espera "MARCA/MODELO" e o par "AAAA/AAAA". Nas outras plataformas vem
// "AUTOMÓVEL CHEVROLET PRISMA 10MT JOYE, ANO 2018" — marca no meio, ano único. Completa o que faltou.
// 01/11: PESTANA escreve o combustível com barra ("Nissan March 10S FLEX 2012 2013 Gas/Alc"). O "Gas/Alc" casava com a
// convenção "MARCA/MODELO" de marcaModeloAno — marca "… Gas" (descartada) e modelo "Alc" em 912 de 1.334 veículos.
const RE_COMBUSTIVEL_PAR = /\b(?:gas(?:olina)?|alc(?:ool)?|álcool|etanol|diesel|flex|gnv|el[eé]trico)\s*\/\s*(?:gas(?:olina)?|alc(?:ool)?|álcool|etanol|diesel|flex|gnv|el[eé]trico)\b/gi;
const RE_FIM_COMBUSTIVEL_ANOS = /(?:\s+(?:gasolina|diesel|flex|[aá]lcool|etanol|gnv|el[eé]trico|h[ií]brido|(?:19|20)\d\d))+\s*$/i;
function marcaAnoDoTitulo(tituloBruto) {
  const titulo = String(tituloBruto || '').replace(RE_COMBUSTIVEL_PAR, ' ').replace(/\s{2,}/g, ' ').trim();
  const r = marcaModeloAno(titulo);
  if (!r.marca) {
    const palavras = titulo.replace(/[^A-Za-zÀ-ÿ0-9./ -]/g, ' ').split(/[\s/]+/).slice(0, 6);
    const i = palavras.findIndex((p) => RE_MARCA.test(p));
    if (i >= 0) {
      r.marca = palavras[i].toUpperCase().replace(/^M\.?\s*BENZ$/, 'MERCEDES-BENZ').replace(/^VW$/, 'VOLKSWAGEN').replace(/^GM$/, 'CHEVROLET');
      r.modelo = palavras.slice(i + 1).join(' ').split(/,/)[0].replace(/^modelo\s+/i, '').replace(RE_FIM_COMBUSTIVEL_ANOS, '').trim().slice(0, 80) || r.modelo;
    }
  }
  // Combustível e o par de anos colados no fim do modelo ("A4 2.0T 180HP 2011 2012 Gasolina", PESTANA) não são modelo.
  if (r.modelo) r.modelo = String(r.modelo).replace(RE_FIM_COMBUSTIVEL_ANOS, '').trim() || r.modelo;
  // 24/12 (Zaccarias/Senad): "GM / VECTRA GLS; PLACA ABC-1234; ANO/MODELO…" — a placa vinha dentro do modelo.
  if (r.modelo) r.modelo = r.modelo.replace(/\s*[;,–-]?\s*\bplacas?\b.*$/i, '').trim() || null;
  if (!r.ano_modelo) {
    const a = titulo.match(/\bano\s*:?\s*((?:19[5-9]|20[0-4])\d)\b/i);
    if (a) r.ano_modelo = r.ano_fabricacao = Number(a[1]);
  }
  // Ano SOZINHO no fim ("Ford F-250 XLT L 1999", GLOBO 21/10): sai do modelo e vira o ano.
  if (!r.ano_modelo) {
    const a = titulo.match(/\s((?:19[5-9]|20[0-4])\d)$/);
    if (a) {
      r.ano_modelo = r.ano_fabricacao = Number(a[1]);
      if (r.modelo) r.modelo = r.modelo.replace(/\s*\b(?:19|20)\d\d$/, '').trim() || r.modelo;
    }
  }
  return r;
}

// Ficha rotulada ("Ano de fabricação: 1999", "Ano modelo: 2000" — Balbino/Globo): vale quando o
// título não trouxe o ano.
function comAnoDaFicha(r, descricao) {
  if (r.ano_modelo) return r;
  const f = anoDaFicha(descricao);
  return f.ano_modelo ? { ...r, ...f } : r;
}
function anoDaFicha(descricao) {
  const d = String(descricao || '');
  const fab = d.match(/ano\s*(?:de\s*)?fabrica[çc][ãa]o\s*:?\s*((?:19[5-9]|20[0-4])\d)\b/i);
  const mod = d.match(/ano\s*(?:do\s*)?modelo\s*:?\s*((?:19[5-9]|20[0-4])\d)\b/i);
  return { ano_fabricacao: fab ? Number(fab[1]) : null, ano_modelo: mod ? Number(mod[1]) : (fab ? Number(fab[1]) : null) };
}

// "BEM: 01 (um) veículo, FORD FIESTA 1.6 HATCH - PLACAS ARZ-1C96 … ano/modelo 2009/2010" → "FORD FIESTA 1.6
// HATCH 2009/2010"; sem marca na descrição, o slug ("ford-fiesta-1-6-hatch-09-10-em-umuarama-pr").
function tituloDoVeiculo(descricao, url) {
  const d = String(descricao || '');
  const palavras = d.split(/\s+/);
  const i = palavras.findIndex((p) => RE_MARCA.test(p.replace(/[^A-Za-z.]/g, '')));
  const ano = d.match(/\b((?:19|20)\d{2})\s*\/\s*((?:19|20)\d{2})\b/);
  if (i >= 0) {
    const corpo = palavras.slice(i, i + 8).join(' ').split(/\s+-\s+|,|\s+PLACA|\s+placa|\s+Cor\b|\s+cor\b|\s+ano\b/)[0].trim();
    if (corpo.length >= 4) return `${corpo}${ano ? ` ${ano[1]}/${ano[2]}` : ''}`.slice(0, 180);
  }
  const slug = (String(url || '').replace(/[?#].*$/, '').split('/').filter(Boolean).pop() || '').replace(/-em-[a-z-]+-[a-z]{2}$/i, '');
  return slug && !/^\d+$/.test(slug) ? slug.replace(/-/g, ' ').toUpperCase().slice(0, 180) : null;
}

const MARCA_CANON = { VW: 'VOLKSWAGEN', GM: 'CHEVROLET', 'M.BENZ': 'MERCEDES-BENZ', MBENZ: 'MERCEDES-BENZ', MERCEDES: 'MERCEDES-BENZ' };
function normalizarMarca(r) {
  // "UM VEICULO VW" (o split por "/" pegou o começo da frase): fica a última palavra, se for marca.
  if (r.marca && /\s/.test(r.marca)) { const ult = r.marca.trim().split(/\s+/).pop(); r.marca = RE_MARCA.test(ult) ? ult : null; }
  if (r.marca) r.marca = MARCA_CANON[r.marca.replace(/^I\s*\/\s*/, '').toUpperCase()] || r.marca.replace(/^I\s*\/\s*/, '').toUpperCase();
  return r;
}

const RE_PLACA = /\bPLACA(?:\s+POLICIAL)?\s*:?\s*([A-Z]{3}-?\d[A-Z0-9]\d{2})\b/i;
const RE_CHASSI = /\bCHASSI\s*:?\s*([A-HJ-NPR-Z0-9]{17})\b/i;
const RE_RENAVAM = /\bRENAVAM\s*:?\s*(\d{9,11})\b/i;
const RE_KM = /\b(?:km|quilometragem|hod[ôo]metro)\s*:?\s*([\d.]{1,9})\b/i;

/**
 * row  = linha de imóvel montada pelo `montarRow` da fonte (titulo, descricao, valores, cidade…)
 * id   = id do lote na fonte (o mesmo do imóvel) · fonte = rótulo da fonte (ex.: 'FREITAS')
 * Devolve { row } pronto para `veiculos_leilao`, ou { motivo } explicando por que ficou fora.
 */
const RE_SO_EMPRESA = /\b(?:apenas|somente|exclusivo)\s+(?:para\s+)?(?:firmas|empresas)\b|\b(?:firmas|empresas)\s+(?:credenciadas|cadastradas)\s+(?:no|junto\s+ao|pelo)\s+detran/i;

export function veiculoDoLote(row, { id, fonte }) {
  if (!row) return { motivo: 'lote sem leitura' };
  // "1 (UM) AUTOMÓVEL CHEVROLET PRISMA…" (SOLEON): a quantidade no começo esconde tipo e marca.
  const descricao = String(row.descricao || '').replace(/\s+/g, ' ').trim();
  let titulo = String(row.titulo || '').replace(/\s+/g, ' ').trim().replace(/^\d+\s*\(\s*[a-zà-ú]+\s*\)\s*/i, '')
    .replace(/^(?:um|uma|01)\s+(?=ve[íi]culo|autom[óo]vel|motocicleta|moto\b|caminh)/i, '').slice(0, 180);
  // Título de RESERVA do parser de imóvel ("Imóvel JE Leilões 41454", "Imóvel") não descreve o bem —
  // e o "Imóvel" nele faria o lote ser recusado como imóvel. Refaz pela descrição ou pelo slug.
  if (!titulo || /^im[óo]vel\b/i.test(titulo) && (/\d\s*$/.test(titulo) || titulo.length < 12)) titulo = tituloDoVeiculo(descricao, row.url_lote) || titulo;
  // A URL também conta: no Simon a sucata só aparece no slug ("sucata-de-veiculo-inservivel-…").
  if (!ehVeiculoInteiro(titulo, descricao) || RE_NAO_VEICULO.test(String(row.url_lote || '').replace(/[-_/]/g, ' '))) return { motivo: 'não é veículo inteiro' };
  // SÓ PARA EMPRESA CREDENCIADA (22/10, triagem Savoy): "Situação Sucata - Apenas Firmas Cadastradas no Detran"
  // — 983 de 1.000 lotes do Savoy. Pessoa física não arremata, então não é oportunidade para o cliente; gravar
  // só pesaria o acervo com lote que a busca esconde. Nenhuma fonte ativa tinha esse texto (medido 22/10).
  if (RE_SO_EMPRESA.test(`${titulo} ${descricao}`)) return { motivo: 'só para empresa credenciada (pessoa física não arremata)' };
  const vMin = Number(row.valor_minimo) || 0, vAval = Number(row.valor_avaliacao) || 0;
  if (!vMin && !vAval) return { motivo: 'sem valor' };
  const texto = `${titulo} ${descricao}`;
  // A ficha só conta como lida se tem mais que o título (mesmo cuidado do NORDESTE, 07/10).
  const fichaLida = descricao && descricao.length > titulo.length + 40;
  const patio = fichaLida ? classificarPatio(descricao)
    : { status: 'indefinido', motivo: `ficha do lote não lida — pátio não classificado (${fonte.toLowerCase()})` };
  const placa = (texto.match(RE_PLACA) || [])[1];
  const chassi = (texto.match(RE_CHASSI) || [])[1];
  const km = Number(String((texto.match(RE_KM) || [])[1] || '').replace(/\./g, '')) || null;
  const fotos = Array.isArray(row.fotos) && row.fotos.length ? row.fotos : (row.link_foto ? [row.link_foto] : null);
  const out = {
    fonte, fonte_id: `${fonte.toLowerCase()}_veic_${id}`,
    leiloeiro: row.leiloeiro || null, titulo: titulo || `Veículo ${fonte} ${id}`, descricao: (descricao || titulo).slice(0, 8000),
    ...comAnoDaFicha(normalizarMarca(marcaAnoDoTitulo(titulo)), descricao), tipo_veiculo: tipoVeiculo(titulo),
    placa: placa ? placa.replace('-', '').toUpperCase() : null, chassi: chassi ? chassi.toUpperCase() : null,
    renavam: (texto.match(RE_RENAVAM) || [])[1] || null, km: km && km < 2_000_000 ? km : null,
    valor_minimo: vMin || vAval, valor_avaliacao: vAval || null,
    desconto_percentual: vAval > 0 && vMin > 0 && vMin < vAval ? Math.round((1 - vMin / vAval) * 100) : null,
    cidade: row.cidade || null, estado: /^[A-Z]{2}$/.test(row.estado || '') ? row.estado : null,
    link_lote: row.url_lote || null, data_leilao: dataParaTimestamp(row.data_leilao_2 || row.data_leilao),
    // veiculos_leilao aceita só judicial/extrajudicial/nao_identificado (CHECK). 'venda_direta' do parser de imóvel
    // (Soleon) derrubava o upsert do lote inteiro (DANIELGARCIA_VEICULOS, 22/10): venda direta é extrajudicial.
    modalidade: row.modalidade === 'judicial' ? 'judicial' : row.modalidade === 'venda_direta' || row.modalidade === 'extrajudicial' ? 'extrajudicial' : row.modalidade ? 'nao_identificado' : null,
    forma_pagamento: row.forma_pagamento || 'a_vista',
    is_sucata: false, status_patio: patio.status, status_patio_motivo: patio.motivo,
    ativo: true, atualizado_em: new Date().toISOString(),
  };
  // Só manda o que leu: num upsert em grupo, coluna ausente não apaga a gravada (fotos/anexos).
  if (fotos) out.fotos = fotos;
  if (Array.isArray(row.anexos) && row.anexos.length) out.anexos = row.anexos;
  if (patio.status === 'excluido') return { motivo: 'bem com o executado/devedor — nunca gravado', row: out };
  return { row: out };
}

// COMPLEMENTO GENÉRICO DA PÁGINA DE VEÍCULO (21/10). Os parsers do motor foram escritos para imóvel:
// título do slug ("Automovel Vara Civel de Salto do Lontra…"), descrição sintetizada. A página de
// veículo, em várias plataformas, traz os rótulos "Marca/Modelo:", "Ano de Fabricação/Modelo:",
// "Placa:", e o bloco de depósito ("Depósito Em mãos do executado: …" — Simon), que é o que o
// classificador de pátio precisa ler. Puro; quem chama só usa o que veio.
export function complementoGenerico(html) {
  const txt = String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const mm = (txt.match(/Marca\s*\/\s*Modelo\s*:\s*(.{3,80}?)\s*(?:,|\s+Ano\b|\s+Placa\b|\s+Cor\b|\s+Chassi\b|\s+Renavam\b)/i) || [])[1] || null;
  const ano = txt.match(/Ano\s*(?:de\s*)?(?:Fabrica[çc][ãa]o)?\s*\/?\s*(?:Modelo)?\s*:\s*((?:19|20)\d{2})\s*\/\s*((?:19|20)\d{2})/i)
    || txt.match(/\bAno\s*(?:Modelo)?\s*:\s*((?:19|20)\d{2})\b/i);
  const blocos = [];
  const desc = txt.match(/Descri[çc][ãa]o(?:\s+do\s+(?:lote|bem))?\s*:?\s*(.{30,1500}?)(?:\s+Informa[çc][õo]es adicionais|\s+Documentos\b|\s+Lances\b|$)/i);
  if (desc) blocos.push(desc[1]);
  // Janela fixa depois do rótulo (sem exigir palavra de fim: ela nem sempre vem perto, e a regex
  // falhava calada — o "Em mãos do executado" do Simon passava como "sem sinal").
  for (const re of [/(Dep[óo]sit(?:o|[áa]rio)\b\s*:?\s*.{5,200})/i,
    /(Localiza[çc][ãa]o do (?:bem|ve[íi]culo)\s*:?\s*.{5,200})/i,
    /((?:Local\s+(?:de|para)\s+(?:vistoria|visita[çc][ãa]o|exposi[çc][ãa]o))\s*:?\s*.{5,200})/i]) {
    const m = txt.match(re); if (m) blocos.push(m[1]);
  }
  const titulo = mm ? `${mm.trim()}${ano ? ` ${ano[1]}${ano[2] ? `/${ano[2]}` : ''}` : ''}` : null;
  return { titulo, ficha: blocos.length ? blocos.join(' · ').slice(0, 4000) : null };
}

// MODELO PELO TÍTULO, CONSERVADOR (22/10, #291). ~5,3 mil veículos ativos sem `modelo` (SUPERBID 3,3 mil, LJUD
// todos, SUPORTE, MEGA) — a busca por modelo não os achava. `marcaAnoDoTitulo` serve ao motor, mas solta sobre
// estes títulos devolvia lixo plausível ("ZAFIRA COMFORT – 09/09 – Ponta Porã/MS", modelo "-", marca inventada).
// Aqui só responde com MARCA CONHECIDA (RE_MARCA) e corta o modelo no 1º separador/ano/rótulo. Sem marca: null —
// título genérico ("Automóvel", "Veículos - VW em leilão - Rua …") fica sem modelo, que é a verdade.
const MARCA_CANON_TITULO = { vw: 'VOLKSWAGEN', gm: 'CHEVROLET', gmc: 'CHEVROLET', mercedes: 'MERCEDES-BENZ', 'm.benz': 'MERCEDES-BENZ', mbenz: 'MERCEDES-BENZ', mpolo: 'MARCOPOLO', land: 'LAND ROVER',
  mmc: 'MITSUBISHI', chev: 'CHEVROLET', volkswagem: 'VOLKSWAGEN' };
// Grafias que só o TÍTULO usa (01/12, LJUD: "MMC/Lancer", "CHEV S10", "Volkswagem Taos", "I/SSANGYONG KORANDO") — locais
// daqui de propósito: RE_MARCA também decide "isto é veículo?" em outros pontos e não deve crescer por um apelido.
const RE_MARCA_TITULO = /^(mmc|chev|volkswagem|ssangyong|changan)$/i;
export function modeloDoTitulo(titulo) {
  let t = String(titulo || '').replace(/\s+/g, ' ').trim();
  // 01/12: lixo do card colado no título ("Aguardando1480VW/24.250 …"), "M. Benz" com espaço e a barra MARCA/MODELO.
  // A barra só vira espaço logo depois de PALAVRA ("Toyota/Hilux", "I/FORD") — "99/00" (ano) fica como está.
  t = t.replace(/^aguardando\d*/i, '').replace(/\bM\.\s+Benz\b/gi, 'M.BENZ').replace(/(^|\s)([A-Za-zÀ-ÿ.]+)\/(?=\S)/g, '$1$2 ')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC');
  // Prefixos de condição/categoria que vêm ANTES da marca ("Sucata … - FIAT SIENA", "Veículo conservado - HONDA …").
  t = t.replace(/^.*?(?:aproveitamento de (?:motor|pe[çc]as)|ve[íi]culo conservado|desvincula[çc][ãa]o)\s*[-–]\s*/i, '');
  t = t.replace(/^(?:direitos sobre\s+)?(?:carro|caminh[ãa]o|caminhonete|camioneta|moto(?:cicleta)?|ve[íi]culo|autom[óo]vel|[ôo]nibus|utilit[áa]rio|van)\b[,:]?\s*/i, '');
  const toks = t.split(/\s+/);   // a barra MARCA/MODELO já virou espaço acima; "99/00" fica inteiro para o corte do ano
  const ehMarca = (w) => { const x = w.replace(/[,.;:]$/, '').split('-')[0]; return RE_MARCA.test(x) || /^gmc$/i.test(x) || RE_MARCA_TITULO.test(x); }; // SUPERBID escreve GMC p/ Chevrolet
  const i = toks.findIndex((w, k) => k < 4 && ehMarca(w));
  if (i < 0) return null;
  const bruta = toks[i].replace(/[,.;:]$/, '');
  const chave = bruta.split('-')[0].toLowerCase();
  const marca = /benz/i.test(bruta) ? 'MERCEDES-BENZ' : (MARCA_CANON_TITULO[chave] || chave.toUpperCase());
  const resto = toks.slice(i + 1).join(' ').replace(/^benz\b\s*/i, '').replace(/^[\s/:–-]+/, '');   // "VOLKSWAGEM / POLO"
  const modelo = resto
    .split(/\s[-–]\s|,|\(|\||\bem\s+leil|\bs\s*\/\s*doc|\b(?:prata|branc[oa]|pret[oa]|azul|vermelh[oa]|cinza|verde|amarel[oa]|bege|roxa|marrom|dourad[oa]|grafite)\b|\b(?:ano|placa|cor|chassi|renavam)\b|\b\d{2}\/\d{2}\b|\b(?:19|20)\d\d(?:\/(?:19|20)\d\d)?\b/i)[0]
    .replace(/[-–\s/]+$/, '').trim();   // "S/ DOCUMENTO" (sem documento) não é modelo; barra solta no fim sai
  // Modelo só de número vale para caminhão/ônibus ("VW 13.150", "M.BENZ 1938 S", "Scania 124 420", "Mercedes-Benz 810"),
  // mas nunca um ano solto.
  const soNumero = /^\d{1,3}(?:\.\d{3})?(?:\s\d{3})?$/.test(modelo) && !/^(19|20)\d\d$/.test(modelo);
  if ((!/[A-Za-z]/.test(modelo) && !soNumero) || modelo.length < 2 || modelo.length > 40) return { marca, modelo: null };
  return { marca, modelo: modelo.toUpperCase() };
}
