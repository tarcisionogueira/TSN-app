-- DOSSIÊ: "INSCRITO NO LANÇAMENTO" (14/12, dono): "coloque no dossiê um tópico inscrito no lançamento e a data do
-- lançamento, e você bota lá sim ou não". O atendente (Fred) precisa saber, antes de falar, se a pessoa já garantiu a vaga.
--
-- Qual lançamento: o de `app_config.wa_lancamentos` (a fonte única, ver api/_lancamento.js) que ainda está em curso
-- (data ou `fecha_em` no futuro), o mais próximo; se todos já passaram, o mais recente. A campanha segue a MESMA regra de
-- `campanhaDoLancamento()` em api/_lancamento.js: `campanha` explícita; senão `lancamento` até o de 15/12/2026; depois
-- `lanc-AAAAMMDD` pela data em Brasília. Mudou a regra lá, mude aqui.
--
-- Inscrito = SIM por um dos dois caminhos que existem hoje:
--   1. página/LP ou WhatsApp com e-mail → linha em `homio_leads` com a campanha do lançamento (achada por e-mail OU
--      telefone, mesma chave DDD+8 dígitos das inscrições do dossiê);
--   2. WhatsApp sem e-mail → a vaga fica guardada pelo telefone e a IA manda o link do grupo DESTE lançamento
--      (`wa_conversas.grupo_convidado_link` = `grupo` do lançamento). Ver textoVagaSemEmail em api/whatsapp-responder.js.
-- Configuração ilegível → `erro` preenchido (a tela diz que não conseguiu ler), nunca um "Não" inventado.
--
-- Também traz para o repositório os campos `grupo_convidado_em/link` do bloco whatsapp, que estavam só em produção
-- (forma nº 7b do CLAUDE.md).

create or replace function public.dossie_do_chamado(p_chamado uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_ch   record;
  v_wa   record;
  v_uid  uuid;
  v_mail text;
  v_tel  text;
  v_chave_tel text;
  v_p    perfis%rowtype;
  v_u_email text;
  v_u_acesso timestamptz;
  v_u_criado timestamptz;
  v_lanc jsonb;
  v_lanc_data timestamptz;
  v_lanc_camp text;
  v_lanc_erro text;
  v_insc_em timestamptz;
  v_insc_via text;
  r      jsonb;
begin
  if not exists (select 1 from perfis p where p.id = auth.uid() and p.role in ('admin', 'analista', 'consultor')) then
    return null;
  end if;

  select c.id, c.user_id, c.user_email, c.user_nome, c.canal, c.temperatura, c.criado_em
    into v_ch from chamados c where c.id = p_chamado;
  if v_ch.id is null then return null; end if;

  select w.telefone, w.nome, w.user_id, w.perfil_lead, w.interesse, w.origem, w.criado_em, w.escalada_em, w.escalada_motivo, w.optout_em, w.grupo_convidado_em, w.grupo_convidado_link
    into v_wa from wa_conversas w where w.chamado_id = p_chamado limit 1;

  v_uid := coalesce(v_ch.user_id, v_wa.user_id);
  if v_uid is not null then
    select p.* into v_p from perfis p where p.id = v_uid;
    select u.email, u.last_sign_in_at, u.created_at into v_u_email, v_u_acesso, v_u_criado from auth.users u where u.id = v_uid;
  end if;
  v_mail := lower(coalesce(v_u_email, v_ch.user_email));
  v_tel  := regexp_replace(coalesce(v_wa.telefone, v_p.telefone, ''), '\D', '', 'g');
  if v_tel like '55%' and length(v_tel) >= 12 then v_tel := substr(v_tel, 3); end if;
  v_chave_tel := case when length(v_tel) >= 10 then left(v_tel, 2) || right(v_tel, 8) end;

  -- Lançamento vigente (ou o último) e a inscrição da pessoa nele.
  begin
    select l into v_lanc
      from app_config a, jsonb_array_elements(nullif(a.value, '')::jsonb) l
     where a.key = 'wa_lancamentos' and coalesce((l->>'ativo')::boolean, true) and l->>'data' is not null
     order by (coalesce(l->>'fecha_em', l->>'data')::timestamptz < now()),
              case when coalesce(l->>'fecha_em', l->>'data')::timestamptz >= now() then (l->>'data')::timestamptz end asc,
              (l->>'data')::timestamptz desc
     limit 1;
  exception when others then
    v_lanc := null; v_lanc_erro := 'configuração de lançamentos ilegível: ' || sqlerrm;
  end;
  if v_lanc is not null then
    v_lanc_data := (v_lanc->>'data')::timestamptz;
    v_lanc_camp := coalesce(nullif(v_lanc->>'campanha', ''),
      case when v_lanc_data < '2026-12-16T03:00:00Z'::timestamptz then 'lancamento'
           else 'lanc-' || to_char(v_lanc_data at time zone 'America/Sao_Paulo', 'YYYYMMDD') end);
    select min(h.recebido_em) into v_insc_em
      from homio_leads h
     where h.campanha = v_lanc_camp
       and ((v_mail is not null and lower(h.email) = v_mail)
         or (v_chave_tel is not null and length(regexp_replace(coalesce(h.telefone, ''), '\D', '', 'g')) >= 10
             and (select left(t, 2) || right(t, 8) from (select case when d like '55%' and length(d) >= 12 then substr(d, 3) else d end t
                    from (select regexp_replace(h.telefone, '\D', '', 'g') d) x) y) = v_chave_tel));
    if v_insc_em is not null then
      v_insc_via := 'página de inscrição';
    elsif v_wa.grupo_convidado_em is not null and v_wa.grupo_convidado_link is not null
          and v_wa.grupo_convidado_link = v_lanc->>'grupo' then
      v_insc_em := v_wa.grupo_convidado_em; v_insc_via := 'WhatsApp (vaga guardada pelo telefone, recebeu o grupo)';
    end if;
  end if;

  r := jsonb_build_object(
    'identidade', jsonb_build_object(
      'nome', coalesce(v_p.nome, v_ch.user_nome, v_wa.nome),
      'email', v_mail,
      'telefone', nullif(coalesce(v_wa.telefone, v_p.telefone), ''),
      'plano', v_p.role,
      'conta_desde', coalesce(v_p.created_at, v_u_criado),
      'ultimo_acesso', v_u_acesso,
      'cidade', nullif(concat_ws('/', v_p.endereco_cidade, v_p.endereco_uf), ''),
      'origem_cadastro', nullif(concat_ws(' · ', v_p.mkt_utm_source, v_p.mkt_utm_campaign), ''),
      'temperatura', v_ch.temperatura),
    'lancamento', case
      when v_lanc_erro is not null then jsonb_build_object('erro', v_lanc_erro)
      when v_lanc is null then null
      else jsonb_build_object(
        'titulo', v_lanc->>'titulo',
        'data', v_lanc_data,
        'inscrito', v_insc_em is not null,
        'inscrito_em', v_insc_em,
        'via', v_insc_via) end,
    'investidor', case when v_p.id is null then null else jsonb_strip_nulls(jsonb_build_object(
      'objetivo', v_p.perfil_investidor,
      'faixa_capital', v_p.faixa_capital,
      'capital_disponivel', v_p.capital_disponivel,
      'capacidade_mensal', v_p.capacidade_mensal,
      'experiencia', v_p.experiencia_leilao,
      'cidades_interesse', v_p.cidades_interesse,
      'consorcio', v_p.consorcio_interesse,
      'veiculos', v_p.interesse_veiculos,
      'caminho', v_p.perfil_ia->>'caminho',
      'resumo_ia', v_p.perfil_ia)) end,
    'whatsapp', case when v_wa.telefone is null then null else jsonb_strip_nulls(jsonb_build_object(
      'perfil_ia', v_wa.perfil_lead,
      'interesse', v_wa.interesse,
      'anuncio', v_wa.origem->>'headline',
      'primeira_msg', v_wa.criado_em,
      'pediu_humano_em', v_wa.escalada_em,
      'motivo_humano', v_wa.escalada_motivo,
      'optout_em', v_wa.optout_em,
      'grupo_convidado_em', v_wa.grupo_convidado_em,
      'grupo_convidado_link', v_wa.grupo_convidado_link)) end,
    'inscricoes', coalesce((
      select jsonb_agg(jsonb_build_object(
               'campanha', h.campanha,
               'em', h.recebido_em,
               'utm', h.utm,
               'respostas', nullif(coalesce(h.payload, '{}'::jsonb)
                 - array['nome','email','telefone','phone','first_name','last_name','contact_id',
                         'utm_source','utm_medium','utm_campaign','utm_content','utm_term'], '{}'::jsonb))
             order by h.recebido_em desc)
        from homio_leads h
       where (v_mail is not null and lower(h.email) = v_mail)
          or (v_chave_tel is not null and length(regexp_replace(coalesce(h.telefone, ''), '\D', '', 'g')) >= 10
              and (select left(t, 2) || right(t, 8) from (select case when d like '55%' and length(d) >= 12 then substr(d, 3) else d end t
                     from (select regexp_replace(h.telefone, '\D', '', 'g') d) x) y) = v_chave_tel)), '[]'::jsonb),
    'atividade', case when v_uid is null then null else jsonb_build_object(
      'lotes_vistos_30d', (select count(*) from imovel_visto v where v.user_id = v_uid and v.visto_em > now() - interval '30 days'),
      'relatorios', (select count(*) from analises_mercado a where a.user_id = v_uid),
      'ultimo_relatorio', (select max(a.created_at) from analises_mercado a where a.user_id = v_uid),
      'emails_abertos_30d', (select count(*) from emails_log e where e.user_id = v_uid and e.aberto_em > now() - interval '30 days'),
      'casos', (select count(*) from casos c where c.cliente_id = v_uid)) end,
    'falta', to_jsonb(array_remove(array[
      case when v_p.perfil_investidor is null then 'objetivo (renda, revenda, morar…)' end,
      case when v_p.faixa_capital is null and v_p.capital_disponivel is null then 'capital disponível' end,
      case when v_p.experiencia_leilao is null then 'experiência com leilão' end,
      case when v_p.cidades_interesse is null or v_p.cidades_interesse = '[]'::jsonb then 'cidades de interesse' end,
      case when v_p.perfil_ia->>'caminho' is null then 'aprender primeiro ou já arrematar' end,
      case when v_uid is null then 'conta no BidPro (não identificada)' end], null))
  );
  return r;
end;
$function$;
