/** npm run testar:resultado-ljud — resultado do lote na página encerrada (HTTP 410) do Leilões Judiciais. Dados sintéticos. */
import { paginaEncerradaLjud } from '../../api/_resultado-ljud.js';
import { apurarResultadoDoTexto, patchDaApuracao } from '../../api/_resultado-leilao.js';
let falhas = 0;
const ok = (c, m) => { if (c) console.log(`  ✓ ${m}`); else { falhas++; console.log(`  ✗ ${m}`); } };
const U = 'https://www.leiloesjudiciais.com.br/lote/1/222';
const pag = (status, venda, lance, lances, id = 222, corpo = '') => `<div>${corpo}</div><script type="application/json" id="__NUXT_DATA__">${JSON.stringify([
  { lote: 1 }, { lote_id: 2, nm_statuslote: 3, statuslote_id: 4, vl_venda: 5, vl_lance: 6, nu_qtdelances: 7 }, id, status, 4, venda, lance, lances])}</script>`;
const v = apurarResultadoDoTexto(pag('Vendido', '6843', '6843.00', 19), U);
ok(v?.resultado === 'vendido' && v.valor === 6843 && v.lances === 19, 'Vendido → valor e lances');
ok(patchDaApuracao(v, { tabela: 'veiculos_leilao' }).qtd_lances === 19, 'lances chegam ao que é gravado');
ok(apurarResultadoDoTexto(pag('Não Vendido', '0', null, 0), U)?.resultado === 'sem_lance', 'Não Vendido, 0 lances → sem lance');
ok(apurarResultadoDoTexto(pag('Não Vendido', null, '900.00', 2), U) === null, 'Não Vendido COM lance → indeterminado');
ok(apurarResultadoDoTexto(pag('Retirado', null, '900.00', 2), U)?.resultado === 'cancelado', 'Retirado → cancelado');
ok(apurarResultadoDoTexto(pag('Arrematado Não Pago', '900', '900.00', 2), U) === null, 'Arrematado Não Pago → indeterminado');
const ab = apurarResultadoDoTexto(pag('Aberto para Lance', null, null, 0, 222, '1º Encerramento - 01/01/2020 10:00 1º Ciclo - 04/01/2099 15:00 2º Ciclo - 09/01/2099 15:00'), U);
ok(ab?.aberto && ab.novaData.praca1_fim.startsWith('2099-01-04') && ab.novaData.praca2_fim.startsWith('2099-01-09'), 'aberto → datas futuras');
const un = apurarResultadoDoTexto(pag('Aberto para Lance', null, null, 0, 222, 'LEILÃO UNIFICADO 191 lotes Leilão - 18/02/2099 10:00'), U);
ok(un?.novaData?.praca1_fim.startsWith('2099-02-18T10:00') && !un.novaData.praca2_fim, 'aberto com "Leilão - data" → data nova');
const enc = apurarResultadoDoTexto(pag('Aberto para Lance', null, null, 0, 222, 'Leilão - 18/02/2099 10:00 Encerramento - 20/02/2099 10:00'), U);
ok(enc?.novaData?.praca1_fim.startsWith('2099-02-20'), 'Encerramento manda sobre "Leilão -"');
ok(apurarResultadoDoTexto(pag('Vendido', '6843', '6843.00', 19, 999, 'Vendido R$ 6.843,00'), U) === null, 'página de OUTRO lote não vira resultado deste');
ok(paginaEncerradaLjud(pag('Vendido', '1', '1', 1), U) && !paginaEncerradaLjud(pag('Vendido', '1', '1', 1, 999), U) && !paginaEncerradaLjud('<html>Finalizado</html>', U), 'página encerrada só vale com o lote pedido');
ok(!paginaEncerradaLjud(pag('Vendido', '1', '1', 1), 'https://outro.com.br/lote/1/222'), 'outro site não entra');
console.log(falhas ? `\n✗ ${falhas} falha(s)\n` : '\n✓ todos os casos passaram\n');
process.exit(falhas ? 1 : 0);
