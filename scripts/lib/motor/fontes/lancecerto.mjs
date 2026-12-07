/**
 * FONTE (config) — LANCE CERTO LEILÕES (07/12). Catálogo JSON (/ajaxhomeLanceCerto) → leilões de imóvel (Caixa "CX",
 * TJRN) → lista completa de lotes pelo <select> da página do lote → página do lote. Transporte próprio em
 * motor/fetch-lancecerto.mjs; parser em lib/lancecerto-parse.mjs.
 */
import { TENANTS, extrairUrlsDeEvento, extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade } from '../../lancecerto-parse.mjs';
import { criarMotorLanceCerto } from '../fetch-lancecerto.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

export default {
  chave: 'lancecerto',
  criarMotor: criarMotorLanceCerto,
  catalogo: '/ajaxhomeLanceCerto/1/0/0/0/0/',
  paginaParam: 'page',
  maxPages: 1, // o transporte já junta as páginas do catálogo
  eventosEmTodasPaginas: true,
  // 07/12: 5 leilões de imóvel (3 da Caixa + 2 do TJRN) num catálogo de ~20.
  maxEventos: 20,
  maxPagesEvento: 1,
  eventoInteiroPeloMotor: true,
  // ~1.100 lotes: os novos entram em lotes de `maxLotes` por rodada; a releitura fica com até 120 da sobra.
  maxRefresh: 120,
  tenants: Object.values(TENANTS),
  parse: { extrairUrlsDeEvento, extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade },
  conhecimento: {
    plataforma: 'VIP legada (ASP.NET WebForms) — lancecertoleiloes.com.br',
    acesso: 'fetch direto/banco, sem desafio (07/12)',
    custo: 'gratis', anti_bot: 'nenhum visto (07/12)',
    enumeracao: '/ajaxhomeLanceCerto/<pág>/0/0/0/0/ (JSON, Home.LeilaoPaginas) → /leilao/<edital> → 1º lote → <select drpLote> com todos',
    url_lote: '/leilao/<edital>/lote/<id>', scraper: 'scraper-lancecerto.mjs',
  },
};
