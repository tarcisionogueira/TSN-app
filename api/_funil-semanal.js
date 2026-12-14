/**
 * RELATÓRIO SEMANAL CRUZADO (#583, 14/12): gasto → lead → conta ativada → venda, por campanha e por público.
 * Sai às segundas (terça de reserva), pendurado no meta-insights-cron (sem cron novo: o teto de 100 está cheio), DEPOIS de gravar o gasto
 * de domingo. Os números vêm de UMA leitura no servidor (`funil_semanal()`), nunca de tabelas cortadas separadamente.
 */
import { enviarEmail } from './_email.js';

const DONO = (process.env.ADMIN_EMAIL || 'tarcisioaraujo@reimob.com.br').trim().toLowerCase();
const CHAVE = 'funil_semanal';

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const n = (v) => Number(v || 0).toLocaleString('pt-BR');
const dm = (iso) => { const [, m, d] = String(iso).split('-'); return `${d}/${m}`; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const custo = (gasto, qtd) => (Number(qtd) > 0 && Number(gasto) > 0 ? brl(Number(gasto) / Number(qtd)) : '—');
const pct = (a, b) => (Number(b) > 0 ? `${Math.round((100 * Number(a)) / Number(b))}%` : '—');
const variacao = (atual, anterior) => {
  const a = Number(atual || 0), b = Number(anterior || 0);
  if (!b) return a ? ' (semana anterior: 0)' : '';
  const d = Math.round(((a - b) / b) * 100);
  return ` (${d >= 0 ? '+' : ''}${d}% sobre a semana anterior)`;
};

/** Monta o e-mail (puro, testável). `dados` e `anterior` = retorno de funil_semanal(). */
export function montarEmailFunil(dados, anterior = null) {
  const t = dados?.totais || {};
  const ta = anterior?.totais || {};
  const periodo = `${dm(dados.inicio)} a ${dm(dados.fim)}`;
  const contatos = Number(t.leads || 0) + Number(t.conversas_wa || 0);
  const resumo = [
    `Gasto em anúncios: ${brl(t.gasto)}${variacao(t.gasto, ta.gasto)}`,
    `Leads pela Homio: ${n(t.leads)}${variacao(t.leads, ta.leads)} · conversas no WhatsApp vindas de anúncio: ${n(t.conversas_wa)}`,
    `Custo por contato (lead + conversa): ${custo(t.gasto, contatos)}`,
    `Contas ativadas (definiram a senha): ${n(t.ativacoes)} · ${pct(t.ativacoes, t.leads)} dos leads da semana`,
    `Vendas: ${n(t.vendas)} · receita ${brl(t.receita)} · custo por venda ${custo(t.gasto, t.vendas)}`,
  ];

  const camps = (dados.campanhas || []).filter((c) => Number(c.gasto) || Number(c.leads) || Number(c.ativacoes) || Number(c.vendas) || Number(c.conversas_wa));
  const crit = (dados.criativos || []).filter((c) => Number(c.leads) || Number(c.ativacoes) || Number(c.vendas));

  const th = 'style="text-align:left;padding:6px 8px;border-bottom:2px solid #ccc;font-size:12px;color:#555"';
  const td = 'style="padding:6px 8px;border-bottom:1px solid #eee;font-size:13px;vertical-align:top"';
  const tdn = 'style="padding:6px 8px;border-bottom:1px solid #eee;font-size:13px;text-align:right;white-space:nowrap"';
  const tabelaCamp = camps.length ? `<table style="border-collapse:collapse;width:100%;margin:8px 0 20px">
<tr><th ${th}>Campanha</th><th ${th}>Gasto</th><th ${th}>Leads</th><th ${th}>Conversas WA</th><th ${th}>Custo/contato</th><th ${th}>Ativadas</th><th ${th}>Vendas</th></tr>
${camps.map((c) => `<tr><td ${td}>${esc(c.camp)}</td><td ${tdn}>${brl(c.gasto)}</td><td ${tdn}>${n(c.leads)}</td><td ${tdn}>${n(c.conversas_wa)}</td><td ${tdn}>${custo(c.gasto, Number(c.leads) + Number(c.conversas_wa))}</td><td ${tdn}>${n(c.ativacoes)}</td><td ${tdn}>${n(c.vendas)}${Number(c.receita) ? `<br><span style="color:#666">${brl(c.receita)}</span>` : ''}</td></tr>`).join('\n')}
</table>` : '<p>Nenhuma campanha com gasto ou lead na semana.</p>';
  const tabelaCrit = crit.length ? `<table style="border-collapse:collapse;width:100%;margin:8px 0 20px">
<tr><th ${th}>Público / anúncio (utm_content)</th><th ${th}>Leads</th><th ${th}>Ativadas</th><th ${th}>Vendas</th></tr>
${crit.map((c) => `<tr><td ${td}>${esc(c.criativo)}</td><td ${tdn}>${n(c.leads)}</td><td ${tdn}>${n(c.ativacoes)}</td><td ${tdn}>${n(c.vendas)}</td></tr>`).join('\n')}
</table>` : '';

  const notas = [
    'Como ler: tudo é o que aconteceu NA semana (segunda a domingo). Ativação e venda contam para a campanha do lead que a originou, mesmo que o lead seja de semana anterior.',
    'O gasto é por campanha (o Meta não manda por público nesta leitura); a tabela de públicos mostra só lead, ativação e venda.',
  ];

  const p = (s) => `<p style="margin:0 0 10px">${esc(s)}</p>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#222;max-width:760px">
${p('Olá, Tarcísio,')}
${p(`Este é o funil da semana de ${periodo}, do anúncio até a venda.`)}
<ul style="margin:0 0 16px;padding-left:20px">${resumo.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
<p style="margin:16px 0 4px"><strong>Por campanha</strong></p>
${tabelaCamp}
${tabelaCrit ? `<p style="margin:16px 0 4px"><strong>Por público</strong></p>\n${tabelaCrit}` : ''}
${notas.map((s) => `<p style="margin:0 0 8px;color:#666;font-size:12px">${esc(s)}</p>`).join('\n')}
<p style="margin:16px 0 0">BidPro Brasil</p></div>`;

  const text = [
    'Olá, Tarcísio,',
    `Este é o funil da semana de ${periodo}, do anúncio até a venda.`,
    resumo.map((r) => `- ${r}`).join('\n'),
    'POR CAMPANHA\n' + (camps.length ? camps.map((c) => `- ${c.camp}: ${brl(c.gasto)} · ${n(c.leads)} leads · ${n(c.conversas_wa)} conversas WA · ${n(c.ativacoes)} ativadas · ${n(c.vendas)} vendas${Number(c.receita) ? ` (${brl(c.receita)})` : ''}`).join('\n') : 'Nenhuma campanha com gasto ou lead na semana.'),
    ...(crit.length ? ['POR PÚBLICO\n' + crit.map((c) => `- ${c.criativo}: ${n(c.leads)} leads · ${n(c.ativacoes)} ativadas · ${n(c.vendas)} vendas`).join('\n')] : []),
    ...notas,
    'BidPro Brasil',
  ].join('\n\n');

  return { subject: `Funil da semana ${periodo}: ${brl(t.gasto)} → ${n(contatos)} contatos → ${n(t.ativacoes)} ativadas → ${n(t.vendas)} vendas`, html, text };
}

/** Segunda ou terça em Brasília? A terça é a reserva: se a ingestão do Meta falhar na segunda, o cron sai antes de
 *  chegar aqui, e o carimbo de "já saiu nesta semana" impede a segunda cópia quando a segunda deu certo. */
export function ehSegundaBrasilia(agora = Date.now()) {
  const d = new Date(agora - 3 * 3600e3).getUTCDay();
  return d === 1 || d === 2;
}

/**
 * Envia o relatório se for segunda (ou `forcar`) e ainda não saiu nesta semana. Nunca lança: o cron que o hospeda
 * (ingestão do Meta) não pode falhar por causa do e-mail — devolve o motivo.
 */
export async function enviarFunilSemanal(supabase, { forcar = false, agora = Date.now() } = {}) {
  try {
    if (!forcar && !ehSegundaBrasilia(agora)) return { enviado: false, motivo: 'nao_e_segunda' };
    const { data: dados, error } = await supabase.rpc('funil_semanal', {});
    if (error || !dados?.inicio) return { enviado: false, motivo: `funil ilegível: ${error?.message || 'vazio'}` };
    // "Já saiu" pela SEMANA gravada no carimbo, não por distância em dias (terça de uma semana e segunda da seguinte
    // ficam a 6 dias e se confundiriam).
    const { data: hb, error: eHb } = await supabase.from('sistema_heartbeat').select('detalhe').eq('chave', CHAVE).maybeSingle();
    if (eHb) return { enviado: false, motivo: `heartbeat ilegível: ${eHb.message}` };   // sem saber se já saiu, não manda (evita duplicar)
    if (!forcar && hb?.detalhe === `semana ${dados.inicio}`) return { enviado: false, motivo: 'ja_enviado_na_semana' };
    const ini = new Date(`${dados.inicio}T12:00:00Z`);
    const antIni = new Date(ini.getTime() - 7 * 86400e3).toISOString().slice(0, 10);
    const { data: anterior, error: eAnt } = await supabase.rpc('funil_semanal', { p_inicio: antIni });
    if (eAnt) console.warn('[funil-semanal] semana anterior ilegível (segue sem comparação):', eAnt.message);

    const { subject, html, text } = montarEmailFunil(dados, eAnt ? null : anterior);
    const r = await enviarEmail({ from: 'BidPro Brasil <noreply@bidprobrasil.com.br>', to: [DONO], subject, html, text,
      meta: { tipo: 'relatorio_interno' }, idempotencyKey: `funil-semanal-${dados.inicio}` });
    // Represado pelo orçamento do dia = sai amanhã pela fila: carimba, senão terça já não é segunda e ninguém reenvia.
    if (!r?.ok && !r?.enfileirado) return { enviado: false, motivo: `e-mail não saiu: ${r?.error || 'sem detalhe'}` };
    const { error: eReg } = await supabase.rpc('registrar_heartbeat', { p_chave: CHAVE, p_detalhe: `semana ${dados.inicio}` });
    if (eReg) console.error('[funil-semanal] enviado, mas o carimbo não gravou (pode repetir amanhã):', eReg.message);
    return { enviado: true, semana: dados.inicio };
  } catch (e) {
    console.error('[funil-semanal]', e?.message || e);
    return { enviado: false, motivo: String(e?.message || e).slice(0, 200) };
  }
}
