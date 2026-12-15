/**
 * QUEM É QUEM NO PROCESSO (dono, 15/12): exequente, executado, os advogados de cada lado e o juiz.
 *
 * Fonte: as publicações do DJEN (Comunica CNJ), que o documental já consulta de graça. O DataJud público não traz
 * partes nem juiz. Puro, sem rede: recebe os itens crus da API.
 *
 * O DJEN lista destinatários e advogados SEPARADOS: não diz quem defende quem. Só afirmamos o lado quando
 *   (a) o texto liga os dois ("EXEQUENTE : FULANO ADVOGADO(A) : BELTRANO (OAB RS1)", padrão do eproc), ou
 *   (b) o advogado só aparece em intimações dirigidas a um único lado, e o outro lado é intimado sem ele.
 * O resto vai para `sem_lado`. Trocar o advogado de lado seria pior do que não informar.
 */
const ACENTO = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', uml: '\u0308' };
const ENT = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: ' ', gt: ' ', ordm: 'º', ordf: 'ª', ndash: '-', mdash: '-', sect: '§', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', deg: '°' };
export function textoLimpo(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&([A-Za-z])(acute|grave|circ|tilde|cedil|uml);/g, (_, l, k) => (l + ACENTO[k]).normalize('NFC'))
    .replace(/&#(\d{2,5});/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? ' ')
    .replace(/\s+/g, ' ').trim();
}
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const nomeLimpo = (s) => String(s || '').replace(/\s+/g, ' ').replace(/^[\s:,.\-–]+|[\s:,\-–]+$/g, '').slice(0, 140)
  .replace(/^.*$/, (n) => (/[a-z]/.test(n) ? n : n.toUpperCase())); // o TJSP manda "IMOBILIáRIOS"

// "RS077669" + RS, "304021-D" + SP → 77669/RS, 304021/SP.
function oabDe(numero, uf) {
  const n = String(numero || '').match(/\d+/)?.[0]?.replace(/^0+/, '') || '';
  const u = String(uf || String(numero || '').match(/^[A-Z]{2}/i)?.[0] || '').toUpperCase();
  return n ? { n, uf: /^[A-Z]{2}$/.test(u) ? u : '' } : null;
}

// ── Juiz ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const PAL = "[A-ZÀ-Ý][A-Za-zÀ-ÿ'’]+";
const LIG = '(?:d[aeo]s?|e|D[AEO]S?|E)';
const NOME = `${PAL}(?:\\s+(?:${LIG}\\s+)?${PAL}){1,8}`;
const JUIZ = '(?:[Jj]u[ií]z(?:a|\\([ií]?z?a\\))?|JU[IÍ]Z(?:A|\\([IÍ]?Z?A\\))?)';
const CARGO = '(?:de Direito|do Trabalho|Federal|DE DIREITO|DO TRABALHO|FEDERAL|Coordenador[a]?)';
// "CARLA FERNANDES DA CUNHA Juíza do Trabalho Titular" · "Wilson Leite Corrêa, Juiz de Direito"
const RE_ASSINA = new RegExp(`(${NOME})\\s*[,–-]?\\s*(${JUIZ})\\s+(${CARGO})((?:\\s+(?:em\\s+)?(?:Titular|Substitut[oa]|substituição|Respondência|Auxiliar|TITULAR|SUBSTITUT[OA]|de 2º))?)`, 'g');
// "JUIZ(A): CRISTINA NOSARI GARCIA" · "Juíza: Drº LÍVIA VAZ" · "JUIZ DO PROCESSO: Celso ..." · "Juiz(a) de Direito: Dr(a). X"
const RE_ROTULO = new RegExp(`${JUIZ}(?:\\s+(?:DO PROCESSO|do processo|${CARGO}))?\\s*:\\s*(?:(?:Dr|DR|Exm|EXM|MM)[a-zA-Zªº°]*(?:\\([aA]\\))?\\.?\\s*){0,2}(${NOME})`, 'g');
// Palavra de cabeçalho/cargo no meio da sequência maiúscula = não é nome de gente.
const NAO_NOME = /\b(PODER|JUDICIARIO|JUSTICA|VARA|TRIBUNAL|COMARCA|EDITAL|INTIMACAO|INTIME|INTIMEM|DESPACHO|DECISAO|SENTENCA|LEILAO|PRACA|PROCESSO|JUIZO|JUIZ|JUIZA|TITULAR|SUBSTITUTO|ESTADO|FORUM|SECRETARIA|CARTORIO|CONCLUSAO|SERVIDOR|LEILOEIR[OA]|EXCELENTISSIM[OA]|DIREITO|TRABALHO|MERITISSIM[OA]|MINISTERIO|PUBLICO|CUMPRA|PUBLIQUE|VISTOS|MANDADO|REGIAO|DATA|ASSINAD[OA])\b/;
const TITULO = /^(?:(?:O|A|Sr|Sra|Dr|Dra|DR|DRA|Doutor|Doutora|DOUTOR|DOUTORA|MM|Exmo|Exma)\b\.?\s*)+/;
export function juizesDoTexto(texto) {
  const t = textoLimpo(texto);
  const out = [];
  const por = (nome, cargo, pos) => {
    const n = nomeLimpo(String(nome).replace(TITULO, ''));
    if (n.split(' ').length < 2 || n.length < 6 || NAO_NOME.test(norm(n))) return;
    out.push({ nome: n, cargo, pos });
  };
  for (const m of t.matchAll(RE_ASSINA)) {
    // Juiz convocado no 2º grau é relator de recurso, não o juiz da causa.
    if (/^\s*(?:Substitut[oa]\s+)?(?:em|de)\s+(?:2|segundo)/i.test(t.slice(m.index + m[0].length)) || /de 2º/.test(m[4])) continue;
    const fem = /ju[ií]za\b/i.test(m[2]);
    por(m[1], `${fem ? 'Juíza' : /\(/.test(m[2]) ? 'Juiz(a)' : 'Juiz'} ${m[3].toLowerCase().replace('direito', 'Direito').replace('trabalho', 'Trabalho').replace('federal', 'Federal')}${m[4] ? ` ${m[4].trim().toLowerCase()}` : ''}`, m.index);
  }
  for (const m of t.matchAll(RE_ROTULO)) por(m[1], 'Juiz(a)', m.index);
  return out.sort((a, b) => a.pos - b.pos);
}

// ── Advogado ligado à parte no texto (cabeçalho do eproc) ─────────────────────────────────────────────────────────
const ATIVO = 'EXEQUENTE|AUTORA?|REQUERENTE|RECLAMANTE|EMBARGANTE|IMPETRANTE';
const PASSIVO = 'EXECUTAD[OA]|R[ÉE]U?|REQUERID[OA]|RECLAMAD[OA]|EMBARGAD[OA]|IMPETRAD[OA]';
const TERCEIRO = 'INTERESSAD[OA]|TERCEIR[OA] INTERESSAD[OA]|TERCEIRO';
// O eproc às vezes cola o rótulo no nome ("...S AADVOGADO(A): X", "UNIÃOINTERESSADO: Y"): só os rótulos curtos exigem fronteira.
const RE_CAB = new RegExp(`(?:(?<![A-ZÀ-Ý])(?:(${ATIVO})|(${PASSIVO}))|(${TERCEIRO})|(ADVOGAD[OA]|PROCURADORA?))(?:\\([AS]\\))?\\s*:\\s*`, 'g');
export function vinculosDoTexto(texto) {
  const t = textoLimpo(texto).slice(0, 8000);
  const ms = [...t.matchAll(RE_CAB)];
  const out = [];
  let parte = null;
  ms.forEach((m, i) => {
    const bruto = t.slice(m.index + m[0].length, ms[i + 1]?.index ?? m.index + m[0].length + 160);
    if (!m[4]) {
      // O nome só é confiável quando delimitado pelo rótulo seguinte (senão engole o corpo do despacho).
      const nome = ms[i + 1] ? nomeLimpo(bruto.replace(/\((?:OAB|CPF|CNPJ)[^)]*\)/gi, '')) : '';
      parte = nome && nome.length <= 120 && !/\d{3}/.test(nome) ? { nome, polo: m[1] ? 'ativo' : m[2] ? 'passivo' : 'terceiro' } : null;
      return;
    }
    const adv = bruto.match(/^\s*([^()]{5,90}?)\s*\(OAB\s*([A-Z]{2})\s*0*(\d{2,7})[^)]*\)/);
    if (parte && adv) out.push({ parte: parte.nome, polo: parte.polo, advogado: nomeLimpo(adv[1]), oab: { n: adv[3], uf: adv[2] } });
  });
  return out;
}

// ── Montagem ──────────────────────────────────────────────────────────────────────────────────────────────────────
const RECURSO = /agravo|apela|recurso|embargos (?:infring|de diverg)|mandado de seguran|habeas/i;
const POLO = { A: 'ativo', P: 'passivo' };
export function papeisDaClasse(classe) {
  const c = norm(classe);
  if (/EXECUCAO|CUMPRIMENTO|CUMSEN/.test(c)) return { ativo: 'Exequente', passivo: 'Executado' };
  if (/TRABALHISTA/.test(c)) return { ativo: 'Reclamante (exequente)', passivo: 'Reclamado (executado)' };
  return { ativo: 'Parte autora', passivo: 'Parte ré' };
}
const classeLegivel = (c) => { const t = String(c || '').toLowerCase().trim(); return t ? t[0].toUpperCase() + t.slice(1) : ''; };
// Marcadores que o tribunal grava no lugar do nome.
const SEM_NOME = /^(SIGILO|SEGREDO DE JUSTICA|TERCEIROS? INTERESSADOS?|NAO INFORMADO|A APURAR|OS MESMOS|CADASTRO NACIONAL DE PESSOAS JURIDICAS)$/;
// Presença do advogado × presença do lado nas publicações (1 = sempre juntos).
const jaccard = (juntos, a, b) => (a + b - juntos > 0 ? juntos / (a + b - juntos) : 0);
const maisComum = (mapa) => [...mapa.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

export function extrairPartesProcesso(items) {
  const todos = (items || []).filter(Boolean);
  // No recurso os polos se invertem (o executado vira "agravante" = polo ativo): fica só a ação de origem.
  const origem = todos.filter((i) => !RECURSO.test(i.nomeClasse || ''));
  if (!origem.length) return null;
  const data = (i) => String(i.data_disponibilizacao || i.dataDisponibilizacao || '').slice(0, 10);
  const its = [...origem].sort((a, b) => data(b).localeCompare(data(a)));

  const lados = { ativo: new Map(), passivo: new Map(), terceiro: new Map() };
  const advs = new Map();
  const polosVistos = new Map(); // polo → nº de publicações
  const vinc = new Map();        // chave do advogado → Map("polo|parte" → n)
  // Mesmo advogado com OAB principal e suplementar, ou nome de casada e de solteira: uma pessoa só.
  const porNome = new Map(), porOab = new Map();
  const chaveAdv = (nome, oab) => {
    const id = oab?.n && oab.uf ? `${oab.n}/${oab.uf}` : '';
    const k = porNome.get(norm(nome)) || (id && porOab.get(id)) || norm(nome);
    porNome.set(norm(nome), k); if (id && !porOab.has(id)) porOab.set(id, k);
    return k;
  };
  const novoAdv = (nome) => ({ nome, oabs: new Map(), pubs: 0, polos: new Map() });
  const somaOab = (g, oab) => { if (oab) { const o = `${oab.n}${oab.uf ? `/${oab.uf}` : ''}`; g.oabs.set(o, (g.oabs.get(o) || 0) + 1); } };
  for (const it of its) {
    const polos = new Set();
    for (const d of it.destinatarios || []) {
      const nome = nomeLimpo(d?.nome); if (!nome || SEM_NOME.test(norm(nome))) continue;
      const polo = POLO[d.polo] || 'terceiro';
      polos.add(polo);
      if (!lados[polo].has(norm(nome))) lados[polo].set(norm(nome), nome);
    }
    for (const p of polos) polosVistos.set(p, (polosVistos.get(p) || 0) + 1);
    const contados = new Set();
    for (const a of it.destinatarioadvogados || []) {
      const v = a?.advogado || a; const oab = oabDe(v?.numero_oab, v?.uf_oab); const nome = nomeLimpo(v?.nome);
      if (!nome) continue;
      const k = chaveAdv(nome, oab);
      const g = advs.get(k) || novoAdv(nome);
      somaOab(g, oab); advs.set(k, g);
      if (contados.has(k)) continue;
      contados.add(k); g.pubs++;
      for (const p of polos) g.polos.set(p, (g.polos.get(p) || 0) + 1);
    }
    for (const v of vinculosDoTexto(it.texto)) {
      const k = chaveAdv(v.advogado, v.oab);
      if (!advs.has(k)) { const g = novoAdv(v.advogado); somaOab(g, v.oab); g.pubs = 1; advs.set(k, g); }
      // "INTERESSADO" no cabeçalho pode ser parte de verdade: se o DJEN já disse o polo dela, vale o do DJEN.
      const np = norm(v.parte);
      const polo = ['ativo', 'passivo', 'terceiro'].find((p) => lados[p].has(np)) || v.polo;
      if (!lados[polo].has(np)) lados[polo].set(np, v.parte);
      const m = vinc.get(k) || new Map(); m.set(`${polo}|${np}`, (m.get(`${polo}|${np}`) || 0) + 1); vinc.set(k, m);
    }
  }
  // A mesma parte em dois polos (ex.: terceiro que depois virou exequente): fica no polo da ação.
  for (const p of ['ativo', 'passivo']) for (const n of lados[p].keys()) lados.terceiro.delete(n);

  const adv = { ativo: [], passivo: [], terceiro: [] };
  const semLado = [];
  for (const [k, g] of advs) {
    const base = { nome: g.nome, oab: maisComum(g.oabs) };
    const v = vinc.get(k);
    const polosTexto = v ? new Set([...v.keys()].map((x) => x.split('|')[0])) : new Set();
    if (polosTexto.size === 1) {
      const polo = [...polosTexto][0];
      adv[polo].push({ ...base, de: [...v.keys()].map((x) => lados[polo].get(x.split('|')[1])).filter(Boolean).slice(0, 4), base: 'texto' });
      continue;
    }
    // (b) anda junto com UM lado em quase todas as publicações e quase nunca com os outros. Exige que outro lado
    // exista nas publicações (senão não há contraste) e mais de uma publicação.
    const j = [...polosVistos].map(([p, n]) => [p, jaccard(g.polos.get(p) || 0, g.pubs, n)]).sort((x, y) => y[1] - x[1]);
    const exclusivo = g.polos.size === 1 && g.pubs >= 2;
    const parceiro = g.pubs >= 5 && j[0]?.[1] >= 0.9 && (j[1]?.[1] ?? 0) <= 0.4;
    if (!polosTexto.size && polosVistos.size > 1 && (exclusivo || parceiro)) adv[exclusivo ? [...g.polos.keys()][0] : j[0][0]].push({ ...base, de: [], base: 'intimacoes' });
    else semLado.push(base);
  }

  // Juiz: a assinatura mais recente na ação de origem; quem mais assinou nos 12 meses anteriores vai como "também".
  let juiz = null; const outros = [];
  for (const it of its) {
    const js = juizesDoTexto(it.texto); if (!js.length) continue;
    const j = js[js.length - 1];
    const reg = { nome: j.nome, cargo: j.cargo, data: data(it), orgao: it.nomeOrgao || '' };
    if (!juiz) { juiz = reg; continue; }
    if (norm(reg.nome) === norm(juiz.nome)) { if (juiz.cargo === 'Juiz(a)' && j.cargo !== 'Juiz(a)') juiz.cargo = j.cargo; continue; }
    if (outros.length < 2 && !outros.some((o) => norm(o.nome) === norm(reg.nome))
      && Date.parse(juiz.data) - Date.parse(reg.data) < 366 * 864e5) outros.push(reg);
  }

  const classe = its.find((i) => i.nomeClasse)?.nomeClasse || '';
  const papeis = papeisDaClasse(classe);
  const lado = (p, papel) => ({ papel, partes: [...lados[p].values()].slice(0, 12), total: lados[p].size, advogados: adv[p].slice(0, 12) });
  return {
    classe: classeLegivel(classe), tribunal: its[0].siglaTribunal || '', orgao: its[0].nomeOrgao || '',
    ativo: lado('ativo', papeis.ativo), passivo: lado('passivo', papeis.passivo), terceiros: lado('terceiro', 'Terceiro interessado'),
    sem_lado: semLado.slice(0, 15), juiz, outros_juizes: outros,
    publicacoes: its.length, ultima_publicacao: data(its[0]), fonte: 'djen',
  };
}

/**
 * Junta o que a IA leu nos DOCUMENTOS (edital/matrícula) ao que veio do DJEN. O DJEN manda; o documento completa:
 * parte que faltou, lado de advogado ainda sem lado, escritório (o DJEN não traz) e juiz quando nenhuma publicação o nomeia.
 */
export function juntarPartesDocumento(djen, docs) {
  const partesDoc = (Array.isArray(docs?.partes) ? docs.partes : []).filter((p) => p && nomeLimpo(p.nome)).slice(0, 12);
  const juizDoc = nomeLimpo(String(docs?.juiz || '').replace(TITULO, ''));
  if (!djen && !partesDoc.length && !juizDoc) return null;
  const vazio = (papel) => ({ papel, partes: [], total: 0, advogados: [] });
  const r = djen ? structuredClone(djen) : {
    classe: '', tribunal: '', orgao: '', ativo: vazio('Exequente'), passivo: vazio('Executado'), terceiros: vazio('Terceiro interessado'),
    sem_lado: [], juiz: null, outros_juizes: [], publicacoes: 0, ultima_publicacao: '', fonte: 'documentos',
  };
  const lados = [r.ativo, r.passivo, r.terceiros];
  const mesmaPessoa = (a, b) => { const x = norm(a).replace(/ /g, ''), y = norm(b).replace(/ /g, ''); return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 10 && (x.includes(y) || y.includes(x)))); };
  for (const p of partesDoc) {
    const papel = norm(p.papel);
    const alvo = lados.find((l) => l.partes.some((n) => mesmaPessoa(n, p.nome))) || (/EXEQ|AUTOR|REQUERENTE|RECLAMANTE/.test(papel) ? r.ativo : /EXEC|REU|REQUERID|RECLAMAD/.test(papel) ? r.passivo : r.terceiros);
    if (!alvo.partes.some((n) => mesmaPessoa(n, p.nome)) && alvo.partes.length < 12) { alvo.partes.push(nomeLimpo(p.nome)); alvo.total++; usouDoc(); }
    for (const a of (Array.isArray(p.advogados) ? p.advogados : []).slice(0, 6)) {
      const nome = nomeLimpo(a?.nome); const escritorio = nomeLimpo(a?.escritorio);
      const num = String(a?.oab || '').match(/\d[\d.]*/)?.[0]?.replace(/\D/g, '').replace(/^0+/, '') || '';
      const igual = (x) => (num && x.oab.split('/')[0] === num) || mesmaPessoa(x.nome, nome);
      if (!nome && !escritorio) continue;
      const ja = lados.flatMap((l) => l.advogados).find(igual);
      if (ja) { if (escritorio && !ja.escritorio) { ja.escritorio = escritorio; usouDoc(); } continue; }
      const i = r.sem_lado.findIndex(igual);
      const reg = i >= 0 ? r.sem_lado.splice(i, 1)[0] : { nome, oab: num ? `${num}${String(a.oab).match(/\b[A-Z]{2}\b/)?.[0]?.replace(/^/, '/') || ''}` : '' };
      alvo.advogados.push({ ...reg, ...(escritorio ? { escritorio } : {}), de: [nomeLimpo(p.nome)], base: 'documento' }); usouDoc();
    }
  }
  if (!r.juiz && juizDoc.split(' ').length >= 2 && !NAO_NOME.test(norm(juizDoc))) { r.juiz = { nome: juizDoc, cargo: 'Juiz(a)', data: '', orgao: '', base: 'documento' }; usouDoc(); }
  return r;
  function usouDoc() { if (r.fonte === 'djen') r.fonte = 'djen+documentos'; }
}
