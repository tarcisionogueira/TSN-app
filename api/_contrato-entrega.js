// ENTREGA DO CONTRATO ASSINADO (17/12): PDF com as assinaturas em anexo, para TODAS as partes.
// Antes, (1) o e-mail levava só um link e (2) ia apenas para quem tinha e-mail no convite — campo
// opcional: quem recebeu o link pelo WhatsApp nunca recebia o documento assinado.
import { enviarEmail } from './_email.js';
import { cabecalhoEmailHTML } from './_email-header.js';
import { escapeHtml } from './_sanitize.js';
import { montarContratoAssinado, nomeArquivoAssinado, desenhavel } from './_contrato-pdf.js';

const CAMPOS = 'id,token,titulo,conteudo,status,arquivo_url,arquivo_nome,contrato_grupo_id,assinante_nome,assinante_email,dados_signatario,assinatura,assinado_em,assinante_ip,assinatura_hash,requer_testemunha,nome_testemunha,assinatura_testemunha,testemunha_em';
// O arquivo vira base64 em cada e-mail dentro de uma função Edge (128 MB). Acima disto, vai o link.
const MAX_ORIGINAL = 4 * 1024 * 1024;

const botao = (href, texto) => `<p style="margin:22px 0"><a href="${href}" style="display:inline-block;padding:11px 20px;background:#0D63DB;color:#fff;border-radius:8px;text-decoration:none;font-weight:700">${texto}</a></p>`;

/** Timbre da BidPro clicável para o site (regra do dono, 16/12: todo e-mail leva o timbre). */
export function comTimbre(miolo, origin) {
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#0f172a;font-size:15px;line-height:1.55">
  <a href="${origin}" style="text-decoration:none">${cabecalhoEmailHTML({ subtitulo: 'Contrato Digital' })}</a>
  <div style="border:1px solid #e2e8f0;border-top:0;border-radius:0 0 16px 16px;padding:22px 28px">${miolo}
  <p style="margin-bottom:0"><a href="${origin}" style="color:#0D63DB;text-decoration:none">BidPro Brasil</a></p></div></div>`;
}

function base64(b) {
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Reúne as partes e monta o PDF. Falha aqui NUNCA derruba a assinatura nem o e-mail: volta
// `anexos: null`, o motivo vai para o log e o e-mail sai com o link.
export async function prepararEntrega({ sb, supabaseUrl, id, gid, token, origin }) {
  let partes = []; let codigo = null;
  try {
    const filtro = gid ? `contrato_grupo_id=eq.${encodeURIComponent(gid)}` : `id=eq.${encodeURIComponent(id)}`;
    const r = await sb(`contratos_link?${filtro}&status=eq.assinado&select=${CAMPOS}&order=criado_em.asc,id.asc`);
    if (!r.ok) throw new Error(`partes do contrato HTTP ${r.status}`);
    partes = await r.json();
    if (!partes.length) throw new Error('contrato sem partes');
    const rc = await sb('rpc/garantir_codigo_validacao', { method: 'POST', body: JSON.stringify({ p_token: token }) });
    if (rc.ok) codigo = await rc.json(); else console.error('[contrato-entrega] código de validação HTTP', rc.status);

    const { arquivo_url: url, arquivo_nome: nomeArq, titulo } = partes[0];
    let original = null;
    if (url) {
      // Só arquivo do NOSSO Storage: o servidor não baixa endereço de fora.
      if (!String(url).startsWith(`${supabaseUrl}/storage/v1/`)) throw new Error('arquivo do contrato fora do Storage');
      const ra = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!ra.ok) throw new Error(`arquivo do contrato HTTP ${ra.status}`);
      if (Number(ra.headers.get('content-length')) > MAX_ORIGINAL) throw new Error('arquivo do contrato grande demais para anexar');
      original = new Uint8Array(await ra.arrayBuffer());
      if (!original.length) throw new Error('arquivo do contrato vazio');
      if (original.length > MAX_ORIGINAL) throw new Error('arquivo do contrato grande demais para anexar');
    }
    const separado = Boolean(original) && !desenhavel(original); // Word: vai à parte, com a folha de assinaturas
    const pdf = await montarContratoAssinado({ partes, codigo, origin, original: separado ? null : original, soRelatorio: separado });
    const anexos = [{ filename: nomeArquivoAssinado(titulo), content: base64(pdf), content_type: 'application/pdf' }];
    if (separado) anexos.push({ filename: nomeArq || 'documento', content: base64(original) });
    return { partes, codigo, anexos };
  } catch (e) {
    console.error('[contrato-entrega] PDF assinado não montado:', e?.message || e);
    return { partes, codigo, anexos: null };
  }
}

// Com o orçamento diário do Resend estourado a fila NÃO guarda anexo: aí vai a versão com link, sem
// prometer um anexo que não chega. `montar(comAnexo)` devolve o e-mail de cada caso.
export async function enviarComDocumento(anexos, montar) {
  if (anexos?.length) {
    const r = await enviarEmail({ ...montar(true), attachments: anexos, semFila: true });
    // Duas últimas assinaturas no mesmo instante disparam a entrega 2x: a chave repetida (PDF com outro
    // carimbo) é recusada pelo Resend — o documento JÁ saiu, não mandar de novo só com o link.
    if (r?.ok || r?.suprimido || /idempoten/i.test(String(r?.error))) return r;
    console.error('[contrato-entrega] e-mail com anexo recusado:', r?.error);
  }
  const m = montar(false);
  return enviarEmail({ ...m, idempotencyKey: `${m.idempotencyKey}-link` });
}

export function emailDaParte({ para, parte, titulo, codigo, origin, comAnexo }) {
  // Com o PDF em anexo o e-mail NÃO leva o link pessoal (token): ele mostra RG, selfie e endereço, e o
  // e-mail digitado pode ter erro de digitação. Sem anexo, o link é a única forma de ver o documento.
  const acesso = comAnexo
    ? `<p>O documento assinado está <strong>em anexo</strong>, com o relatório de assinaturas na última página.</p>${codigo ? `<p>A autenticidade pode ser conferida a qualquer momento:</p>${botao(`${origin}/#/validar/${codigo}`, 'Validar documento')}` : ''}`
    : `<p>Abra o documento pelo seu link pessoal. Não o encaminhe: ele mostra os seus dados.</p>${botao(`${origin}/#/c/${parte.token}`, 'Ver documento assinado')}`;
  return {
    to: para,
    subject: `📄 Documento assinado por todas as partes: ${titulo}`,
    html: comTimbre(`<p>Olá!</p>
      <p>O contrato <strong>${escapeHtml(titulo)}</strong> foi assinado por todas as partes e tem validade jurídica (MP 2.200-2/2001 e Lei 14.063/2020).</p>${acesso}`, origin),
    meta: { tipo: 'contrato' },
    idempotencyKey: `contrato-parte-${parte.id}`,
  };
}
