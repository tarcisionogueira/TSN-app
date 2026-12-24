// VEÍCULOS DO LEILÃOPRO — o que a página de veículo tem e o parser de imóvel não lê (06/12, #590).
// Testado em scripts/testes/leilaopro-veiculo.mjs com trechos reais (Leffa 7389, MP 5587, NS 3115).
//
// A ficha do lote mora no bloco "DESCRIÇÃO keyboard_arrow_down …" (placa, chassi, renavam, ano), seguido de
// OBSERVAÇÕES (avaria, retirada). O nome do LEILÃO vem em "INFORMAÇÕES ADICIONAIS … Leilão <nome> Data do Leilão".
//
// PÁTIO (regra do dono: só aparece na busca o veículo com prova de que NÃO está com devedor). Medido em 06/12: a maior
// parte dos veículos do LeilãoPro é FROTA DE ÓRGÃO PÚBLICO (Prefeitura de Uberaba, de Humaitá, de Getúlio Vargas,
// CELIC/RS) — o bem é do próprio comitente, que o vende; não existe devedor. A página não diz "pátio", então o
// classificador único deixava todos 'indefinido' e nenhum apareceria. Quando o leilão é de órgão público E a página não
// tem o bloco "INFORMAÇÕES JUDICIAIS" (NS 3115, judicial com parte exequente, segue sem prova), a ficha ganha
// "Comitente: órgão público (<nome>)" — o mesmo tipo de prova que "Comitente: banco/financeira" já é em patio-veiculo.
import { complementoGenerico } from './veiculo-do-lote.mjs';

// 06/12 (dono): "carros de órgãos públicos e corporativos podem aparecer — são entregas voluntárias". Empresa é o
// comitente que é PESSOA JURÍDICA privada vendendo a própria frota/estoque.
const RE_EMPRESA = /(\bltda\b|\bs\s?\/\s?a\b|\bs\.a\.?(?=\s|$)|\beireli\b|\bcooperativa\b|\bsicredi\b|\bsicoob\b|\bcresol\b|\blocadora\b|\btransportes?\b|\btransportadora\b|\blog[íi]stica\b|\bdistribuidora\b|\bfrota\b|\bempresa\b|\bind[úu]stria\b|\bcom[ée]rcio de\b)/i;

// Campos do bloco "INFORMAÇÕES JUDICIAIS" do template. O número do processo fica de fora de propósito: leilão
// administrativo de prefeitura também tem número ("1369/2026"); o que separa é ter juízo ou partes, ou número CNJ.
const RE_ROTULO_JUD = /(N[úu]mero do Processo|Vara Judicial|Juiz Respons[áa]vel|Tipo de A[çc][ãa]o|Parte Exequente|Parte Executada)/i;
const RE_CNJ = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/;

function blocoJudicialPreenchido(txt) {
  const i = txt.search(/INFORMA[ÇC][ÕO]ES JUDICIAIS\s+keyboard_arrow_down/i);
  if (i < 0) return false;
  const resto = txt.slice(i).replace(/^INFORMA[ÇC][ÕO]ES JUDICIAIS\s+keyboard_arrow_down\s*/i, '');
  const fim = resto.indexOf('keyboard_arrow_down');
  // o segmento termina no título do bloco seguinte ("… Não Informado EDITAL E DOCUMENTOS"): tira só títulos conhecidos
  const seg = (fim < 0 ? resto : resto.slice(0, fim)).slice(0, 900)
    .replace(/\s(EDITAL E DOCUMENTOS|INFORMA[ÇC][ÕO]ES ADICIONAIS|[ÚU]LTIMOS LANCES(\s+\d+)?|DESCRI[ÇC][ÃA]O|OBSERVA[ÇC][ÕO]ES|LOCALIZA[ÇC][ÃA]O|VISITA[ÇC][ÃA]O)\s*$/, '');
  if (RE_CNJ.test(seg)) return true;
  const partes = seg.split(RE_ROTULO_JUD);                 // [antes, rótulo, valor, rótulo, valor, …]
  for (let k = 1; k + 1 < partes.length; k += 2) {
    if (/^n[úu]mero do processo$/i.test(partes[k])) continue;
    if (!/^\s*(n[ãa]o informad[oa])?\s*$/i.test(partes[k + 1])) return true;
  }
  return false;
}
// 24/12: Senad (Zaccarias, ~60 veículos): bem apreendido e já perdido em favor da União; não há devedor com o carro.
const RE_ORGAO = /\b(senad|secretaria nacional de pol[íi]ticas sobre drogas|prefeitura|munic[íi]pio|c[âa]mara (?:municipal|de vereadores)|governo d[oe]|secretaria|celic|detran|daer|dnit|autarquia|cons[óo]rcio (?:p[úu]blico|intermunicipal)|servi[çc]o aut[ôo]nomo|saae|fundo municipal)\b/i;

const textoDe = (html) => String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const bloco = (txt, rotulo) => (txt.match(new RegExp(`${rotulo}\\s+keyboard_arrow_down\\s+([\\s\\S]{5,1500}?)\\s+(?:[A-ZÁÉÍÓÚÇÃÕÊÂ][A-ZÁÉÍÓÚÇÃÕÊÂ &]{3,40})\\s+(?:\\d+\\s+)?keyboard_arrow_down`, 'i')) || [])[1] || null;

/** { leilao, judicial, orgaoPublico, empresa, descricao, observacoes } lidos da página do lote. */
export function lerPaginaVeiculoLeilaoPro(html) {
  const txt = textoDe(html);
  const leilao = ((txt.match(/INFORMA[ÇC][ÕO]ES ADICIONAIS\s+keyboard_arrow_down\s+Leil[ãa]o\s+(.{3,160}?)\s+Data do Leil[ãa]o/i) || [])[1] || '').trim() || null;
  // O template SEMPRE pode trazer o bloco "INFORMAÇÕES JUDICIAIS": no leilão da Prefeitura de Gaurama (Lottermann, 06/12)
  // ele vem com "Número do Processo 1369/2026" (processo ADMINISTRATIVO) e todo o resto "Não Informado". Judicial é o
  // bloco com número CNJ ou com algum campo de juízo/partes preenchido (Comarca de Três Passos: vara, juíza, executada).
  const judicial = blocoJudicialPreenchido(txt);
  return {
    leilao, judicial, orgaoPublico: !judicial && !!leilao && RE_ORGAO.test(leilao),
    empresa: !judicial && !!leilao && !RE_ORGAO.test(leilao) && RE_EMPRESA.test(leilao),
    descricao: bloco(txt, 'DESCRI[ÇC][ÃA]O'), observacoes: bloco(txt, 'OBSERVA[ÇC][ÕO]ES'),
  };
}

/** Gancho `veiculos.complemento` do scraper-veiculos-motor: { titulo?, ficha, comitente? }. */
export function complementoLeilaoPro(html) {
  const g = complementoGenerico(html) || {};
  const p = lerPaginaVeiculoLeilaoPro(html);
  const partes = [p.descricao, p.observacoes && `Observações: ${p.observacoes}`, p.leilao && `Leilão: ${p.leilao}`,
    p.orgaoPublico && `Comitente: órgão público (${p.leilao}) — bem do próprio comitente`,
    p.empresa && `Comitente: empresa (${p.leilao}) — entrega voluntária da própria frota`].filter(Boolean);
  return { titulo: g.titulo || null, ficha: partes.length ? partes.join(' · ').slice(0, 4000) : g.ficha || null };
}
