-- 16/12/2026 — Auditoria das juntas (pedido do dono: "havia leiloeiros no RS a que não estávamos conectados").
-- A lista RS de leiloeiro_junta veio do espelho da FENALEI (198 nomes, 24/10). A lista OFICIAL da JUCISRS
-- (planilha "Relação dos Leiloeiros", publicada em 03/12/2026 em jucisrs.rs.gov.br/leiloeiro) tem 391 matrículas,
-- 249 ATIVAS — 63 ativas não estavam na tabela. Quase todas são leiloeiros de outros estados também matriculados no RS
-- (Zuk, Mega, Web, Destak, LEJE...), mas também entraram nomes novos do RS.
-- Aqui: (1) INSERT das 63 ativas com junta 'JUCISRS' (site = domínio do e-mail profissional quando não é webmail,
-- site_origem='email' — é inferência, não dado publicado pela junta; 8 sem e-mail profissional receberam o site
-- por nome, site_origem='busca': Monzon (o site está na lista oficial da JUCIS-DF), Pagliarini, Sandor, Jeremy Wu,
-- Alegranzzi, Jonas e Lucas Moreira, Zuccalmaglio; e 3 corrigidos para o domínio real: nogari → nogarileiloes, dgleiloes → danielgarcialeiloes
-- (redireciona), vargasepintoleiloes.com → .com.br); (2) situação corrigida pela lista oficial em 6
-- matrículas. O coletado_status das linhas novas sai do leiloeiro_junta_recruzar(true) (o monitor-fontes-cron já roda
-- todo dia), chamado no fim.
-- Contatos (e-mail/telefone) NÃO entram aqui: o repositório é público; a tabela já tem RLS sem política.

insert into public.leiloeiro_junta (uf, junta, matricula, nome, situacao, situacao_raw, site, site_origem, dominio, cidade, fonte_url)
select v.uf, v.junta, v.matricula, v.nome, v.situacao, v.situacao_raw, v.site, v.site_origem, v.dominio, v.cidade,
       'https://admin.jucisrs.rs.gov.br/upload/arquivos/202612/03103608-relatorio-leiloeiros-site.xlsx'
from (values
  ('RS','JUCISRS','191','WENDEL MACHADO GARCIA','ATIVO','Ativo','https://wendelgarcia.com.br','email','wendelgarcia.com.br','Porto Alegre'),
  ('RS','JUCISRS','313','PAULO ALEXANDRE HEISLER','ATIVO','Ativo',null,null,null,'Canoas'),
  ('RS','JUCISRS','320','DENYS PYERRE DE OLIVEIRA','ATIVO','Ativo','https://leje.com.br','email','leje.com.br','Barueri'),
  ('RS','JUCISRS','395','JORGE FERLIN DALE NOGARI DOS SANTOS','ATIVO','Ativo','https://nogarileiloes.com.br','busca','nogarileiloes.com.br','Passo Fundo'),
  ('RS','JUCISRS','397','GERALDO VON ZUCCALMAGLIO','ATIVO','Ativo','https://zuccalmaglioleiloes.com.br','busca','zuccalmaglioleiloes.com.br','Porto Alegre'),
  ('RS','JUCISRS','403','RAFAEL CERETTA ALEGRANZZI','ATIVO','Ativo','https://alegranzzileiloes.com.br','email','alegranzzileiloes.com.br','Santo Ângelo'),
  ('RS','JUCISRS','404','DANIEL ELIAS GARCIA','ATIVO','Ativo','https://danielgarcialeiloes.com.br','busca','danielgarcialeiloes.com.br','Porto Alegre'),
  ('RS','JUCISRS','411','RUDIVAL ALMEIDA GOMES JUNIOR','ATIVO','Ativo','https://rjleiloes.com.br','email','rjleiloes.com.br','Salvador'),
  ('RS','JUCISRS','414','ODICLÉSIO JAISON STORCHIO','ATIVO','Ativo','https://oesteleiloes.com.br','email','oesteleiloes.com.br','Concórdia'),
  ('RS','JUCISRS','418','DAVI BORGES DE AQUINO','ATIVO','Ativo','https://alfaleiloes.com','email','alfaleiloes.com','Porto Alegre'),
  ('RS','JUCISRS','421','JOACIR MONZON POUEY','ATIVO','Ativo','https://monzonleiloes.com.br','busca','monzonleiloes.com.br','Quaraí'),
  ('RS','JUCISRS','438','EDUARDO SCHMITZ','ATIVO','Ativo','https://clicleiloes.com.br','email','clicleiloes.com.br','Porto Alegre'),
  ('RS','JUCISRS','439','MARCIANO MAURO PAGLIARINI','ATIVO','Ativo','https://pagliarinileiloes.com.br','busca','pagliarinileiloes.com.br','Nova Itaberaba'),
  ('RS','JUCISRS','441','ALEX WILLIAN HOPPE','ATIVO','Ativo','https://hoppeleiloes.com.br','email','hoppeleiloes.com.br','Canoinhas'),
  ('RS','JUCISRS','444','EDUARDO ABREU ALVES BARBOSA','ATIVO','Ativo','https://bestleiloes.com.br','email','bestleiloes.com.br','Florianópolis'),
  ('RS','JUCISRS','446','LUIZ EDUARDO GOMES','ATIVO','Ativo',null,null,null,'Ribeirão Preto'),
  ('RS','JUCISRS','451','TIAGO TESSLER BLECHER','ATIVO','Ativo','https://webleiloes.com.br','email','webleiloes.com.br','Brasília'),
  ('RS','JUCISRS','455','ALFIO CARLOS AFFONSO ZALLI NETO','ATIVO','Ativo','https://zallileiloes.com.br','email','zallileiloes.com.br','São Paulo'),
  ('RS','JUCISRS','456','FÁBIO MARLON MACHADO','ATIVO','Ativo','https://machadoleiloeiro.com.br','email','machadoleiloeiro.com.br','Maravilha'),
  ('RS','JUCISRS','459','MARCOS ROBERTO FRACASSO','ATIVO','Ativo',null,null,null,'Sananduva'),
  ('RS','JUCISRS','462','MARCUS VINICIUS YOSHIMI UEBARA','ATIVO','Ativo','https://destakleiloes.com.br','email','destakleiloes.com.br','São Paulo'),
  ('RS','JUCISRS','466','LETICIA DE ANDRADE VERRONE','ATIVO','Ativo',null,null,null,'São Paulo'),
  ('RS','JUCISRS','469','MURILO PAES LOPES LOURENÇO','ATIVO','Ativo','https://leilaobrasil.com.br','email','leilaobrasil.com.br','São Paulo'),
  ('RS','JUCISRS','470','TIAGO LOPES ALEGRANZZI','ATIVO','Ativo','https://alegranzzileiloes.com.br','busca','alegranzzileiloes.com.br','Santo Ângelo'),
  ('RS','JUCISRS','474','VANESSA GOELZER DE ARAÚJO VARGAS E PINTO','ATIVO','Ativo','https://vargasepintoleiloes.com.br','busca','vargasepintoleiloes.com.br','Maringá'),
  ('RS','JUCISRS','476','LUAN UBIALLI','ATIVO','Ativo','https://ubiallileiloes.com.br','email','ubiallileiloes.com.br','Criciuma'),
  ('RS','JUCISRS','477','RODOLFO DA ROSA SCHÖNTAG','ATIVO','Ativo','https://leiloeiropublico.com.br','email','leiloeiropublico.com.br','Florianópolis'),
  ('RS','JUCISRS','478','ANDRÉ LUIZ WUITSCHIK','ATIVO','Ativo','https://andreluizleiloes.com.br','email','andreluizleiloes.com.br','Prudentópolis'),
  ('RS','JUCISRS','479','VIVIANE TEIXEIRA PRATES HALLAL','ATIVO','Ativo',null,null,null,'Porto Alegre'),
  ('RS','JUCISRS','480','VICTOR ALBERTO SEVERINO FRAZÃO','ATIVO','Ativo','https://sfrazao.com.br','email','sfrazao.com.br','Barueri'),
  ('RS','JUCISRS','481','ELTON LUIZ SIMON','ATIVO','Ativo','https://simonleiloes.com.br','email','simonleiloes.com.br','Pato Branco'),
  ('RS','JUCISRS','483','EUCLIDES MARASCHI JUNIOR','ATIVO','Ativo','https://hastapublica.com.br','email','hastapublica.com.br','Porto Alegre'),
  ('RS','JUCISRS','485','RENAN SILVA SOUZA','ATIVO','Ativo','https://souzasilvaleiloes.com.br','email','souzasilvaleiloes.com.br','São Paulo'),
  ('RS','JUCISRS','486','FERNANDO CAETANO MOREIRA FILHO','ATIVO','Ativo','https://fernandoleiloeiro.com.br','email','fernandoleiloeiro.com.br','Contagem'),
  ('RS','JUCISRS','487','JONAS GABRIEL ANTUNES MOREIRA','ATIVO','Ativo','https://jonasleiloeiro.com.br','busca','jonasleiloeiro.com.br','Para de Minas'),
  ('RS','JUCISRS','488','LUCAS RAFAEL ANTUNES MOREIRA','ATIVO','Ativo','https://lucasleiloeiro.com.br','busca','lucasleiloeiro.com.br','Belo Horizonte'),
  ('RS','JUCISRS','489','DANIEL HAMOUI','ATIVO','Ativo','https://dhleiloes.com.br','email','dhleiloes.com.br','São Paulo'),
  ('RS','JUCISRS','490','LUIZ BARBOSA DE LIMA JUNIOR','ATIVO','Ativo',null,null,null,'Londrina'),
  ('RS','JUCISRS','491','CATIA FERNANDA ALIEVI TOPOROSKI','ATIVO','Ativo','https://topoleiloes.com.br','email','topoleiloes.com.br','Curitiba'),
  ('RS','JUCISRS','492','GUILHERME EDUARDO STUTZ TOPOROSKI','ATIVO','Ativo','https://topoleiloes.com.br','email','topoleiloes.com.br','Curitiba'),
  ('RS','JUCISRS','495','ANDERSON LUCHTENBERG','ATIVO','Ativo',null,null,null,'Itajaí'),
  ('RS','JUCISRS','502','SIDNEY BELARMINO FERREIRA JUNIOR','ATIVO','Ativo','https://sfleiloes.com.br','email','sfleiloes.com.br','Londrina'),
  ('RS','JUCISRS','503','ANDERSON DOUGLAS GALI FALLEIROS','ATIVO','Ativo','https://falleirosleiloes.com.br','email','falleirosleiloes.com.br','Balneário Camboriú'),
  ('RS','JUCISRS','504','RENATO SCHLOBACH MOYSES','ATIVO','Ativo','https://rmoyses.com.br','email','rmoyses.com.br','Guararema'),
  ('RS','JUCISRS','507','BRENO CESAR OLIVEIRA FARIAS','ATIVO','Ativo','https://brfleiloes.com.br','email','brfleiloes.com.br','Belo Horizonte'),
  ('RS','JUCISRS','508','HÉLCIO KRONBERG','ATIVO','Ativo','https://kronbergleiloes.com.br','email','kronbergleiloes.com.br','Passo Fundo'),
  ('RS','JUCISRS','511','THAIS CRISTINA KICH','ATIVO','Ativo','https://megaleiloes.com.br','email','megaleiloes.com.br','Florianópolis'),
  ('RS','JUCISRS','525','MOUZAR BASTON FILHO','ATIVO','Ativo','https://bastonleiloes.com.br','email','bastonleiloes.com.br','Franca'),
  ('RS','JUCISRS','526','CRISTIANE BORGUETTI MORAES LOPES','ATIVO','Ativo','https://lopesleiloes.com.br','email','lopesleiloes.com.br','Santo ANdré'),
  ('RS','JUCISRS','528','BRUNO AGNELLO PEGORARO','ATIVO','Ativo','https://pegoraroleiloes.com.br','email','pegoraroleiloes.com.br','Santo André'),
  ('RS','JUCISRS','529','MICHELE PACHECO DA ROSA SANDOR','ATIVO','Ativo','https://michelesandorleiloes.com.br','busca','michelesandorleiloes.com.br','Rio do Sul'),
  ('RS','JUCISRS','532','DIORGENES VALÉRIO JORGE','ATIVO','Ativo',null,null,null,'Rio do Sul'),
  ('RS','JUCISRS','533','JEREMY WU SANTIAGO DA COSTA E SILVA','ATIVO','Ativo','https://jeremyleiloes.com.br','busca','jeremyleiloes.com.br','Curitiba'),
  ('RS','JUCISRS','535','IRANI FLORES','ATIVO','Ativo','https://leilaobrasil.com.br','email','leilaobrasil.com.br','São Paulo'),
  ('RS','JUCISRS','537','ALINE SOUZA FLORES','ATIVO','Ativo','https://leilaobrasil.com.br','email','leilaobrasil.com.br','São Paulo'),
  ('RS','JUCISRS','538','GELSON BOURSCHIET','ATIVO','Ativo','https://shopleiloes.leilao.br','email','shopleiloes.leilao.br','Curitiba'),
  ('RS','JUCISRS','539','GIOVANA NORMA BÓLICO','ATIVO','Ativo','https://cmartillo.com.br','email','cmartillo.com.br','Balneário Camboriú'),
  ('RS','JUCISRS','540','RODRIGO SCHMITZ','ATIVO','Ativo','https://hleiloes.com','email','hleiloes.com','Balneário Camboriú'),
  ('RS','JUCISRS','543','TAMIRES DOS SANTOS DUARTE','ATIVO','Ativo','https://casaverdeleiloes.com.br','email','casaverdeleiloes.com.br','PANTANO GRANDE'),
  ('RS','JUCISRS','544','MAURICIO FERRARI DOS SANTOS','ATIVO','Ativo',null,null,null,'GRAVATAI'),
  ('RS','JUCISRS','545','ALESSANDRA CAVALCANTI ANTUNES','ATIVO','Ativo','https://portalzuk.com.br','email','portalzuk.com.br','Taboão da Serra'),
  ('RS','JUCISRS','546','THAIS SILVA MOREIRA DE SOUSA','ATIVO','Ativo','https://tmleiloes.com.br','email','tmleiloes.com.br','São Paulo'),
  ('RS','JUCISRS','547','RUBENS HENRIQUE DE CASTRO','ATIVO','Ativo','https://viamaquinas.com.br','email','viamaquinas.com.br','Balneário Camboriú')
) v(uf, junta, matricula, nome, situacao, situacao_raw, site, site_origem, dominio, cidade)
on conflict (uf, matricula) do nothing;

-- situação pela lista oficial (03/12/2026)
update public.leiloeiro_junta set situacao = 'ATIVO', situacao_raw = 'Ativo', coletado_em = now() where uf = 'RS' and matricula = '518' and situacao <> 'ATIVO';
update public.leiloeiro_junta set situacao = 'CANCELADO', situacao_raw = 'Cancelado por destituição', coletado_em = now() where uf = 'RS' and matricula = '277' and situacao <> 'CANCELADO';
update public.leiloeiro_junta set situacao = 'CANCELADO', situacao_raw = 'Cancelado a pedido', coletado_em = now() where uf = 'RS' and matricula in ('244', '383') and situacao <> 'CANCELADO';
update public.leiloeiro_junta set situacao = 'SUSPENSO', situacao_raw = 'Suspenso', coletado_em = now() where uf = 'RS' and matricula in ('17', '32') and situacao <> 'SUSPENSO';
