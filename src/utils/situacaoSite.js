/** Situação que o SITE DO LEILOEIRO declara para um lote que ainda tem data marcada (24/12, dono: "sinaliza como
 *  retirado ou suspenso"). Vem de `imoveis_leilao.situacao_site`, gravada pelo coletor. */
export const SITUACAO_SITE = {
  retirado: { texto: 'Retirado do leilão', aviso: 'O leiloeiro retirou este imóvel do leilão. Ele não recebe lances agora. Se voltar a ser oferecido, este aviso sai.' },
  suspenso: { texto: 'Leilão suspenso', aviso: 'O leiloeiro suspendeu o leilão deste imóvel. Ele não recebe lances agora. Se o leilão for retomado, este aviso sai.' },
};
