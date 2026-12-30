// Agenda pela conversa do WhatsApp (api/_wa-agenda.js). Banco, Google e avisos simulados; nenhum dado real.
import assert from 'node:assert/strict';
import * as A from '../../api/_wa-agenda.js';
import { MODELOS } from '../../api/_wa-modelos.js';
const AGORA = Date.parse('2026-12-28T12:00:00Z'); // segunda, 9h em Brasília
const TEL = '5500900000001'; const T2 = '5500900000002';
const L = 'https://sala.teste/';
function mundo({ quebra = false } = {}) {
  const hs = ['2026-12-28T17:00:00Z', '2026-12-28T18:00:00Z', '2026-12-29T12:00:00Z', '2026-12-29T17:00:00Z'].map((inicio, i) => ({ id: i + 1, inicio, meet_url: `${L}fixa${i}` }));
  const log = { avisos: [], urls: [], emails: [], convites: [], contas: [], cancelados: [], msgs: [], modelos: [], tentativas: 0 };
  const do_ = (t) => hs.find((h) => h.reservado_em && h.telefone === t) || null;
  const soltar = (h) => { for (const k of ['reservado_em', 'telefone', 'estado', 'email', 'gcal_evento_id']) delete h[k]; };
  const sb = async (m, p, b) => {
    if (quebra) throw new Error('banco fora');
    if (p === 'rpc/agenda_livres') return hs.filter((h) => !h.reservado_em && !h.bloq);
    if (p === 'rpc/agenda_do_telefone') return do_(b.p_telefone) && { ...do_(b.p_telefone) };
    if (p === 'rpc/agenda_reservar') {
      const h = hs.find((x) => Date.parse(x.inicio) === Date.parse(b.p_inicio)); const ant = do_(b.p_telefone);
      if (ant && ant === h) return { ok: true, ja_era: true, reserva: { ...h } };
      if (ant && !b.p_remarcar) return { ok: false, motivo: 'ja_tem', reserva: { ...ant } };
      if (!h || h.reservado_em || h.bloq) return { ok: false, motivo: 'indisponivel' };
      const anterior = ant && { ...ant }; if (ant) soltar(ant);
      Object.assign(h, { reservado_em: 'x', telefone: b.p_telefone, nome: b.p_nome, estado: b.p_confirmada ? 'confirmada' : 'provisoria', email: b.p_email, resumo: b.p_resumo || (ant && anterior.resumo) || null });
      return { ok: true, reserva: { ...h }, anterior };
    }
    if (p === 'rpc/agenda_confirmar') { const h = hs[b.p_id - 1]; const ja_era = h.estado === 'confirmada'; h.estado = 'confirmada'; if (b.p_telefone) h.presenca_em = 'x'; return { ok: true, ja_era, reserva: { ...h } }; }
    if (p === 'rpc/agenda_cancelar') { const h = hs[b.p_id - 1]; const reserva = { ...h }; soltar(h); return { ok: true, reserva }; }
    if (p === 'rpc/agenda_cancelar_sem_confirmacao') { const h = hs[b.p_id - 1]; if (h.confirmouAgora) return { ok: false }; soltar(h); return { ok: true }; }
    if (p.startsWith('agenda_avaliacao?confirmar_prazo_em=lte')) { const ate = Date.parse(decodeURIComponent(/lte\.([^&]+)/.exec(p)[1])); return hs.filter((h) => h.reservado_em && h.confirmar_status === 'enviado' && Date.parse(h.confirmar_prazo_em) <= ate).map((h) => ({ ...h })); }
    if (p === 'rpc/agenda_provisorias_rodada') return { avisar: [], vencidas: [] };
    if (p === 'rpc/agenda_lembretes_pegar') { const l = hs.filter((h) => h.lembrar && (!h.lembrete_em || (h.lembrete_status === 'aguarda_10min' && h.dez))); l.forEach((h) => { h.lembrete_em = 1; h.lembrete_status = 'enviando'; }); return l.map((h) => ({ ...h })); }
    if (p.startsWith('agenda_avaliacao?confirmar_status=is.null')) return hs.filter((h) => !h.confirmar_status && h.reservado_em && h.estado).map((h) => ({ ...h }));
    if (p.startsWith('agenda_avaliacao?gcal_evento_id=is.null')) return hs.filter((h) => h.pendente && !h.gcal_evento_id).map((h) => ({ ...h }));
    if (p.startsWith('agenda_avaliacao?meet_space=is.null')) { const de = Date.parse(decodeURIComponent(/reservado_em=gte\.([^&]+)/.exec(p)[1])); const apos = Date.parse(decodeURIComponent(/inicio=gt\.([^&]+)/.exec(p)[1])); return hs.filter((h) => Date.parse(h.reservado_em) >= de && Date.parse(h.inicio) > apos && !h.meet_space).map((h) => ({ ...h })); }
    if (p.startsWith('agenda_avaliacao?presenca_em=is.null')) { const ate = Date.parse(decodeURIComponent(/inicio=lte\.([^&]+)/.exec(p)[1])); return hs.filter((h) => h.reservado_em && !h.presenca_em && !h.sem_resposta_aviso_em && Date.parse(h.inicio) <= ate).map((h) => ({ ...h })); }
    if (p.startsWith('agenda_avaliacao?resultado=is.null')) return [];
    if (p.startsWith('email_caixa')) return sb.caixa || [];
    if (p.startsWith('wa_mensagens')) { log.msgs.push(b); return null; }
    if (p.startsWith('agenda_avaliacao?id=eq.') && m === 'PATCH') { const h = hs[Number(/id=eq\.(\d+)/.exec(p)[1]) - 1]; if (p.includes('confirmar_status=is.null') && h.confirmar_status) return []; Object.assign(h, b); return [{ id: h.id }]; }
    if (p.startsWith('wa_conversas') && m === 'PATCH') { if ('agenda_tentativas' in b) log.tentativas = b.agenda_tentativas; return null; }
    if (p.startsWith('wa_conversas')) return [sb.conv];
    throw new Error(`chamada inesperada: ${p}`);
  };
  const d = { criarSala: async () => ({ sala: { uri: `${L}propria`, space: 's/1' } }), criarEvento: async () => ({ eventId: 'ev1' }), cancelarEvento: async (i) => log.cancelados.push(i),
    atualizarEvento: async (i, x) => { log.convites.push(x.convidados.map((c) => c.email)); return true; }, avisar: async (_s, a) => { log.avisos.push(a.titulo); (log.pessoas ||= []).push(a.pessoa?.telefone); (log.corpos ||= []).push(a.corpo); log.urls.push(a.url); },
    email: async (e) => { log.emails.push(e); return { ok: true }; }, criarConta: async (_t, c) => { log.contas.push(c.email); return { situacao: 'conta_criada' }; }, emailConta: async () => null,
    qualificar: async () => { log.qualificou = (log.qualificou || 0) + 1; return { apta: true, fora: null, falta: [], resumo: 'Cidade: Santos/SP', nossas: [], ...log.qualif }; },
    lembreteModelo: async (_s, x) => { if (!log.modeloOk) throw new Error('modelo não aprovado'); log.modelos = [...(log.modelos || []), x]; return true; } };
  const exec = (tel, pedido, falas, x = {}) => A.executarAgenda({ sb, tel, conv: { nome: 'Paulo Teste', agenda_tentativas: log.tentativas }, pedido, falas, agoraMs: AGORA, d, ...x });
  return { hs, log, sb, d, exec };
}
const reservar = (s) => A.lerPedidoAgenda(`[[AGENDA: reservar=${s}]]`);
const testes = {
  async '1 horário livre: já fica confirmada, com o link na mesma mensagem (dono, 24/12)'() {
    const w = mundo(); const r = await w.exec(TEL, reservar('2026-12-28 14:00'), ['pode ser às 14h']);
    assert.match(r.texto, /^Confirmado, Paulo! Sua reunião é hoje \(28\/12\), às 14h \(horário de Brasília\)/); assert.ok(r.texto.includes(`${L}propria`)); assert.match(r.texto, /melhor e-mail/);
    assert.equal(r.tipo, A.TIPO_AGENDA); assert.equal(w.hs[0].estado, 'confirmada');
    assert.deepEqual(w.log.avisos, ['📅 Reunião marcada: Paulo Teste'], 'um aviso só à equipe');
    assert.ok((await w.exec(TEL, { acao: 'link' }, ['me manda o link'])).texto.includes(`${L}propria`));
    // Escolher de novo o mesmo horário repete a confirmação, sem novo aviso.
    assert.match((await w.exec(TEL, reservar('2026-12-28 14:00'), ['14h'])).texto, /^Confirmado/); assert.equal(w.log.avisos.length, 1);
  },
  async '1b sem o perfil da Assessoria não oferece nem reserva; quem já tem reunião não é barrado (27/12)'() {
    const { decidirReuniao } = await import('../../api/_wa-qualificacao.js');
    const w = mundo(); w.log.qualif = decidirReuniao({ cidade: 'Santos', objetivo: 'morar', momento: 'comprar', capital: 60000 });
    for (const pedido of [reservar('2026-12-28 14:00'), { acao: 'oferecer' }, { acao: 'link' }, { acao: 'confirmar' }, A.lerPedidoAgenda('[[AGENDA: remarcar=2026-12-28 14:00]]')]) {
      const r = await w.exec(TEL, pedido, ['pode ser às 14h']);
      assert.doesNotMatch(r.texto, /14h|horário de|https/); assert.match(r.texto, /treinamento/); assert.equal(r.oferta, 'curso'); assert.equal(r.naoMarcou, 'reserva'); assert.ok(!r.escalar);
    }
    const agenda = await A.lerAgenda(w.sb, TEL); const oferta = { tipo: A.TIPO_AGENDA, texto: A.textoOferta(agenda.livres, AGORA) };
    const at = await A.atalhoAgenda({ sb: w.sb, tel: TEL, conv: { nome: 'Paulo Teste' }, falas: ['15'], ultimaNossa: oferta, agenda, agoraMs: AGORA, d: w.d });
    assert.match(at.texto, /treinamento/, 'o atalho da hora também passa pela porta');
    w.log.qualif = decidirReuniao({ objetivo: 'morar', momento: 'comprar', capital: 200000 });
    const f = await w.exec(TEL, { acao: 'oferecer' }, ['quero']); assert.match(f.texto, /Em qual cidade/); assert.equal(f.naoMarcou, 'falta cidade');
    assert.match((await w.exec(TEL, { acao: 'cancelar' }, ['quero cancelar'])).texto, /não encontrei nenhuma reunião/);
    assert.ok(w.hs.every((h) => !h.reservado_em)); assert.equal(w.log.avisos.length, 0);
    w.log.qualif = null; await w.exec(TEL, reservar('2026-12-28 14:00'), ['14h']); assert.equal(w.hs[0].resumo, 'Cidade: Santos/SP'); assert.match(w.log.corpos[0], /Santos\/SP/);
    w.log.qualif = { apta: false, fora: 'reserva' }; const n = w.log.qualificou;
    assert.ok((await w.exec(TEL, { acao: 'link' }, ['o link'])).texto.includes(`${L}propria`));
    await w.exec(TEL, A.lerPedidoAgenda('[[AGENDA: remarcar=2026-12-29 09:00]]'), ['troca para 9h']); assert.ok(w.hs[2].reservado_em, 'já marcada: a troca vale'); assert.equal(w.log.qualificou, n, 'com reunião não gasta leitura');
  },
  async '2 e 3 ocupado, bloqueado ou fora da grade: oferece outros; na segunda vez passa ao dono'() {
    const w = mundo(); await w.exec(TEL, reservar('2026-12-28 14:00'), ['14h']); w.hs[1].bloq = true;
    const r = await w.exec(T2, reservar('2026-12-28 14:00'), ['14h']);
    assert.match(r.texto, /^Paulo, obrigado por responder! Esse horário não está mais disponível\. Ainda tenho: .*amanhã \(29\/12\).*Qual fica melhor para você\? Assim que você me confirmar, deixo reservado\.$/);
    assert.doesNotMatch(r.texto, /demanda|15h/); assert.ok(!r.escalar);
    const r2 = await w.exec(T2, reservar('2026-12-28 15:00'), ['15h']); assert.ok(r2.escalar);
  },
  async '4 provisória antiga: sim confirma; ressalva não; e-mail registra, cria conta e convida'() {
    const w = mundo(); await w.exec(TEL, reservar('2026-12-28 14:00'), ['14h']); w.hs[0].estado = 'provisoria';
    assert.doesNotMatch(A.textoLembrete('Paulo', w.hs[0], AGORA), /https?:/);
    const at = async (falas, tipo = A.TIPO_CONFIRMAR) => A.atalhoAgenda({ sb: w.sb, tel: TEL, conv: { nome: 'Paulo Teste' }, falas, ultimaNossa: { tipo }, agenda: await A.lerAgenda(w.sb, TEL), agoraMs: AGORA, d: w.d });
    for (const f of ['obrigado', 'sim, mas às 15h', 'não', 'confirmo?', 'talvez', 'boa tarde']) assert.equal(await at([f]), null, f);
    assert.equal(await at(['sim'], 'text'), null, 'sim a outra pergunta não confirma'); assert.equal(w.hs[0].estado, 'provisoria');
    const r = await at(['Sim, confirmo!']); assert.match(r.texto, /^Confirmado, Paulo! .*às 14h.*melhor e-mail/s); assert.equal(w.hs[0].estado, 'confirmada');
    assert.equal(w.log.contas.length, 0, 'sem e-mail não cria conta e a reserva vale');
    const e = await at(['paulo@exemplo.com'], A.TIPO_AGENDA);
    assert.match(e.texto, /convite da reunião para paulo@exemplo\.com.*conta gratuita/s); assert.ok(!e.juntarComIa);
    assert.equal(w.hs[0].email, 'paulo@exemplo.com'); assert.deepEqual(w.log.contas, ['paulo@exemplo.com']); assert.deepEqual(w.log.convites.at(-1), ['paulo@exemplo.com']);
    assert.equal(await at(['paulo@exemplo.com'], A.TIPO_AGENDA), null, 'o mesmo e-mail não repete');
  },
  async '4b e-mail já dito na conversa: não pergunta de novo'() {
    const w = mundo(); const r = await w.exec(TEL, reservar('2026-12-28 14:00'), ['14h'], { historico: ['meu email é ana@exemplo.com'] });
    assert.match(r.texto, /convite para ana@exemplo\.com/); assert.doesNotMatch(r.texto, /melhor e-mail/); assert.deepEqual(w.log.contas, ['ana@exemplo.com']);
  },
  async '5 remarcar e cancelar soltam o horário antigo'() {
    const w = mundo(); await w.exec(TEL, reservar('2026-12-28 14:00'), ['14h']);
    assert.match((await w.exec(TEL, reservar('2026-12-29 09:00'), ['9h'])).texto, /já está marcada.*Quer trocar/);
    await w.exec(TEL, A.lerPedidoAgenda('[[AGENDA: remarcar=2026-12-29 09:00]]'), ['troca para 9h']);
    assert.ok(!w.hs[0].reservado_em); assert.ok(w.hs[2].reservado_em); assert.deepEqual(w.log.cancelados, ['ev1']);
    assert.match((await w.exec(TEL, { acao: 'cancelar' }, ['ok'])).texto, /Posso cancelar/); assert.ok(w.hs[2].reservado_em);
    await w.exec(TEL, { acao: 'cancelar' }, ['quero cancelar']); assert.ok(!w.hs[2].reservado_em);
    assert.ok(A.soCancelar(['Cancelar'])); assert.ok(!A.soCancelar(['sair']));
  },
  async '6 lembrete uma vez, para a pessoa e a equipe; janela fechada, só a equipe'() {
    const w = mundo(); Object.assign(w.hs[0], { reservado_em: 'x', telefone: TEL, estado: 'confirmada', lembrar: true, nome: 'Paulo Teste' });
    const env = []; const base = { sb: w.sb, cfg: { modo: 'ligado', teste: [] }, enviar: async (c, t) => { env.push(t); return 'id'; }, agoraMs: Date.parse('2026-12-28T16:00:00Z'), d: w.d };
    w.sb.conv = { telefone: TEL, nome: 'Paulo Teste', ultima_msg_deles_em: '2026-12-28T12:00:00Z' };
    await A.rodadaAgenda(base); await A.rodadaAgenda(base);
    assert.deepEqual(env, [`Paulo, nossa reunião é daqui a 1 hora, às 14h. O link para entrar é este: ${L}fixa0\n\nSe precisar trocar o horário, é só me avisar por aqui.`]);
    // A equipe recebe junto, uma vez, e o toque abre a sala.
    assert.deepEqual(w.log.avisos, ['🔔 Reunião em 1 hora: Paulo Teste']); assert.deepEqual(w.log.urls, [`${L}fixa0`]);
    for (const x of [{ ultima_msg_deles_em: '2026-12-27T10:00:00Z' }, { optout_em: '2026-12-28T00:00:00Z' }]) {
      delete w.hs[0].lembrete_em; w.sb.conv = { telefone: TEL, ultima_msg_deles_em: '2026-12-28T12:00:00Z', ...x }; const n = w.log.avisos.length;
      await A.rodadaAgenda(base); assert.equal(env.length, 1); assert.equal(w.log.avisos.length, n + 1);
    }
    // Fora da janela com e-mail na reserva: o lembrete vai por e-mail, com timbre e link, e a equipe sabe.
    assert.equal(w.log.emails.length, 0, 'sem e-mail na reserva não tenta');
    delete w.hs[0].lembrete_em; w.hs[0].email = 'paulo@exemplo.com'; w.sb.conv = { telefone: TEL, ultima_msg_deles_em: '2026-12-27T10:00:00Z' };
    await A.rodadaAgenda(base); await A.rodadaAgenda(base); const [m] = w.log.emails;
    assert.equal(w.log.emails.length, 1); assert.equal(m.to, 'paulo@exemplo.com'); assert.match(m.html, /logo\.png/); assert.ok(m.html.includes(`${L}fixa0`) && m.text.includes(`${L}fixa0`)); assert.ok(m.semFila);
    assert.equal(w.hs[0].lembrete_status, 'enviado_email'); assert.equal(w.log.avisos.at(-1), '🔔 Reunião em 1 hora: Paulo Teste');
    // Pediu para sair: nem e-mail.
    delete w.hs[0].lembrete_em; w.sb.conv = { telefone: TEL, ultima_msg_deles_em: '2026-12-28T12:00:00Z', optout_em: '2026-12-28T00:00:00Z' }; await A.rodadaAgenda(base); assert.equal(w.log.emails.length, 1);
    delete w.hs[0].lembrete_em; await A.rodadaAgenda({ ...base, cfg: { modo: 'desligado', teste: [] } }); assert.ok(!w.hs[0].lembrete_em, 'desligado não toca em lembrete');
  },
  async '6c quem respondeu é lembrado 10 min antes; quem não respondeu, 1 h antes (28/12)'() {
    const ini = Date.parse('2026-12-29T12:00:00Z'); const em = (min) => ini - min * 60e3;
    const novo = () => { const w = mundo(); w.log.modeloOk = true; const env = []; Object.assign(w.hs[2], { reservado_em: 'x', telefone: TEL, estado: 'confirmada', lembrar: true, nome: 'Paulo Teste' });
      return { w, env, roda: (min) => A.rodadaAgenda({ sb: w.sb, cfg: { modo: 'ligado', teste: [] }, enviar: async (c, t) => { env.push(t); return 'id'; }, agoraMs: em(min), d: w.d }) }; };
    const respondeu = { telefone: TEL, nome: 'Paulo Teste', ultima_msg_deles_em: '2026-12-28T13:00:00Z' };
    let { w, env, roda } = novo(); w.sb.conv = respondeu;
    await roda(60); assert.equal(env.length, 0); assert.equal(w.hs[2].lembrete_status, 'aguarda_10min'); assert.deepEqual(w.log.avisos.filter((x) => x.startsWith('🔔')), ['🔔 Reunião em 1 hora: Paulo Teste']);
    await roda(30); assert.equal(env.length, 0, 'não adianta'); w.hs[2].dez = true; await roda(10); await roda(5);
    assert.deepEqual(env, [`Paulo, nossa reunião é daqui a 10 minutos, às 9h. O link para entrar é este: ${w.hs[2].meet_url}\n\nSe precisar trocar o horário, é só me avisar por aqui.`]);
    assert.equal(w.hs[2].lembrete_status, 'enviado'); assert.equal(w.log.avisos.filter((x) => x.startsWith('🔔')).length, 1, 'a equipe não é avisada duas vezes'); assert.equal((w.log.modelos || []).length, 0);
    // Não respondeu: modelo 1 h antes, uma vez só.
    ({ w, env, roda } = novo()); w.sb.conv = { ...respondeu, ultima_msg_deles_em: '2026-12-27T12:00:00Z' }; await roda(60); w.hs[2].dez = true; await roda(10);
    assert.equal(w.hs[2].lembrete_status, 'enviado_modelo'); assert.equal(w.log.modelos.length, 1); assert.equal(env.length, 0);
    // Pediu para sair entre uma passada e outra: não recebe, e a equipe sabe.
    ({ w, env, roda } = novo()); w.sb.conv = respondeu; await roda(60); w.sb.conv = { ...respondeu, optout_em: 'x' }; w.hs[2].dez = true; await roda(10);
    assert.equal(env.length, 0); assert.equal(w.log.avisos.at(-1), '🔔 Reunião em minutos sem lembrete: Paulo Teste');
    const r = { inicio: '2026-12-29T12:00:00Z', estado: 'confirmada', meet_url: 'x' };
    assert.ok(A.esperaDezMinutos(r, respondeu, em(60)));
    assert.ok(!A.esperaDezMinutos(r, { ultima_msg_deles_em: '2026-12-28T11:30:00Z' }, em(60)), 'a janela fecha antes dos 10 min: vai 1 h antes');
    assert.ok(!A.esperaDezMinutos({ ...r, estado: 'provisoria' }, respondeu, em(60))); assert.ok(!A.esperaDezMinutos(r, respondeu, em(12)));
    assert.ok(!A.esperaDezMinutos({ ...r, inicio: '2026-12-28T19:00:00Z' }, respondeu, Date.parse('2026-12-28T18:00:00Z')), 'reunião de 28/12 fica como estava');
  },
  async '6a lembrete para todos: modelo fora da janela e sem conversa; equipe na conversa não segura; descadastro sim'() {
    const w = mundo(); w.log.modeloOk = true; const env = []; const base = { sb: w.sb, cfg: { modo: 'ligado', teste: [] }, enviar: async (c, t) => { env.push(t); return 'id'; }, agoraMs: Date.parse('2026-12-28T16:00:00Z'), d: w.d };
    Object.assign(w.hs[0], { reservado_em: 'x', telefone: TEL, estado: 'confirmada', lembrar: true, nome: 'Paulo Teste', email: 'paulo@exemplo.com' });
    const roda = async (conv) => { delete w.hs[0].lembrete_em; w.sb.conv = conv; await A.rodadaAgenda(base); return w.hs[0].lembrete_status; };
    assert.equal(await roda({ telefone: TEL, nome: 'Paulo Teste', ultima_msg_deles_em: '2026-12-25T12:00:00Z' }), 'enviado_modelo');
    assert.equal(w.log.modelos[0].telefone, TEL); assert.equal(w.log.modelos[0].nome, 'Paulo'); assert.equal(w.log.emails.length, 1, 'WhatsApp e e-mail (dono, 28/12)'); assert.match(w.log.emails[0].text, /wa\.me\/551151044959\?text=Confirmo/); assert.equal(w.log.avisos.at(-1), '🔔 Reunião em 1 hora: Paulo Teste');
    assert.equal(await roda(undefined), 'enviado_modelo'); assert.equal(w.log.modelos[1].telefone, TEL); assert.ok(w.log.modelos[1].novaConversa);
    assert.equal(await roda({ telefone: TEL, ultima_msg_deles_em: '2026-12-28T12:00:00Z', ia_pausada_ate: '2026-12-28T20:00:00Z' }), 'enviado'); assert.equal(env.length, 1);
    assert.equal(await roda({ telefone: TEL, ultima_msg_deles_em: '2026-12-25T12:00:00Z', optout_em: '2026-12-26T00:00:00Z' }), 'optout'); assert.equal(w.log.modelos.length, 2); assert.equal(w.log.emails.length, 3, 'descadastro não recebe e-mail');
  },
  async '6b "ok" ao horário combinado pela equipe confirma sem falar com a pessoa'() {
    const w = mundo(); Object.assign(w.hs[0], { reservado_em: 'x', telefone: TEL, estado: null, nome: 'Paulo Teste' });
    const nossa = { autor: 'equipe', texto: 'Surgiu um compromisso às 11h. Consigo te atender hoje às 14h, já reservado. Me confirma por aqui?' };
    const c = (falas, x = nossa) => A.confirmarCombinadoPelaEquipe({ sb: w.sb, tel: TEL, falas, ultimaNossa: x, agoraMs: AGORA, d: w.d });
    for (const [f, x] of [[['Ok, mas às 15h']], [['não posso']], [['Ok'], { ...nossa, autor: 'ia' }], [['Ok'], { autor: 'equipe', texto: 'Me confirma a cidade?' }], [['Ok'], { autor: 'equipe', texto: 'Pode ser às 16h?' }], [['Ok'], undefined]]) {
      if (x === undefined && f[0] === 'Ok') assert.equal(await A.confirmarCombinadoPelaEquipe({ sb: w.sb, tel: TEL, falas: f }), false); else assert.equal(await c(f, x), false);
    }
    assert.equal(w.hs[0].estado, null);
    assert.equal(await c(['Ok']), true); assert.equal(w.hs[0].estado, 'confirmada'); assert.equal(w.log.avisos.length, 1);
    assert.equal(await c(['Ok']), false, 'já confirmada: não avisa de novo');
  },
  async '7 banco fora: não diz que reservou e passa à equipe'() {
    const w = mundo({ quebra: true }); const r = await w.exec(TEL, reservar('2026-12-28 14:00'), ['14h']);
    assert.match(r.texto, /ainda não reservei/); assert.ok(r.escalar);
    assert.ok((await A.lerAgenda(w.sb, TEL)).erro); assert.equal((await A.lerModoAgenda(w.sb)).modo, 'desligado');
  },
  async '8 sem link /agendar nem "marcado" inventado'() {
    const t = 'Perfeito! Sua reunião está marcada para as 15h.\nEscolha aqui: https://www.bidprobrasil.com.br/#/agendar';
    assert.equal(A.limparTextoAgenda(t).texto, 'Perfeito!');
    assert.equal(A.limparTextoAgenda('Seu pagamento foi confirmado.', null, { estrito: false }).tirou, null);
    assert.equal(A.limparTextoAgenda('O leilão é dia 10, às 14h.').tirou, null);
  },
  async '9 hora diferente da que ela disse: pergunta em vez de reservar'() {
    const w = mundo(); const r = await w.exec(TEL, reservar('2026-12-28 14:00'), ['pode às 15h']);
    assert.ok(!w.hs[0].reservado_em); assert.match(r.texto, /Qual fica melhor/);
    assert.deepEqual(A.horasCitadas(['às 2 da tarde']), [2]); await w.exec(TEL, reservar('2026-12-28 14:00'), ['às 2 da tarde']); assert.ok(w.hs[0].reservado_em);
  },
  async '11 só "10" à lista de horários reserva o único que casa; na dúvida, não'() {
    const w = mundo(); const agenda = await A.lerAgenda(w.sb, TEL); const oferta = { tipo: A.TIPO_AGENDA, texto: A.textoOferta(agenda.livres, AGORA) };
    const at = (falas, nossa = oferta) => A.atalhoAgenda({ sb: w.sb, tel: TEL, conv: { nome: 'Paulo Teste' }, falas, ultimaNossa: nossa, agenda, agoraMs: AGORA, d: w.d });
    for (const f of ['12', '10 mil', 'não', 'tenho 15 anos', '14', 'terça 15', 'ok', '14 ou 15']) assert.equal(await at([f]), null, f);
    assert.equal(await at(['15'], { texto: 'Quantos imóveis você tem?' }), null, 'sem oferta não é hora');
    assert.ok(w.hs.every((h) => !h.reservado_em));
    const dois = [{ inicio: '2026-12-28T13:00:00.000Z' }, { inicio: '2026-12-29T13:00:00.000Z' }]; const t2 = A.textoOferta(dois, AGORA);
    assert.equal(A.horarioEscolhido(['10'], t2, dois, AGORA), null, 'dois dias com 10h: pergunta');
    assert.equal(A.horarioEscolhido(['Dez, na terça'], t2, dois, AGORA), dois[1]); assert.equal(A.horarioEscolhido(['amanhã às 10h'], t2, dois, AGORA), dois[1]);
    assert.match((await at(['15'])).texto, /^Confirmado, Paulo! .*às 15h/); assert.ok(w.hs[1].reservado_em);
  },
  async '12 dia da semana diferente do pedido: não reserva e avisa'() {
    const w = mundo(); const r = await w.exec(TEL, reservar('2026-12-28 14:00'), ['domingo às 14']);
    assert.ok(!w.hs[0].reservado_em); assert.match(r.texto, /no domingo eu não tenho horário livre/i); assert.match(r.texto, /segunda|hoje|amanhã/);
    assert.deepEqual(A.diasCitados(['a segunda opção', 'segunda praça']), []); assert.deepEqual(A.diasCitados(['Terça-feira']), [2]);
    await w.exec(TEL, reservar('2026-12-28 14:00'), ['segunda às 14h']); assert.ok(w.hs[0].reservado_em);
  },
  async '13 lista de dias e horas escrita pela IA sai'() {
    const t = 'Tenho sim!\nDomingo, 28/12: 10h, 11h, 14h\nSegunda, 29/12:\n9h, 10h e 15h';
    assert.equal(A.limparTextoAgenda(t).texto, 'Tenho sim!'); assert.equal(A.limparTextoAgenda(t).tirou, 'horario');
    for (const ok of ['O leilão é segunda, às 14h.', 'Você prefere apartamento ou casa: o que combina mais?']) assert.equal(A.limparTextoAgenda(ok).tirou, null, ok);
  },
  async '14 a mesma lista não se repete a quem só disse ok ou adiou'() {
    const w = mundo(); const of1 = await w.exec(TEL, { acao: 'oferecer', pref: '' }, ['quero sim']); const nossas = [of1.texto];
    const r = await w.exec(TEL, { acao: 'oferecer', pref: '' }, ['Meus filhos vão entrar em contato'], { nossas });
    assert.doesNotMatch(r.texto, /horários livres/); assert.match(r.texto, /Quando quiser marcar/);
    assert.equal((await w.exec(TEL, { acao: 'oferecer', pref: '' }, ['Ok'], { nossas: [...nossas, r.texto] })).texto, 'Combinado!');
    assert.match((await w.exec(TEL, { acao: 'oferecer', pref: '' }, ['quais horários tem?'], { nossas })).texto, /horários livres/);
  },
  async '15 pedido de confirmação por modelo no dia marcado: uma vez, na hora certa, e o "Confirmo" devolve o link'() {
    const w = mundo(); const DOM = Date.parse('2026-12-27T13:00:00Z'); // domingo, 10h
    Object.assign(w.hs[0], { telefone: TEL, estado: 'confirmada', nome: 'Paulo Teste', reservado_em: '2026-12-24T12:00:00Z', confirmar_em: '2026-12-27T13:00:00Z', confirmar_tel: TEL });
    w.sb.conv = { telefone: TEL, nome: 'Paulo Teste', ultima_msg_deles_em: '2026-12-24T23:30:00Z' };
    let st = 'PENDING'; w.d.modelos = async () => [{ ...MODELOS.find((m) => m.name === 'reuniao_confirma'), status: st }]; w.d.enviarModelo = async (tel, t, v) => { w.log.modelos.push(v); return 'wamid1'; };
    const roda = (agoraMs) => A.pedirConfirmacoes({ sb: w.sb, enviar: async () => 'id', agoraMs, d: w.d });
    await roda(DOM - 60e3); await roda(DOM); assert.equal(w.log.modelos.length, 0, 'antes da hora ou sem aprovação não sai'); assert.ok(!w.hs[0].confirmar_status);
    st = 'APPROVED'; await roda(Date.parse('2026-12-28T01:00:00Z')); assert.equal(w.log.modelos.length, 0, 'às 22h não sai');
    await roda(DOM); await roda(DOM + 300e3); assert.deepEqual(w.log.modelos, [['Paulo', 'amanhã (28/12), às 14h']]);
    assert.equal(w.hs[0].confirmar_status, 'enviado'); assert.equal(w.log.msgs.length, 1); assert.equal(w.log.msgs[0].tipo, A.TIPO_CONFIRMAR); assert.match(w.log.msgs[0].texto, /marcada para amanhã \(28\/12\), às 14h/);
    assert.equal(w.log.avisos.length, 0);
    const r = await A.atalhoAgenda({ sb: w.sb, tel: TEL, conv: w.sb.conv, falas: ['Confirmo'], ultimaNossa: w.log.msgs[0], agenda: await A.lerAgenda(w.sb, TEL), agoraMs: DOM, d: w.d });
    assert.ok(r.texto.includes(`${L}fixa0`)); assert.equal(await A.atalhoAgenda({ sb: w.sb, tel: TEL, conv: w.sb.conv, falas: ['Prefiro outro horário'], ultimaNossa: w.log.msgs[0], agenda: await A.lerAgenda(w.sb, TEL), agoraMs: DOM, d: w.d }), null, 'trocar vai para a IA');
    // Sem data escolhida: 24 h antes (sábado não, domingo às 14h sim); marcada com menos de 24 h não recebe.
    const VESP = Date.parse('2026-12-27T17:00:00Z'); const seg = { telefone: TEL, inicio: w.hs[0].inicio, reservado_em: '2026-12-24T12:00:00Z' };
    assert.ok(!A.confirmacaoDevida(seg, VESP - 60e3)); assert.ok(A.confirmacaoDevida(seg, VESP)); assert.ok(!A.confirmacaoDevida({ ...seg, reservado_em: '2026-12-27T18:00:00Z' }, VESP + 7200e3));
    assert.ok(!A.confirmacaoDevida({ ...seg, confirmar_em: '2026-12-26T13:00:00Z', confirmar_tel: T2 }, VESP - 60e3), 'data de outra pessoa não vale');
    // Conversa aberta: mensagem comum, sem gastar modelo; fechada, modelo. Pediu para sair, prazo vencido e falha da Meta.
    delete w.hs[0].confirmar_em;
    const de_novo = async (conv, t = VESP) => { delete w.hs[0].confirmar_status; w.sb.conv = { telefone: TEL, ultima_msg_deles_em: '2026-12-24T23:30:00Z', ...conv }; await roda(t); return w.hs[0].confirmar_status; };
    const papo = { ultima_msg_deles_em: '2026-12-27T13:00:00Z' };
    assert.equal(await de_novo(papo), 'enviado'); assert.equal(w.log.modelos.length, 1); assert.equal(await de_novo(papo, Date.parse('2026-12-28T13:05:00Z')), 'enviado'); assert.equal(w.log.modelos.length, 2);
    assert.equal(await de_novo({ ia_pausada_ate: '2026-12-27T20:00:00Z' }), undefined); assert.equal(await de_novo({ optout_em: 'x' }), 'optout'); assert.equal(await de_novo({ canal: 'evolution' }), 'outro_numero');
    const TARDE = Date.parse('2026-12-28T15:30:00Z'); assert.equal(await de_novo({}, TARDE), 'fora_do_prazo'); assert.equal(w.log.avisos.length, 0);
    st = 'PENDING'; assert.equal(await de_novo({}), undefined); assert.match(await de_novo({}, TARDE), /não foi aprovado a tempo/); assert.equal(w.log.avisos.length, 1);
    st = 'APPROVED'; w.d.enviarModelo = async () => { throw new Error('Meta 400'); }; assert.match(await de_novo({}), /^falhou: Meta 400/); assert.equal(w.log.modelos.length, 2);
  },
  async '9b caso de 28/12: marcador com um colchete, data escrita e "já reservei" sem reserva'() {
    const { normalizarMarcadores, semMarcadores } = await import('../../api/_wa-agenda-marcador.js');
    const { limparSaidaWa } = await import('../../api/whatsapp-responder.js');
    const cru = '[AGENDA: reservar=2026-12-29 09:00]\n\nQual é o seu e-mail?';
    assert.equal(A.lerPedidoAgenda(normalizarMarcadores(cru)).inicio, '2026-12-29T12:00:00.000Z');
    for (const s of ['[[AGENDA: link]]', '[[ESCALAR]]', '[[PERFIL: busca=imovel; capital=?]]']) assert.equal(normalizarMarcadores(s), s, 'o certo não muda');
    assert.equal(normalizarMarcadores('[ESCALAR] [[AGENDA: link]'), '[[ESCALAR]] [[AGENDA: link]]'); assert.equal(semMarcadores('oi [áudio] [Confirmo]'), 'oi [áudio] [Confirmo]');
    assert.equal(limparSaidaWa(cru), 'Qual é o seu e-mail?', 'marcador nunca chega à pessoa');
    const w = mundo(); const livres = w.hs; const lista = A.textoOferta(livres, AGORA); const porta = 'Quando quiser marcar, é só me dizer o dia e a hora por aqui.';
    for (const nossa of [lista, porta]) for (const f of ['29 . 12 as 9.00hs', '29.12.aw 9.00hs', '29/12 às 9h', 'Terça feira 29 12 as 9 horas']) assert.equal(A.horarioEscolhido([f], nossa, livres, AGORA), livres[2], `${f} | ${nossa.slice(0, 12)}`);
    for (const f of ['9h', '30/12 às 9h', '29/12', '29/12 às 11h', '29/12 não posso às 9h', '29/12 às 9h ou às 14h']) assert.equal(A.horarioEscolhido([f], porta, livres, AGORA), null, f);
    assert.equal(A.horarioEscolhido(['29/12 às 9h'], 'Qual cidade?', livres, AGORA), null);
    const r = await w.exec(TEL, reservar('2026-12-29 09:00'), ['29.12.aw 9.00hs']); assert.match(r.texto, /^Confirmado/); assert.ok(w.hs[2].reservado_em);
    const l = A.limparTextoAgenda('Obrigado! Anotei o e-mail e já deixei sua reunião reservada para amanhã, dia 29/12, às 9h. 😊', null, { estrito: false });
    assert.equal(l.tirou, 'afirmou'); assert.doesNotMatch(l.texto, /reservada/);
    assert.equal(A.limparTextoAgenda('Sua vaga na palestra está confirmada, olhe o e-mail.').tirou, null);
  },
  async '16 evento do Google que ficou para trás é criado uma vez, com o convite; API fora encerra a rodada sem gravar'() {
    const w = mundo(); const eventos = [];
    Object.assign(w.hs[0], { pendente: true, reservado_em: 'x', telefone: TEL, estado: 'confirmada', nome: 'Paulo Teste', email: 'paulo@exemplo.com' });
    Object.assign(w.hs[1], { pendente: true, reservado_em: 'x', telefone: T2, estado: 'confirmada', nome: 'Ana Teste' });
    let n = 0; w.d.criarEvento = async () => { n++; throw new Error('API desativada'); };
    assert.deepEqual(await A.completarEventos({ sb: w.sb, agoraMs: AGORA, d: w.d }), { agenda_eventos: 0, agenda_eventos_erro: 1 }); assert.equal(n, 1); assert.ok(!w.hs[0].gcal_evento_id);
    w.d.criarEvento = async (e) => { eventos.push(e); return { eventId: `ev${eventos.length}` }; };
    assert.deepEqual(await A.completarEventos({ sb: w.sb, agoraMs: AGORA, d: w.d }), { agenda_eventos: 2 }); assert.deepEqual(await A.completarEventos({ sb: w.sb, agoraMs: AGORA, d: w.d }), {});
    assert.deepEqual(eventos[0].convidados, [{ email: 'paulo@exemplo.com', nome: 'Paulo Teste' }]); assert.deepEqual(eventos[1].convidados, []); assert.equal(w.hs[1].gcal_evento_id, 'ev2');
  },
  async '17 todo aviso de reunião leva a pessoa (é por ela que o banco decide se o Romualdo recebe)'() {
    const w = mundo(); await w.exec(TEL, reservar('2026-12-28 14:00'), ['pode ser às 14h']);
    assert.ok(w.log.pessoas.length); assert.ok(w.log.pessoas.every((t) => t === TEL));
  },
  async '18 conversa aberta: o pedido de 24 h sai em mensagem comum, uma vez; falando agora, espera'() {
    const w = mundo(); const env = []; const T = Date.parse('2026-12-27T17:00:00Z');
    Object.assign(w.hs[0], { telefone: TEL, estado: 'confirmada', nome: 'Paulo Teste', reservado_em: '2026-12-24T12:00:00Z' });
    w.d.modelos = async () => { throw new Error('não devia gastar modelo'); };
    const roda = (ult, agoraMs = T) => { w.sb.conv = { telefone: TEL, nome: 'Paulo Teste', ultima_msg_deles_em: ult }; return A.pedirConfirmacoes({ sb: w.sb, enviar: async (c, t, tipo) => { env.push([t, tipo]); return 'id'; }, agoraMs, d: w.d }); };
    await roda('2026-12-27T16:50:00Z'); assert.equal(env.length, 0, 'falou há 10 min');
    await roda('2026-12-27T13:00:00Z'); await roda('2026-12-27T13:00:00Z', T + 300e3);
    assert.equal(env.length, 1); assert.match(env[0][0], /^Oi, Paulo\. .*amanhã \(28\/12\), às 14h.*Você confirma/); assert.equal(env[0][1], A.TIPO_CONFIRMAR);
    assert.equal(w.hs[0].confirmar_status, 'enviado'); assert.ok(w.hs[0].confirmar_enviado_em);
  },
  async '19 aviso 3 h antes de quem não confirmou: uma vez; quem confirmou, não'() {
    const w = mundo(); const T = Date.parse('2026-12-28T14:00:00Z'); // 11h; reunião às 14h
    const novo = (x) => { Object.assign(w.hs[0], { telefone: TEL, estado: 'confirmada', nome: 'Paulo Teste', reservado_em: '2026-12-24T12:00:00Z', confirmar_status: 'enviado', confirmar_enviado_em: '2026-12-27T17:00:00Z', presenca_em: null, sem_resposta_aviso_em: null, ...x }); w.log.avisos.length = 0; w.log.corpos = []; };
    const roda = (agoraMs = T) => A.avisarSemResposta({ sb: w.sb, agoraMs, d: w.d });
    w.sb.conv = { telefone: TEL, ultima_msg_deles_em: '2026-12-26T12:00:00Z' };
    novo(); await roda(T - 60e3); assert.equal(w.log.avisos.length, 0, 'antes das 3 h'); await roda(); await roda(T + 300e3);
    assert.equal(w.log.avisos.length, 1); assert.match(w.log.corpos[0], /Não respondeu/);
    w.sb.conv = { telefone: TEL, ultima_msg_deles_em: '2026-12-27T18:00:00Z' }; novo(); await roda(); assert.match(w.log.corpos[0], /leia a conversa/);
    novo({ confirmar_status: 'em_conversa' }); await roda(); assert.match(w.log.corpos[0], /não saiu/);
    for (const x of [{ presenca_em: 'x' }, { confirmar_status: 'falhou: Meta 400' }, { reservado_em: '2026-12-28T10:00:00Z' }]) { novo(x); await roda(); assert.equal(w.log.avisos.length, 0, JSON.stringify(x)); }
  },
  async '20 "Confirmo" sem e-mail: devolve o link e pede o e-mail; com e-mail ou perto da hora, não pede'() {
    const w = mundo(); Object.assign(w.hs[0], { telefone: TEL, estado: 'confirmada', nome: 'Paulo Teste', reservado_em: 'x' });
    const sim = async (agoraMs = AGORA) => A.atalhoAgenda({ sb: w.sb, tel: TEL, conv: { nome: 'Paulo Teste' }, falas: ['Confirmo'], ultimaNossa: { tipo: A.TIPO_CONFIRMAR }, agenda: await A.lerAgenda(w.sb, TEL), agoraMs, d: w.d });
    assert.match((await sim()).texto, /melhor e-mail/); assert.ok(w.hs[0].presenca_em);
    assert.doesNotMatch((await sim(Date.parse(w.hs[0].inicio) - 3600e3)).texto, /e-mail/);
    w.hs[0].email = 'paulo@exemplo.com'; assert.doesNotMatch((await sim()).texto, /e-mail/);
  },
  async '21 e-mail no lugar do nome do contato entra na reserva'() {
    const w = mundo(); await w.exec(TEL, reservar('2026-12-28 14:00'), ['pode ser às 14h'], { conv: { nome: 'Paulo@Exemplo.com' } });
    assert.equal(w.hs[0].email, 'paulo@exemplo.com');
  },
  async '22 sala falhou: não entrega o link sem transcrição; a rodada cria a sala e manda o certo'() {
    const w = mundo(); const criar = w.d.criarSala; w.d.criarSala = async () => ({ sala: null, motivo: 'Google 503' });
    const sb = async (m, p, b) => { const r = await w.sb(m, p, b); if (p === 'rpc/agenda_reservar' && r.ok) { const quando = new Date(AGORA + 35 * 60e3).toISOString(); w.hs.find((h) => h.id === r.reserva.id).reservado_em = quando; r.reserva.reservado_em = quando; } return r; };
    const r = await A.executarAgenda({ sb, tel: TEL, conv: { nome: 'Paulo Teste' }, pedido: reservar('2026-12-28 14:00'), falas: ['14h'], agoraMs: AGORA, d: w.d });
    assert.match(r.texto, /^Confirmado/); assert.ok(r.texto.includes(A.LINK_EM_BREVE)); assert.doesNotMatch(r.texto, /https/); assert.ok(!w.hs[0].gcal_evento_id); assert.match(w.log.corpos[0], /tenta de novo/);
    assert.doesNotMatch((await w.exec(TEL, { acao: 'link' }, ['me manda o link'])).texto, /https/);
    w.hs[0].pendente = true; await A.completarEventos({ sb: w.sb, agoraMs: AGORA, d: w.d }); assert.ok(!w.hs[0].gcal_evento_id, 'convite espera a sala');
    w.sb.conv = { telefone: TEL, ultima_msg_deles_em: new Date(AGORA).toISOString() }; const env = []; const enviar = async (_c, t) => { env.push(t); return true; };
    const gs = () => A.garantirSalas({ sb: w.sb, enviar, agoraMs: AGORA, d: w.d }); const mudo = console.warn; console.warn = () => {};
    assert.equal((await gs()).agenda_salas_erro, 1); console.warn = mudo; assert.equal(env.length, 0);
    w.d.criarSala = criar; assert.equal((await gs()).agenda_salas, 1); assert.equal(env.length, 1); assert.ok(env[0].includes(`${L}propria`)); await gs(); assert.equal(env.length, 1);
    const antiga = { inicio: '2026-12-29T17:00:00Z', reservado_em: '2026-12-26T12:00:00Z' }; assert.ok(!A.salaPendente(antiga, AGORA), 'o que já estava marcado fica como está');
    assert.ok(!A.salaPendente({ inicio: '2026-12-28T17:00:00Z', reservado_em: '2026-12-28T13:00:00Z' }, Date.parse('2026-12-28T15:30:00Z')), 'a menos de 2 h vale o link fixo');
  },
  async '23 sem confirmação até as 20h da véspera: cancela só quem foi avisado; quem escreveu vai para a equipe'() {
    assert.equal(new Date(A.prazoConfirmar('2026-12-29T12:00:00Z')).toISOString(), '2026-12-28T23:00:00.000Z');
    const longe = { inicio: '2026-12-30T12:00:00Z', meet_url: 'x', reservado_em: 'x' };
    assert.match(A.textoConfirmado('Ana', longe, AGORA), /20h da véspera, a reunião é cancelada\.\n\nQual é o seu melhor e-mail/); assert.doesNotMatch(A.textoConfirmado('Ana', { ...longe, presenca_em: 'x' }, AGORA), /cancelada/);
    assert.doesNotMatch(A.textoConfirmado('Ana', { ...longe, inicio: '2026-12-28T18:00:00Z' }, AGORA), /cancelada/);
    const w = mundo(); const h = w.hs[2]; const PED = Date.parse('2026-12-28T13:00:00Z'), FIM = Date.parse('2026-12-28T23:00:00Z'); const env = []; const enviar = async (_c, t) => { env.push(t); return true; };
    const novo = (x) => { Object.assign(h, { telefone: TEL, estado: 'confirmada', nome: 'Paulo Teste', reservado_em: '2026-12-26T12:00:00Z', gcal_evento_id: 'ev9', confirmar_status: null, confirmar_prazo_em: null, presenca_em: null, sem_resposta_aviso_em: null, confirmouAgora: false, ...x }); env.length = 0; w.log.avisos.length = 0; w.log.cancelados.length = 0; w.log.modelos.length = 0; w.log.msgs.length = 0; };
    const aprov = (...ns) => { w.d.modelos = async () => ns.map((n) => ({ ...MODELOS.find((m) => m.name === n), status: 'APPROVED' })); }; w.d.enviarModelo = async (_t, t, v) => { w.log.modelos.push(t.name); return 'w' + v.length; };
    const pedir = (agoraMs = PED) => A.pedirConfirmacoes({ sb: w.sb, enviar, agoraMs, d: w.d }); const cancelar = (agoraMs = FIM) => A.cancelarSemConfirmacao({ sb: w.sb, enviar, agoraMs, d: w.d });
    w.sb.conv = { telefone: TEL, nome: 'Paulo Teste', ultima_msg_deles_em: '2026-12-26T12:00:00Z' };
    // Marcada antes da regra e modelo sem o prazo: não foi avisada, não cancela.
    aprov('reuniao_confirma'); novo(); await pedir(); assert.equal(h.confirmar_status, 'enviado'); assert.ok(!h.confirmar_prazo_em); await cancelar(); assert.ok(h.reservado_em);
    // O modelo com prazo avisa: antes das 20h nada; às 20h cancela, avisa a pessoa e a equipe e tira do Google.
    aprov('reuniao_confirma', 'reuniao_confirma_prazo', 'reuniao_cancelada'); novo(); await pedir(); assert.deepEqual(w.log.modelos, ['reuniao_confirma_prazo']);
    await cancelar(FIM - 60e3); assert.ok(h.reservado_em); assert.equal((await cancelar()).agenda_canceladas_sem_confirmacao, 1); assert.ok(!h.reservado_em); assert.deepEqual(w.log.cancelados, ['ev9']); assert.equal(w.log.modelos.length, 1, 'cancelamento nunca gasta modelo pago'); assert.equal(env.length, 0); assert.match(w.log.avisos.at(-1), /não confirmou/);
    const emails = []; w.d.email = async (m) => { emails.push(m); return { ok: true }; };
    novo({ email: 'a@b.com' }); aprov('reuniao_confirma'); await pedir(); assert.equal(emails.length, 1); assert.match(emails[0].text, /cancelada/); assert.match(emails[0].text, /20h/); assert.match(emails[0].html, /text=Confirmo"/); assert.ok(h.confirmar_prazo_em, 'o e-mail com o prazo vale como aviso');
    w.sb.caixa = [{ id: 1 }]; await cancelar(); assert.ok(h.reservado_em, 'respondeu o e-mail: a equipe decide'); assert.match(w.log.avisos.at(-1), /respondeu, mas não confirmou/); w.sb.caixa = [];
    await cancelar(); assert.ok(!h.reservado_em); assert.equal(emails.length, 2); assert.match(emails[1].text, /foi cancelada/); assert.equal(w.log.modelos.length, 1);
    w.d.email = async () => ({ ok: false, error: 'x' }); const mudo = console.error; console.error = () => {}; novo({ email: 'a@b.com' }); await pedir(); console.error = mudo; assert.equal(h.confirmar_status, 'enviado'); assert.ok(!h.confirmar_prazo_em, 'e-mail que falhou não avisa prazo');
    // Avisada ao marcar (reserva nova): vale até com o modelo antigo.
    aprov('reuniao_confirma'); novo({ reservado_em: '2026-12-28T18:00:00Z', inicio: '2026-12-30T12:00:00Z' }); await pedir(PED + 24 * 3600e3); assert.equal(h.confirmar_prazo_em, '2026-12-29T23:00:00.000Z'); h.inicio = '2026-12-29T12:00:00Z';
    // Conversa aberta: o prazo vai na mensagem comum. Pedido depois das 18h: sem prazo.
    novo(); w.sb.conv.ultima_msg_deles_em = '2026-12-28T10:00:00Z'; await pedir(); assert.match(env[0], /até as 20h de hoje, ela será cancelada/); assert.ok(h.confirmar_prazo_em);
    novo(); await pedir(FIM - 3600e3); assert.doesNotMatch(env[0], /cancelada/); assert.ok(!h.confirmar_prazo_em);
    // Confirmou depois do pedido, ou no mesmo instante: fica. Escreveu sem confirmar: a equipe decide, um aviso só.
    const pedido = { confirmar_status: 'enviado', confirmar_enviado_em: '2026-12-28T13:00:00Z', confirmar_prazo_em: '2026-12-28T23:00:00Z' };
    for (const x of [{ presenca_em: '2026-12-28T15:00:00Z' }, { confirmouAgora: true }]) { novo({ ...pedido, ...x }); await cancelar(); assert.ok(h.reservado_em); assert.equal(w.log.avisos.length + env.length, 0); }
    w.sb.conv.ultima_msg_deles_em = '2026-12-28T16:00:00Z'; novo(pedido); await cancelar(); await cancelar(); assert.ok(h.reservado_em); assert.equal(w.log.avisos.length, 1); assert.match(w.log.avisos[0], /respondeu, mas não confirmou/);
  },
  async '10 chave e marcador'() {
    assert.ok(!A.agendaLigada({ modo: 'desligado', teste: [TEL] }, TEL)); assert.ok(A.agendaLigada({ modo: 'teste', teste: [TEL] }, '550000000001')); assert.ok(!A.agendaLigada({ modo: 'teste', teste: [TEL] }, T2));
    assert.equal(A.lerPedidoAgenda('oi'), null); assert.deepEqual(A.lerPedidoAgenda('[[AGENDA: reservar=amanhã]]'), { acao: 'oferecer', pref: '' });
    assert.equal(reservar('2026-12-28 14:00').inicio, '2026-12-28T17:00:00.000Z');
  },
};
let ruins = 0;
for (const [n, f] of Object.entries(testes)) { try { await f(); console.log('ok   ', n); } catch (e) { ruins++; console.log('FALHA', n, '\n', e.message); } }
process.exit(ruins ? 1 : 0);
