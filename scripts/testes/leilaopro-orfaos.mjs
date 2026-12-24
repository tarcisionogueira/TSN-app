// Lote publicado sem categoria no LeilãoPro (24/12). Páginas sintéticas.
import { leiloesProximos, lotesSemCategoria, tipoPeloTitulo, titulosDosLotes } from '../lib/leilaopro-orfaos.mjs';
import { cidadeDoTituloSemBarra, cidadeDoCorpo, tituloNaoEhImovel } from '../lib/leilaopro-parse.mjs';
import { ehVeiculoInteiro, veiculoDoLote } from '../lib/veiculo-do-lote.mjs';
let falhas = 0; const ok = (nome, c, v) => { if (c) console.log(`ok  ${nome}`); else { falhas++; console.log(`XX  ${nome}`, v ?? ''); } };
const cartao = (slug, n) => `<div class="card-vertical"><a href="https://x.com.br/leilao/${slug}/lotes/lista"><img></a><span>${n}</span> ${n === 1 ? 'LOTE' : 'LOTES'} <a href="/leilao/${slug}/planilha">Planilha</a><a href="/leilao/${slug}/lotes/lista">Ver Lotes</a></div>`;
const menu = ['imoveis', 'veiculos', 'maquinas'].map((c) => `<a href="/leilao/lotes/${c}">${c}</a>`).join('');
const lote = (slug, id) => `<a href="/leilao/${slug}/lote_id/${id}">Detalhes</a>`;
const site = {
  '/leilao/proximos': menu + cartao('prefeitura', 3) + cartao('so-imovel', 1) + cartao('leilao-teste-01-01', 1) + cartao('pgfn', 1),
  '/leilao/lotes/veiculos': lote('prefeitura', 11),
  '/leilao/lotes/maquinas': lote('prefeitura', 12) + '<a href="?page_a=2">2</a>',
  '/leilao/lotes/maquinas?page_a=2': lote('outro', 13),
  '/leilao/prefeitura/lotes/lista': lote('prefeitura', 11) + lote('prefeitura', 12) + lote('prefeitura', 14),
  '/leilao/pgfn/lotes/lista': lote('pgfn', 20) + '<a href="https://comprei.pgfn.gov.br/anuncio/detalhe/1">lance</a>',
};
const tenant = { fonte: 'X', base: 'https://x.com.br' };
const rodar = async (s, urls) => { const pedidos = []; const r = await lotesSemCategoria(async (u, o) => { const c = u.replace(tenant.base, ''); pedidos.push(c); if (!o?.semBD) throw new Error('usou via paga'); return { html: s[c] ?? null }; }, tenant, urls, { lidas: ['/leilao/lotes/imoveis'] }); return { ...r, pedidos }; };

const l = leiloesProximos(site['/leilao/proximos']);
ok('lê o número de lotes de cada leilão e ignora o de teste', l.get('prefeitura') === 3 && l.get('so-imovel') === 1 && l.size === 3, [...l]);

const imoveis = new Map([['1', 'https://x.com.br/leilao/so-imovel/lote_id/1']]);
let r = await rodar(site, imoveis);
ok('só o lote que não está em categoria nenhuma entra', [...r.extras.keys()].join() === '14', [...r.extras]);
ok('leilão completo não é aberto; categoria já lida não é relida', !r.pedidos.includes('/leilao/so-imovel/lotes/lista') && !r.pedidos.includes('/leilao/lotes/imoveis'), r.pedidos);
ok('leilão da PGFN (Comprei) fica fora', !r.extras.has('20') && r.falha === null, r.falha);

r = await rodar({ '/leilao/proximos': cartao('so-imovel', 1) }, imoveis);
ok('tudo categorizado: um pedido só', r.pedidos.length === 1 && !r.extras.size, r.pedidos);

r = await rodar({ ...site, '/leilao/lotes/maquinas': null }, imoveis);
ok('categoria que não abre não inventa lote sem categoria', !r.extras.size && /maquinas/.test(r.falha), r);
r = await rodar({}, imoveis);
ok('página de próximos fora do ar vira lista incompleta', /não abriu/.test(r.falha), r);
const foto = (slug, id, t) => `<a href="/leilao/${slug}/lote_id/${id}"><img alt="LOTE 001 - ${t}"></a><a href="/leilao/${slug}/lote_id/${id}">Detalhes</a>`;
const misto = { '/leilao/proximos': menu + '<a href="/leilao/lotes/diversos">d</a>' + cartao('senad', 5),
  '/leilao/lotes/imoveis': lote('senad', 1), '/leilao/lotes/veiculos': menu, '/leilao/lotes/maquinas': menu,
  '/leilao/lotes/diversos': foto('senad', 30, 'VW / GOL 1.0') + foto('senad', 31, 'TERRENO 360M') + foto('senad', 32, 'SOFÁ'),
  '/leilao/senad/lotes/lista': foto('senad', 30, 'VW / GOL 1.0') + foto('senad', 33, 'CASA DE MADEIRA') };
ok('título de cada lote vem da foto dele', titulosDosLotes(misto['/leilao/lotes/diversos']).get('31') === 'TERRENO 360M');
ok('tipo pelo título', tipoPeloTitulo('HONDA/CG 125 FAN') === 'veiculo' && tipoPeloTitulo('MATRÍCULA 6.833') === 'imovel' && tipoPeloTitulo('COLHEDORA DE MILHO') === null);
r = await rodar(misto, new Map([['1', 'https://x.com.br/leilao/senad/lote_id/1']]));
ok('coleta de imóveis: terreno em "diversos" e casa sem categoria entram; carro e sofá não', [...r.extras.keys()].sort().join() === '31,33', [...r.extras.keys()]);
const ls = await lotesSemCategoria(async (u) => ({ html: misto[u.replace(tenant.base, '')] ?? null }), tenant, new Map(), { lidas: ['/leilao/lotes/veiculos'] });
ok('coleta de veículos: só o carro em "diversos"', [...ls.extras.keys()].join() === '30', [...ls.extras.keys()]);
const us = new Map([['20', 'https://x.com.br/leilao/pgfn/lote_id/20'], ['1', 'https://x.com.br/leilao/so-imovel/lote_id/1']]);
await lotesSemCategoria(async (u) => ({ html: { ...site, '/leilao/so-imovel/lotes/lista': lote('so-imovel', 1) }[u.replace(tenant.base, '')] ?? null }), { ...tenant, espelhaComprei: true }, us, { lidas: ['/leilao/lotes/imoveis'] });
ok('site que republica o Comprei: os lotes dele saem da lista', [...us.keys()].join() === '1', [...us.keys()]);
const cid = (r) => `${r.cidade}/${r.estado}`;
ok('título "EM CACHOEIRINHA RS"', cid(cidadeDoTituloSemBarra('TERRENO DE ESQUINA COM 414 M2 EM CACHOEIRINHA RS - AVENIDA X')) === 'Cachoeirinha/RS');
ok('sigla que não é UF daquela cidade não vale', cidadeDoTituloSemBarra('CASA EM ALVENARIA PR').cidade === null);
ok('assinatura do edital não é a cidade do bem', cidadeDoCorpo('DESCRIÇÃO keyboard_arrow_down Terreno de esquina com 414 m2, ocupado. Cascavel/PR, 09 de outubro de 2026. FULANO ÚLTIMOS LANCES').cidade === null);
ok('cidade do corpo continua valendo', cid(cidadeDoCorpo('DESCRIÇÃO keyboard_arrow_down Terreno situado em Cascavel/PR, com 414 m2. ÚLTIMOS LANCES')) === 'Cascavel/PR');
ok('linhas de ônibus não são veículo; ônibus é', !ehVeiculoInteiro('38 LINHAS INTERMUNICIPAIS DE ONIBUS 12 ONIBUS SCANIA K310') && ehVeiculoInteiro('ONIBUS SCANIA K310'));
const vz = veiculoDoLote({ titulo: 'GM / VECTRA GLS; PLACA ABC-1234; ANO/MODELO 2000/2001; COR PRETA', descricao: '', valor_minimo: 4000, url_lote: 'https://x.com.br/leilao/s/lote_id/1', data_leilao: '2099-01-01' }, { id: '1', fonte: 'X' });
ok('placa não entra no modelo', vz.row?.modelo === 'VECTRA GLS' && vz.row?.ano_modelo === 2001, vz.row?.modelo || vz.motivo);
ok('carro e ações de empresa não são imóvel', ['FIAT STRADA', 'KAWASAKI / VULCAN S ABS (NACIONAL)', 'AÇÕES DA EMPRESA X EMPREENDIMENTOS IMOBILIÁRIOS LTDA'].every(tituloNaoEhImovel));
ok('imóvel com nome parecido continua imóvel', !['TERRENO NA AVENIDA HENRY FORD', 'FORD COMERCIAL - SALA 12', 'FRAÇÃO DE TERRENO', 'EM IMBÉ, NA RUA PASSO FUNDO', 'PARTICIPAÇÃO DE 50% EM CASA'].some(tituloNaoEhImovel));
if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1); }
