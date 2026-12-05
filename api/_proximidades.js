/**
 * Helper de proximidades via OpenStreetMap/Overpass (grátis).
 * Reusado pelo cron (enriquecer-proximidades) e pelo on-demand (proximidades-imovel).
 */
// Instâncias públicas do Overpass, em ordem. A primeira costuma limitar (429) nos
// horários de pico; sem espelho, um 429 zerava os pontos próximos da tela inteira.
// Tentamos as demais antes de desistir.
// 05/12: SAIU o `overpass.osm.ch`. Ele é um extrato SÓ DA SUÍÇA — para qualquer coordenada no
// Brasil responde 200, rápido e com `elements: []`. Era o espelho "mais saudável" da lista e o
// que mais produzia vazio: aparece em 2.215 lotes e é a base de TODOS os 110 gravados como
// "nenhum ponto de interesse" (a regra de dois espelhos distintos era satisfeita pelo par
// osm.ch + mail.ru). Ao incluir espelho novo, confira com uma coordenada de SP capital que ele
// devolve farmácia — 200 com lista vazia não prova que o espelho cobre o Brasil.
const OVERPASS_MIRRORS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.openstreetmap.ru/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
// O overpass-api.de responde 406 a pedido sem User-Agent ou com o de biblioteca (medido 05/12):
// sem isto o espelho principal estava fora para nós o tempo todo, não só quando sobrecarregado.
const USER_AGENT = 'BidProBrasil/1.0 (+https://bidprobrasil.com.br)';
const RAIO = 4000; // metros

// Categorias → tags OSM. Chaves iguais às usadas na UI (CATS_PROX).
export const CATEGORIAS = [
  { key: 'praia',      tags: [['natural', 'beach']] },
  { key: 'transporte', tags: [['highway', 'bus_stop'], ['railway', 'station'], ['station', 'subway'], ['railway', 'subway_entrance']] },
  { key: 'mercado',    tags: [['shop', 'supermarket']] },
  { key: 'farmacia',   tags: [['amenity', 'pharmacy']] },
  { key: 'saude',      tags: [['amenity', 'hospital'], ['amenity', 'clinic']] },
  { key: 'escola',     tags: [['amenity', 'school']] },
  { key: 'shopping',   tags: [['shop', 'mall']] },
];

export function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}
function classifica(tags) {
  for (const c of CATEGORIAS) if (c.tags.some(([k, v]) => tags?.[k] === v)) return c.key;
  return null;
}

// O Overpass avisa erro de RUNTIME (query estourou o timeout, sem memória, sobrecarga) com
// **HTTP 200** e um campo `remark` no corpo, junto de `elements: []`. Checar `res.ok` não
// alcança isso: a resposta é um 200 legítimo com um vazio que NÃO significa "não há nada por
// perto", e sim "não consegui procurar". Sem esta checagem o vazio virava resposta válida,
// era gravado no banco e a tela dizia "Nenhum ponto de interesse mapeado nas proximidades"
// para um imóvel no meio de São Paulo. É a mesma família do `.json()` sem `.ok`, um nível
// mais fundo: aqui o erro vem DENTRO de um 200.
function falhaEmbutida(data) {
  const r = data && data.remark;
  return r ? String(r).slice(0, 200) : null;
}

/**
 * Consulta o Overpass e devolve `{ pontos, vazio, espelho }`.
 *   - `vazio: false` → `pontos` tem o mais próximo de cada categoria encontrada.
 *   - `vazio: true`  → um espelho SAUDÁVEL respondeu com zero elementos. É um indício de vazio,
 *                      NÃO um veredito: quem chama precisa de várias observações antes de gravar
 *                      "não há nada aqui" (ver `proximidades_vazios` no cron).
 *   - `espelho`      → QUAL instância respondeu. Devolvido sempre, e é a informação que faltava:
 *                      até 17/08 o sistema não guardava isto em lugar nenhum, então "por que este
 *                      lote deu vazio três vezes" só podia ser INFERIDO. Um espelho com extrato
 *                      regional ou desatualizado responde 200 com `elements: []` — vazio de
 *                      aparência saudável, indistinguível do vazio real sem saber a origem. O
 *                      chamador usa isto para exigir DOIS espelhos distintos antes de confirmar.
 *   - LANÇA           → não foi possível consultar (todos os espelhos fora/limitados).
 *
 * ─── POR QUE ESTE DESENHO (correção da correção, 10/08, mesmo dia) ─────────────────────────
 * A 1ª tentativa de corrigir o "vazio falso" fez duas coisas erradas, e as duas apareceram em
 * 3 horas de produção:
 *
 * 1. CORROBORAÇÃO INSTANTÂNEA NÃO CORROBORA NADA. Perguntar a um 2º espelho no MESMO instante,
 *    sob a MESMA condição de carga, não é uma segunda observação — é a mesma observação duas
 *    vezes. Resultado medido: 247 de 248 imóveis processados saíram "vazio confirmado",
 *    incluindo 11 em São Paulo capital e 7 no Rio, onde 4 km sempre têm escola e farmácia.
 *    Só o TEMPO separa "a região não tem POI" de "os espelhos estavam sobrecarregados agora":
 *    a corroboração real é temporal, feita pelo chamador ao longo de execuções diferentes.
 *
 * 2. O PARALELO MULTIPLICAVA A CAUSA POR 5. `Promise.any` sobre os 5 espelhos dispara 5
 *    requisições por imóvel; com lote de 40 a cada 15 min, dava ~800 req/h contra instâncias
 *    PÚBLICAS que limitam por IP. Ou seja: a otimização de latência estava PRODUZINDO o
 *    rate-limit que gerava os vazios. Sequencial com rodízio faz 1 requisição por imóvel no
 *    caso bom — 5× menos carga — e ainda distribui entre os espelhos.
 */
export async function consultarProximidades(lat, lng, { rodizio = 0, prazoMs = 0 } = {}) {
  const blocos = CATEGORIAS.flatMap(c => c.tags.map(([k, v]) => `nwr["${k}"="${v}"](around:${RAIO},${lat},${lng});`)).join('');
  const query = `[out:json][timeout:20];(${blocos});out center tags;`;
  // PRAZO TOTAL (05/12). O on-demand roda no Edge, que corta em 25 s: com 12 s por espelho, dois
  // espelhos lentos já passavam disso e o cliente recebia 504 cru (8 em 02/12) em vez do 502
  // "tentar novamente". Com prazo, cada tentativa usa só o que sobra e a função sempre responde.
  const fim = prazoMs > 0 ? Date.now() + prazoMs : Infinity;

  const tentarEspelho = async (endpoint, timeoutMs) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT, Accept: 'application/json' },
      body: 'data=' + encodeURIComponent(query),
      signal: AbortSignal.timeout(timeoutMs),
    });
    // 429/504 e afins: espelho limitado ou fora. NÃO é resposta.
    if (!res.ok) throw new Error(`overpass ${res.status}`);
    // Erro de runtime também vem em HTTP 200 como página HTML (kumi e private.coffee em 05/12:
    // "open64: No such file ... osm3s_osm_base" — o banco do espelho sumiu). Diga isso, em vez
    // de um "Unexpected token <" que não conta o que aconteceu.
    const corpo = await res.text();
    let json;
    try { json = JSON.parse(corpo); } catch {
      const msg = corpo.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').match(/Error:?\s*(.{0,120})/i)?.[1];
      throw new Error(`overpass 200 sem JSON${msg ? `: ${msg}` : ''}`);
    }
    // O Overpass avisa erro de RUNTIME com HTTP 200 + `remark`. Checar `.ok` não alcança.
    const remark = falhaEmbutida(json);
    if (remark) throw new Error(`overpass 200 com remark: ${remark}`);
    return json;
  };

  // SEQUENCIAL com rodízio: começa por um espelho diferente a cada chamada, para espalhar a
  // carga em vez de concentrar tudo no primeiro da lista. Para no PRIMEIRO que responder limpo.
  const ordem = OVERPASS_MIRRORS.map((_, i) => OVERPASS_MIRRORS[(i + rodizio) % OVERPASS_MIRRORS.length]);
  const erros = [];
  for (const ep of ordem) {
    const resta = fim - Date.now();
    if (resta < 2000) { erros.push('prazo esgotado'); break; }
    try {
      const json = await tentarEspelho(ep, Math.min(12000, resta));
      const elementos = Array.isArray(json.elements) ? json.elements : [];
      // Zero elementos de um espelho SAUDÁVEL: devolve como indício, não como veredito, e para
      // por aqui — insistir nos outros espelhos só multiplicaria a carga sem trazer certeza.
      if (!elementos.length) return { pontos: {}, vazio: true, espelho: ep };

      const melhores = {};
      for (const el of elementos) {
        const plat = el.lat ?? el.center?.lat, plng = el.lon ?? el.center?.lon;
        if (plat == null || plng == null) continue;
        const cat = classifica(el.tags || {});
        if (!cat) continue;
        const dist = haversine(lat, lng, plat, plng);
        if (!melhores[cat] || dist < melhores[cat].dist_m) {
          melhores[cat] = { nome: el.tags?.name || null, dist_m: dist, lat: plat, lng: plng };
        }
      }
      // Veio elemento mas nenhum casou com as CATEGORIAS: é vazio de verdade para a nossa
      // finalidade — e a resposta prova que o espelho estava saudável. Ainda assim entra como
      // indício, pela mesma razão do caso acima.
      return { pontos: melhores, vazio: Object.keys(melhores).length === 0, espelho: ep };
    } catch (e) {
      erros.push(String(e?.message || e));
    }
  }
  throw new Error(`overpass indisponível: ${erros.join('; ')}`);
}
