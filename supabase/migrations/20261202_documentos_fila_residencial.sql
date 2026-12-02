-- 02/12 — Documentos bloqueados pelo anti-bot vão para o IP RESIDENCIAL (PC/celular), não para o Bright Data.
-- Medido em 02/12: `docs` foi 1.203 das ~2.600 chamadas pagas em 4 semanas (46%), quase tudo PDF de leiloeiro que
-- barra IP de datacenter (GLOBO, NAKAKOGUE, DESTAK, SUPERBID…) — e 311 lotes ativos parados em `bloqueado` porque a
-- sub-cota diária acabava antes. De casa esses sites costumam abrir de graça.
--
-- documentos_fila_bloqueados: a fila do worker residencial (scripts/captura-documentos.mjs com DOCS_RESIDENCIAL=1).
-- Só lote ATIVO; não repega o que foi tentado nas últimas 6 h (o mesmo IP insistindo no mesmo site é o que gera bloqueio).
-- Não mexe em `pendente`: esse continua no GitHub (caminho grátis 1/2); só o que o datacenter não abriu vem para cá.
--
-- residencial_ativo: o GitHub só ADIA o Bright Data `docs` se uma máquina de casa deu sinal recente. Se as duas
-- estiverem fora (PC desligado E celular sem rede), devolve false e o caminho pago volta sozinho — falha aberta
-- de propósito, para documento de cliente não ficar parado por máquina desligada.
create or replace function public.documentos_fila_bloqueados(p_limite integer default 40)
returns table(imovel_id uuid, tentativas integer, prioridade integer)
language sql stable security invoker set search_path to 'public'
as $$
  select f.imovel_id, coalesce(f.tentativas, 0), 4
    from public.documentos_fila f
    join public.imoveis_leilao i on i.id = f.imovel_id
   where f.status = 'bloqueado' and i.ativo
     and coalesce(f.processado_em, f.criado_em) < now() - interval '6 hours'
   order by (f.solicitado_em > now() - interval '3 days') desc nulls last, f.processado_em nulls first
   limit greatest(1, least(coalesce(p_limite, 40), 200));
$$;

create or replace function public.residencial_ativo(p_horas integer default 12)
returns boolean
language sql stable security invoker set search_path to 'public'
as $$
  select exists (
    select 1 from public.sistema_heartbeat
     where chave in ('celular_vivo', 'runner_residencial_completa', 'runner_residencial_rodada')
       and ultimo_em > now() - make_interval(hours => greatest(1, least(coalesce(p_horas, 12), 72))));
$$;
-- SECURITY INVOKER (não definer): quem chama é o worker com a service key. Para anon/authenticated a RLS de
-- documentos_fila / sistema_heartbeat (sem política) devolve vazio — nada vaza, sem precisar tirar permissão.
