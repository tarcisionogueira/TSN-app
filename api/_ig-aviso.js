/**
 * Aviso no celular do dono quando um comentário do Instagram espera por ele. Nada é respondido sozinho: a classe não é
 * autônoma, e sem aviso o rascunho ficava parado em /admin/instagram.
 *   • questionou os números de um caso do vídeo (29/12, dono: "direcionar para mim e me sinalize");
 *   • demonstrou interesse ou perguntou algo e ninguém respondeu (30/12: um "Sim" ficou descoberto porque a automação da
 *     Homio não o cobria). O que a Homio responde é dado como respondido no webhook e nem chega aqui.
 */
import { avisarNoCelular } from './_push-equipe.js';
import { registrarAlerta } from './_alertas.js';
import { normalizar } from './_ig-motor.js';

export const CLASSE_QUE_AVISA = 'analise_de_caso';
export const TELA = '/#/admin/instagram';
const uma = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

// Classes que já dizem, sozinhas, que a pessoa espera resposta.
const CLASSES_DE_INTERESSE = new Set(['quer_link', 'duvida_leilao', 'preco', 'quem_e_voce', 'reclamacao', 'juridico']);
// O classificador põe quase todo comentário curto em "outro" ("Sim", "Quero", "Gostaria de ter mais informações"), então
// ali quem decide é o texto. Lista tirada dos comentários reais de 45 dias; roda sobre texto sem acento e minúsculo.
const SO_ISSO = /^(s+i+m+|links?|info|valor|preco|onde)$/;
const PEDE = /\b(quero|queria|gostaria|tenho interesse|me interess\w+|co[mn]praria|eu compro|compro so|informac\w+|como (funciona|faco|faz|participo|evita\w*)|quanto (custa|e|fica)|qual (o )?(valor|preco|cidade)|em (q|que|qual) cidade|me (ajud\w+|cham\w+|mand\w+)|nao consig\w+|nao consegui)\b/;
const RECUSA = /\bnao (quero|queria|compraria|compro)\b/;

/** O texto de um comentário "outro" pede resposta? Conversa dirigida a outro seguidor ("@fulana ...") não conta. Puro. */
export function pedeResposta(texto, nossoPerfil = 'tarcisionogueiraleiloes') {
  const t = normalizar(texto).trim();
  const alvo = t.match(/^@([a-z0-9._]+)/);
  if (alvo && alvo[1] !== nossoPerfil) return false;
  const corpo = t.replace(/^@[a-z0-9._]+\s*/, '');
  if (SO_ISSO.test(corpo.replace(/[^a-z ]/g, '').trim())) return true;
  return !RECUSA.test(corpo) && (corpo.includes('?') || PEDE.test(corpo));
}

/** 'caso', 'interesse' ou null (elogio, emoji, spam, janela perdida e DM não avisam). Puro. */
export function tipoDeAviso(linha, item) {
  if (linha?.acao !== 'rascunho' || linha.origem !== 'comentario') return null;
  if (linha.classe === CLASSE_QUE_AVISA) return 'caso';
  if (CLASSES_DE_INTERESSE.has(linha.classe)) return 'interesse';
  return linha.classe === 'outro' && pedeResposta(item?.texto) ? 'interesse' : null;
}

/** O celular corta em 180 caracteres: o comentário primeiro, e o começo da sugestão no que sobrar. Puro. */
export function montarAviso({ linha, item }) {
  // Rascunho que é só emoji não responde a quem pediu algo: não vale como sugestão.
  const sugestao = /\p{L}/u.test(linha.texto_sugerido || '') ? uma(linha.texto_sugerido, 75) : '';
  const caso = tipoDeAviso(linha, item) === 'caso';
  return {
    title: `💬 ${item?.username ? `@${uma(item.username, 30)}` : 'Alguém'} ${caso ? 'questionou um caso seu' : 'espera sua resposta'}`,
    body: `"${uma(item?.texto, 85)}"${sugestao ? ` Sugestão: ${sugestao}` : ' Sem sugestão pronta.'}`,
    url: TELA,
    tag: `ig-${linha.mid_origem}`,
  };
}

/** Avisa e nunca derruba o cron. Sem nenhum aparelho alcançado, vai para a central de alertas (resumo por e-mail). */
export async function avisarComentario({ linha, item, sb }, d = { push: avisarNoCelular, alerta: registrarAlerta }) {
  const tipo = tipoDeAviso(linha, item);
  if (!tipo) return null;
  const aviso = montarAviso({ linha, item });
  try {
    const admins = (await sb('perfis?role=eq.admin&ativo=is.true&select=id')) || [];
    const p = await d.push(admins.map((a) => a.id), aviso);
    if (p?.enviados > 0) return 'celular';
    console.warn('[ig-aviso] sem celular, vai para a central:', p?.motivo || 'push não entregue');
  } catch (e) { console.error('[ig-aviso] push falhou, vai para a central:', e?.message || e); }
  try {
    const r = await d.alerta({ chave: `ig:${tipo}:${linha.mid_origem}`, origem: 'instagram', nivel: 'agir', titulo: aviso.title, detalhe: aviso.body, link: TELA });
    return r?.registrado ? 'central' : 'nenhum';
  } catch (e) { console.error('[ig-aviso] o aviso não saiu por nenhum canal:', e?.message || e); return 'nenhum'; }
}
