# Arena — WhatsApp, modelos, links e IA receptiva (10/12/2026)

30 especialistas, réplica, 3 juízes.

## Resposta da arena

O WhatsApp não é o gargalo: são 719 contas, 9 pagantes e 1 conversa no número oficial. O que falta é transformar cada ação da pessoa numa conversa e ter alguém respondendo quando ela responde. A ordem que a arena e os 3 juízes aprovaram é esta. Primeiro, freios que protegem o número novo e escalada com aviso no celular. Depois, um modelo `abre_` de utilidade (cerca de R$ 0,04) disparado pela ação da pessoa, que abre 24 h de conversa grátis. Em seguida, a IA ligada por coorte, começando pelo anúncio click-to-WhatsApp, respondendo com o dado do acervo antes de vender. Por fim, o perfil gravado como fatos com origem, que só acumulam e nunca são sobrescritos. A "maior base de investidores do país" se constrói com fatos declarados e desfechos (deu lance, arrematou, por quanto). Volume de mensagens não forma essa base.

## O que fazer, em ordem

1. **Freios do número oficial, antes de qualquer envio (1 dia, só código e `create`).** O `whatsapp-webhook.js` passa a ler `ch.field`: `template_category_update`, `phone_number_quality_update`, status e qualidade de modelo, `pricing` e `errors[0].code`. Também sai o `allow_category_change:true` de `_wa-modelos.js:217`, e `WA_DISPAROS_ATIVO` (Evolution/QR) fica desligado. Entra no ritual 1b uma linha com a qualidade do número e as falhas por código.
   *Por quê:* hoje a reclassificação de utilidade para marketing (que já aconteceu com `conta_criada`) multiplica o custo por 9, e a queda de qualidade chega e é descartada. O silêncio aparece como verde. Se o número for rebaixado, o ativo e a IA caem juntos. *Apoio:* 11 especialistas (#9, #11, #19, #17, #10, #1, #21, #23, #29, #8, #30). Foi o 1º lugar para 2 dos 3 juízes (nota 9,5) e o 3º para o outro (8,6).

2. **Escalada com responsável, push e prazo, no lugar da pausa cega de 12 h com e-mail ao dono (2 a 3 dias).** Prospect vai para o Romualdo; pagante e Assessoria vão para você. O caso chega com um resumo de 3 linhas e push pelo `_webpush`, que já existe e hoje nenhum arquivo de WhatsApp chama. O cliente recebe um prazo real conforme o horário. Se ninguém responder em 30 min, a IA volta com o botão [Prefiro continuar aqui]. A primeira mensagem humana já assume o chamado (com `.select()`) e se identifica: "Aqui é o Romualdo, assumi sua conversa". Entra também um alarme de mensagem pendente no `cliente_travou()`.
   *Por quê:* lead quente que escala às 21 h perde a janela de 24 h, e reabrir custa marketing. No histórico de chamados, 33 de 34 mensagens eram da IA e não houve nenhuma resposta humana. *Apoio:* 10 especialistas (#28, #20, #5, #4, #19, #18, #13, #27, #21, #24). Ficou em 2º para 2 juízes (9,0) e 4º para o terceiro (8,8).

3. **Prompt da IA seguro antes do `WA_BOT_ATIVO` (esforço baixo, edição de `chat-suporte.js`).**
   - A IA se apresenta uma vez como IA, oferece um humano e nunca pede Pix.
   - Corrigir a objeção da linha 82: no lugar de "há leilões com financiamento e FGTS", usar "alguns editais aceitam; o relatório deste imóvel mostra".
   - Sobre um lote concreto, só fala com dado gravado, com fonte e data da coleta, usando "não encontrado nos documentos lidos" e nunca "sem dívida" ou "desocupado".
   - Linguagem leiga: termo explicado em 3 a 6 palavras, lei só se a pessoa pedir.
   - Regra de oferta por momento e perfil, com 1 oferta e no máximo 1 alternativa. Antes da palestra, nada. Depois da palestra, o curso de R$ 397, ancorado em "inclui 90 dias de Pro (R$ 269,70)". Pediu imóvel ou relatório: Pro. Medo ou pouco capital: e-book. Ocupado ou judicial com prazo curto: Assessoria, passada ao humano.
   - Ligar o `opcoes` aos botões de resposta.

   *Por quê:* uma frase errada sobre FGTS ou ocupação leva a um lance errado, e o print vira prova contra o BidPro. Além disso, o prompt atual deixa o curso por último. *Apoio:* 12 especialistas (#25, #5, #12, #14, #26, #15, #24, #10, #11, #13, #23, #21). Notas dos juízes: 9,0, 8,1 e 7,5.

4. **Livro de fatos do investidor, criado antes da primeira conversa real (1 a 2 dias).** É uma tabela que só acrescenta linhas, com campo, valor, origem, evidência (`mensagem_id`), `nao_informado` explícito e consentimento. A chave é telefone normalizado + `user_id`. Uma view resolve o valor vigente com a precedência operador > declarado > inferido pela IA. A pesquisa da Homio é importada pelo telefone, e os botões gravam experiência, medo principal e região sem digitação.
   *Por quê:* o `perfil_lead` atual é texto reescrito a cada resposta, então uma resposta vaga apaga o capital informado antes e mistura o que o cliente disse com o que a IA deduziu (forma nº 10). Sem isso, a base nasce plausível e errada. *Apoio:* 14 especialistas, a proposta mais apoiada (#6, #7, #19, #30, #10, #18, #5, #27, #14, #13, #26, #16, #22, #17). Notas dos juízes: 8,5, 8,2 e 7,8.

5. **Uma situação, um modelo: 4 a 6 modelos ativos, o resto arquivado.** Ficam ativos `abre_confirma_presenca`, `abre_completa_inscricao`, `abre_conta_alertas`, `abre_imovel`, `evt_1h` e `evt_gravacao`. Cada um diz quem fala e de onde veio o contato, não leva preço e tem botões que respondem a pergunta (por exemplo, SP / RJ-MG / Outro). A 2ª mensagem de cada botão já fica escrita. Os 5 pares `lanc_`/`evt_` duplicados e o `conta_criada` vão para o arquivo. O operador escolhe a situação (Inscrito, Cadastrou, Pediu imóvel, Sumiu) e o sistema escolhe o modelo e preenche os campos. Com a janela aberta, os modelos somem da tela; com ela fechada, o texto livre é desligado. O ranking "mais usados" fica desligado até haver cerca de 30 envios por item.
   *Por quê:* hoje os botões "Responder aqui/Configuro depois" não respondem nada, e "Notamos que o acesso não foi registrado" soa a vigilância. Os `lanc_` só com botão de URL não abrem janela, e pares quase idênticos em categorias diferentes convidam a Meta a reclassificar. A reescrita precisa sair antes da aprovação, para não perder o ciclo. *Apoio:* 12 especialistas (#2, #3, #23, #4, #20, #17, #13, #16, #1, #9, #21, #29). Um juiz deu a nota mais alta da arena (9,2); os outros, 8,0 e 7,8.

6. **Abertura por coorte e medição honesta.**
   - A IA é liberada primeiro só para quem chega pelo click-to-WhatsApp (72 h grátis, sem depender de modelo aprovado) e para os inscritos da próxima palestra.
   - Antes disso: 20 conversas simuladas por porta de entrada, leitura de 5 a 10 conversas de leigos reais e um teto diário de chamadas à IA que falha fechado.
   - Pausa automática se a qualidade ficar amarela ou se o opt-out ou bloqueio passar de 2%.
   - Gravar o último toque no pedido (`wa_toques`, lido pelo webhook do MP/Asaas).
   - Pagar 1 link real no navegador interno do WhatsApp, no Android e no iPhone.
   - Levantar o que os 9 pagantes compraram.

   *Por quê:* a UTM só é gravada no cadastro, todos os 719 já têm conta, e o painel mostraria "venda = 0" com cara de resposta. Um checkout que perde a sessão dentro do WhatsApp faz qualquer teste "provar" que nada converte. *Apoio:* 10 especialistas (#21, #18, #19, #6, #2, #16, #20, #5, #9, #28). Notas dos juízes: 8,5 e 7,3.

7. **2ª onda: "Mande o imóvel".** Uma ferramenta `buscar_imovel` recebe só link ou código do acervo e devolve data, praça, desconto contra o Índice e se o edital e a matrícula foram lidos, com a data da coleta, a confiança e a frase "não é parecer". Depois oferece o relatório grátis pelo `relatorio_pedidos` e então o Pro. Junto entra a transcrição de áudio, porque hoje o áudio chega à IA como o texto literal `[áudio]` (`whatsapp-webhook.js:91-93`).
   *Por quê:* é o diferencial que portal e curso não copiam, e ataca o medo nº 1 (o risco) com prova. *Apoio:* 12 especialistas (#22, #29, #27, #14, #15, #6, #12, #18, #24, #25, #2, #5). Notas dos juízes: 8,4 e 6,5. Fica depois porque antes é preciso medir em seco quantos de 50 links reais casam com o acervo.

## O que evitar

- **Disparo de marketing em massa, inclusive a "reativação" de cadastros antigos**, no número recém-ligado e sem opt-in específico gravado. O aceite genérico de LGPD do cadastro não serve nem para a Meta nem como base legal. O risco é a nota de qualidade e o bloqueio. A fatura é o de menos. Até o #16, que propôs a reativação, retirou a ideia.
- **Ligar a IA para todos de uma vez**, com a pausa de 12 h, sem push e com o perfil em texto sobrescrito. O lead quente fica sozinho, e os primeiros perfis reais são apagados.
- **IA prometendo segurança ou lucro**: "dá para usar FGTS", "está desocupado", "sem risco", "oferta acaba hoje" sem prazo real. Também não pode fechar Assessoria.
- **Pausar os 8 `abre_`.** Até o #21, que propôs isso, recuou. São o primeiro toque mais barato e legítimo, desde que a ação da pessoa esteja comprovada no banco e o texto não tenha tom de venda.
- **Link do `homio.com.br`, número pessoal do Romualdo em paralelo, ou Homio e Evolution no mesmo contato.** No nicho do golpe do falso leilão, isso parece golpe.
- **Ler métricas que medem outra coisa.** Os 97 chamados não são dúvidas de cliente: 85 são a saudação proativa e só 3 têm mensagem do cliente. "Venda da IA x do operador" por UTM de cadastro também não mede venda. Com 9 pagantes, venda não decide nada em semanas. Meça resposta, fatos declarados, comparecimento e tempo até a 1ª resposta humana.

## Onde a arena se dividiu (pede decisão sua)

1. **Leitura do lote na 1ª versão ou na 2ª onda?** Um lado (#22, #27, #29): sem ela, o arrematante, que é quem paga, cola o link, recebe um pitch genérico e não volta. O outro lado (#2, #19, #21): primeiro o `abre_` e a escalada, e o teste em seco com 50 URLs antes de construir. *Meio-termo:* até existir a leitura, quem declarar "já arrematei" escala direto para você.
2. **`abre_conta_criada` para cadastros de até 30 dias.** De um lado (#16, #13, #26, #18), criar a conta é ação recente suficiente para utilidade. Do outro (#9, #21, #10), é exatamente o modelo que a Meta já rebaixou, e soaria como marketing disfarçado.
3. **Porteiro único `pode_contatar()` já, ou depois?** De um lado (#17, #7, #9, #10): as 8 réguas de e-mail já disparam hoje sem se enxergar, e o cliente conta o total de contatos. Do outro (#23): para 2 pessoas, basta por ora uma regra na tela (ação comprovada, opt-out, no máximo 2 a 3 por semana).
4. **Degrau do meio: análise do lote com revisão humana, R$ 297 a 497, abatida da Assessoria.** Os #25 e #15 querem criá-lo. Os #5, #18, #24 e #14 mandam esperar. *Meio-termo:* o Romualdo oferece à mão por 4 semanas, e só vira produto se 3 ou mais pessoas pagarem, com escopo escrito de "leitura documental, não parecer".
5. **Grupo de controle.** O #21 propôs 50% sem WhatsApp medindo compra em 14 dias. Os #8, #11 e #17 preferem 20% medindo resposta e comparecimento, porque compra com 9 pagantes é ruído.
6. **Alerta de lote pedido pela própria pessoa.** O #27 quer categoria própria, com no máximo 1 resumo por dia fora do teto semanal. O #17 quer tudo dentro do mesmo teto.
7. **Base legal do perfil.** O #10 propõe legítimo interesse com LIA e transparência, deixando o consentimento só para marketing e para treinar a IA com o desfecho. O #30 quer consentimento para gravar qualquer fato.
8. **Checkout dentro do WhatsApp.** O #20 propõe rota sem login que recupera a conta pelo telefone. O #10 veta por risco de tomada de conta e propõe link mágico de uso único. O #19 prefere só testar primeiro e mexer apenas se falhar.

## Próximo passo

Hoje, sem gastar nada e antes de qualquer envio: implementar o freio do item 1 e o push do item 2. No `whatsapp-webhook.js`, tratar `ch.field` e gravar qualidade, reclassificação, `pricing` e código de erro. No `_wa-modelos.js`, tirar o `allow_category_change`. Chamar o `_webpush` no `[[ESCALAR]]` e quando a temperatura vira quente. Confirmar `WA_DISPAROS_ATIVO` desligado. Em paralelo, rodar duas consultas no banco, que também não custam nada: quantos dos 513 cadastros têm telefone válido e de que origem, e o que os 9 pagantes compraram e por qual caminho. Isso define o tamanho real do ativo antes de reescrever os 6 modelos.