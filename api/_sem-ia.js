/**
 * ROTEIRO SEM IA (25/12, dono): na noite de 24/12 as duas IAs ficaram sem crédito e cinco pessoas que vieram pelo anúncio só ouviram
 * "Não consegui processar sua mensagem". Quando a IA não responde, o código conduz as três perguntas da triagem, na ordem, sem
 * inventar nada; quando ela volta, lê as respostas no histórico e segue daí. Funções puras; quem chama é o whatsapp-responder.js.
 */
import { AUDIO_NAO_ABERTO } from './_wa-audio.js';

const PASSOS = [
  { feita: /\b(cidade|regi[ãa]o)\b[^?]*\?/i, pergunta: 'Em qual cidade ou região você procura um imóvel?' },
  { feita: /\bquanto\b[^?]*\b(guardad|separad|dispon[íi]ve|reserva|tem)[^?]*\?|at[ée] que valor[^?]*\?/i, pergunta: 'Quanto você tem guardado hoje para investir?' },
  { feita: /\b(morar|alugar|revender|objetivo|plano)\b[^?]*\?/i, pergunta: 'O imóvel seria para morar, alugar ou revender?' },
];
export const FIM_SEM_IA = 'Obrigado por me contar! Estou com uma instabilidade agora. Já anotei tudo e continuo com você por esta conversa.';
const AUDIO_POR_ESCRITO = 'Não consigo ouvir áudio agora. Pode me mandar por escrito, por favor?';

/** Próxima mensagem do roteiro, ou null quando ele já acabou (aí a conversa vai para a equipe). `mensagens` em ordem. */
export function roteiroSemIa(mensagens = []) {
  const nossas = mensagens.filter((m) => m.autor_tipo !== 'cliente').map((m) => String(m.conteudo || ''));
  const ultima = String(mensagens.filter((m) => m.autor_tipo === 'cliente').at(-1)?.conteudo || '').trim();
  if (nossas.some((t) => t.includes(FIM_SEM_IA))) return null;
  if ((ultima.includes(AUDIO_NAO_ABERTO) || /^\[áudio\]$/i.test(ultima)) && !nossas.at(-1)?.includes(AUDIO_POR_ESCRITO)) return AUDIO_POR_ESCRITO;
  const passo = PASSOS.find((p) => !nossas.some((t) => p.feita.test(t)));
  if (!passo) return FIM_SEM_IA;
  const abertura = !nossas.length ? 'Oi! Que bom ter você aqui.' : ultima.includes('?') ? 'Já volto à sua pergunta. Enquanto isso, me conta:' : 'Anotado, obrigado!';
  return `${abertura}\n\n${passo.pergunta}`;
}
