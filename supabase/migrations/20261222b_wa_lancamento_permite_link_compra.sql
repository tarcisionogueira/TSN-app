-- 22/12 (dono): "permita o link no WhatsApp". O texto do lançamento da PPA7D proibia a IA de mandar link de compra a
-- quem vai ao evento, o que travaria a venda depois do webinar. Só essa frase muda; o resto do texto fica igual.
do $$
declare v_velho text := 'quem vai ao evento não recebe link de compra.';
        v_novo  text := 'quem vai ao evento também recebe se pedir ou quiser comprar.';
        v_valor text;
begin
  select replace(value, v_velho, v_novo) into v_valor from public.app_config where key = 'wa_lancamentos' and position(v_velho in value) > 0;
  if v_valor is null then raise exception 'wa_lancamentos: frase nao encontrada, nada mudou'; end if;
  perform v_valor::jsonb;
  update public.app_config set value = v_valor where key = 'wa_lancamentos';
end $$;
