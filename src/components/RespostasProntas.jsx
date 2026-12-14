import { useEffect, useState } from 'react';
import { supabase } from '../utils/supabase';
import { casaBusca } from '../utils/buscaTexto';

// RESPOSTAS PRONTAS DA EQUIPE (14/12, dono): textos livres para usar DURANTE a conversa (receptiva ou em andamento),
// separados dos MODELOS DA META (aprovados, cobrados, os únicos que abrem conversa fora da janela de 24 h).
// Clicar em "Usar" cola o texto na caixa — com {nome} trocado pelo primeiro nome do contato — para revisar e enviar.
// Nada sai sozinho daqui. Tabela `respostas_prontas` (RLS: equipe); "Remover" só desativa.
const primeiroNome = (n) => {
  const p = String(n || '').trim().split(/\s+/)[0] || '';
  return /^[\p{L}'-]{2,30}$/u.test(p) ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
};
export const preencherResposta = (texto, nome) => {
  const n = primeiroNome(nome);
  return String(texto || '').replace(/\{nome\}/gi, n).replace(/^,\s*/, '').replace(/\s+([,!?.])/g, '$1').replace(/^\p{Ll}/u, (c) => c.toUpperCase());
};

const botao = { border: '1px solid #e2e8f0', background: 'white', borderRadius: 8, padding: '4px 10px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', color: '#334155' };

export default function RespostasProntas({ contatoNome, onInserir }) {
  const [carga, setCarga] = useState({ estado: 'carregando', lista: [], erro: '' });
  const [busca, setBusca] = useState('');
  const [edit, setEdit] = useState(null); // { id?, titulo, texto }
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState('');

  async function carregar() {
    const { data, error } = await supabase.from('respostas_prontas').select('id,titulo,texto,usos')
      .eq('ativo', true).order('usos', { ascending: false }).order('titulo');
    if (error) setCarga({ estado: 'erro', lista: [], erro: error.message });
    else setCarga({ estado: 'ok', lista: data || [], erro: '' });
  }
  useEffect(() => { carregar(); }, []);

  async function usar(r) {
    onInserir?.(preencherResposta(r.texto, contatoNome));
    const { error } = await supabase.rpc('resposta_pronta_usada', { p_id: r.id });
    if (error) console.warn('[respostas-prontas] uso não contado:', error.message);
  }

  async function salvar() {
    const titulo = edit.titulo.trim(); const texto = edit.texto.trim();
    if (titulo.length < 2 || texto.length < 2) { setAviso('Preencha o título e o texto.'); return; }
    setSalvando(true); setAviso('');
    const q = edit.id
      ? supabase.from('respostas_prontas').update({ titulo, texto, updated_at: new Date().toISOString() }).eq('id', edit.id).select('id')
      : supabase.from('respostas_prontas').insert({ titulo, texto }).select('id');
    const { data, error } = await q;
    setSalvando(false);
    if (error || !data?.length) { setAviso(`Não salvou: ${error?.message || 'sem permissão'}`); return; }
    setEdit(null); carregar();
  }

  async function remover(r) {
    if (!window.confirm(`Remover a resposta pronta "${r.titulo}"?`)) return;
    const { data, error } = await supabase.from('respostas_prontas').update({ ativo: false, updated_at: new Date().toISOString() }).eq('id', r.id).select('id');
    if (error || !data?.length) { setAviso(`Não removeu: ${error?.message || 'sem permissão'}`); return; }
    carregar();
  }

  const lista = carga.lista.filter((r) => !busca.trim() || casaBusca(`${r.titulo} ${r.texto}`, busca));

  return (
    <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 10, marginBottom: 8, background: '#fafafa', maxHeight: '40vh', overflowY: 'auto' }}>
      <div style={{ fontSize: 11.5, color: '#64748b', marginBottom: 8, lineHeight: 1.4 }}>
        Textos da equipe para usar <strong>durante a conversa</strong>: vão para a caixa para você revisar e enviar. Não são os modelos da Meta (esses ficam em <strong>📋 Modelos do WhatsApp</strong> e servem para chamar fora da janela de 24 h). <code>{'{nome}'}</code> vira o primeiro nome do contato.
      </div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar resposta pronta…"
          style={{ flex: 1, padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 12.5 }} />
        <button type="button" style={{ ...botao, color: '#0D63DB', borderColor: '#0D63DB' }} onClick={() => setEdit({ titulo: '', texto: '' })}>+ Nova</button>
      </div>
      {aviso && <div style={{ fontSize: 12, color: '#b91c1c', marginBottom: 6 }}>{aviso}</div>}
      {edit && (
        <div style={{ border: '1px solid #bfdbfe', background: 'white', borderRadius: 10, padding: 8, marginBottom: 8, display: 'grid', gap: 6 }}>
          <input value={edit.titulo} onChange={(e) => setEdit({ ...edit, titulo: e.target.value })} placeholder="Título (só a equipe vê)" maxLength={80}
            style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 12.5 }} />
          <textarea value={edit.texto} onChange={(e) => setEdit({ ...edit, texto: e.target.value })} rows={3} placeholder="Texto que vai para o cliente. Use {nome} para o primeiro nome."
            spellCheck lang="pt-BR" style={{ padding: '6px 10px', border: '1px solid #e2e8f0', borderRadius: 8, fontSize: 12.5, fontFamily: 'inherit', resize: 'vertical' }} />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button type="button" style={botao} onClick={() => { setEdit(null); setAviso(''); }}>Cancelar</button>
            <button type="button" style={{ ...botao, background: '#111', color: 'white', borderColor: '#111' }} disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar'}</button>
          </div>
        </div>
      )}
      {carga.estado === 'carregando' && <div style={{ fontSize: 12, color: '#94a3b8' }}>Carregando…</div>}
      {carga.estado === 'erro' && <div style={{ fontSize: 12, color: '#b91c1c' }}>Não consegui ler as respostas prontas ({carga.erro}).</div>}
      {carga.estado === 'ok' && !lista.length && <div style={{ fontSize: 12, color: '#94a3b8' }}>{busca ? 'Nada com essa busca.' : 'Nenhuma resposta pronta ainda. Crie a primeira em "+ Nova".'}</div>}
      <div style={{ display: 'grid', gap: 6 }}>
        {lista.map((r) => (
          <div key={r.id} style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 10, padding: '8px 10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 12.5, color: '#111' }}>💬 {r.titulo}</strong>
              <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                <button type="button" style={{ ...botao, background: '#0D63DB', color: 'white', borderColor: '#0D63DB' }} onClick={() => usar(r)}>Usar</button>
                <button type="button" style={botao} onClick={() => setEdit({ id: r.id, titulo: r.titulo, texto: r.texto })}>Editar</button>
                <button type="button" style={{ ...botao, color: '#b91c1c' }} onClick={() => remover(r)}>Remover</button>
              </div>
            </div>
            <div style={{ fontSize: 12, color: '#475569', marginTop: 4, whiteSpace: 'pre-wrap' }}>{preencherResposta(r.texto, contatoNome)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
