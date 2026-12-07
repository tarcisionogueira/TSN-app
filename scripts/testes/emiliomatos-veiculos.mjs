// Veículos do Emílio Matos (07/12): enumeração só de /emilio-matos-rocha/veiculos/ e o leiloeiro de verdade do
// "Evento em rede" BomValor (o site do Emílio exibe eventos conduzidos por outros leiloeiros). Sem rede.
import cfg, { leiloeiroDoEdital } from '../lib/motor/fontes/emiliomatos.mjs';
import { montarRow } from '../lib/emiliomatos-parse.mjs';

let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

const home = `
  <a href="/leilao-de-caminhoes-comboio-munck-e-pipa-42061">Caminhões</a>
  <a href="/imoveis-sicoob-em-mg-e-pe-e-rj-41764">Imóveis Sicoob</a>
  <a href="/leilao-de-imoveis-ipmo-ourinhos-sp-40478">Imóveis Ourinhos</a>
  <a href="/emilio-matos-rocha/imoveis/casa/casa-em-sp-130001">lote de imóvel</a>`;
eq('eventos: só os que não são de imóveis', [...cfg.veiculos.extrairUrlsDeEvento(home).keys()], ['42061']);

const evento = `
  <a href="/emilio-matos-rocha/veiculos/munck/mercedes-benz-atron-1719-munck-2016-140698">munck</a>
  <a href="https://emiliomatosleiloes.com.br/emilio-matos-rocha/veiculos/onibus/onibus-volvo-b10m-1990-139675">ônibus</a>
  <a href="/emilio-matos-rocha/maquinas-e-equipamentos/cacamba/cacamba-compactadora-139599">caçamba</a>
  <a href="/veiculos/carro/global-da-plataforma-999999">global</a>`;
eq('lotes: só veículo do site, máquina e catálogo global fora', [...cfg.veiculos.extrairUrlsDeLote(evento).keys()].sort(), ['139675', '140698']);

const edital = '<p>CONDIÇÃO DO LEILÃO – O leilão será conduzido pelo Leiloeiro Oficial Sr. FELIPE NUNES GOMES TEIXEIRA BIGNARDI, matriculado na Junta Comercial</p>';
eq('leiloeiro do edital', leiloeiroDoEdital(edital), 'Felipe Nunes Gomes Teixeira Bignardi');
eq('sem a frase: null', leiloeiroDoEdital('<p>Leilão Bomvalor</p>'), null);
eq('com &nbsp;', leiloeiroDoEdital('conduzido pelo Leiloeiro&nbsp;Oficial Sr. CINTIA REGINA MARTINS ROMA , matriculada'), 'Cintia Regina Martins Roma');

const u = 'https://emiliomatosleiloes.com.br/emilio-matos-rocha/veiculos/onibus/onibus-volvo-b10m-1990-139675';
eq('montarRow: leiloeiro do evento em rede', montarRow(u, { leiloeiro: 'Cintia Regina Martins Roma' }, cfg.tenants[0]).leiloeiro, 'Cintia Regina Martins Roma');
eq('montarRow: sem leiloeiro no det, vale o do site', montarRow(u, {}, cfg.tenants[0]).leiloeiro, 'Emílio Matos Leilões');

console.log(falhas ? `\n${falhas} falha(s), ${ok} ok` : `✓ emiliomatos-veiculos: ${ok}/${ok}`);
if (falhas) process.exit(1);
