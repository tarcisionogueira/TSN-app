/**
 * ANÚNCIOS NO AR AGORA (29/12, dono: "o Índice continua abrindo vários anúncios expirados. Como permitir abrir anúncios
 * reais?"). Módulo PURO: monta os endereços da listagem e lê os anúncios. Quem busca é o banco
 * (indice_anuncio_vivo_buscar, cache de 12 h).
 *
 * Medido em 29/12: fora de Feira de Santana, 22 amostras com anúncio conferido em 88 cidades — o resto é página de busca,
 * link antigo ou sem link. O link gravado envelhece; a listagem do portal, não: ela só mostra o que está à venda hoje.
 * Só o Chaves na Mão entra: respondeu em todas as cidades testadas. ZAP e VivaReal recusaram o servidor (403) no mesmo teste.
 * Estes anúncios são para VER, não entram no cálculo do Índice.
 */
import { itensLdJson, norm, slug } from './_indice-coleta-direta.js';
import { ehAmostraDeLeilao } from './_valor-mercado.js';

const CAMINHO = { casa: 'casas', apartamento: 'apartamentos', terreno: 'terrenos', comercial: 'imoveis-comerciais' };
const HOST = 'https://www.chavesnamao.com.br';

/** Listagens de venda e locação da cidade (ou do bairro). Terreno só venda. */
export function alvosVivos({ cidade, uf, bairro = null, tipo }) {
  const UF = String(uf || '').toLowerCase(), c = slug(cidade), b = bairro ? slug(bairro) : '', t = CAMINHO[tipo];
  if (!c || !t || !/^[a-z]{2}$/.test(UF)) return [];
  return ['venda', 'locacao'].filter((e) => !(tipo === 'terreno' && e === 'locacao')).map((especie) => ({ especie, cidade, bairro: bairro || null,
    url: `${HOST}/${t}-${especie === 'venda' ? 'a-venda' : 'para-alugar'}/${UF}-${c}/${b ? `${b}/` : ''}` }));
}

/** Anúncios prontos para a tela: link do próprio anúncio, preço, área (quando há) e bairro. Os do bairro pedido vêm antes. */
export function anunciosVivos(alvo, blocos, { max = 10 } = {}) {
  const pedido = norm(alvo?.bairro);
  const vistos = new Set();
  const lista = itensLdJson(blocos, { cidade: alvo?.cidade }).filter((i) => {
    if (i.outraCidade || !(i.preco > 0) || vistos.has(i.url)) return false;
    if (!/^https:\/\/www\.chavesnamao\.com\.br\/imovel\/.+\/id-\d+\/?$/.test(String(i.url || ''))) return false;
    if (ehAmostraDeLeilao({ url: i.url, titulo: i.nome, fonte: 'Chaves na Mão' })) return false;
    vistos.add(i.url);
    return true;
  }).map((i) => ({ especie: alvo.especie, titulo: String(i.nome || '').slice(0, 140), valor_total: Math.round(i.preco),
    area_m2: i.area >= 10 ? Math.round(i.area) : null, bairro: i.bairro || null, endereco: i.endereco || null, url: i.url, fonte: 'Chaves na Mão' }));
  const nota = (a) => (pedido && norm(a.bairro) === pedido ? 0 : 2) + (a.area_m2 ? 0 : 1);
  return lista.map((a, k) => [a, k]).sort((x, y) => nota(x[0]) - nota(y[0]) || x[1] - y[1]).slice(0, max).map(([a]) => a);
}

/** O link gravado de uma AMOSTRA ainda merece botão? Só anúncio próprio (com número) conferido nos últimos 7 dias. */
export function linkAindaAbre(a, agora = Date.now()) {
  if (a?.prova !== 'conferido' || !a.prova_em || agora - Date.parse(a.prova_em) > 7 * 86400000) return false;
  try { return /\d{4,}/.test(new URL(a.url).pathname); } catch { return false; } // URL ilegível não ganha botão
}
