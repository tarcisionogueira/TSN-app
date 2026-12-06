// 06/12 (#590) — veículos do LeilãoPro: ficha e prova de pátio (lib/leilaopro-veiculo.mjs). Trechos reais, já sem tags.
import assert from 'node:assert/strict';
import { lerPaginaVeiculoLeilaoPro, complementoLeilaoPro } from '../lib/leilaopro-veiculo.mjs';
import { classificarPatio } from '../lib/patio-veiculo.mjs';

const pagina = (corpo) => `<html><body><div>${corpo}</div></body></html>`;

// Leffa 7389 — frota da Prefeitura de Uberaba: bem do próprio comitente.
const leffa = pagina('DESCRIÇÃO keyboard_arrow_down FIAT PALIO WEEKEND HLX 1.8 FLEX: Ano/Mod.: 2007 Chassi: 9BD17306T74213477 Placa: HMN 7038 Número do Patrimônio: 89537 '
  + 'OBSERVAÇÕES keyboard_arrow_down Pagamento somente por Guia de Arrecadação Municipal. Retirada em até 10 dias úteis. '
  + 'ÚLTIMOS LANCES 0 keyboard_arrow_down Nenhum lance ainda '
  + 'INFORMAÇÕES ADICIONAIS keyboard_arrow_down Leilão PREFEITURA DE UBERABA/MG — LEILÃO Nº 001/2026 Data do Leilão SEG. - 14/12/2026 14h00min');
const p1 = lerPaginaVeiculoLeilaoPro(leffa);
assert.equal(p1.leilao, 'PREFEITURA DE UBERABA/MG — LEILÃO Nº 001/2026');
assert.equal(p1.judicial, false);
assert.equal(p1.orgaoPublico, true);
assert.match(p1.descricao, /^FIAT PALIO WEEKEND .* HMN 7038/);
assert.match(p1.observacoes, /Retirada em até 10 dias/);
assert.equal(classificarPatio(complementoLeilaoPro(leffa).ficha).status, 'confirmado');

// NS 3115 — leilão JUDICIAL (bloco "INFORMAÇÕES JUDICIAIS"): sem prova, segue fora da busca.
const ns = pagina('DESCRIÇÃO keyboard_arrow_down Lote 01 – Sundown/Hunter 125 SE, cor prata, ano/mod. 2007/2008, Placas: IPB-9329. '
  + 'ÚLTIMOS LANCES 0 keyboard_arrow_down Nenhum lance ainda '
  + 'INFORMAÇÕES JUDICIAIS keyboard_arrow_down Número do Processo 5001143-74.2011.8.21.0039 Parte Exequente REG '
  + 'INFORMAÇÕES ADICIONAIS keyboard_arrow_down Leilão LEILÃO- 01/12/2026 E 10/12/2026 Data do Leilão QUI. - 10/12/2026');
const p2 = lerPaginaVeiculoLeilaoPro(ns);
assert.equal(p2.judicial, true);
assert.equal(p2.orgaoPublico, false);
assert.equal(classificarPatio(complementoLeilaoPro(ns).ficha).status, 'indefinido');

// Judicial em vara de prefeitura? O bloco judicial manda: nome com "Prefeitura" não basta.
const judPref = pagina('DESCRIÇÃO keyboard_arrow_down GM Celta 2010 placa ABC1234 ÚLTIMOS LANCES 0 keyboard_arrow_down x '
  + 'INFORMAÇÕES JUDICIAIS keyboard_arrow_down Processo 1 Parte Exequente PREFEITURA '
  + 'INFORMAÇÕES ADICIONAIS keyboard_arrow_down Leilão EXECUÇÃO FISCAL PREFEITURA DE X Data do Leilão SEG.');
assert.equal(lerPaginaVeiculoLeilaoPro(judPref).orgaoPublico, false);

// Leilão de particular/empresa sem órgão no nome: nada é inventado.
const part = pagina('DESCRIÇÃO keyboard_arrow_down VW Gol 2012 ÚLTIMOS LANCES 0 keyboard_arrow_down x '
  + 'INFORMAÇÕES ADICIONAIS keyboard_arrow_down Leilão LEILÃO DE VEÍCULOS DIVERSOS Data do Leilão SEG.');
assert.equal(lerPaginaVeiculoLeilaoPro(part).orgaoPublico, false);
assert.equal(classificarPatio(complementoLeilaoPro(part).ficha).status, 'indefinido');

// Página sem os blocos (template mudou): sem ficha, sem prova.
assert.deepEqual(lerPaginaVeiculoLeilaoPro('<html></html>'), { leilao: null, judicial: false, orgaoPublico: false, descricao: null, observacoes: null });
console.log('leilaopro-veiculo: ok');
