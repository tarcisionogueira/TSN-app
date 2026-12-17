-- 17/12: o "grupo de 9 sites Angular" da auditoria das juntas é a plataforma ASTAVERO, que JÁ tem leitor
-- (scripts/lib/astavero-json.mjs, POST /app/lotes) com 8 deles como tenant desde 26/10. A triagem de 28/10 os marcou
-- "NAO_E_LEILAO?" (home SPA vazia para o pg_net) e o recruzamento os deixava "nao_coletado".
-- Medido 17/12 por POST /app/lotes (todas as categorias): 0 imóvel aberto nos 8 (fox: 1 veículo; gestor: 2 materiais).
-- fabrikadeleiloes.com.br: sem DNS (com e sem www) — não lido.
insert into public.leiloeiro_triagem (dominio, plataforma, status_http, parser_existente, catalogo_ok, erro, titulo, pistas, medido_em)
select d, 'ASTAVERO', 200, 'astavero', 'sim', null, null,
       'tenant do leitor astavero (POST /app/lotes); 17/12: 0 imóvel aberto', now()
from unnest(array['taileiloes.com.br','alinemaros.com.br','amarquesleiloes.com.br','omega1leiloes.com.br','hitoleiloes.com.br',
                  'foxleiloes.com.br','gestordeleiloes.com.br','vvleiloes.com.br']) d
on conflict (dominio) do update set plataforma = excluded.plataforma, status_http = excluded.status_http,
  parser_existente = excluded.parser_existente, catalogo_ok = excluded.catalogo_ok, erro = excluded.erro,
  pistas = excluded.pistas, medido_em = excluded.medido_em;

insert into public.leiloeiro_triagem (dominio, plataforma, status_http, parser_existente, catalogo_ok, erro, titulo, pistas, medido_em)
values ('fabrikadeleiloes.com.br', 'ASTAVERO?', null, null, 'nao', 'sem DNS (com e sem www) em 17/12', null,
        'mesma família Astavero pelo cadastro; não lido', now())
on conflict (dominio) do update set plataforma = excluded.plataforma, status_http = excluded.status_http,
  catalogo_ok = excluded.catalogo_ok, erro = excluded.erro, pistas = excluded.pistas, medido_em = excluded.medido_em;

select public.leiloeiro_junta_recruzar(true, array(
  select distinct dominio from public.leiloeiro_junta where coletado_via like '%codigo%' and dominio is not null
  union select unnest(array['taileiloes.com.br','alinemaros.com.br','amarquesleiloes.com.br','omega1leiloes.com.br',
                            'hitoleiloes.com.br','foxleiloes.com.br','gestordeleiloes.com.br','vvleiloes.com.br'])
));
