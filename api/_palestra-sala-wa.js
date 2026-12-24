/**
 * LINK DA SALA NA HORA DA PALESTRA (15/12, dono: "enviar para todos que estão com janela aberta ou quem entrar em contato
 * até as 21h; melhore o texto à medida que o tempo for passando").
 *
 * Só texto livre, só no número oficial e só dentro da janela de 24 h (custo zero; quem responde ao modelo do Romualdo abre
 * a janela e recebe). Uma vez por pessoa: não manda a quem já recebeu o link da equipe nem repete se webhook e cron
 * rodarem juntos. Configuração em app_config `wa_sala_palestra`: { sala, titulo, de, inicio, fim, marca } e, na
 * nova transmissão gravada, { publico: 'replay', novos_desde }.
 */
import { nomeDeTratamento, nomeDaConversa } from './_wa-nome.js';
import { ehAutomatica, falaPedeResposta } from './_wa-fluxo.js';
import { filtroReplay, REGRA_FORMATO } from './_wa-recuperacao.js';
import { dispensouLink } from './_wa-retomada.js';
import { linkIndividual } from './_sala-link.js';

const MIN = 60e3;
const JANELA_MS = 24 * 3600e3;
export const TIPO_LINK_SALA = 'link_sala';

/** A configuração, se a hora é agora; senão null. */
export function salaAberta(cfg, agoraMs = Date.now()) {
  if (!cfg?.sala || !cfg.marca) return null;
  // 16/12: a mesma sala em várias sessões (`sessoes`: inícios ISO, 1 h cada). Cada sessão tem a sua marca, então quem
  // recebeu o link de uma sessão pode receber o da seguinte.
  if (Array.isArray(cfg.sessoes)) {
    for (const ini of cfg.sessoes) {
      const i = Date.parse(ini); if (!Number.isFinite(i)) continue;
      const s = salaAberta({ ...cfg, sessoes: undefined, de: undefined, inicio: ini, fim: new Date(i + 60 * MIN).toISOString(), marca: `${cfg.marca}:${String(ini).slice(0, 10)}` }, agoraMs);
      if (s) return s;
    }
    return null;
  }
  const [inicio, fim] = [cfg.inicio, cfg.fim].map((d) => Date.parse(d));
  const de = cfg.de ? Date.parse(cfg.de) : inicio - 10 * MIN; // 16/12, dono: o link sai 10 minutos antes
  return de <= agoraMs && agoraMs < fim && inicio < fim ? { ...cfg, inicioMs: inicio, fimMs: fim } : null;
}
const hora = (ms) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: 'numeric', minute: '2-digit', hour12: false }).format(new Date(ms)).replace(':00', 'h').replace(':', 'h');

export function textoSala(conv, s, agoraMs = Date.now()) {
  const nome = nomeDeTratamento(nomeDaConversa(conv));
  const ini = (t) => (nome ? `${nome}, ${t}` : `Olá! ${t[0].toUpperCase()}${t.slice(1)}`);
  const p = `a palestra *${s.titulo}*`;
  // Transmissão gravada (relatório de 15/12): o vídeo começa do zero para cada um que entra. Nada de "ao vivo" nem "últimos minutos";
  // quem abriu sem som perdeu a palestra, e a condição aparece perto dos 45 min.
  if (s.publico === 'replay') {
    return `${agoraMs < s.inicioMs ? `${ini(`${p} começa às ${hora(s.inicioMs)}, daqui a pouco.`)}\n\nEste é o seu link para entrar:` : `${ini(`${p} já começou.`)}\n\nAo entrar, você acompanha desde o início:`}\n${s.sala}\n\n`
      + 'Separe cerca de 1 hora, porque a condição especial é apresentada no final. Se ficar sem som, toque no vídeo ou no ícone de fone. Qualquer dúvida, me escreve aqui.';
  }
  const passou = agoraMs - s.inicioMs; const falta = s.fimMs - agoraMs;
  if (passou < 0) return `${ini(`${p} começa às ${hora(s.inicioMs)}, daqui a pouco.`)}\n\nJá pode entrar pelo link:\n${s.sala}\n\nTe espero lá! 👊`;
  if (passou < 10 * MIN) return `${ini(`${p} acabou de começar.`)}\n\nEntre agora e acompanhe desde o início:\n${s.sala}\n\nTe espero lá! 👊`;
  if (falta > 25 * MIN) return `${ini(`${p} já está acontecendo e vai até as ${hora(s.fimMs)}.`)}\n\nAinda tem bastante conteúdo pela frente. Entre agora:\n${s.sala}\n\nTe espero lá! 👊`;
  if (falta > 10 * MIN) return `${ini(`${p} está na parte final e vai até as ${hora(s.fimMs)}.`)}\n\nAinda dá tempo de assistir. Entre agora:\n${s.sala}\n\nTe espero lá! 👊`;
  return `${ini(`${p} está nos últimos minutos, até as ${hora(s.fimMs)}.`)}\n\nSe conseguir, entre agora para ver o encerramento:\n${s.sala}`;
}

export function textoSalaParaIa(s, agoraMs = Date.now(), jaTemLink = true) {
  if (!s) return '';
  // 15/12: quem contou algo ou perguntou não recebe o link por cima; a IA responde e decide se o link cabe.
  if (!jaTemLink) return `\n\n## PALESTRA HOJE, ${agoraMs < s.inicioMs ? `COMEÇA ÀS ${hora(s.inicioMs)}` : 'ACONTECENDO AGORA'}: vai até as ${hora(s.fimMs)}. Esta pessoa ainda NÃO recebeu o link da sala. Responda PRIMEIRO ao que ela disse. Se couber, convide em uma frase e inclua a linha [[SALA]]: o sistema cola o link. NÃO inclua [[SALA]] se ela recusou, está irritada ou contou algo delicado (doença, acidente, luto, problema sério). Não escreva link nenhum, não peça e-mail e não ofereça produto.`;
  return `\n\n## PALESTRA HOJE, ${agoraMs < s.inicioMs ? `COMEÇA ÀS ${hora(s.inicioMs)}` : 'ACONTECENDO AGORA'} (vale acima do resto): vai até as ${hora(s.fimMs)}. O sistema JÁ mandou o link da sala nesta conversa: NÃO escreva link nenhum, não peça e-mail nem inscrição, não convide para o grupo e não ofereça produto. Responda curto ao que a pessoa perguntou e convide a entrar pelo link que está acima.${s.publico === 'replay' ? REGRA_FORMATO : ''}`;
}

export async function lerSala(sb) {
  const r = await sb('GET', 'app_config?key=eq.wa_sala_palestra&select=value');
  const v = r?.[0]?.value;
  return salaAberta(typeof v === 'string' ? JSON.parse(v) : v);
}

/** A pessoa disse que já está lá, agradeceu ou recusou: mandar o link de novo seria não ter lido. */
export const RE_SEM_LINK = /\bj[áa]\s+(?:entrei|estou|t[ôo]|vi|assist)|assistindo|\bobrigad|\bagora\s+n[ãa]o\b|^\s*n[ãa]o\s*[.!]*\s*$|\bn[ãa]o\s+(?:posso|vou|consigo\s+hoje|quero|tenho\s+interesse)/i;

/** Manda a quem está na janela e ainda não recebeu. Devolve { enviados: [telefones], falhas }. */
export async function enviarSalaWa({ sb, enviar, s, soTeste = '', pular = () => false, agoraMs = Date.now(), limite = 60 }) {
  const out = { enviados: [], falhas: 0 };
  if (!s) return out;
  const desde = new Date(agoraMs - JANELA_MS + 2 * MIN).toISOString();
  const filtro = filtroReplay(s); // nova transmissão: só quem pediu ou chegou por anúncio depois (15/12)
  const livre = `or=(palestra_lembrete_wa.is.null,palestra_lembrete_wa.neq.${encodeURIComponent(s.marca)})`;
  const convs = await sb('GET', `wa_conversas?canal=eq.oficial&optout_em=is.null&ultima_msg_deles_em=gt.${encodeURIComponent(desde)}&${livre}${filtro}${soTeste}&select=*&order=ultima_msg_deles_em.desc&limit=${limite}`) || [];
  if (!convs.length) return out;
  const codigo = s.publico === 'replay' ? '' : s.sala.split('/').pop(); // na nova transmissão a equipe não manda link à parte
  // Quem recebeu o link da EQUIPE só recebe este se escreveu depois (ex.: respondeu ao modelo): aí o texto é o do momento.
  const ultimoLink = new Map();
  for (const m of codigo && await sb('GET', `wa_mensagens?direcao=eq.enviada&texto=like.${encodeURIComponent(`*${codigo}*`)}&criado_em=gt.${encodeURIComponent(desde)}&select=telefone,criado_em&limit=1000`) || []) {
    const t = Date.parse(m.criado_em); if (!(ultimoLink.get(m.telefone) >= t)) ultimoLink.set(m.telefone, t);
  }
  // A última fala de cada um vem do BANCO, não da fila do chamador: outra rodada pode já ter pego a mensagem (15/12, "Agora não"
  // respondido por uma rodada e link mandado pela outra).
  const ultimaFala = new Map(); // última fala, se for da última hora
  const falas = new Map();      // todas as da janela, da mais nova para a mais antiga: despedida e ofensa não vencem em 60 min (23/12)
  const recente = agoraMs - 60 * MIN;
  for (const m of await sb('GET', `wa_mensagens?direcao=eq.recebida&telefone=in.(${convs.map((c) => c.telefone).join(',')})&criado_em=gt.${encodeURIComponent(desde)}&select=telefone,texto,criado_em&order=criado_em.desc&limit=1000`) || []) {
    if (!falas.has(m.telefone)) falas.set(m.telefone, []);
    falas.get(m.telefone).push(String(m.texto || ''));
    if (!ultimaFala.has(m.telefone) && !(Date.parse(m.criado_em) < recente)) ultimaFala.set(m.telefone, String(m.texto || ''));
  }
  const marcar = (tel, valor, filtro = '') => sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}${filtro}&select=telefone`, { palestra_lembrete_wa: valor, palestra_lembrete_wa_em: new Date(agoraMs).toISOString() }, 'return=representation');
  for (const c of convs) {
    const fala = ultimaFala.get(c.telefone) || '';
    if (pular(c.telefone) || RE_SEM_LINK.test(fala) || ehAutomatica(fala) || falaPedeResposta(fala)) continue;
    if (dispensouLink([...(falas.get(c.telefone) || [])].reverse())) continue;
    if (ultimoLink.has(c.telefone) && !(Date.parse(c.ultima_msg_deles_em) > ultimoLink.get(c.telefone))) continue;
    const meu = await marcar(c.telefone, s.marca, `&${livre}`);
    if (!meu?.length) continue;
    try {
      const sala = await linkIndividual({ sb, telefone: c.telefone, marca: s.marca, sala: s.sala });
      await enviar(c.telefone, textoSala(c, { ...s, sala }, Date.now()));
      out.enviados.push(c.telefone);
    } catch (e) {
      out.falhas++;
      console.error('[palestra-sala] não enviado:', c.telefone.slice(-4), e?.message || e);
      await marcar(c.telefone, c.palestra_lembrete_wa).catch((e2) => console.error('[palestra-sala] marca não devolvida:', e2?.message || e2));
    }
  }
  return out;
}
