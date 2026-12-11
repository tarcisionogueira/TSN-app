// DOSSIÊ DO CLIENTE (11/12, dono): no Atendimento, um botão abre tudo o que se sabe da pessoa antes da abordagem —
// perfil do investidor, o que a IA do WhatsApp levantou, as inscrições nas LPs (com as respostas do formulário/pesquisa),
// a atividade no app e, no topo, O QUE FALTA SABER (é a lista do que perguntar). Tudo vem de uma RPC só,
// `dossie_do_chamado` (só equipe; fora dela devolve null).
import { useEffect, useState } from 'react';
import { X, Loader2 } from 'lucide-react';
import { supabase } from '../utils/supabase';

const ROTULOS = {
  objetivo: 'Objetivo', faixa_capital: 'Faixa de capital', capital_disponivel: 'Capital disponível',
  capacidade_mensal: 'Capacidade mensal', experiencia: 'Experiência', cidades_interesse: 'Cidades de interesse',
  consorcio: 'Consórcio', veiculos: 'Veículos', caminho: 'Caminho',
  perfil_ia: 'Perfil levantado', interesse: 'Interesse', anuncio: 'Veio do anúncio', primeira_msg: 'Primeira mensagem',
  pediu_humano_em: 'Pediu atendente em', motivo_humano: 'Motivo', optout_em: 'Pediu para não receber mensagens',
  lotes_vistos_30d: 'Lotes vistos (30 dias)', relatorios: 'Relatórios gerados', ultimo_relatorio: 'Último relatório',
  emails_abertos_30d: 'E-mails abertos (30 dias)', casos: 'Casos de assessoria',
  city: 'Cidade', state: 'UF',
};
const brl = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const ehData = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);

function valorTexto(chave, v) {
  if (v === null || v === undefined || v === '') return null;
  if (ehData(v)) return new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  if (chave === 'capital_disponivel' || chave === 'capacidade_mensal') return brl(v);
  if (chave === 'cidades_interesse' && Array.isArray(v)) return v.map((c) => [c.cidade, c.uf].filter(Boolean).join('/')).join(', ') || null;
  if (chave === 'perfil_ia' && typeof v === 'string') {
    return v.split(';').map((s) => s.trim()).filter((s) => s && !/=\?$/.test(s)).map((s) => s.replace('=', ': ')).join(' · ') || null;
  }
  if (typeof v === 'object') return Object.entries(v).filter(([, x]) => x !== '' && x != null).map(([k, x]) => `${ROTULOS[k] || k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join(' · ') || null;
  return String(v).replace(/_/g, ' ');
}

function Bloco({ titulo, dados, pular = [] }) {
  const linhas = Object.entries(dados || {})
    .filter(([k]) => !pular.includes(k))
    .map(([k, v]) => [k, valorTexto(k, v)])
    .filter(([, t]) => t);
  if (!linhas.length) return null;
  return (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 800, color: '#0D63DB', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4 }}>{titulo}</div>
      {linhas.map(([k, t]) => (
        <div key={k} style={{ fontSize: 13, color: '#334155', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
          <span style={{ color: '#64748b' }}>{ROTULOS[k] || k.replace(/_/g, ' ')}:</span> {t}
        </div>
      ))}
    </div>
  );
}

export default function DossieCliente({ chamadoId, onClose }) {
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    let vivo = true;
    setCarregando(true); setErro(''); setD(null);
    supabase.rpc('dossie_do_chamado', { p_chamado: chamadoId }).then(({ data, error }) => {
      if (!vivo) return;
      setCarregando(false);
      if (error) { console.error('[dossie] rpc:', error.message); setErro(`Não consegui ler o dossiê (${error.message}).`); return; }
      if (!data) { setErro('Dossiê indisponível: só a equipe de atendimento pode ver, ou o chamado não existe mais.'); return; }
      setD(data);
    });
    return () => { vivo = false; };
  }, [chamadoId]);

  const id = d?.identidade || {};
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.45)', zIndex: 1000, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Dossiê do cliente"
        style={{ width: 'min(440px, 100%)', height: '100%', background: 'white', overflowY: 'auto', padding: '18px 20px', boxShadow: '-8px 0 24px rgba(0,0,0,0.15)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 16, color: '#0f172a' }}>Dossiê do cliente</strong>
          <button type="button" onClick={onClose} aria-label="Fechar" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#64748b' }}><X size={18} /></button>
        </div>

        {carregando && <div style={{ marginTop: 20, color: '#64748b', fontSize: 13 }}><Loader2 size={14} className="spin" /> Carregando…</div>}
        {erro && <div style={{ marginTop: 16, color: '#b91c1c', fontSize: 13 }}>{erro}</div>}

        {d && (
          <>
            <div style={{ marginTop: 10, fontSize: 15, fontWeight: 800, color: '#0f172a' }}>{id.nome || 'Sem nome'}</div>
            <div style={{ fontSize: 12.5, color: '#475569', lineHeight: 1.5 }}>
              {[id.plano && `Plano: ${id.plano}`, id.email, id.telefone && `+${id.telefone}`, id.cidade, id.temperatura && `Temperatura: ${id.temperatura}`].filter(Boolean).join(' · ')}
            </div>
            <div style={{ fontSize: 12, color: '#64748b' }}>
              {[id.conta_desde && `Conta desde ${new Date(id.conta_desde).toLocaleDateString('pt-BR')}`,
                id.ultimo_acesso && `último acesso ${new Date(id.ultimo_acesso).toLocaleDateString('pt-BR')}`,
                id.origem_cadastro && `origem: ${id.origem_cadastro}`].filter(Boolean).join(' · ')}
            </div>

            {d.falta?.length > 0 && (
              <div style={{ marginTop: 12, background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 8, padding: '8px 10px' }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#c2410c', textTransform: 'uppercase' }}>Falta saber (pergunte na abordagem)</div>
                <div style={{ fontSize: 13, color: '#7c2d12', marginTop: 2 }}>{d.falta.join(' · ')}</div>
              </div>
            )}

            <Bloco titulo="Perfil do investidor" dados={d.investidor} pular={['resumo_ia']} />
            <Bloco titulo="Conversa no WhatsApp (IA)" dados={d.whatsapp} />

            {d.inscricoes?.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#0D63DB', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4 }}>Inscrições nas páginas (LP)</div>
                {d.inscricoes.map((i, k) => {
                  const resp = valorTexto('respostas', i.respostas);
                  const utm = valorTexto('utm', i.utm);
                  return (
                    <div key={k} style={{ fontSize: 13, color: '#334155', borderTop: k ? '1px dashed #e2e8f0' : 'none', paddingTop: k ? 4 : 0, marginTop: k ? 4 : 0, overflowWrap: 'anywhere' }}>
                      <strong>{i.campanha}</strong> · {new Date(i.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
                      {resp && <div>Respostas: {resp}</div>}
                      {utm && <div style={{ color: '#64748b', fontSize: 12 }}>Origem: {utm}</div>}
                    </div>
                  );
                })}
              </div>
            )}

            <Bloco titulo="Atividade no app" dados={d.atividade} />
          </>
        )}
      </div>
    </div>
  );
}
