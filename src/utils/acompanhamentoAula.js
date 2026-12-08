/**
 * ACOMPANHAMENTO REAL DA AULA (08/12, PPA7D) — junta os TRECHOS que tocaram e manda ao servidor.
 *
 * O player avisa o tempo atual a cada ~250 ms. Dois avisos seguidos com avanço pequeno (até 3 s,
 * cobre velocidade 2x e aviso atrasado) viram um trecho assistido. Avanço maior ou para trás é PULO
 * (arrastar a barra): não conta. Quem soma, une e decide a situação é o servidor
 * (`aula_registrar_trechos`, regra `curso.assistir_corretamente`); aqui só se coleta.
 *
 * Envio a cada ~10 s, e também ao pausar, ao terminar e quando a aba some (troca de aba/fechar).
 * Falha de rede NÃO perde o trecho: ele volta para a fila e vai no próximo envio. Recusa do servidor
 * (`ok:false`, lote acima do tempo decorrido) descarta o lote — reenviar daria a mesma recusa.
 */
import { supabase } from './supabase';

const SALTO_MAX_SEG = 3;
const INTERVALO_MS = 10000;

/** Une trechos [[a,b],...] sobrepostos ou encostados (tolerância de 1 s). Puro, testável. */
export function unirTrechos(lista) {
  const ord = (lista || []).filter((t) => Array.isArray(t) && t[1] > t[0]).map((t) => [t[0], t[1]]).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const t of ord) {
    const ult = out[out.length - 1];
    if (ult && t[0] <= ult[1] + 1) ult[1] = Math.max(ult[1], t[1]);
    else out.push(t);
  }
  return out.map(([a, b]) => [Math.round(a * 10) / 10, Math.round(b * 10) / 10]);
}

/**
 * Cria o coletor de uma aula. `aoResultado(r)` recebe a resposta do servidor
 * ({ ok, pct, situacao, concluida }) a cada envio aceito.
 */
export function criarAcompanhamento(aulaId, aoResultado) {
  let ultimo = null;          // último tempo visto (s)
  let duracao = 0;
  let pendentes = [];         // trechos ainda não enviados
  let fimPendente = false;
  let enviando = false;
  let encerrado = false;

  async function enviar() {
    if (enviando || !aulaId || duracao < 1) return;
    if (!pendentes.length && !fimPendente) return;
    const lote = unirTrechos(pendentes);
    const fim = fimPendente;
    pendentes = []; fimPendente = false; enviando = true;
    try {
      const { data, error } = await supabase.rpc('aula_registrar_trechos', {
        p_aula: aulaId, p_trechos: lote, p_duracao: Math.round(duracao * 10) / 10, p_chegou_fim: fim,
      });
      if (error) throw error;
      if (data?.ok === false) console.warn('[aula] lote recusado pelo servidor:', data.motivo);
      else aoResultado?.(data);
    } catch (e) {
      // Não consegui GRAVAR ≠ não assisti: devolve à fila para o próximo envio.
      console.error('[aula] não consegui registrar o progresso:', e?.message || e);
      pendentes = lote.concat(pendentes);
      fimPendente = fimPendente || fim;
    } finally {
      enviando = false;
    }
  }

  const timer = setInterval(enviar, INTERVALO_MS);
  const aoSumir = () => { if (document.visibilityState === 'hidden') enviar(); };
  document.addEventListener('visibilitychange', aoSumir);

  return {
    /** Tempo atual informado pelo player. */
    tempo(seg, dur) {
      if (encerrado || !Number.isFinite(seg)) return;
      if (Number.isFinite(dur) && dur > 0) duracao = dur;
      if (ultimo != null) {
        const d = seg - ultimo;
        if (d > 0 && d <= SALTO_MAX_SEG) pendentes.push([ultimo, seg]);
      }
      ultimo = seg;
      if (duracao > 0 && seg >= duracao - 2) fimPendente = true;
    },
    pausou() { enviar(); },
    terminou() { fimPendente = true; enviar(); },
    encerrar() {
      encerrado = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', aoSumir);
      enviar();
    },
  };
}
