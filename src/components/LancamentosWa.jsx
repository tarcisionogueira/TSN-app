import { useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';

// LANÇAMENTOS DO MÊS (10/12, dono: "1 a 3 lançamentos por mês, podendo alterar esse fluxo").
// O que está aqui é a ÚNICA fonte de urgência que a IA do WhatsApp pode usar (api/_wa-acervo.js
// lê `app_config.wa_lancamentos`, com cache de 10 min): data real, condição e prazo reais. Sem
// lançamento ativo, a IA não fala de lançamento — nunca inventa escassez.
// Grava a lista inteira num `upsert` com `.select()`: sem a prova, RLS que não deixa gravar
// pareceria sucesso.
const vazio = () => ({ titulo: '', data: '', oferta: '', fecha_em: '', link: '', grupo: '', grupo_ate: '', ativo: true });
// 11/12: grupo do WhatsApp do lançamento. A IA convida quem conversa depois de levantar o dossiê mínimo (api/whatsapp-responder.js,
// momentoDoGrupo); o link é colado pelo código. Mesmo formato que api/_wa-acervo.js aceita (RE_LINK_GRUPO).
const GRUPO_OK = /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]{10,40}$/;
// Mesma regra de api/_wa-acervo.js (fimDoGrupo/grupoDosLancamentos): o grupo vale até o fim da campanha (grupo_ate → fecha_em
// → data); com dois no ar, vale o que termina primeiro. Repetida aqui para a tela dizer qual grupo a IA está usando AGORA.
const fimDoGrupo = (l) => { for (const v of [l?.grupo_ate, l?.fecha_em, l?.data]) { const t = v ? Date.parse(v) : NaN; if (Number.isFinite(t)) return t; } return null; };
const dataBr = (t) => new Date(t).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
// datetime-local (sem fuso) ⇄ ISO. O navegador do dono está em Brasília: o valor digitado é hora local.
const paraCampo = (iso) => { if (!iso) return ''; const d = new Date(iso); if (Number.isNaN(d.getTime())) return ''; const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const paraIso = (v) => (v ? new Date(v).toISOString() : '');
// 11/12: a LP das palestras (lucreantesdearrematar.com.br) também é nossa — a IA deixa passar os dois.
const LINK_OK = /^https:\/\/(www\.)?(bidprobrasil|lucreantesdearrematar)\.com\.br\//;

export default function LancamentosWa() {
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState('');
  const [leituraFalhou, setLeituraFalhou] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [salvoEm, setSalvoEm] = useState(null);

  useEffect(() => {
    let vivo = true;
    supabase.from('app_config').select('value').eq('key', 'wa_lancamentos').maybeSingle()
      .then(({ data, error }) => {
        if (!vivo) return;
        // 19/12 (#654): leitura falhou = lista DESCONHECIDA, não vazia. Salvar por cima apagaria os lançamentos.
        if (error) { setErro(`Não consegui ler os lançamentos: ${error.message}. Recarregue antes de salvar.`); setLista([]); setLeituraFalhou(true); return; }
        try { const v = data?.value ? JSON.parse(data.value) : []; setLista(Array.isArray(v) ? v : []); }
        catch (e) { setErro(`O valor salvo não é uma lista válida (${e.message}). Salvar de novo substitui.`); setLista([]); }
      });
    return () => { vivo = false; };
  }, []);

  const mudar = (i, campo, valor) => setLista((l) => l.map((x, k) => (k === i ? { ...x, [campo]: valor } : x)));

  async function salvar(nova = lista) {
    if (leituraFalhou) { setErro('A lista salva não foi lida; salvar agora apagaria os lançamentos. Recarregue a página.'); return; }
    const limpa = nova.filter((l) => String(l.titulo || '').trim()).map((l) => ({ ...l, titulo: l.titulo.trim() }));
    const linkRuim = limpa.find((l) => l.link && !LINK_OK.test(l.link));
    if (linkRuim) { setErro(`O link de "${linkRuim.titulo}" precisa ser do bidprobrasil.com.br ou do lucreantesdearrematar.com.br — a IA apaga link de outro domínio da resposta.`); return; }
    const grupoRuim = limpa.find((l) => l.grupo && !GRUPO_OK.test(l.grupo));
    if (grupoRuim) { setErro(`O grupo de "${grupoRuim.titulo}" precisa ser um convite do WhatsApp (https://chat.whatsapp.com/…).`); return; }
    const grupoSemFim = limpa.find((l) => l.grupo && !fimDoGrupo(l));
    if (grupoSemFim) { setErro(`O grupo de "${grupoSemFim.titulo}" precisa de prazo: preencha "Convidar para o grupo até" (fim da campanha). Sem prazo, a IA não convida.`); return; }
    const repetido = limpa.find((l, i) => l.grupo && limpa.some((o, k) => k !== i && o.grupo === l.grupo));
    if (repetido) { setErro(`O mesmo grupo está em dois lançamentos ("${repetido.titulo}"). Cada lançamento tem o seu grupo.`); return; }
    setSalvando(true); setErro('');
    const { data, error } = await supabase.from('app_config')
      .upsert({ key: 'wa_lancamentos', value: JSON.stringify(limpa) }, { onConflict: 'key' }).select('key');
    setSalvando(false);
    if (error) setErro(`Não salvou: ${error.message}`);
    else if (!data?.length) setErro('Não salvou: nenhuma linha foi gravada (permissão). Nada mudou.');
    else { setLista(limpa); setSalvoEm(Date.now()); }
  }

  const agora = Date.now();
  const situacao = (l) => {
    if (l.ativo === false) return { t: 'rascunho — a IA não vê', c: '#64748b' };
    if (l.fecha_em && new Date(l.fecha_em).getTime() <= agora) return { t: 'condição vencida — saiu da IA', c: '#b91c1c' };
    if (!l.fecha_em && l.data && new Date(l.data).getTime() <= agora) return { t: 'já aconteceu — saiu da IA', c: '#b91c1c' };
    return { t: 'no ar — a IA pode comentar', c: '#065f46' };
  };
  const grupoEmUso = (() => {
    const vivos = (lista || []).filter((l) => l.titulo && l.ativo !== false && GRUPO_OK.test(String(l.grupo || '')))
      .map((l) => ({ l, fim: fimDoGrupo(l) })).filter((x) => x.fim && x.fim > agora).sort((a, b) => a.fim - b.fim);
    return vivos[0]?.l || null;
  })();
  const situacaoGrupo = (l) => {
    if (!l.grupo) return null;
    const fim = fimDoGrupo(l);
    if (l.ativo === false) return { t: 'grupo: rascunho, a IA não convida', c: '#64748b' };
    if (!fim) return { t: 'grupo sem prazo: a IA não convida', c: '#b91c1c' };
    if (fim <= agora) return { t: `grupo encerrado em ${dataBr(fim)}: a IA parou de convidar`, c: '#b91c1c' };
    if (grupoEmUso === l) return { t: `grupo EM USO: a IA convida até ${dataBr(fim)}`, c: '#065f46' };
    return { t: `grupo na espera: entra quando o grupo em uso encerrar`, c: '#b45309' };
  };
  const input = { width: '100%', padding: '7px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box', fontFamily: 'inherit' };
  const rot = { fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 3, display: 'block' };

  return (
    <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 12, padding: '14px 16px', marginBottom: 18 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
        <strong style={{ fontSize: 15 }}>🚀 Lançamentos do mês</strong>
        <span style={{ fontSize: 12, color: '#9a3412' }}>o que a IA do WhatsApp pode anunciar, com data e prazo reais</span>
      </div>
      <div style={{ fontSize: 12, color: '#7c2d12', lineHeight: 1.5, marginBottom: 10 }}>
        A IA comenta o lançamento quando encaixa na conversa e usa o prazo daqui como gatilho de tempo. Sem lançamento no ar, ela não fala de lançamento.
        Os modelos de WhatsApp “lanc_…” (convite, lembretes, última chamada) saem pela <b>Nova conversa → Um público</b> na tela de Atendimento.
      </div>
      {erro && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: 8, padding: '8px 12px', fontSize: 12.5, marginBottom: 10 }}>{erro}</div>}
      {lista === null ? <div style={{ fontSize: 12, color: '#64748b' }}>Carregando…</div> : (
        <>
          {!lista.length && <div style={{ fontSize: 12.5, color: '#64748b', marginBottom: 8 }}>Nenhum lançamento cadastrado.</div>}
          {lista.map((l, i) => {
            const st = situacao(l);
            const sg = situacaoGrupo(l);
            return (
              <div key={i} style={{ background: 'white', border: '1px solid #fde2c8', borderRadius: 10, padding: 12, marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11.5, fontWeight: 800, color: st.c }}>● {st.t}</span>
                  {sg && <span style={{ fontSize: 11.5, fontWeight: 800, color: sg.c }}>● {sg.t}</span>}
                  <label style={{ marginLeft: 'auto', fontSize: 12, display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={l.ativo !== false} onChange={(e) => mudar(i, 'ativo', e.target.checked)} /> no ar
                  </label>
                  <button type="button" onClick={() => { if (window.confirm(`Remover "${l.titulo || 'este lançamento'}"? (só sai de vez ao salvar)`)) setLista((x) => x.filter((_, k) => k !== i)); }}
                    style={{ border: 'none', background: 'none', color: '#b91c1c', cursor: 'pointer', fontSize: 12, fontWeight: 700 }}>Remover</button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                  <div><span style={rot}>Nome do lançamento</span><input style={input} value={l.titulo || ''} onChange={(e) => mudar(i, 'titulo', e.target.value)} placeholder="Ex.: Imersão Leilão Seguro — turma de janeiro" /></div>
                  <div><span style={rot}>Quando acontece (Brasília)</span><input type="datetime-local" style={input} value={paraCampo(l.data)} onChange={(e) => mudar(i, 'data', paraIso(e.target.value))} /></div>
                  <div style={{ gridColumn: '1 / -1' }}><span style={rot}>Condição especial (o que a IA pode prometer — só o que é verdade)</span><input style={input} value={l.oferta || ''} onChange={(e) => mudar(i, 'oferta', e.target.value)} placeholder="Ex.: 30% de desconto no Investidor Pro anual para quem entrar na aula" /></div>
                  <div><span style={rot}>A condição vale até (Brasília)</span><input type="datetime-local" style={input} value={paraCampo(l.fecha_em)} onChange={(e) => mudar(i, 'fecha_em', paraIso(e.target.value))} /></div>
                  <div><span style={rot}>Link de inscrição (bidprobrasil.com.br)</span><input style={input} value={l.link || ''} onChange={(e) => mudar(i, 'link', e.target.value.trim())} placeholder="https://bidprobrasil.com.br/aula/…" /></div>
                  <div style={{ gridColumn: '1 / -1' }}><span style={rot}>Grupo do WhatsApp do lançamento (a IA convida quem conversa, depois de saber objetivo, caminho, cidade e capital)</span><input style={input} value={l.grupo || ''} onChange={(e) => mudar(i, 'grupo', e.target.value.trim())} placeholder="https://chat.whatsapp.com/…" /></div>
                  {l.grupo && <div><span style={rot}>Convidar para o grupo até (fim da campanha, Brasília)</span><input type="datetime-local" style={input} value={paraCampo(l.grupo_ate)} onChange={(e) => mudar(i, 'grupo_ate', paraIso(e.target.value))} />
                    {!l.grupo_ate && fimDoGrupo(l) && <span style={{ fontSize: 11, color: '#9a3412' }}>Vazio: vale até {dataBr(fimDoGrupo(l))} ({l.fecha_em ? 'fim da condição' : 'hora do evento'}).</span>}</div>}
                </div>
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setLista((l) => [...l, vazio()])}
              style={{ border: '1px dashed #fb923c', background: 'white', color: '#9a3412', borderRadius: 9, padding: '7px 12px', fontWeight: 800, fontSize: 12.5, cursor: 'pointer' }}>＋ Adicionar lançamento</button>
            <button type="button" disabled={salvando} onClick={() => salvar()}
              style={{ border: 'none', background: '#ea580c', color: 'white', borderRadius: 9, padding: '8px 16px', fontWeight: 800, fontSize: 12.5, cursor: 'pointer', opacity: salvando ? 0.6 : 1 }}>{salvando ? 'Salvando…' : 'Salvar lançamentos'}</button>
            {salvoEm && !salvando && <span style={{ fontSize: 12, color: '#166534' }}>✓ Salvo — a IA passa a ver em até 10 minutos</span>}
          </div>
        </>
      )}
    </div>
  );
}
