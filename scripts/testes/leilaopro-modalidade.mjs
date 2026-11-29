/**
 * scripts/testes/leilaopro-modalidade.mjs — a modalidade da LeilãoPro não pode vir do TEXTO FIXO do site.
 *
 * POR QUE EXISTE (30/11, #410). Toda página LeilãoPro traz o art. 358 do Código Penal ("fraudar arrematação judicial")
 * e o pop-up "Regras do Parcelamento - Art. 895 CPC" (juiz, exequente, executado). A regra antiga casava "judicial"/
 * "juiz" nesse texto: TONIALLEIL tinha 500 de 500 ativos como judicial — 495 da "LICITAÇÃO ABERTA CAIXA" — e a RENOVAR
 * vendia leilão "LEI 9.514" (credor fiduciário) como judicial. Trechos abaixo das páginas de 30/11, encurtados.
 */
import assert from 'node:assert/strict';
import { modalidadeLeilaoPro } from '../lib/leilaopro-parse.mjs';

const RODAPE = ' ficará sujeito às penalidades do artigo 358 do Código Penal : Art. 358 - Impedir, perturbar ou fraudar ' +
  'arrematação judicial; afastar ou procurar afastar concorrente ou licitante. Regras do Parcelamento - Art. 895 CPC × ' +
  'Neste lote, conforme o edital Entrada mínima: 25% § 8º Havendo mais de uma proposta: I - em diferentes condições, o juiz ' +
  'decidirá pela mais vantajosa § 5º O inadimplemento autoriza o exequente a pedir a resolução da arrematação, e os ' +
  'subsequentes, ao executado. Fechar Renovar Leilões';

const casos = [
  ['Tonial — licitação aberta Caixa', 'extrajudicial', 'https://www.tonialleiloes.com.br/leilao/licitacao-aberta-caixa-cpve-re/lote_id/3554',
    `APARTAMENTO - ARARAQUARA / SP - LICITAÇÃO ABERTA CAIXA${RODAPE}`],
  ['RENOVAR — Lei 9.514 no nome do leilão', 'extrajudicial', 'https://www.renovarleiloes.com.br/leilao/leilao-de-imovel-colatina-es-lei-9-514-1/lote_id/11472',
    `CASA C/ 170,89 M² - COLATINA / ES - LEILÃO DE IMÓVEL / COLATINA - ES / LEI 9.514 financiamento com garantia de alienação fiduciária${RODAPE}`],
  ['RENOVAR — BNDU Sicredi, sem sinal', 'extrajudicial', 'https://www.renovarleiloes.com.br/leilao/leilao-de-imoveis-estado-do-rio-grande-do-sul/lote_id/11205',
    `TERRENO URBANO COM 751,15 M² Leilão LEILÃO DE IMÓVEIS BNDU / SICREDI RAÍZES${RODAPE}`],
  ['NS Leilões — campos do processo', 'judicial', 'https://www.nsleiloes.com.br/leilao/leilao-16-02-2027-e-25-02-2027/lote_id/3183',
    `Número do Processo 5000048-31.2008.8.21.0001 Vara Judicial 7ª Vara Cível do Foro Central / Porto Alegre Juiz Responsável${RODAPE}`],
  ['Pietoso — alienação particular judicial', 'judicial', 'https://www.pietoso.com.br/leilao/alienacao-por-iniciativa-particular-2/lote_id/1',
    `ÔNUS SUB-ROGAM-SE SOBRE O PREÇO DA ALIENAÇÃO JUDICIAL (TEMA Nº 1.134 DO STJ)${RODAPE}`],
  ['Leffa — processo nº no corpo', 'judicial', 'https://www.leffaleiloes.com.br/leilao/direitos-e-acoes/lote_id/7000',
    `Direitos e ações de um imóvel além da própria execução (processo nº 5002964-96.2020.8.21.0072, da 2ª Vara Cível)${RODAPE}`],
  ['página só com o texto fixo', 'extrajudicial', 'https://x.com.br/leilao/terreno/lote_id/1', `TERRENO${RODAPE}`],
];
for (const [nome, esperado, url, txt] of casos) assert.equal(modalidadeLeilaoPro(txt, url, ''), esperado, nome);
// Venda direta sem praça continua venda direta (regra de antes, intacta).
assert.equal(modalidadeLeilaoPro(`Venda Direta de imóveis${RODAPE}`, 'https://x/leilao/a/lote_id/1', '', false), 'venda_direta');
console.log(`leilaopro-modalidade: ${casos.length + 1} casos`);
