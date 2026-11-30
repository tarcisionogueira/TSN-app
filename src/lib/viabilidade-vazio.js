// FORMULÁRIO DE VIABILIDADE — uma base só para a tela (src/pages/Analise.jsx) e para o servidor
// (api/relatorio-fila-cron.js, relatório sem clique). 30/11: o pedido sem clique precisa mandar ao gerador o MESMO
// formulário que a tela mandaria; com uma cópia no servidor, o primeiro ajuste num dos dois lados faria o relatório
// sem clique sair diferente do gerado na tela, sem ninguém ver.
import { pracaMaisDescontada } from '../utils/leilaoEncerrado.js';
import { soAceitaAVista } from '../data/pagamento.js';

export const VAZIO = {
  id: '', nome: '', tipo: 'apartamento', endereco: '', cidade: '', estado: '', cep: '',
  nomeCondominio: '', objetivoCompra: 'investimento', status: 'analise', origem: 'extrajudicial',
  somenteAVista: false, tabelaAmortizacao: 'sac', leiloeiro: '', dataLeilao: '',
  // DE ONDE VIERAM AS CONDIÇÕES DE PAGAMENTO (31/08). 'edital' e 'edital_veda' = lidas no
  // documento daquele leilão; 'padrao_legal' = piso do art. 895 aplicado por ser judicial, sem
  // leitura; '' = default do sistema. As condições MUDAM de edital para edital, então dizer o
  // número sem dizer a procedência é oferecer uma premissa com cara de fato apurado.
  origemCondicoesPagamento: '',
  taxaLeiloeiroPercentual: 5, honorariosPercentual: 10, taxaAdministrativaPercentual: 0, despesasAdministrativas: 0,
  descontoAVistaPercentual: 0,
  valorAvaliacao: 0, valorArrematacao: 0,
  areaM2: 0, areaTerrenoM2: 0, valorMercado: 0, valorLocacao: 0,
  manutencaoEstimada: 0, prazoReformaMeses: 3, debitosAssumidos: 0,
  iptuMensal: 0, condominioMensal: 0, itbiPercentual: 5,
  laudemio: 0, foreiro: 0, sinalPercentual: 5, prazoMeses: 360, // padrao-ok: formulário VAZIO — origemCondicoesPagamento vazia marca como premissa (aviso no cartão)
  cetAnual: 12, prazoVendaMeses: 12, observacoes: '', riscos: [], lancamentos: [], // padrao-ok: formulário VAZIO — idem
};

/**
 * A semente que a tela monta ao abrir um lote (`sementeDoImovel` em Analise.jsx), a partir da LINHA do banco
 * (`imoveis_leilao`). Mesmas regras: lance = praça mais descontada; "só à vista" exige prova; leilão judicial
 * nasce no piso do art. 895 (25% / 30 meses / sem juros); venda direta e licitação sem taxa de leiloeiro.
 */
export function sementeDoLote(row) {
  if (!row) return { ...VAZIO };
  const praca = pracaMaisDescontada(row);
  const pag = row.doc_fatos?.pagamento;
  return {
    ...VAZIO,
    imovelIdAcervo: row.id || null, nome: row.titulo || '',
    tipo: row.tipo || 'apartamento', endereco: row.endereco || '',
    cidade: row.cidade || '', estado: row.estado || '',
    valorAvaliacao: Number(row.valor_avaliacao) || 0, valorArrematacao: praca.valor || Number(row.valor_minimo) || 0,
    areaM2: Number(row.area_m2) || 0, leiloeiro: row.leiloeiro || '',
    dataLeilao: (praca.data ? String(praca.data).slice(0, 10) : row.data_leilao) || '', origem: row.modalidade || 'extrajudicial',
    ocupacao: row.ocupacao || '',
    somenteAVista: soAceitaAVista(row.forma_pagamento) && !(Number(pag?.parcelas) >= 2 || pag?.financiavel === true),
    taxaLeiloeiroPercentual: /venda[_ ]?direta|licitac/i.test(row.modalidade || '') ? 0 : 5,
    ...(String(row.modalidade || '').toLowerCase() === 'judicial'
      ? { sinalPercentual: 25, prazoMeses: 30, cetAnual: 0, origemCondicoesPagamento: 'padrao_legal' }
      : {}),
  };
}
