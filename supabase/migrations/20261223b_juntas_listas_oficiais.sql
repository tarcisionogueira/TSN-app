-- 23/12/2026 — Listas OFICIAIS de 24 juntas comerciais lidas em 23/12 (pedido do dono: "atualizar o cadastro com as listas que abrirem").
-- Até aqui 14 estados vinham do espelho da FENALEI, incompleto. Aqui: (1) INSERT dos 611 que faltavam; (2) 79 situações corrigidas;
-- (3) nomes errados. Detalhe, exceções e quem sumiu das listas: docs/AUDITORIA_JUNTAS_2026-12-16.md, seção 8.
-- Formato: uf|matrícula|nome|situação (A ativo, S suspenso/irregular/licenciado, C cancelado, O inativo)|domínio|origem do domínio
-- (j publicado pela junta, e domínio do e-mail, b o mesmo leiloeiro em outra junta).
-- 'posse:AAAA-MM-DD' = a junta (AC) não publica a matrícula; '(repetida)' = a junta publica o mesmo número para duas pessoas.
-- ES e BA publicam lista antiga (jun e ago/2026): não corrigem situação. Contatos ficam só no banco: o repositório é público.

with j(uf,junta,url) as (values
  ('AC','JUCEAC','https://juceac.ac.gov.br/leiloeiro/'),('AL','JUCEAL','https://www.juceal.al.gov.br/servicos/leiloeiros'),
  ('AM','JUCEA','https://www.jucea.am.gov.br/leiloeiros/'),('AP','JUCAP','https://jucap.portal.ap.gov.br/pagina/informacoes/leiloleiros'),
  ('CE','JUCEC','https://www.ce.gov.br/jucec/leiloeiros/'),('DF','JUCIS-DF','https://jucis.df.gov.br/leiloeiros1'),
  ('ES','JUCEES','https://leiloeiros.jucees.es.gov.br/leiloeiros.html'),('GO','JUCEG','https://goias.gov.br/juceg/leiloeiros/'),
  ('MA','JUCEMA','https://www.ma.gov.br/jucema/page/d5d91f2b-95a6-4b84-9fe8-e66fda7e70eb/leiloeiros-publicos'),
  ('MG','JUCEMG','https://jucemg.mg.gov.br/pagina/140/leiloeiros-ordem-alfabetica'),('MS','JUCEMS','https://www.jucems.ms.gov.br/informativo/controles-especiais/'),
  ('MT','JUCEMAT','https://www.jucemat.mt.gov.br/leiloeiros'),('PA','JUCEPA','https://www.jucepa.pa.gov.br/node/171'),
  ('PB','JUCEP','https://jucep.pb.gov.br/contatos/leiloeiros/leiloeiros'),('PI','JUCEPI','https://portal.pi.gov.br/jucepi/leiloeiro-oficial/'),
  ('PR','JUCEPAR','https://www.juntacomercial.pr.gov.br/Pagina/LEILOEIROS-OFICIAIS'),('RJ','JUCERJA','https://www.jucerja.rj.gov.br/AuxiliaresComercio/LeiloeirosLista'),
  ('RO','JUCER','https://rondonia.ro.gov.br/jucer/lista-de-leiloeiros-oficiais/'),('RR','JUCERR','https://jucerr.rr.gov.br/leiloeiros/'),
  ('SC','JUCESC','https://leiloeiros.jucesc.sc.gov.br/site/index.php'),('SE','JUCESE','https://jucese.se.gov.br/leiloeiros/'),
  ('TO','JUCETINS','https://www.to.gov.br/jucetins/leiloeiros/152aezl6blm0'),('PE','JUCEPE','https://portal.jucepe.pe.gov.br/leiloeiros'))
insert into public.leiloeiro_junta (uf, junta, matricula, nome, nome_norm, situacao, situacao_raw, site, site_origem, dominio, fonte_url)
select a[1], j.junta, a[2], a[3], public.leiloeiro_chave(a[3]),
       case a[4] when 'A' then 'ATIVO' when 'S' then 'SUSPENSO' when 'C' then 'CANCELADO' else 'OUTRO' end,
       case a[4] when 'A' then case when a[1] in ('AC','AP','CE','MG') then 'Sem ressalva na lista' else 'Regular' end
                 when 'S' then 'Irregular/suspenso na lista' when 'C' then 'Cancelado na lista' else 'Inativo' end,
       'https://' || nullif(a[5],''), case a[6] when 'j' then 'junta' when 'e' then 'email' when 'b' then 'busca' end, nullif(a[5],''), j.url
  from (select string_to_array(x,'|') a from regexp_split_to_table($L$AC|001|JUCÉLIA ARAÚJO DA SILVA|C||
AC|002|ROBERTO ALVES DE SÁ|C||
AC|06|ALEX WILLIAN HOPPE|A|hoppeleiloes.com.br|b
AC|posse:2021-02-08|JOSECELLI KILDARE FRAGA GOMES|C|kildareleiloes.com.br|b
AC|08|MARIANA GOUVEA LESSA|A|vipleiloes.com.br|b
AC|11|VLADMIR OLIANI|A|leiloesaguiar.com.br|b
AC|12|JHONNYS DE ARAÚJO M. FILHO|C||
AC|13|VERA LÚCIA AGUIAR DE SOUSA|S|leiloesaguiar.com.br|j
AC|14|DANIEL ELIAS GARCIA|A|danielgarcialeiloes.com.br|b
AC|posse:2022-03-18|PATRICIA P. GROCOSKI COSTA|C||
AC|posse:2022-07-20|TIAGO TESSLER BLECHER|C|webleiloes.com.br|b
AC|17|EVANILDE AQUINO PIMENTEL|S|lancevip.com.br|b
AC|18|WESLEY SILVA RAMOS|A|wrleiloes.com.br|b
AC|posse:2024-02-29|VERA MARIA AGUIAR DE SOUSA|S|leiloesaguiar.com.br|j
AC|posse:2024-06-26|FELIPE CEZAR SOUSA E SILVA|S||
AC|23|JÚNIOR CÉSAR DA SILVA|A|jsilvaleiloes.com.br|b
AC|24|THAÍS COSTA BASTOS TEIXEIRA|A|leiloesjudiciaismg.com.br|b
AC|25|SANDRO DE OLIVEIRA|A|norteleiloes.com.br|b
AC|26|FERNANDO CAETANO MOREIRA FILHO|A|fernandoleiloeiro.com.br|b
AC|27|JONAS GABRIEL ANTUNES MOREIRA|A|mgl.com.br|b
AC|28|LUCAS RAFAEL ANTUNES MOREIRA|A|lucasleiloeiro.com.br|b
AC|posse:2024-09-30|EDUARDO SCHMITZ|C|clicleiloes.com.br|b
AL|006|OSMAN SOBRAL E SILVA|A|leiloesfreire.com.br|j
AL|016|ADILSON BENTO DE ARAÚJO|A|abaleiloes.com.br|j
AL|018/2018|CRISTIANE BARROS DA MOTA BALBINO|A|lancecertoleiloes.com.br|j
AL|01/2021|ALEX WILLIAN HOPPE|A|hoppeleiloes.com.br|j
AL|01/2022|DANIEL ELIAS GARCIA|A|danielgarcialeiloes.com.br|j
AL|02/2023|DIOGO MATTOS DIAS MARTINS|A|inovaleilao.com.br|j
AL|01/2024|EDUARDO SCHMITZ|C|clicleiloes.com.br|j
AL|02/2024|FRANCISCO JONNATHAN SANTOS FREITAS|A|franciscofreitasleiloes.com.br|j
AL|04/2024|FERNANDO CAETANO MOREIRA FILHO|A|mgl.com.br|j
AL|05/2024|LUCAS RAFAEL ANTUNES MOREIRA|A|mgl.com.br|j
AL|03/2024|JONAS GABRIEL ANTUNES MOREIRA|A|mgl.com.br|j
AL|060125|DENYS PYERRE DE OLIVEIRA|A|leje.com.br|j
AL|210525|IRANI FLORES|A|leilaobrasil.com.br|j
AL|100625|MURILO GONÇALVES RAMOS|A|mgrleiloes.com.br|j
AL|170725|LAIZA MACHADO DE OLIVEIRA ADRI|S|adrileiloes.com.br|j
AL|140825|ADELANE PEDROZO FERREIRA|A|adelanepedrozoleiloes.com.br|j
AL|090126|ARTHUR FERREIRA NUNES|A|nordesteleiloes.com.br|j
AL|200226|IVANA MONTENEGRO CASTELO BRANCO ROCHA|A|patiorochaleiloes.com.br|j
AL|250626|ANNA KAROLINE SANTOS DO AMARAL|A|focoleiloes.com.br|j
AM|009/2007|HUGO MOREIRA PIMENTA|A|leilaomanaus.lel.br|j
AM|011/2009|WESLEY SILVA RAMOS|A|wrleiloes.com.br|j
AM|012/2009|LUIZ DE CHIRICO JÚNIOR|A|leiloesdonorte.com.br|j
AM|017/2012|FELIPE GUIMARÃES CARRIJO|A|leilo.com.br|j
AM|018/2015|BRIAN GALVÃO FROTA|A|amazonasleiloes.com.br|j
AM|020/2020|SANDRO DE OLIVEIRA|A|norteleiloes.com.br|e
AM|022/2020|DEONIZIA KIRATCH|A|deonizialeiloes.com.br|j
AM|023/2020|ALEX WILLIAN HOPPE|A|hoppeleiloes.com.br|j
AM|26/2021|CESAR AUGUSTO BAGATINI|S|federalleiloes.com|j
AM|28/2020|DANIEL ELIAS GARCIA|A|dgleiloes.com.br|e
AM|29/2022|PATRÍCIA PIMENTEL GROCOSKI COSTA|S|pimentelleiloes.com.br|j
AM|30/2019|TIAGO TESSLER BLECHER|C|webleiloes.com.br|j
AM|31/2023|DAVI BORGES DE AQUINO|A|alfaleiloes.com|j
AM|06/2017|THAIS SILVA MOREIRA DE SOUZA|A|tmleiloes.com.br|j
AM|39/2024|LUCAS RAFAEL ANTUNES MOREIRA|A|lucasleiloeiro.com.br|b
AM|36/2024|FERNANDO CAETANO MOREIRA FILHO|A|fernandoleiloeiro.com.br|e
AM|34/2024|RENAN SOUZA SILVA|A|souzasilvaleiloes.com.br|e
AM|37/2024|JONAS GABRIEL ANTUNES MOREIRA|A|mgl.com.br|b
AM|35|JOSE ROBERTO NEVES AMORIM|S|d1lance.com|b
AM|47/2025|IRANI FLORES|S|leilaobrasil.com.br|e
AM|48/2025|PAULO CESAR AGOSTINHO|A|agostinholeiloes.com.br|e
AM|50/2025|LEONARDO VIEIRA AMARAL|A|leilaonet.com.br|e
AM|54/2026|TATIANA PAULA ZANI DE SOUSA|A|liderleiloes.com.br|e
AM|55/2026|HELCIO KRONBERG|A|kronbergleiloes.com.br|e
AM|56/2026|IVON JOSE LO BIANCO MEZA|A||
AP|15/2021|Daniel Elias Garcia|A|dgleiloes.com.br|e
AP|24/2025|Luciano Marangoni|A|marangonileiloes.com.br|e
AP|12/2021|Hugo Moreira Pimenta|A|moreirapimenta.lel.br|e
AP|13/2021|Alex Willian Hoppe|A|hoppeleiloes.com.br|e
AP|10/2021|Rafael Galvani Ferreira|A|galvanileiloes.com.br|e
AP|16/2022|Wesley Silva Ramos|A|wrleiloes.com.br|b
AP|14/2021|Sandro de Oliveira|A|norteleiloes.com.br|e
AP|18/2022|Henrique Reis de Oliveira Borba|A||
AP|28/2025|Daniel Ribas Rosa Frahm|A|drrleiloes.com.br|e
AP|23/2024|Fernando Caetano Moreira Filho|A|fernandoleiloeiro.com.br|e
AP|21/2024|Jonas Gabriel Antunes Moreira|A|mgl.com.br|b
AP|22/2024|Lucas Rafael Antunes Moreira|A|lucasleiloeiro.com.br|b
CE|17|Willian Augusto Ferreira de Araújo|A|norteleiloes.com.br|j
CE|29|Denys Pyerre de Oliveira|A|leje.com.br|j
CE|31|Érico Sobral Soares|A|vipleiloes.com.br|e
CE|33|Hugo Moreira Pimenta|A|moreirapimenta.bl.br|e
CE|36|Eduardo Vinicius Fleury Lôbo|A|leilomaster.com.br|e
CE|40|Josecelli Kildare Fraga Gomes|A|vipleiloes.com.br|e
CE|41|Rudival Almeida Gomes Júnior|A|vipleiloes.com.br|e
CE|43|Daniel Elias Garcia|A|danielgarcialeiloes.com.br|j
CE|44|Davi Borges de Aquino|A|alfaleiloes.com|e
CE|45|Marcelo Valland|A|pactoleiloes.com.br|e
CE|47|Luiz Eduardo Gomes|A||
CE|48|Carlos Augusto Ribeiro Lima|A|infinityleiloes.com.br|e
CE|51|Gustavo Moretto Guimarães de Oliveira|A|gustavomorettoleiloeiro.com.br|j
CE|52|Jonas Gabriel Antunes Moreira|A|mgl.com.br|b
CE|53|Fernando Caetano Moreira Filho|A|fernandoleiloeiro.com.br|e
CE|55|Lucas Rafael Antunes Moreira|A|lucasleiloeiro.com.br|b
CE|56|FILIPE PEDRO DE ARAÚJO|A|leiloesaraujo.com.br|b
CE|57|Marco Túlio Montenegro Cavalcanti Dias|A|lancecertoleiloes.com.br|e
CE|58|Renato Schlobach Moyses|A|rmoyses.com.br|e
CE|59|Daniel Melo Cruz|A|grupolance.com.br|e
CE|61|Fabio Prando Fagundes Goes|A|apiceleiloes.com|b
CE|63|Guilherme Lopes de Souza|A|leilominas.com.br|b
CE|65|Irani Flores|A|leilaobrasil.com.br|e
CE|66|Rodrigo Aparecido Rigolon da Silva|A|rigolonleiloes.com.br|e
CE|69|Maurício José de Sousa Costa|A|mjleiloes.com.br|j
CE|71|Arthur Ferreira Nunes|A|arthurnunes.leilao.br|j
CE|73|Paulo Marcelo Silva Almeida|A|upleilao.com.br|j
CE|74|Ivana Montenegro Castelo Branco Rocha|A|patiorochaleiloes.com.br|j
CE|76|Murilo Gonçalves Ramos|A|mgrleiloes.com.br|j
CE|80|Aline Souza Flores|A|leilaobrasil.com.br|j
CE|81|Amanda Priscila Pena Crepaldi|A|elance.com.br|e
DF|27|RAILDA MARIA LAGO COSTA|S|raildacosta.com.br|j
DF|31|JORGE FRANCISCO|C|jfleiloes.com.br|j
DF|37|JOSÉ LUIZ PEREIRA VIZEU|A|flexleiloes.com.br|j
DF|41|JOSÉ CARLOS LOPES DE CARVALHO|C|jcleiloeiro.com.br|j
DF|45|PAULO SETSUO NAKAKOGUE|C|psnleiloes.com.br|j
DF|50|LUIZ UBIRATÃ DE CARVALHO|A|luizleiloes.com.br|j
DF|56|JUSSIARA SANTOS ERMANO SUKIENNIK|A|jussiaraleiloes.com|j
DF|70|MÁRCIA ROZANA GONÇALVES|C||
DF|78|CARLOS AUGUSTO RIBEIRO LIMA|A|infinityleiloes.com.br|e
DF|85|DENYS PYERRE DE OLIVEIRA|A|leje.com.br|j
DF|86|ANTONIO HISSAO SATO JÚNIOR|A|satoleiloes.com.br|j
DF|88|ORLANDO ARAÚJO DOS SANTOS|A|oaleiloes.com.br|e
DF|92|CESAR AUGUSTO BAGATINI|A|leiloesfederal.com.br|j
DF|93|RODRIGO SCHMITZ|C|hleiloes.com|e
DF|94|EDUARDO SCHMITZ|C|clicleiloes.com.br|e
DF|97|DANIEL ELIAS GARCIA|A|danielgarcialeiloes.com.br|j
DF|100|ANDERSON LOPES DE PAULA|A|e-leiloeiro.com.br|j
DF|104|TIAGO TESSLER BLECHER|A|webleiloes.com.br|j
DF|105|LILYAN CAIXETA XAVIER|C||
DF|106|GIOVANO AVILA ALVES|A|soleiloes.com.br|e
DF|107|CESAR LUIS MORESCO|A|morescoleiloes.com.br|j
DF|109|FÁBIO MANOEL GUIMARÃES|A|fabioleiloes.com.br|j
DF|110|ALEX WILLIAN HOPPE|A|hoppeleiloes.com.br|j
DF|112|LUCAS RAFAEL ANTUNES MOREIRA|A|lucasleiloeiro.com.br|j
DF|113|BRUNO HENRIQUE LOPES|A|brunoleiloes.com.br|e
DF|114|DANIEL OLIVEIRA JÚNIOR|A|danieloliveiraleiloes.com.br|j
DF|115|MOUZAR BASTON FILHO|A|bastonleiloes.com.br|j
DF|116|JONAS GABRIEL ANTUNES MOREIRA|A|jonasleiloeiro.com.br|j
DF|118|GUSTAVO MORETTO GUIMARÃES DE OLIVEIRA|A|gustavomorettoleiloeiro.com|j
DF|119|RUDIVAL ALMEIDA GOMES JUNIOR|A|rjleiloes.com.br|j
DF|120|RODRIGO APARECIDO RIGOLON DA SILVA|A|rigolonleiloes.com.br|j
DF|121|FERNANDO CAETANO MOREIRA FILHO|A|fernandoleiloeiro.com.br|j
DF|123|RENNAN DE SOUZA MENEGON|C|melhorleiloes.com.br|j
DF|126|MIKE DUTRA FLEITAS|C|mikedutraleiloeiro.com.br|j
DF|131|LOUISE SANTOS OLIVEIRA LUZ|C||
DF|132|CAROLINE DE SOUSA RIBAS|A|liderleiloes.com.br|j
DF|139|MARCELO VALLAND|A|valland.com.br|j
DF|140|EDER JORDAN DE SOUZA|C|oreidosleiloes.com.br|j
DF|141|ROSSANA PAIVA BORGES DE OLIVEIRA|A|caiapoleiloes.com.br|e
DF|142|ELENICE LIRA SALES DE SOUZA|A|leiloesbrasil.com|j
DF|143|ANTONIO BRASIL II|C|leiloesbrasil.com.br|e
DF|144|YGOR FERREIRA BRASIL|C|leiloesbrasil.com.br|j
DF|148|CARLOS CHUI|C|arremataronline.com.br|j
DF|150|SÉRGIO FLEURY BATISTA|A|leilo.com.br|b
DF|151|EDUARDO VINICIUS FLEURY LOBO|A|leilo.com.br|b
DF|155|LEONARDO COELHO AVELAR|A|arrematabem.com.br|j
DF|157|THAIS SILVA MOREIRA DE SOUZA|C|tmleiloes.com.br|j
DF|163|JOACIR MONZON POUEY|A|monzonleiloes.com.br|j
DF|164|ARTHUR FERREIRA NUNES|A|nordesteleiloes.com|b
DF|165|RODOLFO DA ROSA SCHONTAG|A|leiloeiropublico.com.br|j
DF|167|KAIO ALBUQUERQUE ROSA BOTELHO|A|duxleiloes.com.br|b
DF|169|HELCIO KRONBERG|A|kronbergleiloes.com.br|e
DF|170|MARCOS RODRIGO CUSTÓDIO SOARES|A|custodioleiloes.com.br|b
DF|172|FERNANDO CHUI|A|chuileiloes.com.br|j
DF|174|MARIANA DAVID PINTO|A|marianapintoleiloes.com.br|e
DF|175|RAPHAEL LEAL MENESES|C||
DF|178|OTAVIO LAURO SODRÉ SANTORO|A|sodresantoro.com.br|j
DF|179|RENATO SCHLOBACH MOYSES|A|rmoyses.com.br|e
DF|180|PAULO ALEXANDRE HEISLER|A|bidgo.com.br|b
DF|181|DANIEL MELO CRUZ|S|grupolance.com.br|e
DF|182|CRISTIANE BORGUETTI MORAES LOPES|A|lanceja.com.br|j
DF|183|CARLO FERRARI|S|carloferrarileiloes.com.br|e
DF|185|SANDRO DE OLIVEIRA|A|norteleiloes.com.br|b
DF|195|CELSO ALVES CUNHA|A|celsocunhaleiloes.com.br|b
DF|196|LILIAN CAVALCANTE RODRIGUES|C||
DF|197|TÚLLIO DEUSDARÁ MARTINS BELARMINO|C||
DF|199|CRISTIANO DA ROSA SCHONTAG|A|trileiloes.com.br|e
DF|201|GUILHERME EDUARDO STUTZ TOPOROSKI|A|topoleiloes.com.br|e
DF|202|GERALDA LAUDELINA DE SOUZA|C||
DF|203|CATIA FERNANDA ALIEVI TOPOROSKI|A|topoleiloes.com.br|e
DF|204|CATIELE BORGES LEFFA|A|leffaleiloes.com.br|e
DF|206|GEORGIA DE SOUZA CASTELO|A|montenegroleiloes.com.br|e
DF|207|ÉRICO SOBRAL SOARES|A|ericosobral.com.br|b
DF|209|WESLEY OLIVEIRA ASCANIO|A|tabaleiloes.com.br|e
DF|210|DEONÍZIA KIRATCH|A|deonizialeiloes.com.br|e
DF|211|FRANCISCO DOEGE ESTEVES FILHO|A||
DF|212|ARTHUR FERREIRA DE OLIVEIRA|S|tokleiloes.com.br|e
DF|214|JULIANA SEVIDANES DE ARAÚJO SAMICO|A|leiloesja.com.br|e
DF|215|JULIANA VETTORAZZO RODRIGUES BARROS|A||
DF|216|SUED PETER BASTOS DYNA|A|suedpeterleiloes.com.br|b
DF|219|JORGE VINÍCIUS DE MOURA CORRÊA|A|renovarleiloes.com.br|e
DF|220|RAFAEL CERETTA ALEGRANZZI|A|renovarleiloes.com.br|e
DF|221|MARCUS VINICIUS YOSHIMI UEBARA|A|destakleiloes.com.br|e
DF|222|DOUGLAS JOSÉ FIDALGO|A|fidalgoleiloes.com.br|e
DF|226|WERNO KLÖCKNER JÚNIOR|A|kleiloes.com.br|e
DF|227|MILENA ROSA DI GIACOMO ADRI FAVERAO|S|megaleiloes.com.br|e
DF|228|LIVIA SEIXO DE BRITO LOPES|C||
DF|229|GABRIEL RESENDE STIVAL|C||
DF|230|RAFAEL GALVANI FERREIRA|A|galvanileiloes.com.br|e
DF|231|IRANI FLORES|A|leilaobrasil.com.br|e
DF|232|CAIO MARCOS CAMPOS CALDEIRA|A|tratoforteleiloes.com.br|b
DF|233|JESSICA TAVEIRA FARIA|C|jessicataveira.lel.br|e
DF|234|VLADIMIR APARECIDO SPINOZA|C||
DF|235|APARECIDA MARIA FIXER|A|cidafixerleiloes.com.br|e
DF|238|AMANDA PRISCILA PENA CREPALDI|A|elance.com.br|e
DF|239|ANANDA PORTES SOUZA|A|saraivaleiloes.com.br|j
DF|240|WELLINGTON MARTINS ARAÚJO|A|araujoleiloes.com.br|j
DF|241|DANIEL REBOUÇO DA SILVA|A||
DF|243|GUILHERME CAIXETA BORGES|A|milhaoleiloes.com.br|j
DF|245|JEAN CARLO ROSA|A|prosperarleiloes.com.br|e
DF|246|FÁBIO GONÇALVES BARBOSA|A|fabiobarbosaleiloes.com.br|j
DF|245 (repetida)|CONCEIÇÃO MARIA FIXER|A|mariafixerleiloes.com.br|j
ES|124/2026|TATIANA PAULA ZANI DE SOUSA|A|liderleiloes.com.br|b
GO|204|MARIANA LEMOS PINTO|A|marianalemospinto.com.br|e
GO|003/84|JAIRO MARTINS BORGES|C||
GO|089/21|LUCAS ANDREATTA DE OLIVEIRA|C|leiloariasmart.com.br|b
GO|098/21|ERNANDO RUFINO DE SOUZA|S||
GO|104/22|FERNANDO CÉZAR TOBIAS DA SILVA|C|dfleiloes.com.br|b
GO|127/023|MARCOS RODRIGO GONÇALVES RAMOS|C||
GO|130/023|MARIANA DAVID PINTO|C||
GO|027/01|WILSON LUIZ FERREIRA|C||
GO|028/01|ANTONIO SERGIO FELIPE|C||
GO|047/09|ROBSON BISPO XAVIER|C||
GO|075/20|GISELE DA COSTA GONÇALVES|C||
GO|097/21|HERCULANO FERREIRA RIBAS|C||
GO|012/90|ARCHIBALDO JOSÉ MOREIRA DA SILVA|C||
GO|004/83|DOMINGOS RICARTIS DA SILVA|C||
GO|058/16|LUIZ FELIPE CHAMON SALDANHA|C||
GO|036/03|JOSÉ VIRGÍLIO FERREIRA FILHO|C||
GO|041/05|JAYME SIMÕES DE SOUZA FILHO|C||
GO|025/01|MARIA HELENA DE CASTRO|C||
GO|023/01|MUSTAFÁ ROCHA MENDES FILHO|C||
GO|026/01|ELÍZIO OLIVEIRA COSTA|C||
GO|022/01|MARCELO FERREIRA RAMOS DE OLIVEIRA|C||
GO|006/83|MILTON MARTINS LEITE|C||
GO|015/02|MARCELLO BRASIL DE ALMEIDA|C||
GO|016/00|LUCIANO BONFIM RESENDE|C||
GO|031/02|CELSO LUIZ DE OLIVEIRA ARAUJO|C||
GO|033/02|ANTONIO BARBOSA SAMPAIO|C||
GO|038/04|JOÃO PAULO GARCIA|C||
MA|012/1996|Vicente de Paulo Albuquerque Costa Filho|A|vipleiloes.com.br|j
MA|013/1997|Hetury Wladimir Palhais Alves Pereira|S||
MA|014/1998|Dalton Luis de Moraes Leal|S|lealleiloes.com.br|j
MA|018/2010|Pedro Hypolito de Azevedo Filgueiras|S||
MA|019/2013|Leonardo Machado Ribeiro Gonçalves|S||
MA|21/2014|Marina Lima Frazão|S||
MA|22/16|Taís Priscila Rodrigues da Silva|S||
MA|025/2020|Thales Brandão Feitosa de Sousa|C||
MA|026/2020|Marco Antônio Barbosa de Oliveira Júnior|A|marcoantonioleiloeiro.com.br|j
MA|027/2021|Sandro de Oliveira|A|norteleiloes.com.br|j
MA|028/2021|Alex Willian Hoppe|A|hoppeleiloes.com.br|e
MA|029/2021|Conceição Maria Fixer|A|leiloesjudiciais.com.br|e
MA|030/2021|Mikhail Rosemberg Amaral da Costa|S||
MA|031/2022|Sérgio Roberto Nogueira Lima|A||
MA|032/2022|Daniel Elias Garcia|A|danielgarcialeiloes.com.br|j
MA|034/2022|Érico Sobral Soares|A|vipleiloes.com.br|e
MA|036/2023|Davi Borges de Aquino|A|alfaleiloes.com|e
MA|037/2023|Francisco Jonnathan Santos Freitas|A|franciscofreitasleiloes.com.br|j
MA|039/2023|Victor Oliveira Dorta|A|victordortaleiloes.com.br|b
MA|042/2024|Danyllo de Oliveira Maia|C|dmleiloesjudiciais.com.br|e
MA|043/2024|Wirna Campos Cardoso|A||
MA|044/2024|Rodrigo Schmitz|C|hleiloes.com|e
MA|045/2024|Rodrigo Collyer Santos de Oliveira|A|rodrigoleiloeiro.com.br|b
MA|047/2024|Fernando Caetano Moreira Filho|A|fernandoleiloeiro.com.br|e
MA|048/2024|Jonas Gabriel Antunes Moreira|A|mgl.com.br|b
MA|050/2024|Lucas Rafael Antunes Moreira|A|lucasleiloeiro.com.br|b
MA|053/2024|Dora Plat|C|portalzuk.com.br|e
MA|054/2025|Tiago Vasconcelos Silva|C||
MA|055/2025|Rodrigo Aparecido Rigolon da Silva|A|rigolonleiloes.com.br|e
MA|057/2025|Rafael Cicolin|A|imperioleiloes.com|e
MA|058/2025|Irani Flores|A|leilaobrasil.com.br|e
MA|060/2025|Ana Cláudia Blasczyk|A|planaltoleiloes.com.br|e
MA|061/2025|Paulo Marcelo Silva Almeida|A|upleilao.com.br|b
MA|063/2025|Daniela de Souza Castelo|A|montenegroleiloes.com.br|e
MA|064/2025|Murilo Gonçalves Ramos|A|mgrleiloes.com.br|b
MA|065/2026|Nelci Dezan|A||
MA|066/2026|Marcos Rodrigo Custódio Soares|A|custodioleiloes.com.br|e
MA|067/2026|Mouzar Baston Filho|A|bastonleiloes.com.br|e
MA|068/2026|Adriano Piovezan Fonte|A|grupolance.com.br|e
MG|1408|Aline Souza Flores|A|leilaobrasil.com.br|b
MG|1565|Amanda Priscila Pena Crepaldi|A|elance.com.br|b
MG|1040|Anna Luiza Bráulio Santos de Oliveira|A||
MG|1378|Arthur Ferreira Nunes|A|hastalegal.com.br|j
MG|1413|Catiele Borges Leffa|A|leffaleiloes.com.br|b
MG|1605|Cinthia Rocha Pereira|A||
MG|1357|Clauberto Fernandes Nascimento Júnior|A|hatoryleiloes.com.br|b
MG|1588|Cristiano da Rosa Schontag|A|trileiloes.com.br|j
MG|1214|Davi Borges de Aquino|A|alfaleiloes.com|j
MG|1594|Érico Sobral Soares|A|vipleiloes.com.br|j
MG|1192|Fernando José Cerello Gonçalves Pereira|A|megaleiloes.com.br|j
MG|1460|Helcio Kronberg|A|kronbergleiloes.com.br|b
MG|1609|Herbert Henrique Guimarães|A||
MG|1285|Irani Flores|A|leilaobrasil.com.br|b
MG|1299|Jorge Marco Aurelio Biavati|A|jorgemarcoleiloes.com.br|b
MG|1452|Julio Abdo Costa Calil|A|calilleiloes.com.br|j
MG|1606|Leandro Rodrigues|A||
MG|1356|Letícia de Andrade Verrone|A||
MG|1616|Letícia de Carvalho Almeida|A||
MG|1085|Luiz Fernando Frange Abrahão|A||
MG|1241|Marcos Roberto Torres|A|3torresleiloes.com.br|j
MG|1608|Marlon Maiki Soares Ribeiro|A||
MG|1563|Mauro Colodete|A|colodeteleiloes.com.br|b
MG|1592|Michael De Oliveira|A||
MG|1595|Murilo Paes Lopes Lourenco|A|leilaobrasil.com.br|b
MG|1466|Otavio Lauro Sodré Santoro|A|sodresantoro.com.br|e
MG|1630|Paulo Alexandre Heisler|A|bidgo.com.br|b
MG|1519|Pedro Henrique Portugal Ferreira|A||
MG|1410|Rodrigo Schmitz|A|hammer.lel.br|b
MG|1509|Rossana Paiva Borges de Oliveira|A|caiapoleiloes.com.br|b
MG|1603|Uly Luzzi Dias|A|megaleiloes.com.br|b
MG|1306|Wendell Marcel Calixto Felix|A||
MG|1607|Wilson Laranjeira Pinto|A||
MS|011|CONCEIÇÃO MARIA FIXER|A|mariafixerleiloes.com.br|j
MS|016|APARECIDA MARIA FIXER|A|cidafixerleiloes.com.br|j
MS|025|MOUZAR BASTON FILHO|A|bastonleiloes.com.br|j
MS|026|GUSTAVO CORREA PEREIRA DA SILVA|A|leiloesonlinems.com.br|j
MS|037|BRUNO BARRETO SANCHES|A|barretoleiloes.com.br|j
MS|043|ALEX WILLIAN HOPPE|A|hoppeleiloes.com.br|j
MS|044|CESAR JUNIOR DE BRITO|A|britoleiloes.com.br|j
MS|045|POLIANA MIKEJEVS CALÇA|A|polileiloes.com.br|j
MS|048|MAURICIO SAMBUGARI APPOLINARIO|A|selectleiloes.com.br|j
MS|052|FERNANDO JOSE CERELLO GONÇALVES PEREIRA|A|megaleiloes.com.br|j
MS|054|DAVI BORGES DE AQUINO|A|alfaleiloes.com|j
MS|055|TIAGO TESSLER BLECHER|A|webleiloes.com.br|j
MS|056|DORA PLAT|A|portalzuk.com.br|j
MS|058|ERICO SOBRAL SOARES|A|ericosobral.com.br|j
MS|062|MARCOS RODRIGO CUSTODIO SOARES|A|custodioleiloes.com.br|j
MS|064|RODRIGO SCHMITZ|A|hammer.lel.br|j
MS|065|ALGLECIO BUENO DA SILVA|A|buenoleiloes.com.br|j
MS|067|DENYS PYERRE DE OLIVEIRA|A|leje.com.br|j
MS|068|HELCIO KRONBERG|A|kronbergleiloes.com.br|j
MS|069|CECILIA DELZEIR SOBRINHO|A|ceciliadelzeirleiloes.com.br|j
MS|070|RODRIGO APARECIDO RIGOLON DA SILVA|A|rigolonleiloes.com.br|j
MS|072|PATRICIA PIMENTEL GROCOSKI COSTA|A|pimentelleiloes.com.br|j
MS|073|FLARES AGUIAR DA SILVA|S|faleiloes.com.br|j
MS|074|FABIO MARLON MACHADO|A|machadoleiloeiro.com.br|j
MS|076|LUIZ FERNANDO FRANGE ABRAHÃO|A|ibecleiloes.com.br|j
MS|079|ABIEL ISMAEL DUARTE DOS SANTOS|S|manaleiloes.com.br|j
MS|080|LETICIA DE ANDRADE VERRONE|A||
MS|081|VANESSA GOELZER DE ARAUJO VARGAS E PINTO|A|vargasepintoleiloes.com|e
MS|084|ELTON LUIZ SIMON|A|simonleiloes.com.br|j
MS|085|EDUARDO VINICIUS FLEURY LOBO|S|leilo.com.br|j
MS|086|FERNANDO CAETANO MOREIRA FILHO|A|fernandoleiloeiro.com.br|e
MS|087|LUCAS RAFAEL ANTUNES MOREIRA|A|lucasleiloeiro.com.br|b
MS|088|JONAS GABRIEL ANTUNES MOREIRA|A|mgl.com.br|b
MS|089|LAIZA MACHADO DE OLIVEIRA ADRI|A|adrileiloes.com.br|b
MS|090|LUIZ BARBOSA DE LIMA JUNIOR|A|lbleiloes.com.br|j
MS|091|WESLEY OLIVEIRA ASCANIO|A|tabaleiloes.com.br|e
MS|092|MARCUS VINICIUS YOSHIMI UEBARA|A|destakleiloes.com.br|e
MS|093|ANDERSON LOPES DE PAULA|A|e-leiloeiro.com.br|e
MS|094|RAFAEL CICOLIN|A|absolutaleiloes.com.br|j
MS|095|CATIELE BORGES LEFFA|A|leffaleiloes.com.br|j
MS|098|EDUARDO SCHMITZ|A|clicleiloes.com.br|j
MS|100|JULIO ABDO COSTA CALIL|A|calilleiloes.com.br|e
MS|101|DANIEL ELIAS GARCIA|A|danielgarcialeiloes.com.br|j
MS|103|RENATO SCHLOBACH MOYSES|A|rmoyses.com.br|e
MS|108|MAURO VELOSO JUNIOR|S|modenax.com.br|e
MS|109|LIDIANICY XAVIER DE LIMA ALVES|A|sublimeleiloes.com.br|j
MS|111|PAULO MARCELO SILVA ALMEIDA|A|upleiloes.com.br|j
MS|112|IRANI FLORES|A|leilaobrasil.com.br|j
MS|119|ROSSANA PAIVA BORGES DE OLIVEIRA|A|caiapoleiloes.com.br|j
MS|120|MARCOS ANTONIO TULIO|A|tulioleiloes.com.br|j
MS|121|CAMILA CORREIA VECCHI AGUIAR|A|vecchileiloes.com.br|j
MS|122|ARTHUR FERREIRA NUNES|A|arthurnunes.leilao.br|j
MS|123|CASSIA NEGRETE NUNES BALBINO|A|globoleiloes.com.br|e
MS|124|GUILHERME EDUARDO STUTZ TOPOROSKI|A|topoleiloes.com.br|j
MS|126|WELLINGTON MARTINS ARAUJO|A|araujoleiloes.com.br|j
MS|128|CRISTIANE BORGUETTI MORAES LOPES|A|lanceja.com.br|j
MS|129|KARINA NUNES ARGUELHO|A||
MS|132|GIOVANA NORMA BOLICO|A|casamartillo.com.br|j
MS|134|RICARDO EDGARD DA SILVA|A||
MS|136|GUSTAVO MORETTO GUIMARÃES DE OLIVEIRA|A|gustavomorettoleiloeiro.com.br|e
MS|137|ADRIANO PIOVEZAN FONTE|A|grupolance.com.br|j
MS|35|GUTEMBERG FERREIRA DE VARGAS JUNIOR|C||
MS|36|PAULO HENRIQUE EMIDIO|C||
MS|18|MARCELO SANFELICE SIMEI|C||
MS|04|PIERRE ADRI|C||
MS|020|MARIANA PINHEIRO GARABINI BRITO|C||
MS|027|ERICK SOARES TELES|C|teza.com.br|b
MS|047|JOSECELLI KILDARE FRAGA GOMES|C|kildareleiloes.com.br|b
MS|049|JOÃO GABRIEL DA SILVA E OLIVEIRA|C||
MS|053|ANDREIA BORGHETTI FALLEIROS|C||
MS|063|KAREN DINIS FERREIRA|C||
MS|050|ANDRE MARIO ARAUJO|C||
MS|077|LUCAS ANDREATTA DE OLIVEIRA|C|leiloariasmart.com.br|b
MS|075|VLADMIR OLIANI|C|leiloesaguiar.com.br|b
MS|046|ERICO LAGES SOARES|C|ericoleiloes.com.br|b
MS|078|BRUNA CRISTINA SOARES|C||
MS|060|MIKE DUTRA FLEITAS|C|mikedutraleiloeiro.com.br|b
MS|066|CARLO FERRARI|C|carloferrarileiloes.com.br|b
MT|148|Ajax Souza Oliveira|A|elance.com.br|e
MT|149|Rodolpho Consalter Dias|A||
MT|140 (repetida)|GUILHERME DE MAGALHAES BALCEIRO|A||
PA|01/88|CÉLIA MARIA CAMPOS CARDOSO|A|vipleiloes.com.br|j
PA|20050350552|LÚCIA AMÉLIA COUTINHO TOBELEM|A||
PA|20070555214|SANDRO DE OLIVEIRA|A|norteleiloes.com.br|j
PA|20080279805|LEONARDO SIMON TOBELEM|A||
PA|20110613740|FELIPE GUIMARÃES CARRIJO|A|leilo.com.br|j
PA|20150290314|WIRNA CAMPOS CARDOSO|A|wirnacampos.com.br|j
PA|20195428064|ARTHUR SOUTO CABRAL NETO|C||
PA|20203743369|ALEX WILLIAN HOPPE|A|hoppeleiloes.com.br|j
PA|20210000074|RAFAEL GALVANI FERREIRA|A|galvanileiloes.com.br|j
PA|20216330009|TIAGO TESSLER BLECHER|C|spleiloes.com.br|e
PA|20220001421|DANIEL ELIAS GARCIA|A|danielgarcialeiloes.com.br|j
PA|20225243237|MARCOS WLADIMIR DULNIK|A|leiloesmwd.com.br|j
PA|222003960|LUCIANO RESENDE RODRIGUES|A|lancecertoleiloes.com.br|j
PA|232006415|DAVI BORGES DE AQUINO|S|alfaleiloes.com|j
PA|232006784|FRANCISCO JONNATHAN SANTOS FREITAS|A|franciscofreitasleiloes.com.br|j
PA|232006873|JOSÉ ANTÔNIO RODOVALHO JUNIOR|C|joserodovalholeiloes.com.br|j
PA|232006210|VICTOR OLIVEIRA DORTA|A|victordortaleiloes.com.br|j
PA|232007187|CELSO ALVES CUNHA|A|celsocunhaleiloes.com.br|j
PA|232008302|RENATO GUEDES ROCHA|C|rioleiloes.com.br|j
PA|245868640|LUCAS RAFAEL ANTUNES MOREIRA|A|lucasleiloeiro.com.br|j
PA|245868569|JONAS GABRIEL ANTUNES MOREIRA|A|jonasleiloeiro.com.br|j
PA|245691723|LUIZ BARBOSA DE LIMA JUNIOR|A|lbleiloes.com.br|j
PA|245868852|FERNANDO CAETANO MOREIRA FILHO|A|fernandoleiloeiro.com.br|j
PA|259169676|ÉRICO SOBRAL SOARES|A|ericosobral.com.br|b
PA|259197157|FÁBIO PRANDO FAGUNDES GÓES|S|apiceleiloes.com|e
PA|26700000005|ÍCARO ALEXANDRE FELFILI JARDIM|A|felfilileiloes.com.br|j
PA|26700000080|CARLOS HENRIQUE BARBOSA|A|chbarbosaleiloes.com.br|e
PB|10/2014|Marco Túlio Montenegro Cavalcanti Dias|A|marcotulioleiloes.com.br|j
PB|12/2015|Miguel Alexandrino Monteiro Neto|A|leiloesmonteiro.com.br|b
PB|22/2019|Edeylson Peixoto Fidelis|A|fidelisleiloes.com.br|e
PB|24/2021|Rudival Almeida Gomes Júnior|A|rjleiloes.com.br|e
PB|25/2021|Josecelli Kildare Fraga Gomes|S|rjleiloes.com.br|e
PB|29/2021|Erico Sobral Soares|A|vipleiloes.com.br|e
PB|31/2022|Davi Borges de Aquino|A|alfaleiloes.com|e
PB|36/2022|Daniel Elias Garcia|A|dgleiloes.com.br|e
PB|37/2022|Murilo Gonçalves Ramos|A|mgrleiloes.com.br|b
PB|40/2023|Alex Willian Hoppe|A|hoppeleiloes.com.br|e
PB|42/2024|Celso Alves Cunha|A|celsocunhaleiloes.com.br|b
PB|45/2025|Anna Karoline Santos do Amaral|A|focoleiloes.com.br|j
PB|47/2024|LUCAS RAFAEL ANTUNES MOREIRA|A|lucasleiloeiro.com.br|b
PB|48/2024|FERNANDO CAETANO MOREIRA FILHO|A|fernandoleiloeiro.com.br|b
PB|49/2025|Jonas Gabriel Antunes Moreira|A|mgl.com.br|b
PB|51/2025|IRANI FLORES|A|leilaobrasil.com.br|e
PB|52/2025|RODRIGO APARECIDO RIGOLON DA SILVA|A|rigolonleiloes.com.br|e
PB|56/2025|IVES HARRISSON NASAR DOS SANTOS|A|nasarleiloes.com.br|e
PB|58/2026|DIOGO MATTOS DIAS MARTINS|A|inovaleilao.com.br|e
PB|59/2026|JESSICA DE SOUZA EGITO|A||
PB|60/2026|MARCUS ALLAIN DE OLIVEIRA BARBOSA|A|maleiloesro.com.br|b
PB|61/2026|RUTH CRISTINA LACANNA CAMARGO STAMBOROWSKI|A||
PI|18/2021|José David Gonçalves de Melo|A|jdleiloes.com.br|j
PI|19/2021|Alex Willian Hoppe|A|hoppeleiloes.com.br|e
PI|21/21|Daniel Elias Garcia|A|dgleiloes.com.br|e
PI|24/24|Murilo Gonçalves Ramos|A|mgrleiloes.com.br|b
PI|28|Fernando Caetano Moreira Filho|A|fernandoleiloeiro.com.br|b
PI|29|Jonas Gabriel Antunes Moreira|A|mgl.com.br|b
PI|30|Lucas Rafael Antunes Moreira|A|lucasleiloeiro.com.br|b
PI|31|Dora Plat|A|portalzuk.com.br|e
PI|32|Maurício José de Sousa Costa|A|mjleiloes.com.br|e
PI|33|Rodrigo Aparecido Rigolon da Silva|A|rigolonleiloes.com.br|e
PI|35|Paulo Cezar Rocha Teixeira|A|leiloesjudiciaisbahia.com.br|e
PI|38|Eduardo Sydney Bezerra de Girao|A|sydneyleiloes.com.br|b
PI|17/20|Celso Alves Cunha|S|celsocunhaleiloes.com.br|b
PI|22/22|Tiago Tessler Blecher|S|webleiloes.com.br|e
PI|23/2023|Davi Borges de Aquino|S|alfaleiloes.com|e
PI|34|Irani Flores|S|leilaobrasil.com.br|e
PI|05/06|Dalton Luis de Moraes Leal|C|lealleiloes.com.br|b
PI|27|Victor Oliveira Dorta|C|victordortaleiloes.com.br|b
PI|02/1994|Erico Lages Soares|C|ericoleiloes.com.br|b
PI|26/2024|Rodrigo Schmitz|C|hammer.lel.br|b
PR|26/464|ALEXANDRE DE CARVALHO BERNARDI|A|alexleiloes.com.br|j
PR|26/463|ALINE RAFAELA DE ANDRADE|A||
PR|26/465|ANA KELLE MALAGUTI|A||
PR|26/462|BRUNO CHARELLO|A||
PR|13/245|GUILHERME DE ARAÚJO DOMINGOS|A|gdleiloes.com.br|j
PR|26/466|LUCAS STRYK LEAL VARDANA|A||
PR|22/358|TATIANA PAULA ZANI DE SOUSA|A|liderleiloes.com.br|j
RJ|378|ANDRE LOPES BASTOS|A|bastosleiloeiro.com.br|j
RJ|375|CATIELE BORGES LEFFA|A|leffaleiloes.com.br|e
RJ|181|FELIX CONRADO GASSIEBAYLE|A|conradoleiloeiro.com.br|j
RJ|377|GUILHERME NATAN KIMELBLAT|A||
RJ|105|GUSTAVO PORTELLA LOURENÇO|A|gustavoleileiro.com|j
RJ|376|JULIANA DE ANDRADE SOUZA|A||
RJ|328|JULIO ABDO COSTA CALIL|A|calilleiloes.com.br|j
RJ|374|LUCIANO MARANGONI|A|marangonileiloes.com.br|j
RJ|265|MIGUEL FELIPE JOÃO|A||
RJ|256|MIRIAM SIQUEIRA DA SILVA|A||
RJ|379|THALES MARCIO SILVA DOS SANTOS|A||
RO|030/2021|Mariana Gouvêa Lessa|A|vipleiloes.com.br|j
RO|033/2021|ALEX WILLIAN HOPPE|A|hoppeleiloes.com.br|j
RO|041/2023|DAVI BORGES DE AQUINO|S|alfaleiloes.com|j
RO|042/2023|DANIEL ELIAS GARCIA|A|danielgarcialeiloes.com.br|j
RO|044/2023|JONAS GABRIEL ANTUNES MOREIRA|A|mgl.com.br|b
RO|046/2023|FERNANDO CAETANO MOREIRA FILHO|A|fernandoleiloeiro.com.br|j
RO|047/2023|LUCAS RAFAEL ANTUNES MOREIRA|A|lucasleiloeiro.com.br|j
RO|050/2024|JOABE BALBINO DA SILVA|A|balbinoleiloes.com.br|e
RO|052/2024|THAÍS COSTA BASTOS TEIXEIRA|A|thaisteixeiraleiloes.com.br|j
RO|053/2024|SANDRO DE OLIVEIRA|A|norteleiloes.com.br|j
RO|055/2024|DORA PLAT|A|portalzuk.com.br|j
RO|060/2025|RODRIGO APARECIDO RIGOLON DA SILVA|A|rigolonleiloes.com.br|j
RO|063/2025|IRANI FLORES|A|leilaobrasil.com.br|e
RO|065/2025|ANTONIO CARLOS CELSO SANTOS FRAZÃO|A|vincoleiloes.com.br|j
RO|066/2025|VICTOR ALBERTO SEVERINO FRAZÃO|A|vincoleiloes.com.br|j
RO|068/2025|FLÁVIA CORREA DUARTE FEITOSA|A|leiloesaguiar.com.br|b
RO|070/2026|ÍCARO ALEXANDRE FELFILI JARDIM|A|felfilileiloes.com.br|b
RO|072/2026|CARLOS HENRIQUE BARBOSA|A|chbarbosaleiloes.com.br|j
RO|075/2026|JUNIOR CESAR DA SILVA|A|jsilvaleiloes.com.br|j
RR|115/2022|FLAVIA CORREA DUARTE FEITOSA|A|leiloesaguiar.com.br|b
RR|119/2024|FERNANDO CAETANO MOREIRA FILHO|A|mgl.com.br|j
RR|120/2024|JONAS GABRIEL ANTUNES MOREIRA|A|mgl.com.br|j
RR|008|ALEX WILLIAN HOPPE|A|hoppeleiloes.com.br|j
RR|113|JIMMY ASAMI|A|asamileiloes.com.br|j
RR|116/2023|DEONIZIA KIRATCH|A|deonizialeiloes.com.br|j
RR|117/2024|DANIEL ELIAS GARCIA|A|danielgarcialeiloes.com.br|j
RR|125/2026|CARLOS HENRIQUE BARBOSA|A|chbarbosaleiloes.com.br|j
RR|005|WESLEY SILVA RAMOS|A|wrleiloes.com.br|j
RR|011|BRIAN GALVÃO FROTA|A|gfleiloes.com.br|j
RR|112|RAFAEL GALVANI FERREIRA|A|galvanileiloes.com.br|j
RR|118/2024|LUCAS RAFAEL ANTUNES MOREIRA|A|mgl.com.br|j
RR|007|HUGO MOREIRA PIMENTA|A|leiloesrionegro.com.br|j
SC|697|Ellen Cristiane Malaquias|A||
SC|698|Cristiane Aparecida De Pontes Bartz|A||
SC|699|Adriana Aparecida Garcia Dauer|A||
SC|703|Maurício Rodrigo Back|A||
SC|702|Catia Fernanda Alievi Toporoski|A|topoleiloes.com.br|b
SC|704|Alex Fonseca Lottermann|A||
SC|705|Alicia Keller Felsky|A||
SC|708|Angela Cristina Mattos De Azeredo|A||
SC|700|Tiago Tessler Blecher|A|webleiloes.com.br|b
SC|706|Ana Carolina De Souza Ventura|A||
SC|709|Breno Loureiro De Menezes|A||
SC|710|Gerson Gomes|A||
SE|01/2020|Arthur Ferreira Nunes|S|nordesteleiloes.com.br|j
SE|01/2021|Alex Willian Hoppe|A|hoppeleiloes.com.br|j
SE|101|Erico Sobral Soares|A|vipleiloes.com.br|e
SE|01/2022|Antônio Romero Ferreira da Silva|A|leiloescostaesilva.com.br|j
SE|105|Davi Borges de Aquino|S|alfaleiloes.com|j
SE|109|Daniel Elias Garcia|A|dgleiloes.com.br|e
SE|1011|Fabio Gonçalves Barbosa|A|fabiobarbosaleiloes.com.br|j
SE|112|Jonas Gabriel Antunes Moreira|A|mgl.com.br|b
SE|113|Fernando Caetano Moreira Filho|A|fernandoleiloeiro.com.br|b
SE|114|Lucas Rafael Antunes Moreira|A|lucasleiloeiro.com.br|b
SE|115|Francisco Jonnathan Santos Freitas|A|franciscofreitasleiloes.com.br|j
SE|116|Ivana Montenegro Castelo Branco Rocha|A|patiorochaleiloes.com.br|j
SE|117|Eduardo Schmitz|C|clicleiloes.com.br|j
SE|119|Rodrigo Aparecido Rigolon da Silva|A|rigolonleiloes.com.br|e
SE|120|Helcio Kronberg|A|kronleiloes.com.br|j
SE|122|Irani Flores|S|leilaobrasil.com.br|j
SE|126|Danyele Lima Cavalcanti Lira|S|danyliraleiloes.com.br|e
SE|129|Cristiane Borguetti Moraes Lopes|A|lanceja.com.br|e
SE|131|Brenno de Figueredo Porto|A|portoleiloes.com.br|e
SE|132|Elizabeth Christina Amorim de Almeida|A||
SE|03/2008|Roberto Santos da Conceição|O||
SE|05/2008|George Silveira Pereira|O|memeleiloes.blogspot.com|j
SE|107|Helena Lucia Santos Carvalho|O||
SE|104|Altran Santana de Carvalho|O||
SE|01/2016|Ricardo Prata de Oliveira|O||
SE|17/2007|DEISE FREIRE DE MENEZES|C||
SE|1195/87|JAYME CRUZ DE OLIVEIRA|C||
SE|70/2335|MARCELO HORA DE ARAÚJO|C||
SE|2323/87|PASCOAL DÁVILA MAYNARD JUNIOR|C||
SE|02/2016|MIGUEL DONHA JUNIOR|C|donhaleiloes.com|b
SE|01/2014|MARCELUS FONSECA SANTOS|C||
SE|12/2007|NEILSON CERQUEIRA MELO|C||
SE|20/2007|LIVIO RICARDO DE MELO MORAIS|C||
SE|05/2006|EDROVALDO DE CARVALHO SANTOS|C||
SE|01/2017|JUCIANE DE MENEZES BOMFIM|C||
SE|001/2013|JOEL COCENZA|C||
SE|17/2004|MÉRCIA SUELY REZENDE DE ARAÚJO|C||
SE|005/2013|EVANDRO LESSA|C||
SE|004/2013|MARIA DO SOCORRO DA ROCHA FRAGA|C||
SE|022173/1994|MARIO SERGIO REZENDE DE ARAUJO|C||
SE|2075/1991|NOLI VIEIRA DE MENEZES|C||
SE|97008017-4/1997|Mônica Maria de Andrade Lins|C||
SE|02/2019|Samuel de Menezes Bomfim|C||
SE|18/2007|Nadja Leni Freire de Menezes Carneiro|C|nolileiloes.com.br|j
SE|03/2019|Nubia Kalapodis|C|knleiloes.com.br|j
SE|01/2019|Josane Bispo Pedrozo Kuhl|C||
TO|007|EDUARDO GOMES|A|leiloeiroeduardo.com.br|j
TO|011|ROSSANA PAIVA BORGES DE OLIVEIRA|A|caiapoleiloes.com.br|j
TO|021|SANDRO DE OLIVEIRA|A|norteleiloes.com.br|j
TO|022|ÁLVARO SÉRGIO FUZO|A|alvaroleiloes.com.br|j
TO|027|RUDIVAL ALMEIDA GOMES JÚNIOR|A|rjleiloes.com.br|j
TO|029|TIAGO TESSLER BLECHER|A|webleiloes.com.br|j
TO|031|ARNOLD STRASS|A|savoyleiloes.com.br|j
TO|034|BRUNO BARRETO SANCHES|A|barretoleiloes.com.br|j
TO|037|DANIEL ELIAS GARCIA|A|danielgarcialeiloes.com.br|j
TO|038|ALEX WILLIAN HOPPE|A|hoppeleiloes.com.br|j
TO|039|DAVI BORGES DE AQUINO|A|alfaleiloes.com|j
TO|040|CARLOS CHUI|S|arremataronline.com.br|j
TO|041|UESLEY DA SILVA OLIVEIRA DOS SANTOS|A|carrollruralleiloes.com.br|j
TO|044|MILENA ROSA DI GIÁCOMO ADRI|A|megaleiloes.com.br|j
TO|045|JOÃO LUIZ DE FRANÇA NETO|A|jocaleiloesagro.com.br|j
TO|047|MOUZAR BASTON FILHO|A|bastonleiloes.com.br|j
TO|048|RODOLFO DA ROSA SCHÖNTAG|A|leiloeiropublico.com.br|j
TO|055|JOABE BALBINO DA SILVA|A|globoleiloes.com.br|j
TO|059|LUCAS RAFAEL ANTUNES MOREIRA|A|mgl.com.br|j
TO|060|JONAS GABRIEL ANTUNES MOREIRA|A|mgl.com.br|j
TO|061|FERNANDO CAETANO MOREIRA FILHO|A|mgl.com.br|j
TO|062|ÉRICO SOBRAL SOARES|A|ericosobral.com.br|j
TO|063|LUIZ BARBOSA DE LIMA JUNIOR|A|lbleiloes.com.br|j
TO|067|SERGIO FLEURY BATISTA|A|pmklog.com.br|j
TO|068|CAMILLA CORREIA VECCHI AGUIAR|A|vecchileiloes.com.br|j
TO|069|MARCIANO AGUIAR CARNEIRO|A|vecchileiloes.com.br|j
TO|070|PAULO MARCELO SILVA ALMEIDA|A|upleilao.com.br|j
TO|071|FERNANDO RODRIGUES NOGUEIRA|A||
TO|072|JEAN CARLO ROSA|A|prosperarleiloes.com.br|j
TO|073|CATIELE BORGES LEFFA|A|leffaleiloes.com.br|j
TO|074|VALENTINA BORGES DE PAULA|A|leilance.com.br|j
TO|026|JOSECELLI KILDARE FRAGA GOMES|C||
TO|017|DANYLLO DE OLIVEIRA MAIA|C||
TO|032|IVAN RODRIGUES NOGUEIRA|C|arrematabem.com.br|b
TO|036|TÚLLIO DEUSDARÁ MARTINS BELARMINO|C||
TO|015|MARCO ANTÔNIO FERREIRA DE MENEZES|C||
TO|051|CLEVERSON ALVES DE OLIVEIRA|C||
TO|009|JORGE FRANCISCO|C||
TO|058|EDUARDO SCHMITZ|C|clicleiloes.com.br|b
TO|030|DANILO APARECIDO DE OLIVEIRA|C||
TO|046|MIKE DUTRA FLEITAS|C|mikedutraleiloeiro.com.br|b
TO|056|RENATO SCHLOBACH MOYSÉS|C|rmoyses.com.br|b$L$, E'\n') x) l
  join j on j.uf = a[1]
on conflict (uf, matricula) do nothing;

with j(uf,junta,url) as (values
  ('AC','JUCEAC','https://juceac.ac.gov.br/leiloeiro/'),('AL','JUCEAL','https://www.juceal.al.gov.br/servicos/leiloeiros'),
  ('AM','JUCEA','https://www.jucea.am.gov.br/leiloeiros/'),('AP','JUCAP','https://jucap.portal.ap.gov.br/pagina/informacoes/leiloleiros'),
  ('CE','JUCEC','https://www.ce.gov.br/jucec/leiloeiros/'),('DF','JUCIS-DF','https://jucis.df.gov.br/leiloeiros1'),
  ('ES','JUCEES','https://leiloeiros.jucees.es.gov.br/leiloeiros.html'),('GO','JUCEG','https://goias.gov.br/juceg/leiloeiros/'),
  ('MA','JUCEMA','https://www.ma.gov.br/jucema/page/d5d91f2b-95a6-4b84-9fe8-e66fda7e70eb/leiloeiros-publicos'),
  ('MG','JUCEMG','https://jucemg.mg.gov.br/pagina/140/leiloeiros-ordem-alfabetica'),('MS','JUCEMS','https://www.jucems.ms.gov.br/informativo/controles-especiais/'),
  ('MT','JUCEMAT','https://www.jucemat.mt.gov.br/leiloeiros'),('PA','JUCEPA','https://www.jucepa.pa.gov.br/node/171'),
  ('PB','JUCEP','https://jucep.pb.gov.br/contatos/leiloeiros/leiloeiros'),('PI','JUCEPI','https://portal.pi.gov.br/jucepi/leiloeiro-oficial/'),
  ('PR','JUCEPAR','https://www.juntacomercial.pr.gov.br/Pagina/LEILOEIROS-OFICIAIS'),('RJ','JUCERJA','https://www.jucerja.rj.gov.br/AuxiliaresComercio/LeiloeirosLista'),
  ('RO','JUCER','https://rondonia.ro.gov.br/jucer/lista-de-leiloeiros-oficiais/'),('RR','JUCERR','https://jucerr.rr.gov.br/leiloeiros/'),
  ('SC','JUCESC','https://leiloeiros.jucesc.sc.gov.br/site/index.php'),('SE','JUCESE','https://jucese.se.gov.br/leiloeiros/'),
  ('TO','JUCETINS','https://www.to.gov.br/jucetins/leiloeiros/152aezl6blm0'),('PE','JUCEPE','https://portal.jucepe.pe.gov.br/leiloeiros'))
update public.leiloeiro_junta t
   set situacao = case a[3] when 'A' then 'ATIVO' when 'S' then 'SUSPENSO' else 'CANCELADO' end,
       situacao_raw = a[4], junta = j.junta, fonte_url = j.url, coletado_em = now()
  from (select string_to_array(x,'|') a from regexp_split_to_table($L$AC|10|S|SUSPENSO
AL|081124|S|IRREGULAR
AM|007/2006|S|IRREGULAR
AM|008/2017|S|IRREGULAR
AM|015/2011|S|IRREGULAR
AM|33/2023|S|IRREGULAR
AM|2/|S|IRREGULAR
AM|24/|S|IRREGULAR
GO|110/22|A|REGULAR
MA|010/1993|S|IRREGULAR
MA|011/1996|S|IRREGULAR
MA|015/1998|S|IRREGULAR
MA|035/2022|S|SUSPENSA
MG|1447|A|Sem ressalva na lista
MG|164|S|Licenciado até 25/11/2027
MG|1186|S|Licenciada até 23/10/2027
MG|274|S|Suspensa
MG|1171|S|Licenciado até 25/09/2027
MG|1020|A|Sem ressalva na lista
MS|051|S|Irregular
MS|038|C|Cancelado, a pedido – Publicado no DOE nº 12.292 de 01 de outubro de 2026
MT|76|A|Regular
MT|90|A|Regular
PA|01/89|S|IRREGULAR
PA|03/89|S|IRREGULAR
PA|20000054374|S|IRREGULAR
PA|20110850181|S|IRREGULAR
PA|20204275822|S|IRREGULAR
PA|232291390|S|IRREGULAR
PA|246929707|A|REGULAR
PB|08/2014|S|Irregular
PB|15/2017|S|Irregular
PB|34/2022|S|Irregular
PB|35/2022|S|Irregular
PB|43/2024|A|Regular
PB|44/2024|S|Irregular
PE|26700001672|S|situacao=2/situacao_matricula=3
PE|26700002903|A|situacao=2/situacao_matricula=2
PR|23/383|S|IRREGULAR
PR|25/427|S|IRREGULAR
PR|23/387|S|IRREGULAR
PR|639|S|IRREGULAR
RO|007/1995|S|IRREGULAR
RO|037/2022|S|IRREGULAR
RO|040/2022|S|IRREGULAR
RO|043/2023|S|IRREGULAR
RO|058/2024|S|IRREGULAR
RO|059/2024|S|IRREGULAR
RO|062/2025|S|IRREGULAR
RO|064/2025|S|IRREGULAR
SC|28|S|Irregular
SC|220|A|Regular
SC|324|S|Irregular
SC|379|S|Irregular
SC|403|C|Cancelado
SC|407|S|Irregular
SC|493|S|Irregular
SC|532|S|Irregular
SC|606|A|Regular
SC|611|A|Regular
SC|612|S|Irregular
SC|615|S|Irregular
SC|619|C|Destituído
SC|625|S|Irregular
SC|627|S|Irregular
SC|661|C|Cancelado
SC|668|C|Cancelado
SE|10/026877-3/2010|S|Irregular
SE|002/2013|S|Irregular
SE|003/2013|S|Irregular
SE|106|S|Irregular
SE|108|S|Irregular
SE|121|S|Irregular
SE|123|S|Irregular
SE|124|S|Irregular
SE|419/86|C|Cancelado
TO|016|S|SUSPENSO
TO|025|S|IRREGULAR
TO|064|A|REGULAR$L$, E'\n') x) v
  join j on j.uf = a[1]
 where t.uf = a[1] and t.matricula = a[2];

update public.leiloeiro_junta t set nome = v.nome, nome_norm = public.leiloeiro_chave(v.nome), coletado_em = now()
  from (values ('AL','03/2023','Douglas Richer e Silva Nascimento'),('PR','25/442','Lorena Inacio Andrade'),
               ('MG','1364','Breno Augusto Magalhães da Anunciação'),('MS','14','Alvaro Mendes da Silva Junior')) v(uf,matricula,nome)
 where t.uf = v.uf and t.matricula = v.matricula;
update public.leiloeiro_junta set situacao = 'CANCELADO', situacao_raw = 'Descredenciado a pedido em 16/04/2019', junta = 'JUCEMS',
       fonte_url = 'https://www.jucems.ms.gov.br/informativo/controles-especiais/'
 where uf = 'MS' and matricula = '14';

-- Nomes do RJ gravados com código HTML ("JO&#195;O"): por isso não casavam com o mesmo leiloeiro em outra junta.
update public.leiloeiro_junta t set nome = n.nome, nome_norm = public.leiloeiro_chave(n.nome)
  from (select id, replace(replace(replace(replace(replace(replace(replace(replace(replace(nome,'&#193;','Á'),'&#195;','Ã'),'&#199;','Ç'),
        '&#201;','É'),'&#202;','Ê'),'&#205;','Í'),'&#211;','Ó'),'&#218;','Ú'),'  ',' ') nome
          from public.leiloeiro_junta where nome like '%&#%') n
 where t.id = n.id;

select public.leiloeiro_junta_recruzar(true, array(
  select distinct dominio from public.leiloeiro_junta where coletado_via like '%codigo%' and dominio is not null));
