#!/usr/bin/env node
/**
 * LOCAL PELO DOCUMENTO GUARDADO (#371, 30/11) — lote ativo sem UF/cidade cuja página não diz onde fica.
 *
 * Os ~159 restantes da #371 não têm o lugar em NENHUM texto da página (título, descrição, slug do lote e do
 * evento já são lidos pelo gatilho trg_local_do_texto). Mas a maioria tem edital/matrícula GUARDADO no nosso
 * storage (imovel_anexos.storage_path) — só nunca foi lido, porque a leitura acontece ao gerar relatório.
 *
 * O que faz: para cada lote, lê o TEXTO dos documentos guardados (pdf-parse, sem IA, custo zero), na ordem
 * matrícula → edital → regras → laudo → outro, recorta só os trechos de LOCALIZAÇÃO ("situado/localizado …",
 * "município de …", "Registro de Imóveis … de …", "X/UF") e passa esses trechos pela MESMA função do banco que o
 * gatilho usa (public.local_do_texto — só município do IBGE; precisão medida em 28/10: UF 99,8%, cidade 98,6%).
 * Recortar evita o falso positivo do edital inteiro (endereço do leiloeiro, foro de eleição, sede do banco).
 *
 * Seguro por padrão: SÓ MOSTRA (seco). `APLICAR=1` grava cidade/estado com PATCH condicional
 * (só onde o estado ainda está vazio), linha a linha, com prova (return=representation).
 *
 *   node scripts/backfill-local-documento.mjs            # seco: mostra o que gravaria
 *   APLICAR=1 node scripts/backfill-local-documento.mjs  # grava
 * Requer VITE_SUPABASE_URL e SUPABASE_SERVICE_KEY (o ~/.bidpro-runner.env do runner de casa basta).
 */
import { carregarPDFParse } from '../api/_pdf-safe.js';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
const APLICAR = process.env.APLICAR === '1';
const LIMITE = Number(process.env.LIMITE || 400);
// Lotes que a conferência humana do seco recusou (prefixo do id, separados por vírgula): suspeitos e não-imóveis.
const EXCLUIR = String(process.env.EXCLUIR || '').split(',').map((x) => x.trim()).filter(Boolean);
if (!SB || !KEY) { console.error('Defina VITE_SUPABASE_URL e SUPABASE_SERVICE_KEY.'); process.exit(2); }
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

async function ler(path) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: H });
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
  return r.json();
}
async function baixar(storagePath) {
  const r = await fetch(`${SB}/storage/v1/object/documentos/${storagePath}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!r.ok) return { erro: `storage HTTP ${r.status}` };
  return { buf: Buffer.from(await r.arrayBuffer()) };
}

const ORDEM = ['matricula', 'matricula_registrada', 'edital', 'regras_venda', 'laudo', 'outro'];
// Trechos que falam de ONDE O IMÓVEL ESTÁ. Fora de propósito: "foro", "sede", "escritório", "leiloeiro".
const RE_TRECHO = /(situad[oa]|localizad[oa]|sito\b|sita\b|munic[ií]pio\s+(?:e\s+comarca\s+)?de|registro\s+de\s+im[oó]veis|cart[oó]rio\s+de\s+registro|zona\s+urbana\s+de|perímetro\s+urbano\s+de|\b[A-ZÀ-Ú][A-Za-zÀ-ú' ]{2,40}\s*[\/-]\s*[A-Z]{2}\b)/;
const RE_NAO = /\b(foro|sede|escrit[óo]rio|leiloeir|CNPJ|e-?mail|telefone|whatsapp)\b/i;

function trechosDeLocal(texto) {
  const linhas = texto.replace(/\r/g, '').split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const achados = [];
  for (const l of linhas) {
    if (l.length < 8 || l.length > 400) continue;
    if (RE_TRECHO.test(l) && !RE_NAO.test(l)) achados.push(l);
    if (achados.length >= 12) break;
  }
  return achados.join(' \n ');
}

async function localDoTexto(titulo, descricao, url) {
  const r = await fetch(`${SB}/rest/v1/rpc/local_do_texto`, { method: 'POST', headers: H, body: JSON.stringify({ p_titulo: titulo || '', p_descricao: descricao, p_url: url || '' }) });
  if (!r.ok) throw new Error(`local_do_texto HTTP ${r.status}`);
  const j = await r.json();
  return (Array.isArray(j) ? j[0] : j) || {};   // função com OUT params volta objeto, não lista
}

async function main() {
  const PDFParse = await carregarPDFParse();
  const lotes = await ler(`imoveis_leilao?ativo=eq.true&or=(estado.is.null,estado.not.match.%5E%5BA-Z%5D%7B2%7D%24)&select=id,fonte,titulo,url_lote,cidade,estado&limit=${LIMITE}`);
  console.log(`${lotes.length} lote(s) ativo(s) sem UF · modo ${APLICAR ? 'APLICAR' : 'SECO'}`);
  const placar = { resolvidos: 0, sem_documento: 0, sem_texto: 0, sem_local: 0, gravados: 0, falhas: 0 };
  for (const l of lotes) {
    if (EXCLUIR.some((p) => l.id.startsWith(p))) { console.log(`  – ${l.fonte} ${l.id.slice(0, 8)} excluído pela conferência`); continue; }
    const anexos = (await ler(`imovel_anexos?imovel_id=eq.${l.id}&storage_path=not.is.null&select=tipo,nome,storage_path`))
      .filter((a) => /\.pdf$/i.test(a.storage_path || a.nome || '') || !/\.(jpe?g|png|gif|webp|docx?)$/i.test(a.storage_path || ''))
      .sort((a, b) => (ORDEM.indexOf(a.tipo) + 1 || 99) - (ORDEM.indexOf(b.tipo) + 1 || 99));
    if (!anexos.length) { placar.sem_documento++; continue; }
    let resp = null; let leuAlgum = false; let origem = '';
    for (const a of anexos.slice(0, 4)) {
      const { buf, erro } = await baixar(a.storage_path);
      if (!buf) { console.log(`  · ${l.fonte} ${l.id.slice(0, 8)} ${a.tipo}: ${erro}`); continue; }
      let texto = '';
      let parser = null;
      try { parser = new PDFParse({ data: buf }); texto = String((await parser.getText())?.text || ''); }
      catch (e) { console.log(`  · ${l.fonte} ${l.id.slice(0, 8)} ${a.tipo}: pdf ${String(e?.message || e).slice(0, 60)}`); continue; }
      finally { try { await parser?.destroy?.(); } catch { /* liberar memória do pdf.js; falha aqui não muda o resultado */ } }
      if (texto.trim().length < 50) continue;
      leuAlgum = true;
      const trechos = trechosDeLocal(texto);
      if (!trechos) continue;
      const o = await localDoTexto('', trechos, '');
      if (o?.uf) { resp = o; origem = `${a.tipo} (${o.via || '?'})`; break; }
    }
    if (!leuAlgum) { placar.sem_texto++; continue; }
    if (!resp) { placar.sem_local++; continue; }
    placar.resolvidos++;
    console.log(`  ✓ ${l.fonte.padEnd(22)} ${l.id.slice(0, 8)} → ${resp.cidade || '(sem cidade)'}/${resp.uf}  via ${origem}  · "${String(l.titulo || '').slice(0, 60)}"`);
    if (!APLICAR) continue;
    const corpo = { estado: resp.uf }; if (resp.cidade && !l.cidade) corpo.cidade = resp.cidade;
    const up = await fetch(`${SB}/rest/v1/imoveis_leilao?id=eq.${l.id}&or=(estado.is.null,estado.not.match.%5E%5BA-Z%5D%7B2%7D%24)`, {
      method: 'PATCH', headers: { ...H, Prefer: 'return=representation' }, body: JSON.stringify(corpo),
    });
    const linhas = up.ok ? await up.json().catch(() => []) : [];
    if (linhas.length === 1) placar.gravados++;
    else { placar.falhas++; console.log(`    ✗ não gravou (HTTP ${up.status})`); }
  }
  console.log('\nPLACAR', JSON.stringify(placar));
}

main().catch((e) => { console.error('falhou:', e?.message || e); process.exit(1); });
