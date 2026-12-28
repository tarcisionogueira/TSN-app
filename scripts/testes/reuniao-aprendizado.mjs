// Reunião da Assessoria → IA do WhatsApp (23/12): análise, ficha, repetição em falha e o que NÃO pode vazar para a lição.
import assert from 'node:assert/strict';
import { analisarReunioesPendentes, lerAnalise, textoReunioesParaSupervisor, textoUltimaReuniao } from '../../api/_reuniao-aprendizado.js';
import { textoUltimaLigacao } from '../../api/_wa-ligacao-resumo.js';

const BRUTO = '```json\n' + JSON.stringify({ resumo: 'Fulana quer casa para alugar.', quer_comprar: 'casa para renda', objecoes: ['medo de ocupação', null], interesse: 'QUENTE', proximo_passo: 'enviar lotes', licao: 'Perguntar do medo de ocupação.', emocao: 'null', dossie: 'objetivo=locacao; capital_valor=300 mil; inventada=x' }) + '\n```';
const lida = lerAnalise(BRUTO);
assert.equal(lida.analise.interesse, 'quente');
assert.deepEqual(lida.analise.objecoes, ['medo de ocupação']);
assert.equal(lida.analise.emocao, null);
assert.deepEqual(lida.dossie, { objetivo: 'locacao', capital_valor: 300000 });
assert.throws(() => lerAnalise('{"licao":"x"}'), /sem resumo/);

function banco({ transcricoes, agenda = [], conversas = [] }) {
  const patches = [];
  const sb = async (metodo, path, body) => {
    if (metodo === 'PATCH') { patches.push([path, body]); return null; }
    if (path.startsWith('transcricoes_reuniao')) return transcricoes;
    if (path.startsWith('agenda_avaliacao')) return agenda;
    if (path.startsWith('wa_conversas')) return conversas;
    throw new Error(`rota não prevista: ${path}`);
  };
  return { sb, patches };
}
const LONGA = 'Cliente: quero comprar uma casa para alugar. '.repeat(20);

// 1. Grava análise e ficha na conversa certa: mesmo final, outro DDD não serve; com/sem 55 e 9º dígito serve.
{
  const { sb, patches } = banco({ transcricoes: [{ id: 'a', origem: 'avaliacao', transcricao: LONGA, meet_space: 'spaces/x' }], agenda: [{ nome: 'Fulana', telefone: '71900001111' }],
    conversas: [{ telefone: '5511900001111' }, { telefone: '557100001111' }] });
  const fichas = [];
  const p = await analisarReunioesPendentes(sb, { analisar: async () => lida, gravarDossie: async (_s, tel, d) => fichas.push([tel, d]) });
  assert.equal(p.analisadas, 1);
  assert.deepEqual(fichas, [['557100001111', lida.dossie]]);
  assert.equal(patches[0][1].analise_status, 'pronta'); assert.equal(patches[0][1].telefone, '557100001111');
}
// 1b. Reunião com analista: a pessoa vem do caso e o dossiê vai para a conta dela, mesmo sem conversa no WhatsApp.
{
  const patches = []; const contas = [];
  const sb = async (m, path, body) => {
    if (m === 'PATCH') { patches.push(body); return null; }
    if (path.startsWith('transcricoes_reuniao')) return [{ id: 'd', origem: 'analista', ref_id: 'caso1:2', transcricao: LONGA }];
    if (path.startsWith('casos?id=eq.caso1&')) return [{ cliente_id: 'u1' }];
    if (path.startsWith('perfis?id=eq.u1&')) return [{ nome: 'Fulana', telefone: '71900001111' }];
    if (path.startsWith('wa_conversas')) return [];
    throw new Error(`rota não prevista: ${path}`);
  };
  const p = await analisarReunioesPendentes(sb, { analisar: async () => lida, gravarDossie: async () => { throw new Error('não era por aqui'); }, gravarNoPerfil: async (_s, id, d) => contas.push([id, d]) });
  assert.equal(p.analisadas, 1); assert.deepEqual(contas, [['u1', lida.dossie]]); assert.equal(patches[0].telefone, '71900001111');
}
// 2. Teste de sala não vira aprendizado e não gasta IA.
{
  const { sb, patches } = banco({ transcricoes: [{ id: 'b', transcricao: 'alô, testando' }] });
  assert.equal((await analisarReunioesPendentes(sb, { analisar: async () => { throw new Error('não era para chamar'); } })).curtas, 1);
  assert.equal(patches[0][1].analise_status, 'curta');
}
// 3. IA fora: fica pendente com o motivo; na 5ª, vira falha visível.
for (const [antes, status] of [[0, 'pendente'], [4, 'falhou']]) {
  const { sb, patches } = banco({ transcricoes: [{ id: 'c', transcricao: LONGA, analise_tentativas: antes }] });
  assert.equal((await analisarReunioesPendentes(sb, { analisar: async () => { throw new Error('IA fora'); } })).falhas, 1);
  assert.deepEqual(patches[0][1], { analise_tentativas: antes + 1, analise_erro: 'IA fora', analise_status: status });
}
// 4. O supervisor não recebe resumo nem combinado (podem citar a pessoa).
const sup = textoReunioesParaSupervisor([{ analise: lida.analise }, { analise: null }]);
assert.match(sup, /casa para renda/); assert.doesNotMatch(sup, /Fulana|enviar lotes/);
// 5. A IA do WhatsApp recebe a reunião junto com a ligação; leitura da reunião falhando não derruba a ligação.
const sbTexto = async (_m, path) => (path.startsWith('transcricoes') ? [{ telefone: '5571900001111', created_at: '2026-12-23T19:00:00Z', analise: lida.analise }] : []);
assert.match(await textoUltimaReuniao(sbTexto, '557100001111'), /ÚLTIMA REUNIÃO[\s\S]*casa para renda[\s\S]*enviar lotes/);
assert.equal(await textoUltimaReuniao(sbTexto, '551100001111'), '');
const sbFalha = async (_m, path) => { if (path.startsWith('transcricoes')) throw new Error('fora'); return [{ criado_em: '2026-12-20T12:00:00Z', resumo: { resumo: 'Busca casa.' } }]; };
assert.match(await textoUltimaLigacao(sbFalha, '557100001111'), /Busca casa/);
console.log('reuniao-aprendizado: ok');
// 6. A grade da equipe: situação de cada horário e da transcrição.
const { montarHorario } = await import('../../api/agenda-reunioes.js');
const linha = { id: 1, inicio: '2026-12-28T12:00:00Z', duracao_min: 60, ativo: true, reservado_em: null, nome: 'X', meet_url: 'fixo' };
assert.deepEqual(montarHorario(linha), { id: 1, inicio: linha.inicio, duracao_min: 60, situacao: 'livre' });
assert.equal(montarHorario({ ...linha, ativo: false }).situacao, 'bloqueado');
assert.equal(montarHorario({ ...linha, ativo: false }, { ocupadoPorAnalista: true }).situacao, 'analista');
const marcada = { ...linha, reservado_em: '2026-12-23T12:00:00Z', estado: 'confirmada', meet_space: 'spaces/x' };
assert.equal(montarHorario(marcada).transcricao, 'aguardando');
assert.equal(montarHorario({ ...marcada, meet_space: null }).transcricao, 'sem_sala');
assert.equal(montarHorario(marcada, { sala: { status: 'sem_transcricao', ultimo_erro: 'ninguém entrou na sala' } }).motivo, 'ninguém entrou na sala');
assert.equal(montarHorario(marcada, { transcricao: { analise_status: 'pronta', analise: { resumo: 'ok' } } }).transcricao, 'pronta');
// 28/12: reunião que o consultor não vê vira só "ocupado", sem nenhum dado da pessoa.
assert.deepEqual(montarHorario(marcada, { oculta: true, chamadoId: 'x' }), { id: marcada.id, inicio: marcada.inicio, duracao_min: marcada.duracao_min, situacao: 'ocupado' });
const pedida = { ...marcada, confirmar_status: 'enviado', confirmar_enviado_em: '2026-12-27T12:00:00Z' };
assert.deepEqual([marcada, pedida, { ...pedida, presenca_em: 'x' }].map((a) => montarHorario(a).presenca), [null, 'sem_resposta', 'confirmou']);
assert.equal(montarHorario(pedida, { ultimaMsg: '2026-12-27T13:00:00Z' }).presenca, 'respondeu');
console.log('agenda-reunioes: ok');
