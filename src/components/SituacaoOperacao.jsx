// SITUAÇÃO DA OPERAÇÃO, VISÃO DO CLIENTE (19/12, dono: "faça a versão do cliente" da tela de Veículos arrematados).
// Só leitura. Fica de fora tudo o que é da equipe: honorário, cobrança, edição, chassi/RENAVAM e registros internos.
// A RLS de `veiculo_caso_eventos` já entrega ao cliente só `visivel_cliente`; o filtro abaixo repete isso para quando
// a equipe abre esta mesma tela (ela lê tudo, mas aqui vê o que o cliente vê).
import React from 'react';
import { ChevronLeft, ExternalLink, CheckCircle2, Circle, Download } from 'lucide-react';
import { supabase } from '../utils/supabase';
import { VEICULO_DOC_LABEL, anexadoEm } from '../utils/veiculoDocs';

export const ETAPAS_VEICULO = [
  { k: 'arrematado', l: 'Arrematado' },
  { k: 'pagamento_confirmado', l: 'Pagamento' },
  { k: 'documentos_retirada', l: 'Docs de retirada' },
  { k: 'retirada_liberada', l: 'Retirada liberada' },
  { k: 'retirada_agendada', l: 'Retirada agendada' },
  { k: 'retirado', l: 'Retirado' },
  { k: 'vistoria', l: 'Vistoria' },
  { k: 'transferencia', l: 'Transferência DETRAN' },
  { k: 'documentado', l: 'Documento em nome' },
  { k: 'concluido', l: 'Concluído' },
];

const brl = (v) => `R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dataBR = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : null);
const card = { background: 'white', border: '1px solid #e2e8f0', borderRadius: 16, padding: 18 };

// Régua de etapas: cada etapa traz o próprio estado ('feita' | 'agora' | 'futura').
export function ReguaEtapas({ etapas, titulo = 'Situação da operação', rodape }) {
  return (
    <div style={card}>
      <div style={{ fontSize: 13, fontWeight: 800, color: '#111', marginBottom: 12 }}>{titulo}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {etapas.map((e) => {
          const feita = e.estado === 'feita', agora = e.estado === 'agora';
          return (
            <div key={e.k} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 20, fontSize: 12.5, fontWeight: 700,
              background: feita ? '#dcfce7' : agora ? '#0D63DB' : '#f8fafc', color: feita ? '#15803d' : agora ? 'white' : '#94a3b8',
              border: `1px solid ${feita ? '#bbf7d0' : agora ? '#0D63DB' : '#e2e8f0'}` }}>
              {feita ? <CheckCircle2 size={14} /> : <Circle size={12} />}
              {e.l}{e.data ? <span style={{ fontWeight: 600, opacity: 0.85 }}> · {e.data}</span> : null}
            </div>
          );
        })}
      </div>
      {rodape && <div style={{ fontSize: 12, color: '#64748b', marginTop: 10, lineHeight: 1.5 }}>{rodape}</div>}
    </div>
  );
}

// Imóvel: conclui com imissão na posse E registro (mesma régua de Assessorados). Posse e registro correm em paralelo,
// então cada um é marcado pela própria data. Sem caso de assessoria não há o que medir: não aparece (não inventa).
export function EtapasImovel({ caso }) {
  if (!caso) return null;
  const ok = !!(caso.posse_em && caso.registro_em);
  const etapas = [
    { k: 'arrematado', l: 'Arrematado', data: dataBR(caso.arrematado_em), estado: 'feita' },
    { k: 'posse', l: 'Imissão na posse', data: dataBR(caso.posse_em), estado: caso.posse_em ? 'feita' : 'agora' },
    { k: 'registro', l: 'Registro da matrícula', data: dataBR(caso.registro_em), estado: caso.registro_em ? 'feita' : 'agora' },
    { k: 'concluida', l: 'Concluída', estado: ok ? 'feita' : 'futura' },
  ];
  const falta = [!caso.posse_em && 'a imissão na posse', !caso.registro_em && 'o registro da matrícula'].filter(Boolean);
  return <ReguaEtapas etapas={etapas} rodape={ok ? 'Operação concluída: posse e registro em seu nome.' : `A operação conclui quando tiver ${falta.join(' e ')}.`} />;
}

// Documentos que a equipe liberou (24/12). Só leitura; a RLS já entrega ao cliente só os visíveis do próprio caso, e o
// filtro repete isso para a equipe ver aqui o que o cliente vê.
function DocumentosDoVeiculo({ casoId }) {
  const [docs, setDocs] = React.useState(null); // null = carregando
  const [erro, setErro] = React.useState('');
  React.useEffect(() => {
    let vivo = true;
    supabase.from('veiculo_caso_anexos').select('id,tipo,nome,storage_path,descricao,criado_em')
      .eq('caso_id', casoId).eq('visivel_cliente', true).order('criado_em', { ascending: false })
      .then(({ data, error }) => {
        if (!vivo) return;
        if (error) { console.warn('[veiculo-cliente] documentos ilegíveis:', error.message); setErro('Não consegui carregar os documentos agora. Recarregue em instantes.'); return; }
        setDocs(data || []);
      });
    return () => { vivo = false; };
  }, [casoId]);

  const baixar = async (d) => {
    setErro('');
    const { data, error } = await supabase.storage.from('documentos').createSignedUrl(d.storage_path, 1800, { download: d.nome });
    if (error || !data?.signedUrl) { console.warn('[veiculo-cliente] download falhou:', error?.message); setErro('Não foi possível baixar o documento agora. Tente de novo.'); return; }
    window.location.assign(data.signedUrl); // vem como anexo: baixa sem sair da tela
  };

  return (
    <div style={card}>
      <div style={{ fontSize: 13, fontWeight: 800, color: '#111', marginBottom: 12 }}>Documentos do veículo</div>
      {erro && <div style={{ fontSize: 12.5, color: '#c2410c', marginBottom: 8 }}>{erro}</div>}
      {docs === null ? (!erro && <div style={{ fontSize: 13, color: '#94a3b8' }}>Carregando…</div>)
        : !docs.length ? <div style={{ fontSize: 13, color: '#64748b' }}>Nenhum documento disponível ainda.</div>
          : docs.map((d) => (
            <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderTop: '1px solid #f1f5f9', padding: '10px 0' }}>
              <div style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere' }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#111' }}>{VEICULO_DOC_LABEL[d.tipo] || 'Documento'}</div>
                <div style={{ fontSize: 12, color: '#334155' }}>{d.nome}{d.descricao ? ` · ${d.descricao}` : ''}</div>
                <div style={{ fontSize: 11.5, color: '#64748b' }}>{anexadoEm(d.criado_em)}</div>
              </div>
              <button onClick={() => baixar(d)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: 'white', border: '1px solid #0D63DB', borderRadius: 10, padding: '7px 12px', fontSize: 12.5, fontWeight: 700, color: '#0D63DB', cursor: 'pointer' }}><Download size={14} /> Baixar</button>
            </div>
          ))}
    </div>
  );
}

export function VeiculoClienteDetalhe({ v, onBack, ehStaff, onAbrirGestao }) {
  const [eventos, setEventos] = React.useState(null); // null = carregando
  const [erroEv, setErroEv] = React.useState('');

  React.useEffect(() => {
    let vivo = true;
    setEventos(null); setErroEv('');
    supabase.from('veiculo_caso_eventos').select('id,titulo,observacao,data_evento,prazo,visivel_cliente,criado_em')
      .eq('caso_id', v.id).order('data_evento', { ascending: false }).order('criado_em', { ascending: false })
      .then(({ data, error }) => {
        if (!vivo) return;
        if (error) { console.warn('[veiculo-cliente] andamento ilegível:', error.message); setErroEv('Não consegui carregar o andamento agora. Recarregue em instantes.'); setEventos([]); return; }
        setEventos((data || []).filter((e) => e.visivel_cliente));
      });
    return () => { vivo = false; };
  }, [v.id]);

  const idx = Math.max(0, ETAPAS_VEICULO.findIndex((e) => e.k === v.etapa));
  const concluida = ['documentado', 'concluido'].includes(v.etapa);
  const etapas = ETAPAS_VEICULO.map((e, i) => ({ ...e, estado: i < idx || (i === idx && concluida) ? 'feita' : i === idx ? 'agora' : 'futura' }));
  const titulo = v.titulo || [v.marca, v.modelo, v.ano_modelo].filter(Boolean).join(' ') || 'Veículo arrematado';
  const origem = [v.lote && `Lote ${v.lote}`, v.evento && `Leilão ${v.evento}`, v.plataforma || v.leiloeiro].filter(Boolean).join(' · ');
  const info = [
    ['Arrematado em', dataBR(v.data_arremate)],
    ['Retirada a partir de', dataBR(v.retirada_desde)],
    ['Estadia a partir de', dataBR(v.estadia_a_partir)],
    ['Diária de estadia', Number(v.estadia_diaria) > 0 ? brl(v.estadia_diaria) : null],
    ['Local de retirada', v.local_retirada],
    ['Placa', v.placa],
    ['Cor', v.cor],
  ].filter(([, x]) => x);
  const stat = (l, x, cor) => (
    <div style={{ flex: '1 1 150px', background: 'white', border: '1px solid #e2e8f0', borderRadius: 14, padding: '12px 14px' }}>
      <div style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>{l}</div>
      <div style={{ fontSize: 18, fontWeight: 900, color: x == null ? '#cbd5e1' : (cor || '#111'), marginTop: 2 }}>{x == null ? '—' : brl(x)}</div>
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 72 }}>
      <div>
        <button onClick={onBack} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: 'white', border: '1px solid #e2e8f0', borderRadius: 10, padding: '7px 12px', fontSize: 13, fontWeight: 700, color: '#334155', cursor: 'pointer', marginBottom: 12 }}>
          <ChevronLeft size={16} /> Voltar
        </button>
        <div style={{ fontSize: 20, fontWeight: 900, color: '#111' }}>{titulo}</div>
        {origem && <div style={{ fontSize: 13, color: '#64748b' }}>{origem}</div>}
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 6 }}>
          {v.link_lote && /^https?:\/\//.test(v.link_lote) && (
            <a href={v.link_lote} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12.5, fontWeight: 700, color: '#0D63DB', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              Ver lote <ExternalLink size={12} />
            </a>
          )}
          {ehStaff && (
            <button onClick={onAbrirGestao} style={{ background: 'none', border: 'none', padding: 0, fontSize: 12.5, fontWeight: 700, color: '#7c3aed', cursor: 'pointer' }}>
              Abrir na gestão da equipe →
            </button>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {stat('Arrematação', Number(v.valor_arremate) || null, '#0D63DB')}
        {stat('Total pago', Number(v.valor_total_pago) || null)}
        {stat('FIPE', Number(v.valor_fipe) || null, '#0d9488')}
      </div>

      <ReguaEtapas etapas={etapas}
        rodape={concluida ? 'Operação concluída: veículo retirado e documento em seu nome.'
          : 'A operação conclui com a retirada do veículo e a transferência para o seu nome.'} />

      {info.length > 0 && (
        <div style={{ ...card, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12 }}>
          {info.map(([l, x]) => (
            <div key={l}>
              <div style={{ fontSize: 11.5, color: '#64748b', fontWeight: 700 }}>{l}</div>
              <div style={{ fontSize: 13.5, color: '#111', fontWeight: 700, marginTop: 2 }}>{x}</div>
            </div>
          ))}
        </div>
      )}

      <DocumentosDoVeiculo casoId={v.id} />

      <div style={card}>
        <div style={{ fontSize: 13, fontWeight: 800, color: '#111', marginBottom: 12 }}>Andamento</div>
        {erroEv && <div style={{ fontSize: 12.5, color: '#c2410c', marginBottom: 8 }}>{erroEv}</div>}
        {eventos === null ? <div style={{ fontSize: 13, color: '#94a3b8' }}>Carregando…</div>
          : !eventos.length ? (!erroEv && <div style={{ fontSize: 13, color: '#64748b' }}>A equipe ainda não registrou andamento deste veículo.</div>) : (
            <div style={{ borderLeft: '2px solid #e2e8f0', paddingLeft: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              {eventos.map((e) => (
                <div key={e.id} style={{ position: 'relative' }}>
                  <div style={{ position: 'absolute', left: -21, top: 3, width: 10, height: 10, borderRadius: 5, background: '#0D63DB' }} />
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#111' }}>{e.titulo}</div>
                  <div style={{ fontSize: 12, color: '#64748b' }}>{dataBR(e.data_evento) || ''}{e.prazo ? ` · prazo ${dataBR(e.prazo)}` : ''}</div>
                  {e.observacao && <div style={{ fontSize: 12, color: '#334155', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginTop: 2 }}>{e.observacao}</div>}
                </div>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}
