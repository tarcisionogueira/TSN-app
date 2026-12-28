/**
 * LINK DA BUSCA COM OS FILTROS DO CLIENTE (28/12). Quem MONTA (e-mails, api/) e quem LÊ (Busca.jsx) usam este
 * arquivo: filtro novo na Busca entra aqui nos dois lados. Módulo puro (roda no Edge, no Node e no navegador).
 *
 * Listas usam `|` porque nome de bairro pode ter vírgula. A leitura ainda aceita o formato antigo (`cidades` e
 * `pagamento` por vírgula, `tipo` e `modalidade` no singular): há links dele em e-mails e no WhatsApp.
 */
const LISTAS = ['tipos', 'cidades', 'bairros', 'modalidades', 'pagamento'];
const TEXTOS = ['valorMin', 'valorMax', 'intencao', 'prazo', 'resultadoLeilao'];
const lista = (v) => (Array.isArray(v) ? v : []).map((x) => String(x || '').trim()).filter(Boolean);

/** Raio em km: `__raio` (filtro salvo) ou `raioKm` + centro (última busca, que sem raio grava 0 ou não grava centro). */
function raioDoFiltro(f) {
  const km = f?.__raio?.centro ? Number(f.__raio.km) : (f?.raioLat != null ? Number(f.raioKm) : 0);
  return km > 0 && lista(f?.cidades).length ? km : 0;
}

/** Caminho da busca já filtrada. Sem estado a Busca não pesquisa: devolve a busca simples. */
export function caminhoBusca(f) {
  if (!f?.estado) return '/#/buscar';
  const q = new URLSearchParams({ estado: String(f.estado) });
  const raio = raioDoFiltro(f);
  for (const k of LISTAS) {
    const v = lista(f[k]);
    // Bairro só vale com cidade e fora do raio (mesma regra da tela).
    if (!v.length || (k === 'bairros' && (raio || !lista(f.cidades).length))) continue;
    // Um item só leva `|` no fim quando tem vírgula, para a leitura não o confundir com a lista antiga.
    q.set(k, v.join('|') + (v.length === 1 && v[0].includes(',') ? '|' : ''));
  }
  for (const k of TEXTOS) if (f[k]) q.set(k, String(f[k]));
  if (Number(f.descontoMin) > 0) q.set('descontoMin', String(Number(f.descontoMin)));
  if (f.aceitaProposta) q.set('aceitaProposta', '1');
  if (raio) q.set('raio', String(raio));
  return `/#/buscar?${q.toString()}`;
}

/** Parâmetros da URL → `{ filtros, raioKm }`, ou null quando o link não traz filtro. */
export function lerLinkBusca(p) {
  if (!p?.estado) return null;
  const partes = (v) => String(v || '').split(String(v || '').includes('|') ? '|' : ',').map((x) => x.trim()).filter(Boolean);
  const cidades = partes(p.cidades);
  const km = Number(p.raio);
  return {
    raioKm: km > 0 && km <= 500 && cidades.length ? km : 0,
    filtros: {
      tipos: partes(p.tipos || p.tipo),
      estado: p.estado,
      cidades,
      bairros: cidades.length ? partes(p.bairros) : [],
      raioKm: 0,
      valorMin: p.valorMin || '',
      valorMax: p.valorMax || '',
      modalidades: partes(p.modalidades || p.modalidade),
      pagamento: partes(p.pagamento),
      descontoMin: Number(p.descontoMin) > 0 ? Number(p.descontoMin) : 0,
      intencao: p.intencao || '',
      prazo: p.prazo || '',
      resultadoLeilao: p.resultadoLeilao || '',
      aceitaProposta: p.aceitaProposta === '1',
    },
  };
}

/**
 * Qual filtro o botão do e-mail abre: o SALVO mais recente (é o contrato do cliente); sem salvo, a última busca,
 * mas só se incluir a cidade de que o e-mail fala. Senão null: a tela abre na cidade do cadastro, como antes.
 */
export function filtroDoEmail(salvos, ultimaBusca, cidadeDoEmail, normalizar) {
  const salvo = (salvos || []).find((f) => f?.estado);
  if (salvo) return salvo;
  if (!ultimaBusca?.estado) return null;
  if (!cidadeDoEmail) return ultimaBusca;
  const alvo = normalizar(cidadeDoEmail);
  return lista(ultimaBusca.cidades).some((c) => normalizar(c) === alvo) ? ultimaBusca : null;
}
