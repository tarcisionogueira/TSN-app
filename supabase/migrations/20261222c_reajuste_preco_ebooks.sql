-- 22/12 (dono): reajuste dos livros digitais. Lucre e O Lance 29,90 -> 49,90; Leilões Caixa 14,90 -> 39,90.
-- O kit da PPA7D continua a R$ 997; muda o valor dos 3 livros (139,70) e o total anunciado (4.020,70) na ficha da IA.
do $$
declare n int; v_ficha text;
begin
  update public.ebooks_admin set preco = 49.90
   where id in ('8d5b67de-b451-43aa-9c8d-7480dc02599d', '5c78ab35-9810-48b2-8801-16d50bc94f50');
  get diagnostics n = row_count;
  if n <> 2 then raise exception 'esperava 2 livros a 49,90, achei %', n; end if;
  update public.ebooks_admin set preco = 39.90 where id = '619871ee-d8a6-483c-a08e-193aa53ab295';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'livro da Caixa nao encontrado'; end if;
  select replace(replace(ficha_ia, 'R$ 74,70', 'R$ 139,70'), 'R$ 3.955,70', 'R$ 4.020,70') into v_ficha
    from public.cursos_admin where id = '76a935f1-6a1c-4d87-bc20-33b1699db330';
  if v_ficha is null or position('R$ 139,70' in v_ficha) = 0 or position('R$ 4.020,70' in v_ficha) = 0 then
    raise exception 'ficha_ia sem os valores esperados, nada mudou';
  end if;
  update public.cursos_admin set ficha_ia = v_ficha where id = '76a935f1-6a1c-4d87-bc20-33b1699db330';
end $$;
