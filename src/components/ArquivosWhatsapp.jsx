// ARQUIVOS DO WHATSAPP (14/12, dono): fotos e PDFs recebidos pelo WhatsApp e onde cada um foi parar. A equipe dá
// destino ao que a automação NÃO guardou — por regra, pelo WhatsApp cada número só guarda na PRÓPRIA conta; arquivo de
// um cliente chegando por outro número (o boleto do Marcos repassado ao dono) é decisão de alguém COM LOGIN, aqui.
// Tudo passa por /api/wa-midia-destino (só equipe; o servidor confere que o arremate é da conta escolhida).
import { nomePlano } from '../utils/nomePlano';
import { useEffect, useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { apiCall } from '../utils/apiCall';

const TIPOS_PESSOAL = [
  ['pessoal_rg_cnh', 'RG ou CNH'], ['pessoal_cpf', 'CPF'], ['pessoal_comprovante_residencia', 'Comprovante de residência'],
  ['pessoal_certidao', 'Certidão de estado civil'], ['pessoal_procuracao', 'Procuração'],
  ['pessoal_renda', 'Comprovante de renda (contracheque, pró-labore, IR)'], ['pessoal_outro', 'Outro documento pessoal'],
];
const TIPOS_IMOVEL = [
  ['comprovante_pagamento', 'Comprovante de pagamento'], ['comprovante_parcela', 'Comprovante de parcela'],
  ['boleto_aquisicao', 'Boleto da aquisição'], ['guia_parcela', 'Guia de parcela'], ['itbi', 'ITBI'], ['matricula', 'Matrícula'],
  ['escritura', 'Escritura'], ['carta_arrematacao', 'Carta de arrematação'], ['auto_arrematacao', 'Auto de arrematação'], ['outro', 'Outro'],
];
const dataHora = (v) => new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const guardado = (d) => /^(usuario_docs|imovel_anexos):/.test(String(d || ''));

async function chamar(path, opts) {
  const r = await apiCall(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}

function Destinar({ arquivo, onFeito }) {
  const [busca, setBusca] = useState('');
  const [contas, setContas] = useState(null);
  const [conta, setConta] = useState(null);
  const [alvo, setAlvo] = useState('');   // 'pessoal' ou id do arremate
  const [tipo, setTipo] = useState('');
  const [estado, setEstado] = useState({});

  async function buscar() {
    setEstado({ carregando: true }); setConta(null); setAlvo(''); setTipo('');
    try { const j = await chamar(`/api/wa-midia-destino?cliente=${encodeURIComponent(busca.trim())}`); setContas(j.contas || []); setEstado({}); }
    catch (e) { setEstado({ erro: e.message }); }
  }
  async function guardar() {
    setEstado({ carregando: true });
    try {
      const pessoal = alvo === 'pessoal';
      const j = await chamar('/api/wa-midia-destino', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: arquivo.id, user_id: conta.id, destino: pessoal ? 'pessoal' : 'imovel', tipo, ...(pessoal ? {} : { arrematado_id: alvo }) }),
      });
      onFeito(j.destino);
    } catch (e) { setEstado({ erro: e.message }); }
  }
  const tipos = alvo === 'pessoal' ? TIPOS_PESSOAL : TIPOS_IMOVEL;
  const campo = { width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontSize: 14, marginTop: 6 };
  return (
    <div style={{ marginTop: 8, padding: 10, background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0' }}>
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={busca} onChange={(e) => setBusca(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && busca.trim().length >= 3 && buscar()}
          placeholder="Nome do cliente (ex.: Marcos)" style={{ ...campo, marginTop: 0, flex: 1 }} />
        <button type="button" onClick={buscar} disabled={busca.trim().length < 3 || estado.carregando}
          style={{ padding: '8px 12px', borderRadius: 8, border: 'none', background: '#0D63DB', color: 'white', fontWeight: 700, cursor: 'pointer' }}>Buscar</button>
      </div>
      {contas && !contas.length && <div style={{ fontSize: 13, color: '#64748b', marginTop: 6 }}>Nenhuma conta com esse nome.</div>}
      {contas?.length > 0 && (
        <select value={conta?.id || ''} onChange={(e) => { setConta(contas.find((c) => c.id === e.target.value) || null); setAlvo(''); setTipo(''); }} style={campo}>
          <option value="">Escolha a conta…</option>
          {contas.map((c) => <option key={c.id} value={c.id}>{c.nome} ({nomePlano(c.role)})</option>)}
        </select>
      )}
      {conta && (
        <select value={alvo} onChange={(e) => { setAlvo(e.target.value); setTipo(''); }} style={campo}>
          <option value="">Guardar onde?</option>
          <option value="pessoal">Documentos pessoais de {conta.nome?.split(' ')[0]}</option>
          {conta.arremates.map((a) => <option key={a.id} value={a.id}>Arremate: {a.titulo || 'sem título'}{a.cidade ? ` — ${a.cidade}/${a.estado || ''}` : ''}</option>)}
        </select>
      )}
      {alvo && (
        <select value={tipo} onChange={(e) => setTipo(e.target.value)} style={campo}>
          <option value="">Tipo do documento…</option>
          {tipos.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      )}
      {estado.erro && <div style={{ color: '#b91c1c', fontSize: 13, marginTop: 6 }}>Não guardei: {estado.erro}</div>}
      {tipo && (
        <button type="button" onClick={guardar} disabled={estado.carregando}
          style={{ marginTop: 8, width: '100%', padding: '10px', borderRadius: 8, border: 'none', background: '#047857', color: 'white', fontWeight: 800, cursor: 'pointer' }}>
          {estado.carregando ? 'Guardando…' : 'Guardar aqui'}
        </button>
      )}
    </div>
  );
}

export default function ArquivosWhatsapp({ onClose }) {
  const [lista, setLista] = useState(null);
  const [erro, setErro] = useState('');
  const [aberto, setAberto] = useState(null);
  // 14/12 (fatia 3): o servidor diz se este papel guarda documento (admin/analista) — o consultor só consulta, e só
  // as conversas do escopo dele. A trava é no servidor; aqui só não se oferece o botão que daria 403.
  const [podeGuardar, setPodeGuardar] = useState(false);

  useEffect(() => {
    chamar('/api/wa-midia-destino').then((j) => { setLista(j.arquivos || []); setPodeGuardar(j.pode_guardar === true); }).catch((e) => setErro(e.message));
  }, []);

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 1150, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Arquivos do WhatsApp"
        style={{ width: 'min(480px, 100%)', height: '100%', background: 'white', display: 'flex', flexDirection: 'column', boxShadow: '-8px 0 24px rgba(0,0,0,0.15)' }}>
        <header style={{ display: 'flex', alignItems: 'center', padding: '12px 10px 12px 16px', borderBottom: '1px solid #e2e8f0', paddingTop: 'max(12px, env(safe-area-inset-top))' }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 16, fontWeight: 800 }}>Arquivos do WhatsApp</div>
            <div style={{ fontSize: 12, color: '#64748b' }}>{podeGuardar ? 'Últimos 30 dias · o que não foi guardado pode ser destinado aqui' : 'Últimos 30 dias · das suas conversas · quem guarda é o analista'}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" style={{ width: 40, height: 40, border: 'none', borderRadius: 10, background: '#f1f5f9', cursor: 'pointer' }}><X size={20} /></button>
        </header>
        <div style={{ flex: 1, overflowY: 'auto', padding: '8px 14px 20px' }}>
          {!lista && !erro && <div style={{ marginTop: 16, color: '#64748b' }}><Loader2 size={14} className="spin" /> Carregando…</div>}
          {erro && <div style={{ marginTop: 16, color: '#b91c1c' }}>Não consegui ler os arquivos: {erro}</div>}
          {lista && !lista.length && <div style={{ marginTop: 16, color: '#64748b' }}>Nenhum arquivo recebido nos últimos 30 dias.</div>}
          {lista?.map((a) => (
            <div key={a.id} style={{ padding: '10px 0', borderBottom: '1px solid #f1f5f9' }}>
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>{a.arquivo || (a.tipo === 'image' ? 'Foto' : 'Documento')}</div>
              <div style={{ fontSize: 12, color: '#64748b' }}>{a.nome || 'Sem nome'} · +{a.telefone} · {dataHora(a.em)}</div>
              {a.legenda && !/^\[(documento|imagem)\]$/.test(a.legenda) && <div style={{ fontSize: 12.5, marginTop: 2 }}>{a.legenda}</div>}
              <div style={{ fontSize: 12, marginTop: 4, color: guardado(a.destino) ? '#047857' : '#b45309', fontWeight: 600 }}>
                {guardado(a.destino) ? `✓ Guardado: ${a.destino.replace(/^(usuario_docs|imovel_anexos):\S+\s*/, '') || a.destino}` : `Não guardado${a.destino ? ` — ${a.destino}` : ' (ainda na fila)'}`}
              </div>
              {aberto === a.id
                ? <Destinar arquivo={a} onFeito={(destino) => { setLista((l) => l.map((x) => (x.id === a.id ? { ...x, destino } : x))); setAberto(null); }} />
                : podeGuardar && (
                  <button type="button" onClick={() => setAberto(a.id)}
                    style={{ marginTop: 6, fontSize: 12.5, padding: '5px 10px', borderRadius: 8, border: '1px solid #cbd5e1', background: 'white', color: '#0D63DB', fontWeight: 700, cursor: 'pointer' }}>
                    {guardado(a.destino) ? 'Guardar também em…' : 'Guardar em…'}
                  </button>
                )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
