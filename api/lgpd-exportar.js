export const config = { runtime: 'edge' };
import { getUser } from './_auth.js';
import { checkRateLimit, getIP, rateLimitedResponse } from './_rate-limit.js';
import { cpfDoRegistro } from './_cpf.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

function sb(path) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  }).then(async (r) => {
    // Erro do banco não pode sair no arquivo como se fosse dado do titular: era assim até 23/12.
    if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}`);
    return r.json();
  });
}

export default async function handler(req) {
  if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });

  const ip = getIP(req);
  const rl = await checkRateLimit(`lgpd-exportar:${ip}`, 5, 60 * 60 * 1000);
  if (!rl.ok) return rateLimitedResponse(rl.resetAt);

  const user = await getUser(req);
  if (!user) return new Response(JSON.stringify({ error: 'Não autorizado' }), { status: 401 });

  const userId = user.id;

  let lidos;
  try {
    lidos = await Promise.all([
      sb(`perfis?id=eq.${userId}&select=nome,cpf,cpf_enc,telefone,role,created_at`),
      sb(`compras?user_id=eq.${userId}&select=tipo,referencia,valor,status,created_at`),
      sb(`chamados?user_id=eq.${userId}&select=titulo,status,criado_em`),
      sb(`alertas_email?user_id=eq.${userId}&select=descricao,filtros,ativo,criado_em`),
      sb(`filtros_salvos?user_id=eq.${userId}&select=nome,filtros,criado_em`),
      sb(`busca_historico?user_id=eq.${userId}&select=estado,cidade,tipo_imovel,criado_em&order=criado_em.desc&limit=100`),
    ]);
    if (!lidos[0]?.length) throw new Error('perfil não encontrado');
  } catch (e) {
    console.error('[lgpd-exportar]', e?.message);
    return new Response(JSON.stringify({ error: 'Não foi possível reunir os seus dados agora. Tente novamente.' }), {
      status: 502, headers: { 'Content-Type': 'application/json' },
    });
  }
  const [perfil, compras, chamados, alertas, filtrosSalvos, buscaHistorico] = lidos;

  // Decifra o CPF do titular para a exportação (é o próprio dono pedindo os
  // seus dados). Remove o campo cifrado do JSON entregue.
  const titular = { email: user.email || null, ...perfil[0] };
  if (titular.cpf_enc || titular.cpf) titular.cpf = await cpfDoRegistro(titular);
  delete titular.cpf_enc;

  const exportData = {
    exportado_em: new Date().toISOString(),
    titular,
    compras: compras || [],
    chamados_suporte: chamados || [],
    alertas_email: alertas || [],
    filtros_salvos: filtrosSalvos || [],
    historico_buscas: buscaHistorico || [],
  };

  return new Response(JSON.stringify(exportData, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="meus-dados-bidpro-${new Date().toISOString().slice(0,10)}.json"`,
    },
  });
}
