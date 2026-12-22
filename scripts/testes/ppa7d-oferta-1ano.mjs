// Oferta do PPA7D de 22/12: parcela no catálogo da IA, termo com 15 dias e meses do curso que sobrevivem ao fim da mensalidade.
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL ||= 'http://localhost'; process.env.SUPABASE_URL ||= 'http://localhost'; process.env.SUPABASE_SERVICE_KEY ||= 'teste';
const { mesesDeCompraVigentes: vig } = await import('../../api/_webhook-core.js');
const { montarCatalogoWa } = await import('../../api/whatsapp-responder.js');
const { termoDoProduto } = await import('../../src/utils/termos.js');
const agora = Date.parse('2026-12-22T12:00:00Z'), fut = '2027-12-22T12:00:00Z', pas = '2026-12-01T12:00:00Z';
for (const c of ['mensal', 'cortesia']) assert.ok(vig({ role: 'top2', plano_ciclo: c, plano_vencimento: fut }, agora), c);
assert.ok(!vig({ role: 'top2', plano_ciclo: 'mensal', plano_vencimento: null }, agora), 'mensal comum segue a regra de sempre');
assert.ok(!vig({ role: 'top2', plano_ciclo: 'cortesia', plano_vencimento: pas }, agora), 'vencido não segura');
assert.ok(!vig({ role: 'clube', plano_ciclo: 'mensal', plano_vencimento: fut }, agora), 'Clube tem fidelidade: fora');
const t = montarCatalogoWa({ cursos: [{ id: 'x', titulo: 'Curso', preco: 997, ativo: true, concede_meses: 12, cartao_parcelas: 12, cartao_acrescimo_pct: 24.1108 }] });
assert.ok(t.includes('12x de R$ 103,12') && t.includes('inclui 1 ano do Investidor Pro') && !t.includes('360'), t);
assert.ok(termoDoProduto('curso_x', { garantiaDias: 15 }).texto.includes('GARANTIA INCONDICIONAL de 15 dias'));
assert.ok(!termoDoProduto('curso_x', {}).texto.includes('GARANTIA INCONDICIONAL'), 'outros cursos: termo igual');
console.log('ppa7d-oferta-1ano: ok');
