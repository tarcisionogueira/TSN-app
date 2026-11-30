// AJUSTES DO CHROMIUM NO CELULAR (30/11). No Termux (Android) o Chromium sem estes argumentos abre, mas a navegação
// para páginas pesadas aborta (net::ERR_ABORTED: HASTA /leiloes na 1ª simulação do celular), porque o processo de
// renderização separado e a memória compartilhada do Linux de PC não existem do mesmo jeito no Android. Com eles, o
// teste do celular (scripts/testes/navegador-celular.mjs) abriu HASTA, PW e VENDASGOV com conteúdo.
// Fora do Android não muda nada: o PC e o GitHub Actions seguem com os argumentos de sempre.
export const NO_CELULAR = process.platform === 'android';
const EXTRAS = ['--disable-gpu', '--disable-dev-shm-usage', '--no-zygote', '--single-process'];

export function argsNavegador(args = []) {
  if (!NO_CELULAR) return args;
  return [...args, ...EXTRAS.filter((a) => !args.includes(a))];
}
