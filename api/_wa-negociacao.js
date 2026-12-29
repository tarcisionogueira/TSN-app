/**
 * NEGOCIAÇÃO DO TREINAMENTO (29/12, dono): o preço é o da turma. Se a pessoa questionar, o Fred pergunta se ela fecharia com um
 * valor melhor, e só com o sim sai o preço negociado. Quem decide a etapa é o CÓDIGO: o valor e o link negociados ficam fora do
 * prompt até o sim, então a IA não tem como adiantar. Os marcos também alimentam o supervisor (whatsapp-sdr-aprendizado-cron).
 * Funções puras; `mensagens` = [{ autor_tipo, conteudo }] em ordem.
 */
export const PERGUNTA_NEGOCIACAO = 'Se eu conseguir um valor melhor no treinamento, você fecharia?';
const RE_PERGUNTOU = /\b(?:valor|pre[çc]o|condi[çc][ãa]o) melhor\b[^?]*\bfech\w+[^?]*\?/i;
const RE_QUESTIONOU = /\bcaro\b|\bcarinho\b|\bdesconto|\bpor menos\b|\bmais barato|\b(?:baixar?|abaixar?|reduzir|negociar|melhorar)\b[^.?!]{0,25}\b(?:pre[çc]o|valor)|\b(?:pre[çc]o|valor)\b[^.?!]{0,20}\b(?:melhor|menor|alto|salgado|puxado|pesado)|\b(?:salgado|puxado)\b|\bfora do (?:meu )?or[çc]amento|\bn[ãa]o (?:tenho|cabe|consigo pagar)\b[^.?!]{0,25}\b(?:esse valor|tudo isso|no (?:meu )?(?:bolso|or[çc]amento))|\b(?:era|estava|vi|por)\b[^.?!]{0,20}\b397\b/i;
const RE_NAO = /\b(?:n[ãa]o|nem|depois|talvez|pensar|depende|se for|agora n)\b/i;
const RE_SIM = /^\W*(?:sim|s|fecho|fecharia|fechado|fechava|fechamos|topo|toparia|com certeza|claro|quero|bora|vamos|pode|ok|beleza|blz|uhum|aham|isso|combinado|na hora|agora mesmo|acho que sim|acredito que sim|👍)(?![\wÀ-ú])|\b(?:eu )?(?:fecho|fecharia|topo|toparia)\b/i;
// Código de oferta que não é o da turma nem o da palestra: só o negociado sai assim.
const RE_LINK_NEGOCIADO = /[?&]oferta=(?!TURMA-|PALESTRA-)[A-Z0-9-]{3,}/i;
const texto = (m) => String(m?.conteudo || '');
const eDela = (m) => m?.autor_tipo === 'cliente';
const preco = (v) => new RegExp(`R\\$\\s?${Number(v)}(?!\\d)`);

// Perguntamos "é só o valor que falta?" e ela confirmou: volta a pergunta de fechar (o ensaio de 29/12 parava aqui).
const RE_PERGUNTA_VALOR = /\b(?:valor|pre[çc]o)\b[^?]*\?/i;
const RE_E_O_VALOR = /^\W*(?:sim|isso|s[óo]|[ée] (?:s[óo]|o|mais o|isso))\b|\b(?:valor|pre[çc]o|dinheiro|grana)\b/i;
/** "Se fizer por 500 eu fecho": disse que fecha e o valor dela cobre o negociado (497 a 996). */
const fechaPorValor = (falas) => falas.some((t) => /\b(?:fecho|fecharia|topo|toparia|compro|compraria|pago|pagaria)\b/i.test(t) && !/\bn[ãa]o\b/i.test(t)
  && (t.match(/\d[\d.]*/g) || []).some((v) => { const n = Number(v.replace(/\./g, '')); return n >= 497 && n < 997; }));
const disseSim = (falas) => fechaPorValor(falas) || falas.some((t) => RE_SIM.test(t)) && !falas.some((t) => RE_NAO.test(t));

/**
 * Etapa de agora: null (nada a negociar) · 'perguntar' (questionou o preço que já dissemos) · 'aguardar' (perguntamos e a resposta
 * não foi um sim) · 'liberar' (disse sim agora) · 'liberada' (o valor negociado já foi dado e continua valendo).
 */
export function etapaNegociacao(mensagens = [], precoTurma = 997) {
  if (mensagens.some((m) => !eDela(m) && RE_LINK_NEGOCIADO.test(texto(m)))) return 'liberada';
  const i = mensagens.findLastIndex((m) => !eDela(m));
  if (i < 0) return null;
  const falas = mensagens.slice(i + 1).map(texto).filter((t) => t.trim());
  if (!falas.length) return null;
  let k = i; while (k > 0 && !eDela(mensagens[k - 1])) k -= 1;
  if (mensagens.slice(k, i + 1).some((m) => RE_PERGUNTOU.test(texto(m)))) return disseSim(falas) ? 'liberar' : 'aguardar';
  const nossas = mensagens.filter((m) => !eDela(m)).map(texto);
  const jaPerguntou = nossas.filter((t) => RE_PERGUNTOU.test(t)).length;
  if (jaPerguntou) {
    if (fechaPorValor(falas) || falas.some((t) => /^\W*(?:eu )?(?:fecho|fecharia|topo|toparia)\b/i.test(t) && !RE_NAO.test(t))) return 'liberar';
    if (jaPerguntou < 2 && RE_PERGUNTA_VALOR.test(mensagens.slice(k, i + 1).map(texto).join(' ')) && falas.some((t) => RE_E_O_VALOR.test(t)) && !falas.some((t) => RE_NAO.test(t))) return 'perguntar';
  }
  if (!nossas.some((t) => preco(precoTurma).test(t)) || jaPerguntou >= 2) return null;
  return falas.some((t) => RE_QUESTIONOU.test(t)) ? 'perguntar' : null;
}

/** Instrução da etapa, colada no fim do catálogo. Só 'liberar' e 'liberada' trazem valor e link. */
export function instrucaoNegociacao(etapa, { valor = '', parcela = '', link = '' } = {}) {
  const t = '\n\n## NEGOCIAÇÃO DO TREINAMENTO (dono, 29/12; vale acima da regra de desconto da ficha e antes de sugerir o Investidor Pro): ';
  if (etapa === 'perguntar') return `${t}ela questionou o preço. Em até 3 frases: reconheça sem discutir, lembre que os R$ 997 já são com desconto sobre R$ 1.497 e diga UM ganho ligado ao que ela contou (não liste os bônus). Termine com esta pergunta, e só ela: "${PERGUNTA_NEGOCIACAO}" Não diga nem insinue valor, não mande link, não crie prazo nem vaga, não diga que depende de outra pessoa nem que não tem outro valor. Se ela citar os R$ 397, diga com franqueza que foi uma condição daquele lançamento, já encerrada.`;
  if (etapa === 'aguardar') return `${t}você perguntou se ela fecharia com um valor melhor e a resposta não foi um sim. Não diga nem insinue valor e não repita a pergunta igual. Perguntou "quanto?" ou disse "depende": diga que só vale a pena você tentar se for mesmo o valor que falta e pergunte se é só o valor ou se tem outra dúvida. NUNCA diga que não tem, que não existe ou que não consegue outro valor. Trouxe outra dúvida: responda a ela primeiro. Disse não ou "vou pensar": pergunte uma vez, com leveza, o que mais pesa; se já perguntou, respeite e deixe a porta aberta. Se o problema é mesmo dinheiro agora, apresente o Investidor Pro mensal.`;
  if (etapa === 'liberar' || etapa === 'liberada') return `${t}${etapa === 'liberar' ? 'ela confirmou que fecharia. Responda ao que ela perguntou e dê' : 'esta pessoa já recebeu'} a condição de ${valor}${parcela}, com o mesmo pacote da turma (1 ano do Investidor Pro e os bônus). Para ela vale este preço, não os R$ 997. Link: ${link} . Não existe valor menor: se pedir mais desconto, diga isso com gentileza. Não crie prazo.`;
  return '';
}

// "Não tenho outro valor" fecha a porta que a pergunta abre (ensaio de 29/12): a frase sai do texto nas etapas anteriores ao sim.
const RE_NEGA_VALOR = /\bn[ãa]o (?:tenho|existe|h[áa]|consigo|posso|d[áa]|temos)\b[^.?!]{0,30}\b(?:outr[oa]|menor|melhor|diferente|desconto|baixar|abaixar|reduzir)\b/i;
const semNegarValor = (t) => t.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !RE_NEGA_VALOR.test(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();

/** Garante a etapa na resposta pronta: a pergunta combinada vai sempre, e o link só (e sempre) com o sim. */
export function garantirNegociacao(resposta, etapa, { valor = '', parcela = '', link = '', nome = '', falas = [] } = {}) {
  const cru = String(resposta || '').trim();
  const txt = ['perguntar', 'aguardar'].includes(etapa) ? semNegarValor(cru) || cru : cru;
  if (etapa === 'perguntar') {
    if (RE_PERGUNTOU.test(txt)) return txt;
    const sem = txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\?\s*$/.test(f) && !/https?:\/\//i.test(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return `${sem}\n\n${PERGUNTA_NEGOCIACAO}`.trim();
  }
  if (etapa !== 'liberar' || !link || txt.includes(link)) return txt;
  const junto = falas.join(' ');
  const oferta = `Consegui para você: o treinamento sai por ${valor}${parcela}, com o mesmo pacote, 1 ano do Investidor Pro e os bônus da turma.\n\nÉ só abrir este link e escolher a forma de pagamento:\n${link}`;
  // Trouxe pergunta junto com o sim: a resposta da IA fica e a condição vai embaixo. Senão, o texto é só a condição.
  if (junto.includes('?') || junto.length > 80) {
    const sem = txt.split('\n').filter((l) => !/https?:\/\//i.test(l)).join('\n').trim();
    return `${sem}\n\n${oferta}`.trim();
  }
  return `${nome ? `${nome}, c` : 'C'}${oferta.slice(1)}`;
}

/** Marcos da conversa para o supervisor. `msgs` = [{ autor, texto }] (wa_mensagens) em ordem. */
export function marcosNegociacao(msgs = [], comprou = false) {
  const ms = msgs.map((m) => ({ autor_tipo: m.autor === 'pessoa' ? 'cliente' : 'ia', conteudo: m.texto }));
  const iPerg = ms.findIndex((m) => !eDela(m) && RE_PERGUNTOU.test(texto(m)));
  const iLib = ms.findIndex((m) => !eDela(m) && RE_LINK_NEGOCIADO.test(texto(m)));
  const iPreco = ms.findIndex((m) => !eDela(m) && preco(997).test(texto(m)));
  const questionou = iPreco >= 0 && ms.slice(iPreco + 1).some((m) => eDela(m) && RE_QUESTIONOU.test(texto(m)));
  if (!questionou && iPerg < 0 && iLib < 0) return null;
  const lib = iLib >= 0;
  return { questionou, perguntou: iPerg >= 0, liberou: lib, fora_de_ordem: lib && !(iPerg >= 0 && iPerg < iLib), comprou: !!comprou };
}

/** Uma linha para o supervisor (e para o histórico da rodada). */
export function somarNegociacao(lista = []) {
  const m = lista.filter(Boolean); const n = (k) => m.filter((x) => x[k]).length;
  return { conversas: m.length, questionou: n('questionou'), perguntou: n('perguntou'), liberou: n('liberou'), fora_de_ordem: n('fora_de_ordem'),
    comprou_negociado: m.filter((x) => x.liberou && x.comprou).length, comprou_cheio: m.filter((x) => !x.liberou && x.comprou).length };
}
export const textoNegociacao = (s) => (!s?.conversas ? '(nenhuma conversa chegou ao preço do treinamento nesta semana)'
  : `${s.questionou} questionaram o preço, o Fred perguntou se fechariam em ${s.perguntou}, liberou o valor negociado em ${s.liberou} (${s.fora_de_ordem} sem perguntar antes), ${s.comprou_negociado} compraram no negociado e ${s.comprou_cheio} no preço da turma`);
