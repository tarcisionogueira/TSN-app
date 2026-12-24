-- 24/12 (#812) — o portal do BB responde 403 ao servidor do GitHub e abre no computador do dono: a fonte passa a rodar
-- no runner residencial (decisão do dono, 24/12), 1x por dia. Sem esta linha o gate a pularia para sempre.
insert into public.coleta_cliente (fonte, intervalo_horas, ativo, fontes_acervo)
values ('SEUIMOVELBB', 20, true, array['SEUIMOVELBB'])
on conflict (fonte) do nothing;
