-- 16/12 (dono): a nova transmissão é a MESMA palestra gravada; quem já participou não é convidado de novo.
-- `palestra_assistiu_em` marca quem participou da palestra de 15/12: os grupos da recuperação que estavam na sala
-- (relatório do Hotwebinar) e quem tocou "Já entrei" no WhatsApp naquela noite. A IA e o convite leem esta coluna.
alter table public.wa_conversas add column if not exists palestra_assistiu_em timestamptz;

with part as (
  select public.wa_chave_tel(telefone) k from wa_recuperacao
   where campanha = 'ppa7d-dez26' and grupo in ('assistiu','viu_parte','viu_oferta','saiu_no_preco','nao_confirmado','perguntou')
  union
  select public.wa_chave_tel(telefone) from wa_mensagens
   where direcao = 'recebida' and texto ~* '^\s*j[áa] entrei' and ocorrido_em between '2026-12-15 22:30Z' and '2026-12-16 01:00Z'
)
update public.wa_conversas c set palestra_assistiu_em = '2026-12-15 23:00Z'
  from part where public.wa_chave_tel(c.telefone) = part.k and c.palestra_assistiu_em is null;
-- Aplicada em produção com mais 13 telefones da lista de participantes do Hotwebinar (#722). Eles NÃO ficam aqui:
-- o repositório é público. Resultado conferido: 55 conversas marcadas.
