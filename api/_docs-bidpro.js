/**
 * DOCUMENTOS DO BIDPRO COMO ANEXO DE E-MAIL (04/12, dono: "anexar o mandato e a matrícula a partir dos
 * documentos do BidPro, sem passar pelo Resend"). A tela da caixa lista e escolhe; só a REFERÊNCIA vai ao
 * servidor, que confere o acesso de novo na hora de enviar (a tela não é cerca) e assina o arquivo.
 *
 * Referências:
 *   cref:<caminho>        arquivo que a pessoa subiu para gerar contrato (contratos-ref/<ela>/…) — só os DELA
 *   email:<id>:<posição>  anexo já guardado de um e-mail da caixa — mesma cerca da RLS (pessoal só o dono)
 *   caso:<id>             documento organizado de um caso (caso_documentos) — só a equipe da comunicação
 *   imovel:<id>           documento de um lote (imovel_anexos) — idem
 *
 * Cada fonte que falhar vira AVISO na lista ("não consegui ler os documentos de caso"), nunca lista vazia
 * calada: "não achei" e "não consegui procurar" não podem parecer a mesma coisa.
 */
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const H = () => ({ apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' });
const UUID = /^[0-9a-f-]{36}$/i;
const PREFIXOS_DOC = ['email/', 'contratos-ref/', 'casos/', 'espelho/'];
const caminhoValido = (p) => /^[A-Za-z0-9._\-/ ()]+$/.test(p) && !p.includes('..') && PREFIXOS_DOC.some((x) => p.startsWith(x));

async function rest(caminho) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${caminho}`, { headers: H(), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${caminho.split('?')[0]} HTTP ${r.status}`);
  return r.json();
}
// Nome do arquivo para o e-mail: o que foi gravado, com a extensão do caminho se faltar.
function nomeComExtensao(nome, caminho) {
  const base = String(nome || '').trim() || String(caminho || '').split('/').pop() || 'documento';
  const ext = String(caminho || '').match(/\.([A-Za-z0-9]{2,5})$/)?.[1];
  return (ext && !new RegExp(`\\.${ext}$`, 'i').test(base) ? `${base}.${ext}` : base).slice(0, 150);
}
// contratos-ref/<user>/1796401529104-0-Matricula_6751.pdf → "Matricula 6751.pdf"
const nomeDoCref = (caminho) => String(caminho).split('/').pop().replace(/^\d{10,}-(\d+-)?/, '').replace(/_/g, ' ');
const termo = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[,()"'\\:*%]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const casa = (nome, t) => !t || termo(nome).toLowerCase().includes(t.toLowerCase());

export async function resolverDoc(ref, { user, soPessoal }) {
  const [tipo, ...resto] = String(ref || '').split(':');
  try {
    if (tipo === 'cref') {
      const caminho = resto.join(':');
      if (!caminho.startsWith(`contratos-ref/${user.id}/`) || !caminhoValido(caminho)) return { erro: 'documento não encontrado.', status: 404 };
      return { path: caminho, nome: nomeComExtensao(nomeDoCref(caminho), caminho) };
    }
    if (tipo === 'email') {
      const [id, idx] = resto;
      if (!UUID.test(id || '')) return { erro: 'referência inválida.', status: 400 };
      const [m] = await rest(`email_caixa?id=eq.${id}&select=anexos,dono`);
      if (!m || (m.dono ? m.dono !== user.id : soPessoal)) return { erro: 'documento não encontrado.', status: 404 };
      const a = (m.anexos || [])[Number(idx)];
      if (!a?.arquivo || !caminhoValido(String(a.arquivo))) return { erro: 'este anexo ainda não tem cópia guardada no BidPro.', status: 404 };
      return { path: String(a.arquivo), nome: nomeComExtensao(a.nome, a.arquivo) };
    }
    if (tipo === 'caso' || tipo === 'imovel') {
      const id = resto[0];
      if (soPessoal) return { erro: 'documento não encontrado.', status: 404 };
      if (!UUID.test(id || '')) return { erro: 'referência inválida.', status: 400 };
      const [d] = await rest(tipo === 'caso'
        ? `caso_documentos?id=eq.${id}&select=nome,titulo,storage_path`
        : `imovel_anexos?id=eq.${id}&select=nome,storage_path`);
      if (!d?.storage_path || !caminhoValido(String(d.storage_path))) return { erro: 'documento não encontrado.', status: 404 };
      return { path: String(d.storage_path), nome: nomeComExtensao(d.nome || d.titulo, d.storage_path) };
    }
  } catch (e) {
    console.error('[docs-bidpro] resolver:', String(e?.message || e));
    return { erro: 'não consegui ler o documento agora.', status: 502 };
  }
  return { erro: 'referência inválida.', status: 400 };
}

export async function listarDocumentos({ user, soPessoal, busca }) {
  const t = termo(busca);
  const itens = [], avisos = [];
  const fontes = [
    ['seus arquivos de contrato', async () => {
      const r = await fetch(`${SUPABASE_URL}/storage/v1/object/list/documentos`, {
        method: 'POST', headers: H(), signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ prefix: `contratos-ref/${user.id}/`, limit: 200, sortBy: { column: 'created_at', order: 'desc' } }),
      });
      if (!r.ok) throw new Error(`storage HTTP ${r.status}`);
      for (const o of await r.json()) {
        if (!o?.name || !o.id) continue; // pasta
        const caminho = `contratos-ref/${user.id}/${o.name}`;
        const nome = nomeDoCref(caminho);
        if (casa(nome, t)) itens.push({ ref: `cref:${caminho}`, nome, origem: 'Arquivos de contrato', tamanho: o.metadata?.size || null, data: o.created_at || null });
      }
    }],
    ['anexos dos e-mails', async () => {
      const cerca = soPessoal ? `dono=eq.${user.id}` : `or=(dono.eq.${user.id},dono.is.null)`;
      const linhas = await rest(`email_caixa?anexos=not.is.null&${cerca}&select=id,assunto,anexos,criado_em&order=criado_em.desc&limit=400`);
      const vistos = new Set();
      for (const m of linhas) {
        (m.anexos || []).forEach((a, i) => {
          if (!a?.arquivo || a.inline || a.enviado === false || vistos.has(a.arquivo) || !casa(a.nome, t)) return;
          if (/^image\d+\.(png|jpe?g|gif)$/i.test(a.nome || '')) return; // assinatura/logo do Outlook
          vistos.add(a.arquivo);
          itens.push({ ref: `email:${m.id}:${i}`, nome: a.nome || 'anexo', origem: 'Anexos de e-mail', contexto: m.assunto || null, tamanho: a.tamanho || null, data: m.criado_em });
        });
      }
    }],
    ...(soPessoal ? [] : [
      ['documentos de caso', async () => {
        const filtro = t ? `&or=(nome.ilike.*${encodeURIComponent(t)}*,titulo.ilike.*${encodeURIComponent(t)}*)` : '';
        const linhas = await rest(`caso_documentos?storage_path=not.is.null${filtro}&select=id,nome,titulo,criado_em&order=criado_em.desc&limit=40`);
        for (const d of linhas) itens.push({ ref: `caso:${d.id}`, nome: d.nome || d.titulo || 'documento', origem: 'Documentos de caso', contexto: d.titulo && d.titulo !== d.nome ? d.titulo : null, data: d.criado_em });
      }],
      // Lote: só com busca — são dezenas de milhares (edital e matrícula de todo o acervo).
      ...(t.length >= 3 ? [['documentos de imóvel', async () => {
        const linhas = await rest(`imovel_anexos?storage_path=not.is.null&nome=ilike.*${encodeURIComponent(t)}*&select=id,nome,tipo,criado_em&order=criado_em.desc&limit=20`);
        for (const d of linhas) itens.push({ ref: `imovel:${d.id}`, nome: d.nome || d.tipo || 'documento', origem: 'Documentos de imóvel', contexto: d.tipo || null, data: d.criado_em });
      }]] : []),
    ]),
  ];
  await Promise.all(fontes.map(async ([rotulo, fn]) => {
    try { await fn(); } catch (e) { console.error('[docs-bidpro] listar', rotulo, String(e?.message || e)); avisos.push(`não consegui ler ${rotulo} agora`); }
  }));
  return { itens: itens.slice(0, 200), avisos };
}
