/**
 * POST /api/pedir-documento-leiloeiro   (usuário logado)
 * Body: { imovel_id, action?: 'preview'|'enviar', texto? }
 *
 * Pedido do dono (11/09): na tela de Análise, o cliente dispara um e-mail ao leiloeiro pedindo
 * só o que está faltando/em aberto no checklist documental — não uma lista "de advogado", só o
 * que é relevante e o leiloeiro consegue responder fácil. Os itens vêm de
 * `analises_documental.result` (`faltando` = documento central ausente; `lacunas` = pontos que a
 * IA já sinalizou como diligência, em linguagem para leigo — a mesma lista que a tela de Análise
 * já mostra, não um pedido novo inventado aqui).
 *
 * DOIS PASSOS (12/09, pedido do dono): o texto pronto pelo servidor é só um RASCUNHO — quem tem
 * acesso à função pode complementar antes de mandar (ex.: pedir também o auto de arrematação
 * anterior, apontar um vício específico achado na leitura). `action='preview'` monta o texto e
 * devolve SEM enviar nem gastar rate limit; `action='enviar'` manda o texto que o CHAMADOR
 * devolveu (o editado, se houve edição) — o servidor só garante o CABEÇALHO (lote/processo/link),
 * nunca o corpo livre, que é sempre do punho de quem está pedindo.
 *
 * ACESSO (12/09, pedido do dono): só para quem PRECISA negociar com o leiloeiro em nome do
 * cliente — equipe (admin/analista/advogado/suporte) e Assessorados (o plano com acompanhamento
 * dedicado). Explorador/Investidor Pro/Leilão Club NÃO veem esta ação, mesmo tendo acesso à
 * Análise Documental — é uma restrição adicional, verificada aqui no servidor (não só escondendo
 * o botão na tela, que um clique de DevTools contornaria).
 *
 * NENHUMA fonte tem e-mail de leiloeiro cadastrado hoje (levantado antes de escrever isto) —
 * `leiloeiro_contato` é o cadastro manual, alimentado aos poucos pelo admin/analista. Sem
 * contato cadastrado, devolve `semContato:true` + o texto, para o front oferecer "copiar e
 * mandar manualmente" em vez de fingir que enviou.
 *
 * Reply-to = DOIS endereços (05/10, pedido do dono): `documentos+<token>@` (o inbound casa a
 * resposta ao pedido e anexa o PDF/imagem ao LOTE — fica disponível para todos que abrirem o
 * imóvel) e o e-mail de quem pediu (continua recebendo a resposta direto, como antes).
 */
export const config = { runtime: 'edge' };

import { contatoImovelSuperbid, fonteComContatoNaPagina } from './_contato-lote.js';
import { contatosAlternativos, mensagemBloqueio } from './_contatos-alternativos.js';
import { getAuthUser, unauthorized } from './_auth.js';
import { enviarEmail } from './_email.js';
import { abrirChamadoDocumentos } from './_chamado-documentos.js';
import { checkRateLimit, rateLimitedResponse } from './_rate-limit.js';
import { pedidoRepetido, respostaRepetido } from './_pedido-unico.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const APP_ORIGIN = process.env.APP_ORIGIN || 'https://bidprobrasil.com.br';
const INBOUND_DOMAIN = process.env.INBOUND_EMAIL_DOMAIN || 'bidprobrasil.com.br';

// Quem pode negociar documentação com o leiloeiro EM NOME do cliente — só a equipe interna
// (decisão do dono, 12/09, revista em 17/09: o Assessorado tinha acesso e foi retirado —
// essa comunicação com o leiloeiro passa a ser exclusiva da equipe).
const ROLES_PEDIDO_LEILOEIRO = ['admin', 'analista', 'advogado']; // 05/10: sem 'suporte' — só quem faz as análises (pedido do dono)

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': APP_ORIGIN } });
}
// `opts` repassado (30/09): a versão antiga ignorava o 2º argumento, e a chamada POST ao
// `rpc/contato_leiloeiro_resolver` saía como GET — o contato NUNCA resolvia desde 28/09.
function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}
// Devolve o id do pedido gravado (o chamado de documentos se liga a ele) ou null.
async function auditar(row) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/documental_pedidos_leiloeiro`, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify(row),
    });
    if (!r.ok) { console.error('[pedir-documento-leiloeiro] auditar HTTP', r.status); return null; }
    const [g] = await r.json().catch(() => []);
    return g?.id || null;
  } catch (e) { console.error('[pedir-documento-leiloeiro] auditar:', String(e?.message || e).slice(0, 120)); return null; } // auditoria não pode derrubar a resposta
}
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const DOC_FALTA_LABEL = { matricula: 'Matrícula do imóvel', edital: 'Edital do leilão', regras_venda: 'Regras de venda' };
// Sem lista curada de "o que é fácil o leiloeiro responder", o pedido inteiro (`lacunas`) já
// nasce curto e em linguagem simples — é o mesmo texto que a IA já escreve para o CLIENTE ler,
// não uma lista jurídica nova. O teto aqui é só para não mandar um e-mail gigante se a IA
// registrou muitas lacunas num imóvel complexo.
const MAX_LACUNAS = 8;
// Teto do texto EDITADO (passo 2): folga generosa para complementar sem virar um anexo.
const MAX_TEXTO_EDITADO = 6000;

export default async function handler(req) {
  if (await pedidoRepetido(req, 'pedir-documento-leiloeiro')) return respostaRepetido(); // comando repetido pela rede/navegador (30/10)
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: { 'Access-Control-Allow-Origin': APP_ORIGIN, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: 'Configuração ausente' }, 500);

  const user = await getAuthUser(req);
  if (!user) return unauthorized();

  let body; try { body = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); }
  const imovelId = String(body?.imovel_id || '').trim();
  if (!imovelId) return json({ error: 'imovel_id obrigatório' }, 400);
  const acao = String(body?.action || 'preview') === 'enviar' ? 'enviar' : 'preview';

  // ACESSO: papel do usuário AUTENTICADO, nunca o que o body diz (o body não manda role).
  // Falha de leitura NÃO pode virar "sem permissão" silencioso nem "libera geral" — fecha e
  // diz o que houve, para não confundir "não pode" com "não consegui checar" (forma #2/#5).
  const resPerfil = await sb(`perfis?id=eq.${user.id}&select=role`);
  if (!resPerfil.ok) return json({ error: 'Não foi possível verificar seu acesso agora. Tente novamente.' }, 500);
  const [perfil] = await resPerfil.json();
  if (!ROLES_PEDIDO_LEILOEIRO.includes(perfil?.role)) {
    return json({ error: 'Pedido ao leiloeiro (e-mail e WhatsApp) é exclusivo do administrador e da equipe de análise.' }, 403);
  }

  // PEDIDO RECENTE AO MESMO LOTE (05/11): o pedido automático (api/_pedido-leiloeiro-auto.js) sai
  // quando o cliente para por falta de documento, e este botão não sabia disso — o mesmo órgão
  // recebeu o pedido duas vezes em 14 segundos. Agora o preview mostra o que já saiu e o envio só
  // passa com confirmação explícita. Fica ANTES do rate limit: a recusa não pode gastar a cota do
  // imóvel, senão o "enviar mesmo assim" bateria no 429. Falha de leitura não vira "nenhum pedido".
  const desdePedido = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const rRec = await sb(`documental_pedidos_leiloeiro?imovel_id=eq.${encodeURIComponent(imovelId)}&criado_em=gt.${encodeURIComponent(desdePedido)}&status=in.(enviado,represado,aguardando)&select=criado_em,destinatario_email,itens_pedidos,automatico,chamado_id,respondido_em&order=criado_em.desc&limit=1`);
  if (!rRec.ok) return json({ error: `Não consegui conferir se já houve pedido para este lote (HTTP ${rRec.status}). Tente de novo.` }, 502);
  const [pedidoRecente = null] = await rRec.json().catch(() => [null]);
  if (acao === 'enviar' && pedidoRecente && body?.confirmar_reenvio !== true) {
    return json({ error: 'Já saiu um pedido de documentos para este lote nos últimos 7 dias. Confira e confirme se quer mandar outro.', jaPedido: true, pedidoRecente }, 409);
  }

  // Rate limit SÓ no envio de verdade — o preview (montar/reler o texto) não gasta cota.
  // Duas chaves: por usuário (evita bombardear vários leiloeiros) e por imóvel (evita
  // reenviar o mesmo pedido repetidas vezes — o leiloeiro só precisa ver um).
  if (acao === 'enviar') {
    const rlUser = await checkRateLimit(`pedido-leiloeiro:user:${user.id}`, 5, 86_400_000);
    if (!rlUser.ok) return rateLimitedResponse(rlUser.resetAt);
    const rlImovel = await checkRateLimit(`pedido-leiloeiro:imovel:${imovelId}`, 1, 48 * 3_600_000);
    if (!rlImovel.ok) {
      return json({ error: 'Já foi enviado um pedido para este imóvel recentemente. Aguarde a resposta do leiloeiro antes de pedir de novo.', jaEnviado: true }, 429);
    }
  }

  const [imovel] = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=id,fonte,leiloeiro,titulo,endereco,cidade,estado,url_lote,link_edital,numero_processo,link_matricula,tem_matricula_doc,tem_edital_doc`)).json();
  if (!imovel) return json({ error: 'Imóvel não encontrado' }, 404);

  // O parecer documental é lido do BANCO (resultado já gerado), nunca do que o client mandar —
  // um payload forjado no body não pode virar conteúdo de e-mail em nome do sistema.
  const [analise] = await (await sb(`analises_documental?user_id=eq.${user.id}&imovel_id=eq.${encodeURIComponent(imovelId)}&select=result&order=updated_at.desc&limit=1`)).json();
  const result = analise?.result || {};
  // O ACERVO TAMBÉM SABE O QUE FALTA (04/10, pedido do dono: Leilão Brasil sem matrícula publicada).
  // Antes, sem análise documental gerada o pedido era recusado — mesmo com o próprio lote dizendo
  // que a matrícula não foi publicada. Os sinais `tem_*_doc` são os mesmos que a tela usa.
  const faltaNoAcervo = [
    !imovel.tem_matricula_doc ? 'matricula' : null, // 23/12: só o selo decide; link quebrado (Barreto/Silva, 404) não é matrícula
    imovel.tem_edital_doc === false ? 'edital' : null,
  ].filter(Boolean);
  const apontados = [...new Set([...(Array.isArray(result.faltando) ? result.faltando : []), ...faltaNoAcervo])].filter(t => DOC_FALTA_LABEL[t]);
  const lacunas = (Array.isArray(result.lacunas) ? result.lacunas : []).filter(Boolean).slice(0, MAX_LACUNAS);
  if (!apontados.length && !lacunas.length) {
    return json({ error: 'Não há documento faltando neste lote (matrícula e edital publicados) nem pendência na análise documental.' }, 400);
  }

  const enderecoLabel = imovel.titulo || [imovel.endereco, imovel.cidade, imovel.estado].filter(Boolean).join(', ') || `Imóvel ${imovelId}`;
  const linkLote = imovel.url_lote || imovel.link_edital || '';

  // MÍNIMO DO PEDIDO (05/11, dono): matrícula e edital (ou regras da venda) vão sempre; os demais
  // anexos do lote entram como pedido aberto no fim da lista.
  const faltando = [...new Set(['matricula', apontados.includes('regras_venda') ? 'regras_venda' : 'edital', ...apontados])];
  const itensTexto = [
    ...faltando.map(t => DOC_FALTA_LABEL[t]),
    ...lacunas,
  ];

  const nomeCliente = user.user_metadata?.nome || user.user_metadata?.full_name || 'Interessado(a)';
  const assunto = `Documentação do lote — ${enderecoLabel}${imovel.numero_processo ? ` (proc. ${imovel.numero_processo})` : ''}`;
  const corpoTextoPuro = `Prezados,\n\nSou interessado(a) no lote abaixo e, para concluir minha análise antes do leilão, peço a gentileza de confirmar os pontos a seguir:\n\nLote: ${enderecoLabel}${linkLote ? `\nPágina do lote: ${linkLote}` : ''}${imovel.numero_processo ? `\nProcesso: ${imovel.numero_processo}` : ''}\n\n${itensTexto.map(t => `• ${t}`).join('\n')}\n• Demais anexos do lote, se houver (laudo de avaliação, auto de penhora, certidões, regulamento)\n\nAgradeço desde já a atenção.\n\n${nomeCliente}`;

  // Contato do LEILOEIRO do lote, não da fonte (28/09): em plataforma multi-tenant a fonte são
  // dezenas de leiloeiros. Falha ao resolver é erro — nunca "sem contato" (forma #2).
  const argsContato = JSON.stringify({ p_fonte: imovel.fonte || '', p_leiloeiro: imovel.leiloeiro || null });
  const [rContato, rTel] = await Promise.all([
    sb('rpc/contato_leiloeiro_resolver', { method: 'POST', body: argsContato }),
    // TELEFONE (05/10): o pedido também sai pelo WhatsApp Web de quem pede, com o mesmo texto. A
    // falha aqui não derruba o e-mail, mas também não vira "sem telefone": vai como `telefoneErro`.
    sb('rpc/telefone_leiloeiro_resolver', { method: 'POST', body: argsContato }).catch((e) => ({ ok: false, status: String(e?.message || e).slice(0, 60) })),
  ]);
  if (!rContato.ok) return json({ error: `Não consegui consultar o contato do leiloeiro agora (HTTP ${rContato.status}). Tente de novo.` }, 502);
  let [contato] = await rContato.json();
  // Superbid (13/10): o organizador do EVENTO vence o cadastro da fonte (SAC da SOLD para todos os 48
  // leiloeiros da plataforma); sem organizador publicado, fica o cadastro.
  if (fonteComContatoNaPagina(imovel.fonte)) {
    const org = await contatoImovelSuperbid({ linkLote: imovel.url_lote });
    if (org.contato?.email) contato = { ...(contato || {}), email: org.contato.email, escopo: 'organizador do evento' };
  }
  let telefone = null, telefoneErro = false;
  if (rTel.ok) {
    const [t] = await rTel.json().catch(() => [null]);
    if (t?.telefone) telefone = { numero: t.telefone, whatsapp: !!t.whatsapp, escopo: t.escopo };
  } else { telefoneErro = true; console.error('[pedir-documento-leiloeiro] telefone_leiloeiro_resolver falhou:', rTel.status); }

  // PASSO 1 — PREVIEW: devolve o rascunho pronto, sem mandar nada e sem gastar rate limit. O
  // front mostra num campo editável; quem usa complementa (ou não) antes de confirmar o envio.
  if (acao === 'preview') {
    // Sem e-mail, a tela nem oferece "enviar" (só copiar/WhatsApp) — então é AQUI que o pedido
    // vira chamado (04/11), senão ele morre na tela de quem pediu. Um chamado aberto por lote.
    const ch = contato?.email ? null : await abrirChamadoDocumentos({ imovelId, motivo: 'sem_contato', itens: itensTexto });
    return json({ ok: true, texto: corpoTextoPuro, linkLote: linkLote || null, contatoDisponivel: !!contato?.email, telefone, telefoneErro, chamadoId: ch?.ok ? ch.chamadoId : null, pedidoRecente });
  }

  // PASSO 2 — ENVIAR: o corpo é o que o CHAMADOR mandou (o editado, se editou) — nunca
  // reconstruído aqui, senão a edição do passo 1 seria ignorada. Só o essencial (destinatário,
  // assunto, reply-to) continua vindo do servidor, para não virar um relay de e-mail livre.
  const textoFinal = String(body?.texto || '').trim().slice(0, MAX_TEXTO_EDITADO) || corpoTextoPuro;

  if (!contato?.email) {
    const pedidoId = await auditar({ imovel_id: imovelId, user_id: user.id, fonte: imovel.fonte || null, destinatario_email: null, itens_pedidos: itensTexto, texto_enviado: null, status: 'sem_contato' });
    // 04/11: sem contato, o pedido não pode morrer na tela de quem pediu — vira chamado no
    // Atendimento, onde a equipe acha o contato, reenvia e acompanha até o documento chegar.
    const ch = await abrirChamadoDocumentos({ imovelId, pedidoId, motivo: 'sem_contato', itens: itensTexto });
    return json({ ok: false, semContato: true, texto: textoFinal, linkLote: linkLote || null, telefone, telefoneErro, chamadoId: ch.ok ? ch.chamadoId : null });
  }

  // HTML a partir do texto LIVRE (editado): sem a tabela estruturada do rascunho original,
  // porque o texto pode ter mudado de forma — escapa e preserva as quebras de linha.
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#1e293b;white-space:pre-wrap;line-height:1.6">${esc(textoFinal)}
    <p style="color:#94a3b8;font-size:11px;margin-top:24px;white-space:normal">Enviado via BidPro Brasil, a pedido do interessado no lote.</p>
  </div>`;

  // Token da resposta: casa o e-mail do leiloeiro a ESTE pedido em api/inbound-juridico.js.
  const respostaToken = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
  const r = await enviarEmail({
    to: contato.email,
    replyTo: [`documentos+${respostaToken}@${INBOUND_DOMAIN}`, user.email].filter(Boolean),
    subject: assunto,
    html,
    text: textoFinal,
    meta: { tipo: 'pedido_documento_leiloeiro', userId: user.id },
  });

  await auditar({
    imovel_id: imovelId, user_id: user.id, fonte: imovel.fonte || null,
    destinatario_email: contato.email, itens_pedidos: itensTexto, texto_enviado: textoFinal,
    resend_id: r.ok ? (r.id || null) : null, status: r.ok ? 'enviado' : r.enfileirado ? 'represado' : 'falha', // 30/11 (#413): represado pela cota do Resend não é falha
    resposta_token: (r.ok || r.enfileirado) ? respostaToken : null, // represado sai depois com o MESMO reply-to
    chamado_id: pedidoRecente?.chamado_id || null, // reenvio confirmado: fica no mesmo chamado do lote
  });

  // ENDEREÇO QUE JÁ DEVOLVEU E-MAIL (01/10, dono viu só "suprimido"): o helper barra quem deu
  // bounce permanente/reclamação. A decisão está certa — reenviar não chegaria —, mas a mensagem
  // precisa dizer o que fazer: trocar o endereço, não tentar de novo.
  if (!r.ok && r.suprimido) { const sugestoes = await contatosAlternativos([contato.email]); return json({ error: mensagemBloqueio(sugestoes), motivo: 'destinatario_suprimido', sugestoes, texto: textoFinal }, 422); }
  // 30/11 (#413, forma 5): cota diária do Resend cheia ENFILEIRA o e-mail (sai no dia seguinte, mesmo reply-to). Era
  // respondido como 502 e gravado 'falha' — em 20/11 o leiloeiro recebeu e respondeu um pedido que a tela deu como erro.
  if (!r.ok && r.enfileirado) return json({ ok: true, represado: true, destinatario: contato.email, aviso: 'A cota diária de e-mails acabou; o pedido sai automaticamente amanhã.' });
  if (!r.ok) return json({ error: 'Não foi possível enviar o e-mail agora: ' + (r.error || 'falha desconhecida'), texto: textoFinal, linkLote: linkLote || null }, 502);

  return json({ ok: true, destinatario: contato.email });
}
