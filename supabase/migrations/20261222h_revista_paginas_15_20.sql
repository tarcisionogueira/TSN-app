-- REVISTA BIDPRO (22/12, dono): cada edição passa a ter entre 15 e 20 páginas (antes, 12 fixas).
-- A regra é dado de negócio. Quem decide se uma edição está completa continua sendo `ebooks_admin.paginas`
-- (revista_publicar_vencidas só libera a edição com todas as páginas que ela mesma declara).
update public.regra_negocio
   set valor = (valor - 'paginas') || jsonb_build_object('paginas_min', 15, 'paginas_max', 20),
       descricao = 'Decisão do dono (22/12): Revista BidPro digital, mensal, imóveis e veículos, R$ 29,90 a edição avulsa, '
                || 'com 15 a 20 páginas por edição no formato dossiê (um tema por edição, acompanhado num caso real do acervo). '
                || 'Inclusa no valor do Investidor Pro (compõe 1/3 da mensalidade) e, por ele, no ano de plataforma do curso PPA7D '
                || '(12 x 29,90 = 358,80). A edição do mês é liberada sozinha na data publica_em. Tratamento fiscal a validar com o contador.'
 where chave = 'revista.mensal';
