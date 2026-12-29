// REVISTA BIDPRO — libera a edição do mês. Chamado 1×/dia pelo monitor-dados-cron: o projeto está no teto de 100 crons
// da Vercel (22/12: a 101ª derrubou o deploy), então rotina nova entra numa que já roda.
//
// As 12 edições já estão escritas no banco como rascunho, cada uma com `publica_em`. Quando a data chega (horário de
// Brasília), `revista_publicar_vencidas()` carimba os números do acervo nas páginas de raio-x e põe a edição no ar.
// Idempotente (`publicada_em`). Edição na data e INCOMPLETA não sai: vira alerta, não revista pela metade.
import { alertarErro } from './_error-alert.js';

export async function publicarRevista(sbUrl, sbKey) {
  let motivo = null;
  let saida = null;
  try {
    const r = await fetch(`${sbUrl}/rest/v1/rpc/revista_publicar_vencidas`, {
      method: 'POST',
      headers: { apikey: sbKey, Authorization: `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(45000), // as páginas de números levam ~10 s no banco (29/12)
    });
    const txt = await r.text();
    if (!r.ok) motivo = `HTTP ${r.status}: ${txt.slice(0, 300)}`;
    else {
      saida = JSON.parse(txt);
      if (saida?.incompletas?.length) motivo = `edição na data e incompleta: ${JSON.stringify(saida.incompletas)}`;
    }
  } catch (e) { motivo = String(e?.message || e); }
  if (motivo) {
    console.error('[revista] edição não liberada:', motivo);
    alertarErro({ rota: 'revista-publicar', erro: `A edição da revista não foi liberada: ${motivo}` });
  }
  return { ok: !motivo, motivo, ...(saida || {}) };
}
