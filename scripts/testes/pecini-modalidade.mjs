/**
 * scripts/testes/pecini-modalidade.mjs — a modalidade na plataforma DefaultClean (Pecini, Sublime, PW) vem do CORPO
 * do lote, nunca do menu nem do rodapé.
 *
 * POR QUE EXISTE (29/11, #410). A regra antiga casava "judicial" na página inteira; todo lote dessas três fontes tem
 * o filtro "Tipo de leilão Judicial Extrajudicial…" e o rodapé "Site homologado pelo Tribunal de Justiça". Medido:
 * 687 de 687 ativos gravados como judicial, inclusive venda de credor fiduciário. Os trechos abaixo são das páginas
 * renderizadas de 29/11 (Pecini 10774 e 10872, PW 16628, Sublime 3477), encurtados.
 */
import assert from 'node:assert/strict';
import { modalidadeDoCorpo, corpoDoLote } from '../lib/pecini-modalidade.mjs';

const MENU = 'Mais Acessados --> Tipo de leilão Judicial Extrajudicial Particular Venda direta Digite a média de valor ' +
  'Cidade Região Todas Nº do processo Código do leilão Resultados no Mapa Buscar Palavra-chave';
const RODAPE = ' Documentos Matrícula Edital Completo Fale com o especialista Site homologado pelo Tribunal de Justiça de São Paulo';

const casos = [
  ['Pecini 10774 (CashMe)', 'extrajudicial',
    `${MENU} Cód do leilão: 2026.12.0013/014 Residenciais Leilão Único Abertura: 15/12/2026 - 14:00 LOTE DE TERRENO n. 08 ` +
    `matrícula n. 32.123 do Registro de Imóveis de Adamantina/SP. Vendedora: CASHME SOLUÇÕES FINANCEIRAS S.A.${RODAPE}`],
  ['Pecini 10872 (credora fiduciária)', 'extrajudicial',
    `${MENU} Cód do leilão: 2026.11.0061/001 Terrenos 1º Leilão Abertura: 11/12/2026 Consolidação da Propriedade em ` +
    `04/11/2026. Credora Fiduciária: MONTANTE INCORPORAÇÕES LTDA.${RODAPE}`],
  ['Sublime 3477 (processo CNJ)', 'judicial',
    `${MENU} Cód do leilão: 10700/003 Lote principal | Exercício de preferência DORMITÓRIOS 4 ou + Número do Processo: ` +
    `1011256-69.2014.8.26.0506 Ação: Execução de Título Extrajudicial${RODAPE}`],
  ['PW 16628 (Caixa, sem sinal no corpo)', 'extrajudicial',
    `${MENU} Cód do leilão: CEF0058/0226/366 - 8444440183910 Residenciais NOVO HAMBURGO/RS - TERRENO - RUA SEBASTIAO ` +
    `FERNANDES DE LIMA N. SN LT 55 QD S${RODAPE}`],
  ['Pecini 10767 (CashMe cita ação judicial do imóvel)', 'extrajudicial',
    `${MENU} Cód do leilão: 2026.12.0013/007 Residenciais Vendedora: CASHME SOLUÇÕES FINANCEIRAS S.A. Ações judiciais ` +
    `envolvendo o imóvel, cuja análise cabe exclusivamente ao interessado: 1002745-17.2026.8.13.0056 - Reintegração${RODAPE}`],
  ['Pecini 10767 (sem vendedora, só o aviso de ação judicial)', 'extrajudicial',
    `${MENU} Cód do leilão: 2026.12.0013/005 CASA n. 211, Barbacena/MG Situação do imóvel: Ocupado. Informações ` +
    `adicionais: constam ações judiciais envolvendo o imóvel: 1002745-17.2026.8.13.0056 - Reintegração${RODAPE}`],
  ['vara no corpo', 'judicial', `${MENU} Cód do leilão: 55/001 Apartamento. Exequente: Condomínio X. 2ª Vara Cível.${RODAPE}`],
  ['VARANDA não é vara', 'extrajudicial', `${MENU} Cód do leilão: 55/002 CASA, 2 QTS, VARANDA, A.SERV${RODAPE}`],
  ['venda direta só pelo corpo', 'venda_direta', `${MENU} Cód do leilão: 77/001 Venda Direta — proposta mínima${RODAPE}`],
  // Sem o código do lote não há corpo: cai no padrão, NUNCA no "Judicial" do menu.
  ['página sem código do lote', 'extrajudicial', `${MENU}${RODAPE}`],
];

for (const [nome, esperado, txt] of casos) assert.equal(modalidadeDoCorpo(txt), esperado, nome);
// O corpo começa no código do lote, não no campo "Código do leilão" do formulário de busca.
assert.ok(corpoDoLote(casos[0][2]).startsWith('Cód do leilão: 2026.12.0013/014'));
// Teto: um vizinho judicial listado depois de 6 mil caracteres não decide a modalidade deste lote.
assert.equal(modalidadeDoCorpo(`Cód do leilão: CEF1/1 ${'x '.repeat(3100)} 2ª Vara Cível Exequente${RODAPE}`), 'extrajudicial');
console.log(`ok — ${casos.length + 2} casos`);
