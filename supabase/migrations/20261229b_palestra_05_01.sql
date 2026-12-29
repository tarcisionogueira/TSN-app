-- 29/12 (dono): não haverá aula em 29/12; a próxima é terça, 05/01/2027, às 20h (Brasília).
-- Sem `link` de propósito: a página ainda mostra 29/12. Grupo = o que a página publica hoje. Idempotente.
update public.app_config
   set value = (value::jsonb || jsonb_build_array(jsonb_build_object(
     'titulo', 'Palestra online e gratuita: Como ficar pronto para arrematar em 7 dias',
     'data', '2027-01-05T23:00:00.000Z',
     'campanha', 'lanc-20270105',
     'ativo', true,
     'grupo', 'https://chat.whatsapp.com/KaGLLX92HUp1SF52B4mOsT',
     'grupo_ate', '2027-01-06T02:00:00.000Z',
     'oferta', $l$QUEM VEIO PELA ASSESSORIA ou quer que a equipe arremate por ela: não convide; siga o lançamento "Assessoria". DEMAIS: 1) CONVIDE: aula gratuita e online com o Tarcísio, terça, 05/01, às 20h (Brasília). É a única data: não ofereça outra noite. Diga dia e hora, mande o link do grupo (lá saem os avisos e o link da sala) e feche com uma pergunta curta. A vaga fica guardada pelo WhatsApp; e-mail é opcional. JÁ PARTICIPOU em dezembro: não convide de novo. VIU 29/12 NA PÁGINA: diga que a aula será em 05/01. 2) NÃO TEM INTERESSE NA AULA: não insista nem se despeça. Uma pergunta por mensagem: já tentou arrematar? quanto tem de reserva para investir? quer aprender a fazer ou que a equipe faça por ela? Depois indique UM caminho: quer a equipe e tem R$ 100 mil ou mais = lançamento "Assessoria"; quer aprender no próprio ritmo = curso; quer analisar sozinha = Investidor Pro. Diga o benefício ligado ao caso dela e pergunte se faz sentido; link do CATÁLOGO só depois do sim ou se ela pedir. Preço só o do CATÁLOGO. Não prometa bônus, prazo nem vaga limitada. TAMANHO: até 2 frases no começo, depois acompanhe o jeito dela$l$)))::text
 where key = 'wa_lancamentos' and not (value::jsonb @> '[{"campanha":"lanc-20270105"}]');
