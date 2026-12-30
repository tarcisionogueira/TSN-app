-- EDITAL LIGADO A LOTE SEM DATA PASSA TAMBÉM AS DATAS DO LEILÃO (dono, 30/12/2026)
--
-- Medido em 30/12: 899 lotes EDITAL_DJEN no ar sem data, e em ~209 o sistema já tinha lido a data no
-- edital. A promoção liga o edital novo ao lote que já existe e completa avaliação, lance e ocupação,
-- mas nunca levava data_praca_1/2. Aqui, no mesmo gatilho dos valores, cobre a ligação e a data que
-- chega depois da promoção.
--
-- Travas (conferência manual de 30/12 achou os três erros):
--   * só preenche lote ATIVO sem NENHUMA data; nunca troca data existente;
--   * só data de hoje em diante: data passada tiraria o lote do ar sem ninguém conferir o edital;
--   * mesma cidade: a ligação por matrícula compara só o estado, e o número se repete entre cartórios;
--   * decisão que suspende o leilão não vira data. A hora do edital não é lida: grava o dia.
create or replace function public.editais_propagar_valores()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_p1 date := (new.data_praca_1 at time zone 'America/Sao_Paulo')::date;
  v_p2 date := (new.data_praca_2 at time zone 'America/Sao_Paulo')::date;
begin
  if new.imovel_id is null then return new; end if;
  update public.imoveis_leilao i set
    valor_avaliacao = case when coalesce(i.valor_avaliacao, 0) = 0 and coalesce(new.valor_avaliacao, 0) > 0 then new.valor_avaliacao else i.valor_avaliacao end,
    valor_minimo    = case when coalesce(i.valor_minimo, 0) = 0 and coalesce(new.lance_minimo, 0) > 0 then new.lance_minimo else i.valor_minimo end
   where i.id = new.imovel_id
     and ((coalesce(i.valor_avaliacao, 0) = 0 and coalesce(new.valor_avaliacao, 0) > 0)
       or (coalesce(i.valor_minimo, 0) = 0 and coalesce(new.lance_minimo, 0) > 0));

  if greatest(v_p1, v_p2) >= (now() at time zone 'America/Sao_Paulo')::date
     and coalesce(nullif(new.payload->>'texto', ''), new.texto_integral, '') !~*
         '(suspendo|determino a (imediata )?suspens[ãa]o|suspens[ãa]o (imediata|tempor[áa]ria|integral))[^.;]{0,60}(leil|pra[çc]a|hasta|preg[ãa]o|preg[õo]es)' then
    update public.imoveis_leilao i set
      data_leilao   = to_char(coalesce(v_p1, v_p2), 'YYYY-MM-DD'),
      data_leilao_2 = case when v_p2 > v_p1 then new.data_praca_2 end
     where i.id = new.imovel_id and i.ativo
       and i.data_leilao is null and i.data_leilao_2 is null and i.data_fim is null
       and coalesce(i.modalidade, '') !~* 'venda[_ -]?(direta|online)'
       and i.estado = new.imovel_uf
       and i.cidade_norm = public.norm_cidade(new.imovel_cidade);
  end if;
  return new;
end $$;

create or replace trigger trg_editais_propagar_valores
  after update of valor_avaliacao, lance_minimo, imovel_id, data_praca_1, data_praca_2 on public.editais_leilao
  for each row execute function public.editais_propagar_valores();
