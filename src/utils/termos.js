import { textoFaixas, resumoFaixas } from './honorarioFaixas.js';
// Termo de ciência de compra — versionado para rastreabilidade (chargeback).
// Ao mudar o texto, incremente a versão: o aceite grava a versão vigente.
// v3.0 (30/07/2026): termo AMPLO por produto — natureza informativa, IA, ausência de
// garantia de resultado, riscos do leilão, PI, cobrança/arrependimento, LGPD, foro.
// v3.2 (03/08/2026): entrou em operação a CÓPIA DE SEGURANÇA FORA DO PAÍS (Cloudflare R2,
// América do Norte). O Art. 33, VIII da LGPD exige consentimento **específico e destacado**
// para transferência internacional — não basta estar diluído na Política. Por isso o termo
// de re-aceite ganhou um bloco próprio sobre o tema e a versão subiu, o que faz TODO usuário
// logado ver o popup de re-aceite. Aceites antigos preservam a versão com que foram gravados.
// v3.3 (08/08/2026): mudam as REGRAS DE DINHEIRO do Programa de Parceiros — o parceiro em
// plano GRATUITO passa a ganhar por indicação; o saque ganha limite de R$ 2.500 por
// mês-calendário; acima disso passa a exigir NOTA FISCAL do beneficiário, exigência FISCAL
// que vale para TODAS as categorias (parceiro, prestador e equipe), e, para o parceiro
// gratuito, também assinatura ativa. Decisão do dono (08/08): "atualiza os termos e todos os
// que já são parceiros devem aceitar" — sem repetir KYC, basta aceitar. Por isso a versão
// sobe: subir a versão é o que faz TODO usuário logado ver o popup de re-aceite.
// O aceite é PRÉ-REQUISITO DE SAQUE, travado no servidor (regra `saque.exige_termos_vigentes`
// em `regra_negocio`) — não é só um popup que dá para fechar.
// ⚠️ Redação técnica pendente de validação do JURÍDICO (reunião do dono).
export const TERMOS_VERSAO = '3.4';

// Versões POR FAMÍLIA que evoluíram além da base (o aceite grava `<família>-v<versão>`;
// quem aceitou a anterior re-aceita a nova na próxima contratação — sem forçar re-aceite
// global da plataforma). v3.1 (30/07/2026, pedido do dono): honorários de êxito ganham
// MÍNIMO de R$ 7.000; Leilão Club redefinido como MENTORIA + ASSESSORIA (todas as regras
// da assessoria se aplicam; assessoria inclusa limitada a 1 imóvel/mês).
// (Mantidas em 3.1: o que mudou na 3.2 base foi o termo de RE-ACEITE da plataforma, não o
// texto destas famílias. Quem contratar assessoria/clube seguia aceitando o 3.1 delas.)
// assessorado/clube → 3.2 (03/09/2026, pedido do dono): pagamento — inclusive honorários de
// êxito — passa a ser EXCLUSIVAMENTE pelos meios da Plataforma; pagar por fora passa a ser
// quebra contratual por tentativa de extravio de valores, eximindo a empresa da continuidade
// do fluxo de arrematação. Mesma cláusula entrou no contrato formal (TEMPLATE_ASSESSORADO/
// TEMPLATE_CLUBE em api/auto-contrato.js) e neste termo de ciência (item 7, acima).
// termos_uso 3.4 (16/10): nota fiscal em TODO saque, repasse pelo bruto. Sobe JUNTO com
// regra_negocio.saque.exige_termos_vigentes.versao ('termos_uso-v3.4', hoje v3.5) — as duas pontas precisam casar.
// assessorado 3.3 (23/10): a assessoria passa a incluir o Combo (Investidor Pro + Leilão de Veículos).
// termos_uso 3.5 (05/12): pagamento de saque uma vez por mês, no dia 10 (item 8.4). Sobe JUNTO com
// regra_negocio.saque.exige_termos_vigentes.versao ('termos_uso-v3.5').
// top2 3.4 e assessorado 3.5 (22/12): plano único — o Investidor Pro inclui veículos, revista e e-books.
// assessorado 3.6 (29/12): lista as publicações (3 livros + revista mensal), que compõem a nota da Assessoria. 3.7 (30/12): inclui o Guia das primeiras 48 horas.
// 30/12 (dono): uso PROFISSIONAL dos relatórios com clientes do assinante (Termos 7.1 a 7.3 e cláusula 8 daqui): termos_uso 3.6,
// top2 3.5, assessorado 3.8, clube 3.3, produto 3.5. termos_uso sobe JUNTO com regra_negocio.saque.exige_termos_vigentes ('termos_uso-v3.6').
const VERSAO_FAMILIA = { top2: '3.5', assessorado: '3.8', clube: '3.3', termos_uso: '3.6', produto: '3.5' /* 22/12: garantia estendida na cláusula 6 */ };

// ─── REGISTRO CENTRAL POR PRODUTO/SERVIÇO (pedido do dono, 30/07) ────────────────
// Cada produto tem TÍTULO amigável (auditoria/comprovante/360) e TERMO próprio
// versionado — o aceite grava `<família>-v<versão>` para resguardar a empresa em
// questionamento: dá para provar QUAL termo, de QUAL produto, em QUAL versão.
export const PRODUTO_TITULOS = {
  explorador: 'Assinatura Explorador',
  top2: 'Assinatura Investidor Pro',
  veiculos: 'Assinatura Leilão de Veículos',
  combo: 'Assinatura Combo Imóveis + Veículos',
  assessorado: 'Assessoria de Arrematação',
  clube: 'Leilão Club',
  consultor: 'Consultor/Afiliado',
  advogado: 'Advogado Parceiro',
  analista: 'Analista',
  parceiro: 'Programa de Parceiros (Termo de Adesão)',
  lgpd: 'Termos de Uso e LGPD (cadastro)',
  termos_uso: 'Termos da Plataforma (atualização)',
  produto: 'Cursos e Ebooks',
};

export function tituloProduto(key) {
  const k = String(key || '').toLowerCase();
  if (PRODUTO_TITULOS[k]) return PRODUTO_TITULOS[k];
  if (/^(ebook|curso)/.test(k)) return `Cursos e Ebooks — ${key}`;
  return key || '—';
}

// Família do termo (produtos digitais colapsam em 'produto'; desconhecido = 'geral').
function familiaTermo(key) {
  const k = String(key || '').toLowerCase();
  if (PRODUTO_TITULOS[k]) return k;
  if (/^(ebook|curso)/.test(k)) return 'produto';
  return 'geral';
}

// Versão POR PRODUTO gravada no aceite (aceites_plano.termos_versao).
export function versaoTermoProduto(key) {
  const fam = familiaTermo(key);
  return `${fam}-v${VERSAO_FAMILIA[fam] || TERMOS_VERSAO}`;
}

// Texto do termo da família — TERMO DE CONTRATAÇÃO AMPLO (v3.0), com as cláusulas de
// resguardo sobre o que é comercializado. Os parâmetros são opcionais: sem eles o texto
// sai com o rótulo genérico do produto — suficiente para o comprovante; no checkout,
// passe nome/valor/modelo reais.
export function termoDoProduto(key, { nome, valorLabel, modelo, inclui, bonus, garantiaDias } = {}) {
  const fam = familiaTermo(key);
  if (fam === 'termos_uso') {
    // Re-aceite dos termos da plataforma (não é compra): declaração simples e ampla.
    return {
      familia: fam, titulo: tituloProduto(key), versao: versaoTermoProduto(key),
      texto: 'Declaro que li e aceito a versão ATUALIZADA dos Termos de Uso e da Política de Privacidade da plataforma BidPro Brasil (bidprobrasil.com.br/#/termos e /#/privacidade), operada por Nogueira Empreendimentos LTDA (CNPJ 02.311.492/0001-61), incluindo as cláusulas sobre: natureza informativa e de apoio à decisão dos relatórios e análises (sem garantia de resultado, recomendação de investimento ou parecer jurídico definitivo); uso de inteligência artificial e de fontes públicas de terceiros, sujeitas a imprecisões; independência da plataforma em relação a leiloeiros, bancos e organizadores de certames; riscos inerentes à arrematação de imóveis em leilão, que correm por conta do arrematante; propriedade intelectual dos conteúdos; tratamento de dados pessoais conforme a LGPD (Lei nº 13.709/2018); e registro eletrônico deste aceite com data, hora, IP, dispositivo e código de verificação (MP nº 2.200-2/2001, art. 10, §2º).'
        + '\n\nUSO PROFISSIONAL DOS RELATÓRIOS (atualização de 30/12/2026). Declaro estar ciente de que quem tem o Investidor Pro ou a Assessoria ativos pode usar os relatórios que gerar para atender os próprios clientes em leilões, em nome próprio, nos limites dos itens 7.1 a 7.3 dos Termos de Uso: sem compartilhar a senha, sem vender ou publicar relatórios avulsos, sem retirar a identificação e as ressalvas, sem se apresentar como representante do BidPro Brasil, sem prometer resultado e respondendo pelo serviço que presta e pelos dados do cliente.'
        + '\n\nPROGRAMA DE PARCEIROS — REGRAS DE RECOMPENSA E DE SAQUE (atualização de 16/10/2026). Declaro estar ciente de que: (a) a adesão ao Programa de Parceiros é aberta a qualquer usuário cadastrado, INCLUSIVE NO PLANO GRATUITO, e a recompensa por indicação paga e não estornada é do parceiro; (b) o plano contratado influencia a PROFUNDIDADE da rede remunerada, conforme o Termo de Adesão; (c) TODO saque exige NOTA FISCAL DE SERVIÇO emitida pela empresa do beneficiário contra o BidPro Brasil, no valor BRUTO exato do saque — exigência de natureza FISCAL, aplicável a TODAS as categorias de beneficiário, incluindo parceiros, prestadores e integrantes da equipe; (d) o repasse é feito pelo valor BRUTO, sem retenção, e os tributos, contribuições e encargos incidentes sobre o valor recebido são de responsabilidade exclusiva do beneficiário; a nota anexada não pode ser excluída nem trocada pelo beneficiário, dependendo a substituição de liberação da equipe; (e) o saque observa, por MÊS-CALENDÁRIO e por beneficiário, um limite de R$ 2.500,00 (dois mil e quinhentos reais) sem exigência de plano pago; para o parceiro em plano GRATUITO, os saques acima desse limite mensal exigem assinatura de plano pago ativa; (f) a nota apresentada é conferida automaticamente quanto a emitente, tomador, valor e data, e, havendo código ou link de verificação da prefeitura emissora, essa verificação é consultada — divergência ou impossibilidade de conferência leva o pedido à análise humana, sem recusa automática; (g) os pagamentos aprovados são liberados uma vez por mês, no dia 10, a partir das 12h (horário de Brasília/Bahia), entrando no dia 10 do mês seguinte o que for solicitado após o corte; e (h) enquanto a condição de pagamento não for cumprida o crédito permanece do beneficiário, observadas as regras de retenção e caducidade por inatividade dos Termos de Uso.'
        + '\n\nCONSENTIMENTO ESPECÍFICO E DESTACADO — TRANSFERÊNCIA INTERNACIONAL DE DADOS (LGPD, Art. 33). Declaro estar informado, de forma prévia e destacada, de que a plataforma mantém a base de dados e os arquivos hospedados no BRASIL (região de São Paulo) e, para proteger meus documentos contra perda definitiva em caso de incidente, guarda uma CÓPIA DE SEGURANÇA em servidores localizados FORA DO PAÍS (Cloudflare R2, América do Norte), além de utilizar prestadores de inteligência artificial, e-mail, vídeo e hospedagem que processam dados no exterior. Consinto com essa transferência, que se apoia também nas garantias do Art. 33, II (acordos de tratamento de dados alinhados às cláusulas-padrão contratuais da Resolução CD/ANPD nº 19/2024) e na execução deste contrato (Art. 33, IX). Estou ciente de que: (a) a cópia serve EXCLUSIVAMENTE para restauração em caso de desastre, com acesso restrito e tráfego criptografado; (b) o dado excluído ou anonimizado no sistema principal sai da cópia na sincronização diária seguinte, e os retratos periódicos do banco são descartados em até 90 dias; (c) a lei brasileira continua aplicável mesmo aos dados armazenados no exterior (Art. 11 da Lei nº 12.965/2014 — Marco Civil da Internet — e Art. 3º da LGPD), permanecendo todos os meus direitos exercíveis no Brasil pelos canais do Encarregado (DPO); e (d) posso revogar este consentimento a qualquer momento, ciente de que a revogação pode inviabilizar os serviços que dele dependem.',
    };
  }
  const base = {
    explorador: { modelo: 'recorrente', inclui: 'busca de imóveis em leilão e relatórios conforme o plano contratado' },
    top2: { modelo: 'recorrente', inclui: 'busca de imóveis e de veículos em leilão, com a identificação do leiloeiro e o acesso ao lote; relatórios mercadológico, documental, laudo de viabilidade e de veículos por inteligência artificial, conforme as cotas do plano; e publicações digitais (revista mensal e e-books da plataforma), inclusas no valor' },
    veiculos: { modelo: 'recorrente', inclui: 'busca de veículos em leilão com a identificação do leiloeiro, acesso ao lote, documentos e local do pátio, e relatórios de análise de veículos por inteligência artificial conforme a cota do plano (sem assessoria de arrematação)' },
    combo: { modelo: 'recorrente', inclui: 'todos os recursos do Investidor Pro (imóveis) e do Leilão de Veículos, conforme as cotas de cada plano (assessoria de arrematação não incluída)' },
    clube: { modelo: 'recorrente', honorarios: true, inclui: 'acesso a TODOS os cursos e ebooks da plataforma; encontro SEMANAL ao vivo (online) com o mentor para dúvidas e ensinamentos sobre o mercado de leilões; acesso aos eventos do mentor com até 10 (dez) convidados; e assessoria de arrematação inclusa para 1 (um) imóvel por mês' },
    assessorado: { modelo: 'parcelado', honorarios: true, inclui: 'assessoria de arrematação com equipe da plataforma e advogado parceiro, conforme escopo do contrato de prestação de serviços; e, enquanto a assessoria estiver ativa, todos os recursos do Investidor Pro (imóveis e veículos, conforme as cotas do plano), os e-books da plataforma, o Guia das primeiras 48 horas após a arrematação e a edição mensal da Revista BidPro, inclusos no valor e sem cobrança de mensalidade' },
    consultor: { modelo: 'recorrente' },
    advogado: { modelo: 'recorrente' },
    analista: { modelo: 'recorrente' },
    produto: { modelo: 'unico', inclui: 'conteúdo digital (curso/ebook) com acesso imediato após a confirmação do pagamento' },
    geral: { modelo: 'unico' },
  }[fam];
  const mod = modelo || base.modelo;
  const nomeProd = nome || tituloProduto(key);
  const valor = valorLabel || 'o valor apresentado no momento da contratação';
  const oQueInclui = inclui ?? base.inclui ?? '';
  const cobranca = mod === 'recorrente' ? 'assinatura recorrente'
    : mod === 'parcelado' ? 'pagamento parcelado em até 12×'
    : 'pagamento único';

  const c = [];
  // 1. Objeto e partes
  c.push(`1. OBJETO E PARTES. Declaro, de forma livre, informada e consciente, que estou contratando ${nomeProd}, pelo valor de ${valor} (${cobranca}), junto ao BidPro Brasil, plataforma operada por Nogueira Empreendimentos LTDA (CNPJ 02.311.492/0001-61)${oQueInclui ? `, compreendendo: ${oQueInclui}` : ''}. A ativação ocorre após a confirmação do pagamento.`);
  // 2. Natureza do serviço (o resguardo central do negócio)
  if (fam === 'produto') {
    c.push('2. NATUREZA DO PRODUTO. Trata-se de conteúdo digital de caráter EDUCACIONAL e informativo. As informações, estratégias e exemplos apresentados não constituem promessa ou garantia de resultado financeiro, aprovação em leilões ou êxito em arrematações, que dependem de fatores alheios à plataforma e da conduta do próprio usuário.');
  } else if (fam === 'assessorado') {
    c.push('2. NATUREZA DO SERVIÇO. A assessoria constitui OBRIGAÇÃO DE MEIO, não de resultado: a equipe e o advogado parceiro empregam diligência técnica na análise e no acompanhamento, mas NÃO garantem êxito na arrematação, aprovação de proposta, desocupação do imóvel, prazo de registro ou resultado econômico, que dependem do leiloeiro, do juízo, de credores, de terceiros e das condições do certame.');
  } else if (fam === 'clube') {
    c.push('2. NATUREZA DO SERVIÇO. O Leilão Club combina MENTORIA (cursos, ebooks, encontros semanais e eventos, de caráter educacional e sem promessa de resultado) e ASSESSORIA DE ARREMATAÇÃO, à qual se aplicam TODAS as regras da Assessoria de Arrematação, inclusive a natureza de OBRIGAÇÃO DE MEIO: a equipe e o advogado parceiro empregam diligência técnica na análise e no acompanhamento, mas NÃO garantem êxito na arrematação, aprovação de proposta, desocupação do imóvel, prazo de registro ou resultado econômico, que dependem do leiloeiro, do juízo, de credores, de terceiros e das condições do certame.');
  } else {
    c.push('2. NATUREZA DO SERVIÇO. A plataforma é ferramenta de INFORMAÇÃO E APOIO À DECISÃO sobre imóveis em leilão. Os relatórios, análises, estimativas de valor, índices e pareceres têm caráter informativo e NÃO constituem garantia de resultado, recomendação de investimento, promessa de rentabilidade nem parecer jurídico definitivo. A decisão de participar de leilão e de ofertar lances é exclusiva do usuário.');
  }
  // 3. IA e fontes de dados
  c.push('3. INTELIGÊNCIA ARTIFICIAL E FONTES. Parte das análises é gerada com apoio de inteligência artificial sobre dados públicos de leilões e documentos fornecidos pelo usuário, podendo conter imprecisões, desatualizações ou omissões. Os dados de leilões provêm de fontes públicas de terceiros (leiloeiros, bancos, tribunais), cuja disponibilidade, integridade e atualização não estão sob controle da plataforma. O usuário deve conferir edital, matrícula e condições do certame nas fontes oficiais antes de qualquer decisão.');
  // 4. Independência
  c.push('4. INDEPENDÊNCIA. O BidPro Brasil NÃO é leiloeiro, banco, corretor ou parte nos leilões divulgados, não conduz os certames, não intermedeia lances e não possui vínculo com os organizadores. A divulgação de um imóvel não implica recomendação de compra nem atestado de regularidade do certame.');
  // 5. Riscos do leilão
  c.push('5. RISCOS DO LEILÃO. O usuário declara ciência de que a arrematação de imóveis em leilão envolve riscos inerentes — entre eles ocupação do imóvel, débitos e ônus, ações judiciais, suspensão ou anulação do certame, atraso de registro e custos adicionais (ITBI, cartório, desocupação, reforma) — e que tais riscos correm por conta do arrematante, cabendo-lhe avaliá-los, com apoio profissional próprio quando entender necessário.');
  // 6. Pagamento / cancelamento / arrependimento
  // BÔNUS COM CARTÃO SALVO (12/09) — produto que concede plano temporário e pode converter
  // em assinatura real quando o bônus vencer (requer_cartao_bonus). O termo PRECISA descrever
  // as DUAS coisas propostas na mesma compra (o pagamento único do produto E a renovação
  // condicional), independente de qual escolha a pessoa vai fazer no checkbox do pagamento —
  // achado do dono (12/09): o termo genérico de "pagamento único" não mencionava a assinatura
  // nem dizia que dava para recusar só ela.
  if (bonus) {
    const { meses = 1, planoNome = 'Investidor Pro', precoAssinatura } = bonus;
    const mesLabel = `${meses} ${meses > 1 ? 'meses' : 'mês'}`;
    const precoLabel = precoAssinatura ? ` (${precoAssinatura}/mês)` : '';
    c.push(`6. PAGAMENTO E BÔNUS. Pagamento único de ${valor}, com acesso ao conteúdo liberado após a confirmação. Esta compra inclui ${mesLabel} de cortesia da assinatura ${planoNome}. Por padrão, ao continuar autorizo que o cartão informado seja salvo e, ao final do período de cortesia, a assinatura ${planoNome}${precoLabel} seja cobrada automaticamente nele. Posso RECUSAR essa renovação automática desmarcando a opção correspondente antes de pagar, e nesse caso, ao final da cortesia, minha conta apenas retorna ao plano Explorador, sem qualquer cobrança adicional. Optando pela renovação automática, posso cancelá-la a qualquer momento, sem multa, pela própria plataforma. Nos termos do art. 49 do CDC, posso desistir desta compra em até 7 dias corridos, com estorno integral.`);
  } else if (mod === 'recorrente') {
    c.push('6. PAGAMENTO E CANCELAMENTO. Autorizo a cobrança recorrente no meio de pagamento escolhido. Posso cancelar a assinatura a qualquer momento pela própria plataforma, sem multa, cessando as cobranças seguintes e mantendo o acesso até o fim do período já pago. Nos termos do art. 49 do CDC, posso desistir da contratação em até 7 dias corridos da primeira contratação, com estorno integral.');
  } else if (mod === 'parcelado') {
    c.push('6. PAGAMENTO. O valor é pago à vista ou parcelado em até 12×, conforme escolhido no checkout. Nos termos do art. 49 do CDC, posso desistir em até 7 dias corridos da contratação, com estorno integral, ressalvada a remuneração proporcional de serviços já efetivamente prestados a meu pedido nesse período.');
  } else {
    c.push('6. PAGAMENTO. Pagamento único, com acesso liberado após a confirmação. Nos termos do art. 49 do CDC, posso desistir em até 7 dias corridos da contratação, com estorno integral.'
      + (garantiaDias > 7 ? ` Além do prazo legal, esta compra tem GARANTIA INCONDICIONAL de ${garantiaDias} dias corridos, contados da confirmação do pagamento, com reembolso integral; o reembolso encerra o acesso ao conteúdo, ao plano e aos bônus concedidos.` : ''));
  }
  if (fam === 'produto') {
    c.push('7. ACESSO IMEDIATO A CONTEÚDO DIGITAL. Solicito o acesso imediato ao conteúdo, antes do fim do prazo de arrependimento. Estou ciente de que, exercido o arrependimento no prazo legal, o estorno será integral; contudo, o consumo substancial do conteúdo no período poderá ser considerado na apuração de uso de má-fé do direito.');
  }
  if (base.honorarios) {
    c.push('7. HONORÁRIOS DE ÊXITO. Estou ciente de que, em caso de arrematação bem-sucedida com apoio da assessoria, incidem honorários de êxito sobre o valor da arrematação pelo percentual da faixa em que ele se enquadrar — ' + textoFaixas() + ' —, observado o HONORÁRIO MÍNIMO de R$ 7.000,00 (sete mil reais) sempre que o valor apurado pelo percentual resultar inferior a esse montante, conforme contrato de prestação de serviços. Estou ciente e concordo que TODOS os pagamentos devidos nesta contratação — inclusive os honorários de êxito — devem ser processados EXCLUSIVAMENTE pelos meios de pagamento disponibilizados na Plataforma; o pagamento de qualquer valor por fora da Plataforma, por qualquer meio informal, configura quebra contratual por tentativa de extravio de valores e exime o BidPro Brasil de qualquer responsabilidade sobre a continuidade das etapas subsequentes do fluxo de arrematação, sem prejuízo da exigibilidade integral dos valores devidos.');
  }
  // 8. Conta pessoal + PI
  c.push('8. CONTA PESSOAL E PROPRIEDADE INTELECTUAL. O acesso é pessoal e intransferível; o compartilhamento de credenciais ou a revenda de conteúdo autoriza a suspensão da conta. Relatórios, análises, cursos, ebooks, marcas e software são protegidos por direitos autorais e de propriedade intelectual, sendo vedadas reprodução, distribuição ou uso comercial sem autorização escrita, ressalvados o uso do relatório pelo próprio contratante na negociação do imóvel analisado e, para quem tem o Investidor Pro ou a Assessoria ativos, o uso profissional dos relatórios no atendimento dos próprios clientes, nos limites dos itens 7.1 a 7.3 dos Termos de Uso.');
  // 9. Limitação
  c.push('9. LIMITAÇÃO DE RESPONSABILIDADE. Sem prejuízo dos direitos do consumidor previstos em lei, a responsabilidade da plataforma limita-se aos serviços que ela mesma presta, não respondendo por decisões de arrematação do usuário, por atos de leiloeiros, bancos, tribunais e terceiros, nem por indisponibilidades pontuais decorrentes de manutenção ou de falhas de serviços externos.');
  // 10. LGPD + legitimidade da cobrança
  c.push('10. DADOS PESSOAIS E LEGITIMIDADE. O tratamento de dados pessoais observa a Política de Privacidade e a LGPD (Lei nº 13.709/2018). Reconheço esta contratação e a respectiva cobrança como legítimas, realizadas por mim ou sob minha responsabilidade, e declaro ciência de que este aceite é registrado com data, hora, IP, dispositivo e código de verificação (hash), servindo como prova da manifestação de vontade (MP nº 2.200-2/2001, art. 10, §2º), inclusive em contestações de pagamento.');
  // 11. Regência
  c.push('11. DISPOSIÇÕES FINAIS. Este termo complementa os Termos de Uso e a Política de Privacidade da plataforma (bidprobrasil.com.br/#/termos e /#/privacidade), que declaro ter lido. Aplica-se a lei brasileira. Fica eleito o foro do domicílio do consumidor para relações de consumo e, nas demais, o da comarca da sede da empresa.');
  if (fam === 'assessorado') {
    c.push('12. CONTRATO ESPECÍFICO. A assessoria rege-se também pelo contrato de prestação de serviços firmado no ato da contratação, que prevalece sobre este termo em caso de divergência.');
  }
  if (fam === 'clube') {
    c.push('12. LIMITE DE ASSESSORIAS DO LEILÃO CLUB. A assinatura inclui assessoria de arrematação para 1 (um) imóvel por mês de vigência. Assessorias EXCEDENTES no mesmo mês serão contratadas à parte, pelo mesmo investimento vigente da Assessoria de Arrematação avulsa (incidindo igualmente os honorários de êxito da cláusula 7). Os encontros semanais e eventos seguem a agenda divulgada na plataforma; o acesso a eventos compreende o assinante e até 10 (dez) convidados por evento.');
    c.push('13. CONTRATO ESPECÍFICO. A assessoria inclusa rege-se também pelo contrato de prestação de serviços da Assessoria de Arrematação, que prevalece sobre este termo em caso de divergência.');
  }

  return { familia: fam, titulo: tituloProduto(key), versao: versaoTermoProduto(key), texto: c.join('\n\n') };
}

/**
 * Monta o texto do termo de ciência adaptado ao produto.
 * @param {object} p
 * @param {string} p.nome        Nome do produto (ex.: "Investidor Pro")
 * @param {string} p.valorLabel  Valor formatado (ex.: "R$ 49,90")
 * @param {'recorrente'|'unico'|'parcelado'} p.modelo  Modelo de cobrança
 * @param {string} [p.inclui]    Resumo do que está incluso
 * @param {boolean} [p.honorarios] Se incidem honorários de êxito (tabela por faixa) em caso de êxito
 */
export function montarTermo({ nome, valorLabel, modelo = 'unico', inclui = '', honorarios = false }) {
  const cobranca = modelo === 'recorrente' ? 'assinatura mensal recorrente'
    : modelo === 'parcelado' ? 'pagamento parcelado em até 12×'
    : 'pagamento único';

  const linhas = [
    `Declaro, para os devidos fins, que estou contratando de forma livre e consciente o produto ${nome}, no valor de ${valorLabel} (${cobranca}).`,
    `Estou ciente de que se trata de um serviço/produto digital de acesso à plataforma BidPro Brasil, com ativação imediata após a confirmação do pagamento${inclui ? `, incluindo: ${inclui}` : ''}.`,
  ];
  if (modelo === 'recorrente') {
    linhas.push('Autorizo a cobrança recorrente e estou ciente de que posso cancelar a qualquer momento pela plataforma, sem multa.');
  }
  if (honorarios) {
    linhas.push('Estou ciente de que, em caso de arrematação bem-sucedida, incidirão honorários de êxito sobre o valor arrematado pela tabela de faixas (' + resumoFaixas() + '), com honorário mínimo de R$ 7.000,00 quando o percentual resultar em valor inferior.');
  }
  linhas.push('Reconheço esta cobrança como legítima e de minha responsabilidade. Confirmo a leitura dos Termos de Uso e da Política de Privacidade.');
  return linhas.join(' ');
}
