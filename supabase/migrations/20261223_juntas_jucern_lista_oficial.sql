-- 23/12/2026 — Lista OFICIAL da JUCERN (RN), indicada pela Secretaria Geral por e-mail em 23/12.
-- https://www.jucern.rn.gov.br/postagem/leiloeiros/ (atualizada em 06/08/2026): 28 leiloeiros, 10 marcados IRREGULAR.
-- O RN tinha 10 linhas, vindas do espelho da FENALEI; 9 estão na lista oficial. Aqui: (1) INSERT dos 19 que faltavam;
-- (2) situação corrigida de 3. Aprovado pelo dono em 23/12.
-- `situacao`: a página só marca as exceções; sem marca = ATIVO ('Sem ressalva na lista'). IRREGULAR = SUSPENSO, como nas
-- demais juntas. `site_origem`: 'junta' = publicado; 'email' = domínio do e-mail; 'busca' = o mesmo leiloeiro em outra junta.
-- Grafia: a JUCERN escreve "Alex William Hoppe" e "Tiago Tesseler Blecher"; ficou a das outras juntas, porque o recruzar
-- casa por nome. Idem Alessandra "Cristina" (BA e PB: Cristine), cujo site .com da lista não existe: vale o .com.br da BA.
-- Luciano Rabelo (CANCELADO) e Roberto Alexandre pai (SUSPENSO) já estavam fora de ATIVO: não mudam.
-- Contatos (e-mail/telefone) NÃO entram aqui: o repositório é público. Foram gravados direto no banco antes desta migração.

insert into public.leiloeiro_junta (uf, junta, matricula, nome, nome_norm, situacao, situacao_raw, site, site_origem, dominio, cidade, fonte_url)
select 'RN', 'JUCERN', v.matricula, v.nome, public.leiloeiro_chave(v.nome), v.situacao, v.situacao_raw,
       'https://' || v.dominio, v.site_origem, v.dominio, v.cidade, 'https://www.jucern.rn.gov.br/postagem/leiloeiros/'
from (values
  ('024/11','Francisco Doege Esteves Filho','ATIVO','Sem ressalva na lista','junta','lancecertoleiloes.com.br','Natal'),
  ('029/11','Filipe Pedro de Araújo','ATIVO','Sem ressalva na lista','junta','leiloesaraujo.com.br','Natal'),
  ('0112/16','Edeylson Peixoto Fidelis','ATIVO','Sem ressalva na lista','junta','fidelisleiloes.com.br','Natal'),
  ('64/2020','Celso Alves Cunha','CANCELADO','Irregular; cancelado por decisão judicial','busca','celsocunhaleiloes.com.br','Fortaleza'),
  ('028/2021','Alex Willian Hoppe','ATIVO','Sem ressalva na lista','email','hoppeleiloes.com.br','Canoinhas'),
  ('036/2021','Rudival Almeida Gomes Junior','ATIVO','Sem ressalva na lista','junta','rjleiloes.com.br','Salvador'),
  ('044/2021','Josecelli Kildare Fraga Gomes','SUSPENSO','Irregular','busca','kildareleiloes.com.br','Salvador'),
  ('031/21','Antônio Romero Ferreira da Silva','ATIVO','Sem ressalva na lista','junta','leiloescostaesilva.com.br','Natal'),
  ('133/21','Davi Borges de Aquino','SUSPENSO','Irregular','email','alfaleiloes.com','Natal'),
  ('066/22','Alessandra Cristine Aparecida de Carlos','ATIVO','Sem ressalva na lista','busca','alessandraleiloes.com.br','Campina Grande'),
  ('80/2022','Davi Eduardo Paulim','ATIVO','Sem ressalva na lista',null,null,'Mossoró'),
  ('052/23','Cyntia Araújo Diniz Nóbrega','SUSPENSO','Irregular',null,null,'Santa Luzia'),
  ('061/23','Tiago Tessler Blecher','SUSPENSO','Irregular','busca','webleiloes.com.br','Brasília'),
  ('02/24','Daniel Elias Garcia','ATIVO','Sem ressalva na lista','junta','danielgarcialeiloes.com.br','Criciúma'),
  ('74/24','Jussara Daniele de Medeiros','ATIVO','Sem ressalva na lista',null,null,'Natal'),
  ('119/24','Francisco Jonnathan Santos Freitas','SUSPENSO','Irregular','junta','nortenordesteleiloes.com.br','Fortaleza'),
  ('120/24','Georgia de Souza Castelo','ATIVO','Sem ressalva na lista','busca','montenegroleiloes.com.br','Fortaleza'),
  ('128/24','Renato Schlobach Moysés','ATIVO','Sem ressalva na lista','junta','rmoyses.com.br','São Paulo'),
  ('17/25','Samara Barbosa Araújo','ATIVO','Sem ressalva na lista','email','colossoleiloes.com.br','Parnamirim')
) v(matricula, nome, situacao, situacao_raw, site_origem, dominio, cidade)
on conflict (uf, matricula) do nothing;

update public.leiloeiro_junta
   set situacao = 'SUSPENSO', situacao_raw = 'Irregular', junta = 'JUCERN',
       fonte_url = 'https://www.jucern.rn.gov.br/postagem/leiloeiros/', coletado_em = now()
 where uf = 'RN' and matricula in ('020/00', '116/25');

-- Raphael não consta mais da lista oficial; o próprio nome vindo da FENALEI já dizia "REGISTRO SUSPENSO".
update public.leiloeiro_junta
   set nome = 'Raphael Queiroga Magliano', nome_norm = public.leiloeiro_chave('Raphael Queiroga Magliano'),
       situacao = 'SUSPENSO', situacao_raw = 'Registro suspenso (não recadastramento); fora da lista da JUCERN', coletado_em = now()
 where uf = 'RN' and matricula = '126/21';

-- nortenordesteleiloes.com.br (e cearaleiloes.com.br, que abre o mesmo site) é Francisco Freitas na plataforma LJUD, já coletada.
select public.leiloeiro_junta_recruzar(true, array(
  select distinct dominio from public.leiloeiro_junta where coletado_via like '%codigo%' and dominio is not null
  union select 'nortenordesteleiloes.com.br'));
