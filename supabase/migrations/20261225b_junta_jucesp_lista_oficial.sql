-- 25/12/2026 — JUCESP: primeira leitura da lista OFICIAL (consulta pública vre.jucesp.sp.gov.br/ConsultasLeiloeiroTradutor, sem
-- filtro = 1.196 registros). Até aqui SP vinha do espelho da FENALEI: faltavam 103 leiloeiros e 38 situações estavam defasadas.
-- Não entram os exonerados/destituídos/falecidos que nunca tivemos. "Atuante Irregular" = SUSPENSO, como nas outras juntas (20261223b).
-- Formato: matrícula|nome|situação|situação na lista|domínio|origem do domínio. Contatos ficam fora: o repositório é público.
insert into public.leiloeiro_junta (uf, junta, matricula, nome, nome_norm, situacao, situacao_raw, site, site_origem, dominio, fonte_url)
select 'SP', 'JUCESP', a[1], a[2], public.leiloeiro_chave(a[2]), case a[3] when 'A' then 'ATIVO' else 'SUSPENSO' end, a[4],
       'https://' || nullif(a[5],''), case a[6] when 'j' then 'junta' when 'e' then 'email' end, nullif(a[5],''),
       'https://vre.jucesp.sp.gov.br/ConsultasLeiloeiroTradutor'
  from (select string_to_array(x,'|') a from regexp_split_to_table($L$241|ANTONIO CARLOS CELSO SANTOS FRAZAO|A|Atuante Regular||
257|JOSE MANOEL BOTANA IGLESIAS|S|Atuante Irregular||
384|ARNOLD STRASS|A|Atuante Regular|savoyleiloes.com.br|e
640|GUSTAVO MORETTO GUIMARAES DE OLIVEIRA|A|Atuante Regular|gustavomorettoleiloeiro.com.br|e
661|CRISTIANE BORGUETTI MORAES LOPES|A|Atuante Regular|lopesleiloes.com.br|e
723|TATIANA PAULA ZANI DE SOUSA|A|Atuante Regular||
732|RODRIGO APARECIDO RIGOLON DA SILVA|A|Atuante Regular|rigolonleiloes.com.br|e
744|DORA PLAT|A|Atuante Regular|portalzuk.com.br|j
786|DENYS PYERRE DE OLIVEIRA|A|Atuante Regular|leje.com.br|e
792|IRANI FLORES|A|Atuante Regular|leilaobrasil.com.br|e
893|MARIANGELA BELLISSIMO UEBARA|A|Atuante Regular|destakleiloes.com.br|e
960|PHILLIPE SANTOS INIGUEZ OMELLA|A|Atuante Regular||
1050|THAIS SILVA MOREIRA DE SOUSA|A|Atuante Regular|tmleiloes.com.br|e
1059|SILVIA DE CASTRO MARQUES|A|Atuante Regular|silvialeiloes.com.br|e
1061|GIORDANO BRUNO COAN AMADOR|A|Atuante Regular|giordanoleiloes.com.br|j
1070|DAVI BORGES DE AQUINO|A|Atuante Regular|alfaleiloes.com|e
1076|RENAN SOUZA SILVA|A|Atuante Regular|silvaleiloes.com.br|j
1083|ANDERSON LOPES DE PAULA|A|Atuante Regular|e-leiloes.com.br|e
1085|MURILO PAES LOPES LOURENÇO|A|Atuante Regular|leilaobrasil.com.br|e
1098|TIAGO TESSLER BLECHER|A|Atuante Regular|webleiloes.com.br|e
1099|FABIO PRANDO FAGUNDES GÓES|S|Atuante Irregular||
1125|DANIEL MELO CRUZ|A|Atuante Regular|grupolance.com.br|e
1202|JANAINA DA SILVA VISPO|A|Atuante Regular|rocketleiloes.com.br|e
1155|RENNAN DE SOUZA MENEGON|A|Atuante Regular||
1179|LUCAS RAFAEL ANTUNES MOREIRA|A|Atuante Regular||
1204|CIBELLE SIMONETTI SALES|A|Atuante Regular|rocketleiloes.com.br|e
1113|RENAN AUGUSTO FERNANDES GUIMARÃES|A|Atuante Regular||
1145|DANIEL OLIVEIRA JUNIOR|A|Atuante Regular|doleiloes.com.br|j
1166|JORGE FERLIN DALE NOGARI DOS SANTOS|A|Atuante Regular|nogari.com.br|e
1146|DANIEL ELIAS GARCIA|A|Atuante Regular|danielgarcialeiloes.com.br|j
1197|ERICK SOARES TELES|A|Atuante Regular|institucional.jucesp.sp.gov.br|j
1552|RODOLFO DA ROSA SCHONTAG|A|Atuante Regular|leiloeiropublico.com.br|j
1289|ÁLVARO SÉRGIO FUZO|A|Atuante Regular||
1315|GUILHERME EDUARDO STUTZ TOPOROSKI|A|Atuante Regular|topoleiloes.com.br|e
1427|CATIA FERNANDA ALIEVI TOPOROSKI|A|Atuante Regular|topoleiloes.com.br|e
1440|DANIEL REBOUÇO DA SILVA|A|Atuante Regular||
1512|LILIAMAR FÁTIMA PARMEGGIANI PESTANA MARQUES GOMES|A|Atuante Regular|pestanaleiloes.com.br|e
1137|WESLEY OLIVEIRA ASCANIO|A|Atuante Regular||
1475|ALEX WILLIAN HOPPE|A|Atuante Regular|hoppeleiloes.com.br|e
1314|FABIANA GOLDHAR RAICHER|A|Atuante Regular||
1375|VIRIATO DOMINGUES CRAVO|A|Atuante Regular|cravoleiloes.com.br|e
1436|RAFAEL CISNEIRO RODRIGUES|A|Atuante Regular||
1363|LUIZ RAFAEL LEMUCHI DE LIMA|A|Atuante Regular||
1519|DIOGO MATTOS DIAS MARTINS|A|Atuante Regular||
1574|RODRIGO SCHMITZ|A|Atuante Regular|hleiloes.com|e
1604|MAGALI PERALTA|A|Atuante Regular||
1358|ORLANDO ARAÚJO DOS SANTOS|A|Atuante Regular|oaleiloes.com.br|e
1493|RENNAN PARMEGGIANI DALL ASTRA|A|Atuante Regular|pestanaleiloes.com.br|e
1419|RENATO GRACIE|A|Atuante Regular|gracieleiloes.com.br|e
1431|THAIS COSTA BASTOS TEIXEIRA|A|Atuante Regular|leiloesjudiciaismg.com.br|e
1414|JOABE BALBINO DA SILVA|A|Atuante Regular|globalleiloeiros.com.br|e
1430|MARCIANO AGUIAR CARNEIRO|A|Atuante Regular||
1481|ANA CLAUDIA BLASCZYK|A|Atuante Regular|planaltoleiloes.com.br|e
1382|HELTON ROGÉRIO VERRI VENTRILHO|A|Atuante Regular|verrileiloes.com.br|e
1473|SANDRA DE FATIMA SANTOS|A|Atuante Regular||
1248|JONAS GABRIEL ANTUNES MOREIRA|A|Atuante Regular||
1297|EDUARDO SCHMITZ|A|Atuante Regular|clicleiloes.com.br|e
1331|EDUARDO ABREU ALVES BARBOSA|A|Atuante Regular|bestleiloes.com.br|e
1599|PEDRO HENRIQUE SILVA MOREIRA DE SOUSA|A|Atuante Regular||
1583|PAULO CÉZAR ROCHA TEIXEIRA|A|Atuante Regular|leiloesjudiciaisbahia.com.br|e
1577|IGOR ALEXANDRE DE SOUZA SILVA|A|Atuante Regular|desouzaleiloes.com.br|e
1444|CATIELE BORGES LEFFA|A|Atuante Regular|leffaleiloes.com.br|e
1492|DANILO RODRIGUES BRAGA|A|Atuante Regular||
1338|LUCAS EDUARDO DALCANALE|A|Atuante Regular|dalcanaleleiloes.com.br|e
1515|CECILIA DELZEIR SOBRINHO|A|Atuante Regular|ceciliadelzeirleiloes.com.br|e
1521|CONRADO AUGUSTO CARVALHO DE MAGALHÃES|A|Atuante Regular|magalhaesleiloes.com.br|e
1236|JAQUELINE VIEIRA DE AMORIM|A|Atuante Regular||
1511|MARIA FILOMENA PLANAS SERRANO|A|Atuante Regular|leiloesmariafilomena.com.br|e
1328|ANGELA SARAIVA PORTES SOUZA|A|Atuante Regular|saraivaleiloes.com.br|e
1466|BRENO LOPES|A|Atuante Regular|brenolopesleiloes.com.br|j
1468|FABIO MARLON MACHADO|A|Atuante Regular|machadoleiloeiro.com.br|e
1601|BEATRIZ PIVA GOMES SALES|A|Atuante Regular|rocketleiloes.com.br|e
1464|FRANCISCO JONNATHAN SANTOS FREITAS|A|Atuante Regular|franciscofreitasleiloes.com.br|e
1479|LUTHERO CAIXETA BARBOSA JUNIOR|A|Atuante Regular|lutheroleiloes.com.br|e
1279|JUSSIARA SANTOS ERMANO SUKIENNIK|A|Atuante Regular|jussiaraleiloes.com|e
1435|ARTHUR FERREIRA NUNES|A|Atuante Regular|nordesteleiloes.com|e
1305|CONCEIÇÃO MARIA FIXER|A|Atuante Regular|mariafixerleiloes.com.br|e
1603|PAULO ARTHUR SILVIO LOBO LISBOA|A|Atuante Regular||
1264|ALESSANDRO DE ASSIS TEIXEIRA|A|Atuante Regular|leiloesjudiciaismg.com.br|e
1393|LUIZ BARBOSA DE LIMA JUNIOR|A|Atuante Regular|yamil.com|e
1259|HELCIO KRONBERG|A|Atuante Regular|kronbergleiloes.com.br|e
1281|FERNANDA DE MELLO FRANCO|A|Atuante Regular|francoleiloes.com.br|j
1308|PAULO MARCELO SILVA ALMEIDA|A|Atuante Regular||
1571|JOÃO VITOR MARTINS FERREIRA|A|Atuante Regular|jmfleiloes.com.br|e
1584|JOÃO EMÍLIO DE OLIVEIRA FILHO|A|Atuante Regular|joaoemilio.com.br|e
1531|DEYVISON DANILO REIS MARTINS|S|Atuante Irregular|vianaleiloes.com.br|e
1469|LEONICE FIXER|A|Atuante Regular|capitalvalorleiloes.com.br|e
1564|GELSON BOURSCHIET|A|Atuante Regular|gelsonleiloes.com.br|e
1588|LEONARDO SCHULMANN|A|Atuante Regular||
1605|RICARDO GIMENES CAMARGO ORTIZ|A|Atuante Regular||
1545|LAIZA MACHADO DE OLIVEIRA ADRI|A|Atuante Regular|adrileiloes.com.br|e
1392|SIDNEY BELARMINO FERREIRA JUNIOR|A|Atuante Regular|sfleiloes.com.br|e
1539|LUCIANO MARANGONI|A|Atuante Regular|marangonileiloes.com.br|e
1247|FERNANDO CAETANO MOREIRA FILHO|A|Atuante Regular|fernandoleiloeiro.com.br|e
1602|RAFAELA CAPRUCHO CARDOSO|A|Atuante Regular||
1598|BRUNO DUARTE ARAÚJO DOS SANTOS|A|Atuante Regular|oaleiloes.com.br|e
1294|LEVY DOS SANTOS MORAES FILHO|A|Atuante Regular|leiloessantosmoraes.com.br|j
1429|CAMILLA CORREIA VECCHI AGUIAR|A|Atuante Regular||
1558|CAIO MARCOS CAMPOS CALDEIRA|A|Atuante Regular||
1600|JOSE CARLOS DE ARAÚJO|A|Atuante Regular||
1291|GEORGIA DE SOUZA CASTELO|A|Atuante Regular|montenegroleiloes.com.br|e
1280|FABIO GONÇALVES BARBOSA|A|Atuante Regular|fabiobarbosaleiloes.com.br|e
1424|PIETRANGELO ROSALEM|S|Atuante Irregular||$L$, E'\n') x) l
on conflict (uf, matricula) do nothing;

update public.leiloeiro_junta t
   set situacao = case a[2] when 'A' then 'ATIVO' when 'S' then 'SUSPENSO' else 'CANCELADO' end, situacao_raw = a[3]
  from (select string_to_array(x,'|') a from regexp_split_to_table($L$547|S|Suspenso
496|S|Atuante Irregular
506|S|Atuante Irregular
636|S|Suspenso
704|S|Atuante Irregular
763|C|Exonerado
818|S|Atuante Irregular
952|S|Atuante Irregular
984|S|Atuante Irregular
1027|S|Atuante Irregular
1095|S|Atuante Irregular
1109|C|Exonerado
1152|C|Destituído
1186|S|Atuante Irregular
1183|S|Atuante Irregular
1205|S|Atuante Irregular
1423|S|Atuante Irregular
1441|S|Atuante Irregular
1532|S|Atuante Irregular
1426|C|Destituído
1362|S|Atuante Irregular
1507|C|Exonerado
1559|C|Exonerado
1394|S|Atuante Irregular
1418|C|Exonerado
1262|S|Atuante Irregular
1277|S|Suspenso
1301|S|Atuante Irregular
1261|S|Atuante Irregular
1327|S|Suspenso
1371|S|Atuante Irregular
1100|C|Falecido
1311|S|Atuante Irregular
1585|C|Exonerado
1528|S|Atuante Irregular
1239|S|Atuante Irregular
1543|S|Atuante Irregular
1347|S|Atuante Irregular$L$, E'\n') x) l
 where t.uf = 'SP' and t.matricula = a[1];

update public.leiloeiro_junta t set nome = v.nome, nome_norm = public.leiloeiro_chave(v.nome)
  from (values ('1086','VICENTE DE PAULO ALBUQUERQUE COSTA FILHO'), ('1189','IZABELLA MELO FERREIRA PRAES'), ('1190','RAFAELA MELO FERREIRA MARZANO'), ('1237','MARY FRANCINE AMARAL DA SILVA'), ('1401','BRUNO RENAN DA SILVA PINHEIRO'), ('1438','GABRIEL ROTA GOTZ GUIMARÃES'), ('985','OCTAVIO DE AZEVEDO MARQUES DA ROCHA E SILVA')) v(matricula,nome)
 where t.uf = 'SP' and t.matricula = v.matricula;

-- Os 2 do espelho sem matrícula são os nº 669 e 766 da lista oficial, ambos exonerados.
update public.leiloeiro_junta set situacao = 'CANCELADO', situacao_raw = 'Exonerado'
 where uf = 'SP' and matricula in ('fenalei:3102','fenalei:9');

-- Todos os que estão na lista oficial passam a apontar para ela.
update public.leiloeiro_junta set junta = 'JUCESP', fonte_url = 'https://vre.jucesp.sp.gov.br/ConsultasLeiloeiroTradutor', coletado_em = now()
 where uf = 'SP' and matricula ~ '^[0-9]+$';

select public.leiloeiro_junta_recruzar(true, array(
  select distinct dominio from public.leiloeiro_junta where coletado_via like '%codigo%' and dominio is not null));
