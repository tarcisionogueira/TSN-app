/** Quem escreve pelo botão do e-mail de oportunidades (29/12): o Fred sabe a origem e não empurra a palestra. Sem rede. */
process.env.VITE_SUPABASE_URL ||= 'http://x.test'; process.env.SUPABASE_SERVICE_KEY ||= 'x';
const { veioDoEmail, textoVeioDoEmail, chegouPeloWorkshop } = await import('../../api/whatsapp-responder.js');
let falhas = 0; const ok = (c, m) => { console.log(`  ${c ? '✓' : '✗'} ${m}`); if (!c) falhas++; };
const ha = (d) => new Date(Date.now() - d * 86400000).toISOString();
ok(veioDoEmail({ email_origem_em: ha(1) }) && !veioDoEmail({ email_origem_em: ha(40) }) && !veioDoEmail({}) && !veioDoEmail(null), 'vale por 30 dias');
ok(!veioDoEmail({ email_origem_em: ha(5), origem_em: ha(1), origem: {} }), 'voltou depois por anúncio: vale o anúncio');
ok(!chegouPeloWorkshop({ conv: { origem: { source_type: 'ad' }, origem_em: ha(9), email_origem_em: ha(1) } }) && chegouPeloWorkshop({ conv: { origem: { source_type: 'ad' }, origem_em: ha(1) } }), 'não recebe o convite da palestra; quem veio só do anúncio recebe');
const g = textoVeioDoEmail({ email_origem_em: ha(1) }, { role: 'explorador' }), p = textoVeioDoEmail({ email_origem_em: ha(1) }, { role: 'top2' });
ok(/Assessoria, curso ou Investidor Pro/.test(g) && !/Assessoria, curso/.test(p) && textoVeioDoEmail({}) === '', 'gratuito: uma das três soluções; pago: não oferece o que já tem');
process.exit(falhas ? 1 : 0);
