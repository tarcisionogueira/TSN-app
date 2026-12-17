-- 16/12 — Auditoria das juntas: triagem grátis (pg_net, tarefa `juntas_1612_tri`/`_cat`/`_leiloar*` em bastidor.req)
-- dos domínios que a lista oficial da JUCISRS e as listas oficiais de DF/MG/RO/SE trouxeram e que não tinham linha em
-- leiloeiro_triagem. Só insere (on conflict do nothing): triagem anterior não é sobrescrita.
-- "não consegui ler" (SSL/timeout) fica como SEM_RESPOSTA/SSL_INVALIDO — não é "sem lote".
insert into public.leiloeiro_triagem (dominio, plataforma, status_http, parser_existente, catalogo_ok, erro, titulo, pistas, medido_em)
values
 ('casaverdeleiloes.com.br', 'LEILAOPRO', 200, 'leilaopro', 'sim', null, 'IMÓVEIS - Casa Verde Leilões', 'RS mat. 543; /leilao/lotes/imoveis "5 itens", 5 lote_id — tenant CASAVERDE em 16/12', now()),
 ('souzasilvaleiloes.com.br', 'DEGRAU', 200, 'leilaoeletronico', 'sim', null, 'Silva Leilões', 'RS mat. 485; mesmo site do tenant SILVALEILOES (silvaleiloes.com.br) — já coberto', now()),
 ('dfleiloes.com.br', 'LEILOAR', 200, null, 'nao', null, 'DF LEILÕES', 'DF; /externo/ com 2 leilões e 2 imóveis (lotes 822, 828), mas a página do lote não tem os marcadores dos 2 templates do leiloar-parse — conferir parser antes de ligar', now()),
 ('marcotulioleiloes.com.br', 'SUPORTE', 200, null, null, null, 'Marco Tulio Leilões', 'SE; static.suporteleiloes; hoje só aparece via EDITAL_DJEN', now()),
 ('pelesleiloes.com.br', 'SUPORTE', 200, null, null, null, null, 'MG; home sem título, 0 menção a imóvel', now()),
 ('melhorleiloes.com.br', 'SUPORTE', 200, null, null, null, null, 'DF; leiloeiro destituído na lista oficial', now()),
 ('eixoleiloes.com.br', 'EXTERNO', 200, null, null, null, 'Eixo Leilões', 'DF; 3 menções a imóvel', now()),
 ('marthahelenaleiloeira.com.br', 'EXTERNO', 200, null, null, null, 'Martha Helena Leiloeira', 'DF; 1 menção a imóvel', now()),
 ('shiokawaleiloes.com.br', 'ARES', 200, null, null, null, null, 'RO', now()),
 ('alvaroleiloes.com.br', 'LJUD_WHITELABEL', 200, null, null, null, null, 'DF; conferir se os lotes já chegam pela LJUD', now()),
 ('raildacosta.com.br', 'LEILOESBR', 200, null, null, null, null, 'DF; leiloeira suspensa', now()),
 ('hastalegal.com.br', 'BOMVALOR', 200, null, null, null, null, 'MG', now()),
 ('marianapintoleiloes.com.br', 'BOMVALOR', 200, null, null, null, null, 'DF', now()),
 ('tokleiloes.com.br', 'DESCONHECIDA', 200, null, null, null, 'Tok Leilões', '24 menções a imóvel — parser novo', now()),
 ('braggio.com.br', 'DESCONHECIDA', 200, null, null, null, 'Parque dos Leilões', 'DF; mesmo grupo de parquedosleiloes.com.br (há scripts/lib/motor/fontes/parquedosleiloes.mjs) — conferir cobertura', now()),
 ('leiloeiropublico.com.br', 'DESCONHECIDA', 200, null, null, null, 'Leiloeiro Público', 'RS mat. 477 / SC; 11 menções a imóvel — parser novo', now()),
 ('lucianoborba.com.br', 'CLOUDFLARE', 403, null, null, 'desafio Cloudflare', null, 'só com Bright Data (custo)', now()),
 ('cmartillo.com.br', 'DNS_MORTO', null, null, null, 'DNS não resolve', null, 'RS', now()),
 ('ubiallileiloes.com.br', 'SEM_RESPOSTA', null, null, null, 'SSL/timeout — não consegui ler', null, 'RS', now()),
 ('viamaquinas.com.br', 'SEM_RESPOSTA', null, null, null, 'SSL/timeout — não consegui ler', null, 'RS', now())
on conflict (dominio) do nothing;
