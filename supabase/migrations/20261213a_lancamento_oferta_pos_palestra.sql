-- Oferta da palestra de 15/12 para a IA do WhatsApp (dono, 12-13/12): condição do roteiro da palestra (doc "Copy Aula
-- COMO FICAR PRONTO PARA ARREMATAR EM 7 DIAS"): R$ 397, 90 dias de Investidor Pro, 4 bônus. `fecha_em` mantém o
-- lançamento visível à IA até o fim da condição (sem ele, sumia às 20h do dia 15, antes de a oferta abrir).
-- O link leva o código PALESTRA-PPA7D (produto_oferta_campanha), conferido no servidor; sem código = R$ 997.
update public.app_config set value = (
  select jsonb_agg(case when e->>'data' = '2026-12-15T23:00:00.000Z' then e
    || jsonb_build_object('fecha_em', '2026-12-23T02:59:00.000Z',
       'oferta', 'Gratuita e online, com o Tarcísio. ANTES da palestra: a quem quer aprender ou pergunta do curso ou do preço, diga o preço normal (R$ 997, com 90 dias do BidPro Investidor Pro), conte que na palestra ele abre uma condição especial de lançamento e convide para se inscrever; não mande link de compra. DEPOIS da palestra (de 15/12 às 21h até 22/12 às 23h59), a condição especial: o Pronto para Arrematar em 7 Dias por R$ 397 à vista ou parcelado em até 12x no cartão, com 90 dias do BidPro Investidor Pro (até 10 relatórios com IA por mês) e 4 bônus: workshop Como Comprar Imóveis de Leilão com Financiamento e Parcelamento; workshop Estratégias para Tomar Posse de Imóveis Arrematados, Mesmo que Estejam Ocupados; Guia das Primeiras 48 Horas Após a Arrematação; e dois encontros ao vivo de análise de oportunidades reais com o Tarcísio. Link da condição especial: https://www.bidprobrasil.com.br/p/curso/76a935f1-6a1c-4d87-bc20-33b1699db330?utm_source=whatsapp&utm_medium=ia&utm_campaign=ppa7d&oferta=PALESTRA-PPA7D . Não fale de vagas nem de bônus para os primeiros. Depois de 22/12 vale só o preço normal')
    else e end)
  from jsonb_array_elements(value::jsonb) e)
where key = 'wa_lancamentos';
