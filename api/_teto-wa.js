/**
 * Teto do lance autorizado pelo WhatsApp — fase 4 do "BidPro assessor pelo WhatsApp" (12/12, dono).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * A equipe propõe o teto na oportunidade aprovada (api/oportunidades-cliente.js, acao=propor_teto): o do relatório de
 * mercado ou outro. O cliente é avisado por e-mail e, QUANDO PEDIR na conversa ("autorizar lance", "qual o teto?"),
 * recebe o TEXTO INTEIRO da autorização (o mesmo do app: textoAutorizacao, mesma versão e hash) com os botões
 * "Autorizo este valor" / "Outro valor". Para outro valor ele escreve "teto 180 mil" e recebe o texto com o valor novo.
 *
 * O botão autoriza exatamente o valor que estava NA mensagem citada (teto_wa_wamid → teto_wa_valor), nunca o que
 * estiver gravado depois. Só o cliente dono do telefone (perfil ligado à conversa). Determinístico, sem IA.
 */
import { lerLista, sb, emailAEquipeAutorizacao } from './_atendimento-canal.js';
import { imovelCurto, brl } from './_wa-parcelas.js';
import { SEL_LOTE, sha256, estadoDaOportunidade, VERSAO_AUTORIZACAO, textoAutorizacao } from './_oportunidade-selecionada.js';
import { avisarNoCelular } from './_push-equipe.js';
import { graph } from './_wa-modelo-meta.js';
import { logAtividade } from './_atividade.js';
import { valorEmReais } from './_wa-dossie.js';

const BASE = 'https://www.bidprobrasil.com.br';
export const RE_PEDE_TETO = /\bteto\b|autoriz\w*\s+(?:o\s+|um\s+)?lance|valor\s+m[aá]ximo\s+(?:do|de|para\s+o)\s+lance|limite\s+(?:do|de)\s+lance/i;
export const RE_BOTAO_TETO = /^\s*(autorizo(?:\s+este\s+valor)?|outro\s+valor)\s*[.!]?\s*$/i;

/** "teto 180 mil", "autorizo lance até R$ 180.000,00" → 180000; sem valor → null. */
export function valorDoTexto(t) {
  const m = /(?:r\$\s*)?(\d[\d.,]*\s*(?:mil|k|mi|milh(?:ão|ao|ões|oes))?)/i.exec(String(t || ''));
  return m ? valorEmReais(m[1]) : null;
}

async function enviarAutorizacao(tel, texto) {
  const r = await graph(`${String(process.env.WA_PHONE_NUMBER_ID || '').trim()}/messages`, {
    messaging_product: 'whatsapp', to: tel, type: 'interactive',
    interactive: { type: 'button', body: { text: texto.slice(0, 1024) }, action: { buttons: [
      { type: 'reply', reply: { id: 'teto_autorizo', title: 'Autorizo este valor' } },
      { type: 'reply', reply: { id: 'teto_outro', title: 'Outro valor' } },
    ] } },
  });
  const wamid = r?.messages?.[0]?.id;
  if (!wamid) throw new Error('Meta não devolveu o id da mensagem');
  await sb('wa_mensagens?on_conflict=wamid', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { wamid, telefone: tel, canal: 'oficial', direcao: 'enviada', autor: 'ia', tipo: 'interactive', texto, ocorrido_em: new Date().toISOString() } })
    .catch((e) => console.warn('[teto-wa] mensagem não registrada:', e?.message || e));
  return wamid;
}

/** Aprovadas do cliente, com lote vivo e datas por vir, SEM autorização vigente. */
async function aprovadasSemAutorizacao(clienteId) {
  const linhas = await lerLista(`oportunidades_selecionadas?cliente_id=eq.${clienteId}&status=eq.aprovada&select=*&order=decidida_em.desc&limit=10`);
  if (!linhas.length) return [];
  const ids = [...new Set(linhas.map((l) => l.imovel_id))];
  const [lotes, auts] = await Promise.all([
    lerLista(`imoveis_leilao?id=in.(${ids.join(',')})&select=${SEL_LOTE},ativo`),
    lerLista(`autorizacoes_lance?cliente_id=eq.${clienteId}&revogada_em=is.null&select=oportunidade_id`),
  ]);
  const vivos = new Map(lotes.map((l) => [l.id, l]));
  const comAut = new Set(auts.map((a) => a.oportunidade_id));
  return linhas.filter((l) => !comAut.has(l.id)).map((l) => ({ linha: l, lote: vivos.get(l.imovel_id) }))
    .filter(({ linha, lote }) => lote && lote.ativo !== false && estadoDaOportunidade({ ...linha, status: 'selecionada' }, lote) !== 'expirada');
}

function textoDaMensagem({ linha, valor }) {
  const lote = linha.retrato?.lote || {};
  const texto = textoAutorizacao({ titulo: lote.titulo || lote.tipo, cidade: lote.cidade, uf: lote.estado, valorMaximo: valor, relatorios: linha.retrato?.relatorios });
  const proposta = Number(linha.teto_proposto) || null;
  const aviso = proposta && Math.round(valor) > Math.round(proposta) ? `\n\n⚠️ Este valor está ACIMA do teto que a equipe propôs (${brl(proposta)}).` : '';
  const fim = 'Para autorizar, toque em "Autorizo este valor". Outro valor: escreva, por exemplo, "teto 180 mil".';
  const corpo = `Autorização de lance\n\n${texto}${aviso}\n\n${fim}`;
  // O botão aceita até 1024 caracteres: texto mais longo vai antes, inteiro, e o botão confirma "a autorização acima".
  return corpo.length <= 1024 ? { texto, corpo, antes: null }
    : { texto, antes: `Autorização de lance\n\n${texto}${aviso}`, corpo: `Confirma a autorização acima, até ${brl(valor)}?\n\n${fim}` };
}

/** O cliente pediu o teto / autorizar lance (com ou sem valor). true = respondeu. */
export async function mostrarTetoWa({ perfil, tel, msgs, enviarTexto }) {
  const pedido = [...msgs].reverse().find((m) => RE_PEDE_TETO.test(String(m.texto || '')));
  if (!perfil?.id || !pedido) return false;
  const abertas = await aprovadasSemAutorizacao(perfil.id);
  if (!abertas.length) {
    await enviarTexto('Não há imóvel aprovado esperando autorização de lance. O teto só é definido depois que você aprova um imóvel e a equipe passa pela análise. Quer ver os imóveis que separamos? Escreva "minhas indicações".');
    return true;
  }
  const valorPedido = valorDoTexto(pedido.texto);
  // Qual imóvel: com um só, ele; com vários, o único com proposta; senão pergunta.
  const comProposta = abertas.filter((a) => a.linha.teto_proposto);
  const alvo = abertas.length === 1 ? abertas[0] : comProposta.length === 1 ? comProposta[0] : null;
  if (!alvo) {
    await enviarTexto(`Você tem ${abertas.length} imóveis aprovados sem autorização de lance (${abertas.map((a) => imovelCurto(a.lote)).join('; ')}). Para não autorizar no imóvel errado, faça essa pelo app: ${BASE}/#/`);
    return true;
  }
  const valor = valorPedido || Number(alvo.linha.teto_proposto) || null;
  if (!valor) {
    await enviarTexto(`A equipe ainda está definindo o teto de ${imovelCurto(alvo.lote)} depois da análise. Assim que definir, você recebe por e-mail e autoriza aqui escrevendo "autorizar lance". Se já tem um valor máximo em mente, escreva, por exemplo, "teto 180 mil".`);
    return true;
  }
  if (!alvo.linha.retrato?.relatorios?.mercado || !alvo.linha.retrato?.relatorios?.documental) {
    await enviarTexto(`Esta indicação foi enviada sem os relatórios registrados, e a autorização exige que você os tenha recebido. Peça à equipe para reenviá-la, ou autorize pelo app: ${BASE}/#/`);
    return true;
  }
  const { corpo, antes } = textoDaMensagem({ linha: alvo.linha, valor });
  let wamid;
  try { if (antes) await enviarTexto(antes); wamid = await enviarAutorizacao(tel, corpo); } catch (e) {
    console.warn('[teto-wa] botão não saiu:', e?.message || e);
    await enviarTexto(`Não consegui montar a autorização com botão agora. Autorize pelo app: ${BASE}/#/`);
    return true;
  }
  const r = await sb(`oportunidades_selecionadas?id=eq.${alvo.linha.id}&select=id`, { method: 'PATCH', prefer: 'return=representation', body: { teto_wa_wamid: wamid, teto_wa_valor: valor, teto_wa_em: new Date().toISOString() } });
  if (!r.ok || !(await r.json()).length) throw new Error(`mensagem da autorização não vinculada (HTTP ${r.status})`);
  return true;
}

/** Botões "Autorizo este valor" / "Outro valor". true = respondeu. */
export async function tratarBotaoTeto({ perfil, msgs, enviarTexto }) {
  const botao = [...msgs].reverse().find((m) => RE_BOTAO_TETO.test(String(m.texto || '')));
  if (!botao || !perfil?.id) return false;
  let linha;
  if (botao.contexto_wamid) {
    [linha] = await lerLista(`oportunidades_selecionadas?teto_wa_wamid=eq.${encodeURIComponent(botao.contexto_wamid)}&cliente_id=eq.${perfil.id}&select=*&limit=1`);
    if (!linha) {
      // Citou uma autorização que foi substituída (proposta nova ou outro valor pedido depois): não autoriza o antigo.
      const [velha] = await lerLista(`wa_mensagens?wamid=eq.${encodeURIComponent(botao.contexto_wamid)}&texto=ilike.*Autoriza*lance*&select=wamid&limit=1`);
      if (!velha) return false;
      await enviarTexto('Essa autorização foi substituída por uma mais nova. Escreva "autorizar lance" que eu mando a versão atual.');
      return true;
    }
  } else {
    const abertas = await lerLista(`oportunidades_selecionadas?cliente_id=eq.${perfil.id}&status=eq.aprovada&teto_wa_wamid=not.is.null&select=*&limit=3`);
    if (abertas.length !== 1) return false;
    linha = abertas[0];
  }
  const titulo = imovelCurto(linha.retrato?.lote || {});
  if (/^\s*outro/i.test(botao.texto)) {
    await enviarTexto(`Qual o valor máximo de lance para ${titulo}? Escreva, por exemplo, "teto 180 mil". Eu mando a autorização com o valor novo para você conferir.`);
    return true;
  }
  if (linha.status !== 'aprovada') { await enviarTexto(`A oportunidade de ${titulo} não está mais aberta para autorização. Fale com a equipe por aqui.`); return true; }
  const [loteVivo] = await lerLista(`imoveis_leilao?id=eq.${linha.imovel_id}&select=${SEL_LOTE},ativo&limit=1`);
  if (!loteVivo || loteVivo.ativo === false || estadoDaOportunidade({ ...linha, status: 'selecionada' }, loteVivo) === 'expirada') {
    await enviarTexto(`O leilão de ${titulo} já passou ou o lote saiu da nossa lista. Não registrei autorização. Fale com a equipe por aqui.`);
    return true;
  }
  const valor = Number(linha.teto_wa_valor);
  const relatorios = linha.retrato?.relatorios;
  if (!(valor > 0) || !relatorios?.mercado || !relatorios?.documental) return false;
  const { texto } = textoDaMensagem({ linha, valor });
  const r = await sb('autorizacoes_lance', { method: 'POST', prefer: 'return=representation', body: {
    oportunidade_id: linha.id, cliente_id: perfil.id, imovel_id: linha.imovel_id, valor_maximo: valor, relatorios,
    texto, texto_versao: VERSAO_AUTORIZACAO, texto_sha256: sha256(texto), ip: null,
    user_agent: `whatsapp:${String(botao.telefone || '').slice(-4)}:${botao.wamid || ''}`.slice(0, 200), canal: 'whatsapp',
  } });
  if (r.status === 409) { await enviarTexto(`Já existe uma autorização vigente para ${titulo}. Para mudar o valor, revogue a atual pelo app (${BASE}/#/) e autorize de novo.`); return true; }
  if (!r.ok) throw new Error(`autorização HTTP ${r.status}`);
  const [gravada] = await r.json();
  if (!gravada) throw new Error('autorização não gravada');
  // O botão vale uma vez: a mensagem citada deixa de autorizar.
  await sb(`oportunidades_selecionadas?id=eq.${linha.id}&select=id`, { method: 'PATCH', prefer: 'return=representation', body: { teto_wa_wamid: null } })
    .catch((e) => console.warn('[teto-wa] botão não desvinculado:', e?.message || e));
  await enviarTexto(`Autorização registrada: a equipe pode dar lance em ${titulo} até ${brl(valor)}, e nada acima disso sem uma nova autorização sua.\n\nO valor não inclui comissão do leiloeiro, impostos, registro e débitos do imóvel. Você pode revogar pelo app antes do lance: ${BASE}/#/`);
  try {
    await logAtividade(perfil.id, 'lance_autorizado', `Cliente autorizou lance até ${valor} pelo WhatsApp: ${String(titulo).slice(0, 140)}`, { oportunidade_id: linha.id, autorizacao_id: gravada.id, valor_maximo: valor, canal: 'whatsapp' }, perfil.id);
    const ra = await emailAEquipeAutorizacao({ acao: 'autorizada', titulo: `${titulo} (pelo WhatsApp)`, clienteEmail: perfil.nome || 'O cliente', valorMaximo: valor });
    if (!ra.ok) console.error('[teto-wa] aviso de autorização à equipe não saiu', gravada.id, ra.error);
    await avisarNoCelular([linha.selecionada_por, linha.teto_proposto_por].filter(Boolean), {
      title: 'Lance autorizado pelo WhatsApp', body: `${perfil.nome || 'Cliente'} autorizou lance até ${brl(valor)} em ${titulo}.`,
      url: `${BASE}/#/assessorados/${perfil.id}/oportunidades?nome=${encodeURIComponent(perfil.nome || 'cliente')}`, tag: 'oportunidade',
    });
  } catch (e) { console.error('[teto-wa] depois da autorização', gravada.id, e?.message || e); }
  return true;
}
