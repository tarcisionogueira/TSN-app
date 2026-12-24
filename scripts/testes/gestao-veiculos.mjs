// VEÍCULOS DA GESTÃO DE LEILÕES e a LISTA NOVA DA FIDALGO (24/12). HTML nos desenhos reais, com pessoas, placas e chassis
// trocados. Prova:
//   1. no clássico a CATEGORIA manda (móvel de stand que cita "motor" não vira carro) e o encerrado sai;
//   2. na grade só entra título que diz que é veículo (o cavalo de corrida que virou carro);
//   3. Vinco/SFrazão/WLeilões = um id só; sem data ou com praça vencida não grava;
//   4. Fidalgo: cards por POST com a sessão da página, todas as páginas, por categoria; recusa vira erro, não lista vazia.
import assert from 'node:assert/strict';
import { idVeiculoGestao, pracasDoEvento, tituloDaDescricao, localDoVeiculo, brutoClassico, brutoGrade, brutoFidalgo, veiculoDaGestao } from '../lib/gestao-veiculos.mjs';
import { listaPorPost, classeDaCategoria, cardsDaLista, fichaDoLote, comoCardPadrao, carregarLista, FECHADO } from '../lib/gestao-fidalgo.mjs';
import { parseCardPadrao } from '../lib/gestao-padrao.mjs';

const hoje = '2026-12-24';

// 1. clássico
const classico = (cat, desc, st = 'Aberto') => ({ idLote: '900', html: `<div><span>CATEGORIA: </span>${cat}<span id="st900">${st}</span> Descrição do lote: ${desc} Avaliação: R$ 20.000,00 Inicial: R$ 10.000,00</div>` });
assert.ok(brutoClassico(classico('Veículos', 'marca/modelo GM/Celta, ano/modelo 2002/2002')));
assert.equal(brutoClassico(classico('Móveis', 'Balcão com motor e peças')), null, 'a categoria manda');
assert.equal(brutoClassico(classico('Veículos', 'marca/modelo GM/Celta', 'Arrematado')), null);
assert.equal(brutoClassico(classico('Veículos', 'x')).valor_minimo, 10000);

// 2. grade
const grade = (t) => ({ idLote: '7', html: `<img class="lote-miniatura" alt="${t}"><p>Avaliação: R$ 30.000,00 Lance mínimo: R$ 15.000,00</p>` });
assert.equal(brutoGrade(grade('Cavalo Famous Apollo Lane - Tremembé/SP')), null, 'cavalo de corrida não é carro');
assert.equal(brutoGrade(grade('Veículo Fiat Doblo ADV 1.8 Flex 2013 - Penápolis/SP')).valor_minimo, 15000);

// 3. id, praças, texto e linha final
assert.equal(idVeiculoGestao('vincoleiloes.com.br', 1), idVeiculoGestao('www.wleiloes.com.br', 1));
assert.notEqual(idVeiculoGestao('vincoleiloes.com.br', 1), idVeiculoGestao('lancetotal.com.br', 1));
assert.deepEqual(pracasDoEvento('Encerramento: 11/Mar/2027 às 10h Encerramento: 31/03/2027 às 10h'), ['2027-03-11', '2027-03-31']);
assert.deepEqual(pracasDoEvento('Data: 22/Out/2026'), ['2026-10-22']);
assert.equal(tituloDaDescricao('MARCA/MODELO: M.BENZ/OF 1318, PLACA: AAA1234, ANO FAB/MOD: 1990/1991, COR: BEGE'), 'M.BENZ/OF 1318 1990/1991');
assert.deepEqual(localDoVeiculo('', 'placa DIZ 1320/SP. Localização do bem: Rua A, 10 - Centro - Registro/SP'), { cidade: 'Registro', estado: 'SP' });
const bruto = { titulo: 'VW/FOX 1.0 2010/2010 - Paulínia/SP', descricao: 'Veículo VW/Fox 1.0, placa AAA 1234, chassi nº 9BWZZZ30ZJT000001, ano/modelo 2010/2010, em regular estado de conservação e funcionamento.', valor_minimo: 9000, valor_avaliacao: 18000 };
const ctx = { dominio: 'vincoleiloes.com.br', pracas: ['2027-01-20', '2027-02-04'], judicial: true, leiloeiro: 'Vinco' };
const { row } = veiculoDaGestao(bruto, { idLote: '10840', html: '' }, ctx, { hoje });
assert.equal(row.fonte_id, 'gestaoleiloes_veic_sfrazao_10840');
assert.equal(row.placa, 'AAA1234');
assert.equal(row.marca, 'VOLKSWAGEN');
assert.equal(row.cidade, 'Paulínia');
assert.match(String(row.data_leilao), /^2027-01-20/);
assert.equal(veiculoDaGestao(bruto, { idLote: '1', html: '' }, { ...ctx, pracas: ['2026-10-01'] }, { hoje }).motivo, 'encerrado');
assert.equal(veiculoDaGestao(bruto, { idLote: '1', html: '' }, { ...ctx, pracas: [] }, { hoje }).motivo, 'sem data do leilão');

// 4. Fidalgo
assert.ok(listaPorPost('www.fidalgoleiloes.com.br', '<p>Nenhum bem listado</p><script>carregarFiltro()</script>'));
assert.ok(!listaPorPost('lancetotal.com.br', 'Nenhum bem listado carregarFiltro'));
const CLASSES = [['VEÍCULOS - MOTOCICLETAS ', 'veiculo'], ['DMI - VEICULOS COM DOCUMENTO', 'veiculo'], ['IMÓVEIS RURAIS', 'imovel'], ['(PGFN) - GLEBAS OU TERRENOS ', 'imovel'],
  ['(PGFN) - IMÓVEIS COMERCIAIS', 'imovel'], ['MÓVEIS', null], ['ELETRODOMÉSTICOS', null], ['MÁQUINAS', null]];
for (const [n, c] of CLASSES) assert.equal(classeDaCategoria(n), c, n);
const LOCAL = 'RUA A, 10 - CENTRO - ITUPEVA/SP';
const carta = (id, txt, valor, st = 'Em leilão') => `<div class="col-md-6 col-lg-4 mb-4"><img src='sishp/leilao/1/fotos/${id}_01.jpg'><div class="loteCartaBens"><div class="pt-1"><b>Processo: </b>P1</div>`
  + `<div class="mb-2" style="height: 50px;"><b>Local: </b><a href="#">${LOCAL}</a></div><div style="height: 50px;">${txt}</div><div class="loteCartaInicial">Lance inicial<br>R$ ${valor}</div>`
  + `<div id="st${id}" class="loteCartaStatus">${st}</div><div onClick="goTo('lote.php?idLote=${id}');">Mais detalhes</div></div></div>`;
const [c] = cardsDaLista(carta(50, 'Imóvel 800m²', '421.104,19'));
assert.deepEqual([c.idLote, c.texto, c.valor, c.local, c.status, c.proposta], ['50', 'Imóvel 800m²', 421104.19, LOCAL, 'Em leilão', false]);
assert.ok(FECHADO.test('Encerrado') && FECHADO.test('Retirado') && !FECHADO.test('Aberto para lances'));
const pagina = (desc, valor) => `<h2 class="h5 font-weight-bold pl-1"></h2><img src="sishp/leilao/1/fotos/50_01.jpg" class="d"><article class="well-background"><div class="text-justify lote-detalhe-descricao"><div>${desc}`
  + `<div><strong>Local do(s) bem(ns):</strong><span><a>${LOCAL}</a></span></div><div><strong>Lance inicial: R$${valor}</strong></div></div></div></article>`;
const f = fichaDoLote(pagina('<b>DESCRIÇÃO DO BEM:</b> Terreno com 800,00m², Matrícula 1.234. VALOR DE AVALIAÇÃO: R$842.208,38', '421.104,19'));
assert.equal(f.local, LOCAL);
assert.equal(f.valor, 421104.19);
assert.equal(f.avaliacao, 842208.38);
assert.match(f.descricao, /^Terreno com 800,00m²/);
assert.equal(fichaDoLote('<html>bloqueado</html>'), null);
const im = parseCardPadrao(comoCardPadrao(c, f), { dominio: 'www.fidalgoleiloes.com.br', idLeilao: '1', leiloeiro: 'Fidalgo', htmlEvento: '', data_leilao: '2027-01-20' });
assert.deepEqual([im.fonte_id, im.cidade, im.estado, im.valor_minimo], ['gestao_fidalgoleiloes_50', 'Itupeva', 'SP', 421104.19]);
const cardOnibus = { ...cardsDaLista(carta(60, 'MARCA/MODELO: M.BENZ/OF 1318, PLACA: AAA1', '38.000,00'))[0], categoria: 'VEÍCULOS - ÔNIBUS' };
const fichaOnibus = fichaDoLote(pagina('MARCA/MODELO: M.BENZ/OF 1318, PLACA: AAA1234, ANO FAB/MOD: 1990/1990, COR: BEGE, COMBUSTÍVEL: DIESEL. Vendido no estado em que se encontra.', '38.000,00'));
const ov = veiculoDaGestao(brutoFidalgo(cardOnibus, fichaOnibus), { idLote: '60', html: '' }, { dominio: 'www.fidalgoleiloes.com.br', pracas: ['2027-01-20'] }, { hoje }).row;
assert.deepEqual([ov.fonte_id, ov.marca, ov.modelo, ov.tipo_veiculo], ['gestaoleiloes_veic_fidalgo_60', 'MERCEDES-BENZ', 'OF 1318', 'onibus']);

// rede simulada: 25 veículos em 2 páginas + 1 móvel que nem é pedido
const pedidos = [];
const rede = (quebra) => async (url, o = {}) => {
  if (!o.method) return { ok: true, headers: { getSetCookie: () => ['PHPSESSID=x; path=/'] }, text: async () => '<input type="hidden" name="search" value="TOK">' };
  const b = Object.fromEntries(o.body);
  pedidos.push(b);
  assert.equal(b.search, 'TOK');
  assert.equal(o.headers.Cookie, 'PHPSESSID=x');
  if (quebra) return { ok: true, text: async () => '<html>página inteira</html>' };
  if (b.action === '0') return { ok: true, text: async () => JSON.stringify({ categoria: [{ id: 1, nome: 'VEÍCULOS', total: '25' }, { id: 2, nome: 'MÓVEIS', total: '1' }] }) };
  const ids = Array.from({ length: 25 }, (_, i) => 100 + i).slice((b.pagina - 1) * 24, b.pagina * 24);
  return { ok: true, text: async () => JSON.stringify({ sucesso: { conteudo: ids.map((i) => carta(i, 'FIAT UNO', '1.000,00')).join('') } }) };
};
const l = await carregarLista('1', { fetchImpl: rede(false), pausaMs: 0 });
assert.equal(l.cards.length, 25);
assert.equal(l.declarados, 25);
assert.equal(l.cards[0].classe, 'veiculo');
assert.ok(!pedidos.some((p) => p['categoria[]'] === '2'), 'móvel não é pedido');
await assert.rejects(carregarLista('1', { fetchImpl: rede(true), pausaMs: 0 }), /não veio em JSON/);
console.log('✅ gestao-veiculos ok');
