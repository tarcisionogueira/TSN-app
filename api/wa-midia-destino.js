/**
 * /api/wa-midia-destino — a EQUIPE dá destino a um arquivo recebido pelo WhatsApp (14/12, dono).
 * ════════════════════════════════════════════════════════════════════════════════════
 * Pelo WhatsApp, cada número só guarda e pede arquivos da PRÓPRIA conta (api/_wa-parcelas.js): é a regra, inclusive
 * para o dono, porque ali a identidade é só o telefone. Mas há caso legítimo de arquivo de um cliente chegando por
 * outro número (o boleto do Marcos que o dono recebeu e repassou). Essa decisão é da equipe, COM LOGIN, aqui:
 *
 *   GET                      → arquivos (foto/PDF) recebidos nos últimos 30 dias e onde cada um foi parar
 *   GET  ?cliente=<nome>     → contas que casam com o nome + os arremates de cada uma (para escolher o destino)
 *   POST { id, user_id, destino: 'pessoal'|'imovel', tipo, arrematado_id? }
 *        → baixa o original (Meta/Evolution), guarda no bucket privado e cria a linha em `usuario_docs` (pessoal, mesmo
 *          formato de api/doc-pessoal.js) ou em `imovel_anexos` (arremate da conta escolhida, criado_por = o dono do
 *          arremate, como os anexos que o cliente vê). Fica registrado em wa_mensagens.midia_destino quem destinou.
 *
 * Só equipe (mesmos papéis de /api/doc-pessoal). O arremate precisa pertencer à conta escolhida: o servidor confere,
 * não confia no que a tela mandou.
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { getUser } from './_auth.js';
import { baixarMidia } from './_wa-audio.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const ROLES_STAFF = ['admin', 'consultor', 'analista'];
// ESCOPO (14/12, fatia 3 da arena): antes qualquer papel de equipe — inclusive consultor e advogado — via os arquivos
// de TODAS as conversas, buscava qualquer conta por nome com os arremates dela e guardava documento no arremate de
// qualquer cliente. Agora:
//  - admin e analista: tudo (guardar documento de arremate é trabalho de quem atende cliente);
//  - consultor: só a LISTA, e só das conversas cujo chamado ele enxerga (mesma regra da RLS de `chamados`);
//    não busca conta nem guarda documento;
//  - advogado: fora (responde por e-mail; não acessa o painel de clientes).
const ROLES_GUARDAM = ['admin', 'analista'];
const SEG_CONSULTOR = ['curioso', 'explorador', 'outro'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const TIPOS_PESSOAL = ['pessoal_rg_cnh', 'pessoal_cpf', 'pessoal_comprovante_residencia', 'pessoal_certidao', 'pessoal_procuracao', 'pessoal_renda', 'pessoal_outro'];
export const TIPOS_IMOVEL = ['comprovante_pagamento', 'comprovante_parcela', 'boleto_aquisicao', 'guia_parcela', 'itbi', 'matricula', 'escritura', 'carta_arrematacao', 'auto_arrematacao', 'outro'];
const MAX_BYTES = 15 * 1024 * 1024;
const H = (extra = {}) => ({ apikey: SVC, Authorization: `Bearer ${SVC}`, ...extra });

async function ler(path) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: H(), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
  return r.json();
}
async function gravar(method, path, body) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method, headers: H({ 'Content-Type': 'application/json', Prefer: 'return=representation' }), body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`${method} ${path.split('?')[0]} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
  return r.json();
}
const nomeSeguro = (s, ext) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(-80) || `documento.${ext}`;

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') { res.status(405).json({ error: 'Método não permitido' }); return; }
  if (!SB || !SVC) { res.status(500).json({ error: 'Supabase não configurado' }); return; }
  const user = await getUser(req);
  if (!user) { res.status(401).json({ error: 'Não autenticado' }); return; }
  try {
    const [eu] = await ler(`perfis?id=eq.${user.id}&select=role,nome`);
    if (!eu || !ROLES_STAFF.includes(eu.role)) { res.status(403).json({ error: 'Apenas equipe' }); return; }

    const guarda = ROLES_GUARDAM.includes(eu.role);
    if (req.method === 'GET') {
      const busca = String(req.query?.cliente || '').trim();
      if (busca && !guarda) { res.status(403).json({ error: 'Buscar conta de cliente e guardar documento é com o analista ou o admin.' }); return; }
      if (busca) {
        if (busca.length < 3) { res.status(400).json({ error: 'Digite ao menos 3 letras do nome' }); return; }
        const termo = encodeURIComponent(`*${busca.replace(/[*,()]/g, ' ')}*`);
        const contas = await ler(`perfis?nome=ilike.${termo}&select=id,nome,role&order=nome.asc&limit=10`);
        const ids = contas.map((c) => c.id).filter((x) => UUID.test(x));
        const arrs = ids.length ? await ler(`arrematados?user_id=in.(${ids.join(',')})&imovel_id=not.is.null&select=id,user_id,titulo,cidade,estado,imovel_id&order=created_at.desc`) : [];
        res.status(200).json({
          contas: contas.map((c) => ({ ...c, arremates: arrs.filter((a) => a.user_id === c.id && UUID.test(String(a.imovel_id))) })),
        });
        return;
      }
      const desde = new Date(Date.now() - 30 * 86400e3).toISOString();
      let lista = await ler(`wa_mensagens?direcao=eq.recebida&tipo=in.(image,document)&midia=not.is.null&criado_em=gt.${encodeURIComponent(desde)}`
        + '&select=id,telefone,tipo,texto,midia,midia_destino,midia_arquivado_em,criado_em&order=criado_em.desc&limit=100');
      const tels = [...new Set(lista.map((m) => m.telefone))];
      const convs = tels.length ? await ler(`wa_conversas?telefone=in.(${tels.map(encodeURIComponent).join(',')})&select=telefone,nome,chamado_id`) : [];
      if (!guarda) {
        // Consultor: só conversas cujo chamado está no escopo dele (segmento do Comercial, designado a ele ou lead dele).
        const chIds = [...new Set(convs.map((c) => c.chamado_id).filter((x) => UUID.test(String(x || ''))))];
        const chs = chIds.length ? await ler(`chamados?id=in.(${chIds.join(',')})&select=id,segmento,user_id,atendente_id,lead_id`) : [];
        const leadIds = [...new Set(chs.map((c) => c.lead_id).filter((x) => UUID.test(String(x || ''))))];
        const meusLeads = leadIds.length ? await ler(`sdr_leads?id=in.(${leadIds.join(',')})&consultor_id=eq.${user.id}&select=id`) : [];
        const okCh = new Set(chs.filter((c) => SEG_CONSULTOR.includes(c.segmento || (c.user_id ? 'outro' : 'curioso'))
          || c.atendente_id === user.id || meusLeads.some((l) => l.id === c.lead_id)).map((c) => c.id));
        const okTel = new Set(convs.filter((c) => okCh.has(c.chamado_id)).map((c) => c.telefone));
        lista = lista.filter((m) => okTel.has(m.telefone));
      }
      res.status(200).json({
        pode_guardar: guarda,
        arquivos: lista.map((m) => ({
          id: m.id, telefone: m.telefone, nome: convs.find((c) => c.telefone === m.telefone)?.nome || null, tipo: m.tipo,
          legenda: m.texto, arquivo: m.midia?.nome || null, destino: m.midia_destino, em: m.criado_em,
        })),
      });
      return;
    }

    // POST: dar destino
    if (!guarda) { res.status(403).json({ error: 'Guardar documento no arremate do cliente é com o analista ou o admin.' }); return; }
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const id = String(b.id || '');
    if (!/^\d{1,18}$/.test(id)) { res.status(400).json({ error: 'id inválido' }); return; }
    if (!UUID.test(String(b.user_id || ''))) { res.status(400).json({ error: 'conta inválida' }); return; }
    const pessoal = b.destino === 'pessoal';
    if (!pessoal && b.destino !== 'imovel') { res.status(400).json({ error: 'destino deve ser pessoal ou imovel' }); return; }
    if (!(pessoal ? TIPOS_PESSOAL : TIPOS_IMOVEL).includes(b.tipo)) { res.status(400).json({ error: 'tipo de documento inválido' }); return; }

    const [m] = await ler(`wa_mensagens?id=eq.${id}&direcao=eq.recebida&tipo=in.(image,document)&select=id,wamid,telefone,midia,criado_em`);
    if (!m?.midia?.id && !m?.midia?.arquivo) { res.status(404).json({ error: 'Arquivo não encontrado' }); return; }
    const [conta] = await ler(`perfis?id=eq.${b.user_id}&select=id,nome`);
    if (!conta) { res.status(404).json({ error: 'Conta não encontrada' }); return; }
    let arr = null;
    if (!pessoal) {
      if (!UUID.test(String(b.arrematado_id || ''))) { res.status(400).json({ error: 'escolha o arremate' }); return; }
      [arr] = await ler(`arrematados?id=eq.${b.arrematado_id}&user_id=eq.${b.user_id}&select=id,imovel_id,titulo`);
      if (!arr || !UUID.test(String(arr.imovel_id || ''))) { res.status(400).json({ error: 'Esse arremate não é desta conta (ou não tem imóvel ligado)' }); return; }
    }

    const { bytes, mime: mimeB } = await baixarMidia(m.midia);
    if (!bytes?.length) { res.status(502).json({ error: 'O arquivo veio vazio da Meta' }); return; }
    if (bytes.length > MAX_BYTES) { res.status(413).json({ error: 'Arquivo maior que 15 MB' }); return; }
    const mime = m.midia.mime || mimeB || 'application/octet-stream';
    const ext = /pdf/.test(mime) ? 'pdf' : /png/.test(mime) ? 'png' : /jpe?g/.test(mime) ? 'jpg' : /webp/.test(mime) ? 'webp' : 'bin';
    const base = nomeSeguro(m.midia.nome, ext);
    const path = pessoal ? `pessoais/${conta.id}/${Date.now()}_${base}` : `whatsapp/${arr.imovel_id}/${String(m.wamid).replace(/[^\w-]+/g, '_').slice(-60)}.${ext}`;
    const up = await fetch(`${SB}/storage/v1/object/documentos/${path}`, {
      method: 'POST', headers: H({ 'Content-Type': mime, 'x-upsert': 'true' }), body: bytes, signal: AbortSignal.timeout(20000),
    });
    if (!up.ok) throw new Error(`storage HTTP ${up.status} ${(await up.text().catch(() => '')).slice(0, 120)}`);

    const quem = `${eu.nome || 'equipe'} (${eu.role})`;
    const descricao = `Recebido pelo WhatsApp de +${m.telefone}; destinado por ${quem}`;
    const nome = String(m.midia.nome || base).slice(0, 200);
    const [linha] = pessoal
      ? await gravar('POST', 'usuario_docs', { user_id: conta.id, tipo: b.tipo, nome, url: path, tamanho_kb: Math.ceil(bytes.length / 1024), descricao })
      : await gravar('POST', 'imovel_anexos', {
        imovel_id: arr.imovel_id, tipo: b.tipo, storage_path: path, arrematado: true, nome, role_criador: eu.role,
        criado_por: conta.id, tamanho_kb: Math.ceil(bytes.length / 1024), descricao,
      });
    if (!linha?.id) throw new Error('o banco não devolveu a linha criada');
    const destino = `${pessoal ? 'usuario_docs' : 'imovel_anexos'}:${linha.id} → ${conta.nome || conta.id}${arr ? ` · ${arr.titulo || 'arremate'}` : ' · documentos pessoais'} (por ${eu.nome || 'equipe'})`;
    const marc = await gravar('PATCH', `wa_mensagens?id=eq.${id}`, { midia_destino: destino.slice(0, 200), midia_arquivado_em: new Date().toISOString(), midia_proposta: null /* fecha a pergunta pendente ao cliente (14/12) */ });
    if (!marc?.length) console.warn(`[wa-midia-destino] ${id}: arquivo guardado (${destino}), mas a mensagem não foi marcada`);
    res.status(200).json({ ok: true, destino });
  } catch (e) {
    console.error('[wa-midia-destino]', e?.message || e);
    res.status(500).json({ error: e?.message || 'falha' });
  }
}
