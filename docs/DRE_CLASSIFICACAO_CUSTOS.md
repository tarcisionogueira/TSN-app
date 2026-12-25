# Classificação dos custos do BidPro na DRE

Para aplicar na **holding**, que faz a conciliação e a DRE desde a competência 2026-11. Usa só as contas que já existem em
`plano_contas`. Nenhum grupo novo. A ordem é a da DRE padrão: receita bruta, deduções, custo dos serviços prestados, despesas
operacionais (com vendas e administrativas), resultado financeiro.

| Gasto | Conta | Grupo na DRE |
|---|---|---|
| Assinatura do Claude, IA (Anthropic, Gemini) | 5.1 IA e enriquecimento de dados | Custo dos serviços |
| Vercel, Supabase, Resend, Bunny | 5.2 Infraestrutura e hospedagem | Custo dos serviços |
| Firecrawl, Bright Data | 5.3 Coleta de dados | Custo dos serviços |
| WhatsApp (Metapay), atendimento | 5.2 Infraestrutura e hospedagem | Custo dos serviços |
| WhatsApp (Metapay), disparos de campanha | 6.1 Marketing e publicidade | Despesas operacionais |
| Anúncios Meta e Google (consumo), Hot Webinar, Metricool, vidIQ, StreamYard | 6.1 Marketing e publicidade | Despesas operacionais |
| Comissões de parceiros | 6.2 | Despesas operacionais |
| Pessoal, softwares administrativos, despesas gerais | 6.3, 6.4, 6.5 | Despesas operacionais |

## O que corrigir
1. **Anthropic / Claude** está em 6.4 desde setembro: vai para 5.1.
2. **Metricool e vidIQ** estão em 6.4: vão para 6.1.
3. **Metapay e Bunny** estão em 9.9 (a classificar): seguem a tabela acima.
4. **Meta em dobro na 6.1.** A recarga ("Facebk", "Adicione dinheiro à sua conta de anúncios", Pix para o Facebook) e o consumo
   ("Meta Ads (mídia)") são somados. Pelo regime de competência, só o consumo é despesa. A recarga é adiantamento a fornecedor
   (ativo) e fica fora do resultado. O plano não tem conta de adiantamento: a contabilidade decide se cria uma ou usa a 9.1.
5. **Devolução somada como despesa.** `dre_competencia` ignora a direção do lançamento: estorno deve reduzir a conta.

Os lançamentos deste app não foram alterados. Pontos 4 e a conta de adiantamento: confirmar com a contabilidade.
