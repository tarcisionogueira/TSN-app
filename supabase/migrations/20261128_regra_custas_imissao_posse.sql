-- 28/11: custas da ação de imissão de posse (1% do valor de aquisição) fora do leilão judicial — devolutiva do advogado
-- parceiro + decisão do dono. Registro de DOCUMENTAÇÃO, inativo de propósito: auditoria_regras_negocio() só verifica
-- funções do banco, e a regra vive no cálculo da projeção em JS (src/utils/calculos.js: CUSTAS_IMISSAO_PCT /
-- exigeAcaoImissao), como honorários e ITBI. Ativo, acusaria crítico permanente sem poder verificar.
insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo) values
('projecao.custas_imissao_posse',
 '{"percentual": 1, "base": "valor_aquisicao", "modalidades": ["extrajudicial", "venda_direta", "venda_online"], "exceto_ocupacao": "desocupado", "sem_informacao_conta_como": "ocupado"}'::jsonb,
 'Fora do leilão judicial, imóvel ocupado (ou sem informação) exige ação de imissão de posse; custas ≈ 1% do valor de aquisição (= valor da causa). Aplicada em src/utils/calculos.js (exigeAcaoImissao / calcularMetricasCenario), usada pela tela e pelo parecer. [Registro de DOCUMENTAÇÃO, inativo de propósito — ver cabeçalho da migração.]',
 array[]::text[], false)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por, ativo = excluded.ativo;
