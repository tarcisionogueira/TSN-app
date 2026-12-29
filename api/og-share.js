/**
 * PREVIEW RICO de links compartilhados (WhatsApp/Telegram/redes) — pedido do dono 30/07:
 * "aparece o mesmo layout/texto independente do que eu compartilhe".
 * CAUSA: o app é SPA com HashRouter (/#/rota) e os robôs de preview NÃO leem nada após o
 * "#" — todo link caía no OG genérico do index.html. SOLUÇÃO: rotas SEM hash (rewrites no
 * vercel.json → este endpoint) que servem og:title/description/image ESPECÍFICOS e
 * redirecionam o humano para a rota real.
 *
 * ⚠️ O REDIRECIONAMENTO É SÓ POR JAVASCRIPT — o `<meta http-equiv="refresh">` foi REMOVIDO em
 * 28/08. Ele estava aqui na premissa de que "o robô não segue, a pessoa sim", e a premissa é
 * falsa: o crawler do Facebook/WhatsApp SEGUE meta refresh. Resultado: ele lia estas tags,
 * era mandado para `/#/live/...`, caía no `index.html` e mostrava o cartão GENÉRICO do site —
 * exatamente o defeito que este arquivo existe para consertar, cometido pelo próprio conserto.
 * Medido em 28/08: a página servia o cartão certo (conferido no ar) e o WhatsApp mostrava o
 * genérico. Robô não executa JavaScript, então o `location.replace` abaixo leva a PESSOA e
 * deixa o robô com as tags. Sem JS (raro), o link "continuar" no corpo resolve.
 *
 * ⚠️ 21/09 — O REDIRECIONAMENTO FICOU MUDO PARA HUMANOS TAMBÉM, e por um motivo diferente do
 * de cima: o script vivia INLINE, e a CSP global (vercel.json) só libera inline com hash
 * exato — os 3 hashes fixos são do index.html; o conteúdo daqui muda a cada request (token
 * diferente), nunca bate hash nenhum, e o navegador bloqueia a execução em silêncio. O visitante
 * ficava preso em "Redirecionando…", só o link manual "continuar" funcionando — em qualquer link
 * compartilhado (contrato, testemunha, imóvel, curso/ebook, aula, indicação), achado ao vivo no
 * link de assinatura de contrato recém-gerado. Movido para `api/og-redirect.js`, servido como
 * ARQUIVO (`script-src 'self'` já cobre, sem precisar de hash).
 *   /c/<token>    → "Assinatura de documento" + título do contrato (destino /#/c/<token>)
 *   /t/<token>    → assinatura da TESTEMUNHA                        (destino /#/t/<token>)
 *   /i/<id>       → imóvel: título, cidade/UF, lance e FOTO         (destino /#/imovel/<id>)
 *   /p/curso/<id> · /p/ebook/<id> → nome/descrição do produto       (destino /#/p/...)
 *   /aula/<slug>  → aula ao vivo: título, data/hora e capa           (destino /#/live/<slug>)
 *   /r/<codigo>   → link CURTO de indicação do parceiro    (destino /#/calculadora?ref=<codigo>)
 * PRIVACIDADE: nunca expõe nome/CPF/e-mail/conteúdo — só o TÍTULO do documento (quem tem o
 * link já abre o documento; o preview não vaza nada além do título).
 */
export const config = { runtime: 'nodejs', maxDuration: 10 };

import { CURSOS, EBOOKS } from '../src/data/cursos.js';
import { lanceVitrine } from './_lance-vitrine.js';
import { fotoServivel } from './_foto-hotlink.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const SITE = 'https://www.bidprobrasil.com.br';
const OG_PADRAO = {
  titulo: 'BidPro Brasil — Leilões de imóveis com inteligência e segurança',
  desc: 'Imóveis de leilão em todo o Brasil com até 50% abaixo do mercado. Análise jurídica e de viabilidade por IA + assessoria para arrematar com segurança.',
  img: `${SITE}/og-image.jpg`,
};

const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmtBRL = (v) => (Number(v) > 0 ? `R$ ${Math.round(Number(v)).toLocaleString('pt-BR')}` : null);
async function sb(path) {
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
      signal: AbortSignal.timeout(4000),
    });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/** A turma que está aberta agora, ou null. */
export const turmaAberta = (ofertas, agora = Date.now()) => (ofertas || []).find((o) => /^TURMA-/.test(o?.codigo || '')
  && (!o.abre_em || Date.parse(o.abre_em) <= agora) && (!o.fecha_em || Date.parse(o.fecha_em) > agora)) || null;

export default async function handler(req, res) {
  const u = new URL(req.url, 'http://localhost');
  const tipo = u.searchParams.get('tipo') || '';
  const id = String(u.searchParams.get('id') || '').slice(0, 80);
  const idOk = /^[\w-]+$/.test(id);
  let titulo = OG_PADRAO.titulo, desc = OG_PADRAO.desc, img = OG_PADRAO.img, destino = '/#/';
  try {
    if (tipo === 'contrato' && idOk) {
      destino = `/#/c/${id}`;
      titulo = 'Assinatura de documento — BidPro Brasil';
      desc = 'Você recebeu um documento para leitura e assinatura eletrônica. Abra o link para assinar com segurança.';
      const rows = await sb(`contratos_link?token=eq.${encodeURIComponent(id)}&select=titulo`);
      if (rows?.[0]?.titulo) titulo = `Assinatura de documento: ${rows[0].titulo} — BidPro Brasil`;
    } else if (tipo === 'testemunha' && idOk) {
      destino = `/#/t/${id}`;
      titulo = 'Assinatura de testemunha — BidPro Brasil';
      desc = 'Você foi indicado(a) como testemunha de um documento. Abra o link para preencher seus dados e assinar.';
    } else if (tipo === 'imovel' && idOk) {
      // VISITANTE VAI PARA A PÁGINA PÚBLICA DO LOTE, não para o teaser (14/08, pedido do dono).
      // O botão Compartilhar existe para mostrar um imóvel a quem NÃO é da plataforma, e o
      // teaser (`ImovelGate`) dava menos do que a página pública `/leilao/:id` — que é
      // renderizada no servidor, abre sem JS, tem a ficha completa, a descrição do lote e o
      // convite de cadastro. Quem JÁ tem conta continua indo direto para a tela do app.
      // A escolha é feita no NAVEGADOR (script abaixo): a sessão do Supabase mora no
      // localStorage, então o servidor não tem como saber quem está logado — e um redirect
      // server-side erraria com metade das pessoas.
      destino = `/leilao/${id}`;
      titulo = 'Imóvel em leilão — BidPro Brasil';
      // A descrição do preview é a VITRINE do botão Compartilhar: é o que a pessoa de fora vê
      // no WhatsApp antes de decidir se abre. Área, desconto e data da praça entram porque são
      // o que faz alguém clicar, custam ZERO (a mesma leitura de sempre, um campo a mais no
      // select) e já são públicos na página `/leilao/:id` deste mesmo lote desde 02/08 —
      // nenhuma exposição nova. Endereço, edital, matrícula e análise seguem fora, como manda
      // a decisão de 08/08. (14/08, pedido do dono.)
      const rows = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(id)}&select=titulo,cidade,estado,bairro,area_m2,valor_minimo,valor_minimo_2,valor_avaliacao,data_leilao,data_leilao_2,link_foto`);
      const im = rows?.[0];
      if (im) {
        titulo = `${im.titulo || 'Imóvel em leilão'} — BidPro Brasil`;
        // ORDEM É COMERCIAL, NÃO ALFABÉTICA (09/09, pedido do dono: "isso dá atratividade
        // comercial para ofertar"). O WhatsApp corta a descrição do cartão por volta de
        // 100-120 caracteres no celular, e a versão anterior abria por bairro/cidade e área —
        // então o DESCONTO, que é o gancho, e os dois valores caíam justamente na parte
        // cortada. Aqui o que decide o clique vem primeiro: desconto → lance → avaliação →
        // onde. Área e data da praça continuam, no fim, para quem abre o cartão inteiro.
        const partes = [];
        const v = lanceVitrine(im);
        if (v.desconto > 0) partes.push(`${v.desconto}% abaixo da avaliação`);
        const lance = fmtBRL(v.valor);
        if (lance) partes.push(`${v.ehSegunda ? '2ª praça' : 'lance'} ${lance}`);
        const aval = fmtBRL(v.avalUtil); if (aval) partes.push(`avaliação ${aval}`);
        const ondeE = [im.bairro, im.cidade].filter(Boolean).join(', ');
        if (ondeE) partes.push(`${ondeE}${im.estado ? '/' + im.estado : ''}`);
        if (Number(im.area_m2) > 0) partes.push(`${Math.round(im.area_m2)} m²`);
        const praca = String(v.data || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (praca) partes.push(`praça ${praca[3]}/${praca[2]}`);
        desc = partes.length ? partes.join(' · ') : 'Imóvel em leilão com análise de viabilidade no BidPro Brasil.';
        if (/^https?:\/\//.test(im.link_foto || '')) img = fotoServivel(im.link_foto, 'https://www.bidprobrasil.com.br'); // CDN com hotlink protegido → proxy
      }
    } else if (tipo === 'veiculo' && /^[A-Za-z0-9_-]{32}$/.test(id)) {
      // LINK DE COMPARTILHAMENTO DO VEÍCULO (09/12, pedido do dono: "os links que compartilho não
      // aparecem a descrição do lote nem a foto"). O botão gerava `/#/v/<token>` e o robô do
      // WhatsApp não lê nada depois do "#": todo veículo saía com o cartão genérico do site.
      // O cartão segue a regra da tela compartilhada (api/veiculo-compartilhado.js): nada que leve
      // ao leiloeiro. Por isso o TÍTULO é marca + modelo + ano, nunca o `titulo` cru — ele traz
      // "Placa FINAL 6 (GO), CH.:" (medido no Polo de 09/12). Só lê: não conta acesso (o robô
      // abriria o contador antes de a pessoa abrir o link). Link vencido = cartão genérico.
      destino = `/#/v/${id}`;
      titulo = 'Veículo em leilão — BidPro Brasil';
      const [c] = (await sb(`veiculo_compartilhamento?token=eq.${id}&expira_em=gt.${new Date().toISOString()}&select=veiculo_id&limit=1`)) || [];
      const rows = c ? await sb(`veiculos_leilao?id=eq.${c.veiculo_id}&select=marca,modelo,titulo,ano_fabricacao,ano_modelo,km,valor_minimo,valor_avaliacao,valor_fipe,cidade,estado,data_leilao,fotos,sinistro,is_sucata&limit=1`) : null;
      const v = rows?.[0];
      if (v) {
        const nome = v.modelo
          ? [v.marca, v.modelo].filter(Boolean).join(' ')
          : (String(v.titulo || '').replace(/\s*[-–,]?\s*(ANO\s*:|ANO\s+\d{4}|PLACA\b|CHASSI\b|CH\.).*$/i, '').trim() || v.marca || 'Veículo');
        const ano = v.ano_fabricacao && v.ano_modelo && v.ano_fabricacao !== v.ano_modelo
          ? `${v.ano_fabricacao}/${v.ano_modelo}` : (v.ano_modelo || v.ano_fabricacao || '');
        titulo = `${nome}${ano ? ' ' + ano : ''} em leilão — BidPro Brasil`;
        // Mesma ordem comercial do imóvel: o gancho primeiro (o WhatsApp corta em ~110 caracteres).
        const partes = [];
        const lance = Number(v.valor_minimo) > 0 ? Number(v.valor_minimo) : null;
        const ref = Number(v.valor_fipe) > 0 ? { v: Number(v.valor_fipe), rot: 'FIPE' }
          : Number(v.valor_avaliacao) > 0 ? { v: Number(v.valor_avaliacao), rot: 'avaliação' } : null;
        if (lance && ref && lance < ref.v) partes.push(`${Math.round((1 - lance / ref.v) * 100)}% abaixo da ${ref.rot}`);
        if (lance) partes.push(`lance ${fmtBRL(lance)}`);
        if (ref) partes.push(`${ref.rot} ${fmtBRL(ref.v)}`);
        if (v.cidade) partes.push(`${v.cidade}${v.estado ? '/' + v.estado : ''}`);
        if (Number(v.km) > 0) partes.push(`${Math.round(v.km).toLocaleString('pt-BR')} km`);
        if (v.is_sucata) partes.push('sucata');
        else if (v.sinistro) partes.push('sinistro');
        const t = Date.parse(v.data_leilao || '');
        if (Number.isFinite(t)) {
          partes.push(`leilão ${new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(t)}`);
        }
        desc = partes.length ? partes.join(' · ') : 'Veículo em leilão com análise do BidPro Brasil.';
        const foto = (Array.isArray(v.fotos) ? v.fotos : []).find((f) => /^https?:\/\//.test(String(f || '')));
        if (foto) img = fotoServivel(foto, SITE); // CDN com hotlink protegido → proxy
      }
    } else if ((tipo === 'curso' || tipo === 'ebook') && idOk) {
      destino = `/#/p/${tipo}/${id}`;
      const rot = tipo === 'curso' ? 'Curso' : 'E-book';
      // Link do atendimento que já circula (utm_content=curso, sem código) leva à TURMA aberta (29/12, dono). O link da
      // oferta normal sai com `curso_normal`. Sem turma aberta, abre a página normal.
      const q = u.searchParams;
      if (tipo === 'curso' && !q.get('oferta') && q.get('utm_medium') === 'atendimento' && q.get('utm_content') === 'curso' && /^[0-9a-f-]{36}$/i.test(id)) {
        const ofs = await sb(`produto_oferta_campanha?produto_id=eq.${id}&ativo=eq.true&codigo=like.TURMA-*&select=codigo,abre_em,fecha_em`);
        if (!ofs) console.error('[og-share] turma ilegivel: o link sai com a oferta normal');
        const o = turmaAberta(ofs);
        if (o) u.searchParams.set('oferta', o.codigo);
      }
      // O catálogo de verdade está no banco (22/12): sem isto o link do parceiro saía no WhatsApp só como "Curso", sem
      // nome nem capa. A lista fixa fica de reserva.
      const rows = /^[0-9a-f-]{36}$/i.test(id)
        ? await sb(tipo === 'curso' ? `cursos_admin?id=eq.${id}&ativo=eq.true&select=id,titulo,subtitulo,capa_url` : `ebooks_admin?id=eq.${id}&ativo=eq.true&select=id,titulo,descricao,capa_url`)
        : null;
      const p = rows?.[0] || (tipo === 'curso' ? CURSOS : EBOOKS || []).find((x) => String(x.id) === id);
      if (/^https?:\/\//.test(p?.capa_url || '')) img = p.capa_url;
      titulo = p ? `${/^Revista /.test(p.titulo) ? '' : `${rot}: `}${p.titulo} — BidPro Brasil` : `${rot} — BidPro Brasil`;
      desc = String(p?.descricao || p?.subtitulo || 'Conteúdo educacional sobre leilões de imóveis, do BidPro Brasil.').slice(0, 200);
    } else if (tipo === 'convite' && idOk) {
      // LINK CURTO DE INDICAÇÃO. `/r/<codigo>` existia no `vercel.json` apontando para o
      // `index.html`, e o comentário da Calculadora dizia "api/r.js + rewrite" — só que
      // `api/r.js` NUNCA existiu. Consequência muito pior que o cartão feio: o código do
      // parceiro vai no CAMINHO (`/r/C39C0C`) e a captura só lê `?ref=` (AuthContext), então
      // o visitante caía na home SEM indicação nenhuma e, 24h depois, o cron de upline padrão
      // adotava a conta para o dono. O parceiro perdia a comissão em silêncio.
      // Aqui o link vira o que sempre prometeu ser: cartão próprio + destino com o `?ref=`.
      destino = `/#/calculadora?ref=${encodeURIComponent(id)}`;
      titulo = 'Imóveis de leilão com análise de viabilidade — BidPro Brasil';
      desc = 'Acervo nacional de leilões, simulador de arrematação e relatório de viabilidade por IA. Você foi convidado: crie sua conta pelo link.';
      // Sem o NOME de quem indicou, de propósito: a regra de privacidade no topo deste arquivo
      // vale para o cartão inteiro, e o código do parceiro já viaja na URL.
    } else if (tipo === 'live' && idOk) {
      // AULA AO VIVO — a peça de captação da campanha. O link que o dono divulga é
      // `/#/live/<slug>`, e robô de preview NÃO lê nada depois do "#": WhatsApp, Instagram e
      // Telegram mostravam o cartão genérico do site em cima de um convite com data e hora.
      // Numa campanha cujo principal meio de distribuição é alguém REPASSAR o link, o cartão
      // é o que decide o clique de quem recebe.
      destino = `/#/live/${id}`;
      const rows = await sb(`eventos_live?slug=eq.${encodeURIComponent(id)}&ativo=eq.true&select=titulo,subtitulo,descricao,data_hora,capa_url,apresentador,recorrencia,recorrencia_dia,recorrencia_hora`);
      const ev = rows?.[0];
      if (ev) {
        // A hora vai no fuso da AULA, não em UTC. `data_hora` é timestamptz: imprimir sem
        // fuso mostraria 22h numa aula que começa 19h — o erro que mais estraga convite.
        const TZ = 'America/Bahia';
        const dia = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' });
        const hr = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
        const t = ev.data_hora ? Date.parse(ev.data_hora) : NaN;
        const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
        // Data já passada numa aula SEMANAL vira "toda quarta, às 19h": anunciar a data morta
        // seria pior que não ter cartão — o convite diria, com todas as letras, que o evento
        // já aconteceu. Sem recorrência, mantém a data (é uma aula única que de fato passou,
        // e inventar "em breve" seria pior).
        const passou = Number.isFinite(t) && t < Date.now();
        const semanal = ev.recorrencia === 'semanal' && ev.recorrencia_dia != null;
        const quando = (passou && semanal)
          ? `toda ${DIAS[ev.recorrencia_dia]}, às ${ev.recorrencia_hora ?? 19}h`
          : (Number.isFinite(t) ? `${dia.format(t)} às ${hr.format(t).replace(':00', 'h').replace(':', 'h')}` : null);
        // "…, ao vivo — ao vivo, 02/09" foi o que saiu no primeiro teste: o título DESTE evento
        // já termina em "ao vivo". Se o título da aula já diz, o cartão só acrescenta o quando.
        const base0 = String(ev.titulo || 'Aula ao vivo').trim();
        const jaDizAoVivo = /ao vivo/i.test(base0);
        titulo = quando
          ? `${base0} — ${jaDizAoVivo ? '' : 'ao vivo, '}${quando}`
          : (jaDizAoVivo ? base0 : `${base0} — ao vivo`);
        const base = String(ev.subtitulo || ev.descricao || '').replace(/\s+/g, ' ').trim();
        desc = [base.slice(0, 150), `Gratuita e ao vivo${ev.apresentador ? ` com ${ev.apresentador}` : ''}. Inscreva-se pelo link.`]
          .filter(Boolean).join(' · ');
        if (/^https?:\/\//.test(ev.capa_url || '')) img = ev.capa_url;
      } else {
        titulo = 'Aula ao vivo — BidPro Brasil';
        desc = 'Aula gratuita e ao vivo sobre como encontrar e avaliar um imóvel de leilão. Inscreva-se pelo link.';
      }
    }
  } catch { /* preview best-effort: cai no padrão */ }

  // ── A ATRIBUIÇÃO TEM QUE SOBREVIVER AO REDIRECIONAMENTO (28/08) ─────────────────────────
  // Estas rotas existem para serem ANUNCIADAS (`/aula/<slug>` é a landing da campanha,
  // `/r/<codigo>` é o link do parceiro), e o redirecionamento jogava fora a query inteira:
  // um clique em `/aula/leilao-ao-vivo?utm_source=openai&utm_campaign=…` chegava ao app SEM
  // utm nenhum. O anúncio seria pago e a origem, desconhecida — o mesmo buraco que fez 10 de
  // 17 cadastros aparecerem como "indicado pelo dono" em 11/08.
  // `capturarMarketing` lê os parâmetros ANTES ou DEPOIS do "#", então basta repassá-los.
  const repassa = new URLSearchParams(u.search);
  // Internos, não são do anunciante: `tipo`/`id` são nossos, e o Vercel ainda ACRESCENTA o
  // parâmetro nomeado do rewrite (`/aula/:slug` manda `slug=…` junto; `/r/:codigo`, `codigo=…`)
  // — visto no primeiro teste em produção, sujando a URL final do visitante. `_vercel_share` é
  // do preview protegido e também não pertence ao destino.
  for (const k of ['tipo', 'id', 'slug', 'codigo', 'token', '_vercel_share']) repassa.delete(k);
  const extraQs = repassa.toString();
  if (extraQs) destino += (destino.includes('?') ? '&' : '?') + extraQs;

  const pathPub = tipo === 'contrato' ? `/c/${id}` : tipo === 'testemunha' ? `/t/${id}`
    : tipo === 'imovel' ? `/i/${id}` : (tipo === 'curso' || tipo === 'ebook') ? `/p/${tipo}/${id}`
    : tipo === 'live' ? `/aula/${id}` : tipo === 'convite' ? `/r/${id}` : tipo === 'veiculo' ? `/v/${id}` : '/';
  const html = `<!doctype html><html lang="pt-BR"><head>
<meta charset="utf-8"/>
<title>${esc(titulo)}</title>
<meta property="og:type" content="website"/>
<meta property="og:site_name" content="BidPro Brasil"/>
<meta property="og:title" content="${esc(titulo)}"/>
<meta property="og:description" content="${esc(desc)}"/>
<meta property="og:image" content="${esc(img)}"/>
<meta property="og:url" content="${esc(SITE + pathPub)}"/>
<meta name="twitter:card" content="summary_large_image"/>
<meta name="twitter:title" content="${esc(titulo)}"/>
<meta name="twitter:description" content="${esc(desc)}"/>
<meta name="twitter:image" content="${esc(img)}"/>
<meta name="robots" content="noindex"/>
<script src="/api/og-redirect.js?${
  // Quem tem sessão válida do Supabase (chave sb-<ref>-auth-token no localStorage) vai para a
  // tela COMPLETA do app; os demais para a página pública do lote. Sessão EXPIRADA conta como
  // visitante — mandar para o app só para cair no teaser é um passo a mais sem nada em troca.
  // Script EXTERNO de propósito (21/09) — ver comentário no topo do arquivo.
  new URLSearchParams({ publico: destino, ...(tipo === 'imovel' && idOk ? { app: `/#/imovel/${id}` } : {}) }).toString()
}"></script>
</head><body style="font-family:system-ui,sans-serif;padding:28px;color:#334155">
Redirecionando… <a href="${esc(destino)}" style="color:#0D63DB;font-weight:700">continuar</a>
</body></html>`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
  res.status(200).send(html);
}
