// VITRINE DO CURSO (11/12, dono): a página de VENDA e a área do ALUNO passam a ser telas diferentes.
// Este arquivo guarda o que as duas compartilham: o banner e o texto de venda por curso.
//
// O texto mora aqui, por `slug`, e não numa coluna nova: salvar curso no admin sem vídeo o devolve a
// rascunho (`faltamCampos`), e mexer no cadastro do PPA7D na semana do lançamento tiraria o curso do ar.
// Curso sem entrada aqui usa só o que o cadastro tem (capa, subtítulo, descrição) — nada é inventado.
import { driveImage } from './driveUrl';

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
    selo: 'Treinamento + Sistema',
    chamada: 'Leilão de imóveis com a IA do BidPro',
    instrutor: 'Tarcísio Nogueira',
    sobre: 'Um treinamento direto ao ponto para você sair da teoria e chegar ao primeiro lance com método: '
      + 'entender onde está o lucro (e onde ele some), montar o seu funil de oportunidades e avaliar cada imóvel '
      + 'com a ajuda da inteligência artificial do BidPro. Junto com as aulas, você recebe 90 dias do BidPro '
      + 'Investidor Pro para aplicar o que aprendeu em leilões reais.',
    incluso: [
      { t: 'Treinamento em vídeo', d: 'Aulas curtas, organizadas por dia, para assistir no computador ou no celular.' },
      { t: '90 dias de BidPro Investidor Pro', d: 'Busca de leilões, relatórios de mercado e análise documental com IA, liberados junto com o curso.' },
      { t: 'Dossiê de Arrematação', d: 'A cada aula você preenche uma parte do seu plano. No fim, tem o seu dossiê pronto para usar.' },
    ],
    paraQuem: [
      'Quem quer começar a investir em imóveis de leilão e não sabe por onde começar.',
      'Quem já tem capital separado e quer critério para escolher o imóvel certo.',
      'Quem já acompanha leilões e quer usar a IA do BidPro para encontrar e avaliar oportunidades.',
    ],
    faq: [
      { p: 'Como eu acesso depois de pagar?', r: 'Sua conta é criada na hora da compra. Com o pagamento confirmado, o curso aparece na sua Área de Membros do BidPro.' },
      { p: 'Posso parcelar?', r: 'Sim. À vista no boleto ou em até 12x no cartão de crédito.' },
      { p: 'O que são os 90 dias de Investidor Pro?', r: 'O plano Investidor Pro do BidPro, liberado por 90 dias junto com o curso, para você usar as ferramentas enquanto aprende.' },
    ],
  },
};

export function conteudoVenda(curso) {
  return (curso?.slug && CONTEUDO[curso.slug]) || null;
}

// Banner: o do texto de venda vence (arte 16:9 feita para isso); senão a capa do cadastro.
export function bannerDoCurso(curso) {
  const c = conteudoVenda(curso);
  if (c?.banner) return c.banner;
  return curso?.capa_url ? driveImage(curso.capa_url, 'w1600') : null;
}
