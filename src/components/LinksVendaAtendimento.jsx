import React, { useEffect, useState } from 'react';
import { Link2, Copy, Check, ChevronDown } from 'lucide-react';
import { supabase } from '../utils/supabase';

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

export function montarLinksVenda({ planos = [], cursos = [], ebooks = [] }, canal) {
  const itens = [];
  const plano = (key, conteudo) => {
    const p = planos.find((x) => x.plano_key === key && x.ativo);
    if (p) itens.push({ grupo: 'Assinatura', titulo: p.nome, preco: `${brl(p.preco)}/mês`, url: `${SITE}/?${utm(canal, conteudo)}#/planos` });
  };
  plano('top2', 'plano_pro');
  plano('veiculos', 'plano_veiculos');
  plano('combo', 'plano_combo');
  for (const c of cursos.filter((x) => x.ativo && Number(x.preco) > 0)) {
    itens.push({ grupo: 'Curso', titulo: c.titulo, preco: brl(c.preco), url: `${SITE}/p/curso/${c.id}?${utm(canal, 'curso')}` });
  }
  for (const e of ebooks.filter((x) => x.ativo && Number(x.preco) > 0)) {
    itens.push({ grupo: 'E-book', titulo: e.titulo, preco: brl(e.preco), url: `${SITE}/p/ebook/${e.id}?${utm(canal, 'ebook')}` });
  }
  itens.push({ grupo: 'Grátis', titulo: 'Conta grátis (ver os imóveis)', preco: 'R$ 0', url: `${SITE}/?${utm(canal, 'conta_gratis')}` });
  return itens;
}

export default function LinksVendaAtendimento({ canal, onInserir, compacto = false }) {
  const [aberto, setAberto] = useState(!compacto);
  const [dados, setDados] = useState({ carregando: true, erro: '', itens: [] });
  const [copiado, setCopiado] = useState('');

  useEffect(() => {
    let vivo = true;
    (async () => {
      const [pl, cu, eb] = await Promise.all([
        supabase.from('planos_config').select('plano_key,nome,preco,ativo').in('plano_key', ['top2', 'veiculos', 'combo']),
        supabase.from('cursos_admin').select('id,titulo,preco,ativo').eq('ativo', true),
        supabase.from('ebooks_admin').select('id,titulo,preco,ativo').eq('ativo', true).order('criado_em', { ascending: true }),
      ]);
      if (!vivo) return;
      const erro = pl.error || cu.error || eb.error;
      // Falha de leitura é AVISO, nunca "nenhum produto" (forma #2 do CLAUDE.md).
      if (erro) { setDados({ carregando: false, erro: erro.message || 'falha ao ler o catálogo', itens: [] }); return; }
      setDados({ carregando: false, erro: '', itens: montarLinksVenda({ planos: pl.data || [], cursos: cu.data || [], ebooks: eb.data || [] }, canal) });
    })().catch((e) => { if (vivo) setDados({ carregando: false, erro: e?.message || 'falha de rede', itens: [] }); });
    return () => { vivo = false; };
  }, [canal]);

  const copiar = async (url) => {
    try { await navigator.clipboard.writeText(url); setCopiado(url); setTimeout(() => setCopiado(''), 1500); }
    catch (e) { console.warn('[links-venda] área de transferência recusada, mostro o link:', e?.message || e); window.prompt('Copie o link:', url); }
  };

  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, marginBottom: 8, background: '#fafafa' }}>
      <button type="button" onClick={() => setAberto((v) => !v)}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 800, color: '#334155' }}>
        <Link2 size={14} /> Links de venda
        <ChevronDown size={14} style={{ marginLeft: 'auto', transform: aberto ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
      </button>
      {aberto && (
        <div style={{ padding: '0 10px 8px', display: 'grid', gap: 4, maxHeight: 220, overflowY: 'auto' }}>
          {dados.carregando && <div style={{ fontSize: 12, color: '#94a3b8', padding: 4 }}>Carregando…</div>}
          {dados.erro && <div style={{ fontSize: 12, color: '#b91c1c', padding: 4 }}>Não consegui ler os produtos agora ({dados.erro}). Atualize a página.</div>}
          {dados.itens.map((it) => (
            <div key={it.url} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, background: 'white', border: '1px solid #f1f5f9', borderRadius: 8, padding: '5px 8px' }}>
              <span style={{ fontSize: 10, fontWeight: 800, color: '#64748b', minWidth: 62 }}>{it.grupo}</span>
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#111' }} title={it.titulo}>{it.titulo}</span>
              <span style={{ color: '#047857', fontWeight: 700, whiteSpace: 'nowrap' }}>{it.preco}</span>
              {onInserir && (
                <button type="button" onClick={() => onInserir(it.url)} title="Pôr o link na resposta"
                  style={{ border: '1px solid #e2e8f0', background: '#111', color: 'white', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>Inserir</button>
              )}
              <button type="button" onClick={() => copiar(it.url)} title="Copiar o link"
                style={{ border: '1px solid #e2e8f0', background: 'white', borderRadius: 6, padding: 4, cursor: 'pointer', display: 'flex' }}>
                {copiado === it.url ? <Check size={13} color="#047857" /> : <Copy size={13} color="#64748b" />}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
