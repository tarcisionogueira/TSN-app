/**
 * npm run testar:datas-ljud — datas da LJUD (leiloesjudiciais.com.br) em api/enriquecer-lote.js.
 * Trechos das páginas REAIS do recon de 24/09 (lotes 99869/218709 e 99855/218651). O genérico dava
 * início = HOJE (data escondida no HTML) e fim = um "Ciclo" de venda posterior.
 */
import { extrairDatasLeilao } from '../../api/enriquecer-lote.js';

let falhas = 0;
const ok = (c, m) => { if (c) console.log(`  ✓ ${m}`); else { falhas++; console.log(`  ✗ ${m}`); } };
const pagina = (corpo) => `<html><head><link rel="canonical" href="https://www.leiloesjudiciais.com.br/lote/1/2"><script>var agora="24/09/2026 15:56";</script></head><body>${corpo}</body></html>`;

const duas = extrairDatasLeilao(pagina('Condições de venda 3 lote(s) em BA 1º Encerramento - 13/10/2099 11:00 2º Encerramento - 20/10/2099 11:00 Venda direta 1º Ciclo - 04/11/2099 16:00 2º Ciclo - 19/11/2099 16:00 3º Ciclo - 04/12/2099 16:00'));
ok(duas.inicio === '2099-10-13', `início = 1º encerramento (${duas.inicio})`);
ok(duas.fim === '2099-10-20T14:00:00.000Z', `fim = 2º encerramento, não o ciclo (${duas.fim})`);

const uma = extrairDatasLeilao(pagina('15 lote(s) em RJ Encerramento - 30/09/2099 10:00 voltar para o leilão'));
ok(uma.inicio === '2099-09-30' && uma.fim === null, `encerramento único → início, sem 2ª praça (${uma.inicio} / ${uma.fim})`);

const passada = extrairDatasLeilao(pagina('1º Encerramento - 13/08/2020 11:00 2º Encerramento - 20/08/2020 11:00'));
ok(passada.encerradaEm === '2020-08-20' && passada.inicio === null, 'datas passadas → encerradaEm (a última praça)');

// 22/12 (lote 104247/235598, Andaraí/RJ): praças vencidas e venda direta em ciclos futuros → lote aberto.
const ciclo = extrairDatasLeilao(pagina('2 lote(s) em RJ 1º Encerramento - 11/12/2020 15:00 2º Encerramento - 11/12/2020 17:15 1º Ciclo - 08/01/2099 16:00 2º Ciclo - 11/01/2099 16:00 3º Ciclo - 25/01/2099 16:00 4º Ciclo - 10/02/2099 16:00 voltar para o leilão'));
ok(ciclo.encerradaEm === null && ciclo.inicio === '2099-01-08' && ciclo.fim === '2099-02-10T19:00:00.000Z', `praças vencidas + ciclo futuro → próximo ciclo / último ciclo (${ciclo.inicio} / ${ciclo.fim} / ${ciclo.encerradaEm})`);
const cicloVencido = extrairDatasLeilao(pagina('1º Encerramento - 11/12/2020 15:00 2º Encerramento - 11/12/2020 17:15 1º Ciclo - 08/01/2021 16:00 2º Ciclo - 11/01/2021 16:00'));
ok(cicloVencido.encerradaEm === '2020-12-11' && cicloVencido.inicio === null, 'praças e ciclos vencidos → encerradaEm (como antes)');

ok(extrairDatasLeilao(pagina('sem rótulo nenhum 24/09/2026')).inicio === null, 'sem rótulo → nada (não cai no genérico)');

// 07/10 (99369/217021): leilão unificado do TRT-2 — a página diz "Leilão - 03/11/2026 10:00", sem "Encerramento".
const tlt = extrairDatasLeilao(pagina('710ª LEILÃO JUDICIAL UNIFICADO 143 lote(s) em RJ SP Leilão - 03/11/2099 10:00 voltar para o leilão'));
ok(tlt.inicio === '2099-11-03' && tlt.fim === null, `"Leilão - dd/mm" → início, praça única (${tlt.inicio} / ${tlt.fim})`);
const ambos = extrairDatasLeilao(pagina('1º Leilão - 01/10/2099 10:00 1º Encerramento - 13/10/2099 11:00 2º Encerramento - 20/10/2099 11:00'));
ok(ambos.inicio === '2099-10-13', `Encerramento tem precedência sobre "Leilão -" (${ambos.inicio})`);

// 24/12: venda só em ciclos (com e sem número) e pregão que só anuncia a abertura.
const soCiclo = extrairDatasLeilao(pagina('1 lote(s) em SP Ciclo - 11/03/2099 10:00 voltar para o leilão'));
ok(soCiclo.inicio === '2099-03-11' && soCiclo.fim === null, `"Ciclo -" sem número e sem praça (${soCiclo.inicio})`);
const ciclos2 = extrairDatasLeilao(pagina('1º Ciclo - 25/01/2099 10:00 2º Ciclo - 29/01/2099 10:00'));
ok(ciclos2.inicio === '2099-01-25' && ciclos2.fim === '2099-01-29T13:00:00.000Z', `só ciclos → próximo e último (${ciclos2.inicio} / ${ciclos2.fim})`);
const abre = extrairDatasLeilao(pagina('24 lote(s) em MT Abertura - 14/01/2099 09:00 voltar para o leilão'));
ok(abre.inicio === '2099-01-14' && abre.fim === null, `só "Abertura -" futura (${abre.inicio})`);
const abriu = extrairDatasLeilao(pagina('24 lote(s) em MT Abertura - 14/01/2020 09:00'));
ok(!abriu.inicio && !abriu.encerradaEm, 'abertura passada não encerra o lote');
const abreEnc = extrairDatasLeilao(pagina('Abertura - 14/01/2099 09:00 Encerramento - 20/01/2099 09:00'));
ok(abreEnc.inicio === '2099-01-20', 'Encerramento manda sobre Abertura');

console.log(falhas ? `\n✗ ${falhas} falha(s)\n` : '\n✓ todos os casos passaram\n');
process.exit(falhas ? 1 : 0);
