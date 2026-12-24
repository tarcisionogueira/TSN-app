/**
 * DOCUMENTO RECEBIDO PELO WHATSAPP: LER, LIGAR, CONFIRMAR OU RECUSAR (14/12, dono).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * "O ideal é que a IA leia o documento quando é enviado, para tentar gerar uma conexão e perguntar para confirmar de
 * onde é. Se já tiver rastreabilidade através de uma operação de leilão, perguntar se é daquela operação. Se não,
 * perguntar do que é. Se não tiver conexão com nenhuma operação que esteja sendo realizada, recusar o documento."
 *
 * Fluxo (nada entra na pasta do cliente sem o "sim" dele, com UMA exceção, do dono em 15/12: documento PESSOAL
 * claramente no nome do próprio cliente é guardado direto, avisando — ver ehClaramenteDele e guardarDireto):
 *   1. lerDocumentoIA: o Gemini (franquia grátis, mesma chave) lê o PDF/foto e devolve o que é, em nome de quem,
 *      valor, vencimento, processo, endereço.
 *   2. operacoesDaConta: só as da PRÓPRIA conta do telefone — arremates, serviço de cartório aberto, habilitação aberta.
 *   3. decidirProposta: documento de outra pessoa (pessoal com outro titular, ou nenhum vínculo) → RECUSA; uma operação
 *      ligada → "é desse?" com botões; várias sem vínculo claro → lista numerada ("0 = nenhuma"); nenhuma → RECUSA.
 *   4. A resposta da pessoa (tratarRespostaDocumento, no responder) guarda no destino escolhido ou recusa.
 * A proposta vive em wa_mensagens.midia_proposta (migração 20261214b). Arquivo recusado não é guardado em lugar nenhum.
 */
import { cronograma } from '../src/utils/parcelamentoArremate.js';
import { graph } from './_wa-modelo-meta.js';
import { medirGemini } from './_uso.js';
import { avisarSeSemCredito } from './_credito-gemini.js';
import { habilitacaoAberta } from './_aquisicao-wa.js';
import { avisarNoCelular } from './_push-equipe.js';
import { registrarAlerta } from './_alertas.js';
import { provaArrematacao } from './_arremate-prova.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hdr = () => ({ apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' });
async function ler(path) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: hdr(), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 120)}`);
  return r.json();
}
async function gravar(method, path, body, prefer = 'return=representation') {
  const r = await fetch(`${SB}/rest/v1/${path}`, { method, headers: { ...hdr(), Prefer: prefer }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 120)}`);
  return prefer.includes('representation') ? r.json() : null;
}

export const PRAZO_RESPOSTA_MS = 48 * 3600e3;
export const BOTAO_SIM = 'Sim, é desse';
export const BOTAO_NAO = 'Não é';
const ROTULO_TIPO = {
  pessoal_rg_cnh: 'RG/CNH', pessoal_cpf: 'CPF', pessoal_comprovante_residencia: 'comprovante de residência',
  pessoal_certidao: 'certidão de estado civil', pessoal_renda: 'comprovante de renda', pessoal_procuracao: 'procuração', pessoal_outro: 'documento pessoal',
};
const TIPOS_IA = ['rg_cnh', 'cpf', 'comprovante_residencia', 'certidao_estado_civil', 'renda', 'procuracao', 'outro_pessoal',
  'boleto', 'comprovante_pagamento', 'guia_judicial', 'itbi', 'iptu', 'condominio', 'matricula', 'escritura', 'edital',
  'auto_carta_arrematacao', 'certidao_imovel', 'contrato', 'outro_imovel', 'nao_documento'];
const TIPO_PESSOAL_IA = { rg_cnh: 'pessoal_rg_cnh', cpf: 'pessoal_cpf', comprovante_residencia: 'pessoal_comprovante_residencia',
  certidao_estado_civil: 'pessoal_certidao', renda: 'pessoal_renda', procuracao: 'pessoal_procuracao', outro_pessoal: 'pessoal_outro' };

// ───────────────────────────── utilidades puras (testadas em scripts/testes/wa-docs.mjs) ─────────────────────────────
export const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const tokensNome = (s) => semAcento(s).replace(/[^a-z ]+/g, ' ').split(/\s+/).filter((t) => t.length > 1 && !PARTICULAS.has(t));

/**
 * O nome lido no documento é o da conta? `true` / `false` / `null` (não dá para dizer: sem nome de um dos lados).
 * Bate quando o primeiro nome é igual e mais um sobrenome coincide (documento abrevia e corta sobrenomes), ou quando
 * o documento traz um nome só e ele é o primeiro nome da conta.
 */
export function nomeBate(lido, daConta) {
  const a = tokensNome(lido), b = tokensNome(daConta);
  if (!a.length || !b.length) return null;
  if (a[0] !== b[0]) return false;
  if (a.length === 1 || b.length === 1) return true;
  return a.slice(1).some((t) => b.slice(1).includes(t));
}
export const soDigitos = (s) => String(s || '').replace(/\D+/g, '');
/** CPF lido × CPF da conta: `true` / `false` / `null` (algum lado sem os 11 dígitos). */
export function cpfBate(lido, daConta) {
  const a = soDigitos(lido), b = soDigitos(daConta);
  if (a.length !== 11 || b.length !== 11) return null;
  return a === b;
}

/**
 * Documento pessoal CLARAMENTE do titular da conta: CPF igual, ou nome completo compatível. Mais exigente que `nomeBate`
 * (que só evita recusar à toa): aqui todos os nomes do lado mais curto têm de estar no outro, com pelo menos nome e
 * sobrenome — pai e filho "João Silva Santos" × "João Silva Pereira" continua indo para a pergunta.
 */
export function ehClaramenteDele(leitura, conta) {
  if (leitura?.legivel === false) return false;
  const cpf = cpfBate(leitura?.cpf, conta?.cpf);
  if (cpf !== null) return cpf;
  const a = tokensNome(leitura?.pessoa), b = tokensNome(conta?.nome || conta?.razao_social);
  const [curto, longo] = a.length <= b.length ? [a, b] : [b, a];
  return curto.length >= 2 && a[0] === b[0] && curto.every((t) => longo.includes(t));
}

/**
 * Conta em nome de EMPRESA (cliente assessorado PJ)? O RG de um sócio nunca terá o nome da conta: recusar por "outra
 * pessoa" barraria justamente o documento pedido. Nesse caso a pergunta nomeia a pessoa e quem confirma é o cliente.
 */
export function contaEhEmpresa(conta) {
  if (soDigitos(conta?.cnpj).length === 14 || String(conta?.razao_social || '').trim()) return true;
  return /\b(ltda|eireli|epp|mei|s\/a|sociedade|negocios|empreendimentos|imobiliari[ao]|imob|construtora|incorporadora|participacoes|holding|comercio|servicos|investimentos|consultoria|advocacia|associacao|igreja)\b/.test(semAcento(conta?.nome));
}

/** Pontua o quanto a leitura do documento aponta para uma operação. ≥ 3 = vínculo claro. */
export function pontuar(leitura, op, textoConversa = '') {
  if (!op || op.tipo === 'pessoal') return 0;
  let p = 0;
  const proc = soDigitos(leitura?.numero_processo);
  if (proc.length >= 15 && op.processo && proc === soDigitos(op.processo)) p += 5;
  const v = Number(leitura?.valor);
  if (v > 0 && (op.valores || []).some((x) => Math.abs(Number(x) - v) <= 1)) p += 3;
  const lugar = semAcento(`${leitura?.endereco || ''} ${leitura?.cidade || ''} ${leitura?.descricao || ''} ${textoConversa}`);
  if (op.cidade && lugar.includes(semAcento(op.cidade))) p += 1;
  const palavras = tokensNome(`${op.titulo || ''} ${op.endereco || ''}`).filter((t) => t.length >= 4 && !['casa', 'terreno', 'apartamento', 'rua', 'lote', 'quadra', 'feira', 'santana', 'residencial', 'garagem'].includes(t));
  const hits = new Set(palavras.filter((t) => lugar.includes(t)));
  p += Math.min(3, hits.size * 2);
  if (op.matricula && soDigitos(op.matricula).length >= 3 && soDigitos(leitura?.matricula) === soDigitos(op.matricula)) p += 4;
  return p;
}

/**
 * A decisão, sem I/O. Devolve { acao: 'recusar'|'guardar'|'equipe'|'confirmar'|'lista'|'ignorar', motivo, opcoes, proposta? }.
 *   - 'ignorar': não é documento (foto do imóvel, figurinha) — não guarda e deixa a IA conversar.
 */
export function decidirProposta({ leitura, ops, conta, outraPessoaNoTexto = false, textoConversa = '' }) {
  const nomeConta = conta?.nome || conta?.razao_social || '';
  if (outraPessoaNoTexto) return { acao: 'recusar', motivo: 'disse que é de outra pessoa' };
  if (leitura?.tipo === 'nao_documento') return { acao: 'ignorar', motivo: 'não é documento' };
  const titular = leitura?.pessoa || '';
  const nome = nomeBate(titular, nomeConta);
  const cpf = cpfBate(leitura?.cpf, conta?.cpf);
  const deOutro = cpf === false || (cpf !== true && nome === false);
  const tipoPessoal = TIPO_PESSOAL_IA[leitura?.tipo] || (leitura?.categoria === 'pessoal' ? 'pessoal_outro' : null);
  if (tipoPessoal) {
    if (deOutro && contaEhEmpresa(conta)) {
      return { acao: 'confirmar', motivo: 'documento pessoal em conta de empresa', daEmpresa: titular || null, opcoes: [{ tipo: 'pessoal', tipo_doc: tipoPessoal, rotulo: `documentos da conta (${ROTULO_TIPO[tipoPessoal]})` }] };
    }
    if (deOutro) return { acao: 'recusar', motivo: `documento pessoal de outra pessoa (${titular || 'outro CPF'})` };
    return { acao: ehClaramenteDele(leitura, conta) ? 'guardar' : 'confirmar', motivo: 'documento pessoal', opcoes: [{ tipo: 'pessoal', tipo_doc: tipoPessoal, rotulo: `seus documentos pessoais (${ROTULO_TIPO[tipoPessoal]})` }] };
  }
  const deImovel = (ops || []).filter((o) => o.tipo !== 'pessoal');
  // Assessorado mandando papel de arrematação que ainda não cadastramos (15/12, dono: pedimos que mande): quem cadastra é a equipe.
  if (!deImovel.length && !deOutro && ['assessorado', 'assessorado_anual'].includes(conta?.role) && leitura && leitura.tipo !== 'outro_imovel') {
    return { acao: 'equipe', motivo: 'arremate ainda não cadastrado' };
  }
  if (!deImovel.length) return { acao: 'recusar', motivo: 'nenhuma operação em andamento nesta conta' };
  const pont = deImovel.map((o) => ({ o, p: pontuar(leitura, o, textoConversa) })).sort((a, b) => b.p - a.p);
  const melhor = pont[0];
  const claro = melhor.p >= 3 && (pont.length === 1 || melhor.p >= pont[1].p + 2);
  if (deOutro && !claro) return { acao: 'recusar', motivo: `em nome de outra pessoa (${titular}) e sem ligação com operação desta conta` };
  if (claro || deImovel.length === 1) {
    return { acao: 'confirmar', motivo: claro ? `vínculo pela leitura (${melhor.p} pts)` : 'única operação da conta', opcoes: [melhor.o, ...pont.slice(1).map((x) => x.o)], deOutro: deOutro ? titular : null };
  }
  return { acao: 'lista', motivo: 'várias operações sem vínculo claro', opcoes: pont.map((x) => x.o).slice(0, 9), deOutro: deOutro ? titular : null };
}

const descreverLeitura = (l) => {
  if (!l) return 'esse documento';
  const nomes = { boleto: 'o boleto', comprovante_pagamento: 'o comprovante de pagamento', guia_judicial: 'a guia judicial', itbi: 'a guia de ITBI', iptu: 'o IPTU',
    condominio: 'o boleto de condomínio', matricula: 'a matrícula', escritura: 'a escritura', edital: 'o edital', auto_carta_arrematacao: 'o auto/carta de arrematação',
    certidao_imovel: 'a certidão do imóvel', contrato: 'o contrato' };
  const base = nomes[l.tipo] || 'esse documento';
  const valor = Number(l.valor) > 0 ? ` de ${Number(l.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : '';
  const venc = /^\d{4}-\d{2}-\d{2}$/.test(String(l.vencimento || '')) ? `, vencimento ${String(l.vencimento).split('-').reverse().join('/')}` : '';
  return `${base}${valor}${venc}`;
};

/** Texto da pergunta (e se leva botões). */
export function textoPergunta(decisao, leitura, nomeArquivo) {
  const doc = descreverLeitura(leitura);
  const arq = nomeArquivo ? ` (${String(nomeArquivo).slice(0, 60)})` : '';
  const aviso = decisao.deOutro ? `\n\nVi que ele está em nome de ${decisao.deOutro}. Só guardo se for de uma operação sua.`
    : decisao.daEmpresa ? `\n\nEle está em nome de ${decisao.daEmpresa}. Confirme só se for sócio ou representante da empresa.` : '';
  if (decisao.acao === 'confirmar') {
    const o = decisao.opcoes[0];
    const onde = o.tipo === 'pessoal' ? `nos ${o.rotulo}` : `no arremate ${o.rotulo}`;
    return { texto: `Recebi ${doc}${arq}. Guardo ${onde}?${aviso}`, botoes: true };
  }
  const linhas = decisao.opcoes.map((o, i) => `${i + 1}. ${o.rotulo}`).join('\n');
  return { texto: `Recebi ${doc}${arq}. De qual operação ele é?\n\n${linhas}\n0. Nenhuma destas\n\nResponda só com o número.${aviso}`, botoes: false };
}

export function textoRecusa(motivo) {
  return 'Não vou guardar esse documento: '
    + (/outra pessoa|outro CPF/.test(motivo) ? 'ele não é seu e, por segurança, cada conta só guarda os próprios arquivos. O titular pode mandar pelo WhatsApp dele ou pelo app.'
      : /nenhuma operação/.test(motivo) ? 'ele não tem ligação com nenhuma operação em andamento na sua conta. Se for de um arremate ou serviço novo, fale com a equipe primeiro.'
        : 'ele não tem ligação com nenhuma operação sua em andamento.');
}

/** Lê a resposta da pessoa à pergunta pendente. { escolha: índice } · { nao: true } · null (não é resposta). */
export function lerResposta(texto, proposta) {
  const t = semAcento(texto).trim();
  if (!t) return null;
  if (proposta?.modo === 'lista') {
    const n = t.match(/^(?:e (?:a|o) |opcao |numero )?(\d{1,2})\b/);
    if (n) { const i = Number(n[1]); if (i === 0) return { nao: true }; if (i <= (proposta.opcoes || []).length) return { escolha: i - 1 }; }
    if (/^(nenhum|nenhuma|nao e (de )?nenhum)/.test(t)) return { nao: true };
    return null;
  }
  if (/^(sim|s|isso|pode|pode sim|confirmo|correto|exato|certo|e desse|e dessa|e esse|e essa|e sim|isso mesmo|ok|beleza)\b/.test(t)) return { escolha: 0 };
  if (/^(nao|n|nao e|errado|nao e desse|nao e dessa)\b(?! sei| lembro)/.test(t)) return { nao: true };
  return null;
}

// ───────────────────────────────────────────── I/O ─────────────────────────────────────────────
const PROMPT = `Você lê um documento recebido pelo WhatsApp de um cliente de assessoria em leilões de imóveis.
Responda SÓ um JSON, sem texto em volta:
{"tipo": um de ${JSON.stringify(TIPOS_IA)},
 "categoria": "pessoal" | "imovel" | "outro",
 "pessoa": nome do titular do documento pessoal, ou do PAGADOR/sacado/adquirente do documento do imóvel (string ou null),
 "cpf": CPF/CNPJ dessa pessoa (só dígitos) ou null,
 "valor": valor a pagar/pago em reais (número) ou null,
 "vencimento": "AAAA-MM-DD" ou null,
 "numero_processo": número do processo judicial ou null,
 "matricula": número da matrícula do imóvel ou null,
 "endereco": endereço do imóvel citado ou null, "cidade": cidade do imóvel ou null,
 "descricao": uma frase curta do que é o documento,
 "legivel": true | false}
Contrato social, cartão CNPJ e outros documentos da empresa do cliente = "outro_pessoal", categoria "pessoal".
Foto que não é documento (paisagem, imóvel, pessoa, print de conversa) = "nao_documento".`;

/** Lê o documento com o Gemini. Lança com o motivo (o chamador decide se tenta de novo). */
export async function lerDocumentoIA(bytes, mime) {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) throw new Error('GEMINI_API_KEY ausente');
  const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ inline_data: { mime_type: String(mime).split(';')[0], data: Buffer.from(bytes).toString('base64') } }, { text: PROMPT }] }],
      generationConfig: { maxOutputTokens: 800, temperature: 0, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } },
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!r.ok) {
    const det = await r.text().catch(() => '');
    await avisarSeSemCredito(r.status, det);
    throw new Error(`Gemini HTTP ${r.status}: ${det.slice(0, 160)}`);
  }
  const data = await r.json();
  medirGemini(model, data, 'leitura_documento_wa');
  const cand = data?.candidates?.[0];
  if (!cand) throw new Error(`Gemini sem resposta (${data?.promptFeedback?.blockReason || 'sem candidato'})`);
  const txt = (cand.content?.parts || []).map((p) => p?.text || '').join('').trim();
  const j = JSON.parse(txt.replace(/^```(?:json)?|```$/g, '').trim());
  if (!j || typeof j !== 'object' || !TIPOS_IA.includes(j.tipo)) throw new Error(`leitura sem tipo válido: ${txt.slice(0, 120)}`);
  return j;
}

const rotuloArr = (a) => {
  const t = String(a.titulo || a.imovel?.endereco || 'imóvel').replace(/\s+/g, ' ').trim();
  return `${t.length > 70 ? `${t.slice(0, 67)}…` : t}${a.cidade && !semAcento(t).includes(semAcento(a.cidade)) ? ` (${a.cidade})` : ''}`;
};

/** As operações da PRÓPRIA conta: arremates (com imóvel no acervo) e serviços de cartório abertos. */
export async function operacoesDaConta(userId) {
  if (!UUID.test(String(userId || ''))) return [];
  const [arrs, servs] = await Promise.all([
    ler(`arrematados?user_id=eq.${userId}&select=id,imovel_id,titulo,cidade,imovel,valor_arrematacao,parcelamento,data_arrematacao&order=created_at.desc&limit=20`),
    ler(`cartorio_servicos?cliente_id=eq.${userId}&status=in.(aguardando_pagamento,custas_cobradas,pago,aguardando_credito,liberado,protocolado,custas_pagas)&imovel_id=not.is.null&select=id,imovel_id,arrematado_id,custas_valor,honorario,comprovantes&order=atualizado_em.desc&limit=5`),
  ]);
  const ops = [];
  for (const a of arrs) {
    if (!UUID.test(String(a.imovel_id || ''))) continue;
    let valores = [a.valor_arrematacao];
    try { valores = valores.concat((cronograma(a) || []).map((p) => p.valor)); } catch (e) { console.warn('[wa-docs] cronograma ilegível (segue sem parcelas):', e?.message || e); }
    ops.push({ tipo: 'arremate', arrematado_id: a.id, imovel_id: a.imovel_id, rotulo: rotuloArr(a), titulo: a.titulo, cidade: a.cidade,
      forma: a.parcelamento?.forma === 'parcelado' ? 'parcelado' : 'a_vista',
      endereco: a.imovel?.endereco || null, processo: a.imovel?.numero_processo || null, matricula: a.imovel?.matricula || null,
      valores: valores.map(Number).filter((v) => v > 0) });
  }
  for (const s of servs) {
    const arr = arrs.find((a) => a.id === s.arrematado_id);
    const base = ops.find((o) => o.imovel_id === s.imovel_id);
    ops.push({ tipo: 'cartorio', servico_id: s.id, imovel_id: s.imovel_id, arrematado_id: s.arrematado_id || null,
      rotulo: `serviço de cartório${arr ? ` — ${rotuloArr(arr)}` : base ? ` — ${base.rotulo}` : ''}`,
      titulo: arr?.titulo || base?.titulo, cidade: arr?.cidade || base?.cidade, endereco: base?.endereco, processo: base?.processo, matricula: base?.matricula,
      valores: [s.custas_valor, s.honorario, Number(s.custas_valor || 0) + Number(s.honorario || 0)].map(Number).filter((v) => v > 0) });
  }
  return ops;
}

export async function baixarMidiaWa(m) {
  const info = await graph(String(m.midia.id));
  if (!info?.url) throw new Error('Meta não devolveu a URL da mídia');
  const r = await fetch(info.url, { headers: { Authorization: `Bearer ${(process.env.WA_TOKEN || '').trim()}` }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`download da mídia HTTP ${r.status}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  const mime = m.midia.mime || info.mime_type || r.headers.get('content-type') || 'application/octet-stream';
  const ext = /pdf/.test(mime) ? 'pdf' : /png/.test(mime) ? 'png' : /jpe?g/.test(mime) ? 'jpg' : /webp/.test(mime) ? 'webp' : 'bin';
  return { bytes, mime, ext };
}

async function registrar(tel, wamid, texto, tipo) {
  await gravar('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: tel, canal: 'oficial', direcao: 'enviada', autor: 'ia', tipo, texto, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
    .catch((e) => console.warn('[wa-docs] envio não registrado em wa_mensagens:', e?.message || e));
}
/** Envia texto (com botões Sim/Não quando pedido) e registra. Devolve o wamid ou lança. */
export async function enviarWa(tel, texto, botoes = false) {
  const body = botoes
    ? { messaging_product: 'whatsapp', to: tel, type: 'interactive', interactive: { type: 'button', body: { text: texto.slice(0, 1024) }, action: { buttons: [
      { type: 'reply', reply: { id: 'doc_sim', title: BOTAO_SIM } }, { type: 'reply', reply: { id: 'doc_nao', title: BOTAO_NAO } }] } } }
    : { messaging_product: 'whatsapp', to: tel, type: 'text', text: { body: texto.slice(0, 4000) } };
  const env = await graph(`${String(process.env.WA_PHONE_NUMBER_ID).trim()}/messages`, body);
  const wamid = env?.messages?.[0]?.id;
  if (!wamid) throw new Error(`WhatsApp não aceitou a mensagem: ${JSON.stringify(env?.error || env).slice(0, 160)}`);
  await registrar(tel, wamid, texto, botoes ? 'interactive' : 'text');
  return wamid;
}

const nomeSeguro = (m, ext, tipo) => (String(m.midia?.nome || `${tipo}-whatsapp.${ext}`).normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(-80) || `documento.${ext}`);
async function subir(path, bytes, mime) {
  const up = await fetch(`${SB}/storage/v1/object/documentos/${path}`, {
    method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': mime, 'x-upsert': 'true' }, body: bytes,
  });
  if (!up.ok) throw new Error(`storage HTTP ${up.status} ${(await up.text().catch(() => '')).slice(0, 120)}`);
}

/** Guarda o arquivo no destino confirmado. Devolve o texto do destino (para midia_destino) e a frase ao cliente. */
export async function guardarNoDestino({ m, userId, op, leitura, direto = false }) {
  const { bytes, mime, ext } = await baixarMidiaWa(m);
  if (bytes.length > 15 * 1024 * 1024) throw new Error('arquivo maior que 15 MB');
  if (op.tipo === 'pessoal') {
    const path = `pessoais/${userId}/${Date.now()}_${nomeSeguro(m, ext, op.tipo_doc.replace('pessoal_', ''))}`;
    await subir(path, bytes, mime);
    const [doc] = await gravar('POST', 'usuario_docs', { user_id: userId, tipo: op.tipo_doc, nome: String(m.midia?.nome || path.split('/').pop()).slice(0, 200), url: path,
      tamanho_kb: Math.ceil(bytes.length / 1024), descricao: `Recebido pelo WhatsApp e ${direto ? 'identificado pela IA no nome do cliente' : 'confirmado pelo cliente'}${leitura?.descricao ? ` — ${String(leitura.descricao).slice(0, 120)}` : ''}` });
    if (!doc?.id) throw new Error('usuario_docs não devolveu a linha');
    const hab = await habilitacaoAberta(userId).catch(() => null);
    if (hab) {
      await avisarNoCelular([hab.etapa_por, hab.selecionada_por].filter(Boolean), {
        title: 'Documento de habilitação pelo WhatsApp', body: `O cliente mandou ${ROTULO_TIPO[op.tipo_doc]} pelo WhatsApp. Confira no perfil dele.`,
        url: `${BASE}/#/assessorados/${userId}/oportunidades`, tag: 'oportunidade',
      }).catch((e) => console.warn('[wa-docs] push da habilitação não saiu:', e?.message || e));
    }
    return { destino: `usuario_docs:${doc.id}`, frase: `Guardado nos seus documentos pessoais como ${ROTULO_TIPO[op.tipo_doc]}.` };
  }
  const path = `whatsapp/${op.imovel_id}/${String(m.wamid).replace(/[^\w-]+/g, '_').slice(-60)}.${ext}`;
  await subir(path, bytes, mime);
  const tipoAnexo = op.tipo === 'cartorio' ? 'comprovante_cartorio'
    // Guia/boleto NÃO prova pagamento (15/12): como comprovante, o parcelas-documentos-cron marcaria a parcela PAGA.
    // Auto, carta e pagamento da compra à vista entram com o tipo que a fila "Arremates a confirmar" reconhece (15/12).
    : leitura?.tipo === 'auto_carta_arrematacao' ? (/carta/i.test(leitura.descricao || '') ? 'carta_arrematacao' : 'auto_arrematacao')
    : leitura?.tipo === 'comprovante_pagamento' && op.forma === 'a_vista' ? (provaArrematacao({ tipo: 'comprovante_pagamento', titulo: leitura.descricao }) ? 'comprovante_pagamento' : 'outro')
    : leitura?.tipo === 'comprovante_pagamento' ? 'comprovante_parcela' : ['boleto', 'guia_judicial'].includes(leitura?.tipo) ? 'guia_parcela'
      : leitura?.tipo === 'itbi' ? 'itbi' : leitura?.tipo === 'escritura' ? 'escritura' : 'outro';
  const [anexo] = await gravar('POST', 'imovel_anexos', {
    imovel_id: op.imovel_id, tipo: tipoAnexo, storage_path: path, arrematado: op.tipo === 'cartorio' ? !!op.arrematado_id : true,
    nome: String(m.midia?.nome || `documento-whatsapp.${ext}`).slice(0, 200), role_criador: 'cliente', criado_por: userId, tamanho_kb: Math.ceil(bytes.length / 1024),
    descricao: `Recebido pelo WhatsApp e confirmado pelo cliente${op.tipo === 'cartorio' ? ` — serviço de cartório #${op.servico_id}` : ''}${leitura?.descricao ? ` — ${String(leitura.descricao).slice(0, 120)}` : ''}`,
  });
  if (!anexo?.id) throw new Error('imovel_anexos não devolveu a linha');
  if (op.tipo === 'cartorio') {
    const [s] = await ler(`cartorio_servicos?id=eq.${op.servico_id}&select=comprovantes`);
    const lig = await gravar('PATCH', `cartorio_servicos?id=eq.${op.servico_id}`, { comprovantes: [...(s?.comprovantes || []), anexo.id], atualizado_em: new Date().toISOString() });
    if (!lig?.length) console.warn(`[wa-docs] anexo ${anexo.id} guardado, mas não ligou ao serviço de cartório ${op.servico_id}`);
  }
  return { destino: `imovel_anexos:${anexo.id}`, frase: `Guardado no ${op.tipo === 'cartorio' ? op.rotulo : `arremate ${op.rotulo}`}.` };
}

/**
 * Documento pessoal claramente do cliente: guarda sem perguntar e avisa. Devolve 'guardado' | 'ja_tratado'.
 * Reivindica a mensagem antes (webhook e cron juntos não guardam duas vezes); se guardar falhar, devolve para a fila.
 */
export async function guardarDireto({ m, userId, decisao, leitura }) {
  const op = decisao.opcoes[0];
  const tomada = await gravar('PATCH', `wa_mensagens?id=eq.${m.id}&midia_arquivado_em=is.null`, { midia_arquivado_em: new Date().toISOString(), midia_destino: 'guardando nos documentos pessoais' });
  if (!tomada?.length) return 'ja_tratado';
  let feito;
  try { feito = await guardarNoDestino({ m, userId, op, leitura, direto: true }); } catch (e) {
    await gravar('PATCH', `wa_mensagens?id=eq.${m.id}`, { midia_arquivado_em: null, midia_destino: null }, 'return=minimal')
      .catch((x) => console.error(`[wa-docs] documento ${m.wamid} ficou sem guardar e não voltou para a fila:`, x?.message || x));
    throw e;
  }
  // Daqui em diante o arquivo JÁ está guardado: falha de registro ou de aviso não pode fazê-lo entrar de novo.
  await gravar('PATCH', `wa_mensagens?id=eq.${m.id}`, { midia_destino: feito.destino, midia_proposta: { estado: 'guardado', direto: true, escolhida: op, leitura, decidido_em: new Date().toISOString() } }, 'return=minimal')
    .catch((e) => console.error(`[wa-docs] ${m.wamid} guardado em ${feito.destino}, mas a mensagem não foi marcada:`, e?.message || e));
  await enviarWa(m.telefone, `Recebi e identifiquei o documento. ${feito.frase} Se tiver algo errado, me avise por aqui.`)
    .catch((e) => console.warn(`[wa-docs] ${m.wamid} guardado, aviso ao cliente não saiu:`, e?.message || e));
  return 'guardado';
}

/** Pergunta (ou recusa) sobre um documento já lido. Grava a proposta. Devolve 'perguntado'|'recusado'|'ignorado'. */
export async function perguntarSobre({ m, decisao, leitura, marcar, conta }) {
  if (decisao.acao === 'ignorar') return 'ignorado';
  if (decisao.acao === 'equipe') {
    await marcar('com a equipe: arremate ainda não cadastrado', { estado: 'com_equipe', leitura, decidido_em: new Date().toISOString() });
    await registrarAlerta({
      chave: `wa-doc-sem-arremate:${conta?.id || m.telefone}`, origem: 'whatsapp', nivel: 'agir', titulo: `${conta?.nome || 'Assessorado'} mandou documento de arrematação não cadastrada`,
      detalhe: `Recebido pelo WhatsApp: ${descreverLeitura(leitura)}. Cadastre o arremate e guarde o arquivo em Atendimento → 📎 Arquivos (fica disponível por 30 dias).`, link: `${BASE}/#/atendimento`,
    });
    await enviarWa(m.telefone, `Recebi ${descreverLeitura(leitura)}. Essa arrematação ainda não está cadastrada na sua conta; já avisei a equipe para cadastrar e guardar o documento.`);
    return 'equipe';
  }
  if (decisao.acao === 'recusar') {
    await enviarWa(m.telefone, textoRecusa(decisao.motivo));
    await marcar(`recusado: ${decisao.motivo}`, { estado: 'recusado', motivo: decisao.motivo, leitura, decidido_em: new Date().toISOString() });
    return 'recusado';
  }
  const { texto, botoes } = textoPergunta(decisao, leitura, m.midia?.nome);
  await enviarWa(m.telefone, texto, botoes);
  await marcar(`aguardando confirmação do cliente (${decisao.motivo})`.slice(0, 200), {
    estado: 'perguntado', modo: decisao.acao, opcoes: decisao.opcoes, leitura, motivo: decisao.motivo, perguntado_em: new Date().toISOString(),
  });
  return 'perguntado';
}

/**
 * No responder, antes da IA: a pessoa respondeu à pergunta do documento? Guarda/recusa e pergunta o próximo da fila.
 * Devolve true quando tratou (o responder marca as mensagens como respondidas e não chama a IA).
 */
export async function tratarRespostaDocumento({ tel, perfil, msgs }) {
  if (!perfil?.id) return false;
  const desde = new Date(Date.now() - PRAZO_RESPOSTA_MS).toISOString();
  const [pend] = await ler(`wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&midia_proposta->>estado=eq.perguntado&criado_em=gt.${encodeURIComponent(desde)}`
    + '&select=id,wamid,telefone,midia,midia_proposta,criado_em&order=criado_em.asc&limit=1');
  if (!pend) return false;
  const prop = pend.midia_proposta;
  const resposta = msgs.map((x) => lerResposta(x.texto, prop)).filter(Boolean).pop();
  if (!resposta) return false;
  // Reivindica (webhook e cron juntos não guardam duas vezes): só quem tirou do "perguntado" segue.
  const novaProp = { ...prop, estado: 'decidindo' };
  const tomada = await gravar('PATCH', `wa_mensagens?id=eq.${pend.id}&midia_proposta->>estado=eq.perguntado`, { midia_proposta: novaProp });
  if (!tomada?.length) return true;
  const fechar = (destino, extra) => gravar('PATCH', `wa_mensagens?id=eq.${pend.id}`, { midia_destino: String(destino).slice(0, 200), midia_proposta: { ...prop, ...extra, decidido_em: new Date().toISOString() } }, 'return=minimal');
  try {
    if (resposta.nao) {
      const resto = prop.modo === 'confirmar' ? (prop.opcoes || []).slice(1).filter((o) => o.tipo !== 'pessoal') : [];
      if (resto.length) {
        const dec = { acao: 'lista', opcoes: resto.slice(0, 9), motivo: 'cliente disse que não é da operação proposta' };
        const { texto } = textoPergunta(dec, prop.leitura, null);
        await enviarWa(tel, texto);
        await gravar('PATCH', `wa_mensagens?id=eq.${pend.id}`, { midia_proposta: { ...prop, estado: 'perguntado', modo: 'lista', opcoes: dec.opcoes, perguntado_em: new Date().toISOString() } }, 'return=minimal');
        return true;
      }
      await enviarWa(tel, textoRecusa('sem ligação'));
      await fechar('recusado: cliente disse que não é de nenhuma operação', { estado: 'recusado', motivo: 'cliente: nenhuma operação' });
    } else {
      const op = (prop.opcoes || [])[resposta.escolha];
      if (!op) return false;
      // Revalida no servidor que a operação ainda é DESTA conta (a proposta foi gravada por nós, mas o vínculo pode ter mudado).
      if (op.tipo !== 'pessoal') {
        const ops = await operacoesDaConta(perfil.id);
        if (!ops.some((o) => o.imovel_id === op.imovel_id && o.tipo === op.tipo)) throw new Error('operação não pertence mais a esta conta');
      }
      const { destino, frase } = await guardarNoDestino({ m: pend, userId: perfil.id, op, leitura: prop.leitura });
      await fechar(destino, { estado: 'guardado', escolhida: op });
      await enviarWa(tel, `${frase} Obrigado!`);
    }
  } catch (e) {
    // Volta para "perguntado" para a próxima rodada tentar de novo; a pessoa não fica sem resposta.
    await gravar('PATCH', `wa_mensagens?id=eq.${pend.id}`, { midia_proposta: prop }, 'return=minimal').catch(() => {});
    throw e;
  }
  await perguntarProximo(tel).catch((e) => console.warn('[wa-docs] próximo documento da fila não perguntado:', e?.message || e));
  return true;
}

/** Documento que chegou enquanto outro esperava resposta fica 'na_fila'; terminado um, pergunta o próximo. */
async function perguntarProximo(tel) {
  const [prox] = await ler(`wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&midia_proposta->>estado=eq.na_fila&select=id,wamid,telefone,midia,midia_proposta&order=criado_em.asc&limit=1`);
  if (!prox) return;
  const p = prox.midia_proposta;
  const marcar = (destino, proposta) => gravar('PATCH', `wa_mensagens?id=eq.${prox.id}`, { midia_destino: String(destino).slice(0, 200), midia_proposta: proposta }, 'return=minimal');
  await perguntarSobre({ m: prox, decisao: p.decisao, leitura: p.leitura, marcar });
}

/** Nota para a IA quando há documento esperando resposta (ela não promete guardar nem inventa destino). */
export async function notaDocumentoPendente(tel) {
  const desde = new Date(Date.now() - PRAZO_RESPOSTA_MS).toISOString();
  const [p] = await ler(`wa_mensagens?telefone=eq.${encodeURIComponent(tel)}&midia_proposta->>estado=eq.perguntado&criado_em=gt.${encodeURIComponent(desde)}&select=midia_proposta&order=criado_em.asc&limit=1`);
  if (!p) return '';
  const pr = p.midia_proposta;
  const opcoes = (pr.opcoes || []).map((o, i) => `${i + 1}. ${o.rotulo}`).join('; ');
  return `\n\nDOCUMENTO AGUARDANDO CONFIRMAÇÃO: a pessoa mandou ${descreverLeitura(pr.leitura)} e foi perguntada ${pr.modo === 'lista' ? `de qual operação ele é (${opcoes}; 0 = nenhuma)` : `se é de: ${pr.opcoes?.[0]?.rotulo}`}. Ele NÃO foi guardado ainda. Se ela falar do documento sem responder, peça que responda ${pr.modo === 'lista' ? 'com o número' : '"sim" ou "não"'}. Não diga que guardou.`;
}
