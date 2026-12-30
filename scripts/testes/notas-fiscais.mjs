// Notas de venda (22/12): divisão exata do valor pago, uma nota por parte e NUNCA nota em dobro. Banco, Asaas e Base falsos.
import assert from 'node:assert/strict';
Object.assign(process.env, { VITE_SUPABASE_URL: 'http://banco.teste', SUPABASE_URL: 'http://banco.teste', SUPABASE_SERVICE_KEY: 'teste', ASAAS_API_KEY: 'teste', BASE_API_KEY: 'teste', VERCEL_ENV: 'test', ASAAS_ENV: 'sandbox' });

const CURSO = '76a935f1-6a1c-4d87-bc20-33b1699db330', U = '11111111-1111-4111-8111-111111111111', V = '22222222-2222-4222-8222-222222222222';
const cfg = { ativo: true, ambiente: 'sandbox', inicio: '2020-01-01',
  servico: { municipalServiceCode: '1.01', municipalServiceName: 'Treinamento', taxes: { iss: 2, retainIss: false } },
  publicacoes: { livro: { nome: 'Livro', base_produto_id: 1 }, revista: { nome: 'Revista', base_produto_id: 2 } },
  composicoes: { [`curso:${CURSO}`]: { servico: 198.5, livro: 139.7, revista: 658.8, descricao: 'Curso' }, 'plano:top2': { fiscal: { municipalServiceId: '105' }, servico: 35, revista: 54.9 }, 'plano:top2_anual': { servico: 240.2, revista: 658.8 }, 'plano:assessorado': { servico: 5201.5, livro: 139.7, revista: 658.8, por_valor: { 5000: { servico: 4201.5, livro: 139.7, revista: 658.8 } } }, 'ebook:*': { livro: 1 } } };
const hoje = new Date().toISOString();
const perfil = (id, extra) => ({ id, nome: 'Cliente Teste', cpf: '52998224725', cpf_enc: null, endereco_cep: '01310000', endereco_logradouro: 'Rua A', endereco_numero: '1', endereco_complemento: null, endereco_bairro: 'Centro', endereco_cidade: 'São Paulo', endereco_uf: 'SP', ...extra });
const db = {
  // Tudo aqui é ambiente de teste: só emite para conta de teste (22/12).
  app_config: [{ key: 'nf_emissao', value: JSON.stringify({ ...cfg, ativo: false }) }, { key: 'contas_teste', value: JSON.stringify([{ id: U }, { id: V }]) }],
  compras_produtos: [
    { id: 'c1', user_id: U, produto_tipo: 'curso', produto_id: CURSO, valor: 997, itens_extras: [], status: 'ativo', gateway: 'asaas', pago_em: hoje },
    { id: 'c2', user_id: V, produto_tipo: 'ebook', produto_id: 'x', valor: 39.9, itens_extras: null, status: 'ativo', gateway: 'mercadopago', pago_em: hoje },
    { id: 'c3', user_id: U, produto_tipo: 'curso', produto_id: 'sem-divisao', valor: 100, itens_extras: null, status: 'ativo', gateway: 'asaas', pago_em: hoje },
    { id: 'c4', user_id: U, produto_tipo: 'curso', produto_id: CURSO, valor: 997, itens_extras: null, status: 'ativo', gateway: 'manual', pago_em: hoje }],
  mp_pagamentos: [{ mp_payment_id: 'm1', user_id: U, plano_key: 'top2', valor: 89.9, status: 'approved', criado_em: hoje }],
  perfis: [perfil(U), perfil(V, { endereco_cep: null, endereco_logradouro: null })],
  notas_fiscais: [], sistema_heartbeat: [],
};
const ext = { avisos: [], invoices: [], pedidos: [], clientesAsaas: [], clientesBase: [], posts: { invoices: 0, pedidos: 0, nfe: 0 }, cairDepoisDaNota: false, cairDepoisDoPedido: false };
const J = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
let seq = 0;

function banco(u, o) {
  const tab = db[u.pathname.split('/').pop()]; assert.ok(tab, `tabela inesperada ${u.pathname}`);
  const testa = (l) => [...u.searchParams].every(([k, v]) => {
    if (['select', 'order', 'limit', 'on_conflict', 'columns'].includes(k)) return true;
    const [, op, arg] = v.match(/^(not\.is|eq|in|gte|gt|lt)\.(.*)$/s) || assert.fail(`filtro não previsto ${k}=${v}`);
    const x = l[k];
    if (op === 'eq') return String(x) === arg;
    if (op === 'in') return arg.slice(1, -1).split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(x));
    if (op === 'not.is') return x != null;
    const [a, b] = /^\d+(\.\d+)?$/.test(arg) ? [Number(x), Number(arg)] : [new Date(x), new Date(arg)];
    return op === 'gte' ? a >= b : op === 'gt' ? a > b : a < b;
  });
  if (o.method === 'POST' && u.pathname.endsWith('sistema_heartbeat')) { tab.push(...[].concat(JSON.parse(o.body))); return J(null, 201); }
  if (o.method === 'POST') {
    const novas = [].concat(JSON.parse(o.body)).filter((n) => !tab.some((l) => l.origem === n.origem && l.origem_id === n.origem_id && l.tipo === n.tipo))
      .map((n) => ({ id: `nota-${++seq}`, tentativas: 0, externo_id: null, created_at: hoje, updated_at: hoje, ...n }));
    tab.push(...novas); return J(novas, 201);
  }
  const achadas = tab.filter(testa);
  if (o.method === 'PATCH') achadas.forEach((l) => Object.assign(l, JSON.parse(o.body)));
  const unico = String(new Headers(o.headers).get('accept')).includes('pgrst.object');
  return J(unico ? achadas[0] ?? null : achadas);
}
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(String(url?.url || url)); o = { method: 'GET', ...o };
  if (u.hostname === 'banco.teste') return u.pathname.startsWith('/auth/') ? J({ id: U, email: 'teste@example.com' }) : banco(u, o);
  const b = o.body ? JSON.parse(o.body) : null, p = u.pathname;
  if (u.hostname === 'api-sandbox.asaas.com') {
    if (p === '/v3/fiscalInfo') return J({ simplesNacional: true, municipalInscription: '123', username: 'SEGREDO', certificateSent: true });
    if (p.startsWith('/v3/fiscalInfo/')) return J({ data: [{ id: '7', description: 'Treinamento', issTax: 2 }], totalCount: 1 });
    if (p === '/v3/customers') { if (o.method === 'POST') ext.clientesAsaas.push({ id: 'cus_1', ...b }); return J(o.method === 'POST' ? ext.clientesAsaas.at(-1) : { data: ext.clientesAsaas }); }
    if (p.startsWith('/v3/customers/')) return J({ id: 'cus_1' });
    if (p === '/v3/invoices' && o.method === 'GET') return J({ data: ext.invoices.filter((i) => i.externalReference === u.searchParams.get('externalReference')) });
    if (p === '/v3/invoices') { ext.posts.invoices++; const n = { id: `inv_${ext.posts.invoices}`, status: 'SCHEDULED', ...b }; ext.invoices.push(n); if (ext.cairDepoisDaNota) { ext.cairDepoisDaNota = false; throw new Error('conexão caiu'); } return J(n); }
    return J(ext.invoices.find((i) => p.endsWith(i.id)));
  }
  assert.equal(u.hostname, 'api-sandbox.baseerp.com.br');
  if (p === '/api/v2/webhooks') { if (o.method === 'POST') { assert.ok(b.email, 'o Base recusa aviso sem email (22/12)'); ext.avisos.push(b); } return J({ data: ext.avisos }); }
  if (p === '/api/v2/customers') { if (o.method === 'POST') ext.clientesBase.push({ id: 9, ...b }); return J(o.method === 'POST' ? ext.clientesBase.at(-1) : { content: ext.clientesBase }); }
  if (p.startsWith('/api/v2/customers/')) return J({ id: 9 });
  if (p === '/api/v2/salesOrders') {
    const chave = new Headers(o.headers).get('Idempotency-Key'); let ped = ext.pedidos.find((x) => x.chave === chave);
    if (!ped) { ext.posts.pedidos++; ped = { id: 100 + ext.posts.pedidos, chave, ...b }; ext.pedidos.push(ped); }
    if (ext.cairDepoisDoPedido) { ext.cairDepoisDoPedido = false; throw new Error('conexão caiu'); }
    return J(ped);
  }
  const ped = ext.pedidos.find((x) => String(x.id) === p.split('/')[4]);
  if (p.endsWith('/invoice')) { ext.posts.nfe++; Object.assign(ped, { invoiceId: 7, invoiceNumber: 55, invoiceStatus: 'PROCESSANDO' }); }
  return J(ped);
};

const { compor, faltaParaLigar, servicoDe } = await import('../../api/_nf-regras.js');
const { processarNotas, registrarVendaAsaas } = await import('../../api/_notas-fiscais.js');
const { camposDoEvento, linkDoBase } = await import('../../api/base-webhook.js');
const comp = cfg.composicoes[`curso:${CURSO}`];

// 1. divisão
assert.deepEqual(compor(997, comp), { servico: 198.5, produto: 798.5, itens: [{ publicacao: 'livro', valor: 139.7 }, { publicacao: 'revista', valor: 658.8 }] });
assert.deepEqual(compor(5000, cfg.composicoes['plano:assessorado']), { servico: 4201.5, produto: 798.5, itens: [{ publicacao: 'livro', valor: 139.7 }, { publicacao: 'revista', valor: 658.8 }] });
assert.deepEqual(compor(6000, cfg.composicoes['plano:assessorado']), { servico: 5201.5, produto: 798.5, itens: [{ publicacao: 'livro', valor: 139.7 }, { publicacao: 'revista', valor: 658.8 }] });
assert.deepEqual(compor(89.9, cfg.composicoes['plano:top2']), { servico: 35, produto: 54.9, itens: [{ publicacao: 'revista', valor: 54.9 }] });
assert.equal(compor(39.9, { livro: 1 }).produto, 39.9);
for (let c = 1; c < 120000; c += 37) { const d = compor(c / 100, comp); assert.equal(Math.round(d.servico * 100) + Math.round(d.produto * 100), c, `soma em ${c}`); }
assert.equal(compor(100, null), null);
// 29/12 (dono): com piso, o desconto sai do serviço (mínimo R$ 10), depois da revista e por último dos livros.
{
  const p = { ...comp, piso_servico: 10 }, partes = (v) => { const d = compor(v, p), q = (k) => d.itens.find((i) => i.publicacao === k)?.valor || 0; return [d.servico, q('revista'), q('livro')]; };
  assert.deepEqual(partes(997), [198.5, 658.8, 139.7]);
  assert.deepEqual(partes(897), [98.5, 658.8, 139.7]);
  assert.deepEqual(partes(808.5), [10, 658.8, 139.7]);
  assert.deepEqual(partes(497), [10, 347.3, 139.7]);
  assert.deepEqual(partes(100), [10, 0, 90]);
  assert.deepEqual(partes(8), [8, 0, 0]);
  // Mensalidade 80/20: revista cheia, livros inclusos com desconto.
  assert.deepEqual(compor(89.9, { revista: 54.9, livro: 17.02, servico: 17.98 }), { servico: 17.98, produto: 71.92, itens: [{ publicacao: 'livro', valor: 17.02 }, { publicacao: 'revista', valor: 54.9 }] });
  assert.deepEqual(compor(899, { revista: 658.8, livro: 60.4, servico: 179.8 }).produto, 719.2);
  for (let c = 1; c < 160000; c += 37) { const d = compor(c / 100, p); assert.equal(Math.round(d.servico * 100) + Math.round(d.produto * 100), c); }
}
assert.deepEqual(faltaParaLigar(cfg), []);
assert.ok(faltaParaLigar({ ...cfg, servico: {} }).length >= 3);
// código por produto: vence o padrão, e um produto sem código segura a emissão
const porProduto = { ...cfg, composicoes: { ...cfg.composicoes, 'plano:top2': { ...cfg.composicoes['plano:top2'], fiscal: { municipalServiceId: '105' } } } };
assert.equal(servicoDe(porProduto, 'plano:top2').municipalServiceId, '105');
assert.equal(servicoDe(porProduto, 'plano:top2_anual').municipalServiceId, cfg.servico.municipalServiceId);
assert.ok(faltaParaLigar({ ...porProduto, servico: { ...cfg.servico, municipalServiceId: null, municipalServiceCode: null } }).includes('código do serviço'));

// 2. desligado não toca em nada
assert.deepEqual(await processarNotas(), { ativo: false }); assert.equal(db.notas_fiscais.length, 0);

// 2b. conferência: lê as contas, cadastra o aviso uma vez, não emite e não guarda credencial
const ligarConferir = () => { db.app_config[0].value = JSON.stringify({ ...cfg, ativo: false, conferir: true }); };
ligarConferir(); await processarNotas(); ligarConferir(); await processarNotas();
assert.equal(JSON.parse(db.app_config[0].value).conferir, false); assert.equal(ext.avisos.length, 1); assert.ok(ext.avisos[0].authToken.length === 64);
const conf = db.sistema_heartbeat.at(-1).detalhe; assert.ok(conf.includes('"base_acesso":"ok"') && !conf.includes('SEGREDO') && !conf.includes(ext.avisos[0].authToken));
assert.equal(db.notas_fiscais.length + ext.posts.invoices + ext.posts.nfe, 0);

// 3. ligado, com a conexão caindo DEPOIS de o Asaas criar a nota e DEPOIS de o Base criar o pedido
db.app_config[0].value = JSON.stringify(cfg); ext.cairDepoisDaNota = true; ext.cairDepoisDoPedido = true;
const r1 = await processarNotas(); assert.equal(r1.erro, undefined, r1.erro);
const nota = (id, tipo) => db.notas_fiscais.find((n) => n.origem_id === id && n.tipo === tipo);
assert.equal(db.notas_fiscais.length, 6, 'curso 2 + mensalidade 2 + livro 1 + sem divisão 1; cortesia nenhuma');
assert.equal(nota('c2', 'produto').status, 'aguardando_dados');
assert.equal(nota('c3', 'servico').status, 'erro'); assert.equal(nota('c3', 'servico').tentativas, -1);
await processarNotas(); await processarNotas();
assert.deepEqual(ext.posts, { invoices: 2, pedidos: 2, nfe: 2 }, 'nenhuma nota em dobro');
assert.deepEqual(ext.invoices.map((i) => i.value).sort(), [198.5, 35]);
assert.equal(ext.invoices.find((i) => i.value === 35).municipalServiceId, '105', 'código do próprio produto');
assert.notEqual(ext.invoices.find((i) => i.value === 198.5).municipalServiceId, '105');
assert.ok(ext.invoices.every((i) => !i.payment && i.customer), 'nota avulsa, sem vínculo com a cobrança cheia');
assert.ok(ext.pedidos.every((x) => !x.orderPayments));

// 4. autorização pela consulta; endereço preenchido destrava a que esperava
ext.invoices.forEach((i) => { i.status = 'AUTHORIZED'; i.number = '1'; i.pdfUrl = 'https://www.asaas.com/x'; });
ext.pedidos.forEach((x) => { x.invoiceStatus = 'ENVIADA'; });
Object.assign(db.perfis[1], perfil(V)); db.notas_fiscais.forEach((n) => { if (n.status === 'aguardando_dados') n.updated_at = hoje; });
await processarNotas();
assert.equal(nota('c1', 'servico').status, 'emitida'); assert.equal(nota('c1', 'produto').status, 'emitida'); assert.equal(nota('c2', 'produto').status, 'processando');

// 5. devolução: nota emitida pede decisão, não some
db.compras_produtos[0].status = 'estornado'; await processarNotas();
assert.equal(nota('c1', 'servico').status, 'cancelar'); assert.equal(nota('m1', 'servico').status, 'emitida');

// 5b. anual pago pelo Asaas usa a divisão anual
await registrarVendaAsaas({ id: 'inst:9', user_id: U, plano: 'top2', valor: 899 });
assert.equal(nota('inst:9', 'produto').valor, 658.8); assert.equal(nota('inst:9', 'servico').valor, 240.2);

// 6. aviso do Base
assert.equal(linkDoBase('https://api.baseerp.com.br/link/1'), 'https://api.baseerp.com.br/link/1');
assert.equal(linkDoBase('https://baseerp.com.br.golpe.com/x'), null); assert.equal(linkDoBase('javascript:alert(1)'), null);
assert.equal(camposDoEvento('INVOICE_NFE_ERROR', { errorDetail: 'x' }).status, 'erro'); assert.equal(camposDoEvento('PRODUCTS_STOCK_INPUT', {}), null);
console.log('ok: notas-fiscais');
process.exit(0);
{ // A nota diz o acesso que a venda deu (29/12)
  const { descricaoDoServico } = await import('../../api/_notas-fiscais.js');
  const padrao = 'Treinamento X, em aulas gravadas, com 1 ano de acesso ao sistema BidPro';
  assert.equal(descricaoDoServico(padrao, '2027-05-17T00:00:00+00:00'), 'Treinamento X, em aulas gravadas, com acesso ao sistema BidPro até 17/05/2027');
  assert.equal(descricaoDoServico(padrao, null), padrao);
}
