// Busca de digitar-e-filtrar das listas do Atendimento (modelos e links), 10/12.
// Sem acento e sem caixa ("inscricao" acha "Inscrição"); várias palavras = todas precisam aparecer,
// em qualquer ordem ("palestra link" acha o modelo que fala das duas coisas).
export const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function casaBusca(texto, consulta) {
  const palavras = semAcento(consulta).split(/\s+/).filter(Boolean);
  if (!palavras.length) return true;
  const alvo = semAcento(texto);
  return palavras.every((p) => alvo.includes(p));
}
