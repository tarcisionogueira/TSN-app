-- 11/12 (pedido do dono): além da matrícula de VISUALIZAÇÃO (link na hora, 24 h), pedir a CERTIDÃO
-- de inteiro teor (RegistrarSolicitacaoMatricula_v5), que custa outro valor e chega depois, emitida
-- pelo cartório. A mesma tabela guarda os dois; `modalidade` separa, `status`/`prazo_entrega` seguem a
-- certidão e `anexos` guarda as URLs dos PDFs que o cartório devolve; `anexo_id` = cópia no acervo.
alter table onr_matriculas_leitura add column if not exists modalidade text not null default 'visualizacao';
alter table onr_matriculas_leitura add column if not exists status text;
alter table onr_matriculas_leitura add column if not exists prazo_entrega timestamptz;
alter table onr_matriculas_leitura add column if not exists finalidade int;
alter table onr_matriculas_leitura add column if not exists anexos jsonb;
alter table onr_matriculas_leitura add column if not exists anexo_id uuid references imovel_anexos(id) on delete set null;
alter table onr_matriculas_leitura add column if not exists retorno jsonb;
