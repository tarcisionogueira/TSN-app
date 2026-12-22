import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiCall } from '../utils/apiCall';
import ClienteCadastroPicker from './ClienteCadastroPicker';

/**
 * "Quer matrícula atualizada antes de enviar ao jurídico?" (12/12, pedido do dono). Mora dentro da prévia do envio ao
 * jurídico (EnviarEmailCasoLote). Escolhendo matrícula, o envio NÃO sai agora: é agendado em /api/juridico-agendar —
 * o cliente do caso recebe a cobrança no WhatsApp, paga, a ONR entrega e o cron manda a pasta com a matrícula do leiloeiro
 * e a nova. Sem cliente (ou conta do dono) é isento e o pedido à ONR sai na próxima rodada.
 *
 * O cartório vem do que a IA leu no documental (nada de buscar à mão); só pede escolha quando o nome lido não define.
 * `onChange(null | { modalidade, finalidade, cartorio, matricula, cliente_id })`.
 *
 * 22/12 (dono, sob demanda): "para quem é" = SÓ cliente cadastrado (sem ninguém = estudo seu). As custas vão no boleto da
 * ONR, gerado no pedido e mandado por e-mail a essa pessoa; terceiros pagam também o honorário (isentos: regra do banco).
 */
const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const inp = { padding: '7px 9px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 12.5, fontFamily: 'inherit', boxSizing: 'border-box' };
const ROT = { aguardando_matricula: 'esperando a matrícula', enviando: 'enviando', enviado: 'enviado', erro: 'parado', cancelado: 'cancelado' };
const ROT_SERV = { aguardando_pagamento: 'cliente ainda não pagou', pago: 'pago, pedindo na ONR', aguardando_credito: 'esperando crédito na ONR (pague o boleto)', concluido: 'matrícula pedida', cancelado: 'cancelado', erro: 'erro na ONR' };

export default function MatriculaAntesDoJuridico({ casoId, imovelId, onChange }) {
  const [info, setInfo] = useState(null);
  const [erro, setErro] = useState('');
  // 17/12 (dono): "sempre perguntar" — começa SEM resposta e o envio fica travado até alguém escolher (antes vinha 'nao').
  const [escolha, setEscolha] = useState(''); // '' (não respondido) | nao | visualizacao | inteiro_teor
  const [finalidade, setFinalidade] = useState('2');
  const [matricula, setMatricula] = useState('');
  const [cart, setCart] = useState({ status: null, escolhido: null, candidatos: [], motivo: '' });
  const [idEscolhido, setIdEscolhido] = useState('');
  const [cliente, setCliente] = useState(undefined); // undefined = ainda o do caso; null = estudo seu; {id,nome}
  const [msg, setMsg] = useState('');

  const carregar = async (cli = cliente) => {
    try {
      const q = casoId ? `caso_id=${casoId}` : `imovel_id=${imovelId}`;
      const c = cli === undefined ? '' : `&cliente_id=${cli ? cli.id : 'nenhum'}`;
      const r = await apiCall(`/api/juridico-agendar?${q}${c}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      setInfo(j); setMatricula((m) => m || j.lido?.matricula || '');
      if (cli === undefined) setCliente(j.cliente || null);
    } catch (e) { setErro(`Matrícula antes do envio indisponível: ${e.message}`); }
  };
  useEffect(() => { carregar(undefined); }, [casoId, imovelId]); // eslint-disable-line react-hooks/exhaustive-deps
  const trocarCliente = (c) => { setCliente(c); carregar(c); };
  const reenviarBoleto = async (servicoId) => {
    setMsg(''); setErro('');
    const r = await apiCall('/api/juridico-agendar', { method: 'POST', body: JSON.stringify({ acao: 'reenviar_boleto', servico_id: servicoId }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) setErro(j.error || `Erro ${r.status}`); else { setMsg(`Boleto reenviado para ${j.email?.para}.`); carregar(cliente); }
  };

  const resolver = async (modalidade) => {
    const l = info?.lido || {};
    setCart({ status: 'buscando', escolhido: null, candidatos: [], motivo: '' }); setIdEscolhido('');
    try {
      const r = await apiCall('/api/onr-matricula', { method: 'POST', body: JSON.stringify({ acao: 'cartorio_auto', modalidade, uf: l.uf, cidade: l.cidade, cartorio: l.cartorio, comarca: l.comarca, cns: l.cartorio_cns || l.cns }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.ok === false) throw new Error(j.error || j.erro || `Erro ${r.status}`);
      setCart({ status: j.escolhido ? 'ok' : j.candidatos?.length ? 'ambiguo' : 'falha', escolhido: j.escolhido, candidatos: j.candidatos || [], motivo: j.motivo });
      if (j.escolhido) setIdEscolhido(String(j.escolhido.id));
    } catch (e) { setCart({ status: 'falha', escolhido: null, candidatos: [], motivo: e.message }); }
  };

  const cartorio = cart.escolhido && String(cart.escolhido.id) === idEscolhido ? cart.escolhido : cart.candidatos.find((c) => String(c.id) === idEscolhido) || null;
  useEffect(() => {
    const perguntavel = !!info?.pode_agendar && !(info?.agendados || []).some((a) => ['aguardando_matricula', 'enviando'].includes(a.status));
    if (!escolha) { onChange?.(perguntavel ? { pendente: true, semResposta: true } : null); return; }
    onChange?.(escolha === 'nao' ? null : (cartorio && matricula.trim() ? { modalidade: escolha, finalidade: Number(finalidade), cartorio, matricula: matricula.trim(), cliente_id: cliente ? cliente.id : null } : { pendente: true }));
  }, [escolha, finalidade, idEscolhido, matricula, cart, info, cliente]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancelar = async (id) => {
    if (!window.confirm('Cancelar este envio agendado? Se o cliente ainda não pagou, a cobrança da matrícula também é cancelada.')) return;
    const r = await apiCall('/api/juridico-agendar', { method: 'POST', body: JSON.stringify({ acao: 'cancelar', id }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) setErro(j.error || `Erro ${r.status}`); else carregar();
  };

  if (erro && !info) return <div style={{ fontSize: 11.5, color: '#92400e', marginTop: 8 }}>{erro}</div>;
  if (!info) return <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 8 }}><Loader2 size={11} style={{ animation: 'spin 1s linear infinite', verticalAlign: -1 }} /> Conferindo matrícula…</div>;
  const quem = info.isento ? `sem honorário${cliente ? ` (${cliente.nome})` : ' (estudo seu)'}` : `honorário cobrado de ${cliente?.nome || info.cliente?.nome || 'o cliente'}`;
  const vivos = (info.agendados || []).filter((a) => ['aguardando_matricula', 'enviando'].includes(a.status));

  return (
    <div style={{ marginTop: 10, padding: 10, border: '1px solid #ddd6fe', background: '#faf5ff', borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: '#111' }}>Pedir matrícula atualizada antes de enviar? <span style={{ color: '#b91c1c' }}>(responda para liberar o envio)</span></div>
      {(info.agendados || []).length > 0 && (
        <div style={{ fontSize: 11.5, color: '#334155' }}>
          {info.agendados.map((a) => (
            <div key={a.id} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <span>Envio agendado ({a.modalidade === 'inteiro_teor' ? 'inteiro teor' : 'visualização'}): <strong>{ROT[a.status] || a.status}</strong>
                {a.status === 'aguardando_matricula' && a.servico ? ` · ${ROT_SERV[a.servico.status] || a.servico.status}` : ''}{a.erro ? ` · ${a.erro}` : ''}</span>
              {a.status === 'aguardando_matricula' && a.servico?.status === 'aguardando_pagamento' && a.servico.link && <a href={a.servico.link} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>link da cobrança</a>}
              {a.status === 'aguardando_matricula' && a.servico?.status === 'aguardando_credito' && a.servico.credito_boleto?.url && <a href={a.servico.credito_boleto.url} target="_blank" rel="noopener noreferrer" style={{ color: '#9a3412', fontWeight: 700 }}>boleto de crédito ONR{a.servico.credito_boleto.valor ? ` (R$ ${Number(a.servico.credito_boleto.valor).toFixed(2).replace('.', ',')})` : ''}</a>}
              {a.status === 'aguardando_matricula' && ['aguardando_pagamento', 'pago', 'aguardando_credito'].includes(a.servico?.status) && a.servico?.credito_boleto && <button type="button" onClick={() => reenviarBoleto(a.cartorio_servico_id)} style={{ background: 'none', border: 'none', color: '#0D63DB', fontWeight: 700, cursor: 'pointer', fontSize: 11.5, padding: 0 }}>reenviar boleto por e-mail{a.servico.credito_boleto.email?.para ? ` (${a.servico.credito_boleto.email.para})` : ''}</button>}
              {a.status === 'aguardando_matricula' && info.pode_agendar && <button type="button" onClick={() => cancelar(a.id)} style={{ background: 'none', border: 'none', color: '#b91c1c', fontWeight: 700, cursor: 'pointer', fontSize: 11.5, padding: 0 }}>cancelar</button>}
            </div>
          ))}
        </div>
      )}
      {vivos.length > 0 ? (
        <div style={{ fontSize: 11.5, color: '#92400e' }}>Já há um envio esperando matrícula para este lote. Envie agora sem matrícula ou cancele o agendado.</div>
      ) : !info.pode_agendar ? (
        <div style={{ fontSize: 11.5, color: '#64748b' }}>Pedir matrícula pela ONR indisponível agora. O envio sai com a matrícula do leiloeiro.</div>
      ) : (
        <>
          {[
            ['nao', 'Não, enviar agora', 'O cliente não quis (ou já há matrícula recente): vai com a do leiloeiro.'],
            ['visualizacao', `Sim, visualização (custas ${fmt(info.precos?.visualizacao?.custo_estimado)} no boleto da ONR${info.isento ? '' : ` + honorário ${fmt(info.precos?.visualizacao?.honorario)}`})`, `O boleto da ONR sai já e vai por e-mail; pago e compensado, a ONR gera na hora; ${quem}. O e-mail ao jurídico sai junto com a matrícula.`],
            ['inteiro_teor', `Sim, certidão de inteiro teor (custas ${fmt(info.precos?.inteiro_teor?.custo_estimado)} no boleto da ONR${info.isento ? '' : ` + honorário ${fmt(info.precos?.inteiro_teor?.honorario)}`})`, `PDF do cartório, no prazo dele; ${quem}. O e-mail ao jurídico sai quando a certidão chegar.`],
          ].map(([k, t, d]) => (
            <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'flex-start', cursor: 'pointer', fontSize: 12 }}>
              <input type="radio" name="mat-juridico" checked={escolha === k} onChange={() => { setEscolha(k); if (k !== 'nao') resolver(k); }} style={{ marginTop: 2 }} />
              <span><strong>{t}</strong><br /><span style={{ color: '#64748b', fontSize: 11.5 }}>{d}</span></span>
            </label>
          ))}
          {escolha && escolha !== 'nao' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, paddingLeft: 20 }}>
              <ClienteCadastroPicker valor={cliente || null} onChange={trocarCliente} />
              <label style={{ fontSize: 11.5, color: '#475569' }}>Nº da matrícula{info.lido?.matricula ? ' (lido no documental)' : ''}
                <input value={matricula} onChange={(e) => setMatricula(e.target.value)} style={{ ...inp, width: '100%', marginTop: 3 }} />
              </label>
              <div style={{ fontSize: 11.5, color: '#334155' }}>
                {info.lido?.cartorio ? <>Cartório lido no documental: <strong>{info.lido.cartorio}</strong></> : 'O documental não leu o cartório.'}
                {cart.status === 'buscando' && <div style={{ color: '#64748b' }}><Loader2 size={11} style={{ animation: 'spin 1s linear infinite', verticalAlign: -1 }} /> Achando na ONR (na primeira vez da UF, até 1 minuto)…</div>}
                {cart.status === 'ok' && <div style={{ color: '#166534' }}>✓ Na ONR: <strong>{cart.escolhido.nome}</strong> ({cart.motivo})</div>}
                {cart.status === 'falha' && <div style={{ color: '#b91c1c' }}>Não achei o cartório na ONR: {cart.motivo}. Peça pela aba de matrícula do lote ou envie sem matrícula.</div>}
              </div>
              {cart.status === 'ambiguo' && (
                <select value={idEscolhido} onChange={(e) => setIdEscolhido(e.target.value)} style={inp}>
                  <option value="">Confirme o cartório ({cart.motivo})…</option>
                  {cart.candidatos.map((c) => <option key={c.id} value={c.id}>{c.nome} — {c.cidade}/{c.uf}</option>)}
                </select>
              )}
              {escolha === 'inteiro_teor' && (
                <select value={finalidade} onChange={(e) => setFinalidade(e.target.value)} style={inp} title="Finalidade exigida pela ONR (LGPD)">
                  <option value="2">Finalidade: investigação jurídica sobre o imóvel</option>
                  <option value="1">Finalidade: investigação jurídico-econômica</option>
                  <option value="3">Finalidade: instrução de processo</option>
                  <option value="5">Finalidade: não declarar</option>
                </select>
              )}
            </div>
          )}
        </>
      )}
      {msg && <div style={{ fontSize: 11.5, color: '#166534' }}>{msg}</div>}
      {erro && <div style={{ fontSize: 11.5, color: '#b91c1c' }}>{erro}</div>}
    </div>
  );
}
