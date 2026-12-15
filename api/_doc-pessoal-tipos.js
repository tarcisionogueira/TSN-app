// Tipos de documento PESSOAL (usuario_docs.tipo) aceitos pelo servidor, com o nome que o cliente lê.
export const DOC_PESSOAL_TIPOS = [
  ['pessoal_rg_cnh', 'RG ou CNH'],
  ['pessoal_cpf', 'CPF'],
  ['pessoal_comprovante_residencia', 'Comprovante de residência'],
  ['pessoal_certidao', 'Certidão de casamento ou nascimento'],
  ['pessoal_procuracao', 'Procuração'],
  ['pessoal_renda', 'Comprovante de renda (contracheque, pró-labore, IR)'],
  ['pessoal_outro', 'Outro documento'],
];
export const TIPOS_PESSOAL_OK = DOC_PESSOAL_TIPOS.map(([v]) => v);
