// Link do PDF de um produto (29/12): o cadastro só tem o caminho; quem confere a compra e gera o link curto é o servidor.
import { apiCall } from './apiCall';

export async function linkDoArquivo({ tipo, id, i = 0 }) {
  const r = await apiCall(`/api/arquivo-produto?tipo=${tipo}&id=${encodeURIComponent(id)}&i=${i}`);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.url) throw new Error(d.error || `HTTP ${r.status}`);
  return d.url;
}
