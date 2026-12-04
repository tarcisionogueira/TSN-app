// CONTATO DO RESPONSÁVEL PELO LOTE, lido da PÁGINA do lote (30/09).
//
// Por que existe: em plataforma MULTI-TENANT (Superbid) quem vende não é "a Superbid" — cada
// evento tem um ORGANIZADOR próprio (ex.: "SOLD MAISATIVO", atendimento.infraenergia@superbid.net),
// e o contato genérico da fonte é o destinatário ERRADO. Medido no mesmo dia: a proposta de
// 24/09 de um lote da AZ LEILÕES saiu para o e-mail de outro leiloeiro. O caminho manual que o
// dono segue na tela é "página do lote → Dúvidas e contato → Sobre o evento"; o dado está no
// `__NEXT_DATA__` da mesma página: `eventDetails.events[id = auction.id]` → `managerName` e
// `ticker` ("telefone :: e-mail :: whatsapp :: ...").
//
// A Superbid devolve 403 à Vercel e 200 ao banco (medido 30/09) → leitura VIA BANCO
// (pagina_pedir/pagina_ler, só service_role), o mesmo par de RPCs do motor de coleta.
// Nunca lança: devolve { contato | null, motivo } — "não achei" e "não consegui ler" saem com
// motivos distintos, para a tela não dizer "sem contato cadastrado" quando a leitura falhou.

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;

function rpc(nome, args) {
  return fetch(`${SUPABASE_URL}/rest/v1/rpc/${nome}`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
}

// Nunca lança; { html } ou { html: null, motivo }. `json: true` usa json_pedir (Accept JSON — a API
// do painel da Superbid responde 406 ao Accept HTML de pagina_pedir; 10/10).
export async function paginaViaBanco(url, deadline, { json = false } = {}) {
  const pedir = json ? 'json_pedir' : 'pagina_pedir';
  try {
    const rp = await rpc(pedir, { p_url: url });
    if (!rp.ok) return { html: null, motivo: `${pedir} HTTP ${rp.status}` };
    const id = await rp.json();
    while (Date.now() < deadline - 1000) {
      await new Promise((ok) => setTimeout(ok, 1000));
      const rl = await rpc('pagina_ler', { p_id: id });
      if (!rl.ok) return { html: null, motivo: `pagina_ler HTTP ${rl.status}` };
      const [row] = await rl.json();
      if (!row?.pronto) continue;
      return row.status >= 200 && row.status < 300 && row.conteudo ? { html: row.conteudo } : { html: null, motivo: row.erro || `HTTP ${row.status}` };
    }
    return { html: null, motivo: 'sem resposta no prazo' };
  } catch (e) { return { html: null, motivo: String(e?.message || e).slice(0, 60) }; }
}

const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const RE_FONE = /\+?\d[\d\s().-]{7,}\d/;

// Puro (testável): extrai o organizador do evento `auctionId` do HTML da oferta Superbid.
export function contatoDoEventoSuperbid(html, auctionId) {
  const m = String(html || '').match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return { contato: null, motivo: 'página sem __NEXT_DATA__ (estrutura mudou?)' };
  let dados;
  try { dados = JSON.parse(m[1]); } catch { return { contato: null, motivo: '__NEXT_DATA__ ilegível' }; }
  const alvo = String(auctionId || '');
  // O evento (ticker + managerName) e, quando houver, os `internalParameters` de uma oferta do
  // MESMO evento (contactEmailAddress/Phone/Whatsapp — medido 30/09: a oferta aberta não os
  // traz, as ofertas relacionadas do mesmo evento sim). Nunca de outro evento.
  let evento = null, params = null;
  const visitar = (o, prof = 0) => {
    if (!o || typeof o !== 'object' || prof > 30) return;
    if (!Array.isArray(o)) {
      if (!evento && ('ticker' in o || 'managerName' in o) && String(o.id) === alvo) evento = o;
      const ip = o.internalParameters;
      if (!params && ip && typeof ip === 'object' && !Array.isArray(ip) && ip.contactEmailAddress && String(o.auction?.id ?? '') === alvo) params = ip;
    }
    for (const v of Object.values(o)) visitar(v, prof + 1);
  };
  visitar(dados);
  if (!evento && !params) return { contato: null, motivo: `evento ${alvo || '(sem id)'} não encontrado na página` };
  evento = evento || {}; params = params || {};

  const partes = String(evento.ticker || '').split('::').map((s) => s.trim()).filter(Boolean);
  const email = (params.contactEmailAddress || partes.find((p) => RE_EMAIL.test(p)) || '').match(RE_EMAIL)?.[0] || null;
  const telefone = params.contactPhoneNumber || partes.find((p) => !RE_EMAIL.test(p) && RE_FONE.test(p)) || null;
  const whatsapp = params.contactWhatsappNumber || partes.filter((p) => !RE_EMAIL.test(p) && RE_FONE.test(p))[1] || null;
  return {
    contato: {
      email, telefone, whatsapp,
      organizador: evento.managerName || null,
      evento: evento.desc || null,
      caminho: 'Superbid → página do lote → "Dúvidas e contato" → "Sobre o evento" (organizador do evento)',
    },
    motivo: email ? null : 'evento sem e-mail publicado',
  };
}

// Só as fontes em que o contato é POR EVENTO na página; as demais usam o cadastro.
export function fonteComContatoNaPagina(fonte) {
  return /^SUPERBID$/i.test(String(fonte || ''));
}

// Id do EVENTO a partir da própria página da oferta (13/10): imóvel da Superbid não guarda `raw` — mas
// `offerDetails.offers[id = <id da URL>].auction.id` está no __NEXT_DATA__ da mesma página.
export function eventoDaOferta(html, linkLote) {
  const oferta = (String(linkLote || '').match(/\/oferta\/(\d+)/) || [])[1];
  const m = String(html || '').match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!oferta || !m) return null;
  let dados; try { dados = JSON.parse(m[1]); } catch { return null; } // JSON ilegível = "não sei o evento"
  let achado = null;
  const visitar = (o, prof = 0) => {
    if (achado || !o || typeof o !== 'object' || prof > 30) return;
    if (!Array.isArray(o) && String(o.id) === oferta && o.auction?.id != null) { achado = String(o.auction.id); return; }
    for (const v of Object.values(o)) visitar(v, prof + 1);
  };
  visitar(dados);
  return achado;
}

export async function contatoDaPaginaDoLote({ fonte, linkLote, auctionId }, deadline = Date.now() + 15000) {
  if (!fonteComContatoNaPagina(fonte)) return { contato: null, motivo: 'fonte sem contato por evento' };
  if (!/^https?:\/\//i.test(String(linkLote || ''))) return { contato: null, motivo: 'lote sem link' };
  const b = await paginaViaBanco(linkLote, deadline);
  if (!b.html) return { contato: null, motivo: `página do lote indisponível (${b.motivo})` };
  const evento = auctionId || eventoDaOferta(b.html, linkLote);
  if (!evento) return { contato: null, motivo: 'id do evento não encontrado (nem no lote nem na página da oferta)' };
  return contatoDoEventoSuperbid(b.html, evento);
}

// IMÓVEL da Superbid (13/10): 762 dos 1.245 ativos são de OUTROS leiloeiros dentro da plataforma (KRON,
// Camila Presotto, André Luiz…) e o cadastro devolvia para eles o SAC da SOLD (imoveis.sac). Organizador
// do evento quando a página o publica; senão `null` e o chamador segue no cadastro — que, para imóvel,
// é o SAC de imóveis da própria Superbid (ele atende imóvel; só não atende veículo).
export async function contatoImovelSuperbid({ linkLote }, deadline = Date.now() + 12000) {
  const r = await contatoDaPaginaDoLote({ fonte: 'SUPERBID', linkLote }, deadline);
  return r.contato?.email ? { contato: r.contato, motivo: null } : { contato: null, motivo: r.motivo };
}

// CANAL COMERCIAL DA SUPERBID (30/09): o atendimento do próprio site (chat "Yara", lote 5013583)
// indicou este e-mail para propostas e dúvidas de lote que não sejam de imóveis.
export const SUPERBID_COMERCIAL = 'contato.comercial@sbwebservices.net';

export const ehEmailDeImoveisSuperbid = (email) => /^(imoveis|imovel|realestate|real\.estate)[._-]?[a-z]*@superbid\.net$/i.test(String(email || '').trim());

// VEÍCULO da Superbid → organizador do EVENTO (com cópia ao comercial); sem ele, o comercial.
// NUNCA o cadastro da fonte: ali mora `imoveis.sac@superbid.net` (o SAC de IMÓVEIS da SOLD), e em
// 13/10 ele respondeu aos contatos de FIAT e MITSUBISHI "somos do setor de imóveis, não
// conseguimos verificar outros segmentos". Os dois pedidos ficaram 3 dias parados no setor errado.
// Mesmo contrato do resto do arquivo: { contato, motivo }, nunca lança.
export async function contatoVeiculoSuperbid({ linkLote, auctionId }, deadline = Date.now() + 12000) {
  const r = await contatoDaPaginaDoLote({ fonte: 'SUPERBID', linkLote, auctionId }, deadline);
  // E-mail de IMÓVEIS publicado no PRÓPRIO evento de veículo (13/10, oferta 5042728, FIAT: o ticker
  // do evento da SOLD MAISATIVO traz imoveis.sac@superbid.net) — o organizador reaproveita o SAC de
  // imóveis, que não atende veículo. Não vale: cai no comercial, dizendo por quê.
  const deImoveis = ehEmailDeImoveisSuperbid(r.contato?.email);
  if (r.contato?.email && !deImoveis) return { contato: { ...r.contato, cc: SUPERBID_COMERCIAL }, motivo: null };
  const porque = deImoveis ? `o evento publica ${r.contato.email}, que é o SAC de IMÓVEIS e não atende veículo`
    : `organizador do evento não encontrado na página (${r.motivo || 'sem e-mail'})`;
  return {
    contato: { ...(r.contato || {}), email: SUPERBID_COMERCIAL, cc: undefined, organizador: 'Superbid — comercial (plataforma)',
      caminho: `${porque[0].toUpperCase()}${porque.slice(1)}; canal comercial indicado pelo atendimento da Superbid.` },
    motivo: null,
  };
}

// COMPREI (PGFN) — 04/12: a venda direta da PGFN não tem leiloeiro na FONTE, mas cada anúncio tem um CORRETOR/LEILOEIRO
// CREDENCIADO (nomeCorretor, emailVendedor, telefoneCorretor, juntaLeiloeiro) na API pública `/anuncio/visitar/{id}`.
// É a ele que se pede a matrícula: o e-mail do credor (atendimento.prfnXregiao@pgfn.gov.br) não responde pedido de
// documento (Copacabana: 29 dias sem resposta). O Comprei não publica arquivo sem login (recon 08/10).
// Devolve { contato } | { contato: null, motivo, semCorretor } — "anúncio sem corretor" ≠ "não consegui ler".
export async function contatoCorretorComprei({ linkLote }, deadline = Date.now() + 12000) {
  const id = (String(linkLote || '').match(/comprei\.pgfn\.gov\.br\/anuncio\/detalhe\/(\d+)/i) || [])[1];
  if (!id) return { contato: null, motivo: 'lote sem id de anúncio do Comprei' };
  const b = await paginaViaBanco(`https://comprei.pgfn.gov.br/gateway/anuncio/visitar/${id}`, deadline, { json: true });
  if (!b.html) return { contato: null, motivo: `anúncio do Comprei indisponível (${b.motivo})` };
  let j; try { j = JSON.parse(b.html); } catch { return { contato: null, motivo: 'anúncio do Comprei ilegível (JSON)' }; }
  const email = String(j?.emailVendedor || '').trim().toLowerCase();
  if (!j?.nomeCorretor || !RE_EMAIL.test(email) || /\.gov\.br$/.test(email)) return { contato: null, motivo: 'anúncio sem corretor credenciado', semCorretor: true };
  return { contato: { email, nome: String(j.nomeCorretor).trim(), telefone: String(j.telefoneCorretor || '').replace(/\D/g, '') || null, junta: String(j.juntaLeiloeiro || '').trim() || null }, motivo: null };
}
