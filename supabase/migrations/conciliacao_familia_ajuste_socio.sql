-- 19/12 (dono): quem é quem na família.
-- Empréstimo (9.4/9.5) é só dos pais Tiago e Neuma, da Reimob (empresa do dono com o pai) e da
-- T de S (empresa da mãe), e só em TRANSFERÊNCIA (Pix/TED). Pagamento de assinatura da Neuma é
-- cliente, receita normal: por isso a regra exige o rótulo de transferência no começo da descrição.
-- Tarcísio é o próprio dono (pessoa física): aporte/retirada de sócio (9.2), não empréstimo.
-- Nogueira Empreendimentos é empresa do dono: transferência entre contas próprias (9.1).
update public.conciliacao_regra
   set padrao = '^\s*(pix|ted|doc|transfer(ê|e)ncia)\s*(recebid[oa]|enviad[oa])?\s*—?\s*.*(\m(neuma|tiago|thiago|reimob)\M|\mt\.?\s+de\s+s\M)'
 where conta in ('9.4', '9.5') and prioridade = 1100;

insert into public.conciliacao_regra (padrao, direcao, banco, conta, prioridade, origem, ativo)
select v.padrao, v.direcao, null, v.conta, 1100, 'manual', true
  from (values
    ('tarc(i|í)sio de souza nogueira', 'entrada', '9.2'),
    ('tarc(i|í)sio de souza nogueira', 'saida',   '9.2'),
    ('nogueira empreendimentos',       'entrada', '9.1'),
    ('nogueira empreendimentos',       'saida',   '9.1')
  ) as v(padrao, direcao, conta)
 where not exists (select 1 from public.conciliacao_regra r
                    where r.padrao = v.padrao and r.direcao = v.direcao and r.conta = v.conta);

update public.conciliacao_lancamento l
   set classificado_por = 'pendente'
 where public.conciliacao_regra_forte(l.descricao, l.direcao, l.banco) is distinct from l.conta
   and (public.conciliacao_regra_forte(l.descricao, l.direcao, l.banco) is not null
        or l.conta in ('9.4', '9.5'));

select public.conciliacao_classificar(null);
