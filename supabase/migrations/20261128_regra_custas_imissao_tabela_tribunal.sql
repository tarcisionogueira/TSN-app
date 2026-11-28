-- 28/11 (tarde): o dono corrigiu — "o 1% é outra coisa" (é a taxa de OCUPAÇÃO mensal cobrada do ocupante). As custas
-- iniciais da imissão de posse seguem a TABELA DO TRIBUNAL de cada estado, reajustada todo ano. Registro de
-- documentação (inativo de propósito, como antes: a regra vive no cálculo em JS).
update public.regra_negocio
   set valor = jsonb_build_object(
         'base', 'valor_aquisicao',
         'calculo', 'tabela_do_tribunal_por_uf',
         'sem_tabela', 'nao_estima (valor 0 + aviso explicito)',
         'modalidades', jsonb_build_array('extrajudicial', 'venda_direta', 'venda_online'),
         'exceto_ocupacao', 'desocupado',
         'sem_informacao_conta_como', 'ocupado',
         'gabarito', 'TJBA guia DAJE 27/11/2026: causa 63714.85 -> 4393.16',
         'reajuste', 'anual: tarefa agendada em janeiro rele as fontes oficiais'),
       descricao = 'Fora do leilão judicial, imóvel ocupado (ou sem informação) exige ação de imissão de posse; valor da causa = valor de aquisição. Custas iniciais pela tabela oficial do tribunal do estado (src/utils/calculos.js → src/utils/custasTribunal.js, cada UF com fonte, trecho e ano). UF sem tabela confirmada NÃO recebe estimativa. O 1% citado pelo advogado é a taxa de ocupação mensal, não custa. [Registro de DOCUMENTAÇÃO, inativo de propósito: auditoria_regras_negocio só verifica funções do banco. Teste: scripts/testes/custas-imissao-posse.mjs.]'
 where chave = 'projecao.custas_imissao_posse';
