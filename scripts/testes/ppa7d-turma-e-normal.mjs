// Duas ofertas do PPA7D (29/12, dono): turma de 1.497 por 997 com bônus; normal a 1.497 sem livros nem bônus.
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL ||= 'http://localhost'; process.env.SUPABASE_URL ||= 'http://localhost'; process.env.SUPABASE_SERVICE_KEY ||= 'teste';
const { montarCatalogoWa } = await import('../../api/whatsapp-responder.js');
const og = await import('../../api/og-share.js');
const id = '76a935f1-6a1c-4d87-bc20-33b1699db330';
const curso = { id, titulo: 'Pronto', preco: 1497, ativo: true, concede_meses: 12, cartao_parcelas: 12, cartao_acrescimo_pct: 24.1108, ficha_ia: 'FICHA NORMAL' };
const turma = { codigo: 'TURMA-PPA7D', produto_id: id, preco: 997, ficha_ia: 'FICHA DA TURMA' };

// Fred: turma aberta → preço, parcela e link dela; sem turma (ou código sem ficha, como o da palestra) → oferta normal.
const t = montarCatalogoWa({ cursos: [curso], ofertas: [turma] });
assert.ok(t.includes('"Pronto": de R$ 1.497,00 por R$ 997,00') && t.includes('12x de R$ 103,12') && t.includes('BÔNUS DA OFERTA') && t.includes('oferta=TURMA-PPA7D') && t.includes('FICHA DA TURMA'), t);
for (const ofertas of [[], [{ ...turma, ficha_ia: null }], [{ ...turma, produto_id: 'outro' }]]) {
  const n = montarCatalogoWa({ cursos: [curso], ofertas });
  assert.ok(n.includes('"Pronto": R$ 1.497,00') && !n.includes('oferta=') && !n.includes('TURMA') && !n.includes('BÔNUS DA OFERTA'), n);
}

// Bônus avulsos (29/12): com a turma aberta, aparecem depois dela e só sob pedido; o livro diz que já vem na turma.
{
  const av = { id: 'av1', titulo: 'Posse', preco: 297, ativo: true, cartao_parcelas: 12, cartao_acrescimo_pct: 24.1108 }, livro = { id: 'lv1', titulo: 'Livro', preco: 49.9, ativo: true };
  const c = montarCatalogoWa({ cursos: [av, { ...curso, bonus_produtos: [{ tipo: 'curso', id: 'av1' }, { tipo: 'ebook', id: 'lv1' }] }], ebooks: [livro], ofertas: [turma] });
  assert.ok(c.indexOf('"Pronto"') < c.indexOf('AULA AVULSA "Posse": R$ 297,00') && /Posse.*NÃO ofereça por conta própria/.test(c) && /Livro.*já incluído na oferta/.test(c), c);
}

// Tempo das aulas só para quem pergunta (30/12, dono).
{
  const { semTempoDasAulas } = await import('../../api/_wa-fluxo.js');
  const de = (c) => [{ autor_tipo: 'ia', conteudo: 'Faz sentido?' }, { autor_tipo: 'cliente', conteudo: c }];
  const r = 'O treinamento tem 7 aulas online e gravadas, de uns 12 a 24 minutos cada, com uma tarefa prática por dia.';
  assert.equal(semTempoDasAulas(r, de('Quanto custa e o que vem junto?')), 'O treinamento tem 7 aulas online e gravadas, com uma tarefa prática por dia.');
  assert.equal(semTempoDasAulas(r, de('Quanto tempo dura cada aula?')), r);
  const p = 'De R$ 1.497 por R$ 997, ou 12x de R$ 103,12. Garantia de 15 dias. O lembrete sai 10 minutos antes.';
  assert.equal(semTempoDasAulas(p, de('Quanto custa?')), p);
}

// 30/12 (dono): link sem código nunca ganha a oferta da palestra.
const real = globalThis.fetch;
globalThis.fetch = async (u) => ({ ok: true, json: async () => (String(u).includes('produto_oferta_campanha') ? [turma] : []) });
const abrir = async (qs) => { let h = ''; await og.default({ url: `/api/og-share?tipo=curso&id=${id}&${qs}` }, { setHeader() {}, status() { return this; }, send(x) { h = x; } }); return h; };
const base = 'utm_source=equipe&utm_medium=atendimento&utm_campaign=operador&utm_content=';
assert.doesNotMatch(await abrir(`${base}curso`), /TURMA/);
assert.doesNotMatch(await abrir(`${base}curso_normal`), /TURMA/);
assert.doesNotMatch(await abrir('utm_medium=ia&utm_content=curso'), /TURMA/);
globalThis.fetch = real;

// Página: a versão normal não pode prometer livro nem bônus; a da turma soma certo.
const { conteudoVenda } = await import('../../src/utils/vitrineCurso.js');
const normal = conteudoVenda({ slug: 'ppa7d' }), daTurma = conteudoVenda({ slug: 'ppa7d' }, true);
assert.doesNotMatch(JSON.stringify({ ...normal, turma: null }), /livros|e-books|Workshop|48 horas|encontros|997|b[ôo]nus/i);
const num = (v) => Math.round(Number(v.replace(/[^\d,]/g, '').replace(',', '.')) * 100);
const [cheio, bonus, total] = daTurma.bonus.conta.map(([, v]) => num(v));
assert.equal(daTurma.bonus.itens.reduce((s, i) => s + num(i.v), 0), bonus);
assert.equal(cheio + bonus, total);
assert.match(daTurma.termoInclui, /O Lance Que Muda Tudo/);
assert.equal(conteudoVenda({ slug: 'outro' }, true), null);

// Nota: 997 leva livros; 1.497 não.
const { compor } = await import('../../api/_nf-regras.js');
const comp = { livro: 139.7, revista: 658.8, servico: 198.5, por_valor: { 1497: { revista: 658.8, servico: 838.2 } } };
assert.equal(compor(997, comp).produto, 798.5);
assert.deepEqual(compor(1497, comp).itens, [{ publicacao: 'revista', valor: 658.8 }]);

// Cartão: página, Fred e cobrança mostram o mesmo total (a página fazia conta própria, 6 centavos a menos).
assert.ok(t.includes('total R$ 1.237,44'), t);
const fonte = (await import('node:fs')).readFileSync(new URL('../../src/pages/ProdutoPublico.jsx', import.meta.url), 'utf8');
assert.match(fonte, /total: totalCartao \} = cartaoCursoParcelado\(totalComExtras/);
// Sem oferta (quem não participou), os workshops de bônus continuam sem ser oferecidos por conta própria, e a oferta diz até quando vale.
{
  const av = { id: 'av1', titulo: 'Posse', preco: 297, ativo: true };
  const cursos = [av, { ...curso, bonus_produtos: [{ tipo: 'curso', id: 'av1' }] }];
  assert.match(montarCatalogoWa({ cursos }), /AULA AVULSA "Posse".*NÃO ofereça por conta própria/); assert.doesNotMatch(montarCatalogoWa({ cursos }), /997|já vem incluído/);
  assert.match(montarCatalogoWa({ cursos, ofertas: [{ ...turma, fecha_em: '2027-01-08T03:00:00Z' }] }), /vale para ela até 07\/01, às 23:59/);
}
console.log('ppa7d-turma-e-normal: ok');
