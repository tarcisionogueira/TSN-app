/**
 * GET /api/cnj-monitor-cron   (cron diário)
 * Reconsulta no CNJ DataJud cada processo monitorado e, se houver movimento novo
 * (ou novo risco de suspensão/atraso do leilão), avisa no chat interno do caso
 * e atualiza o snapshot. Importante: o DataJud não é tempo real — a novidade
 * aparece com o atraso da base + este intervalo (1x/dia).
 */
// Runtime Node.js (não Edge): Vercel Edge Functions têm teto real de ~25s que o
// "maxDuration" do código NÃO estende (maxDuration alto só vale para Node.js serverless
// functions). Em edge, este cron respondia 200 mas estourava o teto da plataforma antes
// de terminar de reconsultar os processos — o monitoramento "rodava" sem rodar de fato.
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { isCronAuthorized } from './_auth.js';
import { buscarProcessosCNJ } from './_cnj.js';
import { classificarDesfecho, registrarDesfechoJuridico } from './_arremate-aprendizado.js';

// Exports nomeados (GET/POST) em vez de `export default`: é isso que faz a função
// Node.js da Vercel ser invocada no contrato Web-padrão (Request → Response), igual a
// todo outro cron `nodejs` deste repo (ver alertas-publicos-cron.js, enviar-alertas-cron.js).
// Um `export default handler(req)` sozinho em runtime nodejs seria chamado como (req, res)
// — o handler devolveria um Response que nunca seria escrito na resposta HTTP real.
export const GET = handler;
export const POST = handler;

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;

function sb(path, { method = 'GET', body, prefer } = {}) {
  const headers = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };
  if (prefer) headers.Prefer = prefer;
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
}
const ultimaData = p => (p?.movimentos || []).map(m => m.data).filter(Boolean).sort().slice(-1)[0] || p?.ultima_atualizacao || '';

/**
 * PERSISTE A SÉRIE DE MOVIMENTOS (15/08, pedido do dono: "o tempo entre despachos, para saber
 * se o processo está rápido").
 *
 * O snapshot guardava só `total_mov` e `ultima_data` — dava para saber que o processo mexeu,
 * NUNCA em que ritmo. Intervalo entre despachos é impossível de calcular a partir do último
 * despacho sozinho; a informação vinha do CNJ a cada rodada e era jogada fora aqui.
 *
 * O upsert é `ignore-duplicates` contra o índice único (numero, data, codigo, descricao): o
 * cron reconsulta todo dia e reencontra os mesmos movimentos. Sem isso a série duplicaria a
 * cada rodada e a mediana de intervalo tenderia a zero — um "processo muito ágil" fabricado
 * pelo próprio coletor, que é a família de erro que este projeto persegue.
 */
async function gravarMovimentos(numero, movimentos) {
  const linhas = (movimentos || [])
    .filter(m => m?.data)
    .map(m => ({ numero_processo: numero, data: m.data, codigo: m.codigo ?? null,
                 descricao: String(m.nome_base || m.descricao || '').slice(0, 300), risco: m.risco || null }));
  if (!linhas.length) return 0;
  const r = await sb('processo_movimentos?on_conflict=numero_processo,data,codigo,descricao', {
    method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: linhas });
  if (!r.ok) {
    // Falha aqui NÃO pode derrubar o monitoramento (o alerta de risco é o que urge), mas
    // também não pode sumir: sem série gravada a cadência fica muda e ninguém saberia por quê.
    console.error('[cnj-monitor] série NÃO gravada', numero, r.status, (await r.text().catch(() => '')).slice(0, 200));
    return 0;
  }
  return linhas.length;
}

async function avisarCaso(mon, texto) {
  if (!mon.caso_id) return;
  let [ch] = await (await sb(`chamados?caso_id=eq.${encodeURIComponent(mon.caso_id)}&segmento=eq.interno&select=id&limit=1`)).json();
  if (!ch) {
    [ch] = await (await sb('chamados', { method: 'POST', prefer: 'return=representation',
      body: { user_id: null, user_nome: 'Jurídico', titulo: `Jurídico — ${mon.rotulo || mon.numero_processo}`, status: 'em_atendimento', segmento: 'interno', caso_id: mon.caso_id } })).json();
  }
  if (ch?.id) await sb('chamados_mensagens', { method: 'POST', prefer: 'return=minimal',
    body: { chamado_id: ch.id, autor_tipo: 'sistema', autor_nome: 'Monitor CNJ', conteudo: texto, anexos: [] } });
}

async function handler(req) {
  if (!isCronAuthorized(req)) return new Response('Unauthorized', { status: 401 });

  const monitores = await (await sb(`processos_monitorados?ativo=eq.true&select=*&order=ultima_checagem.asc.nullsfirst&limit=200`)).json();
  // 04/12: QUEM FALHOU ONTEM VAI PARA O FIM DA FILA DE HOJE. Desde 21/10 a falha não carimba
  // `ultima_checagem` (certo: falha não é checagem) — mas a fila é por esse carimbo, então os ~34
  // processos que o DataJud recusa todo dia (TJSP timeout, STJ/TJRS 429) ficavam sempre no TOPO e
  // comiam os 240 s de prazo. Medido em 03/12: os 98 monitores SADIOS sem checagem desde 16/11 —
  // 18 dias sem detectar movimento novo. Agora os sadios vão primeiro; os que falharam usam a sobra.
  // 120 → 200: com 132 ativos, o limite antigo deixava 12 de fora todo dia antes mesmo do prazo.
  // 21/10: limit 40 → 120 (116 monitores ativos). Com 40/dia, cada processo era revisto a cada
  // ~3 dias. O PRAZO abaixo é quem protege o teto da função: o que não couber fica SEM carimbo
  // de `ultima_checagem` e volta no topo da fila amanhã — nada é pulado em silêncio.
  let checados = 0, alertas = 0, movimentosGravados = 0, semTempo = 0;
  // 21/10: falha guardada por monitor (e não só contada) para poder repetir no fim e para o
  // corpo da resposta dizer QUAL processo ficou sem consulta.
  const falhados = new Map(); // mon.id → { mon, erro }
  // Auditoria 30/09 (item 13): 40 processos em SÉRIE (até ~26 s cada) sem orçamento, e falha da
  // consulta contava como "checado" sem rastro. Agora 4 de cada vez, prazo de 240 s (função: 300),
  // e o erro fica no snapshot.
  const PRAZO = Date.now() + 240000;
  const checar = async (mon) => {
    if (Date.now() > PRAZO) { semTempo++; return; }
    try {
      const r = await buscarProcessosCNJ({ numero_processo: mon.numero_processo, uf: mon.uf, nacional: !mon.uf });
      // Só o processo MONITORADO — o fallback "[0]" podia pegar outro processo da resposta.
      const proc = (r.processos || []).find(p => p.numero?.replace(/\D/g, '') === mon.numero_processo.replace(/\D/g, ''));
      if (!proc) {
        const erro = (r.erros || []).join(' | ').slice(0, 300) || null;
        if (erro) falhados.set(mon.id, { mon, erro }); else { checados++; falhados.delete(mon.id); }
        // 21/10: consulta que FALHOU não é checagem. Carimbar `ultima_checagem` mandava o processo
        // para o fim da fila (ordem asc) como se tivesse sido visto — o erro fica no snapshot, mas
        // sem carimbo ele continua no topo e é o primeiro a ser tentado de novo.
        await sb(`processos_monitorados?id=eq.${mon.id}`, { method: 'PATCH', prefer: 'return=minimal',
          body: { ...(erro ? {} : { ultima_checagem: new Date().toISOString() }), snapshot: { ...(mon.snapshot || {}), ultimo_erro: erro, nao_localizado: !erro, checado_em: new Date().toISOString() } } });
        return;
      }
      checados++;
      falhados.delete(mon.id); // repetição no fim que deu certo deixa de ser falha
      const dataMov = ultimaData(proc);
      movimentosGravados += await gravarMovimentos(proc.numero || mon.numero_processo, proc.movimentos_serie?.length ? proc.movimentos_serie : proc.movimentos);
      const temSusp = !!proc.tem_suspensiva || !!proc.tem_bloqueante;
      const ant = mon.snapshot || {};
      const mudou = dataMov && dataMov !== mon.ultima_data_mov;
      const novoRisco = temSusp && !ant.tem_suspensiva;

      if (mudou || novoRisco) {
        const ultimoMov = (proc.movimentos || [])[0]?.descricao || 'movimento atualizado';
        const cats = [...new Set((proc.riscos || []).map(x => x.categoria))];
        await avisarCaso(mon, `🔔 Movimento novo no processo ${proc.numero} (${proc.tribunal}) em ${dataMov || 's/data'}: ${ultimoMov}.${temSusp ? ` ⚠️ Risco de suspensão/atraso${cats.length ? ` [${cats.join(', ')}]` : ''}.` : ''}`);
        alertas++;
      }

      // DESEMBARAÇO JURÍDICO: classifica a evolução (posse/carta/baixa/arquivamento/
      // trânsito) e grava no corpus de aprendizado do arremate (se for um). Ao
      // encerrar, avisa e desativa o monitor — cumprimos "consultar até o despacho
      // final". A IA aprende o desfecho por modalidade.
      const desfecho = classificarDesfecho(proc.movimentos);
      await registrarDesfechoJuridico(mon.imovel_id, proc, desfecho).catch(() => {});
      if (desfecho.encerrado) {
        await avisarCaso(mon, `✅ Processo ${proc.numero} (${proc.tribunal}) com desembaraço concluído: ${desfecho.marco || 'baixa/arquivamento'}${desfecho.data ? ` em ${desfecho.data}` : ''}. Acompanhamento no CNJ encerrado.`);
        await sb(`processos_monitorados?id=eq.${mon.id}`, { method: 'PATCH', prefer: 'return=minimal',
          body: { ativo: false, ultima_data_mov: dataMov || mon.ultima_data_mov, ultima_checagem: new Date().toISOString(),
            snapshot: { total_mov: (proc.movimentos || []).length, ultima_data: dataMov, tem_suspensiva: temSusp, encerrado: true, marco: desfecho.marco } } });
        return;
      }

      await sb(`processos_monitorados?id=eq.${mon.id}`, { method: 'PATCH', prefer: 'return=minimal',
        body: { ultima_data_mov: dataMov || mon.ultima_data_mov, ultima_checagem: new Date().toISOString(),
          snapshot: { total_mov: (proc.movimentos || []).length, ultima_data: dataMov, tem_suspensiva: temSusp } } });
    } catch (e) {
      falhados.set(mon.id, { mon, erro: String(e?.message || e).slice(0, 300) });
      console.error('[cnj-monitor] falhou', mon.numero_processo, e?.message || e);
      // 21/10: sem `ultima_checagem` (ver acima) — só o erro no snapshot.
      await sb(`processos_monitorados?id=eq.${mon.id}`, { method: 'PATCH', prefer: 'return=minimal',
        body: { snapshot: { ...(mon.snapshot || {}), ultimo_erro: String(e?.message || e).slice(0, 300) } } }).catch((e2) => console.error('[cnj-monitor] snapshot não gravado', e2?.message || e2));
    }
  };
  const lista = (Array.isArray(monitores) ? monitores : []).slice()
    .sort((a, b) => (a.snapshot?.ultimo_erro ? 1 : 0) - (b.snapshot?.ultimo_erro ? 1 : 0)); // estável: mantém a ordem do carimbo
  for (let i = 0; i < lista.length; i += 4) await Promise.all(lista.slice(i, i + 4).map(checar));

  // 21/10: REPETIÇÃO EM SÉRIE das falhas, se sobrar tempo. Os erros se concentram quando várias
  // buscas batem juntas no DataJud (cada processo abre buscas em paralelo por tribunal); uma
  // segunda tentativa sozinha costuma passar. Só começa outra com folga de 35 s antes do PRAZO,
  // porque uma consulta pode levar ~30 s (+ retry de 429) e a função morre em 300 s.
  let repetidas = 0;
  for (const { mon } of [...falhados.values()]) {
    if (PRAZO - Date.now() < 35000) break;
    repetidas++;
    await checar(mon);
  }
  const falhas = falhados.size;

  // Limpeza do cache de consultas (api/_cnj.js): vale 3 h, então o que passou de 1 dia é só peso.
  let cacheLimpo = null;
  try {
    const rL = await sb(`cnj_consulta_cache?criado_em=lt.${new Date(Date.now() - 86400000).toISOString()}`, { method: 'DELETE', prefer: 'return=minimal' });
    cacheLimpo = rL.ok ? 'ok' : `HTTP ${rL.status}`;
  } catch (e) { cacheLimpo = String(e?.message || e).slice(0, 80); }

  // 21/10: resposta honesta — `ok: true` com processos sem consulta era o check verde mentindo.
  // 500 deixa o cron vermelho; o corpo continua dizendo quais falharam e por quê.
  return new Response(JSON.stringify({ ok: falhas === 0, checados, alertas, movimentosGravados, falhas, repetidas, sem_tempo: semTempo, cache_limpo: cacheLimpo,
    falhas_detalhe: [...falhados.values()].map(({ mon, erro }) => ({ numero: mon.numero_processo, erro })) }),
    { status: falhas === 0 ? 200 : 500, headers: { 'Content-Type': 'application/json' } });
}
