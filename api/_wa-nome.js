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
  const bruto = String(nome || '').trim();
  if (!bruto || /[@\d]/.test(bruto)) return '';
  const p = bruto.split(/\s+/)[0];
  if (!/^[\p{L}'’-]{3,30}$/u.test(p) || NAO_E_NOME.has(semAcento(p))) return '';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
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
