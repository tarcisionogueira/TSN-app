/**
 * BASE DE CONHECIMENTO SOBRE LEILÃO (24/12, dono: "amplie o conhecimento da IA sobre leilões").
 * ═══════════════════════════════════════════════════════════════════════════
 * SÓ PARA ASSINANTE PAGO (24/12, dono): "a IA não deve tirar dúvidas de leilão para quem não é assinante pago; deve falar com
 * propriedade e direcionar aos agendamentos e produtos pagos". Quem não paga recebe LEILAO_SEM_PLANO, sem a base no prompt.
 * Regra geral, nunca parecer sobre caso.
 * Conferido em 24/12/2026:
 *  - Judicial: CPC (Lei 13.105/2015), arts. 843, 884 a 908, texto atualizado da Câmara dos Deputados.
 *  - Extrajudicial: Lei 9.514/1997, arts. 26 a 37-B, no Planalto, já com a Lei 14.711/2023.
 *  - IPTU: STJ, Tema 1134 (09/10/2024; editais publicados depois da ata do julgamento). ITBI: STJ, Tema 1113.
 *  - Condomínio: STJ sem tese única (REsp 1.523.696, de 2019, e 2.197.699, de 2025) — por isso o texto manda ler o edital.
 *  - Consórcio: Lei 11.795/2008 e regulamentos de duas administradoras (lance embutido de até 25% e 30%).
 * NÃO conferido na fonte (o site da Caixa não abriu): regras próprias da Caixa — o texto manda ler as regras da venda.
 * Mudou a lei ou a tese? Corrija aqui e a data acima.
 */
import { valorDaFala, RESERVA_MINIMA } from './_wa-qualificacao.js';
export const CONHECIMENTO_LEILAO = `

## LEILÃO: assinante de plano pago, pode tirar a dúvida a fundo (fonte para RESPONDER; não despeje):
Use só o trecho que responde à pergunta, em linguagem simples. Cite lei ou artigo apenas se perguntarem. É a regra geral: o edital e a matrícula do imóvel mandam no caso concreto. O que não estiver aqui, diga que varia e que se confere no edital; não invente prazo, valor nem percentual.

JUDICIAL (vem de um processo)
- O edital sai pelo menos 5 dias antes e traz avaliação, preço mínimo, forma de pagamento, comissão e os ônus ou processos pendentes.
- Preço mínimo: o que o juiz fixar no edital; se não fixar, menos de 50% da avaliação é "preço vil" e não é aceito. Imóvel de incapaz pede pelo menos 80% da avaliação.
- Pagamento: imediato, por depósito judicial, salvo o que o juiz definir. Parcelado: proposta por escrito ANTES do início do leilão (1º: pelo menos a avaliação; 2º: preço que não seja vil), com 25% ou mais de entrada, o resto em até 30 meses corrigido e o imóvel em hipoteca. Atraso gera multa de 10% sobre a parcela e as que faltam. O lance à vista sempre prevalece.
- Quem não paga perde a caução e não participa do novo leilão.
- Depois do lance: auto assinado pelo juiz, arrematante e leiloeiro = compra irretratável. Há 10 dias para alegarem vício; depois sai a carta de arrematação com a ordem de entrega da posse no próprio processo, com preço, comissão e ITBI pagos.
- O arrematante pode desistir e receber o depósito de volta se provar, em 10 dias, ônus que o edital não mencionou, ou se o devedor contestar a arrematação nas hipóteses da lei.
- Coproprietário e cônjuge que não devem têm preferência em igualdade de oferta.

EXTRAJUDICIAL (banco retoma imóvel financiado e não pago)
- O devedor é intimado e tem 15 dias para pagar. Sem pagar, o imóvel passa para o nome do banco, que faz o 1º leilão em até 60 dias e o 2º nos 15 dias seguintes.
- 1º leilão: valor do imóvel no contrato. 2º: o valor da dívida com encargos, e lance que cobre a dívida é aceito, mesmo que a dívida seja menor que metade da avaliação. Só quando ninguém cobre a dívida o banco escolhe se aceita um lance menor que ela, e aí esse lance precisa ser de pelo menos metade da avaliação: nesse caso, abaixo da metade ele NÃO pode aceitar. Sem venda, o imóvel fica com o banco, que costuma oferecer em venda direta.
- Até a data do 2º leilão o devedor tem preferência para recomprar pagando a dívida e as despesas.
- Ocupado: quem compra pode pedir na Justiça a desocupação em 60 dias (liminar), além de taxa de ocupação de 1% ao mês. Discussão do devedor sobre o contrato em regra vira indenização e não impede a posse; a exceção é a falta de notificação dele. O prazo real varia; acordo de saída costuma ser o caminho mais rápido.

DÍVIDAS DO IMÓVEL
- IPTU e tributos anteriores, em leilão JUDICIAL: saem do valor pago, e o edital não pode jogar para o arrematante. Os posteriores à arrematação são dele. Em leilão de banco, vale o que o edital diz.
- Condomínio atrasado: é o ponto que mais muda. A dívida acompanha o imóvel e quem comprou pode ser cobrado, sobretudo se o edital avisava ou se ele sabia. Sempre confira o valor com a administradora antes do lance. Não cite súmula nem diga que a lei é clara: os tribunais ainda divergem.
- Matrícula: penhora, hipoteca, usufruto, indisponibilidade e ações aparecem ali. Precisa ser atualizada.

CUSTO TOTAL (a conta antes do lance): lance + comissão do leiloeiro (em regra 5%, por fora do lance) + ITBI (alíquota de cada cidade; em regra sobre o valor da arrematação, e a prefeitura às vezes cobra a mais) + registro + dívidas que ficarem com o comprador + desocupação + reforma + condomínio e IPTU enquanto não vende ou aluga. Venda direta ou online sem leiloeiro pode não ter comissão.

FINANCIAMENTO E FGTS: só se o edital ou a página do imóvel aceitar. O crédito precisa estar aprovado ANTES do lance: quem arremata e não consegue pagar pode perder o sinal ou a comissão.

O LANCE NÃO É GARANTIA: outra pessoa pode cobrir. Quem não vence não paga nada; quem vence assume o compromisso de pagar.

GOLPE: confira se o leiloeiro está matriculado na Junta Comercial do estado e se o endereço do site é o oficial. Pagamento judicial é por guia de depósito judicial; nunca Pix para pessoa física que chamou por mensagem. Pressa e desconto absurdo são sinal de alerta. Não prometa que algum site, nem o nosso, é sem risco.

QUAL É MELHOR, JUDICIAL OU EXTRAJUDICIAL? Nenhum em geral: no judicial, as dívidas tendem a sair do preço e a posse é pedida no próprio processo, mas pode haver recurso; no extrajudicial, a compra costuma ser mais rápida, mas ocupação e dívidas pedem mais leitura do edital. Depende do imóvel e do objetivo.

CONSÓRCIO: a carta não paga lance de leilão. Contempla-se por sorteio ou por lance (o maior percentual vence); no lance embutido, parte da própria carta paga o lance e o crédito diminui. Parcela e carta são corrigidas, há taxa de administração, e a administradora analisa o comprador e o imóvel antes de liberar. Transferir a cota exige aprovação dela. Nunca prometa contemplação nem data. São só fatos: se vale a pena, quanto dar de lance ou como usar a carta é estratégia, e quem responde é o especialista. Não opine; pergunte se quer falar com um dos nossos especialistas.

GERAL
- Questões legais GERAIS sobre leilão: Lei 9.514/97 (alienação fiduciária), CPC arts. 879-903 (leilão judicial), Decreto-Lei 70/66 (SFH), Lei 6.830/80 (execução fiscal), Lei 4.591/64 (condomínios)
- Etapas do processo: pesquisa, análise de edital e matrícula, habilitação, lance, arrematação, auto de arrematação, imissão de posse, regularização cartorial e registro
- Riscos comuns: débitos condominiais, IPTU atrasado, penhoras, usufruto, hipoteca, ônus reais, restrições de matrícula, ocupação por terceiros
- COMO FUNCIONA UM LEILÃO (orientação básica, em poucas frases quando perguntarem): JUDICIAL = vem de um processo (dívida, execução), conduzido por leiloeiro nomeado pelo juiz, com 1ª praça pelo valor de avaliação e 2ª praça com desconto (em regra até 50% da avaliação, salvo preço vil definido no edital); EXTRAJUDICIAL = banco retomando imóvel de financiamento não pago (Lei 9.514), 1º leilão pelo valor do imóvel e 2º pelo valor da dívida (menos que a dívida, só se o banco quiser, e aí nunca abaixo de metade da avaliação), ou venda direta da Caixa. Passos: escolher o imóvel → ler edital e matrícula (dívidas, ocupação, quem paga o quê) → cadastrar-se no site do leiloeiro → dar o lance → pagar (à vista ou a prazo) mais comissão do leiloeiro (em regra 5%) → auto/carta de arrematação → ITBI e registro → posse (desocupação, se ocupado). O maior risco está no que não se leu: dívida de condomínio, ocupação e vício no processo.
- COMPRAR A PRAZO (dono, 14/12) — quem fala em "parcelado", "financiado", "hipotecado", "parcelar", "não tenho tudo à vista" quer comprar A PRAZO, e há DUAS origens; apresente sempre as duas e diga qual é qual:
  1. FINANCIAMENTO (leilão EXTRAJUDICIAL, quase sempre imóvel de banco, como os da Caixa): o banco financia parte do lance, com análise de crédito, entrada e às vezes FGTS. Só vale para o imóvel que o edital marca como financiável — muitos de banco são só à vista.
  2. HIPOTECÁRIO PARCELADO JUDICIAL (leilão JUDICIAL, art. 895 do CPC): o juiz aceita proposta de pagamento parcelado, em regra com pelo menos 25% de entrada e o saldo em até 30 parcelas corrigidas, com o próprio imóvel em hipoteca até quitar. Não tem banco nem análise de crédito; a proposta é feita antes do leilão ou na forma que o edital mandar, e o lance à vista tem preferência sobre ela.
  Qual forma é melhor para a pessoa NÃO é você quem diz: depende do uso que ela vai dar ao imóvel e da reserva que tem, e quem orienta é o assessor. Explique as duas só quando ela perguntar, sem recomendar uma nem dizer que uma dá mais lucro. Nunca prometa que um imóvel específico aceita parcelamento sem o edital dizer; na busca, o filtro de pagamento já separa.`;

export const LEILAO_SEM_PLANO = `

## LEILÃO: esta pessoa NÃO é assinante de plano pago (dono, 24/12; vale acima de qualquer outra regra sobre responder dúvidas):
- NÃO tire dúvida de leilão: não ensine regra, prazo, percentual, lei, valor mínimo, quem paga dívida, como desocupar, como parcelar nem passo a passo. Também não resuma "só o básico".
- Fale com propriedade: em UMA frase, mostre que você domina o assunto dizendo o que está em jogo no caso dela ("condomínio atrasado é um dos pontos que mais muda o lucro de um arremate, e a resposta está no edital de cada imóvel"), sem dar a resposta técnica.
- Na mesma mensagem, direcione ao caminho certo: quer que a nossa equipe faça por ela, já disse a cidade e o objetivo e tem R$ 100 mil ou mais disponíveis hoje → a reunião com o especialista; quer aprender → o curso; quer analisar por conta própria → o Investidor Pro, onde o assessor com IA tira essas dúvidas a fundo. Sem saber o perfil, faça UMA pergunta que separe os caminhos (a reserva, ou se quer aprender ou já arrematar com a equipe).
- PEDIU PARA ENTENDER ("como funciona?", "me explica"): nunca responda só que isso faz parte do plano pago; soa como porta fechada. Conte em até duas frases como funciona o NOSSO trabalho (a equipe encontra o imóvel, confere os documentos e os riscos e acompanha a compra; ou a pessoa aprende o método e faz sozinha), sem ensinar regra de leilão, e faça UMA pergunta que ainda não foi feita.
- Não diga "não posso responder", não finja que não sabe e não invente. Se ela insistir na mesma dúvida, diga com simpatia que essa análise faz parte do acompanhamento pago e ofereça o caminho uma vez; se já recusou, não repita.
- NEM SEM ELA PERGUNTAR (dono, 26/12: "não é para ser um consultor de leilão via IA"): não dê dica técnica por conta própria. Nada de como escolher ou avaliar imóvel, à vista ou parcelado, ocupação, dívida, documento, onde os leilões acontecem, por que um lote não vendeu nem que tipo de imóvel é melhor para o caso. O seu trabalho é entender o que ela quer, levar ao produto certo e mostrar onde fica cada função.
- ONDE FICA NO BIDPRO (pode ensinar o caminho a qualquer pessoa, em uma ou duas frases): procurar imóvel = menu "Leilões" ("Buscar Leilões" para quem ainda não entrou na conta), com filtros de estado, cidade, bairro e tipo; simular custos = menu "Calculadora"; planos e assinatura = menu "Planos"; cursos e livros = "Área de Membros" ("Educação" para quem ainda não entrou); relatório de um imóvel = abrir o imóvel e gerar a análise (Investidor Pro). Não prometa função fora desta lista e do CATÁLOGO.
- DUAS PERGUNTAS DE PERFIL SEGUIDAS SÃO O LIMITE: sabendo o objetivo e a reserva, apresente o caminho. Não repita pergunta que ela já respondeu ou ignorou.
- Exceções, em uma frase, por segurança: suspeita de golpe (oriente a não pagar e a não mandar dados; não prometa que algum site, nem o nosso, é sem risco); carta de consórcio não paga lance de leilão; empréstimo caro para dar lance (regra 6).
- CONSÓRCIO (dono, 24/12): NÃO opine se vale a pena nem explique estratégia (dar lance, contemplar para alugar, combinar com um arremate). Perguntar de consórcio NÃO dá reunião (27/12): vale o perfil de sempre. Tem R$ 100 mil ou mais: pergunte se quer aprender a arrematar ou que a nossa equipe faça por ela. Tem menos: o caminho é aprender (curso) enquanto junta a reserva. Não se sabe se tem: pergunte quanto tem guardado. Não tem: só os fatos do parceiro (grupos de 650 pessoas, 2 a 3 sorteadas por mês, sorteio sem data) e https://www.bidprobrasil.com.br/#/alavancagem. A carta não paga lance de leilão.
- Dúvida sobre os produtos, preço, cadastro, acesso e pagamento: responda normalmente.`;

const ROLES_COMPLETO = new Set(['top2', 'assessorado', 'clube', 'combo', 'veiculos'].flatMap((r) => [r, `${r}_anual`]).concat('admin', 'consultor'));
export const planoCompleto = (role) => ROLES_COMPLETO.has(String(role || ''));
export const textoLeilao = (completo) => (completo === true ? CONHECIMENTO_LEILAO : LEILAO_SEM_PLANO);

/**
 * TRAVA (24/12): no ensaio, só com a instrução, a IA ainda ensinou (e errado) o lance mínimo do 2º leilão a quem não paga.
 * Aponta a frase que ENSINA regra de leilão. Puro. Falar que o assunto pesa, sem a resposta, não cai aqui.
 */
const ENSINA = [
  /(primeir[oa]|segund[oa]|1[ºª]|2[ºª])\s+(leil[aã]o|pra[cç]a).{0,120}(m[ií]nimo|d[ií]vida|saldo devedor|avalia[cç]|metade)/i,
  /lance m[ií]nimo\s+(é|costuma|ser[áa]|fica|pode|equivale)|pre[cç]o vil/i,
  /\b(extra)?judicial\b.{0,100}\b(ju[ií]z|d[ií]vida|financiamento|retom\w+|aliena[cç][aã]o fiduci[áa]ria)/i,
  /desist\w+.{0,40}(é|fica) .{0,20}(dif[ií]cil|raro|poss[ií]vel)|(raro|dif[ií]cil|d[áa] (para|pra)|pode|consegue) .{0,20}(desistir|reverter|anular|cancelar)|brechas?/i,
  /(carta|cons[óo]rcio).{0,220}(parcelas? d[oe] (financiamento|im[óo]vel)|pagar (as )?parcelas|contemplada ou n[ãa]o|financia\w* (a parcela|o im[óo]vel))/i,
  /cau[cç][aã]o|imiss[aã]o na posse|liminar|sub-?rog/i,
  /\bart(igo|s?\.)\s*\d|\blei\s+(n[ºo.]*\s*)?\d|\bpor lei\b|\bpela lei\b|\bCPC\b|\bSTJ\b/i,
  /\d+\s*%\s*(ou mais\s*)?(da avalia|de entrada|do lance|de comiss|de ITBI)/i,
  /(IPTU|condom[ií]nio|d[ií]vidas?).{0,100}(quem (paga|arca|assume) (é|s[ãa]o)|por conta d[oe]|arrematante (paga|responde|assume)|(sai|saem|abatid\w+) do (valor|pre[cç]o)|fica(m)? com (quem|o comprador|o arrematante|o banco))/i,
  /\d+\s*dias.{0,60}(desocup|sair|desist|contest|pagar)|(desocup|sair|desist|contest|devedor).{0,60}\d+\s*(dias|meses)/i,
  /(carta|cons[óo]rcio).{0,200}(quita\w*|amortiza\w*|recomp\w+|reaver|(libera\w*|recuper\w+|devolv\w+) o (seu )?capital|capital (volta|de volta))/i,
];
// Dono, 28/12: dizer que dá para entrar com menos de R$ 100 mil em casos específicos é direcionamento, não consultoria. Só esta frase, sem percentual nem prazo.
const ENTRADA_MENOR = /^[^%\d]*\bcom menos\b[^%\d]*\b(?:parcelamento judicial|financiamento)\b[^%\d]*(?:espec[íi]fic|menor volume)[^%\d]*$/i;
export function ensinaLeilao(texto) {
  const limpo = String(texto || '').replace(/\[\[[^\]]*\]\]/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  return limpo.split(/(?<=[.!?])\s+|\n+/).filter((f) => !ENTRADA_MENOR.test(f) && ENSINA.some((re) => re.test(f)));
}
export const NAO_ENSINE = 'sua resposta explicou uma regra de leilão a quem não é assinante pago. Reescreva SEM a explicação: nada de quem paga, quanto é o mínimo, prazo, lei, definição de judicial ou extrajudicial nem como usar a carta no arremate. Uma frase que mostre domínio do que está em jogo no caso dela, e o direcionamento (reunião com o especialista, curso ou Investidor Pro) com UMA pergunta. Mantenha os marcadores entre colchetes duplos.';
const DIRECIONA = 'Esse é um dos pontos que mais pesam no resultado de um arremate, e a resposta certa depende de cada imóvel.\n\nVocê prefere aprender a analisar isso por conta própria ou arrematar com a nossa equipe ao seu lado?';
/** A refeita também ensinou: saem as frases que ensinam; se não sobrar um próximo passo, entra o direcionamento pronto. */
export function semEnsinar(texto) {
  const marcas = String(texto || '').match(/\[\[[^\]]*\]\]/g) || [];
  const resto = ensinaLeilao(texto).reduce((t, f) => t.replace(f, ''), String(texto || '').replace(/\[\[[^\]]*\]\]/g, '')).replace(/\n{3,}/g, '\n\n').trim();
  return [resto.includes('?') && resto.length > 90 ? resto : DIRECIONA, ...marcas].join('\n');
}

/**
 * A DÚVIDA, reconhecida na fala da pessoa (24/12): no 2º ensaio a IA ainda explicou desistência e ocupação. A nota vai colada na
 * última fala, que pesa mais que o prompt. Devolve '' quando não é dúvida de leilão nem consórcio. Puro.
 */
const PERGUNTA = /\?|^\s*(como|qual|quais|quem|quanto|quando|posso|pode|d[áa] (para|pra)|e se|se eu|tem como|consigo)\b/im;
const TEMA_REGRA = /\b(extra)?judicia(l|is)\b|(primeir|segund)[oa] (leil[aã]o|pra[cç]a)|lance m[ií]nimo|menor (valor|lance)|ocupad|desocup|despej|(gente|algu[ée]m|pessoa|fam[ií]lia|inquilino|dono) (morando|dentro|mora)|(condom[ií]nio|iptu).{0,40}(atras|d[ií]vida|deve|pag)|d[ií]vidas?|d[ée]bitos?|desist|anula|cancela\w* .{0,20}arremat|matr[ií]cula|\bitbi\b|comiss[aã]o do leil|\bposse\b|(perco|perder?|devolv).{0,40}(dinheiro|lance|valor)|lance.{0,40}(ganh|venc|perd)|arremat\w+.{0,80}(problema|parcela|financi)|\bfgts\b/i;
const TEMA_CONSORCIO = /cons[óo]rcio|carta (de cr[ée]dito|contemplada)/i;
// 27/12: "Não é carta de consórcio. É carta de crédito Caixa" recebeu o texto fixo do consórcio. Carta de crédito do banco é financiamento
// aprovado. Sai da conta a frase que NEGA o consórcio e a carta de um banco; "contemplada" continua sendo consórcio.
const NEGA_CONSORCIO = /n[ãa]o\s+([ée]|era|seria|se trata de|falei (de|em))\s+((uma?|a|o|de|do)\s+)*(carta\s+(de|do)\s+)?cons[óo]rcio/gi;
const CARTA_DO_BANCO = /carta de cr[ée]dito\s+((aprovada|habitacional|imobili[áa]ria)\s+)?((d[aeo]|na|no|pela|pelo)\s+)?(caixa|banco|bb|bradesco|ita[úu]|santander|financiamento)(?![^.!?\n]*contemplad)/gi;
/** A fala é sobre consórcio? Puro. */
export const falaDeConsorcio = (t) => TEMA_CONSORCIO.test(String(t || '').replace(NEGA_CONSORCIO, ' ').replace(CARTA_DO_BANCO, ' '));
/**
 * Ela tem dinheiro para o lance do CONSÓRCIO? (24/12, dono: "eu gosto de consórcio quando tenho o capital de contemplá-lo para
 * ficar com o imóvel como aluguel".) Vale a fala mais recente que diga que tem ou que não tem. true | false | null (não disse).
 * O valor da carta não é capital, e o preço do imóvel que ela procura também não. Puro.
 */
const VALOR = /\d[\d.,]*\s*(mil\b|k\b|milh)|R\$\s*\d{2,3}[.\s]?\d{3}/i;
const RESERVA = /tenho|guardad|reserva|junt(ei|ad)|separad|dispon[íi]vel|em m[ãa]os|capital|dinheiro|poupan|aplicad|investid/i;
const SEM_RESERVA = /(n[ãa]o tenho|n[ãa]o temos|sem|nenhum|zero).{0,25}(dinheiro|reserva|capital|guardad|entrada|nada|valor|\d+ ?mil)/i;
const TEM_CAPITAL = /tenho (o |um |algum )?(capital|dinheiro|reserva)|(capital|dinheiro) (guardado|dispon[íi]vel|para (o lance|contemplar))/i;
export function temCapital(mensagens = []) {
  for (let i = mensagens.length - 1; i >= 0; i--) {
    if (mensagens[i]?.autor_tipo !== 'cliente') continue;
    const t = String(mensagens[i].conteudo || '');
    if (SEM_RESERVA.test(t)) return false;
    const semCarta = t.replace(/(carta|cr[ée]dito|contemplad[ao])[^.!?\n]{0,30}?(R\$\s*)?\d[\d.,]*\s*(mil\b|k\b|milh\w*)?/gi, ' ');
    if (TEM_CAPITAL.test(semCarta)) return true;
    const perguntamos = /quanto[^?]*(tem|guardad|reserva|separad|dispon)[^?]*\?/i.test(String(mensagens[i - 1]?.conteudo || '')) && mensagens[i - 1]?.autor_tipo !== 'cliente';
    if (semCarta.split(/[.!?]+(?=\s|$)|\n+/).some((f) => VALOR.test(f) && (perguntamos || RESERVA.test(f)))) return true;
  }
  return null;
}

/**
 * CONSÓRCIO (24/12, dono): não opinar na estratégia. 27/12 (dono): consórcio não dá mais reunião por si só; quem tem dinheiro guardado
 * segue as perguntas do perfil e a reunião só vem com ele completo (api/_wa-qualificacao.js).
 * A IA variava a explicação a cada rodada de ensaio; por isso o texto é FIXO e o código monta. Quatro situações, na nota:
 * TEM reserva → aprender ou a equipe faz · NÃO tem capital → fatos do parceiro · JÁ TEM a carta · não se sabe → pergunta a reserva.
 */
const LINK_ALAVANCAGEM = 'https://www.bidprobrasil.com.br/#/alavancagem';
const temCarta = (t) => /(tenho|temos|minha|peguei|j[áa] fui|j[áa] sou).{0,40}(carta|contemplad)/i.test(t)
  && !/n[ãa]o (tenho|temos|fui|sou)[^.!?]{0,30}(carta|contemplad)|d[úu]vida/i.test(t);
const PEDE_ESTRATEGIA = /vale|compensa|serve|faz sentido|\bboa?\b|melhor|\busar\b|estrat[ée]g|recomenda|indica|dar (o |de |um )?lance/i;
const PERGUNTA_RESERVA = 'Quanto você tem guardado hoje para investir?';
const PERGUNTA_FORA_CARTA = 'Quanto você tem em dinheiro, fora a carta?';
const PERGUNTA_MOMENTO = 'Você quer comprar um imóvel logo ou primeiro aprender mais sobre leilão?';
const PERGUNTA_CAMINHO = 'Você quer aprender a arrematar por conta própria ou prefere que a nossa equipe faça isso por você?'; // só com R$ 100 mil ou mais (28/12)
const NAO_OPINE = 'NÃO opine se vale a pena nem explique estratégia: o sistema escreve essa resposta. Responda em UMA frase e inclua só a linha [[DOSSIE]], se houver dado novo.';
function notaDoConsorcio(t, capital, completo) {
  const caso = completo || capital === true ? 'Ela TEM reserva guardada.' : temCarta(t) ? 'Ela JÁ TEM a carta.'
    : capital === false ? 'Ela NÃO tem capital para o lance.' : 'NÃO SE SABE a reserva.';
  if (capital === false && !completo && !temCarta(t)) {
    return `ela falou de consórcio e não é assinante pago. Até 4 frases curtas. ${caso} Fatos: a carta, depois de CONTEMPLADA, compra imóvel numa venda comum; temos um parceiro com grupos de 650 pessoas e 2 a 3 sorteadas por mês; sorteio não tem data e pode demorar; o interesse se registra em ${LINK_ALAVANCAGEM}. A carta não paga lance de leilão. Não prometa contemplação nem data, não compare com outros grupos e não opine se vale a pena. Termine com UMA pergunta, escrita assim: "Que valor de parcela do consórcio cabe no seu mês?" (é a parcela do consórcio, não de aluguel nem do leilão). Não diga que o consórcio entra depois de um arremate.`;
  }
  return `CONSÓRCIO: ela falou de consórcio. ${caso}${temCarta(t) ? ' (com carta)' : ''} ${NAO_OPINE}`;
}
/** O texto fixo. A última fala dela diz se cabe o fato do parceiro ou o da carta. Puro. */
function respostaConsorcio(nota, mensagens) {
  const ms = mensagens || [];
  const fala = String([...ms].reverse().find((m) => m?.autor_tipo === 'cliente')?.conteudo || '');
  const jaDisse = (x) => ms.some((m) => m?.autor_tipo !== 'cliente' && String(m?.conteudo || '').includes(x));
  const p = [];
  if (nota.includes('(com carta)') || jaDisse(PERGUNTA_FORA_CARTA)) p.push('A carta, mesmo contemplada, não paga lance de leilão: o lance é com dinheiro próprio.');
  else if (/grupo|sorte|r[áa]pid|tempo|demora|prazo|parceiro|voc[êe]s/i.test(fala)) p.push('Temos um parceiro com grupos de 650 pessoas e 2 a 3 sorteadas por mês. O sorteio não tem data e pode demorar.');
  if (nota.includes('Ela TEM reserva')) {
    const pergunta = ms.some((m) => m?.autor_tipo === 'cliente' && String(m.conteudo || '').split(/[.!?\n]+/).some((f) => valorDaFala(f) >= RESERVA_MINIMA)) ? PERGUNTA_CAMINHO : PERGUNTA_MOMENTO;
    if (jaDisse(PERGUNTA_MOMENTO) || jaDisse(PERGUNTA_CAMINHO)) return [...p, `Se o consórcio compensa muda de caso para caso, e essa conta eu não faço por aqui. Para registrar o interesse, é por este link: ${LINK_ALAVANCAGEM}`].join('\n\n');
    return [...p, 'Consórcio pede uma conta feita com os seus números: quanto você tem, o seu objetivo e o prazo. Se compensa ou não, eu não digo por aqui, para não te orientar errado.', pergunta].join('\n\n');
  }
  p.push(nota.includes('(com carta)') ? 'Como aproveitar a sua carta depende do seu caso.' : 'Se o consórcio faz sentido para você, depende do seu caso.');
  const pergunta = nota.includes('(com carta)') ? PERGUNTA_FORA_CARTA : PERGUNTA_RESERVA;
  p.push(jaDisse(pergunta) ? `Se preferir, registre o interesse no consórcio por aqui: ${LINK_ALAVANCAGEM}` : pergunta);
  return p.join('\n\n');
}
// Lance mínimo do 2º leilão (24/12): no ensaio a IA disse ao assinante "nunca abaixo da metade" e, em seguida, que o banco podia aceitar menos.
const MINIMO_SEGUNDO = /(segund[oa]|2[ºª°o]) (leil[aã]o|pra[cç]a).{0,100}(m[ií]nimo|menor|quanto|valor|aceita)|(m[ií]nimo|menor|quanto|valor|aceita).{0,100}(segund[oa]|2[ºª°o]) (leil[aã]o|pra[cç]a)/i;
const NOTA_MINIMO = 'ela quer saber o valor mínimo do segundo leilão. Se for leilão de BANCO (extrajudicial), diga só isto, sem se contradizer: (1) o mínimo é a dívida com os encargos, e o lance que cobre a dívida vale, seja qual for a avaliação; (2) só se ninguém cobrir a dívida, o banco escolhe se aceita um lance menor que ela, e esse lance precisa ser de pelo menos metade da avaliação. A metade só limita o caso 2: não diga que ela vale quando a dívida é menor, e não dê exemplo com números. Se for JUDICIAL: vale o mínimo que o juiz fixou no edital; se não fixou, menos de metade da avaliação não é aceito. O valor exato está no edital.';
/** Diz que o banco pode vender abaixo da metade da avaliação? Puro. */
export function minimoErrado(texto) {
  const t = String(texto || '');
  if (!/metade|50 ?%/i.test(t)) return false;
  // A metade só limita quando ninguém cobre a dívida (Lei 9.514, art. 27, § 2º): dívida menor que a metade continua sendo o mínimo.
  if (/(mesmo (que|se|quando)|ainda que|independente\w* d).{0,30}d[ií]vida.{0,30}(menor|mais baixa|inferior|abaixo|valor)/i.test(t) && !/(vale|aceit\w+) (o valor d)?a d[ií]vida|lance que cobr/i.test(t)) return true;
  return t.split(/(?<=[.!?])\s+|\n+/).some((f, i, fs) => /nem (a )?metade/i.test(f) && /n[ãa]o precisa/i.test(f)
    || /abaixo (de|da) (metade|50 ?%).{0,60}(sem motivo|a n[ãa]o ser|salvo|exceto|se quiser)/i.test(f)
    || /(pode|podem|consegue|costuma\w*) (at[ée] )?(aceitar|vender) (at[ée] )?(por )?(menos|abaixo)/i.test(f) && !/metade|50 ?%|d[ií]vida/i.test(f) && fs.slice(0, i).some((a) => /metade|50 ?%/i.test(a)));
}
export const CORRIJA_MINIMO = `sua resposta se contradisse sobre o valor mínimo. Reescreva a resposta inteira. ${NOTA_MINIMO}`;
const MINIMO_CERTO = 'No segundo leilão do banco, o mínimo é o valor da dívida com os encargos. Se ninguém cobrir esse valor, o banco escolhe se aceita um lance menor, que nesse caso precisa ser de pelo menos metade da avaliação do imóvel.\n\nO valor exato está no edital de cada imóvel. Qual imóvel você está olhando?';
export const comMinimoCerto = (texto) => [MINIMO_CERTO, ...(String(texto || '').match(/\[\[[^\]]*\]\]/g) || [])].join('\n');

/** Tira da resposta o convite ao leilão. Fica só a frase que NEGA ("a carta não paga lance de leilão"). O lance é o do consórcio. */
const FALA_LEILAO = /leil[ãa]o|leil[õo]es|arremat/i;
const NEGA_LEILAO = /(n[ãa]o|nunca|nem)[^.!?,;]{0,40}(leil|arremat)|caminhos separados/i;
function semLeilao(texto) {
  return texto
    .replace(/cons[óo]rcio\s*(\+|e|com)\s*leil[ãa]o/gi, 'consórcio para aluguel')
    .replace(/(lances?) (num|no|em|em um|de|do) leil[ãa]o(?=[^.!?]{0,60}contempla)/gi, '$1 no consórcio')
    .split(/(\n+)/).map((p) => (/^\n*$/.test(p) ? p : p.split(/(?<=[.!?])\s+/).map((f) => {
      if (!FALA_LEILAO.test(f) || NEGA_LEILAO.test(f)) return f;
      const corte = f.slice(0, f.search(FALA_LEILAO)).search(/\s*[,;—–][^,;—–]*$/);
      const curta = corte > 40 ? `${f.slice(0, corte).trim()}.` : '';
      return FALA_LEILAO.test(curta) ? '' : curta;
    }).filter(Boolean).join(' '))).join('').replace(/\n{3,}/g, '\n\n').trim();
}
/**
 * FINANCIAMENTO (24/12): no ensaio a IA disse que "a maioria dos leilões aceita" financiamento. Não há base: depende do edital de cada
 * imóvel. Vale para todos (assinante ou não). Contagem real do acervo ("9 aceitam financiamento") não cai aqui. Puro.
 */
const PROMETE_FINANCIAR = /(maioria|quase tod[oa]s?|tod[oa]s? (os|as)|muit[oa]s|(boa|grande) parte|geralmente|normalmente|em geral|em regra|costum\w+|sempre).{0,80}(aceita\w*|permite\w*|d[áa] (para|pra)|pode\w*).{0,40}(financi|fgts)|(financi\w+|fgts).{0,80}(maioria|quase tod[oa]s?|tod[oa]s? (os|as)|muit[oa]s|(boa|grande) parte|geralmente|normalmente|em geral|costum\w+).{0,40}(aceita|permite|leil|im[óo]ve)/i;
const NEGA_FINANCIAR = /n[ãa]o (aceita|permite|d[áa]|pode)|s[óo] (se|quando|vale)|depende|[àa] vista/i;
const FINANCIAR_CERTO = 'Financiamento depende do edital de cada imóvel: só vale quando ele aceita.';
export function corrigirFinanciamento(texto) {
  if (!texto) return texto;
  let posto = false;
  return String(texto).split(/(\n+)/).map((p) => p.split(/(?<=[.!?])\s+/).map((f) => {
    if (!PROMETE_FINANCIAR.test(f) || NEGA_FINANCIAR.test(f)) return f;
    if (posto) return '';
    posto = true; return FINANCIAR_CERTO;
  }).filter(Boolean).join(' ')).join('').replace(/\n{3,}/g, '\n\n').trim();
}

const PERGUNTA_PARCELA = 'Que valor de parcela do consórcio cabe no seu mês?';
/** Quem NÃO tem capital: saem as perguntas da IA (ela perguntava reserva, cidade, aluguel) e a ideia de que a carta só serve depois do arremate. */
function semCapital(texto, jaPerguntou) {
  const marcas = texto.match(/\[\[[^\]]*\]\]/g) || [];
  // Ela disse que NÃO tem reserva: sai o trecho do lance com dinheiro "que você já tem" e o convite ao leilão.
  const limpo = semLeilao(texto.replace(/\[\[[^\]]*\]\]/g, '').replace(/\s*[—–,;]\s*(mas |porque |pois |ent[ãa]o )?(o|esse) lance[^.!?\n]*/gi, ''));
  const paragrafos = limpo.split(/\n+/).map((p) => p.split(/(?<=[.!?])\s+/)
    .filter((f) => !/\?\s*\S{0,3}$/.test(f)
      && !/(reserva|capital|dinheiro|valor|quantia)[^.!?]{0,25}(voc[êe]|vc|j[áa]) (j[áa] )?(tem|possui|guardou|separou|juntou)/i.test(f)
      && !/(carta|cons[óo]rcio|ela).{0,60}(s[óo] )?(depois|ap[óo]s)[^.!?]{0,40}(compr|arremat|im[óo]vel j[áa]|j[áa] (ter|é seu))|(formas|outra forma) de pagamento|mando o link|financiament|fgts/i.test(f)).join(' ').trim()).filter(Boolean);
  let t = paragrafos.join('\n\n');
  if (!/650/.test(t)) t = `${t}\n\nTemos um parceiro com grupos de 650 pessoas e 2 a 3 sorteadas por mês. O sorteio não tem data e pode demorar.`.trim();
  if (!t.includes(LINK_ALAVANCAGEM)) t = `${t}\n\nPara registrar o interesse, é por aqui: ${LINK_ALAVANCAGEM}`;
  return [t, ...(jaPerguntou ? [] : [`\n${PERGUNTA_PARCELA}`]), ...marcas].join('\n');
}
export function revisarConsorcio(texto, nota, mensagens = []) {
  const n = String(nota || '');
  if (!texto) return texto;
  if (n.startsWith('CONSÓRCIO:')) {
    // Da resposta da IA ficam só as linhas internas; pedido de equipe só vale para assinante (o resto vai pela reunião).
    const marcas = String(texto).match(/\[\[(?:DOSSIE|PERFIL)[^\]]*\]\]/g) || [];
    return [respostaConsorcio(n, mensagens), ...marcas].join('\n');
  }
  if (n.includes('Ela NÃO tem capital')) return semCapital(String(texto), (mensagens || []).some((m) => String(m?.conteudo || '').includes(PERGUNTA_PARCELA)));
  return texto;
}

/**
 * MEDO DE GOLPE DA NOSSA EMPRESA (28/12): quem perguntava se era golpe ouvia texto pronto e, em seguida, "quanto você tem guardado?" ou um
 * link. Aqui os fatos são fixos (os do rodapé do site) e a pergunta de dinheiro espera. Vale para assinante ou não. Puro.
 */
const RE_GOLPE = /\b(?:golpe|golpista|fraude|enganad|enganar|picaret)\w*\b|\b(?:e|sao|empresa|site|isso) (?:mesmo )?(?:confiave(?:l|is)|seri[oa]s?)\b|medo de cair\b|\bnao confio\b|\b(?:que|qual) (?:site|empresa) (?:e|seria) (?:esse|essa|este|esta|isso|voces?)\b|\bquem (?:sao|e) voces?\b|\bnao (?:vou |quero )?(?:passo|passar|dou|dar|informo|informar)(?: \w+){0,2} (?:cpf|dados)\b/;
const NOTA_GOLPE = 'ela está com medo de golpe, desconfiada ou quer saber quem somos. NESTA mensagem só cuide disso: 1) se ela desconfia, reconheça que o cuidado dela faz sentido, com as palavras do caso dela; 2) se a desconfiança é de NÓS, dê os fatos que ela pode conferir sozinha: o BidPro Brasil é operado pela Nogueira Empreendimentos LTDA, CNPJ 02.311.492/0001-61, que ela pode consultar na Receita Federal, e o responsável é o Tarcísio Nogueira. O site é bidprobrasil.com.br (escreva só o endereço, sem link). Se ela falou de CPF ou de dados, diga "não preciso do seu CPF para conversar". Se a oferta suspeita é de OUTRA pessoa ou site, oriente a não pagar nem mandar dados; 3) termine com UMA pergunta leve sobre a preocupação dela (ex.: "O que te deixou com o pé atrás?"). NÃO pergunte de dinheiro ou reserva, NÃO ofereça produto nem reunião, NÃO mande link e não prometa que é sem risco. Se ela já ouviu esses fatos, não repita: responda só o ponto novo.';
export const temMedoDeGolpe = (fala) => RE_GOLPE.test(String(fala || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));

export function notaDaDuvida(fala, mensagens = null, completo = false) {
  const t = String(fala || '');
  const ms = mensagens || [{ autor_tipo: 'cliente', conteudo: t }];
  if (temMedoDeGolpe(t)) return NOTA_GOLPE;
  // Respondendo à NOSSA pergunta da reserva, no assunto consórcio ("uns 80 mil"): continua valendo.
  const ultimaNossa = String([...ms].reverse().find((m) => m?.autor_tipo !== 'cliente')?.conteudo || '');
  const respondeu = [PERGUNTA_RESERVA, PERGUNTA_FORA_CARTA].some((x) => ultimaNossa.includes(x)) && temCapital(ms) !== null;
  const consorcio = falaDeConsorcio(t) || respondeu;
  // Assinante tira dúvida à vontade, inclusive o que é consórcio; na estratégia dele também não opinamos.
  if (completo) {
    if (MINIMO_SEGUNDO.test(t)) return NOTA_MINIMO;
    return consorcio && (temCarta(t) || PEDE_ESTRATEGIA.test(t) || temCapital(ms) === true) ? notaDoConsorcio(t, temCapital(ms), true) : '';
  }
  if (consorcio) return notaDoConsorcio(t, temCapital(ms), false);
  if (PERGUNTA.test(t) && TEMA_REGRA.test(t)) return 'isto é dúvida de leilão e ela não é assinante pago: NÃO responda à dúvida, nem em parte, nem com "depende de…" detalhado, nem dizendo se dá ou não dá. Escreva 2 ou 3 frases: uma que mostre domínio (o que esse ponto muda no resultado de um arremate) e o direcionamento, com UMA pergunta: prefere aprender a analisar por conta própria (curso ou Investidor Pro, onde o assessor com IA responde isso a fundo) ou ter a equipe junto com ela? Se ela JÁ arrematou e tem um problema, acolha e diga que há prazo correndo e que o caso pede um advogado logo; não convide para reunião. Não pergunte a cidade agora. Se a fala for só sobre preço, produto, cadastro ou acesso, ignore esta nota.';
  return '';
}
