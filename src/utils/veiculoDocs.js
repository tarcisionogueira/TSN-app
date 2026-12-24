// DOCUMENTOS DA ARREMATAÇÃO DE VEÍCULO (24/12): lista única de tipos e regras, usada pela tela da equipe, pela do
// cliente e por api/veiculo-anexo.js. O banco repete os tipos no check de `veiculo_caso_anexos` e os rótulos em
// veiculo_anexo_rotulo(); `npm run testar:veiculo-docs` acusa se as listas divergirem.
export const VEICULO_DOC_TIPOS = [
  ['nota_arrematacao', 'Nota de venda / arrematação'],
  ['comprovante_pagamento_lance', 'Comprovante de pagamento do lance'],
  ['comprovante_comissao', 'Comprovante da comissão do leiloeiro'],
  ['termo_responsabilidade', 'Termo de responsabilidade'],
  ['autorizacao_retirada', 'Autorização de retirada'],
  ['procuracao', 'Procuração'],
  ['laudo_vistoria', 'Laudo de vistoria'],
  ['crlv_atrv', 'CRLV / ATPV-e / DUT'],
  ['comprovante_transferencia', 'Comprovante de transferência'],
  ['documento_final', 'Documento em nome do cliente'],
  ['foto_veiculo', 'Foto do veículo'],
  ['outro', 'Outro documento'],
];
export const VEICULO_DOC_LABEL = Object.fromEntries(VEICULO_DOC_TIPOS);

export const VEICULO_DOC_MAX_BYTES = 20 * 1024 * 1024;
export const VEICULO_DOC_MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heic' };
export const VEICULO_DOC_ACCEPT = '.pdf,.jpg,.jpeg,.png,.heic,.heif';
/** MIME pela extensão (o navegador costuma mandar HEIC sem tipo). null = formato não aceito. */
export const mimeDoVeiculoDoc = (nome) => VEICULO_DOC_MIME[String(nome || '').split('.').pop().toLowerCase()] || null;

// Tipos sugeridos em cada etapa (o primeiro já vem escolhido).
const SUGESTAO = {
  arrematado: ['nota_arrematacao', 'comprovante_pagamento_lance'],
  pagamento_confirmado: ['comprovante_pagamento_lance', 'comprovante_comissao', 'nota_arrematacao'],
  documentos_retirada: ['termo_responsabilidade', 'autorizacao_retirada', 'procuracao'],
  retirada_liberada: ['autorizacao_retirada', 'termo_responsabilidade'],
  retirada_agendada: ['autorizacao_retirada', 'procuracao'],
  retirado: ['foto_veiculo', 'autorizacao_retirada'],
  vistoria: ['laudo_vistoria', 'foto_veiculo'],
  transferencia: ['comprovante_transferencia', 'crlv_atrv'],
  documentado: ['documento_final', 'crlv_atrv'],
  concluido: ['documento_final'],
};
export const tiposSugeridos = (etapa) => SUGESTAO[etapa] || ['outro'];

const ORDEM = ['arrematado', 'pagamento_confirmado', 'documentos_retirada', 'retirada_liberada', 'retirada_agendada', 'retirado', 'vistoria', 'transferencia', 'documentado', 'concluido'];
// Documento que passa a ser exigido a partir da etapa (e segue exigido nas seguintes, até ser anexado).
const EXIGE = [
  ['pagamento_confirmado', 'comprovante_pagamento_lance'],
  ['retirada_liberada', 'autorizacao_retirada'],
  ['concluido', 'documento_final'],
];
/** Tipos exigidos pela etapa que ainda não foram anexados. Caso cancelado não exige nada. */
export function documentosFaltando(etapa, anexos) {
  const i = ORDEM.indexOf(etapa);
  const tem = new Set((anexos || []).map((a) => a.tipo));
  return EXIGE.filter(([e, t]) => i >= ORDEM.indexOf(e) && !tem.has(t)).map(([, t]) => t);
}

/** "Anexado em 24/12/2026 às 14:05" no horário de Brasília. */
export function anexadoEm(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const tz = { timeZone: 'America/Sao_Paulo' };
  return `Anexado em ${d.toLocaleDateString('pt-BR', tz)} às ${d.toLocaleTimeString('pt-BR', { ...tz, hour: '2-digit', minute: '2-digit' })}`;
}
