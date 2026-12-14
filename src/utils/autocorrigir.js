// CORREÇÃO AUTOMÁTICA AO DIGITAR (14/12, dono: "corretor ortográfico para atuar automático e evitar erros de
// digitação" — saía "voce ja atua", "mutias"). Corrige SÓ a palavra que acabou de ser fechada (espaço ou pontuação),
// e só por uma lista fechada de trocas sem ambiguidade: acento esquecido e letra trocada comuns. Nada vai para serviço
// de fora (o texto é conversa de cliente). Palavra que tem outro sentido sem acento (esta/está, e/é, so/só de "SO")
// fica de fora de propósito: corrigir errado é pior que não corrigir. O corretor do navegador (sublinhado) cobre o resto.
const TROCAS = {
  voce: 'você', voces: 'vocês', vc: 'você', vcs: 'vocês', nao: 'não', ja: 'já', tambem: 'também', entao: 'então',
  ate: 'até', so: 'só', porem: 'porém', alem: 'além', apos: 'após', tb: 'também', tbm: 'também', pq: 'porque',
  mutias: 'muitas', mutio: 'muito', mutia: 'muita', mutios: 'muitos', muitp: 'muito', qeu: 'que', uqe: 'que',
  agr: 'agora', hj: 'hoje', obg: 'obrigado', vlw: 'valeu', blz: 'beleza', msg: 'mensagem', td: 'tudo',
  leilao: 'leilão', leiloes: 'leilões', imovel: 'imóvel', imoveis: 'imóveis', regiao: 'região', regioes: 'regiões',
  informacao: 'informação', informacoes: 'informações', atencao: 'atenção', duvida: 'dúvida', duvidas: 'dúvidas',
  possivel: 'possível', disponivel: 'disponível', otimo: 'ótimo', otima: 'ótima', unico: 'único', unica: 'única',
  numero: 'número', proximo: 'próximo', proxima: 'próxima', ultimo: 'último', ultima: 'última', rapido: 'rápido',
  credito: 'crédito', analise: 'análise', analises: 'análises', juridico: 'jurídico', juridica: 'jurídica',
  matricula: 'matrícula', avaliacao: 'avaliação', arrematacao: 'arrematação', comissao: 'comissão',
  condicao: 'condição', condicoes: 'condições', solucao: 'solução', opcao: 'opção', opcoes: 'opções', questao: 'questão',
  acao: 'ação', acoes: 'ações', situacao: 'situação', negociacao: 'negociação', documentacao: 'documentação',
  construcao: 'construção', praca: 'praça', pracas: 'praças', minimo: 'mínimo', maximo: 'máximo',
  tambme: 'também', tmb: 'também', ngm: 'ninguém', alguem: 'alguém', ninguem: 'ninguém',
  ola: 'olá', sao: 'são', estao: 'estão', vao: 'vão', serao: 'serão', terca: 'terça', sabado: 'sábado',
  pagina: 'página', video: 'vídeo', videos: 'vídeos', area: 'área', areas: 'áreas',
};

const LETRA = /[\p{L}]/u;

// Mantém a caixa da palavra digitada: "Voce" → "Você", "VOCE" → "VOCÊ".
function comCaixa(original, troca) {
  if (original === original.toUpperCase() && original.length > 1) return troca.toUpperCase();
  if (original[0] === original[0].toUpperCase()) return troca[0].toUpperCase() + troca.slice(1);
  return troca;
}

/**
 * Chamado a cada mudança do campo. `antes` é o valor anterior; `depois`, o novo; `cursor`, a posição do cursor em
 * `depois`. Só age quando a última tecla fechou uma palavra (espaço/pontuação) logo antes do cursor.
 * Devolve { texto, cursor, desfazer } — `desfazer` (ou null) é o texto sem a correção, para o Backspace logo a seguir.
 */
export function autocorrigir(antes, depois, cursor) {
  if (depois.length !== antes.length + 1 || cursor < 2) return { texto: depois, cursor, desfazer: null };
  const fechou = depois[cursor - 1];
  if (LETRA.test(fechou) || /\d/.test(fechou)) return { texto: depois, cursor, desfazer: null };
  let i = cursor - 1;
  while (i > 0 && LETRA.test(depois[i - 1])) i -= 1;
  const palavra = depois.slice(i, cursor - 1);
  if (!palavra) return { texto: depois, cursor, desfazer: null };
  // Dentro de link, e-mail ou @perfil não mexe ("www.leilao.com" não vira "leilão").
  const token = depois.slice(0, i).split(/\s/).pop();
  if (/[./@:_\-#\d]/.test(token)) return { texto: depois, cursor, desfazer: null };
  const inicioFrase = /^\s*$/.test(depois.slice(0, i)) || /[.!?]\s+$/.test(depois.slice(0, i));
  let nova = TROCAS[palavra.toLowerCase()] ? comCaixa(palavra, TROCAS[palavra.toLowerCase()]) : palavra;
  if (inicioFrase && nova[0] !== nova[0].toUpperCase()) nova = nova[0].toUpperCase() + nova.slice(1);
  if (nova === palavra) return { texto: depois, cursor, desfazer: null };
  const texto = depois.slice(0, i) + nova + depois.slice(cursor - 1);
  return { texto, cursor: cursor + (nova.length - palavra.length), desfazer: depois };
}
