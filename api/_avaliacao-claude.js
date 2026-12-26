/**
 * AVALIAÇÃO DOS RELATÓRIOS DE MERCADO (26/12, dono: "me atualize depois de 10 relatórios"; com o Gemini de volta, "conte os relatórios
 * dos dois"). Roda no health-check: com 10 mercadológicos entregues, somando Claude e Gemini, manda UM push com custo e falhas de cada um.
 */
import { registrarAlerta, avisarDono } from './_alertas.js';

export const ALVO = 10;
export const CHAVE = 'ia:avaliacao-relatorios-claude';
const media = (l) => l.reduce((s, x) => s + Number(x.custo_micro || 0), 0) / l.length / 1e6;
const us = (v) => `US$ ${v.toFixed(2).replace('.', ',')}`;

/** Resumo a partir das linhas de geracao_custos, ou null enquanto não chega ao alvo. Puro. */
export function resumoAvaliacao(linhas = []) {
  const doMotor = (re) => linhas.filter((x) => re.test(String(x.meta?.motor || '')) && !x.meta?.reaproveitado);
  const motores = [['Gemini', doMotor(/^gemini/)], ['Claude', doMotor(/^claude/)]].map(([nome, todos]) => ({ nome, todos, ok: todos.filter((x) => x.ok) }));
  const total = motores.reduce((s, m) => s + m.ok.length, 0);
  if (total < ALVO) return null;
  const parte = ({ nome, todos, ok }) => (!todos.length ? `${nome}: nenhum.`
    : `${nome}: ${ok.length}${ok.length ? `, média de ${us(media(ok))} cada` : ''}, ${todos.length - ok.length} sem resultado.`);
  return `${total} relatórios de mercado entregues. ${motores.map(parte).join(' ')}`;
}

/** `sb(path)` lê o PostgREST. Devolve true quando avisou agora. Falha de leitura LANÇA. */
export async function avaliarRelatoriosClaude(sb) {
  const ja = await sb(`alertas_central?select=id&chave=eq.${encodeURIComponent(CHAVE)}&limit=1`);
  if (!ja.ok) throw new Error(`alertas_central HTTP ${ja.status}`);
  if ((await ja.json()).length) return false;
  const r = await sb('geracao_custos?select=ok,custo_micro,meta&funcao=eq.mercadologico&criado_em=gte.2026-12-26&meta->>motor=not.is.null&order=criado_em.desc&limit=500');
  if (!r.ok) throw new Error(`geracao_custos HTTP ${r.status}`);
  const detalhe = resumoAvaliacao(await r.json());
  if (!detalhe) return false;
  const a = await registrarAlerta({ chave: CHAVE, origem: 'ia', nivel: 'saber', titulo: 'Avaliação: 10 relatórios de mercado', detalhe });
  if (!a.registrado) return false; // sem registro não há trava de repetição: tenta na próxima rodada
  await avisarDono({ title: '📊 10 relatórios de mercado', body: detalhe, tag: CHAVE });
  return true;
}
