// E-mail automático "novo documento do seu veículo" (24/12). Texto no singular de propósito: um aviso cobre todos os
// anexos do mesmo caso em 10 min (veiculo_anexo_enfileirar_email). Sem reply_to; a fila envia por noreply@.
import { cabecalhoEmailHTML } from './_email-header.js';
import { escapeHtml } from './_sanitize.js';

const SITE = 'https://bidprobrasil.com.br';

export function emailDocumentoVeiculo({ nome, veiculo }) {
  const primeiro = String(nome || '').trim().split(/\s+/)[0] || '';
  const ola = primeiro ? `Olá, ${primeiro}!` : 'Olá!';
  const carro = String(veiculo || 'seu veículo').trim();
  const link = `${SITE}/#/arrematados`;
  const rodape = 'Esta é uma mensagem automática, não responda a este e-mail.';
  return {
    assunto: `Novo documento do seu veículo: ${carro}`.slice(0, 200),
    html: `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<div style="max-width:560px;margin:0 auto;padding:24px 16px;">
  <a href="${SITE}" style="text-decoration:none;">${cabecalhoEmailHTML({ base: SITE })}</a>
  <div style="background:#fff;padding:28px;border-radius:0 0 16px 16px;color:#334155;font-size:15px;line-height:1.6;">
    <p style="margin:0 0 14px;">${escapeHtml(ola)}</p>
    <p style="margin:0 0 14px;">Um novo documento do seu veículo foi anexado no rastreio.</p>
    <p style="margin:0 0 20px;"><strong>${escapeHtml(carro)}</strong></p>
    <p style="margin:0 0 24px;text-align:center;"><a href="${link}" style="background:#0D63DB;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:700;display:inline-block;">Ver na minha conta</a></p>
    <p style="margin:0;font-size:12px;color:#64748b;border-top:1px solid #e2e8f0;padding-top:14px;">${rodape}</p>
  </div>
</div></body></html>`,
    texto: `${ola}\n\nUm novo documento do seu veículo foi anexado no rastreio.\n\n${carro}\n\nVer na minha conta: ${link}\n\n${rodape}`,
  };
}
