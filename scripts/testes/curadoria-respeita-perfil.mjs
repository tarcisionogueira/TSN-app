/**
 * npm run testar:curadoria — a curadoria das oportunidades (api/_curadoria.js) escolhe pelo
 * CLIENTE, não só pelo desconto. Caso real (24/09): Alessandra, "uso próprio", 150-400k,
 * Carapicuíba, abriu apartamentos/casas em Osasco e Barueri. A regra antiga (só desconto)
 * punha uma VAGA DE GARAGEM em 3º lugar; ela abria todo e-mail e nunca clicava.
 */
import { pontuarCandidato, resumoComportamento, curarComIA, fraseIntroPerfil, motivoLimpo } from '../../api/_curadoria.js';

let falhas = 0;
const ok = (c, m) => { if (c) console.log(`  ✓ ${m}`); else { falhas++; console.log(`  ✗ ${m}`); } };
const lote = (titulo, tipo, v, d, lat, lng, extra = {}) => ({ titulo, tipo, valor_minimo_ref: v, desconto_percentual: d, latitude: lat, longitude: lng, link_foto: 'x', data_leilao: '2026-10-01', ...extra });
const ctx = {
  perfil_investidor: 'uso_proprio', faixa_capital: '150_400k', tetoPerfil: 520000,
  centro: { lat: -23.5235, lng: -46.8407 }, origem: 'regiao',
  comportamento: resumoComportamento([{ tipo: 'apartamento', cidade: 'Osasco', valor_minimo_ref: 241839 }, { tipo: 'casa', cidade: 'Barueri', valor_minimo_ref: 329800 }, { tipo: 'apartamento', cidade: 'Carapicuiba', valor_minimo_ref: 238047 }]),
};
const casaPerto = pontuarCandidato(lote('Casa 228m² Osasco', 'casa', 196666, 50, -23.572, -46.814), ctx);
const vaga = pontuarCandidato(lote('Vaga de Garagem na Bela Vista', 'terreno', 23730, 74, -23.533, -46.64), ctx);
const terreno = pontuarCandidato(lote('Terreno 1.900m² Santo André', 'terreno', 107421, 60, -23.674, -46.543), ctx);
const casaLonge = pontuarCandidato(lote('Casa em Santo André', 'casa', 302506, 60, -23.635, -46.497), ctx);

console.log('\nUSO PRÓPRIO: MORADIA PERTO VENCE DESCONTO MAIOR');
ok(casaPerto.pontos > vaga.pontos, 'casa a 6 km (50%) na frente de vaga de garagem (74%)');
ok(casaPerto.pontos > terreno.pontos, 'casa a 6 km na frente de terreno (60%)');
ok(casaPerto.pontos > casaLonge.pontos, 'mesma categoria: a mais perto vence a de 37 km');
ok(casaPerto.motivos.some(m => /km de você/.test(m)), 'motivo cita a distância');

console.log('\nFILTRO SALVO CONTINUA NA FRENTE');
const doFiltro = pontuarCandidato(lote('Apto no filtro', 'apartamento', 250000, 40, -23.6, -46.7), { ...ctx, origem: 'filtro' });
const semFiltro = pontuarCandidato(lote('Apto sugerido', 'apartamento', 250000, 40, -23.6, -46.7), ctx);
ok(doFiltro.pontos > semFiltro.pontos, 'mesmo lote pontua mais quando veio do filtro salvo');

console.log('\nPREOCUPAÇÕES E MOMENTO DA TRIAGEM (05/12)');
const agora = Date.parse('2026-12-05T12:00:00Z');
const ctxMedo = { ...ctx, preocupacoes: ['ocupado', 'dividas_documentacao'], agora };
const desocup = pontuarCandidato(lote('Casa A', 'casa', 250000, 45, -23.57, -46.81, { ocupacao: 'desocupado' }), ctxMedo);
const ocupada = pontuarCandidato(lote('Casa B', 'casa', 250000, 45, -23.57, -46.81, { ocupacao: 'ocupado' }), ctxMedo);
ok(desocup.pontos - ocupada.pontos > pontuarCandidato(lote('A', 'casa', 250000, 45, -23.57, -46.81, { ocupacao: 'desocupado' }), ctx).pontos - pontuarCandidato(lote('B', 'casa', 250000, 45, -23.57, -46.81, { ocupacao: 'ocupado' }), ctx).pontos, 'quem teme imóvel ocupado: distância desocupado × ocupado aumenta');
const comDoc = pontuarCandidato(lote('Casa C', 'casa', 250000, 45, -23.57, -46.81, { tem_matricula_doc: true }), ctxMedo);
ok(comDoc.motivos.includes('matrícula disponível para conferir'), 'quem teme documentação: motivo cita a matrícula disponível');
const pressa = { ...ctx, primeiro_lance_prazo: '30d', agora };
const logo = pontuarCandidato(lote('Apto D', 'apartamento', 250000, 45, -23.57, -46.81, { data_leilao: '2026-12-15' }), pressa);
const longe = pontuarCandidato(lote('Apto E', 'apartamento', 250000, 45, -23.57, -46.81, { data_leilao: '2027-03-15' }), pressa);
ok(logo.pontos > longe.pontos && logo.motivos.some(m => /leilão em \d+ dias/.test(m)), 'primeiro lance em 30 dias: leilão próximo na frente, com o prazo no motivo');
ok(fraseIntroPerfil({}) === '', 'sem resposta nova: e-mail sem frase extra');
ok(/desocupados/.test(fraseIntroPerfil({ preocupacoes: ['ocupado'] })), 'frase de abertura cita o que foi priorizado');
ok(fraseIntroPerfil({ primeiro_lance_prazo: 'ja_opero', preocupacoes: ['nenhuma'] }) === '', 'especialista não recebe frase didática');

console.log('\nFRASE DA IA QUE SE CONTRADIZ NÃO SAI (29/12)');
ok(motivoLimpo('Casa em Vitória, 50% abaixo da avaliação e dentro do seu teto de R$ 150 mil? Não: está em R$ 185 mil. Ainda assim, vale ver.') === '', 'pergunta com autocorreção é barrada');
ok(motivoLimpo('Casa em Viana, a 13 km de você, por R$ 200 mil. Passa do seu teto, mas está na sua região.') === '', 'fala contra o lote é barrada');
ok(/^Casa em Vitória/.test(motivoLimpo('Casa em Vitória, 50% abaixo da avaliação, por R$ 66 mil. Cabe no seu orçamento.')), 'frase boa passa');

console.log('\nIA SEM CHAVE É FALHA DECLARADA, NÃO LISTA VAZIA');
const antes = { a: process.env.CLAUDE_KEY, b: process.env.ANTHROPIC_API_KEY };
delete process.env.CLAUDE_KEY; delete process.env.ANTHROPIC_API_KEY;
const r = await curarComIA([], ctx);
ok(r.ok === false && /ausente/.test(r.erro), `curarComIA sem chave → { ok:false, erro } (${r.erro})`);
if (antes.a) process.env.CLAUDE_KEY = antes.a; if (antes.b) process.env.ANTHROPIC_API_KEY = antes.b;

console.log(falhas ? `\n✗ ${falhas} falha(s)\n` : '\n✓ todos os casos passaram\n');
process.exit(falhas ? 1 : 0);
