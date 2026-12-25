/**
 * /api/regenerar-relatorios-cron — REGERAÇÃO POR VÍCIO (loop de aprendizado).
 *
 * Executa o "apontamento para regerar": quando um relatório saiu com VÍCIO regenerável
 * (regen_motivo != null — matrícula não lida, CNJ não consultado, contradição/revisão no
 * laudo…), dispara um NOVO ciclo de geração com orçamento fresco. Se a causa-raiz foi
 * resolvida (doc capturado, valor confirmado), o gerador re-emite SEM o vício e o flag
 * some. Se persistir, regen_tentativas sobe até o teto e para (economia: não regera
 * infinito um vício permanente, ex.: matrícula que não existe).
 *
 * SEGURO: server-side, fire-and-forget, best-effort — nunca toca o fluxo vivo do usuário
 * (o gerador é chamado por CRON_SECRET, sem cota, e re-emite o relatório existente; um
 * 'gerando' preso >15min é destravado pelo limpar-analises-cron). ECONÔMICO: teto de
 * tentativas + lote pequeno + janela de assentamento + corte de 72h + roda a cada 6h.
 *
 * Escopo: documental e laudo (vícios regeneráveis por regen_motivo) + MERCADO que falhou por
 * TIMEOUT (transitório) — este é re-tentado UMA vez com orçamento fresco (self-heal), para o
 * cliente não ficar com um 'erro' preso sem reagir + MERCADO que CONCLUIU com PARECER EM BRANCO
 * e mercado NÃO-vazio (o valorMercado veio, mas a redação do parecer falhou silenciosamente —
 * bug do erro de API engolido; o cliente vê "relatório" sem o parecer). Os vícios de valor do
 * mercado (avaliação/mínimo ausentes) seguem se auto-corrigindo no garantirValores a cada geração.
 * Autorizado por CRON_SECRET (Bearer). Registrado no vercel.json.
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { isCronAuthorized } from './_auth.js';
import { laudoTemNovidade, vazioTemChance } from './_nada-mudou.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const CRON_SECRET = (process.env.CRON_SECRET || '').trim();
// Domínio canônico (www): o apex redireciona 308 — igual ao documental-retry-cron.
const BASE = (process.env.APP_BASE_URL || 'https://bidprobrasil.com.br').replace('://bidprobrasil.com.br', '://www.bidprobrasil.com.br');

const MAX_TENT = 3;   // teto de regeração por relatório (economia)
const LOTE = 2;       // por tipo, por run (cada um abre 1 chamada de IA longa)
const CANDIDATOS = 20; // lê mais do que dispara: quem não tem novidade é pulado sem travar a vez dos outros
const SETTLE_H = 2;  // espera o dado assentar (captura de doc/valor) antes de gastar IA
const JANELA_H = 72;  // não regera relatório mais velho que isto

const AGENTES = [
  { tabela: 'analises_documental', endpoint: 'gerar-documental' },
  { tabela: 'analises_laudo',      endpoint: 'gerar-laudo-viabilidade' },
];

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

async function lerLinhas(q) {
  const r = await sb(q);
  if (!r.ok) throw new Error(`${q.split('?')[0]} HTTP ${r.status}`);
  const linhas = await r.json();
  return linhas;
}
const listaIds = (rows) => [...new Set(rows.map((r) => encodeURIComponent(String(r.imovel_id))))].join(',');

async function laudosComNovidade(rows) {
  const bases = (await Promise.all(['analises_mercado', 'analises_documental']
    .map((t) => lerLinhas(`${t}?imovel_id=in.(${listaIds(rows)})&status=eq.concluida&select=user_id,imovel_id,updated_at`)))).flat();
  return rows.filter((l) => laudoTemNovidade(l, bases));
}

/** Sem metragem a pesquisa nunca fecha valor (25/12: casa de Rio Claro pesquisada 4 vezes à toa). Espera a área ou um documento novo. */
async function vaziosComChance(rows) {
  const lotes = rows.filter((r) => /^[0-9a-f-]{36}$/i.test(String(r.imovel_id)));
  if (!lotes.length) return rows.filter((r) => vazioTemChance(r));
  const [areas, anexos] = await Promise.all([
    lerLinhas(`imoveis_leilao?id=in.(${listaIds(lotes)})&select=id,area_m2`),
    lerLinhas(`imovel_anexos?imovel_id=in.(${listaIds(lotes)})&select=imovel_id,criado_em&order=criado_em.desc&limit=500`),
  ]);
  return rows.filter((r) => vazioTemChance(r, {
    areaLote: areas.find((a) => a.id === r.imovel_id)?.area_m2, ultimoAnexoEm: anexos.find((a) => a.imovel_id === r.imovel_id)?.criado_em,
  }));
}

// PESQUISA FRACA (08/11): o gerador marcou `mercado.buscaFraca` (sem venda com preço, ou a IA apontou leilão). Busca de
// novo UMA vez, sem cota e sem reaproveitar a pesquisa. Na retentativa o gerador grava `tentativas: 1`, e a linha sai
// daqui; se continuar fraca, ele avisa o dono. O teto de regen_tentativas segura o caso de a geração nem começar.
async function retentarBuscaFraca() {
  const agora = Date.now();
  const assentou = new Date(agora - 10 * 60 * 1000).toISOString(); // não atropela quem acabou de gerar e está lendo
  const janela = new Date(agora - JANELA_H * 3600 * 1000).toISOString();
  const q = `analises_mercado?status=eq.concluida&result->mercado->buscaFraca->>tentativas=eq.0&result->>mercadoVazio=eq.false&regen_tentativas=lt.${MAX_TENT}`
    + `&updated_at=lt.${encodeURIComponent(assentou)}&updated_at=gt.${encodeURIComponent(janela)}`
    + `&order=updated_at.asc&limit=${LOTE}&select=user_id,imovel_id,titulo,cidade,estado,imovel,inputs,regen_tentativas`;
  const r = await sb(q);
  if (!r.ok) throw new Error(`leitura da pesquisa fraca HTTP ${r.status}`);
  const rows = await r.json();
  let disparados = 0;
  await Promise.allSettled(rows.map(async (row) => {
    if (!row?.inputs?.mercadoInputs) return;
    const marca = await sb(`analises_mercado?user_id=eq.${encodeURIComponent(String(row.user_id))}&imovel_id=eq.${encodeURIComponent(String(row.imovel_id))}&select=id`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ regen_tentativas: (row.regen_tentativas || 0) + 1, regen_em: new Date().toISOString() }),
    });
    if (!marca.ok || !(await marca.json()).length) { console.error('[busca-fraca] tentativa não marcada', row.imovel_id, marca.status); return; }
    await fetch(`${BASE}/api/gerar-analise`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
      body: JSON.stringify({
        imovelId: row.imovel_id, paraUserId: row.user_id, titulo: row.titulo, cidade: row.cidade, estado: row.estado,
        imovel: row.imovel || null, mercadoInputs: row.inputs.mercadoInputs, parecerInputs: row.inputs.parecerInputs,
        semCache: true, retentativaQualidade: true,
      }),
      signal: AbortSignal.timeout(9000),
    }).catch((e) => console.log('[busca-fraca] disparado', row.imovel_id, String(e?.name || e))); // a geração segue na própria função
    disparados++;
  }));
  return disparados;
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) { res.status(401).json({ error: 'Não autorizado' }); return; }
  if (!SUPABASE_URL || !SERVICE_KEY || !CRON_SECRET) { res.status(500).json({ error: 'env ausente' }); return; }

  if (req.query?.so === 'qualidade') {
    try { res.status(200).json({ ok: true, buscaFraca: await retentarBuscaFraca() }); }
    catch (e) { console.error('[busca-fraca]', e?.message || e); res.status(502).json({ ok: false, erro: String(e?.message || e).slice(0, 200) }); }
    return;
  }

  // REGERAR SOB DEMANDA (28/09): `?mercado=<id>,<id>` regera AGORA esses relatórios mercadológicos
  // com os inputs gravados (corrija-os antes, se o vício estava neles), sem esperar a janela de
  // assentamento nem a cadência de 6 h. Mesma autenticação do cron; acionado pelo workflow
  // `regerar-relatorios.yml`. Caso que motivou: relatórios do dono com área/tipo errados — o
  // conserto do gerador só vale para a PRÓXIMA geração, e os que ele já tinha continuavam errados.
  const idsSob = String(req.query?.mercado || '').split(',').map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 10);
  if (idsSob.length) {
    const r = await sb(`analises_mercado?id=in.(${idsSob.join(',')})&select=id,user_id,imovel_id,titulo,cidade,estado,imovel,inputs,regen_tentativas`);
    if (!r.ok) { res.status(502).json({ ok: false, motivo: 'leitura_falhou', status: r.status }); return; }
    const rows = await r.json();
    // Em paralelo (30/09) — em sequência, 10 ids × 9 s passavam do maxDuration de 30 s.
    const disparados = await Promise.all(rows.map(async (row) => {
      if (!row?.inputs?.mercadoInputs) return { id: row.id, pulado: 'sem inputs gravados' };
      await sb(`analises_mercado?id=eq.${row.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ regen_tentativas: (row.regen_tentativas || 0) + 1, regen_em: new Date().toISOString()}) }).catch(() => {});
      const g = await fetch(`${BASE}/api/gerar-analise`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
        body: JSON.stringify({ imovelId: row.imovel_id, paraUserId: row.user_id, titulo: row.titulo, cidade: row.cidade, estado: row.estado,
          imovel: row.imovel || null, mercadoInputs: row.inputs.mercadoInputs, parecerInputs: row.inputs.parecerInputs,
          // Pesquisa NOVA: reaproveitar a anterior devolveria o mesmo valor errado (o consolidado
          // guardado já traz o `valorEstimadoImovel` calculado sobre a área/tipo antigos).
          semCache: true }),
        signal: AbortSignal.timeout(9000),
      }).then((x) => x.status).catch((e) => `disparado (${String(e?.name || e)})`); // a geração segue na própria função
      return { id: row.id, gerar: g };
    }));
    res.status(200).json({ ok: true, sobDemanda: disparados, naoEncontrados: idsSob.filter((i) => !rows.some((x) => x.id === i)) });
    return;
  }

  // DOCUMENTAL sob demanda (30/09, dono: "pode regerar os documentais com busca por nome"): ids de
  // analises_documental. Regera para o MESMO dono/imóvel via cron (sem cota, sem gate de encerrado).
  const idsDoc = String(req.query?.documental || '').split(',').map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 10);
  if (idsDoc.length) {
    const r = await sb(`analises_documental?id=in.(${idsDoc.join(',')})&select=id,user_id,imovel_id,titulo,cidade,estado`);
    if (!r.ok) { res.status(502).json({ ok: false, motivo: 'leitura_falhou', status: r.status }); return; }
    const rows = await r.json();
    const disparados = await Promise.all(rows.map(async (row) => ({
      id: row.id,
      gerar: await fetch(`${BASE}/api/gerar-documental`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
        body: JSON.stringify({ imovelId: row.imovel_id, paraUserId: row.user_id, titulo: row.titulo, cidade: row.cidade, estado: row.estado }),
        signal: AbortSignal.timeout(9000),
      }).then((x) => x.status).catch((e) => `disparado (${String(e?.name || e)})`),
    })));
    res.status(200).json({ ok: true, documentais: disparados, naoEncontrados: idsDoc.filter((i) => !rows.some((x) => x.id === i)) });
    return;
  }

  // VEÍCULO sob demanda (30/09, dono: "gere novamente esses relatórios"): ids de analises_veiculo.
  // Só REGERA análise que já existe, para o MESMO dono — o gerador confere isso e não cobra cota.
  const idsVeic = String(req.query?.veiculo || '').split(',').map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 10);
  if (idsVeic.length) {
    const r = await sb(`analises_veiculo?id=in.(${idsVeic.join(',')})&select=id,user_id,veiculo_id,regen_tentativas`);
    if (!r.ok) { res.status(502).json({ ok: false, motivo: 'leitura_falhou', status: r.status }); return; }
    const rows = await r.json();
    // EM PARALELO (30/09): em sequência, 4 veículos × 9 s estouraram o tempo desta função (504 no
    // workflow) — as gerações rodaram, mas o disparo parecia falho. Cada geração segue sozinha.
    const disparados = await Promise.all(rows.map(async (row) => ({
      id: row.id,
      gerar: await fetch(`${BASE}/api/gerar-analise-veiculo`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
        body: JSON.stringify({ veiculoId: row.veiculo_id, paraUserId: row.user_id }),
        signal: AbortSignal.timeout(9000),
      }).then((x) => x.status).catch((e) => `disparado (${String(e?.name || e)})`), // a geração segue na própria função
    })));
    res.status(200).json({ ok: true, veiculos: disparados, naoEncontrados: idsVeic.filter((i) => !rows.some((x) => x.id === i)) });
    return;
  }

  const agora = Date.now();
  const settle = new Date(agora - SETTLE_H * 3600 * 1000).toISOString();
  const janela = new Date(agora - JANELA_H * 3600 * 1000).toISOString();
  const out = {};

  for (const { tabela, endpoint } of AGENTES) {
    let rows = [];
    try {
      // `cnj_nao_consultado` PURO (nenhum outro vício junto) fica de FORA daqui: tem escalada
      // e cron próprios (juridico-retry-cron.js), sem teto — é indisponibilidade de FONTE
      // PÚBLICA, não dado ausente. Quando vem MISTURADO com outro vício (ex.: matrícula não
      // lida + cnj_nao_consultado), o problema NÃO é só a fonte pública — o documental também
      // tem pendência própria — então a linha continua aqui, com teto (12/09: achado real em
      // produção, 2 linhas paradas há 43 e 8 dias; sem este corte, virariam retry eterno).
      const q = `${tabela}?status=eq.concluida&regen_motivo=not.is.null&regen_motivo=not.eq.cnj_nao_consultado&regen_tentativas=lt.${MAX_TENT}`
        + `&updated_at=lt.${encodeURIComponent(settle)}&updated_at=gt.${encodeURIComponent(janela)}`
        + `&order=updated_at.asc&limit=${CANDIDATOS}&select=user_id,imovel_id,titulo,cidade,estado,regen_tentativas,updated_at`;
      rows = await lerLinhas(q);
      // O LAUDO só resume os outros dois (25/12): três foram refeitos 3 vezes cada, sobre os mesmos relatórios, com o mesmo aviso.
      if (tabela === 'analises_laudo' && rows.length) rows = await laudosComNovidade(rows);
      rows = rows.slice(0, LOTE);
    } catch (e) { console.error('[regenerar]', tabela, e?.message || e); rows = []; }
    if (!Array.isArray(rows) || !rows.length) { out[tabela] = 0; continue; }

    await Promise.allSettled(rows.map(async (r) => {
      // Incrementa a tentativa ANTES de disparar (mesmo se a geração falhar, conta —
      // evita loop). O gerador, ao re-emitir, limpa regen_motivo se o vício sumiu.
      try {
        await sb(`${tabela}?user_id=eq.${encodeURIComponent(String(r.user_id))}&imovel_id=eq.${encodeURIComponent(String(r.imovel_id))}`, {
          method: 'PATCH', headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ regen_tentativas: (r.regen_tentativas || 0) + 1, regen_em: new Date().toISOString() }),
        });
      } catch { /* segue mesmo assim */ }
      await fetch(`${BASE}/api/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
        body: JSON.stringify({ imovelId: r.imovel_id, paraUserId: r.user_id, titulo: r.titulo, cidade: r.cidade, estado: r.estado }),
        signal: AbortSignal.timeout(9000),
      }).catch(() => {});
    }));
    out[tabela] = rows.length;
  }

  // SELF-HEAL do MERCADO: relatório que falhou por TIMEOUT (transitório) é re-tentado com orçamento
  // fresco. QUALIDADE em 1º lugar (decisão do dono): persiste até 4 tentativas (a cada 6h ≈ 24h) —
  // antes parava após 1 e o cliente ficava com "erro" preso. Cada tentativa é mais assertiva
  // (pause_turn cap 8 + salvamento + índice semeando). Relê mercadoInputs do `inputs` da linha.
  let mktRetry = 0;
  try {
    const q = `analises_mercado?status=eq.erro&erro=ilike.*tempo*limite*&regen_tentativas=lt.4`
      + `&updated_at=lt.${encodeURIComponent(settle)}&updated_at=gt.${encodeURIComponent(janela)}`
      + `&order=updated_at.asc&limit=${LOTE}&select=user_id,imovel_id,titulo,cidade,estado,imovel,inputs,regen_tentativas`;
    const rows = await (await sb(q)).json();
    if (Array.isArray(rows)) {
      await Promise.allSettled(rows.map(async (r) => {
        if (!r?.inputs?.mercadoInputs) return; // sem os inputs originais não dá p/ regerar
        try {
          await sb(`analises_mercado?user_id=eq.${encodeURIComponent(String(r.user_id))}&imovel_id=eq.${encodeURIComponent(String(r.imovel_id))}`, {
            method: 'PATCH', headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ regen_tentativas: (r.regen_tentativas || 0) + 1, regen_em: new Date().toISOString() }),
          });
        } catch { /* segue mesmo assim */ }
        await fetch(`${BASE}/api/gerar-analise`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
          body: JSON.stringify({
            imovelId: r.imovel_id, paraUserId: r.user_id, titulo: r.titulo, cidade: r.cidade, estado: r.estado,
            imovel: r.imovel || null, mercadoInputs: r.inputs.mercadoInputs, parecerInputs: r.inputs.parecerInputs,
          }),
          signal: AbortSignal.timeout(9000),
        }).catch(() => {});
        mktRetry++;
      }));
    }
  } catch { /* self-heal best-effort: nunca derruba o cron */ }
  out.analises_mercado_timeout = mktRetry;

  // SELF-HEAL do MERCADO VAZIO: relatório que CONCLUIU mas voltou SEM amostras (fonte de
  // pesquisa instável no momento — 0 vendas/locações e sem preço) NÃO cobra cota do cliente
  // e é re-tentado em background com orçamento fresco, até 48h após criado (janela pela IDADE
  // do relatório — created_at não desliza no upsert). Teto de tentativas p/ não gastar IA
  // eternamente num mercado GENUINAMENTE raso (imóvel atípico sem comparáveis): passado o teto,
  // fica como "não estimado" (estado final correto). Ao PREENCHER, o flag some e para sozinho.
  let mktVazio = 0;
  const MAX_VAZIO = 4;                 // BALANÇO qualidade × economia (novo pedido do dono): re-gera em
                                       // background (a cada 6h) por ~24h — alinhado ao TETO de 24h que o
                                       // dono definiu — até entregar com amostras. Antes eram 6 (~36h),
                                       // o que re-gastava busca web à toa em praça genuinamente rasa.
                                       // Cada tentativa é mais assertiva (pause_turn cap 8 + salvamento
                                       // + índice semeando), então converge sem desperdício; ao
                                       // preencher, o flag some e para sozinho.
  const idade48 = new Date(agora - 48 * 3600 * 1000).toISOString();
  try {
    const q = `analises_mercado?status=eq.concluida&result->>mercadoVazio=eq.true&regen_tentativas=lt.${MAX_VAZIO}`
      + `&created_at=gt.${encodeURIComponent(idade48)}`
      + `&order=updated_at.asc&limit=${CANDIDATOS}&select=user_id,imovel_id,titulo,cidade,estado,imovel,inputs,regen_tentativas,updated_at`;
    let rows = await lerLinhas(q);
    if (rows.length) rows = (await vaziosComChance(rows)).slice(0, LOTE);
    if (Array.isArray(rows)) {
      await Promise.allSettled(rows.map(async (r) => {
        if (!r?.inputs?.mercadoInputs) return; // sem os inputs originais não dá p/ regerar
        try {
          await sb(`analises_mercado?user_id=eq.${encodeURIComponent(String(r.user_id))}&imovel_id=eq.${encodeURIComponent(String(r.imovel_id))}`, {
            method: 'PATCH', headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ regen_tentativas: (r.regen_tentativas || 0) + 1, regen_em: new Date().toISOString() }),
          });
        } catch { /* segue mesmo assim */ }
        await fetch(`${BASE}/api/gerar-analise`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
          body: JSON.stringify({
            imovelId: r.imovel_id, paraUserId: r.user_id, titulo: r.titulo, cidade: r.cidade, estado: r.estado,
            imovel: r.imovel || null, mercadoInputs: r.inputs.mercadoInputs, parecerInputs: r.inputs.parecerInputs,
            // PESQUISA NOVA, não o cache (31/08). Este branch existe para curar `mercadoVazio`, e
            // a causa pode ser a PRÓPRIA pesquisa reaproveitada — uma que tem amostras (por isso
            // passa no filtro de `mercadoRecente`) mas cuja consolidação não fecha valor para
            // este tipo de imóvel. Reaproveitá-la de novo devolve o mesmo zero, de graça e sem
            // erro, nas quatro tentativas. Auto-conserto que roda sem consertar é pior que
            // nenhum: ocupa o lugar do alarme.
            semCache: true,
          }),
          signal: AbortSignal.timeout(9000),
        }).catch(() => {});
        mktVazio++;
      }));
    }
  } catch { /* self-heal best-effort: nunca derruba o cron */ }
  out.analises_mercado_vazio = mktVazio;

  // SELF-HEAL do PARECER VAZIO: relatório que CONCLUIU com valorMercado (mercado NÃO-vazio) mas
  // com o PARECER em branco — assinatura do bug do erro de API silenciado na REDAÇÃO do parecer
  // (a busca de mercado deu certo; a chamada de texto falhou sem lançar → parecer ''). O cliente
  // fica com um "relatório" concluído sem o parecer. O branch de mercadoVazio NÃO pega (aqui
  // mercadoVazio != true). Regenera do snapshot gravado (inputs.mercadoInputs), SEM cobrar cota
  // (isCron). SEM janela de idade — o predicado se auto-limpa: ao preencher o parecer o relatório
  // sai do filtro; se não der para regerar (sem inputs) bate o teto e para (economia).
  let mktParecer = 0;
  // 4 tentativas ESPAÇADAS (não 2): em 29/07 a API da Anthropic passou a madrugada instável
  // (529/abort) e as 2 tentativas caíram DENTRO da mesma janela ruim → 4 relatórios presos
  // sem parecer até intervenção manual. A regeração do parecer é barata (reusa a pesquisa
  // de mercado recente), então o teto sobe e cada tentativa exige ≥5h desde a anterior —
  // garantindo que as 4 caiam em janelas distintas de saúde da API.
  const MAX_PARECER = 4;
  const ESPACO_PARECER_H = 5;
  const espacoParecer = new Date(agora - ESPACO_PARECER_H * 3600 * 1000).toISOString();
  // Lote MAIOR que os demais: a regeração do parecer REUSA a pesquisa de mercado recente
  // (mercadoRecente/reaproveitado) — não repaga web search — então é BARATA e pode limpar o
  // backlog de "parecer em branco" num só run em vez de arrastar por vários ciclos.
  const LOTE_PARECER = 8;
  try {
    const q = `analises_mercado?status=eq.concluida&result->>parecer=eq.&regen_tentativas=lt.${MAX_PARECER}`
      + `&or=(regen_em.is.null,regen_em.lt.${encodeURIComponent(espacoParecer)})`
      + `&order=updated_at.asc&limit=${LOTE_PARECER}&select=user_id,imovel_id,titulo,cidade,estado,imovel,inputs,result,regen_tentativas,cota_estornada`;
    const rows = await (await sb(q)).json();
    if (Array.isArray(rows)) {
      await Promise.allSettled(rows.map(async (r) => {
        if (!r?.inputs?.mercadoInputs) return;          // sem inputs originais não dá p/ regerar
        if (r?.result?.mercadoVazio === true) return;   // mercado genuinamente vazio: outro branch
        if ((r?.result?.parecer || '').trim().length >= 200) return; // guarda: só parecer em branco
        // ESTORNO DA COTA (regra do dono: relatório que não funcionou bem devolve a cota). 1x por
        // relatório (cota_estornada). estornar_analise_por('mensal') é NO-OP p/ quem não foi cobrado
        // (count 0 ou mês diferente) → seguro chamar sem checar papel. Não bloqueia a regeração.
        if (!r.cota_estornada) {
          try {
            await sb(`rpc/estornar_analise_por`, { method: 'POST', body: JSON.stringify({ p_user_id: r.user_id, p_tipo: 'mensal' }) });
            await sb(`analises_mercado?user_id=eq.${encodeURIComponent(String(r.user_id))}&imovel_id=eq.${encodeURIComponent(String(r.imovel_id))}`, {
              method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ cota_estornada: true }) });
          } catch { /* estorno best-effort */ }
        }
        // SEM parecerInputs.d: nenhuma tentativa consegue gerar o parecer (é o dado de negócio
        // do cliente — valorArrematacao/objetivo/etc —, não algo que o servidor recalcule). Achado
        // 20/09: a linha ficava 4 ciclos de 6h (24h) sendo re-selecionada e falhando sempre do
        // mesmo jeito ('sem_parecerInputs'), ocupando o Cliente 360 com alarme que nenhum retry
        // resolveria. Sobe direto para o teto em vez de gastar os 4 ciclos — mesmo princípio do
        // teto de tentativas: não regerar infinito um vício permanente.
        if (!r?.inputs?.parecerInputs?.d) {
          try {
            await sb(`analises_mercado?user_id=eq.${encodeURIComponent(String(r.user_id))}&imovel_id=eq.${encodeURIComponent(String(r.imovel_id))}`, {
              method: 'PATCH', headers: { Prefer: 'return=minimal' },
              body: JSON.stringify({ regen_tentativas: MAX_PARECER, regen_em: new Date().toISOString() }),
            });
          } catch { /* segue mesmo assim */ }
          return;
        }
        try {
          await sb(`analises_mercado?user_id=eq.${encodeURIComponent(String(r.user_id))}&imovel_id=eq.${encodeURIComponent(String(r.imovel_id))}`, {
            method: 'PATCH', headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ regen_tentativas: (r.regen_tentativas || 0) + 1, regen_em: new Date().toISOString() }),
          });
        } catch { /* segue mesmo assim */ }
        await fetch(`${BASE}/api/gerar-analise`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
          body: JSON.stringify({
            imovelId: r.imovel_id, paraUserId: r.user_id, titulo: r.titulo, cidade: r.cidade, estado: r.estado,
            imovel: r.imovel || null, mercadoInputs: r.inputs.mercadoInputs, parecerInputs: r.inputs.parecerInputs,
          }),
          signal: AbortSignal.timeout(9000),
        }).catch(() => {});
        mktParecer++;
      }));
    }
  } catch { /* self-heal best-effort: nunca derruba o cron */ }
  out.analises_mercado_parecer_vazio = mktParecer;

  // SELF-HEAL do R$/M² PONDERADO EM ERRO (10/09) — relatório CONCLUIU mas
  // `mercado.valorPonderado.motivo` começa com "erro:": o refinamento determinístico por nível
  // (api/_valor-mercado.js) lançou uma exceção que o catch de gerar-analise.js engoliu, e o
  // relatório saiu publicado com o valor NÃO refinado da IA (a inconsistência de até 72% entre
  // análises que aquele módulo existe para eliminar) e amostras sem o filtro de qualidade.
  // Achado real (dono lendo os próprios relatórios): 5 casos entre 09/09 e 09/10, todos
  // "Cannot read properties of undefined (reading 'usadas')" — nível 3 chegava sem a chave
  // correspondente no retorno de `consolidarM2` (bug de código já corrigido). Diferente dos
  // outros self-heals acima, não precisa de janela de assentamento (não há dado externo para
  // esperar estabilizar) nem de teto de idade (é um defeito de código, não de fonte externa
  // instável) — a 1ª regeração com o código corrigido resolve, e o `motivo` some sozinho.
  // `LOTE_PONDERADO` maior que o padrão (como o do parecer em branco): backlog conhecido de 5,
  // um só ciclo já limpa em vez de arrastar por 3 rodadas de 6h.
  let mktErroPonderado = 0;
  const MAX_PONDERADO = 3;
  const LOTE_PONDERADO = 10;
  try {
    const q = `analises_mercado?status=eq.concluida&result->mercado->valorPonderado->>motivo=like.erro:*`
      + `&regen_tentativas=lt.${MAX_PONDERADO}`
      + `&order=updated_at.asc&limit=${LOTE_PONDERADO}&select=user_id,imovel_id,titulo,cidade,estado,imovel,inputs,regen_tentativas`;
    const rows = await (await sb(q)).json(); // padrao-ok: leitura best-effort dentro do try/catch — não-OK vira rows=undefined, o Array.isArray abaixo pula sem derrubar o cron (mesmo padrão já usado 4x neste arquivo)
    if (Array.isArray(rows)) {
      await Promise.allSettled(rows.map(async (r) => {
        if (!r?.inputs?.mercadoInputs) return; // sem os inputs originais não dá p/ regerar
        try {
          await sb(`analises_mercado?user_id=eq.${encodeURIComponent(String(r.user_id))}&imovel_id=eq.${encodeURIComponent(String(r.imovel_id))}`, {
            method: 'PATCH', headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ regen_tentativas: (r.regen_tentativas || 0) + 1, regen_em: new Date().toISOString() }),
          });
        } catch { /* segue mesmo assim */ }
        await fetch(`${BASE}/api/gerar-analise`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-cron-secret': CRON_SECRET },
          body: JSON.stringify({
            imovelId: r.imovel_id, paraUserId: r.user_id, titulo: r.titulo, cidade: r.cidade, estado: r.estado,
            imovel: r.imovel || null, mercadoInputs: r.inputs.mercadoInputs, parecerInputs: r.inputs.parecerInputs,
          }),
          signal: AbortSignal.timeout(9000),
        }).catch(() => {});
        mktErroPonderado++;
      }));
    }
  } catch { /* self-heal best-effort: nunca derruba o cron */ }
  out.analises_mercado_erro_ponderado = mktErroPonderado;

  res.status(200).json({ ok: true, regenerados: out });
}
