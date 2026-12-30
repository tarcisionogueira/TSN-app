import React, { useEffect, useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { casaBusca } from '../utils/buscaTexto';

// LINKS DE VENDA À MÃO NO ATENDIMENTO (10/12, dono: "ter de fácil acesso os links para venda tanto
// da assinatura paga como do curso e e-books"). Mesmos produtos e mesmo formato de link que a IA do
// WhatsApp usa (montarCatalogoWa em api/whatsapp-responder.js), lidos AO VIVO de planos_config,
// cursos_admin e ebooks_admin — preço velho ou produto desativado nunca aparece. Só muda a UTM:
// utm_medium=atendimento, para o funil separar a venda do operador da venda da IA.
//
// App é HashRouter: a rota vai depois do "#" e a UTM antes (capturarMarketing lê a query de antes
// do "#"); /p/ebook e /p/curso passam pelo og-share, que redireciona levando a query.
const SITE = 'https://www.bidprobrasil.com.br';
const brl = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const utm = (canal, conteudo) => `utm_source=${encodeURIComponent(canal || 'atendimento')}&utm_medium=atendimento&utm_campaign=operador&utm_content=${conteudo}`;

// REUNIÃO COM O ESPECIALISTA (24/12, dono: "um link para que eu possa encaminhar, disponível no chat do atendimento"). É a mesma
// agenda pública que a IA do WhatsApp oferece (AGENDA_ASSESSORIA); `origem` fica na reserva e separa a do operador da da IA.
export function linkAgenda(canal) {
  return {
    chave: 'link:agenda', grupo: 'Reunião', titulo: 'Agendar reunião com o especialista', preco: 'Gratuito', fixo: true,
    url: `${SITE}/?origem=${encodeURIComponent(`atendimento-${canal || 'chat'}`)}#/agendar`,
  };
}

// Da revista mensal, só a edição mais nova entra na lista de links.
export function soUltimaRevista(ebooks) {
  const lista = ebooks || [];
  const ultima = Math.max(0, ...lista.filter((e) => e.colecao === 'revista').map((e) => Number(e.edicao) || 0));
  return lista.filter((e) => e.colecao !== 'revista' || Number(e.edicao) === ultima);
}

export function montarLinksVenda({ planos = [], cursos = [], ebooks = [], campanhas = [] }, canal) {
  const itens = [linkAgenda(canal)];
  // CONDIÇÃO DE CAMPANHA (11/12, dono): o link com o código (?oferta=) que cobra o preço especial até o prazo.
  // Só chega aqui o código vigente que o servidor devolveu a quem pode fazer campanha (ofertas_campanha_equipe).
  for (const o of campanhas) {
    const prod = (o.produto_tipo === 'curso' ? cursos : ebooks).find((x) => x.id === o.produto_id);
    if (!prod) continue;
    const ate = o.fecha_em ? new Date(o.fecha_em - 1).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : null;
    itens.push({
      chave: `link:campanha:${o.codigo}`, grupo: 'Campanha', titulo: `${prod.titulo} — ${String(o.codigo).startsWith('TURMA-') ? 'só para quem participou da palestra, com bônus' : 'condição especial'}`,
      preco: `${brl(o.preco)} (cheio ${brl(prod.preco)})${ate ? ` · até ${ate}` : ''}`,
      url: `${SITE}/p/${o.produto_tipo}/${o.produto_id}?${utm(canal, 'campanha')}&oferta=${encodeURIComponent(o.codigo)}`,
    });
  }
  const plano = (key, conteudo) => {
    const p = planos.find((x) => x.plano_key === key && x.ativo);
    if (p) itens.push({ chave: `link:plano:${key}`, grupo: 'Assinatura', titulo: p.nome, preco: `${brl(p.preco)}/mês`, url: `${SITE}/?${utm(canal, conteudo)}#/planos` });
  };
  plano('top2', 'plano_pro');
  plano('veiculos', 'plano_veiculos');
  plano('combo', 'plano_combo');
  // `curso_normal`: preço normal; a oferta da palestra só sai pelo link com o código (30/12).
  for (const c of cursos.filter((x) => x.ativo && Number(x.preco) > 0)) {
    itens.push({ chave: `link:curso:${c.id}`, grupo: 'Curso', titulo: c.titulo, preco: brl(c.preco), url: `${SITE}/p/curso/${c.id}?${utm(canal, 'curso_normal')}` });
  }
  for (const e of ebooks.filter((x) => x.ativo && Number(x.preco) > 0 && x.colecao !== 'bonus')) {
    itens.push({ chave: `link:ebook:${e.id}`, grupo: 'E-book', titulo: e.titulo, preco: brl(e.preco), url: `${SITE}/p/ebook/${e.id}?${utm(canal, 'ebook')}` });
  }
  itens.push({ chave: 'link:gratis', grupo: 'Grátis', titulo: 'Conta grátis (ver os imóveis)', preco: 'R$ 0', url: `${SITE}/?${utm(canal, 'conta_gratis')}` });
  return itens;
}

// Frase pronta que vai para a resposta junto com o link — o operador só ajusta se quiser.
export function fraseDoLink(it) {
  if (it.grupo === 'Reunião') return `Para conversar com o nosso especialista, é só escolher o melhor dia e horário por aqui: ${it.url}`;
  if (it.grupo === 'Grátis') return `Você pode criar sua conta grátis e ver os imóveis por aqui: ${it.url}`;
  if (it.grupo === 'Assinatura') return `Segue o link do plano ${it.titulo} (${it.preco}): ${it.url}`;
  if (it.titulo.endsWith(' — só para quem participou da palestra, com bônus')) return `Segue o link da oferta de quem participou da palestra, do "${it.titulo.replace(/ — só para quem participou da palestra, com bônus$/, '')}", com todos os bônus (${it.preco.split(' (')[0]}): ${it.url}`;
  if (it.grupo === 'Campanha') return `Segue o link com a condição especial do "${it.titulo.replace(/ — condição especial$/, '')}" (${it.preco.split(' (')[0]}, válida por tempo limitado): ${it.url}`;
  if (it.grupo === 'Curso') return `Segue o link do curso "${it.titulo}" (${it.preco}): ${it.url}`;
  return `Segue o link do e-book "${it.titulo}" (${it.preco}): ${it.url}`;
}

const COR = {
  Reunião: { emoji: '📅', cor: '#0f766e', bg: '#ccfbf1' },
  Assinatura: { emoji: '💎', cor: '#1d4ed8', bg: '#dbeafe' },
  Campanha: { emoji: '🎟️', cor: '#b91c1c', bg: '#fee2e2' },
  Curso: { emoji: '🎓', cor: '#7c3aed', bg: '#ede9fe' },
  'E-book': { emoji: '📘', cor: '#b45309', bg: '#fef3c7' },
  Grátis: { emoji: '🆓', cor: '#047857', bg: '#d1fae5' },
};

// Soma +1 no uso do atalho. Falhar aqui só perde a ordem da lista, nunca o envio.
export async function contarUsoAtalho(chave) {
  const { error } = await supabase.rpc('atendimento_atalho_usado', { p_chave: chave });
  if (error) console.warn('[links-venda] uso não contado:', error.message);
}

// 10/12 (dono): cartões com o nome inteiro, preço e a frase que vai na resposta; a lista sobe pelos
// mais usados (atendimento_atalhos_uso, somado por Inserir/Copiar via RPC que confere o papel).
export default function LinksVendaAtendimento({ canal, onInserir }) {
  const [dados, setDados] = useState({ carregando: true, erro: '', itens: [] });
  const [usos, setUsos] = useState({});
  const [copiado, setCopiado] = useState('');
  const [busca, setBusca] = useState('');

  useEffect(() => {
    let vivo = true;
    (async () => {
      const [pl, cu, eb, us, oc] = await Promise.all([
        supabase.from('planos_config').select('plano_key,nome,preco,ativo').in('plano_key', ['top2', 'veiculos', 'combo']),
        supabase.from('cursos_admin').select('id,titulo,preco,ativo').eq('ativo', true),
        supabase.from('ebooks_admin').select('id,titulo,preco,ativo,colecao,edicao').eq('ativo', true).order('criado_em', { ascending: true }),
        supabase.from('atendimento_atalhos_uso').select('chave,usos,ultimo_em'),
        supabase.rpc('ofertas_campanha_equipe'),
      ]);
      if (!vivo) return;
      const erro = pl.error || cu.error || eb.error;
      // Falha de leitura é AVISO, nunca "nenhum produto" (forma #2 do CLAUDE.md).
      if (erro) { setDados({ carregando: false, erro: erro.message || 'falha ao ler o catálogo', itens: [] }); return; }
      // Sem o ranking a lista só perde a ordem — não some. Registra o motivo e segue.
      if (us.error) console.warn('[links-venda] ordem por uso indisponível:', us.error.message);
      // Sem os códigos some só o link com desconto; os de preço cheio continuam. O motivo fica registrado.
      if (oc.error) console.warn('[links-venda] links de campanha indisponíveis:', oc.error.message);
      setUsos(Object.fromEntries((us.data || []).map((u) => [u.chave, u])));
      setDados({ carregando: false, erro: '', itens: montarLinksVenda({ planos: pl.data || [], cursos: cu.data || [], ebooks: soUltimaRevista(eb.data), campanhas: (oc.data || []).map((o) => ({ ...o, fecha_em: o.fecha_em ? new Date(o.fecha_em).getTime() : null })) }, canal) });
    })().catch((e) => { if (vivo) setDados({ carregando: false, erro: e?.message || 'falha de rede', itens: [] }); });
    return () => { vivo = false; };
  }, [canal]);

  const contar = async (chave) => {
    setUsos((u) => ({ ...u, [chave]: { ...(u[chave] || {}), usos: (u[chave]?.usos || 0) + 1, ultimo_em: new Date().toISOString() } }));
    await contarUsoAtalho(chave);
  };

  const copiar = async (it) => {
    contar(it.chave);
    try { await navigator.clipboard.writeText(it.url); setCopiado(it.url); setTimeout(() => setCopiado(''), 1500); }
    catch (e) { console.warn('[links-venda] área de transferência recusada, mostro o link:', e?.message || e); window.prompt('Copie o link:', it.url); }
  };

  const lista = dados.itens
    .filter((it) => casaBusca(`${it.grupo} ${it.titulo} ${it.preco} ${fraseDoLink(it).replace(it.url, '')}`, busca))
    .sort((a, b) => Number(!!b.fixo) - Number(!!a.fixo) || (usos[b.chave]?.usos || 0) - (usos[a.chave]?.usos || 0)
      || String(usos[b.chave]?.ultimo_em || '').localeCompare(String(usos[a.chave]?.ultimo_em || '')));

  return (
    <div>
      <input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="🔍 Digite para buscar pelo nome do produto, tipo ou preço…"
        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 12px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13.5, marginBottom: 4 }} />
      {!dados.carregando && !dados.erro && (
        <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>
          {busca.trim() ? `${lista.length} de ${dados.itens.length} links` : `${dados.itens.length} links · os mais usados primeiro`}
        </div>
      )}
      {busca.trim() && !lista.length && !dados.carregando && <div style={{ fontSize: 12, color: '#92400e', marginBottom: 6 }}>Nenhum produto com “{busca.trim()}”.</div>}
      {dados.carregando && <div style={{ fontSize: 12, color: '#94a3b8', padding: 4 }}>Carregando…</div>}
      {dados.erro && <div style={{ fontSize: 12, color: '#b91c1c', padding: 4 }}>Não consegui ler os produtos agora ({dados.erro}). Atualize a página.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
        {lista.map((it) => {
          const c = COR[it.grupo] || COR['E-book'];
          const n = usos[it.chave]?.usos || 0;
          return (
            <div key={it.chave} style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 11, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 10, fontWeight: 800, padding: '2px 7px', borderRadius: 8, background: c.bg, color: c.cor }}>{c.emoji} {it.grupo}</span>
                {n > 0 && <span style={{ fontSize: 10, color: '#94a3b8' }}>usado {n}×</span>}
                <span style={{ marginLeft: 'auto', color: '#047857', fontWeight: 800, fontSize: 12.5 }}>{it.preco}</span>
              </div>
              <div style={{ fontWeight: 800, fontSize: 13, color: '#111', lineHeight: 1.3 }}>{it.titulo}</div>
              <div style={{ fontSize: 11.5, color: '#475569', background: '#f8fafc', borderRadius: 7, padding: '5px 7px', lineHeight: 1.4, wordBreak: 'break-word' }}>
                {fraseDoLink(it).replace(it.url, '').trim()} <span style={{ color: '#0D63DB' }}>link</span>
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                {onInserir && (
                  <button type="button" onClick={() => { contar(it.chave); onInserir(fraseDoLink(it)); }} title="Põe a frase com o link na resposta"
                    style={{ flex: 1, border: 'none', background: '#111', color: 'white', borderRadius: 8, padding: '6px 8px', fontSize: 12, fontWeight: 800, cursor: 'pointer' }}>Inserir na resposta</button>
                )}
                <button type="button" onClick={() => copiar(it)} title="Copiar só o link"
                  style={{ border: '1px solid #e2e8f0', background: 'white', borderRadius: 8, padding: '6px 8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4, fontSize: 11.5, color: '#334155' }}>
                  {copiado === it.url ? <Check size={13} color="#047857" /> : <Copy size={13} color="#64748b" />} Link
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
