-- 17/12 (dono): no Comprei (PGFN) o devedor pode quitar a dívida até `dataFinalNegociacaoDevedor`; até lá o imóvel
-- pode sair da venda. Conferido em 6 anúncios: 2 de 6 ainda nessa fase. A data vem do scraper-comprei e é mostrada
-- na ficha do imóvel e no WhatsApp. A view ganha a coluna NO FIM (create or replace exige a mesma ordem).
alter table public.imoveis_leilao add column if not exists devedor_pode_quitar_ate date;
comment on column public.imoveis_leilao.devedor_pode_quitar_ate is
  'Comprei/PGFN: até esta data o devedor pode quitar a dívida e o imóvel sair da venda (dataFinalNegociacaoDevedor).';

create or replace view public.imoveis_leilao_mascarado with (security_invoker = false) as
 SELECT i.id,
        CASE
            WHEN (p.pode OR (i.fonte = ANY (ARRAY['CEF'::text, 'caixa'::text])) OR (i.fonte = ANY (ARRAY['EDITAL_DJEN'::text, 'MANUAL'::text])) OR (i.fonte ~ '^(webhook|parceiro)_'::text)) THEN i.fonte
            ELSE NULL::text
        END AS fonte,
        CASE
            WHEN (p.pode OR (i.fonte = ANY (ARRAY['CEF'::text, 'caixa'::text])) OR (i.fonte = ANY (ARRAY['EDITAL_DJEN'::text, 'MANUAL'::text])) OR (i.fonte ~ '^(webhook|parceiro)_'::text)) THEN i.fonte_id
            ELSE NULL::text
        END AS fonte_id,
        CASE
            WHEN (p.pode OR (i.fonte = ANY (ARRAY['CEF'::text, 'caixa'::text]))) THEN i.titulo
            ELSE titulo_sem_leiloeiro(i.titulo, i.tipo, i.cidade, i.estado)
        END AS titulo,
    i.tipo,
    i.modalidade,
    i.estado,
    i.cidade,
    i.bairro,
    i.endereco,
    i.valor_avaliacao,
    i.valor_minimo,
    i.desconto_percentual,
    i.area_m2,
        CASE
            WHEN (p.pode OR (i.fonte = ANY (ARRAY['CEF'::text, 'caixa'::text]))) THEN i.descricao
            ELSE descricao_sem_leiloeiro(i.descricao, i.fonte)
        END AS descricao,
        CASE
            WHEN p.pode THEN i.link_edital
            ELSE NULL::text
        END AS link_edital,
        CASE
            WHEN (p.pode OR (i.fonte = ANY (ARRAY['CEF'::text, 'caixa'::text]))) THEN i.link_foto
            ELSE foto_imovel_publica(i.id, i.link_foto, NULL::integer)
        END AS link_foto,
        CASE
            WHEN p.pode THEN i.leiloeiro
            ELSE NULL::text
        END AS leiloeiro,
    i.data_leilao,
    i.forma_pagamento,
    i.viavel,
    i.score_viabilidade,
    i.motivo_viabilidade,
    i.ativo,
        CASE
            WHEN p.pode THEN i.raw
            ELSE NULL::text
        END AS raw,
    i.atualizado_em,
    i.criado_em,
    i.fracionado,
        CASE
            WHEN p.pode THEN i.url_lote
            ELSE NULL::text
        END AS url_lote,
    i.nomecondominio,
        CASE
            WHEN p.pode THEN i.numero_edital
            ELSE NULL::text
        END AS numero_edital,
        CASE
            WHEN p.pode THEN i.numero_matricula
            ELSE NULL::text
        END AS numero_matricula,
        CASE
            WHEN p.pode THEN i.numero_processo
            ELSE NULL::text
        END AS numero_processo,
        CASE
            WHEN p.pode THEN i.link_matricula
            ELSE NULL::text
        END AS link_matricula,
    i.geocod_nivel,
        CASE
            WHEN p.pode THEN i.link_regras_venda
            ELSE NULL::text
        END AS link_regras_venda,
    i.latitude,
    i.longitude,
    i.cep,
    i.status,
    i.score_financeiro,
    i.score_juridico,
    i.score_calculado_em,
    i.pontos_proximos,
    i.proximidades_em,
    i.cidade_norm,
        CASE
            WHEN p.pode THEN i.anexos
            ELSE NULL::jsonb
        END AS anexos,
    i.enriquecido_em,
    i.score_localizacao,
    i.geocod_reproc_em,
    i.valor_mercado,
    i.analise_viavel,
    i.analise_em,
        CASE
            WHEN (p.pode OR (jsonb_typeof(i.ficha_cef) IS DISTINCT FROM 'object'::text)) THEN i.ficha_cef
            ELSE (i.ficha_cef - 'matricula'::text)
        END AS ficha_cef,
    i.matricula_scan_em,
        CASE
            WHEN p.pode THEN i.ficha_juridica
            ELSE ficha_juridica_resumo(i.ficha_juridica)
        END AS ficha_juridica,
    i.ocupacao,
    i.matricula_checada_em,
    i.proximidades_tentativas,
    i.valor_minimo_2,
    i.data_leilao_2,
    i.data_fim,
        CASE
            WHEN (p.pode OR (i.doc_fatos IS NULL)) THEN i.doc_fatos
            ELSE jsonb_sem_url(((((i.doc_fatos - 'fonteEdital'::text) - 'fonteMatricula'::text) - 'numeroMatricula'::text) #- '{matricula,numeroMatricula}'::text[]))
        END AS doc_fatos,
    i.doc_fatos_em,
    i.proximidades_vazios,
    i.proximidades_vazio_em,
    i.proximidades_espelhos,
    i.valor_minimo_ref,
    i.tem_edital_doc,
    i.tem_matricula_doc,
    i.suprimido_motivo,
    i.geocod_tentativas,
    i.praca1_fim,
    i.praca2_fim,
    i.doc_descoberta_em,
    i.doc_descoberta_tentativas,
        CASE
            WHEN (p.pode OR (i.fonte = ANY (ARRAY['CEF'::text, 'caixa'::text])) OR (jsonb_typeof(i.fotos) IS DISTINCT FROM 'array'::text)) THEN i.fotos
            ELSE ( SELECT COALESCE(jsonb_agg(foto_imovel_publica(i.id, e.v, ((e.o - 1))::integer) ORDER BY e.o), '[]'::jsonb) AS "coalesce"
               FROM jsonb_array_elements_text(i.fotos) WITH ORDINALITY e(v, o))
        END AS fotos,
    i.resultado_leilao,
    i.valor_lance_vencedor,
    i.resultado_apurado_em,
    i.resultado_apuracao_tentativas,
    i.resultado_origem,
    i.foto_espelhada_em,
    i.foto_espelho_tentativas,
    i.zuk_docs_em,
    i.situacao_geo,
    i.situacao_geo_em,
    i.restricoes_geo,
    i.restricoes_geo_em,
        CASE
            WHEN (p.pode OR (i.correcao_edital IS NULL)) THEN i.correcao_edital
            ELSE jsonb_sem_url((i.correcao_edital - 'fonte'::text))
        END AS correcao_edital,
        CASE
            WHEN p.pode THEN i.anunciado_em
            ELSE NULL::jsonb
        END AS anunciado_em,
    i.valor_piso_proposta,
    i.qtd_imoveis,
    i.devedor_pode_quitar_ate
   FROM (imoveis_leilao i
     CROSS JOIN ( SELECT pode_ver_leiloeiro() AS pode
         OFFSET 0) p);
