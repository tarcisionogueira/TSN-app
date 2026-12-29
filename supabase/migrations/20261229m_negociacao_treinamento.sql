-- Negociação do treinamento (dono, 29/12): turma a R$ 997; quem questiona o preço ouve "se eu conseguir um valor melhor, você
-- fecharia?" e, só confirmando, recebe R$ 497 (os R$ 397 foram daquele lançamento). A linha do código negociado é criada direto no
-- banco: o repositório é público e o código não pode aparecer aqui.
-- `negociacao = true` tira o código do catálogo do Fred e dos links de modelo; quem o entrega é api/_wa-negociacao.js.
alter table public.produto_oferta_campanha add column if not exists negociacao boolean not null default false;
comment on column public.produto_oferta_campanha.negociacao is
  'Preço dado só a quem questionou o valor e confirmou que fecharia (api/_wa-negociacao.js). Nunca entra em catálogo, modelo ou página.';
