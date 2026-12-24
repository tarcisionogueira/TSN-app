import { useEffect, useMemo, useState } from 'react';
import { apiCall } from '../utils/apiCall';
import { casaBusca } from '../utils/buscaTexto';

// MODELOS DE MENSAGEM DO WHATSAPP na tela de Atendimento (10/12, dono).
// Fora da janela de 24 h a Meta só deixa INICIAR conversa por modelo aprovado. Aqui o operador
// escolhe o modelo, preenche os campos, vê a prévia e envia. A lista vem ordenada pelos mais usados
// (a rota soma +1 a cada envio): quanto mais usado, mais no alto.
// Dois usos: dentro de uma conversa (`chamadoId`) ou abrindo conversa nova (número + nome).
const CAT = {
  UTILITY: { label: 'Utilidade', cor: '#065f46', bg: '#d1fae5' },
  MARKETING: { label: 'Marketing', cor: '#9a3412', bg: '#ffedd5' },
};
const nomeBonito = (n) => n.replace(/^(abre|lanc|evt)_/, '').replace(/_/g, ' ');
const preencher = (t, v) => String(t || '').replace(/\{\{(\d+)\}\}/g, (_, n) => v[Number(n) - 1] || `[${n}]`);

// Públicos do envio em lote (mesmas chaves de PUBLICOS em api/atendimento-modelos.js).
const PUBLICOS = [
  ['base', 'Todos os cadastrados com WhatsApp'],
  ['pagantes', 'Clientes pagantes'],
  ['homio', 'Leads da Homio (página de lançamento)'],
  ['whatsapp', 'Quem já conversou no WhatsApp oficial'],
  ['palestra', 'Quem participou da palestra'],
];
// Públicos que se dividem (campanha da Homio, sessão da palestra).
const DIVIDE = new Set(['homio', 'palestra']);
const AVALIACAO = 'evt_avaliacao_palestra';
const diaBr = (d) => String(d).split('-').reverse().slice(0, 2).join('/');
// Estimativa só enquanto a Meta não informou cobrança da categoria; com cobrança, vale o preço dela (api/_wa-custo.js).
const PRECO = { UTILITY: 0.04, MARKETING: 0.35 };
function precoDe(categoria, custo) {
  const real = custo?.moeda === 'BRL' ? custo?.precos?.[categoria] : null;
  return real?.preco > 0 ? { valor: real.preco, dia: real.dia } : { valor: PRECO[categoria] ?? PRECO.MARKETING, dia: null };
}
const brlFino = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 4 });
const brl = (n) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// `ehDono` = pode enviar para um PÚBLICO e criar campanha (dono, consultor e analista — 10/12).
export default function ModelosWhatsapp({ chamadoId, contatoNome, onEnviado, onFechar, ehDono = false, destinoInicial = 'pessoa' }) {
  const novo = !chamadoId;
  // Nova conversa (10/12, dono): para UMA pessoa (busca no cadastro, nos leads da Homio e em quem já
  // falou no WhatsApp, ou número digitado) ou para um PÚBLICO inteiro (só o dono) — este vira um lote
  // que o servidor envia aos poucos, em horário comercial.
  const [destino, setDestino] = useState(ehDono ? destinoInicial : 'pessoa');
  // Campanha (10/12): agora, ou agendada, com repetição opcional a cada N dias.
  const [quando, setQuando] = useState('agora');
  const [dataHora, setDataHora] = useState('');
  const [repetir, setRepetir] = useState('');
  const [nomeCamp, setNomeCamp] = useState('');
  const emLote = novo && destino === 'publico';
  const [termo, setTermo] = useState('');
  const [achados, setAchados] = useState({ estado: 'ocioso', lista: [], erro: '' });
  const [contatoOptout, setContatoOptout] = useState(false);
  const [publico, setPublico] = useState('homio');
  const [campanha, setCampanha] = useState('');
  const [previa, setPrevia] = useState({ estado: 'ocioso' });
  const [carga, setCarga] = useState({ estado: 'carregando', modelos: [], janela: null, erro: '' });
  const [busca, setBusca] = useState('');
  const [sel, setSel] = useState(null);
  const [vars, setVars] = useState([]);
  const [botaoUrl, setBotaoUrl] = useState('');
  const [telefone, setTelefone] = useState('');
  const [nome, setNome] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const r = await apiCall(`/api/atendimento-modelos${chamadoId ? `?chamado_id=${encodeURIComponent(chamadoId)}` : ''}`);
        const j = await r.json().catch(() => null);
        if (!vivo) return;
        if (!r.ok || !j) setCarga({ estado: 'erro', modelos: [], janela: null, erro: j?.error || `HTTP ${r.status}` });
        else setCarga({ estado: 'ok', modelos: j.modelos || [], janela: j.janela || null, custo: j.custo || null, erro: '' });
      } catch (e) {
        if (vivo) setCarga({ estado: 'erro', modelos: [], janela: null, erro: e?.message || 'falha de rede' });
      }
    })();
    return () => { vivo = false; };
  }, [chamadoId]);

  useEffect(() => {
    if (!novo || destino !== 'pessoa') return undefined;
    const t = termo.trim();
    if (t.length < 3) { setAchados({ estado: 'ocioso', lista: [], erro: '' }); return undefined; }
    let vivo = true;
    const h = setTimeout(async () => {
      setAchados((a) => ({ ...a, estado: 'buscando' }));
      try {
        const r = await apiCall(`/api/atendimento-modelos?buscar=${encodeURIComponent(t)}`);
        const j = await r.json().catch(() => null);
        if (!vivo) return;
        if (!r.ok || !j) setAchados({ estado: 'erro', lista: [], erro: j?.error || `HTTP ${r.status}` });
        else setAchados({ estado: 'ok', lista: j.contatos || [], erro: '' });
      } catch (e) { if (vivo) setAchados({ estado: 'erro', lista: [], erro: e?.message || 'falha de rede' }); }
    }, 350);
    return () => { vivo = false; clearTimeout(h); };
  }, [termo, novo, destino]);

  useEffect(() => {
    if (!emLote) return undefined;
    let vivo = true;
    setPrevia({ estado: 'carregando' });
    (async () => {
      try {
        const q = new URLSearchParams({ publico, modelo: sel?.nome || '' });
        if (DIVIDE.has(publico) && campanha) q.set('campanha', campanha);
        const r = await apiCall(`/api/atendimento-modelos?${q}`);
        const j = await r.json().catch(() => null);
        if (!vivo) return;
        if (!r.ok || !j) setPrevia({ estado: 'erro', erro: j?.error || `HTTP ${r.status}` });
        else setPrevia({ estado: 'ok', ...j });
      } catch (e) { if (vivo) setPrevia({ estado: 'erro', erro: e?.message || 'falha de rede' }); }
    })();
    return () => { vivo = false; };
  }, [emLote, publico, campanha, sel?.nome]);

  function escolherContato(c) {
    setTelefone(c.telefone); setNome(c.nome || ''); setContatoOptout(!!c.optout);
    setTermo(''); setAchados({ estado: 'ocioso', lista: [], erro: '' });
  }

  const lista = useMemo(() => {
    // Busca pelo título, pelo texto inteiro, pelos campos e pelos botões do modelo.
    return carga.modelos.filter((m) => !(emLote && (/^abre_/.test(m.nome) || (m.nome === AVALIACAO && publico !== 'palestra')))).filter((m) => casaBusca(`${nomeBonito(m.nome)} ${m.nome} ${m.corpo} ${m.rotulos.join(' ')} ${m.botoes.join(' ')} ${(CAT[m.categoria] || CAT.MARKETING).label}`, busca));
  }, [carga.modelos, busca, emLote, publico]);

  function escolher(m) {
    setSel(m); setMsg(null);
    const primeiro = emLote ? 'Investidor' : (String((novo ? nome : contatoNome) || '').trim().split(/\s+/)[0] || '');
    setVars(Array.from({ length: m.variaveis }, (_, i) => (i === 0 && /nome/i.test(m.rotulos[0] || '') ? primeiro : emLote && publico === 'palestra' && m.rotulos[i] === 'Data da palestra' ? 'data de cada pessoa' : '')));
    setBotaoUrl(m.botao_url?.exemplo || '');
  }

  async function enviar() {
    if (!sel || enviando) return;
    if (vars.some((v) => !String(v).trim())) { setMsg({ erro: true, t: 'Preencha todos os campos.' }); return; }
    if (emLote) { await enviarLote(); return; }
    if (novo && String(telefone).replace(/\D/g, '').length < 10) { setMsg({ erro: true, t: 'Informe o número com DDD.' }); return; }
    if (novo && contatoOptout) { setMsg({ erro: true, t: 'Esta pessoa pediu para não receber mensagens. Não envie.' }); return; }
    setEnviando(true); setMsg(null);
    try {
      const r = await apiCall('/api/atendimento-modelos', {
        method: 'POST',
        body: JSON.stringify({ nome: sel.nome, variaveis: vars, botao_url: botaoUrl || undefined, ...(novo ? { telefone, contato_nome: nome } : { chamado_id: chamadoId }) }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.ok) { setMsg({ erro: true, t: j?.error || `Falhou (HTTP ${r.status})` }); return; }
      setMsg({ erro: false, t: 'Enviado pelo WhatsApp. ✅' });
      onEnviado?.(j);
    } catch (e) {
      setMsg({ erro: true, t: e?.message || 'Falha de rede — nada foi enviado.' });
    } finally {
      setEnviando(false);
    }
  }

  async function enviarLote() {
    const agendada = quando === 'agendar' || String(repetir).trim() !== '';
    if (agendada) { await agendarCampanha(); return; }
    const aptos = previa.estado === 'ok' ? previa.aptos : null;
    if (!aptos) { setMsg({ erro: true, t: previa.estado === 'ok' ? 'Ninguém para receber neste público agora (todos já receberam há pouco ou pediram para sair).' : 'Espere a contagem do público.' }); return; }
    const preco = precoDe(sel.categoria, carga.custo);
    const custo = aptos * preco.valor;
    const rotulo = PUBLICOS.find(([k]) => k === publico)?.[1] || publico;
    if (!window.confirm(`Enviar o modelo "${nomeBonito(sel.nome)}" para ${aptos} pessoa(s)?\n\nPúblico: ${rotulo}${campanha ? ` · ${campanha}` : ''}\nCusto na Meta: ~${brl(custo)} (${brlFino(preco.valor)} por pessoa${preco.dia ? `, cobrado em ${diaBr(preco.dia)}` : ', estimativa'})\n\nSai aos poucos, só seg–sáb das 9h às 20h. Dá para cancelar no painel.`)) return;
    setEnviando(true); setMsg(null);
    try {
      const r = await apiCall('/api/atendimento-modelos', {
        method: 'POST',
        body: JSON.stringify({ nome: sel.nome, variaveis: vars, botao_url: botaoUrl || undefined, lote: { publico, campanha: DIVIDE.has(publico) ? (campanha || null) : null } }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.ok) { setMsg({ erro: true, t: j?.error || `Falhou (HTTP ${r.status})` }); return; }
      const l = j.lote || {};
      setMsg({ erro: false, t: `Lote #${l.id} criado: ${l.total} na fila${l.pulados_recentes ? ` (${l.pulados_recentes} fora, já receberam há pouco)` : ''}. Sai aos poucos em horário comercial — acompanhe no 📊 Painel.` });
    } catch (e) {
      setMsg({ erro: true, t: e?.message || 'Falha de rede — nada foi criado.' });
    } finally {
      setEnviando(false);
    }
  }

  async function agendarCampanha() {
    if (!nomeCamp.trim()) { setMsg({ erro: true, t: 'Dê um nome à campanha (ex.: Lançamento dezembro).' }); return; }
    const dt = quando === 'agendar' ? new Date(dataHora) : new Date();
    if (quando === 'agendar' && (!dataHora || !Number.isFinite(dt.getTime()) || dt.getTime() < Date.now())) { setMsg({ erro: true, t: 'Escolha data e hora futuras.' }); return; }
    const rep = String(repetir).trim() === '' ? null : Number(repetir);
    if (rep != null && !(rep >= 1 && rep <= 90)) { setMsg({ erro: true, t: 'Repetição entre 1 e 90 dias.' }); return; }
    const rotulo = PUBLICOS.find(([k]) => k === publico)?.[1] || publico;
    const quandoTxt = dt.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    if (!window.confirm(`Criar a campanha "${nomeCamp.trim()}"?\n\nModelo: ${nomeBonito(sel.nome)}\nPúblico: ${rotulo}${campanha ? ` · ${campanha}` : ''}\nPrimeira rodada: ${quando === 'agendar' ? quandoTxt : 'agora'}${rep ? `\nRepete a cada ${rep} dia(s) (o público é recalculado a cada rodada)` : ''}\n\nCada rodada sai aos poucos, seg–sáb das 9h às 20h. Dá para pausar na aba Campanhas.`)) return;
    setEnviando(true); setMsg(null);
    try {
      const r = await apiCall('/api/atendimento-modelos', {
        method: 'POST',
        body: JSON.stringify({ nome: sel.nome, variaveis: vars, botao_url: botaoUrl || undefined,
          lote: { publico, campanha: DIVIDE.has(publico) ? (campanha || null) : null, agendar: { nome: nomeCamp.trim(), quando: dt.toISOString(), repetir_dias: rep } } }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j?.ok) { setMsg({ erro: true, t: j?.error || `Falhou (HTTP ${r.status})` }); return; }
      setMsg({ erro: false, t: `Campanha "${nomeCamp.trim()}" criada. Acompanhe na aba 📣 Campanhas.` });
      onEnviado?.(j);
    } catch (e) {
      setMsg({ erro: true, t: e?.message || 'Falha de rede — nada foi criado.' });
    } finally {
      setEnviando(false);
    }
  }

  const caixa = { background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, marginBottom: 8, fontSize: 13 };
  const input = { width: '100%', padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' };
  const j = carga.janela;

  return (
    <div style={caixa}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <strong style={{ fontSize: 13 }}>📋 {novo ? 'Nova conversa por modelo' : 'Enviar modelo'}</strong>
        {onFechar && <button type="button" onClick={onFechar} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', fontSize: 16 }} aria-label="Fechar">×</button>}
      </div>

      {j && (
        <div style={{ fontSize: 11.5, marginBottom: 8, padding: '6px 9px', borderRadius: 8, background: j.optout ? '#fee2e2' : j.aberta ? '#ecfdf5' : '#fef3c7', color: j.optout ? '#991b1b' : j.aberta ? '#065f46' : '#92400e' }}>
          {j.optout ? '⛔ Esta pessoa pediu para não receber mensagens. Não envie.'
            : j.aberta ? `🟢 Janela aberta até ${new Date(j.ate).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}: responda em texto livre (grátis). Modelo não é necessário.`
              : '🟡 Janela de 24 h fechada: para falar com esta pessoa, envie um modelo. Quando ela responder, a conversa volta ao texto livre.'}
        </div>
      )}

      {novo && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          {[['pessoa', '👤 Uma pessoa'], ...(ehDono ? [['publico', '👥 Um público']] : [])].map(([k, l]) => (
            <button key={k} type="button" onClick={() => { setDestino(k); setMsg(null); setSel(null); }}
              style={{ flex: 1, padding: '6px 8px', borderRadius: 8, border: '1px solid ' + (destino === k ? '#075e54' : '#e2e8f0'), background: destino === k ? '#ecfdf5' : 'white', color: destino === k ? '#065f46' : '#334155', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}>{l}</button>
          ))}
        </div>
      )}

      {novo && destino === 'pessoa' && (
        <div style={{ marginBottom: 8 }}>
          <input style={{ ...input, marginBottom: 4 }} placeholder="🔍 Buscar contato: nome, e-mail ou telefone (cadastro, Homio, WhatsApp)" value={termo} onChange={(e) => setTermo(e.target.value)} />
          {achados.estado === 'buscando' && <div style={{ fontSize: 11.5, color: '#64748b' }}>Buscando…</div>}
          {achados.estado === 'erro' && <div style={{ fontSize: 11.5, color: '#b91c1c' }}>⚠️ Busca falhou: {achados.erro}</div>}
          {achados.estado === 'ok' && !achados.lista.length && <div style={{ fontSize: 11.5, color: '#92400e' }}>Ninguém com “{termo.trim()}”. Digite o número abaixo.</div>}
          {achados.lista.length > 0 && (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, maxHeight: 200, overflowY: 'auto', marginBottom: 4 }}>
              {achados.lista.map((c) => (
                <button key={c.telefone} type="button" onClick={() => escolherContato(c)}
                  style={{ display: 'flex', width: '100%', gap: 8, alignItems: 'center', padding: '6px 9px', border: 'none', borderBottom: '1px solid #f1f5f9', background: 'white', cursor: 'pointer', textAlign: 'left', fontSize: 12 }}>
                  <span style={{ fontWeight: 700, color: '#111' }}>{c.nome || 'Sem nome'}</span>
                  <span style={{ color: '#64748b' }}>+{c.telefone}</span>
                  <span style={{ marginLeft: 'auto', fontSize: 10, fontWeight: 800, color: c.origem?.startsWith('homio') ? '#9a3412' : c.origem === 'whatsapp' ? '#065f46' : '#1e40af' }}>
                    {c.optout ? '⛔ saiu' : c.origem?.startsWith('homio') ? `Homio · ${c.origem.slice(6)}` : c.origem === 'whatsapp' ? 'WhatsApp' : `cadastro · ${String(c.origem || '').slice(9)}`}
                  </span>
                </button>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input style={{ ...input, flex: '1 1 140px' }} placeholder="WhatsApp com DDD (71 99999-9999)" value={telefone} onChange={(e) => { setTelefone(e.target.value); setContatoOptout(false); }} inputMode="tel" />
            <input style={{ ...input, flex: '1 1 140px' }} placeholder="Nome do contato" value={nome} onChange={(e) => setNome(e.target.value)} />
          </div>
          {contatoOptout && <div style={{ fontSize: 11.5, color: '#991b1b', marginTop: 4 }}>⛔ Esta pessoa pediu para não receber mensagens. Não envie.</div>}
        </div>
      )}

      {emLote && (
        <div style={{ marginBottom: 8, display: 'grid', gap: 6 }}>
          <select style={input} value={publico} onChange={(e) => { setPublico(e.target.value); setCampanha(''); setSel(null); }}>
            {PUBLICOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {publico === 'homio' && (
            <select style={input} value={campanha} onChange={(e) => setCampanha(e.target.value)}>
              <option value="">Todas as campanhas da Homio</option>
              {(previa.campanhas_homio || []).map((c) => <option key={c.campanha} value={c.campanha}>{c.campanha} ({c.n})</option>)}
            </select>
          )}
          {publico === 'palestra' && (
            <select style={input} value={campanha} onChange={(e) => setCampanha(e.target.value)}>
              <option value="">Todas as sessões (cada pessoa com a data da sua)</option>
              {(previa.sessoes_palestra || []).map((c) => <option key={c.campanha} value={c.campanha}>{diaBr(c.campanha)} ({c.n})</option>)}
            </select>
          )}
          <div style={{ fontSize: 11.5, padding: '6px 9px', borderRadius: 8, background: '#f8fafc', color: '#334155' }}>
            {previa.estado === 'carregando' && 'Contando o público…'}
            {previa.estado === 'erro' && <span style={{ color: '#b91c1c' }}>⚠️ Não consegui contar: {previa.erro}</span>}
            {previa.estado === 'ok' && (
              <>
                <b>{previa.publico}</b> no público (sem quem pediu para sair e sem a equipe)
                {sel ? <> · <b>{previa.aptos}</b> recebem este modelo{previa.publico > previa.aptos ? ` (${previa.publico - previa.aptos} já receberam há pouco)` : ''} · custo ~<b>{brl(previa.aptos * precoDe(sel.categoria, carga.custo).valor)}</b> ({brlFino(precoDe(sel.categoria, carga.custo).valor)} por pessoa{precoDe(sel.categoria, carga.custo).dia ? `, o que a Meta cobrou em ${diaBr(precoDe(sel.categoria, carga.custo).dia)}` : ', estimativa'})</> : ' · escolha o modelo para ver o custo'}
              </>
            )}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <select style={{ ...input, flex: '1 1 120px' }} value={quando} onChange={(e) => setQuando(e.target.value)}>
              <option value="agora">Enviar agora</option>
              <option value="agendar">Agendar</option>
            </select>
            {quando === 'agendar' && <input type="datetime-local" style={{ ...input, flex: '1 1 170px' }} value={dataHora} onChange={(e) => setDataHora(e.target.value)} />}
            <input type="number" min="1" max="90" style={{ ...input, flex: '1 1 130px' }} placeholder="Repetir a cada N dias" value={repetir} onChange={(e) => setRepetir(e.target.value)} />
          </div>
          {(quando === 'agendar' || String(repetir).trim() !== '') && (
            <input style={input} maxLength={80} placeholder="Nome da campanha (ex.: Lançamento dezembro)" value={nomeCamp} onChange={(e) => setNomeCamp(e.target.value)} />
          )}
          <div style={{ fontSize: 11, color: '#64748b' }}>O nome no modelo é trocado pelo de cada pessoa. Modelos “abre_” ficam fora (falam de uma ação que só quem a fez reconhece).</div>
        </div>
      )}

      {carga.estado === 'carregando' && <div style={{ color: '#64748b', fontSize: 12 }}>Carregando modelos aprovados…</div>}
      {carga.estado === 'erro' && <div style={{ color: '#b91c1c', fontSize: 12 }}>⚠️ Não consegui carregar os modelos: {carga.erro}</div>}
      {carga.estado === 'ok' && !carga.modelos.length && (
        <div style={{ color: '#92400e', fontSize: 12 }}>Nenhum modelo aprovado pela Meta ainda. Os enviados para análise aparecem aqui quando forem aprovados.</div>
      )}

      {carga.estado === 'ok' && carga.modelos.length > 0 && !sel && (
        <>
          <input autoFocus style={{ ...input, marginBottom: 4, padding: '9px 12px', fontSize: 13.5 }} placeholder="🔍 Digite para buscar pelo título ou pelo texto do modelo…" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>
            {busca.trim() ? `${lista.length} de ${carga.modelos.length} modelos` : `${carga.modelos.length} modelos · os mais usados primeiro`}
          </div>
          {busca.trim() && !lista.length && <div style={{ fontSize: 12, color: '#92400e', marginBottom: 6 }}>Nenhum modelo com “{busca.trim()}”. Tente outra palavra do texto.</div>}
          <div style={{ maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {lista.map((m) => {
              const c = CAT[m.categoria] || CAT.MARKETING;
              return (
                <div key={m.nome} style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 9, background: '#f8fafc' }}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
                    <span style={{ fontWeight: 800, fontSize: 12.5, color: '#111', textTransform: 'capitalize' }}>{nomeBonito(m.nome)}</span>
                    <span style={{ fontSize: 9.5, fontWeight: 800, padding: '1px 6px', borderRadius: 8, background: c.bg, color: c.cor }}>{c.label} · ~{brlFino(precoDe(m.categoria, carga.custo).valor)}</span>
                    {m.usos > 0 && <span style={{ fontSize: 10, color: '#64748b' }}>usado {m.usos}×</span>}
                    <button type="button" onClick={() => escolher(m)}
                      style={{ marginLeft: 'auto', background: '#075e54', color: 'white', border: 'none', borderRadius: 7, padding: '4px 10px', fontSize: 11.5, fontWeight: 800, cursor: 'pointer' }}>Usar este</button>
                  </div>
                  {/* Texto INTEIRO, como chega no WhatsApp (dono, 10/12): o operador sabe o que está mandando. */}
                  <div style={{ background: '#e7ffdb', borderRadius: 8, padding: '7px 9px', whiteSpace: 'pre-wrap', fontSize: 12, color: '#111', lineHeight: 1.45 }}>
                    {m.corpo.replace(/\{\{(\d+)\}\}/g, (_, n) => `[${m.rotulos[Number(n) - 1] || n}]`)}
                    {m.botoes.length > 0 && <div style={{ marginTop: 6, display: 'flex', gap: 5, flexWrap: 'wrap' }}>{m.botoes.map((b) => <span key={b} style={{ fontSize: 11, background: 'white', borderRadius: 7, padding: '2px 8px', color: '#0a7cff' }}>{b}</span>)}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {sel && (
        <div>
          <button type="button" onClick={() => setSel(null)} style={{ background: 'none', border: 'none', color: '#0D63DB', cursor: 'pointer', fontSize: 12, padding: 0, marginBottom: 6 }}>← outros modelos</button>
          <div style={{ display: 'grid', gap: 6, marginBottom: 8 }}>
            {sel.rotulos.map((r, i) => (
              <input key={r + i} style={input} placeholder={r} value={vars[i] || ''} onChange={(e) => setVars((v) => v.map((x, k) => (k === i ? e.target.value : x)))} />
            ))}
            {sel.botao_url && (
              <input style={input} placeholder={`Final do link do botão (depois de ${sel.botao_url.base})`} value={botaoUrl} onChange={(e) => setBotaoUrl(e.target.value)} />
            )}
          </div>
          <div style={{ background: '#e7ffdb', borderRadius: 9, padding: '8px 10px', whiteSpace: 'pre-wrap', fontSize: 12.5, color: '#111', marginBottom: 8 }}>
            {preencher(sel.corpo, vars)}
            {sel.botoes.length > 0 && <div style={{ marginTop: 6, display: 'flex', gap: 5, flexWrap: 'wrap' }}>{sel.botoes.map((b) => <span key={b} style={{ fontSize: 11, background: 'white', borderRadius: 7, padding: '2px 8px', color: '#0a7cff' }}>{b}</span>)}</div>}
          </div>
          <button type="button" onClick={enviar} disabled={enviando || j?.optout || (novo && !emLote && contatoOptout)}
            style={{ width: '100%', background: '#075e54', color: 'white', border: 'none', borderRadius: 9, padding: '9px 12px', fontWeight: 800, cursor: 'pointer', opacity: enviando || j?.optout ? 0.6 : 1 }}>
            {enviando ? 'Enviando…' : emLote && (quando === 'agendar' || String(repetir).trim() !== '') ? 'Criar campanha' : emLote ? `Criar lote${previa.estado === 'ok' ? ` para ${previa.aptos}` : ''}` : 'Enviar pelo WhatsApp'}
          </button>
        </div>
      )}
      {msg && <div style={{ marginTop: 8, fontSize: 12, color: msg.erro ? '#b91c1c' : '#065f46' }}>{msg.t}</div>}
    </div>
  );
}
