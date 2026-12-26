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
// RG claramente do próprio → guarda direto (15/12); RG de outro → recusa.
d = decidirProposta({ leitura: { tipo: 'rg_cnh', categoria: 'pessoal', pessoa: 'Tarcisio Nogueira' }, ops: [], conta });
assert.equal(d.acao, 'guardar'); assert.equal(d.opcoes[0].tipo_doc, 'pessoal_rg_cnh');
// Na dúvida continua perguntando: só o primeiro nome, sem nome, ilegível, sobrenome final diferente, CPF manda no nome.
const acaoRg = (l, c) => decidirProposta({ leitura: { tipo: 'rg_cnh', ...l }, ops: [], conta: c }).acao;
assert.equal(acaoRg({ pessoa: 'Ana' }, { nome: 'Ana Lima Souza' }), 'confirmar');
assert.equal(acaoRg({}, { nome: 'Ana Lima Souza' }), 'confirmar');
assert.equal(acaoRg({ pessoa: 'Ana Lima Souza', legivel: false }, { nome: 'Ana Lima Souza' }), 'confirmar');
assert.equal(acaoRg({ pessoa: 'João Silva Santos' }, { nome: 'João Silva Pereira' }), 'confirmar');
assert.equal(acaoRg({ pessoa: 'ANA DE LIMA SOUZA' }, { nome: 'Ana Souza' }), 'guardar');
assert.equal(acaoRg({ pessoa: 'Ana Lima Souza', cpf: '11111111111' }, { nome: 'Ana Lima Souza', cpf: '22222222222' }), 'recusar');
// Documento de imóvel nunca é guardado direto, mesmo no nome dele.
assert.equal(decidirProposta({ leitura: { tipo: 'boleto', pessoa: conta.nome }, ops, conta }).acao === 'guardar', false);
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
// Guardar direto: uma vez só, avisa, e volta para a fila se o armazenamento falhar.
{
  process.env.WA_PHONE_NUMBER_ID = '1'; process.env.WA_TOKEN = 't';
  const { guardarDireto } = await import('../../api/_wa-docs.js');
  let msg, docs, enviados, storageOk;
  const zerar = () => { msg = { midia_arquivado_em: null }; docs = []; enviados = []; storageOk = true; };
  const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, o = {}) => {
    const u = String(url), met = o.method || 'GET';
    if (u.includes('/storage/v1/')) return storageOk ? J({}) : J({}, 500);
    if (u.includes('/wa_mensagens?id=eq.')) { if (u.includes('midia_arquivado_em=is.null') && msg.midia_arquivado_em) return J([]); Object.assign(msg, JSON.parse(o.body)); return J([{ id: 1 }]); }
    if (u.includes('/usuario_docs') && met === 'POST') { docs.push(JSON.parse(o.body)); return J([{ id: 'doc1' }], 201); }
    if (u.includes('/rest/v1/')) return J([]);
    if (u.includes('/messages')) { enviados.push(JSON.parse(o.body).text.body); return J({ messages: [{ id: 'w' }] }); }
    if (u.includes('arquivo.teste')) return new Response('%PDF-1.4');
    return J({ url: 'https://arquivo.teste/x', mime_type: 'application/pdf' });
  };
  const arg = { m: { id: 1, wamid: 'wm', telefone: '5500000000000', midia: { id: 'md', mime: 'application/pdf', nome: 'rg.pdf' } }, userId: '11111111-1111-4111-8111-111111111111',
    decisao: { opcoes: [{ tipo: 'pessoal', tipo_doc: 'pessoal_rg_cnh' }] }, leitura: { tipo: 'rg_cnh' } };
  zerar(); assert.equal(await guardarDireto(arg), 'guardado');
  assert.deepEqual([docs.length, docs[0].tipo, msg.midia_destino, enviados.length], [1, 'pessoal_rg_cnh', 'usuario_docs:doc1', 1]); assert.match(enviados[0], /RG\/CNH/);
  assert.equal(await guardarDireto(arg), 'ja_tratado'); assert.equal(docs.length, 1);
  zerar(); storageOk = false; await assert.rejects(guardarDireto(arg)); assert.deepEqual([msg.midia_arquivado_em, docs.length, enviados.length], [null, 0, 0]);
}
// Guia e boleto não provam pagamento: entram como guia_parcela; só comprovante entra como comprovante_parcela.
{
  const { guardarNoDestino } = await import('../../api/_wa-docs.js');
  let anexo; const J = (b) => new Response(JSON.stringify(b));
  globalThis.fetch = async (url, o = {}) => { const u = String(url); if (u.includes('/imovel_anexos')) { anexo = JSON.parse(o.body); return J([{ id: 'x' }]); } return u.includes('arquivo.teste') ? new Response('%PDF') : J({ url: 'https://arquivo.teste/x' }); };
  for (const [lido, tipo] of [['guia_judicial', 'guia_parcela'], ['boleto', 'guia_parcela'], ['comprovante_pagamento', 'comprovante_parcela']]) {
    await guardarNoDestino({ m: { wamid: 'w', midia: { id: 'md', mime: 'application/pdf' } }, userId: 'u', op: { tipo: 'arremate', imovel_id: 'i', rotulo: 'x' }, leitura: { tipo: lido } });
    assert.equal(anexo.tipo, tipo, lido);
  }
  for (const [lido, descricao, forma, tipo] of [['auto_carta_arrematacao', 'Auto de arrematação', 'parcelado', 'auto_arrematacao'], ['auto_carta_arrematacao', 'Carta de arrematação', 'a_vista', 'carta_arrematacao'],
    ['comprovante_pagamento', 'Comprovante de pagamento de boleto da CAIXA', 'a_vista', 'comprovante_pagamento'], ['comprovante_pagamento', 'Pagamento do ITBI', 'a_vista', 'outro'], ['comprovante_pagamento', 'Pagamento de boleto', 'parcelado', 'comprovante_parcela']]) {
    await guardarNoDestino({ m: { wamid: 'w', midia: { id: 'md', mime: 'application/pdf' } }, userId: 'u', op: { tipo: 'arremate', imovel_id: 'i', rotulo: 'x', forma }, leitura: { tipo: lido, descricao } });
    assert.equal(anexo.tipo, tipo, descricao);
  }
}
// Leitura do documento é do Claude (26/12), com o arquivo junto; resposta torta ou HTTP de erro lança, nunca vira leitura.
{
  process.env.CLAUDE_KEY = 'teste'; delete process.env.GEMINI_API_KEY;
  const { lerDocumentoIA } = await import('../../api/_wa-docs.js');
  let texto = 'Segue: {"tipo":"boleto","valor":10}', status = 200, pedido = null;
  globalThis.fetch = async (url, op) => {
    if (!String(url).includes('api.anthropic.com')) return new Response('[]', { status: 200 });
    pedido = JSON.parse(op.body);
    return new Response(JSON.stringify({ content: [{ type: 'text', text: texto }], stop_reason: 'end_turn' }), { status });
  };
  const sharp = (await import('sharp')).default;
  const png = await sharp({ create: { width: 60, height: 60, channels: 3, background: '#fff' } }).png().toBuffer();
  assert.deepEqual(await lerDocumentoIA(png, 'image/png'), { tipo: 'boleto', valor: 10 });
  assert.equal(pedido.model, 'claude-haiku-5-5'); assert.equal(pedido.messages[0].content[0].type, 'image');
  texto = '{"tipo":"inventado"}'; await assert.rejects(lerDocumentoIA(png, 'image/png'), /sem tipo válido/);
  texto = 'não sei'; await assert.rejects(lerDocumentoIA(png, 'image/png'), /sem JSON/);
  status = 400; await assert.rejects(lerDocumentoIA(png, 'image/png'), /Claude HTTP 400/);
}
console.log('wa-docs: ok');
