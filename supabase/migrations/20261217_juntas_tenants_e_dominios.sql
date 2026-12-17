-- 17/12/2026 — Auditoria das juntas, 2ª parte (dono: "ligue esses 7 leiloeiros" + "repita a varredura em todas as juntas").
-- Cada domínio abaixo foi lido pelo banco (pg_net, grátis; bastidor.req tarefas juntas_1712_*) e passado no motor em seco
-- antes de virar tenant no código (scripts/lib/*-parse.mjs, scripts/scraper-puppeteer.mjs). Aqui só o cadastro:
--  (1) domínio real nas linhas da junta que tinham domínio morto/antigo ou nenhum (a lista oficial traz o site);
--  (2) matrículas das listas oficiais (JUCIS-DF, JUCESE, JUCER, JUCEP) que não estavam na tabela;
--  (3) triagem dos domínios testados (on conflict atualiza: a linha de 16/12 do dfleiloes dizia "parser não casa", errado);
--  (4) recruzamento com os domínios cobertos por código (os que já eram + os ligados hoje).
-- Contatos (e-mail/telefone) NÃO entram: o repositório é público.

-- (1) domínio real (só troca o valor antigo conhecido, ou preenche o vazio)
update public.leiloeiro_junta set dominio = 'eixoleiloes.com.br', site = 'https://www.eixoleiloes.com.br', site_origem = 'junta'
 where uf = 'DF' and matricula = '91' and coalesce(dominio, 'fonsecaleiloes.com.br') = 'fonsecaleiloes.com.br';
update public.leiloeiro_junta set dominio = 'marthahelenaleiloeira.com.br', site = 'https://marthahelenaleiloeira.com.br', site_origem = 'junta'
 where uf = 'DF' and matricula = '103' and coalesce(dominio, 'bsbleiloes.com.br') = 'bsbleiloes.com.br';
update public.leiloeiro_junta set dominio = 'pelesleiloes.com.br', site = 'https://pelesleiloes.com.br', site_origem = 'junta'
 where uf = 'MG' and matricula = '1330' and coalesce(dominio, 'pelesleiloeiro.com.br') = 'pelesleiloeiro.com.br';
update public.leiloeiro_junta set dominio = 'shiokawaleiloes.com.br', site = 'https://www.shiokawaleiloes.com.br', site_origem = 'junta'
 where uf = 'SP' and matricula = '820' and coalesce(dominio, 'mleiloes.com.br') = 'mleiloes.com.br';
update public.leiloeiro_junta j set dominio = v.dominio, site = 'https://www.' || v.dominio, site_origem = 'junta'
  from (values
    ('MG', '1398', 'tratoforteleiloes.com.br'),
    ('GO', '174/025', 'leiloescruvinel.com.br'),
    ('GO', '079/20', 'dearaujoleiloes.com.br'),
    ('PR', '26/447', 'guaraleiloes.com.br'),
    ('PR', '25/442', 'lorenainacioleiloes.com.br'),
    ('PB', '23/2019', 'colossoleiloes.com.br'),
    ('TO', '043', 'livialeiloes.com.br'),
    ('TO', '43', 'livialeiloes.com.br')
  ) v(uf, matricula, dominio)
 where j.uf = v.uf and j.matricula = v.matricula and j.dominio is null;

-- (2) matrículas das listas oficiais que faltavam
insert into public.leiloeiro_junta (uf, junta, matricula, nome, situacao, situacao_raw, site, site_origem, dominio, cidade, fonte_url)
values
  ('DF', 'JUCIS-DF', '13', 'FERNANDO CÉZAR TOBIAS DA SILVA', 'ATIVO', 'Regular', 'https://dfleiloes.com.br', 'junta', 'dfleiloes.com.br', 'Brasília', null),
  ('DF', 'JUCIS-DF', '59', 'ÁLVARO SÉRGIO FUZO', 'ATIVO', 'Regular', 'https://www.alvaroleiloes.com.br', 'junta', 'alvaroleiloes.com.br', 'Brasília', null),
  ('DF', 'JUCIS-DF', '117', 'DENISE ARAÚJO DOS SANTOS', 'ATIVO', 'Regular', 'https://www.dearaujoleiloes.com.br', 'junta', 'dearaujoleiloes.com.br', 'Brasília', null),
  ('SE', 'JUCESE', '102', 'MARCO TÚLIO MONTENEGRO CAVALCANTI DIAS', 'ATIVO', 'Regular', 'https://www.marcotulioleiloes.com.br', 'junta', 'marcotulioleiloes.com.br', null, null),
  ('RO', 'JUCER', '037/2022', 'MARTA SIMONE SHIOKAWA', 'ATIVO', 'Regular', 'https://www.shiokawaleiloes.com.br', 'junta', 'shiokawaleiloes.com.br', null, null),
  ('PB', 'JUCEP', '07/2013', 'CLEBER DA SILVA MELO', 'ATIVO', 'Regular', 'https://www.leiloespb.com.br', 'junta', 'leiloespb.com.br', 'Bayeux', 'https://jucep.pb.gov.br/contatos/leiloeiros/leiloeiros')
on conflict (uf, matricula) do nothing;

-- (3) triagem dos domínios testados em 17/12
insert into public.leiloeiro_triagem (dominio, plataforma, status_http, parser_existente, catalogo_ok, erro, titulo, pistas, medido_em)
values
  ('dfleiloes.com.br', 'LEILOAR', 200, 'leiloar', 'sim', null, 'DF LEILÕES', 'seco 17/12: 2 leilões, 2 imóveis prontos (822, 828) — tenant DFLEILOES', now()),
  ('eixoleiloes.com.br', 'LEILOAR', 200, 'leiloar', 'sim', null, 'Eixo Leilões', 'seco 17/12: só o leilão SIMULAÇÃO (2043), 0 imóvel — tenant EIXOLEILOES (vazio)', now()),
  ('marthahelenaleiloeira.com.br', 'LEILOAR', 200, 'leiloar', 'sim', null, 'Martha Helena Leiloeira', 'seco 17/12: "Não existem leilões cadastrados" — tenant MARTHAHELENA (vazio)', now()),
  ('marcotulioleiloes.com.br', 'SUPORTE', 200, 'suporteoferta', 'sim', null, 'Marco Tulio Leilões', 'seco 17/12: /busca?tipo=Imoveis, 5 imóveis prontos (Desterro/PB) — tenant MARCOTULIO', now()),
  ('pelesleiloes.com.br', 'SUPORTE', 200, 'suporte', 'sim', null, null, 'já em SUPORTE_TENANTS (scraper-puppeteer); 0 imóvel hoje', now()),
  ('shiokawaleiloes.com.br', 'ARES', 200, 'ares', 'sim', null, null, 'já tenant SHIOKAWA (ares-parse)', now()),
  ('alvaroleiloes.com.br', 'LJUD_WHITELABEL', 200, 'ljud', 'sim', null, null, 'lotes chegam pela fonte LJUD (166 no histórico, 0 ativo em 17/12)', now()),
  ('leiloescruvinel.com.br', 'DEGRAU', 200, 'leilaoeletronico', 'sim', null, 'Leilões Cruvinel', 'feed 58 listing (gemas), todos vencidos — tenant CRUVINELLEIL (vazio)', now()),
  ('tratoforteleiloes.com.br', 'DEGRAU', 200, 'leilaoeletronico', 'sim', null, 'Trato Forte Leilões', 'feed 2 listing com end_date 1900 — tenant TRATOFORTE (vazio)', now()),
  ('lorenainacioleiloes.com.br', 'LEILAOPRO', 200, 'leilaopro', 'sim', null, 'IMÓVEIS - Lorena Inacio Leilões', '/leilao/lotes/imoveis sem lote — tenant LORENAINACIO (vazio)', now()),
  ('brenohenriqueleiloes.com.br', 'SUPORTE', 200, 'suportelei', 'sim', null, 'Leilões · Breno Henrique Leiloes', '"Nenhum leilão encontrado" — tenant BRENOHENRIQUE (vazio)', now()),
  ('dearaujoleiloes.com.br', 'LEILOAR', 200, 'leiloar', 'sim', null, 'De Araújo Leilões', 'seco 17/12: 59 lotes, 1 imóvel pronto (1736, Rio de Janeiro/RJ) — tenant DEARAUJO', now()),
  ('guaraleiloes.com.br', 'LEILOAR', 200, 'leiloar', 'sim', null, 'Guará Leilões', 'seco 17/12: 4 lotes, todos encerrados — tenant GUARALEILOES (vazio)', now()),
  ('delanoleiloes.com.br', 'LEILOAR', 200, 'leiloar', 'sim', null, 'Delano Leilões', '/externo/ com 1 leilão sem lote — tenant DELANOLEIL (vazio)', now()),
  ('aguialeiloes.com.br', 'LEILOAR', 200, 'leiloar', 'sim', null, 'Águia Leilões', '/externo/ sem leilão — tenant AGUIALEIL (vazio)', now()),
  ('colossoleiloes.com.br', 'SUPORTE', 200, 'suporte', 'sim', null, null, '/buscador?categoria=2: 1 lote-main (cod. 629) — SUPORTE_TENANTS', now()),
  ('leiloespb.com.br', 'SUPORTE', 200, 'suporte', 'sim', null, null, '/buscador?categoria=2: 2 lote-main (43271, 44426) — SUPORTE_TENANTS', now()),
  ('vialeiloes.com.br', 'LEILOVIA', 200, 'leilovia', 'nao', null, 'Via Leilões Judiciais e Extrajudiciais', 'mesma plataforma do HCLEILOES; seco 17/12 leu a F-350 (lote 1129) como terreno — NÃO ligado até corrigir o parser', now()),
  ('taileiloes.com.br', 'ANGULAR_APP', 200, null, 'nao', null, null, 'família de 9 sites com o MESMO bundle Angular (main.808a8eb6…); API /app/leilaopregao (GET, JSON) e /app/lotes (POST) — leitor novo', now())
on conflict (dominio) do update set plataforma = excluded.plataforma, status_http = excluded.status_http,
  parser_existente = excluded.parser_existente, catalogo_ok = excluded.catalogo_ok, titulo = coalesce(excluded.titulo, leiloeiro_triagem.titulo),
  pistas = excluded.pistas, medido_em = excluded.medido_em;

-- (4) recruzamento: domínios cobertos por código = os que já eram + os ligados/confirmados hoje
select public.leiloeiro_junta_recruzar(true, array(
  select distinct dominio from public.leiloeiro_junta where coletado_via like '%codigo%' and dominio is not null
  union select unnest(array[
    'dfleiloes.com.br', 'eixoleiloes.com.br', 'marthahelenaleiloeira.com.br', 'marcotulioleiloes.com.br',
    'pelesleiloes.com.br', 'shiokawaleiloes.com.br', 'leiloescruvinel.com.br', 'tratoforteleiloes.com.br',
    'lorenainacioleiloes.com.br', 'brenohenriqueleiloes.com.br', 'dearaujoleiloes.com.br', 'guaraleiloes.com.br',
    'delanoleiloes.com.br', 'aguialeiloes.com.br', 'colossoleiloes.com.br', 'leiloespb.com.br'])
));
