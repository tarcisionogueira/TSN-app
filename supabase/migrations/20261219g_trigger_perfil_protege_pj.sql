-- Pentest #513 (19/12): proteger_campos_sensiveis_perfil tinha perdido a proteção de pj_validada_*
-- (o parceiro podia validar a própria PJ com um PATCH em perfis e furar o portão de saque).
-- Recoloca as linhas e derruba a validação quando CNPJ/PIX mudam depois de validada.
CREATE OR REPLACE FUNCTION public.proteger_campos_sensiveis_perfil()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
begin
  if current_user in ('authenticated','anon') and not public.is_admin() then
    new.role := old.role;
    new.role_anterior := old.role_anterior;
    new.ativo := old.ativo;
    new.inadimplente_desde := old.inadimplente_desde;
    new.indicado_por := old.indicado_por;
    new.indicacao_origem := old.indicacao_origem;
    new.bonus_mercado := old.bonus_mercado;
    new.analises_count := old.analises_count;
    new.analises_mes := old.analises_mes;
    new.plano := old.plano;
    new.plano_ciclo := old.plano_ciclo;
    new.plano_pago_em := old.plano_pago_em;
    new.plano_vencimento := old.plano_vencimento;
    new.acesso_veiculos_ate := old.acesso_veiculos_ate;
    new.veiculos_pago_em := old.veiculos_pago_em;
    new.bonus_documental := old.bonus_documental;
    new.analises_bonus := old.analises_bonus;
    new.comissao_afiliado_pct := old.comissao_afiliado_pct;
    new.comissionamento_bloqueado := old.comissionamento_bloqueado;
    new.comissionado_por := old.comissionado_por;
    new.identidade_validada := old.identidade_validada;
    new.identidade_validada_em := old.identidade_validada_em;
    new.identidade_pendente := old.identidade_pendente;
    new.parceiro_aceite_em := old.parceiro_aceite_em;
    new.parceiro_aceite_versao := old.parceiro_aceite_versao;
    new.juridico_aceite_em := old.juridico_aceite_em;
    new.juridico_aceite_versao := old.juridico_aceite_versao;
    new.honorario_exito_pct := old.honorario_exito_pct;
    new.convites_leiloeiro_disponiveis := old.convites_leiloeiro_disponiveis;
    -- Validação da PJ: só o servidor grava (QSA da Receita ou equipe). Linhas de 27/07 que as
    -- reescritas de 28/08 e 10/09 perderam (pentest #513, 19/12).
    new.pj_validada_em := old.pj_validada_em;
    new.pj_validada_por := old.pj_validada_por;
    new.pj_validada_via := old.pj_validada_via;
    new.pj_socio_qsa := old.pj_socio_qsa;
    new.pj_revalidacao_pendente := old.pj_revalidacao_pendente;
    new.pj_revalidacao_motivo := old.pj_revalidacao_motivo;
    new.pj_revalidado_em := old.pj_revalidado_em;
    -- Trocar CNPJ ou chave PIX depois de validada derruba a validação: o saque volta a exigir a
    -- conferência do servidor (as telas já chamam /api/validar-pj-socio ao salvar).
    if old.pj_validada_em is not null
       and (new.cnpj is distinct from old.cnpj or new.pj_chave_pix is distinct from old.pj_chave_pix) then
      new.pj_validada_em := null;
      new.pj_validada_por := null;
      new.pj_validada_via := null;
      new.pj_socio_qsa := null;
    end if;
  end if;

  if new.role = 'leiloeiro' and new.parceiro_aceite_em is null then
    new.parceiro_aceite_em := now();
    new.parceiro_aceite_versao := 'leiloeiro-auto-v1';
  end if;

  return new;
end
$function$;
