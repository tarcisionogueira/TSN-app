// CORREÇÃO CONFERIDA NO EDITAL × COLETA (30/12). Puro; testado em scripts/testes/correcao-edital-coleta.mjs.
//
// 138 lotes tiveram a 2ª praça conferida no edital (`imoveis_leilao.correcao_edital`: de → para). O site do Paulo Botelho só
// mostra a praça corrente, então a coleta manda `data_leilao_2: null` todo dia e desfaria a correção na rodada seguinte.
//
// Regra: o site VENCE quando traz informação nova (1ª praça em outro dia, 2ª praça ou lance diferentes). Só o silêncio
// (null/0) ou o MESMO valor errado já corrigido (`de`) é trocado pelo conferido — e só se o conferido ainda está gravado:
// depois que o site vence uma vez, a correção antiga não ressuscita.
export const COLUNAS_CORRECAO = 'fonte_id, correcao_edital, data_leilao, data_leilao_2, valor_minimo, valor_minimo_2';

const dia = (v) => {
  if (!v) return null;
  const s = String(v);
  // Só converte para o dia de Brasília o que traz fuso; texto sem fuso já é horário de Brasília.
  if (!/\d:\d\d.*(Z|[+-]\d\d(:?\d\d)?)$/.test(s)) return s.slice(0, 10);
  const t = Date.parse(s.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
  return Number.isFinite(t) ? new Date(t - 3 * 36e5).toISOString().slice(0, 10) : s.slice(0, 10);
};
const igual = (a, b) => Number(a) > 0 && Math.abs(Number(a) - Number(b)) < 0.01;

export function aplicarCorrecaoEdital(row, prev) {
  const c = prev?.correcao_edital;
  if (!c || typeof c !== 'object') return row;
  const trocaErrado = (col) => { if (Number(c[col]?.para) > 0 && igual(row[col], c[col].de)) row[col] = Number(c[col].para); };

  // Correção só de lance, feita pelo relatório (07/10): sem 2ª praça conferida, vale a regra de sempre.
  if (!c.data_leilao_2?.para) { trocaErrado('valor_minimo'); trocaErrado('valor_minimo_2'); return row; }

  const para2 = c.data_leilao_2.para;
  if (row.data_leilao && dia(row.data_leilao) !== dia(prev.data_leilao)) return row; // leilão remarcado ou já na 2ª praça
  if (row.data_leilao_2 && dia(row.data_leilao_2) !== dia(para2)) return row;        // site publicou outra 2ª praça
  if (!row.data_leilao_2) {
    if (dia(prev.data_leilao_2) !== dia(para2)) return row;                          // a correção já não vale no banco
    row.data_leilao_2 = para2;
  }
  trocaErrado('valor_minimo');
  trocaErrado('valor_minimo_2');
  const lance2 = Number(c.valor_minimo_2?.para) || 0;
  // O lance da 2ª é proporção do da 1ª: se o site mudou o da 1ª, o antigo não vale mais.
  const lance1Igual = !(Number(row.valor_minimo) > 0) || igual(row.valor_minimo, prev.valor_minimo) || igual(row.valor_minimo, c.valor_minimo?.para);
  if (lance2 && lance1Igual && !(Number(row.valor_minimo_2) > 0) && igual(prev.valor_minimo_2, lance2)) row.valor_minimo_2 = lance2;
  return row;
}

// Aplica a regra num lote de linhas. Se não conseguir LER as correções, retira os nulos da 2ª praça em vez de gravá-los:
// a coluna fica como está (o chamador grava por formato de linha). "Não consegui ler" nunca vira "não há correção".
export async function protegerCorrecoes(supabase, rows, { tentativas = 3, espera = 2000 } = {}) {
  const ids = [...new Set(rows.map(r => r.fonte_id).filter(Boolean))];
  let protegidos = 0, semLeitura = 0;
  for (let i = 0; i < ids.length; i += 150) {
    const fatia = new Set(ids.slice(i, i + 150));
    let data = null, error = null;
    for (let t = 1; t <= tentativas; t++) {
      ({ data, error } = await supabase.from('imoveis_leilao').select(COLUNAS_CORRECAO).in('fonte_id', [...fatia]).not('correcao_edital', 'is', null));
      if (!error) break;
      if (t < tentativas) await new Promise(r => setTimeout(r, espera));
    }
    const prev = new Map((data || []).map(p => [p.fonte_id, p]));
    for (const row of rows) {
      if (!fatia.has(row.fonte_id)) continue;
      if (error) {
        if (row.data_leilao_2 == null) delete row.data_leilao_2;
        if (row.valor_minimo_2 == null) delete row.valor_minimo_2;
        semLeitura++;
        continue;
      }
      const p = prev.get(row.fonte_id);
      if (!p) continue;
      const antes = `${row.data_leilao_2}|${row.valor_minimo}|${row.valor_minimo_2}`;
      aplicarCorrecaoEdital(row, p);
      if (`${row.data_leilao_2}|${row.valor_minimo}|${row.valor_minimo_2}` !== antes) protegidos++;
    }
    if (error) console.warn(`  correções do edital não lidas (${String(error.message).slice(0, 80)}): 2ª praça vazia não será gravada nesta fatia.`);
  }
  return { protegidos, semLeitura };
}
