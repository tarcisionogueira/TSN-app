// AMOSTRA DO RELATÓRIO DE MERCADO (29/12): o link do anúncio é escrito pela pesquisa, sem conferência, e abria página
// expirada ou de outro imóvel (mesmo defeito já corrigido no Índice). No lugar dele, uma busca pelo que a amostra descreve.
export function buscaDaAmostra(a) {
  let site = '';
  try { if (a?.url) site = new URL(a.url).hostname.replace(/^www\./, '').replace(/\.com(\.br)?$/, ''); } catch { /* link malformado: busca sem portal */ }
  const termos = [site || a?.fonte, String(a?.descricao || '').slice(0, 110)].filter(Boolean).join(' ').trim();
  return a?.descricao ? `https://www.google.com/search?q=${encodeURIComponent(termos)}` : null;
}
