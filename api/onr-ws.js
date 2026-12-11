/**
 * /api/onr-ws — painel do Web Service OFICIAL da ONR (admin). Ver api/_onr-ws.js.
 * GET  → { configurado, falta, ambiente, servico_no_ar, tokens_livres, ultimas_chamadas }
 * POST { acao: 'teste' }   → login + CartoriosListar: prova ponta a ponta e descobre a CAIXA do hash
 *                            (a spec não diz se o SHA-1 vai maiúsculo ou minúsculo).
 * POST { acao: 'saldo' }   → saldo de créditos pré-pagos (Creditos.ObterSaldo).
 * Nada aqui gasta emolumento: login, listagem de cartórios e saldo são gratuitos.
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import { getUser } from './_auth.js';
import { configOnr, faltaOnr, loginOnr, listarCartorios, saldoCreditos, URL_HOMOLOGACAO, TIPO_SERVICO, VIA_RUA, enviarTituloDigital, pedidoEprotocolo } from './_onr-ws.js';

/** PDF mínimo de 1 página, gerado aqui, que se identifica como teste (o anexo do e-Protocolo de homologação). */
function pdfTeste() {
  const texto = `TESTE DE HOMOLOGACAO - BIDPRO BRASIL - ${new Date().toISOString().slice(0, 10)} - NAO REGISTRAR`;
  const conteudo = `BT /F1 12 Tf 50 780 Td (${texto}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`,
  ];
  let out = '%PDF-1.4\n'; const pos = [];
  objs.forEach((o, i) => { pos.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;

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

// Códigos que a spec usa para "hash não aceito" (p.ex. 45; algumas tabelas 14/50 — p56, p156).
const ERRO_DE_HASH = new Set([11, 14, 45]);

export default async function handler(req, res) {
  if (!SB || !SVC) return res.status(500).json({ error: 'Supabase não configurado' });
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autenticado' });
  try {
    const [perfil] = (await sb('GET', `perfis?id=eq.${user.id}&select=role`)) || [];
    if (perfil?.role !== 'admin') return res.status(403).json({ error: 'Apenas admin' });
    const cfg = configOnr();

    if (req.method === 'GET') {
      let servicoNoAr = null;
      try {
        const r = await fetch(`${cfg.base}/logincliente.asmx?wsdl`, { signal: AbortSignal.timeout(10000) });
        servicoNoAr = r.ok;
      } catch (e) { servicoNoAr = false; console.warn('[onr-ws] WSDL inacessível:', e?.message || e); }
      const [livres, ultimas] = await Promise.all([
        sb('GET', `onr_ws_tokens?ambiente=eq.${encodeURIComponent(cfg.base)}&usado_em=is.null&gerado_em=gt.${new Date(Date.now() - 7.5 * 3600e3).toISOString()}&select=token`),
        sb('GET', 'onr_ws_chamadas?select=criado_em,servico,metodo,ok,codigo_erro,erro,protocolo,valor_total&order=criado_em.desc&limit=15'),
      ]);
      return res.status(200).json({
        configurado: faltaOnr(cfg).length === 0, falta: faltaOnr(cfg),
        ambiente: cfg.base === URL_HOMOLOGACAO ? 'homologacao' : cfg.base, hash_case: cfg.hashCase,
        servico_no_ar: servicoNoAr, tokens_livres: (livres || []).length, ultimas_chamadas: ultimas || [],
      });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
    const { acao } = req.body || {};

    if (acao === 'teste') {
      const passos = [];
      try {
        const l = await loginOnr(cfg);
        passos.push({ passo: 'login', ok: true, detalhe: `${l.tokens} tokens · cliente ${l.idCliente ?? '?'} · ${l.ativo ? 'ativo' : 'INATIVO'}` });
      } catch (e) {
        console.warn('[onr-ws] teste: login recusado:', e?.message || e);
        passos.push({ passo: 'login', ok: false, detalhe: e.message });
        return res.status(200).json({ ok: false, passos });
      }
      for (const caixa of [cfg.hashCase, cfg.hashCase === 'upper' ? 'lower' : 'upper']) {
        try {
          const cs = await listarCartorios({ tipoServico: 2, idEstado: 0, idCidade: 0 }, { hashCase: caixa, userId: user.id });
          passos.push({ passo: `cartorios (hash ${caixa})`, ok: true, detalhe: `${cs.length} cartórios com matrícula online` });
          return res.status(200).json({ ok: true, hash_case_aceito: caixa, passos, amostra: cs.slice(0, 3) });
        } catch (e) {
          console.warn(`[onr-ws] teste: cartórios com hash ${caixa} falhou:`, e?.message || e);
          passos.push({ passo: `cartorios (hash ${caixa})`, ok: false, detalhe: e.message });
          if (!ERRO_DE_HASH.has(e.codigo)) break;      // erro que não é de hash: tentar a outra caixa não ajuda
        }
      }
      return res.status(200).json({ ok: false, passos });
    }

    if (acao === 'saldo') {
      try { return res.status(200).json({ ok: true, saldo: await saldoCreditos({ userId: user.id }) }); }
      catch (e) { console.warn('[onr-ws] saldo:', e?.message || e); return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null }); }
    }
    // e-Protocolo de TESTE (10/12): só no ambiente de homologação — em produção um pedido real
    // prenota título no cartório e cobra do convênio. `cartorios_eprotocolo` lista onde dá para enviar;
    // `eprotocolo_teste` manda um PDF gerado aqui, marcado como teste, ao CNS escolhido.
    if (acao === 'cartorios_eprotocolo' || acao === 'eprotocolo_teste') {
      if (cfg.base !== URL_HOMOLOGACAO) return res.status(400).json({ error: 'Protocolo de teste só no ambiente de homologação' });
      try {
        if (acao === 'cartorios_eprotocolo') {
          const cs = await listarCartorios({ tipoServico: TIPO_SERVICO.eprotocolo, idEstado: 0, idCidade: 0 }, { userId: user.id });
          return res.status(200).json({ ok: true, total: cs.length, cartorios: cs.map((c) => ({ id: c.ID, cns: c.CNS, razao: c.Razao, cidade: c.Cidade, uf: c.UF })) });
        }
        const { cns, apresentante = {} } = req.body || {};
        if (!/^\d{4,10}$/.test(String(cns || ''))) return res.status(400).json({ error: 'cns obrigatório (só números)' });
        const r = await enviarTituloDigital({
          cns, idTipoServico: 2, // Registro/Averbação - Instrumento Particular
          dataTitulo: new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/'), // vazia = Overflow na ONR (11/12)
          apresentante: { nome: 'NOGUEIRA EMPREENDIMENTOS LTDA', cpfCnpj: '02311492000161', cidade: 'Feira de Santana', uf: 'BA', email: cfg.email, idVia: VIA_RUA, ...apresentante },
          requerente: { nome: apresentante.requerenteNome || 'NOGUEIRA EMPREENDIMENTOS LTDA', email: cfg.email, cpf: cfg.cpf },
          anexos: [{ nome: 'teste-homologacao-bidpro.pdf', base64: pdfTeste().toString('base64') }],
        }, { userId: user.id });
        return res.status(200).json({ ok: true, idPedido: Number(r.IDPedido) || null, protocolo: r.Protocolo || null });
      } catch (e) {
        console.warn(`[onr-ws] ${acao}:`, e?.message || e);
        return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null });
      }
    }
    // ISOLAR o OverflowException (10/12): com todos os campos preenchidos a ONR passa da validação e quebra ao
    // gravar com "Convert.ToInt16(Int32)" (salvacontrato). O WSDL só tem 3 int (IDTipoServico, IDVia, OrgaoPublico
    // é bool) — o estouro vem de TEXTO que eles convertem para número. Troca UM campo por vez, em sequência, e para
    // no primeiro que a ONR aceitar (esse vira o protocolo de teste). Variante recusada não cria nada do lado deles.
    if (acao === 'eprotocolo_isolar') {
      if (cfg.base !== URL_HOMOLOGACAO) return res.status(400).json({ error: 'Só no ambiente de homologação' });
      const { cns, apresentante = {}, variantes: so } = req.body || {};
      if (!/^\d{4,10}$/.test(String(cns || ''))) return res.status(400).json({ error: 'cns obrigatório (só números)' });
      const hoje = new Date().toISOString().slice(0, 10).split('-').reverse().join('/');
      const VARS = [
        ['base', {}, {}],
        ['livro_folha_1', { livro: '1', folha: '1' }, {}],
        ['data_titulo_hoje', { dataTitulo: hoje }, {}],
        ['telefone_curto', {}, { telefone: '1234' }],
        ['ddd_vazio_tel_curto', {}, { ddd: '', telefone: '1234' }],
        ['cep_curto', {}, { cep: '1000' }],
        ['numero_1', {}, { numero: '1' }],
        ['tudo_curto', { livro: '1', folha: '1', dataTitulo: hoje }, { ddd: '1', telefone: '1234', cep: '1000', numero: '1' }],
      ].filter(([n]) => !Array.isArray(so) || so.includes(n));
      const t0 = Date.now(), tentativas = [];
      for (const [nome, extra, apr] of VARS) {
        if (Date.now() - t0 > 95000) { tentativas.push({ nome, pulada: 'tempo' }); continue; }
        try {
          const r = await enviarTituloDigital({
            cns, idTipoServico: 2, ...extra,
            apresentante: { nome: 'NOGUEIRA EMPREENDIMENTOS LTDA', cpfCnpj: '02311492000161', cidade: 'Feira de Santana', uf: 'BA', email: cfg.email, idVia: VIA_RUA, ...apresentante, ...apr },
            requerente: { nome: apresentante.requerenteNome || 'NOGUEIRA EMPREENDIMENTOS LTDA', email: cfg.email, cpf: cfg.cpf },
            anexos: [{ nome: 'teste-homologacao-bidpro.pdf', base64: pdfTeste().toString('base64') }],
          }, { userId: user.id });
          tentativas.push({ nome, ok: true, idPedido: Number(r.IDPedido) || null, protocolo: r.Protocolo || null });
          return res.status(200).json({ ok: true, culpado: nome, tentativas });
        } catch (e) {
          const msg = String(e?.message || e);
          tentativas.push({ nome, ok: false, codigo: e.codigo ?? null, erro: /OverflowException/.test(msg) ? 'Overflow Int16' : msg.slice(0, 200) });
        }
      }
      return res.status(200).json({ ok: false, culpado: null, tentativas });
    }
    if (acao === 'pedido_eprotocolo') {
      const id = Number((req.body || {}).idPedido);
      if (!id) return res.status(400).json({ error: 'idPedido obrigatório' });
      try { return res.status(200).json({ ok: true, pedido: await pedidoEprotocolo(id, { userId: user.id }) }); }
      catch (e) { console.warn('[onr-ws] pedido_eprotocolo:', e?.message || e); return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null }); }
    }
    return res.status(400).json({ error: 'acao desconhecida' });
  } catch (e) {
    console.error('[onr-ws]', e?.message || e);
    return res.status(500).json({ error: String(e?.message || e).slice(0, 300) });
  }
}
