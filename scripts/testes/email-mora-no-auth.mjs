/**
 * `perfis` não tem coluna `email` (o e-mail mora no Auth). Pedi-la dava 400: o aviso de assessoria concluída nunca saiu
 * e a exportação LGPD ia sem o titular. Aqui o banco falso recusa coluna inexistente, como o PostgREST.
 */
import assert from 'node:assert/strict';
Object.assign(process.env, { VITE_SUPABASE_URL: 'https://banco.teste', SUPABASE_URL: 'https://banco.teste', SUPABASE_SERVICE_KEY: 'k', VITE_SUPABASE_ANON_KEY: 'a', CRON_SECRET: 's', RESEND_API_KEY: 'r' });
const { colunasRest } = await import('../lib/rest-colunas.mjs');

// 1. O leitor de colunas da trava.
const cols = (t) => colunasRest(t).map((r) => `${r.tabela}.${r.coluna}`).join(' ');
assert.equal(cols('f(`perfis?id=eq.${x}&select=nome,email`)'), 'perfis.id perfis.nome perfis.email'); // schema-ok: exemplo do teste
assert.equal(cols('f(`${B}/rest/v1/casos?select=a:numero,cliente(nome,email),meta->>x&order=criado_em.desc&limit=1`)'), 'casos.numero casos.meta casos.criado_em'); // schema-ok: exemplo do teste
assert.equal(cols('f(`t?${filtro}&select=${campos}`)'), '');
assert.equal(cols('f(`t?select=x`) // schema-ok: tabela de terceiro'), '');

// 2. Banco falso com as colunas que existem.
const existe = {
  perfis: ['id', 'nome', 'cpf', 'cpf_enc', 'telefone', 'role', 'created_at', 'acesso_veiculos_ate'],
  compras: ['user_id', 'tipo', 'referencia', 'valor', 'status', 'created_at'],
  chamados: ['user_id', 'titulo', 'status', 'criado_em'],
  alertas_email: ['user_id', 'descricao', 'filtros', 'ativo', 'criado_em'],
  filtros_salvos: ['user_id', 'nome', 'filtros', 'criado_em'],
  busca_historico: ['user_id', 'estado', 'cidade', 'tipo_imovel', 'criado_em'],
};
let concluidas = []; let foraDoAr = ''; let emails = [];
const j = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (url, o = {}) => {
  const u = String(url);
  // Envio direto ou fila (`emails_fila`): nos dois o destinatário vai no corpo.
  if (o.method === 'POST' && /api\.resend\.com|emails_fila/.test(u)) { emails.push(String(o.body)); return j([{ id: 'e1' }], 201); }
  if (u.includes('/auth/v1/')) return j({ id: 'u1', email: 'cliente@exemplo.com' });
  if (u.includes('rpc/concluir_assessorias_entregues')) return j({ concluidas: concluidas.length, usuarios: concluidas, aguardando_conferencia: [] });
  if (u.includes('/rpc/')) return j(true);
  const tabela = u.match(/rest\/v1\/([a-z_]+)/)?.[1];
  if (tabela === foraDoAr) return j({ message: 'fora do ar' }, 503);
  if (existe[tabela]) {
    for (const r of colunasRest(`\`${u.split('/rest/v1/')[1]}\``)) if (!existe[tabela].includes(r.coluna)) return j({ message: `column ${r.coluna} does not exist` }, 400);
    return j(tabela === 'perfis' ? [{ nome: 'Fulano de Tal', role: 'explorador', acesso_veiculos_ate: null }] : []);
  }
  return j([]);
};

// 3. Exportação: titular com e-mail; tabela fora do ar vira erro, nunca arquivo incompleto.
const { default: exportar } = await import('../../api/lgpd-exportar.js');
const pedir = () => exportar(new Request('https://app.teste/api/lgpd-exportar', { headers: { authorization: 'Bearer t' } }));
let r = await pedir();
assert.equal(r.status, 200);
const dados = await r.json();
assert.equal(dados.titular.email, 'cliente@exemplo.com');
assert.equal(dados.titular.nome, 'Fulano de Tal');
foraDoAr = 'compras'; r = await pedir(); foraDoAr = '';
assert.equal(r.status, 502);

// 4. Assessoria concluída: o aviso vai para o e-mail do Auth.
const { GET } = await import('../../api/concluir-assessorias-cron.js');
concluidas = [{ user_id: '00000000-0000-4000-8000-000000000001', role: 'explorador' }];
r = await (await GET(new Request('https://app.teste/x', { headers: { 'x-cron-secret': 's', authorization: 'Bearer s' } }))).json();
assert.deepEqual(r.avisos, { enviados: 1, falhas: [] });
assert.ok(emails.some((c) => c.includes('cliente@exemplo.com')), 'o aviso saiu sem o e-mail do Auth');
console.log('e-mail mora no Auth: ok');
