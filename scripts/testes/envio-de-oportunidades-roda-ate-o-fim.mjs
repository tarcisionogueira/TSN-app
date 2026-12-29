/**
 * O handler REAL do e-mail de oportunidades contra um banco de mentira de 946 cadastros (29/12): prova que as
 * rodadas do dia alcançam os pagantes do fim da tabela, respeitam a dose e deixam o rastro certo. Sem rede.
 */
process.env.VITE_SUPABASE_URL = 'http://banco.test'; process.env.SUPABASE_URL = 'http://banco.test';
process.env.SUPABASE_SERVICE_KEY = 'x'; process.env.RESEND_API_KEY = 'x'; process.env.CRON_SECRET = 'segredo-de-teste';
process.env.RESEND_TETO_DIARIO = '2000'; delete process.env.CLAUDE_KEY; delete process.env.ANTHROPIC_API_KEY; delete process.env.VAPID_PUBLIC_KEY;

let falhas = 0;
const ok = (c, m) => { if (c) console.log(`  ✓ ${m}`); else { falhas++; console.log(`  ✗ ${m}`); } };
const DIA = 86400000, ha = (n) => new Date(Date.now() - n * DIA).toISOString();
const uuid = (i) => `${Math.floor((i / 946) * 0xffffffff).toString(16).padStart(8, '0')}-0000-4000-8000-${String(i).padStart(12, '0')}`;
const TESTE = { 700: 'top2', 900: 'top2', 945: 'assessorado', 10: 'top2' };
const perfis = Array.from({ length: 946 }, (_, i) => ({ id: uuid(i), nome: `Pessoa ${i}`, role: TESTE[i] || 'explorador', ativo: true, telefone: '41999990000', created_at: ha(60 + (i % 30)), ...(i % 3 ? {} : { endereco_cidade: 'Curitiba', endereco_uf: 'PR' }) }));
const alertas = new Map(perfis.slice(0, 600).map((p, i) => [p.id, { user_id: p.id, ativo: i !== 5, ultimo_envio: ha(i < 300 ? 3 : 40), total_enviados: 1 }]));
const lotes = Array.from({ length: 30 }, (_, i) => ({ id: uuid(i), titulo: `Casa ${i}`, tipo: 'casa', cidade: 'Curitiba', estado: 'PR', fonte: 'CEF', valor_minimo: 100000, valor_minimo_ref: 100000, valor_avaliacao: 200000, desconto_percentual: 50, ativo: true, data_leilao: new Date(Date.now() + 20 * DIA).toISOString() }));
const estado = new Map(), enviados = [], msgs = [], logs = []; let falharBase = false;
const J = (v, s = 200) => new Response(JSON.stringify(v), { status: s, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(String(url)), t = u.pathname.replace('/rest/v1/', ''), q = u.searchParams, corpo = o.body ? JSON.parse(o.body) : null;
  if (u.hostname === 'api.resend.com') { enviados.push(corpo.to); msgs.push(corpo); return J({ id: `r${enviados.length}` }); }
  if (u.hostname !== 'banco.test') throw new Error(`rede inesperada: ${u.hostname}`);
  if (t.startsWith('/auth/v1/admin/users/')) return J({ email: `p-${t.split('/').pop()}@exemplo.test` });
  if (t === 'perfis') {
    if (falharBase) return J({ message: 'fora' }, 503);
    const ins = q.get('id')?.match(/^in\.\((.*)\)$/)?.[1].split(',');
    const l = ins ? perfis.filter((p) => ins.includes(p.id)) : perfis; const off = Number(q.get('offset') || 0);
    return J(l.slice(off, off + Math.min(1000, Number(q.get('limit') || 1000))));
  }
  if (t === 'alertas_email') {
    if (o.method === 'POST') { alertas.set(corpo.user_id, { ativo: true, ...alertas.get(corpo.user_id), ...corpo }); return new Response(null, { status: 201 }); }
    return J([...alertas.values()]);
  }
  if (t === 'alerta_estado') {
    if (o.method === 'POST') { estado.set(corpo.chave, corpo.assinatura); return new Response(null, { status: 201 }); }
    const k = q.get('chave').slice(3); return J(estado.has(k) ? [{ assinatura: estado.get(k) }] : []);
  }
  if (t === 'emails_log' && o.method === 'POST') { logs.push(corpo); return new Response(null, { status: 201 }); }
  if (t === 'rpc/cidades_com_oportunidade') return J([{ cidade: 'Colombo', uf: 'PR', n: 20 }, { cidade: 'São Paulo', uf: 'SP', n: 90 }]);
  if (t === 'rpc/alertas_sinais_oportunidades') return J(corpo.p_user_ids.map((id) => ({ user_id: id, enviados_ult: 0, abertos_ult: 0 })));
  if (t === 'rpc/buscar_por_raio_v2') return J(lotes);
  if (t === 'imoveis_leilao') return J(lotes);
  if (t === 'rpc/reservar_orcamento_email') return J({ permitido: true, reservado: 1, teto: 2000 });
  if (t === 'app_config' || o.method === 'GET' || !o.method) return new Response('[]', { status: 200, headers: { 'content-type': 'application/json', 'content-range': '*/0' } });
  return J([]);
};
console.error = () => {}; console.warn = () => {};
const { GET } = await import('../../api/enviar-alertas-cron.js');
const { grupoTeste } = await import('../../api/_cadencia.js');
const rodada = async (qs = '') => { const r = await GET(new Request(`http://x/api/enviar-alertas-cron${qs}`, { headers: { 'x-cron-secret': 'segredo-de-teste' } })); return { status: r.status, ...(await r.json()) }; };
const idDe = (e) => e.slice(2, 38);

const r1 = await rodada();
ok(r1.ok && r1.enviados > 0, `1ª rodada enviou ${r1.enviados} de uma fila de ${r1.fila} (HTTP ${r1.status} ${r1.motivo || ''})`);
ok([700, 900, 945].every((i) => enviados.slice(0, 3).some((e) => idDe(e) === uuid(i))), 'os 3 primeiros e-mails são dos pagantes e do assessorado do fim da tabela');
for (let i = 0; i < 9; i++) await rodada();
for (let i = 0; i < 5; i++) await rodada('?janela=tarde');
const gratis = enviados.filter((e) => !TESTE[perfis.findIndex((p) => p.id === idDe(e))]);
const fds = [0, 6].includes(new Date().getUTCDay());
ok(gratis.length === 120, `dose do dia respeitada: ${gratis.length} gratuitos nos dois horários`);
ok(new Set(enviados).size === enviados.length, 'ninguém recebeu duas vezes');
ok(!enviados.some((e) => idDe(e) === uuid(5)), 'descadastrado não recebeu');
ok(gratis.slice(0, 60).every((e) => grupoTeste(idDe(e)).horario === 'cedo') && gratis.slice(60).every((e) => grupoTeste(idDe(e)).horario === 'tarde'), '60 às 8h e 60 às 11h30, cada um no horário sorteado');
const de = (tipo) => logs.filter((l) => l.tipo === tipo);
const m = (l) => msgs.find((x) => idDe(x.to) === l.user_id);
ok(de('oportunidades_cidade').length > 0 && de('oportunidades_cidade').every((l) => { const h = m(l).html; return h.includes('Curitiba — PR') && h.includes('Colombo — PR') && !h.includes('São Paulo — SP') && h.includes('Falar no WhatsApp') && !h.includes('Lance mínimo'); }), `quem não tem cidade recebe a pergunta com as cidades do DDD (${de('oportunidades_cidade').length})`);
const pagos = Object.keys(TESTE).map((i) => logs.find((l) => l.user_id === uuid(+i))).filter(Boolean);
ok(pagos.length === 3 && pagos.every((l) => l.tipo === 'oportunidades' && l.variante === null), 'pagante e assessorado recebem a lista, fora do teste');
const tst = de('oportunidades').filter((l) => l.variante);
ok(tst.length > 0 && tst.every((l) => (l.variante.startsWith('imovel') ? l.assunto === 'Casa em Curitiba, 50% abaixo da avaliação' : l.assunto.startsWith('🏠'))) && new Set(tst.map((l) => l.variante)).size === 4, 'as 4 versões do teste saíram com o assunto certo');
ok(tst.every((l) => { const h = m(l).html, topo = h.indexOf('Fale no WhatsApp'); return topo > 0 && topo < h.indexOf('Lance mínimo') && h.indexOf('Falar no WhatsApp') > h.lastIndexOf('Lance mínimo'); }), 'WhatsApp no topo da lista e na caixa do fim');
ok(!/WhatsApp/.test(m({ user_id: uuid(945) }).html), 'assessorado não recebe o convite do WhatsApp');
const fim = JSON.parse(estado.get('enviar_alertas_cron_tarde'));
ok(fim.prioritarios_restantes === 0 && fim.gratuitos_restantes > 0 && fim.dose_atingida && fim.enviados_hoje === enviados.length, `rastro: ${fim.enviados_hoje} no dia, ${fim.gratuitos_restantes} para os próximos dias${fds ? ' (fim de semana)' : ''}`);
falharBase = true; const antes = enviados.length, rf = await rodada();
ok(rf.status === 503 && enviados.length === antes && JSON.parse(estado.get('enviar_alertas_cron')).falha, 'banco fora: não envia e deixa a falha no rastro');

console.log(falhas ? `\n✗ ${falhas} falha(s)\n` : '\n✓ todos os casos passaram\n');
process.exit(falhas ? 1 : 0);
