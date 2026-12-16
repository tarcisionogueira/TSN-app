/**
 * O que prova uma arrematação (15/12, dono): auto, carta de arrematação ou comprovante do pagamento da compra.
 * Usado pela fila "Arremates a confirmar" e pelo pedido de documentos no WhatsApp: os dois olham os MESMOS lugares
 * (anexos do lote e documentos do caso, que chegam por e-mail), para não pedir ao cliente o que já temos. Sem I/O.
 */
export const TIPOS_PROVA = ['auto_arrematacao', 'carta_arrematacao', 'comprovante_pagamento'];
const limpo = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Documento lido pela IA (caso ou WhatsApp). O tipo sozinho engana: ITBI e cartório também são "comprovante". */
export function provaArrematacao({ tipo, titulo, nome, resumo } = {}) {
  if (!TIPOS_PROVA.includes(tipo)) return false;
  const t = limpo(`${titulo || ''} ${nome || ''}`);
  if (tipo === 'carta_arrematacao') return !/devoluc/.test(t);
  if (tipo === 'comprovante_pagamento') return !/\b(itiv|itbi|iptu|transmissao|cartorio|emolument\w*|condominio|honorario\w*|tributo\w*|parcela|escritura|registro)\b/.test(`${t} ${limpo(resumo)}`);
  return true;
}

/** O documento do caso cita o nome e o último sobrenome do cliente? (RG de outra pessoa não vale como dele.) */
export function citaCliente(doc, nomeCliente) {
  const p = limpo(nomeCliente).split(/[^a-z]+/).filter((x) => x.length > 2);
  if (p.length < 2) return false;
  const t = new Set(limpo(`${doc?.pessoa || ''} ${doc?.titulo || ''} ${doc?.nome || ''} ${doc?.resumo || ''}`).split(/[^a-z]+/));
  return t.has(p[0]) && t.has(p.at(-1));
}
