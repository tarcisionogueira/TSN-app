// 06/12 — triagem de retomada (api/_triagem-retomada.js): provas conferidas contra o texto e a régua A/B/C.
import assert from 'node:assert/strict';
import { anexosParaLer, trechoDoDocumento, validarFatos, notaDaRetomada, lerJsonResposta, ancorasDoVeiculo } from '../../api/_triagem-retomada.js';

const AGORA = Date.parse('2026-12-06T12:00:00Z');

// Anexos: o que é do bem (penhora/laudo) primeiro, edital depois; currículo e cartilha fora.
const an = anexosParaLer([
  { url: 'https://x/curriculo.pdf', nome: 'Currículo', tipo: 'outro' },
  { url: 'https://x/edital.pdf', nome: 'EDITAL', tipo: 'edital' },
  { url: 'https://x/auto-de-penhora.pdf', nome: 'Auto de Penhora', tipo: 'outro' },
  { url: 'https://x/cartilha-do-arrematante.pdf', nome: 'Cartilha', tipo: 'outro' },
  { url: 'https://x/matriculas', nome: 'Matrículas', tipo: 'matricula' },
]);
assert.deepEqual(an.map((a) => a.nome), ['Auto de Penhora', 'EDITAL']);

// Edital longo: só a janela do lote (achado pela placa com hífen), nunca o texto de outro lote.
const v = { placa: 'PIT1D38', titulo: 'GM ONIX 1.4', valor_fipe: 60000, valor_minimo: 30000 };
assert.ok(ancorasDoVeiculo(v).includes('PIT1D38'));
const longo = 'CABEÇALHO DO EDITAL processo 123. '.repeat(300) + ' LOTE 7: ONIX PLACA PIT-1D38, depositário o próprio executado. ' + 'outro lote '.repeat(2000);
const tr = trechoDoDocumento(longo, v);
assert.ok(tr && /PIT-1D38/.test(tr.texto) && tr.como.startsWith('ancora'));
assert.equal(trechoDoDocumento('outro lote qualquer '.repeat(2000), v), null);
assert.equal(trechoDoDocumento('Auto de penhora curto.', v).como, 'inteiro');

// Prova inventada não vale: o fato volta a "não sei".
const fonte = 'Auto de penhora de 12/09/2026. Veículo GM Onix placa PIT1D38 localizado na Rua das Flores, 100, Joinville/SC, em bom estado. '
  + 'Fiel depositário: o próprio executado. Em caso de recusa na entrega, o arrematante comunicará o juízo para expedição de mandado de entrega.';
const ok = validarFatos({
  localizado: 'sim', prova_localizado: 'localizado na Rua das Flores, 100, Joinville/SC',
  endereco_do_bem: 'Rua das Flores, 100, Joinville/SC',
  depositario: 'executado', prova_depositario: 'Fiel depositário: o próprio executado',
  data_vistoria_ou_avaliacao: '2026-09', prova_vistoria: 'Auto de penhora de 12/09/2026',
  entrega_forcada_prevista: true, prova_entrega: 'comunicará o juízo para expedição de mandado de entrega',
  alienacao_fiduciaria: true, prova_alienacao: 'veículo alienado fiduciariamente ao Banco X',   // NÃO está no texto
  situacao: 'O carro está com o executado em Joinville; o edital prevê mandado de entrega.',
}, fonte);
assert.equal(ok.fatos.localizado, 'sim');
assert.equal(ok.fatos.depositario, 'executado');
assert.equal(ok.fatos.entrega_forcada_prevista, true);
assert.equal(ok.fatos.alienacao_fiduciaria, false, 'alienação sem prova literal não pode derrubar o carro');
assert.deepEqual(ok.fatos.sem_prova, ['alienacao_fiduciaria']);
assert.equal(ok.fatos.data_vistoria_ou_avaliacao, '2026-09');

// Régua: visto há 3 meses + entrega forçada + 50% abaixo da FIPE = A.
const a = notaDaRetomada(ok.fatos, v, AGORA);
assert.equal(a.nota, 'A', JSON.stringify(a));
// Mesmo carro, desconto de 20%: B (viável, mas a margem não paga a retomada).
assert.equal(notaDaRetomada(ok.fatos, { ...v, valor_minimo: 48000 }, AGORA).nota, 'B');
// Sem vistoria recente: B.
assert.equal(notaDaRetomada({ ...ok.fatos, data_vistoria_ou_avaliacao: '2023-01' }, v, AGORA).nota, 'B');
// Não localizado / alienação / furto: C.
assert.equal(notaDaRetomada({ ...ok.fatos, localizado: 'nao' }, v, AGORA).nota, 'C');
assert.equal(notaDaRetomada({ ...ok.fatos, alienacao_fiduciaria: true }, v, AGORA).nota, 'C');
assert.equal(notaDaRetomada({ ...ok.fatos, restricao_furto_roubo: true }, v, AGORA).nota, 'C');
// Sem endereço: C. Com o executado e sem previsão de entrega: no máximo B.
assert.equal(notaDaRetomada({ ...ok.fatos, endereco_do_bem: null }, v, AGORA).nota, 'C');
assert.equal(notaDaRetomada({ ...ok.fatos, entrega_forcada_prevista: false }, v, AGORA).nota, 'B');
// Depositário leiloeiro: sinaliza que na verdade está em pátio.
assert.equal(notaDaRetomada({ ...ok.fatos, depositario: 'leiloeiro' }, v, AGORA).emPatio, true);

// Resposta com cerca de markdown; lixo = null.
assert.deepEqual(lerJsonResposta('```json\n{"a":1}\n```'), { a: 1 });
assert.equal(lerJsonResposta('não sei'), null);
console.log('triagem-retomada: ok');
