/**
 * scripts/testes/acompanhamento-cliente-separado.mjs — 23/12, dono: depois do arremate o cliente é informado em e-mail
 * SEPARADO; nunca em cópia com o escritório. Roda a rotina inteira com banco e provedor de e-mail falsos: nada sai.
 */
process.env.SUPABASE_URL = process.env.VITE_SUPABASE_URL = 'http://banco.teste';
process.env.SUPABASE_SERVICE_KEY = 'teste'; process.env.CRON_SECRET = 'segredo'; process.env.RESEND_API_KEY = 'teste';
let falhas = 0;
const ok = (c, o) => { if (c) console.log(`  ✓ ${o}`); else { falhas++; console.log(`  ✗ ${o}`); } };
const CLIENTE = 'cliente@exemplo.com', ESCRITORIO = 'doutor@escritorio.adv.br';
let recesso = null, agora = '&atualizar_agora=1', docs = [], parcelamento = null;
let copiar = true, enviados = [], caixa = [], leituras = [];
const J = (b, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts = {}) => {
  const u = decodeURIComponent(String(url)), m = opts.method || 'GET';
  if (u.includes('api.resend.com')) { enviados.push(JSON.parse(opts.body)); return J({ id: `env-${enviados.length}` }); }
  if (u.includes('/auth/v1/admin/users/')) return J({ id: 'u1', email: CLIENTE });
  if (m === 'POST' && u.includes('/email_caixa')) { caixa.push(JSON.parse(opts.body)); return J([], 201); }
  if (m === 'POST' && u.includes('webhook_eventos_processados')) return J([], 201);
  if (u.includes('rpc/reservar_orcamento_email')) return J({ permitido: true });
  if (u.includes('rpc/emails_suprimidos')) return J([]);
  if (m === 'POST' && u.includes('/rpc/')) return J(true);
  if (m !== 'GET') return J([]);
  if (u.includes('perfis?role=eq.admin')) return J([{ id: 'adm', nome: 'Admin' }]);
  if (u.includes('equipe_email')) return J([{ endereco: 'dono@bidprobrasil.com.br' }]);
  if (u.includes('/casos?')) return J([{ id: 'c1', cliente_id: 'u1', advogado_id: null, imovel_id: null, imovel_endereco: 'Rua A, 10', acompanhamento_para: [ESCRITORIO], acompanhamento_cc: [], acompanhamento_liberado_em: '2026-01-01', acompanhamento_intervalo_dias: 7, copiar_cliente: copiar }]);
  if (u.includes('juridico_recesso_ate')) return J(recesso ? [{ value: recesso }] : []);
  if (u.includes('/caso_documentos?')) return J(docs);
  if (u.includes('/arrematados?')) return J(parcelamento ? [{ id: 'a1', valor_arrematacao: 1000, data_arrematacao: '2026-09-16', parcelamento }] : []);
  if (u.includes('/perfis?')) return J([{ nome: 'Maria Souza' }]);
  if (u.includes('/email_caixa?')) { leituras.push(u); return J([]); }
  return J([]);
};
const { GET } = await import('../../api/casos-acompanhamento-cron.js');
const rodar = async (q = '') => { enviados = []; caixa = []; leituras = [];
  const r = await GET(new Request(`http://x/api/casos-acompanhamento-cron?x=1${agora}${q}`, { headers: { 'x-cron-secret': 'segredo', authorization: 'Bearer segredo' } })); return r.json(); };
const lista = (v) => [].concat(v || []).map((e) => String(e).toLowerCase());

let r = await rodar();
const doEsc = enviados.find((e) => lista(e.to).includes(ESCRITORIO)), doCli = enviados.find((e) => lista(e.to).includes(CLIENTE));
ok(r.ok && r.falhas === 0 && enviados.length === 2, `dois e-mails, nenhuma falha (${enviados.length}, ${r.falhas})`);
ok(doEsc && !JSON.stringify(doEsc).includes(CLIENTE), 'o do escritório não traz o endereço do cliente em lugar nenhum');
ok(doCli && !/escritorio|doutor@/.test(JSON.stringify(doCli)) && !doCli.cc, 'o do cliente não traz o endereço do escritório');
ok(/andamento do processo/.test(doCli?.text || '') && r.avisos_cliente === 1, 'o cliente lê o que foi pedido');
ok(caixa.length === 2 && caixa.every((l) => l.caso_id === 'c1') && caixa[0].resposta_token !== caixa[1].resposta_token, 'os dois ficam na pasta do caso, cada resposta com o seu fio');
ok(leituras.length && leituras.every((u) => u.includes(`de_email=neq.${CLIENTE}`)), 'resposta do cliente não conta como conversa do escritório');
copiar = false; r = await rodar();
ok(enviados.length === 1 && lista(enviados[0].to).includes(ESCRITORIO), 'desligado no caso: só o escritório recebe');
copiar = true; r = await rodar('&seco=1');
ok(enviados.length === 0 && r.previa[0].avisa_cliente === CLIENTE && !lista(r.previa[0].cc).includes(CLIENTE), 'prévia mostra o aviso e não envia');

// Recesso do escritório: relógio fixo, sem o atalho atualizar_agora. Parcela 4 vence em 14/01/2027 (pagar até 13/01).
const DataReal = Date;
const relogio = (iso) => { const t = DataReal.parse(iso); globalThis.Date = class extends DataReal { constructor(...a) { super(...(a.length ? a : [t])); } static now() { return t; } }; };
agora = ''; recesso = '2027-01-10'; docs = [{ tipo: 'carta_arrematacao', titulo: 'Carta' }];
relogio('2027-01-04T12:20:00Z'); r = await rodar();
ok(enviados.length === 0 && r.recesso_ate === '2027-01-10', 'segunda 04/01, no recesso: nada sai');
relogio('2027-01-11T12:20:00Z'); docs = []; r = await rodar();
ok(enviados.length === 2 && r.atualizacoes === 1, 'segunda 11/01: o pedido sai, com o aviso ao cliente');
parcelamento = { forma: 'parcelado', pagas: [0, 1, 2, 3], parcelas: 16, entrada_pct: 25, entrada_venc: '2026-09-16', primeira_venc: '2026-10-16' };
relogio('2027-01-08T12:20:00Z'); r = await rodar();
ok(r.parcelas === 1 && r.atualizacoes === 0, 'sexta 08/01, no recesso: a guia da parcela sai mesmo assim');
globalThis.Date = DataReal;
if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nTudo certo.');
