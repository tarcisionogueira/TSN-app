/**
 * Tira do ar o lote que nenhuma coleta atualiza há 90 dias — menos o que ainda tem leilão pela frente.
 *
 * 01/01/2027: a regra valia para qualquer fonte e só olhava `atualizado_em`. O edital do Diário da Justiça entra uma vez e
 * não é relido: Mantena (leilão 26/01) e Itanhandu (02/02) saíram do ar com a praça marcada, e sem motivo gravado.
 * Olha as TRÊS datas: 1.767 lotes ativos com leilão futuro estavam com `data_fim` nula.
 */
const DIA = 24 * 60 * 60 * 1000;

export async function desativarSemAtualizacao(supabase, agora = new Date()) {
  const corte = new Date(agora.getTime() - 90 * DIA).toISOString();
  const hoje = agora.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  return supabase
    .from('imoveis_leilao')
    .update({ ativo: false, suprimido_motivo: 'sumiu_da_fonte' })
    .lt('atualizado_em', corte)
    .eq('ativo', true)
    .or(`data_fim.is.null,data_fim.lt.${hoje}`)
    .or(`data_leilao.is.null,data_leilao.lt.${hoje}`)
    .or(`data_leilao_2.is.null,data_leilao_2.lt.${hoje}T00:00:00-03:00`)
    .select('id');
}
