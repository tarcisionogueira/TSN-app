/**
 * FONTE (config) — rede HASTA VIP (07/12): Erico Sobral e Tassiana Menezes. Sites dos leiloeiros (home → /leilao/<id>)
 * com o lote no portal Leilão VIP, aberto pelo transporte próprio (motor/fetch-hastavip.mjs). Parser em
 * lib/hastavip-parse.mjs.
 */
import { TENANTS, extrairUrlsDeEvento, extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade } from '../../hastavip-parse.mjs';
import { criarMotorHastaVip } from '../fetch-hastavip.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

export default {
  chave: 'hastavip',
  criarMotor: criarMotorHastaVip,
  catalogo: '/',
  paginaParam: 'page',
  maxPages: 1,
  // 07/12: 6 leilões no Erico, 9 na Tassiana, 1–3 lotes cada.
  maxEventos: 40,
  maxPagesEvento: 1,
  maxRefresh: 40,
  tenants: Object.values(TENANTS),
  parse: { extrairUrlsDeEvento, extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade },
  conhecimento: {
    plataforma: 'Hasta VIP (sites de leiloeiro da VIP Leilões; lote no portal leilaovip.com.br)',
    acesso: 'site: fetch direto/banco · lote: portal com cookie __CBCanal (passa por /canal)',
    custo: 'gratis', anti_bot: 'Cloudflare na beira, sem desafio (07/12)',
    enumeracao: 'home → /leilao/<id>[ - (02)] → /lote/<slug>-<id> | /leilao/<ev>/lote/<id> → portal /externo/<id>',
    url_lote: '/lote/<slug>-<id> (302 para o portal)', scraper: 'scraper-hastavip.mjs',
  },
};
