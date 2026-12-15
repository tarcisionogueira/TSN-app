/**
 * O QUE FALTA DO ASSESSORADO, pedido na conversa do WhatsApp oficial (15/12, dono).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * "Caso interajam no WhatsApp e não tenhamos documentos pessoais, solicitar para armazenamento; e, havendo operação em
 * andamento parcelada judicial, mandar pelo WhatsApp oficial para acompanharmos e manter o registro."
 *
 * Só fala com quem CHAMOU: o pedido vai no fim da resposta da IA, escrito pelo código (não depende de ela lembrar) e no
 * máximo uma vez a cada INTERVALO_DIAS. Nunca inicia conversa. Quem recebe e guarda os arquivos é o api/_wa-docs.js.
 */
import { cronograma } from '../src/utils/parcelamentoArremate.js';
import { lerLista } from './_atendimento-canal.js';
import { docsHabilitacao } from './_aquisicao-wa.js';
import { contaEhEmpresa } from './_wa-docs.js';
import { imovelCurto, dataBR, hojeBrasilia } from './_wa-parcelas.js';

export const INTERVALO_DIAS = 7;
export const ehAssessorado = (role) => ['assessorado', 'assessorado_anual'].includes(role);

const juntar = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} e ${l.at(-1)}`);

/** Por arremate: parcelas vencidas sem comprovante e a próxima a vencer. Cronograma ilegível não vira cobrança. */
export function parcelasSemComprovante(arremates, hoje = hojeBrasilia()) {
  return (arremates || []).map(({ arr }) => {
    let itens = [];
    try { itens = cronograma(arr.parcelamento, { valor: arr.valor_arrematacao, dataArrematacao: arr.data_arrematacao }); }
    catch (e) { console.warn(`[wa-pendencias] cronograma ilegível ${arr?.id}:`, e?.message || e); }
    const abertas = itens.filter((x) => !x.paga);
    return { imovel: imovelCurto(arr), vencidas: abertas.filter((x) => x.venc < hoje), proxima: abertas.find((x) => x.venc >= hoje) || null, quitado: itens.length > 0 && !abertas.length };
  }).filter((x) => !x.quitado);
}

/** Lança se não conseguir ler: "não sei" nunca pode virar "você não mandou". */
export async function pendenciasDoAssessorado({ perfil, arremates }) {
  if (!perfil?.id || !ehAssessorado(perfil.role)) return null;
  const [{ faltam }, [conta]] = await Promise.all([docsHabilitacao(perfil.id), lerLista(`perfis?id=eq.${perfil.id}&select=nome,razao_social,cnpj`)]);
  const empresa = contaEhEmpresa(conta);
  return {
    // Empresa não tem certidão de casamento: pede os do sócio que representa.
    docs: empresa ? faltam.filter((d) => !/certid/.test(d)) : faltam,
    empresa, parcelas: parcelasSemComprovante(arremates),
  };
}

/** O pedido, em até dois parágrafos. '' = nada a pedir. */
export function textoPedidoPendencias(p) {
  if (!p) return '';
  const partes = [];
  if (p.docs.length) {
    partes.push(`Aproveitando: para completar a sua pasta na assessoria, preciso de ${juntar(p.docs)}${p.empresa ? ' (do sócio que representa a empresa)' : ''}. Pode mandar a foto ou o PDF aqui mesmo, um por mensagem, que eu guardo.`);
  }
  for (const x of p.parcelas.slice(0, 2)) {
    const v = x.vencidas.map((i) => i.rotulo);
    partes.push(`Sobre o parcelamento judicial (${x.imovel}): ${v.length
      ? `ainda não temos o comprovante de pagamento de: ${v.length > 6 ? `${v.length} parcelas, de ${v[0]} até ${v.at(-1)}` : juntar(v)}. Se já pagou, mande por aqui.`
      : x.proxima ? `assim que pagar a ${x.proxima.rotulo} (recomendo até ${dataBR(x.proxima.pagar_ate || x.proxima.venc)}; vence em ${dataBR(x.proxima.venc)}), mande o comprovante por aqui.` : 'mande aqui a guia e o comprovante de cada parcela.'} Assim acompanhamos os prazos e mantemos o registro.`);
  }
  // Sem parcelamento cadastrado: avisa junto com o pedido dos documentos; pasta completa não gera mensagem.
  if (!p.parcelas.length && p.docs.length) {
    partes.push(`E se você tem alguma arrematação judicial parcelada em andamento, mande por aqui o auto de arrematação, as guias e os comprovantes, para acompanharmos os prazos e mantermos o registro.`);
  }
  return partes.join('\n\n');
}

export function horaDePedir(pedidoEm, agora = Date.now()) {
  const t = Date.parse(pedidoEm || '');
  return !(t > 0) || agora - t > INTERVALO_DIAS * 86400e3;
}

/** Contexto para a IA: ela sabe o que falta, e não pede por cima do pedido automático. */
export function textoPendenciasParaIa(p) {
  if (!p) return '';
  const l = [p.docs.length ? `- Documentos pessoais que faltam: ${p.docs.join('; ')}.` : '- Documentos pessoais básicos: já recebidos. NÃO peça de novo.',
    ...p.parcelas.map((x) => `- ${x.imovel}: ${x.vencidas.length ? `sem comprovante registrado de ${x.vencidas.map((i) => i.rotulo).join(', ')}` : 'comprovantes em dia'}.`)];
  return `\n\n## O QUE FALTA DESTE ASSESSORADO\n${l.join('\n')}\n`
    + 'O sistema acrescenta o pedido sozinho no fim da sua resposta, de tempos em tempos: NÃO peça você esses documentos. Se a pessoa perguntar o que falta, responda com esta lista e diga que pode mandar aqui mesmo. '
    + 'Parcela sem comprovante registrado pode já estar paga: nunca afirme que ela está em atraso, peça o comprovante.';
}
