// Anexos de um e-mail ENVIADO, como o Resend registrou (GET /emails/{id}/attachments), no formato
// da lista `email_caixa.anexos` de saída: { nome, tamanho, content_type }. A tela, o download
// (`resolverAnexo` em _caixa-envio.js) e o arquivador casam pelo NOME — não precisa de mais nada.
// Devolve a lista (pode ser []), ou `null` quando não deu para ler: "não consegui" ≠ "sem anexo".
// (04/12) Nasceu porque a resposta feita no painel do Resend entrava em Enviados sem os anexos.
export async function anexosDoEnvioResend(emailId, key = process.env.RESEND_API_KEY, timeoutMs = 4000) {
  if (!emailId || !key) return null;
  try {
    const r = await fetch(`https://api.resend.com/emails/${encodeURIComponent(emailId)}/attachments`,
      { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(timeoutMs) });
    const j = r.ok ? await r.json().catch(() => null) : null;
    const itens = Array.isArray(j?.data) ? j.data : (Array.isArray(j) ? j : null);
    if (!itens) { console.error('[anexos-envio] Resend HTTP', r.status, emailId); return null; }
    return itens.filter((a) => a?.filename).map((a) => ({
      nome: a.filename,
      ...(Number.isFinite(a.size) ? { tamanho: a.size } : {}),
      ...(a.content_type ? { content_type: a.content_type } : {}),
    }));
  } catch (e) { console.error('[anexos-envio]', emailId, String(e?.message || e)); return null; }
}
