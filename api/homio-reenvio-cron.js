/**
 * Cron (a cada 10 min) da integração Homio — 11/11.
 *
 * 1. Marca como ATIVADA a conta cuja dona já definiu a senha e enfileira o aviso `conta_ativada`
 *    (a Homio para de mandar lembrete e segue para a sequência do lançamento).
 * 2. Reenvia à Homio os avisos que falharam (até 10 tentativas por lead).
 * 3. Reenvia o e-mail de ativação que falhou por erro (não o que foi para a fila por orçamento:
 *    esse sai sozinho na drenagem da fila, e reenviar aqui seria mandar duas vezes). Também NÃO
 *    reenvia o `suprimido` (endereço na lista de supressão): isso é recusa definitiva, não falha
 *    passageira. Até 23/12 entrava aqui e um único lead foi retentado a cada 10 min por 7 dias
 *    (~1.000 linhas `suprimido` no emails_log, inflando a contagem de bloqueados).
 *
 * 4. Sincroniza contatos da Homio que ainda não estão no BidPro (api/_homio-sync.js).
 *
 * Tudo que fica parado aparece no health-check (`homio_leads_resumo`). Autorizado por CRON_SECRET.
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import { isCronAuthorized } from './_auth.js';
import { sb, avisarHomio, enviarEmailAtivacao, APP_URL, SEGREDO } from './_homio-io.js';
import { veioDeForaDaHomio } from './_homio.js';
import { sincronizarHomio } from './_homio-sync.js';
import { sincronizarConversasHomio } from './_homio-conversas.js';
import { palestraForaHomio } from './_palestra-fora-homio.js';

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: 'Não autorizado' });
  const out = { ativados: 0, avisos_ok: 0, avisos_falha: 0, emails_ok: 0, emails_falha: 0, erros: [] };

  const m = await sb('rpc/homio_leads_marcar_ativados', { method: 'POST', body: '{}' });
  if (m.ok) out.ativados = (await m.json().catch(() => [])).length;
  else out.erros.push(`marcar_ativados HTTP ${m.status}`);

  // 13/12 (bug bounty): quem não veio da Homio (campanha `whatsapp`, utm_medium ia/ctwa/fila) sai na PRÓPRIA consulta.
  // Antes vinha na lista e levava um `continue` mudo: o aviso ficava pendente para sempre, e esses leads, por ordem de
  // chegada, iam ocupando o limit 50 até o reenvio dos leads da Homio mais novos parar de ser lido. A migração
  // 20261213q deixa de enfileirar o aviso deles e limpa o que já estava empilhado.
  const p = await sb('homio_leads?homio_aviso_pendente=neq.{}&homio_aviso_tentativas=lt.10&campanha=neq.whatsapp'
    + '&or=(utm->>utm_medium.is.null,utm->>utm_medium.not.in.(ia,ctwa,fila))'
    + '&select=*&order=recebido_em.asc&limit=50');
  if (p.ok) {
    for (const lead of await p.json().catch(() => [])) {
      if (veioDeForaDaHomio(lead.utm)) {
        // Não deveria chegar aqui (o filtro acima já tira). Se chegar, esvazia a fila dele em vez de pular calado.
        const l = await sb(`homio_leads?id=eq.${lead.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ homio_aviso_pendente: [], atualizado_em: new Date().toISOString() }) });
        if (!l.ok) out.erros.push(`aviso de lead fora da Homio ${lead.id}: limpar HTTP ${l.status}`);
        continue;
      }
      for (const evento of lead.homio_aviso_pendente || []) {
        const r = await avisarHomio(evento, lead);
        if (r.pulado) break; // sem HOMIO_WEBHOOK_URL: nada a reenviar, o health-check mostra a fila parada
        if (r.ok) out.avisos_ok++; else out.avisos_falha++;
      }
    }
  } else out.erros.push(`avisos pendentes HTTP ${p.status}`);

  const desde = new Date(Date.now() - 7 * 86400000).toISOString();
  const e = await sb(`homio_leads?situacao=eq.conta_criada&email_ativacao_em=is.null&email_ativacao_erro=not.is.null&email_ativacao_erro=not.like.enfileirado*&email_ativacao_erro=not.like.suprimido*&recebido_em=gte.${desde}&select=*&limit=20`);
  if (e.ok) {
    for (const lead of await e.json().catch(() => [])) {
      const r = await enviarEmailAtivacao(lead);
      if (r.ok) out.emails_ok++; else out.emails_falha++;
    }
  } else out.erros.push(`e-mails pendentes HTTP ${e.status}`);

  // 4. Sincronia Homio → BidPro (05/12): contato da Homio que nunca chegou aqui ganha conta, em lotes
  //    que respeitam o teto diário de e-mail. Ver api/_homio-sync.js.
  try {
    out.sincronia = await sincronizarHomio({ forcar: req.query?.sincronizar === '1' });
    if (out.sincronia?.falhas?.length) console.error('[homio-sync] falhas', out.sincronia.falhas.join(' | '));
  } catch (err) { out.erros.push(`sincronia: ${String(err?.message || err).slice(0, 200)}`); }

  // 4c. Acervo das conversas da Homio (19/12, #582): incremental, no máx. 15 conversas / 30 s por rodada.
  try {
    out.conversas = await sincronizarConversasHomio();
    if (out.conversas?.erros?.length) console.error('[homio-conversas]', out.conversas.erros.join(' | '));
  } catch (err) { out.erros.push(`conversas: ${String(err?.message || err).slice(0, 200)}`); }

  // 4b. Inscrito na palestra FORA da Homio (13/12): contato criado na Homio (funil do Romualdo) + confirmação e
  //     lembrete do dia por e-mail, com o grupo onde o link da sala sai. Ver api/_palestra-fora-homio.js.
  try {
    out.palestra_fora_homio = await palestraForaHomio();
    if (out.palestra_fora_homio?.erros?.length) console.error('[palestra-fora-homio]', out.palestra_fora_homio.erros.join(' | '));
  } catch (err) { out.erros.push(`palestra fora da Homio: ${String(err?.message || err).slice(0, 200)}`); }

  // 5. Fila de inscrição (12/12): o que o chat prometeu e não concluiu, ou o que a equipe enfileirou por SQL.
  //    Mesma porta da Homio; após 5 tentativas vira 'erro' (aparece no health-check pela fila parada).
  try {
    const f = await sb('inscricao_fila?status=eq.pendente&tentativas=lt.5&select=*&order=id.asc&limit=5');
    if (!f.ok) throw new Error(`leitura HTTP ${f.status}`);
    out.fila = { feitos: 0, falhas: 0 };
    for (const it of await f.json()) {
      let campos;
      try {
        const r = await fetch(`${APP_URL}/api/homio-lead?campanha=${encodeURIComponent(it.campanha)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-homio-secret': SEGREDO() },
          body: JSON.stringify({ nome: it.nome || '', email: it.email, telefone: it.telefone || undefined, utm: it.utm || { utm_source: it.origem || 'fila', utm_medium: 'fila', utm_campaign: it.campanha } }), // #671: a origem do pedido (ctwa/ia) prevalece
          signal: AbortSignal.timeout(25000),
        });
        const j = await r.json().catch(() => ({}));
        campos = r.ok
          ? { status: 'feito', feito_em: new Date().toISOString(), resultado: j.situacao || 'ok' }
          : { tentativas: it.tentativas + 1, resultado: `HTTP ${r.status} ${j.error || ''}`.slice(0, 200), ...(it.tentativas + 1 >= 5 ? { status: 'erro' } : {}) };
      } catch (err) {
        campos = { tentativas: it.tentativas + 1, resultado: String(err?.message || err).slice(0, 200), ...(it.tentativas + 1 >= 5 ? { status: 'erro' } : {}) };
      }
      if (campos.status === 'feito') out.fila.feitos++; else out.fila.falhas++;
      const u = await sb(`inscricao_fila?id=eq.${it.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(campos) });
      if (!u.ok) out.erros.push(`fila ${it.id}: gravar HTTP ${u.status}`);
    }
  } catch (err) { out.erros.push(`fila de inscrição: ${String(err?.message || err).slice(0, 200)}`); }

  if (out.erros.length) console.error('[homio-reenvio-cron]', out.erros.join(' | '));
  return res.status(out.erros.length ? 500 : 200).json(out);
}
