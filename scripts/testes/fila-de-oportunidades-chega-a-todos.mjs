/**
 * O e-mail de oportunidades chega a TODOS (29/12): a corrente antiga parava no 5º lote e 349 de 946
 * cadastros nunca eram alcançados. Simula os dias do cron com a fila REAL (`montarFila`), sem rede.
 */
import { montarFila, modoDeEnvio, ehPrioritario, vereditoFila, PADRAO } from '../../api/_cadencia.js';

let falhas = 0;
const ok = (c, m) => { if (c) console.log(`  ✓ ${m}`); else { falhas++; console.log(`  ✗ ${m}`); } };
const DIA = 86400000, T = Date.parse('2026-12-30T11:00:00Z');
const d = (n) => new Date(T - n * DIA).toISOString();
const P = (id, role, conta) => ({ id, role, created_at: d(conta) });

console.log('\nORDEM');
const perfis = [P('0', 'explorador', 90), P('a', 'explorador', 100), P('f', 'top2', 20), P('e', 'assessorado', 13), P('z', 'explorador', 0.5), P('x', 'explorador', 90), P('r', 'explorador', 90)];
const al = { 0: { ultimo_envio: d(30), ativo: true }, x: { ultimo_envio: d(60), ativo: false }, r: { ultimo_envio: d(3), ativo: true } };
const ids = montarFila(perfis, al, {}, PADRAO, { agora: T }).map((f) => f.id);
ok(ids.join() === 'f,e,a,0', `pagante e assessorado primeiro, depois quem espera há mais tempo (${ids})`);
ok(!ids.includes('x') && !ids.includes('z') && !ids.includes('r'), 'descadastrado, conta com menos de 24 h e quem recebeu há 3 dias ficam fora');
ok(!montarFila(perfis, al, {}, PADRAO, { agora: T, avaliados: new Set(['f']) }).some((f) => f.id === 'f'), 'quem já foi tratado hoje não volta à frente da fila');
const sab = Date.parse('2027-01-02T11:00:00Z');
ok(modoDeEnvio(P('p', 'top2', 90), { ultimo_envio: d(1) }, null, PADRAO, { agora: sab }) === 'imediato', 'pagante em dia: só alerta imediato');
ok(modoDeEnvio(P('p', 'top2', 90), { ultimo_envio: d(1) }, { imediatos_7d: 2 }, PADRAO, { agora: sab }) === null, 'pagante com 2 alertas na semana: nada');

console.log('\nBASE GRANDE: ninguém fica para trás');
const base = Array.from({ length: 2000 }, (_, i) => P(String(i).padStart(5, '0'), i > 1990 ? 'top2' : 'explorador', 40 + (i % 50)));
const estado = {}; let maxDia = 0, pagantesDia1 = 0;
for (let dia = 0; dia < 40; dia++) {
  const agora = T + dia * DIA, avaliados = new Set(); let gratis = 0;
  for (let rodada = 0; rodada < 10; rodada++) {
    let n = 0;
    for (const f of montarFila(base, estado, {}, PADRAO, { agora, avaliados }).slice(0, 120)) {
      if (n >= 40 || (!f.prioritario && gratis >= PADRAO.dose_gratuito_dia)) break; // ~40 cabem no tempo de uma rodada
      estado[f.id] = { ultimo_envio: new Date(agora).toISOString(), ativo: true }; avaliados.add(f.id); n++;
      if (f.prioritario) { if (!dia) pagantesDia1++; } else gratis++;
    }
  }
  maxDia = Math.max(maxDia, gratis);
}
ok(base.every((p) => estado[p.id]), 'os 2.000 receberam (a corrente antiga alcançava 600)');
ok(pagantesDia1 === base.filter(ehPrioritario).length, 'todos os pagantes no primeiro dia');
ok(maxDia <= PADRAO.dose_gratuito_dia, `dose diária respeitada (${maxDia})`);

console.log('\nA CHECAGEM DIÁRIA ACUSA PARADA NO MEIO');
const b = { enviados_hoje: 40, prioritarios_restantes: 0, gratuitos_restantes: 0, dose: 120, dose_atingida: false };
ok(vereditoFila(b).status === 'ok', 'fila no fim: ok');
ok(vereditoFila({ ...b, prioritarios_restantes: 1 }).status === 'erro', 'pagante sem ser tratado: erro');
ok(vereditoFila({ ...b, gratuitos_restantes: 349 }).status === 'erro', 'parou no meio (o caso de 28 e 29/12): erro');
ok(vereditoFila({ ...b, gratuitos_restantes: 100, dose_atingida: true }).status === 'ok', 'resto por causa da dose: ok');
ok(vereditoFila({ enviados: 0, lote: 120 }).status === 'aviso', 'rastro sem os números não vira ok');
ok(vereditoFila({ falha: 'x' }).status === 'erro', 'leitura que falhou: erro');

console.log(falhas ? `\n✗ ${falhas} falha(s)\n` : '\n✓ todos os casos passaram\n');
process.exit(falhas ? 1 : 0);
