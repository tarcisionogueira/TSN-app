-- 25/12/2026: exame dos seis sites da lista oficial que ainda não eram coletados.
-- Nogari e Gelson (SP) apontavam para um endereço que não é o do catálogo; os outros quatro ganham o resultado na triagem.
update public.leiloeiro_junta set site = 'https://nogarileiloes.com.br', dominio = 'nogarileiloes.com.br' where dominio = 'nogari.com.br';
update public.leiloeiro_junta set site = 'https://shopleiloes.leilao.br', dominio = 'shopleiloes.leilao.br' where dominio = 'gelsonleiloes.com.br';

insert into public.leiloeiro_triagem (dominio, leiloeiros, url_final, plataforma, parser_existente, erro, catalogo_ok, medido_em) values
  ('leiloeiropublico.com.br', array['RODOLFO DA ROSA SCHÖNTAG'], 'https://www.leiloeiropublico.com.br/', 'PROPRIA', 'sites-proprios-parse.mjs (publico): LEILOEIROPUBLICO, integrado 25/12', null, 'exame_2512: 112 imoveis e 5 veiculos', now()),
  ('brenolopesleiloes.com.br', array['BRENO LOPES'], 'https://www.brenolopesleiloes.com.br/', 'SUPERBID', 'sbidloja-parse.mjs: SBL_BRENOLOPES (loja 16300), integrado 25/12', null, 'exame_2512: loja sem oferta', now()),
  ('hleiloes.com', array['RODRIGO SCHMITZ'], null, 'DNS_MORTO', null, 'DNS não resolve em 25/12', 'dns_morto_2512', now()),
  ('silvialeiloes.com.br', array['SILVIA DE CASTRO MARQUES'], null, 'DNS_MORTO', null, 'DNS não resolve em 25/12', 'dns_morto_2512', now())
on conflict (dominio) do update set url_final = excluded.url_final, plataforma = excluded.plataforma, parser_existente = excluded.parser_existente,
  erro = excluded.erro, catalogo_ok = excluded.catalogo_ok, medido_em = excluded.medido_em;

-- Breno Lopes: a coleta existe, a loja é que está vazia (o cruzamento diário parte desta marca).
update public.leiloeiro_junta set coletado_status = 'codigo_sem_lote', coletado_via = 'codigo' where dominio = 'brenolopesleiloes.com.br';
