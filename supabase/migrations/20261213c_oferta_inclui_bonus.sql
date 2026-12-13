-- O QUE A OFERTA ENTREGA, mostrado no checkout (13/12, dono: "já contabilizar todos os bônus que foi comentado").
-- A palestra do PPA7D promete 90 dias de Investidor Pro e 4 bônus; a tela de pagamento mostrava só o preço.
-- `inclui` é a lista que o checkout exibe, configurada NA OFERTA (cada campanha promete coisas diferentes).
-- Os meses de plano continuam concedidos pelo produto (concede_plano/concede_meses) e o bônus dos primeiros pela
-- trigger de ação rápida; esta lista é o que a pessoa lê antes de pagar e fica registrada com a compra (oferta_campanha).
alter table public.produto_oferta_campanha add column if not exists inclui jsonb;

create or replace function public.produto_preco_campanha(p_tipo text, p_id uuid, p_oferta text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
  -- Regra de negócio aplicada aqui: produto.oferta_campanha
declare v jsonb := produto_preco_vigente(p_tipo, p_id); v_c numeric; o record;
begin
  if v is null then return null; end if;
  v_c := produto_oferta_campanha_preco(p_oferta, p_tipo, p_id);
  if v_c is null then return v || jsonb_build_object('oferta_campanha', null); end if;
  select fecha_em, inclui, garantia_dias into o from produto_oferta_campanha where codigo = upper(btrim(p_oferta));
  return v || jsonb_build_object('preco', v_c, 'em_janela', o.fecha_em is not null, 'fecha_em', o.fecha_em,
                                 'aguardando', false, 'encerrada', false, 'oferta_campanha', upper(btrim(p_oferta)),
                                 'inclui', coalesce(o.inclui, '[]'::jsonb), 'garantia_dias', o.garantia_dias);
end $function$;

update public.produto_oferta_campanha set inclui = '[
  "Treinamento Pronto para Arrematar em 7 Dias",
  "90 dias do BidPro Investidor Pro (até 10 relatórios com IA por mês)",
  "Bônus 1: workshop Como Comprar Imóveis de Leilão com Financiamento e Parcelamento",
  "Bônus 2: workshop Estratégias para Tomar Posse de Imóveis Arrematados, Mesmo que Estejam Ocupados",
  "Bônus 3: Guia das Primeiras 48 Horas Após a Arrematação",
  "Bônus 4: dois encontros ao vivo de análise de oportunidades reais com o Tarcísio"
]'::jsonb where codigo = 'PALESTRA-PPA7D';
