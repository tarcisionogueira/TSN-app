/**
 * FLUXO DA CONVERSA NO WHATSAPP (15/12, dono: "pode implementar" o diagnóstico das 132 conversas de 10 a 15/12).
 *
 * O que o código decide sozinho, sem IA, porque a IA errava:
 *  - resposta automática de empresa ("agradece seu contato…") não é pessoa: ninguém responde (15 conversas com robô);
 *  - botão da campanha ("Já entrei" / "Agora não") tem resposta própria (12 pessoas na palestra ouviram "bem-vindo ao BidPro");
 *  - quem chega pelo anúncio recebe vaga + grupo + UMA pergunta de tocar (37 de 69 sumiam na primeira mensagem);
 *  - promessa ("te mando o link") sem a entrega na mesma mensagem é refeita (a IA só fala quando a pessoa escreve).
 * Funções puras, testadas em scripts/testes/wa-fluxo.mjs.
 */
import { nomeDeTratamento, quandoPerto, soConfirmou, tituloCurto } from './_wa-nome.js';
import { calendarioCurto } from './_wa-agenda.js';

// ─── Resposta automática de empresa ──────────────────────────────────────────────────────────────────────────────
const RE_AUTO = [
  /\bagradece(?:mos)?\s+(?:pel[oa]\s+|o\s+|a\s+)?(?:seu|sua)\s+(?:contato|mensagem)/i,
  /\bn[ãa]o\s+estamos\s+dispon[íi]ve/i,
  /\b(?:responder|retornar|entrar)emos\b[^?]*(?:assim\s+que|em\s+breve|contato|mensagem|poss[íi]vel)/i,
  /\bem\s+breve\s+(?:te\s+)?(?:retorn|respond)/i,
  /mensagem\s+autom[áa]tica/i,
  /hor[áa]rios?\s+de\s+(?:atendimento|funcionamento)\s*:/i,
  /\bfora\s+do\s+(?:meu\s+|nosso\s+)?hor[áa]rio/i,
  /\bcaso\s+seja\s+(?:o\s+)?(?:seu\s+)?primeiro\s+contato/i,
  /\bcomo\s+(?:podemos|posso)\s+(?:te\s+|lhe\s+)?ajudar/i,
  /\bseja\s+(?:muito\s+)?bem[\s-]?vind/i,
  /\bper[íi]odo\s+de\s+f[ée]rias\b[^?]*\bcontato\b/i,
];
export const ehAutomatica = (texto) => RE_AUTO.some((re) => re.test(String(texto || '').replace(/‎/g, '')));

// ─── Botão da campanha ───────────────────────────────────────────────────────────────────────────────────────────
const limpo = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
/** Botões do modelo, gravados no fim do texto como "[Já entrei · Agora não]". */
export function botoesDoModelo(texto) {
  const m = /\[([^\][\n]+(?:\s·\s[^\][\n]+)*)\]\s*$/.exec(String(texto || ''));
  return m && m[1].includes(' · ') ? m[1].split(' · ').map((b) => b.trim()) : [];
}
/**
 * `nossas`: o que enviamos, do mais novo para o mais velho ({ autor, texto }). Devolve { texto } quando TODAS as falas
 * pendentes são toque em "Já entrei"/"Agora não" de um modelo sobre a palestra; senão null e a IA responde, já vendo o modelo.
 */
export function respostaDoBotao({ falas = [], nossas = [], cfgSala = null, nome = '', replay = null } = {}, agora = Date.now()) {
  const modelo = nossas.find((m) => m.autor === 'equipe' && botoesDoModelo(m.texto).length);
  // Oferta do primeiro mês (01/01/2027): "Agora não" encerra com educação; "Quero conhecer" é com a IA, que pergunta o que a pessoa procura.
  if (modelo && /Investidor Pro por R\$ 1\b/.test(modelo.texto) && falas.length && falas.every((f) => limpo(f) === 'agora nao')) {
    const q = nomeDeTratamento(nome);
    return { acao: 'agora_nao_r1', texto: `Sem problema${q ? `, ${q}` : ''}! Sua conta gratuita continua valendo. Se quiser falar de leilão de imóveis, é só escrever aqui.` };
  }
  if (!modelo || !falas.length || !/ao vivo|palestra|\bsala\b|\baula\b/i.test(modelo.texto)) return null;
  const botoes = botoesDoModelo(modelo.texto).map(limpo);
  const ditas = falas.map(limpo);
  if (!ditas.every((f) => botoes.includes(f))) return null;
  const n = nomeDeTratamento(nome); const oi = n ? `, ${n}` : '';
  const ultima = ditas.at(-1);
  if (ultima === 'agora nao' && replay) return { acao: 'agora_nao_replay', texto: `Sem problema${oi}! ${replay.quando ? `A palestra vai ser transmitida de novo ${replay.quando}` : 'Ainda esta semana a palestra vai ser transmitida de novo'}, de graça. Quer que eu te mande o link por aqui na hora?` };
  if (ultima === 'agora nao') return { acao: 'agora_nao', texto: `Sem problema${oi}! Quando quiser falar de leilão de imóveis ou ver o que tem na sua cidade, é só escrever aqui.` };
  if (ultima !== 'ja entrei') return null;
  const fim = Date.parse(cfgSala?.fim || ''); const de = Date.parse(cfgSala?.de || '');
  if (agora >= de && agora < fim) return { acao: 'na_sala', texto: `Que bom ter você lá${oi}! Assiste com calma. Se ficar alguma dúvida, me escreve aqui que eu respondo.` };
  // 16/12: o Domingos tocou "Já entrei" na manhã seguinte, no aviso da véspera, sem ter assistido (estava de cirurgia), e
  // ouviu "obrigado por ter participado". Toque mais de 3 h depois do aviso, fora da sala, não é presença: pergunta.
  const enviadoEm = Date.parse(modelo.criado_em || '');
  if (Number.isFinite(enviadoEm) && agora - enviadoEm > 3 * 3600e3) {
    return { acao: 'entrei_tarde', texto: `Oi${oi}! Esse botão era do aviso da palestra. Você chegou a assistir?${replay?.quando ? ` Se não deu, ela vai ser transmitida de novo ${replay.quando}, de graça. É só responder SIM que eu te mando o link na hora.` : ''}` };
  }
  return { acao: 'assistiu', texto: `Obrigado por ter participado${oi}! O que da palestra mais combinou com o que você procura?` };
}

// ─── Promoção de aniversário (01/01/2027, dono) ──────────────────────────────────────────────────────────────────
// É o nome, nas redes, do primeiro mês por R$ 1. Quem chega perguntando dela recebe texto fixo: preço e prazo saem do banco, nunca da IA.
const RE_ANIVERSARIO = /\b(?:promo\w*|oferta|desconto|campanha)\b.{0,25}\baniversario\b|\baniversario\b.{0,25}\b(?:promo\w*|oferta|desconto|campanha)\b/;
const reais = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const falaDoAniversario = (falas = []) => RE_ANIVERSARIO.test(limpo(falas.join(' ')));
/**
 * `entrada` = a oferta aberta (ou null: desligada ou vencida); `cheio` = preço normal do plano. Devolve { acao, texto }, ou null quando é
 * com a IA: já respondemos sobre a promoção, a pessoa já assinou ou trouxe outra dúvida junto. Desligada, responde sempre o fechado. Puro.
 */
export function respostaDoAniversario({ falas = [], nossas = [], entrada = null, cheio = null, nome = '', jaAssinou = false } = {}) {
  if (!falaDoAniversario(falas) || nossas.some((m) => falaDoAniversario([m.texto]))) return null;
  const n = nomeDeTratamento(nome); const oi = `Oi${n ? `, ${n}` : ''}!`;
  const pergunta = 'Você quer o imóvel para morar, alugar ou revender?';
  const cheia = !!entrada?.lote_esgotado_em;
  if (!entrada?.codigo || cheia) return { acao: 'aniversario_fechada', texto: `${oi} ${cheia ? `As ${entrada.lote_vagas} vagas do ${entrada.lote_numero}º lote da promoção de aniversário já acabaram.` : 'A promoção de aniversário não está aberta agora.'} Mas posso te ajudar com leilão de imóveis por aqui.\n\n${pergunta}` };
  const dita = limpo(falas.join(' '));
  if (jaAssinou || !(Number(cheio) > 0) || dita.length > 110 || /\b(?:assinei|assinante|assino|pegadinha|cancel\w*|golpe|link|curso|assessoria|pix|boleto)\b/.test(dita)) return null;
  const ate = new Date(Date.parse(entrada.validade_ate) - 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });
  return { acao: 'aniversario', texto: `${oi} Que bom que você veio pela promoção de aniversário 🎉 Ela comemora os 9 anos do Tarcísio nos leilões.\n\nAté ${ate}, o Investidor Pro sai por ${reais(entrada.recorrente_preco)} no primeiro mês. Com ele você vê quanto o imóvel vale e o que dizem o edital e a matrícula, antes de dar o lance.${entrada.limite_relatorios ? ` São até ${entrada.limite_relatorios} análises de cada tipo nesse mês.` : ''}\n\nA partir do segundo mês são ${reais(cheio)} por mês, no mesmo cartão. Você cancela quando quiser, sem multa. Vale para quem nunca assinou.${entrada.lote_vagas ? ` São ${entrada.lote_vagas} vagas neste ${entrada.lote_numero}º lote.` : ''}\n\n${pergunta}` };
}

// ─── Link da sala: só para quem está falando dela ────────────────────────────────────────────────────────────────
/** A última fala pede uma RESPOSTA (contou algo, perguntou, reclamou): o link automático não passa por cima; a IA responde. */
export function falaPedeResposta(texto) {
  const t = String(texto || '').trim();
  if (!t || soConfirmou(t)) return false;
  if (t.length <= 80 && /\b(link|sala|palestra|vaga|aula|entrar|participar|assistir|ao vivo)\b/i.test(t)) return false;
  return !/^(sim|quero|quero sim|sim quero|claro|bora|vou|vou sim|pode|pode mandar|manda|eu quero|com certeza|oi|ola|boa noite|boa tarde|bom dia)$/.test(limpo(t));
}

// ─── Chegada pelo anúncio ────────────────────────────────────────────────────────────────────────────────────────
export const BOTOES_OBJETIVO = [['obj_morar', 'Morar'], ['obj_alugar', 'Alugar'], ['obj_revender', 'Revender']];
/** Só o texto pronto do anúncio (e saudação), sem pergunta nem assunto próprio. */
export function soPediuVaga(falas = []) {
  if (!falas.length) return false;
  const vaga = (t) => t.length <= 140 && !t.includes('?') && !/\bBP-/i.test(t) && /quero (garantir|participar|me inscrever|reservar|assistir)/i.test(t) && /vaga|palestra|aula/i.test(t);
  const saudacao = (t) => /^(oi+|ola|opa|boa noite|boa tarde|bom dia|tudo bem)$/.test(limpo(t));
  const ts = falas.map((t) => String(t || '').trim());
  return ts.some(vaga) && ts.every((t) => vaga(t) || saudacao(t));
}
export function textoChegada({ nome, lanc, grupo }, agora = Date.now()) {
  const n = nomeDeTratamento(nome);
  const quando = quandoPerto(lanc.data, agora) || lanc.curto;
  return `Oi${n ? `, ${n}` : ''}! Sua vaga na palestra *${tituloCurto(lanc.titulo)}* está guardada por este WhatsApp. É ${quando}, online e gratuita.\n\n`
    + `O link da sala sai pelo grupo, entra lá:\n${grupo.link}\n\nE me conta: o imóvel de leilão seria para quê?`;
}

// ─── Prometeu, entrega ───────────────────────────────────────────────────────────────────────────────────────────
const RE_PROMESSA = /\b(?:(?:j[áa]\s+)?te\s+(?:mando|envio|passo)|vou\s+(?:te\s+)?(?:mandar|enviar|passar|separar|buscar|procurar)|(?:mando|envio)\s+(?:j[áa]|agora|em\s+seguida)|j[áa]\s+(?:te\s+)?(?:mando|envio))\b/i;
const RE_OFERECEU = /\b(?:quer|posso|gostaria|prefere)\b[^?]*\b(?:mand|envi|mostr|separ|busc|link|ver\b|veja)[^?]*\?/i;
const RE_ALVO = /link|busca|im[óo]ve|casa|apartamento|terreno|op[çc]/i;
// 22/12: o Mário (campanha Assessoria) disse "estou no aguardo" e ouviu "sua solicitação já está registrada; um especialista
// entra em contato" — ficou sem o link de agendamento, e ninguém ia chamar. Quem marca a reunião é a pessoa, pelo link.
export const RE_CONTATO_PROMETIDO = /\b(?:(?:j[áa]\s+)?est[áa]\s+registrad|(?:foi|ficou)\s+registrad|(?:vai|v[ãa]o|ir[áa]|ir[ãa]o)\s+(?:te\s+)?(?:entrar\s+em\s+contato|chamar|ligar|retornar)|entra(?:r[áa])?\s+em\s+contato\s+com\s+voc[êe]|(?:te|lhe)\s+(?:chama|liga|retorna)\s+(?:em\s+breve|logo|assim\s+que)|(?:passar|passei|passo|encaminhar|encaminhei|repassei|repassar)\s+(?:o\s+)?(?:seu|teu)\s+(?:contato|caso|pedido|n[úu]mero))/i;
/**
 * Condição de lançamento valendo AGORA entra no próprio catálogo, no lugar do preço e do link normais do curso. Com os dois à
 * vista a IA mandava o normal (R$ 997) com a condição da palestra aberta (ensaio de 15/12). Vale de 1 h depois do evento até
 * `fecha_em`; só com link nosso de curso que traga `oferta=`. O preço sai do texto cadastrado ("por R$ 397").
 */
/** A condição de lançamento valendo agora ({ link, id, preco, fim, ate }) ou null. Mesma régua do catálogo. */
export function condicaoVigente(lancamentos = [], agora = Date.now()) {
  for (const l of lancamentos || []) {
    const ini = Date.parse(l?.data) + 3600_000, fim = Date.parse(l?.fecha_em);
    if (l?.ativo === false || !(agora >= ini && agora < fim)) continue;
    const link = (String(l.oferta || '').match(/https:\/\/www\.bidprobrasil\.com\.br\/p\/curso\/[0-9a-f-]{36}\?[^\s]*\boferta=[\w-]+/i) || [])[0];
    if (!link) continue;
    const id = link.match(/curso\/([0-9a-f-]{36})/i)[1];
    const preco = (String(l.oferta).match(/\bpor (R\$ ?\d[\d.]*(?:,\d{2})?)/) || [])[1] || null;
    const ate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(fim));
    return { link, id, preco, fim, ate };
  }
  return null;
}

export function catalogoComCondicao(catalogo = '', lancamentos = [], agora = Date.now()) {
  let linhas = String(catalogo).split('\n');
  for (const c of [condicaoVigente(lancamentos, agora)].filter(Boolean)) {
    const { link, id, preco, ate } = c;
    linhas = linhas.map((x) => (!x.includes(`/p/curso/${id}`) ? x
      : `${(preco ? x.replace(/": R\$\s?[\d.,]*\d/, `": ${preco} na condição especial de lançamento, que vale até ${ate}`) : x).replace(/https:\/\/\S*\/p\/curso\/\S+/, link)} (é o link da condição especial: mande este)`));
  }
  return linhas.join('\n');
}

const RE_PRODUTO = /\b(?:curso|treinamento|aulas?|acesso|suporte|certificado|m[óo]dulos?)\b/i;
const RE_DADO = /\b(?:\d+|um|uma|dois|duas|tr[êe]s|seis|doze)\s+(?:anos?|m[êe]s(?:es)?|semanas?|horas?)\b|vital[íi]ci|para sempre|certificado de conclus/gi;
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
const RE_NAO_SEI = /n[ãa]o (?:tenho|est[áa]|consta|sei|temos|consigo)/i;
/** Ninguém é colocado no grupo: a pessoa entra pelo link que vai na mensagem (30/12, dono). Troca só esse trecho. Puro. */
export function entraPeloLink(resposta = '') {
  const v = '(?:coloc(?:ar|o|ando|amos)|adicion(?:ar|o|ando|amos)|inclu(?:ir|o|indo|ímos)|inser(?:ir|indo)|insiro|p[ôo]r|botar|boto)';
  const re = new RegExp(`(^|[^\\p{L}])(?:(?:eu\\s+)?(?:j[áa]\\s+)?(?:(?:vou|vamos|posso|estou|t[ôo])\\s+)?(?:j[áa]\\s+)?(?:te\\s+${v}|${v}\\s+voc[êe])|(?:j[áa]\\s+)?te\\s+(?:coloquei|adicionei|inclu[íi]))\\s+(?:aqui\\s+)?(?:n[oa]|ao)\\s+(?:nosso\\s+)?grupo`, 'giu');
  return String(resposta || '').split('\n').map((l) => l.split(/(?<=[.!?])\s+/).map((f) => {
    if (!re.test(f)) { re.lastIndex = 0; return f; }
    re.lastIndex = 0;
    // "Posso te colocar no grupo?" vira convite, não pergunta.
    const s = f.replace(re, (_, antes) => `${antes}${antes.trim() || !antes ? 'Entre' : 'entre'} no grupo pelo link abaixo`);
    return s.replace(/\?\s*$/, '.');
  }).join(' ')).join('\n');
}
/** A vaga fica guardada pelo WhatsApp: pedir o e-mail "para concluir a inscrição" é falso (30/12, dono). Troca só essa frase. Puro. */
export function emailOpcional(resposta = '') {
  const cond = /(?:para|pra)\s+(?:eu\s+)?(?:conclu\w+|confirm\w+|registr\w+|complet\w+|finaliz\w+|garant\w+|fazer|fechar)\s+(?:a\s+)?(?:sua\s+)?(?:inscri[çc][ãa]o|vaga)/i;
  return String(resposta || '').split('\n').map((l) => l.split(/(?<=[.!?])\s+/).map((f) => (cond.test(f) && /\?\s*$/.test(f) && /\bnome\b|te cham/i.test(f) && !/e-?mail/i.test(f) ? 'Como posso te chamar?' : /e-?mail/i.test(f) && cond.test(f)
    ? 'Se quiser receber o aviso também por e-mail, me passa o seu? É opcional, a sua vaga já está guardada.' : f)).join(' ')).join('\n');
}
export function semTempoDasAulas(resposta = '', mensagens = []) {
  // 30/12 (dono): duração das aulas só para quem perguntou. A ficha pede; isto segura quando a IA esquece.
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  const dela = mensagens.slice(i + 1).map((m) => String(m.conteudo || '')).join(' ');
  if (/quanto tempo|dura(?:m|r|ç)|minuto|\bhoras?\b|carga hor|\b(?:curt|long)[oa]s?\b|extens[oa]/i.test(dela)) return resposta;
  return String(resposta || '')
    .replace(/,?\s*(?:\(\s*)?(?:(?:que )?(?:duram|t[êe]m|com|de)\s+)?(?:(?:uns|cerca de|entre)\s+)?\d+\s*(?:a|e|-)\s*\d+\s*(?:minutos|min)\b(?:\s+cada(?:\s+uma)?)?(?:\s*\))?/gi, '')
    .replace(/,?\s*(?:e\s+)?(?:somando|totalizando|no total de)\s+(?:cerca de\s+)?1\s*(?:h|hora)\s*(?:e\s*)?50(?:\s*(?:min|minutos))?/gi, '');
}

/**
 * Frases com dado de produto (tempo de acesso, carga horária, suporte) que não está no catálogo nem no contexto. Ensaio de 15/12:
 * a IA afirmou "acesso liberado por um ano" e "suporte com a nossa equipe"; nenhum dos dois existe no cadastro.
 * Só olha quando a pessoa perguntou sobre isso: fora daí, "três meses" costuma ser outro assunto.
 */
export function dadoInventado({ resposta = '', mensagens = [], base = '' } = {}) {
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  const dela = mensagens.slice(i + 1).map((m) => String(m.conteudo || '')).join(' ');
  if (!/\b(?:acesso|horas|carga hor[áa]ria|suporte|certificado|quanto tempo)\b/i.test(dela) || !RE_PRODUTO.test(dela)) return [];
  const fonte = semAcento(base);
  return resposta.split(/(?<=[.!?\n])/).filter((f) => {
    if (!RE_PRODUTO.test(f) || RE_NAO_SEI.test(f) || f.trim().endsWith('?')) return false;
    if ((f.match(RE_DADO) || []).some((d) => !fonte.includes(semAcento(d)))) return true;
    return /\bsuporte\b/i.test(f) && /\bsuporte\b/i.test(dela) && !fonte.includes('suporte');
  });
}

/**
 * A resposta ficou devendo? 'vazia' = não sobrou texto nem ação; 'promessa' = disse que manda e não mandou; 'aceite' = oferecemos imóveis/link, ela disse sim e nada
 * foi junto. `entrega` = a resposta já leva algo (link, imóveis, grupo, inscrição, equipe).
 */
/** Link da Busca escrito pela IA: ela inventa a rota e o filtro (ensaio de 15/12: "#/busca?uf=…", que não abre). Quem monta é o código. */
export const RE_BUSCA_INVENTADA = /https?:\/\/\S*#\/busc\S*/gi;
export function ficouDevendo({ resposta = '', mensagens = [], entrega = false } = {}) {
  if (!entrega && !resposta.trim()) return 'vazia';
  if (!entrega && /#\/busc/i.test(resposta)) return 'busca';
  if (entrega || /https?:\/\//i.test(resposta)) return null;
  if (RE_CONTATO_PROMETIDO.test(resposta)) return 'contato';
  if (resposta.split(/(?<=[.!?\n])/).some((f) => !f.trim().endsWith('?') && RE_PROMESSA.test(f) && RE_ALVO.test(f) && !/\bse\s+(?:voc[êe]|quiser|preferir)/i.test(f))) return 'promessa';
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  const nossa = String(mensagens[i]?.conteudo || '');
  const dela = mensagens.slice(i + 1).map((m) => String(m.conteudo || ''));
  const sim = dela.length > 0 && dela.every((t) => soConfirmou(t) || /^(sim|quero|claro|pode|manda|com certeza)\b.{0,25}$/.test(limpo(t)));
  return sim && RE_OFERECEU.test(nossa) && RE_ALVO.test(nossa) ? 'aceite' : null;
}

const RE_DESPEDIU = /\b(obrigad\w*|valeu|vlw|tchau|ate (logo|mais|breve)|vou pensar|depois (eu |te )?(vejo|falo|retorno|volto|chamo)|mais tarde|agora nao|nao (quero|tenho interesse|preciso))\b|^(nao|n)\b/;
/**
 * A resposta termina sem próximo passo? (23/12, dono: "parou falando que os descontos em leilão costumam impressionar e tive que
 * interagir para retomar".) Sem pergunta, sem link e sem entrega, a conversa morre. Quem se despediu, agradeceu ou disse não fica em paz.
 */
export function semProximoPasso({ resposta = '', falas = [], entrega = false } = {}) {
  if (entrega || !resposta.trim() || /\?|https?:\/\//i.test(resposta)) return false;
  return !falas.some((f) => RE_DESPEDIU.test(limpo(f)));
}
/**
 * REUNIÃO JÁ MARCADA (23/12, Luzia): agendou às 18h29 e ouviu mais de dez perguntas e sete vezes "é só aguardar". `soFechou`: ela só
 * confirmou, agradeceu ou se despediu. `semInterrogatorio`: tira as perguntas da resposta (o caso já tem dono: o especialista).
 */
export const soFechou = (texto) => soConfirmou(texto) || (!String(texto || '').includes('?')
  && /^(?:(?:ok|sim|obg|obrg|obgd|obrigad[oa]|valeu|vlw|igualmente|abracos?|tchau|ate|la|logo|mais|breve|segunda|terca|quarta|quinta|sexta)\s?)+$/.test(limpo(texto)));
export const semInterrogatorio = (texto) => String(texto || '').split('\n')
  .map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\?\W*$/.test(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();

/** A última pergunta de um texto da IA, ou '' (recusa marcador, link e preço: serve só para continuar a conversa). */
export function soAPergunta(texto = '') {
  const q = (String(texto || '').replace(/\[\[[^\]]*\]\]/g, ' ').split(/(?<=[.!?])\s+|\n+/).filter((x) => x.trim().endsWith('?'))).pop()?.trim() || '';
  return q.length > 160 || /https?:|R\$/i.test(q) ? '' : q;
}

/** Já se sabe cidade e valor e nenhum imóvel foi mostrado: é hora de mostrar, não de perguntar mais. */
export function textoHoraDeMostrar(dossie = {}, mensagens = []) {
  const c = (dossie?.cidades_interesse || [])[0];
  if (!c || !(dossie.faixa_capital || dossie.capital_disponivel)) return '';
  if (mensagens.some((m) => m.autor_tipo !== 'cliente' && /#\/imovel\//.test(String(m.conteudo || '')))) return '';
  return '\n\n## HORA DE MOSTRAR IMÓVEIS (siga): você já sabe a cidade e quanto ela tem, e ela ainda não viu nenhum imóvel. Se a mensagem dela não trouxe outra pergunta nem assunto delicado, responda agora com a linha [[ACERVO: …]] usando o que ela contou, em vez de fazer outra pergunta.';
}

const RE_ELOGIO = /^\W*(?:que\s+(?:[óo]timo|legal|bom|bacana|maravilha)|[óo]timo|[óo]tima|excelente|perfeito|maravilha|legal|show)\b/i;
/** Tom: hora certa e o que NÃO repetir da última mensagem (37% das respostas tinham "ótimo/excelente"; 83%, pergunta). */
export function textoTom(mensagens = [], agora = Date.now()) {
  const hora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(agora));
  const nossas = mensagens.filter((m) => m.autor_tipo === 'ia').map((m) => String(m.conteudo || ''));
  const ult = nossas.slice(-2);
  return `\n\n## AGORA: ${hora} (horário de Brasília). Próximos dias: ${calendarioCurto(agora)}. Use este calendário, nunca calcule o dia da semana de cabeça; se a pessoa corrigir uma data, confira aqui. Evento com hora já passada ACABOU: não convide para ele nem diga que ainda vai acontecer.\nNão abra a mensagem com elogio genérico ("que ótimo", "que legal", "excelente"): comece pelo assunto.`
    + (ult.some((t) => RE_ELOGIO.test(t)) ? '\nVocê já fez isso em mensagem recente: nesta, comece direto pelo assunto.' : '')
    + (ult.length === 2 && ult.every((t) => /\?\s*$/.test(t.trim())) ? '\nSuas duas últimas mensagens terminaram em pergunta: se ela perguntou ou contou algo, entregue uma resposta útil primeiro e só pergunte se for indispensável.' : '');
}

// ─── Aprendizado: etapas do funil ────────────────────────────────────────────────────────────────────────────────
// O que sai sozinho (lembrete, despedida, convite, sala, chegada) não é conversa da IA e não pode virar lição sobre ela.
const RE_NOSSA_AUTOMATICA = /vou encerrar nosso atendimento|por aqui no aguardo\. Quando quiser ver mais im|antes de eu te deixar à vontade|vaga fica guardada por este WhatsApp|está guardada por este WhatsApp\. É|Te espero lá! 👊|para ver o encerramento:|^Desculpe a demora!|Passando para lembrar|^Oi[^!]*! A palestra |Assiste com calma|Obrigado por ter participado|Quando quiser falar de leilão de imóveis/i;
export const ehEnvioAutomatico = (m) => m.autor === 'ia' && (['link_sala', 'pedido_ligacao', 'orientacao_ligacao'].includes(m.tipo) || RE_NOSSA_AUTOMATICA.test(String(m.texto || '')));

/** Até onde a conversa chegou. `msgs` em ordem cronológica; `dossie` do perfil ou da conversa. */
export function etapasDaConversa({ msgs = [], dossie = {}, conv = {}, comprou = false } = {}) {
  const i = msgs.findIndex((m) => m.autor !== 'pessoa');
  const primeira = msgs.findIndex((m) => m.autor === 'pessoa');
  const nossaDepois = msgs.findIndex((m, k) => k > primeira && m.autor !== 'pessoa');
  const marco = i < primeira ? i : nossaDepois;   // campanha começou: a resposta dela já conta
  return {
    respondeu: marco >= 0 && msgs.slice(marco + 1).some((m) => m.autor === 'pessoa'),
    cidade: (dossie?.cidades_interesse || []).length > 0,
    valor: !!(dossie?.faixa_capital || dossie?.capital_disponivel),
    imovel: msgs.some((m) => m.autor !== 'pessoa' && /#\/imovel\//.test(String(m.texto || ''))),
    oferta: !!conv?.oferta_em || (conv?.ofertas || []).length > 0,
    comprou,
  };
}
export const NOME_ETAPA = { respondeu: 'responderam', cidade: 'contaram a cidade', valor: 'contaram o valor', imovel: 'receberam imóvel', oferta: 'receberam oferta', comprou: 'compraram' };
export function somarFunil(lista = []) {
  return Object.fromEntries([['conversas', lista.length], ...Object.keys(NOME_ETAPA).map((k) => [k, lista.filter((e) => e[k]).length])]);
}
export const textoFunil = (f) => `${f.conversas} conversas: ${Object.entries(NOME_ETAPA).map(([k, n]) => `${f[k]} ${n}`).join(', ')}`;
