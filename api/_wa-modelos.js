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
export const WABA = '1864272558198743'; // BidPro Brasil (número 5104-4959)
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
  // ── ABERTURAS de conversa em UTILIDADE (10/12, dono) ──────────────────────────────────
  // Uma por AÇÃO que a pessoa fez (inscrição, cadastro, material, pedido de contato…), terminando
  // numa pergunta com botão: o toque abre a janela de 24 h e a conversa segue em texto livre, grátis.
  // Mandar só a quem fez a ação descrita — fora disso é denúncia e derruba a qualidade do número.
  // `rotulos` = o que a tela de Atendimento pede para cada variável (não vai para a Meta).
  {
    name: 'abre_confirma_presenca', category: 'UTILITY', rotulos: ['Nome', 'Data da palestra', 'Horário'],
    components: [corpo('Oi, {{1}}. Sua inscrição na palestra do dia {{2}}, às {{3}}, está registrada. Você confirma presença?', ['Maria', '15/12', '20h']), respostas('Confirmo', 'Não vou conseguir')],
  },
  {
    name: 'abre_confirma_numero', category: 'UTILITY', rotulos: ['Nome', 'Data da palestra'],
    components: [corpo('Oi, {{1}}. Recebemos sua inscrição na palestra do dia {{2}}. Este é o número certo para receber o link de acesso?', ['Maria', '15/12']), respostas('Sim, é este', 'Prefiro outro')],
  },
  {
    name: 'abre_completa_inscricao', category: 'UTILITY', rotulos: ['Nome', 'Data da palestra'],
    components: [corpo('Oi, {{1}}. Para finalizar sua inscrição na palestra do dia {{2}}, falta uma informação: você já participou de algum leilão de imóveis?', ['Maria', '15/12']), respostas('Já participei', 'Ainda não')],
  },
  {
    name: 'abre_conta_alertas', category: 'UTILITY', rotulos: ['Nome', 'Data do cadastro'],
    components: [corpo('Oi, {{1}}. Sua conta no BidPro Brasil foi criada em {{2}}. Para configurar seus alertas, qual estado você quer acompanhar?', ['Maria', '10/12']), respostas('Responder aqui', 'Configuro depois')],
  },
  {
    name: 'abre_material_enviado', category: 'UTILITY', rotulos: ['Nome', 'Nome do material'],
    components: [corpo('Oi, {{1}}. O material "{{2}}" que você solicitou foi enviado para o seu e-mail. Ele chegou certinho?', ['Maria', 'Guia do primeiro arremate']), respostas('Chegou', 'Não recebi')],
  },
  {
    name: 'abre_pedido_contato', category: 'UTILITY', rotulos: ['Nome', 'Data do pedido'],
    components: [corpo('Oi, {{1}}. Recebemos seu pedido de contato em {{2}}. Qual o melhor período para falarmos com você?', ['Maria', '10/12']), respostas('Manhã', 'Tarde', 'Noite')],
  },
  // LEMBRETE DA REUNIÃO (26/12, dono): 1 hora antes, para TODOS os agendados, mesmo com a janela de 24 h fechada. Quem manda é
  // rodadaAgenda (api/_wa-agenda.js). "Confirmo" cai no atalho da agenda; "Preciso trocar" vai para o Fred oferecer horários.
  {
    name: 'reuniao_lembrete_1h', category: 'UTILITY', rotulos: ['Nome', 'Horário', 'Link da sala'],
    components: [corpo('Oi, {{1}}. Lembrete da reunião por vídeo que você agendou com o especialista do BidPro: é hoje, às {{2}} (horário de Brasília).\n\nLink para entrar: {{3}}\n\nVocê confirma a presença?', ['Maria', '10h', 'https://meet.google.com/abc-defg-hij']), respostas('Confirmo', 'Preciso trocar')],
  },
  {
    name: 'abre_solicitacao_imovel', category: 'UTILITY', rotulos: ['Nome', 'Imóvel'],
    components: [corpo('Oi, {{1}}. Recebemos sua solicitação sobre o imóvel {{2}}. Para seguir, você já tem a data do leilão?', ['Maria', 'apartamento em Salvador/BA']), respostas('Tenho', 'Ainda não')],
  },
  {
    name: 'abre_nao_assistiu', category: 'UTILITY', rotulos: ['Nome', 'Data da palestra'],
    components: [corpo('Oi, {{1}}. Notamos que você se inscreveu na palestra de {{2}}, mas o acesso não foi registrado. Você conseguiu assistir?', ['Maria', '15/12']), respostas('Assisti', 'Não consegui')],
  },
  // 26/12 (dono): pede a confirmação da reunião a quem está fora da janela de 24 h (pedirConfirmacoes, api/_wa-agenda.js).
  {
    name: 'reuniao_confirma', category: 'UTILITY', rotulos: ['Nome', 'Dia e hora da reunião'],
    components: [corpo('Oi, {{1}}. Sua reunião por vídeo com o BidPro Brasil está marcada para {{2}} (horário de Brasília). Você confirma ou prefere outro horário?', ['Maria', 'segunda-feira (28/12), às 16h']), respostas('Confirmo', 'Prefiro outro horário')],
  },
  // 28/12 (dono): sem confirmação até as 20h da véspera, a reunião é cancelada (cancelarSemConfirmacao, api/_wa-agenda.js).
  {
    name: 'reuniao_confirma_prazo', category: 'UTILITY', rotulos: ['Nome', 'Dia e hora da reunião'],
    components: [corpo('Oi, {{1}}. Sua reunião por vídeo com o BidPro Brasil está marcada para {{2}} (horário de Brasília). Sem a sua confirmação até as 20h de hoje, ela será cancelada. Você confirma ou prefere outro horário?', ['Maria', 'amanhã (29/12), às 16h']), respostas('Confirmo', 'Prefiro outro horário')],
  },
  {
    name: 'reuniao_cancelada', category: 'UTILITY', rotulos: ['Nome', 'Dia e hora da reunião'],
    components: [corpo('Oi, {{1}}. A reunião por vídeo de {{2}} (horário de Brasília) foi cancelada porque não recebemos a sua confirmação. Se ainda quiser conversar, responda por aqui que marcamos outro horário.', ['Maria', 'amanhã (29/12), às 16h']), respostas('Quero remarcar')],
  },
  // 23/12 (dono): criado direto na Meta. Respostas em api/_palestra-avaliacao.js; público 'palestra' (data por pessoa).
  {
    name: 'evt_avaliacao_palestra', category: 'UTILITY', rotulos: ['Nome', 'Data da palestra'],
    components: [corpo('Oi, {{1}}. Você participou da palestra do BidPro em {{2}}, sobre como arrematar imóveis em leilão. Como você avalia a palestra? Se quiser, responda também com um comentário, contando o que você gostou e o que não gostou.', ['Ana', '15/12']), respostas('Muito boa', 'Regular', 'Não gostei')],
  },
  // 29/12 (dono): convite da palestra gratuita para quem se cadastrou na página. Sem "ao vivo". Data por extenso na variável, para reusar.
  {
    name: 'evt_convite_palestra', category: 'MARKETING', rotulos: ['Nome', 'Dia da palestra', 'Horário'],
    components: [
      corpo('Oi, {{1}}! Aqui é do BidPro Brasil, do Tarcísio Nogueira. Você se cadastrou na nossa página Lucre Antes de Arrematar.\n\nNa {{2}}, às {{3}}, tem palestra online e gratuita para você entender como funcionam os leilões de imóveis e conhecer a nossa operação. Não precisa ter experiência nem comprar nada.\n\nQuer que eu te mande o link do grupo com os avisos?', ['Maria', 'terça, 05/01', '20h']),
      { type: 'FOOTER', text: 'Para não receber mais convites, responda SAIR.' },
      respostas('Quero participar', 'Agora não'),
    ],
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
  // ── Arremate parcelado acompanhado pela BidPro (10/12, dono) — api/_wa-parcelas.js ─────────────
  {
    name: 'parcela_guia_disponivel', category: 'UTILITY', rotulos: ['Nome', 'Parcela', 'Imóvel', 'Valor', 'Pagar até'],
    components: [
      corpo('Oi, {{1}}! A guia da {{2}} do seu arremate ({{3}}) já está disponível, no valor de {{4}}.\n\nRecomendamos pagar até {{5}}, pelo menos um dia antes do vencimento. Toque em "Receber a guia" que eu envio o PDF aqui. Depois de pagar, mande o comprovante nesta conversa.',
        ['Maria', 'Parcela 3/16', 'Apartamento em Salvador/BA', 'R$ 2.823,74', '20/12/2026']),
      respostas('Receber a guia', 'Já paguei'),
    ],
  },
  {
    name: 'parcela_lembrete_pagamento', category: 'UTILITY', rotulos: ['Nome', 'Parcela', 'Imóvel', 'Pagar até', 'Vencimento'],
    components: [
      corpo('Oi, {{1}}! Lembrete da {{2}} do seu arremate ({{3}}): o recomendado é pagar até {{4}}, um dia antes do vencimento em {{5}}.\n\nSe já pagou, mande o comprovante aqui nesta conversa para registrarmos a parcela.',
        ['Maria', 'Parcela 3/16', 'Apartamento em Salvador/BA', '20/12/2026', '21/12/2026']),
      respostas('Receber a guia', 'Já paguei'),
    ],
  },
  {
    name: 'parcela_comprovante_pendente', category: 'UTILITY', rotulos: ['Nome', 'Parcela', 'Imóvel', 'Vencimento'],
    components: [
      corpo('Oi, {{1}}! Ainda não recebemos o comprovante da {{2}} do seu arremate ({{3}}), que venceu em {{4}}.\n\nSe já pagou, mande o comprovante aqui. Se aconteceu algum problema, responda esta mensagem que a nossa equipe ajuda.',
        ['Maria', 'Parcela 3/16', 'Apartamento em Salvador/BA', '21/12/2026']),
      respostas('Já paguei', 'Preciso de ajuda'),
    ],
  },
  {
    name: 'arremate_documentos', category: 'UTILITY', rotulos: ['Nome', 'Imóvel', 'Link'],
    components: [
      corpo('Oi, {{1}}! Os documentos do seu arremate ({{2}}) estão organizados no BidPro: guias, comprovantes e o cronograma das parcelas. Acesse por aqui: {{3}}\n\nQualquer dúvida, é só responder esta mensagem.',
        ['Maria', 'Apartamento em Salvador/BA', 'https://www.bidprobrasil.com.br/#/arrematados']),
    ],
  },
  // ── Investidor Pro por R$ 1 no primeiro mês (texto aprovado pelo dono em 01/01/2027; disparo só com ok dele) ──
  {
    name: 'pro_primeiro_mes', category: 'MARKETING', rotulos: ['Nome', 'Data final'],
    components: [
      corpo('Oi, {{1}}! Você já tem conta gratuita no BidPro. Até {{2}}, dá para usar o Investidor Pro por R$ 1 no primeiro mês e analisar imóveis de leilão antes do lance. Depois são R$ 89,90 por mês, e você cancela quando quiser. Quer que eu te mostre como funciona?', ['Maria', '20/01']),
      respostas('Quero conhecer', 'Agora não'),
    ],
  },
  // ── Serviços de cartório cobrados do cliente (11/12, dono) — api/_cartorio-servicos.js ────────────────
  {
    name: 'cartorio_cobranca', category: 'UTILITY', rotulos: ['Nome', 'Serviço', 'Imóvel', 'Valor', 'Link'],
    components: [
      corpo('Oi, {{1}}! Segue a cobrança de {{2}} do seu arremate ({{3}}), no valor de {{4}}. Para pagar por Pix, boleto ou cartão: {{5}}\n\nDepois de pagar, mande o comprovante aqui nesta conversa que ele fica registrado no seu processo.',
        ['Maria', 'custas do cartório', 'Apartamento em Salvador/BA', 'R$ 1.245,30', 'https://www.bidprobrasil.com.br/#/cobranca/abc']),
      respostas('Já paguei', 'Tenho uma dúvida'),
    ],
  },
  {
    name: 'cartorio_cobranca_lembrete', category: 'UTILITY', rotulos: ['Nome', 'Serviço', 'Imóvel', 'Valor', 'Link'],
    components: [
      corpo('Oi, {{1}}! Ainda não identificamos o pagamento de {{2}} do seu arremate ({{3}}), no valor de {{4}}. O link continua valendo: {{5}}\n\nSe já pagou, mande o comprovante aqui. O andamento no cartório depende desse pagamento.',
        ['Maria', 'custas do cartório', 'Apartamento em Salvador/BA', 'R$ 1.245,30', 'https://www.bidprobrasil.com.br/#/cobranca/abc']),
      respostas('Já paguei', 'Tenho uma dúvida'),
    ],
  },
  {
    name: 'cartorio_pagamento_recebido', category: 'UTILITY', rotulos: ['Nome', 'Serviço', 'Imóvel'],
    components: [
      corpo('Oi, {{1}}! Recebemos o pagamento de {{2}} do seu arremate ({{3}}). Se ainda não mandou, envie o comprovante aqui nesta conversa para ficar anexado ao processo.\n\nAvisamos por aqui o próximo passo.',
        ['Maria', 'custas do cartório', 'Apartamento em Salvador/BA']),
    ],
  },
];

/** Cria na WABA os modelos que ainda não existem; devolve o desfecho de cada um. Com `nome`, só aquele (01/01/2027). */
export async function criarModelos(chamar, waba, token, nome = '') {
  const lista = nome ? MODELOS.filter((m) => m.name === nome) : MODELOS;
  if (!lista.length) return { erro: `modelo não cadastrado: ${nome}` };
  const existentes = await chamar('GET', `${waba}/message_templates?fields=name,status,category&limit=200`, null, token);
  if (existentes.erro) return { erro: `não listei os modelos: ${existentes.erro}` };
  const ja = new Map((existentes.ok?.data || []).map((m) => [m.name, m.status]));
  const resultado = [];
  for (const m of lista) {
    if (ja.has(m.name)) { resultado.push({ nome: m.name, status: ja.get(m.name), ja_existia: true }); continue; }
    const { rotulos: _rotulos, ...paraMeta } = m; // rótulos são só da tela
    const r = await chamar('POST', `${waba}/message_templates`, { ...paraMeta, language: 'pt_BR' }, token);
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
