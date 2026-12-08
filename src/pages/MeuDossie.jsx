import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { supabase } from '../utils/supabase';
import { useAuth } from '../contexts/AuthContext';
import CidadeAutocomplete from '../components/CidadeAutocomplete';
import { exportarDossiePdf } from '../components/DossiePDF';
import {
  PARTES, parteLiberada, TIPOS_IMOVEL, FORMAS_PAGAMENTO, SAIDAS, MARGEM_SUGERIDA, CHECKLIST_LEILAO, ETAPAS_POS,
  progressoPerfil, progressoParte, statusDe, calcularOperacao, lanceMaximo, brl,
} from '../utils/dossie';

/**
 * MEU DOSSIÊ (08/12, PPA7D) — o caderno de trabalho do aluno durante os 7 dias.
 *
 * Parte 1 grava DIRETO no perfil de investidor (`perfis`), sem tabela paralela: é o mesmo dado que a IA
 * usa nas buscas e notificações. Partes 2–6 gravam em `dossie_arrematacao` (uma linha por aluno).
 * Salva sozinho: cada alteração agenda uma gravação ~0,8 s depois; o topo diz se salvou ou se falhou.
 * Gravação que falhou NÃO vira "Salvo": o aviso fica vermelho até a próxima dar certo.
 */

const CAMPOS_P1 = ['capital_disponivel', 'capacidade_mensal', 'cidades_interesse', 'tipos_imovel', 'valor_compra_min',
  'valor_compra_max', 'perfil_investidor', 'formas_pagamento', 'margem_minima'];
const COLS_IMOVEL = 'id, titulo, tipo, modalidade, cidade, bairro, endereco, area_m2, valor_avaliacao, valor_minimo, valor_minimo_2, data_leilao, data_leilao_2, valor_mercado, url_lote';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const COR = { azul: '#0D63DB', tinta: '#0f172a', cinza: '#64748b', borda: '#e2e8f0' };
const lbl = { display: 'block', fontSize: 12, fontWeight: 700, color: '#334155', marginBottom: 4 };
const ajuda = { fontSize: 11.5, color: COR.cinza, marginTop: 4, lineHeight: 1.5 };
const inp = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', border: `1px solid ${COR.borda}`, borderRadius: 8, fontSize: 13, fontFamily: 'inherit', background: 'white' };
const grade = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 };

const STATUS_TXT = { nao_iniciada: ['Não iniciada', '#64748b', '#f1f5f9'], em_andamento: ['Em andamento', '#b45309', '#fef3c7'], concluida: ['Concluída', '#047857', '#d1fae5'] };

function lancePraca(im) { return Number(im?.valor_minimo_2) > 0 ? Number(im.valor_minimo_2) : Number(im?.valor_minimo) || null; }
function dataPraca(im) { return im?.data_leilao_2 || im?.data_leilao || null; }
const fmtData = (d) => (d ? new Date(d).toLocaleDateString('pt-BR') : '—');

// ── Campos ────────────────────────────────────────────────────────────────────────────────────────
function Dinheiro({ value, onChange, disabled, placeholder }) {
  const txt = value === null || value === undefined || value === '' ? '' : Number(value).toLocaleString('pt-BR');
  return (
    <div style={{ position: 'relative' }}>
      <span style={{ position: 'absolute', left: 10, top: 9, fontSize: 13, color: COR.cinza }}>R$</span>
      <input style={{ ...inp, paddingLeft: 32 }} inputMode="numeric" value={txt} disabled={disabled} placeholder={placeholder}
        onChange={(e) => { const d = e.target.value.replace(/\D/g, ''); onChange(d ? Number(d) : null); }} />
    </div>
  );
}
function Pct({ value, onChange, disabled, placeholder }) {
  return (
    <div style={{ position: 'relative' }}>
      <input style={{ ...inp, paddingRight: 28 }} type="number" step="0.1" min="0" value={value ?? ''} disabled={disabled} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
      <span style={{ position: 'absolute', right: 10, top: 9, fontSize: 13, color: COR.cinza }}>%</span>
    </div>
  );
}
function Chips({ opcoes, valor, onChange, multi = true, disabled }) {
  const lista = multi ? (Array.isArray(valor) ? valor : []) : [valor];
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {opcoes.map(([v, t]) => {
        const on = lista.includes(v);
        return (
          <button key={v} type="button" disabled={disabled}
            onClick={() => onChange(multi ? (on ? lista.filter((x) => x !== v) : [...lista, v]) : (on ? null : v))}
            style={{ padding: '6px 12px', borderRadius: 999, fontSize: 12.5, fontWeight: 600, cursor: disabled ? 'default' : 'pointer', fontFamily: 'inherit',
              border: `1px solid ${on ? COR.azul : COR.borda}`, background: on ? '#eff6ff' : 'white', color: on ? COR.azul : '#334155' }}>
            {on ? '✓ ' : ''}{t}
          </button>
        );
      })}
    </div>
  );
}
function Sel({ value, onChange, opcoes, disabled }) {
  return (
    <select style={inp} value={value || ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Selecione…</option>
      {opcoes.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  );
}
function Campo({ titulo, dica, children }) {
  return <div style={{ minWidth: 0 }}><label style={lbl}>{titulo}</label>{children}{dica && <div style={ajuda}>{dica}</div>}</div>;
}
function Selo({ status, pct }) {
  const [t, c, b] = STATUS_TXT[status] || STATUS_TXT.nao_iniciada;
  return <span style={{ padding: '3px 10px', borderRadius: 999, fontSize: 11.5, fontWeight: 700, color: c, background: b, whiteSpace: 'nowrap' }}>{t}{status === 'em_andamento' ? ` · ${pct}%` : ''}</span>;
}

export default function MeuDossie() {
  const { user, effectiveUserId } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const uid = effectiveUserId || user?.id;
  const readOnly = !!(effectiveUserId && user && effectiveUserId !== user.id); // modo suporte: só olha

  const [erro, setErro] = useState(null);
  const [curso, setCurso] = useState(null);         // { id, titulo, totalAulas }
  const [pf, setPf] = useState(null);                // campos da Parte 1 (perfil)
  const [dz, setDz] = useState(null);                // { imovel_id, partes }
  const [imovel, setImovel] = useState(null);        // imóvel escolhido
  const [favoritos, setFavoritos] = useState([]);
  const [salvo, setSalvo] = useState({ estado: 'ok', quando: null });
  const [ehEquipe, setEhEquipe] = useState(false);

  // ── Carga ───────────────────────────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!uid) return;
    (async () => {
      const [cr, pr, dr, rr] = await Promise.all([
        supabase.from('cursos_admin').select('id, titulo').eq('tem_dossie', true).eq('ativo', true).limit(1).maybeSingle(),
        supabase.from('perfis').select(CAMPOS_P1.join(', ')).eq('id', uid).single(),
        supabase.from('dossie_arrematacao').select('imovel_id, partes').eq('user_id', uid).maybeSingle(),
        supabase.rpc('eh_equipe'),
      ]);
      // Sem o perfil ou o dossiê, NÃO abre o formulário vazio: salvar por cima apagaria o que o aluno tinha.
      if (pr.error || dr.error) { setErro('Não consegui carregar o seu Dossiê agora. Recarregue a página.'); return; }
      setEhEquipe(!!rr.data);
      setPf({ ...pr.data, margem_minima: pr.data.margem_minima ?? MARGEM_SUGERIDA });
      setDz({ imovel_id: dr.data?.imovel_id || null, partes: dr.data?.partes || {} });
      if (cr.data) {
        const { count } = await supabase.from('aulas_admin').select('id', { count: 'exact', head: true }).eq('curso_id', cr.data.id);
        setCurso({ ...cr.data, totalAulas: count || 0 });
      } else setCurso({ id: null, titulo: '', totalAulas: 7 }); // sem curso marcado: nada fica trancado
      const { data: fav, error: ef } = await supabase.from('favoritos').select('item_id').eq('user_id', uid).eq('tipo', 'imovel').order('criado_em', { ascending: false }).limit(30);
      if (ef) console.error('[dossie] nao li os favoritos:', ef.message);
      const ids = (fav || []).map((f) => f.item_id);
      if (ids.length) {
        const { data: ims, error: ei } = await supabase.from('imoveis_leilao_mascarado').select(COLS_IMOVEL).in('id', ids);
        if (ei) console.error('[dossie] nao li os imoveis favoritos:', ei.message);
        setFavoritos(ims || []);
      }
    })();
  }, [uid]);

  // Imóvel escolhido (Parte 2 → 3, 4, 5).
  useEffect(() => {
    if (!dz?.imovel_id) { setImovel(null); return; }
    supabase.from('imoveis_leilao_mascarado').select(COLS_IMOVEL).eq('id', dz.imovel_id).maybeSingle()
      .then(({ data, error }) => { if (error) console.error('[dossie] nao li o imovel escolhido:', error.message); setImovel(data || null); });
  }, [dz?.imovel_id]);

  // Abre na parte pedida (?parte=N), vindo do cartão da aula.
  useEffect(() => {
    const n = new URLSearchParams(loc.search).get('parte');
    if (!n || !pf) return;
    setTimeout(() => document.getElementById(`parte-${n}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
  }, [loc.search, !!pf]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Gravação automática ─────────────────────────────────────────────────────────────────────────
  const timers = useRef({});
  const agendar = useCallback((chave, fn) => {
    clearTimeout(timers.current[chave]);
    setSalvo((s) => ({ ...s, estado: 'salvando' }));
    timers.current[chave] = setTimeout(async () => {
      try { await fn(); setSalvo({ estado: 'ok', quando: new Date() }); } catch (e) {
        console.error('[dossie] falha ao salvar:', e?.message || e);
        setSalvo({ estado: 'erro', quando: null });
      }
    }, 800);
  }, []);

  const setPerfil = (k, v) => {
    if (readOnly) return;
    setPf((p) => {
      const novo = { ...p, [k]: v };
      agendar('p1', async () => {
        const payload = Object.fromEntries(CAMPOS_P1.map((c) => [c, novo[c] ?? null]));
        const { data, error } = await supabase.from('perfis').update(payload).eq('id', uid).select('id');
        if (error) throw error;
        if (!data?.length) throw new Error('perfil não gravado (sessão expirada?)'); // RLS filtra sem erro
      });
      return novo;
    });
  };

  const gravarDossie = useCallback((novo) => {
    agendar('dz', async () => {
      const progresso = Object.fromEntries([2, 3, 4, 5, 6].map((n) => [`p${n}`, progressoParte(n, novo.partes, novo.imovel_id)]));
      const { data, error } = await supabase.from('dossie_arrematacao')
        .upsert({ user_id: uid, imovel_id: novo.imovel_id, partes: novo.partes, progresso, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' })
        .select('user_id');
      if (error) throw error;
      if (!data?.length) throw new Error('dossiê não gravado');
    });
  }, [agendar, uid]);

  const setParte = (n, k, v) => {
    if (readOnly) return;
    setDz((d) => {
      const novo = { ...d, partes: { ...d.partes, [`p${n}`]: { ...(d.partes[`p${n}`] || {}), [k]: v } } };
      gravarDossie(novo);
      return novo;
    });
  };
  const escolherImovel = (id) => {
    if (readOnly) return;
    setDz((d) => { const novo = { ...d, imovel_id: id }; gravarDossie(novo); return novo; });
  };

  // ── Derivados ───────────────────────────────────────────────────────────────────────────────────
  const partes = dz?.partes || {};
  const p3 = partes.p3 || {};
  const conta = useMemo(() => {
    const p4 = partes.p4 || {};
    const mesesLiq = { ate_3: 3, '3_6': 6, '6_12': 9, mais_12: 15 }[p3.liquidez];
    return {
      venda: p4.venda ?? p3.valor_mercado ?? null,
      lance: p4.lance ?? lancePraca(imovel),
      comissao_pct: p4.comissao_pct ?? 5, itbi_pct: p4.itbi_pct ?? 2,
      registro: p4.registro ?? null, dividas: p4.dividas ?? p3.dividas ?? null,
      advogado: p4.advogado ?? null, desocupacao: p4.desocupacao ?? null, reforma: p4.reforma ?? p3.reforma ?? null,
      condominio_mensal: p4.condominio_mensal ?? null, meses: p4.meses ?? mesesLiq ?? null,
      custo_financiamento: p4.custo_financiamento ?? null, corretagem_pct: p4.corretagem_pct ?? 5, imposto_pct: p4.imposto_pct ?? 15,
      entrada_pct: p4.entrada_pct ?? 25, parcelas: p4.parcelas ?? 30,
    };
  }, [partes.p4, p3.valor_mercado, p3.liquidez, p3.dividas, p3.reforma, imovel]); // eslint-disable-line react-hooks/exhaustive-deps
  const margemMin = Number(pf?.margem_minima) || MARGEM_SUGERIDA;
  const resultado = calcularOperacao(conta);
  const lanceMax = lanceMaximo(conta, margemMin);

  if (erro) return <div style={{ maxWidth: 760, margin: '80px auto', padding: 20, textAlign: 'center', color: '#991b1b' }}>{erro}</div>;
  if (!pf || !dz || !curso) return <div style={{ maxWidth: 760, margin: '120px auto', textAlign: 'center', color: '#94a3b8' }}>Carregando o seu Dossiê…</div>;

  const progP1 = progressoPerfil(pf);
  const pctDe = (n) => (n === 1 ? progP1.pct : progressoParte(n, partes, dz.imovel_id));
  const liberada = (n) => ehEquipe || parteLiberada(n, curso.totalAulas);

  const exportar = () => exportarDossiePdf({ perfil: pf, partes, imovel, conta, resultado, lanceMax, margemMin, nome: user?.user_metadata?.nome || '' });

  // ── Partes ──────────────────────────────────────────────────────────────────────────────────────
  const parte1 = (
    <>
      <div style={grade}>
        <Campo titulo="1. Capital disponível para operar" dica="Não é o seu patrimônio. É o dinheiro que você tem na mão para aportar sem comprometer sua vida, suas despesas e sua empresa.">
          <Dinheiro value={pf.capital_disponivel} onChange={(v) => setPerfil('capital_disponivel', v)} disabled={readOnly} placeholder="180.000" />
        </Campo>
        <Campo titulo="2. Capacidade de pagamento mensal" dica="Para parcelado ou financiado durante a operação (prazo típico de 12 meses).">
          <Dinheiro value={pf.capacidade_mensal} onChange={(v) => setPerfil('capacidade_mensal', v)} disabled={readOnly} placeholder="6.000" />
        </Campo>
      </div>
      <div style={{ marginTop: 14 }}>
        <Campo titulo="3. Onde quer comprar" dica="Comece pela sua região, onde você conhece as ruas e os bairros bons e ruins.">
          {(pf.cidades_interesse || []).map((c, i) => (
            <div key={`${c.cidade}-${i}`} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
              <b style={{ fontSize: 13, minWidth: 0 }}>{c.cidade}/{c.uf}</b>
              <input style={{ ...inp, flex: 1, minWidth: 180 }} placeholder="Bairros (opcional): Eloy Chaves, Medeiros" value={c.bairros || ''} disabled={readOnly}
                onChange={(e) => setPerfil('cidades_interesse', pf.cidades_interesse.map((x, j) => (j === i ? { ...x, bairros: e.target.value } : x)))} />
              {!readOnly && <button type="button" onClick={() => setPerfil('cidades_interesse', pf.cidades_interesse.filter((_, j) => j !== i))} style={{ border: 'none', background: 'none', color: '#b91c1c', cursor: 'pointer', fontSize: 12 }}>remover</button>}
            </div>
          ))}
          {!readOnly && (
            <CidadeAutocomplete placeholder="Adicionar cidade…" inputStyle={inp}
              onSelect={({ cidade, uf }) => {
                const lista = pf.cidades_interesse || [];
                if (!lista.some((x) => x.cidade === cidade && x.uf === uf)) setPerfil('cidades_interesse', [...lista, { cidade, uf, raio_km: 50 }]);
              }} />
          )}
        </Campo>
      </div>
      <div style={{ ...grade, marginTop: 14 }}>
        <Campo titulo="4a. Tipo de imóvel" dica="Pode marcar mais de um.">
          <Chips opcoes={TIPOS_IMOVEL} valor={pf.tipos_imovel} onChange={(v) => setPerfil('tipos_imovel', v)} disabled={readOnly} />
        </Campo>
        <Campo titulo="4b. Faixa de valor de compra">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 0 }}><Dinheiro value={pf.valor_compra_min} onChange={(v) => setPerfil('valor_compra_min', v)} disabled={readOnly} placeholder="de" /></div>
            <span style={{ color: COR.cinza, fontSize: 12 }}>até</span>
            <div style={{ flex: 1, minWidth: 0 }}><Dinheiro value={pf.valor_compra_max} onChange={(v) => setPerfil('valor_compra_max', v)} disabled={readOnly} placeholder="até" /></div>
          </div>
        </Campo>
        <Campo titulo="5. Saída pretendida">
          <Chips multi={false} opcoes={SAIDAS} valor={pf.perfil_investidor} onChange={(v) => setPerfil('perfil_investidor', v)} disabled={readOnly} />
        </Campo>
        <Campo titulo="6. Forma de pagamento" dica="Pode marcar mais de um.">
          <Chips opcoes={FORMAS_PAGAMENTO} valor={pf.formas_pagamento} onChange={(v) => setPerfil('formas_pagamento', v)} disabled={readOnly} />
        </Campo>
        <Campo titulo="7. Margem mínima aceita" dica="Percentual de lucro líquido. A regra da aula é 30%.">
          <Pct value={pf.margem_minima} onChange={(v) => setPerfil('margem_minima', v)} disabled={readOnly} />
        </Campo>
      </div>
      <div style={{ marginTop: 14, padding: '10px 14px', background: '#f8fafc', borderRadius: 10, fontSize: 13, color: '#334155' }}>
        “Seja honesto com os números. Um perfil realista vale muito mais do que um perfil otimista.”
        {progP1.pct === 100
          ? <div style={{ marginTop: 6, color: '#047857', fontWeight: 700 }}>✓ Perfil concluído — o BidPro passa a buscar oportunidades com esses critérios.</div>
          : <div style={{ marginTop: 6, color: '#b45309' }}>Falta: {progP1.falta.join(', ')}.</div>}
      </div>
    </>
  );

  const p2 = partes.p2 || {};
  const candidatos = Array.isArray(p2.candidatos) ? p2.candidatos : [];
  const addCandidato = (im) => {
    if (!im || candidatos.some((c) => c.id === im.id) || candidatos.length >= 5) return;
    setParte(2, 'candidatos', [...candidatos, { id: im.id, titulo: im.titulo || [im.tipo, im.bairro, im.cidade].filter(Boolean).join(' — '), cidade: im.cidade, lance: lancePraca(im), data: dataPraca(im), motivo: '' }]);
  };
  const addPorLink = async (txt) => {
    const id = String(txt || '').match(UUID)?.[0];
    if (!id) return alert('Cole o link do imóvel no BidPro (o endereço que tem /imovel/…).');
    const { data, error } = await supabase.from('imoveis_leilao_mascarado').select(COLS_IMOVEL).eq('id', id).maybeSingle();
    if (error) return alert('Não consegui ler esse imóvel agora. Tente de novo.');
    if (!data) return alert('Esse imóvel não foi encontrado no BidPro.');
    addCandidato(data);
  };
  const parte2 = (
    <>
      <div style={{ ...ajuda, marginTop: 0, marginBottom: 12 }}>O seu perfil vira filtros salvos na Busca do BidPro (cidade, tipo, faixa de valor, modalidade). Ajuste lá e salve para receber notificações.
        {' '}<button type="button" onClick={() => nav('/buscar')} style={{ border: 'none', background: 'none', color: COR.azul, cursor: 'pointer', fontWeight: 700, padding: 0, fontSize: 12 }}>Abrir a Busca →</button></div>
      <div style={grade}>
        <Campo titulo="Modalidades que aceita">
          <Chips opcoes={[['judicial', 'Leilão judicial'], ['extrajudicial', 'Leilão extrajudicial'], ['venda_direta', 'Venda direta']]} valor={p2.modalidades} onChange={(v) => setParte(2, 'modalidades', v)} disabled={readOnly} />
        </Campo>
        <Campo titulo="Desconto mínimo para olhar o imóvel" dica="Sobre a avaliação. Só para triagem: quem decide é a conta da Parte 4.">
          <Pct value={p2.desconto_min} onChange={(v) => setParte(2, 'desconto_min', v)} disabled={readOnly} placeholder="40" />
        </Campo>
      </div>
      <div style={{ marginTop: 16 }}>
        <label style={lbl}>Imóveis candidatos ({candidatos.length} de 3 a 5)</label>
        {candidatos.map((c, i) => (
          <div key={c.id} style={{ border: `1px solid ${dz.imovel_id === c.id ? COR.azul : COR.borda}`, borderRadius: 10, padding: 10, marginBottom: 8, background: dz.imovel_id === c.id ? '#eff6ff' : 'white' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ minWidth: 0 }}>
                <a href={`#/imovel/${c.id}`} style={{ fontWeight: 700, fontSize: 13, color: COR.tinta }}>{c.titulo || 'Imóvel'}</a>
                <div style={{ fontSize: 12, color: COR.cinza }}>Lance mínimo {brl(c.lance)} · leilão {fmtData(c.data)}</div>
              </div>
              {!readOnly && (
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" onClick={() => escolherImovel(dz.imovel_id === c.id ? null : c.id)} style={{ padding: '6px 10px', borderRadius: 8, border: `1px solid ${COR.azul}`, background: dz.imovel_id === c.id ? COR.azul : 'white', color: dz.imovel_id === c.id ? 'white' : COR.azul, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                    {dz.imovel_id === c.id ? '✓ Escolhido para analisar' : 'Escolher para analisar'}
                  </button>
                  <button type="button" onClick={() => { setParte(2, 'candidatos', candidatos.filter((_, j) => j !== i)); if (dz.imovel_id === c.id) escolherImovel(null); }} style={{ border: 'none', background: 'none', color: '#b91c1c', cursor: 'pointer', fontSize: 12 }}>remover</button>
                </div>
              )}
            </div>
            {dz.imovel_id !== c.id && (
              <input style={{ ...inp, marginTop: 8 }} placeholder="Motivo do descarte (localização, risco jurídico, ocupação, margem)" value={c.motivo || ''} disabled={readOnly}
                onChange={(e) => setParte(2, 'candidatos', candidatos.map((x, j) => (j === i ? { ...x, motivo: e.target.value } : x)))} />
            )}
          </div>
        ))}
        {!readOnly && candidatos.length < 5 && (
          <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
            {favoritos.filter((f) => !candidatos.some((c) => c.id === f.id)).length > 0 && (
              <select style={inp} value="" onChange={(e) => addCandidato(favoritos.find((f) => f.id === e.target.value))}>
                <option value="">+ Adicionar dos meus imóveis marcados…</option>
                {favoritos.filter((f) => !candidatos.some((c) => c.id === f.id)).map((f) => (
                  <option key={f.id} value={f.id}>{(f.titulo || [f.tipo, f.bairro, f.cidade].filter(Boolean).join(' — ')).slice(0, 90)}</option>
                ))}
              </select>
            )}
            <input style={inp} placeholder="+ Ou cole o link de um imóvel do BidPro e tecle Enter"
              onKeyDown={(e) => { if (e.key === 'Enter') { addPorLink(e.currentTarget.value); e.currentTarget.value = ''; } }} />
          </div>
        )}
      </div>
    </>
  );

  const cabImovel = imovel ? (
    <div style={{ padding: '10px 14px', background: '#f8fafc', borderRadius: 10, fontSize: 12.5, color: '#334155', marginBottom: 14, lineHeight: 1.6 }}>
      <b style={{ color: COR.tinta }}>{imovel.titulo || 'Imóvel escolhido'}</b><br />
      {[imovel.endereco, imovel.bairro, imovel.cidade].filter(Boolean).join(', ')}{imovel.area_m2 ? ` · ${imovel.area_m2} m²` : ''}<br />
      Avaliação {brl(imovel.valor_avaliacao)} · 1ª praça {brl(imovel.valor_minimo)} ({fmtData(imovel.data_leilao)})
      {Number(imovel.valor_minimo_2) > 0 ? ` · 2ª praça ${brl(imovel.valor_minimo_2)} (${fmtData(imovel.data_leilao_2)})` : ''}
    </div>
  ) : <div style={{ ...ajuda, marginTop: 0, marginBottom: 12, color: '#b45309' }}>Escolha um imóvel na Parte 2 para trazer os dados dele para cá.</div>;

  const parte3 = (
    <>
      {cabImovel}
      <h4 style={{ margin: '4px 0 10px', fontSize: 13 }}>Mercado</h4>
      <div style={grade}>
        <Campo titulo="Valor de mercado estimado" dica={Number(imovel?.valor_mercado) > 0 ? `Estimativa do BidPro para este imóvel: ${brl(imovel.valor_mercado)}.` : 'Use 3 a 5 imóveis comparáveis.'}>
          <Dinheiro value={p3.valor_mercado} onChange={(v) => setParte(3, 'valor_mercado', v)} disabled={readOnly} />
          {!readOnly && Number(imovel?.valor_mercado) > 0 && !p3.valor_mercado && <button type="button" onClick={() => setParte(3, 'valor_mercado', Math.round(Number(imovel.valor_mercado)))} style={{ marginTop: 4, border: 'none', background: 'none', color: COR.azul, cursor: 'pointer', fontSize: 12, fontWeight: 700, padding: 0 }}>Usar a estimativa do BidPro</button>}
        </Campo>
        <Campo titulo="Valor de aluguel estimado (por mês)"><Dinheiro value={p3.aluguel} onChange={(v) => setParte(3, 'aluguel', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Liquidez (tempo para vender)"><Sel value={p3.liquidez} onChange={(v) => setParte(3, 'liquidez', v)} disabled={readOnly} opcoes={[['ate_3', 'Até 3 meses'], ['3_6', '3 a 6 meses'], ['6_12', '6 a 12 meses'], ['mais_12', 'Mais de 12 meses']]} /></Campo>
        <Campo titulo="Rua e bairro"><Sel value={p3.rua} onChange={(v) => setParte(3, 'rua', v)} disabled={readOnly} opcoes={[['feia_rua_boa', 'Casa mais feia da rua boa'], ['melhor_bairro_ruim', 'Melhor casa do bairro ruim'], ['neutro', 'Nenhum dos dois']]} /></Campo>
      </div>
      <div style={{ marginTop: 10 }}>
        <Campo titulo="Imóveis comparáveis (link e preço de cada um)">
          <textarea style={{ ...inp, minHeight: 70 }} value={p3.comparaveis || ''} disabled={readOnly} onChange={(e) => setParte(3, 'comparaveis', e.target.value)} />
        </Campo>
      </div>
      <h4 style={{ margin: '16px 0 10px', fontSize: 13 }}>Técnica</h4>
      <div style={grade}>
        <Campo titulo="Estado aparente" dica="Por fotos, vistoria externa ou Street View."><Sel value={p3.estado} onChange={(v) => setParte(3, 'estado', v)} disabled={readOnly} opcoes={[['bom', 'Bom'], ['reparos', 'Precisa de reparos'], ['reforma_pesada', 'Precisa de reforma pesada'], ['nao_informado', 'Não informado']]} /></Campo>
        <Campo titulo="Reforma estimada"><Dinheiro value={p3.reforma} onChange={(v) => setParte(3, 'reforma', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Ocupação"><Sel value={p3.ocupacao} onChange={(v) => setParte(3, 'ocupacao', v)} disabled={readOnly} opcoes={[['desocupado', 'Desocupado'], ['ex_proprietario', 'Ocupado pelo ex-proprietário'], ['terceiro', 'Ocupado por terceiro'], ['nao_informado', 'Não informado']]} /></Campo>
      </div>
      <h4 style={{ margin: '16px 0 10px', fontSize: 13 }}>Jurídica</h4>
      <div style={grade}>
        <Campo titulo="Matrícula conferida"><Sel value={p3.matricula_conferida} onChange={(v) => setParte(3, 'matricula_conferida', v)} disabled={readOnly} opcoes={[['sim', 'Sim'], ['nao', 'Não']]} /></Campo>
        <Campo titulo="Edital lido" dica="Quem paga IPTU e condomínio, forma de pagamento, comissão."><Sel value={p3.edital_lido} onChange={(v) => setParte(3, 'edital_lido', v)} disabled={readOnly} opcoes={[['sim', 'Sim'], ['nao', 'Não']]} /></Campo>
        <Campo titulo="Dívidas que ficam com o arrematante"><Dinheiro value={p3.dividas} onChange={(v) => setParte(3, 'dividas', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Risco do processo"><Sel value={p3.risco} onChange={(v) => setParte(3, 'risco', v)} disabled={readOnly} opcoes={[['baixo', 'Baixo'], ['medio', 'Médio'], ['alto', 'Alto']]} /></Campo>
      </div>
      <div style={{ marginTop: 10 }}>
        <Campo titulo="Observações (penhoras, ônus, averbações, motivo do risco)">
          <textarea style={{ ...inp, minHeight: 60 }} value={p3.obs_juridica || ''} disabled={readOnly} onChange={(e) => setParte(3, 'obs_juridica', e.target.value)} />
        </Campo>
      </div>
      {imovel && <button type="button" onClick={() => nav(`/imovel/${imovel.id}`)} style={{ marginTop: 10, padding: '8px 14px', borderRadius: 8, border: `1px solid ${COR.azul}`, background: 'white', color: COR.azul, fontWeight: 700, fontSize: 12.5, cursor: 'pointer' }}>Ver relatórios e pedir análise jurídica deste imóvel →</button>}
    </>
  );

  const p4 = partes.p4 || {};
  const setP4 = (k, v) => setParte(4, k, v);
  const passou = resultado.margem >= margemMin;
  const capital = Number(pf.capital_disponivel) || 0;
  const capMensal = Number(pf.capacidade_mensal) || 0;
  const parte4 = (
    <>
      {cabImovel}
      <div style={grade}>
        <Campo titulo="Valor de saída (venda)" dica="Vem da Parte 3. Na locação, use aluguel × meses até recuperar o capital."><Dinheiro value={conta.venda} onChange={(v) => setP4('venda', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Lance (teste valores)" dica={imovel ? `Lance mínimo da praça: ${brl(lancePraca(imovel))}` : null}><Dinheiro value={conta.lance} onChange={(v) => setP4('lance', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Comissão do leiloeiro" dica="Padrão 5%; confira no edital."><Pct value={conta.comissao_pct} onChange={(v) => setP4('comissao_pct', v)} disabled={readOnly} /></Campo>
        <Campo titulo="ITBI" dica="Conforme a cidade; confira na prefeitura."><Pct value={conta.itbi_pct} onChange={(v) => setP4('itbi_pct', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Registro"><Dinheiro value={conta.registro} onChange={(v) => setP4('registro', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Dívidas que ficam com você"><Dinheiro value={conta.dividas} onChange={(v) => setP4('dividas', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Advogado (honorários)"><Dinheiro value={conta.advogado} onChange={(v) => setP4('advogado', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Desocupação"><Dinheiro value={conta.desocupacao} onChange={(v) => setP4('desocupacao', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Reforma"><Dinheiro value={conta.reforma} onChange={(v) => setP4('reforma', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Condomínio e IPTU por mês"><Dinheiro value={conta.condominio_mensal} onChange={(v) => setP4('condominio_mensal', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Meses até vender"><input style={inp} type="number" min="0" value={conta.meses ?? ''} disabled={readOnly} onChange={(e) => setP4('meses', e.target.value === '' ? null : Number(e.target.value))} /></Campo>
        <Campo titulo="Custo do financiamento ou parcelamento" dica="Juros, quando houver."><Dinheiro value={conta.custo_financiamento} onChange={(v) => setP4('custo_financiamento', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Corretagem na venda"><Pct value={conta.corretagem_pct} onChange={(v) => setP4('corretagem_pct', v)} disabled={readOnly} /></Campo>
        <Campo titulo="Imposto sobre o lucro" dica="15% pessoa física (estimativa)."><Pct value={conta.imposto_pct} onChange={(v) => setP4('imposto_pct', v)} disabled={readOnly} /></Campo>
      </div>
      <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
        {[
          ['Total investido', brl(resultado.total)],
          ['Lucro líquido', brl(resultado.lucro)],
          ['Margem líquida', `${resultado.margem.toFixed(1)}%`, passou ? '#047857' : '#b91c1c', passou ? `passa dos ${margemMin}%` : `abaixo de ${margemMin}%`],
          ['Lance máximo', lanceMax ? brl(lanceMax) : '—', COR.azul, lanceMax ? `acima disso a margem fica abaixo de ${margemMin}%` : 'preencha a venda'],
          ['Giro de capital', resultado.lucroMes !== null ? `${brl(resultado.lucroMes)}/mês` : '—', null, conta.meses ? `${conta.meses} meses com o dinheiro preso` : 'preencha os meses'],
        ].map(([t, v, cor, sub]) => (
          <div key={t} style={{ border: `1px solid ${COR.borda}`, borderRadius: 10, padding: '10px 12px', minWidth: 0 }}>
            <div style={{ fontSize: 11, color: COR.cinza, fontWeight: 700, textTransform: 'uppercase' }}>{t}</div>
            <div style={{ fontSize: 17, fontWeight: 800, color: cor || COR.tinta }}>{v}</div>
            {sub && <div style={{ fontSize: 11, color: COR.cinza }}>{sub}</div>}
          </div>
        ))}
      </div>
      <div style={{ marginTop: 14, padding: '12px 14px', background: '#f8fafc', borderRadius: 10, fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
        <b>Cabe no bolso?</b> Uma operação pode dar lucro e não caber no bolso.
        <div>À vista: {brl(resultado.aVista)} logo de saída{conta.reforma ? `, mais ${brl(conta.reforma)} de reforma` : ''}.{' '}
          {capital ? (resultado.aVista + (Number(conta.reforma) || 0) <= capital ? <b style={{ color: '#047857' }}>Cabe no capital de {brl(capital)}.</b> : <b style={{ color: '#b91c1c' }}>Passa do capital de {brl(capital)}.</b>) : 'Preencha o capital na Parte 1.'}</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
          Parcelado (se o edital autorizar): entrada de
          <div style={{ width: 90 }}><Pct value={conta.entrada_pct} onChange={(v) => setP4('entrada_pct', v)} disabled={readOnly} /></div>
          em
          <input style={{ ...inp, width: 70 }} type="number" min="1" value={conta.parcelas ?? ''} disabled={readOnly} onChange={(e) => setP4('parcelas', e.target.value === '' ? null : Number(e.target.value))} />
          parcelas
        </div>
        <div>Saída inicial de {brl(resultado.parcelado.entrada)} e {resultado.parcelado.parcelas} parcelas de {brl(resultado.parcelado.parcela)}.{' '}
          {capMensal ? (resultado.parcelado.parcela <= capMensal ? <b style={{ color: '#047857' }}>Abaixo da capacidade de {brl(capMensal)}/mês.</b> : <b style={{ color: '#b91c1c' }}>Acima da capacidade de {brl(capMensal)}/mês.</b>) : 'Preencha a capacidade mensal na Parte 1.'}</div>
      </div>
      <div style={{ ...ajuda, marginTop: 10 }}>Exemplo da aula: imóvel de R$ 300 mil arrematado por R$ 150 mil, com lucro líquido perto de R$ 59 mil.</div>
    </>
  );

  const p5 = partes.p5 || {};
  const parte5 = (
    <>
      <div style={{ padding: '14px 16px', background: COR.tinta, color: 'white', borderRadius: 12, marginBottom: 14 }}>
        <div style={{ fontSize: 12, opacity: 0.8 }}>Lance máximo (Parte 4)</div>
        <div style={{ fontSize: 22, fontWeight: 900 }}>{lanceMax ? brl(lanceMax) : 'preencha a Parte 4'}</div>
        <div style={{ fontSize: 13, marginTop: 2 }}>Passou daqui, eu paro.</div>
      </div>
      <Campo titulo="Praça em que vai entrar"><input style={inp} value={p5.praca || ''} disabled={readOnly} placeholder="2ª praça, até 25/02" onChange={(e) => setParte(5, 'praca', e.target.value)} /></Campo>
      <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
        {CHECKLIST_LEILAO.map((t, i) => (
          <label key={t} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 13, color: '#334155', cursor: readOnly ? 'default' : 'pointer' }}>
            <input type="checkbox" checked={!!p5.checklist?.[i]} disabled={readOnly}
              onChange={(e) => setParte(5, 'checklist', { ...(p5.checklist || {}), [i]: e.target.checked })} style={{ marginTop: 3 }} />
            {t}
          </label>
        ))}
      </div>
      <div style={{ ...grade, marginTop: 14 }}>
        <Campo titulo="Resultado do leilão"><Sel value={p5.resultado} onChange={(v) => setParte(5, 'resultado', v)} disabled={readOnly} opcoes={[['arrematou', 'Arrematei'], ['parou', 'Passou do limite e eu parei'], ['deserto', 'Leilão deserto'], ['nao_participou', 'Não participei']]} /></Campo>
        <Campo titulo="Valor do último lance"><Dinheiro value={p5.ultimo_lance} onChange={(v) => setParte(5, 'ultimo_lance', v)} disabled={readOnly} /></Campo>
      </div>
      <div style={{ marginTop: 10 }}>
        <Campo titulo="O que aprendi" dica="Parar no limite também conta como acerto.">
          <textarea style={{ ...inp, minHeight: 60 }} value={p5.aprendizado || ''} disabled={readOnly} onChange={(e) => setParte(5, 'aprendizado', e.target.value)} />
        </Campo>
      </div>
    </>
  );

  const p6 = partes.p6 || {};
  const etapas = p6.etapas || {};
  const setEtapa = (k, campo, v) => setParte(6, 'etapas', { ...etapas, [k]: { ...(etapas[k] || {}), [campo]: v } });
  const custoReal = ETAPAS_POS.reduce((s, [k]) => s + (Number(etapas[k]?.custo_real) || 0), 0);
  const totalReal = (Number(p5.ultimo_lance) || 0) + custoReal;
  const vendaReal = Number(p6.venda_real) || 0;
  const lucroRealBruto = vendaReal ? vendaReal * (1 - (Number(conta.corretagem_pct) || 0) / 100) - totalReal : null;
  const lucroReal = lucroRealBruto === null ? null : lucroRealBruto - (lucroRealBruto > 0 ? lucroRealBruto * (Number(conta.imposto_pct) || 0) / 100 : 0);
  const parte6 = (
    <>
      {p5.resultado !== 'arrematou' && <div style={{ ...ajuda, marginTop: 0, marginBottom: 10, color: '#b45309' }}>Esta parte é para depois de arrematar. Os valores planejados na Parte 4 ficam ao lado dos reais conforme a operação anda.</div>}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
          <thead><tr style={{ textAlign: 'left', color: '#475569' }}>{['Etapa', 'O que fazer', 'Prazo previsto', 'Custo previsto', 'Custo real'].map((h) => <th key={h} style={{ padding: 6, borderBottom: `1px solid ${COR.borda}` }}>{h}</th>)}</tr></thead>
          <tbody>
            {ETAPAS_POS.map(([k, t, dica]) => (
              <tr key={k}>
                <td style={{ padding: 6, fontWeight: 700, whiteSpace: 'nowrap' }}>{t}</td>
                <td style={{ padding: 6, minWidth: 180 }}><input style={inp} placeholder={dica} value={etapas[k]?.descricao || ''} disabled={readOnly} onChange={(e) => setEtapa(k, 'descricao', e.target.value)} /></td>
                <td style={{ padding: 6, minWidth: 120 }}><input style={inp} placeholder="ex.: 30 dias" value={etapas[k]?.prazo || ''} disabled={readOnly} onChange={(e) => setEtapa(k, 'prazo', e.target.value)} /></td>
                <td style={{ padding: 6, minWidth: 130 }}><Dinheiro value={etapas[k]?.custo_previsto} onChange={(v) => setEtapa(k, 'custo_previsto', v)} disabled={readOnly} /></td>
                <td style={{ padding: 6, minWidth: 130 }}><Dinheiro value={etapas[k]?.custo_real} onChange={(v) => setEtapa(k, 'custo_real', v)} disabled={readOnly} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ ...grade, marginTop: 12 }}>
        <Campo titulo="Venda real (ou valor do patrimônio)"><Dinheiro value={p6.venda_real} onChange={(v) => setParte(6, 'venda_real', v)} disabled={readOnly} /></Campo>
      </div>
      <div style={{ marginTop: 12, padding: '12px 14px', background: '#f8fafc', borderRadius: 10, fontSize: 13, color: '#334155', lineHeight: 1.7 }}>
        <b>Planejado:</b> lucro {brl(resultado.lucro)} · margem {resultado.margem.toFixed(1)}%<br />
        <b>Realizado:</b> {lucroReal === null ? 'preencha o último lance (Parte 5), os custos reais e a venda real' : `lucro ${brl(lucroReal)} · margem ${totalReal ? ((lucroReal / totalReal) * 100).toFixed(1) : '—'}%`}
      </div>
      <button type="button" onClick={() => nav('/atendimento')} style={{ marginTop: 12, padding: '9px 16px', borderRadius: 8, border: 'none', background: COR.azul, color: 'white', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
        Falar com Analista (assessoria de arrematação, registro e imissão na posse)
      </button>
    </>
  );

  const corpos = { 1: parte1, 2: parte2, 3: parte3, 4: parte4, 5: parte5, 6: parte6 };
  const SALVO = { salvando: ['Salvando…', COR.cinza], ok: [salvo.quando ? `Salvo às ${salvo.quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'Salva sozinho a cada campo', '#047857'], erro: ['Não consegui salvar a última alteração — confira a conexão', '#b91c1c'] };

  return (
    <div style={{ maxWidth: 920, margin: '0 auto', padding: '24px 16px 60px', fontFamily: "'Inter', sans-serif" }}>
      <button type="button" onClick={() => (curso.id ? nav(`/membros/curso/${curso.id}`) : nav('/membros'))} style={{ border: 'none', background: 'none', color: COR.cinza, cursor: 'pointer', fontSize: 13, padding: 0 }}>‹ {curso.titulo || 'Área de membros'}</button>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', margin: '8px 0 6px' }}>
        <div style={{ minWidth: 0 }}>
          <h1 style={{ margin: 0, fontSize: 24, color: COR.tinta }}>Meu Dossiê de Arrematação</h1>
          <div style={{ fontSize: 13, color: COR.cinza, marginTop: 4 }}>Cada aula preenche uma parte. No fim, você tem uma operação planejada do perfil até a saída.</div>
        </div>
        <button type="button" onClick={exportar} style={{ padding: '9px 16px', borderRadius: 8, border: `1px solid ${COR.tinta}`, background: 'white', color: COR.tinta, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Exportar PDF</button>
      </div>
      <div style={{ fontSize: 12, color: SALVO[salvo.estado][1], marginBottom: 16 }}>{readOnly ? 'Modo suporte: visualização apenas.' : SALVO[salvo.estado][0]}</div>

      {PARTES.map((p) => {
        const aberta = liberada(p.n);
        const pct = pctDe(p.n);
        return (
          <section key={p.n} id={`parte-${p.n}`} style={{ background: 'white', border: `1px solid ${COR.borda}`, borderRadius: 14, marginBottom: 14, overflow: 'hidden', scrollMarginTop: 80 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '14px 18px', borderBottom: aberta ? `1px solid ${COR.borda}` : 'none', flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: COR.cinza, textTransform: 'uppercase' }}>Parte {p.n} · {p.rotuloAula}</div>
                <div style={{ fontSize: 16, fontWeight: 800, color: COR.tinta }}>{p.titulo}</div>
              </div>
              {aberta ? <Selo status={statusDe(pct)} pct={pct} /> : <span style={{ fontSize: 12, color: COR.cinza }}>🔒 Libera na {p.rotuloAula.replace('Aulas', 'Aula').split(' a ')[0]}</span>}
            </div>
            {aberta && <div style={{ padding: '16px 18px' }}>{corpos[p.n]}</div>}
          </section>
        );
      })}
    </div>
  );
}
