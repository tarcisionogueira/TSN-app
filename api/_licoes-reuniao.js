/**
 * Lições da reunião (analista × cliente) para os agentes de relatório. Usado pelo daily-webhook e pelo
 * coletor de transcrições do Google Meet (16/12). `supabase` = cliente supabase-js com a service key.
 */
import { iaTexto } from './_claude.js';

// Extrai lições da transcrição da reunião e grava nas tabelas de aprendizado dos
// agentes. Cada lição é etiquetada com o agente-alvo. Roda no Claude Haiku (custo baixo).
export async function extrairLicoes(supabase, transcricao) {
  const texto = String(transcricao || '').trim();
  if (texto.length < 200) return; // transcrição irrelevante

  const prompt = `Você analisa a TRANSCRIÇÃO de uma reunião entre analista e cliente sobre a arrematação de um imóvel em leilão. Extraia LIÇÕES OBJETIVAS que melhorem os relatórios automáticos do BidPro — o que o analista corrigiu, apontou que a análise errou, ou que o cliente perguntou e faltou no relatório. Cada lição é etiquetada com o agente que deve aprender: "mercadologico" (preço/mercado/viabilidade), "documental" (ônus/ocupação/jurídico) ou "defesa" (veredito/decisão). Se não houver lição clara, retorne listas vazias. NÃO invente.

TRANSCRIÇÃO:
${texto.slice(0, 12000)}

Retorne APENAS este JSON (sem markdown):
{ "licoes": [ { "agente": "mercadologico|documental|defesa", "campo": "", "valor_ia": "o que o sistema disse (se citado)", "valor_real": "a correção do analista", "observacao": "a lição em 1 frase" } ] }`;

  // Claude primeiro, Gemini de reserva (iaTexto): a lição da reunião não se perde se uma IA cair.
  const ia = await iaTexto({ prompt, maxTokens: 2000, timeoutMs: 30000 });
  if (!ia) return;
  let parsed = null;
  try {
    const m = ia.texto.match(/\{[\s\S]*\}/);
    parsed = m ? JSON.parse(m[0]) : null;
  } catch (e) { console.error(`[licoes-reuniao] lições (${ia.provedor}) não são JSON:`, e?.message); return; }

  const licoes = Array.isArray(parsed?.licoes) ? parsed.licoes : [];
  const TABELA = { mercadologico: 'mercado_aprendizado', documental: 'juridico_aprendizado', defesa: 'laudo_aprendizado' };
  for (const l of licoes) {
    if (!l || (!l.valor_real && !l.observacao)) continue;
    const tabela = TABELA[l.agente];
    if (!tabela) continue;
    const linha = tabela === 'juridico_aprendizado'
      ? { campo: l.campo || null, valor_ia: l.valor_ia || null, valor_advogado: l.valor_real || null, observacao: l.observacao || null }
      : tabela === 'laudo_aprendizado'
        ? { veredito_ia: l.valor_ia || null, veredito_real: l.valor_real || null, observacao: l.observacao || null }
        : { campo: l.campo || null, valor_ia: l.valor_ia || null, valor_real: l.valor_real || null, observacao: l.observacao || null, origem: 'reuniao' };
    // Uma lição que falha não trava as demais, mas deixa o motivo no log.
    const { error } = await supabase.from(tabela).insert(linha);
    if (error) console.warn('[licoes-reuniao] lição não gravada em', tabela, ':', error.message);
  }
}
