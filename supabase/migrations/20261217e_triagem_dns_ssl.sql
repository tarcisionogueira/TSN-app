-- 17/12: varredura dos 244 domínios 'nao_coletado' da junta pelo banco (pg_net, home com e sem www).
-- Grava o resultado na triagem com a data, para a próxima varredura não refazer. Só mexe em erro/status/pistas/medido_em
-- e em catalogo_ok quando ele não diz 'sim' (não apaga triagem boa).
--  • DNS morto (com e sem www): 60. Voltaram pelo www: bnleiloes, vieiraleiloes, vitorcalableiloeiro.
--    Nenhum casa por NOME com leiloeiro do acervo (o recruzar já cruza nome × lotes de todos os portais).
--  • SSL recusado pelo libcurl do banco (com e sem www): 21. A CAUSA (cadeia incompleta × vencido × autoassinado)
--    não dá para separar daqui: o pg_net só devolve "SSL peer certificate … not OK" / "SSL connect error". Abriram pelo
--    www (nome do certificado é o do www): claudiokussleiloes (veículos), livialeiloes, leiloes.com.br (Radware Captcha),
--    leiloeslr e londinaleiloes (página de domínio estacionado).
insert into public.leiloeiro_triagem (dominio, status_http, catalogo_ok, erro, pistas, medido_em)
select d, null, 'dns_morto_1712', 'DNS não resolve (com e sem www) em 17/12', 'varredura 17/12', now()
from (values ('albuquerqueleiloes.com.br'),('aleiloeira.com.br'),('andrealeiloeirapublica.lel.br'),('apolianaleiloes.com.br'),('arremateleilao.com.br'),('arremax.com.bt'),('assuncaoleiloes.com.br'),('bigleiloes.com.br'),('bourgerthteixeiraleiloeiros.com.br'),('bsbleleiloes.com.br'),('carrollruralleiloes.com'),('ccjeliloes.com.br'),('cmartillo.com.br'),('dapenhaleiloes.com.br'),('drrleiloes.com.br'),('emleiloes.com.br'),('ericoleiloes.com.br'),('fachetti.com.br'),('farialeiloes.com.br'),('gomesleiloes.com.br'),('gracamedeirosleiloes.com.br'),('gramadoleiloes.com.br'),('granleiloes.com.br'),('hleiloes.com'),('ineuleiloes.com.br'),('innvestleilao.com.br'),('joaofrancoleiloeiro.com.br'),('jotaerreleiloes.com.br'),('lamurleiloes.com.br'),('leandroleiloes.lel.br'),('leilaoinvestiment.com.br'),('leiloeiramcl.com.br'),('leiloesfreitas.lel.br'),('leiloestaniaabreu.wix.com.br'),('leiloestefanelli.com.br'),('liderancaleiloes.com.br'),('ltjleiloes.com.br'),('mariaviorinoleiloeira.com.br'),('marileiloeira.com.br'),('mikedutraleiloeiro.com.br'),('mmleiloes.com'),('moreirapimenta.lel.br'),('mrleiloes.com.br'),('msoleiloes.com.br'),('muckleiloes.com.br'),('organizacaodeleiloes.com.br'),('otonielleiloes.com.br'),('otonirodriguesadvogados.com.br'),('palaciosleiloes.com.br'),('papaleoneto.com.br'),('pbl.com.br'),('rvleiloes.com.br'),('salgadoleiloesonline.com.br'),('srleiloes.judicial.bomvalor.com.br'),('ssleiloes.com'),('superlanceleilao.com.br'),('suzanacarvalholeiloes.com'),('tenteileilao.com'),('utzigleiloes.com.br'),('willianmachado.leilao.br')) v(d)
on conflict (dominio) do update set status_http = null, erro = excluded.erro, medido_em = excluded.medido_em,
  catalogo_ok = case when leiloeiro_triagem.catalogo_ok = 'sim' then leiloeiro_triagem.catalogo_ok else excluded.catalogo_ok end;

insert into public.leiloeiro_triagem (dominio, status_http, catalogo_ok, erro, pistas, medido_em)
select d, null, 'ssl_invalido_1712', 'certificado recusado (com e sem www) em 17/12 — causa não diagnosticada pelo banco', 'varredura 17/12', now()
from (values ('alanleiloeiro.com.br'),('albinoqueiroz.com.br'),('catolicasc.edu.br'),('eduardosorgileiloeiro.com.br'),('ffaconstrutora.com.br'),('jordaoleiloes.com.br'),('jucepar.pr.gov.br'),('kriegerleiloes.com.br'),('m7leiloes.com.br'),('mjgassessoria.com.br'),('pedrooliveiraleiloeiro.com.br'),('serranaleiloes.com.br'),('sindileisc.com.br'),('varginha.com.br'),('vendaemgaragem.com'),('willianquencaleiloeiro.com.br'),('cruzmoyses.adv.br'),('euroleiloes.com.br'),('gaudi.com.br'),('guiadearte.com.br'),('rondonialeiloes.com.br')) v(d)
on conflict (dominio) do update set status_http = null, erro = excluded.erro, medido_em = excluded.medido_em,
  catalogo_ok = case when leiloeiro_triagem.catalogo_ok = 'sim' then leiloeiro_triagem.catalogo_ok else excluded.catalogo_ok end;

insert into public.leiloeiro_triagem (dominio, status_http, catalogo_ok, erro, pistas, medido_em)
select d, 200, 'estacionado_1712', 'www abre página de domínio estacionado (sem site de leilão) em 17/12', 'varredura 17/12', now()
from (values ('leiloeslr.com.br'),('londinaleiloes.com.br')) v(d)
on conflict (dominio) do update set status_http = excluded.status_http, erro = excluded.erro, medido_em = excluded.medido_em,
  catalogo_ok = case when leiloeiro_triagem.catalogo_ok = 'sim' then leiloeiro_triagem.catalogo_ok else excluded.catalogo_ok end;
