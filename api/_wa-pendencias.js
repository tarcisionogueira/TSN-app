/**
 * O QUE FALTA DO ASSESSORADO, pedido na conversa do WhatsApp oficial (15/12, dono).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * "Caso interajam no WhatsApp e não tenhamos documentos pessoais, solicitar para armazenamento; e, havendo operação em
 * andamento parcelada judicial, mandar pelo WhatsApp oficial para acompanharmos e manter o registro."
 *
 * Arrematação registrada sem prova (auto, carta ou comprovante da compra) também é pedida (15/12). Quem recebe: assessorado,
 * e Investidor Pro que tem arrematação registrada. Quem saiu do plano NÃO é cobrado: a arrematação fica guardada como
 * dado nosso e o pedido sai sozinho quando a pessoa voltar a ser assessorada ou virar Investidor Pro.
 *
 * Só fala com quem CHAMOU: o pedido vai no fim da resposta da IA, escrito pelo código (não depende de ela lembrar) e no
 * máximo uma vez a cada INTERVALO_DIAS. Nunca inicia conversa. Quem recebe e guarda os arquivos é o api/_wa-docs.js.
 */
import { cronograma } from '../src/utils/parcelamentoArremate.js';
import { lerLista } from './_atendimento-canal.js';
import { docsHabilitacao } from './_aquisicao-wa.js';
import { contaEhEmpresa } from './_wa-docs.js';
import { TIPOS_PROVA, provaArrematacao, citaCliente } from './_arremate-prova.js';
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

const DO_CASO = [[/^(rg|cnh)$/, /RG ou CNH/], [/^comprovante_residencia$/, /resid/], [/^certid/, /certid/]];
const uuid = (x) => /^[0-9a-f-]{36}$/i.test(String(x || ''));

/** Arrematações registradas pela conta, ainda sem decisão da equipe e sem prova em lugar nenhum. */
export function arrematesSemProva({ registrados, decididos, anexos, casos, docsCaso }) {
  return (registrados || []).filter((a) => {
    if (decididos.some((d) => d.arrematado_id === a.id) || anexos.some((x) => String(x.imovel_id) === String(a.imovel_id))) return false;
    const meus = casos.filter((c) => String(c.imovel_id) === String(a.imovel_id)).map((c) => c.id);
    return !docsCaso.some((d) => meus.includes(d.caso_id) && provaArrematacao(d));
  }).map((a) => ({ imovel: imovelCurto(a), judicial: a.parcelamento?.forma === 'parcelado' }));
}

/** Lança se não conseguir ler: "não sei" nunca pode virar "você não mandou". */
export async function pendenciasDoAssessorado({ perfil, arremates }) {
  const assessorado = ehAssessorado(perfil?.role);
  if (!perfil?.id || (!assessorado && perfil.role !== 'top2')) return null;
  const registrados = await lerLista(`arrematados?user_id=eq.${perfil.id}&select=id,imovel_id,titulo,cidade,estado,parcelamento`);
  if (!assessorado && !registrados.length) return null;
  const ids = registrados.map((a) => a.id), imvs = [...new Set(registrados.map((a) => a.imovel_id).filter(uuid))];
  const [{ faltam: semPerfil }, [conta], casos, decididos, anexos] = await Promise.all([
    docsHabilitacao(perfil.id), lerLista(`perfis?id=eq.${perfil.id}&select=nome,razao_social,cnpj`),
    lerLista(`casos?cliente_id=eq.${perfil.id}&select=id,imovel_id`),
    ids.length ? lerLista(`arremate_confirmacao?arrematado_id=in.(${ids.join(',')})&select=arrematado_id`) : [],
    imvs.length ? lerLista(`imovel_anexos?imovel_id=in.(${imvs.join(',')})&tipo=in.(${TIPOS_PROVA.join(',')})&select=imovel_id`) : [],
  ]);
  const docsCaso = casos.length ? await lerLista(`caso_documentos?caso_id=in.(${casos.map((c) => c.id).join(',')})&select=caso_id,tipo,nome,titulo,resumo,pessoa`) : [];
  // RG ou conta de luz que chegou por e-mail no caso, em nome do cliente, já é nosso: não pede de novo.
  const faltam = semPerfil.filter((f) => !docsCaso.some((d) => citaCliente(d, conta?.nome) && DO_CASO.some(([t, r]) => t.test(d.tipo) && r.test(f))));
  const empresa = contaEhEmpresa(conta);
  return {
    // Empresa não tem certidão de casamento: pede os do sócio que representa.
    docs: empresa ? faltam.filter((d) => !/certid/.test(d)) : faltam,
    empresa, assessorado, semProva: arrematesSemProva({ registrados, decididos, anexos, casos, docsCaso }), parcelas: parcelasSemComprovante(arremates),
  };
}

/** O pedido, em até dois parágrafos. '' = nada a pedir. */
export function textoPedidoPendencias(p) {
  if (!p) return '';
  const partes = [];
  if (p.docs.length) {
    partes.push(`Aproveitando: para completar a sua pasta${p.assessorado === false ? ' de documentos' : ' na assessoria'}, preciso de ${juntar(p.docs)}${p.empresa ? ' (do sócio que representa a empresa)' : ''}. Pode mandar a foto ou o PDF aqui mesmo, um por mensagem, que eu guardo.`);
  }
  for (const x of (p.semProva || []).slice(0, 2)) {
    partes.push(`Sobre a sua arrematação (${x.imovel}): para deixar o registro completo, falta ${x.judicial ? 'o auto ou a carta de arrematação' : 'o comprovante de pagamento da compra (ou o auto ou a carta de arrematação, se tiver)'}. Pode mandar aqui mesmo, que eu anexo ao imóvel.`);
  }
  for (const x of p.parcelas.slice(0, 2)) {
    const v = x.vencidas.map((i) => i.rotulo);
    partes.push(`Sobre o parcelamento judicial (${x.imovel}): ${v.length
      ? `ainda não temos o comprovante de pagamento de: ${v.length > 6 ? `${v.length} parcelas, de ${v[0]} até ${v.at(-1)}` : juntar(v)}. Se já pagou, mande por aqui.`
      : x.proxima ? `assim que pagar a ${x.proxima.rotulo} (recomendo até ${dataBR(x.proxima.pagar_ate || x.proxima.venc)}; vence em ${dataBR(x.proxima.venc)}), mande o comprovante por aqui.` : 'mande aqui a guia e o comprovante de cada parcela.'} Assim acompanhamos os prazos e mantemos o registro.`);
  }
  // Sem parcelamento cadastrado: avisa junto com o pedido dos documentos; pasta completa não gera mensagem.
  if (p.assessorado !== false && !p.parcelas.length && !p.semProva?.length && p.docs.length) {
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
    ...(p.semProva || []).map((x) => `- ${x.imovel}: arrematação registrada sem o auto, a carta ou o comprovante de pagamento da compra.`),
    ...p.parcelas.map((x) => `- ${x.imovel}: ${x.vencidas.length ? `sem comprovante registrado de ${x.vencidas.map((i) => i.rotulo).join(', ')}` : 'comprovantes em dia'}.`)];
  return `\n\n## O QUE FALTA DESTE CLIENTE\n${l.join('\n')}\n`
    + 'O sistema acrescenta o pedido sozinho no fim da sua resposta, de tempos em tempos: NÃO peça você esses documentos. Se a pessoa perguntar o que falta, responda com esta lista e diga que pode mandar aqui mesmo. '
    + 'Parcela sem comprovante registrado pode já estar paga: nunca afirme que ela está em atraso, peça o comprovante.';
}
