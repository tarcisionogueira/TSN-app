/**
 * GRUPOS DE ROTINAS (23/12, pedido do dono: sair do teto de 100 crons da Vercel sem perder eficiência).
 *
 * Um agendamento chama /api/grupo-cron?grupo=<nome>, que dispara estas rotas em fila. Cada rota continua sendo a SUA
 * função, com o seu tempo máximo e os seus logs; o grupo só economiza agendamento.
 * Entra aqui: limpeza, conferência e aviso interno, sem hora exata. NÃO entra: dinheiro, resposta a cliente e o que roda
 * mais de uma vez por dia. Máximo de 5 rotas por dia em cada grupo (55 s de espera por rota, 300 s no total).
 *
 * `quando` recebe { semana (0 = domingo), dia } em UTC; sem ele, roda todo dia. `npm run verificar:padroes` confere tudo isto.
 */
export const GRUPOS = {
  madrugada: [
    { rota: 'limpar-analises-cron' },
    { rota: 'limpar-eventos-cron' },
    { rota: 'limpar-fotos-orfas-cron' },
    { rota: 'limpar-imoveis-stale-cron' },
  ],
  periodicas: [
    { rota: 'backfill-mp-pagamentos-cron', quando: ({ semana }) => semana === 0 },
    { rota: 'regeocod-imprecisos', quando: ({ semana }) => semana === 0 },
    { rota: 'seguranca-auditoria-cron', quando: ({ semana }) => semana === 1 },
    { rota: 'onr-health', quando: ({ semana }) => semana === 1 },
    { rota: 'moderador-cron', quando: ({ semana }) => semana === 1 },
    { rota: 'pj-revalidacao-cron', quando: ({ dia }) => dia === 1 },
    { rota: 'ranks-recalc-cron', quando: ({ dia }) => dia === 1 },
  ],
  manha: [
    { rota: 'monitor-dados-cron' },
    { rota: 'adotar-orfaos-cron' },
    { rota: 'ig-token-cron' },
  ],
  avisos: [
    { rota: 'saldo-disponivel-aviso-cron' },
    { rota: 'aviso-cortesia-vencendo-cron' },
    { rota: 'juridico-lembretes-cron', quando: ({ semana }) => semana >= 1 && semana <= 5 },
    { rota: 'contabilidade-mensal-cron', quando: ({ dia }) => dia <= 5 },
  ],
};

export function rotasDoDia(grupo, data = new Date()) {
  const quando = { semana: data.getUTCDay(), dia: data.getUTCDate() };
  return (GRUPOS[grupo] || []).filter((r) => !r.quando || r.quando(quando)).map((r) => r.rota);
}
