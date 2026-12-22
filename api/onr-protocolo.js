/**
 * /api/onr-protocolo — PROTOCOLAR O REGISTRO PELA ONR (e-Protocolo) a partir da aba Registro do arremate.
 * 11/12: ligado depois que a homologação aceitou o protocolo de teste AC003616791 (a causa do
 * OverflowException era a DataTitulo vazia — ver `enviarTituloDigital` em _onr-ws.js). Só ADMIN:
 * o envio cobra taxa e prenotação dos créditos do convênio, e o dono quer validar pessoalmente.
 *
 * GET  ?arrematado_id=<uuid>  → { ambiente, homologacao, pode_enviar, apresentante (último usado), protocolos[] }
 * POST { acao: 'cartorios', uf, cidade }  → cartórios com e-Protocolo (TipoServico=5), com CNS, filtrados
 * POST { acao: 'protocolar', arrematado_id, cns, cartorio_nome, cidade, uf, id_tipo_servico, data_titulo (aaaa-mm-dd),
 *        livro?, folha?, matricula?, apresentante{nome,cpfCnpj,ddd,telefone,email,cep,logradouro,numero,complemento,bairro,cidade,uf},
 *        boleto{sacado,cpf}?, anexos:[imovel_anexos.id], pessoais:[usuario_docs.id] }
 *        → InsertPedidoTituloDigitalAC_v4_Base64 e grava em onr_protocolos
 * POST { acao: 'acompanhar', id }  → GetPedidoAC_v4: status, prenotação, custas (VLTotal, Boletos) e exigências
 *
 * A data do título é a do AUTO/CARTA/ESCRITURA, digitada pela equipe — nunca a de hoje (o teste usa a
 * de hoje só porque o título é fictício). A ONR só aceita anexo .pdf ou .p7s (erro 104): imagem é
 * recusada AQUI, com o nome do arquivo, em vez de virar erro genérico do lado deles.
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { getUser } from './_auth.js';
import { preco as precoCartorio, abrirServico, atualizar as atualizarServico, sb as sbCartorio, TIPO_DA_OPERACAO } from './_cartorio-servicos.js';
import { configOnr, faltaOnr, listarCartorios, enviarTituloDigital, pedidoEprotocolo, URL_HOMOLOGACAO, TIPO_SERVICO, VIA_RUA } from './_onr-ws.js';
import { arquivarDocsRegistro } from './_onr-matricula-auto.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const BUCKET = 'documentos';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TOTAL = 40 * 1024 * 1024; // soma dos anexos (o SOAP vai em base64, ~1,33×)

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

async function baixar(path) {
  const r = await fetch(`${SB}/storage/v1/object/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`, {
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error(`arquivo não abriu no storage (${r.status}): ${path.split('/').pop()}`);
  return Buffer.from(await r.arrayBuffer());
}

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const ehPdf = (nome) => /\.(pdf|p7s)$/i.test(String(nome || ''));
// Retorno da ONR para guardar: tira base64/texto gigante (anexos de exigência) para não inchar a linha.
const enxuto = (v) => JSON.parse(JSON.stringify(v ?? null, (_, x) => (typeof x === 'string' && x.length > 2000 ? `[${x.length} caracteres]` : x)));

export default async function handler(req, res) {
  if (!SB || !SVC) return res.status(500).json({ error: 'Supabase não configurado' });
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autenticado' });
  try {
    const [perfil] = (await sb('GET', `perfis?id=eq.${user.id}&select=role`)) || [];
    if (!['admin', 'analista', 'advogado', 'consultor'].includes(perfil?.role)) return res.status(403).json({ error: 'Apenas equipe' });
    const ehAdmin = perfil.role === 'admin';
    const cfg = configOnr();
    const configurado = faltaOnr(cfg).length === 0;

    if (req.method === 'GET') {
      const arrId = String(req.query?.arrematado_id || '');
      if (!UUID.test(arrId)) return res.status(400).json({ error: 'arrematado_id obrigatório' });
      const [protocolos, [ap]] = await Promise.all([
        sb('GET', `onr_protocolos?arrematado_id=eq.${arrId}&select=id,numero_protocolo,id_pedido,cns,cartorio_nome,cartorio_cidade,cartorio_uf,status,data_titulo,docs_enviados,ambiente,retorno,atualizado_em,criado_em&order=criado_em.desc&limit=20`),
        sb('GET', 'app_config?key=eq.onr_apresentante&select=value').then((r) => r || []),
      ]);
      let apresentante = null;
      try { apresentante = ap?.value ? JSON.parse(ap.value) : null; } catch { apresentante = null; } // padrao-ok: valor salvo por esta rota; ilegível = sem pré-preenchimento
      return res.status(200).json({ ambiente: cfg.base, homologacao: cfg.base === URL_HOMOLOGACAO, pode_enviar: ehAdmin && configurado, apresentante, protocolos: protocolos || [] });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
    const b = req.body || {};

    if (b.acao === 'cartorios') {
      const uf = semAcento(b.uf), cidade = semAcento(b.cidade);
      if (!uf) return res.status(400).json({ error: 'uf obrigatória' });
      try {
        const cs = await listarCartorios({ tipoServico: TIPO_SERVICO.eprotocolo, idEstado: 0, idCidade: 0 }, { userId: user.id });
        const daUf = cs.filter((c) => semAcento(c.UF) === uf);
        const daCidade = cidade ? daUf.filter((c) => semAcento(c.Cidade) === cidade) : [];
        const lista = (daCidade.length ? daCidade : daUf).map((c) => ({ id: c.ID, cns: String(c.CNS || ''), nome: c.Razao, cidade: c.Cidade, uf: c.UF }));
        return res.status(200).json({ ok: true, da_cidade: daCidade.length > 0, total_uf: daUf.length, cartorios: lista });
      } catch (e) {
        console.warn('[onr-protocolo] cartorios:', e?.message || e);
        return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null });
      }
    }

    if (!ehAdmin) return res.status(403).json({ error: 'Só o administrador protocola pela ONR' });

    if (b.acao === 'protocolar') {
      if (!configurado) return res.status(400).json({ error: `ONR não configurado (faltam: ${faltaOnr(cfg).join(', ')})` });
      const arrId = String(b.arrematado_id || '');
      if (!UUID.test(arrId)) return res.status(400).json({ error: 'arrematado_id obrigatório' });
      if (!/^\d{4,10}$/.test(String(b.cns || ''))) return res.status(400).json({ error: 'Escolha o cartório (CNS)' });
      const m = String(b.data_titulo || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) return res.status(400).json({ error: 'Informe a data do título (auto, carta ou escritura)' });
      if (new Date(`${b.data_titulo}T12:00:00-03:00`) > new Date()) return res.status(400).json({ error: 'A data do título não pode ser futura' });
      // Operações de leilão (manual ONR 3.6.56): 1 escritura pública · 2 instrumento particular · 4 com força de escritura
      // (contrato do banco) · 5 ordem judicial (carta de arrematação) · 6 cancelamento de garantia · 7 requerimento de
      // averbação · 14 cancelamento de indisponibilidade. Registro e averbação são o mesmo envio.
      const idTipo = Number(b.id_tipo_servico);
      if (![1, 2, 4, 5, 6, 7, 14].includes(idTipo)) return res.status(400).json({ error: 'Operação inválida (registro ou averbação)' });
      if (idTipo === 1 && (!String(b.livro || '').trim() || !String(b.folha || '').trim())) return res.status(400).json({ error: 'Escritura pública: informe livro e folha' });
      const ap = b.apresentante || {};
      const faltaAp = [['nome', ap.nome], ['CPF/CNPJ', ap.cpfCnpj], ['telefone', ap.telefone], ['e-mail', ap.email], ['CEP', ap.cep], ['logradouro', ap.logradouro], ['número', ap.numero], ['bairro', ap.bairro], ['cidade', ap.cidade], ['UF', ap.uf]]
        .filter(([, v]) => !String(v || '').trim()).map(([n]) => n);
      if (faltaAp.length) return res.status(400).json({ error: `Dados do apresentante faltando: ${faltaAp.join(', ')}` });

      const [arr] = (await sb('GET', `arrematados?id=eq.${arrId}&select=id,user_id,imovel_id,valor_arrematacao,imovel`)) || [];
      if (!arr) return res.status(404).json({ error: 'Arremate não encontrado' });

      // COBRANÇA (11/12, dono): arremate de CLIENTE só protocola com o honorário pago (serviço 'liberado'). Arremate do
      // dono é isento: o serviço nasce aqui mesmo, só para o cron acompanhar o boleto e avisar.
      const tipoServ = TIPO_DA_OPERACAO[idTipo];
      let servico = null;
      const [liberado] = (await sbCartorio('GET', `cartorio_servicos?arrematado_id=eq.${arrId}&tipo=eq.${tipoServ}&status=eq.liberado&order=criado_em.asc&limit=1`)) || [];
      // Serviço contratado no catálogo de 07/10 (servicos_cartorio, ex.: registro simples R$ 2.000 em 2 parcelas): a
      // cobrança e a trava de entrada são dele — esta rota não cobra de novo nem bloqueia.
      const antigos = liberado ? [] : (await sbCartorio('GET', `servicos_cartorio?arrematado_id=eq.${arrId}&status=neq.cancelado&select=id`)) || [];
      if (liberado) servico = liberado;
      else if (antigos.length) servico = null;
      else {
        const pr = await precoCartorio(tipoServ, arrId);
        if (!pr.isento) return res.status(409).json({ error: `Este arremate é de cliente: cobre o honorário (${tipoServ === 'registro' ? 'registro' : 'averbação'}) em "Cobrar do cliente" e protocole depois do pagamento.` });
        servico = (await abrirServico({ arrematadoId: arrId, tipo: tipoServ, idTipoServico: idTipo, criadoPor: user.id })).servico;
      }

      // Documentos: só os DESTE arremate (imóvel-âncora) e os pessoais DESTE cliente — o id vindo da tela não basta.
      const idsAnexo = (Array.isArray(b.anexos) ? b.anexos : []).filter((x) => UUID.test(String(x)));
      const idsPessoal = (Array.isArray(b.pessoais) ? b.pessoais : []).filter((x) => UUID.test(String(x)));
      if (!idsAnexo.length && !idsPessoal.length) return res.status(400).json({ error: 'Selecione os documentos' });
      const [anexos, pessoais] = await Promise.all([
        idsAnexo.length && UUID.test(String(arr.imovel_id || '')) ? sb('GET', `imovel_anexos?id=in.(${idsAnexo.join(',')})&imovel_id=eq.${arr.imovel_id}&select=id,tipo,nome,storage_path,tamanho_kb`) : [],
        idsPessoal.length ? sb('GET', `usuario_docs?id=in.(${idsPessoal.join(',')})&user_id=eq.${arr.user_id}&select=id,tipo,nome,url,tamanho_kb`) : [],
      ]);
      const docs = [
        // Documento vindo da pasta do caso tem como nome o TÍTULO lido pela IA ("Carta de Arrematação - Lote 37"), sem
        // extensão; o arquivo guardado é PDF. Sem isto a ONR recusava a carta de Feira de Santana como "não é PDF".
        ...(anexos || []).map((d) => ({ id: d.id, origem: 'imovel', tipo: d.tipo, nome: !ehPdf(d.nome) && ehPdf(d.storage_path) ? `${d.nome}.pdf` : d.nome, path: d.storage_path, kb: d.tamanho_kb })),
        ...(pessoais || []).map((d) => ({ id: d.id, origem: 'pessoal', tipo: d.tipo, nome: d.nome, path: /^https?:\/\//i.test(d.url || '') ? null : d.url, kb: d.tamanho_kb })),
      ];
      if (docs.length !== idsAnexo.length + idsPessoal.length) return res.status(400).json({ error: 'Algum documento selecionado não pertence a este arremate ou a este cliente' });
      const naoPdf = docs.filter((d) => !ehPdf(d.nome));
      if (naoPdf.length) return res.status(400).json({ error: `A ONR só aceita PDF. Converta ou desmarque: ${naoPdf.map((d) => d.nome).join(', ')}` });
      const semArquivo = docs.filter((d) => !d.path);
      if (semArquivo.length) return res.status(400).json({ error: `Sem arquivo no nosso armazenamento: ${semArquivo.map((d) => d.nome).join(', ')}` });
      if (docs.reduce((s, d) => s + (Number(d.kb) || 0) * 1024, 0) > MAX_TOTAL) return res.status(400).json({ error: 'Os documentos somam mais de 40 MB. Envie em partes ou reduza os arquivos.' });

      const arquivos = [];
      for (const d of docs) arquivos.push({ nome: d.nome, base64: (await baixar(d.path)).toString('base64') });

      const dataTitulo = `${m[3]}/${m[2]}/${m[1]}`;
      let r;
      try {
        r = await enviarTituloDigital({
          cns: String(b.cns), idTipoServico: idTipo, dataTitulo, livro: String(b.livro || ''), folha: String(b.folha || ''),
          apresentante: { ...ap, idVia: Number(ap.idVia) || VIA_RUA },
          boleto: { sacado: b.boleto?.sacado || ap.nome, cpf: b.boleto?.cpf || ap.cpfCnpj },
          requerente: { nome: ap.nome, email: cfg.email, cpf: cfg.cpf },
          anexos: arquivos,
        }, { userId: user.id });
      } catch (e) {
        console.warn('[onr-protocolo] protocolar:', e?.message || e);
        return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null });
      }
      const protocolo = r?.Protocolo || null;
      const idPedido = Number(r?.IDPedido) || null;
      // A ONR aceitou: gravar é obrigatório. Se o banco falhar, o número volta na resposta para não se perder.
      const ji = arr.imovel && typeof arr.imovel === 'object' ? arr.imovel : {};
      let gravado = null;
      try {
        [gravado] = (await sb('POST', 'onr_protocolos', {
          arrematado_id: arrId, imovel_id: UUID.test(String(arr.imovel_id || '')) ? arr.imovel_id : null, user_id: arr.user_id,
          numero_protocolo: protocolo || `pedido ${idPedido}`, id_pedido: idPedido, data_protocolo: new Date().toISOString().slice(0, 10),
          cns: String(b.cns), cartorio_nome: b.cartorio_nome || null, cartorio_cidade: b.cidade || ap.cidade, cartorio_uf: b.uf || ap.uf,
          valor_arrematacao: Number(arr.valor_arrematacao) || null, matricula: b.matricula || ji.matricula || null,
          nome_arrematante: ap.nome, cpf_cnpj_arrematante: String(ap.cpfCnpj).replace(/\D/g, ''),
          docs_enviados: docs.map((d) => ({ id: d.id, origem: d.origem, tipo: d.tipo, nome: d.nome })),
          status: 'protocolado', ambiente: cfg.base, id_tipo_servico: idTipo, data_titulo: b.data_titulo,
          retorno: enxuto(r), enviado_por: user.id,
        }, 'return=representation')) || [];
      } catch (e) {
        console.error('[onr-protocolo] protocolo ACEITO pela ONR e NÃO gravado:', protocolo, idPedido, e?.message || e);
        return res.status(200).json({ ok: true, protocolo, id_pedido: idPedido, aviso: 'Protocolo aceito pela ONR, mas não foi gravado no sistema. Anote o número.' });
      }
      if (servico?.id && gravado?.id) {
        await atualizarServico(servico.id, { status: 'protocolado', onr_protocolo_id: gravado.id, id_tipo_servico: idTipo })
          .catch((e) => console.error('[onr-protocolo] protocolo gravado mas o serviço de cobrança não andou:', servico.id, e?.message || e));
      }
      // Apresentante fica salvo para pré-preencher o próximo envio (dado da empresa, não do cliente).
      await sb('POST', 'app_config?on_conflict=key', { key: 'onr_apresentante', value: JSON.stringify(ap), updated_at: new Date().toISOString() }, 'resolution=merge-duplicates,return=minimal')
        .catch((e) => console.warn('[onr-protocolo] apresentante não salvou:', e?.message || e));
      return res.status(200).json({ ok: true, protocolo, id_pedido: idPedido, id: gravado?.id || null });
    }

    if (b.acao === 'acompanhar') {
      if (!UUID.test(String(b.id || ''))) return res.status(400).json({ error: 'id obrigatório' });
      const [p] = (await sb('GET', `onr_protocolos?id=eq.${b.id}&select=id,id_pedido,imovel_id,arrematado_id,matricula`)) || [];
      if (!p?.id_pedido) return res.status(404).json({ error: 'Protocolo sem pedido da ONR' });
      let r;
      try { r = await pedidoEprotocolo(p.id_pedido, { userId: user.id }); } catch (e) {
        console.warn('[onr-protocolo] acompanhar:', e?.message || e);
        return res.status(200).json({ ok: false, erro: e.message, codigo: e.codigo ?? null });
      }
      // 22/12 (dono): PDF do registro que vier no acompanhamento entra na pasta do imóvel (nunca lança).
      const arq = await arquivarDocsRegistro(p, r, { userId: user.id });
      const retorno = enxuto(r);
      const statusOnr = String(r?.Status ?? r?.StatusPedido ?? r?.DescricaoStatus ?? '').trim();
      const atual = (await sb('PATCH', `onr_protocolos?id=eq.${p.id}`, {
        retorno, atualizado_em: new Date().toISOString(), ...(statusOnr ? { notas: `ONR: ${statusOnr}` } : {}),
      }, 'return=representation')) || [];
      if (!atual.length) return res.status(200).json({ ok: false, erro: 'Consulta feita, mas o protocolo não foi atualizado no sistema' });
      return res.status(200).json({ ok: true, status: statusOnr || null, retorno, docs_na_pasta: arq.arquivados, avisos_pasta: arq.avisos });
    }

    return res.status(400).json({ error: 'acao desconhecida' });
  } catch (e) {
    console.error('[onr-protocolo]', e?.message || e);
    return res.status(500).json({ error: String(e?.message || e).slice(0, 300) });
  }
}
