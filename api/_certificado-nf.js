/**
 * api/_certificado-nf.js — certificado digital A1 da empresa (22/12). O arquivo e a senha entram pelo Admin; aqui só
 * fica a chave já aberta, cifrada com AES-GCM. A senha nunca é guardada, e nada disto vai para log.
 */
import { createCipheriv, createDecipheriv, randomBytes, createHash, X509Certificate, createPrivateKey } from 'node:crypto';
import forge from 'node-forge';
import { supabase } from './_webhook-core.js';

// Chave própria, derivada da de CPF: uma cifra de CPF nunca abre o certificado, nem o contrário.
function chave() {
  const k = (process.env.CPF_ENC_KEY || '').trim();
  if (!k) throw new Error('chave de cifra ausente no servidor');
  return createHash('sha256').update('nf-certificado:').update(Buffer.from(k, 'base64')).digest();
}
export function cifrar(txt) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', chave(), iv);
  const ct = Buffer.concat([c.update(txt, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function decifrar(b64) {
  const b = Buffer.from(b64, 'base64'), d = createDecipheriv('aes-256-gcm', chave(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/** Abre o .pfx/.p12. Lança Error com mensagem que pode ir para a tela. */
export function abrirPfx(buf, senha) {
  let p12;
  try { p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(buf.toString('binary'))), false, senha); }
  catch (e) { throw new Error(/password|MAC/i.test(e.message) ? 'Senha do certificado incorreta.' : 'Este arquivo não é um certificado .pfx ou .p12 válido.', { cause: e }); }
  const bolsas = (t) => p12.getBags({ bagType: t })[t] || [];
  const k = [...bolsas(forge.pki.oids.pkcs8ShroudedKeyBag), ...bolsas(forge.pki.oids.keyBag)][0]?.key;
  if (!k) throw new Error('O arquivo não traz a chave privada. Exporte o certificado com a chave.');
  const key = forge.pki.privateKeyToPem(k);
  const certs = bolsas(forge.pki.oids.certBag).filter((b) => b.cert).map((b) => forge.pki.certificateToPem(b.cert));
  const priv = createPrivateKey(key);
  const cert = certs.find((c) => new X509Certificate(c).checkPrivateKey(priv));
  if (!cert) throw new Error('O arquivo não traz o certificado desta chave.');
  return { key, cert, ...dadosDoCert(cert) };
}
export function dadosDoCert(pem) {
  const x = new X509Certificate(pem);
  const cn = /(?:^|\n)CN=(.+)/.exec(x.subject)?.[1] || '';
  const [, titular, documento] = /^(.*?):?(\d{14}|\d{11})?$/.exec(cn) || [];
  return { titular: titular || cn, documento: documento || null, valido_ate: new Date(x.validTo).toISOString() };
}

export async function lerCertificado() {
  const { data, error } = await supabase.from('nf_certificado').select('conteudo,valido_ate').eq('id', 1).maybeSingle();
  if (error) throw new Error(`certificado ilegível no banco: ${error.message}`);
  if (!data) return null;
  if (new Date(data.valido_ate) < new Date()) throw new Error('certificado digital vencido');
  return { ...JSON.parse(decifrar(data.conteudo)), valido_ate: data.valido_ate };
}
