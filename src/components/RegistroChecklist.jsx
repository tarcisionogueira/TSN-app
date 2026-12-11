import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, XCircle, Loader2, Send, RefreshCw } from 'lucide-react';
import { apiCall } from '../utils/apiCall';

/**
 * DOCUMENTOS PARA O REGISTRO (10/12, pedido do dono) — só equipe, na aba Registro do arremate.
 * Cruza o que o cartório pede com o que JÁ temos: documentos do imóvel (imovel_anexos, os mesmos
 * da aba Documentos) e documentos pessoais do cliente (usuario_docs, via /api/doc-pessoal).
 * A seleção é o que vai no protocolo pela ONR (e-Protocolo, /api/onr-protocolo). Ligado em 11/12,
 * depois que a homologação aceitou o protocolo de teste AC003616791. Só o admin envia (cobra créditos).
 */
const ITENS = [
  { k: 'titulo', grupo: 'imovel', rotulo: 'Título de aquisição', desc: 'Carta/auto de arrematação (judicial), escritura ou contrato do banco', tipos: ['carta_arrematacao', 'auto_arrematacao', 'escritura', 'contrato_banco'], obrig: true },
  { k: 'itbi', grupo: 'imovel', rotulo: 'Guia do ITBI paga', desc: 'Guia e comprovante de pagamento', tipos: ['itbi'], obrig: true },
  { k: 'matricula', grupo: 'imovel', rotulo: 'Matrícula', desc: 'Para conferência; o cartório do registro é o mesmo da matrícula', tipos: ['matricula'], obrig: false },
  { k: 'pagamento', grupo: 'imovel', rotulo: 'Comprovante de pagamento da arrematação', desc: 'Quitação ou guias pagas', tipos: ['comprovante_pagamento', 'boleto_aquisicao', 'comprovante_parcela'], obrig: false },
  { k: 'identidade', grupo: 'pessoal', rotulo: 'Documento com foto e CPF', desc: 'RG ou CNH (e CPF, se não constar)', tipos: ['pessoal_rg_cnh', 'pessoal_cpf'], obrig: true },
  { k: 'estado_civil', grupo: 'pessoal', rotulo: 'Certidão de casamento ou nascimento', desc: 'Estado civil do adquirente', tipos: ['pessoal_certidao'], obrig: true },
  { k: 'residencia', grupo: 'pessoal', rotulo: 'Comprovante de residência', desc: '', tipos: ['pessoal_comprovante_residencia'], obrig: false },
  { k: 'procuracao', grupo: 'pessoal', rotulo: 'Procuração', desc: 'Se o adquirente for representado', tipos: ['pessoal_procuracao'], obrig: false },
];

export default function RegistroChecklist({ docs = [], uid, arr, onAbrirDoc, onAbrirDocPessoal, onProtocolado }) {
  const [pessoais, setPessoais] = useState(null);
  const [erroPessoais, setErroPessoais] = useState('');
  const [sel, setSel] = useState({}); // id do documento → true

  useEffect(() => {
    if (!uid) { setPessoais([]); return; }
    let vivo = true;
    (async () => {
      try {
        const r = await apiCall(`/api/doc-pessoal?user_id=${uid}`);
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
        if (vivo) setPessoais(Array.isArray(d.docs) ? d.docs : []);
      } catch (e) { if (vivo) { setErroPessoais(e.message || 'falha'); setPessoais([]); } }
    })();
    return () => { vivo = false; };
  }, [uid]);

  const linhas = useMemo(() => ITENS.map((it) => {
    const fonte = it.grupo === 'imovel' ? docs : (pessoais || []);
    return { ...it, achados: fonte.filter((d) => it.tipos.includes(d.tipo)) };
  }), [docs, pessoais]);

  // Pré-seleciona o que existe (uma vez por documento novo).
  useEffect(() => {
    setSel((s) => {
      const n = { ...s };
      linhas.forEach((l) => l.achados.forEach((d) => { if (!(d.id in n)) n[d.id] = true; }));
      return n;
    });
  }, [linhas]);

  const faltam = linhas.filter((l) => l.obrig && !l.achados.length);

  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, background: '#fff', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 13, color: '#111' }}>Documentos para o registro</strong>
        <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: faltam.length ? '#fee2e2' : '#dcfce7', color: faltam.length ? '#991b1b' : '#166534' }}>
          {faltam.length ? `Faltam ${faltam.length} obrigatório(s)` : 'Obrigatórios completos'}
        </span>
      </div>
      {pessoais === null && <div style={{ fontSize: 12, color: '#64748b' }}><Loader2 size={12} style={{ animation: 'spin 1s linear infinite', verticalAlign: -2 }} /> Lendo documentos pessoais…</div>}
      {erroPessoais && <div style={{ fontSize: 12, color: '#991b1b' }}>Não consegui ler os documentos pessoais ({erroPessoais}). A lista abaixo pode marcar como faltando o que existe.</div>}

      {['imovel', 'pessoal'].map((g) => (
        <div key={g}>
          <div style={{ fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4, margin: '4px 0' }}>{g === 'imovel' ? 'Do imóvel (aba Documentos)' : 'Pessoais do cliente'}</div>
          {linhas.filter((l) => l.grupo === g).map((l) => (
            <div key={l.k} style={{ display: 'flex', gap: 8, padding: '6px 0', borderTop: '1px solid #f1f5f9', alignItems: 'flex-start' }}>
              {l.achados.length ? <CheckCircle2 size={15} color="#16a34a" style={{ flexShrink: 0, marginTop: 1 }} /> : <XCircle size={15} color={l.obrig ? '#dc2626' : '#cbd5e1'} style={{ flexShrink: 0, marginTop: 1 }} />}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: '#111' }}>{l.rotulo}{!l.obrig && <span style={{ fontWeight: 400, color: '#94a3b8' }}> · se houver</span>}</div>
                {l.desc && <div style={{ fontSize: 11, color: '#64748b' }}>{l.desc}</div>}
                {l.achados.map((d) => (
                  <label key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#334155', marginTop: 2 }}>
                    <input type="checkbox" checked={!!sel[d.id]} onChange={(e) => setSel({ ...sel, [d.id]: e.target.checked })} />
                    <button type="button" onClick={() => (g === 'imovel' ? onAbrirDoc : onAbrirDocPessoal)?.(d)}
                      style={{ background: 'none', border: 'none', padding: 0, color: '#1e3a8a', cursor: 'pointer', fontSize: 12, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{d.nome}</button>
                  </label>
                ))}
                {!l.achados.length && <div style={{ fontSize: 11, color: l.obrig ? '#b91c1c' : '#94a3b8' }}>{g === 'imovel' ? 'Anexe na aba Documentos.' : 'Anexe em "Documentos pessoais" do cliente.'}</div>}
              </div>
            </div>
          ))}
        </div>
      ))}

      <ProtocolarOnr arr={arr} linhas={linhas} sel={sel} onProtocolado={onProtocolado} />
    </div>
  );
}

// Apresentante padrão = a empresa do dono (o mesmo do protocolo de teste aceito). O servidor guarda o último
// usado em app_config.onr_apresentante e ele vem no GET; estes são só o ponto de partida.
const APRESENTANTE_PADRAO = { nome: 'NOGUEIRA EMPREENDIMENTOS LTDA', cpfCnpj: '02311492000161', ddd: '', telefone: '', email: '', cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: 'Feira de Santana', uf: 'BA' };
const CAMPOS_AP = [['nome', 'Nome / razão social', 2], ['cpfCnpj', 'CPF/CNPJ', 1], ['email', 'E-mail', 1], ['ddd', 'DDD', 0.4], ['telefone', 'Telefone', 1], ['cep', 'CEP', 0.8],
  ['logradouro', 'Rua', 2], ['numero', 'Nº', 0.5], ['complemento', 'Compl.', 0.8], ['bairro', 'Bairro', 1], ['cidade', 'Cidade', 1], ['uf', 'UF', 0.4]];
// OPERAÇÕES DE LEILÃO no e-Protocolo (11/12, dono: visualização, inteiro teor, averbação e registro). Os códigos são
// do manual da ONR (InsertPedidoTituloDigitalAC_v4_Base64, 3.6.56). Registro e averbação são o MESMO envio; muda o código.
const OPERACOES = [
  { id: 5, grupo: 'Registro', rotulo: 'Registro da carta de arrematação / ordem judicial', titulos: ['carta_arrematacao', 'auto_arrematacao'] },
  { id: 1, grupo: 'Registro', rotulo: 'Registro de escritura pública (pede livro e folha)', titulos: ['escritura'] },
  { id: 4, grupo: 'Registro', rotulo: 'Registro de contrato do banco (instrumento com força de escritura)', titulos: ['contrato_banco'] },
  { id: 2, grupo: 'Registro', rotulo: 'Registro de instrumento particular', titulos: [] },
  { id: 7, grupo: 'Averbação', rotulo: 'Averbação por requerimento (ex.: casamento, construção, baixa de penhora)', titulos: [] },
  { id: 6, grupo: 'Averbação', rotulo: 'Averbação de cancelamento de garantia (hipoteca, alienação fiduciária)', titulos: [] },
  { id: 14, grupo: 'Averbação', rotulo: 'Averbação de cancelamento de indisponibilidade', titulos: [] },
];
const ehPdf = (n) => /\.(pdf|p7s)$/i.test(String(n || ''));
const inp = { padding: '6px 8px', border: '1px solid #cbd5e1', borderRadius: 7, fontSize: 12, boxSizing: 'border-box', width: '100%', fontFamily: 'inherit' };

function ProtocolarOnr({ arr, linhas, sel, onProtocolado }) {
  const [info, setInfo] = useState(null);
  const [erroInfo, setErroInfo] = useState('');
  const [aberto, setAberto] = useState(false);
  const [uf, setUf] = useState(arr?.estado || '');
  const [cidade, setCidade] = useState(arr?.cidade || '');
  const [cartorios, setCartorios] = useState(null);
  const [buscando, setBuscando] = useState(false);
  const [cns, setCns] = useState('');
  const [dataTitulo, setDataTitulo] = useState('');
  const [idTipo, setIdTipo] = useState('');
  const [livro, setLivro] = useState('');
  const [folha, setFolha] = useState('');
  const [ap, setAp] = useState(APRESENTANTE_PADRAO);
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, texto }
  const [acompanhando, setAcompanhando] = useState(null);

  const carregar = React.useCallback(async () => {
    if (!arr?.id) return;
    try {
      const r = await apiCall(`/api/onr-protocolo?arrematado_id=${arr.id}`);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
      setInfo(d); setErroInfo('');
      if (d.apresentante) setAp((a) => ({ ...a, ...d.apresentante }));
    } catch (e) { setErroInfo(e.message || 'falha'); }
  }, [arr?.id]);
  useEffect(() => { carregar(); }, [carregar]);

  const escolhidos = linhas.flatMap((l) => l.achados.map((d) => ({ ...d, grupo: l.grupo }))).filter((d) => sel[d.id]);
  const naoPdf = escolhidos.filter((d) => !ehPdf(d.nome));
  const cartorioHint = arr?.imovel?.cartorio || '';
  // Sugere a operação pelo título marcado (carta → ordem judicial, escritura → escritura, contrato do banco → 4).
  const sugerida = OPERACOES.find((o) => o.titulos.some((t) => escolhidos.some((d) => d.tipo === t)));
  useEffect(() => { if (aberto && !idTipo && sugerida) setIdTipo(String(sugerida.id)); }, [aberto, idTipo, sugerida]);
  const operacao = OPERACOES.find((o) => String(o.id) === String(idTipo));

  const buscar = async () => {
    setBuscando(true); setMsg(null);
    try {
      const r = await apiCall('/api/onr-protocolo', { method: 'POST', body: JSON.stringify({ acao: 'cartorios', uf, cidade }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.erro || d.error || `Erro ${r.status}`);
      setCartorios(d);
      if (d.cartorios.length === 1) setCns(d.cartorios[0].cns);
    } catch (e) { setMsg({ ok: false, texto: `Cartórios: ${e.message}` }); }
    setBuscando(false);
  };

  const protocolar = async () => {
    const c = (cartorios?.cartorios || []).find((x) => x.cns === cns);
    if (!c) { setMsg({ ok: false, texto: 'Escolha o cartório.' }); return; }
    if (!operacao) { setMsg({ ok: false, texto: 'Escolha a operação (registro ou averbação).' }); return; }
    if (operacao.id === 1 && (!livro.trim() || !folha.trim())) { setMsg({ ok: false, texto: 'Escritura pública: informe livro e folha.' }); return; }
    if (!dataTitulo) { setMsg({ ok: false, texto: 'Informe a data do título (auto, carta ou escritura).' }); return; }
    if (naoPdf.length) { setMsg({ ok: false, texto: `A ONR só aceita PDF. Desmarque: ${naoPdf.map((d) => d.nome).join(', ')}` }); return; }
    const amb = info?.homologacao ? 'HOMOLOGAÇÃO (teste)' : 'PRODUÇÃO';
    if (!window.confirm(`${operacao.rotulo}\n\nEnviar ${escolhidos.length} documento(s) ao ${c.nome} pela ONR, ambiente ${amb}?\n\nO envio cobra taxa e prenotação dos créditos do convênio.`)) return;
    setEnviando(true); setMsg(null);
    try {
      const r = await apiCall('/api/onr-protocolo', { method: 'POST', body: JSON.stringify({
        acao: 'protocolar', arrematado_id: arr.id, cns, cartorio_nome: c.nome, cidade: c.cidade, uf: c.uf,
        id_tipo_servico: Number(idTipo), data_titulo: dataTitulo, livro, folha, apresentante: ap,
        anexos: escolhidos.filter((d) => d.grupo === 'imovel').map((d) => d.id),
        pessoais: escolhidos.filter((d) => d.grupo === 'pessoal').map((d) => d.id),
      }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.erro || d.error || `Erro ${r.status}`);
      setMsg({ ok: true, texto: `Protocolado: ${d.protocolo || `pedido ${d.id_pedido}`}.${d.aviso ? ` ${d.aviso}` : ''}` });
      setAberto(false);
      await carregar(); onProtocolado?.();
    } catch (e) { setMsg({ ok: false, texto: e.message }); }
    setEnviando(false);
  };

  const acompanhar = async (p) => {
    setAcompanhando(p.id); setMsg(null);
    try {
      const r = await apiCall('/api/onr-protocolo', { method: 'POST', body: JSON.stringify({ acao: 'acompanhar', id: p.id }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok) throw new Error(d.erro || d.error || `Erro ${r.status}`);
      setMsg({ ok: true, texto: `${p.numero_protocolo}: ${d.status || 'consultado (veja os detalhes abaixo)'}` });
      await carregar();
    } catch (e) { setMsg({ ok: false, texto: e.message }); }
    setAcompanhando(null);
  };

  const pode = !!info?.pode_enviar;
  return (
    <div style={{ borderTop: '1px dashed #e2e8f0', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button disabled={!pode || !escolhidos.length} onClick={() => setAberto((v) => !v)}
          title={!pode ? 'Só o administrador, com a ONR configurada' : (!escolhidos.length ? 'Marque os documentos acima' : '')}
          style={{ padding: '7px 12px', border: 'none', borderRadius: 8, background: pode && escolhidos.length ? '#0D63DB' : '#94a3b8', color: 'white', fontWeight: 700, fontSize: 12, cursor: pode && escolhidos.length ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Send size={12} /> Registro / averbação pela ONR ({escolhidos.length})
        </button>
        {info?.homologacao && <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 999, background: '#fef3c7', color: '#92400e' }}>ONR em homologação (teste)</span>}
        {erroInfo && <span style={{ fontSize: 11, color: '#991b1b' }}>Não consegui ler os protocolos ({erroInfo}).</span>}
      </div>
      {naoPdf.length > 0 && <div style={{ fontSize: 11, color: '#92400e' }}>A ONR só aceita PDF. Desmarque ou converta: {naoPdf.map((d) => d.nome).join(', ')}</div>}

      {aberto && (
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 10, background: '#f8fafc', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: '#475569', width: 60 }}>UF<input style={inp} value={uf} onChange={(e) => setUf(e.target.value.toUpperCase())} maxLength={2} /></label>
            <label style={{ fontSize: 11, color: '#475569', flex: 1, minWidth: 140 }}>Cidade<input style={inp} value={cidade} onChange={(e) => setCidade(e.target.value)} /></label>
            <button onClick={buscar} disabled={buscando || !uf} style={{ padding: '6px 10px', borderRadius: 7, border: '1px solid #cbd5e1', background: 'white', fontSize: 12, cursor: 'pointer' }}>{buscando ? 'Buscando…' : 'Cartórios'}</button>
          </div>
          {cartorioHint && <div style={{ fontSize: 11, color: '#64748b' }}>Cartório no arremate: {cartorioHint}</div>}
          {cartorios && (
            <select style={inp} value={cns} onChange={(e) => setCns(e.target.value)}>
              <option value="">{cartorios.cartorios.length ? `Escolha (${cartorios.da_cidade ? 'da cidade' : `nenhum na cidade; ${cartorios.total_uf} na UF`})` : 'Nenhum cartório com e-Protocolo encontrado'}</option>
              {cartorios.cartorios.map((c) => <option key={c.cns} value={c.cns}>{c.nome} — {c.cidade}/{c.uf} (CNS {c.cns})</option>)}
            </select>
          )}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <label style={{ fontSize: 11, color: '#475569', width: 150 }}>Data do título*<input type="date" style={inp} value={dataTitulo} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDataTitulo(e.target.value)} /></label>
            {operacao?.id === 1 && <label style={{ fontSize: 11, color: '#475569', width: 80 }}>Livro*<input style={inp} value={livro} onChange={(e) => setLivro(e.target.value)} /></label>}
            {operacao?.id === 1 && <label style={{ fontSize: 11, color: '#475569', width: 80 }}>Folha*<input style={inp} value={folha} onChange={(e) => setFolha(e.target.value)} /></label>}
          </div>
          <label style={{ fontSize: 11, color: '#475569' }}>Operação*
            <select style={inp} value={idTipo} onChange={(e) => setIdTipo(e.target.value)}>
              <option value="">Escolha registro ou averbação…</option>
              {['Registro', 'Averbação'].map((g) => (
                <optgroup key={g} label={g}>{OPERACOES.filter((o) => o.grupo === g).map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}</optgroup>
              ))}
            </select>
          </label>
          <div style={{ fontSize: 10.5, color: '#64748b' }}>Data do título = data do auto, da carta, da escritura ou do requerimento.{sugerida && String(sugerida.id) === String(idTipo) ? ' Operação sugerida pelo título marcado.' : ''}</div>
          <div style={{ fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>Apresentante</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {CAMPOS_AP.map(([k, rot, peso]) => (
              <label key={k} style={{ fontSize: 11, color: '#475569', flex: `${peso} 1 ${Math.round(peso * 110)}px` }}>{rot}
                <input style={inp} value={ap[k] || ''} onChange={(e) => setAp({ ...ap, [k]: e.target.value })} />
              </label>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button onClick={protocolar} disabled={enviando} style={{ padding: '7px 12px', border: 'none', borderRadius: 8, background: '#0D63DB', color: 'white', fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
              {enviando ? 'Enviando…' : `Enviar ${escolhidos.length} documento(s) (gasta créditos)`}
            </button>
            <button onClick={() => setAberto(false)} style={{ padding: '7px 10px', border: '1px solid #cbd5e1', borderRadius: 8, background: 'white', fontSize: 12, cursor: 'pointer' }}>Cancelar</button>
          </div>
        </div>
      )}

      {msg && <div style={{ fontSize: 12, color: msg.ok ? '#166534' : '#991b1b' }}>{msg.texto}</div>}

      {(info?.protocolos || []).length > 0 && (
        <div>
          <div style={{ fontSize: 10.5, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4, margin: '4px 0' }}>Protocolos pela ONR</div>
          {info.protocolos.map((p) => (
            <div key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12, padding: '4px 0', borderTop: '1px solid #f1f5f9', flexWrap: 'wrap' }}>
              <strong>{p.numero_protocolo}</strong>
              <span style={{ color: '#64748b' }}>{p.cartorio_nome || `CNS ${p.cns}`} · {new Date(p.criado_em).toLocaleDateString('pt-BR')} · {(p.docs_enviados || []).length} doc(s)</span>
              {p.ambiente && /hml/i.test(p.ambiente) && <span style={{ fontSize: 10, color: '#92400e' }}>teste</span>}
              {p.retorno?.VLTotal != null && <span style={{ color: '#334155' }}>custas: R$ {String(p.retorno.VLTotal)}</span>}
              {p.retorno?.NumeroPrenotacao && <span style={{ color: '#334155' }}>prenotação {p.retorno.NumeroPrenotacao}</span>}
              {p.id_pedido && pode && (
                <button onClick={() => acompanhar(p)} disabled={acompanhando === p.id} style={{ marginLeft: 'auto', padding: '3px 8px', border: '1px solid #cbd5e1', borderRadius: 6, background: 'white', fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <RefreshCw size={11} /> {acompanhando === p.id ? 'Consultando…' : 'Acompanhar'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
