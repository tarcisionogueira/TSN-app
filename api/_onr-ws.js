/**
 * api/_onr-ws.js — cliente do Web Service OFICIAL da ONR (WSSAEC / RI Digital), SOAP.
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * Convênio da NOGUEIRA EMPREENDIMENTOS ativado em 21/10/2026 (chamado CS0819152). Substitui, aos
 * poucos, a raspagem do portal em `_onr.js` (login com e-mail/senha), que depende de HTML.
 * Especificação: ridigital.org.br/downloads/Especificacao_wssaec_dev.pdf (rev. 9.50, 24/06/2026).
 *
 * ─── AUTENTICAÇÃO (spec p19–22) ──────────────────────────────────────────────────────
 *  1. `LoginClienteConvenio` (logincliente.asmx) com Email + CPF do usuário do convênio + IDParceiro
 *     → devolve 5 TOKENS de 6 letras. Cada token vale UMA chamada, por 8 h.
 *  2. Toda chamada de negócio leva `Hash = SHA1(UTF8(chave + token))`. A CHAVE NUNCA TRAFEGA.
 *  Os tokens moram em `onr_ws_tokens` (claim atômico via `onr_ws_token_pegar`): instâncias da
 *  Vercel não compartilham memória, e token reusado volta "Hash inválido" — parece chave errada.
 *  A spec não diz se o SHA-1 vai em hex maiúsculo ou minúsculo: `ONR_WS_HASH_CASE` (padrão
 *  'upper'); o teste do admin (api/onr-ws.js) experimenta as duas e diz qual a ONR aceita.
 *
 * ─── ERRO VEM DENTRO DE UM 200 (forma nº 1 do CLAUDE.md) ────────────────────────────
 *  Toda resposta tem RETORNO/CODIGOERRO/ERRODESCRICAO (alguns serviços em Pascal: Retorno…).
 *  `chamarOnr` LANÇA quando RETORNO é false — nunca devolve a resposta de erro como conteúdo.
 *
 * ENVS (nomes; repo público): ONR_WS_URL (padrão homologação hml3), ONR_WS_ID (IDParceiro),
 * ONR_WS_CHAVE, ONR_WS_EMAIL, ONR_WS_CPF (usuário do convênio), ONR_WS_HASH_CASE (opcional).
 */
import crypto from 'node:crypto';

const NS = 'http://tempuri.org/WSArisp';
export const URL_HOMOLOGACAO = 'https://hml3-ws.onr.org.br';
const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;

export function configOnr(env = process.env) {
  return {
    base: String(env.ONR_WS_URL || URL_HOMOLOGACAO).replace(/\/+$/, ''),
    id: Number(env.ONR_WS_ID) || null,
    chave: env.ONR_WS_CHAVE ? String(env.ONR_WS_CHAVE).trim() : null,
    // trim (04/12): espaço/quebra de linha ao colar na Vercel vira "Usuário não encontrado" (erro 50) no login.
    email: env.ONR_WS_EMAIL ? String(env.ONR_WS_EMAIL).trim() : null,
    cpf: env.ONR_WS_CPF ? String(env.ONR_WS_CPF).replace(/\D/g, '') : null,
    hashCase: env.ONR_WS_HASH_CASE === 'lower' ? 'lower' : 'upper',
  };
}

export function faltaOnr(cfg = configOnr()) {
  return [
    ['ONR_WS_ID', !!cfg.id], ['ONR_WS_CHAVE', !!cfg.chave],
    ['ONR_WS_EMAIL', !!cfg.email], ['ONR_WS_CPF', !!cfg.cpf],
  ].filter(([, ok]) => !ok).map(([n]) => n);
}

/** Hash = SHA1(UTF8(chave + token)) — spec p19. */
export function hashOnr(chave, token, caixa = 'upper') {
  const h = crypto.createHash('sha1').update(`${chave}${token}`, 'utf8').digest('hex');
  return caixa === 'lower' ? h : h.toUpperCase();
}

// ─── XML ─────────────────────────────────────────────────────────────────────────────
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Objeto → XML na ORDEM das chaves (o .asmx valida a sequência do WSDL).
 * Lista: `{ $item: 'NomeDoElemento', itens: [...] }` vira <Campo><NomeDoElemento>…</NomeDoElemento>…</Campo>.
 * `undefined`/`null` são omitidos (minOccurs=0).
 */
export function paraXml(obj) {
  let out = '';
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined || v === null) continue;
    if (v && typeof v === 'object' && Array.isArray(v.itens)) {
      out += `<${k}>${v.itens.map((it) => `<${v.$item}>${typeof it === 'object' ? paraXml(it) : esc(it)}</${v.$item}>`).join('')}</${k}>`;
    } else if (v && typeof v === 'object') {
      out += `<${k}>${paraXml(v)}</${k}>`;
    } else {
      out += `<${k}>${esc(typeof v === 'boolean' ? (v ? 'true' : 'false') : v)}</${k}>`;
    }
  }
  return out;
}

// `wrapper`: quase todo método embrulha o pedido em <oRequest>; os de CERTIDÃO (certidoes.asmx,
// RegistrarSolicitacao*) usam <Request> — conferido no WSDL do HML3 em 11/12.
export function envelope(metodo, campos, wrapper = 'oRequest') {
  return '<?xml version="1.0" encoding="utf-8"?>'
    + '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">'
    + `<soap:Body><${metodo} xmlns="${NS}"><${wrapper}>${paraXml(campos)}</${wrapper}></${metodo}></soap:Body></soap:Envelope>`;
}

const desesc = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/**
 * XML (respostas .asmx: elementos sem atributos relevantes) → objeto. Elemento repetido vira array;
 * folha vira string; `xsi:nil` vira null. Sem dependência: o formato da ONR é simples e fixo.
 */
export function deXml(xml) {
  const re = /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>|([^<]+)/g;
  const raiz = { filhos: {} };
  const pilha = [{ nome: '#', no: raiz, texto: '' }];
  let m;
  while ((m = re.exec(xml))) {
    const [, fecha, nomeCru, attrs, auto, texto] = m;
    if (texto !== undefined) { pilha[pilha.length - 1].texto += texto; continue; }
    if (nomeCru.startsWith('?') || nomeCru.startsWith('!')) continue;
    const nome = nomeCru.includes(':') ? nomeCru.split(':')[1] : nomeCru;
    if (fecha) {
      const fr = pilha.pop();
      const valor = Object.keys(fr.no.filhos).length ? fr.no.filhos : (fr.nil ? null : desesc(fr.texto.trim()));
      const pai = pilha[pilha.length - 1].no.filhos;
      if (nome in pai) { if (!Array.isArray(pai[nome]) || !pai[`__arr_${nome}`]) { pai[nome] = [pai[nome]]; pai[`__arr_${nome}`] = true; } pai[nome].push(valor); }
      else pai[nome] = valor;
      continue;
    }
    const nil = /nil="true"/.test(attrs || '');
    if (auto) {
      const pai = pilha[pilha.length - 1].no.filhos;
      const valor = nil ? null : '';
      if (nome in pai) { if (!pai[`__arr_${nome}`]) { pai[nome] = [pai[nome]]; pai[`__arr_${nome}`] = true; } pai[nome].push(valor); }
      else pai[nome] = valor;
      continue;
    }
    pilha.push({ nome, no: { filhos: {} }, texto: '', nil });
  }
  const limpar = (o) => {
    if (Array.isArray(o)) return o.map(limpar);
    if (o && typeof o === 'object') {
      const r = {};
      for (const [k, v] of Object.entries(o)) if (!k.startsWith('__arr_')) r[k] = limpar(v);
      return r;
    }
    return o;
  };
  return limpar(raiz.filhos);
}

/** Lista que o .asmx embrulha (<Tokens><string>a</string>…</Tokens>) → array sempre. */
export function lista(v, item) {
  if (v === null || v === undefined || v === '') return [];
  const dentro = item && typeof v === 'object' && !Array.isArray(v) ? v[item] : v;
  if (dentro === undefined || dentro === null || dentro === '') return [];
  return Array.isArray(dentro) ? dentro : [dentro];
}

/** Lê RETORNO/CODIGOERRO/ERRODESCRICAO nas duas grafias (spec usa as duas). */
export function statusOnr(r) {
  const pega = (a, b) => (r?.[a] !== undefined ? r[a] : r?.[b]);
  const ret = String(pega('RETORNO', 'Retorno') ?? '').toLowerCase() === 'true';
  return { ok: ret, codigo: Number(pega('CODIGOERRO', 'Codigoerro') ?? pega('CodigoErro', 'Codigoerro')) || 0, descricao: pega('ERRODESCRICAO', 'Errodescricao') ?? pega('ErroDescricao', 'Errodescricao') ?? '' };
}

export class ErroOnr extends Error {
  constructor(msg, { codigo = 0, metodo = '', http = 200 } = {}) { super(msg); this.codigo = codigo; this.metodo = metodo; this.http = http; }
}

// ─── Transporte ──────────────────────────────────────────────────────────────────────
async function postSoap(cfg, servico, metodo, campos, fetchImpl = fetch, timeoutMs = 30000, wrapper = 'oRequest') {
  const r = await fetchImpl(`${cfg.base}/${servico}.asmx`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${NS}/${metodo}"` },
    body: envelope(metodo, campos, wrapper),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const xml = await r.text();
  if (!r.ok) {
    const falha = /<faultstring>([\s\S]*?)<\/faultstring>/i.exec(xml)?.[1];
    throw new ErroOnr(`ONR ${servico}.${metodo} HTTP ${r.status}${falha ? `: ${desesc(falha).slice(0, 1500)}` : ''}`, { metodo, http: r.status });
  }
  const corpo = deXml(xml)?.Envelope?.Body;
  const res = corpo?.[`${metodo}Response`]?.[`${metodo}Result`];
  if (!res || typeof res !== 'object') throw new ErroOnr(`ONR ${metodo}: resposta sem ${metodo}Result`, { metodo });
  return res;
}

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

/** Login do convênio → grava os tokens no banco. Devolve quantos vieram. */
export async function loginOnr(cfg = configOnr(), fetchImpl = fetch) {
  const falta = faltaOnr(cfg);
  if (falta.length) throw new ErroOnr(`ONR não configurado (faltam: ${falta.join(', ')})`, { metodo: 'LoginClienteConvenio' });
  // 05/12: com o usuário liberado no HML3, o login passou de "erro 50" rápido a timeout em 30 s (o servidor
  // responde na hora a POST inválido). Espera maior separa lentidão da ONR de travamento; o teste do admin
  // tem maxDuration 120 (vercel.json) para caber o login e a listagem de cartórios.
  const r = await postSoap(cfg, 'logincliente', 'LoginClienteConvenio', { Email: cfg.email, CPF: cfg.cpf, IDParceiro: cfg.id }, fetchImpl, 55000);
  const st = statusOnr(r);
  if (!st.ok) throw new ErroOnr(`ONR login recusado (${st.codigo}): ${st.descricao}`, { codigo: st.codigo, metodo: 'LoginClienteConvenio' });
  const tokens = lista(r.Tokens, 'string').map(String).filter((t) => /^[A-Za-z0-9]{4,12}$/.test(t));
  if (!tokens.length) throw new ErroOnr('ONR login sem tokens na resposta', { metodo: 'LoginClienteConvenio' });
  await sb('POST', 'onr_ws_tokens?on_conflict=token', tokens.map((token) => ({ token, ambiente: cfg.base })), 'resolution=ignore-duplicates,return=minimal');
  return { tokens: tokens.length, idCliente: Number(r.IDCliente) || null, ativo: String(r.Ativo).toLowerCase() === 'true' };
}

async function pegarToken(cfg) {
  let t = await sb('POST', 'rpc/onr_ws_token_pegar', { p_ambiente: cfg.base });
  if (!t) { await loginOnr(cfg); t = await sb('POST', 'rpc/onr_ws_token_pegar', { p_ambiente: cfg.base }); }
  if (!t) throw new ErroOnr('ONR: login feito mas nenhum token disponível');
  return t;
}

/**
 * Chamada autenticada. Lança ErroOnr se RETORNO=false (com o código da ONR). Registra em
 * `onr_ws_chamadas` (ok ou não). `opcoes.hashCase` sobrepõe a env (usado pelo teste).
 */
export async function chamarOnr(servico, metodo, campos = {}, opcoes = {}) {
  const cfg = { ...configOnr(), ...(opcoes.hashCase ? { hashCase: opcoes.hashCase } : {}) };
  const falta = faltaOnr(cfg);
  if (falta.length) throw new ErroOnr(`ONR não configurado (faltam: ${falta.join(', ')})`, { metodo });
  const inicio = Date.now();
  let res = null; let erro = null;
  try {
    const token = await pegarToken(cfg);
    let corpo = { Hash: hashOnr(cfg.chave, token, cfg.hashCase), ...campos };
    // `opcoes.ordem`: sequência do WSDL (o .asmx valida a ordem); campos fora dela vão no fim.
    if (Array.isArray(opcoes.ordem)) corpo = Object.fromEntries([...opcoes.ordem.filter((k) => k in corpo), ...Object.keys(corpo).filter((k) => !opcoes.ordem.includes(k))].map((k) => [k, corpo[k]]));
    res = await postSoap(cfg, servico, metodo, corpo, fetch, opcoes.timeoutMs || 30000, opcoes.wrapper || 'oRequest');
    const st = statusOnr(res);
    if (!st.ok) throw new ErroOnr(`ONR ${metodo} (${st.codigo}): ${st.descricao}`, { codigo: st.codigo, metodo });
    return res;
  } catch (e) {
    erro = e;
    throw e;
  } finally {
    const linha = {
      ambiente: cfg.base, servico, metodo, ok: !erro, ms: Date.now() - inicio,
      codigo_erro: erro?.codigo ?? null, erro: erro ? String(erro.message).slice(0, 1500) : null,
      protocolo: res?.Protocolo || null, valor_total: Number(String(res?.ValorTotal ?? res?.VlTotal ?? '').replace(',', '.')) || null,
      user_id: opcoes.userId || null,
    };
    await sb('POST', 'onr_ws_chamadas', linha, 'return=minimal').catch((e) => console.warn('[onr-ws] rastro não gravou:', e?.message || e));
  }
}

// ─── Serviços (os mais usados primeiro; os demais seguem o mesmo molde) ─────────────
export const TIPO_SERVICO = { certidao: 1, matricula_online: 2, consulta_eletronica: 3, monitor: 4, eprotocolo: 5 };

// 11/12: na homologação, listar estados levou 33 s e a lista de cartórios passou de 30 s (o prazo padrão) — as listas
// ganham 55 s; a tela já avisa que a primeira busca da UF pode levar até 1 minuto e o resultado fica em cache.
const PRAZO_LISTA_MS = 55000;
export async function listarCartorios({ tipoServico = 2, idEstado = 0, idCidade = 0 } = {}, opcoes) {
  const r = await chamarOnr('cartorios', 'CartoriosListar', { TipoServico: tipoServico, IDEstado: idEstado, IDCidade: idCidade }, { timeoutMs: PRAZO_LISTA_MS, ...opcoes });
  return lista(r.Cartorios, 'Cartorio_WSResp');
}

export async function listarEstados({ tipoServico = 2 } = {}, opcoes) {
  const r = await chamarOnr('estados', 'EstadosListar', { TipoServico: tipoServico }, { timeoutMs: PRAZO_LISTA_MS, ...opcoes });
  return lista(r.Estados, Object.keys(r.Estados || {})[0]);
}

/**
 * Cartórios de UMA UF. A lista nacional (IDEstado=0) da matrícula online é grande; pedir pela UF
 * é mais leve. O ID do estado vem do EstadosListar do mesmo serviço (11/12).
 */
export async function listarCartoriosUf({ tipoServico = 2, uf }, opcoes) {
  const estados = await (opcoes?.estados || listarEstados({ tipoServico }, opcoes));
  const e = estados.find((x) => String(x.UF || '').trim().toUpperCase() === String(uf || '').toUpperCase());
  if (!e) {
    // Não é "a UF não tem cartório" calado: diz quais UFs a ONR oferece neste serviço (forma nº 10).
    const ufs = estados.map((x) => String(x.UF || '').trim().toUpperCase()).filter(Boolean).sort();
    const err = new Error(`a ONR não oferece este serviço em ${uf} ${ufs.length ? `(oferece: ${ufs.join(', ')})` : '(lista de estados veio vazia)'}`);
    err.ufIndisponivel = true; throw err;
  }
  return listarCartorios({ tipoServico, idEstado: Number(e.ID), idCidade: 0 }, opcoes);
}

/**
 * CERTIDÃO DIGITAL DE MATRÍCULA (inteiro teor) — spec 3.2.55, RegistrarSolicitacaoMatricula_v5 (certidoes.asmx).
 * Diferente da visualização: é a certidão com validade jurídica, emitida pelo CARTÓRIO dentro do prazo
 * (PrazoEntrega), cobrada pelos emolumentos do estado (CustoEmolumentos+CustoEstado+CustoAdministracao+CustoISS).
 * O PDF chega depois, por VerificarRespostaSolicitacao_v4 (Anexos = URLs). IDTipoPedido 4 = nº de matrícula.
 * IdTipoFinalidade (LGPD, Provimento CNJ 134/2022): o manual lista 5 finalidades sem mostrar o número; a
 * numeração 1–5 na ordem do manual é INFERIDA — ver FINALIDADES_CERTIDAO.
 */
export const FINALIDADES_CERTIDAO = {
  1: 'Investigação jurídico-econômica (crédito, solvência ou responsabilidade civil)',
  2: 'Investigação jurídica sobre o imóvel, titularidade ou limitações, para contratação ou inventário',
  3: 'Instrução de processo judicial ou administrativo',
  4: 'O solicitante é titular de direito real registrado sobre o imóvel',
  5: 'Não declarar a finalidade',
};
export async function solicitarCertidaoMatricula({ idCartorio, matricula, requerente, finalidade = 2 }, opcoes = {}) {
  return chamarOnr('certidoes', 'RegistrarSolicitacaoMatricula_v5', {
    IDCartorio: Number(idCartorio),
    NomeRequerente: requerente?.nome || '', EmailRequerente: requerente?.email || '', CPFRequerente: String(requerente?.cpf || '').replace(/\D/g, ''),
    Matriculas: { $item: 'Matricula', itens: [{ IDTipoPedido: 4, Numero: String(matricula), Letra: '', IdentificacaoAdicional: '', Observacoes: '' }] },
    IdTipoFinalidade: String(Number(finalidade) || 2),
  }, { ...opcoes, wrapper: 'Request' });
}

/** Resposta do pedido de certidão (spec 3.2.29): status por solicitação e URLs dos PDFs quando o cartório responde. */
export async function verificarCertidao(idPedidoArisp, opcoes) {
  return chamarOnr('certidoes', 'VerificarRespostaSolicitacao_v4', { IDPedidoArisp: String(idPedidoArisp), ProtocoloP: '' }, opcoes);
}

/** Visualização de matrícula (imediata, vale 24 h após a 1ª visualização). Cobra. */
export async function visualizarMatricula({ idCartorio, matricula, requerente }, opcoes) {
  return chamarOnr('matriculaonline', 'VisualizarMatricula_v2', {
    IDCartorio: Number(idCartorio) || 0, Matricula: String(matricula),
    NomeRequerente: requerente?.nome, EmailRequerente: requerente?.email, CPFRequerente: requerente?.cpf,
  }, opcoes);
}

export async function reabrirMatricula(idPedidoArisp, opcoes) {
  return chamarOnr('matriculaonline', 'VisualizarMatriculaPedido', { IDPedidoArisp: Number(idPedidoArisp) }, opcoes);
}

/** Acompanhamento do e-Protocolo: status, prenotação, notas de exigência (AnexosExigencia). */
export async function pedidoEprotocolo(idPedido, opcoes) {
  return chamarOnr('eprotocolo', 'GetPedidoAC_v4', { IDPedido: Number(idPedido) }, opcoes);
}

/** Vias (tipo de logradouro) da ONR: serviço público, sem Hash (spec 3.10.31.1). 26 = Rua. */
export const VIA_RUA = 26;

/**
 * e-Protocolo: envia um título digital (spec 3.6.56, InsertPedidoTituloDigitalAC_v4_Base64).
 * A ORDEM das chaves é a do WSDL (o .asmx valida a sequência): campos do tipo base v2 e, depois,
 * os do v4 (CertidaoInteiroTeor, OrgaoPublico, FundamentoLegal). Anexo só .pdf ou .p7s (erro 104).
 * Cobra taxa de administração + prenotação dos créditos do convênio (erro 53 = saldo insuficiente);
 * o valor do registro vem depois, informado pelo cartório.
 */
export async function enviarTituloDigital(p, opcoes) {
  // 10/12: o .asmx desreferencia os campos de texto sem checar nulo — campo OMITIDO derruba o servidor com
  // NullReferenceException (HTTP 500). Todo texto vai, nem que vazio; os números já são obrigatórios.
  // 11/12: DataTitulo VAZIA passa da validação da ONR e quebra ao gravar (OverflowException em Convert.ToInt16,
  // salvacontrato) — isolado na homologação campo a campo; com a data, protocolo AC003616791 aceito. Recusa aqui,
  // com o motivo, em vez de mandar um pedido que vira HTTP 500 do lado deles.
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(String(p.dataTitulo || ''))) throw new ErroOnr('DataTitulo obrigatória no formato dd/mm/aaaa (vazia derruba o servidor da ONR)', { metodo: 'InsertPedidoTituloDigitalAC_v4_Base64' });
  const so = (v) => (v == null ? '' : String(v).replace(/\D/g, ''));
  const t = (v) => (v == null ? '' : String(v));
  const campos = {
    CNS: String(p.cns),
    IDTipoServico: Number(p.idTipoServico),
    DataTitulo: p.dataTitulo, Livro: p.livro, Folha: p.folha,
    Nome: p.apresentante?.nome, CPFCNPJ: so(p.apresentante?.cpfCnpj),
    DDDTelefone: p.apresentante?.ddd, Telefone: p.apresentante?.telefone, Email: p.apresentante?.email,
    CEP: so(p.apresentante?.cep), IDVia: Number(p.apresentante?.idVia) || VIA_RUA,
    Logradouro: p.apresentante?.logradouro, Numero: p.apresentante?.numero, Complemento: p.apresentante?.complemento,
    Bairro: p.apresentante?.bairro, UF: p.apresentante?.uf, Cidade: p.apresentante?.cidade,
    BoletoSacado: t(p.boleto?.sacado), BoletoCPF: so(p.boleto?.cpf), BoletoEndereco: t(p.boleto?.endereco), BoletoNumero: t(p.boleto?.numero),
    BoletoComplemento: t(p.boleto?.complemento), BoletoBairro: t(p.boleto?.bairro), BoletoCidade: t(p.boleto?.cidade), BoletoCEP: so(p.boleto?.cep), BoletoUF: t(p.boleto?.uf),
    EmailNotificacao: p.emailNotificacao, URLNotificacao: p.urlNotificacao,
    Anexos: { $item: 'InsertPedidoTituloDigital_Anexo_WSReq_v2_Base64', itens: (p.anexos || []).map((a) => ({ NomeArquivo: a.nome, ArquivoBase64: a.base64 })) },
    ProtocolosRCDE: t(p.protocolosRCDE),
    NomeRequerente: p.requerente?.nome, EmailRequerente: p.requerente?.email, CPFRequerente: so(p.requerente?.cpf),
    CertidaoInteiroTeor: p.certidaoInteiroTeor ? 1 : 0,
    OrgaoPublico: false,
    FundamentoLegal: '',
  };
  for (const k of Object.keys(campos)) if (campos[k] === undefined) campos[k] = '';
  return chamarOnr('eprotocolo', 'InsertPedidoTituloDigitalAC_v4_Base64', campos, opcoes);
}

export async function saldoCreditos(opcoes) {
  const r = await chamarOnr('Creditos', 'ObterSaldo', {}, opcoes);
  return r.Saldo ?? null;
}

// ─── Compra de crédito SOB DEMANDA (18/12, dono) ────────────────────────────────────
// A ONR confirmou em 17/12 (chamado CS1051502): o convênio é só pré-pago, sem pós-pago nem recarga automática, e o WS
// tem Creditos.ComprarCreditosBoleto (pagamento pela API só por boleto). A spec que temos não traz os campos desse
// método, então eles são lidos do WSDL publicado pela própria ONR em vez de chutados: campo errado = recusa da ONR
// sem cobrança, mas também sem boleto — e o cron cairia calado no aviso manual para sempre.
const wsdlCache = new Map();

/** Campos (nome → tipo XSD) do request de `metodo` no WSDL do serviço, com o nome do invólucro (oRequest). */
export async function camposDoWsdl(servico, metodo, cfg = configOnr(), fetchImpl = fetch) {
  const chave = `${cfg.base}/${servico}`;
  let xml = wsdlCache.get(chave);
  if (!xml) {
    const r = await fetchImpl(`${cfg.base}/${servico}.asmx?WSDL`, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new ErroOnr(`WSDL de ${servico} HTTP ${r.status}`, { metodo, http: r.status });
    xml = await r.text();
    if (!/<(\w+:)?definitions/i.test(xml)) throw new ErroOnr(`WSDL de ${servico} não é WSDL`, { metodo });
    wsdlCache.set(chave, xml);
  }
  const tipos = {};
  for (const m of xml.matchAll(/<(?:\w+:)?complexType\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/(?:\w+:)?complexType>/g)) tipos[m[1]] = m[2];
  const elementos = (corpo) => [...corpo.matchAll(/<(?:\w+:)?element\b([^>]*)\/?>/g)].map((m) => ({
    nome: /\bname="([^"]+)"/.exec(m[1])?.[1], tipo: (/\btype="([^"]+)"/.exec(m[1])?.[1] || '').replace(/^\w+:/, ''),
  })).filter((e) => e.nome);
  const doTipo = (nome, prof = 0) => {
    const corpo = tipos[nome];
    if (!corpo || prof > 4) return [];
    const base = /<(?:\w+:)?extension\s+base="(?:\w+:)?([^"]+)"/.exec(corpo)?.[1];
    return [...(base ? doTipo(base, prof + 1) : []), ...elementos(corpo)];
  };
  const raiz = new RegExp(`<(?:\\w+:)?element\\s+name="${metodo}"\\s*>([\\s\\S]*?)<\\/(?:\\w+:)?element>`).exec(xml)?.[1];
  if (!raiz) throw new ErroOnr(`WSDL de ${servico} sem o método ${metodo}`, { metodo });
  const [inv] = elementos(raiz);
  if (!inv) throw new ErroOnr(`WSDL: ${metodo} sem parâmetro`, { metodo });
  const campos = inv.tipo && tipos[inv.tipo] ? doTipo(inv.tipo) : [inv];
  return { wrapper: inv.tipo && tipos[inv.tipo] ? inv.nome : null, campos };
}

/** Varre a resposta atrás de link, linha digitável e id da compra (os nomes não estão na spec). */
export function lerBoleto(res) {
  const achados = { url: null, linha: null, id: null, campos: [] };
  const anda = (o, prof = 0) => {
    if (!o || typeof o !== 'object' || prof > 5) return;
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object') { anda(v, prof + 1); continue; }
      const s = String(v ?? '').trim();
      achados.campos.push(k);
      if (!achados.url && /^https?:\/\//i.test(s)) achados.url = s;
      const dig = s.replace(/[\s.\-]/g, '');
      if (!achados.linha && /^\d{44,48}$/.test(dig)) achados.linha = s;
      if (!achados.id && /^id/i.test(k) && /^\d+$/.test(s) && Number(s) > 0) achados.id = s;
    }
  };
  anda(res);
  return achados;
}

/**
 * Gera o boleto de compra de `valor` reais em crédito do convênio. COBRA NADA por si: o crédito só entra quando o
 * boleto for pago. Lança ErroOnr se o WSDL não tiver um campo de valor reconhecível ou se a ONR recusar.
 */
export async function comprarCreditosBoleto(valor, opcoes = {}) {
  const v = Math.round(Number(valor) * 100) / 100;
  if (!(v > 0)) throw new ErroOnr(`valor de crédito inválido: ${valor}`, { metodo: 'ComprarCreditosBoleto' });
  const { wrapper, campos } = await camposDoWsdl('Creditos', 'ComprarCreditosBoleto');
  const campoValor = campos.find((c) => /^(v(a)?l|valor)/i.test(c.nome) && !/hash/i.test(c.nome));
  if (!campoValor) throw new ErroOnr(`ComprarCreditosBoleto: nenhum campo de valor no WSDL (campos: ${campos.map((c) => c.nome).join(', ')})`, { metodo: 'ComprarCreditosBoleto' });
  const texto = /int|long|short/i.test(campoValor.tipo) ? String(Math.ceil(v)) : v.toFixed(2);
  const res = await chamarOnr('Creditos', 'ComprarCreditosBoleto', { [campoValor.nome]: texto }, { ...opcoes, wrapper: wrapper || 'oRequest', ordem: campos.map((c) => c.nome) });
  const b = lerBoleto(res);
  if (!b.url && !b.linha) throw new ErroOnr(`ComprarCreditosBoleto respondeu sem link nem linha digitável (campos: ${b.campos.join(', ').slice(0, 300)})`, { metodo: 'ComprarCreditosBoleto' });
  return { valor: v, url: b.url, linha: b.linha, id: b.id };
}
