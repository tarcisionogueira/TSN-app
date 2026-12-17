// REAPROVEITAR O RELATÓRIO QUE OUTRO USUÁRIO JÁ GEROU (06/12, pedido do dono: "não precisa aparecer como já
// disponível, mas quando o usuário clicar em gerar, já trazer um relatório que outro usuário gerou — economiza IA").
//
// O clique continua o mesmo (gates de matrícula, leilão encerrado e cota valem antes daqui); o que muda é que, achando
// um relatório IGUAL ao que a IA produziria agora, o servidor copia em vez de chamar a IA. "Igual" é a regra inteira:
//   · MERCADOLÓGICO — a pesquisa de mercado já era reaproveitada desde 07/08 (`mercadoRecente`), mas o PARECER e as
//     projeções dependem do formulário de cada um (lance, cenário, financiamento) e do perfil de investidor. Só copia
//     quando a IMPRESSÃO DIGITAL desses dados é idêntica — o caso comum, de quem abre o lote e clica sem mexer no
//     formulário (a tela semeia todos do mesmo jeito, `sementeDoImovel`). Mexeu em qualquer campo → gera com IA.
//   · DOCUMENTAL — depende só dos documentos do lote: copia se nenhum anexo novo entrou depois dele.
// Nunca copia relatório com vício (regen_motivo), entrega incompleta, erro ou mais velho que REUSO_DIAS. Nunca copia
// para quem REGERA o próprio relatório (quem regera quer um novo) nem nas gerações da equipe e do cron.
// Puro e testado em scripts/testes/reuso-relatorio.mjs; as leituras do banco recebem o `sb` de quem chama.

export const REUSO_DIAS = Number(process.env.RELATORIO_REUSO_DIAS || 30);
const DIA_MS = 864e5;

// Campos do formulário que não mudam o relatório: identidade local da tela e texto livre do próprio usuário. O prazo da obra
// (17/12) também: o BidPro o preenche sozinho depois da primeira geração e ele não entra na pesquisa nem na margem.
const FORA_DA_IMPRESSAO = new Set(['id', 'nome', 'observacoes', 'lancamentos', 'imovelIdAcervo', 'status', 'prazoReformaMeses', 'origemPrazoReforma']);

function estavel(v) {
  if (Array.isArray(v)) return v.map(estavel);
  if (v && typeof v === 'object') return Object.keys(v).sort().reduce((o, k) => { if (v[k] !== undefined) o[k] = estavel(v[k]); return o; }, {});
  return v;
}

/** Tudo o que, vindo do usuário, entra no mercadológico: formulário (menos identidade), cenário e perfil. */
export function impressaoMercado({ mercadoInputs, parecerInputs, perfil } = {}) {
  const d = { ...(parecerInputs?.d || {}) };
  for (const k of FORA_DA_IMPRESSAO) delete d[k];
  return JSON.stringify(estavel({
    m: mercadoInputs || {}, d,
    cenario: parecerInputs?.cenario || null, escolhido: !!parecerInputs?.cenarioEscolhido,
    perfil: perfil || null,
  }));
}

const recente = (row, agora) => {
  const t = Date.parse(row?.updated_at || '');
  return Number.isFinite(t) && agora - t <= REUSO_DIAS * DIA_MS;
};

/** A linha de analises_mercado é um relatório COMPLETO e são, que pode ser entregue a outro usuário? */
export function mercadoServeDeReuso(row, agora = Date.now()) {
  const r = row?.result;
  if (!row || row.status !== 'concluida' || row.erro || row.regen_motivo || !r || typeof r !== 'object') return false;
  if (r.mercadoVazio || r.parecerPendente || !String(r.parecer || '').trim()) return false;
  if (!(Number(r.valorMercado) > 0)) return false;
  return recente(row, agora);
}

/** A linha de analises_documental serve? Laudo emitido, sem vício e mais novo que o último anexo do lote. */
export function documentalServeDeReuso(row, ultimoAnexoEm = null, agora = Date.now()) {
  const r = row?.result;
  if (!row || row.status !== 'concluida' || row.erro || row.regen_motivo || !r || typeof r !== 'object') return false;
  if (r.precisaDocumentos || r.bloqueioLiberacao || String(r.parecer || '').trim().length <= 200) return false;
  if (!recente(row, agora)) return false;
  const anexo = Date.parse(ultimoAnexoEm || '');
  if (Number.isFinite(anexo) && anexo >= Date.parse(row.updated_at)) return false;
  return true;
}

// Cópia do relatório para o novo dono: sem o vínculo com quem gerou (nem id de usuário), com a marca do reúso.
export function copiaParaReuso(result, origemEm) {
  const c = JSON.parse(JSON.stringify(result));
  delete c.reaproveitadoDeOutro;
  c.reaproveitadoDeOutro = { em: origemEm || null };
  return c;
}

/**
 * Procura, entre os mercadológicos recentes de OUTROS usuários para o lote, um cujo formulário e perfil batem.
 * `podeVerLeiloeiro` do dono: quem vê o link do leiloeiro não recebe a cópia de quem não via (veio sem o link).
 * Falha de leitura = null (gera com IA, como antes) — nunca bloqueia.
 */
export async function mercadoDeOutroUsuario(sb, { imovelId, ownerId, mercadoInputs, parecerInputs, donoVeLeiloeiro, podeVer }) {
  try {
    const desde = new Date(Date.now() - REUSO_DIAS * DIA_MS).toISOString();
    const r = await sb(`analises_mercado?imovel_id=eq.${encodeURIComponent(String(imovelId))}&user_id=neq.${ownerId}&status=eq.concluida&updated_at=gte.${desde}&select=user_id,inputs,result,updated_at,status,erro,regen_motivo&order=updated_at.desc&limit=8`);
    if (!r.ok) { console.warn('[reuso] mercadológicos de outros ilegíveis: HTTP', r.status); return null; }
    const linhas = (await r.json().catch(() => [])).filter((l) => mercadoServeDeReuso(l));
    if (!linhas.length) return null;
    const ids = [...new Set([ownerId, ...linhas.map((l) => l.user_id)])];
    const rp = await sb(`perfis?id=in.(${ids.join(',')})&select=id,role,perfil_investidor`);
    if (!rp.ok) { console.warn('[reuso] perfis ilegíveis: HTTP', rp.status); return null; }
    const perfis = new Map((await rp.json().catch(() => [])).map((p) => [p.id, p]));
    if (!perfis.has(ownerId)) return null;
    const alvo = impressaoMercado({ mercadoInputs, parecerInputs, perfil: perfis.get(ownerId).perfil_investidor });
    for (const l of linhas) {
      const p = perfis.get(l.user_id);
      if (!p) continue;
      if (donoVeLeiloeiro && !podeVer(p.role)) continue;
      const deles = impressaoMercado({ mercadoInputs: l.inputs?.mercadoInputs, parecerInputs: l.inputs?.parecerInputs, perfil: p.perfil_investidor });
      if (deles === alvo) return { result: l.result, em: l.updated_at };
    }
    return null;
  } catch (e) { console.warn('[reuso] busca falhou (gera com IA):', e?.message || e); return null; }
}

/** Documental recente de outro usuário para o lote, mais novo que o último anexo. Falha de leitura = null. */
export async function documentalDeOutroUsuario(sb, { imovelId, ownerId }) {
  try {
    const desde = new Date(Date.now() - REUSO_DIAS * DIA_MS).toISOString();
    const id = encodeURIComponent(String(imovelId));
    const [r, ra] = await Promise.all([
      sb(`analises_documental?imovel_id=eq.${id}&user_id=neq.${ownerId}&status=eq.concluida&updated_at=gte.${desde}&select=result,updated_at,status,erro,regen_motivo&order=updated_at.desc&limit=5`),
      sb(`imovel_anexos?imovel_id=eq.${id}&select=criado_em&order=criado_em.desc&limit=1`),
    ]);
    if (!r.ok || !ra.ok) { console.warn('[reuso] documental/anexos ilegíveis: HTTP', r.status, ra.status); return null; }
    const ultimoAnexoEm = (await ra.json().catch(() => []))?.[0]?.criado_em || null;
    const l = (await r.json().catch(() => [])).find((x) => documentalServeDeReuso(x, ultimoAnexoEm));
    return l ? { result: l.result, em: l.updated_at } : null;
  } catch (e) { console.warn('[reuso] busca do documental falhou (gera com IA):', e?.message || e); return null; }
}
