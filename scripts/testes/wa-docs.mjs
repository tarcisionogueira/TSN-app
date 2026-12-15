// Testes puros da leitura/decisão de documento pelo WhatsApp (api/_wa-docs.js). Sem rede.
import assert from 'node:assert/strict';
import { nomeBate, cpfBate, pontuar, decidirProposta, lerResposta, textoPergunta } from '../../api/_wa-docs.js';

const conta = { nome: 'Tarcísio Nogueira de Araújo', cpf: '123.456.789-09' };
const ops = [
  { tipo: 'arremate', imovel_id: 'a', rotulo: 'Casa Conceição', titulo: 'Casa 2/4 — Rua Carmo Paranaíba, 395 (Conceição)', cidade: 'Feira de Santana', processo: null, valores: [76813.13] },
  { tipo: 'arremate', imovel_id: 'b', rotulo: 'Lote Village Damha', titulo: 'Lote 17, Quadra Y — Residencial Village Damha', cidade: 'Feira de Santana', processo: '0516559-55.2016.8.05.0080', valores: [72500] },
  { tipo: 'arremate', imovel_id: 'c', rotulo: 'Casa Tomba', titulo: 'Casa nº 66, Rua H — Parque Panorama (Tomba)', cidade: 'Feira de Santana', valores: [16800] },
];

assert.equal(nomeBate('TARCISIO N ARAUJO', conta.nome), true);
assert.equal(nomeBate('Marcos Silva', conta.nome), false);
assert.equal(nomeBate(null, conta.nome), null);
assert.equal(cpfBate('12345678909', conta.cpf), true);
assert.equal(cpfBate('98765432100', conta.cpf), false);
assert.ok(pontuar({ numero_processo: '0516559-55.2016.8.05.0080' }, ops[1]) >= 5);

// Boleto do Marcos mandado pelo dono: em nome de outro e sem ligação → recusa.
let d = decidirProposta({ leitura: { tipo: 'boleto', categoria: 'imovel', pessoa: 'Marcos Pereira', valor: 15000, cidade: 'Feira de Santana' }, ops, conta });
assert.equal(d.acao, 'recusar');
// O texto diz que é de outra pessoa → recusa.
d = decidirProposta({ leitura: { tipo: 'boleto', pessoa: 'Tarcisio Araujo' }, ops, conta, outraPessoaNoTexto: true });
assert.equal(d.acao, 'recusar');
// Guia com o processo do Village Damha → confirma essa operação.
d = decidirProposta({ leitura: { tipo: 'guia_judicial', pessoa: 'Tarcisio Araujo', numero_processo: '0516559-55.2016.8.05.0080' }, ops, conta });
assert.equal(d.acao, 'confirmar'); assert.equal(d.opcoes[0].imovel_id, 'b');
// Sem rastro e várias operações → lista.
d = decidirProposta({ leitura: { tipo: 'comprovante_pagamento', pessoa: 'Tarcisio Araujo', valor: 999 }, ops, conta });
assert.equal(d.acao, 'lista'); assert.equal(d.opcoes.length, 3);
assert.match(textoPergunta(d, { tipo: 'comprovante_pagamento', valor: 999 }).texto, /0\. Nenhuma/);
// Sem operação nenhuma → recusa.
assert.equal(decidirProposta({ leitura: { tipo: 'boleto' }, ops: [], conta }).acao, 'recusar');
// RG do próprio → confirma nos pessoais; RG de outro → recusa.
d = decidirProposta({ leitura: { tipo: 'rg_cnh', categoria: 'pessoal', pessoa: 'Tarcisio Nogueira' }, ops: [], conta });
assert.equal(d.acao, 'confirmar'); assert.equal(d.opcoes[0].tipo_doc, 'pessoal_rg_cnh');
assert.equal(decidirProposta({ leitura: { tipo: 'rg_cnh', pessoa: 'Marcos Silva' }, ops, conta }).acao, 'recusar');
// Conta de EMPRESA: RG do sócio pergunta citando o nome, em vez de recusar (15/12). Pessoa física segue recusando.
for (const empresa of [{ nome: 'Alfa Negócios Imob' }, { nome: 'Alfa', cnpj: '11.222.333/0001-81' }]) {
  d = decidirProposta({ leitura: { tipo: 'rg_cnh', pessoa: 'Marcos Silva' }, ops: [], conta: empresa });
  assert.equal(d.acao, 'confirmar'); assert.match(textoPergunta(d, { tipo: 'rg_cnh' }).texto, /Marcos Silva.*sócio/s);
}
// Sobrenome "Sá" não é S/A: pessoa física segue recusando documento alheio.
assert.equal(decidirProposta({ leitura: { tipo: 'rg_cnh', pessoa: 'Marcos Silva' }, ops: [], conta: { nome: 'Ana de Sá' } }).acao, 'recusar');
// Foto que não é documento → ignora.
assert.equal(decidirProposta({ leitura: { tipo: 'nao_documento' }, ops, conta }).acao, 'ignorar');
// Respostas.
assert.deepEqual(lerResposta('Sim, é desse', { modo: 'confirmar' }), { escolha: 0 });
assert.deepEqual(lerResposta('Não é', { modo: 'confirmar' }), { nao: true });
assert.deepEqual(lerResposta('2', { modo: 'lista', opcoes: [1, 2, 3] }), { escolha: 1 });
assert.deepEqual(lerResposta('0', { modo: 'lista', opcoes: [1, 2] }), { nao: true });
assert.equal(lerResposta('7', { modo: 'lista', opcoes: [1, 2] }), null);
assert.equal(lerResposta('quando vence a próxima parcela?', { modo: 'confirmar' }), null);
console.log('wa-docs: ok');
