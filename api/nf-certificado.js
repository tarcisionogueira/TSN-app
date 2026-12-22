/**
 * /api/nf-certificado — certificado digital A1 usado nas notas (22/12). Só admin.
 * GET → situação (titular e validade, nunca o conteúdo) · POST { arquivo: base64, senha } → confere, cifra e guarda.
 */
import { getUser, getUserRoleById } from './_auth.js';
import { supabase } from './_webhook-core.js';
import { abrirPfx, cifrar } from './_certificado-nf.js';
import { lerConfigNF } from './_notas-fiscais.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autenticado' });
  if (await getUserRoleById(user.id) !== 'admin') return res.status(403).json({ error: 'Acesso restrito ao administrador' });

  if (req.method === 'GET') {
    const { data, error } = await supabase.from('nf_certificado').select('titular,documento,valido_ate,updated_at').eq('id', 1).maybeSingle();
    if (error) return res.status(500).json({ error: 'Não consegui ler a situação do certificado.' });
    return res.status(200).json({ certificado: data });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const { arquivo, senha } = req.body || {};
  if (typeof arquivo !== 'string' || typeof senha !== 'string' || !arquivo || arquivo.length > 80000) return res.status(400).json({ error: 'Envie o arquivo .pfx ou .p12 e a senha.' });
  let c;
  try { c = abrirPfx(Buffer.from(arquivo, 'base64'), senha); } catch (e) { return res.status(400).json({ error: e.message }); }
  if (new Date(c.valido_ate) < new Date()) return res.status(400).json({ error: 'Este certificado está vencido.' });
  try {
    const cfg = await lerConfigNF();
    const cnpj = cfg?.webiss?.cnpj;
    if (!cnpj || c.documento !== cnpj) return res.status(400).json({ error: 'Este certificado não é do CNPJ que emite as notas.' });
    const linha = { id: 1, conteudo: cifrar(JSON.stringify({ key: c.key, cert: c.cert })), titular: c.titular, documento: c.documento, valido_ate: c.valido_ate, enviado_por: user.id, updated_at: new Date().toISOString() };
    const { data, error } = await supabase.from('nf_certificado').upsert(linha, { onConflict: 'id' }).select('titular,documento,valido_ate,updated_at').single();
    if (error) throw new Error(error.message);
    // Confere o acesso à prefeitura na próxima rodada, sem emitir nota.
    const { data: ok, error: e2 } = await supabase.from('app_config').update({ value: JSON.stringify({ ...cfg, conferir: true }) }).eq('key', 'nf_emissao').select('key');
    if (e2 || !ok?.length) console.error('[nf-certificado] conferência não agendada:', e2?.message);
    return res.status(200).json({ certificado: data });
  } catch (e) {
    console.error('[nf-certificado]', e.message);
    return res.status(500).json({ error: 'Não consegui guardar o certificado. Tente de novo.' });
  }
}
