// TRAVA DE PROPORÇÃO DO SWEEP de "sumidos" (24/10, #277) — puro, testado em scripts/testes/sweep-trava.mjs.
//
// O sweep desliga o lote ativo que a rodada NÃO regravou. O risco que a trava protege: lista parcial
// (paginação cortada, página quebrada) tomada como "o site esvaziou" — desligaria lote vivo (formas 4/5).
// A trava antiga comparava `salvos` com TODO o acervo ativo, e o acervo inclui o "sem lance" retido 15 dias
// pela regra do dono (o site já não lista; o sweep nunca toca). Na VIP: 74 retidos de 95 ativos, a rodada
// gravava os 39 que o site tem, 39 < 47,5 — sweep pulado TODO DIA, lote que saiu do site ficava ativo.
//
// Agora são DUAS comparações, cada uma de igual com igual (comparar coletado com gravado seria a forma nº 10:
// FRAZAO coleta ~150 e grava ~28, LJUD coleta ~1.400 e tem ~770 ativos):
//   · `salvos` (gravados nesta rodada) × `varriveisAntes` (ativos que o sweep PODE desligar, fora da janela);
//   · `coletados` (o que a lista trouxe nesta rodada) × `totalRecente` (mediana do `total` das últimas rodadas
//     SADIAS em fonte_saude — que é exatamente o coletado, `metricasColeta(imoveis).n`).
// A segunda é o que mantém a proteção quando a primeira encolhe: sem ela, tirar os retidos do denominador
// deixaria passar uma lista cortada pela metade (VIP: 16 varríveis × ~38 no site). Queda grande LEGÍTIMA só
// atrasa a saída por algumas rodadas (a mediana alcança), e a limpeza por data segue aposentando o vencido.
// Histórico ilegível ⇒ `totalRecente` null ⇒ trava antiga (`salvos` × TODO o acervo ativo): na dúvida, não desliga.
export function medianaTotais(linhas) {
  const v = (linhas || []).map(l => Number(l?.total)).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (!v.length) return 0;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function travaDoSweep({ salvos, coletados, varriveisAntes, ativosAntes, totalRecente }) {
  if (!Number.isFinite(totalRecente) || !Number.isFinite(varriveisAntes)) {
    const bloqueado = Number(ativosAntes) > 0 && salvos < ativosAntes * 0.5;
    return { bloqueado, motivo: bloqueado ? `gravou ${salvos} de ${ativosAntes} ativos (< 50%; histórico da fonte ilegível)` : null };
  }
  if (varriveisAntes > 0 && salvos < varriveisAntes * 0.5) {
    return { bloqueado: true, motivo: `gravou ${salvos} de ${varriveisAntes} ativos varríveis (< 50%)` };
  }
  if (totalRecente > 0 && coletados < totalRecente * 0.5) {
    return { bloqueado: true, motivo: `a lista trouxe ${coletados}, menos da metade da mediana ${totalRecente} das últimas rodadas sadias` };
  }
  return { bloqueado: false, motivo: null };
}

// PISO DA ENUMERAÇÃO (24/10, #277) — coletor que varre por SITEMAP (scraper-pecini.mjs: PECINI, SUBLIME, PW).
// Era `lotes.length >= 40` fixo: o sitemap da PECINI encolheu para 38–43 em 22–23/10 e a varredura de ausentes
// passou a ser PULADA na maioria das rodadas — o lote que saía do site ficava ativo. O piso agora é metade da
// mediana do que o próprio sitemap enumerou nas últimas rodadas (`fonte_saude.enumerados`, medido mesmo quando
// o detalhe falha — é a medida da LISTA, não da coleta). Sem histórico legível: o piso fixo antigo.
export function pisoEnumeracao(linhas, pisoFixo) {
  const v = (linhas || []).map(l => Number(l?.enumerados)).filter(n => Number.isFinite(n) && n > 0);
  if (v.length < 3) return { piso: pisoFixo, via: 'fixo' };
  const med = medianaTotais(v.map(total => ({ total })));
  return { piso: Math.max(3, Math.ceil(med * 0.5)), via: `metade da mediana ${med} de ${v.length} rodadas` };
}

// Quantos ausentes uma rodada pode desligar de uma vez: mais da metade do acervo (ou de 5, em fonte pequena)
// sumindo junto é lista ruim, não site esvaziado — mesma régua do motor (runner.mjs, "sumidos pela lista").
export const demaisParaUmaRodada = (sumidos, ativos) => sumidos > Math.max(5, ativos * 0.5);

// SWEEP POR TENANT (26/10). Fonte multi-tenant (LEILOTECH, SUPORTE, HASTAPUBLICA por leilão) grava vários
// leiloeiros na MESMA `fonte`, e o sweep desliga o que a rodada não tocou NA FONTE. Um tenant que deu erro, que
// voltou com a paginação cortada, ou que voltou VAZIO tendo lote ativo no banco tinha o acervo dele inteiro marcado
// `sumiu_da_fonte` — a LEILOTECH perdeu 13 lotes vivos assim no 1º dia. Este é o veredito de UM tenant: devolve o
// motivo para protegê-lo do sweep (o resto da fonte segue varrido normalmente), ou null quando a rodada dele é prova
// de ausência. `ativosNoBanco` null = não consegui contar ⇒ na dúvida, protege (forma nº 2 do CLAUDE.md).
export function tenantParcial({ erro = null, n = 0, parcial = null, ativosNoBanco = 0 } = {}) {
  if (erro) return `erro (${String(erro).slice(0, 80)})`;
  if (parcial) return `parcial (${String(parcial).slice(0, 80)})`;
  if (n > 0) return null;
  if (ativosNoBanco == null || !Number.isFinite(Number(ativosNoBanco))) return 'vazio e acervo do tenant ilegível';
  if (Number(ativosNoBanco) > 0) return `vazio com ${ativosNoBanco} ativo(s) no banco`;
  return null;
}

// Prefixo de fonte_id como literal de LIKE: `_` e `%` são curingas, e `sl_bl_` casaria `slXblX…`.
export const likePrefixo = (prefixo) => `${String(prefixo).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// Mais prefixos que isso viram URL enorme no PostgREST e, de todo modo, já não é "um tenant caiu" — é a rodada
// que caiu: aí o sweep inteiro fica para a próxima.
export const MAX_PROTEGIDOS = 40;

// FREIO QUE NÃO DESTRAVA (26/10, #277). "Mais da metade sumindo de uma vez é lista ruim" protege contra a lista
// parcial de UMA rodada — mas em fonte pequena o fantasma ACUMULA: GIORDANO tinha 14 de 23 ativos fora da lista
// (parados desde 23/09–20/10, todos lidos em rodadas antigas e nunca mais listados) e o freio dizia "demais para
// uma rodada" todo dia, para sempre. Passado o freio, o lote só sai com DUAS provas que a lista ruim não dá:
//   · a enumeração de hoje não encolheu — ≥ metade da mediana do que o site enumerou nas últimas rodadas
//     (`pisoEnumeracao`, a mesma régua do sitemap); sem histórico legível, nada sai (na dúvida, não desliga);
//   · o lote está fora há DIAS, não só hoje: `atualizado_em` mais velho que `diasParado` (lote listado é relido
//     e regravado; o que sumiu numa lista ruim de hoje foi tocado ontem e fica).
export function sumidosLiberados({ fora, ativos, enumerados, historico, agora = Date.now(), diasParado = 3 }) {
  if (!fora.length || !demaisParaUmaRodada(fora.length, ativos)) return { liberar: fora, motivo: null };
  const { piso, via } = pisoEnumeracao(historico, Infinity);
  if (via === 'fixo') return { liberar: [], motivo: `${fora.length} de ${ativos} fora da lista e sem histórico de enumeração para conferir — NÃO desligados` };
  if (!(enumerados >= piso)) return { liberar: [], motivo: `${fora.length} de ${ativos} fora da lista e a lista encolheu (${enumerados} < piso ${piso}, ${via}) — NÃO desligados` };
  const corte = agora - diasParado * 864e5;
  const liberar = fora.filter(a => Date.parse(a.atualizado_em || '') < corte);
  return { liberar, motivo: `${fora.length} de ${ativos} fora da lista (acima do freio); lista inteira (${enumerados} ≥ piso ${piso}) — saem só os ${liberar.length} parados há ${diasParado}+ dias` };
}

// PROVA DE VIDA PELO MAPA (15/11, #428/#462). A listagem do ZUK embute, na 1ª página, o JSON do mapa com o acervo
// INTEIRO (`{"il":<leilão>,"ilo":<lote>,…}` — 1.124 lotes em 15/11), independente do "Carregar mais". A lista de cards
// oscila com o 429 desse botão (858 em 14/11 contra 1.058 em 13/11) sem acusar corte, e a trava de proporção passa
// (858 > metade da mediana): o sweep de 14/11 desligou ~176 lotes VIVOS (184 dos 202 "sumidos" com praça futura
// estavam no mapa). Lote no mapa não é "sumiu da fonte" — o sweep não o toca. Aceita aspas escapadas (\") porque o
// JSON vem dentro de string JS no HTML.
export function codigosMapaZuk(html) {
  const out = new Set();
  for (const m of String(html || '').matchAll(/\\?"il\\?"\s*:\s*(\d+)\s*,\s*\\?"ilo\\?"\s*:\s*(\d+)/g)) out.add(`${m[1]}-${m[2]}`);
  return out;
}

// Candidatos do sweep (linhas {id, fonte_id}) menos os que a fonte prova estarem vivos. `vivos` vazio/ausente = sem
// prova de vida (o sweep segue como antes, com as travas de sempre).
export function semOsVivos(candidatos, vivos) {
  if (!vivos || !vivos.size) return { varrer: candidatos || [], poupados: 0 };
  const varrer = (candidatos || []).filter((c) => !vivos.has(c.fonte_id));
  return { varrer, poupados: (candidatos || []).length - varrer.length };
}

// TENANT QUE ESVAZIOU DE VERDADE (06/12). `tenantParcial` protege o tenant vazio com acervo no banco — certo quando
// a coleta falhou calada, errado quando o leiloeiro TIROU os lotes: o acervo ficava ativo até a data vencer. Medido
// em 06/12 na SUPORTE: GS (3 lotes, 2ª praça "17/12" na vitrine) com o leilão ENCERRADO no site desde 03/12 (um
// arrematado, dois sem lance) e Serpa 7376 com o leilão suspenso — fora do /buscador, ativos para o cliente.
// A página do lote da Suporte embute o JSON do bem: `"slug":"…","status":N` (leilão) e `"sobra":…,"status":N` (lote).
// Lote vivo medido: leilão 3 / lote 1. Fechados medidos: leilão 99 (GS) e 98 (Serpa). Só a faixa 90+ é prova de
// leilão fechado; qualquer outro código (ou página sem o JSON) NÃO prova nada e o tenant segue protegido.
export function statusSuporteDaPagina(html) {
  const s = String(html || '');
  const leilao = Number((s.match(/\\?"slug\\?"\s*:\s*\\?"[^"\\]*\\?"\s*,\s*\\?"status\\?"\s*:\s*(\d+)/) || [])[1]);
  const lote = Number((s.match(/\\?"sobra\\?"\s*:\s*(?:true|false)\s*,\s*\\?"status\\?"\s*:\s*(\d+)/) || [])[1]);
  return { leilao: Number.isFinite(leilao) ? leilao : null, lote: Number.isFinite(lote) ? lote : null };
}
export const leilaoSuporteFechado = (st) => Number.isFinite(st?.leilao) && st.leilao >= 90;

// LOTE RETIRADO DO SITE (13/12, Braga Leilões — bl.leilao.br): a página do lote responde 302 para a HOME do próprio
// site, e o navegador entrega a home com 200 — sem o JSON do lote, `statusSuporteDaPagina` dava leilão ?/lote ? e o
// tenant ficava PROTEGIDO do sweep com 8 lotes que não existem mais ("Em breve novos leilões" na home). Lote cuja URL
// termina na raiz do mesmo host foi tirado do ar: conta como fechado (99). Outro host, outra página ou URL que já era a
// raiz não contam — na dúvida continua protegido.
export function retiradoParaHome(urlPedida, urlFinal) {
  try {
    const a = new URL(urlPedida), b = new URL(urlFinal);
    return a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '') && /\/lote\//.test(a.pathname) && (b.pathname === '/' || b.pathname === '');
  } catch { return false; } // URL inválida: não dá para afirmar retirada — segue protegido
}
export function statusSuporteNavegado(urlPedida, urlFinal, html) {
  return retiradoParaHome(urlPedida, urlFinal) ? { leilao: 99, lote: null, retirado: true } : statusSuporteDaPagina(html);
}

// Veredito sobre os lotes que restaram de um tenant vazio: só libera o sweep quando TODOS foram conferidos e TODOS
// estão fechados no site. Um que não abriu, sem JSON ou ainda aberto ⇒ protege (na dúvida, não desliga).
export function todosFechadosNoSite(statuses) {
  const v = statuses || [];
  return v.length > 0 && v.every((st) => leilaoSuporteFechado(st));
}

// LEILÃO INTEIRO ENCERRADO (13/12). A trava de proporção do sweep existe para que uma coleta ruim não aposente o
// acervo — mas ela também segura o caso legítimo em que UM leilão grande termina: o Caixa 569 da Líder (praças
// 24/11 e 30/11) deixou 520 lotes ativos por 2 semanas, 391 deles sem data (a página do lote só é visitada para 60
// por rodada), então nem a limpeza por data os alcançava. O fato que resolve é do LEILÃO, não do lote: o JSON da
// página traz o status do evento, e todo lote de um evento fechado está fechado. Agrupa o que a coleta não viu pelo
// slug do evento na URL; a amostra (até 2 lotes) é conferida no site.
export function eventoSuporteDoUrl(url) {
  const m = String(url || '').match(/\/eventos\/leilao\/([^/?#]+)\/lote\//);
  return m ? m[1] : null;
}
export function restantesPorEvento(rows, vistos) {
  const porEvento = new Map();
  for (const r of rows || []) {
    if (vistos?.has(r.fonte_id)) continue;
    const ev = eventoSuporteDoUrl(r.url_lote);
    if (!ev) continue;
    if (!porEvento.has(ev)) porEvento.set(ev, []);
    porEvento.get(ev).push(r);
  }
  return porEvento;
}
export const amostraDoEvento = (rows) => (rows.length > 1 ? [rows[0], rows[rows.length - 1]] : rows.slice(0, 1));
// Evento fechado = a amostra inteira abriu e disse leilão >= 90. Um que não abriu ou ainda aberto ⇒ não mexe.
export const eventoFechadoNoSite = (statuses, tamanho) => statuses.length >= Math.min(2, tamanho) && todosFechadosNoSite(statuses);
