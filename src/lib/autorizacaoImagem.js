// AUTORIZAÇÃO DE IMAGEM E DE DIVULGAÇÃO DA OPERAÇÃO no termo de assessoria (24/12, pedido do dono: "no termo
// de contratação é ideal pedir o direito de imagem e de falar da operação").
//
// É ESCOLHA, não condição: a LGPD (arts. 7º, I, e 8º) só aceita consentimento livre, em cláusula destacada.
// O texto nasce com as duas opções em branco; quem assina marca uma na tela (ContratoLink.jsx ou, no veículo pago por
// cobrança, TermoAceiteCobranca.jsx) e o servidor (api/assinar-contrato.js, api/cobranca-avulsa-termo.js) grava a marca
// NO TEXTO antes do hash. Sem escolha recebida = NÃO AUTORIZO.
export const ESCOLHA_EM_BRANCO = '(   ) AUTORIZO     (   ) NÃO AUTORIZO';

const clausula = (operacao, restritos) => `CLÁUSULA OITAVA — DA AUTORIZAÇÃO DE IMAGEM E DE DIVULGAÇÃO DA OPERAÇÃO (ESCOLHA DA CONTRATANTE)
8.1. A CONTRATANTE escolhe, no ato da assinatura, se autoriza a CONTRATADA a usar, sem pagamento: (a) seu nome, sua imagem e sua voz, em fotos, vídeos e depoimentos que ela própria enviar ou gravar com a CONTRATADA; e (b) as informações da operação: ${operacao}, forma de pagamento, datas e etapas.
8.2. O uso autorizado é para divulgar o trabalho da CONTRATADA e da Plataforma BidPro Brasil na revista, no site, em redes sociais, palestras, cursos, materiais impressos e anúncios, sem alterar o sentido do que a CONTRATANTE disse.
8.3. Mesmo com a autorização, NÃO serão divulgados: CPF, RG, telefone, e-mail, endereço completo, ${restritos}, dados bancários, dívidas, documentos e dados de terceiros. Cônjuge, familiares e outras pessoas que apareçam em foto ou vídeo dependem de autorização própria.
8.4. A escolha é livre: recusar não muda preço, prazo nem qualidade do serviço. A autorização pode ser cancelada a qualquer momento, sem custo, pelos canais de atendimento da Plataforma. A CONTRATADA deixa de fazer novos usos e retira o conteúdo dos canais digitais que controla em até 30 (trinta) dias; exemplares impressos ou já entregues não são recolhidos.
8.5. ESCOLHA DA CONTRATANTE: ${ESCOLHA_EM_BRANCO}`;

export const CLAUSULA_IMAGEM = clausula('cidade, bairro e tipo do imóvel, áreas, fotos do imóvel, valores de avaliação e de aquisição', 'número do processo');
export const CLAUSULA_IMAGEM_VEICULO = clausula('cidade, marca, modelo, ano e quilometragem do veículo, fotos do veículo, valor de tabela FIPE e de aquisição', 'placa, chassi, RENAVAM, número do processo');

export const temEscolhaImagem = (texto) => String(texto || '').includes(ESCOLHA_EM_BRANCO);

/** Marca a escolha no texto. Só `true` explícito autoriza. Puro (testável). */
export const marcarEscolhaImagem = (texto, autoriza) => String(texto || '').replace(ESCOLHA_EM_BRANCO,
  autoriza === true ? '( X ) AUTORIZO     (   ) NÃO AUTORIZO' : '(   ) AUTORIZO     ( X ) NÃO AUTORIZO');
