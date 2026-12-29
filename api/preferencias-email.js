/**
 * /api/preferencias-email — resposta de um clique aos e-mails de oportunidades, SEM login (29/12).
 *   a=cidade&cidade=&uf=  grava a cidade onde a pessoa quer comprar
 *   a=escolher            formulário para digitar a cidade
 *   a=continuar           "quero continuar recebendo"
 *   a=whatsapp            abre a conversa (destino fixo, passa antes por /api/clique para medir)
 *
 * O GET nunca grava: robô de e-mail abre todo link. Ele mostra um formulário que o navegador envia sozinho
 * (public/email-preferencia.js); sem JavaScript, a pessoa toca no botão. Só confirma na tela o que gravou.
 */
export const config = { runtime: 'nodejs', maxDuration: 15 };

import { conferirClique, carimbarClique, BASE_EMAIL } from './_link-email.js';
import { municipio, nomeCidade, TIPOS_OPORTUNIDADES } from './_oportunidades-perguntas.js';
import { WHATSAPP_URL } from './_wa-origem-email.js';
import { cidadesDeInteresse } from './_curadoria.js';
import { escapeHtml as e } from './_sanitize.js';
import { caminhoBusca } from '../src/lib/link-busca.js';

const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
const sb = (path, opts = {}) => fetch(`${SB_URL}/rest/v1/${path}`, {
  ...opts, headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  signal: AbortSignal.timeout(8000),
});
const UFS = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ');
const RE_UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const igual = (a, b) => !!municipio(a.cidade, a.uf) && municipio(a.cidade, a.uf) === municipio(b.cidade, b.uf);

const campo = (n, v) => `<input type="hidden" name="${n}" value="${e(v)}">`;
const BOTAO = 'display:inline-block;border:0;cursor:pointer;background:#0D63DB;color:#fff;text-decoration:none;padding:13px 24px;border-radius:10px;font-weight:700;font-size:15px;font-family:inherit;';
const pagina = (titulo, corpo) => `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${e(titulo)}</title></head>
<body style="margin:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
<div style="max-width:440px;margin:48px auto;background:#fff;border-radius:20px;padding:40px 28px;text-align:center;box-shadow:0 8px 40px rgba(0,0,0,0.08);">
  <h1 style="color:#0f172a;font-weight:900;font-size:21px;margin:0 0 10px;">${e(titulo)}</h1>${corpo}
</div><script src="/email-preferencia.js"></script></body></html>`;
const texto = (t) => `<p style="color:#475569;font-size:15px;line-height:1.6;margin:0 0 22px;">${t}</p>`;
const formCidade = (base, rotulo, anterior) => {
  const css = 'box-sizing:border-box;width:100%;padding:12px;border:1px solid #cbd5e1;border-radius:10px;font-size:16px;font-family:inherit;margin:4px 0 12px;background:#fff;color:#0f172a;';
  return `<form method="post" action="/api/preferencias-email" style="text-align:left;">${base}${campo('a', 'cidade')}${anterior ? campo('ac', anterior.cidade) + campo('au', anterior.uf) : ''}
    <label style="font-size:13px;color:#334155;font-weight:700;">Cidade<input name="cidade" required maxlength="60" style="${css}"></label>
    <label style="font-size:13px;color:#334155;font-weight:700;">Estado<select name="uf" required style="${css}"><option value="">Escolha</option>${UFS.map((u) => `<option>${u}</option>`).join('')}</select></label>
    <button style="${BOTAO}width:100%;">${rotulo}</button></form>`;
};

export default async function handler(req, res) {
  const post = req.method === 'POST';
  const q = (post ? req.body : req.query) || {};
  const v = (k) => String((Array.isArray(q[k]) ? q[k][0] : q[k]) ?? '').trim().slice(0, 200);
  const acao = v('a');
  res.setHeader('Cache-Control', 'no-store');
  if (acao === 'whatsapp') { res.redirect(302, WHATSAPP_URL); return; }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const responde = (s, t, c) => { res.status(s).send(pagina(t, c)); };

  const userId = Buffer.from(v('u'), 'base64url').toString('utf8');
  if (!RE_UUID.test(userId) || !conferirClique(userId, 'preferencias_email', '/', v('s'))) {
    return responde(400, 'Link inválido', texto('Este link não é válido. Você pode escolher a cidade dentro do BidPro, em Perfil.') + `<a href="${BASE_EMAIL}/#/perfil" style="${BOTAO}">Abrir o BidPro</a>`);
  }
  const tipo = TIPOS_OPORTUNIDADES.has(v('t')) ? v('t') : 'oportunidades';
  const base = campo('u', v('u')) + campo('s', v('s')) + campo('t', tipo);
  const cid = { cidade: v('cidade'), uf: v('uf').toUpperCase() };

  if (!post) {
    if (acao === 'continuar') {
      return responde(200, 'Quer continuar recebendo?', `<form method="post" action="/api/preferencias-email" data-auto>${base}${campo('a', 'continuar')}<button style="${BOTAO}">Sim, quero continuar</button></form>`);
    }
    if (acao === 'cidade' && municipio(cid.cidade, cid.uf)) {
      return responde(200, `Receber imóveis de ${cid.cidade}`, `<form method="post" action="/api/preferencias-email" data-auto>${base}${campo('a', 'cidade')}${campo('cidade', cid.cidade)}${campo('uf', cid.uf)}<button style="${BOTAO}">Confirmar ${e(cid.cidade)} — ${e(cid.uf)}</button></form>`);
    }
    return responde(200, 'Em qual cidade você quer comprar?', formCidade(base, 'Salvar cidade'));
  }

  const agora = new Date().toISOString();
  const falhou = () => responde(500, 'Não foi possível salvar agora', texto('Tente de novo pelo mesmo botão do e-mail em alguns minutos.'));
  const rastro = (evento, meta) => Promise.all([
    carimbarClique(sb, userId, tipo, agora),
    sb('atividade_log', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: userId, evento, detalhe: tipo, meta }) })
      .then((r) => { if (!r.ok) console.warn('[preferencias-email] atividade não gravada', r.status); return r.ok; }),
  ]);
  try {
    if (acao === 'continuar') {
      // A resposta vale pelo carimbo no e-mail: é ele que a régua lê (ultimo_clique) para voltar ao ritmo de 14 dias.
      const [carimbou] = await rastro('email_continuar', { tipo });
      if (!carimbou) return falhou();
      return responde(200, 'Pronto, você continua recebendo', texto('Os próximos imóveis chegam no seu e-mail. Se quiser, diga a cidade para receber só o que interessa:') + formCidade(base, 'Salvar cidade'));
    }
    const local = municipio(cid.cidade, cid.uf);
    if (acao !== 'cidade' || !local) return responde(200, 'Não encontrei essa cidade', texto('Confira o nome e o estado e tente de novo.') + formCidade(base, 'Salvar cidade'));

    const [rPerfil, rNome] = await Promise.all([
      sb(`perfis?id=eq.${userId}&select=cidades_interesse`),
      // Grafia do acervo (com acento) no lugar do que foi digitado.
      sb(`imoveis_leilao?ativo=eq.true&estado=eq.${cid.uf}&cidade_norm=eq.${encodeURIComponent(cid.cidade.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''))}&select=cidade&limit=100`),
    ]);
    if (!rPerfil.ok) return falhou();
    const [perfil] = await rPerfil.json();
    if (!perfil) return falhou();
    const grafias = [cid.cidade, ...(rNome.ok ? await rNome.json() : []).map((x) => x.cidade)];
    const nova = { cidade: nomeCidade(grafias.find((g) => /[À-ÖØ-öø-ÿ]/.test(g)) || cid.cidade), uf: cid.uf, raio_km: 50 };
    const trocada = v('ac') ? { cidade: v('ac'), uf: v('au') } : null; // a que ela acabou de escolher por engano
    const brutas = Array.isArray(perfil.cidades_interesse) ? perfil.cidades_interesse : [];
    const outras = cidadesDeInteresse(perfil).filter((c) => !igual(c, nova) && !(trocada && igual(c, trocada)))
      .map((c) => brutas.find((x) => x?.cidade && igual({ cidade: x.cidade, uf: x.uf }, c)) || c);
    const r = await sb(`perfis?id=eq.${userId}&select=cidades_interesse`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ cidades_interesse: [nova, ...outras].slice(0, 3) }),
    });
    const [gravado] = r.ok ? await r.json() : [];
    if (!cidadesDeInteresse(gravado).some((c) => igual(c, nova))) { console.error('[preferencias-email] cidade NÃO gravada', userId, r.status); return falhou(); }
    await rastro('email_cidade', { tipo, cidade: nova.cidade, uf: nova.uf }).catch((x) => console.warn('[preferencias-email] rastro:', x?.message || x));
    return responde(200, `Pronto: ${nova.cidade} — ${nova.uf}`,
      texto('Os próximos e-mails trazem imóveis dessa cidade e da região. Quer ver agora os que já estão no ar?')
      + `<a href="${e(`${BASE_EMAIL}${caminhoBusca({ estado: nova.uf, cidades: [nova.cidade] })}`)}" style="${BOTAO}background:#059669;">Ver imóveis em ${e(nova.cidade)}</a>
      <details style="margin-top:24px;text-align:left;"><summary style="cursor:pointer;color:#1d4ed8;font-size:14px;font-weight:700;margin-bottom:12px;">Trocar a cidade</summary>${formCidade(base, 'Trocar', nova)}</details>`);
  } catch (x) { console.error('[preferencias-email]', x?.message || x); return falhou(); }
}
