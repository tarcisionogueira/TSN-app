-- Caixa de e-mail por atendente (10/12, dono).
--
-- Regras pedidas:
--  1. A caixa PESSOAL de cada atendente (email_caixa.dono = user) só é lida por ele, e o
--     dono do sistema (admin) lê TODAS, para auditar. Até aqui o admin via só a própria.
--  2. A caixa de COMUNICAÇÃO (dono nulo: suporte@/contato@/privacidade@) é de admin e
--     analista. O atendente de conversa (consultor) não opera e-mail da empresa: a tela já
--     escondia a aba dele, mas a RLS ainda deixava ler direto pelo banco.
--
-- `pode_caixa_email()` NÃO muda: ela também libera caso_documentos e caso_acompanhamento
-- para o consultor, e isso não é assunto desta regra. A régua nova é só da caixa.
-- ALTER POLICY (e não drop/create): troca a expressão sem janela em que a tabela fica sem
-- política.

create or replace function public.pode_caixa_comunicacao()
returns boolean
language sql stable security definer
set search_path to 'public'
as $$
  select public.eh_funcao('admin') or public.eh_funcao('analista');
$$;
revoke execute on function public.pode_caixa_comunicacao() from public, anon;
grant execute on function public.pode_caixa_comunicacao() to authenticated;

-- LEITURA: a própria caixa · o admin lê todas · a comunicação, quem pode.
alter policy email_caixa_equipe_le on public.email_caixa
  using (
    dono = (select auth.uid())
    or (select public.eh_funcao('admin'))
    or (dono is null and (select public.pode_caixa_comunicacao()))
  );

-- MOVER/MARCAR: só a própria caixa ou a comunicação. Auditar é ler; o admin não arquiva
-- nem marca como lida a caixa de outro atendente (mudaria o que o atendente vê).
alter policy email_caixa_equipe_move on public.email_caixa
  using (
    dono = (select auth.uid())
    or (dono is null and (select public.pode_caixa_comunicacao()))
  )
  with check (
    dono = (select auth.uid())
    or (dono is null and (select public.pode_caixa_comunicacao()))
  );
