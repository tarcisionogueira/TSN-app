-- 24/12 (#812) — SEUIMOVELBB roda no motor, que já tira do ar por presença na lista: fica fora da limpeza por data
-- (mesmo motivo de 20261107_stale_respeita_varredura_propria.sql). Só entra 'seuimovelbb' na lista de produção.
create or replace function public._fonte_tem_varredura_propria(p_estrategia text)
 returns boolean language sql immutable set search_path to 'public'
as $$
  select coalesce(regexp_replace(lower(p_estrategia), '-escopo-reduzido$', '') = any (array[
    'soleon','inertia-json',
    'albertomacedo','alfa','alliance','ares','arnaldo','baston','benedetto','botelho','campolina','cassiano',
    'cristianoescola','d1lance','dian','eleiloes','emiliomatos','externo','flaviogarcia','francoleiloes','freitas',
    'globo','hasta','jeleiloes','jorgebrasil','kwara','labasoft','lancevip','leilaobrasil','leilaoeletronico',
    'leilaoindex','leilaopro','leilo','leiloar','leiloesbr','leiloesbrasilto','leilovia','leje','lucian',
    'marcusvinicius','mgl','msis','mvleiloes','nakakogue','nordeste','nortedeminas','parquedosleiloes',
    'portaldosleiloes','rocha','roisoft','sbidloja','seuimovelbb','simon','softgt','suporteclassico','suporteoferta',
    'suportev2','triacca','turani','vixleiloes','wrleiloes']), false);
$$;
