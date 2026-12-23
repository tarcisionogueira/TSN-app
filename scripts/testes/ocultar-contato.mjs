/**
 * scripts/testes/ocultar-contato.mjs — 23/12, dono: ao repassar mensagem entre cliente e advogado, telefone e e-mail
 * viram asteriscos. Tranca os dois lados: contato em qualquer formato some, e dado do caso (processo, CPF, CNPJ,
 * CEP, valor, data, boleto) sai idêntico. Números fictícios.
 */
import { readFileSync } from 'node:fs';
import { ocultarContatos, nomeSemContato } from '../../src/utils/ocultarContato.js';

let falhas = 0;
const ok = (c, o) => { if (c) console.log(`  ✓ ${o}`); else { falhas++; console.log(`  ✗ ${o}`); } };

for (const t of ['(75) 99999-1234', '(75)99999-1234', '75 99999-1234', '75 99999 1234', '75 9 9999-1234', '75999991234', '+55 75 99999-1234', '+5575999991234', '5575999991234',
  '(11) 3222-1234', '11 3222-1234', '11 3222 1234', '(075) 99999.1234', '99999-1234', '75 999991234', 'Tel: 3222-1234', 'whatsapp 32221234', 'Telefone: 11 32221234', '(11) 5555.1234']) {
  const s = ocultarContatos(`Fale comigo ${t}, obrigado`);
  ok(!/\d{3}/.test(s) && s.includes('***') && s.endsWith(', obrigado'), `telefone some: ${t} → ${s}`);
}
for (const t of ['fulano.silva@escritorio.adv.br', 'maria+x@gmail.com', '<joao@uol.com.br>', 'mailto:a@b.com', 'https://wa.me/5575999991234?text=oi'])
  ok(!/escritorio|gmail|uol|b\.com|5575/.test(ocultarContatos(`Contato ${t}.`)), `some: ${t} → ${ocultarContatos(t)}`);

for (const t of ['Processo 0001234-56.2024.5.05.0191', 'processo nº 00012345620245050191', 'CPF 123.456.789-01', 'CPF: 75999991234', 'CPF nº 11987654321', 'CNPJ 02.311.492/0001-61', 'CEP 44.056-536', 'CEP 44056-536',
  'R$ 1.250.000,00', 'R$ 11.469,40', '23/12/2026 14:30', 'matrícula 45.678', 'matrícula nº 123456', '34191.79001 01043.510047 91020.150008 5 99990000012345',
  '34195999900000123451790001043510049102015000', '82600000001 0 25000097202 6 41223000000 1 12345678901 3', 'suporte+abc123@bidprobrasil.com.br', 'tarcisio@bidprobrasil.com.br',
  'leilão 2024-2025', 'área de 1200 m2, lote 15 quadra 32', 'Lei 9.514/97, art. 27', 'protocolo 75999991234', 'das 08:00 às 18:00', '2ª praça 15/01/2027 e 1ª 10/12/2026'])
  ok(ocultarContatos(t) === t, `fica igual: ${t}${ocultarContatos(t) === t ? '' : ` → ${ocultarContatos(t)}`}`);

const ida = ocultarContatos('a@b.com e (75) 99999-1234');
ok(ocultarContatos(ida) === ida, 'aplicar duas vezes dá o mesmo resultado');
ok(ocultarContatos(null) === null && ocultarContatos('') === '', 'vazio continua vazio');
ok(nomeSemContato('x@y.com', 'Advogado do caso') === 'Advogado do caso' && nomeSemContato('Dra. Ana', 'z') === 'Dra. Ana', 'e-mail no lugar do nome não passa');

ok(ocultarContatos('Visite www.escritorio.adv.br ou https://escritorio.adv.br/contato hoje') === 'Visite [site oculto] ou [site oculto] hoje', 'site do escritório some');

// 23/12: o cliente é avisado em e-mail separado, nunca em cópia com o escritório.
const { textoAvisoCliente } = await import('../../api/casos-acompanhamento-cron.js');
const av = textoAvisoCliente({ cliente: 'Maria Souza', endereco: 'Rua A, 10 - Feira de Santana/BA', tipo: 'atualizacao' });
ok(/^Olá, Maria!/.test(av) && /andamento do processo/.test(av) && !/@|—/.test(av), 'aviso da atualização');
const ag = textoAvisoCliente({ cliente: 'Maria', endereco: null, tipo: 'parcela', parcela: { rotulo: 'parcela 4', valor: 1500, venc: '2027-01-15' } });
ok(/parcela 4/.test(ag) && /15\/01\/2027/.test(ag) && /1\.500,00/.test(ag), 'aviso da guia');
ok(textoAvisoCliente({ cliente: 'Maria', tipo: 'autos' }) === null, 'pedido dos autos não avisa o cliente');

// Os repasses usam mesmo a proteção.
const ler = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
ok((ler('api/_atendimento-canal.js').match(/ocultarContatos\(/g) || []).length >= 4, 'os dois e-mails do canal cliente ↔ advogado ocultam texto e assunto');
ok(/deAdvogado \? ocultarContatos\(corpo\)/.test(ler('api/inbound-juridico.js')), 'a resposta do advogado entra no Atendimento já oculta');
ok(/ocultarContatos/.test(ler('src/components/CaixaEmail.jsx')), 'o Encaminhar da caixa oculta');
const cron = ler('api/casos-acompanhamento-cron.js');
ok(!/destinosDoCaso/.test(cron) && /to: \[emailCliente\]/.test(cron), 'a rotina não põe o cliente em cópia');
const tempo = Date.now(); ocultarContatos(('75 9 '.repeat(4000)) + 'a.'.repeat(8000)); ok(Date.now() - tempo < 1000, `texto grande não trava (${Date.now() - tempo} ms)`);
if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1); }
console.log('\nTudo certo.');
