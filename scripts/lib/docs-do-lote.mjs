/**
 * DOCUMENTOS DO LOTE (24/12) — um classificador só para os leitores que recebem uma LISTA de arquivos nomeados.
 * Conferência de 24/12 em 277 sites com lote judicial: vários publicam matrícula ("RGI", "MAT RP", "certidão de inteiro teor"),
 * laudo, penhora e IPTU, e o leitor guardava só o que tinha "edital"/"matrícula" escrito no nome.
 */
import { anexoEhMatricula } from '../../api/_matricula-nome.js';

const RE_LIXO = /cookie|privacidade|termos? de uso|c[óo]digo de [ée]tica|conduta|curr[íi]culo|cartilha|modelo de|peti[çc][ãa]o de indica[çc]/i;
const RE_MATR = /matr[íi]c|^\s*(?:\d+\s+)?mat\b|\brgi\b|inteiro[ _]teor|certid[ãa]o de [ôo]nus/i;
// Nome que o sistema do leiloeiro gera ("sl-bem-1498-….pdf", "4729c98b4dc5….pdf"): não diz o que o arquivo é.
const RE_SEM_NOME = /^(?:sl-bem-|[0-9a-f]{20,}|documento[_ ]?[0-9a-f]*(?:-\d+)?(?:\.pdf)?$)/i;

export function tipoDoDocumento(nome, url = '') {
  const n = String(nome || '').replace(/[_]+/g, ' ');
  if (RE_MATR.test(n) || anexoEhMatricula(nome, url)) return 'matricula';
  if (/edital/i.test(n) && !/jornal|^[\d\s]*(?:intima|certid)/i.test(n)) return 'edital';
  if (/homologa|decis[ãa]o|despacho/i.test(n)) return 'outro';
  if (/laudo|avalia|ptam/i.test(n)) return 'laudo';
  if (/regras|condi[çc][õo]es/i.test(n)) return 'regras';
  return 'outro';
}

/** Links de arquivo da página com o texto do botão: [{ url, nome }]. */
export function docsDoHtml(html) {
  return [...String(html || '').matchAll(/<a[^>]+href=["']([^"']+\.(?:pdf|docx?))["'][^>]*>((?:(?!<\/a>)[\s\S])*)<\/a>/gi)]
    .map((m) => ({ url: m[1], nome: m[2].replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() }));
}

const digitos = (s) => String(s || '').replace(/\D/g, '');
/** Números de matrícula escritos no nome do arquivo ("Matrícula 127.872 (2)", "03 Matrícula atualizada 159.865 14-12-2026"). */
const numerosDoNome = (nome) => (String(nome).replace(/\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/g, ' ').match(/\d{1,3}(?:\.\d{3})+|\d{4,7}/g) || []).map(digitos);

/** "Sala 210", "Apto 32", "Lote 04": a unidade que o nome do arquivo e o do lote têm em comum. */
const unidades = (t) => new Set([...String(t).matchAll(/\b(sala|apto|apartamento|loja|lote|casa|unidade|box|gleba)\s*(?:n\.?\s*[º°o]?\.?\s*)?0*(\d{1,5})\b/gi)].map((m) => `${m[1].toLowerCase().replace(/^apartamento$/, 'apto')} ${m[2]}`));

/**
 * docs: [{ nome, url }]. `texto` = nome + descrição do lote; `soUmLote` = o leilão tem um lote só, então toda matrícula é dele.
 * Matrícula de lista que serve a vários lotes só entra com o número batendo com o texto: documento de outro imóvel no
 * relatório é pior que documento faltando.
 */
export function montarDocumentos(docs, { texto = '', soUmLote = true } = {}) {
  const vistos = new Set(), noLote = new Set((String(texto).match(/\d{1,3}(?:\.\d{3})+|\d{4,7}/g) || []).map(digitos)), minhas = unidades(texto), anexos = [];
  for (const d of docs || []) {
    const nome = String(d?.nome || '').replace(/\s+/g, ' ').trim();
    const arq = String(d?.url || '').split('?')[0].split('/').pop(); // o mesmo arquivo vem com e sem www
    if (!arq || vistos.has(arq) || RE_LIXO.test(nome)) continue;
    vistos.add(arq);
    const tipo = tipoDoDocumento(nome, d.url);
    if (tipo === 'matricula' && !soUmLote && !numerosDoNome(nome).some((n) => noLote.has(n)) && ![...unidades(nome)].some((u) => minhas.has(u))) continue;
    anexos.push({ tipo, nome: (!nome || RE_SEM_NOME.test(nome) ? 'Documento do leilão' : nome.replace(/\.(?:pdf|docx?)$/i, '')).slice(0, 120), url: d.url });
  }
  const um = (t) => anexos.find((a) => a.tipo === t)?.url || null;
  return { anexos, link_edital: um('edital'), link_matricula: um('matricula') };
}
