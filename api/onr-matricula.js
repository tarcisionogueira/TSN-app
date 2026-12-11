/**
 * /api/onr-matricula — MATRÍCULA DE LEITURA pela ONR (10/12, pedido do dono) e idade da matrícula
 * que temos. Uso da EQUIPE; pedir matrícula nova (que gasta créditos do convênio) é só do ADMIN,
 * porque o dono quer validar pessoalmente antes de abrir.
 *
  * GET  ?imovel_id=<uuid> e/ou ?arrematado_id=<uuid> (arremate lançado à mão) → { prazo_dias, imovel{numero_matricula,cidade,uf}, matricula_anexo{…, data_documento, idade_dias},
 *                            desatualizada, historico[], pode_pedir, ambiente }
 * POST { acao: 'cartorios', uf, cidade }            → cartórios com matrícula online (CartoriosListar TipoServico=2), filtrados
 * POST { acao: 'pedir', imovel_id?, arrematado_id?, id_cartorio, cartorio_nome?, cidade?, uf?, matricula }
 *                                                   → VisualizarMatricula_v2 (COBRA) e grava em onr_matriculas_leitura
 * POST { acao: 'reabrir', id }                      → VisualizarMatriculaPedido: link novo do mesmo pedido, sem cobrar
 * POST { acao: 'verificar', id }                    → certidão de inteiro teor: status e, se o cartório respondeu, o PDF
 *                                                     entra no acervo do imóvel como a Matrícula (data = hoje)
 *
 * `modalidade` (11/12, pedido do dono — custos diferentes): 'visualizacao' (padrão; VisualizarMatricula_v2, link na
 * hora, 24 h) ou 'inteiro_teor' (RegistrarSolicitacaoMatricula_v5: certidão emitida pelo cartório no prazo dele,
 * cobrada pelos emolumentos; os cartórios vêm do TipoServico 1 = certidão). Vale em 'cartorios' e em 'pedir'.
 * POST { acao: 'data_documento', anexo_id, data }   → grava a data de EMISSÃO de um anexo (imovel_anexos.data_documento)
 *
 * A ONR devolve um LINK de visualização (URLVisualizacao, vale 24 h após a 1ª abertura), não o PDF.
 * Para a matrícula entrar nos documentos do imóvel, a equipe salva o PDF pelo visualizador e anexa
 * como "Matrícula" com a data de emissão — é essa data que alimenta o aviso de prazo.
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import { getUser } from './_auth.js';
import { preco as precoCartorio } from './_cartorio-servicos.js';
import { configOnr, faltaOnr, listarCartoriosUf, visualizarMatricula, reabrirMatricula, solicitarCertidaoMatricula, verificarCertidao, lista, FINALIDADES_CERTIDAO, URL_HOMOLOGACAO, TIPO_SERVICO } from './_onr-ws.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const EQUIPE = ['admin', 'analista', 'advogado', 'consultor'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const idadeDias = (data) => (data ? Math.floor((Date.now() - new Date(`${data}T12:00:00`).getTime()) / 86400e3) : null);

async function prazoDias() {
  const [c] = (await sb('GET', 'app_config?key=eq.matricula_prazo_dias&select=value')) || [];
  const n = Number(c?.value);
  return Number.isFinite(n) && n > 0 ? n : 90;
}

export default async function handler(req, res) {
  if (!SB || !SVC) return res.status(500).json({ error: 'Supabase não configurado' });
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autenticado' });
  try {
    const [perfil] = (await sb('GET', `perfis?id=eq.${user.id}&select=role`)) || [];
    if (!EQUIPE.includes(perfil?.role)) return res.status(403).json({ error: 'Apenas equipe' });
    const ehAdmin = perfil.role === 'admin';
    const cfg = configOnr();

    if (req.method === 'GET') {
      // 10/12: arremate lançado à mão (`arrematados.imovel_id` nulo) também pede matrícula — os dados
      // vêm do próprio arremate (jsonb `imovel`: matricula, cartorio). Sem isso o bloco sumia justamente
      // nos arremates do dono, que nunca passaram pelo acervo.
      const arrematadoId = UUID.test(String(req.query?.arrematado_id || '')) ? String(req.query.arrematado_id) : null;
      let imovelId = UUID.test(String(req.query?.imovel_id || '')) ? String(req.query.imovel_id) : null;
      if (!imovelId && !arrematadoId) return res.status(400).json({ error: 'imovel_id ou arrematado_id obrigatório' });
      let arr = null;
      if (arrematadoId) {
        [arr] = (await sb('GET', `arrematados?id=eq.${arrematadoId}&select=imovel_id,cidade,estado,imovel`)) || [];
        if (!arr) return res.status(404).json({ error: 'Arremate não encontrado' });
        if (!imovelId && UUID.test(String(arr.imovel_id || ''))) imovelId = arr.imovel_id;
      }
      const filtroHist = [imovelId && `imovel_id.eq.${imovelId}`, arrematadoId && `arrematado_id.eq.${arrematadoId}`].filter(Boolean).join(',');
      const [prazo, [imovel], [anexo], historico] = await Promise.all([
        prazoDias(),
        imovelId ? sb('GET', `imoveis_leilao?id=eq.${imovelId}&select=numero_matricula,cidade,estado`).then((r) => r || []) : [],
        imovelId ? sb('GET', `imovel_anexos?imovel_id=eq.${imovelId}&tipo=eq.matricula&select=id,nome,data_documento,criado_em&order=criado_em.desc&limit=1`).then((r) => r || []) : [],
        sb('GET', `onr_matriculas_leitura?or=(${filtroHist})&select=id,modalidade,status,prazo_entrega,anexos,anexo_id,id_cartorio,cartorio_nome,cidade,uf,matricula,protocolo,valor_total,url,validade_ate,ambiente,criado_em&order=criado_em.desc&limit=10`),
      ]);
      const idade = anexo ? idadeDias(anexo.data_documento) : null;
      const ji = arr?.imovel && typeof arr.imovel === 'object' ? arr.imovel : {};
      return res.status(200).json({
        finalidades: FINALIDADES_CERTIDAO,
        prazo_dias: prazo,
        imovel: {
          numero_matricula: imovel?.numero_matricula || ji.matricula || ji.numero_matricula || null,
          cidade: imovel?.cidade || arr?.cidade || ji.cidade || null,
          uf: imovel?.estado || arr?.estado || ji.estado || ji.uf || null,
          cartorio: ji.cartorio || null,
        },
        matricula_anexo: anexo ? { ...anexo, idade_dias: idade } : null,
        // Sem data de emissão NÃO é "em dia": é "não sei". A tela pede a data em vez de presumir.
        desatualizada: !anexo ? null : idade == null ? null : idade > prazo,
        historico: historico || [],
        pode_pedir: ehAdmin && faltaOnr(cfg).length === 0,
        ambiente: cfg.base === URL_HOMOLOGACAO ? 'homologacao' : 'producao',
      });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
    const b = req.body || {};

    if (b.acao === 'data_documento') {
      const anexoId = String(b.anexo_id || '');
      const data = b.data ? String(b.data) : null;
      if (!UUID.test(anexoId)) return res.status(400).json({ error: 'anexo_id inválido' });
      if (data && (!/^\d{4}-\d{2}-\d{2}$/.test(data) || new Date(`${data}T12:00:00`) > new Date())) return res.status(400).json({ error: 'Data inválida (AAAA-MM-DD, não futura)' });
      const upd = await sb('PATCH', `imovel_anexos?id=eq.${anexoId}`, { data_documento: data }, 'return=representation');
      if (!Array.isArray(upd) || !upd.length) return res.status(404).json({ error: 'Documento não encontrado' });
      return res.status(200).json({ ok: true, data_documento: upd[0].data_documento });
    }

    if (b.acao === 'cartorios') {
      const uf = semAcento(b.uf).toUpperCase();
      const cidade = semAcento(b.cidade);
      if (!uf) return res.status(400).json({ error: 'Informe a UF' });
      try {
        // 11/12: pela UF (EstadosListar → IDEstado), não a lista nacional. E o tipo de serviço segue a modalidade:
        // a certidão de inteiro teor tem a própria lista de cartórios (TipoServico 1).
        const tipoServico = b.modalidade === 'inteiro_teor' ? TIPO_SERVICO.certidao : TIPO_SERVICO.matricula_online;
        const todos = await listarCartoriosUf({ tipoServico, uf }, { userId: user.id });
        const daUf = todos.filter((c) => semAcento(c.UF).toUpperCase() === uf);
        const daCidade = cidade ? daUf.filter((c) => semAcento(c.Cidade) === cidade) : [];
        // Cidade sem cartório próprio na lista (comarca é outra) → devolve a UF inteira para a equipe escolher.
        const lista = (daCidade.length ? daCidade : daUf).map((c) => ({ id: Number(c.ID), cns: c.CNS || null, nome: c.Razao || c.Nome || '', cidade: c.Cidade || '', uf: c.UF || '' }));
        return res.status(200).json({ ok: true, da_cidade: daCidade.length > 0, total_uf: daUf.length, cartorios: lista });
      } catch (e) {
        console.warn('[onr-matricula] cartorios:', e?.message || e);
        return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null });
      }
    }

    if (b.acao === 'pedir') {
      if (!ehAdmin) return res.status(403).json({ error: 'Pedir matrícula na ONR gasta créditos do convênio: só o admin, por enquanto' });
      const idCartorio = Number(b.id_cartorio);
      const matricula = String(b.matricula || '').trim();
      const imovelId = UUID.test(String(b.imovel_id || '')) ? b.imovel_id : null;
      const arrematadoId = UUID.test(String(b.arrematado_id || '')) ? b.arrematado_id : null;
      if (!idCartorio) return res.status(400).json({ error: 'Escolha o cartório' });
      if (!/^[\w.\-/ ]{1,30}$/.test(matricula)) return res.status(400).json({ error: 'Número da matrícula inválido' });
      // COBRANÇA (11/12, dono): matrícula para arremate de CLIENTE passa pela cobrança (api/cartorio-servico.js) — o
      // pedido sai sozinho quando ele paga. Pedir direto aqui gastaria o convênio sem cobrar.
      if (arrematadoId) {
        const pr = await precoCartorio(b.modalidade === 'inteiro_teor' ? 'inteiro_teor' : 'visualizacao', arrematadoId);
        if (!pr.isento) return res.status(409).json({ error: 'Este arremate é de cliente: use "Cobrar do cliente". O pedido à ONR sai sozinho quando ele pagar.' });
      }
      const requerente = { nome: 'NOGUEIRA EMPREENDIMENTOS LTDA', email: cfg.email, cpf: cfg.cpf };
      const num = (v) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
      if (b.modalidade === 'inteiro_teor') {
        const finalidade = Number(b.finalidade) || 2;
        if (!FINALIDADES_CERTIDAO[finalidade]) return res.status(400).json({ error: 'Finalidade inválida' });
        try {
          const r = await solicitarCertidaoMatricula({ idCartorio, matricula, requerente, finalidade }, { userId: user.id });
          const [linha] = (await sb('POST', 'onr_matriculas_leitura', {
            modalidade: 'inteiro_teor', imovel_id: imovelId, arrematado_id: arrematadoId, id_cartorio: idCartorio,
            cartorio_nome: b.cartorio_nome || null, cidade: b.cidade || null, uf: b.uf || null, matricula,
            id_pedido: Number(r.IDPedidoArisp) || null, protocolo: r.Protocolo || null, valor_total: num(r.ValorTotal),
            status: r.Status || null, prazo_entrega: r.PrazoEntrega ? new Date(r.PrazoEntrega).toISOString() : null, finalidade,
            retorno: { CustoEmolumentos: r.CustoEmolumentos, CustoEstado: r.CustoEstado, CustoAdministracao: r.CustoAdministracao, CustoISS: r.CustoISS, NumeroRegistral: r.NumeroRegistral, Saldo: r.Saldo },
            ambiente: cfg.base, pedido_por: user.id,
          }, 'return=representation')) || [];
          return res.status(200).json({ ok: true, registro: linha || null, protocolo: r.Protocolo || null, valor_total: num(r.ValorTotal), prazo_entrega: r.PrazoEntrega || null, status: r.Status || null });
        } catch (e) {
          console.warn('[onr-matricula] pedir inteiro teor:', e?.message || e);
          return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null });
        }
      }
      try {
        const r = await visualizarMatricula({
          idCartorio, matricula,
          requerente,
        }, { userId: user.id });
        const [linha] = (await sb('POST', 'onr_matriculas_leitura', {
          imovel_id: imovelId, arrematado_id: arrematadoId, id_cartorio: idCartorio,
          cartorio_nome: b.cartorio_nome || null, cidade: b.cidade || null, uf: b.uf || null, matricula,
          id_pedido: Number(r.IDPedidoArisp) || null, protocolo: r.Protocolo || null,
          valor_total: num(r.ValorTotal), url: r.URLVisualizacao || null,
          // A ONR conta as 24 h a partir da 1ª visualização; a partir de agora é o limite seguro.
          validade_ate: new Date(Date.now() + 24 * 3600e3).toISOString(),
          ambiente: cfg.base, pedido_por: user.id,
        }, 'return=representation')) || [];
        if (!r.URLVisualizacao) console.warn('[onr-matricula] pedir: ONR aceitou mas não devolveu URLVisualizacao', r.IDPedidoArisp);
        return res.status(200).json({ ok: true, registro: linha || null, url: r.URLVisualizacao || null, valor_total: num(r.ValorTotal) });
      } catch (e) {
        console.warn('[onr-matricula] pedir:', e?.message || e);
        return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null });
      }
    }

    if (b.acao === 'reabrir') {
      const id = Number(b.id);
      if (!id) return res.status(400).json({ error: 'id obrigatório' });
      const [reg] = (await sb('GET', `onr_matriculas_leitura?id=eq.${id}&select=id,id_pedido`)) || [];
      if (!reg?.id_pedido) return res.status(404).json({ error: 'Pedido não encontrado' });
      try {
        const r = await reabrirMatricula(reg.id_pedido, { userId: user.id });
        const url = r.URLVisualizacao || null;
        const validade = r.DataFinal ? new Date(r.DataFinal).toISOString() : null;
        await sb('PATCH', `onr_matriculas_leitura?id=eq.${id}`, { url, validade_ate: validade, atualizado_em: new Date().toISOString() }, 'return=minimal');
        return res.status(200).json({ ok: true, url, validade_ate: validade, visualizado: String(r.Visualizado).toLowerCase() === 'true' });
      } catch (e) {
        console.warn('[onr-matricula] reabrir:', e?.message || e);
        return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null });
      }
    }

    if (b.acao === 'verificar') {
      const id = Number(b.id);
      if (!id) return res.status(400).json({ error: 'id obrigatório' });
      const [reg] = (await sb('GET', `onr_matriculas_leitura?id=eq.${id}&select=id,modalidade,id_pedido,imovel_id,arrematado_id,matricula,anexo_id`)) || [];
      if (!reg?.id_pedido || reg.modalidade !== 'inteiro_teor') return res.status(404).json({ error: 'Pedido de certidão não encontrado' });
      let r;
      try { r = await verificarCertidao(reg.id_pedido, { userId: user.id }); } catch (e) {
        console.warn('[onr-matricula] verificar:', e?.message || e);
        return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null });
      }
      const sols = lista(r.Solicitacoes, Object.keys(r.Solicitacoes || {})[0]);
      const s0 = sols[0] || {};
      const urls = sols.flatMap((x) => lista(x.Anexos, 'string')).map(String).filter((u) => /^https?:\/\//i.test(u));
      const tipoResp = String(s0.TipoReposta || s0.TipoResposta || '').trim(); // C certidão · D devolução · P problema
      const status = String(s0.Status || '').trim() || null;
      const motivo = s0.MotivoDevolucao || s0['MotivoDevolução'] || null;
      let anexoId = reg.anexo_id || null; let avisoAcervo = null;
      // Certidão chegou: vira a Matrícula do imóvel (a anterior passa a "outro", com a data dela preservada).
      if (urls.length && !anexoId) {
        let imovelId = reg.imovel_id;
        if (!imovelId && reg.arrematado_id) {
          const [a] = (await sb('GET', `arrematados?id=eq.${reg.arrematado_id}&select=imovel_id`)) || [];
          if (UUID.test(String(a?.imovel_id || ''))) imovelId = a.imovel_id;
        }
        if (!imovelId) avisoAcervo = 'Certidão pronta, mas o arremate ainda não tem imóvel-âncora: abra pelo link e anexe na aba Documentos.';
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
              criado_por: user.id, role_criador: perfil.role, data_documento: new Date().toISOString().slice(0, 10),
            }, 'return=representation')) || [];
            anexoId = novo?.id || null;
            if (!anexoId) avisoAcervo = 'Certidão baixada, mas não entrou no acervo. Use o link.';
          } catch (e) {
            console.warn('[onr-matricula] certidão para o acervo:', e?.message || e);
            avisoAcervo = `Certidão pronta, mas não consegui trazer o PDF (${e.message}). Abra pelo link e anexe na aba Documentos.`;
          }
        }
      }
      const atual = (await sb('PATCH', `onr_matriculas_leitura?id=eq.${id}`, {
        status: tipoResp === 'D' ? 'Devolvido' : (status || null), anexos: urls.length ? urls : null, url: urls[0] || null,
        anexo_id: anexoId, retorno: { TipoResposta: tipoResp || null, MotivoDevolucao: motivo, Status: status }, atualizado_em: new Date().toISOString(),
      }, 'return=representation')) || [];
      if (!atual.length) return res.status(200).json({ ok: false, erro: 'Consulta feita, mas o pedido não foi atualizado no sistema' });
      return res.status(200).json({ ok: true, status, tipo_resposta: tipoResp || null, motivo_devolucao: motivo, anexos: urls, anexo_id: anexoId, aviso: avisoAcervo });
    }

    return res.status(400).json({ error: 'acao desconhecida' });
  } catch (e) {
    console.error('[onr-matricula]', e?.message || e);
    return res.status(500).json({ error: String(e?.message || e).slice(0, 300) });
  }
}
