-- #368 (30/11): lote do Rymer em "São Cristóvão/RJ" ficava sem cidade. local_do_texto() lê "São Cristóvão" como o
-- MUNICÍPIO de Sergipe (r.uf = 'SE'); o lote já tem estado RJ, então o gatilho saía cedo ("UF diverge, não chuta") sem
-- tentar bairro_carioca(), que reconhece o bairro. Agora, nesse ramo, quando o estado é RJ e o texto cita bairro do Rio,
-- grava Rio de Janeiro. Fora desse caso, idêntico à versão de 20261117e_local_do_evento.sql.
create or replace function public.trg_local_do_texto() returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare r record; e record; m text[]; v_nome text; v_uf text; f record;
begin
  if not public.uf_valida(new.estado) then
    new.estado := null;
    if coalesce(new.cidade, '') <> '' and new.cidade !~ '[/0-9:$]' and length(new.cidade) <= 60
       and not exists (select 1 from public.municipio_norm mn where mn.nome_norm = public.sem_acento(new.cidade)) then
      new.cidade := null;
    end if;
  end if;
  if new.cidade ~ '^\d{7}$' then
    select a.nome, a.uf into v_nome, v_uf from public.area_urbana_municipio a where a.cd_mun = new.cidade;
    if v_nome is not null and (new.estado is null or new.estado = v_uf) then
      new.cidade := v_nome; new.estado := v_uf;
    else
      new.cidade := null;
    end if;
  elsif length(coalesce(new.cidade, '')) > 60 or new.cidade ~ '[/0-9:$]' then
    m := regexp_match(public.sem_acento(new.cidade), '(?:municipio de\s+)?([a-z][a-z'' .-]{1,50}?)\s*/\s*([a-z]{2})\M');
    if m is not null then
      m[1] := regexp_replace(trim(m[1]), '^.*\mmunicipio de\s+', '');
      select mn.nome, mn.uf into v_nome, v_uf from public.municipio_norm mn where mn.nome_norm = m[1] and mn.uf = upper(m[2]);
    end if;
    if v_nome is not null and (new.estado is null or new.estado = v_uf) then
      new.cidade := v_nome; new.estado := v_uf;
    else
      new.cidade := null;
    end if;
  end if;
  if public.uf_valida(new.estado) and coalesce(new.cidade, '') <> '' then return new; end if;
  select * into r from public.local_do_texto(new.titulo, new.descricao, new.url_lote);
  if r.uf is null then
    select * into e from public.local_do_evento(new.url_lote);
    if e.uf is not null and (new.estado is null or new.estado = e.uf) then
      new.estado := e.uf;
      if coalesce(new.cidade, '') = '' and e.cidade is not null then new.cidade := e.cidade; end if;
      if coalesce(new.cidade, '') <> '' then return new; end if;
    end if;
    if coalesce(new.cidade, '') = '' then
      select * into f from public.local_pela_uf_da_fonte(new.titulo, new.descricao, new.url_lote, public.ufs_da_fonte(new.fonte));
      if f.uf is not null and (new.estado is null or new.estado = f.uf) then
        new.cidade := f.cidade; new.estado := f.uf;
      end if;
      if coalesce(new.cidade, '') = '' and (new.estado is null or new.estado = 'RJ')
         and public.bairro_carioca(new.titulo, new.descricao, public.ufs_da_fonte(new.fonte)) then
        new.cidade := 'Rio de Janeiro'; new.estado := 'RJ';
      end if;
    end if;
    return new;
  end if;
  if coalesce(new.cidade, '') = '' then
    if public.uf_valida(new.estado) and new.estado <> r.uf then
      -- 30/11 (#368): homônimo de outra UF (São Cristóvão/SE) num lote do RJ — o bairro carioca vence.
      if new.estado = 'RJ' and public.bairro_carioca(new.titulo, new.descricao, public.ufs_da_fonte(new.fonte)) then
        new.cidade := 'Rio de Janeiro';
      end if;
      return new;
    end if;
    new.cidade := r.cidade; new.estado := r.uf;
  elsif new.estado is null and public.sem_acento(new.cidade) = public.sem_acento(r.cidade) then
    new.estado := r.uf;
  end if;
  return new;
end $function$;
