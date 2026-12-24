/**
 * VEÍCULOS DO CLUSTER "GESTÃO DE LEILÕES" (24/12, #817). O scraper-gestao.mjs já baixa o evento inteiro e jogava fora
 * todo card que não é imóvel. Aqui o MESMO card vira veículo, sem acesso extra — só o layout em grade (Vinco/SFrazão)
 * abre a página do lote, porque o card não traz descrição. Quem decide "é veículo inteiro", pátio e bem com o executado
 * continua sendo lib/veiculo-do-lote.mjs. Puro, sem rede: `npm run testar:gestao-veiculos`.
 *
 * A CATEGORIA do card manda no layout clássico: a Lance Total tem ~250 lotes de móvel de stand cujo texto padrão fala em
 * "motor"/"peças" e a palavra solta os faria passar por veículo (medido em 24/12: 58 de 60 "veículos" eram mobília).
 */
import { decodificarEntidades } from '../../api/_texto-imovel.js';
import MUNICIPIOS from '../../api/_municipios.js';
import { descricaoDoCard } from './gestao-descricao.mjs';
import { inferirUF, normCidade } from './inferir-uf.mjs';
import { veiculoDoLote, modeloDoTitulo } from './veiculo-do-lote.mjs';

const MESES = { jan: '01', fev: '02', mar: '03', abr: '04', mai: '05', jun: '06', jul: '07', ago: '08', set: '09', out: '10', nov: '11', dez: '12' };
const texto = (h) => decodificarEntidades(String(h || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const num = (s) => parseFloat(String(s || '').replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
const reais = (txt, rotulo) => num((txt.match(new RegExp(`${rotulo}:\\s*R\\$\\s*([\\d.]+,\\d{2})`, 'i')) || [])[1]);
const caixa = (s) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/ (Da|De|Do|Das|Dos|E) /g, (y) => y.toLowerCase());

// Vinco, SFrazão e WLeilões são a MESMA instalação (o lote 10854 responde nos três): uma chave só, senão o carro entra 3x.
const PREFIXO = { vincoleiloes: 'sfrazao_', sfrazao: 'sfrazao_', wleiloes: 'sfrazao_', fidalgoleiloes: 'fidalgo_', centraljudicial: 'centraljudicial_' };
export const idVeiculoGestao = (dominio, idLote) => `${PREFIXO[String(dominio).replace(/^www\./, '').split('.')[0]] || ''}${idLote}`;

// Todas as praças do cabeçalho ("Encerramento 11/Mar/2027 … Encerramento 31/Mar/2027"); sem elas, "Data: 22/Out/2026".
export function pracasDoEvento(textoEvento) {
  const t = String(textoEvento || '');
  const iso = (m) => { const mm = MESES[m[2].toLowerCase()] || (/^\d{2}$/.test(m[2]) ? m[2] : null); return mm ? `${m[3]}-${mm}-${m[1].padStart(2, '0')}` : null; };
  const enc = [...t.matchAll(/Encerramento:?\s*(\d{1,2})\/([A-Za-zç]{3}|\d{2})\/(\d{4})/gi)].slice(0, 2).map(iso).filter(Boolean);
  if (enc.length) return enc;
  const d = t.match(/Data:\s*(\d{1,2})\/([A-Za-zç]{3}|\d{2})\/(\d{4})/i);
  return d && iso(d) ? [iso(d)] : [];
}

// "marca/modelo GM/Celta, 3 portas, ano/modelo 2002/2002" · "marca GM, modelo Meriva MAX 1.8" · "Um Veículo VW/FOX 1.0 Flex, …"
export function tituloDaDescricao(descricao) {
  const d = String(descricao || '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
  const ano = d.match(/\bano\s*\/?\s*(?:fab\w*\.?\s*\/?\s*)?(?:mod(?:elo)?)?\s*:?\s*((?:19|20)\d{2})(?:\s*\/\s*((?:19|20)\d{2}))?/i)
    || d.match(/ano de fabrica[çc][ãa]o\s*:?\s*((?:19|20)\d{2})\s*(?:e|,)?\s*(?:ano\s*)?(?:de\s*)?modelo\s*:?\s*((?:19|20)\d{2})/i);
  const mm = d.match(/marca\s*\/\s*modelo\s*:?\s*((?:[^,;.]|\.(?=\S)){3,60})/i);
  const sep = d.match(/marca\s+([A-Za-z.-]{2,20}),?\s*modelo\s+([^,;]{2,50})/i);
  let nome = mm ? mm[1] : sep ? `${sep[1]} ${sep[2]}` : d
    .replace(/^(?:descri[çc][ãa]o(?:\s+do)?(?:\(s\))?\s*(?:bem|bens)?(?:\(ns\))?|bem(?:\(?ns\)?)?)\s*:?\s*/i, '')
    .replace(/^(?:\d+\s*\(?[a-zà-ú]*\)?|uma?)\s+/i, '').replace(/^ve[íi]culo\s*:?,?\s*/i, '').split(/,|;|\bplaca\b|\bano\b/i)[0];
  nome = nome.replace(/\s+(?:placa|cor|ano)\b.*$/i, '').trim();
  if (nome.length < 3) return null;
  // Tipo antes da marca ajuda a classificar ("Caminhão/Basculante, marca/modelo Volkswagem/11.140").
  const tipo = (d.slice(0, 90).match(/\b(caminh[ãa]o|motocicleta|moto|[ôo]nibus|caminhonete|camionete|reboque|van)\b/i) || [])[1];
  return `${tipo && !new RegExp(tipo, 'i').test(nome) ? `${tipo} ` : ''}${nome}${ano ? ` ${ano[1]}/${ano[2] || ano[1]}` : ''}`.slice(0, 180);
}

// Último "Cidade/UF" (ou "Cidade - UF") REAL depois do rótulo de localização; sem rótulo, o recuperador comum. "placa DIZ
// 1320/SP" e "Celta/SP" não são cidade: só vale par que existe no IBGE.
export function localDoVeiculo(titulo, descricao) {
  const d = String(descricao || '');
  const i = d.search(/(?:localiza[çc][ãa]o|local)\s+d[oe]\(?s?\)?\s+(?:bem|bens|ve[íi]culo)/i);
  const achar = (t) => {
    let r = null;
    for (const m of t.matchAll(/([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ' ]{2,40}?)\s*[/–-]\s*([A-Z]{2})\b/g)) {
      const palavras = m[1].trim().split(/\s+/);
      for (let k = 0; k < palavras.length; k++) {
        const c = palavras.slice(k).join(' ');
        if (Object.prototype.hasOwnProperty.call(MUNICIPIOS, `${m[2]}|${normCidade(c)}`)) { r = { cidade: caixa(c), estado: m[2] }; break; }
      }
    }
    return r;
  };
  const direto = achar(String(titulo || '')) || (i >= 0 ? achar(d.slice(i, i + 400)) : null);
  if (direto) return direto;
  const x = inferirUF({ cidade: null, titulo: null, endereco: null, descricao: i >= 0 ? d.slice(i, i + 400) : d });
  return x ? { cidade: x.cidade ? caixa(x.cidade) : null, estado: x.uf } : { cidade: null, estado: null };
}

const FORA = /\b(encerrad[oa]|arrematad[oa]|vendid[oa]|cancelad[oa]|suspens[oa]|retirad[oa]|sustad[oa])\b/i;

/** Card clássico → bruto ({titulo, descricao, valores}) ou null se a categoria não é veículo. */
export function brutoClassico(card) {
  const txt = texto(card.html);
  const categoria = texto((card.html.match(/CATEGORIA:\s*<\/span>([^<]*)/i) || [])[1]);
  if (!/^(?:ve[íi]culo|autom[óo]ve|moto|caminh|[ôo]nibus|utilit)/i.test(categoria)) return null;
  if (FORA.test(texto((card.html.match(/id="st\d+"[^>]*>([^<]*)/i) || [])[1]))) return null;
  const descricao = descricaoDoCard(card.html);
  const praca2 = reais(txt, '2[ªaº°]\\s*Pra[çc]a'), inicial = reais(txt, 'Inicial');
  return { titulo: tituloDaDescricao(descricao) || '', descricao,
    valor_avaliacao: reais(txt, 'Avalia[çc][ãa]o'), valor_minimo: praca2 || inicial || reais(txt, 'Valor para proposta') };
}

// Na grade não há categoria: o título precisa dizer que é veículo — palavra de tipo ou marca conhecida. A regra comum aceita
// "X/Y" como marca/modelo e fez "Cavalo Famous Apollo Lane - Tremembé/SP" virar carro (seco de 24/12).
const RE_TIPO = /(?<![\wÀ-ÿ])(ve[íi]culo|autom[óo]vel|motocicleta|motoneta|moto|caminh[ãa]o|caminhonete|camionete|camioneta|[ôo]nibus|micro-?[ôo]nibus|furg[ãa]o|semi-?reboque|kombi)(?![\wÀ-ÿ])/i;
export const tituloDizVeiculo = (t) => RE_TIPO.test(t) || !!modeloDoTitulo(t)?.modelo;

/** Card em grade → bruto sem descrição (`precisaDetalhe`): a página do lote completa com `comDetalhe`. */
export function brutoGrade(card) {
  const txt = texto(card.html);
  const titulo = texto((card.html.match(/lote-miniatura[^"]*"\s+alt="([^"]+)"/) || card.html.match(/lote-nome[^>]*>\s*<span[^>]*>([^<]+)</) || [])[1]);
  if (!titulo || !tituloDizVeiculo(titulo)) return null;
  return { titulo, descricao: null, precisaDetalhe: true,
    valor_avaliacao: reais(txt, 'Avalia[çc][ãa]o'), valor_minimo: reais(txt, '2[ªaº°]\\s*Pra[çc]a') || reais(txt, 'Lance m[íi]nimo') };
}

// "VW/KOMBI ESCOLAR" não diz o tipo; a categoria do site diz ("VEÍCULOS - VANS, FURGÕES E UTILITÁRIOS").
const TIPO_DA_CATEGORIA = [[/[ôo]nibus/i, 'onibus'], [/caminh[õo]es|caminh[ãa]o/i, 'caminhao'], [/reboque|carreta/i, 'reboque'], [/motocic/i, 'moto'], [/van|furg|utilit/i, 'van_utilitario']];
const NOME_DO_TIPO = { onibus: 'Ônibus', caminhao: 'Caminhão', reboque: 'Reboque', moto: 'Motocicleta' };

/** Card + ficha da Fidalgo (a categoria do site já disse que é veículo). */
export function brutoFidalgo(card, ficha) {
  // "CAMIONETA/MISTO", "AUTOMOVEL/PASSAGEIRO" (leilão do Detran) é espécie, não nome: o modelo está na descrição.
  const nome = [card.texto, ficha.titulo].find((t) => t && !/^(?:ve[íi]culo|autom[óo]vel|camin?honete?t?|camioneta|caminh[ãa]o|motocicl\w*|motoneta|utilit[áa]rio|especial|reboque|[ôo]nibus)?\s*\/?\s*(?:passageiro|misto|especial|carga|tra[çc][ãa]o)?$/i.test(t) && !/marca\s*\/\s*modelo/i.test(t));
  const daFicha = tituloDaDescricao(ficha.descricao);
  const ano = (daFicha || '').match(/\s(?:19|20)\d{2}\/(?:19|20)\d{2}$/)?.[0] || '';
  const tipo = (TIPO_DA_CATEGORIA.find(([re]) => re.test(card.categoria || '')) || [])[1] || null;
  const titulo = nome ? `${nome}${/(?:19|20)\d{2}/.test(nome) ? '' : ano}` : daFicha || '';
  // "M.BENZ/OF 1318" sozinho não se reconhece como veículo; o site já o pôs na categoria de ônibus.
  return { titulo: titulo && !RE_TIPO.test(titulo) ? `${NOME_DO_TIPO[tipo] || 'Veículo'} ${titulo}` : titulo, tipo,
    descricao: [ficha.descricao, card.local || ficha.local ? `Local do bem: ${card.local || ficha.local}` : ''].filter(Boolean).join(' '),
    valor_minimo: card.valor || ficha.valor, valor_avaliacao: ficha.avaliacao || 0, fotos: ficha.fotos };
}

/** bruto + contexto do evento → { row } de veiculos_leilao ou { motivo }. */
export function veiculoDaGestao(bruto, card, ctx, { hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10) } = {}) {
  const pracas = card.vendaDireta ? [] : (ctx.pracas || []);
  const ultima = pracas.length ? [...pracas].sort().pop() : null;
  if (!card.vendaDireta && !ultima) return { motivo: 'sem data do leilão' };
  if (ultima && ultima < hoje) return { motivo: 'encerrado' };
  const foto = (String(ctx.htmlEvento || card.html).match(new RegExp(`["']([^"']*/${card.idLote}_[^"'/]*\\.(?:jpe?g|png|webp|jfif)[^"']*)["']`, 'i')) || [])[1] || null;
  const { cidade, estado } = localDoVeiculo(bruto.titulo, bruto.descricao);
  const r = veiculoDoLote({
    titulo: bruto.titulo.replace(/(?:\s+em\s+|\s*[-–]\s*)[^/\d–-]{3,40}\/[A-Z]{2}\s*$/, ''), descricao: bruto.descricao,
    valor_minimo: bruto.valor_minimo, valor_avaliacao: bruto.valor_avaliacao, cidade, estado,
    url_lote: `https://${ctx.dominio}/${card.vendaDireta ? 'loteVendaDireta' : 'lote'}.php?idLote=${card.idLote}`,
    link_foto: foto ? (foto.startsWith('http') ? foto : `https://${ctx.dominio}/${foto.replace(/^\.?\//, '')}`) : null,
    fotos: bruto.fotos, leiloeiro: String(ctx.leiloeiro || '').replace(/\s*(?:&reg;|®)\s*/gi, ' ').trim() || null,
    data_leilao: pracas[0] && pracas[0] >= hoje ? pracas[0] : ultima,
    modalidade: card.vendaDireta ? 'venda_direta' : ctx.judicial ? 'judicial' : 'extrajudicial',
  }, { id: idVeiculoGestao(ctx.dominio, card.idLote), fonte: 'GESTAOLEILOES' });
  // Grafias deste back-office que o leitor comum não aceita: "placa DIZ 1320/SP", "Chassi nº 9BD…", "Cód. Renavam nº
  // 00525365729", "Ano/modelo 2013/2013", "fabricado em 1998".
  if (r.row) {
    const t = `${bruto.titulo} ${bruto.descricao || ''}`, v = r.row;
    const p = !v.placa && t.match(/\bplacas?\s*:?\s*([A-Z]{3})[\s-]?(\d[A-Z0-9]\d{2})\b/i);
    if (p) v.placa = (p[1] + p[2]).toUpperCase();
    v.chassi ||= (t.match(/\bchassi\s*(?:n[º°o.]*)?\s*:?\s*([A-HJ-NPR-Z0-9]{17})\b/i) || [])[1]?.toUpperCase() || null;
    v.renavam ||= (t.match(/\brenavam\s*(?:n[º°o.]*)?\s*:?\s*(\d{9,11})\b/i) || [])[1] || null;
    if (!v.ano_modelo) {
      const a = t.match(/\b(?:ano|fab(?:rica[çc][ãa]o)?)\s*(?:de\s+fabrica[çc][ãa]o)?\s*\/?\s*mod(?:elo)?\s*:?\s*((?:19|20)\d{2})(?:\s*\/\s*((?:19|20)\d{2}))?/i) || t.match(/\bfabricado em ((?:19|20)\d{2})\b/i);
      if (a) { v.ano_fabricacao = Number(a[1]); v.ano_modelo = Number(a[2] || a[1]); }
    }
  }
  // Marca/modelo pelo leitor conservador (MMC → MITSUBISHI, "Volkswagem" → VOLKSWAGEN, sem cidade nem ano no modelo).
  const mm = r.row && modeloDoTitulo(r.row.titulo);
  if (mm?.modelo) { r.row.marca = mm.marca; r.row.modelo = mm.modelo.replace(new RegExp(`^${mm.marca}\\s+`), ''); }
  if (r.row && bruto.tipo && r.row.tipo_veiculo === 'carro') r.row.tipo_veiculo = bruto.tipo;
  return r;
}
