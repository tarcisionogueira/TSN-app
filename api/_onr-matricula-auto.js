/**
 * MATRÍCULA PELA ONR SEM DIGITAR O CARTÓRIO (12/12, dono: "não faz sentido consultar o cartório, visto que já temos o
 * cartório lido pela IA ao gerar os relatórios").
 *
 *  · dadosDoImovel(imovelId): o que o documental leu (extracao.cartorio, numeroMatricula, comarca) + cidade/UF do lote.
 *  · resolverCartorio({ uf, cidade, nome, modalidade }): casa o nome lido com a lista da ONR daquela UF. A lista vem do
 *    cache em app_config por 7 dias (o login da ONR na homologação já passou de 55 s: listar a cada pedido travaria a tela).
 *    Devolve { escolhido, candidatos, motivo }: `escolhido` só quando o casamento é inequívoco. Ambíguo NÃO chuta: a tela
 *    mostra os candidatos (forma nº 10: um cartório errado gasta crédito e devolve a matrícula de outro imóvel).
 *  · verificarEArquivar(reg, quem): consulta a certidão de inteiro teor e, chegando o PDF, ele vira a Matrícula do imóvel
 *    (a anterior passa a "outro"). Usado pela tela (onr-matricula 'verificar') e pelo cron do cartório.
 */
import { listarCartoriosUf, listarEstados, verificarCertidao, lista, TIPO_SERVICO } from './_onr-ws.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_DIAS = 7;

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

export const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** O que o documental e o lote sabem do registro deste imóvel. Nada lido = campos nulos (a tela pede à mão). */
export async function dadosDoImovel(imovelId) {
  if (!UUID.test(String(imovelId || ''))) return {};
  const [[im], [doc]] = await Promise.all([
    sb('GET', `imoveis_leilao?id=eq.${imovelId}&select=numero_matricula,cidade,estado`).then((r) => r || []),
    sb('GET', `analises_documental?imovel_id=eq.${imovelId}&status=eq.concluida&select=result&order=updated_at.desc&limit=1`).then((r) => r || []),
  ]);
  const ext = doc?.result?.extracao || {};
  return {
    matricula: ext.numeroMatricula || im?.numero_matricula || null,
    cartorio: ext.cartorio || null,
    cns: /^\d{5,6}$/.test(String(ext.cartorioCns || '').replace(/\D/g, '')) ? String(ext.cartorioCns).replace(/\D/g, '').padStart(6, '0') : null,
    comarca: ext.comarca || null,
    cidade: im?.cidade || null,
    uf: im?.estado || null,
  };
}

export async function cartoriosDaUf(uf, tipoServico, quem) {
  const chave = `onr_cartorios_${tipoServico}_${uf}`;
  const [c] = (await sb('GET', `app_config?key=eq.${chave}&select=value`)) || [];
  let cache = null;
  try { cache = c?.value ? (typeof c.value === 'string' ? JSON.parse(c.value) : c.value) : null; } catch { cache = null; } // padrao-ok: cache ilegível = buscar de novo na ONR
  if (cache?.em && Array.isArray(cache.lista) && cache.lista.length && Date.now() - new Date(cache.em).getTime() < CACHE_DIAS * 86400e3) return cache.lista;
  // A lista de estados quase não muda: fica em cache por 30 dias (na homologação ela sozinha leva ~33 s).
  const chaveEst = `onr_estados_${tipoServico}`;
  const [ce] = (await sb('GET', `app_config?key=eq.${chaveEst}&select=value`)) || [];
  let estados = null;
  try { const v = ce?.value ? (typeof ce.value === 'string' ? JSON.parse(ce.value) : ce.value) : null; if (v?.em && Array.isArray(v.lista) && v.lista.length && Date.now() - new Date(v.em).getTime() < 30 * 86400e3) estados = v.lista; } catch { estados = null; } // padrao-ok: cache ilegível = buscar de novo na ONR
  if (!estados) {
    estados = await listarEstados({ tipoServico }, { userId: quem || null });
    if (estados.length) await sb('POST', 'app_config?on_conflict=key', { key: chaveEst, value: JSON.stringify({ em: new Date().toISOString(), lista: estados.map((x) => ({ ID: x.ID, UF: x.UF, Estado: x.Estado })) }) }, 'resolution=merge-duplicates,return=minimal')
      .catch((e) => console.warn('[onr-auto] cache de estados não gravado:', e?.message || e));
  }
  const todos = await listarCartoriosUf({ tipoServico, uf }, { userId: quem || null, estados });
  const listaUf = todos.filter((x) => String(x.UF || '').trim().toUpperCase() === uf)
    .map((x) => ({ id: Number(x.ID), cns: x.CNS || null, nome: x.Razao || x.Nome || '', cidade: x.Cidade || '', uf: String(x.UF || '').toUpperCase() }));
  if (listaUf.length) {
    await sb('POST', 'app_config?on_conflict=key', { key: chave, value: JSON.stringify({ em: new Date().toISOString(), lista: listaUf }) }, 'resolution=merge-duplicates,return=minimal')
      .catch((e) => console.warn('[onr-auto] cache de cartórios não gravado:', e?.message || e));
  }
  return listaUf;
}

// "2º Ofício", "1ª Circunscrição", "4ª Zona", "Segundo Registro" → 2/1/4/2.
const EXTENSO = { primeiro: 1, primeira: 1, segundo: 2, segunda: 2, terceiro: 3, terceira: 3, quarto: 4, quarta: 4, quinto: 5, quinta: 5, sexto: 6, sexta: 6, setimo: 7, setima: 7, oitavo: 8, oitava: 8, nono: 9, nona: 9, decimo: 10, decima: 10 };
export function ordinal(nome) {
  const s = semAcento(nome);
  const m = s.match(/(\d{1,2})\s*(?:º|ª|o|a|°)?\s*(?:oficio|registro|cartorio|circunscricao|zona|ri\b|tabelionato|servico|serventia)/);
  if (m) return Number(m[1]);
  const m2 = s.match(/(\d{1,2})\s*(?:º|ª|°)/);
  if (m2) return Number(m2[1]);
  for (const [p, n] of Object.entries(EXTENSO)) if (new RegExp(`\\b${p}\\b`).test(s)) return n;
  return null;
}

/** Casa o cartório lido pela IA com a lista da ONR. Só escolhe quando não há dúvida. */
export async function resolverCartorio({ uf, cidade, nome, comarca, cns, modalidade, quem }) {
  const UF = String(uf || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(UF)) return { escolhido: null, candidatos: [], motivo: 'sem UF do imóvel' };
  const tipoServico = modalidade === 'inteiro_teor' ? TIPO_SERVICO.certidao : TIPO_SERVICO.matricula_online;
  const todos = await cartoriosDaUf(UF, tipoServico, quem);
  if (!todos.length) return { escolhido: null, candidatos: [], motivo: `a ONR não lista cartório em ${UF} para esta modalidade` };
  // CNS lido na matrícula (11/12): identificação única — vence o casamento por nome e cidade.
  const cnsN = String(cns || '').replace(/\D/g, '').padStart(6, '0');
  if (/^\d{6}$/.test(cnsN) && cnsN !== '000000') {
    const porCns = todos.find((c) => String(c.cns || '').replace(/\D/g, '').padStart(6, '0') === cnsN);
    if (porCns) return { escolhido: porCns, candidatos: [porCns], motivo: `CNS ${cnsN} lido na matrícula` };
  }
  const cidades = [cidade, comarca].map(semAcento).filter(Boolean);
  // Cidade citada no NOME lido ("... de Feira de Santana") também vale: a comarca do cartório pode não ser a do lote.
  const nomeN = semAcento(nome);
  const naCidade = todos.filter((c) => cidades.includes(semAcento(c.cidade)) || (nomeN && semAcento(c.cidade) && nomeN.includes(semAcento(c.cidade))));
  if (!naCidade.length) return { escolhido: null, candidatos: [], semNaCidade: true, motivo: `a ONR não tem ${modalidade === 'inteiro_teor' ? 'certidão digital' : 'matrícula online'} de cartório de ${cidade || comarca || 'cidade desconhecida'}/${UF}` };
  if (naCidade.length === 1) return { escolhido: naCidade[0], candidatos: naCidade, motivo: 'único cartório da cidade na ONR' };
  const ord = ordinal(nome);
  if (ord) {
    const mesmos = naCidade.filter((c) => ordinal(c.nome) === ord);
    if (mesmos.length === 1) return { escolhido: mesmos[0], candidatos: naCidade, motivo: `${ord}º da cidade, pelo nome lido no documental` };
  }
  return { escolhido: null, candidatos: naCidade, motivo: nome ? `há ${naCidade.length} cartórios na cidade e o nome lido ("${nome}") não define qual` : `há ${naCidade.length} cartórios na cidade e o documental não leu o cartório` };
}

/**
 * Consulta a certidão de inteiro teor e, se o PDF chegou, guarda como Matrícula do imóvel. Nunca lança por causa do
 * acervo: devolve `aviso` com o motivo (o link da ONR continua valendo). Lança só se a ONR não respondeu.
 */
export async function verificarEArquivar(reg, { userId = null, role = null } = {}) {
  const r = await verificarCertidao(reg.id_pedido, { userId });
  const sols = lista(r.Solicitacoes, Object.keys(r.Solicitacoes || {})[0]);
  const s0 = sols[0] || {};
  const urls = sols.flatMap((x) => lista(x.Anexos, 'string')).map(String).filter((u) => /^https?:\/\//i.test(u));
  const tipoResp = String(s0.TipoReposta || s0.TipoResposta || '').trim(); // C certidão · D devolução · P problema
  const status = String(s0.Status || '').trim() || null;
  const motivo = s0.MotivoDevolucao || s0['MotivoDevolução'] || null;
  let anexoId = reg.anexo_id || null; let aviso = null;
  let imovelId = reg.imovel_id || null;
  if (urls.length && !anexoId) {
    if (!imovelId && reg.arrematado_id) {
      const [a] = (await sb('GET', `arrematados?id=eq.${reg.arrematado_id}&select=imovel_id`)) || [];
      if (UUID.test(String(a?.imovel_id || ''))) imovelId = a.imovel_id;
    }
    if (!imovelId) aviso = 'Certidão pronta, mas o arremate ainda não tem imóvel-âncora: abra pelo link e anexe na aba Documentos.';
    else {
      try {
        const pdf = await fetch(urls[0], { signal: AbortSignal.timeout(60000) });
        if (!pdf.ok) throw new Error(`download ${pdf.status}`);
        const buf = Buffer.from(await pdf.arrayBuffer());
        if (buf.subarray(0, 4).toString() !== '%PDF') throw new Error('o link não devolveu um PDF');
        const nome = `certidao_inteiro_teor_matricula_${String(reg.matricula).replace(/[^\w.-]+/g, '')}.pdf`;
        const path = `casos/${imovelId}/${Date.now()}_${nome}`;
        const up = await fetch(`${SB}/storage/v1/object/documentos/${path}`, { method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/pdf' }, body: buf });
        if (!up.ok) throw new Error(`storage ${up.status}`);
        await sb('PATCH', `imovel_anexos?imovel_id=eq.${imovelId}&tipo=eq.matricula`, { tipo: 'outro', descricao: 'Matrícula anterior (substituída pela certidão de inteiro teor da ONR)' }, 'return=minimal');
        const [novo] = (await sb('POST', 'imovel_anexos', {
          imovel_id: imovelId, tipo: 'matricula', nome, storage_path: path, arrematado: !!reg.arrematado_id,
          descricao: 'Certidão de inteiro teor pedida pela ONR', tamanho_kb: Math.round(buf.byteLength / 1024),
          criado_por: userId, role_criador: role, data_documento: new Date().toISOString().slice(0, 10),
        }, 'return=representation')) || [];
        anexoId = novo?.id || null;
        if (!anexoId) aviso = 'Certidão baixada, mas não entrou no acervo. Use o link.';
      } catch (e) {
        console.warn('[onr-auto] certidão para o acervo:', e?.message || e);
        aviso = `Certidão pronta, mas não consegui trazer o PDF (${e.message}). Abra pelo link e anexe na aba Documentos.`;
      }
    }
  }
  const atual = (await sb('PATCH', `onr_matriculas_leitura?id=eq.${reg.id}`, {
    status: tipoResp === 'D' ? 'Devolvido' : (status || null), anexos: urls.length ? urls : null, url: urls[0] || null,
    anexo_id: anexoId, retorno: { TipoResposta: tipoResp || null, MotivoDevolucao: motivo, Status: status }, atualizado_em: new Date().toISOString(),
  }, 'return=representation')) || [];
  if (!atual.length) throw new Error('consulta feita, mas o pedido não foi atualizado no sistema');
  return { status, tipoResp: tipoResp || null, motivo, urls, anexoId, aviso, imovelId, devolvido: tipoResp === 'D' };
}

/**
 * VISUALIZAÇÃO NOS DOCUMENTOS DO LOTE (22/12, dono: "o documento pode ser disponibilizado junto aos documentos do lote").
 * Pedida a visualização, ela entra em `imovel_anexos` do lote com o nome `matricula_onr_visualizacao_<nº>` — a tela
 * (Analise.jsx, caixa "Documentos do leiloeiro") reconhece o prefixo e mostra "Matrícula atualizada (ONR)" com a data.
 * Se o link da ONR devolver o PDF, guardamos a cópia no nosso Storage (não expira); se devolver o visualizador (página),
 * o anexo aponta para o link, que vale 24 h depois de aberto, e a descrição diz isso. Nunca lança: devolve
 * { anexoId, copia, aviso } e quem chama segue (a matrícula já foi pedida e paga, o anexo é conveniência).
 */
export async function arquivarVisualizacao(linha, { userId = null } = {}) {
  try {
    if (!linha?.id || !linha.url) return { anexoId: null, aviso: 'a ONR não devolveu o link da visualização' };
    let imovelId = linha.imovel_id;
    if (!imovelId && linha.arrematado_id) {
      const [a] = (await sb('GET', `arrematados?id=eq.${linha.arrematado_id}&select=imovel_id`)) || [];
      if (UUID.test(String(a?.imovel_id || ''))) imovelId = a.imovel_id;
    }
    if (!UUID.test(String(imovelId || ''))) return { anexoId: null, aviso: 'sem imóvel-âncora para guardar a matrícula' };
    const num = String(linha.matricula || '').replace(/[^\w.-]+/g, '');
    const hoje = new Date().toISOString().slice(0, 10);
    let copia = null;
    try {
      const r = await fetch(linha.url, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`download ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.subarray(0, 4).toString() === '%PDF') {
        const nome = `matricula_onr_visualizacao_${num}.pdf`;
        const path = `casos/${imovelId}/${Date.now()}_${nome}`;
        const up = await fetch(`${SB}/storage/v1/object/documentos/${path}`, { method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/pdf' }, body: buf });
        if (!up.ok) throw new Error(`storage ${up.status}`);
        copia = { nome, path, kb: Math.round(buf.byteLength / 1024) };
      }
    } catch (e) {
      // O visualizador da ONR costuma ser página, não PDF: aí o anexo fica com o link (é o esperado, não falha).
      console.warn('[onr-auto] visualização sem cópia em PDF (fica o link):', e?.message || e);
    }
    const [novo] = (await sb('POST', 'imovel_anexos', {
      imovel_id: imovelId, tipo: 'outro', arrematado: !!linha.arrematado_id, criado_por: userId, data_documento: hoje,
      ...(copia
        ? { nome: copia.nome, storage_path: copia.path, tamanho_kb: copia.kb, descricao: 'Matrícula atualizada (visualização pedida pela ONR)' }
        : { nome: `matricula_onr_visualizacao_${num}`, url: linha.url, descricao: 'Matrícula atualizada (visualização da ONR): o link vale 24 h depois de aberto' }),
    }, 'return=representation')) || [];
    if (!novo?.id) return { anexoId: null, aviso: 'a matrícula foi pedida, mas não entrou nos documentos do lote' };
    await sb('PATCH', `onr_matriculas_leitura?id=eq.${linha.id}`, { anexo_id: novo.id }, 'return=minimal');
    return { anexoId: novo.id, copia: !!copia, imovelId };
  } catch (e) {
    console.warn('[onr-auto] visualização para os documentos do lote:', e?.message || e);
    return { anexoId: null, aviso: String(e?.message || e).slice(0, 200) };
  }
}

/**
 * DOCUMENTOS DO REGISTRO NA PASTA DO IMÓVEL (22/12, dono: "sempre que qualquer pessoa gerar uma matrícula, um
 * registro, mantenha atualizado na pasta do imóvel"). Lê o retorno do acompanhamento do e-Protocolo
 * (GetPedidoAC_v4) e guarda em `imovel_anexos` todo PDF que vier nele — por link ou em base64 — menos boleto e nota
 * de exigência. ⚠️ O nome exato do campo que traz a matrícula registrada não está na spec que temos e nenhum registro
 * real passou ainda pelo WS: por isso a varredura é por FORMA (PDF), não por nome de campo, e cada campo encontrado
 * fica no log. Dedup por protocolo (`onr_protocolos.docs_arquivados`). Nunca lança: devolve { arquivados, avisos }.
 */
export async function arquivarDocsRegistro(protocolo, retorno, { userId = null } = {}) {
  const out = { arquivados: 0, avisos: [] };
  try {
    if (!protocolo?.id || !retorno || typeof retorno !== 'object') return out;
    let imovelId = protocolo.imovel_id;
    if (!UUID.test(String(imovelId || '')) && protocolo.arrematado_id) {
      const [a] = (await sb('GET', `arrematados?id=eq.${protocolo.arrematado_id}&select=imovel_id`)) || [];
      imovelId = a?.imovel_id;
    }
    if (!UUID.test(String(imovelId || ''))) { out.avisos.push('protocolo sem imóvel-âncora'); return out; }
    const achados = [];
    const andar = (v, caminho) => {
      if (v == null || achados.length >= 10) return;
      if (typeof v === 'string') {
        if (/exig|boleto/i.test(caminho)) return;
        const s = v.trim();
        if (/^https:\/\/\S+$/i.test(s) && /\.pdf(\?|$)|download|arquivo|certid|anexo/i.test(s + caminho)) achados.push({ caminho, url: s });
        else if (s.length > 800 && s.startsWith('JVBER')) achados.push({ caminho, b64: s });
        return;
      }
      if (Array.isArray(v)) v.forEach((x, i) => andar(x, `${caminho}[${i}]`));
      else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) andar(x, caminho ? `${caminho}.${k}` : k);
    };
    andar(retorno, '');
    if (!achados.length) return out;
    const [p] = (await sb('GET', `onr_protocolos?id=eq.${protocolo.id}&select=docs_arquivados,numero_protocolo,matricula`)) || [];
    const feitos = new Set((p?.docs_arquivados || []).map((x) => x.chave));
    const novos = [];
    for (const [i, a] of achados.entries()) {
      const chave = a.url ? a.url.split('?')[0].slice(0, 300) : `b64:${a.b64.length}:${a.b64.slice(-40)}`;
      if (feitos.has(chave)) continue;
      console.log(`[onr-registro] protocolo ${protocolo.id}: PDF no campo ${a.caminho}`);
      try {
        let buf;
        if (a.url) {
          const r = await fetch(a.url, { signal: AbortSignal.timeout(60000) });
          if (!r.ok) throw new Error(`download ${r.status}`);
          buf = Buffer.from(await r.arrayBuffer());
        } else buf = Buffer.from(a.b64, 'base64');
        if (buf.subarray(0, 4).toString() !== '%PDF') throw new Error('não é PDF');
        const num = String(p?.matricula || protocolo.matricula || '').replace(/[^\w.-]+/g, '') || 'sem_numero';
        const nome = `matricula_registro_onr_${num}_${String(p?.numero_protocolo || protocolo.id).replace(/[^\w.-]+/g, '').slice(0, 30)}_${i + 1}.pdf`;
        const path = `casos/${imovelId}/${Date.now()}_${nome}`;
        const up = await fetch(`${SB}/storage/v1/object/documentos/${path}`, { method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/pdf' }, body: buf });
        if (!up.ok) throw new Error(`storage ${up.status}`);
        const [novo] = (await sb('POST', 'imovel_anexos', {
          imovel_id: imovelId, tipo: 'outro', nome, storage_path: path, arrematado: !!protocolo.arrematado_id,
          descricao: `Documento do registro (ONR e-Protocolo${p?.numero_protocolo ? ` ${p.numero_protocolo}` : ''}, campo ${a.caminho})`.slice(0, 300),
          tamanho_kb: Math.round(buf.byteLength / 1024), criado_por: userId, data_documento: new Date().toISOString().slice(0, 10),
        }, 'return=representation')) || [];
        if (!novo?.id) throw new Error('não entrou na pasta');
        novos.push({ chave, anexo_id: novo.id, campo: a.caminho, em: new Date().toISOString() });
        out.arquivados++;
      } catch (e) {
        console.warn(`[onr-registro] PDF de ${a.caminho} não arquivado:`, e?.message || e);
        out.avisos.push(`${a.caminho}: ${e?.message || e}`);
      }
    }
    if (novos.length) await sb('PATCH', `onr_protocolos?id=eq.${protocolo.id}`, { docs_arquivados: [...(p?.docs_arquivados || []), ...novos] }, 'return=minimal');
  } catch (e) {
    console.warn('[onr-registro] arquivar documentos do registro:', e?.message || e);
    out.avisos.push(String(e?.message || e).slice(0, 200));
  }
  return out;
}
