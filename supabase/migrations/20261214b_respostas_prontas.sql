-- RESPOSTAS PRONTAS DA EQUIPE (14/12, dono): "deve ser possível incluir modelos para uso durante a conversa sem ser os
-- aprovados pela Meta, pois a conversa inicia receptiva ou já está em andamento; tem que ter uma separação entre eles".
-- Modelo da Meta (wa templates) = abre conversa FORA da janela de 24 h, aprovado e cobrado. Resposta pronta = texto livre
-- da equipe, colado na caixa para editar e enviar DENTRO da janela (ou no chat do site / e-mail). Nada aqui vai à Meta.
-- Remover = `ativo = false` (nada é apagado: o histórico de uso fica).
create table if not exists public.respostas_prontas (
  id bigserial primary key,
  titulo text not null check (length(trim(titulo)) between 2 and 80),
  texto text not null check (length(trim(texto)) between 2 and 4000),
  usos integer not null default 0,
  ativo boolean not null default true,
  criado_por uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.respostas_prontas enable row level security;

create policy respostas_prontas_ler on public.respostas_prontas for select to authenticated using (public.eh_equipe());
create policy respostas_prontas_criar on public.respostas_prontas for insert to authenticated with check (public.eh_equipe());
create policy respostas_prontas_editar on public.respostas_prontas for update to authenticated using (public.eh_equipe()) with check (public.eh_equipe());

-- +1 uso (ordena a lista pelos mais usados). Devolve o novo total (null = não achou / sem permissão).
create or replace function public.resposta_pronta_usada(p_id bigint)
returns integer language sql security invoker set search_path = public as $$
  update public.respostas_prontas set usos = usos + 1
   where id = p_id and ativo and public.eh_equipe()
  returning usos;
$$;
-- invoker: quem não é da equipe esbarra na RLS e não atualiza nada.
grant execute on function public.resposta_pronta_usada(bigint) to authenticated;

-- Ponto de partida (a equipe edita/acrescenta na tela). {nome} = primeiro nome do contato.
insert into public.respostas_prontas (titulo, texto, criado_por)
select t, x, null from (values
  ('Saudação', 'Oi, {nome}! Tudo bem? Aqui é da equipe BidPro. Como posso te ajudar?'),
  ('Pedir nome e e-mail (palestra)', '{nome}, para eu garantir sua vaga na palestra, me passa seu nome completo e seu e-mail?'),
  ('Conhecer o objetivo', 'Me conta, {nome}: o que você busca nos leilões hoje? Comprar para morar, para alugar ou para revender?'),
  ('Cidade e capital', 'E em qual cidade ou região você quer comprar? Mais ou menos quanto pretende investir?'),
  ('Retorno depois', 'Combinado, {nome}! Qualquer dúvida, é só me chamar por aqui.')
) v(t, x)
where not exists (select 1 from public.respostas_prontas);
