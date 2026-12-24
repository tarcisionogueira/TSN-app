// SoftGT — template da PB Castro/RMM (PR, 27/10): sem "ENDEREÇO DO BEM" nem "DESCRIÇÃO DO BEM"; a descrição está na
// seção "DETALHE DO LOTE" e a cidade só aparece no corpo. Fixture real: pbcastro.com.br/detalhe-lote/3470/1/.
import fs from 'node:fs';
import { parseDetalhe, extrairUrlsDeEvento, datasDoCartao } from '../lib/softgt-parse.mjs';

const base = fs.readFileSync(new URL('./fixtures/softgt-pbcastro-lote-3470.html', import.meta.url), 'utf8');
let ok = 0, falhas = 0;
const conferir = (nome, obtido, esperado) => {
  if (JSON.stringify(obtido) === JSON.stringify(esperado)) ok++;
  else { falhas++; console.log(`✗ ${nome}: ${JSON.stringify(obtido)} ≠ ${JSON.stringify(esperado)}`); }
};

const d = parseDetalhe(base, 'https://pbcastro.com.br/detalhe-lote/3470/1/');
conferir('cidade do "CRI de Curitiba/Pr" (UF minúscula)', [d.cidade, d.estado], ['Curitiba', 'PR']);
conferir('descrição da seção DETALHE DO LOTE', /Rua Anne Frank/.test(d.descricao || ''), true);
conferir('rodapé do leiloeiro fora da descrição', /Jacarezinho/.test(d.descricao || ''), false);
conferir('valores', [d.valor_avaliacao, d.valor_minimo], [9250000, 9250000]);

// RMM (26/10): "situado na cidade de Mariluz-PR" no corpo.
const rmm = base.replace(/localizado na Rua Anne Frank[^<]*Curitiba\/Pr\./, 'situado na cidade de Mariluz-PR, com 450 m².');
const r = parseDetalhe(rmm, 'https://rmmleiloes.com.br/detalhe-lote/1/1/');
conferir('cidade "na cidade de Mariluz-PR"', [r.cidade, r.estado], ['Mariluz', 'PR']);
// Palavra/UF que não é município no IBGE não vira cidade.
const nada = base.replace(/localizado na Rua Anne Frank[^<]*Curitiba\/Pr\./, 'situado no Loteamento Bela Vista-PR.');
const n = parseDetalhe(nada, 'https://rmmleiloes.com.br/detalhe-lote/1/1/');
conferir('sem município do IBGE não chuta', n.cidade, null);

// 24/12: UF por extenso ("CRI de Curitiba/Paraná") e "nesta Capital" em processo do TRT do Paraná (5.09).
const troca = (txt) => parseDetalhe(base.replace(/localizado na Rua Anne Frank[^<]*Curitiba\/Pr\./, txt), 'https://pbcastro.com.br/detalhe-lote/1/1/');
conferir('UF por extenso', troca('conforme matrícula 1 do 4º CRI de Curitiba/Paraná.').cidade, 'Curitiba');
conferir('"nesta Capital" + TRT9', troca('AUTOS: 0000000-68.2015.5.09.0016 no Bairro Santa Cândida, nesta Capital.').cidade, 'Curitiba');
conferir('"nesta Capital" sem processo do TRT9 não chuta', parseDetalhe(base.replace(/localizado na Rua Anne Frank[^<]*Curitiba\/Pr\./, 'no Bairro Centro, nesta Capital.').replace(/\.5\.09\./g, '.8.16.'), 'https://pbcastro.com.br/detalhe-lote/1/1/').cidade, null);
// 24/12: a data só existe no CARTÃO da home. Duas rodadas de hastas: vale a que ainda não terminou.
conferir('duas hastas', datasDoCartao('GARAGEM 1ª HASTA: 02/02/2027 - 11:00 2ª HASTA: 18/02/2027 - 11:00 - 50%', '2026-12-24'), { data_leilao: '2027-02-02', data_leilao_2: '2027-02-18' });
const duas = 'SOBRADO 1ª HASTA: 02/02/2027 2ª HASTA: 16/02/2027 1ª HASTA: 09/03/2027 2ª HASTA: 18/03/2027';
conferir('1ª rodada em aberto', datasDoCartao(duas, '2027-02-10').data_leilao, '2027-02-02');
conferir('1ª rodada vencida → 2ª', datasDoCartao(duas, '2027-02-17').data_leilao, '2027-03-09');
conferir('venda direta com prazo', datasDoCartao('VENDA DIRETA ATÉ O DIA 22/01/2027 às 15:00h!', '2026-12-24'), { data_leilao: '2027-01-22', data_leilao_2: null });
conferir('cartão sem data', datasDoCartao('TERRENO 1.200m²', '2026-12-24'), null);
extrairUrlsDeEvento('<ul class="chamada-leilao"><li><a href=leiloes/9999><img></a><h4>1ª HASTA: 02/02/2099 - 11:00</h4><h4>2ª HASTA: 18/02/2099</h4></li></ul>', 'https://pbcastro.com.br');
const cart = parseDetalhe(base, 'https://pbcastro.com.br/detalhe-lote/9999/1/');
conferir('data do cartão chega ao lote', [cart.data_leilao, cart.data_leilao_2], ['2099-02-02', '2099-02-18']);

console.log(`${falhas ? '✗' : '✓'} softgt-cidade-descricao: ${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
