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

const RE_ORGAO = /\b(prefeitura|munic[íi]pio|c[âa]mara (?:municipal|de vereadores)|governo d[oe]|secretaria|celic|detran|daer|dnit|autarquia|cons[óo]rcio (?:p[úu]blico|intermunicipal)|servi[çc]o aut[ôo]nomo|saae|fundo municipal)\b/i;

const textoDe = (html) => String(html || '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const bloco = (txt, rotulo) => (txt.match(new RegExp(`${rotulo}\\s+keyboard_arrow_down\\s+([\\s\\S]{5,1500}?)\\s+(?:[A-ZÁÉÍÓÚÇÃÕÊÂ][A-ZÁÉÍÓÚÇÃÕÊÂ &]{3,40})\\s+(?:\\d+\\s+)?keyboard_arrow_down`, 'i')) || [])[1] || null;

/** { leilao, judicial, orgaoPublico, descricao, observacoes } lidos da página do lote. */
export function lerPaginaVeiculoLeilaoPro(html) {
  const txt = textoDe(html);
  const leilao = ((txt.match(/INFORMA[ÇC][ÕO]ES ADICIONAIS\s+keyboard_arrow_down\s+Leil[ãa]o\s+(.{3,160}?)\s+Data do Leil[ãa]o/i) || [])[1] || '').trim() || null;
  const judicial = /INFORMA[ÇC][ÕO]ES JUDICIAIS\s+keyboard_arrow_down/i.test(txt);
  return {
    leilao, judicial, orgaoPublico: !judicial && !!leilao && RE_ORGAO.test(leilao),
    descricao: bloco(txt, 'DESCRI[ÇC][ÃA]O'), observacoes: bloco(txt, 'OBSERVA[ÇC][ÕO]ES'),
  };
}

/** Gancho `veiculos.complemento` do scraper-veiculos-motor: { titulo?, ficha, comitente? }. */
export function complementoLeilaoPro(html) {
  const g = complementoGenerico(html) || {};
  const p = lerPaginaVeiculoLeilaoPro(html);
  const partes = [p.descricao, p.observacoes && `Observações: ${p.observacoes}`, p.leilao && `Leilão: ${p.leilao}`,
    p.orgaoPublico && `Comitente: órgão público (${p.leilao}) — bem do próprio comitente`].filter(Boolean);
  return { titulo: g.titulo || null, ficha: partes.length ? partes.join(' · ').slice(0, 4000) : g.ficha || null };
}
