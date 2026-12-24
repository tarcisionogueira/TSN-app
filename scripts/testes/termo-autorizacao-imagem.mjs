// A escolha de imagem do termo de assessoria entra no texto assinado; sem escolha explícita = NÃO AUTORIZO.
// Dados fictícios: o repositório é público.
import assert from 'node:assert/strict';
process.env.SUPABASE_URL = 'https://x.supabase.co'; delete process.env.VITE_SUPABASE_URL;
process.env.SUPABASE_SERVICE_KEY = 'svc'; delete process.env.CLAUDE_KEY;
const { termoAssessoria } = await import('../../api/_termo-assessoria.js');
const { temEscolhaImagem } = await import('../../src/lib/autorizacaoImagem.js');
const { default: handler } = await import('../../api/assinar-contrato.js');
const precos = { parcelado: 6000, vista: 5000, pct: 10, minimo: 7000, faixas: null };
const termo = termoAssessoria(precos);
for (const t of [termo, termoAssessoria(precos, { taxaInicial: 'isento' })]) {
  assert.ok(temEscolhaImagem(t) && t.includes('CLÁUSULA NONA — DO FORO\n9.1.') && t.split('CLÁUSULA OITAVA').length === 2);
}
let conteudo = termo; let gravado; let vez = 0;
globalThis.fetch = async (u, o = {}) => {
  if (String(u).includes('contratos_link?token=eq')) {
    if (o.method === 'PATCH') { gravado = JSON.parse(o.body); return new Response(null, { status: 204 }); }
    return new Response(JSON.stringify([{ id: 'c1', titulo: 'T', conteudo, status: 'aguardando_assinatura', verificacao_identidade: 'nenhuma', docs_extras_exigidos: [] }]));
  }
  return new Response('[]');
};
const assinar = async (extra) => {
  gravado = null;
  const r = await handler(new Request('https://x/api/assinar-contrato', { method: 'POST', body: JSON.stringify({ token: 'abcdef0123456789', assinatura: 'data:image/png;base64,AA', dados: { nome: 'Ana Teste', vez: ++vez }, ...extra }) }));
  assert.equal(r.status, 200, await r.text());
  return gravado;
};
let g = await assinar({ autoriza_imagem: true });
assert.ok(g.conteudo.includes('( X ) AUTORIZO     (   ) NÃO') && g.dados_signatario.autoriza_imagem === true);
for (const extra of [{ autoriza_imagem: false }, {}, { autoriza_imagem: 'true' }]) {
  g = await assinar(extra);
  assert.ok(g.conteudo.includes('( X ) NÃO AUTORIZO') && g.dados_signatario.autoriza_imagem === false);
}
conteudo = 'Contrato antigo, sem a cláusula.';
g = await assinar({ autoriza_imagem: true });
assert.ok(!('conteudo' in g) && !('autoriza_imagem' in g.dados_signatario));
console.log('OK: autorização de imagem (sim, não, sem escolha, contrato antigo)');
