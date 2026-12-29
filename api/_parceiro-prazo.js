/**
 * api/_parceiro-prazo.js — avisa o parceiro que tem valor a receber e ainda não regularizou a conta Asaas, e encerra a
 * parceria no fim do prazo (dono, 29/12). Quem decide prazo, aviso e encerramento é o banco (`parceiro_prazo_pendentes`,
 * regra `parceiro.prazo_regularizacao`); aqui só sai o e-mail. Roda dentro do saldo-abandono-cron, 1x/dia.
 */
import { enviarEmail } from './_email.js';

const FROM = process.env.EMAIL_FROM || 'BidPro Brasil <nao-responda@bidprobrasil.com.br>';
const brl = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dia = (d) => String(d).slice(0, 10).split('-').reverse().join('/');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function carta(assunto, paragrafos) {
  const p = [...paragrafos, 'Atenciosamente,\nBidPro Brasil'];
  return { subject: `${assunto} — BidPro Brasil`, text: p.join('\n\n'),
    html: p.map((x) => `<p style="font-family:Arial,sans-serif;font-size:14px;line-height:1.7;color:#0f172a">${esc(x).replace(/\n/g, '<br>')}</p>`).join('') };
}
const ola = (nome) => { const n = String(nome || '').trim().split(/\s+/)[0]; return n ? `Olá, ${n}!` : 'Olá!'; };

export function avisoPrazo({ nome, saldo, protegido, nivel, restam, prazo_ate }) {
  const ultimo = nivel >= 4;
  return carta(ultimo ? `Último aviso: regularize a parceria até ${dia(prazo_ate)}` : nivel > 1 ? `Lembrete: regularize a parceria até ${dia(prazo_ate)}` : 'Você tem comissão a receber: regularize a sua conta', [
    ola(nome),
    `Você tem ${brl(saldo)} em comissões. Para receber, a sua empresa precisa ter conta no Asaas com certificado digital e inscrição municipal, porque a nota fiscal da sua parte sai da sua empresa.`,
    'O que fazer:\n1. Abra a conta no Asaas no CNPJ da sua empresa.\n2. Envie o certificado digital (e-CNPJ A1) e a inscrição municipal nas configurações de nota fiscal do Asaas.\n3. No BidPro, abra o seu perfil, na aba de parceiros, complete a lista e confira a conta.',
    `O prazo vai até ${dia(prazo_ate)}${restam > 0 ? ` (${restam === 1 ? 'falta 1 dia' : `faltam ${restam} dias`})` : ''}. Sem a regularização, a parceria é encerrada e o seu cadastro volta a ser de usuário comum, conforme os itens 5 e 10 do termo de parceria.`,
    ...(protegido > 0 ? [`Os ${brl(protegido)} que você ganhou até 29/12/2026 não são cancelados por esse prazo. O repasse deles também depende da regularização.`] : []),
    'Se precisar de ajuda, responda pelo atendimento do BidPro.']);
}
export const avisoFim = ({ nome, cancelado }) => carta('Parceria encerrada', [ola(nome),
  'O prazo para regularizar a conta Asaas da sua empresa terminou, e a sua parceria foi encerrada. O seu cadastro continua ativo como usuário comum.',
  ...(cancelado > 0 ? [`Os valores pendentes de ${brl(cancelado)} deixaram de ser devidos, conforme o item 5 do termo de parceria.`] : []),
  'Se quiser voltar a ser parceiro, basta aceitar o termo de novo e completar a lista do seu perfil.']);

export async function rodarPrazoParceiro(supabase) {
  const { data, error } = await supabase.rpc('parceiro_prazo_pendentes');
  if (error) throw new Error(`parceiro_prazo_pendentes: ${error.message}`);
  const r = { avisos: 0, encerrados: 0, falhas: 0 };
  for (const p of data || []) {
    const { data: u, error: eU } = await supabase.auth.admin.getUserById(p.user_id);
    const email = u?.user?.email;
    if (eU || !email) { r.falhas++; console.error('[parceiro-prazo] sem e-mail', p.user_id, eU?.message || ''); continue; }
    if (p.encerrar) {
      const { data: f, error: eF } = await supabase.rpc('parceiro_prazo_encerrar', { p_user: p.user_id });
      if (eF || !f?.ok) { r.falhas++; console.error('[parceiro-prazo] não encerrei', p.user_id, eF?.message || f?.motivo); continue; }
      r.encerrados++;
      const envio = await enviarEmail({ from: FROM, to: email, ...avisoFim({ nome: p.nome, cancelado: Number(f.cancelado) }), meta: { tipo: 'parceiro_prazo_fim', userId: p.user_id } }).catch((e) => ({ error: e.message }));
      if (!envio?.ok && !envio?.enfileirado) console.error('[parceiro-prazo] fim sem e-mail', p.user_id, envio?.error);
      continue;
    }
    if (!(p.nivel > p.avisos)) continue;
    // Marca antes e desfaz se não saiu: repetir todo dia é pior que atrasar, e aviso que não chegou não conta para o prazo.
    const { data: m, error: eM } = await supabase.from('parceiro_prazo').update({ avisos: p.nivel, avisado_em: new Date().toISOString() }).eq('user_id', p.user_id).eq('avisos', p.avisos).select('user_id');
    if (eM || !m?.length) { r.falhas++; console.error('[parceiro-prazo] marca falhou', p.user_id, eM?.message || 'linha mudou'); continue; }
    const envio = await enviarEmail({ from: FROM, to: email, ...avisoPrazo(p), meta: { tipo: `parceiro_prazo_${p.nivel}`, userId: p.user_id } }).catch((e) => ({ error: e.message }));
    if (envio?.ok || envio?.enfileirado) { r.avisos++; continue; }
    r.falhas++;
    console.error('[parceiro-prazo] aviso não saiu', p.user_id, envio?.error || '');
    // 1º aviso que não saiu: o prazo ainda não começou.
    const { error: eD } = await supabase.from('parceiro_prazo').update({ avisos: p.avisos, avisado_em: null, ...(p.avisos === 0 ? { inicio_em: null } : {}) }).eq('user_id', p.user_id).select('user_id');
    if (eD) console.error('[parceiro-prazo] não desfiz a marca', p.user_id, eD.message);
  }
  return r;
}
