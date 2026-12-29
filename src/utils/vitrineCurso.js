// VITRINE DO CURSO (11/12, dono): a página de VENDA e a área do ALUNO passam a ser telas diferentes.
// Este arquivo guarda o que as duas compartilham: o banner e o texto de venda por curso.
//
// O texto mora aqui, por `slug`, e não numa coluna nova: salvar curso no admin sem vídeo o devolve a
// rascunho (`faltamCampos`), e mexer no cadastro do PPA7D na semana do lançamento tiraria o curso do ar.
// Curso sem entrada aqui usa só o que o cadastro tem (capa, subtítulo, descrição) — nada é inventado.
import { driveImage } from './driveUrl.js';

// Cores do vídeo de apresentação do PPA7D (fundo navy profundo + destaque dourado).
export const VITRINE = {
  fundo: '#060f22',
  fundo2: '#0b1f45',
  azulVideo: '#0a3a8c',
  dourado: '#E9B949',
  vidro: 'rgba(255,255,255,0.06)',
  vidroBorda: 'rgba(255,255,255,0.12)',
  texto: '#e8eefb',
  textoSuave: '#a9b8d6',
};

const CONTEUDO = {
  ppa7d: {
    banner: '/capa-curso-ppa7d.jpg',
    capaVertical: '/capa-curso-ppa7d-vertical.jpg', // 2:3, mesma foto e identidade do banner (24/12)
    selo: 'Treinamento + Sistema',
    chamada: 'Do zero ao primeiro lance planejado, com a IA do BidPro',
    instrutor: 'Tarcísio Nogueira',
    // Texto da página de venda (13/12, dono: "a página do curso deve se apresentar como uma LP"). Fonte: o roteiro
    // da palestra (doc "Copy Aula COMO FICAR PRONTO PARA ARREMATAR EM 7 DIAS") e o acervo real (40 mil+ imóveis,
    // 3.600 cidades em 13/12). SÓ a condição normal: o preço especial é da abordagem comercial (palestra/link com
    // ?oferta=), nunca desta página.
    sobre: 'Muita gente acha que, para começar em leilão de imóveis, precisa passar meses estudando Direito, '
      + 'engenharia e cada detalhe de matrícula. Não precisa. Você precisa entender o processo, saber quais '
      + 'informações importam e usar as ferramentas certas para encontrá-las rápido.\n\n'
      + 'O Pronto para Arrematar em 7 Dias é um treinamento online, prático e direto ao ponto: em sete dias você aprende '
      + 'a garimpar, analisar, planejar e definir o seu lance máximo, sempre com imóveis reais. E, para colocar em prática, '
      + 'recebe 1 ano do BidPro Investidor Pro, com a inteligência artificial fazendo o trabalho pesado das análises.',
    virada: {
      titulo: 'Desconto não é lucro',
      texto: 'Tem gente que arremata com 50% de desconto e sai no prejuízo. O resultado de um leilão não se decide no '
        + 'dia do lance: ele é construído antes, na escolha do imóvel, na leitura dos riscos e no planejamento dos custos. '
        + 'Arrematar é a parte simples. O que exige preparo é saber:',
      itens: [
        'qual imóvel escolher (e quais descartar sem dó);',
        'quanto ele realmente vale no mercado, e não na avaliação do edital;',
        'quais riscos existem na documentação, no processo e na ocupação;',
        'até quanto você pode pagar sem transformar o desconto em prejuízo.',
      ],
    },
    numeros: [
      { n: 'Desde 2018', d: 'investindo em leilões' },
      { n: '300+', d: 'operações imobiliárias originadas em leilão' },
      { n: 'R$ 75 mi', d: 'movimentados nessas operações' },
      { n: 'R$ 64 mil', d: 'por mês de renda com imóveis vindos de leilão' },
    ],
    bio: 'Engenheiro civil, Tarcísio começou a arrematar em fevereiro de 2018. Hoje vende a maior parte dos residenciais '
      + 'que arremata e mantém comerciais para renda, como um galpão comprado por R$ 80 mil que virou seis pontos '
      + 'alugados. Também assessora investidores e criou o BidPro para acelerar o trabalho que, por anos, ele fez à mão.',
    caso: {
      titulo: 'A primeira arrematação do Tarcísio',
      texto: 'Uma casa com a obra inacabada que quase ninguém olhou. Ele enxergou que a estrutura mais cara já estava pronta, '
        + 'estimou quanto faltava para terminar e fez a conta antes de dar o lance.',
      linhas: [
        ['Arrematação', 'R$ 16.800'],
        ['Conclusão da obra e documentação', 'R$ 26.400'],
        ['Investimento total', 'R$ 43.200'],
        ['Venda', 'R$ 170.000'],
        ['Resultado', 'R$ 126.800'],
      ],
      nota: 'Um desconto fora do comum, mostrado aqui pelo método, não como promessa: o que fez o negócio foi a análise, não o preço.',
    },
    pilares: [
      { t: 'Mercadológico', d: 'Quanto o imóvel realmente vale, com que liquidez ele vende ou aluga e qual margem sobra.' },
      { t: 'Técnico', d: 'As condições do imóvel, a reforma necessária e quanto ela custa, antes de você se comprometer.' },
      { t: 'Jurídico', d: 'Edital, matrícula, processo, dívidas e ocupação: o que trava a operação e o que é só trabalho.' },
    ],
    jornada: {
      fase1: { t: '7 dias de preparação', d: 'Uma aula por dia, em sequência, cada uma fechando uma parte do seu Dossiê de Arrematação.' },
      fase2: { t: '1 ano de prática', d: 'Com o Investidor Pro liberado, você garimpa, analisa, simula lances e acompanha leilões reais até a primeira arrematação.' },
      aprende: [
        'Encontrar oportunidades de acordo com o seu perfil e o seu capital',
        'Usar os filtros e o garimpo do BidPro para montar o seu funil',
        'Fazer as análises mercadológica, técnica e jurídica preliminares',
        'Ler e interpretar os relatórios gerados pela inteligência artificial',
        'Selecionar as melhores oportunidades e descartar as armadilhas',
        'Fazer o planejamento financeiro e calcular o seu lance máximo',
        'Se preparar para participar do leilão com segurança',
      ],
      dica: 'Você pode planejar um imóvel, definir o seu teto e acompanhar o leilão sem dar lance, só para comparar. É experiência real antes de colocar o seu dinheiro.',
    },
    incluso: [
      { t: 'Treinamento em vídeo', d: '7 aulas organizadas por dia, com acesso vitalício, no computador ou no celular.' },
      { t: '1 ano de BidPro Investidor Pro', d: 'Imóveis e veículos, por 12 meses, liberados junto com o curso.' },
      { t: 'Revista BidPro por 12 meses', d: 'Uma edição digital por mês sobre leilão de imóveis e de veículos, inclusa no seu ano de Investidor Pro.' },
      { t: 'Dossiê de Arrematação', d: 'A cada aula você preenche uma parte do seu plano. No fim, tem o seu dossiê pronto para usar.' },
    ],
    ferramenta: [
      'Mais de 40 mil imóveis de leilão em mais de 3.500 cidades, num lugar só',
      'Busca por cidade, raio, tipo, desconto, teto de lance e forma de pagamento',
      'Monitoramento: o sistema avisa quando entra imóvel no seu perfil',
      'Relatório mercadológico e de viabilidade financeira com IA',
      'Relatório documental e processual com IA',
      'Calculadora de lance para o seu planejamento',
      'Até 10 relatórios de imóveis com IA por mês, durante 1 ano',
      'Veículos de leilão: leiloeiro, pátio e até 10 relatórios por mês com FIPE e teto de lance',
    ],
    paraQuem: [
      'Quem quer começar a investir em imóveis de leilão e não sabe por onde começar.',
      'Quem já tem capital separado e quer critério para escolher o imóvel certo.',
      'Quem já acompanha leilões e quer usar a IA do BidPro para encontrar e avaliar oportunidades mais rápido.',
    ],
    naoE: [
      'Quem procura dinheiro fácil ou resultado garantido: leilão é negócio, com análise e risco.',
      'Quem quer pular a validação profissional: o BidPro acelera a triagem, mas a decisão final de uma arrematação passa por um advogado.',
    ],
    garantia: 'Garantia incondicional: comprou e não era o que esperava? Você tem 15 dias para pedir o cancelamento e recebe todo o valor de volta.',
    // Resumo do que a compra inclui, para a cláusula 1 do termo de contratação.
    termoInclui: 'acesso vitalício às 7 aulas do treinamento; 12 meses do plano BidPro Investidor Pro (imóveis e veículos), com as edições mensais da Revista BidPro publicadas no período',
    // OFERTA DA TURMA (29/12, dono): mesmos treinamento e plano, com desconto e os bônus. Encerrada a turma, a página volta ao texto acima.
    turma: {
      subtitulo: 'Treinamento + 1 ano do BidPro Investidor Pro + 3 livros e bônus da turma',
      bonus: {
        titulo: 'Bônus só desta turma',
        intro: 'Fora desta turma, o treinamento com 1 ano de Investidor Pro custa R$ 1.497,00 e não inclui os itens abaixo. Os livros, os workshops, a aula e o guia também são vendidos separadamente, pelos preços ao lado; os encontros ao vivo são só desta turma.',
        itens: [
          { t: '3 livros digitais', v: 'R$ 139,70', d: '"Lucre Antes de Arrematar", "O Lance Que Muda Tudo" e "Leilões Caixa: Mais Fácil do que Você Imagina".' },
          { t: 'Workshop: imóveis financiados e parcelados', v: 'R$ 497,00', d: 'Como comprar imóveis de leilão financiados e parcelados.' },
          { t: 'Workshop: posse de imóveis', v: 'R$ 297,00', d: 'Estratégias para tomar posse de imóveis arrematados, mesmo que estejam ocupados.' },
          { t: 'Guia das primeiras 48 horas', v: 'R$ 197,00', d: 'O que fazer nas primeiras 48 horas após a arrematação.' },
          { t: 'Dois encontros ao vivo', v: 'R$ 497,00', d: 'Com o Tarcísio, para analisar oportunidades reais.' },
          { t: 'Aula: parceria e assessoria', v: 'R$ 497,00', d: 'Arrematar em parceria e prestar assessoria a investidores.' },
        ],
        conta: [
          ['Treinamento + 1 ano de Investidor Pro', 'R$ 1.497,00'],
          ['Bônus da turma', 'R$ 2.124,70'],
          ['Valor total', 'R$ 3.621,70'],
        ],
      },
      termoInclui: 'acesso vitalício às 7 aulas do treinamento; 12 meses do plano BidPro Investidor Pro (imóveis e veículos), com as edições mensais da Revista BidPro publicadas no período; os e-books "Lucre Antes de Arrematar", '
        + '"O Lance Que Muda Tudo" e "Leilões Caixa: Mais Fácil do que Você Imagina"; e os bônus de conteúdo descritos na página de venda',
    },
    faq: [
      { p: 'Preciso de experiência ou de formação em Direito ou engenharia?', r: 'Não. O treinamento parte do zero e ensina a seguir o processo e a usar as ferramentas; a parte técnica pesada fica com a IA e, quando a operação exigir, com o profissional certo.' },
      { p: 'Vou arrematar em 7 dias?', r: 'Os 7 dias são de preparação: ao final, você sabe analisar, planejar e participar. A arrematação acontece quando aparecer a oportunidade certa, e o seu 1 ano de Investidor Pro existe para isso.' },
      { p: 'Como eu acesso depois de pagar?', r: 'Sua conta é criada na hora da compra. Com o pagamento confirmado, o curso e a revista do mês aparecem na sua Área de Membros do BidPro e o Investidor Pro é liberado.' },
      { p: 'Posso parcelar?', r: 'Sim. À vista no Pix ou no boleto, ou em até 12x no cartão de crédito, com juros.' },
      { p: 'E depois de 1 ano?', r: 'O curso continua com você. O Investidor Pro volta ao plano gratuito, sem cobrança automática, e você decide se quer assinar.' },
      { p: 'Já sou assinante do Investidor Pro. O que muda?', r: 'Os 12 meses são somados ao período que você já tem.' },
    ],
  },
};

// `turma` = o servidor confirmou o código da campanha (vigente.oferta_campanha). Aí entram os bônus, que não existem na oferta normal.
export function conteudoVenda(curso, turma = false) {
  const c = (curso?.slug && CONTEUDO[curso.slug]) || null;
  return c && turma && c.turma ? { ...c, ...c.turma } : c;
}

// Banner: o do texto de venda vence (arte 16:9 feita para isso); senão a capa do cadastro.
export function bannerDoCurso(curso) {
  const c = conteudoVenda(curso);
  if (c?.banner) return c.banner;
  return curso?.capa_url ? driveImage(curso.capa_url, 'w1600') : null;
}

// Capa em pé (2:3) para grade ao lado de e-book. Arte 16:9 nessa moldura vira uma faixa com borrão em cima e embaixo.
// Bônus da turma vendidos avulsos (29/12): capa em pé própria, sem texto de venda longo.
export const CAPA_EM_PE = {
  ppa7d: '/capa-curso-ppa7d-vertical.jpg',
  'imoveis-financiados': '/capa-financiados-vertical.jpg',
  'posse-de-imoveis': '/capa-posse-vertical.jpg',
  'parceria-e-assessoria': '/capa-parceria-vertical.jpg',
};
export function capaVerticalDoCurso(curso) {
  return CAPA_EM_PE[curso?.slug] || conteudoVenda(curso)?.capaVertical || curso?.capa_url || null;
}

// DURAÇÃO (19/12, arena): só aceita mm:ss e h:mm:ss. Texto que não casa devolve null — e o total
// também, se QUALQUER aula for ilegível ou vazia: total parcial seria um número sem origem.
export function parseDuracao(txt) {
  const m = String(txt || '').trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]);
}
export function totalDuracao(aulas) {
  if (!aulas?.length) return null;
  let t = 0;
  for (const a of aulas) { const s = parseDuracao(a?.duracao); if (s == null) return null; t += s; }
  return t;
}
export function formatarDuracaoTotal(seg) {
  if (seg == null) return null;
  const h = Math.floor(seg / 3600), min = Math.round((seg % 3600) / 60);
  return h ? `${h}h${String(min).padStart(2, '0')}` : `${min} min`;
}
