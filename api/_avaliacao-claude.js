/**
 * AVALIAÇÃO DOS RELATÓRIOS NO CLAUDE (26/12, dono: "me atualize depois de 10 relatórios no Claude"). Roda no health-check: quando 10
 * mercadológicos entregues tiverem feito a pesquisa no Claude, manda UM push com custo e falhas ao lado dos do Gemini. Uma vez só.
 */
import { registrarAlerta, avisarDono } from './_alertas.js';

export const ALVO = 10;
export const CHAVE = 'ia:avaliacao-relatorios-claude';
const media = (l) => l.reduce((s, x) => s + Number(x.custo_micro || 0), 0) / l.length / 1e6;
const us = (v) => `US$ ${v.toFixed(2).replace('.', ',')}`;

/** Resumo a partir das linhas de geracao_custos, ou null enquanto não chega ao alvo. Puro. */
export function resumoAvaliacao(linhas = []) {
  const doMotor = (re) => linhas.filter((x) => re.test(String(x.meta?.motor || '')) && !x.meta?.reaproveitado);
  const claude = doMotor(/^claude/), ok = claude.filter((x) => x.ok), gemini = doMotor(/^gemini/).filter((x) => x.ok);
  if (ok.length < ALVO) return null;
  return `${ok.length} relatórios de mercado no Claude: média de ${us(media(ok))} cada, ${claude.length - ok.length} sem resultado.`
    + (gemini.length ? ` No Gemini: ${us(media(gemini))} em ${gemini.length}.` : ' Referência do Gemini até 24/12: US$ 0,04 a 0,18.');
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
  const a = await registrarAlerta({ chave: CHAVE, origem: 'ia', nivel: 'saber', titulo: 'Avaliação: 10 relatórios no Claude', detalhe });
  if (!a.registrado) return false; // sem registro não há trava de repetição: tenta na próxima rodada
  await avisarDono({ title: '📊 10 relatórios no Claude', body: detalhe, tag: CHAVE });
  return true;
}
