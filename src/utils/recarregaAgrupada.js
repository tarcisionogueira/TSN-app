/**
 * Junta rajadas de eventos do Realtime numa recarga só (15/12). Cada mensagem de um lote mexe em `chamados`, e cada aba
 * aberta recarregava a fila INTEIRA a cada evento: 4.354 consultas em 9 minutos, de 2 máquinas, e o banco caiu no meio da
 * palestra. O primeiro evento recarrega em 0,4 s; os seguintes, no máximo uma vez a cada `intervaloMs`.
 */
export function recarregaAgrupada(fn, intervaloMs = 8000, primeiraMs = 400) {
  let timer = null; let ultima = 0;
  const pedir = () => {
    if (timer) return;
    const espera = Math.max(primeiraMs, ultima + intervaloMs - Date.now());
    timer = setTimeout(() => { timer = null; ultima = Date.now(); fn(); }, espera);
  };
  pedir.cancelar = () => { clearTimeout(timer); timer = null; };
  return pedir;
}
