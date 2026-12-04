/**
 * /api/chamado-documentos   (admin/analista)
 *
 * Painel do CHAMADO DE DOCUMENTOS DO LEILOEIRO no Atendimento (04/11, pedido do dono). O chamado
 * nasce em api/_chamado-documentos.js quando o pedido automático não consegue sair; aqui a equipe
 * resolve sem sair do chamado:
 *
 *  GET  ?chamado_id=…              → lote, o que falta, pedidos já feitos, contato resolvido agora
 *  POST { acao:'enviar',  chamado_id } → manda o pedido por e-mail ao leiloeiro (depois de cadastrar
 *                                        o contato em /api/leiloeiro-contato), com o reply-to que faz
 *                                        a resposta entrar sozinha no lote
 *  POST { acao:'whatsapp', chamado_id, mensagem } → a equipe abriu o pedido no WhatsApp do leiloeiro (o envio
 *                                        é no aparelho dela, wa.me com o texto pronto — sem API paga): fica
 *                                        registrado no chamado o quê e para quem foi pedido (05/11)
 *  POST { acao:'regerar', chamado_id } → depois de a equipe anexar o documento (/api/upload-anexo):
 *                                        as análises documentais paradas em "faltam documentos"
 *                                        voltam para a fila do regenerar-relatorios-cron
 *
 * Encerrar o chamado quando o documento chega é do banco (gatilho `zz_anexo_chamado_documentos`).
 */
export const config = { runtime: 'edge' };

import { getAuthUser, unauthorized } from './_auth.js';
import { checkRateLimit, rateLimitedResponse } from './_rate-limit.js';
import { pedidoRepetido, respostaRepetido } from './_pedido-unico.js';
import { pedirDocumentosAoLeiloeiro } from './_pedido-leiloeiro-auto.js';
import { registrarNoChamado, TIPO_CHAMADO_DOCUMENTOS } from './_chamado-documentos.js';
import { contatoNaJunta } from './_contato-junta.js';
import { contatoCorretorComprei } from './_contato-lote.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const APP_ORIGIN   = process.env.APP_ORIGIN || 'https://bidprobrasil.com.br';
const ROLES = ['admin', 'analista'];

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': APP_ORIGIN } });
}
function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}
// Leitura que precisa dar certo: falha vira erro com o motivo, nunca lista vazia (forma #2).
async function ler(path) {
  const r = await sb(path);
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}`);
  return r.json();
}

const SEL_IMOVEL = 'id,titulo,cidade,estado,fonte,leiloeiro,url_lote,numero_processo,tem_matricula_doc,tem_edital_doc,ativo';

function faltandoDo(imovel) {
  return [!imovel.tem_matricula_doc ? 'matricula' : null, !imovel.tem_edital_doc ? 'edital' : null].filter(Boolean);
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: { 'Access-Control-Allow-Origin': APP_ORIGIN, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, x-pedido-id', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' } });
  }
  if (!['GET', 'POST'].includes(req.method)) return json({ error: 'Method not allowed' }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: 'Configuração ausente' }, 500);
  if (req.method === 'POST' && await pedidoRepetido(req, 'chamado-documentos')) return respostaRepetido();

  const user = await getAuthUser(req);
  if (!user) return unauthorized();
  const rPerfil = await sb(`perfis?id=eq.${user.id}&select=role,nome`);
  if (!rPerfil.ok) return json({ error: 'Não foi possível verificar seu acesso agora. Tente novamente.' }, 500);
  const [perfil] = await rPerfil.json();
  if (!ROLES.includes(perfil?.role)) return json({ error: 'Apenas admin/analista' }, 403);

  let body = {};
  if (req.method === 'POST') { try { body = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); } }
  const chamadoId = String(req.method === 'GET' ? new URL(req.url).searchParams.get('chamado_id') || '' : body?.chamado_id || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(chamadoId)) return json({ error: 'chamado_id inválido' }, 400);

  try {
    const [chamado] = await ler(`chamados?id=eq.${chamadoId}&select=id,tipo,status,imovel_id,precisa_dono,precisa_dono_motivo,precisa_dono_detalhe,resolucao&limit=1`);
    if (!chamado || chamado.tipo !== TIPO_CHAMADO_DOCUMENTOS || !chamado.imovel_id) return json({ error: 'Este chamado não é de documentos do leiloeiro' }, 404);
    const [imovel] = await ler(`imoveis_leilao?id=eq.${chamado.imovel_id}&select=${SEL_IMOVEL}&limit=1`);
    if (!imovel) return json({ error: 'Lote não encontrado' }, 404);

    if (req.method === 'GET') {
      const argsContato = JSON.stringify({ p_fonte: imovel.fonte || '', p_leiloeiro: imovel.leiloeiro || null });
      const [pedidos, anexos, rContato, rTel, junta, avisos] = await Promise.all([
        ler(`documental_pedidos_leiloeiro?imovel_id=eq.${chamado.imovel_id}&select=id,status,destinatario_email,itens_pedidos,automatico,criado_em,respondido_em,anexos_recebidos&order=criado_em.desc&limit=20`),
        ler(`imovel_anexos?imovel_id=eq.${chamado.imovel_id}&tipo=in.(matricula,edital,regras_venda,regras,laudo)&select=tipo,nome,criado_em&order=criado_em.desc&limit=30`),
        sb('rpc/contato_leiloeiro_resolver', { method: 'POST', body: argsContato }),
        sb('rpc/telefone_leiloeiro_resolver', { method: 'POST', body: argsContato }),
        // Reserva: e-mail/telefone que a Junta Comercial publica para o dono do site do lote (05/11).
        contatoNaJunta(imovel.url_lote),
        ler(`lote_aviso_manual?imovel_id=eq.${chamado.imovel_id}&select=texto,ate,criado_em&limit=1`),
      ]);
      // Contato ilegível ≠ "sem contato": a tela mostra o erro em vez de mandar cadastrar de novo.
      let contato = rContato.ok ? ((await rContato.json().catch(() => []))[0] || null) : undefined;
      // Comprei (PGFN): quem recebe o pedido é o corretor credenciado do anúncio, não o e-mail do órgão (04/12).
      if (imovel.fonte === 'COMPREI') {
        const cc = await contatoCorretorComprei({ linkLote: imovel.url_lote });
        contato = cc.contato ? { email: cc.contato.email, escopo: `corretor credenciado: ${cc.contato.nome}` } : cc.semCorretor ? null : undefined;
      }
      const telefone = rTel.ok ? ((await rTel.json().catch(() => []))[0] || null) : undefined;
      return json({
        ok: true,
        imovel: { id: imovel.id, titulo: imovel.titulo, cidade: imovel.cidade, estado: imovel.estado, fonte: imovel.fonte, leiloeiro: imovel.leiloeiro, url_lote: imovel.url_lote, numero_processo: imovel.numero_processo, ativo: imovel.ativo },
        faltando: faltandoDo(imovel),
        pedidos, anexos,
        contato: contato === undefined ? { erro: imovel.fonte === 'COMPREI' ? 'anúncio do Comprei ilegível' : `HTTP ${rContato.status}` } : contato ? { email: contato.email || null, escopo: contato.escopo || null } : null,
        telefone: telefone === undefined ? { erro: `HTTP ${rTel.status}` } : telefone ? { numero: telefone.telefone, whatsapp: !!telefone.whatsapp } : null,
        junta: junta.ok ? junta.contatos : { erro: junta.erro },
        chamado: { precisa_dono: !!chamado.precisa_dono, precisa_dono_motivo: chamado.precisa_dono_motivo, precisa_dono_detalhe: chamado.precisa_dono_detalhe, resolucao: chamado.resolucao },
        aviso_manual: avisos[0] || null,
      });
    }

    const acao = String(body?.acao || '');
    const autor = { autorTipo: 'atendente', autorNome: perfil.nome || user.email?.split('@')[0] || 'Equipe', autorId: user.id };

    if (acao === 'enviar') {
      const rl = await checkRateLimit(`chamado-documentos:enviar:${chamadoId}`, 3, 86_400_000);
      if (!rl.ok) return rateLimitedResponse(rl.resetAt);
      const faltando = faltandoDo(imovel);
      if (!faltando.length) return json({ error: 'Matrícula e edital já estão no lote — não há o que pedir.' }, 400);
      const p = await pedirDocumentosAoLeiloeiro({ imovelId: chamado.imovel_id, userId: user.id, faltando, forcar: true });
      if (p.pedidoId) {
        const rv = await sb(`documental_pedidos_leiloeiro?id=eq.${p.pedidoId}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ chamado_id: chamadoId }) });
        if (!rv.ok) console.error('[chamado-documentos] vincular pedido HTTP', rv.status);
      }
      const texto = p.reaproveitado
        ? `ℹ️ Já saiu um pedido para ${p.destinatario || 'o leiloeiro'} em ${new Date(p.em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}, ainda sem resposta: não reenviei para não duplicar. Se precisar insistir, use o WhatsApp.`
        : p.orgaoPublico
        ? `🏛️ O contato é de órgão público (${p.destinatario || 'gov.br'}): venda direta, sem leiloeiro, e o órgão não responde pedido de documento. Busque a matrícula no cartório/ONR.`
        : {
        enviado: `✉️ Pedido enviado ao leiloeiro (${p.destinatario}). A resposta com anexo entra sozinha no lote e encerra este chamado.`,
        represado: `✉️ Pedido aceito e na fila de envio para ${p.destinatario}. A resposta com anexo entra sozinha no lote.`,
        sem_contato: '⚠️ Ainda não há e-mail para este leiloeiro. Cadastre o contato e tente de novo.',
        falha: `⚠️ O e-mail para ${p.destinatario || 'o leiloeiro'} não saiu: ${p.erro || 'falha no envio'}. Confira o endereço.`,
        nada_a_pedir: 'ℹ️ Nada a pedir: o leilão já passou ou o lote é da Caixa.',
      }[p.status] || `⚠️ Não consegui pedir agora (${p.status}${p.erro ? `: ${p.erro}` : ''}).`;
      if (p.reaproveitado) return json({ ok: true, status: 'ja_pedido', destinatario: p.destinatario || null, mensagem: texto });
      await registrarNoChamado(chamadoId, texto, autor);
      const ok = p.status === 'enviado' || p.status === 'represado';
      return json({ ok, status: p.status, destinatario: p.destinatario || null, mensagem: texto }, ok ? 200 : 422);
    }

    if (acao === 'whatsapp') {
      const rl = await checkRateLimit(`chamado-documentos:whatsapp:${chamadoId}`, 10, 86_400_000);
      if (!rl.ok) return rateLimitedResponse(rl.resetAt);
      const rTel = await sb('rpc/telefone_leiloeiro_resolver', { method: 'POST', body: JSON.stringify({ p_fonte: imovel.fonte || '', p_leiloeiro: imovel.leiloeiro || null }) });
      if (!rTel.ok) return json({ error: `Não consegui ler o telefone do leiloeiro (HTTP ${rTel.status}).` }, 502);
      const tel = (await rTel.json().catch(() => []))[0];
      if (!tel?.telefone) return json({ error: 'Este leiloeiro não tem telefone cadastrado.' }, 400);
      const mensagem = String(body?.mensagem || '').trim().slice(0, 1500);
      const texto = `💬 Pedido aberto no WhatsApp do leiloeiro (+${tel.telefone}) por ${autor.autorNome}. O que ele mandar, anexe aqui: o lote recebe o documento e as análises são geradas de novo.${mensagem ? `\n\nMensagem:\n${mensagem}` : ''}`;
      await registrarNoChamado(chamadoId, texto, autor);
      return json({ ok: true, mensagem: '💬 Registrado no chamado. Quando o leiloeiro mandar, anexe o arquivo aqui.' });
    }

    if (acao === 'regerar') {
      const rr = await sb(`analises_documental?imovel_id=eq.${chamado.imovel_id}&result->>precisaDocumentos=eq.true`, {
        method: 'PATCH', headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ regen_motivo: 'matricula_nao_lida', regen_tentativas: 0, updated_at: new Date().toISOString() }),
      });
      if (!rr.ok) return json({ error: `Não consegui marcar as análises para gerar de novo (HTTP ${rr.status}).` }, 502);
      const n = (await rr.json().catch(() => [])).length;
      await registrarNoChamado(chamadoId, n
        ? `🔄 ${n} análise(s) documental(is) deste lote voltaram para a fila e são geradas de novo com o documento anexado.`
        : 'ℹ️ Nenhuma análise documental deste lote estava esperando documento.', autor);
      return json({ ok: true, analises: n });
    }

    // 04/12 (arena dos chamados): decisões do dono sobre o sinal `precisa_dono`.
    const patchChamado = async (campos) => {
      const r = await sb(`chamados?id=eq.${chamadoId}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ ...campos, atualizado_em: new Date().toISOString() }) });
      if (!r.ok || !(await r.json().catch(() => [])).length) throw new Error(`chamado não atualizou (HTTP ${r.status})`);
    };
    if (acao === 'dispensar') {
      // O motivo fica gravado: a reavaliação diária não religa o sinal pelo MESMO motivo.
      await patchChamado({ precisa_dono: false });
      await registrarNoChamado(chamadoId, `👍 ${autor.autorNome} viu o aviso (${chamado.precisa_dono_motivo || 'sinal'}) e tirou o sinal.`, autor);
      return json({ ok: true, mensagem: 'Sinal retirado.', chamado: { precisa_dono: false } });
    }
    if (acao === 'fechar') {
      const motivo = String(body?.motivo || '').trim().slice(0, 500);
      if (!motivo) return json({ error: 'Informe o motivo.' }, 400);
      await patchChamado({ status: 'finalizado', resolucao: 'fechado_pela_equipe', precisa_dono: false });
      await registrarNoChamado(chamadoId, `🗂️ Fechado por ${autor.autorNome}: ${motivo}`, autor);
      return json({ ok: true, mensagem: 'Chamado fechado.', chamado: { status: 'finalizado', precisa_dono: false } });
    }
    if (acao === 'suspensao') {
      // Texto PADRÃO nosso — nunca o texto livre do e-mail do leiloeiro. O lote (ativo/data) não muda aqui.
      const m = String(body?.nova_data || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
      const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      const texto = `Leilão suspenso/adiado segundo o leiloeiro, confirmado pela equipe BidPro em ${hoje}.${m ? ` Nova data prevista: ${m[0]}.` : ' Nova data ainda não divulgada.'}`;
      const ra = await sb('lote_aviso_manual?on_conflict=imovel_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({ imovel_id: chamado.imovel_id, texto, ate: m ? `${m[3]}-${m[2]}-${m[1]}` : null, criado_por: user.id, criado_em: new Date().toISOString() }) });
      if (!ra.ok || !(await ra.json().catch(() => [])).length) return json({ error: `Não consegui gravar o aviso no lote (HTTP ${ra.status}).` }, 502);
      await patchChamado({ resolucao: 'cancelamento_confirmado', precisa_dono: false });
      await registrarNoChamado(chamadoId, `⏸️ ${autor.autorNome} confirmou: ${texto} O aviso aparece na página do lote. O chamado segue aberto até os documentos chegarem ou o lote sair do ar.`, autor);
      return json({ ok: true, mensagem: 'Aviso gravado no lote.', chamado: { precisa_dono: false, resolucao: 'cancelamento_confirmado' } });
    }

    return json({ error: 'acao inválida (use enviar, whatsapp, regerar, dispensar, fechar ou suspensao)' }, 400);
  } catch (e) {
    console.error('[chamado-documentos] falhou:', String(e?.message || e).slice(0, 160));
    return json({ error: 'Não consegui ler o chamado agora: ' + String(e?.message || e).slice(0, 120) }, 502);
  }
}
