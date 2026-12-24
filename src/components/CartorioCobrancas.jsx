import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Receipt, Copy, Send, XCircle, ExternalLink, CheckCircle2 } from 'lucide-react';
import { apiCall } from '../utils/apiCall';

/**
 * COBRANÇA DOS SERVIÇOS DE CARTÓRIO (11/12, dono) — aba Registro do arremate. Endpoint: /api/cartorio-servico.
 *  · Tabela do dono: honorário BidPro + custas repassadas pelo valor exato. Arremate do dono = isento (nada é cobrado).
 *  · Registro/averbação: "Cobrar do cliente" gera o honorário; o envio à ONR só libera pago. O boleto do cartório vira
 *    cobrança das custas sozinho (cron); se a ONR não trouxer o valor, informe aqui.
 *  · Matrículas são cobradas no bloco "Matrícula atualizada" (o pedido sai sozinho quando o cliente paga).
 * Mudou algo em outro bloco? Ele dispara `cartorio-mudou` e esta lista recarrega.
 */
const inp = { padding: '7px 9px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 12.5, boxSizing: 'border-box', fontFamily: 'inherit' };
const btn = (bg, cor = 'white') => ({ padding: '6px 10px', border: bg === 'white' ? '1px solid #cbd5e1' : 'none', borderRadius: 8, background: bg, color: cor, fontWeight: 700, fontSize: 11.5, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 });
const brl = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const dt = (v) => (v ? new Date(v).toLocaleDateString('pt-BR') : '');

const STATUS = {
  aguardando_pagamento: ['Aguardando pagamento do cliente', '#92400e', '#fef3c7'],
  pago: ['Pago · pedindo na ONR', '#1e40af', '#dbeafe'],
  aguardando_credito: ['Pago · compre crédito na ONR', '#9a3412', '#ffedd5'],
  liberado: ['Honorário pago · pode protocolar', '#166534', '#dcfce7'],
  protocolado: ['Protocolado · aguardando boleto do cartório', '#1e40af', '#dbeafe'],
  custas_cobradas: ['Custas cobradas · aguardando cliente', '#92400e', '#fef3c7'],
  custas_pagas: ['Pague o boleto da ONR', '#9a3412', '#ffedd5'],
  concluido: ['Concluído', '#166534', '#dcfce7'],
  cancelado: ['Cancelado', '#475569', '#f1f5f9'],
  erro: ['Travado na ONR', '#991b1b', '#fee2e2'],
};
const OPERACOES = [
  { id: 5, tipo: 'registro', rotulo: 'Registro da carta de arrematação / ordem judicial' },
  { id: 1, tipo: 'registro', rotulo: 'Registro de escritura pública' },
  { id: 4, tipo: 'registro', rotulo: 'Registro de contrato do banco' },
  { id: 2, tipo: 'registro', rotulo: 'Registro de instrumento particular' },
  { id: 7, tipo: 'averbacao', rotulo: 'Averbação por requerimento' },
  { id: 6, tipo: 'averbacao', rotulo: 'Averbação de cancelamento de garantia' },
  { id: 14, tipo: 'averbacao', rotulo: 'Averbação de cancelamento de indisponibilidade' },
];

export default function CartorioCobrancas({ arr }) {
  const [st, setSt] = useState(null);
  const [erro, setErro] = useState('');
  const [msg, setMsg] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [op, setOp] = useState('');
  const [custas, setCustas] = useState({});

  const carregar = useCallback(async () => {
    try {
      const r = await apiCall(`/api/cartorio-servico?arrematado_id=${arr.id}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      setSt(j); setErro('');
    } catch (e) { setErro(e.message || 'Não foi possível ler as cobranças de cartório.'); }
  }, [arr.id]);
  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { const f = () => carregar(); window.addEventListener('cartorio-mudou', f); return () => window.removeEventListener('cartorio-mudou', f); }, [carregar]);

  const post = async (chave, body) => {
    setOcupado(chave); setErro(''); setMsg('');
    try {
      const r = await apiCall('/api/cartorio-servico', { method: 'POST', body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      if (j.ok === false) throw new Error(j.erro || 'Não deu certo.');
      await carregar();
      return j;
    } catch (e) { setErro(e.message); return null; } finally { setOcupado(''); }
  };

  if (!st && !erro) return <div style={{ fontSize: 12, color: '#64748b' }}><Loader2 size={12} style={{ animation: 'spin 1s linear infinite', verticalAlign: -2 }} /> Lendo as cobranças de cartório…</div>;
  const p = st?.precos || {};
  const operacao = OPERACOES.find((o) => String(o.id) === String(op));

  const abrir = async () => {
    if (!operacao) { setErro('Escolha a operação.'); return; }
    const pr = p[operacao.tipo];
    if (!window.confirm(st.isento
      ? `${operacao.rotulo}\n\nArremate seu: sem honorário. O serviço fica liberado para protocolar.`
      : `${operacao.rotulo}\n\nCobrar do cliente o honorário de ${brl(pr?.honorario)} agora (até 3x no cartão)? Vai pelo WhatsApp com o link (se não sair, copie o link e mande). As custas do cartório são cobradas depois, pelo valor exato do boleto.`)) return;
    const j = await post('abrir', { acao: 'abrir', arrematado_id: arr.id, tipo: operacao.tipo, id_tipo_servico: operacao.id });
    if (j) { setOp(''); setMsg(j.cobranca ? `Cobrança criada.${j.whatsapp?.enviado ? ' Enviada no WhatsApp.' : ` WhatsApp não saiu (${j.whatsapp?.motivo || 'motivo desconhecido'}): mande o link.`}` : 'Liberado para protocolar.'); }
  };

  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, background: '#fff', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Receipt size={15} color="#0D63DB" />
        <strong style={{ fontSize: 13, color: '#111' }}>Cobrança dos serviços de cartório</strong>
        {st?.isento
          ? <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: '#dcfce7', color: '#166534' }}>Arremate seu: sem honorário</span>
          : <span style={{ fontSize: 10.5, color: '#64748b' }}>Honorário: visualização {brl(p.visualizacao?.honorario)} · inteiro teor {brl(p.inteiro_teor?.honorario)} · averbação {brl(p.averbacao?.honorario)} · registro {brl(p.registro?.honorario)} — custas à parte, pelo valor exato</span>}
      </div>
      {(st?.servicos_catalogo || []).length > 0 && <div style={{ fontSize: 11.5, color: '#1e40af', background: '#eff6ff', borderRadius: 8, padding: '6px 10px' }}>Este arremate tem "{st.servicos_catalogo[0].servico_nome}" contratado no catálogo de serviços (bloco abaixo): o registro é cobrado por lá. Aqui ficam matrículas e averbações.</div>}
      {erro && <div style={{ fontSize: 12, color: '#991b1b', background: '#fee2e2', borderRadius: 8, padding: '7px 10px' }}>{erro}</div>}
      {msg && <div style={{ fontSize: 12, color: '#166534', background: '#f0fdf4', borderRadius: 8, padding: '7px 10px' }}>{msg}</div>}

      {(st?.servicos || []).map((s) => {
        // Boleto do cartório pago direto pelo cliente (17/12): rótulos próprios, as custas não passam pela BidPro.
        const direto = s.parametros?.custas_direto && ['custas_cobradas', 'custas_pagas'].includes(s.status);
        const [rot, cor, fundo] = direto
          ? (s.status === 'custas_cobradas' ? ['Boleto do cartório com o cliente (paga direto)', '#92400e', '#fef3c7'] : ['Comprovante recebido · conferir e concluir', '#9a3412', '#ffedd5'])
          : STATUS[s.status] || [s.status, '#475569', '#f1f5f9'];
        const cobAberta = s.status === 'custas_cobradas' ? s.cobranca_custas : s.status === 'aguardando_pagamento' ? s.cobranca : null;
        return (
          <div key={s.id} style={{ border: '1px solid #f1f5f9', borderRadius: 10, padding: 9, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: '#334155' }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <strong style={{ color: '#111' }}>{s.rotulo}</strong>
              {s.parametros?.matricula && <span>· matrícula {s.parametros.matricula}</span>}
              <span style={{ fontSize: 10.5, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: fundo, color: cor }}>{rot}</span>
              <span style={{ color: '#94a3b8', marginLeft: 'auto' }}>#{s.id} · {dt(s.criado_em)}</span>
            </div>
            <div style={{ color: '#475569' }}>
              {s.isento ? 'Sem honorário (arremate seu).' : <>Honorário {brl(s.honorario)}{Number(s.custo_estimado) > 0 ? ` + custo estimado ${brl(s.custo_estimado)}` : ''}{s.cobranca?.status === 'paga' ? ' · pago' : ''}</>}
              {s.custas_valor != null && <> · custas {brl(s.custas_valor)}{s.cobranca_custas?.status === 'paga' ? ' (pagas pelo cliente)' : ''}</>}
              {s.custo_real != null && Number(s.custo_estimado) > 0 && <> · custo real {brl(s.custo_real)}</>}
              {(s.comprovantes || []).length > 0 && <> · <CheckCircle2 size={11} color="#166534" style={{ verticalAlign: -1 }} /> {s.comprovantes.length} comprovante(s) recebido(s)</>}
            </div>
            {s.wa_motivo && <div style={{ fontSize: 11, color: /NÃO/.test(s.wa_motivo) ? '#92400e' : '#64748b' }}>WhatsApp: {s.wa_motivo}{s.wa_ultimo_em ? ` (${dt(s.wa_ultimo_em)})` : ''}</div>}
            {s.erro && <div style={{ fontSize: 11, color: '#991b1b' }}>ONR: {s.erro}</div>}
            {s.status === 'aguardando_credito' && s.parametros?.credito_boleto?.url && (
              <a href={s.parametros.credito_boleto.url} target="_blank" rel="noopener noreferrer" style={{ ...btn('white', '#9a3412'), textDecoration: 'none', alignSelf: 'flex-start' }}><ExternalLink size={11} /> Boleto de crédito ONR {brl(s.parametros.credito_boleto.valor)} · o pedido sai sozinho quando compensar</a>
            )}
            {st.pode_gravar && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {cobAberta?.link && (
                  <>
                    <button style={btn('white', '#0D63DB')} onClick={() => { navigator.clipboard?.writeText(cobAberta.link); setMsg('Link copiado.'); }}><Copy size={11} /> Copiar link</button>
                    <button style={btn('white', '#0D63DB')} disabled={ocupado === `w${s.id}`} onClick={async () => { const j = await post(`w${s.id}`, { acao: 'reenviar', id: s.id }); if (j) setMsg('Cobrança reenviada no WhatsApp.'); }}><Send size={11} /> {ocupado === `w${s.id}` ? '…' : 'Reenviar no WhatsApp'}</button>
                  </>
                )}
                {['liberado', 'protocolado'].includes(s.status) && !s.isento && (
                  <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                    <input style={{ ...inp, width: 120 }} placeholder="Custas (R$)" value={custas[s.id] || ''} onChange={(e) => setCustas({ ...custas, [s.id]: e.target.value })} />
                    <button style={btn('#0D63DB')} disabled={ocupado === `c${s.id}` || !custas[s.id]}
                      onClick={async () => { if (!window.confirm(`Cobrar do cliente R$ ${custas[s.id]} de custas do cartório (valor do boleto)?`)) return; const j = await post(`c${s.id}`, { acao: 'custas', id: s.id, valor: custas[s.id] }); if (j) setMsg('Custas cobradas do cliente.'); }}>
                      {ocupado === `c${s.id}` ? '…' : 'Cobrar custas'}
                    </button>
                  </span>
                )}
                {s.boleto_url && <a href={s.boleto_url} target="_blank" rel="noopener noreferrer" style={{ ...btn('white', '#9a3412'), textDecoration: 'none' }}><ExternalLink size={11} /> Boleto do cartório</a>}
                {(s.status === 'custas_pagas' || (s.status === 'custas_cobradas' && s.parametros?.custas_direto)) && (
                  <button style={btn('#166534')} disabled={ocupado === `o${s.id}`}
                    onClick={async () => { if (!window.confirm(s.parametros?.custas_direto ? 'Confirma que o cliente pagou o boleto direto ao cartório?' : 'Confirma que você pagou o boleto do cartório na ONR?')) return; const j = await post(`o${s.id}`, { acao: 'onr_pago', id: s.id }); if (j) setMsg('Serviço concluído.'); }}>
                    {ocupado === `o${s.id}` ? '…' : s.parametros?.custas_direto ? 'Cliente pagou o cartório · concluir' : 'Paguei o boleto da ONR'}
                  </button>
                )}
                {['aguardando_pagamento', 'liberado', 'custas_cobradas', 'erro'].includes(s.status) && (
                  <button style={btn('white', '#991b1b')} disabled={ocupado === `x${s.id}`}
                    onClick={async () => { if (!window.confirm('Cancelar este serviço? O link de cobrança deixa de ser acompanhado.')) return; await post(`x${s.id}`, { acao: 'cancelar', id: s.id }); }}>
                    <XCircle size={11} /> Cancelar
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}

      {st?.pode_gravar && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <select value={op} onChange={(e) => setOp(e.target.value)} style={{ ...inp, flex: '1 1 260px', minWidth: 0, maxWidth: '100%' }}>
            <option value="">{st.isento ? 'Liberar registro ou averbação…' : 'Cobrar do cliente: registro ou averbação…'}</option>
            {OPERACOES.filter((o) => !(o.tipo === 'registro' && (st.servicos_catalogo || []).length)).map((o) => <option key={o.id} value={o.id}>{o.rotulo} — {st.isento ? 'sem honorário' : brl(p[o.tipo]?.honorario)}</option>)}
          </select>
          <button style={btn('#0D63DB')} disabled={ocupado === 'abrir' || !op} onClick={abrir}>{ocupado === 'abrir' ? 'Criando…' : st.isento ? 'Liberar' : 'Cobrar do cliente'}</button>
        </div>
      )}
      {!st?.isento && <div style={{ fontSize: 10.5, color: '#64748b' }}>Matrícula de visualização e inteiro teor: cobre no bloco "Matrícula atualizada"; o pedido à ONR sai sozinho quando o cliente pagar. Comprovante que o cliente mandar no WhatsApp entra aqui sozinho.</div>}
    </div>
  );
}
