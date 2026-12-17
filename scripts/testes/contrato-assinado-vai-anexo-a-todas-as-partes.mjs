// Quando a ÚLTIMA parte assina, todas recebem o PDF assinado em anexo — inclusive quem não tinha e-mail no
// convite (só digitou ao assinar). Sem conseguir montar o PDF, o e-mail sai com link e não promete anexo.
// Dados fictícios: o repositório é público.
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
process.env.SUPABASE_URL = 'https://x.supabase.co'; delete process.env.VITE_SUPABASE_URL;
process.env.SUPABASE_SERVICE_KEY = 'svc'; process.env.RESEND_API_KEY = 're_teste'; delete process.env.APP_ORIGIN; delete process.env.CLAUDE_KEY;
let n = 0; const ok = (m) => { n++; console.log('  ✓', m); };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const d0 = await PDFDocument.create(); d0.addPage(); d0.addPage();
const PDF = await d0.save();
const tok = (i) => `abcdef0123456789${i}`.padEnd(40, '0');
const mk = (i, dados, convite = null) => ({ id: `id${i}`, token: tok(i), titulo: 'Acordo de Teste — nº 1 😀', conteudo: 'Cláusula 1ª → teste', status: 'assinado', arquivo_url: 'https://x.supabase.co/storage/v1/a.pdf?token=1', arquivo_nome: 'a.pdf', contrato_grupo_id: 'g1', assinante_nome: dados.nome || dados.razao_social, assinante_email: convite, dados_signatario: dados, assinatura: PNG, assinado_em: '2026-12-17T18:00:00Z', assinante_ip: '203.0.113.1', assinatura_hash: 'a'.repeat(64), requer_testemunha: false });
const linhas = [
  mk(1, { nome: 'Ana Teste', cpf: '12345678901', email: 'ana@exemplo.com' }),
  mk(2, { razao_social: 'Beto Ltda', cnpj: '11222333000181', representante: 'Beto Teste', cpf_representante: '12345678901', email: 'beto@exemplo.com' }, 'convite@exemplo.com'),
  mk(3, { nome: 'Dono', cpf: '12345678901', email: 'DONO@exemplo.com' }),
];
let cenario = {}; let enviados = [];
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
globalThis.fetch = async (u, o = {}) => {
  u = String(u);
  if (u.includes('/storage/v1/')) return cenario.storageFora ? new Response('x', { status: 500 }) : new Response(cenario.arquivo || PDF);
  if (u.includes('api.resend.com')) {
    const e = JSON.parse(o.body);
    if (cenario.repetido && e.attachments) return J({ message: 'This idempotency key has been used with a different payload' }, 409);
    enviados.push(e); return J({ id: 'r' });
  }
  if (u.includes('rpc/reservar_orcamento_email')) return J({ permitido: !(cenario.semCota && ++cenario.n % 2) });
  if (u.includes('rpc/garantir_codigo_validacao')) return J('ABCDEFGHJKLMNPQR');
  if (u.includes('auth/v1/admin/users')) return J({ email: 'dono@exemplo.com' });
  if (u.includes('contratos_link?token=eq') && (o.method || 'GET') === 'GET') return J([{ ...linhas[0], status: 'aguardando', criado_por: 'u1', verificacao_identidade: 'nenhuma', docs_extras_exigidos: [] }]);
  if (u.includes('contratos_link?contrato_grupo_id') && u.endsWith('select=status')) return J(cenario.parcial ? [{ status: 'assinado' }, { status: 'aguardando' }] : linhas);
  if (u.includes('contratos_link?contrato_grupo_id')) return J(linhas);
  if (u.includes('perfis?id')) return J([{ nome: 'Dono' }]);
  if (u.includes('contratos_link')) return new Response(null, { status: 204 });
  return J([]);
};
const { default: handler } = await import('../../api/assinar-contrato.js');
const { montarContratoAssinado, nomeArquivoAssinado } = await import('../../api/_contrato-pdf.js');
let vez = 0;
const assinar = async (c = {}) => {
  cenario = c; enviados = [];
  const r = await handler(new Request('https://bidprobrasil.com.br/api/assinar-contrato', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: tok(1), dados: { ...linhas[0].dados_signatario, vez: ++vez }, assinatura: PNG, tipo_pessoa: 'pf' }) }));
  assert.equal(r.status, 200, await r.clone().text());
  return enviados;
};
const txt = (e) => e.html.replace(/<[^>]+>/g, '');

let e = await assinar();
assert.deepEqual(e.flatMap((x) => x.to).sort(), ['ana@exemplo.com', 'beto@exemplo.com', 'convite@exemplo.com', 'dono@exemplo.com']); ok('todas as partes recebem, sem repetir quem criou');
assert.ok(e.every((x) => x.attachments?.length === 1 && x.attachments[0].filename === 'Acordo de Teste n 1 - Assinado.pdf')); ok('PDF assinado em anexo');
assert.equal((await PDFDocument.load(e[0].attachments[0].content)).getPageCount(), 3); ok('original + folha de assinaturas');
assert.ok(e.every((x) => /em anexo/.test(txt(x)) && x.html.includes('/logo.png'))); ok('texto cita o anexo e leva o timbre');
assert.ok(!linhas.some((l) => JSON.stringify(e.map((x) => x.html)).includes(l.token))); ok('com anexo, nenhum link pessoal no e-mail');

e = await assinar({ storageFora: true });
assert.ok(e.length === 3 && e.every((x) => !x.attachments && !/em anexo/.test(txt(x)))); ok('sem PDF: sai sem prometer anexo');
assert.ok(e.find((x) => x.to[0] === 'ana@exemplo.com').html.includes(tok(1))); ok('sem PDF: vai o link pessoal');

e = await assinar({ arquivo: new Uint8Array([0x50, 0x4b, 3, 4]) });
assert.ok(e.every((x) => x.attachments.length === 2)); ok('Word: folha de assinaturas + arquivo original');

e = await assinar({ repetido: true });
assert.equal(e.length, 0); ok('entrega repetida não manda um segundo e-mail');

e = await assinar({ semCota: true, n: 0 });
assert.ok(e.length === 3 && e.every((x) => !x.attachments && !/em anexo/.test(txt(x)))); ok('limite diário recusou o anexo: vai a versão com link');

e = await assinar({ parcial: true });
assert.ok(e.length === 1 && e[0].to[0] === 'dono@exemplo.com' && !e[0].attachments); ok('assinatura parcial avisa só quem criou');

const longo = await montarContratoAssinado({ partes: [{ ...linhas[0], conteudo: 'Parágrafo com acento e seta →. '.repeat(900) }], codigo: 'ABCDEFGHJKLMNPQR', origin: 'https://x' });
assert.ok((await PDFDocument.load(longo)).getPageCount() > 3); ok('contrato em texto longo quebra em páginas');
assert.equal(nomeArquivoAssinado('Ação & Cia/2026'), 'Acao Cia 2026 - Assinado.pdf'); ok('nome de arquivo seguro');
console.log(`\n${n} verificações OK`);
