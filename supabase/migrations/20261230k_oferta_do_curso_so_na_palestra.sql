-- 30/12 (dono): R$ 997 com os bônus só para quem participa da palestra semanal, até 48 horas depois. Os demais: R$ 1.497, sem bônus.
update public.produto_oferta_campanha set ativo = false where codigo = 'TURMA-PPA7D' or negociacao;

-- Oferta de uma palestra: abre na hora dela e fecha às 23h59 do segundo dia. O código tem uma parte sorteada (não fica no repositório).
create or replace function public.oferta_da_palestra(p_data timestamptz) returns text
language plpgsql security invoker set search_path to 'public' as $f$
declare v_cod text; v_dia date := (p_data at time zone 'America/Sao_Paulo')::date;
begin
  -- Regra de negócio aplicada aqui: produto.oferta_campanha
  select codigo into v_cod from produto_oferta_campanha where abre_em = p_data and codigo like 'TURMA-%' limit 1;
  if v_cod is not null then return v_cod; end if;
  v_cod := 'TURMA-' || to_char(v_dia, 'MMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
  insert into produto_oferta_campanha (codigo, produto_tipo, produto_id, preco, abre_em, fecha_em, ativo, descricao, garantia_dias, inclui, ficha_ia, negociacao)
  select v_cod, produto_tipo, produto_id, preco, p_data, ((v_dia + 3)::timestamp at time zone 'America/Sao_Paulo'), true,
         'Oferta da palestra de ' || to_char(v_dia, 'DD/MM') || ': de R$ 1.497 por R$ 997, com os 3 livros e todos os bônus, só para quem participou',
         garantia_dias, inclui, ficha_ia, false
    from produto_oferta_campanha where codigo = 'TURMA-PPA7D';
  if not found then raise exception 'oferta modelo TURMA-PPA7D não encontrada'; end if;
  return v_cod;
end $f$;

update public.produto_oferta_campanha set ficha_ia = $t$REGRA DA OFERTA: só para quem participou da palestra, até a data desta linha do catálogo. Diga o prazo ao falar do preço, uma vez, sem pressionar. Não invente outro prazo, vaga nem desconto.
PEDIU DESCONTO OU ACHOU CARO: diga que os R$ 997 já são a condição de quem participou da palestra; o preço normal é R$ 1.497, sem os bônus. Não existe valor menor, nem tirando os bônus.
COMO DIZER O PREÇO: "de R$ 1.497 por R$ 997", com a parcela do catálogo, o que vem junto em resumo e UMA pergunta no fim. Em até 4 frases curtas. Não descreva aula, dia, garantia nem limite do curso nessa resposta. Lista completa dos bônus e valores só se ela pedir.
O preço normal, R$ 1.497, é o do treinamento com 1 ano do Investidor Pro, sem bônus.
$t$ || substr(ficha_ia, strpos(ficha_ia, 'Bônus só desta turma'))
 where codigo = 'TURMA-PPA7D' and strpos(ficha_ia, 'Bônus só desta turma') > 0;
update public.produto_oferta_campanha set ficha_ia = replace(ficha_ia, 'Bônus só desta turma', 'Bônus só desta oferta') where codigo = 'TURMA-PPA7D';

do $d$ begin perform public.oferta_da_palestra('2027-01-05 23:00:00+00'); end $d$;

-- Diretrizes do Fred
update public.ia_diretrizes set regra = 'Treinamento: R$ 1.497, com 1 ano do Investidor Pro e sem bônus. A oferta especial com os bônus é só de quem participa da palestra, por 48 horas depois dela. Não há negociação nem outro desconto: se achar caro, mostre o ganho para o caso dela e convide para a palestra, se houver uma por vir; senão, apresente o Investidor Pro. Se a objeção for outra (medo, tempo, confiança), resolva essa antes.', porque = 'Dono, 30/12: a oferta é a mesma, mas só para quem participa da palestra semanal.' where id = 79;
update public.ia_diretrizes set regra = 'Havendo palestra marcada, conte que nela será feita uma oferta especial, só para quem participar. Não diga valor, desconto nem detalhe. Perguntou se espera ou compra agora: seja franco, vale participar antes de decidir. Não quer, não tem tempo ou não tem interesse: preço normal, sem bônus. Só não pode nesse dia: a palestra é semanal, pode ir numa próxima. Sem palestra marcada, não fale disso.' where id = 92;
update public.ia_diretrizes set regra = 'Quando o caminho da pessoa é aprender, recomende você mesmo o treinamento Pronto para Arrematar em 7 Dias, com o ganho para o caso dela. Se há palestra por vir e ela não recusou, convide para a palestra; sem palestra, ou se ela não quer ir, passe o link do curso, uma vez, terminando com uma pergunta. Não vale para quem recusou o curso, está com medo de golpe, tem perfil da Assessoria ou reunião marcada.' where id = 93;

update public.app_config set value = replace(replace(value::text,
  'JÁ PARTICIPOU em dezembro: não convide de novo.', 'JÁ PARTICIPOU em dezembro: não convide de novo; se ela quiser a oferta, pode participar outra vez.'),
  'sem valor nem detalhe. O curso segue à venda agora: não mande esperar.', 'sem valor nem detalhe; ela é só de quem participa. Não quer ou não pode ir: preço normal, sem bônus.')
 where key = 'wa_lancamentos';

update public.regra_negocio set descricao = replace(descricao, 'turma atual (TURMA-PPA7D) R$ 997 com 3 livros e todos os bônus, até o dono encerrar.',
  'oferta da palestra semanal (dono, 30/12) R$ 997 com 3 livros e todos os bônus, só para quem participa, até 23h59 do segundo dia (criar com oferta_da_palestra(data)); sem negociação de R$ 497.')
 where chave = 'produto.oferta_campanha';
