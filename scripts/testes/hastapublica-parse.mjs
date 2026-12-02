// HastaPública — página estática do leilão, contra HTML REAL capturado em 28/09 (fixtures/hastapublica-*).
import fs from 'fs';
import { parseLeilaoHasta, montarLoteApiHasta, isoBrasilia, loteAbertoHasta } from '../lib/hastapublica-parse.mjs';
const F = (n) => fs.readFileSync(new URL(`./fixtures/hastapublica-leilao-${n}.html`, import.meta.url), 'utf8');
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const passou = JSON.stringify(a) === JSON.stringify(b); passou ? ok++ : falhas++; if (!passou) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

const um = parseLeilaoHasta(F('1lote'));
eq('18524: leiloeiro é a pessoa, não a vara', um.leiloeiro, 'Euclides Maraschi Junior');
eq('18524: lote 1 com a foto do CDN (não o logo do TJSP)', um.lotes.get('1')?.foto, 'https://s3-sa-east-1.amazonaws.com/cdnhp/content/61fb97c1627c763e9f7d1873d28822f2.jpg');
eq('18524: link do lote', /\/lote\/104791\//.test(um.lotes.get('1')?.urlLote || ''), true);

const v = parseLeilaoHasta(F('varios'));
eq('18232: 4 lotes, numerados', [...v.lotes.keys()], ['1', '2', '3', '4']);
eq('18232: cada lote com foto própria (nenhuma repetida)', new Set([...v.lotes.values()].map((l) => l.foto)).size, 4);
eq('18232: lote 1 = foto e link do Peruíbe', [v.lotes.get('1').foto.endsWith('bf377d4d3db5800d1aeaa0eab45a8657.jpg'), /\/lote\/104242\//.test(v.lotes.get('1').urlLote)], [true, true]);

const s = parseLeilaoHasta(F('sem-foto'));
eq('18494: nopicfull.png NÃO vira foto', s.lotes.get('1')?.foto, null);
eq('18494: leiloeiro', s.leiloeiro, 'Silvia Barros');
eq('HTML vazio não quebra', parseLeilaoHasta('').lotes.size, 0);

// 03/11 — o lote inteiro pela página fixa (o painel não renderizou em 88 de 180 leilões em 02/11).
const l1 = um.lotes.get('1');
eq('18524: valor da praça VIGENTE (o par 1ª/2ª comentado é ignorado)', l1.valorTxt, '388.750,00');
eq('18524: status, data do lote e Cidade/UF do cartão', [l1.status, l1.dataLote, l1.cidadeUf], ['Ativo', '2026-10-29T14:30:00-03:00', 'Barueri/SP']);
eq('18524: título do lote', l1.titulo.length > 10 && !/<|Barueri\/SP<br/.test(l1.titulo), true);
eq('18524: cabeçalho judicial + encerramento das duas praças', [um.judicial, um.praca1, um.praca2], [true, '2026-10-29T14:30:00-03:00', '2026-11-18T14:30:00-03:00']);
eq('18232: praça única vira praca1, sem praca2', [v.praca1, v.praca2], ['2026-10-02T17:00:00-03:00', undefined]);
eq('18232: vara e Cidade/UF do leilão pelo cabeçalho', [v.varaComarca, v.cidadeLeilao, v.ufLeilao], ['Alienação Particular - TRT 15ª Região de Araraquara/SP', 'Araraquara', 'SP']);
eq('18232: lote 2 — valor da praça única e título próprio', [v.lotes.get('2').valorTxt, /lote 10/.test(v.lotes.get('2').titulo)], ['39.000,00', true]);
eq('18494: Cidade/UF fora do padrão chega crua (quem decide é o coletor)', s.lotes.get('1').cidadeUf, 'BRASÍLIA-DF /DF');

// 02/12 — SITE NOVO: lotes pela API JSON (o coletor gravou 0 de 28/11 a 02/12 procurando /leilao/painel/).
const API = JSON.parse(fs.readFileSync(new URL('./fixtures/hastapublica-api.json', import.meta.url), 'utf8'));
const RE_IMOVEL = /im[óo]vel|terreno|apartamento|\bcasa\b|s[íi]tio|ch[áa]cara|fazenda|galp[ãa]o|sala comercial|\bloja\b|[áa]rea constru|direitos?\s+d[eo]\s+im[óo]vel/i;
const ehImovel = (t) => RE_IMOVEL.test(t);
const [agMapfre, agMatao] = API.agenda;
const lm = (ag, i, det = true) => { const lote = API.lotes[ag.id_leilao][i]; return montarLoteApiHasta({ leilao: ag, lote, detalhe: det ? API.detalhes[lote.id] || null : null, ehImovel }); };

const mapfre1 = lm(agMapfre, 0).row;
eq('API 18726/1: MESMO fonte_id do banco (não duplica o acervo)', mapfre1.fonte_id, 'hastapublica_18726_1');
eq('API 18726/1: valor = valor_inicial (R$ 180 mil, o que o banco tem), não o valor_praca1 de 1,8 mi', mapfre1.valor_minimo, 180000);
eq('API 18726/1: data no horário de Brasília, igual ao banco', mapfre1.data_leilao, '2026-12-10T10:00:00-03:00');
eq('API 18726/1: foto no mesmo CDN do banco', mapfre1.link_foto, 'https://s3-sa-east-1.amazonaws.com/cdnhp/content/66b798c0cd54ec71aa4b4ccefb49d339.jpg');
eq('API 18726/1: cidade/UF do lote, extrajudicial, leiloeiro é a pessoa', [mapfre1.cidade, mapfre1.estado, mapfre1.modalidade, mapfre1.leiloeiro], ['Canoas', 'RS', 'extrajudicial', 'Euclides Maraschi Junior']);
eq('API 18726/1: endereço do detalhe sem o " - " pendurado', mapfre1.endereco, 'Rua Pedro José Zanetti 406 - Condomínio Jardim Baviera - Bairro Igara de Canoas');
eq('API 18726/1: descrição longa (matrícula) entra; ônus "NI" e processo de zeros não', [/matrículas 89840/.test(mapfre1.descricao), /Ônus|Processo/.test(mapfre1.descricao)], [true, false]);
eq('API 18726/1: link do lote no formato novo', mapfre1.url_lote, 'https://hastapublica.com.br/lote/105141/apartamento-area-privativa-39-69m-e-garagem-condominio-jardim-baviera-canoas-rs');

const matao = lm(agMatao, 0).row;
eq('API 18547: 2ª praça → valor da 2ª (304 mil) e data da praça ATUAL', [matao.valor_minimo, matao.data_leilao], [304396.72, '2026-12-02T13:30:00-03:00']);
eq('API 18547: judicial, avaliação e ônus/processo na descrição', [matao.modalidade, matao.valor_avaliacao, /Ônus: PENHORA/.test(matao.descricao), /Processo: 1002339/.test(matao.descricao)], ['judicial', 507327.87, true, true]);
eq('API: lote sem detalhe ainda sai (detalhe é complemento, não porteira)', lm(agMapfre, 1, false).row?.fonte_id, 'hastapublica_18726_3');
eq('API: veículo fica fora COM motivo', lm(agMapfre, 2), { fora: 'não é imóvel' });
eq('API: lote vendido fica fora COM motivo', lm(agMapfre, 3), { fora: 'status Vendido' });
const sub = (n) => montarLoteApiHasta({ leilao: agMapfre, lote: { ...API.lotes['18726'][0], lote: 1, sub_lote: n }, ehImovel }).row.fonte_id;
eq('API: sub-lote 1 = número puro (banco tem 18702_1); 2º em diante com sufixo', [sub(0), sub(1), sub(2)], ['hastapublica_18726_1', 'hastapublica_18726_1', 'hastapublica_18726_1-2']);
eq('API: leilão sustado fica fora', loteAbertoHasta({ status_lote: 'Sustado', status_efetivo: 'sustado' }), false);
eq('API: isoBrasilia inválida → null', [isoBrasilia(null), isoBrasilia('lixo')], [null, null]);
eq('API: "Aguarda Início" é aberto; vendido não', [loteAbertoHasta({ status_lote: 'Aguardando início' }), loteAbertoHasta({ status_lote: 'Ativo', status_efetivo: 'vendido' })], [true, false]);

console.log(`${falhas ? '✗' : '✓'} hastapublica-parse: ${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
