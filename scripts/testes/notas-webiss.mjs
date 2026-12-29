// NFS-e direto no WebISS (22/12): assinatura válida, certificado cifrado, NUNCA duas notas para a mesma venda e
// cancelamento junto com a devolução. Prefeitura e banco falsos.
import assert from 'node:assert/strict';
import { createHash, createVerify, randomBytes } from 'node:crypto';
import forge from 'node-forge';
Object.assign(process.env, { VITE_SUPABASE_URL: 'http://banco.teste', SUPABASE_URL: 'http://banco.teste', SUPABASE_SERVICE_KEY: 'teste', BASE_API_KEY: 'teste', VERCEL_ENV: 'test', CPF_ENC_KEY: randomBytes(32).toString('base64') });
const U = '11111111-1111-4111-8111-111111111111', REAL = '33333333-3333-4333-8333-333333333333', hoje = new Date().toISOString();

// certificado de mentira, em .pfx
const par = forge.pki.rsa.generateKeyPair(2048), x = forge.pki.createCertificate();
x.publicKey = par.publicKey; x.serialNumber = '01'; x.validity.notBefore = new Date(Date.now() - 864e5); x.validity.notAfter = new Date(Date.now() + 90 * 864e5);
x.setSubject([{ name: 'commonName', value: 'EMPRESA TESTE:11111111000191' }]); x.setIssuer([{ name: 'commonName', value: 'AC TESTE' }]); x.sign(par.privateKey, forge.md.sha256.create());
const pfx = Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(par.privateKey, [x], 'senha-teste', { algorithm: '3des' })).getBytes(), 'binary');
const { abrirPfx, cifrar, decifrar } = await import('../../api/_certificado-nf.js');
const c = abrirPfx(pfx, 'senha-teste');
assert.equal(c.documento, '11111111000191'); assert.equal(c.titular, 'EMPRESA TESTE');
assert.throws(() => abrirPfx(pfx, 'errada'), /Senha/); assert.throws(() => abrirPfx(Buffer.from('oi'), 'x'), /não é um certificado/); // schema-ok: Buffer.from, não é tabela
const selo = cifrar('segredo'); assert.equal(decifrar(selo), 'segredo'); assert.ok(!Buffer.from(selo, 'base64').toString().includes('segredo'));

const cfg = { ativo: true, ambiente: 'producao', inicio: '2020-01-01', emissor_servico: 'webiss',
  webiss: { ambiente: 'homologacao', cnpj: '11111111000191', inscricao_municipal: '1', codigo_municipio: '2910800', serie: 'A', proximo_rps: 50, cancelar_devolucao: true },
  servico: { item_lista: '8.02', cnae: '8599699', codigo_tributacao: '8.02', aliquota_iss: 5, nbs: '122051900', ibscbs: { cst: '000', cClassTrib: '000001', cIndOp: '100301' } },
  publicacoes: { livro: { base_produto_id: 1 }, revista: { base_produto_id: 2 } }, composicoes: { 'curso:x': { servico: 1, descricao: 'Curso <7 dias> & apoio' } } };
const { faltaParaLigar } = await import('../../api/_nf-regras.js');
assert.deepEqual(faltaParaLigar(cfg), []);
assert.ok(faltaParaLigar({ ...cfg, webiss: { ...cfg.webiss, serie: null, proximo_rps: null } }).includes('série do RPS'));

assert.ok(faltaParaLigar({ ...cfg, servico: { ...cfg.servico, ibscbs: null } }).some((f) => f.includes('IBS/CBS')));

const db = {
  app_config: [{ key: 'nf_emissao', value: JSON.stringify(cfg) }, { key: 'contas_teste', value: JSON.stringify([{ id: U }]) }], mp_pagamentos: [], sistema_heartbeat: [],
  compras_produtos: [...['c1', 'c2'].map((id) => ({ id, user_id: U, produto_tipo: 'curso', produto_id: 'x', valor: 498.5, itens_extras: null, status: 'ativo', gateway: 'asaas', pago_em: hoje })),
    // cliente de verdade comprando enquanto o WebISS está em homologação: a venda dele NÃO pode virar nota de teste
    { id: 'real1', user_id: REAL, produto_tipo: 'curso', produto_id: 'x', valor: 498.5, itens_extras: null, status: 'ativo', gateway: 'asaas', pago_em: hoje }],
  perfis: [{ id: U, nome: 'Cliente Teste', cpf: '52998224725', cpf_enc: null, endereco_cep: '44000000', endereco_logradouro: 'Rua A', endereco_numero: '1', endereco_complemento: null, endereco_bairro: 'Centro', endereco_cidade: 'São Félix', endereco_uf: 'BA' }],
  cidade_socio: [{ nivel: 'cidade', cidade_norm: 'saofelix', uf: 'BA', ibge_codigo: '2929008' }],
  nf_certificado: [{ id: 1, conteudo: cifrar(JSON.stringify({ key: c.key, cert: c.cert })), valido_ate: c.valido_ate }], notas_fiscais: [],
};
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
let seq = 0; const pref = { notas: new Map(), canceladas: [], envios: 0, cair: true, noite: false };
const desesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const pega = (s, t) => new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(s)?.[1];

function conferirAssinatura(xml, tag) {
  const el = new RegExp(`<${tag} Id="([^"]+)">[\\s\\S]*?</${tag}>`).exec(xml);
  const canon = el[0].replace(`<${tag} `, `<${tag} xmlns="http://www.abrasf.org.br/nfse.xsd" `);
  assert.equal(createHash('sha1').update(canon).digest('base64'), pega(xml, 'DigestValue')); assert.ok(xml.includes(`URI="#${el[1]}"`));
  const si = `<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">${pega(xml, 'SignedInfo')}</SignedInfo>`;
  assert.ok(createVerify('RSA-SHA1').update(si).verify(c.cert, pega(xml, 'SignatureValue'), 'base64'), 'assinatura confere com o certificado');
}
function prefeitura(o) {
  const xml = desesc(pega(o.body, 'nfseDadosMsg')); const op = /<(\w+)Request/.exec(o.body)[1];
  const volta = (m) => new Response(`<e><outputXML xmlns="">${esc(m)}</outputXML></e>`);
  const erro = (cod, msg) => volta(`<R><ListaMensagemRetorno><MensagemRetorno><Codigo>${cod}</Codigo><Mensagem>${msg}</Mensagem></MensagemRetorno></ListaMensagemRetorno></R>`);
  const nota = (n) => `<CompNfse><Nfse><InfNfse><Numero>${n.numero}</Numero><CodigoVerificacao>ABC</CodigoVerificacao><DeclaracaoPrestacaoServico><InfDeclaracaoPrestacaoServico><ValorServicos>498.50</ValorServicos><Tomador><Cpf>52998224725</Cpf></Tomador></InfDeclaracaoPrestacaoServico></DeclaracaoPrestacaoServico></InfNfse></Nfse></CompNfse>`;
  if (op === 'GerarNfse') {
    pref.envios++; conferirAssinatura(xml, 'InfDeclaracaoPrestacaoServico');
    if (!xml.includes('NOTA DE TESTE')) {
    assert.ok(xml.includes('<ItemListaServico>8.02</ItemListaServico><CodigoCnae>8599699</CodigoCnae><CodigoTributacaoMunicipio>802</') && xml.includes(xml.includes('<ValorServicos>498.50') ? '<ValorIss>24.93</ValorIss>' : '<ValorIss>15.00</ValorIss>') && xml.includes('<CodigoMunicipio>2929008</CodigoMunicipio><Uf>BA') && xml.includes('<MunicipioIncidencia>9999999</'));  // homologação: cidade fictícia 9999999 em todo campo
    assert.ok(xml.includes('Curso &lt;7 dias&gt; &amp; apoio') && xml.includes('<Email>'));
    }
    const n = pega(xml, 'IdentificacaoRps').match(/<Numero>(\d+)/)[1];
    if (pref.notas.has(n)) return erro('E10', 'RPS já informado.');
    pref.notas.set(n, { numero: String(900 + pref.notas.size) });
    if (pref.cair) { pref.cair = false; throw new Error('conexão caiu'); }
    return volta(`<R><ListaNfse>${nota(pref.notas.get(n))}</ListaNfse></R>`);
  }
  if (op === 'ConsultarNfsePorRps') return pref.noite ? volta(`<R>${nota(pref.notas.get(pega(xml, 'Numero')))}</R>`) : erro('L000', 'Consultas bloqueadas');
  assert.equal(op, 'CancelarNfse'); conferirAssinatura(xml, 'InfPedidoCancelamento');
  pref.canceladas.push(pega(xml, 'Numero')); return volta('<R><RetCancelamento><NfseCancelamento><Confirmacao><DataHora>x</DataHora></Confirmacao></NfseCancelamento></RetCancelamento></R>');
}
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(String(url?.url || url)); o = { method: 'GET', ...o };
  if (u.hostname === 'homologacao.webiss.com.br') return prefeitura(o);
  assert.equal(u.hostname, 'banco.teste', `chamada fora do previsto: ${u.hostname}`);
  if (u.pathname.startsWith('/auth/')) return J({ id: U, email: 'cliente' + '@' + 'example.com' });
  if (u.pathname.endsWith('/rpc/nf_reservar_rps')) {
    const p = JSON.parse(o.body), n = db.notas_fiscais.find((l) => l.id === p.p_id);
    n.rps_numero ??= Math.max(p.p_inicio, 1 + Math.max(0, ...db.notas_fiscais.map((l) => l.rps_numero || 0))); n.rps_serie = p.p_serie; n.emissor = 'webiss'; return J(n.rps_numero);
  }
  const tab = db[u.pathname.split('/').pop()]; assert.ok(tab, `tabela inesperada ${u.pathname}`);
  const testa = (l) => [...u.searchParams].every(([k, v]) => {
    if (['select', 'order', 'limit', 'on_conflict', 'columns'].includes(k)) return true;
    const [, op, arg] = v.match(/^(not\.is|eq|in|gte|gt|lt)\.(.*)$/s) || assert.fail(`filtro não previsto ${k}=${v}`), y = l[k];
    if (op === 'eq') return String(y) === arg;
    if (op === 'in') return arg.slice(1, -1).split(',').map((s) => s.replace(/^"|"$/g, '')).includes(String(y));
    if (op === 'not.is') return y != null;
    const [a, b] = /^\d+(\.\d+)?$/.test(arg) ? [Number(y), Number(arg)] : [new Date(y), new Date(arg)];
    return op === 'gte' ? a >= b : op === 'gt' ? a > b : a < b;
  });
  if (o.method === 'POST') {
    const novas = [].concat(JSON.parse(o.body)).filter((n) => !tab.some((l) => l.origem_id === n.origem_id && l.tipo === n.tipo)).map((n) => ({ id: `n${++seq}`, tentativas: 0, externo_id: null, emissor: null, rps_numero: null, numero: null, created_at: hoje, updated_at: hoje, ...n }));
    tab.push(...novas); return J(novas, 201);
  }
  const achadas = tab.filter(testa); if (o.method === 'PATCH') achadas.forEach((l) => Object.assign(l, JSON.parse(o.body)));
  return J(String(new Headers(o.headers).get('accept')).includes('pgrst.object') ? achadas[0] ?? null : achadas);
};
const { processarNotas } = await import('../../api/_notas-fiscais.js');
const rodar = async () => { const r = await processarNotas(); assert.equal(r.erro, undefined, r.erro); };
const n = (id) => db.notas_fiscais.find((l) => l.origem_id === id);

// 1. a conexão cai DEPOIS de a prefeitura emitir: reenvia o MESMO número, é recusado como repetido e não sai outra
await rodar(); assert.equal(db.notas_fiscais.length, 2); assert.deepEqual([n('c1').status, n('c2').status].sort(), ['emitida', 'pendente']);
// 0. (22/12) a nota de teste é gravada no ambiente do WebISS, não no do Base; e a venda real fica fora do teste
assert.ok(db.notas_fiscais.every((l) => l.ambiente === 'homologacao'), 'nota de serviço no ambiente do WebISS');
assert.equal(n('real1'), undefined, 'venda de cliente real não vira nota de homologação');
assert.deepEqual(db.notas_fiscais.map((l) => l.rps_numero).sort(), [50, 51]);
await rodar(); const caida = db.notas_fiscais.find((l) => l.status === 'processando'); assert.ok(caida, 'repetido de dia espera a consulta da noite');
pref.noite = true; await rodar(); assert.equal(caida.status, 'emitida'); assert.equal(caida.numero, '900'); assert.equal(caida.codigo_verificacao, 'ABC');
assert.equal(pref.notas.size, 2, 'duas vendas, duas notas'); assert.equal(pref.envios, 3);

// 2. venda devolvida: a nota é cancelada na prefeitura, uma vez só
db.compras_produtos[0].status = 'estornado'; await rodar(); await rodar();
assert.equal(n('c1').status, 'cancelada'); assert.deepEqual(pref.canceladas, [n('c1').numero]); assert.equal(n('c2').status, 'emitida');

// 3. RPS já usado à mão em outra nota: para e avisa, não assume a nota alheia
db.compras_produtos.push({ ...db.compras_produtos[1], id: 'c3', valor: 498.5 }); pref.notas.set('52', { numero: '999' });
db.compras_produtos.at(-1).valor = 300; await rodar();
assert.equal(n('c3').status, 'erro'); assert.match(n('c3').erro, /já foi usado em outra nota/); assert.equal(n('c3').numero, null); assert.equal(n('c3').rps_numero, null);
// 4. (22/12) WebISS vai para produção: a venda real entra agora, com o RPS de produção começando do zero da sequência
const homolog = db.notas_fiscais.length;
db.app_config[0].value = JSON.stringify({ ...cfg, webiss: { ...cfg.webiss, ambiente: 'producao' } });
const { linhasDaVenda, linhaDoAmbienteCerto, ambienteDaNota } = await import('../../api/_notas-fiscais.js');
const cfgProd = { ...cfg, webiss: { ...cfg.webiss, ambiente: 'producao' } };
assert.equal(ambienteDaNota(cfgProd, 'servico'), 'producao'); assert.equal(ambienteDaNota({ ...cfg, ambiente: 'sandbox' }, 'produto'), 'sandbox');
const [lr] = linhasDaVenda(cfgProd, { origem: 'compra', origem_id: 'real1', user_id: REAL, chave: 'curso:x', valor: 498.5 });
assert.ok(linhaDoAmbienteCerto(lr, new Set([U])), 'cliente real entra em produção');
assert.ok(!linhaDoAmbienteCerto({ ...lr, user_id: U }, new Set([U])), 'conta de teste nunca leva nota real');
assert.ok(homolog >= 3);
// 5. (29/12) nota de teste: emissão desligada, uma vez só, cancelada em seguida e fora da tabela; em produção, recusa
const pedido = { rps: 990001, servico: { item_lista: '8.02', cnae: '8599699', codigo_tributacao: '8.02', aliquota_iss: 5 } };
const conferencia = () => JSON.parse(db.sistema_heartbeat.at(-1).detalhe).webiss_teste;
const testar = async (ambiente) => { db.sistema_heartbeat.length = 0; db.app_config[0].value = JSON.stringify({ ...cfg, ativo: false, conferir: true, teste_homologacao: pedido, webiss: { ...cfg.webiss, ambiente } }); await rodar(); };
const antes = [pref.envios, pref.canceladas.length, db.notas_fiscais.length];
await testar('producao'); assert.match(conferencia().recusado, /homologação/); assert.equal(pref.envios, antes[0]);
await testar('homologacao'); assert.equal(conferencia().cancelada, true, JSON.stringify(conferencia())); assert.equal(pref.envios, antes[0] + 1); assert.equal(pref.canceladas.length, antes[1] + 1);
assert.equal(db.notas_fiscais.length, antes[2]); assert.equal(JSON.parse(db.app_config[0].value).teste_homologacao, undefined);
await rodar(); assert.equal(pref.envios, antes[0] + 1, 'não repete');
console.log('ok: notas-webiss');
process.exit(0);
