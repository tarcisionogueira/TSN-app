// TRIACCA (Lara Forster e Alexsandro Leilões, RS — 30/10) — páginas reais (sem <script>/<style>), charset MISTO
// (declarado iso-8859-1, corpo em UTF-8, bytes Latin-1 soltos no <head>):
//   home-lara: 14 bens (imóvel, veículo e máquina juntos); home-alexsandro: só um lote de TESTE;
//   terreno: aberto, já com lance (R$ 27.500), praças 17/12; 0399casa: "Bem não disponível para leilão" (suspenso).
import fs from 'fs';
import { TENANTS, extrairUrlsDeLote, parseDetalhe, montarRow, checarQualidade } from '../lib/triacca-parse.mjs';
const ler = (n) => fs.readFileSync(new URL(`./fixtures/triacca-${n}.html`, import.meta.url), 'utf8');
const T = TENANTS.laraforster;
const U = (s) => `${T.base}/leilao-virtual/${s}`;
const HOJE = new Date('2026-10-30T12:00:00-03:00');
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const passou = JSON.stringify(a) === JSON.stringify(b); passou ? ok++ : falhas++; if (!passou) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

const lara = extrairUrlsDeLote(ler('home-lara'), T.base);
eq('home Lara: 5 bens (veículos e máquinas fora pelo slug), url absoluta', [lara.size, lara.get('terreno-getlio-vargasrs')], [5, U('terreno-getlio-vargasrs')]);
eq('home Alexsandro: lote de teste fora', extrairUrlsDeLote(ler('home-alexsandro'), TENANTS.alexsandro.base).size, 0);

const d = parseDetalhe(ler('lote-terreno'), U('terreno-getlio-vargasrs'), { tenant: T, agora: HOJE });
const r = montarRow(U('terreno-getlio-vargasrs'), d, T);
eq('terreno: título do <title> (Leil�es com byte solto) e cidade "Getúlio Vargas-RS"', [r.titulo, r.cidade, r.estado], ['Terreno Getúlio Vargas/RS', 'Getúlio Vargas', 'RS']);
eq('terreno: último lance vira o piso, sem avaliação na página', [r.valor_minimo, r.valor_avaliacao], [27500, 0]);
eq('terreno: praças 17/12, aberto, judicial', [r.data_leilao, r.data_leilao_2, d.encerrado, r.modalidade], ['2026-12-17T14:30:00-03:00', '2026-12-17T18:30:00-03:00', false, 'judicial']);
eq('terreno: 300 m², matrícula 11.051 e PDF da matrícula', [r.area_m2, r.numero_matricula, /arquivos\/matriculas\/.+\.pdf$/.test(r.link_matricula)], [300, '11.051', true]);
eq('terreno: foto original absoluta', /^https:\/\/leiloeslaraforster\.com\.br\/fotos\/produtos\/originais\//.test(r.link_foto), true);
eq('terreno: passa na qualidade', checarQualidade(r, { estrito: false }).descartar, false);

const d2 = parseDetalhe(ler('lote-0399casa'), U('leilo-0399casa'), { tenant: T, agora: HOJE });
eq('0399: "Bem não disponível" = encerrado, avaliação lida', [d2.encerrado, d2.valor_avaliacao], [true, 417500]);
eq('0399: edital em PDF', /fotos\/editais\/.+\.pdf$/.test(d2.link_edital), true);

eq('sem praças → null', parseDetalhe('<title>X / Y</title><body>nada</body>', U('x'), { tenant: T }), null);

// 13/12 — Alexsandro: 1ª praça "00/00/0000" (sem data), 2ª em 08/01/2027. Antes: data "0000-00-00" e o lote único da
// fonte descartado; o piso tem de ser o valor da segunda praça.
{
  const A = TENANTS.alexsandro;
  const pg = `<title>Alexsandro Pereira Leiloeiro Oficial / Proposta para aquisição de área de 11ha no Lago em São Chico</title><body>
    TRIACCA Design Digital Venda Direta praça voltar <span class="data_leilao">1ª praça<b>00/00/0000 00:00:00</b></span>
    <span class="data_leilao">2ª praça<b>08/01/2027 16:00:00</b></span>
    <div class="ultimolance"> <div class="ultimo"> <p> avaliação: <span class="alvo_preco">R$ 5.750.000,00</span> </p> </div>
    <div class="ultimo"> <p> <i class="alvo_label">segunda praça:</i> <span class="alvo_preco alvo_preco_2">R$ 3.750.000,00</span> </p> </div> </div>
    5001240-75.2020.8.21.0066/RS ÁREA DE TERRAS DE 111.258,50 M² em São Francisco de Paula/RS</body>`;
  const d = parseDetalhe(pg, `${A.base}/leilao-virtual/proposta`, { tenant: A, agora: HOJE });
  eq('praça sem data: vale a 2ª', d?.data_leilao, '2027-01-08T16:00:00-03:00');
  eq('praça sem data: sem 2ª data', d?.data_leilao_2, null);
  eq('praça sem data: piso = segunda praça', d?.valor_minimo, 3750000);
  eq('praça sem data: avaliação', d?.valor_avaliacao, 5750000);
}

console.log(falhas ? `\n${falhas} falha(s), ${ok} ok` : `✓ triacca-parse: ${ok}/${ok} asserções`);
if (falhas) process.exit(1);
