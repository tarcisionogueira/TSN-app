-- 17/12 (dono): ficha de ITBI por prefeitura, mostrada na aba Registro do arremate. Base legal para arrematação:
-- STJ Tema 1113 (REsp 1.937.821/SP) — a base é o valor da transação (o lance), não o valor venal nem valor de referência
-- fixado pelo município. Dados levantados por pesquisa pública em 17/12; `verificado = false` = confirmar com a prefeitura.
create table if not exists public.prefeitura_itbi (
  id bigint generated always as identity primary key,
  cidade text not null, uf char(2) not null,
  aliquota_pct numeric(5,2),             -- alíquota geral (null = não confirmada)
  aliquota_obs text,                      -- SFH, divergência entre fontes etc.
  base_arrematacao text,                  -- como a prefeitura trata a base em arrematação
  alerta text,                            -- prática que contraria o Tema 1113 (contestável)
  canal text, link_guia text,
  email text, telefone text, endereco text,
  documentos text, prazo text, fontes text,
  verificado boolean not null default false,
  atualizado_em timestamptz not null default now(),
  unique (cidade, uf)
);
alter table public.prefeitura_itbi enable row level security;
create policy prefeitura_itbi_equipe_le on public.prefeitura_itbi for select to authenticated using (public.is_equipe());
create policy prefeitura_itbi_admin_escreve on public.prefeitura_itbi for all to authenticated using (public.is_admin()) with check (public.is_admin());

insert into public.prefeitura_itbi (cidade, uf, aliquota_pct, aliquota_obs, base_arrematacao, alerta, canal, link_guia, email, telefone, endereco, documentos, prazo, fontes) values
('Feira de Santana','BA', 2, 'Imposto chamado ITIV. 1% habitação popular; 1,5% SFH (redação consolidada a confirmar).', null, null,
 'SEFAZ municipal: guia pela internet ou presencial no CEAF; também pode sair pelo cartório/agente financeiro', 'https://www.sefaz.feiradesantana.ba.gov.br/?pg=servicos&pg_servico=servicos_catalogo_itiv.htm',
 null, null, null, null, null, 'leismunicipais.com.br (Código Tributário); sefaz.feiradesantana.ba.gov.br'),
('Alagoinhas','BA', 3, 'ITIV. 3% segundo fonte não oficial (boaconta); código: LC 144 — confirmar.', 'Fonte não oficial fala em maior valor entre venal e mercado — em arrematação vale o lance (Tema 1113).', 'Base pelo maior entre venal e mercado contraria o Tema 1113 se aplicada a arrematação.',
 'Guia de Informação de ITIV preenchida e assinada, analisada pela SEFAZ (presencial)', null,
 null, '(75) 3199-1727 (WhatsApp confirmado só para IPTU)', 'Praça Graciliano de Freitas, Centro', null, null, 'Carta de Serviços SEFAZ Alagoinhas; boaconta.com.br'),
('Vargem Grande Paulista','SP', null, 'Fontes divergem: 3% (código antigo/decreto 2021) × 2% (Tax Group). Confirmar.', null, null,
 'não encontrado', null, null, '(11) 4158-8800 (geral)', 'Praça da Matriz, 75', null, null, 'leismunicipais.com.br; taxgroup.com.br'),
('Santana de Parnaíba','SP', 4, '4% desde 20/02/2025 (Lei 4.304).', 'A prefeitura usa o MAIOR entre o valor da transação e 2× o valor venal do IPTU.', 'Usar 2× o venal contraria o Tema 1113 do STJ: em arrematação, a base é o lance — cabe contestação/restituição.',
 'Guia online (inscrição cadastral + CPF); emissão, cancelamento e restituição pelo protocolo online (gov.br ou certificado), em IPTU > ITBI', 'https://www.santanadeparnaiba.sp.gov.br/cidadao/emissao_guias.html',
 null, null, null, null, 'Vencimento 30 dias após a emissão', 'santanadeparnaiba.sp.gov.br (FAQ ITBI); Folha de Alphaville 24/01/2025'),
('Guarulhos','SP', 3, '3% desde 01/01/2026 (antes 2%). Parcela em até 6× antes da escritura.', 'Base = maior lance do auto de arrematação (decreto 2026); carta de arrematação como documento.', null,
 'ITBI Online no portal (o próprio contribuinte emite)', 'https://www.guarulhos.sp.gov.br/cartadeservicos/fazenda/itbi',
 'itbi@guarulhos.sp.gov.br', '(11) 2475-8650 (agendamento)', null, 'Auto/carta de arrematação', 'Impugnação em 30 dias', 'DOM Guarulhos 20/03/2026; carta de serviços'),
('Osasco','SP', null, 'Fontes divergem: 2,6% (CTM no Leis.org) × 3% (sites comerciais). Confirmar.', 'O SIGT tem manual próprio de lançamento de ITBI em arrematação.', null,
 'Declaração online no SIGT (aceita arrematação)', 'https://sigt.osasco.sp.gov.br/iTRIB2/ItbEfetuarDeclaracaoItbi_Internet.do',
 null, '(11) 3651-7080 (Secretaria de Finanças) · Portal 156', null,
 'Data do auto de arrematação; transmitentes com percentuais somando o arrematado; vaga com matrícula própria em guia separada (auto discriminando valores)', 'Pagar antes do ato (art. 49 do CTM)', 'Manual de lançamento de ITBI em arrematação (SIGT Osasco)'),
('Capão da Canoa','RS', 2, '2%; a redução a 1% (LC 107, até 8.000 PTM) venceu em 31/03/2026.', 'A prefeitura usa o maior entre o preço e a avaliação dela — em arrematação vale o lance (Tema 1113).', 'Maior entre preço e avaliação municipal contraria o Tema 1113 em arrematação.',
 'Guia emitida via protocolo (sem portal online confirmado)', null,
 null, '0800 115 1551, ramais 2115/2116 (seg–sex, 12h45–18h30)', 'Rua Ceci, 1687, 2º andar', null, null, 'capaodacanoa.rs.gov.br (atendimento a imobiliárias/ITBI)'),
('Porto Alegre','RS', 3, '3% (LC 197/89); SFH: 0,5% sobre a parte financiada até 68.000 UFM.', 'Base = valor da arrematação, corrigido pela UFM se passar de 30 dias entre o auto e o pedido da guia; preço vil (< 50% da avaliação) → usa a avaliação.', null,
 'Portal de Serviços da SMF (IN SMF 11/2016, alterada pela IN 06/2024)', 'https://prefeitura.poa.br/smf/itbi',
 null, null, null, null, 'Emissão em 3 a 5 dias; coletânea cita 60 dias do auto (ato não claro)', 'Coletânea da legislação do ITBI (SMF/POA, 2024)')
on conflict (cidade, uf) do nothing;
