/**
 * WHATSAPP DO ARREMATE PARCELADO (10/12, dono).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * Para o assessorado com arremate JUDICIAL PARCELADO que ainda está CONOSCO, o WhatsApp:
 *   1. oferece a guia da parcela quando o dono aprova o envio (modelo `parcela_guia_disponivel`,
 *      botão "Receber a guia" → o PDF vai na própria conversa);
 *   2. lembra o pagamento e cobra o comprovante até o vencimento (`parcela_lembrete_pagamento`,
 *      `parcela_comprovante_pendente`), sempre recomendando pagar no mínimo 1 dia antes. O vencimento
 *      é a cada 30 dias do leilão e a data recomendada (`pagar_ate`) é a do cronograma
 *      (src/utils/parcelamentoArremate.js) — a MESMA regra da tela e do e-mail;
 *   3. dá acesso aos documentos do arremate (link do app, e a IA sabe o que já existe);
 *   4. arquiva o comprovante que a pessoa manda na conversa como `comprovante_parcela` do arremate —
 *      o parcelas-documentos-cron lê, liga à parcela e avisa o dono.
 *
 * "Conosco" = ainda SEM posse E registro concluídos (casos.posse_em e casos.registro_em). Depois dos dois,
 * a guia passa a ser do cliente (a menos que ele contrate acompanhamento — ainda não existe).
 *
 * Envio ativo segue o MESMO interruptor da IA: WA_BOT_ATIVO=1, ou só os números de WA_BOT_TESTE.
 */
import { cronograma, proximaPendente } from '../src/utils/parcelamentoArremate.js';
import { normalizarTelefoneBR } from './_telefone.js';
import { assinarDocumento } from './_storage.js';
import { graph, preencher } from './_wa-modelo-meta.js';
import { MODELOS } from './_wa-modelos.js';
import { lerDocumentoIA, operacoesDaConta, decidirProposta, guardarDireto, perguntarSobre, baixarMidiaWa, enviarWa, PRAZO_RESPOSTA_MS } from './_wa-docs.js';
import { tratarComprovanteDeCompra } from './_wa-comprovante.js';
import { avisarNoCelular } from './_push-equipe.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
export const LINK_DOCUMENTOS = `${BASE}/#/arrematados`;

export const MODELO_GUIA = 'parcela_guia_disponivel';
export const MODELO_LEMBRETE = 'parcela_lembrete_pagamento';
export const MODELO_COMPROVANTE = 'parcela_comprovante_pendente';
export const MODELO_DOCUMENTOS = 'arremate_documentos';

const hdr = () => ({ apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' });
async function ler(path) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: hdr(), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 120)}`);
  return r.json();
}
async function gravar(method, path, body, prefer = 'return=minimal') {
  const r = await fetch(`${SB}/rest/v1/${path}`, { method, headers: { ...hdr(), Prefer: prefer }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 120)}`);
  return prefer.includes('representation') ? r.json() : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const hojeBrasilia = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
export const dataBR = (s) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');
export const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2 });

/** Arremate que a BidPro ainda conduz: judicial, parcelado, com caso aberto e sem posse+registro. */
export function comBidPro({ arr, caso, modalidade }) {
  if (arr?.parcelamento?.forma !== 'parcelado') return false;
  const mod = String(modalidade || arr?.imovel?.modalidade || caso?.tipo_leilao || '').trim().toLowerCase();
  if (mod !== 'judicial') return false;
  if (!caso || caso.concluido_em) return false;
  return !(caso.posse_em && caso.registro_em);
}

/** Telefone do perfil no formato do WhatsApp (55 + DDD + número) ou null. */
export function telefoneWa(t) {
  const d = normalizarTelefoneBR(t);
  return d.length === 10 || d.length === 11 ? `55${d}` : null;
}

/** Mesmo interruptor da IA: ligado para todos, ou só para os números de teste. */
export function podeEnviarPara(tel, env = process.env) {
  if (env.WA_BOT_ATIVO === '1') return true;
  const teste = String(env.WA_BOT_TESTE || '').split(',').map((t) => t.replace(/\D/g, '')).filter((t) => t.length >= 10);
  const d = String(tel || '').replace(/\D/g, '');
  const sem9 = (x) => (x.length === 13 ? x.slice(0, 4) + x.slice(5) : x); // 55 DD 9XXXXXXXX ↔ 55 DD XXXXXXXX
  return teste.some((t) => t === d || sem9(t) === sem9(d));
}

/** "Apartamento em Feira de Santana/BA" — curto o bastante para caber no modelo. */
export function imovelCurto(arr) {
  const t = String(arr?.titulo || '').replace(/\s+/g, ' ').trim();
  const lugar = [arr?.cidade, arr?.estado].filter(Boolean).join('/');
  const base = t || (lugar ? `imóvel em ${lugar}` : 'imóvel arrematado');
  return base.length > 60 ? `${base.slice(0, 57).trim()}…` : base;
}

/** Próxima parcela em aberto (com data recomendada de pagamento) — null se ilegível ou quitado. */
export function proximaParcela(arr, hoje = hojeBrasilia()) {
  try { return proximaPendente(cronograma(arr.parcelamento, { valor: arr.valor_arrematacao, dataArrematacao: arr.data_arrematacao }), hoje); }
  catch (e) { console.warn(`[wa-parcelas] cronograma ilegível ${arr?.id}:`, e?.message || e); return null; }
}

/** Guia da parcela que o DONO já aprovou e enviou (regra de 15/10: nada sai sem a aprovação). */
export function guiaAprovada(arr, idx) {
  const g = arr?.parcelamento?.guias?.[idx];
  return g && g.enviada_em && !g.aguardando_aprovacao && (g.storage_path || g.anexo_id) ? g : null;
}

/** Arremates conduzidos pela BidPro (de um cliente ou de todos), com caso, perfil e modalidade. */
export async function arrematesAtendidos({ userId } = {}) {
  const arrs = await ler(`arrematados?parcelamento->>forma=eq.parcelado${userId ? `&user_id=eq.${userId}` : ''}`
    + '&select=id,user_id,titulo,cidade,estado,imovel_id,valor_arrematacao,data_arrematacao,imovel,parcelamento');
  if (!arrs.length) return [];
  const users = [...new Set(arrs.map((a) => a.user_id).filter((u) => UUID.test(String(u))))];
  const imvIds = [...new Set(arrs.map((a) => a.imovel_id).filter((x) => UUID.test(String(x || ''))))];
  const [casos, perfis, imvs] = await Promise.all([
    users.length ? ler(`casos?cliente_id=in.(${users.join(',')})&select=id,cliente_id,imovel_id,tipo_leilao,posse_em,registro_em,concluido_em&order=created_at.desc`) : [],
    users.length ? ler(`perfis?id=in.(${users.join(',')})&select=id,nome,telefone,role`) : [],
    imvIds.length ? ler(`imoveis_leilao?id=in.(${imvIds.join(',')})&select=id,modalidade,numero_processo`) : [],
  ]);
  const out = [];
  for (const arr of arrs) {
    const caso = casos.find((c) => c.cliente_id === arr.user_id && String(c.imovel_id) === String(arr.imovel_id)) || null;
    const imv = imvs.find((i) => String(i.id) === String(arr.imovel_id)) || null;
    const item = { arr, caso, perfil: perfis.find((p) => p.id === arr.user_id) || null, modalidade: imv?.modalidade || null, processo: imv?.numero_processo || arr.imovel?.numero_processo || null };
    if (comBidPro(item)) out.push(item);
  }
  return out;
}

/** Bloco de contexto para a IA da conversa: o que ela pode dizer e oferecer sobre o arremate. */
export function textoArremateParaIa(itens, hoje = hojeBrasilia()) {
  if (!itens?.length) return '';
  const linhas = itens.map(({ arr, processo }) => {
    const p = proximaParcela(arr, hoje);
    const g = p ? guiaAprovada(arr, p.idx) : null;
    const parc = !p ? 'parcelas quitadas ou cronograma indisponível'
      : `próxima: ${p.rotulo}, ${brl(p.valor)} (valor nominal), recomendado pagar até ${dataBR(p.pagar_ate || p.venc)}, vencimento ${dataBR(p.venc)}`
        + (p.dias_venc < 0 ? ` — vencida há ${-p.dias_venc} dia(s) e SEM comprovante registrado (pode já estar paga: peça o comprovante, não afirme atraso)` : '')
        + (g ? ` · guia JÁ disponível (enviada por e-mail em ${dataBR(g.enviada_em)}) — se a pessoa pedir, responda que vai mandar e inclua [[GUIA]]`
          : ' · guia ainda NÃO disponível (a equipe envia assim que for emitida no processo; nunca invente valor, código ou PIX)');
    return `- ${imovelCurto(arr)}${processo ? ` · processo ${processo}` : ''}: ${parc}`;
  });
  return '\n\n## ARREMATE ACOMPANHADO PELA BIDPRO (esta pessoa já é cliente assessorado — NÃO ofereça produto)\n'
    + `${linhas.join('\n')}\n`
    + 'Regras: a parcela vence a cada 30 dias da data do leilão; recomende SEMPRE pagar no mínimo 1 dia antes do vencimento '
    + '(atraso gera multa de 10% sobre a parcela e as vincendas, art. 895 do CPC). Peça o COMPROVANTE de pagamento aqui mesmo: '
    + 'foto ou PDF que a pessoa mandar nesta conversa é registrado sozinho na parcela — confirme o recebimento. '
    + `Documentos do arremate (guias, comprovantes, cronograma, auto de arrematação) ficam no app: ${LINK_DOCUMENTOS}. `
    + 'Dúvida jurídica, de posse ou registro: escale com [[ESCALAR]].';
}

/** Serviços de cartório do cliente (11/12) para a IA: o que está cobrado, pago e o link — ela nunca inventa valor. */
export async function textoCartorioParaIa(userId) {
  const servs = await ler(`cartorio_servicos?cliente_id=eq.${userId}&status=in.(aguardando_pagamento,custas_cobradas,pago,aguardando_credito,liberado,protocolado,custas_pagas)`
    + '&select=id,tipo,status,honorario,custo_estimado,custas_valor,cobranca_id,cobranca_custas_id,comprovantes,boleto_url,parametros&order=criado_em.desc&limit=5');
  if (!servs.length) return '';
  const ROT = { visualizacao: 'matrícula de visualização', inteiro_teor: 'certidão de inteiro teor da matrícula', averbacao: 'averbação no cartório', registro: 'registro no cartório' };
  const EST = {
    aguardando_pagamento: (x) => `cobrança EM ABERTO de ${brl(Number(x.honorario) + Number(x.custo_estimado))}, link ${BASE}/#/cobranca/${x.cobranca_id}`,
    custas_cobradas: (x) => (x.parametros?.custas_direto && x.boleto_url
      ? `custas do cartório EM ABERTO: ${brl(x.custas_valor)}, boleto do PRÓPRIO cartório (o cliente paga direto ao cartório, não à BidPro): ${x.boleto_url}`
      : `custas do cartório EM ABERTO: ${brl(x.custas_valor)} (valor exato do boleto do cartório), link ${BASE}/#/cobranca/${x.cobranca_custas_id}`),
    pago: () => 'pago; o pedido à ONR está sendo feito', aguardando_credito: () => 'pago; o pedido à ONR está sendo feito', liberado: () => 'honorário pago; a equipe vai protocolar no cartório',
    protocolado: () => 'protocolado no cartório; aguardando o cartório informar as custas', custas_pagas: () => 'custas pagas; a equipe paga o boleto do cartório',
  };
  const linhas = servs.map((x) => `- ${ROT[x.tipo] || x.tipo}: ${(EST[x.status] || (() => x.status))(x)}${(x.comprovantes || []).length ? ' · comprovante já recebido' : ''}`);
  return '\n\n## SERVIÇOS DE CARTÓRIO DESTE CLIENTE (cobrados pela BidPro)\n' + linhas.join('\n') + '\n'
    + 'Regras: custas do cartório são repassadas pelo valor exato do boleto; o honorário é o da tabela da BidPro. Nunca invente '
    + 'valor nem prazo de cartório. Se a pessoa disser que pagou, peça o COMPROVANTE aqui mesmo (foto ou PDF fica anexado ao processo '
    + 'sozinho) e confirme o recebimento. Questionou valor, pediu desconto ou reembolso: escale com [[ESCALAR]].';
}

const corpoDoModelo = (nome) => MODELOS.find((m) => m.name === nome)?.components?.find((c) => c.type === 'BODY')?.text || '';

/** Garante a conversa ligada ao cliente (a resposta dele cai no perfil certo). */
async function ligarConversa(tel, userId, nome) {
  await gravar('POST', 'wa_conversas?on_conflict=telefone', { telefone: tel, user_id: userId, ...(nome ? { nome } : {}), canal: 'oficial' }, 'resolution=merge-duplicates,return=minimal')
    .catch((e) => console.warn('[wa-parcelas] conversa não ligada ao cliente:', e?.message || e));
}

async function registrarEnviada(tel, wamid, texto, tipo = 'template') {
  await gravar('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: tel, canal: 'oficial', direcao: 'enviada', autor: 'equipe', tipo, texto, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
    .catch((e) => console.warn('[wa-parcelas] envio não registrado em wa_mensagens:', e?.message || e));
}

/** Envia um dos modelos de parcela. Devolve { enviado, motivo?, wamid? } — nunca lança. */
export async function enviarModeloParcela({ perfil, nome, vars }) {
  const tel = telefoneWa(perfil?.telefone);
  if (!tel) return { enviado: false, motivo: 'cliente sem telefone válido' };
  if (!podeEnviarPara(tel)) return { enviado: false, motivo: 'WhatsApp em modo teste (número fora da lista)' };
  if (!process.env.WA_TOKEN || !process.env.WA_PHONE_NUMBER_ID) return { enviado: false, motivo: 'WA_TOKEN/WA_PHONE_NUMBER_ID ausentes' };
  // REGRA DO DONO (12/12, regra_negocio `wa_sistema_so_na_janela`): o WhatsApp é RECEPTIVO. O sistema só manda modelo
  // por iniciativa própria com a janela gratuita aberta (o cliente escreveu nas últimas 24 h); fora dela, nada — o
  // canal ativo é o e-mail. Os modelos que a EQUIPE manda (lotes e envio individual no Atendimento) não passam aqui.
  try {
    const r = await fetch(`${SB}/rest/v1/rpc/wa_janela_aberta`, { method: 'POST', headers: hdr(), body: JSON.stringify({ p_tel: tel }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`wa_janela_aberta HTTP ${r.status}`);
    if ((await r.json()) !== true) return { enviado: false, motivo: 'janela de 24 h fechada: o sistema não inicia conversa paga no WhatsApp (vai por e-mail)' };
  } catch (e) {
    return { enviado: false, motivo: `janela de 24 h ilegível (${String(e?.message || e).slice(0, 80)}): na dúvida, não envia` };
  }
  try {
    const env = await graph(`${String(process.env.WA_PHONE_NUMBER_ID).trim()}/messages`, {
      messaging_product: 'whatsapp', to: tel, type: 'template',
      template: { name: nome, language: { code: 'pt_BR' }, components: [{ type: 'body', parameters: vars.map((text) => ({ type: 'text', text: String(text) })) }] },
    });
    const wamid = env?.messages?.[0]?.id;
    if (!wamid) return { enviado: false, motivo: 'Meta não devolveu o id da mensagem' };
    await ligarConversa(tel, perfil.id, perfil.nome);
    await registrarEnviada(tel, wamid, preencher(corpoDoModelo(nome), vars));
    return { enviado: true, wamid };
  } catch (e) {
    console.warn(`[wa-parcelas] modelo ${nome} não saiu:`, e?.message || e);
    return { enviado: false, motivo: String(e?.message || e).slice(0, 200) };
  }
}

const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || 'tudo bem';

/** Guia aprovada pelo dono → oferta no WhatsApp (chamado por api/guia-parcela.js depois do e-mail). */
export async function oferecerGuiaWa({ userId, arrId, parcela, valor, pagarAte }) {
  const itens = await arrematesAtendidos({ userId });
  const it = itens.find((x) => x.arr.id === arrId);
  if (!it) return { enviado: false, motivo: 'arremate fora da régua (não judicial parcelado com a BidPro, ou posse e registro concluídos)' };
  return enviarModeloParcela({ perfil: it.perfil, nome: MODELO_GUIA,
    vars: [primeiroNome(it.perfil?.nome), parcela.rotulo, imovelCurto(it.arr), brl(valor), dataBR(pagarAte)] });
}

/** Lembrete do cron de parcelas: antes da data recomendada pede o pagamento/comprovante; depois, cobra o comprovante. */
export async function lembrarParcelaWa(it, prox) {
  const nome = primeiroNome(it.perfil?.nome);
  if (prox.dias_venc < 0) {
    return enviarModeloParcela({ perfil: it.perfil, nome: MODELO_COMPROVANTE, vars: [nome, prox.rotulo, imovelCurto(it.arr), dataBR(prox.venc)] });
  }
  return enviarModeloParcela({ perfil: it.perfil, nome: MODELO_LEMBRETE,
    vars: [nome, prox.rotulo, imovelCurto(it.arr), dataBR(prox.pagar_ate || prox.venc), dataBR(prox.venc)] });
}

/** Pedido de guia na conversa ("Receber a guia" ou texto). */
export const RE_PEDIU_GUIA = /^\s*receber a guia\s*$|(?:^|[^a-zà-ú])(manda|mande|envia|envie|enviar|mandar|quero|preciso|cad[eê]|receber)(?![a-zà-ú]).{0,25}\b(guia|boleto)\b/i;

/**
 * Entrega a guia aprovada da próxima parcela NA CONVERSA (janela de 24 h aberta pela pessoa): o PDF + o texto
 * com a data recomendada e o PIX/código. Devolve os textos enviados, ou null se não houver guia aprovada.
 */
export async function entregarGuiaNaConversa(tel, userId, { enviarTexto }) {
  const itens = await arrematesAtendidos({ userId });
  for (const it of itens) {
    const p = proximaParcela(it.arr);
    const g = p ? guiaAprovada(it.arr, p.idx) : null;
    if (!g) continue;
    let path = g.storage_path || null, nomeArq = g.nome || 'guia.pdf';
    if (!path && g.anexo_id) {
      const [an] = await ler(`imovel_anexos?id=eq.${g.anexo_id}&select=nome,storage_path`);
      path = an?.storage_path || null; nomeArq = an?.nome || nomeArq;
    }
    if (!path) continue;
    // Link curto: a Meta baixa o arquivo no envio — nada de link longo guardado ou repassado.
    const link = await assinarDocumento(path, 900);
    if (!link) throw new Error('não consegui assinar o PDF da guia');
    const pagarAte = g.vencimento && g.vencimento < (p.pagar_ate || p.venc) ? g.vencimento : (p.pagar_ate || p.venc);
    const legenda = `Guia da ${p.rotulo} · ${imovelCurto(it.arr)}`;
    const env = await graph(`${String(process.env.WA_PHONE_NUMBER_ID).trim()}/messages`, {
      messaging_product: 'whatsapp', to: tel, type: 'document',
      document: { link, filename: String(nomeArq).replace(/[^\w.\- ]+/g, '_').slice(0, 120), caption: legenda },
    });
    const wamid = env?.messages?.[0]?.id;
    if (wamid) await registrarEnviada(tel, wamid, `[documento: ${legenda}]`, 'document');
    const texto = [
      `Aqui está a guia da ${p.rotulo}, no valor de ${brl(g.valor || p.valor)}.`,
      `O recomendado é pagar até ${dataBR(pagarAte)}, pelo menos um dia antes do vencimento (${dataBR(p.venc)}).`,
      g.pix ? `PIX copia e cola:\n${g.pix}` : (g.linha_digitavel ? `Código de barras:\n${g.linha_digitavel}` : ''),
      'Depois de pagar, mande o comprovante aqui mesmo que eu registro na sua parcela.',
    ].filter(Boolean).join('\n\n');
    const idTexto = await enviarTexto(texto);
    if (idTexto) await registrarEnviada(tel, idTexto, texto, 'text');
    return { textos: [legenda, texto] };
  }
  return null;
}

/**
 * PEDIDO DE ARQUIVOS PELO WHATSAPP (14/12, dono): "tenho que ter acesso tanto a carregar como solicitar arquivos".
 * Só os arquivos DA PRÓPRIA conta (a do telefone que escreveu): anexo marcado `arrematado`, de imóvel que ESTA conta
 * arrematou e criado em nome dela (`criado_por`). Dupla trava de propósito: imóvel é compartilhado entre contas (edital e
 * matrícula públicos ficam no mesmo imovel_id) e o dono pediu "uma pessoa não pode ter acesso ao diretório da outra" —
 * sem exceção nem para ele pelo WhatsApp (a conta de outra pessoa ele vê pelo app, onde há login).
 * Verbo de ENVIO obrigatório ("manda/envia/me passa… a matrícula"): "quais documentos preciso?" é pergunta, vai para a IA.
 */
export const RE_PEDIU_DOCS = /(?:^|[^a-zà-ú])(manda|mande|envia|envie|enviar|mandar|me passa|me passe|reenvia|reenvie|baixar|receber)(?![a-zà-ú]).{0,40}\b(documentos?|arquivos?|comprovantes?|rg|cnh|cpf|identidade|procura[cç][aã]o|contra-?cheques?|holerites?|pr[oó]-?labore|declara[cç][aã]o|imposto de renda|irpf|matr[ií]cula|edital|carta de arremata[cç][aã]o|auto de arremata[cç][aã]o|escritura|itbi|itiv|certid[aãoõ]es?|protocolo|recibos?)\b/i;
export const RE_DE_OUTRA_PESSOA = /\b(dele|dela|ele arrematou|ela arrematou|do cliente|da cliente|de outra pessoa|de outro cliente|na conta d[oa] |na pasta d[oa] )\b/i;
const FILTROS_DOC = [
  [/\b(rg|cnh|identidade)\b/i, (a) => a.tipo === 'pessoal_rg_cnh'],
  [/\bcpf\b/i, (a) => a.tipo === 'pessoal_cpf'],
  [/resid[eê]ncia|endere[cç]o/i, (a) => a.tipo === 'pessoal_comprovante_residencia'],
  [/procura[cç][aã]o/i, (a) => a.tipo === 'pessoal_procuracao'],
  [/estado civil|casamento|nascimento|averba|div[oó]rcio/i, (a) => a.tipo === 'pessoal_certidao'],
  [/renda|contra-?cheque|holerite|pr[oó]-?labore|imposto de renda|\birpf\b|declara[cç][aã]o/i, (a) => a.tipo === 'pessoal_renda'],
  [/pessoa(l|is)/i, (a) => !!a.pessoal],
  [/matr[ií]cula/i, (a) => /matricula/i.test(a.tipo) || /matr[ií]cula/i.test(a.nome)],
  [/edital/i, (a) => /edital/i.test(a.tipo) || /edital/i.test(a.nome)],
  [/carta de arremata/i, (a) => a.tipo === 'carta_arrematacao'],
  [/auto de arremata/i, (a) => a.tipo === 'auto_arrematacao'],
  [/escritura/i, (a) => a.tipo === 'escritura'],
  [/itbi|itiv/i, (a) => a.tipo === 'itbi' || /itbi|itiv/i.test(a.nome)],
  [/comprovante|recibo/i, (a) => /comprovante/i.test(a.tipo) || /comprovante|recibo/i.test(a.nome)],
  [/certid/i, (a) => /certid/i.test(a.nome)],
  [/protocolo/i, (a) => /protocolo/i.test(a.nome)],
];
const MAX_DOCS_CONVERSA = 8;

/** Os arquivos da PRÓPRIA conta, dos arremates dela (mais recentes primeiro). */
export async function arquivosDaConta(userId) {
  if (!UUID.test(String(userId || ''))) return { arrs: [], anexos: [] };
  const arrs = await ler(`arrematados?user_id=eq.${userId}&imovel_id=not.is.null&select=id,imovel_id,titulo,cidade,estado,imovel&order=created_at.desc`);
  const imvs = [...new Set(arrs.map((a) => String(a.imovel_id)).filter((x) => UUID.test(x)))];
  const doImovel = imvs.length ? await ler(`imovel_anexos?imovel_id=in.(${imvs.join(',')})&arrematado=eq.true&criado_por=eq.${userId}&storage_path=not.is.null`
    + '&select=id,imovel_id,tipo,nome,storage_path,criado_em&order=criado_em.desc&limit=200') : [];
  // Documentos pessoais (usuario_docs): só os de path no NOSSO bucket — URL externa antiga não é assinável aqui.
  const pessoais = (await ler(`usuario_docs?user_id=eq.${userId}&select=id,tipo,nome,url,criado_em&order=criado_em.desc&limit=100`))
    .filter((d) => d.url && !/^https?:\/\//.test(d.url)).map((d) => ({ ...d, storage_path: d.url, pessoal: true }));
  return { arrs, anexos: [...doImovel, ...pessoais] };
}

/**
 * Entrega na conversa os arquivos que a pessoa pediu (os DELA). Devolve { textos } ou null quando ela não tem arremate
 * com arquivo (aí a IA responde). Os arquivos saem como DOCUMENTO do WhatsApp: a Meta baixa pelo link curto (15 min) no
 * envio e o arquivo fica na conversa — nenhum link de longa duração para o diretório circula.
 */
export async function entregarDocumentosNaConversa(tel, userId, textoPedido, { enviarTexto }) {
  if (RE_DE_OUTRA_PESSOA.test(String(textoPedido || ''))) {
    const t = 'Por segurança, por aqui eu só envio e recebo os arquivos da SUA conta (a deste número). Documento de outra pessoa ela mesma pede pelo WhatsApp dela, ou a equipe acessa pelo app.';
    const id = await enviarTexto(t);
    if (id) await registrarEnviada(tel, id, t, 'text');
    return { textos: [t] };
  }
  const { arrs, anexos } = await arquivosDaConta(userId);
  if (!arrs.length && !anexos.length) return null;
  const filtros = FILTROS_DOC.filter(([re]) => re.test(textoPedido)).map(([, f]) => f);
  const escolhidos = (filtros.length ? anexos.filter((a) => filtros.some((f) => f(a))) : anexos);
  if (!escolhidos.length) {
    const t = anexos.length
      ? 'Não achei esse arquivo nos seus documentos. Me diga qual você procura (RG, comprovante de residência, matrícula, edital, comprovante de pagamento, carta de arrematação…) ou peça "manda meus documentos" que eu envio os mais recentes.'
      : 'Ainda não há arquivos guardados na sua conta. Se quiser guardar algum, é só mandar aqui mesmo.';
    const id = await enviarTexto(t);
    if (id) await registrarEnviada(tel, id, t, 'text');
    return { textos: [t] };
  }
  const enviar = escolhidos.slice(0, MAX_DOCS_CONVERSA);
  const titulo = (a) => (a.pessoal ? 'documento pessoal' : imovelCurto(arrs.find((x) => String(x.imovel_id) === String(a.imovel_id)) || {}));
  let ok = 0;
  for (const a of enviar) {
    const link = await assinarDocumento(a.storage_path, 900);
    if (!link) { console.warn(`[wa-parcelas] anexo ${a.id} sem link assinado (pulado)`); continue; }
    const legenda = `${String(a.nome || a.tipo).slice(0, 80)} · ${titulo(a)}`;
    const env = await graph(`${String(process.env.WA_PHONE_NUMBER_ID).trim()}/messages`, {
      messaging_product: 'whatsapp', to: tel, type: 'document',
      document: { link, filename: String(a.nome || `${a.tipo}.pdf`).replace(/[^\w.\- ]+/g, '_').slice(0, 120), caption: legenda },
    });
    const wamid = env?.messages?.[0]?.id;
    if (wamid) { ok++; await registrarEnviada(tel, wamid, `[documento: ${legenda}]`, 'document'); }
  }
  if (!ok) throw new Error('nenhum arquivo saiu (link ou envio recusado)');
  const resto = escolhidos.length - ok;
  const t = [`Enviei ${ok === 1 ? '1 arquivo' : `${ok} arquivos`} da sua conta.`,
    resto > 0 ? `Tem mais ${resto} no app. Se quiser um específico, me diga qual.` : '',
    'Para guardar um documento novo, é só mandar aqui. Documento pessoal (RG, CPF, comprovante de residência) fica nos seus documentos pessoais; documento do imóvel fica no arremate.'].filter(Boolean).join('\n\n');
  const id = await enviarTexto(t);
  if (id) await registrarEnviada(tel, id, t, 'text');
  return { textos: [t] };
}

/**
 * DOCUMENTO QUE CHEGA NA CONVERSA (14/12, dono — substitui o arquivamento automático): a IA LÊ o arquivo, tenta ligar a
 * uma operação DA PRÓPRIA conta e PERGUNTA antes de guardar; sem ligação, ou de outra pessoa, RECUSA.
 * Exceção (15/12, dono): documento pessoal claramente no nome do próprio cliente é guardado direto. Ver api/_wa-docs.js.
 * Só pergunta com o envio ligado para o número (WA_BOT_ATIVO / WA_BOT_TESTE); desligado, deixa para a equipe no painel
 * "📎 Arquivos" do Atendimento sem marcar nada. Devolve `respondidos`: telefones que já receberam a pergunta/recusa
 * nesta rodada (o responder não chama a IA para a mesma rajada).
 */
export async function arquivarMidiasWa({ resolverUsuario, limite = 2 } = {}) {
  const res = { vistas: 0, guardadas: 0, perguntadas: 0, recusadas: 0, na_fila: 0, ignoradas: 0, fora: 0, falhas: 0, respondidos: [] };
  const desde = new Date(Date.now() - 7 * 86400e3).toISOString();
  const lista = await ler(`wa_mensagens?midia=not.is.null&midia_arquivado_em=is.null&direcao=eq.recebida&tipo=in.(image,document)&criado_em=gt.${encodeURIComponent(desde)}`
    + `&select=id,wamid,telefone,texto,midia,criado_em&order=criado_em.asc&limit=${limite}`);
  for (const m of lista) {
    res.vistas++;
    const marcar = (destino, proposta) => gravar('PATCH', `wa_mensagens?id=eq.${m.id}`, {
      midia_arquivado_em: new Date().toISOString(), midia_destino: String(destino).slice(0, 200), ...(proposta ? { midia_proposta: proposta } : {}),
    });
    try {
      const userId = await resolverUsuario(m.telefone);
      // Comprovante da compra feita pelo link da conversa (24/12): vale também para quem ainda não tem conta ligada ao telefone.
      const compra = podeEnviarPara(m.telefone) && await tratarComprovanteDeCompra({
        m, userId, ler, gravar, enviar: enviarWa, avisar: avisarNoCelular,
        temOperacao: async (id) => (await operacoesDaConta(id)).length > 0,
        lerArquivo: async (x) => { const f = await baixarMidiaWa(x); return f.bytes.length > 15 * 1024 * 1024 ? null : lerDocumentoIA(f.bytes, f.mime); },
      }).catch((e) => { console.warn('[wa-parcelas] comprovante de compra não tratado, segue como documento:', e?.message || e); return false; });
      if (compra) { res.guardadas++; if (!res.respondidos.includes(m.telefone)) res.respondidos.push(m.telefone); continue; }
      if (!userId) { res.fora++; await marcar('telefone sem conta: não guardado'); continue; }
      if (!podeEnviarPara(m.telefone)) { res.fora++; await marcar('IA desligada para o número: não guardado (destine pelo painel 📎 Arquivos)'); continue; }
      const t0 = Date.parse(m.criado_em);
      const vizinhas = await ler(`wa_mensagens?telefone=eq.${encodeURIComponent(m.telefone)}&direcao=eq.recebida&tipo=in.(text,audio)`
        + `&criado_em=gte.${encodeURIComponent(new Date(t0 - 5 * 60e3).toISOString())}&criado_em=lte.${encodeURIComponent(new Date(t0 + 5 * 60e3).toISOString())}&select=texto&limit=10`);
      const contexto = [m.texto, m.midia?.nome, ...vizinhas.map((v) => v.texto)].filter(Boolean).join(' · ');
      const { bytes, mime } = await baixarMidiaWa(m);
      if (bytes.length > 15 * 1024 * 1024) { res.fora++; await marcar('arquivo maior que 15 MB: não guardado'); continue; }
      let leitura = null;
      try { leitura = await lerDocumentoIA(bytes, mime); } catch (e) {
        // Gemini fora: tenta de novo nas próximas rodadas; passados 20 min, pergunta sem a leitura (lista das operações).
        if (Date.now() - t0 < 20 * 60e3) throw e;
        console.warn(`[wa-parcelas] leitura do documento ${m.wamid} falhou, pergunta sem ela:`, e?.message || e);
      }
      const [conta] = await ler(`perfis?id=eq.${userId}&select=nome,razao_social,cnpj,cpf,role`);
      const ops = await operacoesDaConta(userId);
      const decisao = decidirProposta({ leitura, ops, conta, outraPessoaNoTexto: RE_DE_OUTRA_PESSOA.test(contexto), textoConversa: contexto });
      if (decisao.acao === 'ignorar') { res.ignoradas++; await marcar('não é documento: não guardado', { estado: 'ignorado', leitura }); continue; }
      if (decisao.acao === 'guardar') {
        if (await guardarDireto({ m, userId, decisao, leitura }) === 'guardado') res.guardadas++;
        if (!res.respondidos.includes(m.telefone)) res.respondidos.push(m.telefone);
        continue;
      }
      // Outro documento desta pessoa já espera resposta: este entra na fila e é perguntado depois (uma pergunta por vez).
      const [esperando] = await ler(`wa_mensagens?telefone=eq.${encodeURIComponent(m.telefone)}&midia_proposta->>estado=eq.perguntado`
        + `&criado_em=gt.${encodeURIComponent(new Date(Date.now() - PRAZO_RESPOSTA_MS).toISOString())}&select=id&limit=1`);
      if (esperando && decisao.acao !== 'recusar') {
        res.na_fila++; await marcar('na fila: pergunta depois do documento anterior', { estado: 'na_fila', decisao, leitura }); continue;
      }
      const r = await perguntarSobre({ m, decisao, leitura, marcar, conta: { ...conta, id: userId } });
      if (r === 'recusado') res.recusadas++; else res.perguntadas++;
      if (!res.respondidos.includes(m.telefone)) res.respondidos.push(m.telefone);
    } catch (e) {
      res.falhas++;
      console.error(`[wa-parcelas] documento ${m.wamid} não tratado (tenta na próxima rodada):`, e?.message || e);
    }
  }
  return res;
}
