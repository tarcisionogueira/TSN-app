-- 30/12 (dono): a oferta especial é na palestra (não no grupo) e o e-mail é opcional para a vaga.
insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select v.tema, v.regra, v.porque, 'dono', 'ativa', 1, now() from (values
 ('evento','Vaga na palestra: já fica guardada por este WhatsApp. O e-mail é opcional (aviso por e-mail e conta gratuita): nunca diga que serve para concluir ou confirmar a inscrição. O grupo é para os avisos e o link da sala; a oferta especial é feita na palestra, não no grupo, e não diga de qual produto é.','Dono, 30/12: o convite dizia que a condição saía no grupo e pedia e-mail para concluir a inscrição.')) v(tema, regra, porque)
where not exists (select 1 from public.ia_diretrizes d where d.regra = v.regra);
