// Ligação gravada → transcrição → áudio apagado → resumo e dossiê (api/_wa-ligacao-resumo.js). Sem rede.
import assert from 'node:assert/strict';
import { acaoDaGravacao, lerResumo, processarGravacao, gravarDossieDaLigacao, textoUltimaLigacao, caminhoGravacao } from '../../api/_wa-ligacao-resumo.js';

const ID = '00000000-0000-4000-8000-000000000001';
const agora = Date.parse('2026-12-15T15:00:00Z');
const ha = (min) => new Date(agora - min * 60000).toISOString();
const g = (s, min, n = 0, path = 'x') => acaoDaGravacao({ gravacao_status: s, gravacao_em: ha(min), gravacao_tentativas: n, gravacao_path: path, criado_em: ha(min) }, agora);
assert.equal(g('pendente', 0), 'processar');
assert.equal(g('pendente', 6, 2), null, 'espera dobra a cada falha');
assert.equal(g('pendente', 11, 2), 'processar');
assert.equal(g('processando', 5), null);
assert.equal(g('processando', 11, 1), 'processar', 'rodada que morreu no meio');
assert.equal(g('pronta', 1), 'apagar', 'texto pronto e áudio ainda guardado: apaga');
assert.equal(g('pronta', 1, 1, null), null);
assert.equal(caminhoGravacao(ID, 'audio/mp4'), `whatsapp-ligacao/${ID}.m4a`);

const r = lerResumo('```json\n{"resumo":"Busca casa em Santos.","objecoes":["medo de imóvel ocupado"],"proximo_passo":"","dossie":"objetivo=uso_proprio; cidades=Santos/SP; capital=muito"}\n```');
assert.deepEqual(r.dossie, { objetivo: 'uso_proprio', cidades: [{ cidade: 'Santos', uf: 'SP', raio_km: 50 }] }, 'fora do vocabulário não entra');
assert.equal(r.proximo_passo, null);
assert.throws(() => lerResumo('{"resumo":""}'));
assert.throws(() => lerResumo('não sei'));

/** Banco de uma linha só: guarda a ligação e a ordem das ações. */
function cena(linha, over = {}) {
  const l = { id: ID, telefone: '5511999990000', criado_em: new Date().toISOString(), gravacao_status: 'pendente', gravacao_path: 'whatsapp-ligacao/a.webm', gravacao_em: new Date().toISOString(), gravacao_tentativas: 0, transcricao: null, resumo: null, ...linha };
  const ordem = [];
  const sb = async (m, _p, corpo) => { if (m === 'GET') return [{ ...l }]; Object.assign(l, corpo); ordem.push(Object.keys(corpo).join('+')); return [{ id: ID }]; };
  const deps = {
    baixar: async () => Buffer.alloc(9000), transcrever: async () => 'EQUIPE: Olá\nPESSOA: Quero uma casa em Santos', resumir: async () => r,
    apagar: async () => { ordem.push('APAGOU'); }, dossie: async (_s, _t, d) => { ordem.push('DOSSIE'); l.d = d; }, ...over,
  };
  return { l, ordem, sb, deps };
}
const erro = console.error; console.error = () => {};
let c = cena();
assert.equal(await processarGravacao(c.sb, ID, c.deps), 'pronta');
assert.ok(c.ordem.indexOf('transcricao') < c.ordem.indexOf('APAGOU'), 'grava o texto antes de apagar o áudio');
assert.equal(c.l.gravacao_path, null);
assert.equal(c.l.resumo.dossie, undefined, 'o dossiê vai para o perfil, não fica duplicado no resumo');
assert.ok(c.l.d.cidades);

// Resumo falhou: o áudio já foi embora, a transcrição ficou, e a rodada seguinte não transcreve de novo.
c = cena({}, { resumir: async () => { throw new Error('IA fora'); } });
assert.equal(await processarGravacao(c.sb, ID, c.deps), 'pendente');
assert.ok(c.l.transcricao && !c.l.gravacao_path);
c.l.gravacao_em = new Date(Date.now() - 6 * 60000).toISOString();
assert.equal(await processarGravacao(c.sb, ID, { ...c.deps, resumir: async () => r, transcrever: () => assert.fail('transcreveu duas vezes') }), 'pronta');

// Transcrição falhou: mantém o áudio para tentar de novo, mas nunca além de 24 h.
const ruim = { transcrever: async () => { throw new Error('Gemini HTTP 429'); } };
c = cena({}, ruim);
assert.equal(await processarGravacao(c.sb, ID, c.deps), 'pendente');
assert.ok(c.l.gravacao_path && !c.ordem.includes('APAGOU'));
c = cena({ criado_em: new Date(Date.now() - 25 * 3600000).toISOString() }, ruim);
assert.equal(await processarGravacao(c.sb, ID, c.deps), 'falhou');
assert.ok(c.ordem.includes('APAGOU'), 'passou de 24 h: apaga mesmo sem texto');

// Outra rodada já pegou.
c = cena({}, { transcrever: () => assert.fail('duas rodadas na mesma gravação') });
assert.equal(await processarGravacao(async (m, p, b) => (m === 'GET' ? c.sb(m, p, b) : []), ID, c.deps), 'processando');
console.error = erro;

// O que a pessoa marcou na triagem continua valendo; a cidade nova soma.
const gravado = [];
await gravarDossieDaLigacao(async (m, p, b) => {
  if (m === 'PATCH') { gravado.push([p.split('?')[0], b]); return [{ id: 'u' }]; }
  return p.startsWith('wa_conversas') ? [{ user_id: 'u', dossie: null }] : [{ perfil_investidor: 'revenda', cidades_interesse: [] }];
}, '5511999990000', r.dossie);
assert.equal(gravado[0][0], 'perfis');
assert.equal(gravado[0][1].perfil_investidor, undefined);
assert.equal(gravado[0][1].cidades_interesse[0].cidade, 'Santos');

assert.equal(await textoUltimaLigacao(async () => [], '55'), '');
assert.match(await textoUltimaLigacao(async () => [{ criado_em: ha(10), resumo: { resumo: 'Busca casa.', objecoes: [], proximo_passo: 'Enviar lotes' } }], '55'), /Busca casa\.\nCombinado: Enviar lotes/);
console.log('ok — ligação gravada: texto antes de apagar, 24 h no máximo, triagem preservada');
