/**
 * Reserva de e-mail (29/12, dono): jurídico, contabilidade, leiloeiros, juntas e equipe sempre têm vaga,
 * mesmo num dia de campanha. Usa o módulo real com o banco simulado (o mesmo contador do dia).
 */
process.env.VITE_SUPABASE_URL = 'http://banco.test'; process.env.SUPABASE_SERVICE_KEY = 'x';
delete process.env.RESEND_FRANQUIA_MENSAL;
let falhas = 0;
const ok = (c, m) => { console.log(`${c ? '  ✓' : '  ✗ FALHOU:'} ${m}`); if (!c) falhas++; };
let contador = 0, mes = 0, mesQuebrado = false;
globalThis.fetch = async (url, o = {}) => {
  const u = String(url);
  if (u.includes('/rpc/reservar_orcamento_email')) {
    const { p_teto } = JSON.parse(o.body);
    if (contador >= p_teto) return Response.json({ permitido: false });
    contador++; return Response.json({ permitido: true });
  }
  if (u.includes('/emails_uso_dia')) return mesQuebrado ? new Response('erro', { status: 500 }) : Response.json([{ reservado: mes }]);
  throw new Error('chamada inesperada ' + u);
};
let v = 0;
const carregar = (teto) => { process.env.RESEND_TETO_DIARIO = teto; contador = 0; return import(`../../api/_email.js?v=${++v}`); };
const encher = async (m, tipo) => { let n = 0; while ((await m.reservarOrcamentoEmail(tipo)).permitido) n++; return n; };
const ESSENCIAIS = ['caixa_equipe', 'juridico_caso', 'juridico_lembrete', 'juridica_preliminar', 'parecer_juridico', 'devolutivas_juridico', 'email_caso_leiloeiro', 'email_caso_juridico', 'pedido_documento_leiloeiro', 'pedido_documento_leiloeiro_auto', 'proposta_veiculo_leiloeiro', 'acompanhamento_caso', 'contabilidade_pacote', 'cobranca_posicao', 'atendimento_advogado'];

let m = await carregar('2000');
for (const t of ['convite_lanc-20270105', 'lembrete_lanc-20270105']) ok(m.ehEnvioEmMassa(t) && !m.ehEnvioPrioritario(t), `${t} é campanha: não toma a vaga dos essenciais`);
ok(ESSENCIAIS.every((t) => m.ehEnvioPrioritario(t)), 'jurídico, contabilidade, leiloeiro e equipe são prioritários');
ok(['convite_leiloeiro', 'oportunidades', 'divulgacao_produto', 'boas_vindas', 'relatorio_interno', undefined].every((t) => !m.ehEnvioPrioritario(t)), 'campanha, convite em lote e aviso automático não são');
await encher(m, 'divulgacao_produto'); const aposMassa = contador;
ok(await encher(m, 'boas_vindas') === 30, 'depois da campanha o cliente ainda tem 30 vagas');
ok(await encher(m, 'juridico_caso') === 210, 'com campanha e avisos esgotados, sobram 210 vagas para os essenciais');
ok(aposMassa === 1750 && contador === 1990, 'as últimas 10 vagas do dia continuam do cadastro');

m = await carregar('100');
await encher(m, 'oportunidades'); await encher(m, 'boas_vindas');
ok(contador === 80 && await encher(m, 'contabilidade_pacote') === 10, 'no plano grátis nada muda: 80 gerais e 10 essenciais');

mes = 45000; m = await carregar('2000');
ok((await m.reservarOrcamentoEmail('campanha_x')).motivo === 'franquia_mensal_reservada', 'campanha para em 90% da franquia do mês');
ok((await m.reservarOrcamentoEmail('juridico_caso')).permitido && (await m.reservarOrcamentoEmail('boas_vindas')).permitido, 'essencial e cliente seguem saindo');
mes = 44999; m = await carregar('2000');
ok((await m.reservarOrcamentoEmail('campanha_x')).permitido, 'abaixo de 90% a campanha sai');
mesQuebrado = true; m = await carregar('2000');
ok(!(await m.reservarOrcamentoEmail('campanha_x')).permitido && (await m.reservarOrcamentoEmail('caixa_equipe')).permitido, 'uso do mês ilegível segura só a campanha');
console.log(falhas ? `\n${falhas} falha(s)` : '\nTudo certo.');
process.exit(falhas ? 1 : 0);
