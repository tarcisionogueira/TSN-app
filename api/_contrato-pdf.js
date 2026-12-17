// PDF do contrato ASSINADO, montado no servidor para ir ANEXO no e-mail (17/12, pedido do dono).
// Páginas do documento original (ou o texto do contrato) + rodapé com o código de validação + folha
// "Relatório de Assinaturas" — o mesmo conteúdo do ContratoPDF.jsx, que imprime pelo navegador.
// NUNCA imprime o token do link: ele abre os dados pessoais do signatário, e este PDF circula.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatarCodigo, mascararDocumento } from '../src/lib/codigo-validacao.js';

const A4 = [595.28, 841.89];
const M = 48;
const CINZA = rgb(0.35, 0.39, 0.45);
const PRETO = rgb(0.07, 0.07, 0.07);
const AZUL = rgb(0.05, 0.39, 0.86);

export const ehPdf = (b) => b?.[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
const ehPng = (b) => b?.[0] === 0x89 && b[1] === 0x50;
const ehJpg = (b) => b?.[0] === 0xff && b[1] === 0xd8;
/** Dá para pôr o arquivo dentro do PDF? (Word e texto não: vão como anexo separado.) */
export const desenhavel = (b) => ehPdf(b) || ehPng(b) || ehJpg(b);

// As fontes padrão do PDF só têm WinAnsi: caractere fora dela (emoji, símbolo raro) LANÇA no drawText.
function limpar(fonte, v) {
  let out = '';
  for (const ch of String(v ?? '').normalize('NFC').replace(/\t/g, '    ').replace(/\r/g, '')) {
    try { fonte.encodeText(ch); out += ch; } catch { out += '?'; }
  }
  return out;
}

function quebrar(fonte, texto, tam, larg) {
  const linhas = [];
  for (const par of String(texto ?? '').split('\n')) {
    let atual = '';
    for (let p of limpar(fonte, par).split(' ')) {
      while (p.length > 1 && fonte.widthOfTextAtSize(p, tam) > larg) { // palavra maior que a linha (hash, URL)
        let n = p.length;
        while (n > 1 && fonte.widthOfTextAtSize(p.slice(0, n), tam) > larg) n--;
        if (atual) { linhas.push(atual); atual = ''; }
        linhas.push(p.slice(0, n)); p = p.slice(n);
      }
      const junto = atual ? `${atual} ${p}` : p;
      if (fonte.widthOfTextAtSize(junto, tam) > larg) { linhas.push(atual); atual = p; } else atual = junto;
    }
    linhas.push(atual);
  }
  return linhas;
}

const quando = (d) => {
  const x = new Date(d);
  return d && !Number.isNaN(x.getTime()) ? x.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '';
};

async function imagem(doc, dataUrl) {
  const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return null;
  try { return /png/i.test(m[1]) ? await doc.embedPng(m[2]) : await doc.embedJpg(m[2]); }
  catch (e) { console.error('[contrato-pdf] imagem da assinatura ilegível:', e?.message); return null; }
}

/**
 * @param {object[]} partes  linhas de contratos_link do mesmo documento
 * @param {Uint8Array|null} original  PDF, PNG ou JPG enviado; null = contrato em texto
 * @param {string|null} codigo  código de validação
 * @param {string} origin  endereço público do site
 * @param {boolean} soRelatorio  o original (Word) vai à parte: só a folha de assinaturas
 */
export async function montarContratoAssinado({ partes, original = null, codigo = null, origin, soRelatorio = false }) {
  const c = partes[0];
  const doc = ehPdf(original) ? await PDFDocument.load(original) : await PDFDocument.create();
  const R = await doc.embedFont(StandardFonts.Helvetica);
  const B = await doc.embedFont(StandardFonts.HelveticaBold);
  const L = A4[0] - 2 * M;
  let pag = null; let y = 0;
  const nova = () => { pag = doc.addPage(A4); y = A4[1] - M; };
  const escrever = (t, { f = R, tam = 9, cor = PRETO, esp = 1.45 } = {}) => {
    for (const l of quebrar(f, t, tam, L)) {
      if (y - tam * esp < M + 22) nova();
      y -= tam * esp;
      if (l) pag.drawText(l, { x: M, y, size: tam, font: f, color: cor });
    }
  };
  const desenhar = (img, larg, alt) => {
    const k = Math.min(larg / img.width, alt / img.height);
    if (y - img.height * k < M + 22) nova();
    y -= img.height * k + 6;
    pag.drawImage(img, { x: M, y, width: img.width * k, height: img.height * k });
  };

  if (ehPng(original) || ehJpg(original)) {
    const img = ehPng(original) ? await doc.embedPng(original) : await doc.embedJpg(original);
    nova();
    const k = Math.min(L / img.width, (A4[1] - 2 * M - 20) / img.height, 1);
    pag.drawImage(img, { x: (A4[0] - img.width * k) / 2, y: A4[1] - M - img.height * k, width: img.width * k, height: img.height * k });
  } else if (!original && !soRelatorio) {
    nova();
    escrever(c.titulo || 'Contrato', { f: B, tam: 14 }); y -= 10;
    escrever(c.conteudo || '', { tam: 10, esp: 1.55 });
  }

  // Folha de assinaturas
  const assinadas = partes.filter((p) => p.status === 'assinado').length;
  const validar = codigo ? `${origin}/#/validar/${codigo}` : '';
  nova();
  escrever('BidPro Brasil, Contrato Digital', { f: B, tam: 8, cor: AZUL });
  escrever('Relatório de Assinaturas', { f: B, tam: 16 }); y -= 6;
  escrever(`Documento: ${c.titulo || 'Contrato'}`);
  if (c.arquivo_nome) escrever(`Arquivo: ${c.arquivo_nome}`);
  if (c.contrato_grupo_id) escrever(`Número: ${c.contrato_grupo_id}`);
  escrever(`Assinaturas: ${assinadas} de ${partes.length}`, { f: B });
  if (codigo) {
    y -= 6;
    escrever(`Código de validação: ${formatarCodigo(codigo)}`, { f: B, tam: 12 });
    escrever(`Confira a autenticidade em ${validar}`, { tam: 8, cor: CINZA });
  }
  for (const p of partes) {
    const d = p.dados_signatario || {};
    const nome = d.nome || d.representante || d.razao_social || p.assinante_nome || 'Signatário';
    y -= 12;
    if (y < M + 190) nova(); // o bloco de uma pessoa não se parte entre duas folhas
    pag.drawLine({ start: { x: M, y }, end: { x: A4[0] - M, y }, thickness: 0.7, color: rgb(0.8, 0.84, 0.88) });
    y -= 4;
    escrever(nome, { f: B, tam: 11 });
    if (p.assinante_nome && p.assinante_nome !== nome) escrever(p.assinante_nome, { tam: 8, cor: CINZA });
    const img = await imagem(doc, p.assinatura);
    if (img) desenhar(img, 220, 52);
    const cnpj = mascararDocumento(d.cnpj);
    const cpf = mascararDocumento(d.cpf || d.cpf_representante);
    const docs = [cnpj && `CNPJ: ${cnpj}`, cpf && `CPF: ${cpf}`].filter(Boolean).join(' · ');
    if (docs) escrever(docs, { tam: 8.5 });
    escrever(p.status === 'assinado' ? `Assinado em ${quando(p.assinado_em)} (horário de Brasília)` : 'Assinatura pendente', { tam: 8.5 });
    if (p.assinante_ip) escrever(`IP: ${p.assinante_ip}`, { tam: 8.5 });
    if (p.assinatura_hash) escrever(`Hash SHA-256: ${p.assinatura_hash}`, { tam: 7.5, cor: CINZA });
    if (p.requer_testemunha) {
      escrever(`Testemunha: ${p.testemunha_em ? `${p.nome_testemunha || 'assinou'}, em ${quando(p.testemunha_em)}` : 'pendente'}`, { tam: 8.5 });
      const t = await imagem(doc, p.assinatura_testemunha);
      if (t) desenhar(t, 160, 40);
    }
  }
  y -= 14;
  escrever('Assinaturas eletrônicas nos termos da MP 2.200-2/2001 e da Lei 14.063/2020. Documentos pessoais exibidos de forma parcial (LGPD).', { tam: 7.5, cor: CINZA });

  // Rodapé ligando TODAS as páginas ao código
  if (codigo) {
    const t = limpar(R, `Assinado eletronicamente via BidPro Brasil · Código de validação: ${formatarCodigo(codigo)} · ${validar}`);
    for (const p of doc.getPages()) {
      const { x, y: base, width } = p.getCropBox();
      const tam = Math.min(6.5, (6.5 * (width - 40)) / R.widthOfTextAtSize(t, 6.5));
      p.drawText(t, { x: x + (width - R.widthOfTextAtSize(t, tam)) / 2, y: base + 10, size: tam, font: R, color: CINZA });
    }
  }
  return doc.save();
}

// Só letras, números, espaço e . _ - no nome: outros caracteres quebram o arquivo em alguns leitores.
export const nomeArquivoAssinado = (titulo) => `${String(titulo || 'Contrato').normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90)} - Assinado.pdf`;

const RE_EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;
/** E-mails de uma parte: o do convite E o digitado ao assinar (o do convite é opcional na criação). */
export function emailsDaParte(p) {
  const e = [p?.assinante_email, p?.dados_signatario?.email].map((x) => String(x || '').trim().toLowerCase()).filter((x) => RE_EMAIL.test(x));
  return [...new Set(e)];
}
