#!/usr/bin/env node
/**
 * TESTE — `planejarAlvo` do motor (orçamento de releitura). 29/08
 *
 * POR QUE ESTE ARQUIVO EXISTE: a conta que ele exercita decide GASTO. Um off-by-one em
 * `iReleitura` faz o guard "releitura nunca paga" mirar no lote errado; um erro no `folga`
 * estoura o teto por fonte; um `sort` instável faz o acervo reler sempre os mesmos e nunca
 * ciclar. Nada disso quebra o build, aparece em lint, nem falha o run — sai um número
 * plausível e mais caro. É a forma nº 10 aplicada a orçamento.
 *
 * Roda em seco, sem rede e sem banco. `npm run testar:motor`
 */
// Importa a função de PRODUÇÃO — um teste com cópia da lógica mede a cópia.
import { planejarAlvo } from '../lib/motor/runner.mjs';

const AGORA = Date.parse('2026-08-29T22:00:00Z');
const dia = (n) => new Date(AGORA + n * 864e5).toISOString().slice(0, 10);
const chaveDe = (u) => `f_${u}`;
const metaDe = (defs) => new Map(defs.map(d => [`f_${d.u}`,
  { fonte_id: `f_${d.u}`, atualizado_em: d.tocado, data_fim: d.fim ?? null, ativo: d.ativo !== false,
    link_foto: d.foto ? 'https://x/y.jpg' : null }]));

let falhas = 0;
const eq = (nome, a, b) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) falhas++;
  console.log(`${ok ? '✓' : '✗ FALHOU'} ${nome}${ok ? '' : `\n     obtido: ${JSON.stringify(a)}\n   esperado: ${JSON.stringify(b)}`}`);
};

// 1) Fonte NUNCA coletada — comportamento antigo, nenhuma releitura
{
  const r = planejarAlvo({ urls: ['a','b','c'], meta: new Map(), chaveDe, maxLotes: 40, agora: AGORA });
  eq('fonte nova: alvo = novos, releitura vazia', [r.alvo, r.releitura, r.iReleitura], [['a','b','c'], [], 3]);
}
// 2) Coletada, poucos novos — a SOBRA vira releitura, sem passar do teto
{
  const meta = metaDe([{u:'b',tocado:'2026-08-25T00:00:00Z'},{u:'c',tocado:'2026-08-20T00:00:00Z'}]);
  const r = planejarAlvo({ urls: ['a','b','c'], meta, chaveDe, maxLotes: 3, agora: AGORA });
  eq('sobra vira releitura (mais velho primeiro)', [r.alvo, r.iReleitura], [['a','c','b'], 1]);
}
// 3) Novos ENCHEM o teto — releitura zero, novo nunca perde vaga
{
  const meta = metaDe([{u:'x',tocado:'2026-01-01T00:00:00Z'}]);
  const r = planejarAlvo({ urls: ['a','b','c','x'], meta, chaveDe, maxLotes: 2, agora: AGORA });
  eq('novos enchem o teto: 0 releitura', [r.alvo, r.releitura, r.iReleitura], [['a','b'], [], 2]);
}
// 4) O teto TOTAL nunca é ultrapassado
{
  const meta = metaDe(Array.from({length: 100}, (_, i) => ({ u: `k${i}`, tocado: '2026-08-01T00:00:00Z' })));
  const urls = ['n1','n2', ...Array.from({length:100},(_,i)=>`k${i}`)];
  const r = planejarAlvo({ urls, meta, chaveDe, maxLotes: 40, agora: AGORA });
  eq('teto respeitado (2 novos + 38 releitura = 40)', [r.alvo.length, r.releitura.length, r.iReleitura], [40, 38, 2]);
}
// 5) maxRefresh: 0 desliga a releitura na fonte
{
  const meta = metaDe([{u:'b',tocado:'2026-08-01T00:00:00Z'}]);
  const r = planejarAlvo({ urls: ['a','b'], meta, chaveDe, maxLotes: 40, maxRefresh: 0, agora: AGORA });
  eq('maxRefresh:0 desliga', [r.alvo, r.releitura], [['a'], []]);
}
// 6) PRAÇA IMINENTE passa na frente do mais velho
{
  const meta = metaDe([
    { u: 'velho_longe',   tocado: '2026-01-01T00:00:00Z', fim: dia(90) },
    { u: 'novo_iminente', tocado: '2026-08-29T00:00:00Z', fim: dia(5)  },
  ]);
  const r = planejarAlvo({ urls: ['velho_longe','novo_iminente'], meta, chaveDe, maxLotes: 1, agora: AGORA });
  eq('praça iminente antes do mais velho', r.releitura, ['novo_iminente']);
}
// 7) Lote INATIVO não volta pela releitura
{
  const meta = metaDe([{ u:'morto', tocado:'2026-01-01T00:00:00Z', ativo:false }, { u:'vivo', tocado:'2026-08-01T00:00:00Z' }]);
  const r = planejarAlvo({ urls: ['morto','vivo'], meta, chaveDe, maxLotes: 40, agora: AGORA });
  eq('inativo fora da releitura', r.releitura, ['vivo']);
}
// 8) Determinístico: mesma entrada, mesma saída (senão o acervo nunca cicla)
{
  const meta = metaDe([{u:'a',tocado:'2026-08-01T00:00:00Z'},{u:'b',tocado:'2026-08-01T00:00:00Z'}]);
  const um = planejarAlvo({ urls:['a','b'], meta, chaveDe, maxLotes: 1, agora: AGORA });
  const dois = planejarAlvo({ urls:['b','a'], meta, chaveDe, maxLotes: 1, agora: AGORA });
  eq('empate de data desempata estável', um.releitura, dois.releitura);
}

// 9) SEM FOTO fura a fila do mais-velho (achado 14/09: GIORDANOLEILOES 47% sem foto porque um
//    lote que falha em pegar a foto ainda "envelhece" normal e nunca é priorizado de volta)
{
  const meta = metaDe([
    { u: 'velho_com_foto', tocado: '2026-01-01T00:00:00Z', foto: true },
    { u: 'novo_sem_foto',  tocado: '2026-08-29T00:00:00Z', foto: false },
  ]);
  const r = planejarAlvo({ urls: ['velho_com_foto','novo_sem_foto'], meta, chaveDe, maxLotes: 1, agora: AGORA });
  eq('sem foto (mesmo mais novo) fura a fila do mais velho', r.releitura, ['novo_sem_foto']);
}
// 10) O TETO do furo-de-fila não deixa uma fonte 100% sem foto sequestrar a releitura inteira —
//     além do teto, volta a valer a ordem normal (mais velho primeiro)
{
  const semFoto = Array.from({ length: 20 }, (_, i) => ({ u: `sf${i}`, tocado: '2026-08-01T00:00:00Z', foto: false }));
  const comFotoVelho = { u: 'com_foto_bem_velho', tocado: '2026-01-01T00:00:00Z', foto: true };
  const meta = metaDe([...semFoto, comFotoVelho]);
  const urls = [...semFoto.map(d => d.u), comFotoVelho.u];
  const r = planejarAlvo({ urls, meta, chaveDe, maxLotes: 21, agora: AGORA });
  // 20 sem-foto > teto de 15 furam a fila; o mais velho com foto (fora do teto) ainda entra
  // antes dos 5 sem-foto que sobraram do lado de fora do furo.
  const semFotoNaFrente = r.releitura.slice(0, 15).every(u => u.startsWith('sf'));
  eq('teto do furo respeitado (15 sem-foto na frente, resto some pela ordem normal)', semFotoNaFrente, true);
  eq('mais velho com foto entra antes do resto de sem-foto que ficou de fora do teto',
    r.releitura[15], 'com_foto_bem_velho');
}

// 11) #238 (20/10): lote RECUSADO há pouco (nunca gravado) não ocupa vaga de novo — o teto vai para o
//     ainda não lido. Antes, os ~20 recusados do EMILIOMATOS voltavam na frente toda semana.
{
  const r = planejarAlvo({ urls: ['rec1','rec2','novo1','novo2'], meta: new Map(), chaveDe, maxLotes: 2,
    recusados: new Set(['f_rec1','f_rec2']), agora: AGORA });
  eq('recusado recente sai da fila de novos', r.alvo, ['novo1','novo2']);
}

// 12) #358 (24/10): FOME. Praça iminente sem limite matava de fome a praça longe — JELEILOES tinha 47 iminentes
//     contra 40 vagas, e os lotes com praça a 45+ dias (41785, aberto para lances) ficavam sem leitura nenhuma.
//     Lote sem leitura há 3+ dias entra na frente, do mais velho, até METADE da releitura.
{
  const imin = Array.from({ length: 47 }, (_, i) => ({ u: `im${String(i).padStart(2, '0')}`, tocado: '2026-08-28T12:00:00Z', fim: dia(10), foto: true }));
  const longe = Array.from({ length: 30 }, (_, i) => ({ u: `lg${String(i).padStart(2, '0')}`, tocado: '2026-08-10T12:00:00Z', fim: dia(45), foto: true }));
  const meta = metaDe([...imin, ...longe]);
  const r = planejarAlvo({ urls: [...imin, ...longe].map(d => d.u), meta, chaveDe, maxLotes: 40, agora: AGORA });
  eq('fome: 20 vagas (metade) para a praça longe parada há 19 dias', r.releitura.filter(u => u.startsWith('lg')).length, 20);
  eq('fome: a outra metade segue com a iminente', r.releitura.filter(u => u.startsWith('im')).length, 20);
  // Iminente lida ontem não é faminta: sem ninguém parado há 3+ dias, a ordem de sempre fica intacta.
  const meta2 = metaDe([...imin, ...longe.map(d => ({ ...d, tocado: '2026-08-28T12:00:00Z' }))]);
  const r2 = planejarAlvo({ urls: [...imin, ...longe].map(d => d.u), meta: meta2, chaveDe, maxLotes: 40, agora: AGORA });
  eq('sem fome: 40 iminentes, como antes', r2.releitura.every(u => u.startsWith('im')), true);
}

// 13) #428 (15/11): `sumiu_da_fonte` que reaparece no catálogo volta à fila (antes: nem novo, nem releitura, para sempre
// desligado). Outros motivos de desligamento continuam fora.
{
  const meta = metaDe([{u:'vivo',tocado:'2026-08-28T00:00:00Z'},{u:'sumiu',tocado:'2026-08-20T00:00:00Z',ativo:false},{u:'gemeo',tocado:'2026-08-20T00:00:00Z',ativo:false}]);
  meta.get('f_sumiu').suprimido_motivo = 'sumiu_da_fonte';
  meta.get('f_gemeo').suprimido_motivo = 'gemeo_hasta';
  const r = planejarAlvo({ urls: ['novo','vivo','sumiu','gemeo'], meta, chaveDe, maxLotes: 10, agora: AGORA });
  eq('sumiu_da_fonte que voltou entra com os novos (na frente); gêmeo não', [r.novos, r.voltaram, r.alvo], [['sumiu','novo'], ['sumiu'], ['sumiu','novo','vivo']]);
  // 02/12 (#534, KLEILOES "novos 102 (10 voltaram) · processando 80"): com mais novos que o teto, o que voltou é lido
  // primeiro. No fim da fila ele nunca chegava a ser lido e seguia desligado com a praça aberta.
  const muitos = Array.from({ length: 5 }, (_, i) => `n${i}`);
  const r2 = planejarAlvo({ urls: [...muitos, 'sumiu'], meta, chaveDe, maxLotes: 3, agora: AGORA });
  eq('teto menor que os novos: o que voltou entra no alvo', r2.alvo.includes('sumiu') && r2.alvo[0] === 'sumiu', true);
}

// 14) #505 (17/11): lote cuja 1ª praça venceu há pouco e que NÃO foi relido desde então fura a fila (até metade do teto),
// antes do sem-foto e do mais velho. Relido depois da praça, praça antiga (> 3 dias) ou futura: ordem de sempre.
{
  // AGORA = 29/08 22:00 UTC (19:00 em Brasília). Praça de 28/08 venceu às 23:59 de 28/08 (BRT).
  const meta = metaDe([
    {u:'velho', tocado:'2026-08-01T00:00:00Z', foto:true},
    {u:'transicao', tocado:'2026-08-27T00:00:00Z', foto:true},          // praça 28/08, último toque antes dela
    {u:'jaRelido', tocado:'2026-08-29T12:00:00Z', foto:true},           // praça 28/08, relido depois
    {u:'antiga', tocado:'2026-08-02T00:00:00Z', foto:true},             // praça 20/08: fora da janela de 3 dias
    {u:'futura', tocado:'2026-08-03T00:00:00Z', foto:true},             // praça 05/09
  ]);
  meta.get('f_transicao').data_leilao = '2026-08-28';
  meta.get('f_jaRelido').data_leilao = '2026-08-28';
  meta.get('f_antiga').data_leilao = '2026-08-20';
  meta.get('f_futura').data_leilao = '2026-09-05';
  const r = planejarAlvo({ urls: ['velho','transicao','jaRelido','antiga','futura'], meta, chaveDe, maxLotes: 2, maxRefresh: 2, agora: AGORA });
  eq('transição de praça vai para a frente da releitura', r.releitura[0], 'transicao');
  eq('com teto 2, só 1 vaga de transição; a outra segue a ordem de sempre (mais velho)', r.releitura, ['transicao','velho']);
  const sem = planejarAlvo({ urls: ['velho','jaRelido','antiga','futura'], meta, chaveDe, maxLotes: 2, maxRefresh: 2, agora: AGORA });
  eq('sem lote em transição: ordem idêntica à de antes', sem.releitura, ['velho','antiga']);
}

// 15) REMARCADO (24/12): praça vencida que o site continua listando é relida — só ela, no fim e nunca como lote novo
{
  const meta = metaDe([{u:'ativo',tocado:'2026-08-28T00:00:00Z',foto:1},{u:'venceu',tocado:'2026-08-10T00:00:00Z',ativo:false},
    {u:'recente',tocado:'2026-08-28T00:00:00Z',ativo:false},{u:'gemeo',tocado:'2026-08-01T00:00:00Z',ativo:false},{u:'lembrado',tocado:'2026-08-01T00:00:00Z',ativo:false}]);
  for (const u of ['venceu','recente','lembrado']) meta.get(`f_${u}`).suprimido_motivo = 'praca_vencida';
  meta.get('f_gemeo').suprimido_motivo = 'gemeo_entre_leiloeiros';
  const urls = ['ativo','venceu','recente','gemeo','lembrado'], recusados = new Set(['f_lembrado']);
  const r = planejarAlvo({ urls, meta, chaveDe, maxLotes: 8, agora: AGORA, recusados });
  eq('remarcado: só o vencido há dias, fora da memória de recusa', [r.remarcados, r.releitura, r.novos, r.iReleitura], [['venceu'], ['ativo','venceu'], [], 0]);
  const cheio = planejarAlvo({ urls, meta, chaveDe, maxLotes: 1, agora: AGORA, recusados });
  eq('sem folga, o ativo tem a vaga e o teto não estoura', cheio.releitura, ['ativo']);
}

console.log(falhas ? `\n${falhas} FALHA(S)` : '\n15/15 cenários passam');
process.exit(falhas ? 1 : 0);
