// Alfa, Gestão (card), Pecini/PW (rótulo) e LeilãoPro (corpo): descrição e edital que o site publica (23/12). HTML mínimo, dados fictícios.
import { descricaoDoLote } from '../lib/alfa-parse.mjs';
import { descricaoDoCard } from '../lib/gestao-descricao.mjs';
import { rotuloDoDocumento, chaveDoDocumento } from '../lib/pecini-docs.mjs';
import { descricaoDoCorpo, parseDetalhe, TENANTS } from '../lib/leilaopro-parse.mjs';
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

const alfa = descricaoDoLote('<lote-descricao-header data-vue></lote-descricao-header> <div class="content"><h2>Casa em Cidade</h2><p>Situada na Rua Exemplo, n&ordm; 10, com 100m&sup2; de terreno e matr&iacute;cula 123.</p></div><lote-status data-vue></lote-status><p>Rodapé</p>');
eq('ALFA: texto do leiloeiro, sem tags nem rodapé', alfa, 'Casa em Cidade\nSituada na Rua Exemplo, nº 10, com 100m² de terreno e matrícula 123.');
eq('ALFA: sem os marcos → null', descricaoDoLote('<div class="content">Casa em Cidade com matrícula 123 e mais texto do que sessenta letras</div>'), null);

const card = descricaoDoCard('<div class="lote-descricao">\n<p class="text-justify"><b>ID1 CIDADE (RS)</b><br><b>Descri&ccedil;&atilde;o legal: </b>Im&oacute;vel Urbano: pr&eacute;dio na Rua Exemplo, 10.</p></div><p>Lance</p>');
eq('GESTAO: "Descrição legal" do card', card, 'ID1 CIDADE (RS)\nDescrição legal: Imóvel Urbano: prédio na Rua Exemplo, 10.');
eq('GESTAO: card sem o bloco → null', descricaoDoCard('<p>Lance inicial</p>'), null);

const li = '<ul><li class="dg-lote-documentos-downloads__item ">Edital do Leil&#xE3;o<a href="/previewleilao/1/ab.pdf"><span>Visualizar</span></a><a href="/downloadleilao/1/ab.pdf">Baixar</a></li></ul><a href="/x.pdf">Baixar</a>';
const em = (href) => li.indexOf(`<a href="${href}`);
eq('PW: link genérico recebe o nome do item', [rotuloDoDocumento(li, em('/previewleilao'), '<span>Visualizar</span>'), rotuloDoDocumento(li, em('/downloadleilao'), 'Baixar')], ['Edital do Leilão', 'Edital do Leilão']);
eq('PW: link com nome próprio não muda', rotuloDoDocumento(li, em('/previewleilao'), 'Matr&#xED;cula'), 'Matrícula');
eq('PW: link fora do item não herda o nome', rotuloDoDocumento(li, em('/x.pdf'), 'Baixar'), 'Baixar');
eq('PW: preview e download do mesmo arquivo = 1 documento', chaveDoDocumento('https://s/previewleilao/1/ab.pdf') === chaveDoDocumento('https://s/downloadleilao/1/ab.pdf?x=1'), true);
eq('PW: arquivos diferentes não se confundem', chaveDoDocumento('https://s/previewleilao/1/ab.pdf') === chaveDoDocumento('https://s/previewleilao/1/cd.pdf'), false);

const pagina = (texto) => `<head><meta property="og:title" content="Terreno de 656m², Rua Exemplo, Centro - Joaçaba/SC"><meta property="og:description" content="Terreno de 656m², Rua Exemplo, Centro - Joaçaba/SC."></head><body>
<button>DESCRIÇÃO <i>keyboard_arrow_down</i></button><div><p>${texto}</p></div><button>OBSERVAÇÕES <i>keyboard_arrow_down</i></button><div>Visitas com agendamento prévio.</div><button>LOCALIZAÇÃO / MAPA</button></body>`;
const cheio = 'Terreno urbano na Rua Exemplo, sem número, matrícula 4.535 do Registro de Imóveis, com 656m², confrontando ao norte com o lote 2.';
eq('LEILAOPRO: descrição + observações', descricaoDoCorpo(pagina(cheio)), `${cheio}\nObservações: Visitas com agendamento prévio.`);
const U = 'https://www.hastapublica.lel.br/leilao/x/lote_id/1', T = TENANTS.hastapublicalel;
eq('LEILAOPRO: ligado no tenant', parseDetalhe(pagina(cheio), U, { tenant: T }).descricao.startsWith(cheio), true);
eq('LEILAOPRO: tenant sem a chave segue no og:description', parseDetalhe(pagina(cheio), U, { tenant: TENANTS.leffa }).descricao.includes('confrontando'), false);
eq('LEILAOPRO: texto que acionaria fração ideal fica no curto', parseDetalhe(pagina('Fração ideal de 50% do terreno urbano na Rua Exemplo, matrícula 4.535, com 656m² no total.'), U, { tenant: T }).descricao.includes('Fração'), false);

console.log(falhas ? `\n${falhas} falha(s), ${ok} ok` : `✓ ${ok}/${ok} asserções`);
if (falhas) process.exit(1);
