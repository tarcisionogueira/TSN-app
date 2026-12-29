// Tirar a pergunta de "1. Qual cidade?" deixava só o "1." (Regina, 28/12: "Certo! 1. 2. 3."). Linha que ficou só com o marcador de lista cai junto. Puro.
export const semMarcadorVazio = (t) => String(t || '').split('\n').map((l) => (/^\s*(?:(?:\d{1,2}[.)]|[-*•–])\s*)+$/.test(l) ? '' : l)).join('\n');
