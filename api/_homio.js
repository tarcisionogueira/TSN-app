/**
 * Regras PURAS da integração com a Homio (11/11) — sem rede, sem banco, testadas em
 * `scripts/testes/homio-lead.mjs`. Quem faz I/O é `api/homio-lead.js`, `api/ativar-conta.js`
 * e `api/homio-reenvio-cron.js`.
 *
 * A Homio (CRM do lançamento) chama `POST /api/homio-lead` quando alguém preenche o formulário da
 * página dela. O formato exato do corpo depende de como a automação foi montada lá (webhook
 * padrão com o contato inteiro, ou "webhook personalizado" com campos escolhidos à mão), então a
 * leitura aceita os nomes mais comuns de cada campo em vez de exigir um formato só — e devolve o
 * que NÃO conseguiu ler, para a rota responder 400 dizendo qual campo faltou.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const texto = (v) => (v == null ? '' : String(v)).trim();

function primeiro(obj, chaves) {
  for (const k of chaves) {
    const v = texto(obj?.[k]);
    if (v) return v;
  }
  return '';
}

/**
 * Lê o corpo enviado pela Homio. Aceita os campos no nível de cima ou dentro de `contact`,
 * em português ou inglês, e a atribuição (utm) solta, em `utm` ou em `attributionSource`.
 * Devolve `{ email, nome, telefone, contactId, cidade, uf, utm, faltando }` — `faltando` lista os
 * obrigatórios ausentes (nome, e-mail, telefone); cidade e o resto o popup de cadastro pede depois.
 */
export function lerLeadHomio(corpo) {
  const b = (corpo && typeof corpo === 'object') ? corpo : {};
  const c = (b.contact && typeof b.contact === 'object') ? b.contact : {};
  const fontes = [b, c];
  const pegar = (chaves) => { for (const f of fontes) { const v = primeiro(f, chaves); if (v) return v; } return ''; };

  const email = pegar(['email', 'e_mail', 'Email']).toLowerCase().slice(0, 160);

  let nome = pegar(['nome', 'nome_completo', 'full_name', 'fullName', 'name', 'contact_name']);
  if (!nome) {
    const n1 = pegar(['first_name', 'firstName', 'primeiro_nome']);
    const n2 = pegar(['last_name', 'lastName', 'sobrenome']);
    nome = [n1, n2].filter(Boolean).join(' ');
  }
  nome = nome.replace(/\s+/g, ' ').slice(0, 120);

  const telefone = pegar(['telefone', 'whatsapp', 'celular', 'phone', 'phone_number', 'phoneNumber']).slice(0, 25);
  const contactId = pegar(['contact_id', 'contactId', 'id_contato']) || texto(c.id) || '';

  // Cidade e UF (opcionais): com as duas, o popup de cadastro incompleto só pede o aceite dos termos.
  // UF só vale como sigla de 2 letras; cidade sem UF válida é descartada (filtro por região precisa das duas).
  const ufBruta = pegar(['uf', 'estado', 'state']).toUpperCase();
  const uf = /^[A-Z]{2}$/.test(ufBruta) ? ufBruta : '';
  const cidade = uf ? pegar(['cidade', 'city', 'municipio']).replace(/\s+/g, ' ').slice(0, 90) : '';

  const utm = {};
  const atrib = [b.utm, b.attributionSource, c.attributionSource, b.contact_source && { utm_source: b.contact_source }, b, c]
    .filter((x) => x && typeof x === 'object');
  const CAMPOS = {
    utm_source: ['utm_source', 'utmSource'], utm_medium: ['utm_medium', 'utmMedium'],
    utm_campaign: ['utm_campaign', 'utmCampaign', 'campaign'], utm_content: ['utm_content', 'utmContent'],
    utm_term: ['utm_term', 'utmTerm'], gclid: ['gclid'], fbclid: ['fbclid'],
  };
  for (const [campo, nomes] of Object.entries(CAMPOS)) {
    for (const a of atrib) { const v = primeiro(a, nomes); if (v) { utm[campo] = v.slice(0, 200); break; } }
  }

  // Obrigatórios no webhook (dono, 11/11): nome, e-mail e telefone. Exige-se a PRESENÇA; formato
  // errado (só o primeiro nome, celular sem o 9) não derruba a inscrição — a conta nasce e o popup de
  // cadastro pede o dado certo no 1º acesso. Recusar aqui perderia o lead sem a pessoa saber.
  const faltando = [];
  if (!nome) faltando.push('nome');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) faltando.push('email');
  if (telefone.replace(/\D/g, '').length < 8) faltando.push('telefone');
  return { email, nome, telefone, contactId: contactId.slice(0, 80), cidade, uf: cidade ? uf : '', utm, faltando };
}

/** Campanha vem da URL do webhook (`?campanha=...`), não do corpo: quem decide é quem configurou. */
export function campanhaDe(valor) {
  const v = texto(valor).toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
  return v || 'lancamento';
}

/**
 * Texto do e-mail "Ative sua conta" conforme a campanha (05/12, dono).
 * Campanha que começa com `retro` = contato antigo da Homio que se inscreveu num lançamento ANTERIOR
 * (Masterclass de out/26, aula de 26/11) e nunca recebeu a conta: o texto não pode dizer
 * "sua inscrição está confirmada", porque ele não se inscreveu agora. Demais campanhas: texto de sempre.
 */
export function textoAtivacao(campanha) {
  const retroativa = String(campanha || '').startsWith('retro');
  // 11/12: conta pedida na conversa do WhatsApp (a pessoa disse sim à conta gratuita).
  if (campanha === 'whatsapp') {
    return {
      assunto: 'Sua conta gratuita no BidPro Brasil está pronta',
      abertura: 'Como combinamos na nossa conversa pelo WhatsApp, criamos a sua conta Explorador no BidPro Brasil, sem custo.',
    };
  }
  if (retroativa) {
    return {
      assunto: 'Você ganhou uma conta gratuita no BidPro Brasil',
      abertura: 'Como você participou de um dos nossos lançamentos sobre leilão de imóveis, liberamos para você uma conta Explorador no BidPro Brasil, sem custo.',
    };
  }
  return {
    assunto: 'Ative sua conta no BidPro Brasil',
    abertura: 'Sua inscrição no lançamento está confirmada, e com ela você ganhou uma conta Explorador no BidPro Brasil, sem custo.',
  };
}

/**
 * Botão "Falar no WhatsApp" do e-mail de ativação (29/12). Quem se cadastra pela PÁGINA não recebe WhatsApp do sistema:
 * mensagem iniciada por nós fora da janela de 24 h é modelo pago (`regra_negocio` wa.sistema_so_na_janela). Quem toca no
 * botão escreve primeiro, a janela abre sem custo e a IA atende. "inscrição" no texto também conta para o lembrete da
 * palestra (RE_FALOU_PALESTRA). Só para quem se inscreveu: a conta pedida no WhatsApp já conversa com a gente, e o
 * retroativo não se inscreveu em nada. Puro, testável.
 */
export function linkWhatsAtivacao(campanha) {
  const c = String(campanha || '');
  if (c === 'whatsapp' || c.startsWith('retro')) return null;
  return `https://wa.me/551151044959?text=${encodeURIComponent('Oi! Fiz minha inscrição pela página e quero falar com a equipe.')}`;
}

/** Compara o segredo sem vazar tempo. Segredo não configurado = recusa (falha fechada). */
export function segredoConfere(recebido, esperado) {
  const a = Buffer.from(texto(recebido));
  const b = Buffer.from(texto(esperado));
  if (!b.length || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Token de ativação DERIVADO do id do lead (HMAC com o segredo do servidor): dá para remontar o
 * mesmo link a qualquer momento (reenvio do e-mail, aviso repetido à Homio) sem guardar o token
 * cru no banco — lá fica só o hash, que é por onde a rota de ativação encontra o lead.
 * Trocar o segredo invalida os links já enviados (é o efeito desejado se ele vazar).
 */
export function tokenAtivacao(leadId, segredo) {
  if (!texto(leadId) || !texto(segredo)) return null;
  const token = createHmac('sha256', texto(segredo)).update(`ativacao:${texto(leadId)}`).digest('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token) {
  return createHash('sha256').update(texto(token)).digest('hex');
}

export const VALIDADE_ATIVACAO_DIAS = 30;

/**
 * O que a rota de ativação faz com o lead achado pelo token.
 * `gerar_link` = abrir a definição de senha; `login` = a pessoa já definiu a senha dela;
 * `expirado`/`invalido` = mandar ao login (lá existe "esqueci minha senha").
 * A ATIVAÇÃO não é marcada no clique: leitor de link de antivírus/Outlook "clica" sozinho.
 * Quem marca é o cron, quando `perfis.senha_pendente` vira false (a pessoa definiu a senha).
 */
export function decidirAtivacao(lead, agora = Date.now(), senhaPendente = true) {
  if (!lead || !lead.user_id) return 'invalido';
  if (senhaPendente === false) return 'login';
  if (lead.token_expira_em && Date.parse(lead.token_expira_em) < agora) return 'expirado';
  return 'gerar_link';
}

/**
 * Corpo do aviso à Homio. O link só vai no evento `conta_criada` (é ele que a Homio pode mandar por
 * e-mail ou WhatsApp). O evento sai em `evento` E em `event` (17/11): o endpoint deles foi escrito
 * lendo `event`, e um nome divergente aqui viraria aviso "recebido" e ignorado, sem erro de nenhum lado.
 * `em` = quando o aviso foi gerado; `inscrito_em` = quando a pessoa se inscreveu (difere no reenvio).
 */
export function corpoAvisoHomio(evento, lead, linkAtivacao = null) {
  return {
    evento,
    event: evento,
    campanha: lead?.campanha || null,
    email: lead?.email || null,
    nome: lead?.nome || null,
    telefone: lead?.telefone || null,
    contact_id: lead?.homio_contact_id || null,
    ...(evento === 'conta_criada' && linkAtivacao ? { link_ativacao: linkAtivacao } : {}),
    em: new Date().toISOString(),
    inscrito_em: lead?.recebido_em || null,
  };
}

/**
 * QUEM NÃO VEIO DA HOMIO (13/12, dono): "o cliente que não é homio não deve ser direcionado à Homio, para não gerar
 * um repasse indevido". Inscrição feita pela IA do WhatsApp oficial (`ia`), pelo anúncio que abre o WhatsApp (`ctwa`)
 * ou pela fila de inscrição (`fila`) passa pelo /api/homio-lead só para criar a conta: não vira indicado do lançador
 * da Homio (Romualdo), não é avisada à Homio e não é criada como contato lá. NÃO serve `utm_source=whatsapp`: a
 * própria página da Homio usa `whatsapp/org`, e esses são da Homio.
 */
export const MEIOS_FORA_DA_HOMIO = ['ia', 'ctwa', 'fila'];
export function veioDeForaDaHomio(utm) {
  return MEIOS_FORA_DA_HOMIO.includes(String(utm?.utm_medium || '').trim().toLowerCase());
}

/**
 * SINCRONIA HOMIO → BIDPRO (05/12, dono: "todo lead cadastrado tem que vir para o BidPro").
 * Recebe os contatos lidos da API da Homio e decide quem entra AGORA, respeitando o `limite` (o teto
 * diário do e-mail: cada conta nova manda uma ativação). Fica de fora: sem e-mail ou sem telefone (o
 * /api/homio-lead recusaria), e-mail já visto em `homio_leads` (qualquer campanha) e contato com a tag
 * `criou_conta_bidpro` (o fluxo da Homio já registrou a conta). Mais recente primeiro: lead quente
 * vale mais que o de dois meses. Contato com menos de `diasNovo` dias é lead do lançamento CORRENTE
 * (texto de sempre); o resto é retroativo (texto "você ganhou uma conta", ver `textoAtivacao`).
 */
export function escolherParaSincronia(contatos, jaVistos, { limite, agora = Date.now(), diasNovo = 7, campanhaRetro = 'retroativo-2026', campanhaNovo = 'lancamento' } = {}) {
  const vistos = new Set([...(jaVistos || [])].map((e) => String(e || '').trim().toLowerCase()));
  const lista = (Array.isArray(contatos) ? contatos : [])
    .map((c) => ({ c, email: String(c?.email || '').trim().toLowerCase(), quando: Date.parse(c?.dateAdded || '') || 0 }))
    .sort((a, b) => b.quando - a.quando);
  const saida = [];
  const pulados = { sem_email: 0, sem_telefone: 0, ja_na_bidpro: 0, tag_conta: 0 };
  for (const { c, email, quando } of lista) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { pulados.sem_email++; continue; }
    if (vistos.has(email)) { pulados.ja_na_bidpro++; continue; }
    const tags = (Array.isArray(c.tags) ? c.tags : []).map((t) => String(t).toLowerCase());
    if (tags.includes('criou_conta_bidpro')) { pulados.tag_conta++; continue; }
    if (!String(c.phone || '').replace(/\D/g, '')) { pulados.sem_telefone++; continue; }
    vistos.add(email);
    if (saida.length >= Math.max(0, limite ?? 0)) continue;
    const novo = quando && agora - quando < diasNovo * 86400000;
    saida.push({
      campanha: novo ? campanhaNovo : campanhaRetro,
      corpo: {
        contact_id: c.id, first_name: c.firstName || '', last_name: c.lastName || '',
        email, phone: c.phone, city: c.city || '', state: c.state || '',
      },
    });
  }
  return { escolhidos: saida, pulados };
}
