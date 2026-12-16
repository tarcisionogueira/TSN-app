// Pedido ao assessorado do que falta (15/12). Dados fictícios, sem rede.
import assert from 'node:assert/strict';
process.env.SUPABASE_URL = 'http://sb.teste'; process.env.SUPABASE_SERVICE_KEY = 'svc';
const m = await import('../../api/_wa-pendencias.js');
const { decidirProposta } = await import('../../api/_wa-docs.js');
const arr = (pagas) => ({ arr: { id: 'a', titulo: 'Casa na Rua Alfa', valor_arrematacao: 100000, data_arrematacao: '2026-06-23', parcelamento: { forma: 'parcelado', parcelas: 10, entrada_pct: 25, pagas } } });
const HOJE = '2026-12-15';

let [x] = m.parcelasSemComprovante([arr([0, 1, 2])], HOJE);
assert.deepEqual(x.vencidas.map((i) => i.idx), [3, 4, 5]); assert.equal(x.proxima.idx, 6);
assert.deepEqual(m.parcelasSemComprovante([arr([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])], HOJE), [], 'quitado não é cobrado');

const t1 = m.textoPedidoPendencias({ docs: ['documento com foto e CPF (RG ou CNH)', 'comprovante de residência'], empresa: false, parcelas: [x] });
assert.match(t1, /RG ou CNH\) e comprovante de residência/); assert.match(t1, /Parcela 3\/10, Parcela 4\/10 e Parcela 5\/10/); assert.doesNotMatch(t1, /atras/i);
const emDia = m.parcelasSemComprovante([arr([0, 1, 2, 3, 4, 5])], HOJE);
const t2 = m.textoPedidoPendencias({ docs: [], parcelas: emDia });
assert.match(t2, /Parcela 6\/10 \(recomendo até 18\/12\/2026; vence em 20\/12\/2026\)/); assert.doesNotMatch(t2, /pasta/);
const t3 = m.textoPedidoPendencias({ docs: ['comprovante de residência'], empresa: true, parcelas: [] });
assert.match(t3, /sócio que representa/); assert.match(t3, /E se você tem alguma arrematação judicial parcelada/);
assert.equal(m.textoPedidoPendencias({ docs: [], parcelas: [] }), '');
for (const t of [t1, t2, t3]) console.log(`---\n${t}`);

assert.equal(m.horaDePedir(null), true); assert.equal(m.horaDePedir(new Date().toISOString()), false);
assert.equal(m.horaDePedir(new Date(Date.now() - 8 * 86400e3).toISOString()), true);

// Leitura: só assessorado; falha de leitura LANÇA (nunca vira "você não mandou").
let status = 200, docs = [{ tipo: 'pessoal_rg_cnh' }], conta = { nome: 'Ana Souza' }, T = {};
globalThis.fetch = async (u) => { const t = String(u).match(/v1\/(\w+)/)[1]; return new Response(JSON.stringify(t === 'usuario_docs' ? docs : t === 'perfis' ? [conta] : T[t] || []), { status }); };
assert.equal(await m.pendenciasDoAssessorado({ perfil: { id: 'u', role: 'top2' }, arremates: [] }), null);
assert.deepEqual((await m.pendenciasDoAssessorado({ perfil: { id: 'u', role: 'assessorado' }, arremates: [] })).docs, ['certidão de casamento ou de nascimento', 'comprovante de residência']);
conta = { nome: 'Alfa Negócios Imob' };
assert.deepEqual((await m.pendenciasDoAssessorado({ perfil: { id: 'u', role: 'assessorado' }, arremates: [] })).docs, ['comprovante de residência']);
// Arrematação sem prova: pede ao assessorado e ao Investidor Pro que arrematou; quem saiu do plano não é cobrado.
{
  const I = '11111111-1111-4111-8111-111111111111'; conta = { nome: 'Ana Souza' };
  T = { arrematados: [{ id: 'a1', imovel_id: I, titulo: 'Casa na Rua Alfa', parcelamento: { forma: 'a_vista' } }], casos: [{ id: 'c1', imovel_id: I }] };
  const ler = (role) => m.pendenciasDoAssessorado({ perfil: { id: 'u', role }, arremates: [] });
  assert.equal(await ler('explorador'), null);
  for (const role of ['top2', 'assessorado']) { const p = await ler(role); assert.equal(p.semProva.length, 1); const t = m.textoPedidoPendencias(p); assert.match(t, /Rua Alfa\).*comprovante de pagamento da compra/); assert.doesNotMatch(t, /alguma arrematação judicial/); if (role === 'top2') { assert.doesNotMatch(t, /assessoria/); console.log(`---\n${t}`); } }
  T.caso_documentos = [{ caso_id: 'c1', tipo: 'comprovante_pagamento', titulo: 'Pagamento do ITIV' }]; assert.equal((await ler('top2')).semProva.length, 1, 'ITIV não prova a compra');
  T.caso_documentos.push({ caso_id: 'c1', tipo: 'comprovante_pagamento', titulo: 'Comprovante de Pagamento de Boleto' }, { caso_id: 'c1', tipo: 'comprovante_residencia', resumo: 'Conta de luz de Ana Lima Souza' }, { caso_id: 'c1', tipo: 'certidao_casamento', pessoa: 'Bia Lima' });
  const p = await ler('top2'); assert.deepEqual([p.semProva, p.docs], [[], ['certidão de casamento ou de nascimento']]);
  T.caso_documentos = []; T.arremate_confirmacao = [{ arrematado_id: 'a1' }]; assert.deepEqual((await ler('top2')).semProva, []);
}
status = 500; await assert.rejects(m.pendenciasDoAssessorado({ perfil: { id: 'u', role: 'assessorado' }, arremates: [] }));

// Papel de arremate ainda não cadastrado: assessorado vai para a equipe; os demais seguem recusados.
const guia = { leitura: { tipo: 'guia_judicial', pessoa: 'Ana Souza' }, ops: [] };
assert.equal(decidirProposta({ ...guia, conta: { nome: 'Ana Souza', role: 'assessorado' } }).acao, 'equipe');
assert.equal(decidirProposta({ ...guia, conta: { nome: 'Ana Souza', role: 'explorador' } }).acao, 'recusar');
assert.equal(decidirProposta({ ...guia, leitura: { tipo: 'guia_judicial', pessoa: 'Marcos Lima' }, conta: { nome: 'Ana Souza', role: 'assessorado' } }).acao, 'recusar');
console.log('wa-pendencias: ok');
