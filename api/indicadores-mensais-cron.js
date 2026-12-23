/**
 * /api/indicadores-mensais-cron — FOTOGRAFIA MENSAL dos indicadores (23/12, arena da tela Início).
 *
 * Roda todo dia às 23h50 de Brasília (02h50 UTC). Até o mês fechar, cada rodada regrava a foto do mês corrente; na última
 * noite do mês (ou na primeira rodada seguinte, se aquela falhou) a competência FECHA e não muda mais. Diário, e não
 * mensal, de propósito: uma rodada única que falhasse no dia 31 perderia o mês para sempre — perfil preenchido e
 * cobertura do Índice não se reconstroem depois.
 *
 * No fechamento, os totais e o código de conferência (SHA-256) vão por e-mail ao dono: a prova fica também FORA do banco.
 * Só totais, nenhum dado pessoal.
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { createClient } from '@supabase/supabase-js';
import { isCronAuthorized } from './_auth.js';
import { enviarEmail } from './_email.js';

const supabase = createClient(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
const DONO = process.env.ADMIN_EMAIL || 'tarcisioaraujo@reimob.com.br';
const mesTxt = (c) => `${c.slice(5, 7)}/${c.slice(0, 4)}`;
const quando = (v) => new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
export const valorTxt = (l) => (!l.medido || l.valor == null ? 'não medido'
  : l.unidade === 'R$' ? `R$ ${Number(l.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : Number(l.valor).toLocaleString('pt-BR'));

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: 'unauthorized' });
  try {
    const { data: foto, error } = await supabase.rpc('indicadores_fotografar');
    if (error) throw new Error(`fotografia: ${error.message}`);

    // Fechamento que ainda não saiu por e-mail — inclui o de uma rodada anterior cujo envio falhou.
    const { data: abertos, error: eF } = await supabase.from('indicadores_fechamentos').select('*').is('email_em', null).order('competencia');
    if (eF) throw new Error(`fechamentos: ${eF.message}`);
    const enviados = [];
    for (const f of abertos || []) {
      const { data: linhas, error: eL } = await supabase.from('indicadores_mensais')
        .select('bloco,rotulo,valor,unidade,medido').eq('competencia', f.competencia).order('bloco').order('chave');
      if (eL || !linhas?.length) throw new Error(`totais de ${f.competencia}: ${eL?.message || 'vazio'}`);
      const p = [
        'Tarcísio,',
        `Segue a fotografia dos indicadores da BidPro Brasil de ${mesTxt(f.competencia)}, medida em ${quando(f.medido_em)}.`,
        linhas.map((l) => `${l.rotulo}: ${valorTxt(l)}`).join('\n'),
        `Código de conferência: ${f.codigo}`,
        'Guarde este e-mail: o código comprova que os números não foram alterados depois. A definição de cada um está em Admin → Início → Fotografias mensais.',
        'Atenciosamente,\nBidPro Brasil',
      ];
      const env = await enviarEmail({
        to: DONO, subject: `Indicadores de ${mesTxt(f.competencia)}: fotografia do mês`,
        html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;font-size:14px;color:#111;line-height:1.6">${p.map((x) => `<p style="white-space:pre-wrap">${x}</p>`).join('')}</div>`,
        text: p.join('\n\n'), meta: { tipo: 'indicadores_mensais' }, idempotencyKey: `indicadores-${f.competencia}`,
      });
      if (!env?.ok) { console.error('[indicadores] e-mail não saiu, tenta na próxima rodada:', f.competencia, env?.error || env); continue; }
      const { data: marcado, error: eM } = await supabase.from('indicadores_fechamentos')
        .update({ email_em: new Date().toISOString() }).eq('competencia', f.competencia).select('competencia');
      if (eM || !marcado?.length) console.error('[indicadores] envio não carimbado:', f.competencia, eM?.message || 'nenhuma linha');
      enviados.push(f.competencia);
    }
    const { error: eHb } = await supabase.rpc('registrar_heartbeat',
      { p_chave: 'indicadores_mensais', p_detalhe: `${foto.competencia} · ${foto.gravados} gravado(s) · ${foto.nao_medidos} não medido(s)` });
    if (eHb) console.error('[indicadores] carimbo não gravado:', eHb.message);
    return res.status(200).json({ ok: true, ...foto, enviados });
  } catch (e) {
    console.error('[indicadores]', e?.message || e);
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
