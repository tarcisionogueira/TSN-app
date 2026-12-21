// Como chamar a pessoa pelo nome do perfil do WhatsApp (15/12). O perfil é texto livre: em 15/12 o lembrete saiu
// "Oi, Deus!" (perfil "Deus é maior") e "Oi, corretor!" (perfil "corretor imobiliário"). Na dúvida, sem nome.
const NAO_E_NOME = new Set(('deus jeova fe amor vida paz gratidao familia mae pai filho filha vovo minha meu eu so a o os as um uma '
  + 'corretor corretora corretores imobiliaria imobiliario imoveis imovel leilao leiloes investidor investidora investimentos '
  + 'advogado advogada advocacia dr dra doutor doutora engenheiro engenheira arquiteto arquiteta contador contadora professor professora pastor pastora '
  + 'loja lojas casa vendas venda empresa grupo oficial cliente contato atendimento suporte comercial eventos studio estudio salao bar restaurante '
  + 'auto oficina construtora construcoes servicos tecnico tecnica motorista delivery store shop whatsapp usuario user admin teste equipe time familia massoterapeuta terapeuta psicologo psicologa dentista fisioterapeuta nutricionista personal enfermeiro enfermeira medico medica espaco clinica instituto escritorio').split(' '));
const semAcento = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Primeiro nome para usar na mensagem, ou '' quando o perfil não traz um nome de pessoa. */
export function nomeDeTratamento(nome) {
  // Nome que a PRÓPRIA pessoa pediu na conversa (21/12, nomeDaConversa): vale como ela escreveu, sem a régua do perfil.
  if (nome && typeof nome === 'object') return limparEscolhido(nome.escolhido);
  // 21/12: ".Andrea do Prado" saiu "Legal, .Andrea!" e "Ferreirinha😀" levava o emoji — pontuação e emoji nas pontas saem.
  const bruto = String(nome || '').trim().replace(/^[^\p{L}]+/u, '');
  if (!bruto || /[@\d]/.test(bruto)) return '';
  const p = bruto.split(/\s+/)[0].replace(/[^\p{L}'’-]+$/u, '');
  if (!/^[\p{L}'’-]{3,30}$/u.test(p) || NAO_E_NOME.has(semAcento(p))) return '';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

/** Como a pessoa pediu para ser chamada: texto curto, só letras/espaço/ponto/hífen, ou ''. */
export function limparEscolhido(v) {
  const t = String(v || '').replace(/[^\p{L}\s.'’-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
  return /\p{L}{2,}/u.test(t) ? t.replace(/(^|\s)(\p{Ll})/gu, (m, a, b) => a + b.toUpperCase()) : '';
}

/**
 * O nome a usar com esta conversa (21/12, dono: "tem pessoas que no WhatsApp não colocam o nome: colocam Deus, família ou
 * até pontuação, e a IA fica chamando dessa forma"). O nome que ela PEDIU (wa_conversas.nome_tratamento) vence o do perfil.
 * Devolve o que `nomeDeTratamento` entende: { escolhido } ou o nome cru do perfil.
 */
export function nomeDaConversa(conv) {
  const e = limparEscolhido(conv?.nome_tratamento);
  return e ? { escolhido: e } : conv?.nome;
}

/** A IA já perguntou como a pessoa prefere ser chamada? (pergunta uma vez só) */
export const RE_PERGUNTOU_NOME = /como (voc[eê] )?(prefere|gostaria de|quer) (que eu te chame|ser chamad[oa]|que eu (o|a) chame)|posso te chamar de/i;
export function jaPerguntouNome(mensagens = []) {
  return mensagens.some((m) => m.autor_tipo === 'ia' && RE_PERGUNTOU_NOME.test(String(m.conteudo || '')));
}

/** "hoje, às 20h" | "amanhã, às 20h" | null (longe: usa a data por extenso). */
export function quandoPerto(data, agoraMs = Date.now()) {
  const ms = Date.parse(data);
  if (!Number.isFinite(ms) || ms <= agoraMs) return null;
  const dia = (x) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(x));
  const [h, m] = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms)).split(':');
  const hora = `${Number(h)}h${m === '00' ? '' : m}`;
  if (dia(ms) === dia(agoraMs)) return `hoje, às ${hora}`;
  return dia(ms) === dia(agoraMs + 24 * 3600e3) ? `amanhã, às ${hora}` : null;
}

/** "Palestra online e gratuita: Como ficar…" → "Como ficar…" (a frase em volta já diz que é a palestra gratuita). */
export const tituloCurto = (t) => String(t || '').replace(/^\s*palestra[^:]*:\s*/i, '').trim();

/** Só confirmou ou agradeceu, sem pergunta nem assunto novo. */
export function soConfirmou(texto) {
  const t = semAcento(String(texto || '')).replace(/[^\p{L}\s?]/gu, ' ').replace(/\s+/g, ' ').trim();
  // sem texto nenhum = mídia (foto, áudio não transcrito): não é confirmação. Só emoji conta.
  if (!String(texto || '').trim() || t.includes('?')) return false;
  return /^((ok(ay)?|okk+|certo|certinho|ta( bom| certo)?|blz|beleza|entendi|combinado|perfeito|joia|show|legal|otimo|obrigad[oa]|muito|valeu|vlw|de|nada|bom|boa|tarde|noite|dia|amem)\s?)*$/.test(t);
}
