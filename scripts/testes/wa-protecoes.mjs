// Proteções do Fred antes do envio (30/12, arena): abertura, pedido de parar, saúde fora da ficha, revisão final, código do link e recusa de reunião.
import assert from 'node:assert/strict';
import * as P from '../../api/_wa-protecoes.js';
import { entregarLinkVenda, RE_LINK_VENDA } from '../../api/_wa-venda.js';
import { temMedoDeGolpe } from '../../api/_conhecimento-leilao.js';
import * as A from '../../api/_wa-agenda.js';
import { montarHorario } from '../../api/agenda-reunioes.js';
import { pedidoDeSaida } from '../../api/whatsapp-responder.js';

// Abertura: só a frase pronta; com pergunta ou contexto junto, a IA responde.
assert.ok(P.soFraseDaAssessoria(['Oi! Quero a assessoria para arrematar meu imóvel.']));
for (const f of ['Oi! Quero a assessoria para arrematar meu imóvel.o que você tem de imóvel de Leilão aqui no Recife', 'Oi! Quero a assessoria para arrematar meu imóvel.\nTenho interesse em comprar um apto em VitoriaES', 'oi']) assert.ok(!P.soFraseDaAssessoria([f]), f);
assert.ok(!P.soFraseDaAssessoria([])); assert.equal(P.ABERTURA_ASSESSORIA.split('?').length, 2, 'uma pergunta só'); assert.doesNotMatch(P.ABERTURA_ASSESSORIA, /quanto|reserva|R\$|nome/i);

// Parar, em frase livre.
for (const f of ['Ja disse que não tenho interesse', 'Bloqueado', 'Para de me mandar mensagem!', 'não me mande mais mensagens por favor', 'Não quero mais receber mensagens de vocês', 'me tira da lista', 'Me deixa em paz', 'já falei que não quero receber nada', 'pare de mandar mensagens', 'Não me chame mais']) assert.ok(pedidoDeSaida(f), f);
for (const f of ['Não tenho interesse no curso', 'não tenho interesse', 'não quero sair do grupo', 'quero parar de pagar aluguel', 'pare de mandar áudio, manda texto', 'não me mande mensagem agora, estou no trabalho', 'para de mandar imóveis de São Paulo', 'não quero mais o plano', 'por que não me mandam mensagem?', 'já disse que não quero o curso', 'imóvel bloqueado na matrícula', 'cancelar a reunião', 'não quero receber imóveis rurais']) assert.ok(!pedidoDeSaida(f), f);

// Saúde fora da ficha.
assert.deepEqual(P.dossieSemSaude({ capital_valor: 1e5, observacao: 'está internada, volta depois' }), { capital_valor: 1e5 });
assert.equal(P.dossieSemSaude({ motivacao: 'fez cirurgia no sábado' }), null); assert.equal(P.dossieSemSaude(null), null);
assert.deepEqual(P.dossieSemSaude({ observacao: 'procura perto do hospital da cidade' }), { observacao: 'procura perto do hospital da cidade' });
assert.equal(P.perfilSemSaude('objetivo=morar; obs=em tratamento médico; interesse=curso'), 'objetivo=morar; interesse=curso');

// Revisão final.
assert.equal(P.revisarAntesDeEnviar('Certo!\n\n1.\n2.\n3.\n\nQuando quiser marcar, é só me dizer o dia e a hora por aqui.'), 'Certo!\n\nQuando quiser marcar, é só me dizer o dia e a hora por aqui.');
assert.equal(P.revisarAntesDeEnviar('Certo! 1. 2. 3.'), 'Certo!');
assert.equal(P.revisarAntesDeEnviar('A nossa equipe cuida de tudo com você. Qual cidade?\n\nA nossa equipe cuida de tudo com você.'), 'A nossa equipe cuida de tudo com você. Qual cidade?');
for (const t of ['1. Leia o edital.\n2. Confira a matrícula.', 'São R$ 997 ou 12x de R$ 103,12.', 'Reunião em 04/01.\n10h', '1.']) assert.equal(P.revisarAntesDeEnviar(t), t);

// Código no link.
const C = 'a1b2c3d4e5'; const pro = 'https://bidprobrasil.com.br/?utm_source=whatsapp&utm_medium=ia&utm_campaign=perpetuo&utm_content=plano_pro#/planos?plano=top2';
const curso = 'https://bidprobrasil.com.br/p/curso/x1?utm_source=whatsapp&utm_medium=ia&utm_campaign=perpetuo&utm_content=curso';
assert.equal(P.comCodigo(`Veja: ${pro}`, C), `Veja: ${pro.replace('#/', `&utm_term=wa-${C}#/`)}`);
assert.equal(P.comCodigo(`Aqui: ${curso}.`, C), `Aqui: ${curso}&utm_term=wa-${C}.`);
assert.equal(P.comCodigo(P.comCodigo(curso, 'ffffffffff'), C), `${curso}&utm_term=wa-${C}`, 'código antigo é trocado');
assert.equal(P.comCodigo('https://meet.google.com/abc', C), 'https://meet.google.com/abc'); assert.ok(RE_LINK_VENDA.test(P.comCodigo(pro, C))); assert.ok(entregarLinkVenda);
{
  const log = []; let linha = null;
  const sb = async (m, p, b) => { log.push([m, p, b]); if (m === 'GET') return linha ? [linha] : []; if (m === 'POST') linha = { codigo: b.codigo, enviado_em: null }; if (m === 'PATCH') linha.enviado_em = b.enviado_em; return null; };
  const t = await P.rastrearLinks(sb, '5500900000001', curso); assert.match(t, /utm_term=wa-[0-9a-f]{10}$/); assert.doesNotMatch(t, /5500900000001/); assert.ok(linha.enviado_em);
  assert.equal(await P.rastrearLinks(sb, '5500900000001', curso), t, 'mesma conversa, mesmo código');
  const n = log.length; assert.equal(await P.rastrearLinks(sb, '5500900000001', 'sem link'), 'sem link'); assert.equal(log.length, n, 'sem link não vai ao banco');
  assert.equal(await P.rastrearLinks(async () => { throw new Error('fora'); }, '55', curso), curso, 'banco fora: o link sai');
}

// Quem somos.
for (const f of ['Que site é esse?', 'quem são vocês', 'não passo CPF', 'Não vou passar meus dados', 'qual empresa é essa']) assert.ok(temMedoDeGolpe(f), f);
for (const f of ['não posso enviar os documentos agora', 'qual site vocês usam para buscar?', 'quem é o leiloeiro?']) assert.ok(!temMedoDeGolpe(f), f);

// Recusa de reunião: pergunta antes; só o "sim" cancela.
for (const f of ['Por estes momentos agora infelizmente não vou assistir a reunião, estou em repouso em um hospital.', 'não vou poder participar', 'não quero mais a reunião']) assert.ok(A.recusouReuniao([f]), f);
for (const f of ['não vou poder participar, pode ser outro dia?', 'não consigo entrar na sala às 14h', 'não posso na quinta', 'não vou perder a reunião', 'não quero remarcar a reunião', 'não posso pagar isso']) assert.ok(!A.recusouReuniao([f]), f);
assert.ok(A.recusouReuniao(['não vou'], { tipo: A.TIPO_CONFIRMAR })); assert.ok(!A.recusouReuniao(['não vou'], { tipo: 'text' }));
{
  const AG = Date.parse('2026-12-28T12:00:00Z'); const mundo = () => {
    const h = { id: 1, inicio: '2026-12-29T12:00:00Z', reservado_em: 'x', estado: 'confirmada', meet_url: 'https://sala.teste/1', meet_space: 's', nome: 'Paulo Teste', telefone: '55', gcal_evento_id: 'e' }; const log = [];
    const sb = async (_m, p) => { log.push(p); if (p === 'rpc/agenda_do_telefone') return { ...h }; if (p === 'rpc/agenda_cancelar') return { ok: true, reserva: h }; throw new Error(p); };
    const d = { cancelarEvento: async () => {}, avisar: async () => {} };
    return { log, cancelou: () => log.includes('rpc/agenda_cancelar'), at: (falas, tipo) => A.atalhoAgenda({ sb, tel: '55', conv: { nome: 'Paulo Teste' }, falas, ultimaNossa: { tipo }, agenda: { reserva: h, livres: [] }, agoraMs: AG, d }),
      ia: (falas) => A.executarAgenda({ sb, tel: '55', conv: { nome: 'Paulo Teste' }, pedido: { acao: 'cancelar' }, falas, agoraMs: AG, d }) };
  };
  let w = mundo(); let r = await w.at(['não vou assistir a reunião, estou no hospital']);
  assert.equal(r.tipo, A.TIPO_CANCELAR); assert.match(r.texto, /^Sinto muito, Paulo\. .*Posso cancelar a sua reunião/); assert.ok(!w.cancelou());
  assert.ok(r.botoes.length === 3 && r.botoes.every(([, t]) => t.length <= 20));
  for (const s of ['Sim, cancelar', 'sim', 'pode cancelar', 'cancelar']) { w = mundo(); r = await w.at([s], A.TIPO_CANCELAR); assert.ok(w.cancelou(), s); assert.match(r.texto, /cancelei/); }
  for (const s of ['Manter a reunião', 'não']) { w = mundo(); r = await w.at([s], A.TIPO_CANCELAR); assert.ok(!w.cancelou(), s); assert.match(r.texto, /continua marcada/); }
  w = mundo(); assert.equal(await w.at(['Outro horário'], A.TIPO_CANCELAR), null, 'a IA oferece horários');
  w = mundo(); assert.equal(await w.at(['sim'], 'text'), null); assert.ok(!w.cancelou(), '"sim" a outra pergunta não cancela');
  w = mundo(); r = await w.ia(['não vou poder ir']); assert.ok(!w.cancelou()); assert.equal(r.tipo, A.TIPO_CANCELAR);
  w = mundo(); await w.ia(['pode desmarcar pra mim']); assert.ok(w.cancelou());
  assert.match(A.textoConfirmado('Paulo', { inicio: '2026-12-29T12:00:00Z', meet_url: 'https://sala.teste/1', meet_space: 's', email: 'a@b.c', estado: 'confirmada' }, AG), /transcrita/);
}

// Resultado da reunião.
{
  const AG = Date.parse('2026-12-28T20:30:00Z'); const av = []; let livre = true; let url = '';
  const sb = async (m, p) => { if (m === 'GET') { url = decodeURIComponent(p); return [{ id: 7, nome: 'Ana', inicio: '2026-12-28T19:00:00Z', reservado_em: 'x' }]; } const ok = livre; livre = false; return ok ? [{ id: 7 }] : []; };
  const d = { avisar: async (_s, a) => av.push(a) };
  assert.deepEqual(await A.pedirResultado({ sb, agoraMs: AG, d }), { agenda_pediu_resultado: 1 }); assert.deepEqual(await A.pedirResultado({ sb, agoraMs: AG, d }), {}); assert.equal(av.length, 1);
  assert.match(url, /inicio=lte\.2026-12-28T19:00:00/, 'meia hora depois do fim (reunião de 1 h)');
  assert.equal(montarHorario({ id: 1, inicio: 'x', reservado_em: 'x', resultado: 'fechou', estado: 'confirmada' }).resultado, 'fechou');
}
console.log('ok    wa-protecoes');
