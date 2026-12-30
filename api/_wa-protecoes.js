/**
 * PROTEÇÕES DO FRED ANTES DO ENVIO (30/12, arena, ações 2 a 4). Tudo por código, sem nova chamada à IA: abertura da campanha da
 * Assessoria, pedido de parar em frase livre, dado de saúde fora da ficha, revisão final do texto e código da conversa no link de venda.
 */
import { randomBytes } from 'node:crypto';
import { semMarcadorVazio } from './_wa-texto.js';
import { RE_LINK_VENDA } from './_wa-venda.js';

const plano = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

// ─── Abertura ─────────────────────────────────────────────────────────────────────────────────────────
// 68 de 71 pessoas do anúncio mandam só a frase pronta, e 47% paravam na primeira mensagem: quem somos, o que fazemos e uma pergunta leve.
const SO_A_FRASE = /^(?:oi|ola|bom dia|boa tarde|boa noite)?[!,. ]*quero a assessoria para arrematar (?:meu|um) imovel[!. ]*$/;
export const soFraseDaAssessoria = (falas = []) => falas.length > 0 && falas.every((f) => SO_A_FRASE.test(plano(f)));
export const ABERTURA_ASSESSORIA = 'Oi! Aqui é o Fred, assistente virtual do BidPro Brasil. A nossa equipe acompanha você na compra de um imóvel em leilão, do edital à posse.\n\n'
  + 'O imóvel que você procura é para morar ou para investir?';
export const textoPrimeiraResposta = '\n\n## PRIMEIRA RESPOSTA DESTA CONVERSA (vale acima da ordem do dossiê e do bloco COMO CHAMAR): 1) uma linha dizendo que você é o Fred, assistente virtual do BidPro Brasil, e que a equipe acompanha a compra do imóvel em leilão do edital à posse; '
  + '2) se ela perguntou ou contou algo, responda a isso ANTES de perguntar; 3) termine com UMA pergunta: se é para morar ou para investir (se ela já disse, a próxima do dossiê, menos a reserva). NÃO pergunte o nome nem quanto ela tem nesta mensagem.';

// ─── Pedido de parar ──────────────────────────────────────────────────────────────────────────────────
const MSG = '(?:mensagens?|msgs?|recados?|contatos?|zap|whats(?:app)?|propagandas?|anuncios?)';
const RE_PARAR = new RegExp([
  `\\bpar(?:a|e|em|ar) (?:de|com) (?:me )?(?:mandar|enviar|escrever|chamar|incomodar|perturbar|${MSG}|essas? ${MSG}|as ${MSG})\\b`,
  '\\bnao me (?:mande|mandem|manda|envie|enviem|envia|escreva|escrevam|chame|chamem|perturbe|perturbem|incomode|incomodem|procure|procurem)(?: mais)?(?: nada| isso)?$',
  `\\bnao (?:me )?(?:mande|mandem|manda|envie|enviem|envia) mais(?: nenhuma?| essas?)? ?(?:${MSG}|nada)\\b`,
  `\\bnao (?:me )?(?:mande|mandem|envie|enviem) ${MSG}\\b`,
  `\\bnao quero (?:mais )?receber (?:mais )?(?:nada|nenhuma?|essas?|suas?|as)? ?(?:${MSG}|de voces|nada)`,
  '\\b(?:me )?(?:tira|tire|tirem|remove|remova|remover|exclui|exclua|excluam|apaga|apague)\\b.{0,25}\\b(?:lista|contatos|cadastro de mensagens|meu numero)\\b',
  '\\bme deix(?:a|e|em) em paz\\b',
  '\\b(?:ja|eu ja) (?:disse|falei|avisei|respondi) que nao (?:tenho (?:mais )?interesse|quero(?: mais)?(?: nada| receber.*)$)',
  '^(?:ja )?(?:bloqueado|bloqueada|bloqueei|vou (?:te )?bloquear)(?: (?:voce|voces|esse numero|este numero))?$',
].join('|'));
/** Pedido de não receber mais mensagens, em frase livre. "Não tenho interesse no curso", "parar de pagar aluguel" e "sair do grupo" não são. Puro. */
export function pedidoDeParar(texto) {
  const t = plano(texto).replace(/[!.,;]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 160 || /\?/.test(t)) return false;
  // Pausa de momento ou mudança de formato/assunto não é descadastro.
  if (/\b(audios?|videos?|por enquanto|agora|hoje|amanha|a noite|de madrugada|depois|imove(?:l|is)|lotes?)\b/.test(t)) return false;
  return RE_PARAR.test(t);
}

// ─── Saúde fora da ficha ──────────────────────────────────────────────────────────────────────────────
// "Hospital" e "clínica" sozinhos ficam de fora: também são ponto de referência e tipo de imóvel.
const RE_SAUDE = /\b(?:internad[oa]s?|internacao|hospitalizad[oa]|(?:no|em um|num|estou em) hospital|cirurgias?|operad[oa]|doente|doencas?|cancer|tumor|quimio\w*|radioterapia|depressao|ansiedade|avc|infarto|enfarte|diabet\w+|gravida|gestante|gravidez|aborto|hiv|remedios?|medicament\w+|diagnostic\w+|tratamento (?:medico|de saude)|autis\w+|deficien\w+|luto|faleceu|falecimento)\b/;
export const falaDeSaude = (t) => RE_SAUDE.test(plano(t));
/** Dossiê sem dado de saúde nos campos livres: LGPD trata como sensível e não serve para indicar produto. Puro. */
export function dossieSemSaude(d) {
  if (!d) return d;
  const out = { ...d };
  for (const k of ['motivacao', 'observacao']) if (out[k] && falaDeSaude(out[k])) delete out[k];
  return Object.keys(out).length ? out : null;
}
/** Linha [[PERFIL: a=b; c=d]]: sai só o trecho com dado de saúde. Puro. */
export const perfilSemSaude = (p) => (p && falaDeSaude(p) ? String(p).split(';').filter((x) => !falaDeSaude(x)).join(';').trim() || null : p);

// ─── Revisão final ────────────────────────────────────────────────────────────────────────────────────
/** Última olhada antes de enviar: lista sem conteúdo ("Certo! 1. 2. 3.") e frase dita duas vezes na mesma mensagem. Nunca devolve vazio. Puro. */
export function revisarAntesDeEnviar(texto) {
  const original = String(texto || '');
  const vistas = new Set();
  const linhas = semMarcadorVazio(original).split('\n').map((l) => {
    const semNumeros = l.replace(/(?:^|\s)(?:\d{1,2}[.)]\s*){2,}$/, '');
    return semNumeros.split(/(?<=[.!?])\s+/).filter((f) => {
      const k = plano(f);
      if (k.length < 25 || /https?:/.test(k)) return true;
      if (vistas.has(k)) return false;
      vistas.add(k); return true;
    }).join(' ');
  });
  return linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim() || original;
}

// ─── Código da conversa no link ───────────────────────────────────────────────────────────────────────
const RE_LINK_IA = /https?:\/\/[^\s?#]+\?[^\s#]*utm_medium=ia[^\s#]*/gi;
/** Põe utm_term=wa-<codigo> nos nossos links (troca o que houver: a IA pode copiar um código antigo do histórico). Puro. */
export const comCodigo = (texto, codigo) => String(texto || '').replace(RE_LINK_IA, (u) => {
  const m = /^(.*?)([.,;:!)]*)$/.exec(u);
  const limpo = m[1].replace(/&utm_term=[^&]*/g, '');
  return `${limpo}&utm_term=wa-${codigo}${m[2]}`;
});
/** Link com o código desta conversa (nunca o telefone). Sem banco, o link sai como estava: a medição não segura a venda. */
export async function rastrearLinks(sb, tel, texto) {
  if (!String(texto || '').match(RE_LINK_IA)) return texto;
  const onde = `wa_links_venda?telefone=eq.${encodeURIComponent(tel)}`;
  try {
    let [l] = (await sb('GET', `${onde}&select=codigo,enviado_em`)) || [];
    if (!l) {
      await sb('POST', 'wa_links_venda?on_conflict=telefone', { codigo: randomBytes(5).toString('hex'), telefone: tel }, 'resolution=ignore-duplicates,return=minimal');
      [l] = (await sb('GET', `${onde}&select=codigo,enviado_em`)) || [];
    }
    if (!l?.codigo) throw new Error('código não gravado');
    if (!l.enviado_em && RE_LINK_VENDA.test(texto)) {
      await sb('PATCH', `${onde}&enviado_em=is.null`, { enviado_em: new Date().toISOString() }, 'return=minimal')
        .catch((e) => console.warn('[wa-link] envio não anotado:', e?.message || e));
    }
    return comCodigo(texto, l.codigo);
  } catch (e) { console.warn('[wa-link] link sai sem o código da conversa:', e?.message || e); return texto; }
}
