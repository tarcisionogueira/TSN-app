/** Resposta de um clique (api/preferencias-email.js), contagem de clique e origem no WhatsApp (29/12). Sem rede. */
process.env.VITE_SUPABASE_URL = 'http://banco.test'; process.env.SUPABASE_SERVICE_KEY = 'x'; process.env.UNSUB_SECRET = 'segredo-de-teste';
let falhas = 0;
const ok = (c, m) => { if (c) console.log(`  ✓ ${m}`); else { falhas++; console.log(`  ✗ ${m}`); } };
const U = '11111111-2222-4333-8444-555555555555';
let perfil, logs, ativ, fora;
const zerar = () => { perfil = { cidades_interesse: null }; ativ = []; fora = false; logs = [{ id: 2, tipo: 'oportunidades_cidade', clicado_em: null }, { id: 9, tipo: 'oportunidades', clicado_em: null }, { id: 1, tipo: 'oportunidades', clicado_em: null }]; };
const J = (v, s = 200) => new Response(JSON.stringify(v), { status: s });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(String(url)), t = u.pathname.replace('/rest/v1/', ''), q = u.searchParams, c = o.body ? JSON.parse(o.body) : null;
  if (u.hostname !== 'banco.test') throw new Error('rede inesperada');
  if (t === 'perfis') { if (fora) return J({}, 503); if (o.method === 'PATCH') Object.assign(perfil, c); return J([perfil]); }
  if (t === 'imoveis_leilao') return J(q.get('cidade_norm') === 'eq.saopaulo' ? [{ cidade: 'São Paulo' }] : []);
  if (t === 'emails_log') {
    if (o.method === 'PATCH') { const l = logs.find((x) => `eq.${x.id}` === q.get('id') && !x.clicado_em); if (l) l.clicado_em = c.clicado_em; return new Response(null, { status: 204 }); }
    return J(logs.filter((x) => `eq.${x.tipo}` === q.get('tipo')).slice(0, 1));
  }
  if (t === 'atividade_log') { ativ.push(c); return new Response(null, { status: 201 }); }
  if (t === 'feedback_imovel') return new Response(null, { status: 201 });
  throw new Error(t);
};
console.error = () => {};
const { default: pref } = await import('../../api/preferencias-email.js');
const { default: clique } = await import('../../api/clique.js');
const { linkResposta, sugerirCidades, assuntoDoMelhor, perguntaDaVez } = await import('../../api/_oportunidades-perguntas.js');
const { linkRastreado } = await import('../../api/_link-email.js');
const { WHATSAPP_TEXTO, WHATSAPP_URL, RE_VEIO_DO_EMAIL } = await import('../../api/_wa-origem-email.js');
const chamar = async (h, req) => { const r = { h: {}, setHeader() {}, status(s) { r.s = s; return r; }, send(b) { r.b = b; }, redirect(s, d) { r.s = s; r.d = d; } }; await h(req, r); return r; };
const qs = (l) => Object.fromEntries(new URL(l).searchParams);
const get = (l) => chamar(pref, { method: 'GET', query: qs(l) }), post = (l, x = {}) => chamar(pref, { method: 'POST', body: { ...qs(l), ...x } });

console.log('\nCIDADE');
zerar(); const lk = linkResposta(U, 'cidade', 'oportunidades_cidade', { cidade: 'Curitiba', uf: 'PR' });
let r = await get(lk);
ok(r.s === 200 && r.b.includes('data-auto') && !perfil.cidades_interesse && !ativ.length, 'abrir o link não grava nada (robô de e-mail)');
r = await post(lk);
ok(perfil.cidades_interesse[0].cidade === 'Curitiba' && r.b.includes('estado=PR') && logs[0].clicado_em && ativ[0].evento === 'email_cidade', 'confirmar grava a cidade, carimba o e-mail e leva à busca filtrada');
await post(lk, { cidade: 'sao paulo', uf: 'SP', ac: 'Curitiba', au: 'PR' });
ok(JSON.stringify(perfil.cidades_interesse.map((c) => c.cidade)) === '["São Paulo"]', 'trocar substitui a escolha errada, com a grafia do acervo');
r = await post(lk, { cidade: 'Xiririca', uf: 'PR' });
ok(r.b.includes('Não encontrei') && perfil.cidades_interesse[0].cidade === 'São Paulo', 'cidade inexistente não grava');
r = await post(lk, { cidade: '<img src=x>', uf: 'PR' }); ok(!r.b.includes('<img'), 'texto digitado não vira HTML');
fora = true; r = await post(lk); ok(r.s === 500 && !r.b.includes('Pronto'), 'banco fora: não diz que gravou');
zerar(); r = await post(lk, { u: Buffer.from(U.replace('1', '9')).toString('base64url') }); ok(r.s === 400 && !perfil.cidades_interesse, 'link de outra pessoa é recusado');

console.log('\nCONTINUAR');
zerar(); logs.unshift({ id: 3, tipo: 'oportunidades_continuar', clicado_em: null });
r = await post(linkResposta(U, 'continuar', 'oportunidades_continuar'));
ok(logs[0].clicado_em && r.b.includes('continua recebendo'), 'responder que sim carimba o e-mail');
zerar(); r = await post(linkResposta(U, 'continuar', 'oportunidades_continuar')); ok(r.s === 500, 'sem carimbo não confirma');

console.log('\nCLIQUE E WHATSAPP');
zerar(); const im = linkRastreado(U, 'oportunidades', '/#/imovel/x');
await chamar(clique, { query: qs(im) }); await chamar(clique, { query: qs(im) });
ok(logs[1].clicado_em && !logs[2].clicado_em && ativ.length === 2, 'o 2º toque não marca um e-mail antigo (pendência 898)');
r = await chamar(clique, { query: qs(linkRastreado(U, 'oportunidades', '/api/preferencias-email?a=whatsapp')) });
ok(r.d.endsWith('/api/preferencias-email?a=whatsapp') && (await get(r.d)).d === WHATSAPP_URL, 'botão do WhatsApp é medido e abre a conversa');
ok(RE_VEIO_DO_EMAIL.test(WHATSAPP_TEXTO) && !RE_VEIO_DO_EMAIL.test('me manda por e-mail'), 'a mensagem pronta é reconhecida como origem');

console.log('\nSUGESTÕES E ASSUNTO');
const ac = [{ cidade: 'São Paulo', uf: 'SP', n: 900 }, { cidade: 'Colombo', uf: 'PR', n: 9 }, { cidade: 'Londrina', uf: 'PR', n: 80 }];
ok(sugerirCidades('+55 41 99999-0000', ac).map((c) => c.cidade).join() === 'Curitiba,Colombo', 'DDD 41: Curitiba e vizinha, sem Londrina');
ok(sugerirCidades('', ac)[0].cidade === 'São Paulo' && sugerirCidades('41999990000', null)[0].cidade === 'Curitiba', 'sem telefone: maiores do acervo; acervo ilegível: referência do DDD');
for (let d = 11; d < 100; d++) { const s = sugerirCidades(`${d}999990000`, []); if (s.length && s[0].cidade && !(await import('../../api/_oportunidades-perguntas.js')).municipio(s[0].cidade, s[0].uf)) ok(false, `DDD ${d} com cidade desconhecida`); }
ok(assuntoDoMelhor({ tipo: 'casa', cidade: 'Curitiba', desconto_percentual: 50.4 }) === 'Casa em Curitiba, 50% abaixo da avaliação' && assuntoDoMelhor({ tipo: 'casa', desconto_percentual: 50 }) === null, 'assunto com o melhor imóvel');
ok(perguntaDaVez({ segmento: 'inativo', semCidade: true, sinais: {} }) === 'cidade' && perguntaDaVez({ segmento: 'inativo', semCidade: true }) === null && perguntaDaVez({ segmento: 'inativo', semCidade: true, sinais: { perguntou_cidade_em: new Date().toISOString() } }) === null, 'a pergunta da cidade sai uma vez; depois volta a lista');
console.log(falhas ? `\n✗ ${falhas} falha(s)\n` : '\n✓ todos os casos passaram\n'); process.exit(falhas ? 1 : 0);
