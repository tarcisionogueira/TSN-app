-- Instagram: a única oferta cadastrada venceu em 03/09, e a IA passou a escrever "não tem turma aberta" (falso) a quem pedia o link.
-- A oferta vigente passa a ser o que o dono já responde nos comentários: falar com o Fred no WhatsApp. Sem data de fim.
insert into public.ig_oferta_vigente (titulo, link, intencao, inicio, fim, ativo)
select 'Falar com o Fred no WhatsApp',
       'https://wa.me/551151044959?text=Oi%20Fred!%20Comentei%20no%20Instagram%20e%20quero%20ajuda%20com%20leil%C3%A3o',
       'tocar no link e mandar a mensagem para o Fred, assistente virtual do BidPro, que entende o que ela procura e indica o caminho. Não cite preço nem diga que turma está fechada',
       now(), null, true
 where not exists (select 1 from public.ig_oferta_vigente where titulo = 'Falar com o Fred no WhatsApp' and ativo);

-- Rascunhos ainda no prazo e não enviados que diziam que não há turma/link: troca só o texto sugerido. Nada é enviado.
update public.ig_rascunho
   set texto_sugerido = E'Oi! Você comentou que quer saber mais, então aqui está o caminho direto. É só tocar no link e mandar a mensagem para o Fred, nosso assistente virtual:\n\nhttps://wa.me/551151044959?text=Oi%20Fred!%20Comentei%20no%20Instagram%20e%20quero%20ajuda%20com%20leil%C3%A3o\n\nVocê procura imóvel para morar ou para investir?'
 where classe = 'quer_link' and acao = 'rascunho' and enviado_em is null and descartado_em is null and vence_em > now()
   and texto_sugerido ~* '(turma|link ativo|nada aberto)';
