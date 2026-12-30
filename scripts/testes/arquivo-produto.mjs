// PDF pago só abre para quem tem direito (29/12): caminho no cadastro, link curto depois da conferência.
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL = 'http://sb'; process.env.VITE_SUPABASE_ANON_KEY = 'anon'; process.env.SUPABASE_SERVICE_KEY = 'svc'; process.env.CRON_SECRET = 'segredo-de-teste';
const m = await import('../../api/arquivo-produto.js');
assert.equal(m.caminhoDoProduto('storage:ebooks/a-1.pdf'), 'ebooks/a-1.pdf');
for (const x of ['storage:casos/x.pdf', 'storage:ebooks/../casos/x.pdf', 'storage:ebooks/a/b.pdf', 'https://x/y.pdf', '', null]) assert.equal(m.caminhoDoProduto(x), null, String(x));
assert.equal(m.caminhoRenovado('ebooks/17-ab.PDF', 'zz'), 'ebooks/r-zz.pdf');
assert.equal(m.caminhoRenovado('ebooks/r-zz.pdf', 'yy'), null);

const id = '11111111-1111-4111-8111-111111111111'; let direito, chamadas;
globalThis.fetch = async (u, o = {}) => {
  chamadas.push([String(u), o]); const r = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
  if (u.includes('/auth/v1/user')) return o.headers?.Authorization?.includes('jwt') || o.headers?.authorization?.includes('jwt') ? r({ id: 'u1' }) : r({}, 401);
  if (u.includes('obter_arquivo_ebook')) return r(direito ? 'storage:ebooks/a.pdf' : null);
  if (u.includes('aula_pode_assistir')) return r(direito);
  if (u.includes('/aulas_admin')) return r([{ materiais: [{ url: 'storage:materiais/g.pdf' }] }]);
  if (u.includes('/object/sign/')) return r({ signedURL: '/object/sign/x?token=t' });
  throw new Error(`inesperado ${u}`);
};
const pedir = async (qs, jwt = 'jwt') => { chamadas = []; const r = await m.default(new Request(`http://x/api/arquivo-produto?${qs}`, { headers: jwt ? { authorization: `Bearer ${jwt}` } : {} })); return [r.status, await r.json()]; };
const assinou = () => chamadas.some(([u]) => u.includes('/object/sign/'));
for (const tipo of ['ebook', 'aula']) {
  direito = true; let [s, b] = await pedir(`tipo=${tipo}&id=${id}`); assert.equal(s, 200, JSON.stringify(b)); assert.match(b.url, /token=t/);
  direito = false; [s] = await pedir(`tipo=${tipo}&id=${id}`); assert.equal(s, 403); assert.ok(!assinou());
}
direito = true;
assert.equal((await pedir(`tipo=ebook&id=${id}`, null))[0], 401); assert.ok(!assinou());
assert.equal((await pedir('acao=renovar'))[0], 401);
assert.equal((await pedir('tipo=ebook&id=1'))[0], 400);
await pedir(`tipo=ebook&id=${id}`); assert.match(JSON.stringify(chamadas.find(([u]) => u.includes('obter_arquivo_ebook'))[1].headers), /jwt/);

const { ebookLiberadoPorPlano: lib } = await import('../../src/utils/posseCurso.js');
assert.ok(lib({ preco: 49.9 }, 'top2') && !lib({ preco: 197, colecao: 'avulso' }, 'top2') && lib({ preco: 197, colecao: 'avulso' }, 'assessorado') && !lib({ preco: 49.9 }, 'explorador'));
assert.ok(!lib({ preco: 472.15, colecao: 'bonus' }, 'top2') && lib({ preco: 472.15, colecao: 'bonus' }, 'assessorado'));
console.log('arquivo-produto: ok');
