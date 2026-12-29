/**
 * PERGUNTAS, BOTÃO DO WHATSAPP E TESTE do e-mail de oportunidades (29/12, dono). Tudo puro: quem envia é o
 * enviar-alertas-cron, quem recebe a resposta é api/preferencias-email.js.
 *
 * Por que perguntar a cidade: ~70% da base não tem cidade e recebia a lista do Brasil, que abre 18% e clica 1,4%;
 * com cidade são 29% e 5,3%.
 */
import MUNICIPIOS from './_municipios.js';
import { assinarClique, linkRastreado, BASE_EMAIL } from './_link-email.js';
import { distanciaKm } from './_curadoria.js';
import { escapeHtml } from './_sanitize.js';
import { normalizarTelefoneBR } from './_telefone.js';

export const TIPOS_OPORTUNIDADES = new Set(['oportunidades', 'oportunidade_imediata', 'oportunidades_cidade', 'oportunidades_continuar']);

// Cidade de referência de cada DDD (Anatel).
const DDD = {
  11: 'São Paulo/SP', 12: 'São José dos Campos/SP', 13: 'Santos/SP', 14: 'Bauru/SP', 15: 'Sorocaba/SP', 16: 'Ribeirão Preto/SP', 17: 'São José do Rio Preto/SP', 18: 'Presidente Prudente/SP', 19: 'Campinas/SP',
  21: 'Rio de Janeiro/RJ', 22: 'Campos dos Goytacazes/RJ', 24: 'Volta Redonda/RJ', 27: 'Vitória/ES', 28: 'Cachoeiro de Itapemirim/ES',
  31: 'Belo Horizonte/MG', 32: 'Juiz de Fora/MG', 33: 'Governador Valadares/MG', 34: 'Uberlândia/MG', 35: 'Poços de Caldas/MG', 37: 'Divinópolis/MG', 38: 'Montes Claros/MG',
  41: 'Curitiba/PR', 42: 'Ponta Grossa/PR', 43: 'Londrina/PR', 44: 'Maringá/PR', 45: 'Cascavel/PR', 46: 'Francisco Beltrão/PR', 47: 'Joinville/SC', 48: 'Florianópolis/SC', 49: 'Chapecó/SC',
  51: 'Porto Alegre/RS', 53: 'Pelotas/RS', 54: 'Caxias do Sul/RS', 55: 'Santa Maria/RS',
  61: 'Brasília/DF', 62: 'Goiânia/GO', 63: 'Palmas/TO', 64: 'Rio Verde/GO', 65: 'Cuiabá/MT', 66: 'Rondonópolis/MT', 67: 'Campo Grande/MS', 68: 'Rio Branco/AC', 69: 'Porto Velho/RO',
  71: 'Salvador/BA', 73: 'Ilhéus/BA', 74: 'Juazeiro/BA', 75: 'Feira de Santana/BA', 77: 'Vitória da Conquista/BA', 79: 'Aracaju/SE',
  81: 'Recife/PE', 82: 'Maceió/AL', 83: 'João Pessoa/PB', 84: 'Natal/RN', 85: 'Fortaleza/CE', 86: 'Teresina/PI', 87: 'Petrolina/PE', 88: 'Juazeiro do Norte/CE', 89: 'Picos/PI',
  91: 'Belém/PA', 92: 'Manaus/AM', 93: 'Santarém/PA', 94: 'Marabá/PA', 95: 'Boa Vista/RR', 96: 'Macapá/AP', 97: 'Tefé/AM', 98: 'São Luís/MA', 99: 'Imperatriz/MA',
};

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const LOCAIS = new Map(Object.entries(MUNICIPIOS).map(([k, c]) => { const [uf, nome] = k.split('|'); return [`${uf}|${norm(nome)}`, { lat: c[0], lng: c[1] }]; }));
/** "RIO DE JANEIRO" e "Rio De Janeiro" viram "Rio de Janeiro". */
export const nomeCidade = (s) => String(s || '').trim().toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/ (De|Do|Da|Dos|Das|E) /g, (m) => m.toLowerCase());
/** Coordenada do município, ou null quando ele não existe naquela UF. */
export const municipio = (cidade, uf) => LOCAIS.get(`${String(uf || '').toUpperCase()}|${norm(cidade)}`) || null;

/**
 * Até `max` cidades para os botões: a referência do DDD e as vizinhas (90 km) com mais imóveis; sem DDD
 * válido, as maiores do acervo. `acervo` = cidades_com_oportunidade() (pode vir null: sobra a referência).
 */
export function sugerirCidades(telefone, acervo, max = 4) {
  const lista = (Array.isArray(acervo) ? acervo : []).filter((c) => municipio(c.cidade, c.uf)).map((c) => ({ ...c, cidade: nomeCidade(c.cidade) })).sort((a, b) => b.n - a.n);
  const tel = normalizarTelefoneBR(telefone);
  const ref = tel.length === 10 || tel.length === 11 ? DDD[tel.slice(0, 2)] : null;
  const chave = (c) => `${c.uf}|${norm(c.cidade)}`;
  if (!ref) return lista.slice(0, max).map(({ cidade, uf }) => ({ cidade, uf }));
  const [cidade, uf] = ref.split('/');
  const hub = { cidade, uf }, centro = municipio(cidade, uf);
  const perto = lista.filter((c) => chave(c) !== chave(hub) && distanciaKm(centro, municipio(c.cidade, c.uf)) <= 90);
  return [hub, ...perto.slice(0, max - 1).map((c) => ({ cidade: c.cidade, uf: c.uf }))];
}

const DIA = 86400000;
/** Qual pergunta sai no lugar da lista: 'continuar' (última antes da pausa), 'cidade' (uma vez a cada 180 dias) ou null. */
export function perguntaDaVez({ segmento, semCidade, sinais }, agora = Date.now()) {
  if (segmento === 'ultimo_aviso') return 'continuar';
  if (!sinais) return null; // leitura falhou: não sei se já perguntei, então vai a lista
  const quando = sinais.perguntou_cidade_em ? new Date(sinais.perguntou_cidade_em).getTime() : 0;
  return semCidade && agora - quando > 180 * DIA ? 'cidade' : null;
}

const NOME_TIPO = { apartamento: 'Apartamento', casa: 'Casa', terreno: 'Terreno', comercial: 'Imóvel comercial', rural: 'Imóvel rural' };
/** "Casa em Curitiba, 50% abaixo da avaliação". Sem cidade ou desconto confiável devolve null (vale o assunto padrão). */
export function assuntoDoMelhor(im) {
  const d = Math.round(Number(im?.desconto_percentual) || 0);
  const cidade = nomeCidade(im?.cidade);
  if (!cidade || d < 1 || d > 95) return null;
  return `${NOME_TIPO[im.tipo] || 'Imóvel'} em ${cidade}, ${d}% abaixo da avaliação`;
}

// ─── Links e blocos de HTML ─────────────────────────────────────────────────────────────────
const b64 = (s) => Buffer.from(String(s)).toString('base64url');
/** Link da página de resposta. Vale para uma pessoa só; a cidade não entra na assinatura porque ela pode trocar. */
export function linkResposta(userId, acao, tipo, extra = {}) {
  const q = new URLSearchParams({ a: acao, t: tipo, u: b64(userId), s: assinarClique(userId, 'preferencias_email', '/'), ...extra });
  return `${BASE_EMAIL}/api/preferencias-email?${q}`;
}

const botao = (url, texto, cor = '#0D63DB', tinta = '#fff') => `<a href="${escapeHtml(url)}" style="display:block;background:${cor};color:${tinta};text-decoration:none;padding:13px 16px;border-radius:10px;font-weight:700;font-size:15px;text-align:center;margin:0 0 8px;">${escapeHtml(texto)}</a>`;

export function blocoCidades(userId, tipo, cidades) {
  return cidades.map((c) => botao(linkResposta(userId, 'cidade', tipo, { cidade: c.cidade, uf: c.uf }), `${c.cidade} — ${c.uf}`)).join('')
    + botao(linkResposta(userId, 'escolher', tipo), 'Outra cidade', '#eff6ff', '#1d4ed8');
}

/** Pergunta curta no topo da lista de quem já foi perguntado e não respondeu. */
export function blocoPerguntaNoTopo(userId, cidades) {
  return `<div style="margin:0 0 20px;padding:16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
    <div style="font-size:14px;font-weight:800;color:#0f172a;margin-bottom:4px;">Em qual cidade você quer comprar?</div>
    <div style="font-size:13px;color:#475569;line-height:1.5;margin-bottom:12px;">Hoje você recebe imóveis de todo o Brasil. Escolha a cidade e os próximos virão de lá.</div>
    ${blocoCidades(userId, 'oportunidades', cidades)}</div>`;
}

export function blocoWhatsapp(userId, tipo) {
  return `<div style="margin-top:18px;padding:16px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;text-align:center;">
    <div style="font-size:14px;font-weight:800;color:#14532d;margin-bottom:4px;">Quer ajuda para comprar em leilão?</div>
    <div style="font-size:13px;color:#166534;line-height:1.5;margin-bottom:12px;">Conte o que você procura e veja o melhor caminho para arrematar com segurança.</div>
    ${botao(linkRastreado(userId, tipo, '/api/preferencias-email?a=whatsapp'), 'Falar no WhatsApp', '#25D366', '#052e16')}</div>`;
}

/** Link curto abaixo da saudação da lista (a caixa verde fica depois de todos os imóveis). `pos=topo` separa os cliques em atividade_log. */
export function linkWhatsappTopo(userId, tipo) {
  return `<p style="margin:-8px 0 20px;font-size:14px;line-height:1.6;"><a href="${escapeHtml(linkRastreado(userId, tipo, '/api/preferencias-email?a=whatsapp&pos=topo'))}" style="color:#15803d;font-weight:700;">Quer ajuda para comprar? Fale no WhatsApp →</a></p>`;
}

/** E-mail curto com a pergunta ('cidade' ou 'continuar'). */
export function emailPergunta({ qual, userId, nome, cidades = [], semCidade = false, cabecalho, unsubUrl }) {
  const tipo = `oportunidades_${qual}`;
  const p = (t) => `<p style="margin:0 0 16px;color:#475569;font-size:14px;line-height:1.6;">${t}</p>`;
  const oi = `<h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">Olá${nome ? ', ' + escapeHtml(nome) : ''}!</h2>`;
  const corpo = qual === 'cidade'
    ? p('Para enviar só imóveis que fazem sentido para você, preciso saber uma coisa: <strong>em qual cidade você quer comprar?</strong>')
      + p('Toque na cidade. É só isso.') + blocoCidades(userId, tipo, cidades)
    : p('Percebi que os últimos e-mails de oportunidades não foram abertos. <strong>Você quer continuar recebendo?</strong>')
      + botao(linkResposta(userId, 'continuar', tipo), 'Sim, quero continuar', '#059669')
      + (semCidade ? p('<br>Ou escolha a cidade onde quer comprar, e os próximos virão de lá:') + blocoCidades(userId, tipo, cidades) : '')
      + p('<br>Se não responder, os envios ficam bem mais raros. Você não precisa fazer nada.');
  return {
    tipo,
    assunto: qual === 'cidade' ? 'Em qual cidade você quer comprar imóvel?' : 'Quer continuar recebendo as oportunidades?',
    html: `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<div style="max-width:600px;margin:0 auto;padding:24px 16px;">${cabecalho}
  <div style="background:#fff;padding:28px;border-radius:0 0 16px 16px;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
    ${oi}${corpo}${blocoWhatsapp(userId, tipo)}
    <p style="font-size:11px;color:#94a3b8;text-align:center;margin-top:20px;">BidPro Brasil · <a href="${unsubUrl}" style="color:#94a3b8;">Cancelar</a></p>
  </div>
</div></body></html>`,
  };
}
