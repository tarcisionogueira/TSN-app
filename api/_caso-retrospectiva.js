/**
 * RETROSPECTIVA DE PONTA A PONTA a cada marco do arremate (19/12, #619 — pedido do dono 12/12: "em todo arremate, e
 * principalmente ao concluir, a IA puxa o processo, lê toda a documentação e o fluxo e grava lições para maturar a
 * cada arrematação").
 *
 * Complementa o caso-aprendizado-cron, que aprende INCREMENTALMENTE (cada documento/andamento/movimento novo). Aqui,
 * em cada marco (arrematado → registro → posse → concluído), a IA relê o PROCESSO INTEIRO de uma vez — relatórios e
 * parecer (o previsto), prazos reais, custos lançados, cartório, movimentos e autos (o realizado) — e grava:
 *   - `caso_retrospectiva` (1 linha por caso e marco): resumo + quadro previsto × realizado;
 *   - lições gerais em `juridico_aprendizado` (fonte 'retrospectiva'), que o gerar-documental já lê para os
 *     próximos relatórios.
 * O material vem pronto do banco (`caso_retrospectiva_material`, testável em seco). 1 retrospectiva por rodada.
 * Falha (IA fora do ar ou fora do formato) não grava nada: o marco continua pendente e volta na próxima rodada.
 */
import { iaTexto } from './_claude.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const hdr = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' };

async function rpc(fn, args = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: 'POST', headers: hdr, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`rpc ${fn} HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 160)}`);
  return r.json();
}

const SISTEMA = `Você é o analista jurídico sênior de uma assessoria de leilões de imóveis. Recebe o PROCESSO INTEIRO de UM caso já arrematado, num marco (arrematado, registro, posse ou concluído): o que a empresa previu antes do lance (relatório documental, mercadológico, parecer do advogado) e tudo o que aconteceu depois (datas reais e prazos em dias, documentos, registros da equipe, movimentos do processo, leitura dos autos, custos lançados, cartório). Faça a RETROSPECTIVA e responda SOMENTE com JSON válido:
{"resumo":"5 a 10 frases: como o caso andou até este marco, o que travou, quanto tempo e dinheiro custou cada etapa, e onde o diagnóstico acertou ou errou",
 "previsto_real":[{"item":"ex.: prazo até o registro, custo de ITBI, ocupação, débitos de condomínio, risco processual","previsto":"o que o relatório/parecer disse (ou 'não previu')","realizado":"o que aconteceu, com data/valor do material","acertou":true|false|null}],
 "licoes":[{"tema":"curto, ex.: ITBI, carta de arrematação, registro, desocupação, emolumentos, prazo processual","licao":"regra prática em 1-2 frases, com prazo/valor/órgão quando o material mostrar","recorte":"geral|uf|modalidade"}]}
Regras: só o que o material sustenta; nunca invente prazo, valor ou órgão. Não tire lição de especulação ("pode indicar", "investigar se houve"): o fato tem que estar no material. Lance de 50% da avaliação em segunda praça judicial é o piso usual da lei (CPC art. 891), não sinal de litígio; valor regular de edital não é alerta. "acertou": null quando o material não permite julgar. Lição é regra REAPROVEITÁVEL para avaliar OUTROS imóveis, de preferência sobre o que o diagnóstico deveria verificar da próxima vez; o confronto previsto × realizado é a fonte mais valiosa. Não repita as lições já existentes listadas. Nunca tire lição sobre o funcionamento interno da empresa ou do sistema. NUNCA cite nome, CPF, RG ou endereço de pessoa (cliente, executado, herdeiro, ocupante) no resumo nem nas lições. Sem travessões no texto. No máximo 8 lições e 10 itens em previsto_real.`;

export async function gerarProximaRetrospectiva({ seco = false, licoesExistentes = [], casoForcado = null } = {}) {
  const fila = casoForcado
    ? [{ caso_id: casoForcado, marco: 'manual' }]
    : await rpc('caso_retrospectiva_proximo');
  const alvo = Array.isArray(fila) ? fila[0] : null;
  if (!alvo) return { nada_pendente: true };
  const material = await rpc('caso_retrospectiva_material', { p_caso: alvo.caso_id });
  if (!material?.caso) throw new Error(`material vazio para o caso ${alvo.caso_id}`);
  const marco = alvo.marco === 'manual'
    ? (material.caso.concluido_em ? 'concluido' : material.caso.posse_em ? 'posse' : material.caso.registro_em ? 'registro' : 'arrematado')
    : alvo.marco;

  const prompt = [
    `MARCO DESTA RETROSPECTIVA: ${marco}`,
    `PROCESSO COMPLETO (JSON):\n${JSON.stringify(material).slice(0, 70000)}`,
    licoesExistentes.length ? `LIÇÕES JÁ REGISTRADAS (não repita):\n${licoesExistentes.map((l) => `- ${l}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');

  const ia = await iaTexto({ system: SISTEMA, prompt, maxTokens: 3000, primario: 'claude', timeoutMs: 120000 });
  if (!ia) return { caso: alvo.caso_id, marco, erro: 'IA indisponível' };
  const ini = ia.texto.indexOf('{'), fim = ia.texto.lastIndexOf('}');
  let saida = null;
  try { saida = ini >= 0 ? JSON.parse(ia.texto.slice(ini, fim + 1)) : null; } catch (e) { console.warn(`[retrospectiva] JSON inválido no caso ${alvo.caso_id}: ${e?.message}`); }
  if (!saida || typeof saida.resumo !== 'string' || !Array.isArray(saida.licoes)) return { caso: alvo.caso_id, marco, erro: 'IA respondeu fora do formato' };

  const uf = material.lote?.uf || null;
  const modalidade = material.lote?.modalidade || material.caso?.tipo_leilao || null;
  const semTravessao = (t) => String(t || '').replace(/\s*[—–]\s*/g, ', ');
  const licoes = saida.licoes.filter((l) => l?.licao).slice(0, 8).map((l) => ({
    caso_id: alvo.caso_id, imovel_id: null, fonte: 'retrospectiva',
    uf: l.recorte === 'geral' ? null : uf, modalidade: l.recorte === 'geral' ? null : modalidade,
    campo: `licao_retrospectiva:${String(l.tema || 'geral').slice(0, 60)}`, valor_ia: null,
    valor_advogado: semTravessao(l.licao).slice(0, 600),
    observacao: `retrospectiva do marco ${marco} (${[uf, modalidade].filter(Boolean).join(' · ')})`,
  }));
  const linha = {
    caso_id: alvo.caso_id, marco, resumo: semTravessao(saida.resumo).slice(0, 4000),
    previsto_real: Array.isArray(saida.previsto_real) ? saida.previsto_real.slice(0, 10) : [], licoes: licoes.length,
  };
  if (seco) return { caso: alvo.caso_id, marco, tamanho_material: JSON.stringify(material).length, ...linha, licoes_texto: licoes.map((l) => l.valor_advogado) };

  if (licoes.length) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/juridico_aprendizado`, { method: 'POST', headers: { ...hdr, Prefer: 'return=representation' }, body: JSON.stringify(licoes) });
    const gravadas = r.ok ? await r.json() : [];
    if (gravadas.length !== licoes.length) throw new Error(`gravar lições HTTP ${r.status}: ${r.ok ? 'gravou menos que o enviado' : (await r.text().catch(() => '')).slice(0, 200)}`);
  }
  // A linha do marco por ÚLTIMO: é ela que tira o caso da fila. Lição gravada e linha falhando = o marco volta e as
  // lições podem repetir (a lista de existentes no prompt reduz isso); o contrário perderia o aprendizado.
  const r2 = await fetch(`${SUPABASE_URL}/rest/v1/caso_retrospectiva?on_conflict=caso_id,marco`, { method: 'POST', headers: { ...hdr, Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(linha) });
  const ok = r2.ok ? await r2.json() : [];
  if (!ok.length) throw new Error(`gravar retrospectiva HTTP ${r2.status} ${(await r2.text().catch(() => '')).slice(0, 160)}`);
  return { caso: alvo.caso_id, marco, licoes: licoes.length, itens: linha.previsto_real.length };
}
