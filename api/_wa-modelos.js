/**
 * Modelos de mensagem do WhatsApp oficial (5104-4959, WABA 1864272558198743) — 10/12.
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * Texto aprovado pelo dono e pelo Romualdo para o LANÇAMENTO semanal (palestra → oferta do
 * "Pronto para Arrematar em 7 Dias"), mais 3 de serviço. Criados na Meta por
 * `/api/meta-whatsapp-numero?acao=modelos_criar` (idempotente: pula o nome que já existe).
 *
 * Regras da Meta que este arquivo respeita (recusa automática se não):
 *  - corpo não começa nem termina com variável; cada variável tem exemplo;
 *  - nome só minúsculas/números/_; idioma pt_BR;
 *  - marketing sempre com uma saída ("Agora não"/"Não tenho interesse") — bloqueio derruba a
 *    qualidade do número;
 *  - nada de promessa de lucro.
 * Links variáveis (sala da palestra, pesquisa da Homio, gravação) vão no CORPO como variável:
 * botão de URL só aceita variável no fim de um domínio fixo.
 */
const SITE = 'https://www.bidprobrasil.com.br/';
const CURSO = 'p/curso/76a935f1-6a1c-4d87-bc20-33b1699db330?utm_source=whatsapp&utm_medium=modelo';

const corpo = (text, exemplos) => ({ type: 'BODY', text, ...(exemplos?.length ? { example: { body_text: [exemplos] } } : {}) });
const respostas = (...textos) => ({ type: 'BUTTONS', buttons: textos.map((text) => ({ type: 'QUICK_REPLY', text })) });

export const MODELOS = [
  // ── Lançamento: abordagens diferentes (topo → fundo do funil) ──────────────────────────
  {
    name: 'lanc_convite_aula', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! Aqui é o Tarcísio, do BidPro Brasil. 👋\n\nNo dia {{2}} vou mostrar ao vivo como avaliar um imóvel de leilão antes de dar o lance: matrícula, edital, dívidas e o custo real até a posse.\n\nQuer receber o link da aula?', ['Maria', '15/12']),
      respostas('Quero o link', 'Agora não'),
    ],
  },
  {
    name: 'lanc_risco_juridico', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! A maior parte do prejuízo em leilão não vem do preço, vem do que ninguém leu: ocupação, dívida de condomínio e penhora na matrícula.\n\nNo treinamento eu mostro o checklist que uso antes de qualquer lance.\n\nPosso te mandar os detalhes?', ['Maria']),
      respostas('Quero saber', 'Agora não'),
    ],
  },
  {
    name: 'lanc_conta_desconto', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! Um imóvel de leilão com 40% de desconto pode virar prejuízo depois de ITBI, condomínio atrasado, desocupação e reforma.\n\nNo treinamento você aprende a fazer essa conta antes de arrematar, e ganha 90 dias do BidPro Investidor Pro para analisar os lotes.\n\nQuer ver como funciona?', ['Maria']),
      respostas('Quero ver', 'Agora não'),
    ],
  },
  {
    name: 'lanc_caso_real', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! Nesta semana analisei um lote em {{2}} que parecia ótimo no edital. A matrícula mostrou outra história.\n\nVou contar o caso completo na aula. Quer participar?', ['Maria', 'Salvador']),
      respostas('Quero participar', 'Agora não'),
    ],
  },
  {
    name: 'lanc_perfil_investidor', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! Para te indicar o caminho certo no leilão, me conta: você pensa em arrematar nos próximos 3 meses ou ainda está estudando?', ['Maria']),
      respostas('Próximos 3 meses', 'Estou estudando', 'Já arremato'),
    ],
  },
  {
    name: 'lanc_ultima_chamada', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! As inscrições do treinamento Pronto para Arrematar em 7 Dias, com 90 dias do Investidor Pro, fecham {{2}}.\n\nDepois disso, só na próxima turma.', ['Maria', 'hoje às 23h59']),
      { type: 'BUTTONS', buttons: [
        { type: 'URL', text: 'Garantir minha vaga', url: `${SITE}{{1}}`, example: [`${SITE}${CURSO}`] },
        { type: 'QUICK_REPLY', text: 'Tenho uma dúvida' },
      ] },
    ],
  },
  {
    name: 'lanc_reativacao', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}, tudo bem? Você se cadastrou no BidPro Brasil há um tempo.\n\nAinda está procurando imóvel em leilão? Posso te mandar as oportunidades da sua região desta semana.', ['Maria']),
      respostas('Quero ver', 'Não tenho interesse'),
    ],
  },
  // ── Palestra: no estilo do que o Romualdo manda à mão (10/12) ───────────────────────────
  {
    name: 'lanc_confirmacao_inscricao', category: 'UTILITY',
    components: [
      corpo('Oi, {{1}}! Sua inscrição na palestra do dia {{2}}, às {{3}}, está confirmada. ✅\n\nO link de acesso é este: {{4}}\n\nSalve este número para receber os lembretes.', ['Maria', '15/12', '20h', 'https://sucesso.homio.com.br/sala']),
    ],
  },
  {
    name: 'lanc_lembrete_pesquisa', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! Você se inscreveu para a palestra do dia {{2}}, e lá vai descobrir como usar a inteligência artificial para encontrar as melhores oportunidades e arrematar imóveis com mais segurança.\n\nQueria te lembrar de responder nossa pesquisa. É um passo importante para conhecermos o seu momento em relação aos leilões de imóveis.\n\nSegue o link: {{3}}\n\nÉ só clicar. Leva menos de 2 minutos para responder.', ['Maria', '15/12', 'https://sucesso.homio.com.br/widget/survey/HaHLHHHBpoIj9d2qji21']),
      respostas('Já respondi', 'Agora não'),
    ],
  },
  {
    name: 'lanc_lembrete_vespera', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! Amanhã às {{2}} é a nossa palestra ao vivo: como usar a inteligência artificial para escolher imóveis de leilão com mais segurança.\n\nO link de acesso é este: {{3}}\n\nTe vejo lá!', ['Maria', '20h', 'https://sucesso.homio.com.br/sala']),
      respostas('Vou participar', 'Não vou conseguir'),
    ],
  },
  {
    name: 'lanc_lembrete_1h', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! Falta 1 hora para a palestra! ⏰\n\nSepare papel e caneta: vou mostrar na prática como analisar um imóvel de leilão antes do lance.\n\nO link de acesso é este: {{2}}\n\nTe espero lá!', ['Maria', 'https://sucesso.homio.com.br/sala']),
      respostas('Estarei lá', 'Agora não'),
    ],
  },
  {
    name: 'lanc_ao_vivo_agora', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! Estamos AO VIVO agora! 🔴\n\nEntre pelo link: {{2}}\n\nNos primeiros minutos já vou mostrar o erro que mais faz gente perder dinheiro em leilão.', ['Maria', 'https://sucesso.homio.com.br/sala']),
      respostas('Já entrei', 'Agora não'),
    ],
  },
  {
    name: 'lanc_replay', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! A gravação da palestra fica disponível até {{2}}.\n\nAssista aqui: {{3}}\n\nDepois me conta o que achou.', ['Maria', '17/12', 'https://sucesso.homio.com.br/replay']),
      respostas('Vou assistir', 'Agora não'),
    ],
  },
  {
    name: 'lanc_oferta_aberta', category: 'MARKETING',
    components: [
      corpo('Oi, {{1}}! Como falei na palestra, as inscrições do Pronto para Arrematar em 7 Dias estão abertas até {{2}}.\n\nVocê leva o treinamento completo e 90 dias do BidPro Investidor Pro para analisar os imóveis com relatório de mercado e jurídico.', ['Maria', 'sexta-feira']),
      { type: 'BUTTONS', buttons: [
        { type: 'URL', text: 'Quero me inscrever', url: `${SITE}{{1}}`, example: [`${SITE}${CURSO}`] },
        { type: 'QUICK_REPLY', text: 'Tenho uma dúvida' },
        { type: 'QUICK_REPLY', text: 'Agora não' },
      ] },
    ],
  },
  // ── Palestra em versão UTILIDADE (10/12, custo) ───────────────────────────────────────
  // Utilidade custa ~1/9 do marketing no Brasil e é GRÁTIS dentro da janela de 24 h. A Meta só
  // aceita como utilidade o que é aviso sobre algo que a PESSOA pediu (a inscrição dela), sem venda:
  // nada de benefício, oferta, emoji de empolgação ou "não perca". Mesma finalidade dos lanc_* acima;
  // se a Meta reclassificar algum para marketing, o custo volta ao do lanc_* equivalente — sem perda.
  {
    name: 'evt_lembrete_vespera', category: 'UTILITY',
    components: [corpo('Oi, {{1}}. Lembrete da palestra em que você se inscreveu: amanhã, {{2}}, às {{3}}.\n\nLink de acesso: {{4}}\n\nSe não puder participar, é só responder esta mensagem.', ['Maria', '15/12', '20h', 'https://sucesso.homio.com.br/sala'])],
  },
  {
    name: 'evt_lembrete_1h', category: 'UTILITY',
    components: [corpo('Oi, {{1}}. A palestra em que você se inscreveu começa em 1 hora, às {{2}}.\n\nLink de acesso: {{3}}\n\nO mesmo link vale durante toda a transmissão.', ['Maria', '20h', 'https://sucesso.homio.com.br/sala'])],
  },
  {
    name: 'evt_comecou', category: 'UTILITY',
    components: [corpo('Oi, {{1}}. A palestra em que você se inscreveu começou agora.\n\nLink de acesso: {{2}}\n\nVocê pode entrar a qualquer momento da transmissão.', ['Maria', 'https://sucesso.homio.com.br/sala'])],
  },
  {
    name: 'evt_gravacao', category: 'UTILITY',
    components: [corpo('Oi, {{1}}. A gravação da palestra em que você se inscreveu está disponível até {{2}}.\n\nLink: {{3}}\n\nO acesso é pelo mesmo cadastro da inscrição.', ['Maria', '17/12', 'https://sucesso.homio.com.br/replay'])],
  },
  {
    name: 'evt_pesquisa_inscricao', category: 'UTILITY',
    components: [corpo('Oi, {{1}}. Para concluir sua inscrição na palestra do dia {{2}}, falta responder o questionário de perfil.\n\nLink: {{3}}\n\nLeva menos de 2 minutos.', ['Maria', '15/12', 'https://sucesso.homio.com.br/widget/survey/HaHLHHHBpoIj9d2qji21'])],
  },
  // ── Serviço (utilidade) ────────────────────────────────────────────────────────────────
  {
    name: 'conta_criada', category: 'UTILITY',
    components: [corpo('Sua conta no BidPro Brasil está ativa, {{1}}. Acesse por este link: {{2}}\n\nQualquer dúvida, é só responder aqui.', ['Maria', 'https://www.bidprobrasil.com.br'])],
  },
  {
    name: 'relatorio_pronto', category: 'UTILITY',
    components: [corpo('Oi, {{1}}! O relatório do imóvel {{2}} ficou pronto. Veja no app: {{3}}\n\nQualquer dúvida, é só responder aqui.', ['Maria', 'Apartamento em Salvador/BA', 'https://www.bidprobrasil.com.br'])],
  },
  {
    name: 'lembrete_leilao', category: 'UTILITY',
    components: [corpo('Oi, {{1}}! O leilão do lote que você acompanha é {{2}}. Confira os documentos antes do lance: {{3}}\n\nQualquer dúvida, é só responder aqui.', ['Maria', 'amanhã às 10h', 'https://www.bidprobrasil.com.br'])],
  },
];

/** Cria na WABA os modelos que ainda não existem; devolve o desfecho de cada um. */
export async function criarModelos(chamar, waba, token) {
  const existentes = await chamar('GET', `${waba}/message_templates?fields=name,status,category&limit=200`, null, token);
  if (existentes.erro) return { erro: `não listei os modelos: ${existentes.erro}` };
  const ja = new Map((existentes.ok?.data || []).map((m) => [m.name, m.status]));
  const resultado = [];
  for (const m of MODELOS) {
    if (ja.has(m.name)) { resultado.push({ nome: m.name, status: ja.get(m.name), ja_existia: true }); continue; }
    const r = await chamar('POST', `${waba}/message_templates`, { ...m, language: 'pt_BR', allow_category_change: true }, token);
    resultado.push(r.ok ? { nome: m.name, status: r.ok.status, categoria: r.ok.category, id: r.ok.id } : { nome: m.name, erro: r.erro });
  }
  return { ok: { modelos: resultado } };
}

/** Status atual de todos os modelos da WABA (aprovado/em análise/rejeitado e motivo). */
export async function statusModelos(chamar, waba, token) {
  const r = await chamar('GET', `${waba}/message_templates?fields=name,status,category,rejected_reason,quality_score&limit=200`, null, token);
  if (r.erro) return r;
  return { ok: { modelos: (r.ok?.data || []).map((m) => ({ nome: m.name, status: m.status, categoria: m.category, motivo: m.rejected_reason && m.rejected_reason !== 'NONE' ? m.rejected_reason : undefined })) } };
}
