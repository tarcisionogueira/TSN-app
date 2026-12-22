-- 22/12 (dono): na campanha da Assessoria, quem pergunta o preço recebe o preço e, na mesma mensagem, o convite para a
-- reunião com o especialista para tirar as dúvidas. Antes: "Preço, contrato e prazo: na reunião" — o Ademir ouviu
-- "na reunião" e o senhor de Cascavel ouviu o preço, cada um de um jeito. Cópia de segurança antes da troca.
insert into public.app_config (key, value)
select 'wa_lancamentos_backup_20261222c', value from public.app_config where key = 'wa_lancamentos'
on conflict (key) do update set value = excluded.value;

update public.app_config a
   set value = (
     select jsonb_agg(case when e->>'titulo' like 'Assessoria%'
       then jsonb_set(e, '{oferta}', to_jsonb(replace(e->>'oferta', 'Preço, contrato e prazo: na reunião.',
         'PREÇO: se ela perguntar, diga na hora o preço da Assessoria do CATÁLOGO (parcelado e à vista) e, em meia frase, o êxito por faixa sobre a arrematação; '
         || 'na MESMA mensagem convide para a reunião com um dos nossos especialistas para tirar as dúvidas: se ainda falta tipo ou valor, '
         || 'pergunte só o que falta; se ela já está PREPARADA, pergunte se quer agendar. Não pare no preço. Contrato e prazo: na reunião.')))
       else e end order by ord)
     from jsonb_array_elements(a.value::jsonb) with ordinality x(e, ord))::text
 where a.key = 'wa_lancamentos'
   and a.value::text like '%Preço, contrato e prazo: na reunião.%';
