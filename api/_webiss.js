/**
 * api/_webiss.js — NFS-e direto na prefeitura (WebISS, ABRASF 2.02 + IBS/CBS). Conversa com o serviço e nada mais: quem
 * decide o que emitir é api/_notas-fiscais.js. Formato conferido em 22/12 contra o esquema do ambiente de homologação.
 *
 * O XML nasce aqui já na forma canônica (sem espaços, tags abertas e fechadas, xmlns antes dos atributos), por isso a
 * assinatura não precisa de biblioteca de XML.
 */
import { createHash, createSign } from 'node:crypto';

const NS = 'http://www.abrasf.org.br/nfse.xsd', DS = 'http://www.w3.org/2000/09/xmldsig#', C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const URLS = { producao: 'https://feiradesantanaba.webiss.com.br/ws/nfse.asmx', homologacao: 'https://homologacao.webiss.com.br/ws/nfse.asmx' };

export class ErroWebiss extends Error {
  constructor(msg, { codigos = [], transitorio = false } = {}) { super(msg); this.codigos = codigos; this.transitorio = transitorio; }
}
const limpo = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\r]/g, '');
const esc = (v) => limpo(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const dec = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const t = (tag, v) => (v === undefined || v === null || v === '' ? '' : `<${tag}>${esc(v)}</${tag}>`);
const din = (v) => Number(v).toFixed(2);
const doc = (d) => `<CpfCnpj>${d.length === 14 ? t('Cnpj', d) : t('Cpf', d)}</CpfCnpj>`;
const campo = (xml, tag) => { const m = new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`).exec(xml || ''); return m ? dec(m[1]).trim() : null; };
const blocos = (xml, tag) => [...String(xml || '').matchAll(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'g'))].map((m) => m[1]);

/** Assina o elemento `<tag Id="id">miolo</tag>`; devolve o elemento seguido da assinatura. */
export function assinar(tag, id, miolo, cert) {
  const digest = createHash('sha1').update(`<${tag} xmlns="${NS}" Id="${id}">${miolo}</${tag}>`, 'utf8').digest('base64');
  const info = `<CanonicalizationMethod Algorithm="${C14N}"></CanonicalizationMethod><SignatureMethod Algorithm="${DS}rsa-sha1"></SignatureMethod>`
    + `<Reference URI="#${id}"><Transforms><Transform Algorithm="${DS}enveloped-signature"></Transform><Transform Algorithm="${C14N}"></Transform></Transforms>`
    + `<DigestMethod Algorithm="${DS}sha1"></DigestMethod><DigestValue>${digest}</DigestValue></Reference>`;
  const valor = createSign('RSA-SHA1').update(`<SignedInfo xmlns="${DS}">${info}</SignedInfo>`, 'utf8').sign(cert.key, 'base64');
  const x509 = cert.cert.replace(/-----[^-]+-----|\s/g, '');
  return `<${tag} Id="${id}">${miolo}</${tag}><Signature xmlns="${DS}"><SignedInfo>${info}</SignedInfo><SignatureValue>${valor}</SignatureValue><KeyInfo><X509Data><X509Certificate>${x509}</X509Certificate></X509Data></KeyInfo></Signature>`;
}

// A homologação tem uma cidade fictícia: o próprio portal manda usar o código 9999999 em todo campo de município
// (aviso da tela de pedido do CeC, 22/12). Com o código de Feira de Santana a nota de teste seria recusada.
// Só vale para os campos da EMPRESA: o do cliente é o código real do IBGE (recusa E109 no teste de 29/12).
const HML = '9999999';
const mun = (w) => (w.ambiente === 'homologacao' ? HML : w.codigo_municipio);
const prestador = (w) =>`${doc(w.cnpj)}${t('InscricaoMunicipal', w.inscricao_municipal)}`;
const rps = (n) => `<IdentificacaoRps>${t('Numero', n.numero)}${t('Serie', n.serie)}<Tipo>1</Tipo></IdentificacaoRps>`;

/** Miolo da declaração. `s` = item_lista, cnae, codigo_tributacao, aliquota_iss (%), nbs?, ibscbs? { cst, cClassTrib, cIndOp }. */
export function declaracao(w, { numero, serie, data, valor, descricao, s, tomador, codigoMunicipioTomador }) {
  const iss = Math.round(Number(valor) * Number(s.aliquota_iss)) / 100;
  const k = s.ibscbs;
  return `<Rps Id="rps${numero}">${rps({ numero, serie })}${t('DataEmissao', data)}<Status>1</Status></Rps>${t('Competencia', data)}`
    + `<Servico><Valores>${t('ValorServicos', din(valor))}${t('ValorIss', din(iss))}${t('Aliquota', din(s.aliquota_iss))}</Valores><IssRetido>2</IssRetido>`
    + `${t('ItemListaServico', s.item_lista)}${t('CodigoCnae', s.cnae)}${t('CodigoTributacaoMunicipio', String(s.codigo_tributacao).replace(/\D/g, ''))}${t('CodigoNbs', s.nbs)}`
    + `${t('Discriminacao', limpo(descricao).slice(0, 2000))}${t('CodigoMunicipio', mun(w))}<ExigibilidadeISS>1</ExigibilidadeISS>${t('MunicipioIncidencia', mun(w))}</Servico>`
    + `<Prestador>${prestador(w)}</Prestador>`
    + `<Tomador><IdentificacaoTomador>${doc(tomador.doc)}</IdentificacaoTomador>${t('RazaoSocial', tomador.nome.slice(0, 150))}`
    + `<Endereco>${t('Endereco', tomador.logradouro)}${t('Numero', tomador.numero.slice(0, 10))}${t('Complemento', tomador.complemento)}${t('Bairro', tomador.bairro.slice(0, 60))}${t('CodigoMunicipio', codigoMunicipioTomador)}${t('Uf', tomador.uf)}${t('Cep', tomador.cep)}</Endereco>`
    // Sem o e-mail do cliente a prefeitura não aceita o cancelamento pelo sistema.
    + `${tomador.email ? `<Contato>${t('Email', tomador.email.slice(0, 80))}</Contato>` : ''}</Tomador><OptanteSimplesNacional>2</OptanteSimplesNacional><IncentivoFiscal>2</IncentivoFiscal>`
    + (k ? `<IBSCBS><finNFSe>0</finNFSe><indFinal>1</indFinal>${t('cIndOp', k.cIndOp)}<indDest>0</indDest><valores><trib><gIBSCBS>${t('CST', k.cst)}${t('cClassTrib', k.cClassTrib)}</gIBSCBS></trib></valores></IBSCBS>` : '');
}

async function operar(w, nome, dados) {
  const cab = `<cabecalho xmlns="${NS}" versao="2.02"><versaoDados>2.02</versaoDados></cabecalho>`;
  const env = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${nome}Request xmlns="http://nfse.abrasf.org.br"><nfseCabecMsg xmlns="">${esc(cab)}</nfseCabecMsg><nfseDadosMsg xmlns="">${esc(dados)}</nfseDadosMsg></${nome}Request></soap:Body></soap:Envelope>`;
  const url = URLS[w.ambiente];
  if (!url) throw new ErroWebiss('ambiente do WebISS não definido', { transitorio: true });
  let r, txt;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"http://nfse.abrasf.org.br/${nome}"` }, body: env, signal: AbortSignal.timeout(45000) });
    txt = await r.text();
  } catch (e) { throw new ErroWebiss(`WebISS sem resposta: ${e.message}`, { transitorio: true }); }
  const xml = campo(txt, 'outputXML');
  if (!r.ok || !xml) throw new ErroWebiss(`WebISS respondeu ${r.status} sem conteúdo em ${nome}`, { transitorio: true });
  const msgs = blocos(xml, 'MensagemRetorno').map((m) => ({ codigo: campo(m, 'Codigo') || '', texto: campo(m, 'Mensagem') || '' }));
  if (msgs.length) {
    const codigos = msgs.map((m) => m.codigo);
    // L000 = consulta fora do horário; L999 = muitos pedidos seguidos; E179 = acesso da empresa. Nada disso é culpa da nota.
    throw new ErroWebiss(msgs.map((m) => `${m.codigo}: ${m.texto}`).join(' | ').slice(0, 450), { codigos, transitorio: codigos.some((c) => ['L000', 'L999', 'E179'].includes(c)) });
  }
  return xml;
}

function lerNota(xml) {
  const inf = blocos(xml, 'InfNfse')[0];
  const numero = campo(inf, 'Numero');
  if (!numero) return null;
  const dps = blocos(inf, 'InfDeclaracaoPrestacaoServico')[0] || '';
  const toma = blocos(dps, 'Tomador')[0] || blocos(dps, 'TomadorServico')[0] || '';
  return { numero, codigo_verificacao: campo(inf, 'CodigoVerificacao'), xml, cancelada: /<(?:\w+:)?NfseCancelamento[\s>]/.test(xml),
    valor: Number(campo(dps, 'ValorServicos')) || null, doc_tomador: campo(toma, 'Cpf') || campo(toma, 'Cnpj') };
}

export async function gerar(w, cert, d) {
  const xml = await operar(w, 'GerarNfse', `<GerarNfseEnvio xmlns="${NS}"><Rps>${assinar('InfDeclaracaoPrestacaoServico', `dps${d.numero}`, declaracao(w, d), cert)}</Rps></GerarNfseEnvio>`);
  return lerNota(xml);
}
export const rpsRepetido = (e) => e.codigos?.includes('E10') || /RPS.{0,60}j[áa] (foi )?(informad|utilizad|convertid|existe)/i.test(e.message);

export async function consultarPorRps(w, { numero, serie }) {
  return lerNota(await operar(w, 'ConsultarNfsePorRps', `<ConsultarNfseRpsEnvio xmlns="${NS}">${rps({ numero, serie })}<Prestador>${prestador(w)}</Prestador></ConsultarNfseRpsEnvio>`));
}
/** `motivo` 2 = serviço não prestado (devolução). Só volta sem lançar quando a prefeitura confirmou. */
export async function cancelar(w, cert, numero, motivo = 2) {
  const miolo = `<IdentificacaoNfse>${t('Numero', numero)}${prestador(w)}${t('CodigoMunicipio', mun(w))}</IdentificacaoNfse>${t('CodigoCancelamento', motivo)}`;
  const xml = await operar(w, 'CancelarNfse', `<CancelarNfseEnvio xmlns="${NS}"><Pedido>${assinar('InfPedidoCancelamento', `canc${numero}`, miolo, cert)}</Pedido></CancelarNfseEnvio>`);
  if (!/<(?:\w+:)?(Confirmacao|DataHora)/.test(xml)) throw new ErroWebiss('WebISS não confirmou o cancelamento', { transitorio: true });
}
/** Pergunta por um lote que não existe: a resposta diz se a empresa tem acesso. Não emite nada. */
export async function conferirAcesso(w) {
  try { await operar(w, 'ConsultarLoteRps', `<ConsultarLoteRpsEnvio xmlns="${NS}"><Prestador>${prestador(w)}</Prestador><Protocolo>1</Protocolo></ConsultarLoteRpsEnvio>`); return 'ok'; }
  catch (e) { if (!e.codigos?.length) throw e; if (e.codigos.includes('L999')) throw e; return e.codigos.includes('E179') ? `sem autorização (${e.message})` : `responde (${e.message})`; }
}
