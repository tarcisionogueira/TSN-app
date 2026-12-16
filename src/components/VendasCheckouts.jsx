// VENDAS E CHECKOUTS (Admin → Financeiro, 15/12, dono): quem comprou, quem gerou boleto, quem teve o cartão recusado,
// em qualquer checkout, e DE QUAL checkout veio. Uma linha por compra (12 parcelas = 1 venda). Lê /api/vendas-checkouts,
// que cruza o banco com o Asaas na hora. Se o Asaas não responde, a tela diz que a lista está incompleta.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiCall } from '../utils/apiCall';

const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
// Data pura (vencimento, data do Asaas) não passa por fuso: "2026-12-15" viraria 14/12 à noite em Brasília.
const quando = (v) => {
  if (!v) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;
  return new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
};
const SIT = {
  pago: ['Pago', '#dcfce7', '#166534'], aguardando: ['Aguardando pagamento', '#fef3c7', '#92400e'], vencido: ['Vencido sem pagar', '#ffedd5', '#9a3412'],
  recusado: ['Cartão recusado', '#fee2e2', '#b91c1c'], analise: ['Em análise', '#e0e7ff', '#3730a3'], nao_concluiu: ['Não concluiu', '#f1f5f9', '#475569'],
  link_enviado: ['Link sem pagamento', '#f1f5f9', '#475569'], agendado: ['Mensalidade futura', '#f1f5f9', '#475569'],
  estornado: ['Estornado', '#fce7f3', '#9d174d'], cancelado: ['Cancelado', '#f1f5f9', '#475569'],
};
const MEIO = { cartao: 'Cartão', pix: 'Pix', boleto: 'Boleto' };
const CHECKOUT = { produto: 'Curso e e-book', planos: 'Planos', renovacao: 'Renovação automática', avulsa: 'Cobrança avulsa', cartorio: 'Cartório', honorario: 'Honorário', servico: 'Serviço', direto: 'Fora do app' };
const CARTOES = [
  { k: 'pago', rot: 'Pagos', cor: '#166534', sit: ['pago'] },
  { k: 'aguardando', rot: 'Em aberto', cor: '#92400e', sit: ['aguardando', 'analise', 'link_enviado'] },
  { k: 'recuperar', rot: 'A recuperar', cor: '#b91c1c', sit: ['recusado', 'vencido', 'nao_concluiu'] },
];
const zap = (t) => { const n = String(t || '').replace(/\D/g, ''); return n.length < 10 ? null : `https://wa.me/${n.length <= 11 ? `55${n}` : n}`; };

export default function VendasCheckouts({ onContadores }) {
  const [dias, setDias] = useState(30);
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [lendo, setLendo] = useState(false);
  const [cartao, setCartao] = useState('');
  const [checkout, setCheckout] = useState('');
  const [meio, setMeio] = useState('');
  const [busca, setBusca] = useState('');
  const [equipe, setEquipe] = useState(false);

  const carregar = useCallback(async () => {
    setLendo(true); setErro('');
    try {
      const r = await apiCall(`/api/vendas-checkouts?dias=${dias}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !Array.isArray(j.linhas)) { setD(null); setErro(j.error || `Não consegui carregar as vendas (HTTP ${r.status}).`); return; }
      setD(j); onContadores?.(j.contadores);
    } catch (e) { setD(null); setErro(e?.message || 'Não consegui carregar as vendas.'); } finally { setLendo(false); }
  }, [dias, onContadores]);
  useEffect(() => { carregar(); }, [carregar]);

  // Teste da equipe fica fora dos totais, a um toque de distância.
  const base = useMemo(() => (d?.linhas || []).filter((l) => equipe || !l.interno), [d, equipe]);
  const doFiltro = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return base.filter((l) => (checkout ? l.checkout === checkout : !['agendado'].includes(l.situacao)) && (!meio || l.meio === meio)
      && (!q || [l.nome, l.email, l.telefone, l.produto, l.campanha].some((x) => String(x || '').toLowerCase().includes(q))));
  }, [base, checkout, meio, busca]);
  const doCartao = (c) => doFiltro.filter((l) => c.sit.includes(l.situacao) && !(c.k === 'recuperar' && l.resolvido));
  const atual = CARTOES.find((c) => c.k === cartao);
  const lista = atual ? doCartao(atual) : doFiltro;
  const semAcesso = base.filter((l) => l.pago_sem_acesso);
  const internos = (d?.linhas || []).filter((l) => l.interno).length;
  const campo = { padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 13, background: '#fff', color: '#111' };

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <select aria-label="Período" value={dias} onChange={(e) => setDias(Number(e.target.value))} style={campo}>
          <option value={1}>Últimas 24 horas</option><option value={7}>7 dias</option><option value={30}>30 dias</option><option value={90}>90 dias</option><option value={180}>180 dias</option>
        </select>
        <select aria-label="Checkout" value={checkout} onChange={(e) => setCheckout(e.target.value)} style={campo}>
          <option value="">Todos os checkouts</option>
          {Object.entries(CHECKOUT).map(([k, r]) => { const n = base.filter((l) => l.checkout === k).length; return n || k === checkout ? <option key={k} value={k}>{r} ({n})</option> : null; })}
        </select>
        <select aria-label="Meio de pagamento" value={meio} onChange={(e) => setMeio(e.target.value)} style={campo}>
          <option value="">Todos os meios</option><option value="cartao">Cartão</option><option value="pix">Pix</option><option value="boleto">Boleto</option>
        </select>
        <input aria-label="Buscar" placeholder="Nome, e-mail, WhatsApp ou produto" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ ...campo, flex: '1 1 200px', minWidth: 0 }} />
        <button onClick={carregar} disabled={lendo} style={{ ...campo, fontWeight: 700, cursor: 'pointer' }}>{lendo ? 'Lendo…' : 'Atualizar'}</button>
      </div>

      {erro && <div role="alert" style={{ padding: 14, background: '#fee2e2', color: '#b91c1c', borderRadius: 10, fontSize: 13.5 }}>{erro}</div>}
      {!d && !erro && <div style={{ color: '#64748b', fontSize: 13.5 }}>Carregando as vendas…</div>}
      {d && (
        <div style={{ opacity: lendo ? 0.6 : 1 }}>
          {!d.asaas?.ok && (
            <div role="alert" style={{ padding: 12, background: '#fef3c7', color: '#92400e', borderRadius: 10, fontSize: 13, marginBottom: 12 }}>
              <strong>Lista incompleta:</strong> não consegui ler o Asaas agora ({d.asaas?.erro}). Boletos e cartões de lá podem estar faltando. Toque em Atualizar em instantes.
            </div>
          )}
          {d.asaas?.cortado && <div style={{ padding: 12, background: '#fef3c7', color: '#92400e', borderRadius: 10, fontSize: 13, marginBottom: 12 }}>Há mais cobranças do que cabem neste período. Escolha um período menor para ver todas.</div>}
          {semAcesso.length > 0 && (
            <div role="alert" style={{ padding: 12, background: '#fee2e2', color: '#b91c1c', borderRadius: 10, fontSize: 13, marginBottom: 12 }}>
              <strong>{semAcesso.length === 1 ? '1 pagamento recebido sem baixa no app' : `${semAcesso.length} pagamentos recebidos sem baixa no app`}:</strong> {semAcesso.map((l) => l.nome || l.email || l.produto).join(', ')}. Confira se a pessoa recebeu o acesso.
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: 8, marginBottom: 16 }}>
            {CARTOES.map((c) => {
              const ls = doCartao(c), ativo = cartao === c.k;
              return (
                <button key={c.k} aria-pressed={ativo} onClick={() => setCartao(ativo ? '' : c.k)}
                  style={{ textAlign: 'left', padding: 12, borderRadius: 12, cursor: 'pointer', background: '#fff', border: `${ativo ? 2 : 1}px solid ${ativo ? c.cor : '#e2e8f0'}` }}>
                  <div style={{ fontSize: 12.5, color: '#475569', fontWeight: 700 }}>{c.rot}</div>
                  <div style={{ fontSize: 24, fontWeight: 900, color: c.cor, lineHeight: 1.3 }}>{ls.length}</div>
                  <div style={{ fontSize: 13, color: '#334155' }}>{fmt(ls.reduce((s, l) => s + (Number(l.valor) || 0), 0))}</div>
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 12.5, color: '#475569', marginBottom: 8 }}>
            <span>{lista.length === 1 ? '1 compra ou tentativa' : `${lista.length} compras ou tentativas`}{atual ? ` em "${atual.rot}"` : ''} · lido às {new Date(d.lido_em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
            {internos > 0 && <label style={{ cursor: 'pointer' }}><input type="checkbox" checked={equipe} onChange={(e) => setEquipe(e.target.checked)} /> Mostrar testes da equipe ({internos})</label>}
          </div>

          {!lista.length && <div style={{ padding: 18, border: '1px dashed #cbd5e1', borderRadius: 12, color: '#475569', fontSize: 13.5 }}>Nenhuma compra ou tentativa com esses filtros{d.asaas?.ok ? '.' : ', mas a leitura do Asaas falhou: pode haver.'}</div>}
          {lista.map((l) => {
            const [rot, fundo, cor] = SIT[l.situacao] || [l.situacao, '#f1f5f9', '#475569'];
            const wa = zap(l.telefone);
            return (
              <div key={l.id} style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 14, marginBottom: 8, background: '#fff', display: 'flex', flexWrap: 'wrap', gap: '8px 20px' }}>
                <div style={{ flex: '1 1 230px', minWidth: 0, overflowWrap: 'anywhere' }}>
                  <div style={{ fontSize: 14.5, fontWeight: 800, color: '#111' }}>{l.nome || 'Sem nome'}{l.interno ? ' (equipe/teste)' : ''}</div>
                  <div style={{ fontSize: 12.5, color: '#475569' }}>{l.email || 'sem e-mail'}</div>
                  <div style={{ fontSize: 12.5 }}>{wa ? <a href={wa} target="_blank" rel="noreferrer" style={{ color: '#166534', fontWeight: 700 }}>WhatsApp {l.telefone}</a> : <span style={{ color: '#64748b' }}>sem WhatsApp</span>}</div>
                </div>
                <div style={{ flex: '2 1 260px', minWidth: 0, overflowWrap: 'anywhere', fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
                  <div style={{ fontWeight: 700, color: '#111' }}>{l.produto}</div>
                  <div>Checkout: <strong>{l.checkout_nome}</strong>{l.campanha ? ` · ${l.campanha}` : ''}</div>
                  {(l.origem || l.indicacao) && <div style={{ fontSize: 12.5, color: '#475569' }}>{l.origem ? `Veio de: ${l.origem}` : ''}{l.origem && l.indicacao ? ' · ' : ''}{l.indicacao ? `Indicação: ${l.indicacao}` : ''}</div>}
                  {l.recuperada_de && <div style={{ color: '#166534', fontWeight: 700 }}>Recuperação automática: recusado no {l.recuperada_de}, aprovado no {l.gateway}.</div>}
                  {l.motivo && <div style={{ color: l.situacao === 'pago' ? '#475569' : '#b91c1c' }}>{l.tentativas_recusadas > 1 ? `${l.tentativas_recusadas} recusas. Última: ` : l.situacao === 'pago' ? 'Motivo da recusa anterior: ' : 'Recusa: '}{l.motivo}</div>}
                  {l.resolvido && <div style={{ color: '#166534' }}>Já foi pago de outra forma ou em outra tentativa.</div>}
                </div>
                <div style={{ flex: '1 1 170px', fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
                  <span style={{ display: 'inline-block', padding: '2px 9px', borderRadius: 20, background: fundo, color: cor, fontWeight: 800, fontSize: 12 }}>{rot}</span>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#111' }}>{fmt(l.valor)}</div>
                  <div>{[MEIO[l.meio] || l.meio, l.parcelas > 1 && `${l.parcelas}x`, l.gateway].filter(Boolean).join(' · ') || 'Meio não escolhido'}</div>
                  <div style={{ fontSize: 12.5, color: '#475569' }}>{l.situacao === 'pago' ? `Pago em ${quando(l.pago_em || l.em)}` : `Em ${quando(l.em)}`}</div>
                  {l.vencimento && ['aguardando', 'vencido'].includes(l.situacao) && <div style={{ fontSize: 12.5, color: '#475569' }}>Vence em {quando(l.vencimento)}</div>}
                  {l.link && <a href={l.link} target="_blank" rel="noreferrer" style={{ color: '#0D63DB', fontWeight: 700, fontSize: 12.5 }}>{l.meio === 'boleto' ? 'Abrir boleto' : 'Abrir cobrança'}</a>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
