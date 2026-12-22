import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, ExternalLink, RefreshCw, FileSearch } from 'lucide-react';
import { apiCall } from '../utils/apiCall';
import ClienteCadastroPicker from './ClienteCadastroPicker';

/**
 * MATRÍCULA DE LEITURA (10/12, pedido do dono) — só equipe.
 *  · Mostra a matrícula que temos do imóvel, a DATA DE EMISSÃO e se passou do prazo
 *    (app_config.matricula_prazo_dias). Sem data, diz "data não informada" — não presume em dia.
 *  · Admin pede a matrícula atualizada pela ONR (matrícula online, gasta créditos do convênio).
 *    A ONR devolve um link de visualização (24 h); a equipe salva o PDF e anexa como Matrícula.
 *  · 11/12: duas modalidades, com custos diferentes — VISUALIZAÇÃO (link na hora, 24 h, mais barata) e
 *    CERTIDÃO DE INTEIRO TEOR (emitida pelo cartório no prazo dele; "Verificar" traz o PDF para o acervo).
 * Endpoint: /api/onr-matricula.
 *  · 22/12 (dono, SOB DEMANDA): o saldo da ONR fica zerado. O pedido abre um serviço de cartório (lote: vinculado a
 *    um cliente CADASTRADO ou estudo seu, sem envio ao jurídico) e o boleto de crédito da ONR sai na hora, por e-mail à
 *    pessoa. Pago e compensado, o cron pede a matrícula e manda a liberação. A lista "Pedidos em andamento" acompanha.
 */
const ROT_SERV = { aguardando_pagamento: 'esperando o honorário', pago: 'pedindo na ONR', aguardando_credito: 'esperando o boleto da ONR compensar', concluido: 'matrícula pedida', erro: 'parado' };
const MODALIDADES = {
  visualizacao: { rotulo: 'Visualização', desc: 'Link na hora, vale 24 h depois de aberto. Para leitura e análise; não é certidão.' },
  inteiro_teor: { rotulo: 'Certidão de inteiro teor', desc: 'Emitida pelo cartório, com validade jurídica. Custa os emolumentos do estado e chega no prazo do cartório.' },
};
// O travamento de 11/12 foi o LOGIN da ONR (homologação) passando de 55 s. Mensagem que diz o que houve.
const traduzErro = (m) => (/aborted due to timeout|timeout/i.test(String(m)) ? 'A ONR não respondeu a tempo (o login na homologação está lento). Tente de novo em instantes.' : m);
const inp = { padding: '8px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' };
const btn = (bg, cor = 'white') => ({ maxWidth: '100%', whiteSpace: 'normal', textAlign: 'left', padding: '7px 12px', border: bg === 'white' ? '1px solid #cbd5e1' : 'none', borderRadius: 8, background: bg, color: cor, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 });
const dt = (v) => (v ? new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString('pt-BR') : '');
const fmt = (v) => (v == null ? '' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

export default function MatriculaLeitura({ imovelId, arrematadoId = null, onMudou }) {
  const [st, setSt] = useState(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState('');
  const [dataEmissao, setDataEmissao] = useState('');
  const [pedido, setPedido] = useState(null); // { matricula, uf, cidade, cartorios, idCartorio }
  const [resultado, setResultado] = useState(null);
  // 11/12: arremate de CLIENTE é cobrado antes (honorário + custo estimado) e o pedido sai sozinho quando ele paga.
  const [cobr, setCobr] = useState(null); // { isento, precos }
  const [cliente, setCliente] = useState(null); // lote: para quem é (null = estudo seu)
  const [servs, setServs] = useState(null); // lote: pedidos sob demanda em andamento
  const [aviso, setAviso] = useState('');

  const carregar = useCallback(async () => {
    setErro('');
    try {
      const q = imovelId ? `imovel_id=${imovelId}${arrematadoId ? `&arrematado_id=${arrematadoId}` : ''}` : `arrematado_id=${arrematadoId}`;
      const r = await apiCall(`/api/onr-matricula?${q}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      setSt(j);
      setDataEmissao(j.matricula_anexo?.data_documento || '');
    } catch (e) { setErro(e.message || 'Não foi possível ler a matrícula deste imóvel.'); }
  }, [imovelId, arrematadoId]);
  useEffect(() => { if (imovelId || arrematadoId) carregar(); }, [imovelId, arrematadoId, carregar]);
  useEffect(() => {
    if (!arrematadoId) return;
    apiCall(`/api/cartorio-servico?arrematado_id=${arrematadoId}`)
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Erro ${r.status}`); setCobr(j); })
      .catch((e) => setErro(`Tabela de cobrança ilegível: ${e.message}`));
  }, [arrematadoId]);
  const cobrarCliente = !!arrematadoId && cobr && !cobr.isento;
  const carregarServicos = useCallback(async () => {
    if (arrematadoId || !imovelId) return;
    try {
      const r = await apiCall(`/api/juridico-agendar?imovel_id=${imovelId}&cliente_id=nenhum`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      setServs(j.servicos || []);
    } catch (e) { setErro(`Pedidos de matrícula ilegíveis: ${e.message}`); }
  }, [imovelId, arrematadoId]);
  useEffect(() => { carregarServicos(); }, [carregarServicos]);
  const reenviarBoleto = async (id) => {
    setOcupado(`b${id}`); setErro(''); setAviso('');
    try {
      const r = await apiCall('/api/juridico-agendar', { method: 'POST', body: JSON.stringify({ acao: 'reenviar_boleto', servico_id: id }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      setAviso(`Boleto reenviado para ${j.email?.para}.`); await carregarServicos();
    } catch (e) { setErro(e.message); } finally { setOcupado(''); }
  };

  const post = async (chave, body) => {
    setOcupado(chave); setErro('');
    try {
      const r = await apiCall('/api/onr-matricula', { method: 'POST', body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      if (j.ok === false) throw new Error(j.erro || 'A ONR recusou o pedido.');
      return j;
    } catch (e) { setErro(traduzErro(e.message)); return null; } finally { setOcupado(''); }
  };

  const postServico = async (body) => {
    setOcupado('pedir'); setErro('');
    try {
      const r = await apiCall('/api/cartorio-servico', { method: 'POST', body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      return j;
    } catch (e) { setErro(e.message); return null; } finally { setOcupado(''); }
  };

  if (!imovelId && !arrematadoId) return null;
  if (!st && !erro) return <div style={{ fontSize: 12, color: '#64748b' }}><Loader2 size={13} style={{ animation: 'spin 1s linear infinite', verticalAlign: -2 }} /> Lendo a matrícula do imóvel…</div>;

  const a = st?.matricula_anexo;
  const prazo = st?.prazo_dias || 90;
  const selo = !a
    ? { t: 'Nenhuma matrícula anexada', c: '#92400e', b: '#fef3c7' }
    : a.idade_dias == null
      ? { t: 'Data de emissão não informada', c: '#92400e', b: '#fef3c7' }
      : st.desatualizada
        ? { t: `Desatualizada: emitida há ${a.idade_dias} dias (prazo ${prazo})`, c: '#9a3412', b: '#ffedd5' }
        : { t: `Em dia: emitida há ${a.idade_dias} dias`, c: '#166534', b: '#dcfce7' };

  // 12/12 (dono): o cartório vem do que a IA já leu no documental. A busca manual só aparece se o nome lido não
  // define o cartório (ou se não houve leitura) — e quem quiser trocar ainda pode.
  const autoCartorio = async (modalidade) => {
    const im = st?.imovel || {};
    if (!im.uf) { setPedido((p) => p && ({ ...p, manual: true, auto: { status: 'falha', motivo: 'sem UF do imóvel' } })); return; }
    setPedido((p) => p && ({ ...p, cartorios: null, idCartorio: '', auto: { status: 'buscando' } }));
    const j = await post('cart', { acao: 'cartorio_auto', modalidade, uf: im.uf, cidade: im.cidade, cartorio: im.cartorio, comarca: im.comarca, cns: im.cartorio_cns });
    setPedido((p) => {
      if (!p || p.modalidade !== modalidade) return p;
      if (!j || j.ok === false) return { ...p, manual: true, auto: { status: 'falha', motivo: j?.erro || 'a ONR não respondeu' } };
      if (j.escolhido) return { ...p, cartorios: [j.escolhido], idCartorio: String(j.escolhido.id), daCidade: true, auto: { status: 'ok', motivo: j.motivo } };
      if (j.candidatos?.length) return { ...p, cartorios: j.candidatos, idCartorio: '', daCidade: true, auto: { status: 'ambiguo', motivo: j.motivo } };
      return { ...p, manual: true, auto: { status: 'falha', motivo: j.motivo } };
    });
  };
  const abrirPedido = () => {
    setResultado(null); setErro('');
    setPedido({ modalidade: 'visualizacao', finalidade: '2', matricula: st?.imovel?.numero_matricula || '', uf: st?.imovel?.uf || '', cidade: st?.imovel?.cidade || '', cartorios: null, idCartorio: '', manual: false, auto: null });
    autoCartorio('visualizacao');
  };
  const buscarCartorios = async () => {
    const j = await post('cart', { acao: 'cartorios', modalidade: pedido.modalidade, uf: pedido.uf, cidade: pedido.cidade });
    if (j) setPedido((p) => ({ ...p, cartorios: j.cartorios || [], daCidade: j.da_cidade, verOutros: false, idCartorio: j.cartorios?.length === 1 ? String(j.cartorios[0].id) : '' }));
  };
  const pedir = async () => {
    const c = (pedido.cartorios || []).find((x) => String(x.id) === String(pedido.idCartorio));
    if (!c) { setErro('Escolha o cartório.'); return; }
    if (!pedido.matricula.trim()) { setErro('Informe o número da matrícula.'); return; }
    const mod = MODALIDADES[pedido.modalidade].rotulo;
    const parametros = { id_cartorio: c.id, cartorio_nome: c.nome, cidade: c.cidade, uf: c.uf, matricula: pedido.matricula.trim(), finalidade: Number(pedido.finalidade) };
    // 22/12 (dono): tudo passa pelo serviço sob demanda — o boleto da ONR sai no pedido e vai por e-mail.
    if (arrematadoId) {
      const pr = cobr?.precos?.[pedido.modalidade] || {};
      if (!window.confirm(`Pedir ${mod.toLowerCase()} da matrícula ${pedido.matricula} (${c.nome})?\n\nO boleto das custas da ONR (${fmt(pr.custo_estimado)}) sai agora e vai por e-mail ao arrematante.${cobrarCliente ? ` O honorário (${fmt(pr.honorario)}) vai como cobrança à parte, pelo WhatsApp.` : ' Sem honorário.'} A matrícula sai sozinha quando o boleto compensar.`)) return;
      const j = await postServico({ acao: 'abrir', arrematado_id: arrematadoId, tipo: pedido.modalidade, parametros });
      if (j) { setResultado({ cobranca: j.cobranca, whatsapp: j.whatsapp, total: pr.total_agora, credito: j.credito, sobDemanda: true }); setPedido(null); window.dispatchEvent(new Event('cartorio-mudou')); }
      return;
    }
    if (!window.confirm(`Pedir ${mod.toLowerCase()} da matrícula ${pedido.matricula} (${c.nome}) para ${cliente ? cliente.nome : 'você (estudo, sem cliente)'}?\n\nNão envia nada ao jurídico. O boleto das custas da ONR sai agora e vai por e-mail a ${cliente ? cliente.nome : 'você'}${cliente ? '; se ele não for isento, recebe também a cobrança do honorário' : ''}. A matrícula sai sozinha quando o boleto compensar.`)) return;
    setOcupado('pedir'); setErro('');
    try {
      const r = await apiCall('/api/juridico-agendar', { method: 'POST', body: JSON.stringify({ acao: 'matricula', imovel_id: imovelId, cliente_id: cliente ? cliente.id : null, modalidade: pedido.modalidade, finalidade: Number(pedido.finalidade),
        cartorio: { id: c.id, nome: c.nome, cidade: c.cidade, uf: c.uf }, matricula: pedido.matricula.trim() }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      setResultado({ cobranca: j.cobranca, whatsapp: j.whatsapp, credito: j.credito, sobDemanda: true, isento: j.isento }); setPedido(null); await carregarServicos();
    } catch (e) { setErro(e.message); } finally { setOcupado(''); }
  };

  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, background: '#fff', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <FileSearch size={15} color="#7c3aed" />
        <strong style={{ fontSize: 13, color: '#111' }}>Matrícula atualizada</strong>
        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: selo.b, color: selo.c }}>{selo.t}</span>
        {st?.ambiente === 'homologacao' && <span style={{ fontSize: 10.5, color: '#64748b' }}>· ONR em homologação (teste)</span>}
      </div>

      {erro && <div style={{ fontSize: 12, color: '#991b1b', background: '#fee2e2', borderRadius: 8, padding: '7px 10px' }}>{erro}</div>}

      {a && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: '#334155' }}>
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.nome}</span>
          <span style={{ color: '#64748b' }}>· emitida em</span>
          <input type="date" value={dataEmissao} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDataEmissao(e.target.value)} style={{ ...inp, padding: '4px 8px', fontSize: 12, width: 160, maxWidth: '100%', minWidth: 0 }} />
          {dataEmissao !== (a.data_documento || '') && (
            <button style={btn('#0D63DB')} disabled={ocupado === 'data'}
              onClick={async () => { const j = await post('data', { acao: 'data_documento', anexo_id: a.id, data: dataEmissao || null }); if (j) { await carregar(); onMudou?.(); } }}>
              {ocupado === 'data' ? 'Salvando…' : 'Salvar data'}
            </button>
          )}
        </div>
      )}
      {!a && <div style={{ fontSize: 12, color: '#64748b' }}>Sem matrícula nos documentos do imóvel. Peça a atualizada pela ONR ou anexe uma como "Matrícula".</div>}

      {st?.pode_pedir && !pedido && (
        <div><button style={btn('#7c3aed')} onClick={abrirPedido}>{cobrarCliente ? 'Cobrar do cliente e pedir matrícula (ONR)' : 'Pedir matrícula atualizada (ONR)'}</button></div>
      )}
      {!st?.pode_pedir && <div style={{ fontSize: 11, color: '#94a3b8' }}>Pedir matrícula pela ONR: só o administrador, por enquanto.</div>}

      {pedido && (
        <div style={{ border: '1px solid #ddd6fe', background: '#faf5ff', borderRadius: 10, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {Object.entries(MODALIDADES).map(([k, m]) => (
              <label key={k} style={{ flex: '1 1 220px', display: 'flex', gap: 6, alignItems: 'flex-start', padding: 8, borderRadius: 8, cursor: 'pointer', border: `1px solid ${pedido.modalidade === k ? '#7c3aed' : '#e2e8f0'}`, background: pedido.modalidade === k ? '#f5f3ff' : 'white' }}>
                <input type="radio" name="modalidade" checked={pedido.modalidade === k} onChange={() => { setPedido({ ...pedido, modalidade: k, cartorios: null, idCartorio: '' }); if (!pedido.manual) autoCartorio(k); }} style={{ marginTop: 2 }} />
                <span><strong style={{ fontSize: 12.5, color: '#111' }}>{m.rotulo}</strong><br /><span style={{ fontSize: 11, color: '#64748b' }}>{m.desc}</span>{cobrarCliente && <><br /><span style={{ fontSize: 11, color: '#0D63DB', fontWeight: 700 }}>Boleto ONR {fmt(cobr.precos?.[k]?.custo_estimado)} + honorário {fmt(cobr.precos?.[k]?.honorario)} à parte</span></>}{arrematadoId && cobr?.isento && <><br /><span style={{ fontSize: 11, color: '#166534' }}>Arremate seu: sem honorário</span></>}</span>
              </label>
            ))}
          </div>
          {pedido.modalidade === 'inteiro_teor' && (
            <label style={{ fontSize: 11.5, color: '#475569' }}>Finalidade (LGPD, exigida pela ONR)
              <select value={pedido.finalidade} onChange={(e) => setPedido({ ...pedido, finalidade: e.target.value })} style={{ ...inp, width: '100%', marginTop: 3 }}>
                {Object.entries(st?.finalidades || { 2: 'Investigação jurídica sobre o imóvel' }).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          )}
          {!arrematadoId && <ClienteCadastroPicker valor={cliente} onChange={setCliente} />}
          <label style={{ fontSize: 11.5, color: '#475569' }}>Nº da matrícula{st?.imovel?.numero_matricula ? ' (lido nos documentos)' : ''}
            <input placeholder="Nº da matrícula" value={pedido.matricula} onChange={(e) => setPedido({ ...pedido, matricula: e.target.value })} style={{ ...inp, width: '100%', marginTop: 3 }} />
          </label>
          {!pedido.manual && (
            <div style={{ fontSize: 12, color: '#334155', background: 'white', border: '1px solid #e9d5ff', borderRadius: 8, padding: '7px 10px' }}>
              {st?.imovel?.cartorio && <div>Cartório lido {st.imovel.cartorio_fonte === 'documental' ? 'no documental' : 'no arremate'}: <strong>{st.imovel.cartorio}</strong>{st.imovel.cidade ? ` · ${st.imovel.cidade}/${st.imovel.uf || ''}` : ''}</div>}
              {pedido.auto?.status === 'buscando' && <div style={{ color: '#64748b', marginTop: 3 }}><Loader2 size={11} style={{ animation: 'spin 1s linear infinite', verticalAlign: -1 }} /> Achando esse cartório na ONR. Na primeira vez da UF pode levar até 1 minuto.</div>}
              {pedido.auto?.status === 'ok' && <div style={{ color: '#166534', marginTop: 3 }}>✓ Na ONR: <strong>{pedido.cartorios?.[0]?.nome}</strong> ({pedido.auto.motivo})</div>}
              {pedido.auto?.status === 'ambiguo' && <div style={{ color: '#92400e', marginTop: 3 }}>Confirme qual é: {pedido.auto.motivo}.</div>}
              <button type="button" onClick={() => setPedido({ ...pedido, manual: true, cartorios: null, idCartorio: '' })} style={{ marginTop: 4, background: 'none', border: 'none', padding: 0, color: '#7c3aed', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}>Escolher outro cartório</button>
            </div>
          )}
          {pedido.manual && (
            <>
              {pedido.auto?.status === 'falha' && <div style={{ fontSize: 11.5, color: '#92400e' }}>Não achei o cartório sozinho ({pedido.auto.motivo}). Busque pela UF e cidade:</div>}
              <div style={{ display: 'grid', gridTemplateColumns: '70px minmax(0, 1.4fr) auto', gap: 6 }}>
                <input placeholder="UF" maxLength={2} value={pedido.uf} onChange={(e) => setPedido({ ...pedido, uf: e.target.value.toUpperCase(), cartorios: null })} style={inp} />
                <input placeholder="Cidade" value={pedido.cidade} onChange={(e) => setPedido({ ...pedido, cidade: e.target.value, cartorios: null })} style={inp} />
                <button style={btn('white', '#7c3aed')} disabled={ocupado === 'cart'} onClick={buscarCartorios}>{ocupado === 'cart' ? 'Buscando…' : 'Cartórios'}</button>
              </div>
              {ocupado === 'cart' && <div style={{ fontSize: 11.5, color: '#64748b' }}><Loader2 size={11} style={{ animation: 'spin 1s linear infinite', verticalAlign: -1 }} /> Consultando a ONR. Quando ela precisa de um login novo, pode levar até 1 minuto.</div>}
            </>
          )}
          {pedido.cartorios && (pedido.manual || pedido.auto?.status === 'ambiguo') && !pedido.daCidade && pedido.cidade && pedido.cartorios.length > 0 && !pedido.verOutros ? (
            // 11/12 (dono): a cidade não está na ONR — não despeja a lista da UF inteira (outro cartório = matrícula de
            // outro imóvel). Só mostra se a pessoa pedir, para o caso de a comarca ser outra.
            <div style={{ fontSize: 11.5, color: '#92400e', lineHeight: 1.5 }}>
              {pedido.cidade} não tem cartório {pedido.modalidade === 'inteiro_teor' ? 'com certidão digital' : 'com matrícula online'} na ONR{st?.ambiente === 'homologacao' ? ' (no ambiente de teste da ONR só parte dos cartórios está disponível)' : ''}. O pedido por aqui não sai para essa cidade.{' '}
              <button type="button" onClick={() => setPedido({ ...pedido, verOutros: true })} style={{ background: 'none', border: 'none', padding: 0, color: '#7c3aed', fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}>A comarca do registro é outra cidade? Ver os {pedido.cartorios.length} cartórios de {pedido.uf}</button>
            </div>
          ) : pedido.cartorios && (pedido.manual || pedido.auto?.status === 'ambiguo') && (pedido.cartorios.length ? (
            <>
              {!pedido.daCidade && pedido.cidade && <div style={{ fontSize: 11.5, color: '#92400e' }}>Cartórios de {pedido.uf} na ONR. Escolha só se o registro deste imóvel for mesmo de um deles (outro cartório devolve a matrícula de outro imóvel).</div>}
              <select value={pedido.idCartorio} onChange={(e) => setPedido({ ...pedido, idCartorio: e.target.value })} style={inp}>
                <option value="">Escolha o cartório…</option>
                {pedido.cartorios.map((c) => <option key={c.id} value={c.id}>{c.nome} — {c.cidade}/{c.uf}</option>)}
              </select>
            </>
          ) : <div style={{ fontSize: 11.5, color: '#92400e' }}>Nenhum cartório {pedido.modalidade === 'inteiro_teor' ? 'com certidão digital' : 'com matrícula online'} nesta UF.</div>)}
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button style={btn('white', '#475569')} onClick={() => setPedido(null)}>Cancelar</button>
            {!pedido.idCartorio && ocupado !== 'pedir' && <span style={{ alignSelf: 'center', fontSize: 11.5, color: '#92400e' }}>{pedido.auto?.status === 'buscando' || ocupado === 'cart' ? 'Aguarde: buscando o cartório na ONR' : 'Escolha o cartório para liberar o pedido'}</span>}
            <button style={btn('#7c3aed')} disabled={ocupado === 'pedir' || !pedido.idCartorio} title={!pedido.idCartorio ? 'O pedido sai depois que o cartório estiver escolhido' : undefined} onClick={pedir}>{ocupado === 'pedir' ? 'Gerando o boleto…' : 'Pedir e gerar o boleto da ONR'}</button>
          </div>
        </div>
      )}

      {resultado?.sobDemanda && (
        <div style={{ fontSize: 12, color: '#166534', background: '#f0fdf4', borderRadius: 8, padding: '8px 10px' }}>
          {resultado.credito?.boleto ? (<>
            Boleto da ONR de {fmt(resultado.credito.boleto.valor)} gerado.{' '}
            {resultado.credito.email?.ok ? `Enviado por e-mail para ${resultado.credito.email.para}.` : `O e-mail não saiu (${resultado.credito.email?.erro || 'sem motivo'}): baixe e mande.`}{' '}
            {resultado.credito.boleto.url && <a href={resultado.credito.boleto.url} target="_blank" rel="noopener noreferrer" style={{ color: '#9a3412', fontWeight: 700 }}>Baixar o boleto</a>}
          </>) : resultado.credito?.cobre ? 'O saldo da ONR já cobre: a matrícula é pedida na próxima rodada (de hora em hora).'
            : resultado.credito?.erro ? <span style={{ color: '#991b1b' }}>O boleto da ONR não saiu: {resultado.credito.erro}</span> : 'Pedido registrado.'}
          {resultado.cobranca && <div style={{ marginTop: 3 }}>Honorário: <a href={resultado.cobranca.link} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>link da cobrança</a> ({resultado.whatsapp?.enviado ? 'enviado no WhatsApp' : `WhatsApp não saiu: ${resultado.whatsapp?.motivo || 'sem motivo'}`}).</div>}
          <div style={{ color: '#475569', marginTop: 3 }}>A pessoa responde o e-mail com o comprovante; quando compensar, a matrícula sai sozinha e vai a ela por e-mail.</div>
        </div>
      )}
      {resultado?.cobranca && !resultado.sobDemanda && (
        <div style={{ fontSize: 12, color: '#166534', background: '#f0fdf4', borderRadius: 8, padding: '8px 10px' }}>
          Cobrança de {fmt(resultado.total)} criada.{' '}
          {resultado.whatsapp?.enviado ? 'Enviada ao cliente no WhatsApp.' : `WhatsApp não saiu (${resultado.whatsapp?.motivo || 'motivo desconhecido'}): mande o link.`}{' '}
          <a href={resultado.cobranca.link} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>Link da cobrança</a>
          <div style={{ color: '#475569', marginTop: 3 }}>O pedido à ONR sai sozinho quando o pagamento cair. Acompanhe em "Cobrança dos serviços de cartório".</div>
        </div>
      )}
      {aviso && <div style={{ fontSize: 12, color: '#166534' }}>{aviso}</div>}
      {(servs || []).length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#475569' }}>Pedidos de matrícula deste lote</div>
          {servs.map((x) => (
            <div key={x.id} style={{ border: '1px solid #f1f5f9', borderRadius: 8, padding: 8, fontSize: 11.5, color: '#334155', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div><strong>#{x.id} · {x.rotulo}</strong> · matrícula {x.matricula}{x.cartorio_nome ? ` · ${x.cartorio_nome}` : ''} · {dt(x.criado_em)}</div>
              <div>Para: <strong>{x.cliente?.nome || 'você (estudo)'}</strong>{x.isento ? ' · sem honorário' : ` · honorário ${fmt(x.honorario)}`} · <strong>{ROT_SERV[x.status] || x.status}</strong>{x.origem === 'envio_juridico' ? ' · do envio ao jurídico' : ''}</div>
              {x.credito_boleto && <div>Boleto ONR {fmt(x.credito_boleto.valor)}{x.credito_boleto.email ? (x.credito_boleto.email.ok ? ` · enviado a ${x.credito_boleto.email.para} em ${dt(x.credito_boleto.email.em)}` : ` · e-mail falhou: ${x.credito_boleto.email.erro}`) : ' · e-mail ainda não enviado'}{x.comprovantes ? ` · ✓ ${x.comprovantes} comprovante(s)` : ' · sem comprovante ainda'}</div>}
              {x.credito_boleto_erro && <div style={{ color: '#991b1b' }}>Boleto da ONR não saiu: {x.credito_boleto_erro}</div>}
              {x.liberacao_email && <div>Matrícula liberada {x.liberacao_email.ok ? `e enviada a ${x.liberacao_email.para}` : `, mas o e-mail falhou: ${x.liberacao_email.erro}`}</div>}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {x.credito_boleto?.url && <a href={x.credito_boleto.url} target="_blank" rel="noopener noreferrer" style={{ ...btn('white', '#9a3412'), textDecoration: 'none' }}><ExternalLink size={11} /> Baixar boleto</a>}
                {x.credito_boleto && ['aguardando_pagamento', 'pago', 'aguardando_credito'].includes(x.status) && <button style={btn('white', '#0D63DB')} disabled={ocupado === `b${x.id}`} onClick={() => reenviarBoleto(x.id)}>{ocupado === `b${x.id}` ? '…' : 'Reenviar por e-mail'}</button>}
                {x.link_honorario && <a href={x.link_honorario} target="_blank" rel="noopener noreferrer" style={{ ...btn('white', '#0D63DB'), textDecoration: 'none' }}>Link do honorário</a>}
              </div>
            </div>
          ))}
        </div>
      )}
      {resultado && !resultado.cobranca && !resultado.sobDemanda && resultado.registro?.modalidade === 'inteiro_teor' && (
        <div style={{ fontSize: 12, color: '#166534', background: '#f0fdf4', borderRadius: 8, padding: '8px 10px' }}>
          Certidão de inteiro teor pedida{resultado.protocolo ? `: protocolo ${resultado.protocolo}` : ''}{resultado.valor_total != null ? ` (${fmt(resultado.valor_total)})` : ''}.
          {resultado.prazo_entrega && ` Prazo do cartório: ${dt(resultado.prazo_entrega)}.`}
          <div style={{ color: '#475569', marginTop: 3 }}>Quando o cartório responder, use "Verificar" no histórico: o PDF entra nos documentos como a Matrícula, com a data de hoje.</div>
        </div>
      )}
      {resultado && !resultado.cobranca && !resultado.sobDemanda && resultado.registro?.modalidade !== 'inteiro_teor' && (
        <div style={{ fontSize: 12, color: '#166534', background: '#f0fdf4', borderRadius: 8, padding: '8px 10px' }}>
          Pedido feito{resultado.valor_total != null ? ` (${fmt(resultado.valor_total)})` : ''}.{' '}
          {resultado.url
            ? <a href={resultado.url} target="_blank" rel="noopener noreferrer" style={{ color: '#0D63DB', fontWeight: 700 }}>Abrir a matrícula</a>
            : 'A ONR não devolveu o link: use "Reabrir" no histórico.'}
          <div style={{ color: '#475569', marginTop: 3 }}>O link vale 24 h depois de aberto. Salve o PDF e anexe nos documentos como "Matrícula", com a data de hoje.</div>
        </div>
      )}

      {(st?.historico || []).length > 0 && (
        <details>
          <summary style={{ cursor: 'pointer', fontSize: 12, fontWeight: 700, color: '#475569' }}>Pedidos à ONR ({st.historico.length})</summary>
          {st.historico.map((h) => {
            const vencido = h.validade_ate && new Date(h.validade_ate) < new Date();
            return (
              <div key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#475569', marginTop: 4, flexWrap: 'wrap' }}>
                <span style={{ flex: 1, minWidth: 0 }}>{dt(h.criado_em)} · <strong>{h.modalidade === 'inteiro_teor' ? 'inteiro teor' : 'visualização'}</strong>{h.status ? ` (${h.status})` : ''} · matrícula {h.matricula} · {h.cartorio_nome || `cartório ${h.id_cartorio}`}{h.valor_total != null ? ` · ${fmt(h.valor_total)}` : ''}{h.protocolo ? ` · ${h.protocolo}` : ''}</span>
                {h.modalidade === 'inteiro_teor' ? (
                  <>
                    {h.url && <a href={h.url} target="_blank" rel="noopener noreferrer" style={{ ...btn('white', '#0D63DB'), textDecoration: 'none' }}><ExternalLink size={11} /> PDF</a>}
                    {!h.anexo_id && (
                      <button style={btn('white', '#0D63DB')} disabled={ocupado === `v${h.id}`}
                        onClick={async () => { const j = await post(`v${h.id}`, { acao: 'verificar', id: h.id }); if (j) { if (j.aviso) setErro(j.aviso); await carregar(); onMudou?.(); } }}>
                        <RefreshCw size={11} /> {ocupado === `v${h.id}` ? '…' : 'Verificar'}
                      </button>
                    )}
                    {h.anexo_id && <span style={{ color: '#166534', fontWeight: 700 }}>no acervo</span>}
                  </>
                ) : (<>
                {h.url && !vencido && <a href={h.url} target="_blank" rel="noopener noreferrer" style={{ ...btn('white', '#0D63DB'), textDecoration: 'none' }}><ExternalLink size={11} /> Abrir</a>}
                <button style={btn('white', '#0D63DB')} disabled={ocupado === `r${h.id}`}
                  onClick={async () => { const j = await post(`r${h.id}`, { acao: 'reabrir', id: h.id }); if (j) { await carregar(); if (j.url) window.open(j.url, '_blank', 'noopener'); } }}>
                  <RefreshCw size={11} /> {ocupado === `r${h.id}` ? '…' : 'Reabrir'}
                </button>
                </>)}
              </div>
            );
          })}
        </details>
      )}
    </div>
  );
}
