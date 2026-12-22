// Catálogo da IA vendedora do WhatsApp (01/10): preços vêm do banco, curso grátis/inativo não
// vira oferta, e-book diz que inclui 1 mês do Investidor Pro, todos os links levam o UTM da IA.
import { montarCatalogoWa } from '../../api/whatsapp-responder.js';
const t = montarCatalogoWa({
  planos: [{ plano_key: 'top2', nome: 'Investidor Pro', preco: '89.90', preco_anual: '899.00', ativo: true },
           { plano_key: 'assessorado', nome: 'Assessoria', preco: '6000', preco_vista: '5000.00', honorarios_exito_pct: '10.00', ativo: true }],
  ebooks: [{ id: 'e1', titulo: 'Lucre Antes de Arrematar', preco: 29.9, ativo: true, concede_plano: 'top2', concede_meses: 1 }],
  cursos: [{ id: 'c1', titulo: 'Comece aqui', preco: '0', ativo: true }],
});
const ok = (c, m) => { if (!c) { console.error('FALHOU:', m, '\n' + t); process.exit(1); } };
ok(t.includes('R$ 89,90/mês') && t.includes('R$ 899,00/ano'), 'preço do plano');
ok(t.includes('R$ 5.000,00 à vista') && t.includes('êxito por faixa') && t.includes('10% até R$ 2 milhões') && t.includes('mínimo R$ 7.000'), 'assessoria');
ok(t.includes('inclui 1 mês do Investidor Pro'), 'e-book com mês do sistema');
ok(t.includes('nenhum disponível ainda') && !t.includes('Comece aqui'), 'curso grátis não é oferta');
ok((t.match(/utm_medium=ia/g) || []).length === 4 && t.includes('plano_assessoria#/planos?plano=assessorado'), 'todo link com UTM da IA, assessoria inclusive');
console.log('✓ catálogo do WhatsApp: preços do banco, curso grátis fora, links rastreados');

// HashRouter: o link do plano precisa da rota DEPOIS do "#" (sem ele, /planos cai na home) e a UTM antes.
{
  const { montarCatalogoWa: m } = await import('../../api/whatsapp-responder.js');
  const t = m({ planos: [{ plano_key: 'top2', nome: 'Investidor Pro', preco: '89.90', ativo: true }] });
  const link = t.match(/https:\/\/\S+plano_pro\S*/)[0];
  if (!/\/\?utm_source=whatsapp[^#]*#\/planos$/.test(link)) throw new Error(`link do plano não abre a tela de planos: ${link}`);
  console.log('whatsapp-catalogo-venda: link do plano abre /#/planos com UTM');
}

// SDR/closer (10/12, dono): oferta registrada pelo marcador, retorno UMA vez dentro da janela de 24 h.
{
  const { lerOferta } = await import('../../api/chat-suporte.js');
  const { hojeRetornar, hojeDespedir, despedidaEsperaEvento, textoDespedida, textoOfertas, montarCatalogoWa: m } = await import('../../api/whatsapp-responder.js');
  const ok = (c, msg) => { if (!c) { console.error('FALHOU:', msg); process.exit(1); } };
  ok(lerOferta('texto\n[[OFERTA: curso]]') === 'curso', 'marcador de oferta');
  ok(lerOferta('[[OFERTA: qualquer]]') === null, 'oferta fora do vocabulário é ignorada');
  const cat = m({ cursos: [{ id: 'a', titulo: 'Barato', preco: 97, ativo: true }, { id: 'b', titulo: 'Pronto para Arrematar em 7 Dias', preco: 397, ativo: true }] });
  ok(cat.indexOf('Pronto para Arrematar') < cat.indexOf('Barato'), 'curso de maior ticket primeiro');
  // 10/12 15h Brasília = 18h UTC
  const agora = Date.parse('2026-12-10T18:00:00Z');
  const h = (x) => new Date(agora - x * 3600e3).toISOString();
  const base = { oferta_em: h(4), ultima_msg_deles_em: h(4.2), retorno_em: null, optout_em: null, ia_pausada_ate: null, escalada_em: null };
  ok(hojeRetornar(base, agora), 'oferta há 4 h sem resposta, de dia: retorna');
  ok(!hojeRetornar({ ...base, oferta_em: h(1) }, agora), 'oferta há 1 h: ainda não');
  ok(!hojeRetornar({ ...base, retorno_em: h(0.5) }, agora), 'já retornou: não repete');
  ok(!hojeRetornar({ ...base, ultima_msg_deles_em: h(3) }, agora), 'ela respondeu depois da oferta: não');
  ok(!hojeRetornar({ ...base, ultima_msg_deles_em: h(23.95) , oferta_em: h(23.9) }, agora), 'janela fechando em 3 min: tarde demais');
  ok(!hojeRetornar({ ...base, optout_em: h(1) }, agora), 'pediu para sair: não');
  ok(!hojeRetornar({ ...base, escalada_em: h(2) }, agora), 'escalou depois da oferta: humano conduz');
  // DESPEDIDA (11/12): pessoa calada, última fala nossa
  const cv = { ultima_msg_deles_em: h(7), optout_em: null, ia_pausada_ate: null, escalada_em: null, oferta_em: null, retorno_em: null, despedida_em: null };
  ok(hojeDespedir(cv, h(6.5), agora), 'calada há 6,5 h depois da nossa fala, de dia: despede');
  ok(!hojeDespedir(cv, h(2), agora), 'calada há 2 h: ainda não');
  ok(!hojeDespedir({ ...cv, despedida_em: h(1) }, h(6.5), agora), 'já se despediu: não repete');
  ok(!hojeDespedir({ ...cv, ultima_msg_deles_em: h(1) }, h(6.5), agora), 'a última fala é dela: não');
  ok(!hojeDespedir({ ...cv, escalada_em: h(6.8) }, h(6.5), agora), 'pediu humano: a equipe encerra');
  ok(!hojeDespedir({ ...cv, oferta_em: h(6.5) }, h(6.5), agora), 'retorno da oferta ainda por sair: espera');
  ok(hojeDespedir({ ...cv, oferta_em: h(6.6), retorno_em: h(3.5) }, h(3.5), agora) === false, 'retorno saiu há 3,5 h: ainda não');
  ok(hojeDespedir({ ...cv, ultima_msg_deles_em: h(23.2) }, h(2), agora), 'janela fecha em 48 min e silêncio de 2 h: despede antes de fechar');
  ok(!hojeDespedir({ ...cv, ultima_msg_deles_em: h(23.95) }, h(6.5), agora), 'janela fechando em 3 min: tarde demais');
  ok(!hojeDespedir({ ...cv, ultima_msg_deles_em: new Date(Date.parse('2026-12-11T02:00:00Z') - 7 * 3600e3).toISOString() },
    new Date(Date.parse('2026-12-11T02:00:00Z') - 6.5 * 3600e3).toISOString(), Date.parse('2026-12-11T02:00:00Z')), '23h: não despede');
  ok(textoDespedida('MARIA silva').startsWith('Maria, vou encerrar') && textoDespedida('').startsWith('Vou encerrar'), 'texto da despedida');
  // 15/12: inscrita no grupo não ouve "vou encerrar" antes da palestra
  const gr = { link: 'https://chat.whatsapp.com/Teste123', data: '2026-12-15T23:00:00.000Z' };
  const conv = { grupo_convidado_em: '2026-12-14T11:00:00Z', grupo_convidado_link: gr.link };
  ok(despedidaEsperaEvento(conv, gr, Date.parse('2026-12-15T11:00:00Z')), 'manhã da palestra: a despedida espera');
  ok(despedidaEsperaEvento(conv, gr, Date.parse('2026-12-15T23:40:00Z')), 'palestra em andamento: espera');
  ok(!despedidaEsperaEvento(conv, gr, Date.parse('2026-12-16T11:00:00Z')), 'dia seguinte: despedida normal');
  ok(!despedidaEsperaEvento({}, gr, Date.parse('2026-12-15T11:00:00Z')), 'não convidada: segue para o convite');
  ok(!despedidaEsperaEvento(conv, { ...gr, data: null }, agora) && !despedidaEsperaEvento(conv, null, agora), 'sem evento com data: normal');
  console.log('✓ despedida: só depois do silêncio, uma vez, nunca por cima de humano nem de madrugada');
  // 23h Brasília (02h UTC): fora do horário, a não ser que a janela esteja fechando
  const noite = Date.parse('2026-12-11T02:00:00Z');
  const hn = (x) => new Date(noite - x * 3600e3).toISOString();
  ok(!hojeRetornar({ ...base, oferta_em: hn(5), ultima_msg_deles_em: hn(5.1) }, noite), 'de noite, com janela folgada: espera');
  const madrugada = Date.parse('2026-12-11T09:30:00Z'); // 6h30 Brasília
  ok(!hojeRetornar({ ...base, oferta_em: h(-1), ultima_msg_deles_em: new Date(madrugada - 23 * 3600e3).toISOString() }, madrugada), 'madrugada (antes das 7h): não manda nem com a janela fechando');
  const cedo = Date.parse('2026-12-11T10:30:00Z'); // 7h30 Brasília, janela fecha em 1 h
  ok(hojeRetornar({ ...base, oferta_em: new Date(cedo - 10 * 3600e3).toISOString(), ultima_msg_deles_em: new Date(cedo - 23 * 3600e3).toISOString() }, cedo), 'janela fechando às 7h30: retorna antes de fechar');
  ok(/curso .* → investidor_pro/.test(textoOfertas({ ofertas: [{ produto: 'curso', em: h(5) }, { produto: 'investidor_pro', em: h(1) }] })), 'histórico de ofertas para a IA');
  console.log('✓ SDR: oferta registrada, curso de maior ticket primeiro, retorno uma vez dentro da janela');
}

// Conversa consultiva (10/12, dono: "procurar saber mais da pessoa… sem bate-pronto"): o código só libera
// recomendação com objetivo + caminho + 3 falas, ou quando a pessoa pede preço/produto.
{
  const { estagioConversa, pediuOferta } = await import('../../api/whatsapp-responder.js');
  const { lerDossie, mesclarNoPerfil, resumoParaIa } = await import('../../api/_wa-dossie.js');
  const ok = (c, msg) => { if (!c) { console.error('FALHOU:', msg); process.exit(1); } };
  ok(estagioConversa({ perfil: {}, falasPessoa: 1 }).fase === 'conhecer', 'começo da conversa: conhecer');
  ok(estagioConversa({ perfil: { perfil_investidor: 'locacao' }, falasPessoa: 5 }).fase === 'conhecer', 'sem o caminho: ainda conhecer');
  ok(estagioConversa({ perfil: { perfil_investidor: 'locacao', perfil_ia: { caminho: 'aprender' } }, falasPessoa: 2 }).fase === 'conhecer', 'poucas falas: conhecer');
  ok(estagioConversa({ perfil: { perfil_investidor: 'locacao', perfil_ia: { caminho: 'aprender' } }, falasPessoa: 3 }).fase === 'recomendar', 'objetivo + caminho + 3 falas: recomendar');
  ok(estagioConversa({ perfil: {}, falasPessoa: 1, pediu: true }).fase === 'recomendar', 'pediu preço: responde');
  ok(pediuOferta(['quanto custa o plano?']) && pediuOferta(['como faço pra assinar']), 'pedido de preço reconhecido');
  ok(!pediuOferta(['não entendo nada de leilões']) && !pediuOferta(['não gosto de ler']) && !pediuOferta(['não']), 'conversa comum não é pedido');
  const d = lerDossie('[[DOSSIE: caminho=aprender; motivacao=quer renda extra de aluguel]]');
  ok(d?.caminho === 'aprender' && d.motivacao, 'dossiê lê caminho e motivação');
  ok(!lerDossie('[[DOSSIE: caminho=talvez]]'), 'caminho fora do vocabulário é ignorado');
  const { patch } = mesclarNoPerfil({}, d);
  const r = resumoParaIa(patch);
  ok(r.sabe.some((x) => x.includes('quer aprender primeiro')) && !r.falta.some((x) => x.includes('aprender primeiro')), 'caminho entra no que se sabe');
  ok(resumoParaIa({}).falta[1].includes('já tentou arrematar') && resumoParaIa({}).falta[2].includes('aprender primeiro'), 'trajetória é a 2ª lacuna e caminho a 3ª (16/12)');
  console.log('✓ conversa consultiva: só recomenda depois de conhecer objetivo e caminho');
}
