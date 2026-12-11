/**
 * POST /api/enviar-email-caso   (equipe: admin/analista/advogado/consultor)
 * Body: { caso_id? | imovel_id? | veiculo_id?, destino: 'juridico'|'leiloeiro', action?: 'preview'|'enviar', texto?, emailManual? }
 *
 * Pedido do dono (20/09): "num click incluir todos os anexos do lote, e caso seja um
 * assessorado também incluir os documentos pessoais... me permitir escolher entre enviar ao
 * jurídico ou ao leiloeiro deste lote". Mesmo padrão em DOIS PASSOS já usado em
 * `api/propor-veiculo-leiloeiro.js`/`api/pedir-documento-leiloeiro.js`: `action='preview'`
 * monta o rascunho (com a lista de anexos que SAIRIAM) sem enviar nada; `action='enviar'`
 * manda o texto que o chamador devolveu (editado, se editou).
 *
 * DIFERENTE de `api/enviar-juridico-email.js` (que é o fluxo FORMAL de "solicitar análise
 * jurídica" — muda `status_etapa` do caso, injeta o parecer documental, abre chamado): este
 * endpoint é um contato AD-HOC, mais leve — não toca no estado do caso. Reaproveita a MESMA
 * resolução de destinatário jurídico (tabela `juridico_destinatarios`) e o mesmo padrão de
 * anexo por URL (Resend busca via `path`, o servidor nunca baixa/base64-codifica o PDF — ver
 * `enviar-juridico-email.js:96-98,156`, mais barato e sem limite de payload do nosso lado).
 *
 * TRÊS PONTOS DE ENTRADA (21/09, pedido do dono — "deve aparecer na tela de análise do lote";
 * ampliado no mesmo dia para veículos — "permitir [...] assim como os imóveis [...] o de
 * enviar o e-mail"):
 *  - `caso_id`: usado em src/pages/Caso.jsx — tem cliente, então também confere assessorado/
 *    documentos pessoais.
 *  - `imovel_id`: usado em src/pages/ImovelDetalhe.jsx (a tela do LOTE não é 1:1 com cliente —
 *    vários casos podem existir pro mesmo imóvel) — só os anexos do lote, sem docs pessoais.
 *  - `veiculo_id`: usado em src/pages/VeiculoDetalhe.jsx — mesmo caso de imovel_id (lote sem
 *    cliente único), lendo de `veiculos_leilao` em vez de `imoveis_leilao`. Não existe
 *    `casos.veiculo_id` (o conceito de "caso" ainda é só de imóvel) — por isso este caminho
 *    nunca resolve `caso`, só o lote em si.
 *
 * SEM CONTATO CADASTRADO (21/09, achado real: só 7 de 57 fontes ativas têm e-mail hoje): o
 * preview devolve `contatoDisponivel:false` e o chamador pode digitar um e-mail (`emailManual`)
 * no PASSO 2 — usado para ESTE envio e, se der certo, GRAVADO (leiloeiro_contato/
 * juridico_destinatarios) para os próximos não pedirem de novo.
 *
 * REMETENTE: continua `noreply@bidprobrasil.com.br` (nome de exibição = quem está enviando),
 * com `reply-to` = o e-mail de quem enviou — a resposta cai na caixa de verdade da pessoa,
 * sem precisar de mailbox corporativa nova (domínio já verificado no Resend, ver conversa).
 */
export const config = { runtime: 'edge' };

import { contatosAlternativos, mensagemBloqueio } from './_contatos-alternativos.js';
import { sinalVendaRestrita, comPerguntaRestricao } from './_venda-restrita.js';
import { getAuthUser, unauthorized, isCronAuthorized } from './_auth.js';
import { enviarEmail } from './_email.js';
import { comExtensao, urlDiretaDoDocumento } from './_anexo-nome.js';
import { redigirProposta } from './_redator-proposta.js';
import { contatoVeiculoSuperbid, contatoImovelSuperbid, fonteComContatoNaPagina } from './_contato-lote.js';
import { assinarDocumento } from './_storage.js';
import { checkRateLimit, rateLimitedResponse } from './_rate-limit.js';
import { pedidoRepetido, respostaRepetido } from './_pedido-unico.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const APP_ORIGIN = process.env.APP_ORIGIN || 'https://bidprobrasil.com.br';

// Mesmo conjunto de `isStaff` da tela do caso (src/pages/Caso.jsx) — decisão de
// implementação (não pedido explícito do dono): quem já opera o caso/lote pode contatar
// tanto o jurídico quanto o leiloeiro. Só a equipe — nunca o cliente.
const ROLES_STAFF = ['admin', 'analista', 'advogado', 'consultor'];
const MAX_TEXTO_EDITADO = 4000;
const RE_EMAIL = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]{2,}$/;
const MAX_DESTINATARIOS = 10;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': APP_ORIGIN } });
}
function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}
async function emailDoUsuario(id) {
  if (!id) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${id}`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
    });
    if (!r.ok) return null;
    const d = await r.json();
    return d?.email || null;
  } catch { return null; } // padrao-ok: helper best-effort — sem e-mail, o chamador cai no próximo fallback
}
async function auditar(row) {
  try {
    await sb('caso_emails_enviados', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row) });
  } catch { /* padrao-ok: auditoria não pode derrubar a resposta ao usuário */ }
}
// SUGESTÕES do campo "Para" no envio ao jurídico (13/11): cadastro (inclusive inativos) + quem já
// recebeu e-mail jurídico nosso. Só sugere — nada entra pré-marcado por estar aqui. Falha de leitura
// devolve lista vazia COM rastro no log: sem sugestão o envio segue normal (digita-se o endereço).
async function sugestoesJuridico() {
  try {
    const [rCad, rHist] = await Promise.all([
      sb('juridico_destinatarios?select=email,nome&limit=200'),
      sb('email_caixa?categoria=eq.juridico&direcao=eq.saida&select=para&order=criado_em.desc&limit=80'),
    ]);
    if (!rCad.ok) console.warn('[enviar-email-caso] sugestões: cadastro jurídico HTTP', rCad.status);
    if (!rHist.ok) console.warn('[enviar-email-caso] sugestões: histórico jurídico HTTP', rHist.status);
    const cad = rCad.ok ? await rCad.json().catch(() => []) : [];
    const hist = rHist.ok ? await rHist.json().catch(() => []) : [];
    const mapa = new Map();
    for (const d of Array.isArray(cad) ? cad : []) { const e = norm(d?.email); if (e) mapa.set(e, { email: e, nome: /cadastrado por/i.test(d?.nome || '') ? '' : (d?.nome || '') }); }
    for (const h of Array.isArray(hist) ? hist : []) for (const p of (Array.isArray(h?.para) ? h.para : [])) { const e = norm(p); if (e && !mapa.has(e)) mapa.set(e, { email: e, nome: '' }); }
    return [...mapa.values()].filter(s => RE_EMAIL.test(s.email)).slice(0, 60);
  } catch (e) {
    console.warn('[enviar-email-caso] sugestões do jurídico:', String(e?.message || e).slice(0, 120));
    return [];
  }
}
// Grava o e-mail digitado na mão para os PRÓXIMOS envios não pedirem de novo — mesmo padrão
// de api/leiloeiro-contato.js (upsert por `fonte`) e api/juridico-destinatarios.js (insert).
async function salvarContato(destino, email, { fonte, leiloeiro, advogadoId, nomeRemetente }) {
  try {
    if (destino === 'leiloeiro') {
      if (!fonte) return;
      // O banco decide ONDE gravar (28/09): fonte multi-tenant → contato do leiloeiro do lote;
      // lote sem leiloeiro identificado numa plataforma → não grava (viraria o de todos).
      const r = await sb('rpc/contato_leiloeiro_salvar_manual', { method: 'POST',
        body: JSON.stringify({ p_fonte: fonte, p_leiloeiro: leiloeiro || null, p_email: email, p_obs: `cadastrado via "Enviar e-mail" por ${nomeRemetente} em ${new Date().toISOString().slice(0, 10)}` }) });
      if (!r.ok) console.warn('[enviar-email-caso] contato do leiloeiro não gravado:', r.status);
    } else {
      await sb('juridico_destinatarios', { method: 'POST', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ nome: `Jurídico (cadastrado por ${nomeRemetente})`, email, papel: null, copia: false, ativo: true, advogado_id: advogadoId || null }) });
    }
  } catch { /* padrao-ok: salvar o contato é bônus — o e-mail já foi enviado, não pode falhar por causa disso */ }
}
// Tipo declarado do anexo (26/09): sem ele o Resend marca tudo como octet-stream e celular não abre.
const tipoAnexo = (nome) => ({ pdf: 'application/pdf', html: 'text/html; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })[String(nome || '').toLowerCase().split('.').pop()] || undefined;
// base64 de texto UTF-8 sem Buffer (runtime edge).
function base64Utf8(t) {
  const bytes = new TextEncoder().encode(t);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const norm = e => String(e || '').trim().toLowerCase();

export default async function handler(req) {
  if (await pedidoRepetido(req, 'enviar-email-caso')) return respostaRepetido(); // comando repetido pela rede/navegador (30/10)
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: { 'Access-Control-Allow-Origin': APP_ORIGIN, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
  }
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: 'Configuração ausente' }, 500);

  let body; try { body = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); }

  // ENVIO AGENDADO (12/12, dono): a pasta ao jurídico esperou a matrícula atualizada que o cliente pagou. O cron do
  // cartório chama aqui com o CRON_SECRET e o id do agendamento; o corpo (texto, destinatários, relatórios em PDF) foi
  // guardado no bucket quando a equipe agendou, e o envio sai em nome de quem agendou — igual ao clique, só que depois.
  let user = null;
  let agendado = null;
  if (body?.agendado_id && isCronAuthorized(req)) {
    const rA = await sb(`juridico_envios_agendados?id=eq.${encodeURIComponent(String(body.agendado_id))}&status=eq.enviando&select=id,caso_id,imovel_id,corpo_path,destinatarios,criado_por`);
    if (!rA.ok) return json({ error: `agendamento ilegível (HTTP ${rA.status})` }, 500);
    [agendado] = await rA.json();
    if (!agendado?.criado_por) return json({ error: 'agendamento não está em envio (ou sem autor)' }, 409);
    const rc = await fetch(`${SUPABASE_URL}/storage/v1/object/documentos/${agendado.corpo_path}`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } });
    if (!rc.ok) return json({ error: `corpo do envio agendado ilegível (storage ${rc.status})` }, 500);
    const corpo = await rc.json().catch(() => null);
    if (!corpo) return json({ error: 'corpo do envio agendado não é JSON' }, 500);
    const nota = String(body.nota_matricula || '').trim();
    body = {
      ...(agendado.caso_id ? { caso_id: agendado.caso_id } : { imovel_id: agendado.imovel_id }),
      destino: 'juridico', action: 'enviar', emails: agendado.destinatarios, relatorios: corpo.relatorios,
      texto: nota ? `${String(corpo.texto || '').trim()}\n\n${nota}` : corpo.texto,
    };
    user = { id: agendado.criado_por };
  } else {
    user = await getAuthUser(req);
    if (!user) return unauthorized();
  }
  const casoId = String(body?.caso_id || '').trim() || null;
  const imovelIdDireto = String(body?.imovel_id || '').trim() || null;
  const veiculoIdDireto = String(body?.veiculo_id || '').trim() || null;
  const destino = String(body?.destino || '') === 'leiloeiro' ? 'leiloeiro' : String(body?.destino || '') === 'juridico' ? 'juridico' : '';
  if (!casoId && !imovelIdDireto && !veiculoIdDireto) return json({ error: 'caso_id, imovel_id ou veiculo_id obrigatório' }, 400);
  if (!destino) return json({ error: "destino obrigatório: 'juridico' ou 'leiloeiro'" }, 400);
  const acao = String(body?.action || 'preview') === 'enviar' ? 'enviar' : 'preview';
  const chaveRate = casoId || imovelIdDireto || veiculoIdDireto;

  const rPerfil = await sb(`perfis?id=eq.${user.id}&select=role,nome`);
  if (!rPerfil.ok) return json({ error: 'Não foi possível verificar seu acesso agora. Tente novamente.' }, 500);
  const [perfilRemetente] = await rPerfil.json();
  if (!perfilRemetente || !ROLES_STAFF.includes(perfilRemetente.role)) {
    return json({ error: 'Este recurso está disponível apenas para a equipe.' }, 403);
  }

  if (acao === 'enviar') {
    const rlUser = await checkRateLimit(`email-caso:user:${user.id}`, 30, 86_400_000);
    if (!rlUser.ok) return rateLimitedResponse(rlUser.resetAt);
    const rlAlvo = await checkRateLimit(`email-caso:${destino}:${chaveRate}`, 3, 86_400_000);
    if (!rlAlvo.ok) return rateLimitedResponse(rlAlvo.resetAt);
  }

  // `caso` só existe no caminho de Caso.jsx — na tela do lote (ImovelDetalhe.jsx) não há
  // cliente específico (o mesmo imóvel pode ter vários casos, de clientes diferentes), então
  // nem se tenta resolver "o cliente é assessorado?" nesse caminho.
  let caso = null;
  if (casoId) {
    const rCaso = await sb(`casos?id=eq.${encodeURIComponent(casoId)}&select=id,cliente_id,imovel_id,imovel_endereco,advogado_id&limit=1`);
    if (!rCaso.ok) return json({ error: 'Não foi possível ler o caso agora. Tente novamente.' }, 500);
    [caso] = await rCaso.json();
    if (!caso) return json({ error: 'Caso não encontrado' }, 404);
  }
  const imovelId = caso?.imovel_id || imovelIdDireto;

  // PASTA AO JURÍDICO SÓ COM OS DOIS RELATÓRIOS (12/12, dono): o escritório avalia em cima do mercadológico e do
  // documental do lote. Faltando um, nem o rascunho é montado — a tela manda gerar primeiro.
  if (destino === 'juridico' && imovelId && !veiculoIdDireto) {
    const pronto = async (tabela) => {
      const r = await sb(`${tabela}?imovel_id=eq.${encodeURIComponent(imovelId)}&status=eq.concluida&select=id&limit=1`);
      if (!r.ok) throw new Error(`${tabela} HTTP ${r.status}`);
      return (await r.json()).length > 0;
    };
    let faltam;
    try {
      const [m, d] = await Promise.all([pronto('analises_mercado'), pronto('analises_documental')]);
      faltam = [!m && 'mercadológico', !d && 'documental'].filter(Boolean);
    } catch (e) {
      console.error('[enviar-email-caso] relatórios do lote:', e?.message || e);
      return json({ error: 'Não consegui conferir os relatórios do lote agora. Tente de novo.' }, 500);
    }
    if (faltam.length) return json({ error: `A pasta só vai ao jurídico com os dois relatórios prontos. Falta: ${faltam.join(' e ')}.`, faltam_relatorios: faltam, imovel_id: imovelId }, 409);
  }

  // CASO DO IMÓVEL PARA A CAIXA (29/11, dono: "documentos do advogado não distribuídos para a pasta do assessorado").
  // O "Apoio jurídico" pedido pela tela do LOTE saía sem caso, e a resposta do escritório herda o caso do envio
  // (gatilho email_caixa_classificar) — então o parecer da Onx (Capão da Canoa, 16/11) ficou solto, com o caso dela
  // aberto e a pasta vazia. Só para REGISTRAR na caixa: quando o imóvel tem UM caso em aberto, é dele. Com dois ou
  // mais (clientes diferentes no mesmo lote) não se escolhe — fica sem caso, como antes. Nada mais deste envio muda.
  let casoDaCaixa = casoId;
  if (!casoId && imovelId && destino === 'juridico') {
    const rc = await sb(`casos?imovel_id=eq.${encodeURIComponent(imovelId)}&status_etapa=not.in.(concluido,cancelado)&select=id&limit=2`);
    if (rc.ok) { const cs = await rc.json().catch(() => []); if (cs.length === 1) casoDaCaixa = cs[0].id; }
    else console.error('[enviar-email-caso] casos do imóvel HTTP', rc.status, '— registra sem caso');
  }

  let imovel = null;
  if (imovelId) {
    const rImovel = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(imovelId)}&select=id,fonte,titulo,endereco,tipo,anexos,leiloeiro,url_lote,cidade,estado,valor_minimo,valor_avaliacao,resultado_leilao,modalidade,data_leilao,data_leilao_2&limit=1`);
    if (rImovel.ok) [imovel] = await rImovel.json();
  }
  let veiculo = null;
  if (!imovelId && veiculoIdDireto) {
    const rVeiculo = await sb(`veiculos_leilao?id=eq.${encodeURIComponent(veiculoIdDireto)}&select=id,fonte,titulo,marca,modelo,anexos,leiloeiro,link_lote,cidade,estado,valor_minimo,valor_avaliacao,resultado_leilao,modalidade,data_leilao,ano_fabricacao,ano_modelo,descricao,auction:raw->auction&limit=1`);
    if (rVeiculo.ok) [veiculo] = await rVeiculo.json();
  }
  // Unifica lote (imóvel OU veículo — nunca os dois) para o resto da função não precisar
  // ramificar de novo em cada leitura: fonte (contato do leiloeiro), anexos e um rótulo.
  const lote = imovel || veiculo;
  const loteFonte = lote?.fonte || null;
  // 23/09: o 1º envio real ao leiloeiro (LEILOFY) mandou como "MATRÍCULA" a PÁGINA DE LOGIN
  // do site dele (`/login?redirect=…pdf`, 16 KB de HTML) — o documento exige conta. O espelho
  // de documentos já tinha recusado essa URL ("resposta HTML, não é documento"); este envio não
  // perguntava. Agora: fora o link que é de login por construção, e fora o que o espelho já
  // provou não ser documento. Anexar menos é melhor que anexar algo que não abre.
  const RE_LINK_DE_LOGIN = /\/login\b|[?&](redirect|returnUrl|next)=/i;
  // Antes de descartar, DESEMBRULHA: o arquivo por trás do login costuma estar na pasta pública
  // (urlDiretaDoDocumento). O que continuar sendo login depois disso, sai.
  let anexosLote = (Array.isArray(lote?.anexos) ? lote.anexos : [])
    .map(a => (a?.url ? { ...a, url: urlDiretaDoDocumento(a.url) } : a))
    .filter(a => a?.url && !RE_LINK_DE_LOGIN.test(a.url));
  if (anexosLote.length && lote?.id && imovel) {
    const rEsp = await sb(`documento_espelho?imovel_id=eq.${encodeURIComponent(lote.id)}&status=eq.ignorado&select=url_origem`);
    if (rEsp.ok) {
      const recusadas = new Set((await rEsp.json().catch(() => [])).map(e => e.url_origem));
      anexosLote = anexosLote.filter(a => !recusadas.has(a.url));
    } else {
      console.warn('[enviar-email-caso] espelho ilegível — segue só com o filtro de login:', rEsp.status);
    }
  }
  // DOCUMENTOS GUARDADOS NO NOSSO STORAGE (25/09, print do dono: "só seleciona 1 anexo, mesmo
  // aparecendo matrícula e edital na tela do imóvel"). A tela lê `imovel_anexos` (matrícula da
  // ZUK capturada com login, PDFs espelhados, o que a equipe anexa); este envio só lia o jsonb
  // `anexos` da coleta. Agora entram os dois — e a cópia nossa VENCE o link do leiloeiro do mesmo
  // tipo (o link externo pode exigir login ou expirar; o arquivo guardado abre sempre).
  if (imovel?.id) {
    const rDocs = await sb(`imovel_anexos?imovel_id=eq.${encodeURIComponent(imovel.id)}&storage_path=not.is.null&tipo=in.(matricula,edital,regras_venda,laudo,outro)&select=tipo,nome,storage_path&order=criado_em.asc`);
    if (!rDocs.ok) console.warn('[enviar-email-caso] imovel_anexos ilegível — segue só com os anexos da coleta:', rDocs.status);
    const guardados = rDocs.ok ? await rDocs.json().catch(() => []) : [];
    const nossos = [];
    for (const d of Array.isArray(guardados) ? guardados : []) {
      const url = await assinarDocumento(d.storage_path, 3600);
      if (url) nossos.push({ nome: d.nome || d.tipo, url, tipo: d.tipo === 'regras_venda' ? 'regras' : d.tipo, nosso: true });
      else console.warn('[enviar-email-caso] não assinei', d.storage_path);
    }
    const tiposNossos = new Set(nossos.filter(d => d.tipo !== 'outro').map(d => d.tipo));
    anexosLote = [...nossos, ...anexosLote.filter(a => !tiposNossos.has(a.tipo))];
  }

  // CONFERE O CONTEÚDO antes de anexar (23/09): o Resend busca o `path` e anexa o que vier —
  // HTML inclusive, com o nome "MATRÍCULA". Lê só o começo de cada arquivo; HTML provado sai.
  // Não conseguir ler NÃO descarta (o Resend pode conseguir; o espelho decide depois).
  if (anexosLote.length) {
    const veredito = await Promise.all(anexosLote.map(async (a) => {
      try {
        const r = await fetch(a.url, { headers: { Range: 'bytes=0-511' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
        const tipo = r.headers.get('content-type') || '';
        let ini = '';
        if (r.body) { // 1º pedaço só — servidor que ignora Range não faz baixar o PDF inteiro
          const leitor = r.body.getReader();
          const { value } = await leitor.read();
          leitor.cancel().catch(() => {}); // padrao-ok: descarte do resto do corpo, nada a registrar
          ini = new TextDecoder().decode(value || new Uint8Array()).slice(0, 200).trimStart();
        }
        if (/text\/html/i.test(tipo) || /^<(!doctype|html|head|body)/i.test(ini)) return { html: true };
        return { html: false };
      } catch (e) {
        console.warn('[enviar-email-caso] não conferi o anexo (segue):', a.nome, String(e?.message || e).slice(0, 80));
        return { html: false };
      }
    }));
    const antes = anexosLote.length;
    anexosLote = anexosLote.filter((_, i) => !veredito[i].html);
    if (anexosLote.length < antes) console.warn(`[enviar-email-caso] ${antes - anexosLote.length} anexo(s) eram página HTML — fora do envio`);
  }

  // ASSESSORADO (e variante anual) → também os documentos PESSOAIS do CLIENTE dono do caso
  // (não do usuário logado — a equipe pode estar enviando em nome de outro cliente). Mesmo
  // padrão de `api/garantia-cancelar.js` para casar a variante `_anual` numa regex só.
  let perfilCliente = null;
  if (caso?.cliente_id) {
    const rPerfilCliente = await sb(`perfis?id=eq.${caso.cliente_id}&select=role&limit=1`);
    if (rPerfilCliente.ok) [perfilCliente] = await rPerfilCliente.json();
  }
  const ehAssessorado = /^assessorado/.test(perfilCliente?.role || '');
  let docsPessoais = [];
  if (ehAssessorado) {
    const rDocs = await sb(`usuario_docs?user_id=eq.${encodeURIComponent(caso.cliente_id)}&select=id,nome,url&order=criado_em.desc`);
    if (rDocs.ok) docsPessoais = await rDocs.json().catch(() => []);
    if (!Array.isArray(docsPessoais)) docsPessoais = [];
  }

  const labelLote = caso?.imovel_endereco || imovel?.titulo
    || (veiculo ? ([veiculo.marca, veiculo.modelo].filter(Boolean).join(' ') || veiculo.titulo) : null)
    || `Lote ${String(imovelId || veiculoIdDireto || '').slice(0, 8)}`;
  const nomeRemetente = perfilRemetente.nome || 'Equipe BidPro Brasil';

  // ── Resolve destinatário ────────────────────────────────────────────────────────────────
  // Lista, não um endereço só (25/09): o escritório do jurídico tem 3 e-mails, e o `toList[0]`
  // antigo mandava para o 1º cadastrado e descartava os outros EM SILÊNCIO.
  let destinatarios = [];
  let ccList = [];
  if (destino === 'leiloeiro') {
    // Contato do LEILOEIRO do lote, não da fonte (28/09): em plataforma multi-tenant o contato
    // por fonte era o de UM leiloeiro (6 pedidos de veículos diversos do SUPERBID foram à JRF).
    // VEÍCULO da Superbid (13/10): o cadastro da fonte é o SAC de IMÓVEIS (imoveis.sac), que devolveu os
    // contatos de FIAT/MITSUBISHI como "setor errado". Vai ao organizador do evento + cópia ao comercial.
    if (veiculo && fonteComContatoNaPagina(loteFonte)) {
      const r = await contatoVeiculoSuperbid({ linkLote: veiculo.link_lote, auctionId: veiculo.auction?.id });
      if (r.contato?.email) destinatarios = [norm(r.contato.email)];
      if (r.contato?.cc) ccList = [norm(r.contato.cc)];
    } else {
      // Imóvel da Superbid: organizador do evento primeiro (13/10); o cadastro fica de reserva.
      const org = imovel && fonteComContatoNaPagina(loteFonte) ? await contatoImovelSuperbid({ linkLote: imovel.url_lote }) : null;
      if (org?.contato?.email) destinatarios = [norm(org.contato.email)];
      else {
        const rContato = await sb('rpc/contato_leiloeiro_resolver', { method: 'POST', body: JSON.stringify({ p_fonte: loteFonte || '', p_leiloeiro: lote?.leiloeiro || null }) });
        if (!rContato.ok) return json({ error: `Não consegui consultar o contato do leiloeiro agora (HTTP ${rContato.status}). Tente de novo.` }, 502);
        const [contato] = await rContato.json();
        if (contato?.email) destinatarios = [norm(contato.email)];
      }
    }
  } else {
    // Jurídico: mesma resolução de api/enviar-juridico-email.js (destinatários do escritório
    // do advogado do caso + os globais; copia=false → Para, copia=true → CC), SEM sortear nem
    // gravar advogado novo no caso — isto é um contato ad-hoc, não a solicitação formal.
    const advogadoId = caso?.advogado_id || null;
    const filtroAdv = advogadoId ? `&or=(advogado_id.is.null,advogado_id.eq.${advogadoId})` : `&advogado_id=is.null`;
    const rDests = await sb(`juridico_destinatarios?ativo=eq.true${filtroAdv}&select=email,copia`);
    const dests = rDests.ok ? await rDests.json().catch(() => []) : [];
    const lista = Array.isArray(dests) ? dests : [];
    destinatarios = [...new Set(lista.filter(d => d.copia === false && d.email).map(d => norm(d.email)))];
    ccList = [...new Set(lista.filter(d => d.copia === true && d.email).map(d => norm(d.email)))];
    if (!destinatarios.length && advogadoId) {
      const doAdv = await emailDoUsuario(advogadoId);
      if (doAdv) destinatarios = [norm(doAdv)];
    }
  }
  const cadastrados = new Set(destinatarios);

  const rotuloTipo = veiculo ? 'Veículo' : 'Imóvel';
  // Venda corporativa / restrita a funcionários: pergunta no e-mail, nunca bloqueio (ver _venda-restrita.js).
  const restricao = destino === 'leiloeiro' && veiculo ? sinalVendaRestrita({ raw: { auction: veiculo.auction }, descricao: veiculo.descricao, titulo: veiculo.titulo }) : null;
  const corpoTextoPuroBase = destino === 'leiloeiro'
    ? `Prezados,\n\nEstamos em acompanhamento do lote abaixo e gostaríamos de mais informações / esclarecimentos:\n\n${rotuloTipo}: ${labelLote}\n\nSeguem em anexo os documentos do lote que já temos em mãos.\n\nAgradecemos desde já a atenção.\n\n${nomeRemetente}`
    : textoJuridico();
  // JURÍDICO (06/10, pedido do dono): o pedido diz O QUE se quer (análise da documentação para confirmar a
  // viabilidade) e ATÉ QUANDO — a data do leilão é o prazo do advogado; sem ela "com brevidade" não diz nada.
  function textoJuridico() {
    const dataBr = (v) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : null; };
    const brl = (v) => (Number(v) > 0 ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : null);
    const datas = [dataBr(lote?.data_leilao), dataBr(lote?.data_leilao_2)].filter(Boolean);
    const linhas = [
      `${rotuloTipo}: ${labelLote}`,
      lote?.cidade ? `Cidade: ${[lote.cidade, lote.estado].filter(Boolean).join('/')}` : null,
      lote?.modalidade ? `Modalidade: ${lote.modalidade}` : null,
      datas.length ? `Data do leilão: ${datas[0]}${datas[1] ? ` (2ª praça: ${datas[1]})` : ''}` : null,
      brl(lote?.valor_minimo) ? `Lance mínimo: ${brl(lote.valor_minimo)}` : null,
      lote?.url_lote ? `Página do lote: ${lote.url_lote}` : null,
    ].filter(Boolean).join('\n');
    return `Prezados,\n\nSolicitamos a análise da documentação do imóvel abaixo, com brevidade, para confirmação de viabilidade da arrematação${datas.length ? ` — o leilão acontece em ${datas[0]}, então precisamos do parecer antes dessa data` : ''}.\n\n${linhas}\n\nSeguem em anexo os documentos do lote${ehAssessorado ? ' e os documentos pessoais do cliente' : ''}. Pedimos que indiquem riscos, ônus e pendências que impeçam ou recomendem cautela na arrematação.\n\nFicamos no aguardo do parecer.\n\n${nomeRemetente}`;
  }
  const corpoTextoPuro = restricao ? comPerguntaRestricao(corpoTextoPuroBase) : corpoTextoPuroBase;

  // PASSO 1 — PREVIEW: mostra o rascunho e QUANTOS anexos sairiam, sem enviar nada. Sem
  // contato cadastrado, o chamador oferece um campo pra digitar (ver `emailManual` no envio).
  if (acao === 'preview') {
    // REDATOR (23/09, pedido do dono): e-mail ao leiloeiro já sai no jeito de quem envia,
    // aprendido dos envios reais dele (`email_caixa`). Falhou → texto padrão + o MOTIVO na tela.
    let redator = null;
    if (destino === 'leiloeiro' && lote) {
      const rEx = await sb(`email_caixa?enviado_por=eq.${user.id}&pasta=eq.enviados&direcao=eq.saida&assunto=like.Contato*&select=assunto,texto&order=criado_em.desc&limit=15`);
      const exemplos = rEx.ok ? await rEx.json().catch(() => []) : [];
      if (!rEx.ok) console.warn('[enviar-email-caso] exemplos do redator ilegíveis:', rEx.status);
      const rotuloVeic = veiculo ? [veiculo.marca, veiculo.modelo, veiculo.ano_fabricacao && `${veiculo.ano_fabricacao}/${veiculo.ano_modelo || veiculo.ano_fabricacao}`].filter(Boolean).join(' ') : null;
      redator = await redigirProposta({
        nome: nomeRemetente,
        exemplos,
        lote: {
          tipo: rotuloTipo, rotulo: rotuloVeic || labelLote, leiloeiro: lote.leiloeiro || loteFonte,
          link: lote.url_lote || lote.link_lote || null, cidade: lote.cidade, estado: lote.estado,
          valorMinimo: lote.valor_minimo, valorAvaliacao: lote.valor_avaliacao, resultado: lote.resultado_leilao,
          modalidade: lote.modalidade, dataLeilao: lote.data_leilao ? String(lote.data_leilao).slice(0, 10) : null,
          temDocumentos: anexosLote.length > 0,
        },
      }).catch((e) => ({ texto: null, motivo: `redator falhou: ${String(e?.message || e).slice(0, 80)}`, exemplos: 0 }));
    }
    // RELATÓRIOS DO SISTEMA para o jurídico (25/09, pedido do dono): o documental e o laudo
    // concluídos deste lote vão como anexo. A tela monta o MESMO HTML do "Baixar PDF"
    // (corpoDocumental/corpoLaudo) e devolve no envio — o servidor só entrega o resultado cru.
    let relatorios = null;
    if (destino === 'juridico' && imovel?.id) {
      const ler = async (tabela) => {
        const r = await sb(`${tabela}?imovel_id=eq.${encodeURIComponent(imovel.id)}&status=eq.concluida&select=id,result,updated_at&order=updated_at.desc&limit=1`);
        if (!r.ok) { console.warn(`[enviar-email-caso] ${tabela} ilegível:`, r.status); return null; }
        const [linha] = await r.json().catch(() => []);
        // Documental que ainda pede documento é preliminar — não vai como relatório.
        if (!linha?.result || linha.result.precisaDocumentos) return null;
        return { id: linha.id, em: linha.updated_at, result: linha.result };
      };
      const [documental, laudo] = await Promise.all([ler('analises_documental'), ler('analises_laudo')]);
      relatorios = { documental, laudo, imovel: { nome: imovel.titulo, endereco: imovel.endereco, cidade: imovel.cidade, estado: imovel.estado, tipo: imovel.tipo } };
    }
    return json({
      ok: true,
      relatorios,
      texto: redator?.texto ? (restricao ? comPerguntaRestricao(redator.texto) : redator.texto) : corpoTextoPuro,
      textoPadrao: corpoTextoPuro,
      avisoRestricao: restricao?.aviso || null,
      redator: redator ? { usado: !!redator.texto, motivo: redator.motivo, exemplos: redator.exemplos } : null,
      destinatarios,
      sugestoes: destino === 'juridico' ? await sugestoesJuridico() : [],
      destinatarioEmail: destinatarios[0] || null, // compat com a tela antiga
      contatoDisponivel: destinatarios.length > 0,
      anexosLote: anexosLote.map(a => a.nome || 'documento'),
      anexosPessoais: ehAssessorado ? docsPessoais.map(d => d.nome || 'documento') : null,
      ehAssessorado,
    });
  }

  // PASSO 2 — ENVIAR. A tela manda a lista final (`emails`: os cadastrados que a pessoa manteve +
  // os digitados na hora). Sem lista, vale o cadastro; `emailManual` é o formato antigo (1 só).
  const textoFinal = String(body?.texto || '').trim().slice(0, MAX_TEXTO_EDITADO) || corpoTextoPuro;
  const informados = [...new Set((Array.isArray(body?.emails) ? body.emails : [body?.emailManual]).map(norm).filter(e => e && RE_EMAIL.test(e)))].slice(0, MAX_DESTINATARIOS);
  if (informados.length) destinatarios = informados;
  const novos = destinatarios.filter(e => !cadastrados.has(e));
  ccList = ccList.filter(e => e && !destinatarios.includes(e));
  const destinatarioEmail = destinatarios.join(', ') || null; // auditoria/resposta: texto legível

  if (!destinatarios.length) {
    await auditar({ caso_id: casoId, imovel_id: imovelId, veiculo_id: veiculoIdDireto, destino, destinatario_email: null, enviado_por: user.id,
      anexos_lote: anexosLote.length, anexos_pessoais: docsPessoais.length, texto_enviado: null, status: 'sem_contato' });
    return json({ ok: false, semContato: true, texto: textoFinal });
  }

  // Anexos do LOTE: URL externa (S3/CDN do leiloeiro) — Resend busca direto, sem passar pelo
  // nosso servidor. Anexos PESSOAIS: bucket privado nosso — cada um assinado agora (curta
  // duração), o suficiente para o Resend buscar no ato do envio.
  const attachments = [
    ...anexosLote.map(a => { const filename = comExtensao(a.nome, a.url); return { filename, path: a.url, content_type: tipoAnexo(filename) }; }),
  ];
  // Relatórios do sistema. Só para o jurídico, no máximo 2. 12/11 (print do dono): o .html chegava ao advogado
  // como CÓDIGO-FONTE na prévia do Gmail — a tela agora converte em PDF (api/relatorio-pdf.js) e manda `pdf`
  // (base64). O .html fica só como reserva quando o PDF falhou, e a tela avisa quem enviou.
  if (destino === 'juridico' && Array.isArray(body?.relatorios)) {
    for (const rel of body.relatorios.slice(0, 2)) {
      const nome = String(rel?.nome || 'Relatorio BidPro').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120);
      const pdf = typeof rel?.pdf === 'string' ? rel.pdf.replace(/\s+/g, '') : '';
      // `JVBERi0` = "%PDF-" em base64: só entra o que é PDF de verdade; ~3 MB de arquivo no máximo.
      if (pdf && pdf.startsWith('JVBERi0') && pdf.length <= 4_100_000 && /^[A-Za-z0-9+/=]+$/.test(pdf)) {
        attachments.push({ filename: `${nome}.pdf`, content: pdf, content_type: 'application/pdf' });
        continue;
      }
      const html = String(rel?.html || '');
      if (!html.startsWith('<!DOCTYPE html>') || html.length > 1_500_000) continue;
      attachments.push({ filename: `${nome}.html`, content: base64Utf8(html), content_type: 'text/html; charset=utf-8' });
    }
  }
  for (const d of docsPessoais) {
    const link = /^https?:\/\//i.test(d.url || '') ? d.url : await assinarDocumento(d.url);
    if (link) { const filename = comExtensao(d.nome, d.url); attachments.push({ filename, path: link, content_type: tipoAnexo(filename) }); }
  }

  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#1e293b;white-space:pre-wrap;line-height:1.6">${esc(textoFinal)}
    <p style="color:#94a3b8;font-size:11px;margin-top:24px;white-space:normal">Enviado via BidPro Brasil.</p>
  </div>`;

  // DE QUEM SAI E PARA ONDE VOLTA (23/09, decisão do dono). Antes: `De: noreply@` e reply-to
  // no e-mail PESSOAL de quem enviou (o Gmail da Reimob) — a resposta do leiloeiro saía do
  // sistema. Agora: quem tem endereço da equipe (`equipe_email`, ex.: tarcisio@) envia como
  // ele mesmo, com reply-to `tarcisio+<token>@` — a resposta volta à caixa DELE, encadeada a
  // este envio. Sem endereço pessoal, sai por contato@ e a resposta cai na fila de atendimento.
  let pessoal = null;
  const rPes = await sb(`equipe_email?user_id=eq.${user.id}&select=endereco&limit=1`);
  if (rPes.ok) [pessoal] = await rPes.json().catch(() => []);
  else console.error('[enviar-email-caso] equipe_email HTTP', rPes.status, '— envia por contato@');
  const enderecoDe = pessoal?.endereco || 'contato@bidprobrasil.com.br';
  const respostaToken = pessoal ? crypto.randomUUID().replace(/-/g, '').slice(0, 24) : null;
  const replyTo = pessoal ? enderecoDe.replace('@', `+${respostaToken}@`) : enderecoDe;
  const r = await enviarEmail({
    from: `${nomeRemetente} (BidPro Brasil) <${enderecoDe}>`,
    to: destinatarios,
    cc: ccList,
    replyTo,
    subject: `${destino === 'leiloeiro' ? 'Contato' : 'Apoio jurídico'} — ${labelLote}`,
    html,
    text: textoFinal,
    attachments,
    meta: { tipo: `email_caso_${destino}`, userId: user.id },
  });

  await auditar({
    caso_id: casoId, imovel_id: imovelId, veiculo_id: veiculoIdDireto, destino, destinatario_email: destinatarioEmail, enviado_por: user.id,
    anexos_lote: anexosLote.length, anexos_pessoais: docsPessoais.length, texto_enviado: textoFinal,
    resend_id: r.ok ? (r.id || null) : null, status: r.ok ? 'enviado' : 'falha',
  });

  // Caixa de e-mail da equipe (/atendimento → E-mail → Enviados, 23/09): o envio feito do
  // caso/lote também aparece lá, junto com o resto do que a equipe manda. Histórico, não
  // envio — falha aqui só loga (o e-mail já saiu e `caso_emails_enviados` já auditou).
  if (r.ok) {
    try {
      const rc = await sb('email_caixa', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({
        direcao: 'saida', pasta: 'enviados', caixa: enderecoDe, dono: pessoal ? user.id : null,
        ...(casoDaCaixa ? { caso_id: casoDaCaixa } : {}),
        de_email: enderecoDe, de_nome: nomeRemetente, resposta_token: respostaToken,
        para: destinatarios, cc: ccList,
        assunto: `${destino === 'leiloeiro' ? 'Contato' : 'Apoio jurídico'} — ${labelLote}`.slice(0, 500),
        texto: textoFinal, html, resend_email_id: r.id || null, lido: true, enviado_por: user.id,
        // 16/10: o que FOI de fato (o servidor baixa cada anexo; o que não baixou fica de fora e é dito).
        anexos: attachments.map((a, i) => ({ nome: a.filename, enviado: r.anexos_status?.[i]?.enviado !== false,
          ...(r.anexos_status?.[i]?.enviado === false ? { motivo: r.anexos_status[i].motivo } : {}) })),
      }) });
      if (!rc.ok) console.error('[enviar-email-caso] registro na caixa HTTP', rc.status);
    } catch (e) { console.error('[enviar-email-caso] registro na caixa falhou:', String(e?.message || e)); }
  }

  // ENDEREÇO QUE JÁ DEVOLVEU E-MAIL (01/10, dono viu só "suprimido"): o helper barra quem deu
  // bounce permanente/reclamação. A decisão está certa — reenviar não chegaria —, mas a mensagem
  // precisa dizer o que fazer: trocar o endereço, não tentar de novo.
  if (!r.ok && r.suprimido) { const sugestoes = await contatosAlternativos(destinatarios); return json({ error: mensagemBloqueio(sugestoes), motivo: 'destinatario_suprimido', sugestoes, texto: textoFinal }, 422); }
  if (!r.ok) return json({ error: 'Não foi possível enviar o e-mail agora: ' + (r.error || 'falha desconhecida'), texto: textoFinal }, 502);

  // Só grava o contato novo DEPOIS de confirmar que o envio deu certo — um e-mail digitado
  // errado (que o Resend recusou) não pode virar cadastro permanente.
  // Leiloeiro tem UM contato por fonte (upsert): só grava se não havia nenhum.
  // Jurídico NÃO grava mais (13/11, dono): o digitado na hora virava destinatário GLOBAL e passava a
  // ir pré-marcado em TODO envio ao jurídico — foi assim que a Goldstone (não é escritório jurídico)
  // recebeu o "Apoio jurídico" de Capão da Canoa junto com a Cajado de Menezes. O digitado vale só
  // para este envio e volta como SUGESTÃO ao digitar (histórico); fixar escritório é no cadastro.
  const aSalvar = destino === 'leiloeiro' ? (cadastrados.size ? [] : novos.slice(0, 1)) : [];
  for (const e of aSalvar) await salvarContato(destino, e, { fonte: loteFonte, leiloeiro: lote?.leiloeiro || null, advogadoId: caso?.advogado_id, nomeRemetente });

  const naoEnviados = (r.anexos_status || []).filter(s => s.enviado === false);
  return json({ ok: true, destinatario: destinatarioEmail, anexos: attachments.length - naoEnviados.length, anexosNaoEnviados: naoEnviados,
    ...(naoEnviados.length ? { aviso: `E-mail enviado SEM ${naoEnviados.length === 1 ? 'este anexo' : 'estes anexos'}: ${naoEnviados.map(s => `${s.nome} (${s.motivo})`).join('; ')}. Reenvie o documento por outro meio ou anexe o arquivo à mão.` } : {}),
    contatoSalvo: aSalvar.length > 0, contatosSalvos: aSalvar.length });
}
